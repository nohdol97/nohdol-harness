import type { AgentRef, PluginPaseoApi, PluginScreenProps, PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";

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
      if (ref) openWorkspaceRef(navigation, dismiss, ref);
    },
  };
}

/** SV-R9: a ref the app's state gave — close the overlay first, then open it. */
export function openWorkspaceRef(navigation: Pick<PluginSidebarViewProps["navigation"], "openWorkspace">, dismiss: () => void, ref: WorkspaceRef): void {
  dismiss();
  navigation.openWorkspace(ref);
}

/**
 * SV-R12: archive through the host's API (no `force` — the SDK has none, so the daemon refuses a worktree with
 * uncommitted files rather than delete them). Resolves to the failure text, or null once the host reports it archived.
 */
export async function archiveWorkspace(paseo: Pick<PluginPaseoApi, "workspaces">, ref: WorkspaceRef): Promise<string | null> {
  try {
    const result = await paseo.workspaces.ref(ref).archive();
    return result.error ?? (result.archivedAt ? null : "보관되지 않음");
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
