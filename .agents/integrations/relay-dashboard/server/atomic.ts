import { randomBytes } from "node:crypto";
import { lstat, mkdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileOps, retrying, type FileOps } from "./file-guard";

/**
 * Writes `text` to `<dir>/<name>` through `.<name>.<pid>.<random>.tmp` in the same directory (owner-only 0600, exclusive
 * create) and a rename, so a reader sees the old file or the new one, never half of one (R71·R87). A symlinked `dir` is
 * not written through. On win32 a busy rename is retried (R119). On failure the temp file is removed and the answer is
 * false; nothing throws.
 */
export async function writeAtomic(dir: string, name: string, text: string, files: FileOps = fileOps): Promise<boolean> {
  let tmp: string | null = null;
  try {
    await mkdir(dir, { recursive: true });
    if ((await lstat(dir)).isSymbolicLink()) return false;
    tmp = join(dir, `.${name}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
    await writeFile(tmp, text, { mode: 0o600, flag: "wx" });
    const from = tmp;
    await retrying(() => files.rename(from, join(dir, name)));
    tmp = null;
    return true;
  } catch {
    if (tmp) await unlink(tmp).catch(() => {});
    return false;
  }
}
