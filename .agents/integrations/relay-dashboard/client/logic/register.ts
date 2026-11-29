import type {
  PluginClientContext,
  PluginScreenContribution,
  PluginSidebarItemContribution,
} from "@getpaseo/plugin/client";
import type { ApprovalsOutput } from "../../shared/contracts";
import { NotImplementedError } from "../../shared/not-implemented";

// Client registration (spec R2, C35). React-free so node:test can load it (D25).

export function registerRelayClient(
  client: Pick<PluginClientContext, "addScreen" | "addSidebarHeaderItem" | "addCommandCenterItem">,
  components: { Screen: PluginScreenContribution["Component"]; SidebarItem: PluginSidebarItemContribution["Component"] },
): () => void {
  throw new NotImplementedError("C35");
}

/** The sidebar badge: pending confirm+question count, null when none, "?" when the inbox is unknown. */
export function pendingBadge(approvals: ApprovalsOutput | undefined): string | null {
  throw new NotImplementedError("C35");
}
