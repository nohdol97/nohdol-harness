use serde_json::{json, Value};
use std::{fs, process::Command};

#[test]
fn readonly_diff_and_candidates() {
    let dir = std::env::temp_dir().join(format!("한 글-preflight-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let git = |args: &[&str]| {
        let out = Command::new("git")
            .current_dir(&dir)
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success());
        out.stdout
    };
    git(&["init", "-q"]);
    git(&["config", "core.autocrlf", "false"]);
    for f in ["old.py", "gone.ts", "한 글.py", "clean.py"] {
        fs::write(dir.join(f), "x = 1\n").unwrap();
    }
    git(&["add", "."]);
    git(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "core.hooksPath=disabled",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "-qm",
        "base",
    ]);
    git(&["mv", "old.py", "new.py"]);
    fs::remove_file(dir.join("gone.ts")).unwrap();
    fs::write(dir.join("한 글.py"), "<<<<<<< HEAD\nprivate-value   \n").unwrap();
    fs::write(dir.join("new file.py"), "").unwrap();
    let run = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_harness"))
            .arg("preflight")
            .arg(&dir)
            .args(args)
            .output()
            .unwrap()
    };
    let inspect = |args: &[&str]| -> Value {
        let out = run(args);
        assert!(out.status.success());
        serde_json::from_slice(&out.stdout).unwrap()
    };
    let status = ["status", "--porcelain", "-z"];
    let before = git(&status);
    let v = inspect(&[]);
    assert_eq!(before, git(&status));
    assert_eq!(
        v["changed"],
        json!(["gone.ts", "new.py", "old.py", "한 글.py"])
    );
    assert_eq!(v["untracked"], json!(["new file.py"]));
    assert_eq!(v["diff_check"], "findings");
    assert!(!v.to_string().contains("private-value"));
    assert_eq!(inspect(&["--", "clean.py"])["diff_check"], "clean");
    assert_eq!(inspect(&["--", "*.py"])["changed"], json!([]));
    for base in ["--help", "unresolved-revision"] {
        let out = run(&["--base", base]);
        assert_eq!(out.status.code(), Some(1));
        assert!(out.stdout.is_empty());
    }
    for name in [
        "old_test.py",
        "test_old.py",
        "new.tsx",
        "new.spec.ts",
        "solo.go",
        "solo_test.go",
        "config.json",
        "new.test.tsx",
    ] {
        fs::write(dir.join(name), "").unwrap();
    }
    let v = inspect(&["--", "old.py", "new.tsx", "solo.go", "config.json"]);
    assert_eq!(v["unmapped"], json!(["config.json"]));
    assert_eq!(
        v["candidates"],
        json!({"old.py":["old_test.py","test_old.py"],"new.tsx":["new.spec.ts","new.test.tsx"],"solo.go":["solo_test.go"]})
    );
    assert_eq!(
        inspect(&["--", "test_old.py"])["candidates"],
        json!({"test_old.py":["test_old.py"]})
    );
    fs::remove_dir_all(dir).unwrap();
}
