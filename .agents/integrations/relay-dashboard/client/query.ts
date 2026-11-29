import { QueryClient, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRpc } from "@getpaseo/plugin/client";
import type { PluginRpcContract } from "@getpaseo/plugin";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import type { z } from "zod";
import { approvalsRpc, epicRpc, overviewRpc } from "../shared/contracts";
import type { controlResult } from "../shared/control-contracts";
import { refetchInterval } from "./logic/refetch";

// Data wiring for the screen (spec R4, R21). The plugin owns its QueryClient so the screen and the
// sidebar share one cache whether or not the host provides a provider. No automatic retries (R21).

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

export const keys = {
  all: (host: string) => ["relay", host] as const,
  overview: (host: string) => ["relay", host, "overview"] as const,
  epic: (host: string, repo: string, issue: number) => ["relay", host, "epic", repo, issue] as const,
  approvals: (host: string) => ["relay", host, "approvals"] as const,
  preview: (host: string, repo: string, issue: number) => ["relay", host, "resume-preview", repo, issue] as const,
  control: (host: string, agentId: string) => ["relay", host, "control", agentId] as const,
};

function useAppState(): string {
  const [state, setState] = useState<string>(AppState.currentState ?? "active");
  useEffect(() => {
    const sub = AppState.addEventListener("change", setState);
    return () => sub.remove();
  }, []);
  return state;
}

/** A mounted query component is on screen; the app state decides the rest (C37). */
function usePolling(): number | false {
  return refetchInterval({ appState: useAppState(), visible: true });
}

export function useOverview(host: string) {
  const rpc = useRpc(overviewRpc);
  return useQuery({ queryKey: keys.overview(host), queryFn: () => rpc({}), refetchInterval: usePolling() });
}

export function useEpic(host: string, repo: string, issue: number) {
  const rpc = useRpc(epicRpc);
  return useQuery({ queryKey: keys.epic(host, repo, issue), queryFn: () => rpc({ repo, issue }), refetchInterval: usePolling() });
}

export function useApprovals(host: string) {
  const rpc = useRpc(approvalsRpc);
  return useQuery({ queryKey: keys.approvals(host), queryFn: () => rpc({}), refetchInterval: usePolling() });
}

export function useRefresh(host: string): () => void {
  const client = useQueryClient();
  return () => void client.invalidateQueries({ queryKey: keys.all(host) });
}

/** One change RPC aimed at one agent; changes to the same agent run one at a time (R21, D29). */
export function useControl<In extends z.ZodType>(
  contract: PluginRpcContract<In, typeof controlResult>,
  host: string,
  agentId: string,
) {
  const rpc = useRpc(contract);
  const client = useQueryClient();
  return useMutation({
    mutationKey: keys.control(host, agentId),
    mutationFn: (input: Parameters<typeof rpc>[0]) => rpc(input),
    onSettled: () => client.invalidateQueries({ queryKey: keys.all(host) }),
  });
}

export function useBusy(host: string, agentId: string | null): boolean {
  return useIsMutating({ mutationKey: keys.control(host, agentId ?? "-") }) > 0;
}
