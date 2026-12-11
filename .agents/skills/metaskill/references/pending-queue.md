# Pending-queue application procedure (personal install site)

Read when the pending-queue scenario in SKILL.md fires.

1. Confirm the profile is **personal** (corporate cannot run this scenario — items stay in the queue).
2. Review each item's target files/change content and apply. If the file has diverged since recording (already applied, target section changed), do not apply verbatim; translate the intent to the current structure using the safest intent-preserving choice and report the fork. Ask only when §3 or data-loss confirmation is required (§13-0).
3. Finish per the usual rules: update the file's change history, ADR for structural decisions, commit & push (§5), append an `[개선]` item to the ops log (`harness-ops-log.md`).
4. Update applied items' status to `적용됨` (applied, + application date) — the queue becomes history and prevents double application. Reversing that transition (reopen to `대기` plus the same-edit ops-log line) is governed by the **reopening bullet in SKILL.md improvement mode** — the single source; it holds at any site.
