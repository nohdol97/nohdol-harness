@AGENTS.md

# CLAUDE.md

> `@AGENTS.md` injects the single source. This file holds only Claude-specific anchors (ADR 021·075).

- **Output language (§15)** Follow §15 for English corrections and requested formats. Default to Korean for chat and user-facing docs. Use English for model-only dispatches and interim `_workspace/` reports.
- **Routing (§7)**: implementation/fixes/refactors/continuations/cross-project → `orchestrate`; QA/test-and-fix → `orchestrate` (`troubleshooter`→`implementer`); opt-in design exploration → `discovery` (§7, §13); execution design → `architect` after that gate; review/security → `team-review`; harness → `metaskill`; specs/PR bodies → `doc-writer` (+ `diagram`); install → `harness-install`; multi-session/resume/epic issue creation → `work-tracker` (Flow 1 `epic` label in dashboard-read repos, §14); subproject branch/PR → `branch-workflow`; deploy → `release`; status → `project-status`; URL → `defuddle`; lib docs → `context7`; installed tool audit → `tool-audit`; adoption eval → `tool-eval`; `/rea` explicit only; `/watch` explicit only.
- **Invariants (§7·§11·§13)**: continuations & diagnosis→first product edit re-enter `orchestrate`; k8s/IaC → `infra-specialist`; matching harness skill beats built-in/external skills; owning session merges subproject PRs via `branch-workflow` 「Session merge」 (§5, ADR 064). **Autonomous execution (§13-0)**: take reasonable reversible in-scope defaults; ask only at §13-0 boundaries; Preserve §3 and data-loss confirmations, permissions, and required verification.
- **User comprehension (§13)**: delivery includes an ordered diff reading guide and non-obvious decision forks (report quality, no blocking quiz, ADR 041).
- **Context economy (ADR 032)**: do not reread imported `AGENTS.md`; pass delta packets; near 100k at a task boundary hand off to a fresh session; default updates 1–2 sentences.

## Harness: root

- Multi-project harness root. Route via `REGISTRY.md` and read the target sub-project `AGENTS.md` before project work.
