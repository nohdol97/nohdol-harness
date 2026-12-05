#!/usr/bin/env python3
"""Behavior of the session handoff helper (context measurement, successor guards, dashboard pause
signal and epic label — spec 2026-11-29-relay-dashboard R10·R13, C6–C9, C12).

Every case runs a copy of the helper inside a temporary harness root whose path carries non-ASCII
characters, with cwd set to a different directory, so the pause marker is read from
<temp root>/_workspace/relay/ only.
"""
import importlib.util
import io
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest
import unittest.mock
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SCRIPT = HERE / "session-handoff.py"
# Paseo agent ids are lowercase hyphenated UUIDs (R10); fixtures use the same form.
ME = "3f6c1a2e-9b4d-4e7a-8c15-2d0b7e9f4a61"
NEW = "c2d4e6f8-1a3b-4c5d-8e7f-90a1b2c3d4e5"
OLD = "7e8f9a0b-1c2d-4e3f-a4b5-c6d7e8f9a0b1"
EPIC_FIXTURE = ROOT / ".agents/integrations/relay-dashboard/tests/fixtures/epic-label-encoding.json"
REPO_FORMS = ROOT / ".agents/integrations/relay-dashboard/tests/fixtures/repo-forms.json"

# Fake Paseo CLI. Like the real parser it rejects unknown options and options
# missing their value, so a call the real CLI would refuse fails here too.
FAKE = r'''#!/usr/bin/env python3
import json, os, sys
state = os.environ["FAKE_STATE"]
argv = sys.argv[1:]
with open(os.path.join(state, "calls.jsonl"), "a") as f:
    f.write(json.dumps(argv) + "\n")
def load(name, default):
    p = os.path.join(state, name)
    return json.load(open(p)) if os.path.exists(p) else default
def parse(args, valued, flags, positional):
    opts, pos, i = {}, [], 0
    while i < len(args):
        a = args[i]
        if a in valued:
            if i + 1 >= len(args) or args[i + 1].startswith("-"):
                sys.exit(f"error: option {a} argument missing")
            opts[a] = args[i + 1]; i += 2
        elif a in flags:
            opts[a] = True; i += 1
        elif a.startswith("-"):
            sys.exit(f"error: unknown option {a}")
        else:
            pos.append(a); i += 1
    if len(pos) != positional:
        sys.exit(f"error: expected {positional} positional argument(s), got {len(pos)}")
    return opts, pos
cmd, rest = argv[0], argv[1:]
if os.environ.get("FAKE_FAIL") == cmd:
    sys.exit("boom")
if os.environ.get("FAKE_BAD_UTF8") == cmd:
    sys.stdout.buffer.write(b'{"Provider": "\xff", "Model": "m-1", "Mode": "auto"}\n')
    sys.exit(0)
if os.environ.get("FAKE_CP949_ERR") == cmd:
    # cmd.exe reports an over-long command line in the console code page, not UTF-8.
    sys.stderr.buffer.write("명령줄이 너무 깁니다.\r\n".encode("cp949"))
    sys.exit(1)
if cmd == "ls":
    opts, _ = parse(rest, {"--label"}, {"-a", "-g", "--json"}, 0)
    if os.environ.get("FAKE_BAD_LS"):
        print(json.dumps(["not-an-agent"]))
    elif "--label" in opts:
        print(json.dumps(load("successors.json", [])))
    elif os.environ.get("FAKE_FAIL") == "ls-all":
        sys.exit("boom")
    elif os.environ.get("FAKE_LS_GARBAGE"):
        print("not json")
    else:
        print(json.dumps(load("ls.json", [])))
elif cmd == "inspect":
    parse(rest, set(), {"--json"}, 1)
    provider = os.environ.get("FAKE_PROVIDER", "claude")
    info = {"Provider": provider, "Model": "m-1", "Thinking": "medium",
            "Mode": "auto" if provider == "claude" else "default",
            "Status": os.environ.get("FAKE_STATUS", "idle"), "Archived": os.environ.get("FAKE_ARCHIVED") == "1"}
    if os.environ.get("FAKE_UTF8"):
        # Real Paseo writes UTF-8 regardless of locale; "가" carries byte 0x80.
        info["Title"] = "가"
        sys.stdout.buffer.write(json.dumps(info, ensure_ascii=False).encode("utf-8") + b"\n")
    else:
        print(json.dumps(info))
elif cmd == "provider" and rest[:1] == ["ls"]:
    parse(rest[1:], set(), {"--json"}, 0)
    # Shape observed from real `paseo provider ls --json`: modes is a display string, "" when none.
    print(json.dumps([{"provider": "claude", "modes": "Plan Mode, Always Ask"},
                      {"provider": "pi", "modes": ""}]))
elif cmd == "run":
    parse(rest, {"--provider", "--mode", "--cwd", "--label", "--thinking", "--title", "--workspace"},
          {"--no-wait", "--json"}, 1)
    if os.environ.get("FAKE_RUN_GARBAGE"):
        if os.environ["FAKE_RUN_GARBAGE"] == "created":
            json.dump([{"id": "__NEW__"}], open(os.path.join(state, "successors.json"), "w"))
        print("not json")
    else:
        if os.environ.get("FAKE_RUN_RECORDS"):
            json.dump([{"id": "__NEW__"}], open(os.path.join(state, "successors.json"), "w"))
        print(json.dumps({"agentId": "__NEW__", "status": "running"}))
elif cmd == "workspace" and rest[:1] == ["ls"]:
    # Shape of Paseo 0.18.1 `workspace ls --json` rows.
    parse(rest[1:], set(), {"--json"}, 0)
    if os.environ.get("FAKE_FAIL") == "workspace-ls":
        sys.exit("boom")
    print(json.dumps(load("workspaces.json", [])))
elif cmd == "workspace" and rest[:1] == ["create"]:
    opts, _ = parse(rest[1:], {"--isolation", "--path", "--title"}, {"--no-background", "--json"}, 0)
    if os.environ.get("FAKE_FAIL") == "workspace-create":
        sys.exit("boom")
    # FAKE_CREATE replaces the reply (CLI source `toWorkspaceRow` is the default's shape).
    print(os.environ.get("FAKE_CREATE") or json.dumps({
        "workspaceId": "__WKS__", "project": "p", "name": opts["--title"], "isolation": "local",
        "cwd": opts["--path"], "background": False}))
elif cmd == "agent" and rest[:1] == ["detach"]:
    parse(rest[1:], set(), set(), 1)
    if os.environ.get("FAKE_FAIL") == "detach":
        sys.exit("boom")
elif cmd == "wait":
    parse(rest, {"--timeout"}, {"--json"}, 1)
    # Idle only when a test asks: an ordinary spawn test's detached retire stops after this one call.
    if os.environ.get("FAKE_WAIT") != "idle":
        sys.exit("timed out")
elif cmd == "archive":
    parse(rest, set(), {"--json"}, 1)
else:
    sys.exit(f"error: unknown command {cmd}")
'''.replace("__NEW__", NEW).replace("__WKS__", "wks_00000000000000aa")

# Fake gh: `issue view <n> -R <repo> --json title` answers FAKE_GH_TITLE, and fails without it.
FAKE_GH = r'''#!/usr/bin/env python3
import json, os, sys
with open(os.path.join(os.environ["FAKE_STATE"], "gh-calls.jsonl"), "a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\n")
if "FAKE_GH_TITLE" not in os.environ:
    sys.exit("gh: boom")
sys.stdout.buffer.write(json.dumps({"title": os.environ["FAKE_GH_TITLE"]}, ensure_ascii=False).encode("utf-8"))
'''


def kill_tree(pid):
    subprocess.run(["taskkill", "/T", "/F", "/PID", str(pid)], capture_output=True)


def run_tree(cmd, timeout, windows=os.name == "nt", **kw):
    """subprocess.run with capture, except that a Windows timeout ends the whole process tree.

    On Windows run() kills only the direct child and then waits on pipes that a grandchild (the
    .cmd shim's python) still holds, so a slow machine hung the suite instead of failing it
    (spec 2026-11-30-windows-site-fixes R1: antivirus added ~4.4 s per fake-CLI call).
    """
    if not windows:
        return subprocess.run(cmd, timeout=timeout, capture_output=True, **kw)
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **kw) as p:
        try:
            out, err = p.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            kill_tree(p.pid)
            p.kill()
            p.communicate()
            raise
    return subprocess.CompletedProcess(cmd, p.returncode, out, err)


class RunTree(unittest.TestCase):  # C1
    def test_windows_timeout_kills_the_tree_and_still_raises(self):
        killed = []
        with unittest.mock.patch(f"{__name__}.kill_tree", killed.append):
            with self.assertRaises(subprocess.TimeoutExpired):
                run_tree([sys.executable, "-c", "import time; time.sleep(30)"], 0.5, windows=True)
        self.assertEqual(len(killed), 1)
        r = run_tree([sys.executable, "-c", "print('가')"], 30, windows=True, text=True, encoding="utf-8")
        self.assertEqual((r.returncode, r.stdout), (0, "가\n"))


class Handoff(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        # Windows CreateProcess cannot run a shebang script, so it gets a .cmd shim.
        fake = os.path.join(self.dir, "paseo.py" if os.name == "nt" else "paseo")
        Path(fake).write_text(FAKE, encoding="utf-8")
        os.chmod(fake, os.stat(fake).st_mode | stat.S_IXUSR)
        self.cli = fake
        if os.name == "nt":
            self.cli = os.path.join(self.dir, "paseo.cmd")
            # cmd.exe reads batch files in the locale code page, not UTF-8 (non-ASCII python path).
            Path(self.cli).write_text(f'@"{sys.executable}" "%~dp0paseo.py" %*\r\n')
        # A fake gh first on PATH, so no test ever reaches the real one.
        self.bin = os.path.join(self.dir, "bin")
        os.mkdir(self.bin)
        gh = os.path.join(self.bin, "gh.py" if os.name == "nt" else "gh")
        Path(gh).write_text(FAKE_GH, encoding="utf-8")
        os.chmod(gh, os.stat(gh).st_mode | stat.S_IXUSR)
        if os.name == "nt":
            Path(self.bin, "gh.cmd").write_text(f'@"{sys.executable}" "%~dp0gh.py" %*\r\n')
        self.path = self.bin + os.pathsep + os.environ.get("PATH", "")
        self.prompt = os.path.join(self.dir, "prompt.txt")
        Path(self.prompt).write_text("이어서 진행해\n", encoding="utf-8")
        self.root = Path(self.dir) / "하네스"
        (self.root / ".agents/hooks").mkdir(parents=True)
        shutil.copy(SCRIPT, self.root / ".agents/hooks/session-handoff.py")
        self.script = str(self.root / ".agents/hooks/session-handoff.py")
        self.pause = self.root / "_workspace/relay/pause"
        self.cwd = Path(self.dir) / "elsewhere"
        self.cwd.mkdir()

    def tearDown(self):
        for d in (self.pause, self.pause.parent):
            if d.exists():
                os.chmod(d, 0o755)
        if (self.pause / f"{ME}.json").exists():
            os.chmod(self.pause / f"{ME}.json", 0o644)
        shutil.rmtree(self.dir, ignore_errors=True)

    def run_script(self, args, **env):
        e = {k: v for k, v in os.environ.items()
             if not k.startswith(("PASEO_", "FAKE_"))
             and k not in ("CLAUDE_CODE_SESSION_ID", "CLAUDE_CONFIG_DIR", "PI_SESSION_FILE")}
        e.update({"FAKE_STATE": self.dir, "PASEO_CLI": self.cli, "PASEO_AGENT_ID": ME,
                  "PASEO_AGENT_CWD": "/work", "PATH": self.path, **env})
        e = {k: v for k, v in e.items() if v is not None}
        return run_tree([sys.executable, self.script, *args], 120, env=e, cwd=self.cwd,
                        text=True, encoding="utf-8")

    def calls(self, cmd=None):
        p = Path(self.dir) / "calls.jsonl"
        rows = [json.loads(l) for l in p.read_text().splitlines()] if p.exists() else []
        return [r for r in rows if cmd is None or r[0] == cmd]

    def spawn(self, *extra, **env):
        return self.run_script(["spawn", "--prompt-file", self.prompt, *extra], **env)

    def test_spawn_inherits_settings_labels_and_detaches(self):
        r = self.spawn("--title", "PKI 이어서")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)
        run = self.calls("run")[0]
        self.assertEqual(run[-1], "이어서 진행해")
        for opt, val in (("--provider", "claude/m-1"), ("--mode", "auto"), ("--thinking", "medium"),
                         ("--cwd", "/work"), ("--label", f"handoff-from={ME}"), ("--title", "PKI 이어서")):
            self.assertEqual(run[run.index(opt) + 1], val)
        self.assertIn("--no-wait", run)
        self.assertEqual(self.calls("agent"), [["agent", "detach", NEW]])
        self.assertEqual(self.calls("ls"), [["ls", "-a", "-g", "--label", f"handoff-from={ME}", "--json"],
                                            ["ls", "-a", "-g", "--json"]])

    def test_spawn_decodes_cli_output_as_utf8_under_non_utf8_locale(self):
        # Windows Korean locale decodes child output as cp949 unless told otherwise.
        r = self.spawn(FAKE_UTF8="1", LC_ALL="ko_KR.CP949", PYTHONUTF8="0", PYTHONCOERCECLOCALE="0",
                       PYTHONIOENCODING=None)
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)

    def test_mode_passed_only_to_providers_that_register_modes(self):
        run = lambda: self.calls("run")[-1]
        r = self.spawn(FAKE_PROVIDER="pi")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)
        self.assertNotIn("--mode", run())
        self.assertEqual(run()[run().index("--provider") + 1], "pi/m-1")
        (Path(self.dir) / "calls.jsonl").unlink()
        r = self.spawn()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(run()[run().index("--mode") + 1], "auto")

    def test_cli_error_text_in_the_console_code_page_is_reported(self):  # C6
        for utf8_mode in ("0", "1"):  # UTF-8 mode makes getpreferredencoding answer utf-8 (review S1)
            with self.subTest(PYTHONUTF8=utf8_mode):
                r = self.spawn(FAKE_CP949_ERR="inspect", LC_ALL="ko_KR.CP949", PYTHONUTF8=utf8_mode,
                               PYTHONCOERCECLOCALE="0", PYTHONIOENCODING=None)
                self.assertEqual(r.returncode, 71, r.stderr)
                self.assertIn("명령줄이 너무 깁니다", r.stderr)
                self.assertNotIn("NoneType", r.stderr)
        self.assertEqual(self.calls("run"), [])

    def test_invalid_utf8_reply_fails_instead_of_passing_replaced(self):  # R5: stdout stays strict
        r = self.spawn(FAKE_BAD_UTF8="inspect")
        self.assertEqual(r.returncode, 71, r.stderr)
        self.assertEqual(self.calls("run"), [])

    def load_handoff(self, windows):
        spec = importlib.util.spec_from_file_location("handoff_under_test", self.script)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        mod.WINDOWS = windows
        return mod

    def spawn_in_process(self, mod, prompt, *extra):
        Path(self.prompt).write_text(prompt, encoding="utf-8")
        env = {"FAKE_STATE": self.dir, "PASEO_CLI": self.cli, "PASEO_AGENT_ID": ME, "PASEO_AGENT_CWD": "/work",
               "PATH": self.path}
        with unittest.mock.patch.dict(os.environ, env), \
                unittest.mock.patch("sys.stdout", new_callable=io.StringIO), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO) as err:
            return mod.spawn(["--prompt-file", self.prompt, *extra]), err.getvalue()

    def test_long_prompt_on_windows_is_handed_over_by_file(self):  # C7
        long = "이어서 진행해 " + "x" * 6100
        handoff = self.root / "_workspace/relay/handoff" / f"{ME}.md"
        code, err = self.spawn_in_process(self.load_handoff(True), long)
        self.assertEqual(code, 0, err)
        self.assertEqual(handoff.read_text(encoding="utf-8"), long)
        sent = self.calls("run")[-1][-1]
        self.assertIn(str(handoff.resolve()), sent)
        self.assertLess(len(sent), 600)
        self.assertEqual(list(handoff.parent.iterdir()), [handoff])  # no temporary file left behind

    def test_short_prompt_or_posix_passes_the_prompt_itself(self):  # C7
        for windows, prompt in ((True, "이어서 진행해"), (False, "이어서 진행해 " + "x" * 6100)):
            with self.subTest(windows=windows):
                code, err = self.spawn_in_process(self.load_handoff(windows), prompt)
                self.assertEqual(code, 0, err)
                self.assertEqual(self.calls("run")[-1][-1], prompt)
                (Path(self.dir) / "calls.jsonl").unlink()
        self.assertFalse((self.root / "_workspace/relay/handoff").exists())

    def test_unwritable_handoff_file_opens_nothing(self):  # C7
        (self.root / "_workspace/relay").mkdir(parents=True)
        (self.root / "_workspace/relay/handoff").write_text("not a directory")
        code, err = self.spawn_in_process(self.load_handoff(True), "x" * 6100)
        self.assertEqual(code, 71, err)
        self.assertIn("no successor opened", err)
        self.assertEqual(self.calls("run"), [])

    def test_provider_list_failure_opens_nothing(self):
        r = self.spawn(FAKE_FAIL="provider")
        self.assertEqual(r.returncode, 71, r.stderr)
        self.assertEqual(self.calls("run"), [])

    def test_refuses_outside_paseo(self):
        for missing in ("PASEO_CLI", "PASEO_AGENT_ID"):
            with self.subTest(missing=missing):
                self.assertEqual(self.spawn(**{missing: None}).returncode, 69)
        self.assertEqual(self.calls("run"), [])

    def test_refuses_second_successor(self):
        (Path(self.dir) / "successors.json").write_text(json.dumps([{"id": OLD}]))
        r = self.spawn()
        self.assertEqual(r.returncode, 73)
        self.assertIn(OLD, r.stderr)
        self.assertEqual(self.calls("run"), [])

    def test_running_agents_do_not_limit_the_successor(self):
        (Path(self.dir) / "ls.json").write_text(json.dumps([{"id": f"p{n}", "status": "running"} for n in range(50)]))
        r = self.spawn()
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)

    def test_cli_failure_opens_nothing_and_detach_failure_still_reports_id(self):
        for cmd in ("ls", "inspect"):
            with self.subTest(cmd=cmd):
                self.assertEqual(self.spawn(FAKE_FAIL=cmd).returncode, 71)
        self.assertEqual(self.spawn(FAKE_BAD_LS="1").returncode, 71)
        self.assertEqual(self.calls("run"), [])
        self.assertEqual(self.spawn(FAKE_FAIL="run").returncode, 70)
        r = self.spawn(FAKE_FAIL="detach")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW))
        self.assertIn("not detached", r.stderr)

    def test_unreadable_open_result_reports_what_is_listed(self):
        r = self.spawn(FAKE_RUN_GARBAGE="none")
        self.assertEqual(r.returncode, 70)
        self.assertIn("no successor is listed", r.stderr)
        r = self.spawn(FAKE_RUN_GARBAGE="created")
        self.assertEqual(r.returncode, 70)
        self.assertIn(f"successor {NEW} is listed and detached", r.stderr)
        self.assertEqual(self.calls("agent"), [["agent", "detach", NEW]])
        self.assertNotIn("no successor opened", r.stderr)

    def test_usage_errors(self):
        Path(self.prompt).write_text("  \n")
        self.assertEqual(self.spawn().returncode, 64)
        Path(self.prompt).write_text("--mode bypass")
        self.assertEqual(self.spawn().returncode, 64)
        Path(self.prompt).write_text("ok")
        for args in ([], ["spawn"], ["spawn", "--prompt-file", "/nonexistent-x"], ["spawn", "--prompt-file"],
                     ["spawn", "--prompt-file", self.prompt, "--max-running", "5"],
                     ["spawn", "--prompt-file", self.prompt, "--bogus", "1"], ["context", "x"]):
            with self.subTest(args=args):
                self.assertEqual(self.run_script(args).returncode, 64)
        self.assertEqual(self.calls("run"), [])

    def write_transcript(self, rows):
        d = Path(self.dir) / "claude" / "projects" / "-some-project"
        d.mkdir(parents=True)
        (d / "sess-1.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\nnot json\n")
        return {"CLAUDE_CONFIG_DIR": str(Path(self.dir) / "claude"), "CLAUDE_CODE_SESSION_ID": "sess-1"}

    def test_context_reads_latest_main_thread_usage(self):
        usage = lambda a, b, c: {"message": {"usage": {
            "input_tokens": a, "cache_read_input_tokens": b, "cache_creation_input_tokens": c, "output_tokens": 999}}}
        env = self.write_transcript([usage(1, 1, 1), {"type": "user", "message": {"content": "hi"}},
                                     usage(2, 100000, 500), {**usage(9, 9, 9), "isSidechain": True},
                                     usage(0, 0, 0)])
        r = self.run_script(["context"], **env)
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "100502"))

    def test_context_unknown_without_transcript(self):
        for env in ({}, {"CLAUDE_CODE_SESSION_ID": "absent", "CLAUDE_CONFIG_DIR": self.dir}):
            with self.subTest(env=env):
                r = self.run_script(["context"], **env)
                self.assertEqual((r.returncode, r.stdout.strip()), (3, "unknown"))

    def write_pi_session(self, rows):
        # Pi 1.6.0 session JSONL (docs/session-format.md, message-types.md Usage).
        p = Path(self.dir) / "pi-session.jsonl"
        p.write_text("\n".join(json.dumps(r) for r in rows) + "\nnot json\n")
        return str(p)

    def test_context_reads_latest_pi_assistant_usage(self):
        def assistant(i, r, w):
            return {"type": "message", "message": {"role": "assistant", "usage": {
                "input": i, "output": 999, "cacheRead": r, "cacheWrite": w, "totalTokens": 1}}}
        path = self.write_pi_session([
            {"type": "session", "version": 3, "id": "s"},
            assistant(1, 1, 1),
            assistant(3, 150000, 700),
            # Tool results may carry usage too (Pi message-types.md); only assistant requests count.
            {"type": "message", "message": {"role": "toolResult", "content": [],
                                            "usage": {"input": 900000, "cacheRead": 0, "cacheWrite": 0}}},
            {"type": "usage", "usage": {"input": 9, "cacheRead": 9, "cacheWrite": 9}},
            assistant(0, 0, 0),
        ])
        r = self.run_script(["context"], PI_SESSION_FILE=path)
        self.assertEqual((r.returncode, r.stdout.strip()), (0, "150703"))

    def test_most_recently_written_session_record_wins(self):
        # A `claude -p` child of Pi inherits PI_SESSION_FILE; the record the running
        # session writes is the newer one, whichever CLI it is.
        env = self.write_transcript([{"message": {"usage": {"input_tokens": 5}}}])
        claude = next((Path(self.dir) / "claude" / "projects").glob("*/sess-1.jsonl"))
        path = self.write_pi_session([{"type": "message", "message": {
            "role": "assistant", "usage": {"input": 7, "cacheRead": 0, "cacheWrite": 0}}}])
        for newer, older, expected in ((path, claude, "7"), (claude, path, "5")):
            with self.subTest(expected=expected):
                os.utime(older, (1_000_000, 1_000_000))
                os.utime(newer, (2_000_000, 2_000_000))
                r = self.run_script(["context"], PI_SESSION_FILE=path, **env)
                self.assertEqual(r.stdout.strip(), expected)

    def test_context_unknown_for_unreadable_or_empty_pi_session(self):
        empty = self.write_pi_session([{"type": "session", "version": 3}])
        for path in (empty, str(Path(self.dir) / "missing.jsonl")):
            with self.subTest(path=path):
                r = self.run_script(["context"], PI_SESSION_FILE=path)
                self.assertEqual((r.returncode, r.stdout.strip()), (3, "unknown"))


AGENT = "0a555065-6562-40eb-bc76-3142c382a460"
SESSION = "97f9171c-956f-4a6b-b1ee-31db62ccb138"


def paseo_record(agent_id, provider="claude", session_id=SESSION):
    # Field shape of a persisted Paseo agent record (abridged; daemon-internal format).
    return {"_source": "measured by `python3 -m json.tool ~/.paseo/agents/<cwd-slug>/<id>.json` on 2026-11-29 "
                       "(Paseo 0.18.1; abridged)",
            "id": agent_id, "provider": provider, "cwd": "/work", "lastStatus": "idle",
            "config": {"modeId": "auto", "model": "m-1", "thinkingOptionId": "medium"},
            "runtimeInfo": {"provider": provider, "sessionId": None, "model": "m-1", "modeId": "auto"},
            "persistence": {"provider": provider, "sessionId": session_id, "nativeHandle": session_id,
                            "metadata": {"provider": provider, "cwd": "/work"}},
            "requiresAttention": False, "internal": False}


class AgentContext(unittest.TestCase):
    """`context --agent <id> --json`: another session's context, read from outside it (R12)."""

    run_script = Handoff.run_script
    tearDown = Handoff.tearDown

    def setUp(self):
        Handoff.setUp(self)
        self.home = Path(self.dir) / "paseo-home"
        self.claude = Path(self.dir) / "claude"
        self.env = {"PASEO_HOME": str(self.home), "CLAUDE_CONFIG_DIR": str(self.claude)}

    def put_record(self, record, agent_id=AGENT, slug="Users-x-work"):
        d = self.home / "agents" / slug
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{agent_id}.json").write_text(record if isinstance(record, str) else json.dumps(record))

    def put_transcript(self, session_id, rows, slug="-work"):
        d = self.claude / "projects" / slug
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{session_id}.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\nnot json\n")

    def ask(self, agent_id=AGENT, **env):
        r = self.run_script(["context", "--agent", agent_id, "--json"], **{**self.env, **env})
        return r.returncode, json.loads(r.stdout)

    @staticmethod
    def usage(a, b, c):
        return {"message": {"usage": {"input_tokens": a, "cache_read_input_tokens": b,
                                      "cache_creation_input_tokens": c, "output_tokens": 999}}}

    def test_c34_record_fixture_names_its_measurement(self):
        # C34: a measured-shape fixture says which command produced it and when.
        self.assertRegex(paseo_record(AGENT)["_source"], r"measured by `[^`]*~/\.paseo/agents/[^`]+` on \d{4}-\d{2}-\d{2}")

    def test_counts_the_agents_transcript_like_claude_total(self):  # C10 (R12)
        self.put_record(paseo_record(AGENT))
        self.put_transcript(SESSION, [self.usage(1, 1, 1), self.usage(2, 100000, 500),
                                      {**self.usage(9, 9, 9), "isSidechain": True}, self.usage(0, 0, 0)])
        # The caller's own session must not be read: the dashboard is not the agent it asks about.
        self.put_transcript("caller-session", [self.usage(7, 7, 7)])
        code, out = self.ask(CLAUDE_CODE_SESSION_ID="caller-session")
        self.assertEqual((code, out), (0, {"agentId": AGENT, "provider": "claude", "tokens": 100502,
                                           "reason": None}))

    def test_each_missing_link_reports_its_reason(self):  # C11 (R12)
        other = "11111111-2222-4333-8444-555555555555"
        cases = {
            "no-record": lambda: None,
            "unsupported-provider": lambda: self.put_record(paseo_record(AGENT, provider="codex")),
            "no-transcript": lambda: self.put_record(paseo_record(AGENT, session_id=other)),
            "no-usage": lambda: (self.put_record(paseo_record(AGENT)),
                                 self.put_transcript(SESSION, [{"type": "user", "message": {"content": "hi"}}])),
        }
        for reason, arrange in cases.items():
            with self.subTest(reason=reason):
                shutil.rmtree(self.home, ignore_errors=True)
                shutil.rmtree(self.claude, ignore_errors=True)
                arrange()
                code, out = self.ask()
                self.assertEqual((code, out["agentId"], out["tokens"], out["reason"]), (3, AGENT, None, reason))
                self.assertEqual(out["provider"], {"no-record": None, "unsupported-provider": "codex"}.get(
                    reason, "claude"))

    def test_unreadable_or_foreign_record_is_no_record(self):
        # Daemon-internal format (spec U6): anything not shaped like a record falls to no-record.
        for record in ("{not json", json.dumps(["x"]), json.dumps({**paseo_record(AGENT), "persistence": None}),
                       json.dumps(paseo_record(AGENT, provider=123)),
                       json.dumps(paseo_record("11111111-2222-4333-8444-555555555555"))):
            with self.subTest(record=record[:40]):
                self.put_record(record)
                self.put_transcript(SESSION, [self.usage(1, 2, 3)])
                code, out = self.ask()
                self.assertEqual((code, out["tokens"], out["reason"]), (3, None, "no-record"))

    def test_ids_are_never_used_as_paths_unchecked(self):
        # `agents/*/../x.json` would resolve to agents/x.json; plant a readable record and
        # transcript there so an unchecked id or session id would yield tokens.
        (self.home / "agents" / "Users-x-work").mkdir(parents=True)  # `*` needs a directory to cross
        (self.home / "agents" / "x.json").write_text(json.dumps(paseo_record("../x")))
        self.put_transcript(SESSION, [self.usage(1, 2, 3)])
        code, out = self.ask("../x")
        self.assertEqual((code, out["tokens"], out["reason"]), (3, None, "no-record"))

        self.put_record(paseo_record(AGENT, session_id="../evil"))
        (self.claude / "projects" / "evil.jsonl").write_text(json.dumps(self.usage(1, 2, 3)) + "\n")
        code, out = self.ask()
        self.assertEqual((code, out["tokens"], out["reason"]), (3, None, "no-transcript"))

    def test_output_is_utf8_under_non_utf8_locale(self):  # C12
        self.put_record(paseo_record(AGENT, provider="가제"))
        e = {**self.env, "LC_ALL": "ko_KR.CP949", "PYTHONUTF8": "0", "PYTHONCOERCECLOCALE": "0",
             "PYTHONIOENCODING": None}
        raw = subprocess.run([sys.executable, self.script, "context", "--agent", AGENT, "--json"],
                             env={k: v for k, v in {**os.environ, **e}.items()
                                  if v is not None and not k.startswith(("PASEO_AGENT", "CLAUDE_CODE"))},
                             capture_output=True, timeout=30)
        self.assertEqual(raw.returncode, 3, raw.stderr)
        out = json.loads(raw.stdout.decode("utf-8"))
        self.assertEqual((out["provider"], out["reason"]), ("가제", "unsupported-provider"))
        self.assertIn("가제".encode("utf-8"), raw.stdout)

    def test_agent_form_usage_errors(self):
        for args in (["context", "--agent"], ["context", "--agent", AGENT],
                     ["context", "--json"], ["context", "--agent", AGENT, "--json", "extra"]):
            with self.subTest(args=args):
                r = self.run_script(args, **self.env)
                self.assertEqual((r.returncode, r.stdout), (64, ""))


def marker(reason="after-task", agent=ME, version=1, **extra):
    return {"version": version, "agentId": agent, "reason": reason,
            "requestedAt": "2026-11-29T10:00:00+09:00", **extra}


class PauseSignal(unittest.TestCase):
    """R10: the dashboard pause marker, read by `paused` and enforced by `spawn` (C6, C7, C12)."""

    setUp, tearDown, run_script, calls, spawn = (Handoff.setUp, Handoff.tearDown, Handoff.run_script,
                                                 Handoff.calls, Handoff.spawn)

    def put(self, content, agent=ME):
        self.pause.mkdir(parents=True, exist_ok=True)
        path = self.pause / f"{agent}.json"
        path.write_text(content if isinstance(content, str) else json.dumps(content), encoding="utf-8")
        return path

    def paused(self, *extra, **env):
        r = self.run_script(["paused", *extra], **env)
        return r.returncode, r.stdout.strip()

    def unreadable_cases(self):
        """Each arranges one way the marker cannot be trusted; all must read as a pause."""
        def file_perm():
            os.chmod(self.put(marker()), 0)

        def dir_perm():
            self.put(marker())
            os.chmod(self.pause, 0)

        def dir_unlistable():  # no marker, but the directory cannot be listed: absence is unproven
            self.pause.mkdir(parents=True)
            os.chmod(self.pause, 0o300)
        perms = {} if os.name == "nt" or os.geteuid() == 0 else {"file-permission": file_perm,
                                                                  "dir-permission": dir_perm,
                                                                  "dir-unlistable": dir_unlistable}
        return {**perms,
                "bad-json": lambda: self.put("{not json"),
                "not-an-object": lambda: self.put(json.dumps([marker()])),
                "unknown-reason": lambda: self.put(marker(reason="later")),
                "unknown-version": lambda: self.put(marker(version=2)),
                "bool-version": lambda: self.put(marker(version=True)),
                "other-agent": lambda: self.put(marker(agent=OLD)),
                "pause-is-a-file": lambda: (self.pause.parent.mkdir(parents=True), self.pause.write_text("x"))}

    def reset(self):
        for d in (self.pause, self.pause.parent):
            if d.is_dir():
                os.chmod(d, 0o755)
        if (self.pause / f"{ME}.json").exists():
            os.chmod(self.pause / f"{ME}.json", 0o644)
        shutil.rmtree(self.root / "_workspace", ignore_errors=True)

    # C7
    def test_paused_reports_each_marker_reason(self):
        for reason in ("after-task", "stop"):
            with self.subTest(reason=reason):
                self.put(marker(reason))
                self.assertEqual(self.paused(), (0, f"pause {reason}"))

    def test_paused_is_none_without_marker_or_directory(self):
        self.assertEqual(self.paused(), (0, "none"))  # no _workspace/relay at all
        self.pause.mkdir(parents=True)
        self.assertEqual(self.paused(), (0, "none"))  # directory, no marker
        self.put(marker(agent=OLD), agent=OLD)        # another agent's marker is not ours
        self.assertEqual(self.paused(), (0, "none"))

    def test_paused_reads_unreadable_markers_as_pause(self):
        cases = self.unreadable_cases()
        self.assertTrue({"bad-json", "unknown-reason", "other-agent"} <= set(cases))
        for name, arrange in cases.items():
            with self.subTest(case=name):
                self.reset()
                arrange()
                self.assertEqual(self.paused(), (0, "pause unreadable"))

    def test_malformed_agent_id_never_reaches_a_path(self):
        # `pause/../x.json` would resolve to relay/x.json; a readable marker there would say `stop`.
        self.pause.mkdir(parents=True)
        (self.pause.parent / "x.json").write_text(json.dumps(marker("stop", agent="../x")))
        for bad in ("../x", ME.upper(), ME + "0", "agent-me"):
            with self.subTest(agent=bad):
                self.assertEqual(self.paused(PASEO_AGENT_ID=bad), (0, "pause unreadable"))

    def test_paused_outside_paseo_is_69(self):
        self.put(marker("stop"))
        for value in (None, ""):
            with self.subTest(value=value):
                code, _ = self.paused(PASEO_AGENT_ID=value)
                self.assertEqual(code, 69)

    def test_paused_uses_the_scripts_root_not_cwd(self):
        decoy = self.cwd / "_workspace/relay/pause"
        decoy.mkdir(parents=True)
        (decoy / f"{ME}.json").write_text(json.dumps(marker("stop")))
        self.assertEqual(self.paused(), (0, "none"))
        self.put(marker("after-task"))
        self.assertEqual(self.paused(), (0, "pause after-task"))

    def test_honor_records_honored_at_and_keeps_the_marker(self):
        path = self.put(marker("stop"))
        self.assertEqual(self.paused("--honor"), (0, "pause stop"))
        rec = json.loads(path.read_text(encoding="utf-8"))
        self.assertRegex(rec.pop("honoredAt"), r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d")
        self.assertEqual(rec, marker("stop"))
        self.assertEqual([p.name for p in self.pause.iterdir()], [f"{ME}.json"])  # no temp file left

    def test_honor_without_marker_writes_nothing(self):
        self.assertEqual(self.paused("--honor"), (0, "none"))
        self.assertFalse((self.root / "_workspace").exists())

    def test_honor_keeps_the_first_honored_at_and_leaves_bad_markers_alone(self):
        path = self.put(marker("after-task", honoredAt="2026-11-29T01:00:00+00:00"))
        before = path.read_bytes()
        self.assertEqual(self.paused("--honor"), (0, "pause after-task"))
        self.assertEqual(path.read_bytes(), before)
        path = self.put(marker(reason="later"))
        before = path.read_bytes()
        self.assertEqual(self.paused("--honor"), (0, "pause unreadable"))
        self.assertEqual(path.read_bytes(), before)

    @unittest.skipIf(os.name == "nt" or os.geteuid() == 0, "POSIX permission semantics")
    def test_honor_write_failure_is_74_not_a_traceback(self):
        path = self.put(marker("stop"))
        before = path.read_bytes()
        self.pause.chmod(0o555)
        try:
            r = self.run_script(["paused", "--honor"])
        finally:
            self.pause.chmod(0o755)
        self.assertEqual((r.returncode, r.stdout.strip()), (74, "pause stop"))
        self.assertNotIn("Traceback", r.stderr)
        self.assertEqual(path.read_bytes(), before)

    def test_paused_usage_errors(self):
        for args in (["paused", "--bogus"], ["paused", "--honor", "x"], ["paused", "x"]):
            with self.subTest(args=args):
                self.assertEqual(self.run_script(args).returncode, 64)

    # C12
    def test_paused_output_is_utf8_under_non_utf8_locale(self):
        self.put("{not json")
        e = {k: v for k, v in os.environ.items() if not k.startswith(("PASEO_", "PYTHONIOENCODING"))}
        e.update({"PASEO_AGENT_ID": ME, "LC_ALL": "C", "LANG": "C", "PYTHONUTF8": "0", "PYTHONCOERCECLOCALE": "0"})
        r = subprocess.run([sys.executable, self.script, "paused"], env=e, cwd=self.cwd, capture_output=True,
                           timeout=30)
        self.assertEqual((r.returncode, r.stdout), (0, b"pause unreadable\n"))
        # The diagnostic names the marker path, which here carries non-ASCII characters.
        self.assertIn("하네스".encode("utf-8"), r.stderr)

    # C6
    def test_spawn_refuses_while_paused_without_calling_paseo(self):
        for reason in ("after-task", "stop"):
            with self.subTest(reason=reason):
                self.put(marker(reason))
                r = self.spawn()
                self.assertEqual(r.returncode, 77, r.stderr)
                self.assertEqual(self.calls(), [])

    def test_spawn_refuses_on_unreadable_marker(self):
        for name, arrange in self.unreadable_cases().items():
            with self.subTest(case=name):
                self.reset()
                arrange()
                r = self.spawn()
                self.assertEqual(r.returncode, 77, r.stderr)
                self.assertEqual(self.calls(), [])

    def test_spawn_refuses_malformed_agent_id(self):
        r = self.spawn(PASEO_AGENT_ID="../x")
        self.assertEqual(r.returncode, 77, r.stderr)
        self.assertEqual(self.calls(), [])

    def test_spawn_exit_order_64_69_77_73(self):
        self.put(marker("stop"))
        (Path(self.dir) / "successors.json").write_text(json.dumps([{"id": OLD}]))
        Path(self.prompt).write_text("  \n")
        self.assertEqual(self.spawn().returncode, 64)
        Path(self.prompt).write_text("ok")
        for missing in ("PASEO_CLI", "PASEO_AGENT_ID"):
            with self.subTest(missing=missing):
                self.assertEqual(self.spawn(**{missing: None}).returncode, 69)
        self.assertEqual(self.spawn().returncode, 77)
        self.assertEqual(self.calls(), [])
        (self.pause / f"{ME}.json").unlink()
        self.assertEqual(self.spawn().returncode, 73)


class EpicLabel(unittest.TestCase):
    """R13: the `relay-epic` label on the successor (C9)."""

    setUp, tearDown, run_script, calls, spawn = (Handoff.setUp, Handoff.tearDown, Handoff.run_script,
                                                 Handoff.calls, Handoff.spawn)

    def labels(self):
        run = self.calls("run")[-1]
        return [run[i + 1] for i, a in enumerate(run) if a == "--label"]

    def test_epic_argument_adds_hex_label(self):
        r = self.spawn("--epic", "o/r#43")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)
        self.assertEqual(self.labels(), [f"handoff-from={ME}", "relay-epic=6f2f72233433"])
        # An explicit epic needs no inherited label, but the epic workspace (HW-R2 ②) reads the agent list.
        self.assertEqual(self.calls("ls"), [["ls", "-a", "-g", "--label", f"handoff-from={ME}", "--json"],
                                            ["ls", "-a", "-g", "--json"]])

    def test_c137_ghe_epic_argument_adds_its_hex_label(self):
        r = self.spawn("--epic", "ghe.example.com/o/r#5")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)
        self.assertEqual(self.labels(), [f"handoff-from={ME}", "relay-epic=6768652e6578616d706c652e636f6d2f6f2f722335"])

    def test_c147_github_com_epic_is_labelled_as_owner_name(self):
        # R78·D111: GitHub.com/o/r#5 is the epic o/r#5, so the label joins the dashboard's chain.
        r = self.spawn("--epic", "GitHub.com/o/r#5")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)
        self.assertEqual(self.labels(), [f"handoff-from={ME}", "relay-epic=" + "o/r#5".encode().hex()])

    def test_c135_epic_matches_the_shared_form_fixture(self):
        spec = importlib.util.spec_from_file_location("session_handoff", SCRIPT)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        forms = json.loads(REPO_FORMS.read_text(encoding="utf-8"))
        for name in forms["accept"]:
            with self.subTest(accept=name):
                self.assertIsNotNone(mod.EPIC.fullmatch(name + "#1"))
        for name in forms["reject"]:
            with self.subTest(reject=name):
                self.assertIsNone(mod.EPIC.fullmatch(name + "#1"))

    def test_label_is_inherited_from_this_sessions_ls_entry(self):
        (Path(self.dir) / "ls.json").write_text(json.dumps([
            {"id": OLD, "labels": {"relay-epic": "aa"}},
            {"id": ME, "labels": {"handoff-from": OLD, "relay-epic": "6f2f72233433"}}]))
        r = self.spawn()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.labels(), [f"handoff-from={ME}", "relay-epic=6f2f72233433"])
        self.assertIn(["ls", "-a", "-g", "--json"], self.calls("ls"))

    def test_no_label_when_this_session_has_none(self):
        (Path(self.dir) / "ls.json").write_text(json.dumps([{"id": ME, "labels": {}},
                                                             {"id": OLD, "labels": {"relay-epic": "aa"}}]))
        r = self.spawn()
        self.assertEqual((r.returncode, r.stderr), (0, ""))
        self.assertEqual(self.labels(), [f"handoff-from={ME}"])

    def test_unreadable_list_spawns_without_label_and_warns(self):
        for env in ({"FAKE_FAIL": "ls-all"}, {"FAKE_LS_GARBAGE": "1"}):
            with self.subTest(env=env):
                r = self.spawn(**env)
                self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)
                self.assertEqual(self.labels(), [f"handoff-from={ME}"])
                self.assertIn("relay-epic", r.stderr)

    def test_inherited_value_outside_hex_is_not_passed(self):
        (Path(self.dir) / "ls.json").write_text(json.dumps([{"id": ME, "labels": {"relay-epic": "--mode=x"}}]))
        r = self.spawn()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.labels(), [f"handoff-from={ME}"])
        self.assertIn("relay-epic", r.stderr)

    def test_bad_epic_shape_is_usage_error(self):
        for epic in ("o/r", "o/r#", "o/r#x", "o/r#0", "o#1", "o/r/x#1", "o r/x#1", "--json", "-o/r#1", "o/r#1 "):
            with self.subTest(epic=epic):
                self.assertEqual(self.spawn("--epic", epic).returncode, 64)
        self.assertEqual(self.spawn("--epic").returncode, 64)
        self.assertEqual(self.calls(), [])

    def test_encoding_matches_the_shared_fixture(self):
        spec = importlib.util.spec_from_file_location("session_handoff", SCRIPT)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        cases = json.loads(EPIC_FIXTURE.read_text(encoding="utf-8"))["cases"]
        self.assertGreaterEqual(len(cases), 3)
        for case in cases:
            with self.subTest(epic=case["epic"]):
                got = mod.epic_label(case["epic"])
                self.assertEqual(got, case["hex"])
                self.assertRegex(got, r"^[0-9a-f]+$")


E = "nohdol97/nohdol-harness#48"
E_HEX = E.encode().hex()
PKI_HEX = "o/pki#48".encode().hex()
CREATED = "wks_00000000000000aa"  # the fake `workspace create` reply's id
WS_MAIN, WS_EPIC, WS_EPIC2, WS_LANE = "wks_7a70000000000001", "wks_00000000000000e1", "wks_00000000000000e2", \
    "wks_000000000000001a"
WS_CWD, WS_PKI, WS_480 = "wks_00000000000000c0", "wks_0000000000000b48", "wks_0000000000000480"


def workspace(wid, name, cwd="/work"):
    return {"workspaceId": wid, "project": "p", "name": name, "isolation": "local", "cwd": cwd, "background": False}


def agent(aid, wid, created, **labels):
    return {"id": aid, "labels": labels, "workspaceId": wid, "created": created, "cwd": "/work", "status": "idle"}


class EpicWorkspace(unittest.TestCase):
    """spec 2026-11-30-handoff-epic-workspace: the successor opens in the epic's workspace (HW-C1–C6)."""

    setUp, tearDown, run_script, calls, spawn = (Handoff.setUp, Handoff.tearDown, Handoff.run_script,
                                                 Handoff.calls, Handoff.spawn)
    load_handoff, spawn_in_process = Handoff.load_handoff, Handoff.spawn_in_process

    def arrange(self, workspaces, agents):
        (Path(self.dir) / "workspaces.json").write_text(json.dumps(workspaces), encoding="utf-8")
        (Path(self.dir) / "ls.json").write_text(json.dumps(agents), encoding="utf-8")

    def gh_calls(self):
        p = Path(self.dir) / "gh-calls.jsonl"
        return [json.loads(l) for l in p.read_text().splitlines()] if p.exists() else []

    def workspace_arg(self):
        run = self.calls("run")[-1]
        return run[run.index("--workspace") + 1] if "--workspace" in run else None

    def creates(self):
        return [c for c in self.calls("workspace") if c[1] == "create"]

    def reset(self):
        for name in ("calls.jsonl", "gh-calls.jsonl"):
            (Path(self.dir) / name).unlink(missing_ok=True)

    def main_with_epic_workspaces(self, me_labels=None):
        """This session in 「main」 next to an E agent, every decoy of HW-C2 present, and WS_EPIC the answer."""
        mine = {"relay-epic": E_HEX} if me_labels is None else me_labels
        self.arrange(
            [workspace(WS_MAIN, "main"),
             workspace(WS_EPIC2, "nohdol-harness #48 이어달리기 관제"),
             workspace(WS_LANE, "nohdol-harness #48 T3 레인"),
             workspace(WS_CWD, "nohdol-harness #48 다른 곳", cwd="/other"),
             workspace(WS_PKI, "PKI #48 다른 저장소"),
             workspace(WS_480, "nohdol-harness #480 다른 에픽"),
             workspace(WS_EPIC, "nohdol-harness #48 이어달리기 관제")],
            # Paseo's own list order (running → idle → rest, newest first): every decoy precedes the answer.
            [agent(ME, WS_MAIN, "2 minutes ago", **mine),
             agent("a-main", WS_MAIN, "5 minutes ago", **{"relay-epic": E_HEX}),
             agent("a-old-lane", WS_EPIC2, "6 minutes ago", **{"relay-epic": E_HEX, "relay-task": "T4"}),
             agent("a-lane", WS_LANE, "7 minutes ago", **{"relay-epic": E_HEX, "relay-task": "T3"}),
             agent("a-cwd", WS_CWD, "8 minutes ago", **{"relay-epic": E_HEX}),
             agent("a-pki", WS_PKI, "9 minutes ago", **{"relay-epic": PKI_HEX}),
             agent("a-480", WS_480, "10 minutes ago", **{"relay-epic": E_HEX}),
             agent("a-new", WS_EPIC, "20 minutes ago", **{"relay-epic": E_HEX}),
             agent("a-old", WS_EPIC2, "84 days ago", **{"relay-epic": E_HEX})])

    # HW-C1
    def test_c1_session_already_in_the_epic_workspace_keeps_it(self):
        lane = {"relay-epic": E_HEX, "relay-task": "T3"}
        cases = {"epic": (WS_EPIC, "nohdol-harness #48 이어달리기 관제", {"relay-epic": E_HEX}),
                 "lane": (WS_LANE, "nohdol-harness #48 T3 레인", lane)}
        for name, (wid, title, labels) in cases.items():
            with self.subTest(case=name):
                self.reset()
                self.arrange([workspace(WS_MAIN, "main"), workspace(wid, title)],
                             [agent(ME, wid, "1 minute ago", **labels)])
                r = self.spawn("--epic", E)
                self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)
                self.assertIsNone(self.workspace_arg())
                self.assertEqual(self.creates(), [])
                self.assertEqual(self.gh_calls(), [])

    def test_c1_name_without_this_epics_label_is_not_kept(self):  # HW-R2 ② on the HW-R3 side
        self.main_with_epic_workspaces()
        agents = json.loads((Path(self.dir) / "ls.json").read_text())
        agents[0] = agent(ME, WS_PKI, "1 minute ago")  # in 「PKI #48 …」, which holds only another repository's epic
        (Path(self.dir) / "ls.json").write_text(json.dumps(agents))
        r = self.spawn("--epic", E)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.workspace_arg(), WS_EPIC)

    # HW-C2
    def test_c2_main_session_opens_in_the_latest_epic_workspace(self):
        self.main_with_epic_workspaces(me_labels={})
        r = self.spawn("--epic", E)
        self.assertEqual((r.returncode, r.stdout.strip(), r.stderr), (0, NEW, ""))
        self.assertEqual(self.workspace_arg(), WS_EPIC)
        self.assertEqual(self.creates(), [])
        self.assertEqual(self.gh_calls(), [])
        self.assertEqual(self.calls("workspace"), [["workspace", "ls", "--json"]])

    def test_c2_two_candidates_follow_the_agent_list_order_only(self):
        workspaces = [workspace(WS_MAIN, "main"), workspace(WS_EPIC2, "nohdol-harness #48 a"),
                      workspace(WS_EPIC, "nohdol-harness #48 b")]
        a = agent("a", WS_EPIC, "84 days ago", **{"relay-epic": E_HEX})
        b = agent("b", WS_EPIC2, "20 minutes ago", **{"relay-epic": E_HEX})
        for order, expected in (([a, b], WS_EPIC), ([b, a], WS_EPIC2)):
            with self.subTest(first=order[0]["id"]):
                self.reset()
                self.arrange(workspaces, [agent(ME, WS_MAIN, "1 minute ago"), *order])
                r = self.spawn("--epic", E)
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertEqual(self.workspace_arg(), expected)

    def test_c2_decoys_alone_are_never_picked(self):
        decoys = {"lane-only": ("nohdol-harness #48 T3 레인", "/work", {"relay-epic": E_HEX, "relay-task": "T3"}),
                  "other-cwd": ("nohdol-harness #48 x", "/other", {"relay-epic": E_HEX}),
                  "other-repo": ("nohdol-harness #48 x", "/work", {"relay-epic": PKI_HEX}),
                  "number-prefix": ("nohdol-harness #480 x", "/work", {"relay-epic": E_HEX}),
                  "no-space-before-number": ("nohdol-harness#48 x", "/work", {"relay-epic": E_HEX})}
        for name, (title, cwd, labels) in decoys.items():
            with self.subTest(decoy=name):
                self.reset()
                self.arrange([workspace(WS_MAIN, "main"), workspace(WS_CWD, title, cwd=cwd)],
                             [agent(ME, WS_MAIN, "1 minute ago"), agent("d", WS_CWD, "3 hours ago", **labels)])
                r = self.spawn("--epic", E)
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertEqual(self.workspace_arg(), CREATED)
                self.assertEqual(len(self.creates()), 1)

    # HW-C3
    def put_project(self, name, url=None, git_dir=True):
        d = self.root / "project" / name
        d.mkdir(parents=True)
        if not git_dir:
            (d / ".git").write_text("gitdir: /elsewhere\n")
            return
        (d / ".git").mkdir()
        if url is not None:
            (d / ".git/config").write_text(f'[core]\n\tbare = false\n[remote "origin"]\n\turl = {url}\n'
                                           '\tfetch = +refs/heads/*:refs/remotes/origin/*\n')

    def test_c3_no_candidate_creates_the_epic_workspace(self):
        self.arrange([workspace(WS_MAIN, "main")], [agent(ME, WS_MAIN, "1 minute ago")])
        r = self.spawn("--epic", E, FAKE_GH_TITLE="이어달리기 관제")
        self.assertEqual((r.returncode, r.stdout.strip(), r.stderr), (0, NEW, ""))
        self.assertEqual(self.creates(), [["workspace", "create", "--isolation", "local", "--path", "/work",
                                           "--title", "nohdol-harness #48 이어달리기 관제", "--no-background",
                                           "--json"]])
        self.assertEqual(self.gh_calls(), [["issue", "view", "48", "-R", "nohdol97/nohdol-harness",
                                            "--json", "title"]])
        self.assertEqual(self.workspace_arg(), CREATED)
        order = [c[:2] for c in self.calls()]
        self.assertLess(order.index(["workspace", "create"]), order.index(["run", "--no-wait"]))

    def test_c3_title_forms(self):
        long = "가" * 100
        cases = [
            # (name, epic, projects, gh title, expected title)
            ("https-origin-case", E, [(".hidden", "https://github.com/nohdol97/nohdol-harness"),
                                      ("a-other", "https://github.com/nohdol97/else.git"),
                                      ("b-worktree", None), ("harness", "https://github.com/Nohdol97/Nohdol-Harness.git"),
                                      ("z-later", "https://github.com/nohdol97/nohdol-harness.git")],
             "제목", "harness #48 제목"),
            ("ssh-origin", E, [("hh", "git@github.com:nohdol97/nohdol-harness.git")], "제목", "hh #48 제목"),
            ("ghe-origin", "ghe.example.com/o/r#5", [("gh-e", "git@ghe.example.com:o/r.git"),
                                                     ("gh-com", "https://github.com/o/r.git")], "t", "gh-e #5 t"),
            ("no-project", E, [("x", "https://gitlab.com/nohdol97/nohdol-harness.git")], "제목",
             "nohdol-harness #48 제목"),
            ("gh-fails", E, [], None, "nohdol-harness #48"),
            ("gh-empty", E, [], "", "nohdol-harness #48"),
            ("control-and-spaces", E, [], "\t이어\x07달리기  　관제\n\x1b", "nohdol-harness #48 이어 달리기 관제"),
            ("long", E, [], long, ("nohdol-harness #48 " + long)[:79] + "…"),
            ("exactly-80", E, [], "가" * 61, "nohdol-harness #48 " + "가" * 61),
            ("81-points", E, [], "가" * 62, "nohdol-harness #48 " + "가" * 60 + "…"),
        ]
        for name, epic, projects, gh_title, expected in cases:
            with self.subTest(case=name):
                self.reset()
                shutil.rmtree(self.root / "project", ignore_errors=True)
                for project, url in projects:
                    if project == "b-worktree":
                        self.put_project(project, git_dir=False)
                    else:
                        self.put_project(project, url)
                self.arrange([workspace(WS_MAIN, "main")], [agent(ME, WS_MAIN, "1 minute ago")])
                r = self.spawn("--epic", epic, **({} if gh_title is None else {"FAKE_GH_TITLE": gh_title}))
                self.assertEqual(r.returncode, 0, r.stderr)
                create = self.creates()[0]
                self.assertEqual(create[create.index("--title") + 1], expected)
                self.assertLessEqual(len(expected), 80)
                self.assertEqual(self.workspace_arg(), CREATED)

    # HW-C4
    def test_c4_workspace_failures_still_open_in_this_workspace(self):
        cases = {"ls-fails": {"FAKE_FAIL": "workspace-ls"},
                 "create-fails": {"FAKE_FAIL": "workspace-create"},
                 "create-not-json": {"FAKE_CREATE": "not json"},
                 "create-bad-id": {"FAKE_CREATE": json.dumps({"workspaceId": "wks_XYZ"})},
                 "create-no-id": {"FAKE_CREATE": json.dumps([{"workspaceId": CREATED}])},
                 "agent-list-fails": {"FAKE_FAIL": "ls-all"}}
        for name, env in cases.items():
            with self.subTest(case=name):
                self.reset()
                self.arrange([workspace(WS_MAIN, "main")], [agent(ME, WS_MAIN, "1 minute ago")])
                r = self.spawn("--epic", E, **env)
                self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)
                self.assertIn("workspace", r.stderr)
                self.assertIsNone(self.workspace_arg())
                self.assertEqual(self.labels(), [f"handoff-from={ME}", f"relay-epic={E_HEX}"])

    def test_c4_option_like_title_is_not_created(self):
        self.arrange([workspace(WS_MAIN, "main")], [agent(ME, WS_MAIN, "1 minute ago")])
        r = self.spawn("--epic", "o/-x#1")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW), r.stderr)
        self.assertIn("workspace", r.stderr)
        self.assertEqual(self.creates(), [])
        self.assertIsNone(self.workspace_arg())

    def test_c4_failed_run_after_create_names_the_workspace(self):
        self.arrange([workspace(WS_MAIN, "main")], [agent(ME, WS_MAIN, "1 minute ago")])
        r = self.spawn("--epic", E, FAKE_FAIL="run")
        self.assertEqual(r.returncode, 70, r.stderr)
        self.assertIn(CREATED, r.stderr)

    labels = EpicLabel.labels

    # HW-C5
    def test_c5_no_epic_never_touches_workspaces(self):
        self.main_with_epic_workspaces(me_labels={})
        r = self.spawn()
        self.assertEqual((r.returncode, r.stderr), (0, ""))
        self.assertEqual(self.calls("workspace"), [])
        self.assertEqual(self.gh_calls(), [])
        self.assertIsNone(self.workspace_arg())

    def test_c5_inherited_label_picks_like_an_explicit_epic(self):
        self.main_with_epic_workspaces()
        r = self.spawn()
        self.assertEqual((r.returncode, r.stderr), (0, ""))
        self.assertEqual(self.workspace_arg(), WS_EPIC)
        self.assertEqual(self.labels(), [f"handoff-from={ME}", f"relay-epic={E_HEX}"])

    def test_c5_label_that_is_not_an_epic_skips_the_workspace_step(self):
        for value in ("zz".encode().hex(), "ff", "abc"):  # not EPIC, not UTF-8, odd length
            with self.subTest(label=value):
                self.reset()
                self.main_with_epic_workspaces(me_labels={"relay-epic": value})
                r = self.spawn()
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertEqual(self.labels(), [f"handoff-from={ME}", f"relay-epic={value}"])
                self.assertEqual(self.calls("workspace"), [])
                self.assertEqual(self.gh_calls(), [])

    # HW-C10
    def test_c10_epic_argument_takes_the_inherited_spelling_of_the_same_issue(self):
        ghe = "ghe.example.com/o/r#5"
        cases = {  # --epic, this session's (the dashboard's) epic
            "host-omitted": ("o/r#5", ghe),
            "owner-name-case": ("O/R#5", ghe),
            "host-case": ("GHE.Example.com/o/r#5", ghe),
            "github-com-case": ("nohdol97/nohdol-harness#48", "Nohdol97/Nohdol-Harness#48"),
            "explicit-github-com": ("GitHub.com/o/r#5", "O/R#5"),
        }
        for name, (given, own) in cases.items():
            with self.subTest(case=name):
                self.reset()
                n = own.rsplit("#", 1)[1]
                self.arrange([workspace(WS_MAIN, "main"), workspace(WS_EPIC, f"proj #{n} 제목")],
                             [agent(ME, WS_EPIC, "1 minute ago", **{"relay-epic": own.encode().hex()})])
                r = self.spawn("--epic", given)
                self.assertEqual((r.returncode, r.stdout.strip(), r.stderr), (0, NEW, ""))
                self.assertEqual(self.labels(), [f"handoff-from={ME}", "relay-epic=" + own.encode().hex()])
                self.assertIsNone(self.workspace_arg())
                self.assertEqual(self.creates(), [])
                self.assertEqual(self.gh_calls(), [])

    def test_c10_another_issue_keeps_the_epic_argument(self):
        cases = {  # --epic, this session's epic: each names a different issue, so --epic switches the chain
            "number": ("o/r#6", "ghe.example.com/o/r#5"),
            "name": ("o/x#5", "ghe.example.com/o/r#5"),
            "owner": ("x/r#5", "ghe.example.com/o/r#5"),
            "host": ("other.example.com/o/r#5", "ghe.example.com/o/r#5"),
            "host-given-own-on-github-com": ("ghe.example.com/o/r#5", "o/r#5"),
            "explicit-github-com-own-on-ghe": ("github.com/o/r#5", "ghe.example.com/o/r#5"),
        }
        for name, (given, own) in cases.items():
            with self.subTest(case=name):
                self.reset()
                self.arrange([workspace(WS_MAIN, "main")],
                             [agent(ME, WS_MAIN, "1 minute ago", **{"relay-epic": own.encode().hex()})])
                r = self.spawn("--epic", given)
                self.assertEqual(r.returncode, 0, r.stderr)
                expected = given.split("/", 1)[1] if given.lower().startswith("github.com/") else given
                self.assertEqual(self.labels(), [f"handoff-from={ME}", "relay-epic=" + expected.encode().hex()])
                self.assertEqual(self.workspace_arg(), CREATED)

    def test_c10_unusable_own_label_keeps_the_epic_argument_quietly(self):
        for value in ("--mode=x", "zz".encode().hex(), "ff", E.encode().hex().upper(), 7, None):
            with self.subTest(label=value):
                self.reset()
                self.arrange([workspace(WS_MAIN, "main")],
                             [agent(ME, WS_MAIN, "1 minute ago", **({} if value is None else {"relay-epic": value}))])
                r = self.spawn("--epic", E)
                self.assertEqual((r.returncode, r.stdout.strip(), r.stderr), (0, NEW, ""))
                self.assertEqual(self.labels(), [f"handoff-from={ME}", f"relay-epic={E_HEX}"])

    # HW-C6
    def test_c6_refused_or_failed_calls_create_no_workspace(self):
        def paused():
            (self.root / "_workspace/relay/pause").mkdir(parents=True)
            (self.root / f"_workspace/relay/pause/{ME}.json").write_text(json.dumps(marker("stop")))

        def has_successor():
            (Path(self.dir) / "successors.json").write_text(json.dumps([{"id": OLD}]))
        cases = [("64", 64, lambda: Path(self.prompt).write_text("  \n"), {}),
                 ("69", 69, lambda: None, {"PASEO_AGENT_ID": None}),
                 ("77", 77, paused, {}),
                 ("73", 73, has_successor, {}),
                 ("71-ls", 71, lambda: None, {"FAKE_FAIL": "ls"}),
                 ("71-inspect", 71, lambda: None, {"FAKE_FAIL": "inspect"}),
                 ("71-provider", 71, lambda: None, {"FAKE_FAIL": "provider"})]
        for name, code, arrange, env in cases:
            with self.subTest(case=name):
                self.reset()
                shutil.rmtree(self.root / "_workspace", ignore_errors=True)
                (Path(self.dir) / "successors.json").unlink(missing_ok=True)
                Path(self.prompt).write_text("이어서 진행해\n", encoding="utf-8")
                self.arrange([workspace(WS_MAIN, "main")], [agent(ME, WS_MAIN, "1 minute ago")])
                arrange()
                self.assertEqual(self.spawn("--epic", E, **env).returncode, code)
                self.assertEqual(self.calls("workspace"), [])
                self.assertEqual(self.gh_calls(), [])

    def test_c6_windows_handoff_failure_names_the_created_workspace(self):  # HW-R7
        self.arrange([workspace(WS_MAIN, "main")], [agent(ME, WS_MAIN, "1 minute ago")])
        (self.root / "_workspace/relay").mkdir(parents=True)
        (self.root / "_workspace/relay/handoff").write_text("not a directory")
        code, err = self.spawn_in_process(self.load_handoff(True), "x" * 6100, "--epic", E)
        self.assertEqual(code, 71, err)
        self.assertIn("no successor opened", err)
        self.assertIn(CREATED, err)
        self.assertEqual(len(self.creates()), 1)
        self.assertEqual(self.calls("run"), [])

    def test_windows_length_check_counts_the_workspace_argument(self):  # HW-R7
        self.main_with_epic_workspaces(me_labels={})
        code, err = self.spawn_in_process(self.load_handoff(False), "x", "--epic", E)
        self.assertEqual(code, 0, err)
        run = self.calls("run")[-1]
        self.assertEqual(run[run.index("--workspace") + 1], WS_EPIC)
        base = len(subprocess.list2cmdline([self.cli, *run[:-1]]))
        prompt = "x" * (6000 - base)  # 6,001 characters with --workspace, under 6,000 without it
        code, err = self.spawn_in_process(self.load_handoff(True), prompt, "--epic", E)
        self.assertEqual(code, 0, err)
        self.assertEqual((self.root / f"_workspace/relay/handoff/{ME}.md").read_text(encoding="utf-8"), prompt)


SKILL = ROOT / ".agents/skills/orchestrate/SKILL.md"
SURVEY = ROOT / ".agents/skills/orchestrate/references/inflight-survey.md"


def section(path, heading):
    m = re.search(rf"^##+ {re.escape(heading)}.*?(?=^## |\Z)", path.read_text(encoding="utf-8"), re.S | re.M)
    assert m, f"{heading} missing in {path.name}"
    return m.group(0)


class RotationContract(unittest.TestCase):
    """C8: orchestrate wording for the pause signal and the epic label."""

    def test_rotation_section_phrases(self):
        body = section(SKILL, "Completed-task context rotation")
        for phrase in ("At every completed task boundary, run `python3 .agents/hooks/session-handoff.py paused`",  # ①
                       "Only exit 0 with `none`, or exit 69, continues",                                          # ②
                       "ends the chain exactly like a user stop",                                                 # ②
                       "write the progress log first, then run `session-handoff.py paused --honor`",              # ③
                       "the same order when you receive the dashboard's immediate-stop phrase",                   # ③
                       "77 (the dashboard paused this session",                                                   # ④
                       "standing instruction points at an epic, pass `--epic [<host>/]<owner>/<repo>#<n>`",       # ⑤
                       "a GitHub Enterprise repository keeps its host"):                                         # ⑤ HW-U6
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, body)

    def test_wait_and_watch_checks_the_pause_signal(self):
        body = section(SURVEY, "Wait and watch")
        for phrase in ("On every check — the arm and every wake — run `session-handoff.py paused`",
                       "judge it by the rule in orchestrate 「Completed-task context rotation」"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, body)



class Retire(unittest.TestCase):
    """Spec 2026-12-06-handoff-archive-predecessor: the handed-off tab is archived once it is idle."""

    setUp, tearDown, run_script, calls, spawn = (Handoff.setUp, Handoff.tearDown, Handoff.run_script,
                                                 Handoff.calls, Handoff.spawn)

    def successor_listed(self):
        Path(self.dir, "successors.json").write_text(json.dumps([{"id": NEW}]))

    def retire(self, *args, **env):
        return self.run_script(["retire", *(args or ("--agent", ME))], **env)

    def settled(self, seconds=15):
        """The detached retire's log once it holds its last line, else whatever is there."""
        log = self.root / "_workspace/relay/retire" / f"{ME}.log"
        for _ in range(int(seconds * 10)):
            if log.exists() and re.search(r"(archived|skipped|failed)", log.read_text(encoding="utf-8")):
                return log.read_text(encoding="utf-8")
            time.sleep(0.1)
        return log.read_text(encoding="utf-8") if log.exists() else None

    def test_ha_c1_retire_waits_then_rechecks_then_archives_without_force(self):
        self.successor_listed()
        r = self.retire(FAKE_WAIT="idle")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual([c[0] for c in self.calls()], ["wait", "ls", "inspect", "archive"])
        self.assertEqual(self.calls("wait"), [["wait", ME, "--timeout", "3600"]])
        self.assertEqual(self.calls("ls"), [["ls", "-a", "-g", "--label", f"handoff-from={ME}", "--json"]])
        self.assertEqual(self.calls("archive"), [["archive", ME]], "never --force")
        self.assertIn("archived", r.stdout)

    def test_ha_c2_retire_skips_without_successor_or_when_not_idle_or_already_archived(self):
        for name, env, listed in (("no successor", {}, False), ("running", {"FAKE_STATUS": "running"}, True),
                                  ("archived", {"FAKE_ARCHIVED": "1"}, True)):
            with self.subTest(name):
                for f in ("calls.jsonl", "successors.json"):
                    Path(self.dir, f).unlink(missing_ok=True)
                if listed:
                    self.successor_listed()
                r = self.retire(FAKE_WAIT="idle", **env)
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertEqual(self.calls("archive"), [])
                self.assertIn("skipped", r.stdout)

    def test_ha_c2_unreadable_list_or_inspect_is_71_and_no_archive(self):
        self.successor_listed()
        for cmd in ("ls", "inspect"):
            with self.subTest(cmd):
                Path(self.dir, "calls.jsonl").unlink(missing_ok=True)
                r = self.retire(FAKE_WAIT="idle", FAKE_FAIL=cmd)
                self.assertEqual(r.returncode, 71, r.stderr)
                self.assertEqual(self.calls("archive"), [])

    def test_ha_c3_wait_failure_never_archives(self):
        self.successor_listed()
        r = self.retire()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual([c[0] for c in self.calls()], ["wait"])
        self.assertIn("skipped", r.stdout)

    def test_ha_c4_usage_and_environment(self):
        for args in (("--agent", "not-a-uuid"), ("--agent",), ("--agent", ME, "x"), ("--who", ME)):
            with self.subTest(args):
                self.assertEqual(self.retire(*args).returncode, 64)
        self.assertEqual(self.retire(PASEO_CLI=None).returncode, 69)
        self.assertEqual(self.calls(), [])

    def test_ha_c1_spawn_starts_the_detached_retire_and_it_archives(self):
        r = self.spawn(FAKE_WAIT="idle", FAKE_RUN_RECORDS="1")
        self.assertEqual((r.returncode, r.stdout.strip(), r.stderr), (0, NEW, ""))
        log = self.settled()
        self.assertIsNotNone(log, "the retire log exists")
        self.assertIn("archived", log)
        self.assertEqual(self.calls("archive"), [["archive", ME]])

    def test_ha_c1_no_retire_after_failed_detach_or_open(self):
        for name, env, code in (("detach failed", {"FAKE_FAIL": "detach"}, 0), ("open unreadable", {"FAKE_RUN_GARBAGE": "created"}, 70),
                                ("already opened", {}, 73)):
            with self.subTest(name):
                for f in ("calls.jsonl", "successors.json"):
                    Path(self.dir, f).unlink(missing_ok=True)
                if code == 73:
                    self.successor_listed()
                self.assertEqual(self.spawn(FAKE_WAIT="idle", FAKE_RUN_RECORDS="1", **env).returncode, code)
                time.sleep(2)
                self.assertEqual(self.calls("wait"), [], "no retire was started")
                self.assertEqual(self.calls("archive"), [])


    def test_ha_r2_spawn_result_stands_when_the_retire_cannot_start(self):
        (self.root / "_workspace/relay").mkdir(parents=True)
        (self.root / "_workspace/relay/retire").write_text("not a directory")
        r = self.spawn(FAKE_WAIT="idle", FAKE_RUN_RECORDS="1")
        self.assertEqual((r.returncode, r.stdout.strip()), (0, NEW))
        self.assertIn("this tab will not close by itself", r.stderr)
        time.sleep(1)
        self.assertEqual(self.calls("wait"), [])



class Close(unittest.TestCase):
    """Spec 2026-12-06-handoff-archive-predecessor HA-R7·R8: a session that ends its chain closes its own tab."""

    setUp, tearDown, run_script, calls = Handoff.setUp, Handoff.tearDown, Handoff.run_script, Handoff.calls
    settled = Retire.settled

    def relay_agent(self, labels=None):
        Path(self.dir, "ls.json").write_text(json.dumps(
            [{"id": ME, "labels": {"relay-epic": "6f2f72233433"} if labels is None else labels}]))

    def pending(self, record=True):
        d = self.root / "_workspace/relay/pending" / ME
        d.mkdir(parents=True, exist_ok=True)
        if record:
            (d / "0123456789ab.json").write_text("{}")

    def unreadable_pending(self):
        self.pending()
        d = self.root / "_workspace/relay/pending" / ME
        os.chmod(d, 0)
        self.addCleanup(lambda: d.exists() and os.chmod(d, 0o755))

    def close(self, **env):
        return self.run_script(["close"], **env)

    def test_ha_c7_close_starts_an_ended_retire_that_archives_without_a_successor(self):
        self.relay_agent()
        self.pending(record=False)  # an empty directory is no record
        r = self.close(FAKE_WAIT="idle")
        self.assertEqual(r.returncode, 0, r.stderr)
        log = self.settled()
        self.assertIsNotNone(log)
        self.assertIn("archived", log)
        self.assertEqual([c[0] for c in self.calls()], ["ls", "wait", "inspect", "archive"])
        self.assertEqual(self.calls("ls"), [["ls", "-a", "-g", "--json"]], "no successor lookup")
        self.assertEqual(self.calls("archive"), [["archive", ME]])

    def test_ha_c7_close_refusals_start_nothing(self):
        cases = (("no relay label", 65, {}, lambda: self.relay_agent({})),
                 ("not listed", 65, {}, lambda: Path(self.dir, "ls.json").write_text("[]")),
                 ("pending record", 75, {}, lambda: (self.relay_agent(), self.pending())),
                 ("list unreadable", 71, {"FAKE_FAIL": "ls"}, self.relay_agent),
                 ("pending directory unreadable", 75, {}, lambda: (self.relay_agent(), self.unreadable_pending())),
                 ("not a Paseo agent", 69, {"PASEO_CLI": None}, self.relay_agent),
                 ("agent id not a UUID", 64, {"PASEO_AGENT_ID": "x"}, self.relay_agent))
        for name, code, env, arrange in cases:
            with self.subTest(name):
                stuck = self.root / "_workspace/relay/pending" / ME
                if stuck.exists():
                    os.chmod(stuck, 0o755)
                shutil.rmtree(self.root / "_workspace", ignore_errors=True)
                for f in ("calls.jsonl", "ls.json"):
                    Path(self.dir, f).unlink(missing_ok=True)
                arrange()
                r = self.close(FAKE_WAIT="idle", **env)
                self.assertEqual(r.returncode, code, r.stderr)
                time.sleep(1)
                self.assertEqual(self.calls("wait"), [])
                self.assertEqual(self.calls("archive"), [])

    def test_ha_c8_ended_retire_rechecks_records_and_status_after_waiting(self):
        for name, env, record in (("record appeared", {}, True), ("running", {"FAKE_STATUS": "running"}, False)):
            with self.subTest(name):
                shutil.rmtree(self.root / "_workspace", ignore_errors=True)
                Path(self.dir, "calls.jsonl").unlink(missing_ok=True)
                if record:
                    self.pending()
                r = self.run_script(["retire", "--agent", ME, "--ended"], FAKE_WAIT="idle", **env)
                self.assertEqual(r.returncode, 0, r.stderr)
                self.assertIn("skipped", r.stdout)
                self.assertEqual(self.calls("archive"), [])
                self.assertEqual(self.calls("ls"), [], "--ended never looks up a successor")
        Path(self.dir, "calls.jsonl").unlink(missing_ok=True)
        shutil.rmtree(self.root / "_workspace", ignore_errors=True)
        r = self.run_script(["retire", "--agent", ME, "--ended"], FAKE_WAIT="idle")
        self.assertEqual((r.returncode, self.calls("archive")), (0, [["archive", ME]]), r.stderr)

if __name__ == "__main__":
    unittest.main()
