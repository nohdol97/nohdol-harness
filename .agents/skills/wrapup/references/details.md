# wrapup — Rationale & Edge Notes

> Loaded **on demand** for rationale behind step 6 fast-forward limits and the `with / without` summary. Core procedure lives in `../SKILL.md` (ADR 075).

## Step 6 (`merge --ff-only`) known gaps

This reduces stale reads on touched `project/<name>/` checkouts but does **not** eliminate them:

1. **PR merged after wrap-up**: caught at the next wrap-up.
2. **Sessions that never invoke `/wrapup`**: slash-only by design, so checkouts stay as they were.
3. **Untouched projects**: made stale by merges elsewhere; read-only dispatches must still include `fetch origin` in their prompt.

**Why no dirty-tree pre-gate**: measured (git 2.39.5), `merge --ff-only` exits 128 on divergence, succeeds leaving unrelated dirty files intact, and aborts safely if an incoming update would overwrite a dirty file. Always confirm the branch is `main` first (`symbolic-ref --short HEAD`) so a parked feature branch is not silently fast-forwarded.

## with / without

| Metric | Without this skill | With this skill |
|---|---|---|
| Pre-clear wrap-up | Missed until context is gone | Gate right before `/clear` forces save decision |
| Improvement signals | Evaporate at clear | Recorded immediately while context is fresh |
| Save target | Re-asked every time | Auto-judged by scope (ambiguous → local `carryover`) |
| Worktrees | Invisible to root `git status` | Enumerated via `git worktree list`, cleaned via `branch-workflow` |
| Checkouts | Stay stale indefinitely | Touched `main` checkouts fast-forwarded safely |
