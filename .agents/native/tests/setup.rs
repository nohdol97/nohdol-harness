use std::{fs, path::Path, process::Command};

#[test]
fn c39_missing_paseo_utf8_and_usage() {
    for (args, code) in [
        (&["--paseo", "./no-such-command"][..], 3),
        (&["--unknown"][..], 64),
    ] {
        let out = Command::new(env!("CARGO_BIN_EXE_harness"))
            .arg("setup")
            .args(args)
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(code));
        if code == 3 {
            assert!(String::from_utf8(out.stdout)
                .unwrap()
                .contains("미확인 — 설치 방법 미확인"));
        }
    }
}

#[cfg(unix)]
mod cli {
    use super::*;
    use serde_json::{json, Value};
    use std::{os::unix::fs::PermissionsExt, path::PathBuf};
    struct Fake(PathBuf);
    impl Drop for Fake {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    impl Fake {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("설치 시험 {:x}", getrandom::u64().unwrap()));
            fs::create_dir(&root).unwrap();
            let root = root.canonicalize().unwrap();
            let cmd = root.join("paseo");
            fs::write(
                &cmd,
                r#"#!/bin/sh
echo "$*" >> calls
case "$*" in
--version) exit "${VERSION_CODE:-0}";;
'reload --json') exit 0;;
'plugin ls --json') cat listing;;
'plugin install '*)
if test -f fail; then echo 'daemon unreachable' >&2; exit 1; fi
cp installed listing;;
*) exit 2;;
esac
"#,
            )
            .unwrap();
            fs::set_permissions(&cmd, fs::Permissions::from_mode(0o700)).unwrap();
            fs::write(
                root.join("config.json"),
                r#"{"pluginsEnabled":true,"기타":1}"#,
            )
            .unwrap();
            let fake = Self(root);
            fake.list(json!([fake.item()]));
            fake
        }
        fn item(&self) -> Value {
            json!({"id":"nohdol-relay-dashboard","status":"running","enabled":true,"installation":{"identity":{"kind":"directory","path":self.0.join(".agents/integrations/relay-dashboard")}}})
        }
        fn list(&self, v: Value) {
            fs::write(self.0.join("listing"), v.to_string()).unwrap();
        }
        fn command(&self) -> Command {
            let mut cmd = Command::new(env!("CARGO_BIN_EXE_harness"));
            cmd.current_dir(&self.0)
                .env_clear()
                .env("PATH", format!("{}:/bin:/usr/bin", self.0.display()))
                .env("PASEO_HOME", &self.0)
                .env("CLAUDE_PROJECT_DIR", &self.0)
                .arg("setup");
            cmd
        }
        fn run(&self, cmd: &mut Command, code: i32) -> (String, String, String) {
            fs::write(self.0.join("calls"), "").unwrap();
            let out = cmd.output().unwrap();
            assert_eq!(out.status.code(), Some(code), "{out:?}");
            (
                String::from_utf8(out.stdout).unwrap(),
                String::from_utf8(out.stderr).unwrap(),
                fs::read_to_string(self.0.join("calls")).unwrap(),
            )
        }
    }
    #[test]
    fn c39_c210_version_and_home() {
        let f = Fake::new();
        assert_eq!(
            f.run(f.command().env("VERSION_CODE", "1"), 3).2,
            "--version\n"
        );
        assert!(f
            .run(f.command().env_remove("PASEO_HOME"), 3)
            .0
            .contains("홈 디렉터리 없음"));
        let dir = f.0.join(".paseo");
        fs::create_dir(&dir).unwrap();
        fs::copy(f.0.join("config.json"), dir.join("config.json")).unwrap();
        f.run(
            f.command()
                .env_remove("PASEO_HOME")
                .env("HOME", &f.0)
                .env("USERPROFILE", "/bad"),
            0,
        );
    }
    #[test]
    fn c40_c41_enable_install_once_preserve_config() {
        let f = Fake::new();
        let config = f.0.join("config.json");
        let input =
            r#"{"기타":"한글","plugins":{"other":{"enabled":true,"id":18446744073709551617}}}"#;
        let mut before: Value = serde_json::from_str(input).unwrap();
        fs::write(&config, input).unwrap();
        fs::set_permissions(&config, fs::Permissions::from_mode(0o600)).unwrap();
        f.list(json!([{"id":"other"}]));
        fs::write(
            f.0.join("installed"),
            json!([{"id":"other"},f.item()]).to_string(),
        )
        .unwrap();
        let (out, _, calls) = f.run(&mut f.command(), 0);
        assert_eq!(calls,format!("--version\nreload --json\nplugin ls --json\nplugin install {}/.agents/integrations/relay-dashboard\nplugin ls --json\n",f.0.display()));
        assert!(
            out.contains("pluginsEnabled 켬")
                && out.contains("플러그인 설치")
                && out.contains("등록 확인 — nohdol-relay-dashboard 켜짐, 오류 없음")
        );
        assert!(out.contains(&format!("paseoCli: {}/paseo", f.0.display())));
        before["pluginsEnabled"] = json!(true);
        let bytes = fs::read(&config).unwrap();
        assert!(std::str::from_utf8(&bytes)
            .unwrap()
            .contains("18446744073709551617"));
        assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap(), before);
        assert_eq!(
            config.metadata().unwrap().permissions().mode() & 0o777,
            0o600
        );
        let (out, _, calls) = f.run(&mut f.command(), 0);
        assert_eq!(calls, "--version\nplugin ls --json\nplugin ls --json\n");
        assert!(out.contains("이미 켜짐") && out.contains("같은 출처 — 건너뜀"));
        assert_eq!(fs::read(config).unwrap(), bytes);
    }
    #[test]
    fn c41_install_failure() {
        let f = Fake::new();
        f.list(json!([]));
        fs::write(f.0.join("fail"), "").unwrap();
        let (out, err, calls) = f.run(&mut f.command(), 1);
        assert_eq!(calls.matches("plugin install").count(), 1);
        assert!(
            !out.contains("등록 확인 —")
                && err.contains("단계 실패 —")
                && err.contains("daemon unreachable")
        );
    }
    #[test]
    fn c41_reasons_and_no_replacement() {
        let f = Fake::new();
        for (changes, reason) in [
            (json!({"error":null}), ""),
            (json!({"error":""}), ""),
            (json!({"enabled":false,"status":"disabled"}), "꺼져 있음"),
            (
                json!({"enabled":false,"status":"disabled","error":"한글 오류"}),
                "한글 오류",
            ),
            (json!({"status":"failed","error":"api 2"}), "api 2"),
            (json!({"status":"failed"}), "상태 failed"),
            (json!({"enabled":null}), "plugin ls 형식을 알 수 없음"),
            (
                json!({"installation":null}),
                "다른 출처에 설치됨: 알 수 없음",
            ),
            (
                json!({"installation":{"identity":{"kind":"directory","path":"/opt/old"}}}),
                "다른 출처에 설치됨: directory:/opt/old",
            ),
            (
                json!({"installation":{"identity":{"kind":"git","remote":"https://x/y"}}}),
                "다른 출처에 설치됨: git:https://x/y",
            ),
            (
                json!({"status":"failed","installation":null}),
                "상태 failed",
            ),
            (json!({"enabled":false,"installation":null}), "꺼져 있음"),
        ] {
            let mut item = f.item();
            item.as_object_mut()
                .unwrap()
                .extend(changes.as_object().unwrap().clone());
            f.list(json!([item]));
            let (out, _, calls) = f.run(&mut f.command(), i32::from(!reason.is_empty()));
            assert!(out.contains(reason), "{out}");
            if reason.starts_with("다른 출처") {
                assert!(out.contains("바꾸지 않음"));
            }
            assert_eq!(calls, "--version\nplugin ls --json\nplugin ls --json\n");
        }
        f.list(json!({"plugins":[]}));
        let (out, _, calls) = f.run(&mut f.command(), 1);
        assert!(out.contains("plugin ls 형식을 알 수 없음") && !calls.contains("install"));
    }
    #[test]
    fn c139_candidates_and_registry() {
        let f = Fake::new();
        let root = f.0.join("root");
        for (name, url) in [
            ("", "https://github.com/n/harness.git"),
            ("project/zeta", "git@ghe.example.com:team/zeta.git"),
            ("project/alpha", "https://github.com/o/alpha"),
            ("project/gitlab", "https://gitlab.com/o/lab.git"),
            ("project/dup", "git@github.com:N/Harness.git"),
            ("project/.hidden", "https://github.com/o/hidden"),
            ("project/deep", "https://github.com/o/deep/extra.git"),
            ("project/no-origin", ""),
        ] {
            let dir = root.join(name).join(".git");
            fs::create_dir_all(&dir).unwrap();
            fs::write(
                dir.join("config"),
                format!("[remote \"origin\"]\n url = {url}"),
            )
            .unwrap();
        }
        fs::create_dir(root.join("project/worktree")).unwrap();
        fs::write(root.join("project/worktree/.git"), "gitdir: /elsewhere").unwrap();
        let out = f.run(f.command().arg("--harness-root").arg(&root), 0).0;
        assert!(!out.contains("repositories") && !root.join("REGISTRY.md").exists());
        let lines: Vec<_> = out.lines().collect();
        let start = lines
            .iter()
            .position(|l| l.contains("harnessRoot:"))
            .unwrap()
            + 1;
        assert_eq!(
            lines[start..start + 4],
            [
                "관제 저장소 후보 — n/harness (하네스 루트)",
                "관제 저장소 후보 — o/alpha (project/alpha)",
                "관제 저장소 후보 — gitlab.com/o/lab (project/gitlab)",
                "관제 저장소 후보 — ghe.example.com/team/zeta (project/zeta)"
            ]
        );
        assert!(lines[start + 4].contains("paseoCli:"));
        let registry = f.0.join("REGISTRY.md");
        fs::write(&registry, "## 관제 저장소").unwrap();
        let time = registry.metadata().unwrap().modified().unwrap();
        assert!(f
            .run(&mut f.command(), 0)
            .0
            .contains("관제 저장소 후보 없음"));
        assert_eq!(fs::read_to_string(&registry).unwrap(), "## 관제 저장소");
        assert_eq!(registry.metadata().unwrap().modified().unwrap(), time);
    }
}
#[test]
fn c30_c42_c212_docs() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let read = |p: &str| fs::read_to_string(root.join(p)).unwrap();
    for p in ["AGENTS.md", "AGENTS.ko.md"] {
        assert!(read(p)
            .split("## 4.")
            .nth(1)
            .unwrap()
            .split("## 5.")
            .next()
            .unwrap()
            .contains("always-on-details.md#4-_workspace-details"));
    }
    assert!(read("docs/references/always-on-details.md")
        .lines()
        .any(|l| l.contains("Cross-session exceptions") && l.contains("`relay/`")));
    let install = read(".agents/skills/harness-install/SKILL.md");
    let section = install
        .split("#### 3j. Relay dashboard")
        .nth(1)
        .unwrap()
        .split("\n###")
        .next()
        .unwrap();
    let guide = read(".agents/integrations/relay-dashboard/README.md");
    for phrase in [
        "harness setup",
        "without asking",
        "2026-11-29",
        "사내",
        "installation report",
        "installed",
        "skipped",
        "미확인",
    ] {
        assert!(section.contains(phrase), "{phrase}");
    }
    for phrase in ["harness.exe setup", "paseo.cmd", "npm ci"] {
        assert!(
            section.contains(phrase) && guide.contains(phrase),
            "{phrase}"
        );
    }
    for phrase in [
        "harnessRoot",
        "repositories",
        "trustedLogins",
        "paseoCli",
        "confirmWord",
        "impactCheckedAt",
        "freeText",
        "77",
        "69",
        "harness setup",
    ] {
        assert!(guide.contains(phrase), "{phrase}");
    }
    let readme = read("README.md");
    assert_eq!(
        readme
            .lines()
            .filter(|l| l.contains(".agents/integrations/relay-dashboard/README.md"))
            .count(),
        1
    );
    for word in [
        "trustedLogins",
        "confirmWord",
        "impactCheckedAt",
        "pluginsEnabled",
    ] {
        assert!(!readme.contains(word));
    }
    let adrs: Vec<_> = fs::read_dir(root.join("docs/adr"))
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| {
            n.get(3..)
                .is_some_and(|s| s.starts_with("-relay-dashboard"))
        })
        .collect();
    assert_eq!(adrs.len(), 1);
    let num = &adrs[0][..3];
    let moc = read("docs/README.md");
    let rows: Vec<_> = moc
        .lines()
        .filter(|l| l.starts_with(&format!("| [{num}](adr/{}) |", adrs[0])))
        .collect();
    assert_eq!(rows.len(), 1);
    let cells: Vec<_> = rows[0].trim_matches('|').split('|').collect();
    assert!(cells.len() >= 4 && !cells[2].trim().is_empty());
    assert!(read("docs/harness-changelog.md").contains(&format!("ADR {num}")));
}
