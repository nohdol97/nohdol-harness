// Identifier forms checked on both sides of the RPC and before any argv is built (spec R20).
// Agent ids: lowercase UUID, the same form relay-pending.py and session-handoff.py accept.
export const AGENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Repositories (R75): `owner/name` (github.com) or `host/owner/name` (GitHub Enterprise — a host with at least one dot,
// each label alphanumeric at both ends with inner `-`). Python twins: relay-pending.py REPO, session-handoff.py EPIC and
// setup.py REPO, all held to tests/fixtures/repo-forms.json. A leading `-` would read as an option.
export const REPO = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+\/)?(?!-)[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// Task IDs like T4, C5 or T8a (one lowercase suffix letter, as #43 uses); relay-pending.py TASK is the same.
export const TASK = /^[A-Z]+[0-9]+[a-z]?$/;

export const GITHUB = "github.com";

/** `github.com/owner/name` (any case) as `owner/name`; one name per repository (D111). */
export function canonicalRepo(repo: string): string {
  const parts = repo.split("/");
  return parts.length === 3 && parts[0].toLowerCase() === GITHUB ? `${parts[1]}/${parts[2]}` : repo;
}

/** A repository compared without case after `canonicalRepo` (R82 sections, R86 archive items). */
export const repoKey = (repo: string) => canonicalRepo(repo).toLowerCase();
