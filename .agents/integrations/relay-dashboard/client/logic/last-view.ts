// The screen's last inner tab and epic (spec 2026-11-30-relay-last-view LV-R1): module memory, outside RelayScreen,
// so a screen drawn again after the user left opens where they were. Memory only — never disk, storage or RPC (LV-R5).
// 2026-12-15-relay-my-prs MP-R7 adds the 「내 PR」 tab `prs`; MP-R22 keeps every tab's filters beside it, same lifetime.

import { PR_FILTER, STATE_OPTIONS, type PrFilter } from "./prs";
import { OVERVIEW_UI, type OverviewUi } from "./view";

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

/** MP-R22: the filters each tab narrows its view by — the overview's section folds are held but never read back (MP-R23). */
export interface Filters { overview: OverviewUi; remainingOnly: boolean; prs: PrFilter }

export const FIRST_FILTERS: Filters = { overview: OVERVIEW_UI, remainingOnly: true, prs: PR_FILTER };

let filters: Filters = FIRST_FILTERS;

/** The remembered filters: folds dropped (D155), and an enum no option carries reads as its first value (MP-R24 ①). */
export function readFilters(): Filters {
  const { overview, remainingOnly, prs } = filters;
  return {
    overview: { ...overview, open: {}, mode: overview.mode === "status" ? "status" : "project" },
    remainingOnly,
    prs: STATE_OPTIONS.some((o) => o.id === prs.state) ? prs : { ...prs, state: PR_FILTER.state },
  };
}

/** Replaces the given filters, keeping the rest (MP-R23: every change writes before the screen's state moves). */
export function writeFilters(next: Partial<Filters>): void {
  filters = { ...filters, ...next };
}

