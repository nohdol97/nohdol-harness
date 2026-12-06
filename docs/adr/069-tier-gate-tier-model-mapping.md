# ADR 069 — tier-gate 등급 모델 일치: 생략 통과에서 설치처 값 강제로

- **날짜**: 2026-12-05
- **상태**: 활성
- **관련**: [ADR 070](070-tier-gate-primary-availability-probe.md)(대체 모델을 쓸 때를 주 모델 가용성 확인으로 판정 — 결정 3 보강), [ADR 040](040-tier-gate-inversion-lightweight-ban.md)(이 ADR이 「`model` 미지정 통과」와 「티어 적합성은 범위 밖」을 대체), [ADR 037](037-tier-gate-dispatch-enforcement.md)(생략 차단의 첫 시도와 그 실패), AGENTS.md 9절, ADR 005(탈모델명), 스펙 `2026-08-03-tier-gate-hook`(R16~R22)

## 결정

1. REGISTRY.md에 **「등급 모델」 절**을 둔다. 9절 표의 "가장 강한 모델"·"표준 모델"을 이 설치처 Claude Code 라인업의 이름으로 적는다. 첫 백틱 값이 **주 모델**이고 뒤의 값은 **대체 모델**이다. 이 설치처의 값은 design=`fable`(대체 `opus`), implement=`sonnet`, explore=`sonnet`이다.
2. `tier-gate`는 티어가 선언된 역할을 Claude `Agent`·`Task`로 발행할 때 `model`이 그 티어의 주 모델과 맞는지 본다. **생략이나 다른 모델은 차단**하고, 차단 메시지에 써야 할 값을 그대로 적는다.
3. 대체 모델은 발행 프롬프트에 **`[fallback-ok]`**가 있을 때만 통과한다. 주 모델을 쓸 수 없을 때(사용 한도·발행 실패)에 쓴다 — 2026-12-06부터 「쓸 수 없음」은 `tier-gate`의 발행 전 확인이 정한다(한도·과부하·판정 불가, [ADR 070](070-tier-gate-primary-availability-probe.md) 결정 7). 사용자 결정(2026-12-05): "fable을 못 쓸 때는 opus 모델이 대체야."
4. `[light-ok]`(사용자가 "빠르게/가볍게"를 요청한 경우)는 design이 아닌 티어에서 이 판정도 함께 푼다. design에는 닿지 않는다(ADR 040 유지).
5. 경량 금지(ADR 040)는 그대로다. Codex `spawn_agent`에는 등급 일치를 걸지 않는다. 표가 Claude 라인업의 이름이기 때문이며, Codex에는 경량 금지만 적용된다.

## 사유

**문서 의무가 지켜지지 않았다.** ADR 040은 생략을 통과시키고 티어 적합성을 orchestrate의 문서 의무로 돌려보냈다. 2026-12-01~05 이 설치처의 Claude 세션 기록(`~/.claude/projects/<루트>/<세션>.jsonl`의 `Agent` 호출 68건, Paseo 에이전트 기록과 대조)을 실측한 결과는 다음과 같다.

| 티어 | 실제로 쓰인 모델 | 건수 |
|---|---|---|
| design 39 | 최상위(Fable) — 지정 5, 생략 후 Fable 상속 16 | 21 |
| | **Opus — `opus` 직접 지정 12, 생략 후 Opus 상속 6** | **18** |
| implement 29 | `sonnet` 지정 | 15 |
| | **생략 후 상위 모델 상속(Fable 9, Opus 5)** | **14** |

이 세션들은 거의 모두 orchestrate 스킬을 불렀다. 그래도 절반이 `model`을 생략했고, design에 직접 지정한 17건 가운데 12건은 `opus`였다. 사용자 전역 정책 문구("검증·리뷰는 Opus")가 Fable 출시 전에 쓰여서, 세션마다 "최상위 모델"을 다르게 해석한 결과다. 이어달리기(`session-handoff spawn`)는 직전 세션의 모델을 복사하므로, 생략의 결과가 체인마다 달라졌다. 말문 체인은 Fable, 하네스 체인은 Opus였다.

**ADR 037의 실패는 되풀이되지 않는다.** 037은 생략을 막으면서 "9절 표를 읽고 골라 지정하라"고 지시했다. 이 지시가 고를 여지를 줬고, 세션은 경량 모델로 다시 발행했다. 이번에는 표의 값이 판정 입력이고, 메시지는 그 값을 그대로 적는다. 그 값 말고는 통과하지 않으므로 고르는 단계가 없다. 경량 금지도 앞 단에서 계속 판정한다.

**대체 모델에 표식을 요구하는 이유.** 대체 모델을 표식 없이 허용하면, Fable을 쓸 수 있는데도 Opus로 빠지는 이번 원인(직접 지정 12건)이 그대로 통과한다. 표식은 세션이 붙이므로 기계적 보증은 아니다. 다만 "주 모델을 못 써서 대체했다"는 판단이 발행 기록에 남는다.

**근거 사례 대조(공통 규칙 15).** 실측한 발행 68건의 원래 `tool_input`을 수정한 훅에 그대로 넣었다(`CLAUDE_PROJECT_DIR`=루트, 이 설치처 REGISTRY.md). 위반 48건(생략 36, design에 `opus` 12)은 모두 exit 2로 막혔다. 맞게 지정한 20건(`implementer`+`sonnet` 15, design+`fable` 5)은 모두 통과했다.

## 개정 (2026-12-06) — 역할 줄

「등급 모델」의 굵은 라벨에 티어 대신 역할 이름(`.agents/agents/<이름>.md`)을 쓸 수 있다. 그 역할의 발행에는 역할 줄이 티어 줄보다 먼저다. 경량 금지와 `[light-ok]` 우회 여부는 계속 티어로 판정하므로, design 티어 역할에 역할 줄을 둬도 경량 절대 금지는 그대로다. review mode 표기로 `review-tier`를 쓴 발행에는 역할 줄을 쓰지 않는다 — 작성 역할의 줄이 검증 발행을 그 모델로 열지 않게 한다(독립 검증 F3). 이 설치처는 `reviewer` — `opus`(대체 `fable`)를 두고, architect·troubleshooter·integrator는 design 줄(`fable`)을 따른다. 사용자 결정: "architect는 fable이 맞는데, 리뷰어는 opus여도 될 거 같아." 근거와 한계: 같은 변경을 두 모델로 리뷰해 비교한 실측은 없다. 이 세션의 Fable 리뷰는 매 라운드 실제 결함을 잡았으며, Opus 리뷰의 누락률은 앞으로 관측한다. 되돌리려면 REGISTRY.md의 그 한 줄을 지운다. 티어를 새로 만들지 않은 이유: 9절 표와 `review-tier`, 경량 금지의 우회 불가 티어가 모두 티어 이름에 묶여 있어, 새 티어는 그 넷을 함께 고쳐야 한다. 역할 줄은 판정 입력 한 곳만 바꾼다.

## 결정표

| 항목 | 결정 | 근거 |
|---|---|---|
| 판정 대상(Claude) | `model`이 티어의 주 모델과 맞는가 | 생략·`opus` 지정이 문서 의무를 이겼다(위 표) |
| `model` 생략 | **차단**(「등급 모델」 절이 그 티어를 적었을 때) | 상속값은 세션마다 다르다. 실측에서 implement 14건이 상위 모델로 돌았다 |
| 대체 모델 | `[fallback-ok]`가 있을 때만 통과 | 사용자 결정. 표식 없이 열면 원인이 남는다 |
| 모델명 위치 | REGISTRY.md(미추적) | ADR 005. 경량 목록과 같은 구조 |
| 값 판독 | 백틱 토큰, 첫 괄호 앞까지만. 깨진 백틱이 있으면 그 줄 전체를 버린다 | 괄호 설명 안의 `[light-ok]`가 대체 모델로 읽힌 초안 결함이 실측됐다. 깨진 토큰만 건너뛰면 대체가 주 모델로 승격된다(독립 검증 F3) |
| 매칭 | 경량 금지와 같은 소문자·낱말 경계 | `fable`이 `claude-fable-5-2`도 함께 잡는다 |
| 범위 | Claude `Agent`·`Task`만 | 표가 Claude 라인업이다. Codex는 경량 금지만 받는다 |
| 실패 방향 | 절 부재·티어 줄 없음·로스터 밖·판독 실패 → 통과 | 비용·품질 규칙이다. 절 상태는 `integrity-check` R20이 드러낸다 — 비면 SKIP, 오타 티어나 버려진 줄은 FAIL(그 티어가 초록 줄 뒤에서 잠들지 않게) |

## 한계

- **표식은 세션이 붙인다.** `[fallback-ok]`·`[light-ok]` 둘 다 기계적 보증이 아니라 기록이다. 부분 문자열로 찾으므로 표식을 인용만 한 프롬프트도 표식으로 읽힌다(기존 `[light-ok]`와 같은 성질).
- **라인업이 바뀌면 REGISTRY.md를 고쳐야 한다.** 새 최상위 모델이 나와도 이 줄을 고치기 전까지 게이트는 옛 값을 강제한다. 모델 이름을 코드에 두지 않은 대가이며, 고칠 곳은 한 줄이다.
- **Codex 발행의 티어 맞춤은 여전히 문서 규칙이다.**
- **로스터 밖 타입(`general-purpose` 등)은 판정하지 않는다**(ADR 037·040과 같은 구멍).

## 영향

`.agents/hooks/tier-gate.py`, `tier-gate_test.py`, `_common.py`, `_common_test.py`, `integrity-check.py`, `integrity-check_test.py`, `docs/specs/2026-08-03-tier-gate-hook.md`, `docs/adr/040-tier-gate-inversion-lightweight-ban.md`(배너), `docs/README.md`, `docs/harness-changelog.md`, `AGENTS.md`·`AGENTS.ko.md` 9절, `.agents/skills/orchestrate/SKILL.md`, `.agents/skills/metaskill/references/agent-rules.md`, `.agents/skills/harness-install/SKILL.md`, `.codex/config.toml`(주석), `REGISTRY.md`(미추적 — 「등급 모델」 절), `~/.claude/CLAUDE.md`(사용자 전역 정책, 저장소 밖)

개정(2026-12-06) 영향: `.agents/hooks/tier-gate.py`, `tier-gate_test.py`, `integrity-check.py`, `integrity-check_test.py`, `AGENTS.md`·`AGENTS.ko.md` 9절, `.agents/skills/orchestrate/SKILL.md`, `.agents/skills/team-review/SKILL.md`, `.agents/skills/harness-install/SKILL.md`, `docs/specs/2026-08-03-tier-gate-hook.md`, `docs/README.md`, `docs/harness-changelog.md`, `REGISTRY.md`(미추적), `~/.claude/CLAUDE.md`(저장소 밖)
