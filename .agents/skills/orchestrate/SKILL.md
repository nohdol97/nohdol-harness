---
name: orchestrate
description: "Gate every implementation or multi-step request, then choose direct, one agent, generate-verify, or team execution. Use for implement/build/fix/refactor/debug, 구현·수정·작업, continuations, parallel and cross-project work. Not for review (team-review), docs (doc-writer), harness work (metaskill), or deploys (release). Re-run: orchestrate, team, parallel, implement, 오케스트레이션, 구현, 작업, 병렬."
---

# orchestrate — Agent Team Orchestration


**Runtime routing — root AGENTS.md §11 (ADR 053·062)**: every installation profile uses ordinary subagent dispatch and independent review; the **Pi runtime exception** adds only Pi-native runtime and checkout rules. Corporate root-edit and data-egress restrictions stay unchanged.

## Why this skill

Handling work that spans multiple projects and multiple perspectives in a single context explodes the context and drops verification. This skill decomposes work into a team, but **never defines the team permanently in files**. A team is a **session object** — created in memory at start and released at the end. Reason: team composition must change every time to fit the shape of the work, and a persisted team forces a structure that does not fit the next task.

This skill is not for team work only — it is **the gate for all implementation and multi-step requests** (ADR 010). Reason: the structure "only work that needs a team calls this skill" had no judging authority, so the bypass of handling complex work in a single context without judgment kept recurring. As a gate, every task passes the scale judgment — and if the verdict is "handle directly", the overhead is a single table read.

## Standard team roster (reuse first)

When composing a team, **reuse the standard agents in `.agents/agents/` first**. Defining members ad hoc every time makes each member's rules subtly different, making execution unpredictable.

| Agent | Tier | Role | Typical placement |
|---|---|---|---|
| explorer | explore | Collection, search, summarization (no source edits; Write only for `_workspace/` reports) | Upstream — parallel collection, fan-out |
| architect | design | Spec drafts, task decomposition (depends_on), interface design (no implementation) | Upstream — leads skeleton Phase ② |
| troubleshooter | design | Root-cause investigation — reproduce→hypothesize→verify→confirmed cause (no fixes) | Upstream — replaces explorer on bug/incident work |
| implementer | implement | Implements code, docs, config (holds Edit — implementation family) | Midstream — pipeline implementation, generator in generate-verify |
| infra-specialist | implement (design when placed in review mode — team-review infra specialization rule) | Writes k8s/AWS manifests and IaC, infra diagnosis and deploy planning (holds Edit; mutating commands require user confirmation) | Midstream — infra segment of cross-deploy pipelines |
| reviewer | design | Verification and verdicts (no fixes) | Downstream — verifier in generate-verify, independent verification |
| integrator | design | Fan-in, integration gate, final report | Farthest downstream — endpoint of all deliverables |

Only when a domain-specific member is needed (e.g., payments domain expert, DB migration expert), define one ad hoc per root AGENTS.md §10 (the 10 agent-definition rules), and if the same role repeats 3+ times, promote it to `.agents/agents/` via `metaskill` (evolution trigger — the same path by which the k8s expert was promoted to infra-specialist, ADR 011).

**Applying tiers is the orchestrator's job (declaration alone does not apply them)**: `tier` in frontmatter is a harness-only field the CLI does not interpret. When creating team members (Agent calls), **explicitly set the `model` parameter per the root AGENTS.md §9 table** — the design tier gets the current CLI's highest-performing model; implement and explore get the standard model. Without it, members inherit the session model as-is and the tier policy (especially "verification uses top performance, no lightweight models") is silently ignored.

**The gate now enforces the obligation above for Claude dispatches** (ADR 069, replacing ADR 040's omission pass). `tier-gate` (`.agents/hooks/tier-gate.py`) reads REGISTRY.md's 「등급 모델」 section — this site's model per tier, first value primary and later values fallbacks — and blocks an `Agent`/`Task` dispatch of a tier-declaring role whose `model` is omitted or differs from that tier's primary; the block message names the value to set, so there is nothing to choose. Use a fallback only when the primary is unavailable (usage limit, dispatch failure) and put `[fallback-ok]` in the prompt — measured 2026-12-01..05: 36 of 68 roster dispatches omitted `model` and 18 of 39 design dispatches ran below the top model (12 by an explicit `opus`), though nearly every one of those sessions had loaded this skill. The lightweight ban stays as before, including no `[light-ok]` on a `design` dispatch. Codex `spawn_agent` dispatches get only the lightweight ban, so there the table is still applied by reading §9. The effort column has **no dispatch parameter on this path**: measured 2026-08-03, the Agent tool's `tool_input` carries only `description`, `prompt`, `subagent_type`, `model`, `run_in_background`, and a subagent inherits the parent session's grade. Effort is selectable only where a path expresses it (Codex's `spawn_agent` `reasoning_effort`), so on Agent dispatches the effort column describes what the session's own grade should be, not a parameter to pass. Why the model parameter matters: measured 2026-08-03, 25 of 37 explorer subagent sessions in this installation ran on a top-capability model that §9 never assigns to explore, and 33 of 37 ran at `high` effort, so an explore dispatch that omits both parameters inherits the maximum of both axes. What the cost measurements do and do not show: a daily-review explore run spent 29,454 output tokens with only 2,520 (8.6%) in its final return, reproduced at 8.3% the next day (2026-07-31 `agent-af1c60f6bea1d2701`, 2026-08-03 run) — that bounds how little **return compression** can save and locates the spend in intermediate steps, but it does not by itself measure how much of that is reasoning, nor that a lowered grade preserves collection quality. No such quality measurement exists yet.

## Phase 0 — Gate (always first)

### 0-1. Team necessity judgment (first decision for every request)

| Verdict | Signals | Execution |
|---|---|---|
| **Handle directly** | Questions/lookups/explanations; trivial edits of ≤2 files (behavior-preserving — **infrastructure manifests excluded**; infra-specialist routing per root §7 item 5 takes precedence); interactive iterative work | Report the verdict in one line and exit the skill (after the 0-2 item 7 in-flight survey when the work writes) — the session does the work itself (team overhead > value) |
| **Single subagent** | Single project, single perspective, but context isolation pays off (bulk file exploration, collection, summarization) | 1 member from the standard roster (mode B) |
| **Generate-verify pair (minimum implementation unit)** | Feature addition/behavior change (§13 scope) but a multi-perspective team is unnecessary — **if risk is high (§3 — infra/security), it is a team verdict regardless of file count (row below), not a pair** | **3+ files: 1 implementer + 1 reviewer — the main loop does not implement directly.** ≤2 files: direct implementation by the orchestrator is allowed + independent reviewer mandatory (lightweight review protocol — the ban on self-verification is invariant). Risk has only 2 levels (low/high), so the boundary inside the pair is file count. See "Verification-mandatory rule" and "Implementation-owner rule" below |
| **Team** | Multiple projects / multiple perspectives (3+) / 6+ changed files / §3 guardrail risk (infra/security) | Pattern selection (`../metaskill/references/patterns.md`) → team composition |

- **Every installation profile uses this table** (root §11, ADR 062) — the profile is not a verdict input.
- **When in doubt, start on the lighter side** and promote when the transition-signal table in patterns.md points to it (same philosophy as team-review Phase 0 — start solo on a fuzzy boundary, promote when scope-exceeded is reported). Reason: over-judging slows every task down and causes the gate itself to be bypassed.
- **This table is the single source for the scale threshold (6+ changed files)** — team-promotion thresholds in other skills (team-review etc.) reference this value (if they diverge, the same work gets different scale verdicts depending on the skill).
- **Report the verdict and its rationale to the user in one line** and proceed. A silent verdict is indistinguishable from a harness bypass.
- **Agent-call budget (record at Phase 0)**: state the expected number and roles of Agent calls before dispatch. Defaults on every profile (ADR 062) are answer/lookup=0, isolated collection=1, ≤2-file low-risk direct implementation=1 reviewer, 3+-file generate-verify=1 implementer + 1 reviewer, and a team phase=only the applicable workers (plus integrator when fan-in is real). Allocate **mandatory verification first**, then add agents only for independent work whose context isolation or parallelism pays for another model/tool run. Reuse the existing agent thread for the same role and perspective; send only the changed diff, tests, and decisions for rework or re-verification. Spawn another agent only when a **new independent risk axis** appears, the prior thread is unavailable, or independence from the author requires a different owner. This is an expected budget, not a hard cap: safety, security, infra, and spec verification remain mandatory. Reason: each extra agent performs a complete model/tool run, while a delta follow-up preserves the prior criteria without rebuilding its context.
- **Continuations also re-take the gate**: even for continuation requests like "진행해줘" / "계속" (continuing an in-progress implementation or infra step — resuming a registered cross-session task via "이어서" belongs to work-tracker), if the target work involves new implementation, behavior change, or infra manifest change, do not skip the 0-1 judgment — fast-tracking a continuation on the grounds that "a judgment already happened" neutralizes the gate. In particular, k8s/infra manifest changes are judged with infra-specialist placement even on continuation (real case: an infra-change continuation skipped the judgment and failed on unchecked admission constraints; root AGENTS.md §7 items 3·5). **Implementations handed over via work-tracker "이어서" or carryover resume are treated the same** — the resume skill only hands over the re-entry point; the implementation itself is re-judged by this gate. **The transition point where a flow that started as read-only diagnosis (log checks, kubectl, cause investigation) naturally slides into code modification is also subject to re-judgment — even without an explicit "구현해줘" from the user, the moment the first Edit/Write touches product code is the trigger** (real cases 2026-07-21/22: the diagnose→fix transition bypass happened twice in one session and recurred even after user callout and self-correction — wording alone could not catch it, so the gate-reminder hook mechanically reminds once per session, ADR 028).
- **Implementation-owner rule (sub-project product code)**: in the pair verdict above, do not substitute issuing an implementer with "context handoff is expensive, so doing it myself is cheaper" — that justification is itself a bypass signal (measured 2026-07-21: repeated main-loop direct-implementation pattern in sub-project and resumed sessions). **Only ≤2 files (and low risk — it is a pair verdict, and high risk is a team verdict from the start) makes direct implementation the official path**, and even then independent reviewer verification cannot be skipped (the ban on self-verification is the essence of the §13 guarantee). If directly-implemented work grows to 3+ files, hand it to implementer at that point (transition signal). Risk grades are 2 levels only (low/high) — the single source is this table's team row and team-review Phase 0 ("§3 guardrail applicability, infra/security"); do not invent intermediate grades like "medium risk". Reason: main-loop direct implementation bloats the context with implementation detail and removes the entity watching overall progress (in accord with the Leader-role section).
- **Product-code design aids (reference, read on demand — not a verdict input)**: once the verdict is a pair or a team over **sub-project product code**, `references/product-design.md` carries ① the deep-module vocabulary (interface, seam, depth, the deletion test) for the shape root §16 leaves unspecified and ② the conditions under which a **throwaway prototype** may answer a design question that reasoning on paper is not settling. Neither is a required step and neither changes the verdict — read it when the work is interface design or an unresolved design question, and pass the pointer to the implementer or architect that will need it.

### 0-2. Preconditions

1. **Input check**: an **empty** instruction stops here — report why. For a thin or ambiguous instruction, investigate available context and apply item 5. Ask only if root §13-0 requires an answer; otherwise make reversible in-scope choices and proceed.
2. **`_workspace/` detection**: if `_workspace/<task>/` already exists, check whether it is residue from a previous session — decide whether to resume or start fresh, and if starting fresh, change the task name so existing artifacts are not overwritten.
3. **Scope judgment**: if the scope is large (e.g., over 40 files), split it and handle only the high-risk batch in this run. Reason: trying to do everything at once wrecks quality and traceability simultaneously.
4. **Registry routing**: identify the relevant projects from the project registry in root REGISTRY.md and load each harness. If REGISTRY.md is missing, installation is incomplete — stop and point to harness-install.
5. **Autonomous execution (root AGENTS.md §13-0)**: the orchestrator owns the question boundary in every execution mode. Investigate gaps, adopt reasonable reversible in-scope provisional choices, finalize the spec, and proceed through implementation, tests, and review. A preference the user could decide is not by itself a reason to ask. Isolate unknown external facts where useful work can continue; do not invent them or claim unverified integration. Keep consequential decisions in the task report/spec as work proceeds, then report choice, rationale, affected behavior, and how to change it at completion. In team mode the architect returns provisional recommendations; escalate only questions meeting §13-0, identifying dependent tasks. Preserve safety/permission gates and required verification, pause only dependent work, and continue independent authorized work. A Paseo main thread stopping to ask the user follows §Dashboard pending records first.
6. **Requirement-to-task map (nontrivial implementation)**: after the spec is final and before implementation starts, map every numbered completion criterion to concrete executable tasks. Each task records its criterion IDs, one deliverable, `depends_on` task IDs, owner or execution mode, and expected verification evidence. Direct and pair verdicts keep the map in the user-visible plan. In team mode the architect drafts a **provisional** graph alongside the spec draft; after the orchestrator finalizes the spec within the authorized goal and scope, the orchestrator reconciles criterion IDs and scope against that final text, publishes the same fields into the task queue, and only then dispatches implementation. Dispatch only tasks whose dependencies are complete, and update the map when a criterion splits or evidence disproves completion. Do not create a separate artifact for a trivial ≤2-file behavior-preserving edit; the map exists to make missing work and false completion visible, not to manufacture paperwork. Reason: completion criteria say what must be true, while a task graph says what can run now and what evidence closes it; leaving the conversion implicit made direct and unattended paths choose work ad hoc even though team mode already required `depends_on`.
7. **In-flight work survey (every project, root harness included; runs after items 1 and 4 and before items 5–6 when work will write)**: before the first write under **every** 0-1 verdict, "handle directly" included (that verdict exits the skill only after this survey) — before item 5 writes the spec, before `branch-workflow` creates a worktree, and before item 6's tasks are dispatched — survey what else is already working on the same repository: other live sessions, worktrees with uncommitted edits or unpushed commits, open PRs and unmerged branches, recent `_workspace/*/team-log.jsonl`. **This fires on continuations and resumes too** ("진행해줘", "계속", "이어서", work-tracker or carryover re-entry) — every time, because another session may have started since the last survey. Exclude this session's own and properly handed-over work first (reference §Separate your own work). Classify each overlap (same task/worktree, overlapping files, shared documents, semantic dependency) and fold the resulting order or task choice into the plan before writing. **Never take over a task another session holds or has declared** — a resume ("이어서", "진행해줘") continues only this session's own work, a handoff or progress log whose author has stopped, or the task the user named in this message, never "the next task" read out of a still-live peer's state. *Held* = in-flight evidence on it, or a declaration of it by an author not shown to have stopped (handoff note, plan/spec, team-log task list, issue "in progress"/"next", branch or worktree name); a live peer naming the same spec/epic whose scope cannot be read holds that spec's unstarted tasks. A user-named task that a live peer holds is skipped and reported like any other held task. When the requested task is held, do not ask: take the ready tasks (dependencies done) that no peer holds or has declared — in parallel where they do not overlap each other — and report which task was skipped and who holds it (root §13-0). **When no such task exists — at the start, or once the parallel work taken is finished — start nothing new, tell the user in one line that no further parallel work is possible** (each held task, its holder, what it waits on), **then watch the holders and take the task when it is released** (reference §Wait and watch: background watcher keyed to release signals, full re-survey on each wake; the requested task merged by its holder is done, not free; stop and kill the watcher on a user message, stale-unknown leftovers, or ~4 h); do not substitute a held task, a guessed one, or a taken-over peer plan. Commands and the overlap→plan table: `references/inflight-survey.md`. Read-only: never edit, stash, reset, or remove another session's tree (root §3). Reason: worktree isolation separates working trees, not tasks or files, and the user's belief about what a peer session does is not evidence — measured 2026-11-21, a peer session believed to run PKI Phase 0 was implementing three V01 tasks with edits from the last minute.

## Dashboard pending records (Paseo main thread only)

When a Paseo agent's main thread stops for a user confirmation or question (a §13-0 or §3 ask), write the record before asking: `python3 .agents/hooks/relay-pending.py add` with the record JSON (schema: spec 2026-11-29-relay-dashboard 「대기 기록 스키마 (v1)」; exit codes: the helper's docstring); it prints the record id and fingerprint. Subagents and child processes never write records — they inherit `PASEO_AGENT_ID`, so the helper cannot tell them apart; outside Paseo `add` exits 69. If `add` fails, ask in chat anyway — the dashboard just will not show it. When a dashboard message names a record, keep the order `check` → `resolve` → act (`check <id> <fingerprint>`, then `resolve <id>`); a non-zero `check` is not approval — ask again in chat, without acting. A dashboard re-check request means re-measuring the impact and running `update <id>`. When the user answered in chat, `resolve` too. Reason: the record is how the dashboard's approval inbox sees the wait, and the fingerprint ties an approval to the exact content the user read (spec 2026-11-29-relay-dashboard R11).

## Primitives

| Primitive | Role |
|---|---|
| **TeamCreate** | Creates team metadata. Each member is created individually by calling the Agent tool with team_name. Make member boundaries (role scope) explicit. |
| **TaskCreate** | Shared task queue. Manages `depends_on`, owner, and status as the single source. |
| **SendMessage** | P2P without going through the leader. Fields: `to`, `summary`, `message`. |

> **Environment fallback**: if TeamCreate/TeamDelete are unavailable in the current environment, substitute mode B (subagent mode) and record that fact in team-log.jsonl.

### Pi execution mapping

Prefer an installed Pi delegation tool when it can load the shared role and preserve its tool/scope limits. Otherwise a separate Pi CLI process can supply the independent context: run from the harness root with `pi --mode json --no-session --append-system-prompt <dispatch-system-file> --model <tier-model> --thinking <effort> -- <task>`. Build that temporary system file from `.pi/APPEND_SYSTEM.md` followed by the shared role file: an explicit append flag replaces automatic append-file discovery in Pi 0.73.1, so passing the role alone loses the Pi identity. Preserve the Pi identity the same way when an installed delegation tool constructs child system prompts. Check the installed `pi --help` for supported flags first; use the session effort for design/implement and lower only explore per §9. Pass absolute target paths and the seven dispatch elements below. Use a structured process argument list for task text, not shell interpolation. Keep raw JSONL output in the task workspace and inspect the exit code and role report before marking completion. Use the process runner's wait/terminate controls and the same team-log events; do not invent Claude/Codex tool names in Pi. These subprocesses are separate sessions, not a built-in agent registry. If neither tool nor CLI is available, report the missing independent execution capability as unverified review. Feature worktree selection follows `branch-workflow`'s Pi option; simultaneous writers still require isolated paths or serialization.

### CLI execution mapping

| Team operation | Claude team surface | Codex collaboration surface |
|---|---|---|
| Start a member | Agent call with `team_name` | `spawn_agent` |
| Send information | `SendMessage` | `send_message`; use `followup_task` only to start another turn on an idle member |
| Read status / wait | Task list and team messages | `list_agents` / `wait_agent` |
| Stop a running member | shutdown message, then TeamDelete | `interrupt_agent`; Codex has no separate team-delete object |

Codex currently has no shared TaskCreate/TaskUpdate queue on this surface. Record each task's criterion IDs, one deliverable, `depends_on` edges, owner or execution mode, and expected verification evidence in `team-log.jsonl`; dispatch only when dependencies are complete, and keep the output file as the handoff. Codex members share the working tree and `spawn_agent` exposes no worktree-isolation parameter here, so concurrent writers must be serialized or placed in already-created separate worktrees. A spawned member already runs asynchronously; do not invent a `run_in_background` argument. These are execution mappings only; the role, evidence, and shutdown rules below are unchanged.

## Channel selection criteria

- Small, immediately usable info → **SendMessage**
- Work with an owner and a status → **TaskCreate / TaskUpdate**
- Large artifacts, phase-to-phase handoff → **`_workspace/` files** (`phase{N}_{agent}_{content}.md`)

## depends_on is the core

Dependent tasks must be declared with `depends_on`. The resulting **dependency graph determines the team's coordination structure** — a linear graph is a pipeline, a fan shape is fan-out. Express the coordination structure as the graph, not in prose.

### Team size guide

| Size | Tasks | Members | Tasks per member |
|---|---|---|---|
| Small | 5–10 | 2–3 | 3–5 |
| Medium | 10–20 | 3–5 | 4–6 |
| Large | 20+ | 5–7 | 4–5 |

For the supervisor pattern, 3–5 workers is optimal. Hierarchical delegation **must not exceed 2 levels of depth** — latency grows exponentially. The generate-verify retry default is 2–3. At the limit, stop with a blocked verdict that names the evidence and the exact human decision needed; do not reopen an ordinary mid-work question (§13-0).

## The leader's (orchestrator's) role

The leader **does not fix code directly.** Reason: the moment the leader touches hands-on work, no one is left watching overall progress.

1. Compose the team → 2. Place the task queue → 3. During execution, allow direct member-to-member communication and intervene only for idle notifications and errors → 4. Integrate results → 5. Disband the team + session clean.

Error-intervention criterion: **if 2 or more members fail, do not continue with partial results — disband the team and report to the user** (the shared default of agent error handling — in accord with agent-rules.md §5). Reason: the integrated output of a half-collapsed team looks complete but is not.

## Common member rules (inserted into every member prompt in agent-team mode)

> In mode B (subagent mode), apply ①·③·⑤–⑩ (for ⑥, exclude only the SendMessage part — it still applies to issuing prompts, reports, and return text; ⑨·⑩ bind every agent return, not only team members — token-efficiency spec R3/R5), and report Critical findings to the orchestrator in the final response. ② and ④ are the team-only SendMessage rules.

1. **Read the target project's harness before working** — `.agents/projects/<name>/AGENTS.md`. Team members and subagents do not inherit the sub-project's hooks/settings, so reading the document is the only path to receive that project's rules (root AGENTS.md §12).
2. On any finding, notify the relevant members immediately via SendMessage.
3. Save final judgments to files.
4. **On a Critical finding**, report to the orchestrator and the relevant members simultaneously. Continue the remaining work, but keep the final verdict in a blocking state (must-fix included).
5. Do not modify outside your role scope (e.g., reviewers must not modify code).
6. **Internal communication is in English** (root AGENTS.md §15) — issuing prompts, `_workspace/` interim reports, SendMessage claim/request bodies, and **the final text returned to the orchestrator** (§15's 4th channel). Exceptions: the integrator's final report and deploy runbooks are in Korean (documents the user reads directly — when file = return value, the return is Korean too); code/log quotes stay in the original language. Reason: Korean costs ~1.5–2x tokens for the same content, and interim reports are re-read many times.
7. **Do not use git commands that mutate repository state (working tree, index, HEAD) for inspection or comparison purposes** — `git stash`, `checkout/restore`, `reset`, `clean` are forbidden; compare with `git diff <ref>..<ref>` and `git show <commit>:<path>`; diagnostics needing HEAD movement (bisect) run in an isolated `git worktree add` copy (single source: agent-rules ⑨ supplementary rule — parallel uncommitted changes can coexist in the shared tree).
8. **Read narrowly**: narrow candidates with Grep/Glob, then Read only the needed line ranges — whole-file Reads only when whole-file understanding is the goal. Reason: whole-file loading is the largest consumer of member context input tokens (input-reduction review 2026-07-22 — an ingestion axis separate from the artifact layer §15/§4).
9. **Read once, then pass a Delta packet**: the already injected root `AGENTS.md` is context, so do not read it wholesale again. Read the selected skill, project harness, spec, and diff once; reread only when content changed, compaction may have removed it, or evidence conflicts. A phase handoff contains only goal, decisions, changed files, diff text/path, latest test output, and unverified scope. Keep raw logs in `_workspace/`; return the conclusion, finding index, evidence pointers, and unverified scope.
10. **Bound tool and visible output**: for exploratory reads and diffs, prefer installed `rtk` or targeted ranges/filters; completion evidence uses raw or tee-preserved output. User progress updates default to 1–2 sentences. The completion response defaults to result, key evidence, and unverified scope; safety decisions and failure analysis may expand.

Fixed message format (JSON): `{type, severity, file, line, claim, request}` — carries both the finding and the action the recipient must take.

## Integration gate (owner: integrator)

Result integration is **owned by the integrator agent**; the single source of the 5 gate principles (severity-first ordering / duplicate merging / excluding evidence-free suggestions / demotion·promotion rules / must-fix·should-fix·watch 3 sections) is `.agents/agents/integrator.md` §2. Even when a leader integrates directly on a small team, the same principles apply.

## Verification-mandatory rule (generate-verify built in — under any verdict or pattern)

**Work that includes feature addition or behavior change includes a final independent reviewer verification phase regardless of the verdict grade** — under a generate-verify pair verdict, the pair's reviewer does it; under a team verdict, the verification phase does (spec-based review per §13 item 3 — the spec's completion criteria are the verdict criteria). Reason: an implementer's self-assessment passes its own bias — if verification is optional, it gets skipped first precisely on busy work. If the scale is large (same as the team threshold in the 0-1 verdict table — 6+ changed files) or the risk is high, promote the verification phase to team-review team mode (perspective fan-out).

**No install-site exemption (ADR 062; root §11)**: this rule binds `사내` Claude/Codex hosts exactly as it binds personal ones. If independent review could not run in a given session, record that fact and the substitute evidence in the PR verification line, harness history or completion report; the missing round stays owed, not exempted.

**Pair-verification issuing follows the lightweight review protocol** (single source: the team-review "Solo mode" section — measured 2026-07-21: even at small scale a review takes minutes). It splits into two layers: ① **inline input (include the full diff, a spec completion-criteria excerpt, and the latest test output in the issuing prompt) and `run_in_background` issuing are the default for all pair verification** (removing re-collection round-trips pays at any scale; the reviewer keeps re-running relevant tests. **For diffs over 10KB, pass the file path instead of the full text** — single source: team-review Solo mode item 1). ② **Report-file omission (verdict via return text) applies only to ≤2 files** (file it when a must-fix is found). This rule trims fixed overhead, not verification — the verification mandate of this section itself is invariant.
## Team-run learning notes (3+ phase team runs only — oh-my-openagent adoption, proposal: 2026-07-19)

In **team runs of 3+ phases**, the orchestrator maintains `_workspace/<task>/learnings.md` (English — §15, read only by models): at each phase-integration point, append the **environment/codebase learnings** confirmed in that phase (build flags, reproduction traps, settled design decisions, blocked paths), and **include that content in the CONTEXT of later phases' issuing prompts**. Reason: today there is no path for a trap discovered by member A to reach member B's prompt, so the same rediscovery can repeat — this note is the learning feedback loop within a single team run.

- **Boundary**: do not create it for small runs (1–2 phases, solo collection) — discipline that becomes noise gets bypassed (root §4·§16). Learnings that outlive the session belong to auto-memory (record mistakes immediately, §8) and work-tracker, not this note — `learnings.md` is unpersisted along with `_workspace/`.

## The 3 execution-mode templates

### A. Agent team mode (default)

First choice for collaboration of 2+ members. TeamCreate → create members (explicit role boundaries for each) → queue via TaskCreate (with depends_on) → allow member-to-member SendMessage → integrate → disband.

### B. Subagent mode (alternative)

Use for **parallel collection** that needs no team communication. The orchestrator acts only as a result collector. **Include the output path and the instruction to read the target project's AGENTS.md in the prompt body** (e.g., "Before working, read `.agents/projects/<name>/AGENTS.md`, and save the result to `_workspace/<task>/phase1_<name>_report.md`").

**Name the working location in the prompt whenever it is not the session cwd.** Subagents inherit the parent's cwd — the harness root — and nothing else tells them where the work lives. **Subproject file-changing work now lives in a worktree** (`branch-workflow` start procedure), and its checkout at `project/<name>/` sits on an unrelated branch, so an agent left to infer the location writes to the wrong branch, possibly main. Give the **absolute worktree path** and state that its git commands run as `git -C <that path>` (committing stays with the orchestrator layer — the implementer and infra-specialist definitions do not commit). This applies to every mutating dispatch, and most sharply to the implementation-owner rule's 3+-file path, where handing off to implementer is the official route rather than the exception.

**A dispatch that will *read* a subproject checkout carries the fetch instruction in its own prompt** — `git -C project/<name> fetch origin`, then judge from `origin/main`. That checkout is nobody's per-task refresh target: `branch-workflow` stopped pulling it when work moved into worktrees, and `wrapup`'s catch-up step is slash-invoked, wrap-up-only, merged-only, and touched-projects-only. The rule lives here because the agent cannot fix this for itself — it never loads `branch-workflow` or `wrapup`, so an instruction placed in either reaches the orchestrator only by luck. **Read-only dispatches are exactly the ones routed to that checkout** (no worktree is created for them), so the mutating-dispatch clause above does not cover this. Measured 2026-08-03: an explorer surveying `agent-eval-onboarding` read a tree 14 commits behind and reported an already-merged skill as unimplemented. Default 1–3 agents; exceeding 3 requires disjoint partitions that cannot be covered by one agent within the work cap, and the Phase 0 budget records that reason.

**7-element issuing-prompt skeleton (format — oh-my-openagent adoption, proposal: 2026-07-19)**: write issuing prompts with the 7-element skeleton **TASK** (what) / **OUTCOME** (completion criteria, expected artifacts) / **SKILLS** (skills to use) / **TOOLS** (tools to use) / **MUST DO** (required) / **MUST NOT** (boundaries — §3 positive-form constraints first) / **CONTEXT** (output path, AGENTS.md to read, upstream artifacts, **the working location whenever it is not the session cwd**, and **the fetch instruction whenever the agent will read a subproject checkout**). This is a **checklist, not fixed boilerplate** — omit elements that do not apply (no forcing 7 elements onto small issuings — root §16 minimalism). Reason: when what/why/boundaries vary from issuing to issuing, subagent output quality and rework rates wobble — the skeleton reduces that variance.

**Concurrent-issuing rule (the actual implementation of parallelism — violating it degenerates to serial)**: Agent calls for subagents with no mutual dependency **must all be issued in one response (same turn)**. Calling one, waiting for its result, then calling the next is serial, not parallel — for independent work it is pure wasted time. `run_in_background: true` is the default for **every** dispatch — even a single agent whose result the next step depends on: report what is running, end the turn, and resume the dependent step from the completion notification, so the session stays conversable for the user (user decision 2026-07-24); reserve foreground for short lookups (≲1 min) whose result must be inlined in the same response. The notification-resume pattern applies to **interactive sessions**; headless runs with no next turn (`claude -p`) complete dependent dispatches synchronously instead of ending the turn. Even without background support, same-turn concurrent issuing alone runs them in parallel. Sequencing is justified only when a previous agent's result is needed in the prompt — that case is a pipeline, not mode B, so declare it with depends_on.

**Parallel-write isolation (mode-agnostic — team and subagent alike)**: when issuing **2 or more concurrent** agents that modify files in the same repository (implementer, infra-specialist — and **any agent whose prompt assigns a mutate-run-revert step**, a reviewer proving a guard by mutation included: the act the prompt assigns decides this, not the role's usual read-only contract — unless the prompt confines the mutation to the agent-rules ⑨ scratch copy, which never touches the shared tree; `isolation: worktree` starts from HEAD, so it would not see an uncommitted diff under review), set `isolation: worktree` on each Agent call — isolate even when the target files differ, as long as it is the same repository (the index, build artifacts, and formatters touch the same tree). If worktrees are unsupported, split the work so file scopes do not overlap; if they overlap, serialize with depends_on. Reason: parallel collection (reads) has no conflicts, but parallel writes create merge conflicts and state contamination — sequential runs need no isolation (it would only cost). (loop-engineering 'Parallel Collision' failure-mode adoption, 2026-07-18)

### C. Hybrid mode (default form of a team verdict)

Mix modes and patterns per phase. **Mandatory convention: state the phase's execution mode at the top of each phase section** (e.g., `**Execution mode.** Agent team`). Without this declaration things tangle beyond debuggability — the phase boundary must state "here the team disbands and subagents start running" so data handoff and verification scope can be traced.

**Standard skeleton** — team-verdict work picks only what it needs from the 5 phases below but **keeps the order**, and if implementation is included the verification phase cannot be skipped (verification-mandatory rule above):

| Phase | Pattern | Mode | Skip condition |
|---|---|---|---|
| ① Collection | Fan-out/fan-in | Subagents (explorer — troubleshooter for bugs/incidents) | If context is already sufficient |
| ② Design/consensus | Fan-out + debate | Agent team (architect-led, cross-verification needed) | If there are no design disputes |
| ③ Implementation | Pipeline / supervisor | Team or implementer solo (infra segment goes to infra-specialist) | If the work has no implementation |
| ④ Independent verification | Generate-verify | Subagent (reviewer — isolation is the independence) | **Cannot be skipped when implementation is included** |
| ⑤ Integration | Fan-in | 1 integrator | If there is only one artifact |

Each phase's pattern is **judged independently** by that phase's problem shape — do not force one pattern on the whole work. For composition details follow "Composite patterns — hybrid composition rules" in `../metaskill/references/patterns.md`. Phase boundaries are connected via `_workspace/` files.

## team-log.jsonl event contract (fixed schema)

Append team events to `_workspace/<task>/team-log.jsonl` **immediately as they occur** — batch-writing at shutdown loses the log of interrupted sessions.

- Format: one JSON line; required fields `ts` (ISO8601) and `event`; the rest are per-event details.
- `event` values (fixed): `team_create` / `task_dispatch` / `task_complete` / `task_failed` / `integration_complete` / `shutdown_request` / `team_delete`.

## Shutdown sequence (session clean — fixed order)

1. SendMessage `shutdown_request` to all members.
2. Confirm in-progress file writes have completed.
3. TeamDelete.
4. Record the `shutdown_request`·`team_delete` events in `_workspace/<task>/team-log.jsonl` (per the event contract above).
5. **If it was cross-project work, update the "연관 프로젝트" (related projects) column of the affected rows in REGISTRY.md** and leave one row in the change history (root AGENTS.md §1 — relations are filled only from observed real work). This work is the first observed evidence that the two projects were linked.

If TeamDelete fails, **do not hide it** — report the items needing manual cleanup. Reason: a silently swallowed zombie team contaminates the next session's `_workspace/` detection.

## Completed-task context rotation

After a **completed task boundary**, measure the context with `python3 .agents/hooks/session-handoff.py context` (Claude transcript, or Pi's `PI_SESSION_FILE`; tokens of the latest request — the peak unless the context was compacted; on `unknown` use your own estimate). At about **100k tokens or higher**, rotate: persist evidence, decisions, next step, and unverified scope through `carryover` for a same-machine handoff or `work-tracker` for cross-session tracked work, then recommend a fresh session — or open it yourself under the conditions below. **Never rotate mid-task** merely because the threshold was crossed; an incomplete handoff costs more than the context it saves. The threshold is an operating signal, not a CLI limit.

**Continuous run (every project, every installation profile)**: after a task completes — its PR merged per `branch-workflow` 「Session merge」 or left open with the reason — do not end while the user's standing instruction still has ready work no peer holds. Below the threshold, re-run the in-flight survey and take the next ready task in this same session; at or above it, rotate as above. A standing instruction is a resume or run-to-the-end request over a project, epic, or roadmap ("이어서 진행해", "끝까지"); an issue named as the starting point of a resume ("이어서 하자 — #N") covers that epic's remaining tasks. A request that names one task ends when that task does; a request only to register a code epic is one task that ends at T0's merge (`work-tracker` Flow 1). Pick unfinished work from a progress log first, then the first open task in roadmap or epic order whose dependencies are met. A blocked item — open PR, unanswered question, §3 confirmation — stops only what depends on it, and a task found merged by its holder is done: move to the next. A user stop ("그만", "멈춰", "여기까지") ends the run at once. With nothing ready, follow the survey's Wait and watch below the threshold, and report and end above it. Dispatch follows the 0-1 verdict and §13-0 as usual, so the user need not restate merge, subagent, or provisional-decision instructions. Reason: resumes ended after one unit and the user re-typed the same suffix each time.

**Continuation at session end (any context size)**: when the session is about to end while the user's standing instruction — an epic/roadmap resume ("이어서 진행해") or the requested scope — still has ready work, do not just stop: persist the handoff and open the successor under the same four conditions, whether or not the threshold was reached. The chain runs until the user stops it or no ready work remains. **A stop from the user ends it**: a stop instruction in this session ("그만", "멈춰", "여기까지", stop) means no successor, and a successor prompt never re-grants work the user stopped; closing or archiving the agent ends the chain outright. Reason: slice-per-session chains ended after one slice even with an open epic, and the user wants the chain to continue until they end it.

**Dashboard pause signal**: At every completed task boundary, run `python3 .agents/hooks/session-handoff.py paused` — before the measurement above and before taking the next task under Continuous run. Only exit 0 with `none`, or exit 69, continues (69: not a Paseo session, which the dashboard cannot pause). Every other result — a `pause …` line, any other exit code, output you cannot parse, or the command failing to run — ends the chain exactly like a user stop: take no next task and open no successor. To end, write the progress log first, then run `session-handoff.py paused --honor` — the log is the `work-tracker` progress log, or the handoff note for untracked work; `--honor` records `honoredAt` in the marker when one exists, telling the dashboard the baton was handed over. Follow the same order when you receive the dashboard's immediate-stop phrase (`[관제 대시보드] 그만. …`): stop the work in progress, write the progress log, run `paused --honor`, and end without a successor. Reason: the dashboard pauses a chain only by writing that marker, so a check that failed toward continuing would let a paused chain keep going.

**Open the successor yourself when all four hold** — at the threshold or at session end with work remaining; otherwise only recommend one. Reason: the user was re-typing the same resume prompt into a new session each time one filled up or ended.

1. This session is itself a Paseo agent's main thread: `PASEO_CLI` is set **and** you are not a subagent or a child session launched by another process (`claude -p`, `codex exec`). Those inherit the same variables, so the variables alone prove nothing — a dispatched worker returns to its caller and never opens a successor.
2. The user's instruction still has work left that a fresh session can pick up from persisted state alone — a standing resume ("이어서 진행해" over a roadmap) or unfinished tasks of the requested scope — and the in-flight survey shows at least one of them ready and not held by a peer.
3. This session completed at least one task. A session that finished nothing hands over nothing; this is what keeps a failing chain from re-opening itself.
4. The session is not ending on something the user must answer or see first: a pending §3 or data-loss confirmation, a stop-and-report condition, a failed gate, an open question, or a user stop of the chain. Except for a user stop, this blocks only when it covers all remaining ready work; otherwise hand over with the blocked item listed for the successor to leave alone.

Write the successor prompt to a file under `_workspace/` — the user's standing instruction **verbatim**, plus the handoff note's path when one was written; a §3 or data-loss confirmation the user gave this session is not part of it and does not carry over — and run `python3 .agents/hooks/session-handoff.py spawn --prompt-file <file>` as the **last action** of the session. When the chain's standing instruction points at an epic, pass `--epic [<host>/]<owner>/<repo>#<n>` (e.g. `--epic nohdol97/nohdol-harness#43`; a GitHub Enterprise repository keeps its host, as REGISTRY.md spells it) so the dashboard files the chain under it; without the flag the successor inherits this session's epic label. It opens one agent with this session's provider, model, thinking and mode (mode only for providers that register modes), and prints its id; name that id in the final report, then end. A non-zero exit other than 70 means no successor was opened — 64 usage, 69 not under Paseo, 77 (the dashboard paused this session; end the chain as in Dashboard pause signal), 73 already opened one, 71 CLI failure; 70 means the open was attempted and stderr says whether a successor is listed. Either way report the message and end — with the recommendation when none was opened — and never retry or call the Paseo CLI directly to get around it.

## Final response format (fixed)

Report only these 3 things by default:
1. Result — including blocking/must-fix and should-fix counts
2. Key evidence — commands/results and the full report path (`_workspace/<task>/...`)
3. Unverified scope — state `none` when fully covered

Write the report **digested into Korean** — even though member reports are in English (§15), do not quote or transliterate them, and right before sending confirm that all user-facing text is Korean (language-mixing guard).

## with / without

| Metric | Without this skill | With this skill |
|---|---|---|
| Invocation scope | Complex work handled in a single context without judgment | Every implementation/multi-step request passes the scale judgment (Phase 0-1) |
| Context | Everything loaded into one session → explosion, interruption | Distributed across members; the leader only integrates |
| Cross-project | Only 1 harness loaded, remaining rules dropped | Registry-based loading of all harnesses |
| Verification | Generator self-assesses its own output | Integration gate + evidence-free suggestions excluded |
| Token cost | New agent and full reread for each round | Budgeted calls, thread reuse, delta packets, bounded output |
| Shutdown | Leftover teams and artifacts abandoned | Fixed shutdown sequence + team-log records |
