import { parallelReasons } from "../shared/contracts";
import { NotImplementedError } from "../shared/not-implemented";
import type { GhComment, TaskItem } from "./model";

// Parallel-candidate verdict (spec R45, 「병렬 가능 판정」, D72–D75). #46 T0 stub — T3 implements it.

export const PARALLEL_REASONS = parallelReasons;
export const DECLARATION_HOLD_MS = 21_600_000;

export function parseDeps(title: string): { ok: true; deps: { epic: number | null; task: string }[] } | { ok: false; detail: string } {
  throw new NotImplementedError("C77");
}

export function parallelCandidates(input: {
  body: string;
  tasks: TaskItem[];
  comments: GhComment[];
  now: number;
  mainAlive: boolean;
  latestNext: string | null;
  lanes: { task: string; alive: boolean }[];
  openPrTasks: string[];
  otherEpics: ReadonlyMap<number, TaskItem[]>;
}): { id: string; candidate: boolean; reason: (typeof PARALLEL_REASONS)[number] | null }[] {
  throw new NotImplementedError("C78");
}
