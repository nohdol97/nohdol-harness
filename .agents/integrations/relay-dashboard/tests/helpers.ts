import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Runner, WindowsProcess } from "../server/executor";
import { NotImplementedError } from "../shared/not-implemented";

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

/** A temporary harness root that passes the R3 check, with optional pause markers and pending records. */
export function harnessRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "relay-root-하네스-"));
  mkdirSync(join(root, ".agents/hooks"), { recursive: true });
  writeFileSync(join(root, "AGENTS.md"), "# root\n");
  writeFileSync(join(root, ".agents/hooks/session-handoff.py"), "# stub\n");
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

/**
 * The body of an expected-failure test (ADR 067 T0): resolves only when `fn` fails at an assertion or a
 * stub's NotImplementedError, rethrows any other error, and fails once `fn` passes.
 */
export async function runExpectedFailure(name: string, fn: () => unknown | Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof assert.AssertionError || e instanceof NotImplementedError) return;
    throw e;
  }
  assert.fail(`${name}: now passes — remove marker`);
}

/** A test that must fail until its task lands; RELAY_T0_RUNXFAIL=1 registers it unmarked (like pytest --runxfail). */
export function expectedFailure(name: string, fn: () => unknown | Promise<unknown>): void {
  if (process.env.RELAY_T0_RUNXFAIL === "1") test(name, async () => { await fn(); });
  else test(name, () => runExpectedFailure(name, fn));
}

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
export function onWindows<T>(body: (bin: string) => Promise<T>, names = ["gh.exe", "paseo.cmd", "py.exe"], keys = { path: "PATH", pathext: "PATHEXT" }): Promise<T> {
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
