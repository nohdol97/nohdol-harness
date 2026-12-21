# 이어달리기 관제 대시보드 (Paseo 플러그인)

긴 작업 체인(GitHub 에픽 이슈 하나를 세션이 차례로 이어 받아 처리하는 「이어달리기」)을 Paseo 앱 화면 하나에서 보고 제어하는 Paseo 0.18.1 클라이언트·서버 플러그인이다. 화면은 GitHub 이슈와 Paseo 상태를 읽은 **사본**일 뿐이고, 권위 있는 상태는 갖지 않는다. 설정 키·기록 형식·종료 코드·설치 절차를 확인하거나, 플러그인 코드를 고치거나, 설치가 실패한 이유를 찾을 때 연다. 설계 근거는 [스펙](../../../docs/specs/2026-11-29-relay-dashboard.md)과 [ADR 068](../../../docs/adr/068-relay-dashboard.md)에 있다.

## 구조

```text
relay-dashboard/
├── paseo-plugin.json      매니페스트 — id nohdol-relay-dashboard, requirements.paseo ">=0.18.1"(상한 없음)
├── index.server.ts        서버 입구 — 설정 등록, 실행기·조회 서비스·제어 서비스를 만들어 RPC 등록, 자동 병렬 주기 시작(정리 함수가 멈춤)
├── index.client.tsx       클라이언트 입구 — 화면 1개·사이드바 항목 등록, 사전 로딩 시작
├── server/                플러그인 서버 — 유일한 명령 실행 지점
│   ├── executor.ts        고정 argv 실행기(shell: false, 시간 제한, 출력 상한, Windows는 전체 경로·트리 종료)
│   ├── windows-command.ts SDK 0.18.1 Windows 명령줄 함수의 복사본 — 데몬이 SDK 내부 경로 가져오기를 거부해서(스펙 R123·D154), 시험이 SDK와 같음을 봄
│   ├── config.ts          설정 2키 검증 — 키마다 따로 검증해 틀린 키는 그 영역만 「설정 필요」. REGISTRY.md 「관제 저장소」 절을 읽고 project/ 하위 저장소를 저장소 목록에 붙임
│   ├── sources.ts         CLI 출력과 하네스 기록 파일(멈춤 표지·대기 기록)을 읽어 검증·가림. GitHub REST 답을 모델 이름으로 옮기고, 이슈 하나는 이슈 읽기 뒤 코멘트 읽기(코멘트 수로 쪽 고르기)
│   ├── model.ts           순수 상태 모델 — 체인 상태 판정, 진행 로그·PR 연결, 신뢰 필터
│   ├── service.ts         읽기 RPC 처리(전체 현황·에픽 상세·승인 대기함·내 PR), GitHub 응답 재사용(15초 이상, 한 주기 REST 읽기 점수에 따라 늘어남)
│   ├── read-limits.ts     조회 서비스와 제어가 같이 쓰는 읽기 한도 — 소유자 조회 재사용 1시간, `inspect` 동시 4개·`gh` 동시 8개 제한기(기억·제한기는 각자 따로)
│   ├── snapshot.ts        응답 스냅숏 — 10초 안이면 그대로, 10분 안이면 옛 값을 주고 뒤에서 새로 만듦
│   ├── control.ts         제어 RPC 처리(재개·메시지·즉시 중지·멈춤 예약/취소·승인·거절·답변·재확인·기록 닫기·병렬 열기·새 이슈 만들기(제공자 목록 읽기·세션 띄우기)·제공자별 모델 목록·자동 병렬 후보와 실행 직전 검사. 미리 보기 25초·실행 전 15초 요청 한도)
│   ├── auto-parallel.ts   자동 병렬 주기 — 60초마다 `paseo ls` 한 번으로 대상 에픽을 골라 R47과 같은 경로로 병렬 레인을 띄움(스냅숏을 쓰지 않음, 타이머 주입 가능)
│   ├── auto-ledger.ts     자동 병렬 기록(auto-parallel.json) 읽기·쓰기 — 보관 목록과 같은 방식, 형식 밖이면 덮어쓰지 않음
│   ├── archive.ts         보관 목록 파일(archive.json) 읽기·쓰기 — 요청마다 다시 읽고, 형식 밖이면 덮어쓰지 않음
│   ├── atomic.ts          임시 파일 + 이름 바꾸기 쓰기(캐시·보관 목록·자동 병렬 기록이 같이 씀)
│   ├── handlers.ts        읽기 RPC 4개·제어 RPC 16개·보관 RPC 2개 등록
│   └── epic-label.ts      relay-epic 라벨 값 인코딩(Rust 구현은 handoff.rs)
├── shared/                양쪽이 같이 쓰는 계약
│   ├── settings.ts        설정 스키마(id relay, scope host) — 키 3개
│   ├── contracts.ts       읽기 RPC·보관 RPC 계약(z.strictObject)
│   ├── control-contracts.ts 제어 RPC 계약
│   ├── patterns.ts        에이전트 id·저장소·태스크 ID 정규식
│   └── delivery.ts        전송 결과 「접수됨」/「반영됨」 판정
├── client/                화면 컴포넌트 — React Native 기본 요소만
│   ├── screen.tsx 등      화면(내부 탭: 전체 현황·에픽 상세·승인 대기함·내 PR)·사이드바·모달·사이드바 보기의 「관제 | 워크스페이스」 전환(`sidebar-view.tsx`·`workspace-header.tsx`)
│   └── logic/             React 없는 화면 판정 함수(시험이 node:test로 직접 불러옴)
└── tests/                 node:test 시험(*.test.ts)과 실측 모양 fixture
```

이 디렉터리 밖에 있는 짝:

| 경로 | 역할 |
|---|---|
| `.agents/native/bin/harness relay-pending` | 에이전트가 사용자 확인·질문으로 멈출 때 대기 기록을 쓰고(`add`·`update`), 대시보드 답을 대조하고(`check`), 지운다(`resolve`) |
| `.agents/native/bin/harness session-handoff` | `paused [--honor]`(멈춤 표지 읽기), `spawn`(표지가 있으면 77로 후속 거절, `--epic` 라벨 — `github.com/o/r#n`은 `o/r#n`으로 바꿔 인코딩, 물려받은 라벨과 같은 이슈면 그 표기를 씀 — 스펙 `2026-11-30-handoff-epic-workspace` HW-R9), `context --agent <id> --json`(다른 세션 컨텍스트 측정) |
| `.agents/skills/orchestrate/SKILL.md` | 태스크 경계마다 `paused`를 읽는 규칙과 대기 기록을 묻기 전에 쓰는 규칙 |
| `.agents/skills/harness-install/SKILL.md` 3j | 설치 때 `.agents/native/bin/harness setup`를 묻지 않고 실행하는 단계(「관제 저장소」 절도 여기서 쓴다) |
| `<harnessRoot>/REGISTRY.md` 「관제 저장소」 절 | 저장소 목록과 저장소별 신뢰 로그인(설치처마다 다르고 git에 올리지 않음 — 아래 「관제 저장소」) |
| `_workspace/relay/` | 멈춤 표지(`pause/`)·대기 기록(`pending/`)·읽기 캐시(`cache/`)·보관 목록(`archive.json`)·자동 병렬 기록(`auto-parallel.json`) — 세션 간 보존 예외(루트 `AGENTS.md` §4) |

## 동작 방식

1. **조회**: 앱이 시작되면 클라이언트 등록 함수가 화면과 상관없이 전체 현황·승인 대기함·보관 목록·열린 에픽 상세를 읽어 캐시에 넣고, 앱이 `active`인 동안 10초마다 다시 읽는다(수동 새로고침도 가능). 화면은 그 캐시를 바로 그린다. 서버는 응답 스냅숏을 들고 있다가 10초 안이면 그대로, 10분 안이면 옛 값을 주고 뒤에서 새로 만든다. 서버는 `gh api`(REST GET 읽기 전용)·`paseo ls|inspect`·`.agents/native/bin/harness session-handoff context --agent`·`_workspace/relay/` 파일을 읽어, 값마다 읽은 시각을 붙여 돌려준다. GitHub 읽기는 다섯 가지 REST 읽기(에픽 목록·이슈 하나·코멘트·PR 목록·저장소)이고 한 번이 REST core 1점이다 — GraphQL은 쓰지 않는다. 사내 GHE에서 GraphQL 한도(시간당 2,000점)를 대시보드 혼자 다 써서 2026-12-16에 옮겼다. 목록 답에는 코멘트 수만 있어, 카드의 「다음」·진행 로그가 필요한 에픽마다 코멘트를 따로 읽는다 — 코멘트가 없으면 읽지 않고, 100개 이하면 한 번, 넘으면 가장 새 코멘트가 든 마지막 쪽만 읽는다(그래서 101개면 마지막 1개로만 판정한다). 응답 재사용 시간은 `max(15초, 한 주기 읽기 점수 × 3600초 ÷ 1000)`으로, 한 주기 점수는 저장소마다 에픽 목록 1 + 카드 코멘트 읽기 수 + (열린 에픽이 있으면) PR 목록 1 + 열린 에픽 수다 — 읽기 서비스는 시간당 1,000점(REST core 5,000점의 20%) 안에 머문다. 관제 읽기(자동 병렬 판정 등)는 재사용하지 않아 이 계산 밖이고, 본 체인이 살아 있는 에픽마다 시간당 약 240점이 더해진다(스펙 R43·R161~R163). 에픽 목록·PR 목록은 gh의 `--jq` 고정 투영으로 쓰는 필드만 받는다 — 투영 없는 PR 목록 100개는 github.com에서 1.8 MB까지 재어 출력 상한 2 MiB에 가까웠다(스펙 D193). 읽지 못한 값은 마지막 값을 보이지 않고 「확인 안 됨」, 10분 지난 값은 흐리게 표시한다. 전체 현황은 저장소들과 각 저장소의 카드를 동시에 만들고, 에픽 상세는 체인 읽기와 GitHub 읽기를 동시에 시작한다 — 응답은 차례로 읽었을 때와 같고, `paseo inspect`는 서비스 전체에서 4개까지만, `gh api`는 8개까지만 동시에 부른다(스펙 R64·R65·R164 — 관제도 따로 8개).
2. **신뢰 필터**: 에픽 이슈와 PR은 작성자 `author.login`이 그 저장소의 신뢰 로그인(`REGISTRY.md` 「관제 저장소」 절의 신뢰 로그인 칸 — 비면 저장소 소유자 1명, 아래 「관제 저장소」)에 든 것만, 진행 로그 코멘트는 `authorAssociation`이 `OWNER`·`MEMBER`·`COLLABORATOR`인 것만 믿는다. 공개 저장소라 누구나 코멘트를 달 수 있기 때문이다. 두 목록은 따로 동작한다 — 진행 로그의 신뢰는 저장소 관계(`authorAssociation`)로만 정하고 신뢰 로그인은 보지 않는다(`server/model.ts` `TRUSTED_ASSOCIATIONS`·`parseComments`). 그래서 재개 프롬프트의 「첫 행동」(최신 신뢰 진행 로그의 「다음」)은 신뢰 로그인을 좁혀도 저장소 협업자(`COLLABORATOR`)·조직 구성원(`MEMBER`)·소유자(`OWNER`) 누구나 정할 수 있다. 신뢰 로그인이 막는 것은 에픽 이슈 자체(작성자가 목록 밖이면 재개 미리 보기가 열리지 않는다)와 PR 연결이다. 재개 프롬프트는 사용자가 미리 보고 고칠 수 있고 외부 텍스트 봉투가 붙는다(스펙 R7·R14·D19). `<private>…</private>` 구간은 클라이언트로 보내지 않는다.
3. **체인 상태**: `paseo ls -a -g --json`에서 같은 `relay-epic` 라벨 세션을 `handoff-from` 라벨로 이어 체인을 만든다. 세션 생사는 Paseo `status`가 아니라 끝남 증거(`closed`·보관, 또는 같은 체인 안의 후속 세션 — R143)로 정한다 — 일하는 중에도 `idle`로 보이고, 후속을 띄운 앞 세션도 `idle`로 남기 때문이다. 후속이 다른 에픽 라벨(또는 라벨 없음)로 이어졌으면 그 세션도 끝난 것이고, 본 체인 마지막 세션이 그렇다면 에픽은 「다른 에픽에서 이어짐」이며 재개를 열지 않는다 — 재개의 후속 검사가 어차피 거절하기 때문이다(R145). 본 체인이 끝났어도 살아 있는 병렬 레인 세션이 있으면 에픽은 「진행 중」이다(R126). 에픽 상세는 진행 중인 세션만 보인다 — 세션 체인의 본 체인·레인 안과 컨텍스트 사용량 판은 살아 있는 세션만 그리고, 끝난 세션은 모두 「이전 세션 N개」 단추 뒤에 접는다(누르면 원래 차례로 모두 보인다). 병렬 레인도 살아 있는 레인만 그리고 끝난 레인은 「끝난 레인 N개」 뒤에 접는다. 펼침은 화면 안 상태라 다른 에픽으로 가면 다시 접히고, 판의 신선도 표시는 접힌 세션의 값도 센다(R138~R140).
4. **승인 1건**: 에이전트가 `.agents/native/bin/harness relay-pending add`로 대기 기록을 쓰고 채팅으로도 묻는다. 사용자가 승인 대기함의 카드에서 영향 범위와 되돌리는 방법을 보고 「승인」을 한 번 누르면, 서버가 기록을 다시 읽어 지문·중복 전송 장부를 검증한 뒤 고정 문구를 `paseo send --no-wait --behavior steer`로 보낸다. 체크·대상 이름 입력·영향 범위 측정 시각의 만료 판정은 없다 — 측정 시각은 신선도 표시로만 보이고, 「다시 확인 요청」은 필요할 때 쓰는 선택 동작이다. 에이전트는 `check`로 지문을 대조한 뒤 `resolve`하고 행동한다.
5. **멈춤**: 「현재 태스크 뒤 멈춤」은 `after-task` 표지만 쓴다(메시지 없음). 즉시 중지는 `stop` 표지 쓰기 → `paseo stop` → 고정 중지 문구(`--behavior interrupt`)를 한 단계가 실패해도 모두 시도한다. 세션은 태스크 경계마다 `paused`를 읽고 멈추며, 진행 로그를 남긴 뒤 `paused --honor`로 `honoredAt`을 기록한다. `spawn`은 표지가 있거나 읽지 못하면 77로 후속을 띄우지 않는다.
6. **재개**: 체인 마지막 세션이 끝났거나 `honoredAt`이 있는 표지가 있을 때만 열린다. 최신 신뢰 진행 로그의 「다음」으로 만든 프롬프트(외부 텍스트 봉투 포함)를 사용자가 미리 보고 고친 뒤 `paseo run`으로 새 세션을 띄운다. 에픽의 워크스페이스(이름이 `<프로젝트> #<n>`으로 시작하고, 에픽 라벨 세션이 있으며, `cwd`가 하네스 루트이고, id가 `wks_` + 16자리 소문자 16진수인 것 — 본 체인 세션이 든 워크스페이스가 먼저이고, 없으면 병렬 세션만 든 워크스페이스. 세션 후속의 판정에 id 형식 조건과 병렬 전용 워크스페이스 대체를 더한 것)가 이미 있으면 `--workspace <id>`로 거기에 열고 이름은 건드리지 않는다. 병렬 세션도 같다(스펙 R125). 없을 때만 Paseo가 새 워크스페이스를 만든다 — 그 실행이 새 워크스페이스를 만들었으면(실행 직전·직후 `paseo workspace ls` 비교로 새 워크스페이스가 정확히 하나일 때만) 이름을 `<프로젝트> #<n> <에픽 제목>`(병렬 세션은 `<프로젝트> #<n> <태스크 ID> <에픽 제목>`. 프로젝트는 `project/` 아래 디렉터리 이름, 없으면 저장소 이름의 마지막 `/` 뒤)으로 바꾼다 — 기존 워크스페이스에 들어갔으면 이름을 건드리지 않는다(스펙 R96·R97). 재개·병렬·새 이슈 세 판의 모델 칸은 고른 제공자가 내놓는 모델(`paseo provider models <제공자> --json`)의 드롭다운이고 첫 항목 「제공자 기본값」은 `--model` 없이 띄운다. 목록을 읽는 중이거나 읽지 못해도 「제공자 기본값」으로 실행할 수 있고, 서버는 목록에 없는 모델을 실행 전에 거절한다(스펙 R124). 권한 mode는 마지막 세션의 mode를 물려받고, 물려받을 것이 없으면(체인에 세션이 없는 재개·새 이슈·다른 제공자를 고른 경우) `paseo provider ls --json`의 그 제공자 `defaultMode`(Paseo가 제공자마다 정하는 기본 mode — claude는 `auto`, Bedrock·Vertex 환경이면 `default`. Paseo 앱이 새 에이전트에 미리 고르는 값과 같다)로 띄운다 — `paseo run`은 `--mode`가 없으면 claude 세션을 「Always Ask」로 열어, 지켜보는 사람 없는 세션이 첫 권한 질문에서 멈추기 때문이다(스펙 R158·D186).
7. **묶음·검색·보관**: 전체 현황은 처음에 「프로젝트」 묶음 — 저장소마다 구역 하나(이름은 `project/` 아래 디렉터리 이름, 없으면 저장소)로 열리고, 모든 구역이 펼쳐져 있다. 구역 머리를 누르면 펼치거나 접고, 머리에는 카드 수와 응답 대기·진행 중 수가 보인다. 「상태」 단추는 예전의 세 구역(내 응답 필요 / 진행 · 멈춤 / 최근 완료)으로 바꾼다. 검색 입력에 낱말을 넣으면 제목·저장소·`#번호`·프로젝트 이름·「다음」에 모든 낱말이 든 카드만 남고, 그 구역은 모두 펼쳐진다(지우면 이전 펼침으로 돌아간다). 묶음·검색어·「보관함」 켬은 다른 화면에 갔다 와도 남고(구역 펼침만 화면이 떠 있는 동안 — 다시 열면 모두 펼침), 앱을 다시 적재하면 처음 상태다(스펙 `2026-12-15-relay-my-prs` MP-R22). 카드 바닥 줄 끝의 보관 아이콘을 누르면 그 카드가 전체 현황에서 숨고, 맨 위 「보관함」을 켜면 숨긴 카드만 보이며 「보관 해제」로 되돌린다. 보관은 보이기만 바꾼다 — 이슈·체인·승인 기록은 그대로이고, 보관한 에픽의 응답 대기도 승인 대기함과 사이드바 배지에는 그대로 보인다. 보관 목록 파일을 읽지 못하면 아무것도 숨기지 않고 경고 한 줄을 보인다(스펙 「전체 현황 묶음·보관」 절 R82~R90).
8. **새 이슈 만들기**(기존 이슈 등록은 2026-12-07 폐지 — 스펙 R157, 기존 에픽 이슈의 첫 세션은 카드의 재개로 띄움): 전체 현황의 「새 이슈」 단추가 판을 연다(다시 누르면 접음). 저장소는 `REGISTRY.md` 「관제 저장소」 절의 행과 `project/` 아래 하위 저장소를 「관제 저장소」·「프로젝트」 두 묶음으로 나눈 드롭다운이고(스펙 R59·R60·R80, 「관제 저장소·GHE」 절 R74~R81), 저장소·제공자·모델 고르기는 모두 같은 드롭다운 컴포넌트다(스펙 R156). 제공자(판을 열 때마다 `paseo provider ls`로 새로 읽음)·모델·여러 줄 내용(6 KiB 이하)을 고르고 「만들기」를 누르면, 서버가 고정 문구와 내용을 그대로 이은 프롬프트로 `paseo run`(라벨 없음, 관제 저장소 루트에서)을 띄우고 새 워크스페이스 이름을 `<프로젝트> 새 이슈`로 바꾼다. 이슈를 만드는 것은 그 세션(work-tracker 등록 절차)이며 플러그인은 `gh`를 실행하지 않는다. 같은 저장소의 중복 실행은 `create:<repo>` 잠금으로만 막고, 시간 초과 뒤에는 「세션이 떴을 수 있음」을 경고한다(스펙 R146~R155).
9. **자동 병렬**: 플러그인 서버가 앱 화면과 무관하게 60초마다(첫 주기는 적재 60초 뒤, 앞 주기가 끝나지 않았으면 그 회차는 건너뜀, 정리 함수는 도는 주기도 다음 기록 쓰기·실행 앞에서 멈춤) 병렬 레인을 알아서 연다. 주기는 서비스의 스냅숏·디스크 캐시를 읽지도 만들지도 않는다. 주기마다 설정을 새로 읽어 `autoParallel`이 `false`이면 명령을 하나도 실행하지 않는다. 켜져 있으면 먼저 `paseo ls -a -g --json` 한 번만 읽어 `relay-epic` 라벨마다 본 체인을 만들고, 마지막 세션이 살아 있으며 라벨이 관제 저장소의 `owner/repo#n`으로 되돌아가는 에픽만 대상으로 삼는다 — 그런 에픽이 없으면 한 주기의 명령은 `ls` 하나뿐이고 GitHub는 읽지 않는다. 대상 에픽마다 병렬 실행(R47)과 같은 새 읽기로 후보를 판정해, 그 에픽에 병렬 레인이 `ls`에 살아 있든 끝났든 없고 자동 병렬 기록에도 없는 태스크만 자동 후보로 삼는다(끝난 레인이 있거나 한 번 자동으로 띄운 태스크는 수동 「병렬」만 다시 연다). 띄우기 직전마다 본 체인 마지막 세션이 살아 있고(`inspect`) 멈춤 표지가 없고 그 세션의 대기 기록이 없는지 다시 확인한다(하나라도 아니거나 읽지 못하면 그 에픽은 이번 주기에 건너뜀 — 대기 기록은 그 세션 디렉터리만 읽어, 다른 세션의 형식 밖 기록이 주기를 멈추지 않는다). 그다음 자동 병렬 기록에 그 에픽·태스크를 먼저 쓰고(쓰기 실패나 형식 밖 기록 파일이면 그 주기는 띄우지 않고 파일을 덮어쓰지 않음) 병렬 실행과 같은 경로(잠금·다시 판정·모델 검사·워크스페이스·이름·띄운 기록)로 기본 프롬프트와 본 체인 마지막 세션의 제공자·모델·mode·thinking으로 후보를 판정 순서대로 하나씩 띄운다. `paseo run`까지 가지 못한 시도(거절·실행 전 실패)는 기록에서 지워 다음 주기가 다시 판정하고, `run`을 부른 시도(성공·실패·시간 초과)는 기록에 남는다. 모델이 제공자 목록에 없다고 거절되면(`model-invalid`) 모델 없이 한 번만 다시 보내고, 그 밖의 거절·실패는 다음 주기가 처음부터 다시 판정한다. 결과는 화면에 따로 보이지 않고 띄운 세션은 다른 병렬 레인처럼 카드의 레인 수·에픽 상세의 레인 구역에 나타난다. 전체 현황 맨 위 줄의 「자동 병렬」 스위치가 `autoParallel`을 저장한다(스펙 「자동 병렬 열기」 절 R127~R133). 자동 병렬 기록은 서버가 스스로 비우지 않는다 — 2,000개에 닿으면 새 항목을 쓰지 못해 자동 열기가 표시 없이 멈추므로, 끝난 에픽의 항목을 파일에서 지운다(스펙 R133). 꺼진 동안에도 수동 「병렬」은 그대로다.
10. **관제 요청 시간 한도**: Paseo 데몬은 플러그인 호출 하나를 30초 안에 답하지 않으면 끊는다(취소는 보내지 않음). 그래서 관제는 서로 기대지 않는 읽기(이슈·체인·PR 목록·이슈 목록·제공자 목록, 소유자 조회와 이슈, 실행 직전 `workspace ls`와 `ls`)를 함께 부르고, 체인 구성원 `inspect`는 관제 전체에서 4개까지만, GitHub 읽기는 8개까지만 함께 부른다(스펙 R164). 끝난 구성원의 `inspect`는 `ls`의 `status`가 그대로면 관제 메모리의 값을 다시 쓰고, 저장소 소유자 조회는 1시간 다시 쓴다(실패는 다시 쓰지 않음). 재개·병렬 미리 보기는 25초가 지나면 못 끝낸 읽기를 「확인 안 됨」으로 닫아 답한다 — 다른 요청(자동 병렬 포함)이 `inspect` 네 자리나 GitHub 읽기 여덟 자리를 잡고 있어 기다리는 중이어도 같고, 한도가 지난 읽기는 나중에 자리가 나도 프로세스를 띄우지 않는다. 재개·병렬 실행과 새 이슈 만들기는 `paseo run` 전 읽기가 15초 안에 끝나지 않으면 실행하지 않고 실패로 답한다. `paseo run`을 부른 뒤에는 끊지 않는다 — 띄운 세션의 기록을 남기기 위해서다(스펙 「관제 요청 시간 한도」 절 R134~R137, 새 이슈는 R150).
11. **내 PR**: 머리의 「내 PR」 탭이 관제 저장소들의 내 PR을 한 목록으로 보인다. 「내」는 그 저장소의 신뢰 로그인(아래 「관제 저장소」)이 작성한 PR이고, 저장소마다 이미 쓰는 PR 목록 읽기(REST `pulls`, 만든 시각 최근순 100개, `updated_at` 포함)와 에픽 목록 읽기(REST `issues`, `epic` 라벨 — 코멘트는 읽지 않음)를 GitHub 응답 재사용으로 읽는다(읽기 RPC `relay.prs`). PR이 닫는 에픽은 PR 본문의 `Closes|Fixes|Resolves #n`(또는 `<저장소>#n`)으로만 정한다 — GitHub 화면의 「Development」 연결(닫는 참조)은 REST PR 목록에 없어 보지 않는다(스펙 R7·D189). 목록은 묶음 없이 마지막 활동(`updatedAt`) 최근순이고, 행은 제목 줄과 상태·메타 줄이다 — 제목(글자 15)은 첫 줄에 혼자 행 너비 전체로 줄 수 제한 없이 줄바꿈하고, 그 아래에 상태(열림·머지됨·닫힘) 아이콘·문구와 흐린 글자 12의 `#번호 · 프로젝트(「전체 프로젝트」일 때) · 에픽 #n(그 PR이 닫는 에픽) · N분 전`이 온다(메타도 줄바꿈). 주소가 그 행 저장소 자신의 PR 주소인 행(`https://github.com/<owner>/<name>/pull/<n>`, GHE 저장소면 `https://<host>/<owner>/<name>/pull/<n>` — 대소문자 무시, 스펙 MP-R21)은 행 어디를 눌러도 웹에서 열리고(링크 이름은 보이는 제목·상태·메타 순서 그대로), 넓은 화면에서는 오른쪽 GitHub 단추도 같다 — 좁은(모바일) 화면에는 단추를 두지 않아 제목이 행 너비를 다 쓴다. 다른 저장소·다른 경로·`http` 주소는 열지 않고 두 화면 모두 글자로 보인다. 에픽 상세 머리의 「GitHub」 단추도 같은 판정으로 그 에픽 저장소의 이슈 주소만 연다(GHE 에픽 포함). 「프로젝트」·「상태」 드롭다운으로 좁히고(다른 화면에 갔다 와도 남음 — 고른 프로젝트가 관제 목록에서 빠지면 「전체 프로젝트」로 보임, MP-R22·R24), 저장소를 읽지 못했거나 에픽 목록을 읽지 못한 저장소는 목록 위에 한 줄씩 알린다. 저장소마다 만든 시각(`createdAt`) 최근순 100개까지만 읽고 잘림은 알리지 않는다 — 화면은 마지막 활동순이라, PR이 100개를 넘는 저장소(PKI·malmun)에서는 일찍 만들었지만 최근에 움직인(열려 있는 것 포함) PR이 알림 없이 빠질 수 있다(사용자 요청으로 받아들인 한계, 스펙 MP-D11·MP-U4). 사전 로딩이 앱이 처음 `active`일 때 한 번만 미리 읽어 두고(10초 주기 회차에는 넣지 않음), 그 뒤로는 탭을 볼 때(10초 지난 값)와 「지금 다시 읽기」 때, 그리고 탭이 보이고 앱이 `active`인 동안 `max(30초, 저장소 수 × 2 × 3.6초)`마다(저장소 11개면 79.2초 — 이 보기 혼자 시간당 약 1,000점 안, 서버 응답 재사용 시간이 더 길면 그만큼 늦게 바뀜) 읽는다(스펙 MP-R15·MP-D5). 읽은 목록은 탭을 떠나도 버리지 않아, 다시 오면 바로 보이고 오래된 값이면 뒤에서 새로 읽는다. 읽기 전용이다 — 머지·닫기 단추는 없다(PR 머지는 그 PR을 연 세션의 `branch-workflow` 관문). 스펙 [`2026-12-15-relay-my-prs`](../../../docs/specs/2026-12-15-relay-my-prs.md).
12. **사이드바 보기**: Paseo 설정 → 사이드바 → 사이드바 보기의 「보기」에서 「이어달리기 관제」를 고르면(기기마다 따로 정하는 설정) 왼쪽 사이드바의 워크스페이스 목록 자리가 관제로 바뀌고(위쪽 머리 행과 아래쪽 줄은 그대로), 오른쪽 본문은 지금 연 워크스페이스 그대로라 관제와 에이전트 대화를 한 화면에서 함께 본다. 본문은 화면과 같고 항상 좁은(모바일) 배치이며 같은 읽기 결과·탭·필터 기억을 나눠 쓴다. 되돌리려면 같은 곳에서 「기본 보기」를 고른다(코드로 켜고 끄는 API는 없음). 사이드바 보기 맨 위의 두 단추 「관제」·「워크스페이스」로 사이드바 내용을 **전환**한다(함께 보이지 않음). 「워크스페이스」 목록은 Paseo 기본 목록의 기본 설정을 따라 그린다 — 맨 위 「고정됨」, 그다음 프로젝트별 구역(머리를 누르면 접기·펴기), 구역 안은 만든 순(새것 먼저), 구역마다 7행(끝나지 않은 행·연 행은 늘 보임) 뒤 「더 보기 N」. 행 왼쪽 표시가 에이전트 상태다 — 강조색(테마의 accent) 고리 실행 중, 경고 아이콘 입력 필요, 빨간 점 실패, 초록 점 새 결과, 흐린 점 쉼(완료). 넓은 웹 화면에서는 행 오른쪽에 상태가 바뀐 뒤 지난 시간이 보이고, 행에 포인터를 올리면 그 자리에 보관 단추가 나온다(터치 화면에서는 보관 단추가 늘 보임). 워크트리 워크스페이스와 에이전트가 실행 중인 워크스페이스는 보관 전에 행 안 확인(「워크트리 폴더가 디스크에서 지워질 수 있습니다」·「실행 중인 에이전트가 멈춥니다」)을 거친다 — Paseo는 워크트리를 보관하면 폴더를 지우고(브랜치는 남음), 플러그인에는 기본 목록의 6초 되돌리기가 없다. 보관이 거절되면(커밋하지 않은 파일 등) 그 행 아래에 「보관 실패: …」가 보인다. 행을 누르면 오른쪽 본문에 그 워크스페이스를 연다(넓은 화면에서는 목록이 그대로 남는 것으로 보지만 실제 앱 관측 전이다 — 좁은 모바일 화면에서는 덮개로 뜬 사이드바가 닫힌다). 「관제」를 누르면 관제로 돌아온다. 고른 쪽은 앱을 다시 적재할 때까지 기억하고, 처음은 「관제」다. 만들기·고정·이름 바꾸기·보관 되돌리기·보기 설정은 기본 보기에서 한다. 체인 노드의 「탭 열기」는 오른쪽 본문에 그 세션을 열고(넓은 화면에서는 관제가 그대로 남는 것으로 보지만 실제 앱 관측 전이다 — 좁은 모바일 화면에서는 덮개로 뜬 사이드바가 닫힌다), 고른 동안 사이드바의 에픽 상세는 화면에서처럼 10초마다 다시 읽는다. 링크(GitHub)는 화면처럼 바깥 브라우저로 열린다 — SDK 0.18.1은 사이드바 보기에 Paseo 안 브라우저 탭 열기(`openBrowser`)를 주지 않는다. 앱 상태에 없는(보관·삭제된) 에이전트는 열지 않는다. 스펙 [`2026-12-16-relay-sidebar-view`](../../../docs/specs/2026-12-16-relay-sidebar-view.md).

서버가 디스크에 쓰는 것은 일곱 가지뿐이다 — 멈춤 표지 쓰기·지우기, 주인 세션이 끝난 대기 기록 1건 지우기, `<harnessRoot>/_workspace/relay/cache/`의 읽기 캐시 파일 2개 — `ended-inspects.json`(끝난 세션의 `inspect` 결과, 최근 500개)과 `overview.json`(마지막 전체 현황 응답) —, 보관 목록 `<harnessRoot>/_workspace/relay/archive.json` 1개, 자동 병렬 기록 `<harnessRoot>/_workspace/relay/auto-parallel.json` 1개(`{"version":1,"items":[{"epic","task","at"}]}` — 자동으로 띄우려 한 에픽·태스크 목록, 보관 목록과 같은 방식으로 쓰고 읽으며 2,000개·1 MiB·형식 밖이면 그 주기에는 아무것도 띄우지 않고 덮어쓰지 않음 — 스펙 R133, 지우면 그 태스크가 다시 자동 후보가 될 수 있음), `send` 메시지 임시 파일(OS 임시 디렉터리 아래 호출마다 새로 만든 전용 디렉터리, 호출이 끝나면 디렉터리째 지움 — 스펙 R112), 그리고 Windows `run` 넘김 파일(`<harnessRoot>/_workspace/relay/handoff/`, 서버가 지우지 않음 — 스펙 R113). 캐시는 서버를 새로 띄운 직후의 첫 전체 현황을 빠르게 할 뿐이다: 첫 요청에 저장된 응답을 `cached`로 먼저 보여 주고(값은 원래 읽은 시각 그대로, 10분 넘으면 흐리게) 곧바로 다시 읽어 바꾼다. 같은 디렉터리 안의 임시 파일에 쓴 뒤 이름을 바꿔 놓고(보관 목록·넘김 파일도 같은 방식이고, 그 밖에 임시 파일을 만드는 곳은 `send` 메시지의 임시 디렉터리뿐이다), 파일이 망가졌거나 버전·모양이 다르거나 2 MB를 넘으면 조용히 무시하며, 쓰기 실패는 응답을 실패시키지 않는다. `harnessRoot`가 없거나 틀리면 캐시를 쓰지 않고, 제어는 캐시를 보지 않는다. 지워도 다음 읽기가 다시 만든다(스펙 R67~R73). 보관 목록은 캐시와 달리 다시 만들 수 없는 사용자 선택이다 — `{"version":1,"items":[{"repo","number","archivedAt"}]}` 모양을 요청마다 다시 읽고, 같은 방식(임시 파일 `.archive.json.<pid>.<무작위>.tmp`, 0600, 이름 바꾸기)으로 한 번에 하나씩 쓰며, 쓰기 실패는 「보관 실패 — 쓰기 실패」로 알린다. 파일이 심볼릭 링크·디렉터리이거나 1 MiB·500개를 넘거나 모양·버전이 다르거나 같은 항목이 두 번 있으면 「형식 밖」으로 보고 덮어쓰지 않는다 — 고치거나 지우면 다음 읽기부터 돌아온다. 저장소가 관제 목록에 있는지는 보지 않는다(스펙 R86·R87). 플러그인은 GitHub에 아무것도 쓰지 않는다 — 이슈·라벨·체크박스·코멘트·본문 모두 읽기뿐이다(스펙 R157).

## 참조 상세

### 설정 키

설정 스키마는 `shared/settings.ts`(id `relay`, scope `host`), 검증은 `server/config.ts`다. 키는 `harnessRoot`·`paseoCli`·`autoParallel` 셋뿐이고, 저장소 목록과 신뢰 로그인은 설정이 아니라 `REGISTRY.md`에서 읽는다(아래 「관제 저장소」, 스펙 R77). 값은 Paseo 앱의 플러그인 설정 화면에서 넣는다 — `.agents/native/bin/harness setup`는 설정을 쓰지 않고 넣을 값만 출력한다(공식 CLI 쓰기 경로가 없음, 스펙 D48). T8a 실측에서 저장 위치는 `~/.paseo/plugin-settings/nohdol-relay-dashboard/relay.json`이었다.

**설정 화면이 없을 때**는 데몬이 사용하는 `~/.paseo/plugin-settings/<플러그인 id>/<설정 id>.json`에 직접 저장한다. 위 경로의 상위 폴더가 없으면 만들고, 기존 파일이 있으면 `autoParallel` 등 다른 값을 보존한다. `version`은 설정 정의의 버전(현재 `1`)이다. 아래 Windows 예시의 두 경로를 설치 도우미가 출력한 절대 경로로 바꾼다. JSON에서 역슬래시는 두 번 쓴다.

```json
{
  "version": 1,
  "values": {
    "harnessRoot": "C:\\work\\nohdol-harness",
    "paseoCli": "C:\\Users\\user\\AppData\\Roaming\\npm\\paseo.cmd"
  }
}
```

Paseo 데몬 0.22.2의 `PluginSettingsStore`는 키를 최상위에 바로 쓰면 래퍼 검증에서 `invalid`로 처리한다. 화면에서는 설정이 비어 있을 때와 같아 보인다. 읽기 RPC마다 파일을 다시 읽고 내용에서 `revision`을 계산하므로, 올바르게 저장하면 플러그인 재로드나 데몬 재시작 없이 다음 폴링에 반영된다.

| 키 | 형식 | 기본값 | 검증(틀리면 그 영역만 「설정 필요」) |
|---|---|---|---|
| `harnessRoot` | 문자열 | 없음(비면 「harnessRoot 설정 필요」) | 절대 경로이고 그 아래 `AGENTS.md`와 `.agents/native/bin/harness[.exe]`가 파일로 있어야 함 |
| `autoParallel` | 참·거짓(선택) | 켜짐(없으면 켜짐, `false`일 때만 꺼짐) | 형식 검증은 스키마가 하고, 읽는 쪽은 `false`만 끔으로 본다(스펙 R127). 전체 현황의 「자동 병렬」 스위치가 같은 값을 쓴다 |
| `paseoCli` | 문자열 | `paseo` | `paseo`이거나 파일 이름이 `paseo`인 절대 경로(Windows는 `paseo.cmd`·`paseo.exe`도, 대소문자 무시) |

- `harnessRoot`에는 **기본값이 없다** — 비어 있으면 언제나 「harnessRoot 설정 필요」이므로 반드시 넣는다(스펙 R3·D45). Paseo 0.18.1은 서버 코드를 `cjs` 번들로 `eval`해 `import.meta.url`이 없어 플러그인 위치에서 기본값을 구할 수 없었고, T8b에서 그 기본값을 지웠다.
- 플러그인 서버의 `PATH`에는 `paseo`가 없었다(T8a 실측). `paseoCli`에는 `.agents/native/bin/harness setup`가 출력한 절대 경로를 넣는다.
- 2026-11-30 GHE 개정 전의 키 `repositories`·`trustedLogins`가 설정 파일에 남아 있어도 오류가 아니고 읽지도 않는다 — 공식 CLI로 설정을 지울 수 없고 `plugin remove`는 설정까지 지우기 때문이다(스펙 R77·D112). 옮길 값은 아래 「관제 저장소」 절에 적는다.

### 관제 저장소

대시보드가 읽는 저장소 목록과 저장소별 신뢰 로그인은 `<harnessRoot>/REGISTRY.md`의 「관제 저장소」 절에 있다(스펙 R74). `REGISTRY.md`는 설치처마다 다르고 git에 올리지 않는 파일이라, 저장소처럼 설치처마다 다른 값을 두기에 맞다 — 절은 `harness-install` 3j가 쓰고, 서버는 설정을 읽을 때마다 다시 읽기만 한다. 모양:

```markdown
## 관제 저장소 (이어달리기 관제 플러그인이 읽는다)

> 설명 인용문은 읽지 않는다.

| 저장소 | 신뢰 로그인 |
|---|---|
| `nohdol97/nohdol-harness` | |
| `ghe.example.com/team/app` | `my-login` |
```

- **절의 범위**: 코드 울타리(```) 안의 줄은 예시라 읽지 않는다. 줄 전체가 `## 관제 저장소`이거나 `## 관제 저장소 `(공백 뒤 괄호 덧말 등)로 시작하는 줄부터 다음 `#`·`##` 제목 전까지다. 그 안에서 `|`로 시작하는 첫 연속 줄 묶음 하나만 표로 읽는다 — 첫 행은 머리글, 칸이 모두 `-`·`:`인 구분 행은 건너뛴다. 절 밖의 표, 절 안의 인용문·목록·두 번째 표는 읽지 않는다.
- **1칸 저장소**: `owner/name`(github.com) 또는 `host/owner/name`(GitHub Enterprise — `host`는 점이 하나 이상 든 호스트 이름), 앞뒤 백틱 허용. `github.com/owner/name`은 `owner/name`으로 바꿔 쓴다(스펙 R75·D111). 행 순서가 목록 순서다.
- **2칸 신뢰 로그인**: 쉼표로 나눈 GitHub 로그인(각각 앞뒤 백틱 허용 — 영숫자로 시작하고 영숫자·`-`·`_`로 39자까지, GHE 관리형 계정의 `handle_shortcode` 포함). 칸이 비었거나 `-`·`—`이면 저장소 소유자 1명(저장소 읽기 `gh api [--hostname <host>] repos/<owner>/<name>`의 `owner.login`, 1시간 재사용)이다. 로그인 하나라도 형식이 틀리면 그 저장소만 「설정 필요」다. **진행 로그(재개 「다음」)의 신뢰 범위는 이 칸이 아니다** — 저장소 관계 `OWNER`·`MEMBER`·`COLLABORATOR`(위 「동작 방식」 2).
- **비어도 정상**: `REGISTRY.md`가 없거나, 절이 없거나, 표에 데이터 행이 없으면 명시 저장소 0개인 정상 상태다(「설정 필요」 아님). 하위 저장소가 없으면 전체 현황은 카드 없이 비어 있다.
- **틀리면 목록 전체가 「설정 필요」**: 저장소 칸이 형식에 맞지 않거나, 같은 저장소가 두 번(대소문자 무시, `github.com/` 정규화 뒤)이거나, 데이터 행이 60개를 넘거나, 2칸이 없는 행이 있거나, `REGISTRY.md`를 읽지 못하면(파일 아님·권한·심볼릭 링크 고리 같은 상태 확인 오류·1 MiB 초과·UTF-8 아님) 사유에 `REGISTRY.md 「관제 저장소」`가 붙고 하위 저장소도 붙이지 않는다. `harnessRoot`가 틀려도 읽을 `REGISTRY.md`가 없어 목록이 「설정 필요」다.
- **하위 저장소 자동 추가**: 절의 행 뒤에 `<harnessRoot>/project/<이름>/`의 저장소를 디렉터리 이름 순으로 붙인다(스펙 R59·R76). `.git/config`의 `[remote "origin"]` `url`이 `https://<host>/<owner>/<name>(.git)` 또는 `git@<host>:<owner>/<name>(.git)`인 것만 읽고 — `github.com`이면 `owner/name`, 아니면 `host/owner/name` — github.com이 아닌 호스트는 절의 어떤 행에 그 호스트가 있을 때만 GitHub로 보고 받는다(GitLab 등은 조용히 건너뜀, 스펙 D109). 점으로 시작하는 이름·`.git`이 파일인 worktree·읽지 못하는 디렉터리는 건너뛰고, 이미 있는 저장소는 다시 넣지 않으며(절의 행이 자리와 신뢰 로그인을 지키고, 등록 판의 「프로젝트」 이름은 그 디렉터리 이름이 된다), 합쳐 60개를 넘는 뒤쪽 하위 저장소는 버린다. 절은 하위 저장소를 뺄 수 없다(스펙 D110).

### 대기 기록 스키마 (v1)

위치: `_workspace/relay/pending/<agentId>/<recordId>.json`. 쓰는 쪽은 `.agents/native/bin/harness relay-pending`(`validate()`), 읽는 쪽은 `server/sources.ts`(`pendingSchema`)이고 두 곳이 같은 규칙을 검사한다. 호출자는 `kind`·`epic`·`task`·`what`·`why`와 종류별 필드만 넣는다. 도우미가 `version`·`id`·`agentId`·`createdAt`을 채우며, 이 넷이나 표에 없는 필드를 넣으면 거부한다.

| 필드 | 종류 | 형식 |
|---|---|---|
| `version` | 공통(도우미) | `1` |
| `id` | 공통(도우미) | 16진 12자 |
| `agentId` | 공통(도우미) | `PASEO_AGENT_ID` 값(소문자 UUID) |
| `createdAt` | 공통(도우미) | ISO 8601, UTC 오프셋 포함. `update`는 원래 값을 유지 |
| `kind` | 공통 | `confirm` 또는 `question` |
| `epic` | 공통 | `null` 또는 `{"repo":"owner/name" 또는 "host/owner/name","issue":양의 정수}` — `github.com/o/r`은 `o/r`로 바꿔 기록 |
| `task` | 공통 | `null` 또는 태스크 ID(`[A-Z]+[0-9]+[a-z]?` — `T4`·`T8a`) |
| `what` | 공통 | 비지 않은 300자 이하 |
| `why` | 공통 | 1,000자 이하(빈 문자열 허용) |
| `impact` | `confirm` | 비지 않은 200자 이하 문자열 1~20개 |
| `impactCheckedAt` | `confirm` | `YYYY-MM-DDTHH:MM[:SS[.소수]]` 뒤에 `Z` 또는 `±HH:MM`(ASCII 숫자 — `+0000`·공백 구분·압축 형식은 거부). 지금보다 60초 넘게 미래면 도우미가 65로 거부한다. 화면은 측정 시각을 신선도 표시로만 보이고, 오래됐거나 미래여도 승인을 닫지 않는다 |
| `undo` | `confirm` | 비지 않은 500자 이하 |
| `irreversible` | `confirm` | 참·거짓 |
| `confirmWord` | `confirm` | 공백 없는 1~80자 — 대상 이름. 도우미가 검사하지만 대시보드는 쓰지 않는다(입력 절차 없음) |
| `options` | `question` | `{"id","label","suggested"}` 6개 이하. `id`는 `[A-Za-z0-9_-]{1,40}`·중복 없음, `label`은 비지 않은 200자 이하, `suggested`는 참·거짓. `freeText`가 거짓이면 1개 이상 |
| `freeText` | `question` | 참·거짓 — 참이면 2,000자 이하 자유 답변을 받는다 |

- 파일 전체(최종 UTF-8 바이트)는 16 KiB 이하다. secret-gate `PATTERNS`에 걸리는 문자열이나 `<private>` 태그가 있으면 거부한다.
- **지문**은 파일 바이트 sha256의 앞 16자(16진)다. `add`·`update`가 `<id> <지문>`을 출력하고, `check` 인자·화면·전송 문구가 모두 이 16자를 쓴다.
- 쓰기는 같은 디렉터리의 점으로 시작하는 임시 파일 → 이름 바꾸기다. 서버는 점으로 시작하는 파일을 건너뛴다.
- 서버는 기록을 심볼릭 링크를 따라가지 않고 막히지 않게 열며(`O_NOFOLLOW|O_NONBLOCK`), 16 KiB 이하 일반 파일만 읽는다. 심볼릭 링크·FIFO·16 KiB 초과 파일은 「형식 밖 기록」 1건으로 센다.

`.agents/native/bin/harness relay-pending` 명령:

| 명령 | 뜻 |
|---|---|
| `add [FILE]` | FILE(없으면 stdin)의 JSON으로 새 기록 |
| `update RECORD_ID [FILE]` | 같은 id로 내용 교체(지문이 바뀐다) |
| `check RECORD_ID FINGERPRINT` | 호출한 세션 자기 디렉터리에 기록이 있고 지문이 같을 때만 0 |
| `resolve RECORD_ID` | 자기 디렉터리의 그 기록 삭제 |

### 멈춤 표지 형식

위치: `_workspace/relay/pause/<agentId>.json`. 대시보드 서버가 쓰고(`server/control.ts` — 임시 파일 없이 `O_NOFOLLOW`로 제자리 쓰기), 세션이 `.agents/native/bin/harness session-handoff paused`로 읽는다.

```json
{"version": 1, "agentId": "<소문자 UUID>", "reason": "after-task", "requestedAt": "<ISO 8601>"}
```

- `reason`은 `after-task`(현재 태스크 뒤 멈춤) 또는 `stop`(즉시 중지)이다.
- `paused --honor`가 유효한 표지에 `honoredAt`을 더한다(원자적 다시 쓰기, 처음 값 유지). `honoredAt`은 「진행 로그를 남기고 바통을 넘겼다」는 뜻이고, 재개는 이 값이 있어야 열린다. 키가 있기만 하면 기록된 것으로 본다.
- 표지는 체인 종료 사유의 증거로 남긴다. 예약 취소는 `after-task`이고 `honoredAt`이 없을 때만 표지를 지운다.
- 서버는 표지도 대기 기록과 같이 `O_NOFOLLOW|O_NONBLOCK`로 열고 16 KiB 이하 일반 파일만 읽는다. 심볼릭 링크·FIFO·16 KiB 초과 표지는 「확인 안 됨」이다(멈춤 여부를 판정할 수 없음).
- 하네스 루트는 설치된 두 Rust 도우미 모두 실행 파일 자기 위치에서 구하며 cwd·환경 변수로 바꿀 수 없다. 에이전트 id는 UUID 형식을 통과해야만 경로에 들어간다.

### 종료 코드

`.agents/native/bin/harness session-handoff`:

| 명령 | 코드 | 뜻 |
|---|---|---|
| `paused` | 0 | `none`·`pause after-task`·`pause stop`·`pause unreadable` 중 하나 출력. 표지 파일과 디렉터리가 없을 때만 `none`, 권한 오류·JSON 오류·모르는 `version`/`reason`·다른 `agentId`·UUID가 아닌 `PASEO_AGENT_ID`는 모두 `pause unreadable` |
| `paused` | 69 | `PASEO_AGENT_ID`가 없음(Paseo 세션 아님) |
| `paused --honor` | 74 | `honoredAt` 기록 실패 |
| `paused` | 64 | 사용법 오류 |
| `spawn` | 0 | 후속 세션을 띄움 |
| `spawn` | 64 → 69 → 77 → 73 → 71 | 이 순서로 판정하는 거절 — 64 사용법·빈/옵션 모양 프롬프트, 69 Paseo 세션 아님, **77 `paused`가 `none`이 아님(paseo를 한 번도 부르지 않음)**, 73 이미 후속을 띄움, 71 띄우기 전에 Paseo CLI 실패. 모두 후속이 안 떴다는 뜻 |
| `spawn` | 70 | 띄우기를 시도했지만 결과를 읽지 못함(stderr가 라벨로 찾은 후속을 알려 줌) |
| `context --agent ID --json` | 0 / 3 | 토큰 있음 / 없음(`reason`: `no-record`·`unsupported-provider`·`no-transcript`·`no-usage`) |
| `context` | 64 | 이 형태 밖의 인자 |

orchestrate는 `paused`가 0 + `none`이거나 69일 때만 계속하고, 그 밖의 모든 결과에서 체인을 끝낸다.

`.agents/native/bin/harness relay-pending`: 0 완료(`check`는 일치), 1 `check` 불일치·기록 없음, 64 사용법, 65 기록 거부(스키마·16 KiB 초과·secret-gate 패턴·`<private>`), 66 `update`/`resolve` 대상 없음, 69 `PASEO_AGENT_ID`가 없거나 Paseo id가 아님(아무 파일도 안 만듦), 70 secret-gate 패턴을 못 읽음, 74 쓰기 실패. 0이 아니면 새 파일이 남지 않는다.

`.agents/native/bin/harness setup`: 0 등록 확인 성공, 1 등록 확인 실패·단계 명령 실패·`plugin ls` 형식을 모름, 3 미확인(지원 안 되는 OS, 홈 디렉터리 없음, 또는 Paseo가 없고 공식 설치 방법 미확인), 64 사용법 오류.

### 서버 실행 경계

서버가 실행하는 프로세스는 고정 argv뿐이다 — `gh api [--hostname <host>] <경로>` REST GET 다섯 가지(`repos/<o>/<r>/issues?labels=epic&state=all&per_page=100&sort=updated&direction=desc`·`repos/<o>/<r>/issues/<n>`·`repos/<o>/<r>/issues/<n>/comments?per_page=100[&page=<k>]`·`repos/<o>/<r>/pulls?state=all&per_page=100&sort=created&direction=desc`·`repos/<o>/<r>` — 에픽 목록·PR 목록만 경로 뒤에 `--jq <고정 투영>`(실행기 상수 `ISSUES_JQ`·`PULLS_JQ`, 입력이 닿지 않음 — 스펙 D193)이 붙는다. 모두 읽기 전용이고 `--paginate`·`-X`·`-f`/`-F`가 없어 GitHub 쓰기 없음, 스펙 R161), `paseo ls|inspect|provider ls|run|send|stop|agent detach`, `paseo provider models <제공자> --json`(모델 드롭다운 — 스펙 R124), `paseo workspace ls --json`·`paseo workspace rename <wks_ id> <제목>`(새 워크스페이스 이름 — 스펙 R96), `paseo run … --workspace <wks_ id>`(에픽의 기존 워크스페이스에 열기 — 스펙 R125), `<harnessRoot>/.agents/native/bin/harness session-handoff context --agent <id> --json`. 저장소는 `owner/name`(github.com — `--hostname` 없음) 또는 GitHub Enterprise의 `host/owner/name`(`--hostname <host>`, 경로에는 `owner/name`)이고, 경로는 저장소·번호·쪽 검사(`.`·`..` 조각 거절 포함)를 지난 뒤에만 만든다 — 호스트를 고르려고 `GH_HOST` 환경 변수를 더하거나 명령을 감싸지 않고, 서버가 물려받은 `GH_HOST`는 gh 자식 환경에서 지운다. `GH_HOST`가 남으면 `owner/name`이 github.com이 아니라 그 호스트로 가기 때문이다(`paseo`·`harness` 자식 환경은 그대로, 스펙 R75. 같은 REST 경로의 필드·1점은 사내 GHE에서 실측했고, 플러그인 argv 그대로의 실행은 미확인 — U64). `shell: false`, 시간 제한 15초(`run`은 30초), 출력 상한 2 MiB이고, 자식 환경에서 `PASEO_AGENT_ID`를 지워 사람 발신으로 보낸다. `send` 메시지는 위치 인자가 아니라 OS 임시 디렉터리 아래 호출마다 새로 만든 디렉터리의 파일로 `--prompt-file`에 넘기고, 호출이 끝나면 디렉터리째 지운다(스펙 R112). Windows(`win32`)에서는 명령 이름을 자식 환경의 `PATH`·`PATHEXT`로 찾은 전체 경로로 띄우고(`context`는 하네스 루트의 .agents/native/bin/harness.exe로 고정), 시간 제한은 30초(`run`은 60초)이며 넘으면 `taskkill /T /F`로 자식 트리째 끝낸다. `.cmd` 대상에 줄바꿈 든 인자나 6,000자 넘는 명령줄은 실행하지 않고 거절하고, 그런 `run` 프롬프트는 `_workspace/relay/handoff/` 파일로 넘기고 한 줄 안내만 인자로 준다(스펙 R110~R118).

### 설치 절차

```bash
.agents/native/bin/harness setup [--paseo <경로>] [--harness-root <경로>]
```

Windows에서는 `harness.exe`로 실행하고, `paseo`가 `PATH`에 없으면 명령 스크립트 `paseo.cmd`의 전체 경로를 넘긴다(명령 프롬프트 기준, 스펙 R121):

```bat
.agents/native/bin/harness.exe setup --paseo "%USERPROFILE%\.local\bin\paseo.cmd"
```

새로 클론한 곳이면 먼저 이 디렉터리에서 `npm ci`를 실행한다(`.agents/native/bin/harness setup`는 `npm`을 부르지 않는다 — 아래 「알려진 한계」). `harness-install` 3j 단계가 묻지 않고 이 명령을 실행한다(사용자 결정 2026-11-29, `사내` 프로필도 같음). `--paseo` 기본값은 `paseo`, `--harness-root` 기본값은 이 파일의 세 단계 위다. 순서:

1. OS가 macOS·Linux·Windows가 아니면 아무것도 실행하지 않고 `미확인 — 지원 안 되는 OS`, 3으로 끝난다.
2. `paseo --version`이 실패하면 공식 무인 설치 명령이 확인되지 않았으므로(`INSTALL_COMMAND = None`) 설치하지 않고 `미확인 — 설치 방법 미확인`, 3으로 끝난다.
3. `<PASEO_HOME 또는 ~/.paseo>/config.json`(Windows는 `HOME` 대신 `%USERPROFILE%\.paseo`, 홈을 정하지 못하면 `미확인 — 홈 디렉터리 없음`, 3)의 `pluginsEnabled`가 참이 아니면 그 키만 `true`로 바꿔 쓰고(파일 권한 유지) `paseo reload --json`을 실행한다.
4. `paseo plugin ls --json`에 이 플러그인이 없으면 `paseo plugin install <이 디렉터리>`. 설치 출처(`installation.identity`)가 이 디렉터리면 건너뛰고, 다른 출처면 아무것도 바꾸지 않는다.
5. 화면 설정에 넣을 `harnessRoot`·`paseoCli` 값과, 「관제 저장소」 절에 넣을 후보를 출력한다 — 하네스 루트와 `<harnessRoot>/project/*/`(점 이름 제외, `.git`이 디렉터리)의 `origin`을 위 「관제 저장소」의 규칙으로 읽어(호스트는 거르지 않는다 — GitHub 호스트인지는 설치 인터뷰가 정한다) 하네스 루트부터, 이어서 디렉터리 이름 순으로 `관제 저장소 후보 — <저장소> (<출처>)`를 1줄씩(같은 저장소는 처음 1번만), 후보가 없으면 `관제 저장소 후보 없음`. `REGISTRY.md`는 쓰지 않는다 — 절은 `harness-install` 3j가 쓴다(스펙 R79·D113).
6. `paseo plugin ls --json`을 다시 읽어 이 플러그인이 `enabled: true`, `status: "running"`, `error` 없음, 출처가 이 디렉터리일 때만 `등록 확인 — nohdol-relay-dashboard 켜짐, 오류 없음`과 0. 아니면 `등록 확인 실패 — <사유>`와 1이다. 이 확인이 Paseo 버전 호환성의 실제 관문이다(매니페스트에 상한이 없다).

등록 확인 후 출력된 두 경로를 앱의 플러그인 설정에 입력한다. 입력 화면이 보이지 않으면 [설정 키](#설정-키)의 예시대로 `relay.json`을 직접 만든다.

**하지 않는 일**: `plugin remove`·재설치·`plugin update`는 실행하지 않는다 — `remove`가 플러그인 설정(`plugin-settings/<id>`)까지 지우기 때문이다. 다른 출처에 설치돼 있으면 사용자가 직접 정리해야 한다. 플러그인 설정을 쓰지 않고, `config.json`의 다른 키와 다른 플러그인은 건드리지 않으며, 셸을 거치지 않는다(`subprocess.run(..., shell=False)`, 시간 제한 120초).

### 시험

```bash
cd .agents/integrations/relay-dashboard
npm ci                 # 처음 한 번 — package-lock.json 기준 개발 의존성(플러그인 실행에도 필요, 아래 「알려진 한계」)
npm test               # tsx --test tests/*.test.ts
npm run typecheck      # tsc --noEmit
```

```bash
cargo test --locked --manifest-path .agents/native/Cargo.toml --test setup --test handoff
cargo test --locked --manifest-path .agents/native/Cargo.toml --test relay_pending --test pending_gate # 대기 기록 도우미
```

설치 문서 계약은 Rust setup 시험에서 확인하고 루트 무결성 검사는 별도로 실행한다.

### 알려진 한계·미검증

- **새 클론은 `npm ci`가 먼저(미검증)**: 플러그인 서버는 실행 중에 `zod`(`server/control.ts`)와 `@getpaseo/plugin/server`(`server/executor.ts`)를 불러오는데, 둘 다 `package.json`의 개발 의존성이고 `node_modules/`는 git에 올리지 않는다(`.gitignore`). `.agents/native/bin/harness setup`와 harness-install 3j는 `npm`을 실행하지 않으므로, 새로 클론한 곳에서는 `.agents/native/bin/harness setup` 전에 이 디렉터리에서 `npm ci`를 한 번 실행한다. Paseo가 디렉터리 플러그인을 `node_modules` 없이 번들할 수 있는지는 실제 새 클론에서 확인하지 않았다 — T8a는 이미 `node_modules`가 있는 기기에서 돌았다. 의존성이 없어 적재가 실패하면 그 오류가 `plugin ls`의 `error`·`status`에 나타나 6단계가 `등록 확인 실패 — <사유>`와 1로 끝날 것으로 보지만, 이것도 실측하지 않았다.
- **첫 설치 경로 미검증(U13)**: Paseo가 없거나 `pluginsEnabled`가 꺼진 상태에서의 설치는 가짜 CLI 시험으로만 확인했다. 이 기기는 이미 설치된 상태였다.
- **Paseo 자체 설치 안 함(U10)**: 묻지 않고 돌릴 공식 설치 명령을 확인하지 못해 `.agents/native/bin/harness setup`는 Paseo가 없으면 「미확인」으로 끝난다.
- **앱 화면 그리기 미관측**: T8a는 데몬 클라이언트로 플러그인 RPC를 직접 불러 검증했다. 앱 웹 번들은 데몬 Origin 검사로 403이었고, 화면·사이드바·명령 센터 표시는 보지 못했다(클라이언트 번들이 컴파일돼 `status: running`인 것까지만 확인). #45 T7은 공식 웹 앱(`https://app.paseo.sh`)의 「직접 연결」로 로컬 데몬에 붙어(브라우저의 로컬 네트워크 접근 허용 필요) 플러그인 화면이 실제 데이터로 그려지는 것을 봤다. 다만 데몬이 #45 이전에 떠 있어 옛 화면이었다 — 새 화면을 보려면 데몬 재시작 또는 플러그인 재적재 뒤 같은 경로로 본다(스펙 U20).
- **실물 휴대 기기 시험 안 함.**
- **미관측 런타임 사실**: 서브에이전트를 기다리는 동안의 Paseo 상태(U11 후반), 플러그인 서버의 `PASEO_AGENT_ID` 상속(U3). Codex·Pi 세션의 외부 컨텍스트는 「확인 안 됨」으로 표시한다(U4·U5).
- **승인 문구 위조**: 기록 id·지문 대조는 오래된 승인과 다른 건 승인을 막을 뿐, 같은 호스트에서 `paseo send`를 할 수 있는 로컬 프로세스의 위조는 막지 않는다(채팅 입력과 같은 신뢰 수준).
- **Windows 실기 미확인**: Windows 실행 경로는 플랫폼을 바꾼 시험으로만 확인했다. 실제 Windows 확인은 사내 설치처에서 한다(스펙 C215, U50~U55).

## 참고

- [스펙 2026-11-29-relay-dashboard](../../../docs/specs/2026-11-29-relay-dashboard.md) — 요구사항·완료 기준·결정 사항(D*)·미해결 질문(U*)
- [ADR 068](../../../docs/adr/068-relay-dashboard.md) — 이 통합과 `_workspace/relay/` 예외의 결정
- [에픽 #43](https://github.com/nohdol97/nohdol-harness/issues/43) — 태스크 진행
- [harness-install 3j](../../skills/harness-install/SKILL.md) — 설치 단계
- [ADR 066](../../../docs/adr/066-retire-paperclip-integration.md) — 폐기된 Paperclip 패널(보안 자세만 재사용)
