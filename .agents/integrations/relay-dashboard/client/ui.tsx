import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { type IconEntry, STATE_ICON, toneColor } from "./logic/icons";
import {
  type ChainState, contextView, freshnessOf, GAUGE_MAX_TOKENS, type pendingFor, progressView, ROTATE_AT_TOKENS, type Shown,
  type Sourced as SourcedValue, WARN_AT_TOKENS,
} from "./logic/view";

// React Native primitives only (spec R1). Colors come from the host theme.

export type Colors = PluginHostProps["theme"]["colors"];

/**
 * `icon` draws a table icon before the label; `name` is a longer accessibility name than the label (F-N9);
 * `iconOnly` draws the icon alone, named by `name ?? label` (B5); `source` marks a label that is source text (a model name), outside B2's fixed-phrase budget; `active` with `danger` fills with the danger tone (D56).
 */
export function Button({ label, onPress, colors, disabled, active, danger, icon, name, iconOnly, testID, source }: {
  label: string; onPress(): void; colors: Colors; disabled?: boolean; active?: boolean; danger?: boolean; icon?: IconEntry; name?: string;
  iconOnly?: boolean; testID?: string; source?: boolean;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={name ?? label}
      accessibilityState={{ disabled: Boolean(disabled), selected: Boolean(active) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, alignSelf: "flex-start", alignItems: "center", justifyContent: "center",
        borderColor: danger ? colors.statusDanger : active ? colors.accent : colors.border,
        backgroundColor: active ? (danger ? colors.statusDanger : colors.accent) : colors.surface1,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
        ...(icon ? { flexDirection: "row", gap: 6 } : {}),
        ...(iconOnly ? { minWidth: 44 } : {}),
      })}
    >
      {icon ? <ToneIcon entry={icon} colors={colors} /> : null}
      {iconOnly ? null : (
        <Text testID={source ? "data" : undefined} style={{ color: active ? colors.accentForeground : danger ? colors.statusDanger : colors.foreground, fontSize: 13, fontWeight: "600" }}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/** A tickable statement (R19 affirmation): checkbox role and checked state for assistive tech. */
export function Checkbox({ label, checked, onChange, colors, disabled, testID }: {
  label: string; checked: boolean; onChange(checked: boolean): void; colors: Colors; disabled?: boolean; testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={({ pressed }) => ({ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 })}
    >
      <Text style={{ color: checked ? colors.accent : colors.foregroundMuted, fontSize: 18 }}>{checked ? "☑" : "☐"}</Text>
      <Text style={{ color: colors.foreground, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

/** A titled panel; `extra` sits in the header row after the title (count pill, freshness mark, the control target). */
export function Section({ title, extra, colors, children, testID }: { title: string; extra?: ReactNode; colors: Colors; children: ReactNode; testID?: string }) {
  return (
    <View testID={testID} style={{ gap: 8, padding: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 15, fontWeight: "700" }}>{title}</Text>
        {extra}
      </View>
      {children}
    </View>
  );
}

export function Body({ colors, children, dim }: { colors: Colors; children: ReactNode; dim?: boolean }) {
  return <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 20, opacity: dim ? 0.55 : 1 }}>{children}</Text>;
}

export function Muted({ colors, children, testID }: { colors: Colors; children: ReactNode; testID?: string }) {
  return <Text testID={testID} style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{children}</Text>;
}

/** A conditional warning line (B2 exception `warn`). */
export function Warn({ colors, children, danger }: { colors: Colors; children: ReactNode; danger?: boolean }) {
  return <Text testID="warn" accessibilityRole={danger ? "alert" : undefined} style={{ color: danger ? colors.statusDanger : colors.statusWarning, fontSize: 13, lineHeight: 20 }}>{children}</Text>;
}

/** A sourced value: the value (dimmed when stale) or its 「확인 안 됨」 text, with the source and read time. */
export function Sourced<T>({ value, colors, render }: { value: Shown<T>; colors: Colors; render(value: T): ReactNode }) {
  return (
    <View style={{ gap: 2 }}>
      {value.known ? <Body colors={colors} dim={value.dim}>{render(value.value)}</Body> : <Warn colors={colors}>{value.text}</Warn>}
      <Muted colors={colors}>{value.caption}</Muted>
    </View>
  );
}

export function Lines({ lines, tone, colors }: { lines: string[]; tone: "ok" | "warn" | "error"; colors: Colors }) {
  const color = tone === "ok" ? colors.statusSuccess : tone === "warn" ? colors.statusWarning : colors.statusDanger;
  return (
    <View testID="lines" accessibilityRole={tone === "ok" ? undefined : "alert"} style={{ gap: 2 }}>
      {lines.map((line, i) => <Text key={i} style={{ color, fontSize: 13 }}>{line}</Text>)}
    </View>
  );
}

export function Row({ compact, children }: { compact: boolean; children: ReactNode }) {
  return <View style={{ flexDirection: compact ? "column" : "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}

// Shared display elements (spec 「화면 충실도」 B1·B5·B6, R29–R33): the components T3 builds; the screens compose them.

/** Source text (`data`), a formatted value (`value`) or a conditional line (`warn`) — the B2/B3 text-budget classes. */
export function Data({ colors, children, testID = "data", lines, color, bold, size = 13 }: {
  colors: Colors; children: ReactNode; testID?: "data" | "value" | "warn"; lines?: number; color?: string; bold?: boolean; size?: number;
}) {
  return (
    <Text testID={testID} numberOfLines={lines} style={{ color: color ?? colors.foreground, fontSize: size, fontWeight: bold ? "700" : "400" }}>
      {children}
    </Text>
  );
}

export function ToneIcon({ entry, colors }: { entry: IconEntry; colors: Colors }) {
  return <Icon name={entry.icon} size={14} color={toneColor(colors, entry.tone)} />;
}

/** Icon + short text in the entry's tone: node badges, end reasons, the planned badge, record kinds. */
export function Tag({ entry, colors, testID }: { entry: IconEntry; colors: Colors; testID?: string }) {
  return (
    <View testID={testID} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <ToneIcon entry={entry} colors={colors} />
      <Text style={{ color: toneColor(colors, entry.tone), fontSize: 12, fontWeight: "600" }}>{entry.label}</Text>
    </View>
  );
}

/** State = color + icon + text (B6); the accessibility name is the full state. */
export function StateBadge({ state, colors }: { state: ChainState | "unknown"; colors: Colors }) {
  const entry = STATE_ICON[state];
  return (
    <View testID="badge" accessibilityLabel={state === "unknown" ? "확인 안 됨" : state} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <ToneIcon entry={entry} colors={colors} />
      <Text style={{ color: toneColor(colors, entry.tone), fontSize: 12, fontWeight: "600" }}>{entry.label}</Text>
    </View>
  );
}

/**
 * The 0–120k context bar with the 80k warning line and the 100k rotation line (R31). `card` is the small bar;
 * `last` is the same small bar for an ended session in the epic panel, labelled with its scale 「마지막 측정값」 (D14).
 */
export function Gauge({ context, alive, waiting, now, variant, colors }: {
  context: SourcedValue<{ tokens: number | null; reason: string | null }>;
  alive: boolean; waiting: boolean; now: number; variant: "panel" | "card" | "last"; colors: Colors;
}) {
  const v = contextView(context, alive, now, waiting);
  const panel = variant === "panel";
  const scale = <Text style={{ color: colors.foregroundMuted, fontSize: 12 }}>{v.scale}</Text>;
  const reason = <Data colors={colors} testID="warn" color={colors.foregroundMuted} size={12}>{variant === "card" ? v.text.split(" — ")[0] : v.text}</Data>;
  const at = (tokens: number) => pct(tokens / GAUGE_MAX_TOKENS);
  const tone = toneColor(colors, v.tone);
  return (
    <View testID="gauge" accessibilityLabel={v.fill === null ? v.text : `${v.label} ${v.text}${v.status ? ` · ${v.status}` : ""}`} style={{ gap: 4, opacity: v.dim ? 0.5 : 1 }}>
      {v.fill === null ? (
        variant === "last" ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 6 }}>{scale}{reason}</View> : reason
      ) : (
        <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 6 }}>
            <Data colors={colors} testID="value" size={panel ? 28 : 12} bold>{v.text}</Data>
            {variant === "card" ? null : scale}
            {panel && v.status ? <Text style={{ color: tone, fontSize: 12, fontWeight: "600" }}>{v.status}</Text> : null}
          </View>
          <View style={{ height: panel ? 10 : 6, borderRadius: 3, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface2, position: "relative" }}>
            <View testID="gauge-fill" style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: pct(v.fill), borderRadius: 3, backgroundColor: tone }} />
            {panel ? <View testID="tick-80" style={{ position: "absolute", top: 0, bottom: 0, left: at(WARN_AT_TOKENS), width: 1, backgroundColor: colors.border }} /> : null}
            <View testID="tick-100" style={{ position: "absolute", top: 0, bottom: 0, left: at(ROTATE_AT_TOKENS), width: 2, backgroundColor: colors.foreground }} />
          </View>
          {panel ? (
            <View style={{ height: 16, position: "relative" }}>
              <Text style={{ position: "absolute", left: at(WARN_AT_TOKENS), color: colors.foregroundMuted, fontSize: 11 }}>80k</Text>
              <Text style={{ position: "absolute", left: at(ROTATE_AT_TOKENS), color: colors.foregroundMuted, fontSize: 11 }}>100k</Text>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

const pct = (ratio: number): `${number}%` => `${+(ratio * 100).toFixed(2)}%`;

/** One segment per task (R32·R33): done, the current one, the rest as the bar's own ground. */
export function ProgressBar({ done, total, state, running, colors }: { done: number; total: number; state: ChainState | null; running?: boolean; colors: Colors }) {
  return (
    <View testID="progress" accessibilityLabel={`태스크 ${done}/${total} 완료`} style={{ flexDirection: "row", gap: 2 }}>
      {progressView(done, total, state, running).map((tone, i) => (
        <View key={i} testID="seg" style={{ flex: 1, height: 6, borderRadius: 2, backgroundColor: tone === "idle" ? colors.border : toneColor(colors, tone) }} />
      ))}
    </View>
  );
}

/** The one freshness mark (B1, D52): a filled dot when fresh, an empty dot + 「<출처> N분 전」 when stale, CircleHelp + text when unknown. */
export function Freshness({ values, now, colors }: { values: SourcedValue<unknown>[]; now: number; colors: Colors }) {
  const f = freshnessOf(values, now);
  const color = f.state === "stale" ? colors.statusWarning : colors.foregroundMuted;
  return (
    <View testID="fresh" accessibilityLabel={f.a11y} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      {f.state === "unknown" ? (
        <ToneIcon entry={STATE_ICON.unknown} colors={colors} />
      ) : (
        <View style={f.state === "fresh"
          ? { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.statusSuccess }
          : { width: 8, height: 8, borderRadius: 4, borderWidth: 1, borderColor: colors.statusWarning }} />
      )}
      {f.text === null ? null : <Data colors={colors} testID={f.state === "unknown" ? "warn" : "value"} color={color} size={12}>{f.text}</Data>}
    </View>
  );
}

/** The blocked notice on a waiting epic (D55): kind · waited, what the record asks, and the way into the inbox. */
export function PendingCallout({ pending, colors, onReview }: { pending: NonNullable<ReturnType<typeof pendingFor>>; colors: Colors; onReview(): void }) {
  const cta = pending.kind === "confirm" ? "승인 검토" : "답하기";
  return (
    <View testID="callout" style={{ gap: 8, padding: 10, borderRadius: 8, borderWidth: 2, borderColor: colors.statusWarning, backgroundColor: colors.surface2 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <ToneIcon entry={STATE_ICON["응답 대기"]} colors={colors} />
        <Text style={{ color: colors.statusWarning, fontSize: 13, fontWeight: "700" }}>{pending.kind === "confirm" ? "승인 대기" : "질문"}</Text>
        <Data colors={colors} testID="value" color={colors.statusWarning}>{pending.waited}</Data>
      </View>
      <Data colors={colors} lines={2}>{pending.what}</Data>
      <Pressable
        testID="cta"
        accessibilityRole="button"
        accessibilityLabel={cta}
        onPress={onReview}
        style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 12, borderRadius: 8, alignSelf: "flex-start", alignItems: "center", justifyContent: "center", backgroundColor: colors.statusWarning, opacity: pressed ? 0.7 : 1 })}
      >
        <Text style={{ color: colors.accentForeground, fontSize: 13, fontWeight: "700" }}>{cta}</Text>
      </Pressable>
    </View>
  );
}

/** A count (F-H2·F-H9): the number as a value, filled when it asks for attention. */
export function CountPill({ count, color, fill, colors }: { count: string; color: string; fill?: string; colors: Colors }) {
  return (
    <View testID="count" style={{ paddingHorizontal: 7, borderRadius: 999, backgroundColor: fill }}>
      <Data colors={colors} testID="value" color={color} size={12} bold>{count}</Data>
    </View>
  );
}
