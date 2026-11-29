import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { TextInput, View } from "react-native";
import type { EpicOutput } from "../shared/contracts";
import { cancelPauseRpc, messageRpc, pauseAfterTaskRpc, stopNowRpc } from "../shared/control-contracts";
import { AgentLink } from "./agent-link";
import { MESSAGE_BEHAVIORS, canSendMessage, newMessageDraft, type MessageDraft } from "./logic/message";
import { chainControls, controlResultView, controlTarget, stopTargetOpen, pauseView, requestErrorText, type ControlAction } from "./logic/view";
import { useBusy, useControl } from "./query";
import { ResumePanel } from "./resume";
import { Body, Button, Lines, Muted, Row, Section, Warn, type Colors } from "./ui";

// 체인 제어 (spec R14–R18). The server (T7) validates and runs; this only offers what chainControls opens.

interface Props {
  host: string; repo: string; issue: number; colors: Colors; compact: boolean; now: number;
  navigation: PluginScreenProps["navigation"]; epic: EpicOutput;
}

type Result = Parameters<typeof controlResultView>[1];
type Outcome = { action: ControlAction; result: Result } | { error: unknown } | null;

export function Controls(props: Props) {
  const { host, colors, compact, epic, navigation } = props;
  const target = controlTarget(epic);
  const busy = useBusy(host, target.lastAgentId);
  const c = chainControls(epic, busy);
  const key = target.lastAgentId ?? "-";
  const stop = useControl(stopNowRpc, host, key);
  const pause = useControl(pauseAfterTaskRpc, host, key);
  const cancel = useControl(cancelPauseRpc, host, key);
  const [asking, setAsking] = useState<{ agentId: string; label: string } | null>(null);
  const confirming = asking !== null && stopTargetOpen(asking.agentId, c);
  // A confirmation closed by rotation, an ended target or a change in flight is dropped, never shown again unasked.
  useEffect(() => {
    if (asking !== null && !confirming) setAsking(null);
  }, [asking, confirming]);
  const [resumeOpen, setResumeOpen] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(null);
  const run = (action: ControlAction, agentId: string | null, mutate: (input: { agentId: string }) => Promise<Result>) => {
    if (agentId) mutate({ agentId }).then((result) => setOutcome({ action, result }), (error) => setOutcome({ error }));
  };
  const marker = pauseView(epic);
  const shownOutcome = outcome === null ? null : "error" in outcome
    ? { tone: "error" as const, lines: [requestErrorText(outcome.error)] }
    : controlResultView(outcome.action, outcome.result);
  return (
    <Section title="체인 제어" caption={c.hint} colors={colors}>
      <Row compact={compact}>
        <Button label="시작/재개…" onPress={() => setResumeOpen(true)} colors={colors} />
        {c.cancelPause
          ? <Button label="예약 취소" onPress={() => run("cancel-pause", c.lastAgentId, cancel.mutateAsync)} colors={colors} />
          : <Button label="현재 태스크 뒤 멈춤" disabled={!c.pauseAfterTask} onPress={() => run("pause-after-task", c.liveAgentId, pause.mutateAsync)} colors={colors} />}
        <Button label="즉시 중지…" danger disabled={!c.stopNow} onPress={() => c.liveAgentId && setAsking({ agentId: c.liveAgentId, label: c.liveLabel ?? c.liveAgentId })} colors={colors} />
        {c.lastAgentId ? <AgentLink navigation={navigation} agentId={c.lastAgentId} colors={colors} /> : null}
      </Row>
      {marker ? <Muted colors={colors}>{marker}</Muted> : null}
      {confirming ? (
        <View accessibilityRole="alert" style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.statusDanger }}>
          <Warn colors={colors} danger>{`${asking.label} (${asking.agentId}) 세션을 즉시 중지할까요?`}</Warn>
          <Warn colors={colors} danger>멈춤 표지 쓰기, paseo stop, 중지 문구 전송(interrupt)을 차례로 모두 시도합니다. 한 단계가 실패해도 다음 단계를 실행합니다.</Warn>
          <Row compact={compact}>
            <Button label="취소" onPress={() => setAsking(null)} colors={colors} />
            <Button label="중지 보내기" danger onPress={() => { setAsking(null); run("stop-now", asking.agentId, stop.mutateAsync); }} colors={colors} />
          </Row>
        </View>
      ) : null}
      {shownOutcome ? <Lines lines={shownOutcome.lines} tone={shownOutcome.tone} colors={colors} /> : null}
      {resumeOpen ? <ResumePanel {...props} onClose={() => setResumeOpen(false)} /> : null}
      <MessagePanel host={host} agentId={c.liveAgentId} open={c.message} colors={colors} compact={compact} />
    </Section>
  );
}

function MessagePanel({ host, agentId, open, colors, compact }: { host: string; agentId: string | null; open: boolean; colors: Colors; compact: boolean }) {
  const send = useControl(messageRpc, host, agentId ?? "-");
  const [draft, setDraft] = useState<MessageDraft>(newMessageDraft());
  const [outcome, setOutcome] = useState<{ tone: "ok" | "warn" | "error"; lines: string[] } | null>(null);
  const submit = () => {
    if (!agentId || !draft.behavior || !canSendMessage(draft)) return;
    send.mutateAsync({ agentId, behavior: draft.behavior, text: draft.text }).then((result) => {
      const view = controlResultView("message", result);
      setOutcome(view);
      if (!view.keepInput) setDraft(newMessageDraft());
    }, (error) => setOutcome({ tone: "error", lines: [requestErrorText(error)] }));
  };
  return (
    <View style={{ gap: 6, opacity: open ? 1 : 0.5 }}>
      <Body colors={colors}>{agentId ? `메시지 보내기 → ${agentId}` : "메시지 보내기 — 살아 있는 세션 없음"}</Body>
      <Muted colors={colors}>전달 방식을 직접 고르세요. 기본값은 없습니다.</Muted>
      <Row compact={compact}>
        {MESSAGE_BEHAVIORS.map((b) => (
          <Button key={b.behavior} label={`${b.label} — ${b.detail}`} active={draft.behavior === b.behavior} disabled={!open}
            onPress={() => setDraft({ ...draft, behavior: b.behavior })} colors={colors} />
        ))}
      </Row>
      <TextInput
        accessibilityLabel="세션에 보낼 메시지"
        editable={open}
        multiline
        value={draft.text}
        onChangeText={(text) => setDraft({ ...draft, text })}
        placeholder="세션에 덧붙일 지시 (8 KiB 이하)"
        placeholderTextColor={colors.foregroundMuted}
        style={{ minHeight: 64, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0 }}
      />
      <Button label="보내기" disabled={!open || !canSendMessage(draft)} onPress={submit} colors={colors} />
      {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
    </View>
  );
}
