mod integrity;
mod setup;
mod handoff;
mod daemon;
mod worklog;
mod session;
mod gate_reminder;
mod git_gate;
mod secret_gate;
mod tdd_gate;
mod inflight;
mod preflight;
mod timing;
use preflight::survey_output;
mod pending_gate;
mod epic_body;
mod relay_pending;
mod tier_gate;
mod suite_slot;
mod diagram;
use std::{env, process::ExitCode};

fn main() -> ExitCode {
    match env::args_os().nth(1).as_deref().and_then(|s| s.to_str()) {
        Some("session-start") => std::thread::scope(|scope| {
            if std::thread::Builder::new().spawn_scoped(scope, daemon::main).is_err() {
                daemon::main();
            }
            worklog::main()
        }),
        Some("agentsview-daemon") => daemon::main(),
        Some("worklog-reminder") => worklog::main(),
        Some("memory-index") => session::memory(),
        Some("statusline") => session::statusline(),
        Some("gate-reminder") => gate_reminder::main(),
        Some("push-gate") => ExitCode::from(git_gate::push() as u8),
        Some("secret-gate") => ExitCode::from(secret_gate::run(&env::args_os().skip(2).collect::<Vec<_>>()) as u8),
        Some("tdd-gate") => ExitCode::from(tdd_gate::run(&env::args_os().skip(2).collect::<Vec<_>>()) as u8),
        Some("inflight") => inflight::main(),
        Some("preflight") => preflight::main(),
        Some("timing") => timing::main(),
        Some("pending-gate") => pending_gate::main(),
        Some("epic-body") => epic_body::main(),
        Some("relay-pending") => relay_pending::main(),
        Some("integrity-check") => integrity::main(),
        Some("setup") => setup::main(),
        Some("session-handoff") => handoff::main(),
        Some("tier-gate") => tier_gate::main(),
        Some("suite-slot") => suite_slot::main(),
        Some("diagram-check") => diagram::main(),
        _ => {
            eprintln!("usage: harness gate-reminder --record|--check");
            ExitCode::from(64)
        }
    }
}
