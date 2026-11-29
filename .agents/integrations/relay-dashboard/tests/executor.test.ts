import assert from "node:assert/strict";
import { test } from "node:test";
import { createExecutor, MAX_OUTPUT_BYTES, readArgv, TIMEOUT_MS, type ReadCommand } from "../server/executor";
import { fakeRunner } from "./helpers";

const ID = "29a613f7-4c19-4290-8416-8f4a3c2801b4";
const TOOLS = { paseoCli: "paseo", harnessRoot: "/h" };
const ALL: ReadCommand[] = [
  { kind: "gh-issue-list", repo: "o/r" },
  { kind: "gh-issue-view", repo: "o/r", issue: 43 },
  { kind: "gh-pr-list", repo: "o/r" },
  { kind: "gh-repo-owner", repo: "o/r" },
  { kind: "paseo-ls" },
  { kind: "paseo-inspect", agentId: ID },
  { kind: "paseo-provider-ls" },
  { kind: "context", agentId: ID },
];

function withPlatform<T>(platform: string, body: () => Promise<T>): Promise<T> {
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { value: platform });
  return body().finally(() => Object.defineProperty(process, "platform", original));
}

test("R20: read argv are the fixed forms", () => {
  const issueFields = "number,title,state,author,body,comments,closedAt,updatedAt,url";
  assert.deepEqual(ALL.map((c) => readArgv(c, TOOLS)), [
    { command: "gh", args: ["issue", "list", "-R", "o/r", "--label", "epic", "--state", "all", "--limit", "100", "--json", issueFields] },
    { command: "gh", args: ["issue", "view", "43", "-R", "o/r", "--json", issueFields] },
    { command: "gh", args: ["pr", "list", "-R", "o/r", "--state", "all", "--limit", "100", "--json", "number,title,state,author,body,url,closingIssuesReferences"] },
    { command: "gh", args: ["repo", "view", "o/r", "--json", "owner"] },
    { command: "paseo", args: ["ls", "-a", "-g", "--json"] },
    { command: "paseo", args: ["inspect", ID, "--json"] },
    { command: "paseo", args: ["provider", "ls", "--json"] },
    { command: "python3", args: ["/h/.agents/hooks/session-handoff.py", "context", "--agent", ID, "--json"] },
  ]);
  assert.equal(readArgv({ kind: "paseo-ls" }, { ...TOOLS, paseoCli: "/opt/bin/paseo" }).command, "/opt/bin/paseo");
});

test("R20: ids, numbers, repositories and tool paths outside their pattern are refused without running", async () => {
  const { run, calls } = fakeRunner(() => "[]");
  const exec = createExecutor(run);
  const bad: [ReadCommand, typeof TOOLS][] = [
    [{ kind: "gh-issue-list", repo: "-R/x" }, TOOLS],
    [{ kind: "gh-issue-list", repo: "o/r;rm" }, TOOLS],
    [{ kind: "gh-issue-list", repo: "o/r/x" }, TOOLS],
    [{ kind: "gh-repo-owner", repo: "--json" }, TOOLS],
    [{ kind: "gh-issue-view", repo: "o/r", issue: 0 }, TOOLS],
    [{ kind: "gh-issue-view", repo: "o/r", issue: 1.5 }, TOOLS],
    [{ kind: "gh-issue-view", repo: "o/r", issue: -3 }, TOOLS],
    [{ kind: "paseo-inspect", agentId: "../x" }, TOOLS],
    [{ kind: "paseo-inspect", agentId: ID.toUpperCase() }, TOOLS],
    [{ kind: "context", agentId: `${ID} --json` }, TOOLS],
    [{ kind: "paseo-ls" }, { ...TOOLS, paseoCli: "/opt/bin/sh" }],
    [{ kind: "paseo-ls" }, { ...TOOLS, paseoCli: "bin/paseo" }],
    [{ kind: "context", agentId: ID }, { ...TOOLS, harnessRoot: "relative" }],
  ];
  for (const [cmd, tools] of bad) {
    const out = await exec(cmd, tools);
    assert.deepEqual(out, { ok: false, error: "rejected", exitCode: null, stdout: "" }, JSON.stringify(cmd));
  }
  assert.equal(calls.length, 0);
});

test("C33: on win32 the executor runs nothing and answers 미지원 OS", async () => {
  const { run, calls } = fakeRunner(() => "[]");
  const exec = createExecutor(run);
  await withPlatform("win32", async () => {
    for (const cmd of ALL) {
      const out = await exec(cmd, TOOLS);
      assert.equal(out.ok, false);
      assert.equal(!out.ok && out.error, "unsupported-os");
    }
  });
  assert.equal(calls.length, 0);
});

test("C33: every execCommand call states shell:false; env drops PASEO_AGENT_ID; 15 s and 2 MiB limits", async () => {
  process.env.PASEO_AGENT_ID = ID;
  try {
    const { run, calls } = fakeRunner(() => "[]");
    const exec = createExecutor(run);
    for (const platform of ["darwin", "linux"]) {
      await withPlatform(platform, async () => {
        for (const cmd of ALL) assert.equal((await exec(cmd, TOOLS)).ok, true);
      });
    }
    assert.equal(calls.length, ALL.length * 2);
    for (const call of calls) {
      assert.equal(call.options.shell, false);
      assert.equal(call.options.timeout, TIMEOUT_MS);
      assert.equal(call.options.maxBuffer, MAX_OUTPUT_BYTES);
      const env = call.options.env as NodeJS.ProcessEnv;
      assert.ok(env && typeof env === "object");
      assert.equal("PASEO_AGENT_ID" in env, false);
      assert.equal(env.PATH, process.env.PATH);
    }
    assert.equal(process.env.PASEO_AGENT_ID, ID, "the server's own environment is left alone");
  } finally {
    delete process.env.PASEO_AGENT_ID;
  }
  assert.equal(TIMEOUT_MS, 15_000);
  assert.equal(MAX_OUTPUT_BYTES, 2 * 1024 * 1024);
});

test("C145 (R75): an inherited GH_HOST is removed from every gh child environment; paseo and python3 children keep it", async () => {
  const before = process.env.GH_HOST;
  process.env.GH_HOST = "ghe.invalid";
  try {
    const { run, calls } = fakeRunner(() => "[]");
    const exec = createExecutor(run);
    for (const cmd of ALL) assert.equal((await exec(cmd, TOOLS)).ok, true);
    await exec({ kind: "gh-add-epic-label", repo: "o/r", issue: 5 }, TOOLS);
    await exec({ kind: "gh-create-epic-label", repo: "o/r" }, TOOLS);
    const gh = calls.filter((c) => c.command === "gh");
    const others = calls.filter((c) => c.command !== "gh");
    assert.equal(gh.length, 6);
    assert.equal(others.length, 4);
    for (const call of gh) assert.equal("GH_HOST" in (call.options.env as NodeJS.ProcessEnv), false, call.args.join(" "));
    for (const call of others) assert.equal((call.options.env as NodeJS.ProcessEnv).GH_HOST, "ghe.invalid", call.command);
    assert.equal(process.env.GH_HOST, "ghe.invalid", "the server's own environment is left alone");
  } finally {
    if (before === undefined) delete process.env.GH_HOST;
    else process.env.GH_HOST = before;
  }
});

test("R20: failures are classified, keeping exit code and stdout of a non-zero exit", async () => {
  const replies = {
    timeout: { fail: "timeout" as const },
    big: { fail: "maxbuffer" as const },
    missing: { fail: "enoent" as const },
    three: { exitCode: 3, stdout: "{\"x\":1}" },
  };
  let next: keyof typeof replies = "timeout";
  const exec = createExecutor(fakeRunner(() => replies[next]).run);
  const expected = {
    timeout: { ok: false, error: "timeout", exitCode: null, stdout: "" },
    big: { ok: false, error: "too-large", exitCode: null, stdout: "" },
    missing: { ok: false, error: "not-found", exitCode: null, stdout: "" },
    three: { ok: false, error: "failed", exitCode: 3, stdout: "{\"x\":1}" },
  };
  for (const key of Object.keys(replies) as (keyof typeof replies)[]) {
    next = key;
    assert.deepEqual(await exec({ kind: "paseo-ls" }, TOOLS), expected[key], key);
  }
  const huge = createExecutor(async () => ({ stdout: "x".repeat(MAX_OUTPUT_BYTES + 1), stderr: "" }));
  assert.deepEqual(await huge({ kind: "paseo-ls" }, TOOLS), expected.big);
});
