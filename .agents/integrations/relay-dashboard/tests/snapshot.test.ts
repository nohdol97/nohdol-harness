import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { SNAPSHOT_FRESH_MS, SNAPSHOT_MAX_SERVE_MS, createSnapshot } from "../server/snapshot";
import { GITHUB_BUDGET_PER_HOUR, GITHUB_TTL_MIN_MS, INSPECT_CONCURRENCY, OWNER_TTL_MS, githubTtlMs } from "../server/service";
import { MIN, expectedFailure, fakeRunner, harnessRoot } from "./helpers";
import { NOW, REPO, ServiceWorld, epicIssue, flush, progressLog, settle, settledNow, setupService, sid } from "./service-world";

// #46 T0 scaffold (ADR 067): C73–C76 — server snapshots (R42), the warm-up at load (R42) and read cost (R43).
// Each test is an expected failure until #46 T2 lands; the two unmarked ones state what already holds and must keep holding.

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

expectedFailure("C73 (R42): createSnapshot serves within 10 s, serves the old value while one rebuild runs after 10 s, waits past 10 min or on wait", async () => {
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

expectedFailure("C73 (R42): overview runs nothing within 10 s, answers from the old snapshot while one rebuild is held, waits past 10 min or on wait", async () => {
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

expectedFailure("C73 (R42): each epic detail has its own snapshot with the same rules", async () => {
  const t = setupService(world());
  const first = await t.service.epic({ repo: REPO, issue: 1 });
  const built = t.started.length;
  t.tick(5_000);
  assert.deepEqual(await t.service.epic({ repo: REPO, issue: 1 }), first);
  assert.equal(t.started.length, built, "epic #1 again within 10 s runs no command");
  const views = t.count("issue view");
  await t.service.epic({ repo: REPO, issue: 2 });
  assert.equal(t.count("issue view"), views + 1, "epic #2 is not served from #1's snapshot");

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

expectedFailure("C74 (R42): loading the server entry builds the overview once and each open epic's detail once, unasked, then reads nothing for an hour without requests", async () => {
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
      read: async () => ({ status: "ready", revision: "1", values: { harnessRoot: root, repositories: [REPO], paseoCli: "paseo" } }),
      subscribe: () => () => {},
    }),
    handle: (contract: { name: string }, handler: unknown) => handled.set(contract.name, handler),
  };
  // The hour runs on mocked timers: tick() fires every setTimeout/setInterval callback due within it, so server-side
  // polling scheduled at load or during the warm-up would read again. settle() waits on a real timer meanwhile.
  mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: NOW });
  try {
    factory(fakeRequire).default(server);
    await settle(() => fake.calls.length);
    const views = (n: number) => fake.calls.filter((c) => c.args[0] === "issue" && c.args[1] === "view" && c.args[2] === String(n)).length;
    assert.equal(fake.calls.filter((c) => c.args[0] === "issue" && c.args[1] === "list").length, 1, "one overview without a request");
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

expectedFailure("C75 (R43): githubTtlMs is max(15 s, cost × 3600 s ÷ 1000)", () => {
  assert.equal(GITHUB_TTL_MIN_MS, 15_000);
  assert.equal(GITHUB_BUDGET_PER_HOUR, 1000);
  assert.equal(OWNER_TTL_MS, 3_600_000);
  assert.equal(githubTtlMs(4), 15_000);
  assert.equal(githubTtlMs(10), 36_000);
});

expectedFailure("C75 (R43): the repository owner lookup runs once for two overviews 20 minutes apart", async () => {
  const t = setupService(world());
  await t.service.overview();
  t.tick(20 * MIN);
  await t.service.overview({ wait: true });
  assert.ok(t.count("issue list") >= 2, "the second overview read GitHub again");
  assert.equal(t.count("repo view"), 1);
});

test("C75 (R43): a failed GitHub read runs again on the next call; a successful one is reused", async () => {
  const w = world();
  w.failing.add("issue list");
  const t = setupService(w);
  const out = await t.service.overview();
  assert.equal(out.repos.state === "fresh" && out.repos.value[0].read.state, "unknown");
  await t.service.overview({ wait: true });
  assert.equal(t.count("issue list"), 2, "the failed issue list ran again");
  assert.equal(t.count("repo view"), 1, "the successful owner lookup was reused");
});

// ---- C76 inspect reuse ----

expectedFailure("C76 (R43): an ended session with an unchanged ls status is not inspected again; live ones every cycle; a changed status is inspected again", async () => {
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
