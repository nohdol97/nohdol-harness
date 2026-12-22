import { createElement, type ReactNode } from "react";
// The SDK's own projection (tests are not bundled by the daemon, so the R123 allowlist does not bind them), so the double answers queries as the host does.
import { createCollectionQuery } from "../../node_modules/@getpaseo/plugin/dist/client/query.js";

// Host double for the render seam (spec D49): the names the screens take from react-native and
// @getpaseo/plugin/client(/ui), drawn as tagged HTML that tree.ts reads back. Bundled with the screens.

type Props = Record<string, any>;

/** Per-render state: the onPress/onChangeText handlers by data-k, what openExternalUrl and the RPCs were called with. */
export const hostState = {
  seq: 0,
  handlers: new Map<number, (...args: unknown[]) => unknown>(),
  externalUrls: [] as string[],
  rpc: [] as { name: string; input: unknown }[],
  /** The `useSettings` state (R128): ready with no keys; a test replaces it. `save` records its calls and answers `saveResult`. */
  settings: { status: "ready", values: {}, revision: "7", saving: false, saveError: null } as Props,
  saves: [] as { values: unknown; revision: string }[],
  saveResult: true,
  /** The agent snapshots `useAgents` reads (SV-R4) and the workspace snapshots `useWorkspaces`/`useWorkspace` read (SV-R8); a test fills them. */
  agents: [] as { id: string; hostId: string; ref: unknown; workspace: unknown }[],
  workspaces: [] as { id: string; ref: unknown; hostId: string }[],
  /** The refs `usePaseo().workspaces.ref(ref).archive()` was called with, and what it answers (SV-R12). */
  archived: [] as unknown[],
  archiveResult: { archivedAt: "2026-12-21T05:00:00.000Z", error: null } as unknown,
  reset() {
    this.seq = 0;
    this.handlers = new Map();
    this.externalUrls = [];
    this.rpc = [];
    this.settings = { status: "ready", values: {}, revision: "7", saving: false, saveError: null };
    this.saves = [];
    this.saveResult = true;
    this.agents = [];
    this.workspaces = [];
    this.archived = [];
    this.archiveResult = { archivedAt: "2026-12-21T05:00:00.000Z", error: null };
  },
};

const UNITLESS = new Set(["flex", "flexGrow", "flexShrink", "opacity", "fontWeight", "zIndex"]);
const EXPAND: Record<string, string[]> = {
  paddingHorizontal: ["paddingLeft", "paddingRight"],
  paddingVertical: ["paddingTop", "paddingBottom"],
};
/** The style keys client/** uses today; a screen that adds a shape extends this list with its double (D49). */
const ALLOWED = new Set([
  "alignItems", "alignSelf", "backgroundColor", "borderColor", "borderLeftColor", "borderLeftWidth", "borderRadius", "borderStyle", "borderWidth", "color", "flex", "flexDirection", "flexWrap",
  "fontSize", "fontWeight", "gap", "justifyContent", "lineHeight", "marginLeft", "marginTop", "maxWidth", "minHeight", "minWidth", "opacity", "padding",
  "paddingBottom", "paddingLeft", "paddingRight",
  "bottom", "height", "left", "position", "top", "width",
  ...Object.keys(EXPAND),
]);
const VIEW_DEFAULTS = { display: "flex", flexDirection: "column", position: "relative", boxSizing: "border-box" };

/** An RN style (object, nested arrays, falsy holes) as a React DOM style object of CSS strings. */
export function toCss(style: unknown, defaults: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = { ...defaults };
  const put = (key: string, value: unknown) => {
    if (!ALLOWED.has(key)) throw new Error(`render seam: unsupported style key ${key}`);
    const css = typeof value === "number" && !UNITLESS.has(key) ? `${value}px` : String(value);
    for (const k of EXPAND[key] ?? [key]) out[k] = css;
  };
  const walk = (s: unknown) => {
    if (Array.isArray(s)) s.forEach(walk);
    else if (s && typeof s === "object") {
      for (const [k, v] of Object.entries(s)) if (v !== undefined && v !== null && v !== false) put(k, v);
    }
  };
  walk(style);
  return out;
}

function common(rn: string, p: Props, style: Record<string, string>): Props {
  return { "data-rn": rn, "data-testid": p.testID, "aria-label": p.accessibilityLabel, "data-role": p.accessibilityRole, style };
}

export function View(p: Props) {
  return createElement("div", common("View", p, toCss(p.style, VIEW_DEFAULTS)), p.children);
}

export function Text(p: Props) {
  return createElement("span", { ...common("Text", p, toCss(p.style)), "data-lines": p.numberOfLines }, p.children);
}

export function Pressable(p: Props) {
  const k = hostState.seq++;
  if (p.onPress) hostState.handlers.set(k, p.onPress);
  const style = typeof p.style === "function" ? p.style({ pressed: false }) : p.style;
  const state = p.accessibilityState ?? {};
  const disabled = Boolean(state.disabled);
  const flag = (v: unknown) => (v === undefined ? undefined : String(Boolean(v)));
  return createElement("div", {
    ...common("Pressable", p, toCss(style)), "data-k": k,
    "aria-disabled": disabled ? "true" : undefined, "aria-selected": flag(state.selected), "aria-expanded": flag(state.expanded),
    "data-checked": flag(state.checked), "aria-checked": p["aria-checked"] === undefined ? undefined : String(p["aria-checked"]),
  }, p.children);
}

export function ScrollView(p: Props) {
  return createElement("div", common("ScrollView", p, toCss([p.style, p.contentContainerStyle])), p.children);
}

export function TextInput(p: Props) {
  const k = hostState.seq++;
  if (p.onChangeText) hostState.handlers.set(k, p.onChangeText);
  return createElement("div", {
    ...common("TextInput", p, toCss(p.style)), "data-placeholder": p.placeholder, "data-k": k,
    "aria-disabled": p.editable === false ? "true" : undefined,
  }, p.value);
}

export function Icon(p: Props) {
  return createElement("i", { ...common("Icon", p, {}), "data-icon": p.name, "data-color": p.color, "data-size": p.size });
}

export function SidebarRow(p: Props): ReactNode {
  return createElement("div", { "data-rn": "SidebarRow", "data-icon": p.icon }, p.label, p.trailing);
}

export const AppState = { currentState: "active", addEventListener: () => ({ remove() {} }) };

/** Values come from the pre-filled cache only; a call is recorded (name and input) and refused. */
export const useRpc = (contract?: { name: string }) => async (input?: unknown) => {
  hostState.rpc.push({ name: contract?.name ?? "", input });
  throw new Error("render seam: no RPC");
};

export const useSettings = () => ({
  ...hostState.settings,
  save: async (values: unknown, revision: string) => {
    hostState.saves.push({ values, revision });
    return hostState.saveResult;
  },
  reset: async () => true,
  reload: async () => {},
});

export const useAgents = (query?: object) => createCollectionQuery()(hostState.agents, query);
export const useWorkspaces = (query?: object) => createCollectionQuery()(hostState.workspaces, query);
export const useWorkspace = (ref: string | { id: string }, selector?: (w: any) => unknown) => {
  const id = typeof ref === "string" ? ref : ref.id;
  const found = hostState.workspaces.find((w) => w.id === id) ?? null;
  return found && selector ? selector(found) : found;
};

export const openExternalUrl = async (url: string) => {
  hostState.externalUrls.push(url);
};

export const usePaseo = () => ({
  workspaces: {
    ref: (ref: unknown) => ({
      archive: async () => {
        hostState.archived.push(ref);
        return hostState.archiveResult;
      },
    }),
  },
});
