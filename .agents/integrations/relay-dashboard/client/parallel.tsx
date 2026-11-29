import type { ControlResult, ParallelPreviewOutput } from "../shared/control-contracts";
import { NotImplementedError } from "../shared/not-implemented";
import type { Colors } from "./ui";

/** #46 T0 stub (spec R47·R48, C84): the parallel-session panel without RPC wiring; T5 builds it. */
export function ParallelPanel(props: {
  colors: Colors;
  preview: ParallelPreviewOutput;
  result: ControlResult | null;
  busy: boolean;
  onRun(input: { task: string; expectedTask: string; prompt: string; provider: string; model: string | null; mode: string | null; thinking: string | null }): void;
  onClose(): void;
  onOpenTab(agentId: string): void;
}): never {
  throw new NotImplementedError("C84");
}
