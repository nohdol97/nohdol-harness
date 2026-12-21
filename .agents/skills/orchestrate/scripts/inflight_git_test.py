"""C1: bounded Git evidence, blind sources and portable paths."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
from threading import Barrier, get_ident
import unittest
from unittest.mock import patch

import inflight_git as inflight


class GitSurvey(unittest.TestCase):
    def test_paths_rename_deleted_and_untracked(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp) / "한 글"
            repo.mkdir()
            (repo / "new file").touch()
            (repo / "old").touch()
            os.utime(repo / "old", (10, 10))
            changes, recent = inflight.changed(repo, "R  new file\0old name\0 D gone\0?? old\0")
            self.assertEqual(changes, [{"status": "R ", "from": "old name", "to": "new file"},
                                       " D gone", "?? old"])
            self.assertEqual(recent, ["new file"])
            self.assertEqual(inflight.changed(repo, "R  new file\0"), ("unverified", "unverified"))
            self.assertEqual(inflight.changed(repo, "?? vanished\0")[1], "unverified")

    def test_missing_checkout_never_surveys_parent(self):
        with patch("subprocess.run", side_effect=OSError) as run:
            inflight.command(Path("missing"), "git", "status")
            self.assertEqual(run.call_args.kwargs["env"]["GIT_CEILING_DIRECTORIES"], str(Path.cwd()))

    def test_evidence_outside_sample(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp)
            (repo / "recent").touch()
            changes, recent = inflight.changed(repo, " D gone\0" * 100 + "?? recent\0")
            self.assertEqual(changes[-1], "truncated")
            self.assertEqual(recent, ["recent"])

    def test_noninteractive_failure(self):
        for exc in (OSError("sensitive"), subprocess.TimeoutExpired("sensitive", 1),
                    subprocess.CalledProcessError(1, ["sensitive"])):
            with patch("subprocess.run", side_effect=exc) as run:
                data = inflight.collect(Path("."))
                self.assertEqual(set(data.values()), {"unverified"})
                for call in run.call_args_list:
                    self.assertGreater(call.kwargs["timeout"], 0)
                    self.assertEqual(call.kwargs["env"]["GIT_TERMINAL_PROMPT"], "0")

    @patch("inflight_git.command")
    def test_enterprise_empty_and_stale(self, command):
        responses = {"fetch": "", "worktree": "worktree C:/한 글\0branch refs/heads/topic\0\0",
                     "status": "", "log": "", "branch": "", "remote": "git@ghe.example:org/repo.git\n",
                     "pr": '[]'}
        command.side_effect = lambda repo, tool, action, *args: responses[action]
        data = inflight.collect(Path("."))
        self.assertTrue(any("ghe.example/org/repo" in c.args for c in command.call_args_list))
        self.assertEqual(data["prs"], [])
        self.assertEqual(data["worktrees"][0]["changes"], [])
        self.assertEqual(data["worktrees"][0]["branch"], "topic")
        responses.update(fetch=None, pr="invalid", status=None)
        data = inflight.collect(Path("."))
        self.assertEqual(data["prs"], "unverified")
        self.assertEqual(data["unmerged"], "unverified")
        for field in ("changes", "recent", "commits"):
            self.assertEqual(data["worktrees"][0][field], "unverified")
        json.dumps(data)

    def test_fetch_and_pr_overlap_with_independent_failures(self):
        for failed in ("fetch", "pr"):
            ready = Barrier(2, timeout=5)
            actions = []

            def respond(repo, tool, action, *args):
                if action in ("fetch", "pr"):
                    ready.wait()
                actions.append(action)
                if action == failed:
                    return None
                return {"remote": "git@github.com:org/repo.git", "pr": "[]",
                        "worktree": "worktree repo\0\0"}.get(action, "")

            with patch("inflight_git.command", side_effect=respond):
                data = inflight.collect(Path("."))
            self.assertEqual(data["prs"], [] if failed == "fetch" else "unverified")
            self.assertEqual(data["fetch"], "unverified" if failed == "fetch" else "ok")
            for action in ("log", "branch"):
                if failed == "fetch":
                    self.assertNotIn(action, actions)
                else:
                    self.assertLess(actions.index("fetch"), actions.index(action))

    @patch("inflight_git.command")
    def test_parallel_checkouts_keep_order_failures_and_limit(self, command):
        paths = [f"tree {n}" for n in range(22)]
        ready = Barrier(2, timeout=3)
        workers = []

        def respond(repo, tool, action, *args):
            if action == "worktree":
                return "".join(f"worktree {path}\0\0" for path in paths)
            if action == "status":
                workers.append(get_ident())
                if repo.name in paths[:2]:
                    ready.wait()
                if repo.name == paths[1]:
                    return None
            return ""

        command.side_effect = respond
        rows = inflight.collect(Path("."))["worktrees"]
        self.assertLessEqual(len(set(workers)), 3)
        self.assertEqual(len(workers), len(paths))
        self.assertEqual([row["path"] for row in rows[:-1]], paths[:20])
        self.assertEqual(rows[-1], "truncated")
        self.assertEqual(rows[1]["changes"], "unverified")
        self.assertEqual(rows[2]["changes"], [])

    def test_remote_credentials_are_never_forwarded(self):
        with patch("inflight_git.command", side_effect=["https://secret@github.com/org/repo.git", "[]"]) as run:
            self.assertEqual(inflight.pull_requests(Path(".")), [])
            self.assertNotIn("secret", str(run.call_args))


if __name__ == "__main__":
    unittest.main()
