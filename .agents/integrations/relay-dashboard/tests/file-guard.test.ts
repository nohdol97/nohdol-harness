import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import fsp, { rename as fsRename, unlink as fsUnlink } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { mock, test } from "node:test";
import { createArchive } from "../server/archive";
import { writeAtomic } from "../server/atomic";
import { createControl } from "../server/control";
import { createExecutor } from "../server/executor";
import { createService } from "../server/service";
import { fileOps, type FileOps } from "../server/file-guard";
import { readPause, readPending } from "../server/sources";
import { ControlWorld, ISSUE, LAST, NOW, OWNER, PREV, REPO, markerPath, writeMarker, writeRecord } from "./control-world";
import { ServiceWorld, epicIssue } from "./service-world";
import { fakeRunner, fakeWindows, harnessRoot, onWindows, until, viaRegistry, withPlatform } from "./helpers";

// #48 R119 file guard (C209): the open flags and rename/unlink are injected (`FileOps`, 「#48 Windows 지원 접점」).
// Without O_NOFOLLOW·O_NONBLOCK (or on win32) an lstat check must refuse a symlink or a non-regular file exactly as the
// flags do today; on win32 rename and unlink retry EPERM·EBUSY·EACCES up to 3 more times; macOS never retries.

interface Log { flagReads: number; renames: number; unlinks: number }

/** FileOps without O_NOFOLLOW·O_NONBLOCK; rename/unlink throw the given codes first, then do the real thing. */
function injected(fail: { rename?: string[]; unlink?: string[] } = {}): { files: FileOps; log: Log } {
  const log: Log = { flagReads: 0, renames: 0, unlinks: 0 };
  const renameFails = [...(fail.rename ?? [])];
  const unlinkFails = [...(fail.unlink ?? [])];
  const files: FileOps = {
    get flags() {
      log.flagReads++;
      return {};
    },
    async rename(from, to) {
      log.renames++;
      const code = renameFails.shift();
      if (code) throw Object.assign(new Error(`${code}: rename`), { code });
      await fsRename(from, to);
    },
    async unlink(path) {
      log.unlinks++;
      const code = unlinkFails.shift();
      if (code) throw Object.assign(new Error(`${code}: unlink`), { code });
      await fsUnlink(path);
    },
  };
  return { files, log };
}

/** `p`'s value, or an assertion failure after 2 s — an open without O_NONBLOCK on a FIFO would block. */
async function promptly<T>(p: Promise<T>, what: string): Promise<T> {
  let done: { value: T } | { error: unknown } | null = null;
  p.then((value) => (done = { value }), (error) => (done = { error }));
  await until(() => done !== null, what);
  const d = done as unknown as { value: T } | { error: unknown };
  if ("error" in d) throw d.error;
  return d.value;
}

const toolOf = (command: string) => {
  const name = basename(command).replace(/\.(exe|cmd)$/i, "");
  return name === "gh" ? "gh" : /^py(thon3?)?$/.test(name) ? "python3" : "paseo";
};

function control(root: string, files: FileOps, world = new ControlWorld()) {
  const win = fakeWindows((command, args) => world.route(toolOf(command), args));
  const settings = viaRegistry({ harnessRoot: root, repositories: [REPO], paseoCli: "paseo" });
  return createControl({ exec: createExecutor(fakeRunner(world.route).run, win.windows), readSettings: async () => settings, now: () => world.clock, files });
}

const UNREADABLE_MARKER = { ok: false, source: "harness", checkedAt: NOW, reason: "확인 안 됨", detail: "멈춤 표지 읽기 실패" };
const ARCHIVE_REFUSED = { ok: false, reason: "보관 목록 형식 밖" };

/** A root whose pending record, pause marker and archive list are symlinks to valid files elsewhere, plus FIFO twins. */
function planted() {
  const root = harnessRoot();
  const elsewhere = harnessRoot();
  const linked = writeRecord(elsewhere, OWNER, "question");
  writeMarker(elsewhere, OWNER, "stop");
  const pendingDir = join(root, "_workspace/relay/pending", OWNER);
  mkdirSync(pendingDir, { recursive: true });
  symlinkSync(linked.path, join(pendingDir, basename(linked.path)));
  execFileSync("mkfifo", [join(pendingDir, "0123456789ac.json")]);
  mkdirSync(dirname(markerPath(root, OWNER)), { recursive: true });
  symlinkSync(markerPath(elsewhere, OWNER), markerPath(root, OWNER));
  execFileSync("mkfifo", [markerPath(root, LAST)]);
  const archiveReal = join(elsewhere, "_workspace/relay/archive.json");
  writeFileSync(archiveReal, JSON.stringify({ version: 1, items: [] }));
  symlinkSync(archiveReal, join(root, "_workspace/relay/archive.json"));
  return root;
}

/** Planted outside onWindows: its PATH holds only the fake win32 tools, so mkfifo would not be found there. */
async function refusesPlantedReads(root: string, files: FileOps) {
  const pending = await promptly(readPending(root, NOW, files), "readPending");
  assert.deepEqual(pending.ok && pending.value, { records: [], malformed: 2 }, "the symlinked and the FIFO record are malformed");
  for (const agentId of [OWNER, LAST]) {
    assert.deepEqual(await promptly(readPause(root, agentId, NOW, files), "readPause"), UNREADABLE_MARKER, agentId);
  }
  const archive = createArchive({ readSettings: async () => ({ harnessRoot: root, paseoCli: "paseo" }), now: () => NOW, files });
  const list = await promptly(archive.list(), "archive list");
  assert.ok(list.state === "unknown" && list.detail === "보관 목록 형식 밖", JSON.stringify(list));
  assert.deepEqual(await promptly(archive.set({ repo: REPO, issue: 1, archived: true }), "archive set"), ARCHIVE_REFUSED);
}

test("C209 (R119): with injected open flags lacking O_NOFOLLOW·O_NONBLOCK, symlinked or FIFO pending records, pause markers and the archive list are refused as today — on win32 and on macOS, where the injected flags are what decides", async () => {
  const winRoot = planted();
  await onWindows(async () => {
    const { files } = injected();
    await refusesPlantedReads(winRoot, files);
  });
  const macRoot = planted();
  await withPlatform("darwin", async () => {
    const { files, log } = injected();
    await refusesPlantedReads(macRoot, files);
    assert.ok(log.flagReads > 0, "the reads consult the injected flag set, not fs.constants");
  });
});

test("C209 (R119): with injected open flags lacking O_NOFOLLOW, the pause-marker write never follows a planted symlink — on win32 and on macOS", async () => {
  for (const platform of ["win32", "darwin"]) {
    await onWindows(() => withPlatform(platform, async () => {
      const { files, log } = injected();
      const root = harnessRoot();
      const victim = join(mkdtempSync(join(tmpdir(), "relay-guard-outside-")), "victim.txt");
      writeFileSync(victim, "IMPORTANT USER DATA\n");
      mkdirSync(dirname(markerPath(root, OWNER)), { recursive: true });
      symlinkSync(victim, markerPath(root, OWNER));
      const out = await promptly(control(root, files).stopNow({ agentId: OWNER }), "stop-now");
      assert.equal(out.status, "accepted", `${platform}: ${JSON.stringify(out)}`);
      assert.ok(out.status === "accepted" && out.steps.some((x) => x.step === "marker" && !x.ok), JSON.stringify(out));
      assert.ok(out.status === "accepted" && out.warnings.includes("후속 세션 차단이 보장되지 않음"));
      assert.equal(readFileSync(victim, "utf8"), "IMPORTANT USER DATA\n", platform);
      if (platform === "darwin") assert.ok(log.flagReads > 0, "the write consults the injected flag set");
    }));
  }
});

test("C209 (R119): on win32 writeAtomic's rename retries — EPERM twice then success writes the file; EBUSY then EACCES then success too; four failures are today's false with no temp file left", () =>
  onWindows(async () => {
    for (const fails of [["EPERM", "EPERM"], ["EBUSY", "EACCES"]]) {
      const dir = mkdtempSync(join(tmpdir(), "relay-guard-atomic-"));
      const { files, log } = injected({ rename: fails });
      assert.equal(await writeAtomic(dir, "a.json", "{}\n", files), true, fails.join(","));
      assert.equal(log.renames, 3, fails.join(","));
      assert.equal(readFileSync(join(dir, "a.json"), "utf8"), "{}\n");
    }
    const dir = mkdtempSync(join(tmpdir(), "relay-guard-atomic-"));
    const { files, log } = injected({ rename: ["EPERM", "EPERM", "EPERM", "EPERM"] });
    assert.equal(await writeAtomic(dir, "a.json", "{}\n", files), false);
    assert.equal(log.renames, 4, "the first try and 3 more");
    assert.deepEqual(readdirSync(dir), [], "no temp file, no target");
  }));

test("C209 (R119): on win32 the rename retries wait between tries — four EPERM·EBUSY failures take at least 250 ms (3 waits of 100 ms)", () =>
  onWindows(async () => {
    const dir = mkdtempSync(join(tmpdir(), "relay-guard-atomic-"));
    const { files, log } = injected({ rename: ["EPERM", "EBUSY", "EPERM", "EBUSY"] });
    const start = Date.now();
    assert.equal(await writeAtomic(dir, "a.json", "{}\n", files), false);
    const elapsed = Date.now() - start;
    assert.equal(log.renames, 4);
    assert.ok(elapsed >= 250, `retries waited ${elapsed} ms`);
  }));

test("C209 (R119): on win32 only EPERM·EBUSY·EACCES are retried — one EXDEV or one ENOENT from rename is tried once and writeAtomic is false", () =>
  onWindows(async () => {
    for (const code of ["EXDEV", "ENOENT"]) {
      const dir = mkdtempSync(join(tmpdir(), "relay-guard-atomic-"));
      const { files, log } = injected({ rename: [code] });
      assert.equal(await writeAtomic(dir, "a.json", "{}\n", files), false, code);
      assert.equal(log.renames, 1, `${code} is tried once`);
    }
  }));

test("C209 (R119): on win32 the unlink of cancel-pause and close-record retries — EPERM twice then success removes the file; four failures are today's failure and the file stays", () =>
  onWindows(async () => {
    for (const [fails, removed] of [[["EPERM", "EPERM"], true], [["EPERM", "EPERM", "EPERM", "EPERM"], false]] as const) {
      const root = harnessRoot();
      writeMarker(root, OWNER, "after-task");
      const paused = injected({ unlink: [...fails] });
      const cancel = await control(root, paused.files).cancelPause({ agentId: OWNER });
      assert.equal(paused.log.unlinks, fails.length === 2 ? 3 : 4, `cancel-pause unlinks (${fails.length} failures)`);
      assert.equal(existsSync(markerPath(root, OWNER)), !removed);
      if (removed) assert.equal(cancel.status, "accepted", JSON.stringify(cancel));
      else assert.ok(cancel.status === "failed" && cancel.detail === "멈춤 표지 지우기 실패 — 다시 읽기", JSON.stringify(cancel));

      const { rid, path } = writeRecord(root, LAST, "question");
      const closing = injected({ unlink: [...fails] });
      const close = await control(root, closing.files).closeRecord({ agentId: LAST, recordId: rid });
      assert.equal(closing.log.unlinks, fails.length === 2 ? 3 : 4, `close-record unlinks (${fails.length} failures)`);
      assert.equal(existsSync(path), !removed);
      if (removed) assert.equal(close.status, "accepted", JSON.stringify(close));
      else assert.ok(close.status === "failed" && close.detail === "기록 지우기 실패 — 다시 읽기", JSON.stringify(close));
    }
  }));

test("C209 (R119): macOS never retries — one EPERM from rename makes writeAtomic false, one from unlink fails cancel-pause, each tried once", () =>
  withPlatform("darwin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "relay-guard-atomic-"));
    const renaming = injected({ rename: ["EPERM"] });
    assert.equal(await writeAtomic(dir, "a.json", "{}\n", renaming.files), false);
    assert.equal(renaming.log.renames, 1);
    const root = harnessRoot();
    writeMarker(root, OWNER, "after-task");
    const unlinking = injected({ unlink: ["EPERM"] });
    const cancel = await control(root, unlinking.files).cancelPause({ agentId: OWNER });
    assert.equal(cancel.status, "failed", JSON.stringify(cancel));
    assert.equal(unlinking.log.unlinks, 1);
    assert.equal(existsSync(markerPath(root, OWNER)), true);
  }));

/**
 * `body`'s value and the flags of every `fs/promises` open of a path under `root` while it runs: the spy replaces the
 * module's `open` and `syncBuiltinESMExports` makes the server modules' named imports see it (review focus F6 — a
 * fallback to `fs.constants` is otherwise invisible on macOS, where the real flags refuse a link the same way).
 */
async function openFlags<T>(root: string, body: () => Promise<T>): Promise<{ value: T; flags: number[] }> {
  const flags: number[] = [];
  const real = fsp.open;
  const spy = mock.method(fsp, "open", (path: Parameters<typeof real>[0], f?: Parameters<typeof real>[1], mode?: Parameters<typeof real>[2]) => {
    if (String(path).startsWith(root)) flags.push(typeof f === "number" ? f : -1);
    return real(path, f, mode);
  });
  syncBuiltinESMExports();
  try {
    return { value: await body(), flags };
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
}

test("C209 (R119): with injected open flags lacking O_NOFOLLOW·O_NONBLOCK, regular records, markers and the archive list are still read and written, and no open carries fs.constants' O_NOFOLLOW·O_NONBLOCK — on win32 and on macOS", async () => {
  for (const platform of ["win32", "darwin"]) {
    await onWindows(() => withPlatform(platform, async () => {
      const { files, log } = injected();
      const root = harnessRoot();
      writeRecord(root, OWNER, "question");
      writeMarker(root, OWNER, "after-task");
      const closing = writeRecord(root, LAST, "question");
      writeFileSync(join(root, "_workspace/relay/archive.json"), JSON.stringify({ version: 1, items: [] }));
      const archive = createArchive({ readSettings: async () => ({ harnessRoot: root, paseoCli: "paseo" }), now: () => NOW, files });
      const { flags } = await openFlags(root, async () => {
        const pending = await readPending(root, NOW, files);
        assert.ok(pending.ok && pending.value.records.length === 2 && pending.value.malformed === 0, `${platform}: ${JSON.stringify(pending)}`);
        const pause = await readPause(root, OWNER, NOW, files);
        assert.ok(pause.ok && pause.value?.reason === "after-task", `${platform}: ${JSON.stringify(pause)}`);
        const list = await archive.list();
        assert.equal(list.state, "fresh", `${platform}: ${JSON.stringify(list)}`);
        assert.equal((await archive.set({ repo: REPO, issue: 1, archived: true })).ok, true, platform);
        assert.equal(log.renames, 1, `${platform}: the archive write renames through the injected FileOps`);
        const controls = control(root, files);
        const out = await controls.stopNow({ agentId: LAST });
        assert.ok(out.status === "accepted" && out.steps.some((x) => x.step === "marker" && x.ok), `${platform}: ${JSON.stringify(out)}`);
        assert.equal((await controls.pauseAfterTask({ agentId: PREV })).status, "accepted", `${platform}: pause-after-task reads the absent marker, then writes it`);
        assert.equal((await controls.cancelPause({ agentId: OWNER })).status, "accepted", `${platform}: cancel-pause reads the marker`);
        assert.equal((await controls.closeRecord({ agentId: LAST, recordId: closing.rid })).status, "accepted", `${platform}: close-record re-reads the record`);
        assert.equal(log.unlinks, 2, `${platform}: both removals unlink through the injected FileOps`);
      });
      assert.equal(JSON.parse(readFileSync(markerPath(root, LAST), "utf8")).reason, "stop", platform);
      assert.ok(flags.length >= 8, `${platform}: the reads and the two marker writes open through fs/promises (${flags.length})`);
      const constantBits = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
      assert.deepEqual(flags.filter((f) => f < 0 || (f & constantBits) !== 0), [], `${platform}: opens use the injected flags, not fs.constants`);
    }));
  }
});

test("C209 (R119): createService's pending-record and pause-marker reads and createControl's resume gate use the injected FileOps", () =>
  withPlatform("darwin", async () => {
    const { files } = injected();
    const root = harnessRoot();
    const world = new ServiceWorld();
    world.issues = [epicIssue(1, "- [ ] T1 하나\n")];
    world.sessions = [{ id: OWNER, epic: `${REPO}#1`, alive: true, created: NOW - 60_000 }];
    writeRecord(root, OWNER, "question");
    writeMarker(root, OWNER, "after-task");
    const service = createService({
      exec: createExecutor(fakeRunner(world.route).run),
      readSettings: async () => viaRegistry({ harnessRoot: root, repositories: [REPO], paseoCli: "paseo" }),
      now: () => NOW,
      files,
    });
    const alive = new ControlWorld();
    alive.sessions.find((x) => x.id === LAST)!.alive = true;
    writeMarker(root, LAST, "after-task");
    const { value, flags } = await openFlags(root, async () => ({
      epic: await service.epic({ repo: REPO, issue: 1 }),
      approvals: await service.approvals(),
      resume: await control(root, files, alive).resumePreview({ repo: REPO, issue: ISSUE }),
    }));
    assert.equal(value.resume.blocked, "before-log", "the resume gate read the unhonored marker");
    assert.ok(value.epic.pause.state === "fresh" && value.epic.pause.value?.reason === "after-task", JSON.stringify(value.epic.pause));
    assert.ok(value.approvals.inbox.state === "fresh" && value.approvals.inbox.value.question.length === 1 && value.approvals.inbox.value.malformed === 0, JSON.stringify(value.approvals.inbox));
    assert.ok(flags.length >= 3, `markers and record opened (${flags.length})`);
    const constantBits = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    assert.deepEqual(flags.filter((f) => f < 0 || (f & constantBits) !== 0), [], "the service's reads use the injected flags");
  }));

test("C209 (R119): on macOS one missing flag is enough for the lstat check — injected O_NONBLOCK only, and O_NOFOLLOW only, each refuse a symlinked pause marker", () =>
  withPlatform("darwin", async () => {
    const root = harnessRoot();
    const elsewhere = harnessRoot();
    writeMarker(elsewhere, OWNER, "stop");
    mkdirSync(dirname(markerPath(root, OWNER)), { recursive: true });
    symlinkSync(markerPath(elsewhere, OWNER), markerPath(root, OWNER));
    for (const flags of [{ O_NONBLOCK: constants.O_NONBLOCK }, { O_NOFOLLOW: constants.O_NOFOLLOW }]) {
      assert.deepEqual(await promptly(readPause(root, OWNER, NOW, { ...fileOps, flags }), "readPause"), UNREADABLE_MARKER, Object.keys(flags).join());
    }
  }));

test("C209 (R119): with the default fileOps a symlinked or FIFO record, marker and archive list are refused on macOS (today's guard, kept)", () =>
  withPlatform("darwin", () => refusesPlantedReads(planted(), fileOps)));
