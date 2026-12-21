use std::{
    env,
    ffi::OsString,
    fs::{self, File, OpenOptions, TryLockError},
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};

fn parse() -> Option<(usize, f64, Duration, Vec<OsString>)> {
    let mut slots = env::var("SUITE_SLOTS")
        .unwrap_or_else(|_| "2".into())
        .parse()
        .ok()?;
    let mut limit: f64 = 3600.;
    let mut args = env::args_os().skip(2);
    loop {
        match args.next()?.to_str()? {
            "--slots" => slots = args.next()?.to_str()?.parse().ok()?,
            "--wait-limit" => limit = args.next()?.to_str()?.parse().ok()?,
            "--" => break,
            _ => return None,
        }
    }
    let cmd: Vec<_> = args.collect();
    let poll = env::var("SUITE_SLOT_POLL")
        .unwrap_or_else(|_| "2".into())
        .parse()
        .ok()?;
    let poll = Duration::try_from_secs_f64(poll).ok()?;
    (slots > 0 && !limit.is_nan() && !cmd.is_empty()).then_some((slots, limit, poll, cmd))
}

fn acquire(dir: &Path, slots: usize) -> io::Result<Option<File>> {
    for n in 0..slots {
        let mut options = OpenOptions::new();
        options.read(true).write(true).create(true).truncate(false);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        let file = options.open(dir.join(format!("slot-{n}.lock")))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::{MetadataExt, PermissionsExt};
            let meta = file.metadata()?;
            if !meta.is_file() || meta.nlink() != 1 {
                return Err(io::Error::other("invalid slot file"));
            }
            let _ = file.set_permissions(fs::Permissions::from_mode(0o666));
        }
        match file.try_lock() {
            Ok(()) => return Ok(Some(file)),
            Err(TryLockError::WouldBlock) => continue,
            Err(TryLockError::Error(e)) => return Err(e),
        }
    }
    Ok(None)
}

#[cfg(any(windows, test))]
fn resolve(path: &Path, dirs: impl IntoIterator<Item = PathBuf>, extensions: &str) -> PathBuf {
    for dir in dirs {
        let base = if path.components().count() > 1 {
            path.to_owned()
        } else {
            dir.join(path)
        };
        if base.extension().is_some() && base.is_file() {
            return base;
        }
        for ext in extensions.split(';').filter(|ext| !ext.is_empty()) {
            let mut candidate = base.clone().into_os_string();
            candidate.push(ext);
            let candidate = PathBuf::from(candidate);
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    path.to_owned()
}

fn launch(cmd: &[OsString], _slot: Option<&File>) -> io::Result<i32> {
    #[cfg(windows)]
    let mut child = Command::new(resolve(
        Path::new(&cmd[0]),
        env::split_paths(&env::var_os("PATH").unwrap_or_default()),
        &env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into()),
    ));
    #[cfg(not(windows))]
    let mut child = Command::new(&cmd[0]);
    #[cfg(unix)]
    if let Some(slot) = _slot {
        use std::os::{fd::AsRawFd, unix::process::CommandExt};
        let fd = slot.as_raw_fd();
        // Only the child inherits the locked descriptor. fcntl is async-signal-safe
        // and slot remains open through spawn, even if the wrapper is later killed.
        unsafe {
            child.pre_exec(move || {
                if libc::fcntl(fd, libc::F_SETFD, 0) == -1 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    let status = child.args(&cmd[1..]).env("SUITE_SLOT_HELD", "1").status()?;
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(signal) = status.signal() {
            return Ok(128 + signal);
        }
    }
    Ok(status.code().unwrap_or(71))
}

fn run() -> io::Result<i32> {
    let Some((slots, limit, poll, cmd)) = parse() else {
        eprintln!("usage: harness suite-slot [--slots N] [--wait-limit SECONDS] -- COMMAND ... (check SUITE_SLOTS and SUITE_SLOT_POLL)");
        return Ok(64);
    };
    if env::var_os("SUITE_SLOT_HELD").is_some_and(|v| !v.is_empty()) {
        return launch(&cmd, None);
    }
    let dir = env::var_os("SUITE_SLOT_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let base = if cfg!(unix) {
                PathBuf::from("/tmp")
            } else {
                env::temp_dir()
            };
            base.join("harness-suite-slots")
        });
    let start = Instant::now();
    fs::create_dir_all(&dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if !dir.symlink_metadata()?.is_dir() {
            return Err(io::Error::other("invalid slot directory"));
        }
        let _ = fs::set_permissions(&dir, fs::Permissions::from_mode(0o777));
    }
    let mut waiting = false;
    let mut slot = loop {
        if let Some(file) = acquire(&dir, slots)? {
            break file;
        }
        let remaining = limit - start.elapsed().as_secs_f64();
        if remaining <= 0. {
            eprintln!("suite-slot: no slot freed within {limit:.0}s; command not run");
            return Ok(75);
        }
        if !waiting {
            eprintln!("suite-slot: all {slots} slots busy, waiting");
            waiting = true
        }
        std::thread::sleep(
            poll.min(Duration::try_from_secs_f64(remaining).unwrap_or(Duration::MAX)),
        );
    };
    slot.set_len(0)?;
    let summary: String = cmd
        .join(std::ffi::OsStr::new(" "))
        .to_string_lossy()
        .chars()
        .take(200)
        .collect();
    writeln!(
        slot,
        "pid={} cwd={} cmd={summary}",
        std::process::id(),
        env::current_dir()?.display()
    )?;
    if waiting {
        eprintln!(
            "suite-slot: slot acquired after {:.0}s",
            start.elapsed().as_secs_f64()
        )
    }
    launch(&cmd, Some(&slot))
}

pub fn main() -> ! {
    std::process::exit(run().unwrap_or_else(|e| {
        eprintln!("suite-slot: cannot use slot directory or run command: {e}");
        71
    }))
}

#[test]
fn pathext_skips_unix_shim() {
    let dir = env::temp_dir().join(format!("슬롯 경로 {}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("tool"), "#!/bin/sh\n").unwrap();
    fs::write(dir.join("tool.cmd"), "@exit /b 7").unwrap();
    let lookup = |name: &str| resolve(Path::new(name), [dir.clone()], ".exe;.cmd");
    let found = lookup("tool");
    let explicit = lookup("tool.cmd");
    let missing = lookup("missing");
    fs::remove_dir_all(&dir).unwrap();
    assert_eq!(found, dir.join("tool.cmd"));
    assert_eq!(explicit, found);
    assert_eq!(missing, Path::new("missing"));
}
