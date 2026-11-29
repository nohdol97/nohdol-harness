import type { PluginCommandCapabilities } from "@getpaseo/plugin/client";
import type { QueryClient } from "@tanstack/react-query";
import { epicRpc, overviewRpc, type OverviewOutput } from "../../shared/contracts";
import { registerInput, registerRpc, type ControlResult, type RegisterInput, type RegisterPreviewOutput } from "../../shared/control-contracts";
import { sendableText } from "./message";
import { rereadNow } from "./queries";

// The register panel's pure logic (spec R50, R52, R57).

/** An issue number: trimmed text matching `^[1-9][0-9]*$` and at most Number.MAX_SAFE_INTEGER; otherwise null. */
export function parseIssueNumber(text: string): number | null {
  const t = text.trim();
  if (!/^[1-9][0-9]*$/.test(t)) return null;
  const n = Number(t);
  return n <= Number.MAX_SAFE_INTEGER ? n : null;
}

/** The repositories the panel offers, with their project directory names (R59·R60). */
export type RegisterRepos = { choices: { repo: string; project: string | null }[]; fixed: string | null };

/** The repositories the panel offers: one fixed repository, or the choices in the overview's order; none when unread or empty. */
export function registerRepos(overview: OverviewOutput | undefined): RegisterRepos {
  const choices = !overview || overview.repos.state === "unknown" ? [] : overview.repos.value.map(({ repo, project }) => ({ repo, project }));
  return { choices, fixed: choices.length === 1 ? choices[0].repo : null };
}

/** The request 「등록」 sends, or null while the preview, the target, the provider or the prompt does not allow it. An empty model is the provider's default. */
export function registerRequest(
  preview: RegisterPreviewOutput,
  target: { repo: string; issue: number },
  form: { provider: string | null; model: string; prompt: string },
): RegisterInput | null {
  if (!preview.open || preview.fingerprint === null || form.provider === null || !sendableText(form.prompt)) return null;
  // A preview answers only for the target it was asked about (D87): another repository or number needs a new preview.
  if (target.repo !== preview.repo || target.issue !== preview.issue) return null;
  if (!preview.providers.some((p) => p.provider === form.provider)) return null;
  const model = form.model.trim();
  const parsed = registerInput.safeParse({
    repo: target.repo, issue: target.issue, expectedFingerprint: preview.fingerprint, prompt: form.prompt, provider: form.provider,
    model: model === "" ? null : model,
  });
  return parsed.success ? parsed.data : null;
}

/** Whether the screen re-reads after this result (accepted, or a succeeded label or run step), and the new session's id for 「탭 열기」. */
export function afterRegister(result: ControlResult): { reread: boolean; agentId: string | null } {
  if (result.status === "rejected") return { reread: false, agentId: null };
  if (result.status === "accepted") return { reread: true, agentId: result.newAgentId };
  return { reread: result.steps.some((s) => (s.step === "label" || s.step === "run") && s.ok), agentId: null };
}

/** `relay.register`, then the re-read (`rereadNow`) when `afterRegister` says so; the result is returned either way. */
export async function submitRegister(deps: { rpc: PluginCommandCapabilities["rpc"]; queryClient: QueryClient }, input: RegisterInput): Promise<ControlResult> {
  const { rpc, queryClient } = deps;
  const result = await rpc(registerRpc, input);
  if (afterRegister(result).reread) {
    await rereadNow(queryClient, { overview: (i) => rpc(overviewRpc, i), epic: (i) => rpc(epicRpc, i) }, { repo: input.repo, issue: input.issue });
  }
  return result;
}
