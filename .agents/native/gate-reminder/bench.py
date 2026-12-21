"""Compare real process boundaries, never the installed hook configuration."""
import argparse
import json
import math
import os
from pathlib import Path
import platform
from statistics import median
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
HOOK = HERE.parents[1] / "hooks/gate-reminder.py"
RECORD, CHECK = "--record", "--check"
DIAG = {"command": "kubectl get pods # 상태 확인"}
EDIT = {"file_path": "src/한글 파일.py"}


def build():
    result = subprocess.run(
        ["cargo", "build", "--release", "--locked", "--message-format=json-render-diagnostics"],
        cwd=HERE, check=True, stdout=subprocess.PIPE)
    paths = [msg["executable"] for msg in map(json.loads, result.stdout.splitlines())
             if msg.get("executable") and msg["target"]["name"] == "gate-reminder"]
    if len(paths) != 1:
        raise RuntimeError("gate-reminder release executable not found")
    return paths[0]


def invoke(cmd, root, mode, fields, sid="pilot"):
    raw = fields if isinstance(fields, bytes) else json.dumps(
        {"session_id": sid, "tool_input": fields}, ensure_ascii=False).encode()
    env = dict(os.environ, CLAUDE_PROJECT_DIR=str(root))
    start = time.perf_counter_ns()
    p = subprocess.run([*cmd, mode], cwd=root, env=env, input=raw, capture_output=True, timeout=15)
    elapsed = (time.perf_counter_ns() - start) / 1e6
    return elapsed, (p.returncode, p.stdout, p.stderr.decode("utf-8").replace("\r\n", "\n"))


def state(root):
    return root / "_workspace/.gate-reminder"


def verify(commands):
    cases = [
        (CHECK, EDIT, 0),
        (RECORD, b"not json", 0),
        (RECORD, {"command": "echo kubectlX"}, 0),
        (RECORD, DIAG, 0),
        (CHECK, b"{", 0),
        (CHECK, b"{}", 0),
        (CHECK, {"file_path": "/tmp/scratch"}, 0),
        (CHECK, {"notebook_path": r"C:\한 글\_workspace\a.ipynb"}, 0),
        (CHECK, {"file_path": "/private/tmp/a"}, 0),
        (CHECK, {"command": "*** Add File: _workspace/a\r\n*** Delete File: /tmp/b"}, 0),
        (CHECK, {"command": "*** Update File: _workspace/a\n*** Move to: src/b"}, 2),
        (CHECK, EDIT, 0),
        (RECORD, DIAG, 0),
        (CHECK, EDIT, 0),
    ]
    with tempfile.TemporaryDirectory(prefix="gate 한글 ") as tmp:
        roots = [Path(tmp) / name for name in commands]
        for root in roots:
            folder = state(root)
            folder.mkdir(parents=True)
            for name in ("fresh", "old"):
                (folder / name).write_bytes(b"diag")
            old = time.time() - 8 * 86400
            os.utime(folder / "old", (old, old))
        for i, (mode, fields, code) in enumerate(cases, 1):
            results = []
            for cmd, root in zip(commands.values(), roots):
                _, output = invoke(cmd, root, mode, fields)
                snapshot = {p.name: p.read_bytes() for p in state(root).iterdir()}
                results.append((output, snapshot))
            if results[0] != results[1] or results[0][0][0] != code:
                raise RuntimeError(f"parity case {i}: {results!r}")
        if results[0][1] != {"fresh": b"diag", "pilot": b"reminded"}:
            raise RuntimeError("unexpected cleanup or re-arm")
    print(f"parity PASS ({len(cases)} steps)")


def benchmark(commands, runs):
    cases = [("plain", RECORD, {"command": "git status"}, False),
             ("diagnosis", RECORD, DIAG, False), ("unarmed", CHECK, EDIT, False),
             ("block", CHECK, EDIT, True)]
    print("case,engine,n,median_ms,p95_ms")
    for label, mode, fields, armed in cases:
        times = {name: [] for name in commands}
        for i in range(runs + 1):
            # Each pair starts with identical state. Discard the warm-up pair.
            with tempfile.TemporaryDirectory(prefix="gate ") as tmp:
                order = list(commands)
                if i % 2:
                    order.reverse()
                for name in order:
                    root = Path(tmp) / name
                    root.mkdir()
                    marker = state(root) / "pilot"
                    if armed:
                        marker.parent.mkdir(parents=True)
                        marker.write_bytes(b"diag")
                    ms, output = invoke(commands[name], root, mode, fields)
                    expected = b"reminded" if armed else b"diag" if fields == DIAG else None
                    actual = marker.read_bytes() if marker.exists() else None
                    if output[0] != (2 if armed else 0) or actual != expected:
                        raise RuntimeError(f"{name}/{label}: unexpected status or state")
                    if i:
                        times[name].append(ms)
        for name, values in times.items():
            p95 = sorted(values)[math.ceil(.95 * runs) - 1]
            print(f"{label},{name},{runs},{median(values):.2f},{p95:.2f}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=31, help="pairs per case, 0 for parity only")
    args = parser.parse_args()
    if args.runs < 0:
        parser.error("--runs must be nonnegative")
    commands = {"python": [sys.executable, "-S", str(HOOK)], "rust": [build()]}
    print(platform.system(), platform.machine(), "Python", platform.python_version())
    verify(commands)
    if args.runs:
        benchmark(commands, args.runs)
