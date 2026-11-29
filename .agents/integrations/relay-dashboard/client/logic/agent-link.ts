import type { PluginScreenProps } from "@getpaseo/plugin/client";

// Open-tab button (spec R18, C36): only navigation.openAgent; without navigation the id is shown instead.

export function agentLink(
  navigation: PluginScreenProps["navigation"],
  agentId: string,
): { enabled: true; label: string; press(): void } | { enabled: false; label: string } {
  if (!navigation) return { enabled: false, label: `에이전트 ${agentId} — 이 앱에서는 탭 열기를 쓸 수 없음` };
  return { enabled: true, label: `Paseo 탭 열기 · ${agentId.slice(0, 8)}`, press: () => navigation.openAgent({ agentId }) };
}
