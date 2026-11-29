import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { dirname } from "node:path";
import { mock, test } from "node:test";
import { overviewRpc, STALE_AFTER_MS, type OverviewOutput } from "../shared/contracts";
import { CACHE_DIR, ENDED_FILE, MAX_CACHE_BYTES, MAX_ENDED_ENTRIES, OVERVIEW_FILE, diskCache, type EndedEntry } from "../server/cache";
import { validateConfig } from "../server/config";
import { restamp, trustFingerprint } from "../server/service";
import { MIN, harnessRoot, viaRegistry, writeJson, PLUGIN_DIR } from "./helpers";
import { NOW, REPO, ServiceWorld, epicIssue, flush, progressLog, settledNow, setupService, sid } from "./service-world";

// R67~R73 (C119~C128): the disk cache under `<harnessRoot>/_workspace/relay/cache/` — ended sessions' inspect results
// and the last overview response — speeds up the first read after a server start and never changes what is shown.

const BODY = "## 태스크\n- [x] T0 골격\n- [ ] T1 하나\n";
const iso = (ms: number) => new Date(ms).toISOString();

/** One open epic whose chain is one ended session and one live session. */
function world(next = "T1 하나") {
  const w = new ServiceWorld();
  w.issues = [epicIssue(1, BODY, { comments: [progressLog(next, iso(NOW - 5 * MIN))] })];
  w.sessions = [
    { id: sid(1), epic: `${REPO}#1`, alive: false, created: NOW - 60 * MIN },
    { id: sid(2), epic: `${REPO}#1`, from: sid(1), alive: true, created: NOW - 30 * MIN },
  ];
  return w;
}

const cacheDir = (root: string) => join(root, CACHE_DIR);
const read = (root: string, name: string) => JSON.parse(readFileSync(join(cacheDir(root), name), "utf8"));
const boot = (root: string, w: ServiceWorld, settings: Record<string, unknown> = {}) => setupService(w, { harnessRoot: root, ...settings });
const warmedUp = async (root: string, w = world()) => {
  const t = boot(root, w);
  await t.service.overview({ wait: true });
  return t;
};

/** Every sourced value in a response, as `[state, checkedAt]`. */
function sourcedValues(value: unknown, out: { state: string; checkedAt: string }[] = []) {
  if (Array.isArray(value)) value.forEach((v) => sourcedValues(v, out));
  else if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o.state === "string" && typeof o.checkedAt === "string") out.push({ state: o.state, checkedAt: o.checkedAt });
    Object.values(o).forEach((v) => sourcedValues(v, out));
  }
  return out;
}

test("C119 (R67): without a valid harnessRoot nothing is read from or written to disk and the answer is the usual one", async () => {
  const none = diskCache(null);
  await none.saveEnded(new Map([[sid(1), { lsStatus: "closed", checkedAt: NOW, value: {} as never }]]));
  assert.equal((await none.loadEnded()).size, 0);
  assert.equal(await none.loadOverview(), null);

  const invalid = mkdtempSync(join(tmpdir(), "relay-invalid-root-"));
  for (const settings of [{ harnessRoot: invalid }, { harnessRoot: "" }]) {
    const t = setupService(world(), settings);
    const out = await t.service.overview();
    assert.equal(out.cached, undefined);
    // R59 (2026-11-30 GHE revision): without a valid root there is no REGISTRY.md, so the list needs setting — no card.
    assert.ok(out.repos.state === "unknown" && out.repos.reason === "설정 필요", JSON.stringify(out.repos));
    assert.equal(out.cards.length, 0);
    await t.service.epic({ repo: REPO, issue: 1 });
  }
  assert.deepEqual(readdirSync(invalid), [], "an invalid root gets no cache directory");
  assert.equal(existsSync(join(PLUGIN_DIR, "_workspace")), false);
});

test("C120 (R69): ended sessions' inspect results are written once and a new service reads only the live ones", async () => {
  const root = harnessRoot();
  const first = await warmedUp(root);
  assert.deepEqual(first.inspected().sort(), [sid(1), sid(2)]);
  const file = read(root, ENDED_FILE);
  assert.equal(file.version, 1);
  assert.deepEqual(Object.keys(file.entries), [sid(1)], "the live session is not written");
  assert.equal(file.entries[sid(1)].lsStatus, "closed");
  assert.equal(file.entries[sid(1)].value.Id, sid(1));

  const second = boot(root, world());
  const out = await second.service.overview({ wait: true });
  assert.deepEqual(second.inspected(), [sid(2)], "the ended session is not inspected again");
  assert.equal(out.cards[0].session.state, "fresh");
});

test("C121 (R69): a session that is alive again is not served from the ended cache, and leaves the file", async () => {
  const root = harnessRoot();
  const w = new ServiceWorld();
  w.issues = [epicIssue(1, BODY)];
  w.sessions = [{ id: sid(1), epic: `${REPO}#1`, alive: false, created: NOW - 60 * MIN }];
  await warmedUp(root, w);
  assert.deepEqual(Object.keys(read(root, ENDED_FILE).entries), [sid(1)]);

  w.sessions[0].alive = true;
  const second = boot(root, w);
  const out = await second.service.overview({ wait: true });
  assert.deepEqual(second.inspected(), [sid(1)], "the changed ls status forces a fresh inspect");
  const session = out.cards[0].session;
  assert.ok(session.state === "fresh" && session.value?.alive === true);
  assert.deepEqual(read(root, ENDED_FILE).entries, {});
});

const BAD_ENDED: [string, (good: any) => unknown | string][] = [
  ["not JSON", () => "{not json"],
  ["an old version", (g) => ({ ...g, version: 0 })],
  ["a newer version", (g) => ({ ...g, version: 2 })],
  ["an entry without lsStatus", (g) => ({ ...g, entries: { [sid(1)]: { ...g.entries[sid(1)], lsStatus: undefined } } })],
  ["an entry whose value is not an inspect", (g) => ({ ...g, entries: { [sid(1)]: { ...g.entries[sid(1)], value: { Id: 1 } } } })],
  ["a key that is not an agent id", (g) => ({ ...g, entries: { "../x": g.entries[sid(1)] } })],
  ["an array", () => []],
];

for (const [name, bad] of BAD_ENDED) {
  test(`C122 (R70): a cached ended-inspect file that is ${name} is ignored and overwritten by the next write`, async () => {
    const root = harnessRoot();
    await warmedUp(root);
    const good = read(root, ENDED_FILE);
    const body = bad(good);
    writeFileSync(join(cacheDir(root), ENDED_FILE), typeof body === "string" ? body : JSON.stringify(body));
    const t = boot(root, world());
    await t.service.overview({ wait: true });
    assert.deepEqual(t.inspected().sort(), [sid(1), sid(2)], "nothing was reused from the bad file");
    assert.deepEqual(Object.keys(read(root, ENDED_FILE).entries), [sid(1)], "the next write replaced it");
    assert.equal(read(root, ENDED_FILE).version, 1);
  });
}

const BAD_OVERVIEW: [string, (good: any) => unknown | string][] = [
  ["not JSON", () => "{"],
  ["an old version", (g) => ({ ...g, version: 0 })],
  ["a response of the wrong shape", (g) => ({ ...g, overview: { ...g.overview, cards: [{ repo: REPO }] } })],
  ["a response with an extra field", (g) => ({ ...g, overview: { ...g.overview, secret: "x" } })],
];

for (const [name, bad] of BAD_OVERVIEW) {
  test(`C122 (R70): a cached overview file that is ${name} is not served`, async () => {
    const root = harnessRoot();
    await warmedUp(root);
    const body = bad(read(root, OVERVIEW_FILE));
    writeFileSync(join(cacheDir(root), OVERVIEW_FILE), typeof body === "string" ? body : JSON.stringify(body));
    const t = boot(root, world());
    const out = await t.service.overview();
    assert.equal(out.cached, undefined, "built, not cached");
    assert.equal(out.cards.length, 1);
    assert.equal(read(root, OVERVIEW_FILE).version, 1);
    overviewRpc.output.parse(read(root, OVERVIEW_FILE).overview);
  });
}

test("C122 (R70): a cache file over the size bound is ignored", async () => {
  const root = harnessRoot();
  await warmedUp(root);
  for (const name of [ENDED_FILE, OVERVIEW_FILE]) {
    const path = join(cacheDir(root), name);
    writeFileSync(path, readFileSync(path, "utf8") + " ".repeat(MAX_CACHE_BYTES));
    assert.ok(statSync(path).size > MAX_CACHE_BYTES);
  }
  const t = boot(root, world());
  const out = await t.service.overview();
  assert.equal(out.cached, undefined);
  await flush();
  assert.deepEqual(t.inspected().sort(), [sid(1), sid(2)]);
});

test("C122 (R70): the ended-inspect file keeps the newest 500 entries, on write and on read", async () => {
  assert.equal(MAX_ENDED_ENTRIES, 500);
  const root = harnessRoot();
  const value = { Id: "", Name: "n", Provider: "claude", Model: null, Status: "closed", Archived: true, CreatedAt: iso(NOW), UpdatedAt: iso(NOW) };
  const ids = Array.from({ length: 520 }, (_, i) => sid(i));
  const entries = new Map<string, EndedEntry>(ids.map((id) => [id, { lsStatus: "closed", checkedAt: NOW, value: { ...value, Id: id } }]));
  const cache = diskCache(root);
  await cache.saveEnded(entries);
  assert.deepEqual(Object.keys(read(root, ENDED_FILE).entries), ids.slice(-500), "the oldest 20 are dropped on write");

  writeJson(join(cacheDir(root), ENDED_FILE), { version: 1, entries: Object.fromEntries(entries) });
  assert.ok(statSync(join(cacheDir(root), ENDED_FILE)).size < MAX_CACHE_BYTES);
  assert.deepEqual([...(await cache.loadEnded()).keys()], ids.slice(-500), "a longer file is cut on read");
});

test("C123 (R68): the first overview of a service that built nothing is the saved one, marked cached, keeping each value's own time; the next one waits for the rebuild", async () => {
  const root = harnessRoot();
  const built = await (await warmedUp(root)).service.overview();
  assert.equal(built.cached, undefined);

  const t = boot(root, world());
  t.tick(30 * MIN);
  const release = t.holdAll();
  const cached = await t.service.overview();
  assert.equal(cached.cached, true);
  overviewRpc.output.parse(cached);
  const { cached: _, ...rest } = cached;
  assert.deepEqual(rest, JSON.parse(JSON.stringify(restamp(built, t.now()))), "the saved response, restamped only");
  const times = sourcedValues(cached);
  assert.ok(times.length > 5);
  for (const { state, checkedAt } of times) {
    assert.equal(Date.parse(checkedAt), NOW, "the original read time is kept");
    assert.equal(state === "unknown" ? "stale" : state, "stale", "30 minutes old is stale (R4)");
  }

  const next = t.service.overview();
  assert.equal(await settledNow(next), false, "the second request waits for the rebuild");
  release();
  const fresh = await next;
  assert.equal(fresh.cached, undefined);
  assert.equal(fresh.repos.checkedAt, iso(t.now()));
  assert.ok(sourcedValues(fresh).every((v) => v.state === "fresh"));
  assert.equal((await t.service.overview()).cached, undefined, "and every request after");
});

test("C123 (R68): a `wait` request and a request after a build are never answered from the cache", async () => {
  const root = harnessRoot();
  await warmedUp(root);
  const waited = boot(root, world());
  assert.equal((await waited.service.overview({ wait: true })).cached, undefined);

  const warm = boot(root, world());
  await (warm.service as unknown as { warm(): Promise<void> }).warm();
  assert.equal((await warm.service.overview()).cached, undefined, "the warm-up built it");
});

test("C123 (R68): the warm-up at load does not use up the cached first answer", async () => {
  const root = harnessRoot();
  await warmedUp(root);
  const t = boot(root, world());
  const release = t.holdAll();
  const warming = (t.service as unknown as { warm(): Promise<void> }).warm();
  await flush();
  const first = t.service.overview();
  try {
    // Real time, not callback rounds: the cache read goes through the fs thread pool, which a loaded full suite delays.
    const held = new Promise<false>((r) => setTimeout(() => r(false), 2000));
    assert.equal(await Promise.race([first.then(() => true), held]), true, "answered while the build is held");
    assert.equal((await first).cached, true);
  } finally {
    release();
    await warming;
  }
});

test("C123 (R6·R68·R74): a saved overview built under other trusted logins, or under an invalid login cell, is not served", async () => {
  const root = harnessRoot();
  const trusted = (list: string[]) => ({ trustedLogins: { [REPO]: list } });
  const w = world();
  const a = boot(root, w, trusted(["nohdol97", "mallory"]));
  await a.service.overview({ wait: true });
  assert.ok(read(root, OVERVIEW_FILE).trusted, "the setting's fingerprint is saved with the overview");

  const same = boot(root, w, trusted(["MALLORY", "nohdol97"]));
  assert.equal((await same.service.overview()).cached, true, "same logins in another order and case: served");
  for (const [name, setting] of [["a login removed", trusted(["nohdol97"])], ["the setting removed", {}], ["an invalid cell", { trustedLogins: { [REPO]: ["not a login!"] } }]] as const) {
    const t = boot(root, w, setting);
    assert.equal((await t.service.overview()).cached, undefined, name);
  }
  // An invalid setting has no fingerprint (an instant all-unknown rebuild can outrun the cache read, so pin it directly).
  const fingerprint = (settings: Record<string, unknown>) => trustFingerprint(validateConfig(viaRegistry({ harnessRoot: root, repositories: [REPO], paseoCli: "paseo", ...settings })), [REPO]);
  assert.equal(fingerprint({ trustedLogins: { [REPO]: ["nohdol97", "not a login!"] } }), null);
  assert.equal(fingerprint({ trustedLogins: { [REPO]: ["not a login!"] } }), null);
  assert.equal(fingerprint({}), "[[]]");
  assert.equal(fingerprint({ trustedLogins: { [REPO]: ["B", "a"] } }), '[["a","b"]]');
  // Saved under an invalid setting: nothing is saved at all.
  const bad = harnessRoot();
  await boot(bad, w, { trustedLogins: { [REPO]: ["not a login!"] } }).service.overview({ wait: true });
  assert.equal(existsSync(join(cacheDir(bad), OVERVIEW_FILE)), false);
});

test("C123 (R68): a saved overview of other repositories than the current list is not served", async () => {
  const root = harnessRoot();
  await warmedUp(root);
  const t = boot(root, world(), { repositories: [REPO, "o/added"] });
  assert.equal((await t.service.overview()).cached, undefined);
});

test("C124 (R4·R68): restamp marks a value stale past 10 minutes or from the future, leaves unknown ones, and keeps every time", () => {
  const at = NOW;
  const row = (state: string, ms: number) => ({ state, source: "github", checkedAt: iso(ms), value: 1 });
  const out = restamp({
    a: row("fresh", at - STALE_AFTER_MS - 1), b: row("fresh", at - STALE_AFTER_MS), c: row("stale", at - 1000), d: row("fresh", at + 1),
    e: { state: "unknown", source: "paseo", checkedAt: iso(at - 99 * MIN), reason: "확인 안 됨", detail: "" },
    f: [{ state: "진행 중" }], g: { issueState: "OPEN", state: { state: "fresh", source: "github", checkedAt: iso(at - 20 * MIN), value: "x" } },
  }, at);
  assert.deepEqual([out.a.state, out.b.state, out.c.state, out.d.state], ["stale", "fresh", "fresh", "stale"]);
  assert.equal(out.e.state, "unknown");
  assert.deepEqual(out.f, [{ state: "진행 중" }]);
  assert.equal(out.g.state.state, "stale");
  assert.equal(out.a.checkedAt, iso(at - STALE_AFTER_MS - 1));
});

test("C125 (R69): the saved overview carries no <private> text; an overview that read no repository does not replace a good one", async () => {
  const root = harnessRoot();
  await warmedUp(root, world("T1 <private>SECRETWORD</private> 끝"));
  const text = readFileSync(join(cacheDir(root), OVERVIEW_FILE), "utf8");
  assert.ok(!text.includes("SECRETWORD"));
  assert.ok(text.includes("비공개"));
  const before = text;

  const w = world();
  w.failing.add("issue list");
  const t = boot(root, w);
  const out = await t.service.overview({ wait: true });
  assert.equal(out.repos.state === "fresh" && out.repos.value[0].read.state, "unknown");
  assert.equal(readFileSync(join(cacheDir(root), OVERVIEW_FILE), "utf8"), before);

  const fresh = harnessRoot();
  const f = boot(fresh, w);
  await f.service.overview({ wait: true });
  assert.equal(existsSync(join(cacheDir(fresh), OVERVIEW_FILE)), false, "nothing good to keep");
});

test("C126 (R71): a write goes through a temp file in the cache directory and leaves only the two files; epic detail is not cached", async () => {
  const root = harnessRoot();
  const t = await warmedUp(root);
  await t.service.epic({ repo: REPO, issue: 1, wait: true });
  assert.deepEqual(readdirSync(cacheDir(root)).sort(), [ENDED_FILE, OVERVIEW_FILE].sort());
  for (const name of [ENDED_FILE, OVERVIEW_FILE]) assert.equal(statSync(join(cacheDir(root), name)).mode & 0o777, 0o600, `${name} is owner-only (R71)`);
  assert.deepEqual(readdirSync(join(root, "_workspace")), ["relay"]);
  assert.deepEqual(readdirSync(join(root, "_workspace/relay")), ["cache"]);
});

test("C120 (R69): an epic detail read alone also writes the ended sessions it inspected", async () => {
  const root = harnessRoot();
  const t = boot(root, world());
  await t.service.epic({ repo: REPO, issue: 1, wait: true });
  assert.deepEqual(Object.keys(read(root, ENDED_FILE).entries), [sid(1)]);
  assert.equal(existsSync(join(cacheDir(root), OVERVIEW_FILE)), false, "the detail is not cached as a response");
});

test("C126 (R71): every cache file is written to a temp file in the same directory and renamed over the final name", async () => {
  const root = harnessRoot();
  const renames: [string, string][] = [];
  const original = fsp.rename;
  mock.method(fsp, "rename", async (from: string, to: string) => {
    renames.push([from, to]);
    return original(from, to);
  });
  syncBuiltinESMExports();
  try {
    await warmedUp(root);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(renames.map(([, to]) => to).sort(), [join(cacheDir(root), ENDED_FILE), join(cacheDir(root), OVERVIEW_FILE)].sort());
  for (const [from, to] of renames) {
    assert.equal(dirname(from), dirname(to), "same directory, so the rename is atomic");
    assert.notEqual(from, to);
  }
});

test("C126 (R71): a failed write leaves no temp file and never fails the response", async () => {
  const root = harnessRoot();
  // A directory where the file belongs: the rename fails after the temp file was written.
  mkdirSync(join(cacheDir(root), OVERVIEW_FILE), { recursive: true });
  mkdirSync(join(cacheDir(root), ENDED_FILE), { recursive: true });
  const t = boot(root, world());
  const out = await t.service.overview({ wait: true });
  assert.equal(out.cards.length, 1);
  assert.deepEqual(readdirSync(cacheDir(root)).sort(), [ENDED_FILE, OVERVIEW_FILE].sort(), "no temp file is left behind");

  // The cache path cannot even be created: a file where `_workspace` belongs.
  const blocked = harnessRoot();
  writeFileSync(join(blocked, "_workspace"), "not a directory");
  const b = boot(blocked, world());
  assert.equal((await b.service.overview({ wait: true })).cards.length, 1);
  assert.equal((await b.service.epic({ repo: REPO, issue: 1, wait: true })).number, 1);
});

test("C126 (R71): a symlinked cache directory is not written through", async () => {
  const root = harnessRoot();
  const outside = mkdtempSync(join(tmpdir(), "relay-cache-outside-"));
  mkdirSync(join(root, "_workspace/relay"), { recursive: true });
  symlinkSync(outside, cacheDir(root));
  const t = boot(root, world());
  assert.equal((await t.service.overview({ wait: true })).cards.length, 1);
  assert.deepEqual(readdirSync(outside), []);
});

test("C127 (R72): the controls and the registration read their own sources — none of them imports a value from the cache or the read service", () => {
  for (const file of ["control.ts", "issue-register.ts", "executor.ts", "parallel.ts"]) {
    const text = readFileSync(join(PLUGIN_DIR, "server", file), "utf8");
    assert.doesNotMatch(text, /import\s+(?!type\b)[^;]*?from\s+"\.\/(cache|service)"/, file);
  }
});
