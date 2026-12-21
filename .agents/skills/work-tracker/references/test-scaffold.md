# Test scaffold (T0) — procedure

The hold and the firing condition live in `work-tracker` SKILL.md 「Test scaffold」. This file is the procedure, and `team-review` 「Scaffold check」 judges it. ADR 067.

## 1. Scope — what T0 covers

- **Every C number of every task inside T0 scope (next bullet).** Specs for those tasks must be final before T0's tests are written (root §13-1). On a project that writes specs per task, T0's run writes the missing specs first, because finishing the architecture is part of T0. Each spec states the public interfaces its tests call. A criterion the tests cannot reach through a stated interface is a spec gap, so fix the spec, not the test.
- **T0 scope, the only definition.** Every unchecked task is inside except one whose work was already in flight before the rule existed. That means its declaration comment, its PR's creation time, or, for a branch without a PR, its earliest commit's author date predates the commit that introduced ADR 067. Get that date from the root harness with `git log --diff-filter=A --format=%cI -- docs/adr/067-epic-test-scaffold-first.md`. A later declaration, branch, or PR, including the one under review, is never an exception, so the answer does not depend on whether a retrofit or a review comes first. The hold, and the review shape that enforces it, apply only inside scope. An epic waiver (§7) lifts them for the whole epic. A task outside scope runs on its own track and lands its own tests (§13-2).
- **Recording it:** `선행: T0` on a task line records that the task is inside. Registration marks every task. A retrofit marks every task inside scope, and its T0 declaration comment names the tasks outside scope with their reason.
- **A task inside scope that a live peer already holds** (a post-067 bypass, or a peer still running the older skill) keeps its marker, and T0 still covers its C numbers. T0 never edits a file that a live peer is editing (orchestrate in-flight survey). Put those tests in new test files. If a stub would have to land in the peer's file, do not wait for it. Each side would then be blocked on the other's merge, because the hold blocks the peer and the file blocks T0. Report the mutual block to the user at once as a §13-0 ask, since no in-scope provisional choice exists. Name the options: an epic waiver (§7), or the peer pausing and handing the file over. Keep writing T0's other tests, hold only its merge, and continue independent work. The peer's implementation then meets the hold and the review like any other task inside scope.
- **Finished tasks** keep the tests they already merged. If a finished task's C number has no test anywhere, add one to T0.
- **Tests a project harness has paused** (for example PKI C49·C17) are written with the skip form and are never run for T0 evidence. A strict marker still executes the test body. A task whose criterion is paused this way reports that C number as unverified (paused) instead of passing.

## 2. Contents

- **At least one in-repo test per C number.** It drives the criterion through the spec's interface and asserts the observable outcome the criterion states. Put the C number in the test name or the marker reason, so that `grep C3` finds it.
- **Interface stubs only where a test cannot otherwise load.** A stub has the spec's signature and a body that raises not-implemented, with no logic. A stub that returns a plausible value lets a test pass for the wrong reason.
- **An expected-failure marker on each test that does not pass yet. Use a strict form wherever the framework has one.** A strict marker turns the suite red as soon as the test starts passing, so the marker cannot outlive its task. Unmarked failing tests could never pass `branch-workflow` Session merge, which requires a green suite.

  | Framework | Strict marker |
  |---|---|
  | pytest | `@pytest.mark.xfail(strict=True, raises=(AssertionError, NotImplementedError, pytest.fail.Exception), reason="C3 #12")` |
  | unittest | `@unittest.expectedFailure` |
  | Jest (jest-circus, ≥28) | `test.failing(...)` |
  | Vitest | `test.fails(...)` |
  | Playwright | `test.fail()` |

  - **pytest:** `raises=` pins the right failure reason permanently. Without it, an import error inside the test is reported as xfailed and the suite stays green. `pytest.fail.Exception` covers pytest's own assertion outcomes (`DID NOT RAISE`, `pytest.fail`). Leave it out and a "rejects X with error Y" test against existing code turns T0 red.
  - **unittest, Jest, Vitest, Playwright:** an unexpected success fails the run. None of them pins the failure reason, so an import error inside the test also counts as an expected failure. For these, only the §3 run catches a wrong-reason failure, and only at T0 time. unittest's decorator takes no reason, so the C number goes in the test name.
  - **No strict form** (Go `t.Skip`, plain skip): use the skip form with the same reason text. Here the task's own marker removal (§5) is the only check.

## 3. Evidence that each test fails for the right reason

Run the new tests with their markers disabled: pytest `--runxfail`, or a scratch run with the markers removed elsewhere. Every test must fail at its assertion or at a stub's not-implemented. A failure at import, collection, syntax, or fixture setup only proves that the test cannot run.

Put the command and its output in the PR body. On the root harness repository, hand them to the review and then copy them into the commit message.

## 4. `수동` rows

A C number gets `수동 — <reason>` in its `## 테스트` row only when its outcome can be judged solely by a human (UX judgment) or by the live external system. "No fixture yet" is not a reason when the behavior can be driven through a fake at the stated interface: write that test. Every C number needs either a test or a reason. A C number with neither is a T0 defect, and the reviewer judges each reason given.

## 5. Running T0

1. **Survey and declare first.** Run the orchestrate in-flight survey (0-2 item 7). Declare T0 on the issue like any other task. Edit the issue body only through `.agents/native/bin/harness epic-body` (`set`/`tick` — work-tracker SKILL.md), which re-reads it immediately before writing, because two sessions editing it means the last writer wins.
2. **One branch and one PR** (`branch-workflow`), owned by an implementer. `architect` writes specs but never product code. On the root harness repository, T0 is one direct-to-`main` commit (§5), and the review runs before that commit.
3. **Review, then merge.** The `team-review` Scaffold check runs before merge, followed by Session merge.
4. **Update the issue.** Tick T0. Fill the `## 테스트` rows with the merged test ids. Leave a progress-log comment whose 다음 is the first implementation task, so that the log and the body name a single resume point.

## 6. After T0

- **Order:** the hold is the guard. `선행: T0` is both the scope record (§1) and the dependency that Continuous run's "dependencies are met" reading sees.
- **A task's first edit removes the markers on its own C numbers.** The task is done when those tests pass unmarked. Its rows' 상태 then changes to 통과.
- **A strict pass on another task's C number** means that criterion is now met. Remove its marker in the same PR and update its row. Never loosen the test to get back to green.
- **Changing, replacing, or deleting a scaffold test's assertion changes the criterion.** Update the spec and the `## 테스트` row in the same PR, name the change in the progress log, and report it as a consequential decision (§13-0). Adding tests is always allowed.

## 7. Waiver

The user can waive T0 for a named epic. The waiver must refer to the scaffold, for example "#12 테스트 골격 없이 진행". Asking for speed ("빨리", "바로 T1") is not a waiver. Record the waiver in the progress log. It then becomes that epic's state, not a one-off.
