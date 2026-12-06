# ADR 070 — tier-gate 주 모델 가용성 확인과 작업 중 대체 이어받기

- **날짜**: 2026-12-06
- **상태**: 활성
- **관련**: [ADR 069](069-tier-gate-tier-model-mapping.md)(주·대체 모델과 `[fallback-ok]` — 이 ADR이 「대체는 언제 쓰는가」를 기계 판정으로 바꾼다), AGENTS.md 9절, 스펙 `2026-08-03-tier-gate-hook`(R23·R24, C46~C51)

## 결정

1. 「등급 모델」 줄에 대체 모델이 있으면, `tier-gate`가 발행을 열기 전에 **주 모델을 확인**한다. 확인은 한 턴짜리 `claude -p` 호출이다. 설정·MCP·CLAUDE.md를 싣지 않고, 도구 없이 임시 디렉토리에서 연다.
2. 주 모델이 **사용 한도·과부하(HTTP 429·529)**면 주 모델 발행을 막는다. 메시지는 대체 모델과 `[fallback-ok]`를 적고 "묻지 않고 바로 다시 발행"을 지시한다.
3. `[fallback-ok]` 발행은 **새로 확인**한다. 주 모델이 응답하면 막고 주 모델로 돌려보낸다.
4. 그 밖의 결과(CLI 없음, 시간 초과 20초, 404, 판독 실패)는 아무것도 정하지 않고 통과한다(fail-open).
5. 결과는 `_workspace/.model-probe/<모델>.json`에 캐시한다. 「못 씀」은 10분 동안 양쪽 발행이 믿고, 「씀」은 3분 동안 주 모델 발행만 믿는다. 나이가 음수(시계 역행)면 만료로 본다.
6. **작업 중 한도**: 발행이 `Agent terminated early due to an API error: You've hit your … limit`로 끝나면, orchestrator는 같은 역할을 대체 모델 + `[fallback-ok]` + 이어받기 묶음(원래 프롬프트, 쓰던 산출물 경로, "끝난 절은 다시 하지 말 것")으로 즉시 다시 발행한다. architect는 절을 끝낼 때마다 산출물을 저장해 둔다.
7. **「발행 실패」의 범위**: ADR 069의 「쓸 수 없을 때(사용 한도·발행 실패)」는 이제 확인 결과가 한도·과부하(429·529)이거나 판정 불가일 때다. 주 모델이 응답하는데 난 그 밖의 실패(500 등)는 대체로 넘기지 않고 주 모델로 한 번 다시 발행하고, 다시 실패하면 사용자에게 보고한다. 일시 오류에 대체로 빠지면 069의 원인(쓸 수 있는데 Opus로 빠짐)이 되돌아오고, 확인이 응답하는 지속 실패는 모델 가용성 문제가 아니기 때문이다.

## 사유

사용자 요청(2026-12-06): "fable 같은 상위 모델을 사용하기 전, 사용가능한지 확인 먼저 한 후 subagent를 열어. 사용 못하면 fallback 모델로 바로 열고. fable 사용량이 남아서 설계하다가 부족하면 fallback 모델에서 바로 이어서 하게 하고."

**ADR 069만으로는 확인이 없었다.** `[fallback-ok]`는 세션이 붙이는 표식이라, "정말 못 쓰는가"는 발행이 실패한 뒤에야 알았다. 실측(2026-12-06, Fable 한도 상태): architect를 `fable`로 발행하자 서브에이전트가 열린 뒤 `Agent terminated early due to an API error: You've hit your Fable limit · resets 8pm (Asia/Seoul) … (error type rate_limit, HTTP 429)`로 끝났다.

**확인은 싸다.** 같은 상태에서 최소 옵션 프로브는 2초, 비용 0으로 `is_error: true`, `api_error_status: 429`, 같은 한도 문구를 돌려줬다. 응답하는 모델(opus)은 2초, 입력 561토큰, 출력 5토큰이었다. 기본 옵션으로 열면 입력이 26,216토큰이었다(전역 CLAUDE.md 등 적재). `--bare`는 OAuth를 쓰지 못해 "Not logged in · Please run /login"으로 끝났다. 없는 모델 이름은 404였다. 이 셋을 실측한 뒤 옵션을 정했다.

**404를 「못 씀」에 넣지 않은 이유.** REGISTRY.md의 모델 이름 오타 하나가 모든 발행을 조용히 대체 모델로 돌린다. 판정 불가로 두면 주 모델 발행이 그대로 열리고 실패가 눈에 보인다.

**대체 발행을 다시 확인하는 이유.** 확인 없이 표식만 믿으면, Fable을 쓸 수 있는데 Opus로 빠지는 ADR 069의 원인(직접 지정 12건)이 표식 한 줄로 되돌아온다. 사용자 문구도 "사용 못하면"이 조건이다. 대체 발행에서 「씀」 캐시를 믿지 않는 이유는 작업 중 한도다. 3분 전에 응답한 기록이 방금 한도로 끊긴 이어받기를 막으면 안 된다.

**작업 중 한도를 훅이 아니라 orchestrate가 맡는 이유.** 발행이 끝난 뒤의 오류는 PreToolUse 훅이 보지 못한다. 이어받기 묶음에 무엇을 넣을지는 발행한 세션만 안다. 훅은 그 재발행이 맞는지(주 모델이 정말 못 쓰는지)만 확인한다.

**근거 사례 대조(공통 규칙 15).** 근거 사례 둘을 실제 훅에 실제 프로브로 넣었다(2026-12-06, Fable 한도 상태, 이 설치처 REGISTRY.md). architect+`fable` → exit 2, 메시지에 `model: "opus"`·`[fallback-ok]`·한도 문구(4초). architect+`opus`+`[fallback-ok]` → exit 0(캐시, 1초). reviewer+`opus`(주 모델, 대체 `fable`) → 프로브 응답, exit 0.

## 한계

- **확인 비용**: 대체가 있는 줄의 발행마다 최대 한 번(캐시 3분) 2초와 수백 토큰이 든다. 이 설치처에서는 design 줄과 reviewer 줄이다. implement·explore는 대체가 없어 확인하지 않는다.
- **확인과 실제 발행은 다른 요청이다.** 확인 직후 한도에 닿으면 발행은 여전히 끊길 수 있다. 그 경우가 결정 6이다.
- **대체 모델의 가용성은 확인하지 않는다.** 둘 다 못 쓰면 대체 발행이 실패하고, 세션이 보고한다.
- **이어받기의 질은 산출물에 달렸다.** architect 외의 역할은 중간 저장 의무가 없어, 끊기면 처음부터 다시 할 수 있다.
- **Codex 발행에는 걸지 않는다**(ADR 069와 같다).

## 영향

`.agents/hooks/tier-gate.py`, `.agents/hooks/tier-gate_test.py`, `docs/specs/2026-08-03-tier-gate-hook.md`(R23·R24, C46~C51), `docs/adr/069-tier-gate-tier-model-mapping.md`(관련 줄), `AGENTS.md`·`AGENTS.ko.md` 9절, `.agents/skills/orchestrate/SKILL.md`, `.agents/agents/architect.md`(3절), `docs/README.md`, `docs/harness-changelog.md`, `REGISTRY.md`(미추적 — 「등급 모델」 설명), `~/.claude/CLAUDE.md`(저장소 밖 사용자 전역 정책)
