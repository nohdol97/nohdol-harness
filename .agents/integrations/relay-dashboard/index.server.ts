import type { PluginServerContext } from "@getpaseo/plugin/server";
import { fileURLToPath } from "node:url";
import { approvalsRpc, epicRpc, overviewRpc } from "./shared/contracts";
import { relaySettings } from "./shared/settings";
import { createExecutor } from "./server/executor";
import { createService } from "./server/service";

// Read-only in T5: the server writes nothing to disk (spec R5); control RPCs arrive with T7.
export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(relaySettings);
  const service = createService({
    exec: createExecutor(),
    readSettings: async () => {
      const state = await settings.read();
      return state.status === "ready" ? state.values : {};
    },
    pluginDir: fileURLToPath(new URL(".", import.meta.url)),
  });
  server.handle(overviewRpc, () => service.overview());
  server.handle(epicRpc, (input) => service.epic(input));
  server.handle(approvalsRpc, () => service.approvals());
  return () => {};
}
