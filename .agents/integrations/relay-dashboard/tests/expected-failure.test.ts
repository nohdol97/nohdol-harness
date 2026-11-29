import assert from "node:assert/strict";
import { test } from "node:test";
import { NotImplementedError } from "../shared/not-implemented";
import { runExpectedFailure } from "./helpers";

// Guards the T0 marker itself (ADR 067): only the two right reasons count as an expected failure.

test("T0 marker: an assertion failure or a stub's NotImplementedError is an expected failure", async () => {
  await runExpectedFailure("C0 assertion", () => assert.equal(1, 2));
  await runExpectedFailure("C0 stub", async () => {
    throw new NotImplementedError("C0");
  });
});

test("T0 marker: any other error is rethrown unchanged", async () => {
  const other = new TypeError("cannot read fixture");
  await assert.rejects(runExpectedFailure("C0 other", () => {
    throw other;
  }), (e) => e === other);
});

test("T0 marker: a body that completes fails with the remove-marker message", async () => {
  await assert.rejects(runExpectedFailure("C0 passes", () => {}), (e) =>
    e instanceof assert.AssertionError && e.message === "C0 passes: now passes — remove marker");
});

test("T0 marker: NotImplementedError names the criterion", () => {
  const e = new NotImplementedError("C23");
  assert.equal(e.name, "NotImplementedError");
  assert.equal(e.message, "not implemented: C23");
  assert.ok(e instanceof Error);
});
