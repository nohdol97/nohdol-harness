use serde_json::{json, Value};
use std::{
    env,
    io::{self, Read},
    path::Path,
    process::{Command, ExitCode, Output, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

// Drain concurrently, but bound the wait even if a descendant retains the pipe.
pub(crate) fn survey_output(cmd: &mut Command, seconds: u64) -> io::Result<Output> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut pipe = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel();
    let deadline = Instant::now() + Duration::from_secs(seconds);
    thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = tx.send(pipe.read_to_end(&mut buf).map(|_| buf));
    });
    let result = (|| {
        let stdout = rx
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .map_err(|_| io::ErrorKind::TimedOut)??;
        loop {
            if let Some(status) = child.try_wait()? {
                return Ok(Output {
                    status,
                    stdout,
                    stderr: vec![],
                });
            }
            if Instant::now() >= deadline {
                return Err(io::ErrorKind::TimedOut.into());
            }
            thread::sleep(Duration::from_millis(2));
        }
    })();
    if result.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    result
}

fn nearby(repo: &Path, name: &str) -> Vec<String> {
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    let mut names = vec![];
    match path.extension().and_then(|s| s.to_str()) {
        Some("py") if !stem.starts_with("test_") && !stem.ends_with("_test") => {
            names = vec![format!("test_{stem}.py"), format!("{stem}_test.py")]
        }
        Some("go") if !stem.ends_with("_test") => names.push(format!("{stem}_test.go")),
        Some("js" | "jsx" | "ts" | "tsx")
            if !stem.ends_with(".test") && !stem.ends_with(".spec") =>
        {
            for kind in ["spec", "test"] {
                for ext in ["js", "jsx", "ts", "tsx"] {
                    names.push(format!("{stem}.{kind}.{ext}"));
                }
            }
        }
        Some("py" | "go" | "js" | "jsx" | "ts" | "tsx") => {
            names.push(path.file_name().unwrap().to_string_lossy().into_owned())
        }
        _ => return vec![],
    }
    let mut found: Vec<_> = names
        .into_iter()
        .map(|file| path.with_file_name(file))
        .filter(|p| repo.join(p).symlink_metadata().is_ok_and(|m| m.is_file()))
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    found.sort();
    found
}

fn inspect(
    repo: &Path,
    base: &str,
    paths: &[String],
    run: impl Fn(&[&str]) -> Option<Output> + Sync,
) -> Option<Value> {
    if base.is_empty() || base.starts_with('-') {
        return None;
    }
    let rev = run(&["rev-parse", "--verify", &format!("{base}^{{commit}}")])?;
    if !rev.status.success() {
        return None;
    }
    let revision = std::str::from_utf8(&rev.stdout).ok()?.trim();
    let diff = ["diff", "--no-ext-diff", "--no-textconv", "--no-renames"];
    let scoped = |args: &[&str]| {
        let mut argv = args.to_vec();
        argv.push("--");
        argv.extend(paths.iter().map(String::as_str));
        run(&argv)
    };
    let names = |args: &[&str]| {
        let out = scoped(args)?;
        if !out.status.success() {
            return None;
        }
        Some(
            String::from_utf8(out.stdout)
                .ok()?
                .split('\0')
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect::<Vec<_>>(),
        )
    };
    let (changed, untracked, check) = thread::scope(|s| {
        let a = s.spawn(|| names(&[&diff[..], &["--name-only", revision, "-z"]].concat()));
        let b = s.spawn(|| names(&["ls-files", "--others", "--exclude-standard", "-z"]));
        let check = scoped(&[&diff[..], &["--check", revision]].concat())?;
        Some((a.join().ok()??, b.join().ok()??, check.status.code()?))
    })?;
    let diff_check = match check {
        0 => "clean",
        2 => "findings",
        _ => return None,
    };
    let mut candidates = json!({});
    let mut unmapped = vec![];
    for name in changed.iter().chain(&untracked) {
        let tests = nearby(repo, name);
        if tests.is_empty() {
            unmapped.push(name)
        } else {
            candidates[name] = json!(tests)
        }
    }
    Some(
        json!({"changed":changed,"untracked":untracked,"candidates":candidates,"unmapped":unmapped,"diff_check":diff_check}),
    )
}

pub fn main() -> ExitCode {
    let args: Vec<_> = env::args().skip(2).collect();
    let split = args.iter().position(|s| s == "--").unwrap_or(args.len());
    let mut base = "HEAD";
    let mut repo = None;
    let mut opts = args[..split].iter();
    while let Some(arg) = opts.next() {
        if arg == "--base" {
            base = opts.next().map_or("", String::as_str)
        } else if let Some(b) = arg.strip_prefix("--base=") {
            base = b
        } else if arg.starts_with('-') || repo.replace(Path::new(arg)).is_some() {
            return ExitCode::from(2);
        }
    }
    let Some(repo) = repo else {
        return ExitCode::from(2);
    };
    let paths = args.get(split + 1..).unwrap_or_default();
    match inspect(repo, base, paths, |args| {
        survey_output(
            Command::new("git")
                .current_dir(repo)
                .args(["--no-optional-locks", "--literal-pathspecs"])
                .args(args),
            30,
        )
        .ok()
    }) {
        Some(v) => {
            println!("{v}");
            ExitCode::SUCCESS
        }
        None => {
            eprintln!("preflight unavailable");
            ExitCode::FAILURE
        }
    }
}

#[test]
fn concurrent_after_revision_and_fail_closed() {
    let ready = std::sync::Barrier::new(3);
    let result = inspect(Path::new("."), "HEAD", &[], |args| {
        if args[0] != "rev-parse" {
            ready.wait();
            if args[0] == "ls-files" {
                return None;
            }
        }
        survey_output(Command::new("git").arg("--version"), 5).ok()
    });
    assert!(result.is_none());
}
