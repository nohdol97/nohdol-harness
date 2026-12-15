import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { FIRST_FILTERS, FIRST_VIEW, readFilters, readLastView, writeFilters, writeLastView } from "../client/logic/last-view";
import type { ApprovalsOutput, EpicOutput, OverviewOutput } from "../shared/contracts";
import { HERE } from "./helpers";
import { renderScreen, type RNode, type Rendered } from "./render/render";

// Spec 2026-11-30-relay-last-view: the screen reopens on its last inner tab and epic (LV-C1..C3).

const UI = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as {
  now: string; data: { overview: OverviewOutput; approvals: ApprovalsOutput; epics: Record<string, EpicOutput> };
};
const EPIC = UI.data.epics["41"];

beforeEach(() => {
  writeLastView(FIRST_VIEW);
  writeFilters(FIRST_FILTERS);
});

test("LV-C1 (LV-R1·R3·R5): the last view starts at the overview, returns what was written, and an epic tab without an epic reads as the overview", () => {
  assert.deepEqual(readLastView(), { tab: "overview", selected: null }, "first value");
  writeLastView({ tab: "epic", selected: { repo: "example/web", issue: 41 } });
  assert.deepEqual(readLastView(), { tab: "epic", selected: { repo: "example/web", issue: 41 } });
  writeLastView({ tab: "approvals", selected: { repo: "example/web", issue: 41 } });
  assert.deepEqual(readLastView(), { tab: "approvals", selected: { repo: "example/web", issue: 41 } }, "another tab keeps the epic (LV-R3)");
  writeLastView({ tab: "epic", selected: null });
  assert.deepEqual(readLastView(), { tab: "overview", selected: null }, "LV-R3: epic without an epic opens the overview");
});

// ---- the full screen, drawn, pressed, then drawn again as after an unmount ----

const all = (n: RNode): RNode[] => [n, ...n.children.flatMap(all)];
const pressables = (r: Rendered) => r.byType("Pressable");
const tabOf = (r: Rendered, name: string) => pressables(r).find((b) => b.label?.startsWith(name))!;
const selectedTab = (r: Rendered) => ["전체 현황", "에픽 상세", "승인 대기함"].filter((t) => tabOf(r, t).attrs["aria-selected"] === "true");
const screen = (epic: EpicOutput, keepLastView: boolean) =>
  renderScreen({ screen: "screen", now: UI.now, keepLastView, data: { overview: UI.data.overview, approvals: UI.data.approvals, epic } });
const openEpic41 = async (epic: EpicOutput) => {
  const first = await screen(epic, false);
  assert.deepEqual(selectedTab(first), ["전체 현황"], "a fresh load opens the overview");
  first.press(pressables(first).find((b) => b.label === "example/web #41 결제 모듈 리팩터 상세")!);
};
const assertEpic41 = (r: Rendered) => {
  assert.deepEqual(selectedTab(r), ["에픽 상세"]);
  assert.equal(r.byTestID("card").length, 0, "the overview is not drawn");
  const nodes = all(r.root);
  assert.ok(nodes.some((n) => n.role === "header" && n.text === "태스크"), "an epic detail is drawn");
  assert.ok(nodes.some((n) => n.type === "Text" && n.text === "결제 모듈 리팩터"), "it is #41's");
};

test("LV-C2 (LV-R2): an epic opened from the overview, then 「승인 대기함」, survive the screen being drawn again", async () => {
  await openEpic41(EPIC);
  const again = await screen(EPIC, true);
  assertEpic41(again);
  again.press(tabOf(again, "승인 대기함"));
  const approvals = await screen(EPIC, true);
  assert.deepEqual(selectedTab(approvals), ["승인 대기함"]);
  assert.equal(tabOf(approvals, "에픽 상세").disabled, false, "the chosen epic stays: 「에픽 상세」 is pressable (LV-R3)");
  approvals.press(tabOf(approvals, "에픽 상세"));
  assertEpic41(await screen(EPIC, true));
});

test("LV-C3 (LV-R4): the parallel panel is not reopened; the same epic detail is", async () => {
  const epic = structuredClone(EPIC);
  epic.parallel = { state: "fresh", source: "github", checkedAt: epic.epic.checkedAt, value: [{ id: "C6", candidate: true, reason: null }] };
  await openEpic41(epic);
  const detail = await screen(epic, true);
  assertEpic41(detail);
  const [parallel] = pressables(detail).filter((b) => b.text === "병렬");
  assert.ok(parallel, "C6 offers 「병렬」");
  detail.press(parallel);
  const again = await screen(epic, true);
  assertEpic41(again);
  assert.ok(!all(again.root).some((n) => /병렬 세션|미리 보기를 읽는 중/.test(n.text)), "no parallel panel");
});

// ---- 2026-12-15-relay-my-prs 필터 기억 개정: MP-C22·C23 ----

test("MP-C22 (MP-R22·R24 ①): the filters start at the first values, merge partial writes, drop folds, repair unknown enums, and stay apart from the view", () => {
  assert.deepEqual(readFilters(), {
    overview: { mode: "project", open: {}, query: "", archived: false }, remainingOnly: true, prs: { project: "*", state: "all" },
  }, "first value");
  writeFilters({ remainingOnly: false });
  writeFilters({ prs: { project: "o/web", state: "MERGED" } });
  writeFilters({ overview: { mode: "status", open: { "status:waiting": false }, query: "결제", archived: true } });
  assert.deepEqual(readFilters(), {
    overview: { mode: "status", open: {}, query: "결제", archived: true }, remainingOnly: false, prs: { project: "o/web", state: "MERGED" },
  }, "every write kept, the folds dropped (MP-R23)");
  writeLastView({ tab: "prs", selected: null });
  assert.equal(readFilters().prs.project, "o/web", "a view write leaves the filters");
  writeFilters({ remainingOnly: true });
  assert.deepEqual(readLastView(), { tab: "prs", selected: null }, "a filter write leaves the view");
  writeFilters({ prs: { project: "o/web", state: "BOGUS" as never }, overview: { mode: "grid" as never, open: {}, query: "", archived: false } });
  assert.deepEqual([readFilters().prs, readFilters().overview.mode], [{ project: "o/web", state: "all" }, "project"], "unknown enums read as the first values");
});

const archiveOf = (...cards: [string, number][]) => ({ state: "fresh", source: "harness", checkedAt: UI.now, value: cards.map(([repo, number]) => ({ repo, number, archivedAt: UI.now })) }) as const;
const drawAll = (keepLastView: boolean) => renderScreen({
  screen: "screen", now: UI.now, keepLastView,
  data: { overview: UI.data.overview, approvals: UI.data.approvals, epic: EPIC, archive: archiveOf(["example/docs", 7]) },
});
const checkbox = (r: Rendered) => pressables(r).find((p) => p.role === "checkbox" && p.label === "남은 것만 보기")!;
const toggle = (r: Rendered, name: string) => pressables(r).find((p) => p.label === name || p.label?.startsWith(`${name} · `))!;
const search = (r: Rendered) => all(r.root).find((n) => n.type === "TextInput" && n.label === "에픽 검색")!;

test("MP-C23 (MP-R23·R25): grouping, search, 보관함 and 「남은 것만」 survive the screen being drawn again; section folds do not; no RPC", async () => {
  const drawn: Rendered[] = [];
  const draw = async () => { const r = await drawAll(true); drawn.push(r); return r; };
  const first = await drawAll(false);
  drawn.push(first);
  first.press(pressables(first).find((b) => b.label === "example/web #41 결제 모듈 리팩터 상세")!);
  const epic = await draw();
  assert.equal(checkbox(epic).attrs["aria-checked"], "true", "「남은 것만」 starts on");
  epic.press(checkbox(epic));
  const epicAgain = await draw();
  assert.equal(checkbox(epicAgain).attrs["aria-checked"], "false", "「남은 것만」 off survives");
  epicAgain.press(tabOf(epicAgain, "전체 현황"));
  const overview = await draw();
  const head = pressables(overview).find((p) => p.attrs["aria-expanded"] === "true")!;
  assert.ok(head, "a section head, open");
  overview.press(head);
  const folded = await draw();
  assert.equal(pressables(folded).find((p) => p.label === head.label)?.attrs["aria-expanded"], "true", "a fold is not kept (D155)");
  folded.press(toggle(folded, "상태"));
  const status = await draw();
  assert.equal(toggle(status, "상태").attrs["aria-selected"], "true", "「상태」 grouping survives");
  status.type(search(status), "결제");
  const searched = await draw();
  assert.equal(search(searched).text, "결제", "the search words survive");
  searched.press(toggle(searched, "보관함"));
  const archived = await draw();
  assert.deepEqual([toggle(archived, "상태").attrs["aria-selected"], search(archived).text, toggle(archived, "보관함").attrs["aria-selected"]], ["true", "결제", "true"]);
  archived.press(tabOf(archived, "에픽 상세"));
  assert.equal(checkbox(await draw()).attrs["aria-checked"], "false", "still off after the other tabs");
  for (const r of drawn) assert.deepEqual(r.calls.rpc, [], "no RPC");
});

