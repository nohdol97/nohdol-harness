import { NotImplementedError } from "../../shared/not-implemented";

// Message panel state (spec R15, C20): no default behavior; send stays closed until one is chosen.

export type MessageBehavior = "interrupt" | "steer";

export interface MessageDraft {
  behavior: MessageBehavior | null;
  text: string;
}

export function newMessageDraft(): MessageDraft {
  throw new NotImplementedError("C20");
}

export function canSendMessage(draft: MessageDraft): boolean {
  throw new NotImplementedError("C20");
}
