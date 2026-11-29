import type { PluginCommandCapabilities } from "@getpaseo/plugin/client";
import type { QueryClient } from "@tanstack/react-query";
import { NotImplementedError } from "../../shared/not-implemented";

// Preload from the client registration function (spec R40, D65): overview, approvals and every open epic's
// detail into the screens' queryClient, every 10 s while the app is active. #46 T0 stub — T2 implements it.

export function startPreload(deps: {
  rpc: PluginCommandCapabilities["rpc"];
  queryClient: QueryClient;
  appState: { currentState: string; addEventListener(type: "change", fn: (state: string) => void): { remove(): void } };
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
}): () => void {
  throw new NotImplementedError("C70");
}
