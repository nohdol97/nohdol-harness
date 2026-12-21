// SessionStart, ADR 018. Probe the index once, without refreshing it.
use std::{
    env,
    io::{self, Read, Write},
    process::{Command, ExitCode, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

fn snapshot() -> Option<String> {
    let mut cmd = Command::new("git");
    if let Some(dir) = env::var_os("CLAUDE_PROJECT_DIR").filter(|s| !s.is_empty()) {
        cmd.current_dir(dir);
    }
    let mut child = cmd
        .args([
            "-c",
            "core.quotepath=false",
            "--no-optional-locks",
            "-c",
            "status.renames=true",
            "status",
            "--porcelain=v2",
            "--branch",
            "--no-ahead-behind",
            "--untracked-files=no",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    // Drain large status output while enforcing the original ten-second timeout.
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut pipe = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    let reader = thread::Builder::new().spawn(move || {
        let mut bytes = Vec::new();
        if pipe.read_to_end(&mut bytes).is_ok() {
            let _ = tx.send(bytes);
        }
    });
    if reader.is_ok() {
        if let Ok(bytes) = rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            while Instant::now() < deadline {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        return status
                            .success()
                            .then(|| String::from_utf8_lossy(&bytes).into_owned())
                    }
                    Ok(None) => thread::sleep(Duration::from_millis(2)),
                    Err(_) => break,
                }
            }
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    None
}

pub fn main() -> ExitCode {
    if let Some(status) = snapshot() {
        let mut branch = None;
        let mut n = 0;
        for line in status.lines() {
            if let Some(name) = line.strip_prefix("# branch.head ") {
                branch = Some(name).filter(|s| !s.is_empty() && *s != "(detached)");
            } else if line.starts_with("1 ") || line.starts_with("2 ") || line.starts_with("u ") {
                n += 1;
            }
        }
        if n > 0 {
            let location = branch
                .map(|b| format!("브랜치 `{b}`에 "))
                .unwrap_or_default();
            let _ = writeln!(
                io::stdout().lock(),
                "[work-tracker 리마인더] {location}미커밋 변경 {n}개가 남아 있습니다 — \
                이전 세션의 진행 중 작업일 수 있습니다. 이어서 하는 작업이면 work-tracker \
                흐름 3(재개 — 열린 epic 이슈의 마지막 진행 로그 확인)으로, 마무리·중단하는 \
                작업이면 흐름 2(진행 로그: 완료/다음/막힘)로 상태를 남기세요 — 멀티세션 \
                작업만 해당하며, 한 세션에 끝나는 변경은 커밋/PR로 충분합니다. \
                이 리마인더는 미커밋 변경이 감지될 때만 뜹니다."
            );
        }
    }
    ExitCode::SUCCESS
}
