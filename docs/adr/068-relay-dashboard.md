# ADR 068 — 이어달리기 관제 대시보드를 Paseo 플러그인으로 둔다

- **날짜**: 2026-11-29
- **상태**: 활성
- **개정**: 2026-11-29 에픽 [#47](https://github.com/nohdol97/nohdol-harness/issues/47) — GitHub 쓰기 예외 1종(`epic` 라벨 추가). 아래 「개정」 절; 2026-11-30 저장소·신뢰 목록을 `REGISTRY.md` 「관제 저장소」 절로(GHE 지원); 2026-12-07 「기존 이슈 등록」 폐지(R157) — #47의 GitHub 쓰기 예외 철회, 플러그인은 GitHub에 쓰지 않음
- **관련**: [스펙 2026-11-29-relay-dashboard](../specs/2026-11-29-relay-dashboard.md), 에픽 [#43](https://github.com/nohdol97/nohdol-harness/issues/43), [ADR 064](064-session-merge-and-continuous-run.md)(연속 진행·이어 달리기), [ADR 066](066-retire-paperclip-integration.md)(Paperclip 패널 폐기), [ADR 067](067-epic-test-scaffold-first.md)(T0 시험 골격), 루트 AGENTS.md §3·§4·§13-0
- **대상**: `.agents/integrations/relay-dashboard/`(플러그인·`setup.py`·`README.md`), `.agents/hooks/relay-pending.py`, `.agents/hooks/session-handoff.py`(`paused`·`spawn` 77·`--epic`·`context --agent`), `.agents/skills/orchestrate/SKILL.md`, `.agents/skills/harness-install/SKILL.md` 3j, `AGENTS.md`·`AGENTS.ko.md` §4(`relay/` 보존 예외)·§14(태스크 경계의 멈춤 확인), `README.md`

## 배경

긴 작업은 GitHub 에픽 이슈를 따라 세션이 태스크를 하나씩 처리하고, 컨텍스트가 차면 진행 로그를 남긴 뒤 `session-handoff.py spawn`으로 후속 세션을 띄우는 체인으로 돈다(이어달리기). 이 체인을 보려면 이슈 코멘트와 Paseo 탭을 오가야 했고, 제어 수단은 실행 중인 턴에 끼어드는 채팅뿐이었다. 에이전트가 사용자 확인을 기다리며 멈춰도 그 사실이 한곳에 모이지 않았다.

설계를 묶은 실측 사실이 둘 있었다. ① Paseo `status`는 세션이 일하는 중에도 `idle`로 보인다. ② 이 저장소는 공개 저장소라 누구나 이슈에 코멘트를 달 수 있다.

## 결정

1. **Paseo 0.18.1 클라이언트·서버 플러그인으로 둔다.** 위치는 `.agents/integrations/relay-dashboard/`다. 매니페스트는 상한 없이 `>=0.18.1`이고, 호환성은 설치 때 `plugin ls --json` 등록 확인이 판정한다(스펙 D22).
2. **화면은 읽기 위주의 사본이다(G5).** GitHub 이슈와 Paseo가 원본이고 플러그인은 권위 있는 상태를 갖지 않는다. 값마다 읽은 시각을 붙이고, 읽지 못한 값은 「확인 안 됨」으로 둔다. GitHub에는 쓰지 않는다(예외 1종 — 아래 「개정」). 서버가 디스크에 쓰는 것은 멈춤 표지와 주인 세션이 끝난 대기 기록 1건 지우기뿐이다.
3. **제어는 고정 argv로만 한다.** `gh` 읽기 전용 명령(#47 개정으로 쓰기 `gh issue edit <n> --repo <r> --add-label epic` 하나가 더해졌다 — 아래 「개정」), `paseo ls|inspect|provider ls|run|send|stop|agent detach`, `session-handoff.py context --agent`만 `shell: false`로 실행한다. 모든 id·저장소는 정규식으로 검증하고, Windows에서는 아무것도 실행하지 않는다. 승인·거절·답변은 언제나 `--behavior steer`로 보낸다.
4. **하네스 쪽 신호는 `_workspace/relay/` 아래 파일로 주고받는다.** 사용자 확인·질문은 `relay-pending.py`가 쓰는 대기 기록(`pending/<agentId>/<id>.json`, 지문 16자)이다. 멈춤은 서버가 쓰는 표지(`pause/<agentId>.json`)다. `session-handoff.py paused`는 표지가 없다고 확실할 때만 `none`이고, `spawn`은 그 밖의 모든 경우 77로 후속을 띄우지 않는다(멈춤 쪽으로 실패). 이 디렉터리는 세션이 끝나도 의미가 남으므로 루트 AGENTS.md §4의 정리 예외에 `relay/`를 넣는다.
5. **신뢰 필터를 둔다.** 에픽 이슈와 PR은 작성자가 설정 `trustedLogins`(기본 저장소 소유자)에 든 것만, 진행 로그는 `authorAssociation`이 `OWNER`·`MEMBER`·`COLLABORATOR`인 코멘트만 믿는다. 외부 텍스트가 다른 세션으로 가는 길은 재개·병렬·등록 프롬프트 셋이고, 모두 봉투를 씌워 사용자가 미리 본 뒤에만 간다.
6. **harness-install에 붙인다.** 설치 도우미 `setup.py`가 `pluginsEnabled`를 켜고, 이 디렉터리를 로컬 플러그인으로 설치하고, 등록을 확인한다. 사용자 결정(2026-11-29, 「물어보지 않고 설치하게 해」)에 따라 묻지 않고 실행하며 `사내` 프로필에서도 같다. 플러그인 제거·재설치는 하지 않는다 — `plugin remove`가 플러그인 설정까지 지우기 때문이다(D46). 설정은 쓰지 않고 넣을 값만 출력한다(D48).
7. **문서를 층으로 나눈다.** 설정 키·기록 스키마·종료 코드·설치 절차는 [통합 디렉터리 README](../../.agents/integrations/relay-dashboard/README.md)에 두고, 루트 `README.md`에는 한 줄과 링크만 둔다.

## 기각한 대안

| 대안 | 기각 이유 |
|---|---|
| 폐기한 Paperclip 패널(ADR 060, ADR 066이 폐기) 되살리기 | 사용자가 Paperclip을 쓰지 않는다. 0.11.2 코드가 0.18.1에서 그대로 컴파일되는지도 미확인이었다(U9). 보안 자세와 `node:test` 모의 시험 방식만 재사용했다 |
| 대시보드가 GitHub에 쓰기(체크박스·코멘트·태스크 건너뛰기) | 이슈 본문을 두 곳에서 고치면 진행 로그와 체크리스트가 어긋나고 그 어긋남을 고칠 주인이 사라진다(비목표). 라벨 추가 1종은 #47 개정에서 허용했다 — 이슈 내용이 아니라 선택 키라 이 이유가 닿지 않는다(아래 「개정」) |
| 대기 기록을 이슈 코멘트로 두기 | 확인 요청에는 사내 식별값이 들기 쉽고 이슈는 저장소 밖으로 나가는 산출물이다(§3, D3) |
| Paseo `status`로 세션 생사 판정 | 일하는 중에도 `idle`로 보인다. 끝남 증거(`closed`·보관)만 쓴다(R8) |
| 플러그인 `PaseoApi`로 조회·제어 | CLI 출력과 `--behavior`는 실측됐지만 API의 `send` 옵션은 미확인이었다. 실행기 한 곳을 모의로 바꿔 시험할 수 있다(D6) |
| 「멈춤 예약」을 메시지로 전하기 | 메시지는 실행 중인 턴에 끼어들거나 끊는다. 표지는 태스크 경계에서 읽힌다(D11) |
| 멈춤 신호를 못 읽으면 계속 진행 | 잘못 멈추면 재개 한 번으로 고치지만, 잘못 이어 가면 멈춘 작업이 다시 돈다(D5) |
| 일괄 승인·임의 명령 실행·셸 경유 실행 | 오래된 영향 범위로 파괴적 작업을 승인하는 것이 이 기능의 가장 큰 위험이다(비목표, D13) |
| 설치 도우미가 플러그인 설정을 직접 쓰거나 다른 출처 설치를 바꾸기 | 공식 CLI 쓰기 경로가 없고, 문서화되지 않은 데몬 파일을 고치면 다른 플러그인 설정을 깰 수 있다. `remove`는 설정을 지워 데이터 손실이다(D24·D46·D48) |
| 매니페스트에 Paseo 버전 상한 두기 | 「최신 Paseo 설치 + UI 부착」(D0)이 다음 마이너 버전부터 설계상 실패한다. 등록 확인이 실제 관문이다(D22) |

## 영향

- Paseo 세션의 orchestrate는 태스크 경계마다 `paused`를 읽고, 사용자 확인·질문 전에 대기 기록을 쓴다. Paseo 세션이 아니면(69) 동작이 바뀌지 않는다.
- `_workspace/relay/`는 정리 대상에서 빠진다. 표지는 체인 종료 사유의 증거로 남는다.
- 새 설치처는 harness-install 때 Paseo 플러그인 기능이 켜지고 이 플러그인이 설치된다. 화면 설정에는 `setup.py`가 출력한 값을 사용자가 한 번 넣어야 한다.
- 미검증 범위: Paseo가 없거나 플러그인 기능이 꺼진 상태의 첫 설치(U13, 가짜 CLI 시험만), 앱 화면 그리기(웹 번들 403으로 미관측), 실물 휴대 기기. 상세는 통합 README 「알려진 한계·미검증」.
- **되돌리는 법**: `.agents/integrations/relay-dashboard/`를 지우고 `paseo plugin remove nohdol-relay-dashboard`(플러그인 설정도 지워지므로 사용자 확인 뒤), orchestrate의 `paused`·대기 기록 문단과 harness-install 3j를 지우고, §4 예외에서 `relay/`를 뺀다. 이 ADR은 대체 ADR을 쓰고 남긴다.

## 이유

체인의 상태와 제어를 한 화면에 모으되, 화면이 원본을 가장하거나 외부 텍스트가 다음 세션의 지시가 되는 길을 열지 않으려는 것이다. 그래서 상태는 사본으로만 두고, 실행은 고정 argv로 묶고, 멈춤은 읽지 못해도 멈추는 쪽으로 실패하게 했다.

## 개정

| 날짜 | 변경 | 대상 | 이유 |
|---|---|---|---|
| 2026-11-29 | GitHub 쓰기 예외 1종 — 「기존 이슈 등록」이 `gh issue edit <n> --repo <repo> --add-label epic`(인자 배열, 셸 없음, 라벨 이름은 실행기 상수)을 실행한다. 체크박스·코멘트·본문 수정·라벨 지우기는 계속 하지 않는다. 결정 2·3과 기각 표의 「GitHub에 쓰기」 행은 이 예외를 뺀 나머지에 그대로 적용된다 | [스펙](../specs/2026-11-29-relay-dashboard.md) 「기존 이슈 등록 (#47)」 R50~R58·D80, `server/executor.ts` `gh-add-epic-label` | 사용자 지시(2026-11-29, 에픽 #47) — 라벨이 없는 기존 이슈는 대시보드에 나타날 길이 없었다. `epic` 라벨은 이슈 내용이 아니라 work-tracker 에픽 표지이자 대시보드의 선택 키라 기각 이유(본문을 두 곳에서 고쳐 어긋남)가 닿지 않고, GitHub에서 떼면 되돌아간다 |
| 2026-11-29 | 결정 5의 「외부 텍스트가 세션에 닿는 길」을 재개 하나에서 재개·병렬·등록 셋으로 고침 | 이 문서 결정 5, [스펙](../specs/2026-11-29-relay-dashboard.md) R47·R52 | #46 병렬 세션과 #47 등록이 각자 이슈 제목을 담은 프롬프트를 세션에 보낸다. 결정 5의 문장이 옛 한 길만 적어 사실과 어긋났다(#47 T0 스펙 정리 N2). 세 길 모두 R14의 봉투 한 줄과 미리 보기 뒤 전송을 지킨다 |
| 2026-11-30 | 결정 2의 「서버가 디스크에 쓰는 것은 …뿐이다」에 읽기 캐시 파일 2개(`<harnessRoot>/_workspace/relay/cache/`의 `ended-inspects.json`·`overview.json`)를 더한다. 캐시는 원본이 아니고 값은 원래 읽은 시각과 함께 보이며(R4), 제어는 쓰지 않는다 | [스펙](../specs/2026-11-29-relay-dashboard.md) R5·R67~R73·D100~D106 | 새 서버 첫 전체 현황 8초 중 6초가 불변인 끝난 세션의 `inspect`라 디스크에 두면 첫 응답이 0.04초·다시 만든 응답이 2.8초가 된다(실측). 쓰기 범위가 늘었으므로 허용 목록을 시험(C38)이 정확히 붙잡는다 |
| 2026-11-30 | 결정 5의 신뢰 목록과 저장소 목록의 원천을 플러그인 설정(`trustedLogins`·`repositories`)에서 하네스 루트 `REGISTRY.md` 「관제 저장소」 절로 옮긴다(설정에는 `harnessRoot`·`paseoCli`만 남음). 저장소는 `owner/name` 또는 GHE `host/owner/name`이고 gh에 그대로 넘긴다. 신뢰 규칙(작성자 `author.login`·진행 로그 `authorAssociation`)은 그대로다 | 이 문서 결정 5, [스펙](../specs/2026-11-29-relay-dashboard.md) R3·R59·R74~R81·D107~D113, `harness-install` 3j | 사내 설치처 관찰(2026-11-30): gh 호출과 하위 저장소 `origin` 인식이 github.com 고정이라 GHE 저장소의 에픽·PR·재개가 「확인 안 됨」이었다. 저장소는 설치처마다 달라 「경량 모델」처럼 설치처 고유 파일에 두고 `harness-install`이 쓴다(사용자 지시) |
| 2026-11-30 | 결정 2의 「서버가 디스크에 쓰는 것은 …뿐이다」에 보관 목록 1개(`<harnessRoot>/_workspace/relay/archive.json`)를 더한다. 보관은 전체 현황 카드를 숨기는 보기 설정일 뿐 체인·승인·GitHub 상태가 아니며, 형식 밖 파일은 덮어쓰지 않고 읽지 못하면 아무것도 숨기지 않는다. GitHub 쓰기 경계는 그대로다 | [스펙](../specs/2026-11-29-relay-dashboard.md) R5·R86~R89·D117~D119 | 사용자 지시 2026-11-30 — 끝난 에픽을 관제에서 숨기는 보관 기능. 여러 클라이언트가 같은 목록을 봐야 해 서버 파일로 두고, GitHub 라벨 안은 다른 사람에게 보이는 상태를 바꾸므로 기각 |
| 2026-11-30 | 결정 3의 고정 argv에 `paseo workspace ls --json`(읽기)과 `paseo workspace rename <wks id> <제목>`(Paseo 쓰기)을 더한다. 대시보드가 띄운 세션이 새 워크스페이스를 만들었을 때만(실행 직전·직후 목록 비교로 새 것이 정확히 하나) 제목을 `#<n> <에픽 제목>`으로 바꾸고, 기존 워크스페이스는 바꾸지 않는다. 워크스페이스 id는 `^wks_[0-9a-f]{16}$`, 제목은 `#`로 시작하는 위치 인자 하나(80자)다. GitHub 쓰기 경계와 디스크 쓰기(결정 2)는 그대로다 | [스펙](../specs/2026-11-29-relay-dashboard.md) R20·R96·R97·D127·D128 | 사용자 지시 2026-11-30 — 재개 때 생긴 워크스페이스가 모두 「main」으로 보여 어느 에픽인지 알 수 없었다 |
| 2026-12-07 | #47의 GitHub 쓰기 예외(`gh issue edit <n> --repo <r> --add-label epic`·`gh label create epic --repo <r>`)를 철회한다. 「기존 이슈 등록」 단추·판·RPC 2개(`relay.register-preview`·`relay.register`)·실행기 명령 종류 2개(`gh-add-epic-label`·`gh-create-epic-label`)를 없애, 플러그인은 GitHub에 아무것도 쓰지 않는다. 결정 2·3과 기각 표의 「예외 1종」 문구는 이 행으로 효력을 잃고 원래의 「GitHub에는 쓰지 않는다」만 남는다. 결정 5의 「재개·병렬·등록 프롬프트 셋」은 재개·병렬 둘이 된다 — 새 이슈 프롬프트는 사용자가 직접 쓴 내용을 담고 외부 텍스트(이슈 제목 등)를 담지 않는다. 세션 없는 재개(R14)의 뿌리 보유·`epic:` 잠금(R55)과 저장소 목록·묶음(R59·R60·R80)은 재개와 새 이슈 판이 계속 쓴다 | [스펙](../specs/2026-11-29-relay-dashboard.md) R157, R50~R58·R61~R63(폐지) | 사용자 지시(2026-12-07) 「이슈등록 버튼은 없어도 될거 같네」 — 「새 이슈」(R146)가 생긴 뒤 등록 판은 쓰임새가 겹치고, 예외를 없애면 GitHub 쓰기 경계가 단순해진다 |
