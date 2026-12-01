// Read limits the read service and the control share as values (spec R43, R134~R136). Each keeps its own memory and its
// own limiter instance; R72 forbids the control a value import from the service or the cache, so they live here.

/** How long the owner lookup (`gh repo view --json owner`) is reused (R43, R136). */
export const OWNER_TTL_MS = 3_600_000;
/** At most this many `paseo inspect` at once, counted per service and per control (R43, R135). */
export const INSPECT_CONCURRENCY = 4;

/** Runs at most `limit` tasks at once across every caller; the rest wait in order. */
export function limiter(limit: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active < limit) active++;
    else await new Promise<void>((r) => waiting.push(r));
    try {
      return await task();
    } finally {
      // A waiting task takes the slot over; otherwise it is freed.
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
