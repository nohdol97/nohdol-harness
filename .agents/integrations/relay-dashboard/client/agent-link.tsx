import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { agentLink } from "./logic/agent-link";
import { ACTION_ICON } from "./logic/icons";
import { Button, Data, type Colors } from "./ui";

// Paseo tab button (spec R18, F-N9): the agent icon + 「탭 열기」, named by agentLink's label; without navigation, the id's first 8 chars.

export function AgentLink({ navigation, agentId, colors, primary }: { navigation: PluginScreenProps["navigation"]; agentId: string; colors: Colors; primary?: boolean }) {
  const link = agentLink(navigation, agentId);
  if (!link.enabled) return <Data colors={colors} color={colors.foregroundMuted} size={12}>{agentId.slice(0, 8)}</Data>;
  return <Button primary={primary} label={ACTION_ICON.agent.label} name={link.label} icon={ACTION_ICON.agent} onPress={link.press} colors={colors} />;
}
