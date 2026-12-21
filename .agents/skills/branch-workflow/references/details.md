# branch-workflow — Edge Procedures & Rationale

> Loaded **on demand** for Windows CRLF worktrees, venv/dependency bootstrap notes, and observed rationale. Standard start/finish/merge/cleanup procedures live in `../SKILL.md` (ADR 075).

## Windows `core.autocrlf = true` worktrees

When `git -C project/<name> config --get core.autocrlf` is `true`, a plain `worktree add` writes CRLF across text files while LF-enforcing linters fail (observed 2026-11-27 on a corporate Windows host: Prettier failed on 1,131 files). Create unchecked out, scope LF settings to that worktree, then check out:

```bash
git -C project/<name> config extensions.worktreeConfig true &&
git -C project/<name> worktree add --no-checkout "$worktree" -b <type>/<description> --no-track origin/main &&
git -C "$worktree" config --worktree core.autocrlf false &&
git -C "$worktree" config --worktree core.eol lf &&
git -C "$worktree" checkout -f HEAD -- .
test "$(git -C "$worktree" rev-parse --show-toplevel)" = "$worktree"
! git -C "$worktree" ls-files --eol | grep -q 'w/crlf'
```

To repair a worktree already checked out as CRLF (check clean status **before** changing settings, drop index first):

```bash
test -n "$worktree" && test "$(git -C "$worktree" rev-parse --show-toplevel)" = "$worktree" &&
test -z "$(git -C "$worktree" status --porcelain)" &&
git -C project/<name> config extensions.worktreeConfig true &&
git -C "$worktree" config --worktree core.autocrlf false &&
git -C "$worktree" config --worktree core.eol lf &&
git -C "$worktree" rm -r -q --cached . &&
git -C "$worktree" reset -q --hard HEAD
```

## Dependency directory bootstrap (`.venv` / `node_modules`)

- A fresh worktree shares git objects, not untracked build state (`.venv`, `node_modules`). Measured 2026-08-05: six registered projects carry a 7–27MB `.venv` taking ~8–12s to recreate.
- Run the project `AGENTS.md` bootstrap command before running tests in the new worktree, and include that command in any dispatch prompt running tests there.
- **Never symlink or copy `.venv` from the main checkout**: editable installs (`pip install -e`) resolve differently depending on invocation (`.venv/bin/python -m pytest` vs `.venv/bin/pytest`), risking a green run against the wrong tree.

## Additional rationale

- `--no-track` prevents `git status` from marking the branch "behind `origin/main`" and suggesting a main-into-branch pull (measured 2026-07-29).
- `--repo` on `gh` commands is mandatory because cwd stays at the harness root; omitting it resolves to the root harness repo (measured 2026-07-29).
- Fast-forwarding local `main` before `branch -d` prevents merged no-upstream branches from reading as unmerged (measured 2026-11-25: PKI `main` 518 behind with 135 merged local branches).
- Never use `worktree remove --force` or `branch -D` automatically — `-D` can discard commits added after the PR merge.
- Harness `isolation: worktree` and bisect scratch worktrees live only for one dispatch and are not managed by `branch-workflow` cleanup.

## with / without

| Metric | Without this skill | With this skill |
|---|---|---|
| Starting point | Stale branch → conflicts | Structurally branched from `origin/main` |
| Main checkout | Shared tree switched across branches | `project/<name>/` untouched; one branch per worktree |
| Finished branches | Merged dirs accumulate | Removed only after measured merge + non-force guard |
| Conflict timing | Discovered at merge time | Pre-resolved via rebase before PR |
| Review record | Lost on local merge | Preserved per PR |
| Final gate | Unreviewed merge or waiting on person | Owning session merges only behind independent PASS + required tests (§3 & branch protection kept) |
