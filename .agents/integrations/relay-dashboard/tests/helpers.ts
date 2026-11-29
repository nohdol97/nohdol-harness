import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Runner } from "../server/executor";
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
