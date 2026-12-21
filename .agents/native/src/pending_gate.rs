use regex::Regex;
use serde_json::Value;
use std::{
    env, fs, io,
    path::Path,
    process::ExitCode,
    time::{Duration, SystemTime},
};

const MESSAGE: &str = r#"pending-gate: blocked — this Paseo main thread has no dashboard pending record from the last 30 minutes.
Before asking the user, write the record so the dashboard's approval inbox shows the wait:
  .agents/native/bin/harness relay-pending add <<'EOF'
  {"kind": "question", "epic": null, "task": null, "what": "<the question>", "why": "<why you ask>",
   "options": [{"id": "a", "label": "<choice>", "suggested": true}], "freeText": true}
  EOF
(use kind "confirm" for a §3 confirmation; epic/task may be null; schema: spec 2026-11-29-relay-dashboard), then retry.
If `add` fails, ask in plain chat instead — the dashboard just will not show it. After the answer, run `.agents/native/bin/harness relay-pending resolve <id>`."#;

fn fresh(dir: &Path, now: SystemTime) -> io::Result<bool> {
    let entries = match fs::read_dir(dir) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        result => result?,
    };
    let name = Regex::new(r"^[0-9a-f]{12}\.json$").unwrap();
    for entry in entries {
        let entry = entry?;
        if !name.is_match(&entry.file_name().to_string_lossy()) {
            continue;
        }
        if let Ok(time) = fs::metadata(entry.path()).and_then(|m| m.modified()) {
            if time >= now - Duration::from_secs(1800) && time <= now + Duration::from_secs(60) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn block() -> Option<bool> {
    let input: Value = serde_json::from_reader(io::stdin().lock()).ok()?;
    if input["tool_name"] != "AskUserQuestion"
        || match &input["agent_id"] {
            Value::Null => false,
            Value::Bool(b) => *b,
            Value::String(s) => !s.is_empty(),
            Value::Number(n) => n.as_f64() != Some(0.0),
            Value::Array(a) => !a.is_empty(),
            Value::Object(o) => !o.is_empty(),
        }
    {
        return None;
    }
    let agent = env::var("PASEO_AGENT_ID").ok()?;
    if !Regex::new(r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
        .unwrap()
        .is_match(&agent)
    {
        return None;
    }
    let dir = harness::root()?
        .join("_workspace/relay/pending")
        .join(agent);
    Some(!fresh(&dir, SystemTime::now()).ok()?)
}
pub fn main() -> ExitCode {
    if block() == Some(true) {
        eprintln!("{MESSAGE}");
        ExitCode::from(2)
    } else {
        ExitCode::SUCCESS
    }
}
