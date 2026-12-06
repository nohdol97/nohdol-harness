#!/usr/bin/env python3
"""Epic body helper: tick one task, rewrite a body, or create an epic, with dashboard lint (spec 2026-12-06-epic-body-helper).

  epic-body.py tick <owner/repo>#<n> <TASK> [--pr <N>]
  epic-body.py set <owner/repo>#<n> --base <base-body-file> <body-file>
  epic-body.py create <owner/repo> --title <title> <body-file>

Exit: 0 ok, 64 usage, 65 lint problem / task not found / duplicate / not an issue, 69 lint did not run (set, create),
75 concurrent edit twice or stale --base, 1 gh failure or post-write mismatch. The last output line starts with `epic-body:`.
Not a hook; run it by hand or from a skill procedure.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPO_RE = re.compile(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")
REF_RE = re.compile(r"([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)#([0-9]+)")
# Ported from relay-dashboard/server/model.ts (checklistLines, CHECK_LINE, TASK_ID) with JavaScript semantics:
# JS `\s` and `trim()` use WS below (Python's `\s` adds \x1c-\x1f and \x85, lacks \ufeff); JS `.` excludes the four
# line terminators; JS splits lines on /\r?\n/ only.
WS = "\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
DOT = "[^\n\r\u2028\u2029]"
CHECK_LINE = re.compile(rf"[{WS}]*[-*] \[([ xX])\][{WS}]+({DOT}*)")
# JS matches an unset group's backreference as empty; Python fails it, hence the (?(1)\1) conditional.
TASK_ID = re.compile(rf"(\*\*)?([A-Z]+[0-9]+[a-z]?)(?(1)\1)(?=$|[{WS}:.,)—–-])[{WS}]*")
TASK_ARG = re.compile(r"[A-Z]+[0-9]+[a-z]?")
H2 = re.compile(rf"##[{WS}]")
H2_TASKS = re.compile(rf"##[{WS}]+태스크[{WS}]*")
GH_TIMEOUT, LINT_TIMEOUT = 30, 90


class Exit(Exception):
    def __init__(self, code, msg, out=False):
        self.code, self.msg, self.out = code, msg, out


def usage(msg):
    return Exit(64, f"epic-body: 사용법 오류 — {msg}")


def gh(args, check=True):
    try:
        r = subprocess.run(["gh", *args], capture_output=True, text=True, encoding="utf-8", timeout=GH_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise Exit(1, f"{e}\nepic-body: gh를 실행하지 못했다")
    if check and r.returncode != 0:
        raise Exit(1, f"{(r.stderr or r.stdout).strip()}\nepic-body: gh {' '.join(args[:2])} 실패")
    return r


def read_issue(repo, n):
    r = gh(["issue", "view", str(n), "-R", repo, "--json", "body,url"])
    try:
        data = json.loads(r.stdout)
        body, url = data["body"], data["url"]
    except (ValueError, KeyError, TypeError):
        raise Exit(1, f"epic-body: gh issue view 출력을 읽지 못했다 ({repo}#{n})")
    if "/issues/" not in url:
        raise Exit(65, f"epic-body: {repo}#{n}은 이슈가 아니다(PR 번호일 수 있다) — 쓰지 않았다")
    return body or ""


def run_lint(body, baseline):
    """Return (ran, exit_code, stdout, stderr). Ran = exit 0/65 and the last non-empty STDOUT line starts with `epic-lint:`
    (stderr, e.g. npm warnings, is never part of the verdict)."""
    dash = Path(os.environ.get("EPIC_BODY_DASHBOARD_DIR") or ROOT / ".agents/integrations/relay-dashboard")
    with tempfile.TemporaryDirectory() as td:
        bf = Path(td) / "body.md"
        bf.write_bytes(body.encode("utf-8"))
        cmd = ["npx", "--no-install", "tsx", "scripts/epic-lint.ts", str(bf)]
        if baseline is not None:
            lf = Path(td) / "live.md"
            lf.write_bytes(baseline.encode("utf-8"))
            cmd += ["--baseline", str(lf)]
        try:
            r = subprocess.run(cmd, cwd=dash, capture_output=True, text=True, encoding="utf-8", timeout=LINT_TIMEOUT)
        except (OSError, subprocess.TimeoutExpired) as e:
            return False, None, "", str(e)
    out = r.stdout.strip()
    last = out.splitlines()[-1] if out else ""
    ran = r.returncode in (0, 65) and last.startswith("epic-lint:")
    return ran, r.returncode, out, r.stderr.strip()


def lint_gate(body, baseline, strict):
    """Raise on lint problems; on lint not running raise 69 when strict, else warn on stderr."""
    ran, code, out, err = run_lint(body, baseline)
    if ran and code == 65:
        raise Exit(65, out + "\nepic-body: lint 문제가 있어 쓰지 않았다", out=True)
    if not ran:
        detail = f"{(out + chr(10) + err).strip()[-200:]}\n"
        if strict:
            raise Exit(69, f"{detail}epic-body: epic-lint가 돌지 않아 쓰지 않았다")
        print(f"{detail}epic-body: epic-lint가 돌지 않았다(체크박스 하나만 바꾸므로 계속한다)", file=sys.stderr)


def tick_body(body, task, pr):
    """Return the new body, or None when the task is already checked. Lines split like JS /\\r?\\n/; separators are kept."""
    parts = re.split(r"(\r?\n)", body)  # even index = line content, odd = its separator
    in_section, hits = False, []
    for i in range(0, len(parts), 2):
        line = parts[i]
        if H2.match(line):
            in_section = H2_TASKS.fullmatch(line) is not None
            continue
        if not in_section or not line.strip(WS):
            continue
        m = CHECK_LINE.fullmatch(line)
        if not m:
            continue
        idm = TASK_ID.match(m.group(2))
        if idm and idm.group(2) == task:
            hits.append((i, line, m))
    if not hits:
        raise Exit(65, f"epic-body: `## 태스크` 절에 {task} 줄이 없다 — 쓰지 않았다")
    if len(hits) > 1:
        raise Exit(65, f"epic-body: `## 태스크` 절에 {task} 줄이 {len(hits)}개다 — 쓰지 않았다")
    i, line, m = hits[0]
    if m.group(1) != " ":
        return None
    pos = m.start(1)
    new = line[:pos] + "x" + line[pos + 1:]
    if pr is not None and not re.search(rf"#{pr}(?![0-9])", new):
        new += f" — PR #{pr}"
    parts[i] = new
    return "".join(parts)


def norm(text):
    return "\n".join(l.rstrip() for l in text.replace("\r\n", "\n").split("\n")).rstrip()


def write_and_verify(repo, n, body):
    with tempfile.TemporaryDirectory() as td:
        f = Path(td) / "body.md"
        f.write_bytes(body.encode("utf-8"))
        gh(["issue", "edit", str(n), "-R", repo, "--body-file", str(f)])
    if norm(read_issue(repo, n)) != norm(body):
        raise Exit(1, f"epic-body: 쓴 뒤 다시 읽은 본문이 쓴 본문과 다르다 ({repo}#{n}) — 원격을 확인한다")


def edit_flow(repo, n, build, strict, base=None):
    """build(remote_body) -> new body or None (nothing to write). Re-reads before writing; one retry on concurrent edit.
    With `base` (set), the live body must equal it (norm) at the start of every attempt, else 75."""
    for attempt in (1, 2):
        before = read_issue(repo, n)
        if base is not None and norm(base) != norm(before):
            raise Exit(75, f"epic-body: --base가 지금 {repo}#{n} 본문과 다르다(그사이 누군가 고쳤다) — 쓰지 않았다. 본문을 다시 받아 고친 뒤 실행한다")
        new = build(before)
        if new is None:
            return None
        lint_gate(new, before, strict)
        if read_issue(repo, n) == before:
            write_and_verify(repo, n, new)
            return new
    raise Exit(75, f"epic-body: 읽는 사이 {repo}#{n}이 두 번 바뀌어 쓰지 않았다 — 잠시 뒤 다시 실행한다")


def parse_ref(s):
    m = REF_RE.fullmatch(s)
    if not m or int(m.group(2)) < 1:
        raise usage(f"`<owner/repo>#<n>` 형식이 아니다: {s!r}")
    return m.group(1), int(m.group(2))


def read_body_file(path):
    try:
        return Path(path).read_bytes().decode("utf-8")
    except (OSError, UnicodeDecodeError) as e:
        raise usage(f"본문 파일을 읽지 못했다: {path} ({e})")


def cmd_tick(a):
    pr = None
    if "--pr" in a:
        i = a.index("--pr")
        if i + 1 >= len(a) or not re.fullmatch(r"[1-9][0-9]*", a[i + 1]):
            raise usage("--pr 뒤에는 양의 정수가 필요하다")
        pr = int(a[i + 1])
        a = a[:i] + a[i + 2:]
    if len(a) != 2:
        raise usage("tick <owner/repo>#<n> <TASK> [--pr <N>]")
    repo, n = parse_ref(a[0])
    if not TASK_ARG.fullmatch(a[1]):
        raise usage(f"태스크 ID 형식이 아니다: {a[1]!r}")
    task = a[1]
    result = edit_flow(repo, n, lambda b: tick_body(b, task, pr), strict=False)
    if result is None:
        return f"epic-body: {repo}#{n} {task}는 이미 체크돼 있다 — 쓰지 않았다"
    return f"epic-body: {repo}#{n} {task} 체크 완료"


def cmd_set(a):
    if len(a) != 4 or a[1] != "--base":
        raise usage("set <owner/repo>#<n> --base <기준 본문 파일> <body-file>")
    repo, n = parse_ref(a[0])
    base = read_body_file(a[2])
    new = read_body_file(a[3])
    edit_flow(repo, n, lambda _b: new, strict=True, base=base)
    return f"epic-body: {repo}#{n} 본문을 다시 썼다"


def cmd_create(a):
    if len(a) != 4 or a[1] != "--title" or not a[2]:
        raise usage("create <owner/repo> --title <제목> <body-file>")
    repo, title = a[0], a[2]
    if not REPO_RE.fullmatch(repo):
        raise usage(f"저장소 형식이 아니다: {repo!r}")
    body = read_body_file(a[3])
    lint_gate(body, None, True)
    r = gh(["issue", "create", "-R", repo, "--title", title, "--body-file", str(Path(a[3]).resolve()), "--label", "epic"],
           check=False)
    if r.returncode != 0:
        err = (r.stderr or r.stdout).strip()
        hint = f"\n`epic` 라벨이 없는 것 같다 — `gh label create epic -R {repo}`로 만든 뒤 다시 실행한다" \
            if re.search(r"label", err, re.I) and re.search(r"not found|could not|does not exist", err, re.I) else ""
        raise Exit(1, f"{err}{hint}\nepic-body: gh issue create 실패", out=False)
    return f"{r.stdout.strip()}\nepic-body: 에픽을 만들었다"


def main(argv):
    if not argv or argv[0] not in ("tick", "set", "create"):
        raise usage("하위 명령은 tick | set | create")
    return {"tick": cmd_tick, "set": cmd_set, "create": cmd_create}[argv[0]](argv[1:])


if __name__ == "__main__":
    try:
        print(main(sys.argv[1:]))
    except Exit as e:
        print(e.msg, file=sys.stdout if e.out else sys.stderr)
        sys.exit(e.code)
