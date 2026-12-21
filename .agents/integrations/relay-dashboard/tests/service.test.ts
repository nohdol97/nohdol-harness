import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { approvalsRpc, epicRpc, overviewRpc } from "../shared/contracts";
import { epicLabel } from "../server/epic-label";
import { createExecutor } from "../server/executor";
import { present } from "../server/model";
import { createService, githubTtlMs } from "../server/service";
import { readPause, readPending } from "../server/sources";
import { DAY, MIN, ago, fakeRunner, fixture, ghRead, harnessRoot, realIssue, realPulls, restReply, viaRegistry, writeJson, type Reply } from "./helpers";

const NOW = Date.parse("2026-11-29T05:00:00Z");
const REPO = "o/r";
const REPO2 = "o/second";
const id = (n: number) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [LS_SHAPE] = fixture<any[]>("paseo-ls.json");
const [ALIVE, ARCHIVED] = Object.values(fixture<Record<string, any>>("paseo-inspect.json"));
const CONTEXT = fixture<any>("session-handoff-context.json");

interface Session { id: string; epic?: string; from?: string; alive: boolean; created: number; name?: string }

class World {
  issues: Record<string, any[]> = { [REPO]: [], [REPO2]: [] };
  prs: Record<string, any[]> = { [REPO]: [], [REPO2]: [] };
  owner: Record<string, string> = { [REPO]: "nohdol97", [REPO2]: "nohdol97" };
  sessions: Session[] = [];
  failing = new Set<string>();
  failingInspect = new Set<string>();
  tokens = 107_856;
  contextReply: ((agent: string) => Reply) | null = null;

  route = (command: string, args: string[]): Reply | undefined => {
    const tool = command === "gh" ? "gh" : command.endsWith("harness") ? "harness" : "paseo";
    if (this.failing.has(tool)) return { fail: "enoent" };
    if (tool === "gh") {
      const read = ghRead(args);
      if (!read) return undefined;
      if (this.failing.has(`gh:${read.repo}`) || this.failing.has(`${read.verb}:${read.repo}`)) return { exitCode: 1 };
      return restReply(read, { issues: this.issues[read.repo], prs: this.prs[read.repo], owner: this.owner[read.repo] });
    }
    if (tool === "paseo") {
      if (args[0] === "ls") return this.sessions.map((s) => ({
        ...LS_SHAPE, id: s.id, shortId: s.id.slice(0, 7), name: s.name ?? "세션", status: s.alive ? "idle" : "closed",
        labels: { ...(s.epic ? { "relay-epic": epicLabel(s.epic) } : {}), ...(s.from ? { "handoff-from": s.from } : {}) },
      }));
      if (args[0] === "inspect") {
        const s = this.sessions.find((x) => x.id === args[1]);
        if (!s || this.failingInspect.has(s.id)) return { exitCode: 1 };
        const base = s.alive ? ALIVE : ARCHIVED;
        return { ...base, Id: s.id, Name: s.name ?? "세션", CreatedAt: new Date(s.created).toISOString(), UpdatedAt: new Date(s.created + MIN).toISOString() };
      }
    }
    if (tool === "harness") {
      const agent = args[3];
      if (this.contextReply) return this.contextReply(agent);
      return this.tokens ? { ...CONTEXT, agentId: agent, tokens: this.tokens } : { exitCode: 3, stdout: JSON.stringify({ agentId: agent, provider: "claude", tokens: null, reason: "no-usage" }) };
    }
    return undefined;
  };
}

const epicIssue = (number: number, extra: Record<string, unknown> = {}) => ({
  number, title: `에픽 ${number}`, state: "OPEN", closedAt: null, updatedAt: ago(NOW, number * MIN), url: `https://github.com/o/r/issues/${number}`,
  author: { login: "nohdol97", is_bot: false }, body: "## 태스크\n- [x] T1 하나\n- [ ] T2 둘\n", comments: [], ...extra,
});

function setup(settings: Record<string, unknown> | (() => Record<string, unknown>), world = new World()) {
  let clock = NOW;
  const { run, calls } = fakeRunner(world.route);
  const service = createService({
    exec: createExecutor(run),
    readSettings: async () => viaRegistry(typeof settings === "function" ? settings() : settings),
    now: () => clock,
  });
  return { service, calls, world, tick: (ms: number) => (clock += ms) };
}

function pendingRecord(root: string, agentId: string, kind: "confirm" | "question", createdAt: string, extra: Record<string, unknown> = {}) {
  const rid = createHash("sha256").update(agentId + createdAt).digest("hex").slice(0, 12);
  const body = kind === "confirm"
    ? { impact: ["클러스터 a"], impactCheckedAt: createdAt, undo: "되돌리기", irreversible: false, confirmWord: "cluster-a" }
    : { options: [{ id: "yes", label: "예", suggested: true }], freeText: false };
  const rec = { version: 1, id: rid, agentId, createdAt, kind, epic: { repo: REPO, issue: 1 }, task: "T2", what: "무엇", why: "왜", ...body, ...extra };
  const bytes = writeJson(join(root, "_workspace/relay/pending", agentId, `${rid}.json`), rec);
  return { rid, fingerprint: createHash("sha256").update(bytes).digest("hex").slice(0, 16) };
}

function marker(root: string, agentId: string, reason: string, extra: Record<string, unknown> = {}) {
  writeJson(join(root, "_workspace/relay/pause", `${agentId}.json`), { version: 1, agentId, reason, requestedAt: ago(NOW, MIN), ...extra });
}

/** Every freshness-bearing object in an output, with its path. */
function freshnessNodes(value: unknown, path = "$", out: [string, any][] = []): [string, any][] {
  if (Array.isArray(value)) value.forEach((v, i) => freshnessNodes(v, `${path}[${i}]`, out));
  else if (value && typeof value === "object") {
    if ("state" in value && ["fresh", "stale", "unknown"].includes((value as any).state)) out.push([path, value]);
    for (const [k, v] of Object.entries(value)) freshnessNodes(v, `${path}.${k}`, out);
  }
  return out;
}

test("C16: present() — checkedAt always, stale past 10 minutes, unknown carries no last value", () => {
  const ok = (age: number) => present({ ok: true, value: 7, checkedAt: NOW - age, source: "github" }, NOW);
  assert.deepEqual(ok(9 * MIN), { state: "fresh", source: "github", checkedAt: ago(NOW, 9 * MIN), value: 7 });
  assert.equal(ok(10 * MIN + 1).state, "stale");
  const failed = present({ ok: false, reason: "확인 안 됨", detail: "gh: exit 1", checkedAt: NOW, source: "github" }, NOW);
  assert.deepEqual(failed, { state: "unknown", source: "github", checkedAt: ago(NOW, 0), reason: "확인 안 됨", detail: "gh: exit 1" });
  assert.equal("value" in failed, false);
});

test("C16·C75: GitHub reads are reused for 15 s (githubTtlMs of a 3-read cycle); a later failure shows unknown without the last value", async () => {
  const root = harnessRoot();
  const world = new World();
  world.issues[REPO] = [epicIssue(1)];
  const { service, calls, tick } = setup({ harnessRoot: root, repositories: [REPO] }, world);
  const gh = () => calls.filter((c) => c.command === "gh").map((c) => ghRead(c.args)!.verb);
  const first = overviewRpc.output.parse(await service.overview());
  assert.equal(first.cards.length, 1);
  // `wait` rebuilds the snapshot (R42), so only the GitHub reuse decides what runs.
  tick(14_000);
  await service.overview({ wait: true });
  assert.deepEqual(gh(), ["repo", "issues"], "second call within 15 s ran no gh command");
  tick(2_000);
  world.failing.add(`gh:${REPO}`);
  const later = overviewRpc.output.parse(await service.overview({ wait: true }));
  assert.deepEqual(later.cards, []);
  const repos = later.repos;
  assert.ok(repos.state === "fresh");
  const read = repos.value[0].read;
  assert.ok(read.state === "unknown" && read.reason === "확인 안 됨" && !("value" in read));
});

test("C16: every output value carries checkedAt (overview, detail, approvals)", async () => {
  const root = harnessRoot();
  const world = new World();
  world.issues[REPO] = [epicIssue(1)];
  world.sessions = [{ id: id(1), epic: `${REPO}#1`, alive: true, created: NOW - DAY }];
  pendingRecord(root, id(1), "confirm", ago(NOW, MIN));
  const { service } = setup({ harnessRoot: root, repositories: [REPO] }, world);
  const outputs = [await service.overview(), await service.epic({ repo: REPO, issue: 1 }), await service.approvals()];
  for (const out of outputs) {
    const nodes = freshnessNodes(out);
    assert.ok(nodes.length >= 2);
    for (const [path, node] of nodes) assert.match(node.checkedAt, /^\d{4}-\d{2}-\d{2}T/, path);
  }
  const card = overviewRpc.output.parse(outputs[0]).cards[0];
  assert.match(card.freshness.checkedAt, /^\d{4}-/);
});

test("C17: empty settings — GitHub and harness areas say 설정 필요, nothing runs", async () => {
  const { service, calls } = setup({}, new World());
  const overview = overviewRpc.output.parse(await service.overview());
  assert.deepEqual([overview.repos.state, overview.repos.state === "unknown" && overview.repos.reason], ["unknown", "설정 필요"]);
  const approvals = approvalsRpc.output.parse(await service.approvals());
  assert.deepEqual([approvals.inbox.state, approvals.inbox.state === "unknown" && approvals.inbox.reason], ["unknown", "설정 필요"]);
  assert.equal(calls.length, 0);
});

test("C17: each failing source makes only its own area unknown", async () => {
  const build = () => {
    const root = harnessRoot();
    const world = new World();
    world.issues[REPO] = [epicIssue(1)];
    world.issues[REPO2] = [epicIssue(2)];
    world.sessions = [{ id: id(1), epic: `${REPO}#1`, alive: true, created: NOW - DAY }];
    return { root, world };
  };
  const cardOf = async (settings: Record<string, unknown>, world: World) => {
    const out = overviewRpc.output.parse(await setup(settings, world).service.overview());
    return { out, card: out.cards.find((c) => c.number === 1) };
  };
  const reasonOf = (s: any) => (s.state === "unknown" ? `${s.source}:${s.reason}` : s.state);

  {
    const { root, world } = build();
    const { out, card } = await cardOf({ harnessRoot: root, repositories: [REPO, REPO2] }, world);
    assert.equal(out.cards.length, 2);
    assert.equal(card!.state.state === "fresh" && card!.state.value, "진행 중");
    assert.equal(card!.session.state === "fresh" && card!.session.value!.context.state, "fresh");
  }
  {
    const { root, world } = build();
    world.failing.add("harness");
    const { card } = await cardOf({ harnessRoot: root, repositories: [REPO] }, world);
    assert.equal(card!.state.state === "fresh" && card!.state.value, "진행 중");
    assert.equal(card!.session.state === "fresh" && reasonOf(card!.session.value!.context), "context:확인 안 됨");
  }
  {
    const { root, world } = build();
    world.tokens = 0;
    const { card } = await cardOf({ harnessRoot: root, repositories: [REPO] }, world);
    const context = card!.session.state === "fresh" ? card!.session.value!.context : null;
    assert.deepEqual(context && context.state === "fresh" && context.value, { tokens: null, reason: "no-usage" }, "exit 3 with a reason is a normal answer");
  }
  {
    // Only exit 0 with tokens, or exit 3 with a reason, is an answer; harness failing any other way is 확인 안 됨.
    const odd: [string, (agent: string) => Reply][] = [
      ["exit 1 with JSON", (agent) => ({ exitCode: 1, stdout: JSON.stringify({ agentId: agent, provider: "claude", tokens: null, reason: "no-usage" }) })],
      ["exit 0 without tokens", (agent) => ({ agentId: agent, provider: "claude", tokens: null, reason: "no-usage" })],
      ["exit 3 with tokens", (agent) => ({ exitCode: 3, stdout: JSON.stringify({ agentId: agent, provider: "claude", tokens: 5, reason: null }) })],
      ["another agent", () => ({ agentId: id(9), provider: "claude", tokens: 5, reason: null })],
      ["traceback", () => ({ exitCode: 1, stdout: "Traceback (most recent call last):" })],
      ["timeout", () => ({ fail: "timeout" })],
    ];
    for (const [name, reply] of odd) {
      const { root, world } = build();
      world.contextReply = reply;
      const { card } = await cardOf({ harnessRoot: root, repositories: [REPO] }, world);
      assert.equal(card!.session.state === "fresh" && reasonOf(card!.session.value!.context), "context:확인 안 됨", name);
    }
  }
  {
    const { root, world } = build();
    world.failing.add("paseo");
    const { out, card } = await cardOf({ harnessRoot: root, repositories: [REPO] }, world);
    assert.equal(reasonOf(card!.state), "paseo:확인 안 됨");
    assert.equal(reasonOf(card!.session), "paseo:확인 안 됨");
    assert.equal(card!.title, "에픽 1", "GitHub part stays normal");
    assert.equal(out.repos.state, "fresh");
  }
  {
    const { root, world } = build();
    const { card } = await cardOf({ harnessRoot: root, repositories: [REPO], paseoCli: "/bin/sh" }, world);
    assert.equal(reasonOf(card!.state), "paseo:설정 필요");
    assert.equal(card!.done, 1);
  }
  {
    // R59 (2026-11-30 GHE revision): without a valid harnessRoot there is no REGISTRY.md, so the list itself needs setting.
    const { world } = build();
    const { out } = await cardOf({ harnessRoot: "/tmp", repositories: [REPO] }, world);
    assert.equal(reasonOf(out.repos), "github:설정 필요");
    assert.deepEqual(out.cards, []);
  }
  {
    const { root, world } = build();
    world.failing.add(`gh:${REPO2}`);
    const { out } = await cardOf({ harnessRoot: root, repositories: [REPO, REPO2] }, world);
    assert.deepEqual(out.cards.map((c) => c.repo), [REPO]);
    const repos = out.repos.state === "fresh" ? out.repos.value : [];
    assert.deepEqual(repos.map((r) => [r.repo, reasonOf(r.read)]), [[REPO, "fresh"], [REPO2, "github:확인 안 됨"]]);
  }
  {
    const { root, world } = build();
    const { out } = await cardOf({ harnessRoot: root, repositories: ["bad repo"] }, world);
    assert.equal(reasonOf(out.repos), "github:설정 필요");
    const tooMany = Array.from({ length: 61 }, (_, i) => `o/r${i}`);
    assert.equal(reasonOf((await cardOf({ harnessRoot: root, repositories: tooMany }, world)).out.repos), "github:설정 필요");
  }
  {
    const { root, world } = build();
    const { out } = await cardOf({ harnessRoot: root, repositories: [REPO], trustedLogins: { [REPO]: ["not a login!"] } }, world);
    const repos = out.repos.state === "fresh" ? out.repos.value : [];
    assert.equal(reasonOf(repos[0].read), "github:설정 필요");
  }
});

test("C17: an unreadable pending directory makes the inbox unknown, not empty", async () => {
  const root = harnessRoot();
  pendingRecord(root, id(1), "question", ago(NOW, MIN));
  const dir = join(root, "_workspace/relay/pending");
  chmodSync(dir, 0o000);
  try {
    const inbox = approvalsRpc.output.parse(await setup({ harnessRoot: root }).service.approvals()).inbox;
    assert.ok(inbox.state === "unknown" && inbox.reason === "확인 안 됨" && inbox.source === "harness");
  } finally {
    chmodSync(dir, 0o755);
  }
});

test("C31: empty trustedLogins trusts the repository read's owner (R161 ⑤); explicit lists replace it", async () => {
  const world = new World();
  world.owner[REPO] = fixture<any>("gh-api-repo.json").owner.login;
  world.issues[REPO] = [epicIssue(1), epicIssue(2, { author: { login: "stranger", is_bot: false } })];
  const viaOwner = setup({ harnessRoot: harnessRoot(), repositories: [REPO] }, world);
  assert.deepEqual(overviewRpc.output.parse(await viaOwner.service.overview()).cards.map((c) => c.number), [1]);
  assert.ok(viaOwner.calls.some((c) => c.args.join(" ") === `api repos/${REPO}`));
  const explicit = setup({ harnessRoot: harnessRoot(), repositories: [REPO], trustedLogins: { [REPO]: ["stranger"] } }, world);
  assert.deepEqual(overviewRpc.output.parse(await explicit.service.overview()).cards.map((c) => c.number), [2]);
  assert.equal(explicit.calls.some((c) => ghRead(c.args)?.verb === "repo"), false);
  const detail = epicRpc.output.parse(await explicit.service.epic({ repo: REPO, issue: 1 }));
  assert.ok(detail.epic.state === "unknown" && detail.epic.reason === "신뢰 안 됨");
});

test("C32: overview order and the 7-day window end to end", async () => {
  const root = harnessRoot();
  const world = new World();
  world.issues[REPO] = [
    epicIssue(3, { updatedAt: ago(NOW, 1) }),
    epicIssue(4, { state: "CLOSED", closedAt: ago(NOW, 6 * DAY) }),
    epicIssue(5, { state: "CLOSED", closedAt: ago(NOW, 8 * DAY) }),
    epicIssue(2),
    epicIssue(1),
  ];
  world.sessions = [
    { id: id(1), epic: `${REPO}#1`, alive: true, created: NOW - DAY },
    { id: id(2), epic: `${REPO}#2`, alive: true, created: NOW - DAY },
    { id: id(3), epic: `${REPO}#3`, alive: false, created: NOW - DAY },
  ];
  pendingRecord(root, id(1), "confirm", ago(NOW, MIN));
  const out = overviewRpc.output.parse(await setup({ harnessRoot: root, repositories: [REPO] }, world).service.overview());
  assert.deepEqual(out.cards.map((c) => [c.number, c.state.state === "fresh" && c.state.value]), [
    [1, "응답 대기"], [2, "진행 중"], [3, "종료 · 원인 확인 안 됨"], [4, "완료"],
  ]);
});

test("C14·C15·C13: epic detail from the real #43 shapes — chain, pause marker, no PR, context", async () => {
  const root = harnessRoot();
  const world = new World();
  world.issues[REPO] = [{ ...realIssue(), number: 1 }];
  world.prs[REPO] = realPulls();
  world.sessions = [
    { id: id(2), epic: `${REPO}#1`, from: id(1), alive: true, created: NOW - 1 * DAY },
    { id: id(1), epic: `${REPO}#1`, alive: false, created: NOW - 2 * DAY },
    // Unlabelled and not a successor (one would end id(2) — R145, C288): joins no epic.
    { id: id(3), alive: true, created: NOW },
  ];
  marker(root, id(2), "after-task");
  const { service } = setup({ harnessRoot: root, repositories: [REPO] }, world);
  const out = epicRpc.output.parse(await service.epic({ repo: REPO, issue: 1 }));
  assert.ok(out.epic.state === "fresh");
  assert.equal(out.epic.value.total, 10);
  assert.match(out.epic.value.latestNext!, /^T5/);
  assert.ok(out.prs.state === "fresh" && out.prs.value.links.length === 0, "연결된 PR 없음 is an empty list, not an error");
  assert.equal(out.prs.value.unlinked, "연결된 PR 없음");
  assert.ok(out.chain.state === "fresh");
  assert.deepEqual(out.chain.value.nodes.map((n) => [n.agentId, n.reason, n.alive]), [
    [id(1), "후속 세션으로 교대", false], [id(2), null, true],
  ]);
  assert.equal(out.chain.value.nodes[1].context.state === "fresh" && out.chain.value.nodes[1].context.value.tokens, 107_856);
  assert.equal(out.state.state === "fresh" && out.state.value, "멈춤 예약됨");
  assert.deepEqual(out.pause.state === "fresh" && out.pause.value, { reason: "after-task", requestedAt: ago(NOW, MIN), honored: false });

  marker(root, id(2), "after-task", { honoredAt: null });
  const honored = epicRpc.output.parse(await service.epic({ repo: REPO, issue: 1, wait: true }));
  assert.equal(honored.state.state === "fresh" && honored.state.value, "종료 · 현재 태스크 뒤 멈춤", "honoredAt is judged by key presence");
  assert.equal(honored.chain.state === "fresh" && honored.chain.value.nodes[1].reason, "현재 태스크 뒤 멈춤");

  for (const bad of [{ agentId: id(9) }, { version: 2 }, { reason: "later" }]) {
    marker(root, id(2), "stop", bad);
    const out2 = epicRpc.output.parse(await service.epic({ repo: REPO, issue: 1, wait: true }));
    assert.ok(out2.pause.state === "unknown" && out2.state.state === "unknown", JSON.stringify(bad));
  }
  const other = epicRpc.output.parse(await service.epic({ repo: "x/y", issue: 1 }));
  assert.ok(other.epic.state === "unknown" && other.epic.reason === "설정 필요");
});

test("C14: an ended last session with a stop marker reads 사용자 중지 on the node", async () => {
  const root = harnessRoot();
  const world = new World();
  world.issues[REPO] = [epicIssue(1)];
  world.sessions = [{ id: id(1), epic: `${REPO}#1`, alive: false, created: NOW - DAY }];
  marker(root, id(1), "stop", { honoredAt: ago(NOW, 1) });
  const out = epicRpc.output.parse(await setup({ harnessRoot: root, repositories: [REPO] }, world).service.epic({ repo: REPO, issue: 1 }));
  assert.equal(out.state.state === "fresh" && out.state.value, "종료 · 사용자 중지");
  assert.equal(out.chain.state === "fresh" && out.chain.value.nodes[0].reason, "사용자 중지");
});

test("R9·C32: approvals inbox — grouped, oldest first, owner-ended flag, malformed and temp files", async () => {
  const root = harnessRoot();
  const world = new World();
  world.sessions = [{ id: id(1), alive: true, created: NOW }, { id: id(2), alive: false, created: NOW }];
  const late = pendingRecord(root, id(1), "confirm", ago(NOW, 1 * MIN));
  const early = pendingRecord(root, id(2), "confirm", ago(NOW, 5 * MIN));
  pendingRecord(root, id(1), "question", ago(NOW, 2 * MIN));
  const dir = join(root, "_workspace/relay/pending");
  writeFileSync(join(dir, id(1), ".abc.tmp"), "{partial");
  writeJson(join(dir, id(1), "0123456789ab.json"), { version: 1, id: "0123456789ab", kind: "confirm" });
  const stray = JSON.parse(readFileSync(join(dir, id(1), `${late.rid}.json`), "utf8"));
  writeJson(join(dir, id(2), `${late.rid}.json`), stray); // valid record in another agent's directory
  writeJson(join(dir, id(1), "ffffffffffff.json"), stray); // valid record under another file name
  writeJson(join(dir, "not-an-agent", "0123456789ab.json"), {});
  const out = approvalsRpc.output.parse(await setup({ harnessRoot: root }, world).service.approvals());
  assert.ok(out.inbox.state === "fresh");
  const { confirm, question, malformed } = out.inbox.value;
  assert.deepEqual(confirm.map((r) => [r.recordId, r.fingerprint]), [[early.rid, early.fingerprint], [late.rid, late.fingerprint]]);
  assert.deepEqual(confirm.map((r) => r.owner.state === "fresh" && r.owner.value.ended), [true, false]);
  assert.equal(question.length, 1);
  assert.equal(malformed, 4);
  world.failing.add("paseo");
  const blind = approvalsRpc.output.parse(await setup({ harnessRoot: root }, world).service.approvals());
  assert.ok(blind.inbox.state === "fresh" && blind.inbox.value.confirm.every((r) => r.owner.state === "unknown"));
});

test("C324 (R160 ⑥): the inbox's confirm records carry no confirmWord — the file has it, no screen uses it", async () => {
  const root = harnessRoot();
  const world = new World();
  world.sessions = [{ id: id(1), alive: true, created: NOW }];
  const { rid } = pendingRecord(root, id(1), "confirm", ago(NOW, MIN));
  assert.equal(JSON.parse(readFileSync(join(root, "_workspace/relay/pending", id(1), `${rid}.json`), "utf8")).confirmWord, "cluster-a");
  const out = await setup({ harnessRoot: root }, world).service.approvals();
  assert.ok(out.inbox.state === "fresh");
  assert.equal(out.inbox.value.confirm.length, 1);
  assert.equal("confirmWord" in out.inbox.value.confirm[0], false);
  approvalsRpc.output.parse(out);
});

test("C18: <private> text never reaches a client response; unclosed hides to the end", async () => {
  const root = harnessRoot();
  const world = new World();
  world.issues[REPO] = [epicIssue(1, {
    title: "제목 <private>TITLESECRET</private>",
    body: "## 태스크\n- [ ] T1 일 <private>TASKSECRET</private>\n<private>\n- [ ] T9 HIDDENTASK\n</private>\n- [x] T2 끝 <private>\nOPENSECRET",
    comments: [{
      author: { login: "nohdol97" }, authorAssociation: "OWNER", createdAt: ago(NOW, MIN),
      body: "### 진행 로그 (2026-11-29)\n- 완료: 공개\n<private>\n- 다음: LOGSECRET\n</private>",
    }],
  })];
  world.sessions = [{ id: id(1), epic: `${REPO}#1`, alive: true, created: NOW, name: "이름 <private>NAMESECRET" }];
  pendingRecord(root, id(1), "confirm", ago(NOW, MIN), {
    what: "할 일 <private>RECSECRET</private>", impact: ["영향 <private>IMPACTSECRET"],
    why: "이유 <private>WHYSECRET</private>", undo: "되돌림 <private>UNDOSECRET</private>", confirmWord: "<private>WORDSECRET</private>",
  });
  pendingRecord(root, id(1), "question", ago(NOW, 2 * MIN), { options: [{ id: "a", label: "선택 <private>LABELSECRET</private>", suggested: false }] });
  world.prs[REPO] = [{
    number: 7, title: "feat: T1 <private>PRSECRET</private>", state: "OPEN", url: "u", updatedAt: "2026-11-29T04:00:00Z", body: "", author: { login: "nohdol97" },
  }];
  const { service } = setup({ harnessRoot: root, repositories: [REPO] }, world);
  const text = JSON.stringify([await service.overview(), await service.epic({ repo: REPO, issue: 1 }), await service.approvals()]);
  for (const secret of ["TITLESECRET", "TASKSECRET", "HIDDENTASK", "OPENSECRET", "LOGSECRET", "NAMESECRET", "RECSECRET", "IMPACTSECRET",
    "WHYSECRET", "UNDOSECRET", "WORDSECRET", "LABELSECRET", "PRSECRET", "private>"]) {
    assert.equal(text.includes(secret), false, secret);
  }
  assert.match(text, /비공개 1줄 숨김/);
  const detail = epicRpc.output.parse(await service.epic({ repo: REPO, issue: 1 }));
  assert.ok(detail.epic.state === "fresh");
  assert.deepEqual(detail.epic.value.tasks.map((t) => t.id), ["T1", "T2"]);
  assert.ok(detail.prs.state === "fresh" && detail.prs.value.links[0].title === "feat: T1 「비공개 1줄 숨김」", "the PR is linked and shown, redacted");
  assert.equal(detail.epic.value.latestNext, null);
});

test("C18: client response schemas carry no env, raw config, timeline, transcript or stdout fields", () => {
  const forbidden = /env|transcript|timeline|stdout|stderr|persistence|session_?id|harnessRoot|paseoCli|settings|config|raw|cwd/i;
  const keys: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node)) {
        if (k === "properties" && v && typeof v === "object") keys.push(...Object.keys(v));
        walk(v);
      }
    }
  };
  for (const rpc of [overviewRpc, epicRpc, approvalsRpc]) walk(z.toJSONSchema(rpc.output, { io: "input" }));
  assert.ok(keys.length > 30);
  assert.deepEqual(keys.filter((k) => forbidden.test(k)), []);
  assert.throws(() => overviewRpc.output.parse({ repos: { state: "unknown", source: "github", checkedAt: "x", reason: "설정 필요", detail: "", env: {} }, cards: [] }));
});

test("R21: RPC inputs are strict and validated", () => {
  assert.throws(() => epicRpc.input.parse({ repo: REPO, issue: 1, extra: true }));
  assert.throws(() => epicRpc.input.parse({ repo: "-x/y", issue: 1 }));
  assert.throws(() => epicRpc.input.parse({ repo: REPO, issue: 0 }));
  assert.deepEqual(epicRpc.input.parse({ repo: REPO, issue: 43 }), { repo: REPO, issue: 43 });
  assert.throws(() => overviewRpc.input.parse({ any: 1 }));
});

test("F1·C16: an unreadable pause marker or pending directory makes pause/state unknown, never 「no marker」", async () => {
  const build = () => {
    const root = harnessRoot();
    const world = new World();
    world.issues[REPO] = [epicIssue(1)];
    world.sessions = [{ id: id(1), epic: `${REPO}#1`, alive: true, created: NOW - DAY }];
    return { root, world, pauseDir: join(root, "_workspace/relay/pause"), file: join(root, "_workspace/relay/pause", `${id(1)}.json`) };
  };
  const detail = async (root: string, world: World) =>
    epicRpc.output.parse(await setup({ harnessRoot: root, repositories: [REPO] }, world).service.epic({ repo: REPO, issue: 1 }));
  const unknownHarness = (s: any) => s.state === "unknown" && s.source === "harness" && s.reason === "확인 안 됨";
  {
    const { root, world, file } = build();
    marker(root, id(1), "stop");
    chmodSync(file, 0o000);
    try {
      const out = await detail(root, world);
      assert.ok(unknownHarness(out.pause) && unknownHarness(out.state), "marker file unreadable");
    } finally {
      chmodSync(file, 0o644);
    }
  }
  {
    const { root, world, pauseDir } = build();
    mkdirSync(pauseDir, { recursive: true });
    chmodSync(pauseDir, 0o300); // lookups work (no marker: ENOENT) but the directory cannot be listed
    try {
      const out = await detail(root, world);
      assert.ok(unknownHarness(out.pause) && unknownHarness(out.state), "pause directory unlistable");
    } finally {
      chmodSync(pauseDir, 0o755);
    }
  }
  {
    const { root, world, file } = build();
    mkdirSync(join(root, "_workspace/relay/pause"), { recursive: true });
    writeFileSync(file, "{broken");
    const out = await detail(root, world);
    assert.ok(unknownHarness(out.pause) && unknownHarness(out.state), "marker JSON broken");
  }
  {
    const { root, world } = build();
    pendingRecord(root, id(2), "question", ago(NOW, MIN));
    const dir = join(root, "_workspace/relay/pending");
    chmodSync(dir, 0o000);
    try {
      const out = await detail(root, world);
      assert.ok(out.pause.state === "fresh" && out.pause.value === null);
      assert.ok(unknownHarness(out.state), "pending directory unreadable while the last session is alive");
    } finally {
      chmodSync(dir, 0o755);
    }
  }
});

test("T8b S2·C16: a FIFO, a symlink, a directory or a file over 16 KiB (even valid JSON padded with spaces) under pending/ or pause/ is read promptly as malformed or unreadable", async () => {
  const root = harnessRoot();
  const owner = join(root, "_workspace/relay/pending", id(1));
  const pauseDir = join(root, "_workspace/relay/pause");
  mkdirSync(owner, { recursive: true });
  mkdirSync(pauseDir, { recursive: true });
  // The symlinks point at a valid record and a valid marker elsewhere, so only not following them refuses them.
  const elsewhere = harnessRoot();
  const linked = pendingRecord(elsewhere, id(1), "question", ago(NOW, MIN));
  marker(elsewhere, id(2), "stop");
  execFileSync("mkfifo", [join(owner, "0123456789ab.json")]);
  symlinkSync(join(elsewhere, "_workspace/relay/pending", id(1), `${linked.rid}.json`), join(owner, `${linked.rid}.json`));
  writeFileSync(join(owner, "0123456789ad.json"), "x".repeat(16 * 1024 + 1));
  execFileSync("mkfifo", [join(pauseDir, `${id(1)}.json`)]);
  symlinkSync(join(elsewhere, "_workspace/relay/pause", `${id(2)}.json`), join(pauseDir, `${id(2)}.json`));
  writeFileSync(join(pauseDir, `${id(3)}.json`), JSON.stringify({ version: 1, agentId: id(3), reason: "stop", pad: "x".repeat(16 * 1024) }));
  // A directory with a record's name, and a valid record padded past 16 KiB with whitespace (still valid JSON).
  mkdirSync(join(owner, "0123456789ae.json"));
  const padded = pendingRecord(root, id(1), "question", ago(NOW, 2 * MIN));
  const paddedPath = join(owner, `${padded.rid}.json`);
  writeFileSync(paddedPath, readFileSync(paddedPath, "utf8") + " ".repeat(16 * 1024));
  mkdirSync(join(pauseDir, `${id(4)}.json`));
  marker(root, id(5), "stop");
  const paddedMarker = join(pauseDir, `${id(5)}.json`);
  writeFileSync(paddedMarker, readFileSync(paddedMarker, "utf8") + " ".repeat(16 * 1024));
  const prompt = <T>(p: Promise<T>) =>
    Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("hung")), 2000).unref())]);
  const pending = await prompt(readPending(root, NOW));
  assert.deepEqual(pending.ok && pending.value, { records: [], malformed: 5 });
  for (const n of [1, 2, 3, 4, 5]) {
    const pause = await prompt(readPause(root, id(n), NOW));
    assert.ok(!pause.ok && pause.source === "harness" && pause.reason === "확인 안 됨", `${n}: ${JSON.stringify(pause)}`);
  }
});

test("S2·C17: a chain member whose inspect fails makes only the Paseo areas unknown", async () => {
  const world = new World();
  world.issues[REPO] = [epicIssue(1)];
  world.sessions = [
    { id: id(1), epic: `${REPO}#1`, alive: false, created: NOW - 2 * DAY },
    { id: id(2), epic: `${REPO}#1`, from: id(1), alive: true, created: NOW - DAY },
  ];
  world.failingInspect.add(id(1));
  const { service } = setup({ harnessRoot: harnessRoot(), repositories: [REPO] }, world);
  const out = epicRpc.output.parse(await service.epic({ repo: REPO, issue: 1 }));
  for (const area of [out.chain, out.state, out.pause]) assert.ok(area.state === "unknown" && area.source === "paseo" && area.reason === "확인 안 됨");
  assert.equal(out.epic.state, "fresh");
  const card = overviewRpc.output.parse(await service.overview()).cards[0];
  assert.ok(card.state.state === "unknown" && card.session.state === "unknown" && card.title === "에픽 1");
});

test("S4: a PR list as long as the query limit may be cut, so unlinked tasks are 확인 안 됨, not 「연결된 PR 없음」", async () => {
  const pr = (n: number) => ({ number: n, title: `chore ${n}`, state: "MERGED", url: "u", updatedAt: "2026-11-29T04:00:00Z", body: "", author: { login: "nohdol97" } });
  for (const [count, expected] of [[100, "확인 안 됨 — 목록 잘림"], [99, "연결된 PR 없음"]] as const) {
    const world = new World();
    world.issues[REPO] = [epicIssue(1)];
    world.prs[REPO] = Array.from({ length: count }, (_, i) => pr(i + 1));
    const out = epicRpc.output.parse(await setup({ harnessRoot: harnessRoot(), repositories: [REPO] }, world).service.epic({ repo: REPO, issue: 1 }));
    assert.ok(out.prs.state === "fresh" && out.prs.value.unlinked === expected, String(count));
  }
});

test("S3: a pending record for a T8a-style task is shown, not counted malformed", async () => {
  const root = harnessRoot();
  const world = new World();
  world.sessions = [{ id: id(1), alive: true, created: NOW }];
  pendingRecord(root, id(1), "confirm", ago(NOW, MIN), { task: "T8a" });
  pendingRecord(root, id(1), "confirm", ago(NOW, 2 * MIN), { task: "T8ab" });
  const inbox = approvalsRpc.output.parse(await setup({ harnessRoot: root }, world).service.approvals()).inbox;
  assert.ok(inbox.state === "fresh");
  assert.deepEqual([inbox.value.confirm.map((r) => r.task), inbox.value.malformed], [["T8a"], 1]);
});

test("C281 (R143): epic detail sends a handed-off session that Paseo still lists as idle as ended", async () => {
  const root = harnessRoot();
  const world = new World();
  world.issues[REPO] = [{ ...realIssue(), number: 1 }];
  world.prs[REPO] = realPulls();
  world.sessions = [
    { id: id(1), epic: `${REPO}#1`, alive: true, created: NOW - 2 * DAY },
    { id: id(2), epic: `${REPO}#1`, from: id(1), alive: true, created: NOW - DAY },
  ];
  const { service } = setup({ harnessRoot: root, repositories: [REPO] }, world);
  const out = epicRpc.output.parse(await service.epic({ repo: REPO, issue: 1 }));
  assert.ok(out.chain.state === "fresh");
  assert.deepEqual(out.chain.value.nodes.map((n) => [n.agentId, n.alive, n.reason]), [
    [id(1), false, "후속 세션으로 교대"], [id(2), true, null],
  ]);
  assert.equal(out.state.state === "fresh" && out.state.value, "진행 중");
});

// ---- 2026-12-16 REST reads (spec R161–R163): C328 the comments page, C329 the cycle cost ----

const note = (n: number, body: string) => ({ author: { login: "nohdol97" }, authorAssociation: "OWNER", createdAt: ago(NOW, (300 - n) * MIN), body });
const logNote = (n: number, next: string) => note(n, `### 진행 로그 (2026-11-29)\n- 완료: T1\n- 다음: ${next}\n`);
const commentReads = (calls: { command: string; args: string[] }[]) => calls.filter((c) => ghRead(c.args)?.verb === "comments").map((c) => c.args.at(-1));

test("C328 (R163): an epic with 250 comments reads only page 3, once, and that page's newest trusted log is 「다음」", async () => {
  const world = new World();
  const comments = Array.from({ length: 250 }, (_, i) => (i === 149 ? logNote(i, "옛 다음") : i === 249 ? logNote(i, "새 다음") : note(i, `코멘트 ${i + 1}`)));
  world.issues[REPO] = [epicIssue(1, { comments })];
  const { service, calls } = setup({ harnessRoot: harnessRoot(), repositories: [REPO] }, world);
  const out = epicRpc.output.parse(await service.epic({ repo: REPO, issue: 1 }));
  assert.ok(out.epic.state === "fresh");
  assert.equal(out.epic.value.latestNext, "새 다음");
  assert.deepEqual(out.epic.value.logs.map((l) => l.next), ["새 다음"], "page 2's log is not read (U63)");
  assert.deepEqual(commentReads(calls), ["repos/o/r/issues/1/comments?per_page=100&page=3"]);
});

test("C328 (R163·R6): the overview reads comments only for kept epics that have some, and a recently closed card keeps its 「다음」", async () => {
  const world = new World();
  world.issues[REPO] = [
    epicIssue(1, { comments: [logNote(1, "하나 다음")] }),
    epicIssue(2),
    epicIssue(3, { state: "CLOSED", closedAt: ago(NOW, DAY), comments: [logNote(3, "셋 다음")] }),
    epicIssue(4, { state: "CLOSED", closedAt: ago(NOW, 8 * DAY), comments: [logNote(4, "넷 다음")] }),
    epicIssue(5, { author: { login: "stranger", is_bot: false }, comments: [logNote(5, "다섯 다음")] }),
  ];
  const { service, calls } = setup({ harnessRoot: harnessRoot(), repositories: [REPO] }, world);
  const out = overviewRpc.output.parse(await service.overview());
  assert.deepEqual(out.cards.map((c) => [c.number, c.latestNext]).sort(), [[1, "하나 다음"], [2, null], [3, "셋 다음"]]);
  assert.deepEqual(commentReads(calls).sort(), ["repos/o/r/issues/1/comments?per_page=100", "repos/o/r/issues/3/comments?per_page=100"]);
});

test("C328 (R163·D192): a failing comments read leaves that repository 「확인 안 됨」 and the other repository as read", async () => {
  const world = new World();
  world.issues[REPO] = [epicIssue(1, { comments: [logNote(1, "하나 다음")] })];
  world.issues[REPO2] = [epicIssue(2, { comments: [logNote(2, "둘 다음")] })];
  world.failing.add(`comments:${REPO}`);
  const out = overviewRpc.output.parse(await setup({ harnessRoot: harnessRoot(), repositories: [REPO, REPO2] }, world).service.overview());
  assert.ok(out.repos.state === "fresh");
  assert.deepEqual(out.repos.value.map((r) => [r.repo, r.read.state]), [[REPO, "unknown"], [REPO2, "fresh"]]);
  assert.deepEqual(out.cards.map((c) => [c.repo, c.number, c.latestNext]), [[REPO2, 2, "둘 다음"]]);
});

test("C329 (R43): the cycle cost counts the list, the overview's comment reads, the PR list and each open epic — 1 + 3 + 1 + 3 = 8, 28.8 s", async () => {
  const world = new World();
  world.issues[REPO] = [
    epicIssue(1, { comments: [logNote(1, "하나")] }),
    epicIssue(2, { comments: [logNote(2, "둘")] }),
    epicIssue(3, { state: "CLOSED", closedAt: ago(NOW, DAY), comments: [logNote(3, "셋")] }),
    epicIssue(4),
    epicIssue(5, { state: "CLOSED", closedAt: ago(NOW, 8 * DAY), comments: [logNote(5, "다섯")] }),
  ];
  const { service, calls, tick } = setup({ harnessRoot: harnessRoot(), repositories: [REPO] }, world);
  const lists = () => calls.filter((c) => ghRead(c.args)?.verb === "issues").length;
  await service.overview();
  assert.equal(githubTtlMs(8), 28_800);
  tick(28_000);
  await service.overview({ wait: true });
  assert.equal(lists(), 1, "28 s later (within 28.8 s) the list is reused");
  tick(1_000);
  await service.overview({ wait: true });
  assert.equal(lists(), 2, "29 s later it is read again");
});
