"""R12/C14: timing data never substitute for test or review evidence."""
import json
import tempfile
import unittest
from pathlib import Path

import timing


class Timing(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "task").mkdir()

    def test_rounds_rework_and_last_commit(self):
        events = "received start implement green review changes green review pass commit commit done"
        result = timing.measure([(name, i * 1000) for i, name in enumerate(events.split())])
        self.assertEqual(result, dict(to_implementation=2, implementation_to_green=1,
                                      reviews=[1, 1], rework_to_pass=3, commit_to_done=1,
                                      observed=10, total=11))

    def test_multiple_rejections_and_pending_round(self):
        rows = list(zip("start implement review changes review changes review".split(),
                        range(0, 7000, 1000)))
        with self.assertRaises(ValueError):
            timing.measure(rows + [("done", 8000)])
        result = timing.measure(rows + [("pass", 8000), ("done", 9000)])
        self.assertEqual(result["reviews"], [1, 1, 2])
        self.assertEqual(result["rework_to_pass"], 5)

    def test_missing_is_not_zero(self):
        result = timing.measure([("start", 1), ("implement", 2), ("done", 3)])
        self.assertEqual(result, {"observed": .002, "reviews": []})

    def test_isolated_runs_and_incomplete_or_corrupt(self):
        for name, elapsed in (("task", 2), ("second", 4), ("unfinished", None)):
            (self.root / name).mkdir(exist_ok=True)
            timing.record(self.root, name, "start", 100)
            if elapsed:
                timing.record(self.root, name, "done", 100 + elapsed * 1000)
        for name, payload in (("broken", "sensitive"), ("backwards", '["start",9]\n["done",8]'),
                              ("extra", '["start",1]\n["done",2]\n["done",3]')):
            (self.root / name).mkdir()
            (self.root / name / "timing.jsonl").write_text(payload)
        summary = timing.summary(self.root)
        self.assertEqual(summary["observed"], {"n": 2, "median": 3})
        self.assertEqual(summary["excluded"], 4)
        self.assertNotIn("sensitive", str(summary))
        self.assertNotIn("total", summary)

    def test_compare_paired_cohorts_and_round_weight(self):
        for prefix, millis in (("base-", 5030), ("after-", 6036)):
            for n in range(5):
                name = prefix + str(n)
                (self.root / name).mkdir()
                timing.record(self.root, name, "start", 0)
                timing.record(self.root, name, "review", 0)
                timing.record(self.root, name, "pass", 500)
                timing.record(self.root, name, "review", 500)
                timing.record(self.root, name, "pass", 1300)
                timing.record(self.root, name, "done", millis)
        result = timing.compare(self.root, "base-", "after-")
        self.assertEqual(result["regressions"], ["observed"])
        self.assertEqual(result["baseline"]["reviews"], {"n": 5, "median": .65})
        self.assertEqual(result["recent"]["observed"]["median"], 6.036)

    def test_compare_requires_both_thresholds(self):
        for prefix, millis in (("short", 4000), ("long", 4999), ("old", 5030), ("new", 6035)):
            for n in range(5):
                name = prefix + str(n)
                (self.root / name).mkdir()
                timing.record(self.root, name, "start", 0)
                timing.record(self.root, name, "done", millis)
        for a, b in (("short", "long"), ("old", "new")):
            self.assertEqual(timing.compare(self.root, a, b)["regressions"], [])

    def test_compare_rejects_overlap_and_missing_samples(self):
        for a, b in (("", "after"), ("base", "base-more"), ("x1", "x")):
            with self.assertRaises(ValueError):
                timing.compare(self.root, a, b)
        timing.record(self.root, "task", "start", 0)
        timing.record(self.root, "task", "done", 1000)
        result = timing.compare(self.root, "task", "after")
        self.assertEqual(result["insufficient"], ["observed"])
        self.assertFalse(result["regressions"])

    def test_directory_alias_never_counts_twice(self):
        timing.record(self.root, "task", "start", 100)
        timing.record(self.root, "task", "done", 200)
        try:
            (self.root / "other").symlink_to(self.root / "task", target_is_directory=True)
        except (NotImplementedError, OSError):
            self.skipTest("directory links unavailable")
        self.assertEqual(timing.summary(self.root)["observed"]["n"], 1)
        with self.assertRaises(ValueError):
            timing.record(self.root, "other", "start", 300)

    def test_conflicts_and_paths(self):
        timing.record(self.root, "task", "start", 100)
        for task, event in (("task", "start"), ("task", "unknown"), ("..", "start"),
                            ("a/b", "start"), ("a\\b", "start"), ("task", "pass")):
            with self.assertRaises((OSError, ValueError)):
                timing.record(self.root, task, event, 101)
        self.assertEqual(len((self.root / "task/timing.jsonl").read_text().splitlines()), 1)

    def test_only_active_turn_of_current_thread(self):
        thread = "00000000-0000-0000-0000-000000000001"
        log = self.root / ("rollout-" + thread + ".jsonl")
        def event(kind, turn):
            return json.dumps(dict(type="event_msg", timestamp="2026-01-01T00:00:01Z",
                                   payload=dict(type=kind, turn_id=turn, message="sensitive"))) + "\n"
        log.write_text(event("task_started", "a") + event("task_complete", "a"))
        self.assertIsNone(timing.received(self.root, thread))
        with log.open("a") as out:
            out.write(event("task_started", "b"))
        self.assertEqual(timing.received(self.root, thread), 1767225601000)
        self.assertIsNone(timing.received(self.root, ""))
        timing.record(self.root, "task", "start", 1767225602000, 1767225601000)
        self.assertNotIn("sensitive", (self.root / "task/timing.jsonl").read_text())


if __name__ == "__main__":
    unittest.main()
