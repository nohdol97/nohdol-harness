import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { createAutoLedger, type AutoLedger } from "../server/auto-ledger";
import { AUTO_PARALLEL_MS, autoParallelTick, startAutoParallel } from "../server/auto-parallel";
import type { Control } from "../server/control";
import { epicLabel } from "../server/epic-label";
import { fileOps } from "../server/file-guard";
import { relaySettings } from "../shared/settings";
import { ControlWorld, EPIC, ISSUE, LAST, NOW, PREV, REPO, markerPath, setupControl, writeMarker, writeRecord } from "./control-world";
import { MIN, ghRead, writeJson } from "./helpers";

// Auto-parallel tick (spec R127, R129–R133, C243–C248, C253, C254). Timer functions are injected; the control service is
// the real one over the fake GitHub + Paseo of control-world, and the ledger is the real file under the fake root.

const BODY = "## 태스크\n- [x] T0 골격\n- [x] T1 스펙\n- [ ] T2 사전 로딩 (선행: T1)\n- [ ] T3 판정 (선행: T1)\n- [ ] T4 실행 (선행: T3)\n- [ ] T5 단추 (선행: T1)\n";
const LANE_T3 = "aaaaaaaa-0000-4000-8000-000000000006";
const LANE_T5 = "aaaaaaaa-0000-4000-8000-000000000007";
const LEDGER = "_workspace/relay/auto-parallel.json";

type S = ReturnType<typeof setupControl>;

/** The #46-shaped epic with its main chain's last session alive: T3 and T5 are candidates, T4 waits on T3. */
function world() {
  const w = new ControlWorld();
  w.body = BODY;
  w.next = "T2 사전 로딩";
  w.sessions.find((s) => s.id === LAST)!.alive = true;
  return w;
}

const depsOf = (s: S, settings: Record<string, unknown> = {}, ledger?: AutoLedger) => ({
  readSettings: async () => ({ ...(await s.deps.readSettings()), ...settings }), control: s.control, ledger: ledger ?? createAutoLedger(s.deps),
});
const tickOf = (s: S, settings: Record<string, unknown> = {}, ledger?: AutoLedger) => autoParallelTick(depsOf(s, settings, ledger));
const issueViews = (s: S) => s.calls.filter((c) => ghRead(c.args)?.verb === "issue").length;
const runLabels = (s: S) => s.ran("run").map((c) => c.args.filter((a) => a.startsWith("relay-task=")).join());
const runProviders = (s: S) => s.ran("run").map((c) => c.args[c.args.indexOf("--provider") + 1]);
const ledgerPath = (s: S) => join(s.root, LEDGER);
const ledgerOf = (s: S) => (JSON.parse(readFileSync(ledgerPath(s), "utf8")).items as { epic: string; task: string }[]).map((i) => `${i.epic} ${i.task}`);
const seedLedger = (s: S, ...tasks: string[]) =>
  writeJson(ledgerPath(s), { version: 1, items: tasks.map((task) => ({ epic: EPIC, task, at: new Date(NOW).toISOString() })) });
const flush = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

test("C243 (R127): the schema takes autoParallel as an optional boolean", () => {
  const schema = (relaySettings as any).schema;
  assert.ok(schema.safeParse({}).success);
  assert.ok(schema.safeParse({ autoParallel: false }).success);
  assert.ok(schema.safeParse({ autoParallel: true, harnessRoot: "/x" }).success);
  assert.ok(!schema.safeParse({ autoParallel: "no" }).success);
});

test("C243 (R127): unset and true let the tick judge, false runs no command at all", async () => {
  for (const settings of [{}, { autoParallel: true }]) {
    const s = setupControl(world());
    await tickOf(s, settings);
    assert.ok(issueViews(s) > 0, `${JSON.stringify(settings)}: the verdict read ran`);
  }
  const off = setupControl(world());
  await tickOf(off, { autoParallel: false });
  assert.equal(off.calls.length, 0, "the executor got no command");
});

test("C244 (R129): first tick at 60 s, no overlap, a cleanup that stops it for good, exceptions swallowed", async () => {
  let at = 0;
  let timer: { fn: () => void; next: number; cleared: boolean } | null = null;
  const advance = (ms: number) => {
    for (const end = at + ms; at < end; ) {
      at += 1000;
      if (timer && !timer.cleared && at >= timer.next) {
        timer.next += AUTO_PARALLEL_MS;
        timer.fn();
      }
    }
  };
  let started = 0;
  let gate: Promise<void> = Promise.resolve();
  let fail = false;
  const stop = startAutoParallel({
    readSettings: async () => {
      started++;
      await gate;
      if (fail) throw new Error("boom");
      return { autoParallel: false };
    },
    control: {} as Control, ledger: {} as AutoLedger,
    setInterval: (fn, ms) => ((timer = { fn, next: ms, cleared: false }), timer as any),
    clearInterval: (t: any) => { t.cleared = true; },
  });
  assert.equal(started, 0, "nothing at load");
  advance(59_000);
  await flush();
  assert.equal(started, 0, "nothing at 59 s");
  advance(1000);
  await flush();
  assert.equal(started, 1, "one tick at 60 s");
  let release = () => {};
  gate = new Promise<void>((r) => (release = r));
  advance(60_000);
  await flush();
  assert.equal(started, 2, "the 120 s tick started and is held");
  advance(60_000);
  await flush();
  assert.equal(started, 2, "the 180 s round is skipped while the 120 s tick runs");
  release();
  await flush();
  fail = true;
  advance(60_000);
  await flush();
  assert.equal(started, 3, "a tick runs again after the held one ended");
  advance(60_000);
  await flush();
  assert.equal(started, 4, "an exception in a tick does not stop the next one");
  stop();
  advance(10 * AUTO_PARALLEL_MS);
  await flush();
  assert.equal(started, 4, "no tick after the cleanup");
  // A timer callback already queued when the cleanup ran starts nothing either.
  timer!.fn();
  await flush();
  assert.equal(started, 4, "a late callback after the cleanup starts nothing");
});

test("C245 (R130): the tick reads one ls, no snapshot and no cache file; only an epic with a live main chain gets the verdict read", async () => {
  const live = setupControl(world());
  await tickOf(live);
  assert.ok(issueViews(live) > 0, "a live main chain is read");
  assert.ok(!existsSync(join(live.root, "_workspace/relay/cache")), "no overview.json or ended-inspects.json is written");

  const labelOf = (s: string) => epicLabel(s);
  const ended = world();
  ended.sessions.find((x) => x.id === LAST)!.alive = false;
  ended.sessions.push({ id: LANE_T3, alive: true, epic: EPIC, task: "T3", created: NOW - 10 * MIN });
  const laneOnly = world();
  laneOnly.sessions = laneOnly.sessions.filter((x) => x.epic !== EPIC);
  laneOnly.sessions.push({ id: LANE_T3, alive: true, epic: EPIC, task: "T3", created: NOW - 10 * MIN });
  const badEpic = (epic: string) => {
    const w = world();
    w.sessions.find((x) => x.id === LAST)!.epic = epic;
    w.sessions.find((x) => x.id === PREV)!.epic = epic;
    return w;
  };
  // A label value ls shows that is not the hex of any epic.
  const rawLabel = (value: string) => {
    const w = world();
    const route = w.route;
    w.route = (command, args) => {
      const out = route(command, args) as any;
      return args[0] === "ls" && Array.isArray(out) ? out.map((a) => (a.labels?.["relay-epic"] ? { ...a, labels: { ...a.labels, "relay-epic": value } } : a)) : out;
    };
    return w;
  };
  // R145: LAST is idle (alive by R8) but its successor went on under an epic outside the list — #43 is not a candidate.
  const movedOn = () => {
    const w = world();
    w.sessions.push({ id: LANE_T5, alive: true, epic: "o/other#59", from: LAST, created: NOW - MIN });
    return w;
  };
  const cases: [string, ControlWorld][] = [
    ["main chain's last session ended, a lane alive (R126)", ended],
    ["lane only, no main chain session", laneOnly],
    ["label not hex", rawLabel("zz-not-hex")],
    ["label hex but upper-case (not the encoder's output)", rawLabel(labelOf(EPIC).toUpperCase().replace(/[0-9]/g, (d) => d))],
    ["no #<n>", badEpic("o/r")],
    ["#<n> not a number", badEpic("o/r#abc")],
    ["#0", badEpic("o/r#0")],
    ["repository outside the list", badEpic("o/other#43")],
    ["C289 (R145): the live-looking idle last session handed off under another epic", movedOn()],
  ];
  for (const [name, w] of cases) {
    const s = setupControl(w);
    await tickOf(s);
    assert.equal(issueViews(s), 0, `${name}: no verdict read`);
    assert.equal(s.ran("run").length, 0, `${name}: no run`);
  }
  // No live main chain: the whole tick is the one ls, no GitHub command.
  const none = setupControl(ended);
  await tickOf(none);
  assert.deepEqual(none.argv(), [["ls", "-a", "-g", "--json"]], "exactly one command: paseo ls");
  assert.ok(none.calls.every((c) => c.command !== "gh"), "no GitHub command");
});

test("C246 (R131): a task whose lane ended is not reopened, a task never laned is, with R47's argv", async () => {
  const w = world();
  w.sessions.push({ id: LANE_T3, alive: false, epic: EPIC, task: "T3", created: NOW - 40 * MIN });
  const s = setupControl(w);
  await tickOf(s);
  assert.deepEqual(runLabels(s), ["relay-task=T5"], "T3 had a lane; only T5 runs");
  const argv = s.ran("run")[0].args;
  assert.deepEqual(argv.slice(0, -1), [
    "run", "--no-wait", "--json", "--provider", "claude/claude-opus-5-5", "--mode", "bypassPermissions", "--thinking", "medium",
    "--cwd", s.root, "--label", `relay-epic=${epicLabel(EPIC)}`, "--label", "relay-task=T5",
  ]);
  assert.match(argv.at(-1)!, /^병렬로 진행하자 — #43 .* 맡을 태스크: T5 단추 \(선행: T1\)\./);
  assert.match(argv.at(-1)!, /마지막 도구 호출로 `\.agents\/native\/bin\/harness session-handoff close`를 실행해 이 탭을 닫는다/, "R47: the lane closes its own tab");
  assert.match(argv.at(-1)!, /질문·확인이나 실패한 검사\(시험·리뷰·게이트\)를 남기지 않고 이번 턴에 사용자가 이 탭에 직접 적지 않았다면\(이 시작 지시는 사용자가 적은 것으로 치지 않는다\)/, "R159: HA-R9's skip cases");
});

test("C246 (R131·R133): a task in the auto-parallel ledger is not launched although ls shows no lane at all", async () => {
  const s = setupControl(world());
  seedLedger(s, "T3");
  await tickOf(s);
  assert.deepEqual(runLabels(s), ["relay-task=T5"], "T3 is in the ledger (its session was deleted): only T5 runs");
});

test("C246 (R131): a task in R47's launch record is not launched again", async () => {
  const s = setupControl(world());
  await s.control.parallel({
    repo: REPO, issue: ISSUE, task: "T3", expectedTask: "T3 판정 (선행: T1)", prompt: "p", provider: "claude", model: null, mode: null, thinking: null,
  });
  assert.deepEqual(runLabels(s), ["relay-task=T3"]);
  await tickOf(s);
  assert.deepEqual(runLabels(s), ["relay-task=T3", "relay-task=T5"], "the tick adds T5 only");
});

test("C247 (R131): no run when the main session ended, a marker or pending record exists, or a check cannot be read — each case fails that one check", async () => {
  const none = async (name: string, w: ControlWorld, before: (s: S) => void = () => {}) => {
    const s = setupControl(w);
    before(s);
    await tickOf(s);
    assert.equal(s.ran("run").length, 0, name);
    assert.ok(issueViews(s) > 0, `${name}: the epic was a target, only the check refused`);
    return s;
  };
  await none("after-task marker", world(), (s) => writeMarker(s.root, LAST, "after-task"));
  await none("stop marker", world(), (s) => writeMarker(s.root, LAST, "stop"));
  await none("symlinked marker", world(), (s) => {
    mkdirSync(dirname(markerPath(s.root, LAST)), { recursive: true });
    symlinkSync("/nonexistent-target", markerPath(s.root, LAST));
  });
  await none("pending question of the main session (asked between two ticks)", world(), (s) => writeRecord(s.root, LAST, "question"));
  await none("pending record directory unreadable", world(), (s) => {
    mkdirSync(join(s.root, "_workspace/relay/pending"), { recursive: true });
    writeFileSync(join(s.root, "_workspace/relay/pending", LAST), "not a directory");
  });
  // A pending record of another session does not hold this one.
  const other = setupControl(world());
  writeRecord(other.root, "aaaaaaaa-0000-4000-8000-000000000005", "question");
  await tickOf(other);
  assert.equal(other.ran("run").length, 2, "another session's record holds nothing");

  // The chain read inspects LAST once; the check right before the launch inspects it again, and that one fails or says ended.
  const inspectFails = world();
  let inspects = 0;
  const route = inspectFails.route;
  inspectFails.route = (command, args) => (args[0] === "inspect" && args[1] === LAST && ++inspects > 1 ? { exitCode: 1 } : route(command, args));
  const failed = await none("inspect failure before launch", inspectFails);
  assert.ok(inspects > 1);
  assert.equal(failed.ran("detach").length, 0);

  // Ended after the survey read it alive: the first candidate is checked on the fresh read, so it ends between the survey and the check.
  const endsAfterSurvey = world();
  let seen = 0;
  const r2 = endsAfterSurvey.route;
  endsAfterSurvey.route = (command, args) => {
    if (args[0] === "inspect" && args[1] === LAST && ++seen > 1) endsAfterSurvey.sessions.find((x) => x.id === LAST)!.alive = false;
    return r2(command, args);
  };
  await none("main session ended before the first launch", endsAfterSurvey);

  // First candidate runs, then the main session ends: the second candidate is refused by the liveness check alone.
  const endsBetween = world();
  const r3 = endsBetween.route;
  endsBetween.route = (command, args) => {
    const out = r3(command, args);
    if (args[0] === "run") endsBetween.sessions.find((x) => x.id === LAST)!.alive = false;
    return out;
  };
  const between = setupControl(endsBetween);
  await tickOf(between);
  assert.deepEqual(runLabels(between), ["relay-task=T3"], "T3 ran; the main session ended; T5 did not");
});

test("C247 (R131): a pending record or marker that appears after the first launch stops the second", async () => {
  for (const [name, hold] of [
    ["marker", (s: S) => writeMarker(s.root, LAST, "after-task")],
    ["pending record", (s: S) => writeRecord(s.root, LAST, "question")],
  ] as const) {
    const w = world();
    let s!: S;
    const route = w.route;
    w.route = (command, args) => (args[0] === "run" ? (hold(s), route(command, args)) : route(command, args));
    s = setupControl(w);
    await tickOf(s);
    assert.deepEqual(runLabels(s), ["relay-task=T3"], name);
  }
});

test("C248 (R132·R133): candidates run in verdict order, each with its own relay-task and its ledger item written before the run", async () => {
  const w = world();
  let s!: S;
  const atRun: string[][] = [];
  const route = w.route;
  w.route = (command, args) => {
    if (args[0] === "run") atRun.push(existsSync(ledgerPath(s)) ? ledgerOf(s) : []);
    return route(command, args);
  };
  s = setupControl(w);
  await tickOf(s);
  assert.deepEqual(runLabels(s), ["relay-task=T3", "relay-task=T5"]);
  assert.deepEqual(atRun, [[`${EPIC} T3`], [`${EPIC} T3`, `${EPIC} T5`]], "the item is on disk when its run starts");
  assert.deepEqual(ledgerOf(s), [`${EPIC} T3`, `${EPIC} T5`], "both stay");
  await tickOf(s);
  assert.equal(s.ran("run").length, 2, "the next tick launches nothing again");
});

test("C248 (R132): model-invalid is retried once on the provider default; the item stays when the retry ran", async () => {
  const w = world();
  w.models = { claude: [], pi: [] };
  const s = setupControl(w);
  await tickOf(s);
  assert.deepEqual(runProviders(s), ["claude", "claude"], "T3 and T5 each run once on the provider default");
  assert.deepEqual(runLabels(s), ["relay-task=T3", "relay-task=T5"]);
  assert.deepEqual(ledgerOf(s), [`${EPIC} T3`, `${EPIC} T5`]);
});

test("C248 (R132): stubbed control — one retry only, other rejects not retried, a pair that never reached run leaves the ledger, run failures stay", async () => {
  const memory = () => {
    const items = new Set<string>();
    const ledger: AutoLedger = {
      read: async () => [...items].map((k) => ({ epic: k.split(" ")[0], task: k.split(" ")[1] })),
      add: async (e, t) => (items.add(`${e} ${t}`), true),
      remove: async (e, t) => (items.delete(`${e} ${t}`), true),
    };
    return { items, ledger };
  };
  const candidate = (task: string) => ({ task, expectedTask: `l${task}`, prompt: "p", lastAgentId: LAST, defaults: { provider: "claude", model: "m", mode: null, thinking: null } });
  const control = (results: (input: any) => unknown, calls: any[]) => ({
    autoTargets: async () => [{ repo: REPO, issue: ISSUE }],
    autoCandidates: async () => [candidate("T3"), candidate("T5")],
    autoOpen: async () => true,
    parallel: async (input: any) => (calls.push(input), results(input)),
  }) as unknown as Control;
  const run = async (results: (input: any) => unknown) => {
    const calls: any[] = [];
    const { items, ledger } = memory();
    await autoParallelTick({ readSettings: async () => ({}), control: control(results, calls), ledger });
    return { calls, items };
  };
  const rejected = (reason: string) => ({ status: "rejected", reason });

  const twice = await run(() => rejected("model-invalid"));
  assert.deepEqual(twice.calls.map((c) => [c.task, c.model]), [["T3", "m"], ["T3", null], ["T5", "m"], ["T5", null]]);
  assert.deepEqual([...twice.items], [], "no run step: both leave the ledger");
  for (const reason of ["busy", "not-candidate", "task-changed"]) {
    const once = await run(() => rejected(reason));
    assert.equal(once.calls.length, 2, `${reason}: each task sent once`);
    assert.deepEqual([...once.items], [], `${reason}: removed`);
  }
  const noRun = await run(() => ({ status: "failed", steps: [], warnings: [], detail: "x" }));
  assert.deepEqual([...noRun.items], [], "failed before run: removed");
  for (const ok of [false, true]) {
    const ran = await run(() => ({ status: "failed", steps: [{ step: "run", ok }], warnings: [], detail: "x" }));
    assert.deepEqual([...ran.items], [`${EPIC} T3`, `${EPIC} T5`], `a run step (ok ${ok}) keeps the item`);
  }
});

test("C248 (R132·R133): a failed or timed-out run keeps its item and is not launched again; a busy epic runs nothing and its item goes", async () => {
  for (const reply of [{ exitCode: 1 }, { fail: "timeout" }] as const) {
    const w = world();
    w.runReply = reply;
    const s = setupControl(w);
    await tickOf(s);
    assert.equal(s.ran("run").length, 2, JSON.stringify(reply));
    assert.deepEqual(ledgerOf(s), [`${EPIC} T3`, `${EPIC} T5`], "kept");
    await tickOf(s);
    assert.equal(s.ran("run").length, 2, `${JSON.stringify(reply)}: not launched again`);
  }
  const w = world();
  let release = () => {};
  w.runGate = new Promise<void>((r) => (release = r));
  const b = setupControl(w);
  const manual = b.control.parallel({
    repo: REPO, issue: ISSUE, task: "T3", expectedTask: "T3 판정 (선행: T1)", prompt: "p", provider: "claude", model: null, mode: null, thinking: null,
  });
  await flush();
  await tickOf(b);
  assert.ok(!existsSync(ledgerPath(b)) || ledgerOf(b).length === 0, "the busy tick left nothing in the ledger");
  release();
  assert.equal((await manual).status, "accepted");
  assert.deepEqual(runLabels(b), ["relay-task=T3"], "only the manual run");
  assert.ok(!existsSync(ledgerPath(b)) || ledgerOf(b).length === 0);
});

test("C334 (R165·R132): a pi main chain on a slashed model id opens its lanes on that id, with no retry on the default", async () => {
  const w = world();
  const last = w.sessions.find((s) => s.id === LAST)!;
  last.provider = "pi";
  last.model = "atlas-gateway/incoai/GLM-5.3-NVFP4";
  w.models = { claude: [], pi: [{ model: "GLM-5.3-NVFP4", id: last.model }] };
  const s = setupControl(w);
  await tickOf(s);
  assert.deepEqual(runProviders(s), [`pi/${last.model}`, `pi/${last.model}`]);
  assert.deepEqual(runLabels(s), ["relay-task=T3", "relay-task=T5"]);
});

test("C248 (R132): no defaults means no run", async () => {
  const noDefaults = world();
  noDefaults.sessions = noDefaults.sessions.filter((x) => x.epic !== EPIC);
  const s = setupControl(noDefaults);
  assert.deepEqual(await s.control.autoCandidates(REPO, ISSUE, []), []);
});

test("C253 (R133): an unusable ledger file means no run and its bytes stay; a failed write means no run", async () => {
  const items = (n: number) => Array.from({ length: n }, (_, i) => ({ epic: `o/r#${i + 1}`, task: "T1", at: new Date(NOW).toISOString() }));
  const at = new Date(NOW).toISOString();
  const bad: [string, (path: string) => void][] = [
    ["symlink", (p) => { writeFileSync(`${p}.target`, JSON.stringify({ version: 1, items: [] })); symlinkSync(`${p}.target`, p); }],
    ["directory", (p) => mkdirSync(p)],
    ["2001 items", (p) => writeFileSync(p, JSON.stringify({ version: 1, items: items(2001) }))],
    ["version 2", (p) => writeFileSync(p, JSON.stringify({ version: 2, items: [] }))],
    ["duplicate item", (p) => writeFileSync(p, JSON.stringify({ version: 1, items: [{ epic: EPIC, task: "T9", at }, { epic: EPIC, task: "T9", at }] }))],
    ["not JSON", (p) => writeFileSync(p, "{nope")],
  ];
  for (const [name, make] of bad) {
    const s = setupControl(world());
    mkdirSync(dirname(ledgerPath(s)), { recursive: true });
    make(ledgerPath(s));
    const before = lstatSync(ledgerPath(s)).isFile() ? readFileSync(ledgerPath(s)) : null;
    await tickOf(s);
    assert.equal(s.ran("run").length, 0, `${name}: no run`);
    if (before) assert.deepEqual(readFileSync(ledgerPath(s)), before, `${name}: bytes unchanged`);
    else assert.equal(lstatSync(ledgerPath(s)).isDirectory(), name === "directory", `${name}: still the same kind of entry`);
    if (name === "symlink") assert.equal(readFileSync(`${ledgerPath(s)}.target`, "utf8"), JSON.stringify({ version: 1, items: [] }), "the link's target is untouched");
  }
  // A good 2,000-item file is usable (the limit is inclusive).
  const full = setupControl(world());
  writeJson(ledgerPath(full), { version: 1, items: items(2000) });
  await tickOf(full);
  assert.equal(full.ran("run").length, 0, "2,000 items: no room to add — nothing runs");

  const failing = setupControl(world());
  const ledger = createAutoLedger({ ...failing.deps, files: { ...fileOps, rename: async () => { throw Object.assign(new Error("EIO"), { code: "EIO" }); } } });
  await tickOf(failing, {}, ledger);
  assert.equal(failing.ran("run").length, 0, "write failure: no run");
  const dir = dirname(ledgerPath(failing));
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith(".tmp")), [], "no temp file is left");
});

test("C253 (R133): the written file is a rename of a same-directory temp file, mode 0600, no temp left", async () => {
  const s = setupControl(world());
  const renames: string[][] = [];
  const ledger = createAutoLedger({ ...s.deps, files: { ...fileOps, rename: async (from, to) => (renames.push([from, to]), fileOps.rename(from, to)) } });
  await tickOf(s, {}, ledger);
  assert.equal(s.ran("run").length, 2);
  assert.ok(renames.length >= 2);
  for (const [from, to] of renames) {
    assert.equal(dirname(from), dirname(to));
    assert.equal(to, ledgerPath(s));
    assert.match(from, /\.auto-parallel\.json\.\d+\.[0-9a-f]+\.tmp$/);
  }
  assert.equal(statSync(ledgerPath(s)).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dirname(ledgerPath(s))).filter((f) => f.endsWith(".tmp")), []);
  const parsed = JSON.parse(readFileSync(ledgerPath(s), "utf8"));
  assert.equal(parsed.version, 1);
  assert.deepEqual(parsed.items.map((i: any) => [i.epic, i.task]), [[EPIC, "T3"], [EPIC, "T5"]]);
});

test("C254 (R129): a cleanup during the first send of a model-invalid task stops its retry and the next candidate", async () => {
  let stop = false;
  const calls: any[] = [];
  const items = new Set<string>();
  const ledger: AutoLedger = {
    read: async () => [],
    add: async (e, t) => (items.add(`${e} ${t}`), true),
    remove: async (e, t) => (items.delete(`${e} ${t}`), true),
  };
  const candidate = (task: string) => ({ task, expectedTask: `l${task}`, prompt: "p", lastAgentId: LAST, defaults: { provider: "claude", model: "m", mode: null, thinking: null } });
  const control = {
    autoTargets: async () => [{ repo: REPO, issue: ISSUE }],
    autoCandidates: async () => [candidate("T3"), candidate("T5")],
    autoOpen: async () => true,
    parallel: async (input: any) => (calls.push(input), (stop = true), { status: "rejected", reason: "model-invalid" }),
  } as unknown as Control;
  await autoParallelTick({ readSettings: async () => ({}), control, ledger }, () => stop);
  assert.deepEqual(calls.map((c) => [c.task, c.model]), [["T3", "m"]], "no retry and no T5 after the cleanup");
  assert.deepEqual([...items], [], "the item that never reached run leaves the ledger");
});

test("C254 (R129): a cleanup called while a tick runs stops it before the next check, ledger write and run — at each of three points", async () => {
  for (const point of ["verdict read", "launch check", "ledger write"] as const) {
    const w = world();
    let stop = () => {};
    let inspects = 0;
    let reached = false;
    const route = w.route;
    w.route = (command, args) => {
      if (point === "verdict read" && command === "gh" && ghRead(args)?.verb === "issues" && !reached) { reached = true; stop(); }
      if (args[0] === "inspect" && args[1] === LAST) {
        inspects++;
        if (point === "launch check" && inspects === 2) { reached = true; stop(); }
      }
      return route(command, args);
    };
    const s = setupControl(w);
    const files = { ...fileOps, rename: async (from: string, to: string) => { await fileOps.rename(from, to); if (point === "ledger write" && !reached) { reached = true; stop(); } } };
    let timer: (() => void) | null = null;
    stop = startAutoParallel({
      ...depsOf(s, {}, createAutoLedger({ ...s.deps, files })), setInterval: (fn) => ((timer = fn), { unref() {} } as any), clearInterval: () => {},
    });
    timer!();
    await new Promise((done) => setTimeout(done, 300));
    assert.ok(reached, `${point}: the tick reached the point`);
    assert.equal(s.ran("run").length, 0, `${point}: no run`);
    if (point === "verdict read") assert.equal(inspects, 1, "no launch check after the cleanup (only the survey inspected the session)");
    if (point !== "ledger write") assert.ok(!existsSync(ledgerPath(s)), `${point}: no ledger write`);
    else assert.deepEqual(existsSync(ledgerPath(s)) ? ledgerOf(s) : [], [], "the item written just before the cleanup is taken back");
  }
});
