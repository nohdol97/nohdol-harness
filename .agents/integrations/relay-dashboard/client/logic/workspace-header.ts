import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { Query } from "@getpaseo/plugin/client";

// 2026-12-16-relay-sidebar-view SV-R8·R10 (2026-12-21 view-switch revision): the sidebar view's mode memory and the
// workspace list's query and row name. React-free so node:test can load it (D25).

export type SidebarMode = "relay" | "workspaces";

// SV-R10: module memory like the last view (LV-R5) — kept across the sidebar view's remounts, never saved.
let mode: SidebarMode = "relay";
export const readSidebarMode = (): SidebarMode => mode;
export function writeSidebarMode(next: SidebarMode): void {
  mode = next;
}

/** The latest activity in ms: the last prompt, else (absent or unreadable) the creation; null when neither reads (sorted last). */
function activity(w: PluginWorkspaceSnapshot): number | null {
  for (const at of [w.lastPromptAt, w.createdAt]) {
    const ms = at === null ? NaN : Date.parse(at);
    if (!Number.isNaN(ms)) return ms;
  }
  return null;
}

/** SV-R8·SV-D5: pinned first, then the latest activity first. */
export function workspaceOrder(a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot): number {
  const pinned = Number(b.pinnedAt !== null) - Number(a.pinnedAt !== null);
  if (pinned !== 0) return pinned;
  const left = activity(a);
  const right = activity(b);
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return right - left;
}

/** SV-R8: foreground workspaces in project sections; the SDK orders sections by their first item. */
export const WORKSPACE_QUERY = {
  where: (w: PluginWorkspaceSnapshot) => !w.background,
  orderBy: workspaceOrder,
  groupBy: (w: PluginWorkspaceSnapshot) => ({ key: w.projectId, title: w.projectDisplayName }),
} satisfies Query<PluginWorkspaceSnapshot>;

export const workspaceName = (w: Pick<PluginWorkspaceSnapshot, "title" | "name">): string => w.title || w.name;
