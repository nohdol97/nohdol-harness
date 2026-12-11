#!/usr/bin/env python3
"""tier-gate — 서브에이전트 발행에서 §9 티어→모델 규칙을 강제 (PreToolUse).

판정은 둘이다.

① **경량 금지**(ADR 040) — 티어가 선언된 역할을 REGISTRY.md 「경량 모델」 절이
   나열한 등급으로 발행하면 차단한다. 모든 도구(Claude Agent·Task, Codex
   spawn_agent)에 걸린다.
② **등급 모델 일치**(ADR 069, ADR 040의 「미지정 통과」를 대체) — REGISTRY.md
   「등급 모델」 절이 그 티어(또는 그 역할 이름 — 역할 줄이 티어 줄보다 먼저)의 값을
   적어 두었으면, Claude `Agent`·`Task` 발행의 `model`이 **주 모델**과 맞아야 한다. 생략·다른 모델은 차단하고, 메시지가
   쓸 값을 정확히 말한다. 대체 모델(주 모델을 쓸 수 없을 때 — 사용 한도·발행
   실패 — ③이 정한다)은 발행 프롬프트에 `[fallback-ok]`가 있을 때만 통과한다.
③ **주 모델 가용성**(ADR 070) — ②의 줄에 대체 모델이 있으면, 발행을 열기 전에
   주 모델을 짧은 `claude -p` 프로브로 확인한다. 주 모델이 사용 한도·과부하
   (HTTP 429·529)면 주 모델 발행을 막고 대체 모델 + `[fallback-ok]`로 **바로**
   다시 발행하라고 적는다. 거꾸로 `[fallback-ok]` 발행인데 주 모델이 응답하면
   막고 주 모델로 돌려보낸다 — 대체는 주 모델을 정말 못 쓸 때만이다.

왜 ②를 더했나 — ADR 040은 "생략은 세션 모델 상속이라 경량에 닿지 않는다"며
생략을 통과시키고 티어 적합성은 문서 규칙에 돌려줬다. 실측(2026-12-01~05,
이 설치처): 로스터 발행 68건 중 36건이 생략이었고, implement 14건이 상위
모델을 상속했으며, design 39건 중 18건이 최상위가 아닌 모델로 돌았다(직접
`opus` 지정 12건). 문서 의무는 지켜지지 않았다.

왜 ADR 037의 실패(생략 차단이 경량 재발행을 유도)가 되풀이되지 않나 — 037은
"9절 표를 읽고 골라 지정하라"고 해서 **고를 여지**를 줬다. ②는 표의 값을
메시지에 그대로 적고 그 값 말고는 통과시키지 않는다. 판정 입력이 이름을
쥐므로 고르는 단계가 없다.

**모델명은 이 코드에 없다**(ADR 005 탈모델명). 판정 입력은 REGISTRY.md(미추적
설치처 데이터)이며, 절이 없으면 해당 판정이 발화하지 않는다(fail-open).
②가 Claude 도구에만 걸리는 이유: 표는 이 설치처 Claude Code 라인업의 이름이고,
Codex는 다른 라인업이다. Codex의 등급 맞춤은 문서 규칙에 남는다.

우회 표식 둘:
  · `[light-ok]` — 사용자가 명시적으로 "빠르게/가볍게"를 요청한 뒤에만 붙인다.
    경량 금지와 등급 일치 둘 다 풀지만 **design 티어에는 닿지 않는다** — 전역
    정책은 예외와 별도로 검증·리뷰·최종 확인의 경량 사용을 절대 금지한다.
  · `[fallback-ok]` — 주 모델을 쓸 수 없을 때. 「등급 모델」이 그 티어의 대체로
    적어 둔 모델만 연다.

작성 역할이 검증 모드를 겸하는 정의(`review-tier` 키 — infra-specialist의
review mode)는 발행 프롬프트가 review mode를 밝히면 그 티어로 판정한다.
implement 티어 작성 발행의 프롬프트에 `[precision-edit]`가 있으면 「등급 모델」의
`precision-edit` 줄(있을 때만)이 역할·티어 줄 대신 ②·③을 정한다(ADR 073).
로스터 밖 타입, 판독 실패, 절 부재, 내부 예외는 전부 통과한다(fail-open —
비용·품질 규칙이지 3절 가드레일이 아니다).

추론 등급은 이 훅의 대상이 아니다 — Claude Code의 Agent 도구는 `effort`
파라미터를 노출하지 않으며(실측 2026-08-03), 서브에이전트는 부모 세션의
등급을 상속한다.

왜 ③을 더했나 — 실측(2026-12-06): Fable 한도 상태에서 architect를 `fable`로
발행하면 서브에이전트가 열린 뒤 "Agent terminated early due to an API error:
You've hit your Fable limit"(HTTP 429)로 끝났다. 세션은 그 실패를 보고서야
대체로 넘어가고, 표식만으로는 "정말 못 쓰는가"가 확인되지 않았다. 같은 한도
상태의 프로브는 2초, 입력 561토큰, 비용 0으로 같은 429를 돌려줬다. 프로브는
설정·MCP·CLAUDE.md를 싣지 않게 연다(`--setting-sources ""`, 시스템 프롬프트
교체, 임시 디렉토리 cwd) — 기본 실행은 입력 2.6만 토큰이었다. `--bare`는
OAuth를 쓰지 못해 "Not logged in"으로 끝났다(실측). 판정이 서지 않는 결과
(CLI 부재·시간 초과·404 등)는 아무것도 정하지 않고 통과한다(fail-open).

스펙: docs/specs/2026-08-03-tier-gate-hook.md
결정: docs/adr/073-harness-edit-implement-model.md, docs/adr/070-tier-gate-primary-availability-probe.md, docs/adr/069-tier-gate-tier-model-mapping.md, docs/adr/040-tier-gate-inversion-lightweight-ban.md
회귀 테스트: .agents/hooks/tier-gate_test.py (수정 시 반드시 통과)
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

try:
    from _common import PRECISION_EDIT_LABEL, read_lightweight_models, read_tier_models, utf8_stdio
except Exception:  # _common 유실·손상 시에도 훅은 살아야 한다(fail-open)
    def utf8_stdio():
        pass

    def read_lightweight_models(base):
        return set()  # 판정 입력 없음 — 차단하지 않는 방향

    def read_tier_models(base):
        return {}

    PRECISION_EDIT_LABEL = "precision-edit"

BLOCK_EXIT = 2  # PreToolUse: 도구 호출 차단 + stderr를 모델에게 전달
# Claude 계열은 Agent/Task, Codex는 spawn_agent를 보낸다. 설정 매처와 이
# 집합이 어긋나면 훅 프로세스는 실행돼도 아래 판정 직전에 조용히 통과한다.
AGENT_TOOLS = ("Agent", "Task", "spawn_agent")
AGENT_TYPE_FIELDS = {
    "Agent": "subagent_type",
    "Task": "subagent_type",
    "spawn_agent": "agent_type",
}
AGENT_PROMPT_FIELDS = {
    "Agent": "prompt",
    "Task": "prompt",
    "spawn_agent": "message",
}
OVERRIDE = "[light-ok]"
FALLBACK = "[fallback-ok]"
# **정밀 수정 줄**(스펙 R25, ADR 073). 문장·조건·술어 하나의 범위가 정확성을 가르는
# 수정은 구현자도 상위 모델로 돌린다 — 기준은 위치가 아니라 수정의 성격이고, 그 목록은
# orchestrate 「Precision edits」가 정한다. 2026-12-11 Sonnet 구현자의 하네스 압축 3건이
# 첫 리뷰에서 전부 BLOCK이었다(대조군 없음, ADR 073 배경).
# 표식은 발행자가 붙이지만 바꾸는 것은 implement 티어의 판정 줄뿐이고(오남용 = 비용
# 상승), 경량 금지는 계속 티어로 판정하므로 열리지 않는다.
PRECISION_EDIT = "[precision-edit]"
PRECISION_EDIT_TIERS = frozenset({"implement"})
# 등급 모델 일치(②)를 거는 도구. 「등급 모델」 절은 Claude Code 라인업의 이름이다.
MAPPED_TOOLS = ("Agent", "Task")
# **우회가 닿지 않는 티어.** 사용자 전역 정책은 조항이 둘이다 — 경량 예외는
# "사용자가 명시적으로 빠르게/가볍게를 요청한 경우"이지만, 검증·리뷰·최종
# 확인은 그와 **별도로 '절대 금지'**다(false negative가 완료된 작업을
# 재작업시킨다). 표식을 티어 판정 앞에 두면 그 절대 금지가 한 단어로 풀린다
# (독립 검증 2026-08-04 F1 — `reviewer`+경량+표식이 실측으로 통과했다).
# 에이전트 정의도 예외 없이 적혀 있다: reviewer.md·integrator.md는 "never"·
# "absolutely forbidden"이라 하고 어떤 우회도 달지 않는다.
NO_OVERRIDE_TIERS = frozenset({"design"})
# **모드별 티어.** 작성 역할이 검증 모드를 겸하는 정의는 frontmatter에
# `review-tier`를 선언한다(현재 infra-specialist: 작성 implement, team-review의
# review mode는 design — 그 정의의 1·10절). 정적 `tier`만 읽으면 review mode
# 발행이 `[light-ok]`로 경량에 열렸다(독립 검증 2026-11-27 C-06 실측). 발행
# 프롬프트가 review mode를 밝힐 때만 그 티어로 판정하며, 이름은 데이터에 있다.
REVIEW_TIER_KEY = "review-tier"
_REVIEW_MODE_RE = re.compile(r"review[\s_-]*mode", re.IGNORECASE)
_SAFE_NAME = re.compile(r"^[A-Za-z0-9_-]+$")
# ③ 주 모델 가용성 프로브(ADR 070). 「쓸 수 없음」은 사용 한도(429)·과부하(529)
# 뿐이다 — 404(이름 오타·접근 없음)를 여기에 넣으면 REGISTRY 오타 하나가 모든
# 발행을 조용히 대체 모델로 돌린다. 그런 결과는 판정 불가로 두고 통과시킨다.
UNAVAILABLE_STATUSES = frozenset({429, 529})
PROBE_TIMEOUT = 20  # 초 — 실측 2초. 넘으면 판정 불가(통과)
# 캐시: 병렬 발행이 같은 확인을 되풀이하지 않게. 「쓸 수 있음」은 짧게만 믿는다 —
# 그 사이 한도에 닿을 수 있고, 대체 발행(trust_available=False)은 아예 믿지 않는다.
PROBE_TTL_AVAILABLE = 180
PROBE_TTL_UNAVAILABLE = 600
PROBE_DIR = os.path.join("_workspace", ".model-probe")
_MODEL_NAME = re.compile(r"^[a-z0-9][a-z0-9._-]*$")


def matches(name, model):
    """경량 목록 항목이 모델 문자열에 **낱말 경계로** 나타나는가(소문자 가정).

    맨 부분 문자열이면 다른 벤더의 등급명을 오차단한다 — 목록에 `mini`를
    적으면 `gemini-2.5-pro`가 걸리고, 한 글자 항목은 사실상 전 발행을 막는다
    (독립 검증 2026-08-04 F2, 둘 다 실측). 모델 ID는 하이픈·점으로 끊기므로
    영숫자 경계만 요구하면 별칭(`haiku`)과 전체 ID(`claude-haiku-4-5-…`)를
    함께 잡으면서 낱말 내부의 우연한 일치는 배제된다.
    """
    return re.search(r"(?:^|[^a-z0-9])%s(?:[^a-z0-9]|$)" % re.escape(name),
                     model) is not None


def read_tier(base, subagent_type, key="tier"):
    """`.agents/agents/<name>.md` frontmatter의 `key`(기본 tier). 없거나 못 읽으면 None.

    티어를 코드에 매핑하지 않고 에이전트 정의에서 읽는다 — 정의 파일이 티어
    선언의 원본이고(10절), 로스터가 늘어도 훅을 고칠 필요가 없다.
    """
    if not subagent_type or not _SAFE_NAME.match(subagent_type):
        return None  # 하네스 로스터 밖(general-purpose 등)·경로 조작 시도
    path = os.path.join(base, ".agents", "agents", subagent_type + ".md")
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            head = f.read(4096)  # frontmatter만 필요하다
    except OSError:
        return None
    if not head.startswith("---"):
        return None
    end = head.find("\n---", 3)
    m = re.search(r"^%s:\s*([A-Za-z_-]+)\s*$" % re.escape(key),
                  head[:end] if end > 0 else head, re.MULTILINE)
    return m.group(1) if m else None


def message(subagent_type, tier, model, hit, overridable, mapped=None):
    tail = (
        f"사용자가 명시적으로 \"빠르게/가볍게\"를 요청한 경우에만 발행 프롬프트에 "
        f"`{OVERRIDE}`를 넣어 다시 발행하세요."
        if overridable else
        f"**이 티어에는 우회가 없습니다** — `{OVERRIDE}`를 넣어도 통과하지 않습니다. "
        "경량 예외는 일반 작업에만 있고 검증·리뷰·최종 확인은 사용자가 요청해도 "
        "절대 금지이기 때문입니다."
    )
    return (
        f"[tier-gate] `{subagent_type}`({tier} 티어)를 경량 모델 `{model}`로 "
        f"발행하려 합니다 — REGISTRY.md 「경량 모델」 절이 `{hit}`을(를) 그 등급으로 "
        "기록해 두었습니다. 사용자 전역 정책은 경량 모델을 검증·리뷰·최종 확인에서 "
        "**절대 금지**하고(false negative가 완료된 작업을 재작업시킵니다), 루트 "
        "AGENTS.md 9절도 같은 금지를 못박습니다. "
        + (f"REGISTRY.md 「등급 모델」 절이 이 역할·티어에 적어 둔 `{mapped}`로 다시 발행하세요. "
           if mapped else
           "**`model`을 빼고 다시 발행하면 부모 세션 모델을 상속하며, 그 경로는 경량에 "
           "닿지 않습니다** — 9절 표의 기준을 읽고 상위·표준 중에서 고르거나, 지정하지 "
           "않는 것이 기본값입니다. ")
        + tail
    )


def mapping_message(subagent_type, tier, model, models, fallback_hit, review_hint=None):
    primary, fallbacks = models[0], models[1:]
    given = f"`{model}`로" if model else "`model` 없이(세션 모델 상속)"
    lines = [
        f"[tier-gate] `{subagent_type}`({tier} 티어)를 {given} 발행하려 합니다. "
        f"REGISTRY.md 「등급 모델」 절이 이 역할·티어를 `{primary}`로 정해 두었습니다"
        " — 루트 AGENTS.md 9절 표의 이 설치처 값입니다(ADR 069). "
        f"**`model: \"{primary}\"`로 다시 발행하세요.**",
    ]
    if fallback_hit:
        lines.append(
            f"`{model}`는 이 티어의 대체 모델입니다. `{primary}`를 쓸 수 없을 때"
            f"(사용 한도·과부하 — 발행 전 확인이 정한다, ADR 070)에만 발행 프롬프트에 `{FALLBACK}`를 넣어 다시 발행하세요.")
    elif fallbacks:
        lines.append(
            f"`{primary}`를 쓸 수 없을 때의 대체는 "
            + ", ".join(f"`{f}`" for f in fallbacks)
            + f"이며, 그때는 발행 프롬프트에 `{FALLBACK}`를 넣습니다.")
    if review_hint:
        lines.append(review_hint)
    return " ".join(lines)


def probe(model):
    """주 모델에 한 턴짜리 요청을 보낸다. (True|False|None, 사유).

    True=응답함, False=사용 한도·과부하(429·529), None=판정 불가. 설정·MCP·
    CLAUDE.md를 싣지 않고(입력 ~560토큰 실측) 도구 없이 임시 디렉토리에서 연다 —
    프로젝트 훅이 다시 돌지 않고 저장소를 건드리지 않는다.
    """
    if not _MODEL_NAME.match(model):
        return None, ""
    exe = shutil.which("claude")
    if not exe:
        return None, ""
    cmd = [exe, "-p", "--no-session-persistence", "--setting-sources", "",
           "--strict-mcp-config", "--system-prompt", "Reply OK.",
           "--model", model, "--output-format", "json", "--max-turns", "1",
           "--tools", "", "--", "OK?"]
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=PROBE_TIMEOUT,
                           cwd=tempfile.gettempdir(), stdin=subprocess.DEVNULL)
        d = json.loads(r.stdout)
    except Exception:
        return None, ""
    if not isinstance(d, dict):
        return None, ""
    if d.get("is_error") is False:
        return True, ""
    if d.get("api_error_status") in UNAVAILABLE_STATUSES:
        text = re.sub(r"\s*(?:,\s*)?(?:or\s+)?[^.,]*https?://\S+", "", str(d.get("result") or "")[:600])
        return False, " ".join(text.split())[:300]
    return None, ""


def availability(base, model, trust_available):
    """캐시를 거친 주 모델 가용성. 캐시 나이가 음수(시계 역행)면 만료로 본다."""
    path = os.path.join(base, PROBE_DIR, model + ".json") if _MODEL_NAME.match(model) else None
    if path:
        try:
            with open(path, encoding="utf-8") as f:
                rec = json.load(f)
            age = time.time() - float(rec["checked_at"])
            if 0 <= age:
                if rec.get("available") is False and age < PROBE_TTL_UNAVAILABLE:
                    return False, str(rec.get("message") or "")
                if rec.get("available") is True and trust_available and age < PROBE_TTL_AVAILABLE:
                    return True, ""
        except Exception:
            pass
    ok, why = probe(model)
    if ok is not None and path and os.path.isdir(os.path.join(base, "_workspace")):
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            tmp = "%s.%d.tmp" % (path, os.getpid())
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"checked_at": time.time(), "available": ok, "message": why}, f,
                          ensure_ascii=False)
            os.replace(tmp, path)
        except Exception:
            pass
    return ok, why


def unavailable_message(subagent_type, primary, fallback, why):
    return (
        f"[tier-gate] `{subagent_type}`의 주 모델 `{primary}`를 지금 쓸 수 없습니다"
        f" — 발행 전 가용성 확인 결과: {(why or '사용 한도·과부하').rstrip('.')}. "
        f"**`model: \"{fallback}\"`로, 발행 프롬프트에 `{FALLBACK}`를 넣어 바로 다시 발행하세요** "
        "— 사용자에게 묻지 않습니다(ADR 070).")


def available_message(subagent_type, primary, model):
    return (
        f"[tier-gate] `{subagent_type}`를 대체 `{model}`로 발행하려 하지만, 방금 확인한 주 모델 "
        f"`{primary}`가 응답합니다. **`model: \"{primary}\"`로 다시 발행하세요**"
        f"(`{FALLBACK}` 불필요). 한도로 끊긴 발행을 이어서 하는 중이면 같은 이어받기 내용을 "
        "그대로 넣습니다(ADR 070).")


def main():
    try:
        utf8_stdio()
        try:
            data = json.loads(sys.stdin.read() or "{}")
        except Exception:
            return 0  # 형식 불명 입력은 통과(fail-open)
        if not isinstance(data, dict):
            return 0
        tool = data.get("tool_name")
        if tool not in AGENT_TOOLS:
            return 0
        tool_input = data.get("tool_input")
        if not isinstance(tool_input, dict):
            return 0
        model = tool_input.get("model")
        normalized = str(model).strip().lower() if model else ""
        base = os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
        subagent_type = tool_input.get(AGENT_TYPE_FIELDS[tool])
        tier = read_tier(base, subagent_type)
        if not tier:
            return 0  # 티어 미선언·판독 실패는 9절 관장 밖(fail-open)
        prompt = str(tool_input.get(AGENT_PROMPT_FIELDS[tool]) or "")
        review_tier_used = False
        if _REVIEW_MODE_RE.search(prompt):
            review_tier = read_tier(base, subagent_type, REVIEW_TIER_KEY)
            if review_tier:
                tier, review_tier_used = review_tier, True
        tier_key = tier.strip().lower()
        # **우회 판정은 티어를 안 뒤에 한다.** 앞에 두면 절대 금지 티어까지
        # 표식 한 줄로 열린다(독립 검증 F1).
        overridable = tier_key not in NO_OVERRIDE_TIERS
        light_ok = overridable and OVERRIDE in prompt
        # ② 판정 입력 — Claude 도구에만 있다(Codex는 다른 라인업)
        # 역할 줄이 티어 줄보다 먼저다(ADR 069 개정 2026-12-06 — reviewer만 다른 모델).
        # 경량 금지·우회 가능 여부는 계속 티어로 판정한다. review mode가 티어를 바꾼
        # 발행에는 역할 줄을 쓰지 않는다 — 작성 역할의 줄이 검증 발행을 열지 않게(독립 검증 F3).
        mapping = read_tier_models(base) if tool in MAPPED_TOOLS else {}
        role_line = None if review_tier_used else mapping.get(str(subagent_type).lower())
        # R25 — 표식 있는 implement 작성 발행은 정밀 수정 줄이 역할·티어 줄보다 먼저다.
        edit_eligible = not review_tier_used and tier_key in PRECISION_EDIT_TIERS
        edit_line = mapping.get(PRECISION_EDIT_LABEL) if edit_eligible else None
        marked = PRECISION_EDIT in prompt
        models = (edit_line if marked else None) or role_line or mapping.get(tier_key)
        # ① 경량 금지
        if normalized:
            hit = next((name for name in read_lightweight_models(base)
                        if matches(name, normalized)), None)
            if hit:
                if light_ok:
                    return 0  # 사용자 명시 요청 — 9절 경량 예외가 닿는 티어다
                print(message(subagent_type, tier, model, hit, overridable,
                              models[0] if models else None), file=sys.stderr)
                return BLOCK_EXIT
        # ② 등급 모델 일치
        if light_ok or not models:
            return 0  # 사용자 명시 요청이거나 이 티어의 값이 없다(fail-open)
        if normalized and matches(models[0], normalized):
            # ③ 대체가 있는 줄만 확인한다 — 대체가 없으면 넘어갈 곳이 없다.
            if len(models) > 1:
                ok, why = availability(base, models[0], trust_available=True)
                if ok is False:
                    print(unavailable_message(subagent_type, models[0], models[1], why),
                          file=sys.stderr)
                    return BLOCK_EXIT
            return 0
        fallback_hit = bool(normalized) and any(matches(f, normalized) for f in models[1:])
        if fallback_hit and FALLBACK in prompt:
            # 주 모델을 쓸 수 없다고 밝힌 대체 발행 — ③ 새로 확인해서 응답하면 돌려보낸다.
            ok, _ = availability(base, models[0], trust_available=False)
            if ok is True:
                print(available_message(subagent_type, models[0], model), file=sys.stderr)
                return BLOCK_EXIT
            return 0
        review_hint = None
        if not _REVIEW_MODE_RE.search(prompt):
            review_tier = read_tier(base, subagent_type, REVIEW_TIER_KEY)
            review_models = read_tier_models(base).get((review_tier or "").lower())
            if review_models and review_tier.lower() != tier_key:
                review_hint = (f"이 역할은 review mode에서 `{review_tier}` 티어(`{review_models[0]}`)입니다"
                               " — 검증 발행이면 프롬프트에 review mode를 밝히고 그 값으로 발행하세요.")
        if edit_line and not marked and normalized and matches(edit_line[0], normalized):
            edit_hint = (f"정확성이 문장·조건·술어 하나의 범위에 달린 수정(하네스 자산·스펙·권한·게이트·데이터 손실 관련 코드 등 — orchestrate 「Precision edits」)이면 프롬프트에 `{PRECISION_EDIT}`를 넣으세요"
                         f" — 「등급 모델」 `{PRECISION_EDIT_LABEL}` 줄(`{edit_line[0]}`)로 판정합니다(ADR 073).")
            review_hint = f"{review_hint} {edit_hint}" if review_hint else edit_hint
        if marked and edit_line:
            note = (f"이 발행은 `{PRECISION_EDIT}` 표식이 있어 「등급 모델」 `{PRECISION_EDIT_LABEL}` 줄로 판정했습니다(ADR 073).")
            review_hint = f"{note} {review_hint}" if review_hint else note
        print(mapping_message(subagent_type, tier, model, models, fallback_hit, review_hint),
              file=sys.stderr)
        return BLOCK_EXIT
    except Exception:
        return 0  # fail-open — 게이트 자체의 결함이 작업을 막지 않는다


if __name__ == "__main__":
    sys.exit(main())
