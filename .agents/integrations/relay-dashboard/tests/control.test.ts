import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { epicLabel } from "../server/epic-label";
import { approvalsRpc, epicRpc, type ApprovalsOutput, type EpicOutput } from "../shared/contracts";
import { approveRpc, controlResult, type ControlResult } from "../shared/control-contracts";
import { delivery } from "../shared/delivery";
import {
  ControlWorld, ENVELOPE, EPIC, ISSUE, LAST, NEW, NEXT, NOW, OWNER, REPO, SUCC, STOP_TEXT, TITLE,
  markerPath, setupControl, writeMarker, writeRecord,
} from "./control-world";
import { MIN, ago, expectedFailure } from "./helpers";

// T7 control service (spec R14–R17, R19–R21, R20a; C24–C27, C43).

const resumeInput = (extra: Record<string, unknown> = {}) => ({
  repo: REPO, issue: ISSUE, lastAgentId: LAST, expectedNext: NEXT,
  prompt: `이어서 하자 — #${ISSUE} ${TITLE}. 첫 행동: ${NEXT}\n${ENVELOPE}`,
  provider: "claude", model: "claude-opus-5-5", mode: "auto", thinking: "medium", ...extra,
});
const approveText = (rid: string, fp: string, word: string) =>
  `[관제 대시보드] 확인 기록 ${rid} (지문 ${fp}) — 승인. 사용자가 이 1건의 영향 범위와 되돌리는 방법을 확인하고 대상 이름 「${word}」을 입력했다.`;
const parsed = (r: ControlResult) => controlResult.parse(r);
const rejected = (r: ControlResult, reason?: string) => {
  assert.equal(parsed(r).status, "rejected", JSON.stringify(r));
  if (reason) assert.equal(r.status === "rejected" && r.reason, reason);
};

/** The world where the last chain session is alive (idle) — no end evidence yet. */
function aliveLast() {
  const world = new ControlWorld();
  world.sessions.find((s) => s.id === LAST)!.alive = true;
  return world;
}

// ---- C24 resume ----

expectedFailure("C24 resume refused: alive without marker", async () => {
  const { control, ran } = setupControl(aliveLast());
  const preview = await control.resumePreview({ repo: REPO, issue: ISSUE });
  assert.equal(preview.open, false);
  assert.equal(preview.blocked, "not-ended");
  rejected(await control.resume(resumeInput()), "not-ended");
  assert.equal(ran("run").length, 0);
});

expectedFailure("C24 resume refused: successor exists", async () => {
  const world = new ControlWorld();
  world.sessions.push({ id: SUCC, alive: true, from: LAST, created: NOW - MIN });
  const { control, ran } = setupControl(world);
  rejected(await control.resume(resumeInput()), "has-successor");
  assert.equal(ran("run").length, 0);
});

expectedFailure("C24 resume refused: next changed on re-read", async () => {
  const { control, ran, world } = setupControl();
  const preview = await control.resumePreview({ repo: REPO, issue: ISSUE });
  assert.equal(preview.next, NEXT);
  world.next = "T5 다른 일";
  rejected(await control.resume(resumeInput({ expectedNext: preview.next })), "next-changed");
  assert.equal(ran("run").length, 0);
});

expectedFailure("C24 resume refused: prompt over 8 KiB", async () => {
  const { control, ran } = setupControl();
  rejected(await control.resume(resumeInput({ prompt: "가".repeat(2731) })));
  assert.equal(ran("run").length, 0);
  assert.equal((await control.resume(resumeInput({ prompt: "가".repeat(2730) }))).status, "accepted");
  assert.equal(ran("run").length, 1);
});

expectedFailure("C24 honored stop on idle opens resume, unhonored stop closes it", async () => {
  const closed = setupControl(aliveLast());
  writeMarker(closed.root, LAST, "stop");
  rejected(await closed.control.resume(resumeInput()), "before-log");
  assert.equal(closed.ran("run").length, 0);

  const open = setupControl(aliveLast());
  writeMarker(open.root, LAST, "stop", { honoredAt: ago(NOW, MIN) });
  const preview = await open.control.resumePreview({ repo: REPO, issue: ISSUE });
  assert.equal(preview.open, true);
  assert.equal(preview.blocked, null);
  assert.equal(parsed(await open.control.resume(resumeInput())).status, "accepted");
  assert.equal(open.ran("run").length, 1);
});

expectedFailure("C24 resume runs the fixed argv then detaches the new id", async () => {
  const { control, argv, root } = setupControl();
  const prompt = resumeInput().prompt;
  const out = parsed(await control.resume(resumeInput()));
  assert.equal(out.status, "accepted");
  assert.equal(out.status === "accepted" && out.newAgentId, NEW);
  const all = argv();
  const at = all.findIndex((a) => a[0] === "run");
  assert.deepEqual(all[at], [
    "run", "--no-wait", "--json", "--provider", "claude/claude-opus-5-5", "--mode", "auto", "--thinking", "medium",
    "--cwd", root, "--label", `handoff-from=${LAST}`, "--label", `relay-epic=${epicLabel(EPIC)}`, prompt,
  ]);
  assert.deepEqual(all.slice(at + 1), [["agent", "detach", NEW]]);
  // A provider outside `provider ls` is refused before run (C24 「검증된 --provider」).
  const other = setupControl();
  rejected(await other.control.resume(resumeInput({ provider: "codex" })), "provider-invalid");
  assert.equal(other.ran("run").length, 0);
});

expectedFailure("C24 provider without modes gets no --mode", async () => {
  const { control, ran } = setupControl();
  assert.equal((await control.resume(resumeInput({ provider: "pi", model: null, mode: "auto", thinking: null }))).status, "accepted");
  const [run] = ran("run");
  assert.ok(run);
  assert.equal(run.args.includes("--mode"), false);
  assert.equal(run.args.includes("--thinking"), false);
  assert.deepEqual(run.args.slice(0, 5), ["run", "--no-wait", "--json", "--provider", "pi"]);
});

expectedFailure("C24 default prompt ends with the envelope line", async () => {
  const { control } = setupControl();
  const preview = await control.resumePreview({ repo: REPO, issue: ISSUE });
  assert.equal(preview.prompt, `이어서 하자 — #${ISSUE} ${TITLE}. 첫 행동: ${NEXT}\n${ENVELOPE}`);
  assert.deepEqual(preview.defaults, { provider: "claude", model: "claude-opus-5-5", mode: "auto", thinking: "medium" });
  assert.equal(preview.lastAgentId, LAST);
});

// ---- C25 stop / pause ----

expectedFailure("C25 stop writes the marker, then stop, then send interrupt", async () => {
  const world = new ControlWorld();
  let markerAtStop = false;
  const { control, argv, root } = setupControl(world);
  world.onStop = () => (markerAtStop = existsSync(markerPath(root, OWNER)));
  const out = parsed(await control.stopNow({ agentId: OWNER }));
  assert.equal(out.status, "accepted");
  assert.equal(markerAtStop, true, "marker exists when stop runs");
  const steps = argv().filter((a) => a[0] === "stop" || a[0] === "send");
  assert.deepEqual(steps, [["stop", OWNER], ["send", "--no-wait", "--behavior", "interrupt", OWNER, STOP_TEXT]]);
  const marker = JSON.parse(readFileSync(markerPath(root, OWNER), "utf8"));
  assert.equal(marker.version, 1);
  assert.equal(marker.agentId, OWNER);
  assert.equal(marker.reason, "stop");
  assert.equal(marker.requestedAt, new Date(NOW).toISOString());
  assert.ok(out.status === "accepted" && out.steps.every((s) => s.ok));
});

expectedFailure("C25 marker write failure still stops and sends, with warning", async () => {
  const { control, ran, root } = setupControl();
  const pauseDir = dirname(markerPath(root, OWNER));
  mkdirSync(dirname(pauseDir), { recursive: true });
  writeFileSync(pauseDir, "not a directory");
  const out = parsed(await control.stopNow({ agentId: OWNER }));
  assert.equal(ran("stop").length, 1);
  assert.equal(ran("send").length, 1);
  assert.ok(out.status !== "rejected", JSON.stringify(out));
  assert.ok(out.warnings.includes("후속 세션 차단이 보장되지 않음"));
  assert.ok(out.steps.some((s) => s.step === "marker" && !s.ok));
});

expectedFailure("C25 pause-after-task writes the marker and sends nothing", async () => {
  const { control, ran, root } = setupControl();
  const out = parsed(await control.pauseAfterTask({ agentId: OWNER }));
  assert.equal(out.status, "accepted");
  assert.equal(out.status === "accepted" && out.notice, "예약 기록됨 — 세션이 태스크 경계에서 읽습니다");
  assert.equal(JSON.parse(readFileSync(markerPath(root, OWNER), "utf8")).reason, "after-task");
  assert.equal(ran("send").length, 0);
  assert.equal(ran("stop").length, 0);
  // An existing marker is never downgraded (D28).
  rejected(await control.pauseAfterTask({ agentId: OWNER }), "marker-exists");
});

expectedFailure("C25 pause notes an existing successor", async () => {
  const world = new ControlWorld();
  world.sessions.push({ id: SUCC, alive: true, from: OWNER, created: NOW - MIN });
  const { control, argv, root } = setupControl(world);
  const out = parsed(await control.pauseAfterTask({ agentId: OWNER }));
  assert.equal(out.status, "accepted");
  const texts = out.status === "accepted" ? [out.notice, ...out.warnings] : [];
  assert.ok(texts.includes(`예약이 후속 세션 ${SUCC}에는 적용되지 않음 — 그 세션에 다시 예약하세요`), JSON.stringify(texts));
  assert.ok(argv().some((a) => JSON.stringify(a) === JSON.stringify(["ls", "-a", "-g", "--label", `handoff-from=${OWNER}`, "--json"])));
  assert.equal(existsSync(markerPath(root, SUCC)), false, "not moved to the successor");
});

expectedFailure("C25 cancel removes only an unhonored after-task marker", async () => {
  const { control, root } = setupControl();
  writeMarker(root, OWNER, "after-task");
  assert.equal(parsed(await control.cancelPause({ agentId: OWNER })).status, "accepted");
  assert.equal(existsSync(markerPath(root, OWNER)), false);

  writeMarker(root, OWNER, "after-task", { honoredAt: ago(NOW, MIN) });
  rejected(await control.cancelPause({ agentId: OWNER }), "not-cancellable");
  assert.equal(existsSync(markerPath(root, OWNER)), true);

  writeMarker(root, OWNER, "stop");
  rejected(await control.cancelPause({ agentId: OWNER }), "not-cancellable");
  assert.equal(JSON.parse(readFileSync(markerPath(root, OWNER), "utf8")).reason, "stop");
});

// ---- C26 approve / reject / answer ----

const approveCases: [string, (s: ReturnType<typeof setupControl>) => Record<string, unknown>, string | undefined][] = [
  ["unchecked impact", (s) => ({ ...approval(s), impactChecked: false }), "invalid-input"],
  ["confirmWord mismatch", (s) => ({ ...approval(s), confirmWord: "cluster-b" }), "confirm-word"],
  ["impact older than 10 min", (s) => {
    const { rid, fingerprint } = writeRecord(s.root, OWNER, "confirm", { impactCheckedAt: ago(NOW, 11 * MIN) });
    return { agentId: OWNER, recordId: rid, fingerprint, confirmWord: "cluster-a", impactChecked: true };
  }, "impact-expired"],
  ["fingerprint changed on re-read", (s) => {
    const input = approval(s);
    writeRecord(s.root, OWNER, "confirm", { what: "바뀐 일" });
    return input;
  }, "fingerprint-changed"],
  ["owner ended", (s) => {
    s.world.sessions.find((x) => x.id === OWNER)!.alive = false;
    return approval(s);
  }, "owner-ended"],
];

function approval(s: ReturnType<typeof setupControl>) {
  const { rid, fingerprint } = writeRecord(s.root, OWNER, "confirm");
  return { agentId: OWNER, recordId: rid, fingerprint, confirmWord: "cluster-a", impactChecked: true };
}

for (const [name, input, reason] of approveCases) {
  expectedFailure(`C26 approve refused: ${name}`, async () => {
    const s = setupControl();
    rejected(await s.control.approve(input(s)), reason);
    assert.equal(s.ran("send").length, 0);
  });
}

expectedFailure("C26 approve sends the fixed text once with steer to the owner", async () => {
  const s = setupControl();
  const input = approval(s);
  assert.equal(parsed(await s.control.approve(input)).status, "accepted");
  assert.deepEqual(s.ran("send").map((c) => c.args), [
    ["send", "--no-wait", "--behavior", "steer", OWNER, approveText(input.recordId, input.fingerprint, "cluster-a")],
  ]);
});

expectedFailure("C26 multi-record approval input is rejected by the schema", async () => {
  const s = setupControl();
  const one = approval(s);
  const multi = { ...one, recordId: [one.recordId, "ba9876543210"] };
  rejected(await s.control.approve(multi), "invalid-input");
  rejected(await s.control.approve({ ...one, recordIds: [one.recordId] }), "invalid-input");
  assert.equal(s.ran("send").length, 0);
  assert.equal(approveRpc.input.safeParse(multi).success, false);
  assert.equal(approveRpc.input.safeParse({ ...one, recordIds: [one.recordId] }).success, false);
  assert.equal(approveRpc.input.safeParse(one).success, true);
});

expectedFailure("C26 reject reason 1001 chars, free answer 2001 chars, unknown option id are rejected", async () => {
  const s = setupControl();
  const c = writeRecord(s.root, OWNER, "confirm");
  const q = writeRecord(s.root, OWNER, "question", {}, "ba9876543210");
  const base = (r: typeof c) => ({ agentId: OWNER, recordId: r.rid, fingerprint: r.fingerprint });
  rejected(await s.control.reject({ ...base(c), reason: "가".repeat(1001) }));
  rejected(await s.control.answer({ ...base(q), freeText: "가".repeat(2001) }));
  rejected(await s.control.answer({ ...base(q), optionId: "no-such-option" }));
  assert.equal(s.ran("send").length, 0);
  assert.equal(parsed(await s.control.reject({ ...base(c), reason: "가".repeat(1000) })).status, "accepted");
  assert.deepEqual(s.ran("send").map((x) => x.args.slice(0, 5)), [["send", "--no-wait", "--behavior", "steer", OWNER]]);
});

// ---- C27 serialization, ledger, no retry ----

expectedFailure("C27 concurrent changes on one target: one runs, one is busy", async () => {
  const world = new ControlWorld();
  let release!: () => void;
  world.gate = new Promise((r) => (release = r));
  const s = setupControl(world);
  const input = approval(s);
  const first = s.control.approve(input);
  const second = s.control.approve(input);
  release();
  const results = await Promise.allSettled([first, second]);
  for (const r of results) if (r.status === "rejected") throw r.reason;
  const [a, b] = results.map((r) => (r as PromiseFulfilledResult<ControlResult>).value);
  assert.deepEqual([a.status, b.status].sort(), ["accepted", "rejected"]);
  rejected([a, b].find((x) => x.status === "rejected")!, "busy");
  assert.equal(s.ran("send").length, 1);
});

expectedFailure("C27 same record+fingerprint approval is refused until update", async () => {
  const s = setupControl();
  const input = approval(s);
  assert.equal((await s.control.approve(input)).status, "accepted");
  rejected(await s.control.approve(input), "already-sent");
  const updated = writeRecord(s.root, OWNER, "confirm", { impactCheckedAt: ago(NOW, 30_000) });
  assert.notEqual(updated.fingerprint, input.fingerprint);
  assert.equal((await s.control.approve({ ...input, fingerprint: updated.fingerprint })).status, "accepted");
  assert.equal(s.ran("send").length, 2);
});

expectedFailure("C27 executor failure is not retried", async () => {
  const world = new ControlWorld();
  world.sendReply = { exitCode: 1 };
  const s = setupControl(world);
  const out = parsed(await s.control.approve(approval(s)));
  assert.equal(out.status, "failed");
  assert.equal(s.ran("send").length, 1);
  // A failed send leaves the ledger open: the same approval may be sent again by the user.
  world.sendReply = "";
  assert.equal((await s.control.approve(approval(s))).status, "accepted");
  assert.equal(s.ran("send").length, 2);
});

// ---- C43 delivery ----

function approvalsWith(recordIds: string[]): ApprovalsOutput {
  const at = new Date(NOW).toISOString();
  return approvalsRpc.output.parse({
    inbox: {
      state: "fresh", source: "harness", checkedAt: at,
      value: {
        confirm: recordIds.map((recordId) => ({
          recordId, fingerprint: "0123456789abcdef", agentId: OWNER, epic: null, task: null, what: "무엇", why: "왜", createdAt: at,
          owner: { state: "fresh", source: "paseo", checkedAt: at, value: { ended: false } },
          kind: "confirm", impact: ["a"], impactCheckedAt: at, undo: "u", irreversible: false, confirmWord: "w",
        })),
        question: [],
        malformed: 0,
      },
    },
  });
}

function epicWith(pause: { honored: boolean } | null, ownerAlive: boolean): EpicOutput {
  const at = new Date(NOW).toISOString();
  const unknown = { state: "unknown", source: "github", checkedAt: at, reason: "확인 안 됨", detail: "" };
  const node = {
    agentId: OWNER, name: "세션", provider: "claude", model: null, status: ownerAlive ? "idle" : "closed", alive: ownerAlive,
    createdAt: at, endedAt: ownerAlive ? null : at, predecessorId: null, successorId: null, reason: null,
    context: { state: "unknown", source: "context", checkedAt: at, reason: "확인 안 됨", detail: "" },
  };
  return epicRpc.output.parse({
    repo: REPO, number: ISSUE, epic: unknown, prs: unknown,
    chain: { state: "fresh", source: "paseo", checkedAt: at, value: { nodes: [node] } },
    state: { ...unknown, source: "paseo" },
    pause: { state: "fresh", source: "harness", checkedAt: at, value: pause && { reason: "stop", requestedAt: at, ...pause } },
  });
}

expectedFailure("C43 send success is 접수됨, not 반영됨", async () => {
  const s = setupControl();
  const approved = parsed(await s.control.approve(approval(s)));
  assert.equal(approved.status === "accepted" && approved.delivery, "접수됨");
  const stopped = parsed(await s.control.stopNow({ agentId: OWNER }));
  assert.equal(stopped.status === "accepted" && stopped.delivery, "접수됨");
  const other = setupControl();
  const message = parsed(await other.control.message({ agentId: OWNER, behavior: "steer", text: "확인해 줘" }));
  assert.equal(message.status === "accepted" && message.delivery, "접수됨 — 반영은 Paseo 탭에서 확인");
  assert.equal(delivery({ kind: "approve", agentId: OWNER, recordId: "0123456789ab" }), "접수됨");
  assert.equal(delivery({ kind: "message", agentId: OWNER }), "접수됨 — 반영은 Paseo 탭에서 확인");
});

expectedFailure("C43 a vanished record makes approval 반영됨, honoredAt makes stop 반영됨", async () => {
  const s = setupControl();
  const input = approval(s);
  const out = parsed(await s.control.approve(input));
  assert.ok(out.status === "accepted" && out.sent);
  const sent = out.status === "accepted" ? out.sent! : null!;
  assert.deepEqual(sent, { kind: "approve", agentId: OWNER, recordId: input.recordId });
  assert.equal(delivery(sent, { approvals: approvalsWith([input.recordId]) }), "접수됨");
  assert.equal(delivery(sent, { approvals: approvalsWith([]) }), "반영됨");
  const unread = approvalsRpc.output.parse({ inbox: { state: "unknown", source: "harness", checkedAt: new Date(NOW).toISOString(), reason: "확인 안 됨", detail: "" } });
  assert.equal(delivery(sent, { approvals: unread }), "접수됨");

  const stop = { kind: "stop" as const, agentId: OWNER };
  assert.equal(delivery(stop, { epic: epicWith({ honored: false }, true) }), "접수됨");
  assert.equal(delivery(stop, { epic: epicWith({ honored: true }, true) }), "반영됨");
  assert.equal(delivery(stop, { epic: epicWith({ honored: false }, false) }), "반영됨");
});
