import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { ControlResult, IssueCreateInput, ProvidersOutput } from "../shared/control-contracts";
import { agentLink } from "./logic/agent-link";
import { ACTION_ICON, CREATE_ICON } from "./logic/icons";
import { afterCreate, createRequest, createTextState } from "./logic/issue-create";
import type { RegisterRepos } from "./logic/issue-register";
import { pickProvider } from "./logic/resume";
import { controlResultView } from "./logic/view";
import { Dropdown } from "./dropdown";
import { ModelPicker } from "./model-picker";
import { RepoPicker } from "./repo-picker";
import { Button, Lines, Muted, Warn, type Colors } from "./ui";

// 새 이슈 판 (spec R146~R155): repository → provider and model → text → 「만들기」 once → 「탭 열기」, 「새로 쓰기」.

const PROVIDERS_UNKNOWN = "제공자 목록 확인 안 됨 — 판을 닫았다 다시 열기";
const TEXT_TOO_LONG = "내용이 너무 김 — 6 KiB 이하로 줄이기";
const TEXT_LABEL = "이슈 내용";

const INPUT = (colors: Colors) => ({
  minHeight: 96, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0,
});

/** The panel without RPC wiring (the model dropdown aside); `providers` null means still reading; `initial` lets a test draw a later stage directly. */
export function CreatePanel({ colors, open, repos, providers, providersFailed, result, busy, navigation, initial, onCreate, onOpenTab, onReset, onClose }: {
  colors: Colors;
  /** A test draws this dropdown's list open first. */
  open?: "repo" | "provider" | "model";
  repos: RegisterRepos;
  providers: ProvidersOutput | null;
  providersFailed: boolean;
  result: ControlResult | null;
  busy: boolean;
  navigation: PluginScreenProps["navigation"];
  initial?: { repo?: string; provider?: string; text?: string };
  onCreate(input: IssueCreateInput): void;
  onOpenTab(agentId: string): void;
  onReset(): void;
  onClose(): void;
}) {
  // No repository or provider is chosen for the user (D82, D88).
  const [picked, setPicked] = useState<string | null>(initial?.repo ?? null);
  const [provider, setProvider] = useState<string | null>(initial?.provider ?? null);
  const [model, setModel] = useState("");
  const [text, setText] = useState(initial?.text ?? "");
  const repo = repos.fixed ?? picked;
  const request = createRequest(repo, providers ?? undefined, { provider, model, text });
  const outcome = result ? controlResultView("issue-create", result) : null;
  const { launched, agentId } = result ? afterCreate(result) : { launched: false, agentId: null };
  const link = agentId ? agentLink(navigation, agentId) : null;
  const unknown = providersFailed || (providers !== null && !providers.known);
  return (
    <View testID="create-panel" style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.accent }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 13, fontWeight: "700" }}>{CREATE_ICON.open.label}</Text>
        <Button label={ACTION_ICON.close.label} icon={ACTION_ICON.close} iconOnly onPress={onClose} colors={colors} />
      </View>
      <RepoPicker repos={repos} picked={picked} onPick={setPicked} colors={colors} startOpen={open === "repo"} />
      {providers === null && !providersFailed ? <Muted colors={colors}>제공자 읽는 중…</Muted> : null}
      {unknown ? <Warn colors={colors}>{PROVIDERS_UNKNOWN}</Warn> : null}
      {providers?.known ? (
        <>
          <Dropdown
            field="제공자" testID="provider" options={providers.providers.map(({ provider: p }) => ({ id: p, label: p }))} value={provider} colors={colors}
            startOpen={open === "provider"} onChange={(p) => {
              const next = pickProvider({ defaults: null }, p);
              setProvider(next.provider);
              setModel(next.model);
            }}
          />
          <ModelPicker provider={provider} value={model} onChange={setModel} colors={colors} startOpen={open === "model"} />
        </>
      ) : null}
      <TextInput
        testID="create-text"
        accessibilityLabel={TEXT_LABEL}
        placeholder={TEXT_LABEL}
        placeholderTextColor={colors.foregroundMuted}
        multiline
        value={text}
        onChangeText={setText}
        style={INPUT(colors)}
      />
      {createTextState(text) === "too-long" ? <Warn colors={colors}>{TEXT_TOO_LONG}</Warn> : null}
      <Button
        testID="create-run" label={CREATE_ICON.run.label} icon={CREATE_ICON.run} active disabled={request === null || busy || launched}
        onPress={() => { if (request) onCreate(request); }} colors={colors}
      />
      {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
      {agentId && link ? (
        <Button
          label={ACTION_ICON.agent.label} name={link.label} icon={ACTION_ICON.agent} disabled={!link.enabled}
          onPress={() => onOpenTab(agentId)} colors={colors}
        />
      ) : null}
      {launched ? (
        <Button
          testID="create-again" label={CREATE_ICON.again.label} icon={CREATE_ICON.again}
          onPress={() => {
            setText("");
            onReset();
          }} colors={colors}
        />
      ) : null}
    </View>
  );
}
