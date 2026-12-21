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

**Applying tiers is the orchestrator's job**: `tier` is a harness-only field the CLI ignores, so on every Claude Agent call **explicitly set `model` per root AGENTS.md §9** — design gets the current CLI's highest-performing model, implement and explore the standard model, and a REGISTRY.md 「등급 모델」 line for the role itself wins. Without it members inherit the session model and the tier policy (especially "no lightweight models for verification") is silently dropped. Codex dispatches get only the lightweight ban from `tier-gate`, so apply the §9 table by reading it.

**`tier-gate` enforces this for Claude dispatches** (ADR 069). `.agents/hooks/tier-gate.py` reads REGISTRY.md's 「등급 모델」 section — per tier, or per role where a line names a role (that line wins), first value primary, later values fallbacks — and blocks an `Agent`/`Task` dispatch of a tier-declaring role whose `model` is omitted or differs from the primary of that role's line, else its tier's line; the block message names the value. Use a fallback only when the primary is unavailable (usage limit or overload), with `[fallback-ok]` in the prompt. The lightweight ban is unchanged, including no `[light-ok]` on a `design` dispatch.

**Primary availability and mid-task fallback (ADR 070).** Where the line lists a fallback, `tier-gate` probes the primary before dispatch. A primary at its usage limit or overloaded (HTTP 429/529) is blocked with the fallback named: re-dispatch at once on it with `[fallback-ok]` (not a question for the user); a `[fallback-ok]` dispatch is re-probed and blocked while the primary answers. A dispatch failing otherwise while the primary answers is retried once on the primary; a second failure is reported. **When a dispatch returns `Agent terminated early due to an API error: You've hit your … limit`**, the primary ran out mid-task: immediately re-dispatch the same role on the fallback with `[fallback-ok]` and a continuation packet (original prompt, the artifact paths the agent was writing, "continue from what those files hold; do not redo finished sections"); never restart, wait for the reset, or ask the user. The effort column has **no dispatch parameter on the Agent path** (a subagent inherits the session grade; only Codex `spawn_agent` takes `reasoning_effort`). Details: `conditional-details.md` 「Model dispatch details」.

## B. Subagent mode (alternative)

Use for **parallel collection** needing no team communication; the orchestrator only collects results. **Include the output path and the instruction to read the target project's AGENTS.md in the prompt body** (e.g., `_workspace/<task>/phase1_<name>_report.md`).

**Name the working location in the prompt whenever it is not the session cwd.** Subagents inherit only the parent's cwd (the harness root), while **subproject file-changing work lives in a worktree** (`branch-workflow`) and `project/<name>/` sits on an unrelated branch — an agent left to infer may write to the wrong branch, even main. Give the **absolute worktree path** and say its git commands run as `git -C <that path>` (committing stays with the orchestrator layer). Applies to every mutating dispatch, most to the 3+-file implementer path.

**A dispatch that will *read* a subproject checkout carries the fetch instruction in its own prompt** — `git -C project/<name> fetch origin`, then judge from `origin/main`. That checkout is nobody's per-task refresh target and the agent never loads `branch-workflow` or `wrapup`; read-only dispatches get no worktree, so the clause above does not cover them (changelog 2026-08-03). Default 1–3 agents; more requires disjoint partitions that one agent cannot cover within the work cap, recorded in the Phase 0 budget.

**7-element issuing-prompt skeleton**: **TASK** (what) / **OUTCOME** (completion criteria, expected artifacts) / **SKILLS** / **TOOLS** / **MUST DO** / **MUST NOT** (boundaries — §3 positive-form constraints first) / **CONTEXT** (output path, AGENTS.md to read, upstream artifacts, **the working location whenever it is not the session cwd**, **the fetch instruction whenever the agent will read a subproject checkout**). A checklist, not boilerplate — omit what does not apply (root §16); it reduces output-quality variance.

**Concurrent-issuing rule (violating it degenerates to serial)**: Agent calls with no mutual dependency **must all be issued in one response (same turn)**. `run_in_background: true` is the default for **every** dispatch, even a single agent whose result the next step needs: report what is running, end the turn, and resume from the completion notification (user decision 2026-07-24); reserve foreground for short lookups (≲1 min) whose result must be inlined in the same response. That pattern applies to **interactive sessions**; headless runs (`claude -p`) complete dependent dispatches synchronously. Sequence only when a previous agent's result is needed in the prompt — that is a pipeline, not mode B; declare it with depends_on.

**Parallel-write isolation (mode-agnostic)**: when issuing **2 or more concurrent** agents that modify files in the same repository (implementer, infra-specialist — and **any agent whose prompt assigns a mutate-run-revert step**, a reviewer proving a guard by mutation included: the assigned act decides, not the role's contract — unless the prompt confines the mutation to the agent-rules ⑨ scratch copy; `isolation: worktree` starts from HEAD and would miss an uncommitted diff under review), set `isolation: worktree` on each Agent call even when target files differ (the index, build artifacts, and formatters touch the same tree). If worktrees are unsupported, split file scopes or serialize with depends_on. Reads and sequential runs need no isolation.
