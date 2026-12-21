//! push-gate plus real Git commits, linked worktrees and local hook chaining.
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Output},
};
const BIN: &str = env!("CARGO_BIN_EXE_harness");
struct Fixture(PathBuf);
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn script(path: &Path, body: &str) {
    fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }
}
fn cmd(root: &Path, hooks: &Path, args: &[&str]) -> Output {
    Command::new("git")
        .current_dir(root)
        .env("GIT_EDITOR", ":")
        .args([
            "-c",
            "user.name=test",
            "-c",
            "user.email=test@example.org",
            "-c",
            "commit.gpgsign=false",
            "-c",
        ])
        .arg(format!("core.hooksPath={}", hooks.display()))
        .args(args)
        .output()
        .unwrap()
}
fn ok(out: Output) {
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    )
}
fn git(root: &Path, args: &[&str]) {
    ok(cmd(root, Path::new("/dev/null"), args))
}
impl Fixture {
    fn new(name: &str) -> Self {
        let root = env::temp_dir().join(format!("게이트 {name} {}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let f = Self(root);
        let hooks = f.0.join(".agents/githooks");
        fs::create_dir_all(&hooks).unwrap();
        for hook in [
            "commit-msg",
            "pre-push",
            "pre-commit",
            "post-commit",
            "post-merge",
            "post-checkout",
            "prepare-commit-msg",
        ] {
            fs::copy(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../githooks")
                    .join(hook),
                hooks.join(hook),
            )
            .unwrap();
        }
        let bin = f.0.join(".agents/native/bin");
        fs::create_dir_all(&bin).unwrap();
        fs::copy(BIN, bin.join(format!("harness{}", env::consts::EXE_SUFFIX))).unwrap();
        let repo = f.repo();
        git(&f.0, &["init", "-q", "-b", "main", "repo"]);
        git(&repo, &["commit", "-q", "--allow-empty", "-m", "init"]);
        git(&f.0, &["init", "--bare", "remote.git"]);
        fs::create_dir_all(repo.join(".agents/githooks")).unwrap();
        f.profile("사내");
        f
    }
    fn repo(&self) -> PathBuf {
        self.0.join("repo")
    }
    fn profile(&self, label: &str) {
        fs::write(
            self.repo().join("REGISTRY.md"),
            format!("## 설치처 프로필\n- **{label}**\n"),
        )
        .unwrap()
    }
    fn run(&self, dir: &Path, args: &[&str]) -> Output {
        cmd(dir, &self.0.join(".agents/githooks"), args)
    }
    fn push(&self) -> Output {
        self.run(&self.repo(), &["push", "../remote.git", "main"])
    }
}
fn gate(dir: &Path, code: i32) {
    let out = Command::new(BIN)
        .arg("push-gate")
        .current_dir(dir)
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(code));
    if code == 65 {
        assert!(String::from_utf8_lossy(&out.stderr).contains("사내"))
    }
}
#[test]
fn profiles() {
    let f = Fixture::new("profile");
    let r = f.repo();
    gate(&r, 65);
    gate(&r.join(".agents"), 65);
    git(&r, &["worktree", "add", "-b", "side", "../wt"]);
    gate(&f.0.join("wt"), 65);
    gate(&f.0, 0);
    for text in [
        "## 경량 모델\n- **사내**",
        "## 설치처 프로필\n```\n- **사내**\n```",
        "## 설치처 프로필\n- **개인**\n- **사내**",
        "## 설치처 프로필\n### 기타\n- **사내**",
        "## 설치처 프로필\n- 설명 **사내**",
    ] {
        fs::write(r.join("REGISTRY.md"), text).unwrap();
        gate(&r, 0)
    }
    fs::remove_file(r.join("REGISTRY.md")).unwrap();
    gate(&r, 0);
    f.profile("사내");
    fs::remove_dir(r.join(".agents/githooks")).unwrap();
    gate(&r, 0)
}
#[test]
fn push() {
    let f = Fixture::new("push");
    assert!(!f.push().status.success());
    let branch = f.0.join("remote.git/refs/heads/main");
    assert!(!branch.exists());
    f.profile("개인");
    ok(f.push());
    assert!(branch.exists());
}
#[test]
fn fail_open() {
    for kind in ["missing", "error"] {
        let f = Fixture::new(kind);
        let bin = f.0.join(".agents/native/bin");
        fs::remove_dir_all(&bin).unwrap();
        if kind == "error" {
            fs::create_dir(&bin).unwrap();
            script(&bin.join("harness"), "exit 1")
        }
        let r = f.repo();
        fs::write(r.join("app.rs"), "code").unwrap();
        git(&r, &["add", "app.rs"]);
        ok(f.run(&r, &["commit", "-m", "test"]));
        ok(f.push());
    }
}
#[test]
fn commits() {
    for (name, file, marker, content) in [
        ("tdd", "app.rs", "[no-test]", "code".to_string()),
        (
            "secret",
            "config.md",
            "[secret-ok]",
            format!("AKIA{}", "A".repeat(16)),
        ),
    ] {
        let f = Fixture::new(name);
        let r = f.repo();
        fs::write(r.join(file), format!("{content}\n{marker}\n")).unwrap();
        git(&r, &["add", file]);
        let block = f.run(&r, &["commit", "-m", "test"]);
        assert!(
            !block.status.success() && String::from_utf8_lossy(&block.stderr).contains("커밋 차단")
        );
        for setting in [
            "core.commentChar=#",
            "core.commentChar=auto",
            "core.commentString=//",
        ] {
            let out = f.run(
                &r,
                &["-c", setting, "commit", "-v", "-e", "-m", "# title\nbody"],
            );
            assert!(
                String::from_utf8_lossy(&out.stderr).contains("커밋 차단"),
                "{out:?}"
            );
        }
        if name == "tdd" {
            fs::write(r.join("test_app.py"), "test").unwrap();
            git(&r, &["add", "test_app.py"]);
            ok(f.run(&r, &["commit", "-m", "test"]));
            fs::write(r.join(file), "new").unwrap();
            assert!(!f.run(&r, &["commit", "-am", "test"]).status.success());
        } else {
            ok(f.run(&r, &["commit", "-m", marker]))
        }
    }
}
#[test]
fn chain() {
    let f = Fixture::new("chain");
    let r = f.repo();
    let wt = f.0.join("wt");
    git(&r, &["worktree", "add", "-b", "feat", "../wt"]);
    let hooks = [
        "pre-commit",
        "prepare-commit-msg",
        "commit-msg",
        "post-commit",
        "post-checkout",
        "post-merge",
        "pre-push",
    ];
    for h in hooks {
        let body = if h == "pre-push" {
            "read local_ref rest || exit 1"
        } else {
            ":"
        };
        script(&r.join(".git/hooks").join(h), &format!("{body}\ntouch {h}"));
    }
    ok(f.run(&wt, &["commit", "--allow-empty", "-m", "docs"]));
    ok(f.run(&wt, &["checkout", "-b", "feat2"]));
    git(&wt, &["commit", "--allow-empty", "-m", "docs2"]);
    ok(f.run(&wt, &["checkout", "feat"]));
    ok(f.run(&wt, &["merge", "feat2"]));
    f.profile("개인");
    ok(f.run(&wt, &["push", "../remote.git", "feat"]));
    for h in hooks {
        assert!(wt.join(h).exists(), "{h}")
    }
}
