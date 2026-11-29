import type { ApprovalsOutput, EpicOutput, OverviewOutput } from "../shared/contracts";
import { epicLabel } from "../server/epic-label";
import { createExecutor, type Runner } from "../server/executor";
import { createService } from "../server/service";
import { MIN, ago, fakeRunner, fixture, harnessRoot, viaRegistry, type Reply } from "./helpers";

// A fake GitHub + Paseo for the #46 service tests (snapshot, read cost, parallel verdict): one repository whose
// epics, PRs and sessions the tests set, a runner that can be held or slowed, and per-verb call counts.

export const NOW = Date.parse("2026-11-29T05:00:00Z");
export const REPO = "o/r";
export const OWNER_LOGIN = "nohdol97";
export const sid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;

const [LS_SHAPE] = fixture<any[]>("paseo-ls.json");
const [ALIVE, ARCHIVED] = Object.values(fixture<Record<string, any>>("paseo-inspect.json"));
const CONTEXT = fixture<any>("session-handoff-context.json");

export interface WSession {
  id: string;
  epic?: string;
  from?: string;
  /** The `relay-task` label of a parallel lane's first session (R44). */
  task?: string;
  alive: boolean;
  created: number;
  /** `ls` status when it differs from what `alive` implies (R43: a changed status forces a fresh inspect). */
  lsStatus?: string;
}

export const progressLog = (next: string, at: string) => ({
  author: { login: OWNER_LOGIN }, authorAssociation: "OWNER", createdAt: at, body: `### 진행 로그 (2026-11-29)\n- 완료: T1\n- 다음: ${next}\n`,
});

export function epicIssue(number: number, body: string, extra: Record<string, unknown> = {}) {
  return {
    number, title: `에픽 ${number}`, state: "OPEN", closedAt: null, updatedAt: ago(NOW, number * MIN), url: `https://github.com/${REPO}/issues/${number}`,
    author: { login: OWNER_LOGIN, is_bot: false }, body, comments: [] as unknown[], ...extra,
  };
}

export class ServiceWorld {
  issues: any[] = [];
  prs: any[] = [];
  sessions: WSession[] = [];
  /** gh verbs ("issue list", "repo view", …) that fail with exit 1. */
  failing = new Set<string>();
  /** Each repository's epics (R59 several repositories); unset, every repository answers with `issues`. */
  byRepo: Record<string, any[]> | null = null;

  route = (command: string, args: string[]): Reply | undefined => {
    if (command === "gh") {
      const verb = `${args[0]} ${args[1]}`;
      if (this.failing.has(verb)) return { exitCode: 1 };
      const issues = this.byRepo ? this.byRepo[args[args.indexOf("-R") + 1]] ?? [] : this.issues;
      if (verb === "issue list") return issues;
      if (verb === "issue view") return issues.find((i) => String(i.number) === args[2]) ?? { exitCode: 1 };
      if (verb === "pr list") return this.prs;
      if (verb === "repo view") return { owner: { id: "x", login: OWNER_LOGIN } };
      return undefined;
    }
    if (command === "python3") return { ...CONTEXT, agentId: args[3] };
    if (args[0] === "ls") {
      return this.sessions.map((s) => ({
        ...LS_SHAPE, id: s.id, shortId: s.id.slice(0, 7), name: "세션", status: s.lsStatus ?? (s.alive ? "idle" : "closed"),
        labels: {
          ...(s.epic ? { "relay-epic": epicLabel(s.epic) } : {}),
          ...(s.from ? { "handoff-from": s.from } : {}),
          ...(s.task ? { "relay-task": s.task } : {}),
        },
      }));
    }
    if (args[0] === "inspect") {
      const s = this.sessions.find((x) => x.id === args[1]);
      if (!s) return { exitCode: 1 };
      const base = s.alive ? ALIVE : ARCHIVED;
      return { ...base, Id: s.id, Name: "세션", CreatedAt: new Date(s.created).toISOString(), UpdatedAt: new Date(s.created + MIN).toISOString() };
    }
    return undefined;
  };
}

/** The read service as #46 specifies it (R42 `wait`, `warm`); a loose view so the tests compile before T2 changes the signatures. */
export interface NextService {
  overview(input?: { wait?: boolean }): Promise<OverviewOutput>;
  epic(input: { repo: string; issue: number; wait?: boolean }): Promise<EpicOutput>;
  approvals(): Promise<ApprovalsOutput>;
  warm?: unknown;
}

export const flush = async (rounds = 20) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r));
};

/** The real setTimeout, taken at load: `settle` keeps real time while a test mocks the global timers (C74). */
const realSetTimeout = globalThis.setTimeout;

/** Wait until `count()` stops changing, at most ~2 s of real time. */
export async function settle(count: () => number) {
  let last = -1;
  let stable = 0;
  for (let i = 0; i < 200 && stable < 3; i++) {
    await new Promise((r) => realSetTimeout(r, 10));
    const now = count();
    stable = now === last ? stable + 1 : 0;
    last = now;
  }
}

/** Whether `p` has settled after the pending callbacks run (a held runner keeps an awaiting call pending). */
export async function settledNow(p: Promise<unknown>): Promise<boolean> {
  let done = false;
  p.then(() => (done = true), () => (done = true));
  await flush();
  return done;
}

/** `delayMs`: a fixed wait per command (C115·C116); `serial`: one command at a time, the one-at-a-time reference. */
export interface RunnerTiming {
  delayMs?: (command: string, args: string[]) => number;
  serial?: boolean;
}

export function setupService(world = new ServiceWorld(), settings: Record<string, unknown> = {}, timing: RunnerTiming = {}) {
  let clock = NOW;
  const fake = fakeRunner(world.route);
  let hold: Promise<void> | null = null;
  let release = () => {};
  const inspect = { inFlight: 0, max: 0 };
  /** Delay every gh command by a macrotask, so concurrent callers overlap (C80). */
  let slowGh = false;
  /** Every invocation, recorded before a hold, so a held command still counts as started. */
  const started: string[][] = [];
  /** Each command's start and end, in the order they happened (C116). */
  const events: { kind: "start" | "end"; args: string[] }[] = [];
  const answer: Runner = async (command, args, options) => {
    const delay = timing.delayMs?.(command, args) ?? 0;
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (args[0] !== "inspect") return fake.run(command, args, options);
    inspect.inFlight++;
    inspect.max = Math.max(inspect.max, inspect.inFlight);
    try {
      await new Promise((r) => setTimeout(r, 2));
      return await fake.run(command, args, options);
    } finally {
      inspect.inFlight--;
    }
  };
  let turn: Promise<unknown> = Promise.resolve();
  const run: Runner = async (command, args, options) => {
    started.push([...args]);
    if (hold) await hold;
    if (command === "gh" && slowGh) await new Promise((r) => setImmediate(r));
    const mine = timing.serial ? turn.then(() => recorded()) : recorded();
    if (timing.serial) turn = mine.catch(() => {});
    return mine;
    async function recorded() {
      events.push({ kind: "start", args: [...args] });
      try {
        return await answer(command, args, options);
      } finally {
        events.push({ kind: "end", args: [...args] });
      }
    }
  };
  const service = createService({
    exec: createExecutor(run),
    readSettings: async () => viaRegistry({ harnessRoot: harnessRoot(), repositories: [REPO], paseoCli: "paseo", ...settings }),
    now: () => clock,
  }) as unknown as NextService;
  /** Started commands whose argv starts with `verb` ("issue view", "ls", "inspect"). */
  const count = (verb: string) => started.filter((a) => a.slice(0, verb.split(" ").length).join(" ") === verb).length;
  const inspected = () => started.filter((a) => a[0] === "inspect").map((a) => a[1]);
  return {
    service, world, started, events, count, inspected, inspect,
    now: () => clock,
    tick: (ms: number) => (clock += ms),
    /** Hold every command until the returned function runs. */
    holdAll() {
      hold = new Promise<void>((r) => (release = r));
      return () => {
        hold = null;
        release();
      };
    },
    slow: (on: boolean) => (slowGh = on),
  };
}
