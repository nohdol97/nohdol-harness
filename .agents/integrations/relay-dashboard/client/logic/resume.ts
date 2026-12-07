import type { z } from "zod";
import { resumeInput, type ResumePreviewOutput } from "../../shared/control-contracts";
import { sendableText } from "./message";

// Resume modal view model (spec R14, R23 ③, C22).

export type ResumeInput = z.infer<typeof resumeInput>;

export const RESUME_NOTE =
  "제공자·모델은 이 수동 재개에서만 바꿀 수 있음 — 자동 교대는 이전 세션 설정을 복사함. 기본 선택은 마지막 세션(inspect) 설정이다.";

export function resumeModalView(preview: ResumePreviewOutput): {
  providerChoices: string[];
  selected: { provider: string; model: string | null } | null;
  note: string;
} {
  return {
    providerChoices: preview.providers.map((p) => p.provider),
    selected: preview.defaults ? { provider: preview.defaults.provider, model: preview.defaults.model } : null,
    note: RESUME_NOTE,
  };
}

const BLOCKED: Record<NonNullable<ResumePreviewOutput["blocked"]>, string> = {
  "not-ended": "마지막 세션이 아직 살아 있음 — 「메시지」나 「즉시 중지」를 쓰세요",
  "before-log": "세션이 진행 로그를 남기기 전",
  "has-successor": "마지막 세션에 이미 후속 세션이 있음",
  "paseo-unknown": "Paseo 확인 안 됨 — 다시 읽은 뒤 재개하세요",
};

/** The model field after choosing `provider`: the last session's model for its own provider, else empty (models are per-provider, D36). The parallel panel shares it (R47). */
export function resumeModelFor(preview: Pick<ResumePreviewOutput, "defaults">, provider: string): string {
  return preview.defaults?.provider === provider ? (preview.defaults.model ?? "") : "";
}

/** The provider and model fields after choosing `provider` in any launch panel (R124 ②, R156 ④): the model goes back to the default unless it is the last session's own provider. */
export function pickProvider(preview: Pick<ResumePreviewOutput, "defaults">, provider: string): { provider: string; model: string } {
  return { provider, model: resumeModelFor(preview, provider) };
}

/** Why resume is closed, or null when it is open. */
export function resumeBlockedText(preview: ResumePreviewOutput): string | null {
  if (preview.open) return null;
  return preview.blocked ? BLOCKED[preview.blocked] : "재개할 수 없음 — 다시 읽기";
}

/** Why the prompt text is out of date: it was built from a 「다음」 the latest preview no longer has (R14). */
export function resumeDrift(preview: ResumePreviewOutput, basedOnNext: string | null): string | null {
  return basedOnNext === preview.next ? null : "이슈의 「다음」이 바뀌었음 — 「기본 프롬프트로」로 다시 채운 뒤 보내세요";
}

/**
 * The resume RPC input for what the user chose, or null while it cannot be sent. `basedOnNext` is the
 * 「다음」 of the preview the prompt text came from; it is sent as `expectedNext` and must still match the
 * latest preview, so the server's next-changed check covers the text the user sends. Mode and thinking are
 * the last session's and travel only while the provider stays the same (they are per-provider values).
 */
export function resumeRequest(
  preview: ResumePreviewOutput,
  target: { repo: string; issue: number },
  form: { provider: string | null; model: string; prompt: string; basedOnNext: string | null },
): ResumeInput | null {
  if (!preview.open || form.provider === null || !sendableText(form.prompt)) return null;
  if (resumeDrift(preview, form.basedOnNext) !== null) return null;
  if (!preview.providers.some((p) => p.provider === form.provider)) return null;
  const same = preview.defaults?.provider === form.provider;
  const model = form.model.trim();
  const parsed = resumeInput.safeParse({
    repo: target.repo,
    issue: target.issue,
    lastAgentId: preview.lastAgentId,
    expectedNext: form.basedOnNext,
    prompt: form.prompt,
    provider: form.provider,
    model: model === "" ? null : model,
    mode: same ? (preview.defaults?.mode ?? null) : null,
    thinking: same ? (preview.defaults?.thinking ?? null) : null,
  });
  return parsed.success ? parsed.data : null;
}
