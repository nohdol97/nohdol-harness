import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { SNAPSHOT_FRESH_MS, SNAPSHOT_MAX_SERVE_MS, createSnapshot } from "../server/snapshot";
import { GH_CONCURRENCY, GITHUB_BUDGET_PER_HOUR, GITHUB_TTL_MIN_MS, INSPECT_CONCURRENCY, OWNER_TTL_MS, githubTtlMs } from "../server/service";
import { MIN, fakeRunner, ghRead, harnessRoot, viaRegistry } from "./helpers";
import { NOW, REPO, ServiceWorld, epicIssue, flush, progressLog, settle, settledNow, setupService, sid } from "./service-world";

// #46 (ADR 067): C73–C76 — server snapshots (R42), the warm-up at load (R42) and read cost (R43).
// T0 wrote them as expected failures; #46 T2 removed the markers when it landed.

const iso = (ms: number) => new Date(ms).toISOString();
const BODY = "## 태스크\n- [x] T0 골격\n- [ ] T1 하나\n- [ ] T2 둘\n";

/** One open epic (#1) with a two-session chain, and a second open epic (#2) without sessions. */
function world() {
  const w = new ServiceWorld();
  w.issues = [
    epicIssue(1, BODY, { comments: [progressLog("T1 하나", iso(NOW - 5 * MIN))] }),
    epicIssue(2, BODY, { comments: [progressLog("T1 하나", iso(NOW - 5 * MIN))] }),
  ];
  w.sessions = [
    { id: sid(1), epic: `${REPO}#1`, alive: false, created: NOW - 60 * MIN },
    { id: sid(2), epic: `${REPO}#1`, from: sid(1), alive: true, created: NOW - 30 * MIN },
  ];
  return w;
}

/** A load whose every call waits for the test to resolve it. */
function deferredLoad() {
  const pending: ((v: string) => void)[] = [];
  let calls = 0;
  const load = () => {
    calls++;
    return new Promise<string>((r) => pending.push(r));
  };
  return { load, calls: () => calls, resolveNext: (v: string) => pending.shift()!(v) };
}

// ---- C73 snapshot ----

test("C73 (R42): createSnapshot serves within 10 s, serves the old value while one rebuild runs after 10 s, waits past 10 min or on wait", async () => {
  assert.equal(SNAPSHOT_FRESH_MS, 10_000);
  assert.equal(SNAPSHOT_MAX_SERVE_MS, 600_000);
  let clock = NOW;
  const d = deferredLoad();
  const snap = createSnapshot(d.load, { now: () => clock });

  const first = snap.get();
  assert.equal(await settledNow(first), false, "no snapshot yet: the first get waits for the build");
  d.resolveNext("v1");
  assert.equal(await first, "v1");
  assert.equal(d.calls(), 1);

  clock += 9_999;
  assert.equal(await snap.get(), "v1");
  assert.equal(d.calls(), 1, "within 10 s nothing is rebuilt");

  clock += 2;
  const old = [snap.get(), snap.get(), snap.get(), snap.get()];
  for (const p of old) assert.equal(await settledNow(p), true, "past 10 s the old snapshot comes back before the rebuild ends");
  for (const p of old) assert.equal(await p, "v1");
  assert.equal(d.calls(), 2, "four calls past 10 s start one rebuild");
  d.resolveNext("v2");
  await flush();
  assert.equal(await snap.get(), "v2", "the finished rebuild is the new snapshot");
  assert.equal(d.calls(), 2);

  const waited = snap.get({ wait: true });
  assert.equal(await settledNow(waited), false, "wait: true waits for a new snapshot");
  assert.equal(d.calls(), 3);
  d.resolveNext("v3");
  assert.equal(await waited, "v3");

  clock += SNAPSHOT_MAX_SERVE_MS + 1;
  const tooOld = snap.get();
  assert.equal(await settledNow(tooOld), false, "a snapshot over 10 min old is not served; the call waits");
  d.resolveNext("v4");
  assert.equal(await tooOld, "v4");
});

test("C73 (R41·R42): wait: true during a rebuild started before it gets one follow-up build started after that one ends, shared by every wait caller meanwhile", async () => {
  let clock = NOW;
  const d = deferredLoad();
  const snap = createSnapshot(d.load, { now: () => clock });
  const first = snap.get();
  d.resolveNext("v1");
  assert.equal(await first, "v1");
  clock += 11_000;
  assert.equal(await snap.get(), "v1", "past 10 s: the old value, rebuild A started");
  assert.equal(d.calls(), 2);
  const waited = [snap.get({ wait: true }), snap.get({ wait: true })];
  assert.equal(await settledNow(waited[0]), false, "wait: true waits");
  assert.equal(d.calls(), 2, "no second build runs while A is in flight");
  d.resolveNext("A");
  await flush();
  assert.equal(await settledNow(waited[0]), false, "A started before the wait calls: they do not settle on it");
  assert.equal(d.calls(), 3, "one follow-up build B starts after A ends, shared by both wait calls");
  d.resolveNext("B");
  assert.deepEqual(await Promise.all(waited), ["B", "B"]);
  assert.equal(d.calls(), 3);
  assert.equal(await snap.get(), "B", "B is the new snapshot");

  // The next round is its own: a wait call during a later rebuild C gets C's follow-up D, not B again.
  clock += 11_000;
  assert.equal(await snap.get(), "B", "past 10 s: rebuild C started");
  const later = snap.get({ wait: true });
  d.resolveNext("C");
  await flush();
  assert.equal(await settledNow(later), false, "the later wait call waits past C");
  d.resolveNext("D");
  assert.equal(await later, "D");
  assert.equal(d.calls(), 5);
});

test("C73 (R42): a failed build is not kept — the waiting caller gets the failure (also when the in-flight build or its follow-up fails), the next call builds again, the old snapshot stays served, and nothing is left unhandled", async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => void unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    let clock = NOW;
    let fail = true;
    let calls = 0;
    const snap = createSnapshot(async () => {
      calls++;
      if (fail) throw new Error("down");
      return `v${calls}`;
    }, { now: () => clock });
    await assert.rejects(snap.get(), /down/, "no snapshot: the caller gets the failure");
    fail = false;
    assert.equal(await snap.get(), "v2", "the call after a failure builds again");

    clock += 11_000;
    fail = true;
    assert.equal(await snap.get(), "v2", "past 10 s with a failing rebuild: the old snapshot is served");
    await flush();
    assert.equal(await snap.get(), "v2", "after the failed rebuild the old snapshot is still served");
    await flush();
    assert.equal(calls, 4, "each call past 10 s tried one rebuild");
    await assert.rejects(snap.get({ wait: true }), /down/, "wait: true gets the failure");

    // A failing in-flight build A, then its follow-up B: the wait caller is not left hanging either way.
    let release = (_ok: boolean) => {};
    let loads = 0;
    const held = createSnapshot(() => {
      loads++;
      return new Promise<string>((ok, no) => (release = (good) => (good ? ok("held") : no(new Error("down")))));
    }, { now: () => clock });
    const cold = held.get();
    const waitedOnFailing = held.get({ wait: true });
    release(false);
    await assert.rejects(cold, /down/, "the caller of A gets A's failure");
    await flush();
    assert.equal(loads, 2, "A's failure still starts the follow-up B for the wait caller");
    release(false);
    await assert.rejects(waitedOnFailing, /down/, "a failing follow-up B reaches the wait caller");
    const again = held.get({ wait: true });
    await flush();
    release(true);
    assert.equal(await again, "held", "after failures the next wait call builds and gets its value");
    fail = false;
    assert.equal(await snap.get(), "v2", "the next call serves the old snapshot and rebuilds");
    await flush();
    assert.equal(await snap.get(), "v6", "the rebuild after the failures is the new snapshot");
    assert.deepEqual(unhandled, [], "no unhandled rejection");
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("C73 (R42): overview runs nothing within 10 s, answers from the old snapshot while one rebuild is held, waits past 10 min or on wait", async () => {
  const t = setupService(world());
  const first = await t.service.overview();
  const built = t.started.length;
  assert.ok(built > 0);

  t.tick(5_000);
  assert.deepEqual(await t.service.overview(), first);
  assert.equal(t.started.length, built, "a second call within 10 s runs no command");

  t.tick(6_000);
  const lsBefore = t.count("ls");
  const release = t.holdAll();
  try {
    const calls = [t.service.overview(), t.service.overview(), t.service.overview(), t.service.overview()];
    for (const p of calls) assert.equal(await settledNow(p), true, "past 10 s the old snapshot comes back while the rebuild is held");
    for (const p of calls) assert.deepEqual(await p, first);
  } finally {
    release();
  }
  await settle(() => t.started.length);
  assert.equal(t.count("ls") - lsBefore, 1, "four calls past 10 s start one rebuild");
  assert.equal((await t.service.overview()).repos.checkedAt, iso(t.now()), "the rebuilt snapshot is served next");

  const stop = t.holdAll();
  let waited: Promise<unknown>;
  try {
    waited = t.service.overview({ wait: true });
    assert.equal(await settledNow(waited), false, "wait: true waits for the new snapshot");
  } finally {
    stop();
  }
  await waited;

  t.tick(11 * MIN);
  const hold = t.holdAll();
  let late: Promise<{ repos: { checkedAt: string } }>;
  try {
    late = t.service.overview();
    assert.equal(await settledNow(late), false, "past 10 min the call waits for the new snapshot");
  } finally {
    hold();
  }
  assert.equal((await late).repos.checkedAt, iso(t.now()));
});

test("C73 (R42): each epic detail has its own snapshot with the same rules", async () => {
  const t = setupService(world());
  const first = await t.service.epic({ repo: REPO, issue: 1 });
  const built = t.started.length;
  t.tick(5_000);
  assert.deepEqual(await t.service.epic({ repo: REPO, issue: 1 }), first);
  assert.equal(t.started.length, built, "epic #1 again within 10 s runs no command");
  const views = t.count("issue");
  await t.service.epic({ repo: REPO, issue: 2 });
  assert.equal(t.count("issue"), views + 1, "epic #2 is not served from #1's snapshot");

  t.tick(6_000);
  const lsBefore = t.count("ls");
  const release = t.holdAll();
  try {
    const calls = [1, 2, 3, 4].map(() => t.service.epic({ repo: REPO, issue: 1 }));
    for (const p of calls) assert.equal(await settledNow(p), true, "past 10 s #1's old snapshot comes back while the rebuild is held");
    for (const p of calls) assert.deepEqual(await p, first);
  } finally {
    release();
  }
  await settle(() => t.started.length);
  assert.equal(t.count("ls") - lsBefore, 1, "four calls past 10 s start one rebuild of #1");

  const stop = t.holdAll();
  let waited: Promise<{ chain: { checkedAt: string } }>;
  try {
    waited = t.service.epic({ repo: REPO, issue: 1, wait: true });
    assert.equal(await settledNow(waited), false, "wait: true waits");
  } finally {
    stop();
  }
  assert.equal((await waited).chain.checkedAt, iso(t.now()));

  t.tick(11 * MIN);
  const hold = t.holdAll();
  let late: Promise<{ chain: { checkedAt: string } }>;
  try {
    late = t.service.epic({ repo: REPO, issue: 1 });
    assert.equal(await settledNow(late), false, "past 10 min the call waits");
  } finally {
    hold();
  }
  assert.equal((await late).chain.checkedAt, iso(t.now()));
});

// ---- C74 warm-up at load ----

test("C74 (R42): loading the server entry builds the overview once and each open epic's detail once, unasked, then reads nothing for an hour without requests", async () => {
  const { build } = await import("esbuild");
  const entry = fileURLToPath(new URL("../index.server.ts", import.meta.url));
  // Loaded the way Paseo 0.18.1 loads it (index.test.ts U7), with execCommand replaced by the fake runner.
  const result = await build({
    entryPoints: [entry], bundle: true, format: "cjs", platform: "node", target: "node20",
    external: ["@getpaseo/plugin", "@getpaseo/plugin/*", "zod"], logLevel: "silent", write: false,
  });
  const w = world();
  w.issues.push(epicIssue(3, BODY, { state: "CLOSED", closedAt: iso(NOW - 60 * MIN) }));
  const fake = fakeRunner(w.route);
  const real = createRequire(import.meta.url);
  const fakeRequire = (id: string) => (id === "@getpaseo/plugin/server" ? { ...real(id), execCommand: fake.run } : real(id));
  const factory = (0, eval)(`(function(require) {\nconst module = { exports: {} };\nconst exports = module.exports;\n${result.outputFiles[0].text}\nreturn module.exports;\n})`);
  const root = harnessRoot();
  const handled = new Map<string, unknown>();
  const server = {
    registerSettings: () => ({
      read: async () => ({ status: "ready", revision: "1", values: { ...viaRegistry({ harnessRoot: root, repositories: [REPO], paseoCli: "paseo" }), autoParallel: false } }),
      subscribe: () => () => {},
    }),
    handle: (contract: { name: string }, handler: unknown) => handled.set(contract.name, handler),
  };
  // autoParallel is off here: the R129 tick is a server-side poll of its own (C243 shows it runs no command when off), and this test is about R42's reads.
  // The hour runs on mocked timers: tick() fires every setTimeout/setInterval callback due within it, so server-side
  // polling scheduled at load or during the warm-up would read again. settle() waits on a real timer meanwhile.
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: NOW });
  try {
    factory(fakeRequire).default(server);
    await settle(() => fake.calls.length);
    const views = (n: number) => fake.calls.filter((c) => ghRead(c.args)?.verb === "issue" && ghRead(c.args)?.issue === n).length;
    assert.equal(fake.calls.filter((c) => ghRead(c.args)?.verb === "issues").length, 1, "one overview without a request");
    assert.deepEqual([views(1), views(2)], [1, 1], "one detail per open epic without a request");
    assert.equal(views(3), 0, "no detail for a closed epic");
    const after = fake.calls.length;
    mock.timers.tick(60 * MIN + 1);
    await settle(() => fake.calls.length);
    assert.equal(fake.calls.length, after, "no request for an hour: nothing more runs");
  } finally {
    mock.timers.reset();
  }
});

// ---- C75 read cost ----

test("C75 (R43): githubTtlMs is max(15 s, cost × 3600 s ÷ 1000)", () => {
  assert.equal(GITHUB_TTL_MIN_MS, 15_000);
  assert.equal(GITHUB_BUDGET_PER_HOUR, 1000);
  assert.equal(OWNER_TTL_MS, 3_600_000);
  assert.equal(githubTtlMs(4), 15_000);
  assert.equal(githubTtlMs(10), 36_000);
});

test("C75 (R43): the repository owner lookup runs once for two overviews 20 minutes apart", async () => {
  const t = setupService(world());
  await t.service.overview();
  t.tick(20 * MIN);
  await t.service.overview({ wait: true });
  assert.ok(t.count("issues") >= 2, "the second overview read GitHub again");
  assert.equal(t.count("repo"), 1);
});

test("C75 (R43): a failed GitHub read runs again on the next call; a successful one is reused", async () => {
  const w = world();
  w.failing.add("issues");
  const t = setupService(w);
  const out = await t.service.overview();
  assert.equal(out.repos.state === "fresh" && out.repos.value[0].read.state, "unknown");
  await t.service.overview({ wait: true });
  assert.equal(t.count("issues"), 2, "the failed issue list ran again");
  assert.equal(t.count("repo"), 1, "the successful owner lookup was reused");
});

test("C75 (R43·R161): the GitHub reuse time follows the last overview's cycle cost — one repository, five open epics with comments: 1 + 5 + 1 + 5 = 12 reads, 43.2 s", async () => {
  const w = world();
  w.issues = [1, 2, 3, 4, 5].map((n) => epicIssue(n, BODY, { comments: [progressLog("T1 하나", iso(NOW - 5 * MIN))] }));
  w.sessions = [];
  const t = setupService(w);
  await t.service.overview();
  assert.deepEqual([t.count("issues"), t.count("comments")], [1, 5]);
  assert.equal(githubTtlMs(12), 43_200);
  t.tick(40_000);
  await t.service.overview({ wait: true });
  assert.equal(t.count("issues"), 1, "40 s later (past the 15 s floor, within 43.2 s) the issue list is reused");
  t.tick(4_000);
  await t.service.overview({ wait: true });
  assert.equal(t.count("issues"), 2, "44 s later it is read again");
});

// ---- C76 inspect reuse ----

test("C76 (R43): an ended session with an unchanged ls status is not inspected again; live ones every cycle; a changed status is inspected again", async () => {
  const w = world();
  w.sessions = [
    { id: sid(1), epic: `${REPO}#1`, alive: false, created: NOW - 90 * MIN },
    { id: sid(2), epic: `${REPO}#1`, from: sid(1), alive: false, created: NOW - 60 * MIN },
    { id: sid(3), epic: `${REPO}#1`, from: sid(2), alive: true, created: NOW - 30 * MIN },
  ];
  const t = setupService(w);
  const cycle = async () => {
    const before = t.inspected().length;
    await t.service.epic({ repo: REPO, issue: 1, wait: true });
    return t.inspected().slice(before).sort();
  };
  assert.deepEqual(await cycle(), [sid(1), sid(2), sid(3)], "first cycle inspects every member");
  t.tick(11_000);
  assert.deepEqual(await cycle(), [sid(3)], "second cycle: only the live session");
  w.sessions[0].lsStatus = "running";
  t.tick(11_000);
  assert.deepEqual(await cycle(), [sid(1), sid(3)], "an ended session whose ls status changed is inspected again");
});

test("C76 (R43): reading a ten-member chain never has more than four inspects in flight", async () => {
  assert.equal(INSPECT_CONCURRENCY, 4);
  const w = world();
  w.sessions = Array.from({ length: 10 }, (_, i) => ({
    id: sid(i + 1), epic: `${REPO}#1`, ...(i ? { from: sid(i) } : {}), alive: i % 3 === 0, created: NOW - (100 - i) * MIN,
  }));
  const t = setupService(w);
  await t.service.epic({ repo: REPO, issue: 1 });
  assert.deepEqual(t.inspected().sort(), w.sessions.map((s) => s.id).sort(), "every member is inspected once");
  assert.ok(t.inspect.max >= 1 && t.inspect.max <= 4, `max in flight ${t.inspect.max}`);
});

test("C333 (R164): a cold overview of twenty epics with comments never has more than eight gh reads in flight, and reads them all", async () => {
  assert.equal(GH_CONCURRENCY, 8);
  const w = new ServiceWorld();
  // Closed a day ago: kept by the list filter (R6), so each comment is read, without the open-epic detail preload.
  w.issues = Array.from({ length: 20 }, (_, i) => epicIssue(i + 1, BODY, {
    state: "CLOSED", closedAt: iso(NOW - 24 * 60 * MIN), comments: [progressLog("T1 하나", iso(NOW - 5 * MIN))],
  }));
  const t = setupService(w, {}, { delayMs: (command) => (command === "gh" ? 5 : 0) });
  const overview = await t.service.overview({ wait: true });
  assert.equal(overview.cards.length, 20, JSON.stringify(overview.repos));
  assert.equal(t.count("comments"), 20, "every kept epic's comments are read");
  let now = 0;
  let max = 0;
  for (const { kind, args } of t.events) {
    if (args[0] !== "api") continue;
    now += kind === "start" ? 1 : -1;
    max = Math.max(max, now);
  }
  assert.equal(max, GH_CONCURRENCY, `gh reads in flight at once: ${max}`);
});

test("C76 (R43): reading three open epics at once (the warm-up, then concurrent details) never has more than four inspects in flight across them", async () => {
  const w = world();
  w.issues.push(epicIssue(3, BODY, { comments: [progressLog("T1 하나", iso(NOW - 5 * MIN))] }));
  w.sessions = [1, 2, 3].flatMap((e) => Array.from({ length: 5 }, (_, i) => ({
    id: sid(e * 10 + i), epic: `${REPO}#${e}`, ...(i ? { from: sid(e * 10 + i - 1) } : {}), alive: true, created: NOW - (100 - i) * MIN,
  })));
  const t = setupService(w);
  await (t.service.warm as () => Promise<void>)();
  assert.ok(t.inspect.max >= 1 && t.inspect.max <= 4, `warm-up: max in flight ${t.inspect.max}`);
  t.tick(11_000);
  await Promise.all([1, 2, 3].map((issue) => t.service.epic({ repo: REPO, issue, wait: true })));
  assert.equal(new Set(t.inspected()).size, 15, "every live member of the three epics is inspected");
  assert.ok(t.inspect.max >= 1 && t.inspect.max <= 4, `concurrent details: max in flight ${t.inspect.max}`);
});
