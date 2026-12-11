# ADR 073 — 정밀도가 핵심인 수정의 구현은 상위 모델로: `[precision-edit]` 작업 종류 줄

- **날짜**: 2026-12-11
- **상태**: 활성 (2026-12-11 개정 — 기준을 위치(하네스 자산)에서 수정의 성격으로, 표식 `[harness-edit]` → `[precision-edit]`. 아래 「개정」 절)
- **관련**: [ADR 069](069-tier-gate-tier-model-mapping.md)(등급 모델 일치 — 이 ADR이 판정 줄 하나를 더한다), [ADR 070](070-tier-gate-primary-availability-probe.md)(주 모델 가용성 확인 — 그대로 적용), [ADR 040](040-tier-gate-inversion-lightweight-ban.md)(경량 금지 — 무변경), 스펙 `docs/specs/2026-08-03-tier-gate-hook.md` R25·C52~C58, AGENTS.md 9절

## 배경

역할 등급은 설계·최종 판정에 최상위 모델(Fable), 리뷰어에 Opus, 구현·수집에 표준 모델(Sonnet)을 쓴다. 이 분리의 실제 효용은 비용이다. 구현 서브에이전트가 토큰을 가장 많이 쓰므로(2026-12-11 하네스 다이어트에서 구현자 첫 실행 한 건당 약 12만~20만 토큰, 서브에이전트 사용량 보고 기준), 이를 상위 모델로 돌리면 사용 한도에 가장 빨리 닿는다. 등급을 낮췄을 때의 품질 측정은 없다.

같은 날의 하네스 다이어트는 반대 방향의 정황을 남겼다. 하네스 규칙 문서는 문장 하나의 범위(누가, 언제, 어디까지)가 결과를 가르는데, Sonnet 구현자의 압축 3건(AGENTS.md·orchestrate·metaskill)은 첫 독립 리뷰에서 전부 BLOCK이었다. 재작업 3건 중 2건에서 새 필수 결함이 나왔고(그중 orchestrate의 D1은 리뷰어 자신이 1라운드에서 제안한 문구에서 나왔다), 각 리뷰 라운드는 10만 토큰 이상이 들었다(`_workspace/harness-diet/phase2_reviewer-ws{1,2,3}_report.md`). 같은 작업을 상위 모델로 돌린 대조군은 없어 모델 탓이라고 단정할 수는 없다. 그래도 이 종류의 작업에서는 아낀 토큰보다 재작업 비용이 컸을 수 있다.

사용자 결정(2026-12-11): 분리는 유지하되, 정확성이 문장·조건 하나의 범위에 달린 수정의 구현은 위치와 무관하게 상위 모델로 올린다(첫 구현은 이를 「하네스 자산」이라는 위치로 잘못 묶었다 — 「개정」 절).

## 결정

1. REGISTRY.md 「등급 모델」 절에 작업 종류 줄 `precision-edit`를 둔다. 이 설치처 값은 `opus` → 대체 `fable`이다(리뷰어와 같은 선택).
2. `tier-gate`는 다음 조건을 모두 만족하는 발행을 역할 줄·티어 줄 대신 `precision-edit` 줄로 판정한다. 주 모델 일치·대체 모델·가용성 확인은 그 줄에 똑같이 적용된다.
   - `implement` 티어로 판정되는 Claude `Agent`·`Task` 발행이다.
   - 프롬프트에 `[precision-edit]`가 있다.
   - `precision-edit` 줄이 있다.
3. 적용하지 않는 경우는 다음과 같다.
   - review mode로 티어가 바뀐 발행
   - `implement`가 아닌 티어
   - Codex `spawn_agent`
   - 줄이 없는 설치처(fail-open)
   경량 금지와 `[light-ok]` 판정은 계속 티어로 한다.
4. 표식은 발행자가 붙인다. 기준은 「정확성이 양이 아니라 문장·조건·술어 하나의 정확한 범위에 달린 수정」이고, 정의는 `orchestrate` 「Precision edits」 한 곳에 둔다(다른 파일은 가리키기만 한다). 결정 시점의 목록은 다음과 같고, 이후 바뀌면 그곳이 현행이다. 포함: 하네스 자산(항상 — 규칙·스킬·에이전트 정의·references·ADR·훅·게이트 코드, 루트와 `.agents/projects/**`), 스펙 등 규범 문서, 권한·인증·보안·게이트·가드 로직, 데이터 손실 관련 코드(마이그레이션·삭제·잠금·동시성), 규범 문장의 의미 보존 재작성·압축. 제외: 일반 기능 코드, UI, 테스트 골격, 산문 문서. 포함 부분이 하나라도 있는 발행은 표식을 붙인다. `metaskill`은 하네스 수정 구현 발행마다 표식을 요구한다. 표식 없이 `precision-edit` 줄의 주 모델로 implement 발행을 하면 차단 메시지가 표식과 기준 위치를 알려 준다.
5. `integrity-check` R20은 `precision-edit` 라벨을 판정에 쓰이는 줄로 인정한다. 라벨 이름은 `_common.PRECISION_EDIT_LABEL` 하나를 두 소비자가 함께 쓴다.

## 대안과 기각 사유

- **상위 모델로의 이탈을 일반 허용**: implement 발행이 주 모델보다 위 등급이면 통과시키는 방식이다. 모든 구현 발행에서 비용 통제가 풀리고, 모델 서열을 코드나 데이터로 새로 정의해야 한다. 기각.
- **역할을 새로 만들기**(예: harness-implementer): 같은 역할 본문의 사본이 생겨 드리프트하고, 10절 정의·Codex 어댑터·카탈로그가 함께 늘어난다. 기각.
- **주 세션이 직접 수정**: 하네스 수정 세션은 대개 상위 모델이지만, 큰 수정을 주 세션에서 하면 컨텍스트를 소모한다(ADR 032). 선택지로는 남지만 규칙으로 삼지 않는다.

## 결과

- 정밀 수정(하네스 자산·스펙·권한·게이트·데이터 손실 관련 코드 등)의 구현은 Opus, 그 밖의 구현은 Sonnet으로 갈린다. 비용 증가는 표식 발행에만 생긴다.
- 표식을 남용하면 비용만 오른다. 경량 금지를 열 수 없고, 줄의 값은 설치처 데이터다.
- 이 변경 자체는 표식 판정이 아직 없어 주 세션(Opus)이 직접 구현했다.
- 효과 측정(표식 발행의 첫 리뷰 BLOCK 비율 변화)은 이후 실사용에서 관찰한다. 아직 근거가 없다.

## 개정 (2026-12-11)

- **무엇이 바뀌었나**: 기준을 「하네스 자산을 고치는 구현」(위치)에서 「정확성이 문장·조건·술어 하나의 범위에 달린 수정」(성격)으로 바꿨다. 표식·줄·코드 이름을 `[harness-edit]`·`harness-edit`·`HARNESS_EDIT*`에서 `[precision-edit]`·`precision-edit`·`PRECISION_EDIT*`로 바꿨고, 폐기된 표식은 별칭 없이 무효다. 기준 목록의 정의는 `orchestrate` 「Precision edits」 한 곳으로 모았다. 판정 기제(표식 + REGISTRY 줄, 적용 제외 범위, 경량 금지 무변경)는 그대로다.
- **왜**: 사용자 정정 — "하네스 수정 시만 opus 가 아니라 저정도 수준의 수정이면 implement 를 opus 정도의 상위 모델로 한다는거 아녔나?" 앞선 권고의 기준은 「규칙 문장의 정밀도가 핵심인 작업」이었고, 하네스 문서 수정은 그 예시였다. 첫 구현(`14633f6`)은 예시를 기준으로 삼아, 스펙·권한·게이트 로직처럼 같은 성격의 제품 쪽 수정을 Sonnet에 남겼다.
- **파일 이름**: `073-harness-edit-implement-model.md`는 그대로 둔다. 추가 전용 변경 이력 행들이 이 경로로 링크하기 때문이다.

## 영향

`.agents/hooks/tier-gate.py`, `.agents/hooks/tier-gate_test.py`, `.agents/hooks/_common.py`, `.agents/hooks/integrity-check.py`, `.agents/hooks/integrity-check_test.py`, `docs/specs/2026-08-03-tier-gate-hook.md`, `AGENTS.md`, `AGENTS.ko.md`, `.agents/skills/metaskill/SKILL.md`, `.agents/skills/orchestrate/SKILL.md`, `.agents/skills/harness-install/SKILL.md`, `.agents/agents/README.ko.md`, `docs/README.md`, REGISTRY.md(미추적), `~/.claude/CLAUDE.md`(사용자 전역, 저장소 밖)

개정(2026-12-11) 영향: 위 목록에 `.agents/agents/infra-specialist.md`(10절 예외 포인터)를 더한 것(`docs/harness-changelog.md` 두 표의 개정 행 포함).
