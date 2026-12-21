"""Local orchestration timings. One writer per unique task, never a gate."""
from collections import defaultdict
from datetime import datetime
import json
import os
from pathlib import Path
import re
from statistics import median
import sys
import time

ROOT = Path(__file__).resolve().parents[4] / "_workspace"
ERRORS = (OSError, ValueError, TypeError, OverflowError, RecursionError)


def session_path(sessions, thread):
    if not re.fullmatch(r"[0-9a-fA-F-]{36}", thread):
        raise ValueError
    path, = sessions.rglob("rollout-*" + thread + ".jsonl")
    if path.is_symlink():
        raise ValueError
    return path


def received(sessions, thread):
    """Read event metadata from the current Codex thread only."""
    try:
        path = session_path(sessions, thread)
        active = None
        with path.open("rb") as stream:
            for line in stream:
                if b'"event_msg"' not in line or not any(marker in line for marker in
                        (b'"task_started"', b'"task_complete"', b'"turn_aborted"')):
                    continue
                row = json.loads(line)
                if row["type"] != "event_msg":
                    continue
                kind = row["payload"]["type"]
                if kind == "task_started":
                    stamp = datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
                    active = int(stamp.timestamp() * 1000) if stamp.tzinfo else None
                elif kind in ("task_complete", "turn_aborted"):
                    active = None
        return active
    except ERRORS + (KeyError, AttributeError):
        return None


def measure(rows):
    times, result = {}, {"reviews": []}
    previous = -1
    for i, row in enumerate(rows):
        if not isinstance(row, (tuple, list)) or len(row) != 2:
            raise ValueError
        event, stamp = row
        if type(stamp) is not int or not 0 <= stamp < 10**15 or stamp < previous or "done" in times:
            raise ValueError
        previous = stamp
        if event == "received" and not i:
            times[event] = stamp
            continue
        if event == "start" and "start" not in times:
            times[event] = stamp
            continue
        if "start" not in times:
            raise ValueError
        if event == "implement" and not ({"implement", "green", "review", "changes", "pass"} & times.keys()):
            if "received" in times:
                result["to_implementation"] = (stamp - times["received"]) / 1000
        elif event == "green":
            if "implement" in times and "green" not in times:
                result["implementation_to_green"] = (stamp - times["implement"]) / 1000
        elif event == "review" and "review" not in times:
            times.pop("pass", None)
        elif event in ("changes", "pass") and "review" in times:
            result["reviews"].append((stamp - times.pop("review")) / 1000)
            if event == "changes":
                times.setdefault("rework", stamp)
        elif event == "done" and "review" not in times:
            result["observed"] = (stamp - times["start"]) / 1000
            if "received" in times:
                result["total"] = (stamp - times["received"]) / 1000
            if "commit" in times:
                result["commit_to_done"] = (stamp - times["commit"]) / 1000
            if "rework" in times and "pass" in times:
                result["rework_to_pass"] = (times["pass"] - times["rework"]) / 1000
        elif event != "commit":
            raise ValueError
        times[event] = stamp
    return result


def read(path):
    with path.open(encoding="utf-8") as stream:
        return [json.loads(line) for line in stream]


def record(root, task, event, now, request=None):
    if not re.fullmatch(r"[\w-][\w.-]*", task) or event == "received":
        raise ValueError
    directory = root / task
    path = directory / "timing.jsonl"
    if directory.resolve() != root.resolve() / task or path.is_symlink():
        raise ValueError
    rows = [] if event == "start" else read(path)
    new = [(event, now)]
    if event == "start" and request is not None and request <= now:
        new.insert(0, ("received", request))
    result = measure(rows + new)
    with path.open("x" if event == "start" else "a", encoding="utf-8") as out:
        out.write("".join(json.dumps(row) + "\n" for row in new))
    return result


def summary(root, prefix=None):
    samples = defaultdict(list)
    excluded = 0
    for path in root.glob("*/timing.jsonl"):
        if prefix is not None and not path.parent.name.startswith(prefix):
            continue
        try:
            if path.is_symlink() or path.parent.resolve() != root.resolve() / path.parent.name:
                raise ValueError
            result = measure(read(path))
            if "observed" not in result:
                raise ValueError
        except ERRORS:
            excluded += 1
            continue
        for k, v in result.items():
            if k == "reviews" and prefix is not None:
                if v:
                    samples[k].append(median(v))
            else:
                samples[k].extend(v if k == "reviews" else [v])
    return dict(excluded=excluded, **{k: dict(n=len(v), median=median(v))
                                      for k, v in samples.items() if v})


def compare(root, baseline, recent):
    if baseline.startswith(recent) or recent.startswith(baseline):
        raise ValueError
    before, after = summary(root, baseline), summary(root, recent)
    flags, insufficient = [], []
    for key in sorted((before.keys() | after.keys() | {"observed"}) - {"excluded"}):
        if min(group.get(key, {}).get("n", 0) for group in (before, after)) < 5:
            insufficient.append(key)
            continue
        # Two median steps yield quarter milliseconds. Compare exact integer ratios.
        old, new = (round(group[key]["median"] * 4000) for group in (before, after))
        if new - old >= 4000 and 5 * new >= 6 * old:
            flags.append(key)
    return dict(baseline=before, recent=after, regressions=flags, insufficient=insufficient)


def main(args):
    if args == ["runtime"]:
        from runtime_metrics import report
        home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
        path = session_path(home / "sessions", os.environ.get("CODEX_THREAD_ID", ""))
        with path.open("rb") as stream:
            print(json.dumps(report(stream)))
        return
    if len(args) == 3 and args[0] == "compare":
        print(json.dumps(compare(ROOT, *args[1:])))
        return
    if args == ["summary"]:
        print(json.dumps(summary(ROOT)))
        return
    task, event = args
    now = time.time_ns() // 1000000
    request = None
    if event == "start":
        home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
        request = received(home / "sessions", os.environ.get("CODEX_THREAD_ID", ""))
    result = record(ROOT, task, event, now, request)
    if event == "done":
        print(json.dumps(result))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except ERRORS + (KeyError, AttributeError):
        print("timing unavailable", file=sys.stderr)
        sys.exit(1)
