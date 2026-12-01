import assert from "node:assert/strict";
import { test } from "node:test";
import { controlArgv, createExecutor } from "../server/executor";
import type { ControlResult } from "../shared/control-contracts";
import { ControlWorld, ENVELOPE, EPIC, ISSUE, LAST, NEW, NEXT, PREV, REPO, TITLE, setupControl } from "./control-world";
import { fakeRunner, harnessRoot } from "./helpers";

// R125 (C230–C233): a dashboard launch opens in the epic's existing workspace — the same predicate as
// session-handoff.py `epic_workspace` (HW-R2·HW-R4) — and only otherwise creates and renames one (R96).

const WKS_E = "wks_eeeeeeeeeeeeeeee";
const WKS_OTHER = "wks_dddddddddddddddd";
const WKS_NEW = "wks_aaaaaaaaaaaaaaaa";
const REUSE_WARNING = "에픽 워크스페이스 확인 안 됨 — 새 워크스페이스로 열었음";
const WS_WARNING = "워크스페이스 이름 확인 안 됨 — Paseo에서 바꾸세요";
const EXTRA = "aaaaaaaa-0000-4000-8000-0000000000ee";
const leave = (w: ControlWorld) => { w.sessions.find((x) => x.id === LAST)!.workspaceId = undefined; };
const NAME = `r #${ISSUE} ${TITLE}`;

const resumeInput = () => ({
  repo: REPO, issue: ISSUE, lastAgentId: LAST, expectedNext: NEXT,
  prompt: `이어서 하자 — #${ISSUE} ${TITLE}. 첫 행동: ${NEXT}\n${ENVELOPE}`,
  provider: "claude", model: "claude-opus-5-5", mode: "auto", thinking: "medium",
});
const PBODY = "## 태스크\n- [x] T0 골격\n- [x] T1 스펙\n- [ ] T2 사전 로딩 (선행: T1)\n- [ ] T3 판정 (선행: T1)\n- [ ] T4 실행 (선행: T3)\n";
const T3_LINE = "T3 판정 (선행: T1)";
const parallelInput = () => ({
  repo: REPO, issue: ISSUE, task: "T3", expectedTask: T3_LINE,
  prompt: `병렬로 진행하자 — #${ISSUE} ${TITLE}. 맡을 태스크: ${T3_LINE}. 이 태스크만 맡는다.`,
  provider: "claude", model: "claude-opus-5-5", mode: null, thinking: null,
});

/** A world whose epic has a workspace `NAME` at the root, holding the chain's last session. `tweak` may spoil it. */
function world(tweak: (w: ControlWorld, root: string) => void = () => {}, lane = false) {
  const root = harnessRoot();
  const w = new ControlWorld();
  if (lane) {
    w.body = PBODY;
    w.next = "T2 사전 로딩";
  }
  w.workspaces = [{ workspaceId: WKS_E, name: NAME, cwd: root }];
  w.sessions.find((s) => s.id === LAST)!.workspaceId = WKS_E;
  tweak(w, root);
  return setupControl(w, root);
}
type Setup = ReturnType<typeof setupControl>;
const runArgs = (s: Setup) => s.ran("run")[0].args;
const renames = (s: Setup) => s.argv().filter((a) => a[0] === "workspace" && a[1] === "rename");
const accept = (r: ControlResult) => {
  assert.equal(r.status, "accepted", JSON.stringify(r));
  return r as Extract<ControlResult, { status: "accepted" }>;
};
const flag = (args: string[]) => (args.includes("--workspace") ? args[args.indexOf("--workspace") + 1] : null);

test("C230 (R125) resume with a matching epic workspace runs with --workspace <id>, renames nothing, warns of nothing", async () => {
  const s = world();
  const out = accept(await s.control.resume(resumeInput()));
  assert.equal(flag(runArgs(s)), WKS_E);
  assert.deepEqual(renames(s), []);
  assert.equal(s.argv().filter((a) => a[0] === "workspace" && a[1] === "ls").length, 1, "no second read — nothing was created to name");
  assert.deepEqual(out.steps, [{ step: "run", ok: true }, { step: "detach", ok: true }]);
  assert.deepEqual(out.warnings, []);
  assert.equal(out.newAgentId, NEW);
});

test("C230 (R125) a parallel lane opens in the epic's workspace too", async () => {
  const s = world(() => {}, true);
  const out = accept(await s.control.parallel(parallelInput()));
  assert.equal(flag(runArgs(s)), WKS_E);
  assert.ok(runArgs(s).includes("relay-task=T3"));
  assert.deepEqual(renames(s), []);
  assert.deepEqual(out.warnings, []);
});

test("C230 (R125) several candidates: the first non-lane epic session in ls order picks the workspace", async () => {
  const s = world((w, root) => {
    // The two orders disagree: `workspace ls` lists WKS_E first, `ls` lists PREV (in WKS_OTHER) before LAST (in WKS_E).
    w.workspaces.push({ workspaceId: WKS_OTHER, name: NAME, cwd: root });
    w.sessions.find((x) => x.id === PREV)!.workspaceId = WKS_OTHER;
  });
  accept(await s.control.resume(resumeInput()));
  assert.equal(flag(runArgs(s)), WKS_OTHER);
});

test("C231 (R125) not chosen — other cwd, name without `#<n>` (or only unanchored), another number, another epic's sessions: a new workspace is made and named (R96)", async () => {
  const cases: [string, (w: ControlWorld, root: string) => void][] = [
    ["cwd differs", (w) => { w.workspaces[0].cwd = "/elsewhere"; }],
    ["name has another number", (w, root) => { w.workspaces[0] = { workspaceId: WKS_E, name: `r #${ISSUE}0 x`, cwd: root }; }],
    ["name matching only unanchored", (w, root) => { w.workspaces[0] = { workspaceId: WKS_E, name: `my proj #${ISSUE} x`, cwd: root }; }],
    ["name without #<n>", (w, root) => { w.workspaces[0] = { workspaceId: WKS_E, name: "main", cwd: root }; }],
    // The chain's own sessions leave WKS_E; only the extra session lives there.
    ["sessions of another epic", (w) => { leave(w); w.sessions.push({ id: EXTRA, alive: false, epic: "o/other#43", created: 1, workspaceId: WKS_E }); }],
  ];
  for (const [label, tweak] of cases) {
    const s = world((w, root) => { tweak(w, root); w.created = [{ workspaceId: WKS_NEW }]; });
    const out = accept(await s.control.resume(resumeInput()));
    assert.equal(flag(runArgs(s)), null, label);
    assert.deepEqual(renames(s), [["workspace", "rename", WKS_NEW, NAME]], label);
    assert.deepEqual(out.steps.map((x) => x.step), ["run", "detach", "workspace"], label);
  }
});

test("C232 (R125) the agent list failing — no --workspace, a new workspace named (R96), accepted with the reuse warning", async () => {
  const s = world((w) => { w.created = [{ workspaceId: WKS_NEW }]; w.lsDownAfterWsLs = true; });
  const out = accept(await s.control.resume(resumeInput()));
  assert.equal(flag(runArgs(s)), null);
  assert.deepEqual(renames(s), [["workspace", "rename", WKS_NEW, NAME]]);
  assert.deepEqual(out.warnings, [REUSE_WARNING]);
  assert.equal(out.newAgentId, NEW);
});

test("C232 (R125) both reads failing — no --workspace, no rename, only the R96 warning (not the reuse one), accepted", async () => {
  const s = world((w) => { w.created = [{ workspaceId: WKS_NEW }]; w.wsLsFail.add(1); w.lsDownAfterWsLs = true; });
  const out = accept(await s.control.resume(resumeInput()));
  assert.equal(flag(runArgs(s)), null);
  assert.deepEqual(renames(s), []);
  assert.deepEqual(out.warnings, [WS_WARNING]);
});

test("C232 (R125) the workspace list failing — no --workspace, no rename, only the R96 warning, accepted", async () => {
  const s = world((w) => { w.created = [{ workspaceId: WKS_NEW }]; w.wsLsFail.add(1); });
  const out = accept(await s.control.resume(resumeInput()));
  assert.equal(flag(runArgs(s)), null);
  assert.deepEqual(renames(s), []);
  assert.deepEqual(out.warnings, [WS_WARNING]);
});

test("C236 (R125) a workspace id outside ^wks_[0-9a-f]{16}$ is not a candidate — the launch is accepted without --workspace and a new workspace is named", async () => {
  for (const id of ["wks_EEEEEEEEEEEEEEEE", "ws-legacy-1", "wks_0123456789abcdef01"]) {
    const s = world((w, root) => {
      w.workspaces[0] = { workspaceId: id, name: NAME, cwd: root };
      w.sessions.find((x) => x.id === LAST)!.workspaceId = id;
      w.created = [{ workspaceId: WKS_NEW }];
    });
    const out = accept(await s.control.resume(resumeInput()));
    assert.equal(flag(runArgs(s)), null, id);
    assert.deepEqual(renames(s), [["workspace", "rename", WKS_NEW, NAME]], id);
    assert.deepEqual(out.warnings, [], id);
  }
});

test("C237 (R125) a workspace holding only the epic's lanes is reused when no workspace holds a main-chain session — lanes in a row share one", async () => {
  const PBODY5 = `${PBODY}- [ ] T5 단추 (선행: T1)\n`;
  const T5_LINE = "T5 단추 (선행: T1)";
  const s = world((w) => { w.body = PBODY5; w.next = "T2 사전 로딩"; w.workspaces = []; leave(w); w.created = [{ workspaceId: WKS_NEW }]; }, true);
  accept(await s.control.parallel(parallelInput()));
  assert.equal(flag(s.ran("run")[0].args), null, "the first lane finds nothing and creates one");
  // What Paseo and R96 leave behind: the new workspace carries the epic's name and holds the first lane's session.
  s.world.workspaces.find((x) => x.workspaceId === WKS_NEW)!.name = `r #${ISSUE} T3 ${TITLE}`;
  s.world.sessions.push({ id: EXTRA, alive: true, epic: EPIC, task: "T3", created: 1, workspaceId: WKS_NEW });
  s.world.created = [];
  const second = accept(await s.control.parallel({ ...parallelInput(), task: "T5", expectedTask: T5_LINE, prompt: parallelInput().prompt.replace(T3_LINE, T5_LINE) }));
  assert.equal(flag(s.ran("run")[1].args), WKS_NEW);
  assert.equal(renames(s).length, 1, "only the first lane's workspace was named");
  assert.deepEqual(second.warnings, []);
});

test("C237 (R125) a workspace with a main-chain session still comes before a lane-only one, whatever the ls order", async () => {
  const s = world((w, root) => {
    w.workspaces.unshift({ workspaceId: WKS_OTHER, name: NAME, cwd: root });
    w.sessions.unshift({ id: EXTRA, alive: true, epic: EPIC, task: "T1", created: 1, workspaceId: WKS_OTHER });
  });
  accept(await s.control.resume(resumeInput()));
  assert.equal(flag(runArgs(s)), WKS_E);
});

const RUN = {
  kind: "paseo-run", provider: "claude", model: null, mode: null, thinking: null, cwd: "/h", handoffFrom: null, epic: "o/r#43", prompt: "p",
} as const;
const TOOLS = { paseoCli: "paseo", harnessRoot: "/h" };

test("C233 (R20·R125) paseo run adds --workspace <wks id> right after --cwd; ids outside ^wks_[0-9a-f]{16}$ are refused without running", async () => {
  const args = controlArgv({ ...RUN, workspace: WKS_E }, TOOLS).args;
  assert.deepEqual(args.slice(args.indexOf("--cwd"), args.indexOf("--cwd") + 4), ["--cwd", "/h", "--workspace", WKS_E]);
  assert.equal(controlArgv(RUN, TOOLS).args.includes("--workspace"), false);
  const { run, calls } = fakeRunner(() => "");
  const exec = createExecutor(run);
  for (const workspace of ["wks_0123456789ABCDEF", "wks_0123456789abcde", "--all", "", "wks_0123456789abcdef0"]) {
    assert.deepEqual(await exec({ ...RUN, workspace }, TOOLS), { ok: false, error: "rejected", exitCode: null, stdout: "" }, workspace);
  }
  assert.equal(calls.length, 0);
});
