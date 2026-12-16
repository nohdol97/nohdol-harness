import { parallelReasons, type ParallelReason } from "../shared/contracts";
import {
  TASK_ID, TRUSTED_ASSOCIATIONS, filterEpics, linkPrs, parseChecklist, parseComments,
  type ChainNode, type GhComment, type GhIssue, type GhPr, type IssueHead, type Read, type TaskItem,
} from "./model";

// Parallel-candidate verdict (spec R45, 「병렬 가능 판정」, D72–D75).

export const PARALLEL_REASONS = parallelReasons;
export const DECLARATION_HOLD_MS = 21_600_000;

type Dep = { epic: number | null; task: string };
export type Verdict = { id: string; candidate: boolean; reason: ParallelReason | null };

export const TASK = /^T\d+[a-z]?$/;
const OTHER_EPIC = /^#(\d+)\s+(\S.*)$/;
// R141: a range `T<a>~T<b>` of integer IDs (wave dash and full-width tilde too), b > a, at most RANGE_MAX tasks long.
const RANGE = /^T(\d+)\s*[~〜～]\s*T(\d+)$/;
const RANGE_MAX = 50;

/** One 선행 token — `T<k>` or a range `T<a>~T<b>` — as task IDs; null outside the grammar. */
function expandTasks(token: string): string[] | null {
  if (TASK.test(token)) return [token];
  const r = RANGE.exec(token);
  if (!r) return null;
  const [a, b] = [Number(r[1]), Number(r[2])];
  if (b <= a || b - a >= RANGE_MAX) return null;
  return Array.from({ length: b - a + 1 }, (_, i) => `T${a + i}`);
}
const DECLARED_TASK = /^-\s+(T\d+[a-z]?)(?![A-Za-z0-9])/;

/** The 「선행:」 clause of a task title: same-epic `T<k>` or `T<a>~T<b>`, other-epic `#<n> T<k>[·T<k>…]` (ranges allowed), a trailing 「머지」 dropped. */
export function parseDeps(title: string): { ok: true; deps: Dep[] } | { ok: false; detail: string } {
  // Anywhere inside the line's parentheses: `(선행: T1)` and the work-tracker form `(C1, C2 · 선행: T0)`.
  const start = /\([^()]*?선행:/.exec(title);
  // A 선행 label the grammar cannot place (nested parentheses, full-width colon) fails closed rather than meaning none.
  if (!start) return /선행\**\s*[:：]/.test(title) ? { ok: false, detail: "선행 해석 불가: 괄호 안 `선행:` 아님" } : { ok: true, deps: [] };
  const rest = title.slice(start.index + start[0].length);
  const clause = rest.slice(0, Math.min(...[rest.indexOf(")"), rest.indexOf(" — "), rest.length].filter((i) => i >= 0)));
  const deps: Dep[] = [];
  for (const raw of clause.split(",")) {
    const piece = raw.replaceAll("**", "").trim().replace(/\s*머지$/, "");
    const same = expandTasks(piece);
    const other = OTHER_EPIC.exec(piece);
    const otherTasks = other ? other[2].split("·").map((t) => expandTasks(t.trim())) : null;
    if (same) for (const task of same) deps.push({ epic: null, task });
    else if (other && otherTasks && otherTasks.every((t) => t)) for (const task of otherTasks.flat() as string[]) deps.push({ epic: Number(other[1]), task });
    else return { ok: false, detail: `선행 해석 불가: ${piece || "(빈 조각)"}` };
  }
  return { ok: true, deps };
}

/** The first `## 테스트` line, trimmed; null without the section. */
export function testsFirstLine(body: string): string | null {
  let inSection = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^##\s/.test(line)) {
      inSection = /^##\s+테스트\s*$/.test(line);
      continue;
    }
    if (inSection && line.trim()) return line.trim();
  }
  return null;
}

/** Task IDs named by a trusted `### 착수 선언` comment younger than DECLARATION_HOLD_MS. */
function declaredTasks(comments: GhComment[], now: number): Set<string> {
  const ids = new Set<string>();
  for (const c of comments) {
    if (!TRUSTED_ASSOCIATIONS.has(c.authorAssociation) || now - Date.parse(c.createdAt) >= DECLARATION_HOLD_MS) continue;
    const lines = c.body.split(/\r?\n/);
    const first = lines.findIndex((l) => l.trim());
    if (first < 0 || !lines[first].trim().startsWith("### 착수 선언")) continue;
    for (const line of lines.slice(first + 1)) {
      const m = DECLARED_TASK.exec(line.trim());
      if (m) ids.add(m[1]);
    }
  }
  return ids;
}

/**
 * The task ID at the head of the latest 「다음」 (row 5; R47's boundary with resume). The head may be bold over more
 * than the ID (`**T0 테스트 골격(…)** — …`, #43), which TASK_ID's paired `**` misses.
 */
export function nextHeadTask(latestNext: string | null): string | null {
  const next = latestNext?.trim() ?? "";
  return (TASK_ID.exec(next) ?? TASK_ID.exec(next.replace(/^\*\*/, "")))?.[2] ?? null;
}

/** Each open task with an ID: the first matching row of the 「병렬 가능 판정」 table, or a candidate. */
export function parallelCandidates(input: {
  body: string;
  tasks: TaskItem[];
  comments: GhComment[];
  now: number;
  mainAlive: boolean;
  latestNext: string | null;
  lanes: { task: string; alive: boolean }[];
  openPrTasks: string[];
  otherEpics: ReadonlyMap<number, TaskItem[]>;
}): Verdict[] {
  const { tasks } = input;
  const deps = new Map(tasks.flatMap((t) => (t.id ? [[t.id, parseDeps(t.title)] as const] : [])));
  const done = (d: Dep) => (d.epic === null ? tasks : input.otherEpics.get(d.epic) ?? []).find((t) => t.id === d.task)?.done ?? false;

  // Row 3: an open T0 lets through itself and the same-epic tasks it (transitively) depends on.
  const t0 = tasks.find((t) => t.id === "T0");
  let scaffold: Set<string> | null = null;
  if (t0 && !t0.done) {
    scaffold = new Set(["T0"]);
    for (const id of scaffold) {
      const d = deps.get(id);
      if (d?.ok) for (const dep of d.deps) if (dep.epic === null) scaffold.add(dep.task);
    }
  } else if (!t0 && !testsFirstLine(input.body)?.startsWith("해당 없음")) scaffold = new Set();

  // Row 5: the latest 「다음」 head always; the first open task while main lives or without any trusted log.
  const nextHead = nextHeadTask(input.latestNext);
  const firstOpen = tasks.find((t) => !t.done);
  const firstHeld = input.mainAlive || parseComments(input.comments).logs.length === 0;
  const declared = declaredTasks(input.comments, input.now);

  const reasonOf = (task: TaskItem & { id: string }): ParallelReason | null => {
    const d = deps.get(task.id)!;
    if (!TASK.test(task.id) || !d.ok) return "deps-unparsed";
    if (d.deps.some((dep) => !done(dep))) return "deps-pending";
    if (scaffold && !scaffold.has(task.id)) return "t0-hold";
    if (input.lanes.some((l) => l.task === task.id && l.alive)) return "held-lane";
    if (task.id === nextHead || (task === firstOpen && firstHeld)) return "held-main";
    if (declared.has(task.id)) return "declared";
    if (input.openPrTasks.includes(task.id)) return "pr-open";
    return null;
  };
  return tasks.flatMap((t) => {
    if (t.done || !t.id) return [];
    const reason = reasonOf(t as TaskItem & { id: string });
    return [{ id: t.id, candidate: reason === null, reason }];
  });
}

/**
 * R45 over one cycle's reads (R46): the epic detail (server/service.ts) and the parallel preview and run
 * (server/control.ts) share it. A closed issue has no candidates; unreadable Paseo or PR list leaves it unknown.
 * `launched` are this process's lane launches still held (R47's 2 minutes) — row 4 holds them as live lanes.
 */
export function epicVerdict(i: {
  repo: string;
  issue: number;
  view: Extract<Read<GhIssue>, { ok: true }>;
  trusted: string[];
  now: number;
  lanes: Read<{ main: ChainNode[]; lanes: { task: string; nodes: ChainNode[] }[] }>;
  prs: Read<GhPr[]>;
  list: Read<IssueHead[]>;
  launched: readonly string[];
}): Read<Verdict[]> {
  const { view, lanes, prs } = i;
  if (view.value.state !== "OPEN") return { ...view, value: [] };
  if (!lanes.ok) return lanes;
  if (!prs.ok) return prs;
  const { body, comments } = view.value;
  const { tasks } = parseChecklist(body);
  const links = linkPrs(i.repo, i.issue, tasks.flatMap((t) => (t.id ? [t.id] : [])), prs.value, i.trusted);
  // Other epics come from the trusted issue list only; missing → pending (R46).
  const otherEpics = new Map((i.list.ok ? filterEpics(i.list.value, i.trusted, i.now) : []).map((e) => [e.number, parseChecklist(e.body).tasks]));
  return {
    ok: true, source: "github", checkedAt: Math.min(view.checkedAt, prs.checkedAt),
    value: parallelCandidates({
      body, tasks, comments, now: i.now,
      mainAlive: lanes.value.main.at(-1)?.alive ?? false,
      latestNext: parseComments(comments).latestNext,
      lanes: [
        ...lanes.value.lanes.map((l) => ({ task: l.task, alive: l.nodes.some((n) => n.alive) })),
        ...i.launched.map((task) => ({ task, alive: true })),
      ],
      openPrTasks: links.filter((l) => l.state === "OPEN").flatMap((l) => l.taskIds),
      otherEpics,
    }),
  };
}
