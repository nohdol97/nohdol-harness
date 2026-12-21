"""C16/C20: inspect a disposable repository, never execute its tests."""
from pathlib import Path
import subprocess
import tempfile
import unittest
from threading import Barrier
from unittest.mock import patch

import preflight


class Preflight(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.git("init", "-q")
        self.git("config", "core.autocrlf", "false")
        for name in ("old.py", "gone.ts", "한 글.py", "clean.py"):
            (self.repo / name).write_bytes(b"x = 1\n")
        self.git("add", ".")
        self.git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                 "-c", "core.hooksPath=disabled", "commit", "-qm", "base")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.repo)

    def test_changes_and_no_mutation(self):
        self.git("mv", "old.py", "new.py")
        (self.repo / "gone.ts").unlink()
        (self.repo / "한 글.py").write_bytes(b"<<<<<<< HEAD\nprivate-value   \n")
        (self.repo / "new file.py").touch()
        before = self.git("status", "--porcelain", "-z")
        result = preflight.inspect(self.repo)
        self.assertEqual(self.git("status", "--porcelain", "-z"), before)
        self.assertEqual(set(result["changed"]), {"old.py", "new.py", "gone.ts", "한 글.py"})
        self.assertEqual(result["untracked"], ["new file.py"])
        self.assertEqual(result["diff_check"], "findings")
        self.assertNotIn("private-value", str(result))
        self.assertEqual(preflight.inspect(self.repo, paths=["clean.py"])["diff_check"], "clean")

    def test_invalid_base_is_not_clean(self):
        for base in ("--help", "unresolved-revision"):
            with self.assertRaises((ValueError, subprocess.CalledProcessError)):
                preflight.inspect(self.repo, base)

    def test_candidates_and_unknowns(self):
        for name in ("old_test.py", "test_old.py", "new.tsx", "new.spec.ts", "solo.go",
                     "solo_test.go", "config.json", "new.test.tsx"):
            (self.repo / name).touch()
        (self.repo / "old.py").unlink()
        result = preflight.inspect(self.repo, paths=["old.py", "new.tsx", "solo.go", "config.json"])
        self.assertEqual(result["unmapped"], ["config.json"])
        self.assertEqual(result["candidates"]["old.py"], ["old_test.py", "test_old.py"])
        self.assertEqual(result["candidates"]["new.tsx"], ["new.spec.ts", "new.test.tsx"])
        self.assertEqual(result["candidates"]["solo.go"], ["solo_test.go"])
        self.assertEqual(preflight.inspect(self.repo, paths=["test_old.py"])["candidates"],
                         {"test_old.py": ["test_old.py"]})

    def test_overlap_after_base_and_propagate_failure(self):
        ready = Barrier(3, timeout=3)
        run = subprocess.run

        def invoke(args, **kwargs):
            if "rev-parse" not in args:
                ready.wait()
                if "ls-files" in args:
                    raise subprocess.TimeoutExpired("git", 30)
            return run(args, **kwargs)

        with patch("preflight.subprocess.run", side_effect=invoke):
            with self.assertRaises(subprocess.TimeoutExpired):
                preflight.inspect(self.repo)
