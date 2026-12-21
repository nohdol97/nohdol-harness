# 스펙: gate-reminder 훅 — 진단→구현 전환점의 orchestrate 게이트 상기

- 날짜: 2026-07-22
- 상태: 구현됨
- 대상 코드: `.agents/native/src/gate_reminder.rs` (+ `.claude/settings.json`, `.codex/config.toml` 등록)
- 관련: ADR 028·031, 루트 AGENTS.md 7절 3항·8절 신호 ②

## 배경

같은 세션(사내 머신, mx-ai-store live-editor 2026-07-21/22) 안에서 "읽기 전용 진단(kubectl·로그·원인 추적)으로 시작한 흐름이 코드 수정으로 자연스럽게 넘어가는" 전환점에 orchestrate Phase 0-1 게이트를 건너뛴 사례가 **2회** 발생했다. 1회차는 사용자가 직접 지적("왜 orchestrate 호출 안됐어")했고 자가 정정을 선언했음에도, 같은 세션 뒤쪽 ArgoCD Degraded 진단에서 동일 패턴이 재발했다 — 자가 정정이 "명시적 구현 요청"이라는 트리거 조건에 갇혀, 진단이 조용히 구현으로 미끄러지는 변형을 놓쳤다. 루트 AGENTS.md 8절 신호 ②(같은 실패 2회 이상)에 해당하며, 같은 절의 "기계적 차단이 가능하면 훅으로 승격" 원칙에 따라 프롬프트 문구 보강(CLAUDE.md 앵커·AGENTS.md §7-3)과 **별도로** 실행 계층 개입을 둔다. 프롬프트 텍스트만으로는 이 전환 시점을 붙잡지 못했음이 실측됐기 때문이다.

## 목표

- 조사성 Bash 호출(진단 패턴)이 관찰된 세션에서, **제품 코드에 첫 Edit/Write가 닿기 직전에** orchestrate Phase 0-1 게이트 판정 선언을 기계적으로 상기시킨다.
- 상기는 **세션당 최대 1회 차단**으로 강제한다 — 해당 호출을 1회 차단하고(stderr로 지시), 판정 선언 후 재시도는 통과시킨다.
- 어떤 실패도 세션을 막지 않는다(fail-open) — 훅 오류·비정상 입력은 전부 통과(exit 0).

## 비목표

- 게이트 판정의 **내용** 검증(직접 수행/쌍/팀 판정이 맞는지) — 판정 품질은 orchestrate 스킬과 리뷰의 몫이고, 이 훅은 "판정 없이 미끄러지는 것"만 막는다.
- trust 이전이나 Windows에서의 **동작 보장** — Codex 프로젝트 훅은 trust 뒤에만 실행되며 이번 PreToolUse·PostToolUse 실측은 macOS/CLI 0.145.0 범위다. tdd-gate가 git 계층으로 이동한 것(ADR 014·015)과 달리 이 훅은 **커밋 산출물이 아니라 세션 중 라우팅 행동**을 교정하므로 git 훅으로 옮길 수 없다 — 도구 한정 계층이 정당한 경우다.
- 진단 패턴의 완전 열거 — 실측된 우회(kubectl·ArgoCD·로그)를 중심으로 보수적 목록에서 시작하고, 재발 관찰 시 확장한다(과잉 매칭은 오탐 차단으로 규율을 노이즈화한다 — 루트 16절).

## 요구사항

- R1 (record): PostToolUse(Bash)에서 command가 진단 패턴(kubectl / argocd / stern / journalctl / docker logs / helm status·get / aws logs)에 걸리면 세션 상태 파일 `_workspace/.gate-reminder/<session_id>`에 `diag`를 기록한다. 상태 파일이 이미 있으면(diag든 reminded든) 덮어쓰지 않는다 — 세션당 1회 원칙.
- R2 (check-차단): PreToolUse(Edit|Write|MultiEdit|NotebookEdit)에서 상태가 `diag`이고 대상 파일이 제외 경로가 아니면: 상태를 `reminded`로 갱신하고, stderr로 게이트 판정 선언 지시(판정 한 줄 선언 + 3+파일→implementer / 인프라 매니페스트→infra-specialist, 이미 선언·발행된 경우 확인 후 재시도)를 출력하고 **exit 2**(도구 호출 차단, stderr가 모델에게 전달됨)한다.
- R3 (check-통과): 상태 파일이 없거나 `reminded`면 exit 0. Claude형 `file_path`·`notebook_path`와 Codex형 `apply_patch.command`의 Add/Update/Delete/Move 경로를 모두 읽는다. 모든 대상이 `_workspace` 또는 시스템 임시 경로(`/tmp/` 등)면 상태를 소모하지 않고 exit 0; 하나라도 제품 경로면 R2로 차단한다.
- R4 (fail-open): stdin JSON 파싱 실패, session_id 부재, 상태 디렉토리 쓰기 실패 등 모든 예외에서 exit 0.
- R5 (정리): record 시 7일 초과 상태 파일을 기회적으로 삭제한다(mtime 기준, 실패 무시) — 세션 잔재가 누적되지 않게.
- R6 두 CLI 모두 PostToolUse에서 진단을 기록하고 PreToolUse에서 편집을 검사한다. Claude는 `$CLAUDE_PROJECT_DIR`, Codex는 `$PWD`를 기준으로 한다.
- R7 `.agents/native/bin/harness`와 Windows의 `harness.exe`를 확인하고 실행 파일이 없으면 0으로 종료한다.
- R8 로케일과 무관하게 표준 입력의 UTF-8 JSON을 읽는다.
- R9 두 CLI가 확인한 실행 파일을 한 번만 호출하며 종료 코드 2를 전달한다.
- R10 세션 ID는 단일 안전한 파일명만 허용하고 잘못된 경로는 상태를 건드리지 않는다.
- R11 [측정 절차](../../.agents/native/README.md)에 따라 독립 프로세스의 중앙값과 95백분위수를 기록한다.

## 완료 기준
- [x] C10 (R10) 진단·일반 명령, 제외·혼합 패치, 최초 차단·재시도, 재무장 방지, 잘못된 입력, 오래된 상태 정리, 한글 입력에서 종료 코드·안내문·상태를 비교한다.
- [x] C11 (R11) 동작 검사가 통과해야 측정하며 임시 경로만 사용한다. 일반 기록·진단 기록·미무장 검사·첫 차단을 각각 측정하고 운영 설정은 그대로 둔다.
- [x] 정상 기록, 첫 차단, 재시도 및 실행 파일 부재 시 통과를 두 등록에서 확인한다.

- [x] 진단 명령 record → 상태 파일 `diag` 생성; 비진단 명령은 미생성 (R1)
- [x] `diag` 상태에서 제품 코드 경로 check → exit 2 + stderr에 게이트 지시 + 상태 `reminded` (R2)
- [x] 같은 세션 2번째 check → exit 0 (세션당 1회) (R2)
- [x] `_workspace/`·`/tmp/` 경로 check → exit 0, 상태 `diag` 유지 (R3)
- [x] reminded 상태에서 추가 진단 record → 재무장 안 됨 (R1)
- [x] 비정상 stdin(빈 입력·깨진 JSON·session_id 부재) → record/check 모두 exit 0 (R4)
- [x] 7일 초과 상태 파일은 record 시 정리되고 신선한 파일은 유지 (R5)
- [x] 회귀 테스트: `.agents/native/tests/gate.rs` 전체 통과 (수정 시 필수)
- [x] Codex CLI 0.145.0에서 PostToolUse 진단 기록 뒤 PreToolUse `apply_patch`가 exit 2로 실행 전에 차단됨
- [x] Codex형 `apply_patch.command`에서 `_workspace` 단독은 diag 유지·통과, 제품 단독/혼합은 exit 2 차단
- [x] 등록 네 곳의 실행 경로와 가드 변조를 `tests/registration.rs`가 검출한다.
- [x] 한글 진단 입력으로 상태가 기록된다.

## 변경 이력

| 날짜 | 변경 내용 | 대상 | 사유 |
|---|---|---|---|
| 2026-07-25 | Codex 등록을 인라인 config로 전환하고 Pre·PostToolUse 입력·exit 2 차단 실측 완료 | 비목표·R6·완료 기준 | ADR 031, Codex CLI 0.145.0 macOS 런타임 검증 |
| 2026-07-25 | Codex `apply_patch.command` 대상 경로 파싱과 단독/혼합 회귀 3종 추가 | R3·완료 기준·훅 | 독립 reviewer F1 — `_workspace` patch가 one-shot 상태를 소모해 후속 제품 수정을 무차단하던 회귀 차단 |
| 2026-11-27 | 등록 존재 가드 R7·stdin 디코딩 R8 신설, 완료 기준 2건 추가 | R6·R7·R8·완료 기준, `.claude/settings.json`, `.codex/config.toml`, `gate-reminder_test.py` | 하네스 전수 점검 — C-07: 가드 없는 `--check` 등록이 빈 `CLAUDE_PROJECT_DIR`에서 rc=2로 모든 Edit/Write를 막음(실측). C-05: cp949 stdin 디코딩이 한글 진단 명령 판독을 깸 |
| 2026-12-21 | 기록 시 중복 기동 제거와 site 초기화 생략 | R6·R9 및 양쪽 등록 | 반복 호출 지연 감소 |
| 2026-12-21 | Rust 시범판과 Windows 비교 절차 추가 | R10~R11 | 실제 전환 전 호환성과 비용 확인 |
| 2026-12-21 | Rust 공통 실행 파일로 전환 | R4·R6~11 | ADR 076 |
