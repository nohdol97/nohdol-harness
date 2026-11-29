import { fileURLToPath } from "node:url";
import { NotImplementedError } from "../../shared/not-implemented";

/** #45 T0 stub (spec 「화면 렌더」, C45·C46): `npm run preview -- --out <dir> [--browser <exe>]`; T2 builds it. */
export async function main(argv: string[]): Promise<number> {
  throw new NotImplementedError("C45");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
