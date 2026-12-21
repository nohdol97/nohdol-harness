// ADR 023. Keep high-confidence provider formats only. No harness exemption.
use crate::git_gate::{commit_root, git};
use regex::RegexSet;
use std::ffi::OsString;
pub const PATTERNS: &[(&str, &str)] = &[
    ("개인키 블록", r"-----BEGIN [A-Z ]*PRIVATE KEY"),
    ("AWS Access Key ID", r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"),
    ("GitHub 토큰", r"\bgh[pousr]_[A-Za-z0-9]{36,}\b"),
    (
        "GitHub fine-grained 토큰",
        r"\bgithub_pat_[A-Za-z0-9_]{22,}\b",
    ),
    ("Slack 토큰", r"\bxox[baprs]-[0-9A-Za-z-]{10,}"),
    ("Google API 키", r"\bAIza[0-9A-Za-z_-]{35}"),
    ("Stripe 키", r"\b[sr]k_(?:live|test)_[0-9a-zA-Z]{20,}\b"),
    ("OpenAI/Anthropic 계열 키", r"\bsk-[A-Za-z0-9_-]{20,}"),
];

pub fn run(args: &[OsString]) -> i32 {
    let Some(repo) = commit_root(args, "[secret-ok]") else {
        return 0;
    };
    let Some(diff) = git(
        &repo,
        &[
            "diff",
            "--cached",
            "-U0",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--diff-filter=ACMR",
        ],
    ) else {
        return 0;
    };
    scan(&diff)
}

fn scan(diff: &str) -> i32 {
    let patterns =
        RegexSet::new(PATTERNS.iter().map(|(_, pattern)| pattern)).expect("secret-gate patterns");
    let mut header = false;
    let mut path = "?";
    let mut line_no = 0usize;
    let mut count = 0;
    let mut report = String::new();
    for line in diff.lines() {
        if line.starts_with("diff --git ") {
            header = true;
        } else if header && line.starts_with("+++ ") {
            let name = &line[4..];
            path = name.strip_prefix("b/").unwrap_or(name);
        } else if line.starts_with("@@") {
            header = false;
            line_no = line
                .split_once('+')
                .and_then(|(_, rest)| rest.split([',', ' ']).next()?.parse().ok())
                .unwrap_or(0);
        } else if line.starts_with('+') {
            // An added line can itself begin with "++ ". Never emit its contents.
            if let Some(id) = patterns.matches(line).iter().next() {
                count += 1;
                if count <= 10 {
                    report.push_str(&format!("\n  {path}:{line_no} — {}", PATTERNS[id].0));
                }
            }
            line_no += 1;
        }
    }
    if count == 0 {
        return 0;
    }
    if count > 10 {
        report.push_str(&format!(" 외 {}건", count - 10));
    }
    eprintln!("[secret-gate] 커밋 차단 — 스테이징된 변경에 자격증명 패턴이 있습니다 (루트 AGENTS.md 3절: 시크릿 기록 금지).{report}
조치 중 하나를 선택하세요:
  1) 시크릿을 제거(환경변수·시크릿 매니저로 이동)하고 다시 커밋한다 (원칙).
  2) 문서 예시·테스트 픽스처 등 오탐이면, 사용자에게 확인받은 뒤
     커밋 메시지에 [secret-ok] 를 포함해 다시 커밋한다.");
    65
}
