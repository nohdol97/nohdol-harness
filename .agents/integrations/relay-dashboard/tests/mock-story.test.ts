import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { epicRpc, overviewRpc } from "../shared/contracts";
import { HERE } from "./helpers";

// Mockup #30 as corrected by R23 (C21, D27): one consistent after-task story in contract shape.

const FIXTURE = join(HERE, "fixtures", "mock-epic-30.json");
const AFTER_TASK = "현재 태스크 뒤 멈춤";

test("C21 mock epic #30 tells one after-task story", () => {
  assert.ok(existsSync(FIXTURE), "tests/fixtures/mock-epic-30.json exists");
  const file = JSON.parse(readFileSync(FIXTURE, "utf8"));
  assert.ok(file._source, "_source");
  const overview = overviewRpc.output.parse(file.data.overview);
  const epic = epicRpc.output.parse(file.data.epic);

  assert.ok(epic.epic.state !== "unknown", "epic detail read");
  const detail = epic.epic.value;
  assert.deepEqual(detail.tasks.map((t) => t.id), ["T1", "T2", "T3", "T4", "T5", "T6"]);

  const card = overview.cards.find((c) => c.repo === epic.repo && c.number === epic.number);
  assert.ok(card, "overview card for the epic");
  assert.ok(card.state.state !== "unknown" && card.state.value === `종료 · ${AFTER_TASK}`, "card state");
  assert.ok(epic.state.state !== "unknown" && epic.state.value === `종료 · ${AFTER_TASK}`, "epic state");

  assert.ok(epic.chain.state !== "unknown", "chain read");
  const nodes = epic.chain.value.nodes;
  assert.ok(nodes.length > 0);
  assert.equal(nodes.at(-1)!.reason, AFTER_TASK);

  const [latest] = detail.logs;
  assert.ok(latest, "a progress log");
  assert.ok(latest.blocked?.includes(AFTER_TASK), "latest log blocked");
  const firstOpen = detail.tasks.find((t) => !t.done);
  assert.equal(firstOpen?.id, "T4");
  assert.ok(detail.latestNext?.startsWith("T4"), `latest next: ${detail.latestNext}`);
  assert.ok(card.latestNext?.startsWith("T4"), "card next");
});
