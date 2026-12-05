// Epic body lint (R142), run from this directory:
//   npx --no-install tsx scripts/epic-lint.ts <body.md> [--baseline <live-body.md>]
// Exit 0 clean, 65 problems found (one per line), 64 usage or unreadable file. The last line always starts with
// `epic-lint:`; any other exit (npx without node_modules exits 1) means the lint did not run.
import { readFileSync } from "node:fs";
import { lintEpicBody } from "../server/epic-lint";

const [file, flag, base, ...extra] = process.argv.slice(2);
let body: string;
let baseline: string | undefined;
try {
  if (!file || (flag !== undefined && (flag !== "--baseline" || !base)) || extra.length)
    throw new Error("usage: epic-lint.ts <epic-body.md> [--baseline <live-body.md>]");
  body = readFileSync(file, "utf8");
  if (base) baseline = readFileSync(base, "utf8");
} catch (e) {
  console.error(`epic-lint: ${(e as Error).message}`);
  process.exit(64);
}
const issues = lintEpicBody(body, baseline);
for (const i of issues) console.log(`- ${i.task ?? (i.line ? "(ID 없음)" : "(에픽)")}: ${i.problem}${i.line ? `\n    ${i.line.slice(0, 160)}` : ""}`);
if (issues.length) {
  console.log(`epic-lint: ${issues.length}건${baseline !== undefined ? "(기준선에 없던 것)" : ""} — 고친 뒤 다시 실행한다`);
  process.exit(65);
}
console.log("epic-lint: OK");
