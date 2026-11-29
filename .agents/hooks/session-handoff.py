#!/usr/bin/env python3
"""Session handoff: measure this session's context and open one successor under Paseo.

Usage:
  session-handoff.py context
  session-handoff.py context --agent ID --json
  session-handoff.py paused [--honor]
  session-handoff.py spawn --prompt-file PATH [--title TEXT] [--epic [HOST/]OWNER/REPO#N]

context  prints the token count of this session's latest main-thread request
         (input + cache read + cache creation). A Pi session is read from
         PI_SESSION_FILE (latest assistant message usage, Pi 1.6.0 session JSONL)
         and/or the Claude Code transcript of CLAUDE_CODE_SESSION_ID; when both
         exist, the more recently written record is this session's.
         Prints `unknown` and exits 3 when neither yields a usage record.
context --agent ID --json
         measures another Paseo agent from outside it: finds the agent's record
         under <PASEO_HOME|~/.paseo>/agents/*/ID.json, follows persistence.provider
         and persistence.sessionId to its transcript, and prints one UTF-8 JSON line
         {"agentId","provider","tokens":int|null,"reason":null|"no-record"|
         "unsupported-provider"|"no-transcript"|"no-usage"}. Only Claude transcripts
         are counted (<CLAUDE_CONFIG_DIR|~/.claude>/projects/*/<sessionId>.jsonl, the
         same count as `context`). Exits 0 with tokens, 3 without. IDs that are not
         Paseo UUIDs never reach a path; they read as no-record. The record is
         daemon-internal storage, so any other shape also reads as no-record.
paused   reads the relay dashboard's pause marker for this agent,
         <harness root>/_workspace/relay/pause/<PASEO_AGENT_ID>.json (the root is this
         script's own location, never cwd or environment). Prints `none` when neither
         the marker nor its directory exists, `pause after-task` / `pause stop` for a
         valid marker, and `pause unreadable` for anything else (permission error,
         bad JSON, unknown version or reason, another agentId, a PASEO_AGENT_ID that
         is not a Paseo UUID); all exit 0. Exits 69 when PASEO_AGENT_ID is unset.
         --honor also records honoredAt in a valid marker (atomic rewrite; the first
         honoredAt is kept), telling the dashboard the session handed the baton over.
spawn    opens a successor agent with this agent's provider, model, thinking and
         mode (mode only when `paseo provider ls` lists modes for the provider),
         in the same working directory, labelled handoff-from=<this agent>,
         then detaches it so it outlives this agent. Prints the new agent id.
         The successor also carries relay-epic=<hex>: from --epic (lowercase hex of
         the UTF-8 bytes of [HOST/]OWNER/REPO#N, a github.com/ prefix dropped), else inherited from this agent's entry in
         `paseo ls -a -g --json`; an unreadable list opens it unlabelled with a warning.

Exit codes for spawn: 0 opened. Refusals, checked in this order: 64 usage or
empty/option-like prompt; 69 not a Paseo agent session (PASEO_CLI / PASEO_AGENT_ID
unset); 77 `paused` is not `none` (the Paseo CLI is never called); 73 this agent
already opened a successor; 71 the Paseo CLI failed before the open was attempted. Those
mean no successor was opened. 70 means the open was attempted and its result could not
be read: stderr names the successor found by label, or says none is listed.
A failed detach is warned on stderr with exit 0.
The environment check cannot tell a Paseo agent's main thread from a subagent
or child process that inherited its variables; the caller must be the former.
"""
import datetime
import glob
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

# Paseo agent and Claude session ids are lowercase hyphenated UUIDs (measured 2026-11-29).
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
EX_USAGE, EX_UNAVAILABLE, EX_SOFTWARE, EX_OSERR, EX_CANTCREAT, EX_IOERR, EX_NOPERM = 64, 69, 70, 71, 73, 74, 77
PAUSE_DIR = Path(__file__).resolve().parents[2] / "_workspace" / "relay" / "pause"
PAUSE_REASONS = ("after-task", "stop")
# relay-pending.py REPO (owner/name or host/owner/name, spec R75·R78) plus the issue number; a leading "-" would
# read as an option. Held to the dashboard's tests/fixtures/repo-forms.json.
_HOST_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
EPIC = re.compile(rf"(?:{_HOST_LABEL}(?:\.{_HOST_LABEL})+/)?(?!-)[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#[1-9][0-9]*")
HEX = re.compile(r"[0-9a-f]+")
FAILURES = (RuntimeError, ValueError, KeyError, TypeError, AttributeError, OSError, subprocess.TimeoutExpired)


def read_lines(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.readlines()
    except OSError:
        return []


def records(lines):
    for line in reversed(lines):
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if isinstance(rec, dict) and isinstance(rec.get("message"), dict):
            yield rec, rec["message"]


def pi_total(path):
    # Pi 1.6.0 session JSONL: count assistant requests only. Tool results may carry
    # usage, and top-level `usage` entries (e.g. cache warming) have no `message`.
    for _, msg in records(read_lines(path)):
        usage = msg.get("usage")
        if msg.get("role") == "assistant" and isinstance(usage, dict):
            total = sum(int(usage.get(k) or 0) for k in ("input", "cacheRead", "cacheWrite"))
            if total:
                return total
    return None


def claude_total(path):
    for rec, msg in records(read_lines(path)):
        usage = msg.get("usage")
        if not rec.get("isSidechain") and isinstance(usage, dict):
            total = sum(int(usage.get(k) or 0) for k in
                        ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"))
            if total:
                return total
    return None


def context():
    candidates = []
    pi_file = os.environ.get("PI_SESSION_FILE", "")
    if pi_file:
        candidates.append((pi_file, pi_total))
    sid = os.environ.get("CLAUDE_CODE_SESSION_ID", "")
    root = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
    for path in (glob.glob(os.path.join(root, "projects", "*", f"{sid}.jsonl")) if sid else [])[:1]:
        candidates.append((path, claude_total))

    # A child CLI inherits its parent's variables (Pi passes PI_SESSION_FILE to a
    # `claude -p` it launches), so the running session is the one whose record was
    # written last. A Codex child of Pi has no record here and reads its parent.
    def mtime(item):
        try:
            return os.path.getmtime(item[0])
        except OSError:
            return -1.0
    for path, total_of in sorted(candidates, key=mtime, reverse=True):
        total = total_of(path)
        if total:
            print(total)
            return 0
    print("unknown")
    return 3


def agent_context(agent_id):
    out = {"agentId": agent_id, "provider": None, "tokens": None, "reason": "no-record"}
    home = os.environ.get("PASEO_HOME") or os.path.expanduser("~/.paseo")
    paths = glob.glob(os.path.join(home, "agents", "*", f"{agent_id}.json")) if UUID.fullmatch(agent_id) else []
    persisted = {}
    for path in sorted(paths):
        try:
            with open(path, encoding="utf-8") as f:
                rec = json.load(f)
        except (OSError, ValueError):
            continue
        if isinstance(rec, dict) and rec.get("id") == agent_id and isinstance(rec.get("persistence"), dict):
            persisted = rec["persistence"]
            break
    provider, sid = persisted.get("provider"), persisted.get("sessionId")
    if isinstance(provider, str):
        out.update(provider=provider, reason="unsupported-provider")
        if provider == "claude":
            root = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
            found = glob.glob(os.path.join(root, "projects", "*", f"{sid}.jsonl")) \
                if isinstance(sid, str) and UUID.fullmatch(sid) else []
            out["tokens"] = claude_total(found[0]) if found else None
            out["reason"] = None if out["tokens"] else "no-usage" if found else "no-transcript"
    # Bytes, not print(): a non-UTF-8 locale would re-encode or fail on non-ASCII values.
    sys.stdout.buffer.write(json.dumps(out, ensure_ascii=False).encode("utf-8") + b"\n")
    return 0 if out["tokens"] else 3


def pause_marker(me):
    """Returns (state, marker): state is none, after-task, stop or unreadable; marker only when valid."""
    if not UUID.fullmatch(me):
        return "unreadable", None
    path = PAUSE_DIR / f"{me}.json"
    try:
        try:
            rec = json.loads(path.read_bytes())
        except FileNotFoundError:
            # Absent is `none` only while the directory itself is absent or listable.
            try:
                os.listdir(PAUSE_DIR)
            except FileNotFoundError:
                pass
            return "none", None
        if (isinstance(rec, dict) and type(rec.get("version")) is int and rec["version"] == 1
                and rec.get("agentId") == me and rec.get("reason") in PAUSE_REASONS):
            return rec["reason"], rec
        print(f"session-handoff: pause marker {path} is not a version-1 marker of this agent", file=sys.stderr)
    except Exception as e:  # fail toward pausing: anything unexpected reads as unreadable
        print(f"session-handoff: pause marker {path} unreadable: {e}", file=sys.stderr)
    return "unreadable", None


def paused(argv):
    if argv not in ([], ["--honor"]):
        return usage()
    me = os.environ.get("PASEO_AGENT_ID")
    if not me:
        print("session-handoff: not a Paseo agent session; no pause signal applies", file=sys.stderr)
        return EX_UNAVAILABLE
    state, rec = pause_marker(me)
    print("none" if state == "none" else f"pause {state}")
    if argv and rec is not None and "honoredAt" not in rec:
        rec["honoredAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
        tmp = None
        try:
            fd, tmp = tempfile.mkstemp(dir=PAUSE_DIR, prefix=".", suffix=".tmp")
            with os.fdopen(fd, "wb") as f:
                f.write((json.dumps(rec, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))
            os.replace(tmp, PAUSE_DIR / f"{me}.json")
        except OSError as e:
            if tmp:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
            print(f"session-handoff: honoredAt not recorded: {e}", file=sys.stderr)
            return EX_IOERR
    return 0


def canonical_epic(epic):
    """GitHub.com/owner/name#N (any case) as owner/name#N — the dashboard's one name per repository (D111, R78)."""
    parts = epic.split("/")
    return "/".join(parts[1:]) if len(parts) == 3 and parts[0].lower() == "github.com" else epic


def epic_label(epic):
    """relay-epic label value: lowercase hex of the UTF-8 bytes (R13; the TS twin tests the same fixture)."""
    return epic.encode("utf-8").hex()


def inherited_epic(cli, me):
    try:
        agents = json.loads(paseo(cli, "ls", "-a", "-g", "--json"))
        mine = [a for a in agents if a["id"] == me]
        value = mine[0]["labels"].get("relay-epic") if mine else None
    except FAILURES as e:
        print(f"session-handoff: agent list unreadable ({e}); successor opened without relay-epic", file=sys.stderr)
        return None
    if value is not None and not (isinstance(value, str) and HEX.fullmatch(value)):
        print("session-handoff: this agent's relay-epic label is not hex; successor opened without it",
              file=sys.stderr)
        return None
    return value


def paseo(cli, *args):
    r = subprocess.run([cli, *args], capture_output=True, text=True, timeout=120, encoding="utf-8")
    if r.returncode != 0:
        raise RuntimeError(f"paseo {args[0]} exited {r.returncode}: {r.stderr.strip()[:300]}")
    return r.stdout


def spawn(argv):
    opts = {"--prompt-file": None, "--title": None, "--epic": None}
    i = 0
    while i < len(argv):
        if argv[i] in opts and i + 1 < len(argv):
            opts[argv[i]] = argv[i + 1]
            i += 2
        else:
            return usage()
    try:
        with open(opts["--prompt-file"] or "", encoding="utf-8") as f:
            prompt = f.read().strip()
    except (ValueError, OSError):
        return usage()
    if not prompt or prompt.startswith("-"):
        return usage()
    if opts["--epic"] is not None and not EPIC.fullmatch(opts["--epic"]):
        return usage()
    cli, me = os.environ.get("PASEO_CLI"), os.environ.get("PASEO_AGENT_ID")
    if not cli or not me:
        print("session-handoff: not a Paseo agent session; no successor opened", file=sys.stderr)
        return EX_UNAVAILABLE
    state, _ = pause_marker(me)
    if state != "none":
        print(f"session-handoff: the dashboard paused this session (pause {state}); no successor opened",
              file=sys.stderr)
        return EX_NOPERM
    labelled = ("ls", "-a", "-g", "--label", f"handoff-from={me}", "--json")
    try:
        prior = json.loads(paseo(cli, *labelled))
        if prior:
            print(f"session-handoff: successor already opened ({prior[0].get('id')}); none opened", file=sys.stderr)
            return EX_CANTCREAT
        info = json.loads(paseo(cli, "inspect", me, "--json"))
        # `run --mode` accepts only registered modes, yet inspect reports a placeholder
        # ("default") for providers with none (pi, opencode, copilot) — pass it only when registered.
        providers = {p.get("provider"): p for p in json.loads(paseo(cli, "provider", "ls", "--json"))}
        mode_args = ["--mode", info["Mode"]] if providers.get(info["Provider"], {}).get("modes") else []
        args = ["run", "--no-wait", "--json", "--provider", f"{info['Provider']}/{info['Model']}",
                *mode_args,
                "--cwd", os.environ.get("PASEO_AGENT_CWD") or os.getcwd(),
                "--label", f"handoff-from={me}"]
        if info.get("Thinking"):
            args += ["--thinking", info["Thinking"]]
        if opts["--title"]:
            args += ["--title", opts["--title"]]
        epic = epic_label(canonical_epic(opts["--epic"])) if opts["--epic"] else inherited_epic(cli, me)
        if epic:
            args += ["--label", f"relay-epic={epic}"]
    except FAILURES as e:
        print(f"session-handoff: {e}; no successor opened", file=sys.stderr)
        return EX_OSERR
    try:
        new = json.loads(paseo(cli, *args, prompt))["agentId"]
    except FAILURES as e:
        try:
            found = [a.get("id") for a in json.loads(paseo(cli, *labelled))]
        except FAILURES:
            found = None
        state = "no successor is listed" if found == [] else "the agent list could not be read"
        if found:
            try:
                paseo(cli, "agent", "detach", found[0])
                state = f"successor {found[0]} is listed and detached"
            except FAILURES:
                state = f"successor {found[0]} is listed but still attached"
        print(f"session-handoff: open attempted but it failed or its result was unreadable ({e}); {state}",
              file=sys.stderr)
        return EX_SOFTWARE
    try:
        paseo(cli, "agent", "detach", new)
    except FAILURES as e:
        print(f"session-handoff: successor {new} opened but not detached: {e}", file=sys.stderr)
    print(new)
    return 0


def usage():
    print(__doc__, file=sys.stderr)
    return EX_USAGE


def main(argv):
    # A non-UTF-8 locale would re-encode or escape non-ASCII output (paths, labels, CLI errors).
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    if argv == ["context"]:
        return context()
    if argv[:2] == ["context", "--agent"] and len(argv) == 4 and argv[3] == "--json":
        return agent_context(argv[2])
    if argv[:1] == ["paused"]:
        return paused(argv[1:])
    if argv[:1] == ["spawn"]:
        return spawn(argv[1:])
    return usage()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
