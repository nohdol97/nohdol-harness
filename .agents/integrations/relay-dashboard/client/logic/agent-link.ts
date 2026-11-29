import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { NotImplementedError } from "../../shared/not-implemented";

// Open-tab button (spec R18, C36): only navigation.openAgent; without navigation the id is shown instead.

export function agentLink(
  navigation: PluginScreenProps["navigation"],
  agentId: string,
): { enabled: true; label: string; press(): void } | { enabled: false; label: string } {
  throw new NotImplementedError("C36");
}
