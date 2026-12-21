use serde_json::{json, Value};
use std::{env, fs, path::PathBuf, process::Command};

const THREAD: &str = "00000000-0000-0000-0000-000000000001";
struct Case(PathBuf);
impl Case {
    fn new(name: &str) -> Self {
        let dir = env::temp_dir().join(format!(
            "timing 한글-{}-{name}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(dir.join("_workspace/task")).unwrap();
        fs::create_dir_all(dir.join("sessions/year")).unwrap();
        Self(dir)
    }
    fn log(&self) -> PathBuf {
        self.0.join(format!("sessions/year/rollout-{THREAD}.jsonl"))
    }
    fn write(&self, name: &str, rows: &str) {
        let dir = self.0.join("_workspace").join(name);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("timing.jsonl"), rows).unwrap();
    }
    fn run(&self, args: &[&str], success: bool) -> Value {
        let out = Command::new(env!("CARGO_BIN_EXE_harness"))
            .current_dir(&self.0)
            .env("HARNESS_ROOT", &self.0)
            .env("CODEX_HOME", &self.0)
            .env("CODEX_THREAD_ID", THREAD)
            .arg("timing")
            .args(args)
            .output()
            .unwrap();
        assert_eq!(
            out.status.code(),
            Some(if success { 0 } else { 1 }),
            "{args:?} {:?}",
            out
        );
        if !success {
            assert_eq!(
                String::from_utf8_lossy(&out.stderr).trim(),
                "timing unavailable"
            );
        }
        assert!(!String::from_utf8_lossy(&out.stdout).contains("private"));
        if out.stdout.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&out.stdout).unwrap()
        }
    }
    fn runtime(&self, rows: &[Value]) -> Value {
        fs::write(
            self.log(),
            rows.iter().map(|v| format!("{v}\n")).collect::<String>(),
        )
        .unwrap();
        self.run(&["runtime"], true)
    }
}
impl Drop for Case {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

#[test]
fn rounds_rework_last_commit_and_missing() {
    let case = Case::new("rounds");
    for (events, reviews, rework) in [
        (
            "received start implement green review changes green review pass commit commit",
            json!([1.0, 1.0]),
            3.0,
        ),
        (
            "received start implement green review changes review changes review pass commit",
            json!([1.0, 1.0, 1.0]),
            4.0,
        ),
    ] {
        case.write(
            "task",
            &events
                .split_whitespace()
                .enumerate()
                .map(|(i, e)| format!("{}\n", json!([e, i * 1000])))
                .collect::<String>(),
        );
        let r = case.run(&["task", "done"], true);
        assert_eq!(r["reviews"], reviews);
        assert_eq!(r["rework_to_pass"], rework);
        assert_eq!(r["to_implementation"], 2.0);
        assert_eq!(r["implementation_to_green"], 1.0);
        assert_eq!(
            r["total"].as_f64().unwrap() - r["commit_to_done"].as_f64().unwrap(),
            10.0
        );
        assert_eq!(
            r["total"].as_f64().unwrap() - r["observed"].as_f64().unwrap(),
            1.0
        );
    }
    case.write("task", "[\"start\",0]\n[\"review\",10]\n");
    case.run(&["task", "done"], false);
    case.write("task", "[\"start\",0]\n[\"implement\",1]\n");
    let r = case.run(&["task", "done"], true);
    assert_eq!(r.as_object().unwrap().len(), 2);
    assert_eq!(r["reviews"], json!([]));
}
#[test]
fn isolated_incomplete_corrupt_and_alias() {
    let c = Case::new("summary");
    for (name, rows) in [
        ("task", "[\"start\",0]\n[\"done\",2000]"),
        ("second", "[\"start\",0]\n[\"done\",4000]"),
        ("broken", "private"),
        ("unfinished", "[\"start\",0]"),
        ("extra", "[\"start\",1]\n[\"done\",2]\n[\"done\",3]"),
        ("backwards", "[\"start\",2]\n[\"done\",1]"),
    ] {
        c.write(name, rows)
    }
    assert_eq!(
        c.run(&["summary"], true),
        json!({"observed":{"n":2,"median":3.0},"excluded":4})
    );
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("task", c.0.join("_workspace/alias")).unwrap();
        c.run(&["alias", "start"], false);
        assert_eq!(c.run(&["summary"], true)["observed"]["n"], 2);
    }
}
#[test]
fn compare_round_weight_thresholds_overlap_and_missing() {
    let c = Case::new("compare");
    for (name, ms) in [
        ("base", 5030),
        ("after", 6036),
        ("near", 6035),
        ("short", 4000),
        ("long", 4999),
    ] {
        for i in 0..5 {
            c.write(&format!("{name}{i}"),&format!("[\"start\",0]\n[\"review\",0]\n[\"pass\",500]\n[\"review\",500]\n[\"pass\",1300]\n[\"done\",{ms}]"))
        }
    }
    let r = c.run(&["compare", "base", "after"], true);
    assert_eq!(r["regressions"], json!(["observed"]));
    assert_eq!(r["baseline"]["reviews"], json!({"n":5,"median":0.65}));
    assert_eq!(r["recent"]["observed"]["median"], 6.036);
    for (a, b) in [("short", "long"), ("base", "near")] {
        assert_eq!(c.run(&["compare", a, b], true)["regressions"], json!([]))
    }
    for (a, b) in [("", "after"), ("base", "base-x"), ("x1", "x")] {
        c.run(&["compare", a, b], false);
    }
    assert_eq!(
        c.run(&["compare", "task", "absent"], true)["insufficient"],
        json!(["observed"])
    );
}
fn event(ms: u64, kind: &str) -> Value {
    json!({"type":"event_msg","timestamp":format!("1970-01-01T00:00:{:02}.{:03}Z",ms/1000,ms%1000),"payload":{"type":kind,"turn_id":"a","message":"private"}})
}
#[test]
fn conflicts_paths_and_active_turn() {
    let c = Case::new("paths");
    let mut start = event(0, "task_started");
    start["timestamp"] = json!("2026-01-01T00:00:01Z");
    fs::write(
        c.log(),
        format!("{start}\n{}\n", event(10, "task_complete")),
    )
    .unwrap();
    c.run(&["task", "start"], true);
    for args in [
        ["task", "start"],
        ["task", "unknown"],
        ["..", "start"],
        ["a/b", "start"],
        ["a\\b", "start"],
        ["task", "pass"],
        ["task", "received"],
    ] {
        c.run(&args, false);
    }
    assert_eq!(
        fs::read_to_string(c.0.join("_workspace/task/timing.jsonl"))
            .unwrap()
            .lines()
            .count(),
        1
    );
    fs::write(c.log(), format!("{start}\n")).unwrap();
    fs::create_dir(c.0.join("_workspace/한국")).unwrap();
    c.run(&["한국", "start"], true);
    let raw = fs::read_to_string(c.0.join("_workspace/한국/timing.jsonl")).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(raw.lines().next().unwrap()).unwrap(),
        json!(["received", 1767225601000u64])
    );
    assert!(!raw.contains("private"));
}
fn call(ms: u64, kind: &str, id: &str, name: &str) -> Value {
    let mut row = event(ms, kind);
    row["type"] = json!("response_item");
    row["payload"]["name"] = json!(name);
    row["payload"]["call_id"] = json!(id);
    row
}
fn item(a: u64, b: u64, kind: &str) -> Value {
    let mut row = event(b, "item_completed");
    row["payload"]["item"] = json!({"type":if kind.is_empty(){"AgentMessage"}else{"SubAgentActivity"},"agent_thread_id":"private","kind":kind});
    row["payload"]["started_at_ms"] = json!(a);
    row["payload"]["completed_at_ms"] = json!(b);
    row
}
#[test]
fn runtime_coverage_privacy() {
    let c = Case::new("coverage");
    let mut end = event(1000, "task_complete");
    end["payload"]["time_to_first_token_ms"] = json!(80);
    assert_eq!(
        c.runtime(&[
            event(0, "task_started"),
            item(50, 50, "started"),
            call(100, "function_call", "x", "exec"),
            call(150, "custom_tool_call", "y", "exec"),
            call(200, "function_call_output", "x", ""),
            call(300, "custom_tool_call_output", "y", ""),
            call(400, "function_call", "z", "wait_agent"),
            call(500, "function_call_output", "z", ""),
            item(450, 550, ""),
            item(600, 600, "completed"),
            end
        ]),
        json!({"turns":[{"wall_ms":1000,"first_token_ms":80,"message_ms":100,"tool_ms":200,"tool_calls":2,"agent_wait_ms":100,"agent_active_ms":550,"unattributed_ms":650}],"excluded":0})
    );
}
#[test]
fn runtime_mismatched_open_aborted_and_optional_call_ids() {
    let c = Case::new("mismatch");
    let start = event(0, "task_started");
    let mut end = event(10, "task_complete");
    end["payload"]["turn_id"] = json!("b");
    assert_eq!(
        c.runtime(&[
            start.clone(),
            event(1, "turn_aborted"),
            start.clone(),
            end,
            start.clone(),
            call(1, "function_call", "x", "exec"),
            event(10, "task_complete"),
            start.clone()
        ]),
        json!({"turns":[],"excluded":3})
    );
    for kind in ["function_call", "custom_tool_call"] {
        for (a, b) in [("a", "b"), ("b", "a"), ("b", "b")] {
            let mut rows = [
                start.clone(),
                call(1, kind, "x", "exec"),
                call(9, &format!("{kind}_output"), "x", ""),
                event(10, "task_complete"),
            ];
            rows[1]["payload"]["turn_id"] = json!(a);
            rows[2]["payload"]["turn_id"] = json!(b);
            assert_eq!(c.runtime(&rows), json!({"turns":[],"excluded":1}));
            for row in &mut rows[1..3] {
                row["payload"].as_object_mut().unwrap().remove("turn_id");
            }
            assert_eq!(c.runtime(&rows)["turns"][0]["tool_ms"], 8);
        }
    }
}
#[test]
fn runtime_last_ten_and_unpaired_agents() {
    let c = Case::new("ten");
    let rows: Vec<_> = (0..12)
        .flat_map(|n| {
            [
                event(0, "task_started"),
                item(1, 1, "interacted"),
                event(100 + n, "task_complete"),
            ]
        })
        .collect();
    let turns = &c.runtime(&rows)["turns"];
    assert_eq!(turns.as_array().unwrap().len(), 10);
    assert_eq!(turns[0]["wall_ms"], 102);
    assert!(turns[0]["agent_active_ms"].is_null() && turns[0]["first_token_ms"].is_null());
}

#[test]
fn missing_workspace_is_empty() {
    let case = Case::new("empty");
    let root = case.0.join("_workspace");
    fs::remove_dir_all(&root).unwrap();
    assert_eq!(case.run(&["summary"], true), json!({"excluded":0}));
    let report = case.run(&["compare", "a", "b"], true);
    assert_eq!(report["insufficient"], json!(["observed"]));
    assert_eq!(report["baseline"], json!({"excluded":0}));
    assert!(!root.exists());
}
