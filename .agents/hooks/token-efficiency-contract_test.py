#!/usr/bin/env python3
"""토큰 효율 규범 회귀 — 스펙 2026-07-25-token-efficiency-contract."""
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


def description(rel):
    match = re.search(r"^description:\s*[\"']?(.*?)[\"']?\s*$", read(rel), re.M)
    if not match:
        raise AssertionError("description missing: %s" % rel)
    return match.group(1)


def section(rel, start, end):
    text = read(rel)
    body = text.split(start, 1)[1]
    return body.split(end, 1)[0]


class TokenEfficiencyContractTest(unittest.TestCase):
    def test_review_scale_is_independent_of_execution_scale(self):
        path = ".agents/skills/orchestrate/SKILL.md"
        gate = section(path, "### 0-1.", "### 0-2.")
        self.assertIn("6+ changed files", gate)
        self.assertIn("execution only", gate)
        review = section(path, "## Verification-mandatory rule", "\n## ")
        for phrase in ("single-axis high-risk", "precision-edit", "Solo",
                       "2+ overlapping independent risk axes", "scope exceeded",
                       "lean-low-risk", "tests + CI + human PR review",
                       "normative harness changes", "autonomous PR merge"):
            self.assertIn(phrase, review)
        self.assertNotIn("At large scale (6+ changed files) or high risk", review)

    def test_orchestrate_declares_budget_reuse_and_mandatory_verification(self):
        text = read(".agents/skills/orchestrate/SKILL.md")
        for phrase in ("Agent-call budget", "Reuse the existing agent thread",
                       "new independent risk axis", "mandatory verification first",
                       "≤2-file low-risk direct implementation=1 reviewer",
                       "3+-file generate-verify=1 implementer + 1 reviewer"):
            self.assertIn(phrase, text)

    def test_overlap_requires_stable_input_and_join(self):
        common = read(".agents/skills/team-review/SKILL.md").split("## Solo mode", 1)[0]
        for phrase in ("targeted tests pass", "revision and diff", "in parallel",
                       "serialize", "one owner", "required reruns", "both results",
                       "invalidate", "delta review"):
            self.assertIn(phrase, common)

    def test_resume_reuses_only_matching_evidence(self):
        path = ".agents/skills/work-tracker/SKILL.md"
        progress = section(path, "## Flow 2", "## Flow 3")
        resume = section(path, "## Flow 3", "## Flow 4")
        for phrase in ("검증", "커밋", "범위", "결과", "전체 시험", "미확인", "<private>"):
            self.assertIn(phrase, progress)
        for phrase in ("full-suite count", "unchanged", "unverified", "live checks",
                       "required tests", "in-flight survey", "T0 hold"):
            self.assertIn(phrase, resume)

    def test_trivial_edit_exit(self):
        text = read(".agents/skills/orchestrate/references/inflight-survey.md")
        fast = text.split("## Direct exit", 1)[-1].split("## Local task", 1)[0]
        for term in ("behavior-preserving", "≤2", "infra", "precision-edit",
                     "independent review", "skip dispatch", "branch-workflow"):
            self.assertIn(term, fast)

    def test_ready_work_after_each_completion(self):
        text = read(".agents/skills/orchestrate/references/execution.md")
        for term in ("each completion", "depends_on", "budget", "explicit sequence",
                     "isolation: worktree", "shared outputs"):
            self.assertIn(term, text)

    def test_dispatch_context_budget(self):
        text = read(".agents/skills/orchestrate/references/execution.md")
        self.assertLessEqual(len(text.encode()), 5518)
        for term in ("[fallback-ok]", "mid-task", "absolute worktree", "fetch origin",
                     "same turn", "no lightweight", "conditional-details.md"):
            self.assertIn(term, text)

    def test_known_epic_one_read(self):
        text = section(".agents/skills/work-tracker/SKILL.md", "## Flow 3", "## Flow 4")
        for term in ("--json state,labels,body,comments", "OPEN", "epic", "gh issue list",
                     "live checks", "unverified"):
            self.assertIn(term, text)

    def test_reuse_scope_and_bootstrap(self):
        dispatch = read(".agents/skills/orchestrate/references/execution.md")
        for term in ("Batch independent reads", "dirty state", "fresh checks"):
            self.assertIn(term, dispatch)
        branch = read(".agents/skills/branch-workflow/SKILL.md")
        for term in ("one bootstrap owner", "lockfiles", "same worktree",
                     "never symlink/copy", "required tests"):
            self.assertIn(term, branch)

    def test_harness_edit_contract_budget(self):
        path = ".agents/skills/metaskill/SKILL.md"
        text = read(path)
        self.assertLessEqual(len(text.encode()), 33000)
        rules = section(path, "## Skill common rules", "## Completion checklist")
        self.assertEqual(re.findall(r"^(\d+)\. ", rules, re.M), [str(n) for n in range(1, 16)])
        for term in ("gitignored", "generators", "runtime strings", "measured failure",
                     "git show", "record file", "before independent review", "9,000"):
            self.assertIn(term, rules)
        self.assertIn("in the change record", rules.split("15. **Justifying cases**", 1)[1])
        for term in ("[검증 불가]", "[precision-edit]", "corporate", "§13-0", "carry-in.md"):
            self.assertIn(term, text)

    def test_survey_and_new_reviewer_scope(self):
        base = ".agents/skills/orchestrate/references/"
        survey = read(base + "inflight-survey.md")
        self.assertLessEqual(len(survey.encode()), 10500)
        for term in ("Held tasks", "unverified", "stopped", "Wait and watch",
                     "ListAgents", "Get-CimInstance", ".agents/native/bin/harness session-handoff paused"):
            self.assertIn(term, survey)
        mapping = section(base + "conditional-details.md", "# CLI execution mapping", "# Review checkpoints")
        for term in ("fork_turns", "none", "same reviewer", "user constraints",
                     "role contract", "full history", "diff", "test evidence"):
            self.assertIn(term, mapping)

    def test_delta_packet_and_read_once_contract(self):
        text = section(
            ".agents/skills/orchestrate/SKILL.md",
            "9. **Read once, then pass a Delta packet**",
            "10. **Bound tool and visible output**",
        )
        for phrase in ("already injected root `AGENTS.md`", "content changed",
                       "compaction", "evidence conflicts", "goal", "decisions",
                       "changed files", "diff text/path", "latest test output",
                       "unverified scope"):
            self.assertIn(phrase, text)

    def rotation_rules(self):
        core = section(".agents/skills/orchestrate/SKILL.md",
                       "## Completed-task context rotation", "## Final response format")
        self.assertIn("references/context-rotation.md", core)
        self.assertIn(".agents/native/bin/harness session-handoff paused", core)
        self.assertIn(".agents/native/bin/harness session-handoff spawn", core)
        self.assertLess(core.index(".agents/native/bin/harness session-handoff close"),
                        core.index("After the pause check permits continuation"))
        return core + read(".agents/skills/orchestrate/references/context-rotation.md")

    def test_dispatch_details_are_loaded_before_dispatch(self):
        core = read(".agents/skills/orchestrate/SKILL.md")
        self.assertIn("references/execution.md", core)
        details = read(".agents/skills/orchestrate/references/execution.md")
        self.assertIn("**Parallel-write isolation", details)
        self.assertIn("references/team-execution.md", core)
        team = read(".agents/skills/orchestrate/references/team-execution.md")
        for heading in ("### A. Agent team mode", "### C. Hybrid mode", "## Shutdown sequence",
                        "## team-log.jsonl event contract"):
            self.assertIn(heading, team)
            self.assertNotIn(heading, core + details)

    def test_survey_routes_to_collection_and_watch(self):
        base = ".agents/skills/orchestrate/"
        survey = read(base + "references/inflight-survey.md")
        self.assertIn(".agents/native/bin/harness inflight", survey)
        self.assertIn("wait-and-watch.md", survey)
        self.assertIn("unverified", survey)
        self.assertNotIn("Fingerprint only release signals", survey)
        watch = read(base + "references/wait-and-watch.md")
        for phrase in ("Fingerprint only release signals", ".agents/native/bin/harness session-handoff paused",
                       "Stop watching and report", "inflight-survey.md"):
            self.assertIn(phrase, watch)

    def test_session_rotation_is_only_at_completed_boundary(self):
        text = self.rotation_rules()
        self.assertIn("**100k tokens or higher**", text)
        self.assertIn("completed task boundary", text)
        self.assertIn("Never rotate mid-task", text)
        for phrase in ("evidence", "decisions", "next step", "unverified scope"):
            self.assertIn(phrase, text)

    def test_session_end_continuation_until_user_stop(self):  # C10 (R4)
        text = self.rotation_rules()
        for phrase in ("**Continuation at session end (any context size)**",
                       "whether or not the threshold was reached",
                       "**A stop from the user ends it**",
                       "a successor prompt never re-grants work the user stopped",
                       "or a user stop of the chain",
                       "does not carry over",
                       "This session completed at least one task"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, text)
        root = read("AGENTS.md")
        self.assertIn("opens a successor at any context size, until the user stops the chain", root)
        # The always-loaded line must name the mechanism: Pi sessions that read only it
        # spawned successors as raw paseo/pi processes (two cases, 2026-11-27).
        for phrase in ("only via `.agents/native/bin/harness session-handoff spawn --prompt-file <file>`",
                       "never a raw `paseo`/`pi` process"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, root)

    def test_continues_below_threshold_on_every_project(self):  # ADR 064
        text = self.rotation_rules()
        for phrase in ("**Continuous run (every project, every installation profile)**",
                       "take the next ready task in this same session",
                       "names one task ends when that task does",
                       "stops only what depends on it", "no peer holds", "§3 confirmation — stops",
                       "ends the run at once", "covers all remaining ready work"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, text)
        for path in (".agents/skills/orchestrate/SKILL.md",
                     ".agents/skills/orchestrate/references/inflight-survey.md"):
            self.assertNotIn("sequentially on corporate", read(path))

    def test_session_merge_gate(self):  # ADR 064
        text = section(".agents/skills/branch-workflow/SKILL.md",
                       "## Session merge", "## Worktree cleanup")
        for phrase in ("every installation profile", "PASS on the PR's final head",
                       "could not run → do not merge", "full suite green",
                       "Do not wait for CI", "caused by this change", "--match-head-commit",
                       "never `--admin`", "never `--auto`", "triggers a production deploy",
                       "needs the §3 confirmation first", "stops only what depends on it",
                       "Merge only PRs this session owns", "Clean up in the same turn",
                       "Host self-review does not count", "PR patch is unchanged",
                       "delta review", "never loop", "cause undetermined", "shown unrelated",
                       "unknown trigger on a deployable project → treat as deploying",
                       "are respected", "a precondition fails twice", "a live peer holds overlapping files",
                       "touches credentials or migrates user data",
                       "shows its author stopped", "`headRefOid`"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, text)
        cleanup = section(".agents/skills/branch-workflow/SKILL.md", "## Worktree cleanup", "## Edge cases")
        steps = [cleanup.index(c) for c in ("worktree remove <abs-path>   #", "merge --ff-only origin/main   #",
                                            "branch -d <branch>\n")]
        self.assertEqual(steps, sorted(steps))
        self.assertIn("branch --show-current)\" = main &&", cleanup)
        root = read("AGENTS.md")
        self.assertIn("§3 still binds a merge that deploys", root)
        self.assertIn("The owning session merges its own sub-project PR", root)
        for stale in ("let the user merge", "merge stays with the user", "PRs and user merge stay"):
            self.assertNotIn(stale, root)
        self.assertNotIn("The user alone merges", read("CLAUDE.md"))

    def test_tool_and_user_output_contract(self):
        text = section(
            ".agents/skills/orchestrate/SKILL.md",
            "9. **Read once, then pass a Delta packet**",
            "Fixed message format",
        )
        for phrase in ("Keep raw logs in `_workspace/`", "conclusion",
                       "finding index", "evidence pointers", "unverified scope",
                       "`rtk`", "targeted ranges/filters",
                       "raw or tee-preserved output", "1–2 sentences",
                       "result, key evidence, and unverified scope",
                       "safety decisions", "failure analysis"):
            self.assertIn(phrase, text)

    def test_solo_review_boundaries(self):
        path = ".agents/skills/team-review/SKILL.md"
        skill = read(path)
        agent = read(".agents/agents/reviewer.md")
        self.assertNotIn("large/high-risk", description(path))
        self.assertIn("4+ files low risk", skill)
        self.assertNotIn("3–5 files", skill)
        self.assertIn("6-file single-axis low-risk refactor starts in Solo", skill)
        self.assertIn("1-line auth/condition/guard edit is high-risk", skill)
        self.assertIn("2+ independent risk axes overlapping", skill)
        for text in (skill, agent):
            self.assertIn("1–3 files", text)
            self.assertIn("must-fix", text)
            self.assertIn("ADR 064", text)
            self.assertNotIn("≤2–3", text)
        self.assertIn("1–3 files", agent.split("**Output**", 1)[1])
        self.assertNotIn("6파일 이상이거나", read(".agents/skills/README.ko.md"))

    def test_team_review_reuses_same_reviewer_for_delta(self):
        text = read(".agents/skills/team-review/SKILL.md")
        for phrase in ("Agent-call budget", "same reviewer thread",
                       "delta re-verification", "new independent risk axis"):
            self.assertIn(phrase, text)

    def test_every_agent_has_context_economy_contract(self):
        agent_dir = os.path.join(ROOT, ".agents", "agents")
        for filename in sorted(os.listdir(agent_dir)):
            if not filename.endswith(".md") or filename.startswith("README"):
                continue
            text = read(os.path.join(".agents/agents", filename))
            with self.subTest(agent=filename):
                self.assertIn("Context economy", text)
                self.assertIn("already injected root `AGENTS.md`", text)
                self.assertIn("content changed", text)
                self.assertIn("compaction", text)
                self.assertIn("unverified scope", text)

    def test_skill_descriptions_keep_routing_contract(self):
        skill_dir = os.path.join(ROOT, ".agents", "skills")
        bounded = {
            "carryover", "context7", "defuddle", "doc-writer",
            "metaskill", "orchestrate", "release",
            "team-review", "tool-audit", "tool-eval", "work-tracker", "wrapup",
        }
        for name in sorted(os.listdir(skill_dir)):
            rel = ".agents/skills/%s/SKILL.md" % name
            if not os.path.isfile(os.path.join(ROOT, rel)):
                continue
            desc = description(rel)
            with self.subTest(skill=name):
                self.assertIn("Re-run:", desc)
                if name in bounded:
                    self.assertIn("Not for", desc)

    def test_skill_descriptions_keep_representative_positive_routes(self):
        samples = {
            "branch-workflow": ("push to main", "PR 생성"),
            "context7": ("library", "라이브러리 문서"),
            "project-status": ("what changed across projects", "전체 현황"),
            "tool-audit": ("harness-native", "사용 실측"),
            "work-tracker": ("where was I", "하던 작업 뭐였지"),
        }
        for name, triggers in samples.items():
            desc = description(".agents/skills/%s/SKILL.md" % name)
            for trigger in triggers:
                with self.subTest(skill=name, trigger=trigger):
                    self.assertIn(trigger, desc)

    def test_adjacent_routing_boundaries_remain_explicit(self):
        samples = {
            "branch-workflow": ("never --auto/--admin", "never push directly to main"),
            "context7": ("Anthropic/Claude API", "model-ID", "general programming"),
            "tool-audit": ("harness-native usage", "metaskill"),
        }
        for name, boundaries in samples.items():
            desc = description(".agents/skills/%s/SKILL.md" % name)
            for boundary in boundaries:
                with self.subTest(skill=name, boundary=boundary):
                    self.assertIn(boundary, desc)

    def test_claude_keeps_required_anchors(self):
        text = read("CLAUDE.md")
        self.assertTrue(text.startswith("@AGENTS.md\n"))
        for phrase in ("## Harness: root", "Korean", "orchestrate",
                       "team-review", "metaskill", "Autonomous execution",
                       "comprehension", "QA/test-and-fix", "design → `architect`",
                       "Preserve §3 and data-loss confirmations",
                       "diff reading guide"):
            self.assertIn(phrase, text)

    def test_budget_preserves_mandatory_safety_verification(self):
        text = read(".agents/skills/orchestrate/SKILL.md")
        for phrase in ("safety, security, infra, and spec verification remain mandatory",
                       "independence from the author requires a different owner"):
            self.assertIn(phrase, text)


if __name__ == "__main__":
    unittest.main()
