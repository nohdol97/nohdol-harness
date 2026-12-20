import type { Group, WorkspaceRef } from "@getpaseo/plugin/client";
import { useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import { Pressable, ScrollView, Text, View } from "react-native";
import { type IconEntry, SIDEBAR_ICON } from "./logic/icons";
import { type SidebarMode, WORKSPACE_QUERY, workspaceName } from "./logic/workspace-header";
import { Data, Muted, ToneIcon, type Colors } from "./ui";

// 2026-12-16-relay-sidebar-view SV-R7·R8 (2026-12-21 view-switch revision): the sidebar view switches between the relay
// body and a workspace list — never both at once.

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

/** SV-R8: foreground workspaces in project sections, the open one selected; a row opens its ref (SV-R9). */
export function WorkspaceList({ active, onOpen, colors }: { active: WorkspaceRef | null; onOpen(ref: WorkspaceRef): void; colors: Colors }) {
  const groups: readonly Group<WorkspaceRef>[] = useWorkspaces(WORKSPACE_QUERY);
  return (
    <ScrollView testID="workspace-list" style={{ flex: 1, backgroundColor: colors.surface0 }} contentContainerStyle={{ gap: 2, padding: 12 }}>
      {groups.length === 0 ? <Muted colors={colors}>워크스페이스 없음</Muted> : null}
      {groups.map((group) => (
        <View key={group.key} style={{ gap: 2 }}>
          <View style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
            <Data colors={colors} color={colors.foregroundMuted} size={12} lines={1} bold>{group.title ?? group.key}</Data>
          </View>
          {group.items.map((ref) => (
            <WorkspaceRow key={ref.key} workspace={ref} selected={ref.key === active?.key} onPress={() => onOpen(ref)} colors={colors} />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

function WorkspaceRow({ workspace, selected, onPress, colors }: { workspace: WorkspaceRef; selected: boolean; onPress(): void; colors: Colors }) {
  const name = useWorkspace(workspace, workspaceName);
  // Gone from the app's state between the list and this row: nothing to open.
  if (name === null) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, paddingHorizontal: 12, borderRadius: 8, justifyContent: "center",
        backgroundColor: selected ? colors.surface2 : undefined, opacity: pressed ? 0.7 : 1,
      })}
    >
      <Data colors={colors} lines={1}>{name}</Data>
    </Pressable>
  );
}
