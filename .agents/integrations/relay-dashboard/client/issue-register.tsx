import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { ControlResult, RegisterInput, RegisterPreviewOutput } from "../shared/control-contracts";
import { NotImplementedError } from "../shared/not-implemented";
import type { Colors } from "./ui";

// 이슈 등록 판 (spec R50~R58). T0 stub: #47 T3 draws it.

/** The panel without RPC wiring; `initial` lets a test draw a later stage directly. */
export function RegisterPanel(_props: {
  colors: Colors;
  repos: { choices: string[]; fixed: string | null };
  preview: RegisterPreviewOutput | null;
  result: ControlResult | null;
  busy: boolean;
  navigation: PluginScreenProps["navigation"];
  initial?: { repo?: string; issue?: string; provider?: string };
  onPreview(target: { repo: string; issue: number }): void;
  onRegister(input: RegisterInput): void;
  onOpenTab(agentId: string): void;
  onClose(): void;
}): never {
  throw new NotImplementedError("C101");
}
