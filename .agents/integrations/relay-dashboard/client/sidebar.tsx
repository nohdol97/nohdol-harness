import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { QueryClientProvider } from "@tanstack/react-query";
import { Text } from "react-native";
import { ACTION_ICON } from "./logic/icons";
import { pendingBadge, SCREEN_ID } from "./logic/register";
import { queryClient, useApprovals } from "./query";

// Sidebar row with the pending-record badge (spec R2, C35).

export function SidebarItem(props: PluginSidebarItemProps) {
  return (
    <QueryClientProvider client={queryClient}>
      <Item {...props} />
    </QueryClientProvider>
  );
}

function Item({ host, theme, currentScreen, openScreen }: PluginSidebarItemProps) {
  const badge = pendingBadge(useApprovals(host.id).data);
  return (
    <SidebarRow
      icon={ACTION_ICON.route.icon}
      active={currentScreen?.screenId === SCREEN_ID}
      onPress={() => openScreen({ screenId: SCREEN_ID })}
      trailing={badge ? <Text accessibilityLabel={`대기 ${badge}건`} style={{ color: theme.colors.statusWarning, fontSize: 12, fontWeight: "700" }}>{badge}</Text> : null}
    />
  );
}
