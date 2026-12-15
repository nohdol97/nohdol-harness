import type { QueryClient } from "@tanstack/react-query";
import type { ArchiveSetInput, ArchiveSetOutput, OverviewOutput } from "../../shared/contracts";
import { keys } from "./keys";
import { openEpics } from "./preload";
import { REFETCH_MS, refetchInterval } from "./refetch";

// The screens' query options and re-reads (spec R40–R42), outside the hooks so they run without a renderer.

const CACHED_REREAD_MS = 250;

/** The overview query: read on mount only when missing or older than 10 s; the preload keeps it fresh (R40). */
export function overviewQuery<T>(read: () => Promise<T>) {
  return {
    queryKey: keys.overview(), queryFn: read, staleTime: REFETCH_MS,
    // R68: a cached answer (disk snapshot) is shown at once and read again soon, which waits for the server's rebuild.
    // A failed re-read stops it: the preload's 10 s batch retries, not a 250 ms loop of failing rebuilds.
    refetchInterval: (query: { state: { data: unknown; status: string } }) =>
      ((query.state.data as { cached?: boolean } | undefined)?.cached && query.state.status !== "error" ? CACHED_REREAD_MS : false) as number | false,
  };
}

/**
 * The 「내 PR」 query (2026-12-15-relay-my-prs MP-R15·MP-D5): read when shown and older than 10 s, never polled nor preloaded;
 * 「지금 다시 읽기」 invalidates it like any relay key.
 */
export function prsQuery<T>(read: () => Promise<T>) {
  return { queryKey: keys.prs(), queryFn: read, staleTime: REFETCH_MS };
}

/** An epic's query: it polls (R41) only when the cached overview does not list it as open — outside the preload (R40). */
export function epicQuery<T>(read: () => Promise<T>, at: { repo: string; issue: number; overview: OverviewOutput | undefined; appState: string }) {
  const preloaded = openEpics(at.overview).some((e) => e.repo === at.repo && e.issue === at.issue);
  return {
    queryKey: keys.epic(at.repo, at.issue), queryFn: read, staleTime: REFETCH_MS,
    refetchInterval: preloaded ? false : refetchInterval({ appState: at.appState }),
  };
}

/**
 * 「지금 다시 읽기」 and the re-read after a control (R41, R42 `wait`): the overview and `epic` wait for a new server
 * snapshot; every other relay query re-reads. Settles when they have; a failed read lands in the query's error state.
 */
export function rereadNow(
  client: QueryClient,
  read: {
    overview(input: { wait: true }): Promise<unknown>;
    epic(input: { repo: string; issue: number; wait: true }): Promise<unknown>;
  },
  epic: { repo: string; issue: number } | null,
): Promise<void> {
  const waited: { queryKey: readonly unknown[]; queryFn: () => Promise<unknown> }[] = [{ queryKey: keys.overview(), queryFn: () => read.overview({ wait: true }) }];
  if (epic) waited.push({ queryKey: keys.epic(epic.repo, epic.issue), queryFn: () => read.epic({ ...epic, wait: true }) });
  const skip = new Set(waited.map((w) => JSON.stringify(w.queryKey)));
  const rest = client.invalidateQueries({ queryKey: keys.all(), predicate: ({ queryKey }) => !skip.has(JSON.stringify(queryKey)) });
  const fetched = waited.map((w) => client.fetchQuery({ ...w, staleTime: 0 }).catch(() => {}));
  return Promise.all([rest, ...fetched]).then(() => {});
}

/**
 * 「보관」·「보관 해제」 (R88): one archive-set; an ok answer's list becomes the archive query's value — the screen changes
 * only then, never ahead of the answer. A refusal leaves the list as it was.
 */
export function archiveMutation(client: QueryClient, send: (input: ArchiveSetInput) => Promise<ArchiveSetOutput>, now = Date.now) {
  return {
    mutationKey: keys.archive(),
    mutationFn: send,
    onSuccess: (out: ArchiveSetOutput) => {
      if (out.ok) client.setQueryData(keys.archive(), { state: "fresh", source: "harness", checkedAt: new Date(now()).toISOString(), value: out.items });
    },
  };
}

/**
 * A control's mutation options (R21, D29, R41): changes to one agent run one at a time, and once one settles the
 * overview and the change's epic wait for a new server snapshot — the mutation stays pending until they have.
 */
export function controlMutation<I, O>(
  client: QueryClient, read: Parameters<typeof rereadNow>[1], send: (input: I) => Promise<O>,
  agentId: string, epic: { repo: string; issue: number } | null,
) {
  return { mutationKey: keys.control(agentId), mutationFn: send, onSettled: () => rereadNow(client, read, epic) };
}
