# ADR 072 — 진화 트리거 4신호 체계 폐기, §8은 교훈 기록만 남김

- **날짜**: 2026-12-11
- **상태**: 활성
- **관련**: [ADR 013](013-evolution-signal-expansion.md)(4신호 체계 — 이 ADR이 남은 부분까지 대체한다), [ADR 007](007-lazy-project-skills.md)(지연 생성 — 유지), [ADR 018](018-claude-mem-adoption.md)(교훈 기록 — 유지), AGENTS.md 8절·11절·16절, `metaskill`, `wrapup`

## 배경

AGENTS.md 8절은 하네스 자산의 생성·개선·폐기를 네 신호에 걸어 두었다. 네 신호는 ① 같은 요청 3회 이상 ② 같은 실패나 정정 2회 이상 ③ 우회 관측 ④ 3주 이상 미호출이나 토큰 과소비다. 신호가 보이면 `metaskill`로 판단해 잠정 결정으로 적용하라는 규칙이었다.

실제로 신호가 개선을 일으키는 경우는 거의 없었다. 개선은 사용자 요청이나 작업 중 관찰된 결함에서 시작됐고, 신호 번호는 나중에 근거로 붙이는 이름표에 가까웠다. 운영 로그 `_workspace/harness-ops-log.md`의 `[개선]` 205줄 가운데 「신호」를 언급한 줄은 34줄이다(2026-12-11 `grep -c` 측정, 상태 의존). 같은 날의 하네스 다이어트(커밋 `7c18497`·`a673649`·`4c929c3`)도 사용자 요청(「하네스 다이어트가 필요해」)으로 시작했고, 신호 ④는 그 뒤에 근거로 인용됐다. 요청 사실은 그 세션 대화 기록 기준이며 저장소에는 따로 남아 있지 않다. 위 34줄도 「신호」라는 단어를 언급한 줄일 뿐, 신호가 실제로 개선을 일으킨 줄의 수는 아니다.

그런데도 신호 체계는 매 세션 읽히는 AGENTS.md에 표로 실려 있었다. `metaskill`·`wrapup`을 비롯한 여러 스킬도 이 체계를 근거로 인용했다.

## 결정

1. AGENTS.md 8절의 신호 표, 「신호를 보면 판단해 적용하라」 문단, 「①–③은 수요, ④는 비대화, 신호 집합 고정」 줄을 삭제한다. 같은 줄에 있던 「선언만 되고 구현 안 된 규칙은 신호가 아니라 무결성 결함」 문장도 함께 지운다. 신호와 구분하려고 둔 문장이라 신호가 없어지면 할 일이 없다. 하네스 자산은 사용자 요청과 관찰된 결함을 계기로 `metaskill`을 거쳐 바뀐다.
2. 8절의 번호는 유지하고 제목을 「Lessons (recurrence prevention)」으로 바꾼다. 첫 발생 시 교훈 기록, Claude·Codex 공유 메모리 경로와 slug 규칙, 하네스 규칙·훅으로의 승격, 검색형 교훈 DB 금지는 그대로 둔다. `memory-index.py`와 `wrapup`이 이 절을 근거로 동작하기 때문이다.
3. 아래 두 확인 규칙은 신호와 무관한 안전 규칙이라 8절 첫 문장으로 옮겨 보존한다.
   - `.agents/projects/**` 삭제와 설치된 외부 도구 제거는 사용자 확인을 받는다.
   - `사내` 설치처는 적용하지 않고 대기열에 넣는다.
4. 스킬·에이전트는 관찰된 필요가 있을 때만 만든다는 지연 생성 원칙(12절, ADR 007)과 `metaskill` 공통 규칙 15 ②의 실측 실패 하한은 유지한다. 신호 임계가 사라져도 선제 생성 금지는 남는다.
5. 신호를 인용하던 스킬 문구는 신호 번호 없이 같은 뜻으로 고쳐 쓴다. 대상은 `metaskill`의 「Evolution triggers」 절·점검표 항목·with/without 행·규칙 15 단서, `wrapup` 회고 단계, `branch-workflow`, `doc-writer`, `harness-install`, `tool-audit`, 루트 `README.md`다. `wrapup`의 세션 회고(반복 실패·정정·교훈 포착)는 그대로 남기되, 회고 대상에서 「같은 요청 유형 반복」은 뺀다. 새 8절의 발화점(사용자 요청·관찰된 결함)에 들지 않기 때문이다. 반복되는 작업을 스킬로 만드는 경로는 12절 지연 생성과 `metaskill`의 「반복 작업이 관찰되면」 시나리오로 그대로 남는다. `orchestrate`의 「3회 이상 반복되는 역할은 승격」(ADR 011)은 팀 구성 규칙이라 신호 체계와 별개로 유지한다.

## 결과

- 상시 로드 AGENTS.md에서 신호 표가 빠졌다(29,197→28,538바이트).
- 하네스 개선의 발화점이 실제 관행과 맞게 「사용자 요청 또는 관찰된 결함」으로 적혔다.
- 미사용 자산을 자동으로 찾아내는 장치는 없어졌다. 미사용 자산 점검은 사용자가 요청할 때 `tool-audit`이나 `metaskill`로 한다. 이 손실은 받아들인다. ADR 056이 정기 점검을 폐기한 뒤로 신호 ④가 스스로 발화한 경로가 없었기 때문이다.
- 역사 기록(ADR·proposal·spec·changelog)과 `gate-reminder.py` 주석의 「신호 ②」 출처 표기는 당시 기록이라 고치지 않는다.

## 영향

`AGENTS.md`, `AGENTS.ko.md`, `README.md`, `.agents/skills/metaskill/SKILL.md`, `.agents/skills/wrapup/SKILL.md`, `.agents/skills/branch-workflow/SKILL.md`, `.agents/skills/doc-writer/SKILL.md`, `.agents/skills/harness-install/SKILL.md`, `.agents/skills/tool-audit/SKILL.md`, `docs/adr/013-evolution-signal-expansion.md`(배너), `docs/README.md`(MOC)
