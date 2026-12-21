//! Subprocess contracts from gate-reminder_test.py and bench.py::verify.
use serde_json::{json, Value};
use std::{
    env, fs,
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const BIN: &str = env!("CARGO_BIN_EXE_harness");
const RECORD: &str = "--record";
const CHECK: &str = "--check";

struct Fixture(PathBuf);
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
impl Fixture {
    fn new() -> Self {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = env::temp_dir().join(format!(
            "gate 한글 {}-{stamp}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
    fn state(&self) -> PathBuf {
        self.0.join("_workspace/.gate-reminder/pilot")
    }
    fn assert_state(&self, state: &str) {
        assert_eq!(fs::read(self.state()).unwrap(), state.as_bytes());
    }
    fn invoke(&self, cmd: &mut Command, input: &str, code: i32) {
        let mut child = cmd
            .current_dir(&self.0)
            .env("CLAUDE_PROJECT_DIR", &self.0)
            .env("LC_ALL", "C")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let write = child.stdin.take().unwrap().write_all(input.as_bytes());
        let out = child.wait_with_output().unwrap();
        if let Err(error) = write {
            // A missing executable makes the shell guard exit before reading stdin.
            assert_eq!(error.kind(), std::io::ErrorKind::BrokenPipe);
        }
        assert_eq!(out.status.code(), Some(code), "{input}: {out:?}");
        assert!(out.stdout.is_empty());
        if code == 2 {
            let msg = String::from_utf8(out.stderr).unwrap();
            assert!(msg.contains("gate-reminder") && msg.contains("orchestrate"));
        } else {
            assert!(out.stderr.is_empty(), "{out:?}");
        }
    }
    fn run(&self, mode: &str, input: &str, code: i32) {
        self.invoke(Command::new(BIN).args(["gate-reminder", mode]), input, code)
    }
    fn arm(&self) {
        self.run(RECORD, &diagnosis(), 0);
        self.assert_state("diag");
    }
}
fn event(tool: &str, input: Value) -> String {
    json!({"session_id":"pilot","tool_name":tool,"tool_input":input}).to_string()
}
fn diagnosis() -> String {
    event(
        "Bash",
        json!({"command":"kubectl get pods # 상태 확인 — 진단"}),
    )
}
fn edit() -> String {
    event("Edit", json!({"file_path":"src/한글 파일.py"}))
}

#[test]
fn diagnostics() {
    for cmd in [
        "argocd app get live-editor",
        "docker logs api-1",
        "journalctl -u kubelet",
        "helm status web",
    ] {
        let f = Fixture::new();
        f.run(RECORD, &event("Bash", json!({"command":cmd})), 0);
        f.assert_state("diag");
    }
}

#[test]
fn cleanup_and_patch_move() {
    let f = Fixture::new();
    let state = f.state();
    let dir = state.parent().unwrap();
    fs::create_dir_all(dir).unwrap();
    fs::write(dir.join("fresh"), b"diag").unwrap();
    let old = dir.join("old");
    fs::write(&old, b"diag").unwrap();
    fs::File::options()
        .write(true)
        .open(&old)
        .unwrap()
        .set_modified(SystemTime::now() - Duration::from_secs(8 * 86400))
        .unwrap();
    f.run(CHECK, &edit(), 0);
    for raw in [
        "",
        "not json",
        "{not json",
        &event("Bash", json!({"command":"echo kubectlX"})),
        &event("Bash", json!({"command":"ls -la && git status"})),
    ] {
        f.run(RECORD, raw, 0);
        assert!(!state.exists());
    }
    f.arm();
    assert!(!old.exists());
    for raw in [
        "{",
        "{}",
        r#"{"tool_name":"Edit","tool_input":{"file_path":"/x.py"}}"#,
    ] {
        f.run(CHECK, raw, 0);
        f.assert_state("diag");
    }
    for raw in [
        event(
            "Write",
            json!({"file_path":"/repo/_workspace/job/phase1_report.md"}),
        ),
        event("Write", json!({"file_path":"/tmp/scratch"})),
        event("Write", json!({"file_path":"/private/tmp/a"})),
        event(
            "NotebookEdit",
            json!({"notebook_path":r"C:\한 글\_workspace\a.ipynb"}),
        ),
        event(
            "apply_patch",
            json!({"command":"*** Add File: _workspace/a\r\n*** Delete File: /tmp/b"}),
        ),
        event(
            "apply_patch",
            json!({"command":"*** Begin Patch\n*** Add File: _workspace/job/report.md\n+report\n*** End Patch\n"}),
        ),
    ] {
        f.run(CHECK, &raw, 0);
        f.assert_state("diag");
    }
    f.run(
        CHECK,
        &event(
            "apply_patch",
            json!({"command":"*** Update File: _workspace/a\n*** Move to: src/b"}),
        ),
        2,
    );
    f.run(CHECK, &edit(), 0);
    f.run(RECORD, &diagnosis(), 0);
    f.run(CHECK, &edit(), 0);
    f.assert_state("reminded");
    assert_eq!(fs::read(dir.join("fresh")).unwrap(), b"diag");
    assert_eq!(fs::read_dir(dir).unwrap().count(), 2);
}

#[test]
fn product_edits_block_once() {
    for raw in [
        edit(),
        event(
            "apply_patch",
            json!({"command":"*** Begin Patch\n*** Update File: src/app.py\n@@\n-old\n+new\n*** End Patch\n"}),
        ),
        event(
            "apply_patch",
            json!({"command":"*** Begin Patch\n*** Add File: _workspace/job/report.md\n+report\n*** Update File: src/app.py\n@@\n-old\n+new\n*** End Patch\n"}),
        ),
    ] {
        let f = Fixture::new();
        f.arm();
        f.run(CHECK, &raw, 2);
        f.assert_state("reminded");
        f.run(CHECK, &raw, 0);
    }
}

#[test]
fn registered_launchers() {
    let claude: Value =
        serde_json::from_str(include_str!("../../../.claude/settings.json")).unwrap();
    let codex: Value = toml::from_str(include_str!("../../../.codex/config.toml")).unwrap();
    for config in [claude, codex] {
        let f = Fixture::new();
        let invoke = |event: &str, input: &str, code: i32| {
            let cmds: Vec<_> = config["hooks"][event]
                .as_array()
                .unwrap()
                .iter()
                .flat_map(|g| g["hooks"].as_array().unwrap())
                .filter_map(|h| h["command"].as_str())
                .filter(|cmd| cmd.contains("gate-reminder"))
                .collect();
            assert_eq!(cmds.len(), 1);
            f.invoke(Command::new("sh").args(["-c", cmds[0]]), input, code);
        };
        let dir = f.0.join(".agents/native/bin");
        fs::create_dir_all(&dir).unwrap();
        let binary = dir.join(format!("harness{}", env::consts::EXE_SUFFIX));
        fs::copy(BIN, &binary).unwrap();
        invoke("PostToolUse", &diagnosis(), 0);
        f.assert_state("diag");
        let offline = dir.join("offline");
        fs::rename(&binary, &offline).unwrap();
        invoke("PreToolUse", &edit(), 0);
        f.assert_state("diag");
        fs::rename(&offline, &binary).unwrap();
        invoke("PreToolUse", &edit(), 2);
        invoke("PreToolUse", &edit(), 0);
        f.assert_state("reminded");
    }
}

#[test]
#[ignore = "process benchmark; use --release"]
fn benchmark() {
    let n: usize = env::var("HARNESS_RUNS")
        .unwrap_or_else(|_| "31".into())
        .parse()
        .unwrap();
    assert!(n > 0);
    println!("case,engine,n,median_ms,p95_ms");
    for (label, mode, input, expected) in [
        (
            "plain",
            RECORD,
            event("Bash", json!({"command":"git status"})),
            None,
        ),
        ("diagnosis", RECORD, diagnosis(), Some("diag")),
        ("unarmed", CHECK, edit(), None),
        ("block", CHECK, edit(), Some("reminded")),
    ] {
        let mut times = Vec::new();
        for i in 0..=n {
            let f = Fixture::new();
            let armed = expected == Some("reminded");
            if armed {
                f.arm();
            }
            let start = std::time::Instant::now();
            f.run(mode, &input, if armed { 2 } else { 0 });
            let elapsed = start.elapsed().as_secs_f64() * 1000.;
            if let Some(state) = expected {
                f.assert_state(state)
            } else {
                assert!(!f.state().exists())
            }
            if i > 0 {
                times.push(elapsed);
            }
        }
        times.sort_by(f64::total_cmp);
        let median = (times[(n - 1) / 2] + times[n / 2]) / 2.;
        let p95 = times[n - n / 20 - 1];
        println!("{label},rust,{n},{median:.2},{p95:.2}");
    }
}
