import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { parallelReasons } from "./contracts";
import { AGENT_ID, REPO } from "./patterns";

// Control RPC contracts (spec R14–R17, R19–R21; 「시험 접점 (T0)」). Landed whole by T0 (D26):
// schemas only, no behavior — the server side is server/control.ts (T7).

const agentId = z.string().regex(AGENT_ID);
const repo = z.string().regex(REPO);
const issue = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const recordId = z.string().regex(/^[0-9a-f]{12}$/);
const fingerprint = z.string().regex(/^[0-9a-f]{16}$/);
const token = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
/** Provider, mode and thinking values: never `-`-led, so they cannot become a flag in argv (C23). */
const flagValue = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,39}$/);
const model = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,99}$/);
const text = z.string().max(65_536);
const target = z.strictObject({ agentId });
const record = { agentId, recordId, fingerprint };

export const resumeInput = z.strictObject({
  repo,
  issue,
  lastAgentId: agentId.nullable(),
  expectedNext: text.nullable(),
  prompt: z.string().min(1).max(8192),
  provider: flagValue,
  model: model.nullable(),
  mode: flagValue.nullable(),
  thinking: flagValue.nullable(),
});

export const resumePreviewOutput = z.strictObject({
  open: z.boolean(),
  blocked: z.enum(["not-ended", "before-log", "has-successor", "paseo-unknown"]).nullable(),
  lastAgentId: agentId.nullable(),
  next: text.nullable(),
  prompt: text,
  defaults: z.strictObject({ provider: text, model: text.nullable(), mode: text.nullable(), thinking: text.nullable() }).nullable(),
  providers: z.array(z.strictObject({ provider: text, hasModes: z.boolean() })),
});

export const rejectReasons = [
  "invalid-input", "settings", "busy", "already-sent", "record-missing", "fingerprint-changed",
  "confirm-word", "impact-expired", "owner-ended", "owner-alive", "owner-unknown", "not-ended", "before-log",
  "has-successor", "next-changed", "provider-invalid", "model-invalid", "marker-exists", "not-cancellable",
  "not-candidate", "task-changed", "lane-busy",
  "not-found", "not-issue", "closed", "untrusted", "has-session", "issue-changed",
] as const;

export const stepOutcome = z.strictObject({
  step: z.enum(["marker", "stop", "send", "run", "detach", "successors", "label-create", "label", "workspace"]),
  ok: z.boolean(),
});

export const deliveryValue = z.enum(["접수됨", "반영됨", "접수됨 — 반영은 Paseo 탭에서 확인"]);

export const sentValue = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["approve", "reject", "answer"]), agentId, recordId }),
  z.strictObject({ kind: z.literal("stop"), agentId }),
  z.strictObject({ kind: z.enum(["message", "recheck"]), agentId }),
]);

export const controlResult = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("rejected"), reason: z.enum(rejectReasons) }),
  z.strictObject({
    status: z.literal("accepted"),
    steps: z.array(stepOutcome),
    warnings: z.array(text),
    notice: text.nullable(),
    newAgentId: agentId.nullable(),
    delivery: deliveryValue.nullable(),
    sent: sentValue.nullable(),
  }),
  z.strictObject({ status: z.literal("failed"), steps: z.array(stepOutcome), warnings: z.array(text), detail: text }),
]);

// ---- parallel session (#46 R47; the server side is server/control.ts parallelPreview·parallel) ----

/** A parallel task id; the verdict's row 1 keeps any other id out of the candidates (R45). */
const taskId = z.string().regex(/^T\d+[a-z]?$/);

export const parallelPreviewOutput = z.strictObject({
  open: z.boolean(),
  blocked: z.enum(["settings", "paseo-unknown", "github-unknown", "not-candidate", ...parallelReasons]).nullable(),
  task: taskId,
  expectedTask: text.nullable(),
  prompt: text,
  defaults: z.strictObject({ provider: text, model: text.nullable(), mode: text.nullable(), thinking: text.nullable() }).nullable(),
  providers: z.array(z.strictObject({ provider: text, hasModes: z.boolean() })),
});

export const parallelInput = z.strictObject({
  repo,
  issue,
  task: taskId,
  expectedTask: text,
  prompt: z.string().min(1).max(8192),
  provider: flagValue,
  model: model.nullable(),
  mode: flagValue.nullable(),
  thinking: flagValue.nullable(),
});

export const resumePreviewRpc = defineRpc({ name: "relay.resume-preview", input: z.strictObject({ repo, issue }), output: resumePreviewOutput });
export const resumeRpc = defineRpc({ name: "relay.resume", input: resumeInput, output: controlResult });
export const messageRpc = defineRpc({
  name: "relay.message",
  input: z.strictObject({ agentId, behavior: z.enum(["interrupt", "steer"]), text: z.string().min(1).max(8192) }),
  output: controlResult,
});
export const stopNowRpc = defineRpc({ name: "relay.stop-now", input: target, output: controlResult });
export const pauseAfterTaskRpc = defineRpc({ name: "relay.pause-after-task", input: target, output: controlResult });
export const cancelPauseRpc = defineRpc({ name: "relay.cancel-pause", input: target, output: controlResult });
export const approveRpc = defineRpc({
  name: "relay.approve",
  input: z.strictObject({ ...record, confirmWord: z.string().min(1).max(80), impactChecked: z.literal(true) }),
  output: controlResult,
});
export const rejectRpc = defineRpc({
  name: "relay.reject",
  input: z.strictObject({ ...record, reason: z.string().max(1000).nullable() }),
  output: controlResult,
});
export const answerRpc = defineRpc({
  name: "relay.answer",
  input: z.union([
    z.strictObject({ ...record, optionId: token }),
    z.strictObject({ ...record, freeText: z.string().min(1).max(2000) }),
  ]),
  output: controlResult,
});
export const recheckRpc = defineRpc({ name: "relay.recheck", input: z.strictObject({ agentId, recordId }), output: controlResult });
export const closeRecordRpc = defineRpc({ name: "relay.close-record", input: z.strictObject({ agentId, recordId }), output: controlResult });

export const parallelPreviewRpc = defineRpc({ name: "relay.parallel-preview", input: z.strictObject({ repo, issue, task: taskId }), output: parallelPreviewOutput });
export const parallelRpc = defineRpc({ name: "relay.parallel", input: parallelInput, output: controlResult });

// ---- register an existing issue (#47 R50–R55; the server side is server/control.ts registerPreview·register) ----

/** The verdict table's reasons in row order (R51). */
export const registerBlocked = ["settings", "github-unknown", "not-found", "not-issue", "closed", "untrusted", "paseo-unknown", "has-session", "busy"] as const;

export const registerPreviewOutput = z.strictObject({
  repo,
  issue,
  open: z.boolean(),
  blocked: z.enum(registerBlocked).nullable(),
  title: text.nullable(),
  labeled: z.boolean().nullable(),
  /** The repository defines the epic label (R61): true when the issue already has it, null when not read or unreadable. */
  labelReady: z.boolean().nullable(),
  warnings: z.array(z.enum(["no-tasks"])),
  next: text.nullable(),
  prompt: text,
  fingerprint: fingerprint.nullable(),
  providers: z.array(z.strictObject({ provider: text, hasModes: z.boolean() })),
});

export const registerInput = z.strictObject({
  repo,
  issue,
  expectedFingerprint: fingerprint,
  prompt: z.string().min(1).max(8192),
  provider: flagValue,
  model: model.nullable(),
});

// ---- the model dropdown (R124; the server side is server/control.ts providerModels) ----

/** One provider's models for a dropdown: `known` is false when the provider is not listed or the list could not be read. */
export const providerModelsOutput = z.strictObject({
  known: z.boolean(),
  models: z.array(z.strictObject({ id: text, label: text })),
});
export const providerModelsRpc = defineRpc({ name: "relay.provider-models", input: z.strictObject({ provider: flagValue }), output: providerModelsOutput });

export const registerPreviewRpc = defineRpc({ name: "relay.register-preview", input: z.strictObject({ repo, issue }), output: registerPreviewOutput });
export const registerRpc = defineRpc({ name: "relay.register", input: registerInput, output: controlResult });

// ---- a new issue through a launched session (R146–R155; the server side is server/control.ts providers·issueCreate) ----

/** R149: the user's issue text in UTF-8 bytes — the fixed wrapper (R151) takes the rest of the 8 KiB positional limit. */
export const CREATE_TEXT_MAX_BYTES = 6144;

export const providersOutput = z.strictObject({
  known: z.boolean(),
  providers: z.array(z.strictObject({ provider: text, hasModes: z.boolean() })),
});
export const providersRpc = defineRpc({ name: "relay.providers", input: z.strictObject({}), output: providersOutput });

export const issueCreateInput = z.strictObject({
  repo,
  // UTF-16 units; the UTF-8 byte check is in the server body.
  text: z.string().min(1).max(CREATE_TEXT_MAX_BYTES),
  provider: flagValue,
  model: model.nullable(),
});
export const issueCreateRpc = defineRpc({ name: "relay.issue-create", input: issueCreateInput, output: controlResult });

export const controlRpcs = [
  resumePreviewRpc, resumeRpc, messageRpc, stopNowRpc, pauseAfterTaskRpc, cancelPauseRpc,
  approveRpc, rejectRpc, answerRpc, recheckRpc, closeRecordRpc, parallelPreviewRpc, parallelRpc, registerPreviewRpc, registerRpc, providerModelsRpc,
  providersRpc, issueCreateRpc,
] as const;

export type ResumePreviewOutput = z.infer<typeof resumePreviewOutput>;
export type ParallelPreviewOutput = z.infer<typeof parallelPreviewOutput>;
export type ProvidersOutput = z.infer<typeof providersOutput>;
export type IssueCreateInput = z.infer<typeof issueCreateInput>;
export type ProviderModelsOutput = z.infer<typeof providerModelsOutput>;
export type RegisterPreviewOutput = z.infer<typeof registerPreviewOutput>;
export type RegisterInput = z.infer<typeof registerInput>;
export type RegisterBlocked = (typeof registerBlocked)[number];
export type ParallelInput = z.infer<typeof parallelInput>;
export type ControlResult = z.infer<typeof controlResult>;
export type StepOutcome = z.infer<typeof stepOutcome>;
export type RejectReason = (typeof rejectReasons)[number];
