/** `relay-epic` label value: lowercase hex of the UTF-8 bytes of `owner/repo#n` (spec R13; Python twin: session-handoff.py epic_label). */
export function epicLabel(epic: string): string {
  return Buffer.from(epic, "utf8").toString("hex");
}
