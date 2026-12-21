//! SessionStart is best effort. Only a successful restart warrants a notice.
use regex::Regex;
use std::{
    io::{self, Read, Write},
    process::{Command, ExitCode, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

fn status() -> io::Result<(bool, String)> {
    let (mut reader, writer) = io::pipe()?;
    let (tx, rx) = mpsc::channel();
    let mut child = Command::new("agentsview")
        .args(["daemon", "status"])
        .stdin(Stdio::null())
        .stdout(writer.try_clone()?)
        .stderr(writer)
        .spawn()?;
    // Drain both streams while polling, even if a descendant holds the pipe open.
    let deadline = Instant::now() + Duration::from_secs(10);
    if let Err(err) = thread::Builder::new().spawn(move || {
        let mut bytes = Vec::new();
        let _ = tx.send(reader.read_to_end(&mut bytes).map(|_| bytes));
    }) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(err);
    }
    loop {
        if let Some(code) = child.try_wait()? {
            let bytes = rx
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .map_err(|_| io::ErrorKind::TimedOut)??;
            return Ok((code.success(), String::from_utf8_lossy(&bytes).into_owned()));
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(io::ErrorKind::TimedOut.into());
        }
        thread::sleep(Duration::from_millis(10));
    }
}

fn start() -> io::Result<()> {
    let mut cmd = Command::new("agentsview");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x8 | 0x200); // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe extern "C" {
            fn setsid() -> i32;
        }
        // SAFETY: setsid is async-signal-safe and touches no Rust state.
        unsafe {
            cmd.pre_exec(|| {
                if setsid() < 0 {
                    Err(io::Error::last_os_error())
                } else {
                    Ok(())
                }
            });
        }
    }
    cmd.args(["daemon", "start"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
}

pub(crate) fn ensure(
    result: io::Result<(bool, String)>,
    launch: impl FnOnce() -> io::Result<()>,
    mut out: impl Write,
) {
    let Ok((success, text)) = result else { return };
    let low = text.to_lowercase();
    let stopped = Regex::new(r"\bnot\s+running\b|\bno\b[^\n]*\brunning\b|\bstopped\b").unwrap();
    if success && low.contains("running") && !stopped.is_match(&low) {
        return;
    }
    if launch().is_ok() {
        let _ = writeln!(
            out,
            "[세션 훅 상태] agentsview 데몬: 미실행 상태여서 새로 기동함"
        );
    }
}

pub fn main() -> ExitCode {
    ensure(status(), start, io::stdout());
    ExitCode::SUCCESS
}
