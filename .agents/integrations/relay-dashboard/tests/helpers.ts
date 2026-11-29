import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Runner } from "../server/executor";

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
