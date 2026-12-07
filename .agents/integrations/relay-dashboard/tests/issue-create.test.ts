import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mock, test } from "node:test";
import { RUN_BUDGET_MS, createControl } from "../server/control";
import { epicLabel } from "../server/epic-label";
import { controlArgv, createExecutor, type ControlCommand } from "../server/executor";
import { issueCreatePrompt, issueCreateTitle } from "../server/model";
import { CREATE_TEXT_MAX_BYTES, controlResult, issueCreateRpc, providersRpc, type ControlResult } from "../shared/control-contracts";
import { ControlWorld, LAST, NEW, REPO, setupControl } from "./control-world";
import { fakeRunner, fakeWindows, harnessRoot, onWindows, until } from "./helpers";

// 2026-12-07 revision 「새 이슈 만들기」 (spec R146–R155; C291–C299). Every fake runs through tests/control-world.ts.

const WKS_NEW = "wks_aaaaaaaaaaaaaaaa";
const MAYBE = "세션이 떴을 수 있음 — Paseo에서 확인한 뒤 다시 만들기";
const WS_WARNING = "워크스페이스 이름 확인 안 됨 — Paseo에서 바꾸세요";
const REUSE_WARNING = "에픽 워크스페이스 확인 안 됨 — 새 워크스페이스로 열었음";
const TEXT = "첫 줄\n- 둘째 줄";
const input = (extra: Record<string, unknown> = {}) => ({ repo: REPO, text: TEXT, provider: "claude", model: "claude-opus-5-5", ...extra });
type Setup = ReturnType<typeof setupControl>;
const create = (s: Setup, extra: Record<string, unknown> = {}) => s.control.issueCreate(input(extra));
const parsed = (r: ControlResult) => controlResult.parse(r);
const runCalls = (s: Setup) => s.ran("run");
const hasGh = (s: Setup) => s.calls.some((c) => c.command === "gh");
const origin = (url: string) => `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;

/** A harness root with `project/web` whose origin is o/web. */
function webRoot(): string {
  const root = harnessRoot();
  mkdirSync(join(root, "project/web/.git"), { recursive: true });
  writeFileSync(join(root, "project/web/.git/config"), origin("https://github.com/o/web.git"));
  return root;
}

const PROMPT_WEB = "새 이슈 등록 — o/web (프로젝트 web). 사용자가 이어달리기 관제의 「새 이슈」에서 직접 요청했다.\n"
  + "아래 「요청」을 work-tracker 스킬(.agents/skills/work-tracker/SKILL.md)의 등록 절차(Flow 1 — Register)로 이 저장소의 이슈로 등록하라. 등록을 마치면 이슈 번호와 URL만 보고하고 멈춘다 — 구현·브랜치·PR 등 다른 작업은 시작하지 않는다.\n\n"
  + `요청:\n${TEXT}`;
const PROMPT_NO_PROJECT = PROMPT_WEB.replace("o/web (프로젝트 web)", "nohdol97/nohdol-harness");

// ---- C291 (R152·R20): the executor's paseo-run without an epic ----

const RUN: ControlCommand = { kind: "paseo-run", provider: "claude", model: "m", mode: null, thinking: null, cwd: "/h", handoffFrom: null, prompt: "p" };
const TOOLS = { paseoCli: "paseo", harnessRoot: "/h" };

test("C291 (R152·R20): paseo-run without an epic has no --label; with an epic the label sits between --cwd and the prompt", () => {
  assert.deepEqual(controlArgv(RUN, TOOLS), { command: "paseo", args: ["run", "--no-wait", "--json", "--provider", "claude/m", "--cwd", "/h", "p"] });
  assert.deepEqual(controlArgv({ ...RUN, epic: "o/r#47" }, TOOLS).args, [
    "run", "--no-wait", "--json", "--provider", "claude/m", "--cwd", "/h", "--label", `relay-epic=${epicLabel("o/r#47")}`, "p",
  ]);
});

test("C291 (R152·R20): a malformed epic is still refused and nothing runs", async () => {
  const fake = fakeRunner(() => "");
  const out = await createExecutor(fake.run)({ ...RUN, epic: "o/r" }, TOOLS);
  assert.deepEqual([out.ok, out.ok ? null : out.error], [false, "rejected"]);
  assert.equal(fake.calls.length, 0);
});

// ---- C292 (R148): the providers read ----

test("C292 (R148): relay.providers lists the fixture's providers in order with hasModes and runs no gh", async () => {
  const s = setupControl();
  const out = await s.control.providers({});
  assert.deepEqual(out, { known: true, providers: [{ provider: "claude", hasModes: true }, { provider: "pi", hasModes: false }] });
  providersRpc.output.parse(out);
  assert.deepEqual(s.argv(), [["provider", "ls", "--json"]]);
  assert.equal(hasGh(s), false);
});

test("C292 (R148): a failing, malformed or unconfigured provider ls is { known: false, providers: [] }", async () => {
  const unknown = { known: false, providers: [] };
  const failing = new ControlWorld();
  const route = failing.route;
  failing.route = (c, a) => (a[0] === "provider" && a[1] === "ls" ? { exitCode: 1 } : route(c, a));
  assert.deepEqual(await setupControl(failing).control.providers({}), unknown);
  const malformed = new ControlWorld();
  const route2 = malformed.route;
  malformed.route = (c, a) => (a[0] === "provider" && a[1] === "ls" ? "not json {" : route2(c, a));
  assert.deepEqual(await setupControl(malformed).control.providers({}), unknown);
  // A `paseoCli` setting that fails the R3 check leaves the command empty, so the executor refuses it and nothing runs.
  const bare = setupControl(new ControlWorld());
  const none = await createControl({ ...bare.deps, readSettings: async () => ({ harnessRoot: bare.root, paseoCli: "/x/not-the-cli" }) }).providers({});
  assert.deepEqual(none, unknown);
  assert.equal(bare.calls.length, 0);
});

test("C292 (R148): input with an unknown key is known:false and runs nothing", async () => {
  const s = setupControl();
  assert.deepEqual(await s.control.providers({ x: 1 }), { known: false, providers: [] });
  assert.equal(s.calls.length, 0);
});

// ---- C293 (R149·R150·R21): the input contract ----

test("C293 (R149·R21): input outside the contract is invalid-input and nothing runs", async () => {
  const six = "한".repeat(2049); // 6147 UTF-8 bytes, 2049 UTF-16 units
  assert.ok(six.length <= CREATE_TEXT_MAX_BYTES && Buffer.byteLength(six) > CREATE_TEXT_MAX_BYTES);
  const cases: [string, Record<string, unknown>][] = [
    ["prompt key", { prompt: "x" }], ["epic key", { epic: "o/r#1" }], ["label key", { label: "x" }],
    ["empty text", { text: "" }], ["blank text", { text: " \n " }], ["6145 chars", { text: "a".repeat(6145) }],
    ["over in bytes", { text: six }], ["bad repo", { repo: "-o/r" }], ["flag-like provider", { provider: "-x" }], ["bad model", { model: "-m" }],
  ];
  for (const [name, extra] of cases) {
    const s = setupControl();
    const out = await create(s, extra);
    assert.deepEqual(out, { status: "rejected", reason: "invalid-input" }, name);
    assert.equal(s.calls.length, 0, name);
  }
});

test("C293 (R149): exactly 6144 UTF-8 bytes of Korean and a text led by `-` reach paseo run", async () => {
  const exact = "한".repeat(2048);
  assert.equal(Buffer.byteLength(exact), CREATE_TEXT_MAX_BYTES);
  for (const text of [exact, "- [ ] 할 일"]) {
    const s = setupControl();
    assert.equal((await create(s, { text })).status, "accepted", text.slice(0, 10));
    assert.equal(runCalls(s).length, 1);
    assert.ok(runCalls(s)[0].args.at(-1)!.endsWith(`요청:\n${text}`));
  }
});

test("C293 (R149): a whitespace-only text that passes the contract is rejected by the server body", async () => {
  const s = setupControl();
  assert.deepEqual(await create(s, { text: "  " }), { status: "rejected", reason: "invalid-input" });
  assert.equal(s.calls.length, 0);
  assert.equal(issueCreateRpc.input.safeParse(input({ text: "  " })).success, true, "the contract alone lets blank text through");
});

// ---- C294 (R150·R154): no paseo run on any refusal ----

test("C294 (R150): every refusal and failed check leaves paseo run uncalled", async () => {
  const failOn = (verb: (a: string[]) => boolean) => {
    const w = new ControlWorld();
    const route = w.route;
    w.route = (c, a) => (verb(a) ? { exitCode: 1 } : route(c, a));
    return w;
  };
  const cases: [string, Setup, Record<string, unknown>, ControlResult["status"], string | null][] = [
    ["repo outside the list", setupControl(), { repo: "x/other" }, "rejected", "settings"],
    ["harnessRoot unset", setupControl(new ControlWorld(), "/nonexistent-root"), {}, "rejected", "settings"],
    ["provider not listed", setupControl(), { provider: "codex" }, "rejected", "provider-invalid"],
    ["provider ls failing", setupControl(failOn((a) => a[0] === "provider" && a[1] === "ls")), {}, "failed", null],
    ["model not listed", setupControl(), { model: "no-such-model" }, "rejected", "model-invalid"],
    ["model list failing", setupControl(failOn((a) => a[0] === "provider" && a[1] === "models")), {}, "failed", null],
  ];
  for (const [name, s, extra, status, reason] of cases) {
    const out = await create(s, extra);
    assert.equal(out.status, status, `${name}: ${JSON.stringify(out)}`);
    if (reason) assert.equal(out.status === "rejected" ? out.reason : null, reason, name);
    assert.equal(runCalls(s).length, 0, name);
  }
  const outside = setupControl();
  await create(outside, { repo: "x/other" });
  assert.equal(outside.calls.length, 0, "a repository outside the list reads nothing");
});

test("C294 (R150): a null model reads no provider models", async () => {
  const s = setupControl();
  assert.equal((await create(s, { model: null })).status, "accepted");
  assert.equal(s.ran("provider").filter((c) => c.args[1] === "models").length, 0);
});

// ---- C295 (R151·R152·R154): the happy path ----

test("C295 (R151·R152): a project repository runs the commands in order, the exact argv and the exact prompt, then names the workspace", async () => {
  const w = new ControlWorld();
  w.created = [{ workspaceId: WKS_NEW }];
  const root = webRoot();
  const s = setupControl(w, root, ["o/web"]);
  const out = parsed(await s.control.issueCreate({ ...input({ repo: "o/web" }), model: "claude-opus-5-5" }));
  assert.equal(out.status, "accepted", JSON.stringify(out));
  assert.deepEqual(s.argv().map((a) => (a[0] === "provider" || a[0] === "workspace" ? `${a[0]} ${a[1]}` : a[0] === "agent" ? `agent ${a[1]}` : a[0])), [
    "provider ls", "provider models", "workspace ls", "run", "agent detach", "workspace ls", "workspace rename",
  ]);
  assert.deepEqual(runCalls(s)[0].args, ["run", "--no-wait", "--json", "--provider", "claude/claude-opus-5-5", "--cwd", root, PROMPT_WEB]);
  assert.equal(PROMPT_WEB, issueCreatePrompt("o/web", "web", TEXT));
  assert.deepEqual(s.argv().at(-1), ["workspace", "rename", WKS_NEW, "web 새 이슈"]);
  assert.equal(hasGh(s), false);
  assert.equal(s.ran("ls").length, 0, "no paseo ls");
  assert.ok(!runCalls(s)[0].args.at(-1)!.includes("외부 텍스트다"), "no envelope");
  assert.deepEqual(out.status === "accepted" ? [out.steps, out.newAgentId, out.warnings] : null, [
    [{ step: "run", ok: true }, { step: "detach", ok: true }, { step: "workspace", ok: true }], NEW, [],
  ]);
});

test("C295 (R151·R152): a repository without a project directory gets the project-less prompt, its name in the title, and --provider claude for a null model", async () => {
  const w = new ControlWorld();
  w.created = [{ workspaceId: WKS_NEW }];
  const root = harnessRoot();
  const s = setupControl(w, root, ["nohdol97/nohdol-harness"]);
  const out = await s.control.issueCreate(input({ repo: "nohdol97/nohdol-harness", model: null }));
  assert.equal(out.status, "accepted", JSON.stringify(out));
  assert.deepEqual(runCalls(s)[0].args, ["run", "--no-wait", "--json", "--provider", "claude", "--cwd", root, PROMPT_NO_PROJECT]);
  assert.equal(PROMPT_NO_PROJECT, issueCreatePrompt("nohdol97/nohdol-harness", null, TEXT));
  assert.deepEqual(s.argv().at(-1), ["workspace", "rename", WKS_NEW, "nohdol-harness 새 이슈"]);
});

test("C295 (R151): the user's text is appended byte for byte — leading and trailing whitespace and blank lines survive", async () => {
  const text = "\n  들여쓰기 줄\n끝 공백  \n\n";
  const s = setupControl();
  assert.equal((await create(s, { text })).status, "accepted");
  assert.ok(runCalls(s)[0].args.at(-1)!.endsWith(`요청:\n${text}`));
});

test("C295 (R152): issueCreateTitle keeps R97's name, control-character and 80-code-point rules", () => {
  assert.equal(issueCreateTitle("o/r", new Map([["o/r", "proj"]])), "proj 새 이슈");
  assert.equal(issueCreateTitle("o/r", new Map()), "r 새 이슈");
  assert.equal(issueCreateTitle("o/r", new Map([["o/r", "a\nb\tc"]])), "a b c 새 이슈");
  const long = issueCreateTitle("o/r", new Map([["o/r", "가".repeat(100)]]));
  assert.equal([...long].length, 80);
  assert.ok(long.endsWith("…"));
});

// ---- C296 (R152): run failure branches ----

test("C296 (R152): run exit 1 fails without the maybe-launched warning; timeout and an unreadable id add it", async () => {
  const cases: [string, Parameters<typeof Object.assign>[1], ControlResult["status"], boolean, boolean][] = [
    ["exit 1", { runReply: { exitCode: 1 } }, "failed", false, false],
    ["timeout", { runReply: { fail: "timeout" } }, "failed", false, true],
    ["no id", { runReply: { status: "running" } }, "failed", true, true],
  ];
  for (const [name, patch, status, runOk, warned] of cases) {
    const w = Object.assign(new ControlWorld(), patch);
    const s = setupControl(w);
    const out = parsed(await create(s));
    assert.equal(out.status, status, name);
    if (out.status !== "failed") continue;
    assert.deepEqual(out.steps, [{ step: "run", ok: runOk }], name);
    assert.equal(out.warnings.includes(MAYBE), warned, name);
    assert.equal(s.ran("agent").length, 0, `${name}: nothing detached`);
    assert.equal(s.argv().filter((a) => a[0] === "workspace" && a[1] === "rename").length, 0, name);
    // No hold: the next create on the same repository is not blocked.
    w.runReply = null;
    assert.equal((await create(s)).status, "accepted", `${name}: next create`);
  }
});

test("C296 (R152): no new workspace means no rename, no workspace step and no warning", async () => {
  const s = setupControl();
  const out = parsed(await create(s));
  assert.equal(out.status, "accepted");
  assert.deepEqual(out.status === "accepted" ? [out.steps, out.warnings] : null, [[{ step: "run", ok: true }, { step: "detach", ok: true }], []]);
  assert.equal(s.argv().filter((a) => a[0] === "workspace" && a[1] === "rename").length, 0);
});

test("C296 (R152·R96): a failing workspace ls gives accepted with the R96 warning only, never the R125 one", async () => {
  const w = new ControlWorld();
  w.created = [{ workspaceId: WKS_NEW }];
  w.wsLsFail = new Set([2]);
  const out = await create(setupControl(w));
  assert.equal(out.status, "accepted");
  assert.deepEqual(out.status === "accepted" ? out.warnings : null, [WS_WARNING]);
  const first = new ControlWorld();
  first.wsLsFail = new Set([1]);
  const out2 = await create(setupControl(first));
  assert.deepEqual(out2.status === "accepted" ? out2.warnings : null, [WS_WARNING]);
  assert.ok(!JSON.stringify([out, out2]).includes(REUSE_WARNING));
});

// ---- C297 (R153): the lock ----

test("C297 (R153): a second create on one repository is busy and paseo run is called once; another repository and register or resume are not busy", async () => {
  const w = new ControlWorld();
  let release!: () => void;
  w.runGate = new Promise<void>((r) => (release = r));
  const s = setupControl(w, harnessRoot(), [REPO, "o/other"]);
  const first = create(s);
  await until(() => s.started.some((a) => a[0] === "run"), "the first run");
  // Without the lock the second create would wait on the gated run too, so a stall is its own answer.
  const second = await Promise.race([create(s), new Promise((r) => setTimeout(() => r("not refused"), 300))]);
  assert.deepEqual(second, { status: "rejected", reason: "busy" });
  const other = create(s, { repo: "o/other" });
  const resume = s.control.resume({
    repo: REPO, issue: 43, lastAgentId: LAST, expectedNext: null, prompt: "p", provider: "claude", model: null, mode: null, thinking: null,
  });
  const register = s.control.register({ repo: REPO, issue: 44, expectedFingerprint: "0123456789abcdef", prompt: "p", provider: "claude", model: null });
  await until(() => s.started.filter((a) => a[0] === "run").length >= 2, "another repository reaches run");
  release();
  const results = await Promise.all([first, other, resume, register]);
  assert.equal(results[0].status, "accepted");
  assert.equal(results[1].status, "accepted");
  for (const r of results.slice(2)) assert.notDeepEqual(r, { status: "rejected", reason: "busy" });
  assert.equal(s.started.filter((a) => a[0] === "run").length >= 2, true);
  assert.equal(s.ran("run").filter((c) => c.args.includes("--label") === false).length, 2, "exactly the two creates ran without a label");
});

// ---- C298 (R150·R137): the run budget ----

test("C298 (R150·R137): a provider ls that never answers fails the create at 15 s and paseo run is never called", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const w = new ControlWorld();
    w.hold = (_c, a) => (a[0] === "provider" && a[1] === "ls" ? new Promise<void>(() => {}) : null);
    const s = setupControl(w);
    let out: ControlResult | undefined;
    void create(s).then((o) => (out = o));
    await until(() => s.started.some((a) => a[0] === "provider"), "the provider ls launch");
    const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
    await flush();
    mock.timers.tick(RUN_BUDGET_MS - 1);
    await flush();
    assert.equal(out, undefined, "not before the budget is spent");
    mock.timers.tick(1);
    await until(() => out !== undefined, "the answer at the budget");
    assert.equal(parsed(out!).status, "failed");
    assert.equal(s.started.filter((a) => a[0] === "run").length, 0);
  } finally {
    mock.timers.reset();
  }
});

// ---- C299 (R113·R152): win32 hand-off without an epic ----

test("C299 (R113·R152): on win32 a no-epic run hands its LF prompt over by file and carries no --label", () =>
  onWindows(async (bin) => {
    const root = harnessRoot();
    const win = fakeWindows(() => ({ agentId: NEW, status: "running" }));
    const out = await createExecutor(fakeRunner(() => "").run, win.windows)({ ...RUN, cwd: root, prompt: PROMPT_WEB }, { ...TOOLS, harnessRoot: root });
    assert.equal(out.ok, true, JSON.stringify(out));
    const args = win.calls[0].args;
    assert.deepEqual(args.slice(0, -1), ["run", "--no-wait", "--json", "--provider", "claude/m", "--cwd", root]);
    assert.ok(!args.includes("--label"));
    const dir = join(root, "_workspace/relay/handoff");
    const files = readdirSync(dir).filter((n) => /^relay-[0-9a-f]{12}\.md$/.test(n));
    assert.equal(files.length, 1);
    assert.match(args.at(-1)!, new RegExp(`UTF-8 file ${join(dir, files[0]).replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}\\.`));
    assert.equal(readFileSync(join(dir, files[0]), "utf8"), PROMPT_WEB);
    assert.ok(bin.length > 0);
  }));
