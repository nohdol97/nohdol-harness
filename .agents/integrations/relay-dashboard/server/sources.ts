import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { AGENT_ID, REPO, TASK } from "../shared/patterns";
import { PAGE_SIZE, type ExecOutcome, type ReadCommand } from "./executor";
import { fileOps, openGuarded, type FileOps } from "./file-guard";
import {
  redactPrivate, type GhComment, type GhIssue, type GhPr, type InspectInfo, type IssueHead, type LsAgent, type Marker, type Read, type Source,
} from "./model";

// Adapters: CLI output and harness record files in, validated and redacted values out (spec R4, R11, R22).
// External shapes are parsed loosely (unknown fields ignored) but every field used is type-checked.

const safe = z.string().transform(redactPrivate);
/** REST `user` (R162): a deleted account answers null and reads as `ghost`. */
const author = z.object({ login: z.string() }).nullable().transform((a) => ({ login: a?.login ?? "ghost" }));
/** REST `body` (R162): an issue or PR without a body answers null — the empty text. */
const body = z.string().nullable().transform((b) => b ?? "");
const openOrClosed = z.enum(["open", "closed"]);

// GitHub REST answers (R161·R162) moved to the model's names; states as `gh … --json` gave them (OPEN·CLOSED·MERGED).
export const ghComments = z.array(
  z.object({ user: author, author_association: z.string(), body: safe, created_at: z.string() })
    .transform((c) => ({ author: c.user, authorAssociation: c.author_association, body: c.body, createdAt: c.created_at })),
) satisfies z.ZodType<GhComment[]>;
export const ghIssue = z.object({
  number: z.number().int().positive(),
  title: safe,
  state: openOrClosed,
  closed_at: z.string().nullable(),
  updated_at: z.string(),
  html_url: z.string(),
  body: body.transform(redactPrivate),
  comments: z.number().int().nonnegative(),
  user: author,
}).transform((i) => ({
  number: i.number, title: i.title, state: i.state === "open" ? "OPEN" : "CLOSED", closedAt: i.closed_at, updatedAt: i.updated_at, url: i.html_url,
  body: i.body, author: i.user, commentCount: i.comments,
})) satisfies z.ZodType<IssueHead>;
/** The epic list (R161 ①): the issues endpoint lists PRs too — an item with `pull_request` is dropped before it is checked. */
export const ghIssues = z.preprocess(
  (list) => (Array.isArray(list) ? list.filter((i) => !(i !== null && typeof i === "object" && "pull_request" in i)) : list),
  z.array(ghIssue),
) satisfies z.ZodType<IssueHead[]>;
export const ghPulls = z.array(
  z.object({
    number: z.number().int().positive(),
    title: safe,
    state: openOrClosed,
    merged_at: z.string().nullable(),
    html_url: z.string(),
    updated_at: z.string(),
    body,
    user: author,
  }).transform((p) => ({
    number: p.number, title: p.title, state: p.merged_at !== null ? "MERGED" : p.state === "open" ? "OPEN" : "CLOSED",
    url: p.html_url, updatedAt: p.updated_at, body: p.body, author: p.user,
  })),
) satisfies z.ZodType<GhPr[]>;
export const ghOwner = z.object({ owner: z.object({ login: z.string() }) });

/** The comments read an issue needs (R163): none without comments, page-less up to one page, else the last page — the newest. */
export function commentsRead(repo: string, issue: Pick<IssueHead, "number" | "commentCount">): ReadCommand | null {
  if (issue.commentCount === 0) return null;
  return { kind: "gh-issue-comments", repo, issue: issue.number, page: issue.commentCount <= PAGE_SIZE ? null : Math.ceil(issue.commentCount / PAGE_SIZE) };
}

/** One GitHub read through the caller's reuse or budget (the service's `gh`, the control's `read`). */
export type GhRead = <T>(cmd: ReadCommand, schema: z.ZodType<T>) => Promise<Read<T>>;

/** The issue with its comments (R163); a failed comments read is the answer. Its time is the older of the two reads. */
export async function withComments(read: GhRead, repo: string, head: Extract<Read<IssueHead>, { ok: true }>): Promise<Read<GhIssue>> {
  const { commentCount: _count, ...issue } = head.value;
  const cmd = commentsRead(repo, head.value);
  if (cmd === null) return { ...head, value: { ...issue, comments: [] } };
  const comments = await read(cmd, ghComments);
  return comments.ok ? { ...head, checkedAt: Math.min(head.checkedAt, comments.checkedAt), value: { ...issue, comments: comments.value } } : comments;
}

/** One issue (R161 ②), then its comments — in turn, as its count picks the page (R163). */
export async function readIssue(read: GhRead, repo: string, issue: number): Promise<Read<GhIssue>> {
  const head = await read({ kind: "gh-issue", repo, issue }, ghIssue);
  return head.ok ? withComments(read, repo, head) : head;
}

export const lsAgents = z
  .array(z.object({ id: z.string(), name: safe, status: z.string(), labels: z.record(z.string(), z.string()).default({}) }))
  .transform((agents) => agents.filter((a) => AGENT_ID.test(a.id))) satisfies z.ZodType<LsAgent[]>;
export const inspectInfo = z.object({
  Id: z.string(),
  Name: safe,
  Provider: z.string(),
  Model: z.string().nullable(),
  Status: z.string(),
  Archived: z.boolean(),
  CreatedAt: z.string(),
  UpdatedAt: z.string(),
}) satisfies z.ZodType<InspectInfo>;

const contextReasons = z.enum(["no-record", "unsupported-provider", "no-transcript", "no-usage"]);
export const contextOutput = z.object({
  agentId: z.string(),
  tokens: z.number().int().positive().nullable(),
  reason: contextReasons.nullable(),
});

/** An executor outcome as a read: a failed or malformed answer is 확인 안 됨, never a value. */
export function fromOutcome<T>(outcome: ExecOutcome, source: Source, checkedAt: number, schema: z.ZodType<T>, tool: string): Read<T> {
  if (!outcome.ok) {
    const code = outcome.exitCode === null ? "" : ` ${outcome.exitCode}`;
    return { ok: false, source, checkedAt, reason: "확인 안 됨", detail: `${tool}: ${outcome.error}${code}` };
  }
  return parseJson(outcome.stdout, source, checkedAt, schema, tool);
}

export function parseJson<T>(stdout: string, source: Source, checkedAt: number, schema: z.ZodType<T>, tool: string): Read<T> {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return { ok: false, source, checkedAt, reason: "확인 안 됨", detail: `${tool}: JSON 아님` };
  }
  const parsed = schema.safeParse(json);
  return parsed.success
    ? { ok: true, source, checkedAt, value: parsed.data }
    : { ok: false, source, checkedAt, reason: "확인 안 됨", detail: `${tool}: 형식 다름` };
}

// Pending records and pause markers are both at most 16 KiB.
const MAX_RECORD_BYTES = 16 * 1024;
const NOT_BOUNDED = "ENOTBOUNDED";

/**
 * A harness record file's bytes: never follows a symlink or blocks on a FIFO (security review T8b S2, R119). Anything
 * but a regular file of at most `MAX_RECORD_BYTES` throws with code ELOOP (a symlink), ENOTREG (refused by the lstat
 * check) or ENOTBOUNDED; ENOENT passes through.
 */
async function readRecordFile(path: string, files: FileOps): Promise<Buffer> {
  const file = await openGuarded(path, constants.O_RDONLY, files);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_RECORD_BYTES) throw Object.assign(new Error("not a bounded regular file"), { code: NOT_BOUNDED });
    // Read one byte past the cap so a file that grew after fstat is caught too.
    const buf = Buffer.alloc(MAX_RECORD_BYTES + 1);
    let length = 0;
    for (let n = -1; n !== 0 && length < buf.length; length += n) n = (await file.read(buf, length, buf.length - length)).bytesRead;
    if (length > MAX_RECORD_BYTES) throw Object.assign(new Error("record grew past the cap"), { code: NOT_BOUNDED });
    return buf.subarray(0, length);
  } finally {
    await file.close();
  }
}

const unreadable = (checkedAt: number, detail: string): Read<never> => ({ ok: false, source: "harness", checkedAt, reason: "확인 안 됨", detail });
const code = (e: unknown) => (e as { code?: unknown }).code;

/** Pause marker `_workspace/relay/pause/<agentId>.json` (R10), judged like session-handoff.py `paused`. */
export async function readPause(root: string, agentId: string, checkedAt: number, files: FileOps = fileOps): Promise<Read<Marker | null>> {
  const dir = join(root, "_workspace/relay/pause");
  let bytes: Buffer;
  try {
    bytes = await readRecordFile(join(dir, `${agentId}.json`), files);
  } catch (e) {
    if (code(e) !== "ENOENT") return unreadable(checkedAt, "멈춤 표지 읽기 실패");
    try {
      await readdir(dir);
    } catch (e2) {
      if (code(e2) !== "ENOENT") return unreadable(checkedAt, "멈춤 표지 디렉터리 읽기 실패");
    }
    return { ok: true, source: "harness", checkedAt, value: null };
  }
  let rec: Record<string, unknown>;
  try {
    rec = JSON.parse(bytes.toString("utf8"));
  } catch {
    return unreadable(checkedAt, "멈춤 표지 형식 오류");
  }
  if (!rec || typeof rec !== "object" || rec.version !== 1 || rec.agentId !== agentId || (rec.reason !== "after-task" && rec.reason !== "stop")) {
    return unreadable(checkedAt, "멈춤 표지 형식 오류");
  }
  // Key presence, as in Python: `"honoredAt": null` counts as honored.
  return {
    ok: true,
    source: "harness",
    checkedAt,
    value: { reason: rec.reason, requestedAt: typeof rec.requestedAt === "string" ? rec.requestedAt : null, honored: "honoredAt" in rec },
  };
}

// Pending record schema v1 (spec table; producer relay_pending.rs validate()).
const RECORD_ID = /^[0-9a-f]{12}$/;
const OFFSET_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const offsetTime = z.string().regex(OFFSET_TIME).refine((s) => !Number.isNaN(Date.parse(s)));
const filled = (max: number) => z.string().max(max).refine((s) => s.trim().length > 0).transform(redactPrivate);
const common = {
  version: z.literal(1),
  id: z.string().regex(RECORD_ID),
  agentId: z.string().regex(AGENT_ID),
  createdAt: offsetTime,
  epic: z.strictObject({ repo: z.string().regex(REPO), issue: z.number().int().positive() }).nullable(),
  task: z.string().regex(TASK).nullable(),
  what: filled(300),
  why: z.string().max(1000).transform(redactPrivate),
};
const pendingSchema = z.union([
  z.strictObject({
    ...common,
    kind: z.literal("confirm"),
    impact: z.array(filled(200)).min(1).max(20),
    impactCheckedAt: offsetTime,
    undo: filled(500),
    irreversible: z.boolean(),
    confirmWord: z.string().regex(/^\S{1,80}$/).transform(redactPrivate),
  }),
  z
    .strictObject({
      ...common,
      kind: z.literal("question"),
      options: z.array(z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), label: filled(200), suggested: z.boolean() })).max(6),
      freeText: z.boolean(),
    })
    .refine((r) => r.options.length > 0 || r.freeText)
    .refine((r) => new Set(r.options.map((o) => o.id)).size === r.options.length),
]);
export type PendingRecord = z.infer<typeof pendingSchema> & { fingerprint: string };

/** Every pending record under `_workspace/relay/pending/<agentId>/`; dot-prefixed temp files are skipped, bad ones counted. */
export async function readPending(root: string, checkedAt: number, files: FileOps = fileOps): Promise<Read<{ records: PendingRecord[]; malformed: number }>> {
  const base = join(root, "_workspace/relay/pending");
  const records: PendingRecord[] = [];
  let malformed = 0;
  try {
    let owners;
    try {
      owners = await readdir(base, { withFileTypes: true });
    } catch (e) {
      if (code(e) === "ENOENT") return { ok: true, source: "harness", checkedAt, value: { records, malformed } };
      throw e;
    }
    for (const owner of owners) {
      if (owner.name.startsWith(".")) continue;
      if (!owner.isDirectory()) {
        malformed++;
        continue;
      }
      for (const file of await readdir(join(base, owner.name))) {
        if (file.startsWith(".")) continue;
        const bytes = AGENT_ID.test(owner.name) && /^[0-9a-f]{12}\.json$/.test(file) ? await boundedOrNull(join(base, owner.name, file), files) : null;
        const rec = bytes ? parseRecord(bytes) : null;
        if (rec && rec.agentId === owner.name && `${rec.id}.json` === file) {
          records.push({ ...rec, fingerprint: createHash("sha256").update(bytes!).digest("hex").slice(0, 16) });
        } else malformed++;
      }
    }
  } catch {
    return unreadable(checkedAt, "대기 기록 읽기 실패");
  }
  return { ok: true, source: "harness", checkedAt, value: { records, malformed } };
}

/** A symlink, FIFO, device or oversize file is one malformed record; any other read error makes the whole inbox unreadable. */
async function boundedOrNull(path: string, files: FileOps): Promise<Buffer | null> {
  try {
    return await readRecordFile(path, files);
  } catch (e) {
    if (code(e) === "ELOOP" || code(e) === "ENOTREG" || code(e) === NOT_BOUNDED) return null;
    throw e;
  }
}

function parseRecord(bytes: Buffer) {
  try {
    const parsed = pendingSchema.safeParse(JSON.parse(bytes.toString("utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
