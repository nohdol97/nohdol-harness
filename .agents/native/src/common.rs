use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};

pub const PRECISION_EDIT_LABEL: &str = "precision-edit";

// Only a leading bold bullet in an unfenced section is registry data.
// Every heading level closes the current section.
fn items(base: &Path, title: &str) -> Vec<(String, String)> {
    let Ok(bytes) = fs::read(base.join("REGISTRY.md")) else {
        return vec![];
    };
    let mut result = Vec::new();
    let mut fenced = false;
    let mut active = false;
    for line in String::from_utf8_lossy(&bytes).split([
        '\n', '\r', '\u{b}', '\u{c}', '\u{1c}', '\u{1d}', '\u{1e}', '\u{85}', '\u{2028}',
        '\u{2029}',
    ]) {
        if line.trim_start().starts_with("```") {
            fenced = !fenced;
            continue;
        }
        if fenced {
            continue;
        }
        let heading = line.trim_start_matches('#');
        if (1..=6).contains(&(line.len() - heading.len()))
            && heading.starts_with(char::is_whitespace)
        {
            let name = heading.trim();
            active = name == title
                || (title != "설치처 프로필"
                    && name
                        .strip_prefix(title)
                        .is_some_and(|s| s.starts_with(char::is_whitespace)));
            continue;
        }
        if !active {
            continue;
        }
        let Some(content) = line
            .trim_start()
            .strip_prefix(['-', '*'])
            .and_then(|s| s.trim_start().strip_prefix("**"))
        else {
            continue;
        };
        // Require at least one character before the closing delimiter.
        let Some(first) = content.chars().next() else {
            continue;
        };
        if let Some(end) = content[first.len_utf8()..].find("**") {
            let end = end + first.len_utf8();
            result.push((
                content[..end].trim().to_owned(),
                content[end + 2..].to_owned(),
            ));
        }
    }
    result
}

pub fn read_install_profile(base: &Path) -> Option<String> {
    items(base, "설치처 프로필")
        .into_iter()
        .next()
        .map(|(label, _)| label)
}

pub fn read_lightweight_models(base: &Path) -> HashSet<String> {
    items(base, "경량 모델")
        .into_iter()
        .filter(|(label, _)| !label.is_empty())
        .map(|(label, _)| label.to_lowercase())
        .collect()
}

pub fn read_tier_model_labels(base: &Path) -> Vec<String> {
    items(base, "등급 모델")
        .into_iter()
        .map(|(label, _)| label.to_lowercase())
        .collect()
}

pub fn read_tier_models(base: &Path) -> HashMap<String, Vec<String>> {
    let mut tiers = HashMap::new();
    for (label, rest) in items(base, "등급 모델") {
        // Reject the entire row on malformed tokens so a fallback never becomes primary.
        let values = rest.split(['(', '（']).next().unwrap_or_default();
        let parts: Vec<_> = values.split('`').collect();
        if label.is_empty() || parts.len() < 3 || parts.len() % 2 == 0 {
            continue;
        }
        let tokens: Vec<_> = parts
            .iter()
            .skip(1)
            .step_by(2)
            .map(|s| s.to_lowercase())
            .collect();
        if tokens
            .iter()
            .all(|s| !s.is_empty() && !s.contains(char::is_whitespace))
        {
            tiers.entry(label.to_lowercase()).or_insert(tokens);
        }
    }
    tiers
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_registry(name: &str, text: &str, check: impl FnOnce(&Path)) {
        let root = std::env::temp_dir().join(format!("하네스 설정 {} {name}", std::process::id()));
        fs::create_dir(&root).unwrap();
        fs::write(root.join("REGISTRY.md"), text).unwrap();
        check(&root);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn lightweight_section_boundaries() {
        with_registry("light", "## 다른 절\n- **앞**\n## 경량 모델 (9절)\n   ```\n- **예시**\n```\n- **HAIKU** — 설명\n* ** nano **\n- ** **\n- 모델: **무시**\n- 그냥 글\n# 다른 문서\n- **뒤**\n## 경량 모델\n### 하위 절\n- **아래**\n## 경량 모델링\n- **다른 절**", |root|{
            assert_eq!(read_lightweight_models(root), HashSet::from(["haiku".into(),"nano".into()]));
        });
    }

    #[test]
    fn empty_missing_and_unreadable() {
        with_registry("empty", "", |root| {
            for path in [
                root.to_owned(),
                root.join("missing"),
                root.join("REGISTRY.md"),
            ] {
                assert!(read_lightweight_models(&path).is_empty());
                assert!(read_tier_models(&path).is_empty());
                assert!(read_tier_model_labels(&path).is_empty());
                assert_eq!(read_install_profile(&path), None);
            }
        });
    }

    #[test]
    fn first_profile_in_exact_section() {
        with_registry("profile","## 설치처 프로필 예시\n- **개인**\n## 설치처 프로필\n```\n- **개인**\n```\n- 프로필: **개인**\n- **사내**\n- **개인**",|root|{
            assert_eq!(read_install_profile(root).as_deref(),Some("사내"));
        });
    }

    #[test]
    fn first_valid_tier_preserves_order_and_skips_notes() {
        with_registry("tiers","## 경량 모델\n- **design** `outside`\n## 등급 모델 (설명)\n```\n- **design** `fenced`\n```\n- **Design** 미정\n- **Design** — `Fable` → `OPUS` （전각 `x`）\n- **design** `dup`\n- **explore** `sonnet` (`[light-ok]`)", |root|{
            assert_eq!(read_tier_models(root),HashMap::from([("design".into(),vec!["fable".into(),"opus".into()]),("explore".into(),vec!["sonnet".into()])]));
            assert_eq!(read_tier_model_labels(root),["design","design","design","explore"]);
        });
    }

    #[test]
    fn broken_values_remain_visible_to_integrity_check() {
        with_registry("broken","## 등급 모델\n- **A** `a b` `x`\n- **B** `a` `x\n- **C** `` `x`\n- **precision-edit** `good`",|root|{
            assert_eq!(read_tier_models(root),HashMap::from([(PRECISION_EDIT_LABEL.into(),vec!["good".into()])]));
            assert_eq!(read_tier_model_labels(root),["a","b","c","precision-edit"]);
        });
    }
}
