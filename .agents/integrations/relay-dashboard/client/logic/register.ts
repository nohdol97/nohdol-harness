import type {
  PluginClientContext,
  PluginScreenContribution,
  PluginSidebarItemContribution,
} from "@getpaseo/plugin/client";
import type { ApprovalsOutput } from "../../shared/contracts";

// Client registration (spec R2, C35). React-free so node:test can load it (D25).

export const SCREEN_ID = "relay";
export const TITLE = "이어달리기 관제";

export function registerRelayClient(
  client: Pick<PluginClientContext, "addScreen" | "addSidebarHeaderItem" | "addCommandCenterItem">,
  components: { Screen: PluginScreenContribution["Component"]; SidebarItem: PluginSidebarItemContribution["Component"] },
): () => void {
  const cleanups = [
    client.addScreen({ id: SCREEN_ID, title: TITLE, Component: components.Screen }),
    client.addSidebarHeaderItem({ id: "relay-sidebar", title: TITLE, Component: components.SidebarItem }),
    client.addCommandCenterItem({
      id: "relay-open",
      title: `${TITLE} 열기`,
      icon: "Route",
      keywords: ["relay", "이어달리기", "에픽", "승인"],
      context: "global",
      onSelect: (context) => context.openScreen({ screenId: SCREEN_ID }),
    }),
  ];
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
