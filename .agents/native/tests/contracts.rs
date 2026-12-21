//! Active policy, skill routing, and retirement contracts.
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};
fn root() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
}
fn read(path: impl AsRef<Path>) -> String {
    let path = root().join(path);
    fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("{}: {e}", path.display()))
        .replace("\r\n", "\n")
}
fn skill(name: &str) -> String {
    read(format!(".agents/skills/{name}/SKILL.md"))
}
fn reference(name: &str) -> String {
    read(format!(".agents/skills/orchestrate/references/{name}.md"))
}
fn section<'a>(text: &'a str, start: &str, end: &str) -> &'a str {
    text.split_once(start)
        .unwrap_or_else(|| panic!("missing {start}"))
        .1
        .split(end)
        .next()
        .unwrap()
}
#[track_caller]
fn has(text: &str, terms: &[&str]) {
    for term in terms {
        assert!(text.contains(term), "missing {term:?}")
    }
}
#[track_caller]
fn excludes(text: &str, terms: &[&str]) {
    for term in terms {
        assert!(!text.contains(term), "unexpected {term:?}")
    }
}
fn files(dir: &str) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(root().join(dir))
        .unwrap()
        .map(|e| e.unwrap().path())
}
fn agents() -> impl Iterator<Item = PathBuf> {
    files(".agents/agents").filter(|p| p.extension().is_some_and(|e| e == "md"))
}
fn skills() -> impl Iterator<Item = PathBuf> {
    files(".agents/skills")
        .map(|p| p.join("SKILL.md"))
        .filter(|p| p.is_file())
}
fn description(text: &str) -> &str {
    text.lines()
        .find_map(|l| l.strip_prefix("description:"))
        .expect("description")
        .trim()
        .trim_matches(['"', '\''])
}

#[test]
fn retired_runner_cannot_be_invoked() {
    for name in [
        "pi_workers.py",
        "pi_workers_test.py",
        "pi_workers_benchmark.py",
    ] {
        assert!(!root()
            .join(".agents/skills/orchestrate/scripts")
            .join(name)
            .exists());
    }
}
#[test]
fn active_entry_points_do_not_route_to_retired_runner() {
    for path in agents().chain(skills()).chain(
        [
            "AGENTS.md",
            "AGENTS.ko.md",
            "CLAUDE.md",
            "README.md",
            ".agents/skills/README.ko.md",
            ".agents/skills/doc-writer/references/templates.md",
            ".agents/skills/metaskill/references/patterns.md",
        ]
        .map(PathBuf::from),
    ) {
        excludes(
            &read(path),
            &[
                "corporate-pi.md",
                "pi_workers.py",
                "Pi implements",
                "internal Pi workers",
                "Pi owns implementation",
                "Pi writer",
                "Pi explorer",
                "host review of Pi output",
            ],
        );
    }
}
#[test]
fn retirement_notices_have_no_launch_recipe() {
    for path in [
        ".agents/skills/orchestrate/references/corporate-pi.md",
        "docs/runbooks/pi-worker-cli-setup.md",
    ] {
        let t = read(path);
        assert!(t.contains("Retired") || t.contains("폐기"));
        has(&t, &["055"]);
        excludes(&t, &["```", "pi_workers.py"]);
    }
}
#[test]
fn standalone_pi_identity_and_skills_still_exist() {
    has(&read(".pi/APPEND_SYSTEM.md"), &["Pi Coding Agent"]);
    has(&skill("orchestrate"), &["### Pi execution mapping"]);
    has(&skill("branch-workflow"), &["### Pi checkout option"]);
}
fn evaluation() -> String {
    section(
        &skill("team-review"),
        "**Evaluation-independence check (Tests perspective only)**",
        "**Infra domain specialization",
    )
    .to_owned()
}
#[test]
fn tests_perspective_fires_only_for_validation_design() {
    has(
        skill("team-review")
            .lines()
            .find(|l| l.starts_with("| Tests |"))
            .unwrap(),
        &["evaluation-independence check below"],
    );
    has(
        &evaluation(),
        &[
            "eval",
            "metric",
            "experiment",
            "benchmark",
            "scorer",
            "holdout",
            "only when",
        ],
    );
}
#[test]
fn tests_perspective_maps_roles_to_external_truth() {
    has(
        &evaluation(),
        &[
            "model",
            "scorer",
            "designer",
            "dataset",
            "independent external ground truth",
        ],
    );
}
#[test]
fn tests_perspective_names_observed_circularity_patterns() {
    has(
        &evaluation(),
        &[
            "rubric/category",
            "private recipe",
            "labeler pool",
            "curation recipe",
            "hypothesis",
            "validator prompt/data",
        ],
    );
}
#[test]
fn check_reuses_tests_perspective_without_more_calls() {
    has(
        &evaluation(),
        &["does not add a perspective, reviewer, or fan-out call"],
    );
}
#[test]
fn korean_view_exposes_the_boundary() {
    has(
        &read(".agents/skills/README.ko.md"),
        &["평가 독립성", "외부 정답", "추가 reviewer 호출 없음"],
    );
}
#[test]
fn blind_source_is_unverified_not_none() {
    has(
        &reference("inflight-survey"),
        &[
            "Codex and Pi peers never appear in it",
            "is reported \"unverified for that class\", never \"none\"",
            "Get-CimInstance Win32_Process",
            "It is not a conjunct of the stopped test",
        ],
    );
}
#[test]
fn stopped_test_does_not_key_on_session_files_or_unrecorded_cli() {
    excludes(
        reference("inflight-survey")
            .lines()
            .find(|l| l.starts_with("Exclude from the overlap set:"))
            .unwrap(),
        &[
            "session file",
            "which CLI",
            "last 30 minutes",
            "after the note's time, and no session",
        ],
    );
}
#[test]
fn pending_redesign_spec_exists() {
    assert!(root()
        .join("docs/specs/2026-11-28-inflight-stopped-test-cli-class.md")
        .is_file());
}
#[test]
fn infra_review_names_review_mode_for_tier_gate() {
    has(
        &skill("team-review"),
        &["The issuing prompt states `review mode` verbatim"],
    );
    has(
        &read(".agents/agents/infra-specialist.md"),
        &["review-tier: design"],
    );
}
#[test]
fn log_and_suite_policy() {
    has(
        &read("AGENTS.md"),
        &[
            "references/test-execution.md",
            "one post-change + one final run maximum per task across all agents",
        ],
    );
    has(
        &reference("test-execution"),
        &[
            "stdout/stderr",
            "exit code",
            "never overwrite",
            "display truncation",
            "at most once after changes and once at final verification",
            "shared across host/workers/reviewers",
            "targeted tests",
            "timeout/cancellation",
            "do not reset",
            "unverified",
        ],
    );
}
#[test]
fn full_suites_go_through_slot_limiter() {
    for t in [
        read("AGENTS.md"),
        read("AGENTS.ko.md"),
        reference("test-execution"),
    ] {
        has(&t, &[".agents/native/bin/harness suite-slot"]);
    }
    assert!(root().join(".agents/native/src/suite_slot.rs").is_file());
    has(
        &reference("test-execution"),
        &["not an attempt under spec R3", "one call", "never ran"],
    );
}
#[test]
fn review_uses_same_budget() {
    has(
        &read(".agents/agents/reviewer.md"),
        &["task-wide full-suite budget", "§13-2"],
    );
}
#[test]
fn pi_identity_is_system_only_and_keeps_profile() {
    has(
        &read(".pi/APPEND_SYSTEM.md"),
        &[
            "Pi Coding Agent",
            "AGENTS.md §11",
            "system prompt",
            "REGISTRY.md",
            ".agents/native/bin/harness memory-index",
            "§8",
        ],
    );
    has(
        section(&read("AGENTS.md"), "**Pi runtime exception", "\n## "),
        &[
            "not from file existence",
            "Claude/Codex",
            "§3",
            "corporate root-edit",
            "data-egress",
        ],
    );
}
#[test]
fn policy_consumers_defer_to_pi_exception() {
    for n in [
        "orchestrate",
        "team-review",
        "metaskill",
        "project-status",
        "tool-eval",
        "branch-workflow",
    ] {
        has(&skill(n), &["Pi runtime exception", "§11"]);
    }
}
#[test]
fn branch_only_recipe_starts_from_remote_main() {
    let branch = skill("branch-workflow");
    let recipe = section(
        section(&branch, "### Pi checkout option", "## Start procedure"),
        "```bash\n",
        "\n```",
    )
    .replace("<checkout>", "checkout")
    .replace("<type>/<description>", "feat/pi-test");
    let tmp = std::env::temp_dir().join(format!(
        "한글 Pi {}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir(&tmp).unwrap();
    let git = |cwd: &str, args: &[&str]| {
        let out = Command::new("git")
            .current_dir(tmp.join(cwd))
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap().trim().to_owned()
    };
    let commit = |msg: &str| {
        git(
            "origin",
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "--allow-empty",
                "-m",
                msg,
            ],
        )
    };
    git(".", &["init", "-b", "main", "origin"]);
    commit("base");
    git(".", &["clone", "origin", "checkout"]);
    commit("new main");
    let out = Command::new("bash")
        .current_dir(&tmp)
        .args(["-e", "-c", &recipe])
        .output()
        .unwrap();
    assert!(out.status.success(), "{out:?}");
    assert_eq!(
        git("checkout", &["branch", "--show-current"]),
        "feat/pi-test"
    );
    assert_eq!(
        git("checkout", &["rev-parse", "HEAD"]),
        git("origin", &["rev-parse", "main"])
    );
    assert!(!Command::new("git")
        .current_dir(tmp.join("checkout"))
        .args(["rev-parse", "--abbrev-ref", "@{upstream}"])
        .output()
        .unwrap()
        .status
        .success());
    assert_eq!(
        git("checkout", &["worktree", "list", "--porcelain"])
            .lines()
            .filter(|l| l.starts_with("worktree "))
            .count(),
        1
    );
    fs::remove_dir_all(tmp).unwrap();
}
#[test]
fn retired_entrypoints_are_absent() {
    for path in [
        ".agents/skills/harness-review/SKILL.md",
        ".agents/hooks/harness-review-reminder.py",
    ] {
        assert!(!root().join(path).exists());
    }
}
#[test]
fn startup_keeps_other_hooks_without_review() {
    let claude: serde_json::Value = serde_json::from_str(&read(".claude/settings.json")).unwrap();
    let codex: toml::Value = toml::from_str(&read(".codex/config.toml")).unwrap();
    for config in [claude, serde_json::to_value(codex).unwrap()] {
        let joined = config["hooks"]["SessionStart"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|g| g["hooks"].as_array().unwrap())
            .map(|h| h["command"].as_str().unwrap())
            .collect::<Vec<_>>()
            .join("\n");
        excludes(&joined, &["harness-review"]);
        has(&joined, &["agentsview-daemon", "worklog-reminder"]);
    }
}
fn rotation_rules() -> String {
    let orch = skill("orchestrate");
    let core = section(
        &orch,
        "## Completed-task context rotation",
        "## Final response format",
    );
    has(
        core,
        &[
            "references/context-rotation.md",
            ".agents/native/bin/harness session-handoff paused",
            ".agents/native/bin/harness session-handoff spawn",
        ],
    );
    assert!(
        core.find(".agents/native/bin/harness session-handoff close")
            .unwrap()
            < core
                .find("After the pause check permits continuation")
                .unwrap()
    );
    core.to_owned() + &reference("context-rotation")
}
fn resume() -> String {
    section(&skill("work-tracker"), "## Flow 3", "## Flow 4").to_owned()
}
#[test]
fn review_scale_is_independent_of_execution_scale() {
    let orch = skill("orchestrate");
    has(
        section(&orch, "### 0-1.", "### 0-2."),
        &["6+ changed files", "execution only"],
    );
    let review = section(&orch, "## Verification-mandatory rule", "\n## ");
    has(
        review,
        &[
            "single-axis high-risk",
            "precision-edit",
            "Solo",
            "2+ overlapping independent risk axes",
            "scope exceeded",
            "lean-low-risk",
            "tests + CI + human PR review",
            "normative harness changes",
            "autonomous PR merge",
        ],
    );
    excludes(review, &["At large scale (6+ changed files) or high risk"]);
}
#[test]
fn orchestrate_declares_budget_reuse_and_mandatory_verification() {
    has(
        &skill("orchestrate"),
        &[
            "Agent-call budget",
            "Reuse the existing agent thread",
            "new independent risk axis",
            "mandatory verification first",
            "≤2-file low-risk direct implementation=1 reviewer",
            "3+-file generate-verify=1 implementer + 1 reviewer",
        ],
    );
}
#[test]
fn overlap_requires_stable_input_and_join() {
    has(
        skill("team-review").split("## Solo mode").next().unwrap(),
        &[
            "targeted tests pass",
            "revision and diff",
            "in parallel",
            "serialize",
            "one owner",
            "required reruns",
            "both results",
            "invalidate",
            "delta review",
        ],
    );
}
#[test]
fn resume_reuses_only_matching_evidence() {
    has(
        section(&skill("work-tracker"), "## Flow 2", "## Flow 3"),
        &[
            "검증",
            "커밋",
            "범위",
            "결과",
            "전체 시험",
            "미확인",
            "<private>",
        ],
    );
    has(
        &resume(),
        &[
            "full-suite count",
            "unchanged",
            "unverified",
            "live checks",
            "required tests",
            "in-flight survey",
            "T0 hold",
        ],
    );
}
#[test]
fn trivial_edit_exit() {
    has(
        section(
            &reference("inflight-survey"),
            "## Direct exit",
            "## Local task",
        ),
        &[
            "behavior-preserving",
            "≤2",
            "infra",
            "precision-edit",
            "independent review",
            "skip dispatch",
            "branch-workflow",
        ],
    );
}
#[test]
fn ready_work_after_each_completion() {
    has(
        &reference("execution"),
        &[
            "each completion",
            "depends_on",
            "budget",
            "explicit sequence",
            "isolation: worktree",
            "shared outputs",
        ],
    );
}
#[test]
fn dispatch_context_budget() {
    let text = reference("execution");
    assert!(text.len() <= 5518);
    has(
        &text,
        &[
            "[fallback-ok]",
            "mid-task",
            "absolute worktree",
            "fetch origin",
            "same turn",
            "no lightweight",
            "conditional-details.md",
        ],
    );
}
#[test]
fn known_epic_one_read() {
    has(
        &resume(),
        &[
            "--json state,labels,body,comments",
            "OPEN",
            "epic",
            "gh issue list",
            "live checks",
            "unverified",
        ],
    );
}
#[test]
fn reuse_scope_and_bootstrap() {
    has(
        &reference("execution"),
        &["Batch independent reads", "dirty state", "fresh checks"],
    );
    has(
        &skill("branch-workflow"),
        &[
            "one bootstrap owner",
            "lockfiles",
            "same worktree",
            "never symlink/copy",
            "required tests",
        ],
    );
}
#[test]
fn harness_edit_contract_budget() {
    let text = skill("metaskill");
    assert!(text.len() <= 33000);
    let rules = section(&text, "## Skill common rules", "## Completion checklist");
    assert_eq!(
        regex::Regex::new(r"(?m)^(\d+)\. ")
            .unwrap()
            .captures_iter(rules)
            .map(|c| c[1].to_owned())
            .collect::<Vec<_>>(),
        (1..=15).map(|n| n.to_string()).collect::<Vec<_>>()
    );
    has(
        rules,
        &[
            "gitignored",
            "generators",
            "runtime strings",
            "measured failure",
            "git show",
            "record file",
            "before independent review",
            "9,000",
        ],
    );
    has(
        rules.split_once("15. **Justifying cases**").unwrap().1,
        &["in the change record"],
    );
    has(
        &text,
        &[
            "[검증 불가]",
            "[precision-edit]",
            "corporate",
            "§13-0",
            "carry-in.md",
        ],
    );
}
#[test]
fn survey_and_new_reviewer_scope() {
    let survey = reference("inflight-survey");
    assert!(survey.len() <= 10500);
    has(
        &survey,
        &[
            "Held tasks",
            "unverified",
            "stopped",
            "Wait and watch",
            "ListAgents",
            "Get-CimInstance",
            ".agents/native/bin/harness session-handoff paused",
        ],
    );
    has(
        section(
            &reference("conditional-details"),
            "# CLI execution mapping",
            "# Review checkpoints",
        ),
        &[
            "fork_turns",
            "none",
            "same reviewer",
            "user constraints",
            "role contract",
            "full history",
            "diff",
            "test evidence",
        ],
    );
}
#[test]
fn delta_packet_and_read_once_contract() {
    has(
        section(
            &skill("orchestrate"),
            "9. **Read once, then pass a Delta packet**",
            "10. **Bound tool and visible output**",
        ),
        &[
            "already injected root `AGENTS.md`",
            "content changed",
            "compaction",
            "evidence conflicts",
            "goal",
            "decisions",
            "changed files",
            "diff text/path",
            "latest test output",
            "unverified scope",
        ],
    );
}
#[test]
fn dispatch_details_are_loaded_before_dispatch() {
    let core = skill("orchestrate");
    has(
        &core,
        &["references/execution.md", "references/team-execution.md"],
    );
    let details = reference("execution");
    has(&details, &["**Parallel-write isolation"]);
    let headings = [
        "### A. Agent team mode",
        "### C. Hybrid mode",
        "## Shutdown sequence",
        "## team-log.jsonl event contract",
    ];
    has(&reference("team-execution"), &headings);
    excludes(&(core + &details), &headings);
}
#[test]
fn survey_routes_to_collection_and_watch() {
    let survey = reference("inflight-survey");
    has(
        &survey,
        &[
            ".agents/native/bin/harness inflight",
            "wait-and-watch.md",
            "unverified",
        ],
    );
    excludes(&survey, &["Fingerprint only release signals"]);
    has(
        &reference("wait-and-watch"),
        &[
            "Fingerprint only release signals",
            ".agents/native/bin/harness session-handoff paused",
            "Stop watching and report",
            "inflight-survey.md",
        ],
    );
}
#[test]
fn session_rotation_is_only_at_completed_boundary() {
    has(
        &rotation_rules(),
        &[
            "**100k tokens or higher**",
            "completed task boundary",
            "Never rotate mid-task",
            "evidence",
            "decisions",
            "next step",
            "unverified scope",
        ],
    );
}
#[test]
fn session_end_continuation_until_user_stop() {
    has(
        &rotation_rules(),
        &[
            "**Continuation at session end (any context size)**",
            "whether or not the threshold was reached",
            "**A stop from the user ends it**",
            "a successor prompt never re-grants work the user stopped",
            "or a user stop of the chain",
            "does not carry over",
            "This session completed at least one task",
        ],
    );
    has(
        &read("AGENTS.md"),
        &[
            "opens a successor at any context size, until the user stops the chain",
            "only via `.agents/native/bin/harness session-handoff spawn --prompt-file <file>`",
            "never a raw `paseo`/`pi` process",
        ],
    );
}
#[test]
fn continues_below_threshold_on_every_project() {
    has(
        &rotation_rules(),
        &[
            "**Continuous run (every project, every installation profile)**",
            "take the next ready task in this same session",
            "names one task ends when that task does",
            "stops only what depends on it",
            "no peer holds",
            "§3 confirmation — stops",
            "ends the run at once",
            "covers all remaining ready work",
        ],
    );
    for text in [skill("orchestrate"), reference("inflight-survey")] {
        excludes(&text, &["sequentially on corporate"]);
    }
}
#[test]
fn session_merge_gate() {
    let branch = skill("branch-workflow");
    has(
        section(&branch, "## Session merge", "## Worktree cleanup"),
        &[
            "every installation profile",
            "PASS on the PR's final head",
            "could not run → do not merge",
            "full suite green",
            "Do not wait for CI",
            "caused by this change",
            "--match-head-commit",
            "never `--admin`",
            "never `--auto`",
            "triggers a production deploy",
            "needs the §3 confirmation first",
            "stops only what depends on it",
            "Merge only PRs this session owns",
            "Clean up in the same turn",
            "Host self-review does not count",
            "PR patch is unchanged",
            "delta review",
            "never loop",
            "cause undetermined",
            "shown unrelated",
            "unknown trigger on a deployable project → treat as deploying",
            "are respected",
            "a precondition fails twice",
            "a live peer holds overlapping files",
            "touches credentials or migrates user data",
            "shows its author stopped",
            "`headRefOid`",
        ],
    );
    let cleanup = section(&branch, "## Worktree cleanup", "## Edge cases");
    let [remove, merge, delete] = [
        "worktree remove <abs-path>   #",
        "merge --ff-only origin/main   #",
        "branch -d <branch>\n",
    ]
    .map(|step| cleanup.find(step).unwrap());
    assert!(remove < merge && merge < delete);
    has(cleanup, &["branch --show-current)\" = main &&"]);
    let policy = read("AGENTS.md");
    has(
        &policy,
        &[
            "§3 still binds a merge that deploys",
            "The owning session merges its own sub-project PR",
        ],
    );
    excludes(
        &policy,
        &[
            "let the user merge",
            "merge stays with the user",
            "PRs and user merge stay",
        ],
    );
    excludes(&read("CLAUDE.md"), &["The user alone merges"]);
}
#[test]
fn tool_and_user_output_contract() {
    has(
        section(
            &skill("orchestrate"),
            "9. **Read once, then pass a Delta packet**",
            "Fixed message format",
        ),
        &[
            "Keep raw logs in `_workspace/`",
            "conclusion",
            "finding index",
            "evidence pointers",
            "unverified scope",
            "`rtk`",
            "targeted ranges/filters",
            "raw or tee-preserved output",
            "1–2 sentences",
            "result, key evidence, and unverified scope",
            "safety decisions",
            "failure analysis",
        ],
    );
}
#[test]
fn solo_review_boundaries() {
    let review = skill("team-review");
    let agent = read(".agents/agents/reviewer.md");
    excludes(description(&review), &["large/high-risk"]);
    has(
        &review,
        &[
            "4+ files low risk",
            "6-file single-axis low-risk refactor starts in Solo",
            "1-line auth/condition/guard edit is high-risk",
            "2+ independent risk axes overlapping",
        ],
    );
    excludes(&review, &["3–5 files"]);
    for text in [&review, &agent] {
        has(text, &["1–3 files", "must-fix", "ADR 064"]);
        excludes(text, &["≤2–3"]);
    }
    has(agent.split_once("**Output**").unwrap().1, &["1–3 files"]);
    excludes(&read(".agents/skills/README.ko.md"), &["6파일 이상이거나"]);
}
#[test]
fn team_review_reuses_same_reviewer_for_delta() {
    has(
        &skill("team-review"),
        &[
            "Agent-call budget",
            "same reviewer thread",
            "delta re-verification",
            "new independent risk axis",
        ],
    );
}
#[test]
fn every_agent_has_context_economy_contract() {
    for file in agents().filter(|p| {
        !p.file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("README")
    }) {
        has(
            &read(file),
            &[
                "Context economy",
                "already injected root `AGENTS.md`",
                "content changed",
                "compaction",
                "unverified scope",
            ],
        );
    }
}
#[test]
fn skill_descriptions_keep_routing_contract() {
    let bounded = [
        "carryover",
        "context7",
        "defuddle",
        "doc-writer",
        "metaskill",
        "orchestrate",
        "release",
        "team-review",
        "tool-audit",
        "tool-eval",
        "work-tracker",
        "wrapup",
    ];
    for path in skills() {
        let text = read(&path);
        let desc = description(&text);
        has(desc, &["Re-run:"]);
        if bounded.contains(
            &path
                .parent()
                .unwrap()
                .file_name()
                .unwrap()
                .to_str()
                .unwrap(),
        ) {
            has(desc, &["Not for"]);
        }
    }
}
#[test]
fn skill_descriptions_keep_representative_positive_routes() {
    for (name, terms) in [
        ("branch-workflow", ["push to main", "PR 생성"]),
        ("context7", ["library", "라이브러리 문서"]),
        (
            "project-status",
            ["what changed across projects", "전체 현황"],
        ),
        ("tool-audit", ["harness-native", "사용 실측"]),
        ("work-tracker", ["where was I", "하던 작업 뭐였지"]),
    ] {
        has(description(&skill(name)), &terms);
    }
}
#[test]
fn adjacent_routing_boundaries_remain_explicit() {
    has(
        description(&skill("branch-workflow")),
        &["never --auto/--admin", "never push directly to main"],
    );
    has(
        description(&skill("context7")),
        &["Anthropic/Claude API", "model-ID", "general programming"],
    );
    has(
        description(&skill("tool-audit")),
        &["harness-native usage", "metaskill"],
    );
}
#[test]
fn claude_keeps_required_anchors() {
    let text = read("CLAUDE.md");
    assert!(text.starts_with("@AGENTS.md\n"));
    has(
        &text,
        &[
            "## Harness: root",
            "Korean",
            "orchestrate",
            "team-review",
            "metaskill",
            "Autonomous execution",
            "comprehension",
            "QA/test-and-fix",
            "design → `architect`",
            "Preserve §3 and data-loss confirmations",
            "diff reading guide",
        ],
    );
}
#[test]
fn budget_preserves_mandatory_safety_verification() {
    has(
        &skill("orchestrate"),
        &[
            "safety, security, infra, and spec verification remain mandatory",
            "independence from the author requires a different owner",
        ],
    );
}
