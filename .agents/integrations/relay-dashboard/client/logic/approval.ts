import type { ApprovalsOutput } from "../../shared/contracts";
import { impactAge } from "../../shared/impact";

// Approval inbox forms (spec R9, R19, D13). The server re-checks everything before sending (C26);
// these only decide which buttons open.

type Inbox = Extract<ApprovalsOutput["inbox"], { state: "fresh" | "stale" }>["value"];
export type ConfirmRecord = Inbox["confirm"][number];
export type QuestionRecord = Inbox["question"][number];

export const MAX_REJECT_REASON = 1000;
export const MAX_FREE_ANSWER = 2000;

export type Owner = "alive" | "ended" | "unknown";

export function ownerOf(record: ConfirmRecord | QuestionRecord): Owner {
  if (record.owner.state === "unknown") return "unknown";
  return record.owner.value.ended ? "ended" : "alive";
}

const OWNER_TEXT: Record<Owner, string | null> = {
  alive: null,
  ended: "주인 세션 종료 — 승인·답변을 닫음. 「기록 닫기」로 이 1건만 지울 수 있음",
  unknown: "주인 세션 확인 안 됨",
};

export function ownerText(record: ConfirmRecord | QuestionRecord): string | null {
  return OWNER_TEXT[ownerOf(record)];
}

/**
 * Which confirm-record buttons open: approve needs the check and the exact word, fresh impact, a live owner,
 * (shared/impact: neither past 10 min nor over 60 s ahead), and the record still being the one the user read (`seen` fingerprint — an `update` changes it, R19).
 * `busy` = a change to this record's agent is in flight: every button closes but stays shown (R21).
 */
export function confirmView(
  record: ConfirmRecord,
  form: { checked: boolean; typed: string; reason: string; seen: string; busy: boolean },
  now: number,
) {
  const ended = ownerOf(record) === "ended";
  const age = impactAge(record.impactCheckedAt, now);
  const expired = age !== "fresh";
  const changed = record.fingerprint !== form.seen;
  const open = !form.busy;
  const showRecheck = !ended && expired;
  return {
    expired,
    future: age === "future",
    approve: open && !ended && !expired && !changed && form.checked && form.typed === record.confirmWord,
    reject: open && !ended && form.reason.length <= MAX_REJECT_REASON,
    /** 「승인 절차 시작」 (R35): the way into the confirm stage, closed wherever approval could not open. */
    start: open && !ended && !expired && !changed,
    showRecheck,
    recheck: open && showRecheck,
    showCloseRecord: ended,
    closeRecord: open && ended,
  };
}

/** The answer to send (one listed option, or free text when allowed), or null while none is valid. */
export function answerChoice(
  record: QuestionRecord,
  form: { optionId: string | null; freeText: string },
): { optionId: string } | { freeText: string } | null {
  if (ownerOf(record) === "ended") return null;
  if (form.optionId !== null) return record.options.some((o) => o.id === form.optionId) ? { optionId: form.optionId } : null;
  const text = form.freeText.trim();
  return record.freeText && text.length > 0 && form.freeText.length <= MAX_FREE_ANSWER ? { freeText: form.freeText } : null;
}

/** Which question-record buttons open: an answer while one is valid for the record as read, 「기록 닫기」 once the owner ended. */
export function questionView(
  record: QuestionRecord,
  form: { optionId: string | null; freeText: string; seen: string; busy: boolean },
) {
  const changed = record.fingerprint !== form.seen;
  const ended = ownerOf(record) === "ended";
  return {
    answer: form.busy || changed ? null : answerChoice(record, form),
    showCloseRecord: ended,
    closeRecord: !form.busy && ended,
  };
}

export type ApprovalStage = "idle" | "confirm" | "reject";

const STAGE_MOVES: Record<ApprovalStage, Partial<Record<"start" | "reject" | "cancel", ApprovalStage>>> = {
  idle: { start: "confirm", reject: "reject" },
  confirm: { cancel: "idle" },
  reject: { cancel: "idle" },
};

/** The confirm-record stage machine (R35, spec 「요소 대조표 — 승인 대기함」): any other pair keeps the stage. */
export function nextStage(stage: ApprovalStage, event: "start" | "reject" | "cancel"): ApprovalStage {
  return STAGE_MOVES[stage][event] ?? stage;
}
