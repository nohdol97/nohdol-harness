import { constants } from "node:fs";
import { lstat, open, rename, unlink, type FileHandle } from "node:fs/promises";

/** The open flags and the rename/unlink the disk reads and writes use (spec R119); tests inject them. */
export interface FileOps {
  flags: { O_NOFOLLOW?: number; O_NONBLOCK?: number };
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

// rename/unlink resolve the module binding per call, so a spy on `fs/promises` (C126, C152) still sees the default.
export const fileOps: FileOps = {
  flags: { O_NOFOLLOW: constants.O_NOFOLLOW, O_NONBLOCK: constants.O_NONBLOCK },
  rename: (from, to) => rename(from, to),
  unlink: (path) => unlink(path),
};

const refused = (message: string, code: string) => Object.assign(new Error(message), { code });

/**
 * Opens `path` with `access` (O_RDONLY, or O_WRONLY|O_CREAT|O_TRUNC) plus the injected O_NOFOLLOW·O_NONBLOCK — never
 * `fs.constants`' — so a symlink is refused (ELOOP) and a FIFO never blocks. On win32, or when either flag is missing,
 * an lstat first refuses a symlink (ELOOP, as O_NOFOLLOW) or any other non-regular file (ENOTREG), as the flags would
 * (R119). A missing file passes to the open, which then creates it or fails ENOENT as before.
 */
export async function openGuarded(path: string, access: number, files: FileOps, mode?: number): Promise<FileHandle> {
  const { O_NOFOLLOW, O_NONBLOCK } = files.flags;
  if (process.platform === "win32" || O_NOFOLLOW === undefined || O_NONBLOCK === undefined) {
    const info = await lstat(path).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return null;
      throw e;
    });
    if (info?.isSymbolicLink()) throw refused(`symbolic link: ${path}`, "ELOOP");
    if (info && !info.isFile()) throw refused(`not a regular file: ${path}`, "ENOTREG");
  }
  return open(path, access | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0), mode);
}

const BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);
const RETRIES = 3;
const RETRY_MS = 100;

/**
 * Runs a rename or unlink; on win32 an EPERM·EBUSY·EACCES (another process holds the file open) is tried again every
 * 100 ms, up to 3 more times, and the last error is thrown (R119). Other platforms try once.
 */
export async function retrying(op: () => Promise<void>): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await op();
    } catch (e) {
      const busy = BUSY.has((e as NodeJS.ErrnoException).code ?? "");
      if (process.platform !== "win32" || !busy || attempt === RETRIES) throw e;
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }
}

/**
 * The JSON of a small regular file, read as R86 ③ and R133 read their lists: `"missing"` when there is no file, null for
 * anything else wrong (a symlink or FIFO, a directory, over `maxBytes`, not UTF-8, not JSON, unreadable).
 */
export async function readGuardedJson(path: string, maxBytes: number, files: FileOps): Promise<{ json: unknown } | "missing" | null> {
  let handle;
  try {
    // O_NOFOLLOW: a symlink fails (ELOOP); O_NONBLOCK: a FIFO opens at once and then fails the regular-file check.
    handle = await openGuarded(path, constants.O_RDONLY, files);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : null;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes) return null;
    const bytes = await handle.readFile();
    if (bytes.length > maxBytes) return null;
    return { json: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) };
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}
