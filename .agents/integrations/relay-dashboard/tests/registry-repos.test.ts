import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { originRepo, readRegistry, validateConfig } from "../server/config";
import { epicLabel } from "../server/epic-label";
import { controlArgv, createExecutor, readArgv } from "../server/executor";
import { REPO } from "../shared/patterns";
import { relaySettings } from "../shared/settings";
import { HERE, PLUGIN_DIR, fakeRunner, harnessRoot, registryText, writeRegistry } from "./helpers";
import { ServiceWorld, epicIssue, setupService } from "./service-world";

// 2026-11-30 revision 「관제 저장소·GHE」: C131–C141 (R74–R81, revised R59·R68).

const DETAIL = "REGISTRY.md 「관제 저장소」";
const GHE = "ghe.example.com/team/app";
const origin = (url: string) => `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n`;

/** A harness root with `REGISTRY.md` text (none when null) and `project/<name>/.git/config` origins. */
function rootWith(registry: string | null, projects: Record<string, string> = {}): string {
  const root = harnessRoot();
  if (registry !== null) writeRegistry(root, registry);
  for (const [name, url] of Object.entries(projects)) {
    mkdirSync(join(root, "project", name, ".git"), { recursive: true });
    writeFileSync(join(root, "project", name, ".git", "config"), origin(url));
  }
  return root;
}

const list = (root: string, extra: Record<string, unknown> = {}) => {
  const config = validateConfig({ harnessRoot: root, paseoCli: "paseo", ...extra });
  return config.repositories.ok
    ? { repos: config.repositories.value, projects: Object.fromEntries(config.projects) }
    : { error: config.repositories.detail };
};

// ---- C131 (R74): the section's table, read as a pure function of the file ----

const C131_REGISTRY = [
  "## 경량 모델 (tier-gate)",
  "",
  "| 저장소 | 신뢰 로그인 |",
  "|---|---|",
  "| before/section | |",
  "",
  "## 관제 저장소 (이어달리기 관제 플러그인이 읽는다)",
  "",
  "> 설명 인용문은 읽지 않는다. | `quote/row` | |",
  "",
  "| 저장소 | 신뢰 로그인 |",
  "|:---|---:|",
  "| `z/first` | |",
  "| a/second | - |",
  `| \`${GHE}\` | — |`,
  "| b/fourth | `a`, b |",
  "",
  "| 저장소 | 신뢰 로그인 |",
  "|---|---|",
  "| second/table | |",
  "",
  "### 하위 제목",
  "",
  "## 다른 절",
  "",
  "| 저장소 | 신뢰 로그인 |",
  "|---|---|",
  "| next/section | |",
  "",
].join("\n");

test("C131 (R74): the section under a heading with a note — header and separator rows, backticked repositories, the four login cells; no quote, no second table, no next section", () => {
  const root = rootWith(C131_REGISTRY);
  const rows = readRegistry(root);
  assert.ok(rows.ok, JSON.stringify(rows));
  assert.deepEqual(rows.value.map((r) => [r.repo, r.logins]), [
    ["z/first", { ok: true, value: [] }],
    ["a/second", { ok: true, value: [] }],
    [GHE, { ok: true, value: [] }],
    ["b/fourth", { ok: true, value: ["a", "b"] }],
  ]);
  assert.deepEqual(list(root).repos, ["z/first", "a/second", GHE, "b/fourth"], "row order is list order");
  const config = validateConfig({ harnessRoot: root });
  assert.deepEqual(config.trustedLogins("b/fourth"), { ok: true, value: ["a", "b"] });
  assert.deepEqual(config.trustedLogins("z/first"), { ok: true, value: [] });
});

test("C131 (R74): the heading is `## 관제 저장소` alone or followed by a space; other headings are not the section", () => {
  const rows = (heading: string) => list(rootWith(registryText([{ repo: "o/r" }], heading))).repos;
  assert.deepEqual(rows("## 관제 저장소"), ["o/r"]);
  assert.deepEqual(rows("## 관제 저장소 (덧말)"), ["o/r"]);
  for (const other of ["## 관제 저장소들", "### 관제 저장소", "# 관제 저장소", "## 다른 관제 저장소"]) assert.deepEqual(rows(other), [], other);
});

test("C131 (R74): a section without a table does not read the next section's table, nor one past a `#` heading", () => {
  for (const next of ["## 다른 절", "# 다른 문서"]) {
    const root = rootWith(`## 관제 저장소\n\n> 아직 없음\n\n${next}\n\n| 저장소 | 신뢰 로그인 |\n|---|---|\n| next/section | |\n`);
    assert.deepEqual(list(root).repos, [], next);
  }
  const deeper = rootWith("## 관제 저장소\n\n### 하위 제목\n\n| 저장소 | 신뢰 로그인 |\n|---|---|\n| o/under-h3 | |\n");
  assert.deepEqual(list(deeper).repos, ["o/under-h3"], "a ### heading does not end the section");
});

// ---- C132 (R74 ①): no file, no section, an empty table — a normal state with no explicit repository ----

test("C132 (R74 ①): no REGISTRY.md, no section and an empty table each give 0 explicit repositories plus the project ones", () => {
  const cases: [string, string | null][] = [
    ["no file", null],
    ["no section", "## 경량 모델\n\n- **haiku**\n"],
    ["empty table", "## 관제 저장소\n\n| 저장소 | 신뢰 로그인 |\n|---|---|\n"],
    ["no table", "## 관제 저장소\n\n> 아직 없음\n"],
  ];
  for (const [name, text] of cases) {
    assert.deepEqual(list(rootWith(text, { alpha: "https://github.com/o/alpha.git" })), { repos: ["o/alpha"], projects: { "o/alpha": "alpha" } }, name);
    assert.deepEqual(list(rootWith(text)), { repos: [], projects: {} }, `${name}, no project`);
  }
});

test("C132 (R74 ①): with no repository at all the mock overview has repos [] and no card, without error and without a gh command", async () => {
  for (const text of [null, "## 관제 저장소\n\n| 저장소 | 신뢰 로그인 |\n|---|---|\n"]) {
    const root = rootWith(text);
    const t = setupService(new ServiceWorld(), { harnessRoot: root, repositories: undefined });
    const out = await t.service.overview();
    assert.ok(out.repos.state === "fresh", JSON.stringify(out.repos));
    assert.deepEqual(out.repos.value, []);
    assert.deepEqual(out.cards, []);
    assert.equal(t.started.filter((a) => ["issue", "repo", "pr", "label"].includes(a[0])).length, 0, "no gh command");
  }
});

// ---- C133 (R74 ②·③): a wrong row blanks the whole list, a wrong login only its repository ----

test("C133 (R74 ②): a wrong repository cell, duplicates, 21 rows, a row without the second cell, a directory or an over-1-MiB file — the whole list is 「설정 필요」 and no project repository is added", () => {
  const big = registryText([{ repo: "o/r" }]) + "x".repeat(1024 * 1024);
  const UNREADABLE = "REGISTRY.md를 읽지 못함";
  const cases: [string, (root: string) => void, string][] = [
    ["wrong repository cell", (r) => writeRegistry(r, registryText([{ repo: "o/r" }, { repo: "not a repo" }])), "저장소 칸은"],
    ["case-only duplicate", (r) => writeRegistry(r, registryText([{ repo: "o/r" }, { repo: "O/R" }])), "같은 저장소가 두 번"],
    ["github.com/ duplicate", (r) => writeRegistry(r, registryText([{ repo: "github.com/o/r" }, { repo: "o/r" }])), "같은 저장소가 두 번"],
    ["21 rows", (r) => writeRegistry(r, registryText(Array.from({ length: 21 }, (_, i) => ({ repo: `o/r${i}` })))), "최대 20개"],
    ["row without the second cell", (r) => writeRegistry(r, "## 관제 저장소\n\n| 저장소 | 신뢰 로그인 |\n|---|---|\n| o/r | |\n| o/s |\n"), "2칸"],
    ["REGISTRY.md is a directory", (r) => mkdirSync(join(r, "REGISTRY.md")), UNREADABLE],
    ["over 1 MiB", (r) => writeFileSync(join(r, "REGISTRY.md"), big), UNREADABLE],
    ["not UTF-8", (r) => writeFileSync(join(r, "REGISTRY.md"), Buffer.concat([Buffer.from(registryText([{ repo: "o/r" }])), Buffer.from([0xff, 0xfe])])), UNREADABLE],
  ];
  for (const [name, make, why] of cases) {
    const root = rootWith(null, { alpha: "https://github.com/o/alpha.git" });
    make(root);
    const out = list(root);
    assert.ok("error" in out && out.error!.includes(DETAIL) && out.error!.includes(why), `${name}: ${JSON.stringify(out)}`);
  }
  const exactly20 = rootWith(registryText(Array.from({ length: 20 }, (_, i) => ({ repo: `o/r${i}` }))));
  assert.equal(list(exactly20).repos?.length, 20, "20 rows are fine");
});

test("C133 (R74 ②): a FIFO at REGISTRY.md is 「설정 필요」 at once, not a blocked read", () => {
  const root = rootWith(null);
  execFileSync("mkfifo", [join(root, "REGISTRY.md")]);
  // In a child with a deadline: a read that blocks on the FIFO would hang this process.
  const script = `import { validateConfig } from ${JSON.stringify(join(PLUGIN_DIR, "server/config.ts"))};\n`
    + `const c = validateConfig({ harnessRoot: ${JSON.stringify(root)} });\nprocess.stdout.write(JSON.stringify(c.repositories));\n`;
  const out = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { cwd: PLUGIN_DIR, encoding: "utf8", timeout: 10_000 });
  assert.equal(out.signal, null, "the read did not block");
  const repositories = JSON.parse(out.stdout);
  assert.ok(!repositories.ok && repositories.detail.includes(DETAIL), out.stdout + out.stderr);
});

test("C133 (R74 ②): an unreadable REGISTRY.md (no read permission) is 「설정 필요」", () => {
  const root = rootWith(registryText([{ repo: "o/r" }]));
  chmodSync(join(root, "REGISTRY.md"), 0o000);
  try {
    const out = list(root);
    assert.ok("error" in out && out.error!.includes(DETAIL), JSON.stringify(out));
  } finally {
    chmodSync(join(root, "REGISTRY.md"), 0o644);
  }
});

test("C133 (R74 ③): a login cell holding `not a login!` blanks only that repository; the others are read", () => {
  const root = rootWith(registryText([{ repo: "o/bad", logins: "good, not a login!" }, { repo: "o/good", logins: "`nohdol97`" }]));
  const config = validateConfig({ harnessRoot: root });
  assert.ok(config.repositories.ok);
  assert.deepEqual(config.repositories.value, ["o/bad", "o/good"]);
  const bad = config.trustedLogins("o/bad");
  assert.ok(!bad.ok && bad.detail.includes(DETAIL), JSON.stringify(bad));
  assert.deepEqual(config.trustedLogins("o/good"), { ok: true, value: ["nohdol97"] });
});

// ---- C134 (R77): two settings keys; leftovers are ignored ----

test("C134 (R77): the settings schema has exactly harnessRoot, paseoCli and autoParallel (R3·R127), and leftover repositories/trustedLogins change nothing", () => {
  const schema = relaySettings.schema as unknown as z.ZodObject<z.ZodRawShape>;
  assert.deepEqual(Object.keys(schema.shape).sort(), ["autoParallel", "harnessRoot", "paseoCli"]);
  const leftovers = { repositories: ["o/settings-only"], trustedLogins: { "o/r": ["stranger"], "o/settings-only": ["x"] } };
  assert.equal(relaySettings.schema.safeParse({ harnessRoot: "/h", ...leftovers }).success, true, "an old settings file is not an error");
  const root = rootWith(registryText([{ repo: "o/r", logins: "nohdol97" }]));
  const config = validateConfig({ harnessRoot: root, paseoCli: "paseo", ...leftovers });
  assert.ok(config.repositories.ok);
  assert.deepEqual(config.repositories.value, ["o/r"], "a settings-only repository is not listed");
  assert.deepEqual(config.trustedLogins("o/r"), { ok: true, value: ["nohdol97"] });
});

// ---- C135 (R75): one repository form on both sides ----

const FORMS = JSON.parse(readFileSync(join(HERE, "fixtures", "repo-forms.json"), "utf8")) as { accept: string[]; reject: string[] };

test("C135 (R75): REPO accepts and rejects the shared repo-forms fixture", () => {
  for (const name of ["o/r", "ghe.example.com/o/r", "a-1.b.c/o_x/r.y"]) assert.ok(FORMS.accept.includes(name), name);
  for (const name of ["-o/r", "a/b/c", "-h.x/o/r", ".h.x/o/r", "h-.x/o/r", "h.x/o/r/x", "h.x/-o/r"]) assert.ok(FORMS.reject.includes(name), name);
  for (const name of FORMS.accept) assert.ok(REPO.test(name), `accept ${JSON.stringify(name)}`);
  for (const name of FORMS.reject) assert.ok(!REPO.test(name), `reject ${JSON.stringify(name)}`);
});

test("C135 (R75·D111): a GitHub.com/o/r row is o/r in the list", () => {
  const config = validateConfig({ harnessRoot: rootWith(registryText([{ repo: "GitHub.com/o/r", logins: "a" }])) });
  assert.ok(config.repositories.ok);
  assert.deepEqual(config.repositories.value, ["o/r"]);
  assert.deepEqual(config.trustedLogins("o/r"), { ok: true, value: ["a"] });
});

// ---- C136 (R76·R79): origin URLs ----

test("C136 (R76): originRepo reads the shared origin-urls fixture", () => {
  const { cases } = JSON.parse(readFileSync(join(HERE, "fixtures", "origin-urls.json"), "utf8")) as { cases: { url: string; repo: string | null }[] };
  assert.ok(cases.length >= 10);
  for (const { url, repo } of cases) assert.equal(originRepo(url), repo, JSON.stringify(url));
});

test("C136 (R76·D109): a GHE origin project repository is listed only when a section row has its host (case-insensitive)", () => {
  const projects = { ghe: `https://${GHE}.git`, lab: "https://gitlab.com/o/lab.git", other: "git@ghe.example.com:team/other.git" };
  assert.deepEqual(list(rootWith(null, projects)), { repos: [], projects: {} }, "no row with the host: skipped");
  assert.deepEqual(list(rootWith(registryText([{ repo: "GHE.Example.com/team/listed" }]), projects)), {
    repos: ["GHE.Example.com/team/listed", GHE, "ghe.example.com/team/other"],
    projects: { [GHE]: "ghe", "ghe.example.com/team/other": "other" },
  });
});

test("C136 (R76·D110): a section row that is a project repository keeps its place and logins and gets the directory name (first by name)", () => {
  const root = rootWith(registryText([{ repo: "x/first" }, { repo: GHE, logins: "my-login" }, { repo: "O/Alpha" }]), {
    zeta: `git@${GHE}:team/app.git`, beta: `https://${GHE}.git`, alpha: "https://github.com/o/alpha.git", gamma: "https://github.com/o/gamma.git",
  });
  const config = validateConfig({ harnessRoot: root });
  assert.ok(config.repositories.ok);
  assert.deepEqual(config.repositories.value, ["x/first", GHE, "O/Alpha", "o/gamma"]);
  assert.deepEqual(Object.fromEntries(config.projects), { [GHE]: "beta", "O/Alpha": "alpha", "o/gamma": "gamma" });
  assert.deepEqual(config.trustedLogins(GHE), { ok: true, value: ["my-login"] });
});

test("C136 (R59·D110): the 20 cap keeps the section rows; a row matched by a later project directory still gets its name", () => {
  const rows = Array.from({ length: 19 }, (_, i) => ({ repo: `s/${i}` }));
  const projects: Record<string, string> = { p0: "https://github.com/o/p0.git", p1: "https://github.com/o/p1.git", p2: "https://github.com/s/18.git" };
  const out = list(rootWith(registryText(rows), projects));
  assert.equal(out.repos?.length, 20);
  assert.deepEqual(out.repos?.slice(-2), ["s/18", "o/p0"]);
  assert.deepEqual(out.projects, { "o/p0": "p0", "s/18": "p2" });
});

test("R59: a bad harnessRoot makes the list 「설정 필요」", () => {
  for (const harnessRoot of ["relative/path", "", undefined]) {
    const config = validateConfig({ harnessRoot, paseoCli: "paseo" });
    assert.equal(config.repositories.ok, false, String(harnessRoot));
  }
});

// ---- C137 (R78): the epic label of a GHE repository ----

test("C137 (R78): the shared label fixture holds ghe.example.com/o/r#5 and the TS encoder matches it", () => {
  const { cases } = JSON.parse(readFileSync(join(HERE, "fixtures", "epic-label-encoding.json"), "utf8")) as { cases: { epic: string; hex: string }[] };
  const ghe = cases.find((c) => c.epic === "ghe.example.com/o/r#5");
  assert.ok(ghe);
  assert.equal(epicLabel(ghe.epic), ghe.hex);
  assert.equal(ghe.hex, Buffer.from("ghe.example.com/o/r#5").toString("hex"));
});

// ---- C138 (R75): gh receives the GHE name as one argument and no GH_HOST ----

test("C138 (R75): every gh argv carries the GHE repository as one argument, and the child environment gets no GH_HOST", async () => {
  const tools = { paseoCli: "paseo", harnessRoot: "/h" };
  const argvs = [
    readArgv({ kind: "gh-issue-list", repo: GHE }, tools),
    readArgv({ kind: "gh-issue-view", repo: GHE, issue: 5 }, tools),
    readArgv({ kind: "gh-issue-labels", repo: GHE, issue: 5 }, tools),
    readArgv({ kind: "gh-pr-list", repo: GHE }, tools),
    readArgv({ kind: "gh-repo-owner", repo: GHE }, tools),
    readArgv({ kind: "gh-label-list", repo: GHE }, tools),
    controlArgv({ kind: "gh-create-epic-label", repo: GHE }, tools),
    controlArgv({ kind: "gh-add-epic-label", repo: GHE, issue: 5 }, tools),
  ];
  const at = (args: string[]) => args.indexOf(GHE);
  for (const { command, args } of argvs) {
    assert.equal(command, "gh");
    assert.equal(args.filter((a) => a.includes("ghe.example.com")).length, 1, args.join(" "));
    const i = at(args);
    assert.ok(i > 0 && (["-R", "--repo"].includes(args[i - 1]) || args.slice(0, 2).join(" ") === "repo view"), args.join(" "));
  }
  assert.deepEqual(argvs.map((a) => a.args.slice(0, 2).join(" ")), ["issue list", "issue view", "issue view", "pr list", "repo view", "label list", "label create", "issue edit"]);

  const before = process.env.GH_HOST;
  delete process.env.GH_HOST;
  try {
    const { run, calls } = fakeRunner(() => "[]");
    const exec = createExecutor(run);
    for (const kind of ["gh-issue-list", "gh-pr-list", "gh-repo-owner", "gh-label-list"] as const) await exec({ kind, repo: GHE }, tools);
    await exec({ kind: "gh-issue-view", repo: GHE, issue: 5 }, tools);
    await exec({ kind: "gh-add-epic-label", repo: GHE, issue: 5 }, tools);
    await exec({ kind: "gh-create-epic-label", repo: GHE }, tools);
    assert.equal(calls.length, 7);
    for (const call of calls) assert.equal("GH_HOST" in (call.options.env as NodeJS.ProcessEnv), false);
  } finally {
    if (before !== undefined) process.env.GH_HOST = before;
  }
});

test("C138 (R75): the mock overview shows the card of a section row's GHE repository", async () => {
  const w = new ServiceWorld();
  w.byRepo = { [GHE]: [epicIssue(5, "## 태스크\n- [ ] T1 하나\n", { url: `https://${GHE}/issues/5` })] };
  w.sessions = [];
  const t = setupService(w, { repositories: [GHE] });
  const out = await t.service.overview();
  assert.ok(out.repos.state === "fresh");
  assert.deepEqual(out.repos.value.map((r) => [r.repo, r.read.state]), [[GHE, "fresh"]]);
  assert.deepEqual(out.cards.map((c) => `${c.repo}#${c.number}`), [`${GHE}#5`]);
  assert.ok(t.started.some((a) => a.join(" ") === `repo view ${GHE} --json owner`));
});

// ---- C140 (R81): the epic detail's reasons ----

test("C140 (R81): an outside repository's epic detail says 「관제 저장소에 없는 저장소」 and an untrusted author 「신뢰 로그인 밖의 작성자」", async () => {
  const w = new ServiceWorld();
  w.issues = [epicIssue(1, "## 태스크\n- [ ] T1 하나\n"), epicIssue(2, "## 태스크\n- [ ] T1 하나\n", { author: { login: "stranger", is_bot: false } })];
  w.sessions = [];
  const t = setupService(w);
  const outside = await t.service.epic({ repo: "x/y", issue: 1 });
  assert.ok(outside.epic.state === "unknown" && outside.epic.detail === "관제 저장소에 없는 저장소", JSON.stringify(outside.epic));
  const untrusted = await t.service.epic({ repo: "o/r", issue: 2 });
  assert.ok(untrusted.epic.state === "unknown" && untrusted.epic.detail === "신뢰 로그인 밖의 작성자", JSON.stringify(untrusted.epic));
});

// ---- C141 (R68·R76): the saved overview with another project ----

test("C141 (R68·R76): a saved overview whose repositories are in the same order but one project differs is not served", async () => {
  const root = rootWith(null, { alpha: "https://github.com/o/alpha.git" });
  const w = new ServiceWorld();
  w.byRepo = { "o/r": [epicIssue(1, "## 태스크\n- [ ] T1 하나\n")], "o/alpha": [] };
  w.sessions = [];
  const first = setupService(w, { harnessRoot: root });
  const built = await first.service.overview({ wait: true });
  assert.ok(built.repos.state === "fresh");
  assert.deepEqual(built.repos.value.map((r) => [r.repo, r.project]), [["o/r", null], ["o/alpha", "alpha"]]);
  assert.equal((await setupService(w, { harnessRoot: root }).service.overview()).cached, true, "the same list and projects: served");

  // Same order, but o/r is now a project too (its directory sorts after alpha): only the project differs.
  mkdirSync(join(root, "project", "beta", ".git"), { recursive: true });
  writeFileSync(join(root, "project", "beta", ".git", "config"), origin("https://github.com/o/r.git"));
  const now = validateConfig({ harnessRoot: root });
  assert.ok(now.repositories.ok);
  assert.deepEqual(now.repositories.value, ["o/r", "o/alpha"], "the order is unchanged");
  assert.equal(now.projects.get("o/r"), "beta");
  assert.equal((await setupService(w, { harnessRoot: root }).service.overview()).cached, undefined);
});

// ---- 2026-11-30 review rework: C144–C146 ----

test("C144 (R74): a fenced `## 관제 저장소` example is not the section; the real section after it is read, and a fenced table inside it is skipped", () => {
  const text = [
    "## 예시",
    "",
    "```markdown",
    "## 관제 저장소",
    "",
    "| 저장소 | 신뢰 로그인 |",
    "|---|---|",
    "| fenced/example | |",
    "```",
    "",
    "## 관제 저장소",
    "",
    "  ```",
    "| 저장소 | 신뢰 로그인 |",
    "|---|---|",
    "| fenced/inside | |",
    "  ```",
    "",
    "| 저장소 | 신뢰 로그인 |",
    "|---|---|",
    "| real/row | |",
    "",
  ].join("\n");
  assert.deepEqual(list(rootWith(text)).repos, ["real/row"]);
});

test("C144 (R74): a fence between two tables does not join them — only the first table is read", () => {
  const text = ["## 관제 저장소", "", "| 저장소 | 신뢰 로그인 |", "|---|---|", "| a/b | |", "```", "example", "```", "| 저장소 | 신뢰 로그인 |", "|---|---|", "| c/d | |", ""].join("\n");
  assert.deepEqual(list(rootWith(text)).repos, ["a/b"]);
});

test("C144 (R74 ③): a login of 39 characters is accepted and one of 40 is not", () => {
  const root = rootWith(registryText([{ repo: "o/max", logins: "a".repeat(39) }, { repo: "o/over", logins: "a".repeat(40) }]));
  const config = validateConfig({ harnessRoot: root });
  assert.equal(config.trustedLogins("o/max").ok, true);
  assert.equal(config.trustedLogins("o/over").ok, false);
});

test("C144 (R74 ③): a login with an underscore (handle_shortcode) is accepted; `_x` and `-x` are not", () => {
  const root = rootWith(registryText([{ repo: "o/emu", logins: "handle_shortcode" }, { repo: "o/under", logins: "_x" }, { repo: "o/dash", logins: "-x" }]));
  const config = validateConfig({ harnessRoot: root });
  assert.deepEqual(config.trustedLogins("o/emu"), { ok: true, value: ["handle_shortcode"] });
  assert.equal(config.trustedLogins("o/under").ok, false);
  assert.equal(config.trustedLogins("o/dash").ok, false);
});

test("C144 (R74 ②): a symlink loop at REGISTRY.md makes the list 「설정 필요」 (a stat error other than not-found)", () => {
  const root = rootWith(null, { alpha: "https://github.com/o/alpha.git" });
  symlinkSync(join(root, "REGISTRY.md"), join(root, "REGISTRY.md"));
  const out = list(root);
  assert.ok("error" in out && out.error!.includes(DETAIL), JSON.stringify(out));
});

test("C146 (R76): a row nohdol97/pki and an origin …/nohdol97/PKI.git are one entry with the row's place and logins and project PKI", () => {
  const root = rootWith(registryText([{ repo: "x/first" }, { repo: "nohdol97/pki", logins: "nohdol97" }]), { PKI: "https://github.com/nohdol97/PKI.git" });
  const config = validateConfig({ harnessRoot: root });
  assert.ok(config.repositories.ok);
  assert.deepEqual(config.repositories.value, ["x/first", "nohdol97/pki"]);
  assert.deepEqual(Object.fromEntries(config.projects), { "nohdol97/pki": "PKI" });
  assert.deepEqual(config.trustedLogins("nohdol97/pki"), { ok: true, value: ["nohdol97"] });
});
