# Pi execution details (orchestrate 「Pi execution mapping」)

Read when dispatching from a Pi-native session (root AGENTS.md §11 Pi runtime exception active), whichever path (delegation tool or CLI process) is used; the command below applies when no delegation tool can load the shared role.

A separate Pi CLI process can supply the independent context: run from the harness root with `pi --mode json --no-session --append-system-prompt <dispatch-system-file> --model <tier-model> --thinking <effort> -- <task>`. Build that temporary system file from `.pi/APPEND_SYSTEM.md` followed by the shared role file: an explicit append flag replaces automatic append-file discovery in Pi 0.73.1, so passing the role alone loses the Pi identity. Check the installed `pi --help` for supported flags first; use the session effort for design/implement and lower only explore per §9. Use a structured process argument list for task text, not shell interpolation. Keep raw JSONL output in the task workspace and inspect the exit code and role report before marking completion. Use the process runner's wait/terminate controls; do not invent Claude/Codex tool names in Pi. These subprocesses are separate sessions, not a built-in agent registry.

# Model dispatch details (orchestrate 「Primary availability and mid-task fallback」)

Read when a dispatch is blocked by `tier-gate` or ends on a usage limit.

- The probe is a one-turn `claude -p` without settings, MCP or CLAUDE.md (about 2 s, 561 input tokens, cost 0 at the limit; ADR 070). Other probe outcomes (CLI missing, timeout, 404) decide nothing and pass.
- The Agent tool's `tool_input` carries only `description`, `prompt`, `subagent_type`, `model`, `run_in_background`; effort is selectable only where a path expresses it (Codex `spawn_agent` `reasoning_effort`).
- Cost measurements and what they do not show (a return is a small share of a subagent's output tokens; no quality measurement of a lowered grade exists): changelog 2026-08-03 rows and ADR 069·070.

# CLI execution mapping (orchestrate 「CLI execution mapping」)

Read when running under Codex.

| Team operation | Claude team surface | Codex collaboration surface |
|---|---|---|
| Start a member | Agent call with `team_name` | `spawn_agent` |
| Send information | `SendMessage` | `send_message`; use `followup_task` only to start another turn on an idle member |
| Read status / wait | Task list and team messages | `list_agents` / `wait_agent` |
| Stop a running member | shutdown message, then TeamDelete | `interrupt_agent`; Codex has no separate team-delete object |

Codex currently has no shared TaskCreate/TaskUpdate queue on this surface. Record each task's criterion IDs, one deliverable, `depends_on` edges, owner or execution mode, and expected verification evidence in `team-log.jsonl`; dispatch only when dependencies are complete, and keep the output file as the handoff. Codex members share the working tree and `spawn_agent` exposes no worktree-isolation parameter here, so concurrent writers must be serialized or placed in already-created separate worktrees. A spawned member already runs asynchronously; do not invent a `run_in_background` argument. These are execution mappings only; the role, evidence, and shutdown rules in the skill are unchanged.

Reuse the same reviewer for deltas. For a new Codex reviewer with self-contained inputs, prefer `fork_turns="none"` when supported to avoid copying unrelated parent history. Include applicable user constraints, role contract and harness paths, scope, criteria, diff, test evidence and output requirements in the existing dispatch. Preserve authorization boundaries and §9 model/effort. If required context cannot be conveyed safely or completely, retain full history where allowed. Never send private material outside its permitted scope.

# Review checkpoints (orchestrate 「Review checkpoints do not stop the chain」)

Read when a plan, epic, spec or handoff carries a stop-and-report or show-the-plan-first point.

Do the work the checkpoint asks: the stage report split into checked and not checked, or the plan with its sources. Post it to the epic as a progress comment headed `확인 지점(비동기)` that lists the provisional choice taken for each open decision, and tick the checkpoint item as reported. Write no dashboard pending record. Name every checkpoint the user has not yet reviewed in the completion report. A §13-0 ask condition or retained stop on the next step, or a user stop, halts only the dependent work. Origin: changelog 2026-12-05 (two chain sessions stopped for approval at checkpoints carried from a registration request into the spec, the issue body and each successor's `첫 행동`, though neither next step crossed a §13-0 boundary).
