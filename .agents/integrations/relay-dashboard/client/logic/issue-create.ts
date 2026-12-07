import { CREATE_TEXT_MAX_BYTES, issueCreateInput, type ControlResult, type IssueCreateInput, type ProvidersOutput } from "../../shared/control-contracts";
import { utf8Length } from "./message";

// The new-issue panel's pure logic (spec R146, R149, R153).

/** The text's state: blank after trimming, over the UTF-8 byte limit, or fine. A leading `-` is fine (R149). */
export function createTextState(text: string): "empty" | "ok" | "too-long" {
  if (text.trim() === "") return "empty";
  return utf8Length(text) > CREATE_TEXT_MAX_BYTES ? "too-long" : "ok";
}

/** The request 「만들기」 sends, or null while the repository, the provider list or the text does not allow it. An empty model is the provider's default. */
export function createRequest(
  repo: string | null,
  providers: ProvidersOutput | undefined,
  form: { provider: string | null; model: string; text: string },
): IssueCreateInput | null {
  if (repo === null || !providers?.known || form.provider === null || createTextState(form.text) !== "ok") return null;
  if (!providers.providers.some((p) => p.provider === form.provider)) return null;
  const model = form.model.trim();
  const parsed = issueCreateInput.safeParse({ repo, text: form.text, provider: form.provider, model: model === "" ? null : model });
  return parsed.success ? parsed.data : null;
}

/** Whether a session was left behind (the `run` step succeeded — R153) and the new session's id for 「탭 열기」. */
export function afterCreate(result: ControlResult): { launched: boolean; agentId: string | null } {
  if (result.status === "rejected") return { launched: false, agentId: null };
  return {
    launched: result.steps.some((s) => s.step === "run" && s.ok),
    agentId: result.status === "accepted" ? result.newAgentId : null,
  };
}

/** The panel the top row shows after a press: the same one folds it, the other one replaces it (R146). */
export function nextPanel(open: "register" | "create" | null, pressed: "register" | "create"): "register" | "create" | null {
  return open === pressed ? null : pressed;
}
