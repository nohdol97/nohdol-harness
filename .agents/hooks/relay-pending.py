#!/usr/bin/env python3
"""Dashboard pending records: what a Paseo main-thread agent is waiting on the user for.

Usage:
  relay-pending.py add [FILE]                  record JSON from FILE, or stdin when omitted
  relay-pending.py update RECORD_ID [FILE]     replace a record's content, same id
  relay-pending.py check RECORD_ID FINGERPRINT
  relay-pending.py resolve RECORD_ID

Records live at <harness root>/_workspace/relay/pending/<PASEO_AGENT_ID>/<id>.json; the root
is this script's own location, never cwd or environment. The caller supplies kind, epic,
task, what, why and the kind's fields; the helper fills version, id, agentId and createdAt
(update keeps id and createdAt). add/update print "<id> <fingerprint>", the fingerprint
being the first 16 hex digits of the file bytes' sha256. Writes are atomic: a dot-prefixed
temp file in the same directory, then rename. Schema: spec 2026-11-29-relay-dashboard
「대기 기록 스키마 (v1)」.

Exit codes: 0 done (check: own record exists and fingerprint is equal); 1 check mismatch or
no such record; 64 usage; 65 record rejected (schema, size over 16 KiB, a secret-gate
pattern, a <private> tag); 66 update/resolve target missing; 69 PASEO_AGENT_ID unset or not
a Paseo id (nothing is created); 70 secret-gate patterns could not be loaded; 74 write
failed. Every non-zero exit leaves no new file.
"""
import datetime
import hashlib
import importlib.util
import json
import os
import re
import secrets
import sys
import tempfile
from pathlib import Path

sys.dont_write_bytecode = True  # C3: exit 69 leaves no file, __pycache__ included
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    from _common import utf8_stdio
except Exception:
    def utf8_stdio():
        pass

ROOT = Path(__file__).resolve().parents[2]
PENDING = ROOT / "_workspace" / "relay" / "pending"
EX_MISMATCH, EX_USAGE, EX_DATAERR, EX_NOINPUT, EX_UNAVAILABLE, EX_SOFTWARE, EX_IOERR = 1, 64, 65, 66, 69, 70, 74
MAX_BYTES = 16 * 1024
AGENT_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
RECORD_ID = re.compile(r"[0-9a-f]{12}")
FINGERPRINT = re.compile(r"[0-9a-f]{16}")
# owner/name or host/owner/name (GitHub Enterprise) — the dashboard's shared/patterns.ts REPO, held to the same
# fixture (tests/fixtures/repo-forms.json, spec R75); a leading "-" would read as an option.
_HOST_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
REPO = re.compile(rf"(?:{_HOST_LABEL}(?:\.{_HOST_LABEL})+/)?(?!-)[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")


def canonical_repo(repo):
    """github.com/owner/name (any case) as owner/name — one name per repository (spec D111, R78)."""
    parts = repo.split("/")
    return "/".join(parts[1:]) if len(parts) == 3 and parts[0].lower() == "github.com" else repo
TASK = re.compile(r"[A-Z]+[0-9]+[a-z]?")  # T4, C5, T8a — same form as the dashboard (shared/patterns.ts)
OPTION_ID = re.compile(r"[A-Za-z0-9_-]{1,40}")
CONFIRM_WORD = re.compile(r"\S{1,80}")
# The dashboard reader's OFFSET_TIME (server/sources.ts), ASCII digits only.
OFFSET_TIME = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]+)?)?(?:Z|[+-][0-9]{2}:[0-9]{2})")
FUTURE_SKEW = datetime.timedelta(seconds=60)  # shared/impact.ts FUTURE_SKEW_MS
PRIVATE = re.compile(r"</?private>", re.I)
COMMON = {"kind", "epic", "task", "what", "why"}
KIND_FIELDS = {"confirm": {"impact", "impactCheckedAt", "undo", "irreversible", "confirmWord"},
               "question": {"options", "freeText"}}


class Rejected(Exception):
    pass


def text(value, name, limit, empty=False):
    if not isinstance(value, str) or len(value) > limit or (not empty and not value.strip()):
        raise Rejected(f"{name} must be a {'' if empty else 'non-empty '}string of at most {limit} chars")


def boolean(value, name):
    if not isinstance(value, bool):
        raise Rejected(f"{name} must be true or false")


def instant(value, name, future_skew=None):
    try:
        if not (isinstance(value, str) and OFFSET_TIME.fullmatch(value)):
            raise ValueError
        at = datetime.datetime.fromisoformat(value)
    except ValueError:
        raise Rejected(f"{name} must be an ISO 8601 time like 2026-11-29T15:16:19+09:00 (T, offset with a colon)")
    if future_skew is not None and at - datetime.datetime.now(datetime.timezone.utc) > future_skew:
        raise Rejected(f"{name} is more than {future_skew.seconds} s in the future — write the time with its real UTC offset")


def validate(rec):
    if not isinstance(rec, dict):
        raise Rejected("record must be a JSON object")
    kind = rec.get("kind")
    if kind not in KIND_FIELDS:
        raise Rejected("kind must be confirm or question")
    expected = COMMON | KIND_FIELDS[kind]
    if set(rec) - expected:
        raise Rejected(f"fields not allowed for kind {kind}: {', '.join(sorted(set(rec) - expected))}")
    if expected - set(rec):
        raise Rejected(f"missing fields: {', '.join(sorted(expected - set(rec)))}")
    epic = rec["epic"]
    if epic is not None and not (isinstance(epic, dict) and set(epic) == {"repo", "issue"}
                                 and isinstance(epic["repo"], str) and REPO.fullmatch(epic["repo"])
                                 and type(epic["issue"]) is int and epic["issue"] > 0):
        raise Rejected('epic must be null or {"repo": "owner/name" or "host/owner/name", "issue": positive integer}')
    if epic is not None:
        epic["repo"] = canonical_repo(epic["repo"])
    if rec["task"] is not None and not (isinstance(rec["task"], str) and TASK.fullmatch(rec["task"])):
        raise Rejected("task must be null or a task ID like T2")
    text(rec["what"], "what", 300)
    text(rec["why"], "why", 1000, empty=True)
    if kind == "confirm":
        impact = rec["impact"]
        if not isinstance(impact, list) or not 1 <= len(impact) <= 20:
            raise Rejected("impact must list 1 to 20 strings")
        for item in impact:
            text(item, "impact item", 200)
        instant(rec["impactCheckedAt"], "impactCheckedAt", FUTURE_SKEW)
        text(rec["undo"], "undo", 500)
        boolean(rec["irreversible"], "irreversible")
        if not (isinstance(rec["confirmWord"], str) and CONFIRM_WORD.fullmatch(rec["confirmWord"])):
            raise Rejected("confirmWord must be 1 to 80 non-whitespace chars")
    else:
        options = rec["options"]
        boolean(rec["freeText"], "freeText")
        if not isinstance(options, list) or len(options) > 6 or not (options or rec["freeText"]):
            raise Rejected("options must list at most 6 choices, at least 1 unless freeText is true")
        for opt in options:
            if not (isinstance(opt, dict) and set(opt) == {"id", "label", "suggested"}
                    and isinstance(opt["id"], str) and OPTION_ID.fullmatch(opt["id"])):
                raise Rejected('each option must be {"id", "label", "suggested"} with a short id')
            text(opt["label"], "option label", 200)
            boolean(opt["suggested"], "option suggested")
        if len({o["id"] for o in options}) != len(options):
            raise Rejected("option ids must be unique")


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for k, v in value.items():
            yield k
            yield from strings(v)
    elif isinstance(value, list):
        for v in value:
            yield from strings(v)


def secret_patterns():
    try:
        spec = importlib.util.spec_from_file_location("secret_gate", ROOT / ".agents/githooks/secret-gate.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module.PATTERNS
    except Exception as e:
        raise RuntimeError(f"secret-gate patterns could not be loaded: {e}")


def screen(rec):
    patterns = secret_patterns()
    for s in strings(rec):
        if PRIVATE.search(s):
            raise Rejected("<private> content never goes into a pending record")
        for label, rx in patterns:
            if rx.search(s):
                raise Rejected(f"secret-gate pattern matched: {label}")


def encode(rec):
    data = (json.dumps(rec, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    if len(data) > MAX_BYTES:
        raise Rejected(f"record is {len(data)} bytes, over the {MAX_BYTES}-byte limit")
    return data


def write_atomic(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def read_input(args):
    raw = Path(args[0]).read_text(encoding="utf-8") if args else sys.stdin.read()
    try:
        return json.loads(raw)
    except ValueError:
        raise Rejected("record is not valid JSON")


def put(own, rec, rid, created):
    validate(rec)
    screen(rec)
    full = {"version": 1, "id": rid, "agentId": own.name, "createdAt": created, **rec}
    data = encode(full)
    write_atomic(own / f"{rid}.json", data)
    print(rid, hashlib.sha256(data).hexdigest()[:16])
    return 0


def run(argv):
    if not argv or argv[0] not in ("add", "update", "check", "resolve"):
        return usage()
    cmd, args = argv[0], argv[1:]
    if cmd == "add":
        if len(args) > 1:
            return usage()
    elif cmd == "check":
        if len(args) != 2 or not RECORD_ID.fullmatch(args[0]) or not FINGERPRINT.fullmatch(args[1]):
            return usage()
    elif not (len(args) in ((1, 2) if cmd == "update" else (1,)) and RECORD_ID.fullmatch(args[0])):
        return usage()
    agent = os.environ.get("PASEO_AGENT_ID") or ""
    if not AGENT_ID.fullmatch(agent):
        print("relay-pending: PASEO_AGENT_ID is unset or not a Paseo agent id; nothing recorded", file=sys.stderr)
        return EX_UNAVAILABLE
    own = PENDING / agent
    if cmd == "add":
        created = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
        return put(own, read_input(args), secrets.token_hex(6), created)
    path = own / f"{args[0]}.json"
    if cmd == "check":
        try:
            equal = hashlib.sha256(path.read_bytes()).hexdigest()[:16] == args[1]
        except OSError:
            equal = False
        return 0 if equal else EX_MISMATCH
    if cmd == "resolve":
        try:
            path.unlink()
        except FileNotFoundError:
            print(f"relay-pending: no record {args[0]} of this agent", file=sys.stderr)
            return EX_NOINPUT
        return 0
    try:
        created = json.loads(path.read_bytes())["createdAt"]
    except FileNotFoundError:
        print(f"relay-pending: no record {args[0]} of this agent", file=sys.stderr)
        return EX_NOINPUT
    except (ValueError, KeyError, TypeError):
        created = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    return put(own, read_input(args[1:]), args[0], created)


def usage():
    print(__doc__.split("\n\n")[1], file=sys.stderr)
    return EX_USAGE


def main(argv):
    utf8_stdio()
    try:
        return run(argv)
    except Rejected as e:
        print(f"relay-pending: rejected: {e}", file=sys.stderr)
        return EX_DATAERR
    except RuntimeError as e:
        print(f"relay-pending: {e}", file=sys.stderr)
        return EX_SOFTWARE
    except OSError as e:
        print(f"relay-pending: {e}", file=sys.stderr)
        return EX_IOERR


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
