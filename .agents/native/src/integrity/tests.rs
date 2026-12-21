use super::*;

#[test]
fn references_and_duplicates() {
    let t = fixture();
    let root = &t.root;
    let check = || {
        let mut r = Report::default();
        adr(root, &mut r);
        r.failures.join(" ")
    };
    fs::write(root.join("AGENTS.md"), "ADR 891·892,893 ADR 9999").unwrap();
    fs::write(root.join("CLAUDE.md"), "ADR 891").unwrap();
    for n in [891, 892, 893] {
        fs::write(root.join(format!("docs/adr/{n}-first.md")), "").unwrap();
    }
    assert_eq!(check(), "");
    fs::write(root.join("docs/adr/891-second.md"), "").unwrap();
    let problems = check();
    assert!(problems.contains("891-first.md") && problems.contains("891-second.md"));
    fs::write(root.join("AGENTS.md"), "ADR 891·998,997").unwrap();
    let errors = check();
    assert!(
        errors.contains("998") && errors.contains("997") && !errors.contains("referenced ADR 891")
    );
}
#[test]
fn korean_views() {
    let t = fixture();
    let root = &t.root;
    let check = || {
        let mut r = Report::default();
        views(root, &mut r);
        r
    };
    assert!(check().failures.is_empty());
    for content in ["source-hash: 000000000000", "no hash"] {
        fs::write(root.join("AGENTS.ko.md"), content).unwrap();
        assert_eq!(check().failures.len(), 1);
    }
    fs::remove_file(root.join("AGENTS.ko.md")).unwrap();
    assert_eq!(check().failures.len(), 1);
    fs::remove_file(root.join("AGENTS.md")).unwrap();
    assert_eq!(check().skips.len(), 1);
    for dir in ["agents", "skills"] {
        let path = root.join(".agents").join(dir).join("README.ko.md");
        fs::write(&path, "## ghost").unwrap();
        let errors = check().failures.join(" ");
        assert!(errors.contains("ghost") && errors.contains("missing"));
        fs::remove_file(path).unwrap();
        assert!(check().failures.join(" ").contains(dir));
    }
}
#[test]
fn model_sections() {
    let t = fixture();
    let root = &t.root;
    let check = |body: &str| {
        fs::write(root.join("REGISTRY.md"), body).unwrap();
        let mut r = Report::default();
        models(root, &mut r);
        r
    };
    for body in ["", "## 경량 모델\n", "## 설치처 프로필\n- **사내**"] {
        assert_eq!(check(body).skips.len(), 2);
    }
    let base = "## 경량 모델\n- **haiku**\n## 등급 모델\n- **design** — `a`\n- **explore** — `b`\n";
    for label in ["reviewer", "precision-edit"] {
        let partial = format!("{base}- **{label}** — `c`\n");
        assert!(check(&partial).skips.join(" ").contains("implement"));
        assert_eq!(
            check(&format!("{partial}- **implement** — `d`"))
                .passes
                .len(),
            2
        );
    }
    for line in ["- **implemnet** — `d`", "- **implement** — `bad name`"] {
        assert_eq!(check(&format!("{base}{line}")).failures.len(), 1);
    }
}

#[test]
fn rust_only_boundary() {
    let t = fixture();
    let root = &t.root;
    let git = |args: &[&str]| {
        assert!(std::process::Command::new("git")
            .current_dir(root)
            .args(args)
            .status()
            .unwrap()
            .success())
    };
    git(&["init", "-q"]);
    fs::write(root.join("한 글.PY"), "").unwrap();
    let mut r = Report::default();
    rust_only(root, &mut r);
    assert!(r.failures.is_empty(), "{:?}", r.failures);
    git(&["add", "-f", "--", "한 글.PY"]);
    fs::write(
        root.join(".codex/config.toml"),
        r#"command = 'C:\Tools\Python3.exe -V'"#,
    )
    .unwrap();
    fs::write(
        root.join(".agents/skills/harness-install/SKILL.md"),
        "uv run helper.py",
    )
    .unwrap();
    fs::create_dir_all(root.join(".agents/githooks")).unwrap();
    fs::write(root.join(".agents/githooks/post-merge"), "py -3 -V").unwrap();
    rust_only(root, &mut r);
    let errors = r.failures.join(" ");
    for name in ["한 글.PY", "config.toml", "SKILL.md", "post-merge"] {
        assert!(errors.contains(name), "{errors}");
    }
}
