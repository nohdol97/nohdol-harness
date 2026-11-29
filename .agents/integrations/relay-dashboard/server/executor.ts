import { execCommand } from "@getpaseo/plugin/server";
import { basename, isAbsolute, join } from "node:path";
import { NotImplementedError } from "../shared/not-implemented";
import { AGENT_ID, REPO } from "../shared/patterns";

/** The process runner (spec R20): `execCommand` in the plugin, a fake in tests. */
export type Runner = (
  command: string,
  args: string[],
  options: { shell: false; env: NodeJS.ProcessEnv; timeout: number; maxBuffer: number; encoding: "utf8" },
) => Promise<{ stdout: string; stderr: string }>;

export const TIMEOUT_MS = 15_000;
/** `paseo run` only (spec R20). */
export const RUN_TIMEOUT_MS = 30_000;
export const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;

export type ReadCommand =
  | { kind: "gh-issue-list"; repo: string }
  | { kind: "gh-issue-view"; repo: string; issue: number }
  | { kind: "gh-pr-list"; repo: string }
  | { kind: "gh-repo-owner"; repo: string }
  | { kind: "paseo-ls" }
  | { kind: "paseo-inspect"; agentId: string }
  | { kind: "paseo-provider-ls" }
  | { kind: "context"; agentId: string };

/** Control commands (spec R14–R17, R19; 「시험 접점 (T0)」); argv built by `controlArgv` (T7). */
export type ControlCommand =
  | { kind: "paseo-run"; provider: string; model: string | null; mode: string | null; thinking: string | null; cwd: string; handoffFrom: string | null; epic: string; prompt: string }
  | { kind: "paseo-send"; agentId: string; behavior: "interrupt" | "steer"; message: string }
  | { kind: "paseo-stop"; agentId: string }
  | { kind: "paseo-detach"; agentId: string };

export type Command = ReadCommand | ControlCommand;

const CONTROL_KINDS = new Set<string>(["paseo-run", "paseo-send", "paseo-stop", "paseo-detach"]);
const isControl = (cmd: Command): cmd is ControlCommand => CONTROL_KINDS.has(cmd.kind);

export interface Tools {
  paseoCli: string;
  harnessRoot: string;
}

export type ExecError = "unsupported-os" | "rejected" | "failed" | "timeout" | "too-large" | "not-found";
export type ExecOutcome =
  | { ok: true; stdout: string }
  | { ok: false; error: ExecError; exitCode: number | null; stdout: string };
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

export function validPaseoCli(value: string): boolean {
  return value === "paseo" || (isAbsolute(value) && basename(value) === "paseo");
}

/** The fixed argv of each read; throws when an id, number, repository or tool path is outside its pattern. */
export function readArgv(cmd: ReadCommand, tools: Tools): { command: string; args: string[] } {
  const paseo = (args: string[]) => {
    if (!validPaseoCli(tools.paseoCli)) throw new Refused("paseoCli");
    return { command: tools.paseoCli, args };
  };
  switch (cmd.kind) {
    case "gh-issue-list":
      return { command: "gh", args: ["issue", "list", "-R", repo(cmd.repo), "--label", "epic", "--state", "all", "--limit", "100", "--json", ISSUE_FIELDS] };
    case "gh-issue-view":
      return { command: "gh", args: ["issue", "view", issue(cmd.issue), "-R", repo(cmd.repo), "--json", ISSUE_FIELDS] };
    case "gh-pr-list":
      return { command: "gh", args: ["pr", "list", "-R", repo(cmd.repo), "--state", "all", "--limit", String(PR_LIMIT), "--json", PR_FIELDS] };
    case "gh-repo-owner":
      return { command: "gh", args: ["repo", "view", repo(cmd.repo), "--json", "owner"] };
    case "paseo-ls":
      return paseo(["ls", "-a", "-g", "--json"]);
    case "paseo-inspect":
      return paseo(["inspect", agent(cmd.agentId), "--json"]);
    case "paseo-provider-ls":
      return paseo(["provider", "ls", "--json"]);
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
  throw new NotImplementedError("C23");
}

function failure(error: ExecError, exitCode: number | null = null, stdout = ""): ExecOutcome {
  return { ok: false, error, exitCode, stdout };
}

export function createExecutor(run: Runner = execCommand as Runner): Executor {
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
    try {
      const { stdout } = await run(argv.command, argv.args, {
        shell: false,
        env,
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: "utf8",
      });
      return Buffer.byteLength(stdout) > MAX_OUTPUT_BYTES ? failure("too-large") : { ok: true, stdout };
    } catch (e) {
      const err = e as { code?: unknown; killed?: boolean; signal?: unknown; stdout?: unknown };
      if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return failure("too-large");
      if (err.code === "ENOENT") return failure("not-found");
      if (err.killed || err.signal) return failure("timeout");
      const stdout = typeof err.stdout === "string" ? err.stdout : "";
      return failure("failed", typeof err.code === "number" ? err.code : null, stdout);
    }
  };
}
