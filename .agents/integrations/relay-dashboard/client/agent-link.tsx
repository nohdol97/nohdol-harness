import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { agentLink } from "./logic/agent-link";
import { Button, Muted, type Colors } from "./ui";

// Paseo tab button (spec R18): navigation.openAgent only, otherwise the id as text.

export function AgentLink({ navigation, agentId, colors }: { navigation: PluginScreenProps["navigation"]; agentId: string; colors: Colors }) {
  const link = agentLink(navigation, agentId);
  if (!link.enabled) return <Muted colors={colors}>{link.label}</Muted>;
  return <Button label={link.label} onPress={link.press} colors={colors} />;
}
