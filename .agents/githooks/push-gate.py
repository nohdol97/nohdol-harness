#!/usr/bin/env python3
"""push-gate — 사내 설치처의 루트 하네스 저장소에서 나가는 push를 막는다(루트 AGENTS.md §5).

pre-push shim이 저장소 최상위를 cwd로 실행한다. push하는 저장소의 주 worktree(연결 worktree면
공통 git 디렉토리의 주인 — 미추적 REGISTRY.md는 거기에만 있다)에
`.agents/githooks/`와 `REGISTRY.md`가 둘 다 있고 「설치처 프로필」이 `사내`면 65,
그 밖에는 모두 0이다(스펙 docs/specs/2026-11-30-windows-site-fixes.md R2).

프로필은 이 스크립트가 놓인 체크아웃이 아니라 **push하는 저장소**의 REGISTRY.md에서
읽는다 — 전역 core.hooksPath가 다른(낡은) 체크아웃을 가리켜도 지금 push하는 루트를
판정하기 위해서다. 실수를 막는 장치이지 의도를 막지 않는다(`--no-verify`는 건너뛴다).
어떤 판독 실패도 통과다(fail-open — tdd-gate R4와 같은 이유: 게이트 손상이 기계 전역의
push를 막으면 안 된다).

회귀 테스트: .agents/githooks/push-gate_test.py
"""
import os
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))), "hooks"))
try:
    from _common import read_install_profile, utf8_stdio
except Exception:
    read_install_profile = None

    def utf8_stdio():
        pass

EX_BLOCK = 65


def harness_checkout():
    """The main worktree of the repository being pushed. REGISTRY.md is untracked, so it lives only
    there — a linked worktree of the root (an isolated agent dispatch) must resolve to it too."""
    r = subprocess.run(["git", "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"],
                       capture_output=True, timeout=15, encoding="utf-8", errors="replace")
    lines = r.stdout.splitlines() if r.returncode == 0 else []
    if len(lines) != 2:
        return None
    top, common = lines
    return os.path.dirname(common) if os.path.basename(common) == ".git" else top


def main():
    utf8_stdio()
    top = harness_checkout()
    if not top or read_install_profile is None:
        return 0
    if not (os.path.isdir(os.path.join(top, ".agents", "githooks"))
            and os.path.isfile(os.path.join(top, "REGISTRY.md"))):
        return 0
    if read_install_profile(top) != "사내":
        return 0
    print("push 차단 — 이 저장소는 사내 설치처의 루트 하네스입니다(REGISTRY.md 「설치처 프로필」 = 사내).\n"
          "루트 AGENTS.md §5: 사내 프로필은 추적 루트 파일의 수정·커밋·푸시를 하지 않고, 개선은\n"
          "_workspace/harness-updates.md에 대기 항목으로 남깁니다. 서브프로젝트 push라면 그 저장소에서\n"
          "실행됐는지(cd 실패 뒤 ; 로 이어진 명령) 확인하세요.", file=sys.stderr)
    return EX_BLOCK


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        sys.exit(0)
