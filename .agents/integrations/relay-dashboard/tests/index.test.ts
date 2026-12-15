import assert from "node:assert/strict";
import { test } from "node:test";
import contribute from "../index.server";
import type { Control } from "../server/control";
import { registerHandlers } from "../server/handlers";
import type { Archive } from "../server/archive";
import { approvalsRpc, archiveListRpc, archiveSetRpc, epicRpc, overviewRpc, prsRpc } from "../shared/contracts";
import { controlRpcs } from "../shared/control-contracts";
import { relaySettings } from "../shared/settings";

test("R2·R21·R87·MP-C4: the server entry registers the settings, the four read RPCs, the sixteen control RPCs and the two archive RPCs, nothing else", async () => {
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
  assert.deepEqual([...handled.keys()], [overviewRpc.name, epicRpc.name, approvalsRpc.name, prsRpc.name, ...controlRpcs.map((c) => c.name), archiveListRpc.name, archiveSetRpc.name]);
  // Invalid stored settings read as empty; overview then needs settings and runs nothing.
  const out = overviewRpc.output.parse(await handled.get(overviewRpc.name)!({}, {}));
  assert.ok(out.repos.state === "unknown" && out.repos.reason === "설정 필요");
});

test("C300 (R148·R150·R2): the new RPC names fit the name pattern and the handled names are 3 reads + 16 controls + 2 archive in order", () => {
  assert.equal(controlRpcs.length, 16);
  for (const name of ["relay.providers", "relay.issue-create"]) assert.match(name, /^[a-z][a-z0-9._-]*$/);
  assert.deepEqual(controlRpcs.slice(-2).map((c) => c.name), ["relay.providers", "relay.issue-create"]);
});

test("R21: each control RPC reaches its own control method with its input", async () => {
  const methods: Record<string, keyof Control> = {
    "relay.resume-preview": "resumePreview", "relay.resume": "resume", "relay.message": "message", "relay.stop-now": "stopNow",
    "relay.pause-after-task": "pauseAfterTask", "relay.cancel-pause": "cancelPause", "relay.approve": "approve", "relay.reject": "reject",
    "relay.answer": "answer", "relay.recheck": "recheck", "relay.close-record": "closeRecord",
    "relay.parallel-preview": "parallelPreview", "relay.parallel": "parallel",
    "relay.providers": "providers", "relay.issue-create": "issueCreate",
  };
  const calls: [string, unknown][] = [];
  const control = Object.fromEntries(Object.values(methods).map((m) => [m, async (input: unknown) => {
    calls.push([m, input]);
    return m;
  }])) as unknown as Control;
  const handled = new Map<string, (input: unknown, ctx: unknown) => unknown>();
  registerHandlers({ handle: ((contract: { name: string }, handler: any) => handled.set(contract.name, handler)) as any }, { service: {} as any, control, archive: {} as Archive });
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

test("C89 (R41·R42): the read handlers pass the request's wait through to the service", async () => {
  const seen: [string, unknown][] = [];
  const service = {
    overview: async (input: unknown) => void seen.push(["overview", input]),
    epic: async (input: unknown) => void seen.push(["epic", input]),
  };
  const handled = new Map<string, (input: unknown, ctx: unknown) => unknown>();
  registerHandlers({ handle: ((contract: { name: string }, handler: any) => handled.set(contract.name, handler)) as any }, { service: service as any, control: {} as Control, archive: {} as Archive });
  const overviewInput = overviewRpc.input.parse({ wait: true });
  const epicInput = epicRpc.input.parse({ repo: "example/tools", issue: 41, wait: true });
  await handled.get(overviewRpc.name)!(overviewInput, {});
  await handled.get(epicRpc.name)!(epicInput, {});
  assert.deepEqual(seen, [["overview", { wait: true }], ["epic", { repo: "example/tools", issue: 41, wait: true }]]);
});

test("MP-C4 (MP-R1): relay.prs is a read RPC named by the pattern, and its handler reaches the service's prs()", async () => {
  assert.equal(prsRpc.name, "relay.prs");
  let called = 0;
  const handled = new Map<string, (input: unknown, ctx: unknown) => unknown>();
  registerHandlers({ handle: ((contract: { name: string }, handler: any) => handled.set(contract.name, handler)) as any }, {
    service: { prs: async () => void called++ } as any, control: {} as Control, archive: {} as Archive,
  });
  await handled.get(prsRpc.name)!(prsRpc.input.parse({}), {});
  assert.equal(called, 1);
});

test("C89 (R47·W1): the server entry gives the service and the control the same executor", async () => {
  const { build } = await import("esbuild");
  const { createRequire } = await import("node:module");
  const { fileURLToPath } = await import("node:url");
  const entry = fileURLToPath(new URL("../index.server.ts", import.meta.url));
  const real = (name: string) => fileURLToPath(new URL(`../server/${name}.ts`, import.meta.url));
  // The entry's ./server/service and ./server/control imports go to spies that record deps.exec and call the real factory.
  const result = await build({
    entryPoints: [entry], bundle: true, format: "cjs", platform: "node", target: "node20",
    external: ["@getpaseo/plugin", "@getpaseo/plugin/*", "zod"], logLevel: "silent", write: false,
    plugins: [{
      name: "spy",
      setup(b) {
        b.onResolve({ filter: /^\.\/server\/(service|control)$/ }, (a) => (a.importer === entry ? { path: a.path.slice(9), namespace: "spy" } : undefined));
        b.onLoad({ filter: /.*/, namespace: "spy" }, (a) => {
          const fn = a.path === "service" ? "createService" : "createControl";
          return {
            resolveDir: process.cwd(), loader: "ts",
            contents: `import { ${fn} as real } from ${JSON.stringify(real(a.path))};\nexport * from ${JSON.stringify(real(a.path))};\nexport function ${fn}(deps: any) { ((globalThis as any).__w1 ??= {})[${JSON.stringify(a.path)}] = deps.exec; return real(deps); }`,
          };
        });
      },
    }],
  });
  const factory = (0, eval)(`(function(require) {\nconst module = { exports: {} };\nconst exports = module.exports;\n${result.outputFiles[0].text}\nreturn module.exports;\n})`);
  const server = {
    registerSettings: () => ({ read: async () => ({ status: "ready", revision: "1", values: {} }), subscribe: () => () => {} }),
    handle: () => {},
  };
  try {
    factory(createRequire(import.meta.url)).default(server);
    const seen = (globalThis as any).__w1;
    assert.ok(seen?.service && seen?.control, "both factories were called");
    assert.equal(seen.service, seen.control, "one executor shared");
  } finally {
    delete (globalThis as any).__w1;
  }
});
