// The overview's 「자동 병렬」 switch (spec R128): its value and what a press saves, over the SDK's settings state.

/** The part of `useSettings(relaySettings)` the switch reads. */
export interface AutoParallelSettings {
  status: "loading" | "error" | "invalid" | "ready";
  values?: { autoParallel?: boolean };
  revision?: string;
  saving: boolean;
  saveError: string | null;
  save(values: any, revision: string): Promise<boolean>;
}

/** Shown on when unset (R127) and while the settings are not readable; only a stored `false` is off. */
export const autoParallelOn = (s: AutoParallelSettings) => s.status !== "ready" || s.values?.autoParallel !== false;

/** Pressable only on a read, valid document that is not being saved (R128). */
export const autoParallelDisabled = (s: AutoParallelSettings) => s.status !== "ready" || s.saving;

export const AUTO_PARALLEL_FAILED = "자동 병렬 저장 실패 — 다시 누르기";

/** Saves the read values with only `autoParallel` flipped, against the read revision; the SDK's result (false = failed). */
export function toggleAutoParallel(s: AutoParallelSettings): Promise<boolean> {
  if (s.status !== "ready" || autoParallelDisabled(s)) return Promise.resolve(true);
  return s.save({ ...s.values, autoParallel: !autoParallelOn(s) }, s.revision!);
}

/** A press: clears the failure line, saves, and shows the line again when the SDK answered false (R128). */
export async function pressAutoParallel(s: AutoParallelSettings, setFailed: (failed: boolean) => void): Promise<void> {
  setFailed(false);
  setFailed(!(await toggleAutoParallel(s)));
}
