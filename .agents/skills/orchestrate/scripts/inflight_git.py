"""Portable Git and GitHub evidence for the in-flight survey."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import subprocess
import time

UNKNOWN = "unverified"


def command(repo, *args):
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="Never",
               GIT_CEILING_DIRECTORIES=str(repo.absolute().parent),
               GIT_OPTIONAL_LOCKS="0", GH_PROMPT_DISABLED="1")
    try:
        return subprocess.run(args, cwd=repo, env=env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              check=True, timeout=20).stdout.decode("utf-8")
    except (OSError, subprocess.SubprocessError, UnicodeError):
        return None


def sample(items, limit=20):
    return items[:limit] + (["truncated"] if len(items) > limit else [])


def changed(repo, status):
    """Only time destinations. Git emits an extra source field for copies/renames."""
    if status is None or (status and not status.endswith("\0")):
        return UNKNOWN, UNKNOWN
    changes, recent = [], []
    timed = True
    cutoff = time.time() - 3600
    fields = iter(status.rstrip("\0").split("\0") if status else [])
    for item in fields:
        if len(item) < 4 or item[2] != " ":
            return UNKNOWN, UNKNOWN
        if set(item[:2]) & {"R", "C"}:
            source = next(fields, None)
            if not source:
                return UNKNOWN, UNKNOWN
            changes.append({"status": item[:2], "from": source, "to": item[3:]})
        else:
            changes.append(item)
        if item[1] == "D" or item[:2] == "D ":
            continue
        try:
            if (repo / item[3:]).lstat().st_mtime >= cutoff:
                recent.append(item[3:])
        except OSError:
            timed = False
    return sample(changes), sample(recent, 3) if timed else UNKNOWN


def pull_requests(repo):
    # Pass only the host and repository slug, never raw origin credentials.
    origin = command(repo, "git", "remote", "get-url", "origin")
    remote = re.fullmatch(r"(?:(?:https?|ssh)://(?:[^/]*@)?|git@)([\w.-]+)[:/]([\w.-]+/[\w.-]+)/?",
                          (origin or "").strip())
    if not remote:
        return UNKNOWN
    host, slug = remote.groups()
    target = host + "/" + re.sub(r"\.git$", "", slug)
    output = command(repo, "gh", "pr", "list", "-R", target, "--state", "open",
                     "--limit", "21", "--json", "number,headRefName")
    try:
        rows = json.loads(output or "")
        if isinstance(rows, list) and all(isinstance(r, dict) and isinstance(r.get("number"), int)
                                         and isinstance(r.get("headRefName"), str) for r in rows):
            return sample([{"number": r["number"], "headRefName": r["headRefName"]} for r in rows])
    except ValueError:
        pass
    return UNKNOWN


def collect(repo: Path):
    # PR heads need only the remote URL. Keep all ref comparisons behind fetch.
    with ThreadPoolExecutor(max_workers=3) as pool:
        prs = pool.submit(pull_requests, repo)
        data = collect_git(repo, pool)
        data["prs"] = prs.result()
        return data


def collect_git(repo: Path, pool):
    fresh = command(repo, "git", "fetch", "-q", "origin") is not None
    trees = command(repo, "git", "worktree", "list", "--porcelain", "-z")

    def inspect_tree(attrs):
        path = Path(attrs["worktree"])
        branch = attrs.get("branch", "detached" if "detached" in attrs else UNKNOWN)
        changes, recent = changed(path, command(path, "git", "status", "--porcelain", "-z", "-uall"))
        log = command(path, "git", "log", "-6", "--format=%h %ct", "origin/main..HEAD") if fresh else None
        return dict(path=str(path), branch=re.sub("^refs/heads/", "", branch),
                    changes=changes, recent=recent,
                    commits=sample(log.splitlines(), 5) if log is not None else UNKNOWN)

    records = (trees or "").rstrip("\0").split("\0\0")
    entries = (dict(field.partition(" ")[::2] for field in row.split("\0")) for row in records)
    # map preserves Git's order even when a later checkout finishes first.
    worktrees = list(pool.map(inspect_tree, (entry for entry in entries if entry.get("worktree"))))
    refs = command(repo, "git", "branch", "-r", "--no-merged", "origin/main",
                   "--format=%(refname:short)") if fresh else None
    return dict(fetch="ok" if fresh else UNKNOWN, worktrees=sample(worktrees) if worktrees else UNKNOWN,
                unmerged=sample(refs.splitlines()) if refs is not None else UNKNOWN)
