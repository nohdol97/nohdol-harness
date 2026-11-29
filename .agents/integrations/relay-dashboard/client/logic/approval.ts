import type { ApprovalsOutput } from "../../shared/contracts";

// Approval inbox forms (spec R9, R19, D13). The server re-checks everything before sending (C26);
// these only decide which buttons open.

type Inbox = Extract<ApprovalsOutput["inbox"], { state: "fresh" | "stale" }>["value"];
export type ConfirmRecord = Inbox["confirm"][number];
export type QuestionRecord = Inbox["question"][number];

export const IMPACT_MAX_AGE_MS = 10 * 60_000;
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

export function impactExpired(record: ConfirmRecord, now: number): boolean {
  const at = Date.parse(record.impactCheckedAt);
  return Number.isNaN(at) || now - at > IMPACT_MAX_AGE_MS;
}

/**
 * Which confirm-record buttons open: approve needs the check and the exact word, fresh impact, a live owner,
 * and the record still being the one the user read (`seen` fingerprint — an `update` changes it, R19).
 * `busy` = a change to this record's agent is in flight: every button closes but stays shown (R21).
 */
export function confirmView(
  record: ConfirmRecord,
  form: { checked: boolean; typed: string; reason: string; seen: string; busy: boolean },
  now: number,
) {
  const ended = ownerOf(record) === "ended";
  const expired = impactExpired(record, now);
  const changed = record.fingerprint !== form.seen;
  const open = !form.busy;
  const showRecheck = !ended && expired;
  return {
    expired,
    approve: open && !ended && !expired && !changed && form.checked && form.typed === record.confirmWord,
    reject: open && !ended && form.reason.length <= MAX_REJECT_REASON,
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
