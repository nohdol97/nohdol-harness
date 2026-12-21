use harness::common::*;
use regex::Regex;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    env, fs,
    path::{Path, PathBuf},
    process::ExitCode,
};
mod hooks;
mod structure;
#[derive(Default)]
struct Report {
    passes: Vec<String>,
    failures: Vec<String>,
    skips: Vec<String>,
}
impl Report {
    fn pass(&mut self, label: impl AsRef<str>) {
        self.passes.push(label.as_ref().into())
    }
    fn fail(&mut self, label: impl AsRef<str>, detail: impl AsRef<str>) {
        self.failures
            .push(format!("{}: {}", label.as_ref(), detail.as_ref()))
    }
    fn skip(&mut self, label: impl AsRef<str>, detail: impl AsRef<str>) {
        self.skips
            .push(format!("{}: {}", label.as_ref(), detail.as_ref()))
    }
}
#[cfg(test)]
struct Temp {
    root: PathBuf,
}
#[cfg(test)]
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}
#[cfg(test)]
fn fixture() -> Temp {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let root = env::temp_dir().join(format!(
        "무결성 검사 {}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    fs::create_dir(&root).unwrap();
    let temp = Temp { root: root.clone() };
    let copy = |p: &Path| {
        let dest = root.join(p.strip_prefix(&src).unwrap());
        fs::create_dir_all(dest.parent().unwrap()).unwrap();
        fs::copy(p, dest).unwrap();
    };
    for file in [
        "AGENTS.md",
        "AGENTS.ko.md",
        "CLAUDE.md",
        ".gitignore",
        "docs/README.md",
        ".agents/skills/README.ko.md",
    ]
    .into_iter()
    .chain(LAUNCH_FILES)
    {
        copy(&src.join(file));
    }
    for dir in [
        ".agents/agents",
        ".codex/agents",
        "docs/adr",
        "docs/specs",
        ".agents/skills",
    ] {
        for entry in fs::read_dir(src.join(dir)).unwrap().flatten() {
            let p = entry.path();
            if p.join("SKILL.md").is_file() {
                copy(&p.join("SKILL.md"));
            } else if p.is_file()
                && matches!(p.extension().and_then(|s| s.to_str()), Some("md" | "toml"))
            {
                if dir.starts_with("docs/") {
                    let dest = root.join(dir);
                    fs::create_dir_all(&dest).unwrap();
                    fs::write(dest.join(entry.file_name()), "").unwrap();
                } else {
                    copy(&p);
                }
            }
        }
    }
    #[cfg(unix)]
    for name in ["skills", "agents"] {
        std::os::unix::fs::symlink(
            format!("../.agents/{name}"),
            root.join(".claude").join(name),
        )
        .unwrap();
    }
    temp
}
#[cfg(test)]
mod tests;

fn adr(root: &Path, r: &mut Report) {
    let mut numbers = std::collections::BTreeMap::<String, Vec<String>>::new();
    let filename = Regex::new(r"^([0-9]{3})-.+\.md$").unwrap();
    let start = r.failures.len();
    if let Ok(files) = fs::read_dir(root.join("docs/adr")) {
        for item in files.flatten() {
            let name = item.file_name().to_string_lossy().into_owned();
            if let Some(c) = filename.captures(&name) {
                numbers.entry(c[1].to_owned()).or_default().push(name);
            }
        }
    }
    for (n, names) in &mut numbers {
        if names.len() > 1 {
            names.sort();
            r.fail(
                format!("R15 ADR number {n}"),
                format!(
                    "{} files share the number: {}",
                    names.len(),
                    names.join(", ")
                ),
            );
        }
    }
    let references = Regex::new(r"ADR\s*([0-9]+(?:\s*[·,]\s*[0-9]+)*)").unwrap();
    for file in ["CLAUDE.md", "AGENTS.md"] {
        let Ok(data) = fs::read(root.join(file)) else {
            continue;
        };
        let text = String::from_utf8_lossy(&data);
        let refs: BTreeSet<_> = references
            .captures_iter(&text)
            .flat_map(|c| {
                c.get(1)
                    .unwrap()
                    .as_str()
                    .split(['·', ','])
                    .map(str::trim)
                    .take_while(|n| n.len() == 3)
            })
            .collect();
        for n in refs.into_iter().filter(|n| !numbers.contains_key(*n)) {
            r.fail(
                format!("R15 ADR ref {file}"),
                format!("referenced ADR {n} has no file in docs/adr/"),
            )
        }
    }
    if start == r.failures.len() {
        r.pass("R15 ADR refs")
    }
}

fn views(root: &Path, r: &mut Report) {
    let label = "R16 AGENTS.ko.md view";
    match fs::read(root.join("AGENTS.md")) {
        Err(_) if !root.join("AGENTS.md").is_file() => {
            r.skip(label, "AGENTS.md missing — covered by R14")
        }
        Err(e) => r.fail(label, e.to_string()),
        Ok(bytes) => {
            let hash = format!("{:x}", Sha256::digest(bytes));
            let view = fs::read_to_string(root.join("AGENTS.ko.md")).unwrap_or_default();
            let banner = Regex::new(r"source-hash: `?([0-9a-f]{12})").unwrap();
            if banner.captures(&view).is_some_and(|c| c[1] == hash[..12]) {
                r.pass(label)
            } else {
                r.fail(label,format!("missing or stale source-hash, expected {} — regenerate AGENTS.ko.md (ADR 030)",&hash[..12]))
            }
        }
    }
    for dir in ["skills", "agents"] {
        let base = root.join(".agents").join(dir);
        let label = format!("R17 .agents/{dir}/README.ko.md");
        if !base.is_dir() {
            r.skip(label, "directory missing — covered by R3/R4");
            continue;
        }
        let Ok(view) = fs::read_to_string(base.join("README.ko.md")) else {
            r.fail(label, "README.ko.md missing or unreadable");
            continue;
        };
        let headings: BTreeSet<_> = view
            .lines()
            .filter_map(|l| l.strip_prefix("## "))
            .map(|h| h.trim_end().to_owned())
            .collect();
        let mut actual = BTreeSet::new();
        let entries = match fs::read_dir(base) {
            Ok(v) => v,
            Err(e) => {
                r.fail(label, e.to_string());
                continue;
            }
        };
        for entry in entries {
            let p = match entry {
                Ok(e) => e.path(),
                Err(e) => {
                    r.fail(&label, e.to_string());
                    continue;
                }
            };
            if dir == "skills" && p.is_dir() {
                actual.insert(p.file_name().unwrap().to_string_lossy().into_owned());
            }
            if dir == "agents"
                && p.extension().is_some_and(|x| x == "md")
                && !p.ends_with("README.ko.md")
            {
                actual.insert(p.file_stem().unwrap().to_string_lossy().into_owned());
            }
        }
        for name in actual.difference(&headings) {
            r.fail(
                &label,
                format!("missing '## {name}' — regenerate README.ko.md"),
            )
        }
        for name in headings.difference(&actual) {
            r.fail(
                &label,
                format!("'## {name}' has no source entry — regenerate README.ko.md"),
            )
        }
        if headings == actual {
            r.pass(label)
        }
    }
}

fn models(root: &Path, r: &mut Report) {
    if read_lightweight_models(root).is_empty() {
        r.skip(
            "R20 lightweight list",
            "no 경량 모델 entries — tier-gate never fires here (ADR 040)",
        )
    } else {
        r.pass("R20 lightweight list")
    }
    let label = "R20 tier models";
    let tiers = read_tier_models(root);
    let mut declared = BTreeSet::new();
    let mut roles = BTreeSet::new();
    let re = Regex::new(r"(?m)^(?:review-)?tier:\s*([A-Za-z_-]+)\s*$").unwrap();
    if let Ok(entries) = fs::read_dir(root.join(".agents/agents")) {
        for item in entries.flatten() {
            let path = item.path();
            if !path.extension().is_some_and(|x| x == "md") {
                continue;
            }
            roles.insert(path.file_stem().unwrap().to_string_lossy().to_lowercase());
            if let Ok(data) = fs::read_to_string(path) {
                let head = data.split("\n---").next().unwrap_or_default();
                declared.extend(re.captures_iter(head).map(|c| c[1].to_lowercase()));
            }
        }
    }
    let start = r.failures.len();
    for name in read_tier_model_labels(root) {
        if !declared.is_empty()
            && !declared.contains(&name)
            && !roles.contains(&name)
            && name != PRECISION_EDIT_LABEL
        {
            r.fail(label, format!("unknown tier '{name}'"))
        }
        if !tiers.contains_key(&name) {
            r.fail(label, format!("unreadable value for '{name}'"))
        }
    }
    if start != r.failures.len() {
        return;
    }
    let missing: Vec<_> = declared
        .iter()
        .filter(|n| !tiers.contains_key(*n))
        .map(|n| format!("'{n}'"))
        .collect();
    if tiers.is_empty() {
        r.skip(label, "no 등급 모델 entries — tier matching off (ADR 069)")
    } else if !missing.is_empty() {
        r.skip(
            label,
            format!("no line for declared tier(s) {}", missing.join(", ")),
        )
    } else {
        r.pass(label)
    }
}

pub fn main() -> ExitCode {
    let mut args = env::args_os().skip(2);
    let root = match args.next() {
        None => env::var_os("CLAUDE_PROJECT_DIR")
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
            .or_else(harness::root),
        Some(a) if a == "--root" => args.next().map(PathBuf::from),
        Some(a) => a
            .to_str()
            .and_then(|s| s.strip_prefix("--root="))
            .map(PathBuf::from),
    };
    let Some(root) = root.filter(|p| !p.as_os_str().is_empty() && args.next().is_none()) else {
        eprintln!("usage: harness integrity-check [--root PATH]");
        return ExitCode::from(2);
    };
    let root = root.canonicalize().unwrap_or(root);
    let mut r = Report::default();
    for check in [
        structure::check,
        adr,
        views,
        hooks::check,
        models,
        rust_only,
    ] {
        if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| check(&root, &mut r))).is_err()
        {
            r.fail("R9", "check crashed")
        }
    }
    for line in &r.passes {
        println!("PASS {line}")
    }
    for line in &r.skips {
        println!("SKIP {line}")
    }
    for line in &r.failures {
        println!("FAIL {line}")
    }
    println!(
        "integrity: {} pass, {} fail, {} skip (root: {})",
        r.passes.len(),
        r.failures.len(),
        r.skips.len(),
        root.display()
    );
    ExitCode::from(u8::from(!r.failures.is_empty()))
}

const LAUNCH_FILES: [&str; 13] = [
    ".claude/settings.json",
    ".codex/config.toml",
    ".pi/APPEND_SYSTEM.md",
    ".agents/skills/harness-install/SKILL.md",
    ".agents/native/README.md",
    "README.md",
    ".agents/githooks/commit-msg",
    ".agents/githooks/pre-push",
    ".agents/githooks/pre-commit",
    ".agents/githooks/post-merge",
    ".agents/githooks/post-commit",
    ".agents/githooks/post-checkout",
    ".agents/githooks/prepare-commit-msg",
];

fn rust_only(root: &Path, r: &mut Report) {
    let label = "R22 Rust only";
    let start = r.failures.len();
    // Only the index defines harness ownership. Local and project files can be Python.
    if root.join(".git").exists() {
        match std::process::Command::new("git")
            .current_dir(root)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .args(["ls-files", "-z", "--", ":(icase)*.py", ":(icase)*.pyw"])
            .output()
        {
            Ok(out) if out.status.success() => {
                for file in out.stdout.split(|b| *b == 0).filter(|p| !p.is_empty()) {
                    r.fail(label, String::from_utf8_lossy(file));
                }
            }
            _ => r.fail(label, "git ls-files failed"),
        }
    } else {
        r.skip("R22 index", "no Git checkout");
    }
    let forbidden = Regex::new(r"(?i)\b(?:pythonw?[0-9.]*|pypy[0-9.]*|py|pip[0-9.]*)\b").unwrap();
    for file in LAUNCH_FILES {
        match fs::read_to_string(root.join(file)) {
            Ok(text) if forbidden.is_match(&text) => r.fail(label, file),
            Err(e) => r.fail(label, format!("{file}: {e}")),
            _ => {}
        }
    }
    if r.failures.len() == start {
        r.pass(label);
    }
}
