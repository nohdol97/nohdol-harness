---
name: metaskill
description: "Create, scaffold, audit, improve, or retire harness assets including AGENTS.md, agents, skills, and ADRs; also carry in a project built on another machine. Use for 하네스 만들기/개선, project scaffold, an observed need, or 프로젝트 이관·반입·가져오기. Not for product implementation (orchestrate). Re-run: metaskill, harness, scaffold, audit, evolve, carry-in, 하네스, 하네스 개선, 프로젝트 반입, 가져와."
---

# metaskill — the skill that builds harnesses


**Runtime routing — root AGENTS.md §11 (ADR 053·062)**: every installation profile uses ordinary subagent dispatch and independent review; the **Pi runtime exception** adds only Pi-native runtime and checkout rules; corporate root-edit and data-egress restrictions are unchanged.

## Why this skill

Ad hoc harnesses give each project a different structure, breaking routing, inheritance, and symlinks. Every harness shares one skeleton (AGENTS.md single source, change history, ADRs — root: CLAUDE.md `@AGENTS.md` import + always-on anchors (ADR 021) + `.agents/` symlinks; sub-projects: centrally managed under `.agents/projects/<name>/`). Reason: a harness's value is **consistency** — an agent entering any project finds the same rules in the same place.

## Mode fork (first decision)

**Check carry-in before the fork.** If the project tree already has git history or a remote, or its registry row records a harness that is merely missing on this machine, it is a **carry-in** (scenario below), not a new creation. A missing sub AGENTS.md is exactly what new-creation tests for, so without this check an imported repository is routed into `references/scaffold.md` §2, which runs `git init` and a stack scaffolder over a tree that already has both.

Otherwise: if the target path **already has an `AGENTS.md` → improvement mode**; **if not → new-creation mode**.

- **Improvement mode**: Respect the existing structure. Fix only the defects instead of rewriting wholesale, and record every change in that AGENTS.md's change-history table. For structural changes (pattern transition, 8+ agents, etc.) also leave an ADR.
  - **Verification proportionality**: **normative changes** (rules, procedures, gates, trigger boundaries, agent permissions, hook code) require independent reviewer verification; **non-normative diffs** (wording polish, pointers, typos, history rows — nothing that changes judgment or behavior) are covered by self-verification (reference/conflict check) + history record. Reason: a run costs ~100k tokens and several minutes (mean of 6, 2026-07-17); fixed regardless of risk that is overconsumption. **When judgment is ambiguous, lean toward verification** — a false pass is more dangerous than a false block (reviewer §2). **A `사내` profile carries no verification exemption** (ADR 062): tracked root files may not be edited there, but untracked normative work (`.agents/projects/**`) gets the same independent reviewer round as on a personal site.
  - **Two or more independent-review BLOCKs on the same change within one working session is itself a signal**: pause round-by-round fix commits and consolidate the remaining scope into a spec (doc-writer template) or ADR before continuing — the design, not just the diff, was underspecified (measured 2026-07-26: 3 BLOCK rounds in ~33 min; 4 fix commits in ~48 min). A single BLOCK, or rounds across separate sessions, does not fire this.
  - Pressure testing (common rule 7) applies only to newly created or revised behavioral disciplines; do not use proportionality as an alibi to skip verification/tests (§16's "omitted code").
  - **Before staging a root-harness change, confirm the diff is yours.** Sessions share the one root working tree with no worktree isolation (`main` is committed directly), so `git add` can sweep in another session's half-finished edit. Before the first root edit, run orchestrate's in-flight work survey (0-2 item 7, `references/inflight-survey.md`) against the root repository and avoid files a live session is editing. Stage named paths rather than `-A`, read `git diff --staged` before committing, and leave out anything not yours. **Naming the path is not enough when the foreign hunk sits inside a file you must commit** (the measured shape): stage that file hunk-wise or commit nothing and report. **A bare `git add -p` from a tool call stages nothing and still exits 0** (measured 2026-07-30, 2026-08-03) — it needs its answers driven, so read `git diff --staged` afterwards rather than trusting the exit code, and prefer commit-nothing when in doubt.
  - **After completing a root-harness improvement**, report in chat what was improved and append one line `- YYYY-MM-DD [개선] <content> (PR/commit)` to `_workspace/harness-ops-log.md` (user-facing — Korean) — the single place to check "what was improved" across sessions.

**That line states the verification decision, and there are three states, not two.** ① Name the verification that ran (rounds and verdicts). ② When you judged the change non-normative and ran none, say you skipped it **and what made it non-normative**. ③ When the change was normative and verification **could not run**, write the bracketed marker `[검증 불가]` with the reason and what you tried. **The brackets are load-bearing**: the bare words are a substring of 검증 불가능한, which ordinary log prose already contains, so a bare-string count reports occurrences that never happened (2026-08-03). ③ is not a softer ②: the change keeps every obligation a verified one has, and the record says the round is owed, not settled. Reason for ③: a session that cannot dispatch subagents, with only two branches on offer, says nothing or reaches for "non-normative" — the wording that makes the omission look legitimate (`22ad409`). The line also makes a legitimate exemption distinguishable from a silent skip (2026-07-29). **This records the judgment; it does not authorize it** — a change that shifts an obligation, threshold, exemption, scope, or firing condition is normative whatever the line claims.
- **Reopening an applied queue item (any site, any scenario)**: when a later independent review finds drift, partial application, or a reversion in an item marked `적용됨`, revert its status in `_workspace/harness-updates.md` to `대기` and, in the same edit, append a `[개선]` or `[발견]` line to `_workspace/harness-ops-log.md` saying why. Otherwise the log still reads as settled, the next review rediscovers the gap, and a repeating close→reopen cycle cannot surface as a repeated failure. The ops log is an application history, not a second queue — status lives in `harness-updates.md`, only the reason goes in the log. **This holds wherever the reopen is decided, including a site that never runs the pending-queue scenario.**
- **Dispatching harness edits**: an implementer dispatched to edit harness assets (anything this skill changes, root or `.agents/projects/**`) always carries `[precision-edit]` in its prompt and takes the model of REGISTRY.md's 「등급 모델」 `precision-edit` line when one exists (ADR 073). Harness assets are one case of the precision-edit criterion, defined once in `orchestrate` 「Precision edits」. Reason: in harness text one clause's scope decides the outcome, and the standard-model rework rounds cost more than the tokens saved.
- **Autonomy owner (improvement mode)**: this session applies root §13-0 because harness work bypasses orchestrate. Investigate assumptions, sibling-clause collisions, and verification availability; adopt reasonable reversible in-scope provisional decisions without preference questions; isolate unknown facts where possible instead of inventing them; record consequential choices, reasons, effects, and how to change them in the completion report and ops log; ask only at §13-0 boundaries, pausing only dependent work. A verification limitation is reported under the ops-log states above; do not invent an exemption or ask routine permission to run authorized review. Creation and carry-in use the same question boundary while preserving their information and safety requirements.
- **Install-site profile gate (mandatory before modifying any tracked harness file — root §5)**: check the install-site profile in REGISTRY.md. If **corporate**, modify no tracked file; record the intended change in `_workspace/harness-updates.md` as a `대기` item under `## YYYY-MM-DD title` (status 대기/적용됨 / target files / change content / rationale — detailed enough to apply as-is on the personal machine, ADR 012). If unrecorded, confirm with the user, record it in REGISTRY.md, then proceed (remote PR sessions count as personal). Untracked areas (`.agents/projects/`, REGISTRY.md, `_workspace/`) may be modified regardless of profile.
- **New-creation mode**: procedure below.

## Clarification boundary

Apply root §13-0: read available project documents first, choose reasonable reversible in-scope provisional answers, isolate unknown facts where possible instead of inventing them, report consequential decisions after completion; ask only at the root rule's boundaries, batching independent necessary questions. An unspecified stack or document format is not an automatic interview. Never infer related projects from guesses (root §1).

## New-project creation scenario ("프로젝트 새로 만들어줘")

1. Investigate the goal and scope; clarify only under root §13-0
2. Create directory & basic scaffolding → **see `references/scaffold.md`**
3. Create the harness (see "Deliverable requirements" below)
4. **Do not create skills/agents (deferred creation — root §12)**: initial deliverables are documents only (AGENTS.md, adr/). Recurring-procedure candidates (the interview's "expected recurring tasks", stack build/test/deploy — see the candidate table in `references/scaffold.md`) are **only recorded in the sub AGENTS.md "skill candidates" section**; creation happens solely via the scenario below. Reason: pre-made skills diverge from use and get bypassed.
5. **Add a new row to the project registry in root REGISTRY.md** — role based on document/interview observation; related projects start as "미기록" (unrecorded — updated through real-work observation, root AGENTS.md §1)
6. Update the REGISTRY.md change history

Also update the registry on project **deletion/move** — a stale registry skews all routing.

## Sub skill/agent creation scenario (deferred creation — the only creation path)

Trigger: **when a recurring task is observed, or a procedure/role appears mid-work that seems worth registering as a skill/agent**. Procedure:

1. Judge the candidate (root §13-0) — create only on an observed need, never speculatively; the sub AGENTS.md "skill candidates" section is first priority.
2. On a positive decision, create at **`.agents/projects/<name>/skills/<skill>/SKILL.md`** or **`.agents/projects/<name>/agents/<agent>.md`** — `.agents/projects/` is untracked, so it never enters git. Format is identical to root (the "skill common rules" below in full, agent-rules.md 10 sections).
3. **List the skills/agents and their paths in the sub AGENTS.md** — the CLI does not auto-discover this location, so routing through the sub AGENTS.md is the only path that loads them. Put the actual commands in the body (a skill without commands is worse than none).
4. Promote to root `.agents/skills/` (tracked) only skills that generalize across projects/install sites (after removing project-specific content).

## Project carry-in scenario ("사내에서 그 프로젝트 가져와줘")

> **“Carry-in/반입” here means bringing a project *into this harness*** — a different concept from transferring that project's output to a deployment site (`공용`/`배포처`, ADR 036). Never introduce `반입`·`사내` vocabulary or `docs/carry-in.md` into a product repository; that surface uses `docs/site-setup.md`, `docs/ownership.md`, and `공용`/`배포처`.

**Fires on the importing machine's own signals, never on the export-side section.** The 「배포처 이관 경계」 section is written by an export-side question (`harness-install` step 5: **which side is the install site** — `공용` / `배포처` / `이관 없음`). At the importing site the answer is `배포처`, which does not write that section, so its absence is legitimate and gating on it would make this scenario unreachable where it runs. **That answer puts 이관 = `배포처` on the rows here**, keeping the §7 clause 2 stop armed while sub-harnesses are in transit; taking `이관 없음` instead writes `로컬` on every row and switches that stop off on the one machine it exists for. Fire on any of: the user asks to bring a project over; a project directory exists whose registry row records a harness — or 하네스 유무 `미확인` with 이관 not `로컬` — that is **not present on this machine** (both limbs of the §7 routing stop); or an incoming `.agents/projects/<name>/` arrives with no matching registry row, or with a row whose 하네스 유무 is `미확인` (the arrival resolves that state).

**On firing, read `references/carry-in.md` first** — the interview (ⓐ does a sub-harness exist on the other machine; ⓑ does the corporate remote exist, at what URL), steps 1-5 (remote wiring with the `DISABLED` push guard, hand copy, registry row, boundary-section check, wrap-up) and their stop conditions. Standing rules throughout: never infer the sub-harness's absence (record `미확인`, and the project stays under the §7 clause 2 stop); never wire an unconfirmed remote URL; never put the harness file in the project repository; no automated channel between the sides (ADR 006).

## Pending-queue application scenario (personal install site — "하네스 업데이트 적용해줘")

Applies improvement items carried over from a corporate install site on a personal one. Trigger: the user supplies queue content (paste/file copy), or `대기` (pending) items are found in `_workspace/harness-updates.md`. **On firing, read `references/pending-queue.md`** (steps 1-4). Standing constraints: the profile must be **personal** (corporate cannot run this scenario — items stay queued); a diverged target is translated to the current structure by the safest intent-preserving choice and the fork reported, not applied verbatim; `적용됨` status is set on application; reversing it follows the reopening bullet in improvement mode above.


## Deliverable requirements (must be included in a new harness)

- **Root harness only**: `CLAUDE.md` has first-line **`@AGENTS.md`** import (always-on injection of the full single source — ADR 021) + Claude-only **always-on anchors** (`## Harness: {domain}` section + **output language** + **routing summary** (skill names such as orchestrate) + **skill priority**). **No change-history table in CLAUDE.md** (root history lives in `docs/harness-changelog.md`). Do not copy full rules into CLAUDE.md — one-line anchors only (root §11). **Do not create CLAUDE.md for sub-projects** — no session starts at that path, so it is a dead file (root §12).
- **When installing the root harness on a new workspace**: always create `REGISTRY.md` (install-site-specific project registry — untracked by git). Follow the `harness-install` skill. Never create one for sub-project harnesses.
- First line of sub-project `AGENTS.md` states inheritance from the root AGENTS.md, and it has a change-history table at the bottom (initial 1 row). **Root AGENTS.md keeps its change history in `docs/harness-changelog.md`** (ADR 021 — it is always-on injected via `@AGENTS.md`).
- **Root harness only**: shared directories `.agents/agents/`, `.agents/skills/` + `.claude/agents`, `.claude/skills` symlinks. If symlinks are impossible in the environment, substitute a sync script and record it in an ADR.
- **Sub-project harnesses use central management (root §12, ADR 006/007)**: create the original and only copy at root `.agents/projects/<name>/` — `AGENTS.md` (including a "skill candidates" section), `adr/`, and lazily created `skills/`/`agents/`. `<name>` must match the REGISTRY.md row. **Never place harness files in `project/<name>/` or its git repository** (including symlinks/copies) — routing (REGISTRY.md → read the original) makes the connection. `.agents/projects/` is install-site data, untracked.
- **Sub-project skills/agents are lazily created** — the "sub skill/agent creation scenario" above is the only path; no initial creation. A needed hook goes only in root `.claude/settings.json` as a path-branching hook.
- **Agent/skill files must be created in the `.agents/` originals — `.claude/` is a symlink, so never create directly under it.** When a root agent is created/renamed/retired, synchronize the thin `.codex/agents/<name>.toml` adapter in the same change (only preload the full Markdown, no duplicated role body, ADR 027); a replaced symlink or drifted adapter leaves the two CLIs seeing different roles (root §11).
- orchestrate integration: state that implementation/multi-step work passes root orchestrate's team-necessity judgment (Phase 0-1), and multi-project/team work forms teams via orchestrate (ADR 010).
- ADR directory (NNN-title.md on structural decisions): root harness → `docs/adr/`, sub-projects → `.agents/projects/<name>/adr/`.
- **Document map (MOC) sync (root harness only)**: when an ADR, spec (`docs/specs/`), or proposal (`docs/proposals/`) is created at root or changes state (superseded/implemented/rejected), **update its row in the `docs/README.md` index in the same commit** (root §6) — an index out of sync with reality loses trust as a navigation basis.
- **Asset catalog sync (root harness only — repeated-omission spot)**: when a skill/agent is **created, renamed, or retired** under root `.agents/skills/`/`.agents/agents/`, **update its catalog view (`.agents/skills/README.ko.md` / `.agents/agents/README.ko.md`) in the same commit** — the per-asset list lives there; root `README.md` carries only a path table, the standard-role count ("표준 역할 N종") and links to those catalogs, so touch it only when that count or a catalog path changes. Repeatedly missed. The MOC above (`docs/README.md`) is the ADR/spec/proposal index and **the catalogs are the skill/agent lists — separate files**; updating only one leaves the other stale. Sub-project skills/agents update **the list in the sub AGENTS.md** (§12), not the root catalogs.
- When creating an agent, follow **the 10-section template in `references/agent-rules.md`**.
- When creating a skill, follow the "Skill common rules" below.
- When pattern selection is needed, see **the flowchart in `references/patterns.md`**.

## Conditional details (read only when needed)

- **k8s/infra project** → see `references/k8s.md`
- **New-project scaffolding** → see `references/scaffold.md`
- **Creating an agent definition** → see `references/agent-rules.md`
- **Project carry-in firing** → `references/carry-in.md` · **Pending-queue firing** → `references/pending-queue.md`
- **Choosing an orchestration pattern** → see `references/patterns.md`

## Skill common rules (apply to every skill in this workspace)

1. **Frontmatter**. Begin SKILL.md on line 1 with YAML `---`, a `name` matching its directory, a single-line `description`, and closing `---`. Discovery uses the frontmatter description alone. Double-quote the whole value for YAML special characters such as quotes or `: `. Immediately after creation check both delimiters and description with `head -6` and leave margin below the CLI limit of ~1024 bytes (`grep -m1 '^description:' SKILL.md | wc -c`, Korean characters generally use three bytes).
2. **Description**. Keep English verbs, explicit triggers, `Re-run:` keywords including Korean user phrases and `Not for …` boundaries with adjacent skills. Boundaries prevent misrouting. Put mechanics, examples and rationale in the body. After any edit verify the individual limit and integrity R19's 9,000-byte aggregate discovery budget. Compact existing duplication in the same change if needed.
3. **Progressive disclosure**. Keep SKILL.md within 500 lines. Use metadata, body and conditional `references/` so rare details do not bury common rules.
4. **Why first**. Explain each rule so readers can resolve edge cases.
5. **With/without**. End the skill with metrics comparing use and non-use.
6. **Activation**. Report at creation that skill changes take effect next session (startup load). For immediate use open a new session or invoke `/skill-name`.
7. **Pressure tests (ADR 022)**. For new or revised behavioral disciplines (gates, prohibitions, forced procedures), first observe an actual subagent violation under pressure without the skill. Address its rationalizations, replay the same case to confirm compliance, and close and retest new loopholes. Static checklists alone miss these. Exclude purely procedural references, commands and templates.
8. **Clause collisions**. Before adding to an existing nonempty block or revising its meaning, enumerate its clauses, all pointers (including agent definitions, CLAUDE anchors and Korean views), and every authority on the governing axis. Search by the axis itself (role, profile, gate, step, column) using plain `grep`, including ignored paths like REGISTRY.md. Searching the block or using `git grep` alone misses independent rules. Merge competing claims, partition their scopes or defer to the existing authority. For each clause name possible contradictions and cases satisfying and violating it. Reject unfalsifiable conditions and exemptions that defeat the rule. Excludes new files, deletions and wording-only polish. Any shift in obligations, thresholds, exemptions, scope or triggers counts as a meaning change.
9. **Claim provenance**. For every new or revised checkable claim about anything outside the edited file, including assertions implicit in commands and prescriptions, name evidence in the change record (history, commit message or proposal), not inline. Cite a command actually run or path and section actually read. Under §3 omit restricted identifiers and report what the check settled. Unsupported claims cannot ship. A reason under rule 4 does not establish truth.
10. **English first (ADR 030)**. Author model-loaded harness files in English by default for input cost. On creation, rename or retirement update affected Korean views (`.agents/agents/README.ko.md`, `.agents/skills/README.ko.md`, `AGENTS.ko.md`) in the same commit to preserve routing.
11. **Record coverage**. Before commit compare the history 대상 column and any ADR 영향 list with every changed path across all rounds. Use `git status --porcelain` before commit or `git diff --name-only <base>..HEAD` afterwards. Add gitignored edits by hand (REGISTRY.md, `.agents/projects/**`), since neither command lists them. A record can omit only itself, and only if it is not the subject of the change.
12. **Fix completeness**. For reviewer must-fixes and multi-site retirement or replacement of a term, label or predicate, enumerate sites first. Check each by opening it or grepping the predicate before claiming completion, committing or requesting delta review. Account for unchanged sites. Expect multiple sites even if a report names one symptom. For retirement/replacement, regardless of how the claim is phrased, write these lists before sweeping:
    - Retired forms including singular/plural, Korean/English, hyphen and spacing variants and compounds. Scope zero-hit claims to the forms checked.
    - Surfaces including Korean views, ADRs, tables, change records, gitignored harnesses and registry, generators, runtime strings and their tests. A missed generator recreates retired text.
    - For homographs, preserved forms too. Classify every hit as retired or preserved in both directions, including collisions introduced by the replacement.
13. **Rebuttals**. Test any disputed finding (including integrity results) against the reviewed state. Use `git show <commit>:<path>` for a commit or the finding's quoted file:line evidence for a working tree. A later edit can hide the original defect. Without either source keep it unresolved. A rebuttal supported by that state stands.
14. **Record accuracy**. While writing a record, regenerate every figure and enumeration after the latest edit. Compare both counts and listed items to fresh command output rather than earlier reports. When the row would match, rerun after saving. Exclude the entire record file (sibling rows may match), state the exclusion and pin figures to an immutable object ID (`git grep <pattern> <commit> -- <paths>`). Date unpinnable ignored data and mark it state-dependent. For claims about another document's meaning, open and read every relevant sentence. Mark unverifiable statements in the record itself with the attempted path.
15. **Justifying cases**. At draft time for any new or changed firing condition (including new files, scripts, hooks and nonblocking duties to act or record), enumerate every cited occurrence. Run the condition or inspect each case against it. Require at least one measured failure on the governed surface. Record the cited cases and both results in the change record. If a cited case misses, repair the condition instead of altering the list. Pure reference or description imposing no obligation is exempt. This catches mis-keyed checks before they cost a review round.

Apply rules 8, 9 and 15 before independent review and commit. These checks never replace independent review.

## Completion checklist (self-verification after create/improve)

- [ ] **Root harness only**: CLAUDE.md has the first-line **`@AGENTS.md`** import + `## Harness: {domain}` section + always-on anchors (output language, routing skill names, priority); sub-projects have no CLAUDE.md
- [ ] **Change history:** sub-project AGENTS.md has the bottom table (initial 1 row); **root's is in `docs/harness-changelog.md`** (ADR 021 — pointer only in CLAUDE.md/root AGENTS.md)
- [ ] Orchestrator description includes re-run keywords
- [ ] Orchestrator's initial Phase has `_workspace/` detection logic
- [ ] Every agent definition has a "re-invocation guide" section
- [ ] **Root agents:** `.agents/agents/*.md` and `.codex/agents/*.toml` stem sets, `name`, `description` match 1:1; TOML preloads the corresponding full Markdown and pins no model/sandbox (ADR 027)
- [ ] **Root harness only**: `.claude/agents`, `.claude/skills` point at the shared directories (symlink verification)
- [ ] **Sub-project only**: the original lives at root `.agents/projects/<name>/`; `project/<name>/` and its git repository hold no harness files; REGISTRY.md has a row with the same name
- [ ] **Sub-project with 이관 = `배포처`**: the sub AGENTS.md carries the "where the work belongs" section, and since transfer is manual (`references/carry-in.md` step 2), **the report says the other machine's copy is behind and names the file** — an untold change never arrives
- [ ] **Sub-project only**: no initial skills/agents created (deferred creation); sub AGENTS.md has a "skill candidates" section; any lazily created skills/agents live in `.agents/projects/<name>/skills/`/`agents/` and are listed with paths in the sub AGENTS.md
- [ ] **Root harness only**: REGISTRY.md has the project registry table (row added for a new project). Sub-project harnesses hold no registry (root-single principle)
- [ ] **Root harness only**: if root skills/agents were created/renamed/retired, the catalog rows in `.agents/skills/README.ko.md`/`.agents/agents/README.ko.md` were updated in the same commit, and root `README.md`'s standard-role count and catalog links still match (separate from the `docs/README.md` MOC)
- [ ] **English-first (ADR 030)**: new/renamed/retired assets authored in English; affected Korean views (`.agents/agents/README.ko.md`, `.agents/skills/README.ko.md`, `AGENTS.ko.md`) updated in the same commit
- [ ] Destructive-work user-confirmation guardrail exists in root AGENTS.md
- [ ] Every SKILL.md is within 500 lines and has with/without metrics at the bottom
- [ ] Every SKILL.md frontmatter starts at line 1 with `---`, has `name` (matching directory) and `description`, valid YAML (double-quoted if special characters) — `head -6`
- [ ] ADR exists (001 for initial setup)
- [ ] `_workspace/` is in gitignore, and harness files are not
- [ ] **Change record checked (rules 11·14)**: the 대상 column was compared against `git status --porcelain` / `git diff --name-only` **plus the gitignored paths added by hand** and the ADR's 「영향」 list when present; every figure and enumeration in 사유 is the output of a command run while writing the row (re-run after saving whenever the row itself would match it); every characterization of another document was settled by **opening** it, not by `grep`
- [ ] **New or revised firing condition drafted (rules 8·9·15)**: clause-collision pre-check done, evidence named for every checkable claim about anything outside the edited file, each justifying case run against the drafted condition, and the governed surface confirmed to carry at least one measured failure — both results recorded

## with / without

| Metric | Without this skill | With this skill |
|---|---|---|
| Structural consistency | Different harness structure per project, broken routing | Every project shares the same skeleton |
| Registry | Registration missed after project creation → routing impossible | Registry update built into the creation procedure |
| Verification | Build and done | Completion judged by the 20-item checklist |
