// Message panel state (spec R15, C20): no default behavior; send stays closed until one is chosen.

export type MessageBehavior = "interrupt" | "steer";

export interface MessageDraft {
  behavior: MessageBehavior | null;
  text: string;
}

/** The two choices, in the order the panel offers them (R15). */
export const MESSAGE_BEHAVIORS: readonly { behavior: MessageBehavior; label: string; detail: string }[] = [
  { behavior: "interrupt", label: "interrupt", detail: "현재 턴을 중단한 뒤 전달" },
  { behavior: "steer", label: "steer", detail: "현재 턴에 끼워 넣기" },
];

/** Upper bound for a message or a resume prompt, in UTF-8 bytes (R14, R15: 8 KiB). */
export const MAX_TEXT_BYTES = 8192;

export function utf8Length(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Text an argv may carry as a positional argument: non-empty, at most 8 KiB, never `-`-led (R14, R15). */
export function sendableText(text: string): boolean {
  return text.trim().length > 0 && !text.startsWith("-") && utf8Length(text) <= MAX_TEXT_BYTES;
}

export function newMessageDraft(): MessageDraft {
  return { behavior: null, text: "" };
}

export function canSendMessage(draft: MessageDraft): boolean {
  return draft.behavior !== null && sendableText(draft.text);
}
