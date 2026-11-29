import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PLUGIN_DIR } from "./helpers";

// C44 (R28): the 「화면 충실도」 section of the spec is the one source of the screen's shape — its element tables
// must hold all 97 ids, each in exactly one row, each with a decision and a reason.

const SPEC = join(PLUGIN_DIR, "..", "..", "..", "docs", "specs", "2026-11-29-relay-dashboard.md");
const GROUPS: [prefix: string, count: number][] = [
  ["F-H", 12], ["F-C", 12], ["F-D", 19], ["F-N", 11], ["F-A", 15], ["F-RS", 8], ["F-K", 6], ["F-M", 3], ["F-S", 3], ["F-X", 8],
];
const DECISIONS = new Set(["아이콘화", "유지", "삭제", "기록된 변경"]);

function section(): string[] {
  const lines = readFileSync(SPEC, "utf8").split("\n");
  const start = lines.findIndex((l) => /^### 화면 충실도/.test(l));
  assert.notEqual(start, -1, "the spec has a 「화면 충실도」 section");
  const end = lines.findIndex((l, i) => i > start && /^#{1,3} /.test(l));
  return lines.slice(start, end === -1 ? undefined : end);
}

test("C44: the element tables list the 97 ids once each, with a decision and a non-empty reason", () => {
  const rows = new Map<string, string[][]>();
  for (const line of section()) {
    if (!line.startsWith("|")) continue;
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
    if (/^F-[A-Z]+\d+$/.test(cells[0] ?? "")) rows.set(cells[0], [...(rows.get(cells[0]) ?? []), cells]);
  }
  const expected = GROUPS.flatMap(([prefix, n]) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`));
  assert.equal(expected.length, 97);
  assert.deepEqual([...rows.keys()].sort(), [...expected].sort(), "exactly the 97 ids appear as row ids");
  for (const id of expected) {
    const found = rows.get(id)!;
    assert.equal(found.length, 1, `${id} is in exactly one row`);
    const [, , , decision, reason] = found[0];
    assert.ok(DECISIONS.has(decision), `${id}: decision 「${decision}」`);
    assert.ok(reason && reason.length > 0, `${id}: a reason`);
  }
});
