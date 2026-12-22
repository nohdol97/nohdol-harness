import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import { screenNavigation } from "../client/logic/sidebar-view";
import type { ApprovalsOutput, OverviewOutput } from "../shared/contracts";
import { HERE } from "./helpers";
import { renderScreen, type RNode } from "./render/render";
import { THEME } from "./render/theme";

// 2026-12-16-relay-sidebar-view: SV-C2 (ref conversion) and SV-C3 (compact body in the sidebar view).

const ref = <K extends "agent" | "workspace">(kind: K, id: string) => ({ kind, key: `${kind}:h:${id}`, hostId: "h", id });
const agents = [ref("agent", "a1"), ref("agent", "a2")] as unknown as AgentRef[];
const workspaces = [ref("workspace", "w1"), ref("workspace", "w2")] as unknown as WorkspaceRef[];

function setup() {
  const calls: unknown[][] = [];
  const navigation = {
    openAgent: (r: unknown) => calls.push(["openAgent", r]),
    openWorkspace: (r: unknown) => calls.push(["openWorkspace", r]),
    openTerminal: () => calls.push(["openTerminal"]),
    openProject: () => calls.push(["openProject"]),
  };
  const dismiss = () => calls.push(["dismiss"]);
  return { calls, nav: screenNavigation(agents, workspaces, navigation, dismiss) };
}

test("SV-C2 (SV-R4): openAgent finds the ref by id, dismisses first, then opens it; no match calls nothing", () => {
  const hit = setup();
  hit.nav.openAgent({ agentId: "a2" });
  assert.deepEqual(hit.calls, [["dismiss"], ["openAgent", agents[1]]]);
  const miss = setup();
  miss.nav.openAgent({ agentId: "gone" });
  assert.deepEqual(miss.calls, []);
});

test("SV-C2 (SV-R4): openWorkspace finds the ref by id, dismisses first, then opens it; no match calls nothing", () => {
  const hit = setup();
  hit.nav.openWorkspace({ workspaceId: "w2" });
  assert.deepEqual(hit.calls, [["dismiss"], ["openWorkspace", workspaces[1]]]);
  const miss = setup();
  miss.nav.openWorkspace({ workspaceId: "gone" });
  assert.deepEqual(miss.calls, []);
});

const UI = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as {
  now: string;
  data: { overview: OverviewOutput; approvals: ApprovalsOutput };
};
const all = (n: RNode): RNode[] => [n, ...n.children.flatMap(all)];
const parentOf = (root: RNode, target: RNode): RNode | undefined => all(root).find((n) => n.children.includes(target));

test("SV-C3 (SV-R2·R3): the sidebar view draws the compact body even when layout.compact is false; the screen draws the wide one", async () => {
  const data = { overview: UI.data.overview, approvals: UI.data.approvals };
  const layout = { compact: false, platform: "web" };
  const view = await renderScreen({
    screen: { component: "SidebarView", props: { theme: THEME, layout, active: { workspace: null, agent: null }, navigation: { openAgent() {}, openWorkspace() {}, openTerminal() {}, openProject() {} }, dismiss() {} } },
    data, now: UI.now,
  });
  const wide = await renderScreen({ screen: "screen", compact: false, data, now: UI.now });
  const padding = (r: typeof view) => r.byType("ScrollView")[0].style.padding;
  assert.equal(padding(view), "12px", "sidebar view: compact padding");
  assert.equal(padding(wide), "24px", "screen with the same layout: wide padding");
  const refresh = (r: typeof view) => parentOf(r.root, all(r.root).find((n) => n.label === "지금 다시 읽기")!)!;
  assert.ok(refresh(view).children.every((k) => k.style.flex !== "1"), "sidebar view: no spacer in the header row");
  assert.ok(refresh(wide).children.some((k) => k.style.flex === "1"), "screen: spacer present");
  // SV-C13: the same fixed header sits above the scrolling project list in both layouts.
  for (const screen of [view, wide]) {
    const body = screen.byType("ScrollView")[0];
    const header = refresh(screen);
    assert.ok(!all(body).includes(header), "refresh stays outside the scrolling body");
    for (const label of ["전체 현황", "에픽 상세", "승인 대기함", "내 PR"]) {
      assert.ok(all(header).some((n) => n.label?.startsWith(label)), label);
    }
    assert.ok(all(body).some((n) => n.testID?.startsWith("section:")), "project list scrolls");
  }
  assert.equal(view.byType("Text").some((t) => t.text === "이어달리기 관제"), true, "same body as the screen: its title");
});

// ---- 2026-12-21 view-switch revision: SV-C7 (query), SV-C8 (drawing), SV-C9 (open, remember, archive), SV-C10 (switch) ----

const NOW = "2026-12-21T05:00:00.000Z";
const snap = (id: string, project: [string, string], over: Partial<Record<string, unknown>> = {}) => ({
  ref: ref("workspace", id), hostId: "h", id, projectId: project[0], projectDisplayName: project[1], name: id, title: null,
  pinnedAt: null, lastPromptAt: null, createdAt: null, background: false, indicator: "done", indicatorLabel: null,
  statusEnteredAt: null, labels: [], kind: "checkout", ...over,
});
const WEB: [string, string] = ["p-web", "web"];
const API: [string, string] = ["p-api", "api"];
const PIN = "2026-11-01T00:00:00.000Z";
const SNAPSHOTS = [
  snap("old", WEB, { createdAt: "2026-12-20T01:00:00.000Z", statusEnteredAt: "2026-12-21T04:50:00.000Z" }),
  snap("new", API, { createdAt: "2026-12-21T01:00:00.000Z", title: "API 작업", indicator: "running", labels: ["relay"] }),
  snap("pin", WEB, { createdAt: "2026-12-01T01:00:00.000Z", pinnedAt: PIN, indicator: "needs_input" }),
  snap("pin2", API, { createdAt: "2026-12-10T01:00:00.000Z", pinnedAt: PIN }),
  snap("none", WEB, { indicator: "failed" }),
  snap("bad", WEB, { createdAt: "not a time", indicator: "attention", kind: "worktree" }),
  snap("made", API, { createdAt: "2026-12-19T01:00:00.000Z", kind: "worktree" }),
  snap("bg", API, { createdAt: "2026-12-21T04:00:00.000Z", background: true }),
];
const byId = (id: string) => SNAPSHOTS.find((w) => w.id === id)!;

test("SV-C7 (SV-R8): 「고정됨」 first, then projects in first-item order; newest creation first, none or unreadable last; background left out", async () => {
  const { createCollectionQuery } = await import("../node_modules/@getpaseo/plugin/dist/client/query.js");
  const { WORKSPACE_QUERY, PINNED_KEY, workspaceName } = await import("../client/logic/workspace-header");
  const groups = createCollectionQuery()(SNAPSHOTS as never[], WORKSPACE_QUERY as never) as { key: string; title: string; items: { id: string }[] }[];
  assert.deepEqual(groups.map((g) => [g.key, g.title, g.items.map((r) => r.id)]), [
    [PINNED_KEY, "고정됨", ["pin2", "pin"]],
    ["p-api", "api", ["new", "made"]],
    ["p-web", "web", ["old", "none", "bad"]],
  ]);
  assert.equal(workspaceName({ title: "T", name: "n" }), "T");
  assert.equal(workspaceName({ title: null, name: "n" }), "n");
});

test("SV-C9 (SV-R9): opening a workspace ref dismisses first, then opens that ref", async () => {
  const { openWorkspaceRef } = await import("../client/logic/sidebar-view");
  const calls: unknown[][] = [];
  const navigation = { openWorkspace: (r: unknown) => calls.push(["openWorkspace", r]), openAgent() {}, openTerminal() {}, openProject() {} };
  openWorkspaceRef(navigation, () => calls.push(["dismiss"]), workspaces[1]);
  assert.deepEqual(calls, [["dismiss"], ["openWorkspace", workspaces[1]]]);
});

test("SV-C9 (SV-R12): archiveWorkspace archives the ref and reads error, a missing archivedAt and a throw as the failure text", async () => {
  const { archiveWorkspace } = await import("../client/logic/sidebar-view");
  const api = (answer: () => unknown) => {
    const seen: unknown[] = [];
    return { seen, paseo: { workspaces: { ref: (r: unknown) => ({ archive: async () => (seen.push(r), answer()) }) } } as never };
  };
  const ok = api(() => ({ archivedAt: NOW, error: null }));
  assert.equal(await archiveWorkspace(ok.paseo, workspaces[0]), null);
  assert.deepEqual(ok.seen, [workspaces[0]]);
  assert.equal(await archiveWorkspace(api(() => ({ archivedAt: null, error: "dirty worktree" })).paseo, workspaces[0]), "dirty worktree");
  assert.equal(await archiveWorkspace(api(() => ({ archivedAt: null, error: null })).paseo, workspaces[0]), "보관되지 않음");
  assert.equal(await archiveWorkspace(api(() => { throw new Error("boom"); }).paseo, workspaces[0]), "boom");
});

const B2_EXEMPT = new Set(["data", "value", "warn", "lines", "note"]);
function fixedTexts(n: RNode, exempt = false): RNode[] {
  const ex = exempt || (n.testID !== null && B2_EXEMPT.has(n.testID));
  return [...(n.type === "Text" && !ex ? [n] : []), ...n.children.flatMap((c) => fixedTexts(c, ex))];
}
const pathTo = (root: RNode, target: RNode): RNode[] | null => {
  if (root === target) return [root];
  for (const c of root.children) {
    const p = pathTo(c, target);
    if (p) return [root, ...p];
  }
  return null;
};
function assertBudget(r: { root: RNode; byType(t: string): RNode[] }) {
  for (const t of fixedTexts(r.root)) assert.ok([...t.text].length <= 12, `「${t.text}」: B2 12 max`);
  for (const icon of r.byType("Icon")) {
    const path = pathTo(r.root, icon)!;
    assert.ok(path.some((n) => n.label) || path.at(-2)!.children.some((c) => c.type === "Text"), "B5: the icon keeps its meaning");
  }
}
const nameButtons = (r: { byType(t: string): RNode[] }) => r.byType("Pressable").filter((p) => p.label?.includes(" · "));
const archiveButtons = (r: { byType(t: string): RNode[] }) => r.byType("Pressable").filter((p) => p.label?.endsWith(" 보관"));
const listProps = (over: Record<string, unknown> = {}) => ({
  colors: THEME.colors, active: ref("workspace", "old"), onOpen() {}, onArchive: async () => null, hoverOnly: true, now: Date.parse(NOW), ...over,
});
const drawList = (over: Record<string, unknown> = {}, ws: unknown[] = SNAPSHOTS) =>
  renderScreen({ screen: { component: "WorkspaceList", props: listProps(over) }, data: {}, now: NOW, workspaces: ws as never });

test("SV-C8 (SV-R8·R11): sections and rows in SV-C7 order, the open row selected, a status mark per indicator, labels and the status time", async () => {
  const r = await drawList();
  assert.deepEqual(r.byTestID("data").map((d) => d.text), ["pin2", "pin", "api", "API 작업", "relay", "made", "web", "old", "none", "bad"]);
  assert.equal(r.byType("Text").filter((t) => t.text === "고정됨").length, 1, "the pinned section head");
  assert.deepEqual(nameButtons(r).map((p) => [p.label, p.attrs["aria-selected"]]), [
    ["pin2 · 완료", "false"], ["pin · 입력 필요", "false"], ["API 작업 · 실행 중", "false"], ["made · 완료", "false"],
    ["old · 완료", "true"], ["none · 실패", "false"], ["bad · 새 결과", "false"],
  ]);
  assert.ok(nameButtons(r).every((p) => p.style["min-height"] === "44px"), "name buttons are 44px high");
  const marks = r.byTestID("status");
  const mark = (label: string) => marks.find((m) => m.label === label)!;
  const kids = (m: RNode) => m.children[0];
  assert.equal(kids(mark("실행 중")).style["border-color"], THEME.colors.accent, "running: an accent ring");
  assert.equal(kids(mark("실행 중")).style["border-width"], "2px");
  assert.equal(kids(mark("입력 필요")).attrs["data-icon"], "TriangleAlert", "needs input: the alert icon");
  assert.equal(kids(mark("실패")).style["background-color"], THEME.colors.statusDanger, "failed: a danger dot");
  assert.equal(kids(mark("새 결과")).style["background-color"], THEME.colors.statusSuccess, "attention: a success dot");
  assert.equal(kids(mark("완료")).style.opacity, "0.3", "done: a faint dot");
  // Pointer layout: the status time shows and the archive buttons wait for hover.
  assert.deepEqual(r.byTestID("value").map((v) => v.text), ["10분 전"]);
  assert.equal(archiveButtons(r).length, 0);
  assertBudget(r);
  // Touch layout: an archive button on every row, no status time.
  const touch = await drawList({ hoverOnly: false });
  assert.equal(archiveButtons(touch).length, 7);
  assert.ok(archiveButtons(touch).every((p) => p.style["min-height"] === "44px"));
  assert.equal(touch.byTestID("value").length, 0);
  assertBudget(touch);
  const empty = await drawList({}, []);
  assert.equal(empty.byType("Text").some((t) => t.text === "워크스페이스 없음"), true);
});

test("SV-C8 (SV-R13): a section shows 7 rows plus later rows that are not done, the rest behind 「더 보기 N」", async () => {
  const many = Array.from({ length: 10 }, (_, i) => snap(`m${i}`, ["p-m", "many"], {
    createdAt: new Date(Date.parse(NOW) - (i + 1) * 3_600_000).toISOString(), indicator: i === 9 ? "running" : "done",
  }));
  const r = await drawList({ active: null }, many);
  assert.deepEqual(nameButtons(r).map((p) => p.label!.split(" · ")[0]), ["m0", "m1", "m2", "m3", "m4", "m5", "m6", "m9"]);
  const more = r.byType("Pressable").find((p) => p.label === "더 보기 2")!;
  assert.ok(more, "the more link names the hidden count");
  assert.deepEqual(more.children.map((c) => c.text), ["더 보기", "2"]);
  assertBudget(r);
  // The open workspace stays out of 「더 보기」 even when done and past the limit.
  const open = await drawList({ active: many[8].ref }, many);
  assert.ok(nameButtons(open).some((p) => p.label === "m8 · 완료"), "the open row is kept");
  assert.ok(open.byType("Pressable").some((p) => p.label === "더 보기 1"));
});

test("SV-C9 (SV-R9·R12): a row opens its ref; an idle checkout archives at once, a worktree or a running agent waits for the confirm line", async () => {
  const opened: unknown[] = [];
  const archived: unknown[] = [];
  const r = await drawList({ hoverOnly: false, onOpen: (x: unknown) => opened.push(x), onArchive: async (x: unknown) => (archived.push(x), null) });
  r.press(nameButtons(r).find((p) => p.label === "API 작업 · 실행 중")!);
  assert.deepEqual(opened, [byId("new").ref]);
  r.press(archiveButtons(r).find((p) => p.label === "API 작업 보관")!);
  assert.deepEqual(archived, [], "a running agent's workspace does not archive on the first press");
  r.press(archiveButtons(r).find((p) => p.label === "made 보관")!);
  assert.deepEqual(archived, [], "a worktree does not archive on the first press");
  r.press(archiveButtons(r).find((p) => p.label === "old 보관")!);
  assert.deepEqual(archived, [byId("old").ref], "an idle checkout archives on the first press");
});

const sidebarProps = (calls: unknown[][] = [], layout = { compact: false, platform: "web" }) => ({
  theme: THEME, layout, active: { workspace: ref("workspace", "old"), agent: null },
  navigation: { openAgent() {}, openWorkspace: (r: unknown) => calls.push(["openWorkspace", r]), openTerminal() {}, openProject() {} },
  dismiss: () => calls.push(["dismiss"]),
});
const switchButtons = (r: { byType(t: string): RNode[] }) => r.byType("Pressable").filter((p) => p.label === "관제" || p.label === "워크스페이스");
const hasRelayTitle = (r: { byType(t: string): RNode[] }) => r.byType("Text").some((t) => t.text === "이어달리기 관제");

test("SV-C10 (SV-R7·R10): the sidebar view opens on 「관제」 with the switch header; 「워크스페이스」 in memory draws the list instead; the screen has no switch", async () => {
  const data = { overview: UI.data.overview, approvals: UI.data.approvals };
  const relay = await renderScreen({ screen: { component: "SidebarView", props: sidebarProps() }, data, now: UI.now, workspaces: SNAPSHOTS as never });
  assert.deepEqual(switchButtons(relay).map((p) => [p.label, p.attrs["aria-selected"]]), [["관제", "true"], ["워크스페이스", "false"]]);
  assert.ok(switchButtons(relay).every((p) => p.style["min-height"] === "44px"), "switch buttons are 44px high");
  for (const t of switchButtons(relay).flatMap((p) => fixedTexts(p))) assert.ok([...t.text].length <= 12, `「${t.text}」: B2 12 max`);
  assert.ok(hasRelayTitle(relay), "relay body drawn");
  assert.equal(relay.byTestID("workspace-list").length, 0, "no workspace list beside the relay body");

  // SV-C9 (SV-R10): pressing a switch button writes the mode to the client module's memory.
  relay.press(switchButtons(relay)[1]);
  assert.equal(relay.sidebarMode(), "workspaces");
  const calls: unknown[][] = [];
  const list = await renderScreen({ screen: { component: "SidebarView", props: sidebarProps(calls) }, data, now: UI.now, workspaces: SNAPSHOTS as never, keepLastView: true });
  assert.deepEqual(switchButtons(list).map((p) => [p.label, p.attrs["aria-selected"]]), [["관제", "false"], ["워크스페이스", "true"]]);
  assert.equal(list.byTestID("workspace-list").length, 1, "the workspace list is drawn");
  assert.ok(!hasRelayTitle(list), "no relay body beside the list");
  assert.equal(archiveButtons(list).length, 0, "wide web layout: archive waits for hover");
  assertBudget(list);
  // SV-C9 (SV-R9) through the sidebar view: dismiss, then open the row's ref; the mode stays.
  list.press(nameButtons(list).find((p) => p.label === "made · 완료")!);
  assert.deepEqual(calls, [["dismiss"], ["openWorkspace", byId("made").ref]]);
  assert.equal(list.sidebarMode(), "workspaces");
  list.press(switchButtons(list)[0]);
  assert.equal(list.sidebarMode(), "relay");

  // SV-R12 through the sidebar view on a touch layout: the host API archives the row's ref.
  const touch = await renderScreen({ screen: { component: "SidebarView", props: sidebarProps([], { compact: true, platform: "ios" }) }, data, now: UI.now, workspaces: SNAPSHOTS as never, sidebarMode: "workspaces" });
  touch.press(archiveButtons(touch).find((p) => p.label === "pin2 보관")!);
  assert.deepEqual(touch.archived, [byId("pin2").ref]);

  // A fresh render (an app reload) starts on 「관제」 again (SV-R10, LV-R5).
  const reload = await renderScreen({ screen: { component: "SidebarView", props: sidebarProps() }, data, now: UI.now, workspaces: SNAPSHOTS as never });
  assert.ok(hasRelayTitle(reload) && reload.byTestID("workspace-list").length === 0, "first mode is 「관제」");

  const screen = await renderScreen({ screen: "screen", data, now: UI.now, workspaces: SNAPSHOTS as never });
  assert.equal(switchButtons(screen).length, 0, "the screen has no switch header");
});

test("R167: card opens the last agent's workspace and keeps the sidebar detail selected", async () => {
  const data = { overview: UI.data.overview, approvals: UI.data.approvals };
  const session = data.overview.cards.find((c) => c.number === 41)!.session;
  assert.ok(session.state !== "unknown" && session.value);
  const id = session.value.agentId;
  const target = snap("target", WEB);
  const agents = [{ id, hostId: "h", ref: ref("agent", id), workspace: target.ref }];
  const input = { data, now: UI.now, agents, workspaces: [snap("other", WEB), target] };
  const calls: unknown[][] = [];
  const sidebar = { component: "SidebarView", props: sidebarProps(calls) };
  const view = await renderScreen({ ...input, screen: sidebar });
  const card = (r: typeof view) => r.byTestID("card-open").find((b) => b.label?.includes("web #41"))!;
  view.press(card(view));
  assert.deepEqual(calls, [["openWorkspace", target.ref]]);
  const again = await renderScreen({ ...input, screen: sidebar, keepLastView: true });
  assert.ok(again.byType("Pressable").some((b) => b.label?.startsWith("에픽 상세") && b.attrs["aria-selected"] === "true"));
  assert.equal(calls.length, 1);
  const wide = await renderScreen({ ...input, screen: "screen" });
  const tab = all(parentOf(wide.root, card(wide))!).find((b) => b.label?.startsWith("Paseo 탭 열기"))!;
  wide.press(tab);
  assert.deepEqual(wide.calls.openWorkspace, []);
  assert.deepEqual(wide.calls.openAgent, [id]);
  wide.press(card(wide));
  assert.deepEqual(wide.calls.openWorkspace, ["target"]);
  assert.deepEqual(wide.calls.openAgent, [id]);
  const missing = await renderScreen({ ...input, screen: "screen", workspaces: [] });
  missing.press(card(missing));
  assert.deepEqual(missing.calls.openWorkspace, []);
});
