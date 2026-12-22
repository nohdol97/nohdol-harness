import { useAgents, useWorkspaces, type PluginScreenProps, type WorkspaceRef } from "@getpaseo/plugin/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { OverviewOutput } from "../shared/contracts";
import { Approvals } from "./approvals";
import { EpicDetail } from "./epic";
import { ACTION_ICON, type IconEntry } from "./logic/icons";
import { readFilters, readLastView, writeFilters, writeLastView, type Filters, type LastView } from "./logic/last-view";
import { pendingBadge, TITLE } from "./logic/register";
import type { Sourced } from "./logic/view";
import { Overview } from "./overview";
import { ParallelSession } from "./parallel";
import { MyPrs } from "./prs";
import { queryClient, useApprovals, useOverview, useRefresh } from "./query";
import { CountPill, Freshness, ToneIcon, type Colors } from "./ui";

// The one screen (spec R2): inner tabs 전체 현황 · 에픽 상세 · 승인 대기함 · 내 PR (2026-12-15-relay-my-prs MP-R7), manual refresh (R4).

export function Screen(props: PluginScreenProps) {
  return (
    <QueryClientProvider client={queryClient}>
      <RelayScreen theme={props.theme} layout={props.layout} navigation={props.navigation} />
    </QueryClientProvider>
  );
}

/** The body both the screen and the sidebar view draw (SV-R2). */
export function RelayScreen({ theme, layout, navigation, activeAgentId, onEpicWorkspace }: Pick<PluginScreenProps, "theme" | "layout" | "navigation"> & {
  activeAgentId?: string; onEpicWorkspace?(ref: WorkspaceRef): void;
}) {
  const colors = theme.colors;
  // LV-R2: the inner tab and epic open from the last view and write it back on every change.
  const [{ tab, selected }, setView] = useState(readLastView);
  const show = (view: LastView) => { writeLastView(view); setView(view); };
  const setTab = (next: LastView["tab"]) => show({ tab: next, selected });
  const open = (repo: string, issue: number) => show({ tab: "epic", selected: { repo, issue } });
  // The parallel panel (R48) belongs to the epic it was opened on; another epic's detail does not show it.
  const [parallel, setParallel] = useState<{ repo: string; issue: number; task: string } | null>(null);
  // MP-R22·R23 (2026-12-15-relay-my-prs, revising D116·D123·MP-D8): each tab's filters open from the module memory beside
  // the last view and write it back on every change — the overview's grouping, query and archive toggle (its section folds
  // last only while the screen is up), the one 「남은 것만」 value every epic shares (R92), the 「내 PR」 filters. Never saved (R5).
  const [overviewUi, setOverviewUi] = useRemembered("overview");
  const [remainingOnly, setRemainingOnly] = useRemembered("remainingOnly");
  const [prFilter, setPrFilter] = useRemembered("prs");
  const refresh = useRefresh(selected);
  const badge = pendingBadge(useApprovals().data);
  const overview = useOverview().data;
  const groups = useAgents({ groupBy: (agent) => agent.workspace.key });
  const workspaces = useWorkspaces({ where: (w) => !w.background && !w.archivingAt });
  // R167: remember the detail before the host can unmount the screen. Only a card press moves the workspace.
  const openCard = (repo: string, issue: number) => {
    open(repo, issue);
    const session = overview?.cards.find((c) => c.repo === repo && c.number === issue)?.session;
    if (!session || session.state === "unknown" || !session.value) return;
    const { agentId } = session.value;
    const group = groups.find((g) => g.items.some((agent) => agent.id === agentId));
    const workspace = workspaces.find((w) => w.key === group?.key);
    if (!workspace) return;
    if (onEpicWorkspace) onEpicWorkspace(workspace);
    else navigation?.openWorkspace({ workspaceId: workspace.id });
  };
  const now = Date.now();
  const common = { colors, compact: layout.compact, now, navigation };
  const padding = layout.compact ? 12 : 24;
  // F-H3 (B1): one freshness mark per source, over every value the overview read.
  const values = overview ? overviewValues(overview) : [];
  const marks = (["github", "paseo"] as const).map((source) => values.filter((v) => v.source === source)).filter((v) => v.length > 0);
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <View style={{ padding, paddingBottom: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 20, fontWeight: "700" }}>{TITLE}</Text>
        <Tab entry={ACTION_ICON.overview} active={tab === "overview"} onPress={() => setTab("overview")} colors={colors} />
        <Tab entry={ACTION_ICON.epic} active={tab === "epic"} disabled={!selected} onPress={() => setTab("epic")} colors={colors} />
        <Tab entry={ACTION_ICON.approvals} active={tab === "approvals"} count={badge} onPress={() => setTab("approvals")} colors={colors} />
        <Tab entry={ACTION_ICON.prs} active={tab === "prs"} onPress={() => setTab("prs")} colors={colors} />
        {layout.compact ? null : <View style={{ flex: 1 }} />}
        {marks.map((v) => <Freshness key={v[0].source} values={v} now={now} colors={colors} />)}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="지금 다시 읽기"
          onPress={refresh}
          style={({ pressed }) => ({
            minHeight: 44, minWidth: 44, borderRadius: 8, borderWidth: 1, alignItems: "center", justifyContent: "center",
            borderColor: colors.border, opacity: pressed ? 0.7 : 1,
          })}
        >
          <ToneIcon entry={ACTION_ICON.refresh} colors={colors} />
        </Pressable>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 12, padding }}>
        {tab === "overview" ? <Overview {...common} activeAgentId={activeAgentId} ui={overviewUi} onUi={setOverviewUi} onOpen={openCard} onOpenApprovals={() => setTab("approvals")} /> : null}
        {tab === "epic" && selected ? (
          <EpicDetail {...common} repo={selected.repo} issue={selected.issue} onOpenApprovals={() => setTab("approvals")} onParallel={(task) => setParallel({ ...selected, task })} remainingOnly={remainingOnly} onRemainingOnly={setRemainingOnly}>
            {parallel && parallel.repo === selected.repo && parallel.issue === selected.issue ? (
              <ParallelSession key={parallel.task} {...common} {...parallel} onClose={() => setParallel(null)} />
            ) : null}
          </EpicDetail>
        ) : null}
        {tab === "approvals" ? <Approvals {...common} onOpenEpic={open} /> : null}
        {tab === "prs" ? <MyPrs colors={colors} compact={layout.compact} now={now} filter={prFilter} onFilter={setPrFilter} /> : null}
      </ScrollView>
    </View>
  );
}

/** One remembered filter (MP-R23): its first value from the module memory, every change written there before the state. */
function useRemembered<K extends keyof Filters>(key: K): [Filters[K], (next: Filters[K]) => void] {
  const [value, setValue] = useState<Filters[K]>(() => readFilters()[key]);
  return [value, (next) => { writeFilters({ [key]: next }); setValue(next); }];
}

function overviewValues({ repos, cards }: OverviewOutput): Sourced<unknown>[] {
  return [
    repos, ...(repos.state === "unknown" ? [] : repos.value.map((r) => r.read)),
    ...cards.flatMap((c): Sourced<unknown>[] => [{ ...c.freshness, value: null }, c.state, c.session]),
  ];
}

/** An inner tab (F-H1): icon and short name, the pending count as a warning pill (F-H2). */
function Tab({ entry, active, disabled, count, onPress, colors }: {
  entry: IconEntry; active: boolean; disabled?: boolean; count?: string | null; onPress(): void; colors: Colors;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count ? `${entry.label} · ${count}` : entry.label}
      accessibilityState={{ disabled: Boolean(disabled), selected: active }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, paddingHorizontal: 12, borderRadius: 8, flexDirection: "row", alignItems: "center", gap: 6,
        backgroundColor: active ? colors.surface2 : undefined, opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <ToneIcon entry={active ? { ...entry, tone: "run" } : entry} colors={colors} />
      <Text style={{ color: active ? colors.foreground : colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>{entry.label}</Text>
      {count ? <CountPill count={count} color={colors.accentForeground} fill={colors.statusWarning} colors={colors} /> : null}
    </Pressable>
  );
}
