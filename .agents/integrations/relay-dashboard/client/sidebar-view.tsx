import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useAgents, useWorkspaces } from "@getpaseo/plugin/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { screenNavigation } from "./logic/sidebar-view";
import { queryClient } from "./query";
import { RelayScreen } from "./screen";

// SV-R2·R3: the screen's body in the sidebar, always in the compact layout; the open-tab button goes through refs (SV-R4).

export function SidebarView({ theme, layout, navigation, dismiss }: PluginSidebarViewProps) {
  const agents = useAgents();
  const workspaces = useWorkspaces();
  return (
    <QueryClientProvider client={queryClient}>
      <RelayScreen theme={theme} layout={{ ...layout, compact: true }} navigation={screenNavigation(agents, workspaces, navigation, dismiss)} />
    </QueryClientProvider>
  );
}
