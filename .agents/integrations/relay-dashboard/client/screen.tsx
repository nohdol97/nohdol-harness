import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Approvals } from "./approvals";
import { EpicDetail } from "./epic";
import { pendingBadge, TITLE } from "./logic/register";
import { Overview } from "./overview";
import { queryClient, useApprovals, useRefresh } from "./query";
import { Button, Muted, Row } from "./ui";

// The one screen (spec R2): inner tabs 전체 현황 · 에픽 상세 · 승인 대기함, manual refresh (R4).

type Tab = "overview" | "epic" | "approvals";

export function Screen(props: PluginScreenProps) {
  return (
    <QueryClientProvider client={queryClient}>
      <RelayScreen {...props} />
    </QueryClientProvider>
  );
}

function RelayScreen({ theme, host, layout, navigation }: PluginScreenProps) {
  const colors = theme.colors;
  const [tab, setTab] = useState<Tab>("overview");
  const [selected, setSelected] = useState<{ repo: string; issue: number } | null>(null);
  const refresh = useRefresh(host.id);
  const badge = pendingBadge(useApprovals(host.id).data);
  const now = Date.now();
  const common = { host: host.id, colors, compact: layout.compact, now, navigation };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.surface0 }} contentContainerStyle={{ gap: 12, padding: layout.compact ? 12 : 24 }}>
      <View style={{ gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 20, fontWeight: "700" }}>{TITLE}</Text>
        <Muted colors={colors}>값 옆 「N분 전 확인」은 원본을 마지막으로 읽은 시각입니다. 10분이 넘으면 흐리게, 읽지 못했으면 「확인 안 됨」으로 표시합니다.</Muted>
        <Row compact={layout.compact}>
          <Button label="전체 현황" active={tab === "overview"} onPress={() => setTab("overview")} colors={colors} />
          <Button label={selected ? `에픽 상세 · ${selected.repo} #${selected.issue}` : "에픽 상세"} active={tab === "epic"} disabled={!selected} onPress={() => setTab("epic")} colors={colors} />
          <Button label={badge ? `승인 대기함 · ${badge}` : "승인 대기함"} active={tab === "approvals"} onPress={() => setTab("approvals")} colors={colors} />
          <Button label="지금 다시 읽기" onPress={refresh} colors={colors} />
        </Row>
      </View>
      {tab === "overview" ? <Overview host={host.id} colors={colors} now={now} onOpen={(repo, issue) => { setSelected({ repo, issue }); setTab("epic"); }} /> : null}
      {tab === "epic" && selected ? <EpicDetail {...common} repo={selected.repo} issue={selected.issue} /> : null}
      {tab === "approvals" ? <Approvals {...common} /> : null}
    </ScrollView>
  );
}
