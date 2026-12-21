pub mod common;

use std::{env, path::PathBuf};

// Installed hooks belong to the harness containing the executable, even from a subproject.
pub fn root() -> Option<PathBuf> {
    if let Ok(exe) = env::current_exe() {
        let bin = exe.parent()?;
        if bin.ends_with(".agents/native/bin") {
            return bin.ancestors().nth(3).map(PathBuf::from);
        }
    }
    env::var_os("CLAUDE_PROJECT_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::current_dir().ok())
}
