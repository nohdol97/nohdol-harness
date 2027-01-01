# docs/ — 결정·스펙·제안 지도 (MOC)

이 파일은 `docs/` 하위 문서의 **탐색 인덱스**다(obsidian Map-of-Content 착안). ADR·스펙이 늘면서 "어느 결정이 어느 결정을 대체했는지", "어느 스펙이 어느 코드·ADR에 걸리는지"를 파일을 다 열지 않고 한눈에 보기 위한 것이다. 규칙의 단일 원본은 여전히 [AGENTS.md](../AGENTS.md)이고, 이 인덱스는 **길잡이일 뿐 내용을 복제하지 않는다**(링크만).

> **동기화 의무**: ADR·스펙·제안을 새로 만들거나 상태가 바뀌면(대체·구현·기각) 이 인덱스의 해당 행을 **같은 커밋에서 갱신**한다(metaskill 절차·AGENTS.md 6절). 인덱스가 현실과 어긋나면 REGISTRY.md와 같은 이유로 아무도 안 믿게 된다.

## 실행 정책

- [목표·범위 기반 자율 진행](specs/2026-10-15-autonomous-execution.md) — 가역적 선택은 직접 결정하고 중요한 경계에서만 질문

## Paperclip 연결 (폐기 2026-11-24 — ADR 066, 연동 코드·규칙 삭제)

- [ADR 066](adr/066-retire-paperclip-integration.md) — 활성: Paperclip 연동 폐기
- [ADR 057](adr/057-paperclip-harness-sync.md) — 폐기(ADR 066). 당시 기록: 원본 기반 역할·스킬 동기화
- [도입 스펙](specs/2026-10-14-paperclip-harness-sync.md) — 폐기(ADR 066). 당시 기록: 구현·로컬 설치 검증 완료
- [ADR 058](adr/058-paperclip-registry-privacy.md) — 폐기(ADR 066). 당시 기록: 로컬 레지스트리 연결·운영사 수집 비활성화
- [레지스트리·수집 설정 스펙](specs/2026-10-15-paperclip-registry-privacy.md) — 폐기(ADR 066). 당시 기록: 구현·로컬 검증 완료; 모델 통신 범위 확인 전 에이전트 일시 정지
- [ADR 059](adr/059-paperclip-native-coordination.md) — 폐기(ADR 066). 당시 기록: Paperclip 협업과 CLI orchestration 분리
- [Paperclip 자율 판단](specs/2026-10-15-paperclip-autonomous-decisions.md) — 폐기(ADR 066). 당시 기록: 세부 개발 결정·스펙 확정 위임, 필요한 인간 결정과 독립 검토 보존
- [협업 규칙 스펙](specs/2026-10-15-paperclip-native-coordination.md) — 폐기(ADR 066). 당시 기록: 구현·로컬 반영·독립 검증 완료
- [ADR 060](adr/060-paseo-paperclip-panel.md) — 폐기(ADR 066). 당시 기록: Paseo의 직접 API 기반 Paperclip 패널
- [Paseo 패널 스펙](specs/2026-10-15-paseo-paperclip-panel.md) — 폐기(ADR 066). 당시 기록: 로컬 설치·RPC·390px 웹 화면·독립 검토 완료; 실물 폰 미검증
- [Paseo 작업·응답 확장 스펙](specs/2026-10-15-paseo-paperclip-actions.md) — 폐기(ADR 066). 당시 기록: 작업 제출·응답함·질문/승인·차단별 후속 조치

## ADR (구조적 결정 기록) — `docs/adr/`

상태: **활성** = 유효, **부분 대체(→NNN)** = 일부 결정이 후속 ADR로 대체됨(각 ADR 상단 배너에 어느 부분인지 명시). ADR은 불변 기록이라 대체돼도 삭제하지 않는다 — 결정의 역사를 남긴다.

| ADR | 날짜 | 상태 | 제목 |
|---|---|---|---|
| [001](adr/001-initial-harness.md) | 2026-07-12 | 부분 대체(→005·021·027) | 루트 하네스 초기 구성 |
| [002](adr/002-project-dir-separation.md) | 2026-07-12 | 부분 대체(→024) | 하위 프로젝트 저장소 분리 (`project/` 미추적, `dev/`는 024로 제거) |
| [003](adr/003-perfectionism-clause-removal.md) | 2026-07-12 | 활성 | "완벽주의 금지" 절 삭제 및 1차 독립 검증 반영 |
| [004](adr/004-registry-separation-standard-roster.md) | 2026-07-12 | 부분 대체(→005) | 레지스트리 분리(REGISTRY.md)와 표준 팀원 로스터 완성 |
| [005](adr/005-registry-untracked-portable-harness.md) | 2026-07-12 | 활성 | 하네스 이식성: REGISTRY.md 미추적, 경로 규약 이관, 티어 탈모델명 |
| [006](adr/006-subproject-harness-central-management.md) | 2026-07-13 | 활성 | 하위 프로젝트 하네스 중앙 관리 (원본 루트 일원화·미추적) |
| [007](adr/007-lazy-project-skills.md) | 2026-07-13 | 활성 | 하위 스킬·에이전트 지연 생성 + 프로젝트 로컬 배치 |
| [008](adr/008-tdd-gate-hook.md) | 2026-07-13 | 부분 대체(→014·015·024) | TDD 게이트 훅 (13절 실행 계층 강제) |
| [009](adr/009-work-tracker-session-persistence.md) | 2026-07-13 | 활성 | 세션 영속 작업 추적 (work-tracker, ccpm 패턴) |
| [010](adr/010-orchestrate-universal-gate.md) | 2026-07-13 | 활성 | orchestrate 범용 게이트화 (팀 판정 + 검증 필수 + 하이브리드) |
| [011](adr/011-roster-expansion-7-agents.md) | 2026-07-13 | 활성 | 표준 로스터 확장 (4종 → 7종) |
| [012](adr/012-installation-profile-push-policy.md) | 2026-07-14 | 활성 | 설치처 프로필(개인/사내)과 하네스 업데이트 대기 큐 |
| [013](adr/013-evolution-signal-expansion.md) | 2026-07-14 | 대체(→056 정기 점검, →072 신호 체계 전체) | 진화 트리거 4신호 체계 (수축·효율 신호 신설) |
| [014](adr/014-tdd-gate-git-hook-layer.md) | 2026-07-14 | 부분 대체(→015) | TDD 게이트의 git 훅 계층 추가 (도구 무관 강제) |
| [015](adr/015-tdd-gate-single-git-layer.md) | 2026-07-14 | 활성 | TDD 게이트 git 계층 단일화 (008·014 일부 대체) |
| [016](adr/016-internal-communication-language.md) | 2026-07-15 | 활성 | 내부 통신 언어 정책 (모델만 읽으면 영어, 사용자면 한국어) |
| [017](adr/017-code-minimalism-product-code.md) | 2026-07-16 | 활성 | 코드 최소주의 — 제품 코드 (ponytail 이식) |
| [018](adr/018-claude-mem-adoption.md) | 2026-07-16 | 활성 | claude-mem 최소 채택 (세션 경계 리마인더·점진적 공개·private 마커) |
| [019](adr/019-codex-sessionstart-hook-parity.md) | 2026-07-16 | 부분 대체(→029·031·056) | Codex SessionStart 훅 병행 (파리티·공용 스크립트는 유효, 등록 위치·키·활성화 주장은 대체, `harness-review-reminder` 등록은 056으로 폐기) |
| [020](adr/020-infra-domain-review-specialization.md) | 2026-07-16 | 활성 | 인프라 도메인 리뷰 특화 (team-review 인프라 관점을 infra-specialist가 리뷰 모드로) |
| [021](adr/021-claude-md-agents-import.md) | 2026-07-16 | 활성 | CLAUDE.md `@AGENTS.md` 임포트 (단일 원본 항상-온) + 변경 이력 분리 |
| [022](adr/022-superpowers-adoption.md) | 2026-07-17 | 활성 | superpowers 규율 착안 3건 이식 (압박 테스트·신선한 증거·리뷰 수신 규율) |
| [023](adr/023-secret-gate-hook.md) | 2026-07-18 | 활성 | secret-gate 훅 (3절 시크릿 금지의 실행 계층 승격) |
| [024](adr/024-remove-dev-dir.md) | 2026-07-19 | 활성 | `dev/` 실험 공간 디렉토리 제거 (실작업은 전부 `project/`, tdd-gate `dev/` 예외 삭제) |
| [025](adr/025-autoloop-driver.md) | 2026-07-19 | **폐기(→063)** | autoloop — 세션 외부 드라이버 기반 자율 멀티세션 루프(당시: 단일 구현 반복·Codex writer 정책은 048로 대체) |
| [026](adr/026-oh-my-openagent-adoption.md) | 2026-07-19 | 활성 | oh-my-openagent 검증·운영 착안 5건 이식 + integrity-check 무결성 점검 훅 |
| [027](adr/027-codex-agent-adapters.md) | 2026-07-19 | 활성 | Codex custom-agent 얇은 어댑터 (`.agents/agents` 원본 → `.codex/agents` 로더 계층) |
| [028](adr/028-gate-reminder-hook.md) | 2026-07-22 | 활성 | gate-reminder 훅 — 진단→구현 전환점 orchestrate 게이트 상기의 실행 계층 승격 (세션당 1회 차단) |
| [029](adr/029-codex-hook-parity-default.md) | 2026-07-22 | 부분 대체(→031) | 세션 훅 Codex 파리티 기본값 (인라인 등록·실측 계약은 031, 파리티와 fail-open은 유효) |
| [030](adr/030-english-harness-assets.md) | 2026-07-22 | 활성 | 모델-로드 하네스 자산 영어 단일 원본 전환 (§15 개정, 한글 뷰 3종 + 드리프트 가드, ADR·스펙·changelog는 한글 유지) |
| [031](adr/031-codex-runtime-contract.md) | 2026-07-25 | 활성 | Codex 런타임 계약 실측 정렬 (32KiB 방어, 인라인 훅, trust, custom-agent 발행 확인) |
| [032](adr/032-token-efficient-orchestration.md) | 2026-07-25 | 활성 | 토큰 효율형 오케스트레이션 (호출 예산·델타 재사용·세션 경계·상시 노출 예산) |
| [033](adr/033-knowledge-source-routing.md) | 2026-07-26 | 대체(→061·074) | 지식 소스 연결·근거 등급·반출 경계 유지, 설계 단계 자동 조회 폐기 |
| [034](adr/034-vault-write-delegation.md) | 2026-07-28 | 대체(→074) | vault 쓰기 경로 신설(`vault-write`)과 노트 계약 정본의 참조 위임 — 사본 없이 `nohdol-study` references를 런타임 참조, 부재 시 정지, index/log/hot 기록 필수 |
| [035](adr/035-subproject-worktree-workflow.md) | 2026-07-29 | 활성(→052) | 개인·사내 하위 프로젝트 worktree 워크플로. ADR 043의 사내 예외는 052가 철회 |
| [036](adr/036-ownership-boundary-placement-and-vocabulary.md) | 2026-08-02 | 활성 | 소유권 경계를 둘로 분할 — 규칙(영역 표·중단 게이트)은 프로젝트 저장소에 중립 어휘(`공용`/`배포처`)로, 역할 배정만 하위 하네스에. `carry-in.md` → `site-setup.md` |
| [037](adr/037-tier-gate-dispatch-enforcement.md) | 2026-08-03 | **대체됨 → 040** | 티어 매핑의 실행 계층 승격 — 발행 시 `model` 미지정 차단(`tier-gate`), 값 판정 없음·`inherit`는 미지정 동치·fail-open. **판정 방향이 뒤집혔다**(발행 지점 강제라는 결정은 040이 유지) |
| [038](adr/038-corporate-profile-verification-exemption.md) | 2026-08-03 | **대체됨(→062)** (이전: 부분 대체→042, 045 폐기·046 복원) | 사내 프로필의 검증 목적 발행 면제 — reviewer·관점 팬아웃·리뷰 fan-in integrator·infra-specialist 리뷰 모드를 끄고 메인 루프 자체 검증+면제 기록으로 대체, 명시 요청은 실행. 훅(`review-gate`)이 막는 것은 `reviewer` 타입 하나 |
| [039](adr/039-diagram-obligation-and-skill-port.md) | 2026-08-03 | 활성 | 다이어그램 의무의 **임계값 기반** 발동 조건 + `diagram` 스킬 nohdol-study 포팅 — 스펙·PR 본문·work-tracker 이슈에서 필수(임계값을 넘을 때만), 그 외 권고. 붙잡는 단계는 둘로 갈린다: **품질**은 doc-writer 자체 검증의 체커, **의무**는 유형별(스펙=team-review·reviewer·architect / PR 본문=branch-workflow 마무리 4 / 이슈=work-tracker 등록) |
| [040](adr/040-tier-gate-inversion-lightweight-ban.md) | 2026-08-04 | 활성(**미지정 통과는 069가 대체**) | `tier-gate` 판정 반전(037 대체) — 미지정(=세션 모델 상속)은 통과, REGISTRY.md 「경량 모델」 절이 나열한 등급 지정만 차단. 우회는 `[light-ok]`. 모델명은 코드가 아니라 그 미추적 절에 두어 ADR 005 유지 |
| [041](adr/041-comprehension-quiz-removal.md) | 2026-08-04 | 활성 | **PR 전 이해도 퀴즈 게이트 제거** — `branch-workflow` 마무리 4단계(퀴즈 스펙 단일 원본)를 삭제하고 그것을 실행시키던 `orchestrate`·`team-review`의 리뷰 창 퀴즈 문단, 5절 루트 원격 PR 사이클의 면제 괄호, 13-0의 퀴즈 회수 문구를 함께 걷어냈다. 이후 단계는 4(PR 생성)·5(머지)로 당겨진다. 13절 서두의 「사용자 이해는 완료의 요건」과 그 리포트 의무(결정 갈림길 교습 + diff 읽기 가이드)는 유지하되, **이제 무엇도 그것을 붙잡지 않는다는 사실을 조항 안에 명시**해 점검이 이를 결함으로 재개봉하지 않게 했다. 사용자 판정(2026-08-04) + 실측: 9일 사이 퀴즈 장치 자체를 주제로 한 이력 행 7건, 그중 4건이 사용자 지적·결정발 수리다 |
| [042](adr/042-corporate-profile-dispatch-block.md) | 2026-08-04 | **대체됨(→062)** (045가 폐기했다가 046이 되살림) | **사내 프로필에서 서브에이전트 발행 전면 차단**(038 범위 확장) — 검증 축만 끄던 것을 **역할 무관 발행 축 전체**로 넓혔다: 빌드 측·모든 `integrator` 용도·로스터 밖 타입·`subagent_type` 미지정까지 포함하고, `infra-specialist` 하나만 통과(비용이 아니라 블라스트 반경으로 판정하는 축 — 7절 5항 admission 선확인). **우회 표식 폐기**(`[review-ok]`). `orchestrate` 판정은 항상 「직접 수행」으로 수렴하고, 팬아웃이 절차인 스킬(`project-status`·`team-review`·`harness-review`)은 정지가 아니라 **메인 루프 순차 수행으로 저하**한다. 훅 개명 `review-gate.py` → `dispatch-gate.py` |
| [043](adr/043-corporate-branch-in-checkout-and-worktree-bootstrap.md) | 2026-08-05 | 부분 대체(→052) | worktree별 의존성 부트스트랩. 작업 위치는 052·053을 따르며 철회된 지시 본문은 제거 |
| [044](adr/044-mattpocock-skills-partial-adoption.md) | 2026-08-07 | 부분 대체(→056, 정기 점검 경로 폐기) | **mattpocock/skills 부분 채택** — 통설치 기각(ADR 022와 동일 범주: 25개 description 고정 로드·트리거 전면 충돌·§11 심링크 제약), 착안 4건만 이식: ① `harness-review` 신호 ④에 죽은 규칙 판정 방법(무동작·환경-캐시 테스트, 새 의무 아님) ② §13-0을 「1회 일괄」에서 **프론티어 라운드**로 정련(독립 질문은 종전대로 한 라운드) ③ `wait-what` 스킬 신설(슬래시 전용 — ADR 041이 남긴 이해도 요건의 당기는 쪽) ④ `orchestrate/references/product-design.md` 신설(deep module 어휘·폐기 전제 프로토타입, 참고·허용). ①④를 의무로 안 적은 이유는 공통규칙 15 ②의 실측 실패 부재 |
| [045](adr/045-corporate-profile-dispatch-restored.md) | 2026-08-07 | **폐기(→046)** | **사내 프로필의 발행 차단 폐기**(042·038 대체) — 설치처 프로필을 발행의 판정 입력에서 빼고 `dispatch-gate`를 삭제했다. 같은 날 046이 철회해 커밋이 revert됐으므로 **현재 규칙이 아니다**. 남겨 둔 이유는 §6 규약과, 「프로필 분기를 넣고 빼는 데 무엇이 드는가」의 실측치(35개 파일)를 046이 이 파일에서 인용하기 때문. 같은 해제는 2026-11-24 [062](adr/062-corporate-dispatch-unblocked.md)가 재채택 |
| [046](adr/046-corporate-profile-dispatch-block-restored.md) | 2026-08-07 | **대체됨(→062)** | **ADR 045 철회 — 사내 발행 차단 복원**(042·038 다시 활성) — 사용자 판정 「비용 때문에 안 되겠다」로 `1b1779f`를 revert. **되돌리지 않은 것 3건**: 045를 검증하다 발견된 테스트 결함(C4b 대상 선택을 파일명 → `read_profile` 보유 여부, R18 어서션을 게이트 이름 → 고유 문구, R21 `gate-reminder` 어서션을 개수로) — 전부 042 시절부터 있던 것이라 차단 여부와 무관하다. 독립 검증 발행 없음(비용이 롤백 사유 — 사용자 결정) |
| [047](adr/047-autoloop-observation-dashboard.md) | 2026-08-19 | **폐기(→063)** | autoloop 표시 상태를 게이트 체크포인트에서 분리하고 loopback 전용 읽기 대시보드 추가 |
| [048](adr/048-autoloop-structured-orchestration.md) | 2026-08-19 | **폐기(→063)** | autoloop 구조화 task DAG·ready-set 병렬 dispatch·writer별 worktree 격리·agent/task dashboard 투영 |
| [049](adr/049-autoloop-dashboard-operator-experience.md) | 2026-08-19 | **폐기(→063)** | autoloop 대시보드의 최소 개요·T 핸드오프·압축 Coordination을 고정 |
| [050](adr/050-autoloop-plan-repair-and-scope-aware-waves.md) | 2026-08-20 | **폐기(→063)** | 잘못된 planner DAG의 1회 자동 수정과 겹치는 writer `file_scope`의 wave 직렬화 |
| [051](adr/051-evaluation-independence-review.md) | 2026-08-26 | 활성 | 평가·지표·실험·벤치마크의 성공 기준이 설계자에게 순환하지 않는지 `team-review` Tests 관점에서 조건부 확인 — 새 reviewer 호출 없음 |
| [052](adr/052-corporate-worktrees-restored.md) | 2026-09-08 | 활성(autoloop 조항은 063이 대체) | 사내 worktree 복원 — 시작·재개·정리·autoloop 안내를 공통 절차로 통합 |
| [053](adr/053-pi-profile-exception.md) | 2026-09-28 | 부분 대체(→062·063·064) | Pi에서 사내 서브에이전트 제한 해제·독립 리뷰 복원과 worktree 선택권 |
| [054](adr/054-corporate-pi-workers.md) | 2026-10-05 | 폐기 → 055 | 사내 호스트 설계·검토와 내부 Pi 탐색·구현 병렬 위임 |
| [055](adr/055-retire-corporate-pi-workers.md) | 2026-10-07 | 부분 대체(→062) | 사내 내부 Pi 위임 폐기·호스트 직접 수행 복원(직접 수행 부분은 062가 대체) |
| [056](adr/056-retire-harness-review.md) | 2026-10-08 | 활성 | 일일·주간 하네스 리뷰 스킬과 자동 알림 제거, 수동 무결성 검사·관찰 신호 유지 |
| [061](adr/061-knowledge-notes-explicit-request.md) | 2026-10-16 | 대체(→074) | 지식 노트 자동 조회 폐기, 명시적 요청에만 읽기 |
| [062](adr/062-corporate-dispatch-unblocked.md) | 2026-11-24 | 활성 | **사내 호스트의 서브에이전트 발행 차단 해제**(042·038·046 대체) — 프로필은 발행·검증의 판정 입력이 아니다. `dispatch-gate`·`read_profile` 삭제, 사내 루트 수정 금지·반출 제한·내부 Pi 위임 폐기는 유지 |
| [063](adr/063-retire-autoloop.md) | 2026-11-24 | 활성 | **autoloop 스킬 폐기**(025·047~050 대체) — 스킬·드라이버·대시보드 삭제, 라우팅·규칙 언급 제거. `_workspace/autoloop/` 정리 예외는 기존 실행 상태 보호를 위해 유지 |
| [064](adr/064-session-merge-and-continuous-run.md) | 2026-11-25 | 활성(에픽 태스크의 시험 조건은 071이 개정) | **세션 직접 머지·연속 진행을 모든 프로젝트로 확대** — 독립 리뷰 PASS와 전체 시험 통과 뒤 CI를 기다리지 않고 머지, 프로젝트·설치 프로필 구분 없음. §3·브랜치 보호·반출 제한은 유지 |
| [065](adr/065-pstack-partial-adoption.md) | 2026-11-26 | 활성 | **pstack 부분 채택** — 통설치 기각, 변이 검사(team-review Tests)·소비 경로 기준 위험 해소(reviewer)·공유 전제 검증(implementer·troubleshooter) 3건 이식 |
| [067](adr/067-epic-test-scaffold-first.md) | 2026-11-29 | 활성 | **코드 에픽 T0 테스트 골격 선행** — 남은 태스크의 모든 완료 기준 테스트를 엄격한 실패 예상 표시로 먼저 머지, 머지·면제 전 T0 범위(참조 문서 §1) 안 구현 태스크 보류, 기존 에픽 소급, PKI 9항 예외 |
| [068](adr/068-relay-dashboard.md) | 2026-11-29 | 활성 | **이어달리기 관제 대시보드를 Paseo 플러그인으로** — GitHub 에픽·Paseo 상태의 읽기 위주 사본(G5), 고정 argv 제어, `_workspace/relay/`의 대기 기록·멈춤 표지(§4 보존 예외), 신뢰 필터, harness-install 연동. Paperclip 패널 부활 기각 |
| [069](adr/069-tier-gate-tier-model-mapping.md) | 2026-12-05 | 활성(대체 사용 시점은 070이 보강) | **`tier-gate` 등급 모델 일치**(040의 미지정 통과 대체) — REGISTRY.md 「등급 모델」 절(티어별 — 역할 줄이 있으면 그 역할은 역할 줄 우선 — 주 모델·대체 모델, 설치처 값)의 주 모델과 Claude `Agent`·`Task` 발행의 `model`이 맞지 않으면(생략 포함) 차단, 대체는 `[fallback-ok]`일 때만. 근거: 12월 로스터 발행 68건 중 생략 36·design 비최상위 18 |
| [070](adr/070-tier-gate-primary-availability-probe.md) | 2026-12-06 | 활성 | **`tier-gate` 주 모델 가용성 확인** — 대체가 적힌 줄이면 발행 전에 주 모델을 짧은 `claude -p`로 확인(캐시). 한도·과부하(429·529)면 대체 + `[fallback-ok]`로 바로 재발행하게 막고, 주 모델이 응답하는데 대체로 발행하면 막는다. 작업 중 한도로 끊긴 발행은 orchestrate가 이어받기 묶음과 함께 대체로 재발행 |
| [071](adr/071-epic-task-targeted-verification.md) | 2026-12-07 | 활성 | **에픽 태스크는 대상 시험·한정 리뷰, 전체 검증은 에픽 마감에 한 번** — 에픽 태스크 PR은 완료 기준·관련 시험·정적 검사만 돌리고 Solo 리뷰(필수 수정은 기준 미충족·정확성·보안·데이터 손실·§3, 나머지는 `최종 리뷰 이월`). 에픽을 끝내는 PR이 전체 시험과 에픽 전체 리뷰를 돌리고 `최종 검증` 코멘트가 있어야 에픽을 닫음 |
| [072](adr/072-retire-evolution-signals.md) | 2026-12-11 | 활성 | **진화 트리거 4신호 체계 폐기** — AGENTS.md 8절의 신호 표·판단 적용 문단을 지우고, 절 번호는 유지한 채 교훈 기록만 남김(제목 「Lessons」). `.agents/projects/**` 삭제·외부 도구 제거 확인과 `사내` 대기열은 보존. 하네스 개선은 사용자 요청과 관찰된 결함에서 시작. 지연 생성(ADR 007)과 실측 실패 하한은 유지 |
| [073](adr/073-harness-edit-implement-model.md) | 2026-12-11 | 활성(같은 날 개정) | **정밀도가 핵심인 수정의 구현은 상위 모델로** — 정확성이 문장·조건·술어 하나의 범위에 달린 implement 발행(하네스 자산·스펙·권한·게이트·데이터 손실 관련 코드 등, 기준은 `orchestrate` 「Precision edits」)은 `[precision-edit]`를 달고 `tier-gate`가 「등급 모델」의 `precision-edit` 줄(이 설치처 `opus` → 대체 `fable`)로 판정. review mode·다른 티어·Codex·줄 없는 설치처엔 미적용, 경량 금지 무변경. 개정: 기준을 위치(하네스 자산)에서 수정의 성격으로(사용자 정정) |
| [074](adr/074-retire-knowledge-vault.md) | 2026-12-15 | 활성 | **지식 vault 읽기 계약과 `vault-write` 폐지** — AGENTS.md 7절 8항, `vault-write` 스킬, `harness-install`의 지식 소스 감지·질문·REGISTRY 절, `metaskill`·`tool-eval`·`diagram`의 vault 관련 문장 삭제. ADR 033·034·061 대체 |
| [075](adr/075-cost-optimized-lazy-core-and-risk-tiered-review.md) | 2026-12-21 | 활성 | **상시 코어 경량화와 위험도 기반 단독 리뷰 기본화** — `AGENTS.md` 상세 절차·체크리스트를 지연 참조 `docs/references/always-on-details.md`로 분리(28.9KB→15.2KB, −47.2%), 고위험·`precision-edit` 기본을 Solo 리뷰어 1명으로 두고 독립 리스크 축 2개 이상 중첩 시에만 팀 승격, 저위험 소규모는 `lean-low-risk` 경로 허용(경량 모델 금지·안전 가드레일·자율 머지 게이트 유지) |
| [076](adr/076-rust-harness.md) | 2026-12-21 | 활성 | 하네스 도구·테스트 Rust 전환과 프로젝트 Rust 우선 규칙 |
| [077](adr/077-discovery.md) | 2027-01-01 | 채택 | 대화형 설계 탐색과 구현의 경계 |

**대체 체인**: tdd-gate는 008(Claude Code 한정 PreToolUse) → 014(git 계층 추가, 도구 무관) → 015(git 계층 단일화, PreToolUse 제거)로 진화했고, 예외 경로의 `dev/` 항목은 024로 제거됐다. 008·014의 나머지 결정(차단 지점·fail-open·나머지 예외·commit-msg 선택·전역 hooksPath 등)은 유효하다. Codex 훅은 019(SessionStart 병행) → 029(파리티 기본값) → 031(인라인 설정·trust·실측 계약)로 정렬됐다. 그 밖의 부분 대체: 티어 모델명·REGISTRY.md 추적은 001·004 → 005(탈모델명·미추적), CLAUDE.md 산문 포인터·변경 이력 위치는 001 → 021(`@AGENTS.md` 임포트·changelog 분리), 공용 Markdown agent를 Codex가 직접 읽는 가정은 001 → 027(역할 원본 유지+TOML 어댑터), `project/`·`dev/` 미추적은 002 → 024(`dev/` 제거).

## 스펙 (SDD — 루트 자체 코드) — `docs/specs/`

루트 하네스가 추적하는 코드(훅 등)의 스펙. 하위 프로젝트 스펙은 각 프로젝트 저장소 `docs/specs/`에 있다(13절 — 여기 없음).

| 스펙 | 상태 | 대상 코드 | 관련 ADR |
|---|---|---|---|
| [2026-07-13-tdd-gate-hook](specs/2026-07-13-tdd-gate-hook.md) | 구현됨 | `.agents/native/bin/harness tdd-gate` | 008·014·015 |
| [2026-07-14-agentsview-daemon-hook](specs/2026-07-14-agentsview-daemon-hook.md) | 구현됨 | `harness agentsview-daemon` | — |
| [2026-07-14-harness-review-reminder-hook](specs/2026-07-14-harness-review-reminder-hook.md) | 폐기 → 056 | 일일·주간 리뷰 알림 제거 | 013·019·056 |
| [2026-07-15-hooks-common-bootstrap](specs/2026-07-15-hooks-common-bootstrap.md) | 구현됨 | `.agents/native/src/common.rs` | 040(REGISTRY 절 판독기 2종)·069(「등급 모델」 판독기) |
| [2026-07-16-worklog-reminder-hook](specs/2026-07-16-worklog-reminder-hook.md) | 구현됨 | `harness worklog-reminder` | 018·019 |
| [2026-07-18-secret-gate-hook](specs/2026-07-18-secret-gate-hook.md) | 구현됨 | `.agents/native/bin/harness secret-gate` | 023 |
| [2026-07-19-autoloop-driver](specs/2026-07-19-autoloop-driver.md) | 폐기(063) | `.agents/skills/autoloop/scripts/driver.py` | 025 |
| [2026-07-19-integrity-check-script](specs/2026-07-19-integrity-check-script.md) | 구현됨 | `.agents/native/src/integrity/` | — (제안: 2026-07-19-oh-my-openagent-adoption) |
| [2026-07-19-codex-agent-adapters](specs/2026-07-19-codex-agent-adapters.md) | 구현·실발행 확인 | `.codex/agents/*.toml` | 027·031 |
| [2026-07-22-gate-reminder-hook](specs/2026-07-22-gate-reminder-hook.md) | 구현됨 | `.agents/native/src/gate_reminder.rs` | 028 |
| [2026-07-25-codex-runtime-compatibility](specs/2026-07-25-codex-runtime-compatibility.md) | 구현됨 | `AGENTS.md`, `.codex/`, `.agents/native/src/integrity/` | 019·027·029·031 |
| [2026-07-25-token-efficiency-contract](specs/2026-07-25-token-efficiency-contract.md) | 구현됨 | `CLAUDE.md`, `.agents/skills/`, `.agents/agents/`, `.agents/native/src/integrity/` | 032 |
| [2026-08-03-tier-gate-hook](specs/2026-08-03-tier-gate-hook.md) | 구현됨(040·069·070으로 개정) | `.agents/native/src/tier_gate.rs` | 037·040·069·070 |
| [2026-08-04-dispatch-gate-hook](specs/2026-08-04-dispatch-gate-hook.md) | 폐기(062) | `.agents/hooks/dispatch-gate.py`(삭제) | 038·042·046·062 |
| [2026-08-03-autoloop-engine-harness-load-symmetry](specs/2026-08-03-autoloop-engine-harness-load-symmetry.md) | 폐기(063) | `.agents/skills/autoloop/scripts/driver.py` | 025·048 |
| [2026-08-14-harness-functional-and-language-audit](specs/2026-08-14-harness-functional-and-language-audit.md) | 구현됨 | 루트 규칙·문서·훅·CLI 로더 | — |
| [2026-08-19-autoloop-dashboard](specs/2026-08-19-autoloop-dashboard.md) | 폐기(063) | `.agents/skills/autoloop/scripts/{driver.py,dashboard.py}` | 025·047 |
| [2026-08-19-autoloop-orchestration-runtime](specs/2026-08-19-autoloop-orchestration-runtime.md) | 폐기(063) | `.agents/skills/autoloop/scripts/{driver.py,dashboard.py}` | 025·047·048 |
| [2026-08-19-autoloop-dashboard-operator-ux](specs/2026-08-19-autoloop-dashboard-operator-ux.md) | 폐기(063) | `.agents/skills/autoloop/{dashboard-ui/,scripts/dashboard.py,scripts/dashboard_test.py}` | 047·048·049 |
| [2026-08-26-evaluation-independence-review](specs/2026-08-26-evaluation-independence-review.md) | 구현됨 | `.agents/skills/team-review/SKILL.md`, `.agents/native/tests/contracts.rs` | 051 |
| [2026-09-08-corporate-worktrees](specs/2026-09-08-corporate-worktrees.md) | 구현됨(autoloop 조항은 063이 대체) | 사내 worktree 복원과 autoloop 프로필 공통 안내 | 052·063 |
| [2026-09-28-pi-profile-exception](specs/2026-09-28-pi-profile-exception.md) | 구현됨(사내 발행 예외 부분은 062로 무의미) | Pi 시스템 지침·공용 정책·브랜치 체크아웃 절차 | 053·062 |
| [2026-10-05-corporate-pi-workers](specs/2026-10-05-corporate-pi-workers.md) | 폐기 → 055 | 사내 전용 Pi 배치 실행·실패 회수·호스트 검토 | 054 |
| [2026-10-06-pi-worker-cli-compatibility](specs/2026-10-06-pi-worker-cli-compatibility.md) | 폐기 → 055 | 기존 Pi·AX CLI 분리와 정상·오류·빈 응답 판정 | 054 |
| [2026-10-06-pi-worker-economy](specs/2026-10-06-pi-worker-economy.md) | 폐기 → 055 | 도구 잘림 판정·배치 요약·호스트 전달량 측정 | 054 |
| [2026-10-06-pi-worker-recovery](specs/2026-10-06-pi-worker-recovery.md) | 폐기 → 055 | 보고된 tool_result·혼합 stdout 판정과 산출물 재사용·부분 재시도·정체 중단; CLI-JSONL 별도 후속 | 054 |
| [2026-10-07-retire-corporate-pi](specs/2026-10-07-retire-corporate-pi.md) | 구현·검증 완료(직접 수행 부분은 062가 대체) | 사내 직접 수행 복원·전용 실행기 제거·기존 안전 경계 보존 | 055·062 |
| [2026-10-08-retire-harness-review](specs/2026-10-08-retire-harness-review.md) | 구현됨 | 일일·주간 리뷰 스킬·알림·활성 참조 제거 | 056 |
| [2026-10-07-long-command-logs](specs/2026-10-07-long-command-logs.md) | 구현됨 | 장기 명령 원본 로그·전체 스위트 공유 한도 | — |
| [2026-11-28-inflight-stopped-test-cli-class](specs/2026-11-28-inflight-stopped-test-cli-class.md) | 초안(미구현) | in-flight survey 정지 판정을 작성자 CLI 종류에 맞추기 — 노트에 작성자 CLI 기록 | — |
| [2026-11-29-relay-dashboard](specs/2026-11-29-relay-dashboard.md) | 구현됨(화면 충실도 개정 #45·사전 로딩·병렬 세션 개정 #46·기존 이슈 등록 개정 #47·프로젝트 저장소·초기 로딩 개정 2026-11-30·읽기 캐시 개정 2026-11-30·관제 저장소·GHE 개정 2026-11-30·전체 현황 묶음·보관 개정 2026-11-30·에픽 상세 핵심 보기 개정 2026-11-30·새 워크스페이스 이름 개정 2026-11-30 포함) — Windows 지원 개정 중(#48) | `.agents/integrations/relay-dashboard/`(`.agents/native/bin/harness setup` 포함), `.agents/native/bin/harness session-handoff`, `.agents/native/bin/harness relay-pending`, orchestrate 이어 달리기, `.agents/skills/harness-install/SKILL.md` — 이어달리기 관제 대시보드(에픽 #43) | 068 |
| [2026-11-30-relay-last-view](specs/2026-11-30-relay-last-view.md) | 구현됨 | `.agents/integrations/relay-dashboard/client/{screen.tsx,logic/last-view.ts}` — 플러그인을 다시 고르면 마지막 내부 탭·에픽으로 열기(본 스펙 R2 개정, 앱 세션 메모리만) | 068 |
| [2026-12-15-relay-my-prs](specs/2026-12-15-relay-my-prs.md) | 구현됨(MP-C12 실제 앱 관측 대기) | `.agents/integrations/relay-dashboard/` — 「내 PR」 탭: 관제 저장소들의 내 PR(신뢰 로그인 작성)을 머지 상태와 함께 최신순 한 목록으로, 프로젝트·상태 필터, 읽기 전용(읽기 RPC `relay.prs`, PR `updatedAt` 필드 추가) | 068 |
| [2026-12-16-relay-sidebar-view](specs/2026-12-16-relay-sidebar-view.md) | 구현됨(SV-C6 일부 관측 — 「탭 열기」 정상 경로 대기) | `.agents/integrations/relay-dashboard/client/` — Paseo 사이드바 보기(`addSidebarView`): 관제를 왼쪽 사이드바에 좁은 배치로, 본문에는 워크스페이스 그대로 — 「탭 열기」가 오른쪽에 세션을 엶(설정 → 사이드바 → 사이드바 보기에서 켬) | 068 |
| [2026-11-30-handoff-epic-workspace](specs/2026-11-30-handoff-epic-workspace.md) | 구현됨 | `.agents/native/bin/harness session-handoff spawn` — 에픽을 아는 후속을 호출한 워크스페이스가 아닌 에픽 워크스페이스에서 열기(없으면 `<프로젝트> #<n> <에픽 제목>`으로 새로 만듦, 본 스펙 R96 끝 문장 개정) | — |
| [2026-11-30-windows-site-fixes](specs/2026-11-30-windows-site-fixes.md) | 구현됨 | 사내 Windows 큐 6건 — `session-handoff_test` hang(트리 종료), `push-gate`(사내 루트 push 차단), `suite-slot` `.cmd` 해석, tdd-gate `*.e2e.*`, spawn 긴 프롬프트 파일 인계·cp949 오류 문구, `.agents/native/bin/harness setup` cp949 출력 | — |
| [2026-11-29-pending-gate-hook](specs/2026-11-29-pending-gate-hook.md) | 구현됨 | `.agents/native/src/pending_gate.rs`, `.claude/settings.json`, R21 — Paseo 주 세션이 대기 기록 없이 AskUserQuestion을 부르면 차단(서브에이전트·Paseo 밖·판정 불가는 통과, 30분 mtime 창) | — |
| [2026-12-06-handoff-archive-predecessor](specs/2026-12-06-handoff-archive-predecessor.md) | 구현됨(HA-C6·HA-C11 실환경 관측 대기 — 끝낸 세션 닫기 개정 포함) | `.agents/native/bin/harness session-handoff spawn`·`close`·`retire` — 후속을 연 앞 세션, 후속 없이 체인을 끝낸 이어달리기 세션이 마지막 턴을 끝내고 유휴가 되면 그 탭을 보관(`paseo archive`, `--force` 없음, 사용자 답 대기 중이면 제외) | — |
| [2026-12-06-epic-body-helper](specs/2026-12-06-epic-body-helper.md) | 구현됨 | `.agents/native/bin/harness epic-body`, `work-tracker`·`branch-workflow` 「Session merge」 6항, 관제 R144 — 에픽 본문 체크·재작성·생성 도우미(lint·동시 편집 확인 내장)와 머지 직후 체크, 관제 「체크 누락」 표시 | — |
| [2026-12-21-survey-cost](specs/2026-12-21-survey-cost.md) | 구현됨 | 작업 전 자료 수집, 팀 절차 분리와 단독 리뷰 경계 |
| [2026-12-21-rust-only](specs/2026-12-21-rust-only.md) | 확정 | 하네스 Python 전면 Rust 전환 및 회귀 기준 |
| [2026-12-22-session-start](specs/2026-12-22-session-start.md) | 구현됨 | Claude와 Codex 세션 시작 훅 통합 |
| [2026-12-27-english-correction](specs/2026-12-27-english-correction.md) | 구현됨 | 최종 답변 첫 줄 영어 교정 의무, 쉬운 표현과 구동사 활용 예시 | 016·030 |
| [2027-01-01-discovery](specs/2027-01-01-discovery.md) | 구현됨 | 주제별 영어 설계 대화, 로컬 재개와 저장소별 구현 연결 | 077 |

## 운영 절차 — `docs/runbooks/`

- [폐기된 사내 Pi 작업자 경로 안내](runbooks/pi-worker-cli-setup.md): 기존 링크의 폐기 안내만 유지하며 실행 절차는 없다.

## 제안 (외부 도구 분석·채택 설계) — `docs/proposals/`

외부 도구·패턴을 분석하고 무엇을 이식하고 무엇을 기각할지 설계한 문서. 채택되면 결과가 ADR로 확정된다(제안 = 과정, ADR = 결정).

| 제안 | 결과 | 요지 |
|---|---|---|
| [2026-07-15-ponytail-adoption](proposals/2026-07-15-ponytail-adoption.md) | → ADR 017 | ponytail 코드 최소주의 결정 사다리 이식(원칙+리뷰 관점만, 배송 기계 기각) |
| [2026-07-16-claude-mem-adoption](proposals/2026-07-16-claude-mem-adoption.md) | → ADR 018 | claude-mem 착안 3개 무의존 이식(워커·벡터 DB·전수 캡처 기각) |
| [2026-07-17-superpowers-adoption](proposals/2026-07-17-superpowers-adoption.md) | → ADR 022 | superpowers 규율 착안 3개 문서 이식(플러그인 통설치·나머지 11스킬 기각) |
| [2026-07-18-loop-engineering-adoption](proposals/2026-07-18-loop-engineering-adoption.md) | → ADR 023 | loop-engineering 시크릿 게이트 1건 이식(unattended 루프·npm 도구군·L1-L3 기각 — 원칙 층은 기수렴) |
| [2026-07-18-graphify-review](proposals/2026-07-18-graphify-review.md) | 기각(파일럿 미달) | graphify 코드 지식 그래프 — sona_app 실측: Dart 줄번호 0%·역추적 빈결과·범위 grep보다 ~17배 토큰. TS 등 타 스택 재검토 여지 |
| [2026-07-19-oh-my-openagent-adoption](proposals/2026-07-19-oh-my-openagent-adoption.md) | → ADR 026 | oh-my-openagent 검증·운영 착안 5건(증거 4필드·무결성 기계 점검·untrusted 봉투·팀 런 교훈 노트·위임 발행 형식 강화) — 오케스트레이션·루프 층은 기수렴 판정, 실행 계층 기능·자동 머지 기각 |
| [2026-07-22-karpathy-guidelines-adoption](proposals/2026-07-22-karpathy-guidelines-adoption.md) | 부분 채택(§16·team-review — ADR 017 연장) | karpathy-guidelines 4원칙 중 Surgical Changes만 이식(변경 줄 요청 소급성) — 3원칙은 기수렴 기각, 플러그인 설치 기각 |
| [2026-07-22-rtk-adoption](proposals/2026-07-22-rtk-adoption.md) | 조건부 채택(harness-install 3e·§13-2) | rtk 명령 출력 압축 프록시 — 훅 모드 설치 단계(선택·텔레메트리 명시 차단) + 증거 원문 규칙 보강. Codex 모드·수치 신뢰는 보류(실측 후 tool-audit) |
| [2026-07-22-caveman-internal-comms](proposals/2026-07-22-caveman-internal-comms.md) | 기각 | 내부 통신 전보체(케이브어) 전환 — 손실 압축 실효 10~15% vs 지시 정밀도 손실 재작업 비대칭으로 기각, §15 영어 유지(적재 구조 절감 축이 대체) |
| [2026-07-25-agentmemory-review](proposals/2026-07-25-agentmemory-review.md) | 기각 | agentmemory 상시 메모리 서버(훅 전량 캡처+벡터·그래프 검색) — ADR 018 정면 충돌·니치 기충족(agentsview·auto-memory·문서 4계층)·상시 비용 역행·외부 임베딩 §3 우려. 마이크로 포팅 후보 6건 전부 기수렴/충돌 판정 |
| [2026-07-25-understand-anything-adoption](proposals/2026-07-25-understand-anything-adoption.md) | **철회**(채택 후 같은 날) | Understand-Anything 코드 지식 그래프 — 채택했다가 같은 날 철회. 사유: 코드를 대신 시각화해 떠먹여 "사용자 이해=완료 요건" 성장 원칙(직접 읽기)과 결이 반대 + graphify 범주. 하네스에서 완전 제거(도구 금지는 아님, 개인 사용 가능). claude-video는 유지 |
| [2026-07-25-claude-video-adoption](proposals/2026-07-25-claude-video-adoption.md) | 채택(직접 호출 전용 — harness-install 3g) | claude-video `/watch` 영상 이해 스킬 — 순수 신규 역량(중복 0)·opt-in-per-use. Whisper 폴백이 오디오를 제3자 전송하는 게 유일 §3 유출, 사내·민감 녹화는 `--no-whisper`/자막 전용 |
| [2026-07-25-hermes-agent-review](proposals/2026-07-25-hermes-agent-review.md) | 기각 | Nous Hermes Agent 자기호스팅 런타임 — 범주 불일치(채택 아니라 Claude Code+Codex 이탈)·간판 기능(자율 스킬 생성·대화 검색 DB)이 ADR 007·018과 정면 충돌·니치 기충족·Nous Portal 클라우드 경유 §3 유출. agentskills.io 이식형 SKILL.md 표준만 관찰 보류 |
| [2026-07-26-clew-review](proposals/2026-07-26-clew-review.md) | 기각(실측 미달) | Clew 멀티에이전트 트레이스 낭비 탐지 CLI — 57세션·3,759 툴 스팬 실측: 하네스 세션 낭비 0건, 전체 0.05%(2건)이고 그 2건도 도구 리포트 자체가 정당한 재실행 가능성 명시. 절감 상한 $0.50 대비 `[detect]` 경량 설치가 낭비 검출 시 크래시해 실질 757MB 강제. 증폭 비용의 계산 구조(측정값 아닌 상한)만 ADR 032 사유로 반영 |
| [2026-07-26-context-engineering-rules-review](proposals/2026-07-26-context-engineering-rules-review.md) | 부분 채택(Layer 1 적용 완료 2026-07-26, Layer 2·3 보류) | Anthropic "Claude 5 세대 컨텍스트 엔지니어링 규칙" 1차 출처 대조 — 원문 8축 중 6축 기수렴 실측(상시 32,637B : 지연 197,590B = 1:6.1). "80% 감축"은 제품 시스템 프롬프트 대상이라 범주 오적용으로 기각, AGENTS.md 스킬 분산은 §11·§12 Codex 가드레일 소실로 기각. **Layer 1(미설치 도구명 SuperClaude·gstack 정리)만 적용 — reviewer PASS, 사실 오류 정정이라 ADR 무개정.** Layer 2(순수 중복 앵커 3개 1,039B=상시의 3.2%)는 ADR 021 개정이 선행 조건이라 보류, Layer 3(rubric·비-markdown 스펙)은 프로젝트 등록 시 재평가 |
| [2026-07-26-harness-design-sources-review](proposals/2026-07-26-harness-design-sources-review.md) | 전건 규칙 무변경(후보 1건은 관측 후 규칙화로 보류) | 하네스 설계 자료 5건(이슈 #41 A-2~A-6) 1차 출처 대조. A-2 OpenAI 하네스 엔지니어링 기각(§11 Codex 축 미접촉·자동 머지 등 §5·§13 정면 충돌·원문 자체가 고처리량 한정), A-3 Anthropic 장기 실행 부분 채택(generate-verify 불변식 보강, 단 품질 주장은 전부 N=1 미반복), A-4 HyperAgents 기각(**논문에 "harness" 0회 — 표제가 블로거 프레임**·CC BY-NC-SA·100반복 8,860만 토큰), A-5 Managed Agents 기각(두뇌/손은 모델 분리가 아니라 하네스/샌드박스 분리라 §9 근거 불가), A-6 동적 워크플로우 기각(실축이 §7이고 orchestrate 기수렴). **유일한 규칙 변경 후보: A-3·A-5가 독립 도달한 "모델 업그레이드 시 우회 장치는 죽은 코드가 된다" → 신호 ④ 주간 점검에 모델 버전 변경 발화 조건 편입(신호 신설 아님). 2026-07-26 사용자 결정으로 관측 후 규칙화 보류 — 손해 관측 0건이라 §8 선제 생성 금지 원칙 적용, 발화 경로는 규칙이 아니라 메모리 `model-upgrade-dead-workarounds`** |
| [2026-07-30-loop-graph-engineering-review](proposals/2026-07-30-loop-graph-engineering-review.md) | 부분 채택(autoloop 3건 — 스펙 R16·R5-1·R17, 2026-11-24 ADR 063으로 폐기) · 신규 스킬 기각 | 루프·그래프 엔지니어링(사용자 제공 글, 자체적으로 떠도는 수치 5종을 가짜로 판정 — 수치 무이식) 대조. 원시개념 9종 중 7종 기수렴, 부분 2종은 기록된 결정(orchestrate 팀 비영속·work-tracker 체크포인트 반대편 배치). **채택은 개념이 아니라 우리 구현 누수 3개**: R16 체크포인트(재개가 노트만 물려받아 정체·누적비용·피드백이 재기동마다 초기화 → 게이트 우회 가능), R5-1 결과 3분류(러너 고장을 red로 뭉개 오타 난 `--test-cmd`가 반복 예산 소각), R17 테스트 래칫(`acceptEdits` Edit으로 단정을 지우면 드라이버가 스스로 green 보고). **신규 `graph` 스킬 기각** — A-6 동적 워크플로우 선례 기각 + §8 신호 부재 + orchestrate 트리거 충돌. autoloop 팬아웃·사전 정적 검사·rewind도 기각 |
| [2026-07-26-harness-tool-candidates-review](proposals/2026-07-26-harness-tool-candidates-review.md) | 전건 미채택(3 기각·1 연기) | 도구 후보 4건(이슈 #41 B) tool-eval. B-1 VHK 기각 — **`vhk sync`가 AGENTS.md를 자동 생성물로 덮어쓰고(`sync.ts:512`) `core.hooksPath`를 점유해 tdd-gate·secret-gate를 무력화**, 소스에서 확인(README 미기재). B-2 DeerFlow·B-4 OpenHarness 기각 — 범주 불일치(독립 런타임·Claude Code Python 포트), Hermes 선례 동일. B-3 Impeccable 연기 — 프론트엔드 전용이 원문으로 확인됐고 등록 프로젝트 0건이라 대상 부재(재평가 시 `impeccable.style` 텔레메트리·`settings.local.json` 훅 설치 확인 필요). 일반화 후보: 외부 도구가 AGENTS.md·CLAUDE.md·`.agents/`·`core.hooksPath`를 쓰기 대상으로 삼으면 기능 평가 이전에 구조 침해로 기각 |
| [2026-07-27-gist-mirror-readonly](proposals/2026-07-27-gist-mirror-readonly.md) | 검토 중(사용자 결정 대기) | 2026-07-26 철회한 하위 하네스 secret gist 미러를 **단방향 read-only형**으로 재도입 제안 — 철회 사유였던 §3 방향 통제를 사내 무자격증명(secret gist는 인증 없이 URL로 읽힘, `gist` 스코프는 write 전용)으로 기계 해결 |
| [2026-07-30-change-record-check-mechanization](proposals/2026-07-30-change-record-check-mechanization.md) | 기각(실측 미달) | 공통 규칙 14를 `integrity-check.py`로 기계화하는 검토 — **원안 술어는 측정 가능한 실사례(`c66e5f6:158`)를 놓친다**(그 행이 근거 커밋 6개를 인용해 "해시 없음" 판별자가 먼저 꺼지며, 측정을 적는 행이 곧 근거를 대는 행이라 구조적이다). 그것을 잡는 술어는 `2a6fe3b`에서 12건 중 1건만 진짜 — 처방·서사·저장소 밖 측정이 대량 오탐. 재제안은 정밀도 해법 동반을 조건으로 한다. 이 문서 자신이 규칙 14의 시험대가 돼 2라운드 연속 BLOCK을 받았고, 「BLOCK 2회+ → 선정리」에 따라 불안정한 수치를 걷어내는 쪽으로 정리했다 |
| [2026-07-31-gitignored-record-confirmation](proposals/2026-07-31-gitignored-record-confirmation.md) | 보류(선정리 — 규칙 변경 없음) | 대상 컬럼이 적은 gitignore 경로(ops-log 등)의 줄이 끝내 안 쓰이는 실패 3회(신호 ②)에 대한 공통 규칙 11 조항. 1안 순서·2안 마감 검사 모두 독립 검증 BLOCK — 근본 미결은 "gitignore 기록의 due가 언제인가"이고 규칙 11 단독 범위로는 못 푼다. 후보 3안과 근거 기록 |
| [2026-08-01-harness-semantic-search-pilot](proposals/2026-08-01-harness-semantic-search-pilot.md) | 기각(파일럿 미달) | 로컬 임베딩(ollama)으로 하네스 문서 104건·1.19MB를 의미 검색하는 안. `vault-search`의 `semantic.py`를 경로 파라미터화해 포팅하고 **사전 고정한 3축 바**로 실측 — `bge-m3`가 재현율 5/8(62.5%)·퇴행 4/4(100%)로 ①②를 통과했으나 **초기 빌드 644.47초가 300초 바의 2.15배**라 기각(사후 바 조정 없음, graphify 선례). 증분 catch-up은 3.0초로 통과. **모델 가설은 방향이 맞고 이유가 달랐다** — 코퍼스 언어 가설은 반증(`nomic`은 한국어·영어 코퍼스 양쪽 0점)이고 진짜 축은 **질의 언어**였다(`nomic` 한국어 질의 0/12 대 영어 2/3, rank-1 문서 3종·점수 폭 0.063의 순위 붕괴). 바보다 큰 제약은 **반환 단위** — `bge-m3` 히트 9건 중 실제 답 구절은 4~5건이라 235KB changelog에서는 파일 지목만으로 부족. 재검토는 ①빌드 실측 통과 ②구절 수준 반환을 함께 요구하며 질의 30건 이상으로 표본 보강. `nomic-embed-text`는 재검토 대상 아님 |
| [2026-08-07-mattpocock-skills-review](proposals/2026-08-07-mattpocock-skills-review.md) | 부분 채택(→044, 관련 022·041) | aihero.dev/skills(25스킬, MIT) 대조 — 워크플로 척추는 orchestrate·team-review·troubleshooter·doc-writer·§13+tdd-gate가 이미 상회하거나 겹쳐 통설치 기각(ADR 022와 동일 범주, 다른 점 미발견). `grep` 실측으로 확인한 잔여 공백 4건만 이식하고, `wayfinder`(결정 티켓·fog of war)와 `CONTEXT.md` 용어집은 실사용 관찰 시 재검토로 남김 |
| [2026-08-26-paperthin-review](proposals/2026-08-26-paperthin-review.md) | 부분 채택(→051) | Paperthin 통설치는 고정 context 17,862B·라우팅 중복·hook/config 충돌로 기각. `mandela`의 평가 독립성만 기존 `team-review` Tests 관점에 조건부 이식해 model·scorer·designer·dataset과 외부 정답을 확인하며 새 스킬·agent·호출은 만들지 않음 |
| [2026-11-25-rea-adoption](proposals/2026-11-25-rea-adoption.md) | 채택(명시 호출 전용) | REA 역분석 CLI를 얇은 루트 스킬 `rea`로 채택 — 상시 MCP·자동 트리거 등록은 제외, 6.7.0 고정. CLI 실행은 미검증 |
| [2026-11-26-pstack-review](proposals/2026-11-26-pstack-review.md) | 부분 채택(→065) | pstack(cursor/plugins) 통설치는 poteto-mode의 라우팅 대체·모델명 고정 상시 규칙 파일로 기각(자동 호출은 최상위 스킬 59개 중 58개 꺼짐). 실측 실패가 기록된 축 3건만 역할 파일에 이식, 나머지는 재검토 조건과 함께 기각·보류 |
