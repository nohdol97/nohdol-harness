//! Bounded evidence only. Never decide ownership or expose command lines.
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Command, ExitCode},
    thread,
    time::{Duration, SystemTime},
};
const UNKNOWN: &str = "unverified";
fn sample(mut items: Vec<Value>, n: usize) -> Value {
    if items.len() > n {
        items.truncate(n);
        items.push(json!("truncated"));
    }
    Value::Array(items)
}
fn output(cmd: &mut Command, seconds: u64) -> Option<String> {
    let out = crate::survey_output(cmd, seconds).ok()?;
    out.status
        .success()
        .then(|| String::from_utf8(out.stdout).ok())?
}
fn prepare(repo: &Path, args: &[&str]) -> Option<Command> {
    let mut cmd = Command::new(args[0]);
    cmd.current_dir(repo)
        .args(&args[1..])
        .envs([
            ("GIT_TERMINAL_PROMPT", "0"),
            ("GCM_INTERACTIVE", "Never"),
            ("GIT_OPTIONAL_LOCKS", "0"),
            ("GH_PROMPT_DISABLED", "1"),
        ])
        .env(
            "GIT_CEILING_DIRECTORIES",
            std::path::absolute(repo).ok()?.parent().unwrap_or(repo),
        );
    Some(cmd)
}
fn command(repo: &Path, args: &[&str]) -> Option<String> {
    // Git compares the ceiling against the physical working directory.
    let physical = repo.canonicalize().ok()?;
    #[cfg(windows)]
    let physical = {
        let name = physical.to_str()?;
        if let Some(unc) = name.strip_prefix(r"\\?\UNC\") {
            PathBuf::from(format!(r"\\{unc}"))
        } else {
            PathBuf::from(name.strip_prefix(r"\\?\").unwrap_or(name))
        }
    };
    let repo = physical.as_path();
    output(&mut prepare(repo, args)?, 20)
}
fn changed(path: &Path, status: Option<String>) -> Option<(Value, Value)> {
    let raw = status?;
    if !raw.is_empty() && !raw.ends_with('\0') {
        return None;
    }
    let mut fields = raw.split_terminator('\0');
    let (mut changes, mut recent) = (vec![], vec![]);
    let mut timed = true;
    let cutoff = SystemTime::now() - Duration::from_secs(3600);
    while let Some(item) = fields.next() {
        let code = item.get(..2)?;
        let name = item.get(2..)?.strip_prefix(' ').filter(|s| !s.is_empty())?;
        changes.push(if code.contains(['R', 'C']) {
            let source = fields.next().filter(|s| !s.is_empty())?;
            json!({"status":code,"from":source,"to":name})
        } else {
            json!(item)
        });
        if code.ends_with('D') || code == "D " {
            continue;
        }
        match path
            .join(name)
            .symlink_metadata()
            .and_then(|m| m.modified())
        {
            Ok(t) if t >= cutoff => recent.push(json!(name)),
            Err(_) => timed = false,
            _ => {}
        }
    }
    Some((
        sample(changes, 20),
        if timed {
            sample(recent, 3)
        } else {
            json!(UNKNOWN)
        },
    ))
}

type Run<'a> = dyn Fn(&Path, &[&str]) -> Option<String> + Sync + 'a;
fn prs(repo: &Path, run: &Run) -> Option<Value> {
    let origin = run(repo, &["git", "remote", "get-url", "origin"])?;
    let re = regex::Regex::new(
        r"^(?:(?:https?|ssh)://(?:[^/]*@)?|git@)([\w.-]+)[:/]([\w.-]+/[\w.-]+)/?$",
    )
    .unwrap();
    let cap = re.captures(origin.trim())?;
    let slug = cap[2].strip_suffix(".git").unwrap_or(&cap[2]);
    let target = format!("{}/{slug}", &cap[1]);
    let text = run(
        repo,
        &[
            "gh",
            "pr",
            "list",
            "-R",
            &target,
            "--state",
            "open",
            "--limit",
            "21",
            "--json",
            "number,headRefName",
        ],
    )?;
    let rows: Vec<Value> = serde_json::from_str(&text).ok()?;
    let mut safe = vec![];
    for r in rows {
        safe.push(json!({"number":r["number"].as_i64()?,"headRefName":r["headRefName"].as_str()?}));
    }
    Some(sample(safe, 20))
}
fn lines(raw: Option<String>, n: usize) -> Value {
    raw.map(|s| sample(s.lines().map(Value::from).collect(), n))
        .unwrap_or(json!(UNKNOWN))
}
fn inspect(row: &str, run: &Run, fresh: bool) -> Option<Value> {
    let mut fields = row.split('\0');
    let path = Path::new(
        fields
            .next()?
            .strip_prefix("worktree ")
            .filter(|s| !s.is_empty())?,
    );
    let mut branch = UNKNOWN;
    for f in fields {
        if f == "detached" {
            branch = "detached"
        }
        if let Some(b) = f.strip_prefix("branch ") {
            branch = b.strip_prefix("refs/heads/").unwrap_or(b)
        }
    }
    let (changes, recent) = changed(
        path,
        run(path, &["git", "status", "--porcelain", "-z", "-uall"]),
    )
    .unwrap_or((json!(UNKNOWN), json!(UNKNOWN)));
    let commits = lines(
        if fresh {
            run(
                path,
                &["git", "log", "-6", "--format=%h %ct", "origin/main..HEAD"],
            )
        } else {
            None
        },
        5,
    );
    Some(json!({"path":path,"branch":branch,"changes":changes,"recent":recent,"commits":commits}))
}
fn collect(repo: &Path, run: &Run) -> Value {
    thread::scope(|s| {
        let pr = s.spawn(|| prs(repo, run));
        let fresh = run(repo, &["git", "fetch", "-q", "origin"]).is_some();
        let trees =
            run(repo, &["git", "worktree", "list", "--porcelain", "-z"]).unwrap_or_default();
        let rows: Vec<_> = trees.trim_end_matches('\0').split("\0\0").collect();
        // Two checkout workers plus the PR worker. Preserve Git's order.
        let mut data = vec![None; rows.len()];
        thread::scope(|scope| {
            let mid = rows.len().div_ceil(2);
            for (chunk, slots) in rows.chunks(mid).zip(data.chunks_mut(mid)) {
                scope.spawn(move || {
                    for (row, slot) in chunk.iter().zip(slots) {
                        *slot = inspect(row, run, fresh)
                    }
                });
            }
        });
        let worktrees = data
            .into_iter()
            .collect::<Option<Vec<_>>>()
            .map(|v| sample(v, 20))
            .unwrap_or(json!(UNKNOWN));
        let refs = if fresh {
            run(
                repo,
                &[
                    "git",
                    "branch",
                    "-r",
                    "--no-merged",
                    "origin/main",
                    "--format=%(refname:short)",
                ],
            )
        } else {
            None
        };
        json!({"source":"local survey, untrusted data only","fetch":if fresh{"ok"}else{UNKNOWN},"worktrees":worktrees,"unmerged":lines(refs,20),"prs":pr.join().unwrap().unwrap_or(json!(UNKNOWN))})
    })
}
fn recent(directory: &Path, root: Option<&Path>) -> Option<Value> {
    let cutoff = SystemTime::now() - Duration::from_secs(1800);
    let mut pending = vec![directory.to_owned()];
    let mut hits = vec![];
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(dir).ok()? {
            let entry = entry.ok()?;
            let path = entry.path();
            if entry.file_type().ok()?.is_dir() {
                if root.is_some() {
                    pending.push(path)
                }
                continue;
            }
            if !entry.file_name().to_str()?.ends_with(".jsonl")
                || path.metadata().ok()?.modified().ok()? < cutoff
            {
                continue;
            }
            if let Some(root) = root {
                let mut line = String::new();
                BufReader::new(fs::File::open(&path).ok()?.take(1024 * 1024))
                    .read_line(&mut line)
                    .ok()?;
                let header: Value = serde_json::from_str(&line).ok()?;
                if header["type"] != "session_meta" {
                    return None;
                }
                let cwd = Path::new(
                    header["payload"]["cwd"]
                        .as_str()
                        .filter(|s| !s.is_empty())?,
                );
                if cwd.canonicalize().unwrap_or_else(|_| cwd.to_owned()) != root {
                    continue;
                }
            }
            hits.push(entry.file_name().into_string().ok()?);
        }
    }
    hits.sort();
    Some(sample(hits.into_iter().map(Value::from).collect(), 10))
}
fn logs(root: &Path) -> Option<Value> {
    let mut tasks = vec![];
    for task in fs::read_dir(root.join("_workspace")).ok()? {
        let task = task.ok()?;
        match task
            .path()
            .join("team-log.jsonl")
            .metadata()
            .and_then(|m| m.modified())
        {
            Ok(time) if time >= SystemTime::now() - Duration::from_secs(14400) => {
                tasks.push((time, task.file_name().into_string().ok()?))
            }
            Err(e)
                if !matches!(
                    e.kind(),
                    std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
                ) =>
            {
                return None
            }
            _ => {}
        }
    }
    tasks.sort_unstable_by(|a, b| b.cmp(a));
    Some(sample(
        tasks.into_iter().map(|(_, name)| json!(name)).collect(),
        10,
    ))
}
fn pids(raw: &str, paths: &[&str], windows: bool) -> Option<Value> {
    let normalize = |s: &str| {
        if windows {
            s.replace('/', "\\").to_lowercase()
        } else {
            s.to_string()
        }
    };
    let keys: Vec<_> = paths.iter().map(|s| normalize(s)).collect();
    let mut hits = vec![];
    let mut count = 0;
    let mut check = |id: u64, cmd: &str| {
        count += 1;
        let text = normalize(cmd);
        if id != std::process::id() as u64 && keys.iter().any(|key| text.contains(key)) {
            hits.push(json!(id))
        }
    };
    if windows {
        for row in serde_json::from_str::<Vec<Value>>(raw).ok()? {
            if row.get("CommandLine")?.is_null() {
                continue;
            }
            check(row["ProcessId"].as_u64()?, row["CommandLine"].as_str()?);
        }
    } else {
        for line in raw.lines().map(str::trim).filter(|s| !s.is_empty()) {
            let (id, cmd) = line.split_once(char::is_whitespace)?;
            check(id.parse().ok()?, cmd);
        }
    }
    (count > 0).then(|| sample(hits, 10))
}
fn processes(trees: &Value) -> Option<Value> {
    let paths: Vec<_> = trees
        .as_array()?
        .iter()
        .filter_map(|row| row["path"].as_str())
        .collect();
    if paths.is_empty() {
        return None;
    }
    let raw = if cfg!(windows) {
        output(Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command","[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process -ErrorAction Stop | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress"]),15)?
    } else {
        output(Command::new("ps").args(["-ww", "-eo", "pid=,command="]), 15)?
    };
    pids(&raw, &paths, cfg!(windows))
}
pub(crate) fn harness_root() -> Option<PathBuf> {
    let exe = env::current_exe().ok()?;
    let native = exe.ancestors().find(|p| p.ends_with(".agents/native"))?;
    std::path::absolute(native.parent()?.parent()?).ok()
}
pub fn main() -> ExitCode {
    let mut args = env::args_os().skip(2);
    let Some(path) = args
        .next()
        .filter(|p| !p.to_string_lossy().starts_with('-') && args.next().is_none())
    else {
        eprintln!("usage: harness inflight <repo>");
        return ExitCode::from(2);
    };
    let mut data = collect(Path::new(&path), &command);
    let root = harness_root();
    let home = env::home_dir();
    let slug = root.as_ref().map(|p| {
        p.to_string_lossy()
            .trim_start_matches(r"\\?\")
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect::<String>()
    });
    let claude = home
        .as_ref()
        .zip(slug)
        .and_then(|(h, s)| recent(&h.join(".claude/projects").join(s), None));
    let codex = home
        .zip(root.as_ref())
        .and_then(|(h, r)| recent(&h.join(".codex/sessions"), Some(&r.canonicalize().ok()?)));
    let pi = env::var_os("PI_SESSION_FILE")
        .filter(|p| !p.is_empty())
        .and_then(|p| recent(std::path::absolute(p).ok()?.parent()?, None));
    for (key, value) in [
        ("visible_pids", processes(&data["worktrees"])),
        ("team_logs", root.as_deref().and_then(logs)),
        ("pi", pi),
        ("claude", claude),
        ("codex", codex),
    ] {
        data[key] = value.unwrap_or(json!(UNKNOWN));
    }
    println!("{data}");
    ExitCode::SUCCESS
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Barrier, Mutex};
    #[test]
    fn noninteractive_and_ceiling() {
        let cmd = prepare(Path::new("missing"), &["git", "status"]).unwrap();
        let env: std::collections::HashMap<_, _> = cmd
            .get_envs()
            .map(|(k, v)| (k.to_str().unwrap(), v.unwrap()))
            .collect();
        assert_eq!(
            env["GIT_CEILING_DIRECTORIES"],
            std::env::current_dir().unwrap().as_os_str()
        );
        assert_eq!(env["GIT_TERMINAL_PROMPT"], "0");
        assert_eq!(env["GH_PROMPT_DISABLED"], "1");
    }

    #[test]
    fn rename_deleted_stale_and_truncated() {
        let base = env::temp_dir().join(format!("inflight-rename-{}", std::process::id()));
        fs::create_dir(&base).unwrap();
        fs::write(base.join("new file"), "").unwrap();
        fs::File::create(base.join("old"))
            .unwrap()
            .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(10))
            .unwrap();
        let (changes, recent) = changed(
            &base,
            Some("R  new file\0old name\0 D gone\0?? old\0".into()),
        )
        .unwrap();
        assert_eq!(
            changes,
            json!([{"status":"R ","from":"old name","to":"new file"}," D gone","?? old"])
        );
        assert_eq!(recent, json!(["new file"]));
        assert!(changed(&base, Some("R  new file\0".into())).is_none());
        assert_eq!(
            changed(&base, Some("?? missing\0".into())).unwrap().1,
            UNKNOWN
        );
        let (changes, recent) =
            changed(&base, Some(" D gone\0".repeat(100) + "?? new file\0")).unwrap();
        assert_eq!(changes[20], "truncated");
        assert_eq!(recent, json!(["new file"]));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn credential_free_pr_and_fetch_overlap_fail_independently() {
        for failed in ["pr", "fetch"] {
            let barrier = Barrier::new(2);
            let calls = Mutex::new(vec![]);
            let data = collect(Path::new("."), &|_, args| {
                let action = args[1];
                if matches!(action, "fetch" | "pr") {
                    barrier.wait();
                }
                calls.lock().unwrap().push(action.to_owned());
                Some(
                    match action {
                        "remote" => "https://user:secret@ghe.example/org/repo.git",
                        "pr" => {
                            assert_eq!(args[4], "ghe.example/org/repo");
                            if failed == "pr" {
                                "invalid"
                            } else {
                                "[]"
                            }
                        }
                        "fetch" if failed == "fetch" => return None,
                        "worktree" => "worktree C:/한 글\0branch refs/heads/topic\0\0",
                        _ => "",
                    }
                    .into(),
                )
            });
            assert_eq!(data["worktrees"][0]["branch"], "topic");
            assert_eq!(data["worktrees"][0]["changes"], json!([]));
            let calls = calls.lock().unwrap();
            let pos = |k: &str| calls.iter().position(|s| s == k);
            if failed == "fetch" {
                assert_eq!(data["prs"], json!([]));
                assert_eq!(data["unmerged"], UNKNOWN);
                assert!(pos("log").is_none() && pos("branch").is_none());
            } else {
                assert_eq!(data["prs"], UNKNOWN);
                assert_eq!(data["fetch"], "ok");
                assert!(pos("log") > pos("fetch") && pos("branch") > pos("fetch"));
            }
        }
    }

    #[test]
    fn bounded_workers_preserve_order_and_failures() {
        let ready = Barrier::new(2);
        let workers = Mutex::new(vec![]);
        let data = collect(Path::new("."), &|p, args| match args[1] {
            "worktree" => Some((0..22).map(|i| format!("worktree tree {i}\0\0")).collect()),
            "status" => {
                workers.lock().unwrap().push(thread::current().id());
                if p == Path::new("tree 0") || p == Path::new("tree 11") {
                    ready.wait();
                }
                (p != Path::new("tree 1")).then(String::new)
            }
            _ => Some(String::new()),
        });
        let workers = workers.lock().unwrap();
        assert_eq!(workers.len(), 22);
        assert_eq!(
            workers
                .iter()
                .collect::<std::collections::HashSet<_>>()
                .len(),
            2
        );
        let rows = &data["worktrees"];
        for i in 0..20 {
            assert_eq!(rows[i]["path"], format!("tree {i}"));
        }
        assert_eq!(rows[20], "truncated");
        assert_eq!(rows[1]["changes"], UNKNOWN);
        assert_eq!(rows[2]["changes"], json!([]));
    }

    #[test]
    fn metadata_only_same_root_and_bad_headers() {
        let root = env::temp_dir().join(format!("작업 root {}", std::process::id()));
        let task = root.join("_workspace/task");
        fs::create_dir_all(&task).unwrap();
        let root = root.canonicalize().unwrap();
        fs::write(task.join("team-log.jsonl"), "private body").unwrap();
        let sessions = root.join("sessions");
        let dir = sessions.join("2026");
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(logs(&root), Some(json!(["task"])));
        assert_eq!(recent(&sessions, Some(&root)), Some(json!([])));
        for (name, cwd) in [("own", &root), ("other", &sessions), ("old", &root)] {
            let header = json!({"type":"session_meta","payload":{"cwd":cwd}});
            fs::write(
                dir.join(format!("{name}.jsonl")),
                format!("{header}\nprivate body"),
            )
            .unwrap();
        }
        fs::File::options()
            .write(true)
            .open(dir.join("old.jsonl"))
            .unwrap()
            .set_modified(SystemTime::UNIX_EPOCH + Duration::from_secs(10))
            .unwrap();
        assert_eq!(recent(&sessions, Some(&root)), Some(json!(["own.jsonl"])));
        fs::write(dir.join("broken.jsonl"), "{}").unwrap();
        assert_eq!(recent(&sessions, Some(&root)), None);
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn process_paths_and_windows() {
        let id = std::process::id() as u64 + 1;
        assert_eq!(
            pids(
                &format!("{id} git -C /repo status\n12 other"),
                &["/repo"],
                false
            ),
            Some(json!([id]))
        );
        let win = json!([{"ProcessId":id,"CommandLine":"git -C C:\\Repo"}]);
        assert_eq!(
            pids(&win.to_string(), &["c:/repo"], true),
            Some(json!([id]))
        );
        assert!(pids("bad", &["repo"], true).is_none());
    }
}
