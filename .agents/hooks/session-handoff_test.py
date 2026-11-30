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
            "Mode": "auto" if provider == "claude" else "default"}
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
    parse(rest, {"--provider", "--mode", "--cwd", "--label", "--thinking", "--title"}, {"--no-wait", "--json"}, 1)
    if os.environ.get("FAKE_RUN_GARBAGE"):
        if os.environ["FAKE_RUN_GARBAGE"] == "created":
            json.dump([{"id": "__NEW__"}], open(os.path.join(state, "successors.json"), "w"))
        print("not json")
    else:
        print(json.dumps({"agentId": "__NEW__", "status": "running"}))
elif cmd == "agent" and rest[:1] == ["detach"]:
    parse(rest[1:], set(), set(), 1)
    if os.environ.get("FAKE_FAIL") == "detach":
        sys.exit("boom")
else:
    sys.exit(f"error: unknown command {cmd}")
'''.replace("__NEW__", NEW)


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
                  "PASEO_AGENT_CWD": "/work", **env})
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

    def spawn_in_process(self, mod, prompt):
        Path(self.prompt).write_text(prompt, encoding="utf-8")
        env = {"FAKE_STATE": self.dir, "PASEO_CLI": self.cli, "PASEO_AGENT_ID": ME, "PASEO_AGENT_CWD": "/work"}
        with unittest.mock.patch.dict(os.environ, env), \
                unittest.mock.patch("sys.stdout", new_callable=io.StringIO), \
                unittest.mock.patch("sys.stderr", new_callable=io.StringIO) as err:
            return mod.spawn(["--prompt-file", self.prompt]), err.getvalue()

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
        # An explicit epic needs no inherited one: only the successor check lists agents.
        self.assertEqual(self.calls("ls"), [["ls", "-a", "-g", "--label", f"handoff-from={ME}", "--json"]])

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
                       "standing instruction points at an epic, pass `--epic <owner>/<repo>#<n>`"):               # ⑤
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, body)

    def test_wait_and_watch_checks_the_pause_signal(self):
        body = section(SURVEY, "Wait and watch")
        for phrase in ("On every check — the arm and every wake — run `session-handoff.py paused`",
                       "judge it by the rule in orchestrate 「Completed-task context rotation」"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, body)


if __name__ == "__main__":
    unittest.main()
