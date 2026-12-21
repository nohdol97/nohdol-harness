---
name: wrapup
description: "Wrap up before clearing: route durable work to work-tracker or carryover, and capture real improvement signals/lessons. Slash-invoked only; guides but cannot run /clear. Not for mid-session logging, auto-applying harness edits, or periodic review. Re-run: wrapup, 마무리, 세션 마무리, clear 전 정리, 세션 회고."
---

# wrapup — Session Wrap-up Before `/clear`

Thin slash-only (`/wrapup`) orchestrator placed before `/clear`. Delegates saving to `work-tracker`/`carryover`, cleanup to `branch-workflow`, and harness edits to `metaskill` (never duplicates their logic).

**Core constraints**: (1) **Cannot auto-clear** — guide the user to type `/clear`. (2) **Cannot auto-apply improvements** — capture, record, and recommend only; application happens later via `metaskill` under §13-0.

## Procedure

### 1. Sweep session work
- Check `git status` / `git diff --stat` at root. For each touched subproject, enumerate worktrees via `git -C project/<name> worktree list` (never glob — slash branches nest) and check status at each worktree path.
- Collect decisions made, done/unfinished items, and blockers. Show a short **Korean** summary.

### 2. Capture improvement signals (only if any exist)
- Check for harness defects/bypasses, first-occurrence recurrence-prevention lessons (§8), and sub-project skill/rule gaps (§12).
- None → emit one line `"이번 세션 개선 신호 없음"` and continue.
- Found → record lessons immediately to shared memory (`~/.claude/projects/<slug>/memory/`, slug = root path non-alnum→`-`, index line names triggering situation — never in repo). For harness/project changes, record signal + recommended action (`metaskill` next session); do not edit here.

### 3. Auto-judge save target (announce in one line)
| Verdict | Condition |
|---|---|
| **Nothing to leave** | All committed/pushed, no unfinished cross-session work (still run steps 5–6!) |
| **carryover** | Local same-machine handoff memo (gitignored, reversible) — **default when ambiguous** |
| **work-tracker** | Multi-PR/multi-day epic or cross-machine tracking (§14 criterion) |
| **Both** | Split cleanly — never duplicate identical content in both |

### 4. Delegate per verdict
Invoke `carryover` (save mode) and/or `work-tracker` (register mode); wait for completion before step 5.

### 5. Sweep subproject worktrees (delegate to `branch-workflow`)
Run `branch-workflow` 「Worktree cleanup」 on each worktree of this session's projects (never remove primary `project/<name>/` checkout used by Pi option; do not restate cleanup checks here). Report survivors with reasons; stay silent if no worktrees exist.

### 6. Fast-forward touched project checkouts (on `main` only)
For each touched project, check `git -C project/<name> symbolic-ref --short HEAD` equals `main` (skip otherwise / detached HEAD), then run:
```bash
git -C project/<name> fetch origin
git -C project/<name> merge --ff-only origin/main
```
Report one line per project (advanced hashes, already current, or skipped + reason). Never plain `merge` or `reset --hard`. Known gaps & rationale: `references/details.md`.

### 7. Guide `/clear` + copyable resume prompt (Korean)
Guide the user to run `/clear`, then output the verbatim prompt block matching what was saved (none if nothing left):
- **carryover**: `/carryover 재개 — <주제슬러그> 노트. 첫 행동: <노트 "In progress · Next" 첫 항목 한 줄>`
- **work-tracker**: `이어서 하자 — #<이슈번호> <이슈 제목>. 첫 행동: <진행 로그 "다음" 항목 한 줄>`
- **Both**: show both ordered by priority with a one-line rationale.

## `work-tracker` vs `carryover` boundary
| | `work-tracker` | `carryover` |
|---|---|---|
| Store | GitHub Issues / `docs/backlog.md` (tracked, cross-machine) | `_workspace/carryover/` (gitignored, local only) |
| Target | Formal multi-PR/multi-day epics | Light next-session handoff memo |
