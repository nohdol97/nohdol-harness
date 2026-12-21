use std::{
    env, fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};
const BIN: &str = env!("CARGO_BIN_EXE_harness");
#[test]
fn statusline() {
    for (input, expected) in [
        ("bad", "[claude]"),
        ("[]", "[claude]"),
        (
            r#"{"context_window":{"used_percentage":null}}"#,
            "[claude] ░░░░░░░░░░ 0% · 0k/0k ctx",
        ),
        (
            r#"{"model":{"display_name":"한글"},"context_window":{"used_percentage":79.9,"total_input_tokens":1234,"context_window_size":200000}}"#,
            "[한글] ▓▓▓▓▓▓▓░░░ 79% · 1k/200k ctx",
        ),
        (
            r#"{"context_window":{"used_percentage":80}}"#,
            "[claude] ▓▓▓▓▓▓▓▓░░ 80% ⚠ · 0k/0k ctx",
        ),
    ] {
        let mut p = Command::new(BIN)
            .arg("statusline")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        p.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
        let out = p.wait_with_output().unwrap();
        assert!(out.status.success());
        assert_eq!(String::from_utf8(out.stdout).unwrap().trim(), expected);
    }
}
#[test]
fn memory_index() {
    let config = env::temp_dir().join(format!("한 글-index-{}", std::process::id()));
    fs::create_dir(&config).unwrap();
    let root = config.join("my_harness.v2");
    let repo = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap();
    for path in [&root as &Path, repo] {
        let run = || {
            let mut c = Command::new(BIN);
            c.arg("memory-index")
                .env("CLAUDE_CONFIG_DIR", &config)
                .current_dir(env::temp_dir());
            if path != repo {
                c.arg("--root").arg(path.join("sub").join(".."));
            }
            let o = c.output().unwrap();
            assert!(o.status.success() && o.stderr.is_empty());
            String::from_utf8(o.stdout).unwrap()
        };
        assert_eq!(run(), "");
        let slug = regex::Regex::new("[^A-Za-z0-9]")
            .unwrap()
            .replace_all(path.to_str().unwrap(), "-")
            .into_owned();
        let dir = config.join("projects").join(slug).join("memory");
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("MEMORY.md");
        for (data, text) in [
            ("교훈 — 상황".as_bytes(), "교훈 — 상황"),
            (b"\xff bad\n- [ok](ok.md)\n", "� bad\n- [ok](ok.md)"),
        ] {
            fs::write(&file, data).unwrap();
            assert_eq!(
                run(),
                format!("§8 lesson index: {}\n{text}\n", file.display())
            );
        }
    }
    fs::remove_dir_all(config).unwrap();
}

#[test]
fn session_commands() {
    use serde_json::Value;
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let claude: Value =
        serde_json::from_slice(&fs::read(repo.join(".claude/settings.json")).unwrap()).unwrap();
    let codex: Value =
        toml::from_str(&fs::read_to_string(repo.join(".codex/config.toml")).unwrap()).unwrap();
    for (config, root) in [(claude, "$CLAUDE_PROJECT_DIR"), (codex, "$PWD")] {
        let groups = config["hooks"]["SessionStart"].as_array().unwrap();
        for name in ["agentsview-daemon", "worklog-reminder"] {
            let expected = format!(
                r#"f="{root}/.agents/native/bin/harness"; [ -x "$f" ] || f="$f.exe"; [ -x "$f" ] || exit 0; exec "$f" {name}"#
            );
            assert_eq!(
                groups
                    .iter()
                    .filter(|g| g["matcher"] == "startup|resume|clear")
                    .flat_map(|g| g["hooks"].as_array().unwrap())
                    .filter(|h| h["type"] == "command" && h["command"] == expected)
                    .count(),
                1
            );
        }
    }
}
