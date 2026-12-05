#!/usr/bin/env python3
"""Session handoff: measure this session's context and open one successor under Paseo.

Usage:
  session-handoff.py context
  session-handoff.py context --agent ID --json
  session-handoff.py paused [--honor]
  session-handoff.py spawn --prompt-file PATH [--title TEXT] [--epic [HOST/]OWNER/REPO#N]
  session-handoff.py close
  session-handoff.py retire --agent ID [--ended]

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
         `paseo ls -a -g --json`; an unreadable list opens it unlabelled with a warning. An --epic
         naming the issue this agent's own label names (same N, OWNER/REPO in any case, and the
         --epic HOST when given) takes that label's spelling — the dashboard's (HW-R9).
         With an epic E (--epic, else the inherited label when it decodes to [HOST/]OWNER/REPO#N)
         the successor opens in E's workspace (spec 2026-11-30-handoff-epic-workspace): a
         `paseo workspace ls` row named `<word> #N…` holding an agent labelled with E. This
         agent's workspace is kept when it is one (a lane included); else `run --workspace`
         gets the one, with the successor's cwd, of the first non-lane E agent in list order;
         else `paseo workspace create` makes `<project> #N <issue title>` (the project is the
         <harness root>/project/<dir> whose origin is E's repository; the title comes from
         `gh issue view`). Any failure here warns and opens in this agent's workspace.
         On Windows, when the `paseo run` command line would exceed 6,000 characters, the
         prompt is written to <harness root>/_workspace/relay/handoff/<this agent>.md and
         the successor gets a short prompt pointing at that file.
         On exit 0 (the successor opened and detached), spawn starts `retire --agent <this
         agent>` as a detached process (log: <harness root>/_workspace/relay/retire/<id>.log),
         so this agent's tab closes after its last turn (spec 2026-12-06-handoff-archive-predecessor).
close    for a relay session ending its chain without a successor (nothing ready, a finished
         lane, a dashboard pause or stop): when this agent's `paseo ls -a -g` entry carries
         relay-epic and no pending record exists under <harness root>/_workspace/relay/pending/
         <this agent>/, starts `retire --agent <this agent> --ended` detached like spawn's.
         Exits 0 started, 65 not a relay session, 75 a pending record exists (the user owes
         an answer in this tab), 71 the list could not be read or the retire not started,
         64 PASEO_AGENT_ID not a Paseo UUID, 69 PASEO_CLI or PASEO_AGENT_ID unset.
retire   waits (`paseo wait`, up to 1 hour) for agent ID to become idle, then archives it
         (`paseo archive`, never --force) only when a successor labelled handoff-from=ID is
         listed and `inspect` reads Status idle and Archived false. Prints one result line.
         --ended (from close) replaces the successor check with "no pending record".
         Exits 0 archived or skipped (`wait` failed, no successor or — with --ended — a
         pending record, not idle, already archived — `paseo wait` also exits 0 on its own timeout, so the inspect re-check
         decides), 71 when the list, inspect or archive failed, 64 usage (ID not a Paseo
         UUID), 69 PASEO_CLI unset.

Exit codes for spawn: 0 opened. Refusals, checked in this order: 64 usage or
empty/option-like prompt; 69 not a Paseo agent session (PASEO_CLI / PASEO_AGENT_ID
unset); 77 `paused` is not `none` (the Paseo CLI is never called); 73 this agent
already opened a successor; 71 the Paseo CLI failed, or the handoff file could not be
written, before the open was attempted. Those
mean no successor was opened. 70 means the open was attempted and its result could not
be read: stderr names the successor found by label, or says none is listed.
A failed detach is warned on stderr with exit 0.
The environment check cannot tell a Paseo agent's main thread from a subagent
or child process that inherited its variables; the caller must be the former.
"""
import datetime
import glob
import json
import locale
import os
import re
import subprocess
import sys
import shutil
import tempfile
import unicodedata
from pathlib import Path

# Paseo agent and Claude session ids are lowercase hyphenated UUIDs (measured 2026-11-29).
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
EX_USAGE, EX_UNAVAILABLE, EX_SOFTWARE, EX_OSERR, EX_CANTCREAT, EX_IOERR, EX_NOPERM = 64, 69, 70, 71, 73, 74, 77
EX_DATAERR, EX_TEMPFAIL = 65, 75
ROOT = Path(__file__).resolve().parents[2]
PAUSE_DIR = ROOT / "_workspace" / "relay" / "pause"
PAUSE_REASONS = ("after-task", "stop")
HANDOFF_DIR = PAUSE_DIR.parent / "handoff"
RETIRE_DIR = PAUSE_DIR.parent / "retire"
PENDING_DIR = PAUSE_DIR.parent / "pending"
# A last report takes minutes; still working after an hour means something to look at, so the tab stays (HA-D3).
RETIRE_WAIT_SECONDS = 3600
WINDOWS = os.name == "nt"
# cmd.exe caps a command line at 8,191 characters and the Paseo .cmd shim adds its own expansion; on
# the corporate Windows site ~8,407 failed and ~7,974 passed (2026-11-28). 6,000 leaves the margin.
WINDOWS_CMDLINE_LIMIT = 6000
# relay-pending.py REPO (owner/name or host/owner/name, spec R75·R78) plus the issue number; a leading "-" would
# read as an option. Held to the dashboard's tests/fixtures/repo-forms.json.
_HOST_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
EPIC = re.compile(rf"(?:{_HOST_LABEL}(?:\.{_HOST_LABEL})+/)?(?!-)[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+#[1-9][0-9]*")
HEX = re.compile(r"[0-9a-f]+")
WORKSPACE_ID = re.compile(r"wks_[0-9a-f]{16}")
# The dashboard's ORIGIN_URL (server/config.ts, spec R59·R76).
ORIGIN_URL = re.compile(r"(?:https://([^/\s]+)/|git@([^:/\s]+):)([^/\s]+/[^/\s]+?)(?:\.git)?")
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


def inherited_epic(agents, me):
    try:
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


def label_epic(label):
    """HW-R1: the epic a relay-epic label names, or None when it does not decode to EPIC."""
    try:
        epic = bytes.fromhex(label).decode("utf-8")
    except ValueError:
        return None
    return epic if EPIC.fullmatch(epic) else None


def dashboard_spelling(epic, agents, me):
    """HW-R9: this agent's own relay-epic epic when it names epic's issue — the same number, owner/name in any case,
    and epic's host when epic has one — else epic. A dashboard-started session carries the dashboard's spelling
    (a GHE host, the registry's case), and only that spelling joins its chain and workspace."""
    try:
        value = next(a for a in agents if a["id"] == me)["labels"].get("relay-epic")
    except (StopIteration, *FAILURES):
        return epic
    own = label_epic(value) if isinstance(value, str) and HEX.fullmatch(value) else None
    if own is None:
        return epic
    (repo, n), (own_repo, own_n) = epic.rsplit("#", 1), own.rsplit("#", 1)
    parts, own_parts = repo.lower().split("/"), own_repo.lower().split("/")
    # An explicit github.com host fits only a host-less label: canonical_epic runs after this, so it cannot hide the host.
    host_fits = (len(parts) == 2 or (len(own_parts) == 3 and parts[0] == own_parts[0])
                 or (parts[0] == "github.com" and len(own_parts) == 2))
    return own if n == own_n and parts[-2:] == own_parts[-2:] and host_fits else epic


def origin_repo(git_config):
    """The `[remote "origin"]` url of a .git/config as owner/name (github.com) or host/owner/name — the
    dashboard's originUrl + originRepo (server/config.ts)."""
    in_origin = False
    for line in git_config.split("\n"):
        line = line.strip()
        if line.startswith("["):
            in_origin = re.fullmatch(r'\[remote\s+"origin"\]', line) is not None
        elif in_origin and (m := re.fullmatch(r"url\s*=\s*(.*)", line, re.I)):
            u = ORIGIN_URL.fullmatch(m[1].strip())
            if not u:
                return None
            host = u[1] or u[2]
            return u[3] if host.lower() == "github.com" else f"{host}/{u[3]}"
    return None


def project_name(repo):
    """HW-R5: the first <root>/project/<dir> (name order) whose origin is repo in any case, else repo's last part."""
    try:
        names = sorted(os.listdir(ROOT / "project"))
    except OSError:
        names = []
    for name in names:
        if name.startswith("."):
            continue
        try:  # a `.git` that is not a directory (a worktree's file) has no .git/config to read
            origin = origin_repo((ROOT / "project" / name / ".git" / "config").read_text(encoding="utf-8",
                                                                                         errors="replace"))
        except OSError:
            continue
        if origin and origin.lower() == repo.lower():
            return name
    return repo.rsplit("/", 1)[-1]


def issue_title(repo, n):
    """The issue's title from `gh issue view`, or None on any failure."""
    gh = shutil.which("gh")
    if gh is None:
        return None
    try:
        r = subprocess.run([gh, "issue", "view", n, "-R", repo, "--json", "title"], capture_output=True, timeout=15)
        title = json.loads(r.stdout.decode("utf-8"))["title"] if r.returncode == 0 else None
    except FAILURES:
        return None
    return title if isinstance(title, str) else None


def workspace_title(project, n, title):
    """The dashboard's workspaceTitle (server/model.ts, spec R97) without a task: Cc → space, whitespace runs
    collapsed (JS \\s is Python's plus U+FEFF), trimmed, over 80 code points → 79 + "…"."""
    full = " ".join(part for part in (project, f"#{n}", title) if part)
    full = re.sub(r"[\s\ufeff]+", " ", "".join(" " if unicodedata.category(c) == "Cc" else c for c in full)).strip(" ")
    return full[:79] + "…" if len(full) > 80 else full


def epic_workspace(cli, me, epic, agents, cwd):
    """HW-R2–R6: `paseo run` arguments that open the successor in epic's workspace, and the id of one created
    for it. Any failure warns and returns no arguments — this agent's workspace."""
    repo, n = epic.rsplit("#", 1)
    label = epic_label(epic)
    try:
        ours = [a for a in agents if (a.get("labels") or {}).get("relay-epic") == label]
        named = re.compile(rf"\S+ #{n}(?:\s|$)")
        found = [w for w in json.loads(paseo(cli, "workspace", "ls", "--json"))
                 if named.match(w["name"]) and any(a.get("workspaceId") == w["workspaceId"] for a in ours)]
        here = [a.get("workspaceId") for a in agents if a["id"] == me]
        if any(w["workspaceId"] in here for w in found):
            return [], None
        # HW-R4: Paseo lists running → idle → the rest, newest first; `created` is relative text, never compared.
        fits = {w["workspaceId"] for w in found if w["cwd"] == cwd}
        best = next((a["workspaceId"] for a in ours
                     if "relay-task" not in a["labels"] and a.get("workspaceId") in fits), None)
        if best:
            return ["--workspace", best], None
        title = workspace_title(project_name(repo), n, issue_title(repo, n))
        if title.startswith("-"):
            raise ValueError(f"title {title!r} would read as an option")
        made = json.loads(paseo(cli, "workspace", "create", "--isolation", "local", "--path", cwd,
                                "--title", title, "--no-background", "--json"))["workspaceId"]
        if not (isinstance(made, str) and WORKSPACE_ID.fullmatch(made)):
            raise ValueError(f"workspace create returned workspaceId {made!r}")
        return ["--workspace", made], made
    except FAILURES as e:
        print(f"session-handoff: epic workspace not resolved ({e}); successor opens in this agent's workspace",
              file=sys.stderr)
        return [], None


def paseo(cli, *args, timeout=120):
    r = subprocess.run([cli, *args], capture_output=True, timeout=timeout)
    if r.returncode != 0:
        raise RuntimeError(f"paseo {args[0]} exited {r.returncode}: {error_text(r.stderr).strip()[:300]}")
    # Paseo writes UTF-8 whatever the locale (a cp949 default broke Windows, 2026-11-26). Strict on
    # purpose: a corrupt JSON reply must fail rather than pass with replacement characters.
    return r.stdout.decode("utf-8")


def error_text(raw):
    """CLI error text for a diagnostic: Paseo's own errors are UTF-8, but cmd.exe reports an over-long
    command line in the console code page (cp949), which strict UTF-8 turned into a masking decode
    error (spec 2026-11-30-windows-site-fixes R5)."""
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        # The locale's own code page even in UTF-8 mode (PYTHONUTF8=1, default from 3.15), where
        # getpreferredencoding answers utf-8; getencoding is 3.11+.
        encoding = getattr(locale, "getencoding", None)
        return raw.decode(encoding() if encoding else locale.getpreferredencoding(False), errors="replace")


def hand_over_by_file(me, prompt):
    """Writes the prompt to _workspace/relay/handoff/<me>.md (atomic) and returns a short pointer
    prompt for it — a Windows command line cannot carry a long prompt (spec 2026-11-30-windows-site-fixes R6).
    `me` was already held to UUID form by pause_marker, so it cannot leave the directory."""
    HANDOFF_DIR.mkdir(parents=True, exist_ok=True)
    path = HANDOFF_DIR / f"{me}.md"
    fd, tmp = tempfile.mkstemp(dir=HANDOFF_DIR, prefix=f".{me}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(prompt)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return (f"Your task prompt from the previous session is in the UTF-8 file {path}. It was handed over "
            "by file because it exceeds the Windows command-line limit. Read the whole file before doing "
            "anything else and follow it as this message.")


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
        cwd = os.environ.get("PASEO_AGENT_CWD") or os.getcwd()
        args = ["run", "--no-wait", "--json", "--provider", f"{info['Provider']}/{info['Model']}",
                *mode_args, "--cwd", cwd, "--label", f"handoff-from={me}"]
        if info.get("Thinking"):
            args += ["--thinking", info["Thinking"]]
        if opts["--title"]:
            args += ["--title", opts["--title"]]
        # One read serves the inherited label and the epic workspace (HW-R2 ②).
        try:
            agents = json.loads(paseo(cli, "ls", "-a", "-g", "--json"))
        except FAILURES as e:
            agents = None
            print(f"session-handoff: agent list unreadable ({e}); successor opened "
                  + ("in this agent's workspace" if opts["--epic"] else "without relay-epic"), file=sys.stderr)
        epic = canonical_epic(dashboard_spelling(opts["--epic"], agents, me)) if opts["--epic"] else None
        label = epic_label(epic) if epic else inherited_epic(agents, me) if agents is not None else None
        if label:
            args += ["--label", f"relay-epic={label}"]
    except FAILURES as e:
        print(f"session-handoff: {e}; no successor opened", file=sys.stderr)
        return EX_OSERR
    # HW-R7: after every refusal and pre-open failure, so none of them leaves a workspace behind.
    epic = epic or (label and label_epic(label))
    workspace, created = epic_workspace(cli, me, epic, agents, cwd) if epic and agents is not None else ([], None)
    args += workspace
    left = f"; workspace {created} was created for it and may be left empty" if created else ""
    try:
        if WINDOWS and len(subprocess.list2cmdline([cli, *args, prompt])) > WINDOWS_CMDLINE_LIMIT:
            prompt = hand_over_by_file(me, prompt)
    except FAILURES as e:
        print(f"session-handoff: {e}; no successor opened{left}", file=sys.stderr)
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
        print(f"session-handoff: open attempted but it failed or its result was unreadable ({e}); {state}{left}",
              file=sys.stderr)
        return EX_SOFTWARE
    try:
        paseo(cli, "agent", "detach", new)
    except FAILURES as e:
        # HA-R1: archiving this agent could stop a successor still attached to it, so the tab stays.
        print(f"session-handoff: successor {new} opened but not detached: {e}", file=sys.stderr)
    else:
        start_retire(me)
    print(new)
    return 0


def start_retire(me, ended=False):
    """HA-R2: `retire` for this agent in its own process session, outliving this agent's command.
    Returns whether it started."""
    try:
        RETIRE_DIR.mkdir(parents=True, exist_ok=True)
        # The real platform, not WINDOWS: tests flip that constant to exercise the command-line limit on POSIX.
        # A hidden console of its own (not DETACHED_PROCESS): each paseo.cmd it runs would otherwise open a window.
        detach = ({"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP}
                  if os.name == "nt" else {"start_new_session": True})
        with open(RETIRE_DIR / f"{me}.log", "a", encoding="utf-8") as log:
            subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "retire", "--agent", me,
                              *(["--ended"] if ended else [])],
                             stdin=subprocess.DEVNULL, stdout=log, stderr=log, **detach)
        return True
    except OSError as e:
        print(f"session-handoff: this tab will not close by itself (retire not started: {e})", file=sys.stderr)
        return False


def has_pending(me):
    """A dashboard pending record (relay-pending.py) for this agent: the user owes it an answer in its tab.
    A directory that cannot be read counts as one — the tab stays rather than closing over a question."""
    try:
        return any(entry.name.endswith(".json") for entry in os.scandir(PENDING_DIR / me))
    except FileNotFoundError:
        return False
    except OSError:
        return True


def close(argv):
    """HA-R7: a relay session ending its chain without a successor closes its tab after this turn."""
    if argv:
        return usage()
    cli, me = os.environ.get("PASEO_CLI"), os.environ.get("PASEO_AGENT_ID")
    if not cli or not me:
        print("session-handoff: not a Paseo agent session; tab left open", file=sys.stderr)
        return EX_UNAVAILABLE
    if not UUID.fullmatch(me):
        return usage()
    try:
        agents = json.loads(paseo(cli, "ls", "-a", "-g", "--json"))
        labels = next((a.get("labels") or {} for a in agents if a.get("id") == me), {})
    except FAILURES as e:
        print(f"session-handoff: agent list unreadable ({e}); tab left open", file=sys.stderr)
        return EX_OSERR
    if "relay-epic" not in labels:
        print("session-handoff: not a relay chain session; tab left open", file=sys.stderr)
        return EX_DATAERR
    if has_pending(me):
        print("session-handoff: a pending record waits for the user; tab left open", file=sys.stderr)
        return EX_TEMPFAIL
    if not start_retire(me, ended=True):
        return EX_OSERR
    print("this tab closes once this turn ends")
    return 0


def retire(argv):
    """HA-R3–R5·R8: archive agent ID once idle, only with a listed successor (with --ended: no pending record)
    and an idle, unarchived inspect."""
    if len(argv) not in (2, 3) or argv[0] != "--agent" or not UUID.fullmatch(argv[1]) or argv[2:] not in ([], ["--ended"]):
        return usage()
    me, cli, ended = argv[1], os.environ.get("PASEO_CLI"), argv[2:] == ["--ended"]
    if not cli:
        print("session-handoff: PASEO_CLI unset; nothing archived", file=sys.stderr)
        return EX_UNAVAILABLE

    def note(text):
        print(f"{datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')} {me} {text}", flush=True)

    try:
        paseo(cli, "wait", me, "--timeout", str(RETIRE_WAIT_SECONDS), timeout=RETIRE_WAIT_SECONDS + 60)
    except FAILURES as e:
        note(f"skipped: wait failed ({e})")
        return 0
    try:
        if ended:
            if has_pending(me):
                note("skipped: a pending record waits for the user")
                return 0
        elif not json.loads(paseo(cli, "ls", "-a", "-g", "--label", f"handoff-from={me}", "--json")):
            note("skipped: no successor listed")
            return 0
        info = json.loads(paseo(cli, "inspect", me, "--json"))
        if info.get("Status") != "idle" or info.get("Archived") is not False:
            note(f"skipped: Status {info.get('Status')!r}, Archived {info.get('Archived')!r}")
            return 0
        paseo(cli, "archive", me)
    except FAILURES as e:
        note(f"failed: {e}")
        return EX_OSERR
    note("archived")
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
    if argv[:1] == ["close"]:
        return close(argv[1:])
    if argv[:1] == ["retire"]:
        return retire(argv[1:])
    return usage()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
