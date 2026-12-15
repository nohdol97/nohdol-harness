import { openExternalUrl } from "@getpaseo/plugin/client";
import { Fragment } from "react";
import { Pressable, Text, View } from "react-native";
import { Dropdown } from "./dropdown";
import { ACTION_ICON } from "./logic/icons";
import { prList, projectOptions, prValues, STATE_OPTIONS, type PrFilter, type PrRow, type PrState } from "./logic/prs";
import { requestErrorText } from "./logic/view";
import { usePrs } from "./query";
import { Button, Data, Freshness, Muted, Tag, Warn, type Colors } from "./ui";

// 「내 PR」 (spec 2026-12-15-relay-my-prs MP-R8~R14, R18·R19): two filters, the repositories' notes, one newest-first list of
// two-line rows. Read-only — the only presses besides the filters open a PR on GitHub (the row link and its button, MP-R14·R18).

/** `startOpen` draws both filter lists open, as a test does (R156 `Dropdown`). */
export function MyPrs({ colors, now, filter, onFilter, startOpen }: { colors: Colors; now: number; filter: PrFilter; onFilter(filter: PrFilter): void; startOpen?: boolean }) {
  const query = usePrs();
  if (query.isPending) return <Muted testID="loading" colors={colors}>읽는 중…</Muted>;
  if (!query.data) return <Warn colors={colors}>{requestErrorText(query.error)}</Warn>;
  const out = query.data;
  const { rows, notes } = prList(out, filter, now);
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
      {rows.length === 0 ? null : (
        <View style={{ borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 }}>
          {rows.map((row, i) => (
            <Fragment key={row.key}>
              {i > 0 ? <View testID="pr-sep" style={{ height: 1, backgroundColor: colors.border }} /> : null}
              <PrItem row={row} colors={colors} />
            </Fragment>
          ))}
        </View>
      )}
    </View>
  );
}

/** MP-R19: icon + phrase and a 15-point title (2 lines), then one muted 12-point meta line; MP-R18: a github.com row is a link named by its visible text (WCAG 2.5.3). */
function PrItem({ row, colors }: { row: PrRow; colors: Colors }) {
  const body = (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
        <Tag entry={row.icon} colors={colors} />
        <View style={{ flex: 1 }}>
          <Text testID="data" numberOfLines={2} style={{ color: colors.foreground, fontSize: 15, lineHeight: 21, fontWeight: "600" }}>{row.title}</Text>
        </View>
      </View>
      <Data colors={colors} testID="value" lines={1} color={colors.foregroundMuted} size={12}>{row.meta}</Data>
      {row.address ? <Data colors={colors} color={colors.foregroundMuted} size={12}>{row.address}</Data> : null}
    </View>
  );
  const url = row.url;
  return (
    <View
      testID="pr-row" accessibilityLabel={`${row.repo} PR #${row.number}`}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 12, paddingHorizontal: 14, opacity: row.dim ? 0.5 : 1 }}
    >
      {url ? (
        <Pressable
          accessibilityRole="link" accessibilityLabel={`${row.icon.label} ${row.title} · ${row.meta} — 웹에서 열기`} onPress={() => void openExternalUrl(url)}
          style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.7 : 1 })}
        >
          {body}
        </Pressable>
      ) : <View style={{ flex: 1 }}>{body}</View>}
      {url ? <Button label={ACTION_ICON.github.label} icon={ACTION_ICON.github} name={`PR #${row.number} GitHub`} onPress={() => void openExternalUrl(url)} colors={colors} /> : null}
    </View>
  );
}
