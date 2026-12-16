import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { controlRpcs } from "../shared/control-contracts";
import { CONTROL_KINDS, READ_KINDS, controlArgv, readArgv, type Command, type ControlCommand, type ReadCommand } from "../server/executor";
import { registerHandlers } from "../server/handlers";
import { PLUGIN_DIR } from "./helpers";
import { renderScreen } from "./render/render";
import type { OverviewOutput } from "../shared/contracts";

// R157 (C312·C313): the 「기존 이슈 등록」 feature is gone — no button, panel, RPC, GitHub write or register-only name is left.

const SOURCES = ["client", "server", "shared", "index.client.tsx", "index.server.ts"];
const RETIRED = new RegExp([
  "relay\\.register", "RegisterPanel", "RegisterSession", "registerVerdict", "registerFingerprint", "registerPreview", "registerRpc", "registerInput",
  "RegisterBlocked", "registerBlocked", "RegisterRepos", "registerRepos", "registerRequest", "REGISTER_ICON", "submitRegister", "afterRegister", "parseIssueNumber",
  "labeledAt", "markLabeled", "gh-add-epic-label", "gh-create-epic-label", "gh-label-list", "gh-issue-labels", "register-open", "issue-register", "NOT_FOUND_STDERR",
].join("|"));

function files(path: string): string[] {
  const full = join(PLUGIN_DIR, path);
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full).flatMap((n) => files(join(path, n)));
}

test("C312 (R157): no register-only name is left in the client, server, shared contracts or entries, and the register files are gone", () => {
  for (const gone of ["client/issue-register.tsx", "client/logic/issue-register.ts", "server/issue-register.ts"]) assert.equal(existsSync(join(PLUGIN_DIR, gone)), false, gone);
  const hits = SOURCES.flatMap(files).flatMap((f) => readFileSync(f, "utf8").split("\n").flatMap((line, i) => (RETIRED.test(line) ? [`${relative(PLUGIN_DIR, f)}:${i + 1}: ${line.trim()}`] : [])));
  assert.deepEqual(hits, []);
});

test("C312 (R157): the overview draws no 「이슈 등록」 button and no register panel; the top row keeps 「새 이슈」, 「자동 병렬」 and 「보관함」", async () => {
  const mock = JSON.parse(readFileSync(join(PLUGIN_DIR, "tests", "fixtures", "mock-ui.json"), "utf8")) as { now: string; data: { overview: OverviewOutput } };
  const r = await renderScreen({ screen: "overview", data: { overview: mock.data.overview }, now: mock.now });
  assert.equal(r.byTestID("register-open").length, 0);
  assert.equal(r.byTestID("register-panel").length, 0);
  assert.equal(r.byTestID("create-open").length, 1, "「새 이슈」 stays");
  assert.equal(r.html.includes("이슈 등록"), false);
});

test("C313 (R157): no register RPC is in controlRpcs or handled, and the control kinds carry no gh command", () => {
  assert.deepEqual(controlRpcs.map((r) => r.name).filter((n) => /register/.test(n)), []);
  const handled: string[] = [];
  registerHandlers({ handle: ((contract: { name: string }) => handled.push(contract.name)) as any }, { service: {} as any, control: {} as any, archive: {} as any });
  assert.deepEqual(handled.filter((n) => /register/.test(n)), []);
  assert.deepEqual([...handled].sort(), ["relay.approvals", "relay.archive-list", "relay.archive-set", "relay.epic", "relay.overview", "relay.prs", ...controlRpcs.map((r) => r.name)].sort());
  assert.deepEqual(CONTROL_KINDS.filter((k) => k.startsWith("gh-")), []);
  assert.deepEqual(READ_KINDS.filter((k) => /label/.test(k)), []);
});

test("C313·C326 (R157·R161): every gh argv the executor can build is a REST GET read — `gh api` with no method, field, input or pagination flag", () => {
  const ID = "29a613f7-4c19-4290-8416-8f4a3c2801b4";
  const tools = { paseoCli: "paseo", harnessRoot: "/h" };
  const sample = (kind: string) => ({ kind, repo: "o/r", issue: 5, page: 2, agentId: ID, provider: "claude", workspaceId: "wks_0123456789abcdef", title: "t", message: "m", behavior: "steer", model: null, mode: null, thinking: null, cwd: "/h", handoffFrom: null, prompt: "p" });
  const built = [
    ...READ_KINDS.map((k) => readArgv(sample(k) as unknown as ReadCommand, tools)),
    ...CONTROL_KINDS.map((k) => controlArgv(sample(k) as unknown as ControlCommand, tools)),
  ].filter((a) => a.command === "gh");
  assert.equal(built.length, 5, "the five REST reads are built");
  for (const { args } of built) {
    assert.equal(args[0], "api", args.join(" "));
    assert.ok(/^repos\//.test(args[args[1] === "--hostname" ? 3 : 1]), args.join(" "));
    assert.deepEqual(args.filter((a) => a.startsWith("-")).filter((a) => a !== "--jq"), [], `only --jq (D193) as a flag: ${args.join(" ")}`);
    assert.ok(!args.some((a) => /^(-X|--method|-f|-F|--field|--raw-field|--input|--paginate|--slurp)(=|$)/.test(a)), args.join(" "));
    assert.ok(!args.some((a) => ["edit", "create", "comment", "close", "--add-label"].includes(a)), args.join(" "));
  }
  const kinds: Command["kind"][] = [...READ_KINDS, ...CONTROL_KINDS];
  assert.equal(kinds.filter((k) => /epic-label/.test(k)).length, 0);
});
