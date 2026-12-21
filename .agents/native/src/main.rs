mod gate_reminder;
use std::{env, process::ExitCode};

fn main() -> ExitCode {
    match env::args_os().nth(1).as_deref().and_then(|s| s.to_str()) {
        Some("gate-reminder") => gate_reminder::main(),
        _ => {
            eprintln!("usage: harness gate-reminder --record|--check");
            ExitCode::from(64)
        }
    }
}
