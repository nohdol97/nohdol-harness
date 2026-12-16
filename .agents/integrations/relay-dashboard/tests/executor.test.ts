import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mock, test } from "node:test";
import { windowsCommandLine, windowsCommandShell } from "@getpaseo/plugin/internal/windows-command";
import { validateConfig } from "../server/config";
import {
  controlArgv, createExecutor, MAX_OUTPUT_BYTES, readArgv, resolveCommand, TIMEOUT_MS, validPaseoCli, WIN_TIMEOUT_MS, type Command, type ExecOutcome, type ReadCommand, type WindowsProcess,
} from "../server/executor";
import { fakeRunner, fakeWindows, harnessRoot, onWindows, PLUGIN_DIR, until, withEnv, withPlatform, type WinReply } from "./helpers";

const ID = "29a613f7-4c19-4290-8416-8f4a3c2801b4";
const TOOLS = { paseoCli: "paseo", harnessRoot: "/h" };
const ALL: ReadCommand[] = [
  { kind: "gh-issues", repo: "o/r" },
  { kind: "gh-issue", repo: "o/r", issue: 43 },
  { kind: "gh-issue-comments", repo: "o/r", issue: 43, page: null },
  { kind: "gh-issue-comments", repo: "o/r", issue: 43, page: 3 },
  { kind: "gh-pulls", repo: "o/r" },
  { kind: "gh-repo", repo: "o/r" },
  { kind: "paseo-ls" },
  { kind: "paseo-inspect", agentId: ID },
  { kind: "paseo-provider-ls" },
  { kind: "context", agentId: ID },
];

test("R20·C326 (R161·D193): read argv are the fixed forms — gh reads are `gh api` REST GET paths, the two lists with their constant --jq projection", () => {
  assert.deepEqual(ALL.map((c) => readArgv(c, TOOLS)), [
    { command: "gh", args: ["api", "repos/o/r/issues?labels=epic&state=all&per_page=100&sort=updated&direction=desc", "--jq", "[.[] | {number, title, state, closed_at, updated_at, html_url, body, comments, user: (if .user then {login: .user.login} else null end)} + (if .pull_request then {pull_request: true} else {} end)]"] },
    { command: "gh", args: ["api", "repos/o/r/issues/43"] },
    { command: "gh", args: ["api", "repos/o/r/issues/43/comments?per_page=100"] },
    { command: "gh", args: ["api", "repos/o/r/issues/43/comments?per_page=100&page=3"] },
    { command: "gh", args: ["api", "repos/o/r/pulls?state=all&per_page=100&sort=created&direction=desc", "--jq", "[.[] | {number, title, state, merged_at, html_url, updated_at, body, user: (if .user then {login: .user.login} else null end)}]"] },
    { command: "gh", args: ["api", "repos/o/r"] },
    { command: "paseo", args: ["ls", "-a", "-g", "--json"] },
    { command: "paseo", args: ["inspect", ID, "--json"] },
    { command: "paseo", args: ["provider", "ls", "--json"] },
    { command: "python3", args: ["/h/.agents/hooks/session-handoff.py", "context", "--agent", ID, "--json"] },
  ]);
  assert.equal(readArgv({ kind: "paseo-ls" }, { ...TOOLS, paseoCli: "/opt/bin/paseo" }).command, "/opt/bin/paseo");
});

test("R20: ids, numbers, repositories and tool paths outside their pattern are refused without running", async () => {
  const { run, calls } = fakeRunner(() => "[]");
  const exec = createExecutor(run);
  const bad: [ReadCommand, typeof TOOLS][] = [
    [{ kind: "gh-issues", repo: "-R/x" }, TOOLS],
    [{ kind: "gh-issues", repo: "o/r;rm" }, TOOLS],
    [{ kind: "gh-issues", repo: "o/r/x" }, TOOLS],
    [{ kind: "gh-issues", repo: "o/r?state=open" }, TOOLS],
    [{ kind: "gh-issues", repo: "o/.." }, TOOLS],
    [{ kind: "gh-pulls", repo: "../r" }, TOOLS],
    [{ kind: "gh-repo", repo: "ghe.example.com/./r" }, TOOLS],
    [{ kind: "gh-repo", repo: "--json" }, TOOLS],
    [{ kind: "gh-issue", repo: "o/r", issue: 0 }, TOOLS],
    [{ kind: "gh-issue", repo: "o/r", issue: 1.5 }, TOOLS],
    [{ kind: "gh-issue", repo: "o/r", issue: -3 }, TOOLS],
    [{ kind: "gh-issue-comments", repo: "o/r", issue: 0, page: null }, TOOLS],
    [{ kind: "gh-issue-comments", repo: "o/r", issue: 5, page: 0 }, TOOLS],
    [{ kind: "gh-issue-comments", repo: "o/r", issue: 5, page: 1.5 }, TOOLS],
    [{ kind: "gh-issue-comments", repo: "o/r", issue: 5, page: -1 }, TOOLS],
    [{ kind: "paseo-inspect", agentId: "../x" }, TOOLS],
    [{ kind: "paseo-inspect", agentId: ID.toUpperCase() }, TOOLS],
    [{ kind: "context", agentId: `${ID} --json` }, TOOLS],
    [{ kind: "paseo-ls" }, { ...TOOLS, paseoCli: "/opt/bin/sh" }],
    [{ kind: "paseo-ls" }, { ...TOOLS, paseoCli: "bin/paseo" }],
    [{ kind: "context", agentId: ID }, { ...TOOLS, harnessRoot: "relative" }],
  ];
  for (const [cmd, tools] of bad) {
    const out = await exec(cmd, tools);
    assert.deepEqual(out, { ok: false, error: "rejected", exitCode: null, stdout: "" }, JSON.stringify(cmd));
  }
  assert.equal(calls.length, 0);
});

test("C33: every execCommand call states shell:false; env drops PASEO_AGENT_ID; 15 s and 2 MiB limits", async () => {
  process.env.PASEO_AGENT_ID = ID;
  try {
    const { run, calls } = fakeRunner(() => "[]");
    const exec = createExecutor(run);
    for (const platform of ["darwin", "linux"]) {
      await withPlatform(platform, async () => {
        for (const cmd of ALL) assert.equal((await exec(cmd, TOOLS)).ok, true);
      });
    }
    assert.equal(calls.length, ALL.length * 2);
    for (const call of calls) {
      assert.equal(call.options.shell, false);
      assert.equal(call.options.timeout, TIMEOUT_MS);
      assert.equal(call.options.maxBuffer, MAX_OUTPUT_BYTES);
      const env = call.options.env as NodeJS.ProcessEnv;
      assert.ok(env && typeof env === "object");
      assert.equal("PASEO_AGENT_ID" in env, false);
      assert.equal(env.PATH, process.env.PATH);
    }
    assert.equal(process.env.PASEO_AGENT_ID, ID, "the server's own environment is left alone");
  } finally {
    delete process.env.PASEO_AGENT_ID;
  }
  assert.equal(TIMEOUT_MS, 15_000);
  assert.equal(MAX_OUTPUT_BYTES, 2 * 1024 * 1024);
});

test("C145 (R75): an inherited GH_HOST is removed from every gh child environment; paseo and python3 children keep it", async () => {
  const before = process.env.GH_HOST;
  process.env.GH_HOST = "ghe.invalid";
  try {
    const { run, calls } = fakeRunner(() => "[]");
    const exec = createExecutor(run);
    for (const cmd of ALL) assert.equal((await exec(cmd, TOOLS)).ok, true);
    const gh = calls.filter((c) => c.command === "gh");
    const others = calls.filter((c) => c.command !== "gh");
    assert.equal(gh.length, 6);
    assert.equal(others.length, 4);
    for (const call of gh) assert.equal("GH_HOST" in (call.options.env as NodeJS.ProcessEnv), false, call.args.join(" "));
    for (const call of others) assert.equal((call.options.env as NodeJS.ProcessEnv).GH_HOST, "ghe.invalid", call.command);
    assert.equal(process.env.GH_HOST, "ghe.invalid", "the server's own environment is left alone");
  } finally {
    if (before === undefined) delete process.env.GH_HOST;
    else process.env.GH_HOST = before;
  }
});

test("R20: failures are classified, keeping exit code and stdout of a non-zero exit", async () => {
  const replies = {
    timeout: { fail: "timeout" as const },
    big: { fail: "maxbuffer" as const },
    missing: { fail: "enoent" as const },
    three: { exitCode: 3, stdout: "{\"x\":1}" },
  };
  let next: keyof typeof replies = "timeout";
  const exec = createExecutor(fakeRunner(() => replies[next]).run);
  const expected = {
    timeout: { ok: false, error: "timeout", exitCode: null, stdout: "" },
    big: { ok: false, error: "too-large", exitCode: null, stdout: "" },
    missing: { ok: false, error: "not-found", exitCode: null, stdout: "" },
    three: { ok: false, error: "failed", exitCode: 3, stdout: "{\"x\":1}" },
  };
  for (const key of Object.keys(replies) as (keyof typeof replies)[]) {
    next = key;
    assert.deepEqual(await exec({ kind: "paseo-ls" }, TOOLS), expected[key], key);
  }
  const huge = createExecutor(async () => ({ stdout: "x".repeat(MAX_OUTPUT_BYTES + 1), stderr: "" }));
  assert.deepEqual(await huge({ kind: "paseo-ls" }, TOOLS), expected.big);
});

// ---- #48 Windows support (spec R110~R118, C200~C208; 「#48 Windows 지원 접점」) ----
// win32 runs go through the injected fake `spawnProcess`·`terminateProcess` (fakeWindows), never a real process.
// Timeouts are driven with node:test's mocked setTimeout; `until` waits without timers.

const WKS = "wks_aaaaaaaaaaaaaaaa";
const LABEL = `relay-epic=${Buffer.from("o/r#43").toString("hex")}`;
const RUN = { kind: "paseo-run", provider: "claude", model: null, mode: null, thinking: null, cwd: "/h", handoffFrom: null, epic: "o/r#43" } as const;
const SEND = { kind: "paseo-send", agentId: ID, behavior: "steer", message: "확인" } as const;
const NOT_RUN = { ok: false, error: "not-found", exitCode: null, stdout: "" };
const TIMED_OUT = { ok: false, error: "timeout", exitCode: null, stdout: "" };
const REJECTED = { ok: false, error: "rejected", exitCode: null, stdout: "" };
const errorOf = (out: ExecOutcome) => (out.ok ? "ok" : out.error);

/** Runs `exec(cmd)` under mocked timers: waits for the launch, then checks nothing settles before `ms` and all settles at it. */
async function timedOut(exec: ReturnType<typeof createExecutor>, cmd: Command, tools: typeof TOOLS, launched: () => boolean, ms: number) {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let settled: ExecOutcome | undefined;
    const pending = exec(cmd, tools).then((o) => (settled = o));
    await until(launched, "the win32 launch");
    mock.timers.tick(ms - 1);
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    assert.equal(settled, undefined, `settled before ${ms} ms: ${JSON.stringify(settled)}`);
    mock.timers.tick(1);
    await until(() => settled !== undefined, `the result at ${ms} ms`);
    await pending;
    return settled!;
  } finally {
    mock.timers.reset();
  }
}

/** `p`'s value, or an assertion failure when it has not settled within 2 s (a child that never closes must not hang the file). */
async function within<T>(p: Promise<T>, what: string): Promise<T> {
  let done: { value: T } | { error: unknown } | null = null;
  p.then((value) => (done = { value }), (error) => (done = { error }));
  await until(() => done !== null, what);
  const d = done as unknown as { value: T } | { error: unknown };
  if ("error" in d) throw d.error;
  return d.value;
}

/** The exact cmd.exe line SDK `spawnProcess` builds for a command script (R114, D152). */
const cmdLine = (target: string, args: string[]) =>
  `${windowsCommandShell({ ...process.env })} /d /s /c ${windowsCommandLine(target, args, { commandScript: true })}`;

test("C200 (R110): on win32 every read reaches the win32 launcher and none answers unsupported-os", () => onWindows(async (bin) => {
  const run = fakeRunner(() => "[]");
  const win = fakeWindows(() => "[]");
  const exec = createExecutor(run.run, win.windows);
  for (const cmd of ALL) {
    const out = await exec(cmd, TOOLS);
    assert.notEqual(errorOf(out), "unsupported-os", cmd.kind);
    assert.deepEqual(out, { ok: true, stdout: "[]" }, cmd.kind);
  }
  assert.equal(win.calls.length, ALL.length);
  assert.equal(run.calls.length, 0, "win32 never uses the POSIX runner");
  for (const call of win.calls) {
    assert.equal(call.options.shell, false);
    assert.equal(call.options.stdio, "pipe");
    assert.equal(dirname(call.command), bin, call.command);
  }
}));

test("C200 (R110): unsupported-os and 「미지원 OS」 are gone from server, shared contracts, client and README", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(name)) files.push(path);
    }
  };
  for (const dir of ["server", "shared", "client"]) walk(join(PLUGIN_DIR, dir));
  files.push(join(PLUGIN_DIR, "index.server.ts"), join(PLUGIN_DIR, "index.client.tsx"), join(PLUGIN_DIR, "README.md"));
  const left = files.flatMap((path) =>
    readFileSync(path, "utf8").split("\n").flatMap((line, i) => (/unsupported-os|미지원 OS/.test(line) ? [`${path.slice(PLUGIN_DIR.length + 1)}:${i + 1}`] : [])));
  assert.deepEqual(left, []);
});

test("C201 (R111): resolveCommand finds paseo.cmd and gh.exe on a ;-separated PATH with PATHEXT, also under Path·PathExt keys, never in the current directory, and an absolute path only when the file exists", async () => {
  const bin = mkdtempSync(join(tmpdir(), "relay-win-bin-"));
  const other = mkdtempSync(join(tmpdir(), "relay-win-other-"));
  for (const name of ["paseo.cmd", "gh.exe"]) writeFileSync(join(bin, name), "");
  await withPlatform("win32", async () => {
    for (const env of [{ PATH: `${other};${bin}`, PATHEXT: ".exe;.cmd" }, { Path: `${other};${bin}`, PathExt: ".exe;.cmd" }]) {
      assert.equal(resolveCommand("paseo", env), join(bin, "paseo.cmd"), Object.keys(env).join(","));
      assert.equal(resolveCommand("gh", env), join(bin, "gh.exe"), Object.keys(env).join(","));
      assert.equal(resolveCommand("nope", env), null);
    }
    assert.equal(resolveCommand(join(bin, "gh.exe"), { PATH: other }), join(bin, "gh.exe"));
    assert.equal(resolveCommand("C:\\nope\\paseo.cmd", { PATH: bin }), null);
    // A stat that throws (an over-long name, an unreadable directory) is not found, never an exception out of the executor.
    assert.equal(resolveCommand(join(bin, `${"a".repeat(300)}.exe`), { PATH: other }), null, "ENAMETOOLONG");
    const locked = mkdtempSync(join(tmpdir(), "relay-win-locked-"));
    chmodSync(locked, 0);
    try {
      assert.equal(resolveCommand("gh", { PATH: `${locked};${bin}`, PATHEXT: ".exe" }), null, "EACCES on a PATH entry");
    } finally {
      chmodSync(locked, 0o700);
    }
    const cwd = process.cwd();
    const here = mkdtempSync(join(tmpdir(), "relay-win-cwd-"));
    writeFileSync(join(here, "gh.exe"), "");
    // A drive-letter path is relative on this machine, so a file literally named that sits in the fresh cwd (as in C216).
    const drive = "C:\\Users\\u\\bin\\paseo.cmd";
    writeFileSync(join(here, drive), "");
    process.chdir(here);
    try {
      assert.equal(resolveCommand("gh", { PATH: other, PATHEXT: ".exe" }), null, "the current directory is not searched");
      assert.equal(resolveCommand(drive, {}), drive, "an existing drive-letter absolute path resolves to itself");
    } finally {
      process.chdir(cwd);
    }
  });
});

test("C201 (R111): the win32 executor launches the full path; a missing name or a missing absolute path is not-found without any launch", async () => {
  for (const keys of [{ path: "PATH", pathext: "PATHEXT" }, { path: "Path", pathext: "PathExt" }]) {
    await onWindows(async (bin) => {
      const run = fakeRunner(() => "[]");
      const win = fakeWindows(() => "[]");
      const exec = createExecutor(run.run, win.windows);
      assert.deepEqual(await exec({ kind: "paseo-ls" }, TOOLS), { ok: true, stdout: "[]" }, keys.path);
      assert.deepEqual(await exec({ kind: "gh-repo", repo: "o/r" }, TOOLS), { ok: true, stdout: "[]" }, keys.path);
      assert.deepEqual(win.calls.map((c) => c.command), [join(bin, "paseo.cmd"), join(bin, "gh.exe")], keys.path);
      assert.equal(run.calls.length, 0);
    }, ["gh.exe", "paseo.cmd"], keys);
  }
  await onWindows(async (bin) => {
    const run = fakeRunner(() => "[]");
    const win = fakeWindows(() => "[]");
    const exec = createExecutor(run.run, win.windows);
    assert.deepEqual(await exec({ kind: "gh-repo", repo: "o/r" }, TOOLS), NOT_RUN, "gh is not on PATH");
    assert.deepEqual(await exec({ kind: "paseo-ls" }, { ...TOOLS, paseoCli: "C:\\nope\\paseo.cmd" }), NOT_RUN, "a missing absolute path");
    assert.deepEqual(await exec({ kind: "paseo-ls" }, { ...TOOLS, paseoCli: join(bin, "paseo.exe") }), NOT_RUN, "a missing paseo.exe");
    assert.equal(win.calls.length + run.calls.length, 0);
  }, ["paseo.cmd"]);
});

test("C201 (R111): a directory named paseo.cmd is not a command — resolveCommand gives null and the win32 executor is not-found without any launch", () =>
  onWindows(async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "relay-win-dir-")), "paseo.cmd");
    mkdirSync(dir);
    assert.equal(validPaseoCli(dir), true, "the name passes, so only the file check can refuse it");
    assert.equal(resolveCommand(dir, {}), null);
    const run = fakeRunner(() => "[]");
    const win = fakeWindows(() => "[]");
    assert.deepEqual(await createExecutor(run.run, win.windows)({ kind: "paseo-ls" }, { ...TOOLS, paseoCli: dir }), NOT_RUN);
    assert.equal(win.calls.length + run.calls.length, 0);
  }, ["gh.exe"]));

test("C201 (R111·R3): win32 validPaseoCli and the settings check take paseo.cmd·PASEO.CMD·paseo.exe absolute paths and bare paseo, and refuse other names and relative paths", () =>
  withPlatform("win32", async () => {
    for (const value of ["C:\\Users\\u\\.local\\bin\\paseo.cmd", "C:\\Users\\u\\.local\\bin\\PASEO.CMD", "C:\\Program Files\\Paseo\\paseo.exe", "C:\\tools\\paseo", "paseo"]) {
      assert.equal(validPaseoCli(value), true, value);
      assert.equal(validateConfig({ paseoCli: value }).paseoCli.ok, true, value);
    }
    for (const value of ["C:\\x\\evil.cmd", "C:\\x\\paseo.bat", "bin\\paseo.cmd", ".\\paseo.cmd", "paseo.cmd"]) {
      assert.equal(validPaseoCli(value), false, value);
      const check = validateConfig({ paseoCli: value }).paseoCli;
      assert.equal(check.ok, false, value);
      assert.match(check.ok ? "" : check.detail, /paseo·paseo\.cmd·paseo\.exe/, "the win32 guidance names the accepted file names");
    }
  }));

test("C201 (R111): macOS keeps its paseoCli check — paseo.cmd and Windows paths are refused", () =>
  withPlatform("darwin", async () => {
    for (const value of ["/opt/bin/paseo.cmd", "/opt/bin/PASEO.CMD", "C:\\Users\\u\\.local\\bin\\paseo.cmd", "paseo.cmd"]) {
      assert.equal(validPaseoCli(value), false, value);
      assert.equal(validateConfig({ paseoCli: value }).paseoCli.ok, false, value);
    }
    assert.equal(validPaseoCli("/opt/bin/paseo"), true);
  }));

/** One send per reply; `seen` is the --prompt-file's bytes and mode at the moment the launcher ran. */
async function sendThrough(launch: "runner" | "win32", reply: WinReply, message: string) {
  const seen: { file: string; text: string; mode: number; dirMode: number }[] = [];
  const look = (args: string[]) => {
    const i = args.indexOf("--prompt-file");
    const file = i >= 0 ? args[i + 1] : undefined;
    if (file && existsSync(file)) {
      seen.push({ file, text: readFileSync(file, "utf8"), mode: statSync(file).mode & 0o777, dirMode: statSync(dirname(file)).mode & 0o777 });
    }
  };
  const run = fakeRunner((_c, args) => (look(args), reply as Exclude<WinReply, { chunks: unknown }>));
  const win = fakeWindows((_c, args) => (look(args), reply));
  const exec = createExecutor(run.run, win.windows);
  const cmd = { ...SEND, message };
  const out = launch === "win32" && typeof reply === "object" && "fail" in reply
    ? await timedOut(exec, cmd, TOOLS, () => win.calls.length > 0, 30_000)
    : await exec(cmd, TOOLS);
  const calls = launch === "win32" ? win.calls : run.calls;
  return { out, calls, seen };
}

const MESSAGE = "첫 줄 — 승인\n둘째 줄: 계속 | 진행";
const SEND_REPLIES: [string, WinReply, string][] = [["success", "", "ok"], ["failure", { exitCode: 1 }, "failed"], ["timeout", { fail: "timeout" }, "timeout"]];

test("C202 (R112) macOS: send carries --prompt-file <file> before the id and no message argument; the file (0600, in a 0700 mkdtemp dir under the OS temp dir) holds the message bytes while the runner runs and is gone after success, failure and timeout", () =>
  withPlatform("darwin", async () => {
    for (const [name, reply, error] of SEND_REPLIES) {
      const { out, calls, seen } = await sendThrough("runner", reply, MESSAGE);
      assert.equal(errorOf(out), error, name);
      assert.equal(calls.length, 1, name);
      const args = calls[0].args;
      assert.deepEqual([...args.slice(0, 5), args[6]], ["send", "--no-wait", "--behavior", "steer", "--prompt-file", ID], name);
      assert.equal(args.length, 7, name);
      assert.equal(args.includes(MESSAGE), false, name);
      assert.equal(seen.length, 1, `${name}: the file existed when the runner ran`);
      assert.equal(seen[0].file, args[5]);
      assert.equal(seen[0].text, MESSAGE, name);
      assert.equal(seen[0].mode, 0o600, name);
      assert.equal(seen[0].dirMode, 0o700, name);
      assert.equal(dirname(dirname(seen[0].file)), tmpdir(), name);
      assert.equal(existsSync(seen[0].file), false, `${name}: file removed`);
      assert.equal(existsSync(dirname(seen[0].file)), false, `${name}: directory removed`);
    }
  }));

test("C202 (R112) win32: send carries --prompt-file <file> before the id and no message argument; the file holds the message bytes at launch and is gone after success, failure and timeout", () =>
  onWindows(async (bin) => {
    for (const [name, reply, error] of SEND_REPLIES) {
      const { out, calls, seen } = await sendThrough("win32", reply, MESSAGE);
      assert.equal(errorOf(out), error, name);
      assert.equal(calls.length, 1, name);
      assert.equal(calls[0].command, join(bin, "paseo.cmd"));
      const args = calls[0].args;
      assert.deepEqual([...args.slice(0, 5), args[6]], ["send", "--no-wait", "--behavior", "steer", "--prompt-file", ID], name);
      assert.equal(args.length, 7, name);
      assert.equal(seen.length, 1, `${name}: the file existed at launch`);
      assert.equal(seen[0].text, MESSAGE, name);
      assert.equal(existsSync(dirname(seen[0].file)), false, `${name}: directory removed`);
    }
  }));

test("C202 (R112): when no temp directory can be made (TMPDIR is a regular file) the send is failed without running", async () => {
  const blocker = join(mkdtempSync(join(tmpdir(), "relay-tmpdir-")), "not-a-dir");
  writeFileSync(blocker, "");
  for (const platform of ["darwin", "win32"]) {
    await onWindows(() => withPlatform(platform, () => withEnv({ TMPDIR: blocker, TMP: blocker, TEMP: blocker }, async () => {
      const run = fakeRunner(() => "");
      const win = fakeWindows(() => "");
      const out = await createExecutor(run.run, win.windows)(SEND, TOOLS);
      assert.equal(errorOf(out), "failed", platform);
      assert.equal(run.calls.length + win.calls.length, 0, platform);
    })));
  }
});

test("C202 (R112): when the message file cannot be written after its temp directory was made, the send is failed without running and the directory is removed", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "relay-tmpdir-"));
  for (const platform of ["darwin", "win32"]) {
    await onWindows(() => withPlatform(platform, () => withEnv({ TMPDIR: tmp, TMP: tmp, TEMP: tmp }, async () => {
      const run = fakeRunner(() => "");
      const win = fakeWindows(() => "");
      const umask = process.umask(0o200); // mkdtemp's 0700 becomes 0500: the directory is made, the file write is refused
      let out: ExecOutcome;
      try {
        out = await createExecutor(run.run, win.windows)(SEND, TOOLS);
      } finally {
        process.umask(umask);
      }
      assert.equal(errorOf(out), "failed", platform);
      assert.equal(run.calls.length + win.calls.length, 0, platform);
      assert.deepEqual(readdirSync(tmp), [], `${platform}: the temp directory is removed`);
    })));
  }
});

test("C202 (R112·C23): controlArgv keeps the positional send form — the file step is the executor's", () => {
  assert.deepEqual(controlArgv({ ...SEND, message: MESSAGE }, TOOLS), { command: "paseo", args: ["send", "--no-wait", "--behavior", "steer", ID, MESSAGE] });
});

const guide = (path: string) =>
  `Your task prompt is in the UTF-8 file ${path}. It was handed over by file because a Windows command line cannot carry it. Read the whole file before doing anything else and follow it as this message.`;
const RUN_HEAD = (root: string) => ["run", "--no-wait", "--json", "--provider", "claude", "--cwd", root, "--label", LABEL];
/** A quote-dense one-line prompt: each `"` is 5 characters on a command-script line (D152), so 1,300 of them pass 6,000. */
const DENSE = `a${'"'.repeat(1300)}`;

test("C203 (R113): on win32 a multi-line prompt, or a one-line prompt whose exact line passes 6,000, goes to <root>/_workspace/relay/handoff/relay-<12 hex>.md and the last argument is the one-line guide", () =>
  onWindows(async (bin) => {
    const root = harnessRoot();
    for (const prompt of ["이어서 하자 — #43\n첫 행동: T4", DENSE]) {
      if (!prompt.includes("\n")) assert.ok(cmdLine(join(bin, "paseo.cmd"), [...RUN_HEAD(root), prompt]).length > 6000, "the dense prompt passes 6,000");
      const win = fakeWindows(() => ({ agentId: ID, status: "running" }));
      const out = await createExecutor(fakeRunner(() => "").run, win.windows)({ ...RUN, cwd: root, prompt }, { ...TOOLS, harnessRoot: root });
      assert.equal(out.ok, true, JSON.stringify(out));
      assert.equal(win.calls.length, 1);
      const args = win.calls[0].args;
      assert.deepEqual(args.slice(0, -1), RUN_HEAD(root));
      const dir = join(root, "_workspace/relay/handoff");
      const names = readdirSync(dir).filter((n) => !n.startsWith("."));
      const mine = names.filter((n) => args.at(-1) === guide(join(dir, n)));
      assert.equal(mine.length, 1, `${args.at(-1)?.slice(0, 120)} vs ${names}`);
      assert.match(mine[0], /^relay-[0-9a-f]{12}\.md$/);
      assert.equal(readFileSync(join(dir, mine[0]), "utf8"), prompt);
    }
  }));

test("C203 (R113): on win32 a short one-line prompt stays the positional argument and no handoff file is written", () =>
  onWindows(async () => {
    const root = harnessRoot();
    const win = fakeWindows(() => ({ agentId: ID, status: "running" }));
    const prompt = "이어서 하자 — #43 첫 행동: T4";
    const out = await createExecutor(fakeRunner(() => "").run, win.windows)({ ...RUN, cwd: root, prompt }, { ...TOOLS, harnessRoot: root });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.deepEqual(win.calls.map((c) => c.args), [[...RUN_HEAD(root), prompt]]);
    assert.equal(existsSync(join(root, "_workspace/relay/handoff")), false);
  }));

test("C203 (R113): on win32 a direct paseo.exe target keeps a multi-line prompt positional and writes no handoff file", () =>
  onWindows(async (bin) => {
    const root = harnessRoot();
    const win = fakeWindows(() => ({ agentId: ID, status: "running" }));
    const prompt = "이어서 하자 — #43\n첫 행동: T4";
    const tools = { paseoCli: join(bin, "paseo.exe"), harnessRoot: root };
    assert.equal((await createExecutor(fakeRunner(() => "").run, win.windows)({ ...RUN, cwd: root, prompt }, tools)).ok, true);
    assert.deepEqual(win.calls.map((c) => c.args), [[...RUN_HEAD(root), prompt]]);
    assert.equal(existsSync(join(root, "_workspace/relay/handoff")), false);
  }, ["paseo.exe"]));

test("C203 (R113): on macOS a multi-line prompt stays the positional argument", () =>
  withPlatform("darwin", async () => {
    const root = harnessRoot();
    const run = fakeRunner(() => ({ agentId: ID, status: "running" }));
    const prompt = "이어서 하자 — #43\n첫 행동: T4";
    assert.equal((await createExecutor(run.run)({ ...RUN, cwd: root, prompt }, { ...TOOLS, harnessRoot: root })).ok, true);
    assert.deepEqual(run.calls.map((c) => c.args), [[...RUN_HEAD(root), prompt]]);
    assert.equal(existsSync(join(root, "_workspace/relay/handoff")), false);
  }));

test("C203 (R113): when the handoff file cannot be written (a regular file where the directory goes) the win32 run is failed without running", () =>
  onWindows(async () => {
    const root = harnessRoot();
    mkdirSync(join(root, "_workspace/relay"), { recursive: true });
    writeFileSync(join(root, "_workspace/relay/handoff"), "");
    const run = fakeRunner(() => "");
    const win = fakeWindows(() => ({ agentId: ID, status: "running" }));
    const out = await createExecutor(run.run, win.windows)({ ...RUN, cwd: root, prompt: "줄\n바꿈" }, { ...TOOLS, harnessRoot: root });
    assert.equal(errorOf(out), "failed");
    assert.equal(run.calls.length + win.calls.length, 0);
  }));

const rename = (title: string) => ({ kind: "paseo-workspace-rename", workspaceId: WKS, title }) as const;
const renameArgs = (title: string) => ["workspace", "rename", WKS, title];
/** The 2×length estimate the first draft used (D152): a quote-dense title stays under 6,000 on it. */
const estimate = (target: string, args: string[]) => 2 * [target, ...args].join(" ").length;

test("C204 (R114): on win32 a .cmd target refuses an argument with CR or LF and an argv whose exact SDK line passes 6,000 (even when 2×length says it fits) without running; exactly 6,000 runs", () =>
  onWindows(async (bin) => {
    const target = join(bin, "paseo.cmd");
    const dense = `a${'"'.repeat(1250)}`;
    assert.ok(cmdLine(target, renameArgs(dense)).length > 6000);
    assert.ok(estimate(target, renameArgs(dense)) < 6000, "the estimate would let it through");
    const base = cmdLine(target, renameArgs("a")).length - 1;
    const edge = "a".repeat(6000 - base);
    assert.equal(cmdLine(target, renameArgs(edge)).length, 6000);
    const win = fakeWindows(() => "");
    const exec = createExecutor(fakeRunner(() => "").run, win.windows);
    for (const title of ["제목\n둘째 줄", "제목\r둘째 줄", dense, `${edge}a`]) {
      assert.deepEqual(await exec(rename(title), TOOLS), REJECTED, JSON.stringify(title.slice(0, 20)));
    }
    assert.equal(win.calls.length, 0);
    assert.deepEqual(await exec(rename(edge), TOOLS), { ok: true, stdout: "" });
    assert.deepEqual(win.calls.map((c) => c.args), [renameArgs(edge)]);
  }));

test("C204 (R114): a direct .exe target has no command-line gate — line breaks and quote-dense argv run", () =>
  onWindows(async (bin) => {
    const win = fakeWindows(() => "");
    const exec = createExecutor(fakeRunner(() => "").run, win.windows);
    const titles = ["제목\n둘째 줄", `a${'"'.repeat(1250)}`];
    for (const title of titles) assert.deepEqual(await exec(rename(title), { ...TOOLS, paseoCli: join(bin, "paseo.exe") }), { ok: true, stdout: "" });
    assert.deepEqual(win.calls.map((c) => [c.command, c.args]), titles.map((t) => [join(bin, "paseo.exe"), renameArgs(t)]));
  }, ["paseo.exe"]));

test("C204 (R114): macOS has no command-line gate — line breaks and quote-dense argv run", () =>
  withPlatform("darwin", async () => {
    const run = fakeRunner(() => "");
    const exec = createExecutor(run.run);
    const titles = ["제목\n둘째 줄", `a${'"'.repeat(1250)}`];
    for (const title of titles) assert.deepEqual(await exec(rename(title), TOOLS), { ok: true, stdout: "" });
    assert.deepEqual(run.calls.map((c) => c.args), titles.map(renameArgs));
  }));

test("C205·C206 (R115·R116): a win32 read times out at 30 s — the child is tree-killed and the result is timeout though it never closes, also when the tree kill throws", async () => {
  for (const terminateThrows of [false, true]) {
    await onWindows(async () => {
      const win = fakeWindows(() => ({ fail: "timeout" }), { terminateThrows });
      const exec = createExecutor(fakeRunner(() => "").run, win.windows);
      const out = await timedOut(exec, { kind: "gh-issues", repo: "o/r" }, TOOLS, () => win.calls.length === 1, 30_000);
      assert.deepEqual(out, TIMED_OUT, `terminate throws: ${terminateThrows}`);
      assert.equal(win.terminated.length, 1);
      assert.equal(win.terminated[0], win.calls[0].child, "the tree kill gets that child");
    });
  }
});

test("C205 (R115): a win32 child that closes clears its own launch timer, so no 30 s handle outlives the result", () =>
  onWindows(async () => {
    const set = mock.method(globalThis, "setTimeout");
    const clear = mock.method(globalThis, "clearTimeout");
    try {
      const exec = createExecutor(fakeRunner(() => "").run, fakeWindows(() => "[]").windows);
      assert.deepEqual(await exec({ kind: "paseo-ls" }, TOOLS), { ok: true, stdout: "[]" });
      const timers = set.mock.calls.filter((c) => c.arguments[1] === WIN_TIMEOUT_MS).map((c) => c.result);
      assert.equal(timers.length, 1, "one launch timer");
      assert.ok(clear.mock.calls.some((c) => c.arguments[0] === timers[0]), "the launch timer is cleared when the child closes");
    } finally {
      set.mock.restore();
      clear.mock.restore();
    }
  }));

test("C206 (R116): a win32 run times out at 60 s", () =>
  onWindows(async () => {
    const win = fakeWindows(() => ({ fail: "timeout" }));
    const exec = createExecutor(fakeRunner(() => "").run, win.windows);
    const out = await timedOut(exec, { ...RUN, prompt: "이어서 하자" }, TOOLS, () => win.calls.length === 1, 60_000);
    assert.deepEqual(out, TIMED_OUT);
    assert.deepEqual(win.terminated, [win.calls[0].child]);
  }));

test("C206 (R116): macOS passes the runner 15 s for reads and 30 s for run", () =>
  withPlatform("darwin", async () => {
    const run = fakeRunner((_c, args) => (args[0] === "run" ? { agentId: ID, status: "running" } : "[]"));
    const exec = createExecutor(run.run);
    await exec({ kind: "gh-issues", repo: "o/r" }, TOOLS);
    await exec({ ...RUN, prompt: "이어서 하자" }, TOOLS);
    assert.deepEqual(run.calls.map((c) => c.options.timeout), [15_000, 30_000]);
  }));

test("C205 (R115): win32 output over 2 MiB on stdout or stderr tree-kills the child and is too-large; a non-zero exit is failed with code, stdout and 4 KiB of stderr; ENOENT is not-found; Korean split across chunks reads whole", () =>
  onWindows(async () => {
    const big = Buffer.alloc(MAX_OUTPUT_BYTES + 1, "x");
    const korean = Buffer.from("{\"title\":\"이어달리기 관제\"}");
    const cut = korean.indexOf(Buffer.from("달")) + 1; // inside the 3-byte character
    const cases: [string, WinReply, unknown, boolean][] = [
      ["stdout over 2 MiB", { chunks: { stdout: [big] }, close: false }, { ok: false, error: "too-large", exitCode: null, stdout: "" }, true],
      ["stderr over 2 MiB", { chunks: { stderr: [big] }, close: false }, { ok: false, error: "too-large", exitCode: null, stdout: "" }, true],
      ["exit 3", { chunks: { stdout: [Buffer.from("{\"x\":1}")], stderr: [Buffer.from("e".repeat(5000))] }, code: 3 },
        { ok: false, error: "failed", exitCode: 3, stdout: "{\"x\":1}", stderr: "e".repeat(4096) }, false],
      ["ENOENT", { fail: "enoent" }, NOT_RUN, false],
      ["Korean in two chunks", { chunks: { stdout: [korean.subarray(0, cut), korean.subarray(cut)] } }, { ok: true, stdout: "{\"title\":\"이어달리기 관제\"}" }, false],
    ];
    for (const [name, reply, expected, killed] of cases) {
      const win = fakeWindows(() => reply);
      const out = await within(createExecutor(fakeRunner(() => "").run, win.windows)({ kind: "gh-issues", repo: "o/r" }, TOOLS), name);
      assert.deepEqual(out, expected, name);
      assert.equal(win.calls.length, 1, name);
      assert.deepEqual(win.terminated, killed ? [win.calls[0].child] : [], name);
    }
  }));

test("C205 (R115): a win32 spawn that throws synchronously is failed, or not-found for ENOENT, never an exception", () =>
  onWindows(async () => {
    const cases: [string, string, unknown][] = [["ERR_INVALID_ARG_VALUE", "a generic launch error", { ok: false, error: "failed", exitCode: null, stdout: "" }], ["ENOENT", "ENOENT", NOT_RUN]];
    for (const [code, name, expected] of cases) {
      const windows: WindowsProcess = {
        spawn: () => {
          throw Object.assign(new Error(`spawn ${code}`), { code });
        },
        terminate: async () => {},
      };
      const out = await within(createExecutor(fakeRunner(() => "").run, windows)({ kind: "gh-issues", repo: "o/r" }, TOOLS), name);
      assert.deepEqual(out, expected, name);
    }
  }));

test("C207 (R117): win32 context runs the first of py → python3 → python found on PATH with the same arguments, and none is not-found", async () => {
  const args = ["/h/.agents/hooks/session-handoff.py", "context", "--agent", ID, "--json"];
  for (const [names, chosen] of [[["py.exe", "python3.exe", "python.exe"], "py.exe"], [["python3.exe", "python.exe"], "python3.exe"], [["python.exe"], "python.exe"]] as const) {
    await onWindows(async (bin) => {
      const win = fakeWindows(() => "{}");
      assert.deepEqual(await createExecutor(fakeRunner(() => "").run, win.windows)({ kind: "context", agentId: ID }, TOOLS), { ok: true, stdout: "{}" }, chosen);
      assert.deepEqual(win.calls.map((c) => [c.command, c.args]), [[join(bin, chosen), args]], chosen);
    }, [...names]);
  }
  await onWindows(async () => {
    const run = fakeRunner(() => "{}");
    const win = fakeWindows(() => "{}");
    assert.deepEqual(await createExecutor(run.run, win.windows)({ kind: "context", agentId: ID }, TOOLS), NOT_RUN);
    assert.equal(run.calls.length + win.calls.length, 0);
  }, ["gh.exe", "paseo.cmd"]);
});

test("C208 (R118): on win32 Paseo_Agent_Id leaves every child environment and gh_host leaves the gh one, whatever the key case", () =>
  onWindows(() => withEnv({ Paseo_Agent_Id: ID, gh_host: "ghe.invalid" }, async () => {
    const win = fakeWindows(() => "[]");
    const exec = createExecutor(fakeRunner(() => "").run, win.windows);
    assert.equal((await exec({ kind: "gh-repo", repo: "o/r" }, TOOLS)).ok, true);
    assert.equal((await exec({ kind: "paseo-ls" }, TOOLS)).ok, true);
    assert.equal(win.calls.length, 2);
    const keys = (i: number) => Object.keys(win.calls[i].options.env as NodeJS.ProcessEnv).map((k) => k.toLowerCase());
    assert.equal(keys(0).includes("paseo_agent_id"), false, "gh child");
    assert.equal(keys(0).includes("gh_host"), false, "gh child");
    assert.equal(keys(1).includes("paseo_agent_id"), false, "paseo child");
    assert.equal((win.calls[1].options.env as NodeJS.ProcessEnv).gh_host, "ghe.invalid", "the paseo child keeps GH_HOST (R75)");
    assert.equal(process.env.Paseo_Agent_Id, ID, "the server's own environment is left alone");
  })));
