import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { nextOpen, pickOption, type DropdownEvent } from "../client/logic/dropdown";
import { pickProvider, resumeModelFor } from "../client/logic/resume";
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

// ---- R156 (C308–C310): one dropdown for every repository, provider and model choice ----

const OPTIONS = [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta", name: "o/beta" }];
const dd = (props: Record<string, unknown>) => draw("Dropdown", { field: "칸", testID: "x", options: OPTIONS, value: null, onChange() {}, ...props });

test("C308 (R156 ①): a closed Dropdown draws no options; its button reads 「<표시 글자> ▾」 or 「선택 ▾」 with the field-and-value accessible name", async () => {
  const none = await dd({});
  assert.equal(none.byTestID("x-option").length, 0);
  assert.equal(none.byTestID("x-select")[0].text, "선택 ▾");
  assert.equal(none.byTestID("x-select")[0].label, "칸: 선택 안 됨");
  assert.ok(has(none, "칸"), "the field name above the button");
  const some = await dd({ value: "b" });
  assert.equal(some.byTestID("x-select")[0].text, "Beta ▾");
  assert.equal(some.byTestID("x-select")[0].label, "칸: Beta");
});

test("C308 (R156 ②): an open Dropdown lists the options with the chosen one active, an option keeps its own accessible name, and a press calls onChange(id) once", async () => {
  const chosen: string[] = [];
  const r = await dd({ value: "a", startOpen: true, onChange: (id: string) => chosen.push(id) });
  const options = r.byTestID("x-option");
  assert.deepEqual(options.map((o) => o.text), ["Alpha", "Beta"]);
  assert.deepEqual(options.map((o) => o.label), ["Alpha", "o/beta"]);
  assert.deepEqual(options.map((o) => o.attrs["aria-selected"]), ["true", "false"]);
  r.press(options[1]);
  assert.deepEqual(chosen, ["b"]);
});

test("C308 (R156 ②): a button press flips the open state and choosing an option closes it", () => {
  assert.equal(nextOpen(false, "toggle"), true);
  assert.equal(nextOpen(true, "toggle"), false, "pressing again closes");
  assert.equal(nextOpen(true, "pick"), false, "choosing closes");
  assert.equal(nextOpen(false, "pick"), false);
});

test("C308 (R156 ③): grouped options sit under their titles, and an empty group has no title", async () => {
  const groups = [{ title: "첫째", options: [OPTIONS[0]] }, { title: "빈", options: [] }, { title: "셋째", options: [OPTIONS[1]] }];
  const r = await dd({ options: undefined, groups, startOpen: true });
  const order = all(r.root);
  const at = (text: string) => order.findIndex((n) => n.type === "Text" && n.text === text);
  assert.ok(at("첫째") > -1 && at("셋째") > -1);
  assert.equal(at("빈"), -1, "no title for an empty group");
  const option = (id: number) => order.indexOf(r.byTestID("x-option")[id]);
  assert.ok(at("첫째") < option(0) && option(0) < at("셋째") && at("셋째") < option(1));
});

const providerSelect = (r: Rendered) => r.byTestID("provider-select");
const providerOptions = (r: Rendered) => r.byTestID("provider-option").map((n) => n.text);
const chipTestIDs = ["register-repo", "create-repo", "create-provider"];
const noChips = (r: Rendered) => chipTestIDs.every((id) => r.byTestID(id).length === 0);

test("C309 (R156 ④): resume and parallel draw one provider dropdown pre-selected on the last session's provider, with the providers as options", async () => {
  const resumed = await resume({});
  assert.equal(providerSelect(resumed).length, 1);
  assert.equal(providerSelect(resumed)[0].text, "codex ▾");
  assert.equal(providerSelect(resumed)[0].label, "제공자: codex");
  assert.equal(providerOptions(resumed).length, 0, "closed");
  const opened = await draw("ResumePanel", { repo: EPIC.repo, issue: EPIC.number, onClose() {}, open: "provider" }, { epic: EPIC, preview: UI.data.preview30, models: {} });
  assert.deepEqual(providerOptions(opened), ["codex", "claude"]);
  const parallelled = await parallel({});
  assert.equal(providerSelect(parallelled).length, 1);
  assert.equal(providerSelect(parallelled)[0].text, "claude ▾");
  const popped = await draw("ParallelPanel", { preview: PARALLEL_PREVIEW, result: null, busy: false, open: "provider", onRun() {}, onClose() {}, onOpenTab() {} }, { models: {} });
  assert.deepEqual(providerOptions(popped), ["claude", "codex"]);
  assert.ok(noChips(resumed) && noChips(parallelled));
});

test("C309 (R156 ④): register and new-issue draw provider and repository dropdowns with nothing chosen for the user; one repository is fixed text", async () => {
  const MANY = { choices: [{ repo: "o/web", project: null }, { repo: "o/app", project: "app" }], fixed: null };
  const reg = (props: Record<string, unknown>) => draw("RegisterPanel", {
    repos: MANY, preview: REGISTER_PREVIEW, result: null, busy: false, onPreview() {}, onRegister() {}, onOpenTab() {}, onClose() {}, ...props,
  });
  const fresh = await reg({});
  assert.equal(providerSelect(fresh)[0].text, "선택 ▾");
  assert.equal(fresh.byTestID("repo-select")[0].text, "선택 ▾");
  assert.equal(fresh.byTestID("repo-select")[0].label, "저장소: 선택 안 됨");
  assert.deepEqual(providerOptions(await reg({ open: "provider" })), ["claude", "codex"]);
  assert.equal(fresh.byTestID("register-run")[0].disabled, true, "closed until a provider and a repository are chosen");
  const set = await reg({ initial: { repo: "o/web", issue: "47", provider: "codex" } });
  assert.equal(set.byTestID("repo-select")[0].text, "o/web ▾");
  assert.equal(set.byTestID("repo-select")[0].label, "저장소: o/web");
  assert.equal(providerSelect(set)[0].text, "codex ▾");
  assert.equal(set.byTestID("register-run")[0].disabled, false);
  assert.equal((await reg({ repos: { choices: [MANY.choices[0]], fixed: "o/web" } })).byTestID("repo-select").length, 0);
  assert.ok(noChips(fresh) && noChips(set));

  const create = (props: Record<string, unknown>) => draw("CreatePanel", {
    repos: MANY, providers: { known: true, providers: [{ provider: "claude", hasModes: true }, { provider: "pi", hasModes: false }] }, providersFailed: false,
    result: null, busy: false, onCreate() {}, onOpenTab() {}, onReset() {}, onClose() {}, ...props,
  });
  const made = await create({});
  assert.equal(made.byTestID("repo-select").length, 1);
  assert.equal(providerSelect(made)[0].text, "선택 ▾");
  assert.deepEqual(providerOptions(await create({ open: "provider" })), ["claude", "pi"]);
  assert.equal(made.byTestID("create-run")[0].disabled, true);
  const ready = await create({ initial: { repo: "o/app", provider: "pi", text: "내용" } });
  assert.equal(ready.byTestID("create-run")[0].disabled, false);
  assert.equal(providerSelect(ready)[0].text, "pi ▾");
  assert.equal((await create({ repos: { choices: [MANY.choices[0]], fixed: "o/web" } })).byTestID("repo-select").length, 0);
  assert.ok(noChips(made) && noChips(ready));
});

test("C309 (R156 ②): choosing an option hands the id to onChange once and sends the close step", () => {
  const log: string[] = [];
  pickOption("b", (id) => log.push(`change:${id}`), (e: DropdownEvent) => log.push(`send:${e}`));
  assert.deepEqual(log, ["change:b", "send:pick"]);
});

test("C309 (R124 ②·R156 ④): pickProvider sends the model back to the default, except the last session's own provider keeps its model", () => {
  assert.deepEqual(pickProvider({ defaults: null }, "claude"), { provider: "claude", model: "" }, "register and new issue have no last session");
  const defaults = { provider: "codex", model: "gpt-5-codex", mode: null, thinking: null };
  assert.deepEqual(pickProvider({ defaults }, "claude"), { provider: "claude", model: "" }, "another provider: default model");
  assert.deepEqual(pickProvider({ defaults }, "codex"), { provider: "codex", model: "gpt-5-codex" }, "the last session's provider: its model");
  assert.deepEqual(pickProvider({ defaults: { ...defaults, model: null } }, "codex"), { provider: "codex", model: "" });
});
