# ADR 074 — 지식 vault 읽기 계약과 `vault-write` 폐지

- **날짜**: 2026-12-15
- **상태**: 활성
- **관련**: [ADR 033](033-knowledge-source-routing.md)(지식 소스 라우팅 — 이 ADR이 남은 부분까지 대체), [ADR 034](034-vault-write-delegation.md)(vault 쓰기 경로 — 대체), [ADR 061](061-knowledge-notes-explicit-request.md)(명시적 요청 시에만 읽기 — 대체), AGENTS.md 7절, `harness-install`, `metaskill`, `tool-eval`, `diagram`

## 배경

이 하네스는 Obsidian 기반 study vault를 두 방향으로 다뤘다.

- **읽기**: AGENTS.md 7절 8항이 「지식 소스」 계약을 정했다. ADR 033이 설계 단계에서 노트를 자동 조회하도록 만들었고, ADR 061이 이를 사용자가 명시적으로 요청할 때만 읽도록 줄였다. 계약은 근거 등급, 외부 반출 `<private>`, 외부 자료 표시, 읽기 범위, 읽기 실패 처리를 담았다. `harness-install`은 설치 때 vault 링크를 감지하고 연결 여부를 물어 REGISTRY.md에 「지식 소스」 절을 만들었다.
- **쓰기**: ADR 034가 `vault-write` 스킬을 만들었다. 노트 형식 정본은 `nohdol-study` 하네스에 두고 실행 시 읽었다.

2026-12-15 사용자가 vault를 바라보는 것과 vault에 문서를 쓰는 것을 하네스에서 모두 제거하라고 지시했다.

## 결정

1. AGENTS.md 7절 8항(지식 소스)과 그 한국어 뷰를 삭제한다. CLAUDE.md 라우팅의 `vault-write` 줄도 지운다.
2. `.agents/skills/vault-write/`를 삭제하고 스킬 카탈로그(`.agents/skills/README.ko.md`)에서 뺀다.
3. `harness-install`에서 지식 소스 감지(4단계), 연결 질문(5단계), REGISTRY.md 「지식 소스」 절 생성과 다섯 항목 사용 계약·가용성 메모(6단계), 완료 기준 항목을 지운다. 이 설치처 REGISTRY.md의 「지식 소스」 절도 지운다.
4. `metaskill`·`tool-eval`의 「명시적 요청 시에만 지식 소스를 읽는다」 문장과 7절 8항 인용을 지운다. `tool-eval`의 「더 나은 후보가 없다고 말하기 전에 1차 출처로 확인한다」는 vault와 무관한 규칙이라 남긴다.
5. `diagram`의 「study-vault 노트는 대상이 아니다」 경계(description·본문)를 지운다. 이 하네스가 vault를 다루지 않으므로 가를 대상이 없다. Obsidian 렌더러에서 측정했다는 출처 기록과 `check.py`의 위키링크 검사는 vault 접근이 아니라 렌더링 사실이라 유지한다.

## 결과

- 세션이 vault를 읽거나 쓰는 하네스 경로가 없어진다. 사용자가 대화에서 특정 파일 경로를 직접 주고 읽으라고 하면 일반 파일 읽기로 다루며, 별도 계약은 없다.
- 상시 로드 AGENTS.md에서 7절 8항이 빠진다.
- `nohdol-study` 하네스와 vault 자체, 전역 설치 도구는 건드리지 않는다. 이 결정은 이 하네스의 규칙과 스킬만 바꾼다.
- 역사 기록(ADR 033·034·061, proposal, spec, changelog, REGISTRY.md 변경 이력)은 당시 기록이라 고치지 않고 대체 표시만 단다.
- 되돌리려면 이 커밋을 revert하고 REGISTRY.md는 `_workspace/REGISTRY.md.bak-20261215`(이 설치처 한정, 추적 안 됨)에서 「지식 소스」 절을 복원한다.
