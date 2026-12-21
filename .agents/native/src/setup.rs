// Relay dashboard local installation (R27, R79, R120).
use regex::Regex;
use serde_json::Value;
use std::{
    collections::HashSet,
    env, fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{Command, ExitCode, Stdio},
    sync::{mpsc, LazyLock},
    thread,
    time::{Duration, Instant},
};
const ID: &str = "nohdol-relay-dashboard";
const UNKNOWN: &str = "plugin ls 형식을 알 수 없음";
const LIMIT: Duration = Duration::from_secs(120);
fn supported(os: &str) -> bool {
    matches!(os, "macos" | "linux" | "windows")
}
fn home(win: bool, get: impl Fn(&str) -> Option<PathBuf>) -> Option<PathBuf> {
    get("PASEO_HOME")
        .filter(|p| !p.as_os_str().is_empty())
        .or_else(|| {
            get(if win { "USERPROFILE" } else { "HOME" })
                .filter(|p| !p.as_os_str().is_empty())
                .map(|p| p.join(".paseo"))
        })
}

fn resolve(
    name: &str,
    win: bool,
    dirs: impl Iterator<Item = PathBuf>,
    extensions: &str,
) -> PathBuf {
    let path = Path::new(name);
    if path.components().count() > 1 {
        return path.into();
    }
    let mut suffixes = vec![""];
    if win && path.extension().is_none() {
        suffixes = extensions.split(';').filter(|s| !s.is_empty()).collect();
    }
    for dir in dirs {
        for suffix in &suffixes {
            let file = dir.join(format!("{name}{suffix}"));
            if !file.is_file() {
                continue;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if !win
                    && !file
                        .metadata()
                        .is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
                {
                    continue;
                }
            }
            return std::path::absolute(&file).unwrap_or(file);
        }
    }
    path.into()
}
fn cli_hint(cli: &Path) -> String {
    if cli.components().count() > 1 {
        if let Ok(p) = std::path::absolute(cli) {
            return p.display().to_string();
        }
    }
    "paseo 실행 파일의 절대 경로를 화면 설정에 입력".into()
}
fn unsafe_batch(cli: &Path, args: &[&str]) -> bool {
    cli.extension()
        .and_then(|x| x.to_str())
        .is_some_and(|x| x.eq_ignore_ascii_case("cmd") || x.eq_ignore_ascii_case("bat"))
        && args
            .iter()
            .any(|s| s.contains(|c: char| "&|<>^%!\"\r\n".contains(c)))
}
fn reader(mut stream: impl Read + Send + 'static) -> mpsc::Receiver<io::Result<String>> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = tx.send(
            stream
                .read_to_end(&mut buf)
                .map(|_| String::from_utf8_lossy(&buf).into_owned()),
        );
    });
    rx
}
fn kill_tree(argv: &[&str]) {
    if let Ok(mut killer) = Command::new(argv[0])
        .args(&argv[1..])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        let start = Instant::now();
        while matches!(killer.try_wait(), Ok(None)) && start.elapsed() < LIMIT {
            thread::sleep(Duration::from_millis(20))
        }
        let _ = killer.kill();
        let _ = killer.wait();
    }
}
fn run(
    cli: &Path,
    args: &[&str],
    limit: Duration,
    win: bool,
    terminate: impl FnOnce(&[&str]),
) -> io::Result<String> {
    if win && unsafe_batch(cli, args) {
        return Err(io::Error::other(
            "cmd.exe 메타 문자나 줄바꿈이 든 인자 — 실행하지 않음",
        ));
    }
    let mut child = Command::new(cli)
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let deadline = Instant::now() + limit;
    let out = reader(child.stdout.take().unwrap());
    let err = reader(child.stderr.take().unwrap());
    let left = || deadline.saturating_duration_since(Instant::now());
    let mut collect = || -> io::Result<String> {
        let output = out
            .recv_timeout(left())
            .map_err(|_| io::ErrorKind::TimedOut)??;
        let errors = err
            .recv_timeout(left())
            .map_err(|_| io::ErrorKind::TimedOut)??;
        while !left().is_zero() {
            if let Some(status) = child.try_wait()? {
                if status.success() {
                    return Ok(output);
                }
                let msg = errors.trim();
                return Err(io::Error::other(format!(
                    "{status}: {}",
                    msg.chars()
                        .skip(msg.chars().count().saturating_sub(2000))
                        .collect::<String>()
                )));
            }
            thread::sleep(Duration::from_millis(5));
        }
        Err(io::ErrorKind::TimedOut.into())
    };
    let result = collect();
    if result.is_err() && child.try_wait()?.is_none() {
        // A cmd shim's descendants can keep both pipes open. Never re-read them on timeout.
        if win {
            terminate(&["taskkill", "/T", "/F", "/PID", &child.id().to_string()]);
        }
        let _ = child.kill();
        let _ = child.wait();
    }
    result
}
fn step(cli: &Path, args: &[&str]) -> Result<String, String> {
    run(cli, args, LIMIT, cfg!(windows), kill_tree)
        .map_err(|e| format!("{} {}: {e}", cli.display(), args.join(" ")))
}

fn enable(path: &Path) -> io::Result<bool> {
    // Preserve opaque plugin values, including numbers outside the u64 range.
    use serde_json::value::RawValue;
    let bytes = fs::read(path)?;
    let mut config: std::collections::BTreeMap<String, &RawValue> = serde_json::from_slice(&bytes)?;
    if config
        .get("pluginsEnabled")
        .is_some_and(|v| v.get() == "true")
    {
        return Ok(false);
    }
    config.insert("pluginsEnabled".into(), serde_json::from_str("true")?);
    let perms = fs::metadata(path)?.permissions();
    let tmp = path.with_file_name(format!(
        "config.json.relay-setup-{}.tmp",
        std::process::id()
    ));
    let mut opts = fs::OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&tmp)?;
    serde_json::to_writer_pretty(&mut file, &config)?;
    writeln!(file)?;
    file.set_permissions(perms)?;
    drop(file);
    fs::rename(tmp, path)?;
    Ok(true)
}

static REPO: LazyLock<Regex> = LazyLock::new(|| {
    let label = r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?";
    Regex::new(&format!(
        r"^(?:{label}(?:\.{label})+/)?[A-Za-z0-9_.][A-Za-z0-9_.-]*/[A-Za-z0-9_.-]+$"
    ))
    .unwrap()
});
fn origin_repo(url: &str) -> Option<String> {
    static URL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:https://([^/\s]+)/|git@([^:/\s]+):)([^/\s]+/[^/\s]+?)(?:\.git)?$").unwrap()
    });
    let m = URL.captures(url)?;
    let host = m.get(1).or_else(|| m.get(2))?.as_str();
    let repo = if host.eq_ignore_ascii_case("github.com") {
        m[3].to_owned()
    } else {
        format!("{host}/{}", &m[3])
    };
    REPO.is_match(&repo).then_some(repo)
}
fn checkout(path: &Path) -> Option<String> {
    static REMOTE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"^\[remote\s+"origin"\]$"#).unwrap());
    let mut origin = false;
    for line in fs::read_to_string(path.join(".git/config"))
        .ok()?
        .lines()
        .map(str::trim)
    {
        if line.starts_with('[') {
            origin = REMOTE.is_match(line)
        } else if origin {
            if let Some((key, url)) = line.split_once('=') {
                if key.trim().eq_ignore_ascii_case("url") {
                    return origin_repo(url.trim());
                }
            }
        }
    }
    None
}
fn candidates(root: &Path) {
    let mut seen = HashSet::new();
    let mut show = |path: &Path, label: &str| {
        if let Some(repo) = checkout(path) {
            if seen.insert(repo.to_ascii_lowercase()) {
                println!("관제 저장소 후보 — {repo} ({label})")
            }
        }
    };
    show(root, "하네스 루트");
    if let Ok(entries) = fs::read_dir(root.join("project")) {
        let mut entries: Vec<_> = entries.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().into_owned();
            if !name.starts_with('.') {
                show(&e.path(), &format!("project/{name}"))
            }
        }
    }
    if seen.is_empty() {
        println!("관제 저장소 후보 없음")
    }
}

fn listing(cli: &Path) -> Result<Result<Option<Value>, String>, String> {
    let raw = step(cli, &["plugin", "ls", "--json"])?;
    let Ok(Value::Array(items)) = serde_json::from_str(&raw) else {
        return Ok(Err(UNKNOWN.into()));
    };
    if !items.iter().all(Value::is_object) {
        return Ok(Err(UNKNOWN.into()));
    }
    let item = items.into_iter().find(|v| v["id"] == ID);
    if item.as_ref().is_some_and(|v| {
        !v["enabled"].is_boolean()
            || !matches!(
                v["status"].as_str(),
                Some("running" | "disabled" | "failed")
            )
    }) {
        return Ok(Err(UNKNOWN.into()));
    }
    Ok(Ok(item))
}

fn normalized(path: &Path, win: bool) -> String {
    let resolved = path.canonicalize().unwrap_or_else(|_| path.to_owned());
    let s = resolved.to_string_lossy();
    if win {
        s.replace('\\', "/")
            .trim_start_matches("//?/")
            .to_lowercase()
    } else {
        s.into_owned()
    }
}
fn same(item: &Value, plugin: &Path, win: bool) -> bool {
    let id = &item["installation"]["identity"];
    id["kind"] == "directory"
        && id["path"]
            .as_str()
            .is_some_and(|p| normalized(Path::new(p), win) == normalized(plugin, win))
}
fn source(item: &Value) -> String {
    let id = &item["installation"]["identity"];
    let kind = id["kind"].as_str().unwrap_or_default();
    let key = match kind {
        "directory" => "path",
        "git" => "remote",
        "npm" => "packageName",
        _ => return "알 수 없음".into(),
    };
    id[key]
        .as_str()
        .map(|s| format!("{kind}:{s}"))
        .unwrap_or_else(|| "알 수 없음".into())
}
fn verify(item: Option<Value>, plugin: &Path) -> Result<(), String> {
    let v = item.ok_or("목록에 없음")?;
    if !v["error"].is_null() && v["error"] != "" {
        return Err(v["error"]
            .as_str()
            .map(str::to_owned)
            .unwrap_or_else(|| v["error"].to_string()));
    }
    if v["enabled"] != true {
        return Err("꺼져 있음".into());
    }
    if v["status"] != "running" {
        return Err(format!("상태 {}", v["status"].as_str().unwrap_or_default()));
    }
    if !same(&v, plugin, cfg!(windows)) {
        return Err(format!("다른 출처에 설치됨: {}", source(&v)));
    }
    Ok(())
}

fn install(cli: &Path, config: &Path, root: &Path, plugin: &Path) -> Result<u8, String> {
    if enable(config).map_err(|e| format!("{}: {e}", config.display()))? {
        println!("pluginsEnabled 켬");
        step(cli, &["reload", "--json"])?;
    } else {
        println!("pluginsEnabled 이미 켜짐")
    }
    match listing(cli)? {
        Ok(None) => {
            println!("플러그인 설치");
            step(
                cli,
                &[
                    "plugin",
                    "install",
                    plugin.to_str().ok_or("잘못된 설치 경로")?,
                ],
            )?;
        }
        Ok(Some(v)) if same(&v, plugin, cfg!(windows)) => println!("플러그인 같은 출처 — 건너뜀"),
        Ok(Some(_)) => {
            println!("플러그인 다른 출처 — 바꾸지 않음 (plugin remove는 플러그인 설정도 지움)")
        }
        Err(_) => {}
    }
    println!("설정 입력 필요 — harnessRoot: {}", root.display());
    candidates(root);
    println!("설정 입력 필요 — paseoCli: {}", cli_hint(cli));
    if let Err(reason) = listing(cli)?.and_then(|v| verify(v, plugin)) {
        println!("등록 확인 실패 — {reason}");
        return Ok(1);
    }
    println!("등록 확인 — {ID} 켜짐, 오류 없음");
    Ok(0)
}

pub fn main() -> ExitCode {
    const USAGE: &str = "usage: harness setup [--paseo PATH] [--harness-root PATH]";
    let Some(base) = harness::root() else {
        return 3.into();
    };
    let plugin = base.join(".agents/integrations/relay-dashboard");
    let mut root = base;
    let mut paseo = "paseo".to_string();
    let mut args = env::args().skip(2);
    while let Some(arg) = args.next() {
        if matches!(arg.as_str(), "-h" | "--help") {
            println!("{USAGE}");
            return ExitCode::SUCCESS;
        }
        let (key, value) = match arg.split_once('=') {
            Some((k, v)) => (k, Some(v.to_owned())),
            None => (arg.as_str(), args.next().filter(|v| !v.starts_with('-'))),
        };
        match (key, value) {
            ("--paseo", Some(v)) => paseo = v,
            ("--harness-root", Some(v)) => root = v.into(),
            _ => {
                eprintln!("{USAGE}");
                return 64.into();
            }
        }
    }
    if !supported(env::consts::OS) {
        println!("미확인 — 지원 안 되는 OS");
        return 3.into();
    }
    let cli = resolve(
        &paseo,
        cfg!(windows),
        env::split_paths(&env::var_os("PATH").unwrap_or_default()),
        &env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into()),
    );
    if step(&cli, &["--version"]).is_err() {
        println!("미확인 — 설치 방법 미확인");
        return 3.into();
    }
    let Some(home) = home(cfg!(windows), |k| env::var_os(k).map(PathBuf::from)) else {
        println!("미확인 — 홈 디렉터리 없음");
        return 3.into();
    };
    let root = std::path::absolute(&root).unwrap_or(root);
    match install(&cli, &home.join("config.json"), &root, &plugin) {
        Ok(code) => code.into(),
        Err(e) => {
            eprintln!("단계 실패 — {e}");
            1.into()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn c135_c136_shared_repository_fixtures() {
        let fixtures = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../integrations/relay-dashboard/tests/fixtures");
        let read = |name: &str| {
            serde_json::from_slice::<Value>(&fs::read(fixtures.join(name)).unwrap()).unwrap()
        };
        let forms = read("repo-forms.json");
        for kind in ["accept", "reject"] {
            for name in forms[kind].as_array().unwrap() {
                assert_eq!(
                    REPO.is_match(name.as_str().unwrap()),
                    kind == "accept",
                    "{name}"
                )
            }
        }
        let origins = read("origin-urls.json");
        let cases = origins["cases"].as_array().unwrap();
        assert!(cases.len() >= 10);
        for c in cases {
            assert_eq!(
                origin_repo(c["url"].as_str().unwrap()).as_deref(),
                c["repo"].as_str(),
                "{c}"
            );
        }
    }
    #[test]
    fn c39_c40_c210_platform_contract() {
        assert!(
            !supported("freebsd")
                && supported("windows")
                && supported("macos")
                && supported("linux")
        );
        assert!(cli_hint(Path::new("paseo")).contains("절대 경로를 화면 설정에 입력"));
        for (win, key) in [(true, "USERPROFILE"), (false, "HOME")] {
            assert_eq!(
                home(win, |k| (k != "PASEO_HOME").then(|| k.into())),
                Some(Path::new(key).join(".paseo"))
            );
            assert_eq!(
                home(win, |k| (k != key && k != "PASEO_HOME").then(|| k.into())),
                None
            );
            assert_eq!(home(win, |k| Some(k.into())), Some("PASEO_HOME".into()));
        }
        let item = serde_json::json!({"installation":{"identity":{"kind":"directory","path":r"C:\한글\MY path"}}});
        assert!(same(&item, Path::new("c:/한글/my path"), true));
        assert!(!same(&item, Path::new("c:/한글/my path"), false));
        for ext in ["cmd", "CMD", "bat", "BAT"] {
            let path = PathBuf::from(format!("paseo.{ext}"));
            for ch in "&|<>^%!\"\r\n".chars() {
                assert!(unsafe_batch(
                    &path,
                    &["plugin", "install", &format!("a{ch}b")]
                ))
            }
            assert!(!unsafe_batch(&path, &["plugin", "install", "한 글"]));
        }
        let dir = env::temp_dir().join(format!("한글 {}", getrandom::u64().unwrap()));
        fs::create_dir(&dir).unwrap();
        let cmd = dir.join("paseo.CMD");
        fs::write(&cmd, "").unwrap();
        assert_eq!(
            resolve("paseo", true, [dir.clone()].into_iter(), ".EXE;.CMD"),
            cmd
        );
        fs::remove_file(cmd).unwrap();
        fs::remove_dir(dir).unwrap();
        let mut raw = "이어달리기 관제 ".as_bytes().to_vec();
        raw.push(255);
        assert_eq!(
            reader(io::Cursor::new(raw)).recv().unwrap().unwrap(),
            "이어달리기 관제 �"
        );
    }
    #[cfg(unix)]
    #[test]
    fn c211_tree_kill() {
        let mut killed = false;
        let e = run(
            Path::new("/bin/sleep"),
            &["3"],
            Duration::from_millis(100),
            true,
            |argv| {
                assert_eq!(&argv[..4], ["taskkill", "/T", "/F", "/PID"]);
                assert!(argv[4].parse::<u32>().unwrap() > 0);
                killed = true;
            },
        )
        .unwrap_err();
        assert!(killed);
        assert_eq!(e.kind(), io::ErrorKind::TimedOut);
    }
    #[cfg(unix)]
    #[test]
    fn c211_posix_timeout_no_pipe_reread() {
        let start = Instant::now();
        let e = run(
            Path::new("/bin/sh"),
            &["-c", "sleep 3 & wait"],
            Duration::from_millis(100),
            false,
            |_| panic!("unexpected taskkill"),
        )
        .unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::TimedOut);
        assert!(start.elapsed() < Duration::from_secs(2));
    }
}
