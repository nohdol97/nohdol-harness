import type { PluginServerContext } from "@getpaseo/plugin/server";
import { fileURLToPath } from "node:url";
import { relaySettings } from "./shared/settings";
import { createControl } from "./server/control";
import { createExecutor } from "./server/executor";
import { registerHandlers } from "./server/handlers";
import { createService } from "./server/service";

// Disk writes are only pause markers and closing one ended-owner record (spec R5); see server/control.ts.
export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(relaySettings);
  const deps = {
    exec: createExecutor(),
    readSettings: async () => {
      const state = await settings.read();
      return state.status === "ready" ? state.values : {};
    },
    // Paseo evaluates a cjs bundle where import.meta.url is undefined, so the in-place default (U7) is unavailable there.
    pluginDir: typeof import.meta.url === "string" ? fileURLToPath(new URL(".", import.meta.url)) : undefined,
  };
  registerHandlers(server, { service: createService(deps), control: createControl(deps) });
  return () => {};
}
