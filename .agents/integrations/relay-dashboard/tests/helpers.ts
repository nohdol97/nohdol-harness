import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import type { Runner, WindowsProcess } from "../server/executor";
import type { GhIssue, GhPr } from "../server/model";
import { ghComments, ghIssue, ghPulls } from "../server/sources";

export const HERE = dirname(fileURLToPath(import.meta.url));
export const PLUGIN_DIR = dirname(HERE);

export function fixture<T = any>(name: string): T {
  return JSON.parse(readFileSync(join(HERE, "fixtures", name), "utf8")).data;
}

export type Reply = string | object | { exitCode: number; stdout?: string } | { fail: "timeout" | "maxbuffer" | "enoent" };

export interface Call {
  command: string;
  args: string[];
  options: Record<string, unknown>;
}

/** A stand-in for `execCommand` that answers from `route` and records every call. */
export function fakeRunner(route: (command: string, args: string[]) => Reply | undefined) {
  const calls: Call[] = [];
  const run: Runner = async (command, args, options) => {
    calls.push({ command, args: [...args], options: { ...options } });
    const reply = route(command, args);
    if (reply === undefined) throw Object.assign(new Error("no route"), { code: 1, stdout: "", stderr: "no route" });
    if (typeof reply === "string") return { stdout: reply, stderr: "" };
    if ("fail" in reply) {
      if (reply.fail === "timeout") throw Object.assign(new Error("timed out"), { killed: true, signal: "SIGTERM", code: null });
      if (reply.fail === "maxbuffer") throw Object.assign(new Error("maxBuffer"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
      throw Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" });
    }
    if ("exitCode" in reply && typeof reply.exitCode === "number") {
      throw Object.assign(new Error("Command failed"), { code: reply.exitCode, stdout: reply.stdout ?? "", stderr: "" });
    }
    return { stdout: JSON.stringify(reply), stderr: "" };
  };
  return { run, calls };
}

// ---- The fake GitHub (spec R161·R162): worlds keep issues and PRs in the model's shape and answer `gh api` reads in REST shape ----

export type GhVerb = "issues" | "issue" | "comments" | "pulls" | "repo";
export interface GhRead {
  verb: GhVerb;
  /** `owner/name`, or `host/owner/name` when the argv names `--hostname host`. */
  repo: string;
  issue: number | null;
  page: number | null;
}

/** The REST read a `gh api` argv makes (R161); null for any other argv. Parsed here, never built by implementation code. */
export function ghRead(args: string[]): GhRead | null {
  if (args[0] !== "api") return null;
  const host = args[1] === "--hostname" ? args[2] : null;
  const [path, query = ""] = args[host === null ? 1 : 3].split("?");
  const m = /^repos\/([^/]+\/[^/]+)(?:\/(issues|pulls)(?:\/(\d+)(\/comments)?)?)?$/.exec(path);
  if (!m) return null;
  const verb: GhVerb = m[2] === undefined ? "repo" : m[2] === "pulls" ? "pulls" : m[4] ? "comments" : m[3] ? "issue" : "issues";
  const page = new URLSearchParams(query).get("page");
  return { verb, repo: host === null ? m[1] : `${host}/${m[1]}`, issue: m[3] ? Number(m[3]) : null, page: page === null ? null : Number(page) };
}

const restUser = (author: { login: string } | null | undefined) => (author ? { login: author.login, type: "User" } : null);

/** A world issue (model shape: `author`, `closedAt`, `comments` array) as the REST issue read answers it. */
export const restIssue = (i: any) => ({
  number: i.number, title: i.title, state: String(i.state).toLowerCase(), user: restUser(i.author), author_association: "OWNER",
  body: i.body, comments: i.comments.length, closed_at: i.closedAt, updated_at: i.updatedAt, html_url: i.url,
});
export const restComment = (c: any) => ({
  user: restUser(c.author), author_association: c.authorAssociation, body: c.body, created_at: c.createdAt,
});
/** A world PR (model shape: state OPEN·MERGED·CLOSED) as the REST PR list answers it — MERGED is a closed PR with `merged_at`. */
export const restPr = (p: any) => ({
  number: p.number, title: p.title, state: p.state === "OPEN" ? "open" : "closed", merged_at: p.state === "MERGED" ? p.updatedAt : null,
  user: restUser(p.author), html_url: p.url, updated_at: p.updatedAt, body: p.body,
});

/** The REST answer to `read` from a world's issues (one repository's), PRs and owner login; an unknown issue fails with exit 1. */
export function restReply(read: GhRead, world: { issues: any[]; prs: any[]; owner: string }): Reply {
  const found = world.issues.find((i) => i.number === read.issue);
  switch (read.verb) {
    case "issues":
      return world.issues.map(restIssue);
    case "issue":
      return found ? restIssue(found) : { exitCode: 1 };
    case "comments": {
      if (!found) return { exitCode: 1 };
      const page = read.page ?? 1;
      return found.comments.slice((page - 1) * 100, page * 100).map(restComment);
    }
    case "pulls":
      return world.prs.map(restPr);
    case "repo":
      return { full_name: read.repo, owner: { login: world.owner, type: "User" } };
  }
}

/** The real #43 issue with its comments (gh-api-issue.json, gh-api-issue-comments.json) in the model's shape, through the adapters. */
export function realIssue(): GhIssue {
  const { commentCount: _count, ...head } = ghIssue.parse(fixture("gh-api-issue.json"));
  return { ...head, comments: ghComments.parse(fixture("gh-api-issue-comments.json")) };
}

/** The real PR list (gh-api-pulls.json) in the model's shape, through the adapter. */
export const realPulls = (): GhPr[] => ghPulls.parse(fixture("gh-api-pulls.json"));

/** A temporary harness root that passes the R3 check, with optional pause markers and pending records. */
export function harnessRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "relay-root-하네스-"));
  mkdirSync(join(root, ".agents/native/bin"), { recursive: true });
  writeFileSync(join(root, "AGENTS.md"), "# root\n");
  writeFileSync(join(root, ".agents/native/bin/harness.exe"), "# stub\n");
  writeFileSync(join(root, ".agents/native/bin/harness"), "# stub\n");
  return root;
}

/** A `REGISTRY.md` 「관제 저장소」 section (R74): one row per repository, the logins cell as given ("" when absent). */
export function registryText(rows: { repo: string; logins?: string }[], heading = "## 관제 저장소 (이어달리기 관제 플러그인이 읽는다)"): string {
  return [heading, "", "| 저장소 | 신뢰 로그인 |", "|---|---|", ...rows.map((r) => `| \`${r.repo}\` | ${r.logins ?? ""} |`), ""].join("\n");
}

/** Writes `<root>/REGISTRY.md`; an unchanged file is left alone, so a world that primes it at setup writes nothing later. */
export function writeRegistry(root: string, text: string): void {
  const path = join(root, "REGISTRY.md");
  const body = `# REGISTRY\n\n${text}`;
  if (existsSync(path) && readFileSync(path, "utf8") === body) return;
  writeFileSync(path, body);
}

/**
 * Test bridge from the settings shape before the 2026-11-30 GHE revision: `repositories` and `trustedLogins` become the
 * 「관제 저장소」 section of the settings' harness root (R74) and leave the settings (R77), so the worlds keep their
 * intent and read through the real REGISTRY.md path. A root without AGENTS.md (an invalid one) gets no file.
 */
export function viaRegistry(settings: Record<string, unknown>): Record<string, unknown> {
  const { repositories, trustedLogins, ...rest } = settings;
  const root = rest.harnessRoot;
  if ((repositories === undefined && trustedLogins === undefined) || typeof root !== "string" || !existsSync(join(root, "AGENTS.md"))) return rest;
  const table = (trustedLogins ?? {}) as Record<string, string[]>;
  const rows = ((repositories ?? []) as string[]).map((repo) => ({ repo, logins: (table[repo] ?? []).join(", ") }));
  writeRegistry(root, registryText(rows));
  return rest;
}

export function writeJson(path: string, value: unknown): Buffer {
  mkdirSync(dirname(path), { recursive: true });
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + "\n", "utf8");
  writeFileSync(path, bytes);
  return bytes;
}

export const ago = (now: number, ms: number) => new Date(now - ms).toISOString();
export const MIN = 60_000;
export const DAY = 24 * 60 * MIN;

/** Runs `body` with `process.platform` set to `platform`, then puts the real value back (spec R110, D153). */
export function withPlatform<T>(platform: string, body: () => Promise<T>): Promise<T> {
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { value: platform });
  return body().finally(() => Object.defineProperty(process, "platform", original));
}

/** Runs `body` with these server environment keys set (`undefined` deletes one), then restores each key as it was. */
export async function withEnv<T>(changes: Record<string, string | undefined>, body: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(changes).map((k) => [k, Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined]));
  const put = (values: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(values)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  put(changes);
  try {
    return await body();
  } finally {
    put(before);
  }
}

/**
 * The #48 win32 world: `process.platform` is win32 and the server's PATH is one new directory holding empty files of
 * these names (the `;`-separated PATH and PATHEXT keys as given — R111), so a bare `gh`, `paseo` or `py` resolves there.
 */
export function onWindows<T>(body: (bin: string) => Promise<T>, names = ["gh.exe", "paseo.cmd"], keys = { path: "PATH", pathext: "PATHEXT" }): Promise<T> {
  const bin = mkdtempSync(join(tmpdir(), "relay-win-bin-"));
  for (const name of names) writeFileSync(join(bin, name), "");
  const env: Record<string, string | undefined> = { PATH: undefined, PATHEXT: undefined, Path: undefined, PathExt: undefined };
  env[keys.path] = bin;
  env[keys.pathext] = ".exe;.cmd";
  return withEnv(env, () => withPlatform("win32", () => body(bin)));
}

/** A scripted win32 child: output chunks then an exit code; `close: false` keeps it from ever closing. */
export type WinReply = Reply | { chunks: { stdout?: Buffer[]; stderr?: Buffer[] }; code?: number; close?: false };

export interface WinCall {
  command: string;
  args: string[];
  options: Record<string, unknown>;
  child: ChildProcessWithoutNullStreams;
}

const MAX_FAKE_OUTPUT = 2 * 1024 * 1024;

/**
 * A stand-in for SDK `spawnProcess`·`terminateProcess` (spec R115): `route` answers each launch with the same replies as
 * `fakeRunner` (`timeout` never closes, `maxbuffer` writes 2 MiB + 1 of stdout and never closes, `enoent` is a spawn
 * error) or with raw chunks. Every launch and every tree kill is recorded; nothing real is started.
 */
export function fakeWindows(route: (command: string, args: string[]) => WinReply | undefined, opts: { terminateThrows?: boolean } = {}) {
  const calls: WinCall[] = [];
  const terminated: ChildProcessWithoutNullStreams[] = [];
  const spawn: WindowsProcess["spawn"] = (command, args, options) => {
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const child = Object.assign(new EventEmitter(), {
      stdout, stderr, stdin: new PassThrough(), pid: 4100 + calls.length, kill: () => true,
    }) as unknown as ChildProcessWithoutNullStreams;
    calls.push({ command, args: [...args], options: { ...options }, child });
    const reply = route(command, args);
    let out: Buffer[] = [];
    let err: Buffer[] = [];
    let code: number | null = 0;
    if (reply === undefined) {
      err = [Buffer.from("no route")];
      code = 1;
    } else if (typeof reply === "string") out = [Buffer.from(reply)];
    else if ("chunks" in reply) {
      out = reply.chunks.stdout ?? [];
      err = reply.chunks.stderr ?? [];
      code = reply.close === false ? null : reply.code ?? 0;
    } else if ("fail" in reply) {
      if (reply.fail === "enoent") {
        setImmediate(() => {
          child.emit("error", Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT", errno: -2, syscall: `spawn ${command}` }));
          child.emit("close", -2, null);
        });
        return child;
      }
      if (reply.fail === "maxbuffer") out = [Buffer.alloc(MAX_FAKE_OUTPUT + 1, "x")];
      code = null;
    } else if ("exitCode" in reply && typeof reply.exitCode === "number") {
      out = [Buffer.from(reply.stdout ?? "")];
      code = reply.exitCode;
    } else out = [Buffer.from(JSON.stringify(reply))];
    setImmediate(() => {
      for (const chunk of out) stdout.write(chunk);
      for (const chunk of err) stderr.write(chunk);
      if (code === null) return; // never closes: only a tree kill and the executor's own timer end it
      stdout.end();
      stderr.end();
      setImmediate(() => {
        child.emit("exit", code, null);
        child.emit("close", code, null);
      });
    });
    return child;
  };
  const windows: WindowsProcess = {
    spawn,
    terminate: async (child) => {
      terminated.push(child as ChildProcessWithoutNullStreams);
      if (opts.terminateThrows) throw new Error("taskkill failed");
    },
  };
  return { windows, calls, terminated };
}

/** Waits (without timers, so it works under mocked setTimeout) until `cond` holds; an assertion failure after 2 s. */
export async function until(cond: () => boolean, what: string): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > 2000) assert.fail(`never happened: ${what}`);
    await new Promise((r) => setImmediate(r));
  }
}
