//! check_test.py mapping in source order: fences/types, label syntax, Markdown rendering,
//! links/subgraphs, D2 advice, embeds and line numbers, SVG and file errors.
use std::{env, fs, path::PathBuf, process::Command};

struct Fixture(PathBuf);

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

impl Fixture {
    fn new() -> Self {
        let path = env::temp_dir().join(format!(
            "diagram 검사 {}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn write(&self, name: &str, text: &str) {
        let path = self.0.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[track_caller]
    fn run(&self, args: &[&str], code: i32) -> (String, String) {
        let out = Command::new(env!("CARGO_BIN_EXE_harness"))
            .arg("diagram-check")
            .args(args)
            .current_dir(&self.0)
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(code), "{args:?} {out:?}");
        (
            String::from_utf8(out.stdout).unwrap(),
            String::from_utf8(out.stderr).unwrap(),
        )
    }

    #[track_caller]
    fn check(&self, name: &str, text: &str, error: &str) {
        self.write(name, text);
        let (_, stderr) = self.run(&[name], i32::from(!error.is_empty()));
        if error.is_empty() {
            assert!(stderr.is_empty(), "{text}: {stderr}");
        } else {
            assert!(
                stderr.contains(error),
                "{text}: expected {error} in {stderr}"
            );
        }
    }

    #[track_caller]
    fn block(&self, body: &str, error: &str) {
        self.check("그림 하나.md", &format!("```mermaid\n{body}\n```\n"), error);
    }

    #[track_caller]
    fn flow(&self, line: &str, error: &str) {
        self.block(&format!("flowchart LR\n  {line}"), error);
    }
}

#[test]
fn fences_and_types() {
    let f = Fixture::new();
    f.write("good.md","# Note\n\n```mermaid\nflowchart LR\n  A[Sensor] --> B{Decide}\n  B -->|yes| C[Actuate]\n  B -->|no| D[Ask a human]\n```\n\n```mermaid\nsequenceDiagram\n  Robot->>Human: may I proceed?\n  Human-->>Robot: yes\n```\n");
    f.write(
        "code.markdown",
        "```python\nvalue = data[0\n```\n\nText with `[[inline]]`.\n",
    );
    for (files, count) in [
        (&["good.md"][..], 2),
        (&["code.markdown"][..], 0),
        (&["good.md", "code.markdown"][..], 2),
    ] {
        let (stdout, stderr) = f.run(files, 0);
        assert!(stdout.contains(&format!("{count} mermaid block(s) checked")));
        assert!(stderr.is_empty(), "{stderr}");
    }
    f.block(
        "flowkart LR\n  A --> B",
        "unknown mermaid diagram type 'flowkart'",
    );
    for kind in [
        "mindmap",
        "timeline",
        "erDiagram",
        "quadrantChart",
        "C4Context",
        "architecture-beta",
        "kanban",
        "stateDiagram-v2",
    ] {
        f.block(kind, "");
    }
    f.block("", "mermaid block is empty");
    f.run(&["--max-nodes", "oops", "good.md"], 2);
}

#[test]
fn label_syntax() {
    let f = Fixture::new();
    f.flow("A[Sensor --> B[Act]", "unbalanced square bracket");
    f.flow(r#"A["a [bracket] inside"] --> B[Ok]"#, "");
    f.flow(
        "A[Span 1 (25ms)] --> B[ok]",
        "unquoted label 'Span 1 (25ms' holds a parenthesis",
    );
    for shape in [
        r#"A["Span 1 (25ms)"]"#,
        "A[(store)]",
        "A((circle))",
        r#"A[["Some Note"]]"#,
        "A{{hex}}",
    ] {
        f.flow(&format!("{shape} --> B[ok]"), "");
    }
    f.flow(
        "A -->|Repl (a/b)| B",
        "unquoted label 'Repl (a/b)' holds a parenthesis",
    );
    f.flow(r#"A -->|"Repl (a/b)"| B"#, "");
    f.flow(
        "subgraph Ray AIR (Runtime)\n    A[x]\n  end",
        "subgraph title holds a parenthesis",
    );
    f.flow(r#"A[say "hi"] --> B[ok]"#, "holds a double quote");
    for label in [
        "Security & Guard",
        "req #1029",
        "100% dup",
        "cost $0.0012",
        "Span 1: input",
        "a/b",
        "a + b",
        "a<br>b",
        "a, b",
        "TTFT 410ms",
    ] {
        f.flow(&format!("A[{label}] --> B[ok]"), "");
    }
    for title in [
        r#"RAY["Ray AIR (Runtime)"]"#,
        "Client Layer",
        "Security & Guard Layer",
        "4 · App Layer",
        "클라이언트 계층",
    ] {
        f.flow(&format!("subgraph {title}\n    A[x]\n  end"), "");
    }
}

#[test]
fn markdown_rendering() {
    let f = Fixture::new();
    for (label, kind) in [
        ("1. 루프 & 하네스", "list"),
        ("1) 루프", "list"),
        ("01. 루프", "list"),
        ("- 항목", "list"),
        ("* 항목", "list"),
        ("+ 항목", "list"),
        ("# 제목", "heading"),
        ("> 인용", "blockquote"),
        ("2026. 07. 26 기준", "list"),
        ("제목<br/>- 항목", "list"),
        ("run `rg<br/>--files` here", "codespan"),
        ("see [the doc<br/>page](http://x) now", "link"),
    ] {
        f.flow(
            &format!(r#"A["{label}"] --> B[ok]"#),
            &format!("\"Unsupported markdown: {kind}\""),
        );
    }
    for line in [
        "A[1. 루프] --> B[ok]",
        r#"A -->|"1. 전달"| B"#,
        "subgraph L1[\"1. Hardware Layer\"]\n    A[x]\n  end",
        "subgraph 1. Hardware Layer\n    A[x]\n  end",
    ] {
        f.flow(line, "Unsupported markdown: list");
    }
    f.flow(
        r#"A["창발성\n임계점 돌파"] --> B[ok]"#,
        r"holds a literal \n",
    );
    for label in [
        "**굵게<br/>이어짐** 뒤",
        "*기울임<br/>이어짐* 뒤",
        "**닫히지 않음<br/>뒤",
        "창발성<br/>임계점 돌파",
        "1 · 루프",
        "① 루프",
        "STEP 1: 루프",
        "3.5B 파라미터",
        "-1 오프셋",
        "->  다음 단계",
        "req #1029 검토",
        "a_b_c 식별자",
        "가중치 2 * 3",
        "구간 A - B",
    ] {
        f.flow(&format!(r#"A["{label}"] --> B[ok]"#), "");
    }
    f.block("sequenceDiagram\n  A->>B: 1. 준비\\n2. 실행", "");
    f.block(
        "sequenceDiagram\n  participant K as Kubeflow (CT)\n  K->>K: step (detail)",
        "",
    );
}

#[test]
fn links_and_subgraphs() {
    let f = Fixture::new();
    f.flow("subgraph One Layer\n    A[x]\n  end\n  subgraph Two Layer\n    B[y]\n  end\n  One Layer --> Two Layer","uses a node id containing a space");
    for line in [
        "A[x] --> B[y] --> C[z]",
        "A -->|route| B",
        "A & B --> C",
        "A -. 할인 .-> B",
        "A == weight ==> B",
        "A -- note --> B",
        "A <--> B",
        "A --- B",
        "A -.-> B",
        "A[x]:::cls --> B",
    ] {
        f.flow(line, "");
    }
    for stmt in [
        r#"click A "https://example.com/a-b" _blank"#,
        "direction TB",
        "style A fill:#f9f",
        "classDef cls fill:#eee",
        "class A cls",
        "linkStyle 0 stroke:#333",
    ] {
        f.flow(&format!("A[x] --> B[y]\n  {stmt}"), "");
    }
    for error in [
        "subroutine label 'LLM 트레이싱과 OpenTelemetry 계측' is unquoted",
        "connects to nothing",
    ] {
        f.block(
            "graph TD\n  EV -->|연동| OBS[[LLM 트레이싱과 OpenTelemetry 계측]]",
            error,
        );
    }
    for shape in [
        r#"OBS["LLM 트레이싱과 OpenTelemetry 계측"]"#,
        r#"OBS[["LLM 트레이싱과 OpenTelemetry 계측"]]"#,
    ] {
        f.block(&format!("graph TD\n  EV -->|연동| {shape}"), "");
    }
    f.check(
        "prose.md",
        "See [[Another Note]].\n\n```mermaid\nsequenceDiagram\n  A->>B: ok\n```\n",
        "",
    );
    f.flow("subgraph S\n    A[x]\n  </end", "1 subgraph and 0 end");
}

#[test]
fn d2_advice() {
    let f = Fixture::new();
    f.flow("A[One two three four five six seven eight nine ten eleven twelve] -->\n    B[thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty]","");
    let mut layers = String::from("graph LR");
    for (i, name) in ["Client", "Security", "Context", "Serving", "Observability"]
        .iter()
        .enumerate()
    {
        layers.push_str(&format!("\n  subgraph {name} Layer\n    N{i}[x]\n  end"));
    }
    f.block(&layers, "");
    f.block(
        "graph LR\n  subgraph SEC[\"Security & Guardrail Layer\"]\n    A[x]\n  end",
        "",
    );
    let edges = (1..18)
        .map(|i| format!("  n{i} --> n{}\n", i + 1))
        .collect::<String>();
    f.write("big.md", &format!("```mermaid\ngraph TD\n{edges}```\n"));
    let (_, hint) = f.run(&["big.md"], 0);
    assert!(
        hint.contains("render this one with D2") && hint.contains("over the 15"),
        "{hint}"
    );
    let (_, quiet) = f.run(&["--max-nodes", "40", "big.md"], 0);
    assert!(quiet.is_empty(), "{quiet}");
}

#[test]
fn embeds_and_repository_roots() {
    let f = Fixture::new();
    f.write(
        "assets/diagram.svg",
        "<svg><rect width='1' height='1'/></svg>",
    );
    f.write("assets/가.png", "x");
    for text in [
        "![[assets/diagram.svg]]",
        "![flow](assets/diagram.svg)",
        "![b](https://img.example/x.png)\n![c](//cdn.example/y.png)",
        "![가](assets/%EA%B0%80.png)",
        "See [[Another Note]] and ![[Another Note]].",
    ] {
        f.check("embed.md", text, "");
    }
    for text in [
        "![[assets/gone.svg]]",
        "![flow](assets/gone.svg)",
        r#"![f](assets/gone.svg "제목")"#,
        "![a](<assets/gone.svg>)",
    ] {
        f.check(
            "embed.md",
            text,
            "embedded asset not found: assets/gone.svg",
        );
    }
    // A draft outside Git cannot resolve a repository-rooted embed.
    f.check("loose.md", "![x](/img/whatever.png)", "");
    f.write(".git/HEAD", "ref: refs/heads/main\n");
    f.write("img/x.png", "x");
    f.check("deep/rooted.md", "![x](/img/x.png)", "");
    f.check(
        "deep/missing.md",
        "![x](/img/gone.png)",
        "embedded asset not found: /img/gone.png",
    );
    f.write("wt/.git", "gitdir: /elsewhere/.git/worktrees/x\n");
    f.write("wt/img/y.png", "x");
    f.check("wt/deep/rooted.md", "![y](/img/y.png)", "");
}

#[test]
fn comments_code_and_line_numbers() {
    let f = Fixture::new();
    f.check("comment.md", "<!-- old: ![a](assets/removed.png) -->\n", "");
    f.check(
        "multi.md",
        "# t\n\n<!--\nold block:\n![a](assets/removed.png)\n-->\n",
        "",
    );
    f.check(
        "commented-lines.md",
        "# t\n\n<!--\na\nb\n-->\n![x](assets/gone.svg)\n",
        "commented-lines.md:7: embedded asset not found: assets/gone.svg",
    );
    f.check("embed-shown.md","Write `![[assets/example.svg]]` to embed.\n\nOr with a path that wraps: `![[assets/very-long-name\nexample.svg]]` in prose.\n\n```md\n![[assets/fenced.svg]]\n```\n","");
    f.check(
        "embed-after-code.md",
        "```md\n![[assets/fenced.svg]]\n```\n\n![[assets/gone.svg]]\n",
        "embed-after-code.md:5: embedded asset not found: assets/gone.svg",
    );
}

#[test]
fn svg_and_file_errors() {
    let f = Fixture::new();
    f.check(
        "empty.svg",
        "<svg xmlns='http://www.w3.org/2000/svg'></svg>",
        "no drawable elements",
    );
    f.check(
        "not.svg",
        "<html>nope</html>",
        "does not contain an <svg> element",
    );
    f.check("real.svg", "<svg><path d='M0 0'/></svg>", "");
    f.check("notes.txt", "text", "unsupported file type");
    let (_, stderr) = f.run(&["absent.md"], 1);
    assert!(stderr.contains("not a file"), "{stderr}");
}
