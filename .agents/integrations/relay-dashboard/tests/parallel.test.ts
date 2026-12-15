import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { epicLabel } from "../server/epic-label";
import { buildLanes, parseChecklist, type GhComment, type InspectInfo, type LsAgent, type TaskItem } from "../server/model";
import { DECLARATION_HOLD_MS, PARALLEL_REASONS, parallelCandidates, parseDeps } from "../server/parallel";
import { epicRpc, overviewRpc } from "../shared/contracts";
import { ControlWorld, EPIC, ISSUE, LAST, NOW as CNOW, PREV, REPO as CREPO, setupControl, writeMarker } from "./control-world";
import { HERE, MIN } from "./helpers";
import { NOW, OWNER_LOGIN, REPO, ServiceWorld, epicIssue, flush, progressLog, setupService, sid } from "./service-world";

// #46 T0 scaffold (ADR 067): C77–C80 — the parallel-candidate verdict (R45, 「병렬 가능 판정」), lanes (R44) and
// the verdict in the read responses (R43·R46). #46 T3 landed them.

const iso = (ms: number) => new Date(ms).toISOString();
const H = 60 * MIN;

// ---- C271 parseDeps ranges ----

test("C271 (R141): a same-epic range `T<a>~T<b>` expands to every task between, and a malformed or backward range still fails", () => {
  // PKI #370 T4 「(C19~C22 수동, Windows 필요 · 선행: T0, T1~T3)」 showed as 해석 불가 on the dashboard.
  const t = (task: string) => ({ epic: null, task });
  assert.deepEqual(parseDeps("Windows 설치본 실측 (C19~C22 수동, Windows 필요 · 선행: T0, T1~T3)"),
    { ok: true, deps: [t("T0"), t("T1"), t("T2"), t("T3")] });
  assert.deepEqual(parseDeps("x (선행: T2 ~ T4)"), { ok: true, deps: [t("T2"), t("T3"), t("T4")] }, "spaces around ~");
  assert.deepEqual(parseDeps("x (선행: T1〜T2)"), { ok: true, deps: [t("T1"), t("T2")] }, "wave dash");
  assert.deepEqual(parseDeps("x (선행: **#45 T1~T3 머지**)"),
    { ok: true, deps: [45, 45, 45].map((epic, i) => ({ epic, task: `T${i + 1}` })) }, "other-epic range");
  assert.deepEqual(parseDeps("x (선행: T1～T2)"), { ok: true, deps: [t("T1"), t("T2")] }, "full-width tilde");
  assert.equal(parseDeps("x (선행: T1~T50)").ok, true, "50 tasks is the largest range");
  assert.deepEqual(parseDeps("x (선행: #45 T1 · T2)"), { ok: true, deps: [{ epic: 45, task: "T1" }, { epic: 45, task: "T2" }] }, "spaces around · in an other-epic piece");
  for (const title of ["x (선행: T3~T1)", "x (선행: T1~T1)", "x (선행: T1a~T3)", "x (선행: T1~)", "x (선행: T1~T51)", "x (선행: T1~T999)",
    // The other-epic branch accepts any tail and relies on every `·` piece expanding (reviewer F1 — four surviving mutations).
    "x (선행: #45 foo)", "x (선행: #45 T1·)", "x (선행: #45 T1·foo)", "x (선행: #45 T1 T2)", "x (선행: #45T1)", "x (선행: #45 T3~T1)"])
    assert.equal(parseDeps(title).ok, false, title);
});

// ---- C77 parseDeps ----

interface Line { epic: number; task: string; line: string; deps: { epic: number | null; task: string }[] }
const LINES = (JSON.parse(readFileSync(join(HERE, "fixtures", "parallel-tasks.json"), "utf8")).data.lines) as Line[];

test("C77 (R45): parseDeps reads every real task line of epics #45 and #46 into its expected 선행 list, and fails on a fragment outside the grammar", () => {
  assert.equal(LINES.length, 15, "fixture: 8 task lines of #45 and 7 of #46");
  for (const l of LINES) {
    const [task] = parseChecklist(`## 태스크\n${l.line}\n`).tasks;
    assert.ok(task && task.id === l.task, `#${l.epic} ${l.task}: parseChecklist reads the line`);
    assert.deepEqual(parseDeps(task.title), { ok: true, deps: l.deps }, `#${l.epic} ${l.task}`);
  }
  const byTask = (epic: number, task: string) => LINES.find((l) => l.epic === epic && l.task === task)!.deps;
  assert.deepEqual(byTask(46, "T0"), [{ epic: null, task: "T1" }, { epic: 45, task: "T0" }]);
  assert.deepEqual(byTask(46, "T5"), [{ epic: null, task: "T2" }, { epic: null, task: "T4" }, { epic: 45, task: "T4" }, { epic: 45, task: "T5" }]);
  assert.deepEqual(byTask(46, "T1"), []);
  // The work-tracker template puts 선행 after the criteria inside the same parentheses.
  assert.deepEqual(parseDeps("판정 (C2 · 선행: T2)"), { ok: true, deps: [{ epic: null, task: "T2" }] });
  assert.deepEqual(parseDeps("판정 (C1, C2 · 선행: T0, **#45 T4 머지**)"), { ok: true, deps: [{ epic: null, task: "T0" }, { epic: 45, task: "T4" }] });
  assert.deepEqual(parseDeps("판정 (**선행:** T2)"), { ok: true, deps: [{ epic: null, task: "T2" }] }, "a bold label reads like the plain one");
  // A 선행 label outside the grammar fails closed (deps-unparsed), never as 「no dependencies」.
  for (const title of ["판정 (메모 (안) 선행: T2)", "판정 (선행： T2)", "판정 — 선행: T2"]) assert.equal(parseDeps(title).ok, false, title);
  const bad = parseDeps("판정 (선행: 어제 끝난 것)");
  assert.equal(bad.ok, false, "선행: 어제 끝난 것 is a parse failure");
  assert.ok(!bad.ok && bad.detail.length > 0, "the failure says why");
});

// ---- C78 parallelCandidates ----

const OWNER = { login: OWNER_LOGIN };
const comment = (body: string, at: number, association = "OWNER"): GhComment => ({ author: OWNER, authorAssociation: association, body, createdAt: iso(at) });
const declaration = (at: number, ...tasks: string[]) => comment(`### 착수 선언\n${tasks.map((t) => `- ${t} 맡음`).join("\n")}\n`, at);
const LOG_T10 = comment("### 진행 로그 (2026-11-29)\n- 완료: T1\n- 다음: T10 다음 맨 앞\n", NOW - 2 * H);

/** Every table row, each case with one reason (two-reason cases T17·T18); T0 is done, so no scaffold hold. */
const BASE_BODY = [
  "## 태스크",
  "- [x] T0 골격",
  "- [x] T1 스펙",
  "- [ ] T2 첫 미완료 (선행: T1)",
  "- [ ] T3 후보 (선행: T1)",
  "- [ ] X4 형식 밖 ID (선행: T1)",
  "- [ ] T5 해석 불가 (선행: 어제 끝난 것)",
  "- [ ] T6 선행 대기 (선행: T2)",
  "- [ ] T7 다른 에픽 선행 대기 (선행: **#45 T6 머지**)",
  "- [ ] T8 없는 에픽 (선행: #99 T1)",
  "- [ ] T9 레인 보유 (선행: T1)",
  "- [ ] T10 다음 맨 앞 (선행: T1)",
  "- [ ] T11 선언 5시간 59분 (선행: T1)",
  "- [ ] T12 선언 6시간 (선행: T1)",
  "- [ ] T13 신뢰 밖 선언 (선행: T1)",
  "- [ ] T14 첫 줄 다른 코멘트 (선행: T1)",
  "- [ ] T15 PR 열림 (선행: T1)",
  "- [ ] T16 다른 에픽 선행 완료 (선행: **#45 T0 머지**)",
  "- [ ] T17 레인과 PR (선행: T1)",
  "- [ ] T18 선행과 선언 (선행: T2)",
  "- [ ] T19a 접미 ID (선행: T1)",
  "## 테스트",
  "| 완료 기준 | 테스트 |",
  "",
].join("\n");

const OTHER_45: TaskItem[] = parseChecklist("## 태스크\n- [x] T0 골격\n- [ ] T6 승인 대기함\n").tasks;

function verdicts(body: string, over: Partial<Parameters<typeof parallelCandidates>[0]> = {}) {
  const out = parallelCandidates({
    body,
    tasks: parseChecklist(body).tasks,
    comments: [
      LOG_T10,
      declaration(NOW - (5 * H + 59 * MIN), "T11", "T18"),
      declaration(NOW - DECLARATION_HOLD_MS, "T12"),
      comment("### 착수 선언\n- T13 맡음\n", NOW - H, "NONE"),
      comment("메모\n### 착수 선언\n- T14 맡음\n", NOW - H),
    ],
    now: NOW,
    mainAlive: false,
    latestNext: "T10 다음 맨 앞",
    lanes: [{ task: "T9", alive: true }, { task: "T17", alive: true }, { task: "T3", alive: false }],
    openPrTasks: ["T15", "T17"],
    otherEpics: new Map([[45, OTHER_45]]),
    ...over,
  });
  const by = (id: string) => {
    const v = out.find((x) => x.id === id);
    assert.ok(v, `a verdict for ${id}`);
    return v.candidate ? "candidate" : v.reason;
  };
  return { out, by };
}

test("C78 (R45): each row of the verdict table gives its reason, the earlier row wins for two reasons, and declarations follow the trust and 6-hour rules", () => {
  assert.deepEqual([...PARALLEL_REASONS], ["deps-unparsed", "deps-pending", "t0-hold", "held-lane", "held-main", "declared", "pr-open"]);
  assert.equal(DECLARATION_HOLD_MS, 21_600_000);
  const { out, by } = verdicts(BASE_BODY);
  for (const v of out) assert.equal(v.candidate, v.reason === null, `${v.id}: a candidate has no reason, a non-candidate has one`);
  const expected: Record<string, string> = {
    T2: "candidate", T3: "candidate", X4: "deps-unparsed", T5: "deps-unparsed", T6: "deps-pending", T7: "deps-pending",
    T8: "deps-pending", T9: "held-lane", T10: "held-main", T11: "declared", T12: "candidate", T13: "candidate",
    T14: "candidate", T15: "pr-open", T16: "candidate", T17: "held-lane", T18: "deps-pending", T19a: "candidate",
  };
  for (const [id, want] of Object.entries(expected)) assert.equal(by(id), want, id);
});

test("C78 (R45 row 5): the main chain holds the latest 「다음」 head even when ended, and the first open task while alive or without any trusted log", () => {
  // (1) main ended: only the 「다음」 head (T10) is held; the first open task (T2) is a candidate.
  const ended = verdicts(BASE_BODY);
  assert.equal(ended.by("T10"), "held-main");
  assert.equal(ended.by("T2"), "candidate");
  // (2) main alive: the first open task is held too.
  assert.equal(verdicts(BASE_BODY, { mainAlive: true }).by("T2"), "held-main");
  // (3) no trusted progress log at all: the first open task is held.
  const noLog = verdicts(BASE_BODY, { comments: [comment("### 진행 로그 (2026-11-29)\n- 다음: T3\n", NOW - H, "NONE")], latestNext: null });
  assert.equal(noLog.by("T2"), "held-main");
  assert.equal(noLog.by("T3"), "candidate", "an untrusted log's 「다음」 holds nothing");
  // A trusted log without 「다음」 is still a log: the ended chain's first open task stays a candidate.
  const blankNext = verdicts(BASE_BODY, { comments: [comment("### 진행 로그 (2026-11-29)\n- 완료: T1\n", NOW - H)], latestNext: null });
  assert.equal(blankNext.by("T2"), "candidate");
  // The real #43 「다음」 is bold over more than the ID; its head T0 is still held although T2 is the first open task.
  const next43 = "**T0 테스트 골격(ADR 067 소급)** — 범위는 T6·T7·T8a·T9·T8b(T5 착수 선언 03:53Z가 ADR 067 커밋 04:01Z보다 앞서 T5는 범위 밖). 남은 C19~C30, C35~C43마다 저장소 안 시험 + 엄격 실패 표시(`node:test`는 `todo`/`skip`만 있어 표시 방식부터 정할 것), 이슈 본문 태스크에 `선행: T0`.";
  const body43 = "## 태스크\n- [x] T1 설계\n- [ ] T2 구현\n- [ ] T0 골격\n## 테스트\n표\n";
  const bold = verdicts(body43, { comments: [comment(`### 진행 로그 (2026-11-29)\n- 다음: ${next43}\n`, NOW - H)], latestNext: next43, lanes: [], openPrTasks: [] });
  assert.equal(bold.by("T0"), "held-main", "the bold-wrapped 「다음」 head");
});

/** #46 shape: an open T0 that has T1 as its predecessor. */
const SHAPE46 = "## 태스크\n- [ ] T1 설계\n- [ ] T0 골격 (선행: T1)\n- [ ] T2 구현 (선행: T0)\n- [ ] T4 독립\n## 테스트\n표\n";

test("C78 (R45): a task caught by two adjacent table rows takes the earlier one, for every adjacent pair", () => {
  const pair12 = BASE_BODY.replace("## 테스트", "- [ ] Y20 형식 밖 ID와 선행 대기 (선행: T2)\n## 테스트");
  assert.equal(verdicts(pair12).by("Y20"), "deps-unparsed", "1 over 2");
  const log = [comment("### 진행 로그 (2026-11-29)\n- 다음: T0 골격\n", NOW - H)];
  const s46 = verdicts(SHAPE46, { comments: log, latestNext: "T0 골격", lanes: [{ task: "T4", alive: true }], openPrTasks: [] });
  assert.equal(s46.by("T2"), "deps-pending", "2 over 3 (T2 waits on the open T0 and is outside the scaffold set)");
  assert.equal(s46.by("T4"), "t0-hold", "3 over 4 (T4 also has a live lane)");
  const lanes = [{ task: "T9", alive: true }, { task: "T17", alive: true }, { task: "T10", alive: true }];
  assert.equal(verdicts(BASE_BODY, { lanes }).by("T10"), "held-lane", "4 over 5 (the 「다음」 head with a live lane)");
  assert.equal(verdicts(BASE_BODY, { latestNext: "T11 선언 5시간 59분" }).by("T11"), "held-main", "5 over 6 (the 「다음」 head, also declared)");
  assert.equal(verdicts(BASE_BODY, { openPrTasks: ["T15", "T17", "T11"] }).by("T11"), "declared", "6 over 7 (declared, with an open PR)");
});

test("C78 (R45 row 3): the scaffold hold — #46 shape leaves only T1, 「해당 없음」 lifts it, no T0 and no 「해당 없음」 holds everything", () => {
  const log = (next: string) => [comment(`### 진행 로그 (2026-11-29)\n- 완료: 설계\n- 다음: ${next}\n`, NOW - H)];
  const none = { lanes: [], openPrTasks: [], otherEpics: new Map<number, TaskItem[]>() };
  const s46 = verdicts(SHAPE46, { ...none, comments: log("T0 골격"), latestNext: "T0 골격" });
  assert.deepEqual(s46.out.filter((v) => v.candidate).map((v) => v.id), ["T1"], "only T1 is a candidate");
  assert.equal(s46.by("T4"), "t0-hold");
  // 「해당 없음」 as the first line of 「## 테스트」, and no T0 line: no hold.
  const waived = "## 태스크\n- [x] T1 설계\n- [ ] T2 구현 (선행: T1)\n- [ ] T3 문서\n## 테스트\n해당 없음 — 문서만 바꾼다.\n";
  const w = verdicts(waived, { ...none, comments: log("T1 설계"), latestNext: "T1 설계" });
  assert.deepEqual([w.by("T2"), w.by("T3")], ["candidate", "candidate"]);
  // Neither a T0 line nor 「해당 없음」: every task is held.
  const bare = "## 태스크\n- [x] T1 설계\n- [ ] T2 구현 (선행: T1)\n- [ ] T3 문서\n## 테스트\n| 완료 기준 | 테스트 |\n";
  const b = verdicts(bare, { ...none, comments: log("T1 설계"), latestNext: "T1 설계" });
  assert.deepEqual([b.by("T2"), b.by("T3")], ["t0-hold", "t0-hold"]);
});

// ---- C79 lanes ----

const S1 = "dddddddd-0000-4000-8000-000000000001";
const S2 = "dddddddd-0000-4000-8000-000000000002";
const L1 = "dddddddd-0000-4000-8000-000000000003";
const L2 = "dddddddd-0000-4000-8000-000000000004";

const label = epicLabel("o/r#9");
const at = (min: number) => new Date(NOW - min * MIN).toISOString();
const agent = (id: string, labels: Record<string, string>): LsAgent => ({ id, name: id, status: "closed", labels: { "relay-epic": label, ...labels } });
const info = (id: string, created: number, alive: boolean): InspectInfo => ({
  Id: id, Name: id, Provider: "claude", Model: "m", Status: alive ? "idle" : "closed", Archived: false, CreatedAt: at(created), UpdatedAt: at(created - 1),
});

test("C79 (R44): buildLanes splits the main chain S1→S2 from lane T3 [L1, L2], L2 following L1 without its own relay-task", () => {
  const agents = [agent(S1, {}), agent(S2, { "handoff-from": S1 }), agent(L1, { "relay-task": "T3" }), agent(L2, { "handoff-from": L1 })];
  const inspects = new Map([[S1, info(S1, 90, false)], [S2, info(S2, 60, false)], [L1, info(L1, 30, false)], [L2, info(L2, 10, true)]]);
  const { main, lanes } = buildLanes(agents, label, inspects);
  assert.deepEqual(main.map((n) => n.agentId), [S1, S2]);
  assert.deepEqual(lanes.map((l) => ({ task: l.task, nodes: l.nodes.map((n) => n.agentId) })), [{ task: "T3", nodes: [L1, L2] }]);
});

test("C79 (R44): a handoff-from cycle ends at the starting session, and a non-member parent leaves the member its own root", { timeout: 5000 }, () => {
  const [A, B, C, D, N] = [1, 2, 3, 4, 5].map((n) => `eeeeeeee-0000-4000-8000-00000000000${n}`);
  // A↔B is a cycle and C hangs off it; N is not a member (no relay-epic) but carries relay-task.
  const raw = [
    agent(A, { "relay-task": "T3", "handoff-from": B }), agent(B, { "handoff-from": A }), agent(C, { "handoff-from": A }),
    agent(D, { "handoff-from": N }), { id: N, name: N, status: "closed", labels: { "relay-task": "T4" } },
  ];
  // A walk that never ends throws here instead of hanging the test run (a synchronous loop ignores the timeout).
  let reads = 0;
  const agents = raw.map((a): LsAgent => ({ ...a, get labels() {
    if (++reads > 1000) throw new Error("buildLanes did not terminate");
    return a.labels;
  } }));
  const inspects = new Map([A, B, C, D, N].map((id, i) => [id, info(id, 50 - i, false)]));
  const { main, lanes } = buildLanes(agents, label, inspects);
  assert.deepEqual(main.map((n) => n.agentId), [B, C, D], "B and C start their own walks (cycle); D's parent N is not a member");
  assert.deepEqual(lanes.map((l) => ({ task: l.task, nodes: l.nodes.map((n) => n.agentId) })), [{ task: "T3", nodes: [A] }]);
});

test("C79 (R44): with lane T3 created after S2, the chain state follows R126 (live lane → 진행 중) while the resume preview's last session and the card's session stay the main chain's (S2)", async () => {
  const world = new ControlWorld();
  world.sessions.push(
    { id: L1, alive: false, epic: EPIC, task: "T3", created: CNOW - 20 * MIN },
    { id: L2, alive: true, epic: EPIC, from: L1, created: CNOW - 10 * MIN },
  );
  const { control, service } = setupControl(world);
  const detail = await service.epic({ repo: CREPO, issue: ISSUE });
  assert.equal(detail.state.state === "fresh" && detail.state.value, "진행 중", "main chain S2 ended with no marker, but the lane L2 is alive (R126)");
  const preview = await control.resumePreview({ repo: CREPO, issue: ISSUE });
  assert.equal(preview.lastAgentId, LAST, "the resume preview's last session is S2");
  assert.ok(detail.chain.state === "fresh" && detail.chain.value.nodes.every((n) => n.agentId === PREV || n.agentId === LAST), "the chain shows the main chain only");
  const card = (await service.overview()).cards.find((c) => c.number === ISSUE);
  assert.ok(card, "the overview has the epic's card");
  assert.equal(card.state.state === "fresh" && card.state.value, "진행 중", "the card's state reads the live lane too (R126)");
  assert.equal(card.session.state === "fresh" && card.session.value?.agentId, LAST, "the card's session is S2, not L2");
});

// ---- C80 the verdict in the read responses ----

function c80World() {
  const w = new ServiceWorld();
  const body1 = "## 태스크\n- [x] T0 골격\n- [x] T1 스펙\n- [ ] T2 첫째 (선행: T1)\n- [ ] T3 레인 (선행: T1)\n- [ ] T4 대기 (선행: T2)\n- [ ] T5 후보 (선행: T1)\n";
  const body2 = "## 태스크\n- [x] T0 골격\n- [ ] T1 첫째\n- [ ] T2 둘째 (선행: T0)\n- [ ] T3 셋째\n";
  w.issues = [
    epicIssue(1, body1, { comments: [progressLog("T2 첫째", iso(NOW - H))] }),
    epicIssue(2, body2, { comments: [progressLog("T1 첫째", iso(NOW - H))] }),
  ];
  w.sessions = [
    { id: sid(1), epic: `${REPO}#1`, alive: false, created: NOW - 3 * H },
    { id: sid(2), epic: `${REPO}#1`, task: "T3", alive: true, created: NOW - H },
    // A dead lane: not counted by lanesAlive, and it holds nothing (T3 stays a candidate of epic 2).
    { id: sid(3), epic: `${REPO}#2`, task: "T3", alive: false, created: NOW - 2 * H },
  ];
  return w;
}

test("C80 (R43·R46): a cold cycle runs exactly repo view 1 · issue list 1 · issue view 2 · pr list 1, and cards carry the detail's candidate count, null before it", async () => {
  const t = setupService(c80World());
  t.slow(true);
  const cold = await t.service.overview();
  assert.deepEqual(cold.cards.map((c) => [c.number, c.parallel]), [[1, null], [2, null]], "no detail snapshot yet: the card value is null");
  const release = t.holdAll();
  const details = Promise.all([t.service.epic({ repo: REPO, issue: 1 }), t.service.epic({ repo: REPO, issue: 2 })]);
  await flush();
  release();
  const [d1, d2] = await details;
  assert.deepEqual(
    { repoView: t.count("repo view"), issueList: t.count("issue list"), issueView: t.count("issue view"), prList: t.count("pr list") },
    { repoView: 1, issueList: 1, issueView: 2, prList: 1 },
    "GitHub commands of the cold cycle",
  );

  const verdictOf = (d: typeof d1) => {
    assert.ok(d.parallel && d.parallel.state === "fresh", "detail carries the verdict");
    return d.parallel.value;
  };
  const v1 = verdictOf(d1);
  const reason = (id: string) => v1.find((v) => v.id === id);
  assert.deepEqual(reason("T2"), { id: "T2", candidate: false, reason: "held-main" });
  assert.deepEqual(reason("T3"), { id: "T3", candidate: false, reason: "held-lane" });
  assert.deepEqual(reason("T4"), { id: "T4", candidate: false, reason: "deps-pending" });
  assert.deepEqual(reason("T5"), { id: "T5", candidate: true, reason: null });
  assert.ok(d1.lanes && d1.lanes.state === "fresh", "detail carries the lanes");
  assert.deepEqual(d1.lanes.value.map((l) => ({ task: l.task, nodes: l.nodes.map((n) => n.agentId) })), [{ task: "T3", nodes: [sid(2)] }]);
  const v2 = verdictOf(d2);
  assert.deepEqual(v2.filter((v) => v.candidate).map((v) => v.id).sort(), ["T2", "T3"]);

  t.tick(11_000);
  const warm = await t.service.overview({ wait: true });
  const card = (n: number) => warm.cards.find((c) => c.number === n)!;
  assert.deepEqual([card(1).parallel, card(2).parallel], [v1.filter((v) => v.candidate).length, v2.filter((v) => v.candidate).length]);
  assert.deepEqual([card(1).parallel, card(2).parallel, card(1).lanesAlive, card(2).lanesAlive], [1, 2, 1, 0]);

  overviewRpc.output.parse(warm);
  epicRpc.output.parse(d1);
  const { parallel: _p, lanesAlive: _l, ...bareCard } = card(1);
  assert.equal(overviewRpc.output.safeParse({ ...warm, cards: [bareCard] }).success, false, "the contract requires the card's parallel and lanesAlive");
  const { parallel: _v, lanes: _ln, ...bareDetail } = d1;
  assert.equal(epicRpc.output.safeParse(bareDetail).success, false, "the contract requires the detail's parallel and lanes");
});

test("C80 (R43): concurrent identical GitHub reads share one run — two details of one epic run issue view 1 · pr list 1", async () => {
  // The cold-cycle test above cannot force its two details to overlap (their Paseo reads differ in length), so the
  // in-flight sharing is pinned here with two details of the same epic, whose reads run in lockstep.
  const t = setupService(c80World());
  t.slow(true);
  await t.service.overview();
  const release = t.holdAll();
  const both = Promise.all([t.service.epic({ repo: REPO, issue: 1 }), t.service.epic({ repo: REPO, issue: 1 })]);
  await flush();
  release();
  const [a, b] = await both;
  assert.deepEqual({ issueView: t.count("issue view"), prList: t.count("pr list") }, { issueView: 1, prList: 1 });
  assert.deepEqual(a.parallel, b.parallel);
});

test("C80 (R46): a cross-epic dependency is done only in an epic the trust filter keeps", async () => {
  const w = new ServiceWorld();
  const done = "## 태스크\n- [x] T0 골격\n- [x] T1 끝\n";
  w.issues = [
    epicIssue(1, "## 태스크\n- [x] T0 골격\n- [ ] T1 첫째\n- [ ] T2 신뢰 선행 (선행: #2 T1)\n- [ ] T3 신뢰 밖 선행 (선행: #3 T1)\n", { comments: [progressLog("T1 첫째", iso(NOW - H))] }),
    epicIssue(2, done),
    epicIssue(3, done, { author: { login: "stranger", is_bot: false } }),
  ];
  const d = await setupService(w).service.epic({ repo: REPO, issue: 1 });
  assert.ok(d.parallel.state === "fresh", "detail carries the verdict");
  const by = (id: string) => d.parallel.state === "fresh" && d.parallel.value.find((v) => v.id === id);
  assert.deepEqual(by("T2"), { id: "T2", candidate: true, reason: null }, "#2 is a trusted epic whose T1 is done");
  assert.deepEqual(by("T3"), { id: "T3", candidate: false, reason: "deps-pending" }, "#3's author is outside the trust filter");
});

test("C80 (R45·R46): the service feeds the verdict the main chain's life and OPEN PRs only, and a closed epic has no candidates", async () => {
  const w = new ServiceWorld();
  w.issues = [
    epicIssue(1, "## 태스크\n- [x] T0 골격\n- [ ] T1 첫째\n- [ ] T2 다음 맨 앞\n- [ ] T3 열린 PR\n- [ ] T4 머지된 PR\n", { comments: [progressLog("T2 다음 맨 앞", iso(NOW - H))] }),
    epicIssue(3, "## 태스크\n- [x] T0 골격\n- [ ] T1 남은 일\n", { state: "CLOSED", closedAt: iso(NOW - H) }),
  ];
  const pr = (number: number, title: string, state: string) => ({
    number, title, state, url: `https://github.com/${REPO}/pull/${number}`, updatedAt: "2026-11-29T04:00:00Z", body: "", author: { login: OWNER_LOGIN, is_bot: false }, closingIssuesReferences: [],
  });
  w.prs = [pr(10, "feat: T3 작업", "OPEN"), pr(11, "feat: T4 작업", "MERGED")];
  w.sessions = [{ id: sid(1), epic: `${REPO}#1`, alive: false, created: NOW - 3 * H }];
  const t = setupService(w);
  const d1 = await t.service.epic({ repo: REPO, issue: 1 });
  assert.ok(d1.parallel.state === "fresh", "detail carries the verdict");
  const by = (id: string) => d1.parallel.state === "fresh" && d1.parallel.value.find((v) => v.id === id)?.reason;
  assert.equal(by("T1"), null, "the first open task of an ended main chain with a trusted log is a candidate");
  assert.equal(by("T2"), "held-main");
  assert.equal(by("T3"), "pr-open");
  assert.equal(by("T4"), null, "a merged PR holds nothing");
  const d3 = await t.service.epic({ repo: REPO, issue: 3 });
  assert.deepEqual(d3.parallel.state === "fresh" && d3.parallel.value, [], "a closed epic has no candidates");
  const card = (await t.service.overview()).cards.find((c) => c.number === 3);
  assert.equal(card?.parallel, null, "the closed epic's card carries no candidate count (SF4)");
});

test("C241 (R126): a lane that has ended leaves the ended main chain at 「종료 · 원인 확인 안 됨」", async () => {
  const world = new ControlWorld();
  world.sessions.push({ id: L1, alive: false, epic: EPIC, task: "T3", created: CNOW - 20 * MIN });
  const { service } = setupControl(world);
  const detail = await service.epic({ repo: CREPO, issue: ISSUE });
  assert.equal(detail.state.state === "fresh" && detail.state.value, "종료 · 원인 확인 안 됨");
});

test("C240 (R126): the detail keeps a user-stopped or honored last node's reason from the marker while a lane holds 「진행 중」", async () => {
  const lastReason = async (marker: Parameters<typeof writeMarker>[2], extra: Record<string, unknown>) => {
    const world = new ControlWorld();
    world.sessions.push({ id: L1, alive: true, epic: EPIC, task: "T3", created: CNOW - 10 * MIN });
    const { service, root } = setupControl(world);
    writeMarker(root, LAST, marker, extra);
    const detail = await service.epic({ repo: CREPO, issue: ISSUE });
    assert.equal(detail.state.state === "fresh" && detail.state.value, "진행 중");
    return detail.chain.state === "fresh" ? detail.chain.value.nodes.find((n) => n.agentId === LAST)?.reason : undefined;
  };
  assert.equal(await lastReason("stop", {}), "사용자 중지");
  assert.equal(await lastReason("after-task", { honoredAt: at(1) }), "현재 태스크 뒤 멈춤");
});
