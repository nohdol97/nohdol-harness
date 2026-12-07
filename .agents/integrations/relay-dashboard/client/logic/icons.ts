import type { PluginTheme } from "@getpaseo/plugin";
import type { endReasons, ParallelReason } from "../../shared/contracts";
import type { RegisterBlocked } from "../../shared/control-contracts";
import type { ChainState } from "./view";

// Icon and tone tables (spec 「아이콘 집합」·「상태 색 토큰」, D50·D51): the one place Lucide names and tone colors are decided.

export type Tone = "run" | "warn" | "danger" | "done" | "idle" | "ok";
export interface IconEntry { icon: string; tone: Tone; label: string }

const TONE_TOKEN: Record<Tone, keyof PluginTheme["colors"]> = {
  run: "accent", warn: "statusWarning", danger: "statusDanger", done: "foreground", idle: "foregroundMuted", ok: "statusSuccess",
};

export function toneColor(colors: PluginTheme["colors"], tone: Tone): string {
  return colors[TONE_TOKEN[tone]];
}

const entry = (icon: string, tone: Tone, label: string): IconEntry => ({ icon, tone, label });

export const STATE_ICON: Record<ChainState | "unknown", IconEntry> = {
  "진행 중": entry("CircleDot", "run", "진행 중"),
  "멈춤 예약됨": entry("CirclePause", "run", "멈춤 예약됨"),
  "응답 대기": entry("TriangleAlert", "warn", "응답 대기"),
  "종료 · 현재 태스크 뒤 멈춤": entry("Square", "idle", "현재 태스크 뒤 멈춤"),
  "종료 · 사용자 중지": entry("Square", "idle", "사용자 중지"),
  "종료 · 원인 확인 안 됨": entry("Square", "idle", "원인 확인 안 됨"),
  "다른 에픽에서 이어짐": entry("Repeat", "idle", "다른 에픽에서 이어짐"),
  "세션 없음": entry("CircleDashed", "idle", "세션 없음"),
  "완료": entry("Check", "done", "완료"),
  unknown: entry("CircleHelp", "idle", "확인 안 됨"),
};

export const NODE_ICON: Record<"종료" | "진행 중" | "응답 대기" | "예정", IconEntry> = {
  "종료": entry("Square", "idle", "종료"),
  "진행 중": entry("CircleDot", "run", "진행 중"),
  "응답 대기": entry("TriangleAlert", "warn", "응답 대기"),
  "예정": entry("CircleDashed", "idle", "예정"),
};

export const REASON_ICON: Record<(typeof endReasons)[number], IconEntry> = {
  "완료": entry("Check", "done", "완료"),
  "후속 세션으로 교대": entry("Repeat", "idle", "교대"),
  "다른 에픽으로 교대": entry("Repeat", "idle", "다른 에픽 교대"),
  "현재 태스크 뒤 멈춤": entry("CirclePause", "idle", "태스크 뒤 멈춤"),
  "사용자 중지": entry("OctagonX", "danger", "사용자 중지"),
  "원인 확인 안 됨": entry("CircleHelp", "idle", "원인 확인 안 됨"),
};

export const TASK_ICON: Record<"done" | "current" | "blocked" | "wait", IconEntry> = {
  done: entry("SquareCheck", "done", "완료"),
  current: entry("SquareDot", "run", "진행 중"),
  blocked: entry("TriangleAlert", "warn", "막힘"),
  wait: entry("Square", "idle", "대기"),
};

export function PR_ICON(state: string): IconEntry {
  if (state === "MERGED") return entry("GitMerge", "done", "머지됨");
  if (state === "OPEN") return entry("GitPullRequest", "run", "열림");
  if (state === "CLOSED") return entry("GitPullRequestClosed", "idle", "닫힘");
  return entry("GitPullRequest", "idle", "PR");
}

export const RECORD_ICON: Record<"confirm" | "question" | "irreversible", IconEntry> = {
  confirm: entry("ShieldAlert", "warn", "확인"),
  question: entry("MessageCircleQuestion", "warn", "질문"),
  irreversible: entry("ShieldX", "danger", "복구 불가"),
};

export const ACTION_ICON = {
  refresh: entry("RefreshCw", "idle", "새로고침"),
  github: entry("ExternalLink", "idle", "GitHub"),
  agent: entry("MessageSquare", "idle", "탭 열기"),
  start: entry("Play", "idle", "시작"),
  pause: entry("CirclePause", "idle", "멈춤 예약"),
  stop: entry("OctagonX", "danger", "즉시 중지"),
  close: entry("X", "idle", "닫기"),
  send: entry("Send", "idle", "보내기"),
  overview: entry("LayoutGrid", "idle", "전체 현황"),
  epic: entry("FileText", "idle", "에픽 상세"),
  approvals: entry("Inbox", "idle", "승인 대기함"),
  arrow: entry("ArrowRight", "idle", "다음 세션"),
  route: entry("Route", "idle", "이어달리기 관제"),
  tasks: entry("SquareCheck", "idle", "태스크"),
  merged: entry("GitMerge", "idle", "머지 PR"),
  sessions: entry("Layers", "idle", "세션"),
  span: entry("Clock", "idle", "기간"),
  activity: entry("Clock", "idle", "마지막 활동"),
} satisfies Record<string, IconEntry>;

/** #46 (D77, 「아이콘 집합」 병렬 rows): the parallel button, candidate and lane counts, and the verdict reasons with their short phrases. */
export const PARALLEL_ICON = {
  parallel: entry("GitFork", "run", "병렬"),
  lane: entry("Layers", "run", "병렬 레인"),
  "deps-unparsed": entry("CircleHelp", "idle", "해석 불가"),
  "deps-pending": entry("Hourglass", "idle", "선행 대기"),
  "t0-hold": entry("FlaskConical", "idle", "T0 먼저"),
  "held-lane": entry("Lock", "idle", "진행 중"),
  "held-main": entry("Lock", "idle", "본 체인"),
  declared: entry("Flag", "idle", "선언됨"),
  "pr-open": entry("GitPullRequest", "idle", "PR 열림"),
} satisfies Record<ParallelReason | "parallel" | "lane", IconEntry>;

/** #47 (D93, R58 「아이콘과 짧은 문구」): the register button, the panel's buttons, the verdict reasons, the no-tasks warning and the label state. */
export const REGISTER_ICON = {
  open: entry("ListPlus", "idle", "이슈 등록"),
  preview: entry("Search", "idle", "미리 보기"),
  run: entry("Play", "run", "등록"),
  settings: entry("CircleHelp", "idle", "설정 필요"),
  "github-unknown": entry("CircleHelp", "idle", "확인 안 됨"),
  "not-found": entry("SearchX", "idle", "이슈 없음"),
  "not-issue": entry("GitPullRequest", "idle", "PR 번호"),
  closed: entry("CircleSlash", "idle", "닫힌 이슈"),
  untrusted: entry("UserX", "warn", "신뢰 밖 작성자"),
  "paseo-unknown": entry("CircleHelp", "idle", "확인 안 됨"),
  "has-session": entry("Layers", "idle", "세션 있음"),
  busy: entry("Lock", "idle", "진행 중"),
  "no-tasks": entry("TriangleAlert", "warn", "태스크 절 없음"),
  labeled: entry("Tag", "idle", "라벨 있음"),
  unlabeled: entry("Tag", "run", "라벨 추가"),
  "label-missing": entry("Tag", "run", "라벨 만듦"),
} satisfies Record<"open" | "preview" | "run" | RegisterBlocked | "no-tasks" | "labeled" | "unlabeled" | "label-missing", IconEntry>;

/** 2026-12-07 새 이슈 만들기 revision (R155, 「아이콘과 짧은 문구 — 새 이슈」): the header button, the run button and the reset button. */
export const CREATE_ICON = {
  open: entry("SquarePen", "idle", "새 이슈"),
  run: entry("Play", "run", "만들기"),
  again: entry("RotateCcw", "idle", "새로 쓰기"),
} satisfies Record<"open" | "run" | "again", IconEntry>;

/** 2026-11-30 묶음·보관 revision (R82~R90, 「아이콘 집합」 note): grouping, section heads, search and the archive. */
export const OVERVIEW_ICON = {
  project: entry("Folder", "idle", "프로젝트"),
  status: entry("LayoutList", "idle", "상태"),
  collapsed: entry("ChevronRight", "idle", "펼치기"),
  expanded: entry("ChevronDown", "idle", "접기"),
  search: entry("Search", "idle", "검색"),
  clear: entry("X", "idle", "검색어 지우기"),
  noMatch: entry("SearchX", "idle", "검색 결과 없음"),
  archive: entry("Archive", "idle", "보관"),
  unarchive: entry("ArchiveRestore", "idle", "보관 해제"),
  box: entry("Archive", "idle", "보관함"),
  autoParallel: entry("Repeat", "idle", "자동 병렬"),
} satisfies Record<string, IconEntry>;

const ENTRIES = [
  ...Object.values(STATE_ICON), ...Object.values(NODE_ICON), ...Object.values(REASON_ICON), ...Object.values(TASK_ICON),
  PR_ICON("MERGED"), PR_ICON("OPEN"), PR_ICON("CLOSED"), ...Object.values(RECORD_ICON), ...Object.values(ACTION_ICON),
  ...Object.values(PARALLEL_ICON), ...Object.values(REGISTER_ICON), ...Object.values(CREATE_ICON), ...Object.values(OVERVIEW_ICON),
];

/** Every Lucide name the tables use: the list C51 checks against the names confirmed in the Paseo bundle. */
export const ICON_NAMES: readonly string[] = [...new Set(ENTRIES.map((e) => e.icon))];
