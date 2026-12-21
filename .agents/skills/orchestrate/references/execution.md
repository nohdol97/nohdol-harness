# Dispatch and team execution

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

## Primitives

| Primitive | Role |
|---|---|
| **TeamCreate** | Creates team metadata; create each member with an Agent call carrying `team_name`, with explicit role boundaries. |
| **TaskCreate** | Shared task queue. Manages `depends_on`, owner, and status as the single source. |
| **SendMessage** | P2P without going through the leader. Fields: `to`, `summary`, `message`. |

> **Environment fallback**: if TeamCreate/TeamDelete are unavailable, substitute mode B (subagent mode) and record that in team-log.jsonl.

## Channel selection criteria

Small, immediately usable info → **SendMessage**; work with an owner and a status → **TaskCreate / TaskUpdate**; large artifacts and phase handoff → **`_workspace/` files** (`phase{N}_{agent}_{content}.md`).

## depends_on is the core

Declare dependent tasks with `depends_on`; the **dependency graph determines the coordination structure** (linear = pipeline, fan shape = fan-out) — express it as the graph, not prose.

### Team size guide

Tasks → members → tasks per member: Small 5–10 → 2–3 → 3–5; Medium 10–20 → 3–5 → 4–6; Large 20+ → 5–7 → 4–5.

Supervisor pattern: 3–5 workers optimal. Hierarchical delegation **must not exceed 2 levels of depth** (latency grows exponentially). Generate-verify retry default is 2–3; at the limit, stop with a blocked verdict naming the evidence and the exact human decision needed — do not reopen an ordinary mid-work question (§13-0).

## The leader's (orchestrator's) role

The leader **does not fix code directly** — once it touches hands-on work, no one watches overall progress.

1. Compose the team → 2. Place the task queue → 3. Allow direct member-to-member communication; intervene only for idle notifications and errors → 4. Integrate → 5. Disband + session clean.

Error intervention: **if 2 or more members fail, do not continue with partial results — disband the team and report to the user** (agent-rules.md §5); a half-collapsed team's output only looks complete.

## Integration gate (owner: integrator)

Integration is **owned by the integrator agent**; the 5 gate principles (severity-first ordering / duplicate merging / excluding evidence-free suggestions / demotion·promotion rules / must-fix·should-fix·watch 3 sections) have a single source in `.agents/agents/integrator.md` §2. A leader integrating directly applies the same principles.

## Team-run learning notes (3+ phase team runs only)

In **team runs of 3+ phases**, the orchestrator maintains `_workspace/<task>/learnings.md` (English — §15): at each phase-integration point, append the environment/codebase learnings confirmed in that phase (build flags, reproduction traps, settled design decisions, blocked paths) and **include them in the CONTEXT of later phases' issuing prompts**, so a trap one member found reaches the next.

- **Boundary**: do not create it for small runs (1–2 phases, solo collection) — noise gets bypassed (root §4·§16). Learnings that outlive the session belong to auto-memory (§8) and work-tracker; `learnings.md` goes with `_workspace/`.

## The 3 execution-mode templates

### A. Agent team mode (default)

First choice for 2+ members: TeamCreate → create members (explicit role boundaries) → TaskCreate queue (with depends_on) → member-to-member SendMessage → integrate → disband.

### B. Subagent mode (alternative)

Use for **parallel collection** needing no team communication; the orchestrator only collects results. **Include the output path and the instruction to read the target project's AGENTS.md in the prompt body** (e.g., `_workspace/<task>/phase1_<name>_report.md`).

**Name the working location in the prompt whenever it is not the session cwd.** Subagents inherit only the parent's cwd (the harness root), while **subproject file-changing work lives in a worktree** (`branch-workflow`) and `project/<name>/` sits on an unrelated branch — an agent left to infer may write to the wrong branch, even main. Give the **absolute worktree path** and say its git commands run as `git -C <that path>` (committing stays with the orchestrator layer). Applies to every mutating dispatch, most to the 3+-file implementer path.

**A dispatch that will *read* a subproject checkout carries the fetch instruction in its own prompt** — `git -C project/<name> fetch origin`, then judge from `origin/main`. That checkout is nobody's per-task refresh target and the agent never loads `branch-workflow` or `wrapup`; read-only dispatches get no worktree, so the clause above does not cover them (changelog 2026-08-03). Default 1–3 agents; more requires disjoint partitions that one agent cannot cover within the work cap, recorded in the Phase 0 budget.

**7-element issuing-prompt skeleton**: **TASK** (what) / **OUTCOME** (completion criteria, expected artifacts) / **SKILLS** / **TOOLS** / **MUST DO** / **MUST NOT** (boundaries — §3 positive-form constraints first) / **CONTEXT** (output path, AGENTS.md to read, upstream artifacts, **the working location whenever it is not the session cwd**, **the fetch instruction whenever the agent will read a subproject checkout**). A checklist, not boilerplate — omit what does not apply (root §16); it reduces output-quality variance.

**Concurrent-issuing rule (violating it degenerates to serial)**: Agent calls with no mutual dependency **must all be issued in one response (same turn)**. `run_in_background: true` is the default for **every** dispatch, even a single agent whose result the next step needs: report what is running, end the turn, and resume from the completion notification (user decision 2026-07-24); reserve foreground for short lookups (≲1 min) whose result must be inlined in the same response. That pattern applies to **interactive sessions**; headless runs (`claude -p`) complete dependent dispatches synchronously. Sequence only when a previous agent's result is needed in the prompt — that is a pipeline, not mode B; declare it with depends_on.

**Parallel-write isolation (mode-agnostic)**: when issuing **2 or more concurrent** agents that modify files in the same repository (implementer, infra-specialist — and **any agent whose prompt assigns a mutate-run-revert step**, a reviewer proving a guard by mutation included: the assigned act decides, not the role's contract — unless the prompt confines the mutation to the agent-rules ⑨ scratch copy; `isolation: worktree` starts from HEAD and would miss an uncommitted diff under review), set `isolation: worktree` on each Agent call even when target files differ (the index, build artifacts, and formatters touch the same tree). If worktrees are unsupported, split file scopes or serialize with depends_on. Reads and sequential runs need no isolation.

### C. Hybrid mode (default form of a team verdict)

Mix modes per phase. **Mandatory convention: state the phase's execution mode at the top of each phase section** (e.g., `**Execution mode.** Agent team`), so handoff and verification scope stay traceable.

**Standard skeleton** — team-verdict work picks what it needs from the 5 phases but **keeps the order**; with implementation, the verification phase cannot be skipped:

| Phase | Pattern | Mode | Skip condition |
|---|---|---|---|
| ① Collection | Fan-out/fan-in | Subagents (explorer — troubleshooter for bugs/incidents) | If context is already sufficient |
| ② Design/consensus | Fan-out + debate | Agent team (architect-led, cross-verification needed) | If there are no design disputes |
| ③ Implementation | Pipeline / supervisor | Team or implementer solo (infra segment goes to infra-specialist) | If the work has no implementation |
| ④ Independent verification | Generate-verify | Subagent (reviewer — isolation is the independence) | **Cannot be skipped when implementation is included** |
| ⑤ Integration | Fan-in | 1 integrator | If there is only one artifact |

Each phase's pattern is **judged independently** by its problem shape (composition: "Composite patterns — hybrid composition rules" in `../../metaskill/references/patterns.md`); phase boundaries connect via `_workspace/` files.

## team-log.jsonl event contract (fixed schema)

Append team events to `_workspace/<task>/team-log.jsonl` **immediately as they occur** — batch-writing at shutdown loses the log of interrupted sessions.

- Format: one JSON line; required fields `ts` (ISO8601) and `event`; the rest are per-event details.
- `event` values (fixed): `team_create` / `task_dispatch` / `task_complete` / `task_failed` / `integration_complete` / `shutdown_request` / `team_delete`.

## Shutdown sequence (session clean — fixed order)

1. SendMessage `shutdown_request` to all members.
2. Confirm in-progress file writes have completed.
3. TeamDelete.
4. Record the `shutdown_request`·`team_delete` events in `_workspace/<task>/team-log.jsonl` (per the event contract above).
5. **If it was cross-project work, update the "연관 프로젝트" (related projects) column of the affected rows in REGISTRY.md** and leave one row in the change history (root AGENTS.md §1 — relations are filled only from observed work; this is the first evidence).

If TeamDelete fails, **do not hide it** — report the items needing manual cleanup (a swallowed zombie team contaminates the next detection).
