import assert from "node:assert/strict";
import { test } from "node:test";
import { answerChoice, confirmView, ownerText, questionView, type ConfirmRecord, type QuestionRecord } from "../client/logic/approval";
import { canSendMessage } from "../client/logic/message";
import { resumeBlockedText, resumeDrift, resumeModelFor, resumeRequest } from "../client/logic/resume";
import { PAUSE_RECORDED, ago, chainControls, contextView, controlResultView, githubUrl, parallelBlockedText, parallelDrift, parallelRequest, pauseView, prsByTask, shown, stopTargetOpen, unlinkedView } from "../client/logic/view";
import { epicRpc, type EpicOutput } from "../shared/contracts";
import { parallelPreviewRpc, resumePreviewRpc } from "../shared/control-contracts";
import { fixture } from "./helpers";
import { overviewGroups } from "../client/logic/view";
import { overviewRpc } from "../shared/contracts";

// Screen display decisions in client/logic (D25; spec R4, R7, R14–R19, R20a). The components only render these.

const AT = "2026-11-29T05:00:00.000Z";
const NOW = Date.parse(AT);
const ID = "29a613f7-4c19-4290-8416-8f4a3c2801b4";
const mock = () => epicRpc.output.parse(fixture("mock-epic-30.json").epic);

function alive(epic: EpicOutput, marker: { reason: "after-task" | "stop"; honored: boolean } | null): EpicOutput {
  assert.ok(epic.chain.state !== "unknown");
  const nodes = epic.chain.value.nodes.map((n, i, all) => (i === all.length - 1 ? { ...n, alive: true, status: "idle" } : n));
  return {
    ...epic,
    chain: { ...epic.chain, value: { nodes } },
    pause: { state: "fresh", source: "harness", checkedAt: AT, value: marker && { ...marker, requestedAt: AT } },
  };
}

test("T6 view: unknown never shows a value, stale is dimmed, chain unknown reads 확인 안 됨", () => {
  const unknown = shown({ state: "unknown", source: "paseo", checkedAt: AT, reason: "확인 안 됨", detail: "x" }, NOW);
  assert.deepEqual(unknown, { known: false, text: "확인 안 됨", caption: "Paseo · 방금 확인" });
  const setting = shown({ state: "unknown", source: "github", checkedAt: AT, reason: "설정 필요", detail: "" }, NOW);
  assert.equal(!setting.known && setting.text, "확인 안 됨 — 설정 필요");
  const stale = shown({ state: "stale", source: "github", checkedAt: "2026-11-29T04:34:00.000Z", value: 3 }, NOW);
  assert.deepEqual(stale, { known: true, value: 3, dim: true, caption: "GitHub · 26분 전 확인" });
});

test("T6 view: a truncated PR list is an unknown, not 연결된 PR 없음", () => {
  assert.deepEqual(unlinkedView("확인 안 됨 — 목록 잘림"), { text: "확인 안 됨 — 목록 잘림", unknown: true });
  assert.deepEqual(unlinkedView("연결된 PR 없음"), { text: "연결된 PR 없음", unknown: false });
  const epic = mock();
  assert.ok(epic.prs.state !== "unknown");
  assert.deepEqual(prsByTask(epic.prs.value.links, "T3").map((l) => l.number), [307]);
  assert.deepEqual(prsByTask(epic.prs.value.links, null), []);
  assert.equal(githubUrl("https://github.com/o/r/pull/1"), "https://github.com/o/r/pull/1");
  assert.equal(githubUrl("javascript:alert(1)"), null);
  assert.equal(githubUrl("https://example.com/o/r/pull/1"), null, "non-GitHub https");
  assert.equal(githubUrl("http://github.com/o/r/pull/1"), null, "plain http");
  assert.equal(githubUrl("https://github.com.evil.example/x"), null, "lookalike host");
});

test("T6 view: context gauge — live against 100k, ended as last measurement, missing tokens explained", () => {
  const ctx = (tokens: number | null, reason: string | null) => ({ state: "fresh" as const, source: "context", checkedAt: AT, value: { tokens, reason } });
  assert.deepEqual(contextView(ctx(72_400, null), true, NOW), { label: "컨텍스트 / 100k 교대선", text: "72k", fill: 72_400 / 120_000, tone: "run", status: "여유 28k", scale: "/ 100k 교대선", dim: false, caption: "컨텍스트 · 방금 확인" });
  assert.equal(contextView(ctx(130_000, null), false, NOW).label, "마지막 측정값");
  assert.equal(contextView(ctx(130_000, null), false, NOW).fill, 1);
  assert.equal(contextView(ctx(null, "unsupported-provider"), true, NOW).text, "확인 안 됨 — 이 제공자는 산출하지 않음");
});

test("T6 view: controls open on a live last session, pause only without a marker, cancel only an unhonored after-task", () => {
  const ended = chainControls(mock(), false);
  assert.equal(ended.liveAgentId, null);
  assert.deepEqual([ended.message, ended.stopNow, ended.pauseAfterTask, ended.cancelPause], [false, false, false, false]);
  assert.ok(ended.lastAgentId, "the ended last session is still the tab to open");

  const running = chainControls(alive(mock(), null), false);
  assert.deepEqual([running.message, running.stopNow, running.pauseAfterTask, running.cancelPause], [true, true, true, false]);
  const reserved = chainControls(alive(mock(), { reason: "after-task", honored: false }), false);
  assert.deepEqual([reserved.pauseAfterTask, reserved.cancelPause], [false, true]);
  assert.equal(chainControls(alive(mock(), { reason: "after-task", honored: true }), false).cancelPause, false);
  const stopping = chainControls(alive(mock(), { reason: "stop", honored: false }), false);
  assert.deepEqual([stopping.pauseAfterTask, stopping.cancelPause], [false, false], "an unhonored stop marker closes pause too");
  const busy = chainControls(alive(mock(), { reason: "after-task", honored: false }), true);
  assert.deepEqual([busy.message, busy.stopNow, busy.pauseAfterTask, busy.cancelPause], [false, false, false, false]);

  const epic = mock();
  const unknown = chainControls({ ...epic, chain: { state: "unknown", source: "paseo", checkedAt: AT, reason: "확인 안 됨", detail: "" } }, false);
  assert.equal(unknown.lastAgentId, null);
  assert.ok(unknown.hint?.includes("확인 안 됨"));
  assert.equal(pauseView(alive(mock(), { reason: "after-task", honored: false })), "멈춤 예약됨 — 세션이 태스크 경계에서 읽습니다");
});

test("#45 T6 view: 시작/재개… opens on a readable, unfinished, idle chain whose last session ended or honored its marker (R36, D57)", () => {
  assert.equal(chainControls(mock(), false).resume, true, "ended chain");
  assert.equal(chainControls(mock(), true).resume, false, "a change in flight");
  assert.equal(chainControls(alive(mock(), null), false).resume, false, "live last session, no marker");
  assert.equal(chainControls(alive(mock(), { reason: "after-task", honored: false }), false).resume, false, "live, unhonored marker");
  assert.equal(chainControls(alive(mock(), { reason: "after-task", honored: true }), false).resume, true, "live, honored marker");
  const epic = mock();
  assert.equal(chainControls({ ...epic, state: { state: "fresh", source: "paseo", checkedAt: AT, value: "완료" } }, false).resume, false, "done epic");
  assert.equal(chainControls({ ...epic, chain: { state: "unknown", source: "paseo", checkedAt: AT, reason: "확인 안 됨", detail: "" } }, false).resume, false, "unread chain");
  assert.ok(epic.chain.state !== "unknown");
  assert.equal(chainControls({ ...epic, chain: { ...epic.chain, value: { nodes: [] } } }, false).resume, true, "no session yet");
});

test("#45 T6 view: 승인 절차 시작 closes on expired impact, an ended owner, an updated record or a change in flight (R35)", () => {
  const fresh = "2026-11-29T04:55:00.000Z";
  const form = { checked: false, typed: "", reason: "", seen: "0123456789abcdef", busy: false };
  assert.equal(confirmView(confirm(fresh), form, NOW).start, true);
  assert.equal(confirmView(confirm("2026-11-29T04:49:59.000Z"), form, NOW).start, false, "expired");
  assert.equal(confirmView(confirm(fresh, true), form, NOW).start, false, "owner ended");
  assert.equal(confirmView({ ...confirm(fresh), fingerprint: "fedcba9876543210" }, form, NOW).start, false, "updated");
  assert.equal(confirmView(confirm(fresh), { ...form, busy: true }, NOW).start, false, "busy");
});

test("#45 T7 rework view (SF1): a finished epic's hint names the finish instead of inviting the closed 재개", () => {
  const done = epicRpc.output.parse(fixture("mock-ui.json").epics["7"]);
  const c = chainControls(done, false);
  assert.equal(c.resume, false);
  assert.equal(c.hint, "에픽 완료 — 제어할 세션 없음");
  assert.equal(chainControls(mock(), false).hint, "실행 중인 세션 없음 — 재개로 새 세션을 띄웁니다", "an ended, unfinished chain still points at 재개");
  assert.ok(done.chain.state !== "unknown");
  const empty = chainControls({ ...done, chain: { ...done.chain, value: { nodes: [] } } }, false);
  assert.deepEqual([empty.resume, empty.hint], [false, "에픽 완료 — 제어할 세션 없음"], "a done epic with no session: the finish wins over 체인에 세션 없음");
  const fresh = mock();
  assert.ok(fresh.chain.state !== "unknown");
  assert.equal(chainControls({ ...fresh, chain: { ...fresh.chain, value: { nodes: [] } } }, false).hint, "체인에 세션 없음 — 재개로 새 세션을 띄웁니다", "an unfinished epic with no session still points at 재개");
});

test("T6 view: the stop confirmation stays bound to the session it named when opened", () => {
  const live = chainControls(alive(mock(), null), false);
  assert.ok(live.liveAgentId && live.liveLabel, "the live session is named");
  assert.equal(stopTargetOpen(live.liveAgentId, live), true);
  assert.equal(stopTargetOpen(live.liveAgentId, chainControls(mock(), false)), false, "target ended");
  assert.equal(stopTargetOpen(ID, live), false, "rotated to another session");
  assert.equal(stopTargetOpen(live.liveAgentId, chainControls(alive(mock(), null), true)), false, "busy");
});

test("T6 view: results — 접수됨 only, per-step outcomes, any failed step warns, rejection keeps input", () => {
  const ok = controlResultView("message", {
    status: "accepted", steps: [{ step: "send", ok: true }], warnings: [], notice: null, newAgentId: null,
    delivery: "접수됨 — 반영은 Paseo 탭에서 확인", sent: { kind: "message", agentId: ID },
  });
  assert.equal(ok.lines[0], "접수됨 — 반영은 Paseo 탭에서 확인");
  assert.equal(ok.keepInput, false);
  const stop = controlResultView("stop-now", {
    status: "accepted", steps: [{ step: "marker", ok: false }, { step: "stop", ok: true }, { step: "send", ok: true }],
    warnings: ["서버 경고"], notice: null, newAgentId: null, delivery: "접수됨", sent: { kind: "stop", agentId: ID },
  });
  assert.equal(stop.tone, "warn");
  assert.deepEqual(stop.lines, ["접수됨", "실패 · 멈춤 표지 쓰기", "성공 · paseo stop", "성공 · 메시지 전송", "서버 경고"], "warnings come from the server only (C25)");
  const halfStop = controlResultView("stop-now", {
    status: "accepted", steps: [{ step: "marker", ok: true }, { step: "stop", ok: false }, { step: "send", ok: false }],
    warnings: [], notice: null, newAgentId: null, delivery: "접수됨", sent: { kind: "stop", agentId: ID },
  });
  assert.equal(halfStop.tone, "warn", "a failed step is never shown in the ok tone");
  const pause = controlResultView("pause-after-task", {
    status: "accepted", steps: [{ step: "marker", ok: true }], warnings: [], notice: null, newAgentId: null, delivery: null, sent: null,
  });
  assert.equal(pause.lines[0], PAUSE_RECORDED);
  const rejected = controlResultView("approve", { status: "rejected", reason: "fingerprint-changed" });
  assert.deepEqual([rejected.tone, rejected.keepInput], ["error", true]);
  const failed = controlResultView("resume", { status: "failed", steps: [{ step: "run", ok: false }], warnings: [], detail: "timeout" });
  assert.ok(failed.keepInput && failed.lines.some((l) => l.includes("다시 읽")));
});

const owner = (ended: boolean | null) =>
  ended === null
    ? ({ state: "unknown", source: "paseo", checkedAt: AT, reason: "확인 안 됨", detail: "" } as const)
    : ({ state: "fresh", source: "paseo", checkedAt: AT, value: { ended } } as const);

const confirm = (impactCheckedAt: string, ended: boolean | null = false): ConfirmRecord => ({
  recordId: "0123456789ab", fingerprint: "0123456789abcdef", agentId: ID, epic: null, task: null, what: "w", why: "y",
  createdAt: AT, owner: owner(ended), kind: "confirm", impact: ["a"], impactCheckedAt, undo: "u", irreversible: false, confirmWord: "prod-db",
});

test("T6 view: approve needs the check, the exact word, impact within 10 min and a live owner", () => {
  const fresh = "2026-11-29T04:55:00.000Z";
  const form = { checked: true, typed: "prod-db", reason: "", seen: "0123456789abcdef", busy: false };
  assert.equal(confirmView(confirm(fresh), form, NOW).approve, true);
  assert.equal(confirmView(confirm(fresh), { ...form, checked: false }, NOW).approve, false);
  assert.equal(confirmView(confirm(fresh), { ...form, typed: "prod-db " }, NOW).approve, false);
  const expired = confirmView(confirm("2026-11-29T04:49:59.000Z"), form, NOW);
  assert.deepEqual([expired.approve, expired.showRecheck, expired.recheck, expired.expired], [false, true, true, true]);
  const ended = confirmView(confirm(fresh, true), form, NOW);
  assert.deepEqual([ended.approve, ended.reject, ended.showCloseRecord, ended.closeRecord], [false, false, true, true]);
  assert.ok(ownerText(confirm(fresh, true))?.includes("주인 세션 종료"));
  assert.equal(confirmView(confirm(fresh), { ...form, reason: "x".repeat(1001) }, NOW).reject, false);
  const updated = { ...confirm(fresh), fingerprint: "fedcba9876543210" };
  const stale = confirmView(updated, form, NOW);
  assert.equal(stale.approve, false, "consent given to the old fingerprint does not carry over");
  const busy = confirmView(confirm("2026-11-29T04:49:59.000Z", true), { ...form, busy: true }, NOW);
  assert.deepEqual([busy.approve, busy.reject, busy.recheck, busy.closeRecord], [false, false, false, false], "in flight");
  assert.deepEqual([busy.showRecheck, busy.showCloseRecord], [false, true], "an ended owner's 기록 닫기 stays shown, disabled, while in flight");
  const busyExpired = confirmView(confirm("2026-11-29T04:49:59.000Z"), { ...form, busy: true }, NOW);
  assert.deepEqual([busyExpired.showRecheck, busyExpired.recheck], [true, false], "다시 확인 요청 stays shown, disabled, while in flight");
  const busyFresh = confirmView(confirm(fresh), { ...form, busy: true }, NOW);
  assert.deepEqual([busyFresh.approve, busyFresh.reject], [false, false]);
});

test("T8b view: an impact time more than 60 s in the future is expired and never reads 방금", () => {
  const form = { checked: true, typed: "prod-db", reason: "", seen: "0123456789abcdef", busy: false };
  const future = confirmView(confirm("2026-11-29T14:00:00.000Z"), form, NOW);
  assert.deepEqual([future.approve, future.expired, future.future, future.showRecheck], [false, true, true, true]);
  const skew = confirmView(confirm("2026-11-29T05:01:00.000Z"), form, NOW);
  assert.deepEqual([skew.approve, skew.expired, skew.future], [true, false, false], "up to 60 s ahead is clock skew");
  const justPast = confirmView(confirm("2026-11-29T05:01:01.000Z"), form, NOW);
  assert.deepEqual([justPast.approve, justPast.expired, justPast.future], [false, true, true], "61 s ahead is past the skew");
  const past = confirmView(confirm("2026-11-29T04:49:59.000Z"), form, NOW);
  assert.equal(past.future, false);
  assert.equal(ago("2026-11-29T14:00:00.000Z", NOW), "미래 시각");
  assert.equal(ago("2026-11-29T05:01:01.000Z", NOW), "미래 시각");
  assert.equal(ago("2026-11-29T05:01:00.000Z", NOW), "방금");
});

test("T6 view: an answer is one listed option or allowed free text of at most 2,000 characters", () => {
  const q = (freeText: boolean): QuestionRecord => ({
    recordId: "0123456789ab", fingerprint: "0123456789abcdef", agentId: ID, epic: null, task: null, what: "w", why: "y",
    createdAt: AT, owner: owner(false), kind: "question", options: [{ id: "yes", label: "예", suggested: true }], freeText,
  });
  assert.deepEqual(answerChoice(q(false), { optionId: "yes", freeText: "" }), { optionId: "yes" });
  assert.equal(answerChoice(q(false), { optionId: "nope", freeText: "" }), null);
  assert.equal(answerChoice(q(false), { optionId: null, freeText: "자유" }), null);
  assert.deepEqual(answerChoice(q(true), { optionId: null, freeText: "자유" }), { freeText: "자유" });
  assert.equal(answerChoice(q(true), { optionId: null, freeText: "a".repeat(2001) }), null);
  const seen = { seen: "0123456789abcdef", busy: false };
  const ended = { ...q(false), owner: owner(true) };
  assert.deepEqual(questionView(ended, { optionId: "yes", freeText: "", ...seen }), { answer: null, showCloseRecord: true, closeRecord: true });
  assert.deepEqual(questionView({ ...q(false), owner: owner(null) }, { optionId: "yes", freeText: "", ...seen }), { answer: { optionId: "yes" }, showCloseRecord: false, closeRecord: false });
  const updated = { ...q(false), fingerprint: "fedcba9876543210" };
  assert.deepEqual(questionView(updated, { optionId: "yes", freeText: "", ...seen }), { answer: null, showCloseRecord: false, closeRecord: false });
  assert.deepEqual(questionView(ended, { optionId: "yes", freeText: "", ...seen, busy: true }), { answer: null, showCloseRecord: true, closeRecord: false });
  assert.equal(answerChoice(q(true), { optionId: null, freeText: "  \n " }), null, "whitespace only");
});

test("T6 view: resume request — validated input, mode/thinking only for the same provider, closed when blocked", () => {
  const preview = resumePreviewRpc.output.parse({
    open: true, blocked: null, lastAgentId: ID, next: "T4 화면", prompt: "이어서 하자",
    defaults: { provider: "claude", model: "opus", mode: "plan", thinking: "high" },
    providers: [{ provider: "claude", hasModes: true }, { provider: "pi", hasModes: false }],
  });
  const target = { repo: "o/r", issue: 43 };
  const same = resumeRequest(preview, target, { provider: "claude", model: "opus", prompt: "이어서 하자", basedOnNext: "T4 화면" });
  assert.deepEqual(same, {
    repo: "o/r", issue: 43, lastAgentId: ID, expectedNext: "T4 화면", prompt: "이어서 하자", provider: "claude", model: "opus", mode: "plan", thinking: "high",
  });
  const other = resumeRequest(preview, target, { provider: "pi", model: " ", prompt: "이어서 하자", basedOnNext: "T4 화면" });
  assert.deepEqual([other?.model, other?.mode, other?.thinking], [null, null, null]);
  assert.equal(resumeRequest(preview, target, { provider: "codex", model: "", prompt: "x", basedOnNext: "T4 화면" }), null, "provider not listed");
  assert.equal(resumeRequest(preview, target, { provider: null, model: "", prompt: "x", basedOnNext: "T4 화면" }), null);
  assert.equal(resumeRequest(preview, target, { provider: "pi", model: "", prompt: "-x", basedOnNext: "T4 화면" }), null);
  assert.equal(resumeRequest(preview, target, { provider: "pi", model: "", prompt: "가".repeat(2731), basedOnNext: "T4 화면" }), null);
  assert.equal(resumeRequest(preview, target, { provider: "pi", model: "a b", prompt: "x", basedOnNext: "T4 화면" }), null, "model outside the contract");
  assert.equal(resumeRequest(preview, target, { provider: "pi", model: "", prompt: " \n\t", basedOnNext: "T4 화면" }), null, "whitespace only");
  // The prompt text was built from an older preview whose 「다음」 was T3; the refetched preview says T4 (R14).
  const drifted = { provider: "claude", model: "opus", prompt: "이어서 하자 — 첫 행동: T3", basedOnNext: "T3 이전" };
  assert.equal(resumeRequest(preview, target, drifted), null, "a prompt from an older 「다음」 is not sent with the new one");
  assert.ok(resumeDrift(preview, drifted.basedOnNext)?.includes("바뀌었음"));
  assert.equal(resumeDrift(preview, "T4 화면"), null);
  assert.equal(same?.expectedNext, "T4 화면");
  const blocked = { ...preview, open: false, blocked: "before-log" as const };
  assert.equal(resumeRequest(blocked, target, { provider: "claude", model: "", prompt: "x", basedOnNext: "T4 화면" }), null);
  assert.equal(resumeBlockedText(blocked), "세션이 진행 로그를 남기기 전");
  assert.equal(resumeBlockedText(preview), null);
});

const PARALLEL_PREVIEW = parallelPreviewRpc.output.parse({
  open: true, blocked: null, task: "T6", expectedTask: "T6 환불 API 어댑터 이전", prompt: "병렬로 진행하자 — 맡을 태스크: T6 환불 API 어댑터 이전.",
  defaults: { provider: "claude", model: "opus", mode: "plan", thinking: "high" },
  providers: [{ provider: "claude", hasModes: true }, { provider: "pi", hasModes: false }],
});

test("C84 (R47): a parallel prompt built from an older task line is not sent with the refetched preview's line", () => {
  // The draft came from a preview whose T6 line was A; a re-read (after any control) now says B.
  const refetched = { ...PARALLEL_PREVIEW, expectedTask: "T6 환불 API 어댑터 이전 (B)" };
  const draft = { provider: "claude", model: "opus", prompt: PARALLEL_PREVIEW.prompt, basedOnTask: PARALLEL_PREVIEW.expectedTask };
  assert.equal(parallelRequest(refetched, draft), null, "a prompt from an older task line is not sent");
  assert.equal(parallelRequest(PARALLEL_PREVIEW, draft)?.expectedTask, PARALLEL_PREVIEW.expectedTask, "the draft's own line is the expectedTask");
});

test("C84 (R47): parallel request — validated input, mode/thinking only with the default provider, closed when it cannot be sent", () => {
  const line = PARALLEL_PREVIEW.expectedTask;
  const form = (f: Partial<Parameters<typeof parallelRequest>[1]>) => ({ provider: "claude", model: "opus", prompt: "병렬로 진행하자", basedOnTask: line, ...f });
  assert.deepEqual(parallelRequest(PARALLEL_PREVIEW, form({})), {
    task: "T6", expectedTask: line, prompt: "병렬로 진행하자", provider: "claude", model: "opus", mode: "plan", thinking: "high",
  });
  const other = parallelRequest(PARALLEL_PREVIEW, form({ provider: "pi", model: " " }));
  assert.deepEqual([other?.provider, other?.model, other?.mode, other?.thinking], ["pi", null, null, null], "another provider: no model, mode or thinking");
  const closed = { ...PARALLEL_PREVIEW, open: false, blocked: "declared" as const };
  assert.equal(parallelRequest(closed, form({})), null, "closed preview");
  assert.equal(parallelRequest({ ...PARALLEL_PREVIEW, expectedTask: null }, form({ basedOnTask: null })), null, "no task line");
  assert.equal(parallelRequest(PARALLEL_PREVIEW, form({ provider: null })), null, "no provider");
  assert.equal(parallelRequest(PARALLEL_PREVIEW, form({ provider: "codex" })), null, "provider not listed");
  assert.equal(parallelRequest(PARALLEL_PREVIEW, form({ prompt: " \n\t" })), null, "whitespace only");
  assert.equal(parallelRequest(PARALLEL_PREVIEW, form({ prompt: "-x" })), null, "flag-like prompt");
  assert.equal(parallelRequest(PARALLEL_PREVIEW, form({ model: "a b" })), null, "model outside the contract");
  assert.equal(parallelRequest(PARALLEL_PREVIEW, form({ basedOnTask: "T6 옛 줄" })), null, "drifted task line");
  assert.equal(parallelRequest({ ...PARALLEL_PREVIEW, expectedTask: null }, form({})), null, "an open preview without a task line is not sent");
  assert.ok(parallelDrift(PARALLEL_PREVIEW, "T6 옛 줄")?.includes("바뀌었음"));
  assert.equal(parallelDrift(PARALLEL_PREVIEW, line), null);
  assert.equal(parallelDrift({ ...PARALLEL_PREVIEW, open: false, blocked: "github-unknown", expectedTask: null }, line), null, "a closed preview without a task line is not drift");
  assert.equal(parallelBlockedText(closed), "병렬 후보가 아님 — 선언됨");
  assert.equal(parallelBlockedText(PARALLEL_PREVIEW), null);
});

test("T8b view: switching the resume provider drops the model, switching back restores the last session's", () => {
  const preview = resumePreviewRpc.output.parse({
    open: true, blocked: null, lastAgentId: ID, next: "T4 화면", prompt: "이어서 하자",
    defaults: { provider: "claude", model: "claude-opus-5-5", mode: "plan", thinking: "high" },
    providers: [{ provider: "claude", hasModes: true }, { provider: "codex", hasModes: true }],
  });
  assert.equal(resumeModelFor(preview, "codex"), "");
  assert.equal(resumeModelFor(preview, "claude"), "claude-opus-5-5");
  assert.equal(resumeModelFor({ ...preview, defaults: null }, "claude"), "");
  const sent = resumeRequest(preview, { repo: "o/r", issue: 43 }, { provider: "codex", model: resumeModelFor(preview, "codex"), prompt: "이어서 하자", basedOnNext: "T4 화면" });
  assert.deepEqual([sent?.provider, sent?.model, sent?.mode, sent?.thinking], ["codex", null, null, null]);
});

test("T6 view: whitespace-only messages stay closed", () => {
  assert.equal(canSendMessage({ behavior: "steer", text: "   " }), false);
  assert.equal(canSendMessage({ behavior: "interrupt", text: "\n\t " }), false);
  assert.equal(canSendMessage({ behavior: "interrupt", text: " 안녕 " }), true);
});

test("#45 T4 view: overviewGroups puts 멈춤 예약됨 · 종료 · 세션 없음 · unread state under 진행 · 멈춤, keeping the server order", () => {
  const [base] = overviewRpc.output.parse(fixture("mock-ui.json").overview).cards;
  const card = (number: number, state: (typeof base)["state"]) => ({ ...base, number, state });
  const at = (value: "응답 대기" | "멈춤 예약됨" | "종료 · 사용자 중지" | "세션 없음" | "완료") => ({ state: "fresh" as const, source: "paseo" as const, checkedAt: AT, value });
  const groups = overviewGroups([
    card(1, at("멈춤 예약됨")), card(2, { state: "unknown", source: "paseo", checkedAt: AT, reason: "확인 안 됨", detail: "" }),
    card(3, at("응답 대기")), card(4, at("종료 · 사용자 중지")), card(5, at("세션 없음")),
  ]);
  assert.deepEqual(groups.map((g) => [g.id, g.title, g.cards.map((c) => c.number)]), [
    ["need", "내 응답 필요", [3]],
    ["active", "진행 · 멈춤", [1, 2, 4, 5]],
  ], "no 완료 card, so no done section");
  assert.deepEqual(overviewGroups([card(6, at("완료"))]).map((g) => g.id), ["done"]);
  assert.deepEqual(overviewGroups([]), []);
});
