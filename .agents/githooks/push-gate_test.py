#!/usr/bin/env python3
"""push-gate regression tests — spec docs/specs/2026-11-30-windows-site-fixes.md R2, C2.

Run: python3 .agents/githooks/push-gate_test.py
Uses temporary directories only and removes them.
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.realpath(__file__))
GATE = os.path.join(HERE, "push-gate.py")
CORPORATE = "## 설치처 프로필\n\n- **사내** — 루트 하네스 수정·커밋·푸시 금지\n"
PERSONAL = "## 설치처 프로필\n\n- **개인** — 수정·커밋·푸시 가능\n"


def git(cwd, *args, check=True):
    # Setup commits must not run this machine's global hooks; pushes under test set hooksPath explicitly.
    return subprocess.run(["git", "-c", "core.hooksPath=/dev/null", *args], cwd=cwd, check=check,
                          capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60)


class PushGate(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def repo(self, name, registry=None, harness=True):
        path = os.path.join(self.tmp, name)
        os.makedirs(path)
        git(path, "init", "-q", "-b", "main")
        git(path, "config", "user.email", "push-gate-test@local")
        git(path, "config", "user.name", "push-gate-test")
        if harness:
            os.makedirs(os.path.join(path, ".agents", "githooks"))
        if registry is not None:
            with open(os.path.join(path, "REGISTRY.md"), "w", encoding="utf-8") as f:
                f.write(registry)
        git(path, "commit", "-q", "--allow-empty", "-m", "init")
        return path

    def gate(self, cwd):
        return subprocess.run([sys.executable, GATE], cwd=cwd, capture_output=True, text=True,
                              encoding="utf-8", errors="replace", timeout=60)

    def test_corporate_harness_root_is_blocked(self):
        r = self.gate(self.repo("root", CORPORATE))
        self.assertEqual(r.returncode, 65, r.stderr)
        self.assertIn("사내", r.stderr)

    def test_gate_reads_the_toplevel_from_a_subdirectory(self):
        root = self.repo("root", CORPORATE)
        sub = os.path.join(root, "docs")
        os.makedirs(sub)
        self.assertEqual(self.gate(sub).returncode, 65)

    def test_linked_worktree_of_a_corporate_root_is_blocked(self):
        root = self.repo("root", CORPORATE)
        wt = os.path.join(self.tmp, "wt")
        git(root, "worktree", "add", "-q", "-b", "side", wt)
        self.assertEqual(self.gate(wt).returncode, 65)

    def test_everything_else_passes(self):
        cases = {
            "personal": (PERSONAL, True),
            "no-section": ("## 경량 모델\n\n- **사내**\n", True),
            "fenced": ("## 설치처 프로필\n\n```\n- **사내**\n```\n", True),
            "no-registry": (None, True),
            "not-a-harness": (CORPORATE, False),
        }
        for name, (registry, harness) in cases.items():
            with self.subTest(name=name):
                self.assertEqual(self.gate(self.repo(name, registry, harness)).returncode, 0)
        outside = os.path.join(self.tmp, "outside")
        os.makedirs(outside)
        self.assertEqual(self.gate(outside).returncode, 0)

    def push(self, registry):
        remote = os.path.join(self.tmp, "remote.git")
        git(self.tmp, "init", "-q", "--bare", remote)
        clone = self.repo("clone", registry)
        git(clone, "remote", "add", "origin", remote)
        r = subprocess.run(["git", "-c", f"core.hooksPath={HERE}", "push", "origin", "HEAD:refs/heads/main"],
                           cwd=clone, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=60)
        refs = git(remote, "for-each-ref", "--format=%(refname)").stdout.split()
        return r, refs

    def test_shim_blocks_a_real_push_from_a_corporate_root(self):
        r, refs = self.push(CORPORATE)
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(refs, [])

    def test_shim_fails_open_when_the_gate_errors_or_is_missing(self):
        # R2: only exit 65 blocks; a crashed or absent gate must not stop every push on the machine.
        for name, body in (("crash", "raise SystemExit(1)\n"), ("absent", None)):
            with self.subTest(gate=name):
                hooks = os.path.join(self.tmp, f"hooks-{name}")
                os.makedirs(hooks)
                shutil.copy2(os.path.join(HERE, "pre-push"), hooks)
                if body is not None:
                    with open(os.path.join(hooks, "push-gate.py"), "w") as f:
                        f.write(body)
                remote = os.path.join(self.tmp, f"remote-{name}.git")
                git(self.tmp, "init", "-q", "--bare", remote)
                clone = self.repo(f"clone-{name}", CORPORATE)
                git(clone, "remote", "add", "origin", remote)
                r = subprocess.run(["git", "-c", f"core.hooksPath={hooks}", "push", "origin", "HEAD:refs/heads/main"],
                                   cwd=clone, capture_output=True, text=True, timeout=60)
                self.assertEqual(r.returncode, 0, r.stderr)

    def test_shim_lets_a_personal_root_push(self):
        r, refs = self.push(PERSONAL)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(refs, ["refs/heads/main"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
