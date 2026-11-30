import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { keys } from "../client/logic/keys";
import { startPreload } from "../client/logic/preload";
import { archiveMutation } from "../client/logic/queries";
import {
  archiveKeys, archiveState, archiveView, matchCards, OVERVIEW_UI, overviewSections, projectGroups, toggleSection, type OverviewUi,
} from "../client/logic/view";
import { overviewRpc, type ArchiveListOutput, type OverviewOutput } from "../shared/contracts";
import { HERE } from "./helpers";

// 2026-11-30 묶음·보관 revision, the client's pure half: project grouping (R82), default expansion (R84), search (R85)
// and the archive's display decisions (R88).

type Card = OverviewOutput["cards"][number];
const UI = JSON.parse(readFileSync(join(HERE, "fixtures", "mock-ui.json"), "utf8")) as { data: { overview: OverviewOutput; approvals: unknown } };
const BASE = UI.data.overview.cards[0];
const AT = "2026-11-29T05:04:00.000Z";

function card(repo: string, number: number, extra: Partial<Card> = {}): Card {
  return { ...structuredClone(BASE), repo, number, title: `제목 ${number}`, latestNext: null, ...extra };
}
const state = (value: string): Card["state"] => ({ state: "fresh", source: "paseo", checkedAt: AT, value: value as never });
const read = { state: "fresh", source: "github", checkedAt: AT, value: 1 } as const;
const REPOS: OverviewOutput["repos"] = {
  state: "fresh", source: "github", checkedAt: AT,
  value: [
    { repo: "o/pki", project: "pki-dir", read }, { repo: "o/web", project: null, read }, { repo: "o/app", project: "app-dir", read },
    { repo: "o/unused", project: "unused-dir", read },
  ],
};

test("C148 (R82): project sections follow the repos order, then outside repositories by name; titles are the directory or the repository; card order is kept; empty repositories have no section; case-only differences share one", () => {
  const cards = [
    card("z/outside", 1), card("o/app", 2), card("o/web", 3), card("a/outside", 4), card("O/PKI", 5), card("o/pki", 6), card("o/web", 7),
  ];
  const groups = projectGroups(cards, REPOS);
  assert.deepEqual(groups.map((g) => g.key), ["o/pki", "o/web", "o/app", "a/outside", "z/outside"]);
  assert.deepEqual(groups.map((g) => g.title), ["pki-dir", "o/web", "app-dir", "a/outside", "z/outside"]);
  assert.deepEqual(groups.map((g) => g.cards.map((c) => c.number)), [[5, 6], [3, 7], [2], [4], [1]]);
  assert.ok(!groups.some((g) => g.key === "o/unused"), "a repository without cards has no section");
  const unread = projectGroups([card("o/web", 1), card("b/x", 2)], { state: "unknown", source: "github", checkedAt: AT, reason: "확인 안 됨", detail: "" });
  assert.deepEqual(unread.map((g) => [g.key, g.title]), [["b/x", "b/x"], ["o/web", "o/web"]], "an unread list: every repository by name");
  assert.deepEqual(projectGroups([card("github.com/o/web", 1)], REPOS).map((g) => g.title), ["o/web"], "github.com/ is the same repository");
});

test("C151 (R85·D121): matchCards — every word, any case, over title · repo · #n · project name · 「다음」; blank queries keep every card", () => {
  const cards = [
    card("o/pki", 41, { title: "인증서 갱신", latestNext: "T4 CRL 배포" }),
    card("o/web", 12, { title: "Payment Refactor", latestNext: null }),
    card("o/app", 30, { title: "앱 빌드", latestNext: "release 재개" }),
  ];
  const project = (repo: string) => ({ "o/pki": "pki-dir", "o/web": "o/web", "o/app": "app-dir" })[repo] ?? repo;
  const hit = (query: string) => matchCards(cards, query, project).map((c) => c.number);
  assert.deepEqual(hit("payment"), [12], "title, any case");
  assert.deepEqual(hit("O/APP"), [30], "repository");
  assert.deepEqual(hit("#41"), [41], "#number");
  assert.deepEqual(hit("pki-DIR"), [41], "project name");
  assert.deepEqual(hit("crl"), [41], "「다음」");
  assert.deepEqual(hit("  pki   배포 "), [41], "words AND, surrounding spaces dropped");
  assert.deepEqual(hit("pki 재개"), [], "both words must match the same card");
  assert.deepEqual(hit("   \t "), [41, 12, 30], "a blank query filters nothing");
  assert.deepEqual(hit(""), [41, 12, 30]);
});

const waiting = (repo: string, n: number) => card(repo, n, { state: state("응답 대기") });
const running = (repo: string, n: number) => card(repo, n, { state: state("진행 중") });

test("C150 (R84): a section opens by default only when it holds a waiting card; a pressed head wins, per grouping and key", () => {
  const cards = [running("o/pki", 1), waiting("o/web", 2), running("o/web", 3), card("o/app", 4, { state: state("완료") })];
  const open = (ui: OverviewUi) => Object.fromEntries(overviewSections(cards, REPOS, ui, new Set()).sections.map((s) => [s.key, s.expanded]));
  assert.deepEqual(open(OVERVIEW_UI), { "o/pki": false, "o/web": true, "o/app": false });
  assert.deepEqual(open({ ...OVERVIEW_UI, mode: "status" }), { need: true, active: false, done: false });
  const pressed = toggleSection(OVERVIEW_UI, "o/web", true);
  assert.deepEqual(pressed.open, { "project:o/web": false });
  assert.deepEqual(open(pressed), { "o/pki": false, "o/web": false, "o/app": false });
  assert.deepEqual(open({ ...pressed, mode: "status" }), { need: true, active: false, done: false }, "the other grouping keeps its own state");
  assert.deepEqual(open(toggleSection(pressed, "o/pki", false)), { "o/pki": true, "o/web": false, "o/app": false });
  assert.deepEqual(open(toggleSection(OVERVIEW_UI, "O/WEB", true)), open(pressed), "a project key is the lower-cased repository");
  // A 상태 head press is kept under its own grouping and read back there (R84 ①, C150).
  const statusPress = toggleSection({ ...OVERVIEW_UI, mode: "status" }, "active", false);
  assert.deepEqual(statusPress.open, { "status:active": true });
  assert.deepEqual(open(statusPress), { need: true, active: true, done: false });
  assert.deepEqual(open({ ...statusPress, mode: "project" }), open(OVERVIEW_UI), "the project view is untouched");
});

test("C154 (R88): overviewSections hides archived cards, or shows only them with the toggle on; an unread archive hides nothing", () => {
  const cards = [waiting("o/web", 1), running("o/web", 2), running("o/pki", 3)];
  const items = [{ repo: "github.com/O/Web", number: 1, archivedAt: AT }];
  const archived = archiveKeys(items);
  const shown = (ui: OverviewUi, set: Set<string> | null) => overviewSections(cards, REPOS, ui, set);
  const plain = shown({ ...OVERVIEW_UI, mode: "status" }, archived);
  assert.deepEqual(plain.sections.map((s) => [s.key, s.cards.map((c) => c.number)]), [["active", [2, 3]]], "the archived waiting card leaves 내 응답 필요");
  assert.equal(plain.archivedCount, 1);
  const box = shown({ ...OVERVIEW_UI, archived: true }, archived);
  assert.deepEqual(box.sections.map((s) => [s.key, s.cards.map((c) => c.number)]), [["o/web", [1]]]);
  const blind = shown(OVERVIEW_UI, null);
  assert.deepEqual(blind.sections.flatMap((s) => s.cards.map((c) => c.number)).sort(), [1, 2, 3], "unread: nothing hidden");
  assert.equal(blind.archivedCount, 0);
  assert.deepEqual(shown({ ...OVERVIEW_UI, archived: true }, null).sections.flatMap((s) => s.cards.map((c) => c.number)).sort(), [1, 2, 3]);
});

test("C151 (R85): while searching every matching section is open — a pressed-shut one included — and the press is kept for afterwards", () => {
  const cards = [running("o/pki", 1), waiting("o/web", 2), running("o/app", 3)];
  const shut = toggleSection(OVERVIEW_UI, "o/web", true);
  const search = overviewSections(cards, REPOS, { ...shut, query: "o/" }, new Set());
  assert.ok(search.searching);
  assert.deepEqual(search.sections.map((s) => [s.key, s.expanded]), [["o/pki", true], ["o/web", true], ["o/app", true]]);
  const narrow = overviewSections(cards, REPOS, { ...shut, query: "app" }, new Set());
  assert.deepEqual(narrow.sections.map((s) => s.key), ["o/app"], "only sections with a match");
  const cleared = overviewSections(cards, REPOS, { ...shut, query: "" }, new Set());
  assert.deepEqual(cleared.sections.map((s) => [s.key, s.expanded]), [["o/pki", false], ["o/web", false], ["o/app", false]]);
  assert.equal(overviewSections(cards, REPOS, { ...shut, query: "없는말" }, new Set()).sections.length, 0);
});

test("C154 (R88): archiveView — a list hides its keys; 설정 필요, out of format and a failed request hide nothing with their warning; loading hides nothing silently", () => {
  const list: ArchiveListOutput = { state: "fresh", source: "harness", checkedAt: AT, value: [{ repo: "O/R", number: 3, archivedAt: AT }] };
  assert.deepEqual([...(archiveView({ data: list, isError: false }).keys ?? [])], ["o/r#3"]);
  assert.equal(archiveView({ data: list, isError: false }).warn, null);
  const unknown = (reason: "설정 필요" | "확인 안 됨"): ArchiveListOutput => ({ state: "unknown", source: "harness", checkedAt: AT, reason, detail: "보관 목록 형식 밖" });
  assert.deepEqual(archiveView({ data: unknown("설정 필요"), isError: false }), { keys: null, warn: "보관 목록 확인 안 됨 — 설정 필요" });
  assert.deepEqual(archiveView({ data: unknown("확인 안 됨"), isError: false }), { keys: null, warn: "보관 목록 확인 안 됨 — 형식 밖 (_workspace/relay/archive.json)" });
  assert.deepEqual(archiveView({ data: undefined, isError: true }), { keys: null, warn: "보관 목록 확인 안 됨" });
  assert.deepEqual(archiveView({ data: list, isError: true }), { keys: null, warn: "보관 목록 확인 안 됨" }, "a failed re-read is a failed request");
  assert.deepEqual(archiveView({ data: undefined, isError: false }), { keys: null, warn: null });
});

test("C154 (R88): archiveState maps the archive-set mutation to the board's busy and 「보관 실패 — <사유>」 — pending, refusal, rejection, success", async () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  let settle: (out: unknown) => void = () => {};
  let fail: (e: Error) => void = () => {};
  const observer = new MutationObserver(client, archiveMutation(client, () => new Promise((resolve, reject) => {
    settle = resolve as never;
    fail = reject;
  })));
  const now = () => archiveState(observer.getCurrentResult());
  assert.deepEqual(now(), { busy: false, failure: null }, "idle");
  const input = { repo: "o/r", issue: 4, archived: true };
  const refused = observer.mutate(input);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(now(), { busy: true, failure: null }, "pending: every button closed");
  settle({ ok: false, reason: "쓰기 실패" });
  await refused;
  assert.deepEqual(now(), { busy: false, failure: "보관 실패 — 쓰기 실패" });
  const rejected = observer.mutate(input).catch(() => {});
  await new Promise((r) => setImmediate(r));
  fail(new Error("boom"));
  await rejected;
  assert.equal(now().busy, false);
  assert.match(now().failure ?? "", /^보관 실패 — 요청 결과 확인 안 됨/);
  const ok = observer.mutate(input);
  await new Promise((r) => setImmediate(r));
  settle({ ok: true, items: [] });
  await ok;
  assert.deepEqual(now(), { busy: false, failure: null }, "success clears the line");
});

test("C154 (R88): archiveMutation sends the input once and puts an ok answer's list in the archive query; a refusal changes nothing", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const before = { state: "fresh", source: "harness", checkedAt: AT, value: [] };
  client.setQueryData(keys.archive(), before);
  const sent: unknown[] = [];
  const items = [{ repo: "o/r", number: 4, archivedAt: AT }];
  let answer: unknown = { ok: false, reason: "쓰기 실패" };
  const observer = new MutationObserver(client, archiveMutation(client, async (input) => {
    sent.push(input);
    return answer as never;
  }, () => Date.parse(AT)));
  await observer.mutate({ repo: "o/r", issue: 4, archived: true });
  assert.deepEqual(sent, [{ repo: "o/r", issue: 4, archived: true }]);
  assert.equal(client.getQueryData(keys.archive()), before, "a refusal leaves the list as it was");
  answer = { ok: true, items };
  await observer.mutate({ repo: "o/r", issue: 4, archived: true });
  assert.equal(sent.length, 2);
  assert.deepEqual(client.getQueryData(keys.archive()), { state: "fresh", source: "harness", checkedAt: AT, value: items });
});

test("C154 (R88): the preload reads the archive list in every overview batch", async () => {
  const calls: string[] = [];
  const list = { state: "fresh", source: "harness", checkedAt: AT, value: [] };
  const rpc = (async (contract: { name: string }) => {
    calls.push(contract.name);
    if (contract.name === "relay.overview") return overviewRpc.output.parse({ ...UI.data.overview, cards: [] });
    if (contract.name === "relay.archive-list") return list;
    return UI.data.approvals;
  }) as never;
  const queryClient = new QueryClient();
  let tick: () => void = () => {};
  const stop = startPreload({
    rpc, queryClient, appState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
    setInterval: ((fn: () => void) => ((tick = fn), 1)) as never, clearInterval: (() => {}) as never,
  });
  const flush = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  await flush();
  assert.equal(calls.filter((n) => n === "relay.archive-list").length, 1);
  assert.deepEqual(queryClient.getQueryData(keys.archive()), list);
  tick();
  await flush();
  assert.equal(calls.filter((n) => n === "relay.archive-list").length, 2, "again with the next overview read");
  stop();
});
