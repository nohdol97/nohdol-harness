import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { rename as fsRename, unlink as fsUnlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { createArchive } from "../server/archive";
import { writeAtomic } from "../server/atomic";
import { createControl } from "../server/control";
import { createExecutor } from "../server/executor";
import { fileOps, type FileOps } from "../server/file-guard";
import { readPause, readPending } from "../server/sources";
import { ControlWorld, LAST, NOW, OWNER, REPO, markerPath, writeMarker, writeRecord } from "./control-world";
import { expectedFailure, fakeRunner, fakeWindows, harnessRoot, onWindows, until, viaRegistry, withPlatform } from "./helpers";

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

expectedFailure("C209 (R119): with injected open flags lacking O_NOFOLLOW·O_NONBLOCK, symlinked or FIFO pending records, pause markers and the archive list are refused as today — on win32 and on macOS, where the injected flags are what decides", async () => {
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

expectedFailure("C209 (R119): with injected open flags lacking O_NOFOLLOW, the pause-marker write never follows a planted symlink — on win32 and on macOS", async () => {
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

expectedFailure("C209 (R119): on win32 writeAtomic's rename retries — EPERM twice then success writes the file; EBUSY then EACCES then success too; four failures are today's false with no temp file left", () =>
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

expectedFailure("C209 (R119): on win32 the unlink of cancel-pause and close-record retries — EPERM twice then success removes the file; four failures are today's failure and the file stays", () =>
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

expectedFailure("C209 (R119): macOS never retries — one EPERM from rename makes writeAtomic false, one from unlink fails cancel-pause, each tried once", () =>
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

test("C209 (R119): with the default fileOps a symlinked or FIFO record, marker and archive list are refused on macOS (today's guard, kept)", () =>
  withPlatform("darwin", () => refusesPlantedReads(planted(), fileOps)));
