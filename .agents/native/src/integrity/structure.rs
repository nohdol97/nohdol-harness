use super::Report;
use std::{fs, path::Path, process::Command};

use std::{
    collections::{BTreeMap, BTreeSet},
    io,
    path::PathBuf,
    process::Stdio,
    time::{Duration, Instant},
};

pub(super) fn check(root: &Path, r: &mut Report) {
    for (label, run) in [
        (
            "R1 symlinks",
            links as fn(&Path, &mut Report) -> io::Result<()>,
        ),
        ("R3 skills", skills),
        ("R4 agents", agents),
        ("R5 MOC", moc),
    ] {
        if let Err(e) = run(root, r) {
            r.fail(label, e.to_string())
        }
    }
    let claude = root.join("CLAUDE.md");
    if fs::read_to_string(&claude)
        .ok()
        .and_then(|s| s.lines().next().map(|l| l.trim() == "@AGENTS.md"))
        == Some(true)
    {
        r.pass("R6 CLAUDE.md");
    } else {
        r.fail("R6 CLAUDE.md", "missing or first line not '@AGENTS.md'")
    }
    let label = "R7 gitignore";
    match fs::read_to_string(root.join(".gitignore")) {
        Ok(text) => {
            let mut ok = true;
            for p in [
                "_workspace/",
                "project/",
                "REGISTRY.md",
                ".agents/projects/*",
                "!.agents/projects/README.md",
                ".codex/*",
                "!.codex/agents/",
                ".codex/agents/*",
                "!.codex/agents/*.toml",
            ] {
                if !text.lines().any(|line| line.trim() == p) {
                    ok = false;
                    r.fail(label, format!("missing required pattern: {p}"))
                }
            }
            if ok {
                r.pass(label)
            }
        }
        Err(e) => r.fail(label, e.to_string()),
    }
    let label = "R14 AGENTS.md budget";
    match fs::metadata(root.join("AGENTS.md")) {
        Ok(m) if m.is_file() && m.len() <= 32000 => r.pass(label),
        Ok(m) if m.is_file() => r.fail(
            label,
            format!("{} bytes exceeds 32000 safety budget", m.len()),
        ),
        _ => r.fail(label, "AGENTS.md missing"),
    }
}

fn entries(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let mut paths: Vec<_> = dir
        .read_dir()?
        .map(|e| e.map(|x| x.path()))
        .collect::<io::Result<_>>()?;
    paths.sort();
    Ok(paths)
}

fn ignored(root: &Path, path: &Path) -> io::Result<bool> {
    let mut child = Command::new("git")
        .current_dir(root)
        .args(["check-ignore", "-q", "--"])
        .arg(path.strip_prefix(root).unwrap_or(path))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(10) {
        if let Some(status) = child.try_wait()? {
            return Ok(status.success());
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    let _ = child.kill();
    let _ = child.wait();
    Ok(false)
}

fn matches_target(path: &Path, name: &str) -> bool {
    path.to_string_lossy().replace('\\', "/") == format!("../.agents/{name}")
}

fn links(root: &Path, r: &mut Report) -> io::Result<()> {
    let label = ".claude intrusion (R2)";
    if !root.join(".claude/agents").is_symlink() {
        r.skip(
            "R1 symlinks",
            "non-symlink installation — verify sync script per AGENTS.md 11",
        );
        r.skip(label, "non-symlink installation");
        return Ok(());
    }
    for name in ["agents", "skills"] {
        let link = root.join(".claude").join(name);
        let key = format!("R1 symlink .claude/{name}");
        match link.read_link() {
            Err(_) => r.fail(key, "not a symlink"),
            Ok(p) if !matches_target(&p, name) => {
                r.fail(key, format!("points to {p:?}, expected ../.agents/{name}"))
            }
            Ok(_) if !link.exists() => r.fail(key, "dangling symlink"),
            _ => r.pass(key),
        }
    }
    let mut ok = true;
    for path in entries(&root.join(".claude"))? {
        let name = path.file_name().unwrap().to_string_lossy();
        if !path.is_symlink()
            && !matches!(
                name.as_ref(),
                "agents" | "skills" | "settings.json" | "settings.local.json"
            )
            && !ignored(root, &path).unwrap_or(false)
        {
            ok = false;
            r.fail(
                label,
                format!("unexpected non-ignored real file: .claude/{name}"),
            )
        }
    }
    if ok {
        r.pass(label)
    }
    Ok(())
}

fn metadata(text: &str) -> Option<BTreeMap<&str, String>> {
    let mut lines = text.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }
    let mut fields = BTreeMap::new();
    for line in lines {
        if line.trim() == "---" {
            return Some(fields);
        }
        if let Some((key, value)) = line.split_once(':') {
            let v = value.trim();
            let decoded = serde_json::from_str::<String>(v).unwrap_or_else(|_| {
                v.strip_prefix('\'')
                    .and_then(|s| s.strip_suffix('\''))
                    .unwrap_or(v)
                    .to_owned()
            });
            fields.insert(key, decoded);
        }
    }
    None
}

fn skills(root: &Path, r: &mut Report) -> io::Result<()> {
    let mut total = 0;
    let mut found = false;
    for dir in entries(&root.join(".agents/skills"))? {
        let path = dir.join("SKILL.md");
        if !path.is_file() {
            continue;
        }
        found = true;
        let name = dir.file_name().unwrap().to_string_lossy();
        let key = format!("R3 skill {name}");
        let text = fs::read_to_string(path)?;
        let Some(fields) = metadata(&text) else {
            r.fail(key, "no complete frontmatter");
            continue;
        };
        let Some(desc) = fields.get("description") else {
            r.fail(key, "missing 'description' key");
            continue;
        };
        total += desc.len();
        let count = desc.chars().count();
        if text.contains("\r\n") {
            r.fail(key, "CRLF line endings (must be LF)")
        } else if count > 1024 {
            r.fail(
                format!("R13 skill {name}"),
                format!("description {count} chars exceeds 1024 hardcap"),
            )
        } else {
            r.pass(key)
        }
    }
    if !found {
        r.skip("R3 skills", "no SKILL.md found")
    }
    let bytes = fs::metadata(root.join("CLAUDE.md")).map_or(0, |m| m.len());
    if total > 9000 {
        r.fail(
            "R19 skill description catalog",
            format!("{total} bytes exceeds 9000 always-on catalog budget"),
        )
    }
    if bytes > 5500 {
        r.fail(
            "R19 CLAUDE.md budget",
            format!("{bytes} bytes exceeds 5500 Claude-only anchor budget"),
        )
    }
    if total <= 9000 && bytes <= 5500 {
        r.pass("R19 always-on budget")
    }
    Ok(())
}

fn agents(root: &Path, r: &mut Report) -> io::Result<()> {
    let mut contracts = BTreeMap::new();
    for path in entries(&root.join(".agents/agents"))? {
        let file = path.file_name().unwrap().to_string_lossy();
        if !file.ends_with(".md") || matches!(file.as_ref(), "README.md" | "README.ko.md") {
            continue;
        }
        let label = format!("R4 agent {file}");
        let text = fs::read_to_string(&path)?;
        let fields = metadata(&text).unwrap_or_default();
        let missing = ["name", "description", "tools", "tier"]
            .into_iter()
            .filter(|k| !fields.contains_key(k))
            .collect::<Vec<_>>();
        if missing.is_empty() {
            r.pass(label)
        } else {
            r.fail(label, format!("missing keys: {}", missing.join(", ")))
        }
        let name = file.strip_suffix(".md").unwrap();
        contracts.insert(
            name.to_owned(),
            (
                fields.get("name").map(String::as_str) == Some(name),
                fields.get("description").cloned(),
            ),
        );
    }
    if contracts.is_empty() {
        r.skip("R4 agents", "no agent .md found")
    }
    let label = "R12 Codex agent adapters";
    let paths = match entries(&root.join(".codex/agents")) {
        Ok(p) => p,
        Err(e) => {
            r.fail(label, e.to_string());
            return Ok(());
        }
    };
    let mut found = false;
    for path in paths {
        let file = path.file_name().unwrap().to_string_lossy();
        let Some(name) = file.strip_suffix(".toml") else {
            continue;
        };
        found = true;
        let Some((matches, desc)) = contracts.remove(name) else {
            r.fail(label, format!("orphan adapter without contract: {name}"));
            continue;
        };
        let key = format!("R12 Codex agent {name}");
        match adapter(&path, name, matches, desc.as_deref()) {
            Ok(()) => r.pass(key),
            Err(e) => r.fail(key, e),
        }
    }
    if !found && contracts.is_empty() {
        r.skip(label, "no contracts or adapters found")
    }
    for name in contracts.keys() {
        r.fail(label, format!("missing adapter for contract: {name}"))
    }
    Ok(())
}

fn adapter(path: &Path, name: &str, matches: bool, desc: Option<&str>) -> Result<(), String> {
    let table = fs::read_to_string(path)
        .map_err(|e| e.to_string())?
        .parse::<toml::Table>()
        .map_err(|e| format!("invalid TOML: {e}"))?;
    let required = ["name", "description", "developer_instructions"];
    for k in required {
        if !table.contains_key(k) {
            return Err(format!("missing required keys: {k}"));
        }
    }
    for k in table.keys() {
        if !required.contains(&k.as_str()) {
            return Err(format!("unexpected/fixed settings forbidden: {k}"));
        }
    }
    if !matches || table["name"].as_str() != Some(name) {
        return Err("name differs from contract/filename".into());
    }
    if desc.is_none() || table["description"].as_str() != desc {
        return Err("description differs from contract".into());
    }
    let instructions = table["developer_instructions"].as_str().unwrap_or_default();
    let reference = format!(".agents/agents/{name}.md");
    if !instructions.contains(&reference) || !instructions.contains("in full") {
        return Err(format!(
            "developer_instructions must preload contract in full: {reference}"
        ));
    }
    if !instructions.contains("unavailable") {
        return Err("developer_instructions must report an unavailable contract".into());
    }
    Ok(())
}

fn moc(root: &Path, r: &mut Report) -> io::Result<()> {
    let docs = root.join("docs");
    let index = fs::read_to_string(docs.join("README.md"))?;
    let mut ok = true;
    for sub in ["adr", "specs", "proposals"] {
        let dir = docs.join(sub);
        if !dir.is_dir() {
            continue;
        }
        let files = entries(&dir)?
            .into_iter()
            .filter(|p| p.is_file())
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .filter(|n| n.ends_with(".md") && n != "README.md")
            .collect::<BTreeSet<_>>();
        let re = regex::Regex::new(&format!(r"{sub}/([^)\s]+\.md)")).unwrap();
        let linked = re
            .captures_iter(&index)
            .map(|cap| cap[1].to_owned())
            .collect::<BTreeSet<_>>();
        for name in files.difference(&linked) {
            ok = false;
            r.fail(
                format!("R5 MOC {sub}"),
                format!("file not in index: {sub}/{name}"),
            )
        }
        for name in linked.difference(&files) {
            ok = false;
            r.fail(
                format!("R5 MOC {sub}"),
                format!("index row has no file: {sub}/{name}"),
            )
        }
    }
    if ok {
        r.pass("R5 MOC")
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::fixture;
    use super::*;
    fn failures(root: &Path) -> String {
        let mut r = Report::default();
        check(root, &mut r);
        r.failures.join("\n")
    }
    fn write(path: &Path, content: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap()
    }

    #[test]
    fn root_damage() {
        let temp = fixture();
        let root = &temp.root;
        assert_eq!(failures(root), "");
        for name in [".agents/agents", ".agents/skills", "docs/README.md"] {
            fs::rename(root.join(name), root.join(format!("{}.bak", name))).unwrap();
        }
        fs::write(root.join("CLAUDE.md"), "bad").unwrap();
        fs::write(root.join(".gitignore"), "").unwrap();
        let out = failures(root);
        for key in [
            "R3 skills",
            "R4 agents",
            "R5 MOC",
            "R6 CLAUDE.md",
            "REGISTRY.md",
            "!.codex/agents/*.toml",
        ] {
            assert!(out.contains(key), "{key} {out}");
        }
        #[cfg(unix)]
        assert!(out.contains("R1 symlink .claude/agents"));
    }
    #[cfg(unix)]
    #[test]
    fn links_and_intrusion() {
        use std::os::unix::fs::symlink;
        assert!(matches_target(Path::new(r"..\.agents\agents"), "agents"));
        let temp = fixture();
        let root = &temp.root;
        let link = root.join(".claude/skills");
        fs::remove_file(&link).unwrap();
        symlink("../wrong", &link).unwrap();
        let out = failures(root);
        assert!(out.contains("R1 symlink .claude/skills"), "{out}");
        fs::remove_file(&link).unwrap();
        assert!(failures(root).contains("not a symlink"));
        assert!(Command::new("git")
            .current_dir(root)
            .args(["init", "-q"])
            .status()
            .unwrap()
            .success());
        write(&root.join(".claude/rogue.md"), "");
        write(&root.join(".claude/scheduled_tasks.lock"), "");
        write(&root.join(".git/info/exclude"), "scheduled_tasks.lock\n");
        let out = failures(root);
        assert!(
            out.contains("rogue.md") && !out.contains("scheduled_tasks.lock"),
            "{out}"
        );
        fs::remove_file(root.join(".claude/agents")).unwrap();
        let mut report = Report::default();
        links(root, &mut report).unwrap();
        assert_eq!(report.skips.len(), 2);
        let out = report.failures.join(" ");
        assert!(!out.contains("rogue.md") && !out.contains("R1 symlink"));
    }
    #[test]
    fn skill_and_catalog_limits() {
        let temp = fixture();
        let root = &temp.root;
        let skills = root.join(".agents/skills");
        fs::rename(&skills, root.join("old")).unwrap();
        let bar = skills.join("bar/SKILL.md");
        for (content, key) in [
            ("---\nname: bar\n---", "missing"),
            ("---\r\ndescription: ok\r\n---", "CRLF"),
            ("no", "frontmatter"),
        ] {
            write(&bar, content);
            let out = failures(root);
            assert!(out.contains(key) && out.contains("bar"), "{out}");
        }
        for count in [1024, 1025] {
            write(
                &bar,
                &format!("---\ndescription: '{}'\n---", "한".repeat(count)),
            );
            let out = failures(root);
            assert_eq!(out.contains("1024"), count > 1024, "{out}");
        }
        fs::remove_file(bar).unwrap();
        for text in ["a".repeat(900), "한".repeat(300)] {
            for i in 0..10 {
                write(
                    &skills.join(format!("{i}/SKILL.md")),
                    &format!("---\ndescription: {text}\n---"),
                )
            }
            assert_eq!(failures(root), "");
            write(
                &skills.join("0/SKILL.md"),
                &format!("---\ndescription: {text}x\n---"),
            );
            assert!(failures(root).contains("9001"));
        }
    }
    #[test]
    fn document_limits() {
        let temp = fixture();
        let root = &temp.root;
        for (name, n) in [("CLAUDE.md", 5500), ("AGENTS.md", 32000)] {
            let path = root.join(name);
            let mut text = format!("{:<n$}", "@AGENTS.md\n");
            write(&path, &text);
            assert_eq!(failures(root), "");
            text.push('x');
            write(&path, &text);
            assert!(failures(root).contains(&(n + 1).to_string()));
            text.pop();
            write(&path, &text)
        }
    }
    #[test]
    fn adapters() {
        let temp = fixture();
        let root = &temp.root;
        write(
            &root.join(".agents/agents/foo.md"),
            "---\nname: foo\ndescription: hi\ntools: Read\n---",
        );
        write(&root.join(".codex/agents/ghost.toml"), "");
        let out = failures(root);
        for key in [
            "tier",
            "missing adapter for contract: foo",
            "orphan adapter without contract: ghost",
        ] {
            assert!(out.contains(key), "{out}")
        }
        let valid="name='foo'\ndescription='hi'\ndeveloper_instructions='read .agents/agents/foo.md in full or unavailable'\n";
        for (content, key) in [
            (valid.replace("hi", "oops"), "description differs"),
            (valid.replace("foo.md", "other.md"), "preload contract"),
            (format!("{valid}model='fixed'"), "model"),
            ("!!".to_owned(), "invalid TOML"),
            (String::new(), "missing required keys"),
            (valid.replace("foo", "bad"), "name differs"),
            (valid.replace("unavailable", ""), "unavailable"),
        ] {
            write(&root.join(".codex/agents/foo.toml"), &content);
            let out = failures(root);
            assert!(out.contains(key), "{key} {out}");
        }
    }
    #[test]
    fn moc() {
        let temp = fixture();
        let root = &temp.root;
        fs::create_dir_all(root.join("docs/specs/folder.md")).unwrap();
        assert_eq!(failures(root), "");
        write(&root.join("docs/adr/002-new.md"), "");
        let index = root.join("docs/README.md");
        write(
            &index,
            &format!(
                "{}\n(specs/folder.md) (adr/999-ghost.md)",
                fs::read_to_string(&index).unwrap()
            ),
        );
        let out = failures(root);
        for key in [
            "index row has no file: specs/folder.md",
            "999-ghost.md",
            "002-new.md",
        ] {
            assert!(out.contains(key), "{out}")
        }
    }
}
