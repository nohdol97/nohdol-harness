import { join } from "node:path";
import { z } from "zod";
import { TASK } from "../shared/patterns";
import { writeAtomic } from "./atomic";
import { validateConfig } from "./config";
import { fileOps, readGuardedJson } from "./file-guard";
import type { ServiceDeps } from "./service";

// The auto-parallel ledger (spec R133, D158, D163): `<harnessRoot>/_workspace/relay/auto-parallel.json` lists the (epic, task)
// pairs the auto tick has tried to launch, so a task is never launched twice whatever `paseo ls` later shows. Read afresh
// on every use, written like the archive list (R87); an out-of-format file is refused, never overwritten.

const DIR = "_workspace/relay";
const FILE = "auto-parallel.json";
export const MAX_LEDGER_ITEMS = 2000;
export const MAX_LEDGER_BYTES = 1024 * 1024;

const item = z.strictObject({
  epic: z.string().regex(/^\S+#[1-9][0-9]{0,15}$/).max(300),
  task: z.string().regex(TASK),
  at: z.iso.datetime({ offset: true }).max(40),
});
type Item = z.infer<typeof item>;
const ledgerFile = z.strictObject({ version: z.literal(1), items: z.array(item).max(MAX_LEDGER_ITEMS) });
const keyOf = (epic: string, task: string) => `${epic}\n${task}`;

export interface AutoLedger {
  /** The ledger's items; null when it cannot be used (no harnessRoot, unreadable, out of format) — the tick then runs nothing. */
  read(): Promise<{ epic: string; task: string }[] | null>;
  /** Adds the pair (already there counts as written); false when it could not be written. */
  add(epic: string, task: string): Promise<boolean>;
  /** Removes the pair; false when it could not be written. */
  remove(epic: string, task: string): Promise<boolean>;
}

export function createAutoLedger({ readSettings, now = Date.now, files = fileOps }: Pick<ServiceDeps, "readSettings" | "now" | "files">): AutoLedger {
  async function load(): Promise<{ dir: string; items: Item[] } | null> {
    const root = validateConfig(await readSettings()).harnessRoot;
    if (!root.ok) return null;
    const dir = join(root.value, DIR);
    const read = await readGuardedJson(join(dir, FILE), MAX_LEDGER_BYTES, files);
    if (read === "missing") return { dir, items: [] };
    const parsed = read && ledgerFile.safeParse(read.json);
    if (!parsed || !parsed.success) return null;
    const keys = new Set(parsed.data.items.map((i) => keyOf(i.epic, i.task)));
    return keys.size === parsed.data.items.length ? { dir, items: parsed.data.items } : null;
  }

  async function change(edit: (items: Item[]) => Item[]): Promise<boolean> {
    const current = await load();
    if (!current) return false;
    const items = edit(current.items);
    const text = `${JSON.stringify({ version: 1, items })}\n`;
    // Never write a file the reader would refuse.
    if (items.length > MAX_LEDGER_ITEMS || Buffer.byteLength(text) > MAX_LEDGER_BYTES) return false;
    return writeAtomic(current.dir, FILE, text, files);
  }

  return {
    async read() {
      return (await load())?.items.map(({ epic, task }) => ({ epic, task })) ?? null;
    },
    add: (epic, task) =>
      change((items) => (items.some((i) => keyOf(i.epic, i.task) === keyOf(epic, task)) ? items : [...items, { epic, task, at: new Date(now()).toISOString() }])),
    remove: (epic, task) => change((items) => items.filter((i) => keyOf(i.epic, i.task) !== keyOf(epic, task))),
  };
}
