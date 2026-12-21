// Dashboard epic helper, docs/specs/2026-12-06-epic-body-helper.md.
use regex::Regex;
use serde_json::Value;
use std::{
    env, fs, io,
    path::PathBuf,
    process::{Command, ExitCode, Stdio},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

type Error = (u8, String);
type Result<T> = std::result::Result<T, Error>;
fn usage(msg: &str) -> Error {
    (64, format!("epic-body: 사용법 오류 — {msg}"))
}

struct Temp(PathBuf);
impl Temp {
    fn new() -> io::Result<Self> {
        let dir = std::path::absolute(env::temp_dir())?.join(format!(
            "epic-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&dir)?;
        Ok(Self(dir))
    }
    fn file(&self, name: &str, data: &str) -> io::Result<PathBuf> {
        let p = self.0.join(name);
        fs::write(&p, data)?;
        Ok(p)
    }
    // Files avoid pipe backpressure or blocking on a grandchild beyond the deadline.
    fn capture(
        &self,
        cmd: &mut Command,
        seconds: u64,
    ) -> io::Result<(Option<i32>, String, String)> {
        let stdout = self.0.join("stdout");
        let stderr = self.0.join("stderr");
        let mut child = cmd
            .stdin(Stdio::null())
            .stdout(fs::File::create(&stdout)?)
            .stderr(fs::File::create(&stderr)?)
            .spawn()?;
        let start = Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(s)) => {
                    return Ok((
                        s.code(),
                        fs::read_to_string(stdout)?,
                        fs::read_to_string(stderr)?,
                    ))
                }
                Ok(None) if start.elapsed() < Duration::from_secs(seconds) => {
                    std::thread::sleep(Duration::from_millis(10))
                }
                other => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(other.err().unwrap_or(io::ErrorKind::TimedOut.into()));
                }
            }
        }
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn failed(e: io::Error) -> Error {
    (1, format!("{e}\nepic-body: gh를 실행하지 못했다"))
}
fn gh(args: &[&str], body: Option<&str>) -> Result<String> {
    let temp = Temp::new().map_err(failed)?;
    let mut cmd = Command::new("gh");
    cmd.args(args);
    if let Some(text) = body {
        cmd.arg("--body-file")
            .arg(temp.file("body.md", text).map_err(failed)?);
    }
    let action = args[1];
    if action == "create" {
        cmd.args(["--label", "epic"]);
    }
    let (status, out, err) = temp.capture(&mut cmd, 30).map_err(failed)?;
    if status == Some(0) {
        return Ok(out);
    }
    let detail = if err.is_empty() {
        out.trim()
    } else {
        err.trim()
    };
    let lower = detail.to_ascii_lowercase();
    let hint = if action == "create"
        && lower.contains("label")
        && ["not found", "could not", "does not exist"]
            .iter()
            .any(|s| lower.contains(s))
    {
        format!(
            "\n`epic` 라벨이 없는 것 같다 — `gh label create epic -R {}`로 만든 뒤 다시 실행한다",
            args[3]
        )
    } else {
        String::new()
    };
    Err((
        1,
        format!("{detail}{hint}\nepic-body: gh issue {action} 실패"),
    ))
}
fn read(repo: &str, n: &str) -> Result<String> {
    let out = gh(
        &["issue", "view", n, "-R", repo, "--json", "body,url"],
        None,
    )?;
    let invalid = || {
        (
            1,
            format!("epic-body: gh issue view 출력을 읽지 못했다 ({repo}#{n})"),
        )
    };
    let data: Value = serde_json::from_str(&out).map_err(|_| invalid())?;
    if !data["url"]
        .as_str()
        .ok_or_else(invalid)?
        .contains("/issues/")
    {
        return Err((
            65,
            format!("epic-body: {repo}#{n}은 이슈가 아니다(PR 번호일 수 있다) — 쓰지 않았다"),
        ));
    }
    match data.get("body") {
        Some(Value::String(b)) => Ok(b.clone()),
        Some(Value::Null) => Ok(String::new()),
        _ => Err(invalid()),
    }
}
fn run_lint(body: &str, base: Option<&str>) -> io::Result<(Option<i32>, String, String)> {
    let dir = env::var_os("EPIC_BODY_DASHBOARD_DIR")
        .filter(|x| !x.is_empty())
        .map(PathBuf::from)
        .or_else(|| harness::root().map(|p| p.join(".agents/integrations/relay-dashboard")))
        .ok_or(io::ErrorKind::NotFound)?;
    let tmp = Temp::new()?;
    let mut cmd = Command::new(if cfg!(windows) { "npx.cmd" } else { "npx" });
    cmd.current_dir(dir)
        .args(["--no-install", "tsx", "scripts/epic-lint.ts"])
        .arg(tmp.file("body.md", body)?);
    if let Some(b) = base {
        cmd.arg("--baseline").arg(tmp.file("live.md", b)?);
    }
    tmp.capture(&mut cmd, 90)
}
fn lint(body: &str, base: Option<&str>, strict: bool) -> Result<()> {
    let (status, out, err) =
        run_lint(body, base).unwrap_or_else(|e| (None, String::new(), e.to_string()));
    let out = out.trim();
    if out
        .lines()
        .last()
        .is_some_and(|l| l.starts_with("epic-lint:"))
    {
        match status {
            Some(0) => return Ok(()),
            Some(65) => {
                println!("{out}\nepic-body: lint 문제가 있어 쓰지 않았다");
                return Err((65, String::new()));
            }
            _ => {}
        }
    }
    let detail = format!("{out}\n{}", err.trim());
    let tail = &detail[detail.char_indices().rev().nth(199).map_or(0, |(i, _)| i)..];
    if strict {
        return Err((
            69,
            format!("{tail}\nepic-body: epic-lint가 돌지 않아 쓰지 않았다"),
        ));
    }
    eprintln!("{tail}\nepic-body: epic-lint가 돌지 않았다(체크박스 하나만 바꾸므로 계속한다)");
    Ok(())
}
fn tick(body: &str, task: &str, pr: Option<&str>) -> Result<Option<String>> {
    // JS whitespace includes BOM but excludes NEL. Its dot excludes all four line terminators.
    let ws = r"[\p{Zs}\t\n\x0b\x0c\r\u2028\u2029\ufeff]";
    let h2 = Regex::new(&format!("^##{ws}")).unwrap();
    let section = Regex::new(&format!("^##{ws}+태스크{ws}*$")).unwrap();
    let check = Regex::new(&format!(
        r"^{ws}*[-*] \[([ xX])\]{ws}+(?:\*\*{task}\*\*|{task})(?:[\p{{Zs}}\t\x0b\x0c\ufeff:.,)—–-][^\r\n\u2028\u2029]*)?$"
    )).unwrap();
    let mut active = false;
    let mut pos = 0;
    let mut hits = vec![];
    for part in body.split_inclusive('\n') {
        let line = part
            .strip_suffix("\r\n")
            .or_else(|| part.strip_suffix('\n'))
            .unwrap_or(part);
        if h2.is_match(line) {
            active = section.is_match(line)
        } else if active {
            if let Some(c) = check.captures(line) {
                hits.push((pos + c.get(1).unwrap().start(), pos + line.len(), line));
            }
        }
        pos += part.len();
    }
    let [(mark, end, line)] = hits.as_slice() else {
        let reason = if hits.is_empty() {
            "없다".to_owned()
        } else {
            format!("{}개다", hits.len())
        };
        return Err((
            65,
            format!("epic-body: `## 태스크` 절에 {task} 줄이 {reason} — 쓰지 않았다"),
        ));
    };
    if body.as_bytes()[*mark] != b' ' {
        return Ok(None);
    }
    let mut new = body.to_owned();
    new.replace_range(*mark..*mark + 1, "x");
    if let Some(n) = pr {
        if !Regex::new(&format!("#{n}([^0-9]|$)"))
            .unwrap()
            .is_match(line)
        {
            new.insert_str(*end, &format!(" — PR #{n}"));
        }
    }
    Ok(Some(new))
}
fn norm(s: &str) -> String {
    s.lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim_end()
        .to_owned()
}
fn valid_repo(s: &str) -> bool {
    Regex::new("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
        .unwrap()
        .is_match(s)
}
fn file(path: &str) -> Result<String> {
    fs::read_to_string(path).map_err(|e| usage(&format!("본문 파일을 읽지 못했다: {path} ({e})")))
}
fn edit(
    reference: &str,
    base: Option<&str>,
    build: impl Fn(&str) -> Result<Option<String>>,
) -> Result<bool> {
    let (repo, n) = reference
        .split_once('#')
        .filter(|(r, n)| valid_repo(r) && n.bytes().all(|b| b.is_ascii_digit()))
        .ok_or_else(|| usage("저장소와 이슈 번호가 필요하다"))?;
    let n = n.trim_start_matches('0');
    if n.is_empty() {
        return Err(usage("양의 이슈 번호가 필요하다"));
    }
    for _ in 0..2 {
        let before = read(repo, n)?;
        if base.is_some_and(|b| norm(b) != norm(&before)) {
            return Err((75,format!("epic-body: --base가 지금 {reference} 본문과 다르다 — 쓰지 않았다. 본문을 다시 받아 고친 뒤 실행한다")));
        }
        let Some(new) = build(&before)? else {
            return Ok(false);
        };
        lint(&new, Some(&before), base.is_some())?;
        if read(repo, n)? != before {
            continue;
        }
        gh(&["issue", "edit", n, "-R", repo], Some(&new))?;
        if norm(&read(repo, n)?) != norm(&new) {
            return Err((1,format!("epic-body: 쓴 뒤 다시 읽은 본문이 쓴 본문과 다르다 ({reference}) — 원격을 확인한다")));
        }
        return Ok(true);
    }
    Err((
        75,
        format!(
            "epic-body: 읽는 사이 {reference}이 두 번 바뀌어 쓰지 않았다 — 잠시 뒤 다시 실행한다"
        ),
    ))
}
fn run(args: &[String]) -> Result<String> {
    let mut a: Vec<_> = args.iter().map(String::as_str).collect();
    if a.first() == Some(&"tick") {
        let mut pr = None;
        if let Some(i) = a.iter().position(|s| *s == "--pr") {
            let n = *a
                .get(i + 1)
                .ok_or_else(|| usage("--pr 뒤에는 양의 정수가 필요하다"))?;
            if !Regex::new("^[1-9][0-9]*$").unwrap().is_match(n) {
                return Err(usage("--pr 뒤에는 양의 정수가 필요하다"));
            }
            pr = Some(n);
            a.drain(i..i + 2);
        }
        if let ["tick", r, t] = a.as_slice() {
            if !Regex::new("^[A-Z]+[0-9]+[a-z]?$").unwrap().is_match(t) {
                return Err(usage("태스크 ID 형식이 아니다"));
            }
            let msg = if edit(r, None, |b| tick(b, t, pr))? {
                " 체크 완료"
            } else {
                "는 이미 체크돼 있다 — 쓰지 않았다"
            };
            return Ok(format!("epic-body: {r} {t}{msg}"));
        }
        return Err(usage("tick <owner/repo>#<n> <TASK> [--pr <N>]"));
    }
    match a.as_slice() {
        ["set", r, "--base", base, path] => {
            let base = file(base)?;
            let new = file(path)?;
            edit(r, Some(&base), |_| Ok(Some(new.clone())))?;
            Ok(format!("epic-body: {r} 본문을 다시 썼다"))
        }
        ["create", repo, "--title", title, path] if valid_repo(repo) && !title.is_empty() => {
            let body = file(path)?;
            lint(&body, None, true)?;
            let out = gh(
                &["issue", "create", "-R", repo, "--title", title],
                Some(&body),
            )?;
            Ok(format!("{}\nepic-body: 에픽을 만들었다", out.trim()))
        }
        _ => Err(usage("하위 명령은 tick | set | create")),
    }
}
pub fn main() -> ExitCode {
    let args = env::args_os()
        .skip(2)
        .map(|s| s.into_string().map_err(|_| usage("UTF-8 인자가 필요하다")))
        .collect::<Result<Vec<_>>>();
    match args.and_then(|a| run(&a)) {
        Ok(s) => {
            println!("{s}");
            ExitCode::SUCCESS
        }
        Err((code, s)) => {
            if !s.is_empty() {
                eprintln!("{s}")
            }
            ExitCode::from(code)
        }
    }
}
