#!/usr/bin/env python3
"""Behavior of the dashboard pending-record helper (spec 2026-11-29-relay-dashboard R11, C1-C5, C12).

Every case runs a copy of the helper inside a temporary harness root, with cwd set to a
different directory, so writes must land under <temp root>/_workspace/relay/ only.
"""
import datetime
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ME = "0b7c7c1e-4d2a-4f39-9a51-1f0e8d6c2b3a"
PEER = "5e2f9a10-8c3b-4d7e-b6a4-93c1d0e7f2ab"
REPO_FORMS = ROOT / ".agents/integrations/relay-dashboard/tests/fixtures/repo-forms.json"
# Built at runtime so this file itself never carries a well-formed credential (secret-gate).
FAKE_TOKEN = "ghp_" + "A1b2C3d4" * 5


def confirm_record(**over):
    rec = {"kind": "confirm", "epic": {"repo": "nohdol97/nohdol-harness", "issue": 43}, "task": "T2",
           "what": "delete the test namespace", "why": "it blocks the next deploy",
           "impact": ["namespace relay-test and its 3 pods"], "impactCheckedAt": "2026-11-29T10:00:00+09:00",
           "undo": "re-apply the manifests", "irreversible": False, "confirmWord": "relay-test"}
    rec.update(over)
    return rec


def question_record(**over):
    rec = {"kind": "question", "epic": None, "task": None, "what": "which layout?", "why": "two fit",
           "options": [{"id": "a", "label": "cards", "suggested": True},
                       {"id": "b", "label": "table", "suggested": False}],
           "freeText": True}
    rec.update(over)
    return rec


class RelayPending(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.root = self.tmp / "harness"
        (self.root / ".agents/hooks").mkdir(parents=True)
        (self.root / ".agents/githooks").mkdir(parents=True)
        for name in ("relay-pending.py", "_common.py"):
            shutil.copy(HERE / name, self.root / ".agents/hooks" / name)
        shutil.copy(ROOT / ".agents/githooks/secret-gate.py", self.root / ".agents/githooks/secret-gate.py")
        self.script = self.root / ".agents/hooks/relay-pending.py"
        self.cwd = self.tmp / "elsewhere"
        self.cwd.mkdir()
        self.pending = self.root / "_workspace/relay/pending"

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def run_helper(self, args, record=None, agent=ME, **env):
        e = {k: v for k, v in os.environ.items() if not k.startswith("PASEO_")}
        e.update(env)
        if agent is not None:
            e["PASEO_AGENT_ID"] = agent
        e = {k: v for k, v in e.items() if v is not None}
        data = None if record is None else (record if isinstance(record, str) else json.dumps(record))
        return subprocess.run([sys.executable, str(self.script), *args], input=data, cwd=self.cwd, env=e,
                              capture_output=True, text=True, timeout=30)

    def files(self):
        return sorted(str(p.relative_to(self.tmp)) for p in self.tmp.rglob("*")
                      if p.is_file())

    def baseline(self):
        return [f for f in self.files() if not f.startswith("harness/_workspace/")]

    def add(self, record, agent=ME):
        r = self.run_helper(["add"], record, agent=agent)
        self.assertEqual(r.returncode, 0, r.stderr)
        rid, fp = r.stdout.split()
        return rid, fp

    # C1
    def test_add_writes_record_and_prints_id_and_fingerprint(self):
        before = self.baseline()
        rid, fp = self.add(confirm_record())
        self.assertRegex(rid, r"^[0-9a-f]{12}$")
        self.assertRegex(fp, r"^[0-9a-f]{16}$")
        path = self.pending / ME / f"{rid}.json"
        raw = path.read_bytes()
        self.assertEqual(fp, hashlib.sha256(raw).hexdigest()[:16])
        rec = json.loads(raw)
        self.assertEqual((rec["version"], rec["id"], rec["agentId"]), (1, rid, ME))
        self.assertRegex(rec["createdAt"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d")
        self.assertEqual(rec["confirmWord"], "relay-test")
        # Only the record itself was written, and only under the temp root's _workspace/relay/.
        self.assertEqual(self.files(), before + [f"harness/_workspace/relay/pending/{ME}/{rid}.json"])

    def test_add_accepts_task_id_with_one_lowercase_suffix(self):
        # #43 lists T8a/T8b; the dashboard's checklist parser and this schema use the same task-ID form.
        rid, _ = self.add(confirm_record(task="T8a"))
        self.assertEqual(json.loads((self.pending / ME / f"{rid}.json").read_bytes())["task"], "T8a")

    def test_c137_add_accepts_a_host_owner_name_epic_repo(self):
        # R78: a GitHub Enterprise epic (host/owner/name, R75) is a valid pending-record epic.
        rid, _ = self.add(confirm_record(epic={"repo": "ghe.example.com/team/app", "issue": 5}))
        rec = json.loads((self.pending / ME / f"{rid}.json").read_bytes())
        self.assertEqual(rec["epic"], {"repo": "ghe.example.com/team/app", "issue": 5})

    def test_c147_add_records_a_github_com_epic_repo_as_owner_name(self):
        # R78·D111: one name per repository, so the record joins the dashboard's o/r epic.
        for repo in ("github.com/o/r", "GitHub.com/o/r"):
            with self.subTest(repo=repo):
                rid, _ = self.add(confirm_record(epic={"repo": repo, "issue": 5}))
                rec = json.loads((self.pending / ME / f"{rid}.json").read_bytes())
                self.assertEqual(rec["epic"], {"repo": "o/r", "issue": 5})

    def test_c135_repo_matches_the_shared_form_fixture(self):
        spec = importlib.util.spec_from_file_location("relay_pending", self.script)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        forms = json.loads(REPO_FORMS.read_text(encoding="utf-8"))
        for name in forms["accept"]:
            with self.subTest(accept=name):
                self.assertIsNotNone(mod.REPO.fullmatch(name))
        for name in forms["reject"]:
            with self.subTest(reject=name):
                self.assertIsNone(mod.REPO.fullmatch(name))

    def test_c135_add_rejects_an_epic_repo_outside_the_form(self):
        for repo in ("-o/r", "a/b/c", "h.x/-o/r"):
            with self.subTest(repo=repo):
                self.assert_rejected(confirm_record(epic={"repo": repo, "issue": 5}))

    def test_add_reads_record_from_file_argument(self):
        src = self.cwd / "rec.json"
        src.write_text(json.dumps(question_record()), encoding="utf-8")
        r = self.run_helper(["add", str(src)])
        self.assertEqual(r.returncode, 0, r.stderr)
        rid, _ = r.stdout.split()
        self.assertTrue((self.pending / ME / f"{rid}.json").is_file())

    def test_resolve_deletes_the_record(self):
        rid, _ = self.add(question_record())
        r = self.run_helper(["resolve", rid])
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse((self.pending / ME / f"{rid}.json").exists())

    def test_update_keeps_id_and_changes_fingerprint(self):
        rid, fp = self.add(confirm_record())
        created = json.loads((self.pending / ME / f"{rid}.json").read_text())["createdAt"]
        r = self.run_helper(["update", rid], confirm_record(impactCheckedAt="2026-11-29T11:00:00+09:00"))
        self.assertEqual(r.returncode, 0, r.stderr)
        rid2, fp2 = r.stdout.split()
        self.assertEqual(rid2, rid)
        self.assertNotEqual(fp2, fp)
        raw = (self.pending / ME / f"{rid}.json").read_bytes()
        self.assertEqual(fp2, hashlib.sha256(raw).hexdigest()[:16])
        rec = json.loads(raw)
        self.assertEqual((rec["impactCheckedAt"], rec["createdAt"]), ("2026-11-29T11:00:00+09:00", created))
        self.assertEqual(len(list((self.pending / ME).iterdir())), 1)

    def test_update_of_a_missing_record_fails_without_writing(self):
        r = self.run_helper(["update", "0123456789ab"], confirm_record())
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(self.pending.exists())

    # C2 — one case each; no file may appear and the exit is non-zero.
    def assert_rejected(self, record):
        before = self.files()
        r = self.run_helper(["add"], record)
        # 65 is the deliberate rejection; a crash (1) would also leave no file but pins no guard.
        self.assertEqual(r.returncode, 65, r.stdout + r.stderr)
        self.assertEqual(self.files(), before)
        self.assertEqual(r.stdout, "")
        return r

    def test_rejects_file_over_16_kib_even_when_every_field_is_within_its_limit(self):
        self.assert_rejected(confirm_record(what="가" * 300, why="가" * 1000, undo="가" * 500,
                                            impact=["가" * 200] * 20))

    def test_rejects_missing_field(self):
        rec = confirm_record()
        del rec["undo"]
        self.assert_rejected(rec)

    def test_rejects_field_of_the_other_kind(self):
        self.assert_rejected(question_record(confirmWord="relay-test"))

    def test_rejects_secret_gate_pattern(self):
        self.assert_rejected(confirm_record(why=f"token {FAKE_TOKEN} leaked"))

    def test_rejects_private_tag(self):
        self.assert_rejected(confirm_record(impact=["cluster <private>corp-prod-1</private>"]))

    def test_rejects_field_limits_and_shapes(self):
        cases = {
            "what too long": confirm_record(what="x" * 301),
            "confirmWord with space": confirm_record(confirmWord="relay test"),
            "too many options": question_record(options=[{"id": str(i), "label": "l", "suggested": False}
                                                         for i in range(7)]),
            "non-bool irreversible": confirm_record(irreversible="no"),
            "naive impactCheckedAt": confirm_record(impactCheckedAt="2026-11-29T10:00:00"),
            # Forms Python's fromisoformat takes but the dashboard reader does not (T8b correctness F2).
            "impactCheckedAt offset without colon": confirm_record(impactCheckedAt="2026-11-29T06:16:19+0000"),
            "impactCheckedAt with a space separator": confirm_record(impactCheckedAt="2026-11-29 06:16:19+00:00"),
            "impactCheckedAt in compact form": confirm_record(impactCheckedAt="20261129T061619+0000"),
            "impactCheckedAt with non-ASCII digits": confirm_record(impactCheckedAt="２026-11-29T06:16:19+00:00"),
            "helper-owned field supplied": confirm_record(id="0123456789ab"),
            "unknown kind": confirm_record(kind="notice"),
            "task with two suffix letters": confirm_record(task="T8ab"),
            "lowercase task": confirm_record(task="t8"),
            "not json": "{not json",
            "not an object": "[]",
        }
        for name, rec in cases.items():
            with self.subTest(name):
                self.assert_rejected(rec)

    def test_rejects_impact_time_more_than_60_s_in_the_future(self):
        # A local time labelled UTC on a +09:00 machine reads 9 h ahead; the dashboard would keep approval open.
        ahead = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=9)
        self.assert_rejected(confirm_record(impactCheckedAt=ahead.isoformat(timespec="seconds")))
        # Just past the bound: 90 s ahead leaves room for the time the subprocess takes to start.
        just_past = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=90)
        self.assert_rejected(confirm_record(impactCheckedAt=just_past.isoformat(timespec="seconds")))

    def test_accepts_impact_time_within_clock_skew_and_the_reader_forms(self):
        now = datetime.datetime.now(datetime.timezone.utc)
        for value in ((now + datetime.timedelta(seconds=30)).isoformat(timespec="seconds"),
                      "2026-11-29T06:16:19Z", "2026-11-29T06:16:19.123+09:00", "2026-11-29T06:16+09:00"):
            with self.subTest(value):
                self.add(confirm_record(impactCheckedAt=value))

    # C3
    def test_missing_or_malformed_agent_id_exits_69_and_creates_nothing(self):
        for agent in (None, "", "../x", ME.upper(), ME + "/..", "agent-me"):
            with self.subTest(agent=agent):
                before = self.files()
                r = self.run_helper(["add"], confirm_record(), agent=agent)
                self.assertEqual(r.returncode, 69, r.stderr)
                self.assertEqual(self.files(), before)
                self.assertFalse((self.root / "_workspace").exists())
                self.assertFalse((self.tmp / "x").exists())

    # C4
    def test_check_passes_only_on_own_record_with_equal_fingerprint(self):
        rid, fp = self.add(confirm_record())
        self.assertEqual(self.run_helper(["check", rid, fp]).returncode, 0)

    def test_check_fails_when_no_record(self):
        self.assertNotEqual(self.run_helper(["check", "0123456789ab", "0123456789abcdef"]).returncode, 0)

    def test_check_fails_when_one_byte_changed(self):
        rid, fp = self.add(confirm_record())
        path = self.pending / ME / f"{rid}.json"
        raw = bytearray(path.read_bytes())
        raw[-2] = ord(" ") if raw[-2] != ord(" ") else ord("\t")
        path.write_bytes(bytes(raw))
        self.assertNotEqual(self.run_helper(["check", rid, fp]).returncode, 0)

    def test_check_fails_when_record_exists_only_in_another_agents_dir(self):
        rid, fp = self.add(confirm_record(), agent=PEER)
        self.assertEqual(self.run_helper(["check", rid, fp], agent=PEER).returncode, 0)
        self.assertNotEqual(self.run_helper(["check", rid, fp]).returncode, 0)

    def test_resolve_cannot_delete_another_agents_record(self):
        rid, _ = self.add(confirm_record(), agent=PEER)
        self.assertNotEqual(self.run_helper(["resolve", rid]).returncode, 0)
        self.assertTrue((self.pending / PEER / f"{rid}.json").is_file())

    def test_usage_errors_exit_64(self):
        for args in ([], ["frob"], ["check", "0123456789ab"], ["check", "../../x", "0123456789abcdef"],
                     ["resolve", "../x"]):
            with self.subTest(args=args):
                self.assertEqual(self.run_helper(args).returncode, 64)

    # C12 — stderr names the secret-gate label (Korean) as UTF-8 under a non-UTF-8 locale.
    def test_output_is_utf8_under_non_utf8_locale(self):
        e = {k: v for k, v in os.environ.items() if not k.startswith("PASEO_")}
        e.update({"PASEO_AGENT_ID": ME, "LC_ALL": "C", "LANG": "C", "PYTHONUTF8": "0",
                  "PYTHONCOERCECLOCALE": "0"})
        e.pop("PYTHONIOENCODING", None)
        r = subprocess.run([sys.executable, str(self.script), "add"], cwd=self.cwd, env=e, capture_output=True,
                           input=json.dumps(confirm_record(why=FAKE_TOKEN)).encode(), timeout=30)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("GitHub 토큰".encode("utf-8"), r.stderr)


SKILL = ROOT / ".agents/skills/orchestrate/SKILL.md"


class OrchestrateRuleContract(unittest.TestCase):
    """C5: the orchestrate rule for dashboard pending records."""

    def section(self):
        text = SKILL.read_text(encoding="utf-8")
        m = re.search(r"^## Dashboard pending records.*?(?=^## )", text, re.S | re.M)
        self.assertIsNotNone(m, "section missing")
        return m.group(0)

    def test_rule_phrases(self):
        body = self.section()
        for phrase in ("Paseo main thread only",
                       "before asking",
                       "relay-pending.py add",
                       "If `add` fails, ask in chat anyway",
                       "`check` → `resolve` → act",
                       "non-zero `check` is not approval",
                       "ask again",
                       "answered in chat, `resolve` too"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, body)

    def test_question_boundary_points_to_the_rule(self):
        item5 = [l for l in SKILL.read_text(encoding="utf-8").split("\n")
                 if l.startswith("5. **Autonomous execution")][0]
        self.assertIn("§Dashboard pending records", item5)


if __name__ == "__main__":
    unittest.main()
