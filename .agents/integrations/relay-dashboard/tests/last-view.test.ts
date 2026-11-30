import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { FIRST_VIEW, readLastView, writeLastView } from "../client/logic/last-view";
import type { ApprovalsOutput, EpicOutput, OverviewOutput } from "../shared/contracts";
import { HERE } from "./helpers";
import { renderScreen, type RNode, type Rendered } from "./render/render";

// Spec 2026-11-30-relay-last-view: the screen reopens on its last inner tab and epic (LV-C1..C3).

const UI = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as {
  now: string; data: { overview: OverviewOutput; approvals: ApprovalsOutput; epics: Record<string, EpicOutput> };
};
const EPIC = UI.data.epics["41"];

beforeEach(() => writeLastView(FIRST_VIEW));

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
