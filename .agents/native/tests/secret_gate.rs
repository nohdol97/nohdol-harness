// secret-gate_test.py C1–C10, C12, A-C02/04/09. Real hook tests cover C11 and A-C04e/f/h.
use std::{fs, path::PathBuf, process::Command};

struct Repo(PathBuf);
impl Drop for Repo {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
impl Repo {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!(
            "비밀 시험-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&path).unwrap();
        let repo = Self(path);
        repo.git(&["init", "-q"]);
        repo
    }
    fn command(&self, bin: &str) -> Command {
        let mut cmd = Command::new(bin);
        cmd.current_dir(&self.0)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", self.0.join("empty-config"));
        for key in [
            "GIT_DIR",
            "GIT_WORK_TREE",
            "GIT_INDEX_FILE",
            "GIT_COMMON_DIR",
            "GIT_CONFIG_COUNT",
            "GIT_CONFIG_PARAMETERS",
        ] {
            cmd.env_remove(key);
        }
        cmd
    }
    fn git(&self, args: &[&str]) {
        assert!(
            self.command("git")
                .args(args)
                .output()
                .unwrap()
                .status
                .success(),
            "{args:?}"
        );
    }
    fn stage(&self, data: impl AsRef<[u8]>) {
        fs::write(self.0.join("설정.txt"), data).unwrap();
        self.git(&["add", "설정.txt"]);
    }
    fn check(&self, msg: &str, code: i32) -> String {
        fs::write(self.0.join("message"), msg).unwrap();
        let out = self
            .command(env!("CARGO_BIN_EXE_harness"))
            .args(["secret-gate", "--commit-msg", "message"])
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(code), "{msg}");
        assert!(out.stdout.is_empty());
        String::from_utf8(out.stderr).unwrap()
    }
}

fn key() -> String {
    format!("AKIA{}", "X".repeat(16))
}

#[test]
fn initial_commit_masking_and_fail_open() {
    let repo = Repo::new("first");
    repo.stage(format!("ok\n++ {}\n", key()));
    let err = repo.check("init", 65);
    assert!(
        err.contains("설정.txt:2") && err.contains("AWS Access Key ID") && !err.contains(&key())
    );
    repo.check("docs [secret-ok]\n# comment", 0);
    for args in [
        vec!["secret-gate"],
        vec!["secret-gate", "--commit-msg", "missing"],
    ] {
        assert!(repo
            .command(env!("CARGO_BIN_EXE_harness"))
            .args(args)
            .output()
            .unwrap()
            .status
            .success());
    }
    for marker in [
        "MERGE_HEAD",
        "REVERT_HEAD",
        "CHERRY_PICK_HEAD",
        "rebase-merge",
        "rebase-apply",
    ] {
        let path = repo.0.join(".git").join(marker);
        fs::write(&path, "0".repeat(40)).unwrap();
        repo.check("merge", 0);
        fs::remove_file(path).unwrap();
    }
}

#[test]
fn staged_additions_only() {
    let repo = Repo::new("remove");
    repo.stage(key());
    repo.git(&[
        "-c",
        "user.name=test",
        "-c",
        "user.email=test@local",
        "commit",
        "-qm",
        "seed",
    ]);
    repo.stage("removed");
    fs::write(repo.0.join("설정.txt"), key()).unwrap();
    repo.check("fix", 0);
    repo.stage(format!("\0{}\0", key()));
    repo.check("binary", 0);
    repo.stage("ok");
    repo.check("clean", 0);
}

#[test]
fn provider_patterns() {
    let repo = Repo::new("patterns");
    for (prefix, len, label) in [
        ("ghp_", 36, "GitHub 토큰"),
        ("github_pat_", 22, "fine-grained"),
        ("xoxb-", 10, "Slack"),
        ("AIza", 35, "Google"),
        ("sk_live_", 20, "Stripe"),
        ("sk-", 20, "OpenAI"),
        ("ASIA", 16, "AWS"),
    ] {
        repo.stage(format!("{prefix}{}", "A".repeat(len - 1)));
        repo.check("short", 0);
        repo.stage(format!("{prefix}{}", "A".repeat(len)));
        assert!(repo.check("token", 65).contains(label));
    }
    repo.stage(["-----BEGIN OPENSSH ", "PRIVATE KEY-----"].concat());
    assert!(repo.check("key", 65).contains("개인키"));
    repo.stage(format!("{}\n", key()).repeat(12));
    assert!(repo.check("many", 65).contains("외 2건"));
}

#[test]
fn diff_configuration() {
    let repo = Repo::new("diff");
    repo.stage(key());
    for (setting, value) in [
        ("color.ui", "always"),
        ("diff.external", "true"),
        ("diff.hide.textconv", "true"),
    ] {
        fs::write(repo.0.join(".gitattributes"), "*.txt diff=hide\n").unwrap();
        repo.git(&["config", setting, value]);
        repo.check("cfg", 65);
        repo.git(&["config", "--unset", setting]);
    }
}

#[test]
fn comments_and_scissors() {
    let repo = Repo::new("comments");
    repo.stage(key());
    for (setting, value, prefix) in [
        ("core.commentChar", "#", "#"),
        ("core.commentChar", ";", ";"),
        ("core.commentChar", "auto", "@"),
        ("core.commentString", "// ", "// "),
        ("core.commentString", "##", "##"),
        ("core.commentString", "//", "//"),
    ] {
        repo.git(&["config", setting, value]);
        repo.check(&format!("feat\n{prefix} [secret-ok]"), 65);
        repo.check(&format!("feat\n{prefix} ------------------------ >8 ------------------------\n+ [secret-ok]"),65);
        repo.git(&["config", "--unset", setting]);
    }
    repo.git(&["config", "core.commentChar", ";"]);
    repo.git(&["config", "core.commentString", "//"]);
    repo.check("feat\n// [secret-ok]", 65);
}
