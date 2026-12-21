// One writer per task. Invalid metadata is never echoed or used as a gate.
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    env, fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::ExitCode,
    time::{SystemTime, UNIX_EPOCH},
};
#[path = "runtime_metrics.rs"]
mod runtime_metrics;

fn session() -> Option<BufReader<fs::File>> {
    let id = env::var("CODEX_THREAD_ID").ok()?;
    if id.len() != 36 || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
        return None;
    }
    let home = env::var_os("CODEX_HOME")
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::home_dir().map(|p| p.join(".codex")))?;
    let suffix = format!("{id}.jsonl");
    let mut dirs = vec![home.join("sessions")];
    let mut found = None;
    while let Some(path) = dirs.pop() {
        for entry in fs::read_dir(path).ok()? {
            let entry = entry.ok()?;
            let kind = entry.file_type().ok()?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if kind.is_dir() {
                dirs.push(entry.path());
            } else if name.starts_with("rollout-") && name.ends_with(&suffix) {
                if found.is_some() || !kind.is_file() {
                    return None;
                }
                found = Some(entry.path());
            }
        }
    }
    Some(BufReader::new(fs::File::open(found?).ok()?))
}

fn received() -> Option<i64> {
    let mut active = None;
    for line in session()?.lines() {
        let line = line.ok()?;
        if !line.contains("\"event_msg\"")
            || !["\"task_started\"", "\"task_complete\"", "\"turn_aborted\""]
                .iter()
                .any(|k| line.contains(k))
        {
            continue;
        }
        let row: Value = serde_json::from_str(&line).ok()?;
        if row.get("type")? == "event_msg" {
            match row["payload"]["type"].as_str()? {
                "task_started" => {
                    active = Some(
                        chrono::DateTime::parse_from_rfc3339(row["timestamp"].as_str()?)
                            .ok()?
                            .timestamp_millis(),
                    )
                }
                "task_complete" | "turn_aborted" => active = None,
                _ => {}
            }
        }
    }
    active
}

type Row = (String, i64);
fn read(path: &Path) -> Option<Vec<Row>> {
    if !path.is_file() || path.is_symlink() {
        return None;
    }
    fs::read_to_string(path)
        .ok()?
        .lines()
        .map(|l| serde_json::from_str(l).ok())
        .collect()
}
fn seconds(ms: i64) -> f64 {
    ms as f64 / 1000.0
}
fn measure(rows: &[Row]) -> Option<Value> {
    let mut times = HashMap::new();
    let mut result = json!({"reviews":[]});
    let mut previous = 0;
    for (i, (event, t)) in rows.iter().enumerate() {
        let event = event.as_str();
        let t = *t;
        if !(previous..1_000_000_000_000_000).contains(&t) || times.contains_key("done") {
            return None;
        }
        previous = t;
        match event {
            "received" if i == 0 => {}
            "start" if !times.contains_key("start") => {}
            _ if !times.contains_key("start") => return None,
            "implement"
                if !["implement", "green", "review", "changes", "pass"]
                    .iter()
                    .any(|&k| times.contains_key(k)) =>
            {
                if let Some(r) = times.get("received") {
                    result["to_implementation"] = json!(seconds(t - r));
                }
            }
            "green" => {
                if !times.contains_key("green") {
                    if let Some(r) = times.get("implement") {
                        result["implementation_to_green"] = json!(seconds(t - r));
                    }
                }
            }
            "review" if !times.contains_key("review") => {
                times.remove("pass");
            }
            "changes" | "pass" => {
                result["reviews"]
                    .as_array_mut()?
                    .push(json!(seconds(t - times.remove("review")?)));
                if event == "changes" {
                    times.entry("rework").or_insert(t);
                }
            }
            "done" if !times.contains_key("review") => {
                for (key, name) in [
                    ("start", "observed"),
                    ("received", "total"),
                    ("commit", "commit_to_done"),
                ] {
                    if let Some(r) = times.get(key) {
                        result[name] = json!(seconds(t - r));
                    }
                }
                if let (Some(a), Some(b)) = (times.get("rework"), times.get("pass")) {
                    result["rework_to_pass"] = json!(seconds(b - a));
                }
            }
            "commit" => {}
            _ => return None,
        }
        times.insert(event, t);
    }
    Some(result)
}

fn record(root: &Path, task: &str, event: &str) -> Option<Value> {
    if task.is_empty()
        || task.starts_with('.')
        || !task
            .chars()
            .all(|c| c.is_alphanumeric() || "_.-".contains(c))
        || event == "received"
    {
        return None;
    }
    let dir = root.join(task);
    let path = dir.join("timing.jsonl");
    if dir.is_symlink() || dir.canonicalize().ok()? != dir || path.is_symlink() {
        return None;
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis() as i64;
    let start = event == "start";
    let mut rows = if start { vec![] } else { read(&path)? };
    let offset = rows.len();
    if start {
        if let Some(t) = received().filter(|&t| t <= now) {
            rows.push(("received".into(), t));
        }
    }
    rows.push((event.to_owned(), now));
    let result = measure(&rows)?;
    let mut data = Vec::new();
    for row in &rows[offset..] {
        serde_json::to_writer(&mut data, row).ok()?;
        data.push(b'\n');
    }
    fs::OpenOptions::new()
        .create_new(start)
        .append(true)
        .open(path)
        .ok()?
        .write_all(&data)
        .ok()?;
    Some(result)
}

fn median(v: &mut [f64]) -> f64 {
    v.sort_unstable_by(f64::total_cmp);
    (v[(v.len() - 1) / 2] + v[v.len() / 2]) / 2.0
}
fn summary(root: &Path, prefix: Option<&str>) -> Option<Value> {
    let root = match root.canonicalize() {
        Ok(path) => path,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Some(json!({"excluded":0})),
        Err(_) => return None,
    };
    let mut samples: BTreeMap<String, Vec<f64>> = BTreeMap::new();
    let mut excluded = 0;
    for entry in fs::read_dir(root).ok()? {
        let dir = entry.ok()?.path();
        if !dir
            .file_name()?
            .to_string_lossy()
            .starts_with(prefix.unwrap_or(""))
        {
            continue;
        }
        let path = dir.join("timing.jsonl");
        if !path.exists() && !path.is_symlink() {
            continue;
        }
        let valid = !dir.is_symlink() && dir.canonicalize().ok().as_ref() == Some(&dir);
        let Some(data) = valid
            .then(|| read(&path))
            .flatten()
            .and_then(|r| measure(&r))
            .filter(|d| d.get("observed").is_some())
        else {
            excluded += 1;
            continue;
        };
        for (k, v) in data.as_object()? {
            let bucket = samples.entry(k.clone()).or_default();
            if let Some(rounds) = v.as_array() {
                let mut rounds: Vec<f64> =
                    rounds.iter().map(Value::as_f64).collect::<Option<_>>()?;
                if prefix.is_some() && !rounds.is_empty() {
                    bucket.push(median(&mut rounds));
                } else {
                    bucket.extend(rounds);
                }
            } else {
                bucket.push(v.as_f64()?);
            }
        }
    }
    let mut result = json!({"excluded":excluded});
    for (k, mut v) in samples {
        if !v.is_empty() {
            result[k] = json!({"n":v.len(),"median":median(&mut v)});
        }
    }
    Some(result)
}
fn compare(root: &Path, a: &str, b: &str) -> Option<Value> {
    if a.starts_with(b) || b.starts_with(a) {
        return None;
    }
    let baseline = summary(root, Some(a))?;
    let recent = summary(root, Some(b))?;
    let mut keys: BTreeSet<_> = baseline
        .as_object()?
        .keys()
        .chain(recent.as_object()?.keys())
        .map(String::as_str)
        .collect();
    keys.remove("excluded");
    keys.insert("observed");
    let mut insufficient = vec![];
    let mut regressions = vec![];
    for k in keys {
        if [&baseline, &recent]
            .iter()
            .any(|g| g[k]["n"].as_u64().unwrap_or(0) < 5)
        {
            insufficient.push(k);
            continue;
        }
        let quarter_ms = |v: f64| (v * 4000.0).round() as i64;
        let old = quarter_ms(baseline[k]["median"].as_f64()?);
        let new = quarter_ms(recent[k]["median"].as_f64()?);
        if new - old >= 4000 && 5 * new >= 6 * old {
            regressions.push(k);
        }
    }
    Some(
        json!({"baseline":baseline,"recent":recent,"insufficient":insufficient,"regressions":regressions}),
    )
}
fn run() -> Option<()> {
    let args = env::args_os()
        .skip(2)
        .map(|v| v.into_string().ok())
        .collect::<Option<Vec<_>>>()?;
    let root = env::var_os("HARNESS_ROOT")
        .map(PathBuf::from)
        .or_else(crate::inflight::harness_root)?
        .join("_workspace");
    let result = match args.as_slice() {
        [cmd] if cmd == "runtime" => runtime_metrics::report(session()?)?,
        [cmd] if cmd == "summary" => summary(&root, None)?,
        [cmd, a, b] if cmd == "compare" => compare(&root, a, b)?,
        [task, event] => {
            let value = record(&root.canonicalize().ok()?, task, event)?;
            if event != "done" {
                return Some(());
            }
            value
        }
        _ => return None,
    };
    println!("{result}");
    Some(())
}
pub fn main() -> ExitCode {
    if run().is_some() {
        ExitCode::SUCCESS
    } else {
        eprintln!("timing unavailable");
        ExitCode::FAILURE
    }
}
