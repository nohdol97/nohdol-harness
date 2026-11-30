import type { PluginServerContext } from "@getpaseo/plugin/server";
import { relaySettings } from "./shared/settings";
import { createArchive } from "./server/archive";
import { createControl } from "./server/control";
import { createExecutor } from "./server/executor";
import { registerHandlers } from "./server/handlers";
import { createService } from "./server/service";

// Disk writes (spec R5): pause markers and closing one ended-owner record (server/control.ts), the two read-cache
// files (server/cache.ts) and the archive list (server/archive.ts).
export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(relaySettings);
  const deps = {
    exec: createExecutor(),
    readSettings: async () => {
      const state = await settings.read();
      return state.status === "ready" ? state.values : {};
    },
  };
  // Service and control share one `deps` (one executor): the verdict reads the lanes control just launched (R47).
  const service = createService(deps);
  registerHandlers(server, { service, control: createControl(deps), archive: createArchive(deps) });
  // R42 warm-up: once at load, unawaited and right away; a failure is dropped and the next request reads again.
  service.warm().catch(() => {});
  return () => {};
}
