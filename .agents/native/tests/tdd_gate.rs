//! tdd-gate_test.py C1–10, C14–16, A-C04. Shared hook tests cover C11–13 and A-C03.
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    time::{Duration, Instant},
};

const BIN: &str = env!("CARGO_BIN_EXE_harness");

struct Repo(PathBuf);
impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn timed(cmd: &mut Command, limit: Duration) -> Option<Output> {
    let mut child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let start = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if start.elapsed() >= limit {
            let _ = child.kill();
            child.wait().unwrap();
            return None;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    Some(child.wait_with_output().unwrap())
}
impl Repo {
    fn new(initial: bool) -> Self {
        let path = env::temp_dir().join(format!(
            "tdd 한글 {}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir(&path).unwrap();
        let repo = Self(path);
        repo.git(&["init", "-q"]);
        if initial {
            repo.commit();
        }
        repo
    }
    fn command(&self, program: &str) -> Command {
        let mut cmd = Command::new(program);
        cmd.current_dir(&self.0)
            .env("LC_ALL", "C")
            .env("GIT_CONFIG_GLOBAL", self.0.join("empty-config"))
            .env("GIT_CONFIG_NOSYSTEM", "1");
        for name in [
            "GIT_DIR",
            "GIT_WORK_TREE",
            "GIT_INDEX_FILE",
            "GIT_COMMON_DIR",
        ] {
            cmd.env_remove(name);
        }
        cmd
    }
    fn git_cmd(&self) -> Command {
        let mut git = self.command("git");
        git.args([
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.org",
            "-c",
            "core.hooksPath=unused",
        ]);
        git
    }
    fn git(&self, args: &[&str]) {
        let out = self.git_cmd().args(args).output().unwrap();
        assert!(out.status.success(), "{args:?} {out:?}");
    }
    fn commit(&self) {
        self.git(&["commit", "-q", "--allow-empty", "-m", "init"]);
    }
    fn stage(&self, file: &str) {
        let path = self.0.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "see [no-test]\n").unwrap();
        self.git(&["add", file]);
    }
    fn check(&self, msg: &str, code: i32) {
        fs::write(self.0.join("msg"), msg).unwrap();
        let out = timed(
            self.command(BIN).args(["tdd-gate", "--commit-msg", "msg"]),
            Duration::from_secs(30),
        )
        .expect("gate timed out");
        assert_eq!(out.status.code(), Some(code), "{msg} {out:?}");
        if code == 65 {
            assert!(String::from_utf8(out.stderr).unwrap().contains("커밋 차단"));
        }
    }
}

#[test]
fn staged_paths() {
    let repo = Repo::new(false);
    repo.stage("한글 코드.py");
    repo.check("init", 0);
    repo.commit();
    repo.stage("note.md");
    repo.check("docs", 0);
    for file in ["한글.py", "latest.py", "contest.py", "e2etool.ts"] {
        repo.stage(file);
        repo.check("feat", 65);
        repo.commit();
    }
    repo.stage("app.rs");
    for file in [
        "test_app.py",
        "tests/y_check.py",
        "app/tests.py",
        "conftest.py",
        "artifact/export.e2e.ts",
        "x_spec.rs",
        "foo.test.js",
    ] {
        repo.stage(file);
        repo.check("feat", 0);
        repo.git(&["restore", "--staged", file]);
        repo.check("feat", 65);
    }
    for marker in [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
    ] {
        let path = repo.0.join(".git").join(marker);
        fs::write(&path, "0".repeat(40)).unwrap();
        repo.check("feat", 0);
        fs::remove_file(path).unwrap();
    }
    for args in [&[][..], &["--commit-msg"], &["--commit-msg", "missing"]] {
        assert!(repo
            .command(BIN)
            .arg("tdd-gate")
            .args(args)
            .status()
            .unwrap()
            .success());
    }
    let bin = repo
        .0
        .join(".agents/native/bin")
        .join(Path::new(BIN).file_name().unwrap());
    fs::create_dir_all(bin.parent().unwrap()).unwrap();
    fs::copy(BIN, &bin).unwrap();
    repo.check("feat", 65);
    assert!(repo
        .command(bin.to_str().unwrap())
        .args(["tdd-gate", "--commit-msg"])
        .arg(repo.0.join("msg"))
        .status()
        .unwrap()
        .success());
}
#[test]
fn comments_and_scissors() {
    let repo = Repo::new(true);
    repo.stage("app.py");
    repo.check("fmt [no-test]\n# comment", 0);
    repo.git(&["config", "core.commentChar", ";"]);
    for prefix in ["#", ";", "//", "// ", "##"] {
        repo.git(&["config", "core.commentString", prefix]);
        for p in [prefix, "#", ";"] {
            repo.check(&format!("feat\n{p} [no-test]"), 65);
            repo.check(
                &format!(
                    "feat\n{p} ------------------------ >8 ------------------------\n+[no-test]"
                ),
                65,
            );
        }
    }
}
#[test]
fn timeout_is_not_an_exit_code() {
    let repo = Repo::new(true);
    assert!(timed(
        repo.git_cmd()
            .args(["cat-file", "--batch"])
            .stdin(Stdio::piped()),
        Duration::ZERO
    )
    .is_none());
}
