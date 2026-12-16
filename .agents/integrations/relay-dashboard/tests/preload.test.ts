import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { keys } from "../client/logic/keys";
import { startPreload } from "../client/logic/preload";
import { controlMutation, epicQuery, overviewQuery, rereadNow } from "../client/logic/queries";
import { REFETCH_MS, refetchInterval } from "../client/logic/refetch";
import { registerRelayClient } from "../client/logic/register";
import type { OverviewOutput } from "../shared/contracts";
import { test } from "node:test";
import { HERE } from "./helpers";

// #46 (ADR 067): C70 (preload from the registration function, R40), C71 (10 s while active, R41) and C89's client half
// (the waited re-read, R41).
// T0 wrote them as expected failures; #46 T2 removed the markers when it landed.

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

test("C70 (R40): startPreload reads overview, every open epic and approvals into the cache, again every 10 s, never overlapping", async () => {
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

test("C70 (R40): background reads nothing, active reads at once, cleanup stops it, and a failed read keeps the previous value", async () => {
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

  // Going to background while running stops the reads; back to active reads one batch at once.
  h.reply["relay.overview"] = async () => OVERVIEW;
  h.reply["relay.epic"] = async (input) => ({ marker: `${input.repo}#${input.issue}` });
  await h.changeState("background");
  const held = h.calls.length;
  await h.advance(60_000);
  assert.equal(h.calls.length, held, "background while running: nothing is read");
  await h.changeState("active");
  assert.equal(h.count("relay.overview"), 4, "back to active: the overview at once");
  assert.equal(h.count("relay.approvals"), 4, "back to active: the approvals at once");
  assert.equal(h.count("relay.epic"), OPEN.length * 3, "back to active: every open epic at once");

  stop();
  const after = h.calls.length;
  await h.advance(60_000);
  await h.changeState("background");
  await h.changeState("active");
  assert.equal(h.calls.length, after, "after cleanup nothing is read");
});

test("C70 (R40): registerRelayClient starts the preload when it registers, and its cleanup stops it", async () => {
  const h = harness();
  const client = { addScreen: () => () => {}, addSidebarHeaderItem: () => () => {}, addSidebarView: () => () => {}, addCommandCenterItem: () => () => {}, rpc: h.deps.rpc };
  const deps: Partial<Deps> = { queryClient: h.queryClient, appState: h.deps.appState, setInterval: h.deps.setInterval, clearInterval: h.deps.clearInterval };
  // Called loosely: the third `deps` parameter and the `rpc` pick are #46's signature (spec seam table), which T2 adds.
  const register = registerRelayClient as unknown as (client: unknown, components: unknown, deps: Partial<Deps>) => () => void;
  const cleanup = register(client, { Screen: () => null, SidebarItem: () => null, SidebarView: () => null }, deps);
  await flush();
  assert.equal(h.count("relay.overview"), 1, "registering starts the preload");
  cleanup();
  await h.advance(60_000);
  assert.equal(h.count("relay.overview"), 1, "the registration cleanup stops the preload");
});

test("C71 (R41): refetchInterval is 10 s while active and off otherwise", () => {
  assert.equal(REFETCH_MS, 10_000);
  // Called loosely: #46's input is { appState } only (the visible flag goes, D66).
  const interval = refetchInterval as unknown as (input: { appState: string }) => number | false;
  assert.equal(interval({ appState: "active" }), 10_000);
  assert.equal(interval({ appState: "background" }), false);
  assert.equal(interval({ appState: "inactive" }), false);
});

test("C128 (R68): a cached overview is stored at once and read again straight away; the second answer replaces it", async () => {
  const h = harness();
  const CACHED = { ...OVERVIEW, cached: true } as OverviewOutput;
  const stored: unknown[] = [];
  h.queryClient.getQueryCache().subscribe((e) => {
    if (e.type === "updated" && e.action.type === "success" && JSON.stringify(e.query.queryKey) === JSON.stringify(keys.overview())) stored.push(e.action.data);
  });
  let finish = () => {};
  h.reply["relay.overview"] = async (input) => {
    if (h.count("relay.overview") === 1) return CACHED;
    assert.deepEqual(input, {}, "the second read is a plain one, not wait");
    await new Promise<void>((r) => (finish = r));
    return OVERVIEW;
  };
  const stop = startPreload(h.deps);
  await flush();
  assert.equal(h.count("relay.overview"), 2, "re-read at once on a cached answer");
  assert.deepEqual(h.queryClient.getQueryData(keys.overview()), CACHED, "the cached one is already on screen");
  assert.equal(h.count("relay.epic"), 0, "the epics wait for the fresh overview");
  finish();
  await flush();
  assert.deepEqual(stored, [CACHED, OVERVIEW]);
  assert.equal(h.count("relay.epic"), OPEN.length);
  await h.advance(10_000);
  assert.equal(h.count("relay.overview"), 3, "a built answer is not re-read");
  stop();
});

test("C128 (R68): the overview query refetches soon while it holds a cached answer, and not otherwise", () => {
  const every = overviewQuery(async () => null).refetchInterval as unknown as (q: { state: { data: unknown; status: string } }) => number | false;
  const cached = { ...OVERVIEW, cached: true };
  assert.equal(typeof every({ state: { data: cached, status: "success" } }), "number");
  assert.ok((every({ state: { data: cached, status: "success" } }) as number) <= 1000);
  assert.equal(every({ state: { data: OVERVIEW, status: "success" } }), false);
  assert.equal(every({ state: { data: undefined, status: "pending" } }), false);
  assert.equal(every({ state: { data: cached, status: "error" } }), false, "a failing rebuild is not retried every 250 ms");
});

test("C71 (R40·R41): the overview query is fresh for 10 s; an epic query polls only when the cached overview does not list it as open", () => {
  const read = async () => null;
  const overview = overviewQuery(read);
  assert.deepEqual(overview.queryKey, keys.overview());
  assert.equal(overview.staleTime, 10_000);
  const [open] = OPEN;
  const closed = OVERVIEW.cards.find((c) => c.issueState !== "OPEN")!;
  const epic = (repo: string, issue: number, cached: OverviewOutput | undefined, appState = "active") =>
    epicQuery(read, { repo, issue, overview: cached, appState });
  assert.deepEqual(epic(open.repo, open.issue, OVERVIEW).queryKey, keys.epic(open.repo, open.issue));
  assert.equal(epic(open.repo, open.issue, OVERVIEW).staleTime, 10_000);
  assert.equal(epic(open.repo, open.issue, OVERVIEW).refetchInterval, false, "an open epic is the preload's: no polling");
  assert.equal(epic(closed.repo, closed.number, OVERVIEW).refetchInterval, 10_000, "a closed epic polls every 10 s while active");
  assert.equal(epic(closed.repo, closed.number, OVERVIEW, "background").refetchInterval, false, "and not in the background");
  assert.equal(epic(open.repo, open.issue, undefined).refetchInterval, 10_000, "no overview cached yet: the epic polls");
});

test("C89 (R41·R42): the waited re-read asks for the overview and the given epic with wait: true even while both are mounted, re-reads the rest, and settles after them", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const [a, b] = OPEN;
  for (const key of [keys.overview(), keys.approvals(), keys.epic(a.repo, a.issue), keys.epic(b.repo, b.issue)]) client.setQueryData(key, "old");
  const calls: unknown[][] = [];
  let finish = () => {};
  const read = {
    overview: (input: unknown) => {
      calls.push(["overview", input]);
      return new Promise<string>((r) => (finish = () => r("new overview")));
    },
    epic: async (input: unknown) => {
      calls.push(["epic", input]);
      return "new epic";
    },
  };
  // The screen mounts both queries; their own queryFn reads without wait, as the components' do.
  const mounted = [keys.overview(), keys.epic(a.repo, a.issue)].map((queryKey) =>
    new QueryObserver(client, {
      queryKey, staleTime: 10_000,
      queryFn: async () => {
        calls.push(["mounted read without wait", queryKey]);
        return "unwaited";
      },
    }).subscribe(() => {}));
  await flush();
  assert.equal(calls.length, 0, "mounting over fresh values reads nothing");
  let settled = false;
  const done = rereadNow(client, read, a).then(() => (settled = true));
  await flush();
  assert.deepEqual(calls, [["overview", { wait: true }], ["epic", { repo: a.repo, issue: a.issue, wait: true }]], "only waited reads, no mounted refetch without wait");
  assert.equal(settled, false, "it settles only after the waited reads (a control stays busy until then)");
  finish();
  await done;
  assert.equal(client.getQueryData(keys.overview()), "new overview");
  assert.equal(client.getQueryData(keys.epic(a.repo, a.issue)), "new epic");
  assert.equal(client.getQueryState(keys.approvals())?.isInvalidated, true, "the approvals re-read");
  assert.equal(client.getQueryState(keys.epic(b.repo, b.issue))?.isInvalidated, true, "another epic re-reads");
  for (const unsubscribe of mounted) unsubscribe();

  calls.length = 0;
  read.overview = async () => {
    calls.push(["overview"]);
    throw new Error("down");
  };
  await rereadNow(client, read, null);
  assert.deepEqual(calls, [["overview"]], "no epic: only the overview is waited for, and a failure does not reject");
  assert.ok(client.getQueryState(keys.overview())?.error, "the failure lands in the overview query's error state");
});

test("C89 (R21·R41): a control's mutation is keyed by its agent, sends its input, and on settling waits for the overview and that control's epic", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const [a] = OPEN;
  const calls: unknown[][] = [];
  let finish = () => {};
  const read = {
    overview: (input: unknown) => {
      calls.push(["overview", input]);
      return new Promise<string>((r) => (finish = () => r("new overview")));
    },
    epic: async (input: unknown) => {
      calls.push(["epic", input]);
      return "new epic";
    },
  };
  const sent: unknown[] = [];
  const options = controlMutation(client, read, async (input: { agentId: string }) => void sent.push(input), "agent-1", a);
  assert.deepEqual(options.mutationKey, keys.control("agent-1"));
  await options.mutationFn({ agentId: "agent-1" });
  assert.deepEqual(sent, [{ agentId: "agent-1" }]);
  let settled = false;
  const done = Promise.resolve(options.onSettled()).then(() => (settled = true));
  await flush();
  assert.deepEqual(calls, [["overview", { wait: true }], ["epic", { repo: a.repo, issue: a.issue, wait: true }]], "the control's epic is waited for");
  assert.equal(settled, false, "onSettled resolves only after the waited reads (the control stays busy)");
  finish();
  await done;
  assert.equal(client.getQueryData(keys.epic(a.repo, a.issue)), "new epic");
});
