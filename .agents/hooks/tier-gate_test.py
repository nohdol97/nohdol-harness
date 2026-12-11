#!/usr/bin/env python3
"""tier-gate 훅 회귀 테스트 — 스펙 완료 기준 C1~C58.

스펙: docs/specs/2026-08-03-tier-gate-hook.md
결정: docs/adr/040-tier-gate-inversion-lightweight-ban.md, docs/adr/069-tier-gate-tier-model-mapping.md
"""
import contextlib
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # _common을 훅과 같은 방식으로 찾게 한다
_spec = importlib.util.spec_from_file_location(
    "tier_gate_hook", os.path.join(HERE, "tier-gate.py")
)
hook = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hook)

REPO = os.path.dirname(os.path.dirname(HERE))


def payload(subagent_type=None, model=None, tool_name="Agent", prompt="…", **extra):
    ti = {"prompt": prompt, "description": "…"}
    if subagent_type is not None:
        ti["subagent_type"] = subagent_type
    if model is not None:
        ti["model"] = model
    ti.update(extra)
    return json.dumps({"tool_name": tool_name, "tool_input": ti})


def codex_payload(agent_type=None, message="…", **extra):
    """Current Codex spawn_agent schema — do not reuse Claude field names."""
    ti = {"message": message}
    if agent_type is not None:
        ti["agent_type"] = agent_type
    ti.update(extra)
    return json.dumps({"tool_name": "spawn_agent", "tool_input": ti})


def run(raw, base=None, avail=(None, "")):
    """훅을 stdin 텍스트로 실행하고 (exit code, stderr)를 돌려준다.

    ③ 가용성 프로브는 실제 `claude`를 부르므로 기본은 「판정 불가」로 막아 둔다 —
    그 경로는 ③ 전용 시험(Availability·Probe)이 직접 고정한다.
    """
    err = io.StringIO()
    env = {"CLAUDE_PROJECT_DIR": base} if base else {}
    with mock.patch("sys.stdin", io.StringIO(raw)), \
         mock.patch.dict(os.environ, env), \
         mock.patch.object(hook, "probe", return_value=avail) as probed, \
         mock.patch.object(hook, "PROBE_DIR", os.path.join("_workspace", ".model-probe-absent")), \
         contextlib.redirect_stderr(err):
        rc = hook.main()
    run.probed = probed
    return rc, err.getvalue()


TIER_MODELS = ("- **design** — `fable` → 대체 `opus`\n"
               "- **implement** — `sonnet`\n"
               "- **explore** — `sonnet`\n")


@contextlib.contextmanager
def fixture(lightweight="- **haiku** — 최저가 등급\n", heading="## 경량 모델 (설명)",
            tier_models=None):
    """티어 선언 에이전트 2개(explore·design) + 「경량 모델」 절을 갖춘 임시 루트.

    판정 입력 둘을 여기서 통제한다 — 실제 저장소를 읽는 경로는 Wiring이 따로
    검증한다(하드코딩 금지: 목록도 티어도 파일에서 온다).
    """
    with tempfile.TemporaryDirectory() as d:
        agents = os.path.join(d, ".agents", "agents")
        os.makedirs(agents)
        for name, tier, extra in (("collector", "explore", ""), ("judge", "design", ""),
                                  ("builder", "implement", "review-tier: design\n")):
            with open(os.path.join(agents, name + ".md"), "w", encoding="utf-8") as f:
                f.write("---\nname: %s\ndescription: x\ntier: %s\n%s---\n본문\n"
                        % (name, tier, extra))
        body = "# 레지스트리\n\n## 설치처 프로필\n\n- **개인** — 설명\n\n"
        if lightweight is not None:
            body += "%s\n\n%s\n" % (heading, lightweight)
        if tier_models is not None:
            body += "## 등급 모델 (설명)\n\n%s\n" % tier_models
        with open(os.path.join(d, "REGISTRY.md"), "w", encoding="utf-8") as f:
            f.write(body)
        yield d


class Blocking(unittest.TestCase):
    def test_c1_lightweight_model_is_blocked(self):
        # C1 — 이 게이트의 존재 이유. 2026-08-03 실사례: 앞 방향의 훅이 미지정을
        # 막고 "골라 지정하라"고 지시하자 세션이 경량 모델로 재발행했다.
        with fixture() as d:
            rc, err = run(payload("collector", model="haiku"), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertIn("haiku", err)
        self.assertIn("explore", err)  # 티어를 알려야 무엇을 고를지 판단한다
        self.assertIn("9", err)        # §9 표를 가리켜야 한다

    def test_c2_full_model_id_matches_by_substring(self):
        # C2 — 목록은 등급 이름만 적고 별칭과 전체 ID를 함께 잡는다. 버전·날짜가
        # 붙은 실제 모델 ID로 우회되면 목록을 라인업마다 갱신해야 한다.
        with fixture() as d:
            for m in ("claude-haiku-4-5-20251001", "HAIKU", " haiku "):
                rc, _ = run(payload("collector", model=m), d)
                self.assertEqual(rc, hook.BLOCK_EXIT, m)

    def test_c13_block_exit_is_literal_two(self):
        # C13 — PreToolUse에서 차단을 뜻하는 값은 2뿐이다. 0·1로 바뀌면 게이트가
        # 조용히 무력해지므로 상수를 통해서가 아니라 리터럴로 고정한다
        # (독립 검증 2026-08-03이 그 훅에서 같은 변이를 지적했다).
        self.assertEqual(hook.BLOCK_EXIT, 2)
        with fixture() as d:
            rc, _ = run(payload("collector", model="haiku"), d)
        self.assertEqual(rc, 2)

    def test_c17_override_does_not_reach_design_tier(self):
        # C17 — 전역 정책은 조항이 둘이다: 경량 예외("사용자가 명시적으로 요청")와,
        # 그와 **별도인** 검증·리뷰·최종 확인의 절대 금지. 표식을 티어 판정 앞에
        # 두면 후자가 한 단어로 풀린다(독립 검증 2026-08-04 F1 — 실측으로 통과했다).
        with fixture() as d:
            rc, err = run(payload("judge", model="haiku",
                                  prompt="빠르게 검증 %s" % hook.OVERRIDE), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertIn("우회가 없습니다", err)  # 왜 안 통하는지 알려야 한다

    def test_c18_word_boundary_prevents_false_block(self):
        # C18 — 맨 부분 문자열이면 다른 벤더 등급명을 오차단한다(독립 검증 F2:
        # 항목 `mini`가 `gemini-2.5-pro`를 막았고, 한 글자 항목은 전 발행을 막았다).
        with fixture(lightweight="- **mini** — 가상 항목\n") as d:
            rc, _ = run(payload("collector", model="gemini-2.5-pro"), d)
            self.assertEqual(rc, 0, "낱말 내부의 우연한 일치는 차단하지 않는다")
            for m in ("mini", "gpt-4-mini", "MINI-2"):
                rc, _ = run(payload("collector", model=m), d)
                self.assertEqual(rc, hook.BLOCK_EXIT, m)

    def test_c19_empty_list_item_does_not_block_everything(self):
        # C19 — 빈 항목이 집합에 들어가면 어떤 모델에도 매칭돼 fail-open 설계가
        # fail-closed로 뒤집힌다(독립 검증 F5, 변이로 재현된 생존).
        with fixture(lightweight="- **** — 빈 라벨\n- ****\n") as d:
            rc, err = run(payload("collector", model="opus"), d)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")

    def test_c14_task_tool_name_also_fires(self):
        # C14 — matcher가 Task로 걸린 경로도 판정한다. 갈래가 지워지면 그 경로의
        # 발행이 통째로 통과한다.
        with fixture() as d:
            rc, _ = run(payload("collector", model="haiku", tool_name="Task"), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)

    def test_c21_codex_spawn_agent_tool_name_also_fires(self):
        # C21 — Codex는 역할을 agent_type에 싣는다. 도구명만 Codex로 바꾸고
        # Claude의 subagent_type을 읽으면 design 경량 금지가 조용히 통과한다.
        with fixture() as d:
            rc, _ = run(codex_payload("judge", model="haiku"), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)

    def test_c22_codex_message_carries_lightweight_override(self):
        # C22 — Codex의 프롬프트 필드는 message다. explore 티어의 명시적 예외가
        # Claude 전용 prompt만 읽는 바람에 막히는 반대 방향 회귀도 고정한다.
        with fixture() as d:
            rc, err = run(codex_payload(
                "collector", model="haiku", message="빠른 확인 %s" % hook.OVERRIDE), d)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")


    def test_c23_review_mode_takes_the_declared_review_tier(self):
        # C23 — infra-specialist는 작성 역할이라 `tier: implement`지만 team-review의
        # review mode에서는 design 티어 검증자다(infra-specialist.md 1·10절).
        # frontmatter 티어만 읽으면 `[light-ok]`가 그 검증을 경량으로 연다
        # (독립 검증 2026-11-27 C-06 — 실측 rc=0). 정의가 `review-tier`를
        # 선언하고 프롬프트가 review mode를 밝히면 그 티어로 판정한다.
        with fixture() as d:
            for prompt in ("[light-ok] REVIEW MODE: read-only manifest review",
                           "infra review mode — %s" % hook.OVERRIDE):
                rc, err = run(payload("builder", model="haiku", prompt=prompt), d)
                self.assertEqual(rc, hook.BLOCK_EXIT, prompt)
                self.assertIn("우회가 없습니다", err)
            rc, _ = run(codex_payload("builder", model="haiku",
                                      message="Review mode %s" % hook.OVERRIDE), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)

    def test_c23_review_mode_spelling_variants_are_recognized(self):
        # C23 — 표기 변형(하이픈·밑줄·붙여 쓰기, 대소문자)도 review mode다. 리터럴
        # "review mode"만 잡으면 `Review-Mode`로 쓴 검증 발행이 경량에 열린다
        # (독립 검증 2026-11-27 V-05 — 리터럴 변이가 생존했다).
        with fixture() as d:
            for prompt in ("Review-Mode: manifest diff %s" % hook.OVERRIDE,
                           "review_mode %s" % hook.OVERRIDE,
                           "%s REVIEWMODE" % hook.OVERRIDE):
                rc, err = run(payload("builder", model="haiku", prompt=prompt), d)
                self.assertEqual(rc, hook.BLOCK_EXIT, prompt)
                self.assertIn("우회가 없습니다", err)

    def test_c24_utf8_payload_decides_under_a_cp949_locale(self):
        # C24 — 한글 Windows(cp949) 로케일은 stdin도 cp949로 디코딩한다. 한글
        # 프롬프트가 깨져 JSON 판독이 실패하면 게이트가 fail-open으로 꺼진다
        # (독립 검증 2026-11-27 C-05 — UTF-8 rc=2, cp949 rc=0 실측). 훅 입력의
        # 생산자는 콘솔이 아니라 CLI(UTF-8)다. 실제 프로세스 경계에서 잰다.
        # ensure_ascii=False — CLI는 한글을 \u 이스케이프 없이 원 바이트로 보낸다.
        # 이스케이프된 ASCII 입력이면 로케일과 무관하게 초록이라 아무것도 못 잡는다.
        raw = json.dumps(json.loads(payload("judge", model="haiku", prompt="검증해줘 — 리뷰",
                                            description="한글 설명")),
                         ensure_ascii=False).encode("utf-8")
        with fixture() as d:
            for enc in ("utf-8", "cp949"):
                env = dict(os.environ, CLAUDE_PROJECT_DIR=d,
                           PYTHONIOENCODING=enc, PYTHONUTF8="0")
                r = subprocess.run([sys.executable, os.path.join(HERE, "tier-gate.py")],
                                   input=raw, capture_output=True, env=env, timeout=30)
                self.assertEqual(r.returncode, hook.BLOCK_EXIT, (enc, r.stderr))


class TierModels(unittest.TestCase):
    """ADR 069 — 「등급 모델」 절이 있으면 Claude 발행의 `model`이 티어 값과 맞아야 한다.

    근거(2026-12-01~05 이 설치처 세션 기록): 로스터 발행 68건 중 36건이 `model`을
    비워 세션 모델을 따라갔고, design 39건 중 18건이 최상위가 아닌 모델로 돌았다
    (직접 `opus` 지정 12건 포함). 문서 의무만으로는 지켜지지 않았다.
    """

    def test_c26_omitted_model_is_blocked_with_the_value_to_use(self):
        # C26 — 생략이 implement를 상위 모델로, design을 세션 모델로 보냈다.
        # 메시지가 정확한 값을 말해야 한다 — ADR 040의 실사례는 "골라 지정하라"는
        # 지시가 고를 여지를 줘서 경량 재발행을 유도했다.
        with fixture(tier_models=TIER_MODELS) as d:
            for agent, want in (("judge", "fable"), ("builder", "sonnet"),
                                ("collector", "sonnet")):
                rc, err = run(payload(agent), d)
                self.assertEqual(rc, hook.BLOCK_EXIT, agent)
                self.assertIn("`%s`" % want, err, agent)

    def test_c27_primary_model_passes_as_alias_or_full_id(self):
        with fixture(tier_models=TIER_MODELS) as d:
            for agent, m in (("judge", "fable"), ("judge", "claude-fable-5-2"),
                             ("judge", " FABLE "), ("builder", "sonnet"),
                             ("collector", "claude-sonnet-5-5")):
                rc, err = run(payload(agent, model=m), d)
                self.assertEqual((rc, err), (0, ""), (agent, m))

    def test_c28_wrong_tier_model_is_blocked(self):
        # C28 — 12건의 직접 `opus` 지정(design)과 implement에 상위 모델 지정.
        with fixture(tier_models=TIER_MODELS) as d:
            for agent, m in (("judge", "sonnet"), ("builder", "fable"),
                             ("builder", "opus"), ("collector", "inherit")):
                rc, err = run(payload(agent, model=m), d)
                self.assertEqual(rc, hook.BLOCK_EXIT, (agent, m))
                self.assertIn(m, err)

    def test_c29_fallback_needs_the_marker(self):
        # C29 — 사용자 결정(2026-12-05): fable을 못 쓸 때는 opus가 대체다. 표식 없이
        # 열어 두면 쓸 수 있는데도 opus로 빠지는 이번 원인이 그대로 남는다.
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(payload("judge", model="opus"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn(hook.FALLBACK, err)
            rc, err = run(payload("judge", model="claude-opus-5-5",
                                  prompt="fable 사용 한도 %s 검증" % hook.FALLBACK), d)
            self.assertEqual((rc, err), (0, ""))
            # 표식은 대체 목록에 있는 모델만 연다
            rc, _ = run(payload("judge", model="sonnet", prompt=hook.FALLBACK), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)

    def test_c30_review_mode_uses_the_review_tier_mapping(self):
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(payload("builder", model="sonnet", prompt="review mode: manifest"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn("`fable`", err)
            rc, err = run(payload("builder", model="fable", prompt="review mode: manifest"), d)
            self.assertEqual((rc, err), (0, ""))

    def test_c31_light_ok_reaches_non_design_tiers_only(self):
        # C31 — 사용자가 "빠르게/가볍게"를 요청한 일반 작업은 표 밖 모델도 쓴다(9절 예외).
        # design에는 닿지 않는다 — 그 티어는 표의 값만 허용된다.
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(payload("collector", model="haiku",
                                  prompt="빠른 확인 %s" % hook.OVERRIDE), d)
            self.assertEqual((rc, err), (0, ""))
            rc, _ = run(payload("judge", prompt="빠르게 %s" % hook.OVERRIDE), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)

    def test_c32_scope_limits_fail_open(self):
        # C32 — 표는 Claude Code 라인업이다. Codex spawn_agent·로스터 밖 타입·표에 없는
        # 티어·절 부재는 이 판정 밖이다(경량 금지만 그대로).
        with fixture(tier_models=TIER_MODELS) as d:
            self.assertEqual(run(codex_payload("judge"), d), (0, ""))
            self.assertEqual(run(payload("general-purpose"), d), (0, ""))
        with fixture(tier_models="- **design** — `fable`\n") as d:
            self.assertEqual(run(payload("builder"), d), (0, ""))
        with fixture() as d:
            self.assertEqual(run(payload("judge"), d), (0, ""))

    def test_c31_light_ok_lifts_the_mapping_only_off_design(self):
        # C31 — 표식이 등급 일치를 푸는 경로 자체를 고정한다(독립 검증 F2: `haiku`
        # 케이스는 경량 판정에서 먼저 통과해 이 분기를 지워도 초록이었다).
        with fixture(tier_models=TIER_MODELS) as d:
            for m in (None, "opus"):
                rc, err = run(payload("collector", model=m, prompt="빠르게 %s" % hook.OVERRIDE), d)
                self.assertEqual((rc, err), (0, ""), m)
            for m in ("sonnet", "opus"):
                rc, _ = run(payload("judge", model=m, prompt="빠르게 %s" % hook.OVERRIDE), d)
                self.assertEqual(rc, hook.BLOCK_EXIT, m)

    def test_c35_primary_needs_a_word_boundary_match(self):
        with fixture(tier_models=TIER_MODELS) as d:
            for m in ("notfable", "fabler", "sonnetx"):
                rc, _ = run(payload("judge" if "fable" in m else "builder", model=m), d)
                self.assertEqual(rc, hook.BLOCK_EXIT, m)

    def test_c36_message_names_the_value_and_the_fallback(self):
        # 생략 차단 메시지는 쓸 값(`model: "fable"`)과 대체 경로를 함께 말한다.
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(payload("judge"), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertIn('model: "fable"', err)
        self.assertIn("`opus`", err)
        self.assertIn(hook.FALLBACK, err)

    def test_c37_lightweight_ban_still_runs_first_with_the_section(self):
        # 절이 있어도 경량 금지가 먼저다. 대체 표식은 경량을 열지 못한다.
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(payload("collector", model="haiku"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn("경량", err)
            self.assertIn("`sonnet`", err)  # Claude 발행에는 표의 값을 알려 준다
            rc, _ = run(payload("judge", model="haiku",
                                prompt="%s %s" % (hook.FALLBACK, hook.OVERRIDE)), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)

    def test_c38_lightweight_message_outside_the_mapping_keeps_inherit_advice(self):
        # 독립 검증 F4 — Codex 발행이나 절이 없는 설치처에는 「등급 모델」 값이 없다.
        # 그 경로의 안내는 생략(=세션 모델 상속, 경량에 닿지 않음)이다.
        with fixture() as d:
            rc, err = run(payload("collector", model="haiku"), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertIn("상속", err)
        self.assertNotIn("「등급 모델」", err)
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(codex_payload("collector", model="haiku"), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertNotIn("「등급 모델」", err)

    def test_c39_review_tier_role_gets_a_review_mode_hint(self):
        # 독립 검증 F6 — `review mode`를 적지 않은 검증 발행은 implement 값(`sonnet`)을
        # 안내받는다. 정의가 review-tier를 선언하면 그 사실을 함께 알려 준다.
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(payload("builder", prompt="리뷰 모드로 매니페스트 검토"), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertIn("review mode", err)
        self.assertIn("`fable`", err)

    def test_c42_tier_name_case_does_not_open_the_gate(self):
        # 독립 검증 D2 — 정의가 `tier: Design`으로 적혀도 표의 `design`과 맞아야 한다.
        # 소문자화가 빠지면 표를 못 찾아 fail-open으로 통과한다.
        with fixture(tier_models=TIER_MODELS) as d:
            with open(os.path.join(d, ".agents", "agents", "capjudge.md"), "w", encoding="utf-8") as f:
                f.write("---\nname: capjudge\ndescription: x\ntier: Design\n---\n")
            rc, err = run(payload("capjudge"), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertIn("`fable`", err)

    def test_c43_a_role_line_wins_over_its_tier(self):
        # 2026-12-06 사용자 결정: architect 등 design은 fable, reviewer만 opus. 역할 줄은
        # 그 역할에만 닿고 같은 티어의 다른 역할은 티어 줄을 따른다.
        rows = TIER_MODELS + "- **judge** — `opus` → 대체 `fable`\n"
        with fixture(tier_models=rows) as d:
            self.assertEqual(run(payload("judge", model="opus"), d), (0, ""))
            rc, err = run(payload("judge", model="fable"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "opus"', err)
            rc, err = run(payload("judge", model="fable", prompt=hook.FALLBACK), d)
            self.assertEqual((rc, err), (0, ""))
            rc, err = run(payload("judge"), d)
            self.assertIn('model: "opus"', err)
            # 같은 design 티어의 다른 역할은 티어 줄(fable)을 따른다
            with open(os.path.join(d, ".agents", "agents", "planner.md"), "w", encoding="utf-8") as f:
                f.write("---\nname: planner\ndescription: x\ntier: design\n---\n")
            self.assertEqual(run(payload("planner", model="fable"), d), (0, ""))
            self.assertEqual(run(payload("planner", model="opus"), d)[0], hook.BLOCK_EXIT)

    def test_c45_review_mode_ignores_the_role_line(self):
        # 독립 검증 F3 — review mode가 티어를 design으로 바꾼 발행에 역할 줄을 적용하면
        # 검증 발행이 역할 줄의 (작성용) 모델로 통과한다. 작성 발행에만 역할 줄이 닿는다.
        rows = TIER_MODELS + "- **builder** — `opus`\n"
        with fixture(tier_models=rows) as d:
            self.assertEqual(run(payload("builder", model="opus", prompt="manifest 작성"), d), (0, ""))
            rc, err = run(payload("builder", model="opus", prompt="review mode: manifest"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "fable"', err)
            self.assertEqual(run(payload("builder", model="fable", prompt="review mode: manifest"), d), (0, ""))

    def test_c43_role_name_case_is_folded(self):
        # 독립 검증 D2 — 정의 파일 `Judge.md`·발행 `Judge`도 소문자 라벨 `judge` 줄을 쓴다.
        rows = TIER_MODELS + "- **judge** — `opus`\n"
        with fixture(tier_models=rows) as d:
            with open(os.path.join(d, ".agents", "agents", "Judge.md"), "w", encoding="utf-8") as f:
                f.write("---\nname: Judge\ndescription: x\ntier: design\n---\n")
            self.assertEqual(run(payload("Judge", model="opus"), d), (0, ""))

    def test_c44_a_role_line_does_not_open_the_lightweight_ban(self):
        # 역할 줄에 경량을 적어도 design 티어의 절대 금지는 그대로다(우회 없음).
        rows = TIER_MODELS + "- **judge** — `haiku`\n"
        with fixture(tier_models=rows) as d:
            rc, err = run(payload("judge", model="haiku", prompt=hook.OVERRIDE), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertIn("우회가 없습니다", err)

    def test_c33_task_tool_name_is_mapped_too(self):
        with fixture(tier_models=TIER_MODELS) as d:
            rc, _ = run(payload("judge", tool_name="Task"), d)
        self.assertEqual(rc, hook.BLOCK_EXIT)


class Passing(unittest.TestCase):
    def test_c3_unset_model_passes(self):
        # C3 — 「등급 모델」 절이 없는 설치처에서는 미지정이 통과한다(ADR 040 동작).
        # 미지정은 부모 세션 모델 상속이라 경량에 닿지 않는다. 절이 있으면 C26이 막는다.
        with fixture() as d:
            rc, err = run(payload("collector"), d)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")

    def test_c4_inherit_passes(self):
        # C4 — `inherit`는 상속 지시어라 미지정과 결과가 같다. 앞 방향에서는
        # 둘 다 차단이었으므로 이 케이스도 함께 뒤집힌다.
        with fixture() as d:
            for v in ("inherit", "Inherit", " INHERIT "):
                rc, err = run(payload("collector", model=v), d)
                self.assertEqual(rc, 0, v)
                self.assertEqual(err, "", v)

    def test_c5_non_lightweight_models_pass(self):
        # C5 — 「등급 모델」 절이 없으면 티어 적합성은 보지 않는다. 절이 있으면
        # C28이 다른 티어의 모델을 막는다(ADR 069).
        with fixture() as d:
            for m in ("opus", "sonnet", "claude-opus-5", "무엇이든"):
                rc, err = run(payload("collector", model=m), d)
                self.assertEqual(rc, 0, m)
                self.assertEqual(err, "", m)

    def test_c6_override_marker_passes(self):
        # C6 — §9 경량 금지의 유일한 예외(사용자가 명시적으로 "빠르게/가볍게"를
        # 요청)를 그대로 옮긴 우회다.
        with fixture() as d:
            rc, err = run(payload("collector", model="haiku",
                                  prompt="빠른 확인 %s" % hook.OVERRIDE), d)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")

    def test_c25_review_tier_needs_the_review_mode_marker(self):
        # C25 — `review-tier`는 review mode 발행에만 닿는다. 작성·진단 발행은
        # 선언된 implement 티어 그대로라 사용자 명시 예외가 계속 통한다.
        with fixture() as d:
            rc, err = run(payload("builder", model="haiku",
                                  prompt="manifest 작성 %s" % hook.OVERRIDE), d)
            self.assertEqual((rc, err), (0, ""))
            rc, err = run(payload("builder", model="haiku", prompt="manifest 작성"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn("implement", err)

    def test_c7_roster_external_type_passes(self):
        with fixture() as d:
            rc, err = run(payload("general-purpose", model="haiku"), d)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")

    def test_c8_missing_lightweight_section_passes(self):
        # C8 — 절을 안 채운 설치처에서는 발화하지 않는다(fail-open). 비용·품질
        # 규칙이지 3절 가드레일이 아니므로 판정 입력 부재로 작업을 막지 않는다.
        with fixture(lightweight=None) as d:
            rc, err = run(payload("collector", model="haiku"), d)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")

    def test_c9_other_tools_pass(self):
        with fixture() as d:
            rc, _ = run(payload("collector", model="haiku", tool_name="Bash"), d)
        self.assertEqual(rc, 0)

    def test_c10_malformed_stdin_fails_open(self):
        with fixture() as d:
            for raw in ("", "not json", "[]", '{"tool_input": null}'):
                rc, err = run(raw, d)
                self.assertEqual(rc, 0, raw)
                self.assertEqual(err, "", raw)

    def test_c11_unreadable_definitions_fail_open(self):
        with tempfile.TemporaryDirectory() as d:
            rc, err = run(payload("collector", model="haiku"), d)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")

    def test_c12_exception_fails_open(self):
        with fixture() as d:
            with mock.patch.object(hook, "read_tier", side_effect=RuntimeError):
                rc, err = run(payload("collector", model="haiku"), d)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")


class Availability(unittest.TestCase):
    """③ 주 모델 가용성(ADR 070) — 대체가 있는 줄에서만, 발행 전에 확인한다."""

    def test_c46_unavailable_primary_is_blocked_toward_the_fallback(self):
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(payload("judge", model="fable"), d,
                          avail=(False, "You've hit your Fable limit · resets 8pm"))
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertIn('model: "opus"', err)
        self.assertIn(hook.FALLBACK, err)
        self.assertIn("hit your Fable limit", err)  # 사유를 그대로 전한다

    def test_c47_available_or_undecided_primary_passes(self):
        with fixture(tier_models=TIER_MODELS) as d:
            for avail in ((True, ""), (None, "")):
                rc, err = run(payload("judge", model="fable"), d, avail=avail)
                self.assertEqual((rc, err), (0, ""), avail)
                run.probed.assert_called_once_with("fable")

    def test_c48_fallback_is_refused_while_the_primary_answers(self):
        prompt = "이어서 설계 %s" % hook.FALLBACK
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(payload("judge", model="opus", prompt=prompt), d, avail=(True, ""))
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "fable"', err)
            for avail in ((False, "limit"), (None, "")):
                rc, err = run(payload("judge", model="opus", prompt=prompt), d, avail=avail)
                self.assertEqual((rc, err), (0, ""), avail)

    def test_c48_continuation_ignores_a_fresh_available_cache(self):
        # 작업 중 한도(ADR 070 결정 6): 3분 안에 「씀」으로 기록된 직후 한도로 끊긴
        # 발행을 대체로 이어서 하면, 그 캐시를 믿지 않고 새로 확인해야 통과한다.
        prompt = "이어서 설계 %s" % hook.FALLBACK
        with fixture(tier_models=TIER_MODELS) as d:
            path = os.path.join(d, hook.PROBE_DIR, "fable.json")
            os.makedirs(os.path.dirname(path))
            with open(path, "w", encoding="utf-8") as f:
                json.dump({"checked_at": hook.time.time() - 30, "available": True}, f)
            err = io.StringIO()
            with mock.patch("sys.stdin", io.StringIO(payload("judge", model="opus", prompt=prompt))), \
                 mock.patch.dict(os.environ, {"CLAUDE_PROJECT_DIR": d}), \
                 mock.patch.object(hook, "probe", return_value=(False, "limit")) as p, \
                 contextlib.redirect_stderr(err):
                rc = hook.main()
            self.assertEqual((rc, err.getvalue()), (0, ""))
            p.assert_called_once_with("fable")

    def test_c49_lines_without_a_fallback_never_probe(self):
        with fixture(tier_models=TIER_MODELS) as d:
            rc, err = run(payload("collector", model="sonnet"), d, avail=(False, "x"))
        self.assertEqual((rc, err), (0, ""))
        run.probed.assert_not_called()

    def test_c50_cache_trust_rules(self):
        with fixture(tier_models=TIER_MODELS) as d:
            os.makedirs(os.path.join(d, "_workspace"))
            path = os.path.join(d, hook.PROBE_DIR, "fable.json")

            def put(available, age):
                os.makedirs(os.path.dirname(path), exist_ok=True)
                with open(path, "w", encoding="utf-8") as f:
                    json.dump({"checked_at": hook.time.time() - age,
                               "available": available, "message": "cached"}, f)

            def check(trust, want_probe, probe_result=(None, "")):
                with mock.patch.object(hook, "probe", return_value=probe_result) as p:
                    got = hook.availability(d, "fable", trust)
                self.assertEqual(p.called, want_probe, (trust, got))
                return got

            put(False, 60)                       # 신선한 「못 씀」은 양쪽 다 믿는다
            self.assertEqual(check(True, False), (False, "cached"))
            self.assertEqual(check(False, False), (False, "cached"))
            put(True, 60)                        # 「씀」은 주 모델 발행만 믿는다
            self.assertEqual(check(True, False), (True, ""))
            check(False, True)                   # 대체 발행은 새로 확인
            put(True, hook.PROBE_TTL_AVAILABLE + 1)
            check(True, True)                    # 만료
            put(False, hook.PROBE_TTL_UNAVAILABLE + 1)
            check(True, True)
            put(False, -60)                      # 미래 시각 = 만료(시계 역행)
            check(True, True)
            os.remove(path)
            check(True, True, (None, ""))        # 판정 불가는 기록하지 않는다
            self.assertFalse(os.path.exists(path))
            check(True, True, (False, "limit"))  # 판정은 기록한다
            with open(path, encoding="utf-8") as f:
                self.assertIs(json.load(f)["available"], False)

    def test_c50_no_workspace_means_no_cache_write(self):
        with tempfile.TemporaryDirectory() as d:
            with mock.patch.object(hook, "probe", return_value=(False, "x")):
                hook.availability(d, "fable", True)
            self.assertFalse(os.path.exists(os.path.join(d, "_workspace")))


class Probe(unittest.TestCase):
    """C51 — 프로브 판정. 실제 `claude`는 부르지 않는다(subprocess를 대신한다)."""

    def result(self, stdout, exc=None):
        done = subprocess.CompletedProcess([], 1, stdout=stdout, stderr="")
        with mock.patch.object(hook.shutil, "which", return_value="/bin/claude"), \
             mock.patch.object(hook.subprocess, "run",
                               side_effect=exc, return_value=done) as r:
            got = hook.probe("fable")
        return got, r

    def test_c51_classification(self):
        ok = json.dumps({"is_error": False, "result": "OK"})
        limit = json.dumps({"is_error": True, "api_error_status": 429,
                            "result": "You've hit your Fable limit · resets 8pm"})
        busy = json.dumps({"is_error": True, "api_error_status": 529, "result": "Overloaded"})
        typo = json.dumps({"is_error": True, "api_error_status": 404, "result": "issue"})
        self.assertEqual(self.result(ok)[0], (True, ""))
        self.assertEqual(self.result(limit)[0], (False, "You've hit your Fable limit · resets 8pm"))
        self.assertIs(self.result(busy)[0][0], False)
        billed = json.dumps({"is_error": True, "api_error_status": 429, "result":
                             "You've hit your Fable limit · resets 8pm. Switch to another model, "
                             "or manage usage credits at https://claude.ai/settings/usage?x=1, to continue."})
        self.assertNotIn("http", self.result(billed)[0][1])  # 결제 링크는 옮기지 않는다
        self.assertIn("resets 8pm", self.result(billed)[0][1])
        long = json.dumps({"is_error": True, "api_error_status": 429, "result": "x" * 40000})
        t0 = hook.time.time()
        self.assertIs(self.result(long)[0][0], False)
        self.assertLess(hook.time.time() - t0, 1.0)  # 긴 오류문도 정규식 전에 자른다
        for out in (typo, "", "not json", "[]"):
            self.assertEqual(self.result(out)[0], (None, ""), out)
        self.assertEqual(self.result("", subprocess.TimeoutExpired("c", 1))[0], (None, ""))

    def test_c51_probe_is_minimal_and_outside_the_repo(self):
        (_, r) = self.result(json.dumps({"is_error": False}))
        args, kwargs = r.call_args
        cmd = args[0]
        for flag in ("--setting-sources", "--strict-mcp-config", "--system-prompt",
                     "--tools", "--no-session-persistence", "--max-turns"):
            self.assertIn(flag, cmd)
        self.assertEqual(cmd[cmd.index("--setting-sources") + 1], "")
        self.assertEqual(cmd[cmd.index("--tools") + 1], "")
        self.assertEqual(cmd[cmd.index("--model") + 1], "fable")
        self.assertEqual(kwargs["cwd"], tempfile.gettempdir())
        self.assertEqual(kwargs["timeout"], hook.PROBE_TIMEOUT)
        self.assertEqual(hook.PROBE_TIMEOUT, 20)  # 훅 자체 한도 안에서 끝나야 한다
        self.assertEqual((hook.PROBE_TTL_AVAILABLE, hook.PROBE_TTL_UNAVAILABLE), (180, 600))  # R24
        self.assertIs(kwargs["stdin"], subprocess.DEVNULL)  # 훅의 stdin을 빼앗지 않는다

    def test_c51_no_cli_or_odd_name_is_undecided(self):
        with mock.patch.object(hook.shutil, "which", return_value=None):
            self.assertEqual(hook.probe("fable"), (None, ""))
        with mock.patch.object(hook.subprocess, "run") as r:
            self.assertEqual(hook.probe("fable; rm -rf"), (None, ""))
            r.assert_not_called()


class Wiring(unittest.TestCase):
    """판정 입력 둘 다 실제 저장소에서 읽힌다 — 어느 쪽도 하드코딩이 아니다."""

    def test_tier_comes_from_real_definitions(self):
        self.assertEqual(hook.read_tier(REPO, "explorer"), "explore")
        self.assertEqual(hook.read_tier(REPO, "reviewer"), "design")
        self.assertIsNone(hook.read_tier(REPO, "general-purpose"))
        self.assertIsNone(hook.read_tier(REPO, "../../etc/passwd"))

    def test_infra_specialist_declares_design_review_tier(self):
        # C23의 판정 입력도 실제 정의에서 온다 — 코드에 에이전트 이름이 없다.
        self.assertEqual(hook.read_tier(REPO, "infra-specialist"), "implement")
        self.assertEqual(hook.read_tier(REPO, "infra-specialist", "review-tier"), "design")
        self.assertIsNone(hook.read_tier(REPO, "implementer", "review-tier"))

    def test_lightweight_list_comes_from_real_registry(self):
        # REGISTRY.md는 미추적이라 설치처마다 다르다. 목록의 내용이 아니라
        # **판독이 성립하는지**를 본다 — 이 설치처는 절을 채워 두었다.
        names = hook.read_lightweight_models(REPO)
        self.assertTrue(names, "이 설치처의 REGISTRY.md에 「경량 모델」 절이 필요하다")
        self.assertTrue(all(n == n.lower() for n in names))

    def test_tier_models_come_from_real_registry(self):
        # ADR 069 — 이 설치처는 「등급 모델」 절을 채웠다. design의 주 모델이 있어야 한다.
        models = hook.read_tier_models(REPO)
        self.assertIn("design", models)
        for role in ("reviewer", "architect"):
            want = models.get(role, models["design"])[0]  # 역할 줄이 있으면 그 값(ADR 069 개정)
            rc, _ = run(payload(role), REPO)
            self.assertEqual(rc, hook.BLOCK_EXIT, role)
            rc, err = run(payload(role, model=want), REPO)
            self.assertEqual((rc, err), (0, ""), role)

    def test_real_registry_blocks_a_listed_model(self):
        listed = sorted(hook.read_lightweight_models(REPO))[0]
        rc, err = run(payload("explorer", model=listed), REPO)
        self.assertEqual(rc, hook.BLOCK_EXIT)
        self.assertIn(listed, err)


class PrecisionEdit(unittest.TestCase):
    """R25 (ADR 073) — `[precision-edit]` 표식이 있는 implement 발행은 `precision-edit` 줄로 판정한다."""

    ROWS = TIER_MODELS + "- **precision-edit** — `opus` → 대체 `fable`\n"

    def test_c52_marked_implement_dispatch_uses_the_precision_edit_line(self):
        with fixture(tier_models=self.ROWS) as d:
            self.assertEqual(run(payload("builder", model="opus", prompt="[precision-edit] AGENTS.md"), d), (0, ""))
            rc, err = run(payload("builder", model="sonnet", prompt="[precision-edit] AGENTS.md"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "opus"', err)
            self.assertIn("precision-edit` 줄로 판정했습니다", err)  # 어느 줄로 판정했는지 밝힌다
            rc, err = run(payload("builder", prompt="[precision-edit] AGENTS.md"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "opus"', err)

    def test_c53_unmarked_implement_follows_the_tier_line_and_hints_the_marker(self):
        with fixture(tier_models=self.ROWS) as d:
            self.assertEqual(run(payload("builder", model="sonnet"), d), (0, ""))
            rc, err = run(payload("builder", model="opus"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "sonnet"', err)
            self.assertIn(hook.PRECISION_EDIT, err)
            rc, err = run(payload("builder", model="fable"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertNotIn(hook.PRECISION_EDIT, err)
            # 폐기된 표식 `[harness-edit]`(ADR 073 개정 전)는 표식으로 읽지 않는다 — 별칭을 두지 않는다
            rc, err = run(payload("builder", model="opus", prompt="[harness-edit] AGENTS.md"), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "sonnet"', err)

    def test_c54_marker_does_not_reach_other_tiers_or_review_mode(self):
        with fixture(tier_models=self.ROWS) as d:
            self.assertEqual(run(payload("collector", model="opus", prompt=hook.PRECISION_EDIT), d)[0],
                             hook.BLOCK_EXIT)
            self.assertEqual(run(payload("judge", model="fable", prompt=hook.PRECISION_EDIT), d), (0, ""))
            self.assertEqual(run(payload("judge", model="opus", prompt=hook.PRECISION_EDIT), d)[0],
                             hook.BLOCK_EXIT)
            rc, err = run(payload("builder", model="opus", prompt="review mode " + hook.PRECISION_EDIT), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "fable"', err)
            self.assertEqual(run(payload("builder", model="fable", prompt="review mode " + hook.PRECISION_EDIT), d),
                             (0, ""))
            # review-tier가 같은 implement여도 review mode 발행에는 닿지 않는다(R14·R22와 같은 규칙)
            with open(os.path.join(d, ".agents", "agents", "fixer.md"), "w", encoding="utf-8") as f:
                f.write("---\nname: fixer\ndescription: x\ntier: implement\nreview-tier: implement\n---\n")
            self.assertEqual(run(payload("fixer", model="opus", prompt="review mode " + hook.PRECISION_EDIT), d)[0],
                             hook.BLOCK_EXIT)
            self.assertEqual(run(payload("fixer", model="opus", prompt=hook.PRECISION_EDIT), d), (0, ""))

    def test_c55_marker_without_a_line_changes_nothing(self):
        with fixture(tier_models=TIER_MODELS) as d:
            self.assertEqual(run(payload("builder", model="sonnet", prompt=hook.PRECISION_EDIT), d), (0, ""))
            rc, err = run(payload("builder", model="opus", prompt=hook.PRECISION_EDIT), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertNotIn("줄로 판정했습니다", err)  # 줄이 없으면 그 줄로 판정했다고 말하지 않는다

    def test_c56_marker_does_not_open_the_lightweight_ban_or_codex(self):
        with fixture(tier_models=self.ROWS) as d:
            rc, err = run(payload("builder", model="haiku", prompt=hook.PRECISION_EDIT), d)
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn("haiku", err)
            self.assertEqual(run(codex_payload("builder", message=hook.PRECISION_EDIT), d), (0, ""))

    def test_c58_marked_dispatch_probes_the_precision_edit_primary(self):
        with fixture(tier_models=self.ROWS) as d:
            rc, err = run(payload("builder", model="opus", prompt=hook.PRECISION_EDIT), d,
                          avail=(False, "You've hit your Opus limit"))
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "fable"', err)
            self.assertIn(hook.FALLBACK, err)
            run.probed.assert_called_with("opus")
            rc, err = run(payload("builder", model="fable", prompt=hook.PRECISION_EDIT + " " + hook.FALLBACK), d,
                          avail=(True, ""))
            self.assertEqual(rc, hook.BLOCK_EXIT)
            self.assertIn('model: "opus"', err)
            run.probed.assert_called_with("opus")

    def test_c57_precision_edit_fallback_needs_the_fallback_marker(self):
        with fixture(tier_models=self.ROWS) as d:
            self.assertEqual(run(payload("builder", model="fable", prompt=hook.PRECISION_EDIT), d)[0],
                             hook.BLOCK_EXIT)
            self.assertEqual(run(payload("builder", model="fable",
                                         prompt=hook.PRECISION_EDIT + " " + hook.FALLBACK), d), (0, ""))


if __name__ == "__main__":
    unittest.main(verbosity=2)
