# nohdol-harness

> 여러 독립 프로젝트의 작업 순서와 안전 규칙을 한곳에서 관리한다.

## 이게 뭔가

이 저장소는 제품 코드 저장소가 아니라 **작업 하네스**다. 실제 제품 코드는 `project/<이름>/` 아래의 각 git 저장소에 있다.

이 하네스는 어떤 프로젝트 규칙을 읽을지, 어떤 순서로 작업할지, 무엇을 사용자에게 확인할지를 정한다.

Claude Code와 Codex를 이 디렉터리에서 열면 같은 `AGENTS.md` 규칙과 같은 에이전트·스킬 정의를 사용한다.

Pi Coding Agent도 루트에서 실행할 수 있으며 자체 세션 규칙은 [ADR 053](docs/adr/053-pi-profile-exception.md)을 따른다. 사내 Claude/Codex도 개인과 같은 방식으로 서브에이전트를 발행한다([ADR 062](docs/adr/062-corporate-dispatch-unblocked.md)).

## 시작하기

1. 이 저장소의 루트에서 Claude Code·Codex·Pi 중 하나를 연다.
2. 새 컴퓨터라면 **“하네스 설치”**라고 요청한다.
3. 설치가 끝나면 원하는 작업을 평소 말하듯 요청한다.

설치 과정은 이 컴퓨터 전용 `REGISTRY.md`를 만들고, git 훅과 CLI 연결 상태를 확인한다. `REGISTRY.md`는 설치처 데이터이므로 git에 올리지 않는다.

```text
하네스 설치
```

설치가 끝나면 `REGISTRY.md`에 프로젝트 목록과 설치처 프로필이 생긴다.

## 사용법

### 프로젝트 작업

```text
agent-eval-gate의 실패 원인을 조사해줘
```

하네스는 `REGISTRY.md`에서 프로젝트를 찾고 `.agents/projects/<이름>/AGENTS.md`를 읽는다. 구현이 필요하면 작업 규모를 먼저 판단하고, 스펙·테스트·검토 순서를 적용한다.

### 전체 상태 확인

```text
전체 프로젝트 상태 요약해줘
```

`project-status`가 등록된 프로젝트의 git 상태, 최근 활동, 하네스 존재 여부를 모아 한국어 보고서를 만든다.

### 하네스 자체 점검

[설치·갱신 절차](.agents/native/README.md)를 마친 뒤 루트에서 실행한다.

```bash
.agents/native/bin/harness integrity-check
```

필요할 때 구조 무결성을 검사한다. 하네스 개선은 사용자 요청이나 관찰된 결함에서 시작해 `metaskill`이 잠정 결정으로 적용하고 완료 시 보고한다(미추적 하위 하네스 삭제와 설치된 외부 도구 제거만 사용자 확인).

## 동작 방식

1. **프로젝트 선택** — `REGISTRY.md`에서 작업 대상을 찾는다.
2. **규칙 로드** — 루트 `AGENTS.md`와 대상 프로젝트의 하위 하네스를 읽는다.
3. **작업 방식 선택** — 직접 수행, 한 에이전트, 구현-검증 쌍, 팀 중에서 범위와 위험에 맞는 방식을 고른다.
4. **스펙과 테스트** — 기능 또는 동작을 바꾸면 스펙을 먼저 확정하고 실패 테스트부터 작성한다.
5. **검토와 전달** — 스펙 완료 기준으로 검토하고, 사용자가 변경을 읽을 순서와 검증 결과를 보고한다. 채팅과 문서는 한국어로 쓴다.

주요 경로는 다음과 같다.

| 경로 | 역할 |
|---|---|
| `AGENTS.md` | 모든 CLI가 읽는 공통 규칙의 단일 원본 |
| `AGENTS.ko.md` | 사용자를 위한 한국어 요약 |
| `REGISTRY.md` | 이 컴퓨터의 프로젝트 목록과 설치처 데이터 |
| `.agents/agents/` | 설계·수집·구현·검증 등 표준 역할 7종 |
| `.agents/skills/` | 구현, 리뷰, 배포, 문서 작성 등 반복 절차 |
| `.agents/hooks/` | Claude Code·Codex 세션 훅과 무결성 검사 |
| `.agents/githooks/` | 테스트 없는 코드와 시크릿 커밋, 사내 설치처의 루트 push를 막는 git 훅 |
| `.agents/projects/` | 하위 프로젝트 하네스의 설치처별 원본 |
| `.agents/integrations/relay-dashboard/` | 이어달리기 관제 대시보드 — 에픽 진행과 세션 체인을 Paseo 앱 화면에서 보고 제어하는 플러그인([설명](.agents/integrations/relay-dashboard/README.md)) |
| `.codex/`, `.claude/`, `.pi/` | 세 CLI(Claude Code·Codex·Pi)가 같은 하네스 자산을 읽게 하는 연결 계층 |
| `docs/` | ADR, 스펙, 제안서, 변경 이력 |
| `_workspace/` | 팀 보고서와 세션 운영 산출물. git 미추적 |
| `project/` | 실제 제품 저장소들. 루트 저장소에서는 미추적 |

## FAQ · 트러블슈팅

### “REGISTRY.md가 없다”는 안내가 나온다

설치가 끝나지 않은 상태다. 루트에서 **“하네스 설치”**라고 요청한다.

### 프로젝트 하네스가 없어서 수정이 중단됐다

하위 하네스는 git에 들어 있지 않다. 다른 기계의 `.agents/projects/<이름>/AGENTS.md`를 같은 경로로 옮기거나 `metaskill`의 프로젝트 반입 절차를 사용한다.

읽기와 진단은 가능하지만 제품 파일 수정은 하네스가 복구될 때까지 보류한다.

### git 훅이 동작하는지 확인하고 싶다

다음 명령이 이 저장소의 `.agents/githooks`를 가리켜야 한다.

```bash
git config --show-origin --get core.hooksPath
```

구조 전체는 다음 명령으로 확인한다.

```bash
.agents/native/bin/harness integrity-check
```

## 기여

- 로컬 세션의 루트 하네스 변경은 `main`에 직접 커밋한다.
- 원격 세션처럼 `main`에 직접 커밋할 수 없는 환경에서는 지정된 브랜치에 커밋·푸시하고 PR을 만든다. 머지는 사용자가 한다.
- 모든 하네스 변경은 같은 커밋에서 `docs/harness-changelog.md`를 갱신하고 관련 테스트와 무결성 검사를 다시 실행한다.
- 하위 제품 프로젝트는 각 저장소의 브랜치·PR 절차를 따른다.

## 라이선스

해당 없음 — 이 저장소에는 별도 라이선스 파일이 선언되어 있지 않다.

## 참고

- [한국어 규칙 요약](AGENTS.ko.md)
- [문서 지도](docs/README.md)
- [변경 이력](docs/harness-changelog.md)
- [에이전트 카탈로그](.agents/agents/README.ko.md)
- [스킬 카탈로그](.agents/skills/README.ko.md)
