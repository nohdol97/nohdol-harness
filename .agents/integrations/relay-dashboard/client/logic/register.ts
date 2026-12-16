import type {
  PluginClientContext,
  PluginScreenContribution,
  PluginSidebarItemContribution,
  PluginSidebarViewContribution,
} from "@getpaseo/plugin/client";
import type { ApprovalsOutput } from "../../shared/contracts";
import { startPreload } from "./preload";

// Client registration (spec R2, C35) and the preload's start (R40). React-free so node:test can load it (D25):
// the entry hands in the queryClient and AppState, the context's `rpc` is the default.

export const SCREEN_ID = "relay";
export const TITLE = "이어달리기 관제";

type PreloadDeps = Parameters<typeof startPreload>[0];

export function registerRelayClient(
  client: Pick<PluginClientContext, "addScreen" | "addSidebarHeaderItem" | "addSidebarView" | "addCommandCenterItem" | "rpc">,
  components: {
    Screen: PluginScreenContribution["Component"];
    SidebarItem: PluginSidebarItemContribution["Component"];
    SidebarView: PluginSidebarViewContribution["Component"];
  },
  deps: Partial<PreloadDeps> = {},
): () => void {
  const cleanups = [
    client.addScreen({ id: SCREEN_ID, title: TITLE, Component: components.Screen }),
    client.addSidebarHeaderItem({ id: "relay-sidebar", title: TITLE, Component: components.SidebarItem }),
    // SV-R1 (2026-12-16-relay-sidebar-view)
    client.addSidebarView({ id: "relay-sidebar-view", title: TITLE, description: "에픽·체인·승인 대기를 사이드바에", Component: components.SidebarView }),
    client.addCommandCenterItem({
      id: "relay-open",
      title: `${TITLE} 열기`,
      icon: "Route",
      keywords: ["relay", "이어달리기", "에픽", "승인"],
      context: "global",
      onSelect: (context) => context.openScreen({ screenId: SCREEN_ID }),
    }),
  ];
  // Without a queryClient or an AppState (a bare registration) there is nothing to preload into.
  const rpc = ((contract, input) => client.rpc(contract, input)) as PreloadDeps["rpc"];
  const preload = { rpc, ...deps };
  if (preload.queryClient && preload.appState) cleanups.push(startPreload(preload as PreloadDeps));
  return () => {
    for (const cleanup of cleanups) cleanup();
  };
}

/** The sidebar badge: pending confirm+question count, null when none, "?" when the inbox is unknown. */
export function pendingBadge(approvals: ApprovalsOutput | undefined): string | null {
  if (!approvals) return null;
  if (approvals.inbox.state === "unknown") return "?";
  const count = approvals.inbox.value.confirm.length + approvals.inbox.value.question.length;
  return count > 0 ? String(count) : null;
}
