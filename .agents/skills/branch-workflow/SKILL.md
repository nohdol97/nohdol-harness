---
name: branch-workflow
description: "Start and finish subproject feature branches: sync main, branch, rebase, push, PR, and gated merge. Use for 작업 시작, 브랜치, PR 생성, 머지 준비, ship, push to main. Subprojects only; never --auto/--admin; never push directly to main. Re-run: branch, PR, rebase, 브랜치, 작업 시작."
---

# branch-workflow — subproject branch & PR workflow

**Scope**: independent subproject repositories only. Root harness commits straight to `main` (root AGENTS.md §5). Both install profiles use dedicated feature worktrees (ADR 052), with the **Pi runtime exception** below (root §11, ADR 053).

### Pi checkout option

Only an identified Pi session may replace the dedicated-feature-worktree start with this option. The orchestrate gate still comes first. Choose one execution directory and report its absolute path and feature branch; keep the session cwd at the harness root.

Before switching a shared checkout, inspect `git -C <checkout> status --porcelain`, `git -C <checkout> branch --show-current`, and `git -C <checkout> worktree list`. Do not stash, reset, or force-switch a dirty or busy checkout. For a clean checkout exclusively available to this task:

```bash
git -C <checkout> fetch origin &&
git -C <checkout> switch --no-track -c <type>/<description> origin/main
```

Continue only if both succeed and `branch --show-current` reports the intended feature branch. Local-only repos skip fetch and use local `main`. Existing tasks preserve their branch/path. Pass the absolute path to every subagent; recheck branch before edits/commits; never remove `project/<name>/` with `git worktree remove`. Tests, rebase, push, PR evidence, and Session merge gate stay mandatory; parallel writers must be isolated or serialized.

## Start procedure (first step of every subproject task)

> Run `orchestrate` Phase 0-1 and in-flight survey (0-2 item 7) **first**. File-changing work gets a worktree; read-only diagnosis stays in `project/<name>/` (treat it as possibly stale — `fetch` and read `origin/main` when current state matters). Keep session cwd at root and address the worktree by **absolute path** (`git -C <worktree>`).

1. **Create the worktree** from harness root:
   ```bash
   root="$(pwd -P)"
   test -f "$root/REGISTRY.md" && test -f "$root/.agents/skills/branch-workflow/SKILL.md" || { echo "Run from the harness root" >&2; exit 1; }
   worktree="$root/project/.worktrees/<name>/<type>/<description>"
   git -C project/<name> fetch origin
   git -C project/<name> worktree add "$worktree" \
       -b <type>/<description> --no-track origin/main
   test "$(git -C "$worktree" rev-parse --show-toplevel)" = "$worktree"
   ```
   - `--no-track` is required (avoids tracking `origin/main`). Resuming an existing branch: drop `-b` and `--no-track`. Local-only repo: branch from local `main`. Fetch failure: stop and report.
   - Windows `core.autocrlf = true`: follow `references/details.md` 「Windows `core.autocrlf = true` worktrees」.
   - Gate: if the final `test` fails, stop before editing and preserve the misplaced worktree.
2. **Dirty `project/<name>/` does not block start** (nothing moves there); report leftover changes in one line.
3. **Bootstrap untracked deps (`.venv`, `node_modules`)** before running tests using the project `AGENTS.md` command (never symlink/copy `.venv` across trees — `references/details.md`). Include the bootstrap step and absolute worktree path in subagent dispatch prompts.
   - Assign one bootstrap owner per checkout. Reuse a successful setup only in the same worktree after verifying the environment, toolchain, manifests, lockfiles and project-specific inputs remain valid. Reinstall if uncertain or required by project rules. Keep package-manager and build caches under project defaults. Never share mutable install trees or skip required tests on a cache hit.
4. Implement at `<worktree>` using Conventional Commits + project scope, keeping spec → failing test order (root §13).

## Finish procedure (on task completion)

Run steps 1–3 at `<worktree>`:

1. **Verify**: tests and build pass before opening a PR.
2. **Rebase right before PR**: `git -C <worktree> fetch origin` → `git -C <worktree> rebase origin/main`. Resolve conflicts keeping both sides' intent, re-run affected tests, report choices (stop only if one side discards the other).
3. **Push**: `git -C <worktree> push -u origin <branch>`. `--force-with-lease` needs user confirmation (§3); prefer merging `origin/main` instead of rebasing again after push. Never force-push `main`.
4. **Create PR**: `gh pr create --repo <owner/repo>` (derive from `git -C project/<name> remote get-url origin`). Title in commit-convention format; body from `.agents/skills/doc-writer/references/templates.md` #5. Use `Closes #<issue>` for standalone tasks (for epics, only the PR carrying final verification; earlier task PRs use `Refs #<issue>`). Include actual test commands/results, satisfy `diagram` thresholds (`check.py` on scratchpad `.md` when met), and include the mandatory **독립 검증** line (reviewer rounds + verdict, or explicit reason + substitute evidence). Missing diagram/`check.py` failure/absent **독립 검증** line blocks PR creation. Report PR URL.
5. **Merge per Session merge below**, then run Worktree cleanup.

## Session merge (every project, every installation profile — ADR 064)

The owning session merges its own PR without asking (project `AGENTS.md` may tighten). Merge only PRs this session owns (never a peer's):

1. **Independent review**: `reviewer` PASS on the PR's final head, must-fix items applied and delta-reviewed. Host self-review does not count. A PASS carries over only across a conflict-free rebase/merge of `origin/main` whose PR patch is unchanged (`git patch-id --stable` equal before and after; record both ids). Any conflict resolution or new commit needs a delta review. Review could not run → do not merge; leave open and report. Epic task PRs use `team-review` 「Epic scope」.
2. **full suite green** on the tree that merges (root §13-2 run limits; epic tasks run targeted set green instead, full suite only on finishing PR per `orchestrate` `references/test-execution.md` 「Epic tasks」). If `main` moves after final run, rerun per `test-execution.md` (unless project `AGENTS.md` narrows it). Cap exhausted → leave open and report; never loop. No runnable suite → run what `AGENTS.md` names and disclose; nothing verifies → do not merge.
3. **Do not wait for CI.** Check `gh pr checks <N> --repo <owner/repo>` once right before merge. Pending/absent → merge. Failed → inspect log: caused by this change or cause undetermined → fix/investigate; shown unrelated → merge and report.
4. **§3 is not relaxed.** A merge that triggers a production deploy, DB migration run, or IAM/permission change needs the §3 confirmation first (unknown trigger on a deployable project → treat as deploying). Post-merge deploy stays with `release`.
5. **Merge**: `gh pr merge <N> --repo <owner/repo> --merge --match-head-commit <SHA>` (use allowed method if merge commits disabled). **never `--admin`, never `--auto`**, never force, never direct push to `main`. Branch protection, required approvals, or pending required checks are respected: leave open, re-check at task boundary/completion, report; if queued, run `--disable-auto`.
6. **Confirm & tick**: verify `gh pr view <N> --repo <owner/repo> --json state` is `MERGED` and `origin/main` contains it after fetch. When the PR title names an epic and task IDs (`(#55 T8)`, `T1~T3 … (#370)`), run `.agents/native/bin/harness epic-body tick <owner/repo>#<epic> <T-id> --pr <N>` per finished task (skip `Revert` titles and prerequisite-only IDs; exit 0 ok/already ticked, 65 report, 75 retry, 1 report). If ticking leaves only report-only tasks unchecked and no `최종 검증` comment, run epic final verification next.
7. **Clean up in the same turn**: run Worktree cleanup below for this PR's branch plus any other worktree of the project whose PR measures `MERGED`, whose HEAD equals `headRefOid` or is an ancestor of `origin/main`, and whose in-flight survey shows its author stopped. Otherwise keep and report.

**Stop instead of merging** when a precondition fails twice, a live peer holds overlapping files, or the PR touches credentials or migrates user data. A PR left open stops only what depends on it: continue other ready tasks and report open PRs.

## Worktree cleanup (single source — `wrapup` delegates here)

Remove only when **both** hold in order (details & rationale: `references/details.md`):

1. **Merged, measured now** after `git -C project/<name> fetch origin`:
   - Primary: `gh pr view <branch> --repo <owner/repo> --json state,mergedAt` → `state: "MERGED"` (`--repo` is mandatory).
   - Fallback (no `gh`/non-GitHub): `git -C project/<name> branch -r --contains <branch>` checking `origin/main` (squash/rebase look unmerged; empty branch looks merged).
   - **Only primary `gh` `state: "MERGED"` qualifies for unasked cleanup** (root §3 verified cleanup); fallback/local-main paths require one batch confirmation first.
2. **`git worktree remove` succeeds without `--force`** (refusal = unsaved files; keep and report).

```bash
git -C project/<name> worktree remove <abs-path>   # first — worktree holds branch
test "$(git -C project/<name> branch --show-current)" = main &&
  git -C project/<name> merge --ff-only origin/main   # only on main; refusal reported, not forced
git -C project/<name> branch -d <branch>
```

Never run `worktree remove --force` or `branch -D` automatically. If `branch -d` refuses, leave the branch and report. Anything failing either check stays with its reason. Harness `isolation: worktree` and bisect worktrees are separate — never clean them here.

## Edge cases

- Long branch: periodic `git -C <worktree> rebase origin/main` is fine.
- No `gh` / non-GitHub: push and give manual PR guidance; cleanup falls back to `branch -r --contains`.
- Local-only repo: branch off local `main`; merge locally under Session merge 1, 2, 4 (`git merge --no-ff` on clean unoccupied `main`); cleanup checks local `main`.
- Worktree already exists: reuse path from `git -C project/<name> worktree list`.
- Non-git subproject: skill does not apply.
