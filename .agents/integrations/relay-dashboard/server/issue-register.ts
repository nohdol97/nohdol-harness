import type { RegisterBlocked } from "../shared/control-contracts";
import { NotImplementedError } from "../shared/not-implemented";
import type { LsAgent, Read } from "./model";
import type { GhIssueLabels } from "./sources";

// Register an existing issue, pure part (spec R51, R52, 「미리 보기 판정」). T0 stubs: #47 T2 writes them.

/** `gh issue view`'s stderr when the number names neither an issue nor a PR (row 3, D84). */
export const NOT_FOUND_STDERR = /Could not resolve to an issue or pull request/;

/** The verdict table's rows 1–9, top down: the first reason that holds, or null when nothing does. */
export function registerVerdict(_input: {
  ready: boolean;
  logins: Read<string[]>;
  issue: Read<GhIssueLabels> | "not-found";
  ls: Read<LsAgent[]>;
  label: string;
  held: boolean;
  busy: boolean;
}): RegisterBlocked | null {
  throw new NotImplementedError("C91");
}

/** SHA-256 of (`<repo>#<n>`, title, 「다음」, task section present), first 16 lowercase hex characters (D87). */
export function registerFingerprint(_input: { repo: string; issue: number; title: string; next: string | null; hasTasks: boolean }): string {
  throw new NotImplementedError("C92");
}
