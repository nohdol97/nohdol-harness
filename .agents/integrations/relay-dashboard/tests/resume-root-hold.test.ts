import assert from "node:assert/strict";
import { test } from "node:test";
import { controlResult, type ControlResult } from "../shared/control-contracts";
import { ControlWorld, ENVELOPE, EPIC, ISSUE, LAST, NEXT, NOW, OWNER, REPO, TITLE, setupControl } from "./control-world";
import { MIN } from "./helpers";

// R157 (C314): what the retired register shared with a session-less resume stays — the 2-minute root hold and the `epic:` lock (R55, D91, R14).

const FLUSH = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const early = <T>(p: Promise<T>): Promise<T> => {
  p.catch(() => {});
  return p;
};
const rejected = (r: ControlResult, reason: string) => {
  assert.equal(controlResult.parse(r).status, "rejected", JSON.stringify(r));
  assert.equal(r.status === "rejected" && r.reason, reason);
};
const accepted = (r: ControlResult) => {
  assert.equal(controlResult.parse(r).status, "accepted", JSON.stringify(r));
};
const failed = (r: ControlResult) => assert.equal(controlResult.parse(r).status, "failed", JSON.stringify(r));

const resumeNone = (extra: Record<string, unknown> = {}) => ({
  repo: REPO, issue: ISSUE, lastAgentId: null, expectedNext: NEXT, prompt: `이어서 하자 — #${ISSUE} ${TITLE}. 첫 행동: ${NEXT}\n${ENVELOPE}`,
  provider: "claude", model: null, mode: null, thinking: null, ...extra,
});

/** An issue with no session of its epic: the case a session-less resume starts. */
function noSession() {
  const world = new ControlWorld();
  world.sessions = [{ id: OWNER, alive: true, created: NOW - 20 * MIN }];
  return setupControl(world);
}

test("C314 (R55·R14): two session-less resumes of one issue at once — the second is busy on the `epic:` lock and one session starts", { timeout: 5000 }, async () => {
  const s = noSession();
  let release = () => {};
  s.world.runGate = new Promise<void>((r) => (release = r));
  const first = early(s.control.resume(resumeNone()));
  const second = early(s.control.resume(resumeNone()));
  await FLUSH();
  try {
    rejected(await second, "busy");
  } finally {
    release();
  }
  accepted(await first);
  assert.equal(s.ran("run").length, 1);
});

test("C314 (R55): after an accepted session-less resume, ls still empty — a second one is has-session and starts nothing", async () => {
  const s = noSession();
  accepted(await s.control.resume(resumeNone()));
  rejected(await s.control.resume(resumeNone()), "has-session");
  assert.equal(s.ran("run").length, 1);
});

for (const [name, reply] of [["timed out", { fail: "timeout" }], ["exited 0 without a readable id", { status: "running" }]] as const) {
  test(`C314 (R55): a session-less resume whose run ${name} still holds the issue`, async () => {
    const s = noSession();
    s.world.runReply = reply;
    await s.control.resume(resumeNone());
    s.world.runReply = null;
    rejected(await s.control.resume(resumeNone()), "has-session");
    assert.equal(s.ran("run").length, 1);
  });
}

test("C314 (R55): a run that exits non-zero holds nothing — the session-less resume can be sent again", async () => {
  const s = noSession();
  s.world.runReply = { exitCode: 1 };
  failed(await s.control.resume(resumeNone()));
  s.world.runReply = null;
  accepted(await s.control.resume(resumeNone()));
  assert.equal(s.ran("run").length, 2);
});

test("C314 (R55): a resume from an existing last session holds nothing, and the hold of a session-less one ends after 2 minutes", async () => {
  const from = new ControlWorld();
  const kept = setupControl(from);
  accepted(await kept.control.resume(resumeNone({ lastAgentId: LAST })));
  from.sessions = from.sessions.filter((x) => x.epic !== EPIC);
  accepted(await kept.control.resume(resumeNone()));
  const s = noSession();
  accepted(await s.control.resume(resumeNone()));
  s.world.clock += 119_000;
  rejected(await s.control.resume(resumeNone()), "has-session");
  s.world.clock += 2_000;
  accepted(await s.control.resume(resumeNone()));
});
