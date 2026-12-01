import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ICON_NAMES, OVERVIEW_ICON } from "../client/logic/icons";
import { HERE } from "./helpers";
import { renderScreen, type RenderInput, type RNode } from "./render/render";

// The overview's 「자동 병렬」 switch (spec R128, C249) and the client import allowlist it must keep (C250).

const UI = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as { now: string; data: { overview: any } };
const draw = (input: Partial<RenderInput> = {}) => renderScreen({ now: UI.now, screen: "overview", data: { overview: UI.data.overview }, ...input });
const chars = (s: string) => [...s].length;
const switchOf = async (input: Partial<RenderInput> = {}) => {
  const r = await draw(input);
  const nodes = r.byTestID("auto-parallel");
  assert.equal(nodes.length, 1, "one switch");
  return { r, node: nodes[0] };
};
const walk = (n: RNode, out: RNode[] = []): RNode[] => (out.push(n), n.children.forEach((c) => walk(c, out)), out);
const settings = (extra: Record<string, unknown>) => ({ status: "ready", values: {}, revision: "7", saving: false, saveError: null, ...extra });

test("C249 (R128): the switch sits in the top row beside 「이슈 등록」 and draws on when the key is unset", async () => {
  const { r, node } = await switchOf();
  const register = r.byTestID("register-open")[0];
  const row = walk(r.root).find((n) => n.children.includes(node));
  assert.ok(row?.children.includes(register), "same row as 이슈 등록");
  assert.equal(node.attrs["aria-selected"], "true", "on");
  assert.equal(node.disabled, false);
  const off = await switchOf({ settings: settings({ values: { autoParallel: false } }) });
  assert.equal(off.node.attrs["aria-selected"], "false", "stored false draws off");
  const on = await switchOf({ settings: settings({ values: { autoParallel: true } }) });
  assert.equal(on.node.attrs["aria-selected"], "true");
});

test("C249 (R128): a press saves the read keys with autoParallel flipped, against the read revision", async () => {
  const { r, node } = await switchOf({ settings: settings({ values: { harnessRoot: "/h", paseoCli: "paseo" } }) });
  r.press(node);
  assert.deepEqual(r.calls.saves, [{ values: { harnessRoot: "/h", paseoCli: "paseo", autoParallel: false }, revision: "7" }]);
  const off = await switchOf({ settings: settings({ values: { harnessRoot: "/h", autoParallel: false } }) });
  off.r.press(off.node);
  assert.deepEqual(off.r.calls.saves, [{ values: { harnessRoot: "/h", autoParallel: true }, revision: "7" }]);
});

test("C249 (R128): loading, error, invalid and saving close the switch", async () => {
  for (const state of [{ status: "loading" }, { status: "error", error: "x" }, { status: "invalid", error: "x", revision: "7" }, { saving: true }]) {
    const { node } = await switchOf({ settings: state });
    assert.equal(node.disabled, true, JSON.stringify(state));
  }
});

test("C249 (R128): a failed save shows 「자동 병렬 저장 실패 — 다시 누르기」; none otherwise", async () => {
  const text = "자동 병렬 저장 실패 — 다시 누르기";
  assert.ok(!(await draw()).html.includes(text), "no warning on a clean state");
  const failed = await draw({ settings: settings({ saveError: "boom" }) });
  assert.ok(failed.html.includes(text), "saveError shows the line");
  const warn = failed.byTestID("warn").filter((n) => n.text === text);
  assert.equal(warn.length, 1);
  // The `false` return is the toggle logic's answer: the component maps it to the same line through its state.
  const { toggleAutoParallel } = await import("../client/logic/auto-parallel");
  assert.equal(await toggleAutoParallel({ status: "ready", values: {}, revision: "1", saving: false, saveError: null, save: async () => false }), false);
});

test("C255 (R128): a save that answers false shows the failure line, one that answers true does not", async () => {
  const { pressAutoParallel } = await import("../client/logic/auto-parallel");
  const state = (save: () => Promise<boolean>) => ({ status: "ready" as const, values: {}, revision: "1", saving: false, saveError: null, save });
  const trace = async (ok: boolean) => {
    const seen: boolean[] = [];
    await pressAutoParallel(state(async () => ok), (failed) => void seen.push(failed));
    return seen;
  };
  assert.deepEqual(await trace(false), [false, true], "false: the line is cleared, then shown");
  assert.deepEqual(await trace(true), [false, false], "true: never shown");
  // Through the render seam: the press runs the component's own handler with the seam's save answering false.
  const { r, node } = await switchOf({ saveResult: false });
  r.press(node);
  assert.equal(r.calls.saves.length, 1, "the press saved once");
  await new Promise((done) => setImmediate(done));
});

test("C249 (R128·C85): fixed text is at most 12 chars and the icon comes from the icons table", async () => {
  const { node } = await switchOf();
  const texts = walk(node).filter((n) => n.type === "Text");
  assert.deepEqual(texts.map((t) => t.text), ["자동 병렬"]);
  for (const t of texts) assert.ok(chars(t.text) <= 12);
  const icon = walk(node).filter((n) => n.type === "Icon");
  assert.deepEqual(icon.map((i) => i.attrs["data-icon"]), [OVERVIEW_ICON.autoParallel.icon]);
  assert.ok(ICON_NAMES.includes(OVERVIEW_ICON.autoParallel.icon));
});

test("C250 (R128·R123): the switch's client imports stay inside the allowlist (tests/client-imports.test.ts runs it over client/**)", () => {
  const source = readFileSync(join(HERE, "..", "client", "overview.tsx"), "utf8");
  assert.match(source, /import \{[^}]*\buseSettings\b[^}]*\} from "@getpaseo\/plugin\/client";/);
});
