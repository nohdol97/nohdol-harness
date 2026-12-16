import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { agentLink } from "../client/logic/agent-link";
import { canSendMessage, newMessageDraft } from "../client/logic/message";
import { refetchInterval } from "../client/logic/refetch";
import { pendingBadge, registerRelayClient } from "../client/logic/register";
import { resumeModalView } from "../client/logic/resume";
import { approvalsRpc, type ApprovalsOutput } from "../shared/contracts";
import { repoChoices } from "../client/logic/repos";
import { checkMissing, controlResultView } from "../client/logic/view";
import { rejectReasons, resumePreviewRpc, stepOutcome } from "../shared/control-contracts";
import type { OverviewOutput } from "../shared/contracts";
import { HERE, PLUGIN_DIR } from "./helpers";

// T6 screen logic (spec R2, R4, R14, R15, R18, R23; C20, C22, C35–C37). Pure modules, no renderer (D25).

const ID = "29a613f7-4c19-4290-8416-8f4a3c2801b4";
const AT = "2026-11-29T05:00:00.000Z";

function clientSources(): string[] {
  const entry = join(PLUGIN_DIR, "index.client.tsx");
  assert.ok(existsSync(entry), "index.client.tsx exists");
  const files = [entry];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name)) files.push(p);
    }
  };
  walk(join(PLUGIN_DIR, "client"));
  return files;
}

test("C20 send stays closed until interrupt/steer is chosen", () => {
  const draft = newMessageDraft();
  assert.deepEqual(draft, { behavior: null, text: "" });
  assert.equal(canSendMessage({ ...draft, text: "안녕" }), false);
  assert.equal(canSendMessage({ behavior: "interrupt", text: "안녕" }), true);
  assert.equal(canSendMessage({ behavior: "steer", text: "안녕" }), true);
  assert.equal(canSendMessage({ behavior: "steer", text: "" }), false);
  assert.equal(canSendMessage({ behavior: "steer", text: "a".repeat(8192) }), true);
  assert.equal(canSendMessage({ behavior: "steer", text: "a".repeat(8193) }), false);
  assert.equal(canSendMessage({ behavior: "steer", text: "가".repeat(2731) }), false, "8,192 bytes, not characters");
  assert.equal(canSendMessage({ behavior: "steer", text: "-x" }), false);
});

test("C20 no client string promises delivery after the turn", () => {
  const files = clientSources();
  assert.ok(files.some((f) => f.endsWith(".tsx") && !f.endsWith("index.client.tsx")), "client components exist");
  for (const f of files) assert.equal(readFileSync(f, "utf8").includes("현재 턴이 끝나면 전달됩니다"), false, f);
});

const preview = (defaults: unknown) => resumePreviewRpc.output.parse({
  open: true, blocked: null, lastAgentId: ID, next: "T4 화면", prompt: "이어서 하자",
  defaults,
  providers: [{ provider: "claude", hasModes: true }, { provider: "pi", hasModes: false }, { provider: "codex", hasModes: true }],
});

test("C22 resume modal offers providers, notes manual-only, defaults to last session", () => {
  const view = resumeModalView(preview({ provider: "pi", model: "pi-large", mode: null, thinking: "high" }));
  assert.deepEqual(view.providerChoices, ["claude", "pi", "codex"]);
  assert.deepEqual(view.selected, { provider: "pi", model: "pi-large" });
  assert.ok(view.note.includes("수동 재개에서만 바꿀 수 있음"), view.note);
  assert.equal(resumeModalView(preview(null)).selected, null);
});

test("C35 registerRelayClient registers one screen, sidebar item and command item", async () => {
  const added: Record<string, any[]> = { screen: [], sidebar: [], view: [], command: [] };
  const cleaned: string[] = [];
  const client = {
    addScreen: (c: any) => (added.screen.push(c), () => cleaned.push("screen")),
    addSidebarHeaderItem: (c: any) => (added.sidebar.push(c), () => cleaned.push("sidebar")),
    addSidebarView: (c: any) => (added.view.push(c), () => cleaned.push("view")),
    addCommandCenterItem: (c: any) => (added.command.push(c), () => cleaned.push("command")),
  };
  const Screen = () => null;
  const SidebarItem = () => null;
  const SidebarView = () => null;
  const cleanup = registerRelayClient(client as any, { Screen, SidebarItem, SidebarView });
  assert.deepEqual(Object.values(added).map((a) => a.length), [1, 1, 1, 1]);
  // SV-C1
  const [view] = added.view;
  assert.equal(view.id, "relay-sidebar-view");
  assert.equal(view.title, "이어달리기 관제");
  assert.equal(view.description, "에픽·체인·승인 대기를 사이드바에");
  assert.equal(view.Component, SidebarView);
  const [screen] = added.screen;
  assert.equal(screen.id, "relay");
  assert.equal(screen.title, "이어달리기 관제");
  assert.equal(screen.Component, Screen);
  const [sidebar] = added.sidebar;
  assert.equal(sidebar.id, "relay-sidebar");
  assert.equal(sidebar.Component, SidebarItem);
  const [command] = added.command;
  assert.equal(command.id, "relay-open");
  assert.equal(command.context, "global");
  const opened: unknown[] = [];
  await command.onSelect({ context: "global", openScreen: (input: unknown) => opened.push(input) });
  assert.deepEqual(opened, [{ screenId: "relay" }]);
  assert.equal(cleaned.length, 0);
  cleanup();
  assert.deepEqual(cleaned.sort(), ["command", "screen", "sidebar", "view"]);
});

function inbox(confirm: number, question: number): ApprovalsOutput {
  const base = (i: number) => ({
    recordId: `00000000000${i}`, fingerprint: "0123456789abcdef", agentId: ID, epic: null, task: null, what: "무엇", why: "왜",
    createdAt: AT, owner: { state: "fresh", source: "paseo", checkedAt: AT, value: { ended: false } },
  });
  return approvalsRpc.output.parse({
    inbox: {
      state: "fresh", source: "harness", checkedAt: AT,
      value: {
        confirm: Array.from({ length: confirm }, (_, i) => ({
          ...base(i), kind: "confirm", impact: ["a"], impactCheckedAt: AT, undo: "u", irreversible: false,
        })),
        question: Array.from({ length: question }, (_, i) => ({
          ...base(i + 5), kind: "question", options: [{ id: "y", label: "예", suggested: true }], freeText: false,
        })),
        malformed: 0,
      },
    },
  });
}

test("C35 pendingBadge counts pending records", () => {
  assert.equal(pendingBadge(inbox(2, 1)), "3");
  assert.equal(pendingBadge(inbox(0, 0)), null);
  assert.equal(pendingBadge(undefined), null);
  const unknown = approvalsRpc.output.parse({ inbox: { state: "unknown", source: "harness", checkedAt: AT, reason: "확인 안 됨", detail: "" } });
  assert.equal(pendingBadge(unknown), "?");
});

test("C36 agent link without navigation shows the id, with navigation opens it once", () => {
  const closed = agentLink(undefined, ID);
  assert.equal(closed.enabled, false);
  assert.ok(closed.label.includes(ID), closed.label);
  const opened: unknown[] = [];
  const navigation = { openAgent: (input: unknown) => opened.push(input), openWorkspace: () => {} };
  const link = agentLink(navigation as any, ID);
  assert.equal(link.enabled, true);
  assert.deepEqual(opened, [], "nothing opens before press");
  if (link.enabled) link.press();
  assert.deepEqual(opened, [{ agentId: ID }]);
});

// #46: C71 replaces C37 — 10 s while active, the 「visible」 condition is gone (D66).
test("C37·C71 refetch is 10 s while active, off in background or inactive", () => {
  assert.equal(refetchInterval({ appState: "active" }), 10_000);
  assert.equal(refetchInterval({ appState: "background" }), false);
  assert.equal(refetchInterval({ appState: "inactive" }), false);
});

// ---- the repository choices of the new-issue panel (R59·R60·R80, R147; kept by R157) and the control texts (R55) ----

const UI47 = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as { data: { overview: OverviewOutput } };
const overviewWith = (repos: string[] | "unknown"): OverviewOutput => {
  const o = structuredClone(UI47.data.overview);
  const at = "2026-11-29T05:04:00.000Z";
  o.repos = repos === "unknown"
    ? { state: "unknown", source: "github", checkedAt: at, reason: "설정 필요", detail: "" }
    : { state: "fresh", source: "github", checkedAt: at, value: repos.map((repo) => ({ repo, project: null, read: { state: "fresh", source: "github", checkedAt: at, value: 1 } })) };
  return o;
};

test("C314 (R157·R59·D82): repoChoices fixes one repository, keeps several in the overview's order, and offers nothing when unread or empty", () => {
  assert.equal(repoChoices(overviewWith(["example/web"])).fixed, "example/web");
  assert.deepEqual(repoChoices(overviewWith(["example/web", "example/infra", "a/b"])), {
    choices: ["example/web", "example/infra", "a/b"].map((repo) => ({ repo, project: null })), fixed: null,
  });
  for (const none of [overviewWith("unknown"), overviewWith([]), undefined]) {
    const r = repoChoices(none);
    assert.deepEqual([r.choices.length, r.fixed], [0, null]);
  }
});

test("C314 (R157·R59·R60): repoChoices carries each repository's project name in the overview's order", () => {
  const o = overviewWith(["o/web", "o/app"]);
  if (o.repos.state !== "unknown") o.repos.value[1].project = "app";
  assert.deepEqual(repoChoices(o), { choices: [{ repo: "o/web", project: null }, { repo: "o/app", project: "app" }], fixed: null });
});

test("C108 (R55): every contract reject reason has a non-empty text, and a session-less resume refused by the root hold reads as the spec says", () => {
  for (const reason of rejectReasons) {
    const { lines } = controlResultView("resume", { status: "rejected", reason });
    assert.equal(lines.length, 1, reason);
    assert.ok(lines[0].startsWith("거절됨 — "), `${reason}: ${lines[0]}`);
    assert.ok(lines[0].slice("거절됨 — ".length).trim().length > 0, `${reason}: a non-empty reason`);
  }
  assert.deepEqual(
    controlResultView("resume", { status: "rejected", reason: "has-session" }).lines, ["거절됨 — 이 이슈의 세션이 있거나 방금 띄움 — 잠시 뒤 다시 읽기"],
  );
});

test("C108 (R58): every contract step has a failure line `실패 · <text>`", () => {
  for (const step of stepOutcome.shape.step.options) {
    const { lines } = controlResultView("resume", { status: "failed", steps: [{ step, ok: false }], warnings: [], detail: "d" });
    assert.ok(lines[0].startsWith("실패 · "), `${step}: ${lines[0]}`);
    assert.ok(lines[0].slice("실패 · ".length).trim().length > 0, `${step}: a non-empty step text`);
  }
});

test("C242 (R126): 「진행 중」 held only by a lane shows 「병렬 레인 진행 중」, draws no planned node, and marks no main-chain task current", async () => {
  const { heroView, plannedNode, progressView, taskStatus, laneOnly } = await import("../client/logic/view");
  const src = { source: "paseo", checkedAt: AT } as const;
  const node = (agentId: string, alive: boolean) => ({ agentId, alive });
  const mk = (mainAlive: boolean, laneAlive: boolean) => ({
    repo: "o/r", number: 1,
    state: { state: "fresh", ...src, value: "진행 중" },
    chain: { state: "fresh", ...src, value: { nodes: [node("s1", false), node("s2", mainAlive)] } },
    lanes: { state: "fresh", ...src, value: [{ task: "T3", nodes: [node("l1", laneAlive)] }] },
    epic: { state: "fresh", source: "github", checkedAt: AT, value: { tasks: [{ id: "T1", done: true }, { id: "T2", done: false }, { id: "T3", done: false }] } },
  }) as never;
  const lane = mk(false, true);
  assert.equal(laneOnly(lane), true);
  assert.equal(heroView(lane).label, "병렬 레인 진행 중");
  assert.equal(plannedNode("진행 중", laneOnly(lane)), null);
  assert.deepEqual(progressView(1, 3, "진행 중", false), ["done", "idle", "idle"]);
  assert.deepEqual(taskStatus(lane, undefined, Date.parse(AT)).map((t) => t.status), ["done", "wait", "current"], "only the lane task is current");
  const main = mk(true, true);
  assert.equal(laneOnly(main), false);
  assert.equal(heroView(main).label, "지금 S2 처리 중");
  assert.deepEqual(plannedNode("진행 중", false), { label: "100k 도달 시 생성" });
  assert.equal(plannedNode("다른 에픽에서 이어짐"), null, "C288 (R145): the chain goes on under another epic, not here");
  assert.deepEqual(taskStatus(main, undefined, Date.parse(AT)).map((t) => t.status), ["done", "current", "wait"]);
});

test("C265 (R138·R139·R140·D173): foldEnded shows only the live items and folds every ended one", async () => {
  const { foldEnded, foldLabel } = await import("../client/logic/view");
  const items = (n: number, live: number[] = []) => Array.from({ length: n }, (_, i) => ({ i, alive: live.includes(i) }));
  const alive = (t: { alive: boolean }) => t.alive;
  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

  assert.deepEqual(foldEnded(items(50, [49]), alive), { shown: [49], hidden: range(0, 49) }, "49 ended then 1 live: only the live one shows");
  assert.deepEqual(foldEnded(items(4), alive), { shown: [], hidden: [0, 1, 2, 3] }, "all ended: nothing shows, all fold");
  assert.deepEqual(foldEnded(items(50, [10, 49]), alive).shown, [10, 49], "live items keep the original order");
  assert.deepEqual(foldEnded(items(3, [0, 1, 2]), alive), { shown: [0, 1, 2], hidden: [] }, "all live: nothing folds");
  assert.deepEqual(foldEnded([], alive), { shown: [], hidden: [] }, "an empty list: both empty");

  assert.equal(foldLabel("session", 47), "이전 세션 47개");
  assert.equal(foldLabel("lane", 2), "끝난 레인 2개");
  assert.equal(foldLabel("session", 0), null);
  assert.equal(foldLabel("lane", 0), null);
});

test("C286 (R144): checkMissing lists the MERGED PRs whose epicTaskIds name an unfinished task", () => {
  const l = (number: number, state: string, epicTaskIds: string[]) => ({ number, title: "t", url: "u", state, taskIds: epicTaskIds, epicTaskIds });
  const links = [l(60, "MERGED", ["T8"]), l(61, "OPEN", ["T8"]), l(62, "MERGED", []), l(63, "MERGED", ["T8", "T1"]), l(64, "CLOSED", ["T8"])];
  assert.deepEqual(checkMissing({ id: "T8", done: false }, links), [60, 63]);
  assert.deepEqual(checkMissing({ id: "T8", done: true }, links), []);
  assert.deepEqual(checkMissing({ id: null, done: false }, links), []);
  assert.deepEqual(checkMissing({ id: "T2", done: false }, links), []);
});
