import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { resumePreviewRpc, resumeRpc, type ResumePreviewOutput } from "../shared/control-contracts";
import { resumeBlockedText, resumeDrift, resumeModalView, resumeModelFor, resumeRequest } from "./logic/resume";
import { controlResultView, requestErrorText } from "./logic/view";
import { ACTION_ICON } from "./logic/icons";
import { keys } from "./logic/keys";
import { useBusy, useControl } from "./query";
import { Button, Lines, Muted, Row, Warn, type Colors } from "./ui";

// 재개 모달 (spec R14, R23 ③): server preview, editable prompt, provider choice with the manual-only note.

interface Props { repo: string; issue: number; colors: Colors; compact: boolean; onClose(): void }

export function ResumePanel(props: Props) {
  const { repo, issue, colors } = props;
  const rpc = useRpc(resumePreviewRpc);
  const preview = useQuery({ queryKey: keys.preview(repo, issue), queryFn: () => rpc({ repo, issue }), refetchInterval: false });
  return (
    <View style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.accent }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 13, fontWeight: "700" }}>프롬프트 미리 보기</Text>
        <Button label={ACTION_ICON.close.label} icon={ACTION_ICON.close} iconOnly onPress={props.onClose} colors={colors} />
      </View>
      {preview.isPending ? <Muted colors={colors}>미리 보기를 읽는 중…</Muted> : null}
      {preview.isError ? <Warn colors={colors}>{requestErrorText(preview.error)}</Warn> : null}
      {preview.data ? <ResumeForm {...props} preview={preview.data} reread={() => void preview.refetch()} /> : null}
    </View>
  );
}

function ResumeForm({ repo, issue, colors, compact, preview, reread }: Props & { preview: ResumePreviewOutput; reread(): void }) {
  const view = resumeModalView(preview);
  const blocked = resumeBlockedText(preview);
  const [provider, setProvider] = useState<string | null>(view.selected?.provider ?? null);
  const [model, setModel] = useState(view.selected?.model ?? "");
  // The text and the 「다음」 it was built from move together; a refetch never rewrites what the user edits (R14).
  const [draft, setDraft] = useState({ prompt: preview.prompt, basedOnNext: preview.next });
  const drift = resumeDrift(preview, draft.basedOnNext);
  const [outcome, setOutcome] = useState<{ tone: "ok" | "warn" | "error"; lines: string[] } | null>(null);
  const send = useControl(resumeRpc, preview.lastAgentId ?? "-", { repo, issue });
  const busy = useBusy(preview.lastAgentId);
  const request = resumeRequest(preview, { repo, issue }, { provider, model, ...draft });
  const submit = () => {
    if (request) send.mutateAsync(request).then((r) => setOutcome(controlResultView("resume", r)), (e) => setOutcome({ tone: "error", lines: [requestErrorText(e)] }));
  };
  return (
    <View style={{ gap: 8 }}>
      {blocked ? <Warn colors={colors}>{blocked}</Warn> : null}
      {drift ? <Warn colors={colors}>{drift}</Warn> : null}
      <Muted colors={colors}>제공자</Muted>
      <Row compact={compact}>
        {view.providerChoices.map((p) => (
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
      <Text testID="note" style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{view.note}</Text>
      <TextInput
        accessibilityLabel="보낼 프롬프트"
        multiline
        value={draft.prompt}
        onChangeText={(text) => setDraft({ ...draft, prompt: text })}
        style={{ minHeight: 96, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0 }}
      />
      <Row compact={compact}>
        <Button label="기본 프롬프트로" onPress={() => setDraft({ prompt: preview.prompt, basedOnNext: preview.next })} colors={colors} />
        <Button label="이슈 다시 읽기" onPress={reread} colors={colors} />
        <Button label="새 세션 띄우기" icon={ACTION_ICON.start} active disabled={request === null || send.isPending || busy} onPress={submit} colors={colors} />
      </Row>
      {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
    </View>
  );
}
