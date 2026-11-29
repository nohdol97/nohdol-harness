import { lstat, mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { overviewRpc, type OverviewOutput } from "../shared/contracts";
import { AGENT_ID } from "../shared/patterns";
import { inspectInfo } from "./sources";
import type { InspectInfo } from "./model";

// Disk cache (spec R67~R73, D100~D106): ended sessions' inspect results and the last overview response, under
// `<harnessRoot>/_workspace/relay/cache/`. A cache only speeds the first read up — a missing, corrupt or odd file is
// ignored, and a failed write never fails a response.

export const CACHE_DIR = "_workspace/relay/cache";
export const ENDED_FILE = "ended-inspects.json";
export const OVERVIEW_FILE = "overview.json";
export const CACHE_VERSION = 1;
/** Entries kept in the ended-inspect file (newest last in the map); R70. */
export const MAX_ENDED_ENTRIES = 500;
/** A cache file larger than this is not read (R70). */
export const MAX_CACHE_BYTES = 2 * 1024 * 1024;

export interface EndedEntry {
  lsStatus: string;
  checkedAt: number;
  value: InspectInfo;
}

const endedFile = z.object({
  version: z.literal(CACHE_VERSION),
  entries: z.record(z.string().regex(AGENT_ID), z.object({ lsStatus: z.string(), checkedAt: z.number().finite(), value: inspectInfo })),
});
// `trusted`: the trusted-login fingerprint the overview was built under (R68, R74); a file without it is not acceptable.
const overviewFile = z.object({ version: z.literal(CACHE_VERSION), trusted: z.string(), overview: overviewRpc.output });

export interface DiskCache {
  /** The ended-inspect entries on disk; empty when the file is missing or not acceptable. */
  loadEnded(): Promise<Map<string, EndedEntry>>;
  saveEnded(entries: Map<string, EndedEntry>): Promise<void>;
  loadOverview(): Promise<{ overview: OverviewOutput; trusted: string } | null>;
  saveOverview(overview: OverviewOutput, trusted: string): Promise<void>;
}

/** The cache of one harness root; `null` root (unset or invalid setting) is no cache at all (R67). */
export function diskCache(root: string | null): DiskCache {
  const dir = root === null ? null : join(root, CACHE_DIR);

  async function readJson(name: string): Promise<unknown> {
    try {
      const path = join(dir!, name);
      if ((await stat(path)).size > MAX_CACHE_BYTES) return undefined;
      return JSON.parse(await readFile(path, "utf8"));
    } catch {
      return undefined;
    }
  }

  // Temp file in the same directory, then rename: a reader sees the old file or the new one, never half of one (R71).
  // A symlinked cache directory is not written through.
  async function writeJson(name: string, body: unknown): Promise<void> {
    let tmp: string | null = null;
    try {
      await mkdir(dir!, { recursive: true });
      if ((await lstat(dir!)).isSymbolicLink()) return;
      tmp = join(dir!, `.${name}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
      await writeFile(tmp, JSON.stringify(body), { mode: 0o600, flag: "wx" });
      await rename(tmp, join(dir!, name));
      tmp = null;
    } catch {
      if (tmp) await unlink(tmp).catch(() => {});
    }
  }

  if (dir === null) {
    return { loadEnded: async () => new Map(), saveEnded: async () => {}, loadOverview: async () => null, saveOverview: async () => {} };
  }
  return {
    async loadEnded() {
      const parsed = endedFile.safeParse(await readJson(ENDED_FILE));
      if (!parsed.success) return new Map();
      return new Map(Object.entries(parsed.data.entries).slice(-MAX_ENDED_ENTRIES));
    },
    saveEnded: (entries) =>
      writeJson(ENDED_FILE, { version: CACHE_VERSION, entries: Object.fromEntries([...entries].slice(-MAX_ENDED_ENTRIES)) }),
    async loadOverview() {
      const parsed = overviewFile.safeParse(await readJson(OVERVIEW_FILE));
      return parsed.success ? { overview: parsed.data.overview, trusted: parsed.data.trusted } : null;
    },
    saveOverview: (overview, trusted) => writeJson(OVERVIEW_FILE, { version: CACHE_VERSION, trusted, overview }),
  };
}
