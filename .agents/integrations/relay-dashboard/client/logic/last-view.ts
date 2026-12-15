// The screen's last inner tab and epic (spec 2026-11-30-relay-last-view LV-R1): module memory, outside RelayScreen,
// so a screen drawn again after the user left opens where they were. Memory only — never disk, storage or RPC (LV-R5).
// 2026-12-15-relay-my-prs MP-R7 adds the 「내 PR」 tab `prs`.

export type Tab = "overview" | "epic" | "approvals" | "prs";
export interface LastView { tab: Tab; selected: { repo: string; issue: number } | null }

export const FIRST_VIEW: LastView = { tab: "overview", selected: null };

let last: LastView = FIRST_VIEW;

/** The last view; an epic tab without an epic opens the overview (LV-R3). */
export function readLastView(): LastView {
  return last.tab === "epic" && !last.selected ? FIRST_VIEW : last;
}

export function writeLastView(view: LastView): void {
  last = view;
}
