#!/usr/bin/env python3
"""Behavior of the epic body helper (spec 2026-12-06-epic-body-helper C1-C9, C12-C14).

A fake `gh` first on PATH simulates issues from a JSON state file and logs every argv; the lint is the REAL
dashboard lint (C6 points it at a missing directory). Every case runs the helper from a different cwd.
"""
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCRIPT = HERE / "epic-body.py"
REPO = "acme/widgets"

FAKE_GH = r'''#!/usr/bin/env python3
import json, os, sys
path = os.environ["EPIC_FAKE_GH_STATE"]
st = json.load(open(path))
argv = sys.argv[1:]
st["log"].append(argv)

def save():
    json.dump(st, open(path, "w"))

def opt(name):
    return argv[argv.index(name) + 1] if name in argv else None

if argv[:2] == ["issue", "view"]:
    st["views"] += 1
    for ch in st["view_changes"]:
        if ch["on_view"] == st["views"]:
            st["issues"][str(ch["number"])]["body"] = ch["body"]
    save()
    iss = st["issues"].get(argv[2])
    if iss is None:
        sys.stderr.write("not found\nhint: second detail line\n")
        sys.exit(1)
    print(json.dumps({"body": iss["body"], "url": iss["url"]}))
elif argv[:2] == ["issue", "edit"]:
    with open(opt("--body-file"), "rb") as f:
        body = f.read().decode("utf-8")
    if st.get("rstrip_on_store"):
        body = "\n".join(l.rstrip() for l in body.split("\n"))
    st["issues"][argv[2]]["body"] = body + ("X" if st.get("mismatch_after_write") else "")
    save()
elif argv[:2] == ["issue", "create"]:
    if st.get("label_missing"):
        save()
        sys.stderr.write("could not add label: 'epic' not found\n")
        sys.exit(1)
    n = str(max([int(k) for k in st["issues"]] + [0]) + 1)
    with open(opt("--body-file"), "rb") as f:
        st["issues"][n] = {"body": f.read().decode("utf-8"), "url": "https://github.com/%s/issues/%s" % (opt("-R"), n)}
    save()
    print(st["issues"][n]["url"])
else:
    save()
    sys.exit(2)
'''

GOOD = (
    "## 배경\n\n이유.\n\n## 테스트\n\n| C1 | 기준 |\n|---|---|\n| C1 | 동작 |\n\n"
    "## 태스크\n\n- [ ] T0 테스트 골격\n- [ ] T1 기능 하나 (C1 · 선행: T0)\n- [ ] T2 기능 둘 (C1 · 선행: T0)\n\n"
    "## 진행 로그\n\n- [ ] T1 로그 속 같은 ID\n"
)


class EpicBody(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.bin = self.tmp / "bin"
        self.bin.mkdir()
        gh = self.bin / "gh"
        gh.write_text(FAKE_GH)
        gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
        self.state = self.tmp / "state.json"
        self.cwd = self.tmp / "elsewhere"
        self.cwd.mkdir()
        self.set_state({}, {})

    def set_state(self, issues, extra):
        st = {"issues": {str(k): {"body": b, "url": "https://github.com/%s/%s/%s" % (REPO, kind, k)}
                         for k, (b, kind) in issues.items()},
              "log": [], "views": 0, "view_changes": []}
        st.update(extra)
        self.state.write_text(json.dumps(st))

    def st(self):
        return json.loads(self.state.read_text())

    def writes(self, verb="edit"):
        return [a for a in self.st()["log"] if a[:2] == ["issue", verb]]

    def body(self, n=1):
        return self.st()["issues"][str(n)]["body"]

    def run_cli(self, *args, dash=None):
        env = dict(os.environ)
        env["PATH"] = str(self.bin) + os.pathsep + env["PATH"]
        env["EPIC_FAKE_GH_STATE"] = str(self.state)
        if dash is not None:
            env["EPIC_BODY_DASHBOARD_DIR"] = str(dash)
        return subprocess.run([sys.executable, str(SCRIPT), *args], cwd=self.cwd, env=env,
                              capture_output=True, text=True, timeout=300)

    def file(self, text, name="body.md"):
        p = self.tmp / name
        p.write_bytes(text.encode("utf-8"))
        return str(p)

    def assertLast(self, r):
        lines = (r.stdout + r.stderr).strip().splitlines()
        self.assertTrue(lines and lines[-1].startswith("epic-body:"), r.stdout + r.stderr)

    # C1
    def test_c1_tick_flips_only_that_line(self):
        self.set_state({1: (GOOD, "issues")}, {})
        r = self.run_cli("tick", f"{REPO}#1", "T1")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.body(), GOOD.replace("- [ ] T1 기능 하나", "- [x] T1 기능 하나", 1))
        self.assertEqual(len(self.writes()), 1)
        self.assertLast(r)

    def test_c1_tick_pr_suffix_and_existing_ref(self):
        self.set_state({1: (GOOD, "issues")}, {})
        r = self.run_cli("tick", f"{REPO}#1", "T1", "--pr", "65")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("- [x] T1 기능 하나 (C1 · 선행: T0) — PR #65\n", self.body())
        has = GOOD.replace("(C1 · 선행: T0)\n- [ ] T2", "(C1 · 선행: T0) #65\n- [ ] T2", 1)
        self.set_state({1: (has, "issues")}, {})
        r = self.run_cli("tick", f"{REPO}#1", "T1", "--pr", "65")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.body(), has.replace("- [ ] T1", "- [x] T1", 1))
        # #650 is a different PR: the suffix is still added
        other = GOOD.replace("(C1 · 선행: T0)\n- [ ] T2", "(C1 · 선행: T0) #650\n- [ ] T2", 1)
        self.set_state({1: (other, "issues")}, {})
        self.run_cli("tick", f"{REPO}#1", "T1", "--pr", "65")
        self.assertIn("#650 — PR #65\n", self.body())

    def test_c1_crlf_preserved(self):
        crlf = GOOD.replace("\n", "\r\n")
        self.set_state({1: (crlf, "issues")}, {})
        r = self.run_cli("tick", f"{REPO}#1", "T1", "--pr", "7")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.body(), crlf.replace("- [ ] T1 기능 하나 (C1 · 선행: T0)\r\n",
                                                    "- [x] T1 기능 하나 (C1 · 선행: T0) — PR #7\r\n", 1))

    def test_c1_bold_task_id(self):
        bold = GOOD.replace("- [ ] T1 기능 하나", "- [ ] **T1** 기능 하나", 1)
        self.set_state({1: (bold, "issues")}, {})
        r = self.run_cli("tick", f"{REPO}#1", "T1")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("- [x] **T1** 기능 하나", self.body())

    # C2
    def test_c2_already_checked_no_write(self):
        done = GOOD.replace("- [ ] T1", "- [X] T1", 1)
        self.set_state({1: (done, "issues")}, {})
        r = self.run_cli("tick", f"{REPO}#1", "T1")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.writes(), [])
        self.assertEqual(self.body(), done)

    def test_c2_missing_and_duplicate_and_other_section(self):
        self.set_state({1: (GOOD, "issues")}, {})
        r = self.run_cli("tick", f"{REPO}#1", "T9")
        self.assertEqual(r.returncode, 65, r.stdout + r.stderr)
        self.assertEqual(self.writes(), [])
        dup = GOOD.replace("- [ ] T2 기능 둘", "- [ ] T1 기능 하나 또", 1)
        self.set_state({1: (dup, "issues")}, {})
        r = self.run_cli("tick", f"{REPO}#1", "T1")
        self.assertEqual(r.returncode, 65, r.stdout + r.stderr)
        self.assertEqual(self.writes(), [])
        self.assertLast(r)

    def test_c2_other_section_line_untouched(self):
        self.set_state({1: (GOOD, "issues")}, {})
        self.run_cli("tick", f"{REPO}#1", "T1")
        self.assertTrue(self.body().endswith("## 진행 로그\n\n- [ ] T1 로그 속 같은 ID\n"))

    # C3
    def test_c3_pull_request_rejected(self):
        self.set_state({1: (GOOD, "pull")}, {})
        for args in (("tick", f"{REPO}#1", "T1"), ("set", f"{REPO}#1", "--base", self.file(GOOD, "base.md"), self.file(GOOD))):
            r = self.run_cli(*args)
            self.assertEqual(r.returncode, 65, r.stdout + r.stderr)
            self.assertEqual(self.writes(), [])
            self.assertLast(r)

    # C4
    def test_c4_concurrent_edit_once_is_merged_in(self):
        edited = GOOD.replace("## 배경\n\n이유.", "## 배경\n\n동료가 고친 이유.")
        self.set_state({1: (GOOD, "issues")}, {"view_changes": [{"on_view": 2, "number": 1, "body": edited}]})
        r = self.run_cli("tick", f"{REPO}#1", "T1")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.body(), edited.replace("- [ ] T1 기능 하나", "- [x] T1 기능 하나", 1))
        self.assertEqual(len(self.writes()), 1)

    def test_c4_concurrent_edit_twice_gives_75(self):
        a = GOOD.replace("이유.", "A.")
        b = GOOD.replace("이유.", "B.")
        self.set_state({1: (GOOD, "issues")}, {"view_changes": [
            {"on_view": 2, "number": 1, "body": a}, {"on_view": 4, "number": 1, "body": b}]})
        r = self.run_cli("tick", f"{REPO}#1", "T1")
        self.assertEqual(r.returncode, 75, r.stdout + r.stderr)
        self.assertEqual(self.writes(), [])
        self.assertLast(r)

    # C5
    def test_c5_set_lint_problem_blocks(self):
        self.set_state({1: (GOOD, "issues")}, {})
        bad = GOOD.replace("## 태스크", "## 작업 목록")
        r = self.run_cli("set", f"{REPO}#1", "--base", self.file(GOOD, "base.md"), self.file(bad))
        self.assertEqual(r.returncode, 65, r.stdout + r.stderr)
        self.assertEqual(self.writes(), [])
        self.assertIn("epic-lint:", r.stdout + r.stderr)
        self.assertLast(r)

    def test_c5_set_baseline_problem_allowed(self):
        legacy = GOOD.replace("- [ ] T2 기능 둘 (C1 · 선행: T0)", "- [ ] 이름 없는 줄")
        self.set_state({1: (legacy, "issues")}, {})
        new = legacy.replace("기능 하나", "기능 하나 수정")
        r = self.run_cli("set", f"{REPO}#1", "--base", self.file(legacy, "base.md"), self.file(new))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(len(self.writes()), 1)
        self.assertEqual(self.body(), new)

    # C6
    def test_c6_lint_unavailable(self):
        missing = self.tmp / "nowhere"
        self.set_state({1: (GOOD, "issues")}, {})
        r = self.run_cli("set", f"{REPO}#1", "--base", self.file(GOOD, "base.md"), self.file(GOOD.replace("이유", "다른 이유")),
                         dash=missing)
        self.assertEqual(r.returncode, 69, r.stdout + r.stderr)
        self.assertEqual(self.writes(), [])
        r = self.run_cli("create", REPO, "--title", "t", self.file(GOOD), dash=missing)
        self.assertEqual(r.returncode, 69, r.stdout + r.stderr)
        self.assertEqual(self.writes("create"), [])
        r = self.run_cli("tick", f"{REPO}#1", "T1", dash=missing)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(len(self.writes()), 1)
        self.assertIn("lint", r.stderr)
        self.assertIn("epic-lint", r.stderr)

    # C7
    def test_c7_mismatch_after_write(self):
        self.set_state({1: (GOOD, "issues")}, {"mismatch_after_write": True})
        r = self.run_cli("tick", f"{REPO}#1", "T1")
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertLast(r)

    # C14: the fake gh strips trailing whitespace when storing, so the read-back differs byte-wise
    def test_c14_trailing_space_difference_is_tolerated(self):
        body = GOOD.replace("기능 둘 (C1 · 선행: T0)", "기능 둘 (C1 · 선행: T0)  ")
        self.set_state({1: (body, "issues")}, {"rstrip_on_store": True})
        r = self.run_cli("tick", f"{REPO}#1", "T1")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(len(self.writes()), 1)
        self.assertNotEqual(self.body(), body.replace("- [ ] T1", "- [x] T1", 1))

    # C8
    def test_c8_create(self):
        self.set_state({}, {})
        r = self.run_cli("create", REPO, "--title", "새 에픽", self.file(GOOD))
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        call = self.writes("create")
        self.assertEqual(len(call), 1)
        self.assertIn("--label", call[0])
        self.assertEqual(call[0][call[0].index("--label") + 1], "epic")
        self.assertIn(f"https://github.com/{REPO}/issues/1", r.stdout)
        self.assertLast(r)

    def test_c8_create_lint_problem(self):
        self.set_state({}, {})
        bad = GOOD.replace("T0", "S0").replace("T1", "S1").replace("T2", "S2")
        r = self.run_cli("create", REPO, "--title", "x", self.file(bad))
        self.assertEqual(r.returncode, 65, r.stdout + r.stderr)
        self.assertEqual(self.writes("create"), [])

    def test_c8_create_missing_label_hint(self):
        self.set_state({}, {"label_missing": True})
        r = self.run_cli("create", REPO, "--title", "x", self.file(GOOD))
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertIn(f"gh label create epic -R {REPO}", r.stdout + r.stderr)

    # C9
    def test_c9_usage(self):
        self.set_state({1: (GOOD, "issues")}, {})
        f = self.file(GOOD)
        cases = [
            ("tick", "bad repo#1", "T1"), ("tick", "acme#1", "T1"), ("tick", f"{REPO}#0", "T1"),
            ("tick", f"{REPO}#x", "T1"), ("tick", f"{REPO}#1", "t1"), ("tick", f"{REPO}#1", "T"),
            ("tick", f"{REPO}#1", "T1", "--pr", "x"), ("tick", f"{REPO}#1"), ("bogus",), (),
            ("set", f"{REPO}#1"), ("set", f"{REPO}#1", "--base", f, str(self.tmp / "absent.md")),
            ("set", f"{REPO}#1", f), ("set", f"{REPO}#1", f, f), ("set", f"{REPO}#1", "--base", str(self.tmp / "absent.md"), f),
            ("tick", f"{REPO}#1\n", "T1"), ("tick", f"{REPO}#\u0661", "T1"), ("tick", f"{REPO}\n#1", "T1"),
            ("tick", f"{REPO}#1", "T1\n"), ("tick", f"{REPO}#1", "T\u0661"),
            ("tick", f"{REPO}#1", "T1", "--pr", "\u0661"), ("tick", f"{REPO}#1", "T1", "--pr", "5\n"),
            ("create", f"{REPO}\n", "--title", "t", f),
            ("create", REPO, f), ("create", "nope", "--title", "t", f),
        ]
        for c in cases:
            r = self.run_cli(*c)
            self.assertEqual(r.returncode, 64, (c, r.stdout, r.stderr))
            self.assertLast(r)
        self.assertEqual(self.st()["log"], [])

    # C4 (R7, F2): set's --base must match the live body
    def test_c4_set_stale_base_gives_75(self):
        live = GOOD.replace("- [ ] T1 기능 하나 (C1 · 선행: T0)", "- [x] T1 기능 하나 (C1 · 선행: T0) — PR #65", 1)
        self.set_state({1: (live, "issues")}, {})
        new = GOOD.replace("이유.", "고친 이유.")
        r = self.run_cli("set", f"{REPO}#1", "--base", self.file(GOOD, "base.md"), self.file(new))
        self.assertEqual(r.returncode, 75, r.stdout + r.stderr)
        self.assertEqual(self.writes(), [])
        self.assertEqual(self.body(), live)
        self.assertLast(r)

    def test_c4_set_base_trailing_newline_difference_passes(self):
        self.set_state({1: (GOOD, "issues")}, {})
        new = GOOD.replace("이유.", "고친 이유.")
        for variant in (GOOD.rstrip("\n"), GOOD.replace("\n", "\r\n") + "\n\n"):
            r = self.run_cli("set", f"{REPO}#1", "--base", self.file(variant, "base.md"), self.file(new))
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.set_state({1: (GOOD, "issues")}, {})

    # C12 (R6·R9, F1): npm-style warning on stderr must not change the lint verdict. The wrapper dir is a copy of the
    # dashboard layout whose scripts/epic-lint.ts writes the warning to stderr, then loads the REAL epic-lint.ts.
    def stderr_noise_dash(self):
        real = HERE.parent / "integrations" / "relay-dashboard"
        d = self.tmp / "noisy-dash"
        (d / "scripts").mkdir(parents=True)
        (d / "node_modules").symlink_to(real / "node_modules")
        (d / "package.json").write_text('{"type":"module"}')
        (d / "scripts" / "epic-lint.ts").write_text(
            'process.stderr.write("npm warn Unknown env config bogus\\n");\n'
            f'await import({json.dumps(str(real / "scripts" / "epic-lint.ts"))});\n')
        return d

    def test_c12_stderr_warning_does_not_change_lint_verdict(self):
        dash = self.stderr_noise_dash()
        self.set_state({1: (GOOD, "issues")}, {})
        bad = GOOD.replace("## 태스크", "## 작업 목록")
        r = self.run_cli("set", f"{REPO}#1", "--base", self.file(GOOD, "base.md"), self.file(bad), dash=dash)
        self.assertEqual(r.returncode, 65, r.stdout + r.stderr)
        self.assertEqual(self.writes(), [])
        self.assertLast(r)
        self.assertIn("epic-lint:", r.stdout)
        r = self.run_cli("set", f"{REPO}#1", "--base", self.file(GOOD, "base.md"), self.file(GOOD.replace("이유.", "다름.")),
                         dash=dash)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(len(self.writes()), 1)

    # R9 (F6): multi-line detail comes before the final epic-body line
    def test_r9_gh_failure_detail_precedes_last_line(self):
        self.set_state({}, {})
        r = self.run_cli("tick", f"{REPO}#9", "T1")
        self.assertEqual(r.returncode, 1, r.stdout + r.stderr)
        self.assertLast(r)
        self.assertIn("hint: second detail line", r.stderr)
        self.assertEqual(sum(l.startswith("epic-body:") for l in r.stderr.splitlines()), 1)

    # C13 (R5, F4): JavaScript line/whitespace semantics
    def tick_rc(self, section, task="T1", **extra):
        body = "## 배경\n\nx\n\n" + section
        self.set_state({1: (body, "issues")}, extra)
        return body, self.run_cli("tick", f"{REPO}#1", task)

    def test_c13_lone_cr_and_line_separator_lines_are_not_tasks(self):
        for sep in ("\r", "\u2028", "\u2029"):
            body, r = self.tick_rc(f"## 태스크\n\n- [ ] T0 a\n- [ ] T1 a{sep}b\n")
            self.assertEqual(r.returncode, 65, (sep, r.stdout, r.stderr))
            self.assertEqual(self.writes(), [])

    def test_c13_nel_and_unit_separator_are_not_whitespace(self):
        for ch in ("\u0085", "\x1f"):
            body, r = self.tick_rc(f"## 태스크\n\n- [ ] T0 a\n- [ ]{ch}T1 a\n")
            self.assertEqual(r.returncode, 65, (ch, r.stdout, r.stderr))
            self.assertEqual(self.writes(), [])

    def test_c13_feff_heading_is_a_section(self):
        body, r = self.tick_rc("## 태스크\ufeff\n\n- [ ] T0 a\n- [ ] T1 a\n", task="T0")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.body(), body.replace("- [ ] T0", "- [x] T0", 1))


if __name__ == "__main__":
    unittest.main()
