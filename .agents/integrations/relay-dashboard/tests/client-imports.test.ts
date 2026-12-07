import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { PLUGIN_DIR } from "./helpers";

// T6 client bundle boundary (spec R1, C19).

const ENTRY = join(PLUGIN_DIR, "index.client.tsx");
const CLIENT = join(PLUGIN_DIR, "client");
const ALLOWED = new Set(["@getpaseo/plugin", "@getpaseo/plugin/client", "@getpaseo/plugin/client/ui", "react", "react-native", "@tanstack/react-query", "zod"]);
const RENDERER = /^(react|react-native|@tanstack\/react-query|@getpaseo\/plugin\/client.*)$/;

function tsc(...args: string[]) {
  return spawnSync(process.execPath, [join(PLUGIN_DIR, "node_modules/typescript/bin/tsc"), "-p", join(PLUGIN_DIR, "tsconfig.json"), ...args], {
    cwd: PLUGIN_DIR, encoding: "utf8",
  });
}

function sources(): string[] {
  const files = [ENTRY];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(name)) files.push(p);
    }
  };
  walk(CLIENT);
  return files;
}

/** Every module specifier in a source, with whether the statement is type-only. */
function imports(source: string): { spec: string; typeOnly: boolean }[] {
  const out: { spec: string; typeOnly: boolean }[] = [];
  for (const m of source.matchAll(/(?:^|[\n;])\s*(import|export)\s+(type\s+)?[^"';]*?\bfrom\s*["']([^"']+)["']/g)) {
    out.push({ spec: m[3], typeOnly: Boolean(m[2]) });
  }
  for (const m of source.matchAll(/(?:^|[\n;])\s*import\s*["']([^"']+)["']/g)) out.push({ spec: m[1], typeOnly: false });
  for (const m of source.matchAll(/\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g)) out.push({ spec: m[1], typeOnly: false });
  return out;
}

test("C19 typecheck passes and covers index.client.tsx", () => {
  assert.ok(existsSync(ENTRY), "index.client.tsx exists");
  const check = tsc("--noEmit");
  assert.equal(check.status, 0, check.stdout + check.stderr);
  const list = tsc("--listFilesOnly");
  assert.equal(list.status, 0, list.stderr);
  assert.ok(list.stdout.split("\n").some((l) => resolve(l.trim()) === ENTRY), "tsc file list includes index.client.tsx");
});

test("C19 client imports stay in the allowlist and client/logic stays renderer-free", () => {
  assert.ok(existsSync(ENTRY), "index.client.tsx exists");
  const files = sources();
  assert.ok(files.some((f) => f.endsWith(".tsx") && f !== ENTRY), "client components exist");
  for (const file of files) {
    const inLogic = file.startsWith(join(CLIENT, "logic") + sep);
    for (const { spec, typeOnly } of imports(readFileSync(file, "utf8"))) {
      const where = `${relative(PLUGIN_DIR, file)}: ${spec}`;
      if (spec.startsWith(".")) {
        const target = relative(PLUGIN_DIR, resolve(dirname(file), spec));
        assert.ok(target.startsWith(`client${sep}`) || target.startsWith(`shared${sep}`), where);
      } else {
        assert.ok(ALLOWED.has(spec), where);
        if (inLogic) assert.ok(typeOnly || !RENDERER.test(spec), `value import of a renderer module in client/logic — ${where}`);
      }
    }
  }
});

test("C310 (R156 ⑤): the client's @getpaseo/plugin import subpaths are exactly the three the daemon bundler accepted before the dropdown", () => {
  const used = new Set<string>();
  for (const file of sources()) for (const { spec } of imports(readFileSync(file, "utf8"))) if (spec.startsWith("@getpaseo/plugin")) used.add(spec);
  assert.deepEqual([...used].sort(), ["@getpaseo/plugin", "@getpaseo/plugin/client", "@getpaseo/plugin/client/ui"]);
});
