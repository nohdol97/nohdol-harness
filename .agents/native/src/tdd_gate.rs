//! ADR 008, 014, 015. Only staged application code requires staged tests.
use crate::git_gate::{commit_root, git};
use std::{ffi::OsString, path::Path};

const EXTENSIONS: &[&str] = &[
    "c", "cc", "cpp", "cs", "dart", "ex", "exs", "go", "h", "hpp", "java", "js", "jsx", "kt",
    "kts", "m", "mjs", "cjs", "mm", "php", "py", "rb", "rs", "scala", "svelte", "swift", "ts",
    "tsx", "vue",
];

fn is_test(path: &str) -> bool {
    let mut parts = path.rsplit('/');
    let base = parts.next().unwrap_or_default();
    if parts.any(|p| {
        matches!(
            p,
            "test"
                | "tests"
                | "__tests__"
                | "spec"
                | "specs"
                | "e2e"
                | "testing"
                | "integration_test"
                | "androidtest"
                | "unittest"
        )
    }) {
        return true;
    }
    let stem = base.split('.').next().unwrap_or_default();
    matches!(base, "tests.py" | "conftest.py")
        || stem.starts_with("test_")
        || stem.starts_with("spec_")
        || stem.ends_with("_test")
        || stem.ends_with("_tests")
        || stem.ends_with("_spec")
        || base.contains(".test.")
        || base.contains(".spec.")
        || base.contains(".e2e.")
}

fn judge(files: &str) -> i32 {
    let mut code = Vec::new();
    for path in files.split_terminator('\0') {
        let lower = path.to_lowercase();
        let Some((stem, ext)) = lower
            .rsplit('/')
            .next()
            .unwrap_or_default()
            .rsplit_once('.')
        else {
            continue;
        };
        if stem.trim_matches('.').is_empty() || !EXTENSIONS.contains(&ext) {
            continue;
        }
        if is_test(&lower) {
            return 0;
        }
        code.push(path);
    }
    if code.is_empty() {
        return 0;
    }
    let mut shown = code[..code.len().min(10)].join(", ");
    if code.len() > 10 {
        shown.push_str(&format!(" 외 {}개", code.len() - 10));
    }
    eprintln!(
        "[tdd-gate] 커밋 차단 — 코드 변경에 테스트 변경이 없습니다 (루트 AGENTS.md 13절 TDD).
코드 파일: {shown}
조치 중 하나를 선택하세요:
  1) 스펙의 완료 기준을 실패 테스트로 먼저 작성하고 테스트를 함께 커밋한다 (원칙).
  2) 동작이 변하지 않는 수정(주석·포맷·상수 조정 등)이면, 사용자에게 확인받은 뒤
     커밋 메시지에 [no-test] 를 포함해 다시 커밋한다."
    );
    65
}

fn harness_root() -> Option<std::path::PathBuf> {
    let exe = std::env::current_exe().ok()?.canonicalize().ok()?;
    let dir = exe.parent()?;
    if dir.ends_with(".agents/native/bin") {
        return Some(dir.ancestors().nth(3)?.to_owned());
    }
    // Cargo tests run the build artifact directly instead of the installed CLI.
    if dir.ends_with("target/debug") || dir.ends_with("target/release") {
        return Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .ok();
    }
    None
}

pub fn run(args: &[OsString]) -> i32 {
    let Some(root) = commit_root(args, "[no-test]") else {
        return 0;
    };
    if harness_root().is_some_and(|p| root.canonicalize().is_ok_and(|r| p == r))
        || git(&root, &["rev-parse", "HEAD"]).is_none()
    {
        return 0;
    }
    git(
        &root,
        &[
            "diff",
            "--cached",
            "--name-only",
            "--diff-filter=ACMR",
            "-z",
        ],
    )
    .map_or(0, |files| judge(&files))
}
