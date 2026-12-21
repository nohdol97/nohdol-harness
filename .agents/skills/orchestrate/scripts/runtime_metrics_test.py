"""C22. Synthetic Codex events contain no real user material."""
import json
import unittest

from runtime_metrics import report


def row(ms, kind, turn="a", **data):
    channel = "response_item" if "call_id" in data else "event_msg"
    return json.dumps(dict(timestamp=f"1970-01-01T00:00:{ms//1000:02}.{ms%1000:03}Z",
                           type=channel, payload=dict(type=kind, turn_id=turn, **data)))


def item(start, end, category, **meta):
    return row(end, "item_completed", started_at_ms=start, completed_at_ms=end,
               item=dict(type=category, **meta))


class Runtime(unittest.TestCase):
    def test_overlapping_intervals_and_privacy(self):
        rows = [
            row(0, "task_started"),
            item(50, 50, "SubAgentActivity", kind="started", agent_thread_id="private"),
            row(100, "function_call", name="exec", call_id="x", arguments="private"),
            row(150, "custom_tool_call", name="exec", call_id="y"),
            row(200, "function_call_output", call_id="x"),
            row(300, "custom_tool_call_output", call_id="y", output="private"),
            row(400, "function_call", name="wait_agent", call_id="z"),
            row(500, "function_call_output", call_id="z"),
            item(450, 550, "AgentMessage", content="private"),
            row(1000, "task_complete", time_to_first_token_ms=80),
        ]
        rows.insert(-1, item(600, 600, "SubAgentActivity", kind="completed", agent_thread_id="private"))
        result = report(rows)
        self.assertNotIn("private", json.dumps(result))
        self.assertEqual(result["turns"], [dict(wall_ms=1000, first_token_ms=80,
            message_ms=100, tool_ms=200, tool_calls=2, agent_wait_ms=100,
            agent_active_ms=550, unattributed_ms=650)])

    def test_exclude_aborted_mismatched_and_open(self):
        data = [row(0, "task_started"), row(50, "turn_aborted"),
                row(100, "task_started"), row(105, "task_complete", turn="b"),
                row(200, "task_started"), row(300, "function_call", name="exec", call_id="x"),
                row(400, "task_complete"), row(500, "task_started")]
        self.assertEqual(report(data)["turns"], [])

    def test_explicit_foreign_call_or_output_excluded_but_missing_ids_supported(self):
        for kind in ("function_call", "custom_tool_call"):
            for call_turn, output_turn in (("b", "a"), ("a", "b"), ("b", "b")):
                data = [row(0, "task_started"),
                        row(1, kind, call_turn, name="exec", call_id="x"),
                        row(9, kind + "_output", output_turn, call_id="x"),
                        row(10, "task_complete")]
                self.assertEqual(report(data), {"turns": [], "excluded": 1})
            for i in (1, 2):
                entry = json.loads(data[i])
                del entry["payload"]["turn_id"]
                data[i] = json.dumps(entry)
            self.assertEqual(report(data)["turns"][0]["tool_ms"], 8)

    def test_last_ten_and_unpaired_agents(self):
        data = []
        for n in range(12):
            data += [row(0, "task_started"), item(1, 1, "SubAgentActivity", kind="interacted",
                     agent_thread_id="agent"), row(100 + n, "task_complete")]
        turns = report(data)["turns"]
        self.assertEqual(len(turns), 10)
        self.assertEqual(turns[0]["wall_ms"], 102)
        self.assertIsNone(turns[0]["agent_active_ms"])
        self.assertIsNone(turns[0]["first_token_ms"])


if __name__ == "__main__":
    unittest.main()
