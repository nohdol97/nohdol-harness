# 스펙: pending-gate 훅 — Paseo 주 세션의 질문 전 대시보드 대기 기록 강제

- 날짜: 2026-11-29 / 상태: 구현됨
- 관련: 루트 AGENTS.md §13-0(상시 운반 문장), §12(규칙은 항상 로드되는 문서에), §11(Codex 훅 미러), `orchestrate` 「Dashboard pending records」(절차 원본), spec 2026-11-29-relay-dashboard R11·「대기 기록 스키마 (v1)」(기록 형식 — 이 스펙은 그 문서를 고치지 않는다), `.agents/native/bin/harness relay-pending`(기록 도우미)

## 배경

이어달리기 대시보드의 승인 대기함은 `_workspace/relay/pending/<PASEO_AGENT_ID>/`의 대기 기록을 읽는다. Paseo 에이전트의 주 세션은 사용자에게 묻기 전에 `.agents/native/bin/harness relay-pending add`로 기록을 남겨야 하는데, 이 의무는 `orchestrate` 본문에만 있었다. orchestrate를 거치지 않은 질문(work-tracker·metaskill·일반 대화)에서는 그 문단이 로드되지 않는다.

실측(2026-11-29): Paseo 주 세션(`PASEO_AGENT_ID=ea56aab1-9819-4e9c-b5ef-3b0628d97861`)이 AskUserQuestion으로 설계 질문을 했지만 `_workspace/relay/pending/ea56aab1-9819-4e9c-b5ef-3b0628d97861/`이 없어 대기함이 비어 있었다.

그래서 두 겹으로 막는다. 상시 로드되는 §13-0에 의무를 한 문장으로 적고(모든 CLI·모든 질문 경로), Claude Code의 AskUserQuestion에는 실행 계층 게이트를 건다.

## 목표

- Paseo 주 세션이 기록 없이 AskUserQuestion을 부르면 막고, 기록을 먼저 남기라고 안내한다.
- 서브에이전트, Paseo 밖 세션, 판정할 수 없는 입력은 막지 않는다.
- 한 번 쓴 기록이 이후의 질문을 무기한 통과시키지 않게 한다.
- 등록이 사라지면 무결성 검사가 이름을 불러 알린다.

## 비목표

- 기록 내용이 지금 질문과 같은지는 판정하지 않는다(resolve를 빠뜨린 30분 안의 옛 기록은 새 질문을 통과시킨다 — 창으로만 묶는다).
- 일반 채팅 질문, §3 확인 문장, Codex `request_user_input`, Pi의 질문은 게이트하지 않는다 — §13-0 문장만이 운반체다.
- 기록 쓰기·확인·해제는 `.agents/native/bin/harness relay-pending`의 몫이며 이 훅은 읽기만 한다.
- 3절 가드레일이 아니다. 거짓 차단은 사용자에게 묻는 것 자체를 막으므로 판정 불가는 통과시킨다.

## 요구사항

1. **R1 (판정 대상)**: PreToolUse 입력의 `tool_name`이 `AskUserQuestion`일 때만 판정하고, 다른 도구는 통과시킨다.
2. **R2 (서브에이전트)**: 훅 입력에 비어 있지 않은 `agent_id`가 있으면 통과시킨다. Claude Code는 이 필드를 서브에이전트 안에서 발화할 때만 넣고 주 세션에서는 넣지 않는다(훅 입력 스키마, Claude Code 2.1.330). 서브에이전트는 `PASEO_AGENT_ID`를 상속하지만 기록을 쓰지 않는다.
3. **R3 (Paseo 판정)**: `PASEO_AGENT_ID`가 없거나 `.agents/native/bin/harness relay-pending`의 `AGENT_ID` 정규식(소문자 UUID)과 맞지 않으면 통과시킨다. 도우미가 그런 ID로는 기록을 거부하므로, 기록을 요구하면 충족할 수 없다.
4. **R4 (기록 위치)**: 하네스 루트는 스크립트 자신의 위치이며 cwd·환경변수가 아니다. 읽는 곳은 `<루트>/_workspace/relay/pending/<PASEO_AGENT_ID>/` 하나이고, 다른 에이전트의 디렉터리는 세지 않는다.
5. **R5 (기록 이름)**: 이름이 `<12자리 소문자 hex>.json`인 파일만 기록으로 센다. 점으로 시작하는 임시 파일, 대문자 hex, 다른 확장자는 세지 않는다.
6. **R6 (신선도)**: 파일 mtime 기준 나이가 30분 이하이면 신선하다. `createdAt`을 쓰지 않는 이유는 `update`(대시보드 재확인 경로)가 `createdAt`을 유지한 채 파일을 다시 쓰기 때문이다. mtime이 지금보다 60초 넘게 미래면 신선하지 않다.
7. **R7 (해제)**: `resolve`는 파일을 지우므로 해제된 기록은 남지 않으며, 다음 질문은 다시 막힌다.
8. **R8 (차단)**: 신선한 기록이 없으면 exit 2로 막고 stderr에 `.agents/native/bin/harness relay-pending add` 예시(`question` 또는 `confirm`, epic·task는 null 가능)·재시도·`add` 실패 시 일반 채팅으로 묻기·답을 받은 뒤 `resolve`를 영어로 안내한다.
9. **R9 (fail-open)**: 깨진 stdin, JSON 객체가 아닌 입력, 에이전트 디렉터리 판독 오류(없음 외의 OSError), 그 밖의 내부 예외는 통과시킨다. 디렉터리 **부재**만 "기록 없음"이다. 등록 래퍼는 tier-gate와 같은 존재 가드(`[ -r "$f" ] || exit 0`)를 갖는다.
10. **R10 (등록과 무결성)**: `.claude/settings.json` PreToolUse에 매처 `AskUserQuestion`으로 등록한다. `integrity-check.py` R21 필수 등록표가 이 등록을 요구한다(누락·매처 변경 시 FAIL).
11. **R11 (Codex·Pi 미러 없음)**: 이 게이트는 Claude의 AskUserQuestion에만 등록한다. Codex는 모드 한정 `request_user_input` 도구를 노출하지만 여기서 미러하지 않으며(R18 Codex 등록 목록은 그대로), Codex·Pi는 §13-0 상시 문장에 기댄다. Codex 훅이 그 도구에 매칭되는지는 이 스펙이 주장하지 않는다.
12. **R12 (상시 운반 문장)**: 루트 AGENTS.md §13-0은 Paseo 주 세션이 그런 질문이나 §3 확인 전에 `.agents/native/bin/harness relay-pending add`를 실행하고, 실패해도 그대로 묻고, 서브에이전트는 기록을 쓰지 않는다는 문장을 갖는다. 한글 뷰도 같은 내용을 갖는다.

## 완료 기준

| ID | 기준 | 시험 |
|---|---|---|
| C1 | 다른 도구 이름은 통과(R1) | `pending-gate_test.py` `test_other_tool_allows` |
| C2 | `agent_id`가 있으면 기록 없이도 통과, 빈 값·null이면 주 세션처럼 막힘(R2) | `test_subagent_call_allows_without_record`, `test_main_thread_payload_without_agent_id_still_blocks` |
| C3 | `PASEO_AGENT_ID` 없음·비 UUID는 통과(R3) | `test_no_paseo_env_allows`, `test_bad_agent_id_allows` |
| C4 | 디렉터리 부재(2026-11-29 상태)는 차단, 다른 에이전트의 기록은 세지 않음(R4·R8) | `test_no_pending_dir_blocks`, `test_peer_record_does_not_count` |
| C5 | 임시·이름이 다른 파일은 세지 않음(R5) | `test_temp_and_foreign_files_do_not_count` |
| C6 | 실제 도우미로 쓴 기록은 통과, 29분은 통과, 31분은 차단, 10분 미래는 차단(R6) | `test_fresh_record_allows`, `test_record_inside_window_allows`, `test_stale_record_blocks`, `test_far_future_record_blocks` |
| C7 | 40분 지난 기록도 `update` 뒤에는 통과(R6) | `test_updated_record_counts_from_update` |
| C8 | `resolve` 뒤에는 차단(R7) | `test_resolved_record_blocks` |
| C9 | 차단 메시지가 `.agents/native/bin/harness relay-pending add`와 일반 채팅 대안을 담음(R8) | 차단을 판정하는 모든 시험의 `assertBlocked` |
| C10 | 깨진 입력·판독 불가 디렉터리는 통과(R9) | `test_malformed_stdin_allows`, `test_unreadable_agent_dir_allows` |
| C11 | 실제 `.claude/settings.json`의 등록 명령이 이 게이트에 닿아 막고 통과시킴(R10) | `test_registered_command_blocks_and_allows` |
| C12 | R21이 등록 누락·매처 변경을 FAIL, 정상 등록을 PASS(R10) | `integrity-check_test.py` `test_claude_settings_missing_pending_gate_fails`, `test_claude_settings_intact_passes_r21` |
| C13 | §13-0이 기록 규칙 문장(실패 시 그대로 묻기 포함)을 가짐(R12) | `pending-gate_test.py` `test_section_13_0_names_the_record_rule` |

## 검증 한계

- Claude Code가 AskUserQuestion에 PreToolUse를 실제로 발화하고 exit 2를 따르는지는 실제 Paseo 세션에서 관측하지 않았다. 발화하지 않으면 게이트는 조용히 꺼지고(fail-open) §13-0 문장만 남는다.
- 훅 프로세스가 `PASEO_AGENT_ID`를 상속하는지도 관측 전이다.
- R2의 `agent_id` 의미는 설치된 Claude Code 2.1.330 바이너리의 스키마 문구에서 읽었다(독립 리뷰 인용). 실제 서브에이전트 호출로 확인하지는 않았다.

## 변경 이력

| 날짜 | 변경 | 대상 | 사유 |
|---|---|---|---|
| 2026-11-29 | 신설 | 이 문서 | 독립 리뷰 F3 — 게이트 동작(차단·통과 표, 30분 mtime 창, fail-open 집합)에 스펙 대상이 없었다(§13-1) |
