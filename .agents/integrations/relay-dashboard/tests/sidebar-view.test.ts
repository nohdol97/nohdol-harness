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
  assert.equal(view.byType("Text").some((t) => t.text === "이어달리기 관제"), true, "same body as the screen: its title");
});

// ---- 2026-12-21 view-switch revision: SV-C7 (query), SV-C8 (drawing), SV-C9 (open, remember), SV-C10 (switch) ----

const NOW = "2026-12-21T05:00:00.000Z";
const snap = (id: string, project: [string, string], over: Partial<Record<string, unknown>> = {}) => ({
  ref: ref("workspace", id), hostId: "h", id, projectId: project[0], projectDisplayName: project[1], name: id, title: null,
  pinnedAt: null, lastPromptAt: null, createdAt: null, background: false, ...over,
});
const WEB: [string, string] = ["p-web", "web"];
const API: [string, string] = ["p-api", "api"];
const SNAPSHOTS = [
  snap("old", WEB, { lastPromptAt: "2026-12-20T01:00:00.000Z" }),
  snap("new", API, { lastPromptAt: "2026-12-21T01:00:00.000Z", title: "API 작업" }),
  snap("pin", WEB, { lastPromptAt: "2026-12-01T01:00:00.000Z", pinnedAt: "2026-11-01T00:00:00.000Z" }),
  snap("none", WEB),
  // No prompt yet: its creation is newer than its sibling's last prompt (the createdAt fallback).
  snap("made", API, { createdAt: "2026-12-21T02:00:00.000Z" }),
  // An unreadable last prompt falls back to the creation too.
  snap("bad", WEB, { lastPromptAt: "not a time", createdAt: "2026-12-20T12:00:00.000Z" }),
  snap("bg", API, { lastPromptAt: "2026-12-21T04:00:00.000Z", background: true }),
];

test("SV-C7 (SV-R8): the list query groups by project in first-item order, pinned first then latest activity, background left out; the name is title, else name", async () => {
  const { createCollectionQuery } = await import("../node_modules/@getpaseo/plugin/dist/client/query.js");
  const { WORKSPACE_QUERY, workspaceName } = await import("../client/logic/workspace-header");
  const groups = createCollectionQuery()(SNAPSHOTS as never[], WORKSPACE_QUERY as never) as { key: string; title: string; items: { id: string }[] }[];
  assert.deepEqual(groups.map((g) => [g.key, g.title, g.items.map((r) => r.id)]), [
    ["p-web", "web", ["pin", "bad", "old", "none"]],
    ["p-api", "api", ["made", "new"]],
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

test("SV-C8 (SV-R8): the workspace list draws the SV-C7 order, marks only the open workspace, and says 「워크스페이스 없음」 when empty", async () => {
  const props = { colors: THEME.colors, active: ref("workspace", "old"), onOpen() {} };
  const r = await renderScreen({ screen: { component: "WorkspaceList", props }, data: {}, now: NOW, workspaces: SNAPSHOTS });
  assert.deepEqual(r.byTestID("data").map((d) => d.text), ["web", "pin", "bad", "old", "none", "api", "made", "API 작업"]);
  const rows = r.byType("Pressable");
  assert.deepEqual(rows.map((p) => p.label), ["pin", "bad", "old", "none", "made", "API 작업"]);
  assert.deepEqual(rows.map((p) => p.attrs["aria-selected"]), ["false", "false", "true", "false", "false", "false"]);
  assert.ok(rows.every((p) => p.style["min-height"] === "44px"), "rows are 44px high");
  assertBudget(r);
  const empty = await renderScreen({ screen: { component: "WorkspaceList", props }, data: {}, now: NOW, workspaces: [] });
  assert.equal(empty.byType("Text").some((t) => t.text === "워크스페이스 없음"), true);
  assertBudget(empty);
});

test("SV-C9 (SV-R9): pressing a row hands its ref to onOpen", async () => {
  const opened: unknown[] = [];
  const props = { colors: THEME.colors, active: null, onOpen: (r: unknown) => opened.push(r) };
  const r = await renderScreen({ screen: { component: "WorkspaceList", props }, data: {}, now: NOW, workspaces: SNAPSHOTS });
  r.press(r.byType("Pressable").find((p) => p.label === "API 작업")!);
  assert.deepEqual(opened, [SNAPSHOTS[1].ref]);
});

const sidebarProps = (calls: unknown[][] = []) => ({
  theme: THEME, layout: { compact: false, platform: "web" }, active: { workspace: ref("workspace", "old"), agent: null },
  navigation: { openAgent() {}, openWorkspace: (r: unknown) => calls.push(["openWorkspace", r]), openTerminal() {}, openProject() {} },
  dismiss: () => calls.push(["dismiss"]),
});
const switchButtons = (r: { byType(t: string): RNode[] }) => r.byType("Pressable").filter((p) => p.label === "관제" || p.label === "워크스페이스");
const hasRelayTitle = (r: { byType(t: string): RNode[] }) => r.byType("Text").some((t) => t.text === "이어달리기 관제");

test("SV-C10 (SV-R7·R10): the sidebar view opens on 「관제」 with the switch header; 「워크스페이스」 in memory draws the list instead; the screen has no switch", async () => {
  const data = { overview: UI.data.overview, approvals: UI.data.approvals };
  const relay = await renderScreen({ screen: { component: "SidebarView", props: sidebarProps() }, data, now: UI.now, workspaces: SNAPSHOTS });
  assert.deepEqual(switchButtons(relay).map((p) => [p.label, p.attrs["aria-selected"]]), [["관제", "true"], ["워크스페이스", "false"]]);
  assert.ok(switchButtons(relay).every((p) => p.style["min-height"] === "44px"), "switch buttons are 44px high");
  for (const t of switchButtons(relay).flatMap((p) => fixedTexts(p))) assert.ok([...t.text].length <= 12, `「${t.text}」: B2 12 max`);
  assert.ok(hasRelayTitle(relay), "relay body drawn");
  assert.equal(relay.byTestID("workspace-list").length, 0, "no workspace list beside the relay body");

  // SV-C9 (SV-R10): pressing a switch button writes the mode to the client module's memory.
  relay.press(switchButtons(relay)[1]);
  assert.equal(relay.sidebarMode(), "workspaces");
  const calls: unknown[][] = [];
  const list = await renderScreen({ screen: { component: "SidebarView", props: sidebarProps(calls) }, data, now: UI.now, workspaces: SNAPSHOTS, keepLastView: true });
  assert.deepEqual(switchButtons(list).map((p) => [p.label, p.attrs["aria-selected"]]), [["관제", "false"], ["워크스페이스", "true"]]);
  assert.equal(list.byTestID("workspace-list").length, 1, "the workspace list is drawn");
  assert.ok(!hasRelayTitle(list), "no relay body beside the list");
  assertBudget(list);
  // SV-C9 (SV-R9) through the sidebar view: dismiss, then open the row's ref; the mode stays.
  list.press(list.byType("Pressable").find((p) => p.label === "made")!);
  assert.deepEqual(calls, [["dismiss"], ["openWorkspace", SNAPSHOTS[4].ref]]);
  assert.equal(list.sidebarMode(), "workspaces");
  list.press(switchButtons(list)[0]);
  assert.equal(list.sidebarMode(), "relay");

  // A fresh render (an app reload) starts on 「관제」 again (SV-R10, LV-R5).
  const fresh = await renderScreen({ screen: { component: "SidebarView", props: sidebarProps() }, data, now: UI.now, workspaces: SNAPSHOTS, sidebarMode: "workspaces" });
  assert.equal(fresh.byTestID("workspace-list").length, 1, "sidebarMode seeds the memory");
  const reload = await renderScreen({ screen: { component: "SidebarView", props: sidebarProps() }, data, now: UI.now, workspaces: SNAPSHOTS });
  assert.ok(hasRelayTitle(reload) && reload.byTestID("workspace-list").length === 0, "first mode is 「관제」");

  const screen = await renderScreen({ screen: "screen", data, now: UI.now, workspaces: SNAPSHOTS });
  assert.equal(switchButtons(screen).length, 0, "the screen has no switch header");
});
