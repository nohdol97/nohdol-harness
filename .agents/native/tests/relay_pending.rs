use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, SystemTime},
};
const ME: &str = "0b7c7c1e-4d2a-4f39-9a51-1f0e8d6c2b3a";
const PEER: &str = "5e2f9a10-8c3b-4d7e-b6a4-93c1d0e7f2ab";
fn confirm() -> Value {
    json!({"kind":"confirm","epic":{"repo":"o/r","issue":5},"task":"T8a","what":"작업","why":"","impact":["영향"],"impactCheckedAt":"2020-11-29T10:00:00+09:00","undo":"복구","irreversible":false,"confirmWord":"승인"})
}
fn question() -> Value {
    json!({"kind":"question","epic":null,"task":null,"what":"질문","why":"","freeText":true,"options":[{"id":"a","label":"보기","suggested":true}]})
}
struct Temp(PathBuf, PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
impl Temp {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("기록 시험 {}", getrandom::u64().unwrap()));
        fs::create_dir(&root).unwrap();
        let bin = root
            .join(".agents/native/bin")
            .join(format!("harness{}", std::env::consts::EXE_SUFFIX));
        fs::create_dir_all(bin.parent().unwrap()).unwrap();
        fs::copy(env!("CARGO_BIN_EXE_harness"), &bin).unwrap();
        fs::create_dir(root.join("cwd")).unwrap();
        Self(root, bin)
    }
    fn own(&self) -> PathBuf {
        self.0.join("_workspace/relay/pending").join(ME)
    }
    fn run(&self, agent: &str, args: &[&str], input: &str, code: i32) -> String {
        let mut cmd = Command::new(&self.1);
        cmd.current_dir(self.0.join("cwd"))
            .env("CLAUDE_PROJECT_DIR", self.0.join("cwd"))
            .env_remove("PASEO_AGENT_ID")
            .env("LC_ALL", "C");
        if agent != "unset" {
            cmd.env("PASEO_AGENT_ID", agent);
        }
        let mut child = cmd
            .arg("relay-pending")
            .args(args)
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
        let err = String::from_utf8(out.stderr).unwrap();
        assert_eq!(out.status.code(), Some(code), "{args:?} {err}");
        if code != 0 {
            assert!(out.stdout.is_empty());
            return err;
        }
        String::from_utf8(out.stdout).unwrap()
    }
    fn put(&self, args: &[&str], v: Value) -> (String, String, Value) {
        let s = self.run(ME, args, &v.to_string(), 0);
        let (rid, fp) = s.trim().split_once(' ').unwrap();
        assert!(regex::Regex::new("^[a-f0-9]{12}$").unwrap().is_match(rid));
        let data = fs::read(self.own().join(format!("{rid}.json"))).unwrap();
        assert_eq!(fp, &format!("{:x}", Sha256::digest(&data))[..16]);
        let r: Value = serde_json::from_slice(&data).unwrap();
        assert_eq!(r["id"], rid);
        assert_eq!(r["agentId"], ME);
        assert_eq!(r["version"], 1);
        DateTime::parse_from_rfc3339(r["createdAt"].as_str().unwrap()).unwrap();
        (rid.into(), fp.into(), r)
    }
}
#[test]
fn lifecycle() {
    let t = Temp::new();
    let (id, fp, r) = t.put(&["add"], confirm());
    assert_eq!(r["task"], "T8a");
    assert_eq!(r["confirmWord"], "승인");
    let check = ["check", &id, &fp];
    t.run(ME, &check, "", 0);
    t.run(PEER, &check, "", 1);
    t.run(PEER, &["resolve", &id], "", 66);
    t.run(PEER, &["update", &id], "", 66);
    let mut v = confirm();
    v["impactCheckedAt"] = json!("2020-11-29T11:00:00+09:00");
    let (id2, fp2, r2) = t.put(&["update", &id], v.clone());
    assert_eq!(id, id2);
    assert_ne!(fp, fp2);
    assert_eq!(r["createdAt"], r2["createdAt"]);
    assert_eq!(v["impactCheckedAt"], r2["impactCheckedAt"]);
    assert_eq!(fs::read_dir(t.own()).unwrap().count(), 1);
    let file = t.own().join(format!("{id}.json"));
    let mut data = fs::read(&file).unwrap();
    *data.last_mut().unwrap() = b' ';
    fs::write(&file, data).unwrap();
    t.run(ME, &["check", &id, &fp2], "", 1);
    t.run(ME, &["resolve", &id], "", 0);
    assert!(!file.exists());
    t.run(ME, &check, "", 1);
    fs::write(t.0.join("cwd/파일 이름.json"), question().to_string()).unwrap();
    t.put(&["add", "파일 이름.json"], Value::Null);
    assert!(!t.0.join("cwd/_workspace").exists());
}
#[test]
fn usage() {
    let t = Temp::new();
    for args in [
        &[][..],
        &["frob"],
        &["check", "0123456789ab"],
        &["check", "../../x", "0123456789abcdef"],
        &["resolve", "../x"],
    ] {
        t.run(ME, args, "", 64);
    }
    for agent in [
        "unset",
        "",
        "../x",
        &ME.to_uppercase(),
        &format!("{ME}/.."),
        "agent-me",
    ] {
        t.run(agent, &["add"], "", 69);
    }
    t.run(ME, &["add", "missing"], "", 74);
    assert!(!t.0.join("_workspace").exists());
}
fn ahead(s: u64) -> Value {
    json!(DateTime::<Utc>::from(SystemTime::now() + Duration::from_secs(s)).to_rfc3339())
}
#[test]
fn schema() {
    let t = Temp::new();
    let mut missing = confirm();
    missing.as_object_mut().unwrap().remove("undo");
    let mut big = confirm();
    for (k, n) in [("what", 300), ("why", 1000), ("undo", 500)] {
        big[k] = json!("가".repeat(n));
    }
    big["impact"] = json!(vec!["가".repeat(200); 20]);
    let mut cases = vec![big, missing, json!([])];
    for (k, val) in [
        ("what", json!("x".repeat(301))),
        ("confirmWord", json!("a b")),
        ("irreversible", json!("no")),
        ("id", json!("0123456789ab")),
        ("kind", json!("notice")),
        ("task", json!("T8ab")),
        ("task", json!("t8")),
        ("impact", json!(["x <PrIvAtE>"])),
        ("impactCheckedAt", ahead(90)),
        ("impactCheckedAt", ahead(32400)),
    ] {
        let mut v = confirm();
        v[k] = val;
        cases.push(v);
    }
    for time in [
        "2020-11-29T10:00:00",
        "2020-11-29T06:16:19+0000",
        "2020-11-29 06:16:19+00:00",
        "20201129T061619+0000",
        "２020-11-29T06:16:19+00:00",
    ] {
        let mut v = confirm();
        v["impactCheckedAt"] = json!(time);
        cases.push(v);
    }
    let mut q = question();
    q["confirmWord"] = json!("test");
    cases.push(q);
    for n in [2, 7] {
        let mut q = question();
        q["options"] = json!(vec![q["options"][0].clone(); n]);
        if n == 7 {
            for i in 0..n {
                q["options"][i]["id"] = json!(i.to_string());
            }
        }
        cases.push(q);
    }
    for v in cases {
        t.run(ME, &["add"], &v.to_string(), 65);
    }
    t.run(ME, &["add"], "{bad", 65);
    let mut secret = confirm();
    secret["why"] = json!(format!("ghp_{}", "A1b2C3d4".repeat(5)));
    assert!(t
        .run(ME, &["add"], &secret.to_string(), 65)
        .contains("GitHub 토큰"));
    assert!(!t.0.join("_workspace").exists());
    for val in [
        ahead(30),
        json!("2020-11-29T06:16:19Z"),
        json!("2020-11-29T06:16:19.123+09:00"),
        json!("2020-11-29T06:16+09:00"),
    ] {
        let mut v = confirm();
        v["impactCheckedAt"] = val;
        t.put(&["add"], v);
    }
}
#[test]
fn repo_forms() {
    let t = Temp::new();
    let forms: Value = serde_json::from_str(include_str!(
        "../../integrations/relay-dashboard/tests/fixtures/repo-forms.json"
    ))
    .unwrap();
    for repo in forms["reject"].as_array().unwrap() {
        let mut v = confirm();
        v["epic"]["repo"] = repo.clone();
        t.run(ME, &["add"], &v.to_string(), 65);
    }
    assert!(!t.0.join("_workspace").exists());
    for repo in forms["accept"]
        .as_array()
        .unwrap()
        .iter()
        .chain([&json!("GitHub.com/o/r")])
    {
        let mut v = confirm();
        v["epic"]["repo"] = repo.clone();
        let (_, _, r) = t.put(&["add"], v);
        let name = repo.as_str().unwrap();
        assert_eq!(
            r["epic"]["repo"],
            if name.to_lowercase().starts_with("github.com/") {
                "o/r"
            } else {
                name
            }
        );
    }
}
#[test]
fn orchestrate() {
    let s = include_str!("../../skills/orchestrate/SKILL.md");
    let section = s
        .split_once("## Dashboard pending records")
        .unwrap()
        .1
        .split("\n## ")
        .next()
        .unwrap();
    for phrase in [
        "Paseo main thread only",
        "before asking",
        "relay-pending add",
        "If `add` fails, ask in chat anyway",
        "`check` → `resolve` → act",
        "non-zero `check` is not approval",
        "ask again",
        "answered in chat, `resolve` too",
    ] {
        assert!(section.contains(phrase), "{phrase}");
    }
    assert!(s
        .lines()
        .find(|l| l.starts_with("5. **Autonomous execution"))
        .unwrap()
        .contains("§Dashboard pending records"));
}
