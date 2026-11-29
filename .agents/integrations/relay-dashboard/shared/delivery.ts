import type { z } from "zod";
import type { ApprovalsOutput, EpicOutput } from "./contracts";
import type { deliveryValue, sentValue } from "./control-contracts";
import { NotImplementedError } from "./not-implemented";

// Delivery state of a sent control (spec R20a): 0 from `send --no-wait` is only 「접수됨」.

export type Delivery = z.infer<typeof deliveryValue>;
export type Sent = z.infer<typeof sentValue>;

export function delivery(sent: Sent, later?: { approvals?: ApprovalsOutput; epic?: EpicOutput }): Delivery {
  throw new NotImplementedError("C43");
}
