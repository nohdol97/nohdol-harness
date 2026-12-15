import { openExternalUrl } from "@getpaseo/plugin/client";
import { View } from "react-native";
import { Dropdown } from "./dropdown";
import { ACTION_ICON } from "./logic/icons";
import { prList, projectOptions, prValues, STATE_OPTIONS, type PrFilter, type PrRow, type PrState } from "./logic/prs";
import { requestErrorText } from "./logic/view";
import { usePrs } from "./query";
import { Button, Data, Freshness, Muted, Tag, Warn, type Colors } from "./ui";

// 「내 PR」 (spec 2026-12-15-relay-my-prs MP-R8~R14): two filters, the repositories' notes, one newest-first list. Read-only —
// the only press besides the filters opens a PR on GitHub (MP-R14).

/** `startOpen` draws both filter lists open, as a test does (R156 `Dropdown`). */
export function MyPrs({ colors, now, filter, onFilter, startOpen }: { colors: Colors; now: number; filter: PrFilter; onFilter(filter: PrFilter): void; startOpen?: boolean }) {
  const query = usePrs();
  if (query.isPending) return <Muted testID="loading" colors={colors}>읽는 중…</Muted>;
  if (!query.data) return <Warn colors={colors}>{requestErrorText(query.error)}</Warn>;
  const out = query.data;
  const { rows, notes, showProject } = prList(out, filter, now);
  return (
    <View style={{ gap: 12 }}>
      {query.isError ? <Warn colors={colors}>{requestErrorText(query.error)}</Warn> : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 12 }}>
        <Dropdown field="프로젝트" testID="pr-project" options={projectOptions(out)} value={filter.project} onChange={(project) => onFilter({ ...filter, project })} colors={colors} startOpen={startOpen} />
        <Dropdown field="상태" testID="pr-state" options={STATE_OPTIONS} value={filter.state} onChange={(state) => onFilter({ ...filter, state: state as PrState })} colors={colors} startOpen={startOpen} />
        <Freshness values={prValues(out)} now={now} colors={colors} />
      </View>
      {notes.map((note) => <Data key={note} colors={colors} testID="warn" color={colors.foregroundMuted} size={12}>{note}</Data>)}
      {rows.length === 0 ? <Muted colors={colors}>PR 없음</Muted> : null}
      {rows.map((row) => <PrItem key={row.key} row={row} showProject={showProject} colors={colors} />)}
    </View>
  );
}

function PrItem({ row, showProject, colors }: { row: PrRow; showProject: boolean; colors: Colors }) {
  return (
    <View
      testID="pr-row" accessibilityLabel={`${row.repo} PR #${row.number}`}
      style={{ gap: 4, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1, opacity: row.dim ? 0.5 : 1 }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Tag entry={row.icon} colors={colors} />
        <Data colors={colors} testID="value" bold>{`#${row.number}`}</Data>
        {showProject ? <Data colors={colors} color={colors.foregroundMuted} size={12}>{row.project}</Data> : null}
        {row.epics ? <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{row.epics}</Data> : null}
        <Data colors={colors} testID="value" color={colors.foregroundMuted} size={12}>{row.ago}</Data>
      </View>
      <Data colors={colors} lines={2}>{row.title}</Data>
      {row.url ? (
        <Button label={ACTION_ICON.github.label} icon={ACTION_ICON.github} name={`PR #${row.number} GitHub`} onPress={() => void openExternalUrl(row.url!)} colors={colors} />
      ) : row.address ? <Data colors={colors} color={colors.foregroundMuted} size={12}>{row.address}</Data> : null}
    </View>
  );
}
