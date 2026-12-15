import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { AGENT_ID, REPO } from "./patterns";

// Read RPC contracts (spec R4, R6–R9, R21). Outputs carry screen fields only: no environment,
// settings, raw CLI output, timeline or transcript (C18). External text is already redacted (R22).

const agentId = z.string().regex(AGENT_ID);
const repo = z.string().regex(REPO);
const issueNumber = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const time = z.string().max(40);
const text = z.string().max(65_536);

export const unknownReasons = ["설정 필요", "확인 안 됨", "신뢰 안 됨"] as const;
export const sources = ["github", "paseo", "harness", "context"] as const;
export const chainStates = [
  "완료", "세션 없음", "응답 대기", "종료 · 사용자 중지", "종료 · 현재 태스크 뒤 멈춤", "멈춤 예약됨", "종료 · 원인 확인 안 됨", "다른 에픽에서 이어짐", "진행 중",
] as const;
export const endReasons = ["완료", "후속 세션으로 교대", "다른 에픽으로 교대", "현재 태스크 뒤 멈춤", "사용자 중지", "원인 확인 안 됨"] as const;
/** Why a task is not a parallel candidate, in the order of the 「병렬 가능 판정」 table (R45); server/parallel.ts re-exports it. */
export const parallelReasons = ["deps-unparsed", "deps-pending", "t0-hold", "held-lane", "held-main", "declared", "pr-open"] as const;
export type ParallelReason = (typeof parallelReasons)[number];

/** A value read longer ago than this is stale (R4); the server marks it, the screen re-derives it (R41). */
export const STALE_AFTER_MS = 10 * 60_000;

/** A value with its source and read time; `unknown` never carries a value (R4). */
export function sourced<T extends z.ZodType>(value: T) {
  const source = z.enum(sources);
  return z.discriminatedUnion("state", [
    z.strictObject({ state: z.enum(["fresh", "stale"]), source, checkedAt: time, value }),
    z.strictObject({ state: z.literal("unknown"), source, checkedAt: time, reason: z.enum(unknownReasons), detail: z.string().max(200) }),
  ]);
}

const context = z.strictObject({
  tokens: z.number().int().nonnegative().nullable(),
  reason: z.enum(["no-record", "unsupported-provider", "no-transcript", "no-usage"]).nullable(),
});

const session = z.strictObject({
  agentId,
  provider: text,
  model: text.nullable(),
  status: text,
  alive: z.boolean(),
  context: sourced(context),
});

const card = z.strictObject({
  repo,
  number: issueNumber,
  title: text,
  url: text,
  issueState: text,
  closedAt: time.nullable(),
  updatedAt: time,
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  latestNext: text.nullable(),
  freshness: z.strictObject({ state: z.enum(["fresh", "stale"]), source: z.literal("github"), checkedAt: time }),
  state: sourced(z.enum(chainStates)),
  session: sourced(session.nullable()),
  /** Candidate count from the epic's last built detail, null before one (R46); lanes with a live session (R44). */
  parallel: z.number().int().nonnegative().nullable(),
  lanesAlive: z.number().int().nonnegative(),
});

export const overviewRpc = defineRpc({
  name: "relay.overview",
  /** `wait`: wait for a new server snapshot (R42, the manual refresh). */
  input: z.strictObject({ wait: z.boolean().optional() }),
  output: z.strictObject({
    /** `project`: a project repository's directory name, null for a settings repository (R59). */
    repos: sourced(z.array(z.strictObject({ repo, project: z.string().nullable(), read: sourced(z.number().int().nonnegative()) }))),
    cards: z.array(card),
    /** `true`: the last overview read from the disk cache, served until the rebuild finishes (R68); absent on a built one. */
    cached: z.boolean().optional(),
  }),
});

const rawComment = z.strictObject({ author: text, createdAt: time, text });

const epic = z.strictObject({
  title: text,
  url: text,
  issueState: text,
  closedAt: time.nullable(),
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  tasks: z.array(z.strictObject({ ordinal: z.number().int().positive(), id: text.nullable(), title: text, done: z.boolean() })),
  taskOutOfFormat: z.array(text),
  logs: z.array(z.strictObject({
    date: time, createdAt: time, author: text,
    done: text.nullable(), next: text.nullable(), blocked: text.nullable(), extra: text.nullable(),
  })),
  untrusted: z.array(rawComment),
  outOfFormat: z.array(rawComment),
  latestNext: text.nullable(),
});

const node = z.strictObject({
  agentId,
  name: text,
  provider: text,
  model: text.nullable(),
  status: text,
  alive: z.boolean(),
  createdAt: time,
  endedAt: time.nullable(),
  predecessorId: agentId.nullable(),
  successorId: agentId.nullable(),
  /** R145: `owner/repo#n` of a successor filed under another epic label. */
  successorEpic: z.string().max(300).nullable(),
  reason: z.enum(endReasons).nullable(),
  context: sourced(context),
});

export const marker = z.strictObject({ reason: z.enum(["after-task", "stop"]), requestedAt: time.nullable(), honored: z.boolean() });

export const epicInput = z.strictObject({ repo, issue: issueNumber, wait: z.boolean().optional() });

export const epicRpc = defineRpc({
  name: "relay.epic",
  input: epicInput,
  output: z.strictObject({
    repo,
    number: issueNumber,
    epic: sourced(epic),
    prs: sourced(z.strictObject({
      links: z.array(z.strictObject({ number: issueNumber, title: text, url: text, state: text, taskIds: z.array(text), epicTaskIds: z.array(text) })),
      /** What a task with no linked PR shows: none, or unknown when the PR list hit its limit. */
      unlinked: z.enum(["연결된 PR 없음", "확인 안 됨 — 목록 잘림"]),
    })),
    chain: sourced(z.strictObject({ nodes: z.array(node) })),
    state: sourced(z.enum(chainStates)),
    pause: sourced(marker.nullable()),
    /** Each open task's parallel verdict (R45) and the parallel lanes (R44). */
    parallel: sourced(z.array(z.strictObject({ id: text, candidate: z.boolean(), reason: z.enum(parallelReasons).nullable() }))),
    lanes: sourced(z.array(z.strictObject({ task: text, nodes: z.array(node) }))),
  }),
});

// The 「내 PR」 view (spec 2026-12-15-relay-my-prs MP-R1·R4·R5): each listed repository's PRs by a trusted login, in R59 order.
const myPr = z.strictObject({ number: issueNumber, title: text, state: text, url: text, updatedAt: time, epics: z.array(issueNumber) });

export const prsRpc = defineRpc({
  name: "relay.prs",
  input: z.strictObject({}),
  output: z.strictObject({
    repos: sourced(z.array(z.strictObject({
      repo,
      project: z.string().nullable(),
      /** `truncated`: the list hit the PR limit (MP-R5); `epicsKnown`: false when the epic issue list was unread (MP-R4). */
      prs: sourced(z.strictObject({ items: z.array(myPr), truncated: z.boolean(), epicsKnown: z.boolean() })),
    }))),
  }),
});

const owner = sourced(z.strictObject({ ended: z.boolean() }));
const recordBase = {
  recordId: z.string().regex(/^[0-9a-f]{12}$/),
  fingerprint: z.string().regex(/^[0-9a-f]{16}$/),
  agentId,
  epic: z.strictObject({ repo, issue: issueNumber }).nullable(),
  task: text.nullable(),
  what: text,
  why: text,
  createdAt: time,
  owner,
};

export const approvalsRpc = defineRpc({
  name: "relay.approvals",
  input: z.strictObject({}),
  output: z.strictObject({
    inbox: sourced(z.strictObject({
      confirm: z.array(z.strictObject({
        ...recordBase,
        kind: z.literal("confirm"),
        impact: z.array(text),
        impactCheckedAt: time,
        undo: text,
        irreversible: z.boolean(),
      })),
      question: z.array(z.strictObject({
        ...recordBase,
        kind: z.literal("question"),
        options: z.array(z.strictObject({ id: text, label: text, suggested: z.boolean() })),
        freeText: z.boolean(),
      })),
      malformed: z.number().int().nonnegative(),
    })),
  }),
});

// The archive list (2026-11-30 묶음·보관 revision, R86·R87): a view setting — which cards the overview hides — kept in
// `<harnessRoot>/_workspace/relay/archive.json`, not part of the overview response (R89).
const archiveItem = z.strictObject({ repo, number: issueNumber, archivedAt: time });

export const archiveListRpc = defineRpc({
  name: "relay.archive-list",
  input: z.strictObject({}),
  output: sourced(z.array(archiveItem)),
});

export const archiveSetRpc = defineRpc({
  name: "relay.archive-set",
  input: z.strictObject({ repo, issue: issueNumber, archived: z.boolean() }),
  /** `items`: the list after the change (or unchanged when none was needed); `reason` is shown as is. */
  output: z.discriminatedUnion("ok", [
    z.strictObject({ ok: z.literal(true), items: z.array(archiveItem) }),
    z.strictObject({ ok: z.literal(false), reason: z.enum(["설정 필요", "보관 목록 형식 밖", "쓰기 실패"]) }),
  ]),
});

export type OverviewOutput = z.infer<typeof overviewRpc.output>;
export type ArchiveListOutput = z.infer<typeof archiveListRpc.output>;
export type ArchiveSetInput = z.infer<typeof archiveSetRpc.input>;
export type ArchiveSetOutput = z.infer<typeof archiveSetRpc.output>;
export type EpicOutput = z.infer<typeof epicRpc.output>;
export type ApprovalsOutput = z.infer<typeof approvalsRpc.output>;
export type PrsOutput = z.infer<typeof prsRpc.output>;
