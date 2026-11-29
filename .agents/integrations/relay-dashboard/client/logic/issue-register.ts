import type { PluginCommandCapabilities } from "@getpaseo/plugin/client";
import type { QueryClient } from "@tanstack/react-query";
import type { OverviewOutput } from "../../shared/contracts";
import type { ControlResult, RegisterInput, RegisterPreviewOutput } from "../../shared/control-contracts";
import { NotImplementedError } from "../../shared/not-implemented";

// The register panel's pure logic (spec R50, R52, R57). T0 stubs: #47 T3 writes them.

/** An issue number: trimmed text matching `^[1-9][0-9]*$` and at most Number.MAX_SAFE_INTEGER; otherwise null. */
export function parseIssueNumber(_text: string): number | null {
  throw new NotImplementedError("C101");
}

/** The repositories the panel offers: one fixed repository, or the choices in the overview's order. */
export function registerRepos(_overview: OverviewOutput | undefined): { choices: string[]; fixed: string | null } {
  throw new NotImplementedError("C101");
}

/** The request 「등록」 sends, or null while the preview, the target, the provider or the prompt does not allow it. */
export function registerRequest(
  _preview: RegisterPreviewOutput,
  _target: { repo: string; issue: number },
  _form: { provider: string | null; model: string; prompt: string },
): RegisterInput | null {
  throw new NotImplementedError("C102");
}

/** Whether the screen re-reads after this result, and the new session's id for 「탭 열기」. */
export function afterRegister(_result: ControlResult): { reread: boolean; agentId: string | null } {
  throw new NotImplementedError("C103");
}

/** `relay.register`, then the re-read (`rereadNow`) when `afterRegister` says so; the result is returned either way. */
export function submitRegister(_deps: { rpc: PluginCommandCapabilities["rpc"]; queryClient: QueryClient }, _input: RegisterInput): Promise<ControlResult> {
  throw new NotImplementedError("C103");
}
