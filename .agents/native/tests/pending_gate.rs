use serde_json::Value;
use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
    time::{Duration, SystemTime},
};
const ME: &str = "ea56aab1-9819-4e9c-b5ef-3b0628d97861";
const ASK: &str = r#"{"tool_name":"AskUserQuestion"}"#;

fn check(root: &Path, agent: Option<&str>, input: &str, shim: Option<&str>, block: bool) {
    let mut cmd = if let Some(sh) = shim {
        let mut c = Command::new("sh");
        c.args(["-c", sh]);
        c
    } else {
        let mut c = Command::new(env!("CARGO_BIN_EXE_harness"));
        c.arg("pending-gate");
        c
    };
    cmd.env_remove("PASEO_AGENT_ID")
        .env("CLAUDE_PROJECT_DIR", root);
    if let Some(id) = agent {
        cmd.env("PASEO_AGENT_ID", id);
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    assert_eq!(
        out.status.code(),
        Some(if block { 2 } else { 0 }),
        "{out:?}"
    );
    let err = String::from_utf8(out.stderr).unwrap();
    if block {
        assert!(
            err.contains(".agents/native/bin/harness relay-pending add")
                && err.contains("plain chat")
        )
    } else {
        assert!(err.is_empty())
    }
}
#[test]
fn pending_lifecycle() {
    let root = std::env::temp_dir().join(format!(
        "질문 게이트 {} {:?}",
        std::process::id(),
        SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir(&root).unwrap();
    let pending = root.join("_workspace/relay/pending");
    let own = pending.join(ME);
    let gate = |blocked| check(&root, Some(ME), ASK, None, blocked);
    gate(true);
    for id in [
        None,
        Some(""),
        Some("invalid"),
        Some(&ME.to_uppercase()),
        Some(&format!("{ME}0")),
        Some(&format!("../{ME}")),
    ] {
        check(&root, id, ASK, None, false)
    }
    for raw in [
        "",
        "{bad",
        "[]",
        "null",
        r#"{"tool_name":"Bash"}"#,
        r#"{"tool_name":"AskUserQuestion","agent_id":"sub"}"#,
    ] {
        check(&root, Some(ME), raw, None, false)
    }
    for raw in [
        r#"{"tool_name":"AskUserQuestion","agent_id":""}"#,
        r#"{"tool_name":"AskUserQuestion","agent_id":null}"#,
    ] {
        check(&root, Some(ME), raw, None, true)
    }
    let peer = pending.join(ME.replace("ea56", "aaaa"));
    fs::create_dir_all(&peer).unwrap();
    fs::write(peer.join("0123456789ab.json"), "{}").unwrap();
    fs::create_dir_all(&own).unwrap();
    for file in [
        ".abc123.tmp",
        "notes.json",
        "0123456789ab.json.bak",
        "ABCDEF012345.json",
    ] {
        fs::write(own.join(file), "{}").unwrap()
    }
    gate(true);
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let config: Value =
        serde_json::from_str(&fs::read_to_string(repo.join(".claude/settings.json")).unwrap())
            .unwrap();
    let entry = config["hooks"]["PreToolUse"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["matcher"] == "AskUserQuestion")
        .unwrap();
    let sh = entry["hooks"][0]["command"].as_str().unwrap();
    let bin = root.join(".agents/native/bin");
    fs::create_dir_all(&bin).unwrap();
    check(&root, Some(ME), ASK, Some(sh), false);
    fs::copy(
        env!("CARGO_BIN_EXE_harness"),
        bin.join(format!("harness{}", std::env::consts::EXE_SUFFIX)),
    )
    .unwrap();
    check(&root, Some(ME), ASK, Some(sh), true);
    let file = own.join("0123456789ab.json");
    fs::write(&file, "{}").unwrap();
    check(&root, Some(ME), ASK, Some(sh), false);
    for (age, block) in [
        (1860, true),
        (1740, false),
        (-600, true),
        (-30, false),
        (2400, true),
        (0, false),
    ] {
        let time =
            SystemTime::now() + Duration::from_secs(600) - Duration::from_secs((age + 600) as u64);
        fs::File::options()
            .write(true)
            .open(&file)
            .unwrap()
            .set_modified(time)
            .unwrap();
        gate(block);
    }
    fs::remove_file(file).unwrap();
    gate(true);
    fs::remove_dir_all(&own).unwrap();
    fs::write(&own, "not a directory").unwrap();
    gate(false);
    fs::remove_dir_all(root).unwrap();
}
#[test]
fn carrier() {
    let policy = include_str!("../../../AGENTS.md")
        .split("0. **Autonomous execution")
        .nth(1)
        .unwrap()
        .split("1. **Spec first")
        .next()
        .unwrap();
    for rule in [
        "In a Paseo main thread, run `.agents/native/bin/harness relay-pending add`",
        "before any such ask or §3 confirmation",
        "if it fails, ask anyway",
        "subagents never write records",
    ] {
        assert!(policy.contains(rule))
    }
}

#[test]
fn native_gate_registrations() {
    let claude: Value =
        serde_json::from_str(include_str!("../../../.claude/settings.json")).unwrap();
    let codex: Value = toml::from_str(include_str!("../../../.codex/config.toml")).unwrap();
    for (config, root, tool, gate) in [
        (
            &claude,
            "$CLAUDE_PROJECT_DIR",
            "AskUserQuestion",
            "pending-gate",
        ),
        (&claude, "$CLAUDE_PROJECT_DIR", "Agent", "tier-gate"),
        (&codex, "$PWD", "Agent|Task|spawn_agent", "tier-gate"),
    ] {
        let expected = format!(
            r#"f="{root}/.agents/native/bin/harness"; [ -x "$f" ] || f="$f.exe"; [ -x "$f" ] || exit 0; exec "$f" {gate}"#
        );
        let mut found = vec![];
        for entry in config["hooks"]["PreToolUse"].as_array().unwrap() {
            for hook in entry["hooks"].as_array().unwrap() {
                if hook["command"].as_str().unwrap().contains(gate) {
                    found.push((&entry["matcher"], &hook["type"], &hook["command"]));
                }
            }
        }
        assert!(
            matches!(found.as_slice(),[(m,t,c)] if *m==tool && *t=="command" && *c==expected.as_str()),
            "{found:?}"
        );
    }
}

#[test]
fn writer_controls_gate() {
    let root = std::env::temp_dir().join(format!("대기 기록 {}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let file = root.join("질문 파일.json");
    fs::write(&file, r#"{"kind":"question","epic":null,"task":null,"what":"질문","why":"확인","options":[{"id":"a","label":"진행","suggested":true}],"freeText":true}"#).unwrap();
    let run = |args: &[&str]| {
        let out = Command::new(env!("CARGO_BIN_EXE_harness"))
            .arg("relay-pending")
            .args(args)
            .env("CLAUDE_PROJECT_DIR", &root)
            .env("PASEO_AGENT_ID", ME)
            .current_dir(&root)
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    };
    let gate = |block| check(&root, Some(ME), ASK, None, block);
    gate(true);
    let added = run(&["add", "질문 파일.json"]);
    let id = added.split_whitespace().next().unwrap();
    gate(false);
    let updated = run(&["update", id, "질문 파일.json"]);
    run(&["check", id, updated.split_whitespace().nth(1).unwrap()]);
    gate(false);
    run(&["resolve", id]);
    gate(true);
    fs::remove_dir_all(root).unwrap();
}
