use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicUsize, Ordering},
};

const LIGHT: &str = "## 경량 모델 (설명)\n- **haiku**\n- **mini**\n- ****\n";
const MAP:&str="## 등급 모델\n- **design** — `fable` 대체 `opus`\n- **implement** — `sonnet`\n- **explore** — `sonnet`\n";

struct Fixture(PathBuf);
impl Fixture {
    fn new(extra: &str) -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir().join(format!(
            "등급 검사 {}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let agents = root.join(".agents/agents");
        fs::create_dir_all(&agents).unwrap();
        for (name, tier) in [
            ("judge", "Design"),
            ("collector", "explore"),
            ("Builder", "implement\nreview-tier: design"),
        ] {
            fs::write(
                agents.join(format!("{name}.md")),
                format!("---\r\ntier: {tier}\r\n---\r\n"),
            )
            .unwrap();
        }
        fs::write(root.join("REGISTRY.md"), format!("{LIGHT}{extra}")).unwrap();
        Self(root)
    }
    fn check(&self, tool: &str, role: &str, model: &str, prompt: &str, want: i32) -> String {
        let mut input = if tool == "spawn_agent" {
            json!({"agent_type":role,"message":prompt})
        } else {
            json!({"subagent_type":role,"prompt":prompt})
        };
        if !model.is_empty() {
            input["model"] = json!(model)
        }
        run(
            &self.0,
            &json!({"tool_name":tool,"tool_input":input}).to_string(),
            want,
        )
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

fn run(root: &Path, raw: &str, want: i32) -> String {
    let mut child = Command::new(env!("CARGO_BIN_EXE_harness"))
        .arg("tier-gate")
        .env("CLAUDE_PROJECT_DIR", root)
        .env("PATH", root.join("no-cli"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(raw.as_bytes())
        .unwrap();
    let out = child.wait_with_output().unwrap();
    let err = String::from_utf8(out.stderr).unwrap();
    assert_eq!(out.status.code(), Some(want), "{raw} {err}");
    assert!(out.stdout.is_empty());
    assert_eq!(err.is_empty(), want == 0);
    err
}

#[test]
fn blocking_and_passing() {
    let f = Fixture::new("");
    for tool in ["Agent", "Task", "spawn_agent"] {
        let err = f.check(tool, "collector", "Claude-HAIKU-4", "한글", 2);
        for s in ["haiku", "explore", "9", "상속"] {
            assert!(err.contains(s))
        }
        f.check(tool, "collector", "mini", "[light-ok]", 0);
        assert!(f
            .check(tool, "judge", "mini", "[light-ok]", 2)
            .contains("우회가 없습니다"));
        for marker in ["review mode", "REVIEW_MODE", "review-mode", "reviewMode"] {
            assert!(f
                .check(tool, "Builder", "mini", &format!("{marker} [light-ok]"), 2)
                .contains("우회가 없습니다"));
        }
        f.check(tool, "Builder", "mini", "[light-ok]", 0);
        for model in ["", "inherit", "gemini-2.5-pro", "sonnet", "minified"] {
            f.check(tool, "judge", model, "", 0);
        }
    }
    f.check("Read", "judge", "mini", "", 0);
    for role in ["missing", "../judge", ""] {
        f.check("Agent", role, "mini", "", 0);
    }
    for raw in [
        "",
        "{",
        "[]",
        "null",
        r#"{"tool_name":"Agent","tool_input":1}"#,
    ] {
        run(&f.0, raw, 0);
    }
    fs::write(f.0.join("REGISTRY.md"), "").unwrap();
    f.check("Agent", "judge", "mini", "", 0);
}

#[test]
fn tier_models() {
    let f = Fixture::new(MAP);
    for tool in ["Agent", "Task"] {
        for model in ["", "inherit", "sonnet", "fablemore", "opus"] {
            let err = f.check(tool, "judge", model, "[light-ok]", 2);
            for s in ["model: \"fable\"", "`opus`", "[fallback-ok]"] {
                assert!(err.contains(s), "{err}");
            }
        }
        for model in ["fable", "Claude-FABLE-5"] {
            f.check(tool, "judge", model, "", 0);
        }
        f.check(tool, "judge", "opus", "[fallback-ok]", 0);
        f.check(tool, "judge", "other", "[fallback-ok]", 2);
        f.check(tool, "collector", "other", "[light-ok]", 0);
        assert!(f
            .check(tool, "collector", "mini", "", 2)
            .contains("`sonnet`"));
        assert!(f
            .check(tool, "Builder", "fable", "", 2)
            .contains("review mode"));
        f.check(tool, "Builder", "fable", "review mode", 0);
        f.check(tool, "Builder", "sonnet", "review mode", 2);
        f.check(tool, "Builder", "sonnet", "[precision-edit]", 0);
    }
    f.check("spawn_agent", "judge", "other", "", 0);
}

#[test]
fn role_and_precision_edit() {
    let f=Fixture::new(&format!("{MAP}- **builder** — `writer`\n- **judge** — `opus`\n- **precision-edit** — `opus` `fable`\n"));
    f.check("Agent", "judge", "opus", "", 0);
    f.check("Agent", "judge", "mini", "[light-ok]", 2);
    f.check("Agent", "judge", "fable", "[precision-edit]", 2);
    f.check("Agent", "Builder", "writer", "", 0);
    f.check("Agent", "Builder", "sonnet", "", 2);
    assert!(f
        .check("Agent", "Builder", "opus", "", 2)
        .contains("[precision-edit]"));
    let mark = "[precision-edit]";
    assert!(f
        .check("Agent", "Builder", "writer", mark, 2)
        .contains("precision-edit` 줄로 판정했습니다"));
    f.check("Task", "Builder", "opus", mark, 0);
    f.check("Agent", "Builder", "fable", mark, 2);
    f.check(
        "Agent",
        "Builder",
        "fable",
        "[precision-edit] [fallback-ok]",
        0,
    );
    f.check("Agent", "Builder", "mini", mark, 2);
    f.check(
        "Agent",
        "Builder",
        "fable",
        "review mode [precision-edit]",
        0,
    );
    f.check("Agent", "collector", "opus", mark, 2);
    f.check("spawn_agent", "Builder", "other", mark, 0);
    let cache = f.0.join("_workspace/.model-probe");
    fs::create_dir_all(&cache).unwrap();
    fs::write(cache.join("opus.json"),json!({"checked_at":SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs(),"available":false,"message":"limit"}).to_string()).unwrap();
    let err = f.check("Task", "Builder", "opus", mark, 2);
    for s in ["limit", "[fallback-ok]", "model: \"fable\""] {
        assert!(err.contains(s))
    }
    f.check("Agent", "judge", "opus", "", 0);
}
