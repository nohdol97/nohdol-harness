# 진단 훅 Rust 시범판

[기존 Python 훅](../../hooks/gate-reminder.py)과 동일한 입력을 별도 프로세스에 보내는 [비교 도구](bench.py)다. [명세 R10~R11](../../../docs/specs/2026-07-22-gate-reminder-hook.md)을 따른다. 운영 훅은 계속 Python을 쓴다. Rust 바이너리를 직접 실행하면 실제 상태 파일을 바꿀 수 있으므로 시험은 비교 도구로 실행한다.

## Windows 세션에 전달할 프롬프트

아래 내용을 하네스 루트에서 시작한 세션에 전달한다.

```text
Windows에서 nohdol-harness의 gate-reminder Rust 시범판을 검증해줘.
루트 AGENTS.md와 REGISTRY.md를 따르고, 현재 커밋과 작업 상태를 확인해.
.agents/native/gate-reminder/bench.py가 없으면 원격 main의 포함 여부를 확인하고
로컬 변경을 보존할 수 있을 때만 설치처 규칙에 따라 fast-forward로 동기화해.
운영 훅 등록, 추적 파일 수정, 커밋, 푸시, 권한·보안 설정 변경은 하지 마.

PowerShell에서 Windows 버전과 CPU 아키텍처, Python 3, rustc -Vv, cargo -V를 확인해.
이미 설치된 Python 3 실행기를 사용해. py -3가 없으면 동작을 확인한 python으로 대체해.
도구·링커가 없거나 사내 의존성 정책으로 빌드가 막히면 임의로 설치하거나 우회하지 말고 원인을 보고해.
현재 세션에만 PYTHONUTF8=1을 적용하고 루트에서 아래 순서로 실행해.
빌드 산출물은 CARGO_TARGET_DIR을 임시 경로로 지정해 격리해도 돼.

py -3 .agents/hooks/gate-reminder_test.py
cargo test --locked --manifest-path .agents/native/gate-reminder/Cargo.toml
py -3 .agents/native/gate-reminder/bench.py --runs 51

각 명령의 종료 코드를 확인해. 실패 시 측정을 중단하고 최초 실패와 재현 방법을 알려줘.
POSIX 전용 테스트의 건너뜀은 따로 집계해. 동작 일치 여부와 일반 기록, 진단 기록,
미무장 검사, 첫 편집 차단 각각의 Python/Rust 중앙값과 p95(ms), 중앙값 차이를 표로 정리해.
테스트 후 git status로 기존 변경이 보존됐는지 확인해. 사용자 경로와 사내 정보는 가려줘.
측정 결과를 바탕으로 Windows 도입 여부를 추천하고 실제 설정은 바꾸지 마.
```

## 측정 범위

- Python 표준 라이브러리와 Rust 빌드 도구가 필요하다. 처음 빌드할 때 Cargo가 잠금 파일에 명시된 패키지를 가져온다.
- macOS와 Linux에서는 루트에서 `python3 .agents/native/gate-reminder/bench.py --runs 51`을 실행한다. `--runs 0`은 동작만 검사한다.
- 임시 디렉터리에서 표준 출력, UTF-8 표준 오류(줄바꿈 통일), 종료 코드와 상태 파일을 비교한다. 불일치가 있으면 시간 측정을 시작하지 않는다.
- 각 경우마다 예열 한 쌍을 제외하고 Python `-S`와 Rust release 실행 순서를 교대한다. 표준 입출력과 프로세스 시작부터 종료까지 포함한다. 빌드, 셸 래퍼, 실제 CLI와 모델 대기 시간은 제외한다. p95는 정렬한 표본에서 누적 95%에 도달하는 첫 값이다.
