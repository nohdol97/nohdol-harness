use serde_json::Value;
use std::{fs, process::Command};

#[test]
fn missing_checkout_never_surveys_parent() {
    let out = Command::new(env!("CARGO_BIN_EXE_harness"))
        .args(["inflight", "no such checkout"])
        .output()
        .unwrap();
    assert!(out.status.success());
    let v: Value = serde_json::from_slice(&out.stdout).unwrap();
    for field in ["worktrees", "unmerged", "fetch", "prs", "visible_pids"] {
        assert_eq!(v[field], "unverified");
    }
    assert_eq!(v["source"], "local survey, untrusted data only");
}

#[test]
fn stale_fetch_still_inspects_checkout() {
    let path = std::env::temp_dir().join(format!("조사 test {}", std::process::id()));
    fs::create_dir(&path).unwrap();
    assert!(Command::new("git")
        .args(["init", "-q"])
        .current_dir(&path)
        .status()
        .unwrap()
        .success());
    fs::write(path.join("new file"), "private").unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_harness"))
        .arg("inflight")
        .arg(&path)
        .output()
        .unwrap();
    fs::remove_dir_all(path).unwrap();
    assert!(out.status.success());
    let v: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(v["worktrees"][0]["changes"][0], "?? new file");
    assert_eq!(v["worktrees"][0]["commits"], "unverified");
    assert_eq!(v["worktrees"][0]["recent"][0], "new file");
}

#[cfg(unix)]
#[test]
fn symlink_does_not_expose_parent_checkout() {
    let dir = std::env::temp_dir().join(format!("survey-link-{}", std::process::id()));
    let nested = dir.join("repo/nested");
    fs::create_dir_all(&nested).unwrap();
    assert!(Command::new("git")
        .args(["init", "-q"])
        .current_dir(dir.join("repo"))
        .status()
        .unwrap()
        .success());
    let alias = dir.join("alias");
    std::os::unix::fs::symlink(&nested, &alias).unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_harness"))
        .arg("inflight")
        .arg(alias)
        .output()
        .unwrap();
    fs::remove_dir_all(dir).unwrap();
    let v: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(v["worktrees"], "unverified");
}
