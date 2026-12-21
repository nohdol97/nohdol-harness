use std::{fs, process::Command};

#[test]
fn summary_exit_and_root_precedence() {
    let bin = env!("CARGO_BIN_EXE_harness");
    let empty = std::env::temp_dir().join(format!("빈 루트 {}", std::process::id()));
    fs::create_dir(&empty).unwrap();
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let bad = Command::new(bin)
        .env("CLAUDE_PROJECT_DIR", &empty)
        .arg("integrity-check")
        .output()
        .unwrap();
    assert_eq!(bad.status.code(), Some(1));
    let text = String::from_utf8(bad.stdout).unwrap();
    assert!(
        text.contains("FAIL R3")
            && text.contains("FAIL R18")
            && text.contains("integrity:")
            && text.contains(" pass,")
    );
    let good = Command::new(bin)
        .env("CLAUDE_PROJECT_DIR", &empty)
        .args(["integrity-check", "--root"])
        .arg(root)
        .output()
        .unwrap();
    fs::remove_dir(empty).unwrap();
    let summary = String::from_utf8(good.stdout).unwrap();
    assert!(
        good.status.success() && summary.contains("0 fail,"),
        "{summary}"
    );
    assert_eq!(
        Command::new(bin)
            .args(["integrity-check", "--root"])
            .output()
            .unwrap()
            .status
            .code(),
        Some(2)
    );
}
