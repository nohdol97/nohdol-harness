import { execCommand, spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import type { ChildProcess, ChildProcessWithoutNullStreams } from "node:child_process";
import { basename, isAbsolute, join } from "node:path";
import { NotImplementedError } from "../shared/not-implemented";
import { AGENT_ID, REPO } from "../shared/patterns";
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
/** The one label the dashboard adds and creates (R56, R63) and the list read filters on. */
export const EPIC_LABEL = "epic";
export const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

export type ReadCommand =
  | { kind: "gh-issue-list"; repo: string }
  | { kind: "gh-issue-view"; repo: string; issue: number }
  | { kind: "gh-issue-labels"; repo: string; issue: number }
  | { kind: "gh-pr-list"; repo: string }
  | { kind: "gh-repo-owner"; repo: string }
  | { kind: "gh-label-list"; repo: string }
  | { kind: "paseo-ls" }
  | { kind: "paseo-inspect"; agentId: string }
  | { kind: "paseo-provider-ls" }
  | { kind: "paseo-successors"; agentId: string }
  | { kind: "paseo-workspace-ls" }
  | { kind: "context"; agentId: string };

/** Control commands (spec R14–R17, R19; 「시험 접점 (T0)」); argv built by `controlArgv`. */
export type ControlCommand =
  | { kind: "paseo-run"; provider: string; model: string | null; mode: string | null; thinking: string | null; cwd: string; handoffFrom: string | null; epic: string; task?: string; prompt: string }
  | { kind: "paseo-send"; agentId: string; behavior: "interrupt" | "steer"; message: string }
  | { kind: "paseo-stop"; agentId: string }
  | { kind: "paseo-detach"; agentId: string }
  | { kind: "paseo-workspace-rename"; workspaceId: string; title: string }
  | { kind: "gh-add-epic-label"; repo: string; issue: number }
  | { kind: "gh-create-epic-label"; repo: string };

export type Command = ReadCommand | ControlCommand;

export const READ_KINDS = [
  "gh-issue-list", "gh-issue-view", "gh-issue-labels", "gh-pr-list", "gh-repo-owner", "gh-label-list", "paseo-ls", "paseo-inspect", "paseo-provider-ls", "paseo-successors", "paseo-workspace-ls", "context",
] as const;
export const CONTROL_KINDS = ["paseo-run", "paseo-send", "paseo-stop", "paseo-detach", "paseo-workspace-rename", "gh-add-epic-label", "gh-create-epic-label"] as const;
const controlKinds = new Set<string>(CONTROL_KINDS);
const isControl = (cmd: Command): cmd is ControlCommand => controlKinds.has(cmd.kind);

export interface Tools {
  paseoCli: string;
  harnessRoot: string;
}

export type ExecError = "unsupported-os" | "rejected" | "failed" | "timeout" | "too-large" | "not-found";
export type ExecOutcome =
  | { ok: true; stdout: string }
  | { ok: false; error: ExecError; exitCode: number | null; stdout: string; stderr?: string };
export type Executor = (command: Command, tools: Tools) => Promise<ExecOutcome>;

const ISSUE_FIELDS = "number,title,state,author,body,comments,closedAt,updatedAt,url";
/** `gh pr list` returns at most this many; a full page may hide older PRs. */
export const PR_LIMIT = 100;
const PR_FIELDS = "number,title,state,author,body,url,closingIssuesReferences";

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
const WORKSPACE_ID = /^wks_[0-9a-f]{16}$/;
const workspace = (value: string) => {
  if (!WORKSPACE_ID.test(value)) throw new Refused("workspace id");
  return value;
};
const FLAG_VALUE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,39}$/;
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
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
const absolute = (value: string) => {
  if (!isAbsolute(value)) throw new Refused("cwd");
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

export function validPaseoCli(value: string): boolean {
  return value === "paseo" || (isAbsolute(value) && basename(value) === "paseo");
}

/** R111: the full path of a bare name on the child's PATH, or an existing win32 absolute path; null otherwise. */
export function resolveCommand(command: string, env: NodeJS.ProcessEnv): string | null {
  throw new NotImplementedError("C201");
}

const paseoArgv = (tools: Tools, args: string[]) => {
  if (!validPaseoCli(tools.paseoCli)) throw new Refused("paseoCli");
  return { command: tools.paseoCli, args };
};

/** The fixed argv of each read; throws when an id, number, repository or tool path is outside its pattern. */
export function readArgv(cmd: ReadCommand, tools: Tools): { command: string; args: string[] } {
  switch (cmd.kind) {
    case "gh-issue-list":
      return { command: "gh", args: ["issue", "list", "-R", repo(cmd.repo), "--label", EPIC_LABEL, "--state", "all", "--limit", "100", "--json", ISSUE_FIELDS] };
    case "gh-issue-view":
      return { command: "gh", args: ["issue", "view", issue(cmd.issue), "-R", repo(cmd.repo), "--json", ISSUE_FIELDS] };
    case "gh-issue-labels":
      return { command: "gh", args: ["issue", "view", issue(cmd.issue), "-R", repo(cmd.repo), "--json", `${ISSUE_FIELDS},labels`] };
    case "gh-pr-list":
      return { command: "gh", args: ["pr", "list", "-R", repo(cmd.repo), "--state", "all", "--limit", String(PR_LIMIT), "--json", PR_FIELDS] };
    case "gh-repo-owner":
      return { command: "gh", args: ["repo", "view", repo(cmd.repo), "--json", "owner"] };
    case "gh-label-list":
      return { command: "gh", args: ["label", "list", "--repo", repo(cmd.repo), "--search", EPIC_LABEL, "--json", "name", "--limit", "100"] };
    case "paseo-ls":
      return paseoArgv(tools, ["ls", "-a", "-g", "--json"]);
    case "paseo-inspect":
      return paseoArgv(tools, ["inspect", agent(cmd.agentId), "--json"]);
    case "paseo-provider-ls":
      return paseoArgv(tools, ["provider", "ls", "--json"]);
    case "paseo-successors":
      return paseoArgv(tools, ["ls", "-a", "-g", "--label", `handoff-from=${agent(cmd.agentId)}`, "--json"]);
    case "paseo-workspace-ls":
      return paseoArgv(tools, ["workspace", "ls", "--json"]);
    case "context":
      if (!isAbsolute(tools.harnessRoot)) throw new Refused("harnessRoot");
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
      if (cmd.handoffFrom !== null) args.push("--label", `handoff-from=${agent(cmd.handoffFrom)}`);
      args.push("--label", `relay-epic=${epic(cmd.epic)}`);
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
    // The plugin's two GitHub writes (R56, R63, D80): the label name is this constant, never an input.
    case "gh-add-epic-label":
      return { command: "gh", args: ["issue", "edit", issue(cmd.issue), "--repo", repo(cmd.repo), "--add-label", EPIC_LABEL] };
    case "gh-create-epic-label":
      // No --force: an existing label's color and description stay (R62).
      return { command: "gh", args: ["label", "create", EPIC_LABEL, "--repo", repo(cmd.repo)] };
  }
}

/** The child's stderr kept on a failure, server side only (D84): its first 4 KiB. */
const STDERR_BYTES = 4096;

function failure(error: ExecError, exitCode: number | null = null, stdout = "", stderr = ""): ExecOutcome {
  return stderr ? { ok: false, error, exitCode, stdout, stderr: Buffer.from(stderr).subarray(0, STDERR_BYTES).toString() } : { ok: false, error, exitCode, stdout };
}

export function createExecutor(
  run: Runner = execCommand as Runner,
  windows: WindowsProcess = { spawn: spawnProcess, terminate: terminateProcess },
): Executor {
  return async (cmd, tools) => {
    // D18: on Windows execCommand may route through cmd.exe, so nothing runs there.
    if (process.platform === "win32") return failure("unsupported-os");
    let argv;
    try {
      argv = isControl(cmd) ? controlArgv(cmd, tools) : readArgv(cmd, tools);
    } catch (e) {
      if (e instanceof Refused) return failure("rejected");
      throw e;
    }
    const env = { ...process.env };
    delete env.PASEO_AGENT_ID; // the child speaks as a person, not as this agent (R20)
    // R75: `owner/name` is github.com and `host/owner/name` names its host, so an inherited GH_HOST must not redirect gh.
    if (argv.command === "gh") delete env.GH_HOST;
    try {
      const { stdout } = await run(argv.command, argv.args, {
        shell: false,
        env,
        timeout: cmd.kind === "paseo-run" ? RUN_TIMEOUT_MS : TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: "utf8",
      });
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
  };
}
