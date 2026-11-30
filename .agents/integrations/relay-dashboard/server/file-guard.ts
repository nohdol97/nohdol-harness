import { constants } from "node:fs";
import { rename, unlink } from "node:fs/promises";

/** The open flags and the rename/unlink the disk reads and writes use (spec R119); tests inject them. */
export interface FileOps {
  flags: { O_NOFOLLOW?: number; O_NONBLOCK?: number };
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

export const fileOps: FileOps = {
  flags: { O_NOFOLLOW: constants.O_NOFOLLOW, O_NONBLOCK: constants.O_NONBLOCK },
  rename,
  unlink,
};
