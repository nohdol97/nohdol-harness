import type { PluginTheme } from "@getpaseo/plugin";
import { NotImplementedError } from "../../shared/not-implemented";
import type { endReasons } from "../../shared/contracts";
import type { ChainState } from "./view";

// Icon and tone tables (spec 「아이콘 집합」·「상태 색 토큰」, D50·D51). #45 T0 stubs: T3 owns this file.

export type Tone = "run" | "warn" | "danger" | "done" | "idle" | "ok";
export interface IconEntry { icon: string; tone: Tone; label: string }

const unbuilt = (criterion: string): never => {
  throw new NotImplementedError(criterion);
};

export function toneColor(colors: PluginTheme["colors"], tone: Tone): string {
  throw new NotImplementedError("C47");
}

export const ICON_NAMES: readonly string[] = unbuilt("C51");
export const STATE_ICON: Record<ChainState | "unknown", IconEntry> = unbuilt("C47");
export const NODE_ICON: Record<"종료" | "진행 중" | "응답 대기" | "예정", IconEntry> = unbuilt("C58");
export const REASON_ICON: Record<(typeof endReasons)[number], IconEntry> = unbuilt("C58");
export const TASK_ICON: Record<"done" | "current" | "blocked" | "wait", IconEntry> = unbuilt("C59");
export const PR_ICON: (state: string) => IconEntry = unbuilt("C59");
export const RECORD_ICON: Record<"confirm" | "question" | "irreversible", IconEntry> = unbuilt("C61");
export const ACTION_ICON: Record<string, IconEntry> = unbuilt("C63");
