# 스펙: 하네스 무결성 기계 점검 스크립트 (integrity-check)

- **상태**: 구현됨 (2026-07-25 — Codex 런타임 계약 R18·토큰 예산 R19 포함)
- **날짜**: 2026-07-19
- **대상 코드**: `.agents/hooks/integrity-check.py` (+ 회귀 테스트 `.agents/hooks/integrity-check_test.py`)
- **관련**: docs/proposals/2026-07-19-oh-my-openagent-adoption.md (채택 ②), AGENTS.md 8절 승격 원칙, harness-review 주간 무결성 점검

## 1. 배경

harness-review 주간 점검의 "구조 무결성" 단계(심링크·frontmatter·`.claude/` 실파일·인덱스 정합)는 현재 **모델이 파일을 읽어 절차로 판정**한다. 이 방식은 ⓐ 비결정적이고(같은 결함을 회차에 따라 놓칠 수 있음) ⓑ 매주 하네스 파일 재독 토큰을 쓴다(무신호 보고 112k 토큰 실측이 일일 상한 신설의 근거였던 것과 같은 계열). 전부 기계 판정 가능한 항목이라 8절 승격 원칙("기계적 차단이 가능하면 훅으로")의 적용 대상이며, oh-my-openagent의 meta-audit 테스트(문서-현실 불일치 시 CI 실패)가 방향을 실증했다. tdd-gate·secret-gate에 이은 세 번째 "문서 규칙 → 실행 계층" 승격이다.

## 2. 목표

주간 무결성 점검의 기계 판정 항목을 파이썬 스크립트 1개의 **결정론적 PASS/FAIL 리포트**로 대체한다. harness-review 주간 서브에이전트는 이 스크립트를 Bash 1회로 실행하고, 남는 일은 의미 판정(레지스트리 정합·규칙 충돌 등)뿐이다.

## 3. 비목표

- **커밋 차단 게이트가 아니다** — 리포트 전용. 차단 승격 여부는 운용 관찰 후 별도 판정.
- 진화 신호 스캔(8절 ①~④)의 대체가 아니다 — 신호는 의미 판정이라 모델 몫.
- 하위 프로젝트(`.agents/projects/`, `project/`) 검사는 범위 밖 — 설치처별 데이터라 보편 불변식이 없다.
- 자동 수정(fix) 기능 없음 — 발견은 metaskill 제안 경로로 흐른다.

## 4. 요구사항

레포 루트(스크립트 위치 기준 상대 탐색, `CLAUDE_PROJECT_DIR` 부재 시 cwd 폴백 — `_common.py` 관례)에서 다음을 검사한다:

- **R1 심링크**: `.claude/agents` → `../.agents/agents`, `.claude/skills` → `../.agents/skills` (readlink 일치).
- **R2 `.claude/` 실파일 침입**: `.claude/` 직속에 심링크·허용 목록(`settings.json`, `settings.local.json`) 외 항목이 있으면 FAIL (§11 우회 신호). 단, **git이 무시하는 항목은 제외**한다(`git check-ignore` 판정 — `.gitignore`와 머신 로컬 `.git/info/exclude` 모두 포함): CLI 런타임 산출물(예: 현재 존재하는 `.claude/scheduled_tasks.lock`)은 하네스 우회가 아니라 도구 동작이고, 이를 FAIL로 잡으면 완료 기준 2가 구조적으로 성립 불가다. 이 제외 동작은 테스트 픽스처로 검증한다(무시된 파일 → PASS, 추적 가능한 침입 실파일 → FAIL).
- **R3 스킬 frontmatter**: `.agents/skills/*/SKILL.md` 각각 — 첫 줄 `---`, `description:` 키 존재, LF 개행(CRLF 검출 시 FAIL).
- **R4 에이전트 frontmatter**: `.agents/agents/*.md` 각각 — `name`/`description`/`tools`/`tier` 키 존재(§10).
- **R5 MOC 정합**: `docs/adr/`·`docs/specs/`·`docs/proposals/`의 `.md` 파일 ↔ `docs/README.md` 링크의 **양방향 대조** — 파일은 있는데 인덱스에 없음 / 인덱스에 있는데 파일 없음 모두 FAIL. 이름이 `.md`로 끝나는 디렉터리는 문서가 아니다.
- **R6 CLAUDE.md 첫 줄**: `@AGENTS.md` 임포트(ADR 021) 유지 여부.
- **R7 gitignore 필수 항목**: `.gitignore`에 다음 패턴이 원문 그대로 존재 — `_workspace/`, `project/`, `REGISTRY.md`, `.agents/projects/*`, `!.agents/projects/README.md`, `.codex/*`, `!.codex/agents/`, `.codex/agents/*`, `!.codex/agents/*.toml` (ADR 005·006·027, 2026-07-19 현행 .gitignore 실측 표기).
- **R8 출력·종료 코드**: 항목별 `PASS`/`FAIL <사유·경로>` 한 줄씩 + 말미 요약 1줄. 문제 0건이면 exit 0, 1건 이상이면 exit 1. 출력 라벨은 영어(소비자는 harness-review 서브에이전트 — §15), 사용자 보고는 그 에이전트가 한국어로 소화.
- **R9 오류 처리**: 검사 대상 부재·읽기 실패는 해당 항목 FAIL로 보고(조용한 통과 금지 — 점검 도구는 게이트와 달리 fail-loud가 맞다). 스크립트 자체 예외로 전체가 죽지 않게 항목 단위 격리.
- **R10 의존성**: 표준 라이브러리만(§16 사다리 3) — 서드파티 설치 불요.
- **R11 설치처 범위**: 지원 대상은 macOS·Linux 심링크 설치처다(ADR 019와 같은 범위). §11이 허용하는 **심링크 불가 설치처(sync 스크립트 대체)에서는 R1·R2를 SKIP으로 판정하고 사유를 출력**한다(FAIL 아님) — 판별은 `.claude/agents`가 심링크가 아니면서 해당 설치가 ADR 기록상 sync 방식인 경우인데, 스크립트는 ADR을 읽지 않으므로 단순화한다: `.claude/agents`가 심링크가 아니면 R1·R2를 `SKIP (non-symlink installation — verify sync script per §11)`으로 출력하고 종료 코드에 반영하지 않는다. Windows 등 그 외 플랫폼 지원은 범위 밖(doc-writer 크로스 플랫폼 체크리스트는 이 사유로 스코프 아웃).
- **R13 스킬 description 하드캡**: `.agents/skills/*/SKILL.md`의 frontmatter `description` 값이 **1024자를 초과하면 FAIL**한다 — CLI 로더(Codex 실측)가 초과 스킬을 통째로 거부해 트리거가 조용히 죽는다(2026-07-20 실장애: wrapup 1041자). 권장값 800자(metaskill 공통 규칙 2) 초과는 검사하지 않는다 — 권장 위반까지 FAIL로 잡으면 노이즈가 되어 점검 자체가 우회된다. 경계값 1024자는 통과(오탐 방지, 테스트로 고정).
- **R12 Codex custom-agent 어댑터 정합**: `.agents/agents/*.md`와 `.codex/agents/*.toml` stem 집합이 1:1이어야 한다. TOML은 파싱 가능하고 `name`·`description`·`developer_instructions`만 가지며, 앞의 두 값은 대응 Markdown frontmatter와 일치해야 한다. `developer_instructions`는 대응 Markdown 경로와 전문 선로드·누락 보고를 포함해야 한다. 그 밖의 키(`model`·`model_reasoning_effort`·`sandbox_mode`·`mcp_servers`·`skills` 포함)는 AGENTS.md 9절 티어·부모 권한과 원본을 갈라놓으므로 FAIL이다. Python 3.11 미만에서는 `tomllib`이 없어 TOML 내부 검사를 SKIP하되, 파일 집합 1:1 검사는 유지한다(실제 구문은 Codex 로더가 추가 검증).

### 4a. 확장 검사 (2026-07-22 — 리뷰어 고정비의 기계 이관)

- **R14 (AGENTS.md Codex 로딩 예산)**: `AGENTS.md`가 32,000바이트를 넘으면 FAIL — Codex 기본 프로젝트 문서 한도 32,768바이트보다 안전 여유를 둔다. 파일 부재도 FAIL.
- **R15 (ADR 참조 실재)**: 항상-온 문서(`CLAUDE.md`·`AGENTS.md`)가 참조하는 ADR 번호("ADR 021", "ADR 019·029" 열거 포함)마다 `docs/adr/<번호>-*.md` 실재를 검사한다 — 스테일 포인터의 피해가 매 세션 곱으로 붙는 두 문서만 대상으로 한정한다(전 문서 스캔은 비목표 — 오탐 표면·유지비 대비 이득 없음). 참조 실재의 전제인 **ADR 번호 유일성**도 함께 본다(4b).
- **R18 (Codex 프로젝트 설정 계약)**: `.codex/config.toml`이 파싱되고 정식 `[features].hooks = true`, `project_doc_max_bytes = 65536`, 인라인 SessionStart·PreToolUse·PostToolUse를 포함해야 한다. 각 이벤트는 Codex matcher와 `type=command` handler를 가지며 SessionStart 3스크립트, Pre/Post의 gate-reminder `--check`/`--record` 계약을 참조해야 한다. 발행 매처와 두 게이트의 `AGENT_TOOLS`는 `Agent`·`Task`·`spawn_agent`를 같은 집합으로 받아야 한다. 역할 필드 매핑은 Claude `subagent_type`·Codex `agent_type`, tier-gate의 사용자 메시지 매핑은 Claude `prompt`·Codex `message`로 고정한다. 폐기 예정 `codex_hooks` 키 또는 병렬 `.codex/hooks.json`이 있으면 FAIL한다(ADR 031). 등록 커맨드마다 **존재 가드**를 요구한다(4b).
- **R19 (상시 노출 토큰 예산)**: 루트 스킬 frontmatter description의 UTF-8 바이트 합계가 9,000을 넘거나 `CLAUDE.md`가 5,500바이트를 넘으면 FAIL한다. 개별 description 하드캡 R13과 별개로, 자동 목록 전체와 Claude 전용 앵커의 재비대화를 차단한다(ADR 032).
- 완료 기준: R14 경계 32,000은 통과·32,001은 FAIL, R18의 정식 계약은 통과하고 이벤트·matcher·handler·command·도구별 페이로드 필드 드리프트는 FAIL, 부재 ADR 참조는 FAIL한다. R19는 ASCII·다중바이트 스킬 합계 9,000/9,001과 CLAUDE 5,500/5,501 경계를 검증한다. 전체 회귀 67개.

### 4b. 확장 검사 (2026-11-27 — 하네스 전수 점검)

- **R15 보강 (ADR 번호 유일성)**: `docs/adr/NNN-*.md`에서 한 번호에 파일이 둘 이상이면 `FAIL R15 ADR number NNN`(공유 파일명 나열, 뒤 파일 재번호 안내 — §6)으로 보고한다. 번호를 집합으로만 모으면 한 번호의 두 파일이 통과하고, 맨 "ADR NNN" 인용이 결정 둘을 가리킨다(D-01 — 점검 중 061 두 파일 실측).
- **R18 보강 (Codex 등록 존재 가드)**: `.codex/config.toml`의 스크립트 커맨드가 `f="<훅 경로>"; [ -r "$f" ] || exit 0;`로 시작하고 그 뒤에 확인한 `"$f"`를 실행해야 한다. 진단 훅은 대신 harness와 harness.exe의 실행 가능 여부를 -x로 확인하고 둘 다 없으면 0으로 종료한다. 가드가 없으면 FAIL. 이유: 경로가 안 풀리면(Codex `$PWD`가 루트가 아님, 파일 유실·권한) 인터프리터가 exit 2로 죽고, PreToolUse에서 그 값은 도구 호출 차단이다 — fail-open 훅이 모든 Edit/Write·발행을 막는 fail-closed로 뒤집힌다(C-07 — tier-gate 스펙 R11이 실측한 위험이 gate-reminder·agentsview-daemon·worklog-reminder 등록에는 빠져 있었다). 가드만 있고 다른 경로를 실행하면 확인한 파일과 실행한 파일이 달라지므로 실행 대상이 `"$f"`인지까지 본다.
- **R21 (Claude 훅 등록 계약)**: `.claude/settings.json`이 파싱되고 `hooks` 객체를 가져야 한다(부재·JSON 오류·객체 없음은 FAIL). 필수 등록은 이벤트별 **(그 커맨드가 든 항목의 매처 토큰, 커맨드 조각)** 표로 고정한다 — SessionStart: `startup|resume|clear` + `agentsview-daemon.py`, 같은 매처 + `worklog-reminder.py` / PreToolUse: `Edit|Write|MultiEdit|NotebookEdit` + `harness gate-reminder --check`, `Agent` + `tier-gate.py` / PostToolUse: `Bash` + `harness gate-reminder --record`. 스크립트가 없으면 미등록 FAIL, mode 조각이 빠지면 계약 FAIL, **같은 항목**의 매처가 필요한 토큰을 다 갖지 않으면 매처 FAIL이다(R18보다 엄격 — 두 항목의 커맨드를 맞바꾼 배선도 잡는다). 와일드카드 매처는 받지 않는다(R18과 같다 — 쓰려면 표를 함께 고친다). 모든 등록 커맨드에 R18 보강과 같은 존재 가드를 요구한다. PASS 라벨은 `R21 Claude hooks <스크립트 또는 하위 명령>`. R21은 dispatch-gate 스펙(폐기, ADR 062) C16에서 등록 유실 감지로 신설됐으나 이 스펙에 요구사항이 없었다 — 스크립트 이름만 보던 동안 매처를 `NoSuchTool`로 바꾸거나 `--check`를 지워도 PASS였다(C-08 실측).
- 완료 기준:
  - C4b-moc (R5) 색인에 없는 `.md` 디렉터리는 통과한다. 해당 디렉터리를 문서로 링크하면 파일 누락으로 실패한다.
  - C4b-1 (R15): 같은 번호의 ADR 두 파일(둘 다 MOC에 링크) → `FAIL R15 ADR number 001`에 두 파일명, R5는 FAIL 아님 — `test_adr_duplicate_number_fails`.
  - C4b-2 (R18): 픽스처 Codex 커맨드 5개에서 가드를 하나씩 지우면 각각 `FAIL R18` + `existence guard` — `test_every_codex_command_needs_the_existence_guard`(subTest 5).
  - C4b-3 (R21 매처): tier-gate 항목 매처 `Agent`→`NoSuchTool` → `FAIL R21 Claude hooks tier-gate.py`·`PreToolUse matcher missing: Agent` — `test_claude_settings_wrong_tier_gate_matcher_fails`. PreToolUse 두 항목의 커맨드를 맞바꾸면 tier-gate·gate-reminder 둘 다 FAIL — `test_claude_matcher_binds_to_its_own_command`.
  - C4b-4 (R21 mode): `--check`를 지우면 `PreToolUse command missing contract: gate-reminder + --check` — `test_claude_settings_dropped_check_mode_fails`.
  - C4b-5 (R21 존재 가드): 픽스처 Claude 커맨드 5개에서 가드를 하나씩 지우면 각각 `FAIL R21` + `existence guard` — `test_every_claude_command_needs_the_existence_guard`(subTest 5). 가드 뒤 실행 경로를 `"$f"` 아닌 원 경로로 바꾸면 FAIL — `test_guard_must_cover_the_executed_path`.
  - C4b-6 (R18·R21 실저장소): 실제 `.claude/settings.json`·`.codex/config.toml`이 FAIL R18·R21 없이 통과 — `test_live_registrations_carry_the_guard`. 기존 `test_claude_settings_missing_tier_gate_fails`(등록 유실)·`test_claude_settings_intact_passes_r21`(정상 통과)는 새 픽스처(가드형 커맨드·SessionStart 매처) 위에서 유지.
  - 전체 회귀 75개(2026-11-27, 신규 8).

## 5. 완료 기준

1. `integrity-check_test.py` 회귀 테스트 통과 — 임시 디렉토리 픽스처로 R1~R7·R12 각각의 정상/결함 케이스(심링크 파괴, 실파일 침입, CRLF, 키 누락, 인덱스 고아·유령 행, 첫 줄 훼손, gitignore 항목·Codex TOML 추적 예외 삭제, Codex 어댑터 누락·고아·메타데이터 드리프트·잘못된 계약 참조·고정 모델)를 재현해 PASS/FAIL·exit code를 검증한다(§13 테스트 먼저 — 구현 전 실패 테스트 작성).
2. 현 저장소에서 실행 시 전 항목 PASS (결함이 드러나면 먼저 고치고 통과).
3. harness-review SKILL.md의 주간 2단계(구조 무결성 점검)가 "스크립트 실행 + 결과 소화"로 갱신된다 — 문서와 절차가 같은 커밋에서 움직인다(§6).
4. docs/README.md 스펙 표에 본 스펙 행이 등재되고, 구현 커밋에서 상태가 `구현됨`으로 갱신된다.

## 변경 이력

| 날짜 | 변경 내용 | 대상 | 사유 |
|---|---|---|---|
| 2026-07-19 | R12 Codex custom-agent 어댑터 정합 검사와 회귀 케이스 5종, R7 TOML 추적 예외 검사 1종 추가 | 요구사항·완료 기준 | `.agents/agents/` 원본과 `.codex/agents/` 로더 어댑터의 조용한 드리프트·미추적 방지(ADR 027) |
| 2026-07-20 | R13 스킬 description 1024자 하드캡 검사 + 회귀 케이스 2종(초과 FAIL·경계값 통과) 추가 | 요구사항·완료 기준, `check_skill_frontmatter` | wrapup(1041자)이 Codex에서 로드 실패한 실장애 — 기계로 막을 수 있는 규격 위반이라 8절 승격 원칙 적용(재발 시 주간 점검이 자동 포착) |
| 2026-07-25 | R14를 32,000바이트로 강화하고 R18 Codex 인라인 훅·정식 키·64KiB 설정 계약 검사 5종 추가 | 요구사항·완료 기준 | Codex 0.145.0 실측에서 기본 32KiB 절단과 `.codex/hooks.json` 미로딩을 확인해 재발을 기계 차단 |
| 2026-07-25 | R18을 matcher·handler·실제 script/mode 계약까지 강화하고 mutation 회귀 3종 추가 | R18·완료 기준 | 독립 reviewer F3 — 이벤트 이름만 남은 빈/오배선 설정이 PASS하던 공백 차단 |
| 2026-07-25 | R19 스킬 description 합계 9,000B·CLAUDE.md 5,500B 상시 노출 예산과 경계 회귀 4종 추가 | 요구사항·완료 기준, `check_always_on_budget` | ADR 032 — 개별 하드캡을 모두 지켜도 카탈로그 합계가 매 요청 고정 입력으로 재비대화하는 공백 차단 |
| 2026-08-14 | R18에 Codex 발행 매처, 두 게이트의 허용 도구명, 역할·메시지 필드 매핑 대조 추가 | R18, `check_codex_config`, 회귀 테스트 4종 | 총체 감사에서 도구명 우회를 고친 뒤에도 Claude 전용 필드를 읽는 2차 우회가 실제 Codex 페이로드로 재현됨 |
| 2026-11-27 | 4b 신설 — R15에 ADR 번호 유일성, R18에 등록 커맨드 존재 가드 보강, R21(Claude 훅 등록 계약: 항목별 매처·mode 조각·존재 가드)을 요구사항으로 명문화, 완료 기준 C4b-1~6과 회귀 8종 매핑 | R15·R18·R21, 완료 기준 4b, `.agents/hooks/integrity-check.py`, `integrity-check_test.py`, `.claude/settings.json`, `.codex/config.toml` | 하네스 전수 점검 — D-01: 번호 집합 수집이라 같은 번호 ADR 두 파일이 통과(061 실측). C-07: 존재 가드 없는 등록이 경로 미해결 시 exit 2로 PreToolUse 전면 차단. C-08: R21이 스크립트 이름만 봐서 매처 `NoSuchTool`·`--check` 삭제가 PASS(실측) |
| 2026-12-21 | 문서 색인에서 디렉터리 구별 | R5·C4b-moc | 빈 폴더로 인한 반복 검증 방지 |
| 2026-12-21 | 진단 훅 실행 경로와 하위 명령을 반영 | R18·R21 | ADR 076 |
