# 하네스 실행 파일 설치와 검사

macOS와 Windows에서 최신 안정 Rust와 Cargo, Git을 준비한다. Windows에서는 Git Bash와 Rust 도구 체인용 링커가 필요하다.

## Windows x64 준비

GitHub Actions Windows 실행기와 사내 Windows 11에서 빌드에 성공한 MSVC 호스트를 권장한다. 링커와 Windows SDK가 없으면 관리자 PowerShell에서 Visual Studio Build Tools를 설치한다.

```powershell
winget install --source winget --id Microsoft.VisualStudio.2022.BuildTools -e --accept-package-agreements --accept-source-agreements --override "--quiet --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

새로 Rust를 설치할 때는 일반 PowerShell에서 `rustup-init.exe`를 내려받은 폴더로 이동해 실행한다.

```powershell
.\rustup-init.exe -y --default-host x86_64-pc-windows-msvc --default-toolchain stable
```

2026-12-21 사내 Windows 11에서는 재부팅 없이 새 Git Bash에서 빌드할 수 있었다. 같은 PC의 GNU 호스트(`x86_64-pc-windows-gnu`, minimal 프로필)에서는 `rust-mingw`를 추가해도 `dlltool` 실행 단계에서 `CreateProcess`가 실패했다.

이 PC의 사내 프록시에서 인증서 해지 확인이 실패해 [curl의 `--ssl-no-revoke`](https://curl.se/docs/manpage.html#--ssl-no-revoke)와 [Cargo의 `CARGO_HTTP_CHECK_REVOKE=false`](https://doc.rust-lang.org/cargo/reference/config.html#httpcheck-revoke)가 필요했다. 두 설정은 해지 확인을 끈다. 먼저 프록시와 인증서 설정을 점검하고, 사내 정책이 허용하는 경우에만 해당 명령 한 번에 한정한다.

## 설치와 검사

하네스 루트에서 아래 명령으로 설치하거나 갱신한다. 사내 설치도 같은 경로를 사용한다. 추적 설정이나 전역 PATH를 바꿀 필요가 없다.

```sh
cargo install --locked --path .agents/native --root .agents/native
cargo test --locked --manifest-path .agents/native/Cargo.toml --test gate --test registration --test session --test daemon --test worklog --test pending_gate --test tier_gate --lib --bin harness
cargo test --locked --release --manifest-path .agents/native/Cargo.toml --test gate benchmark -- --ignored --nocapture
```

첫 명령은 로컬에 `.agents/native/bin/harness`를 만든다. Windows에서는 파일명 끝에 `.exe`가 붙는다. 설치가 실패하면 등록을 바꾸지 말고 빌드 오류를 해결한 뒤 재실행한다. 실행 파일이 없으면 진단 알림과 모델 등급·질문 게이트를 건너뛴다. Git 게이트도 실행 파일이 필요하므로 설치 직후 아래 무결성 검사를 실행한다.

두 번째 명령으로 두 CLI의 등록과 임시 프로젝트 동작을 확인한 뒤 성능을 측정한다. 측정은 각 경우에 준비 실행 한 번을 제외하고 31회씩 진행한다. 환경 변수 `HARNESS_RUNS`로 양의 정수를 지정할 수 있다. 결과는 프로세스 실행 시간의 중앙값과 95백분위수이며 단위는 밀리초다.

세션 시작 시 Claude와 Codex는 `harness session-start` 한 번으로 데몬 확인과 작업 알림을 실행한다. 구버전이 종료 코드 64를 반환하면 기존 두 명령을 실행한다. 위 설치 명령으로 갱신한 뒤 Codex의 `/hooks`에서 변경된 훅의 신뢰 상태를 확인한다. Pi에서는 `memory-index`로 교훈을 읽는다. Claude 전역 상태줄은 작업 디렉터리가 바뀌어도 같은 설치본을 쓰도록 [설치 절차 3d](../skills/harness-install/SKILL.md)에 따라 절대 경로로 지정한다.

## 다이어그램 검사와 전체 시험 슬롯

설치 후 루트에서 다음 명령으로 대상 회귀 검사를 실행하고 문서를 확인한다.

```sh
cargo test --locked --manifest-path .agents/native/Cargo.toml --test diagram --test slot
.agents/native/bin/harness diagram-check README.md
```

전체 시험은 `.agents/native/bin/harness suite-slot -- <시험 명령과 인자>`로 실행한다. 기본 동시 실행 한도는 기계당 2개다. Windows에서는 `harness.exe`를 사용한다.

## Git 게이트

갱신 후 커밋이나 푸시 전에 위 설치 명령을 다시 실행한다. 전역 `core.hooksPath`가 이 하네스의 `.agents/githooks`를 가리키면 `commit-msg`가 `tdd-gate`와 `secret-gate`를, `pre-push`가 `push-gate`를 실행한다. 실행 파일이 없거나 오래되면 검사를 건너뛸 수 있다. 차단 코드 65만 Git 작업을 막는다. 아래 명령으로 임시 저장소에서 실제 훅 연결까지 검증한다.

```sh
cargo test --locked --manifest-path .agents/native/Cargo.toml --test tdd_gate --test secret_gate --test git_hooks
```

## 에픽 본문과 대기 기록

두 프로필 모두 설치 후 루트에서 아래 검사를 실행한다. Windows Git Bash에서도 같은 명령을 사용한다. 다른 디렉터리에서는 실행 파일의 절대 경로를 따옴표로 감싼다. 에픽 편집에는 인증된 GitHub CLI가 필요하며, 생성과 본문 교체 전에는 관제 디렉터리에서 `npm ci`로 lint 의존성을 준비한다.

```sh
cargo test --locked --manifest-path .agents/native/Cargo.toml --test epic_body --test relay_pending --test pending_gate
```

[에픽 본문 사용법](../skills/work-tracker/references/details.md)에 따라 `.agents/native/bin/harness epic-body`를 실행한다. Paseo 주 세션은 [대기 기록 형식](../integrations/relay-dashboard/README.md)에 따라 `.agents/native/bin/harness relay-pending`으로 질문과 확인 기록을 관리한다.

## 세션 인계와 관제 설치

설치한 실행 파일을 하네스 루트에서 확인한다. Windows에서는 `harness.exe`를 쓴다. 관제 서버도 같은 경로를 사용한다. 설치 파일을 갱신한 다음 [관제 설치 안내](../integrations/relay-dashboard/README.md)에 따라 의존성을 준비하고 `.agents/native/bin/harness setup`을 실행한다. 사내 프로필에도 같은 절차를 적용한다.

```sh
.agents/native/bin/harness session-handoff paused
.agents/native/bin/harness session-handoff context
cargo test --locked --manifest-path .agents/native/Cargo.toml --test handoff --test setup --bin harness
```

Paseo 밖에서 `paused`의 종료 코드는 69다. 중단 표지 처리, 후속 세션 생성과 보관은 [이어달리기 절차](../skills/orchestrate/SKILL.md)를 따른다.

## 무결성과 문서 계약 검사

설치하거나 갱신한 뒤 두 프로필 모두 루트에서 실행한다. 다른 설치처를 검사할 때는 `--root "대상 경로"`를 붙인다. 인수가 없으면 유효한 `CLAUDE_PROJECT_DIR`을 먼저 사용하고 이어서 설치 경로에서 루트를 찾는다.

```sh
.agents/native/bin/harness integrity-check --root .
cargo test --locked --manifest-path .agents/native/Cargo.toml --bin harness integrity::
cargo test --locked --manifest-path .agents/native/Cargo.toml --test contracts
```

실패 항목이 있으면 종료 코드가 1이다. 심링크를 쓰지 않는 환경에서는 R1·R2를 건너뛴다. R20이 SKIP이면 해당 설치처의 모델 목록과 누락된 등급을 확인한다.

R22는 Git 추적 파일과 CLI 등록, Git 훅, 설치 안내에서 이전 실행 환경에 대한 의존을 검사한다. Git 정보가 없는 배포 사본에서는 추적 목록만 생략한다.
