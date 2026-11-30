#!/usr/bin/env python3
"""Install helper for the relay dashboard Paseo plugin (spec 2026-11-29-relay-dashboard R27, C39-C41).

Enables `pluginsEnabled`, installs this directory as a local Paseo plugin when absent, prints the
settings values to enter (harnessRoot, paseoCli) and the 「관제 저장소」 candidates — the `origin` of
the harness root and of each `project/*/` repository (R79) — and confirms the registration with
`paseo plugin ls --json`. It never removes or reinstalls the plugin (D46), never writes plugin
settings (D48) and never writes REGISTRY.md (D113: harness-install writes the section).
Exit codes: 0 registered, 1 registration/step failure, 3 unconfirmed, 64 usage error.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Callable, Mapping

sys.dont_write_bytecode = True  # no __pycache__ beside the plugin

PLUGIN_ID = "nohdol-relay-dashboard"
INSTALL_COMMAND: list[str] | None = None  # D21/U10: no confirmed official unattended install command
PLUGIN_DIR = Path(__file__).resolve().parent
STATUSES = ("running", "disabled", "failed")
FORMAT_UNKNOWN = "plugin ls 형식을 알 수 없음"
# The dashboard's shared/patterns.ts REPO (spec R75): owner/name or host/owner/name, held to the same fixture.
_HOST_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
REPO = re.compile(rf"(?:{_HOST_LABEL}(?:\.{_HOST_LABEL})+/)?(?!-)[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")
# server/config.ts ORIGIN_URL (R76): https://<host>/<owner>/<name>(.git) or git@<host>:<owner>/<name>(.git).
ORIGIN_URL = re.compile(r"(?:https://([^/\s]+)/|git@([^:/\s]+):)([^/\s]+/[^/\s]+?)(?:\.git)?")


class _UsageError(Exception):
    pass


class _Parser(argparse.ArgumentParser):
    def error(self, message: str) -> None:  # argparse would exit 2; the contract says 64
        raise _UsageError(message)


class _StepFailed(Exception):
    pass


def _kill_tree(argv: list[str]) -> object:
    return subprocess.run(argv, shell=False, capture_output=True, timeout=120)


def run(argv: list[str], env: Mapping[str, str], *, platform: str = sys.platform,
        popen: Callable[..., subprocess.Popen[bytes]] = subprocess.Popen,
        kill_tree: Callable[[list[str]], object] = _kill_tree) -> subprocess.CompletedProcess[str]:
    # T0 stub (#48): the win32 branch and the injected launcher/tree kill are spec R120 work, not yet implemented.
    if platform == "win32":
        raise NotImplementedError("C211")
    if popen is not subprocess.Popen or kill_tree is not _kill_tree:
        raise NotImplementedError("C210")
    return subprocess.run(argv, shell=False, capture_output=True, text=True, timeout=120, env=dict(env))


def _step(argv: list[str], env: Mapping[str, str]) -> str:
    try:
        done = run(argv, env)
    except (OSError, subprocess.SubprocessError) as exc:
        raise _StepFailed(f"{' '.join(argv)}: {exc}") from exc
    if done.returncode != 0:
        raise _StepFailed(f"{' '.join(argv)}: exit {done.returncode}: {done.stderr.strip()[-2000:]}")
    return done.stdout


def _listing(stdout: str) -> list[dict[str, Any]] | None:
    """The `plugin ls --json` array, or None when its shape is unknown."""
    try:
        items = json.loads(stdout)
    except ValueError:
        return None
    if not isinstance(items, list) or not all(isinstance(i, dict) for i in items):
        return None
    return items


def _own(items: list[dict[str, Any]]) -> dict[str, Any] | None:
    return next((i for i in items if i.get("id") == PLUGIN_ID), None)


def _well_formed(item: dict[str, Any]) -> bool:
    return isinstance(item.get("enabled"), bool) and item.get("status") in STATUSES


def _identity(item: dict[str, Any]) -> Any:
    installation = item.get("installation")
    return installation.get("identity") if isinstance(installation, dict) else None


def _same_source(item: dict[str, Any]) -> bool:
    identity = _identity(item)
    return (isinstance(identity, dict) and identity.get("kind") == "directory"
            and identity.get("path") == str(PLUGIN_DIR))


def _source(item: dict[str, Any]) -> str:
    identity = _identity(item)
    if isinstance(identity, dict):
        field = {"directory": "path", "git": "remote", "npm": "packageName"}.get(identity.get("kind"))
        if field and isinstance(identity.get(field), str):
            return f"{identity['kind']}:{identity[field]}"
    return "알 수 없음"


def _failure(items: list[dict[str, Any]] | None) -> str | None:
    """The registration failure reason in the spec's order, or None on success (D47)."""
    if items is None:
        return FORMAT_UNKNOWN
    item = _own(items)
    if item is None:
        return "목록에 없음"
    if not _well_formed(item):
        return FORMAT_UNKNOWN
    if item.get("error") not in (None, ""):
        return str(item["error"])
    if not item["enabled"]:
        return "꺼져 있음"
    if item["status"] != "running":
        return f"상태 {item['status']}"
    if not _same_source(item):
        return f"다른 출처에 설치됨: {_source(item)}"
    return None


def _enable_plugins(config_path: Path, paseo: str, environ: Mapping[str, str]) -> None:
    try:
        config = json.loads(config_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise _StepFailed(f"{config_path}: {exc}") from exc
    if not isinstance(config, dict):
        raise _StepFailed(f"{config_path}: not a JSON object")
    if config.get("pluginsEnabled") is True:
        print("pluginsEnabled 이미 켜짐")
        return
    config["pluginsEnabled"] = True
    tmp = config_path.with_name(config_path.name + ".relay-setup.tmp")
    try:
        mode = config_path.stat().st_mode & 0o777  # keep the user's mode (Paseo's file is 0600), not the umask
        tmp.write_text(json.dumps(config, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        os.chmod(tmp, mode)
        os.replace(tmp, config_path)
    except OSError as exc:
        raise _StepFailed(f"{config_path}: {exc}") from exc
    print("pluginsEnabled 켬")
    _step([paseo, "reload", "--json"], environ)


def origin_repo(url: str) -> str | None:
    """An origin URL as a repository (R76): owner/name on github.com (any case), else host/owner/name; None when the
    result is not REPO. No host filter (R79). TypeScript twin: server/config.ts originRepo."""
    m = ORIGIN_URL.fullmatch(url)
    if not m:
        return None
    host = m.group(1) or m.group(2)
    repo = m.group(3) if host.lower() == "github.com" else f"{host}/{m.group(3)}"
    return repo if REPO.fullmatch(repo) else None


def _origin_url(git_config: str) -> str | None:
    """`[remote "origin"]`'s `url` in a `.git/config`, or None."""
    in_origin = False
    for raw in git_config.split("\n"):
        line = raw.strip()
        if line.startswith("["):
            in_origin = re.fullmatch(r'\[remote\s+"origin"\]', line) is not None
        elif in_origin:
            m = re.fullmatch(r"url\s*=\s*(.*)", line, re.I)
            if m:
                return m.group(1).strip()
    return None


def _checkout_repo(path: Path) -> str | None:
    """The repository of a checkout whose `.git` is a directory, or None."""
    try:
        if not (path / ".git").is_dir():
            return None
        url = _origin_url((path / ".git" / "config").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return origin_repo(url) if url is not None else None


def _candidates(root: Path) -> list[tuple[str, str]]:
    """(repository, source) for the harness root, then `project/*/` in name order; each repository once (R79)."""
    found = [(_checkout_repo(root), "하네스 루트")]
    try:
        names = sorted(os.listdir(root / "project"))
    except OSError:
        names = []
    found += [(_checkout_repo(root / "project" / name), f"project/{name}") for name in names if not name.startswith(".")]
    seen: set[str] = set()
    out = []
    for repo, source in found:
        if repo is not None and repo.lower() not in seen:
            seen.add(repo.lower())
            out.append((repo, source))
    return out


def _paseo_cli(paseo: str, environ: Mapping[str, str]) -> str | None:
    if os.sep in paseo:
        return os.path.abspath(paseo)
    found = shutil.which(paseo, path=environ.get("PATH", ""))
    return os.path.abspath(found) if found else None


def main(argv: list[str] | None = None, *, platform: str = sys.platform,
         environ: Mapping[str, str] = os.environ) -> int:
    parser = _Parser(prog="setup.py", description="Install the relay dashboard Paseo plugin.")
    parser.add_argument("--paseo", default="paseo")
    parser.add_argument("--harness-root", default=str(PLUGIN_DIR.parents[2]))
    try:
        args = parser.parse_args(argv)
    except _UsageError as exc:
        print(f"{parser.format_usage().strip()}\nsetup.py: {exc}", file=sys.stderr)
        return 64
    paseo = args.paseo

    if platform != "darwin" and not platform.startswith("linux"):
        print("미확인 — 지원 안 되는 OS")
        return 3

    try:
        version = run([paseo, "--version"], environ)
        present = version.returncode == 0
    except (OSError, subprocess.SubprocessError):
        present = False
    if not present:
        if INSTALL_COMMAND is None:
            print("미확인 — 설치 방법 미확인")
            return 3
        try:
            _step(INSTALL_COMMAND, environ)
        except _StepFailed as exc:
            print(f"단계 실패 — {exc}", file=sys.stderr)
            return 1

    home = environ.get("PASEO_HOME") or os.path.join(environ.get("HOME", ""), ".paseo")
    ls = [paseo, "plugin", "ls", "--json"]
    try:
        _enable_plugins(Path(home) / "config.json", paseo, environ)
        items = _listing(_step(ls, environ))
        item = _own(items) if items is not None else None
        if items is not None and (item is None or _well_formed(item)):  # unknown shape: change nothing, ⑥ reports
            if item is None:
                print("플러그인 설치")
                _step([paseo, "plugin", "install", str(PLUGIN_DIR)], environ)
            elif _same_source(item):
                print("플러그인 같은 출처 — 건너뜀")
            else:
                print("플러그인 다른 출처 — 바꾸지 않음 (plugin remove는 플러그인 설정도 지움)")

        print(f"설정 입력 필요 — harnessRoot: {os.path.abspath(args.harness_root)}")
        candidates = _candidates(Path(os.path.abspath(args.harness_root)))
        for repo, source in candidates:
            print(f"관제 저장소 후보 — {repo} ({source})")
        if not candidates:
            print("관제 저장소 후보 없음")
        cli = _paseo_cli(paseo, environ)
        print(f"설정 입력 필요 — paseoCli: {cli}" if cli
              else "설정 입력 필요 — paseoCli: paseo 실행 파일의 절대 경로를 화면 설정에 입력")

        reason = _failure(_listing(_step(ls, environ)))
    except _StepFailed as exc:
        print(f"단계 실패 — {exc}", file=sys.stderr)
        return 1
    if reason is not None:
        print(f"등록 확인 실패 — {reason}")
        return 1
    print(f"등록 확인 — {PLUGIN_ID} 켜짐, 오류 없음")
    return 0


if __name__ == "__main__":
    # A Korean Windows console encodes stdout as cp949, which cannot hold U+2014: the first
    # 「미확인 — …」 line would crash with exit 1 and hide the contract code (spec
    # 2026-11-30-windows-site-fixes R7).
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (AttributeError, ValueError):
            pass
    sys.exit(main())
