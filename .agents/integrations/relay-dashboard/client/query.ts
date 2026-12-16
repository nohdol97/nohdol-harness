import { QueryClient, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import type { PluginRpcContract } from "@getpaseo/plugin";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import type { z } from "zod";
import { approvalsRpc, archiveListRpc, archiveSetRpc, epicRpc, overviewRpc, prsRpc, type OverviewOutput } from "../shared/contracts";
import type { controlResult } from "../shared/control-contracts";
import { keys } from "./logic/keys";
import { prsQuery } from "./logic/prs";
import { archiveMutation, controlMutation, epicQuery, overviewQuery, rereadNow } from "./logic/queries";
import { REFETCH_MS } from "./logic/refetch";

// Data wiring for the screen (spec R40, R41, R21). The plugin owns its QueryClient so the preload, the screen and
// the sidebar share one cache whether or not the host provides a provider. No automatic retries (R21).
// The preload keeps the overview, the approvals and every open epic's detail fresh; components read that cache and
// read on mount only when a value is missing or older than 10 s. Only queries outside the preload poll themselves.

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

function useAppState(): string {
  const [state, setState] = useState<string>(AppState.currentState ?? "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", setState);
    return () => sub.remove();
  }, []);
  return state;
}

export function useOverview() {
  const rpc = useRpc(overviewRpc);
  return useQuery(overviewQuery(() => rpc({})));
}

export function useEpic(repo: string, issue: number) {
  const rpc = useRpc(epicRpc);
  const overview = useQueryClient().getQueryData<OverviewOutput>(keys.overview());
  return useQuery(epicQuery(() => rpc({ repo, issue }), { repo, issue, overview, appState: useAppState() }));
}

export function useApprovals() {
  const rpc = useRpc(approvalsRpc);
  return useQuery({ queryKey: keys.approvals(), queryFn: () => rpc({}), staleTime: REFETCH_MS });
}

/** The 「내 PR」 view (2026-12-15-relay-my-prs MP-R15): outside the preload; polls at `prsPollMs` while shown and active. */
export function usePrs() {
  const rpc = useRpc(prsRpc);
  return useQuery(prsQuery(() => rpc({}), useAppState()));
}

/** The archive list (R86, R88): the preload re-reads it with the overview. */
export function useArchive() {
  const rpc = useRpc(archiveListRpc);
  return useQuery({ queryKey: keys.archive(), queryFn: () => rpc({}), staleTime: REFETCH_MS });
}

export function useArchiveSet() {
  const rpc = useRpc(archiveSetRpc);
  return useMutation(archiveMutation(useQueryClient(), (input) => rpc(input)));
}

/** 「지금 다시 읽기」: the overview and the selected epic wait for a new server snapshot (R42 `wait`); the rest re-read. */
export function useRefresh(selected: { repo: string; issue: number } | null): () => void {
  const client = useQueryClient();
  const overview = useRpc(overviewRpc);
  const epic = useRpc(epicRpc);
  return () => void rereadNow(client, { overview, epic }, selected);
}

/**
 * One change RPC aimed at one agent; changes to the same agent run one at a time (R21, D29). Afterwards the overview
 * and the change's epic wait for a new server snapshot, so the change shows at once (R41).
 */
export function useControl<In extends z.ZodType>(
  contract: PluginRpcContract<In, typeof controlResult>, agentId: string, epic: { repo: string; issue: number } | null,
) {
  const rpc = useRpc(contract);
  const client = useQueryClient();
  const overview = useRpc(overviewRpc);
  const readEpic = useRpc(epicRpc);
  return useMutation(controlMutation(client, { overview, epic: readEpic }, (input: Parameters<typeof rpc>[0]) => rpc(input), agentId, epic));
}

export function useBusy(agentId: string | null): boolean {
  return useIsMutating({ mutationKey: keys.control(agentId ?? "-") }) > 0;
}
