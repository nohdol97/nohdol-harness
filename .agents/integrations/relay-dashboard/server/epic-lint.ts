import { parseChecklist } from "./model";
import { TASK, parseDeps, testsFirstLine } from "./parallel";

/** One problem in an epic body that would leave a task outside the dashboard's 병렬 판정 or stuck in it (R142). */
export interface LintIssue {
  task: string | null;
  line: string;
  problem: string;
}

// A 태스크-section line that reads like a task but has no check box, so parseChecklist drops it.
const BOXLESS_TASK = /^(?:[-*]\s+)?(\*\*)?T\d+[a-z]?(?:\*\*)?(?:\s|$)/;

const key = (i: LintIssue) => `${i.task ?? i.line}|${i.problem}`;

/**
 * Lint an epic body with the dashboard's own readers (`parseChecklist`, `parseDeps`, the T0 rule of `parallelCandidates`),
 * so registration never writes a line the dashboard shows as 해석 불가 or a task it can never start (R142).
 * Finished lines are history and are not linted. With `baseline` (the live body before an edit), only problems the edit
 * adds are returned.
 */
export function lintEpicBody(body: string, baseline?: string): LintIssue[] {
  const issues = lint(body);
  if (baseline === undefined) return issues;
  const before = new Set(lint(baseline).map(key));
  return issues.filter((i) => !before.has(key(i)));
}

function lint(body: string): LintIssue[] {
  if (!/^##\s+태스크\s*$/m.test(body)) return [{ task: null, line: "", problem: "`## 태스크` 절이 없다 — 관제가 태스크를 하나도 읽지 못한다" }];
  const { tasks, outOfFormat } = parseChecklist(body);
  const issues: LintIssue[] = [];
  const add = (task: string | null, line: string, problem: string) => issues.push({ task, line, problem });
  if (tasks.length === 0) add(null, "", "`## 태스크` 절에 체크리스트 줄(`- [ ] T<n> …`)이 없다");
  for (const line of outOfFormat)
    if (BOXLESS_TASK.test(line)) add(null, line, "체크박스(`- [ ] `)가 없다 — 관제가 태스크로 보지 않는다");
  const ids = new Set(tasks.flatMap((t) => (t.id ? [t.id] : [])));
  const t0 = tasks.find((t) => t.id === "T0");
  if (!t0 && !testsFirstLine(body)?.startsWith("해당 없음"))
    add(null, "", "`T0` 줄이 없는데 `## 테스트` 첫 줄이 「해당 없음」으로 시작하지 않는다 — 관제는 모든 태스크를 「T0 먼저」로 묶는다. 테스트 골격 태스크의 ID는 정확히 `T0`이다");

  // Lines the dashboard can judge: unfinished, `T<n>` ID, parsed 선행 naming only tasks this epic has.
  const judged = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const t of tasks) {
    const line = t.id ? `${t.id} ${t.title}` : t.title;
    if (t.id && seen.has(t.id)) add(t.id, line, "태스크 ID 중복 — 관제와 재개 지점이 어느 줄인지 정할 수 없다");
    if (t.id) seen.add(t.id);
    if (t.done) continue;
    if (!t.id || !TASK.test(t.id)) {
      add(t.id, line, "태스크 ID가 `T<숫자>`(소문자 한 글자 접미 허용) 형식이 아니다 — 관제가 해석 불가로 두거나 태스크로 보지 않는다");
      continue;
    }
    const d = parseDeps(t.title);
    if (!d.ok) {
      add(t.id, line, `${d.detail} — \`선행:\`에는 태스크 ID(\`T1\`, \`T1~T3\`, \`#45 T2\`)만 쓴다. 사용자 확인은 의존이 아니다(루트 §13-0)`);
      continue;
    }
    const same = d.deps.filter((x) => x.epic === null).map((x) => x.task);
    const missing = same.filter((x) => !ids.has(x));
    for (const m of missing) add(t.id, line, `선행 \`${m}\`가 이 에픽에 없다 — 영원히 「선행 대기」로 남는다`);
    if (!missing.length) judged.set(t.id, same);
  }

  // Liveness, as the dashboard's rows 2 and 3 decide it (other-epic 선행 assumed met): start whatever is startable until
  // nothing changes; a judged task never started sits behind a cycle or itself (reviewer N2).
  const done = new Set(tasks.filter((t) => t.done && t.id).map((t) => t.id!));
  const scaffold = new Set<string>(["T0"]);
  for (const id of scaffold) for (const dep of judged.get(id) ?? []) scaffold.add(dep);
  for (let changed = true; changed; ) {
    changed = false;
    for (const [id, deps] of judged) {
      if (done.has(id)) continue;
      const held = t0 && !done.has("T0") && !scaffold.has(id);
      if (!held && deps.every((x) => done.has(x))) {
        done.add(id);
        changed = true;
      }
    }
  }
  const reported = new Set(issues.flatMap((i) => (i.task ? [i.task] : [])));
  for (const t of tasks)
    if (t.id && judged.has(t.id) && !done.has(t.id))
      add(t.id, `${t.id} ${t.title}`, (judged.get(t.id) ?? []).some((d) => reported.has(d))
        ? "위에서 보고한 줄에 선행이 막혀 시작될 수 없다 — 그 줄을 고치면 풀린다"
        : "선행이 순환하거나 자기 자신을 가리켜 시작될 수 없다 — 「선행 대기」나 「T0 먼저」에서 영원히 멈춘다");
  return issues;
}
