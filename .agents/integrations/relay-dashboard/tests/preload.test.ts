import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { keys } from "../client/logic/keys";
import { startPreload } from "../client/logic/preload";
import { REFETCH_MS, refetchInterval } from "../client/logic/refetch";
import { registerRelayClient } from "../client/logic/register";
import type { OverviewOutput } from "../shared/contracts";
import { HERE, expectedFailure } from "./helpers";

// #46 T0 scaffold (ADR 067): C70 (preload from the registration function, R40) and C71 (10 s while active, R41).
// Expected failures until #46 T2 lands.

const UI = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as { data: { overview: OverviewOutput; approvals: unknown; epics: Record<string, unknown> } };
const OVERVIEW = UI.data.overview;
const OPEN = OVERVIEW.cards.filter((c) => c.issueState === "OPEN").map((c) => ({ repo: c.repo, issue: c.number }));
const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

type Deps = Parameters<typeof startPreload>[0];

/** A fake rpc, a real QueryClient, fake timers and a fake AppState; `advance` fires due interval callbacks. */
function harness(appState = "active") {
  const calls: { name: string; input: unknown }[] = [];
  const reply: Record<string, (input: any) => Promise<unknown>> = {
    "relay.overview": async () => OVERVIEW,
    "relay.approvals": async () => UI.data.approvals,
    "relay.epic": async (input) => ({ marker: `${input.repo}#${input.issue}` }),
  };
  const rpc = ((contract: { name: string }, input: unknown) => {
    calls.push({ name: contract.name, input });
    return reply[contract.name](input);
  }) as unknown as Deps["rpc"];
  const timers = new Map<number, { fn: () => void; ms: number; due: number }>();
  let clock = 0;
  let seq = 0;
  const setIntervalFake = ((fn: () => void, ms: number) => {
    const id = ++seq;
    timers.set(id, { fn, ms, due: clock + ms });
    return id;
  }) as unknown as typeof setInterval;
  const clearIntervalFake = ((id: number) => void timers.delete(id)) as unknown as typeof clearInterval;
  const listeners = new Set<(s: string) => void>();
  const app = {
    currentState: appState,
    addEventListener: (_type: "change", fn: (s: string) => void) => {
      listeners.add(fn);
      return { remove: () => void listeners.delete(fn) };
    },
  };
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  async function advance(ms: number) {
    const end = clock + ms;
    for (;;) {
      const next = [...timers.values()].filter((t) => t.due <= end).sort((a, b) => a.due - b.due)[0];
      if (!next) break;
      clock = next.due;
      next.due += next.ms;
      next.fn();
      await flush();
    }
    clock = end;
    await flush();
  }
  const changeState = async (s: string) => {
    app.currentState = s;
    for (const fn of [...listeners]) fn(s);
    await flush();
  };
  const deps: Deps = { rpc, queryClient, appState: app, setInterval: setIntervalFake, clearInterval: clearIntervalFake };
  const count = (name: string) => calls.filter((c) => c.name === name).length;
  return { deps, calls, reply, count, advance, changeState, queryClient };
}

function assertOneBatch(h: ReturnType<typeof harness>, n: number) {
  assert.equal(h.count("relay.overview"), n, `relay.overview ×${n}`);
  assert.equal(h.count("relay.approvals"), n, `relay.approvals ×${n}`);
  const epics = h.calls.filter((c) => c.name === "relay.epic").map((c) => c.input);
  assert.equal(epics.length, OPEN.length * n, `relay.epic once per open card ×${n}`);
  for (const key of OPEN) assert.equal(epics.filter((e) => JSON.stringify(e) === JSON.stringify(key)).length, n, `relay.epic ${key.repo}#${key.issue}`);
}

expectedFailure("C70 (R40): startPreload reads overview, every open epic and approvals into the cache, again every 10 s, never overlapping", async () => {
  assert.ok(OPEN.length >= 2 && OPEN.length < OVERVIEW.cards.length, "fixture: some open and some closed cards");
  const h = harness();
  const stop = startPreload(h.deps);
  await flush();
  assertOneBatch(h, 1);
  assert.deepEqual(h.queryClient.getQueryData(keys.overview()), OVERVIEW);
  assert.deepEqual(h.queryClient.getQueryData(keys.approvals()), UI.data.approvals);
  for (const { repo, issue } of OPEN) assert.deepEqual(h.queryClient.getQueryData(keys.epic(repo, issue)), { marker: `${repo}#${issue}` });

  await h.advance(9_999);
  assertOneBatch(h, 1);
  await h.advance(1);
  assertOneBatch(h, 2);

  // A batch still running when the next period comes is not started again.
  let finish = () => {};
  h.reply["relay.overview"] = () => new Promise((r) => (finish = () => r(OVERVIEW)));
  await h.advance(10_000);
  assert.equal(h.count("relay.overview"), 3);
  await h.advance(30_000);
  assert.equal(h.count("relay.overview"), 3, "no overlapping batch");
  finish();
  await flush();
  assert.equal(h.count("relay.epic"), OPEN.length * 3, "the held batch finishes its epics");
  stop();
});

expectedFailure("C70 (R40): background reads nothing, active reads at once, cleanup stops it, and a failed read keeps the previous value", async () => {
  const h = harness("background");
  const stop = startPreload(h.deps);
  await flush();
  await h.advance(60_000);
  assert.equal(h.calls.length, 0, "background: nothing is read");
  await h.changeState("active");
  assertOneBatch(h, 1);

  const [first] = OPEN;
  const down = async () => {
    throw new Error("down");
  };
  h.reply["relay.epic"] = down;
  await h.advance(10_000);
  assert.equal(h.count("relay.epic"), OPEN.length * 2, "the next batch read the epics");
  assert.deepEqual(h.queryClient.getQueryData(keys.epic(first.repo, first.issue)), { marker: `${first.repo}#${first.issue}` }, "a failed epic read keeps the previous value");
  h.reply["relay.overview"] = down;
  await h.advance(10_000);
  assert.equal(h.count("relay.overview"), 3, "the batch after ran");
  assert.deepEqual(h.queryClient.getQueryData(keys.overview()), OVERVIEW, "a failed overview read keeps the previous value");

  stop();
  const after = h.calls.length;
  await h.advance(60_000);
  await h.changeState("background");
  await h.changeState("active");
  assert.equal(h.calls.length, after, "after cleanup nothing is read");
});

expectedFailure("C70 (R40): registerRelayClient starts the preload when it registers, and its cleanup stops it", async () => {
  const h = harness();
  const client = { addScreen: () => () => {}, addSidebarHeaderItem: () => () => {}, addCommandCenterItem: () => () => {}, rpc: h.deps.rpc };
  const deps: Partial<Deps> = { queryClient: h.queryClient, appState: h.deps.appState, setInterval: h.deps.setInterval, clearInterval: h.deps.clearInterval };
  // Called loosely: the third `deps` parameter and the `rpc` pick are #46's signature (spec seam table), which T2 adds.
  const register = registerRelayClient as unknown as (client: unknown, components: unknown, deps: Partial<Deps>) => () => void;
  const cleanup = register(client, { Screen: () => null, SidebarItem: () => null }, deps);
  await flush();
  assert.equal(h.count("relay.overview"), 1, "registering starts the preload");
  cleanup();
  await h.advance(60_000);
  assert.equal(h.count("relay.overview"), 1, "the registration cleanup stops the preload");
});

expectedFailure("C71 (R41): refetchInterval is 10 s while active and off otherwise", () => {
  assert.equal(REFETCH_MS, 10_000);
  // Called loosely: #46's input is { appState } only (the visible flag goes, D66).
  const interval = refetchInterval as unknown as (input: { appState: string }) => number | false;
  assert.equal(interval({ appState: "active" }), 10_000);
  assert.equal(interval({ appState: "background" }), false);
  assert.equal(interval({ appState: "inactive" }), false);
});
