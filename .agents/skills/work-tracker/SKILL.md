---
name: work-tracker
description: "Persist registered multi-session/multi-PR work in GitHub Issues or docs/backlog.md; register, pause, resume, close epics. Use for 작업 등록, 이슈 등록, 후속 이슈, 백로그, 이어서, 진행 상황 기록, checkpoint, where was I, 하던 작업 뭐였지. Not for same-session continuation (orchestrate). Re-run: work-tracker, backlog, issue, epic, resume, 작업 등록, 백로그, 이어서, 재개."
---

# work-tracker — Session-Persistent Work Tracking (ccpm pattern)

## Why this skill

`_workspace/` and session context are **not preserved** (root AGENTS.md §4) — when a session ends, "how far we got and what comes next" is recorded nowhere, so the next session must reverse-engineer the state from git history alone. This skill adopts the ccpm pattern and puts **the persistent store for work state in the project repository itself** (GitHub Issues, or `docs/backlog.md` if none). Reason: state must live in the same place as the code to stay consistent, and it travels along even when the installation site changes (ADR 005 portability).

## Registration criteria (no overuse)

**Register only work that will not finish in one session** — work split across multiple PRs, multi-day epics, or work the user explicitly asked to register ("등록해줘"). Reason: registering everything creates an issue graveyard nobody reads — the same philosophy as the lazy-creation principle (ADR 007). For work that finishes in one session, that session's PR/commits are sufficient state handoff without registration.

**Every GitHub issue a session creates in a repository the relay dashboard reads (REGISTRY.md 「관제 저장소」 or a `project/` repo) is an epic, created through Flow 1** — a user's "이슈 등록" / "이슈로 남겨", a follow-up issue for review findings deferred instead of reworked, a bug report filed for later. Issues in other repositories (an upstream or third-party project) follow that repository's own conventions. Run `epic-body.py create`, which adds `--label epic` and lints the body with the relay dashboard's parser; never `gh issue create` directly (the only exception is Flow 1's exit-69 fallback, which still passes `--label epic` and follows the grammar). A follow-up's items become `T<n>` tasks under `## 태스크`, and the template's other sections apply unchanged (a code follow-up gets `## 테스트` and T0). Reason: the relay dashboard lists only `gh issue list --label epic` (`.agents/integrations/relay-dashboard/server/executor.ts`) and reads tasks only in this grammar, so a freehand issue never appears there and its work is never offered to a continuous run — measured 2026-12-15, 91 open issues (malmun 7, PKI 84 — review follow-ups and bug reports with free-form checklists among them) carried no `epic` label.

## Store selection (based on the project repository)

1. **GitHub remote + `gh` available** → GitHub Issues (default).
2. **No remote, or not GitHub** → record in the project repository's `docs/backlog.md` with the same structure (epic section + task checklist + progress log) and commit.
3. Long-running work on the root harness repository uses the same rule (GitHub Issues).

## Flow 1 — Register (at work start)

```bash
mkdir -p "$PWD/_workspace/<task>" && body="$PWD/_workspace/<task>/epic-body.md"   # absolute path
cat > "$body" <<'EOF'
## 배경
<한 단락 — 왜 이 작업인가>

## 스펙
<docs/specs/... 경로 또는 "스펙 작성 예정(13절)">

## 흐름
<이 작업이 임계값을 넘는 구조를 담으면 **Mermaid 다이어그램을 넣는다**(`diagram` 스킬 1절이 정본) — ⓐ 행위자 2인 이상 + 메시지 3개 이상이고 그중 하나는 직전의 단순 응답이 아님 ⓑ 상태 3개 이상 + '다음'이 아닌 전이 ⓒ 결정 2개 이상(이 축은 임계값만으로 갈리지 않으므로 결정 기준을 함께 적용한다 — 관계 둘 이상을 동시에 들고 있어야 하는가) ⓓ 구성요소 4개 이상 + 관계 3개 이상이며 선형 사슬이 아님.
어느 것도 못 넘으면 이 절을 "해당 없음 — <사유>"로 남긴다. 맨 형태(행위자·분기가 있다는 것만)로는 발동하지 않는다 — 임계값이 없으면 모든 이슈가 다이어그램을 지게 되고 그건 소음이다>

## 테스트
<코드 에픽이면 아래 표 — 절차는 `references/test-scaffold.md`. 코드 동작을 바꾸지 않는 에픽이면 "해당 없음 — <사유>">
| 완료 기준 | 테스트 | 태스크 | 상태 |
|---|---|---|---|
| C1 | `<테스트 파일::이름>` 또는 `수동 — <자동화 불가 사유>` | T1 | 골격 / 통과 |

## 태스크
- [ ] T0 테스트 골격 — 남은 태스크의 모든 완료 기준 테스트를 실패 예상 표시로 먼저 머지(코드 에픽만)
- [ ] T1 <완료 기준 단위의 태스크> (C1, C2 · 선행: T0)
- [ ] T2 <태스크> (C3 · 선행: T0)

## 진행 로그
(세션이 끝나거나 중단할 때 코멘트로 추가)
EOF
python3 .agents/hooks/epic-body.py create <owner/repo> --title "<간결한 작업명>" "$body"
```

(The issue title/body are user-read external artifacts — keep them in Korean per root §15; the template above is the literal text to use.)

- **The 흐름 section is where the diagram obligation is held for an issue** — no review ever sees an issue body (it is created at registration, before any review exists), so registration is the only step that can withhold it: **do not create the issue while a met threshold has no diagram, or while the section is blank**. `해당 없음` plus a reason is a complete answer; an empty section is not. Reason it exists at all — an issue is read by a session that arrives with no context, sometimes weeks later, and rebuilding an ordered exchange from prose is the single most expensive part of a resume. Where the firing condition applies, the diagram is not decoration; where it does not, `해당 없음` plus a reason is the correct content (a diagram restating the 태스크 checklist costs attention and adds nothing). **Issue bodies cannot reference repository-relative images**, so a diagram past the node threshold gets split rather than rendered to a file (`diagram` skill §2).
- Split tasks **by the spec's completion-criterion (C-number) units** (§13 SDD) — each checkbox must correspond to one verifiable state change so the resume point is unambiguous. On a code epic, T0 (below) comes first and every later task names its C numbers.
- **When the user asks to register a code epic, registration runs on into T0 in the same run; the request is not finished when the issue (or backlog entry) exists.** Without pausing, write any missing specs (reference §1), then the scaffold and its evidence (§2–§3), review and merge it (§5: `branch-workflow` on a sub-project, one direct-to-`main` commit on the root harness), and update the issue or backlog entry (§5 item 4). A request that is only the registration is one task that ends at T0's merge, so orchestrate 「Continuous run」's "a request that names one task ends when that task does" ends it there, not at the entry's creation, and it does not carry on into T1. A standing instruction or an implementation request that registers along the way keeps running past T0 on its own terms. Registration stops at the entry, with the progress log's 다음 = T0, only when: the user limited the request to registration in words ("등록만", "T0는 나중에", "이슈로 남겨", "나중에 할 버그로 등록" — leaving work for later is registration only); the epic is waived (reference §7); a stop that §13-0 does not override applies (a §13-0 ask, a §3 or data-loss confirmation, an installation permission, the root §7-2 missing-harness stop, a user stop); or the registration is a session-boundary handoff (`wrapup` step 4, context rotation) or a follow-up issue filed as a by-product of another task (deferred review findings, a bug found mid-task), which leaves T0 to the next session. Leaving 다음=T0 and offering "이어서 진행해" outside those cases is the violation this clause exists for. Reason: ADR 067's origin request was that an issue carry its architecture and tests before any resume. Measured 2026-12-01, a session told only "에픽으로 등록해줘" stopped after registration and read the one-task boundary as covering it.
- **Write GitHub epic bodies only through `python3 .agents/hooks/epic-body.py`** (a `docs/backlog.md` epic is edited in its file) — `create <owner/repo> --title <제목> <absolute body file>` for a new epic (adds `--label epic`), `set <owner/repo>#<n> --base <absolute base file> <absolute body file>` for a rewrite — save the live body first (`gh issue view <n> -R <owner/repo> --json body -q .body > <base file>`) and build the new body from that file, `tick <owner/repo>#<n> <T-id> [--pr <N>]` for one checkbox. It lints with the relay dashboard's own parser (`scripts/epic-lint.ts`; a rewrite uses the live body as baseline, so only problems your edit adds block), refuses a rewrite whose base no longer matches the live body (a peer's tick would otherwise be silently undone), re-reads the live body right before writing and redoes once if a peer changed it, then re-reads to confirm. Exit 65 means nothing was written: the lint lists each line the dashboard would show as 해석 불가 or could never start — a task ID outside `T<n>`/`T<n><a>`, a `선행:` piece that is not a task (`T1`, `T1~T3`, `#45 T2`; a user confirmation is never a dependency), a dependency on a task the epic lacks, a self-dependency or cycle, a task line without a check box, a duplicate ID, a missing `## 태스크` heading, or a code epic whose scaffold task is not literally `T0` — or `tick` found no such task, a duplicate, or a PR number. Fix and re-run. Exit 64 is your command. Exit 75 means the live body moved — the `set` base is stale (including a peer's edit during the run), or for `tick` a peer edited twice during the run: save the live body again, reapply your edit to it, and re-run. Exit 69 (`set`/`create` only) means the lint did not run (typically the dashboard's `node_modules` missing): then, and only then, write by the grammar by hand — `- [ ] T<n> <제목> (C<k> · 선행: T0[, …]) — <메모>` under `## 태스크` — with `gh issue create … --label epic` or `gh issue edit --body-file` directly, re-reading the live body just before an edit, and say in the report that the lint did not run. Reason: auto-parallel reads only what this parser reads, and hand edits skipped the lint — measured 2026-12-05, 4 of the unfinished tasks across the 11 open epics showed 해석 불가, malmun #27's scaffold named `T0a` held every later task at 「T0 먼저」, and on 2026-12-06 a rewrite renamed malmun #55's `## 태스크` to `## 작업 목록` (the dashboard showed 0 tasks) while #59 was created with `S0`–`S7` IDs and no `epic` label.
- **Record the user's review checkpoints as asynchronous report points** (root §13-0). When the request asks to stop after stages and report, or to see a plan before a stage, write each as its own report task in the ordinary task grammar — e.g. `T4r 4단계 실행 확인 보고 (C416 · 선행: T0, T4a, T4b) — 비동기: 보고 후 다음 태스크로` — naming its manual criterion and depending on the tasks it reports on, never on a user confirmation; keep the note outside the parentheses, where the dashboard's parser ends the clause. Never write it as a stop, a `사용자 확인` gate in 흐름, or a `선행: … 확인` dependency, and do not pause registration's run into T0 for them. Scope limits the user states ("등록만", "계획만") are not checkpoints and still end the run there. Without `선행:` the dashboard treats the report task as dependency-free and auto-parallel opens a lane for it before the stage exists (measured with `parseChecklist`/`parallelCandidates`: `candidate: true` without the clause, `deps-pending` with it). A specification written from the same request carries them the same way. Reason: measured 2026-12-05, malmun #27 recorded the request's "내가 확인한 뒤에 다음 단계로" as gates, and every later session in the chain stopped there for approval though each was told to proceed on provisional answers.
- Reference the issue number in branch names and commits (e.g. `feat/login-oauth` + commit body `#12`).
- **Never write secrets/credentials into the issue body** (guardrail §3) — issues are external artifacts that persist outside the repository (on GitHub) as well.

### Test scaffold — T0 lands every criterion's failing test before any implementation task

**Fires on every code epic**, meaning an epic with at least one task that adds a feature or changes behavior in code (root §13 scope). Docs, research, and behavior-invariant epics write `해당 없음 — <사유>` in `## 테스트` and skip T0.

Reason: §13-2 writes each test just before its own implementation. The tests for later tasks are then designed by a session that has already bent the earlier code toward its own convenience. Landing them all first fixes the contract while the design is the only thing that exists, and gives every resume a red-to-green target instead of a prose task.

**The hold:** while a code epic's T0 is neither merged nor waived, no implementation task inside T0 scope starts. This applies right after registration, on resume, and in a continuous run. T0 scope is defined only in reference §1. Do not judge it from the marker alone: an epic that has not been retrofitted yet carries no markers, and its tasks are still inside. Asking for speed does not lift the hold.

Read `references/test-scaffold.md` before writing a T0 or any task of a code epic. It holds the procedure: scope including per-task specs, peer-held tasks, and paused tests; strict markers per framework; right-reason evidence; `수동` rows; issue edits; the rules after T0; the waiver.

## Flow 2 — Progress log (at session end/interruption)

When closing a session without finishing the work, leave this **without fail** — this comment is the next session's starting point:

```bash
gh issue comment <번호> --body "$(cat <<'EOF'
### 진행 로그 (YYYY-MM-DD)
- 완료: <이번 세션에 끝낸 것 — 커밋/PR 링크>
- 다음: <바로 이어서 할 구체적 첫 행동>
- 막힘: <블로커와 원인, 없으면 생략>
EOF
)"
```

(Comments are user-read — write them in Korean using the template above.)

At the same time, tick each task finished in this session: `python3 .agents/hooks/epic-body.py tick <owner/repo>#<n> <T-id> [--pr <N>]` (one call per task; `--pr` when a PR finished it). A task whose PR this session merged was already ticked at merge time by `branch-workflow` 「Session merge」 item 6, and `tick` then exits 0 without writing — run it anyway, because that is how a missed tick gets caught. Among `_workspace/` intermediate artifacts, conclusions the next session needs are **summarized and moved into a comment** — the originals are not preserved. When moving, **exclude anything marked `<private>…</private>`** (sensitive paths, internal URLs, personal information — root AGENTS.md §3 guardrail). Issues/comments are external artifacts that persist outside the repository, so uphold this exclusion together with the secrets prohibition (guardrail §3).

After recording, **present the next-session start prompt as a copy-paste code block** (same format as wrapup's `/clear` guidance step and carryover save mode — the same experience even when invoked standalone): `이어서 하자 — #<번호> <이슈 제목>. 첫 행동: <방금 남긴 진행 로그의 "다음" 항목>`. Take the "첫 행동" (first action) verbatim from the progress log (do not invent it — if they diverge, there are two resume points). Neither the "다음" item nor the "첫 행동" ends on a stop at a review checkpoint ("멈춘다", "사용자 확인 뒤"): write the report step, then the task that follows it (root §13-0).

## Flow 3 — Resume ("이어서 하자", "하던 작업 뭐였지")

```bash
gh issue list --state open --label epic   # 대상 프로젝트 저장소에서
gh issue view <번호> --comments           # 마지막 진행 로그 확인
```

The "다음" (next) item of the last progress log is the starting point — a stop it, the epic body, or the prompt's "첫 행동" places at a review checkpoint is a predecessor's text (a hold quoted as `사용자 지시(원문)` is the user's and halts), done asynchronously per root §13-0, not a user stop — **except on a code epic whose T0 is neither merged nor waived**. There T0 comes first, whatever "다음" says (the 「Test scaffold」 hold). An epic registered without T0 gets a T0 and a `## 테스트` section, scoped per `references/test-scaffold.md` §1. Editing the issue body is a write, so it waits for the in-flight survey below and for the declaration in that reference's §5. For code work, confirm the branch exists (`git branch -a`); if missing or merged, start over from the branch-workflow start procedure. If the project is ambiguous, query open epic issues in REGISTRY.md registry order and report.

**If the resumed work is new implementation or a behavior change, re-enter the orchestrate gate (0-1)** — a session does not continue implementing directly just "because it's a resume". The gate also judges the implementation owner (3+ files → dispatch implementer; high-risk → team judgment — orchestrate implementation-owner rule; real case 2026-07-21: a resume session went straight to direct implementation without the gate). This skill only hands over the starting point; it does not decide the implementation path. The gate's in-flight work survey (orchestrate 0-2 item 7) runs on every resume: if another session holds or has declared the "다음" item or its files, never take it over: run other ready tasks from the epic that no peer holds and report the skip, or — when none remain — say plainly that no further parallel work is possible and watch until an item is released (orchestrate `references/inflight-survey.md` §Wait and watch). Finishing the "다음" item is not the end of a resume: continue per orchestrate 「Completed-task context rotation」 Continuous run.

## Flow 4 — Complete

- **A code epic closes only after its final verification** — the epic's progress comment headed `최종 검증` (full suite and epic-wide review, `orchestrate` `references/test-execution.md` 「Epic tasks」). Task PRs before then carry `Refs #<번호>`, never a closing keyword; if the remaining tasks finished without that comment, run it before closing. An epic the user stopped or abandoned closes with a reason comment instead. After ticking a checkpoint report task, apply the same check as `branch-workflow` Session merge 6: no unchecked task except report-only ones and no `최종 검증` → run it next. Reason: per-task PRs run targeted tests and a scoped review only (user directive 2026-12-07), so the epic's close is the one point that holds the whole-system check.
- Put `Closes #<번호>` in the PR body (branch-workflow finishing procedure) — the issue closes automatically at merge time (`branch-workflow` Session merge), so state and code get cleaned up at the same moment.
- For work that ends without a PR (docs, research, etc.), leave a conclusion comment and `gh issue close <번호>`.
- With the `docs/backlog.md` approach, move the item to the "완료" (done) section and commit.

## with / without

| Metric | Without this skill | With this skill |
|---|---|---|
| Session boundary | State lost with the context — reverse-engineered from git history | Immediate resume from the progress-log comment |
| State location | Session-local devices like checkpoint — cannot cross installation sites | Persisted in the project repository (issues) — queryable anywhere |
| Completion consistency | Work done but the tracking item left open | PR `Closes #N` closes code and state together |
| Noise | Recording everything creates an issue graveyard | Only multi-session work registered (fixed criteria) |
| Test contract | Each task's tests written just before its own code, by a session already shaped by earlier tasks | T0 merges every criterion's failing test first; each resume turns named tests from red to green |
