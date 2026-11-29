import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { validateConfig } from "../server/config";
import { harnessRoot, MIN, viaRegistry } from "./helpers";
import { RegisterWorld, setupRegister } from "./register-world";
import { NOW, ServiceWorld, epicIssue, progressLog, setupService, sid, type WSession } from "./service-world";

// 2026-11-30 revision 「프로젝트 저장소·초기 로딩」: C109–C110 (R59 repository list) and C115–C116 (R64·R65 parallel reads).

const origin = (url: string) => `[core]\n\trepositoryformatversion = 0\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;

/** A harness root with `project/<name>/`: a string is that directory's `.git/config`, "git-file" makes `.git` a file, "no-git" leaves it out. */
function projectRoot(dirs: Record<string, string | "git-file" | "no-git">): string {
  const root = harnessRoot();
  for (const [name, form] of Object.entries(dirs)) {
    const dir = join(root, "project", name);
    mkdirSync(dir, { recursive: true });
    if (form === "git-file") writeFileSync(join(dir, ".git"), "gitdir: /elsewhere\n");
    else if (form !== "no-git") {
      mkdirSync(join(dir, ".git"), { recursive: true });
      writeFileSync(join(dir, ".git", "config"), form);
    }
  }
  return root;
}

const repositories = (settings: Record<string, unknown>) => {
  const config = validateConfig(viaRegistry({ paseoCli: "paseo", ...settings }));
  return config.repositories.ok ? { repos: config.repositories.value, projects: Object.fromEntries(config.projects) } : { error: config.repositories.detail };
};

// ---- C109 (R59): discovery, as a pure function of the files ----

test("C109 (R59): https and ssh origins are read; dot dirs, a .git file, no origin, a non-GitHub URL and a non-REPO name are skipped; directory-name order after the settings", () => {
  const root = projectRoot({
    zeta: origin("git@github.com:o/zeta.git"),
    alpha: origin("https://github.com/o/alpha.git"),
    beta: origin("https://github.com/o/beta"),
    ".worktrees": origin("https://github.com/o/hidden.git"),
    worktree: "git-file",
    plain: "no-git",
    "no-origin": `[core]\n\tbare = false\n[remote "upstream"]\n\turl = https://github.com/o/upstream.git\n`,
    gitlab: origin("https://gitlab.com/o/gitlab.git"),
    odd: origin("https://github.com/-o/odd.git"),
    deep: origin("https://github.com/o/deep/extra.git"),
  });
  writeFileSync(join(root, "project", "file-not-dir"), "x");
  assert.deepEqual(repositories({ harnessRoot: root, repositories: ["x/first"] }), {
    repos: ["x/first", "o/alpha", "o/beta", "o/zeta"],
    projects: { "o/alpha": "alpha", "o/beta": "beta", "o/zeta": "zeta" },
  });
});

test("C109 (R59·R76): a repository already in the section stays once, in its place, with the first directory's name", () => {
  const root = projectRoot({ a: origin("https://github.com/o/r.git"), b: origin("https://github.com/o/b.git"), c: origin("git@github.com:o/b.git") });
  // Before the 2026-11-30 GHE revision a section (then settings) repository had project null; R76 names it.
  assert.deepEqual(repositories({ harnessRoot: root, repositories: ["o/r"] }), { repos: ["o/r", "o/b"], projects: { "o/r": "a", "o/b": "b" } });
});

test("C109 (R59·D99): the union is cut at 20 — the settings stay, the later project repositories drop", () => {
  const dirs: Record<string, string> = {};
  for (let i = 0; i < 25; i++) dirs[`p${String(i).padStart(2, "0")}`] = origin(`https://github.com/o/p${i}.git`);
  const root = projectRoot(dirs);
  const settings = ["s/1", "s/2", "s/3"];
  const out = repositories({ harnessRoot: root, repositories: settings });
  assert.ok(out.repos);
  assert.equal(out.repos.length, 20);
  assert.deepEqual(out.repos.slice(0, 3), settings);
  assert.deepEqual(out.repos.slice(3), Array.from({ length: 17 }, (_, i) => `o/p${i}`));
});

test("C109 (R59·R74): a bad harnessRoot makes the list 「설정 필요」; bad section rows are 「설정 필요」 even with project repositories; no row is fine", () => {
  const root = projectRoot({ alpha: origin("https://github.com/o/alpha.git") });
  // Before the 2026-11-30 GHE revision a bad harnessRoot kept the settings list; there is no REGISTRY.md to read now.
  assert.ok("error" in repositories({ harnessRoot: "relative/path", repositories: ["o/r"] }));
  assert.ok("error" in repositories({ repositories: ["o/r"] }));
  for (const bad of [["not a repo"], ["o/r", "o/r"]]) {
    const out = repositories({ harnessRoot: root, repositories: bad });
    assert.ok("error" in out, `${JSON.stringify(bad)}: 설정 필요`);
  }
  // R74 ①: no explicit repository is a normal state (before the revision an empty list was 「설정 필요」).
  assert.deepEqual(repositories({ harnessRoot: root, repositories: [] }), { repos: ["o/alpha"], projects: { "o/alpha": "alpha" } });
});

// ---- C110 (R59·D96): the list reaches the overview, the epic detail and the register preview ----

const PROJECT_REPO = "o/alpha";

function multiWorld() {
  const w = new ServiceWorld();
  w.byRepo = {
    "o/r": [epicIssue(1, "## 태스크\n- [ ] T1 하나\n")],
    [PROJECT_REPO]: [epicIssue(2, "## 태스크\n- [ ] T1 하나\n", { url: `https://github.com/${PROJECT_REPO}/issues/2` })],
  };
  w.sessions = [];
  return w;
}

test("C110 (R59): a project repository is in the overview's repos with its directory name and its card shows; the section one has project null", async () => {
  const root = projectRoot({ alpha: origin(`https://github.com/${PROJECT_REPO}.git`) });
  const t = setupService(multiWorld(), { harnessRoot: root });
  const out = await t.service.overview();
  assert.ok(out.repos.state === "fresh");
  assert.deepEqual(out.repos.value.map((r) => [r.repo, r.project]), [["o/r", null], [PROJECT_REPO, "alpha"]]);
  assert.deepEqual(out.cards.map((c) => `${c.repo}#${c.number}`).sort(), ["o/alpha#2", "o/r#1"]);
});

test("C110 (R59·D96·R81): the project repository's epic detail is not blanked as 「관제 저장소에 없는 저장소」; an outside repository still is", async () => {
  const root = projectRoot({ alpha: origin(`https://github.com/${PROJECT_REPO}.git`) });
  const t = setupService(multiWorld(), { harnessRoot: root });
  const inside = await t.service.epic({ repo: PROJECT_REPO, issue: 2 });
  assert.equal(inside.epic.state, "fresh", JSON.stringify(inside.epic));
  const outside = await t.service.epic({ repo: "x/y", issue: 2 });
  assert.ok(outside.epic.state === "unknown" && outside.epic.detail === "관제 저장소에 없는 저장소", JSON.stringify(outside.epic));
  const overview = await t.service.overview();
  assert.ok(overview.repos.state === "fresh" && !overview.repos.value.some((r) => r.repo === "x/y"), "an outside repository is not in the overview");
});

test("C110 (R59): the register preview of a project repository passes row 1; an outside repository is still settings", async () => {
  const root = projectRoot({ alpha: origin(`https://github.com/${PROJECT_REPO}.git`) });
  const s = setupRegister(new RegisterWorld(), root);
  const inside = await s.control.registerPreview({ repo: PROJECT_REPO, issue: 43 });
  assert.notEqual(inside.blocked, "settings");
  assert.equal(inside.blocked, null, JSON.stringify(inside));
  const outside = await s.control.registerPreview({ repo: "x/y", issue: 43 });
  assert.equal(outside.blocked, "settings");
});

// ---- C115 (R64): the overview reads repositories and cards at once ----

const DELAY_MS = 30;
const REPOS3 = ["o/a", "o/b", "o/c"];

function wideWorld() {
  const w = new ServiceWorld();
  w.byRepo = {};
  w.sessions = [];
  let n = 0;
  for (const repo of REPOS3) {
    w.byRepo[repo] = [];
    for (let k = 0; k < 2; k++) {
      n++;
      const epic = `${repo}#${n}`;
      w.byRepo[repo].push(epicIssue(n, "## 태스크\n- [x] T1 하나\n- [ ] T2 둘\n", {
        url: `https://github.com/${repo}/issues/${n}`, comments: [progressLog("T2 둘", new Date(NOW - 5 * MIN).toISOString())],
      }));
      const first: WSession = { id: sid(n * 10), epic, alive: false, created: NOW - 60 * MIN };
      w.sessions.push(first, { id: sid(n * 10 + 1), epic, from: first.id, alive: n % 2 === 0, created: NOW - 30 * MIN });
    }
  }
  return w;
}

async function timedOverview(serial: boolean) {
  const t = setupService(wideWorld(), { repositories: REPOS3, trustedLogins: Object.fromEntries(REPOS3.map((r) => [r, ["nohdol97"]])) }, { delayMs: () => DELAY_MS, serial });
  const started = performance.now();
  const out = await t.service.overview();
  return { t, out, ms: performance.now() - started };
}

test("C115 (R64): 3 repositories × 2 cards finish in under half the one-at-a-time time, with the same answer, at most 4 inspects at once, and the same cycleCost", async (ctx) => {
  const serial = await timedOverview(true);
  const parallel = await timedOverview(false);
  ctx.diagnostic(`parallel ${parallel.ms.toFixed(0)} ms, one-at-a-time ${serial.ms.toFixed(0)} ms, inspects at once ${parallel.t.inspect.max}`);
  assert.ok(parallel.ms < serial.ms / 2, `parallel ${parallel.ms.toFixed(0)} ms vs one-at-a-time ${serial.ms.toFixed(0)} ms`);
  assert.deepEqual(parallel.out, serial.out, "the same answer: repos order and card order");
  assert.ok(parallel.out.repos.state === "fresh");
  assert.deepEqual(parallel.out.repos.value.map((r) => r.repo), REPOS3);
  assert.equal(parallel.out.cards.length, 6);
  assert.ok(parallel.t.inspect.max <= 4, `inspects at once: ${parallel.t.inspect.max}`);
  assert.ok(parallel.t.inspect.max > 1, `the cards overlap (${parallel.t.inspect.max})`);
  // cycleCost = 3 × (1 issue list + 1 pr list + 2 issue view) = 12 → githubTtlMs 43.2 s: reused at 43 s, read again after.
  for (const { t } of [serial, parallel]) {
    assert.equal(t.count("issue list"), 3);
    t.tick(43_000);
    await t.service.overview({ wait: true });
    assert.equal(t.count("issue list"), 3, "43 s later the lists are reused");
    t.tick(1_000);
    await t.service.overview({ wait: true });
    assert.equal(t.count("issue list"), 6, "44 s later they are read again");
  }
});

test("C115 (R64): inside one repository the cards are built at once — 1 repository × 4 one-session chains run their inspects together", async () => {
  const w = new ServiceWorld();
  w.byRepo = { "o/a": [] };
  w.sessions = [];
  for (let n = 1; n <= 4; n++) {
    w.byRepo["o/a"].push(epicIssue(n, "## 태스크\n- [ ] T1 하나\n", { url: `https://github.com/o/a/issues/${n}` }));
    w.sessions.push({ id: sid(n * 10), epic: `o/a#${n}`, alive: false, created: NOW - 60 * MIN });
  }
  const t = setupService(w, { repositories: ["o/a"], trustedLogins: { "o/a": ["nohdol97"] } }, { delayMs: () => DELAY_MS, serial: false });
  const out = await t.service.overview();
  assert.equal(out.cards.length, 4);
  // One member per chain: a card-by-card build never has two inspects running.
  assert.ok(t.inspect.max > 1, `inspects at once: ${t.inspect.max}`);
  assert.ok(t.inspect.max <= 4, `inspects at once: ${t.inspect.max}`);
});

// ---- C116 (R65): the epic detail starts its GitHub reads with the chain ----

async function epicRun(serial: boolean, author: string) {
  const w = wideWorld();
  for (const list of Object.values(w.byRepo!)) for (const i of list) i.author = { login: author, is_bot: false };
  const t = setupService(w, { repositories: REPOS3 }, {
    delayMs: (command, args) => (command === "gh" ? 10 : args[0] === "inspect" ? 60 : 10), serial,
  });
  const out = await t.service.epic({ repo: "o/a", issue: 1 });
  return { t, out };
}

for (const [name, author] of [["a trusted author", "nohdol97"], ["an author outside the trusted list", "stranger"]] as const) {
  test(`C116 (R65): with ${name}, gh issue view, pr list and issue list start before the chain's last inspect ends, and the answer is the one-at-a-time one`, async () => {
    const { t, out } = await epicRun(false, author);
    const ev = t.events;
    const lastInspectEnd = Math.max(...ev.flatMap((e, i) => (e.kind === "end" && e.args[0] === "inspect" ? [i] : [])));
    for (const verb of ["issue view", "pr list", "issue list"]) {
      const start = ev.findIndex((e) => e.kind === "start" && `${e.args[0]} ${e.args[1]}` === verb);
      assert.ok(start !== -1 && start < lastInspectEnd, `${verb} starts (${start}) before the last inspect ends (${lastInspectEnd})`);
    }
    const reference = await epicRun(true, author);
    assert.deepEqual(out, reference.out);
    if (author !== "nohdol97") assert.ok(out.prs.state === "unknown" && out.parallel.state === "unknown", "PRs and the verdict stay blank");
  });
}
