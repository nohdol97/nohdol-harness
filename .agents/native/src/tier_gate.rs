use harness::common::{read_lightweight_models, read_tier_models, PRECISION_EDIT_LABEL};
use regex::Regex;
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Read},
    path::Path,
    process::{Command, ExitCode, Stdio},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const TIMEOUT: Duration = Duration::from_secs(20);
const EDIT: &str = "[precision-edit]";
const FALLBACK: &str = "[fallback-ok]";

fn matches(name: &str, model: &str) -> bool {
    Regex::new(&format!(
        r"(?:^|[^a-z0-9]){}(?:[^a-z0-9]|$)",
        regex::escape(name)
    ))
    .is_ok_and(|re| re.is_match(model))
}

fn tier(base: &Path, role: &str, key: &str) -> Option<String> {
    if role.is_empty()
        || !role
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return None;
    }
    let file = fs::File::open(base.join(".agents/agents").join(format!("{role}.md"))).ok()?;
    let mut bytes = Vec::new();
    file.take(16384).read_to_end(&mut bytes).ok()?;
    let head: String = String::from_utf8_lossy(&bytes)
        .replace("\r\n", "\n")
        .chars()
        .take(4096)
        .collect();
    let body = head.strip_prefix("---")?;
    let front = body.split("\n---").next()?;
    let re = Regex::new(&format!(
        r"(?m)^{}:\s*([A-Za-z_-]+)\s*$",
        regex::escape(key)
    ))
    .ok()?;
    Some(re.captures(front)?[1].to_lowercase())
}

#[derive(Debug, PartialEq)]
enum Status {
    Available,
    Unavailable(String),
}

fn classify(data: &Value) -> Option<Status> {
    if data["is_error"] == false {
        return Some(Status::Available);
    }
    if !matches!(data["api_error_status"].as_u64(), Some(429 | 529)) {
        return None;
    }
    let text: String = data["result"]
        .as_str()
        .unwrap_or_default()
        .chars()
        .take(600)
        .collect();
    let re = Regex::new(r"\s*(?:,\s*)?(?:or\s+)?[^.,]*https?://\S+").unwrap();
    let clean = re
        .replace_all(&text, "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    Some(Status::Unavailable(clean.chars().take(300).collect()))
}

fn command(model: &str) -> Command {
    let mut cmd = Command::new("claude");
    cmd.args([
        "-p",
        "--no-session-persistence",
        "--setting-sources",
        "",
        "--strict-mcp-config",
        "--system-prompt",
        "Reply OK.",
        "--model",
        model,
        "--output-format",
        "json",
        "--max-turns",
        "1",
        "--tools",
        "",
        "--",
        "OK?",
    ])
    .current_dir(env::temp_dir())
    .stdin(Stdio::null())
    .stderr(Stdio::null())
    .stdout(Stdio::piped());
    cmd
}

fn probe(model: &str) -> Option<Status> {
    let mut child = command(model).spawn().ok()?;
    let stdout = child.stdout.take()?;
    let (send, recv) = std::sync::mpsc::channel();
    thread::spawn(move || {
        let _ = send.send(serde_json::from_reader(stdout).ok());
    });
    let start = std::time::Instant::now();
    while start.elapsed() < TIMEOUT {
        match child.try_wait() {
            Ok(Some(_)) => {
                return classify(
                    &recv
                        .recv_timeout(TIMEOUT.saturating_sub(start.elapsed()))
                        .ok()??,
                )
            }
            Ok(None) => thread::sleep(Duration::from_millis(25)),
            Err(_) => break,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    None
}

fn now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
}

fn cached(rec: &Value, trust: bool) -> Option<Status> {
    let age = now() - rec["checked_at"].as_f64()?;
    match rec["available"].as_bool()? {
        true if trust && (0.0..900.0).contains(&age) => Some(Status::Available),
        false if (0.0..600.0).contains(&age) => Some(Status::Unavailable(
            rec["message"].as_str().unwrap_or_default().into(),
        )),
        _ => None,
    }
}

fn availability(
    base: &Path,
    model: &str,
    trust: bool,
    check: impl FnOnce(&str) -> Option<Status>,
) -> Option<Status> {
    if !Regex::new(r"^[a-z0-9][a-z0-9._-]*$")
        .unwrap()
        .is_match(model)
    {
        return None;
    }
    let workspace = base.join("_workspace");
    let dir = workspace.join(".model-probe");
    let path = dir.join(format!("{model}.json"));
    if let Some(status) = fs::read(&path)
        .ok()
        .and_then(|s| serde_json::from_slice(&s).ok())
        .and_then(|rec| cached(&rec, trust))
    {
        return Some(status);
    }
    let status = check(model)?;
    if workspace.is_dir() && fs::create_dir_all(&dir).is_ok() {
        let tmp = path.with_extension(format!("json.{}.tmp", std::process::id()));
        let message = match &status {
            Status::Available => "",
            Status::Unavailable(why) => why,
        };
        let record =
            json!({"available":status==Status::Available,"checked_at":now(),"message":message});
        if fs::write(&tmp, record.to_string()).is_ok() {
            let _ = fs::rename(tmp, path);
        }
    }
    Some(status)
}

// A diagnostic blocks dispatch. Unknown input or missing policy data passes.
fn decide(base: &Path, data: &Value) -> Option<String> {
    decide_with(base, data, probe)
}
fn decide_with(base: &Path, data: &Value, probe: fn(&str) -> Option<Status>) -> Option<String> {
    let input = &data["tool_input"];
    let tool = data["tool_name"].as_str()?;
    let &(_, role, prompt, mapped) = TOOL_SCHEMA.iter().find(|row| row.0 == tool)?;
    let role = input[role].as_str()?;
    let prompt = input[prompt].as_str().unwrap_or_default();
    let model = input["model"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    let normal = tier(base, role, "tier")?;
    let reviewing = Regex::new(r"(?i)review[\s_-]*mode")
        .unwrap()
        .is_match(prompt);
    let review = tier(base, role, "review-tier");
    let active = review.as_deref().filter(|_| reviewing);
    let level = active.unwrap_or(&normal);
    if level != "design" && prompt.contains("[light-ok]") {
        return None;
    }
    let map = if mapped {
        read_tier_models(base)
    } else {
        Default::default()
    };
    let edit = map
        .get(PRECISION_EDIT_LABEL)
        .filter(|_| active.is_none() && level == "implement");
    let marked = prompt.contains(EDIT);
    let models = edit
        .filter(|_| marked)
        .or_else(|| map.get(&role.to_lowercase()).filter(|_| active.is_none()))
        .or_else(|| map.get(level));
    let who = format!("[tier-gate] `{role}`({level} 티어)");
    if !model.is_empty() {
        if let Some(hit) = read_lightweight_models(base)
            .into_iter()
            .find(|name| matches(name, &model))
        {
            let advice = models
                .map(|m| format!("`{}`로 다시 발행하세요.", m[0]))
                .unwrap_or_else(|| "`model`을 빼고 부모 모델을 상속하세요.".into());
            let tail = if level == "design" {
                "이 티어에는 우회가 없습니다."
            } else {
                "사용자가 명시적으로 빠르게/가볍게를 요청한 경우에만 [light-ok]를 넣으세요."
            };
            return Some(format!("{who} 경량 모델 `{model}`(`{hit}`) 사용을 막았습니다(AGENTS.md 9절). {advice} {tail}"));
        }
    }
    let (primary, others) = models?.split_first()?;
    let use_primary = format!("`model: \"{primary}\"`로 다시 발행하세요.");
    if matches(primary, &model) {
        if let Some(fallback) = others.first() {
            if let Some(Status::Unavailable(why)) = availability(base, primary, true, probe) {
                let reason = if why.is_empty() {
                    "사용 한도·과부하"
                } else {
                    &why
                };
                return Some(format!("{who} 주 모델 `{primary}`를 지금 쓸 수 없습니다. {reason} 사용자에게 묻지 않고 `model: \"{fallback}\"`와 {FALLBACK}로 다시 발행하세요(ADR 070)."));
            }
        }
        return None;
    }
    if others.iter().any(|m| matches(m, &model)) && prompt.contains(FALLBACK) {
        return (availability(base,primary,false,probe)==Some(Status::Available)).then(||format!("{who} 주 모델 `{primary}`가 응답합니다. {use_primary} {FALLBACK}는 필요 없습니다. 이어받기 내용은 그대로 넣으세요(ADR 070)."));
    }
    let mut msg=format!("{who} 지정 모델 `{model}`이 REGISTRY.md 「등급 모델」의 `{primary}`와 다릅니다(AGENTS.md 9절). {use_primary}");
    if !others.is_empty() {
        msg += &format!(
            " 사용 한도·과부하로 주 모델을 쓸 수 없을 때만 대체 `{}`와 {FALLBACK}를 쓰세요.",
            others.join("`, `")
        )
    }
    if !reviewing {
        if let Some(r) = review.as_ref().filter(|r| *r != level) {
            if let Some(m) = map.get(r) {
                msg += &format!(
                    " 검증 발행이면 review mode를 밝히고 `{r}` 티어(`{}`)를 쓰세요.",
                    m[0]
                )
            }
        }
    }
    if let Some(edit) = edit {
        if marked {
            msg += " [precision-edit] 표식이 있어 `precision-edit` 줄로 판정했습니다."
        } else if matches(&edit[0], &model) {
            msg += " 정밀 수정(orchestrate 「Precision edits」)이면 [precision-edit]를 넣으세요."
        }
    }
    Some(msg)
}

pub fn main() -> ExitCode {
    if let Some(message) = env::var_os("CLAUDE_PROJECT_DIR")
        .filter(|v| !v.is_empty())
        .map(std::path::PathBuf::from)
        .or_else(|| env::current_dir().ok())
        .and_then(|base| decide(&base, &serde_json::from_reader(io::stdin().lock()).ok()?))
    {
        eprintln!("{message}");
        return ExitCode::from(2);
    }
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fallback_rechecks_available_primary() {
        let root = env::temp_dir().join(format!("fallback-{}-{}", std::process::id(), now()));
        fs::create_dir_all(root.join(".agents/agents")).unwrap();
        fs::write(
            root.join(".agents/agents/judge.md"),
            "---\ntier: design\n---",
        )
        .unwrap();
        fs::write(
            root.join("REGISTRY.md"),
            "## 등급 모델\n- **design** — `main` `backup`\n",
        )
        .unwrap();
        let request = json!({"tool_name":"Task","tool_input":{"subagent_type":"judge","model":"backup","prompt":FALLBACK}});
        let msg = decide_with(&root, &request, |model| {
            assert_eq!(model, "main");
            Some(Status::Available)
        })
        .unwrap();
        assert!(msg.contains("model: \"main\""));
        assert_eq!(
            decide_with(&root, &request, |_| Some(Status::Unavailable(
                "limit".into()
            ))),
            None
        );
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn probe_classification_and_command() {
        assert_eq!(
            classify(&json!({"is_error":false})),
            Some(Status::Available)
        );
        for status in [429, 529] {
            let got = classify(
                &json!({"api_error_status":status,"result":"limit resets 8pm. Manage at https://example.org/billing"}),
            );
            assert_eq!(got, Some(Status::Unavailable("limit resets 8pm.".into())));
        }
        for input in [json!([]), json!({"api_error_status":404})] {
            assert_eq!(classify(&input), None)
        }
        assert_eq!(
            classify(&json!({"api_error_status":429,"result":"x".repeat(40000)})),
            Some(Status::Unavailable("x".repeat(300)))
        );
        let cmd = command("primary");
        assert_eq!(cmd.get_current_dir(), Some(env::temp_dir().as_path()));
        let args: Vec<_> = cmd.get_args().map(|a| a.to_str().unwrap()).collect();
        for (flag, value) in [
            ("--setting-sources", ""),
            ("--tools", ""),
            ("--model", "primary"),
            ("--max-turns", "1"),
            ("--system-prompt", "Reply OK."),
        ] {
            assert!(args.windows(2).any(|a| a == [flag, value]));
        }
        for flag in ["--strict-mcp-config", "--no-session-persistence"] {
            assert!(args.contains(&flag))
        }
        assert_eq!(TIMEOUT.as_secs(), 20);
    }
    #[test]
    fn probe_cache() {
        let root = env::temp_dir().join(format!("tier-{}-{}", std::process::id(), now()));
        fs::create_dir(&root).unwrap();
        let cache = root.join("_workspace/.model-probe/model.json");
        assert_eq!(availability(&root, "../unsafe", true, |_| panic!()), None);
        availability(&root, "model", true, |_| Some(Status::Available));
        assert!(!root.join("_workspace").exists());
        fs::create_dir(root.join("_workspace")).unwrap();
        availability(&root, "model", true, |_| None);
        assert!(!cache.exists());
        availability(&root, "model", true, |_| Some(Status::Available));
        assert_eq!(
            availability(&root, "model", true, |_| panic!()),
            Some(Status::Available)
        );
        let limit = || Some(Status::Unavailable("limit".into()));
        assert_eq!(availability(&root, "model", false, |_| limit()), limit());
        for trust in [true, false] {
            assert_eq!(availability(&root, "model", trust, |_| panic!()), limit())
        }
        for (available, age) in [(true, 901.), (false, 601.), (false, -60.)] {
            assert_eq!(
                cached(&json!({"checked_at":now()-age,"available":available}), true),
                None
            )
        }
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn wiring() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .parent()
            .unwrap();
        for (role, key, expect) in [
            ("explorer", "tier", Some("explore")),
            ("reviewer", "tier", Some("design")),
            ("infra-specialist", "tier", Some("implement")),
            ("infra-specialist", "review-tier", Some("design")),
            ("implementer", "review-tier", None),
            ("../../etc/passwd", "tier", None),
        ] {
            assert_eq!(tier(root, role, key).as_deref(), expect);
        }
        if root.join("REGISTRY.md").exists() {
            let light = read_lightweight_models(root);
            assert!(!light.is_empty());
            let name = light.iter().next().unwrap();
            assert!(decide(
                root,
                &json!({"tool_name":"Agent","tool_input":{"subagent_type":"explorer","model":name}})
            )
            .unwrap()
            .contains(name));
            let map = read_tier_models(root);
            for role in ["architect", "reviewer"] {
                let expected = &map.get(role).unwrap_or(&map["design"])[0];
                assert!(decide(
                    root,
                    &json!({"tool_name":"Task","tool_input":{"subagent_type":role}})
                )
                .unwrap()
                .contains(expected));
            }
        }
    }
}

pub(crate) const TOOL_SCHEMA: &[(&str, &str, &str, bool)] = &[
    ("Agent", "subagent_type", "prompt", true),
    ("Task", "subagent_type", "prompt", true),
    ("spawn_agent", "agent_type", "message", false),
];
