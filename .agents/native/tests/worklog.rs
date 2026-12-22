// worklog-reminder_test.py — BuildMessage, GitProbe and MainFlow.
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

struct Repo(PathBuf);
impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn isolated(cmd: &str) -> Command {
    let mut command = Command::new(cmd);
    for (key, _) in env::vars_os() {
        if key.to_string_lossy().starts_with("GIT_") {
            command.env_remove(key);
        }
    }
    command
}

fn git(dir: &Path, args: &[&str]) {
    let out = isolated("git")
        .current_dir(dir)
        .args([
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.com",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.hooksPath=disabled",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{args:?} {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

fn hook(dir: &Path) -> String {
    let out = isolated(env!("CARGO_BIN_EXE_harness"))
        .arg("worklog-reminder")
        .env("CLAUDE_PROJECT_DIR", dir)
        .env("LC_ALL", "C")
        .env("GIT_TRACE2_EVENT", dir.join("trace.json"))
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    assert!(out.stderr.is_empty(), "{out:?}");
    String::from_utf8(out.stdout).unwrap()
}

#[test]
fn c1_to_c6_worktree_snapshots() {
    let path = env::temp_dir().join(format!("작업 로그 {}", std::process::id()));
    fs::create_dir(&path).unwrap();
    let repo = Repo(path);
    let d = &repo.0;
    assert_eq!(hook(d), "");
    assert_eq!(hook(&d.join("missing")), "");
    git(d, &["init", "-q", "-b", "feat/login"]);
    for name in ["a", "b", "c"] {
        fs::write(d.join(name), "one\n").unwrap();
    }
    git(d, &["add", "a", "b", "c"]);
    git(d, &["commit", "-qm", "init"]);
    assert_eq!(hook(d), "");
    fs::write(d.join("new.txt"), "x").unwrap();
    assert_eq!(hook(d), "");
    for name in ["a", "b", "c"] {
        fs::write(d.join(name), "changed\n").unwrap();
    }
    let msg = hook(d);
    for part in [
        "work-tracker 리마인더",
        "흐름 2",
        "흐름 3",
        "feat/login",
        "변경 3개",
        "멀티세션",
    ] {
        assert!(msg.contains(part), "{msg}");
    }
    git(d, &["restore", "a", "b"]);
    assert!(hook(d).contains("변경 1개"));
    git(d, &["restore", "c"]);
    git(d, &["config", "status.renames", "false"]);
    git(d, &["mv", "a", "한 글.txt"]);
    fs::write(d.join("trace.json"), "").unwrap();
    let renamed = hook(d);
    assert!(renamed.contains("feat/login") && renamed.contains("변경 1개"));
    let trace = fs::read_to_string(d.join("trace.json")).unwrap();
    assert_eq!(trace.matches("\"event\":\"start\"").count(), 1);
    assert!(trace.contains("--no-optional-locks"));
    git(d, &["checkout", "-q", "--detach"]);
    let detached = hook(d);
    assert!(!detached.contains("브랜치") && detached.contains("변경 1개"));
}

#[cfg(unix)]
#[test]
fn session_start_keeps_both_notices_independent() {
    use std::os::unix::fs::symlink;
    let repo = Repo(env::temp_dir().join(format!("session start {}", std::process::id())));
    let d = &repo.0;
    fs::create_dir(d).unwrap();
    git(d, &["init", "-q", "-b", "test"]);
    fs::write(d.join("tracked"), "x").unwrap();
    git(d, &["add", "tracked"]);
    let git_path = env::split_paths(&env::var_os("PATH").unwrap())
        .map(|p| p.join("git"))
        .find(|p| p.is_file())
        .unwrap();
    symlink(git_path.canonicalize().unwrap(), d.join("git")).unwrap();
    let run = || {
        let out = isolated(env!("CARGO_BIN_EXE_harness"))
            .arg("session-start")
            .env("PATH", d)
            .env("CLAUDE_PROJECT_DIR", d)
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    };
    let reminder = hook(d);
    assert!(reminder.contains("변경 1개"));
    assert_eq!(run(), reminder);
    symlink("/bin/echo", d.join("agentsview")).unwrap();
    let both = run();
    assert!(both.contains("기동") && both.contains(&reminder), "{both}");
}
