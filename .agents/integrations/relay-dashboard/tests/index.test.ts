import assert from "node:assert/strict";
import { test } from "node:test";
import contribute from "../index.server";
import { approvalsRpc, epicRpc, overviewRpc } from "../shared/contracts";
import { relaySettings } from "../shared/settings";

test("R2·R21: the server entry registers the settings and the three read RPCs, nothing else", async () => {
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
  assert.deepEqual([...handled.keys()], [overviewRpc.name, epicRpc.name, approvalsRpc.name]);
  // Invalid stored settings read as empty; overview then needs settings and runs nothing.
  const out = overviewRpc.output.parse(await handled.get(overviewRpc.name)!({}, {}));
  assert.ok(out.repos.state === "unknown" && out.repos.reason === "설정 필요");
});
