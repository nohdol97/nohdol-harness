// Dashboard pending records v1. Fingerprints cover the exact bytes read by the dashboard.
use crate::secret_gate::PATTERNS;
use chrono::{DateTime, SecondsFormat, Utc};
use regex::{Regex, RegexSet};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    env,
    ffi::OsString,
    fs,
    io::{self, Read, Write},
    path::Path,
    process::ExitCode,
    time::SystemTime,
};

type Result<T> = std::result::Result<T, (u8, String)>;
fn reject(msg: &str) -> (u8, String) {
    (65, format!("rejected: {msg}"))
}
fn io_error(e: io::Error) -> (u8, String) {
    (74, e.to_string())
}
fn now() -> DateTime<Utc> {
    SystemTime::now().into()
}
fn timestamp() -> String {
    now().to_rfc3339_opts(SecondsFormat::Secs, false)
}
fn matches(v: &Value, pattern: &str) -> bool {
    v.as_str()
        .is_some_and(|s| Regex::new(pattern).unwrap().is_match(s))
}
fn text(v: &Value, limit: usize) -> bool {
    v.as_str()
        .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= limit)
}
fn time_valid(v: &Value) -> bool {
    if !matches(
        v,
        r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(?::[0-5][0-9](?:\.[0-9]+)?)?(?:Z|[+-][0-9]{2}:[0-9]{2})$",
    ) {
        return false;
    }
    let mut s = v.as_str().unwrap().to_owned();
    if s.starts_with("0000") {
        return false;
    }
    if s.as_bytes()[16] != b':' {
        s.insert_str(16, ":00");
    }
    DateTime::parse_from_rfc3339(&s).is_ok_and(|t| t <= now() + chrono::Duration::seconds(60))
}
fn validate(r: &mut Value) -> Result<()> {
    let n = r
        .as_object()
        .ok_or_else(|| reject("expected an object"))?
        .len();
    if !text(&r["what"], 300) || r["why"].as_str().is_none_or(|s| s.chars().count() > 1000) {
        return Err(reject("invalid what or why"));
    }
    match r.get("task") {
        Some(Value::Null) => (),
        Some(t) if matches(t, r"^[A-Z]+[0-9]+[a-z]?$") => (),
        _ => return Err(reject("invalid task")),
    }
    match r.get_mut("epic") {
        Some(Value::Null) => (),
        Some(Value::Object(e))
            if e.len() == 2
                && e.get("issue")
                    .and_then(Value::as_u64)
                    .is_some_and(|i| i > 0) =>
        {
            let repo = e
                .get("repo")
                .and_then(Value::as_str)
                .ok_or_else(|| reject("missing repo"))?;
            let re=Regex::new(r"^(?:([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+)/)?([A-Za-z0-9_.][A-Za-z0-9_.-]*/[A-Za-z0-9_.-]+)$").unwrap();
            let c = re.captures(repo).ok_or_else(|| reject("invalid repo"))?;
            if c.get(1)
                .is_some_and(|h| h.as_str().eq_ignore_ascii_case("github.com"))
            {
                e.insert("repo".into(), json!(&c[2]));
            }
        }
        _ => return Err(reject("invalid epic")),
    }
    match r["kind"].as_str() {
        Some("confirm") if n == 10 => {
            if !r["impact"]
                .as_array()
                .is_some_and(|a| (1..=20).contains(&a.len()) && a.iter().all(|v| text(v, 200)))
            {
                return Err(reject("invalid impact"));
            }
            if !time_valid(&r["impactCheckedAt"]) {
                return Err(reject("invalid or future impactCheckedAt"));
            }
            if !text(&r["undo"], 500)
                || !r["irreversible"].is_boolean()
                || !matches(&r["confirmWord"], r"^\S{1,80}$")
            {
                return Err(reject("invalid undo, irreversible or confirmWord"));
            }
        }
        Some("question") if n == 7 => {
            let opts = r["options"]
                .as_array()
                .ok_or_else(|| reject("invalid options"))?;
            if !r["freeText"].is_boolean()
                || opts.len() > 6
                || (opts.is_empty() && r["freeText"] != true)
            {
                return Err(reject("invalid freeText or option count"));
            }
            let mut ids = HashSet::new();
            for opt in opts {
                if opt.as_object().is_none_or(|o| o.len() != 3)
                    || !matches(&opt["id"], r"^[A-Za-z0-9_-]{1,40}$")
                    || !text(&opt["label"], 200)
                    || !opt["suggested"].is_boolean()
                    || !ids.insert(&opt["id"])
                {
                    return Err(reject("invalid or duplicate option"));
                }
            }
        }
        _ => return Err(reject("invalid kind or unexpected fields")),
    }
    Ok(())
}
fn screen(v: &Value, patterns: &RegexSet) -> Result<()> {
    match v {
        Value::String(s) => {
            let lower = s.to_ascii_lowercase();
            if lower.contains("<private>") || lower.contains("</private>") {
                return Err(reject("private content"));
            }
            if let Some(i) = patterns.matches(s).iter().next() {
                return Err(reject(PATTERNS[i].0));
            }
        }
        Value::Array(a) => {
            for x in a {
                screen(x, patterns)?;
            }
        }
        Value::Object(o) => {
            for x in o.values() {
                screen(x, patterns)?;
            }
        }
        _ => (),
    }
    Ok(())
}
fn fingerprint(data: &[u8]) -> String {
    format!("{:x}", Sha256::digest(data))[..16].into()
}
fn random() -> Result<u64> {
    getrandom::u64().map_err(|e| (74, e.to_string()))
}
fn write(path: &Path, data: &[u8]) -> Result<()> {
    let dir = path.parent().unwrap();
    fs::create_dir_all(dir).map_err(io_error)?;
    let tmp = dir.join(format!(".{:016x}.tmp", random()?));
    let mut opts = fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(io_error)?;
    let result = f.write_all(data);
    drop(f);
    if let Err(e) = result.and_then(|_| fs::rename(&tmp, path)) {
        let _ = fs::remove_file(tmp);
        return Err(io_error(e));
    }
    Ok(())
}
fn run(args: &[OsString]) -> Result<()> {
    let usage = || {
        (64,"usage: relay-pending add [FILE] | update ID [FILE] | check ID FINGERPRINT | resolve ID".into())
    };
    let cmd = args.first().and_then(|s| s.to_str()).ok_or_else(usage)?;
    let id = args.get(1).and_then(|s| s.to_str()).unwrap_or("");
    let hex = |s: &str, n| {
        s.len() == n
            && s.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    };
    match cmd {
        "add" if args.len() <= 2 => (),
        "update" if (2..=3).contains(&args.len()) && hex(id, 12) => (),
        "resolve" if args.len() == 2 && hex(id, 12) => (),
        "check"
            if args.len() == 3 && hex(id, 12) && args[2].to_str().is_some_and(|fp| hex(fp, 16)) => {
        }
        _ => return Err(usage()),
    }
    let agent = env::var("PASEO_AGENT_ID").unwrap_or_default();
    if !Regex::new(r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
        .unwrap()
        .is_match(&agent)
    {
        return Err((69, "missing or invalid PASEO_AGENT_ID".into()));
    }
    let root = harness::root().ok_or_else(|| (74, "missing harness root".into()))?;
    let dir = root.join("_workspace/relay/pending").join(&agent);
    let id = if cmd == "add" {
        format!("{:012x}", random()? >> 16)
    } else {
        id.into()
    };
    let path = dir.join(format!("{id}.json"));
    let target = |e: io::Error| {
        if e.kind() == io::ErrorKind::NotFound {
            (66, format!("no record {id} of this agent"))
        } else {
            io_error(e)
        }
    };
    let created = match cmd {
        "check" => {
            return if fs::read(path)
                .is_ok_and(|data| Some(fingerprint(&data).as_str()) == args[2].to_str())
            {
                Ok(())
            } else {
                Err((1, String::new()))
            }
        }
        "resolve" => return fs::remove_file(path).map_err(target),
        "update" => serde_json::from_slice::<Value>(&fs::read(&path).map_err(target)?)
            .ok()
            .and_then(|v| v["createdAt"].as_str().map(str::to_owned))
            .unwrap_or_else(timestamp),
        _ => timestamp(),
    };
    let data = if let Some(file) = args.get(if cmd == "add" { 1 } else { 2 }) {
        fs::read(file).map_err(io_error)?
    } else {
        let mut buf = Vec::new();
        io::stdin().read_to_end(&mut buf).map_err(io_error)?;
        buf
    };
    let mut r: Value = serde_json::from_slice(&data).map_err(|_| reject("invalid JSON"))?;
    validate(&mut r)?;
    r["version"] = json!(1);
    r["createdAt"] = json!(created);
    r["agentId"] = json!(agent);
    r["id"] = json!(id);
    let patterns = RegexSet::new(PATTERNS.iter().map(|p| p.1)).map_err(|e| (70, e.to_string()))?;
    screen(&r, &patterns)?;
    let mut bytes = serde_json::to_vec_pretty(&r).map_err(|_| reject("invalid JSON"))?;
    bytes.push(b'\n');
    if bytes.len() > 16 * 1024 {
        return Err(reject("over 16 KiB"));
    }
    write(&path, &bytes)?;
    println!("{id} {}", fingerprint(&bytes));
    Ok(())
}
pub fn main() -> ExitCode {
    match run(&env::args_os().skip(2).collect::<Vec<_>>()) {
        Ok(()) => ExitCode::SUCCESS,
        Err((code, msg)) => {
            if !msg.is_empty() {
                eprintln!("relay-pending: {msg}");
            }
            ExitCode::from(code)
        }
    }
}
