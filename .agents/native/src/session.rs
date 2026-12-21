use serde_json::Value;
use std::{
    env, fs,
    io::{self, Write},
    path::{absolute, PathBuf},
    process::ExitCode,
};

fn slug(s: &str) -> String {
    s.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect()
}

fn index() -> Option<PathBuf> {
    let args: Vec<_> = env::args_os().skip(2).collect();
    let root = match args.as_slice() {
        [] => env::current_exe()
            .ok()?
            .ancestors()
            .find(|p| p.ends_with(".agents"))?
            .parent()?
            .to_owned(),
        [flag, path] if flag == "--root" => {
            absolute(path)
                .ok()?
                .components()
                .fold(PathBuf::new(), |mut out, c| {
                    if c == std::path::Component::ParentDir {
                        out.pop();
                    } else {
                        out.push(c);
                    }
                    out
                })
        }
        _ => {
            eprintln!("usage: harness memory-index [--root <path>]");
            return None;
        }
    };
    let config = env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::home_dir().map(|h| h.join(".claude")))?;
    Some(
        config
            .join("projects")
            .join(slug(root.to_str()?.trim_start_matches(r"\\?\")))
            .join("memory")
            .join("MEMORY.md"),
    )
}
pub fn memory() -> ExitCode {
    if let Some(path) = index() {
        if let Ok(data) = fs::read(&path) {
            let text = String::from_utf8_lossy(&data);
            let newline = if text.ends_with('\n') { "" } else { "\n" };
            let _ = write!(
                io::stdout(),
                "§8 lesson index: {}\n{text}{newline}",
                path.display()
            );
        }
    }
    ExitCode::SUCCESS
}

fn render(data: Value) -> Option<String> {
    data.as_object()?;
    for field in ["model", "context_window"] {
        if !data[field].is_null() && !data[field].is_object() {
            return None;
        }
    }
    let model = data["model"]["display_name"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("claude");
    let cw = &data["context_window"];
    let pct = cw["used_percentage"].as_f64().unwrap_or_default() as i64;
    let tokens = |key: &str| match &cw[key] {
        Value::Null => Some(0),
        v => Some((v.as_f64()? / 1000.) as i64),
    };
    let used = tokens("total_input_tokens")?;
    let size = tokens("context_window_size")?;
    let filled = pct.clamp(0, 100) as usize / 10;
    let warn = if pct >= 80 { " ⚠" } else { "" };
    Some(format!(
        "[{model}] {}{} {pct}%{warn} · {used}k/{size}k ctx",
        "▓".repeat(filled),
        "░".repeat(10 - filled)
    ))
}
pub fn statusline() -> ExitCode {
    let line = serde_json::from_reader(io::stdin().lock())
        .ok()
        .and_then(render);
    let _ = writeln!(io::stdout(), "{}", line.as_deref().unwrap_or("[claude]"));
    ExitCode::SUCCESS
}
#[test]
fn project_names() {
    assert_eq!(slug(r"C:\Users\홍 길동\harness"), "C--Users------harness");
    assert_eq!(
        slug("/Users/a/nohdol-harness/.claude/worktrees/x"),
        "-Users-a-nohdol-harness--claude-worktrees-x"
    );
    assert_eq!(slug("/r/_workspace"), "-r--workspace");
}
