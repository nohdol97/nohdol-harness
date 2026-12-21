"""Codex turn metrics. Retain only timing and pairing metadata in memory."""
from collections import deque
from datetime import datetime
import json


def millis(row):
    stamp = datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
    if not stamp.tzinfo:
        raise ValueError
    return round(stamp.timestamp() * 1000)


def coverage(spans):
    end = total = 0
    for a, b in sorted(spans):
        total += max(0, b - max(a, end))
        end = max(end, b)
    return total


def report(lines):
    turns = deque(maxlen=10)
    current = None
    excluded = 0
    for line in lines:
        row = json.loads(line)
        channel = row["type"]
        if channel not in ("event_msg", "response_item"):
            continue
        data = row["payload"]
        kind = data["type"]
        if channel == "event_msg" and kind == "task_started":
            excluded += int(current is not None)
            current, start = data["turn_id"], millis(row)
            calls, active = {}, {}
            tools, waits, messages, agents = [], [], [], []
            partial = False
            continue
        if current is None:
            continue
        if channel == "response_item":
            if kind not in ("function_call", "custom_tool_call", "function_call_output",
                            "custom_tool_call_output"):
                continue
            if data.get("turn_id", current) != current:
                excluded += 1
                current = None
                continue
            if kind in ("function_call", "custom_tool_call"):
                key = data["call_id"]
                if key in calls:
                    raise ValueError
                calls[key] = (millis(row), data["name"] == "wait_agent")
            elif kind in ("function_call_output", "custom_tool_call_output"):
                pair = calls.pop(data["call_id"], None)
                if pair is None:
                    excluded += 1
                    current = None
                    continue
                (waits if pair[1] else tools).append((pair[0], millis(row)))
            continue
        if kind not in ("item_completed", "task_complete", "turn_aborted"):
            continue
        if kind == "turn_aborted" or data.get("turn_id") != current:
            excluded += 1
            current = None
            continue
        if kind == "item_completed":
            item = data["item"]
            if item["type"] == "AgentMessage":
                messages.append((data["started_at_ms"], data["completed_at_ms"]))
            elif item["type"] == "SubAgentActivity":
                key = item.get("agent_thread_id")
                when = data["completed_at_ms"]
                if not key:
                    partial = True
                elif item["kind"] in ("started", "interacted"):
                    active.setdefault(key, when)
                elif item["kind"] == "completed" and key in active:
                    agents.append((active.pop(key), when))
                else:
                    partial = True
            continue
        end = millis(row)
        current = None
        foreground = tools + waits + messages
        if calls or end < start or any(not start <= a <= b <= end for a, b in foreground + agents):
            excluded += 1
            continue
        first = data.get("time_to_first_token_ms")
        turns.append(dict(wall_ms=end - start, tool_calls=len(tools), tool_ms=coverage(tools),
                          message_ms=coverage(messages), agent_wait_ms=coverage(waits),
                          first_token_ms=first if type(first) is int and first >= 0 else None,
                          agent_active_ms=None if partial or active else coverage(agents),
                          unattributed_ms=end - start - coverage(foreground)))
    return dict(turns=list(turns), excluded=excluded)
