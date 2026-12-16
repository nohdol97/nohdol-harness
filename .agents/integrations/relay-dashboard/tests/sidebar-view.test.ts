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
    screen: { component: "SidebarView", props: { theme: THEME, layout, navigation: { openAgent() {}, openWorkspace() {}, openTerminal() {}, openProject() {} }, dismiss() {} } },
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
