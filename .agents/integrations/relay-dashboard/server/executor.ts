import { findWindowsCommand, isWindowsCommandScript, windowsCommandLine, windowsCommandShell } from "./windows-command";
import { execCommand, spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import type { ChildProcess, ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix, win32 } from "node:path";
import { AGENT_ID, REPO } from "../shared/patterns";
import { writeAtomic } from "./atomic";
import { epicLabel } from "./epic-label";

/** The process runner (spec R20): `execCommand` in the plugin, a fake in tests. */
export type Runner = (
  command: string,
  args: string[],
  options: { shell: false; env: NodeJS.ProcessEnv; timeout: number; maxBuffer: number; encoding: "utf8" },
) => Promise<{ stdout: string; stderr: string }>;

/** The win32 launch and tree kill (spec R115): SDK `spawnProcess` and `terminateProcess` in the plugin, fakes in tests. */
export interface WindowsProcess {
  spawn(command: string, args: string[], options: { shell: false; env: NodeJS.ProcessEnv; stdio: "pipe" }): ChildProcessWithoutNullStreams;
  terminate(child: ChildProcess): Promise<void>;
}

export const TIMEOUT_MS = 15_000;
/** `paseo run` only (spec R20). */
export const RUN_TIMEOUT_MS = 30_000;
/** The win32 limits (R116, provisional until measured on the corporate site — U50). */
export const WIN_TIMEOUT_MS = 30_000;
export const WIN_RUN_TIMEOUT_MS = 60_000;
/** The longest cmd.exe line a command script is started with (R114): measured ~7,974 passed and 8,407 failed. */
export const WIN_COMMAND_LINE_MAX = 6_000;
/** The epic label the epic-list read filters on (the plugin never writes it). */
export const EPIC_LABEL = "epic";
/** One page of a REST read (R161, R163): the two lists read one page — a full PR page may hide older PRs (R7) — and comments are paged by it. */
export const PAGE_SIZE = 100;
export const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
/** A REST `user` cut to its login (R161, D193); a deleted account stays null. */
const JQ_USER = "user: (if .user then {login: .user.login} else null end)";
/**
 * The fixed `--jq` projections of the two list reads (R161 ①④, D193): only the fields the adapters read. Constants — no input
 * reaches them. Unprojected, a 100-PR page measured up to 1,827,817 B against the 2 MiB output cap; projected, about 370 KB.
 * A PR item of the issue list keeps `pull_request` (as `true`) so the adapter can drop it.
 */
export const ISSUES_JQ = `[.[] | {number, title, state, closed_at, updated_at, html_url, body, comments, ${JQ_USER}} + (if .pull_request then {pull_request: true} else {} end)]`;
export const PULLS_JQ = `[.[] | {number, title, state, merged_at, html_url, updated_at, body, ${JQ_USER}}]`;

export type ReadCommand =
  | { kind: "gh-issues"; repo: string }
  | { kind: "gh-issue"; repo: string; issue: number }
  | { kind: "gh-issue-comments"; repo: string; issue: number; page: number | null }
  | { kind: "gh-pulls"; repo: string }
  | { kind: "gh-repo"; repo: string }
  | { kind: "paseo-ls" }
  | { kind: "paseo-inspect"; agentId: string }
  | { kind: "paseo-provider-ls" }
  | { kind: "paseo-provider-models"; provider: string }
  | { kind: "paseo-successors"; agentId: string }
  | { kind: "paseo-workspace-ls" }
  | { kind: "context"; agentId: string };

/** Control commands (spec R14–R17, R19; 「시험 접점 (T0)」); argv built by `controlArgv`. */
export type ControlCommand =
  | { kind: "paseo-run"; provider: string; model: string | null; mode: string | null; thinking: string | null; cwd: string; workspace?: string; handoffFrom: string | null; epic?: string; task?: string; prompt: string }
  | { kind: "paseo-send"; agentId: string; behavior: "interrupt" | "steer"; message: string }
  | { kind: "paseo-stop"; agentId: string }
  | { kind: "paseo-detach"; agentId: string }
  | { kind: "paseo-workspace-rename"; workspaceId: string; title: string };

export type Command = ReadCommand | ControlCommand;

export const READ_KINDS = [
  "gh-issues", "gh-issue", "gh-issue-comments", "gh-pulls", "gh-repo", "paseo-ls", "paseo-inspect", "paseo-provider-ls", "paseo-provider-models", "paseo-successors", "paseo-workspace-ls", "context",
] as const;
export const CONTROL_KINDS = ["paseo-run", "paseo-send", "paseo-stop", "paseo-detach", "paseo-workspace-rename"] as const;
const controlKinds = new Set<string>(CONTROL_KINDS);
const isControl = (cmd: Command): cmd is ControlCommand => controlKinds.has(cmd.kind);

export interface Tools {
  paseoCli: string;
  harnessRoot: string;
}

export type ExecError = "rejected" | "failed" | "timeout" | "too-large" | "not-found";
export type ExecOutcome =
  | { ok: true; stdout: string }
  | { ok: false; error: ExecError; exitCode: number | null; stdout: string; stderr?: string };
export type Executor = (command: Command, tools: Tools) => Promise<ExecOutcome>;

class Refused extends Error {}

const repo = (value: string) => {
  if (!REPO.test(value)) throw new Refused("repository");
  return value;
};
const agent = (value: string) => {
  if (!AGENT_ID.test(value)) throw new Refused("agent id");
  return value;
};
const issue = (value: number) => {
  if (!Number.isSafeInteger(value) || value < 1) throw new Refused("issue number");
  return String(value);
};
const page = (value: number) => {
  if (!Number.isSafeInteger(value) || value < 1) throw new Refused("page");
  return String(value);
};
export const WORKSPACE_ID = /^wks_[0-9a-f]{16}$/;
const workspace = (value: string) => {
  if (!WORKSPACE_ID.test(value)) throw new Refused("workspace id");
  return value;
};
const FLAG_VALUE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,39}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:\/\[\]-]{0,99}$/; // same as the contract's model (R165)
const EPIC = /^([^#]+)#([0-9]+)$/;
const MAX_TEXT_BYTES = 8192;
const flagValue = (value: string) => {
  if (!FLAG_VALUE.test(value)) throw new Refused("flag value");
  return value;
};
const model = (value: string) => {
  if (!MODEL.test(value)) throw new Refused("model");
  return value;
};
/** A parallel lane's task id (R44, R47); the verdict's row 1 keeps any other id out of the candidates. */
const laneTask = (value: string) => {
  if (!/^T\d+[a-z]?$/.test(value)) throw new Refused("task");
  return value;
};
/** The path rules of the platform the server runs on, read per call (R110, D153). */
export const osPath = () => (process.platform === "win32" ? win32 : posix);
const absolute = (value: string) => {
  if (!osPath().isAbsolute(value)) throw new Refused("cwd");
  return value;
};
const epic = (value: string) => {
  const m = EPIC.exec(value);
  if (!m) throw new Refused("epic");
  return epicLabel(`${repo(m[1])}#${issue(Number(m[2]))}`);
};
/** Prompt and message text: a positional argument, so never empty, never `-`-led, at most 8 KiB (R14, R15). */
export const sendableText = (value: string) => value !== "" && !value.startsWith("-") && Buffer.byteLength(value) <= MAX_TEXT_BYTES;
const text = (value: string) => {
  if (!sendableText(value)) throw new Refused("text");
  return value;
};

/** Bare `paseo`, or an absolute path named `paseo` — on win32 also `paseo.cmd`·`paseo.exe`, any case (R3, R111). */
export function validPaseoCli(value: string): boolean {
  if (value === "paseo") return true;
  if (process.platform === "win32") return win32.isAbsolute(value) && /^paseo(\.cmd|\.exe)?$/i.test(win32.basename(value));
  return posix.isAbsolute(value) && posix.basename(value) === "paseo";
}

/** R111: the full path of a bare name on the child's PATH, or an existing win32 absolute path; null otherwise. */
export function resolveCommand(command: string, env: NodeJS.ProcessEnv): string | null {
  try {
    if (!/[\\/]/.test(command)) return findWindowsCommand(command, env) ?? null;
    return win32.isAbsolute(command) && statSync(command, { throwIfNoEntry: false })?.isFile() ? command : null;
  } catch {
    return null; // a stat that throws — an unreadable directory (EACCES), an over-long name — is not found
  }
}

/**
 * `gh api` GET of a repository path (R161): `host/owner/name` names its host with `--hostname`, `owner/name` is github.com.
 * The path is built from the validated repository only, and `.`·`..` segments are refused so it cannot climb out of it;
 * `jq` is one of the constant projections above, never an input.
 */
function ghApi(value: string, path: string, jq?: string): { command: string; args: string[] } {
  const parts = repo(value).split("/");
  const [owner, name] = parts.slice(-2);
  if ([owner, name].some((p) => p === "." || p === "..")) throw new Refused("repository");
  return { command: "gh", args: ["api", ...(parts.length === 3 ? ["--hostname", parts[0]] : []), `repos/${owner}/${name}${path}`, ...(jq ? ["--jq", jq] : [])] };
}

const paseoArgv = (tools: Tools, args: string[]) => {
  if (!validPaseoCli(tools.paseoCli)) throw new Refused("paseoCli");
  return { command: tools.paseoCli, args };
};

/** The fixed argv of each read; throws when an id, number, repository or tool path is outside its pattern. */
export function readArgv(cmd: ReadCommand, tools: Tools): { command: string; args: string[] } {
  switch (cmd.kind) {
    case "gh-issues":
      return ghApi(cmd.repo, `/issues?labels=${EPIC_LABEL}&state=all&per_page=${PAGE_SIZE}&sort=updated&direction=desc`, ISSUES_JQ);
    case "gh-issue":
      return ghApi(cmd.repo, `/issues/${issue(cmd.issue)}`);
    case "gh-issue-comments":
      return ghApi(cmd.repo, `/issues/${issue(cmd.issue)}/comments?per_page=${PAGE_SIZE}${cmd.page === null ? "" : `&page=${page(cmd.page)}`}`);
    case "gh-pulls":
      // Created-desc, as `gh pr list` answered: 「내 PR」 and the R7 truncation rely on that set and order (D190).
      return ghApi(cmd.repo, `/pulls?state=all&per_page=${PAGE_SIZE}&sort=created&direction=desc`, PULLS_JQ);
    case "gh-repo":
      return ghApi(cmd.repo, "");
    case "paseo-ls":
      return paseoArgv(tools, ["ls", "-a", "-g", "--json"]);
    case "paseo-inspect":
      return paseoArgv(tools, ["inspect", agent(cmd.agentId), "--json"]);
    case "paseo-provider-ls":
      return paseoArgv(tools, ["provider", "ls", "--json"]);
    case "paseo-provider-models":
      return paseoArgv(tools, ["provider", "models", flagValue(cmd.provider), "--json"]);
    case "paseo-successors":
      return paseoArgv(tools, ["ls", "-a", "-g", "--label", `handoff-from=${agent(cmd.agentId)}`, "--json"]);
    case "paseo-workspace-ls":
      return paseoArgv(tools, ["workspace", "ls", "--json"]);
    case "context":
      if (!osPath().isAbsolute(tools.harnessRoot)) throw new Refused("harnessRoot");
      return {
        command: "python3",
        args: [join(tools.harnessRoot, ".agents/hooks/session-handoff.py"), "context", "--agent", agent(cmd.agentId), "--json"],
      };
  }
}

/** The fixed argv of each control; throws `Refused` (→ "rejected") when a value is outside its form. */
export function controlArgv(cmd: ControlCommand, tools: Tools): { command: string; args: string[] } {
  switch (cmd.kind) {
    case "paseo-run": {
      const provider = flagValue(cmd.provider);
      const args = ["run", "--no-wait", "--json", "--provider", cmd.model === null ? provider : `${provider}/${model(cmd.model)}`];
      if (cmd.mode !== null) args.push("--mode", flagValue(cmd.mode));
      if (cmd.thinking !== null) args.push("--thinking", flagValue(cmd.thinking));
      args.push("--cwd", absolute(cmd.cwd));
      if (cmd.workspace !== undefined) args.push("--workspace", workspace(cmd.workspace));
      if (cmd.handoffFrom !== null) args.push("--label", `handoff-from=${agent(cmd.handoffFrom)}`);
      if (cmd.epic !== undefined) args.push("--label", `relay-epic=${epic(cmd.epic)}`);
      if (cmd.task !== undefined) args.push("--label", `relay-task=${laneTask(cmd.task)}`);
      args.push(text(cmd.prompt));
      return paseoArgv(tools, args);
    }
    case "paseo-send":
      if (cmd.behavior !== "interrupt" && cmd.behavior !== "steer") throw new Refused("behavior");
      return paseoArgv(tools, ["send", "--no-wait", "--behavior", cmd.behavior, agent(cmd.agentId), text(cmd.message)]);
    case "paseo-stop":
      return paseoArgv(tools, ["stop", agent(cmd.agentId)]);
    case "paseo-detach":
      return paseoArgv(tools, ["agent", "detach", agent(cmd.agentId)]);
    case "paseo-workspace-rename":
      return paseoArgv(tools, ["workspace", "rename", workspace(cmd.workspaceId), text(cmd.title)]);
  }
}

/** The child's stderr kept on a failure, server side only (D84): its first 4 KiB. */
const STDERR_BYTES = 4096;

function failure(error: ExecError, exitCode: number | null = null, stdout = "", stderr = ""): ExecOutcome {
  return stderr ? { ok: false, error, exitCode, stdout, stderr: Buffer.from(stderr).subarray(0, STDERR_BYTES).toString() } : { ok: false, error, exitCode, stdout };
}

/** Removes `name` from a child environment; win32 environment names ignore case (R118). */
function dropKey(env: NodeJS.ProcessEnv, name: string) {
  for (const key of Object.keys(env)) if (key === name || (process.platform === "win32" && key.toUpperCase() === name)) delete env[key];
}

const LINE_BREAK = /[\r\n]/;
/** The exact line SDK `spawnProcess` hands cmd.exe for a command script (R114, D152); call only without line breaks. */
const commandLineLength = (target: string, args: string[], env: NodeJS.ProcessEnv) =>
  `${windowsCommandShell(env)} /d /s /c ${windowsCommandLine(target, args, { commandScript: true })}`.length;
const overLine = (target: string, args: string[], env: NodeJS.ProcessEnv) =>
  args.some((a) => LINE_BREAK.test(a)) || commandLineLength(target, args, env) > WIN_COMMAND_LINE_MAX;

const handoffGuide = (path: string) =>
  `Your task prompt is in the UTF-8 file ${path}. It was handed over by file because a Windows command line cannot carry it. Read the whole file before doing anything else and follow it as this message.`;

/** R113: the prompt into `<harnessRoot>/_workspace/relay/handoff/relay-<12 hex>.md` (kept — D144); the guide line, or null when not written. */
async function handOff(harnessRoot: string, prompt: string): Promise<string | null> {
  const dir = join(harnessRoot, "_workspace", "relay", "handoff");
  const name = `relay-${randomBytes(6).toString("hex")}.md`;
  return (await writeAtomic(dir, name, prompt)) ? handoffGuide(join(dir, name)) : null;
}

const launchError = (e: unknown) => failure((e as { code?: unknown }).code === "ENOENT" ? "not-found" : "failed");

/**
 * R115: one win32 launch through `spawnProcess` with its own timer. A timeout or more than 2 MiB on either stream
 * tree-kills the child and settles at once — a grandchild may hold the pipes, so `close` is not awaited.
 */
function runWindows(windows: WindowsProcess, command: string, args: string[], env: NodeJS.ProcessEnv, timeout: number): Promise<ExecOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (outcome: ExecOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };
    let child: ChildProcessWithoutNullStreams;
    try {
      child = windows.spawn(command, args, { shell: false, env, stdio: "pipe" });
    } catch (e) {
      resolve(launchError(e));
      return;
    }
    const end = (error: "timeout" | "too-large") => {
      if (settled) return;
      settle(failure(error));
      try {
        windows.terminate(child).catch(() => {});
      } catch {
        // a tree kill that fails leaves the outcome as it is (R115)
      }
    };
    const timer = setTimeout(() => end("timeout"), timeout);
    const collect = (stream: NodeJS.ReadableStream) => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      stream.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > MAX_OUTPUT_BYTES) end("too-large");
        else chunks.push(chunk);
      });
      return () => Buffer.concat(chunks).toString("utf8");
    };
    const stdout = collect(child.stdout);
    const stderr = collect(child.stderr);
    child.on("error", (e) => settle(launchError(e)));
    child.on("close", (code: number | null) => settle(code === 0 ? { ok: true, stdout: stdout() } : failure("failed", code, stdout(), stderr())));
  });
}

/** The POSIX launch through `execCommand` (R20). */
async function runPosix(run: Runner, command: string, args: string[], env: NodeJS.ProcessEnv, timeout: number): Promise<ExecOutcome> {
  try {
    const { stdout } = await run(command, args, { shell: false, env, timeout, maxBuffer: MAX_OUTPUT_BYTES, encoding: "utf8" });
    return Buffer.byteLength(stdout) > MAX_OUTPUT_BYTES ? failure("too-large") : { ok: true, stdout };
  } catch (e) {
    const err = e as { code?: unknown; killed?: boolean; signal?: unknown; stdout?: unknown; stderr?: unknown };
    if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return failure("too-large");
    if (err.code === "ENOENT") return failure("not-found");
    const stderr = typeof err.stderr === "string" ? err.stderr : "";
    if (err.killed || err.signal) return failure("timeout", null, "", stderr);
    const stdout = typeof err.stdout === "string" ? err.stdout : "";
    return failure("failed", typeof err.code === "number" ? err.code : null, stdout, stderr);
  }
}

/** The `context` interpreter on win32: the first of these on PATH (R117). */
const WIN_PYTHONS = ["py", "python3", "python"];

/** On win32 the launch after the argv: the full path (R111, R117), the `run` hand-off (R113) and the command-line gate (R114). */
async function launchWindows(windows: WindowsProcess, cmd: Command, tools: Tools, argv: { command: string; args: string[] }, env: NodeJS.ProcessEnv): Promise<ExecOutcome> {
  const names = cmd.kind === "context" ? WIN_PYTHONS : [argv.command];
  const target = names.map((n) => resolveCommand(n, env)).find((p) => p !== null);
  if (target === undefined) return failure("not-found");
  let args = argv.args;
  const script = isWindowsCommandScript(target);
  if (cmd.kind === "paseo-run" && script && overLine(target, args, env)) {
    const guide = await handOff(tools.harnessRoot, cmd.prompt);
    if (guide === null) return failure("failed");
    args = [...args.slice(0, -1), guide];
  }
  if (script && overLine(target, args, env)) return failure("rejected");
  return runWindows(windows, target, args, env, cmd.kind === "paseo-run" ? WIN_RUN_TIMEOUT_MS : WIN_TIMEOUT_MS);
}

export function createExecutor(
  run: Runner = execCommand as Runner,
  windows: WindowsProcess = { spawn: spawnProcess, terminate: terminateProcess },
): Executor {
  return async (cmd, tools) => {
    let argv;
    try {
      argv = isControl(cmd) ? controlArgv(cmd, tools) : readArgv(cmd, tools);
    } catch (e) {
      if (e instanceof Refused) return failure("rejected");
      throw e;
    }
    const env = { ...process.env };
    dropKey(env, "PASEO_AGENT_ID"); // the child speaks as a person, not as this agent (R20)
    // R75: `owner/name` is github.com and `host/owner/name` names its host, so an inherited GH_HOST must not redirect gh.
    if (argv.command === "gh") dropKey(env, "GH_HOST");
    // R112: the message goes by file on every platform — out of the positional argument, `--prompt-file` before the id.
    let dir: string | null = null;
    if (cmd.kind === "paseo-send") {
      try {
        dir = await mkdtemp(join(tmpdir(), "relay-send-"));
        const file = join(dir, "message.txt");
        await writeFile(file, cmd.message, { mode: 0o600, flag: "wx" });
        const [id] = argv.args.slice(-2);
        argv = { command: argv.command, args: [...argv.args.slice(0, -2), "--prompt-file", file, id] };
      } catch {
        if (dir !== null) await rm(dir, { recursive: true, force: true }).catch(() => {});
        return failure("failed");
      }
    }
    try {
      if (process.platform === "win32") return await launchWindows(windows, cmd, tools, argv, env);
      return await runPosix(run, argv.command, argv.args, env, cmd.kind === "paseo-run" ? RUN_TIMEOUT_MS : TIMEOUT_MS);
    } finally {
      // Best effort: on Windows a surviving child may hold the file (EBUSY); the outcome stays (R112).
      if (dir !== null) await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  };
}
