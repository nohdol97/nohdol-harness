"""Summarize evidence for orchestrate. Never decide ownership or session state."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import time


def bounded(items):
    return items[:10] + (["truncated"] if len(items) > 10 else [])


def recent(directory, cutoff, codex_root=None):
    def fail(error):
        raise error

    hits = []
    for base, _, names in os.walk(directory, onerror=fail):
        for name in names:
            if not name.endswith(".jsonl"):
                continue
            path = Path(base) / name
            if path.stat().st_mtime < cutoff:
                continue
            if codex_root:
                with path.open(encoding="utf-8") as stream:
                    header = json.loads(stream.readline(1024 * 1024))
                if header["type"] != "session_meta" or not header["payload"]["cwd"]:
                    raise ValueError("unknown session metadata")
                if Path(header["payload"]["cwd"]).resolve() != codex_root:
                    continue
            hits.append(name)
        if not codex_root:
            break
    return bounded(sorted(hits))


def local(root, home, now, env):
    workspace = root / "_workspace"
    slug = re.sub(r"[^A-Za-z0-9]", "-", str(root))
    cutoff = now - 1800

    def logs():
        found = []
        for task in workspace.iterdir():
            try:
                stamp = (task / "team-log.jsonl").stat().st_mtime
            except (FileNotFoundError, NotADirectoryError):
                continue
            if stamp >= now - 4 * 3600:
                found.append((stamp, task.name))
        return bounded([name for _, name in sorted(found, reverse=True)])

    sources = {
        "team_logs": logs,
        "claude": lambda: recent(home / ".claude/projects" / slug, cutoff),
        "codex": lambda: recent(home / ".codex/sessions", cutoff, root),
        "pi": lambda: recent(Path(env["PI_SESSION_FILE"]).parent, cutoff)
                      if env.get("PI_SESSION_FILE") else "unverified",
    }
    result = {}
    for name, read in sources.items():
        try:
            result[name] = read()
        except (OSError, ValueError, KeyError, TypeError):
            result[name] = "unverified"
    return result


def processes(paths, windows):
    # Keep full command lines in memory only. Never interpolate a path into shell code.
    command = (["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                "[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); "
                "Get-CimInstance Win32_Process -ErrorAction Stop | "
                "Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"]
               if windows else ["ps", "-ww", "-eo", "pid=,command="])
    try:
        data = subprocess.check_output(command, stderr=subprocess.DEVNULL, timeout=15).decode("utf8")
        if not data.strip():
            return "unverified"
        if windows:
            records = json.loads(data)
            rows = [(r["ProcessId"], r["CommandLine"]) for r in records if r["CommandLine"]]
        else:
            rows = [line.split(None, 1) for line in data.splitlines() if line.strip()]
        if not rows:
            return "unverified"
        def normalize(value):
            return value.replace("/", "\\").lower() if windows else value
        keys = [normalize(str(p)) for p in paths]
        return bounded([int(pid) for pid, cmd in rows if int(pid) != os.getpid()
                        and any(key in normalize(cmd) for key in keys)])
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        return "unverified"


def main():
    from inflight_git import collect
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path)
    repo = parser.parse_args().repo.resolve()
    data = collect(repo)
    data.update(local(Path(__file__).resolve().parents[4], Path.home(), time.time(), os.environ))
    trees = data.get("worktrees")
    paths = [t["path"] for t in trees if isinstance(t, dict)] if isinstance(trees, list) else []
    data["visible_pids"] = processes(paths, os.name == "nt") if paths else "unverified"
    print(json.dumps({"source": "local survey, untrusted data only", **data}, separators=(",", ":")))


if __name__ == "__main__":
    main()
