import type { ControlResult, ResumePreviewOutput } from "../shared/control-contracts";
import { NotImplementedError } from "../shared/not-implemented";
import type { ServiceDeps } from "./service";

// Control service (spec R14–R17, R19–R21). Every method parses its input with its contract first;
// a parse failure is { status: "rejected", reason: "invalid-input" } and runs nothing.

export interface Control {
  resumePreview(input: unknown): Promise<ResumePreviewOutput>;
  resume(input: unknown): Promise<ControlResult>;
  message(input: unknown): Promise<ControlResult>;
  stopNow(input: unknown): Promise<ControlResult>;
  pauseAfterTask(input: unknown): Promise<ControlResult>;
  cancelPause(input: unknown): Promise<ControlResult>;
  approve(input: unknown): Promise<ControlResult>;
  reject(input: unknown): Promise<ControlResult>;
  answer(input: unknown): Promise<ControlResult>;
  recheck(input: unknown): Promise<ControlResult>;
  closeRecord(input: unknown): Promise<ControlResult>;
}

export function createControl(deps: ServiceDeps): Control {
  throw new NotImplementedError("C24–C27, C38, C43");
}
