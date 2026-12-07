import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { afterCreate, createRequest, createTextState } from "../client/logic/issue-create";
import type { OverviewOutput } from "../shared/contracts";
import { CREATE_TEXT_MAX_BYTES, type ControlResult, type ProvidersOutput } from "../shared/control-contracts";
import { HERE } from "./helpers";
import { renderScreen, type RNode, type Rendered } from "./render/render";

// 2026-12-07 revision 「새 이슈 만들기」, client side (R146–R149, R153, R155; C301–C304), through the render seam.
// The seam draws one static frame: a later stage is drawn with `initial`, and a press is checked by the callback it calls.

const UI = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as { now: string; data: { overview: OverviewOutput } };
const NOW = UI.now;
const NEW_ID = "29a613f7-4c19-4290-8416-8f4a3c2801b4";

const all = (n: RNode): RNode[] => [n, ...n.children.flatMap(all)];
const within = (n: RNode, testID: string) => all(n).slice(1).filter((x) => x.testID === testID);
const buttons = (n: RNode) => all(n).filter((x) => x.type === "Pressable");
const iconNames = (n: RNode) => all(n).filter((x) => x.type === "Icon").map((i) => i.attrs["data-icon"]);
const chars = (s: string) => [...s].length;

const EXEMPT = new Set(["data", "value", "warn", "lines", "affirm", "note"]);
function fixedTexts(root: RNode): RNode[] {
  const out: RNode[] = [];
  const walk = (n: RNode, exempt: boolean) => {
    const ex = exempt || (n.testID !== null && EXEMPT.has(n.testID));
    if (n.type === "Text" && !ex) out.push(n);
    n.children.forEach((c) => walk(c, ex));
  };
  walk(root, false);
  return out;
}
/** B5: an icon keeps its meaning unpainted — a Text beside it, or a named ancestor. */
function iconPairingProblems(root: RNode): string[] {
  const out: string[] = [];
  const walk = (n: RNode, ancestors: RNode[]) => {
    if (n.type === "Icon") {
      const beside = ancestors.at(-1)?.children.some((c) => c.type === "Text" && c.text !== "");
      const named = n.label !== null || ancestors.some((a) => a.label !== null);
      if (!beside && !named) out.push(String(n.attrs["data-icon"]));
    }
    n.children.forEach((c) => walk(c, [...ancestors, n]));
  };
  walk(root, []);
  return out;
}

const PROVIDERS: ProvidersOutput = { known: true, providers: [{ provider: "claude", hasModes: true }, { provider: "pi", hasModes: false }] };
const ONE = { choices: [{ repo: "o/web", project: "web" }], fixed: "o/web" };
const MANY = { choices: [{ repo: "o/harness", project: null }, { repo: "o/web", project: "web" }, { repo: "o/infra", project: "infra" }], fixed: null };
const READY = { repo: "o/web", provider: "claude", text: "첫 줄\n둘째 줄" };

const ACCEPTED: ControlResult = {
  status: "accepted", steps: [{ step: "run", ok: true }, { step: "detach", ok: true }], warnings: [], notice: null, newAgentId: NEW_ID, delivery: null, sent: null,
};
const REJECTED: ControlResult = { status: "rejected", reason: "busy" };
const RUN_FAILED: ControlResult = { status: "failed", steps: [{ step: "run", ok: false }], warnings: [], detail: "paseo run: failed" };
const NO_ID: ControlResult = {
  status: "failed", steps: [{ step: "run", ok: true }], warnings: ["세션이 떴을 수 있음 — Paseo에서 확인한 뒤 다시 만들기"], detail: "새 세션 id 확인 안 됨 — Paseo에서 확인",
};

const panel = (props: Record<string, unknown> = {}, navigation = true) =>
  renderScreen({
    screen: { component: "CreatePanel", props: {
      repos: ONE, providers: PROVIDERS, providersFailed: false, result: null, busy: false, onCreate() {}, onOpenTab() {}, onReset() {}, onClose() {}, ...props,
    } },
    data: {}, now: NOW, navigation,
  });
const run = (r: Rendered) => within(r.root, "create-run")[0];

const overviewWith = (repos: string[] | "unknown"): OverviewOutput => {
  const o = structuredClone(UI.data.overview);
  const at = new Date(Date.parse(NOW) - 60_000).toISOString();
  o.repos = repos === "unknown"
    ? { state: "unknown", source: "github", checkedAt: at, reason: "설정 필요", detail: "" }
    : { state: "fresh", source: "github", checkedAt: at, value: repos.map((repo) => ({ repo, project: null, read: { state: "fresh", source: "github", checkedAt: at, value: 1 } })) };
  return o;
};

// ---- C301 (R146): the entry ----

test("C301 (R146): the top row has one 「새 이슈」 SquarePen button right before 「자동 병렬」 and no 「이슈 등록」; unread or empty repositories close it with 「설정 필요」", async () => {
  const r = await renderScreen({ screen: "overview", data: { overview: overviewWith(["o/web"]) }, now: NOW });
  const [create] = r.byTestID("create-open");
  assert.equal(r.byTestID("create-open").length, 1);
  assert.deepEqual(iconNames(create), ["SquarePen"]);
  assert.ok(create.text.includes("새 이슈"), create.text);
  assert.equal(create.disabled, false);
  assert.equal(r.byTestID("register-open").length, 0);
  const order = all(r.root).filter((n) => n.type === "Pressable");
  assert.equal(order[order.indexOf(create) + 1].testID, "auto-parallel", "right before the auto-parallel switch");
  for (const repos of ["unknown", []] as ("unknown" | string[])[]) {
    const closed = await renderScreen({ screen: "overview", data: { overview: overviewWith(repos) }, now: NOW });
    const [btn] = closed.byTestID("create-open");
    assert.ok(btn, `${JSON.stringify(repos)}: still drawn`);
    assert.equal(btn.disabled, true);
    assert.ok(btn.label?.includes("설정 필요"), btn.label ?? "");
  }
});

test("C301 (R146·R157): the overview's top row has 「새 이슈」 closed at first and no 「이슈 등록」", async () => {
  const r = await renderScreen({ screen: "overview", data: { overview: UI.data.overview }, now: NOW });
  const [open] = r.byTestID("create-open");
  assert.equal(open.attrs["aria-selected"], "false");
  assert.equal(open.disabled, false);
  assert.equal(r.byTestID("create-panel").length, 0, "the panel is closed until the button is pressed");
  assert.equal(r.byTestID("register-open").length, 0);
});

// ---- C302 (R147–R149): the panel's stages and the request ----

test("C302 (R147): a fixed repository is one text; several are a dropdown with grouped options named by owner/name, directory names for projects", async () => {
  const one = await panel({ repos: ONE });
  assert.equal(within(one.root, "repo-select").length, 0);
  assert.equal(all(one.root).filter((n) => n.type === "Text" && n.text === "o/web").length, 1);
  const many = await panel({ repos: MANY, open: "repo" });
  const chips = within(many.root, "repo-option");
  assert.deepEqual(chips.map((c) => c.text), ["o/harness", "web", "infra"]);
  assert.deepEqual(chips.map((c) => c.label), ["o/harness", "o/web", "o/infra"]);
  assert.ok(all(many.root).some((n) => n.type === "Text" && n.text === "관제 저장소"));
  assert.ok(all(many.root).some((n) => n.type === "Text" && n.text === "프로젝트"));
  const onlyProjects = await panel({ repos: { choices: MANY.choices.slice(1), fixed: null }, open: "repo" });
  assert.ok(!all(onlyProjects.root).some((n) => n.type === "Text" && n.text === "관제 저장소"), "an empty group is not drawn");
});

test("C302 (R148): loading, unknown and failed provider reads, then the list with the model dropdown", async () => {
  const loading = await panel({ providers: null });
  assert.ok(all(loading.root).some((n) => n.type === "Text" && n.text === "제공자 읽는 중…"));
  assert.equal(within(loading.root, "provider-select").length, 0);
  for (const props of [{ providers: { known: false, providers: [] } }, { providers: null, providersFailed: true }]) {
    const r = await panel(props);
    assert.ok(within(r.root, "warn").some((w) => w.text.includes("제공자 목록 확인 안 됨")), JSON.stringify(props));
    assert.equal(run(r).disabled, true);
  }
  const ready = await panel();
  assert.equal(within(ready.root, "provider-select").length, 1);
  assert.equal(ready.byTestID("model-select").length, 1);
  assert.equal(all(ready.root).filter((n) => n.type === "TextInput" && n.label === "모델").length, 0);
});

test("C302 (R149): createTextState and createRequest across the matrix", () => {
  assert.equal(createTextState(""), "empty");
  assert.equal(createTextState(" \n\t"), "empty");
  assert.equal(createTextState("a".repeat(CREATE_TEXT_MAX_BYTES)), "ok");
  assert.equal(createTextState("a".repeat(CREATE_TEXT_MAX_BYTES + 1)), "too-long");
  assert.equal(createTextState("한".repeat(2049)), "too-long", "bytes, not characters");
  assert.equal(createTextState("한".repeat(2048)), "ok");
  assert.equal(createTextState("- 줄"), "ok", "a leading dash is allowed");
  const form = { provider: "claude", model: "", text: "내용\n" };
  assert.deepEqual(createRequest("o/web", PROVIDERS, form), { repo: "o/web", text: "내용\n", provider: "claude", model: null }, "text as typed, empty model is null");
  assert.deepEqual(createRequest("o/web", PROVIDERS, { ...form, model: " m1 " }), { repo: "o/web", text: "내용\n", provider: "claude", model: "m1" });
  assert.equal(createRequest(null, PROVIDERS, form), null, "no repository");
  assert.equal(createRequest("o/web", undefined, form), null, "providers unread");
  assert.equal(createRequest("o/web", { known: false, providers: [] }, form), null, "providers unknown");
  assert.equal(createRequest("o/web", PROVIDERS, { ...form, provider: null }), null, "no provider");
  assert.equal(createRequest("o/web", PROVIDERS, { ...form, provider: "codex" }), null, "provider not listed");
  assert.equal(createRequest("o/web", PROVIDERS, { ...form, text: "  " }), null, "blank text");
  assert.equal(createRequest("o/web", PROVIDERS, { ...form, text: "a".repeat(CREATE_TEXT_MAX_BYTES + 1) }), null, "too long");
});

test("C302 (R147–R149): 「만들기」 calls onCreate once with the request; it is closed when anything is missing, while busy, and over the limit", async () => {
  const calls: unknown[] = [];
  const r = await panel({ initial: READY, onCreate: (i: unknown) => calls.push(i) });
  assert.equal(run(r).disabled, false);
  r.press(run(r));
  assert.deepEqual(calls, [{ repo: "o/web", text: "첫 줄\n둘째 줄", provider: "claude", model: null }]);
  const input = within(r.root, "create-text")[0];
  assert.equal(input.label, "이슈 내용");
  assert.equal(input.text, "첫 줄\n둘째 줄");
  for (const [name, props] of [
    ["no provider", { initial: { ...READY, provider: undefined } }], ["no text", { initial: { ...READY, text: "" } }],
    ["busy", { initial: READY, busy: true }], ["many repos, none picked", { repos: MANY, initial: { ...READY, repo: undefined } }],
  ] as [string, Record<string, unknown>][]) {
    assert.equal(run(await panel(props)).disabled, true, name);
  }
  const long = await panel({ initial: { ...READY, text: "a".repeat(CREATE_TEXT_MAX_BYTES + 1) } });
  assert.equal(run(long).disabled, true);
  assert.ok(within(long.root, "warn").some((w) => w.text.includes("내용이 너무 김")));
  assert.equal(within(r.root, "warn").some((w) => w.text.includes("내용이 너무 김")), false);
});

// ---- C303 (R153·R18): results ----

test("C303 (R153·R18): an accepted result closes 「만들기」, opens the tab for the new id and offers 「새로 쓰기」", async () => {
  const tabs: string[] = [];
  let resets = 0;
  const r = await panel({ initial: READY, result: ACCEPTED, onOpenTab: (id: string) => tabs.push(id), onReset: () => resets++ });
  assert.equal(run(r).disabled, true);
  const tab = buttons(r.root).find((b) => b.text.includes("탭 열기"));
  assert.ok(tab);
  r.press(tab);
  assert.deepEqual(tabs, [NEW_ID]);
  const again = within(r.root, "create-again")[0];
  assert.ok(again && again.text.includes("새로 쓰기"));
  r.press(again);
  assert.equal(resets, 1);
  const bare = await panel({ initial: READY, result: ACCEPTED }, false);
  const closed = buttons(bare.root).find((b) => b.text.includes("탭 열기"));
  assert.ok(!closed || closed.disabled, "no enabled tab button without navigation");
  assert.ok(all(bare.root).some((n) => n.type === "Text" && n.text.includes(NEW_ID.slice(0, 8))), "the id is shown");
});

test("C303 (R153): a failed result whose run step succeeded closes 「만들기」 and offers 「새로 쓰기」", async () => {
  const r = await panel({ initial: READY, result: NO_ID });
  assert.equal(run(r).disabled, true);
  assert.equal(within(r.root, "create-again").length, 1);
});

test("C303 (R153): a rejected or run-failed result keeps 「만들기」 open, has no 「새로 쓰기」 and keeps the text", async () => {
  for (const result of [REJECTED, RUN_FAILED]) {
    const r = await panel({ initial: READY, result });
    assert.equal(run(r).disabled, false, JSON.stringify(result));
    assert.equal(within(r.root, "create-again").length, 0);
    assert.equal(within(r.root, "create-text")[0].text, READY.text);
  }
});

test("C303 (R153): afterCreate says whether a session was launched and its id", () => {
  assert.deepEqual(afterCreate(ACCEPTED), { launched: true, agentId: NEW_ID });
  assert.deepEqual(afterCreate(REJECTED), { launched: false, agentId: null });
  assert.deepEqual(afterCreate(RUN_FAILED), { launched: false, agentId: null });
  assert.deepEqual(afterCreate(NO_ID), { launched: true, agentId: null });
});

// ---- C304 (R155·R29): B2 and B5 ----

test("C304 (R155·R29): the header button and every panel stage keep fixed text to 12 characters and pass the icon pairing check", async () => {
  const header = await renderScreen({ screen: "overview", data: { overview: overviewWith(["o/web"]) }, now: NOW });
  for (const t of fixedTexts(header.byTestID("create-open")[0])) assert.ok(chars(t.text) <= 12, `「${t.text}」 is ${chars(t.text)} chars`);
  const stages: [string, Record<string, unknown>][] = [
    ["loading", { providers: null }], ["unknown", { providers: { known: false, providers: [] } }], ["failed", { providers: null, providersFailed: true }],
    ["input", { repos: MANY }], ["ready", { initial: READY }], ["too long", { initial: { ...READY, text: "a".repeat(CREATE_TEXT_MAX_BYTES + 1) } }],
    ["accepted", { initial: READY, result: ACCEPTED }], ["rejected", { initial: READY, result: REJECTED }],
    ["run failed", { initial: READY, result: RUN_FAILED }], ["no id", { initial: READY, result: NO_ID }],
  ];
  for (const [name, props] of stages) {
    const r = await panel(props);
    for (const t of fixedTexts(r.root)) assert.ok(chars(t.text) <= 12, `${name}: 「${t.text}」 is ${chars(t.text)} chars (B2: 12 max)`);
    assert.deepEqual(iconPairingProblems(r.root), [], `${name}: icons keep their meaning unpainted`);
  }
});
