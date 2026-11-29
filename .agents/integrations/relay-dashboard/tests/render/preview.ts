import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ApprovalsOutput, EpicOutput, OverviewOutput } from "../../shared/contracts";
import type { ResumePreviewOutput } from "../../shared/control-contracts";
import { renderScreen, type RenderInput } from "./render";
import { THEME } from "./theme";

// Dev preview (spec R37, C45·C46): the seam's fixtures, one script-free HTML per screen; --browser adds a screenshot each.

const PLUGIN_DIR = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const read = (name: string) => JSON.parse(readFileSync(join(PLUGIN_DIR, "tests", "fixtures", name), "utf8"));
const WINDOW_HEIGHT = 1000; // provisional: tall enough for the longest mock screen at 1440 wide

// Identity, not text: symlinked paths and case variants of the plugin directory name the same dev+ino as PLUGIN_DIR.
function insidePlugin(path: string): boolean {
  const plugin = statSync(PLUGIN_DIR);
  for (let dir = path; ; dir = dirname(dir)) {
    if (existsSync(dir)) {
      const s = statSync(dir);
      if (s.dev === plugin.dev && s.ino === plugin.ino) return true;
    }
    if (dirname(dir) === dir) return false;
  }
}

export async function main(argv: string[]): Promise<number> {
  const flag = (name: string) => {
    const at = argv.indexOf(name);
    return at < 0 ? undefined : argv[at + 1];
  };
  const outArg = flag("--out");
  const browser = flag("--browser");
  if (!outArg) {
    console.error("usage: npm run preview -- --out <directory> [--browser <executable>]");
    return 2;
  }
  const out = resolve(outArg);
  if (insidePlugin(out)) {
    console.error(`preview: --out must be outside the plugin directory (${PLUGIN_DIR})`);
    return 2;
  }

  const ui = read("mock-ui.json") as { now: string; data: { overview: OverviewOutput; epics: Record<string, EpicOutput>; approvals: ApprovalsOutput; preview30: ResumePreviewOutput } };
  const m30 = read("mock-epic-30.json") as { data: { epic: EpicOutput } };
  const { overview, approvals, epics, preview30 } = ui.data;
  const confirm = approvals.inbox.state === "unknown" ? undefined : approvals.inbox.value.confirm[0];
  const now30 = "2026-11-28T10:10:00.000Z"; // mock-epic-30.json's own read time
  const screens: [name: string, input: RenderInput][] = [
    ["home", { screen: "overview", data: { overview, approvals }, now: ui.now }],
    ...(["41", "12"] as const).map((n): [string, RenderInput] => [`epic-${n}`, { screen: "epic", data: { epic: epics[n], ...(n === "12" ? { approvals } : {}) }, now: ui.now }]),
    ["epic-30", { screen: "epic", data: { epic: m30.data.epic, preview: preview30 }, now: now30 }],
    ["epic-7", { screen: "epic", data: { epic: epics["7"] }, now: ui.now }],
    ["approvals", { screen: "approvals", data: { approvals }, now: ui.now }],
    ["approval-confirm", { screen: { component: "ConfirmStageBody", props: { stage: "confirm", record: confirm } }, data: {}, now: ui.now }],
  ];

  // Each screen renders on its own: one that throws (a stub not built yet) is reported and skipped, the rest are written.
  mkdirSync(out, { recursive: true });
  const written: string[] = [];
  let failed = 0;
  for (const [name, input] of screens) {
    try {
      const { html } = await renderScreen(input);
      writeFileSync(join(out, `${name}.html`), `<!doctype html><meta charset="utf-8"><title>${name}</title><body style="margin:0;background:${THEME.colors.surface0}">${html}`);
      written.push(name);
    } catch (e) {
      failed++;
      console.error(`preview: ${name} failed to render: ${(e as Error).message}`);
    }
  }
  console.log(`preview: wrote ${written.length} of ${screens.length} HTML files to ${out}`);

  if (!browser) return failed ? 1 : 0;
  for (const name of written) {
    try {
      execFileSync(browser, ["--headless", `--screenshot=${join(out, `${name}.png`)}`, `--window-size=1440,${WINDOW_HEIGHT}`, `file://${join(out, `${name}.html`)}`], { stdio: "inherit" });
    } catch (e) {
      failed++;
      console.error(`preview: screenshot of ${name} failed: ${(e as Error).message}`);
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
