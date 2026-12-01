import assert from "node:assert/strict";
import { test } from "node:test";
import { windowsCommandLine } from "../server/windows-command";
import { controlArgv, createExecutor, READ_KINDS, readArgv } from "../server/executor";
import { providerModelsOutput, controlResult, resumeInput as resumeContract, controlRpcs, providerModelsRpc, registerPreviewOutput, type ControlResult } from "../shared/control-contracts";
import { ControlWorld, ENVELOPE, ISSUE, LAST, MODELS, NEXT, REPO, TITLE, setupControl } from "./control-world";
import { fakeRunner } from "./helpers";
import { RegisterWorld, previewOf, registerInputFrom, setupRegister } from "./register-world";

// R124 server side: the model list read (C218–C220), the model check before run (C221–C224).

const TOOLS = { paseoCli: "paseo", harnessRoot: "/h" };
const ID = MODELS[0].id as string;
const rejected = (r: ControlResult, reason: string) => {
  assert.equal(controlResult.parse(r).status, "rejected", JSON.stringify(r));
  assert.equal(r.status === "rejected" && r.reason, reason);
};
const failedResult = (r: ControlResult) => assert.equal(controlResult.parse(r).status, "failed", JSON.stringify(r));
const modelsReads = (calls: { args: string[] }[]) => calls.filter((c) => c.args[0] === "provider" && c.args[1] === "models");

test("C218 (R124·R20): provider-models is a read kind with the fixed argv, and an unsafe provider is refused without running", async () => {
  assert.ok((READ_KINDS as readonly string[]).includes("paseo-provider-models"));
  assert.deepEqual(readArgv({ kind: "paseo-provider-models", provider: "claude" }, TOOLS), { command: "paseo", args: ["provider", "models", "claude", "--json"] });
  const { run, calls } = fakeRunner(() => "[]");
  const exec = createExecutor(run);
  for (const provider of ["-x", "--json", "a b", "$(id)", "a;b", "a/b", ""]) {
    assert.deepEqual(await exec({ kind: "paseo-provider-models", provider }, TOOLS), { ok: false, error: "rejected", exitCode: null, stdout: "" }, provider);
  }
  assert.equal(calls.length, 0);
  assert.equal((await exec({ kind: "paseo-provider-models", provider: "codex" }, TOOLS)).ok, true);
  assert.deepEqual(calls.map((c) => c.args), [["provider", "models", "codex", "--json"]]);
});

test("C219 (R124): relay.provider-models lists the measured models as { id, label } in order and is a registered RPC", async () => {
  assert.ok(controlRpcs.some((r) => r.name === providerModelsRpc.name));
  const s = setupControl();
  const out = providerModelsOutput.parse(await s.control.providerModels({ provider: "claude" }));
  assert.equal(out.known, true);
  assert.deepEqual(out.models, MODELS.map((m) => ({ id: m.id, label: m.model })));
  assert.deepEqual(modelsReads(s.calls).map((c) => c.args), [["provider", "models", "claude", "--json"]]);
});

test("C220 (R124): a provider outside provider ls is not read; a failed or malformed read is known:false with no models", async () => {
  const s = setupControl();
  assert.deepEqual(providerModelsOutput.parse(await s.control.providerModels({ provider: "codex" })), { known: false, models: [] });
  assert.equal(modelsReads(s.calls).length, 0, "no provider models run for a provider outside the list");
  assert.deepEqual(providerModelsOutput.parse(await s.control.providerModels({ provider: "--json" })), { known: false, models: [] });
  assert.equal(modelsReads(s.calls).length, 0);
  const failing = setupControl();
  failing.world.models.claude = undefined as never;
  assert.deepEqual(providerModelsOutput.parse(await failing.control.providerModels({ provider: "claude" })), { known: false, models: [] });
  const malformed = setupControl();
  malformed.world.models.claude = [{ nope: 1 }];
  assert.deepEqual(providerModelsOutput.parse(await malformed.control.providerModels({ provider: "claude" })), { known: false, models: [] });
});

// ---- the check before run (C221–C224) ----

const resumeInput = (extra: Record<string, unknown> = {}) => ({
  repo: REPO, issue: ISSUE, lastAgentId: LAST, expectedNext: NEXT,
  prompt: `이어서 하자 — #${ISSUE} ${TITLE}. 첫 행동: ${NEXT}\n${ENVELOPE}`,
  provider: "claude", model: ID, mode: null, thinking: null, ...extra,
});

test("C221 (R124): resume runs with a listed id, refuses an unlisted one before run, and reads no list for model null", async () => {
  const ok = setupControl();
  assert.equal(controlResult.parse(await ok.control.resume(resumeInput())).status, "accepted");
  assert.deepEqual(ok.ran("run").map((c) => c.args.slice(3, 5)), [["--provider", `claude/${ID}`]]);
  const bad = setupControl();
  rejected(await bad.control.resume(resumeInput({ model: "claude-nonexistent" })), "model-invalid");
  assert.equal(bad.ran("run").length, 0);
  const plain = setupControl();
  assert.equal(controlResult.parse(await plain.control.resume(resumeInput({ model: null }))).status, "accepted");
  assert.equal(modelsReads(plain.calls).length, 0);
});

const PBODY = "## 태스크\n- [x] T0 골격\n- [x] T1 스펙\n- [ ] T2 사전 로딩 (선행: T1)\n- [ ] T3 판정 (선행: T1)\n";
const T3_LINE = "T3 판정 (선행: T1)";
const parallelWorld = () => {
  const world = new ControlWorld();
  world.body = PBODY;
  world.next = "T2 사전 로딩";
  return world;
};
const parallelInput = (extra: Record<string, unknown> = {}) => ({
  repo: REPO, issue: ISSUE, task: "T3", expectedTask: T3_LINE, prompt: `병렬로 진행하자 — #${ISSUE} ${TITLE}. 맡을 태스크: ${T3_LINE}.`,
  provider: "claude", model: ID, mode: null, thinking: null, ...extra,
});

test("C222 (R124): parallel refuses an unlisted id with model-invalid before run, and runs a listed one", async () => {
  const bad = setupControl(parallelWorld());
  rejected(await bad.control.parallel(parallelInput({ model: "claude-nonexistent" })), "model-invalid");
  assert.equal(bad.ran("run").length, 0);
  const ok = setupControl(parallelWorld());
  assert.equal(controlResult.parse(await ok.control.parallel(parallelInput())).status, "accepted");
  assert.equal(ok.ran("run")[0].args[4], `claude/${ID}`);
});

async function registerReady(model: string | null) {
  const world = new RegisterWorld();
  world.body = "## 태스크\n- [x] T1 하나\n- [ ] T2 둘\n";
  const s = setupRegister(world);
  const preview = registerPreviewOutput.parse(await previewOf(s));
  assert.equal(preview.open, true);
  return { s, input: registerInputFrom(preview, { model }) };
}

test("C223 (R124): register refuses an unlisted id before any write, and runs a listed one", async () => {
  const bad = await registerReady("claude-nonexistent");
  rejected(await bad.s.control.register(bad.input), "model-invalid");
  assert.deepEqual(bad.s.writes(), [], "no label edit and no run");
  const ok = await registerReady(ID);
  assert.equal(controlResult.parse(await ok.s.control.register(ok.input)).status, "accepted");
  assert.equal(ok.s.runs().length, 1);
});

test("C224 (R124): with a model chosen and the list unreadable, resume, parallel and register fail without run", async () => {
  const resume = setupControl();
  resume.world.models.claude = undefined as never;
  failedResult(await resume.control.resume(resumeInput()));
  assert.equal(resume.ran("run").length, 0);
  const parallelS = setupControl(parallelWorld());
  parallelS.world.models.claude = undefined as never;
  failedResult(await parallelS.control.parallel(parallelInput()));
  assert.equal(parallelS.ran("run").length, 0);
  const reg = await registerReady(ID);
  reg.s.world.models.claude = undefined as never;
  failedResult(await reg.s.control.register(reg.input));
  assert.deepEqual(reg.s.writes(), []);
});

// ---- F1: a measured id with brackets (the 1M-context models) ----

const BRACKETED = "claude-opus-4-8[1m]";

test("C219·C221 (R124): the measured bracketed id is in the fixture, listed, accepted by the contract and the executor argv, and a resume reaches run with it", async () => {
  assert.ok(MODELS.some((m) => m.id === BRACKETED), "the fixture holds a bracketed id as measured");
  const s = setupControl();
  const listed = providerModelsOutput.parse(await s.control.providerModels({ provider: "claude" }));
  assert.ok(listed.models.some((m) => m.id === BRACKETED));
  assert.equal(resumeContract.safeParse(resumeInput({ model: BRACKETED })).success, true, "contract accepts it");
  for (const bad of ["[x]", "a b", "a[1m]$", "a;[1m]", "a[1m]]x y"]) assert.equal(resumeContract.safeParse(resumeInput({ model: bad })).success, false, bad);
  const run = { kind: "paseo-run", provider: "claude", model: BRACKETED, mode: null, thinking: null, cwd: "/h", handoffFrom: null, epic: "o/r#43", prompt: "p" } as const;
  assert.ok(controlArgv(run, TOOLS).args.includes(`claude/${BRACKETED}`), "executor argv carries it");
  assert.throws(() => controlArgv({ ...run, model: "[x]" }, TOOLS));
  assert.equal(controlResult.parse(await s.control.resume(resumeInput({ model: BRACKETED }))).status, "accepted");
  assert.deepEqual(s.ran("run").map((c) => c.args.slice(3, 5)), [["--provider", `claude/${BRACKETED}`]]);
});

test("C219 (R124·R114): on a .cmd target the bracketed provider/model argument is escaped as one argument, brackets included", () => {
  const line = windowsCommandLine("C:\\bin\\paseo.cmd", ["--provider", `claude/${BRACKETED}`], { commandScript: true });
  assert.ok(line.includes("claude/claude-opus-4-8^[1m^]"), line);
});
