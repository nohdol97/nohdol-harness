use regex::Regex;
use serde_json::Value;
use std::{
    env, fs,
    io::{self, Read, Seek, Write},
    path::{Path, PathBuf},
    process::ExitCode,
    time::Duration,
};

const REMINDER: &str = r#"[gate-reminder] 이 세션은 조사·진단(kubectl/로그 등)으로 시작해 지금 첫 파일 수정에 진입했다 — 진단→구현 전환점은 orchestrate Phase 0-1 게이트의 재판정 대상이다(루트 AGENTS.md 7절 3항, 명시적 '구현해줘'가 없어도 트리거). 이 수정을 진행하기 전에:
1. 게이트 판정(직접 수행/단독 서브에이전트/생성-검증 쌍/팀)과 근거를 한 줄로 사용자에게 선언하라.
2. 3+파일 구현이면 implementer, k8s·인프라 매니페스트면 infra-specialist를 발행하라(메인 루프 직접 구현은 ≤2파일·저위험 + 독립 reviewer일 때만).
이미 이 세션에서 판정을 선언했거나 네가 발행된 서브에이전트라면, 그 사실을 확인하고 같은 호출을 재시도하라 — 이 알림은 세션당 1회만 차단한다."#;

fn safe_id(id: &str) -> bool {
    // Reject drive prefixes, alternate streams, aliases and Windows device names.
    let stem = id
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    !id.is_empty()
        && !id.ends_with(['.', ' '])
        && !id.contains(['/', '\\', ':', '\0'])
        && !matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        && !matches!(
            stem.strip_prefix("COM")
                .or_else(|| stem.strip_prefix("LPT")),
            Some("1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³")
        )
}

fn diagnostic(command: &str) -> bool {
    Regex::new(
        r"\b(kubectl|argocd|stern|journalctl|docker\s+logs|helm\s+(status|get)|aws\s+logs)\b",
    )
    .unwrap()
    .is_match(command)
}

fn skip_path(path: &str) -> bool {
    let path = path.replace('\\', "/");
    path.split('/').any(|part| part == "_workspace")
        || ["/tmp/", "/var/tmp/", "/private/tmp/"]
            .iter()
            .any(|prefix| path.starts_with(prefix))
}

fn excluded(input: &Value) -> Option<bool> {
    for key in ["file_path", "notebook_path"] {
        if !input[key].is_null() {
            let path = input[key].as_str()?;
            if !path.is_empty() {
                return Some(skip_path(path));
            }
        }
    }
    let command = if input["command"].is_null() {
        ""
    } else {
        input["command"].as_str()?
    };
    let patch =
        Regex::new(r"(?m)^\*\*\* (?:(?:Add|Update|Delete) File|Move to):\s*(.+?)\s*$").unwrap();
    let mut paths = patch.captures_iter(command).peekable();
    Some(paths.peek().is_some() && paths.all(|cap| skip_path(&cap[1])))
}

fn record(dir: &Path, path: &Path) -> io::Result<()> {
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.path().symlink_metadata() {
                if meta.is_file()
                    && meta
                        .modified()
                        .ok()
                        .and_then(|t| t.elapsed().ok())
                        .is_some_and(|age| age > Duration::from_secs(7 * 86400))
                {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }
    fs::File::create_new(path)?.write_all(b"diag")
}

fn run() -> Option<ExitCode> {
    let mode = env::args_os().nth(2)?;
    let event: Value = serde_json::from_reader(io::stdin().lock()).ok()?;
    let id = event["session_id"].as_str().filter(|s| safe_id(s))?;
    let input = &event["tool_input"];
    if !input.is_null() && !input.is_object() {
        return None;
    }
    if mode == "--record" {
        if !diagnostic(input["command"].as_str()?) {
            return None;
        }
    } else if mode != "--check" {
        return None;
    }

    let mut dir = env::var_os("CLAUDE_PROJECT_DIR")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::current_dir().ok())?;
    for name in ["_workspace", ".gate-reminder"] {
        dir.push(name);
        if mode == "--record" {
            let _ = fs::create_dir(&dir);
        }
        if !dir.symlink_metadata().ok()?.is_dir() {
            return None;
        }
    }
    let path = dir.join(id);
    if mode == "--record" {
        let _ = record(&dir, &path);
        return None;
    }
    if !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    let mut state = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)
        .ok()?;
    let mut contents = String::new();
    state.read_to_string(&mut contents).ok()?;
    if contents.trim() != "diag" || excluded(input)? {
        return None;
    }
    state.rewind().ok()?;
    state.write_all(b"reminded").ok()?;
    state.set_len(8).ok()?;
    writeln!(io::stderr(), "{REMINDER}").ok()?;
    Some(ExitCode::from(2))
}

pub fn main() -> ExitCode {
    run().unwrap_or(ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn session_filename() {
        for name in [
            "", ".", "..", "a/b", "a\\b", "C:bad", "aux.txt", "CON", "Lpt1", "x.", "x ", "a\0b",
        ] {
            assert!(!safe_id(name), "{name}");
        }
        assert!(safe_id("session-한글_10"));
    }

    #[test]
    fn targets() {
        assert!(excluded(&json!({"notebook_path":"C:\\repo\\_workspace\\note"})).unwrap());
        assert!(excluded(
            &json!({"command":"*** Add File: _workspace/log\n*** Delete File: /tmp/x"})
        )
        .unwrap());
        assert!(!excluded(
            &json!({"command":"*** Update File: _workspace/log\r\n*** Move to: app/x"})
        )
        .unwrap());
        assert!(!excluded(&json!({})).unwrap());
    }

    #[test]
    fn diagnostics() {
        assert!(diagnostic("echo a; helm   get release"));
        assert!(!diagnostic("mykubectl helm list docker logs2"));
        assert!(diagnostic("kubectl get pods # 한글"));
    }
}
