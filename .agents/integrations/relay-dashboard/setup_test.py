#!/usr/bin/env python3
"""Install helper and document contracts of the relay dashboard (spec 2026-11-29-relay-dashboard
R24-R27, C29, C30, C39-C42).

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

    def __init__(self, plugins=(), config=None):
        self.tmp = Path(tempfile.mkdtemp(prefix="relay-setup-"))
        self.paseo = self.tmp / "bin" / "paseo"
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
        for platform in ("win32", "freebsd14"):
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
