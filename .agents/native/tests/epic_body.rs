// The dashboard lint is real. Only gh is replaced, with an isolated file-backed executable.
use std::{env, fs, path::PathBuf, process::Command, sync::OnceLock};
const GOOD:&str="## 배경\n\n이유.\n\n## 테스트\n\n| C1 | 기준 |\n|---|---|\n| C1 | 동작 |\n\n## 태스크\n\n- [ ] T0 테스트 골격\n- [ ] T1 기능 하나 (C1 · 선행: T0)\n- [ ] T2 기능 둘 (C1 · 선행: T0)\n\n## 진행 로그\n\n- [ ] T1 로그 속 같은 ID\n";
const GH: &str = r#"
use std::{env,fs,path::Path};
fn main(){
 let a:Vec<_>=env::args().collect();
 assert_eq!(a[1],"issue");
 let flag=|s:&str|Path::new(s).exists();
 let opt=|s:&str|&a[a.iter().position(|x|x==s).unwrap()+1];
 assert_eq!(opt("-R"),"a/b");
 fs::write("called","").unwrap();
 if a[2]=="view"{
 if a[3]=="9"{eprintln!("not found\nhint: second detail line");std::process::exit(1)}
 let n=fs::read_to_string("views").unwrap_or_default().len()+1;
 fs::write("views","x".repeat(n)).unwrap();
 if flag(&format!("change{n}")){fs::copy(format!("change{n}"),"live").unwrap();}
 let body=fs::read_to_string("live").unwrap().replace('\\',"\\\\").replace('"',"\\\"").replace('\n',"\\n").replace('\r',"\\r").replace('\u{1f}',"\\u001f");
 println!("{{\"body\":\"{}\",\"url\":\"https://github.com/a/b/{}/1\"}}",body,if flag("pr"){"pull"}else{"issues"});
 }else{
 assert!(!flag("written"));
 fs::write("written","").unwrap();
 if a[2]=="create"{
 assert_eq!(opt("--label"),"epic");
 assert_eq!(opt("--title"),"새 에픽");
 if flag("missing"){eprintln!("could not add label: 'epic' not found");std::process::exit(1)}
 println!("https://github.com/a/b/issues/1");
 }else{assert_eq!(a[2],"edit");}
 let mut body=fs::read_to_string(opt("--body-file")).unwrap();
 if flag("mismatch"){body.push('X')}
 if flag("strip"){body=body.replace("  \n","\n")}
 fs::write("live",body).unwrap();
 }
}
"#;
struct Case(PathBuf);
impl Drop for Case {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
impl Case {
    fn new(body: &str) -> Self {
        static BIN: OnceLock<Vec<u8>> = OnceLock::new();
        let p = env::temp_dir().join(format!(
            "에픽 {} {:?}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&p).unwrap();
        let c = Self(p);
        let bytes = BIN.get_or_init(|| {
            c.put("fake.rs", GH);
            assert!(Command::new("rustc")
                .current_dir(&c.0)
                .args(["fake.rs", "-o", &format!("stub{}", env::consts::EXE_SUFFIX)])
                .status()
                .unwrap()
                .success());
            fs::read(c.0.join(format!("stub{}", env::consts::EXE_SUFFIX))).unwrap()
        });
        let gh = c.0.join(format!("gh{}", env::consts::EXE_SUFFIX));
        fs::write(&gh, bytes).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(gh, fs::Permissions::from_mode(0o700)).unwrap();
        }
        c.put("live", body);
        c.put("base", body);
        c.put("본문", body);
        c
    }
    fn put(&self, name: &str, body: &str) {
        fs::write(self.0.join(name), body).unwrap()
    }
    fn body(&self) -> String {
        fs::read_to_string(self.0.join("live")).unwrap()
    }
    fn run(&self, args: &[&str], code: i32, write: bool) -> String {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_harness"));
        cmd.current_dir(&self.0)
            .arg("epic-body")
            .args(args)
            .env(
                "CLAUDE_PROJECT_DIR",
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."),
            )
            .env_remove("EPIC_BODY_DASHBOARD_DIR")
            .env("npm_config_loglevel", "verbose")
            .env(
                "PATH",
                env::join_paths(
                    std::iter::once(self.0.clone())
                        .chain(env::split_paths(&env::var_os("PATH").unwrap())),
                )
                .unwrap(),
            );
        if self.0.join("offline").exists() {
            cmd.env("EPIC_BODY_DASHBOARD_DIR", self.0.join("absent"));
        }
        let out = cmd.output().unwrap();
        let log = format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(out.status.code(), Some(code), "{args:?}: {log}");
        assert!(
            log.trim().lines().last().unwrap().starts_with("epic-body:"),
            "{log}"
        );
        assert_eq!(self.0.join("written").exists(), write, "{log}");
        log
    }
}
const T: &[&str] = &["tick", "a/b#1", "T1"];
const S: &[&str] = &["set", "a/b#1", "--base", "base", "본문"];
const C: &[&str] = &["create", "a/b", "--title", "새 에픽", "본문"];
#[test]
fn tick() {
    for (suffix, add) in [("", " — PR #65"), (" #65", ""), (" #650", " — PR #65")] {
        let body = GOOD
            .replacen("T0)\n", &format!("T0){suffix}\n"), 1)
            .replace('\n', "\r\n");
        let c = Case::new(&body);
        c.run(&["tick", "a/b#1", "T1", "--pr", "65"], 0, true);
        assert_eq!(
            c.body(),
            body.replacen("[ ] T1", "[x] T1", 1).replacen(
                &format!("T0){suffix}"),
                &format!("T0){suffix}{add}"),
                1
            )
        );
    }
    for body in [GOOD.to_owned(), GOOD.replacen("T1", "**T1**", 1)] {
        let c = Case::new(&body);
        c.run(T, 0, true);
        assert_eq!(
            c.body(),
            body.replacen("[ ] T1", "[x] T1", 1)
                .replacen("[ ] **T1**", "[x] **T1**", 1)
                .replace("[x] T1 로그", "[ ] T1 로그")
        );
    }
    let c = Case::new(&GOOD.replacen("[ ] T1", "[X] T1", 1));
    c.run(T, 0, false);
    for body in [GOOD.replace("T2", "T1"), GOOD.replacen("T1", "T9", 1)] {
        Case::new(&body).run(T, 65, false);
    }
    let c = Case::new(GOOD);
    c.put("pr", "");
    for a in [T, S] {
        c.run(a, 65, false);
    }
}
#[test]
fn concurrency() {
    let edit = GOOD.replace("이유", "동료");
    for (args, twice, code) in [(T, false, 0), (T, true, 75), (S, false, 75)] {
        let c = Case::new(GOOD);
        c.put("change2", &edit);
        if twice {
            c.put("change4", GOOD)
        }
        c.run(args, code, code == 0);
        if code == 0 {
            assert_eq!(c.body(), edit.replacen("[ ] T1", "[x] T1", 1));
        }
    }
    let c = Case::new(&edit);
    c.put("base", GOOD);
    c.run(S, 75, false);
    for base in [
        GOOD.trim_end().to_owned(),
        GOOD.replace('\n', "\r\n") + "\n\n",
    ] {
        let c = Case::new(GOOD);
        c.put("base", &base);
        c.put("본문", &edit);
        c.run(S, 0, true);
        assert_eq!(c.body(), edit);
    }
    let c = Case::new(GOOD);
    c.put("mismatch", "");
    c.run(T, 1, true);
    let body = GOOD.replace("T0)", "T0)  ");
    let c = Case::new(&body);
    c.put("strip", "");
    c.run(T, 0, true);
    assert_eq!(c.body(), GOOD.replacen("[ ] T1", "[x] T1", 1));
}
#[test]
fn lint() {
    let c = Case::new(GOOD);
    c.put("본문", &GOOD.replace("태스크", "작업 목록"));
    assert!(c.run(S, 65, false).contains("epic-lint:"));
    let old = GOOD.replace("T2 기능 둘 (C1 · 선행: T0)", "이름 없는 줄");
    let c = Case::new(&old);
    let new = old.replace("기능 하나", "기능 하나 수정");
    c.put("본문", &new);
    c.run(S, 0, true);
    assert_eq!(c.body(), new);
    let c = Case::new(GOOD);
    c.put("offline", "");
    c.run(S, 69, false);
    c.run(C, 69, false);
    assert!(c.run(T, 0, true).contains("epic-lint"));
}
#[test]
fn create() {
    let c = Case::new(GOOD);
    assert!(c
        .run(C, 0, true)
        .contains("https://github.com/a/b/issues/1"));
    assert_eq!(c.body(), GOOD);
    Case::new(&GOOD.replace('T', "S")).run(C, 65, false);
    let c = Case::new(GOOD);
    c.put("missing", "");
    assert!(c.run(C, 1, true).contains("gh label create epic -R a/b"));
    let log = Case::new(GOOD).run(&["tick", "a/b#9", "T1"], 1, false);
    assert!(log.contains("hint: second detail line"));
    assert_eq!(log.matches("epic-body:").count(), 1);
}
#[test]
fn usage() {
    let c = Case::new(GOOD);
    for s in [
        "",
        "bogus",
        "tick a/b#1",
        "set a/b#1",
        "set a/b#1 base",
        "set a/b#1 base 本문",
        "set a/b#1 --base base absent",
        "set a/b#1 --base absent 본문",
        "create a/b 본문",
        "create nope --title x 본문",
    ] {
        c.run(&s.split_whitespace().collect::<Vec<_>>(), 64, false);
    }
    for r in [
        "bad repo#1",
        "acme#1",
        "a/b#0",
        "a/b#x",
        "a/b#1\n",
        "a/b#١",
        "a/b\n#1",
    ] {
        c.run(&["tick", r, "T1"], 64, false);
    }
    for t in ["t1", "T", "T1\n", "T١"] {
        c.run(&["tick", "a/b#1", t], 64, false);
    }
    for n in ["x", "١", "5\n"] {
        c.run(&["tick", "a/b#1", "T1", "--pr", n], 64, false);
    }
    c.run(&["create", "a/b\n", "--title", "t", "본문"], 64, false);
    assert!(!c.0.join("called").exists());
}
#[test]
fn javascript() {
    for sep in ["\r", "\u{2028}", "\u{2029}"] {
        Case::new(&format!("## 태스크\n- [ ] T1 a{sep}b\n")).run(T, 65, false);
    }
    for sep in ["\u{85}", "\u{1f}"] {
        Case::new(&format!("## 태스크\n- [ ]{sep}T1 a\n")).run(T, 65, false);
    }
    let body = GOOD.replace("태스크", "태스크\u{feff}");
    let c = Case::new(&body);
    c.run(T, 0, true);
    assert_eq!(c.body(), body.replacen("[ ] T1", "[x] T1", 1));
}
