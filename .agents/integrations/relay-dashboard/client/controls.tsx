import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { EpicOutput } from "../shared/contracts";
import { cancelPauseRpc, messageRpc, pauseAfterTaskRpc, stopNowRpc } from "../shared/control-contracts";
import { AgentLink } from "./agent-link";
import { ACTION_ICON } from "./logic/icons";
import { MESSAGE_BEHAVIORS, canSendMessage, newMessageDraft, type MessageDraft } from "./logic/message";
import { chainControls, controlResultView, controlTarget, outcomeView, stopTargetOpen, pauseView, requestErrorText, type ControlAction, type ControlOutcome } from "./logic/view";
import { useBusy, useControl } from "./query";
import { ResumePanel } from "./resume";
import { Button, Data, Lines, Row, Section, Warn, type Colors } from "./ui";

// 체인 제어 (spec R14–R18). The server (T7) validates and runs; this only offers what chainControls opens.

interface Props {
  repo: string; issue: number; colors: Colors; compact: boolean; now: number;
  navigation: PluginScreenProps["navigation"]; epic: EpicOutput;
}

type Result = Parameters<typeof controlResultView>[1];

export function Controls(props: Props) {
  const { colors, compact, epic, navigation } = props;
  const target = controlTarget(epic);
  const busy = useBusy(target.lastAgentId);
  const c = chainControls(epic, busy);
  const key = target.lastAgentId ?? "-";
  const at = { repo: props.repo, issue: props.issue };
  const stop = useControl(stopNowRpc, key, at);
  const pause = useControl(pauseAfterTaskRpc, key, at);
  const cancel = useControl(cancelPauseRpc, key, at);
  const [asking, setAsking] = useState<{ agentId: string; label: string } | null>(null);
  const confirming = asking !== null && stopTargetOpen(asking.agentId, c);
  // A confirmation closed by rotation, an ended target or a change in flight is dropped, never shown again unasked.
  useEffect(() => {
    if (asking !== null && !confirming) setAsking(null);
  }, [asking, confirming]);
  // F-RS8 (D57): an ended chain whose resume opens starts with the panel open.
  const [resumeOpen, setResumeOpen] = useState(c.resume && epic.state.state !== "unknown" && epic.state.value.startsWith("종료"));
  const [outcome, setOutcome] = useState<ControlOutcome | null>(null);
  const run = (action: ControlAction, agentId: string | null, mutate: (input: { agentId: string }) => Promise<Result>) => {
    if (agentId) mutate({ agentId }).then((result) => setOutcome({ action, result }), (error) => setOutcome({ error }));
  };
  const marker = pauseView(epic);
  // Recomputed against each epic read: an honored marker or an ended session makes a stop 「반영됨」 (R20a, C43).
  const shownOutcome = outcome === null ? null : outcomeView(outcome, { epic });
  // F-K1: a named live session is 「→ 」 + its name (source text); every other branch is a conditional line.
  const heading = c.hint === null
    ? <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>→</Text><Data colors={colors}>{c.liveLabel}</Data></View>
    : <Warn colors={colors}>{c.hint}</Warn>;
  return (
    <Section title="체인 제어" extra={heading} colors={colors}>
      <Row compact={compact}>
        <Button label="시작/재개…" icon={ACTION_ICON.start} disabled={!c.resume} onPress={() => setResumeOpen(true)} colors={colors} />
        {c.cancelPause
          ? <Button label="예약 취소" icon={ACTION_ICON.pause} onPress={() => run("cancel-pause", c.lastAgentId, cancel.mutateAsync)} colors={colors} />
          : <Button label="현재 태스크 뒤 멈춤" icon={ACTION_ICON.pause} disabled={!c.pauseAfterTask} onPress={() => run("pause-after-task", c.liveAgentId, pause.mutateAsync)} colors={colors} />}
        <Button label="즉시 중지…" icon={ACTION_ICON.stop} danger disabled={!c.stopNow} onPress={() => c.liveAgentId && setAsking({ agentId: c.liveAgentId, label: c.liveLabel ?? c.liveAgentId })} colors={colors} />
        {c.lastAgentId ? <AgentLink navigation={navigation} agentId={c.lastAgentId} colors={colors} /> : null}
      </Row>
      {marker ? <Data colors={colors} testID="warn" color={colors.foregroundMuted}>{marker}</Data> : null}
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
    </Section>
  );
}

/** The 「메시지」 section (F-M3): the epic detail draws it beside the tasks, above the logs; it opens on the live last session. */
export function Message({ epic, colors, compact }: { epic: EpicOutput; colors: Colors; compact: boolean }) {
  const c = chainControls(epic, useBusy(controlTarget(epic).lastAgentId));
  return <MessagePanel agentId={c.liveAgentId} at={{ repo: epic.repo, issue: epic.number }} open={c.message} colors={colors} compact={compact} />;
}

function MessagePanel({ agentId, at, open, colors, compact }: {
  agentId: string | null; at: { repo: string; issue: number }; open: boolean; colors: Colors; compact: boolean;
}) {
  const send = useControl(messageRpc, agentId ?? "-", at);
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
  // F-M3: its own 「메시지」 section; with no default delivery, 「보내기」 stays closed until one is chosen (C20).
  return (
    <Section testID="section:message" title="메시지" extra={agentId ? null : <Warn colors={colors}>살아 있는 세션 없음</Warn>} colors={colors}>
      <View style={{ gap: 6, opacity: open ? 1 : 0.5 }}>
        <Row compact={compact}>
          {MESSAGE_BEHAVIORS.map((b) => (
            <Button key={b.behavior} label={b.label} name={b.detail} active={draft.behavior === b.behavior} disabled={!open}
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
        <Button label="보내기" icon={ACTION_ICON.send} disabled={!open || !canSendMessage(draft)} onPress={submit} colors={colors} />
        {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
      </View>
    </Section>
  );
}
