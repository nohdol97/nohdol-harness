import type { z } from "zod";
import { STALE_AFTER_MS, type ApprovalsOutput, type EpicOutput, type OverviewOutput, type PrsOutput, type epicInput } from "../shared/contracts";
import { diskCache, type EndedEntry } from "./cache";
import { validateConfig, type Check, type Config } from "./config";
import { epicLabel } from "./epic-label";
import { PAGE_SIZE, type ExecOutcome, type Executor, type ReadCommand, type Tools } from "./executor";
import { fileOps, type FileOps } from "./file-guard";
import { GH_CONCURRENCY, INSPECT_CONCURRENCY, OWNER_TTL_MS, limiter } from "./read-limits";
import {
  buildLanes,
  chainMembers,
  deriveChainState,
  filterEpics,
  groupApprovals,
  isAlive,
  linkPrs,
  myPrs,
  parseChecklist,
  parseComments,
  present,
  sameLogin,
  sortCards,
  trustedEpics,
  withReasons,
  type ChainNode,
  type ChainState,
  type GhIssue,
  type InspectInfo,
  type LsAgent,
  type Marker,
  type Read,
  type Source,
} from "./model";
import { launchedTasks } from "./control";
import { epicVerdict } from "./parallel";
import { createSnapshot } from "./snapshot";
import {
  contextOutput, fromOutcome, ghIssues, ghOwner, ghPulls, inspectInfo, lsAgents, parseJson, readIssue, readPause, readPending, withComments,
} from "./sources";

// Read RPC handlers (spec R4, R6–R9, R12). Each area is read on its own, so one failing source or
// setting leaves only its area unknown (C17).

// Read cost (spec R43, D68·D69): GitHub answers are reused for githubTtlMs(one cycle's REST reads), the owner lookup for an hour.
export const GITHUB_TTL_MIN_MS = 15_000;
export const GITHUB_BUDGET_PER_HOUR = 1000;
export { GH_CONCURRENCY, INSPECT_CONCURRENCY, OWNER_TTL_MS };

/** GitHub reuse time for one cycle of `cost` REST reads (1 point each, R161): max(15 s, cost × 3600 s ÷ 1000). */
export function githubTtlMs(cost: number): number {
  return Math.max(GITHUB_TTL_MIN_MS, (cost * 3_600_000) / GITHUB_BUDGET_PER_HOUR);
}

export interface ServiceDeps {
  exec: Executor;
  readSettings: () => Promise<unknown>;
  now?: () => number;
  /** R119: open flags and rename/unlink for the disk reads and writes (default `fileOps`). */
  files?: FileOps;
}

type Failure = Extract<Read<never>, { ok: false }>;
type Context = { tokens: number | null; reason: z.infer<typeof contextOutput>["reason"] };
type Card = OverviewOutput["cards"][number];
type RepoEntry = (OverviewOutput["repos"] & { state: "fresh" })["value"][number];
type PrsEntry = (PrsOutput["repos"] & { state: "fresh" })["value"][number];

const needsSetting = (source: Source, checkedAt: number, check: Check<unknown>): Failure => ({
  ok: false, source, checkedAt, reason: "설정 필요", detail: check.ok ? "" : check.detail,
});

/** A cached response's values by their original read times (R68): older than 10 minutes — or from the future — is stale. */
export function restamp<T>(value: T, at: number): T {
  if (Array.isArray(value)) return value.map((v) => restamp(v, at)) as T;
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = restamp(v, at);
  if ((out.state === "fresh" || out.state === "stale") && typeof out.checkedAt === "string") {
    const age = at - Date.parse(out.checkedAt);
    out.state = age >= 0 && age <= STALE_AFTER_MS ? "fresh" : "stale";
  }
  return out as T;
}

/**
 * The trusted logins as they apply to `repos` (R68, R74): each repository's logins, lower-cased and sorted; null when
 * any repository's cell is invalid, so a cached overview built under other trusted logins is never shown.
 */
export function trustFingerprint(config: Config, repos: string[]): string | null {
  const lists: string[][] = [];
  for (const repo of repos) {
    const check = config.trustedLogins(repo);
    if (!check.ok) return null;
    lists.push(check.value.map((l) => l.toLowerCase()).sort());
  }
  return JSON.stringify(lists);
}

export function createService({ exec, readSettings, now = Date.now, files = fileOps }: ServiceDeps) {
  // GitHub answers are reused (R43); failures are not cached. Identical concurrent reads share one run (R43).
  const ghCache = new Map<string, { checkedAt: number; stdout: string }>();
  const ghInFlight = new Map<string, Promise<{ checkedAt: number; outcome: ExecOutcome }>>();
  /** One cycle's GitHub REST reads, from the last built overview (R43); 0 until one is built, which gives the 15 s floor. */
  let cycleCost = 0;
  /** An ended session's last inspect and the `ls` status it was read under; reused while that status holds (R43, D69). */
  const endedInspects = new Map<string, { lsStatus: string; read: Extract<Read<InspectInfo>, { ok: true }> }>();
  // Disk cache (R67~R73): the harness root of the last call (null: no cache), whether `endedInspects` changed since it was
  // written, and one write at a time so an older snapshot never lands after a newer one.
  let cacheRoot: string | null = null;
  let endedDirty = false;
  let hydration: { root: string; done: Promise<void> } | null = null;
  let writing: Promise<unknown> = Promise.resolve();
  const afterWrites = (task: () => Promise<void>) => (writing = writing.then(task, task));
  /** Each epic's candidate count from its last built detail; a card shows null until one is built (R46). */
  const parallelCounts = new Map<string, number | null>();
  /** One `inspect` limit for the whole service: the warm-up and the preload read every open epic at once (R43). */
  const inspectSlot = limiter(INSPECT_CONCURRENCY);
  /** One `gh` limit for the whole service: a cold overview starts every repository's list and every epic's comments at once (R164). */
  const ghSlot = limiter(GH_CONCURRENCY);

  /** The reads of one RPC call; the agent list, each inspect and the pending records are read once per call. */
  function reads(config: Config) {
    const tools: Tools = {
      paseoCli: config.paseoCli.ok ? config.paseoCli.value : "",
      harnessRoot: config.harnessRoot.ok ? config.harnessRoot.value : "",
    };
    const memo = new Map<string, Promise<unknown>>();
    const once = <T>(key: string, load: () => Promise<T>): Promise<T> => {
      if (!memo.has(key)) memo.set(key, load());
      return memo.get(key) as Promise<T>;
    };

    async function gh<T>(cmd: ReadCommand, schema: z.ZodType<T>): Promise<Read<T>> {
      const key = JSON.stringify(cmd);
      const hit = ghCache.get(key);
      const ttl = cmd.kind === "gh-repo" ? OWNER_TTL_MS : githubTtlMs(cycleCost);
      if (hit && now() - hit.checkedAt < ttl) return parseJson(hit.stdout, "github", hit.checkedAt, schema, "gh");
      let flight = ghInFlight.get(key);
      if (!flight) {
        const checkedAt = now();
        const run: Promise<{ checkedAt: number; outcome: ExecOutcome }> = ghSlot(() => exec(cmd, tools))
          .then((outcome) => {
            if (outcome.ok) ghCache.set(key, { checkedAt, stdout: outcome.stdout });
            return { checkedAt, outcome };
          })
          .finally(() => ghInFlight.delete(key));
        flight = run;
        ghInFlight.set(key, flight);
      }
      const { checkedAt, outcome } = await flight;
      return fromOutcome(outcome, "github", checkedAt, schema, "gh");
    }

    const paseo = <T>(cmd: ReadCommand, schema: z.ZodType<T>) =>
      once(JSON.stringify(cmd), async (): Promise<Read<T>> => {
        const checkedAt = now();
        if (!config.paseoCli.ok) return needsSetting("paseo", checkedAt, config.paseoCli);
        const run = () => exec(cmd, tools);
        return fromOutcome(await (cmd.kind === "paseo-inspect" ? inspectSlot(run) : run()), "paseo", checkedAt, schema, "paseo");
      });
    const inspect = (agentId: string) => paseo<InspectInfo>({ kind: "paseo-inspect", agentId }, inspectInfo);
    /** A chain member's inspect: an ended one is reused while its `ls` status is unchanged, a live one is read (R43). */
    async function memberInspect({ id, status }: LsAgent): Promise<Read<InspectInfo>> {
      const kept = endedInspects.get(id);
      if (kept && kept.lsStatus === status) return kept.read;
      const read = await inspect(id);
      // Delete first so the map's order stays oldest-first for the disk file's bound (R70).
      if (endedInspects.delete(id)) endedDirty = true;
      if (read.ok && !isAlive(read.value.Status, read.value.Archived)) {
        endedInspects.set(id, { lsStatus: status, read });
        endedDirty = true;
      }
      return read;
    }

    async function trusted(repo: string): Promise<Read<string[]>> {
      const check = config.trustedLogins(repo);
      if (!check.ok) return needsSetting("github", now(), check);
      if (check.value.length) return { ok: true, source: "github", checkedAt: now(), value: check.value };
      const owner = await gh({ kind: "gh-repo", repo }, ghOwner);
      return owner.ok ? { ...owner, value: [owner.value.owner.login] } : owner;
    }

    /** The main chain and the parallel lanes (R44); chain state, the card's session and R14 use the main chain only. */
    async function lanes(repo: string, issue: number): Promise<Read<ReturnType<typeof buildLanes>>> {
      const list = await paseo<LsAgent[]>({ kind: "paseo-ls" }, lsAgents);
      if (!list.ok) return list;
      const label = epicLabel(`${repo}#${issue}`);
      const members = chainMembers(list.value, label);
      const reads = await Promise.all(members.map(memberInspect));
      const infos = new Map<string, InspectInfo>();
      for (const [i, info] of reads.entries()) {
        if (!info.ok) return info;
        infos.set(members[i].id, info.value);
      }
      return { ...list, value: buildLanes(list.value, label, infos) };
    }

    function harness<T>(load: (root: string, checkedAt: number) => Promise<Read<T>>): Promise<Read<T>> {
      const checkedAt = now();
      return config.harnessRoot.ok ? load(config.harnessRoot.value, checkedAt) : Promise.resolve(needsSetting("harness", checkedAt, config.harnessRoot));
    }
    const pending = () => once("pending", () => harness((root, at) => readPending(root, at, files)));
    const lastMarker = (nodes: ChainNode[]): Promise<Read<Marker | null>> => {
      const last = nodes.at(-1);
      return last ? harness((root, at) => readPause(root, last.agentId, at, files)) : Promise.resolve({ ok: true, source: "harness", checkedAt: now(), value: null });
    };

    async function context(agentId: string): Promise<Read<Context>> {
      const checkedAt = now();
      if (!config.harnessRoot.ok) return needsSetting("context", checkedAt, config.harnessRoot);
      const outcome = await exec({ kind: "context", agentId }, tools);
      // Exit 3 with a reason is the helper's normal 「no tokens」 answer (R12); any other failure is 확인 안 됨.
      const noTokens = !outcome.ok && outcome.error === "failed" && outcome.exitCode === 3;
      const read = fromOutcome(noTokens ? { ok: true, stdout: outcome.stdout } : outcome, "context", checkedAt, contextOutput, "python3");
      if (!read.ok) return read;
      const { agentId: id, tokens, reason } = read.value;
      return id === agentId && (noTokens ? tokens === null && reason !== null : tokens !== null && reason === null)
        ? { ...read, value: { tokens, reason } }
        : { ok: false, source: "context", checkedAt, reason: "확인 안 됨", detail: "python3: 형식 다름" };
    }

    /** Chain state by the single rule, plus the last session's marker it read. */
    async function state(issue: GhIssue, nodes: Read<ChainNode[]>, laneAlive: boolean) {
      const last = nodes.ok ? nodes.value.at(-1) ?? null : null;
      const records = last?.alive ? await pending() : null;
      const marker = await lastMarker(nodes.ok ? nodes.value : []);
      const derived = deriveChainState({
        paseoKnown: nodes.ok,
        issueClosed: issue.state !== "OPEN",
        checklist: parseChecklist(issue.body),
        last,
        laneAlive,
        pendingCount: !records ? 0 : records.ok ? records.value.records.filter((r) => r.agentId === last!.agentId).length : undefined,
        marker: marker.ok ? marker.value : undefined,
      });
      const read: Read<ChainState> = typeof derived === "string"
        ? { ok: true, source: "paseo", checkedAt: now(), value: derived }
        : ((!nodes.ok ? nodes : records && !records.ok ? records : marker) as Failure);
      return { read, marker };
    }

    async function session(node: ChainNode | undefined, at: number) {
      if (!node) return null;
      const { agentId, provider, model, status, alive } = node;
      return { agentId, provider, model, status, alive, context: present(await context(agentId), at) };
    }

    const withContext = (nodes: ChainNode[], chainState: ChainState | null, at: number, marker?: Marker | null) =>
      Promise.all(withReasons(nodes, chainState, marker).map(async (n) => ({ ...n, context: present(await context(n.agentId), at) })));

    async function nodesWithContext(nodes: Read<ChainNode[]>, chainState: ChainState | null, at: number, marker?: Marker | null) {
      return nodes.ok ? { ...nodes, value: { nodes: await withContext(nodes.value, chainState, at, marker) } } : nodes;
    }

    return { gh, trusted, lanes, state, pending, inspect, lastMarker, session, withContext, nodesWithContext };
  }

  const liveLanes = (split: Read<ReturnType<typeof buildLanes>>) => (split.ok ? split.value.lanes.filter((l) => l.nodes.some((n) => n.alive)).length : 0);
  /** R126: a lane with a live session, or one launched through this process less than 2 minutes ago (R47). */
  const laneActive = (split: Read<ReturnType<typeof buildLanes>>, epic: string, at: number) => liveLanes(split) > 0 || launchedTasks(exec, epic, at).length > 0;
  const mainOf = (split: Read<ReturnType<typeof buildLanes>>): Read<ChainNode[]> => (split.ok ? { ...split, value: split.value.main } : split);

  /** Merges the ended inspects on disk into memory once per root, before the first read of a build (R69). */
  function hydrate(root: string | null): Promise<void> {
    cacheRoot = root;
    if (root === null) return Promise.resolve();
    if (hydration?.root !== root) {
      hydration = {
        root,
        done: diskCache(root).loadEnded().then((entries) => {
          for (const [id, { lsStatus, checkedAt, value }] of entries) {
            if (!endedInspects.has(id)) endedInspects.set(id, { lsStatus, read: { ok: true, source: "paseo", checkedAt, value } });
          }
        }),
      };
    }
    return hydration.done;
  }

  /** Writes the ended inspects when a build changed them; a failed write is dropped (R71). */
  function flushEnded(): Promise<void> {
    if (cacheRoot === null || !endedDirty) return Promise.resolve();
    endedDirty = false;
    const entries = new Map<string, EndedEntry>([...endedInspects].map(([id, { lsStatus, read }]) => [id, { lsStatus, checkedAt: read.checkedAt, value: read.value }]));
    return afterWrites(() => diskCache(cacheRoot).saveEnded(entries)) as Promise<void>;
  }

  const load = async () => {
    const config = validateConfig(await readSettings());
    await hydrate(config.harnessRoot.ok ? config.harnessRoot.value : null);
    return { config, r: reads(config), at: now() };
  };

  async function buildOverview(): Promise<OverviewOutput> {
    const { config, r, at } = await load();
    if (!config.repositories.ok) return { repos: present(needsSetting("github", at, config.repositories), at), cards: [] };
    // R64: repositories and the cards within each are built at once; joined in list order, the answer is the one-at-a-time one.
    type Built = { cost: number; repo: RepoEntry; entries: { state: ChainState | null; updatedAt: string; card: Card }[] };
    const built = await Promise.all(config.repositories.value.map(async (repo): Promise<Built> => {
      const project = config.projects.get(repo) ?? null;
      const trusted = await r.trusted(repo);
      const issues = trusted.ok ? await r.gh({ kind: "gh-issues", repo }, ghIssues) : trusted;
      if (!trusted.ok || !issues.ok) return { cost: 1, repo: { repo, project, read: present(issues as Failure, at) }, entries: [] };
      // R163: each kept epic's comments, for its 「다음」 — one read per epic that has any; one failure leaves the repository unknown (D192).
      const heads = filterEpics(issues.value, trusted.value, at);
      const withNotes = await Promise.all(heads.map((head) => withComments(r.gh, repo, { ...issues, value: head })));
      const listCost = 1 + heads.filter((h) => h.commentCount > 0).length;
      const kept: Extract<Read<GhIssue>, { ok: true }>[] = [];
      for (const one of withNotes) {
        if (!one.ok) return { cost: listCost, repo: { repo, project, read: present(one, at) }, entries: [] };
        kept.push(one);
      }
      const open = kept.filter((k) => k.value.state === "OPEN").length;
      const entries = await Promise.all(kept.map(async ({ value: issue, checkedAt }): Promise<Built["entries"][number]> => {
        // A card is as fresh as the older of the list and its comments (R163).
        const listed = present({ ...issues, checkedAt }, at) as { state: "fresh" | "stale"; checkedAt: string };
        const split = await r.lanes(repo, issue.number);
        const nodes = mainOf(split);
        const { read } = await r.state(issue, nodes, laneActive(split, `${repo}#${issue.number}`, at));
        const checklist = parseChecklist(issue.body);
        const session = nodes.ok ? { ...nodes, value: await r.session(nodes.value.at(-1), at) } : nodes;
        return {
          state: read.ok ? read.value : null,
          updatedAt: issue.updatedAt,
          card: {
            repo,
            number: issue.number,
            title: issue.title,
            url: issue.url,
            issueState: issue.state,
            closedAt: issue.closedAt,
            updatedAt: issue.updatedAt,
            done: checklist.done,
            total: checklist.total,
            latestNext: parseComments(issue.comments).latestNext,
            freshness: { state: listed.state, source: "github", checkedAt: listed.checkedAt },
            state: present(read, at),
            session: present(session, at),
            parallel: issue.state === "OPEN" ? parallelCounts.get(`${repo}#${issue.number}`) ?? null : null,
            lanesAlive: liveLanes(split),
          },
        };
      }));
      // R43: the list and the comment reads above, then the PR list and each open epic's issue read its detail makes.
      return { cost: listCost + (open ? 1 + open : 0), repo: { repo, project, read: present({ ...issues, value: kept.length }, at) }, entries };
    }));
    cycleCost = built.reduce((sum, b) => sum + b.cost, 0);
    const repos: OverviewOutput["repos"] = { state: "fresh", source: "github", checkedAt: new Date(at).toISOString(), value: built.map((b) => b.repo) };
    const out: OverviewOutput = { repos, cards: sortCards(built.flatMap((b) => b.entries)).map((e) => e.card) };
    // R69·R70: an overview that read at least one repository is the next start's first answer; one that read none is not kept.
    const trusted = trustFingerprint(config, config.repositories.value);
    if (cacheRoot !== null && built.some((b) => b.repo.read.state !== "unknown")) {
      const root = cacheRoot;
      await afterWrites(() => diskCache(root).saveOverview(out, trusted ?? ""));
    }
    await flushEnded();
    return out;
  }

  async function buildEpic(repo: string, issue: number): Promise<EpicOutput> {
    const { config, r, at } = await load();
    const listed = config.repositories.ok && config.repositories.value.includes(repo);
    // R65: the GitHub reads start with the chain's; the PR and list reads are dropped unread when the epic is not trusted.
    const github = async () => {
      if (!listed) return null;
      const prs = r.gh({ kind: "gh-pulls", repo }, ghPulls);
      const list = r.gh({ kind: "gh-issues", repo }, ghIssues);
      const view = r.trusted(repo).then(async (trusted) => ({
        trusted, read: (trusted.ok ? await readIssue(r.gh, repo, issue) : trusted) as Read<GhIssue>,
      }));
      // Awaited together so no started read is left unobserved if another rejects.
      const [{ trusted, read }, prsRead, listRead] = await Promise.all([view, prs, list]);
      return { trusted, read, prs: prsRead, list: listRead };
    };
    const [split, reads] = await Promise.all([r.lanes(repo, issue), github()]);
    const nodes = mainOf(split);
    const lanes = present(split.ok
      ? { ...split, value: await Promise.all(split.value.lanes.map(async (l) => ({ task: l.task, nodes: await r.withContext(l.nodes, null, at) }))) }
      : split, at);
    const key = `${repo}#${issue}`;
    // Without a trusted epic issue, the GitHub areas, the state and the verdict are unknown; the chain and lanes still show.
    const blank = async (failure: Failure): Promise<EpicOutput> => {
      parallelCounts.set(key, null);
      return {
        repo, number: issue,
        epic: present(failure, at), prs: present(failure, at), state: present(failure, at),
        chain: present(await r.nodesWithContext(nodes, null, at), at),
        pause: present(nodes.ok ? await r.lastMarker(nodes.value) : nodes, at),
        parallel: present(failure, at),
        lanes,
      };
    };
    if (!reads) return blank(needsSetting("github", at, { ok: false, detail: "관제 저장소에 없는 저장소" }));
    const { trusted, read, prs, list } = reads;
    if (!trusted.ok) return blank(trusted);
    if (!read.ok) return blank(read);
    if (!trusted.value.some((login) => sameLogin(login, read.value.author.login))) {
      return blank({ ok: false, source: "github", checkedAt: read.checkedAt, reason: "신뢰 안 됨", detail: "신뢰 로그인 밖의 작성자" });
    }
    const value = read.value;
    const checklist = parseChecklist(value.body);
    const digest = parseComments(value.comments);
    const taskIds = checklist.tasks.flatMap((t) => (t.id ? [t.id] : []));
    const links = prs.ok ? linkPrs(repo, issue, taskIds, prs.value, trusted.value) : [];
    const { read: chainState, marker } = await r.state(value, nodes, laneActive(split, key, at));
    // R45·R46: the verdict uses this cycle's reads only, plus the lanes the control just launched (R47).
    const parallel = epicVerdict({
      repo, issue, view: read, trusted: trusted.value, now: at, lanes: split, prs, list, launched: launchedTasks(exec, key, at),
    });
    parallelCounts.set(key, parallel.ok ? parallel.value.filter((v) => v.candidate).length : null);
    return {
      repo,
      number: issue,
      epic: present({
        ...read,
        value: {
          title: value.title, url: value.url, issueState: value.state, closedAt: value.closedAt,
          done: checklist.done, total: checklist.total, tasks: checklist.tasks, taskOutOfFormat: checklist.outOfFormat,
          logs: digest.logs, untrusted: digest.untrusted, outOfFormat: digest.outOfFormat, latestNext: digest.latestNext,
        },
      }, at),
      prs: present(prs.ok ? {
        ...prs,
        value: {
          links,
          // A full page may have cut older PRs off, so a task without a link is not known to have none (R7).
          unlinked: prs.value.length >= PAGE_SIZE ? "확인 안 됨 — 목록 잘림" as const : "연결된 PR 없음" as const,
        },
      } : prs, at),
      chain: present(await r.nodesWithContext(nodes, chainState.ok ? chainState.value : null, at, marker.ok ? marker.value : null), at),
      state: present(chainState, at),
      pause: present(nodes.ok ? marker : nodes, at),
      parallel: present(parallel, at),
      lanes,
    };
  }

  // Snapshots (R42): the overview, and each epic's detail on its own.
  let built = false;
  let firstTaken = false;
  const overviewSnapshot = createSnapshot(async () => {
    const out = await buildOverview();
    built = true;
    return out;
  }, { now });
  const epicSnapshots = new Map<string, ReturnType<typeof createSnapshot<EpicOutput>>>();

  /** The last overview on disk, its values keeping their own read times; null when none fits the current settings (R68). */
  async function cachedOverview(): Promise<OverviewOutput | null> {
    const config = validateConfig(await readSettings());
    if (!config.harnessRoot.ok || !config.repositories.ok) return null;
    const file = await diskCache(config.harnessRoot.value).loadOverview();
    const saved = file?.overview;
    if (!file || !saved || saved.repos.state === "unknown") return null;
    // Repositories no longer listed, or listed under another project directory (R76), are not shown, even for a moment.
    const listed = (repos: { repo: string; project: string | null }[]) => JSON.stringify(repos.map((r) => [r.repo, r.project]));
    if (listed(saved.repos.value) !== listed(config.repositories.value.map((repo) => ({ repo, project: config.projects.get(repo) ?? null })))) return null;
    // Nor cards built under other trusted logins, nor under an invalid cell (R6, R74).
    if (trustFingerprint(config, config.repositories.value) !== file.trusted) return null;
    return { ...restamp(saved, now()), cached: true };
  }

  /**
   * R68: the first request of a service that has built nothing yet starts the rebuild and, when a saved overview fits,
   * answers with it marked `cached`; every later request waits for the rebuild as usual. `wait` requests never get it.
   */
  async function overview({ wait }: { wait?: boolean } = {}): Promise<OverviewOutput> {
    if (wait || firstTaken) return overviewSnapshot.get({ wait });
    firstTaken = true;
    const next = overviewSnapshot.get();
    const cached = await cachedOverview().catch(() => null);
    if (!cached || built) return next;
    next.catch(() => {});
    return cached;
  }

  function epic({ repo, issue, wait }: z.infer<typeof epicInput>): Promise<EpicOutput> {
    const key = `${repo}#${issue}`;
    let snapshot = epicSnapshots.get(key);
    if (!snapshot) epicSnapshots.set(key, (snapshot = createSnapshot(async () => {
      const out = await buildEpic(repo, issue);
      await flushEnded();
      return out;
    }, { now })));
    return snapshot.get({ wait });
  }

  /** The warm-up at load (R42): the overview and every open epic's detail, unasked. */
  async function warm(): Promise<void> {
    const { cards } = await overviewSnapshot.get();
    await Promise.all(cards.filter((c) => c.issueState === "OPEN").map((c) => epic({ repo: c.repo, issue: c.number })));
  }

  async function approvals(): Promise<ApprovalsOutput> {
    const { r, at } = await load();
    const read = await r.pending();
    if (!read.ok) return { inbox: present(read, at) };
    const owners = new Map<string, Read<{ ended: boolean }>>();
    for (const agentId of new Set(read.value.records.map((rec) => rec.agentId))) {
      const info = await r.inspect(agentId);
      owners.set(agentId, info.ok ? { ...info, value: { ended: !isAlive(info.value.Status, info.value.Archived) } } : info);
    }
    const shown = read.value.records.map(({ version, id, ...rec }) => ({ ...rec, recordId: id, owner: present(owners.get(rec.agentId)!, at) }));
    const { confirm, question } = groupApprovals(shown);
    return {
      inbox: present({
        ...read,
        value: {
          // confirmWord stays in the file (R11) but no screen uses it (R160, R21).
          confirm: confirm.flatMap((x) => {
            if (x.kind !== "confirm") return [];
            const { confirmWord, ...rest } = x;
            return [rest];
          }),
          question: question.flatMap((x) => (x.kind === "question" ? [x] : [])),
          malformed: read.value.malformed,
        },
      }, at),
    };
  }

  /**
   * The 「내 PR」 view (spec 2026-12-15-relay-my-prs MP-R1~R6): per listed repository, its trusted logins, then its PR list and
   * epic issue list through the GitHub reuse (R43). No snapshot (MP-D6); one repository's failure leaves only it unknown.
   */
  async function prs(): Promise<PrsOutput> {
    const { config, r, at } = await load();
    if (!config.repositories.ok) return { repos: present(needsSetting("github", at, config.repositories), at) };
    const value = await Promise.all(config.repositories.value.map(async (repo): Promise<PrsEntry> => {
      const project = config.projects.get(repo) ?? null;
      const trusted = await r.trusted(repo);
      if (!trusted.ok) return { repo, project, prs: present(trusted as Failure, at) };
      const [list, issues] = await Promise.all([r.gh({ kind: "gh-pulls", repo }, ghPulls), r.gh({ kind: "gh-issues", repo }, ghIssues)]);
      if (!list.ok) return { repo, project, prs: present(list as Failure, at) };
      const epics = issues.ok ? trustedEpics(issues.value, trusted.value) : null;
      return {
        repo, project,
        prs: present({ ...list, value: { items: myPrs(repo, list.value, trusted.value, epics), epicsKnown: epics !== null } }, at),
      };
    }));
    return { repos: { state: "fresh", source: "github", checkedAt: new Date(at).toISOString(), value } };
  }

  return { overview, epic, approvals, prs, warm };
}
