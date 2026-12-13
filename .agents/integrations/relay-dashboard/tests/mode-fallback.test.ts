import assert from "node:assert/strict";
import { test } from "node:test";
import { controlResult, type ControlResult } from "../shared/control-contracts";
import { ControlWorld, ENVELOPE, ISSUE, LAST, NEXT, NOW, OWNER, PROVIDERS, REPO, TITLE, setupControl } from "./control-world";
import { MIN } from "./helpers";

// 2026-12-14 revision 「mode 대체」 (spec R158, R152; C316). Paseo `run` without `--mode` opens a claude session in
// `default` (Always Ask), so a launch with no inheritable mode passes the provider's `defaultMode` from `provider ls`.

const FALLBACK = "acceptEdits"; // differs from every mode the fixtures can inherit, so `--mode acceptEdits` can only be R158 ②
const PROMPT = `이어서 하자 — #${ISSUE} ${TITLE}. 첫 행동: ${NEXT}\n${ENVELOPE}`;

const accepted = (r: ControlResult) => assert.equal(controlResult.parse(r).status, "accepted", JSON.stringify(r));
/** `provider ls` with claude's entry given `defaultMode` (absent when undefined) and pi kept mode-less. */
const providers = (defaultMode?: unknown, pi: Record<string, unknown> = {}) => [
  { ...PROVIDERS[0], ...(defaultMode === undefined ? {} : { defaultMode }) },
  { ...PROVIDERS[1], ...pi },
];
/** The `--mode` value of the one `run`, or null when it has none. */
function modeOf(s: ReturnType<typeof setupControl>): string | null {
  const runs = s.ran("run");
  assert.equal(runs.length, 1);
  const at = runs[0].args.indexOf("--mode");
  return at < 0 ? null : runs[0].args[at + 1];
}

/** An issue with no session of its epic (a session-less resume), `provider ls` as given. */
function noSession(list: unknown[]) {
  const world = new ControlWorld();
  world.sessions = [{ id: OWNER, alive: true, created: NOW - 20 * MIN }];
  world.providers = list;
  return setupControl(world);
}
const resumeNone = (extra: Record<string, unknown> = {}) => ({
  repo: REPO, issue: ISSUE, lastAgentId: null, expectedNext: NEXT, prompt: PROMPT, provider: "claude", model: null, mode: null, thinking: null, ...extra,
});
/** The default world: the chain's last session is archived with `Mode: auto` and no other listed mode. */
function chained(list: unknown[]) {
  const world = new ControlWorld();
  world.providers = list;
  return setupControl(world);
}
const resumeLast = (extra: Record<string, unknown> = {}) => ({
  repo: REPO, issue: ISSUE, lastAgentId: LAST, expectedNext: NEXT, prompt: PROMPT, provider: "claude", model: null, mode: "auto", thinking: null, ...extra,
});

test("C316 ⓐ (R158 ②): a session-less resume passes the provider's defaultMode", async () => {
  const s = noSession(providers(FALLBACK));
  accepted(await s.control.resume(resumeNone()));
  assert.equal(modeOf(s), FALLBACK);
});

test("C316 ⓑ (R158 ②, R152): a new issue passes the provider's defaultMode", async () => {
  const world = new ControlWorld();
  world.providers = providers(FALLBACK);
  const s = setupControl(world);
  accepted(await s.control.issueCreate({ repo: REPO, text: "할 일", provider: "claude", model: null }));
  assert.equal(modeOf(s), FALLBACK);
});

test("C316 ⓒ (R158 ①): an inheritable mode wins over defaultMode", async () => {
  const s = chained(providers(FALLBACK));
  accepted(await s.control.resume(resumeLast()));
  assert.equal(modeOf(s), "auto");
});

test("C316 ⓓ (R158 ①→②): a requested mode outside the reference session's list falls back to defaultMode", async () => {
  for (const mode of ["bypassPermissions", null]) {
    const s = chained(providers(FALLBACK));
    accepted(await s.control.resume(resumeLast({ mode })));
    assert.equal(modeOf(s), FALLBACK, String(mode));
  }
});

test("C316 ⓔ (R158 ②): a provider that registers no modes gets no --mode even with a defaultMode", async () => {
  const s = noSession(providers(FALLBACK, { defaultMode: "auto" }));
  accepted(await s.control.resume(resumeNone({ provider: "pi" })));
  assert.equal(modeOf(s), null);
});

test("C316 ⓕ (R158 ②③): a missing, null or malformed defaultMode gives no --mode", async () => {
  const cases: [string, unknown][] = [
    ["absent", undefined], ["null", null], ["empty", ""], ["not a string", 3],
    ["URL (copilot's measured value)", "https://agentclientprotocol.com/protocol/session-modes#agent"], ["flag-like", "-x"],
  ];
  for (const [name, value] of cases) {
    const s = noSession(providers(value));
    accepted(await s.control.resume(resumeNone()));
    assert.equal(modeOf(s), null, name);
  }
});
