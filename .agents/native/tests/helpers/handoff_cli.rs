// Fake paseo and gh. Accept only the argument shapes used by the real CLI.
use std::{env, fs, io::Write, path::PathBuf};
fn main() {
    if env::args().nth(1).as_deref() == Some("sleep") {
        std::thread::sleep(std::time::Duration::from_secs(30));
        return;
    }
    let root = PathBuf::from(env::var_os("FAKE_ROOT").unwrap());
    let args: Vec<_> = env::args().skip(1).collect();
    let a: Vec<_> = args.iter().map(String::as_str).collect();
    let (name, default) = match a.as_slice() {
        ["ls", "-a", "-g", "--label", label, "--json"] if label.starts_with("handoff-from=") => {
            ("prior", "[]")
        }
        ["ls", "-a", "-g", "--json"] => ("agents", "[]"),
        ["inspect", _, "--json"] => (
            "inspect",
            r#"{"Provider":"claude","Mode":"auto","Model":"m-1","Thinking":"medium","Name":"한글","Status":"idle","Archived":false}"#,
        ),
        ["provider", "ls", "--json"] => (
            "providers",
            r#"[{"provider":"claude","modes":"Plan Mode, Always Ask"},{"provider":"pi","modes":""}]"#,
        ),
        ["workspace", "ls", "--json"] => ("workspaces", "[]"),
        ["workspace", "create", "--isolation", "local", "--path", "/work", "--title", title, "--no-background", "--json"]
            if !title.starts_with('-') =>
        {
            ("create", r#"{"workspaceId":"wks_00000000000000aa"}"#)
        }
        ["issue", "view", _, "-R", _, "--json", "title"] => ("gh", r#"{"title":"제목"}"#),
        ["agent", "detach", "next"] => ("detach", ""),
        ["wait", _, "--timeout", "3600"] => ("wait", ""),
        ["archive", _] => ("archive", ""),
        ["run", "--no-wait", "--json", options @ .., prompt] if !prompt.starts_with('-') => {
            for pair in options.chunks(2) {
                assert!(
                    matches!(pair,["--label"|"--workspace"|"--title"|"--mode"|"--thinking"|"--provider"|"--cwd",v] if !v.starts_with('-'))
                );
            }
            ("run", r#"{"agentId":"next"}"#)
        }
        _ => panic!("{a:?}"),
    };
    let mut log = fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(root.join("calls"))
        .unwrap();
    writeln!(log, "{name}\0{}", args.join("\0")).unwrap();
    if root.join(format!("{name}.fail")).exists() {
        std::io::stderr()
            .write_all(
                b"\xb8\xed\xb7\xc9\xc1\xd9\xc0\xcc \xb3\xca\xb9\xab \xb1\xe9\xb4\xcf\xb4\xd9",
            )
            .unwrap();
        std::process::exit(1)
    }
    if name == "run" && !root.join("no-record").exists() {
        fs::write(root.join("prior"), r#"[{"id":"next"}]"#).unwrap();
    }
    std::io::stdout()
        .write_all(&fs::read(root.join(name)).unwrap_or_else(|_| default.as_bytes().to_vec()))
        .unwrap();
}
