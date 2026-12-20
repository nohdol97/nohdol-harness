import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { PointerEvent } from "react-native";
import type { Group, WorkspaceRef } from "@getpaseo/plugin/client";
import { useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { type IconEntry, OVERVIEW_ICON, SIDEBAR_ICON, toneColor } from "./logic/icons";
import { ago } from "./logic/view";
import {
  partitionRows, PINNED_KEY, PINNED_LIMIT, PINNED_TITLE, rowView, SECTION_LIMIT, type RowView, type SidebarMode, WORKSPACE_QUERY,
} from "./logic/workspace-header";
import { Button, Data, Muted, ToneIcon, Warn, type Colors } from "./ui";

// 2026-12-16-relay-sidebar-view SV-R7·R8·R11~R13 (2026-12-21 view-switch revision): the sidebar view switches between the
// relay body and a workspace list drawn after Paseo's default list — never both at once.

/** SV-R7: the switch row above the chosen view; it does not scroll with it. */
export function SwitchHeader({ mode, onMode, colors }: { mode: SidebarMode; onMode(next: SidebarMode): void; colors: Colors }) {
  return (
    <View style={{ flexDirection: "row", gap: 4, paddingHorizontal: 12, paddingVertical: 4 }}>
      <SwitchButton entry={SIDEBAR_ICON.relay} active={mode === "relay"} onPress={() => onMode("relay")} colors={colors} />
      <SwitchButton entry={SIDEBAR_ICON.workspaces} active={mode === "workspaces"} onPress={() => onMode("workspaces")} colors={colors} />
    </View>
  );
}

function SwitchButton({ entry, active, onPress, colors }: { entry: IconEntry; active: boolean; onPress(): void; colors: Colors }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={entry.label}
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, paddingHorizontal: 12, borderRadius: 8, flexDirection: "row", alignItems: "center", gap: 6,
        backgroundColor: active ? colors.surface2 : undefined, opacity: pressed ? 0.7 : 1,
      })}
    >
      <ToneIcon entry={active ? { ...entry, tone: "run" } : entry} colors={colors} />
      <Text style={{ color: active ? colors.foreground : colors.foregroundMuted, fontSize: 13, fontWeight: "600" }}>{entry.label}</Text>
    </Pressable>
  );
}

/** Workspaces still worth a glance (not done): a later row of these stays out of 「더 보기」 (SV-R13). */
const LIVE_QUERY = { where: (w: PluginWorkspaceSnapshot) => !w.background && w.indicator !== "done" };

/** Archives one workspace; resolves to the failure text, or null when it went through (SV-R12). */
export type Archive = (ref: WorkspaceRef) => Promise<string | null>;

/**
 * SV-R8·R13: a 「고정됨」 section, then one section per project; each section folds on its header and shows up to its
 * limit before 「더 보기 N」. `hoverOnly` hides a row's archive button until the pointer is over it (SV-R12).
 */
export function WorkspaceList({ active, onOpen, onArchive, hoverOnly, now, colors }: {
  active: WorkspaceRef | null; onOpen(ref: WorkspaceRef): void; onArchive: Archive; hoverOnly: boolean; now: number; colors: Colors;
}) {
  const groups: readonly Group<WorkspaceRef>[] = useWorkspaces(WORKSPACE_QUERY);
  const live = new Set(useWorkspaces(LIVE_QUERY).map((ref) => ref.key));
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [more, setMore] = useState<Record<string, boolean>>({});
  return (
    <ScrollView testID="workspace-list" style={{ flex: 1, backgroundColor: colors.surface0 }} contentContainerStyle={{ gap: 2, padding: 8 }}>
      {groups.length === 0 ? <Muted colors={colors}>워크스페이스 없음</Muted> : null}
      {groups.map((group) => {
        const pinned = group.key === PINNED_KEY;
        const open = !folded[group.key];
        const keep = (ref: WorkspaceRef) => live.has(ref.key) || ref.key === active?.key;
        const limit = pinned ? PINNED_LIMIT : SECTION_LIMIT;
        const { shown, hidden } = partitionRows(group.items, limit, keep, Boolean(more[group.key]));
        const collapsible = partitionRows(group.items, limit, keep, false).hidden > 0;
        return (
          <View key={group.key} testID="workspace-section" style={{ gap: 2, paddingBottom: 8 }}>
            <SectionHeader title={pinned ? PINNED_TITLE : group.title ?? group.key} fixed={pinned} open={open} onPress={() => setFolded({ ...folded, [group.key]: open })} colors={colors} />
            {open ? shown.map((ref) => (
              <WorkspaceRow key={ref.key} workspace={ref} selected={ref.key === active?.key} onOpen={() => onOpen(ref)} onArchive={() => onArchive(ref)} hoverOnly={hoverOnly} now={now} colors={colors} />
            )) : null}
            {open && hidden > 0 ? <MoreLink label="더 보기" count={hidden} onPress={() => setMore({ ...more, [group.key]: true })} colors={colors} /> : null}
            {open && hidden === 0 && collapsible ? <MoreLink label="간단히" onPress={() => setMore({ ...more, [group.key]: false })} colors={colors} /> : null}
          </View>
        );
      })}
    </ScrollView>
  );
}

/** A section head (the default list's group header): project mark, name, chevron. */
function SectionHeader({ title, fixed, open, onPress, colors }: { title: string; fixed: boolean; open: boolean; onPress(): void; colors: Colors }) {
  const fold = open ? OVERVIEW_ICON.expanded : OVERVIEW_ICON.collapsed;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title} ${fold.label}`}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 8, borderRadius: 8, flexDirection: "row", alignItems: "center", gap: 6, opacity: pressed ? 0.7 : 1 })}
    >
      {fixed ? null : <ToneIcon entry={OVERVIEW_ICON.project} colors={colors} />}
      {fixed ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>{title}</Text>
      ) : (
        <Text testID="data" numberOfLines={1} style={{ color: colors.foregroundMuted, fontSize: 13, fontWeight: "500" }}>{title}</Text>
      )}
      <ToneIcon entry={fold} colors={colors} />
    </Pressable>
  );
}

function MoreLink({ label, count, onPress, colors }: { label: string; count?: number; onPress(): void; colors: Colors }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count === undefined ? label : `${label} ${count}`}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 4, opacity: pressed ? 0.7 : 1 })}
    >
      <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      {count === undefined ? null : <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{count}</Data>}
    </Pressable>
  );
}

/** SV-R11: the default list's left status mark — a ring while running, an alert for input, dots otherwise. */
function StatusMark({ view, colors }: { view: RowView; colors: Colors }) {
  const dot = (color: string, opacity = 1) => <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color, opacity }} />;
  const mark = view.indicator === "running" ? <View style={{ width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: colors.accent }} />
    : view.indicator === "needs_input" ? <Icon name={SIDEBAR_ICON.needsInput.icon} size={12} color={toneColor(colors, SIDEBAR_ICON.needsInput.tone)} />
    : view.indicator === "failed" ? dot(colors.statusDanger)
    : view.indicator === "attention" ? dot(colors.statusSuccess)
    : dot(colors.foregroundMuted, 0.3);
  return <View testID="status" accessibilityLabel={view.status} style={{ width: 16, height: 20, alignItems: "center", justifyContent: "center" }}>{mark}</View>;
}

/**
 * SV-R8·R11·R12: one workspace — status mark, name, the status time on pointers (the archive button takes its place on
 * hover; touch shows the button and no time), labels below; a worktree or a running agent asks before archiving.
 */
function WorkspaceRow({ workspace, selected, onOpen, onArchive, hoverOnly, now, colors }: {
  workspace: WorkspaceRef; selected: boolean; onOpen(): void; onArchive(): Promise<string | null>; hoverOnly: boolean; now: number; colors: Colors;
}) {
  const view = useWorkspace(workspace, rowView);
  const [hovered, setHovered] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // Gone from the app's state between the list and this row (archived elsewhere, say): nothing to draw.
  if (view === null) return null;
  const archive = async () => {
    setBusy(true);
    setFailure(null);
    const error = await onArchive();
    setBusy(false);
    setConfirming(false);
    setFailure(error);
  };
  const showArchive = !hoverOnly || hovered || confirming || busy;
  // The default list's hover: pointer enter/leave on a plain View (no tab stop), touch pointers ignored.
  const hover = (on: boolean) => (event: PointerEvent) => { if (event.nativeEvent.pointerType !== "touch") setHovered(on); };
  return (
    <View
      testID="workspace-row"
      onPointerEnter={hover(true)}
      onPointerLeave={hover(false)}
      style={{ borderRadius: 8, backgroundColor: selected || hovered ? colors.surface2 : undefined, paddingRight: 4, gap: 4 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${view.name} · ${view.status}`}
          accessibilityState={{ selected }}
          onPress={onOpen}
          style={({ pressed }) => ({ flex: 1, minHeight: 44, paddingVertical: 8, paddingLeft: 8, flexDirection: "row", gap: 8, opacity: pressed ? 0.7 : 1 })}
        >
          <StatusMark view={view} colors={colors} />
          <View style={{ flex: 1, gap: 4 }}>
            <Text testID="data" numberOfLines={1} style={{ color: colors.foreground, fontSize: 14, lineHeight: 20, opacity: selected || hovered ? 1 : 0.76 }}>{view.name}</Text>
            {view.labels ? <Data colors={colors} color={colors.foregroundMuted} size={12} lines={1}>{view.labels}</Data> : null}
          </View>
        </Pressable>
        {!showArchive && view.since ? <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{ago(view.since, now)}</Data> : null}
        {showArchive && !confirming ? (
          <Button iconOnly label={OVERVIEW_ICON.archive.label} name={`${view.name} ${OVERVIEW_ICON.archive.label}`} icon={OVERVIEW_ICON.archive} disabled={busy} colors={colors}
            onPress={() => (view.risks.length > 0 ? setConfirming(true) : void archive())} />
        ) : null}
      </View>
      {confirming ? (
        <View testID="archive-confirm" style={{ gap: 6, paddingLeft: 32, paddingBottom: 8 }}>
          {view.risks.map((risk) => <Warn key={risk} colors={colors}>{risk}</Warn>)}
          <View style={{ flexDirection: "row", gap: 6 }}>
            <Button label={OVERVIEW_ICON.archive.label} danger active disabled={busy} onPress={() => void archive()} colors={colors} />
            <Button label="취소" disabled={busy} onPress={() => setConfirming(false)} colors={colors} />
          </View>
        </View>
      ) : null}
      {failure ? <View style={{ paddingLeft: 32, paddingBottom: 8 }}><Warn colors={colors} danger>{`보관 실패: ${failure}`}</Warn></View> : null}
    </View>
  );
}
