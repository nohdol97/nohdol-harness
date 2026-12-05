import type { z } from "zod";
import type { ApprovalsOutput, EpicOutput } from "./contracts";
import type { deliveryValue, sentValue } from "./control-contracts";

// Delivery state of a sent control (spec R20a): 0 from `send --no-wait` is only 「접수됨」.

export type Delivery = z.infer<typeof deliveryValue>;
export type Sent = z.infer<typeof sentValue>;

const NO_CHECK: Delivery = "접수됨 — 반영은 Paseo 탭에서 확인";

/** 「반영됨」 only from a later read that shows the effect; a read that failed leaves 「접수됨」. */
export function delivery(sent: Sent, later?: { approvals?: ApprovalsOutput; epic?: EpicOutput }): Delivery {
  if (sent.kind === "stop") {
    const epic = later?.epic;
    if (!epic || epic.chain.state === "unknown") return "접수됨";
    const nodes = epic.chain.value.nodes;
    const node = nodes.find((n) => n.agentId === sent.agentId);
    // R143 ends a handed-off node though Paseo still lists it idle; only Paseo's own end shows the stop took effect.
    if (node && !node.alive && (node.successorId === null || node.status === "closed")) return "반영됨";
    // The epic's marker is its last session's; it says nothing about another agent.
    const last = nodes.at(-1);
    const honored = epic.pause.state !== "unknown" && epic.pause.value?.honored === true;
    return last?.agentId === sent.agentId && honored ? "반영됨" : "접수됨";
  }
  if (!("recordId" in sent)) return NO_CHECK; // message, recheck: no read shows their effect
  const inbox = later?.approvals?.inbox;
  if (!inbox || inbox.state === "unknown") return "접수됨";
  const records = [...inbox.value.confirm, ...inbox.value.question];
  return records.some((r) => r.recordId === sent.recordId && r.agentId === sent.agentId) ? "접수됨" : "반영됨";
}
