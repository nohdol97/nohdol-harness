//! Epic 50. Run from the root. Remove each strict marker with its implementation.
use std::{
    env, fs,
    io::Write,
    path::PathBuf,
    process::{Command, Output, Stdio},
    time::{SystemTime, UNIX_EPOCH},
};

struct Fixture {
    root: PathBuf,
    bin: PathBuf,
}

impl Fixture {
    fn new(criterion: &str) -> Self {
        let Some(bin) = env::var_os("HARNESS_BIN") else {
            unimplemented!("{criterion} pending Rust CLI");
        };
        let bin = PathBuf::from(bin);
        assert!(bin.is_absolute() && bin.is_file(), "invalid HARNESS_BIN");
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root =
            env::temp_dir().join(format!("하네스 {criterion} {}-{stamp}", std::process::id()));
        fs::create_dir(&root).unwrap();
        Self { root, bin }
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(&self.bin);
        cmd.args(args)
            .current_dir(&self.root)
            .env_clear()
            .env("CLAUDE_PROJECT_DIR", &self.root)
            .env("HOME", &self.root)
            .env("USERPROFILE", &self.root)
            .env("SUITE_SLOT_DIR", self.root.join("slots"));
        for key in ["PATH", "SystemRoot", "PATHEXT", "TEMP", "TMP"] {
            if let Some(value) = env::var_os(key) {
                cmd.env(key, value);
            }
        }
        cmd
    }

    fn git(&self, args: &[&str]) {
        let mut cmd = Command::new("git");
        for (key, _) in env::vars_os() {
            if key.to_string_lossy().starts_with("GIT_") {
                cmd.env_remove(key);
            }
        }
        let result = cmd.current_dir(&self.root).args(args).output().unwrap();
        assert!(result.status.success(), "{result:?}");
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn invoke(mut cmd: Command, input: &str) -> Output {
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    if !input.is_empty() {
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.as_bytes())
            .unwrap();
    }
    child.wait_with_output().unwrap()
}

#[test]
fn c1_policy() {
    let en = fs::read_to_string("AGENTS.md").unwrap();
    let ko = fs::read_to_string("AGENTS.ko.md").unwrap();
    assert!(
        en.contains("Rust only")
            && en.contains("prefer Rust over Python")
            && ko.contains("Rust만")
            && ko.contains("Python보다 Rust"),
        "C1 pending policy"
    );
}

#[test]
fn c2_cli() {
    let f = Fixture::new("C2");
    let run = |mode, input| {
        invoke(f.command(&["gate-reminder", mode]), input)
            .status
            .code()
    };
    let edit = r#"{"session_id":"test","tool_input":{"file_path":"src/main.rs"}}"#;
    let record = run(
        "--record",
        r#"{"session_id":"test","tool_input":{"command":"kubectl get pods"}}"#,
    );
    assert_eq!(
        [record, run("--check", edit), run("--check", edit)],
        [Some(0), Some(2), Some(0)],
        "C2 pending gate"
    );
}

#[test]
fn c3_session() {
    let f = Fixture::new("C3");
    let out = invoke(
        f.command(&["statusline"]),
        r#"{"context_window":{"used_percentage":80}}"#,
    );
    assert!(
        out.status.success() && String::from_utf8_lossy(&out.stdout).contains("80% ⚠"),
        "C3 pending statusline"
    );
}

#[test]
#[should_panic(expected = "C4 pending")]
fn c4_survey() {
    let f = Fixture::new("C4");
    f.git(&["init", "-q"]);
    let out = invoke(
        f.command(&["preflight", ".", "--base", "no-such-revision"]),
        "",
    );
    assert!(
        out.status.code() == Some(1)
            && String::from_utf8_lossy(&out.stderr).contains("preflight unavailable"),
        "C4 pending preflight"
    );
}

#[test]
fn c5_tools() {
    let f = Fixture::new("C5");
    let args = ["--no-such-git-option"];
    let child = Command::new("git")
        .args(args)
        .current_dir(&f.root)
        .output()
        .unwrap();
    let code = child.status.code().unwrap();
    assert!(code > 1);
    let out = invoke(f.command(&["suite-slot", "--", "git", args[0]]), "");
    assert_eq!(out.status.code(), Some(code));
    fs::write(
        f.root.join("그림 예시.md"),
        "```mermaid\nflowchart TD\nA --> B\n```\n",
    )
    .unwrap();
    let out = invoke(f.command(&["diagram-check", "그림 예시.md"]), "");
    assert_eq!(out.status.code(), Some(0));
    assert!(String::from_utf8_lossy(&out.stdout).contains("1 mermaid block"));
}

#[test]
#[should_panic(expected = "C6 pending")]
fn c6_git() {
    let f = Fixture::new("C6");
    f.git(&["init", "-q"]);
    fs::create_dir_all(f.root.join(".agents/githooks")).unwrap();
    fs::write(
        f.root.join("REGISTRY.md"),
        "## 설치처 프로필\n\n- **사내** — 루트 하네스 수정·커밋·푸시 금지\n",
    )
    .unwrap();
    assert_eq!(
        invoke(f.command(&["push-gate"]), "").status.code(),
        Some(65),
        "C6 pending corporate push gate"
    );
}

#[test]
#[should_panic(expected = "C7 pending")]
fn c7_dispatch() {
    let f = Fixture::new("C7");
    let mut cmd = f.command(&["pending-gate"]);
    cmd.env("PASEO_AGENT_ID", "00000000-0000-4000-8000-000000000050");
    let out = invoke(cmd, r#"{"tool_name":"AskUserQuestion"}"#);
    assert_eq!(out.status.code(), Some(2), "C7 pending question gate");
}

#[test]
#[should_panic(expected = "C8 pending")]
fn c8_epic() {
    let f = Fixture::new("C8");
    let mut cmd = f.command(&["epic-body"]);
    cmd.env("PATH", &f.root);
    let out = invoke(cmd, "");
    assert!(
        out.status.code() == Some(64) && String::from_utf8_lossy(&out.stderr).contains("epic-body"),
        "C8 pending usage"
    );
}

#[test]
#[should_panic(expected = "C9 pending")]
fn c9_relay() {
    let f = Fixture::new("C9");
    assert_eq!(
        invoke(f.command(&["session-handoff", "paused"]), "")
            .status
            .code(),
        Some(69),
        "C9 pending non-Paseo"
    );
}

#[test]
#[should_panic(expected = "C10 pending")]
fn c10_integrity() {
    let f = Fixture::new("C10");
    let out = invoke(f.command(&["integrity-check", "--root", "."]), "");
    assert!(
        out.status.code() == Some(1) && String::from_utf8_lossy(&out.stdout).contains("FAIL"),
        "C10 pending invalid root"
    );
}

#[test]
#[should_panic(expected = "C11 pending")]
fn c11_no_python() {
    let tracked = Command::new("git")
        .args(["ls-files", "-z", "--", "*.py"])
        .output()
        .unwrap();
    assert!(tracked.status.success());
    let launchers = [
        ".claude/settings.json",
        ".codex/config.toml",
        ".agents/githooks/commit-msg",
        ".agents/githooks/pre-push",
        ".agents/skills/harness-install/SKILL.md",
    ];
    let clean = launchers.iter().all(|p| {
        let text = fs::read_to_string(p).unwrap();
        !text.contains("python3")
            && !text.contains("python ")
            && !text.contains("session-handoff.py")
    });
    assert!(
        tracked.stdout.is_empty() && clean,
        "C11 pending Python removal"
    );
}
