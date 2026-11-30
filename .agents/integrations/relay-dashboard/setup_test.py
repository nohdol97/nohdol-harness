#!/usr/bin/env python3
"""Install helper and document contracts of the relay dashboard (spec 2026-11-29-relay-dashboard
R24-R27, R120, R121, C29, C30, C39-C42, C210-C212).

setup.py runs against a fake `paseo` executable in a temporary directory; its state (plugin list,
call log) lives in FAKE_PASEO_STATE. Each test name carries its C number.
"""
import contextlib
import importlib.util
import io
import json
import os
import re
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SETUP = HERE / "setup.py"
PLUGIN_ID = "nohdol-relay-dashboard"
FIXTURES = HERE / "tests" / "fixtures"

FAKE_PASEO = """#!{python}
import json, os, sys
from pathlib import Path
state = Path(os.environ["FAKE_PASEO_STATE"])
args = sys.argv[1:]
with open(state / "calls.jsonl", "a", encoding="utf-8") as f:
    f.write(json.dumps(args) + "\\n")
plugins = json.loads((state / "plugins.json").read_text(encoding="utf-8"))
def save():
    (state / "plugins.json").write_text(json.dumps(plugins), encoding="utf-8")
if args == ["--version"] and (state / "version_fails").exists():
    print("paseo: broken install", file=sys.stderr); sys.exit(1)
if args == ["--version"]:
    print("paseo 0.18.1"); sys.exit(0)
if args == ["reload", "--json"]:
    print("{{}}"); sys.exit(0)
if args == ["plugin", "ls", "--json"] and (state / "raw_utf8").exists():
    sys.stdout.buffer.write((json.dumps(plugins, ensure_ascii=False) + "\\n").encode("utf-8")); sys.exit(0)
if args == ["plugin", "ls", "--json"]:
    print(json.dumps(plugins)); sys.exit(0)
if args[:2] == ["plugin", "install"] and len(args) == 3:
    pid = "nohdol-relay-dashboard"
    if (state / "install_fails").exists():
        print("daemon unreachable", file=sys.stderr); sys.exit(1)
    if any(p.get("id") == pid for p in plugins):
        print('Plugin ID "' + pid + '" is already configured; choose another ID with --id', file=sys.stderr)
        sys.exit(1)
    # Paseo 0.18.1 PluginListItemSchema: no version field, `error` only when there is one.
    plugins.append({{"id": pid, "name": "이어달리기 관제", "path": args[2], "enabled": True, "status": "running",
                     "installation": {{"identity": {{"kind": "directory", "path": args[2]}}}}}})
    save()
    # The daemon records the plugin in config.json (observed in T8a).
    config_path = Path(os.environ["PASEO_HOME"]) / "config.json"
    config = json.loads(config_path.read_text(encoding="utf-8"))
    config.setdefault("plugins", {{}})[pid] = {{"source": "directory", "path": args[2], "enabled": True}}
    config_path.write_text(json.dumps(config, indent=2), encoding="utf-8")
    sys.exit(0)
print("fake paseo: unexpected argv", args, file=sys.stderr)
sys.exit(2)
"""


def load_setup():
    sys.dont_write_bytecode = True  # no __pycache__ beside the plugin (C38 watches this directory)
    spec = importlib.util.spec_from_file_location("relay_setup", SETUP)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class FakePaseo:
    """A temporary HOME with a fake `paseo`, its plugin list and a Paseo config.json."""

    def __init__(self, plugins=(), config=None, name="paseo"):
        self.tmp = Path(tempfile.mkdtemp(prefix="relay-setup-"))
        self.paseo = self.tmp / "bin" / name
        self.paseo.parent.mkdir()
        self.paseo.write_text(FAKE_PASEO.format(python=sys.executable), encoding="utf-8")
        self.paseo.chmod(self.paseo.stat().st_mode | stat.S_IXUSR)
        self.state = self.tmp / "state"
        self.state.mkdir()
        listing = plugins if isinstance(plugins, dict) else list(plugins)  # a dict fakes a non-array `plugin ls`
        (self.state / "plugins.json").write_text(json.dumps(listing), encoding="utf-8")
        self.config = self.tmp / ".paseo" / "config.json"
        self.config.parent.mkdir()
        if config is None:
            config = {"agents": {"default": "claude"}, "app": {"theme": "dark"}, "daemon": {"port": 6767},
                      "version": 1, "pluginsEnabled": True}
        self.config.write_text(json.dumps(config, indent=2), encoding="utf-8")
        self.environ = {"PASEO_HOME": str(self.tmp / ".paseo"), "HOME": str(self.tmp),
                        "FAKE_PASEO_STATE": str(self.state), "PATH": "/usr/bin:/bin"}

    def plugins(self):
        return json.loads((self.state / "plugins.json").read_text(encoding="utf-8"))

    def calls(self):
        log = self.state / "calls.jsonl"
        return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []

    def main(self, *extra, platform="darwin", paseo=None):
        """Run setup.main with a spy on its only process launcher; returns (code, stdout lines, argv list)."""
        mod = load_setup()
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(mod, "run", wraps=mod.run) as spy, contextlib.redirect_stdout(out), \
                contextlib.redirect_stderr(err):
            code = mod.main(["--paseo", str(paseo or self.paseo), *extra], platform=platform, environ=self.environ)
        argv = [list(c.args[0] if c.args else c.kwargs["argv"]) for c in spy.call_args_list]
        # Every real paseo launch is logged by the fake; one made outside `run` would escape the spy.
        launched = [a[1:] for a in argv if a and a[0] in (str(self.paseo), "paseo")]
        if self.calls() != launched:
            raise AssertionError(f"paseo launched outside run(): fake log {self.calls()} != run() argv {launched}")
        self.stderr = err.getvalue()
        return code, out.getvalue().splitlines(), argv


def entry(**over):
    """A Paseo 0.18.1 `plugin ls --json` item for this plugin installed from this directory."""
    item = {"id": PLUGIN_ID, "name": "이어달리기 관제", "path": str(HERE), "enabled": True, "status": "running",
            "installation": {"identity": {"kind": "directory", "path": str(HERE)}}}
    item.update(over)
    return item


def own_config():
    """The entry `plugin install` writes into config.json for this plugin."""
    return {PLUGIN_ID: {"source": "directory", "path": str(HERE), "enabled": True}}


def installs(argv):
    return [a for a in argv if a[1:3] in (["plugin", "install"], ["plugin", "remove"], ["plugin", "update"])]


class SetupTest(unittest.TestCase):
    def allowed(self, fake):
        p = str(fake.paseo)
        return [[p, "--version"], [p, "reload", "--json"], [p, "plugin", "ls", "--json"],
                [p, "plugin", "install", str(HERE)]]

    def test_C39_unsupported_os_runs_nothing(self):
        for platform in ("aix", "freebsd14"):  # win32 runs since #48 (C210)
            fake = FakePaseo()
            code, lines, argv = fake.main(platform=platform)
            self.assertEqual(code, 3, platform)
            self.assertIn("미확인 — 지원 안 되는 OS", lines)
            self.assertEqual(argv, [])
            self.assertEqual(fake.calls(), [])

    def test_C39_missing_paseo_without_install_method_installs_nothing(self):
        mod = load_setup()
        self.assertIsNone(mod.INSTALL_COMMAND)
        fake = FakePaseo()
        missing = fake.tmp / "missing" / "paseo"
        code, lines, argv = fake.main(paseo=missing)
        self.assertEqual(code, 3)
        self.assertIn("미확인 — 설치 방법 미확인", lines)
        self.assertEqual(argv, [[str(missing), "--version"]])

    def test_cp949_console_still_exits_with_the_contract_code(self):
        # Spec 2026-11-30-windows-site-fixes R7/C8: a Korean Windows console encodes stdout as cp949,
        # which has no U+2014, so the first 「미확인 — …」 line crashed with exit 1 instead of 3.
        with tempfile.TemporaryDirectory() as d:
            env = {**os.environ, "PYTHONIOENCODING": "cp949"}
            r = subprocess.run([sys.executable, str(SETUP), "--paseo", os.path.join(d, "missing", "paseo")],
                               env=env, capture_output=True, timeout=60)
        self.assertEqual(r.returncode, 3, r.stderr.decode("utf-8", "replace"))
        self.assertIn("미확인 — 설치 방법 미확인".encode("utf-8"), r.stdout)

    def test_C39_version_nonzero_exit_counts_as_absent(self):
        fake = FakePaseo()
        (fake.state / "version_fails").touch()
        code, lines, argv = fake.main()
        self.assertEqual(code, 3, lines)
        self.assertIn("미확인 — 설치 방법 미확인", lines)
        self.assertEqual(argv, [[str(fake.paseo), "--version"]])

    def test_C40_only_plugins_enabled_changes_in_config(self):
        for before in ({"agents": {"default": "claude"}, "app": {"theme": "dark"}, "daemon": {"port": 6767}, "version": 1},
                       {"agents": {}, "app": {}, "daemon": {}, "version": 1, "pluginsEnabled": False}):
            fake = FakePaseo(config=before)
            code, lines, argv = fake.main()
            self.assertEqual(code, 0, lines)
            # pluginsEnabled plus the own entry `plugin install` wrote this run; nothing else.
            self.assertEqual(json.loads(fake.config.read_text(encoding="utf-8")),
                             {**before, "pluginsEnabled": True, "plugins": own_config()})
            self.assertIn("pluginsEnabled 켬", lines)
            self.assertIn([str(fake.paseo), "reload", "--json"], argv)
            self.assertIn(f"설정 입력 필요 — harnessRoot: {ROOT}", lines)
            self.assertFalse(any(line.startswith("설정 입력 필요 — repositories") for line in lines), lines)
            self.assertIn(f"설정 입력 필요 — paseoCli: {fake.paseo}", lines)
            for call in argv:
                self.assertIn(call, self.allowed(fake))

    def test_C40_other_plugins_untouched_and_no_settings_command(self):
        other = {"id": "someone-else", "name": "Other", "path": "/opt/other", "enabled": True, "status": "running",
                 "installation": {"identity": {"kind": "directory", "path": "/opt/other"}}}
        before = {"agents": {"default": "claude"}, "version": 1, "pluginsEnabled": True,
                  "plugins": {"someone-else": {"source": "directory", "path": "/opt/other", "enabled": True}}}
        fake = FakePaseo(plugins=[other], config=before)
        code, lines, argv = fake.main()
        self.assertEqual(code, 0, lines)
        self.assertEqual([p for p in fake.plugins() if p["id"] != PLUGIN_ID], [other])
        self.assertEqual(json.loads(fake.config.read_text(encoding="utf-8")),
                         {**before, "plugins": {**before["plugins"], **own_config()}})
        self.assertIn("pluginsEnabled 이미 켜짐", lines)
        self.assertNotIn([str(fake.paseo), "reload", "--json"], argv)
        for call in argv:
            self.assertIn(call, self.allowed(fake))
        self.assertTrue(any(line.startswith("설정 입력 필요 — harnessRoot: ") for line in lines))

    def test_C40_already_installed_leaves_config_bytes_alone(self):
        fake = FakePaseo(plugins=[entry()])
        config_before = fake.config.read_bytes()
        code, lines, _ = fake.main()
        self.assertEqual(code, 0, lines)
        self.assertEqual(fake.config.read_bytes(), config_before)

    def test_C40_paseo_cli_found_on_path(self):
        fake = FakePaseo(plugins=[entry()])
        fake.environ["PATH"] = f"{fake.paseo.parent}:/usr/bin:/bin"
        code, lines, _ = fake.main(paseo="paseo")
        self.assertEqual(code, 0, lines)
        self.assertIn(f"설정 입력 필요 — paseoCli: {fake.paseo}", lines)

    def test_C40_paseo_cli_not_found_prints_fallback(self):
        fake = FakePaseo(plugins=[entry()])
        fake.environ["PATH"] = f"{fake.paseo.parent}:/usr/bin:/bin"
        # The launch finds `paseo` on PATH; only the settings lookup comes back empty.
        with mock.patch("shutil.which", return_value=None):
            code, lines, _ = fake.main(paseo="paseo")
        self.assertEqual(code, 0, lines)
        self.assertIn("설정 입력 필요 — paseoCli: paseo 실행 파일의 절대 경로를 화면 설정에 입력", lines)

    def test_C40_rewrite_keeps_config_mode(self):
        fake = FakePaseo(config={"version": 1})
        fake.config.chmod(0o600)
        old = os.umask(0o022)
        try:
            code, lines, _ = fake.main()
        finally:
            os.umask(old)
        self.assertEqual(code, 0, lines)
        self.assertIn("pluginsEnabled 켬", lines)
        self.assertEqual(stat.S_IMODE(fake.config.stat().st_mode), 0o600)

    def test_C41_installs_once_when_absent(self):
        fake = FakePaseo()
        code, lines, argv = fake.main()
        self.assertEqual(code, 0, lines)
        self.assertEqual(installs(argv), [[str(fake.paseo), "plugin", "install", str(HERE)]])
        self.assertIn("플러그인 설치", lines)
        self.assertEqual(argv[-1], [str(fake.paseo), "plugin", "ls", "--json"])
        self.assertIn("등록 확인 — nohdol-relay-dashboard 켜짐, 오류 없음", lines)

    def test_C41_install_failure_exits_1(self):
        fake = FakePaseo()
        (fake.state / "install_fails").touch()
        code, lines, argv = fake.main()
        self.assertEqual(code, 1, lines)
        self.assertEqual(installs(argv), [[str(fake.paseo), "plugin", "install", str(HERE)]])
        self.assertIn("플러그인 설치", lines)
        self.assertFalse(any(x.startswith("등록 확인 — ") for x in lines), lines)
        self.assertIn("단계 실패 — ", fake.stderr)
        self.assertIn("daemon unreachable", fake.stderr)

    def test_C41_same_source_installs_nothing(self):
        fake = FakePaseo(plugins=[entry()])
        code, lines, argv = fake.main()
        self.assertEqual(code, 0, lines)
        self.assertEqual(installs(argv), [])
        self.assertIn("플러그인 같은 출처 — 건너뜀", lines)

    def test_C41_other_source_changes_nothing_and_exits_1(self):
        cases = [({"identity": {"kind": "directory", "path": "/opt/old/relay-dashboard"}},
                  "directory:/opt/old/relay-dashboard"),
                 ({"identity": {"kind": "git", "remote": "https://github.com/x/relay", "pluginPath": "."}},
                  "git:https://github.com/x/relay"),
                 (None, "알 수 없음")]
        for installation, source in cases:
            item = entry(installation=installation)
            if installation is None:
                del item["installation"]
            fake = FakePaseo(plugins=[item])
            code, lines, argv = fake.main()
            self.assertEqual(code, 1, (source, lines))
            self.assertEqual(installs(argv), [], source)
            self.assertEqual(fake.plugins(), [item], source)
            self.assertIn("플러그인 다른 출처 — 바꾸지 않음 (plugin remove는 플러그인 설정도 지움)", lines)
            self.assertIn(f"등록 확인 실패 — 다른 출처에 설치됨: {source}", lines)

    def test_C41_enabled_without_error_exits_0(self):
        for error in ("absent", None, ""):
            item = entry() if error == "absent" else entry(error=error)
            fake = FakePaseo(plugins=[item])
            code, lines, _ = fake.main()
            self.assertEqual(code, 0, (error, lines))
            self.assertIn("등록 확인 — nohdol-relay-dashboard 켜짐, 오류 없음", lines)

    def test_C41_disabled_failed_or_malformed_exits_1_with_reason(self):
        malformed = entry()
        del malformed["enabled"]
        cases = [([entry(enabled=False, status="disabled")], "꺼져 있음"),
                 ([entry(status="failed", error="Paseo 0.19.0과 호환되지 않음: plugin api 2")],
                  "Paseo 0.19.0과 호환되지 않음: plugin api 2"),
                 ([entry(status="failed")], "상태 failed"),
                 ([malformed], "plugin ls 형식을 알 수 없음"),
                 ({"plugins": [entry()]}, "plugin ls 형식을 알 수 없음"),
                 # Several conditions at once: the spec's reason order picks the first.
                 ([entry(enabled=False, status="disabled", error="load error: api 2")], "load error: api 2"),
                 ([entry(status="failed", installation={"identity": {"kind": "directory", "path": "/opt/old"}})],
                  "상태 failed"),
                 ([entry(enabled=False, status="disabled",
                         installation={"identity": {"kind": "directory", "path": "/opt/old"}})], "꺼져 있음")]
        for listing, reason in cases:
            fake = FakePaseo(plugins=listing)
            code, lines, argv = fake.main()
            self.assertEqual(code, 1, (reason, lines))
            self.assertEqual(installs(argv), [], reason)
            self.assertIn(f"등록 확인 실패 — {reason}", lines)

    def test_C136_origin_repo_matches_the_shared_fixture(self):
        mod = load_setup()
        cases = json.loads((FIXTURES / "origin-urls.json").read_text(encoding="utf-8"))["cases"]
        self.assertGreaterEqual(len(cases), 10)
        for case in cases:
            with self.subTest(url=case["url"]):
                self.assertEqual(mod.origin_repo(case["url"]), case["repo"])

    def test_C135_setup_repo_matches_the_shared_form_fixture(self):
        mod = load_setup()
        forms = json.loads((FIXTURES / "repo-forms.json").read_text(encoding="utf-8"))
        for name in forms["accept"]:
            with self.subTest(accept=name):
                self.assertIsNotNone(mod.REPO.fullmatch(name))
        for name in forms["reject"]:
            with self.subTest(reject=name):
                self.assertIsNone(mod.REPO.fullmatch(name))

    def candidate_root(self):
        root = Path(tempfile.mkdtemp(prefix="relay-setup-root-"))

        def repo(path, url=None, git_file=False):
            path.mkdir(parents=True, exist_ok=True)
            if git_file:
                (path / ".git").write_text("gitdir: /elsewhere\n", encoding="utf-8")
                return
            (path / ".git").mkdir()
            body = "[core]\n\tbare = false\n"
            if url is not None:
                body += f'[remote "origin"]\n\turl = {url}\n'
            (path / ".git" / "config").write_text(body, encoding="utf-8")

        repo(root, "https://github.com/n/harness.git")
        repo(root / "project" / "zeta", "git@ghe.example.com:team/zeta.git")
        repo(root / "project" / "alpha", "https://github.com/o/alpha")
        repo(root / "project" / "gitlab", "https://gitlab.com/o/lab.git")
        repo(root / "project" / "dup", "git@github.com:N/Harness.git")
        repo(root / "project" / ".hidden", "https://github.com/o/hidden.git")
        repo(root / "project" / "worktree", git_file=True)
        repo(root / "project" / "no-origin")
        repo(root / "project" / "deep", "https://github.com/o/deep/extra.git")
        return root

    def test_C139_candidates_in_order_once_without_a_repositories_line(self):
        root = self.candidate_root()
        fake = FakePaseo(plugins=[entry()])
        code, lines, _ = fake.main("--harness-root", str(root))
        self.assertEqual(code, 0, lines)
        self.assertEqual([line for line in lines if line.startswith("관제 저장소 후보")], [
            "관제 저장소 후보 — n/harness (하네스 루트)",
            "관제 저장소 후보 — o/alpha (project/alpha)",
            "관제 저장소 후보 — gitlab.com/o/lab (project/gitlab)",
            "관제 저장소 후보 — ghe.example.com/team/zeta (project/zeta)",
        ])
        self.assertFalse(any("repositories" in line for line in lines), lines)
        at = lines.index("관제 저장소 후보 — n/harness (하네스 루트)")
        self.assertTrue(lines[at - 1].startswith("설정 입력 필요 — harnessRoot: "), lines)
        self.assertTrue(lines[at + 4].startswith("설정 입력 필요 — paseoCli: "), lines)
        self.assertFalse((root / "REGISTRY.md").exists(), "setup.py never writes REGISTRY.md")

    def test_C139_no_candidate_and_an_existing_registry_is_left_alone(self):
        root = Path(tempfile.mkdtemp(prefix="relay-setup-root-"))
        (root / "project" / "plain").mkdir(parents=True)
        registry = root / "REGISTRY.md"
        registry.write_bytes("## 관제 저장소\n\n| 저장소 | 신뢰 로그인 |\n|---|---|\n| `o/r` | |\n".encode("utf-8"))
        before = (registry.read_bytes(), registry.stat().st_mtime_ns)
        fake = FakePaseo(plugins=[entry()])
        code, lines, _ = fake.main("--harness-root", str(root))
        self.assertEqual(code, 0, lines)
        self.assertIn("관제 저장소 후보 없음", lines)
        self.assertFalse(any(line.startswith("관제 저장소 후보 — ") for line in lines), lines)
        self.assertEqual((registry.read_bytes(), registry.stat().st_mtime_ns), before)

    def test_C42_harness_install_step_text(self):
        text = (ROOT / ".agents/skills/harness-install/SKILL.md").read_text(encoding="utf-8")
        section = heading_section(text, r"#{3,4}", "Relay dashboard")
        self.assertIsNotNone(section, "a ###/#### section titled Relay dashboard")
        for phrase in ("python3 .agents/integrations/relay-dashboard/setup.py", "without asking", "2026-11-29",
                       "사내", "installation report", "installed", "skipped", "미확인"):
            self.assertIn(phrase, section, phrase)

    @unittest.expectedFailure
    def test_C212_windows_install_commands_in_both_docs(self):
        text = (ROOT / ".agents/skills/harness-install/SKILL.md").read_text(encoding="utf-8")
        section = heading_section(text, r"#{3,4}", "Relay dashboard")
        self.assertIsNotNone(section, "a ###/#### section titled Relay dashboard")
        readme = (HERE / "README.md").read_text(encoding="utf-8")
        for phrase in ("py .agents/integrations/relay-dashboard/setup.py", "paseo.cmd", "npm ci"):
            self.assertTrue(phrase in section, f"harness-install Relay dashboard section lacks {phrase!r}")
            self.assertTrue(phrase in readme, f"README lacks {phrase!r}")

    # ---- #48 Windows (R120, C210·C211): platform="win32" on this machine; processes stay the fake paseo ----

    def windows_homes(self, fake):
        """A USERPROFILE and a HOME, each with its own .paseo/config.json (pluginsEnabled off), and no PASEO_HOME."""
        profile = fake.tmp / "profile"
        (profile / ".paseo").mkdir(parents=True)
        configs = {"USERPROFILE": profile / ".paseo" / "config.json", "HOME": fake.config}
        for path in configs.values():
            path.write_text(json.dumps({"version": 1, "pluginsEnabled": False}), encoding="utf-8")
        del fake.environ["PASEO_HOME"]
        fake.environ["USERPROFILE"] = str(profile)
        return configs

    def decoy_real_env(self):
        """Point this process's HOME, USERPROFILE and PATH at a decoy (restored in cleanup), so a setup.py that reads the
        real environment instead of `environ` reaches no real Paseo: the decoy `paseo` logs its argv and exits 1."""
        decoy = Path(tempfile.mkdtemp(prefix="relay-setup-decoy-"))
        for name in ("home", "profile", "bin"):
            (decoy / name).mkdir()
        log = decoy / "decoy-calls.jsonl"
        paseo = decoy / "bin" / "paseo"
        paseo.write_text(f"#!{sys.executable}\nimport json, sys\n"
                         f"open({str(log)!r}, 'a', encoding='utf-8').write(json.dumps(sys.argv[1:]) + '\\n')\n"
                         "sys.exit(1)\n", encoding="utf-8")
        paseo.chmod(paseo.stat().st_mode | stat.S_IXUSR)
        patcher = mock.patch.dict(os.environ, {"HOME": str(decoy / "home"), "USERPROFILE": str(decoy / "profile"),
                                               "PATH": str(decoy / "bin")})
        patcher.start()
        self.addCleanup(patcher.stop)
        return lambda: [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []

    def test_C210_win32_runs_the_steps(self):
        fake = FakePaseo(plugins=[entry()])
        code, lines, argv = fake.main(platform="win32")
        self.assertNotIn("미확인 — 지원 안 되는 OS", lines)
        self.assertEqual(code, 0, lines)
        self.assertIn([str(fake.paseo), "plugin", "ls", "--json"], argv)
        self.assertIn("등록 확인 — nohdol-relay-dashboard 켜짐, 오류 없음", lines)

    def test_C210_bare_paseo_runs_and_prints_the_which_path(self):
        decoy_calls = self.decoy_real_env()
        fake = FakePaseo(plugins=[entry()])
        fake.environ["PATH"] = os.pathsep.join([str(fake.paseo.parent), "/usr/bin", "/bin"])
        code, lines, argv = fake.main(platform="win32", paseo="paseo")
        self.assertEqual(code, 0, lines)
        self.assertTrue(argv, "the steps ran")
        self.assertEqual({a[0] for a in argv}, {str(fake.paseo)}, "every step runs the full path shutil.which found")
        self.assertIn(f"설정 입력 필요 — paseoCli: {fake.paseo}", lines)
        self.assertEqual(decoy_calls(), [], "the server's own PATH was never searched")

    def test_C210_windows_paseo_home_is_userprofile_even_with_home(self):
        fake = FakePaseo(plugins=[entry()])
        configs = self.windows_homes(fake)
        home_before = configs["HOME"].read_bytes()
        code, lines, _ = fake.main(platform="win32")
        self.assertEqual(code, 0, lines)
        self.assertIs(json.loads(configs["USERPROFILE"].read_text(encoding="utf-8"))["pluginsEnabled"], True)
        self.assertEqual(configs["HOME"].read_bytes(), home_before, "HOME's config is not Paseo's on Windows")

    def test_C210_macos_paseo_home_is_home_not_userprofile(self):
        fake = FakePaseo(plugins=[entry()])
        configs = self.windows_homes(fake)
        profile_before = configs["USERPROFILE"].read_bytes()
        code, lines, _ = fake.main(platform="darwin")
        self.assertEqual(code, 0, lines)
        self.assertIs(json.loads(configs["HOME"].read_text(encoding="utf-8"))["pluginsEnabled"], True)
        self.assertEqual(configs["USERPROFILE"].read_bytes(), profile_before)

    def test_C210_no_home_is_unconfirmed_and_touches_no_config(self):
        decoy_calls = self.decoy_real_env()
        for platform, drop in (("win32", ("PASEO_HOME", "USERPROFILE")), ("darwin", ("PASEO_HOME", "HOME"))):
            fake = FakePaseo(plugins=[entry()], config={"version": 1, "pluginsEnabled": False})
            for key in drop:
                fake.environ.pop(key, None)
            cwd = Path(tempfile.mkdtemp(prefix="relay-setup-cwd-"))
            (cwd / ".paseo").mkdir()
            stray = cwd / ".paseo" / "config.json"
            stray.write_text(json.dumps({"version": 1, "pluginsEnabled": False}), encoding="utf-8")
            before = (fake.config.read_bytes(), stray.read_bytes())
            old = os.getcwd()
            os.chdir(cwd)
            try:
                code, lines, argv = fake.main(platform=platform)
            finally:
                os.chdir(old)
            self.assertIn("미확인 — 홈 디렉터리 없음", lines, platform)
            self.assertEqual(code, 3, (platform, lines))
            self.assertEqual((fake.config.read_bytes(), stray.read_bytes()), before, platform)
            self.assertNotIn([str(fake.paseo), "reload", "--json"], argv, platform)
            self.assertEqual(installs(argv), [], platform)
        self.assertEqual(decoy_calls(), [], "no real-environment paseo was run")

    def test_C210_korean_utf8_output_is_read_as_utf8(self):
        fake = FakePaseo(plugins=[entry()])
        (fake.state / "raw_utf8").touch()
        code, lines, _ = fake.main(platform="win32")
        self.assertEqual(code, 0, lines)
        self.assertIn("등록 확인 — nohdol-relay-dashboard 켜짐, 오류 없음", lines)
        mod = load_setup()
        raw = "이어달리기 관제".encode("utf-8") + b" \xff"
        launcher = FakePopen(out=raw, err=raw)
        # A Korean Windows locale is cp949: a decode that follows the locale reads these bytes differently (F7).
        with mock.patch("locale.getpreferredencoding", return_value="cp949"), \
                mock.patch("locale.getencoding", return_value="cp949"):
            done = mod.run(["paseo", "plugin", "ls", "--json"], {}, platform="win32", popen=launcher,
                           kill_tree=lambda argv: None)
        self.assertEqual((done.stdout, done.stderr), ("이어달리기 관제 \ufffd",) * 2)
        self.assertEqual(done.returncode, 0)

    def test_C210_win32_source_compare_ignores_case_and_separators(self):
        variant = str(HERE).upper().replace("/", "\\")
        fake = FakePaseo(plugins=[entry(installation={"identity": {"kind": "directory", "path": variant}})])
        code, lines, argv = fake.main(platform="win32")
        self.assertEqual(code, 0, lines)
        self.assertIn("플러그인 같은 출처 — 건너뜀", lines)
        self.assertEqual(installs(argv), [])

    def test_C210_macos_source_compare_stays_exact(self):
        variant = str(HERE).upper()
        fake = FakePaseo(plugins=[entry(installation={"identity": {"kind": "directory", "path": variant}})])
        code, lines, _ = fake.main(platform="darwin")
        self.assertEqual(code, 1, lines)
        self.assertIn(f"등록 확인 실패 — 다른 출처에 설치됨: directory:{variant}", lines)

    def test_C210_cmd_target_with_a_metacharacter_argument_is_not_run(self):
        for name in ("paseo.cmd", "paseo.CMD"):  # Windows shutil.which appends PATHEXT's upper-case .CMD
            fake = FakePaseo(name=name)
            mod = load_setup()
            out, err = io.StringIO(), io.StringIO()
            odd = fake.tmp / "a&b" / "relay-dashboard"
            with mock.patch.object(mod, "PLUGIN_DIR", odd), contextlib.redirect_stdout(out), \
                    contextlib.redirect_stderr(err):
                code = mod.main(["--paseo", str(fake.paseo)], platform="win32", environ=fake.environ)
            self.assertIn(["--version"], fake.calls(), f"{name}: the earlier steps ran — this is not the OS gate")
            self.assertEqual([c for c in fake.calls() if c[:2] == ["plugin", "install"]], [],
                             f"{name}: the .cmd never got the & argument")
            self.assertEqual(code, 1, (name, out.getvalue()))
            self.assertIn("단계 실패 — ", err.getvalue(), name)

    def test_C211_win32_timeout_kills_the_tree_then_raises(self):
        mod = load_setup()
        launcher = FakePopen(hang=True, pid=4242)
        kills = []
        with self.assertRaises(subprocess.TimeoutExpired):
            mod.run(["paseo", "plugin", "ls", "--json"], {}, platform="win32", popen=launcher, kill_tree=kills.append)
        self.assertEqual(kills, [["taskkill", "/T", "/F", "/PID", "4242"]])
        self.assertEqual(launcher.timeouts[:1], [120], "the 120 s limit stays")

    def test_C211_posix_timeout_kills_and_waits_without_reading_the_pipes_again(self):
        mod = load_setup()
        launcher = FakePopen(hang=True)

        def no_tree_kill(argv):
            raise AssertionError(f"tree kill on POSIX: {argv}")

        with self.assertRaises(subprocess.TimeoutExpired):
            mod.run(["paseo", "plugin", "ls", "--json"], {}, platform="darwin", popen=launcher, kill_tree=no_tree_kill)
        self.assertEqual(launcher.kills, 1)
        self.assertEqual(launcher.timeouts, [120], "no 2nd communicate(): a pipe-holding grandchild would hang it")
        self.assertEqual(launcher.waits, 1)

    def test_C211_win32_step_timeout_is_reported_as_a_failed_step(self):
        fake = FakePaseo(plugins=[entry()])
        mod = load_setup()
        real_run = mod.run
        launcher = FakePopen(hang=True, pid=5150)
        kills = []

        def run(argv, env, **kw):
            if argv[1:] == ["plugin", "ls", "--json"]:
                kw = {**kw, "popen": launcher, "kill_tree": kills.append}
            return real_run(argv, env, **kw)

        out, err = io.StringIO(), io.StringIO()
        with mock.patch.object(mod, "run", run), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = mod.main(["--paseo", str(fake.paseo)], platform="win32", environ=fake.environ)
        self.assertEqual(kills, [["taskkill", "/T", "/F", "/PID", "5150"]])
        self.assertEqual(code, 1, out.getvalue())
        self.assertIn("단계 실패 — ", err.getvalue())


class FakePopen:
    """A stand-in for subprocess.Popen[bytes] (spec R120 `run(..., popen=...)`): fixed output, or a child that never
    finishes — its first communicate(timeout=...) raises TimeoutExpired, later ones (after a tree kill) return."""

    def __init__(self, out=b"", err=b"", code=0, hang=False, pid=4242):
        self.out, self.err, self.code, self.hang, self.pid = out, err, code, hang, pid
        self.returncode = None
        self.timeouts = []
        self.launches = []
        self.kills = self.waits = 0

    def __call__(self, argv, **kwargs):
        self.launches.append((list(argv), kwargs))
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def communicate(self, input=None, timeout=None):
        self.timeouts.append(timeout)
        if self.hang and len(self.timeouts) == 1:
            raise subprocess.TimeoutExpired(self.launches[-1][0] if self.launches else [], timeout)
        self.returncode = self.code if not self.hang else -9
        return self.out, self.err

    def poll(self):
        return self.returncode

    def wait(self, timeout=None):
        self.waits += 1
        self.returncode = self.code if not self.hang else -9
        return self.returncode

    def kill(self):
        self.kills += 1
        self.returncode = -9

    def terminate(self):
        self.returncode = -15


def heading_section(text, level_pattern, title):
    """The body under the first heading of the given level containing `title`, up to the next heading of the same level or higher."""
    lines = text.splitlines()
    for i, line in enumerate(lines):
        m = re.match(rf"^({level_pattern})\s+(.*)$", line)
        if m and title in m.group(2):
            depth = len(m.group(1))
            end = next((j for j in range(i + 1, len(lines))
                        if re.match(rf"^#{{1,{depth}}}\s", lines[j])), len(lines))
            return "\n".join(lines[i:end])
    return None


def between(text, start, stop):
    """Lines from the line starting with `start` up to the line starting with `stop`."""
    lines = text.splitlines()
    i = next(n for n, line in enumerate(lines) if line.startswith(start))
    j = next(n for n in range(i + 1, len(lines)) if lines[n].startswith(stop))
    return lines[i:j]


class DocsTest(unittest.TestCase):
    def test_C29_integrity_check_fail_0(self):
        out = subprocess.run([sys.executable, str(ROOT / ".agents/hooks/integrity-check.py")], cwd=ROOT,
                             capture_output=True, text=True, timeout=120)
        self.assertEqual(out.returncode, 0, out.stdout[-2000:] + out.stderr[-2000:])
        self.assertRegex(out.stdout, r"integrity: \d+ pass, 0 fail")

    def test_C30_section4_lists_relay_in_both_views(self):
        en = between((ROOT / "AGENTS.md").read_text(encoding="utf-8"), "## 4.", "## 5.")
        self.assertTrue(any("Cross-session exceptions" in line and "`relay/`" in line for line in en))
        ko = between((ROOT / "AGENTS.ko.md").read_text(encoding="utf-8"), "## 4.", "## 5.")
        self.assertTrue(any("`relay/`" in line for line in ko))

    def test_C30_integration_readme_has_reference_detail(self):
        readme = HERE / "README.md"
        self.assertTrue(readme.exists(), "integration README.md")
        text = readme.read_text(encoding="utf-8")
        for word in ("harnessRoot", "repositories", "trustedLogins", "paseoCli", "confirmWord", "impactCheckedAt",
                     "freeText", "77", "69", "setup.py"):
            self.assertIn(word, text, word)

    def test_C30_root_readme_one_link_line_only(self):
        text = (ROOT / "README.md").read_text(encoding="utf-8")
        links = [line for line in text.splitlines() if ".agents/integrations/relay-dashboard/README.md" in line]
        self.assertEqual(len(links), 1, links)
        for word in ("trustedLogins", "confirmWord", "impactCheckedAt", "pluginsEnabled"):
            self.assertNotIn(word, text, word)

    def test_C30_adr_moc_changelog_point_at_each_other(self):
        adrs = sorted((ROOT / "docs/adr").glob("[0-9][0-9][0-9]-relay-dashboard*.md"))
        self.assertEqual(len(adrs), 1, adrs)
        number = adrs[0].name[:3]
        rows = [line for line in (ROOT / "docs/README.md").read_text(encoding="utf-8").splitlines()
                if line.startswith(f"| [{number}](adr/{adrs[0].name}) |")]
        self.assertEqual(len(rows), 1, rows)
        cells = [c.strip() for c in rows[0].strip("|").split("|")]
        self.assertGreaterEqual(len(cells), 4, cells)
        self.assertTrue(cells[2], "MOC row carries a status")
        self.assertIn(f"ADR {number}", (ROOT / "docs/harness-changelog.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
