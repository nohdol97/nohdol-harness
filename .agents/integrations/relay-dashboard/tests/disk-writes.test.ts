import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createAutoLedger } from "../server/auto-ledger";
import { autoParallelTick } from "../server/auto-parallel";
import { registerHandlers } from "../server/handlers";
import { approvalsRpc, archiveListRpc, archiveSetRpc, epicRpc, overviewRpc } from "../shared/contracts";
import { controlRpcs } from "../shared/control-contracts";
import { ControlWorld, ENVELOPE, ISSUE, LAST, NEXT, OWNER, REPO, TITLE, markerPath, setupControl, writeRecord } from "./control-world";
import { test } from "node:test";
import { PLUGIN_DIR, writeJson } from "./helpers";

// R5·R9·R67·R86 disk writes (C38·C153): the server writes only pause markers, the two cache files, the archive list and
// closes one ended-owner record; the auto-parallel tick adds only its ledger file (C256).

type Snapshot = Map<string, string>;

function snapshot(dir: string, skip = new Set<string>()): Snapshot {
  const out: Snapshot = new Map();
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (skip.has(e.name)) continue;
      if (e.isDirectory()) walk(p);
      else out.set(relative(dir, p), createHash("sha256").update(readFileSync(p)).digest("hex"));
    }
  };
  walk(dir);
  return out;
}

function diff(before: Snapshot, after: Snapshot): string[] {
  const changed: string[] = [];
  for (const [k, v] of before) if (after.get(k) !== v) changed.push(after.has(k) ? `changed ${k}` : `removed ${k}`);
  for (const k of after.keys()) if (!before.has(k)) changed.push(`added ${k}`);
  return changed.sort();
}

/** Root, plugin dir (without node_modules), TMPDIR and HOME, taken together. */
function watch(root: string, dirs: { tmp: string; home: string }) {
  const take = () => ({
    root: snapshot(root), plugin: snapshot(PLUGIN_DIR, new Set(["node_modules"])), tmp: snapshot(dirs.tmp), home: snapshot(dirs.home),
  });
  const before = take();
  return () => {
    const after = take();
    return {
      root: diff(before.root, after.root), plugin: diff(before.plugin, after.plugin),
      tmp: diff(before.tmp, after.tmp), home: diff(before.home, after.home),
    };
  };
}

/** Points TMPDIR and HOME at fresh directories (HOME with an empty ~/.paseo/config.json) for the body. */
function withTmpdir<T>(body: (dirs: { tmp: string; home: string }) => Promise<T>): Promise<T> {
  const original = { TMPDIR: process.env.TMPDIR, HOME: process.env.HOME };
  const dirs = { tmp: mkdtempSync(join(tmpdir(), "relay-tmpdir-")), home: mkdtempSync(join(tmpdir(), "relay-home-")) };
  writeJson(join(dirs.home, ".paseo/config.json"), { version: 1, pluginsEnabled: true });
  process.env.TMPDIR = dirs.tmp;
  process.env.HOME = dirs.home;
  return body(dirs).finally(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

const PAUSE = /^_workspace\/relay\/pause\/[0-9a-f-]{36}\.json$/;
const CACHE = /^_workspace\/relay\/cache\/(ended-inspects|overview)\.json$/;
const ARCHIVE = "_workspace/relay/archive.json";

test("C38·C153 all RPCs change only pause markers, the two cache files, the archive list and one closed record", async () => {
  const world = new ControlWorld();
  const ENDED = "aaaaaaaa-0000-4000-8000-0000000000ee";
  world.sessions.push({ id: ENDED, alive: false, created: Date.parse("2026-11-29T04:00:00Z") });
  const s = setupControl(world);
  const handled = new Map<string, (input: unknown, ctx: unknown) => unknown>();
  registerHandlers({ handle: ((contract: { name: string }, handler: any) => handled.set(contract.name, handler)) as any }, { service: s.service, control: s.control, archive: s.archive });
  assert.deepEqual([...handled.keys()].sort(), [overviewRpc.name, epicRpc.name, approvalsRpc.name, archiveListRpc.name, archiveSetRpc.name, ...controlRpcs.map((c) => c.name)].sort());
  assert.equal(handled.size, 23);

  const confirm = writeRecord(s.root, OWNER, "confirm");
  const question = writeRecord(s.root, OWNER, "question", {}, "ba9876543210");
  const orphan = writeRecord(s.root, ENDED, "confirm", {}, "00000000000e");
  const rec = (r: typeof confirm, agentId = OWNER) => ({ agentId, recordId: r.rid, fingerprint: r.fingerprint });
  const inputs: Record<string, unknown> = {
    "relay.overview": {},
    "relay.epic": { repo: REPO, issue: ISSUE },
    "relay.approvals": {},
    "relay.resume-preview": { repo: REPO, issue: ISSUE },
    "relay.resume": {
      repo: REPO, issue: ISSUE, lastAgentId: LAST, expectedNext: NEXT, prompt: `이어서 하자 — #${ISSUE} ${TITLE}. 첫 행동: ${NEXT}\n${ENVELOPE}`,
      provider: "claude", model: "claude-opus-5-5", mode: null, thinking: null,
    },
    "relay.message": { agentId: OWNER, behavior: "steer", text: "확인" },
    "relay.approve": { ...rec(confirm), confirmWord: "cluster-a", impactChecked: true },
    "relay.reject": { ...rec(confirm), reason: null },
    "relay.answer": { ...rec(question), optionId: "yes" },
    "relay.recheck": { agentId: OWNER, recordId: confirm.rid },
    "relay.pause-after-task": { agentId: OWNER },
    "relay.cancel-pause": { agentId: OWNER },
    "relay.stop-now": { agentId: OWNER },
    "relay.close-record": { agentId: ENDED, recordId: orphan.rid },
    "relay.parallel-preview": { repo: REPO, issue: ISSUE, task: "T4" },
    "relay.parallel": {
      repo: REPO, issue: ISSUE, task: "T4", expectedTask: "T4 화면", prompt: "병렬로 진행하자", provider: "claude", model: null, mode: null, thinking: null,
    },
    "relay.register-preview": { repo: REPO, issue: ISSUE },
    "relay.register": { repo: REPO, issue: ISSUE, expectedFingerprint: "0123456789abcdef", prompt: "이어서 하자", provider: "claude", model: null },
    "relay.provider-models": { provider: "claude" },
    "relay.providers": {},
    "relay.issue-create": { repo: REPO, text: "새 이슈 내용", provider: "claude", model: null },
    "relay.archive-list": {},
    "relay.archive-set": { repo: REPO, issue: ISSUE, archived: true },
  };
  assert.deepEqual(Object.keys(inputs).sort(), [...handled.keys()].sort());

  await withTmpdir(async (dirs) => {
    const changes = watch(s.root, dirs);
    for (const [name, input] of Object.entries(inputs)) await handled.get(name)!(input, {});
    const { root, plugin, tmp: tmpChanges, home } = changes();
    assert.deepEqual(plugin, []);
    assert.deepEqual(tmpChanges, []);
    assert.deepEqual(home, []);
    const removed = root.filter((c) => c.startsWith("removed _workspace/relay/pending/"));
    assert.deepEqual(removed, [`removed _workspace/relay/pending/${ENDED}/${orphan.rid}.json`]);
    const rest = root.filter((c) => !removed.includes(c));
    const cache = rest.filter((c) => CACHE.test(c.split(" ")[1]));
    // R67: the cache is exactly these two files — no temp file survives (R71), and the epic detail is not written.
    assert.deepEqual(cache, ["added _workspace/relay/cache/ended-inspects.json", "added _workspace/relay/cache/overview.json"]);
    // C153 (R5·R86): the archive list is the one file the archive RPCs add.
    const archive = rest.filter((c) => c.split(" ")[1] === ARCHIVE);
    assert.deepEqual(archive, [`added ${ARCHIVE}`]);
    const pause = rest.filter((c) => !cache.includes(c) && !archive.includes(c));
    for (const c of pause) assert.match(c.split(" ")[1], PAUSE, c);
    assert.ok(pause.some((c) => c === `added _workspace/relay/pause/${OWNER}.json`), JSON.stringify(root));
  });
});

const refusals: [string, (s: ReturnType<typeof setupControl>) => Record<string, unknown>][] = [
  ["owner alive", (s) => ({ agentId: OWNER, recordId: writeRecord(s.root, OWNER, "confirm").rid })],
  ["owner unknown", (s) => {
    s.world.failing.add("paseo");
    return { agentId: OWNER, recordId: writeRecord(s.root, OWNER, "confirm").rid };
  }],
  ["../ in the agent id", (s) => ({ agentId: "../x", recordId: writeRecord(s.root, OWNER, "confirm").rid })],
  ["../ in the record id", (s) => {
    // An ended owner, so only the record id can refuse; the file the id points at exists.
    const ended = "aaaaaaaa-0000-4000-8000-0000000000ee";
    s.world.sessions.push({ id: ended, alive: false, created: Date.parse("2026-11-29T04:00:00Z") });
    writeRecord(s.root, ended, "confirm");
    writeJson(join(s.root, "_workspace/relay/AGENTS.json"), { keep: true });
    return { agentId: ended, recordId: "../../AGENTS" };
  }],
];

for (const [name, input] of refusals) {
  test(`C38 close-record refused: ${name}`, async () => {
    const s = setupControl();
    const value = input(s);
    await withTmpdir(async (dirs) => {
      const changes = watch(s.root, dirs);
      const out = await s.control.closeRecord(value);
      assert.equal(out.status, "rejected", JSON.stringify(out));
      assert.deepEqual(changes(), { root: [], plugin: [], tmp: [], home: [] });
    });
  });
}

// Security review T7 F1: a symlink planted at pause/<agentId>.json must not redirect the marker write outside the root.
for (const dangling of [false, true]) {
  test(`C38 marker writes never follow a planted symlink (${dangling ? "dangling" : "existing"} target)`, async () => {
    const s = setupControl();
    const outside = mkdtempSync(join(tmpdir(), "relay-outside-"));
    const victim = join(outside, "victim.txt");
    if (!dangling) writeFileSync(victim, "IMPORTANT USER DATA\n");
    const link = markerPath(s.root, OWNER);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(victim, link);
    const outsideState = () => (existsSync(victim) ? readFileSync(victim, "utf8") : null);
    const before = outsideState();

    const stop = await s.control.stopNow({ agentId: OWNER });
    assert.equal(stop.status, "accepted", JSON.stringify(stop));
    assert.ok(stop.status === "accepted" && stop.steps.some((x) => x.step === "marker" && !x.ok), JSON.stringify(stop));
    assert.ok(stop.status === "accepted" && stop.warnings.includes("후속 세션 차단이 보장되지 않음"));
    assert.equal(s.ran("stop").length, 1);
    assert.equal(s.ran("send").length, 1);
    assert.equal(outsideState(), before, "stop-now changed the file outside the root");

    const pause = await s.control.pauseAfterTask({ agentId: OWNER });
    assert.notEqual(pause.status, "accepted", JSON.stringify(pause));
    assert.equal(outsideState(), before, "pause-after-task changed the file outside the root");
    assert.deepEqual(readdirSync(outside), dangling ? [] : ["victim.txt"]);
  });
}

test("C256 (R5·R133): one auto-parallel tick with one candidate changes only _workspace/relay/auto-parallel.json (no temp file left)", async () => {
  const world = new ControlWorld();
  world.body = "## 태스크\n- [x] T0 골격\n- [x] T1 스펙\n- [ ] T2 사전 로딩 (선행: T1)\n- [ ] T3 판정 (선행: T1)\n";
  world.next = "T2 사전 로딩";
  world.sessions.find((x) => x.id === LAST)!.alive = true;
  const s = setupControl(world);
  await withTmpdir(async (dirs) => {
    const changes = watch(s.root, dirs);
    await autoParallelTick({ readSettings: s.deps.readSettings, control: s.control, ledger: createAutoLedger(s.deps) });
    assert.equal(s.ran("run").length, 1, "one candidate launched");
    const out = changes();
    assert.deepEqual(out.root, ["added _workspace/relay/auto-parallel.json"]);
    assert.deepEqual([out.plugin, out.tmp, out.home], [[], [], []]);
  });
});
