import type { PrsOutput } from "../../shared/contracts";
import { PR_ICON, type IconEntry } from "./icons";
import { keys } from "./keys";
import { REFETCH_MS, refetchInterval } from "./refetch";
import { ago, repoUrl, staleAt, unknownLabel, type Sourced } from "./view";

// The 「내 PR」 view's display decisions (spec 2026-12-15-relay-my-prs MP-R8~R13): filters, one newest-first list, notes.

/** MP-R15 poll period: max(floor, reads per poll × one hour ÷ the hourly target) — the R43 formula (server `githubTtlMs`). */
export const PRS_POLL_MIN_MS = 30_000;
/** One `relay.prs` read per repository: the PR list and the epic list (the owner lookup is reused for an hour). */
export const PRS_READS_PER_REPO = 2;
/** R43's hourly target in REST points — the server's `GITHUB_BUDGET_PER_HOUR`, which the client does not import. */
export const PRS_BUDGET_PER_HOUR = 1000;

/** The shown tab's poll period for the last answer; no answer or an unknown list counts zero repositories. */
export function prsPollMs(out: PrsOutput | undefined): number {
  const reads = PRS_READS_PER_REPO * (out ? entries(out).length : 0);
  return Math.max(PRS_POLL_MIN_MS, (reads * 3_600_000) / PRS_BUDGET_PER_HOUR);
}

/**
 * The 「내 PR」 query (MP-R15~R17): read when shown and older than 10 s; with the app state (the view) it also polls at
 * `prsPollMs` while active — a failed poll keeps the previous value and the next poll still runs. Without it (the preload's
 * one read, MP-R16) it never polls. Kept while the client bundle is loaded (`gcTime` Infinity, MP-R17). 「지금 다시 읽기」
 * invalidates it like any relay key.
 */
export function prsQuery<T>(read: () => Promise<T>, appState?: string): {
  queryKey: ReturnType<typeof keys.prs>; queryFn: () => Promise<T>; staleTime: number; gcTime: number;
  refetchInterval?: false | ((query: { state: { data: unknown } }) => number);
} {
  const options = { queryKey: keys.prs(), queryFn: read, staleTime: REFETCH_MS, gcTime: Infinity };
  if (appState === undefined) return options;
  return {
    ...options,
    refetchInterval: refetchInterval({ appState }) === false ? false : (query: { state: { data: unknown } }) => prsPollMs(query.state.data as PrsOutput | undefined),
  };
}

/** The project filter's 「전체 프로젝트」 id — never a repository (shared/patterns REPO). */
export const ALL_PROJECTS = "*";
export type PrState = "all" | "OPEN" | "MERGED" | "CLOSED";
export interface PrFilter { project: string; state: PrState }
/** MP-R8: the first value; remembered beside the last view (MP-R22). */
export const PR_FILTER: PrFilter = { project: ALL_PROJECTS, state: "all" };

export const STATE_OPTIONS: { id: PrState; label: string }[] = [
  { id: "all", label: "전체" }, { id: "OPEN", label: "열림" }, { id: "MERGED", label: "머지됨" }, { id: "CLOSED", label: "닫힘" },
];

type Entry = Extract<PrsOutput["repos"], { state: "fresh" | "stale" }>["value"][number];

const entries = (out: PrsOutput): Entry[] => (out.repos.state === "unknown" ? [] : out.repos.value);
/** A repository's name on screen (R60): its project directory, else the repository. */
const nameOf = (e: Entry) => e.project ?? e.repo;

/** MP-R8 ①: 전체 프로젝트, then every repository in R59 order, named by its accessible repository. */
export function projectOptions(out: PrsOutput | undefined): { id: string; label: string; name?: string }[] {
  return [{ id: ALL_PROJECTS, label: "전체 프로젝트" }, ...(out ? entries(out) : []).map((e) => ({ id: e.repo, label: nameOf(e), name: e.repo }))];
}

/** MP-R24 ②: a remembered project the answer no longer lists draws as 전체 프로젝트; the memory itself is left alone. */
export function shownFilter(filter: PrFilter, out: PrsOutput): PrFilter {
  return projectOptions(out).some((o) => o.id === filter.project) ? filter : { ...filter, project: ALL_PROJECTS };
}

export interface PrRow {
  key: string;
  repo: string;
  project: string;
  number: number;
  title: string;
  icon: IconEntry;
  /** A github.com link the button opens, else null. */
  url: string | null;
  /** The address shown as text when it is not a github.com link (MP-R10 ⑦). */
  address: string | null;
  /** MP-R19 ②: `#n · <project> · 에픽 #m · <last activity>`, absent parts dropped with their separator. */
  meta: string;
  dim: boolean;
}

const time = (s: string) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? -Infinity : t;
};

/** MP-R9·R11: the filtered PRs as one list, newest activity first; the chosen repositories' notes in R59 order. */
export function prList(out: PrsOutput, filter: PrFilter, now: number): { rows: PrRow[]; notes: string[]; showProject: boolean } {
  const showProject = filter.project === ALL_PROJECTS;
  if (out.repos.state === "unknown") return { rows: [], notes: [unknownLabel(out.repos.reason)], showProject };
  const notes: string[] = [];
  const rows: (PrRow & { order: number; time: number })[] = [];
  entries(out).forEach((e, order) => {
    if (!showProject && e.repo !== filter.project) return;
    const name = nameOf(e);
    if (e.prs.state === "unknown") {
      notes.push(`${name}: ${unknownLabel(e.prs.reason)}`);
      return;
    }
    const { items, epicsKnown } = e.prs.value;
    if (!epicsKnown) notes.push(`${name}: 에픽 연결 확인 안 됨`);
    const dim = staleAt(e.prs, now);
    for (const pr of items) {
      if (filter.state !== "all" && pr.state !== filter.state) continue;
      const url = repoUrl(pr.url, e.repo, "pull");
      rows.push({
        key: `${e.repo}#${pr.number}`, repo: e.repo, project: name, number: pr.number, title: pr.title, icon: PR_ICON(pr.state),
        url, address: url ? null : pr.url, dim, order, time: time(pr.updatedAt),
        meta: [
          `#${pr.number}`, showProject ? name : null, pr.epics.length ? `에픽 ${pr.epics.map((n) => `#${n}`).join(", ")}` : null, ago(pr.updatedAt, now),
        ].filter((part) => part !== null).join(" · "),
      });
    }
  });
  rows.sort((a, b) => b.time - a.time || b.number - a.number || a.order - b.order);
  return { rows: rows.map(({ order, time, ...row }) => row), notes, showProject };
}

/** MP-R12: every value the view read, for its one freshness mark. */
export function prValues(out: PrsOutput): Sourced<unknown>[] {
  return [out.repos, ...entries(out).map((e) => e.prs)];
}
