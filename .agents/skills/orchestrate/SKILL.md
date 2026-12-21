---
name: orchestrate
description: "Gate every implementation or multi-step request, then choose direct, one agent, generate-verify, or team execution. Use for implement/build/fix/refactor/debug, 구현·수정·작업, continuations, parallel and cross-project work. Not for review (team-review), docs (doc-writer), harness work (metaskill), or deploys (release). Re-run: orchestrate, team, parallel, implement, 오케스트레이션, 구현, 작업, 병렬."
---

# orchestrate — Agent Team Orchestration


**Runtime routing — root AGENTS.md §11 (ADR 053·062)**: every installation profile uses ordinary subagent dispatch and independent review; the **Pi runtime exception** adds only Pi-native runtime and checkout rules.

## Why this skill

A team is a **session object** — created in memory at start, released at the end, **never defined permanently in files** (composition must fit each task's shape). This skill is also **the gate for all implementation and multi-step requests** (ADR 010): without a judging authority, single-context handling of complex work kept recurring. Every task passes the scale judgment; a "handle directly" verdict costs one table read.

## Dispatch prerequisites

Before selecting members or issuing any agent call, read `references/execution.md` for the roster, model and fallback rules, subagent template and parallel-write isolation. Before team or hybrid work, also read `references/team-execution.md` for modes A/C, leadership, logging, integration and shutdown. Root §7 role routing and §9 tiers always apply.

**Precision edits (ADR 073) — the one definition of the criterion; other files point here.** Mark an implement-tier dispatch `[precision-edit]` when its correctness hinges on the exact scope of a clause, condition, or predicate rather than on volume. **In**: harness assets always (rules, skills, agent definitions, references, ADRs, hook/gate code — root or `.agents/projects/**`); specs and other normative documents; permission, auth, security, gate, and guard logic; data-loss-relevant code (migrations, deletion, locking/concurrency); semantics-preserving rewrites or compression of normative text. **Out**: ordinary feature code, UI, test scaffolding, prose docs. The lists are standing cases, not a closed set — an unlisted edit meeting the criterion is marked, and a dispatch carrying any In part is marked. `tier-gate` judges a marked dispatch by REGISTRY.md 「등급 모델」's `precision-edit` line when one exists; the marker reaches no review-mode, other-tier, or Codex dispatch. Reason: a wrong word there ships a wrong rule or permit, and standard-model rework rounds cost more than the tokens saved (three Sonnet harness compressions all BLOCKed on first review, 2026-12-11).

## Phase 0 — Gate (always first)

### 0-1. Team necessity judgment (first decision for every request)

| Verdict | Signals | Execution |
|---|---|---|
| **Handle directly** | Questions/lookups/explanations; trivial edits of ≤2 files (behavior-preserving — **infrastructure manifests excluded**; infra-specialist routing per root §7 item 5 takes precedence); interactive iterative work | Report the verdict in one line and exit the skill (after the 0-2 item 7 in-flight survey when the work writes) — the session works itself |
| **Single subagent** | Single project and perspective, but context isolation pays off (bulk exploration, collection, summarization) | 1 member from the standard roster (mode B) |
| **Generate-verify pair (minimum implementation unit)** | Feature addition/behavior change (§13) outside Team triggers | 3+ files or high risk: assign an implementer and independent reviewer. For ≤2 low-risk files the orchestrator may implement directly. Apply the verification rule below in either case. |
| **Team** | Multiple projects / multiple perspectives (3+) / 6+ changed files / §3 guardrail risk (infra/security) | Pattern selection (`../metaskill/references/patterns.md`) → team |

- **Every installation profile uses this table** (root §11, ADR 062); the profile is not a verdict input.
- **When in doubt, start on the lighter side** and promote when the transition-signal table in patterns.md points to it (as in team-review Phase 0); over-judging gets the gate bypassed.
- Team triggers govern **execution only**. Select review scope separately under the Verification-mandatory rule (ADR 075).
- **Report the verdict and rationale in one line** and proceed; a silent verdict is indistinguishable from a bypass.
- **Agent-call budget (record at Phase 0)**: state the expected number and roles of Agent calls before dispatch. Defaults on every profile (ADR 062): answer/lookup=0, isolated collection=1, ≤2-file low-risk direct implementation=1 reviewer, 3+-file generate-verify=1 implementer + 1 reviewer, a team phase=only the applicable workers (plus integrator when fan-in is real). Allocate **mandatory verification first**, then add agents only where isolation or parallelism pays for another run. Reuse the existing agent thread for the same role and perspective, sending only the changed diff, tests, and decisions; spawn another only when a **new independent risk axis** appears, the prior thread is unavailable, or independence from the author requires a different owner. An expected budget, not a hard cap: safety, security, infra, and spec verification remain mandatory.
- **Continuations also re-take the gate**: for "진행해줘" / "계속" (resuming a registered cross-session task via "이어서" belongs to work-tracker), new implementation, behavior change, or infra manifest change is re-judged at 0-1 — "a judgment already happened" neutralizes the gate — including implementations handed over via work-tracker "이어서" or carryover resume (the resume skill hands over only the re-entry point); infra manifest changes also get infra-specialist placement on continuation (root §7 items 3·5). **The transition from read-only diagnosis (logs, kubectl, cause investigation) into code modification is re-judged too — the first Edit/Write touching product code is the trigger, no explicit "구현해줘" needed**; the gate-reminder hook reminds once per session (ADR 028).
- **Implementation-owner rule (sub-project product code)**: direct implementation in a pair requires ≤2 files and low risk. Hand off to the implementer as soon as either condition fails, regardless of context cost. Use the low/high risk criteria in `team-review` Phase 0.
- **Product-code design aids (not a verdict input)**: for interface design or an unresolved design question in a pair/team verdict over **sub-project product code**, read `references/product-design.md` (deep-module vocabulary; conditions for a **throwaway prototype**) and pass the pointer to the implementer or architect.

### 0-2. Preconditions

1. **Input check**: an **empty** instruction stops here — report why. For a thin or ambiguous instruction, investigate available context and apply item 5; ask only if root §13-0 requires an answer.
2. **`_workspace/` detection**: if `_workspace/<task>/` exists, decide whether it is previous-session residue to resume or replace; if starting fresh, rename the task so artifacts are not overwritten.
3. **Scope judgment**: if the scope is large (e.g., over 40 files), split it and handle only the high-risk batch in this run (everything at once wrecks quality and traceability).
4. **Registry routing**: identify the relevant projects from the project registry in root REGISTRY.md and load each harness. If REGISTRY.md is missing, installation is incomplete — stop and point to harness-install.
5. **Autonomous execution (root AGENTS.md §13-0)**: the orchestrator owns the question boundary in every execution mode — adopt reasonable reversible in-scope provisional choices and proceed through spec, implementation, tests, and review; a preference the user could decide is not by itself a reason to ask. In team mode the architect returns provisional recommendations; escalate only questions meeting §13-0, naming dependent tasks, and pause only dependent work. A Paseo main thread asking the user follows §Dashboard pending records first.
6. **Requirement-to-task map (nontrivial implementation)**: after the spec is final and before implementation starts, map every numbered completion criterion to executable tasks, each recording criterion IDs, one deliverable, `depends_on` IDs, owner or execution mode, and expected verification evidence. Direct and pair verdicts keep the map in the user-visible plan; in team mode the architect drafts a **provisional** graph with the spec draft and the orchestrator reconciles it against the final spec, publishes it into the task queue, then dispatches only tasks whose dependencies are complete. Criteria say what must be true; the graph says what can run now and what evidence closes it. Update it when a criterion splits or evidence disproves completion; no artifact for a trivial ≤2-file behavior-preserving edit.
7. **In-flight work survey (every project, root harness included; after items 1 and 4, before items 5–6, when work will write)**: before the first write under **every** 0-1 verdict, "handle directly" included (that verdict exits the skill only after this survey) — before item 5 writes the spec, before `branch-workflow` creates a worktree, before item 6's tasks are dispatched — survey what else works on the same repository (live sessions, worktrees with uncommitted edits or unpushed commits, open PRs and unmerged branches, recent `_workspace/*/team-log.jsonl`). **It fires on continuations and resumes too** ("진행해줘", "계속", "이어서", work-tracker or carryover re-entry), every time. Exclude this session's own and handed-over work, classify each overlap, and fold the resulting order or task choice into the plan. **Never take over a task another session holds or has declared** — a resume continues only this session's own work, a handoff or progress log whose author has stopped, or the task the user named in this message, never "the next task" read out of a still-live peer's state. When the requested task is held, do not ask: take the ready tasks no peer holds, and report which was skipped and who holds it (root §13-0); **when none exists, start nothing new, tell the user in one line that no further parallel work is possible, then watch the holders and take the task when released** (a task merged by its holder is done, not free) — never a held task, a guessed one, or a taken-over peer plan. Commands, the held-task definition, the overlap→plan table and watcher stop rules: `references/inflight-survey.md`. Read-only: never edit, stash, reset, or remove another session's tree (root §3).

At any review checkpoint, apply root §13-0 and read `references/context-rotation.md` 「Review checkpoints do not stop the chain」 before deciding whether to stop.

## Dashboard pending records (Paseo main thread only)

When a Paseo agent's main thread stops for a user confirmation or question (a §13-0 or §3 ask), write the record before asking: `.agents/native/bin/harness relay-pending add` with the record JSON (schema: spec 2026-11-29-relay-dashboard 「대기 기록 스키마 (v1)」; exit codes: .agents/integrations/relay-dashboard/README.md); it prints the record id and fingerprint. Subagents and child processes never write records (they inherit `PASEO_AGENT_ID`); outside Paseo `add` exits 69. If `add` fails, ask in chat anyway. When a dashboard message names a record, keep the order `check` → `resolve` → act (`check <id> <fingerprint>`, then `resolve <id>`); a non-zero `check` is not approval — ask again in chat, without acting. A dashboard re-check request means re-measuring the impact and running `update <id>`. When the user answered in chat, `resolve` too. The fingerprint ties an approval to the exact content the user read (spec 2026-11-29-relay-dashboard R11).

## Runtime mapping

### Pi execution mapping

Prefer an installed Pi delegation tool that loads the shared role and preserves its tool/scope limits; otherwise a separate Pi CLI process supplies the independent context (`references/conditional-details.md` 「Pi execution details」 — read under Pi). Preserve the Pi identity (`.pi/APPEND_SYSTEM.md`) when an installed delegation tool constructs child system prompts, and do not invent Claude/Codex tool names in Pi. Pass absolute target paths and the seven dispatch elements below; log the same events; with neither tool nor CLI, report the missing independent execution as unverified review. Worktree choice follows `branch-workflow`'s Pi option; concurrent writers need isolation or serialization.

### CLI execution mapping

Claude uses `TeamCreate`/`SendMessage`/Agent calls with `team_name`; Codex uses `spawn_agent`/`send_message`/`list_agents`/`wait_agent`/`interrupt_agent`. Codex has no shared task queue (record each task's criterion IDs, deliverable, `depends_on`, owner and expected evidence in `team-log.jsonl`; dispatch only when dependencies are complete) and no worktree-isolation parameter (serialize concurrent writers or use already-created separate worktrees). Full table: `references/conditional-details.md` 「CLI execution mapping」 (read under Codex). Role, evidence, and shutdown rules below are unchanged.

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

## Verification-mandatory rule (generate-verify built in — under any verdict or pattern)

**Independent review** applies to every feature or behavior change against spec criteria (root §13-3) on every profile. Follow `team-review` Phase 0 and its epic scope. Start Solo with one independent reviewer even for 6+ files, single-axis high-risk work or a one-line `precision-edit`. Promote to Team plus integrator only for 2+ overlapping independent risk axes or a Solo report of `scope exceeded`.

**Only for `lean-low-risk`** (1–3 low-risk files, no §3 or `precision-edit`), cost-constrained or `사내` hosts may substitute tests + CI + human PR review with reason and evidence recorded. Independent agent review remains mandatory for normative harness changes and autonomous PR merge (ADR 064). When required review cannot run, record the gap and substitute evidence in the PR, history or completion report. The review remains owed.

**Solo dispatch**: follow `team-review` Solo mode for inputs, background dispatch, report and test requirements. Always check `git diff --stat`.

## Completed-task context rotation

**Dashboard pause signal**: At every completed task boundary, run `.agents/native/bin/harness session-handoff paused` — before the context measurement and before taking the next task under Continuous run. Only exit 0 with `none`, or exit 69, continues (69: not a Paseo session, which the dashboard cannot pause). Every other result — a `pause …` line, any other exit code, output you cannot parse, or the command failing to run — ends the chain exactly like a user stop: take no next task and open no successor. To end, write the progress log first, then run `.agents/native/bin/harness session-handoff paused --honor` — the log is the `work-tracker` progress log, or the handoff note for untracked work; `--honor` records `honoredAt` in the marker when one exists. Follow the same order when you receive the dashboard's immediate-stop phrase (`[관제 대시보드] 그만. …`): stop the work in progress, write the progress log, run `paused --honor`, and end without a successor. The dashboard pauses a chain only by writing that marker, so a check that failed toward continuing would let a paused chain keep going.

**Close the tab when the chain ends here**: a relay session's main thread (its Paseo entry carries `relay-epic`; subagents and child processes never run this) that ends without opening a successor runs `.agents/native/bin/harness session-handoff close` as its last tool call, after the progress log (and `paused --honor`) and before the final report. Skip it when ending on something the user must answer in this tab (open question, §3 or data-loss confirmation, failed gate) or when the user typed into this session this turn (`[관제 대시보드]`-prefixed text does not count). Exit 0 closes the tab (a detached `retire` archives it once the turn goes idle); 65 (not a relay session) and 75 (pending record exists) leave it open; name any other code in the final report. Reason: finished lanes left their tabs open.

After the pause check permits continuation, **read `references/context-rotation.md`** before measuring context, choosing another task, ending the session or opening a successor. Never rotate mid-task. **Only if all four successor conditions there hold**, proceed below.

Write the successor prompt to a file under `_workspace/` — the user's standing instruction **verbatim**, plus the handoff note's path when one was written, plus any hold the user typed in this session at a named later point, quoted as `사용자 지시(원문): "…"` so the successor treats it as the user's words rather than a predecessor's checkpoint text; a §3 or data-loss confirmation the user gave this session is not part of it and does not carry over — and run `.agents/native/bin/harness session-handoff spawn --prompt-file <file>` as the **last action** of the session. When the chain's standing instruction points at an epic, pass `--epic [<host>/]<owner>/<repo>#<n>` (e.g. `--epic nohdol97/nohdol-harness#43`; a GitHub Enterprise repository keeps its host, as REGISTRY.md spells it) so the dashboard files the chain under it; without the flag the successor inherits this session's epic label. It opens one agent with this session's provider, model, thinking and mode (mode only for providers that register modes), and prints its id; name that id in the final report, then end. After a 0 exit, a background `retire` archives this session's tab after this final turn goes idle (the report stays readable in the archived session) — never archive this session yourself. A non-zero exit other than 70 means no successor was opened — 64 usage, 69 not under Paseo, 77 (the dashboard paused this session; end the chain as in Dashboard pause signal), 73 already opened one, 71 CLI failure; 70 means the open was attempted and stderr says whether a successor is listed. Either way report the message and end — with the recommendation when none was opened — and never retry or call the Paseo CLI directly to get around it.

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
