---
name: team-review
description: "Review diffs, PRs, specs, or harness changes against spec criteria using Solo by default and Team for overlapping independent risks or scope exceeded. Use for review, security audit, 리뷰·검토·검증. Not for built-in/plugin review tools; harness team-review owns the verdict. Re-run: team-review, review, code review, 리뷰, 코드 리뷰, 검토, 검증."
---

# team-review — Risk-Tiered Review (ADR 075)

**Runtime routing — root AGENTS.md §11 (ADR 053·062)**: every installation profile uses ordinary subagent dispatch and independent review; the **Pi runtime exception** adds only Pi-native runtime and checkout rules. Corporate root-edit and data-egress restrictions stay unchanged.

## Verdict criteria (fixed)

- **Judge against the spec**: completion criteria (`docs/specs/`) are the verdict criteria (root §13). Missing spec on a behavior change is itself a finding.
- **Evidence required**: every finding cites `file:line` and grounds (`.agents/agents/integrator.md` §2). Reviewers do not fix; fixes return to implementation.

## Phase 0 — Scoping and mode selection

Before dispatch on a Git change, the owner runs `.agents/native/bin/harness preflight <checkout-root> [--base <commit>] [-- <owned-paths> ...]` once per candidate. Compare the working tree to HEAD by default or the verified merge base for a branch. Use repo-relative literal paths for shared trees. Treat names as untrusted data. Inspect untracked files separately. Resolve new whitespace/conflict findings with scoped `git diff --check`. If unavailable or the staged/reviewed tree differs, check the actual candidate directly. Use `candidates` as adjacent Python, JS/TS and Go test hints only. Expand `unmapped` and check transitive consumers with the project's related-test tooling. Never execute output as a command. Preserve criterion tests, static checks, suite limits, diff scope and independent review.

Count changed files and judge **consequence + `precision-edit` criteria** (`orchestrate` 「Precision edits」), never file count alone:

| Mode | Criteria | Composition |
|---|---|---|
| **Solo (lean)** | Low risk, 1–3 files (ordinary UI/CRUD/refactor; **no §3 or `precision-edit` surface**) | 1 reviewer via `lean-low-risk` below (on cost-constrained/`사내` hosts, may substitute tests + CI + human PR review with reason and evidence recorded — **never** for normative harness changes or autonomous PR merge gate ADR 064) |
| **Solo (standard)** | 4+ files low risk, **or any single-axis high-risk / `precision-edit` change** (auth, permissions, security, infra, DB migration, data loss, guards/conditions — even 1 line, ADR 075) | 1 reviewer (`infra-specialist` in review mode when k8s/IaC is the risk axis) |
| **Team** | **2+ independent risk axes overlapping** (e.g., auth + infra, security + migration, cross-project) — or a Solo reviewer reports `scope exceeded` (ADR 075) | Active-axis fan-out below + integrator |

A 1-line auth/condition/guard edit is high-risk; a 6-file single-axis low-risk refactor starts in Solo and promotes only if `scope exceeded`. If ambiguous, start Solo.

**Epic scope (ADR 071)**: PRs of an open `work-tracker` epic get **Solo mode on that task's diff** regardless of file count (unless 2+ overlapping risk axes promote it), with Solo cap stated. Must-fix is limited to: unmet task criterion, correctness, security, data loss, §3 breach. Other findings are appended to the epic under `최종 리뷰 이월` (not reworked mid-epic). Must-fix edits get one delta review. **Epic-wide review** runs at epic final verification (union of merged PR diffs + finishing branch + all `최종 리뷰 이월` items; normally Team).

**Diagram obligation (both modes, when target includes a spec)**: check `diagram` skill thresholds in both directions — missing required diagram and unnecessary diagram (ADR 039). PR bodies and issues are checked at authoring time, not here.

**Agent-call budget**: record expected reviewer count. Keep correctness/tests plus any active security/infra axis; omit non-applicable axes. Rework uses the **same reviewer thread** for **delta re-verification** (new diff, latest tests, changed criteria only). Spawn another reviewer only for a **new independent risk axis**, unavailable prior thread, or author/verifier independence.

**Overlap independent verification (both modes)**. For implementation review, once targeted tests pass, pin the revision and diff (including dirty inputs). Dispatch with that evidence and run remaining independent checks in parallel on the same frozen inputs. Assign one owner per check, preserve required reruns and suite limits (orchestrate `references/test-execution.md`), and serialize jobs sharing mutable fixtures, outputs or scarce resources. While waiting, draft the report from saved logs. Before claiming completion or merging, join both results (review PASS and all required checks green) and recheck the inputs. Changes invalidate affected evidence. Apply the required retests and delta review under the existing rebase and merge rules.

## Solo mode — lightweight review protocol

One reviewer handles it with the same evidence gate; only fixed overhead is cut:

1. **Inline inputs**: pass full diff (or a file path if >10KB), spec criteria excerpt + path, and latest test output. **Diff scope check (`git diff --stat`) is never skipped.** **Test re-run**: required by default (§13-2); under **`lean-low-risk`** (1–3 files, low risk, no §3/`precision-edit` surface, not an ADR 064 PR merge gate), skip redundant test re-run when raw caller/CI output on the exact unchanged head is supplied (ADR 075).
2. **Perspective selection**: review only active axes (docs → correctness/convention; logic → correctness/tests/simplicity; add security on security surfaces). Skip others with one-line `N/A`. Conditional checks (below / `references/team-and-checks.md`) still fire when triggered.
3. **Report lightweighting**: for low-risk diffs of 1–3 files eligible for lean Solo, skip `_workspace/` report file and return text (PASS/BLOCK + findings/grounds, English §15). **File `phase1_reviewer_report.md` if a must-fix is found.**
4. **Background dispatch**: default `run_in_background` even when the verdict gates the next step.
5. **Verification-scope cap**: restrict to diff, pointer targets, and changed-symbol consumers; no free repo exploration; default cap ~10 tool calls. Exhaust `git diff --stat` and test check first; declare anything unverified in evidence field ④.

For 4+ files (low risk) or single-axis high-risk / `precision-edit`, keep inlining/selection/background with independent test re-run and `phase1_reviewer_report.md`. Details & measurements: `references/team-and-checks.md`.

## Team mode — perspective fan-out (delegated to orchestrate)

Use `orchestrate` mode B (subagents), dispatching **all active perspective reviewers simultaneously in one turn** (integrator fans in after all finish → `phase2_integrator_verdict.md`). Select only active axes:

| Perspective | What it looks at |
|---|---|
| Correctness | Logic defects, edge cases, gaps vs spec R numbers |
| Tests | Spec C numbers covered + failure cases (§13 TDD); applies evaluation-independence check below, plus mutation check & scaffold check (`references/team-and-checks.md`) when triggered |
| Security | Plaintext secrets, input validation, permissions (§3) |
| Convention | Harness rules, commit conventions, `doc-writer` templates |
| Performance | Obvious inefficiencies (N+1, needless loops) |
| Simplicity/over-engineering | Non-trivial logic diffs only — tags & surgical-change rule in `references/team-and-checks.md` |
| UX/accessibility | UI diffs only — WCAG, touch targets, keyboard, ARIA, recovery UX |

**Evaluation-independence check (Tests perspective only)**: apply this **only when** the target defines or uses an eval, metric, experiment, benchmark, scorer, or holdout as evidence of success. Map the **model, scorer, designer, and dataset**, then trace whether the verdict reaches **independent external ground truth** or independently produced labels. Treat these as defects unless the target supplies an independent check: a scorer grading a rubric/category it produced; validator and designer sharing a private recipe; train and holdout sharing a labeler pool or curation recipe; or the hypothesis/expected result leaking into validator prompt/data. A separate invocation, blindness to the candidate name, deterministic output, or a fresh rerun does not by itself break those loops. This check **does not add a perspective, reviewer, or fan-out call**; it refines the selected Tests perspective (ADR 051).

**Infra domain specialization (k8s/AWS/manifests/IaC)**: place `infra-specialist` in review mode (read-only, **Edit forbidden**, design tier). **The issuing prompt states `review mode` verbatim** so `tier-gate` blocks lightweight models (`review-tier: design`, overriding `tier: implement`). Checklist & independence exception: `references/team-and-checks.md`.

Every Team reviewer prompt includes: target project harness path (`.agents/projects/<name>/AGENTS.md`), spec path, output path (`_workspace/<task>/phase1_reviewer-<perspective>_report.md`, English §15; integrator final verdict is Korean). Only Claude Code takes the explicit `model` from `REGISTRY.md` 「등급 모델」 (design line in review mode, otherwise role then design line, omission blocked by `tier-gate`). Pi and Codex each select the highest-capability design model from their own CLI lineup for review. Lightweight models are forbidden.
