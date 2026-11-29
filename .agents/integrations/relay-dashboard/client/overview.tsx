import { Pressable, Text, View } from "react-native";
import type { OverviewOutput } from "../shared/contracts";
import { useOverview } from "./query";
import { contextView, requestErrorText, shown } from "./logic/view";
import { Body, Muted, Section, Sourced, Warn, type Colors } from "./ui";

// 전체 현황 (spec R6): cards in the server's order — 내 응답 필요 → 진행 중 → 멈춤 → 완료.

type Card = OverviewOutput["cards"][number];

export function Overview({ host, colors, now, onOpen }: { host: string; colors: Colors; now: number; onOpen(repo: string, issue: number): void }) {
  const query = useOverview(host);
  if (query.isPending) return <Muted colors={colors}>전체 현황을 읽는 중…</Muted>;
  if (query.isError) return <Warn colors={colors}>{requestErrorText(query.error)}</Warn>;
  const repos = shown(query.data.repos, now);
  return (
    <View style={{ gap: 12 }}>
      <Section title="저장소" caption="epic 라벨 이슈 · 정렬: 내 응답 필요 → 진행 중 → 멈춤 → 완료" colors={colors}>
        <Sourced value={repos} colors={colors} render={(list) => list.map((r) => {
          const read = shown(r.read, now);
          return `${r.repo} · ${read.known ? `에픽 ${read.value}건` : read.text}`;
        }).join("\n") || "설정된 저장소 없음"} />
      </Section>
      {query.data.cards.length === 0 ? <Muted colors={colors}>보여 줄 에픽 없음</Muted> : null}
      {query.data.cards.map((card) => (
        <EpicCard key={`${card.repo}#${card.number}`} card={card} colors={colors} now={now} onOpen={() => onOpen(card.repo, card.number)} />
      ))}
    </View>
  );
}

function EpicCard({ card, colors, now, onOpen }: { card: Card; colors: Colors; now: number; onOpen(): void }) {
  const fresh = shown({ ...card.freshness, value: null }, now);
  const state = shown(card.state, now);
  const session = shown(card.session, now);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${card.repo} #${card.number} ${card.title} 상세`}
      onPress={onOpen}
      style={({ pressed }) => ({ gap: 6, padding: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1, opacity: pressed ? 0.7 : 1 })}
    >
      <Muted colors={colors}>{`${card.repo} #${card.number} · ${card.issueState}`}</Muted>
      <Text style={{ color: colors.foreground, fontSize: 15, fontWeight: "700", opacity: fresh.known && fresh.dim ? 0.55 : 1 }}>{card.title}</Text>
      <Body colors={colors} dim={fresh.known && fresh.dim}>{`태스크 ${card.done}/${card.total}`}</Body>
      <Sourced value={state} colors={colors} render={(s) => `체인 · ${s}`} />
      <Sourced value={session} colors={colors} render={(s) => {
        if (!s) return "세션 없음";
        const ctx = contextView(s.context, s.alive, now);
        return `${s.alive ? "현재 세션" : "마지막 세션"} · ${s.provider}${s.model ? ` · ${s.model}` : ""} · ${s.status} · ${ctx.label} ${ctx.text}`;
      }} />
      <Body colors={colors} dim={fresh.known && fresh.dim}>{`다음 · ${card.latestNext ?? "신뢰 진행 로그 없음"}`}</Body>
      <Muted colors={colors}>{fresh.caption}</Muted>
    </Pressable>
  );
}
