import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { NotImplementedError } from "../shared/not-implemented";
import { HERE, PLUGIN_DIR, runExpectedFailure } from "./helpers";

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

// The wrapper itself, end to end: a child `tsx --test` run on a temp file whose one test is wrapped in expectedFailure.

function runWrapped(body: string, runxfail: boolean): { ok: boolean; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "relay-xfail-"));
  try {
    const file = join(dir, "case.test.ts");
    writeFileSync(file, `import assert from "node:assert/strict";
import { NotImplementedError } from ${JSON.stringify(join(PLUGIN_DIR, "shared", "not-implemented.ts"))};
import { expectedFailure } from ${JSON.stringify(join(HERE, "helpers.ts"))};
expectedFailure("C0 case", async () => { ${body} });
`);
    const env = { ...process.env };
    delete env.RELAY_T0_RUNXFAIL;
    delete env.NODE_TEST_CONTEXT; // else the child reports into this run and always exits 0
    if (runxfail) env.RELAY_T0_RUNXFAIL = "1";
    const run = spawnSync(join(PLUGIN_DIR, "node_modules", ".bin", "tsx"), ["--test", file], { cwd: PLUGIN_DIR, env, encoding: "utf8" });
    return { ok: run.status === 0, out: run.stdout + run.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("T0 marker end to end: right reasons pass, other errors and completion fail, RELAY_T0_RUNXFAIL=1 unmarks", () => {
  assert.equal(runWrapped("assert.equal(1, 2);", false).ok, true, "AssertionError passes");
  assert.equal(runWrapped('throw new NotImplementedError("C0");', false).ok, true, "NotImplementedError passes");
  assert.equal(runWrapped('throw new TypeError("boom");', false).ok, false, "another error fails");
  const done = runWrapped("", false);
  assert.equal(done.ok, false, "completing fails");
  assert.match(done.out, /C0 case: now passes — remove marker/);
  assert.equal(runWrapped("assert.equal(1, 2);", true).ok, false, "RELAY_T0_RUNXFAIL=1 registers the plain test, so the assertion fails");
  assert.equal(runWrapped("", true).ok, true, "and a body that completes passes unmarked");
});
