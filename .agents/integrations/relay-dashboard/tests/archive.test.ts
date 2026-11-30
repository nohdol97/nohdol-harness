import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { archiveKeys } from "../client/logic/view";
import { createArchive, MAX_ARCHIVE_BYTES, MAX_ARCHIVE_ITEMS } from "../server/archive";
import { CACHE_DIR, OVERVIEW_FILE } from "../server/cache";
import { archiveListRpc, archiveSetRpc, overviewRpc } from "../shared/contracts";
import { PLUGIN_DIR, harnessRoot } from "./helpers";
import { NOW, REPO, ServiceWorld, epicIssue, progressLog, setupService } from "./service-world";

// 2026-11-30 묶음·보관 revision (R86·R87·R89): the archive list file `<harnessRoot>/_workspace/relay/archive.json`,
// read afresh on every request, written through a temp file and a rename, never overwritten when out of format.

const RELAY = "_workspace/relay";
const file = (root: string) => join(root, RELAY, "archive.json");
const boot = (settings: Record<string, unknown>, now = () => NOW) => createArchive({ readSettings: async () => settings, now });
const at = (root: string, now?: () => number) => boot({ harnessRoot: root, paseoCli: "paseo" }, now);
const listOf = async (a: ReturnType<typeof createArchive>) => archiveListRpc.output.parse(await a.list());
const setOn = async (a: ReturnType<typeof createArchive>, input: { repo: string; issue: number; archived: boolean }) =>
  archiveSetRpc.output.parse(await a.set(input));
const relayFiles = (root: string) => (existsSync(join(root, RELAY)) ? readdirSync(join(root, RELAY)).sort() : []);
const bytesOf = (root: string) => readFileSync(file(root));

test("C152 ① (R86): a missing file is an empty list, fresh, from harness, read now", async () => {
  const root = harnessRoot();
  const out = await listOf(at(root));
  assert.deepEqual(out, { state: "fresh", source: "harness", checkedAt: new Date(NOW).toISOString(), value: [] });
  assert.deepEqual(relayFiles(root), [], "reading creates nothing");
});

test("C152 ② (R86·R87): archive writes version 1 with one item, mode 0600, no temp file; again keeps archivedAt; unarchive empties; unarchiving a stranger writes nothing", async () => {
  const root = harnessRoot();
  let clock = NOW;
  const a = at(root, () => clock);
  const first = await setOn(a, { repo: REPO, issue: 4, archived: true });
  assert.deepEqual(first, { ok: true, items: [{ repo: REPO, number: 4, archivedAt: new Date(NOW).toISOString() }] });
  const body = JSON.parse(bytesOf(root).toString("utf8"));
  assert.deepEqual(body, { version: 1, items: first.ok ? first.items : [] });
  assert.equal(statSync(file(root)).mode & 0o777, 0o600, "owner-only");
  assert.deepEqual(relayFiles(root), ["archive.json"], "no temp file survives");
  const listed = await listOf(a);
  assert.ok(listed.state === "fresh");
  assert.deepEqual(listed.value, first.ok ? first.items : []);

  clock += 60_000;
  const again = await setOn(a, { repo: REPO, issue: 4, archived: true });
  assert.ok(again.ok);
  assert.equal(again.items[0].archivedAt, new Date(NOW).toISOString(), "archiving again keeps archivedAt");

  const none = await setOn(a, { repo: REPO, issue: 4, archived: false });
  assert.deepEqual(none, { ok: true, items: [] });
  assert.deepEqual(JSON.parse(bytesOf(root).toString("utf8")), { version: 1, items: [] });

  const before = bytesOf(root);
  const mtime = statSync(file(root)).mtimeMs;
  await new Promise((r) => setTimeout(r, 15));
  const stranger = await setOn(a, { repo: REPO, issue: 99, archived: false });
  assert.deepEqual(stranger, { ok: true, items: [] });
  assert.deepEqual(bytesOf(root), before, "bytes unchanged");
  assert.equal(statSync(file(root)).mtimeMs, mtime, "not rewritten");
});

test("C152 ③ (R87): the 501st archive drops the item with the oldest archivedAt and keeps 500", async () => {
  const root = harnessRoot();
  const base = Date.parse("2026-11-01T00:00:00Z");
  // Listed out of time order: the oldest is the third entry, not the first.
  const items = Array.from({ length: MAX_ARCHIVE_ITEMS }, (_, i) => ({
    repo: REPO, number: i + 1, archivedAt: new Date(base + (i === 2 ? -1 : i) * 60_000).toISOString(),
  }));
  mkdirSync(join(root, RELAY), { recursive: true });
  writeFileSync(file(root), JSON.stringify({ version: 1, items }));
  const out = await setOn(at(root), { repo: REPO, issue: 1000, archived: true });
  assert.ok(out.ok, JSON.stringify(out).slice(0, 200));
  assert.equal(out.items.length, MAX_ARCHIVE_ITEMS);
  assert.ok(!out.items.some((i) => i.number === 3), "the oldest (#3) went");
  assert.ok(out.items.some((i) => i.number === 1) && out.items.some((i) => i.number === 1000), "the rest and the new one stay");
  assert.equal(JSON.parse(bytesOf(root).toString("utf8")).items.length, MAX_ARCHIVE_ITEMS);
});

const good = (extra: Record<string, unknown> = {}) => ({ repo: REPO, number: 1, archivedAt: "2026-11-30T00:00:00.000Z", ...extra });
const OUT_OF_FORMAT: [string, (root: string) => void][] = [
  ["not JSON", (root) => writeFileSync(file(root), "{not json")],
  ["not UTF-8", (root) => writeFileSync(file(root), Buffer.from([0x7b, 0xff, 0xfe, 0x7d]))],
  ["version 2", (root) => writeFileSync(file(root), JSON.stringify({ version: 2, items: [] }))],
  ["an extra top-level key", (root) => writeFileSync(file(root), JSON.stringify({ version: 1, items: [], note: "x" }))],
  ["an extra item key", (root) => writeFileSync(file(root), JSON.stringify({ version: 1, items: [good({ by: "me" })] }))],
  ["a wrong repo", (root) => writeFileSync(file(root), JSON.stringify({ version: 1, items: [good({ repo: "-x/y" })] }))],
  ["a non-positive number", (root) => writeFileSync(file(root), JSON.stringify({ version: 1, items: [good({ number: 0 })] }))],
  ["archivedAt over 40 characters", (root) =>
    writeFileSync(file(root), JSON.stringify({ version: 1, items: [good({ archivedAt: `2026-11-30T00:00:00.${"1".repeat(20)}Z` })] }))],
  ["archivedAt not a time", (root) => writeFileSync(file(root), JSON.stringify({ version: 1, items: [good({ archivedAt: "어제" })] }))],
  ["a duplicate differing only in case", (root) =>
    writeFileSync(file(root), JSON.stringify({ version: 1, items: [good({ repo: "O/R" }), good({ repo: "github.com/o/r" })] }))],
  ["more than 500 items", (root) =>
    writeFileSync(file(root), JSON.stringify({ version: 1, items: Array.from({ length: MAX_ARCHIVE_ITEMS + 1 }, (_, i) => good({ number: i + 1 })) }))],
  ["more than 1 MiB", (root) => writeFileSync(file(root), JSON.stringify({ version: 1, items: [] }) + " ".repeat(MAX_ARCHIVE_BYTES))],
  ["a symlink", (root) => {
    const outside = join(mkdtempSync(join(tmpdir(), "relay-archive-outside-")), "real.json");
    writeFileSync(outside, JSON.stringify({ version: 1, items: [] }));
    symlinkSync(outside, file(root));
  }],
  ["a directory", (root) => mkdirSync(file(root))],
];

for (const [name, plant] of OUT_OF_FORMAT) {
  test(`C152 ④ (R86·R87·D119): ${name} — the list is 확인 안 됨 「보관 목록 형식 밖」, archive-set refuses, the file is untouched`, async () => {
    const root = harnessRoot();
    mkdirSync(join(root, RELAY), { recursive: true });
    plant(root);
    const snapshot = () => (statSync(file(root)).isFile() ? readFileSync(file(root)) : readdirSync(file(root)));
    const before = snapshot();
    const a = at(root);
    const out = await listOf(a);
    assert.ok(out.state === "unknown", JSON.stringify(out).slice(0, 200));
    assert.deepEqual([out.source, out.reason, out.detail], ["harness", "확인 안 됨", "보관 목록 형식 밖"]);
    for (const archived of [true, false]) {
      assert.deepEqual(await setOn(a, { repo: REPO, issue: 1, archived }), { ok: false, reason: "보관 목록 형식 밖" }, `archived ${archived}`);
    }
    assert.deepEqual(snapshot(), before, "never overwritten");
    assert.deepEqual(relayFiles(root), ["archive.json"], "no temp file");
  });
}

test("C152 ⑤ (R86·R87): an empty or invalid harnessRoot is 설정 필요 for both RPCs and creates no file or directory", async () => {
  const invalid = mkdtempSync(join(tmpdir(), "relay-archive-invalid-"));
  for (const settings of [{}, { harnessRoot: "" }, { harnessRoot: invalid }, { harnessRoot: "relative/root" }]) {
    const a = boot(settings);
    const out = await listOf(a);
    assert.ok(out.state === "unknown" && out.reason === "설정 필요", JSON.stringify(out));
    assert.deepEqual(await setOn(a, { repo: REPO, issue: 1, archived: true }), { ok: false, reason: "설정 필요" });
  }
  assert.deepEqual(readdirSync(invalid), [], "nothing created under the invalid root");
  assert.equal(existsSync(join(PLUGIN_DIR, "_workspace")), false, "nothing created in the plugin directory");
});

test("C152 ⑥ (R86·R87): an item archived as github.com/O/R matches the o/r card, and unarchiving o/r removes it", async () => {
  const root = harnessRoot();
  const a = at(root);
  const out = await setOn(a, { repo: "github.com/O/R", issue: 5, archived: true });
  assert.ok(out.ok);
  const list = await listOf(a);
  assert.ok(list.state === "fresh");
  assert.ok(archiveKeys(list.value).has("o/r#5"), JSON.stringify(list.value));
  const again = await setOn(a, { repo: "o/r", issue: 5, archived: true });
  assert.ok(again.ok && again.items.length === 1, "the same item, not a second one");
  assert.deepEqual(await setOn(a, { repo: "O/r", issue: 5, archived: false }), { ok: true, items: [] });
});

test("C152 ⑦ (R87): a failed rename refuses with 쓰기 실패, leaves no temp file and keeps the old file", async () => {
  const root = harnessRoot();
  const a = at(root);
  await setOn(a, { repo: REPO, issue: 1, archived: true });
  const before = bytesOf(root);
  const renames: string[] = [];
  mock.method(fsp, "rename", async (from: string) => {
    renames.push(from);
    throw Object.assign(new Error("EIO: simulated"), { code: "EIO" });
  });
  syncBuiltinESMExports();
  let out;
  try {
    out = await setOn(a, { repo: REPO, issue: 2, archived: true });
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(out, { ok: false, reason: "쓰기 실패" });
  assert.equal(renames.length, 1, "the write reached the rename");
  assert.match(renames[0], new RegExp(`/\\.archive\\.json\\.${process.pid}\\.[0-9a-f]+\\.tmp$`), "temp name .archive.json.<pid>.<random>.tmp");
  assert.deepEqual(relayFiles(root), ["archive.json"], "the temp file was removed");
  assert.deepEqual(bytesOf(root), before, "the old list stays");
});

test("C152 ⑦ (R87): a change whose file would pass 1 MiB is refused with 쓰기 실패 and the file stays", async () => {
  const root = harnessRoot();
  const a = at(root);
  await setOn(a, { repo: REPO, issue: 1, archived: true });
  const before = bytesOf(root);
  // A repository the contract takes (REPO has no length cap) but whose item alone passes the reader's limit.
  const long = `o/${"r".repeat(MAX_ARCHIVE_BYTES)}`;
  assert.deepEqual(await setOn(a, { repo: long, issue: 2, archived: true }), { ok: false, reason: "쓰기 실패" });
  assert.deepEqual(bytesOf(root), before, "the old list stays");
  assert.deepEqual(relayFiles(root), ["archive.json"], "no temp file");
  assert.ok((await listOf(a)).state === "fresh", "the list stays readable");
});

test("C152 ⑦ (R87): concurrent archive-sets run one at a time, so no change is lost", async () => {
  const root = harnessRoot();
  const a = at(root);
  await Promise.all(Array.from({ length: 12 }, (_, i) => setOn(a, { repo: REPO, issue: i + 1, archived: true })));
  const list = await listOf(a);
  assert.ok(list.state === "fresh");
  assert.deepEqual(list.value.map((i) => i.number).sort((x, y) => x - y), Array.from({ length: 12 }, (_, i) => i + 1));
});

test("C152 (R87): an input outside the contract is refused before anything is read or written", async () => {
  const root = harnessRoot();
  const a = at(root);
  for (const bad of [{ repo: "-x/y", issue: 1, archived: true }, { repo: REPO, issue: 0, archived: true }, { repo: REPO, issue: 1 }, { repo: REPO, issue: 1, archived: true, extra: 1 }]) {
    await assert.rejects(a.set(bad), /input outside the contract/, JSON.stringify(bad));
  }
  assert.deepEqual(relayFiles(root), []);
});

test("C152 ⑧ (R87·R72): the archive module imports no value from the cache or the read service", () => {
  const text = readFileSync(join(PLUGIN_DIR, "server", "archive.ts"), "utf8");
  assert.doesNotMatch(text, /import\s+(?!type\b)[^;]*?from\s+"\.\/(cache|service)"/);
});

test("C155 (R89): the overview response carries no archive value, and overview.json is the same before and after archiving", async () => {
  const root = harnessRoot();
  const w = new ServiceWorld();
  w.issues = [epicIssue(1, "## 태스크\n- [ ] T1 하나\n", { comments: [progressLog("T1 하나", new Date(NOW - 60_000).toISOString())] })];
  const t = setupService(w, { harnessRoot: root });
  const before = overviewRpc.output.parse(await t.service.overview({ wait: true }));
  const cacheBefore = readFileSync(join(root, CACHE_DIR, OVERVIEW_FILE), "utf8");
  const archived = await setOn(at(root), { repo: REPO, issue: 1, archived: true });
  assert.ok(archived.ok);
  const after = overviewRpc.output.parse(await t.service.overview({ wait: true }));
  assert.deepEqual(after, before, "the overview does not change with the archive");
  assert.ok(!JSON.stringify(after).includes("archivedAt"), "no archive value in the overview");
  assert.equal(readFileSync(join(root, CACHE_DIR, OVERVIEW_FILE), "utf8"), cacheBefore, "overview.json unchanged");
});
