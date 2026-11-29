import type { PluginScreenProps } from "@getpaseo/plugin/client";
import type { ControlResult } from "../shared/control-contracts";
import { type ReactNode, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { answerRpc, approveRpc, closeRecordRpc, recheckRpc, rejectRpc } from "../shared/control-contracts";
import { AgentLink } from "./agent-link";
import { confirmView, nextStage, ownerText, questionView, type ApprovalStage, type ConfirmRecord, type QuestionRecord } from "./logic/approval";
import { RECORD_ICON } from "./logic/icons";
import { ago, cardOutcome, goneRecordKeys, outcomeView, requestErrorText, type ControlAction, type ControlOutcome, type RecordOutcome, type Sourced, unknownLabel } from "./logic/view";
import { useApprovals, useBusy, useControl } from "./query";
import { Button, Checkbox, CountPill, Data, Freshness, Lines, Muted, Row, Section, Tag, Warn, type Colors } from "./ui";

// 승인 대기함 (spec R9, R19, R35): one record at a time; the server re-reads and re-checks before sending (T7).

interface Common {
  colors: Colors; compact: boolean; now: number; navigation: PluginScreenProps["navigation"];
  /** The header's epic chip (F-A5): opens that epic's detail. */
  onOpenEpic(repo: string, issue: number): void;
}
type Show = (action: ControlAction, p: Promise<ControlResult>) => void;
type Shown = { tone: "ok" | "warn" | "error"; lines: string[] } | null;
interface CardOutcome { outcome: Shown; show: Show }

export function Approvals(props: Common) {
  const { colors, now } = props;
  const query = useApprovals();
  // Outcomes live here, not in the cards: a record that vanishes (resolve) unmounts its card, and its
  // 「반영됨」 must still show (R20a, C43). Each render recomputes them from the latest inbox read.
  // Kept with the fingerprint it was sent for, so an updated record's new card never shows the old version's result.
  const [outcomes, setOutcomes] = useState<Record<string, RecordOutcome>>({});
  const card = ({ agentId, recordId, fingerprint }: { agentId: string; recordId: string; fingerprint: string }): CardOutcome => {
    const key = `${agentId}/${recordId}`;
    const set = (outcome: ControlOutcome) => setOutcomes((all) => ({ ...all, [key]: { fingerprint, outcome } }));
    const o = cardOutcome(outcomes[key], fingerprint);
    return {
      outcome: o ? outcomeView(o, { approvals: query.data }) : null,
      show: (action, p) => void p.then((result) => set({ action, result }), (error) => set({ error })),
    };
  };
  const gone = goneRecordKeys(Object.keys(outcomes), query.data);
  if (query.isPending) return <Muted testID="loading" colors={colors}>승인 대기함을 읽는 중…</Muted>;
  if (!query.data) return <Warn colors={colors}>{requestErrorText(query.error)}</Warn>;
  // A failed re-read keeps the data on screen with the error as one line above it (R41).
  const failure = query.isError ? <Warn colors={colors}>{requestErrorText(query.error)}</Warn> : null;
  const inbox = query.data.inbox;
  const fresh = <Freshness values={[inbox]} now={now} colors={colors} />;
  if (inbox.state === "unknown") {
    return <View style={{ gap: 12 }}>{failure}<Section title="승인 대기함" extra={fresh} colors={colors}><Data colors={colors} testID="warn" color={colors.foregroundMuted} size={12}>{unknownLabel(inbox.reason)}</Data></Section></View>;
  }
  const { confirm, question, malformed } = inbox.value;
  // F-A1: the two sections and their count pills stand in for the mockup's kind filter.
  const head = (count: number) => <><CountPill count={String(count)} color={colors.statusWarning} colors={colors} />{fresh}</>;
  return (
    <View style={{ gap: 12 }}>
      {failure}
      <Section title="사용자 확인 대기" extra={head(confirm.length)} colors={colors}>
        {confirm.length === 0 ? <Muted colors={colors}>없음</Muted> : null}
        {confirm.map((r) => <ConfirmCard key={`${r.recordId}:${r.fingerprint}`} {...props} {...card(r)} record={r} />)}
      </Section>
      <Section title="답해야 할 질문" extra={head(question.length)} colors={colors}>
        {question.length === 0 ? <Muted colors={colors}>없음</Muted> : null}
        {question.map((r) => <QuestionCard key={`${r.recordId}:${r.fingerprint}`} {...props} {...card(r)} record={r} />)}
      </Section>
      {gone.length ? (
        <Section title="보낸 뒤 사라진 기록" colors={colors}>
          {gone.map((key) => {
            const view = outcomeView(outcomes[key].outcome, { approvals: query.data });
            return <Lines key={key} lines={[`기록 ${key.split("/")[1]}`, ...view.lines]} tone={view.tone} colors={colors} />;
          })}
        </Section>
      ) : null}
      {malformed > 0 ? <Warn colors={colors}>{`형식 밖 기록 ${malformed}건 — 표시하지 않음`}</Warn> : null}
    </View>
  );
}

const ROW = { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 } as const;

/** 머리 줄 (F-A4·F-A5·F-A7): kind badge, 복구 불가, the epic chip, task, 「요청 N분 전」 and the tab button; no fingerprint (E4). */
function Header({ record, colors, now, navigation, onOpenEpic }: Common & { record: ConfirmRecord | QuestionRecord }) {
  const owner = ownerText(record);
  const { epic } = record;
  return (
    <View style={{ gap: 6 }}>
      <View style={ROW}>
        <Tag testID="kind" entry={RECORD_ICON[record.kind]} colors={colors} />
        {record.kind === "confirm" && record.irreversible ? <Tag entry={RECORD_ICON.irreversible} colors={colors} /> : null}
        {epic ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${epic.repo} #${epic.issue} 에픽 상세`}
            onPress={() => onOpenEpic(epic.repo, epic.issue)}
            style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, justifyContent: "center", borderColor: colors.border, opacity: pressed ? 0.7 : 1 })}
          >
            <Data colors={colors} color={colors.accent} size={12}>{`${epic.repo} #${epic.issue}`}</Data>
          </Pressable>
        ) : <Muted colors={colors}>에픽 없음</Muted>}
        {record.task ? <Chip colors={colors}><Data colors={colors} size={12}>{record.task}</Data></Chip> : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Muted colors={colors}>요청</Muted>
          <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{ago(record.createdAt, now)}</Data>
        </View>
        <AgentLink navigation={navigation} agentId={record.agentId} colors={colors} />
      </View>
      {owner ? <Warn colors={colors}>{owner}</Warn> : null}
      <Field label="무엇을" colors={colors}><Data colors={colors}>{record.what}</Data></Field>
      <Field label="왜" colors={colors}><Data colors={colors}>{record.why}</Data></Field>
    </View>
  );
}

function Chip({ colors, children }: { colors: Colors; children: ReactNode }) {
  return <View style={{ paddingHorizontal: 6, borderRadius: 6, borderWidth: 1, borderColor: colors.border }}>{children}</View>;
}

/** A label over its source text; the approval grounds are never cut (B4 exception). */
function Field({ label, extra, colors, children }: { label: string; extra?: ReactNode; colors: Colors; children: ReactNode }) {
  return (
    <View style={{ gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Muted colors={colors}>{label}</Muted>
        {extra}
      </View>
      {children}
    </View>
  );
}

const frame = (colors: Colors, border?: string) => ({ gap: 8, padding: 12, borderRadius: 8, borderWidth: border ? 2 : 1, borderColor: border ?? colors.border });

function ConfirmCard(props: Common & CardOutcome & { record: ConfirmRecord }) {
  const { colors, compact, now, record, outcome, show } = props;
  const [stage, setStage] = useState<ApprovalStage>("idle");
  const [seen] = useState(record.fingerprint);
  const busy = useBusy(record.agentId);
  const v = confirmView(record, { checked: false, typed: "", reason: "", seen, busy }, now);
  const ids = { agentId: record.agentId, recordId: record.recordId };
  const recheck = useControl(recheckRpc, record.agentId, record.epic);
  const close = useControl(closeRecordRpc, record.agentId, record.epic);
  // F-A8: the impact measurement as one freshness mark — a dot within 10 minutes, its time in the accessibility name.
  const measured: Sourced<null> = { state: v.expired ? "stale" : "fresh", source: "영향 범위 측정", checkedAt: record.impactCheckedAt, value: null };
  const move = (event: "start" | "reject" | "cancel") => setStage((s) => nextStage(s, event));
  return (
    <View style={frame(colors, stage === "confirm" ? colors.statusDanger : undefined)}>
      <Header {...props} />
      <Field label="영향 범위" extra={<Freshness values={[measured]} now={now} colors={colors} />} colors={colors}>
        {record.impact.map((item, i) => <Data key={i} colors={colors}>{item}</Data>)}
      </Field>
      {v.expired ? <Warn colors={colors}>{v.future ? "영향 범위 측정 시각이 미래입니다 — 만료로 처리해 승인을 닫습니다. 에이전트에게 다시 확인시키세요." : "영향 범위 근거가 10분을 넘었습니다 — 승인을 닫습니다. 에이전트에게 다시 확인시키세요."}</Warn> : null}
      <Field label="되돌리는 방법" colors={colors}><Data colors={colors}>{record.undo}</Data></Field>
      {stage === "idle" ? (
        <View testID="stage:idle">
          <Row compact={compact}>
            <Button label="거절…" disabled={!v.reject} onPress={() => move("reject")} colors={colors} />
            <Button label="승인 절차 시작" active disabled={!v.start} onPress={() => move("start")} colors={colors} />
            {v.showRecheck ? <Button label="다시 확인 요청" disabled={!v.recheck} onPress={() => show("recheck", recheck.mutateAsync(ids))} colors={colors} /> : null}
            {v.showCloseRecord ? <Button label="기록 닫기" danger disabled={!v.closeRecord} onPress={() => show("close-record", close.mutateAsync(ids))} colors={colors} /> : null}
          </Row>
        </View>
      ) : <ConfirmStageBody {...props} stage={stage} onCancel={() => move("cancel")} />}
      {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
    </View>
  );
}

/**
 * The confirm and reject stages of one confirm record (R35, R19). The check, the typed word and the reason live
 * here, so leaving the stage (취소) or a new fingerprint (the card's key) drops them. Exported for the render seam.
 */
export function ConfirmStageBody({ stage, record, colors, compact, now, show, onCancel }: {
  stage: Exclude<ApprovalStage, "idle">; record: ConfirmRecord; colors: Colors; compact: boolean; now: number;
  show: Show; onCancel(): void;
}) {
  const [checked, setChecked] = useState(false);
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [seen] = useState(record.fingerprint);
  const busy = useBusy(record.agentId);
  const v = confirmView(record, { checked, typed, reason, seen, busy }, now);
  const ids = { agentId: record.agentId, recordId: record.recordId, fingerprint: seen };
  const approve = useControl(approveRpc, record.agentId, record.epic);
  const reject = useControl(rejectRpc, record.agentId, record.epic);
  const input = { padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0 };
  const cancel = <Button label="취소" onPress={onCancel} colors={colors} />;
  if (stage === "reject") {
    return (
      <View testID="stage:reject" style={{ gap: 8 }}>
        <TextInput accessibilityLabel="거절 사유 (선택, 1,000자 이하)" multiline value={reason} onChangeText={setReason} placeholder="거절 사유 (선택)"
          placeholderTextColor={colors.foregroundMuted} style={input} />
        <Row compact={compact}>
          {cancel}
          <Button label="거절 보내기" disabled={!v.reject} onPress={() => show("reject", reject.mutateAsync({ ...ids, reason: reason.trim() === "" ? null : reason }))} colors={colors} />
        </Row>
      </View>
    );
  }
  return (
    <View testID="stage:confirm" style={{ ...frame(colors), borderColor: colors.statusDanger }}>
      <Checkbox testID="affirm" label="영향 범위와 되돌리는 방법을 확인했습니다" checked={checked} onChange={setChecked} colors={colors} />
      <TextInput accessibilityLabel="대상 이름" autoCapitalize="none" autoCorrect={false} value={typed} onChangeText={setTyped}
        placeholder={record.confirmWord} placeholderTextColor={colors.foregroundMuted} style={{ ...input, minHeight: 44 }} />
      <Row compact={compact}>
        {cancel}
        <Button testID="approve" label={`${record.confirmWord} 승인`} active danger disabled={!v.approve}
          onPress={() => show("approve", approve.mutateAsync({ ...ids, confirmWord: typed, impactChecked: true }))} colors={colors} />
      </Row>
    </View>
  );
}

function QuestionCard(props: Common & CardOutcome & { record: QuestionRecord }) {
  const { colors, compact, record, outcome, show } = props;
  const [optionId, setOptionId] = useState<string | null>(null);
  const [freeText, setFreeText] = useState("");
  const [seen] = useState(record.fingerprint);
  const busy = useBusy(record.agentId);
  const v = questionView(record, { optionId, freeText, seen, busy });
  const choice = v.answer;
  const ids = { agentId: record.agentId, recordId: record.recordId, fingerprint: seen };
  const answer = useControl(answerRpc, record.agentId, record.epic);
  const close = useControl(closeRecordRpc, record.agentId, record.epic);
  return (
    <View style={{ ...frame(colors), borderColor: colors.statusWarning }}>
      <Header {...props} />
      <Row compact={compact}>
        {record.options.map((o) => (
          <View key={o.id} style={ROW}>
            <Button label={o.label} active={optionId === o.id} onPress={() => setOptionId(optionId === o.id ? null : o.id)} colors={colors} />
            {/* F-A14: 「(에이전트 제안)」 as a chip beside the option, never inside the source text. */}
            {o.suggested ? <Chip colors={colors}><Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>제안</Text></Chip> : null}
          </View>
        ))}
      </Row>
      {record.freeText ? (
        <TextInput accessibilityLabel="직접 답하기 (2,000자 이하)" multiline value={freeText} onChangeText={(t) => { setOptionId(null); setFreeText(t); }}
          placeholder="직접 답하기" placeholderTextColor={colors.foregroundMuted}
          style={{ minHeight: 44, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0 }} />
      ) : null}
      <Row compact={compact}>
        <Button label="답 보내기" active disabled={choice === null} onPress={() => choice && show("answer", answer.mutateAsync({ ...ids, ...choice }))} colors={colors} />
        {v.showCloseRecord ? <Button label="기록 닫기" danger disabled={!v.closeRecord} onPress={() => show("close-record", close.mutateAsync({ agentId: record.agentId, recordId: record.recordId }))} colors={colors} /> : null}
      </Row>
      {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
    </View>
  );
}
