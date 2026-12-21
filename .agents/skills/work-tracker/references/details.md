# work-tracker — Rationale, Lint Exit Codes & T0 Notes

> Loaded **on demand** for `.agents/native/bin/harness epic-body` exit codes, checkpoint formatting rationale, or measured background. Primary flows and templates live in `../SKILL.md` (ADR 075).

## `.agents/native/bin/harness epic-body` commands & exit codes

- `create <owner/repo> --title <제목> <absolute body file>`: creates a new epic with `--label epic`, linting via the relay dashboard's parser (`scripts/epic-lint.ts`).
- `set <owner/repo>#<n> --base <absolute base file> <absolute body file>`: rewrites an epic body using the saved live body as baseline so only newly introduced issues block and peer ticks cannot be silently undone.
- `tick <owner/repo>#<n> <T-id> [--pr <N>]`: checks one completed task box (exit 0 also covers already ticked).
- **Exit codes**:
  - `65`: nothing written — lint reported unparseable/blocked lines (bad task ID outside `T<n>`/`T<n><a>`, non-task `선행:` item, missing dependency, self-dep/cycle, missing checkbox, duplicate ID, missing `## 태스크`, non-`T0` scaffold, or `tick` mismatch). Fix and re-run.
  - `64`: CLI usage error.
  - `75`: live body moved concurrently — re-fetch live body, reapply edit, re-run.
  - `69` (`set`/`create` only): lint did not run (e.g., dashboard `node_modules` missing). Only then fall back to manual `gh issue create --label epic` / `gh issue edit --body-file` using exact grammar `- [ ] T<n> <제목> (C<k> · 선행: T0[, …]) — <메모>`, re-reading live body right before edit, and disclose that lint did not run.

## Registration → T0 rationale & exceptions

- Code epic registration runs straight into T0 in the same run (do not stop at issue creation with `다음 = T0`).
- Stop at issue creation **only** when:
  1. User explicitly scoped the request to registration only (`등록만`, `T0는 나중에`, `이슈로 남겨`, `나중에 할 버그로 등록`).
  2. The epic is waived (`references/test-scaffold.md` §7).
  3. A retained stop applies (§13-0 ask, §3/data-loss confirmation, permission, §7-2 missing harness, user stop).
  4. It is a session-boundary handoff (`wrapup` step 4, context rotation) or a follow-up issue filed as a by-product of another task.

## Asynchronous review checkpoints rationale

- Measured 2026-12-05 (malmun #27): recording user plan/stage checkpoints as `사용자 확인` gates caused every successor session to stall for approval though told to continue autonomously.
- Write them as ordinary report tasks (e.g., `T4r 4단계 실행 확인 보고 (C416 · 선행: T0, T4a, T4b) — 비동기: 보고 후 다음 태스크로`) with the note **outside** parentheses. Without `선행:`, the dashboard parser flags `candidate: true` and launches them prematurely.

## Observed background

- Measured 2026-12-15: 91 open issues across `malmun` (7) and `PKI` (84) lacked the `epic` label and were invisible to the relay dashboard.
- Measured 2026-12-05/06: hand-edited epic bodies caused 4 unparseable tasks across 11 open epics, a `T0a` scaffold blocking downstream tasks, and a renamed `## 작업 목록` heading returning 0 tasks.

## with / without

| Metric | Without this skill | With this skill |
|---|---|---|
| Session boundary | State lost in context | Immediate resume from progress-log comment |
| State location | Session-local | Project repository (GitHub Issues / `docs/backlog.md`) |
| Completion consistency | Work done, issue left open | PR `Closes #N` closes both together |
| Noise | Issue graveyard | Multi-session work only |
| Test contract | Late per-task tests | T0 failing scaffold merged first |
