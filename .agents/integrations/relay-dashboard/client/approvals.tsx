import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { TextInput, View } from "react-native";
import { answerRpc, approveRpc, closeRecordRpc, recheckRpc, rejectRpc } from "../shared/control-contracts";
import { AgentLink } from "./agent-link";
import { confirmView, ownerText, questionView, type ConfirmRecord, type QuestionRecord } from "./logic/approval";
import { ago, controlResultView, requestErrorText, shown, type ControlAction } from "./logic/view";
import { useApprovals, useBusy, useControl } from "./query";
import { Body, Button, Checkbox, Lines, Muted, Row, Section, Warn, type Colors } from "./ui";

// 승인 대기함 (spec R9, R19): one record at a time; the server re-reads and re-checks before sending (T7).

interface Common { host: string; colors: Colors; compact: boolean; now: number; navigation: PluginScreenProps["navigation"] }
type Shown = { tone: "ok" | "warn" | "error"; lines: string[] } | null;

function useOutcome(): [Shown, (action: ControlAction, p: Promise<Parameters<typeof controlResultView>[1]>) => void] {
  const [outcome, setOutcome] = useState<Shown>(null);
  return [outcome, (action, p) => void p.then((r) => setOutcome(controlResultView(action, r)), (e) => setOutcome({ tone: "error", lines: [requestErrorText(e)] }))];
}

export function Approvals(props: Common) {
  const { host, colors, now } = props;
  const query = useApprovals(host);
  if (query.isPending) return <Muted colors={colors}>승인 대기함을 읽는 중…</Muted>;
  if (query.isError) return <Warn colors={colors}>{requestErrorText(query.error)}</Warn>;
  const inbox = shown(query.data.inbox, now);
  if (!inbox.known) return <Section title="승인 대기함" caption={inbox.caption} colors={colors}><Warn colors={colors}>{inbox.text}</Warn></Section>;
  const { confirm, question, malformed } = inbox.value;
  return (
    <View style={{ gap: 12 }}>
      <Section title="사용자 확인 대기" caption={`오래 기다린 순 · ${inbox.caption}`} colors={colors}>
        {confirm.length === 0 ? <Muted colors={colors}>없음</Muted> : null}
        {confirm.map((r) => <ConfirmCard key={`${r.recordId}:${r.fingerprint}`} {...props} record={r} />)}
      </Section>
      <Section title="답해야 할 질문" caption="오래 기다린 순" colors={colors}>
        {question.length === 0 ? <Muted colors={colors}>없음</Muted> : null}
        {question.map((r) => <QuestionCard key={`${r.recordId}:${r.fingerprint}`} {...props} record={r} />)}
      </Section>
      {malformed > 0 ? <Warn colors={colors}>{`형식 밖 기록 ${malformed}건 — 표시하지 않음`}</Warn> : null}
    </View>
  );
}

function Header({ record, colors, now, navigation }: Common & { record: ConfirmRecord | QuestionRecord }) {
  const owner = ownerText(record);
  return (
    <View style={{ gap: 2 }}>
      <Muted colors={colors}>
        {`${record.kind === "confirm" ? "확인" : "질문"} · ${record.epic ? `${record.epic.repo} #${record.epic.issue}` : "에픽 없음"}${record.task ? ` · 태스크 ${record.task}` : ""} · 요청 ${ago(record.createdAt, now)} · 지문 ${record.fingerprint}`}
      </Muted>
      <AgentLink navigation={navigation} agentId={record.agentId} colors={colors} />
      {owner ? <Warn colors={colors}>{owner}</Warn> : null}
      <Body colors={colors}>{`무엇을 · ${record.what}`}</Body>
      <Body colors={colors}>{`왜 · ${record.why}`}</Body>
    </View>
  );
}

function ConfirmCard(props: Common & { record: ConfirmRecord }) {
  const { host, colors, compact, now, record } = props;
  const [checked, setChecked] = useState(false);
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [seen] = useState(record.fingerprint);
  const [outcome, show] = useOutcome();
  const busy = useBusy(host, record.agentId);
  const v = confirmView(record, { checked, typed, reason, seen, busy }, now);
  const ids = { agentId: record.agentId, recordId: record.recordId };
  const approve = useControl(approveRpc, host, record.agentId);
  const reject = useControl(rejectRpc, host, record.agentId);
  const recheck = useControl(recheckRpc, host, record.agentId);
  const close = useControl(closeRecordRpc, host, record.agentId);
  return (
    <View style={{ gap: 6, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}>
      <Header {...props} />
      <Body colors={colors}>{`영향 범위 · ${record.impact.join(" / ")}`}</Body>
      <Muted colors={colors}>{`영향 범위 측정 ${ago(record.impactCheckedAt, now)}`}</Muted>
      {v.expired ? <Warn colors={colors}>영향 범위 근거가 10분을 넘었습니다 — 승인을 닫습니다. 에이전트에게 다시 확인시키세요.</Warn> : null}
      <Body colors={colors}>{`되돌리는 방법 · ${record.undo}`}</Body>
      {record.irreversible ? <Warn colors={colors} danger>완전 복구 불가</Warn> : null}
      <Checkbox label="영향 범위와 되돌리는 방법을 확인했습니다" checked={checked} onChange={setChecked} colors={colors} />
      <Muted colors={colors}>{`확인을 위해 대상 이름 ${record.confirmWord} 을(를) 입력하세요`}</Muted>
      <TextInput accessibilityLabel="대상 이름" autoCapitalize="none" autoCorrect={false} value={typed} onChangeText={setTyped}
        style={{ minHeight: 44, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0 }} />
      <TextInput accessibilityLabel="거절 사유 (선택, 1,000자 이하)" multiline value={reason} onChangeText={setReason} placeholder="거절 사유 (선택)"
        placeholderTextColor={colors.foregroundMuted}
        style={{ padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0 }} />
      <Row compact={compact}>
        <Button label="이 1건 승인" active disabled={!v.approve} onPress={() => show("approve", approve.mutateAsync({ ...ids, fingerprint: seen, confirmWord: typed, impactChecked: true }))} colors={colors} />
        <Button label="거절 보내기" disabled={!v.reject} onPress={() => show("reject", reject.mutateAsync({ ...ids, fingerprint: seen, reason: reason.trim() === "" ? null : reason }))} colors={colors} />
        {v.showRecheck ? <Button label="다시 확인 요청" disabled={!v.recheck} onPress={() => show("recheck", recheck.mutateAsync(ids))} colors={colors} /> : null}
        {v.showCloseRecord ? <Button label="기록 닫기" danger disabled={!v.closeRecord} onPress={() => show("close-record", close.mutateAsync(ids))} colors={colors} /> : null}
      </Row>
      {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
    </View>
  );
}

function QuestionCard(props: Common & { record: QuestionRecord }) {
  const { host, colors, compact, record } = props;
  const [optionId, setOptionId] = useState<string | null>(null);
  const [freeText, setFreeText] = useState("");
  const [seen] = useState(record.fingerprint);
  const [outcome, show] = useOutcome();
  const busy = useBusy(host, record.agentId);
  const v = questionView(record, { optionId, freeText, seen, busy });
  const choice = v.answer;
  const ids = { agentId: record.agentId, recordId: record.recordId, fingerprint: seen };
  const answer = useControl(answerRpc, host, record.agentId);
  const close = useControl(closeRecordRpc, host, record.agentId);
  return (
    <View style={{ gap: 6, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}>
      <Header {...props} />
      <Row compact={compact}>
        {record.options.map((o) => (
          <Button key={o.id} label={o.suggested ? `${o.label} (에이전트 제안)` : o.label} active={optionId === o.id}
            onPress={() => setOptionId(optionId === o.id ? null : o.id)} colors={colors} />
        ))}
      </Row>
      {record.freeText ? (
        <TextInput accessibilityLabel="직접 답하기 (2,000자 이하)" multiline value={freeText} onChangeText={(t) => { setOptionId(null); setFreeText(t); }}
          placeholder="직접 답하기" placeholderTextColor={colors.foregroundMuted}
          style={{ padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0 }} />
      ) : null}
      <Row compact={compact}>
        <Button label="답 보내기" active disabled={choice === null} onPress={() => choice && show("answer", answer.mutateAsync({ ...ids, ...choice }))} colors={colors} />
        {v.showCloseRecord ? <Button label="기록 닫기" danger disabled={!v.closeRecord} onPress={() => show("close-record", close.mutateAsync({ agentId: record.agentId, recordId: record.recordId }))} colors={colors} /> : null}
      </Row>
      {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
    </View>
  );
}
