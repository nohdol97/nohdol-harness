import type { PluginHostProps } from "@getpaseo/plugin/client";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { NotImplementedError } from "../shared/not-implemented";
import type { ChainState, pendingFor, Shown, Sourced as SourcedValue } from "./logic/view";

// React Native primitives only (spec R1). Colors come from the host theme.

export type Colors = PluginHostProps["theme"]["colors"];

export function Button({ label, onPress, colors, disabled, active, danger }: {
  label: string; onPress(): void; colors: Colors; disabled?: boolean; active?: boolean; danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled), selected: Boolean(active) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, justifyContent: "center",
        borderColor: danger ? colors.statusDanger : active ? colors.accent : colors.border,
        backgroundColor: active ? colors.accent : colors.surface1,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ color: active ? colors.accentForeground : danger ? colors.statusDanger : colors.foreground, fontSize: 13, fontWeight: "600" }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A tickable statement (R19 affirmation): checkbox role and checked state for assistive tech. */
export function Checkbox({ label, checked, onChange, colors, disabled }: {
  label: string; checked: boolean; onChange(checked: boolean): void; colors: Colors; disabled?: boolean;
}) {
  return (
    <Pressable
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

export function Section({ title, caption, colors, children }: { title: string; caption?: string; colors: Colors; children: ReactNode }) {
  return (
    <View style={{ gap: 8, padding: 14, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: colors.foreground, fontSize: 15, fontWeight: "700" }}>{title}</Text>
        {caption ? <Muted colors={colors}>{caption}</Muted> : null}
      </View>
      {children}
    </View>
  );
}

export function Body({ colors, children, dim }: { colors: Colors; children: ReactNode; dim?: boolean }) {
  return <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 20, opacity: dim ? 0.55 : 1 }}>{children}</Text>;
}

export function Muted({ colors, children }: { colors: Colors; children: ReactNode }) {
  return <Text style={{ color: colors.foregroundMuted, fontSize: 12, lineHeight: 18 }}>{children}</Text>;
}

export function Warn({ colors, children, danger }: { colors: Colors; children: ReactNode; danger?: boolean }) {
  return <Text accessibilityRole={danger ? "alert" : undefined} style={{ color: danger ? colors.statusDanger : colors.statusWarning, fontSize: 13, lineHeight: 20 }}>{children}</Text>;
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
    <View accessibilityRole={tone === "ok" ? undefined : "alert"} style={{ gap: 2 }}>
      {lines.map((line, i) => <Text key={i} style={{ color, fontSize: 13 }}>{line}</Text>)}
    </View>
  );
}

export function Row({ compact, children }: { compact: boolean; children: ReactNode }) {
  return <View style={{ flexDirection: compact ? "column" : "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}

// #45 T0 stubs for the shared display elements (spec 「새 순수 함수」·「화면 렌더」); T3 builds them. The props are
// provisional: they carry what each criterion (C47–C52) feeds in, and T3 may refine them with the tests.

export function StateBadge(props: { state: ChainState | "unknown"; colors: Colors }): never {
  throw new NotImplementedError("C47");
}

export function Gauge(props: {
  context: SourcedValue<{ tokens: number | null; reason: string | null }>;
  alive: boolean; waiting: boolean; now: number; variant: "panel" | "card"; colors: Colors;
}): never {
  throw new NotImplementedError("C48");
}

export function ProgressBar(props: { done: number; total: number; state: ChainState | null; colors: Colors }): never {
  throw new NotImplementedError("C49");
}

export function Freshness(props: { values: SourcedValue<unknown>[]; now: number; colors: Colors }): never {
  throw new NotImplementedError("C50");
}

export function PendingCallout(props: { pending: NonNullable<ReturnType<typeof pendingFor>>; colors: Colors; onReview(): void }): never {
  throw new NotImplementedError("C52");
}
