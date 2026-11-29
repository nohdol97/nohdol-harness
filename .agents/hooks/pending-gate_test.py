#!/usr/bin/env python3
"""Behavior of the AskUserQuestion pending-record gate (pending-gate.py).

Every case runs copies of pending-gate.py and relay-pending.py inside a temporary harness
root, with cwd set to a different directory, so the gate must read <temp root>/_workspace/relay/
only. Fresh records are written by the real helper, so the gate and the helper are checked
against the same file layout rather than a hand-made fixture of it.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ME = "0b7c7c1e-4d2a-4f39-9a51-1f0e8d6c2b3a"
PEER = "5e2f9a10-8c3b-4d7e-b6a4-93c1d0e7f2ab"
ASK = {"session_id": "s1", "hook_event_name": "PreToolUse", "tool_name": "AskUserQuestion",
       "tool_input": {"questions": [{"question": "which layout?", "header": "layout",
                                     "options": [{"label": "cards", "description": ""}],
                                     "multiSelect": False}]}}
QUESTION = {"kind": "question", "epic": None, "task": None, "what": "which layout?", "why": "two fit",
            "options": [{"id": "a", "label": "cards", "suggested": True}], "freeText": True}


class PendingGate(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.root = self.tmp / "harness"
        (self.root / ".agents/hooks").mkdir(parents=True)
        (self.root / ".agents/githooks").mkdir(parents=True)
        for name in ("pending-gate.py", "relay-pending.py", "_common.py"):
            shutil.copy(HERE / name, self.root / ".agents/hooks" / name)
        shutil.copy(ROOT / ".agents/githooks/secret-gate.py", self.root / ".agents/githooks/secret-gate.py")
        self.cwd = self.tmp / "elsewhere"
        self.cwd.mkdir()
        self.own = self.root / "_workspace/relay/pending" / ME

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def env(self, agent):
        e = {k: v for k, v in os.environ.items() if not k.startswith("PASEO_")}
        if agent is not None:
            e["PASEO_AGENT_ID"] = agent
        return e

    def gate(self, payload=ASK, agent=ME):
        data = payload if isinstance(payload, str) else json.dumps(payload)
        return subprocess.run([sys.executable, str(self.root / ".agents/hooks/pending-gate.py")], input=data,
                              cwd=self.cwd, env=self.env(agent), capture_output=True, text=True, timeout=30)

    def helper(self, args, record=None, agent=ME):
        data = None if record is None else json.dumps(record)
        r = subprocess.run([sys.executable, str(self.root / ".agents/hooks/relay-pending.py"), *args], input=data,
                           cwd=self.cwd, env=self.env(agent), capture_output=True, text=True, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout.split()

    def add(self, agent=ME):
        rid, _ = self.helper(["add"], QUESTION, agent=agent)
        return self.root / "_workspace/relay/pending" / agent / f"{rid}.json"

    def assertAllowed(self, r):
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stderr, "")

    def assertBlocked(self, r):
        self.assertEqual(r.returncode, 2, r.stderr)
        self.assertIn("relay-pending.py add", r.stderr)
        self.assertIn("plain chat", r.stderr)

    def test_no_paseo_env_allows(self):
        self.assertAllowed(self.gate(agent=None))

    def test_bad_agent_id_allows(self):
        for bad in ("", "not-a-uuid", ME.upper(), ME + "0", "../" + ME):
            with self.subTest(bad=bad):
                self.assertAllowed(self.gate(agent=bad))

    def test_no_pending_dir_blocks(self):
        # The 2026-11-29 state: a Paseo main thread asks, and its agent directory does not exist.
        self.assertFalse(self.own.exists())
        self.assertBlocked(self.gate())

    def test_fresh_record_allows(self):
        self.add()
        self.assertAllowed(self.gate())

    def test_stale_record_blocks(self):
        path = self.add()
        old = time.time() - 31 * 60
        os.utime(path, (old, old))
        self.assertBlocked(self.gate())

    def test_record_inside_window_allows(self):
        path = self.add()
        recent = time.time() - 29 * 60
        os.utime(path, (recent, recent))
        self.assertAllowed(self.gate())

    def test_far_future_record_blocks(self):
        path = self.add()
        ahead = time.time() + 10 * 60
        os.utime(path, (ahead, ahead))
        self.assertBlocked(self.gate())

    def test_updated_record_counts_from_update(self):
        # `update` keeps createdAt but rewrites the file; the re-ask after it must pass.
        path = self.add()
        old = time.time() - 40 * 60
        os.utime(path, (old, old))
        self.helper(["update", path.stem], dict(QUESTION, what="which layout, again?"))
        self.assertAllowed(self.gate())

    def test_resolved_record_blocks(self):
        path = self.add()
        self.helper(["resolve", path.stem])
        self.assertFalse(path.exists())
        self.assertTrue(self.own.is_dir())
        self.assertBlocked(self.gate())

    def test_subagent_call_allows_without_record(self):
        # Claude Code sets agent_id only inside a subagent; subagents never write records.
        self.assertFalse(self.own.exists())
        self.assertAllowed(self.gate(payload=dict(ASK, agent_id="a1b2c3", agent_type="general-purpose")))

    def test_main_thread_payload_without_agent_id_still_blocks(self):
        for empty in ("", None):
            with self.subTest(agent_id=empty):
                self.assertBlocked(self.gate(payload=dict(ASK, agent_id=empty)))

    def test_peer_record_does_not_count(self):
        self.add(agent=PEER)
        self.assertBlocked(self.gate())

    def test_temp_and_foreign_files_do_not_count(self):
        self.own.mkdir(parents=True)
        for name in (".abc123.tmp", "notes.json", "0123456789ab.json.bak", "0123456789AB.json"):
            (self.own / name).write_text("{}")
        self.assertBlocked(self.gate())

    def test_unreadable_agent_dir_allows(self):
        # An I/O error is an internal error (fail-open), not the "no record" state.
        self.own.mkdir(parents=True)
        self.own.chmod(0)
        try:
            self.assertAllowed(self.gate())
        finally:
            self.own.chmod(0o755)

    def test_malformed_stdin_allows(self):
        for raw in ("", "{not json", "[]", "null"):
            with self.subTest(raw=raw):
                self.assertAllowed(self.gate(payload=raw))

    def test_other_tool_allows(self):
        self.assertAllowed(self.gate(payload=dict(ASK, tool_name="Bash")))

    def test_registered_command_blocks_and_allows(self):
        """The shim in the real .claude/settings.json reaches this gate (matcher and path)."""
        settings = json.loads((ROOT / ".claude/settings.json").read_text(encoding="utf-8"))
        commands = [h["command"] for e in settings["hooks"]["PreToolUse"]
                    if "AskUserQuestion" in e["matcher"].split("|") for h in e["hooks"]
                    if "pending-gate.py" in h["command"]]
        self.assertEqual(len(commands), 1, commands)
        env = dict(self.env(ME), CLAUDE_PROJECT_DIR=str(self.root))

        def run():
            return subprocess.run(["sh", "-c", commands[0]], input=json.dumps(ASK), cwd=self.cwd, env=env,
                                  capture_output=True, text=True, timeout=30)
        self.assertBlocked(run())
        self.add()
        self.assertAllowed(run())


class AlwaysOnCarrier(unittest.TestCase):
    """AGENTS.md §13-0 carries the rule where this hook cannot: Codex, Pi, plain-chat asks."""

    def test_section_13_0_names_the_record_rule(self):
        text = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
        body = text.split("0. **Autonomous execution with provisional decisions.**", 1)[1]
        body = body.split("\n1. **Spec first**", 1)[0]
        for phrase in ("In a Paseo main thread, run `relay-pending.py add`",
                       "before any such ask or §3 confirmation",
                       "if it fails, ask anyway",
                       "subagents never write records"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, body)


if __name__ == "__main__":
    unittest.main()
