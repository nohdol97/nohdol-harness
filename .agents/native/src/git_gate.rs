use std::{
    ffi::OsString,
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

// Drain concurrently: a staged diff can exceed pipe capacity.
pub fn git(root: &Path, args: &[&str]) -> Option<String> {
    let mut child = Command::new("git")
        .args(["-c", "core.quotepath=false"])
        .args(args)
        .current_dir(root)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .ok()?;
    let mut pipe = child.stdout.take()?;
    let reader = thread::spawn(move || {
        let mut buf = Vec::new();
        pipe.read_to_end(&mut buf).ok()?;
        Some(String::from_utf8_lossy(&buf).into_owned())
    });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return if status.success() {
                    reader.join().ok()?
                } else {
                    None
                }
            }
            Ok(None) if start.elapsed() < Duration::from_secs(15) => {
                thread::sleep(Duration::from_millis(2))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

pub fn commit_root(args: &[OsString], marker: &str) -> Option<PathBuf> {
    if args.first()? != "--commit-msg" {
        return None;
    }
    let msg = fs::read(args.get(1)?).ok()?;
    let cwd = Path::new(".");
    let mut prefixes = vec!["#".to_string()];
    for key in ["core.commentChar", "core.commentString"] {
        let val = git(cwd, &["config", "--get", key]).unwrap_or_default();
        match val.trim() {
            "auto" => prefixes.extend("#;@!$%^&|:".chars().map(|c| c.to_string())),
            "" => (),
            p => prefixes.push(p.to_string()),
        }
    }
    // Git passes the template and verbose diff to commit-msg before cleanup.
    for line in String::from_utf8_lossy(&msg).split(['\r', '\n']) {
        if prefixes.iter().any(|p| {
            line.strip_prefix(p)
                .is_some_and(|s| s.trim() == "------------------------ >8 ------------------------")
        }) {
            break;
        }
        if !prefixes.iter().any(|p| line.starts_with(p)) && line.contains(marker) {
            return None;
        }
    }
    let root =
        PathBuf::from(git(cwd, &["rev-parse", "--show-toplevel"])?.trim_end_matches(['\r', '\n']));
    if let Some(dir) = git(&root, &["rev-parse", "--git-dir"]) {
        let gd = root.join(dir.trim_end_matches(['\r', '\n']));
        if [
            "MERGE_HEAD",
            "CHERRY_PICK_HEAD",
            "REVERT_HEAD",
            "rebase-merge",
            "rebase-apply",
        ]
        .iter()
        .any(|m| gd.join(m).exists())
        {
            return None;
        }
    }
    Some(root)
}

fn corporate() -> Option<bool> {
    let paths = git(
        Path::new("."),
        &[
            "rev-parse",
            "--path-format=absolute",
            "--show-toplevel",
            "--git-common-dir",
        ],
    )?;
    let mut lines = paths.lines();
    let top = Path::new(lines.next()?);
    let common = Path::new(lines.next()?);
    if lines.next().is_some() {
        return None;
    }
    let root = if common.ends_with(".git") {
        common.parent()?
    } else {
        top
    };
    if !root.join(".agents/githooks").is_dir() || !root.join("REGISTRY.md").is_file() {
        return None;
    }
    Some(harness::common::read_install_profile(root).as_deref() == Some("사내"))
}

pub fn push() -> i32 {
    if corporate() == Some(true) {
        eprintln!("push 차단 — 사내 설치처의 루트 하네스입니다(REGISTRY.md 「설치처 프로필」).\n루트 AGENTS.md §5에 따라 개선은 _workspace/harness-updates.md에 남기세요. 서브프로젝트라면 실행 디렉토리를 확인하세요.");
        65
    } else {
        0
    }
}
