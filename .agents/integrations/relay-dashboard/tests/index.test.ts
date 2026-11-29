import assert from "node:assert/strict";
import { test } from "node:test";
import contribute from "../index.server";
import type { Control } from "../server/control";
import { registerHandlers } from "../server/handlers";
import { approvalsRpc, epicRpc, overviewRpc } from "../shared/contracts";
import { controlRpcs } from "../shared/control-contracts";
import { relaySettings } from "../shared/settings";

test("R2·R21: the server entry registers the settings and the three read RPCs and the thirteen control RPCs, nothing else", async () => {
  const handled = new Map<string, (input: unknown, ctx: unknown) => unknown>();
  const registered: unknown[] = [];
  const server = {
    registerSettings: (definition: unknown) => {
      registered.push(definition);
      return { read: async () => ({ status: "invalid", revision: "1", error: "x" }), subscribe: () => () => {} };
    },
    handle: (contract: { name: string }, handler: (input: unknown, ctx: unknown) => unknown) => handled.set(contract.name, handler),
  };
  const cleanup = contribute(server as any);
  assert.equal(typeof cleanup, "function");
  assert.deepEqual(registered, [relaySettings]);
  assert.deepEqual([...handled.keys()], [overviewRpc.name, epicRpc.name, approvalsRpc.name, ...controlRpcs.map((c) => c.name)]);
  // Invalid stored settings read as empty; overview then needs settings and runs nothing.
  const out = overviewRpc.output.parse(await handled.get(overviewRpc.name)!({}, {}));
  assert.ok(out.repos.state === "unknown" && out.repos.reason === "설정 필요");
});

test("R21: each control RPC reaches its own control method with its input", async () => {
  const methods: Record<string, keyof Control> = {
    "relay.resume-preview": "resumePreview", "relay.resume": "resume", "relay.message": "message", "relay.stop-now": "stopNow",
    "relay.pause-after-task": "pauseAfterTask", "relay.cancel-pause": "cancelPause", "relay.approve": "approve", "relay.reject": "reject",
    "relay.answer": "answer", "relay.recheck": "recheck", "relay.close-record": "closeRecord",
    "relay.parallel-preview": "parallelPreview", "relay.parallel": "parallel",
  };
  const calls: [string, unknown][] = [];
  const control = Object.fromEntries(Object.values(methods).map((m) => [m, async (input: unknown) => {
    calls.push([m, input]);
    return m;
  }])) as unknown as Control;
  const handled = new Map<string, (input: unknown, ctx: unknown) => unknown>();
  registerHandlers({ handle: ((contract: { name: string }, handler: any) => handled.set(contract.name, handler)) as any }, { service: {} as any, control });
  for (const [name, method] of Object.entries(methods)) {
    const input = { probe: name };
    calls.length = 0;
    assert.equal(await handled.get(name)!(input, {}), method, name);
    assert.deepEqual(calls, [[method, input]], name);
  }
});

test("U7·R3: the entry loads as Paseo 0.18.1 loads it — esbuild cjs bundle evaluated as a factory, where import.meta.url is undefined", async () => {
  const { build } = await import("esbuild");
  const { createRequire } = await import("node:module");
  const { fileURLToPath } = await import("node:url");
  const entry = fileURLToPath(new URL("../index.server.ts", import.meta.url));
  // Same options as @getpaseo/server 0.18.1 plugins/compiler-build.js compileTarget(server) and wrapCommonJsBundle.
  const result = await build({
    entryPoints: [entry], bundle: true, format: "cjs", platform: "node", target: "node20",
    external: ["@getpaseo/plugin", "@getpaseo/plugin/*", "zod"], logLevel: "silent", write: false,
  });
  const factory = (0, eval)(`(function(require) {\nconst module = { exports: {} };\nconst exports = module.exports;\n${result.outputFiles[0].text}\nreturn module.exports;\n})`);
  const setup = factory(createRequire(import.meta.url)).default;
  const handled = new Map<string, (input: unknown, ctx: unknown) => unknown>();
  const server = {
    registerSettings: () => ({ read: async () => ({ status: "ready", revision: "1", values: {} }), subscribe: () => () => {} }),
    handle: (contract: { name: string }, handler: (input: unknown, ctx: unknown) => unknown) => handled.set(contract.name, handler),
  };
  assert.equal(typeof setup(server), "function");
  // No module location in the bundle, so an empty harnessRoot has no default (spec R3, U7 observed in T8a).
  const out = overviewRpc.output.parse(await handled.get(overviewRpc.name)!({}, {}));
  assert.ok(out.repos.state === "unknown" && out.repos.reason === "설정 필요", JSON.stringify(out.repos));
});
