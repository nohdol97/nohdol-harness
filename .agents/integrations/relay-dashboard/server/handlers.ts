import type { PluginServerContext } from "@getpaseo/plugin/server";
import { NotImplementedError } from "../shared/not-implemented";
import type { Control } from "./control";
import type { createService } from "./service";

// RPC registration (spec R2, R21): the three read RPCs and the eleven control RPCs.

export function registerHandlers(
  server: Pick<PluginServerContext, "handle">,
  deps: { service: ReturnType<typeof createService>; control: Control },
): void {
  throw new NotImplementedError("C38");
}
