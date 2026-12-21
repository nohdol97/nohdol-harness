use std::{io, process::Command};

#[path = "../src/daemon.rs"]
#[allow(dead_code)]
mod daemon;

#[test]
fn missing_binary_is_silent() {
    let out = Command::new(env!("CARGO_BIN_EXE_harness"))
        .arg("agentsview-daemon")
        .env("PATH", std::env::temp_dir().join("없는 폴더"))
        .output()
        .unwrap();
    assert!(out.status.success() && out.stdout.is_empty() && out.stderr.is_empty());
}

#[test]
fn daemon_status_and_utf8_notice() {
    for (success, text, restart) in [
        (true, "daemon is running (pid 123)", false),
        (
            true,
            "agentsview running at http://127.0.0.1:4664 pid: 1234 version: 0.38.1 uptime: 3h",
            false,
        ),
        (true, "daemon not running", true),
        (true, "No agentsview daemon is running.\n", true),
        (true, "daemon stopped", true),
        (false, "running", true),
        (true, "", true),
        (false, "daemon not running", true),
    ] {
        let mut started = 0;
        let mut out = Vec::new();
        daemon::ensure(
            Ok((success, text.into())),
            || {
                started += 1;
                Ok(())
            },
            &mut out,
        );
        assert_eq!(started, u8::from(restart), "{text}");
        let notice = String::from_utf8(out).unwrap();
        assert_eq!(notice.lines().count(), usize::from(restart));
        assert_eq!(notice.contains("기동"), restart);
    }
}

#[test]
fn status_timeout_and_start_error_fail_open() {
    let mut out = Vec::new();
    daemon::ensure(
        Err(io::ErrorKind::TimedOut.into()),
        || panic!("started"),
        &mut out,
    );
    daemon::ensure(
        Ok((false, String::new())),
        || Err(io::ErrorKind::PermissionDenied.into()),
        &mut out,
    );
    assert!(out.is_empty());
}
