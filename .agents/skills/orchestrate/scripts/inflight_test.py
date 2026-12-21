"""C1: metadata only, source failures and platform routing."""
import json
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

import inflight


class Evidence(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.root = self.home / "작업 root"
        self.sessions = self.home / ".codex/sessions/2026"
        self.sessions.mkdir(parents=True)
        self.log = self.root / "_workspace/task/team-log.jsonl"
        self.log.parent.mkdir(parents=True)
        self.log.write_text("private body", encoding="utf8")

    def collect(self):
        return inflight.local(self.root, self.home, time.time(), {})

    def test_recent_same_root_metadata_only(self):
        for name, cwd in [("own", self.root), ("other", self.home), ("old", self.root)]:
            path = self.sessions / (name + ".jsonl")
            path.write_text(json.dumps(dict(type="session_meta", payload=dict(cwd=str(cwd)))) +
                            "\nprivate body", encoding="utf8")
        os.utime(path, (1, 1))
        data = self.collect()
        self.assertEqual(["own.jsonl"], data["codex"])
        self.assertEqual(["task"], data["team_logs"])
        self.assertNotIn("private body", str(data))
        self.assertEqual("unverified", data["pi"])
        self.assertEqual("unverified", data["claude"])

    def test_bad_metadata_is_not_empty(self):
        self.assertEqual([], self.collect()["codex"])
        (self.sessions / "broken.jsonl").write_text("{}", encoding="utf8")
        self.assertEqual("unverified", self.collect()["codex"])

    def test_process_paths_and_windows(self):
        with patch("subprocess.check_output", return_value=(
                '11 git -C "' + str(self.root) + '" status\n12 other\n').encode()) as run:
            self.assertEqual([11], inflight.processes([self.root], False))
            run.return_value = json.dumps([dict(ProcessId=13, CommandLine=str(self.root))]).encode()
            self.assertEqual([13], inflight.processes([self.root], True))
            self.assertIn("Get-CimInstance", str(run.call_args))
            run.side_effect = OSError
            self.assertEqual("unverified", inflight.processes([self.root], True))


if __name__ == "__main__":
    unittest.main()
