# 스펙: 사내 Windows 설치처 제보 묶음 — 시험 hang·루트 push 방어·.cmd 해석·e2e 판정·긴 후속 프롬프트·설치 도우미 출력

- 날짜: 2026-11-30
- 상태: 구현됨
- 대상: `.agents/hooks/session-handoff_test.py`, `.agents/githooks/push-gate.py`(신설)·`pre-push`, `.agents/hooks/_common.py`, `.agents/hooks/suite-slot.py`, `.agents/githooks/tdd-gate.py`, `.agents/hooks/session-handoff.py`, `.agents/integrations/relay-dashboard/setup.py`
- 관련: 루트 AGENTS.md §5(사내 프로필)·§13-2·§14, ADR 012(사내 큐), 스펙 `2026-07-13-tdd-gate-hook` R3, 사내 큐 2026-11-26 4번·2026-11-27 대기 ④~⑧

## 배경

사내 Windows 설치처(한국어 로캘 cp949, 백신·EDR로 프로세스 생성마다 수 초 지연)가 큐로 보낸 대기 항목 가운데 아직 반영되지 않은 여섯 건을 한 번에 고친다. 같은 큐의 ①(suite-slot `fcntl`)·②(worktree CRLF)·③(§14 후속 세션 여는 방법)은 2026-11-27 `65da721`에서 이미 반영됐다.

여섯 건은 모두 "Windows에서는 POSIX와 다른 조건 하나가 겹쳐 조용히 틀리거나 멈춘다"는 같은 모양이다. 비유하면 같은 열쇠가 두 집 중 한 집 문에서만 걸리는 것과 같다. 열쇠(코드)는 그대로 두고, 걸리는 집(Windows)에서만 다르게 돌린다. 그래서 POSIX 동작은 바꾸지 않는 것을 공통 제약으로 둔다.

## 목표

- G1: 느린 Windows에서 `session-handoff_test.py`가 멈추지 않고 결과를 낸다.
- G2: 사내 설치처의 루트 하네스 저장소에서 나가는 push를 기계적으로 막는다(§5 사내 프로필 — 루트 push 금지).
- G3: Windows에서 `suite-slot.py -- pnpm lint`처럼 확장자 없는 `.cmd` 도구 이름을 그대로 실행한다.
- G4: `*.e2e.ts` 같은 e2e 파일명 규약을 tdd-gate가 시험 파일로 판정한다.
- G5: Windows에서 긴 후속 프롬프트도 `session-handoff.py spawn`이 연다. CLI 오류 문구는 가려지지 않고 그대로 보인다.
- G6: 설치 도우미 `setup.py`가 cp949 콘솔에서 죽지 않고 계약된 종료 코드로 끝난다.

## 비목표

- 이어달리기 관제(relay-dashboard)의 Windows 지원(사내 큐 ⑨). 서버 실행기가 `win32`에서 아무것도 실행하지 않는 것은 그 스펙의 설계다(R20). 지원하려면 실행기·경로·`.cmd` 실행을 함께 다루는 스펙 개정이 필요하므로 별도로 진행한다.
- Windows에서 Pi 동료 세션을 탐지하는 문제(큐의 관측 항목). 초안 스펙 `2026-11-28-inflight-stopped-test-cli-class`가 다룬다.
- 사내 기기의 전역 `core.hooksPath`가 낡은 루트를 가리키는 결함. 그 기기의 설정 문제이며, 이 스펙의 게이트는 고친 뒤에야 실행된다(아래 「알려진 한계」).

## 요구사항

- R1 (시험 hang): `session-handoff_test.py`의 `run_script`는 시간 제한을 120초로 둔다. Windows에서 시간이 넘으면 `taskkill /T /F /PID <pid>`로 프로세스 트리 전체를 끝낸 뒤 출력을 거두고 `TimeoutExpired`를 그대로 올린다. 직속 자식만 죽이면 가짜 CLI를 띄운 손자 `cmd.exe`가 파이프를 계속 잡고 있어 `communicate()`가 영원히 기다린다. POSIX는 지금처럼 `subprocess.run`이다.
- R2 (루트 push 방어): `pre-push` shim은 체인하기 전에 `push-gate.py`를 실행하고, 게이트가 65로 끝날 때만 push를 막는다(exit 1). 게이트는 push하는 저장소의 주 worktree(`git rev-parse --show-toplevel`, 연결 worktree면 `--git-common-dir`의 주인 — 미추적 `REGISTRY.md`는 주 worktree에만 있다)에 `.agents/githooks/` 디렉터리와 `REGISTRY.md`가 둘 다 있고, 그 `REGISTRY.md`의 「설치처 프로필」 절 첫 굵은 라벨이 `사내`일 때만 65다. 그 밖의 경우는 모두 0이다 — 개인 프로필, 프로필 미상, `REGISTRY.md` 없음, 하네스가 아닌 저장소(서브프로젝트 포함), git 실패. 프로필은 훅 스크립트가 놓인 위치가 아니라 push하는 저장소의 `REGISTRY.md`에서 읽는다. 전역 `core.hooksPath`가 다른 체크아웃을 가리켜도 지금 push하는 루트를 판정하기 위해서다. 게이트 파일이 없거나 인터프리터가 다른 코드로 죽으면 통과한다(fail-open, tdd-gate R4와 같다).
- R3 (`.cmd` 해석): `suite-slot.py`는 Windows에서 실행 직전에 `argv[0]`을 `shutil.which`(PATHEXT를 따른다)로 찾은 전체 경로로 바꾼다. 찾지 못하면 그대로 두며, 이때 실행 실패는 지금처럼 71이다. POSIX에서는 `argv`를 바꾸지 않는다.
- R4 (e2e 파일명): tdd-gate의 파일명 규약에 `*.e2e.*`를 더한다. `artifact/export.e2e.ts`는 시험 파일이다. 구분자 없는 포함 문자열(`e2etool.ts`)은 여전히 코드다.
- R5 (CLI 오류 문구): `session-handoff.py`의 Paseo 호출은 표준 출력을 엄격한 UTF-8로 읽는다(손상된 JSON을 조용히 넘기지 않는다 — 2026-11-26 결정 유지). 표준 오류는 UTF-8로 읽고, UTF-8이 아니면 로캘 인코딩(`locale.getencoding()` — UTF-8 모드에서도 로캘 코드 페이지, 3.11 미만은 `getpreferredencoding`)으로 바꿔 읽는다(못 읽는 바이트는 대체 문자). CLI가 실패하면 그 오류 문구가 진단에 들어간다. 오류 문구 디코딩 때문에 `NoneType` 예외가 나는 일은 없다.
- R6 (긴 후속 프롬프트): Windows에서 `spawn`이 만들 `paseo run` 명령줄(`subprocess.list2cmdline`)이 6,000자를 넘으면, 프롬프트 원문을 `<하네스 루트>/_workspace/relay/handoff/<이 에이전트 id>.md`에 UTF-8로 쓰고(같은 디렉터리의 임시 파일에 쓴 뒤 바꿔 놓기), 그 파일을 가리키는 짧은 안내 프롬프트를 대신 보낸다. 하네스 루트는 스크립트 자신의 위치로 정한다(cwd나 환경 변수가 아니다 — `paused`와 같다). 파일을 쓰지 못하면 71로 끝나고 후속 세션을 열지 않는다. 6,000자 이하이거나 Windows가 아니면 지금처럼 원문을 인자로 넘긴다. 한도는 `cmd.exe`의 8,191자에서 `.cmd` 심이 덧붙이는 길이를 넉넉히 뺀 값이다(사내 실측: 전체 약 8,407자 실패, 약 7,974자 통과).
- R7 (설치 도우미 출력): `setup.py`를 스크립트로 실행하면 첫 출력 전에 표준 출력·오류를 UTF-8로 다시 설정한다(못 담는 문자는 대체). cp949 콘솔에서도 「미확인 — …」은 3, 다른 출력도 계약된 종료 코드로 끝난다.

## 인터페이스

### `push-gate.py`

```
push-gate.py            # pre-push shim이 저장소 최상위를 cwd로 실행한다
exit 0   통과
exit 65  사내 프로필 루트 하네스 저장소 — push 차단(안내를 stderr로)
```

판정 순서는 다음과 같다.

```mermaid
flowchart TD
  A[pre-push] --> B{git rev-parse --show-toplevel 성공?}
  B -- 아니오 --> P[0 통과]
  B -- 예 --> C{최상위에 .agents/githooks/ 와 REGISTRY.md?}
  C -- 아니오 --> P
  C -- 예 --> D{「설치처 프로필」 첫 굵은 라벨 = 사내?}
  D -- 아니오 --> P
  D -- 예 --> X[65 차단]
```

`REGISTRY.md` 판독은 `_common.py`의 절 판독기를 같이 쓴다(`read_install_profile(base)` — `개인`·`사내`·`None`). 같은 파일을 읽는 판독기가 둘이 되면 코드 펜스·제목 레벨 처리 수정이 한쪽에만 들어간다.

### `spawn` 파일 인계 안내 프롬프트

```
Your task prompt from the previous session is in the UTF-8 file <절대 경로>. It was handed over by file because it exceeds the Windows command-line limit. Read the whole file before doing anything else and follow it as this message.
```

## 완료 기준

각 기준은 저장소 안 시험으로 확인하고, 가드는 지우면 그 시험이 빨개지는지 변이로 확인한다.

- [x] C1 (R1): `session-handoff_test.py`의 `run_script` 시간 제한이 120초다. Windows 분기는 `taskkill /T /F`를 부른 뒤 다시 올린다 — POSIX에서는 실행되지 않으므로 사내 Windows 실기 확인이 남는다(미검증 범위).
- [x] C2 (R2): `push-gate_test.py` — 사내 프로필 하네스 저장소와 그 연결 worktree에서 게이트 65, shim 경유 실제 `git push`가 실패하고 원격 ref가 생기지 않음. 개인 프로필·프로필 없음·`REGISTRY.md` 없음·`.agents/githooks/` 없는 저장소(`REGISTRY.md`가 사내여도)·코드 펜스 안의 `사내`는 0. 게이트가 1로 죽거나 없으면 shim 경유 push가 성공(fail-open). 사내 판정 줄을 지우는 변이에서 빨강.
- [x] C3 (R2): `_common_test.py` — `read_install_profile`이 `개인`·`사내`·절 없음(`None`)·펜스 안 예시 무시를 구별한다.
- [x] C4 (R3): `suite-slot_test.py` — Windows 분기(`resolve(cmd, windows=True)`)가 PATH의 실행 파일을 전체 경로로 바꾸고, 못 찾으면 그대로 두며, `windows=False`는 바꾸지 않는다. 치환을 지우는 변이에서 빨강. PATHEXT로 `.cmd`를 찾는 부분은 `shutil.which`의 Windows 동작이라 사내 실기 확인이 남는다.
- [x] C5 (R4): `tdd-gate_test.py` — `app.py` + `artifact/export.e2e.ts`는 통과, `e2etool.ts` 단독은 차단. 규약을 되돌리는 변이에서 빨강.
- [x] C6 (R5): `session-handoff_test.py` — 가짜 CLI가 cp949 바이트 오류 문구(「명령줄이 너무 깁니다」)를 내고 실패하면 spawn이 71로 끝나고 stderr에 그 문구가 읽히는 글자로 들어 있다. `NoneType`이 없다. UTF-8 모드(`PYTHONUTF8=1`)에서도 같다. 표준 출력에 잘못된 UTF-8을 내면 71이고 `run`을 부르지 않는다.
- [x] C7 (R6): `session-handoff_test.py` — Windows로 둔 모듈에서 6,000자를 넘는 프롬프트는 `_workspace/relay/handoff/<id>.md`에 원문이 쓰이고 `run`의 프롬프트 인자는 그 절대 경로를 담은 안내문이다. 6,000자 이하이거나 Windows가 아니면 원문이 그대로 간다. 파일을 못 쓰면 71이고 `run`을 부르지 않는다. 길이 판정을 지우는 변이에서 빨강.
- [x] C8 (R7): `setup_test.py` — `PYTHONIOENCODING=cp949`로 스크립트를 실행해 「미확인 — 설치 방법 미확인」 경로가 3으로 끝난다(수정 전 1). 재설정을 지우는 변이에서 빨강.
- [x] C9 (§13-3): 독립 리뷰가 C1~C8을 판정해 PASS한다. 바뀐 시험 파일 전부와 `integrity-check.py`가 통과한다.

## 알려진 한계

- 사내 기기의 전역 `core.hooksPath`가 낡은 루트 체크아웃을 가리키면 git은 그쪽 `pre-push`를 실행한다. 그 체크아웃에 `push-gate.py`가 없으면 게이트는 돌지 않는다(fail-open). 사내 기기에서 `git config --global core.hooksPath`가 지금 루트의 `.agents/githooks`를 가리키도록 고친 뒤에 효과가 난다.
- git 2.31 미만은 `rev-parse --path-format=absolute`를 모르는 인자로 그대로 되돌려 주고 0으로 끝난다. 그러면 출력이 세 줄이라 게이트가 통과한다(fail-open — 2.39에서 되돌림 확인, 옛 git은 래퍼로 모사). 사내 Git for Windows가 2.31 이상이어야 효과가 난다.
- `git push --no-verify`는 게이트를 건너뛴다. 이 게이트는 실수를 막는 장치이고 의도를 막지 않는다(`set-url --push … DISABLED`와 같은 성격).
- C1·C4의 Windows 분기와 R6의 실제 `cmd.exe` 한도는 이 기기(macOS)에서 실행할 수 없다. 사내 Windows에서 확인한다 — `python .agents/hooks/session-handoff_test.py`가 멈추지 않고 끝나는지, `suite-slot.py -- pnpm lint`가 실행되는지, 긴 프롬프트의 spawn이 0으로 끝나는지.

## 변경 이력

| 날짜 | 변경 | 대상 | 사유 |
|---|---|---|---|
| 2026-11-30 | 신규 작성·구현 | R1~R7, C1~C9 | 사내 Windows 설치처 큐의 미반영 대기 6건 |
| 2026-11-30 | 독립 리뷰 2회차 PASS — C9 체크, 알려진 한계에 git 2.31 미만 fail-open 기록(N1) | C9, 알려진 한계 | reviewer 델타 판정 |
| 2026-11-30 | 독립 리뷰 1회차 반영 — R2 연결 worktree, R5 UTF-8 모드 인코딩, C2·C6 확장(fail-open·엄격 stdout 시험) | R2, R5, C2, C6 | reviewer REWORK(M1·S1~S5) |
