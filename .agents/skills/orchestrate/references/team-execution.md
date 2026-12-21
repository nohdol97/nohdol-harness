# Team and hybrid execution

Use the common dispatch rules and mode B in `execution.md` alongside this file.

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

## Team execution templates

### A. Agent team mode (default)

First choice for 2+ members: TeamCreate → create members (explicit role boundaries) → TaskCreate queue (with depends_on) → member-to-member SendMessage → integrate → disband.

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
