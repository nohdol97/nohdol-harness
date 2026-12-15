import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildChain,
  buildLanes,
  deriveChainState,
  filterEpics,
  groupApprovals,
  isAlive,
  linkPrs,
  parseChecklist,
  parseComments,
  redactPrivate,
  sortCards,
  withReasons,
  type ChainState,
  type GhComment,
  type GhIssue,
  type LsAgent,
  type InspectInfo,
} from "../server/model";
import { epicLabel } from "../server/epic-label";
import { DAY, fixture } from "./helpers";

const comment = (body: string, createdAt: string, authorAssociation = "OWNER", login = "nohdol97"): GhComment => ({
  author: { login },
  authorAssociation,
  body,
  createdAt,
});

test("C13: real #43 body gives ID tasks, done count, and a progress log digest newest first", () => {
  const issue = fixture<GhIssue>("gh-issue-view.json");
  const list = parseChecklist(issue.body);
  assert.deepEqual(list.tasks.map((t) => t.id), ["T1", "T2", "T3", "T4", "T5", "T6", "T7", "T8a", "T9", "T8b"]);
  assert.deepEqual(list.tasks.map((t) => t.ordinal), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(list.total, 10);
  assert.equal(list.done, list.tasks.filter((t) => t.done).length);
  assert.ok(list.tasks[0].done && list.tasks[0].title.startsWith("스펙 작성"));
  assert.deepEqual(list.outOfFormat, []);
  const digest = parseComments(issue.comments);
  assert.ok(digest.logs.length >= 4);
  const times = digest.logs.map((l) => l.createdAt);
  assert.deepEqual(times, [...times].sort().reverse(), "newest first");
  assert.match(digest.latestNext!, /^T5 상태 어댑터/);
  assert.equal(digest.logs[0].next, digest.latestNext);
  assert.match(digest.logs[0].done!, /^T3 멈춤 신호/);
  assert.ok(digest.outOfFormat.some((c) => c.text.startsWith("착수:")), "착수 comments stay as 형식 밖 raw text");
  assert.deepEqual(digest.untrusted, []);
});

test("C13: checklist without IDs (work-tracker template, bold titles) is ordinal, not 형식 밖; odd lines are kept", () => {
  const body = [
    "## 배경", "- [ ] not a task, outside the section",
    "## 태스크",
    "- [x] **첫 일** 설명",
    "- [ ] 두 번째 일",
    "- [X] **C5** 강조된 ID",
    "자유 문장 한 줄",
    "",
    "## 진행 로그",
  ].join("\n");
  const list = parseChecklist(body);
  assert.deepEqual(list.tasks, [
    { ordinal: 1, id: null, title: "**첫 일** 설명", done: true },
    { ordinal: 2, id: null, title: "두 번째 일", done: false },
    { ordinal: 3, id: "C5", title: "강조된 ID", done: true },
  ]);
  assert.deepEqual(list.outOfFormat, ["자유 문장 한 줄"]);
  assert.deepEqual([list.done, list.total], [2, 3]);
  const real = parseChecklist(fixture<GhIssue[]>("gh-issue-list.json").find((i) => i.number === 41)!.body);
  assert.ok(real.total >= 9 && real.tasks.every((t) => t.id === null));
});

test("C13: progress log fields — bold labels, continuation lines, extra bullets, 막힘", () => {
  const digest = parseComments([
    comment("### 진행 로그 (2026-11-01) — A-1 완료\n\n- **완료**: 하나\n  이어지는 줄\n- 다음: 둘\n- 막힘: 셋\n- 이월: 넷\n  - 하위", "2026-11-01T00:00:00Z"),
    comment("### 진행 로그 (2026-11-02)\n**다음:** 새 다음", "2026-11-02T00:00:00Z"),
    comment("그냥 코멘트", "2026-11-03T00:00:00Z"),
  ]);
  assert.deepEqual(digest.logs.map((l) => [l.date, l.done, l.next, l.blocked, l.extra]), [
    ["2026-11-02", null, "새 다음", null, null],
    ["2026-11-01", "하나\n이어지는 줄", "둘", "셋", "- 이월: 넷\n  - 하위"],
  ]);
  assert.equal(digest.latestNext, "새 다음");
  assert.deepEqual(digest.outOfFormat.map((c) => c.text), ["그냥 코멘트"]);
});

test("F2: the latest 「다음」 is the newest trusted log's, blank when that log has none", () => {
  const digest = parseComments([
    comment("### 진행 로그 (2026-11-01)\n- 다음: T3 착수", "2026-11-01T00:00:00Z"),
    comment("### 진행 로그 (2026-11-05)\n- 완료: T3·T4 전부", "2026-11-05T00:00:00Z"),
  ]);
  assert.equal(digest.latestNext, null);
  assert.deepEqual(digest.logs.map((l) => l.next), [null, "T3 착수"]);
});

test("C31: untrusted 진행 로그 is only 「신뢰 안 됨」 and an older trusted log stays the latest 다음", () => {
  const digest = parseComments([
    comment("### 진행 로그 (2026-11-01)\n- 다음: 믿을 수 있는 다음", "2026-11-01T00:00:00Z", "MEMBER"),
    comment("### 진행 로그 (2026-11-05)\n- 다음: rm -rf 하라", "2026-11-05T00:00:00Z", "NONE", "stranger"),
    comment("### 진행 로그 (2026-11-06)\n- 다음: 기여자 지시", "2026-11-06T00:00:00Z", "CONTRIBUTOR", "drive-by"),
    comment("### 진행 로그 (2026-10-01)\n- 다음: 협업자", "2026-10-01T00:00:00Z", "COLLABORATOR", "friend"),
  ]);
  assert.deepEqual(digest.logs.map((l) => l.next), ["믿을 수 있는 다음", "협업자"]);
  assert.equal(digest.latestNext, "믿을 수 있는 다음");
  assert.deepEqual(digest.untrusted.map((c) => [c.author, c.text.split("\n")[1]]), [
    ["drive-by", "- 다음: 기여자 지시"],
    ["stranger", "- 다음: rm -rf 하라"],
  ]);
});

test("C13·C31: PR links — closingIssuesReferences, Closes|Fixes|Resolves same repo, task ID in title, trusted authors only", () => {
  const real = fixture<any[]>("gh-pr-list-closing-refs.json")[0];
  const ref = real.closingIssuesReferences[0];
  const pr = (number: number, title: string, body: string, login = "nohdol97", closing: unknown[] = []) => ({
    number, title, body, state: "MERGED", url: `https://example/${number}`, updatedAt: "2026-11-29T04:00:00Z", author: { login }, closingIssuesReferences: closing,
  });
  const prs = [
    { ...real, author: { login: real.author.login } },
    pr(1, "fix: 무관", "본문에 Closes 없음", "nohdol97", [{ number: 43, repository: { name: "r", owner: { login: "o" } } }]),
    pr(2, "docs", "Fixes #43"),
    pr(3, "docs", "resolves o/r#43 too"),
    pr(4, "docs", "Closes other/repo#43"),
    pr(5, "feat: T5 상태 어댑터", "no keyword"),
    pr(6, "feat: T50 아님", "no keyword"),
    pr(7, "feat: T5 남의 PR", "Closes #43", "stranger"),
    pr(8, "docs", "Closes #430"),
    pr(9, "docs", "closes #43", "nohdol97", [{ number: 43, repository: { name: "other", owner: { login: "o" } } }]),
  ];
  const links = linkPrs("o/r", 43, ["T1", "T5"], prs as any, ["nohdol97", real.author.login]);
  assert.deepEqual(links.map((l) => [l.number, l.taskIds]), [[1, []], [2, []], [3, []], [5, ["T5"]], [9, []]]);
  const upstream = linkPrs(`${ref.repository.owner.login}/${ref.repository.name}`, ref.number, [], prs as any, [real.author.login]);
  assert.deepEqual(upstream.map((l) => l.number), [real.number], "closingIssuesReferences alone links, real shape");
  assert.deepEqual(linkPrs("nohdol97/nohdol-harness", 43, ["T1"], fixture("gh-pr-list.json"), ["nohdol97"]), [],
    "a main-commit repository has no linked PR and that is not an error");
});

const TRUSTED = ["nohdol97"];
const issue = (number: number, login: string, state: "OPEN" | "CLOSED", closedAt: string | null): GhIssue => ({
  number, title: `#${number}`, state, closedAt, updatedAt: "2026-11-29T00:00:00Z", url: "u", body: "", comments: [], author: { login },
});

test("C31·C32: overview keeps trusted authors' epics, open or closed within 7 days", () => {
  const now = Date.parse("2026-11-29T00:00:00Z");
  const kept = filterEpics([
    issue(1, "nohdol97", "OPEN", null),
    issue(2, "nohdol97", "CLOSED", new Date(now - 8 * DAY).toISOString()),
    issue(3, "nohdol97", "CLOSED", new Date(now - 6 * DAY).toISOString()),
    issue(4, "stranger", "OPEN", null),
    issue(5, "NOHDOL97", "OPEN", null),
  ], TRUSTED, now);
  assert.deepEqual(kept.map((i) => i.number), [1, 3, 5]);
  const real = filterEpics(fixture<GhIssue[]>("gh-issue-list.json"), TRUSTED, Date.parse("2026-11-29T05:00:00Z"));
  assert.deepEqual(real.map((i) => i.number), [43], "#41 closed in July is out");
});

test("C32: cards sort 내 응답 필요 → 진행 중 → 멈춤 → 완료", () => {
  const states: (ChainState | null)[] = ["완료", "종료 · 사용자 중지", "진행 중", "응답 대기", "멈춤 예약됨", null, "세션 없음", "종료 · 현재 태스크 뒤 멈춤"];
  const cards = states.map((s, i) => ({ number: i, state: s, updatedAt: `2026-11-0${i + 1}T00:00:00Z` }));
  assert.deepEqual(sortCards(cards).map((c) => c.state), [
    "응답 대기", "멈춤 예약됨", "진행 중", "종료 · 현재 태스크 뒤 멈춤", "세션 없음", null, "종료 · 사용자 중지", "완료",
  ]);
});

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "aaaaaaaa-0000-4000-8000-000000000002";
const C = "aaaaaaaa-0000-4000-8000-000000000003";
const D = "aaaaaaaa-0000-4000-8000-000000000004";

function agents(label: string): LsAgent[] {
  const [shape] = fixture<LsAgent[]>("paseo-ls.json");
  const a = (id: string, labels: Record<string, string>, status = "closed") => ({ ...shape, id, labels, status, name: id.slice(-1) });
  return [
    a(C, { "relay-epic": label, "handoff-from": B }, "idle"),
    a(A, { "relay-epic": label }),
    a(B, { "relay-epic": label, "handoff-from": A }),
    a(D, { "handoff-from": C }, "idle"),
  ];
}

function inspects(): Map<string, InspectInfo> {
  const real = fixture<Record<string, any>>("paseo-inspect.json");
  const [alive, archived] = Object.values(real);
  const at = (id: string, base: any, created: string, archivedFlag = base.Archived) =>
    [id, { ...base, Id: id, CreatedAt: created, UpdatedAt: created.replace("00:00", "30:00"), Archived: archivedFlag }] as const;
  return new Map([
    at(A, archived, "2026-11-29T01:00:00.000Z"),
    at(B, archived, "2026-11-29T02:00:00.000Z", false),
    at(C, alive, "2026-11-29T03:00:00.000Z"),
    at(D, alive, "2026-11-29T04:00:00.000Z"),
  ].map(([id, v]) => [id, v as InspectInfo]));
}

test("C15: chain follows relay-epic + handoff-from in CreatedAt order; unlabelled agents join no epic", () => {
  const label = epicLabel("o/r#43");
  const chain = buildChain(agents(label), label, inspects());
  // D is unlabelled: not a node, yet as C's successor it ends C (R145 — the resume gate reads it the same way).
  assert.deepEqual(chain.map((n) => [n.agentId, n.predecessorId, n.successorId]), [
    [A, null, B], [B, A, C], [C, B, D],
  ]);
  assert.deepEqual(chain.map((n) => n.reason), ["후속 세션으로 교대", "후속 세션으로 교대", "다른 에픽으로 교대"]);
  assert.deepEqual(chain.map((n) => n.alive), [false, false, false], "B is closed in ls although not archived");
  assert.equal(chain[0].endedAt, "2026-11-29T01:30:00.000Z");
  assert.equal(chain[2].endedAt, "2026-11-29T03:30:00.000Z");
  const own = buildChain(agents(label).filter((a) => a.id !== D), label, inspects());
  assert.deepEqual([own[2].successorId, own[2].alive, own[2].endedAt], [null, true, null], "without D the idle last session runs");
  assert.deepEqual(buildChain(agents(label), epicLabel("o/r#44"), inspects()), []);
  const real = fixture<LsAgent[]>("paseo-ls.json");
  const realLabel = epicLabel("nohdol97/nohdol-harness#43");
  const realChain = buildChain(real, realLabel, new Map(Object.entries(fixture("paseo-inspect.json"))) as any);
  assert.deepEqual(realChain.map((n) => [n.agentId, n.predecessorId]), [[real[0].id, null]],
    "only the labelled measured agent joins #43; its handoff-from points outside the chain");
});

test("C281 (R143): a session with a successor in its chain is ended though Paseo still says idle; the last idle one stays alive", () => {
  const label = epicLabel("o/r#43");
  const idle = new Map([...inspects()].map(([id, v]) => [id, { ...v, Status: "idle", Archived: false }]));
  const ls = agents(label).filter((a) => a.id !== D).map((a) => ({ ...a, status: "idle" }));
  const chain = buildChain(ls, label, idle);
  assert.deepEqual(chain.map((n) => [n.agentId, n.alive]), [[A, false], [B, false], [C, true]], "A and B handed off, C runs");
  assert.deepEqual(chain.map((n) => n.reason), ["후속 세션으로 교대", "후속 세션으로 교대", null]);
  assert.deepEqual(chain.map((n) => n.endedAt), ["2026-11-29T01:30:00.000Z", "2026-11-29T02:30:00.000Z", null], "a handed-off session ends at its own UpdatedAt");

  const lane = new Map(idle);
  lane.set(C, { ...idle.get(C)!, Status: "closed" });
  const laneLs = ls.map((a) => (a.id === A ? { ...a, labels: { ...a.labels, "relay-task": "T3" } } : a));
  const split = buildLanes(laneLs, label, lane);
  assert.equal(split.main.length, 0);
  assert.deepEqual(split.lanes.map((l) => [l.task, l.nodes.map((n) => n.alive)]), [["T3", [false, false, false]]],
    "a lane whose idle sessions all handed off and whose last closed has no live node");
});

test("R8: liveness is end evidence only — closed or Archived; idle/running/other are alive", () => {
  assert.equal(isAlive("idle", false), true);
  assert.equal(isAlive("running", false), true);
  assert.equal(isAlive("error", false), true);
  assert.equal(isAlive("closed", false), false);
  assert.equal(isAlive("idle", true), false);
});

test("C14: rules 1–8 first match, one fixture each", () => {
  const alive = { alive: true };
  const ended = { alive: false };
  const base = { paseoKnown: true, issueClosed: false, checklist: { done: 1, total: 3 }, last: alive, pendingCount: 0, marker: null, laneAlive: false } as const;
  const cases: [string, Parameters<typeof deriveChainState>[0], ReturnType<typeof deriveChainState>][] = [
    ["1 paseo unreadable", { ...base, paseoKnown: false, issueClosed: true }, { unknown: "paseo" }],
    ["2 issue closed", { ...base, issueClosed: true, pendingCount: 2 }, "완료"],
    ["2 all tasks done", { ...base, checklist: { done: 3, total: 3 }, marker: { reason: "stop", honored: false } }, "완료"],
    ["2 zero tasks is not done", { ...base, checklist: { done: 0, total: 0 } }, "진행 중"],
    ["3 alive with a pending record", { ...base, pendingCount: 1, marker: { reason: "stop", honored: false } }, "응답 대기"],
    ["3 ended owner's record does not count", { ...base, last: ended, pendingCount: 1 }, "종료 · 원인 확인 안 됨"],
    ["4 stop marker", { ...base, marker: { reason: "stop", honored: false } }, "종료 · 사용자 중지"],
    ["5 honored after-task", { ...base, last: ended, marker: { reason: "after-task", honored: true } }, "종료 · 현재 태스크 뒤 멈춤"],
    ["6 unhonored after-task, alive", { ...base, marker: { reason: "after-task", honored: false } }, "멈춤 예약됨"],
    ["7 ended", { ...base, last: ended }, "종료 · 원인 확인 안 됨"],
    ["7 unhonored after-task, ended", { ...base, last: ended, marker: { reason: "after-task", honored: false } }, "종료 · 원인 확인 안 됨"],
    ["8 idle, no marker, no record", base, "진행 중"],
    ["no session yet", { ...base, last: null }, "세션 없음"],
    ["C240 7 ended main + live lane", { ...base, last: ended, laneAlive: true }, "진행 중"],
    ["C240 no main session + live lane", { ...base, last: null, laneAlive: true }, "진행 중"],
    ["C240 ended main + stop marker + live lane", { ...base, last: ended, laneAlive: true, marker: { reason: "stop", honored: false } }, "진행 중"],
    ["C240 ended main + honored after-task + live lane", { ...base, last: ended, laneAlive: true, marker: { reason: "after-task", honored: true } }, "진행 중"],
    ["C240 alive main + stop marker keeps the marker", { ...base, laneAlive: true, marker: { reason: "stop", honored: false } }, "종료 · 사용자 중지"],
    ["C240 alive main + honored after-task keeps the marker", { ...base, laneAlive: true, marker: { reason: "after-task", honored: true } }, "종료 · 현재 태스크 뒤 멈춤"],
    ["C240 live lane does not outrank pending record", { ...base, pendingCount: 1, laneAlive: true }, "응답 대기"],
    ["C240 live lane does not outrank 완료", { ...base, last: ended, laneAlive: true, issueClosed: true }, "완료"],
    ["pending unreadable while alive", { ...base, pendingCount: undefined }, { unknown: "harness" }],
    ["marker unreadable", { ...base, marker: undefined }, { unknown: "harness" }],
  ];
  for (const [name, input, expected] of cases) assert.deepEqual(deriveChainState(input), expected, name);
});

test("C240 (R126): a user-stopped or honored-after-task last node keeps its end reason under 「진행 중」", () => {
  const node = { agentId: "a", alive: false, reason: null } as never;
  const reason = (marker: Parameters<typeof withReasons>[2]) => withReasons([node], "진행 중", marker)[0].reason;
  assert.equal(reason({ reason: "stop", honored: false }), "사용자 중지");
  assert.equal(reason({ reason: "after-task", honored: true }), "현재 태스크 뒤 멈춤");
  assert.equal(reason({ reason: "after-task", honored: false }), "원인 확인 안 됨");
  assert.equal(reason(null), "원인 확인 안 됨");
});

test("C32: approvals split into confirm and question, each oldest first", () => {
  const rec = (kind: "confirm" | "question", createdAt: string) => ({ kind, createdAt, recordId: createdAt });
  const grouped = groupApprovals([
    rec("question", "2026-11-29T03:00:00+00:00"),
    rec("confirm", "2026-11-29T02:00:00+00:00"),
    rec("question", "2026-11-29T01:00:00+00:00"),
    rec("confirm", "2026-11-29T00:30:00+09:00"),
  ]);
  assert.deepEqual(grouped.confirm.map((r) => r.createdAt), ["2026-11-29T00:30:00+09:00", "2026-11-29T02:00:00+00:00"]);
  assert.deepEqual(grouped.question.map((r) => r.createdAt), ["2026-11-29T01:00:00+00:00", "2026-11-29T03:00:00+00:00"]);
});

test("C18: <private> spans become 「비공개 N줄 숨김」; an unclosed tag hides to the end", () => {
  assert.equal(redactPrivate("a <private>x</private> b"), "a 「비공개 1줄 숨김」 b");
  assert.equal(redactPrivate("a\n<private>\nx\ny\n</private>\nb"), "a\n「비공개 2줄 숨김」\nb");
  assert.equal(redactPrivate("a <PRIVATE >x</ private> b <private>z</private>"), "a 「비공개 1줄 숨김」 b 「비공개 1줄 숨김」");
  assert.equal(redactPrivate("keep\n<private>\nsecret one\nsecret two"), "keep\n「비공개 2줄 숨김」");
  assert.equal(redactPrivate("plain"), "plain");
});

test("C171 (R98·R7): 「(YYYY-MM-DD, 덧붙임)」 heading is a log dated by the first value; no-comma and reversed forms stay 형식 밖; untrusted stays 신뢰 안 됨", () => {
  const body = (head: string) => `${head}\n- 완료: 하나\n- 다음: 둘`;
  const digest = parseComments([
    comment("### 진행 로그 (2026-11-21)\n- 다음: 옛 다음", "2026-11-21T00:00:00Z"),
    comment(body("### 진행 로그 (2026-11-23, 세션 pki-phase2h 종료)"), "2026-11-23T00:00:00Z"),
    comment(body("### 진행 로그 (2026-11-24，전각 쉼표)"), "2026-11-24T00:00:00Z", "MEMBER", "full"),
    comment(body("### 진행 로그 (2026-11-25 세션)"), "2026-11-25T00:00:00Z", "OWNER", "nocomma"),
    comment(body("### 진행 로그 (세션, 2026-11-26)"), "2026-11-26T00:00:00Z", "OWNER", "reversed"),
    comment(body("### 진행 로그 (2026-11-27, 낯선 사람)"), "2026-11-27T00:00:00Z", "NONE", "stranger"),
  ]);
  assert.deepEqual(digest.logs.map((l) => [l.date, l.done, l.next]), [["2026-11-24", "하나", "둘"], ["2026-11-23", "하나", "둘"], ["2026-11-21", null, "옛 다음"]]);
  assert.equal(digest.latestNext, "둘", "the newest accepted log decides the latest 다음");
  assert.deepEqual(digest.outOfFormat.map((c) => c.author).sort(), ["nocomma", "reversed"]);
  assert.deepEqual(digest.untrusted.map((c) => c.author), ["stranger"]);
});

test("C285 (R144): epicTaskIds names a task only when the title also names this epic's number", () => {
  const mk = (n: number, title: string) => ({ number: n, title, url: `https://github.com/o/r/pull/${n}`, state: "MERGED", updatedAt: "2026-11-29T04:00:00Z", author: { login: "nohdol97" }, body: "", closingIssuesReferences: [] });
  const prs = [mk(1, "feat: x (#55 T8)"), mk(2, "feat: x (#550 T8)"), mk(3, "feat: x (#5 T8)"), mk(4, "T1a 기본 단어 (#55)"), mk(5, "feat: x (o/r#55 T8)"), mk(6, "feat: T8 only"), mk(7, 'Revert "feat: x (#55 T8)"')];
  const at = (issue: number, ids: string[]) => linkPrs("o/r", issue, ids, prs as any, ["nohdol97"]).map((l) => [l.number, l.taskIds, l.epicTaskIds]);
  assert.deepEqual(at(55, ["T8", "T1a"]), [[1, ["T8"], ["T8"]], [2, ["T8"], []], [3, ["T8"], []], [4, ["T1a"], ["T1a"]], [5, ["T8"], []], [6, ["T8"], []], [7, ["T8"], []]]);
  assert.deepEqual(at(45, ["T8"]).filter(([n]) => n === 1), [[1, ["T8"], []]], "another epic: the task ID alone still links (R7) but names no task of this epic");
});

// ---- R145: a successor filed under another epic (malmun #55 → #59, 2026-12-06) ----

const E55 = epicLabel("o/r#55");
const E59 = epicLabel("o/r#59");

/** A (#55, ended) → B (#59, idle, archived) → C (#59, running): #55's chain cannot see B under its own label. */
function crossEpic(aStatus = "closed"): { ls: LsAgent[]; infos: Map<string, InspectInfo> } {
  const [shape] = fixture<LsAgent[]>("paseo-ls.json");
  const a = (id: string, labels: Record<string, string>, status: string) => ({ ...shape, id, labels, status, name: id.slice(-1) });
  const real = fixture<Record<string, any>>("paseo-inspect.json");
  const [alive] = Object.values(real);
  const info = { ...alive, Id: A, Status: aStatus, Archived: aStatus === "closed", CreatedAt: "2026-12-06T07:43:30.000Z", UpdatedAt: "2026-12-06T08:21:06.000Z" };
  return {
    ls: [
      a(A, { "relay-epic": E55 }, aStatus),
      a(B, { "relay-epic": E59, "handoff-from": A }, "idle"),
      a(C, { "relay-epic": E59, "handoff-from": B }, "running"),
    ],
    infos: new Map([[A, info as InspectInfo]]),
  };
}

test("C288 (R145): a successor under another epic label ends the node and names that epic", () => {
  const { ls, infos } = crossEpic();
  const { main } = buildLanes(ls, E55, infos);
  assert.deepEqual(main.map((n) => n.agentId), [A], "B and C are #59's nodes, not #55's");
  assert.deepEqual([main[0].alive, main[0].successorId, main[0].successorEpic, main[0].reason], [false, B, "o/r#59", "다른 에픽으로 교대"]);

  const idle = crossEpic("idle");
  const live = buildLanes(idle.ls, E55, idle.infos).main[0];
  assert.deepEqual([live.alive, live.endedAt, live.reason], [false, "2026-12-06T08:21:06.000Z", "다른 에픽으로 교대"],
    "an idle tip that handed off to another epic is ended at its own UpdatedAt");

  const bare = crossEpic("idle");
  bare.ls[1] = { ...bare.ls[1], labels: { "handoff-from": A } };
  const unlabelled = buildLanes(bare.ls, E55, bare.infos).main[0];
  assert.deepEqual([unlabelled.alive, unlabelled.successorId, unlabelled.successorEpic], [false, B, null], "an unlabelled successor still ends it");

  const odd = crossEpic("idle");
  odd.ls[1] = { ...odd.ls[1], labels: { "relay-epic": "7a7a", "handoff-from": A } };
  assert.equal(buildLanes(odd.ls, E55, odd.infos).main[0].successorEpic, null, "a label that is not owner/repo#n is not shown");
});

test("C288 (R145): an in-chain successor wins and carries no epic; a lane's last session follows the same rule", () => {
  const label = epicLabel("o/r#43");
  const chain = buildChain(agents(label).filter((a) => a.id !== D), label, inspects());
  assert.deepEqual(chain.map((n) => [n.reason, n.successorEpic]), [["후속 세션으로 교대", null], ["후속 세션으로 교대", null], [null, null]]);

  const { ls, infos } = crossEpic("idle");
  ls[0] = { ...ls[0], labels: { ...ls[0].labels, "relay-task": "T3" } };
  const split = buildLanes(ls, E55, infos);
  assert.deepEqual(split.lanes.map((l) => [l.task, l.nodes.map((n) => [n.alive, n.reason])]), [["T3", [[false, "다른 에픽으로 교대"]]]],
    "a lane re-filed under another epic has no live node");
});

test("C288 (R145): the chain state of a tip that went on under another epic outranks markers and records, not 완료 or a live lane", () => {
  const moved = { alive: false, reason: "다른 에픽으로 교대" as const };
  const base = { paseoKnown: true, issueClosed: false, checklist: { done: 1, total: 3 }, last: moved, pendingCount: 0, marker: null, laneAlive: false } as const;
  const cases: [string, Parameters<typeof deriveChainState>[0], ReturnType<typeof deriveChainState>][] = [
    ["moved on", base, "다른 에픽에서 이어짐"],
    ["moved on + stop marker", { ...base, marker: { reason: "stop", honored: true } }, "다른 에픽에서 이어짐"],
    ["moved on + honored after-task", { ...base, marker: { reason: "after-task", honored: true } }, "다른 에픽에서 이어짐"],
    ["moved on + unreadable marker", { ...base, marker: undefined }, "다른 에픽에서 이어짐"],
    ["moved on + live lane", { ...base, laneAlive: true }, "진행 중"],
    ["moved on + issue closed", { ...base, issueClosed: true }, "완료"],
    ["in-chain handoff is not moved on", { ...base, last: { alive: false, reason: "후속 세션으로 교대" } }, "종료 · 원인 확인 안 됨"],
  ];
  for (const [name, input, expected] of cases) assert.deepEqual(deriveChainState(input), expected, name);
});

test("C288 (R145): of several outside successors the first by agent id wins; an in-group successor beats an outside one; an over-long epic is not sent", () => {
  const X5 = "aaaaaaaa-0000-4000-8000-000000000005";
  const X9 = "aaaaaaaa-0000-4000-8000-000000000009";
  const two = crossEpic("idle");
  two.ls.splice(1, 0, { ...two.ls[1], id: X9, labels: { "relay-epic": epicLabel("o/r#61"), "handoff-from": A } });
  two.ls.push({ ...two.ls[1], id: X5, labels: { "relay-epic": epicLabel("o/r#60"), "handoff-from": A } });
  const outside = two.ls.filter((a) => a.labels["handoff-from"] === A).map((a) => a.id);
  assert.deepEqual(outside, [X9, B, X5], "ls lists the larger id first, so an unsorted pick would be wrong");
  assert.deepEqual([buildLanes(two.ls, E55, two.infos).main[0].successorId, buildLanes(two.ls, E55, two.infos).main[0].successorEpic], [B, "o/r#59"]);

  const mixed = crossEpic("idle");
  const M = "aaaaaaaa-0000-4000-8000-000000000008";
  mixed.ls.push({ ...mixed.ls[0], id: M, status: "idle", labels: { "relay-epic": E55, "handoff-from": A } });
  mixed.infos.set(M, { ...mixed.infos.get(A)!, Id: M, Status: "idle", Archived: false, CreatedAt: "2026-12-06T08:30:00.000Z" });
  const main = buildLanes(mixed.ls, E55, mixed.infos).main;
  assert.deepEqual(main.map((n) => [n.agentId, n.successorId, n.successorEpic, n.reason]), [[A, M, null, "후속 세션으로 교대"], [M, null, null, null]]);

  const long = crossEpic();
  long.ls[1] = { ...long.ls[1], labels: { "relay-epic": epicLabel(`o/${"r".repeat(300)}#59`), "handoff-from": A } };
  const node = buildLanes(long.ls, E55, long.infos).main[0];
  assert.deepEqual([node.alive, node.successorId, node.successorEpic], [false, B, null]);
});

test("C288 (R145): 다른 에픽에서 이어짐 sorts with the ended states", () => {
  const cards = [
    { state: "완료" as const, updatedAt: "2026-12-06T09:00:00.000Z" },
    { state: "다른 에픽에서 이어짐" as const, updatedAt: "2026-12-06T08:00:00.000Z" },
    { state: "종료 · 원인 확인 안 됨" as const, updatedAt: "2026-12-06T07:00:00.000Z" },
    { state: "진행 중" as const, updatedAt: "2026-12-06T06:00:00.000Z" },
  ];
  assert.deepEqual(sortCards(cards).map((c) => c.state), ["진행 중", "다른 에픽에서 이어짐", "종료 · 원인 확인 안 됨", "완료"]);
});
