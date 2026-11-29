import { statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { REPO } from "../shared/patterns";
import { validPaseoCli } from "./executor";

// Plugin settings (spec R3). Each key is checked on its own so one bad key only blanks its area (C17).

const MAX_REPOSITORIES = 20;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

export type Check<T> = { ok: true; value: T } | { ok: false; detail: string };

export interface Config {
  harnessRoot: Check<string>;
  paseoCli: Check<string>;
  repositories: Check<string[]>;
  /** An explicit, valid list; [] means 「use the repository owner」; an error blanks that repository. */
  trustedLogins: (repo: string) => Check<string[]>;
}

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

const isHarnessRoot = (path: string) =>
  isAbsolute(path) && isFile(join(path, "AGENTS.md")) && isFile(join(path, ".agents/hooks/session-handoff.py"));

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");

export function validateConfig(raw: unknown, pluginDir: string | undefined): Config {
  const settings = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

  const rootSetting = settings.harnessRoot;
  let harnessRoot: Check<string>;
  if (rootSetting === undefined || rootSetting === "") {
    // In-place install only (U7): three levels above .agents/integrations/relay-dashboard.
    const guess = pluginDir === undefined ? undefined : resolve(pluginDir, "..", "..", "..");
    harnessRoot = guess !== undefined && isHarnessRoot(guess) ? { ok: true, value: guess } : { ok: false, detail: "harnessRoot 설정 필요" };
  } else {
    harnessRoot = typeof rootSetting === "string" && isHarnessRoot(rootSetting)
      ? { ok: true, value: rootSetting }
      : { ok: false, detail: "harnessRoot에 AGENTS.md와 .agents/hooks/session-handoff.py가 없음" };
  }

  const cli = settings.paseoCli === undefined || settings.paseoCli === "" ? "paseo" : settings.paseoCli;
  const paseoCli: Check<string> = typeof cli === "string" && validPaseoCli(cli)
    ? { ok: true, value: cli }
    : { ok: false, detail: "paseoCli는 paseo 또는 이름이 paseo인 절대 경로" };

  const repos = settings.repositories;
  const repositories: Check<string[]> =
    strings(repos) && repos.length > 0 && repos.length <= MAX_REPOSITORIES && repos.every((r) => REPO.test(r)) && new Set(repos).size === repos.length
      ? { ok: true, value: repos }
      : { ok: false, detail: `repositories는 owner/name 1~${MAX_REPOSITORIES}개` };

  const trusted = settings.trustedLogins;
  const table = trusted && typeof trusted === "object" && !Array.isArray(trusted) ? (trusted as Record<string, unknown>) : undefined;
  const trustedLogins = (repo: string): Check<string[]> => {
    if (trusted === undefined) return { ok: true, value: [] };
    const list = table && Object.hasOwn(table, repo) ? table[repo] : table ? [] : undefined;
    return strings(list) && list.every((l) => LOGIN.test(l))
      ? { ok: true, value: list }
      : { ok: false, detail: "trustedLogins는 저장소별 GitHub 로그인 목록" };
  };

  return { harnessRoot, paseoCli, repositories, trustedLogins };
}
