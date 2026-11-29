import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { View } from "react-native";
import type { EpicOutput } from "../shared/contracts";
import { AgentLink } from "./agent-link";
import { Controls } from "./controls";
import { useEpic } from "./query";
import { contextView, epicWidePrs, githubUrl, prsByTask, requestErrorText, shown, unlinkedView } from "./logic/view";
import { Body, Button, Muted, Row, Section, Sourced, Warn, type Colors } from "./ui";

// 에픽 상세 (spec R7): checklist, PRs, progress logs, chain (option A), context, controls.

interface Props {
  host: string; repo: string; issue: number; colors: Colors; compact: boolean; now: number;
  navigation: PluginScreenProps["navigation"];
}

export function EpicDetail(props: Props) {
  const { host, repo, issue, colors, now } = props;
  const query = useEpic(host, repo, issue);
  if (query.isPending) return <Muted colors={colors}>{`${repo} #${issue} 읽는 중…`}</Muted>;
  if (query.isError) return <Warn colors={colors}>{requestErrorText(query.error)}</Warn>;
  const data = query.data;
  const epic = shown(data.epic, now);
  const state = shown(data.state, now);
  const url = epic.known ? githubUrl(epic.value.url) : null;
  return (
    <View style={{ gap: 12 }}>
      <Section title={epic.known ? epic.value.title : `${repo} #${issue}`} caption={`${repo} #${issue}`} colors={colors}>
        <Sourced value={epic} colors={colors} render={(e) => `${e.issueState} · 태스크 ${e.done}/${e.total}`} />
        <Sourced value={state} colors={colors} render={(s) => `체인 · ${s}`} />
        {url ? <Button label="GitHub 이슈 열기" onPress={() => void openExternalUrl(url)} colors={colors} /> : null}
      </Section>
      <Controls {...props} epic={data} />
      <Next epic={data} colors={colors} now={now} />
      <Chain {...props} epic={data} />
      <Tasks epic={data} colors={colors} now={now} />
      <Logs epic={data} colors={colors} now={now} />
    </View>
  );
}

function Next({ epic, colors, now }: { epic: EpicOutput; colors: Colors; now: number }) {
  const e = shown(epic.epic, now);
  if (!e.known) return <Section title="재개 지점" colors={colors}><Warn colors={colors}>{e.text}</Warn></Section>;
  const [latest] = e.value.logs;
  return (
    <Section title="재개 지점 · 다음 세션의 첫 행동" caption={e.caption} colors={colors}>
      <Body colors={colors} dim={e.dim}>{e.value.latestNext ?? "신뢰 진행 로그 없음 — 재개할 때 첫 행동을 직접 적으세요"}</Body>
      {latest ? <Muted colors={colors}>{`진행 로그 ${latest.date} · ${latest.author} · 완료: ${latest.done ?? "—"} · 막힘: ${latest.blocked ?? "—"}`}</Muted> : null}
    </Section>
  );
}

function Chain({ epic, colors, now, navigation, compact }: Props & { epic: EpicOutput }) {
  const chain = shown(epic.chain, now);
  return (
    <Section title="세션 체인" caption="Paseo 에이전트 · handoff-from 라벨로 연결" colors={colors}>
      {!chain.known ? <Warn colors={colors}>{chain.text}</Warn> : null}
      {chain.known && chain.value.nodes.length === 0 ? <Muted colors={colors}>세션 없음</Muted> : null}
      <Row compact={compact}>
        {chain.known ? chain.value.nodes.map((n, i) => {
          const ctx = contextView(n.context, n.alive, now);
          return (
            <View key={n.agentId} style={{ gap: 4, padding: 10, minWidth: 220, borderRadius: 8, borderWidth: n.alive ? 2 : 1, borderColor: n.alive ? colors.accent : colors.border, backgroundColor: colors.surface2, opacity: chain.dim ? 0.55 : 1 }}>
              <Body colors={colors}>{`S${i + 1} · ${n.alive ? "살아 있음" : "끝남"} · ${n.status}`}</Body>
              <Muted colors={colors}>{n.name}</Muted>
              <Muted colors={colors}>{`${n.provider}${n.model ? ` · ${n.model}` : ""}`}</Muted>
              <Muted colors={colors}>{`${n.createdAt} – ${n.endedAt ?? "진행 중"}`}</Muted>
              <Body colors={colors}>{`종료 · ${n.reason ?? "—"}`}</Body>
              <Muted colors={colors}>{`${ctx.label} · ${ctx.text}`}</Muted>
              <AgentLink navigation={navigation} agentId={n.agentId} colors={colors} />
            </View>
          );
        }) : null}
      </Row>
      <Muted colors={colors}>{chain.caption}</Muted>
    </Section>
  );
}

function Tasks({ epic, colors, now }: { epic: EpicOutput; colors: Colors; now: number }) {
  const e = shown(epic.epic, now);
  const prs = shown(epic.prs, now);
  if (!e.known) return <Section title="태스크" colors={colors}><Warn colors={colors}>{e.text}</Warn></Section>;
  const unlinked = prs.known ? unlinkedView(prs.value.unlinked) : null;
  const wide = prs.known ? epicWidePrs(prs.value.links) : [];
  return (
    <Section title="태스크" caption="이슈 본문 「## 태스크」 체크리스트 — 건너뛰기·순서 변경은 이슈에서 직접" colors={colors}>
      {e.value.tasks.map((t) => {
        const links = prs.known ? prsByTask(prs.value.links, t.id) : [];
        return (
          <View key={t.ordinal} style={{ gap: 2 }}>
            <Body colors={colors} dim={e.dim}>{`${t.done ? "☑" : "☐"} ${t.id ?? `#${t.ordinal}`} ${t.title}`}</Body>
            {!prs.known ? <Warn colors={colors}>{`PR ${prs.text}`}</Warn>
              : links.length ? <Muted colors={colors}>{links.map((l) => `PR #${l.number} ${l.state}`).join(" · ")}</Muted>
              : unlinked?.unknown ? <Warn colors={colors}>{unlinked.text}</Warn>
              : <Muted colors={colors}>{unlinked?.text}</Muted>}
          </View>
        );
      })}
      {wide.length ? <Muted colors={colors}>{`에픽 전체 PR · ${wide.map((l) => `#${l.number} ${l.state}`).join(" · ")}`}</Muted> : null}
      {e.value.taskOutOfFormat.map((line, i) => <Muted key={`oof${i}`} colors={colors}>{`형식 밖 · ${line}`}</Muted>)}
      <Muted colors={colors}>{prs.caption}</Muted>
    </Section>
  );
}

function Logs({ epic, colors, now }: { epic: EpicOutput; colors: Colors; now: number }) {
  const e = shown(epic.epic, now);
  if (!e.known) return null;
  return (
    <Section title="진행 로그" caption="이슈 코멘트 · 최신순 · 신뢰 작성자만" colors={colors}>
      {e.value.logs.length === 0 ? <Muted colors={colors}>신뢰 진행 로그 없음</Muted> : null}
      {e.value.logs.map((l) => (
        <View key={l.createdAt + l.author} style={{ gap: 2 }}>
          <Muted colors={colors}>{`### 진행 로그 (${l.date}) · ${l.author}`}</Muted>
          <Body colors={colors} dim={e.dim}>{`완료 · ${l.done ?? "—"}\n다음 · ${l.next ?? "—"}\n막힘 · ${l.blocked ?? "—"}${l.extra ? `\n${l.extra}` : ""}`}</Body>
        </View>
      ))}
      {e.value.untrusted.map((c, i) => <Muted key={`u${i}`} colors={colors}>{`신뢰 안 됨 · ${c.author} · ${c.text}`}</Muted>)}
      {e.value.outOfFormat.map((c, i) => <Muted key={`o${i}`} colors={colors}>{`형식 밖 · ${c.author} · ${c.text}`}</Muted>)}
    </Section>
  );
}
