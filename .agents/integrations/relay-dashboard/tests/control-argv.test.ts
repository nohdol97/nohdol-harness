import assert from "node:assert/strict";
import { epicLabel } from "../server/epic-label";
import { MAX_OUTPUT_BYTES, RUN_TIMEOUT_MS, TIMEOUT_MS, controlArgv, createExecutor, readArgv, type ControlCommand } from "../server/executor";
import { test } from "node:test";
import { fakeRunner } from "./helpers";

// T7 control argv (spec R20, C23; 「시험 접점 (T0)」 고정 argv 표).

const ID = "29a613f7-4c19-4290-8416-8f4a3c2801b4";
const FROM = "0100b437-bb5e-4d6b-a7a9-28c16c796288";
const TOOLS = { paseoCli: "paseo", harnessRoot: "/h" };
const LABEL = epicLabel("o/r#43");
const RUN: ControlCommand = {
  kind: "paseo-run", provider: "claude", model: "claude-opus-5-5", mode: "plan", thinking: "medium",
  cwd: "/h", handoffFrom: FROM, epic: "o/r#43", prompt: "이어서 하자 — #43 제목. 첫 행동: T4",
};
const SEND: ControlCommand = { kind: "paseo-send", agentId: ID, behavior: "steer", message: "승인; 계속 | 진행" };

test("C23 control argv matches the fixed forms", () => {
  assert.deepEqual(controlArgv(RUN, TOOLS), {
    command: "paseo",
    args: [
      "run", "--no-wait", "--json", "--provider", "claude/claude-opus-5-5", "--mode", "plan", "--thinking", "medium",
      "--cwd", "/h", "--label", `handoff-from=${FROM}`, "--label", `relay-epic=${LABEL}`, "이어서 하자 — #43 제목. 첫 행동: T4",
    ],
  });
  assert.deepEqual(controlArgv({ ...RUN, model: null, mode: null, thinking: null, handoffFrom: null }, TOOLS), {
    command: "paseo",
    args: ["run", "--no-wait", "--json", "--provider", "claude", "--cwd", "/h", "--label", `relay-epic=${LABEL}`, "이어서 하자 — #43 제목. 첫 행동: T4"],
  });
  assert.deepEqual(controlArgv(SEND, TOOLS), { command: "paseo", args: ["send", "--no-wait", "--behavior", "steer", ID, "승인; 계속 | 진행"] });
  assert.deepEqual(controlArgv({ kind: "paseo-stop", agentId: ID }, TOOLS), { command: "paseo", args: ["stop", ID] });
  assert.deepEqual(controlArgv({ kind: "paseo-detach", agentId: ID }, TOOLS), { command: "paseo", args: ["agent", "detach", ID] });
  assert.equal(controlArgv({ kind: "paseo-stop", agentId: ID }, { ...TOOLS, paseoCli: "/opt/bin/paseo" }).command, "/opt/bin/paseo");
});

test("C23 every send carries --no-wait", async () => {
  for (const behavior of ["interrupt", "steer"] as const) {
    assert.ok(controlArgv({ ...SEND, behavior }, TOOLS).args.includes("--no-wait"), behavior);
  }
  const { run, calls } = fakeRunner(() => "");
  const exec = createExecutor(run);
  for (const behavior of ["interrupt", "steer"] as const) {
    assert.deepEqual(await exec({ ...SEND, behavior }, TOOLS), { ok: true, stdout: "" });
  }
  assert.equal(calls.length, 2);
  for (const call of calls) assert.deepEqual(call.args.slice(0, 2), ["send", "--no-wait"]);
});

test("C23 malformed values are refused without running", async () => {
  const bad: [ControlCommand, typeof TOOLS][] = [
    [{ kind: "paseo-stop", agentId: "../x" }, TOOLS],
    [{ kind: "paseo-stop", agentId: ID.toUpperCase() }, TOOLS],
    [{ kind: "paseo-detach", agentId: `${ID};rm` }, TOOLS],
    [{ ...SEND, agentId: "--all" }, TOOLS],
    [{ ...SEND, message: "-x" }, TOOLS],
    [{ ...SEND, message: "" }, TOOLS],
    [{ ...SEND, message: "a".repeat(8193) }, TOOLS],
    [{ ...RUN, provider: "claude;rm" }, TOOLS],
    [{ ...RUN, provider: "-x" }, TOOLS],
    [{ ...RUN, model: "a b" }, TOOLS],
    [{ ...RUN, model: "$(id)" }, TOOLS],
    [{ ...RUN, mode: "plan|x" }, TOOLS],
    [{ ...RUN, thinking: "--x" }, TOOLS],
    [{ ...RUN, cwd: "relative" }, TOOLS],
    [{ ...RUN, handoffFrom: "../x" }, TOOLS],
    [{ ...RUN, epic: "o/r;x#43" }, TOOLS],
    [{ ...RUN, epic: "o/r#0" }, TOOLS],
    [{ ...RUN, prompt: "-x" }, TOOLS],
    [{ ...RUN, prompt: "" }, TOOLS],
    [{ ...RUN, prompt: "가".repeat(2731) }, TOOLS],
    [{ kind: "paseo-stop", agentId: ID }, { ...TOOLS, paseoCli: "/bin/sh" }],
  ];
  assert.ok(controlArgv(SEND, TOOLS));
  const { run, calls } = fakeRunner(() => "");
  const exec = createExecutor(run);
  for (const [cmd, tools] of bad) {
    assert.deepEqual(await exec(cmd, tools), { ok: false, error: "rejected", exitCode: null, stdout: "" }, JSON.stringify(cmd).slice(0, 120));
  }
  assert.equal(calls.length, 0);
  // Free text may hold shell characters: argv has no shell (C23 wording, R15).
  assert.deepEqual(await exec(SEND, TOOLS), { ok: true, stdout: "" });
  assert.equal(calls.length, 1);
});

test("C23 control child env drops PASEO_AGENT_ID, run gets 30 s", async () => {
  assert.ok(controlArgv(RUN, TOOLS));
  process.env.PASEO_AGENT_ID = ID;
  try {
    const { run, calls } = fakeRunner((_c, args) => (args[0] === "run" ? { agentId: FROM, status: "running" } : ""));
    const exec = createExecutor(run);
    for (const cmd of [RUN, SEND, { kind: "paseo-stop", agentId: ID }, { kind: "paseo-detach", agentId: ID }] as ControlCommand[]) {
      assert.equal((await exec(cmd, TOOLS)).ok, true, cmd.kind);
    }
    assert.equal(calls.length, 4);
    for (const call of calls) {
      assert.equal(call.options.shell, false);
      assert.equal((call.options.env as NodeJS.ProcessEnv).PASEO_AGENT_ID, undefined);
      assert.equal(call.options.maxBuffer, MAX_OUTPUT_BYTES);
      assert.equal(call.options.timeout, call.args[0] === "run" ? 30_000 : 15_000, call.args[0]);
    }
    assert.equal(process.env.PASEO_AGENT_ID, ID);
  } finally {
    delete process.env.PASEO_AGENT_ID;
  }
  assert.equal(RUN_TIMEOUT_MS, 30_000);
  assert.equal(TIMEOUT_MS, 15_000);
});

test("C23 control timeout and oversize output fail", async () => {
  assert.ok(controlArgv({ kind: "paseo-stop", agentId: ID }, TOOLS));
  const cases = [
    [{ fail: "timeout" as const }, "timeout"],
    [{ fail: "maxbuffer" as const }, "too-large"],
  ] as const;
  for (const [reply, error] of cases) {
    const exec = createExecutor(fakeRunner(() => reply).run);
    assert.deepEqual(await exec(RUN, TOOLS), { ok: false, error, exitCode: null, stdout: "" }, error);
    assert.deepEqual(await exec(SEND, TOOLS), { ok: false, error, exitCode: null, stdout: "" }, error);
  }
  const huge = createExecutor(async () => ({ stdout: "x".repeat(MAX_OUTPUT_BYTES + 1), stderr: "" }));
  assert.deepEqual(await huge({ kind: "paseo-stop", agentId: ID }, TOOLS), { ok: false, error: "too-large", exitCode: null, stdout: "" });
});

test("C23 dash-led model, mode, repository and ids are refused; successors read has the spawn form", async () => {
  const { run, calls } = fakeRunner(() => "[]");
  const exec = createExecutor(run);
  const bad: ControlCommand[] = [
    { ...RUN, model: "-x" },
    { ...RUN, mode: "-plan" },
    { ...RUN, epic: "-o/r#43" },
    { ...RUN, handoffFrom: `-${FROM.slice(1)}` },
    { ...SEND, agentId: `-${ID.slice(1)}` },
  ];
  for (const cmd of bad) {
    assert.deepEqual(await exec(cmd, TOOLS), { ok: false, error: "rejected", exitCode: null, stdout: "" }, JSON.stringify(cmd).slice(0, 120));
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(await exec({ kind: "paseo-successors", agentId: ID }, TOOLS), { ok: true, stdout: "[]" });
  assert.deepEqual(calls[0].args, ["ls", "-a", "-g", "--label", `handoff-from=${ID}`, "--json"]);
  assert.equal((await exec({ kind: "paseo-successors", agentId: "--all" }, TOOLS)).ok, false);
  assert.equal(calls.length, 1);
});

test("C83 (R47·R20): a paseo-run task outside ^T\\d+[a-z]?$ is refused without running; a lane task adds relay-task after relay-epic", async () => {
  const { run, calls } = fakeRunner(() => "");
  const exec = createExecutor(run);
  for (const task of ["C5", "t3", "T3ab", "T3;rm", "--x", ""]) {
    assert.deepEqual(await exec({ ...RUN, task }, TOOLS), { ok: false, error: "rejected", exitCode: null, stdout: "" }, task);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(controlArgv({ ...RUN, mode: null, thinking: null, handoffFrom: null, task: "T8a" }, TOOLS).args.slice(-5), [
    "--label", `relay-epic=${LABEL}`, "--label", "relay-task=T8a", "이어서 하자 — #43 제목. 첫 행동: T4",
  ]);
});

test("C168 (R20) workspace ls and rename argv; ids outside wks_ form and bad titles are refused", async () => {
  assert.deepEqual(readArgv({ kind: "paseo-workspace-ls" }, TOOLS), { command: "paseo", args: ["workspace", "ls", "--json"] });
  assert.deepEqual(controlArgv({ kind: "paseo-workspace-rename", workspaceId: "wks_0123456789abcdef", title: "#47 T3 제목" }, TOOLS), {
    command: "paseo",
    args: ["workspace", "rename", "wks_0123456789abcdef", "#47 T3 제목"],
  });
  const { run, calls } = fakeRunner(() => "");
  const exec = createExecutor(run);
  for (const [workspaceId, title] of [["wks_0123456789ABCDEF", "#1"], ["wks_0123456789abcde", "#1"], ["--all", "#1"], ["wks_0123456789abcdef", ""], ["wks_0123456789abcdef", "-x"]]) {
    assert.deepEqual(await exec({ kind: "paseo-workspace-rename", workspaceId, title }, TOOLS), { ok: false, error: "rejected", exitCode: null, stdout: "" }, `${workspaceId} ${title}`);
  }
  assert.equal(calls.length, 0);
});
