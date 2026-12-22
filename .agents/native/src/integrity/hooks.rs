use super::Report;
use std::{fs, path::Path};

#[cfg(test)]
mod tests {
    use super::super::fixture;
    use super::*;

    fn errors(root: &Path) -> String {
        let mut r = Report::default();
        check(root, &mut r);
        r.failures.join("\n")
    }

    #[test]
    fn live_and_mutated_registrations() {
        let f = fixture();
        let mut live = Report::default();
        check(&f.root, &mut live);
        assert!(live.failures.is_empty(), "{:?}", live.failures);
        assert_eq!(live.passes.len(), 6);
        assert_eq!(
            live.passes
                .iter()
                .filter(|s| s.as_str() == "R21 Claude hooks gate-reminder")
                .count(),
            2
        );
        for (file, mutations) in [
            (
                ".codex/config.toml",
                &[
                    ("hooks = true", "codex_hooks = true", "codex_hooks"),
                    ("65536", "32768", "65536"),
                    ("SessionStart", "SessionGone", "SessionStart"),
                    ("session-start", "session-gone", "SessionStart"),
                    ("-eq 64", "-eq 1", "SessionStart"),
                    ("type = \"command\"", "type = \"other\"", "PreToolUse"),
                    ("apply_patch", "NoSuchTool", "matcher"),
                    ("|spawn_agent", "", "spawn_agent"),
                    (
                        "tier-gate",
                        "worklog-reminder",
                        "PreToolUse command missing contract: tier-gate",
                    ),
                    (
                        "gate-reminder --check",
                        "gate-reminder --record",
                        "PreToolUse",
                    ),
                ][..],
            ),
            (
                ".claude/settings.json",
                &[
                    (
                        "tier-gate",
                        "agentsview-daemon",
                        "R21 Claude hooks tier-gate",
                    ),
                    (
                        "pending-gate",
                        "tier-gate",
                        "not registered under PreToolUse",
                    ),
                    (
                        "AskUserQuestion",
                        "AskUser",
                        "PreToolUse matcher missing: AskUserQuestion",
                    ),
                    ("Agent", "NoSuchTool", "PreToolUse matcher missing: Agent"),
                    (
                        " --check",
                        "",
                        "PreToolUse command missing contract: gate-reminder + --check",
                    ),
                    (
                        "Edit|Write|MultiEdit|NotebookEdit",
                        "Agent",
                        "gate-reminder: PreToolUse matcher missing",
                    ),
                ][..],
            ),
        ] {
            let path = f.root.join(file);
            let original = fs::read_to_string(&path).unwrap();
            if file.ends_with("json") {
                let edits = "Edit|Write|MultiEdit|NotebookEdit";
                fs::write(
                    &path,
                    original
                        .replace(edits, "TEMP")
                        .replace("Agent", edits)
                        .replace("TEMP", "Agent"),
                )
                .unwrap();
                let diagnostics = errors(&f.root);
                assert!(diagnostics.contains("tier-gate: PreToolUse matcher missing"));
                assert!(diagnostics.contains("gate-reminder: PreToolUse matcher missing"));
            }
            for &(before, after, expected) in mutations {
                fs::write(&path, original.replace(before, after)).unwrap();
                let actual = errors(&f.root);
                assert!(actual.contains(expected), "{file} {before}: {actual}");
            }
            let guard = r#"[ -x \"$f\" ] || exit 0; "#;
            assert_eq!(
                original.matches(guard).count(),
                if file.ends_with("toml") { 4 } else { 5 }
            );
            for (start, _) in original.match_indices(guard) {
                let mut edited = original.clone();
                edited.replace_range(start..start + guard.len(), "");
                fs::write(&path, edited).unwrap();
                assert!(errors(&f.root).contains("existence guard"));
            }
            fs::write(&path, original.replace(r#"exec \"$f\""#, "exec other")).unwrap();
            assert!(errors(&f.root).contains("existence guard"));
            fs::write(&path, original).unwrap();
        }
        fs::write(f.root.join(".codex/hooks.json"), "{}").unwrap();
        assert!(errors(&f.root).contains("hooks.json"));
    }

    #[test]
    fn schema_drift() {
        for changed in [
            ("other", "agent_type", "message", false),
            ("spawn_agent", "wrong", "message", false),
            ("spawn_agent", "agent_type", "wrong", false),
        ] {
            let mut schema = crate::tier_gate::TOOL_SCHEMA.to_vec();
            *schema.iter_mut().find(|t| t.0 == "spawn_agent").unwrap() = changed;
            assert!(!valid_schema(&schema));
        }
    }
}

use serde_json::Value;

const CODEX: &str = "R18 Codex config";
const CLAUDE: &str = "R21 Claude hooks";

// Keep expected matcher sets independent of the gate implementation.
fn valid_schema(actual: &[(&str, &str, &str, bool)]) -> bool {
    let expected = [
        ("Agent", "subagent_type", "prompt", true),
        ("Task", "subagent_type", "prompt", true),
        ("spawn_agent", "agent_type", "message", false),
    ];
    actual.len() == expected.len() && expected.iter().all(|row| actual.contains(row))
}

pub(super) fn check(root: &Path, r: &mut Report) {
    if root.join(".codex/hooks.json").is_file() {
        r.fail(
            CODEX,
            ".codex/hooks.json is a parallel source; keep hooks inline in config.toml",
        );
    } else {
        match fs::read_to_string(root.join(".codex/config.toml"))
            .map_err(|e| e.to_string())
            .and_then(|s| toml::from_str::<Value>(&s).map_err(|e| e.to_string()))
        {
            Ok(data) => codex(&data, r),
            Err(e) => r.fail(
                CODEX,
                format!(".codex/config.toml missing or invalid TOML: {e}"),
            ),
        }
    }
    match fs::read_to_string(root.join(".claude/settings.json"))
        .map_err(|e| e.to_string())
        .and_then(|s| serde_json::from_str::<Value>(&s).map_err(|e| e.to_string()))
    {
        Ok(data) if data["hooks"].is_object() => registrations(&data["hooks"], CLAUDE, r),
        Ok(_) => r.fail(CLAUDE, "no 'hooks' object"),
        Err(e) => r.fail(
            CLAUDE,
            format!(".claude/settings.json missing or invalid JSON: {e}"),
        ),
    }
}

fn codex(data: &Value, r: &mut Report) {
    let before = r.failures.len();
    if data["features"].get("codex_hooks").is_some() {
        r.fail(CODEX, "deprecated features.codex_hooks present");
    }
    if data["features"]["hooks"] != true {
        r.fail(CODEX, "features.hooks must be true");
    }
    if data["project_doc_max_bytes"] != 65536 {
        r.fail(CODEX, "project_doc_max_bytes must be 65536");
    }
    if !valid_schema(crate::tier_gate::TOOL_SCHEMA) {
        r.fail(CODEX,"tier_gate.rs schema mismatch: Agent/Task: subagent_type, prompt; spawn_agent: agent_type, message");
    }
    registrations(&data["hooks"], CODEX, r);
    if before == r.failures.len() {
        r.pass(CODEX);
    }
}

fn registrations(hooks: &Value, host: &str, r: &mut Report) {
    let claude = host == CLAUDE;
    let base = if claude {
        "$CLAUDE_PROJECT_DIR"
    } else {
        "$PWD"
    };
    let prefix = format!(
        r#"f="{base}/.agents/native/bin/harness"; [ -x "$f" ] || f="$f.exe"; [ -x "$f" ] || exit 0; "#
    );
    for event in ["SessionStart", "PreToolUse", "PostToolUse"] {
        let required: &[(&str, &str)] = match (event, claude) {
            ("SessionStart", _) => &[("startup|resume|clear", "session-start")],
            ("PreToolUse", true) => &[
                ("Edit|Write|MultiEdit|NotebookEdit", "gate-reminder --check"),
                ("Agent", "tier-gate"),
                ("AskUserQuestion", "pending-gate"),
            ],
            ("PreToolUse", false) => &[
                ("apply_patch", "gate-reminder --check"),
                ("Agent|Task|spawn_agent", "tier-gate"),
            ],
            (_, true) => &[("Bash", "gate-reminder --record")],
            (_, false) => &[("Bash|shell|local_shell", "gate-reminder --record")],
        };
        let mut pairs = vec![];
        for entry in hooks[event].as_array().into_iter().flatten() {
            let tokens = entry["matcher"]
                .as_str()
                .unwrap_or_default()
                .split('|')
                .collect::<Vec<_>>();
            let Some(handlers) = entry["hooks"].as_array().filter(|a| !a.is_empty()) else {
                r.fail(host, format!("{event} missing handlers"));
                continue;
            };
            for handler in handlers {
                let cmd = handler["command"].as_str().unwrap_or_default();
                if handler["type"] != "command" || cmd.trim().is_empty() {
                    r.fail(
                        host,
                        format!("{event} must have non-empty type=command handlers"),
                    );
                    continue;
                }
                let suffix = cmd.strip_prefix(&prefix).and_then(|s| {
                    if event == "SessionStart" {
                        (s == r#""$f" session-start || { rc=$?; [ "$rc" -eq 64 ] || exit "$rc"; "$f" agentsview-daemon; exec "$f" worklog-reminder; }"#)
                            .then_some("session-start")
                    } else {
                        s.strip_prefix(r#"exec "$f" "#)
                    }
                });
                if !required.iter().any(|&(_, name)| suffix == Some(name)) {
                    r.fail(host,format!("{event} command lacks the existence guard or uses an unexpected executable or command"));
                }
                pairs.push((tokens.clone(), suffix.unwrap_or_default()));
            }
        }
        if event == "SessionStart" && pairs.len() != 1 {
            r.fail(host, "SessionStart requires exactly one handler");
        }
        for &(matcher, command) in required {
            let name = command.split_whitespace().next().unwrap();
            let label = if claude {
                format!("{host} {name}")
            } else {
                host.to_owned()
            };
            let matching = pairs
                .iter()
                .filter(|(_, cmd)| cmd.ends_with(command))
                .collect::<Vec<_>>();
            if claude && !pairs.iter().any(|(_, cmd)| cmd.contains(name)) {
                r.fail(
                    label,
                    format!("not registered under {event} in .claude/settings.json"),
                );
            } else if matching.is_empty() {
                r.fail(
                    label,
                    format!(
                        "{event} command missing contract: {}",
                        command.replace(' ', " + ")
                    ),
                );
            } else if let Some(missing) = matching
                .iter()
                .map(|(tokens, _)| {
                    matcher
                        .split('|')
                        .filter(|part| !tokens.contains(part))
                        .collect::<Vec<_>>()
                })
                .min_by_key(Vec::len)
                .filter(|v| !v.is_empty())
            {
                r.fail(
                    label,
                    format!("{event} matcher missing: {}", missing.join(", ")),
                );
            } else if claude {
                r.pass(label);
            }
        }
    }
}
