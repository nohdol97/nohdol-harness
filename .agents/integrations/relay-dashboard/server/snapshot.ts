import { NotImplementedError } from "../shared/not-implemented";

// Server snapshots (spec R42, D67): the last built response and when it was built. #46 T0 stub — T2 implements it.

export const SNAPSHOT_FRESH_MS = 10_000;
export const SNAPSHOT_MAX_SERVE_MS = 600_000;

export function createSnapshot<T>(load: () => Promise<T>, opts: { now: () => number }): { get(input?: { wait?: boolean }): Promise<T> } {
  throw new NotImplementedError("C73");
}
