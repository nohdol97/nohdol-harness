import { readdirSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { REPO } from "../shared/patterns";
import { validPaseoCli } from "./executor";

// Plugin settings (spec R3, R77) and the repository list (R59, R74–R76). Each key is checked on its own so one bad key
// only blanks its area (C17).

export const MAX_REPOSITORIES = 20;
// GitHub logins, plus `_` for GHE managed-user logins (`handle_shortcode`, R74 ③): alphanumeric first, at most 39.
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/;
/** `REGISTRY.md` larger than this is not read (R74 ②). */
export const MAX_REGISTRY_BYTES = 1024 * 1024;
/** Every repository-list failure names the section (R74 ②). */
export const REGISTRY_SECTION = "REGISTRY.md 「관제 저장소」";

export type Check<T> = { ok: true; value: T } | { ok: false; detail: string };

export interface Config {
  harnessRoot: Check<string>;
  paseoCli: Check<string>;
  /** The 「관제 저장소」 section's rows, then the project repositories (R59). */
  repositories: Check<string[]>;
  /** A repository's directory name under `<harnessRoot>/project/`, section rows included (R59, R76). */
  projects: ReadonlyMap<string, string>;
  /** A section row's valid logins; [] means 「use the repository owner」; an error blanks that repository (R74 ③). */
  trustedLogins: (repo: string) => Check<string[]>;
}

/** A section row: the repository (R75, `github.com/` dropped — D111) and its trusted-login cell. */
export interface RegistryRow {
  repo: string;
  logins: Check<string[]>;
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

const GITHUB = "github.com";

/** `github.com/owner/name` (any case) as `owner/name`; one name per repository (D111). */
export function canonicalRepo(repo: string): string {
  const parts = repo.split("/");
  return parts.length === 3 && parts[0].toLowerCase() === GITHUB ? `${parts[1]}/${parts[2]}` : repo;
}

/** The host of a `host/owner/name` repository, lower-cased; null for `owner/name`. */
const hostOf = (repo: string) => (repo.split("/").length === 3 ? repo.split("/")[0].toLowerCase() : null);

const ORIGIN_URL = /^(?:https:\/\/([^/\s]+)\/|git@([^:/\s]+):)([^/\s]+\/[^/\s]+?)(?:\.git)?$/;

/**
 * An origin URL — `https://<host>/<owner>/<name>(.git)` or `git@<host>:<owner>/<name>(.git)` — as a repository
 * (R76): `owner/name` on github.com (any case), else `host/owner/name`; null when the result is not REPO. Any host:
 * the dashboard's host filter is separate (D109) and setup.py has none (R79). Python twin: setup.py origin_repo.
 */
export function originRepo(url: string): string | null {
  const m = ORIGIN_URL.exec(url);
  if (!m) return null;
  const host = m[1] ?? m[2];
  const repo = host.toLowerCase() === GITHUB ? m[3] : `${host}/${m[3]}`;
  return REPO.test(repo) ? repo : null;
}

/** `[remote "origin"]`'s `url` in a `.git/config`, or null (R59). */
function originUrl(gitConfig: string): string | null {
  let inOrigin = false;
  for (const raw of gitConfig.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) inOrigin = /^\[remote\s+"origin"\]$/.test(line);
    else if (inOrigin) {
      const url = /^url\s*=\s*(.*)$/i.exec(line)?.[1];
      if (url !== undefined) return url.trim();
    }
  }
  return null;
}

/**
 * `<root>/project/<name>/` repositories in directory-name order (R59, D95): github.com ones, and other hosts only
 * when `hosts` (the section rows' hosts, lower-cased) has them (R76, D109). Dot names, a `.git` that is not a
 * directory and unreadable or unrecognized origins are skipped.
 */
function projectRepositories(root: string, hosts: ReadonlySet<string>): { repo: string; project: string }[] {
  let names: string[];
  try {
    names = readdirSync(join(root, "project")).sort();
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    if (name.startsWith(".") || !isDirectory(join(root, "project", name, ".git"))) return [];
    try {
      const url = originUrl(readFileSync(join(root, "project", name, ".git", "config"), "utf8"));
      const repo = url === null ? null : originRepo(url);
      if (repo === null) return [];
      const host = hostOf(repo);
      return host === null || hosts.has(host) ? [{ repo, project: name }] : [];
    } catch {
      return [];
    }
  });
}

const unticked = (cell: string) => /^`(.*)`$/.exec(cell)?.[1].trim() ?? cell;
const SECTION_HEADING = /^## 관제 저장소(?: .*)?$/;
const SECTION_END = /^#{1,2}(?:\s|$)/;
const SEPARATOR_CELL = /^[-:]+$/;
const OWNER_DEFAULT = new Set(["", "-", "—"]);

function loginCell(cell: string): Check<string[]> {
  if (OWNER_DEFAULT.has(cell)) return { ok: true, value: [] };
  const logins = cell.split(",").map((l) => unticked(l.trim()));
  return logins.every((l) => LOGIN.test(l))
    ? { ok: true, value: logins }
    : { ok: false, detail: `${REGISTRY_SECTION} — 신뢰 로그인 칸은 쉼표로 나눈 GitHub 로그인` };
}

/**
 * The 「관제 저장소」 section of a `REGISTRY.md` text (R74): from the line `## 관제 저장소` (or that and a space and
 * more) to the next `#`/`##` heading, the first run of `|` lines only — header row first, separator rows skipped,
 * then one row per repository; lines inside ``` fences are skipped. No section, table or data row is no repository; a
 * bad row fails the whole list.
 */
export function registryRows(text: string): Check<RegistryRow[]> {
  // Lines inside ``` fences are examples, not the section (R74; the same rule as .agents/hooks/_common.py).
  let fenced = false;
  // Fenced lines become blank rather than disappearing, so `|` lines on either side of a fence stay two tables.
  const lines = text.split("\n").map((l) => l.replace(/\r$/, "")).map((l) => {
    if (l.trimStart().startsWith("```")) {
      fenced = !fenced;
      return "";
    }
    return fenced ? "" : l;
  });
  const start = lines.findIndex((l) => SECTION_HEADING.test(l.trimEnd()));
  if (start === -1) return { ok: true, value: [] };
  const section: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (SECTION_END.test(line)) break;
    section.push(line);
  }
  const first = section.findIndex((l) => l.startsWith("|"));
  if (first === -1) return { ok: true, value: [] };
  const table: string[] = [];
  for (const line of section.slice(first)) {
    if (!line.startsWith("|")) break;
    table.push(line);
  }
  const fail = (why: string): Check<RegistryRow[]> => ({ ok: false, detail: `${REGISTRY_SECTION} — ${why}` });
  const rows: RegistryRow[] = [];
  const seen = new Set<string>();
  for (const line of table.slice(1)) {
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    if (cells.every((c) => SEPARATOR_CELL.test(c))) continue;
    if (cells.length < 2) return fail("행마다 저장소·신뢰 로그인 2칸");
    const name = unticked(cells[0]);
    if (!REPO.test(name)) return fail("저장소 칸은 owner/name 또는 host/owner/name");
    const repo = canonicalRepo(name);
    if (seen.has(repo.toLowerCase())) return fail(`같은 저장소가 두 번: ${repo}`);
    seen.add(repo.toLowerCase());
    rows.push({ repo, logins: loginCell(cells[1]) });
  }
  if (rows.length > MAX_REPOSITORIES) return fail(`행은 최대 ${MAX_REPOSITORIES}개`);
  return { ok: true, value: rows };
}

/** `<root>/REGISTRY.md`'s section rows (R74): a missing file is no row; one that cannot be read fails the list. */
export function readRegistry(root: string): Check<RegistryRow[]> {
  const path = join(root, "REGISTRY.md");
  const unreadable: Check<RegistryRow[]> = { ok: false, detail: `${REGISTRY_SECTION} — REGISTRY.md를 읽지 못함(파일 아님·권한·1 MiB 초과·UTF-8 아님)` };
  let size: number;
  try {
    const stat = statSync(path);
    // Not a file: a directory, or a FIFO that a synchronous read would block on.
    if (!stat.isFile()) return unreadable;
    size = stat.size;
  } catch (e) {
    return (e as { code?: unknown }).code === "ENOENT" ? { ok: true, value: [] } : unreadable;
  }
  if (size > MAX_REGISTRY_BYTES) return unreadable;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
  } catch {
    return unreadable;
  }
  return registryRows(text);
}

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

  // R74·R77: the list and the logins come from REGISTRY.md only; settings' leftover repositories/trustedLogins are not read.
  const rows: Check<RegistryRow[]> = harnessRoot.ok
    ? readRegistry(harnessRoot.value)
    : { ok: false, detail: `${REGISTRY_SECTION} — ${harnessRoot.detail}` };

  // R59·R76: the project repositories follow the rows, each once (GitHub names ignore case), cut at 20 from the end
  // (D99). A row that is a project repository keeps its place and gets the first directory name (D110).
  const projects = new Map<string, string>();
  const listed = rows.ok ? rows.value.map((r) => r.repo) : [];
  const named = new Map(listed.map((r) => [r.toLowerCase(), r]));
  const hosts = new Set(listed.flatMap((r) => hostOf(r) ?? []));
  for (const { repo, project } of rows.ok ? projectRepositories(harnessRoot.ok ? harnessRoot.value : "", hosts) : []) {
    const known = named.get(repo.toLowerCase());
    if (known !== undefined) {
      if (!projects.has(known)) projects.set(known, project);
      continue;
    }
    if (listed.length >= MAX_REPOSITORIES) continue;
    named.set(repo.toLowerCase(), repo);
    listed.push(repo);
    projects.set(repo, project);
  }
  const repositories: Check<string[]> = rows.ok ? { ok: true, value: listed } : rows;

  const logins = new Map(rows.ok ? rows.value.map((r) => [r.repo.toLowerCase(), r.logins]) : []);
  const trustedLogins = (repo: string): Check<string[]> =>
    rows.ok ? logins.get(repo.toLowerCase()) ?? { ok: true, value: [] } : rows;

  return { harnessRoot, paseoCli, repositories, projects, trustedLogins };
}
