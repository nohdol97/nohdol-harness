import type { AgentRef, PluginScreenProps, PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";

// SV-R4: the body speaks the screen's navigation ({ agentId }); the sidebar's takes refs. Match the id in the app's refs,
// close the overlay first (`dismiss`), then open. No match (archived or deleted) — nothing is called (SV-D3).

export function screenNavigation(
  agents: readonly AgentRef[],
  workspaces: readonly WorkspaceRef[],
  navigation: PluginSidebarViewProps["navigation"],
  dismiss: () => void,
): NonNullable<PluginScreenProps["navigation"]> {
  return {
    openAgent: ({ agentId }) => {
      const ref = agents.find((r) => r.id === agentId);
      if (!ref) return;
      dismiss();
      navigation.openAgent(ref);
    },
    openWorkspace: ({ workspaceId }) => {
      const ref = workspaces.find((r) => r.id === workspaceId);
      if (!ref) return;
      dismiss();
      navigation.openWorkspace(ref);
    },
  };
}
