//! Text preflight for Mermaid and embedded assets. This does not render diagrams.
use regex::Regex;
use std::{
    collections::HashSet,
    env, fs,
    path::{Path, PathBuf},
    process::ExitCode,
    sync::LazyLock,
};

macro_rules! re {
    ($pattern:literal) => {{
        static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new($pattern).unwrap());
        &*RE
    }};
}

const TYPES:&str="architecture-beta block-beta c4component c4container c4context c4deployment c4dynamic classdiagram erdiagram flowchart flowchart-elk gantt gitgraph graph journey kanban mindmap packet-beta pie quadrantchart requirementdiagram sankey-beta sequencediagram statediagram statediagram-v2 timeline xychart-beta zenuml";

fn style(first: &str) -> bool {
    matches!(
        first,
        "style" | "classdef" | "click" | "linkstyle" | "class"
    )
}

fn unquote(text: &str) -> String {
    let bare = re!(r#""[^"\n]*""#).replace_all(text, " ");
    re!(r"'[^'\n]*'").replace_all(&bare, " ").into_owned()
}

fn strip_labels(text: &str) -> String {
    let mut text = unquote(text);
    for pattern in [
        re!(r"\[[^\[\]\n]*\]"),
        re!(r"\([^()\n]*\)"),
        re!(r"\{[^{}\n]*\}"),
    ] {
        while let std::borrow::Cow::Owned(next) = pattern.replace_all(&text, " ") {
            text = next
        }
    }
    text
}

fn node_count(lines: &[&str]) -> usize {
    let mut ids = HashSet::new();
    for line in lines {
        let line = line.trim();
        if line.is_empty() || line.starts_with("%%") {
            continue;
        }
        let first = line.split_whitespace().next().unwrap().to_lowercase();
        let first = first.trim_end_matches(':');
        if style(first) {
            continue;
        }
        if first == "subgraph" {
            if let Some(id) = strip_labels(&line[8..]).split_whitespace().next() {
                ids.insert(id.to_owned());
            }
            continue;
        }
        for m in re!(r"[A-Za-z][A-Za-z0-9_-]*").find_iter(&strip_labels(line)) {
            let id = m.as_str().to_lowercase();
            if !style(&id)
                && !matches!(
                    id.as_str(),
                    "subgraph"
                        | "end"
                        | "direction"
                        | "tb"
                        | "td"
                        | "bt"
                        | "rl"
                        | "lr"
                        | "href"
                        | "call"
                        | "callback"
                )
            {
                ids.insert(m.as_str().to_owned());
            }
        }
    }
    ids.len()
}

fn spaced_reference(line: &str) -> bool {
    let text = re!(r#""[^"\n]*""#).replace_all(line, " ");
    let bare = strip_labels(&re!(r"\|[^|\n]*\|").replace_all(&text, " | "));
    let text =
        re!(r"(?:--|==|-\.)\s+[^-=|\n]+?\s+(?:-{2,}|={2,}|\.-+)[>ox]?").replace_all(&bare, " --> ");
    let mut word = false;
    for token in text.split_whitespace() {
        if re!(r"^[-=.<>~&|ox]*[-=.<>~&|][-=.<>~&|ox]*$").is_match(token) {
            word = false
        } else if !token.starts_with(":::") {
            if word {
                return true;
            }
            word = true
        }
    }
    false
}

// Stacked shape delimiters surround one label. Quoting protects the parser,
// but the markdown renderer still interprets the text inside the quotes.
fn labels(mut line: &str) -> Vec<(&str, bool)> {
    let mut labels = Vec::new();
    while let Some(start) = line.find(['"', '|', '[', '(', '{']) {
        line = &line[start..];
        let close = match line.as_bytes()[0] {
            b'"' => "",
            b'|' => {
                line = &line[1..];
                "|"
            }
            _ => {
                line = line.trim_start_matches(['[', '(', '{']);
                "])}"
            }
        };
        line = line.trim_start_matches(' ');
        if let Some(rest) = line.strip_prefix('"') {
            let (text, tail) = rest.split_once('"').unwrap_or((rest, ""));
            labels.push((text, true));
            line = tail;
        } else {
            let (text, tail) =
                line.split_at(line.find(|c: char| close.contains(c)).unwrap_or(line.len()));
            labels.push((text, false));
            line = tail;
        }
        line = line.trim_start_matches(|c: char| close.contains(c));
    }
    labels
}

fn quoted(s: &str) -> String {
    let s = s.replace('\\', "\\\\").replace('\t', "\\t");
    if s.contains('\'') && !s.contains('"') {
        format!("\"{s}\"")
    } else {
        format!("'{}'", s.replace('\'', "\\'"))
    }
}

fn markdown_label(text: &str, loc: &str, errors: &mut Vec<String>) {
    if text.contains("\\n") {
        errors.push(format!("{loc}: label {} holds a literal \\n - a markdown label renders it as two characters; use <br/> for the line break",quoted(text.trim())))
    }
    let br = re!(r"<br\s*/?>");
    let flat = br.replace_all(text, " ");
    let mut report = |s: &str, kind: &str, advice: &str| {
        errors.push(format!("{loc}: label {} {advice} - Mermaid renders \"Unsupported markdown: {kind}\" in place of the label",quoted(s)))
    };
    if re!(r"`[^`]*`").is_match(&flat) {
        report(
            flat.trim(),
            "codespan",
            "holds a backtick pair - drop the backticks",
        )
    } else if re!(r"!?\[[^\]]*\]\([^)]*\)").is_match(&flat) {
        report(
            flat.trim(),
            "link",
            "holds a markdown link - write the text and the target separately",
        )
    }
    for part in br.split(text).map(str::trim) {
        for (pattern,kind,advice) in [
            (re!(r"^\d{1,9}[.)](\s|$)"),"list","starts with an ordered-list marker - write '①' or '1 ·' instead; '1)' is a list marker too, and the backslash escape '1\\.' is dropped by the other label renderer"),
            (re!(r"^[-*+](\s|$)"),"list","starts with a bullet-list marker - drop it or write '·'"),
            (re!(r"^#{1,6}(\s|$)"),"heading","starts with a heading marker - drop the '#' or move it off the front"),
            (re!(r"^>"),"blockquote","starts with a blockquote marker - write '&gt;' or move it off the front"),
            (re!(r"^(?:-{3,}|\*{3,}|_{3,})$"),"hr","is a horizontal rule - use a different separator"),
        ]{
            if pattern.is_match(part){report(part,kind,advice);break}
        }
    }
}

fn flowchart(body: &[&str], location: &str, errors: &mut Vec<String>) {
    let (mut opened, mut closed) = (0, 0);
    for (i, line) in body.iter().enumerate() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("%%") {
            continue;
        }
        let loc = format!("{location}: line {}", i + 1);
        let first = line.split_whitespace().next().unwrap().to_lowercase();
        let first = first.trim_end_matches([':', ';']);
        if first == "subgraph" {
            opened += 1;
            let title = line[8..].trim();
            if re!(r#""[^"\n]*""#)
                .replace_all(title, " ")
                .contains(['(', ')'])
            {
                errors.push(format!("{loc}: subgraph title holds a parenthesis while unquoted - write subgraph ID[\"title (detail)\"]"))
            }
            if !title.contains(['[', '"']) {
                markdown_label(title, &loc, errors)
            }
        } else if line.eq_ignore_ascii_case("end") {
            closed += 1
        }
        for cap in re!(r"\[\[([^\]\n]+)\]\]").captures_iter(line) {
            let text = cap[1].trim();
            if !text.starts_with('"') {
                errors.push(format!("{loc}: subroutine label {} is unquoted and reads as a wikilink - Mermaid draws a subroutine box here and Obsidian links nothing inside a fence, so a pasted [[note]] connects to nothing; write [\"{text}\"] and link it in the prose, or [[\"{text}\"]] to keep the subroutine shape",quoted(text)))
            }
        }
        for (label, is_quoted) in labels(line) {
            if !is_quoted {
                if label.contains(['(', ')']) {
                    errors.push(format!("{loc}: unquoted label {} holds a parenthesis - quote it as [\"...(...)...\"]",quoted(label.trim())))
                } else if label.contains('"') {
                    errors.push(format!("{loc}: unquoted label {} holds a double quote - quote the whole label instead",quoted(label.trim())))
                }
            }
            if !style(first) {
                markdown_label(label, &loc, errors)
            }
        }
        if !style(first)
            && !matches!(
                first,
                "subgraph" | "end" | "direction" | "acctitle" | "accdescr" | "flowchart" | "graph"
            )
            && spaced_reference(line)
        {
            errors.push(format!(
                "{loc}: {} uses a node id containing a space - reference the id, not a title",
                quoted(line)
            ))
        }
    }
    if opened != closed {
        errors.push(format!("{location}: {opened} subgraph and {closed} end: every subgraph needs its own end on a line of its own"))
    }
}

fn check_block(body: &[&str], loc: &str, max: i64, errors: &mut Vec<String>) {
    let Some(decl) = body
        .iter()
        .map(|s| s.trim())
        .find(|s| !s.is_empty() && !s.starts_with("%%"))
    else {
        errors.push(format!("{loc}: mermaid block is empty"));
        return;
    };
    let kind = decl.split_whitespace().next().unwrap().to_lowercase();
    let kind = kind.trim_end_matches(';');
    if !TYPES.split_whitespace().any(|s| s == kind) {
        errors.push(format!(
            "{loc}: unknown mermaid diagram type {}",
            quoted(kind)
        ));
        return;
    }
    let bare = unquote(&body.join("\n"));
    for (a, b, name) in [
        ('[', ']', "square bracket"),
        ('(', ')', "parenthesis"),
        ('{', '}', "brace"),
    ] {
        let left = bare.matches(a).count();
        let right = bare.matches(b).count();
        if left != right {
            errors.push(format!(
                "{loc}: unbalanced {name}: {left} '{a}' and {right} '{b}'"
            ))
        }
    }
    if bare.matches('"').count() % 2 == 1 {
        errors.push(format!("{loc}: odd number of double quotes"))
    }
    if matches!(kind, "flowchart" | "flowchart-elk" | "graph") {
        flowchart(body, loc, errors);
        let nodes = node_count(if body[0].trim().is_empty() {
            body
        } else {
            &body[1..]
        });
        if nodes as i64 > max {
            eprintln!("diagram: {loc}: about {nodes} nodes, over the {max} Mermaid stays readable at - render this one with D2 and embed the SVG")
        }
    }
}

fn resolves(path: &Path, target: &str) -> bool {
    let parent = path.parent().unwrap();
    let exists = |name: &str| {
        if name.starts_with('/') {
            let file = path.canonicalize().ok();
            return file
                .as_ref()
                .and_then(|p| p.ancestors().skip(1).find(|dir| dir.join(".git").exists()))
                .is_none_or(|root| root.join(name.trim_start_matches('/')).exists());
        }
        parent.join(name).exists()
            || Path::new(name)
                .file_name()
                .is_some_and(|f| parent.join("assets").join(f).exists())
    };
    if exists(target) {
        return true;
    }
    // Markdown URLs often percent-encode non-ASCII filenames.
    let mut decoded = Vec::new();
    let mut from = 0;
    for m in re!(r"%[a-fA-F0-9]{2}").find_iter(target) {
        decoded.extend_from_slice(&target.as_bytes()[from..m.start()]);
        decoded.push(u8::from_str_radix(&m.as_str()[1..], 16).unwrap());
        from = m.end();
    }
    if from == 0 {
        return false;
    }
    decoded.extend_from_slice(&target.as_bytes()[from..]);
    exists(&String::from_utf8_lossy(&decoded))
}

// Preserve line numbers when a code span or HTML comment crosses lines.
fn prose(mut text: &str) -> String {
    let mut visible = String::new();
    while let Some(at) = text.find('`') {
        visible.push_str(&text[..at]);
        let tail = text[at..].trim_start_matches('`');
        let run = &text[at..text.len() - tail.len()];
        let block = re!(r"\n[ \t]*\n")
            .find(tail)
            .map_or(tail, |m| &tail[..m.start()]);
        if let Some(end) = block.find(run) {
            visible.extend(block[..end].matches('\n'));
            text = &tail[end + run.len()..];
        } else {
            visible.push_str(run);
            text = tail;
        }
    }
    visible.push_str(text);
    re!(r"(?s)<!--.*?-->")
        .replace_all(&visible, |m: &regex::Captures| {
            "\n".repeat(m[0].matches('\n').count())
        })
        .into_owned()
}

fn markdown(path: &Path, text: &str, max: i64, errors: &mut Vec<String>) -> usize {
    let lines: Vec<_> = text.lines().collect();
    let mut count = 0;
    let mut kept = lines.clone();
    let fence = re!(r"^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)\s*$");
    let mut i = 0;
    while i < lines.len() {
        let start = i;
        i += 1;
        let Some(caps) = fence.captures(lines[start]) else {
            continue;
        };
        while i < lines.len()
            && !fence
                .captures(lines[i])
                .is_some_and(|end| end[1].starts_with(&caps[1]))
        {
            i += 1
        }
        if caps[2].eq_ignore_ascii_case("mermaid") {
            count += 1;
            check_block(
                &lines[start + 1..i],
                &format!("{}:{}", path.display(), start + 1),
                max,
                errors,
            );
        }
        i = (i + 1).min(lines.len());
        kept[start..i].fill("");
    }
    for (number, line) in prose(&kept.join("\n")).lines().enumerate() {
        for pattern in [
            re!(r"!\[\[([^\[\]\n|]+)(?:\|[^\[\]\n]*)?\]\]"),
            re!(r#"!\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"\n]*")?\s*\)"#),
        ] {
            for cap in pattern.captures_iter(line) {
                let target = cap[1].trim();
                if !re!(r"^(?:[A-Za-z][A-Za-z0-9+.-]*:|//|#)").is_match(target)
                    && re!(r"(?i)\.(svg|png|jpe?g|webp)$").is_match(target)
                    && !resolves(path, target)
                {
                    errors.push(format!(
                        "{}:{}: embedded asset not found: {target}",
                        path.display(),
                        number + 1
                    ))
                }
            }
        }
    }
    count
}

fn arguments() -> Option<(i64, Vec<PathBuf>)> {
    let mut args = env::args_os().skip(2);
    let mut max = 15;
    let mut paths = Vec::new();
    while let Some(arg) = args.next() {
        let s = arg.to_string_lossy();
        if s == "--" {
            paths.extend(args.map(PathBuf::from));
            break;
        }
        if s == "--max-nodes" {
            max = args.next()?.to_str()?.parse().ok()?
        } else if let Some(n) = s.strip_prefix("--max-nodes=") {
            max = n.parse().ok()?
        } else if matches!(&*s, "-h" | "--help") {
            return Some((max, Vec::new()));
        } else if s.starts_with('-') && s != "-" {
            return None;
        } else {
            paths.push(PathBuf::from(arg))
        }
    }
    (!paths.is_empty()).then_some((max, paths))
}

pub fn main() -> ExitCode {
    const USAGE: &str = "usage: harness diagram-check [--max-nodes N] PATH [PATH ...]";
    let Some((max, paths)) = arguments() else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    if paths.is_empty() {
        println!("{USAGE}");
        return ExitCode::SUCCESS;
    }
    let mut errors = Vec::new();
    let mut diagrams = 0;
    for path in paths {
        let name = path.display();
        if !path.is_file() {
            errors.push(format!("{name}: not a file"));
            continue;
        }
        let suffix = path
            .extension()
            .map(|ext| format!(".{}", ext.to_string_lossy().to_lowercase()))
            .unwrap_or("(none)".to_string());
        match suffix.as_str() {
            ".md" | ".markdown" => match fs::read_to_string(&path) {
                Ok(text) => diagrams += markdown(&path, &text, max, &mut errors),
                Err(e) => errors.push(format!("{name}: {e}")),
            },
            ".svg" => match fs::read(&path) {
                Ok(data) => {
                    let text = String::from_utf8_lossy(&data);
                    if !text.contains("<svg") {
                        errors.push(format!("{name}: does not contain an <svg> element"))
                    } else if !re!(r"<(path|rect|circle|ellipse|line|polyline|polygon|text|g)\b")
                        .is_match(&text)
                    {
                        errors.push(format!("{name}: contains no drawable elements"))
                    }
                }
                Err(e) => errors.push(format!("{name}: {e}")),
            },
            _ => errors.push(format!("{name}: unsupported file type {suffix}")),
        }
    }
    if errors.is_empty() {
        println!("diagram: {diagrams} mermaid block(s) checked");
        ExitCode::SUCCESS
    } else {
        errors.sort();
        for e in errors {
            eprintln!("diagram: {e}")
        }
        ExitCode::FAILURE
    }
}
