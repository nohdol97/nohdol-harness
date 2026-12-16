import type { PluginCommandCapabilities } from "@getpaseo/plugin/client";
import type { QueryClient } from "@tanstack/react-query";
import { approvalsRpc, archiveListRpc, epicRpc, overviewRpc, prsRpc, type OverviewOutput } from "../../shared/contracts";
import { keys } from "./keys";
import { prsQuery } from "./prs";
import { refetchInterval } from "./refetch";

// Preload from the client registration function (spec R40, D65): overview, approvals, the archive list (R88) and every
// open epic's detail into the screens' queryClient, at once and then every 10 s while the app is active (R41). One batch at a
// time; a failed read leaves that key's previous value in the cache. The 「내 PR」 list is read once, on the first active state, never
// in the rounds and without the view's poll (2026-12-15-relay-my-prs MP-R16; the shown tab polls itself, MP-R15).

/** The epics the preload reads: the overview's open cards. */
export function openEpics(overview: OverviewOutput | undefined): { repo: string; issue: number }[] {
  return (overview?.cards ?? []).filter((c) => c.issueState === "OPEN").map((c) => ({ repo: c.repo, issue: c.number }));
}

export function startPreload(deps: {
  rpc: PluginCommandCapabilities["rpc"];
  queryClient: QueryClient;
  appState: { currentState: string; addEventListener(type: "change", fn: (state: string) => void): { remove(): void } };
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
}): () => void {
  const { rpc, queryClient, appState, setInterval: every = setInterval, clearInterval: stopEvery = clearInterval } = deps;
  let stopped = false;
  let running = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let prsRead = false;

  /** Stores the read's value under `key`; on failure the previous value stays. Resolves with the value or undefined. */
  const put = async <T>(key: readonly unknown[], read: () => Promise<T>): Promise<T | undefined> => {
    try {
      const value = await read();
      queryClient.setQueryData(key, value);
      return value;
    } catch {
      return undefined;
    }
  };

  async function batch() {
    if (running || stopped) return;
    running = true;
    try {
      const approvals = put(keys.approvals(), () => rpc(approvalsRpc, {}));
      const archive = put(keys.archive(), () => rpc(archiveListRpc, {}));
      let overview = await put(keys.overview(), () => rpc(overviewRpc, {}));
      // R68: a cached answer is on screen now; the plain re-read waits for the server's rebuild and replaces it.
      if (overview?.cached && !stopped) overview = (await put(keys.overview(), () => rpc(overviewRpc, {}))) ?? overview;
      await Promise.all([
        approvals,
        archive,
        ...(stopped ? [] : openEpics(overview)).map(({ repo, issue }) => put(keys.epic(repo, issue), () => rpc(epicRpc, { repo, issue }))),
      ]);
    } finally {
      running = false;
    }
  }

  /** Active: one batch now, then one per period. Otherwise no timer and no reads. */
  function follow(state: string) {
    const period = refetchInterval({ appState: state });
    if (period === false) {
      if (timer !== null) stopEvery(timer);
      timer = null;
      return;
    }
    if (timer !== null) return;
    if (!prsRead) {
      prsRead = true;
      // prefetchQuery swallows a failure: the view then reads when shown (MP-R15).
      void queryClient.prefetchQuery(prsQuery(() => rpc(prsRpc, {})));
    }
    void batch();
    timer = every(() => void batch(), period);
  }

  const subscription = appState.addEventListener("change", (state) => {
    if (!stopped) follow(state);
  });
  follow(appState.currentState);
  return () => {
    stopped = true;
    subscription.remove();
    if (timer !== null) stopEvery(timer);
    timer = null;
  };
}
