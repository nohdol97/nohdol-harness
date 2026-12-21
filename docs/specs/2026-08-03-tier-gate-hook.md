# 스펙: tier-gate 훅 — 서브에이전트 발행의 9절 티어→모델 강제(경량 금지·등급 모델 일치)

- 날짜: 2026-08-03(신설) / 2026-08-04(판정 반전) / 2026-12-05(등급 모델 일치) / 2026-12-11(정밀 수정 줄) / 상태: 구현됨
- 관련: **ADR 069**(등급 모델 일치 — 040의 미지정 통과 대체), **ADR 040**(경량 금지 판정), **ADR 037**(신설 결정 — 판정 방향은 040이 대체), 루트 AGENTS.md 9절(티어→모델 매핑·경량 금지), 10절(에이전트 정의 tier 필드), ADR 005(탈모델명), ADR 012(REGISTRY.md가 설치처 판정 입력이라는 선례), ADR 023·028·029(게이트 실행 계층 승격 선례·Codex 파리티)

## 배경

9절은 티어별 모델을 규정하지만 **적용은 발행 시점의 `model` 파라미터로만 이뤄진다** — 지정하지 않으면 서브에이전트가 부모 세션 모델을 그대로 상속한다. 그래서 이 표는 선언된 이래 한 번도 적용된 적이 없고, 세션 모델이 무엇이냐에 따라 **어느 티어가 위반 상태인지만 뒤바뀌었다.**

실측(2026-08-03, 이 설치처 로컬 세션 로그 `~/.claude/projects/<루트>/*/subagents/*.jsonl`):

| 구간 | explorer(explore 티어) | design 티어(reviewer 등) |
|---|---|---|
| ~2026-07-22 | 표준 11 / 상위 4 (대체로 준수) | **표준 25 / 상위 11 — 검증 25건이 저성능 모델** |
| 2026-07-25~ | **상위 21 / 표준 3 — 역전** | 상위(우연히 준수) |

수치는 세션이 쌓이면 늘어나는 **상태 의존값**이며 위 값은 2026-08-03 집계다. 재현되는 것은 개별 숫자가 아니라 **구간 간 역전과 그 단일 원인**이다.

### 왜 판정을 반전했나 (2026-08-04)

초판(ADR 037)은 이 원인을 **`model` 미지정**으로 보고 미지정 발행을 차단했다. 그 처방이 위험을 역전시켰다.

1. **상속은 경량 등급에 닿을 수 없다.** 세션 모델은 상위·표준 둘 중 하나이므로, 사용자 전역 정책이 **절대 금지**한 상태(검증을 경량 모델로)는 상속 경로에서 구조적으로 발생하지 않는다.
2. **명시 지정을 강제하면 그 경로가 처음 열린다.** 초판은 값을 판정하지 않기로 했으므로(ADR 037 결정표) 경량을 골라도 통과했다.
3. **즉시 실현됐다.** 훅이 신설된 2026-08-03, 수집 목적 발행이 차단됐고 훅 메시지의 지시("9절 표에서 기준을 읽고 골라 지정하라")를 따라 재발행된 것이 **경량 모델 발행**이었다. 사용자가 잡아냈다. 게이트가 막은 위반이 아니라 **게이트가 유도한** 위반이다.
4. **초판은 자기 근거도 막지 못한다.** 위 표에서 더 무겁다고 지목한 "검증 25건이 표준 모델"은 design 티어에 표준 모델을 **지정한** 상태라, 지정 여부만 보는 게이트를 그대로 통과한다. 초판이 실제로 고친 것은 07-25 이후 구간의 explore 과소모(비용)뿐이었다.

그래서 축을 나눴다 — **과소모(비용)는 문서 규칙으로, 경량 검증(정확성)은 실행 계층으로.** 과소모는 재작업을 부르지 않지만 검증의 false negative는 부른다.

문서 규칙만으로는 안 된다는 근거는 그대로 유효하다: 9절은 처음부터 이 표를 갖고 있었고 상속이 늘 이겼다. 반면 **에이전트 타입**은 2026-07-17에 리마인더 훅 문구로 처방한 뒤 37건 전부 explorer로 유지됐다 — 발행 지점에 놓인 장치는 버텼다. **바뀐 것은 처방 위치가 아니라 그 자리에서 무엇을 보는가다.**

### 등급 모델 일치를 더한 이유 (2026-12-05, ADR 069)

반전 뒤의 미지정 통과 아래에서, 2026-12-01~05 이 설치처 로스터 발행 68건 중 36건이 `model`을 생략했다. design 39건 중 18건이 최상위가 아닌 Opus로 돌았고(`opus` 직접 지정 12, Opus 상속 6), implement 14건이 상위 모델(Fable 9·Opus 5)을 상속했다. 이 세션들은 거의 모두 orchestrate를 불렀으므로 문서 의무는 읽혔지만 지켜지지 않았다. 그래서 9절 표의 이 설치처 값을 REGISTRY.md 「등급 모델」 절에 적고, Claude 발행의 `model`을 그 값과 맞춘다. 초판(ADR 037)의 실패는 "골라 지정하라"는 지시가 고를 여지를 준 데서 왔다. 이번 메시지는 쓸 값을 그대로 적고, 그 값 말고는 통과시키지 않는다.

## 목표

- 티어가 선언된 에이전트를 **REGISTRY.md 「경량 모델」 절이 나열한 등급으로** 발행하면 **차단**한다.
- REGISTRY.md 「등급 모델」 절이 티어 값을 적어 두었으면, Claude `Agent`·`Task` 발행의 `model`이 **그 티어의 주 모델**과 맞아야 한다. 생략과 다른 모델은 차단하고, 대체 모델은 `[fallback-ok]`가 있을 때만 통과시킨다(ADR 069). 절이 없으면 `model` 미지정은 통과한다(ADR 040 동작).
- 모델명은 **훅 코드가 아니라 미추적 설치처 데이터**에 둔다(ADR 005).
- 사용자가 명시적으로 "빠르게/가볍게"를 요청한 경우 `[light-ok]`로 통과시킨다(9절 예외의 실행 표현). **`design` 티어는 제외** — 그 금지는 사용자 요청으로 풀리지 않는 별개 조항이다.
- 하네스 로스터 밖, 절 부재, 판독 실패는 통과시킨다(fail-open).

## 비목표

- **Codex 발행의 티어 맞춤** — 「등급 모델」은 Claude Code 라인업의 이름이라 `spawn_agent`에는 걸지 않는다. Codex에는 경량 금지만 적용된다. (2026-12-05 전까지는 Claude를 포함한 모든 티어 적합성이 비목표였다 — ADR 069가 Claude 쪽을 목표로 옮겼다.)
- **추론 등급 강제** — Claude Code의 Agent 도구는 `effort` 파라미터를 노출하지 않는다(실측 2026-08-03: `tool_input` 키는 `description`·`prompt`·`subagent_type`·`model`·`run_in_background`). 서브에이전트는 부모 세션 등급을 상속하며, payload 최상위의 `effort`는 그 상속값이 기록된 것이지 호출 인자가 아니다.
- **우회 불가능성** — 기준 디렉토리를 벗어나거나 로스터 밖 타입을 쓰면 통과한다. 비용·품질 규칙이지 3절 가드레일이 아니다.

## 요구사항

- R1: `PreToolUse`에서 `tool_name`이 Claude 계열의 `Agent`·`Task` 또는 Codex의 `spawn_agent`인 호출만 판정한다. 그 외 도구는 통과.
- R2: (경량 금지 판정) **`tool_input.model`이 없으면 경량 금지에는 걸리지 않는다.** 등급 일치는 R16이 따로 본다. 미지정은 부모 세션 모델 상속이고, 로스터 에이전트는 자기 모델을 박지 않으므로 그 경로가 경량 등급에 닿지 않는다. `inherit`에는 **분기를 두지 않는다** — 경량 목록에 없는 문자열이라 일반 경로로 통과하며, 따로 처리하면 죽은 분기가 된다(초판에서는 차단 대상이라 분기가 필요했다).
- R3: 사용자 메시지에 `[light-ok]`가 있으면 통과한다. Claude `Agent`·`Task`는 `tool_input.prompt`, Codex `spawn_agent`는 `tool_input.message`를 읽는다. **단 `design` 티어에는 닿지 않는다**: 사용자 전역 정책은 경량 예외와 별도로 검증·리뷰·최종 확인의 경량 사용을 절대 금지한다. 그래서 우회 판정은 티어를 읽은 뒤에 한다.
- R4: 역할 이름은 Claude `Agent`·`Task`의 `tool_input.subagent_type`, Codex `spawn_agent`의 `tool_input.agent_type`에서 읽는다. 해당 역할의 티어는 **`.agents/agents/<name>.md` frontmatter의 `tier`**가 원본이다. 이름은 `[A-Za-z0-9_-]+`만 허용해 경로 조작을 배제하며, 티어 미선언·판독 실패는 통과한다.
- R5: 경량 목록은 **REGISTRY.md 「경량 모델」 절의 굵은 라벨 목록**에서 읽는다(`_common.read_lightweight_models`). 판정은 **소문자 + 영숫자 낱말 경계** — 별칭(`haiku`)과 전체 모델 ID(`claude-haiku-4-5-20251001`)를 한 항목이 함께 잡으면서, 낱말 내부의 우연한 일치는 배제한다. 맨 부분 문자열이면 다른 벤더 등급명을 오차단한다(항목 `mini`가 `gemini-2.5-pro`를 막고, 한 글자 항목이 전 발행을 막는다). **빈 항목은 판독기가 걸러낸다** — 집합에 들어가면 어떤 모델에도 매칭돼 fail-open이 fail-closed로 뒤집힌다. **모델명을 훅 코드에 박지 않는 이유는 ADR 005**이며, 설치처 데이터에 두면 판정하면서도 탈모델명이 유지된다(프로필 판독이 쓰는 것과 같은 구조 — ADR 012).
- R6: 티어가 선언돼 있고 지정된 모델이 목록에 걸리면 **exit 2 + stderr**로 차단한다. 메시지는 티어 이름, 지정된 모델, 걸린 목록 항목, 「등급 모델」 절의 값으로 재발행하라는 안내, `[light-ok]` 우회를 담는다(2026-12-05 전에는 미지정 재발행을 안내했다 — R16 아래에서는 그 발행이 막힌다).
- R7: fail-open — 형식 불명 stdin, 정의 부재·판독 실패, `tier` 미선언, **「경량 모델」 절 부재**, 예외는 전부 exit 0 무출력.
- R8: 판독 순서는 **티어 판독(review mode 포함) → 우회 가능 여부 → 경량 매칭(`model`이 있을 때) → 등급 일치(R16)**다. 등급 일치가 생략도 판정하므로 매 발행마다 정의와 REGISTRY.md를 읽는다(2026-12-05 전에는 `model`이 없으면 파일을 읽지 않았다). **우회 가능 여부를 경량 매칭보다 먼저 정하는 것은 성능이 아니라 정확성 때문이다** — 티어를 알기 전에는 그 표식이 닿아도 되는 발행인지 판단할 수 없다(R3).
- R9: 절 판독기는 `_common.py`에 두고 `read_profile`과 **절 파서를 공유한다**(코드 펜스·제목 레벨 처리). 사본을 두면 독립 검증이 잡은 그 수정들을 양쪽에 따로 반영해야 한다.
- R10: 회귀 테스트가 `.agents/hooks/tier-gate_test.py`로 영속되며, **티어도 경량 목록도 실제 저장소에서 읽어** 검증한다(하드코딩 금지).
- R11: 등록은 `.claude/settings.json`(matcher `Agent`)과 `.codex/config.toml` 인라인(matcher `Agent|Task|spawn_agent`) 양쪽. **등록 shim은 훅 파일을 먼저 확인하고 없으면 exit 0으로 빠진다**(`[ -r "$f" ] || exit 0`) — 당시 다른 훅들이 쓰던 무가드 shim(2026-11-27 전 등록이 같은 가드로 통일됨)을 그대로 쓰면 파일 부재·권한 실패 시 인터프리터가 exit 2로 죽고, PreToolUse에서 그 값은 **모든 서브에이전트 발행 차단**을 뜻한다(실측: 파일 없음·`chmod 000`·빈 `CLAUDE_PROJECT_DIR` 전부 exit 2).
- R12: `harness-install`이 설치 인터뷰에서 「경량 모델」 절을 채우고, 채우지 않으면 **훅이 발화하지 않는다는 결과를 사용자에게 말한다.**
- R13: 판정 입력이 gitignore 대상이라 지워지거나 비어도 `git status`에 흔적이 없다. `integrity-check` **R20**이 그 상태를 주간 점검 출력에 드러낸다 — 항목이 있으면 PASS, 없으면 **SKIP**(FAIL이 아니다: 안 채운 설치처는 설계된 상태이고, FAIL이면 새 설치처가 무결성 실패로 시작한다).
- R14: **모드별 티어(`review-tier`)** — 작성 역할이 검증 모드를 겸하는 정의는 frontmatter에 `review-tier: <티어>`를 선언한다(현재 `infra-specialist`: 작성·진단은 `implement`, team-review의 review mode 매니페스트 검증은 `design` — 그 정의의 1·10절). 발행 사용자 메시지(R3과 같은 필드 — Claude `prompt`, Codex `message`)가 `review[\s_-]*mode`(대소문자 무시)에 걸리고 정의가 `review-tier`를 선언하면 **그 티어로 판정한다**. 어느 하나라도 없으면 R4의 정적 `tier`를 쓴다. 이름은 코드가 아니라 정의 파일에 둔다(R4와 같은 이유). 이유: 정적 `tier`만 읽던 동안 review mode 발행이 `[light-ok]` 한 줄로 경량에 열렸다 — 전역 정책이 절대 금지한 경량 검증이다(2026-11-27 하네스 전수 점검 C-06, 실측 rc=0). 그래서 R3의 `design` 우회 금지가 이 경로에도 닿도록 우회 판정 전에 티어를 바꾼다(R8). review mode를 언급만 한 비검증 발행도 `design`으로 올라가지만, 이는 경량을 막는 방향일 뿐 여는 방향이 아니다.
- R15: **입력 디코딩** — stdin을 읽기 전에 `_common.utf8_stdio()`로 stdin도 UTF-8(errors=replace)로 재구성한다. 훅 입력 JSON의 생산자는 콘솔이 아니라 CLI(UTF-8)인데, 한글 Windows(cp949) 로케일이 stdin을 cp949로 디코딩하면 한글 프롬프트가 깨져 JSON 판독이 실패하고 게이트가 R7 fail-open으로 꺼진다(2026-11-27 하네스 전수 점검 C-05 — 같은 입력에서 UTF-8 rc=2, cp949 rc=0 실측). 단일 원본은 `_common.py`(스펙 2026-07-15-hooks-common-bootstrap R1).

- R16: **등급 모델 일치(ADR 069)** — `tool_name`이 `Agent`·`Task`이고 티어가 선언돼 있으며 REGISTRY.md 「등급 모델」 절이 그 티어(R14의 review mode 티어 포함)의 값을 적어 두었으면, `model`이 그 티어의 **주 모델**과 R5의 낱말 경계로 맞을 때만 통과한다. 생략·`inherit`·다른 모델은 exit 2다.
- R17: **대체 모델** — 주 모델 뒤에 적힌 값은 발행 프롬프트에 `[fallback-ok]`가 있을 때만 통과한다. 표식은 대체 목록에 있는 모델만 연다.
- R18: **`[light-ok]`와의 관계** — design이 아닌 티어에서 `[light-ok]`는 R16도 함께 푼다(사용자가 "빠르게/가볍게"를 요청한 일반 작업). design에는 닿지 않는다(R3).
- R19: **절 형식** — ``- **<티어>** — `주` → 대체 `보조` ``. 티어는 굵은 라벨(소문자로 비교), 값은 백틱 토큰이고 **첫 괄호(반각·전각) 앞까지만** 읽는다. 같은 티어가 다시 나오면 첫 줄만 쓴다. **값 구간에 깨진 백틱(공백 든 토큰, 빈 토큰, 짝이 안 맞는 백틱)이 하나라도 있으면 그 줄 전체를 버린다** — 깨진 토큰만 건너뛰면 대체 모델이 주 모델로 승격된다. 판독기는 `_common.read_tier_models`이며 R9의 절 파서를 공유한다.
- R20: **범위·실패 방향** — Codex `spawn_agent`, 로스터 밖 타입, 표에 없는 티어, 절 부재는 R16 판정을 하지 않는다(통과, 경량 금지는 그대로). 메시지는 쓸 주 모델을 `model: "<값>"` 형태로 적고, 대체가 있으면 그 이름과 `[fallback-ok]`를 함께 적는다. 정의가 `review-tier`를 선언했는데 프롬프트가 review mode를 밝히지 않았으면 그 티어와 값도 알려 준다. R6의 경량 차단 메시지는 R16이 걸리는 발행(Claude 도구 + 그 티어의 값 있음)에만 「등급 모델」 값을 안내하고, 그 밖(Codex·절 부재)에는 생략(=상속) 안내를 유지한다.
- R22: **역할 줄(2026-12-06)** — 「등급 모델」의 굵은 라벨이 역할 이름이면 그 역할의 발행에는 그 줄이 티어 줄보다 먼저다(R16의 '그 티어의 주 모델'을 이 순서로 읽는다). 경량 금지(R5·R6)와 우회 가능 여부(R3·R18)는 계속 티어로 판정한다. review mode 표기로 `review-tier`를 쓴 발행(R14)에는 역할 줄을 쓰지 않고 그 티어 줄을 따른다(두 티어가 같아도 마찬가지). `integrity-check` R20은 에이전트 정의 파일 이름을 알려진 라벨로 받고, 역할 줄은 티어 줄의 부재를 덮지 않는다.
- R21: **가시성** — `integrity-check` R20이 「등급 모델」 절의 상태도 드러낸다. 값이 있으면 `PASS R20 tier models`, 절이 없거나 비었으면, 또는 에이전트 정의가 선언한 티어 중 표에 줄이 없는 것이 있으면 그 티어 이름과 함께 SKIP이다(FAIL 아님 — R13과 같은 이유, 부분 표는 설계상 허용). **적었는데 판정에 안 쓰이는 줄은 FAIL이다** — 에이전트 정의(`tier`·`review-tier`)가 선언하지 않은 티어 이름(오타)과, R19로 버려진 티어. 그 티어의 게이트가 초록 줄 뒤에서 잠들기 때문이다.
- R23: **주 모델 가용성(2026-12-06, ADR 070)** — R16의 줄에 대체 모델이 있으면 발행 전에 주 모델을 한 턴짜리 `claude -p` 프로브로 확인한다(설정·MCP·CLAUDE.md·도구 없이, 임시 디렉토리 cwd, 20초 한도). `is_error: false`면 「씀」, `api_error_status` 429·529면 「못 씀」, 그 밖은 판정 불가다. 「못 씀」의 사유는 CLI 오류문을 600자로 자른 뒤 URL(결제 링크)을 빼고 300자까지 옮긴다. 주 모델 발행은 「못 씀」이면 exit 2이고 메시지가 대체 모델 `model: "<값>"`·`[fallback-ok]`·프로브 사유를 적는다. `[fallback-ok]` 대체 발행은 「씀」이면 exit 2이고 주 모델을 적는다. 판정 불가는 양쪽 다 통과한다. 대체가 없는 줄은 확인하지 않는다. 따라서 「주 모델을 쓸 수 없음」은 확인 결과가 한도·과부하이거나 판정 불가일 때다 — 주 모델이 응답하는데 난 그 밖의 발행 실패(500 등)는 대체로 넘기지 않고 주 모델로 한 번 다시 발행하며, 다시 실패하면 세션이 보고한다(ADR 070 결정 7).
- R24: **확인 캐시** — 판정 결과만 `_workspace/.model-probe/<모델>.json`에 기록한다(`_workspace/`가 없으면 기록하지 않음). 「못 씀」은 600초 동안 양쪽 발행이, 「씀」은 900초(15분) 동안 주 모델 발행만 믿는다. 대체 발행은 「씀」 캐시를 믿지 않고 새로 확인한다. 나이가 음수면 만료다.
- R25: **정밀 수정 줄(2026-12-11, ADR 073)** — `implement` 티어로 판정되는 Claude `Agent`·`Task` 발행의 프롬프트에 `[precision-edit]`가 있고 「등급 모델」 절에 `precision-edit` 줄이 있으면, 그 발행은 역할 줄·티어 줄 대신 `precision-edit` 줄로 R16·R17·R23을 판정한다. review mode(R14)로 티어가 바뀐 발행, `implement`가 아닌 티어, Codex `spawn_agent`에는 닿지 않는다. 줄이 없으면 표식은 아무것도 바꾸지 않는다(fail-open). 경량 금지(R5·R6)와 `[light-ok]`(R18)는 그대로 티어로 판정한다. 표식 없이 `implement` 발행이 `precision-edit` 줄의 주 모델로 막히면 메시지가 표식을 알려 준다. `integrity-check` R20은 `precision-edit` 라벨을 판정에 쓰이는 줄로 인정한다. **표식은 발행자가 붙인다** — 붙일 수정의 기준(정확성이 문장·조건·술어 하나의 범위에 달린 수정)은 `orchestrate` 「Precision edits」 한 곳이 정하고 훅은 판단하지 않는다. 폐기된 표식 `[harness-edit]`는 표식으로 읽지 않는다(별칭 없음). 오남용의 결과는 비용 상승뿐이고(줄의 값은 설치처 데이터), 경량 금지를 열 수 없다.

## 인터페이스 / 설계 개요

- 입력: stdin JSON(`tool_name`, `tool_input`). 기준 디렉토리는 `CLAUDE_PROJECT_DIR`(부재 시 cwd).
- 판정 입력 3종: `.agents/agents/<name>.md`(티어), `REGISTRY.md` 「경량 모델」 절(등급 이름), `REGISTRY.md` 「등급 모델」 절(티어별 주·대체 모델).
- 출력: 차단 시 stderr 한 단락 + exit 2, 그 외 무출력 exit 0.
- 부수 효과: 판정 입력은 파일 읽기뿐(frontmatter 4KiB + REGISTRY.md)이다. **R23부터 예외 둘** — 대체가 적힌 줄의 발행이면 `claude -p` 하위 프로세스를 한 번 띄울 수 있고(설정·도구 없이, 임시 디렉토리 cwd, 20초 한도), 판정이 선 결과를 `_workspace/.model-probe/<모델>.json`에 쓴다(R24).

판정 흐름(2026-12-06 기준):

```mermaid
flowchart TD
  A["Agent/Task/spawn_agent 발행"] --> B{"역할에 tier 선언?"}
  B -- "아니오" --> P["통과"]
  B -- "예" --> C["티어 확정 — review mode면 review-tier"]
  C --> D{"model이 경량 목록에 걸림?"}
  D -- "예" --> E{"design 아님 + light-ok?"}
  E -- "예" --> P
  E -- "아니오" --> X["차단: 경량 금지"]
  D -- "아니오/생략" --> F{"Claude 도구 + 판정 줄 있음? (implement·review mode 아님·[precision-edit] → precision-edit 줄, 다음 역할 줄, 다음 티어 줄)"}
  F -- "아니오" --> P
  F -- "예" --> G{"design 아님 + light-ok?"}
  G -- "예" --> P
  G -- "아니오" --> H{"model = 주 모델?"}
  H -- "예" --> J{"대체가 적힌 줄?"}
  J -- "아니오" --> P
  J -- "예" --> K{"주 모델 확인(캐시)"}
  K -- "한도·과부하" --> Z["차단: 대체 + fallback-ok로 바로 재발행"]
  K -- "응답·판정 불가" --> P
  H -- "아니오" --> I{"대체 모델 + fallback-ok?"}
  I -- "예" --> L{"주 모델 새로 확인(「못 씀」 캐시만 신뢰)"}
  L -- "응답" --> W["차단: 주 모델로 재발행"]
  L -- "한도·과부하·판정 불가" --> P
  I -- "아니오" --> Y["차단: 써야 할 값 안내"]
```

## 완료 기준 (테스트 가능한 형태)

- [x] C1 (R4·R5·R6): 경량 모델 지정 + 티어 선언 → exit 2, stderr에 모델명·티어명·9절 지시.
- [x] C2 (R5): 전체 모델 ID·대문자·앞뒤 공백 전부 차단(낱말 경계 매칭).
- [x] C3 (R2): 「등급 모델」 절이 없을 때 `model` 미지정 → exit 0 무출력. 절이 있을 때는 C26이 판정한다.
- [x] C4 (R2): `inherit`(`Inherit`·` INHERIT ` 포함) → exit 0 무출력 — 전용 분기 없이 일반 경로로.
- [x] C5 (비목표): 비경량 모델(상위·표준·임의 문자열) → 통과. 티어 적합성은 보지 않는다.
- [x] C6 (R3): explore 티어 + 프롬프트에 `[light-ok]` → 통과.
- [x] C7 (R4): 로스터 밖 `subagent_type`(general-purpose) + 경량 → 통과.
- [x] C8 (R7): 「경량 모델」 절 부재 → 통과.
- [x] C9 (R1): 다른 도구(`Bash`) → 통과.
- [x] C10 (R7): 빈 입력·비JSON·배열·`tool_input: null` → 통과 무출력.
- [x] C11 (R7): 기준 디렉토리에 정의가 없음 → 통과.
- [x] C12 (R7): 내부 예외 → 통과.
- [x] C13 (R6): `BLOCK_EXIT`가 리터럴 2 — 0·1 변이가 스위트를 통과하지 못한다.
- [x] C14 (R1): `tool_name`이 `Task`인 경로도 판정한다 — 갈래 제거 변이가 잡힌다.
- [x] C15 (R10): `python3 .agents/hooks/tier-gate_test.py` 전 케이스 통과, 티어와 경량 목록 모두 실제 저장소에서 읽는다.
- [x] C16 (R9): `_common_test.py` C6~C9 — 두 판독기가 절 파서를 공유하고, 절 밖 산문·코드 펜스를 읽지 않으며, 제목 괄호를 허용한다.
- [x] C17 (R3): `design` 티어 + 경량 + `[light-ok]` → **차단**, stderr가 우회 부재 사유를 밝힌다.
- [x] C18 (R5): 항목 `mini`일 때 `gemini-2.5-pro` 통과, `mini`·`gpt-4-mini`·`MINI-2` 차단.
- [x] C19 (R5): 빈 라벨 항목만 있는 절 → 어떤 모델도 차단하지 않는다.
- [x] C20 (R13): 「경량 모델」 절의 상태가 `integrity-check` R20에 뜬다 — 항목 있음 PASS / 없음 SKIP(FAIL 아님).
- [x] C21 (R1·R11): `tool_name=spawn_agent` 경로도 같은 판정을 거치며, `integrity-check` R18이 Codex 매처와 두 발행 게이트의 허용 도구명 집합을 대조한다.
- [x] C22 (R3·R4): Codex 형식의 `agent_type=judge` + 경량은 차단하고, explore 역할의 `message`에 `[light-ok]`가 있으면 통과한다. R18은 역할·메시지 필드 매핑도 고정한다.
- [x] C23 (R14·R3): `tier: implement` + `review-tier: design` 정의(픽스처 `builder`) + 경량 + `[light-ok]` + review mode 표기(`REVIEW MODE`·`review mode`·Codex `message`의 `Review mode`) → 전부 **차단**, stderr에 우회 부재 사유(`test_c23_review_mode_takes_the_declared_review_tier`). 표기 변형(`Review-Mode`·`review_mode`·붙여 쓴 `REVIEWMODE`)도 같은 판정이다 — 리터럴 `review mode`만 잡으면 이 케이스가 빨개진다(`test_c23_review_mode_spelling_variants_are_recognized`). 판정 입력도 실제 정의에서 온다 — 저장소의 `infra-specialist`는 `tier` `implement`·`review-tier` `design`, `implementer`는 `review-tier` 없음(`Wiring.test_infra_specialist_declares_design_review_tier`).
- [x] C24 (R15): 한글 프롬프트·설명을 원 바이트 UTF-8(`ensure_ascii=False`)로 보낸 design 티어 경량 발행이 실제 프로세스 경계에서 `PYTHONIOENCODING=utf-8`·`cp949` 모두 exit 2(`test_c24_utf8_payload_decides_under_a_cp949_locale`). `\u` 이스케이프된 ASCII 입력은 로케일과 무관하게 초록이라 이 기준을 검증하지 못한다.
- [x] C26 (R16·R20): 「등급 모델」 절(design `fable`→`opus`, implement·explore `sonnet`)이 있을 때 design·implement·explore 역할의 `model` 생략 → exit 2, stderr에 그 티어의 주 모델 `` `fable` ``·`` `sonnet` ``(`test_c26_omitted_model_is_blocked_with_the_value_to_use`).
- [x] C27 (R16): 주 모델은 별칭·전체 ID·대소문자·공백 변형 모두 통과(`fable`·`claude-fable-5-2`·` FABLE `·`claude-sonnet-5-5`).
- [x] C28 (R16): 다른 티어의 모델(design+`sonnet`, implement+`fable`·`opus`, explore+`inherit`) → exit 2, stderr에 지정한 값.
- [x] C29 (R17): design+`opus` → exit 2, stderr에 `[fallback-ok]`. 같은 발행에 표식이 있으면 통과. 표식이 있어도 대체 목록 밖(`sonnet`)이면 exit 2.
- [x] C30 (R14·R16): `review-tier: design` 정의의 review mode 발행은 design 값을 요구한다(`sonnet` 차단·`fable` 통과).
- [x] C31 (R18): explore+`haiku`+`[light-ok]` 통과, design+생략+`[light-ok]` 차단.
- [x] C32 (R20): Codex `spawn_agent` 생략, 로스터 밖 타입, 표에 없는 티어, 「등급 모델」 절 부재 → 통과 무출력.
- [x] C33 (R1·R16): `Task` 도구명도 등급 일치를 판정한다.
- [x] C35 (R16): 주 모델은 낱말 경계로만 맞는다(`notfable`·`fabler`·`sonnetx` 차단).
- [x] C36 (R20): 생략 차단 메시지에 `model: "fable"`, 대체 `` `opus` ``, `[fallback-ok]`가 있다.
- [x] C37 (R8·R16): 절이 있어도 경량 금지가 먼저다 — explore+`haiku` 차단(메시지에 표의 값 `` `sonnet` ``), design+`haiku`+`[fallback-ok]`+`[light-ok]` 차단.
- [x] C38 (R20): Codex 발행과 절 부재 설치처의 경량 차단 메시지는 「등급 모델」을 언급하지 않고 상속 안내를 유지한다.
- [x] C39 (R20): `review-tier` 정의의 발행이 review mode를 밝히지 않아 막히면 메시지가 review mode와 그 티어 값(`` `fable` ``)을 알려 준다.
- [x] C40 (R18): design이 아닌 티어는 `[light-ok]`로 생략·`opus`가 통과하고, design은 `[light-ok]`+`sonnet`·`opus`가 차단된다(`test_c31_light_ok_lifts_the_mapping_only_off_design` — 경량 판정을 거치지 않는 경로라 R18 분기를 지우면 빨개진다).
- [x] C42 (R16): 정의의 티어 이름 대소문자(`tier: Design`)가 달라도 표의 값과 맞춰 판정한다(`test_c42_tier_name_case_does_not_open_the_gate`).
- [x] C41 (R19·R21): 깨진 백틱 줄은 통째로 버려진다(`` `fable 5.2` → `opus` ``가 `opus`를 주 모델로 만들지 않는다 — `_common_test` `test_malformed_backtick_drops_the_whole_item`). `integrity-check_test` `test_tier_models_must_name_declared_tiers`가 오타 티어·버려진 티어의 FAIL을, `test_uncovered_declared_tier_is_visible`이 줄 없는 선언 티어의 SKIP을 고정한다.
- [x] C34 (R19): `_common_test.py` `TierModels` — 주·대체 순서와 소문자화, 괄호 설명 안의 백틱(`[light-ok]`)은 값이 아님, 다른 절·코드 펜스·값 없는 줄·판독 실패는 빈 결과, 중복 티어는 첫 줄. `integrity-check_test.py`의 `test_tier_models_state_is_reported`가 R21의 PASS/SKIP을 고정한다.
- [x] C43 (R22): 역할 줄 `judge` — `opus` → 대체 `fable`이 있으면 `judge`는 `opus` 통과, `fable`은 차단(메시지 `model: "opus"`), `fable`+`[fallback-ok]` 통과, 생략은 `opus` 안내. 같은 design 티어의 다른 역할(`planner`)은 티어 줄 `fable`을 따른다.
- [x] C44 (R22): 역할 줄에 경량(`haiku`)을 적어도 design 티어 역할의 경량+`[light-ok]` 발행은 차단된다(우회 없음). `integrity-check_test` `test_a_role_line_is_a_known_label`이 역할 라벨의 PASS를 고정한다.
- [x] C45 (R22·R14): 역할 줄 `builder` — `opus`가 있어도 review mode 발행은 design 줄(`fable`)을 따른다(`opus` 차단, `fable` 통과). 작성 발행은 역할 줄 `opus`로 통과한다. `integrity-check_test` `test_a_role_line_does_not_cover_a_missing_tier_line`이 역할 줄만 있는 절의 SKIP을 고정한다.
- [x] C25 (R14): review mode 표기가 없는 같은 정의의 발행은 선언된 `implement` 티어 그대로다 — 경량 + `[light-ok]` → 통과 무출력, 표식 없음 → 차단(stderr에 `implement`)(`test_c25_review_tier_needs_the_review_mode_marker`).
- [x] C46 (R23): 주 모델 발행 + 「못 씀」 → exit 2, 메시지에 `model: "opus"`·`[fallback-ok]`·프로브 사유(`test_c46_unavailable_primary_is_blocked_toward_the_fallback`).
- [x] C47 (R23): 주 모델 발행 + 「씀」·판정 불가 → 통과, 프로브는 주 모델 이름으로 한 번 불린다.
- [x] C48 (R23): `[fallback-ok]` 대체 발행 + 「씀」 → exit 2(`model: "fable"`), 「못 씀」·판정 불가 → 통과.
- [x] C49 (R23): 대체가 없는 줄(`sonnet`)은 프로브를 부르지 않는다.
- [x] C50 (R24): 캐시 신뢰 규칙 — 신선한 「못 씀」은 양쪽, 「씀」은 주 모델 발행만, 만료·음수 나이는 새로 확인, 판정 불가는 기록 안 함, `_workspace/` 없으면 만들지 않음.
- [x] C51 (R23): 프로브 판정(429·529 → 못 씀, 404·빈 출력·비 JSON·시간 초과·CLI 없음·이상한 이름 → 판정 불가)과 명령 형태(`--setting-sources ""`, `--tools ""`, 임시 디렉토리 cwd, 20초). 실환경: 2026-12-06 Fable 한도 상태에서 실제 훅이 architect+`fable`을 exit 2로 막고 `opus`+`[fallback-ok]`를 통과시켰다.
- [x] C52 (R25): `precision-edit` — `opus` 줄과 `implement` 역할(`builder`) 발행 + `[precision-edit]` → `opus` 통과, `sonnet`·생략 차단(메시지 `model: "opus"`와 `precision-edit` 줄로 판정했다는 안내). 줄이 없는 C55의 차단 메시지에는 그 안내가 없다.
- [x] C53 (R25): 표식 없는 `implement` 발행은 티어 줄(`sonnet`)을 따른다 — `opus` 차단, 메시지에 `[precision-edit]` 안내. 주 모델이 아닌 다른 값(`fable`)으로 막히면 안내하지 않는다. 폐기된 `[harness-edit]`만 있는 `opus` 발행도 표식 없는 발행으로 차단된다(메시지 `model: "sonnet"`).
- [x] C54 (R25): `implement`가 아닌 티어에는 닿지 않는다 — explore(`collector`)+`opus`+표식 차단, design(`judge`)+`fable`+표식 통과·`opus`+표식 차단. review mode 발행(`builder`+review mode+표식)은 design 줄(`fable`)을 따른다.
- [x] C55 (R25): `precision-edit` 줄이 없으면 표식은 무효 — `builder`+`sonnet`+표식 통과, `opus`+표식 차단.
- [x] C56 (R25): 표식이 경량 금지를 열지 않는다 — `builder`+`haiku`+표식 차단. Codex `spawn_agent`+표식+생략은 통과(등급 일치 미적용).
- [x] C57 (R25): `precision-edit` 줄의 대체는 `[fallback-ok]`와 함께만 통과한다(`fable`+표식 차단, `fable`+표식+`[fallback-ok]` 통과). `integrity-check_test`가 `precision-edit` 라벨을 R20 PASS로 고정한다.
- [x] C58 (R25·R23): 표식 발행의 가용성 확인은 `precision-edit` 줄의 주 모델(`opus`)로 한다 — `opus`+표식+「못 씀」 차단(메시지 `model: "fable"`·`[fallback-ok]`), `fable`+표식+`[fallback-ok]`+「씀」 차단(`model: "opus"`). 두 경우 모두 프로브가 `opus`로 불린다.

## 미해결 질문

- **Codex 실세션 차단 관측** — 현재 호출 표면의 도구명은 `spawn_agent`로 확인했고 stdin 회귀 테스트도 고정했다. 다만 이 개인 설치처에서 사내 프로필 차단을 실제 세션으로 관측하지는 않았다.
- **차단 경로의 실환경 관측** — 반전 후의 차단(경량 지정)은 stdin 실행으로만 확인했다. 실제 세션에서 경량을 지정할 일이 드물어(그것이 목적이다) 관측 기회 자체가 적다.
- **explore 과소모의 재발 규모** — 2026-12-05 등급 일치(R16)로 Claude 발행에서는 닫혔다. Codex 발행은 여전히 문서 규칙이다.
- **등급 일치의 실세션 관측** — 근거 발행 68건을 stdin으로 재판정했다(위반 48건 전부 exit 2, 준수 20건 전부 통과). 새 세션이 차단 메시지를 받고 주 모델로 재발행하는 흐름은 다음 실사용에서 관측한다.

## 변경 이력

| 날짜 | 변경 내용 | 대상 | 사유 |
|---|---|---|---|
| 2026-08-03 | 초안 작성 및 구현 | 전체 | 9절 표가 선언 이래 적용된 적 없음을 실측(07-22까지 검증 25건이 표준 모델, 07-25부터 explore가 상위 21/표준 3으로 역전). 사용자 요청 — 문서 규칙 추가가 아니라 발행 지점의 강제로 처리 |
| 2026-08-03 | 독립 검증 BLOCK 반영 — `inherit` 우회 차단(R2·C12), 등록 shim fail-open(R7), 구간별 수치 정정과 상태 의존 표기, matcher 미관측 항목 명시, ADR 037 연결 | R2·R7, C12, 배경 표, 미해결 질문, 훅·테스트, `.claude/settings.json`, `.codex/config.toml` | reviewer BLOCK(High 1·Med 5·Low 7) — F2 등록 shim이 fail-closed라 훅 파일 부재 시 전 발행이 막혔고(재현), F6 `model: "inherit"`이 통과했으며(재현), F3 25/37은 전 구간 수치인데 07-25 이후로 귀속했다. F5로 ADR 037을 신설했다 |
| 2026-08-04 | **판정 반전(ADR 040)** — 미지정·`inherit` 통과(R2), 경량 목록 판정 신설(R5), `[light-ok]` 우회(R3), 판독기 `_common` 공유(R9), `harness-install` 인터뷰 항목(R12). 완료 기준을 C1~C16으로 재작성하고 「티어 적합성 미판정」을 한계에서 비목표로 옮김 | 전체(목표·비목표·R1~R12·C1~C16·배경 「왜 반전했나」), `.agents/hooks/tier-gate.py`, `tier-gate_test.py`, `_common.py`, `_common_test.py`, `REGISTRY.md`(미추적) | **사용자 지적**: "tier-gate가 문제 있다는 거였어". 초판이 사용자 전역 정책의 기본값(`model` 미명시)을 차단했고, 상속이 닿을 수 없던 경량 경로를 명시 강제로 열었다. **그 위반이 훅 신설 당일 실현됐다** — 훅 메시지의 지시를 따른 재발행이 경량 모델이었고 훅은 값을 안 보므로 통과시켰다. 초판이 더 무겁다고 지목한 "검증 25건이 표준 모델"도 지정 여부만 보는 게이트는 못 막는다. 값 판정을 하면서 ADR 005를 지키는 방법은 이름을 코드가 아닌 설치처 데이터에 두는 것이고, 프로필 판독(ADR 012)이 이미 그 구조다 |
| 2026-08-04 | 독립 검증 BLOCK 반영 — `[light-ok]`의 design 티어 차단(R3·C17), 낱말 경계 매칭(R5·C18), 빈 항목 방어(R5·C19), `integrity-check` R20 신설(R13·C20), R8 판독 순서 정정, `inherit` 전용 분기 제거 | R3·R5·R8·R13, C2·C4·C6·C17~C20, 목표·미해결 질문, `.agents/hooks/tier-gate.py`, `tier-gate_test.py`, `_common.py`, `.agents/hooks/integrity-check.py`, `integrity-check_test.py`, `AGENTS.md`, `AGENTS.ko.md`, `.agents/skills/orchestrate/SKILL.md`, `REGISTRY.md`(미추적 — 지식 소스 경로 정정) | reviewer BLOCK(must-fix 1·should-fix 3·low 6). **F1(must-fix)**: 표식을 티어 판정 앞에 둬서 `reviewer`+경량+`[light-ok]`가 실측으로 통과했다 — 전역 정책의 절대 금지와 `reviewer.md`·`integrator.md`의 무조건 서술을 한 단어로 뚫었다. **F2**: 맨 부분 문자열이 `gemini-2.5-pro`를 오차단(항목 `mini`). **F3**: "상속은 경량에 닿지 않는다"가 로스터 밖에서 반증됨(2026-08-02 로그) → 한정 명시. **F5**: 빈 항목 변이가 전 발행을 막는데 스위트가 못 잡음. **F9**: 미추적 판정 입력의 삭제가 무흔적 → R20. **F10**: 지식 소스 진입점 경로 오기(`GeekNews/주제/` 하위 디렉토리 없음) — 정정 후 실제 조회함. 델타 회귀: tier-gate 20건, 훅 스위트 9종 OK, integrity 47 pass 0 fail, F1 재현 케이스 실측 차단 |
| 2026-08-14 | Codex `spawn_agent`의 도구명과 실제 페이로드 필드(`agent_type`·`message`)를 판정 대상에 추가하고 R18에 드리프트 검사를 연결 | R1·R3·R4·C21·C22·미해결 질문, `.agents/hooks/tier-gate.py`, `tier-gate_test.py`, `integrity-check.py`, `integrity-check_test.py` | 1차 수정은 도구명만 맞추고 Claude 필드를 계속 읽어 Codex의 design 경량 발행이 통과했다. 실제 Codex 형식의 실패 테스트로 재현한 뒤 역할·메시지 매핑을 고정함 |
| 2026-12-05 | **등급 모델 일치(ADR 069)** — R16~R21, C26~C42 신설(C35~C41은 독립 검증 BLOCK 반영 — 깨진 백틱 승격 F3, R18 미고정 F2, 경량 메시지 범위 F4, R20 오타 티어 F5, review mode 안내 F6, 변이 생존 F9). R2·R6·R8·C3·목표·비목표 개정(미지정 통과는 「등급 모델」 절이 없을 때만) | 전체, `.agents/hooks/tier-gate.py`, `tier-gate_test.py`, `_common.py`, `_common_test.py`, `integrity-check.py`, `integrity-check_test.py`, `REGISTRY.md`(미추적) | 사용자 지적("이어하기에서 작업별 모델 설정이 제대로 안 된다"). 12월 로스터 발행 68건 중 생략 36, design 비최상위 18(`opus` 직접 지정 12) 실측. 사용자 결정: design=Fable, 쓸 수 없으면 Opus 대체, implement=Sonnet |
| 2026-11-27 | 모드별 티어 R14(`review-tier` 키 + review mode 표기)와 stdin UTF-8 디코딩 R15 신설, C23~C25 신설 | R14·R15, C23~C25, `.agents/hooks/tier-gate.py`, `tier-gate_test.py`, `_common.py`, `.agents/agents/infra-specialist.md`(frontmatter) | 하네스 전수 점검 — C-06: `infra-specialist`의 review mode(design 티어 검증)가 정적 `tier: implement`로 판정돼 `[light-ok]`로 경량에 열림(실측 rc=0). C-05: cp949 로케일의 stdin 디코딩이 한글 프롬프트에서 판독 실패 → fail-open으로 게이트가 꺼짐(실측) |
| 2026-12-06 | 주 모델 가용성 R23·R24, C46~C51 신설(ADR 070). 독립 검증 BLOCK 반영 — 부수 효과 설명·흐름도 갱신(F3), 「발행 실패」 범위 명시(F4), 이어받기 캐시 시험(F2), 사유의 URL 제거(F8)·시간 초과·stdin·캐시 수명 고정(F6·N4), 정규식 전 길이 제한(N1) | R23·R24, C46~C51, 인터페이스(부수 효과·흐름도), `.agents/hooks/tier-gate.py`, `tier-gate_test.py` | 사용자 요청: 상위 모델은 쓸 수 있는지 먼저 확인하고, 못 쓰면 대체로 바로 열고, 작업 중 한도면 대체로 이어서. Fable 한도 상태에서 발행이 열린 뒤 429로 끝나는 것을 실측 |
| 2026-12-06 | 역할 줄 R22, C43~C45 신설(독립 검증 BLOCK 반영 — 실제 REGISTRY 시험 F1, review mode에 역할 줄 미적용 F3, 역할 줄이 티어 부재를 덮지 않음 시험 F4) | R22, C43~C45, `.agents/hooks/tier-gate.py`, `tier-gate_test.py`, `integrity-check.py`, `integrity-check_test.py`, `REGISTRY.md`(미추적) | 사용자 결정: architect는 Fable, 리뷰어는 Opus. 티어 대신 역할 단위 지정이 필요했다(ADR 069 개정) |
| 2026-12-11 | **R25 하네스 자산 수정 줄(ADR 073)** — `implement` 발행에 `[harness-edit]` 표식이 있으면 「등급 모델」의 `harness-edit` 줄로 판정. C52~C58 신설 | R25, C52~C58, 흐름도 F 노드, 훅·테스트, `_common.py`, `integrity-check.py`(R20) | 사용자 결정(2026-12-11) — 하네스 규칙 문서처럼 문장 범위가 핵심인 수정은 구현자도 상위 모델로. 같은 날 Sonnet 구현자의 하네스 압축 3건이 첫 리뷰에서 전부 BLOCK이었다. 재작업 3건 중 2건이 새 필수 결함을 냈는데, 그중 orchestrate의 D1은 리뷰어 자신이 제안한 문구에서 나왔다(`_workspace/harness-diet/phase2_reviewer-ws{1,2,3}_report.md`). 독립 검증에서 BLOCK, 필수 1건(변경 이력 누락)과 권고 S1~S6을 반영했다(`phase4_reviewer-harness-edit_report.md`) |
| 2026-12-11 | **R25 개명·기준 재설정(ADR 073 개정)** — 표식·줄 `harness-edit` → `precision-edit`, 기준을 「하네스 자산」(위치)에서 「정확성이 문장·조건·술어 하나의 범위에 달린 수정」(성격)으로 바꾸고 그 정의를 `orchestrate` 「Precision edits」 한 곳에 둠. 폐기 표식은 별칭 없이 무효(C53에 시험 추가). C52~C58 이름 갱신 | R25, C52~C58, 흐름도 F 노드, 날짜 줄, `.agents/hooks/tier-gate.py`, `tier-gate_test.py`, `_common.py`, `integrity-check.py`, `integrity-check_test.py`, `REGISTRY.md`(미추적) | 사용자 정정(2026-12-11): "하네스 수정 시만 opus 가 아니라 저정도 수준의 수정이면 implement 를 opus 정도의 상위 모델로 한다는거 아녔나?" — 앞선 권고의 기준은 수정의 성격이었는데 첫 구현이 위치로 잘못 묶었다 |
| 2026-12-21 | **R24 「씀」 캐시 TTL 180초 → 900초(15분)** — 장시간 세션의 사전 프로브(`claude -p`, 회당 입력 ~560토큰) 빈도를 최대 5배 축소. 「못 씀」(600초)·대체 발행 재프로브·작업 중 429/529 자동 폴백은 무변경 | R24, `.agents/hooks/tier-gate.py`, `.agents/hooks/tier-gate_test.py` | 사용자 요청(비용·호출 추가 최적화) — Windows 호환 `.claude/settings.json` python 탐색 가드는 그대로 유지 |
