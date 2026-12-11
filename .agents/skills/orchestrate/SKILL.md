---
name: orchestrate
description: "Gate every implementation or multi-step request, then choose direct, one agent, generate-verify, or team execution. Use for implement/build/fix/refactor/debug, 구현·수정·작업, continuations, parallel and cross-project work. Not for review (team-review), docs (doc-writer), harness work (metaskill), or deploys (release). Re-run: orchestrate, team, parallel, implement, 오케스트레이션, 구현, 작업, 병렬."
---

# orchestrate — Agent Team Orchestration


**Runtime routing — root AGENTS.md §11 (ADR 053·062)**: every installation profile uses ordinary subagent dispatch and independent review; the **Pi runtime exception** adds only Pi-native runtime and checkout rules.

## Why this skill

A team is a **session object** — created in memory at start, released at the end, **never defined permanently in files** (composition must fit each task's shape). This skill is also **the gate for all implementation and multi-step requests** (ADR 010): without a judging authority, single-context handling of complex work kept recurring. Every task passes the scale judgment; a "handle directly" verdict costs one table read.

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

**Precision edits (ADR 073) — the one definition of the criterion; other files point here.** Mark an implement-tier dispatch `[precision-edit]` when its correctness hinges on the exact scope of a clause, condition, or predicate rather than on volume. **In**: harness assets always (rules, skills, agent definitions, references, ADRs, hook/gate code — root or `.agents/projects/**`); specs and other normative documents; permission, auth, security, gate, and guard logic; data-loss-relevant code (migrations, deletion, locking/concurrency); semantics-preserving rewrites or compression of normative text. **Out**: ordinary feature code, UI, test scaffolding, prose docs. The lists are standing cases, not a closed set — an unlisted edit meeting the criterion is marked, and a dispatch carrying any In part is marked. `tier-gate` judges a marked dispatch by REGISTRY.md 「등급 모델」's `precision-edit` line when one exists; the marker reaches no review-mode, other-tier, or Codex dispatch. Reason: a wrong word there ships a wrong rule or permit, and standard-model rework rounds cost more than the tokens saved (three Sonnet harness compressions all BLOCKed on first review, 2026-12-11).

**Primary availability and mid-task fallback (ADR 070).** Where the line lists a fallback, `tier-gate` probes the primary before dispatch. A primary at its usage limit or overloaded (HTTP 429/529) is blocked with the fallback named: re-dispatch at once on it with `[fallback-ok]` (not a question for the user); a `[fallback-ok]` dispatch is re-probed and blocked while the primary answers. A dispatch failing otherwise while the primary answers is retried once on the primary; a second failure is reported. **When a dispatch returns `Agent terminated early due to an API error: You've hit your … limit`**, the primary ran out mid-task: immediately re-dispatch the same role on the fallback with `[fallback-ok]` and a continuation packet (original prompt, the artifact paths the agent was writing, "continue from what those files hold; do not redo finished sections"); never restart, wait for the reset, or ask the user. The effort column has **no dispatch parameter on the Agent path** (a subagent inherits the session grade; only Codex `spawn_agent` takes `reasoning_effort`). Details: `references/conditional-details.md` 「Model dispatch details」.

## Phase 0 — Gate (always first)

### 0-1. Team necessity judgment (first decision for every request)

| Verdict | Signals | Execution |
|---|---|---|
| **Handle directly** | Questions/lookups/explanations; trivial edits of ≤2 files (behavior-preserving — **infrastructure manifests excluded**; infra-specialist routing per root §7 item 5 takes precedence); interactive iterative work | Report the verdict in one line and exit the skill (after the 0-2 item 7 in-flight survey when the work writes) — the session works itself |
| **Single subagent** | Single project and perspective, but context isolation pays off (bulk exploration, collection, summarization) | 1 member from the standard roster (mode B) |
| **Generate-verify pair (minimum implementation unit)** | Feature addition/behavior change (§13 scope) but a multi-perspective team is unnecessary — **high risk (§3 — infra/security) is a team verdict regardless of file count, not a pair** | **3+ files: 1 implementer + 1 reviewer — the main loop does not implement directly.** ≤2 files: direct implementation by the orchestrator is allowed + independent reviewer mandatory (lightweight review protocol — the ban on self-verification is invariant). Risk has only 2 levels (low/high); inside the pair the boundary is file count. See "Verification-mandatory rule" and "Implementation-owner rule" below |
| **Team** | Multiple projects / multiple perspectives (3+) / 6+ changed files / §3 guardrail risk (infra/security) | Pattern selection (`../metaskill/references/patterns.md`) → team |

- **Every installation profile uses this table** (root §11, ADR 062); the profile is not a verdict input.
- **When in doubt, start on the lighter side** and promote when the transition-signal table in patterns.md points to it (as in team-review Phase 0); over-judging gets the gate bypassed.
- **This table is the single source for the scale threshold (6+ changed files)** (team-review etc. reference it).
- **Report the verdict and rationale in one line** and proceed; a silent verdict is indistinguishable from a bypass.
- **Agent-call budget (record at Phase 0)**: state the expected number and roles of Agent calls before dispatch. Defaults on every profile (ADR 062): answer/lookup=0, isolated collection=1, ≤2-file low-risk direct implementation=1 reviewer, 3+-file generate-verify=1 implementer + 1 reviewer, a team phase=only the applicable workers (plus integrator when fan-in is real). Allocate **mandatory verification first**, then add agents only where isolation or parallelism pays for another run. Reuse the existing agent thread for the same role and perspective, sending only the changed diff, tests, and decisions; spawn another only when a **new independent risk axis** appears, the prior thread is unavailable, or independence from the author requires a different owner. An expected budget, not a hard cap: safety, security, infra, and spec verification remain mandatory.
- **Continuations also re-take the gate**: for "진행해줘" / "계속" (resuming a registered cross-session task via "이어서" belongs to work-tracker), new implementation, behavior change, or infra manifest change is re-judged at 0-1 — "a judgment already happened" neutralizes the gate — including implementations handed over via work-tracker "이어서" or carryover resume (the resume skill hands over only the re-entry point); infra manifest changes also get infra-specialist placement on continuation (root §7 items 3·5). **The transition from read-only diagnosis (logs, kubectl, cause investigation) into code modification is re-judged too — the first Edit/Write touching product code is the trigger, no explicit "구현해줘" needed**; the gate-reminder hook reminds once per session (ADR 028).
- **Implementation-owner rule (sub-project product code)**: in the pair verdict, "context handoff is expensive, so doing it myself is cheaper" is itself a bypass signal. **Only ≤2 files (and low risk) makes direct implementation the official path**, and independent reviewer verification still cannot be skipped; if it grows to 3+ files, hand it to implementer then. Risk grades are 2 levels only (low/high) — single source: this table's team row and team-review Phase 0; invent no intermediate grades. Main-loop implementation bloats context and leaves no one watching overall progress.
- **Product-code design aids (not a verdict input)**: for interface design or an unresolved design question in a pair/team verdict over **sub-project product code**, read `references/product-design.md` (deep-module vocabulary; conditions for a **throwaway prototype**) and pass the pointer to the implementer or architect.

### 0-2. Preconditions

1. **Input check**: an **empty** instruction stops here — report why. For a thin or ambiguous instruction, investigate available context and apply item 5; ask only if root §13-0 requires an answer.
2. **`_workspace/` detection**: if `_workspace/<task>/` exists, decide whether it is previous-session residue to resume or replace; if starting fresh, rename the task so artifacts are not overwritten.
3. **Scope judgment**: if the scope is large (e.g., over 40 files), split it and handle only the high-risk batch in this run (everything at once wrecks quality and traceability).
4. **Registry routing**: identify the relevant projects from the project registry in root REGISTRY.md and load each harness. If REGISTRY.md is missing, installation is incomplete — stop and point to harness-install.
5. **Autonomous execution (root AGENTS.md §13-0)**: the orchestrator owns the question boundary in every execution mode — adopt reasonable reversible in-scope provisional choices and proceed through spec, implementation, tests, and review; a preference the user could decide is not by itself a reason to ask. In team mode the architect returns provisional recommendations; escalate only questions meeting §13-0, naming dependent tasks, and pause only dependent work. A Paseo main thread asking the user follows §Dashboard pending records first.
6. **Requirement-to-task map (nontrivial implementation)**: after the spec is final and before implementation starts, map every numbered completion criterion to executable tasks, each recording criterion IDs, one deliverable, `depends_on` IDs, owner or execution mode, and expected verification evidence. Direct and pair verdicts keep the map in the user-visible plan; in team mode the architect drafts a **provisional** graph with the spec draft and the orchestrator reconciles it against the final spec, publishes it into the task queue, then dispatches only tasks whose dependencies are complete. Criteria say what must be true; the graph says what can run now and what evidence closes it. Update it when a criterion splits or evidence disproves completion; no artifact for a trivial ≤2-file behavior-preserving edit.
7. **In-flight work survey (every project, root harness included; after items 1 and 4, before items 5–6, when work will write)**: before the first write under **every** 0-1 verdict, "handle directly" included (that verdict exits the skill only after this survey) — before item 5 writes the spec, before `branch-workflow` creates a worktree, before item 6's tasks are dispatched — survey what else works on the same repository (live sessions, worktrees with uncommitted edits or unpushed commits, open PRs and unmerged branches, recent `_workspace/*/team-log.jsonl`). **It fires on continuations and resumes too** ("진행해줘", "계속", "이어서", work-tracker or carryover re-entry), every time. Exclude this session's own and handed-over work, classify each overlap, and fold the resulting order or task choice into the plan. **Never take over a task another session holds or has declared** — a resume continues only this session's own work, a handoff or progress log whose author has stopped, or the task the user named in this message, never "the next task" read out of a still-live peer's state. When the requested task is held, do not ask: take the ready tasks no peer holds, and report which was skipped and who holds it (root §13-0); **when none exists, start nothing new, tell the user in one line that no further parallel work is possible, then watch the holders and take the task when released** (a task merged by its holder is done, not free) — never a held task, a guessed one, or a taken-over peer plan. Commands, the held-task definition, the overlap→plan table and watcher stop rules: `references/inflight-survey.md`. Read-only: never edit, stash, reset, or remove another session's tree (root §3).

## Dashboard pending records (Paseo main thread only)

When a Paseo agent's main thread stops for a user confirmation or question (a §13-0 or §3 ask), write the record before asking: `python3 .agents/hooks/relay-pending.py add` with the record JSON (schema: spec 2026-11-29-relay-dashboard 「대기 기록 스키마 (v1)」; exit codes: the helper's docstring); it prints the record id and fingerprint. Subagents and child processes never write records (they inherit `PASEO_AGENT_ID`); outside Paseo `add` exits 69. If `add` fails, ask in chat anyway. When a dashboard message names a record, keep the order `check` → `resolve` → act (`check <id> <fingerprint>`, then `resolve <id>`); a non-zero `check` is not approval — ask again in chat, without acting. A dashboard re-check request means re-measuring the impact and running `update <id>`. When the user answered in chat, `resolve` too. The fingerprint ties an approval to the exact content the user read (spec 2026-11-29-relay-dashboard R11).

## Primitives

| Primitive | Role |
|---|---|
| **TeamCreate** | Creates team metadata; create each member with an Agent call carrying `team_name`, with explicit role boundaries. |
| **TaskCreate** | Shared task queue. Manages `depends_on`, owner, and status as the single source. |
| **SendMessage** | P2P without going through the leader. Fields: `to`, `summary`, `message`. |

> **Environment fallback**: if TeamCreate/TeamDelete are unavailable, substitute mode B (subagent mode) and record that in team-log.jsonl.

### Pi execution mapping

Prefer an installed Pi delegation tool that loads the shared role and preserves its tool/scope limits; otherwise a separate Pi CLI process supplies the independent context (`references/conditional-details.md` 「Pi execution details」 — read under Pi). Preserve the Pi identity (`.pi/APPEND_SYSTEM.md`) when an installed delegation tool constructs child system prompts, and do not invent Claude/Codex tool names in Pi. Pass absolute target paths and the seven dispatch elements below; log the same events; with neither tool nor CLI, report the missing independent execution as unverified review. Worktree choice follows `branch-workflow`'s Pi option; concurrent writers need isolation or serialization.

### CLI execution mapping

Claude uses `TeamCreate`/`SendMessage`/Agent calls with `team_name`; Codex uses `spawn_agent`/`send_message`/`list_agents`/`wait_agent`/`interrupt_agent`. Codex has no shared task queue (record each task's criterion IDs, deliverable, `depends_on`, owner and expected evidence in `team-log.jsonl`; dispatch only when dependencies are complete) and no worktree-isolation parameter (serialize concurrent writers or use already-created separate worktrees). Full table: `references/conditional-details.md` 「CLI execution mapping」 (read under Codex). Role, evidence, and shutdown rules below are unchanged.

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

## Common member rules (inserted into every member prompt in agent-team mode)

> In mode B (subagent mode), apply ①·③·⑤–⑩ (for ⑥, exclude only the SendMessage part — it still applies to issuing prompts, reports, and return text; ⑨·⑩ bind every agent return, not only team members — token-efficiency spec R3/R5), and report Critical findings to the orchestrator in the final response. ② and ④ are the team-only SendMessage rules.

1. **Read the target project's harness before working** — `.agents/projects/<name>/AGENTS.md`; members and subagents do not inherit the sub-project's hooks/settings, so the document is the only path to its rules (root AGENTS.md §12).
2. On any finding, notify the relevant members immediately via SendMessage.
3. Save final judgments to files.
4. **On a Critical finding**, report to the orchestrator and the relevant members simultaneously. Continue the remaining work, but keep the final verdict in a blocking state (must-fix included).
5. Do not modify outside your role scope (e.g., reviewers must not modify code).
6. **Internal communication is in English** (root AGENTS.md §15) — issuing prompts, `_workspace/` interim reports, SendMessage bodies, and **the final text returned to the orchestrator**. Exceptions: the integrator's final report and deploy runbooks are in Korean (user-read documents; when file = return value, the return is Korean too); code/log quotes stay in the original language. Korean costs ~1.5–2x tokens and interim reports are re-read many times.
7. **No git commands that mutate repository state (working tree, index, HEAD) for inspection or comparison** — `git stash`, `checkout/restore`, `reset`, `clean` are forbidden; use `git diff <ref>..<ref>` and `git show <commit>:<path>`; diagnostics needing HEAD movement (bisect) run in an isolated `git worktree add` copy (single source: agent-rules ⑨ supplementary rule) — parallel uncommitted changes coexist in the shared tree.
8. **Read narrowly**: narrow with Grep/Glob, then Read only the needed line ranges; whole-file Reads only when whole-file understanding is the goal (whole-file loading is the largest consumer of member input tokens).
9. **Read once, then pass a Delta packet**: the already injected root `AGENTS.md` is context, so do not read it wholesale again. Read the selected skill, project harness, spec, and diff once; reread only when content changed, compaction may have removed it, or evidence conflicts. A phase handoff contains only goal, decisions, changed files, diff text/path, latest test output, and unverified scope. Keep raw logs in `_workspace/`; return the conclusion, finding index, evidence pointers, and unverified scope.
10. **Bound tool and visible output**: for exploratory reads and diffs, prefer installed `rtk` or targeted ranges/filters; completion evidence uses raw or tee-preserved output. User progress updates default to 1–2 sentences. The completion response defaults to result, key evidence, and unverified scope; safety decisions and failure analysis may expand.

Fixed message format (JSON): `{type, severity, file, line, claim, request}` — the finding plus the action the recipient must take.

## Integration gate (owner: integrator)

Integration is **owned by the integrator agent**; the 5 gate principles (severity-first ordering / duplicate merging / excluding evidence-free suggestions / demotion·promotion rules / must-fix·should-fix·watch 3 sections) have a single source in `.agents/agents/integrator.md` §2. A leader integrating directly applies the same principles.

## Verification-mandatory rule (generate-verify built in — under any verdict or pattern)

**Work that includes feature addition or behavior change includes a final independent reviewer verification phase regardless of the verdict grade** — under a pair verdict the pair's reviewer does it; under a team verdict the verification phase does (spec-based review per §13 item 3 — the spec's completion criteria are the verdict criteria). Self-assessment passes its own bias, and optional verification is skipped first on busy work. At large scale (6+ changed files) or high risk, promote it to team-review team mode (perspective fan-out).

**No install-site exemption (ADR 062; root §11)**: this rule binds `사내` hosts as it binds personal ones. If independent review could not run, record that fact and the substitute evidence in the PR verification line, harness history or completion report; the round stays owed.

**Pair-verification issuing follows the lightweight review protocol** (single source: team-review "Solo mode"): ① **inline input (full diff, spec completion-criteria excerpt, latest test output in the issuing prompt) and `run_in_background` issuing are the default for all pair verification** (**for diffs over 10KB, pass the file path** — team-review Solo mode item 1). ② **Report-file omission (verdict via return text) applies only to ≤2 files** (file it when a must-fix is found). This trims overhead, not verification.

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

Each phase's pattern is **judged independently** by its problem shape (composition: "Composite patterns — hybrid composition rules" in `../metaskill/references/patterns.md`); phase boundaries connect via `_workspace/` files.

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

## Completed-task context rotation

After a **completed task boundary**, measure the context with `python3 .agents/hooks/session-handoff.py context` (Claude transcript, or Pi's `PI_SESSION_FILE`; tokens of the latest request — the peak unless compacted; on `unknown` estimate yourself). At about **100k tokens or higher**, rotate: persist evidence, decisions, next step, and unverified scope through `carryover` (same-machine handoff) or `work-tracker` (cross-session tracked work), then recommend a fresh session — or open it yourself under the conditions below. **Never rotate mid-task** merely because the threshold was crossed; an incomplete handoff costs more than the context it saves. The threshold is an operating signal, not a CLI limit.

**Continuous run (every project, every installation profile)**: after a task completes — its PR merged per `branch-workflow` 「Session merge」 or left open with the reason — do not end while the user's standing instruction still has ready work no peer holds. Below the threshold, re-run the in-flight survey and take the next ready task in this same session; at or above it, rotate as above. A standing instruction is a resume or run-to-the-end request over a project, epic, or roadmap ("이어서 진행해", "끝까지"); an issue named as the starting point of a resume ("이어서 하자 — #N") covers that epic's remaining tasks. A request that names one task ends when that task does; a request only to register a code epic ends at T0's merge (`work-tracker` Flow 1). Pick unfinished work from a progress log first, then the first open roadmap/epic task whose dependencies are met. **An epic left with no unchecked task except report-only ones and no `최종 검증` progress comment is itself ready work** — its final verification (`references/test-execution.md` 「Epic tasks」); check after every tick (a PR merge or checkpoint report) and before ending or closing the tab. A blocked item — open PR, unanswered question, §3 confirmation — stops only what depends on it, and a task found merged by its holder is done. A user stop ("그만", "멈춰", "여기까지") ends the run at once. With nothing ready, follow the survey's Wait and watch below the threshold, and report and end above it. Dispatch follows 0-1 and §13-0 as usual. Reason: resumes used to end after one unit and the user re-typed the same suffix.

**Review checkpoints do not stop the chain** (root §13-0). A "stop and report" or "show the plan first" point the user wrote into a plan, epic, spec, or a predecessor's handoff text (the `첫 행동` of a successor prompt and the `다음` of a progress log are a predecessor's words, not the user's) is done by posting the report or plan to the epic as a progress comment headed `확인 지점(비동기)` with the provisional choices taken, ticking the item (a `선행: … 확인` dependency is met once the report is posted), writing no dashboard pending record, and taking the next ready task (name every unreviewed checkpoint in the completion report). Only a root §13-0 ask condition or retained stop on the next step (§3 or data-loss confirmation, store submission or production deploy, e.g. credentials, accounts and certificates only the user can supply) or a user stop halts it, and then only the dependent work. Report content: `references/conditional-details.md` 「Review checkpoints」 (read when a plan carries such a point).

**Continuation at session end (any context size)**: when the session is about to end while the user's standing instruction — an epic/roadmap resume ("이어서 진행해") or the requested scope — still has ready work, do not just stop: persist the handoff and open the successor under the same four conditions, whether or not the threshold was reached. The chain runs until the user stops it or no ready work remains. **A stop from the user ends it**: a stop instruction in this session ("그만", "멈춰", "여기까지", stop) means no successor, and a successor prompt never re-grants work the user stopped; closing or archiving the agent ends the chain. Reason: slice-per-session chains ended after one slice with an open epic.

**Dashboard pause signal**: At every completed task boundary, run `python3 .agents/hooks/session-handoff.py paused` — before the measurement above and before taking the next task under Continuous run. Only exit 0 with `none`, or exit 69, continues (69: not a Paseo session, which the dashboard cannot pause). Every other result — a `pause …` line, any other exit code, output you cannot parse, or the command failing to run — ends the chain exactly like a user stop: take no next task and open no successor. To end, write the progress log first, then run `session-handoff.py paused --honor` — the log is the `work-tracker` progress log, or the handoff note for untracked work; `--honor` records `honoredAt` in the marker when one exists. Follow the same order when you receive the dashboard's immediate-stop phrase (`[관제 대시보드] 그만. …`): stop the work in progress, write the progress log, run `paused --honor`, and end without a successor. The dashboard pauses a chain only by writing that marker, so a check that failed toward continuing would let a paused chain keep going.

**Close the tab when the chain ends here**: a relay session's main thread (its Paseo entry carries `relay-epic`; subagents and child processes never run this) that ends without opening a successor runs `python3 .agents/hooks/session-handoff.py close` as its last tool call, after the progress log (and `paused --honor`) and before the final report. Skip it when ending on something the user must answer in this tab (open question, §3 or data-loss confirmation, failed gate) or when the user typed into this session this turn (`[관제 대시보드]`-prefixed text does not count). Exit 0 closes the tab (a detached `retire` archives it once the turn goes idle); 65 (not a relay session) and 75 (pending record exists) leave it open; name any other code in the final report. Reason: finished lanes left their tabs open.

**Open the successor yourself when all four hold** — at the threshold or at session end with work remaining; otherwise only recommend one. Reason: the user was re-typing the same resume prompt into a new session each time one filled up or ended.

1. This session is itself a Paseo agent's main thread: `PASEO_CLI` is set **and** you are not a subagent or a child session launched by another process (`claude -p`, `codex exec`). Those inherit the same variables, so the variables alone prove nothing — a dispatched worker returns to its caller and never opens a successor.
2. The user's instruction still has work left that a fresh session can pick up from persisted state alone — a standing resume ("이어서 진행해" over a roadmap) or unfinished tasks of the requested scope — and the in-flight survey shows at least one of them ready and not held by a peer.
3. This session completed at least one task. A session that finished nothing hands over nothing; this is what keeps a failing chain from re-opening itself.
4. The session is not ending on something the user must answer or see first: a pending §3 or data-loss confirmation, a stop-and-report condition (a review checkpoint counts only where 「Review checkpoints do not stop the chain」 says it still halts), a failed gate, an open question, or a user stop of the chain. Except for a user stop, this blocks only when it covers all remaining ready work; otherwise hand over with the blocked item listed for the successor to leave alone.

Write the successor prompt to a file under `_workspace/` — the user's standing instruction **verbatim**, plus the handoff note's path when one was written, plus any hold the user typed in this session at a named later point, quoted as `사용자 지시(원문): "…"` so the successor treats it as the user's words rather than a predecessor's checkpoint text; a §3 or data-loss confirmation the user gave this session is not part of it and does not carry over — and run `python3 .agents/hooks/session-handoff.py spawn --prompt-file <file>` as the **last action** of the session. When the chain's standing instruction points at an epic, pass `--epic [<host>/]<owner>/<repo>#<n>` (e.g. `--epic nohdol97/nohdol-harness#43`; a GitHub Enterprise repository keeps its host, as REGISTRY.md spells it) so the dashboard files the chain under it; without the flag the successor inherits this session's epic label. It opens one agent with this session's provider, model, thinking and mode (mode only for providers that register modes), and prints its id; name that id in the final report, then end. After a 0 exit, a background `retire` archives this session's tab after this final turn goes idle (the report stays readable in the archived session) — never archive this session yourself. A non-zero exit other than 70 means no successor was opened — 64 usage, 69 not under Paseo, 77 (the dashboard paused this session; end the chain as in Dashboard pause signal), 73 already opened one, 71 CLI failure; 70 means the open was attempted and stderr says whether a successor is listed. Either way report the message and end — with the recommendation when none was opened — and never retry or call the Paseo CLI directly to get around it.

## Final response format (fixed)

Report only these 3 things by default:
1. Result — including blocking/must-fix and should-fix counts
2. Key evidence — commands/results and the full report path (`_workspace/<task>/...`)
3. Unverified scope — state `none` when fully covered

Write the report **digested into Korean** — even though member reports are in English (§15), do not quote or transliterate them, and right before sending confirm that all user-facing text is Korean (language-mixing guard).

## with / without

| Metric | Without this skill | With this skill |
|---|---|---|
| Scope | Complex work handled in one context without judgment | Every implementation/multi-step request passes the Phase 0-1 scale judgment |
| Context and verification | One session overloaded; generator self-assesses | Work distributed across members; independent verification; leader only integrates |
| Token cost and shutdown | Full rereads per round; leftover teams | Budgeted calls, thread reuse, delta packets; fixed shutdown + team-log |
