import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useAgents, usePaseo, useWorkspaces } from "@getpaseo/plugin/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { archiveWorkspace, openWorkspaceRef, screenNavigation } from "./logic/sidebar-view";
import { readSidebarMode, writeSidebarMode, type SidebarMode } from "./logic/workspace-header";
import { queryClient } from "./query";
import { RelayScreen } from "./screen";
import { SwitchHeader, WorkspaceList } from "./workspace-header";

// SV-R2·R3: the screen's body in the sidebar, always in the compact layout; the open-tab button goes through refs (SV-R4).
// SV-R7·R10 (2026-12-21): a switch header picks the relay body or the workspace list; the pick lives in module memory.
// SV-R12: archive goes through the host API; hover reveals the button only on wide web layouts (a pointer).

export function SidebarView({ theme, layout, active, navigation, dismiss }: PluginSidebarViewProps) {
  const agents = useAgents();
  const workspaces = useWorkspaces();
  const paseo = usePaseo();
  const [mode, setMode] = useState(readSidebarMode);
  const pick = (next: SidebarMode) => { writeSidebarMode(next); setMode(next); };
  return (
    <QueryClientProvider client={queryClient}>
      <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
        <SwitchHeader mode={mode} onMode={pick} colors={theme.colors} />
        {mode === "relay" ? (
          <RelayScreen activeAgentId={active.agent?.id} theme={theme} layout={{ ...layout, compact: true }}
            navigation={screenNavigation(agents, workspaces, navigation, dismiss)} onEpicWorkspace={(ref) => navigation.openWorkspace(ref)} />
        ) : (
          <WorkspaceList
            active={active.workspace} onOpen={(ref) => openWorkspaceRef(navigation, dismiss, ref)} onArchive={(ref) => archiveWorkspace(paseo, ref)}
            hoverOnly={layout.platform === "web" && !layout.compact} now={Date.now()} colors={theme.colors}
          />
        )}
      </View>
    </QueryClientProvider>
  );
}
