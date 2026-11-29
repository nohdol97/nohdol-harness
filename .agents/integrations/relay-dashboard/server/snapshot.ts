// Server snapshots (spec R42, D67): the last built response and when its build started. Within 10 s it is served
// as is; past 10 s one rebuild starts and, up to 10 min, the old value is served meanwhile; past 10 min or with no
// snapshot the caller waits for the rebuild. Concurrent callers share the one rebuild. A `wait` caller gets a build
// started after its call (R41): one in flight is followed by one more, shared by every `wait` caller during it.

export const SNAPSHOT_FRESH_MS = 10_000;
export const SNAPSHOT_MAX_SERVE_MS = 600_000;

export function createSnapshot<T>(load: () => Promise<T>, opts: { now: () => number }): { get(input?: { wait?: boolean }): Promise<T> } {
  let last: { at: number; value: T } | null = null;
  let building: Promise<T> | null = null;
  const rebuild = (): Promise<T> => {
    if (!building) {
      const at = opts.now();
      building = load()
        .then((value) => {
          last = { at, value };
          return value;
        })
        .finally(() => (building = null));
    }
    return building;
  };
  let followUp: Promise<T> | null = null;
  const rebuildAfterCall = (): Promise<T> => {
    if (!building) return rebuild();
    followUp ??= building.then(() => {}, () => {}).then(() => {
      followUp = null;
      return rebuild();
    });
    return followUp;
  };
  return {
    get({ wait = false } = {}) {
      const age = last ? opts.now() - last.at : Infinity;
      if (last && !wait && age <= SNAPSHOT_FRESH_MS) return Promise.resolve(last.value);
      if (wait) return rebuildAfterCall();
      const next = rebuild();
      if (last && age <= SNAPSHOT_MAX_SERVE_MS) {
        // A failed background rebuild keeps the old snapshot; the next call past 10 s tries again.
        next.catch(() => {});
        return Promise.resolve(last.value);
      }
      return next;
    },
  };
}
