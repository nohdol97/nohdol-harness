import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { transform } from "esbuild";
import * as sdk from "@getpaseo/plugin/internal/windows-command";
import { PLUGIN_DIR, withEnv } from "./helpers";

// C217 (R123): the Paseo daemon bundles the plugin with an allowlist of SDK specifiers (0.18.1 plugin-sdk-specifiers.js);
// any other `@getpaseo/plugin*`·`@paseo/plugin*` import fails the load with 「Unknown SDK module」. It checks `shared/` as
// its own target (`checkSharedDependencies`), refusing server-only and client-only specifiers there.

const SHARED = ["@getpaseo/plugin"];
const SERVER = new Set([...SHARED, "@getpaseo/plugin/server", "@getpaseo/plugin/server/provider", "@getpaseo/plugin/server/usage", "@getpaseo/plugin/server/acp"]);
const CLIENT = new Set([...SHARED, "@getpaseo/plugin/client", "@getpaseo/plugin/client/ui", "@getpaseo/plugin/client/react-native"]);

function sources(...roots: string[]): string[] {
  const files: string[] = [];
  const walk = (p: string) => {
    if (statSync(p).isDirectory()) for (const name of readdirSync(p)) walk(join(p, name));
    else if (/\.tsx?$/.test(p)) files.push(p);
  };
  for (const root of roots) walk(join(PLUGIN_DIR, root));
  return files;
}

/** Every SDK specifier in quotes — static `from`, side-effect and dynamic `import(...)` alike. */
const sdkSpecifiers = (source: string) => [...source.matchAll(/["'](@(?:getpaseo|paseo)\/plugin(?:\/[^"']*)?)["']/g)].map((m) => m[1]);

test("C217 (R123): server, shared and client import only the SDK specifiers the daemon allowlists for their side", () => {
  const sides: [string, string[], Set<string>][] = [
    ["server", sources("server", "index.server.ts"), SERVER],
    ["shared", sources("shared"), new Set(SHARED)],
    ["client", sources("client", "index.client.tsx"), CLIENT],
  ];
  for (const [side, files, allowed] of sides) {
    assert.ok(files.length > 0, `${side} sources exist`);
    const outside = files.flatMap((f) => sdkSpecifiers(readFileSync(f, "utf8")).filter((s) => !allowed.has(s)).map((s) => `${relative(PLUGIN_DIR, f)}: ${s}`));
    assert.deepEqual(outside, [], `${side} imports outside the daemon allowlist`);
  }
});

test("C217 (R123): the vendored server/windows-command.ts answers as the SDK internal module over the sample set", async () => {
  const own = await import("../server/windows-command");
  const bin = mkdtempSync(join(tmpdir(), "relay-wincmd-"));
  const other = mkdtempSync(join(tmpdir(), "relay-wincmd-other-"));
  for (const name of ["paseo.cmd", "gh.exe", "tool.BAT", "both.exe", "both.cmd"]) writeFileSync(join(bin, name), "");
  const envs: NodeJS.ProcessEnv[] = [
    { PATH: `${other};${bin}`, PATHEXT: ".exe;.cmd" },
    { Path: `${bin}`, PathExt: ".CMD;.EXE" },
    { PATH: bin },
    { PATH: "", PATHEXT: "" },
    {},
    { PATH: `;;${bin};`, PATHEXT: ";.bat;" },
  ];
  for (const env of envs) {
    for (const name of ["paseo", "gh", "tool", "both", "nope", "paseo.cmd", "bin/paseo", "bin\\paseo", ""]) {
      assert.equal(own.findWindowsCommand(name, env), sdk.findWindowsCommand(name, env), `findWindowsCommand(${name}, ${JSON.stringify(env)})`);
    }
  }
  for (const path of ["a.cmd", "a.bat", "A.CMD", "a.Bat", "a.exe", "a", "C:\\x\\paseo.cmd", "/x/paseo.cmd.exe"]) {
    for (const platform of ["win32", "darwin", "linux"] as NodeJS.Platform[]) {
      assert.equal(own.isWindowsCommandScript(path, platform), sdk.isWindowsCommandScript(path, platform), `${path} on ${platform}`);
    }
    assert.equal(own.isWindowsCommandScript(path), sdk.isWindowsCommandScript(path), `${path} on the default platform`);
  }
  for (const daemon of [undefined, "C:\\Windows\\System32\\cmd.exe"]) {
    await withEnv({ ComSpec: daemon, COMSPEC: undefined }, async () => {
      for (const env of [{}, { ComSpec: "D:\\cmd.exe" }, { COMSPEC: "E:\\cmd.exe" }, { ComSpec: "" }]) {
        assert.equal(own.windowsCommandShell(env), sdk.windowsCommandShell(env), `ComSpec ${JSON.stringify(env)} with daemon ${daemon}`);
      }
    });
  }
  const commands = ["C:\\Users\\u\\.local\\bin\\paseo.cmd", "C:\\Program Files (x86)\\Paseo\\paseo.exe", '"C:\\q\\paseo.cmd"', "", "a%b", "plain"];
  const argSets = [[], ["send", "--prompt-file", "C:\\t\\message.txt", "id"], ["has space", "a&b", "(x)", "^", "%PATH%", "!x!", 'say "hi"', "", "tail\\", 'q\\"', "k=v", "t\tab", "*?<>|;,`[]"]];
  for (const command of commands) {
    assert.equal(own.quoteWindowsCommand(command), sdk.quoteWindowsCommand(command), `quote ${command}`);
    for (const args of argSets) {
      for (const commandScript of [true, false]) {
        assert.equal(own.windowsCommandLine(command, args, { commandScript }), sdk.windowsCommandLine(command, args, { commandScript }), `${command} ${JSON.stringify(args)} ${commandScript}`);
      }
    }
  }
  for (const broken of ["a\nb", "a\rb", "\r\n"]) {
    for (const commandScript of [true, false]) {
      const message = (f: () => unknown) => {
        try {
          f();
        } catch (e) {
          return (e as Error).message;
        }
        return "no throw";
      };
      const theirs = message(() => sdk.windowsCommandLine("x.cmd", ["ok", broken], { commandScript }));
      assert.notEqual(theirs, "no throw");
      assert.equal(message(() => own.windowsCommandLine("x.cmd", ["ok", broken], { commandScript })), theirs, JSON.stringify(broken));
    }
  }
});

test("C217 (R123): the vendored server/windows-command.ts compiles to the same code as the SDK module — only its type annotations differ", async () => {
  const options = { minifyWhitespace: true, minifySyntax: true, legalComments: "none" } as const;
  const read = (path: string) => readFileSync(join(PLUGIN_DIR, path), "utf8");
  const own = await transform(read("server/windows-command.ts"), { ...options, loader: "ts" });
  const theirs = await transform(read("node_modules/@getpaseo/plugin/dist/server/process-internal/windows-command.js"), { ...options, loader: "js" });
  assert.ok(theirs.code.length > 0);
  assert.equal(own.code, theirs.code);
});
