# Common dispatch rules

## Standard team roster (reuse first)

Reuse the standard agents in `.agents/agents/` first (ad hoc members make rules drift).

| Agent | Tier | Role |
|---|---|---|
| explorer | explore | Collection, search, summarization (no source edits; Write only `_workspace/` reports) |
| architect | design | Spec drafts, task decomposition (depends_on), interface design (no code) |
| troubleshooter | design | Root cause: reproduce→hypothesize→verify→confirm (no fixes) |
| implementer | implement | Implements code, docs, config (holds Edit) |
| infra-specialist | implement (design when placed in review mode — team-review infra specialization rule) | k8s/AWS manifests and IaC, infra diagnosis, deploy planning (holds Edit; mutating commands require user confirmation) |
| reviewer | design | Verification and verdicts (no fixes) |
| integrator | design | Fan-in, integration gate, final report |

Define a domain-specific member ad hoc per root AGENTS.md §10 only when needed; if the same role repeats 3+ times, promote it to `.agents/agents/` via `metaskill` (ADR 011).

**Model selection (ADR 069)**. Apply root §9 on every dispatch. Only Claude Code uses REGISTRY.md 「등급 모델」 (role overrides tier outside review mode). Pi and Codex select primaries and fallbacks from their own CLI lineups using the same §9 tiers and lightweight restrictions. Claude ignores `tier`: set `model` explicitly (design highest, implement/explore standard by default). Claude’s tier-gate blocks omitted or mismatched models for tiered roles. Codex enforces only the lightweight ban via this hook. Use no lightweight model for verification or design, even with `[light-ok]` on design. Claude Agent inherits effort; Codex spawn_agent supports reasoning_effort.

**Primary availability and mid-task fallback (ADR 070)**. For Claude Code, the first listed model is primary. With fallbacks, tier-gate probes it even on fallback requests. Only on confirmed unavailability (usage limit/overload, 429/529) immediately redispatch the same role on its listed fallback with `[fallback-ok]`. A mid-task usage-limit error requires the original prompt, artifact paths and instructions to continue from partial work. Never restart completed sections, ask or wait for reset. Other failure with available primary: retry it once then report. On block or limit read `conditional-details.md` 「Model dispatch details」.

## B. Subagent mode (alternative)

Use for **parallel collection** needing no team communication; the orchestrator only collects results. **Include the output path and the instruction to read the target project's AGENTS.md in the prompt body** (e.g., `_workspace/<task>/phase1_<name>_report.md`).

**Location**. Name any cwd override. For every mutating subproject dispatch give the absolute worktree path from `branch-workflow` and require `git -C <that path>`. Only the orchestrator commits. The ordinary checkout may be on another branch. For any dispatch reading that checkout, include `git -C project/<name> fetch origin` and judge from origin/main. Read-only dispatches need no worktree. Default 1–3 agents; more requires disjoint partitions exceeding one agent's work cap, recorded in Phase 0.

**7-element issuing-prompt skeleton** (omit inapplicable items): TASK / OUTCOME (criteria, artifacts) / SKILLS / TOOLS / MUST DO / MUST NOT (§3 positive constraints first) / CONTEXT (output path, AGENTS.md, upstream artifacts, location and fetch instructions above). Pass deltas and pointers for available inputs. Preserve mandatory role contracts, review evidence and project rules.

**Batch independent reads** in one tool call when possible. Share scoped evidence by pointer with the revision, dirty state, scope and observed result. Recheck changed or uncertain inputs. Preserve fresh checks and independent reruns. Before review, test applicable prior failure cases (e.g. exact thresholds or nondefault Git settings) with local fixtures.

**Concurrent-issuing rule**. Dispatch independent agents together in one response (same turn). Interactive Claude: default `run_in_background: true` even for one dependency. Report running work, end the turn and resume on notification. Reserve foreground for short (≲1 min) inline lookups. Headless Claude completes dependent dispatches synchronously. A prompt requiring an upstream result is a pipeline; declare `depends_on`.

**Ready tasks**: after each completion, release only tasks whose `depends_on` prerequisites succeeded. Within budget, dispatch newly ready independent tasks without waiting for unrelated members. Honor the user's explicit sequence. Serialize overlapping edits or shared outputs unless isolated and integration is assigned.

**Parallel-write isolation (mode-agnostic)**: when issuing **2 or more concurrent** agents that modify files in the same repository (implementer, infra-specialist — and **any agent whose prompt assigns a mutate-run-revert step**, a reviewer proving a guard by mutation included: the assigned act decides, not the role's contract — unless the prompt confines the mutation to the agent-rules ⑨ scratch copy; `isolation: worktree` starts from HEAD and would miss an uncommitted diff under review), set `isolation: worktree` on each Agent call even when target files differ (the index, build artifacts, and formatters touch the same tree). If worktrees are unsupported, split file scopes or serialize with depends_on. Reads and sequential runs need no isolation.
