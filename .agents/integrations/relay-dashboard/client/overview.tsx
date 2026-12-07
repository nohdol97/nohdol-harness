import { useRpc, useSettings, type PluginCommandCapabilities, type PluginScreenProps } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { epicRpc, overviewRpc, type ApprovalsOutput, type ArchiveSetInput, type OverviewOutput } from "../shared/contracts";
import { issueCreateRpc, providersRpc, registerPreviewRpc, registerRpc, type IssueCreateInput, type RegisterInput } from "../shared/control-contracts";
import { relaySettings } from "../shared/settings";
import { CreatePanel } from "./issue-create";
import { RegisterPanel } from "./issue-register";
import { agentLink } from "./logic/agent-link";
import { AUTO_PARALLEL_FAILED, autoParallelDisabled, autoParallelOn, pressAutoParallel } from "./logic/auto-parallel";
import { useApprovals, useArchive, useArchiveSet, useOverview } from "./query";
import { ACTION_ICON, CREATE_ICON, type IconEntry, OVERVIEW_ICON, PARALLEL_ICON, RECORD_ICON, REGISTER_ICON, STATE_ICON } from "./logic/icons";
import { nextPanel } from "./logic/issue-create";
import { registerRepos, submitRegister, type RegisterRepos } from "./logic/issue-register";
import { keys } from "./logic/keys";
import {
  ago, archiveState, archiveView, type ArchiveView, overviewSections, type OverviewUi, pendingFor, requestErrorText, type Sourced, staleAt,
  toggleSection, unknownLabel,
} from "./logic/view";
import { Button, CountPill, Data, Freshness, Gauge, Muted, PendingCallout, ProgressBar, StateBadge, ToneIcon, Warn, type Colors } from "./ui";

// 전체 현황 (spec R6, R32, R82~R88): cards in project or status sections, each in the server's order, open until
// folded; a search over the answer already received; an archive that hides cards. The top row's 「이슈 등록」 opens the
// register panel in place (R50). The grouping, presses, query and archive toggle (`ui`) belong to the screen (D116).

type Card = OverviewOutput["cards"][number];
type Pending = ReturnType<typeof pendingFor>;

export function Overview({ colors, compact, now, navigation, ui, onUi, onOpen, onOpenApprovals }: {
  colors: Colors; compact: boolean; now: number; navigation: PluginScreenProps["navigation"]; ui: OverviewUi; onUi(ui: OverviewUi): void;
  onOpen(repo: string, issue: number): void; onOpenApprovals(): void;
}) {
  const query = useOverview();
  const approvals = useApprovals().data;
  const archive = useArchive();
  const setArchived = useArchiveSet();
  const [panel, setPanel] = useState<"register" | "create" | null>(null);
  const settings = useSettings(relaySettings);
  const [autoFailed, setAutoFailed] = useState(false);
  if (query.isPending) return <Muted testID="loading" colors={colors}>전체 현황을 읽는 중…</Muted>;
  if (!query.data) return <Warn colors={colors}>{requestErrorText(query.error)}</Warn>;
  const registerable = registerRepos(query.data);
  const canRegister = registerable.choices.length > 0;
  return (
    <OverviewBoard
      colors={colors} compact={compact} now={now} overview={query.data} approvals={approvals}
      archive={archiveView({ data: archive.data, isError: archive.isError })} ui={ui} onUi={onUi}
      {...archiveState(setArchived)}
      onArchive={(input) => setArchived.mutate(input)} onOpen={onOpen} onOpenApprovals={onOpenApprovals}
      actions={(
        <>
          <Button
            testID="register-open" label={REGISTER_ICON.open.label} icon={REGISTER_ICON.open} active={panel === "register" && canRegister} disabled={!canRegister}
            name={canRegister ? undefined : `${REGISTER_ICON.open.label} · ${REGISTER_ICON.settings.label}`}
            onPress={() => setPanel(nextPanel(panel, "register"))} colors={colors}
          />
          <Button
            testID="create-open" label={CREATE_ICON.open.label} icon={CREATE_ICON.open} active={panel === "create" && canRegister} disabled={!canRegister}
            name={canRegister ? undefined : `${CREATE_ICON.open.label} · ${REGISTER_ICON.settings.label}`}
            onPress={() => setPanel(nextPanel(panel, "create"))} colors={colors}
          />
          <Button
            testID="auto-parallel" label={OVERVIEW_ICON.autoParallel.label} icon={OVERVIEW_ICON.autoParallel} active={autoParallelOn(settings)}
            name={`${OVERVIEW_ICON.autoParallel.label} · ${autoParallelOn(settings) ? "켜짐" : "꺼짐"}`} disabled={autoParallelDisabled(settings)}
            onPress={() => void pressAutoParallel(settings, setAutoFailed)} colors={colors}
          />
        </>
      )}
      below={(
        <>
          {panel === "register" && canRegister ? (
            <RegisterSession repos={registerable} colors={colors} compact={compact} navigation={navigation} onClose={() => setPanel(null)} />
          ) : null}
          {panel === "create" && canRegister ? (
            <CreateSession repos={registerable} colors={colors} compact={compact} navigation={navigation} onClose={() => setPanel(null)} />
          ) : null}
          {query.isError ? <Warn colors={colors}>{requestErrorText(query.error)}</Warn> : null}
          {autoFailed || settings.saveError ? <Warn colors={colors}>{AUTO_PARALLEL_FAILED}</Warn> : null}
        </>
      )}
    />
  );
}

/**
 * The overview drawn from one `ui`, without memory of its own: every press asks `onUi` for the next one. `archive.keys`
 * null (unread) hides nothing and closes the archive buttons (D119); `busy` closes them until the answer (R88).
 */
export function OverviewBoard({ colors, compact, now, overview, approvals, archive, ui, onUi, busy, failure, onArchive, onOpen, onOpenApprovals, actions, below }: {
  colors: Colors; compact: boolean; now: number; overview: OverviewOutput; approvals: ApprovalsOutput | undefined; archive: ArchiveView;
  ui: OverviewUi; onUi(ui: OverviewUi): void; busy: boolean; failure: string | null; onArchive(input: ArchiveSetInput): void;
  onOpen(repo: string, issue: number): void; onOpenApprovals(): void; actions?: ReactNode; below?: ReactNode;
}) {
  const { repos, cards } = overview;
  // F-H12: no repository section, but an unread repository keeps one line (R4).
  const unread = repos.state === "unknown"
    ? [`저장소 목록 ${unknownLabel(repos.reason)}`]
    : repos.value.flatMap((r) => (r.read.state === "unknown" ? [`${r.repo} ${unknownLabel(r.read.reason)}`] : []));
  const pendingOf = (c: Card): Pending =>
    c.state.state !== "unknown" && c.state.value === "응답 대기" ? pendingFor(approvals, c.repo, c.number, now) : null;
  const { sections, searching, archivedCount } = overviewSections(cards, repos, ui, archive.keys);
  const project = ui.mode === "project";
  return (
    <View style={{ gap: 28 }}>
      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Toggle entry={OVERVIEW_ICON.project} selected={project} onPress={() => onUi({ ...ui, mode: "project" })} colors={colors} />
          <Toggle entry={OVERVIEW_ICON.status} selected={!project} onPress={() => onUi({ ...ui, mode: "status" })} colors={colors} />
          <View accessibilityLabel={OVERVIEW_ICON.search.label} style={{
            minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1,
            borderColor: colors.border, backgroundColor: colors.surface1,
          }}>
            <ToneIcon entry={OVERVIEW_ICON.search} colors={colors} />
            <TextInput
              accessibilityLabel="에픽 검색" placeholder={OVERVIEW_ICON.search.label} value={ui.query} autoCapitalize="none" autoCorrect={false}
              onChangeText={(query) => onUi({ ...ui, query })} placeholderTextColor={colors.foregroundMuted}
              style={{ minWidth: 160, color: colors.foreground, fontSize: 13 }}
            />
            {ui.query ? (
              <Button label={OVERVIEW_ICON.clear.label} icon={OVERVIEW_ICON.clear} iconOnly onPress={() => onUi({ ...ui, query: "" })} colors={colors} />
            ) : null}
          </View>
          {archivedCount > 0 || ui.archived ? (
            <Toggle entry={OVERVIEW_ICON.box} selected={ui.archived} count={archivedCount} onPress={() => onUi({ ...ui, archived: !ui.archived })} colors={colors} />
          ) : null}
          {actions}
        </View>
        {below}
      </View>
      {archive.warn ? <UnknownLine text={archive.warn} colors={colors} /> : null}
      {failure ? <Warn colors={colors} danger>{failure}</Warn> : null}
      {unread.map((line) => <UnknownLine key={line} text={line} colors={colors} />)}
      {ui.archived ? (
        // R88: with the toggle on, every card that is not archived — waiting ones included — is out of view; say so.
        <View testID="lines" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <ToneIcon entry={OVERVIEW_ICON.box} colors={colors} />
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>보관된 에픽만</Text>
        </View>
      ) : null}
      {sections.length === 0 && searching ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <ToneIcon entry={OVERVIEW_ICON.noMatch} colors={colors} />
          <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>{OVERVIEW_ICON.noMatch.label}</Text>
        </View>
      ) : null}
      {sections.length === 0 && !searching ? <Muted colors={colors}>보여 줄 에픽 없음</Muted> : null}
      {sections.map((section) => {
        const need = !project && section.key === "need";
        // The counts the head draws (R83): record kinds in 내 응답 필요, waiting and running cards in a project section.
        const marks = (need
          ? (["confirm", "question"] as const).map((kind) => ({ entry: RECORD_ICON[kind], n: section.cards.filter((c) => pendingOf(c)?.kind === kind).length }))
          : project
            ? (["응답 대기", "진행 중"] as const).map((state) => ({
              entry: STATE_ICON[state], n: section.cards.filter((c) => c.state.state !== "unknown" && c.state.value === state).length,
            }))
            : []).filter((m) => m.n > 0);
        // On the web the button's name replaces its inner text for assistive tech, so the name carries the counts too.
        const name = [section.title, String(section.cards.length), ...marks.map((m) => `${m.entry.label} ${m.n}`)].join(" · ");
        return (
          <View key={section.key} testID={`section:${section.key}`} style={{ gap: 12 }}>
            {/* R83: a heading holding one expand button; while searching every section is open and a press changes nothing (R85). */}
            <View accessibilityRole="header">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${name} ${section.expanded ? OVERVIEW_ICON.expanded.label : OVERVIEW_ICON.collapsed.label}`}
                accessibilityState={{ expanded: section.expanded, disabled: searching }}
                disabled={searching}
                onPress={searching ? undefined : () => onUi(toggleSection(ui, section.key, section.expanded))}
                style={({ pressed }) => ({
                  minHeight: 44, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, opacity: pressed ? 0.7 : 1,
                })}
              >
                <ToneIcon entry={section.expanded ? OVERVIEW_ICON.expanded : OVERVIEW_ICON.collapsed} colors={colors} />
                {need ? <ToneIcon entry={STATE_ICON["응답 대기"]} colors={colors} /> : null}
                {project ? (
                  <Data colors={colors} size={15} bold>{section.title}</Data>
                ) : (
                  <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "700" }}>{section.title}</Text>
                )}
                <CountPill count={String(section.cards.length)} color={need ? colors.statusWarning : colors.foregroundMuted} colors={colors} />
                {marks.map((m) => <Count key={m.entry.label} entry={m.entry} name={m.entry.label} n={m.n} dim={{ opacity: 1 }} colors={colors} />)}
              </Pressable>
            </View>
            {section.expanded ? (
              <View style={{ flexDirection: compact ? "column" : "row", flexWrap: "wrap", gap: 16 }}>
                {section.cards.map((card) => (
                  <EpicCard
                    key={`${card.repo}#${card.number}`} card={card} pending={pendingOf(card)} colors={colors} compact={compact} now={now}
                    archived={ui.archived && archive.keys !== null} archiveClosed={archive.keys === null || busy}
                    onArchive={() => onArchive({ repo: card.repo, issue: card.number, archived: !(ui.archived && archive.keys !== null) })}
                    onOpen={() => onOpen(card.repo, card.number)} onOpenApprovals={onOpenApprovals}
                  />
                ))}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/** A grouping or archive toggle (R82·R88): icon and name, selected in the run tone like an inner tab; `count` as a pill. */
function Toggle({ entry, selected, count, onPress, colors }: { entry: IconEntry; selected: boolean; count?: number; onPress(): void; colors: Colors }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count === undefined ? entry.label : `${entry.label} · ${count}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, paddingHorizontal: 12, borderRadius: 8, borderWidth: 1, flexDirection: "row", alignItems: "center", gap: 6,
        borderColor: selected ? colors.accent : colors.border, backgroundColor: selected ? colors.surface2 : colors.surface1, opacity: pressed ? 0.7 : 1,
      })}
    >
      <ToneIcon entry={selected ? { ...entry, tone: "run" } : entry} colors={colors} />
      <Text style={{ color: selected ? colors.foreground : colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>{entry.label}</Text>
      {count === undefined ? null : <CountPill count={String(count)} color={colors.foregroundMuted} colors={colors} />}
    </Pressable>
  );
}

/** A value that could not be read (R4): CircleHelp and grey text, not the warning color. */
function UnknownLine({ text, colors }: { text: string; colors: Colors }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <ToneIcon entry={STATE_ICON.unknown} colors={colors} />
      <Data colors={colors} testID="warn" color={colors.foregroundMuted}>{text}</Data>
    </View>
  );
}

function EpicCard({ card, pending, colors, compact, now, archived, archiveClosed, onArchive, onOpen, onOpenApprovals }: {
  card: Card; pending: Pending; colors: Colors; compact: boolean; now: number; archived: boolean; archiveClosed: boolean; onArchive(): void;
  onOpen(): void; onOpenApprovals(): void;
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
        <View style={{ flex: 1 }}><ProgressBar done={card.done} total={card.total} state={chain} running={session.state === "unknown" || !!last?.alive} colors={colors} /></View>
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
    </>
  );
  const archive = archived ? OVERVIEW_ICON.unarchive : OVERVIEW_ICON.archive;
  // D120: the footer row is the press area's sibling, so its buttons (재개…, 보관) are never inside another button.
  const footer = (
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
      <Button
        label={archive.label} icon={archive} iconOnly name={`${card.repo} #${card.number} ${archive.label}`} disabled={archiveClosed}
        onPress={onArchive} colors={colors}
      />
    </View>
  );
  // The body opens the detail unless the card has its own action (R32 — 승인 검토 / 답하기 / 재개…), which keeps it plain.
  return (
    <View testID="card" style={frame}>
      {pending || ended ? <View style={{ gap: 12 }}>{body}</View> : (
        <Pressable
          testID="card-open"
          accessibilityRole="button"
          accessibilityLabel={`${card.repo} #${card.number} ${card.title}${card.parallel ? ` · 병렬 후보 ${card.parallel}` : ""}${card.lanesAlive ? ` · 살아 있는 병렬 레인 ${card.lanesAlive}` : ""} 상세`}
          onPress={onOpen}
          style={({ pressed }) => ({ gap: 12, opacity: pressed ? 0.7 : 1 })}
        >
          {body}
        </Pressable>
      )}
      {footer}
    </View>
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
  repos: RegisterRepos; colors: Colors; compact: boolean; navigation: PluginScreenProps["navigation"]; onClose(): void;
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

/**
 * The new-issue panel's wiring (R146–R154): `relay.providers` is read afresh every time the panel opens (no reuse), 「만들기」 sends
 * `relay.issue-create` and nothing else — no re-read, since the session creates the issue later (R154).
 */
function CreateSession({ repos, colors, compact, navigation, onClose }: {
  repos: RegisterRepos; colors: Colors; compact: boolean; navigation: PluginScreenProps["navigation"]; onClose(): void;
}) {
  const readProviders = useRpc(providersRpc);
  const create = useRpc(issueCreateRpc);
  const providers = useQuery({ queryKey: keys.providers(), queryFn: () => readProviders({}), refetchInterval: false, staleTime: 0, gcTime: 0 });
  const send = useMutation({ mutationFn: (input: IssueCreateInput) => create(input) });
  return (
    <View style={{ gap: 8 }}>
      <CreatePanel
        colors={colors} compact={compact} repos={repos} providers={providers.data ?? null} providersFailed={providers.isError}
        result={send.data ?? null} busy={send.isPending} navigation={navigation} onClose={onClose}
        onCreate={(input) => send.mutate(input)}
        onReset={() => send.reset()}
        onOpenTab={(agentId) => {
          const link = agentLink(navigation, agentId);
          if (link.enabled) link.press();
        }}
      />
      {send.isError ? <Warn colors={colors}>{requestErrorText(send.error)}</Warn> : null}
    </View>
  );
}
