import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lintEpicBody } from "../server/epic-lint";
import { HERE } from "./helpers";
import { parallelCandidates } from "../server/parallel";
import { parseChecklist } from "../server/model";

const body = (tasks: string, tests = "| C1 | `a.test.ts` | T1 | 골격 |") => `## 배경\nx\n\n## 테스트\n${tests}\n\n## 태스크\n${tasks}\n\n## 진행 로그\n`;
const GOOD = body([
  "- [ ] T0 테스트 골격 — 실패 예상 표시로 먼저 머지",
  "- [ ] T1 첫 기능 (C1 · 선행: T0)",
  "- [ ] T2 둘째 기능 (C2, C3 · 선행: T0, T1)",
  "- [ ] T3 보고 (C4 · 선행: T0, T1~T2) — 비동기: 보고 후 다음 태스크로",
].join("\n"));
const problems = (b: string) => lintEpicBody(b).map((i) => `${i.task ?? "-"}: ${i.problem}`);

test("C272 (R142): a work-tracker-shaped epic body lints clean", () => {
  assert.deepEqual(problems(GOOD), []);
});

test("C273 (R142): every unfinished line the dashboard would show as 해석 불가 is reported, with the line", () => {
  // The malmun #27 and PKI #370 shapes that showed 해석 불가 on 2026-12-05.
  const b = body([
    "- [x] T0 골격",
    "- [ ] T5 웹 푸시 (선행: 4단계 확인) — 계획",
    "- [ ] T6 Expo (선행: T5 확인)",
    "- [ ] TA 공용 구조 (선행: T0)",
    "- [ ] 4단계 실행 확인 보고 뒤 멈춤",
  ].join("\n"));
  const out = lintEpicBody(b);
  for (const needle of ["4단계 확인", "T5 확인", "TA", "4단계 실행 확인 보고"]) assert.ok(out.some((i) => (i.line + i.problem).includes(needle)), needle);
  assert.equal(out.length, 4);
  // Each reported line really is deps-unparsed (or invisible) to the dashboard — the lint and the dashboard agree.
  const tasks = parseChecklist(b).tasks;
  const v = parallelCandidates({ body: b, tasks, comments: [], now: Date.now(), mainAlive: false, latestNext: null, lanes: [], openPrTasks: [], otherEpics: new Map() } as any);
  assert.deepEqual(v.filter((x) => x.reason === "deps-unparsed").map((x) => x.id).sort(), ["T5", "T6"]);
});

test("C274 (R142): an epic whose scaffold task is not literally T0 is reported — every task would sit at T0 먼저", () => {
  const b = body(["- [x] T0a 스펙과 골격", "- [ ] T5 웹 푸시 (C1 · 선행: T0a)"].join("\n"));
  assert.ok(problems(b).some((p) => p.includes("T0")), problems(b).join("\n"));
  assert.deepEqual(problems(body("- [ ] T1 문서 정리", "해당 없음 — 문서만")), [], "a non-code epic needs no T0");
});

test("C275 (R142): a dependency on a task the epic does not have, a duplicate ID, a parsed non-T ID, and structure gaps are reported", () => {
  const b = body(["- [ ] T0 골격", "- [ ] T1 a (C1 · 선행: T0, T9)", "- [ ] T2 b (C2 · 선행: T0)", "- [ ] T2 c (C3 · 선행: T0)", "- [ ] P01 다른 접두 (선행: T0)"].join("\n"));
  const p = problems(b).join("\n");
  assert.match(p, /T9/);
  assert.match(p, /T2: .*중복/);
  assert.match(p, /P01: .*형식/);
  assert.deepEqual(problems(body("- [x] T0 골격\n- [x] T1 끝남 (선행: 어제)")), [], "finished lines are history, not linted");
  assert.ok(problems("## 배경\nx\n").some((x) => x.includes("`## 태스크` 절이 없다")), "no 태스크 section");
  assert.ok(problems(body("", "해당 없음 — x")).some((x) => x.includes("체크리스트")), "an empty checklist");
  assert.ok(problems(body("- [ ] T0 골격\nT1 체크박스 없음 (선행: T0)")).some((x) => x.includes("체크박스")), "a task-looking line without a check box");
  assert.deepEqual(problems(body("- [ ] T0 골격\n메모: 순서는 스펙을 따른다")), [], "a prose note in the section is not a task");
  assert.ok(problems(body("- [ ] T0 골격\n- T1 불릿만 (선행: T0)")).some((x) => x.includes("체크박스")), "the bullet form without a box");
  for (const note of ["T0이 머지된 뒤 T1을 시작한다", "- T1은 #45와 파일이 겹친다"])
    assert.deepEqual(problems(body(`- [ ] T0 골격\n${note}`)), [], `a Korean note starting with an ID: ${note}`);
});

test("C277 (R142): tasks that can never start — self-dependency, cycles, a cycle through T0 — are reported; reachable shapes are not", () => {
  for (const tasks of [
    ["- [ ] T0 골격", "- [ ] T1 a (C1 · 선행: T0, T1)"],
    ["- [ ] T0 골격", "- [ ] T1 a (C1 · 선행: T0, T2)", "- [ ] T2 b (C2 · 선행: T0, T1)"],
    ["- [ ] T0 골격 (선행: T2)", "- [ ] T2 b (C2 · 선행: T0)"],
  ]) assert.ok(problems(body(tasks.join("\n"))).some((x) => x.includes("시작될 수 없다")), tasks.join(" / "));
  // Reviewer N1: the spec-first shape (T1 design → T0 scaffold → rest) of epics #45/#46/#48, a task with no 선행 at all,
  // and a task added after T0 merged are all reachable, so none is reported.
  const specFirst = ["- [ ] T1 설계·스펙 개정 — 스펙 먼저", "- [ ] T0 테스트 골격 (선행: T1)", "- [ ] T2 구현 (C1 · 선행: T0, T1)", "- [ ] T3 독립 정리"];
  assert.deepEqual(problems(body(specFirst.join("\n"))), []);
  assert.deepEqual(problems(body("- [x] T0 골격\n- [ ] T9 나중에 더한 일")), []);
  // A dependant listed before its dependency needs more than one pass (reviewer S1).
  assert.deepEqual(problems(body(["- [ ] T0 골격", "- [ ] T3 c (C3 · 선행: T0, T2)", "- [ ] T2 b (C2 · 선행: T0, T1)", "- [ ] T1 a (C1 · 선행: T0)"].join("\n"))), []);
  // A task stuck only behind a line already reported is not called a cycle (reviewer S3).
  const behind = problems(body(["- [ ] T0 골격", "- [ ] T1 a (선행: 4단계 확인)", "- [ ] T2 b (C2 · 선행: T0, T1)"].join("\n")));
  assert.ok(behind.some((x) => x.startsWith("T2: 위에서 보고한 줄")), behind.join("\n"));
});

test("C278 (R142): with a baseline (the live body), only problems the edit adds are reported", () => {
  const live = body("- [ ] T0 골격\n- [ ] T1 a (선행: 4단계 확인)");
  const edited = body("- [ ] T0 골격\n- [ ] T1 a (선행: 4단계 확인)\n- [ ] T2 b (선행: T5 확인)");
  assert.deepEqual(lintEpicBody(edited, live).map((i) => i.task), ["T2"]);
  assert.deepEqual(lintEpicBody(live, live), []);
  // The key holds both the task and the problem: the same task with a new problem, or a new task with an old problem, is new.
  const newProblem = body("- [ ] T0 골격\n- [ ] T1 a (선행: T0, T9)");
  assert.deepEqual(lintEpicBody(newProblem, live).map((i) => i.task), ["T1"]);
  const otherTask = body("- [ ] T0 골격\n- [ ] T2 a (선행: 4단계 확인)");
  assert.deepEqual(lintEpicBody(otherTask, live).map((i) => i.task), ["T2"]);
});

test("C276 (R142): the CLI exits 65 with the problems, 0 on a clean body, 64 on a usage error, and --baseline narrows to new problems", () => {
  const dir = mkdtempSync(join(tmpdir(), "epic-lint-"));
  const run = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", join(HERE, "..", "scripts", "epic-lint.ts"), ...args], { encoding: "utf8" });
  writeFileSync(join(dir, "good.md"), GOOD);
  writeFileSync(join(dir, "bad.md"), body("- [ ] T0 골격\n- [ ] T1 a (선행: T0 확인)"));
  const good = run(join(dir, "good.md"));
  assert.equal(good.status, 0, good.stderr);
  const bad = run(join(dir, "bad.md"));
  assert.equal(bad.status, 65, "65, not 1 — a crashed runner (npx without node_modules) exits 1");
  assert.match(bad.stdout, /T1/);
  assert.match(bad.stdout, /T0 확인/);
  assert.equal(run().status, 64);
  assert.equal(run(join(dir, "missing.md")).status, 64);
  assert.equal(run(join(dir, "bad.md"), "--baseline", join(dir, "bad.md")).status, 0, "nothing new against the live body");
  assert.equal(run(join(dir, "bad.md"), "--baseline", join(dir, "good.md")).status, 65);
  assert.equal(run(join(dir, "bad.md"), "--baseline").status, 64);
  assert.equal(run(join(dir, "bad.md"), "--base", join(dir, "good.md")).status, 64, "unknown flag");
  assert.equal(run(join(dir, "bad.md"), "--baseline", join(dir, "good.md"), "extra").status, 64, "extra argument");
  assert.match(bad.stdout.trim().split("\n").at(-1)!, /^epic-lint: /, "the last line is the lint's verdict");
});
