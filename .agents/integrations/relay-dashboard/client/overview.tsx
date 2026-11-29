import { useRpc, type PluginCommandCapabilities, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { epicRpc, overviewRpc, type OverviewOutput } from "../shared/contracts";
import { registerPreviewRpc, registerRpc, type RegisterInput } from "../shared/control-contracts";
import { RegisterPanel } from "./issue-register";
import { agentLink } from "./logic/agent-link";
import { useApprovals, useOverview } from "./query";
import { ACTION_ICON, type IconEntry, PARALLEL_ICON, RECORD_ICON, REGISTER_ICON, STATE_ICON } from "./logic/icons";
import { registerRepos, submitRegister } from "./logic/issue-register";
import { ago, overviewGroups, pendingFor, requestErrorText, type Sourced, staleAt, unknownLabel } from "./logic/view";
import { Button, CountPill, Data, Freshness, Gauge, Muted, PendingCallout, ProgressBar, StateBadge, ToneIcon, Warn, type Colors } from "./ui";

// 전체 현황 (spec R6, R32): 내 응답 필요 · 진행 · 멈춤 · 최근 완료 sections of cards, each in the server's order;
// the top row's 「이슈 등록」 opens the register panel in place (R50).

type Card = OverviewOutput["cards"][number];
type Pending = ReturnType<typeof pendingFor>;

export function Overview({ colors, compact, now, navigation, onOpen, onOpenApprovals }: {
  colors: Colors; compact: boolean; now: number; navigation: PluginScreenProps["navigation"]; onOpen(repo: string, issue: number): void; onOpenApprovals(): void;
}) {
  const query = useOverview();
  const approvals = useApprovals().data;
  const [registering, setRegistering] = useState(false);
  if (query.isPending) return <Muted testID="loading" colors={colors}>전체 현황을 읽는 중…</Muted>;
  if (!query.data) return <Warn colors={colors}>{requestErrorText(query.error)}</Warn>;
  const { repos, cards } = query.data;
  const registerable = registerRepos(query.data);
  const canRegister = registerable.choices.length > 0;
  // F-H12: no repository section, but an unread repository keeps one line (R4).
  const unread = repos.state === "unknown"
    ? [`저장소 목록 ${unknownLabel(repos.reason)}`]
    : repos.value.flatMap((r) => (r.read.state === "unknown" ? [`${r.repo} ${unknownLabel(r.read.reason)}`] : []));
  const pendingOf = (c: Card): Pending =>
    c.state.state !== "unknown" && c.state.value === "응답 대기" ? pendingFor(approvals, c.repo, c.number, now) : null;
  return (
    <View style={{ gap: 28 }}>
      <View style={{ gap: 12 }}>
        <Button
          testID="register-open" label={REGISTER_ICON.open.label} icon={REGISTER_ICON.open} active={registering && canRegister} disabled={!canRegister}
          name={canRegister ? undefined : `${REGISTER_ICON.open.label} · ${REGISTER_ICON.settings.label}`}
          onPress={() => setRegistering(!registering)} colors={colors}
        />
        {registering && canRegister ? (
          <RegisterSession repos={registerable} colors={colors} compact={compact} navigation={navigation} onClose={() => setRegistering(false)} />
        ) : null}
      </View>
      {query.isError ? <Warn colors={colors}>{requestErrorText(query.error)}</Warn> : null}
      {unread.map((line) => (
        <View key={line} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <ToneIcon entry={STATE_ICON.unknown} colors={colors} />
          <Data colors={colors} testID="warn" color={colors.foregroundMuted}>{line}</Data>
        </View>
      ))}
      {cards.length === 0 ? <Muted colors={colors}>보여 줄 에픽 없음</Muted> : null}
      {overviewGroups(cards).map((group) => {
        const need = group.id === "need";
        const kinds = group.cards.map((c) => pendingOf(c)?.kind);
        return (
          <View key={group.id} testID={`section:${group.id}`} style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
              {need ? <ToneIcon entry={STATE_ICON["응답 대기"]} colors={colors} /> : null}
              <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 15, fontWeight: "700" }}>{group.title}</Text>
              <CountPill count={String(group.cards.length)} color={need ? colors.statusWarning : colors.foregroundMuted} colors={colors} />
              {need ? (["confirm", "question"] as const).map((kind) => {
                const n = kinds.filter((k) => k === kind).length;
                return n === 0 ? null : (
                  <View key={kind} accessibilityLabel={`${RECORD_ICON[kind].label} ${n}`} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <ToneIcon entry={RECORD_ICON[kind]} colors={colors} />
                    <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{String(n)}</Data>
                  </View>
                );
              }) : null}
            </View>
            <View style={{ flexDirection: compact ? "column" : "row", flexWrap: "wrap", gap: 16 }}>
              {group.cards.map((card) => (
                <EpicCard
                  key={`${card.repo}#${card.number}`} card={card} pending={pendingOf(card)} colors={colors} compact={compact} now={now}
                  onOpen={() => onOpen(card.repo, card.number)} onOpenApprovals={onOpenApprovals}
                />
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function EpicCard({ card, pending, colors, compact, now, onOpen, onOpenApprovals }: {
  card: Card; pending: Pending; colors: Colors; compact: boolean; now: number; onOpen(): void; onOpenApprovals(): void;
}) {
  const state = card.state.state === "unknown" ? "unknown" : card.state.value;
  const chain = state === "unknown" ? null : state;
  const session = card.session;
  const last = session.state === "unknown" ? null : session.value;
  const ended = chain?.startsWith("종료") ?? false;
  const dim = (stale: boolean) => ({ opacity: stale ? 0.5 : 1 });
  const github = dim(staleAt(card.freshness, now));
  const values: Sourced<unknown>[] = [{ ...card.freshness, value: null }, card.state, session, ...(last ? [last.context] : [])];
  const activity = ago(card.updatedAt, now);
  const frame = {
    gap: 12, padding: 16, borderRadius: 10, backgroundColor: colors.surface1,
    borderWidth: chain === "응답 대기" ? 2 : 1, borderColor: chain === "응답 대기" ? colors.statusWarning : colors.border,
    ...(compact ? {} : { flex: 1, minWidth: 360, maxWidth: 480 }),
  };
  const body = (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <View style={{ paddingHorizontal: 6, borderRadius: 6, borderWidth: 1, borderColor: colors.border }}>
          <Data colors={colors} color={colors.foregroundMuted} size={12}>{`${card.repo} #${card.number}`}</Data>
        </View>
        <StateBadge state={state} colors={colors} />
      </View>
      <Data colors={colors} lines={2} size={16} bold>{card.title}</Data>
      {pending ? <PendingCallout pending={pending} colors={colors} onReview={onOpenApprovals} /> : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, ...github }}>
        <View style={{ flex: 1 }}><ProgressBar done={card.done} total={card.total} state={chain} colors={colors} /></View>
        <Data colors={colors} testID="value" size={12} bold>{`${card.done}/${card.total}`}</Data>
      </View>
      {session.state === "unknown" ? (
        <Data colors={colors} testID="warn" color={colors.foregroundMuted} size={12}>{unknownLabel(session.reason)}</Data>
      ) : last ? (
        <View style={{ gap: 6, ...dim(staleAt(session, now)) }}>
          <Data colors={colors} size={12}>{last.model ? `${last.provider} · ${last.model}` : last.provider}</Data>
          <Gauge context={last.context} alive={last.alive} waiting={chain === "응답 대기"} now={now} variant="card" colors={colors} />
        </View>
      ) : null}
      {card.latestNext ? (
        <View style={{ flexDirection: "row", gap: 8, ...github }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>다음</Text>
          <View style={{ flex: 1 }}><Data colors={colors} lines={2}>{card.latestNext}</Data></View>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
        <View accessibilityLabel={`${ACTION_ICON.activity.label} ${activity}`} style={{ flexDirection: "row", alignItems: "center", gap: 4, ...github }}>
          <ToneIcon entry={ACTION_ICON.activity} colors={colors} />
          <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{activity}</Data>
        </View>
        {card.parallel ? <Count entry={PARALLEL_ICON.parallel} name="병렬 후보" n={card.parallel} dim={github} colors={colors} /> : null}
        {card.lanesAlive ? <Count entry={PARALLEL_ICON.lane} name="살아 있는 병렬 레인" n={card.lanesAlive} dim={dim(staleAt(session, now))} colors={colors} /> : null}
        <Freshness values={values} now={now} colors={colors} />
        {ended ? (
          <Pressable
            testID="cta"
            accessibilityRole="button"
            accessibilityLabel="재개…"
            onPress={onOpen}
            style={({ pressed }) => ({
              minHeight: 44, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, justifyContent: "center",
              borderColor: colors.border, backgroundColor: colors.surface2, opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text style={{ color: colors.foreground, fontSize: 13, fontWeight: "600" }}>재개…</Text>
          </Pressable>
        ) : null}
      </View>
    </>
  );
  // A card with its own action (R32 — 승인 검토 / 답하기 / 재개…) is not one big button: a nested button is unreachable to assistive tech.
  if (pending || ended) return <View testID="card" style={frame}>{body}</View>;
  return (
    <Pressable
      testID="card"
      accessibilityRole="button"
      accessibilityLabel={`${card.repo} #${card.number} ${card.title}${card.parallel ? ` · 병렬 후보 ${card.parallel}` : ""}${card.lanesAlive ? ` · 살아 있는 병렬 레인 ${card.lanesAlive}` : ""} 상세`}
      onPress={onOpen}
      style={({ pressed }) => ({ ...frame, opacity: pressed ? 0.7 : 1 })}
    >
      {body}
    </Pressable>
  );
}

/** A count on the card (R44·R48): the icon and the number only, named for assistive tech. */
function Count({ entry, name, n, dim, colors }: { entry: IconEntry; name: string; n: number; dim: { opacity: number }; colors: Colors }) {
  return (
    <View accessibilityLabel={`${name} ${n}`} style={{ flexDirection: "row", alignItems: "center", gap: 4, ...dim }}>
      <ToneIcon entry={entry} colors={colors} />
      <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{String(n)}</Data>
    </View>
  );
}

/**
 * The register panel's wiring (R50–R57): 「미리 보기」 reads `relay.register-preview` afresh on every press (the latest
 * press wins), 「등록」 runs `submitRegister`, which re-reads like the other controls and stays pending until then.
 */
function RegisterSession({ repos, colors, compact, navigation, onClose }: {
  repos: { choices: string[]; fixed: string | null }; colors: Colors; compact: boolean; navigation: PluginScreenProps["navigation"]; onClose(): void;
}) {
  const readPreview = useRpc(registerPreviewRpc);
  const register = useRpc(registerRpc);
  const overview = useRpc(overviewRpc);
  const epic = useRpc(epicRpc);
  const queryClient = useQueryClient();
  // submitRegister takes the host's `rpc` shape; a screen has only the per-contract hooks, so this routes by contract.
  const rpc = ((contract: unknown, input: never) =>
    (contract === registerRpc ? register : contract === overviewRpc ? overview : epic)(input)) as PluginCommandCapabilities["rpc"];
  const preview = useMutation({ mutationFn: (target: { repo: string; issue: number }) => readPreview(target) });
  const send = useMutation({ mutationFn: (input: RegisterInput) => submitRegister({ rpc, queryClient }, input) });
  return (
    <View style={{ gap: 8 }}>
      <RegisterPanel
        colors={colors} compact={compact} repos={repos} preview={preview.data ?? null} result={send.data ?? null} busy={send.isPending}
        navigation={navigation} onClose={onClose}
        onPreview={(target) => {
          send.reset();
          preview.mutate(target);
        }}
        onRegister={(input) => send.mutate(input)}
        onOpenTab={(agentId) => {
          const link = agentLink(navigation, agentId);
          if (link.enabled) link.press();
        }}
      />
      {preview.isPending ? <Muted colors={colors}>미리 보기를 읽는 중…</Muted> : null}
      {preview.isError ? <Warn colors={colors}>{requestErrorText(preview.error)}</Warn> : null}
      {send.isError ? <Warn colors={colors}>{requestErrorText(send.error)}</Warn> : null}
    </View>
  );
}
