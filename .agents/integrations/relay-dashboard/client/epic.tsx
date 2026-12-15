import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { openExternalUrl } from "@getpaseo/plugin/client";
import { Fragment, type ReactNode, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ApprovalsOutput, EpicOutput } from "../shared/contracts";
import { AgentLink } from "./agent-link";
import { Controls, Message } from "./controls";
import { useApprovals, useEpic } from "./query";
import { ACTION_ICON, type IconEntry, NODE_ICON, OVERVIEW_ICON, PARALLEL_ICON, PR_ICON, REASON_ICON, TASK_ICON, toneColor } from "./logic/icons";
import {
  checkMissing, doneStats, epicWidePrs, foldLabel, foldEnded, heroView, isBlocked, laneOnly, logSummary, parallelView, pendingFor, plannedNode, prsByTask, repoUrl, requestErrorText, shown, taskHead,
  taskRows, timeRange, toggleOpen, type Sourced as SourcedValue,
} from "./logic/view";
import { Button, Data, Freshness, Gauge, Muted, PendingCallout, ProgressBar, Row, StateBadge, Tag, ToneIcon, Warn, type Colors } from "./ui";

// 에픽 상세 (spec R7, R31, R33, R34; 「화면 충실도」 F-D·F-N): header, resume point + gauge panel, chain, tasks + (message over logs).

interface Props {
  repo: string; issue: number; colors: Colors; compact: boolean; now: number;
  navigation: PluginScreenProps["navigation"];
  /** Opens the 승인 대기함 tab (the callout's 「승인 검토」). */
  onOpenApprovals(): void;
  /** A candidate task's 「병렬」 (R48): the screen opens the parallel panel for it. */
  onParallel(task: string): void;
  /** The 「남은 것만」 checkbox (R92): the screen holds the one value every epic shares. */
  remainingOnly: boolean;
  onRemainingOnly(on: boolean): void;
  /** The open parallel panel, drawn above the message panel (beside the tasks; under them when compact). */
  children?: ReactNode;
}

type Pass = { epic: EpicOutput; colors: Colors; now: number };

export function EpicDetail(props: Props) {
  const { repo, issue, colors, now, compact } = props;
  const query = useEpic(repo, issue);
  const approvals = useApprovals().data;
  if (query.isPending) return <Muted testID="loading" colors={colors}>{`${repo} #${issue} 읽는 중…`}</Muted>;
  if (!query.data) return <Warn colors={colors}>{requestErrorText(query.error)}</Warn>;
  const pass = { epic: query.data, colors, now };
  return (
    <View style={{ gap: 12 }}>
      {query.isError ? <Warn colors={colors}>{requestErrorText(query.error)}</Warn> : null}
      <Header {...pass} />
      <Controls {...props} epic={query.data} />
      <Row compact={compact}>
        <Hero {...pass} wide={!compact} approvals={approvals} onOpenApprovals={props.onOpenApprovals} />
        <ContextPanel key={`${repo}#${issue}`} {...pass} wide={!compact} />
      </Row>
      <Chain key={`${repo}#${issue}`} {...pass} compact={compact} navigation={props.navigation} />
      <Row compact={compact}>
        <Tasks key={`${repo}#${issue}`} {...pass} wide={!compact} approvals={approvals} onParallel={props.onParallel} remainingOnly={props.remainingOnly} onRemainingOnly={props.onRemainingOnly} />
        <View style={{ gap: 12, ...(compact ? {} : { flex: 1, minWidth: 320 }) }}>
          {props.children}
          <Message epic={query.data} colors={colors} compact={compact} />
          <Logs key={`${repo}#${issue}`} {...pass} />
        </View>
      </Row>
    </View>
  );
}

/** A titled section with its one freshness mark (B1); `wide` lets two share a row (F-D19). */
function Pane({ title, values, colors, now, wide, testID, border, children }: {
  title: string; values: SourcedValue<unknown>[]; colors: Colors; now: number; wide: boolean; testID?: string; border?: string; children: ReactNode;
}) {
  return (
    <View testID={testID} style={{
      gap: 8, padding: 14, borderRadius: 10, borderWidth: border ? 2 : 1, borderColor: border ?? colors.border, backgroundColor: colors.surface1,
      ...(wide ? { flex: 1, minWidth: 320 } : {}),
    }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 15, fontWeight: "700" }}>{title}</Text>
        <Freshness values={values} now={now} colors={colors} />
      </View>
      {children}
    </View>
  );
}

const ROW = { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 } as const;

function Header({ epic, colors, now }: Pass) {
  const e = shown(epic.epic, now);
  const url = e.known ? repoUrl(e.value.url, epic.repo, "issues") : null;
  return (
    <View style={{ gap: 8 }}>
      <View style={ROW}>
        <Data colors={colors} size={20} bold lines={2}>{e.known ? e.value.title : `${epic.repo} #${epic.number}`}</Data>
        <StateBadge state={epic.state.state === "unknown" ? "unknown" : epic.state.value} colors={colors} />
        {e.known && e.value.issueState === "CLOSED" ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: 12, paddingHorizontal: 6, borderRadius: 6, borderWidth: 1, borderColor: colors.border }}>닫힘</Text>
        ) : null}
        {url ? <Button label={ACTION_ICON.github.label} icon={ACTION_ICON.github} onPress={() => void openExternalUrl(url)} colors={colors} /> : null}
      </View>
      {e.known ? (
        <View style={ROW}>
          <View style={{ flex: 1 }}>
            <ProgressBar done={e.value.done} total={e.value.total} state={epic.state.state === "unknown" ? null : epic.state.value} running={!laneOnly(epic)} colors={colors} />
          </View>
          <Data colors={colors} testID="value" size={12}>{`${e.value.done}/${e.value.total}`}</Data>
        </View>
      ) : <Data colors={colors} testID="warn" color={colors.foregroundMuted}>{e.text}</Data>}
    </View>
  );
}

/** 재개 지점 (F-D5–F-D8): label and outline by state, the next action, a real 「막힘」, the pending callout, done figures. */
function Hero({ epic, colors, now, wide, approvals, onOpenApprovals }: Pass & { wide: boolean; approvals: ApprovalsOutput | undefined; onOpenApprovals(): void }) {
  const hero = heroView(epic);
  const e = shown(epic.epic, now);
  const pending = pendingFor(approvals, epic.repo, epic.number, now);
  const done = epic.state.state !== "unknown" && epic.state.value === "완료";
  const blocked = e.known ? e.value.logs[0]?.blocked ?? null : null;
  return (
    <Pane title="재개 지점" values={[epic.epic, epic.state, epic.chain]} colors={colors} now={now} wide={wide} testID="hero" border={hero.tone === "idle" ? colors.border : toneColor(colors, hero.tone)}>
      <Text style={{ color: toneColor(colors, hero.tone), fontSize: 13, fontWeight: "700" }}>{hero.label}</Text>
      {!e.known ? <Data colors={colors} testID="warn" color={colors.foregroundMuted}>{e.text}</Data> : (
        <View style={{ gap: 6, opacity: e.dim ? 0.5 : 1 }}>
          {e.value.latestNext ? <Data colors={colors} lines={4} size={20} bold>{e.value.latestNext}</Data> : null}
          {isBlocked(blocked) ? <Data colors={colors} testID="warn" color={colors.statusWarning}>{`막힘 · ${blocked}`}</Data> : null}
        </View>
      )}
      {pending ? <PendingCallout pending={pending} colors={colors} onReview={onOpenApprovals} /> : null}
      {done && e.known && epic.prs.state !== "unknown" && epic.chain.state !== "unknown" ? <DoneStats epic={epic} colors={colors} /> : null}
    </Pane>
  );
}

function DoneStats({ epic, colors }: { epic: EpicOutput; colors: Colors }) {
  const s = doneStats(epic);
  const stats: [IconEntry, string][] = [
    [ACTION_ICON.tasks, s.tasks], [ACTION_ICON.merged, String(s.merged)], [ACTION_ICON.sessions, String(s.sessions)], [ACTION_ICON.span, s.span ?? "—"],
  ];
  return (
    <View style={ROW}>
      {stats.map(([entry, value]) => (
        <View key={entry.label} testID="stat" accessibilityLabel={`${entry.label} ${value}`} style={{ flexDirection: "row", alignItems: "center", gap: 6, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}>
          <ToneIcon entry={entry} colors={colors} />
          <Data colors={colors} testID="value" bold>{value}</Data>
        </View>
      ))}
    </View>
  );
}

/** 게이지 판 holding its own fold (R140): another epic starts folded, nothing is written to disk. */
function ContextPanel(props: Pass & { wide: boolean }) {
  const [open, setOpen] = useState(false);
  return <ContextView {...props} open={open} onToggle={() => setOpen(!open)} />;
}

/**
 * 게이지 판 (R31, F-D10–F-D12): live sessions on the full gauge; ended ones as 「마지막 측정값」 small bars, all behind
 * 「이전 세션 N개」 (R140, D173). The freshness mark still counts every session, folded ones too.
 */
export function ContextView({ epic, colors, now, wide, open, onToggle }: Pass & { wide: boolean; open: boolean; onToggle(): void }) {
  const chain = shown(epic.chain, now);
  const nodes = chain.known ? chain.value.nodes : [];
  const waiting = epic.state.state !== "unknown" && epic.state.value === "응답 대기";
  const live = nodes.flatMap((n, i) => (n.alive ? [{ n, s: i + 1 }] : []));
  const fold = foldEnded(nodes, (n) => n.alive);
  const drawn = open ? fold.hidden.map((i) => ({ n: nodes[i], s: i + 1 })) : [];
  return (
    <Pane title="컨텍스트 사용량" values={[epic.chain, ...nodes.map((n) => n.context)]} colors={colors} now={now} wide={wide}>
      {!chain.known ? <Data colors={colors} testID="warn" color={colors.foregroundMuted}>{chain.text}</Data> : null}
      {live.map(({ n, s }) => (
        <View key={n.agentId} style={{ gap: 4 }}>
          <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{`S${s}`}</Data>
          <Gauge context={n.context} alive waiting={waiting} now={now} variant="panel" colors={colors} />
        </View>
      ))}
      {chain.known && live.length === 0 ? <Text style={{ color: colors.foregroundMuted, fontSize: 13 }}>실행 중인 세션 없음</Text> : null}
      <Fold label={foldLabel("session", fold.hidden.length)} open={open} onToggle={onToggle} colors={colors} />
      {drawn.map(({ n, s }) => (
        <View key={n.agentId} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{`S${s}`}</Data>
          <View style={{ flex: 1 }}>
            <Gauge context={n.context} alive={false} waiting={false} now={now} variant="last" colors={colors} />
          </View>
        </View>
      ))}
    </Pane>
  );
}

function Arrow({ colors }: { colors: Colors }) {
  return (
    <View testID="arrow" accessibilityLabel={ACTION_ICON.arrow.label} style={{ justifyContent: "center" }}>
      <ToneIcon entry={ACTION_ICON.arrow} colors={colors} />
    </View>
  );
}

type ChainNode = Extract<EpicOutput["chain"], { state: "fresh" | "stale" }>["value"]["nodes"][number];

/** One session node (F-N1–F-N10): S-number, state badge, model, time range, end reason and the only button 「탭 열기」. */
function Node({ n, s, badge, dim, colors, navigation }: {
  n: ChainNode; s: number; badge: IconEntry; dim: boolean; colors: Colors; navigation: PluginScreenProps["navigation"];
}) {
  const reason = n.reason ? REASON_ICON[n.reason] : null;
  return (
    <View testID="node" style={{
      gap: 4, padding: 10, minWidth: 200, borderRadius: 8, borderWidth: n.alive ? 2 : 1,
      borderColor: n.alive ? toneColor(colors, badge.tone) : colors.border, backgroundColor: colors.surface2, opacity: dim ? 0.5 : 1,
    }}>
      <View style={ROW}>
        <Data colors={colors} testID="value" bold>{`S${s}`}</Data>
        <Tag entry={badge} colors={colors} />
      </View>
      <Data colors={colors} size={12} lines={1}>{n.model ? `${n.provider} · ${n.model}` : n.provider}</Data>
      <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{timeRange(n.createdAt, n.endedAt)}</Data>
      {reason ? <Tag entry={reason} colors={colors} /> : null}
      <AgentLink navigation={navigation} agentId={n.agentId} colors={colors} />
    </View>
  );
}

/** 세션 체인 holding its folds (R138·R139): one key per folded list, reset on another epic, never written to disk. */
function Chain(props: Pass & { compact: boolean; navigation: PluginScreenProps["navigation"] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  return <ChainView {...props} open={open} onToggle={(key) => setOpen((prev) => toggleOpen(prev, key))} />;
}

/**
 * One folded run of sessions (R138): the drawn nodes joined by arrows, each keeping its S number in the chain;
 * `tail` ends the row and learns whether a node precedes it.
 */
function Sessions({ nodes, open, onToggle, compact, colors, draw, tail }: {
  nodes: ChainNode[]; open: boolean; onToggle(): void; compact: boolean; colors: Colors; draw(n: ChainNode, s: number): ReactNode; tail?(afterNode: boolean): ReactNode;
}) {
  const fold = foldEnded(nodes, (n) => n.alive);
  const drawn = open ? nodes.map((_, i) => i) : fold.shown;
  return (
    <>
      <Fold label={foldLabel("session", fold.hidden.length)} open={open} onToggle={onToggle} colors={colors} />
      <Row compact={compact}>
        {drawn.map((i, k) => (
          <Fragment key={nodes[i].agentId}>
            {k > 0 ? <Arrow colors={colors} /> : null}
            {draw(nodes[i], i + 1)}
          </Fragment>
        ))}
        {tail?.(drawn.length > 0)}
      </Row>
    </>
  );
}

/**
 * 세션 체인 안 A (R34, F-N1–F-N10): nodes joined by arrows, then the dashed planned node when the chain can go on.
 * Each parallel lane (R44) follows as its own row under its task id; its nodes carry only 「탭 열기」 (R47).
 * Ended sessions fold (R138, D173): only live nodes stay, the ended ones sit behind 「이전 세션 N개」; ended lanes fold the same way behind 「끝난 레인 N개」 (R139).
 */
export function ChainView({ epic, colors, now, compact, navigation, open, onToggle }: Pass & {
  compact: boolean; navigation: PluginScreenProps["navigation"]; open: ReadonlySet<string>; onToggle(key: string): void;
}) {
  const chain = shown(epic.chain, now);
  const lanes = shown(epic.lanes, now);
  const state = epic.state.state === "unknown" ? null : epic.state.value;
  const planned = plannedNode(state, laneOnly(epic));
  const nodes = chain.known ? chain.value.nodes : [];
  const laneList = lanes.known ? lanes.value : [];
  const laneFold = foldEnded(laneList, (lane) => lane.nodes.some((n) => n.alive));
  const drawnLanes = open.has("lanes") ? laneList : laneFold.shown.map((i) => laneList[i]);
  return (
    <Pane title="세션 체인" values={[epic.chain, epic.state, epic.lanes]} colors={colors} now={now} wide={false}>
      {!chain.known ? <Data colors={colors} testID="warn" color={colors.foregroundMuted}>{chain.text}</Data> : null}
      {chain.known && nodes.length === 0 ? <Muted colors={colors}>세션 없음</Muted> : null}
      {chain.known && nodes.length > 0 && !nodes.some((n) => n.alive) && !laneList.some((l) => l.nodes.some((n) => n.alive))
        ? <Muted colors={colors}>진행 중인 세션 없음</Muted> : null}
      <Sessions
        nodes={nodes} open={open.has("main")} onToggle={() => onToggle("main")} compact={compact} colors={colors}
        draw={(n, s) => (
          <Node
            n={n} s={s} badge={NODE_ICON[!n.alive ? "종료" : state === "응답 대기" ? "응답 대기" : "진행 중"]}
            dim={chain.known && chain.dim} colors={colors} navigation={navigation}
          />
        )}
        tail={(afterNode) => chain.known && planned ? (
          <>
            {afterNode ? <Arrow colors={colors} /> : null}
            <View testID="node-planned" style={{ gap: 4, padding: 10, minWidth: 160, borderRadius: 8, borderWidth: 1, borderStyle: "dashed", borderColor: colors.border }}>
              <Tag entry={NODE_ICON["예정"]} colors={colors} />
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{planned.label}</Text>
            </View>
          </>
        ) : null}
      />
      <Fold label={foldLabel("lane", laneFold.hidden.length)} open={open.has("lanes")} onToggle={() => onToggle("lanes")} colors={colors} />
      {drawnLanes.map((lane) => (
        <View key={lane.task} style={{ gap: 8 }}>
          <View accessibilityLabel={`병렬 레인 ${lane.task}`} style={ROW}>
            <ToneIcon entry={PARALLEL_ICON.parallel} colors={colors} />
            <Data colors={colors} testID="value" bold>{lane.task}</Data>
          </View>
          <Sessions
            nodes={lane.nodes} open={open.has(`lane:${lane.task}`)} onToggle={() => onToggle(`lane:${lane.task}`)} compact={compact} colors={colors}
            draw={(n, s) => <Node n={n} s={s} badge={NODE_ICON[n.alive ? "진행 중" : "종료"]} dim={lanes.known && lanes.dim} colors={colors} navigation={navigation} />}
          />
        </View>
      ))}
    </Pane>
  );
}

type PrLink = Extract<EpicOutput["prs"], { state: "fresh" | "stale" }>["value"]["links"][number];

function PrChip({ pr, colors }: { pr: PrLink; colors: Colors }) {
  const entry = PR_ICON(pr.state);
  return (
    <View testID="pr" accessibilityLabel={`PR #${pr.number} ${entry.label}`} style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, borderRadius: 6, borderWidth: 1, borderColor: colors.border }}>
      <ToneIcon entry={entry} colors={colors} />
      <Data colors={colors} testID="value" color={toneColor(colors, entry.tone)} size={12}>{`#${pr.number}`}</Data>
    </View>
  );
}

/**
 * 태스크 (F-D13–F-D15, D53): a status icon per row, the blocked row's 「확인 대기 · N분째」, PR chips by state;
 * per open task its parallel verdict (R48) — 「병렬」 for a candidate, else the reason's icon and short phrase.
 */
function Tasks({ epic, colors, now, wide, approvals, onParallel, remainingOnly, onRemainingOnly }: Pass & {
  wide: boolean; approvals: ApprovalsOutput | undefined; onParallel(task: string): void; remainingOnly: boolean; onRemainingOnly(on: boolean): void;
}) {
  const e = shown(epic.epic, now);
  const prs = shown(epic.prs, now);
  const rows = taskRows(epic, approvals, now, remainingOnly);
  const [foldOpen, setFoldOpen] = useState(false);
  // T5 DW4: a truncated PR list is an unknown, not 「연결된 PR 없음」.
  const truncated = prs.known && prs.value.unlinked !== "연결된 PR 없음";
  const wideLinks = prs.known ? epicWidePrs(prs.value.links) : [];
  return (
    <Pane title="태스크" values={[epic.epic, epic.prs, epic.state]} colors={colors} now={now} wide={wide}>
      {e.known ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel="남은 것만 보기"
          accessibilityState={{ checked: remainingOnly }}
          aria-checked={remainingOnly}
          onPress={() => onRemainingOnly(!remainingOnly)}
          style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, opacity: pressed ? 0.7 : 1 })}
        >
          <ToneIcon entry={remainingOnly ? TASK_ICON.done : TASK_ICON.wait} colors={colors} />
          <Text style={{ color: colors.foreground, fontSize: 13 }}>남은 것만</Text>
        </Pressable>
      ) : null}
      {!e.known ? <Data colors={colors} testID="warn" color={colors.foregroundMuted}>{e.text}</Data> : null}
      {!prs.known ? <Data colors={colors} testID="warn" color={colors.foregroundMuted}>{`PR ${prs.text}`}</Data> : null}
      {e.known && truncated && prs.known && rows.some((r) => prsByTask(prs.value.links, r.task.id).length === 0) ? (
        <Data colors={colors} testID="warn" color={colors.foregroundMuted}>PR 확인 안 됨 — 목록 잘림</Data>
      ) : null}
      {e.known ? (
        <View style={{ gap: 8, opacity: e.dim ? 0.5 : 1 }}>
          {remainingOnly && rows.length === 0 ? <Muted colors={colors}>남은 태스크 없음</Muted> : null}
          {rows.map(({ task: t, status, note, verdict }) => {
            const entry = TASK_ICON[status];
            const links = prs.known ? prsByTask(prs.value.links, t.id) : [];
            const missing = prs.known ? checkMissing(t, prs.value.links) : [];
            const reason = verdict ? parallelView(verdict) : null;
            return (
              <View key={t.ordinal} testID="task" style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                <View accessibilityLabel={entry.label}><ToneIcon entry={entry} colors={colors} /></View>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={ROW}>
                    <Data colors={colors} bold>{t.id ?? `#${t.ordinal}`}</Data>
                    <Data colors={colors} lines={1} color={status === "wait" ? colors.foregroundMuted : colors.foreground}>{taskHead(t.title)}</Data>
                  </View>
                  {note ? <Data colors={colors} testID="warn" color={colors.statusWarning} size={12}>{note}</Data> : null}
                  {missing.length ? <Data colors={colors} testID="warn" color={colors.statusWarning} size={12}>{`체크 누락 — PR ${missing.map((n) => `#${n}`).join(", ")} 머지됨`}</Data> : null}
                </View>
                {verdict?.candidate ? <Button label={PARALLEL_ICON.parallel.label} icon={PARALLEL_ICON.parallel} onPress={() => onParallel(verdict.id)} colors={colors} /> : null}
                {reason ? <Tag entry={reason} colors={colors} /> : null}
                {links.map((l) => <PrChip key={l.number} pr={l} colors={colors} />)}
              </View>
            );
          })}
          <Fold label={foldLabel("task", e.value.taskOutOfFormat.length)} open={foldOpen} onToggle={() => setFoldOpen(!foldOpen)} colors={colors}>
            {e.value.taskOutOfFormat.map((line, i) => <Data key={`oof${i}`} colors={colors} testID="warn" color={colors.foregroundMuted} size={12}>{`형식 밖 · ${line}`}</Data>)}
          </Fold>
        </View>
      ) : null}
      {wideLinks.length ? (
        <View style={ROW}>
          <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>에픽 전체 PR</Text>
          {wideLinks.map((l) => <PrChip key={l.number} pr={l} colors={colors} />)}
        </View>
      ) : null}
    </Pane>
  );
}

/**
 * A group folded behind one count button — 「형식 밖」·「신뢰 안 됨」 lines (R99), or earlier sessions and lanes (R138–R140),
 * whose owner draws the items itself and passes no children; nothing when the group is empty.
 */
export function Fold({ label, open, onToggle, colors, children }: { label: string | null; open: boolean; onToggle(): void; colors: Colors; children?: ReactNode }) {
  if (label === null) return null;
  return (
    <View style={{ gap: 4 }}>
      <Pressable
        testID="fold"
        accessibilityRole="button"
        accessibilityLabel={`${label} ${open ? "접기" : "펼치기"}`}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}
      >
        <ToneIcon entry={open ? OVERVIEW_ICON.expanded : OVERVIEW_ICON.collapsed} colors={colors} />
        <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

const SHOWN_LOGS = 3;
type Log = Extract<EpicOutput["epic"], { state: "fresh" | "stale" }>["value"]["logs"][number];

/** 진행 로그 (F-D18, B7): the latest three, the rest behind 「더 보기 N」; each item folded to date + summary + a real block (R94). */
function Logs({ epic, colors, now }: Pass) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [folds, setFolds] = useState<Set<string>>(new Set());
  const e = shown(epic.epic, now);
  if (!e.known) return null;
  const logs = all ? e.value.logs : e.value.logs.slice(0, SHOWN_LOGS);
  const hidden = e.value.logs.length - logs.length;
  return (
    <Pane title="진행 로그" values={[epic.epic]} colors={colors} now={now} wide={false}>
      {e.value.logs.length === 0 ? <Muted colors={colors}>진행 로그 없음</Muted> : null}
      <View style={{ gap: 10, opacity: e.dim ? 0.5 : 1 }}>
        {logs.map((l) => {
          const key = l.createdAt + l.author;
          return <LogItem key={key} log={l} open={open.has(key)} onToggle={() => setOpen((prev) => toggleOpen(prev, key))} colors={colors} />;
        })}
      </View>
      {hidden > 0 ? (
        <Pressable testID="more" accessibilityRole="button" onPress={() => setAll(true)} style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: colors.accent, fontSize: 13, fontWeight: "600" }}>{`더 보기 ${hidden}`}</Text>
        </Pressable>
      ) : null}
      <Fold label={foldLabel("untrusted", e.value.untrusted.length)} open={folds.has("untrusted")} onToggle={() => setFolds((prev) => toggleOpen(prev, "untrusted"))} colors={colors}>
        {e.value.untrusted.map((c, i) => <Data key={`u${i}`} colors={colors} testID="warn" color={colors.foregroundMuted} size={12}>{`신뢰 안 됨 · ${c.author} · ${c.text}`}</Data>)}
      </Fold>
      <Fold label={foldLabel("format", e.value.outOfFormat.length)} open={folds.has("format")} onToggle={() => setFolds((prev) => toggleOpen(prev, "format"))} colors={colors}>
        {e.value.outOfFormat.map((c, i) => <Data key={`o${i}`} colors={colors} testID="warn" color={colors.foregroundMuted} size={12}>{`형식 밖 · ${c.author} · ${c.text}`}</Data>)}
      </Fold>
    </Pane>
  );
}

/** One progress-log item (R94): only the first row (chevron + date) presses open; the text sits beside it so its name never hides it. */
export function LogItem({ log: l, open, onToggle, colors }: { log: Log; open: boolean; onToggle(): void; colors: Colors }) {
  const summary = logSummary(l);
  return (
    <View testID="log" style={{ gap: 2 }}>
      <Pressable
        testID="log-toggle"
        accessibilityRole="button"
        accessibilityLabel={`${l.date} 진행 로그 ${open ? "접기" : "펼치기"}`}
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 }}
      >
        <ToneIcon entry={open ? OVERVIEW_ICON.expanded : OVERVIEW_ICON.collapsed} colors={colors} />
        <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{l.date}</Data>
      </Pressable>
      {open ? (
        <>
          <Data colors={colors} color={colors.foregroundMuted} size={12}>{l.author}</Data>
          {([["완료", l.done], ["다음", l.next], ["막힘", l.blocked]] as const).map(([field, text]) => text === null ? null : (
            <View key={field} style={{ flexDirection: "row", gap: 6 }}>
              <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{field}</Text>
              <Data colors={colors} color={field === "막힘" && isBlocked(text) ? colors.statusWarning : colors.foreground}>{text}</Data>
            </View>
          ))}
          {l.extra ? <Data colors={colors}>{l.extra}</Data> : null}
        </>
      ) : (
        <>
          {summary ? <Data colors={colors} lines={2}>{summary}</Data> : null}
          {isBlocked(l.blocked) ? <Data colors={colors} testID="warn" lines={2} color={colors.statusWarning}>{`막힘 · ${l.blocked}`}</Data> : null}
        </>
      )}
    </View>
  );
}
