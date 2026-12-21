use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::OnceLock,
    thread,
    time::{Duration, Instant, SystemTime},
};
const ME: &str = "3f6c1a2e-9b4d-4e7a-8c15-2d0b7e9f4a61";
const SID: &str = "97f9171c-956f-4a6b-b1ee-31db62ccb138";
const MADE: &str = "wks_00000000000000aa";
const EPIC: &str = "o/r#5";
fn hex(s: &str) -> String {
    s.bytes().map(|b| format!("{b:02x}")).collect()
}
fn parse(s: &str) -> Value {
    serde_json::from_str(s).unwrap()
}
fn put(p: &Path, v: impl AsRef<[u8]>) {
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, v).unwrap()
}
fn exe(name: &str) -> String {
    format!("{name}{}", env::consts::EXE_SUFFIX)
}
fn copy(src: &Path, p: &Path) {
    fs::copy(src, p).unwrap();
}
struct F(PathBuf);
impl Drop for F {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
impl F {
    fn new() -> Self {
        static CLI: OnceLock<PathBuf> = OnceLock::new();
        let cli = CLI.get_or_init(|| {
            let bin = env::current_exe()
                .unwrap()
                .with_file_name(exe(&format!("fake-cli-{}", std::process::id())));
            assert!(Command::new("rustc")
                .args(["--edition=2021", "tests/helpers/handoff_cli.rs", "-o"])
                .arg(&bin)
                .status()
                .unwrap()
                .success());
            bin
        });
        let f = Self(env::temp_dir().join(format!("하네스 시험 {}", getrandom::u64().unwrap())));
        fs::create_dir(&f.0).unwrap();
        fs::create_dir_all(f.0.join(".agents/native/bin")).unwrap();
        copy(Path::new(env!("CARGO_BIN_EXE_harness")), &f.bin());
        for n in ["gh", "paseo"] {
            copy(cli, &f.bin().with_file_name(exe(n)))
        }
        f.write("prompt", "이어서 진행해\n");
        f
    }
    fn bin(&self) -> PathBuf {
        self.0.join(".agents/native/bin").join(exe("harness"))
    }
    fn write(&self, p: &str, v: impl AsRef<[u8]>) {
        put(&self.0.join(p), v)
    }
    fn relay(&self, s: &str) -> PathBuf {
        self.0.join("_workspace/relay").join(s)
    }
    fn pause(&self) -> PathBuf {
        self.relay(&format!("pause/{ME}.json"))
    }
    fn cmd(&self) -> Command {
        let mut c = Command::new(self.bin());
        c.arg("session-handoff")
            .current_dir(&self.0)
            .env_clear()
            .env("PATH", self.bin().parent().unwrap())
            .env("PASEO_AGENT_ID", ME)
            .env("PASEO_CLI", self.bin().with_file_name(exe("paseo")))
            .env("PASEO_AGENT_CWD", "/work")
            .env("FAKE_ROOT", &self.0)
            .env("LC_ALL", "ko_KR.CP949")
            .env("PASEO_HOME", &self.0)
            .env("CLAUDE_CONFIG_DIR", &self.0)
            .env("CLAUDE_CODE_SESSION_ID", SID)
            .env("PI_SESSION_FILE", self.0.join("pi"))
            .stdin(Stdio::null());
        for k in ["SystemRoot", "TEMP", "TMP", "COMSPEC", "PATHEXT"] {
            if let Some(v) = env::var_os(k) {
                c.env(k, v);
            }
        }
        c
    }
    fn run(&self, a: &[&str], code: i32) -> (String, String) {
        check(self.cmd().args(a), code)
    }
    fn spawn(&self, extra: &[&str], code: i32) -> String {
        let (o, e) = check(self.cmd().args(SPAWN).args(extra), code);
        if code == 0 {
            assert_eq!(o, "next");
            if self.relay("retire").is_dir() {
                self.settled();
            }
        }
        e
    }
    fn settled(&self) -> String {
        let start = Instant::now();
        loop {
            let log =
                fs::read_to_string(self.relay(&format!("retire/{ME}.log"))).unwrap_or_default();
            if log.contains('\n') {
                return log;
            }
            assert!(
                start.elapsed() < Duration::from_secs(15),
                "{}",
                self.calls()
            );
            thread::sleep(Duration::from_millis(20));
        }
    }
    fn calls(&self) -> String {
        fs::read_to_string(self.0.join("calls")).unwrap_or_default()
    }
    fn names(&self) -> Vec<String> {
        self.calls()
            .lines()
            .map(|l| l.split('\0').next().unwrap().to_owned())
            .collect()
    }
    fn call(&self, name: &str) -> Vec<String> {
        self.calls()
            .lines()
            .find_map(|l| {
                let mut parts = l.split('\0');
                (parts.next() == Some(name)).then(|| parts.map(String::from).collect())
            })
            .unwrap_or_default()
    }
    fn value(&self, n: &str, k: &str) -> Option<String> {
        self.call(n)
            .windows(2)
            .find(|w| w[0] == k)
            .map(|w| w[1].clone())
    }
    fn labels(&self) -> Vec<String> {
        self.call("run")
            .windows(2)
            .filter(|w| w[0] == "--label")
            .map(|w| w[1].clone())
            .collect()
    }
    fn own(&self, v: Value) {
        self.write(
            "agents",
            json!([{"id":ME,"labels":{"relay-epic":v},"workspaceId":"home"}]).to_string(),
        )
    }
}
const SPAWN: [&str; 3] = ["spawn", "--prompt-file", "prompt"];
fn check(c: &mut Command, code: i32) -> (String, String) {
    let out = timed(
        c,
        Duration::from_secs(if cfg!(windows) { 120 } else { 30 }),
        |_pid| {
            #[cfg(windows)]
            let _ = Command::new("taskkill")
                .args(["/F", "/T", "/PID", &_pid.to_string()])
                .status();
        },
    )
    .unwrap_or_else(|| panic!("timeout {c:?}"));
    assert_eq!(out.status.code(), Some(code), "{c:?} {out:?}");
    (
        String::from_utf8(out.stdout).unwrap().trim().to_owned(),
        String::from_utf8(out.stderr).unwrap(),
    )
}
fn timed(
    c: &mut Command,
    timeout: Duration,
    kill_tree: impl FnOnce(u32),
) -> Option<std::process::Output> {
    let mut child = c
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let start = Instant::now();
    while child.try_wait().unwrap().is_none() {
        if start.elapsed() > timeout {
            kill_tree(child.id());
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        thread::sleep(Duration::from_millis(10));
    }
    Some(child.wait_with_output().unwrap())
}
#[test]
fn timeout_reports_failure_after_tree_cleanup() {
    let f = F::new();
    let mut killed = None;
    assert!(timed(
        Command::new(f.bin().with_file_name(exe("paseo")))
            .env_clear()
            .arg("sleep"),
        Duration::from_millis(100),
        |pid| killed = Some(pid)
    )
    .is_none());
    assert!(killed.is_some());
}

#[test]
fn usage_and_environment() {
    let f = F::new();
    for a in [
        &[][..],
        &["spawn"],
        &["spawn", "--prompt-file"],
        &["spawn", "--prompt-file", "missing"],
        &["context", "x"],
        &["context", "--agent"],
        &["context", "--agent", ME],
        &["context", "--json"],
        &["context", "--agent", ME, "--json", "extra"],
        &["paused", "x"],
        &["paused", "--honor", "x"],
        &["close", "x"],
        &["retire", "--agent", "bad"],
        &["retire", "--agent"],
        &["retire", "--agent", ME, "x"],
        &["retire", "--who", ME],
    ] {
        assert!(f.run(a, 64).0.is_empty())
    }
    for arg in ["--max-running", "--bogus"] {
        f.spawn(&[arg, "5"], 64);
    }
    for a in [&SPAWN[..], &["paused"], &["close"]] {
        check(f.cmd().args(a).env_remove("PASEO_AGENT_ID"), 69);
    }
    for a in [&SPAWN[..], &["close"], &["retire", "--agent", ME]] {
        check(f.cmd().args(a).env_remove("PASEO_CLI"), 69);
    }
    for prompt in ["   \n", "--mode bypass"] {
        f.write("prompt", prompt);
        f.spawn(&[], 64);
    }
    assert!(f.calls().is_empty());
}

const TRANSCRIPT: &str = r#"{"message":{"usage":{"input_tokens":1}}}
{"message":{"usage":{"input_tokens":2,"cache_read_input_tokens":100000,"cache_creation_input_tokens":500,"output_tokens":999}}}
{"message":{"usage":{"input_tokens":9}},"isSidechain":true}
{"message":{"usage":{"input_tokens":0}}}
not json"#;
#[test]
fn context_sources() {
    let f = F::new();
    let ask = |code| f.run(&["context"], code).0;
    assert_eq!(ask(3), "unknown");
    f.write("pi", "{}");
    assert_eq!(ask(3), "unknown");
    let claude = f.0.join(format!("projects/slug/{SID}.jsonl"));
    put(&claude, TRANSCRIPT);
    assert_eq!(ask(0), "100502");
    f.write("pi",r#"{"message":{"role":"assistant","usage":{"input":1}}}
{"message":{"role":"assistant","usage":{"input":3,"cacheRead":150000,"cacheWrite":700,"output":999,"totalTokens":1}}}
{"message":{"role":"toolResult","usage":{"input":900000}}}
{"usage":{"input":9}}
{"message":{"role":"assistant","usage":{"input":0}}}
invalid"#);
    for (older, expected) in [(&claude, "150703"), (&f.0.join("pi"), "100502")] {
        fs::File::options()
            .write(true)
            .open(older)
            .unwrap()
            .set_modified(
                SystemTime::UNIX_EPOCH
                    + Duration::from_secs(if expected == "150703" {
                        2000000
                    } else {
                        1000000
                    }),
            )
            .unwrap();
        assert_eq!(ask(0), expected);
    }
}

#[test]
fn agent_record_path_and_reasons() {
    let f = F::new();
    let ask = |id: &str, code| parse(&f.run(&["context", "--agent", id, "--json"], code).0);
    let rec = |id: &str, p: &str, s: &str| json!({"_source":"measured by `python3 -m json.tool ~/.paseo/agents/<cwd-slug>/<id>.json` on 2026-11-29 (Paseo 0.18.1; abridged)","id":id,"runtimeInfo":{"sessionId":null},"persistence":{"provider":p,"sessionId":s,"nativeHandle":s}});
    let sample = rec(ME, "claude", SID);
    assert!(
        regex::Regex::new(r"measured by `[^`]*~/\.paseo/agents/[^`]+` on \d{4}-\d{2}-\d{2}")
            .unwrap()
            .is_match(sample["_source"].as_str().unwrap())
    );
    let record = f.0.join(format!("agents/slug/{ME}.json"));
    assert_eq!(ask(ME, 3)["reason"], "no-record");
    for bad in [
        "{",
        "[]",
        &json!({"id":ME,"persistence":null}).to_string(),
        &json!({"id":ME,"persistence":{"provider":123}}).to_string(),
        &rec(SID, "claude", SID).to_string(),
    ] {
        put(&record, bad);
        assert_eq!(ask(ME, 3)["reason"], "no-record")
    }
    put(&record, rec(ME, "가제", SID).to_string());
    assert_eq!(
        ask(ME, 3),
        json!({"agentId":ME,"provider":"가제","tokens":null,"reason":"unsupported-provider"})
    );
    put(&record, rec(ME, "claude", SID).to_string());
    assert_eq!(ask(ME, 3)["reason"], "no-transcript");
    let transcript = f.0.join(format!("projects/slug/{SID}.jsonl"));
    put(&transcript, "{}");
    assert_eq!(ask(ME, 3)["reason"], "no-usage");
    put(&transcript, TRANSCRIPT);
    assert_eq!(
        ask(ME, 0),
        json!({"agentId":ME,"provider":"claude","tokens":100502,"reason":null})
    );
    f.write("agents/x.json", rec("../x", "claude", SID).to_string());
    assert_eq!(ask("../x", 3)["reason"], "no-record");
    f.write("projects/x.jsonl", TRANSCRIPT);
    put(&record, rec(ME, "claude", "../x").to_string());
    assert_eq!(ask(ME, 3)["reason"], "no-transcript");
}
fn marker(reason: &str) -> Value {
    json!({"agentId":ME,"version":1,"reason":reason,"note":"중지"})
}
#[test]
fn pause_uses_installed_root_even_with_decoy_cwd() {
    let f = F::new();
    let decoy = f.0.join("다른 경로");
    put(
        &decoy.join(format!("_workspace/relay/pause/{ME}.json")),
        marker("stop").to_string(),
    );
    let read = || check(f.cmd().current_dir(&decoy).arg("paused"), 0).0;
    assert_eq!(read(), "none");
    put(&f.pause(), marker("after-task").to_string());
    assert_eq!(read(), "pause after-task");
}
#[test]
fn pause_honor_and_order() {
    let f = F::new();
    let honor = ["paused", "--honor"];
    assert_eq!(f.run(&honor, 0).0, "none");
    assert!(!f.relay("pause").exists());
    f.write("prior", "[{}]");
    for reason in ["after-task", "stop"] {
        put(&f.pause(), marker(reason).to_string());
        let expected = format!("pause {reason}");
        assert_eq!(f.run(&["paused"], 0).0, expected);
        assert_eq!(f.run(&honor, 0).0, expected);
        assert_eq!(fs::read_dir(f.relay("pause")).unwrap().count(), 1);
        let before = fs::read_to_string(f.pause()).unwrap();
        let mut rec = parse(&before);
        chrono::DateTime::parse_from_rfc3339(rec["honoredAt"].take().as_str().unwrap()).unwrap();
        rec.as_object_mut().unwrap().remove("honoredAt");
        assert_eq!(rec, marker(reason));
        f.run(&honor, 0);
        assert_eq!(fs::read_to_string(f.pause()).unwrap(), before);
        assert!(f.spawn(&[], 77).contains(reason));
    }
    check(f.cmd().args(SPAWN).env_remove("PASEO_CLI"), 69);
    f.spawn(&["--epic", "invalid"], 64);
    for v in [json!(true), json!(2)] {
        let mut m = marker("stop");
        m["version"] = v;
        put(&f.pause(), m.to_string());
        assert_eq!(f.run(&honor, 0).0, "pause unreadable");
        f.spawn(&[], 77);
    }
    let mut foreign = marker("stop");
    foreign["agentId"] = json!(SID);
    for bad in [
        "{",
        "[]",
        &marker("later").to_string(),
        &foreign.to_string(),
    ] {
        put(&f.pause(), bad);
        let (o, e) = f.run(&honor, 0);
        assert_eq!(o, "pause unreadable");
        assert!(e.contains("하네스"));
        assert_eq!(fs::read_to_string(f.pause()).unwrap(), bad);
        f.spawn(&[], 77);
    }
    assert!(f.calls().is_empty());
    let f = F::new();
    for id in ["../x", "bad", "UPPER"] {
        assert_eq!(
            check(f.cmd().arg("paused").env("PASEO_AGENT_ID", id), 0).0,
            "pause unreadable"
        );
        check(f.cmd().args(SPAWN).env("PASEO_AGENT_ID", id), 77);
        check(f.cmd().arg("close").env("PASEO_AGENT_ID", id), 64);
    }
    put(&f.relay("pause"), "file");
    assert_eq!(f.run(&honor, 0).0, "pause unreadable");
    f.spawn(&[], 77);
    assert!(f.calls().is_empty());
}
#[test]
#[cfg(unix)]
fn pause_permissions() {
    use std::os::unix::fs::PermissionsExt;
    if unsafe { libc::geteuid() } == 0 {
        return;
    }
    for (file, mode) in [(true, 0), (false, 0), (false, 0o300), (false, 0o555)] {
        let f = F::new();
        let dir = f.relay("pause");
        fs::create_dir_all(&dir).unwrap();
        if mode != 0o300 {
            put(&f.pause(), marker("stop").to_string());
        }
        let path = if file { f.pause() } else { dir };
        fs::set_permissions(&path, fs::Permissions::from_mode(mode)).unwrap();
        let (code, state) = if mode == 0o555 {
            (74, "pause stop")
        } else {
            (0, "pause unreadable")
        };
        assert_eq!(f.run(&["paused", "--honor"], code).0, state);
        f.spawn(&[], 77);
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        if mode == 0o555 {
            assert_eq!(
                fs::read_to_string(f.pause()).unwrap(),
                marker("stop").to_string()
            )
        }
    }
}
#[test]
fn spawn_settings_detach_retire() {
    let f = F::new();
    f.write(
        "agents",
        r#"[{"id":"other","status":"running","labels":{"relay-epic":"bb"}}]"#,
    );
    assert_eq!(f.spawn(&["--title", "PKI 이어서"], 0), "");
    assert_eq!(
        f.names(),
        [
            "prior",
            "inspect",
            "providers",
            "agents",
            "run",
            "detach",
            "wait",
            "prior",
            "inspect",
            "archive"
        ]
    );
    assert_eq!(
        f.call("prior"),
        [
            "ls",
            "-a",
            "-g",
            "--label",
            &format!("handoff-from={ME}"),
            "--json"
        ]
    );
    assert_eq!(f.call("detach"), ["agent", "detach", "next"]);
    assert_eq!(f.call("archive"), ["archive", ME]);
    assert!(f.settled().contains("archived"));
    assert_eq!(f.labels(), [format!("handoff-from={ME}")]);
    for (k, v) in [
        ("--title", "PKI 이어서"),
        ("--cwd", "/work"),
        ("--mode", "auto"),
        ("--provider", "claude/m-1"),
        ("--thinking", "medium"),
    ] {
        assert_eq!(f.value("run", k).as_deref(), Some(v))
    }
    assert_eq!(f.call("run").last().unwrap(), "이어서 진행해");
    let f = F::new();
    f.write(
        "inspect",
        r#"{"Provider":"pi","Model":"m-1","Mode":"default"}"#,
    );
    f.spawn(&[], 0);
    assert_eq!(f.value("run", "--mode"), None);
    assert_eq!(f.value("run", "--provider").unwrap(), "pi/m-1");
}
#[test]
fn pre_open_refusals() {
    for (file, data, code) in [
        ("prior", r#"[{"id":"old"}]"#, 73),
        ("prior", r#"["not-an-agent"]"#, 71),
        ("prior.fail", "", 71),
        ("inspect.fail", "", 71),
        ("providers.fail", "", 71),
        ("providers", "bad", 71),
    ] {
        let f = F::new();
        f.write(file, data);
        let e = f.spawn(&["--epic", EPIC], code);
        if file == "inspect.fail" {
            assert!(e.contains("명령줄이 너무 깁니다"), "{e}")
        }
        assert!(
            f.call("run").is_empty()
                && f.call("workspaces").is_empty()
                && f.call("create").is_empty()
        );
    }
    let f = F::new();
    f.write(
        "inspect",
        b"{\"Provider\":\"claude\",\"Model\":\"\xff\",\"Mode\":\"auto\"}",
    );
    f.spawn(&[], 71);
}
#[test]
fn after_open_failures() {
    for recorded in [false, true] {
        let f = F::new();
        f.write("run", "bad");
        if !recorded {
            f.write("no-record", "")
        }
        let e = f.spawn(&["--epic", EPIC], 70);
        assert!(e.contains(MADE));
        assert!(
            e.contains(if recorded {
                "listed and detached"
            } else {
                "no successor is listed"
            }),
            "{e}"
        );
        assert_eq!(f.call("detach").is_empty(), !recorded);
        assert!(!f.relay("retire").exists());
    }
    let f = F::new();
    f.write("detach.fail", "");
    assert!(f.spawn(&[], 0).contains("not detached"));
    assert!(!f.relay("retire").exists());
    let f = F::new();
    put(&f.relay("retire"), "file");
    assert!(f.spawn(&[], 0).contains("retire"));
    assert!(f.call("wait").is_empty());
}
#[test]
fn epic_forms_and_encoding() {
    let forms = parse(include_str!(
        "../../integrations/relay-dashboard/tests/fixtures/repo-forms.json"
    ));
    for (group, code) in [("accept", 69), ("reject", 64)] {
        for repo in forms[group].as_array().unwrap() {
            check(
                F::new()
                    .cmd()
                    .args(SPAWN)
                    .args(["--epic", &format!("{}#1", repo.as_str().unwrap())])
                    .env_remove("PASEO_CLI"),
                code,
            );
        }
    }
    for bad in ["o/r#0", "o/r#01", "o/r", "o/r#-1", "o/r#1\n"] {
        F::new().spawn(&["--epic", bad], 64);
    }
    let cases = parse(include_str!(
        "../../integrations/relay-dashboard/tests/fixtures/epic-label-encoding.json"
    ));
    assert!(cases["cases"].as_array().unwrap().len() >= 3);
    for case in cases["cases"].as_array().unwrap() {
        let f = F::new();
        let epic = case["epic"].as_str().unwrap();
        let label = case["hex"].as_str().unwrap();
        if epic.is_ascii() {
            f.spawn(&["--epic", epic], 0);
        } else {
            f.own(json!(label));
            f.spawn(&[], 0);
            assert!(f.call("workspaces").is_empty());
        }
        assert_eq!(
            f.labels(),
            [format!("handoff-from={ME}"), format!("relay-epic={label}")]
        );
    }
}
#[test]
fn dashboard_spelling() {
    let ghe = "ghe.example.com/o/r#5";
    for (own, given, same) in [
        (ghe, EPIC, true),
        (ghe, "O/R#5", true),
        (ghe, "GHE.Example.com/o/r#5", true),
        ("O/R#5", EPIC, true),
        ("O/R#5", "GitHub.com/o/r#5", true),
        (ghe, "github.com/o/r#5", false),
        (ghe, "o/r#6", false),
        (ghe, "o/x#5", false),
        (ghe, "x/r#5", false),
        (ghe, "other.example.com/o/r#5", false),
        (EPIC, ghe, false),
    ] {
        let f = F::new();
        f.own(json!(hex(own)));
        f.write(
            "workspaces",
            r#"[{"workspaceId":"home","name":"proj #5 제목","cwd":"/work"}]"#,
        );
        let e = f.spawn(&["--epic", given], 0);
        let expected = if same {
            own
        } else {
            given.trim_start_matches("github.com/")
        };
        assert_eq!(f.labels()[1], format!("relay-epic={}", hex(expected)));
        if same {
            assert_eq!(e, "");
            assert_eq!(f.value("run", "--workspace"), None);
            assert!(f.call("gh").is_empty() && f.call("create").is_empty());
        } else {
            assert_eq!(f.value("run", "--workspace").unwrap(), MADE)
        }
    }
    for invalid in [
        json!("--mode=x"),
        json!("ff"),
        json!("7a7a"),
        json!("AB"),
        json!(7),
        Value::Null,
    ] {
        let f = F::new();
        f.own(invalid);
        assert_eq!(f.spawn(&["--epic", EPIC], 0), "");
        assert_eq!(f.labels()[1], format!("relay-epic={}", hex(EPIC)));
    }
}
#[test]
fn inherited_labels_and_workspace_order() {
    for bad in ["ZZ", "--mode=x", "not-hex"] {
        let f = F::new();
        f.own(json!(bad));
        assert!(!f.spawn(&[], 0).is_empty());
        assert_eq!(f.labels().len(), 1);
        assert!(f.call("workspaces").is_empty());
    }
    for label in ["ff", "abc", "7a7a"] {
        let f = F::new();
        f.own(json!(label));
        f.spawn(&[], 0);
        assert_eq!(f.labels()[1], format!("relay-epic={label}"));
        assert!(f.call("workspaces").is_empty());
    }
    let f = F::new();
    f.write("agents.fail", "");
    assert!(f.spawn(&[], 0).contains("relay-epic"));
    assert_eq!(f.labels().len(), 1);
    for pick in ["a", "b", MADE] {
        let f = F::new();
        let mut agents = vec![];
        let mut workspaces = vec![];
        for w in ["home", "lane", "wrong", "different", "number", "a", "b"] {
            let mut labels = json!({"relay-epic":hex(if w=="different"{"o/pki#5"}else{EPIC})});
            if w == "lane" {
                labels["relay-task"] = json!("T1")
            }
            agents.push(json!({"id":if w=="home"{ME}else{w},"labels":labels,"workspaceId":w,"created":if w=="a"{"1 hour ago"}else{"1 minute ago"}}));
            workspaces.push(json!({"workspaceId":w,"name":match w{"home"=>"main","number"=>"p #50",_=>"p #5"},"cwd":if w=="wrong"{"/wrong"}else{"/work"}}));
        }
        if pick == "b" {
            agents.swap(5, 6)
        } else if pick == MADE {
            agents.truncate(5)
        }
        f.write("agents", json!(agents).to_string());
        f.write("workspaces", json!(workspaces).to_string());
        f.spawn(&[], 0);
        assert_eq!(f.value("run", "--workspace").unwrap(), pick);
        assert_eq!(f.call("create").is_empty(), pick != MADE);
    }
}
#[test]
fn workspace_title_and_origin() {
    for (url, epic, project) in [
        ("https://github.com/O/R.git", EPIC, "app"),
        ("git@github.com:o/r.git", EPIC, "app"),
        (
            "git@ghe.example.com:o/r.git",
            "ghe.example.com/o/r#5",
            "app",
        ),
        ("https://other.com/o/r", EPIC, "r"),
    ] {
        let f = F::new();
        for name in [".hidden", "app", "z"] {
            f.write(
                &format!("project/{name}/.git/config"),
                format!("[remote \"origin\"]\n url = {url}\n"),
            );
        }
        f.write("project/a/.git", "gitdir: x");
        f.write(
            "project/aa/.git/config",
            "[remote \"origin\"]\n url = https://github.com/o/x.git",
        );
        f.spawn(&["--epic", epic], 0);
        assert_eq!(
            f.call("gh"),
            [
                "issue",
                "view",
                "5",
                "-R",
                epic.trim_end_matches("#5"),
                "--json",
                "title"
            ]
        );
        assert_eq!(
            f.value("create", "--title").unwrap(),
            format!("{project} #5 제목")
        );
        assert_eq!(f.value("run", "--workspace").unwrap(), MADE);
    }
    for (title, expected) in [
        (None, "r #5".to_owned()),
        (Some(String::new()), "r #5".into()),
        (
            Some("\t이어\x07달리기  　관제\n\x1b".into()),
            "r #5 이어 달리기 관제".into(),
        ),
        (Some("가".repeat(75)), format!("r #5 {}", "가".repeat(75))),
        (Some("가".repeat(76)), format!("r #5 {}…", "가".repeat(74))),
    ] {
        let f = F::new();
        if let Some(t) = title {
            f.write("gh", json!({"title":t}).to_string());
        } else {
            f.write("gh.fail", "");
        }
        f.spawn(&["--epic", EPIC], 0);
        assert_eq!(f.value("create", "--title").unwrap(), expected);
    }
}
#[test]
fn workspace_fallback() {
    for (file, data) in [
        ("workspaces.fail", ""),
        ("create.fail", ""),
        ("create", "bad"),
        ("create", r#"{"workspaceId":"wks_XYZ"}"#),
        ("create", "[]"),
        ("agents.fail", ""),
    ] {
        let f = F::new();
        f.write(file, data);
        let e = f.spawn(&["--epic", EPIC], 0);
        assert!(e.contains("workspace"), "{e}");
        assert_eq!(f.value("run", "--workspace"), None);
        assert_eq!(f.labels()[1], format!("relay-epic={}", hex(EPIC)));
    }
    let f = F::new();
    assert!(f.spawn(&["--epic", "o/-x#1"], 0).contains("workspace"));
    assert!(f.call("create").is_empty());
    assert_eq!(f.value("run", "--workspace"), None);
    let f = F::new();
    f.write("run.fail", "");
    assert!(f.spawn(&["--epic", EPIC], 70).contains(MADE));
    assert!(!f.relay("retire").exists());
}
#[test]
fn retire_rechecks() {
    for (file, data, code) in [
        ("prior", "[]", 0),
        ("prior.fail", "", 71),
        ("inspect.fail", "", 71),
        ("inspect", r#"{"Status":"running","Archived":false}"#, 0),
        ("inspect", r#"{"Status":"idle","Archived":true}"#, 0),
        ("wait.fail", "", 0),
        ("ok", "", 0),
    ] {
        let f = F::new();
        f.write("prior", "[{}]");
        f.write(file, data);
        let o = f.run(&["retire", "--agent", ME], code).0;
        assert_eq!(f.call("wait"), ["wait", ME, "--timeout", "3600"]);
        if file == "ok" {
            assert_eq!(f.names(), ["wait", "prior", "inspect", "archive"]);
            assert_eq!(f.call("archive"), ["archive", ME]);
            assert!(o.contains("archived"));
        } else {
            assert!(f.call("archive").is_empty());
            if code == 0 {
                assert!(o.contains("skipped"))
            }
            if file == "wait.fail" {
                assert_eq!(f.names(), ["wait"]);
            }
        }
    }
}
#[test]
fn close_end_of_chain() {
    for (case, code) in [
        ("missing", 65),
        ("unlabelled", 65),
        ("pending", 75),
        ("unreadable", 75),
        ("agents.fail", 71),
        ("ok", 0),
    ] {
        let f = F::new();
        if case != "missing" {
            f.own(json!(hex(EPIC)))
        }
        let pending = f.relay(&format!("pending/{ME}"));
        match case {
            "unlabelled" => f.write("agents", json!([{"id":ME,"labels":{}}]).to_string()),
            "pending" => put(&pending.join("record.json"), "{}"),
            "unreadable" => put(&pending, "file"),
            "agents.fail" => f.write("agents.fail", ""),
            _ => {}
        }
        f.run(&["close"], code);
        if code == 0 {
            assert!(f.settled().contains("archived"));
            assert_eq!(f.names(), ["agents", "wait", "inspect", "archive"]);
        } else {
            assert!(!f.relay("retire").exists());
            assert!(f.call("wait").is_empty() && f.call("archive").is_empty())
        }
    }
    for pending in [true, false] {
        let f = F::new();
        if pending {
            put(&f.relay(&format!("pending/{ME}/record.json")), "{}")
        } else {
            f.write("inspect", r#"{"Status":"running","Archived":false}"#)
        }
        assert!(f
            .run(&["retire", "--agent", ME, "--ended"], 0)
            .0
            .contains("skipped"));
        assert!(f.call("prior").is_empty() && f.call("archive").is_empty());
    }
}
#[test]
fn rotation_contract() {
    let skill = include_str!("../../skills/orchestrate/SKILL.md")
        .split_once("## Completed-task context rotation")
        .unwrap()
        .1
        .split("\n## ")
        .next()
        .unwrap();
    for phrase in ["At every completed task boundary, run `.agents/native/bin/harness session-handoff paused`","Only exit 0 with `none`, or exit 69, continues","ends the chain exactly like a user stop","write the progress log first, then run `.agents/native/bin/harness session-handoff paused --honor`","the same order when you receive the dashboard's immediate-stop phrase","77 (the dashboard paused this session","standing instruction points at an epic, pass `--epic [<host>/]<owner>/<repo>#<n>`","a GitHub Enterprise repository keeps its host"]{assert!(skill.contains(phrase),"{phrase}")}
    let survey = include_str!("../../skills/orchestrate/references/inflight-survey.md")
        .split_once("Wait and watch")
        .unwrap()
        .1;
    assert!(survey.contains("On every check — the arm and every wake — run `.agents/native/bin/harness session-handoff paused`"));
    assert!(
        survey.contains("judge it by the rule in orchestrate 「Completed-task context rotation」")
    );
}
