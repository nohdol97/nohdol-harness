# team-review — Team Mode & Conditional Check Details

> Loaded **on demand** when running Team mode or when a conditional Tests/Infra check fires. Primary mode table, `lean-low-risk`, and Solo rules stay in `../SKILL.md` (ADR 075).

## Simplicity / over-engineering perspective

Selected only for non-trivial logic diffs — looks only at what can be deleted (separate from correctness, security, performance).

- 5 tags: `stdlib` (reimplementing the standard library), `native` (duplicating platform/dependency features), `yagni` (single-implementation abstractions, unused config), `delete` (dead code, speculative features), `shrink` (can be shorter).
- Finding format: `L<line>: <tag> <what>. <replacement>.` End report with `net: -<N> lines possible` (or `Lean already`).
- Verdict criterion: root AGENTS.md §16 code minimalism — validation, error handling, security, and explicitly requested features are **not** deletion targets.
- Surgical-change check: untraceable adjacent cleanups/refactors are flagged as `L<line>: out-of-scope <what>` (only orphan code created by this change may be cleaned).

## Mutation check (Tests perspective only)

Apply **only when** the diff adds or alters a guard that a completion criterion rests on (branch condition, skip gate, validation, error path, rule check, harness githooks/hooks).

1. Mutate each guard once (delete condition, invert branch, or replace body with `return None`/`pass`) in a **scratch copy of the working tree** (never in place, never `git checkout` undo). Baseline-check first so unmutated test matches source tree.
2. Confirm the covering test turns red and the mutation hit the intended line.
3. Map each clause of the criterion to the mutation that kills it; unmutated clauses go into evidence field ④ (`unverified`).
4. A guard staying green under mutation is a must-fix on the Tests axis. Within a Solo-mode cap, mutations count toward the cap; declare remaining unmutated guards in ④.
5. Origin: pstack `principle-test-behavior-not-implementation` (ADR 065).

## Scaffold check (Tests perspective only)

Apply **only when** the target is the T0 test scaffold of a `work-tracker` code epic, or a later task of such an epic (`work-tracker/references/test-scaffold.md`).

- On T0: markers carrying a C number are required shape, not skipped tests. Verify every in-scope C number has a test or a `수동` reason inside reference §4, each test asserts observable outcome, and evidence shows tests failing at assertion/stub with markers disabled.
- On later tasks: the task's own C numbers pass with markers removed.
- Two Tests must-fixes: (1) scaffold test assertion weakened/replaced/deleted without a matching spec change in the same diff; (2) implementation diff inside T0 scope while T0 is unmerged with no logged waiver.

## Infra review checklist (`infra-specialist` in review mode)

Include in the prompt when the target touches k8s/AWS/manifests/IaC:

1. Container `resources.limits/requests`, PVC `storage`, and PVC count fit namespace LimitRange/ResourceQuota/StorageClass caps (admission pre-flight).
2. Rollout strategy, PodDisruptionBudget, and readiness/liveness probes guarantee zero downtime.
3. Secrets use `secretRef`/external secrets, never plaintext (§3).
4. `kubectl` target scope (`--context`, `-n`) is explicit.
5. Rollback procedure exists.

**Independence exception**: if `infra-specialist` authored the manifest in the build pipeline, a generic reviewer verifies with this checklist instead (no self-verification). External diff/PR review is always eligible.

## Solo mode rationale & measurements

- Inlining diffs ≤10KB eliminates re-collection round-trips; passing a path for >10KB avoids double-loading (measured 2026-07-22: 53KB diff worked via pointer).
- Free-exploration review of a small docs diff cost ~58k tokens per run (2026-07-22); ~10 tool-call cap + scope limits cut ~30–50%.
- Report files assume write-once/read-N-times; a produce-verify pair has N=1 consumer (orchestrator), so skipping `_workspace/` file on lean Solo low-risk diffs of 1–3 files saves pure overhead unless a must-fix is found.

## with / without

| Metric | Without this skill | With this skill |
|---|---|---|
| Blind spots | One reviewer's bias carries to final verdict | Perspective decomposition + independent parallel + gate |
| Verdict criteria | Taste/impression | Reproducible verdict against spec criteria |
| Cost | Same weight for every review | Risk-tiered — lean Solo for low-risk, Solo for single-axis high-risk, Team only for 2+ overlapping risk axes |
| Rework cost | New reviewer and full recollection each round | Same reviewer thread + delta re-verification |
| Noise | Evidence-free findings mixed in | Excluded at the gate |
