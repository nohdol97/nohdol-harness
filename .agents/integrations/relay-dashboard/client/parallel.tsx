import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { parallelPreviewRpc, parallelRpc, type ControlResult, type ParallelPreviewOutput } from "../shared/control-contracts";
import { agentLink } from "./logic/agent-link";
import { ACTION_ICON } from "./logic/icons";
import { keys } from "./logic/keys";
import { resumeModelFor } from "./logic/resume";
import { controlResultView, parallelBlockedText, parallelDrift, parallelRequest, requestErrorText } from "./logic/view";
import { useBusy, useControl } from "./query";
import { Button, Lines, Muted, Row, Warn, type Colors } from "./ui";

// 병렬 세션 열기 (spec R47, R48): preview → confirm 「열기」 → run once → 「탭 열기」 the new session.

/** The open epic detail's parallel panel: reads the preview, runs the parallel RPC; the re-read follows the control (R41). */
export function ParallelSession({ repo, issue, task, colors, compact, navigation, onClose }: {
  repo: string; issue: number; task: string; colors: Colors; compact: boolean; navigation: PluginScreenProps["navigation"]; onClose(): void;
}) {
  const read = useRpc(parallelPreviewRpc);
  const preview = useQuery({ queryKey: keys.parallelPreview(repo, issue, task), queryFn: () => read({ repo, issue, task }), refetchInterval: false });
  // One parallel run per epic at a time, as the server's lock key (R47).
  const lock = `parallel:${repo}#${issue}`;
  const run = useControl(parallelRpc, lock, { repo, issue });
  const busy = useBusy(lock);
  const [result, setResult] = useState<ControlResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  if (!preview.data) {
    return (
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {preview.isError ? <Warn colors={colors}>{requestErrorText(preview.error)}</Warn> : <Muted colors={colors}>미리 보기를 읽는 중…</Muted>}
        <Button label={ACTION_ICON.close.label} icon={ACTION_ICON.close} iconOnly onPress={onClose} colors={colors} />
      </View>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <ParallelPanel
        colors={colors} compact={compact} preview={preview.data} result={result} busy={busy} onClose={onClose}
        onRun={(input) => {
          setError(null);
          run.mutateAsync({ repo, issue, ...input }).then(setResult, setError);
        }}
        onOpenTab={(agentId) => {
          const link = agentLink(navigation, agentId);
          if (link.enabled) link.press();
        }}
      />
      {error ? <Warn colors={colors}>{requestErrorText(error)}</Warn> : null}
    </View>
  );
}

/** The panel without RPC wiring (C84): editable prompt and provider, 「열기」 once, then 「탭 열기」 for the new session. */
export function ParallelPanel({ colors, compact = false, preview, result, busy, onRun, onClose, onOpenTab }: {
  colors: Colors;
  compact?: boolean;
  preview: ParallelPreviewOutput;
  result: ControlResult | null;
  busy: boolean;
  onRun(input: { task: string; expectedTask: string; prompt: string; provider: string; model: string | null; mode: string | null; thinking: string | null }): void;
  onClose(): void;
  onOpenTab(agentId: string): void;
}) {
  const [provider, setProvider] = useState<string | null>(preview.defaults?.provider ?? null);
  const [model, setModel] = useState(preview.defaults?.model ?? "");
  // The text and the task line it was built from move together; a refetch never rewrites what the user edits (R47).
  const [draft, setDraft] = useState({ prompt: preview.prompt, basedOnTask: preview.expectedTask });
  const request = parallelRequest(preview, { provider, model, ...draft });
  const blocked = parallelBlockedText(preview);
  const drift = parallelDrift(preview, draft.basedOnTask);
  const accepted = result?.status === "accepted" ? result : null;
  const outcome = result ? controlResultView("parallel", result) : null;
  // A `failed` result whose run step succeeded left a session behind (R47): opening again would launch a second one.
  const launched = result !== null && result.status !== "rejected" && result.steps.some((st) => st.step === "run" && st.ok);
  return (
    <View style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.accent }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 13, fontWeight: "700" }}>{`병렬 세션 · ${preview.task}`}</Text>
        <Button label={ACTION_ICON.close.label} icon={ACTION_ICON.close} iconOnly onPress={onClose} colors={colors} />
      </View>
      {blocked && !accepted ? <Warn colors={colors}>{blocked}</Warn> : null}
      {drift && !accepted ? <Warn colors={colors}>{drift}</Warn> : null}
      <Muted colors={colors}>제공자</Muted>
      <Row compact={compact}>
        {preview.providers.map(({ provider: p }) => (
          <Button key={p} label={p} active={provider === p} onPress={() => {
            setProvider(p);
            setModel(resumeModelFor(preview, p));
          }} colors={colors} />
        ))}
      </Row>
      <TextInput
        accessibilityLabel="모델"
        value={model}
        onChangeText={setModel}
        placeholder="모델 (비우면 제공자 기본값)"
        placeholderTextColor={colors.foregroundMuted}
        style={{ minHeight: 44, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0 }}
      />
      <TextInput
        accessibilityLabel="보낼 프롬프트"
        multiline
        value={draft.prompt}
        onChangeText={(text) => setDraft({ ...draft, prompt: text })}
        style={{ minHeight: 96, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0 }}
      />
      <Row compact={compact}>
        <Button label="기본 프롬프트로" onPress={() => setDraft({ prompt: preview.prompt, basedOnTask: preview.expectedTask })} colors={colors} />
        <Button
          label="열기" icon={ACTION_ICON.start} active disabled={request === null || busy || launched}
          onPress={() => { if (request) onRun(request); }} colors={colors}
        />
        {accepted?.newAgentId ? (
          <Button label={ACTION_ICON.agent.label} icon={ACTION_ICON.agent} onPress={() => onOpenTab(accepted.newAgentId!)} colors={colors} />
        ) : null}
      </Row>
      {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
    </View>
  );
}
