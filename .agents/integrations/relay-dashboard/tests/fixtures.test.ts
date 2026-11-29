import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { epicLabel } from "../server/epic-label";
import { HERE } from "./helpers";

const FIXTURES = join(HERE, "fixtures");

test("C9: epicLabel matches the shared fixture the Python epic_label() passes, hex only", () => {
  const { cases } = JSON.parse(readFileSync(join(FIXTURES, "epic-label-encoding.json"), "utf8"));
  assert.ok(cases.length >= 3);
  for (const { epic, hex } of cases) {
    const got = epicLabel(epic);
    assert.equal(got, hex, epic);
    assert.match(got, /^[0-9a-f]+$/);
  }
});

test("C34: every measured paseo/gh/helper fixture names the command it came from and the date", () => {
  const measured = readdirSync(FIXTURES).filter((n) => /^(paseo|gh|session-handoff)-.*\.json$/.test(n));
  assert.ok(measured.length >= 6, `measured fixtures: ${measured}`);
  for (const name of measured) {
    const { _source: source } = JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
    const tool = name.startsWith("session-handoff") ? "python3 .agents/hooks/session-handoff.py " : `${name.split("-")[0]} `;
    assert.ok(typeof source?.command === "string" && source.command.startsWith(tool), `${name}: command`);
    assert.match(source.measuredAt, /^\d{4}-\d{2}-\d{2}$/, `${name}: measuredAt`);
  }
});

test("C34: every fixture file carries a _source", () => {
  for (const name of readdirSync(FIXTURES).filter((n) => n.endsWith(".json"))) {
    assert.ok(JSON.parse(readFileSync(join(FIXTURES, name), "utf8"))._source, name);
  }
});
