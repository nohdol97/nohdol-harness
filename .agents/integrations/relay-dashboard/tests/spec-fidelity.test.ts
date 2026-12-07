import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { HERE, PLUGIN_DIR } from "./helpers";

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

// ---- icon tables read from the spec (C305) and a coverage guard ----

/** The rows of an icon table of 「아이콘과 짧은 문구」: key, Lucide name, tone, short phrase. */
function iconRows(heading: RegExp): Record<string, { icon: string; tone: string; label: string }> {
  const lines = readFileSync(SPEC, "utf8").split("\n");
  const start = lines.findIndex((l) => heading.test(l));
  assert.notEqual(start, -1, `the spec has the ${heading} table`);
  const end = lines.findIndex((l, i) => i > start && /^#{1,4} /.test(l));
  const rows: Record<string, { icon: string; tone: string; label: string }> = {};
  for (const line of lines.slice(start, end === -1 ? undefined : end)) {
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    const key = /^`([a-z-]+)`$/.exec(cells[0] ?? "")?.[1];
    if (!key || cells.length < 5) continue;
    rows[key] = { icon: cells[2].replace(/`/g, ""), tone: cells[3], label: cells[4] };
  }
  return rows;
}

// ---- 2026-12-07 새 이슈 만들기 revision: C305 (R155) ----

test("C305 (R155·R30): CREATE_ICON equals the spec's three rows, ICON_NAMES holds SquarePen and RotateCcw, and every icon the panel draws is in ICON_NAMES", async () => {
  const { CREATE_ICON, ICON_NAMES } = await import("../client/logic/icons");
  const rows = iconRows(/^#### 아이콘과 짧은 문구 — 새 이슈 \(R155\)/);
  assert.deepEqual(Object.keys(rows).sort(), ["again", "open", "run"]);
  assert.deepEqual(CREATE_ICON, rows);
  for (const name of ["SquarePen", "RotateCcw"]) assert.ok(ICON_NAMES.includes(name), `ICON_NAMES has ${name}`);
  const { renderScreen } = await import("./render/render");
  const accepted = {
    status: "accepted", steps: [{ step: "run", ok: true }], warnings: [], notice: null, newAgentId: "29a613f7-4c19-4290-8416-8f4a3c2801b4", delivery: null, sent: null,
  };
  for (const props of [{ providers: null }, { providers: { known: false, providers: [] } }, { result: null }, { result: accepted }, { result: { status: "rejected", reason: "busy" } }]) {
    const r = await renderScreen({
      screen: { component: "CreatePanel", props: {
        repos: { choices: [{ repo: "o/web", project: "web" }], fixed: "o/web" }, providers: { known: true, providers: [{ provider: "claude", hasModes: true }] },
        providersFailed: false, result: null, busy: false, initial: { repo: "o/web", provider: "claude", text: "t" },
        onCreate() {}, onOpenTab() {}, onReset() {}, onClose() {}, ...props,
      } },
      data: {}, now: "2026-11-29T05:05:00.000Z",
    });
    for (const node of r.byType("Icon")) assert.ok(ICON_NAMES.includes(node.attrs["data-icon"]), `Icon ${node.attrs["data-icon"]} is in ICON_NAMES`);
  }
});

// C106 (independent review + integrity-check) is manual; this guard only keeps the criteria that survived R157 (C90–C105 retired) findable.
test("T0 guard: criterion C108 has a test whose name starts with its number", () => {
  const titles = readdirSync(HERE).filter((f) => f.endsWith(".test.ts")).flatMap((f) =>
    readFileSync(join(HERE, f), "utf8").split("\n").filter((l) => /^\s*test\(/.test(l)));
  assert.ok(titles.some((t) => /^\s*test\(["`]C108 /.test(t)), "C108 has a test");
});
