import { readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { REPO } from "../shared/patterns";
import { validPaseoCli } from "./executor";

// Plugin settings (spec R3). Each key is checked on its own so one bad key only blanks its area (C17).

const MAX_REPOSITORIES = 20;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

export type Check<T> = { ok: true; value: T } | { ok: false; detail: string };

export interface Config {
  harnessRoot: Check<string>;
  paseoCli: Check<string>;
  /** The settings' repositories, then the project repositories (R59). */
  repositories: Check<string[]>;
  /** A project repository's directory name under `<harnessRoot>/project/`; settings repositories are absent (R59). */
  projects: ReadonlyMap<string, string>;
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

const isDirectory = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const ORIGIN_URL = /^(?:https:\/\/github\.com\/|git@github\.com:)([^/\s]+\/[^/\s]+?)(?:\.git)?$/;

/** `[remote "origin"]`'s `url` in a `.git/config` as `owner/name`, or null when it is not a GitHub repository (R59). */
function originRepo(gitConfig: string): string | null {
  let inOrigin = false;
  for (const raw of gitConfig.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) inOrigin = /^\[remote\s+"origin"\]$/.test(line);
    else if (inOrigin) {
      const url = /^url\s*=\s*(.*)$/i.exec(line)?.[1];
      if (url !== undefined) {
        const repo = ORIGIN_URL.exec(url.trim())?.[1];
        return repo && REPO.test(repo) ? repo : null;
      }
    }
  }
  return null;
}

/** `<root>/project/<name>/` GitHub repositories in directory-name order; dot names and unreadable directories are skipped (R59, D95). */
function projectRepositories(root: string): { repo: string; project: string }[] {
  let names: string[];
  try {
    names = readdirSync(join(root, "project")).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    if (name.startsWith(".") || !isDirectory(join(root, "project", name, ".git"))) return [];
    try {
      const repo = originRepo(readFileSync(join(root, "project", name, ".git", "config"), "utf8"));
      return repo ? [{ repo, project: name }] : [];
    } catch {
      return [];
    }
  });
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === "string");

export function validateConfig(raw: unknown): Config {
  const settings = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

  // No default: Paseo 0.18.1 evaluates the server as a cjs bundle with no module location (D45); setup.py prints the value (D48).
  const rootSetting = settings.harnessRoot;
  const harnessRoot: Check<string> = rootSetting === undefined || rootSetting === ""
    ? { ok: false, detail: "harnessRoot 설정 필요" }
    : typeof rootSetting === "string" && isHarnessRoot(rootSetting)
      ? { ok: true, value: rootSetting }
      : { ok: false, detail: "harnessRoot에 AGENTS.md와 .agents/hooks/session-handoff.py가 없음" };

  const cli = settings.paseoCli === undefined || settings.paseoCli === "" ? "paseo" : settings.paseoCli;
  const paseoCli: Check<string> = typeof cli === "string" && validPaseoCli(cli)
    ? { ok: true, value: cli }
    : { ok: false, detail: "paseoCli는 paseo 또는 이름이 paseo인 절대 경로" };

  const repos = settings.repositories;
  const settingsOk = strings(repos) && repos.length > 0 && repos.length <= MAX_REPOSITORIES && repos.every((r) => REPO.test(r)) && new Set(repos).size === repos.length;
  // R59: the project repositories follow the settings' ones, each once (GitHub names ignore case), cut at 20 from the end (D99).
  const projects = new Map<string, string>();
  const listed = settingsOk ? [...repos] : [];
  const seen = new Set(listed.map((r) => r.toLowerCase()));
  for (const { repo, project } of settingsOk && harnessRoot.ok ? projectRepositories(harnessRoot.value) : []) {
    if (listed.length >= MAX_REPOSITORIES) break;
    if (seen.has(repo.toLowerCase())) continue;
    seen.add(repo.toLowerCase());
    listed.push(repo);
    projects.set(repo, project);
  }
  const repositories: Check<string[]> = settingsOk
    ? { ok: true, value: listed }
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

  return { harnessRoot, paseoCli, repositories, projects, trustedLogins };
}
