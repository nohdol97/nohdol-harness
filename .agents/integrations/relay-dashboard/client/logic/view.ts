import {
  STALE_AFTER_MS, type ApprovalsOutput, type ArchiveListOutput, type ArchiveSetOutput, type chainStates, type EpicOutput, type OverviewOutput, type ParallelReason,
  type unknownReasons,
} from "../../shared/contracts";
import { parallelInput, type ControlResult, type ParallelInput, type ParallelPreviewOutput, type RejectReason, type StepOutcome } from "../../shared/control-contracts";
import { delivery } from "../../shared/delivery";
import { GITHUB, REPO } from "../../shared/patterns";
import { repoKey } from "../../shared/patterns";
import { PARALLEL_ICON, type IconEntry, type Tone } from "./icons";
import { sendableText } from "./message";

// Display decisions shared by the screen components (spec R4, R7, R8, R14–R18, R20a, R21; D25):
// components render what these return and decide nothing themselves.

export type UnknownReason = (typeof unknownReasons)[number];
export type ChainState = (typeof chainStates)[number];
export type Sourced<T> =
  | { state: "fresh" | "stale"; source: string; checkedAt: string; value: T }
  | { state: "unknown"; source: string; checkedAt: string; reason: UnknownReason; detail: string };

const SOURCE_LABEL: Record<string, string> = { github: "GitHub", paseo: "Paseo", harness: "하네스 기록", context: "컨텍스트" };

/** An unknown value never shows a last value (R4); every label contains 「확인 안 됨」 except an untrusted author. */
export function unknownLabel(reason: UnknownReason): string {
  if (reason === "확인 안 됨" || reason === "신뢰 안 됨") return reason;
  return `확인 안 됨 — ${reason}`;
}

/** Clock skew tolerated ahead of now; a time further ahead is mislabelled (e.g. local time with a UTC suffix, R19). */
const FUTURE_SKEW_MS = 60_000;

export function ago(checkedAt: string, now: number): string {
  const at = Date.parse(checkedAt);
  if (Number.isNaN(at)) return "시각 확인 안 됨";
  if (at - now > FUTURE_SKEW_MS) return "미래 시각";
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}시간 전` : `${Math.floor(hours / 24)}일 전`;
}

export type Shown<T> =
  | { known: true; value: T; dim: boolean; caption: string }
  | { known: false; text: string; caption: string };

/**
 * Whether a value reads stale as of `now` (R41): a value served `fresh` is stale once its read is 10 minutes old, so a
 * reused snapshot or a failed re-read that keeps the last value still dims in time. `unknown` is never stale.
 */
export function staleAt(value: { state: string; checkedAt: string }, now: number): boolean {
  return value.state === "stale" || (value.state === "fresh" && now - Date.parse(value.checkedAt) > STALE_AFTER_MS);
}

function stateAt<T>(value: Sourced<T>, now: number): Sourced<T> {
  return value.state === "fresh" && staleAt(value, now) ? { ...value, state: "stale" } : value;
}

/** A sourced value as shown: stale values are dimmed (10 min, re-derived from `checkedAt`), unknown ones replaced. */
export function shown<T>(value: Sourced<T>, now: number): Shown<T> {
  const caption = `${SOURCE_LABEL[value.source] ?? value.source} · ${ago(value.checkedAt, now)} 확인`;
  if (value.state === "unknown") return { known: false, text: unknownLabel(value.reason), caption };
  return { known: true, value: value.value, dim: stateAt(value, now).state === "stale", caption };
}

type PrLinks = Extract<EpicOutput["prs"], { state: "fresh" | "stale" }>["value"]["links"];

/** PRs whose title names the task, and PRs tied to the epic without naming any task. */
export function prsByTask(links: PrLinks, taskId: string | null): PrLinks {
  return taskId === null ? [] : links.filter((l) => l.taskIds.includes(taskId));
}

/** Numbers of MERGED PRs that name this epic and this unfinished task: its checkbox is missing (R144). */
export function checkMissing(task: { id: string | null; done: boolean }, links: PrLinks): number[] {
  if (task.done || task.id === null) return [];
  return links.filter((l) => l.state === "MERGED" && l.epicTaskIds.includes(task.id!)).map((l) => l.number);
}

export function epicWidePrs(links: PrLinks): PrLinks {
  return links.filter((l) => l.taskIds.length === 0);
}

const OWN_URL = /^https:\/\/([^/]+)\/([^/]+)\/([^/]+)\/(pull|issues)\/(\d+)$/;

/**
 * MP-R21: `url` only when it is `repo`'s own pull request or issue address — `https://github.com/<owner>/<name>/<kind>/<n>`
 * for `owner/name`, `https://<host>/<owner>/<name>/<kind>/<n>` for a GHE `host/owner/name` — compared without case
 * (MP-D13); anything else is shown as text. The repository comes from configuration, never from the address.
 */
export function repoUrl(url: string, repo: string, kind: "pull" | "issues"): string | null {
  if (!REPO.test(repo)) return null;
  const parts = repo.split("/");
  const [host, owner, name] = parts.length === 3 ? parts : [GITHUB, ...parts];
  const m = OWN_URL.exec(url);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  return m && m[4] === kind && same(m[1], host) && same(m[2], owner) && same(m[3], name) ? url : null;
}

export const ROTATE_AT_TOKENS = 100_000;

const CONTEXT_REASON: Record<string, string> = {
  "no-record": "확인 안 됨 — Paseo 레코드 없음",
  "unsupported-provider": "확인 안 됨 — 이 제공자는 산출하지 않음",
  "no-transcript": "확인 안 됨 — transcript 없음",
  "no-usage": "확인 안 됨 — 사용량 기록 없음",
};

/** Gauge scale (R31, D59): 0–120k, a warning line at 80k and the rotation line at 100k. */
export const GAUGE_MAX_TOKENS = 120_000;
export const WARN_AT_TOKENS = 80_000;

/** Context gauge (R7 ⑤, R31, D14): live sessions against the rotation line, ended ones as the last measurement. */
export function contextView(
  context: Sourced<{ tokens: number | null; reason: string | null }>,
  alive: boolean,
  now: number,
  waiting = false,
): { label: string; text: string; fill: number | null; tone: Tone; status: string | null; scale: string; dim: boolean; caption: string } {
  const label = alive ? "컨텍스트 / 100k 교대선" : "마지막 측정값";
  const scale = alive ? "/ 100k 교대선" : "마지막 측정값";
  const s = shown(context, now);
  const none = { label, scale, fill: null, tone: "idle" as const, status: null, caption: s.caption };
  if (!s.known) return { ...none, text: s.text, dim: false };
  const { tokens, reason } = s.value;
  if (tokens === null) return { ...none, text: (reason && CONTEXT_REASON[reason]) ?? "확인 안 됨", dim: s.dim };
  const base = { label, scale, text: `${Math.round(tokens / 1000)}k`, fill: Math.min(1, tokens / GAUGE_MAX_TOKENS), dim: s.dim, caption: s.caption };
  if (!alive) return { ...base, tone: "idle", status: null };
  if (waiting) return { ...base, tone: "idle", status: "대기" };
  if (tokens >= ROTATE_AT_TOKENS) return { ...base, tone: "warn", status: "교대 중" };
  if (tokens >= WARN_AT_TOKENS) return { ...base, tone: "warn", status: "교대 임박" };
  return { ...base, tone: "run", status: `여유 ${Math.round((ROTATE_AT_TOKENS - tokens) / 1000)}k` };
}

export interface ChainControls {
  /** The last session when it is alive: the one message, stop and pause act on. */
  liveAgentId: string | null;
  /** How the live session is named in the stop confirmation. */
  liveLabel: string | null;
  /** The last session, alive or not: the tab to open. */
  lastAgentId: string | null;
  message: boolean;
  stopNow: boolean;
  pauseAfterTask: boolean;
  cancelPause: boolean;
  /** 「시작/재개…」 (R36, D57): the screen's early read of R14; the server still decides. */
  resume: boolean;
  /** The toolbar note when no live session is named (F-K1); null when it is — the screen draws 「→ 」 + liveLabel. */
  hint: string | null;
}

/** The chain's last session (the tab to open, the marker's owner) and, when it is alive, the one controls act on. */
export function controlTarget(epic: EpicOutput): { liveAgentId: string | null; lastAgentId: string | null } {
  const last = epic.chain.state === "unknown" ? undefined : epic.chain.value.nodes.at(-1);
  return { liveAgentId: last?.alive ? last.agentId : null, lastAgentId: last?.agentId ?? null };
}

const movedOn = (epic: string | null) => `다른 에픽에서 이어짐 — ${epic ? `${epic} 카드에서 제어` : "후속 세션 탭에서 제어"}`;

/** Which controls open (R14–R17, R21, D28). `busy` = a change to this agent is in flight. */
export function chainControls(epic: EpicOutput, busy: boolean): ChainControls {
  const closed = { liveAgentId: null, liveLabel: null, lastAgentId: null, message: false, stopNow: false, pauseAfterTask: false, cancelPause: false, resume: false };
  if (epic.chain.state === "unknown") return { ...closed, hint: "Paseo 확인 안 됨 — 제어를 닫음" };
  const done = epic.state.state !== "unknown" && epic.state.value === "완료";
  const finished = "에픽 완료 — 제어할 세션 없음";
  const last = epic.chain.value.nodes.at(-1) ?? null;
  if (!last) return { ...closed, resume: !busy && !done, hint: done ? finished : "체인에 세션 없음 — 재개로 새 세션을 띄웁니다" };
  const live = controlTarget(epic).liveAgentId;
  const marker = epic.pause.state === "unknown" ? undefined : epic.pause.value;
  const open = live !== null && !busy;
  return {
    liveAgentId: live,
    liveLabel: live ? last.name || live : null,
    lastAgentId: last.agentId,
    message: open,
    stopNow: open,
    pauseAfterTask: open && marker === null,
    cancelPause: !busy && marker?.reason === "after-task" && !marker.honored,
    // R145: a last session with a successor anywhere is refused by R14's has-successor; the screen does not offer it.
    resume: !busy && !done && last.successorId === null && (!last.alive || marker?.honored === true),
    hint: busy ? "이 세션에 보낸 변경을 처리하는 중" : live ? null : done ? finished : last.reason === "다른 에픽으로 교대" ? movedOn(last.successorEpic) : "실행 중인 세션 없음 — 재개로 새 세션을 띄웁니다",
  };
}

/** The pause marker as a status line, or null when there is none. */
export function pauseView(epic: EpicOutput): string | null {
  if (epic.pause.state === "unknown") return `멈춤 표지 ${unknownLabel(epic.pause.reason)}`;
  const m = epic.pause.value;
  if (!m) return null;
  if (m.reason === "stop") return m.honored ? "즉시 중지 반영됨 — 세션이 진행 로그를 남김" : "즉시 중지 요청됨 — 세션이 진행 로그를 남기기 전";
  return m.honored ? "현재 태스크 뒤 멈춤 — 세션이 바통을 넘김" : "멈춤 예약됨 — 세션이 태스크 경계에서 읽습니다";
}

export type ControlAction =
  | "resume" | "message" | "stop-now" | "pause-after-task" | "cancel-pause"
  | "approve" | "reject" | "answer" | "recheck" | "close-record" | "parallel" | "issue-create";

const REJECTED: Record<RejectReason, string> = {
  "invalid-input": "입력이 형식에 맞지 않음",
  settings: "설정 필요",
  busy: "같은 대상에 진행 중인 변경이 있음 — 끝난 뒤 다시 시도",
  "already-sent": "이 기록에는 이미 보냈음",
  "record-missing": "기록이 없음 — 다시 읽기",
  "fingerprint-changed": "기록이 바뀌었음 — 다시 읽은 뒤 확인",
  "owner-ended": "주인 세션 종료",
  "owner-alive": "주인 세션이 살아 있어 기록을 닫을 수 없음",
  "owner-unknown": "주인 세션 확인 안 됨",
  "not-ended": "마지막 세션이 아직 살아 있음",
  "before-log": "세션이 진행 로그를 남기기 전",
  "has-successor": "이미 후속 세션이 있음",
  "next-changed": "이슈의 「다음」이 바뀌었음 — 다시 읽기",
  "provider-invalid": "제공자·모델 값이 목록에 없음",
  "model-invalid": "모델이 그 제공자의 목록에 없음 — 목록에서 다시 고르기",
  "marker-exists": "이미 멈춤 표지가 있음",
  "not-cancellable": "취소할 수 있는 예약이 아님",
  // #46 R47 (T0 lands the reasons with their contract; T4/T5 may reword).
  "not-candidate": "병렬 후보가 아님 — 다시 읽기",
  "task-changed": "태스크 줄이 바뀌었음 — 다시 읽기",
  "lane-busy": "그 태스크의 병렬 세션이 살아 있음",
  // R55: a session-less resume refused by the root hold.
  "has-session": "이 이슈의 세션이 있거나 방금 띄움 — 잠시 뒤 다시 읽기",
};

const STEP: Record<StepOutcome["step"], string> = {
  marker: "멈춤 표지 쓰기", stop: "paseo stop", send: "메시지 전송", run: "새 세션 띄우기", detach: "탭 분리", successors: "후속 세션 확인",
  workspace: "워크스페이스 이름",
};

export const PAUSE_RECORDED = "예약 기록됨 — 세션이 태스크 경계에서 읽습니다";

/** The stop confirmation opened for `locked`; it stays open only while that session is still the stoppable one (R16). */
export function stopTargetOpen(locked: string | null, controls: ChainControls): boolean {
  return locked !== null && controls.stopNow && controls.liveAgentId === locked;
}

/** Reads taken after a send; they turn 「접수됨」 into 「반영됨」 once they show the effect (R20a, C43). */
export type Later = { approvals?: ApprovalsOutput; epic?: EpicOutput };

/**
 * A control's result as shown (R16 per-step with server warnings — C25 owns the marker warning, R17, R20a 「접수됨」,
 * R21 unclear → re-read, keep input). With `later`, the delivery line is recomputed from those reads.
 */
export function controlResultView(action: ControlAction, result: ControlResult, later?: Later): {
  tone: "ok" | "warn" | "error";
  lines: string[];
  keepInput: boolean;
} {
  if (result.status === "rejected") return { tone: "error", lines: [`거절됨 — ${REJECTED[result.reason]}`], keepInput: true };
  const steps = result.steps.map((s) => `${s.ok ? "성공" : "실패"} · ${STEP[s.step]}`);
  const stepFailed = result.steps.some((s) => !s.ok);
  const warnings = result.warnings;
  if (result.status === "failed") {
    return { tone: "error", lines: [...steps, ...warnings, result.detail, "결과가 불명확함 — 다시 읽은 뒤 확인"], keepInput: true };
  }
  const received = result.sent ? delivery(result.sent, later) : result.delivery;
  const lines = [action === "pause-after-task" ? PAUSE_RECORDED : (received ?? "처리됨")];
  if (result.notice) lines.push(result.notice);
  if (result.newAgentId) lines.push(`새 세션 ${result.newAgentId}`);
  return { tone: warnings.length || stepFailed ? "warn" : "ok", lines: [...lines, ...steps, ...warnings], keepInput: false };
}

/** What a control button produced: a server result, or a request that threw. */
export type ControlOutcome = { action: ControlAction; result: ControlResult } | { error: unknown };

export function outcomeView(outcome: ControlOutcome, later?: Later): { tone: "ok" | "warn" | "error"; lines: string[]; keepInput: boolean } {
  return "error" in outcome
    ? { tone: "error", lines: [requestErrorText(outcome.error)], keepInput: true }
    : controlResultView(outcome.action, outcome.result, later);
}

/** An outcome kept with the version (fingerprint) of the record it was sent for. */
export interface RecordOutcome { fingerprint: string; outcome: ControlOutcome }

/** What a record card shows: only an outcome sent for the version on screen — after an `update` the card starts fresh (R19). */
export function cardOutcome(stored: RecordOutcome | undefined, fingerprint: string): ControlOutcome | null {
  return stored !== undefined && stored.fingerprint === fingerprint ? stored.outcome : null;
}

/** Keys (`agentId/recordId`) of outcomes whose record left a readable inbox: their card is gone, so the result shows apart. */
export function goneRecordKeys(keys: string[], approvals: ApprovalsOutput | undefined): string[] {
  const inbox = approvals?.inbox;
  if (!inbox || inbox.state === "unknown") return [];
  const present = new Set([...inbox.value.confirm, ...inbox.value.question].map((r) => `${r.agentId}/${r.recordId}`));
  return keys.filter((k) => !present.has(k));
}

/** A request that threw (transport, missing handler, contract mismatch): unclear, so re-read and keep input (R21). */
export function requestErrorText(error: unknown): string {
  const detail = error instanceof Error ? error.message.slice(0, 200) : "";
  return `요청 결과 확인 안 됨 — 다시 읽은 뒤 확인${detail ? ` (${detail})` : ""}`;
}

const WORST: Record<Sourced<unknown>["state"], number> = { fresh: 0, stale: 1, unknown: 2 };
const sourceLabel = (source: string) => SOURCE_LABEL[source] ?? source;

/** The one freshness a card or header shows (B1, D52): the worst value, the older read among equals. */
export function freshnessOf(values: Sourced<unknown>[], now: number): { state: "fresh" | "stale" | "unknown"; text: string | null; a11y: string } {
  const worst = values.map((v) => stateAt(v, now)).reduce<Sourced<unknown> | null>((w, v) => {
    if (!w || WORST[v.state] > WORST[w.state]) return v;
    return WORST[v.state] === WORST[w.state] && Date.parse(v.checkedAt) < Date.parse(w.checkedAt) ? v : w;
  }, null);
  const a11y = values.map((v) => `${sourceLabel(v.source)} ${v.state === "unknown" ? `확인 안 됨 (${ago(v.checkedAt, now)} 읽음)` : ago(v.checkedAt, now)}`).join(", ");
  if (!worst || worst.state === "fresh") return { state: "fresh", text: null, a11y };
  const at = worst.state === "unknown" ? "확인 안 됨" : ago(worst.checkedAt, now);
  return { state: worst.state, text: `${sourceLabel(worst.source)} ${at}`, a11y };
}

/** One tone per task segment (R32·R33): done, the current one (run, or warn when waiting for a reply), the rest idle. */
export function progressView(done: number, total: number, state: ChainState | null, running = true): Tone[] {
  const current: Tone | null = running && (state === "진행 중" || state === "멈춤 예약됨") ? "run" : state === "응답 대기" ? "warn" : null;
  return Array.from({ length: total }, (_, i): Tone => (i < done ? "done" : i === done && current ? current : "idle"));
}

/** The oldest pending record that points at this epic, as the card's blocked notice (D55); null when the inbox is unread. */
export function pendingFor(
  approvals: ApprovalsOutput | undefined,
  repo: string,
  issue: number,
  now: number,
): { kind: "confirm" | "question"; what: string; waited: string; task: string | null } | null {
  const inbox = approvals?.inbox;
  if (!inbox || inbox.state === "unknown") return null;
  const mine = [...inbox.value.confirm, ...inbox.value.question].filter((r) => r.epic?.repo === repo && r.epic.issue === issue);
  const oldest = mine.reduce<(typeof mine)[number] | null>((o, r) => (!o || Date.parse(r.createdAt) < Date.parse(o.createdAt) ? r : o), null);
  if (!oldest) return null;
  const minutes = Math.floor(Math.max(0, now - Date.parse(oldest.createdAt)) / 60_000);
  return { kind: oldest.kind, what: oldest.what, waited: Number.isNaN(minutes) ? "시각 확인 안 됨" : `${minutes}분째`, task: oldest.task };
}

type Card = OverviewOutput["cards"][number];

const GROUPS = [["need", "내 응답 필요"], ["active", "진행 · 멈춤"], ["done", "최근 완료"]] as const;

/** The home's three sections (R32): 응답 대기 → need, 완료 → done, everything else (unread included) → active; empty ones dropped. */
export function overviewGroups(cards: Card[]): { id: "need" | "active" | "done"; title: string; cards: Card[] }[] {
  const groupOf = (c: Card) => (c.state.state === "unknown" ? "active" : c.state.value === "응답 대기" ? "need" : c.state.value === "완료" ? "done" : "active");
  return GROUPS.map(([id, title]) => ({ id, title, cards: cards.filter((c) => groupOf(c) === id) })).filter((g) => g.cards.length > 0);
}

// 2026-11-30 묶음·보관 revision (R82~R88, D114~D121): grouping, expansion, search and the archive on the overview.

/** The overview's own memory (D116): never saved; all but the folds (`open`) outlive the screen beside the last view (MP-R22). */
export interface OverviewUi {
  mode: "project" | "status";
  /** The last press of each section head, by `<mode>:<section key>` (R84 ①). */
  open: Record<string, boolean>;
  query: string;
  /** The 「보관함」 toggle: show the archived cards instead of the rest (R88). */
  archived: boolean;
}

export const OVERVIEW_UI: OverviewUi = { mode: "project", open: {}, query: "", archived: false };

type Repos = OverviewOutput["repos"];
type Group = { key: string; title: string; cards: Card[] };

const listed = (repos: Repos) => (repos.state === "unknown" ? [] : repos.value);

/** A card repository's section name (R82): its `repos` entry's directory, else the entry's repository, else itself. */
function projectName(repos: Repos): (repo: string) => string {
  const names = new Map(listed(repos).map((r) => [repoKey(r.repo), r.project ?? r.repo]));
  return (repo) => names.get(repoKey(repo)) ?? repo;
}

/** One section per repository (R82): the `repos` order, then repositories outside it by name; card order kept. */
export function projectGroups(cards: Card[], repos: Repos): Group[] {
  const name = projectName(repos);
  const groups = new Map<string, Group>();
  for (const card of cards) {
    const key = repoKey(card.repo);
    if (!groups.has(key)) groups.set(key, { key, title: name(card.repo), cards: [] });
    groups.get(key)!.cards.push(card);
  }
  const order = [...new Set(listed(repos).map((r) => repoKey(r.repo)))];
  const outside = [...groups.keys()].filter((k) => !order.includes(k)).sort();
  return [...order, ...outside].flatMap((k) => groups.get(k) ?? []);
}

const words = (query: string) => query.trim().toLowerCase().split(/\s+/).filter(Boolean);

/** R85·D121: cards holding every query word, any case, in the title, repository, `#n`, project name or 「다음」. */
export function matchCards(cards: Card[], query: string, project: (repo: string) => string): Card[] {
  const wanted = words(query);
  if (wanted.length === 0) return cards;
  return cards.filter((c) => {
    const text = [c.title, c.repo, `#${c.number}`, project(c.repo), c.latestNext ?? ""].join("\n").toLowerCase();
    return wanted.every((w) => text.includes(w));
  });
}

/** An archive item's or a card's key: repository without case after `github.com/`, and the number (R86). */
export function archiveKeys(items: { repo: string; number: number }[]): Set<string> {
  return new Set(items.map((i) => `${repoKey(i.repo)}#${i.number}`));
}

/**
 * The overview's sections as drawn (R82~R85, R88): archived cards are hidden — or alone with the toggle on — unless
 * the archive is unread (`archived` null, D119); a query shows matching cards and opens every section with one;
 * otherwise a section is open by its last press, else open (R84 ②).
 */
export function overviewSections(cards: Card[], repos: Repos, ui: OverviewUi, archived: Set<string> | null) {
  const isArchived = (c: Card) => archived?.has(`${repoKey(c.repo)}#${c.number}`) ?? false;
  const shown = archived === null ? cards : cards.filter((c) => isArchived(c) === ui.archived);
  const groups = ui.mode === "project"
    ? projectGroups(shown, repos)
    : overviewGroups(shown).map((g) => ({ key: g.id, title: g.title, cards: g.cards }));
  const searching = words(ui.query).length > 0;
  const project = projectName(repos);
  const sections = groups
    .map((g) => ({ ...g, cards: matchCards(g.cards, ui.query, project) }))
    .filter((g) => g.cards.length > 0)
    .map((g) => ({ ...g, expanded: searching || (ui.open[`${ui.mode}:${g.key}`] ?? true) }));
  return { sections, searching, archivedCount: cards.filter(isArchived).length };
}

/** A head press (R84 ①): the section's new state under this grouping. A project key is the lower-cased repository. */
export function toggleSection(ui: OverviewUi, key: string, expanded: boolean): OverviewUi {
  return { ...ui, open: { ...ui.open, [`${ui.mode}:${ui.mode === "project" ? repoKey(key) : key}`]: !expanded } };
}

export interface ArchiveView {
  /** Hidden cards' keys; null when the list is not read, so nothing is hidden and the buttons stay closed (D119). */
  keys: Set<string> | null;
  warn: string | null;
}

/** The archive list query as the overview uses it (R88): a failed request — a failed re-read too — hides nothing. */
export function archiveView(query: { data: ArchiveListOutput | undefined; isError: boolean }): ArchiveView {
  const { data } = query;
  if (query.isError) return { keys: null, warn: "보관 목록 확인 안 됨" };
  if (!data) return { keys: null, warn: null };
  if (data.state === "unknown") {
    return { keys: null, warn: data.reason === "설정 필요" ? "보관 목록 확인 안 됨 — 설정 필요" : "보관 목록 확인 안 됨 — 형식 밖 (_workspace/relay/archive.json)" };
  }
  return { keys: archiveKeys(data.value), warn: null };
}

/**
 * The archive-set mutation as the board draws it (R88): `busy` closes every archive button until the answer; `failure`
 * is the 「보관 실패 — <사유>」 line for a refusal or a failed request.
 */
export function archiveState(mutation: { isPending: boolean; data: ArchiveSetOutput | undefined; error: unknown }): { busy: boolean; failure: string | null } {
  const failure = mutation.error
    ? `보관 실패 — ${requestErrorText(mutation.error)}`
    : mutation.data && !mutation.data.ok ? `보관 실패 — ${mutation.data.reason}` : null;
  return { busy: mutation.isPending, failure };
}

// #45 T5 — epic detail and session chain (R31·R33·R34, D14·D53·D54·D60).

const chainState = (epic: EpicOutput): ChainState | null => (epic.state.state === "unknown" ? null : epic.state.value);

/** R126: 「진행 중」 only because of a parallel lane — the main chain's last session is ended or absent. */
export function laneOnly(epic: EpicOutput): boolean {
  return chainState(epic) === "진행 중" && epic.chain.state !== "unknown" && !epic.chain.value.nodes.at(-1)?.alive;
}

/** The tasks of the parallel lanes that have a live session (R44). */
const liveLaneTasks = (epic: EpicOutput): string[] =>
  epic.lanes.state === "unknown" ? [] : epic.lanes.value.filter((l) => l.nodes.some((n) => n.alive)).map((l) => l.task);

/** The resume point's label and outline by chain state (F-D5); idle outlines take the plain `border` token. */
export function heroView(epic: EpicOutput): { label: string; tone: Tone } {
  const state = chainState(epic);
  if (state === null) return { label: "확인 안 됨", tone: "idle" };
  if (laneOnly(epic)) {
    return { label: "병렬 레인 진행 중", tone: "run" };
  }
  if (state === "진행 중" || state === "멈춤 예약됨") {
    const n = epic.chain.state === "unknown" ? null : epic.chain.value.nodes.length;
    return { label: n ? `지금 S${n} 처리 중` : "지금 처리 중", tone: "run" };
  }
  if (state === "응답 대기") return { label: "승인 후 이어짐", tone: "warn" };
  return { label: state === "완료" ? "체인 종료 · 완료" : "다음 세션 첫 행동", tone: "idle" };
}

/**
 * Task rows in order (D53): while the chain runs the first open task is current; while it waits the task named by the
 * pending record (else the first open one) is blocked, with 「확인 대기 · N분째」 only when the record names it.
 */
export function taskStatus(epic: EpicOutput, approvals: ApprovalsOutput | undefined, now: number): { status: "done" | "current" | "blocked" | "wait"; note: string | null }[] {
  if (epic.epic.state === "unknown") return [];
  const tasks = epic.epic.value.tasks;
  const state = chainState(epic);
  const open = tasks.findIndex((t) => !t.done);
  const pending = state === "응답 대기" ? pendingFor(approvals, epic.repo, epic.number, now) : null;
  const named = pending?.task ? tasks.findIndex((t) => !t.done && t.id === pending.task) : -1;
  const blocked = state === "응답 대기" ? (named >= 0 ? named : open) : -1;
  const lane = laneOnly(epic) ? liveLaneTasks(epic) : null;
  const current = state === "진행 중" || state === "멈춤 예약됨" ? open : -1;
  return tasks.map((t, i) => {
    if (t.done) return { status: "done", note: null };
    if (i === blocked) return { status: "blocked", note: i === named && pending ? `확인 대기 · ${pending.waited}` : null };
    return { status: (lane ? t.id !== null && lane.includes(t.id) : i === current) ? "current" : "wait", note: null };
  });
}

type EpicTask = Extract<EpicOutput["epic"], { state: "fresh" | "stale" }>["value"]["tasks"][number];
type EpicLog = Extract<EpicOutput["epic"], { state: "fresh" | "stale" }>["value"]["logs"][number];
type Verdict = Extract<EpicOutput["parallel"], { state: "fresh" | "stale" }>["value"][number];

/** A task row's title (R91): the text before the first 「 — 」 without trailing 「(선행…)」 and commit-hash groups; the whole title when that is empty. */
export function taskHead(title: string): string {
  const cut = title.indexOf(" — ");
  const head = (cut < 0 ? title : title.slice(0, cut)).replace(/(\s*\((선행[^)]*|[0-9a-f]{7,40})\))+\s*$/, "").trim();
  return head === "" ? title : head;
}

/**
 * The task rows to draw (R92·R93): done tasks dropped while `remainingOnly`, parallel candidates first, each in its
 * original order; every row carries its own status, note and verdict (none for a done task or unread verdicts).
 */
export function taskRows(epic: EpicOutput, approvals: ApprovalsOutput | undefined, now: number, remainingOnly: boolean): {
  task: EpicTask; status: "done" | "current" | "blocked" | "wait"; note: string | null; verdict: Verdict | undefined;
}[] {
  if (epic.epic.state === "unknown") return [];
  const statuses = taskStatus(epic, approvals, now);
  const verdicts = shown(epic.parallel, now);
  const rows = epic.epic.value.tasks.map((task, i) => ({
    task, ...statuses[i], verdict: task.done || !verdicts.known ? undefined : verdicts.value.find((v) => v.id === task.id),
  }));
  const open = remainingOnly ? rows.filter((r) => r.status !== "done") : rows;
  return [...open.filter((r) => r.verdict?.candidate), ...open.filter((r) => !r.verdict?.candidate)];
}

/** The open-item set with `key` added, or removed when present (R94); the argument is left alone. */
export function toggleOpen(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

const FOLD_TEXT: Record<"task" | "untrusted" | "format" | "session" | "lane", (count: number) => string> = {
  task: (n) => `형식 밖 줄 ${n}개`,
  untrusted: (n) => `신뢰 안 됨 ${n}건`,
  format: (n) => `형식 밖 기록 ${n}건`,
  session: (n) => `이전 세션 ${n}개`,
  lane: (n) => `끝난 레인 ${n}개`,
};

/** A fold button's visible text (R99·R138·R139) for a group of `count` items, or null when the group is empty and draws nothing. */
export function foldLabel(group: keyof typeof FOLD_TEXT, count: number): string | null {
  return count === 0 ? null : FOLD_TEXT[group](count);
}

/** Splits a list into drawn and folded original indices (R138–R140, D173): live items are drawn, every ended one folds. */
export function foldEnded<T>(items: readonly T[], alive: (t: T) => boolean): { shown: number[]; hidden: number[] } {
  const all = items.map((t, i) => ({ i, live: alive(t) }));
  return { shown: all.filter((x) => x.live).map((x) => x.i), hidden: all.filter((x) => !x.live).map((x) => x.i) };
}

/** A collapsed progress-log item's summary (R94): 「완료」, else 「다음」, else the extra text; null when all are empty. */
export function logSummary(log: EpicLog): string | null {
  return [log.done, log.next, log.extra].find((t): t is string => t !== null && t.trim() !== "") ?? null;
}

const PLANNED: Record<ChainState, string | null> = {
  "진행 중": "100k 도달 시 생성",
  "멈춤 예약됨": "띄우지 않음",
  "응답 대기": "승인 후 생성",
  "종료 · 현재 태스크 뒤 멈춤": "재개 대기",
  "종료 · 사용자 중지": "재개 대기",
  "종료 · 원인 확인 안 됨": "재개 대기",
  "다른 에픽에서 이어짐": null,
  "세션 없음": null,
  "완료": null,
};

/** The dashed display-only node after the chain (D54, F-N5); none when the chain cannot continue, is unread, or only a lane runs (R126). */
export function plannedNode(state: ChainState | null, onlyLane = false): { label: string } | null {
  const label = state === null || onlyLane ? null : PLANNED[state];
  return label ? { label } : null;
}

const two = (n: number) => String(n).padStart(2, "0");
const clock = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`;
const stamp = (d: Date) => `${two(d.getMonth() + 1)}/${two(d.getDate())} ${clock(d)}`;

/** 「MM/DD HH:mm – HH:mm」 in the device time zone (D60): the end drops its date on the same day, 「진행 중」 while open. */
export function timeRange(start: string, end: string | null): string {
  const s = new Date(start);
  const e = end === null ? null : new Date(end);
  if (Number.isNaN(s.getTime()) || (e && Number.isNaN(e.getTime()))) return "시각 확인 안 됨";
  if (!e) return `${stamp(s)} – 진행 중`;
  return `${stamp(s)} – ${e.toDateString() === s.toDateString() ? clock(e) : stamp(e)}`;
}

/** The four done-epic figures (F-D7): tasks d/t, merged PRs, sessions, and the chain's span from first start to last end. */
export function doneStats(epic: EpicOutput): { tasks: string; merged: number; sessions: number; span: string | null } {
  const nodes = epic.chain.state === "unknown" ? [] : epic.chain.value.nodes;
  const first = nodes[0];
  const last = nodes.at(-1);
  return {
    tasks: epic.epic.state === "unknown" ? unknownLabel(epic.epic.reason) : `${epic.epic.value.done}/${epic.epic.value.total}`,
    merged: epic.prs.state === "unknown" ? 0 : epic.prs.value.links.filter((l) => l.state === "MERGED").length,
    sessions: nodes.length,
    span: first && last ? timeRange(first.createdAt, last.endedAt) : null,
  };
}

/** A progress-log 「막힘」 that names a real block (F-D8): anything but empty or one starting 「없음」. */
export function isBlocked(blocked: string | null): blocked is string {
  return blocked !== null && blocked.trim() !== "" && !blocked.trim().startsWith("없음");
}

/** What a non-candidate open task shows (R48): its verdict reason's icon and short phrase; null for a candidate. */
export function parallelView(verdict: { id: string; candidate: boolean; reason: ParallelReason | null }): IconEntry | null {
  return verdict.candidate || verdict.reason === null ? null : PARALLEL_ICON[verdict.reason];
}

/** Why the parallel preview is closed (R47), or null when it is open. */
export function parallelBlockedText(preview: ParallelPreviewOutput): string | null {
  if (preview.open) return null;
  const b = preview.blocked;
  if (b === "settings") return "설정 필요 — 저장소·신뢰 작성자 확인";
  if (b === "github-unknown") return "GitHub 확인 안 됨 — 다시 읽은 뒤 여세요";
  if (b === "paseo-unknown") return "Paseo 확인 안 됨 — 다시 읽은 뒤 여세요";
  if (b === null || b === "not-candidate") return "병렬 후보가 아님 — 완료됐거나 목록에 없음";
  return `병렬 후보가 아님 — ${PARALLEL_ICON[b].label}`;
}

/** Why the prompt text is out of date: it was built from a task line the latest preview no longer has (R47). */
export function parallelDrift(preview: ParallelPreviewOutput, basedOnTask: string | null): string | null {
  return preview.expectedTask === null || basedOnTask === preview.expectedTask ? null : "태스크 줄이 바뀌었음 — 「기본 프롬프트로」로 다시 채운 뒤 여세요";
}

/**
 * The parallel run for what the user chose, without repo and issue (the panel's `onRun`), or null while it cannot
 * be sent. `basedOnTask` is the task line of the preview the prompt text came from; it is sent as `expectedTask` and
 * must still match the latest preview, so the server's task-changed check covers the text the user sends (R47, as
 * resume's `basedOnNext`). Mode and thinking are the defaults' and travel only while the provider stays the default's.
 */
export function parallelRequest(
  preview: ParallelPreviewOutput, form: { provider: string | null; model: string; prompt: string; basedOnTask: string | null },
): Omit<ParallelInput, "repo" | "issue"> | null {
  if (!preview.open || preview.expectedTask === null || form.basedOnTask === null || form.provider === null || !sendableText(form.prompt)) return null;
  if (parallelDrift(preview, form.basedOnTask) !== null) return null;
  if (!preview.providers.some((p) => p.provider === form.provider)) return null;
  const same = preview.defaults?.provider === form.provider;
  const model = form.model.trim();
  const parsed = parallelInput.omit({ repo: true, issue: true }).safeParse({
    task: preview.task, expectedTask: form.basedOnTask, prompt: form.prompt, provider: form.provider, model: model === "" ? null : model,
    mode: same ? (preview.defaults?.mode ?? null) : null, thinking: same ? (preview.defaults?.thinking ?? null) : null,
  });
  return parsed.success ? parsed.data : null;
}
