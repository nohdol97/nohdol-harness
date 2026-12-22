import { build } from "esbuild";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { OverviewUi } from "../../client/logic/view";
import type { ApprovalsOutput, ArchiveListOutput, EpicOutput, OverviewOutput, PrsOutput } from "../../shared/contracts";
import type { ProviderModelsOutput, ResumePreviewOutput } from "../../shared/control-contracts";
import type { hostState } from "./host";
import { THEME } from "./theme";
import { parseTree } from "./tree";

// The render seam (spec D49): fixtures in, the screen the host double draws out, as a tree tests can query.

export type ScreenName = "screen" | "overview" | "epic" | "approvals" | "sidebar";
export interface RenderInput {
  screen: ScreenName | { component: string; props: Record<string, unknown> };
  data: { overview?: OverviewOutput; epic?: EpicOutput; approvals?: ApprovalsOutput; preview?: ResumePreviewOutput; archive?: ArchiveListOutput;
    /** 2026-12-15-relay-my-prs: the 「내 PR」 view's `relay.prs` answer. */
    prs?: PrsOutput;
    /** R124: each provider's model list as `relay.provider-models` answered it, seeded under that provider's key; a provider absent here is still loading. */
    models?: Record<string, ProviderModelsOutput>;
  };
  now: string;
  timeZone?: string;
  compact?: boolean;
  navigation?: boolean;
  /** #46: these queries keep their value but report `fetchStatus: "fetching"`; a query absent from `data` stays an empty cache. */
  fetching?: ("overview" | "epic" | "approvals")[];
  /**
   * #46 SF2: these queries keep their value but sit in `status: "error"` (a failed re-read over cached data, C72).
   * `archive` without `data.archive` is a failed first read: a mounted observer in the live host stays in that error, but
   * one mounting on it here would refetch and report pending, so the seam turns `retryOnMount` off for that key.
   */
  erroring?: ("overview" | "epic" | "approvals" | "archive")[];
  /** #46: the epic screen's repo and issue when `data.epic` is absent (it then renders from an empty cache). */
  epicKey?: { repo: string; issue: number };
  activeAgentId?: string;
  /** The 「overview」 screen's `ui` over `OVERVIEW_UI` (the screen's own first value); its presses go nowhere. */
  overviewUi?: Partial<OverviewUi>;
  /** The epic detail's 「남은 것만」 value (R92); the screen's own first value, `true`, when absent. */
  remainingOnly?: boolean;
  /**
   * The screen drawn again after an unmount: the client module's last view (2026-11-30-relay-last-view LV-R1) stays as
   * the earlier renders' presses left it, filters included (2026-12-15-relay-my-prs MP-R22). Absent, every render starts
   * from the first view and filters, like a fresh app load (LV-R5).
   */
  keepLastView?: boolean;
  /** Filters written into the client module's memory before drawing (MP-R22), after the reset `keepLastView` skips. */
  filters?: Record<string, unknown>;
  /** The `useSettings` state over a ready one with no keys, and what `save` answers (R128). */
  settings?: Record<string, unknown>;
  saveResult?: boolean;
  /** The workspace snapshots the SDK state hooks read (2026-12-16-relay-sidebar-view SV-R8). */
  agents?: typeof hostState.agents;
  workspaces?: { id: string; ref: unknown; hostId: string }[];
  /** The sidebar view's mode written into the client module's memory before drawing (SV-R10), after the reset `keepLastView` skips. */
  sidebarMode?: "relay" | "workspaces";
}
export interface RNode {
  type: string;
  testID: string | null; label: string | null; role: string | null; disabled: boolean;
  style: Record<string, string>;
  attrs: Record<string, string>;
  text: string;
  children: RNode[];
  key: number | null;
}
export interface Rendered {
  html: string;
  root: RNode;
  byTestID(id: string): RNode[];
  byType(type: string): RNode[];
  press(node: RNode): void;
  /** Calls a TextInput's onChangeText with `text`. */
  type(node: RNode, text: string): void;
  /** The sidebar view's mode in the client module's memory now (SV-R10). */
  sidebarMode(): string;
  /** The refs the host API's `archive()` was called with during this render's presses (SV-R12). */
  archived: unknown[];
  calls: {
    openApprovals: number; openEpic: { repo: string; issue: number }[]; openAgent: string[]; openWorkspace: string[]; openExternalUrl: string[];
    /** #46: the epic detail's `onParallel(task)` calls. */
    parallel: { repo: string; issue: number; task: string }[];
    /** The epic detail's `onRemainingOnly(on)` calls. */
    remainingOnly: boolean[];
    /** Every RPC a component sent during or after this render, refused by the seam. */
    rpc: { name: string; input: unknown }[];
    /** The `save` calls of the settings double (R128). */
    saves: { values: unknown; revision: string }[];
  };
}

const DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = dirname(dirname(DIR));
export const HOST_ID = "render-host";
const require = createRequire(join(PLUGIN_DIR, "package.json"));
const { createElement } = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { QueryClientProvider } = require("@tanstack/react-query");

interface Bundle {
  queryClient: any; keys: any; hostState: typeof hostState; writeLastView(view: unknown): void; FIRST_VIEW: unknown;
  writeFilters(filters: unknown): void; FIRST_FILTERS: unknown; [component: string]: any;
}
let bundled: Promise<Bundle> | undefined;

function load(): Promise<Bundle> {
  bundled ??= build({
    entryPoints: [join(DIR, "entry.ts")], bundle: true, format: "cjs", platform: "node", target: "node20", write: false, logLevel: "silent",
    jsx: "automatic",
    alias: { "react-native": join(DIR, "host.ts"), "@getpaseo/plugin/client/ui": join(DIR, "host.ts"), "@getpaseo/plugin/client": join(DIR, "host.ts") },
    external: ["react", "react/jsx-runtime", "react-dom/server", "@tanstack/react-query", "zod"],
  }).then((result) => {
    const module = { exports: {} as Bundle };
    new Function("require", "module", "exports", result.outputFiles[0].text)(require, module, module.exports);
    return module.exports;
  });
  return bundled;
}

const walk = (n: RNode, hit: (n: RNode) => boolean, out: RNode[] = []): RNode[] => {
  if (hit(n)) out.push(n);
  for (const c of n.children) walk(c, hit, out);
  return out;
};

export async function renderScreen(input: RenderInput): Promise<Rendered> {
  const b = await load();
  // Synchronous from here: the pinned clock and the shared query cache never interleave with another render.
  const { data } = input;
  const nowMs = Date.parse(input.now);
  const compact = input.compact ?? false;
  const calls: Rendered["calls"] = { openApprovals: 0, openEpic: [], openAgent: [], openWorkspace: [], openExternalUrl: [], parallel: [], remainingOnly: [], rpc: [], saves: [] };
  const epicKey = data.epic ? { repo: data.epic.repo, issue: data.epic.number } : input.epicKey;
  b.hostState.reset();
  if (!input.keepLastView) {
    b.writeLastView(b.FIRST_VIEW);
    b.writeFilters(b.FIRST_FILTERS);
    b.writeSidebarMode("relay");
  }
  if (input.sidebarMode) b.writeSidebarMode(input.sidebarMode);
  if (input.agents) b.hostState.agents = input.agents;
  if (input.workspaces) b.hostState.workspaces = input.workspaces;
  if (input.filters) b.writeFilters(input.filters);
  calls.openExternalUrl = b.hostState.externalUrls;
  calls.rpc = b.hostState.rpc;
  calls.saves = b.hostState.saves;
  Object.assign(b.hostState.settings, input.settings);
  if (input.saveResult !== undefined) b.hostState.saveResult = input.saveResult;
  b.queryClient.clear();
  if (data.overview) b.queryClient.setQueryData(b.keys.overview(), data.overview);
  if (data.approvals) b.queryClient.setQueryData(b.keys.approvals(), data.approvals);
  if (data.epic) b.queryClient.setQueryData(b.keys.epic(data.epic.repo, data.epic.number), data.epic);
  if (data.archive) b.queryClient.setQueryData(b.keys.archive(), data.archive);
  if (data.prs) b.queryClient.setQueryData(b.keys.prs(), data.prs);
  for (const [provider, list] of Object.entries(data.models ?? {})) b.queryClient.setQueryData(b.keys.models(provider), list);
  if (data.preview) {
    if (!data.epic) throw new Error("render seam: preview data needs data.epic for its repo and issue");
    b.queryClient.setQueryData(b.keys.preview(data.epic.repo, data.epic.number), data.preview);
  }
  for (const name of input.fetching ?? []) {
    const key = name === "overview" ? b.keys.overview()
      : name === "approvals" ? b.keys.approvals()
      : epicKey ? b.keys.epic(epicKey.repo, epicKey.issue) : null;
    if (!key) throw new Error("render seam: fetching epic needs data.epic or epicKey");
    b.queryClient.getQueryCache().find({ queryKey: key, exact: true })?.setState({ fetchStatus: "fetching" });
  }
  const archiveFailed = (input.erroring ?? []).includes("archive");
  b.queryClient.setQueryDefaults(b.keys.archive(), archiveFailed ? { retryOnMount: false } : {});
  for (const name of input.erroring ?? []) {
    const key = name === "overview" ? b.keys.overview()
      : name === "approvals" ? b.keys.approvals()
      : name === "archive" ? b.keys.archive()
      : epicKey ? b.keys.epic(epicKey.repo, epicKey.issue) : null;
    if (!key) throw new Error("render seam: erroring epic needs data.epic or epicKey");
    const cache = b.queryClient.getQueryCache();
    const query = cache.find({ queryKey: key, exact: true }) ?? (name === "archive" ? cache.build(b.queryClient, { queryKey: key }) : undefined);
    query?.setState({ status: "error", error: new Error("boom") });
  }
  const navigation = input.navigation === false ? undefined : {
    openAgent: ({ agentId }: { agentId: string }) => void calls.openAgent.push(agentId),
    openWorkspace: ({ workspaceId }: { workspaceId: string }) => void calls.openWorkspace.push(workspaceId),
  };
  const host = { id: HOST_ID, label: "Render host" };
  const callbacks = {
    onOpen: (repo: string, issue: number) => void calls.openEpic.push({ repo, issue }),
    onOpenEpic: (repo: string, issue: number) => void calls.openEpic.push({ repo, issue }),
    onOpenApprovals: () => void calls.openApprovals++,
    remainingOnly: input.remainingOnly ?? true,
    onRemainingOnly: (on: boolean) => void calls.remainingOnly.push(on),
    onParallel: (task: string) => {
      if (!epicKey) throw new Error("render seam: onParallel needs data.epic or epicKey");
      calls.parallel.push({ ...epicKey, task });
    },
  };
  const base = { colors: THEME.colors, compact, now: nowMs, navigation };
  const target = input.screen;
  let element;
  if (typeof target === "object") {
    const component = b[target.component];
    if (typeof component !== "function") throw new Error(`render seam: unknown component ${target.component}`);
    element = createElement(component, { ...base, ...callbacks, ...target.props });
  } else if (target === "screen") {
    element = createElement(b.Screen, { theme: THEME, host, layout: { compact, platform: "web" }, navigation, params: {} });
  } else if (target === "sidebar") {
    element = createElement(b.SidebarItem, { theme: THEME, host, layout: { compact, platform: "web" }, currentScreen: null, openScreen() {}, openPopover() {} });
  } else if (target === "overview") {
    element = createElement(b.Overview, { ...base, activeAgentId: input.activeAgentId, ...callbacks, ui: { ...b.OVERVIEW_UI, ...input.overviewUi }, onUi: () => {} });
  } else if (target === "epic") {
    if (!epicKey) throw new Error("render seam: the epic screen needs data.epic or epicKey");
    element = createElement(b.EpicDetail, { ...base, ...callbacks, repo: epicKey.repo, issue: epicKey.issue });
  } else {
    element = createElement(b.Approvals, { ...base, ...callbacks });
  }
  const realNow = Date.now;
  const hadTz = Object.prototype.hasOwnProperty.call(process.env, "TZ");
  const realTz = process.env.TZ;
  Date.now = () => nowMs;
  process.env.TZ = input.timeZone ?? "Asia/Seoul";
  let html: string;
  try {
    html = renderToStaticMarkup(createElement(QueryClientProvider, { client: b.queryClient }, element));
  } finally {
    Date.now = realNow;
    if (hadTz) process.env.TZ = realTz;
    else delete process.env.TZ;
  }
  const root = parseTree(html);
  const handlers = b.hostState.handlers; // this render's own: a later render resets hostState
  return {
    html, root, calls,
    byTestID: (id) => walk(root, (n) => n.testID === id),
    byType: (type) => walk(root, (n) => n.type === type),
    press(node) {
      const handler = node.key === null ? undefined : handlers.get(node.key);
      if (!handler) throw new Error("render seam: no onPress on this node");
      handler();
    },
    type(node, text) {
      const handler = node.type !== "TextInput" || node.key === null ? undefined : handlers.get(node.key);
      if (!handler) throw new Error("render seam: no onChangeText on this node");
      handler(text);
    },
    sidebarMode: () => b.readSidebarMode(),
    archived: b.hostState.archived,
  };
}
