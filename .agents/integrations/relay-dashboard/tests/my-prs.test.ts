import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { keys } from "../client/logic/keys";
import { FIRST_VIEW, readLastView, writeLastView } from "../client/logic/last-view";
import { startPreload } from "../client/logic/preload";
import { ALL_PROJECTS, PR_FILTER, PRS_BUDGET_PER_HOUR, prList, prsPollMs, prsQuery, projectOptions, STATE_OPTIONS, type PrFilter } from "../client/logic/prs";
import { rereadNow } from "../client/logic/queries";
import { REFETCH_MS } from "../client/logic/refetch";
import { ACTION_ICON, ICON_NAMES } from "../client/logic/icons";
import { CONTROL_KINDS, createExecutor, READ_KINDS } from "../server/executor";
import { createService, GITHUB_BUDGET_PER_HOUR } from "../server/service";
import { prsRpc, type EpicOutput, type PrsOutput } from "../shared/contracts";
import { repoUrl } from "../client/logic/view";
import { ago, fakeRunner, ghRead, harnessRoot, HERE, MIN, restReply, viaRegistry, type Reply } from "./helpers";
import { renderScreen, type RNode, type Rendered } from "./render/render";
import { THEME } from "./render/theme";

// Spec docs/specs/2026-12-15-relay-my-prs.md: the 「내 PR」 view — MP-C1·C2·C3·C5~C9 (MP-C4 is in index.test.ts).

const NOW = Date.parse("2026-12-15T03:00:00Z");
const REPO = "o/r";
const REPO2 = "o/second";
const STRANGER = "someone-else";

const pr = (repo: string, number: number, extra: Record<string, unknown> = {}) => ({
  number, title: `feat ${number}`, state: "OPEN", url: `https://github.com/${repo}/pull/${number}`, body: "", updatedAt: ago(NOW, number * MIN),
  author: { login: "nohdol97", is_bot: false }, ...extra,
});
const epicIssue = (number: number, login = "nohdol97") => ({
  number, title: `에픽 ${number}`, state: "OPEN", closedAt: null, updatedAt: ago(NOW, MIN), url: `https://github.com/${REPO}/issues/${number}`,
  author: { login, is_bot: false }, body: "## 태스크\n- [ ] T1 하나\n", comments: [],
});

class World {
  prs: Record<string, unknown[]> = { [REPO]: [], [REPO2]: [] };
  issues: Record<string, unknown[]> = { [REPO]: [], [REPO2]: [] };
  /** `<read>:<repo>` ("pulls:o/second" — R161 read names) answers exit 1. */
  failing = new Set<string>();
  route = (command: string, args: string[]): Reply | undefined => {
    const read = command === "gh" ? ghRead(args) : null;
    if (!read) return undefined;
    if (this.failing.has(`${read.verb}:${read.repo}`)) return { exitCode: 1 };
    return restReply(read, { issues: this.issues[read.repo], prs: this.prs[read.repo], owner: "nohdol97" });
  };
}

/** Two repositories: `o/r` with its trusted login written in another case (R74 cell), `o/second` with an empty cell (owner). */
function setup(world = new World(), settings?: Record<string, unknown>) {
  let clock = NOW;
  const { run, calls } = fakeRunner(world.route);
  const root = harnessRoot();
  const service = createService({
    exec: createExecutor(run),
    readSettings: async () => settings ?? viaRegistry({ harnessRoot: root, paseoCli: "paseo", repositories: [REPO, REPO2], trustedLogins: { [REPO]: ["NohDol97"] } }),
    now: () => clock,
  });
  const gh = (verb: string) => calls.filter((c) => c.command === "gh" && ghRead(c.args)?.verb === verb).length;
  return { service, calls, gh, tick: (ms: number) => (clock += ms) };
}

const fresh = <T>(s: { state: string } & Partial<{ value: T }>): T => {
  assert.ok(s.state === "fresh", `expected fresh, got ${JSON.stringify(s).slice(0, 200)}`);
  return s.value as T;
};
type RepoEntry = Extract<PrsOutput["repos"], { state: "fresh" | "stale" }>["value"][number];
type Prs = Extract<RepoEntry["prs"], { state: "fresh" | "stale" }>["value"];

// ---- server: MP-C1·C2·C3 ----

test("MP-C1·C330 (MP-R1·R3·R4·R6, D189): trusted authors only, epic links by body keyword only, private titles redacted, one failing repository alone unknown", async () => {
  const world = new World();
  world.issues[REPO] = [epicIssue(1), epicIssue(2, STRANGER), epicIssue(4)];
  world.prs[REPO] = [
    pr(REPO, 10, { body: "Resolves o/r#1" }),
    pr(REPO, 11, { author: { login: "NOHDOL97" }, body: "요약\n\nCloses #4\nFixes o/r#3" }),
    pr(REPO, 12, { author: { login: STRANGER } }),
    pr(REPO, 13, { body: "Closes #2" }),
    pr(REPO, 14, { body: "Fixes other/repo#1" }),
    pr(REPO, 15, { title: "feat: T1 작업 #1" }),
    pr(REPO, 16, { title: "fix <private>PRSECRET</private>", state: "MERGED" }),
    pr(REPO, 17, { author: null }),
  ];
  world.failing.add(`pulls:${REPO2}`);
  const { service } = setup(world);
  const out = prsRpc.output.parse(await service.prs());
  const repos = fresh<RepoEntry[]>(out.repos);
  assert.deepEqual(repos.map((r) => [r.repo, r.project]), [[REPO, null], [REPO2, null]], "R59 order");
  const mine = fresh<Prs>(repos[0].prs);
  assert.deepEqual(mine.items.map((i) => i.number), [10, 11, 13, 14, 15, 16], "only trusted authors, any case; a ghost author is not trusted");
  const epics = Object.fromEntries(mine.items.map((i) => [i.number, i.epics]));
  assert.deepEqual(epics, { 10: [1], 11: [4], 13: [], 14: [], 15: [], 16: [] },
    "body keywords link; a non-epic number, a stranger's epic, another repository and a title alone do not");
  assert.equal(mine.epicsKnown, true);
  const p16 = mine.items.find((i) => i.number === 16)!;
  assert.deepEqual([p16.title, p16.state, p16.url, p16.updatedAt], ["fix 「비공개 1줄 숨김」", "MERGED", `https://github.com/${REPO}/pull/16`, ago(NOW, 16 * MIN)]);
  assert.equal(JSON.stringify(out).includes("PRSECRET"), false);
  assert.ok(repos[1].prs.state === "unknown" && repos[1].prs.reason === "확인 안 됨", "o/second alone is unknown");
});

test("MP-C1 (MP-R1): an unusable repository list is 「설정 필요」 and runs no command", async () => {
  const { service, calls } = setup(new World(), {});
  const out = prsRpc.output.parse(await service.prs());
  assert.ok(out.repos.state === "unknown" && out.repos.reason === "설정 필요");
  assert.equal(calls.length, 0);
});

test("MP-C2 (MP-R4): an unreadable issue list keeps the PRs but marks epic links unknown", async () => {
  const world = new World();
  world.issues[REPO] = [epicIssue(1)];
  world.prs[REPO] = [pr(REPO, 10, { body: "Closes #1" })];
  world.failing.add(`issues:${REPO}`);
  const repos = fresh<RepoEntry[]>(prsRpc.output.parse(await setup(world).service.prs()).repos);
  const mine = fresh<Prs>(repos[0].prs);
  assert.deepEqual([mine.items.map((i) => [i.number, i.epics]), mine.epicsKnown], [[[10, []]], false]);
});

test("MP-C3 (MP-R1·R2·R14): per repository one pulls and one issues read (plus the owner lookup for an empty cell), reused within the GitHub reuse time; no new command kinds", async () => {
  const world = new World();
  world.issues[REPO] = [{ ...epicIssue(1), comments: [{ author: { login: "nohdol97" }, authorAssociation: "OWNER", createdAt: ago(NOW, MIN), body: "x" }] }];
  const { service, gh, calls } = setup(world);
  await service.prs();
  assert.deepEqual({ pulls: gh("pulls"), issues: gh("issues"), repo: gh("repo"), comments: gh("comments"), all: calls.length }, { pulls: 2, issues: 2, repo: 1, comments: 0, all: 5 });
  await service.prs();
  assert.equal(calls.length, 5, "a second call inside the reuse time runs nothing");
  assert.deepEqual([...READ_KINDS], [
    "gh-issues", "gh-issue", "gh-issue-comments", "gh-pulls", "gh-repo", "paseo-ls", "paseo-inspect", "paseo-provider-ls", "paseo-provider-models", "paseo-successors", "paseo-workspace-ls", "context",
  ]);
  assert.deepEqual([...CONTROL_KINDS], ["paseo-run", "paseo-send", "paseo-stop", "paseo-detach", "paseo-workspace-rename"]);
});

test("MP-C3 (MP-R2): a PR answer without updatedAt is that repository's 「확인 안 됨 — 형식 다름」", async () => {
  const world = new World();
  const { updatedAt, ...old } = pr(REPO, 10);
  world.prs[REPO] = [old];
  world.prs[REPO2] = [pr(REPO2, 3)];
  const repos = fresh<RepoEntry[]>(prsRpc.output.parse(await setup(world).service.prs()).repos);
  assert.ok(repos[0].prs.state === "unknown" && repos[0].prs.detail === "gh: 형식 다름");
  assert.deepEqual(fresh<Prs>(repos[1].prs).items.map((i) => i.number), [3]);
});

// ---- client logic: MP-C5·C6 ----

const at = (minutes: number) => ago(NOW, minutes * MIN);
const item = (number: number, updatedAt: string, state = "OPEN", repo = "o/r", epics: number[] = []) => ({
  number, title: `제목 ${number}`, state, url: `https://github.com/${repo}/pull/${number}`, updatedAt, epics,
});
const repoOk = (repo: string, project: string | null, items: ReturnType<typeof item>[], extra: Partial<Prs> = {}, checkedAt = new Date(NOW).toISOString()) => ({
  repo, project, prs: { state: "fresh" as const, source: "github" as const, checkedAt, value: { items, epicsKnown: true, ...extra } },
});
const OUT: PrsOutput = {
  repos: {
    state: "fresh", source: "github", checkedAt: new Date(NOW).toISOString(), value: [
      repoOk("o/r", null, [item(5, at(30), "MERGED"), item(7, at(10), "OPEN", "o/r", [2]), item(6, at(10), "CLOSED"), item(9, "not a time", "OPEN")]),
      repoOk("o/web", "web", [item(7, at(10), "OPEN", "o/web"), item(3, at(1), "MERGED", "o/web"), item(2, at(60), "OPEN", "o/web")]),
    ],
  },
};
const keyOf = (rows: { repo: string; number: number }[]) => rows.map((r) => `${r.repo}#${r.number}`);

test("MP-C5 (MP-R9): one list newest-first across repositories — ties by number, then R59 order; an unreadable time last", () => {
  const { rows, showProject } = prList(OUT, PR_FILTER, NOW);
  assert.deepEqual(keyOf(rows), ["o/web#3", "o/r#7", "o/web#7", "o/r#6", "o/r#5", "o/web#2", "o/r#9"]);
  assert.equal(showProject, true);
  assert.deepEqual(rows.map((r) => r.project), ["web", "o/r", "web", "o/r", "o/r", "web", "o/r"], "the project name: directory, else the repository");
});

test("MP-C5 (MP-R8): project and state filters, alone and together; the options are 전체 프로젝트 then R59 order", () => {
  const only = (filter: Partial<PrFilter>) => keyOf(prList(OUT, { ...PR_FILTER, ...filter }, NOW).rows);
  assert.deepEqual(only({ project: "o/web" }), ["o/web#3", "o/web#7", "o/web#2"]);
  assert.equal(prList(OUT, { ...PR_FILTER, project: "o/web" }, NOW).showProject, false);
  assert.deepEqual(only({ state: "OPEN" }), ["o/r#7", "o/web#7", "o/web#2", "o/r#9"]);
  assert.deepEqual(only({ state: "MERGED" }), ["o/web#3", "o/r#5"]);
  assert.deepEqual(only({ state: "CLOSED" }), ["o/r#6"]);
  assert.deepEqual(only({ project: "o/web", state: "OPEN" }), ["o/web#7", "o/web#2"]);
  assert.deepEqual(only({ project: "o/r", state: "MERGED" }), ["o/r#5"]);
  assert.deepEqual(projectOptions(OUT), [{ id: ALL_PROJECTS, label: "전체 프로젝트" }, { id: "o/r", label: "o/r", name: "o/r" }, { id: "o/web", label: "web", name: "o/web" }]);
  assert.deepEqual(projectOptions({ repos: { state: "unknown", source: "github", checkedAt: OUT.repos.checkedAt, reason: "설정 필요", detail: "" } }), [{ id: ALL_PROJECTS, label: "전체 프로젝트" }]);
  assert.deepEqual(STATE_OPTIONS.map((o) => [o.id, o.label]), [["all", "전체"], ["OPEN", "열림"], ["MERGED", "머지됨"], ["CLOSED", "닫힘"]]);
  assert.deepEqual(PR_FILTER, { project: ALL_PROJECTS, state: "all" });
});

test("MP-C6 (MP-R11): per-repository notes in R59 order — unknown, epic links unknown — narrowed by the project filter", () => {
  const out: PrsOutput = {
    repos: {
      state: "fresh", source: "github", checkedAt: OUT.repos.checkedAt, value: [
        repoOk("o/r", null, [item(1, at(1))], { epicsKnown: false }),
        { repo: "o/down", project: "down", prs: { state: "unknown", source: "github", checkedAt: OUT.repos.checkedAt, reason: "확인 안 됨", detail: "gh: failed 1" } },
        repoOk("o/web", "web", [item(2, at(2), "OPEN", "o/web")]),
      ],
    },
  };
  assert.deepEqual(prList(out, PR_FILTER, NOW).notes, [
    "o/r: 에픽 연결 확인 안 됨",
    "down: 확인 안 됨",
  ]);
  assert.deepEqual(prList(out, { ...PR_FILTER, project: "o/down" }, NOW).notes, ["down: 확인 안 됨"]);
  assert.deepEqual(keyOf(prList(out, PR_FILTER, NOW).rows), ["o/r#1", "o/web#2"], "the other repositories' rows still show");
  const all = prList({ repos: { state: "unknown", source: "github", checkedAt: OUT.repos.checkedAt, reason: "설정 필요", detail: "x" } }, PR_FILTER, NOW);
  assert.deepEqual([all.notes, all.rows], [["확인 안 됨 — 설정 필요"], []]);
});

// ---- the view, drawn: MP-C7·C8·C9 ----

const all = (n: RNode): RNode[] => [n, ...n.children.flatMap(all)];
const EXEMPT = new Set(["data", "value", "warn", "lines", "note"]);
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
function iconPairingProblems(root: RNode): string[] {
  const out: string[] = [];
  const walk = (n: RNode, ancestors: RNode[]) => {
    if (n.type === "Icon") {
      const beside = ancestors.at(-1)?.children.some((c) => c.type === "Text" && c.text !== "");
      if (!beside && !(n.label !== null || ancestors.some((a) => a.label !== null))) out.push(String(n.attrs["data-icon"]));
    }
    n.children.forEach((c) => walk(c, [...ancestors, n]));
  };
  walk(root, []);
  return out;
}
const view = (prs: PrsOutput | undefined, filter: PrFilter = PR_FILTER, onFilter: (f: PrFilter) => void = () => {}, startOpen = false, compact = false) =>
  renderScreen({ screen: { component: "MyPrs", props: { filter, onFilter, startOpen } }, data: { prs }, now: new Date(NOW).toISOString(), compact });
const rowOf = (r: Rendered, number: number, repo = "o/r") => r.byTestID("pr-row").find((n) => n.label === `${repo} PR #${number}`)!;
const texts = (n: RNode) => all(n).filter((x) => x.type === "Text").map((x) => x.text);
// MP-R21: one GHE repository — #4 carries its own PR address (opens), #8 another repository's (stays text).
const GHE = "ghe.example.com/t/app";
const OFF_URL = "https://ghe.example.com/t/other/pull/8";
const withGhe = (): PrsOutput => {
  const ghe = repoOk(GHE, "app", [{ ...item(4, at(3), "CLOSED", GHE), url: `https://${GHE}/pull/4` }, { ...item(8, at(4), "OPEN", GHE), url: OFF_URL }]);
  return { repos: { ...OUT.repos, value: [...(OUT.repos as { value: RepoEntry[] }).value, ghe] } as PrsOutput["repos"] };
};

test("MP-C7 (MP-R10·R12): rows carry the state icon and phrase, #n, the title, the project under 전체 프로젝트, epics, and GitHub or the address as text", async () => {
  const out = withGhe();
  const r = await view(out);
  assert.equal(r.byTestID("pr-row").length, 9);
  const seven = rowOf(r, 7);
  assert.deepEqual(all(seven).filter((n) => n.type === "Icon").map((n) => n.attrs["data-icon"]).slice(0, 1), ["GitPullRequest"]);
  for (const want of ["열림", "제목 7", "#7 · o/r · 에픽 #2 · 10분 전", "GitHub"]) assert.ok(texts(seven).includes(want), `row 7 has 「${want}」: ${texts(seven)}`);
  assert.ok(texts(rowOf(r, 5)).includes("머지됨") && all(rowOf(r, 5)).some((n) => n.attrs["data-icon"] === "GitMerge"));
  assert.ok(texts(rowOf(r, 6)).includes("닫힘") && all(rowOf(r, 6)).some((n) => n.attrs["data-icon"] === "GitPullRequestClosed"));
  assert.ok(all(seven).some((n) => n.type === "Text" && n.text === "제목 7" && n.attrs["data-lines"] === undefined), "the title has no line cap (MP-R10 ③, 2026-12-15 모바일 개정)");
  r.press(all(seven).find((n) => n.type === "Pressable" && n.label === "PR #7 GitHub")!);
  assert.deepEqual(r.calls.openExternalUrl, ["https://github.com/o/r/pull/7"]);
  const app = rowOf(r, 4, GHE);
  assert.ok(texts(app).includes("#4 · app · 3분 전") && !texts(app).includes(`https://${GHE}/pull/4`), "a GHE row's own PR address is not text");
  r.press(all(app).find((n) => n.type === "Pressable" && n.label === "PR #4 GitHub")!);
  assert.deepEqual(r.calls.openExternalUrl, ["https://github.com/o/r/pull/7", `https://${GHE}/pull/4`], "the GHE row's GitHub button opens its own PR (MP-R21)");
  const off = rowOf(r, 8, GHE);
  assert.equal(all(off).some((n) => n.type === "Pressable"), false, "another repository's address opens nothing");
  assert.ok(texts(off).includes(OFF_URL) && texts(off).includes("#8 · app · 4분 전"));
  assert.equal(r.byTestID("fresh").length, 1, "one freshness mark (B1)");
  for (const t of fixedTexts(r.root)) assert.ok([...t.text].length <= 12, `「${t.text}」 (B2: 12 max)`);
  assert.deepEqual(iconPairingProblems(r.root), []);
  for (const n of r.byType("Icon")) assert.ok(ICON_NAMES.includes(String(n.attrs["data-icon"])), String(n.attrs["data-icon"]));
  assert.equal(ICON_NAMES.length, 45, "no new Lucide name");
  assert.equal(ACTION_ICON.prs.icon, "GitPullRequest");
  const narrowed = await view(out, { ...PR_FILTER, project: "o/r" });
  assert.equal(texts(rowOf(narrowed, 7)).some((t) => t.includes("o/r")), false, "one project chosen: no project name on rows");
  assert.equal(texts(rowOf(narrowed, 5)).some((t) => t.includes("에픽")), false, "no epics, no epic text");
});

test("MP-C7 (MP-R11·R12·R13): notes as warn lines, stale rows dimmed, 「PR 없음」 for an empty list, loading without a value", async () => {
  const old = new Date(NOW - 11 * MIN).toISOString();
  const out: PrsOutput = { repos: { state: "fresh", source: "github", checkedAt: old, value: [
    repoOk("o/r", null, [item(1, at(20))], { epicsKnown: false }, old),
    repoOk("o/web", "web", [item(2, at(1), "OPEN", "o/web")]),
  ] } };
  const r = await view(out);
  assert.ok(r.byTestID("warn").some((n) => n.text === "o/r: 에픽 연결 확인 안 됨"));
  const dim = (n: RNode) => n.style.opacity === "0.5";
  assert.deepEqual([dim(rowOf(r, 1)), dim(rowOf(r, 2, "o/web"))], [true, false], "the 11-minute-old repository's row is dimmed");
  const empty = await view(out, { ...PR_FILTER, state: "CLOSED" });
  assert.equal(empty.byTestID("pr-row").length, 0);
  assert.ok(all(empty.root).some((n) => n.type === "Text" && n.text === "PR 없음"));
  const loading = await view(undefined);
  assert.equal(loading.byTestID("loading").length, 1);
  assert.equal(loading.byTestID("pr-row").length, 0);
});

test("MP-C8 (MP-R7): the screen has a 「내 PR」 tab; after pressing it the screen drawn again opens on it with the list", async () => {
  writeLastView(FIRST_VIEW);
  const draw = (keepLastView: boolean) => renderScreen({ screen: "screen", now: new Date(NOW).toISOString(), keepLastView, data: { prs: OUT } });
  const first = await draw(false);
  const tab = (r: Rendered) => r.byType("Pressable").find((b) => b.label === "내 PR")!;
  assert.ok(tab(first), "the tab is there");
  assert.equal(first.byTestID("pr-row").length, 0, "not shown before it is chosen");
  first.press(tab(first));
  const again = await draw(true);
  assert.equal(tab(again).attrs["aria-selected"], "true");
  assert.equal(again.byTestID("pr-row").length, 7);
  writeLastView({ tab: "prs", selected: null });
  assert.deepEqual(readLastView(), { tab: "prs", selected: null });
  writeLastView(FIRST_VIEW);
});

test("MP-C9 (MP-R14·R15): the view sends no RPC when pressed; the preload's options do not poll; the 10 s preload rounds skip it; the manual re-read invalidates it", async () => {
  const picked: PrFilter[] = [];
  const r = await view(OUT, { project: ALL_PROJECTS, state: "OPEN" }, (f) => picked.push(f), true);
  const option = (id: string, label: string) => r.byTestID(`${id}-option`).find((n) => n.text === label)!;
  r.press(option("pr-project", "web"));
  r.press(option("pr-state", "머지됨"));
  for (const b of r.byType("Pressable")) r.press(b);
  assert.deepEqual(r.calls.rpc, [], "nothing but the cached read");
  assert.deepEqual(picked.slice(0, 2), [{ project: "o/web", state: "OPEN" }, { project: ALL_PROJECTS, state: "MERGED" }], "each filter changes only its own half");
  const options = prsQuery(async () => OUT);
  assert.deepEqual([options.queryKey, options.staleTime, "refetchInterval" in options], [keys.prs(), REFETCH_MS, false]);
  const p = preload("active");
  await flush();
  const first = p.names.filter((n) => n === "relay.prs").length;
  await p.tick();
  await p.tick();
  assert.equal(p.names.filter((n) => n === "relay.prs").length, first, "a 10 s round reads no 「내 PR」");
  assert.ok(p.names.filter((n) => n === "relay.overview").length >= 3, "the rounds ran");
  p.stop();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(keys.prs(), OUT);
  await rereadNow(client, { overview: async () => ({ repos: OUT.repos, cards: [] }), epic: async () => ({}) }, null);
  assert.equal(client.getQueryState(keys.prs())?.isInvalidated, true);
});

// ---- 2026-12-15 미리 읽기 개정: MP-C13·C14 ----

const flush = async () => {
  for (let i = 0; i < 20; i++) await new Promise((res) => setImmediate(res));
};

/** The preload with a fake rpc, one fake interval (`tick` fires it) and an AppState the test switches. */
function preload(start: "active" | "background", opts: { failPrs?: boolean; gcTime?: number } = {}) {
  const names: string[] = [];
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, ...(opts.gcTime === undefined ? {} : { gcTime: opts.gcTime }) } } });
  let interval: (() => void) | null = null;
  const listeners = new Set<(s: string) => void>();
  const stop = startPreload({
    rpc: (async (contract: { name: string }) => {
      names.push(contract.name);
      if (contract.name === "relay.prs" && opts.failPrs) throw new Error("boom");
      return contract.name === "relay.overview" ? { repos: OUT.repos, cards: [] } : contract.name === "relay.prs" ? OUT : {};
    }) as never,
    queryClient: client,
    appState: { currentState: start, addEventListener: (_t: "change", fn: (s: string) => void) => (listeners.add(fn), { remove: () => void listeners.delete(fn) }) },
    setInterval: ((fn: () => void) => ((interval = fn), 1)) as never,
    clearInterval: (() => void (interval = null)) as never,
  });
  return {
    names, client, stop,
    count: () => names.filter((n) => n === "relay.prs").length,
    /** Ages the cached 「내 PR」 value past its 10 s stale time, so only the once-guard can keep a later round from reading. */
    age: () => void client.setQueryData(keys.prs(), client.getQueryData(keys.prs()), { updatedAt: Date.now() - 60_000 }),
    tick: async () => {
      interval?.();
      await flush();
    },
    to: async (state: string) => {
      for (const fn of listeners) fn(state);
      await flush();
    },
  };
}

test("MP-C13 (MP-R16): the preload reads 「내 PR」 exactly once — on the first active state — and never again on rounds or returns", async () => {
  const a = preload("active");
  await flush();
  assert.equal(a.count(), 1, "once at the first active start");
  assert.deepEqual(a.client.getQueryData(keys.prs()), OUT, "its value is the view's cache");
  a.age();
  for (let i = 0; i < 3; i++) await a.tick();
  await a.to("background");
  await a.to("active");
  await a.tick();
  assert.equal(a.count(), 1, "rounds and a return to active read nothing more");
  a.stop();

  const b = preload("background");
  await flush();
  assert.equal(b.count(), 0, "no read while not active");
  await b.to("active");
  assert.equal(b.count(), 1, "the first active state reads it");
  b.age();
  await b.to("background");
  await b.to("active");
  assert.equal(b.count(), 1);
  b.stop();

  const c = preload("active", { failPrs: true });
  await flush();
  assert.equal(c.count(), 1);
  assert.equal(c.client.getQueryData(keys.prs()), undefined, "a failed read leaves no value");
  for (const name of ["relay.overview", "relay.approvals", "relay.archive-list"]) assert.ok(c.names.includes(name), `${name} still read`);
  c.stop();
});

test("MP-C14 (MP-R17): the 「내 PR」 value outlives the gc window that drops others, and a stale cached value draws rows without the loading line", async () => {
  assert.equal(prsQuery(async () => OUT).gcTime, Infinity);
  const p = preload("active", { gcTime: 20 });
  await flush();
  p.stop();
  assert.ok(p.client.getQueryData(keys.overview()) !== undefined && p.client.getQueryData(keys.prs()) !== undefined, "both cached at first");
  await new Promise((res) => setTimeout(res, 80));
  assert.equal(p.client.getQueryData(keys.overview()), undefined, "the window passed: a default-gc value is gone");
  assert.deepEqual(p.client.getQueryData(keys.prs()), OUT, "「내 PR」 stays");
  const old = new Date(NOW - 11 * MIN).toISOString();
  const stale: PrsOutput = { repos: { state: "fresh", source: "github", checkedAt: old, value: [repoOk("o/r", null, [item(1, at(20))], {}, old)] } };
  const r = await view(stale);
  assert.equal(r.byTestID("loading").length, 0);
  assert.equal(r.byTestID("pr-row").length, 1);
  assert.equal(rowOf(r, 1).style.opacity, "0.5");
});

// ---- 2026-12-15 보기 개정: MP-C15·C16·C17 ----

test("MP-C15 (MP-R18·R21): pressing a github.com or GHE row opens its own PR on the web; the GitHub button stays; another repository's address is not a link", async () => {
  const out = withGhe();
  const r = await view(out);
  const link = all(rowOf(r, 3, "o/web")).find((n) => n.type === "Pressable" && n.role === "link")!;
  assert.equal(link.label, "제목 3 · 머지됨 · #3 · web · 1분 전 — 웹에서 열기", "the name carries the visible state, title and meta (WCAG 2.5.3)");
  assert.ok(all(link).some((n) => n.type === "Text" && n.text === "제목 3"), "the title is inside the link");
  r.press(link);
  assert.deepEqual(r.calls.openExternalUrl, ["https://github.com/o/web/pull/3"]);
  assert.deepEqual(r.calls.rpc, []);
  assert.ok(all(rowOf(r, 3, "o/web")).some((n) => n.label === "PR #3 GitHub"), "the GitHub button stays");
  const app = rowOf(r, 4, GHE);
  const gheLink = all(app).find((n) => n.type === "Pressable" && n.role === "link")!;
  assert.equal(gheLink?.label, "제목 4 · 닫힘 · #4 · app · 3분 전 — 웹에서 열기");
  assert.ok(all(app).some((n) => n.label === "PR #4 GitHub"), "the GHE row has the GitHub button too");
  r.press(gheLink);
  assert.deepEqual(r.calls.openExternalUrl, ["https://github.com/o/web/pull/3", `https://${GHE}/pull/4`]);
  const off = rowOf(r, 8, GHE);
  assert.equal(all(off).some((n) => n.type === "Pressable"), false, "no link, no button");
  assert.ok(texts(off).includes(OFF_URL));
});

test("MP-C16 (MP-R19): the meta line — #n · project · epics · last activity, absent parts dropped — and the row's type sizes and separators", async () => {
  const meta = (filter: Partial<PrFilter>) => Object.fromEntries(prList(OUT, { ...PR_FILTER, ...filter }, NOW).rows.map((row) => [row.key, row.meta]));
  assert.equal(meta({})["o/r#7"], "#7 · o/r · 에픽 #2 · 10분 전");
  assert.equal(meta({})["o/web#3"], "#3 · web · 1분 전");
  assert.equal(meta({ project: "o/r" })["o/r#5"], "#5 · 30분 전");
  assert.equal(meta({ project: "o/r" })["o/r#7"], "#7 · 에픽 #2 · 10분 전");
  assert.equal(meta({})["o/r#9"], "#9 · o/r · 시각 확인 안 됨");
  const one = (updatedAt: string, epics: number[] = []) => {
    const out: PrsOutput = { repos: { ...OUT.repos, value: [repoOk("o/r", null, [item(1, updatedAt, "OPEN", "o/r", epics)])] } as PrsOutput["repos"] };
    return prList(out, { ...PR_FILTER, project: "o/r" }, NOW).rows[0].meta;
  };
  assert.deepEqual([one(ago(NOW, 20_000)), one(at(59)), one(at(3 * 60)), one(at(2 * 24 * 60)), one(at(1), [1, 4])],
    ["#1 · 방금", "#1 · 59분 전", "#1 · 3시간 전", "#1 · 2일 전", "#1 · 에픽 #1, #4 · 1분 전"]);
  const r = await view(OUT);
  const seven = rowOf(r, 7);
  const title = all(seven).find((n) => n.type === "Text" && n.text === "제목 7")!;
  assert.deepEqual([title.style["font-size"] ?? title.style.fontSize, title.style["font-weight"] ?? title.style.fontWeight, title.attrs["data-lines"] ?? null], ["15px", "600", null], "the title has no line limit (MP-D12)");
  const line = all(seven).find((n) => n.type === "Text" && n.text === "#7 · o/r · 에픽 #2 · 10분 전")!;
  assert.deepEqual([line.style["font-size"] ?? line.style.fontSize, line.style.color, line.attrs["data-lines"] ?? null, line.style.flex], ["12px", THEME.colors.foregroundMuted, null, "1"], "the meta line wraps in the line's remaining width");
  assert.equal(r.byTestID("pr-sep").length, r.byTestID("pr-row").length - 1);
  for (const t of fixedTexts(r.root)) assert.ok([...t.text].length <= 12, `「${t.text}」 (B2: 12 max)`);
  assert.deepEqual(iconPairingProblems(r.root), []);
});

test("MP-C17 (MP-R20): a repository answering 100 PRs carries no truncated flag, and the view shows no 100-limit line", async () => {
  const world = new World();
  world.prs[REPO] = Array.from({ length: 100 }, (_, i) => pr(REPO, i + 1));
  const out = prsRpc.output.parse(await setup(world).service.prs());
  const repos = fresh<RepoEntry[]>(out.repos);
  assert.equal("truncated" in fresh<Prs>(repos[0].prs), false);
  assert.equal(fresh<Prs>(repos[0].prs).items.length, 100);
  const r = await view(out);
  assert.equal(r.byTestID("warn").length, 0);
  assert.equal(all(r.root).some((n) => n.type === "Text" && n.text.includes("100개")), false);
});

// ---- 2026-12-15 모바일 개정: MP-C18 ----

test("MP-C18 (MP-R19 ①~③): the title has its own full-width line, the state leads the meta line, and the compact layout drops the GitHub button", async () => {
  const out = withGhe();
  const parentOf = (root: RNode, node: RNode) => all(root).find((n) => n.children.includes(node))!;
  for (const compact of [false, true]) {
    const r = await view(out, PR_FILTER, () => {}, false, compact);
    const seven = rowOf(r, 7);
    const title = all(seven).find((n) => n.type === "Text" && n.text === "제목 7")!;
    assert.equal(title.attrs["data-lines"] ?? null, null, `compact=${compact}: no line limit on the title`);
    const meta = all(seven).find((n) => n.type === "Text" && n.text === "#7 · o/r · 에픽 #2 · 10분 전")!;
    const line = parentOf(seven, meta);
    const column = parentOf(seven, title);
    assert.equal(column.style["flex-direction"], "column", `compact=${compact}: the title's container is not a row`);
    assert.ok(column.children.indexOf(title) < column.children.indexOf(line), `compact=${compact}: the title sits on its own line above the state + meta line`);
    assert.equal(line.style["flex-direction"], "row");
    const tag = line.children.findIndex((c) => all(c).some((n) => n.attrs["data-icon"] === "GitPullRequest") && all(c).some((n) => n.type === "Text" && n.text === "열림"));
    assert.ok(tag >= 0 && tag < line.children.indexOf(meta), `compact=${compact}: icon + 「열림」 lead the meta line`);
    assert.equal(all(seven).some((n) => n.label === "PR #7 GitHub"), !compact, `compact=${compact}: the GitHub button only in the wide layout`);
    assert.ok(texts(rowOf(r, 8, GHE)).includes(OFF_URL), `compact=${compact}: an address that does not pass MP-R21 is shown as text`);
    if (compact) {
      const link = all(seven).find((n) => n.type === "Pressable" && n.role === "link")!;
      r.press(link);
      assert.deepEqual(r.calls.openExternalUrl, ["https://github.com/o/r/pull/7"]);
    }
  }
});

// ---- 2026-12-15 GHE 링크 개정: MP-C19·C20·C21 ----

test("MP-C19 (MP-R21): repoUrl passes only the repository's own pull or issue address, on github.com or its GHE host", () => {
  const pass: [string, string, "pull" | "issues"][] = [
    ["https://github.com/o/r/pull/1", "o/r", "pull"],
    ["https://ghe.example.com/t/app/pull/4", GHE, "pull"],
    ["https://GitHub.com/O/R/pull/1", "o/r", "pull"],
    ["https://GHE.example.com/T/App/pull/4", GHE, "pull"],
    ["https://github.com/o/r/issues/12", "o/r", "issues"],
    ["https://ghe.example.com/t/app/issues/9", GHE, "issues"],
  ];
  for (const [url, repo, kind] of pass) assert.equal(repoUrl(url, repo, kind), url, `${url} for ${repo} ${kind}`);
  const refuse: [string, string, "pull" | "issues", string][] = [
    ["https://ghe.other.com/t/app/pull/4", GHE, "pull", "other host"],
    ["https://ghe.example.com/x/app/pull/4", GHE, "pull", "other owner"],
    ["https://ghe.example.com/t/other/pull/4", GHE, "pull", "other name"],
    ["https://github.com/o/web/pull/3", "o/r", "pull", "another repository's address"],
    ["https://github.com/t/app/pull/4", GHE, "pull", "a github.com address for a GHE repository"],
    ["https://ghe.example.com/o/r/pull/1", "o/r", "pull", "a GHE address for a github.com repository"],
    ["http://github.com/o/r/pull/1", "o/r", "pull", "plain http"],
    ["http://ghe.example.com/t/app/pull/4", GHE, "pull", "plain http on GHE"],
    ["https://github.com/o/r/issues/1", "o/r", "pull", "an issue where a pull is wanted"],
    ["https://github.com/o/r/pull/1", "o/r", "issues", "a pull where an issue is wanted"],
    ["https://github.com/o/r/pull/3/files", "o/r", "pull", "a sub-path"],
    ["https://github.com/o/r/pull/3/", "o/r", "pull", "a trailing slash"],
    ["https://github.com/o/r/pull/3?x=1", "o/r", "pull", "a query"],
    ["https://github.com/o/r/pull/3#c", "o/r", "pull", "a fragment"],
    ["https://github.com/o/r/pull/abc", "o/r", "pull", "a non-numeric number"],
    ["https://github.com/o/r", "o/r", "pull", "the repository page"],
    ["https://user@github.com/o/r/pull/1", "o/r", "pull", "user info"],
    ["https://ghe.example.com:8443/t/app/pull/4", GHE, "pull", "a port"],
    ["https://github.com.evil.example/o/r/pull/1", "o/r", "pull", "lookalike host"],
    ["javascript:alert(1)", "o/r", "pull", "a script URL"],
    ["https://github.com/o/r/pull/1", "not a repo", "pull", "a repository not in R75 form"],
    ["https://github.com/a/o/r/pull/1", "a/o/r", "pull", "a host without a dot"],
    ["https://github.com/o/r/pull/1", "o/r/x/y", "pull", "a four-segment repository (only the R75 guard refuses it)"],
  ];
  for (const [url, repo, kind, why] of refuse) assert.equal(repoUrl(url, repo, kind), null, why);
  const rows = prList(withGhe(), PR_FILTER, NOW).rows;
  const byKey = Object.fromEntries(rows.map((row) => [row.key, row]));
  assert.deepEqual([byKey[`${GHE}#4`].url, byKey[`${GHE}#4`].address], [`https://${GHE}/pull/4`, null]);
  assert.deepEqual([byKey[`${GHE}#8`].url, byKey[`${GHE}#8`].address], [null, OFF_URL]);
});

test("MP-C20 (MP-R21 — epic header): the epic's 「GitHub」 button opens its own issue address on github.com or GHE, and nothing else", async () => {
  const UI = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as { now: string; data: { epics: Record<"41", EpicOutput> } };
  const header = async (repo: string, url: string) => {
    const epic = structuredClone(UI.data.epics["41"]);
    if (epic.epic.state === "unknown") throw new Error("fixture: #41's epic body is read");
    epic.repo = repo;
    epic.epic.value.url = url;
    const r = await renderScreen({ screen: "epic", data: { epic }, now: UI.now });
    return { r, gh: r.byType("Pressable").find((b) => b.text === "GitHub") };
  };
  const own = await header("example/web", "https://github.com/example/web/issues/41");
  assert.ok(own.gh, "github.com: the button is there");
  own.r.press(own.gh!);
  assert.deepEqual(own.r.calls.openExternalUrl, ["https://github.com/example/web/issues/41"]);
  const ghe = await header("ghe.example.com/example/web", "https://ghe.example.com/example/web/issues/41");
  assert.ok(ghe.gh, "GHE: the button is there");
  ghe.r.press(ghe.gh!);
  assert.deepEqual(ghe.r.calls.openExternalUrl, ["https://ghe.example.com/example/web/issues/41"]);
  assert.equal((await header("example/web", "https://github.com/example/tools/issues/41")).gh, undefined, "another repository's issue");
  assert.equal((await header("example/web", "https://github.com/example/web/pull/41")).gh, undefined, "a pull address for an epic");
});

test("MP-C21 (MP-R19 ③ wiring): the whole screen drawn compact shows the 「내 PR」 row links without the GitHub buttons", async () => {
  for (const compact of [true, false]) {
    const draw = (keepLastView: boolean) => renderScreen({ screen: "screen", now: new Date(NOW).toISOString(), keepLastView, compact, data: { prs: OUT } });
    const first = await draw(false);
    first.press(first.byType("Pressable").find((b) => b.label === "내 PR")!);
    const r = await draw(true);
    assert.equal(r.byTestID("pr-row").length, 7, `compact=${compact}: the 「내 PR」 tab is drawn`);
    const seven = rowOf(r, 7);
    assert.ok(all(seven).some((n) => n.type === "Pressable" && n.role === "link"), `compact=${compact}: the row link`);
    assert.equal(all(seven).some((n) => n.label === "PR #7 GitHub"), !compact, `compact=${compact}: the GitHub button only when wide`);
  }
  writeLastView(FIRST_VIEW);
});

// ---- 2026-12-15 필터 기억 개정: MP-C24 ----

test("MP-C24 (MP-R23·R24 ②): the remembered 「내 PR」 filters draw again; a project gone from the list shows 전체 without being forgotten; no RPC", async () => {
  const draw = (prs: PrsOutput, keepLastView: boolean, filters?: Record<string, unknown>) =>
    renderScreen({ screen: "screen", now: new Date(NOW).toISOString(), keepLastView, filters, data: { prs } });
  const labels = (r: Rendered) => r.byTestID("pr-row").map((n) => n.label);
  const select = (r: Rendered, id: string) => r.byTestID(`${id}-select`)[0]?.label;
  const first = await draw(OUT, false, { prs: { project: "o/web", state: "MERGED" } });
  first.press(first.byType("Pressable").find((b) => b.label === "내 PR")!);
  const r = await draw(OUT, true);
  assert.deepEqual(labels(r), ["o/web PR #3"]);
  assert.deepEqual([select(r, "pr-project"), select(r, "pr-state")], ["프로젝트: web", "상태: 머지됨"]);
  const noWeb: PrsOutput = { repos: { ...OUT.repos, value: (OUT.repos as { value: RepoEntry[] }).value.filter((e) => e.repo !== "o/web") } as PrsOutput["repos"] };
  const gone = await draw(noWeb, true);
  const merged = prList(noWeb, { ...PR_FILTER, state: "MERGED" }, NOW).rows.map((row) => `${row.repo} PR #${row.number}`);
  assert.ok(merged.length > 0, "the fixture has merged rows elsewhere");
  assert.deepEqual(labels(gone), merged, "every repository's merged rows");
  assert.deepEqual([select(gone, "pr-project"), select(gone, "pr-state")], ["프로젝트: 전체 프로젝트", "상태: 머지됨"]);
  assert.deepEqual(labels(await draw(OUT, true)), ["o/web PR #3"], "the project was not forgotten");
  for (const x of [first, r, gone]) assert.deepEqual(x.calls.rpc, [], "no RPC");
  const picked: PrFilter[] = [];
  const open = await view(noWeb, { project: "o/web", state: "all" }, (f) => picked.push(f), true);
  open.press(open.byTestID("pr-state-option").find((n) => n.text === "머지됨")!);
  assert.deepEqual(picked, [{ project: "o/web", state: "MERGED" }], "changing the state while 전체 is shown keeps the remembered project");
});


// ---- 2026-12-16 주기 읽기 개정: MP-C26 ----

/** An answer listing `n` repositories, each with no PRs. */
const withRepos = (n: number): PrsOutput => ({
  repos: { ...OUT.repos, value: Array.from({ length: n }, (_, i) => repoOk(`o/r${i}`, null, [])) } as PrsOutput["repos"],
});

test("MP-C26 (MP-R15·R16): the shown tab polls at max(30 s, 2 reads per repository × 3.6 s) while active, never otherwise; the preload still reads once", async () => {
  const unknown: PrsOutput = { repos: { state: "unknown", source: "github", checkedAt: OUT.repos.checkedAt, reason: "설정 필요", detail: "" } };
  assert.deepEqual(
    [prsPollMs(undefined), prsPollMs(unknown), prsPollMs(OUT), prsPollMs(withRepos(5)), prsPollMs(withRepos(11)), prsPollMs(withRepos(20))],
    [30_000, 30_000, 30_000, 36_000, 79_200, 144_000],
  );
  assert.equal(PRS_BUDGET_PER_HOUR, GITHUB_BUDGET_PER_HOUR, "the view's hourly target is the server's R43 target");

  const read = async () => OUT;
  const shown = prsQuery(read, "active");
  const interval = shown.refetchInterval as (q: { state: { data: unknown } }) => number | false;
  assert.equal(typeof interval, "function", "the period follows the last answer");
  assert.equal(interval({ state: { data: withRepos(11) } }), 79_200);
  assert.equal(interval({ state: { data: undefined } }), 30_000);
  for (const state of ["background", "inactive"]) assert.equal(prsQuery(read, state).refetchInterval, false, `${state}: no polling`);
  const preloaded = prsQuery(read);
  assert.deepEqual([shown.queryKey, shown.staleTime, shown.gcTime], [preloaded.queryKey, preloaded.staleTime, preloaded.gcTime]);
  assert.deepEqual([preloaded.staleTime, preloaded.gcTime], [REFETCH_MS, Infinity]);
  const source = readFileSync(join(HERE, "..", "client", "query.ts"), "utf8");
  assert.match(source, /useQuery\(prsQuery\(\(\) => rpc\(\{\}\), useAppState\(\)\)\)/, "usePrs hands the app state to the view's query");

  const p = preload("active");
  await flush();
  p.age();
  for (let i = 0; i < 3; i++) await p.tick();
  assert.equal(p.count(), 1, "the preload's rounds read no 「내 PR」");
  p.stop();
});
