//! Relay handoff. A failed open is ambiguous: never retry or retire on that path.
use chrono::{DateTime, SecondsFormat, Utc};
use regex::Regex;
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process::{Command, ExitCode, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant, SystemTime},
};
type Result<T> = std::result::Result<T, String>;
fn var(k: &str) -> String {
    env::var(k).unwrap_or_default()
}
fn valid_id(id: &str) -> bool {
    Regex::new(r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
        .unwrap()
        .is_match(id)
}
fn now() -> String {
    DateTime::<Utc>::from(SystemTime::now()).to_rfc3339_opts(SecondsFormat::Secs, false)
}
fn fail(code: u8, msg: impl std::fmt::Display) -> u8 {
    eprintln!("session-handoff: {msg}");
    code
}
fn usage() -> u8 {
    fail(64,"usage: harness session-handoff context [--agent ID --json] | paused [--honor] | spawn --prompt-file PATH [--epic [HOST/]OWNER/NAME#N] [--title TITLE] | close | retire --agent ID [--ended]")
}
fn dirs(dir: &Path) -> Vec<PathBuf> {
    let mut paths: Vec<_> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| !p.file_name().unwrap().to_string_lossy().starts_with('.'))
        .collect();
    paths.sort();
    paths
}
fn config(k: &str, default: &str) -> PathBuf {
    env::var_os(k)
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| env::home_dir().unwrap_or_default().join(default))
}
fn transcript(id: &str) -> Option<PathBuf> {
    if id.is_empty() || id.contains(['/', '\\']) {
        return None;
    }
    dirs(&config("CLAUDE_CONFIG_DIR", ".claude").join("projects"))
        .into_iter()
        .map(|p| p.join(format!("{id}.jsonl")))
        .find(|p| p.exists())
}
fn total(path: &Path, pi: bool) -> Option<u64> {
    let bytes = fs::read(path).ok()?;
    for line in bytes.rsplit(|&b| b == b'\n') {
        let Ok(rec) = serde_json::from_str::<Value>(&String::from_utf8_lossy(line)) else {
            continue;
        };
        let msg = &rec["message"];
        if if pi {
            msg["role"] != "assistant"
        } else {
            rec["isSidechain"] == true
        } {
            continue;
        }
        let keys = if pi {
            ["input", "cacheRead", "cacheWrite"]
        } else {
            [
                "input_tokens",
                "cache_read_input_tokens",
                "cache_creation_input_tokens",
            ]
        };
        let n = keys.iter().try_fold(0u64, |n, k| {
            let v = &msg["usage"][k];
            n.checked_add(
                v.as_u64()
                    .or_else(|| v.as_str()?.parse().ok())
                    .unwrap_or_default(),
            )
        })?;
        if n > 0 {
            return Some(n);
        }
    }
    None
}
fn context() -> u8 {
    let mut files = vec![];
    if !var("PI_SESSION_FILE").is_empty() {
        files.push((PathBuf::from(var("PI_SESSION_FILE")), true))
    }
    if let Some(path) = transcript(&var("CLAUDE_CODE_SESSION_ID")) {
        files.push((path, false))
    }
    files.sort_by_key(|(p, _)| std::cmp::Reverse(p.metadata().and_then(|m| m.modified()).ok()));
    for (p, pi) in files {
        if let Some(n) = total(&p, pi) {
            println!("{n}");
            return 0;
        }
    }
    println!("unknown");
    3
}
fn agent_context(id: &str) -> u8 {
    let mut out = json!({"agentId":id,"provider":null,"tokens":null,"reason":"no-record"});
    if valid_id(id) {
        for d in dirs(&config("PASEO_HOME", ".paseo").join("agents")) {
            let Some(rec) = fs::read(d.join(format!("{id}.json")))
                .ok()
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            else {
                continue;
            };
            let p = &rec["persistence"];
            if rec["id"] != id || !p.is_object() {
                continue;
            }
            if let Some(provider) = p["provider"].as_str() {
                out["provider"] = json!(provider);
                out["reason"] = json!("unsupported-provider");
                if provider == "claude" {
                    let path = p["sessionId"]
                        .as_str()
                        .filter(|s| valid_id(s))
                        .and_then(transcript);
                    out["tokens"] = json!(path.as_ref().and_then(|p| total(p, false)));
                    out["reason"] = if !out["tokens"].is_null() {
                        Value::Null
                    } else if path.is_some() {
                        json!("no-usage")
                    } else {
                        json!("no-transcript")
                    };
                }
            }
            break;
        }
    }
    println!("{out}");
    if out["tokens"].is_null() {
        3
    } else {
        0
    }
}
fn atomic(path: &Path, data: &str) -> io::Result<()> {
    let tmp = path.with_file_name(format!(
        ".{}.tmp",
        getrandom::u64().map_err(|_| io::Error::other("entropy unavailable"))?
    ));
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.create_new(true).write(true).open(&tmp)?;
    let res = file.write_all(data.as_bytes());
    drop(file);
    let res = res.and_then(|_| fs::rename(&tmp, path));
    if res.is_err() {
        let _ = fs::remove_file(tmp);
    }
    res
}
fn marker(root: &Path, me: &str) -> (&'static str, Value) {
    let bad = ("unreadable", Value::Null);
    if !valid_id(me) {
        return bad;
    }
    let dir = root.join("pause");
    let path = dir.join(format!("{me}.json"));
    let data = match fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            match fs::read_dir(dir) {
                Err(e) if e.kind() != io::ErrorKind::NotFound => return bad,
                Ok(entries) => {
                    if entries.into_iter().any(|e| e.is_err()) {
                        return bad;
                    }
                }
                _ => {}
            }
            return ("none", Value::Null);
        }
        Err(e) => {
            eprintln!(
                "session-handoff: pause marker {} unreadable: {e}",
                path.display()
            );
            return bad;
        }
    };
    if let Ok(rec) = serde_json::from_slice::<Value>(&data) {
        if rec["version"].as_u64() == Some(1) && rec["agentId"] == me {
            for reason in ["after-task", "stop"] {
                if rec["reason"] == reason {
                    return (reason, rec);
                }
            }
        }
    }
    eprintln!(
        "session-handoff: pause marker {} is not a version-1 marker of this agent",
        path.display()
    );
    bad
}
fn paused(root: &Path, me: &str, honor: bool) -> u8 {
    if me.is_empty() {
        return fail(69, "not a Paseo agent session; no pause signal applies");
    }
    let (state, mut rec) = marker(root, me);
    if state == "none" {
        println!("none")
    } else {
        println!("pause {state}")
    }
    if honor && rec.is_object() && rec.get("honoredAt").is_none() {
        rec["honoredAt"] = json!(now());
        if let Err(e) = atomic(
            &root.join("pause").join(format!("{me}.json")),
            &format!("{rec:#}\n"),
        ) {
            return fail(74, format!("honoredAt not recorded: {e}"));
        }
    }
    0
}
fn drain(mut pipe: impl Read + Send + 'static) -> mpsc::Receiver<io::Result<Vec<u8>>> {
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut data = Vec::new();
        let _ = tx.send(pipe.read_to_end(&mut data).map(|_| data));
    });
    rx
}
fn paseo(args: &[&str]) -> Result<String> {
    let timeout = if args[0] == "wait" { 3660 } else { 120 };
    let deadline = Instant::now() + Duration::from_secs(timeout);
    let mut child = Command::new(var("PASEO_CLI"))
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let out = drain(child.stdout.take().unwrap());
    let err = drain(child.stderr.take().unwrap());
    let res = (|| -> io::Result<_> {
        let read = |rx: mpsc::Receiver<io::Result<Vec<u8>>>| {
            rx.recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .map_err(|_| io::ErrorKind::TimedOut)?
        };
        let stdout = read(out)?;
        let stderr = read(err)?;
        loop {
            if let Some(status) = child.try_wait()? {
                return Ok((status, stdout, stderr));
            }
            if Instant::now() >= deadline {
                return Err(io::ErrorKind::TimedOut.into());
            }
            thread::sleep(Duration::from_millis(5));
        }
    })();
    let (status, out, err) = res.map_err(|e| {
        let _ = child.kill();
        let _ = child.wait();
        e.to_string()
    })?;
    if !status.success() {
        let text = std::str::from_utf8(&err)
            .map(std::borrow::Cow::Borrowed)
            .unwrap_or_else(|_| encoding_rs::EUC_KR.decode(&err).0);
        return Err(format!(
            "paseo {} exited {status}: {}",
            args[0],
            text.trim().chars().take(300).collect::<String>()
        ));
    }
    String::from_utf8(out).map_err(|e| e.to_string())
}
fn query(args: &[&str]) -> Result<Value> {
    serde_json::from_str(&paseo(args)?).map_err(|e| e.to_string())
}
fn list(args: &[&str]) -> Result<Vec<Value>> {
    let rows: Vec<Value> = serde_json::from_str(&paseo(args)?).map_err(|e| e.to_string())?;
    if rows.iter().any(|r| !r.is_object()) {
        return Err(format!("invalid row from paseo {}", args[0]));
    }
    Ok(rows)
}
fn successors(me: &str) -> Result<Vec<Value>> {
    list(&[
        "ls",
        "-a",
        "-g",
        "--label",
        &format!("handoff-from={me}"),
        "--json",
    ])
}
fn agents() -> Result<Vec<Value>> {
    list(&["ls", "-a", "-g", "--json"])
}
fn field<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v[k].as_str().ok_or_else(|| format!("missing {k}"))
}
fn valid_epic(s: &str) -> bool {
    let host = r"[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?";
    Regex::new(&format!(
        r"^(?:{host}(?:\.{host})+/)?[a-zA-Z0-9_.][a-zA-Z0-9_.-]*/[a-zA-Z0-9_.-]+#[1-9][0-9]*$"
    ))
    .unwrap()
    .is_match(s)
}
fn encode(s: &str) -> String {
    s.bytes().map(|b| format!("{b:02x}")).collect()
}
fn decode(label: &str) -> Option<String> {
    if !label.is_ascii() || !label.len().is_multiple_of(2) {
        return None;
    }
    let bytes = (0..label.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&label[i..i + 2], 16).ok())
        .collect::<Option<Vec<_>>>()?;
    String::from_utf8(bytes).ok().filter(|e| valid_epic(e))
}
fn canonical(s: &str) -> &str {
    match s.split_once('/') {
        Some((h, r)) if h.eq_ignore_ascii_case("github.com") && r.contains('/') => r,
        _ => s,
    }
}
fn spelling<'a>(given: &'a str, own: Option<&'a str>) -> &'a str {
    let Some(own) = own else {
        return canonical(given);
    };
    let fits = if given.matches('/').count() == 1 {
        let suffix = if own.matches('/').count() == 2 {
            own.split_once('/').unwrap().1
        } else {
            own
        };
        given.eq_ignore_ascii_case(suffix)
    } else {
        canonical(given).eq_ignore_ascii_case(canonical(own))
    };
    canonical(if fits { own } else { given })
}
fn origin(config: &str) -> Option<String> {
    let section = Regex::new(r#"^\[remote\s+"origin"\]$"#).unwrap();
    let url = Regex::new(r"(?i)^url\s*=\s*(.*)$").unwrap();
    let remote =
        Regex::new(r"^(?:https://([^/\s]+)/|git@([^:/\s]+):)([^/\s]+/[^/\s]+?)(?:\.git)?$")
            .unwrap();
    let mut active = false;
    for line in config.lines().map(str::trim) {
        if line.starts_with('[') {
            active = section.is_match(line)
        } else if active {
            if let Some(m) = url.captures(line) {
                let c = remote.captures(m[1].trim())?;
                let host = c.get(1).or_else(|| c.get(2))?.as_str();
                return Some(if host.eq_ignore_ascii_case("github.com") {
                    c[3].into()
                } else {
                    format!("{host}/{}", &c[3])
                });
            }
        }
    }
    None
}
fn title(root: &Path, repo: &str, n: &str) -> String {
    let project = dirs(&root.join("project"))
        .into_iter()
        .find_map(|p| {
            let config = fs::read(p.join(".git/config")).ok()?;
            origin(&String::from_utf8_lossy(&config))?
                .eq_ignore_ascii_case(repo)
                .then(|| p.file_name().unwrap().to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| repo.rsplit('/').next().unwrap().into());
    let issue = crate::survey_output(
        Command::new("gh").args(["issue", "view", n, "-R", repo, "--json", "title"]),
        15,
    )
    .ok()
    .filter(|r| r.status.success())
    .and_then(|r| serde_json::from_slice::<Value>(&r.stdout).ok())
    .unwrap_or_default();
    let full = format!("{project} #{n} {}", issue["title"].as_str().unwrap_or(""));
    let clean = full
        .split(|c: char| c.is_control() || c.is_whitespace() || c == '\u{feff}')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if clean.chars().count() > 80 {
        clean.chars().take(79).collect::<String>() + "…"
    } else {
        clean
    }
}
fn workspace(
    root: &Path,
    me: &str,
    epic: &str,
    agents: &[Value],
    cwd: &str,
) -> Result<Option<(String, bool)>> {
    let (repo, n) = epic.rsplit_once('#').unwrap();
    let label = encode(epic);
    let ours: Vec<_> = agents
        .iter()
        .filter(|a| a["labels"]["relay-epic"] == label)
        .collect();
    let named = Regex::new(&format!(r"^\S+ #{n}(?:\s|$)")).unwrap();
    let mut fits = vec![];
    for w in list(&["workspace", "ls", "--json"])? {
        if !named.is_match(field(&w, "name")?) {
            continue;
        }
        let id = field(&w, "workspaceId")?;
        if !ours.iter().any(|a| a["workspaceId"] == id) {
            continue;
        }
        if agents
            .iter()
            .any(|a| a["id"] == me && a["workspaceId"] == id)
        {
            return Ok(None);
        }
        if field(&w, "cwd")? == cwd {
            fits.push(id.to_owned())
        }
    }
    for a in ours {
        if a["labels"].get("relay-task").is_none() {
            if let Some(best) = fits.iter().find(|id| a["workspaceId"] == **id) {
                return Ok(Some((best.clone(), false)));
            }
        }
    }
    let title = title(root, repo, n);
    if title.starts_with('-') {
        return Err("title would read as an option".into());
    }
    let made = query(&[
        "workspace",
        "create",
        "--isolation",
        "local",
        "--path",
        cwd,
        "--title",
        &title,
        "--no-background",
        "--json",
    ])?;
    let id = field(&made, "workspaceId")?;
    if !Regex::new("^wks_[0-9a-f]{16}$").unwrap().is_match(id) {
        return Err("invalid workspaceId".into());
    }
    Ok(Some((id.into(), true)))
}
fn prompt_arg(
    root: &Path,
    me: &str,
    args: &[&str],
    prompt: &str,
    windows: bool,
) -> io::Result<String> {
    if !windows {
        return Ok(prompt.into());
    }
    let cli = var("PASEO_CLI");
    let length = std::iter::once(cli.as_str())
        .chain(args.iter().copied())
        .chain([prompt])
        .map(|s| {
            // Windows quotes whitespace and doubles backslashes before a quote.
            let quoted = s.contains([' ', '\t']) || s.is_empty();
            let mut size = s.encode_utf16().count() + usize::from(quoted) * 2;
            let mut slashes = 0;
            for c in s.chars() {
                if c == '"' {
                    size += slashes + 1;
                }
                slashes = if c == '\\' { slashes + 1 } else { 0 };
            }
            size + if quoted { slashes } else { 0 }
        })
        .sum::<usize>()
        + args.len()
        + 1;
    // cmd.exe cannot carry line breaks through the Paseo .cmd shim.
    if length <= 6000 && !prompt.contains(['\r', '\n']) {
        return Ok(prompt.into());
    }
    let dir = root.join("handoff");
    fs::create_dir_all(&dir)?;
    let path = dir.join(format!("{me}.md"));
    atomic(&path, prompt)?;
    Ok(format!("Your task prompt from the previous session is in the UTF-8 file {}. It was handed over by file because it exceeds the Windows command-line limit. Read the whole file before doing anything else and follow it as this message.",path.display()))
}
fn submit(
    root: &Path,
    me: &str,
    args: Vec<&str>,
    prompt: &str,
    windows: bool,
    created: Option<&str>,
    run: impl FnOnce(&[&str]) -> Result<Value>,
) -> std::result::Result<Result<Value>, (u8, String)> {
    let sent = prompt_arg(root, me, &args, prompt, windows).map_err(|e| {
        (
            71,
            format!("{e}; no successor opened{}", workspace_notice(created)),
        )
    })?;
    let mut argv = args;
    argv.push(&sent);
    Ok(run(&argv))
}
fn workspace_notice(created: Option<&str>) -> String {
    created
        .map(|id| format!("; workspace {id} was created for it and may be left empty"))
        .unwrap_or_default()
}
fn spawn(root: &Path, me: &str, opts: &[&str]) -> u8 {
    let (mut path, mut name, mut given) = ("", "", None);
    for pair in opts.chunks(2) {
        match pair {
            ["--prompt-file", v] => path = v,
            ["--title", v] => name = v,
            ["--epic", v] => given = Some(*v),
            _ => return usage(),
        }
    }
    let Ok(raw) = fs::read_to_string(path) else {
        return usage();
    };
    let prompt = raw.trim();
    if prompt.is_empty() || prompt.starts_with('-') || given.is_some_and(|e| !valid_epic(e)) {
        return usage();
    }
    if me.is_empty() || var("PASEO_CLI").is_empty() {
        return fail(69, "not a Paseo agent session; no successor opened");
    }
    let (state, _) = marker(root, me);
    if state != "none" {
        return fail(
            77,
            format!("the dashboard paused this session (pause {state}); no successor opened"),
        );
    }
    match successors(me) {
        Err(e) => return fail(71, format!("{e}; no successor opened")),
        Ok(prior) if !prior.is_empty() => {
            return fail(
                73,
                format!("successor already opened ({}); none opened", prior[0]["id"]),
            )
        }
        _ => {}
    }
    match open(root, me, prompt, name, given) {
        Ok(code) => code,
        Err(e) => fail(71, format!("{e}; no successor opened")),
    }
}
fn open(root: &Path, me: &str, prompt: &str, name: &str, given: Option<&str>) -> Result<u8> {
    let info = query(&["inspect", me, "--json"])?;
    let providers = list(&["provider", "ls", "--json"])?;
    let provider = field(&info, "Provider")?;
    let model = format!("{provider}/{}", field(&info, "Model")?);
    let mut cwd = var("PASEO_AGENT_CWD");
    if cwd.is_empty() {
        cwd = env::current_dir()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .into_owned()
    }
    let from = format!("handoff-from={me}");
    let mut args = vec!["run", "--no-wait", "--json", "--provider", &model];
    if providers
        .iter()
        .any(|p| p["provider"] == provider && p["modes"].as_str().is_some_and(|a| !a.is_empty()))
    {
        args.extend(["--mode", field(&info, "Mode")?])
    }
    args.extend(["--cwd", &cwd, "--label", &from]);
    if let Some(t) = info["Thinking"].as_str().filter(|s| !s.is_empty()) {
        args.extend(["--thinking", t])
    }
    if !name.is_empty() {
        args.extend(["--title", name])
    }
    let agents = agents()
        .map_err(|e| {
            eprintln!(
                "session-handoff: agent list unreadable ({e}); successor opened {}",
                if given.is_some() {
                    "in this agent's workspace"
                } else {
                    "without relay-epic"
                }
            )
        })
        .ok();
    let inherited = agents.as_ref()
        .and_then(|a| a.iter().find(|v| v["id"] == me))
        .and_then(|a| a["labels"].get("relay-epic"))
        .and_then(|v| {
            let label = v.as_str().filter(|s| {
                !s.is_empty() && s.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            });
            if label.is_none() && !v.is_null() && given.is_none() {
                eprintln!("session-handoff: this agent's relay-epic label is not hex; successor opened without it");
            }
            label
        });
    let own = inherited.and_then(decode);
    let explicit = given.map(|e| spelling(e, own.as_deref()));
    let epic = explicit.or(own.as_deref());
    let label = explicit
        .map(encode)
        .or_else(|| inherited.map(str::to_owned))
        .map(|s| format!("relay-epic={s}"));
    if let Some(l) = &label {
        args.extend(["--label", l])
    }
    let selected = if let (Some(e), Some(a)) = (epic, agents) {
        let base = root.ancestors().nth(2).ok_or("invalid relay root")?;
        workspace(base,me,e,&a,&cwd).unwrap_or_else(|e| {
            eprintln!("session-handoff: epic workspace not resolved ({e}); successor opens in this agent's workspace");
            None
        })
    } else {
        None
    };
    let created = selected
        .as_ref()
        .filter(|(_, new)| *new)
        .map(|(id, _)| id.as_str());
    if let Some((id, _)) = &selected {
        args.extend(["--workspace", id]);
    }
    let result = match submit(root, me, args, prompt, cfg!(windows), created, query) {
        Ok(result) => result,
        Err((code, message)) => return Ok(fail(code, message)),
    };
    let new = match result.and_then(|v| field(&v, "agentId").map(str::to_owned)) {
        Ok(s) => s,
        Err(e) => {
            let state = match successors(me) {
                Ok(a) if a.is_empty() => "no successor is listed".into(),
                Ok(a) if a[0]["id"].is_string() => {
                    let id = a[0]["id"].as_str().unwrap();
                    if paseo(&["agent", "detach", id]).is_ok() {
                        format!("successor {id} is listed and detached")
                    } else {
                        format!("successor {id} is listed but still attached")
                    }
                }
                _ => "the agent list could not be read".into(),
            };
            let left = workspace_notice(created);
            return Ok(fail(70,format!("open attempted but it failed or its result was unreadable ({e}); {state}{left}")));
        }
    };
    if let Err(e) = paseo(&["agent", "detach", &new]) {
        eprintln!("session-handoff: successor {new} opened but not detached: {e}")
    } else {
        start_retire(root, me, false);
    }
    println!("{new}");
    Ok(0)
}
fn start_retire(root: &Path, me: &str, ended: bool) -> bool {
    let res = (|| -> io::Result<()> {
        let dir = root.join("retire");
        fs::create_dir_all(&dir)?;
        let log = fs::OpenOptions::new()
            .append(true)
            .create(true)
            .open(dir.join(format!("{me}.log")))?;
        let mut cmd = Command::new(env::current_exe()?);
        cmd.args(["session-handoff", "retire", "--agent", me]);
        if ended {
            cmd.arg("--ended");
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // SAFETY: setsid is async-signal-safe; no allocations in the child.
            unsafe {
                cmd.pre_exec(|| {
                    if libc::setsid() < 0 {
                        Err(io::Error::last_os_error())
                    } else {
                        Ok(())
                    }
                });
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000200);
        }
        cmd.stdin(Stdio::null())
            .stdout(log.try_clone()?)
            .stderr(log)
            .spawn()?;
        Ok(())
    })();
    if let Err(e) = res {
        eprintln!("session-handoff: this tab will not close by itself (retire not started: {e})");
        false
    } else {
        true
    }
}
fn pending(root: &Path, me: &str) -> bool {
    match fs::read_dir(root.join("pending").join(me)) {
        Ok(mut entries) => {
            entries.any(|e| e.map_or(true, |e| e.file_name().to_string_lossy().ends_with(".json")))
        }
        Err(e) => e.kind() != io::ErrorKind::NotFound,
    }
}
fn close(root: &Path, me: &str) -> u8 {
    if var("PASEO_CLI").is_empty() || me.is_empty() {
        return fail(69, "not a Paseo agent session; tab left open");
    }
    if !valid_id(me) {
        return usage();
    }
    let agents = match agents() {
        Ok(a) => a,
        Err(e) => return fail(71, format!("agent list unreadable ({e}); tab left open")),
    };
    if !agents
        .iter()
        .any(|a| a["id"] == me && a["labels"].get("relay-epic").is_some())
    {
        return fail(65, "not a relay chain session; tab left open");
    }
    if pending(root, me) {
        return fail(75, "a pending record waits for the user; tab left open");
    }
    if !start_retire(root, me, true) {
        return 71;
    }
    println!("this tab closes once this turn ends");
    0
}
fn retire(root: &Path, me: &str, ended: bool) -> u8 {
    if !valid_id(me) {
        return usage();
    }
    if var("PASEO_CLI").is_empty() {
        return fail(69, "PASEO_CLI unset; nothing archived");
    }
    let result = (|| -> Result<String> {
        if let Err(e) = paseo(&["wait", me, "--timeout", "3600"]) {
            return Ok(format!("skipped: wait failed ({e})"));
        }
        if ended {
            if pending(root, me) {
                return Ok("skipped: a pending record waits for the user".into());
            }
        } else if successors(me)?.is_empty() {
            return Ok("skipped: no successor listed".into());
        }
        let info = query(&["inspect", me, "--json"])?;
        if info["Status"] != "idle" || info["Archived"] != false {
            return Ok(format!(
                "skipped: Status {}, Archived {}",
                info["Status"], info["Archived"]
            ));
        }
        paseo(&["archive", me])?;
        Ok("archived".into())
    })();
    match result {
        Ok(s) => {
            println!("{} {me} {s}", now());
            0
        }
        Err(e) => {
            println!("{} {me} failed: {e}", now());
            71
        }
    }
}
pub fn main() -> ExitCode {
    let Some(base) = harness::root() else {
        return ExitCode::from(71);
    };
    let root = &base.join("_workspace/relay");
    let me = &var("PASEO_AGENT_ID");
    let args = env::args().skip(2).collect::<Vec<_>>();
    ExitCode::from(
        match args
            .iter()
            .map(String::as_str)
            .collect::<Vec<_>>()
            .as_slice()
        {
            ["context"] => context(),
            ["context", "--agent", id, "--json"] => agent_context(id),
            ["paused"] => paused(root, me, false),
            ["paused", "--honor"] => paused(root, me, true),
            ["spawn", rest @ ..] => spawn(root, me, rest),
            ["close"] => close(root, me),
            ["retire", "--agent", id] => retire(root, id, false),
            ["retire", "--agent", id, "--ended"] => retire(root, id, true),
            _ => usage(),
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_pointer_accounts_for_workspace_and_handles_write_failure() {
        let root = env::temp_dir().join(format!("하네스 handoff {}", getrandom::u64().unwrap()));
        fs::create_dir(&root).unwrap();
        let long = "이어서 진행해 ".to_owned() + &"x".repeat(6100);
        let send =
            |args: &[&str], prompt: &str, windows| prompt_arg(&root, "me", args, prompt, windows);
        assert_eq!(send(&[], &long, false).unwrap(), long);
        assert_eq!(send(&[], "이어서 진행해", true).unwrap(), "이어서 진행해");
        let dir = root.join("handoff");
        assert!(!dir.exists());
        fs::write(&dir, "blocked").unwrap();
        let id = "wks_0123456789abcdef";
        let failure = submit(
            &root,
            "me",
            vec!["run", "--workspace", id],
            &long,
            true,
            Some(id),
            |_| panic!("must not run"),
        )
        .unwrap_err();
        assert_eq!(failure.0, 71);
        assert!(failure.1.contains("no successor opened") && failure.1.contains(id));
        fs::remove_file(&dir).unwrap();
        let path = dir.join("me.md");
        let pointer = send(&[], &long, true).unwrap();
        assert!(pointer.contains(path.to_str().unwrap()) && pointer.len() < 600);
        assert_eq!(fs::read_to_string(&path).unwrap(), long);
        let cli = var("PASEO_CLI");
        let edge = "a".repeat(
            5999 - cli.encode_utf16().count()
                - usize::from(cli.contains([' ', '\t']) || cli.is_empty()) * 2,
        );
        assert_eq!(send(&[], &edge, true).unwrap(), edge);
        assert_eq!(
            send(&["--workspace", "wks_0123456789abcdef"], &edge, true).unwrap(),
            pointer
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), edge);
        assert_eq!(fs::read_dir(dir).unwrap().count(), 1);
        fs::remove_dir_all(root).unwrap();
    }
}
