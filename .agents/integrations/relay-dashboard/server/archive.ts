import { constants } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { archiveSetRpc, type ArchiveListOutput, type ArchiveSetOutput } from "../shared/contracts";
import { canonicalRepo, REPO, repoKey } from "../shared/patterns";
import { writeAtomic } from "./atomic";
import { validateConfig } from "./config";
import { fileOps, openGuarded, type FileOps } from "./file-guard";
import type { ServiceDeps } from "./service";

// The archive list (2026-11-30 묶음·보관 revision, R86·R87, D117·D119): `<harnessRoot>/_workspace/relay/archive.json`,
// read afresh on every request and never kept in memory. It is the user's own choice and cannot be rebuilt, so an
// out-of-format file is refused, never overwritten. Like the controls (R72), no value comes from the cache or the service.

const ARCHIVE_DIR = "_workspace/relay";
const ARCHIVE_FILE = "archive.json";
export const MAX_ARCHIVE_ITEMS = 500;
export const MAX_ARCHIVE_BYTES = 1024 * 1024;
const OUT_OF_FORMAT = "보관 목록 형식 밖";

const item = z.strictObject({
  repo: z.string().regex(REPO),
  number: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  // The output contract caps a time at 40 characters; a longer one is out of format here, not an unparseable answer.
  archivedAt: z.iso.datetime({ offset: true }).max(40),
});
type Item = z.infer<typeof item>;
const archiveFile = z.strictObject({ version: z.literal(1), items: z.array(item).max(MAX_ARCHIVE_ITEMS) });

const keyOf = (repo: string, number: number) => `${repoKey(repo)}#${number}`;

type Current = { ok: true; items: Item[] } | { ok: false; reason: "설정 필요" | typeof OUT_OF_FORMAT; detail: string };

/** The file's items: none when it is missing; out of format for anything R86 ③ lists, or a file that cannot be read. */
async function readItems(path: string, files: FileOps): Promise<Item[] | null> {
  let handle;
  try {
    // O_NOFOLLOW: a symlink fails (ELOOP); O_NONBLOCK: a FIFO opens at once and then fails the regular-file check.
    // Without those flags, or on win32, an lstat refuses both before the open (R119).
    handle = await openGuarded(path, constants.O_RDONLY, files);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? [] : null;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > MAX_ARCHIVE_BYTES) return null;
    const bytes = await handle.readFile();
    if (bytes.length > MAX_ARCHIVE_BYTES) return null;
    const parsed = archiveFile.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    if (!parsed.success) return null;
    const keys = new Set(parsed.data.items.map((i) => keyOf(i.repo, i.number)));
    return keys.size === parsed.data.items.length ? parsed.data.items : null;
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

export interface Archive {
  list(): Promise<ArchiveListOutput>;
  set(input: unknown): Promise<ArchiveSetOutput>;
}

export function createArchive({ readSettings, now = Date.now, files = fileOps }: Pick<ServiceDeps, "readSettings" | "now" | "files">): Archive {
  /** archive-set's read-modify-write, one at a time (R87). */
  let queue: Promise<unknown> = Promise.resolve();

  async function current(): Promise<{ dir: string; read: Current }> {
    const root = validateConfig(await readSettings()).harnessRoot;
    if (!root.ok) return { dir: "", read: { ok: false, reason: "설정 필요", detail: root.detail } };
    const dir = join(root.value, ARCHIVE_DIR);
    const items = await readItems(join(dir, ARCHIVE_FILE), files);
    return { dir, read: items ? { ok: true, items } : { ok: false, reason: OUT_OF_FORMAT, detail: OUT_OF_FORMAT } };
  }

  async function change({ repo, issue, archived }: z.infer<typeof archiveSetRpc.input>): Promise<ArchiveSetOutput> {
    const { dir, read } = await current();
    // D119: a list that is not readable as one is never replaced — refuse instead.
    if (!read.ok) return { ok: false, reason: read.reason };
    const key = keyOf(repo, issue);
    const listed = read.items.some((i) => keyOf(i.repo, i.number) === key);
    if (listed === archived) return { ok: true, items: read.items };
    const items = archived
      ? [...read.items, { repo: canonicalRepo(repo), number: issue, archivedAt: new Date(now()).toISOString() }]
      : read.items.filter((i) => keyOf(i.repo, i.number) !== key);
    if (items.length > MAX_ARCHIVE_ITEMS) {
      const oldest = items.reduce((o, i, at) => (Date.parse(i.archivedAt) < Date.parse(items[o].archivedAt) ? at : o), 0);
      items.splice(oldest, 1);
    }
    const text = `${JSON.stringify({ version: 1, items })}\n`;
    // R87: never write a file the reader (R86 ③) would refuse.
    if (Buffer.byteLength(text) > MAX_ARCHIVE_BYTES) return { ok: false, reason: "쓰기 실패" };
    const written = await writeAtomic(dir, ARCHIVE_FILE, text, files);
    return written ? { ok: true, items } : { ok: false, reason: "쓰기 실패" };
  }

  return {
    async list() {
      const { read } = await current();
      const checkedAt = new Date(now()).toISOString();
      if (!read.ok) {
        return { state: "unknown", source: "harness", checkedAt, reason: read.reason === "설정 필요" ? "설정 필요" : "확인 안 됨", detail: read.detail };
      }
      return { state: "fresh", source: "harness", checkedAt, value: read.items };
    },
    set(raw) {
      const input = archiveSetRpc.input.safeParse(raw);
      if (!input.success) return Promise.reject(new Error("relay.archive-set: input outside the contract"));
      const run = queue.then(() => change(input.data));
      queue = run.catch(() => {});
      return run;
    },
  };
}
