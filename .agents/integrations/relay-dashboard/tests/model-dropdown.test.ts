import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { resumeModelFor } from "../client/logic/resume";
import { DEFAULT_MODEL, MODELS_LOADING, MODELS_UNKNOWN } from "../client/logic/models";
import type { EpicOutput } from "../shared/contracts";
import type { ProviderModelsOutput, ResumePreviewOutput } from "../shared/control-contracts";
import { HERE } from "./helpers";
import { renderScreen, type RNode, type Rendered } from "./render/render";

// R124 client side: the model dropdown in the three dialogs (C225–C228), through the render seam. The seam draws one
// static frame, so a later frame is drawn by seeding the query cache (`data.models`) or `initial`, and a press is
// checked by the callback it calls.

const UI = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as {
  now: string;
  data: { epics: Record<"41", EpicOutput>; preview30: ResumePreviewOutput };
};
const NOW = UI.now;
const EPIC = UI.data.epics["41"];
const CODEX_MODELS: ProviderModelsOutput = { known: true, models: [{ id: "gpt-5-codex", label: "GPT 5 Codex" }, { id: "gpt-6.2-sol", label: "GPT 6.2 Sol" }] };
const CLAUDE_MODELS: ProviderModelsOutput = { known: true, models: [{ id: "claude-opus-5-5", label: "Opus 5.5" }, { id: "claude-opus-5", label: "Opus 5" }] };
const UNKNOWN: ProviderModelsOutput = { known: false, models: [] };

const all = (n: RNode): RNode[] => [n, ...n.children.flatMap(all)];
const trigger = (r: Rendered) => r.byTestID("model-select")[0];
const optionTexts = (r: Rendered) => r.byTestID("model-option").map((n) => n.text);
const modelTextInputs = (r: Rendered) => all(r.root).filter((n) => n.type === "TextInput" && n.label === "모델");
const has = (r: Rendered, text: string) => all(r.root).some((n) => n.type === "Text" && n.text === text);

const draw = (component: string, props: Record<string, unknown>, data: Parameters<typeof renderScreen>[0]["data"] = {}) =>
  renderScreen({ screen: { component, props }, data, now: NOW });

const resume = (models: Record<string, ProviderModelsOutput>) =>
  draw("ResumePanel", { repo: EPIC.repo, issue: EPIC.number, onClose() {} }, { epic: EPIC, preview: UI.data.preview30, models });

const PARALLEL_PREVIEW = {
  open: true, blocked: null, task: "T3", expectedTask: "T3 판정", prompt: "병렬로 진행하자",
  defaults: { provider: "claude", model: "claude-opus-5", mode: null, thinking: null },
  providers: [{ provider: "claude", hasModes: true }, { provider: "codex", hasModes: false }],
};
const parallel = (models: Record<string, ProviderModelsOutput>, onRun: (input: any) => void = () => {}) =>
  draw("ParallelPanel", { preview: PARALLEL_PREVIEW, result: null, busy: false, onRun, onClose() {}, onOpenTab() {} }, { models });

const REGISTER_PREVIEW = {
  repo: "o/web", issue: 47, open: true, blocked: null, title: "t", labeled: true, labelReady: true, warnings: [], next: null, prompt: "p", fingerprint: "0123456789abcdef",
  providers: [{ provider: "claude", hasModes: true }, { provider: "codex", hasModes: false }],
};
const register = (provider: string, models: Record<string, ProviderModelsOutput>, onRegister: (input: any) => void = () => {}) =>
  draw("RegisterPanel", {
    repos: { choices: [{ repo: "o/web", project: null }], fixed: "o/web" }, preview: REGISTER_PREVIEW, result: null, busy: false,
    initial: { repo: "o/web", issue: "47", provider }, onPreview() {}, onRegister, onOpenTab() {}, onClose() {},
  }, { models });

test("C225 (R124): ModelPicker opens with 「제공자 기본값」 first and the list's labels after it; a press hands back the id, the default hands back the empty string", async () => {
  const chosen: string[] = [];
  const r = await draw("ModelPicker", { provider: "claude", value: "", onChange: (id: string) => chosen.push(id), startOpen: true }, { models: { claude: CLAUDE_MODELS } });
  assert.deepEqual(optionTexts(r), [DEFAULT_MODEL, "Opus 5.5", "Opus 5"]);
  r.press(r.byTestID("model-option")[2]);
  r.press(r.byTestID("model-option")[0]);
  assert.deepEqual(chosen, ["claude-opus-5", ""]);
  const closed = await draw("ModelPicker", { provider: "claude", value: "claude-opus-5-5", onChange() {} }, { models: { claude: CLAUDE_MODELS } });
  assert.deepEqual(optionTexts(closed), [], "the list is closed until the control is pressed");
  assert.match(trigger(closed).text, /Opus 5\.5/, "the control shows the label of the chosen id");
});

test("C225 (R124): the resume dialog's model control is a dropdown showing the last session's model by label, not a text input", async () => {
  const r = await resume({ codex: CODEX_MODELS });
  assert.deepEqual(modelTextInputs(r), []);
  assert.match(trigger(r).text, /GPT 5 Codex/);
});

test("C226 (R124): the parallel and register dialogs have the dropdown too, not a text input", async () => {
  const p = await parallel({ claude: CLAUDE_MODELS });
  assert.deepEqual(modelTextInputs(p), []);
  assert.match(trigger(p).text, /Opus 5(?!\.)/, "the last session's model, by label");
  const g = await register("claude", { claude: CLAUDE_MODELS });
  assert.deepEqual(modelTextInputs(g), []);
  assert.equal(trigger(g).text, `${DEFAULT_MODEL} ▾`, "a register starts on the provider default");
});

test("C227 (R124): the model list is kept per provider — another provider's list is not shown, and switching to a provider with no last-session model gives the default", async () => {
  assert.equal(resumeModelFor({ defaults: PARALLEL_PREVIEW.defaults }, "codex"), "");
  assert.equal(resumeModelFor({ defaults: PARALLEL_PREVIEW.defaults }, "claude"), "claude-opus-5");
  const other = await register("codex", { claude: CLAUDE_MODELS });
  assert.ok(has(other, MODELS_LOADING), "codex has no list yet while claude's is cached");
  const same = await register("claude", { claude: CLAUDE_MODELS });
  assert.equal(has(same, MODELS_LOADING), false);
});

for (const [name, unreadable, text] of [["loading", false, MODELS_LOADING], ["unreadable", true, MODELS_UNKNOWN]] as const) {
  test(`C228 (R124): while the list is ${name} the state is shown and 「제공자 기본값」 still launches (parallel, register, resume)`, async () => {
    const models: Record<string, ProviderModelsOutput> = unreadable ? { claude: UNKNOWN, codex: UNKNOWN } : {};
    const p = await parallel(models);
    assert.ok(has(p, text), "parallel shows the state");
    assert.equal(all(p.root).find((n) => n.type === "Pressable" && n.text === "열기")!.disabled, false);
    const g = await register("claude", models);
    assert.ok(has(g, text), "register shows the state");
    assert.equal(g.byTestID("register-run")[0].disabled, false);
    const r = await resume(models);
    assert.ok(has(r, text), "resume shows the state");
    assert.equal(all(r.root).find((n) => n.type === "Pressable" && n.text === "새 세션 띄우기")!.disabled, false);
  });
}
