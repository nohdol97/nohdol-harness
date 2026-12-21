"""gate-reminder.py 회귀 테스트 — 스펙 docs/specs/2026-07-22-gate-reminder-hook.md.

훅을 서브프로세스로 실행해 실계약(stdin JSON → exit code·stderr·상태 파일)을
검증한다 — 등록 래퍼와 동일한 경계에서 테스트해야 settings.json 계약과
어긋나지 않는다. CLAUDE_PROJECT_DIR을 임시 디렉토리로 주입해 실제
_workspace를 오염시키지 않는다.
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HOOK = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gate-reminder.py")
SID = "test-session-1"


def run_hook(mode, payload, project_dir):
    """payload: dict → stdin JSON, str → 원문 그대로(깨진 입력 테스트용)."""
    stdin = json.dumps(payload) if isinstance(payload, dict) else payload
    env = dict(os.environ, CLAUDE_PROJECT_DIR=project_dir)
    return subprocess.run(
        [sys.executable, HOOK, mode],
        input=stdin, capture_output=True, text=True, env=env, timeout=30,
    )


def state_path(project_dir, sid=SID):
    return os.path.join(project_dir, "_workspace", ".gate-reminder", sid)


def read_state(project_dir, sid=SID):
    try:
        with open(state_path(project_dir, sid), encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return None


def bash_event(command, sid=SID):
    return {"session_id": sid, "tool_name": "Bash", "tool_input": {"command": command}}


def edit_event(file_path, sid=SID, tool="Edit"):
    return {"session_id": sid, "tool_name": tool, "tool_input": {"file_path": file_path}}


def apply_patch_event(command, sid=SID):
    return {"session_id": sid, "tool_name": "apply_patch", "tool_input": {"command": command}}


class RecordTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    @unittest.skipUnless(os.name == "posix" and sys.version_info >= (3, 11), "POSIX shell and TOML")
    def test_registered_launchers(self):
        import tomllib
        from pathlib import Path

        root = Path(HOOK).parents[2]
        work = Path(self.dir)
        (work / ".agents").mkdir()
        (work / ".agents/hooks").symlink_to(Path(HOOK).parent)
        launcher = work / "python3"
        launcher.write_text('#!/bin/sh\necho "$@" >> calls\nexec "$REAL_PYTHON" "$@"\n')
        launcher.chmod(0o755)
        env = dict(os.environ, PATH=self.dir, REAL_PYTHON=sys.executable, CLAUDE_PROJECT_DIR=self.dir)
        for cli, config in [
            ("claude", json.loads((root / ".claude/settings.json").read_bytes())),
            ("codex", tomllib.loads((root / ".codex/config.toml").read_text(encoding="utf-8"))),
        ]:
            def invoke(event, payload, path=self.dir):
                command, = [h["command"] for group in config["hooks"][event]
                            for h in group["hooks"] if "gate-reminder.py" in h["command"]]
                return subprocess.run(["/bin/sh", "-c", command], input=json.dumps(payload),
                                      text=True, capture_output=True, timeout=30, cwd=work,
                                      env=dict(env, PATH=path)).returncode

            calls = work / "calls"
            calls.write_text("")
            self.assertEqual(invoke("PostToolUse", bash_event("kubectl get pods", cli)), 0)
            self.assertEqual(len(calls.read_text().splitlines()), 1)
            self.assertEqual(read_state(self.dir, cli), "diag")
            edit = edit_event("project/app/main.py", cli)
            self.assertEqual(invoke("PreToolUse", edit, "/nonexistent"), 0)
            self.assertEqual(invoke("PreToolUse", edit), 2)
            self.assertEqual(invoke("PreToolUse", edit), 0)


    def test_diag_command_arms_state(self):
        """R1: kubectl 등 진단 명령 → 상태 파일 'diag'."""
        r = run_hook("--record", bash_event("kubectl get pods -n live-editor"), self.dir)
        self.assertEqual(r.returncode, 0)
        self.assertEqual(read_state(self.dir), "diag")

    def test_more_diag_patterns(self):
        """R1: argocd·docker logs·journalctl·helm status도 무장한다."""
        for i, cmd in enumerate(["argocd app get live-editor", "docker logs api-1",
                                 "journalctl -u kubelet", "helm status web"]):
            sid = f"s-{i}"
            run_hook("--record", bash_event(cmd, sid=sid), self.dir)
            self.assertEqual(read_state(self.dir, sid), "diag", cmd)

    def test_utf8_payload_arms_under_a_cp949_locale(self):
        """R1·R4: 한글 Windows(cp949) 로케일에서도 원 바이트 UTF-8 입력을 판독한다.

        stdin이 로케일 코덱으로 디코딩되면 한글이 든 진단 명령이 판독 실패로
        fail-open되어 전환점을 놓친다(독립 검증 2026-11-27 C-05).
        """
        raw = json.dumps(bash_event("kubectl get pods  # 상태 확인 — 진단"),
                         ensure_ascii=False).encode("utf-8")
        env = dict(os.environ, CLAUDE_PROJECT_DIR=self.dir,
                   PYTHONIOENCODING="cp949", PYTHONUTF8="0")
        r = subprocess.run([sys.executable, HOOK, "--record"], input=raw,
                           capture_output=True, env=env, timeout=30)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(read_state(self.dir), "diag")

    def test_plain_command_does_not_arm(self):
        """R1: 비진단 명령은 상태를 만들지 않는다."""
        r = run_hook("--record", bash_event("ls -la && git status"), self.dir)
        self.assertEqual(r.returncode, 0)
        self.assertIsNone(read_state(self.dir))

    def test_record_does_not_rearm_after_reminded(self):
        """R1: reminded 상태를 diag로 되돌리지 않는다 — 세션당 1회."""
        os.makedirs(os.path.dirname(state_path(self.dir)), exist_ok=True)
        with open(state_path(self.dir), "w", encoding="utf-8") as f:
            f.write("reminded")
        run_hook("--record", bash_event("kubectl get pods"), self.dir)
        self.assertEqual(read_state(self.dir), "reminded")

    def test_malformed_stdin_fails_open(self):
        """R4: 깨진 JSON·빈 입력 → exit 0."""
        for payload in ("{not json", ""):
            r = run_hook("--record", payload, self.dir)
            self.assertEqual(r.returncode, 0, repr(payload))

    def test_stale_state_cleaned_on_record(self):
        """R5: 7일 초과 상태 파일은 record 시 정리되고, 신선한 파일은 남는다."""
        stale, fresh = state_path(self.dir, "old-session"), state_path(self.dir, "fresh-session")
        os.makedirs(os.path.dirname(stale), exist_ok=True)
        for p in (stale, fresh):
            with open(p, "w", encoding="utf-8") as f:
                f.write("diag")
        eight_days_ago = __import__("time").time() - 8 * 24 * 3600
        os.utime(stale, (eight_days_ago, eight_days_ago))
        run_hook("--record", bash_event("kubectl get pods"), self.dir)
        self.assertFalse(os.path.exists(stale))
        self.assertEqual(read_state(self.dir, "fresh-session"), "diag")


class CheckTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def arm(self):
        run_hook("--record", bash_event("kubectl get pods"), self.dir)

    def test_no_state_allows(self):
        """R3: 진단 이력 없는 세션 → 통과."""
        r = run_hook("--check", edit_event("/repo/src/app.py"), self.dir)
        self.assertEqual(r.returncode, 0)

    def test_armed_product_edit_blocks_once(self):
        """R2: diag 상태 + 제품 코드 경로 → exit 2 + 게이트 지시 + reminded 전이."""
        self.arm()
        r = run_hook("--check", edit_event("/repo/src/app.py"), self.dir)
        self.assertEqual(r.returncode, 2)
        self.assertIn("gate-reminder", r.stderr)
        self.assertIn("orchestrate", r.stderr)
        self.assertEqual(read_state(self.dir), "reminded")

    def test_second_check_allows(self):
        """R2: 차단은 세션당 1회 — 재시도는 통과."""
        self.arm()
        run_hook("--check", edit_event("/repo/src/app.py"), self.dir)
        r = run_hook("--check", edit_event("/repo/src/app.py"), self.dir)
        self.assertEqual(r.returncode, 0)

    def test_workspace_path_excluded(self):
        """R3: _workspace 리포트 쓰기는 통과하고 상태를 소모하지 않는다."""
        self.arm()
        r = run_hook("--check", edit_event("/repo/_workspace/job/phase1_report.md", tool="Write"), self.dir)
        self.assertEqual(r.returncode, 0)
        self.assertEqual(read_state(self.dir), "diag")

    def test_tmp_path_excluded(self):
        """R3: 시스템 임시 경로 쓰기는 통과하고 상태를 소모하지 않는다."""
        self.arm()
        r = run_hook("--check", edit_event("/tmp/claude-0/scratch/x.py", tool="Write"), self.dir)
        self.assertEqual(r.returncode, 0)
        self.assertEqual(read_state(self.dir), "diag")

    def test_codex_workspace_patch_excluded_without_consuming_state(self):
        """R3: Codex apply_patch.command의 _workspace 대상도 통과하고 diag를 유지한다."""
        self.arm()
        patch = "*** Begin Patch\n*** Add File: _workspace/job/report.md\n+report\n*** End Patch\n"
        r = run_hook("--check", apply_patch_event(patch), self.dir)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(read_state(self.dir), "diag")

    def test_codex_product_patch_blocks(self):
        """R2: Codex apply_patch.command의 제품 경로는 exit 2로 차단한다."""
        self.arm()
        patch = "*** Begin Patch\n*** Update File: src/app.py\n@@\n-old\n+new\n*** End Patch\n"
        r = run_hook("--check", apply_patch_event(patch), self.dir)
        self.assertEqual(r.returncode, 2)
        self.assertEqual(read_state(self.dir), "reminded")

    def test_codex_mixed_patch_blocks(self):
        """R2·R3: _workspace와 제품 경로가 섞인 patch는 제품 수정으로 차단한다."""
        self.arm()
        patch = (
            "*** Begin Patch\n"
            "*** Add File: _workspace/job/report.md\n+report\n"
            "*** Update File: src/app.py\n@@\n-old\n+new\n"
            "*** End Patch\n"
        )
        r = run_hook("--check", apply_patch_event(patch), self.dir)
        self.assertEqual(r.returncode, 2)
        self.assertEqual(read_state(self.dir), "reminded")

    def test_malformed_stdin_fails_open(self):
        """R4: 깨진 입력 → exit 0 (무장 상태여도 세션을 막지 않는다)."""
        self.arm()
        r = run_hook("--check", "{not json", self.dir)
        self.assertEqual(r.returncode, 0)

    def test_missing_session_id_fails_open(self):
        """R4: session_id 부재 → exit 0."""
        r = run_hook("--check", {"tool_name": "Edit", "tool_input": {"file_path": "/x.py"}}, self.dir)
        self.assertEqual(r.returncode, 0)


if __name__ == "__main__":
    unittest.main()
