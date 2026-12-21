// suite-slot_test.py mapping: usage/environment/command errors -> errors,
// exit/nesting/permissions -> launch, wait/limit/two slots/Windows locks -> contention,
// kill/release/orphan/signal -> signals, Windows PATH -> windows_cmd.
use std::{
    fs,
    path::PathBuf,
    process::Command,
    time::{Duration, Instant},
};
const BIN: &str = env!("CARGO_BIN_EXE_harness");
struct Slots(PathBuf);
impl Slots {
    fn new(name: &str) -> Self {
        let p = std::env::temp_dir().join(format!("슬롯 {} {name}", std::process::id()));
        fs::create_dir(&p).unwrap();
        Self(p)
    }
    fn cmd(&self) -> Command {
        let mut c = Command::new(BIN);
        c.arg("suite-slot")
            .env_remove("SUITE_SLOT_HELD")
            .env("SUITE_SLOT_DIR", &self.0)
            .env("SUITE_SLOTS", "1")
            .env("SUITE_SLOT_POLL", "0.02");
        c
    }
    fn run(&self, args: &[&str], code: i32) {
        let o = self.cmd().args(args).output().unwrap();
        assert_eq!(o.status.code(), Some(code), "{o:?}");
    }
}
impl Drop for Slots {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
#[test]
fn errors() {
    let s = Slots::new("errors");
    for a in [
        "",
        "--",
        "git",
        "--slots 0 -- git",
        "--slots 1.5 -- git",
        "--slots x -- git",
        "--wait-limit nan -- git",
    ] {
        s.run(&a.split_whitespace().collect::<Vec<_>>(), 64)
    }
    for k in ["SUITE_SLOTS", "SUITE_SLOT_POLL"] {
        assert_eq!(
            s.cmd()
                .env(k, "abc")
                .args(["--", "git"])
                .output()
                .unwrap()
                .status
                .code(),
            Some(64)
        )
    }
    s.run(&["--", "nonexistent-command-xyz"], 71);
    fs::write(s.0.join("file"), "").unwrap();
    assert_eq!(
        s.cmd()
            .env("SUITE_SLOT_DIR", s.0.join("file/sub"))
            .args(["--", "git"])
            .output()
            .unwrap()
            .status
            .code(),
        Some(71)
    );
}
#[test]
fn launch() {
    let s = Slots::new("launch");
    s.run(
        &[
            "--",
            BIN,
            "suite-slot",
            "--wait-limit",
            "0",
            "--",
            "git",
            "--version",
        ],
        0,
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        s.run(&["--", "sh", "-c", "exit 7"], 7);
        for (path, mask) in [(s.0.clone(), 0o777), (s.0.join("slot-0.lock"), 0o666)] {
            assert_eq!(
                fs::metadata(path).unwrap().permissions().mode() & mask,
                mask
            )
        }
    }
}
#[test]
fn contention() {
    let s = Slots::new("contention");
    let first = fs::File::create(s.0.join("slot-0.lock")).unwrap();
    first.lock().unwrap();
    s.run(&["--slots", "2", "--", "git", "--version"], 0);
    let second = fs::File::create(s.0.join("slot-1.lock")).unwrap();
    second.lock().unwrap();
    let marker = s.0.join("ran");
    s.run(
        &[
            "--slots",
            "2",
            "--wait-limit",
            "0.1",
            "--",
            "git",
            "init",
            marker.to_str().unwrap(),
        ],
        75,
    );
    assert!(!marker.exists());
    let mut c = s.cmd();
    c.args(["--wait-limit", "5", "--", "git", "--version"])
        .stderr(std::process::Stdio::piped());
    let mut child = c.spawn().unwrap();
    use std::io::BufRead;
    let mut line = String::new();
    std::io::BufReader::new(child.stderr.as_mut().unwrap())
        .read_line(&mut line)
        .unwrap();
    assert!(line.contains("waiting"));
    drop(first);
    assert!(child.wait().unwrap().success());
}
#[cfg(unix)]
#[test]
fn signals() {
    let s = Slots::new("signals");
    s.run(&["--", "sh", "-c", "kill -9 $$"], 137);
    let ready = s.0.join("ready");
    let mut holder = s
        .cmd()
        .args([
            "--",
            "sh",
            "-c",
            "touch \"$SUITE_SLOT_DIR/ready\"; exec sleep 1",
        ])
        .spawn()
        .unwrap();
    let start = Instant::now();
    while !ready.exists() {
        assert!(start.elapsed() < Duration::from_secs(5));
        std::thread::sleep(Duration::from_millis(10))
    }
    holder.kill().unwrap();
    holder.wait().unwrap();
    s.run(&["--wait-limit", "0", "--", "git", "--version"], 75);
    s.run(&["--wait-limit", "5", "--", "git", "--version"], 0);
}
#[cfg(windows)]
#[test]
fn windows_cmd() {
    let s = Slots::new("windows");
    fs::write(s.0.join("slot-tool"), "#!/bin/sh\n").unwrap();
    fs::write(s.0.join("slot-tool.cmd"), "@exit /b 7\r\n").unwrap();
    assert_eq!(
        s.cmd()
            .env("PATH", &s.0)
            .env("PATHEXT", ".EXE;.CMD")
            .args(["--", "slot-tool"])
            .output()
            .unwrap()
            .status
            .code(),
        Some(7)
    );
}
