import type { PluginServerContext } from "@getpaseo/plugin/server";
import { relaySettings } from "./shared/settings";
import { createAutoLedger } from "./server/auto-ledger";
import { startAutoParallel } from "./server/auto-parallel";
import { createArchive } from "./server/archive";
import { createControl } from "./server/control";
import { createExecutor } from "./server/executor";
import { registerHandlers } from "./server/handlers";
import { createService } from "./server/service";

// Disk writes (spec R5): pause markers and closing one ended-owner record (server/control.ts), the two read-cache
// files (server/cache.ts), the archive list (server/archive.ts) and the auto-parallel ledger (server/auto-ledger.ts, R133).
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
  const control = createControl(deps);
  registerHandlers(server, { service, control, archive: createArchive(deps) });
  // R42 warm-up: once at load, unawaited and right away; a failure is dropped and the next request reads again.
  service.warm().catch(() => {});
  // R129: the auto-parallel tick (no service, no snapshot), first run 60 s after load; the returned cleanup stops it.
  return startAutoParallel({ readSettings: deps.readSettings, control, ledger: createAutoLedger(deps) });
}
