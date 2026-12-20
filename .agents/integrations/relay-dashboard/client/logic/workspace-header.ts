import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import type { Query } from "@getpaseo/plugin/client";

// 2026-12-16-relay-sidebar-view SV-R8·R10~R13 (2026-12-21 view-switch revision): the sidebar view's mode memory and the
// workspace list's query, row name, status and fold rules — modelled on Paseo's default list. React-free so node:test
// can load it (D25).

export type SidebarMode = "relay" | "workspaces";

// SV-R10: module memory like the last view (LV-R5) — kept across the sidebar view's remounts, never saved.
let mode: SidebarMode = "relay";
export const readSidebarMode = (): SidebarMode => mode;
export function writeSidebarMode(next: SidebarMode): void {
  mode = next;
}

/** The pinned section's group key; project ids are host ids and never take this shape. */
export const PINNED_KEY = "relay:pinned";
export const PINNED_TITLE = "고정됨";

/** The creation time in ms; null when absent or unreadable (sorted last). */
function created(w: PluginWorkspaceSnapshot): number | null {
  const ms = w.createdAt === null ? NaN : Date.parse(w.createdAt);
  return Number.isNaN(ms) ? null : ms;
}

/** SV-R8·SV-D5: pinned first (they form the first section), then the newest creation first — the default list's sort. */
export function workspaceOrder(a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot): number {
  const pinned = Number(b.pinnedAt !== null) - Number(a.pinnedAt !== null);
  if (pinned !== 0) return pinned;
  const left = created(a);
  const right = created(b);
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return right - left;
}

/** SV-R8: foreground workspaces; a 「고정됨」 section first, then one section per project in first-item order. */
export const WORKSPACE_QUERY = {
  where: (w: PluginWorkspaceSnapshot) => !w.background,
  orderBy: workspaceOrder,
  groupBy: (w: PluginWorkspaceSnapshot) => (w.pinnedAt !== null ? { key: PINNED_KEY, title: PINNED_TITLE } : { key: w.projectId, title: w.projectDisplayName }),
} satisfies Query<PluginWorkspaceSnapshot>;

export const workspaceName = (w: Pick<PluginWorkspaceSnapshot, "title" | "name">): string => w.title || w.name;

/** What a row reads from its snapshot (one selector, so the row re-renders only when these change). */
export interface RowView {
  name: string;
  /** The meta line: the workspace's labels (the default list's other meta items have no plugin field); null when none. */
  labels: string | null;
  /** When the status last changed — the default list's trailing time; null when the host has not supplied it. */
  since: string | null;
  indicator: WorkspaceIndicator;
  /** The status in words for the accessibility name (B5): the host's label, else ours. */
  status: string;
  /** What archiving may cost, which asks before it (SV-R12): a folder on disk (a Paseo worktree), a running agent's turn. */
  risks: string[];
}

const STATUS_WORDS: Record<WorkspaceIndicator, string> = {
  running: "실행 중", needs_input: "입력 필요", failed: "실패", attention: "새 결과", done: "완료",
};

export function rowView(w: PluginWorkspaceSnapshot): RowView {
  const name = workspaceName(w);
  return {
    name,
    labels: w.labels.length > 0 ? w.labels.join(" · ") : null,
    since: w.statusEnteredAt,
    indicator: w.indicator,
    status: w.indicatorLabel || STATUS_WORDS[w.indicator] || w.indicator,
    risks: [
      ...(w.kind === "worktree" ? ["워크트리 폴더가 디스크에서 지워질 수 있습니다"] : []),
      ...(w.indicator === "running" ? ["실행 중인 에이전트가 멈춥니다"] : []),
    ],
  };
}

/** SV-R13: rows a section shows before 「더 보기」 (the default list's 7; 20 for pinned). */
export const SECTION_LIMIT = 7;
export const PINNED_LIMIT = 20;

/**
 * SV-R13 (the default list's partition): the first `limit` rows, plus any later row that is not done, plus the open
 * workspace; the rest wait behind 「더 보기 N」 unless the section is expanded.
 */
export function partitionRows<T>(rows: readonly T[], limit: number, isShown: (row: T) => boolean, expanded: boolean): { shown: T[]; hidden: number } {
  if (expanded) return { shown: [...rows], hidden: 0 };
  const shown = rows.filter((row, i) => i < limit || isShown(row));
  return { shown, hidden: rows.length - shown.length };
}
