# Project carry-in procedure (steps, interview, stop conditions)

Read this **as soon as the carry-in scenario fires** (fire conditions are in SKILL.md), before any carry-in action. The sub-harness is untracked, so at carry-in time it does not exist on this machine yet — which is why this lives at root. The repository already exists with its history: generate nothing except the harness side.

**Resolve essential information under root AGENTS.md §13-0.** Before dependent work, investigate and ask only for still-unavailable essentials: ⓐ does a sub-harness for this project exist on the other machine, and how will it arrive; ⓑ does the corporate remote already exist, and at what URL. Neither is knowable from here (step 2), and both are needed before the first irreversible action — step 1 wires a push target, step 2 decides whether any project rules load. Skip whichever the trigger already answered (an arriving `.agents/projects/<name>/` answers ⓐ); look up what is discoverable (`git remote -v` answers ⓑ on a wired repository). **On re-entry to resolve a `미확인` row**, the repository is here and remotes are wired: resume at step 2's copy-in and step 3's name alignment, then steps 4 and 5 — step 4 matters most, since the sub-harness has just arrived unchecked. Apply §13-0 again if later steps uncover unavailable essentials; without a required answer, pause dependent work and continue independent work. **"Not yet — I'll create it and tell you" is an answer**: collect it when the step that creates the thing produces it.

1. **Bring the repository.** The user moves it (clone from the personal remote where the network allows, otherwise an archive) and creates the corporate remote themselves — creating and pushing a repository are externally publishing operations (§3). Wire two remotes by fixed convention: **`origin` = corporate (push target), `upstream` = outside copy (pull only)**. One-way flow keeps the copies from becoming rival originals.

   **Disable the outbound push mechanically** — "pull only" as prose lasts until someone types `git push upstream`:

   ```bash
   git remote set-url --push upstream DISABLED
   ```

   Measured (git 2.39.5): `push` exits 128 (*"'DISABLED' does not appear to be a git repository"*), `fetch`/`pull` still exit 0. It blocks the accident, not an intent. Suggest it; the user runs it.

   **Repoint the branch after renaming, or a bare `git push` hits the block.** `git remote rename origin upstream` rewrites `branch.<name>.remote` too, so the tracking branch follows the *outside* copy even after a corporate `origin` is added, and a plain `git push` exits 128 on the DISABLED URL. It fails safe, but the obvious repair is removing the guard:

   ```bash
   git config branch.<branch>.remote origin   # or: git push -u origin <branch>
   ```

   Measured (git 2.39.5, two remotes wired as above): bare push exits 128 before the fix and 0 after; `git push upstream <branch>` still exits 128 and `git fetch upstream` 0, so the guard is intact.

   **Wire only the URL the interview produced** (ⓑ). Guessing it from a naming convention and probing with `git ls-remote` is acceptable only after asking produced no answer, and the guess must be **stated to the user and confirmed before it becomes `origin`** — a hit proves a repo exists at that URL, not that it is ours. Never wire an unconfirmed guess.
2. **Carry the sub-harness across by hand.** `.agents/projects/<name>/` is untracked with no remote recovery (ADR 005), so neither a clone nor an archive of the *project* contains it — it lives in the *harness* repo, only on the machine that made it. Without this step the session routes into the project with no project rules, silently. **The user copies it by hand** — `AGENTS.md` at minimum, plus `adr/` and any lazily created `skills/`/`agents/`, into the same path here. Create the directory first (`mkdir -p .agents/projects/<name>`).

   **Never infer its absence — that is question ⓐ.** The exporting site's REGISTRY.md is untracked and lives only on the other machine; this session cannot read it, and its own REGISTRY.md's silence is not evidence. **A carry-in never ends with absence assumed** — route every answer, record an unanswered one as unknown: *exists* → hand copy as above; *none over there* → say so and write it here via step 4; *user cannot say* → record `미확인` in the 하네스 유무 column (never `없음` — 확인한 부재 ≠ 확인하지 않음), flag it in the report, and say plainly that **the project stays under the §7 clause 2 stop until the answer arrives** (that clause fires on `미확인` as on a recorded harness: diagnosis stays open, Edit/Write/commit wait). Do not write a sub-harness here to escape the unknown: a guessed original collides with the real one when it lands. Reason: a session guessing "no harness" routes with every project rule and gate silently unloaded — the §3-class state §7 clause 2 exists for, and the one it never catches once absence is recorded (observed 2026-07-27).

   **There is deliberately no automated channel** (ADR 006; 2026-07-26 hosted-mirror attempt withdrawn). A pipe between the two sides carries corporate content outward as readily as inward, and no mechanical guard exists for it as `set-url --push … DISABLED` guards git; a hand copy has no direction problem because a person performs it. **Do not "fix" this by putting the harness file in the project repository** — that repo may not be ours and may already carry someone else's `AGENTS.md`; adding ours overwrites or blends conventions (ADR 006). The manual step is the accepted cost of never touching a repo we do not own.
3. **Register in REGISTRY.md** — a row with 이관 = `배포처` and the same 이름 as the sub-harness directory (routing resolves by that name); in step 2's `미확인` branch, where no directory exists yet, name the row after the project directory and keep the two aligned when the sub-harness lands.
4. **Verify the boundary section survived.** The sub AGENTS.md must carry the "where the work belongs" area map (see the scaffold reference). If missing (the project predates the boundary rule), write it now from the registry classification table and the repository's actual layout — from this machine every edit to a file the other side owns is a future `git pull` conflict.
5. Wrap up: REGISTRY.md change-history row, sub AGENTS.md change-history row. On a 사내 profile tracked harness files are not modified, so nothing is committed at root — the untracked additions are the whole deliverable.

**A step-4 edit made inside stays inside until the user carries it.** No channel pushes it back, so say plainly in the report that the outside copy is behind and name the file. The step-5 change-history row is what the other machine compares against, so write it though nothing automatic reads it.
