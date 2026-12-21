//! R18/R21: verify both sides of the gate, including the checked executable.
use serde_json::Value;
use std::fs;
use std::path::Path;

fn launcher(root: &str, mode: &str) -> String {
    format!(
        r#"f="{root}/.agents/native/bin/harness"; [ -x "$f" ] || f="$f.exe"; [ -x "$f" ] || exit 0; exec "$f" gate-reminder --{mode}"#
    )
}

fn registered(config: &Value, root: &str, event: &str, matcher: &str, mode: &str) -> bool {
    let expected = launcher(root, mode);
    let mut found = vec![];
    for entry in config["hooks"][event].as_array().into_iter().flatten() {
        for handler in entry["hooks"].as_array().into_iter().flatten() {
            if handler["command"]
                .as_str()
                .is_some_and(|s| s.contains("gate-reminder"))
            {
                found.push((&entry["matcher"], &handler["type"], &handler["command"]));
            }
        }
    }
    matches!(found.as_slice(), [(m,t,c)] if *m == matcher && *t == "command" && *c == expected.as_str())
}

#[test]
fn registrations() {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let claude: Value =
        serde_json::from_str(&fs::read_to_string(repo.join(".claude/settings.json")).unwrap())
            .unwrap();
    let codex: Value =
        toml::from_str(&fs::read_to_string(repo.join(".codex/config.toml")).unwrap()).unwrap();
    for (config, root, pre, post) in [
        (
            claude,
            "$CLAUDE_PROJECT_DIR",
            "Edit|Write|MultiEdit|NotebookEdit",
            "Bash",
        ),
        (
            codex,
            "$PWD",
            "Edit|Write|MultiEdit|NotebookEdit|apply_patch",
            "Bash|shell|local_shell",
        ),
    ] {
        for (event, matcher, mode) in [
            ("PreToolUse", pre, "check"),
            ("PostToolUse", post, "record"),
        ] {
            assert!(
                registered(&config, root, event, matcher, mode),
                "{root} {event}"
            );
            let raw = config.to_string();
            for (before, after) in [
                (matcher, "NoSuchTool"),
                ("--check", "--record"),
                ("--record", "--check"),
                (r#"[ -x \"$f\" ] || exit 0; "#, ""),
                (r#"exec \"$f\""#, "exec other"),
            ] {
                if before.starts_with("--") && !before.ends_with(mode) {
                    continue;
                }
                let edited = serde_json::from_str(&raw.replace(before, after)).unwrap();
                assert!(
                    !registered(&edited, root, event, matcher, mode),
                    "{root} {event} {before}"
                );
            }
        }
    }
}
