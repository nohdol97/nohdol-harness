import type { ControlResult } from "../shared/control-contracts";
import type { AutoLedger } from "./auto-ledger";
import type { Control } from "./control";

// Auto-parallel tick (spec R127, R129–R133): every minute the server opens the parallel lanes a user would have opened
// by hand, through the same `control.parallel` path as R47. It reads one `paseo ls` first and touches no service snapshot.

export const AUTO_PARALLEL_MS = 60_000;

type Timer = ReturnType<typeof setInterval>;

export interface AutoParallelDeps {
  readSettings: () => Promise<Record<string, unknown>>;
  control: Pick<Control, "autoTargets" | "autoCandidates" | "autoOpen" | "parallel">;
  ledger: AutoLedger;
  setInterval?: (fn: () => void, ms: number) => Timer;
  clearInterval?: (timer: Timer) => void;
}

/** R132: a result with a `run` step reached `paseo run` (ok, failed or timed out); anything else ran nothing. */
const reachedRun = (r: ControlResult) => r.status !== "rejected" && r.steps.some((s) => s.step === "run");

/** `stopped` is the cleanup's flag (R129): checked before each ledger write and each run. */
export async function autoParallelTick({ readSettings, control, ledger }: AutoParallelDeps, stopped: () => boolean = () => false): Promise<void> {
  if ((await readSettings()).autoParallel === false) return;
  const targets = await control.autoTargets();
  if (targets.length === 0) return;
  // R133: an unusable ledger means no run this tick, and it is never overwritten.
  const items = await ledger.read();
  if (!items) return;
  for (const { repo, issue } of targets) {
    const epic = `${repo}#${issue}`;
    // One epic's failure leaves the others to this tick.
    try {
      for (const c of await control.autoCandidates(repo, issue, items.filter((i) => i.epic === epic).map((i) => i.task))) {
        if (stopped()) return;
        // R131: the main chain must still be alive, unmarked and not waiting for an answer right before each launch.
        if (!(await control.autoOpen(c.lastAgentId))) break;
        if (stopped() || !(await ledger.add(epic, c.task))) break;
        if (stopped()) {
          await ledger.remove(epic, c.task);
          return;
        }
        const { lastAgentId, defaults, task, ...rest } = c;
        const input = { repo, issue, task, ...rest, ...defaults };
        let result = await control.parallel(input);
        // R132: only a model missing from the provider's list is retried, once, on the provider's default model.
        // A cleanup during the first send stops the retry too (R129).
        if (result.status === "rejected" && result.reason === "model-invalid" && !stopped()) result = await control.parallel({ ...input, model: null });
        if (!reachedRun(result)) await ledger.remove(epic, task);
      }
    } catch {}
  }
}

/** Starts the tick; the returned cleanup stops it for good, a tick already running included (R129). */
export function startAutoParallel(deps: AutoParallelDeps): () => void {
  const { setInterval: set = globalThis.setInterval, clearInterval: clear = globalThis.clearInterval } = deps;
  let running = false;
  let stopped = false;
  const timer = set(() => {
    if (running || stopped) return;
    running = true;
    autoParallelTick(deps, () => stopped).catch(() => {}).finally(() => (running = false));
  }, AUTO_PARALLEL_MS);
  // A plugin server that is shutting down is not held open by the tick.
  timer.unref?.();
  return () => {
    stopped = true;
    clear(timer);
  };
}
