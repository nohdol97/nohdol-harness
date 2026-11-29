#!/usr/bin/env python3
"""Install helper and document contracts of the relay dashboard (spec 2026-11-29-relay-dashboard
R24-R27, C29, C30, C39-C42).

setup.py runs against a fake `paseo` executable in a temporary directory; its state (plugin list,
call log) lives in FAKE_PASEO_STATE. Tests that cannot pass before their task carry
@unittest.expectedFailure (ADR 067 T0) with the C number in the test name.
"""
import contextlib
import importlib.util
import io
import json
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
VERSION = json.loads((HERE / "package.json").read_text(encoding="utf-8"))["version"]
PLUGIN_ID = "nohdol-relay-dashboard"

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
if args == ["--version"]:
    print("paseo 0.18.1"); sys.exit(0)
if args == ["reload", "--json"]:
    print("{{}}"); sys.exit(0)
if args == ["plugin", "ls", "--json"]:
    print(json.dumps(plugins)); sys.exit(0)
if args[:2] == ["plugin", "install"] and len(args) == 3:
    version = json.loads((Path(args[2]) / "package.json").read_text(encoding="utf-8"))["version"]
    plugins.append({{"id": "nohdol-relay-dashboard", "enabled": True, "error": None, "version": version}})
    save(); sys.exit(0)
if args[:2] == ["plugin", "update"] and len(args) == 3:
    for p in plugins:
        if p["id"] == args[2]:
            p["version"] = (state / "source_version").read_text(encoding="utf-8").strip()
    save(); sys.exit(0)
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
        (self.state / "plugins.json").write_text(json.dumps(list(plugins)), encoding="utf-8")
        (self.state / "source_version").write_text(VERSION, encoding="utf-8")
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
        out = io.StringIO()
        with mock.patch.object(mod, "run", wraps=mod.run) as spy, contextlib.redirect_stdout(out):
            code = mod.main(["--paseo", str(paseo or self.paseo), *extra], platform=platform, environ=self.environ)
        argv = [list(c.args[0] if c.args else c.kwargs["argv"]) for c in spy.call_args_list]
        # Every real paseo launch is logged by the fake; one made outside `run` would escape the spy.
        launched = [a[1:] for a in argv if a and a[0] == str(self.paseo)]
        if self.calls() != launched:
            raise AssertionError(f"paseo launched outside run(): fake log {self.calls()} != run() argv {launched}")
        return code, out.getvalue().splitlines(), argv


def entry(**over):
    item = {"id": PLUGIN_ID, "enabled": True, "error": None, "version": VERSION}
    item.update(over)
    return item


class SetupTest(unittest.TestCase):
    def allowed(self, fake):
        p = str(fake.paseo)
        return [[p, "--version"], [p, "reload", "--json"], [p, "plugin", "ls", "--json"],
                [p, "plugin", "install", str(HERE)], [p, "plugin", "update", PLUGIN_ID]]

    @unittest.expectedFailure
    def test_C39_unsupported_os_runs_nothing(self):
        for platform in ("win32", "freebsd14"):
            fake = FakePaseo()
            code, lines, argv = fake.main(platform=platform)
            self.assertEqual(code, 3, platform)
            self.assertIn("미확인 — 지원 안 되는 OS", lines)
            self.assertEqual(argv, [])
            self.assertEqual(fake.calls(), [])

    @unittest.expectedFailure
    def test_C39_missing_paseo_without_install_method_installs_nothing(self):
        mod = load_setup()
        self.assertIsNone(mod.INSTALL_COMMAND)
        fake = FakePaseo()
        missing = fake.tmp / "missing" / "paseo"
        code, lines, argv = fake.main(paseo=missing)
        self.assertEqual(code, 3)
        self.assertIn("미확인 — 설치 방법 미확인", lines)
        self.assertEqual(argv, [[str(missing), "--version"]])

    @unittest.expectedFailure
    def test_C40_only_plugins_enabled_changes_in_config(self):
        for before in ({"agents": {"default": "claude"}, "app": {"theme": "dark"}, "daemon": {"port": 6767}, "version": 1},
                       {"agents": {}, "app": {}, "daemon": {}, "version": 1, "pluginsEnabled": False}):
            fake = FakePaseo(config=before)
            code, lines, argv = fake.main()
            self.assertEqual(code, 0, lines)
            self.assertEqual(json.loads(fake.config.read_text(encoding="utf-8")), {**before, "pluginsEnabled": True})
            self.assertIn("pluginsEnabled 켬", lines)
            self.assertIn([str(fake.paseo), "reload", "--json"], argv)
            self.assertIn(f"설정 입력 필요 — harnessRoot: {ROOT}", lines)
            self.assertIn("설정 입력 필요 — repositories: owner/name 목록을 화면 설정에 입력", lines)
            for call in argv:
                self.assertIn(call, self.allowed(fake))

    @unittest.expectedFailure
    def test_C40_other_plugins_untouched_and_no_settings_command(self):
        other = {"id": "someone-else", "enabled": True, "error": None, "version": "2.0.0", "path": "/opt/other"}
        fake = FakePaseo(plugins=[other])
        config_before = fake.config.read_bytes()
        code, lines, argv = fake.main()
        self.assertEqual(code, 0, lines)
        self.assertEqual([p for p in fake.plugins() if p["id"] != PLUGIN_ID], [other])
        self.assertEqual(fake.config.read_bytes(), config_before)
        self.assertIn("pluginsEnabled 이미 켜짐", lines)
        self.assertNotIn([str(fake.paseo), "reload", "--json"], argv)
        for call in argv:
            self.assertIn(call, self.allowed(fake))
        self.assertTrue(any(line.startswith("설정 입력 필요 — harnessRoot: ") for line in lines))

    @unittest.expectedFailure
    def test_C41_installs_once_when_absent(self):
        fake = FakePaseo()
        code, lines, argv = fake.main()
        self.assertEqual(code, 0, lines)
        self.assertEqual([a for a in argv if a[1:3] in (["plugin", "install"], ["plugin", "update"])],
                         [[str(fake.paseo), "plugin", "install", str(HERE)]])
        self.assertIn("플러그인 설치", lines)
        self.assertEqual(argv[-1], [str(fake.paseo), "plugin", "ls", "--json"])
        self.assertIn("등록 확인 — nohdol-relay-dashboard 켜짐, 오류 없음", lines)

    @unittest.expectedFailure
    def test_C41_same_version_installs_nothing(self):
        fake = FakePaseo(plugins=[entry()])
        code, lines, argv = fake.main()
        self.assertEqual(code, 0, lines)
        self.assertEqual([a for a in argv if a[1:3] in (["plugin", "install"], ["plugin", "update"])], [])
        self.assertIn("플러그인 같은 버전 — 건너뜀", lines)

    @unittest.expectedFailure
    def test_C41_other_version_reinstalls_once(self):
        fake = FakePaseo(plugins=[entry(version="0.0.1")])
        code, lines, argv = fake.main()
        self.assertEqual(code, 0, lines)
        self.assertEqual([a for a in argv if a[1:3] in (["plugin", "install"], ["plugin", "update"])],
                         [[str(fake.paseo), "plugin", "update", PLUGIN_ID]])
        self.assertIn(f"플러그인 재설치 0.0.1 → {VERSION}", lines)

    @unittest.expectedFailure
    def test_C41_enabled_without_error_exits_0(self):
        for error in (None, ""):
            fake = FakePaseo(plugins=[entry(error=error)])
            code, lines, _ = fake.main()
            self.assertEqual(code, 0, lines)
            self.assertIn("등록 확인 — nohdol-relay-dashboard 켜짐, 오류 없음", lines)

    @unittest.expectedFailure
    def test_C41_disabled_or_load_error_exits_1_with_error(self):
        cases = [(entry(enabled=False), "등록 확인 실패 — 꺼져 있음"),
                 (entry(error="Paseo 0.19.0과 호환되지 않음: plugin api 2"), "등록 확인 실패 — Paseo 0.19.0과 호환되지 않음: plugin api 2"),
                 ({"id": PLUGIN_ID, "version": VERSION}, None)]
        for item, line in cases:
            fake = FakePaseo(plugins=[item])
            code, lines, _ = fake.main()
            self.assertEqual(code, 1, (item, lines))
            if line:
                self.assertIn(line, lines)
            self.assertTrue(any(x.startswith("등록 확인 실패 — ") for x in lines), lines)

    @unittest.expectedFailure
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

    @unittest.expectedFailure
    def test_C30_section4_lists_relay_in_both_views(self):
        en = between((ROOT / "AGENTS.md").read_text(encoding="utf-8"), "## 4.", "## 5.")
        self.assertTrue(any("Cross-session exceptions" in line and "`relay/`" in line for line in en))
        ko = between((ROOT / "AGENTS.ko.md").read_text(encoding="utf-8"), "## 4.", "## 5.")
        self.assertTrue(any("`relay/`" in line for line in ko))

    @unittest.expectedFailure
    def test_C30_integration_readme_has_reference_detail(self):
        readme = HERE / "README.md"
        self.assertTrue(readme.exists(), "integration README.md")
        text = readme.read_text(encoding="utf-8")
        for word in ("harnessRoot", "repositories", "trustedLogins", "paseoCli", "confirmWord", "impactCheckedAt",
                     "freeText", "77", "69", "setup.py"):
            self.assertIn(word, text, word)

    @unittest.expectedFailure
    def test_C30_root_readme_one_link_line_only(self):
        text = (ROOT / "README.md").read_text(encoding="utf-8")
        links = [line for line in text.splitlines() if ".agents/integrations/relay-dashboard/README.md" in line]
        self.assertEqual(len(links), 1, links)
        for word in ("trustedLogins", "confirmWord", "impactCheckedAt", "pluginsEnabled"):
            self.assertNotIn(word, text, word)

    @unittest.expectedFailure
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
