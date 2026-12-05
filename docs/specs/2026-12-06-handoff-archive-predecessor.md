# 교대한 앞 세션 탭 자동 보관

- 날짜: 2026-12-06
- 상태: 구현됨(HA-C6 실환경 관측 대기)
- 관련: [2026-11-30-handoff-epic-workspace](2026-11-30-handoff-epic-workspace.md)(같은 `spawn`), [2026-11-29-relay-dashboard](2026-11-29-relay-dashboard.md) R8·R143(관제의 끝남 판정), 루트 AGENTS.md §14, `orchestrate` 「Completed-task context rotation」

## 배경

컨텍스트 교대(`session-handoff.py spawn`)는 후속 세션을 열고 앞 세션은 마지막 보고를 남긴 뒤 턴을 끝낸다. Paseo는 그 앞 세션을 닫지 않는다. 앞 세션은 `idle`로 남고, 탭도 그대로 쌓인다(관제 스펙 U11 관측).

2026-12-06 이 기기 실측(`paseo ls -a -g --json`, `paseo inspect`) 결과는 다음과 같다.

- 후속에 넘긴 앞 세션은 68개였다.
- 그중 61개는 `closed`이고 보관(`Archived: true`)되어 있었다. 사용자가 앱에서 탭을 직접 닫은 결과로 보인다.
- 나머지 7개는 `idle`로 열려 있었다.

사용자 지시는 「탭은 닫는 게 맞을 거 같아. 쌓이면 복잡하잖아」다. 관제가 넘긴 세션을 「진행 중」으로 보이던 문제는 관제 R143이 읽는 쪽에서 따로 고쳤다. 이 스펙은 탭 자체를 정리한다.

비유하면 이어달리기에서 바통을 넘긴 주자가 트랙 밖으로 나가는 것이다. 다만 바통이 손을 떠난 것을 확인한 뒤, 그리고 그 주자가 숨을 고르고 멈춘 뒤에만 나간다.

## 목표

- 후속 세션을 연 앞 세션이 마지막 턴을 끝내면 그 탭을 자동으로 보관한다(앱에서 탭을 닫은 것과 같은 상태).
- 일하는 중인 세션은 절대 끊지 않는다.

## 비목표

- 이미 쌓인 `idle` 앞 세션의 일괄 정리. 이것은 사용자 확인을 받고 한 번 손으로 한다(§3 — 자원 삭제 계열).
- 보관 해제·되살리기. Paseo 0.18.2 CLI에는 보관 해제 명령이 없다.
- 병렬 레인 세션의 정리. 레인은 `spawn`으로 이어지지 않으면 이 경로를 타지 않는다.

## 요구사항

- HA-R1 (언제 띄우나): `spawn`은 후속을 열고(`run`) 떼어 내기(`agent detach`)까지 성공한 뒤에만 보관 도우미를 띄운다. 떼어 내기가 실패하면 띄우지 않는다. 후속이 아직 이 세션에 붙어 있으면 이 세션을 보관할 때 후속까지 멈출 수 있기 때문이다. 열기 실패(70 포함)·거절(64·69·73·77·71)에서도 띄우지 않는다.
- HA-R2 (분리): 도우미는 `spawn`과 같은 스크립트의 `retire --agent <이 세션 id>`를 별도 프로세스로 실행한다. POSIX는 새 세션(`start_new_session`), Windows는 `CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP`으로 띄운다(`DETACHED_PROCESS`면 도우미가 부르는 `paseo.cmd`마다 콘솔 창이 뜰 수 있다). 표준 입력은 비우고, 출력은 `<하네스 루트>/_workspace/relay/retire/<id>.log`에 덧붙인다. 도우미를 띄우지 못해도 `spawn`의 결과(종료 0, 새 id 출력)는 바뀌지 않는다. 대신 stderr에 한 줄을 남긴다.
- HA-R3 (기다리기): `retire`는 먼저 `paseo wait <id> --timeout 3600`으로 이 세션이 유휴가 되기를 기다린다. 이 명령이 0이 아니면 보관하지 않고 끝난다.
- HA-R4 (보관 전 확인): 기다린 뒤 다음 둘을 다시 읽는다. 하나라도 맞지 않거나 읽지 못하면 보관하지 않는다.
  - ① `ls -a -g --label handoff-from=<id> --json`에 후속이 있다.
  - ② `inspect <id> --json`의 `Status`가 `idle`이고 `Archived`가 거짓이다.
  `wait`가 시간 한도에서 0으로 끝나는 경우가 있더라도, 이 ②가 일하는 중인 세션을 지킨다.
- HA-R5 (보관): 위가 모두 맞을 때만 `paseo archive <id>`를 `--force` 없이 실행한다. 결과(보관함·건너뜀과 사유·실패)는 로그에 한 줄로 남긴다. `retire`의 종료 코드는 보관했으면 0, 건너뛰었으면 0(`wait` 실패 포함 — `paseo wait`는 자기 시간 한도에서도 0으로 끝나므로 판정은 HA-R4 ②가 한다), `ls`·`inspect`·`archive` 실패면 71, 사용법 오류는 64, Paseo 세션 밖(`PASEO_CLI` 없음)이면 69다. `retire`는 `--agent` 값이 Paseo UUID 모양일 때만 Paseo를 부른다.
- HA-R6 (문서): `session-handoff.py` 모듈 설명에 `retire`와 `spawn`의 보관 동작을 적는다. `orchestrate` 「Completed-task context rotation」에도 같은 사실을 한 줄로 적는다. 탭은 마지막 턴이 끝나면 닫히고, 마지막 보고는 보관된 세션에 남는다.

## 완료 기준

- [x] HA-C1 (HA-R1): `spawn` 성공 시 도우미가 떠서 가짜 Paseo에 `wait <ME> --timeout 3600` → `ls --label handoff-from=<ME>` → `inspect <ME>` → `archive <ME>` 호출이 차례로 남는다. `archive`에는 `--force`가 없다. 떼어 내기 실패·열기 실패(70)·이미 후속 있음(73)에서는 `wait`·`archive` 호출이 없다. 도우미를 띄우지 못하면(로그 디렉터리를 만들 수 없음) `spawn`은 그래도 0과 새 id를 내고 stderr에 한 줄을 남긴다(`session-handoff_test.py` `Retire`).
- [x] HA-C2 (HA-R4): `retire`는 다음 각 경우에 `archive`를 부르지 않고 0으로 끝난다 — 후속이 없음, `Status`가 `running`, 이미 `Archived`. `ls`나 `inspect`를 읽지 못하면 71로 끝나고 `archive`를 부르지 않는다.
- [x] HA-C3 (HA-R3): `wait`가 0이 아니면 `archive`를 부르지 않는다.
- [x] HA-C4 (HA-R5): UUID가 아닌 `--agent`는 64이고 Paseo를 부르지 않는다. `PASEO_CLI`가 없으면 69다. 보관했으면 로그 파일에 `archived` 줄이 남는다.
- [x] HA-C5 (§13-4 — 수동): 독립 리뷰 PASS. 가드 변이가 시험을 빨갛게 만든다 — 떼어 내기 실패에서도 도우미 띄우기, `Status` 확인 제거, 후속 확인 제거, `wait` 실패 무시. 충족(2026-12-06): 독립 리뷰(Opus) PASS, 네 변이와 `Archived` 확인 제거 변이 모두 빨강. Low 6건 반영(문구·73 시험·띄우기 실패 시험·Windows 창·`wait` 실패 문구). 한계: 떼어 내기 실패 변이는 2초 대기에 기대므로 부하가 높으면 거짓 초록일 수 있다.
- [ ] HA-C6 (수동 — 실환경): 실제 교대 한 번 뒤 앞 세션이 `closed`·`Archived: true`가 되고 앱 탭 목록에서 빠진다. 후속 세션은 계속 돈다. 부분 관측(2026-12-06): 같은 작업 트리를 쓰던 말문 #27 체인이 교대할 때 앞 세션 `fa7519cc-…`가 `closed`·`Archived: true`가 됐고(로그 `archived`), 후속 `4b42bdea-…`는 `running`이었다. 앱 탭 목록은 보지 않았다.

## 결정

| ID | 결정 | 이유 | 바꾸려면 |
|---|---|---|---|
| HA-D1 | 앞 세션이 스스로 보관하지 않고, 분리된 도우미가 유휴를 기다린 뒤 보관한다 | 보관 명령을 실행하는 세션이 곧 보관될 세션이면 마지막 보고 전에 끊기거나 `--force`가 필요하다. 유휴를 기다리면 마지막 보고까지 남는다 | `retire` 대신 후속 세션의 첫 행동으로 앞 세션 보관을 지시할 수 있다(프롬프트 의존이라 택하지 않음) |
| HA-D2 | 닫기는 `archive`(소프트 삭제)로 한다. `delete`는 쓰지 않는다 | 실측에서 앱의 탭 닫기 결과가 `closed` + `Archived`였다. `archive`는 기록을 남기고, 관제 체인(`ls -a`)에도 계속 보인다. `delete`는 하드 삭제다 | — |
| HA-D3 | 기다림 한도는 1시간이다 | 마지막 보고는 보통 몇 분 안에 끝난다. 1시간이 지나도 일하고 있으면 무언가 이상한 것이니 탭을 남겨 사람이 보게 한다 | `RETIRE_WAIT_SECONDS` |
| HA-D4 | 보관은 `spawn`의 기본 동작이다. 끄는 설정은 두지 않는다 | 사용자 지시가 「닫는 게 맞다」였다. 끄는 설정은 쓰임이 관측되면 더한다 | `spawn`에서 도우미 띄우기 한 줄을 지운다 |

## 미확인

- HA-U1: 보관된 앞 세션의 기록을 앱에서 다시 여는 경로(보관함 화면 유무)는 확인하지 않았다. `paseo logs <id>`로는 읽힌다고 보지만 실측하지 않았다.
- HA-U2: Windows에서 분리 프로세스가 부모 Claude 세션 종료 뒤에도 사는지, 숨은 콘솔(`CREATE_NO_WINDOW`)로 창이 뜨지 않는지는 실측하지 않았다. Codex·Pi 셸 도구가 분리된 고아 프로세스를 죽이는지도 확인하지 않았다.

## 변경 이력

| 날짜 | 변경 | 대상 | 이유 |
|---|---|---|---|
| 2026-12-06 | 신설 | 이 스펙, `session-handoff.py`(`spawn`·`retire`), 시험, `orchestrate` | 사용자 지시 「탭은 닫는 게 맞을 거 같아. 쌓이면 복잡하잖아」 |
