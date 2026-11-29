import { createHash } from "node:crypto";
import type { RegisterBlocked } from "../shared/control-contracts";
import { sameLogin, type LsAgent, type Read } from "./model";
import type { GhIssueLabels } from "./sources";

// Register an existing issue, pure part (spec R51, R52, 「미리 보기 판정」).

/** `gh issue view`'s stderr when the number names neither an issue nor a PR (row 3, D84). */
export const NOT_FOUND_STDERR = /Could not resolve to an issue or pull request/;

/** The verdict table's rows 1–9, top down: the first reason that holds, or null when nothing does. */
export function registerVerdict(input: {
  ready: boolean;
  logins: Read<string[]>;
  issue: Read<GhIssueLabels> | "not-found";
  /** Whether the repository defines the epic label (R61); null when it was not read. */
  labelDefs: Read<boolean> | null;
  ls: Read<LsAgent[]>;
  label: string;
  held: boolean;
  busy: boolean;
}): RegisterBlocked | null {
  const { ready, logins, issue, ls } = input;
  if (!ready) return "settings";
  if (!logins.ok || (issue !== "not-found" && !issue.ok) || (input.labelDefs !== null && !input.labelDefs.ok)) return "github-unknown";
  if (issue === "not-found") return "not-found";
  // `gh issue view` answers a PR number with the PR (measured, D83).
  if (/\/pull\/\d+$/.test(issue.value.url)) return "not-issue";
  if (issue.value.state !== "OPEN") return "closed";
  if (!logins.value.some((l) => sameLogin(l, issue.value.author.login))) return "untrusted";
  if (!ls.ok) return "paseo-unknown";
  // Ended sessions and lane sessions count too (D85).
  if (input.held || ls.value.some((a) => a.labels["relay-epic"] === input.label)) return "has-session";
  return input.busy ? "busy" : null;
}

/** SHA-256 of (`<repo>#<n>`, title, 「다음」, task section present, labelReady), first 16 lowercase hex characters (D87, R61). */
export function registerFingerprint(input: {
  repo: string; issue: number; title: string; next: string | null; hasTasks: boolean; labelReady: boolean | null;
}): string {
  const fields = [`${input.repo}#${input.issue}`, input.title, input.next, input.hasTasks, input.labelReady];
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex").slice(0, 16);
}
