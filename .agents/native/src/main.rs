mod daemon;
mod worklog;
mod session;
mod gate_reminder;
mod inflight;
mod preflight;
mod timing;
use preflight::survey_output;
mod pending_gate;
mod tier_gate;
mod suite_slot;
mod diagram;
use std::{env, process::ExitCode};

fn main() -> ExitCode {
    match env::args_os().nth(1).as_deref().and_then(|s| s.to_str()) {
        Some("agentsview-daemon") => daemon::main(),
        Some("worklog-reminder") => worklog::main(),
        Some("memory-index") => session::memory(),
        Some("statusline") => session::statusline(),
        Some("gate-reminder") => gate_reminder::main(),
        Some("inflight") => inflight::main(),
        Some("preflight") => preflight::main(),
        Some("timing") => timing::main(),
        Some("pending-gate") => pending_gate::main(),
        Some("tier-gate") => tier_gate::main(),
        Some("suite-slot") => suite_slot::main(),
        Some("diagram-check") => diagram::main(),
        _ => {
            eprintln!("usage: harness gate-reminder --record|--check");
            ExitCode::from(64)
        }
    }
}
