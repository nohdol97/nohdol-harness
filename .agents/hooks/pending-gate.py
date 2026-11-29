#!/usr/bin/env python3
"""pending-gate — a Paseo main thread asks the user only after writing a dashboard pending record.

PreToolUse hook for Claude Code's AskUserQuestion. Root AGENTS.md §13-0 carries the rule and
orchestrate 「Dashboard pending records」 the procedure; this hook is the execution layer,
because a question asked from outside orchestrate (work-tracker, metaskill, plain chat) never
loaded that paragraph — observed 2026-11-29: an AskUserQuestion from Paseo agent
ea56aab1-9819-4e9c-b5ef-3b0628d97861 with no record under _workspace/relay/pending/<that id>/,
so the dashboard's approval inbox stayed empty.

Decision:
  allow  the hook input carries `agent_id` (the call comes from a subagent)
  allow  PASEO_AGENT_ID unset (not a Paseo session) or not a Paseo UUID (relay-pending.py
         rejects such an id itself, so demanding a record would be unsatisfiable)
  allow  _workspace/relay/pending/<PASEO_AGENT_ID>/ holds a record file <12 hex>.json written
         within the last FRESH_SECONDS
  block  otherwise (exit 2; stderr tells the model to run `relay-pending.py add` first)

Freshness is the file's mtime, not the record's createdAt: relay-pending.py writes both on
`add`, but `update` (the dashboard's re-check path, a legitimate re-ask) rewrites the file and
keeps createdAt, so createdAt would send an updated record back through the gate as stale.
`resolve` deletes the file, so an answered question leaves nothing behind; the window bounds
the remaining case, an earlier record never resolved, so it cannot cover new asks forever.
An mtime more than FUTURE_SKEW_SECONDS ahead of now is not fresh (same clock, so only a
hand-set time gets there). Dot-prefixed temp files of an interrupted write never count.

The harness root is this script's own location, never cwd or environment — the same rule
as relay-pending.py, so the gate reads exactly the directory the helper writes.

Scope: the main thread only. Subagents inherit PASEO_AGENT_ID, and the rule forbids them
writing records, so a call whose hook input carries `agent_id` allows — Claude Code sets that
field only when the hook fires inside a subagent and omits it on the main thread (hook input
schema, Claude Code 2.1.330). This hook registers only for Claude's AskUserQuestion. Codex
exposes a mode-limited `request_user_input` tool instead and Pi has no counterpart here, so
there is no .codex/config.toml mirror; those runtimes rely on the always-on §13-0 sentence.

Fail-open: malformed stdin, another tool name, and any internal error allow — an unreadable
agent directory included; only a missing one counts as "no record". This is a
visibility gate (the dashboard missing a wait), not a §3 guardrail — a false block would
stop the user from being asked at all.

Regression tests: .agents/hooks/pending-gate_test.py
"""
import json
import os
import re
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True  # a hook run must not leave __pycache__ in the hooks directory
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    from _common import utf8_stdio
except Exception:  # a lost or broken _common must not kill the hook (fail-open)
    def utf8_stdio():
        pass

BLOCK_EXIT = 2  # PreToolUse: block the tool call, stderr goes to the model
GATED_TOOLS = ("AskUserQuestion",)
FRESH_SECONDS = 30 * 60
FUTURE_SKEW_SECONDS = 60
AGENT_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")  # relay-pending.py AGENT_ID
RECORD_FILE = re.compile(r"[0-9a-f]{12}\.json")  # relay-pending.py RECORD_ID + ".json"
PENDING = Path(__file__).resolve().parents[2] / "_workspace" / "relay" / "pending"

MESSAGE = """pending-gate: blocked — this Paseo main thread has no dashboard pending record from the last {minutes} minutes.
Before asking the user, write the record so the dashboard's approval inbox shows the wait:
  python3 .agents/hooks/relay-pending.py add <<'EOF'
  {{"kind": "question", "epic": null, "task": null, "what": "<the question>", "why": "<why you ask>",
   "options": [{{"id": "a", "label": "<choice>", "suggested": true}}], "freeText": true}}
  EOF
(use kind "confirm" for a §3 confirmation; epic/task may be null; schema: spec 2026-11-29-relay-dashboard), then retry.
If `add` fails, ask in plain chat instead — the dashboard just will not show it. After the answer, run `relay-pending.py resolve <id>`."""


def has_fresh_record(agent, now):
    try:
        entries = list((PENDING / agent).iterdir())
    except FileNotFoundError:
        return False  # no record ever written, or all resolved and the directory gone
    for path in entries:
        if not RECORD_FILE.fullmatch(path.name):
            continue
        try:
            age = now - path.stat().st_mtime
        except OSError:
            continue
        if -FUTURE_SKEW_SECONDS <= age <= FRESH_SECONDS:
            return True
    return False


def decide(raw, env, now):
    try:
        payload = json.loads(raw)
    except ValueError:
        return 0
    if not isinstance(payload, dict) or payload.get("tool_name") not in GATED_TOOLS:
        return 0
    if payload.get("agent_id"):
        return 0  # a subagent: it never writes records, so there is nothing to demand
    agent = env.get("PASEO_AGENT_ID") or ""
    if not AGENT_ID.fullmatch(agent):
        return 0
    if has_fresh_record(agent, now):
        return 0
    print(MESSAGE.format(minutes=FRESH_SECONDS // 60), file=sys.stderr)
    return BLOCK_EXIT


def main():
    try:
        utf8_stdio()
        return decide(sys.stdin.read(), os.environ, time.time())
    except Exception:
        return 0


if __name__ == "__main__":
    sys.exit(main())
