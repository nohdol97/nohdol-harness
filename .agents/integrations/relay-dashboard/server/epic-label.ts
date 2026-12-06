import { REPO } from "../shared/patterns";

/** `relay-epic` label value: lowercase hex of the UTF-8 bytes of `owner/repo#n` (spec R13; Python twin: session-handoff.py epic_label). */
export function epicLabel(epic: string): string {
  return Buffer.from(epic, "utf8").toString("hex");
}

/** R13's inverse: `owner/repo#n` when the label is exactly the encoder's output of a well-formed epic, else null (R130, R145). */
export function epicOfLabel(label: string | undefined): { repo: string; issue: number; epic: string } | null {
  if (!label) return null;
  const epic = Buffer.from(label, "hex").toString("utf8");
  const at = epic.lastIndexOf("#");
  const repo = epic.slice(0, at);
  const issue = Number(epic.slice(at + 1));
  if (at < 0 || epicLabel(epic) !== label || !REPO.test(repo) || !/^[1-9][0-9]*$/.test(epic.slice(at + 1)) || !Number.isSafeInteger(issue)) return null;
  return { repo, issue, epic };
}
