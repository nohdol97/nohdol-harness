import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import type { ControlResult, RegisterInput, RegisterPreviewOutput } from "../shared/control-contracts";
import { agentLink } from "./logic/agent-link";
import { ACTION_ICON, REGISTER_ICON } from "./logic/icons";
import { ModelPicker } from "./model-picker";
import { resumeModelFor } from "./logic/resume";
import { afterRegister, parseIssueNumber, registerRequest, type RegisterRepos } from "./logic/issue-register";
import { controlResultView } from "./logic/view";
import { Button, Data, Lines, Muted, Row, Tag, Warn, type Colors } from "./ui";

// 이슈 등록 판 (spec R50~R58): repository and number → 「미리 보기」 → verdict, provider, prompt → 「등록」 once → 「탭 열기」.

/** U32: a session is left on an issue whose epic label was removed. */
const UNLABELED_SESSION = "epic 라벨이 없어 카드가 없음 — GitHub에서 라벨을 다시 붙이면 카드가 돌아옴";
/** D87: the panel's repository or number is not the one the preview answered for. */
const TARGET_MOVED = "저장소·번호가 미리 보기와 다름 — 「미리 보기」를 다시 누르세요";

const INPUT = (colors: Colors) => ({
  minHeight: 44, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.foreground, backgroundColor: colors.surface0,
});

/** The panel without RPC wiring; `initial` lets a test draw a later stage directly. */
export function RegisterPanel({ colors, compact = false, repos, preview, result, busy, navigation, initial, onPreview, onRegister, onOpenTab, onClose }: {
  colors: Colors;
  compact?: boolean;
  repos: RegisterRepos;
  preview: RegisterPreviewOutput | null;
  result: ControlResult | null;
  busy: boolean;
  navigation: PluginScreenProps["navigation"];
  initial?: { repo?: string; issue?: string; provider?: string };
  onPreview(target: { repo: string; issue: number }): void;
  onRegister(input: RegisterInput): void;
  onOpenTab(agentId: string): void;
  onClose(): void;
}) {
  // No repository is chosen for the user when there are several (D82).
  const [picked, setPicked] = useState<string | null>(initial?.repo ?? null);
  const [issueText, setIssueText] = useState(initial?.issue ?? "");
  const [provider, setProvider] = useState<string | null>(initial?.provider ?? null);
  const [model, setModel] = useState("");
  // The prompt starts as the preview's and stays the user's edit until another preview (target or fingerprint) arrives.
  const basis = preview ? `${preview.repo}#${preview.issue} ${preview.fingerprint}` : null;
  const [draft, setDraft] = useState({ prompt: preview?.prompt ?? "", basis });
  const prompt = draft.basis === basis ? draft.prompt : (preview?.prompt ?? "");
  const repo = repos.fixed ?? picked;
  const issue = parseIssueNumber(issueText);
  const target = repo !== null && issue !== null ? { repo, issue } : null;
  const request = preview && target ? registerRequest(preview, target, { provider, model, prompt }) : null;
  const moved = preview !== null && (target === null || target.repo !== preview.repo || target.issue !== preview.issue);
  const outcome = result ? controlResultView("register", result) : null;
  const agentId = result ? afterRegister(result).agentId : null;
  const link = agentId ? agentLink(navigation, agentId) : null;
  // A result whose run step succeeded left a session behind (R54·R55): registering again would launch a second one.
  const launched = result !== null && result.status !== "rejected" && result.steps.some((s) => s.step === "run" && s.ok);
  return (
    <View testID="register-panel" style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.accent }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 13, fontWeight: "700" }}>{REGISTER_ICON.open.label}</Text>
        <Button label={ACTION_ICON.close.label} icon={ACTION_ICON.close} iconOnly onPress={onClose} colors={colors} />
      </View>
      {repos.fixed ? (
        <Data colors={colors}>{repos.fixed}</Data>
      ) : (
        // R60·R80: section repositories by owner/name, then project repositories by directory name; an empty group is not drawn.
        [{ name: "관제 저장소", group: repos.choices.filter((c) => c.project === null) }, { name: "프로젝트", group: repos.choices.filter((c) => c.project !== null) }]
          .filter(({ group }) => group.length > 0)
          .map(({ name, group }) => (
            <View key={name} style={{ gap: 4 }}>
              <Muted colors={colors}>{name}</Muted>
              <Row compact={compact}>
                {group.map(({ repo: r, project }) => (
                  <Button key={r} testID="register-repo" label={project ?? r} name={r} active={picked === r} onPress={() => setPicked(r)} colors={colors} />
                ))}
              </Row>
            </View>
          ))
      )}
      <Row compact={compact}>
        <TextInput
          testID="register-issue"
          accessibilityLabel="이슈 번호"
          value={issueText}
          onChangeText={setIssueText}
          placeholder="이슈 번호"
          placeholderTextColor={colors.foregroundMuted}
          keyboardType="number-pad"
          style={{ ...INPUT(colors), minWidth: 120 }}
        />
        <Button
          testID="register-preview" label={REGISTER_ICON.preview.label} icon={REGISTER_ICON.preview} disabled={target === null || busy}
          onPress={() => { if (target) onPreview(target); }} colors={colors}
        />
      </Row>
      {preview?.title ? <Data colors={colors} lines={2} bold>{`#${preview.issue} ${preview.title}`}</Data> : null}
      {preview?.blocked ? (
        <View testID="register-verdict"><Tag entry={REGISTER_ICON[preview.blocked]} colors={colors} /></View>
      ) : null}
      {moved ? <Warn colors={colors}>{TARGET_MOVED}</Warn> : null}
      {preview?.blocked === "has-session" && preview.labeled === false ? <Warn colors={colors}>{UNLABELED_SESSION}</Warn> : null}
      {preview?.open ? (
        <>
          <Row compact={compact}>
            {preview.labeled === null ? null : (
              <Tag entry={preview.labeled ? REGISTER_ICON.labeled : preview.labelReady === false ? REGISTER_ICON["label-missing"] : REGISTER_ICON.unlabeled} colors={colors} />
            )}
            {preview.warnings.map((w) => <Tag key={w} entry={REGISTER_ICON[w]} colors={colors} />)}
          </Row>
          <Muted colors={colors}>제공자</Muted>
          <Row compact={compact}>
            {preview.providers.map(({ provider: p }) => (
              <Button key={p} label={p} active={provider === p} onPress={() => {
                setProvider(p);
                setModel(resumeModelFor({ defaults: null }, p));
              }} colors={colors} />
            ))}
          </Row>
          <ModelPicker provider={provider} value={model} onChange={setModel} colors={colors} />
          <TextInput
            accessibilityLabel="보낼 프롬프트"
            multiline
            value={prompt}
            onChangeText={(text) => setDraft({ prompt: text, basis })}
            style={{ ...INPUT(colors), minHeight: 96 }}
          />
          <Button
            testID="register-run" label={REGISTER_ICON.run.label} icon={REGISTER_ICON.run} active disabled={request === null || busy || launched}
            onPress={() => { if (request) onRegister(request); }} colors={colors}
          />
        </>
      ) : null}
      {outcome ? <Lines lines={outcome.lines} tone={outcome.tone} colors={colors} /> : null}
      {agentId && link ? (
        <Button
          label={ACTION_ICON.agent.label} name={link.label} icon={ACTION_ICON.agent} disabled={!link.enabled}
          onPress={() => onOpenTab(agentId)} colors={colors}
        />
      ) : null}
    </View>
  );
}
