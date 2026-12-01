import { createControl } from "../server/control";
import { createExecutor, type Runner } from "../server/executor";
import { createService } from "../server/service";
import { ControlWorld, ISSUE, NOW, OWNER, PROVIDERS, REPO, TITLE } from "./control-world";
import { MIN, fakeRunner, harnessRoot, viaRegistry, type Reply } from "./helpers";

// A fake GitHub + Paseo for the #47 register tests (spec 「기존 이슈 등록 (#47)」): the issue's state, labels and
// `gh` failures are fields the tests set; the label edit is applied to the world, so a later list read shows the card.

export class RegisterWorld extends ControlWorld {
  title = TITLE;
  state = "OPEN";
  url: string | null = null;
  labels: string[] = [];
  /** No trusted progress log on the issue (the 「다음」 is empty). */
  noLog = false;
  providers: { provider: string; modes: string }[] = PROVIDERS.map((p) => ({ ...p }));
  /** Merged over the plugin settings on every read (a test changes them between preview and run). */
  settings: Record<string, unknown> = {};
  /** When set, `gh issue view` fails with `viewExit` (exit 1 by default, or a timeout) and this stderr. */
  viewStderr: string | null = null;
  viewExit: number | "timeout" = 1;
  /** Verbs ("issue view", "issue list", "ls", "provider ls") that fail with exit 1. */
  failVerbs = new Set<string>();
  editReply: Reply | null = null;
  /** The repository's label definitions `gh label list --search epic` answers with (R61); a created label joins them. */
  labelDefs: string[] = ["epic"];
  createReply: Reply | null = null;
  runReply: Reply | null = null;
  /** The next `gh issue list` answers with the world as it is when it starts, then waits for this. */
  listGate: Promise<void> | null = null;

  constructor() {
    super();
    // No session of the issue's epic: a registrable issue.
    this.sessions = [{ id: OWNER, alive: true, created: NOW - 20 * MIN }];
    const base = this.route;
    this.route = (command, args) => {
      const key = command === "gh" ? `${args[0]} ${args[1]}` : args[0] === "provider" ? `provider ${args[1]}` : args[0];
      if (this.failVerbs.has(key)) return { exitCode: 1 };
      if (command === "gh") {
        if (key === "issue view" && this.viewStderr !== null) return this.viewExit === "timeout" ? { fail: "timeout" } : { exitCode: this.viewExit };
        if (key === "issue edit") {
          if (this.editReply) return this.editReply;
          if (!this.labels.includes("epic")) this.labels.push("epic");
          return "";
        }
        if (key === "issue list") return this.labels.includes("epic") ? [this.issue()] : [];
        if (key === "label list") return this.labelDefs.map((name) => ({ name }));
        if (key === "label create") {
          if (this.createReply) return this.createReply;
          this.labelDefs.push(args[2]);
          return "";
        }
      } else {
        if (key === "provider ls") return this.providers;
        if (key === "run" && this.runReply) return this.runReply;
      }
      return base(command, args);
    };
  }

  issue() {
    const base = super.issue();
    return {
      ...base, title: this.title, state: this.state, url: this.url ?? base.url,
      labels: this.labels.map((name) => ({ name })),
      comments: this.noLog ? this.comments : base.comments,
    };
  }
}

export function setupRegister(world = new RegisterWorld(), root = harnessRoot()) {
  const fake = fakeRunner(world.route);
  const run: Runner = async (command, args, options) => {
    if (args[0] === "run" && world.runGate) await world.runGate;
    if (command === "gh" && args[0] === "issue" && args[1] === "list") {
      const gate = world.listGate;
      world.listGate = null;
      const answered = await fake.run(command, args, options);
      if (gate) await gate;
      return answered;
    }
    try {
      return await fake.run(command, args, options);
    } catch (e) {
      if (command === "gh" && args[1] === "view" && world.viewStderr !== null) Object.assign(e as object, { stderr: world.viewStderr });
      throw e;
    }
  };
  const deps = {
    exec: createExecutor(run),
    readSettings: async () => viaRegistry({ harnessRoot: root, repositories: [REPO], paseoCli: "paseo", ...world.settings }),
    now: () => world.clock,
  };
  const gh = (verb: string) => fake.calls.filter((c) => c.command === "gh" && `${c.args[0]} ${c.args[1]}` === verb);
  return {
    control: createControl(deps), service: createService(deps), world, root, calls: fake.calls, exec: deps.exec,
    edits: () => gh("issue edit"),
    creates: () => gh("label create"),
    labelLists: () => gh("label list"),
    views: () => gh("issue view"),
    lists: (repo = REPO) => gh("issue list").filter((c) => c.args.includes(repo)),
    runs: () => fake.calls.filter((c) => c.command !== "gh" && c.args[0] === "run"),
    detaches: () => fake.calls.filter((c) => c.command !== "gh" && c.args[0] === "agent" && c.args[1] === "detach"),
    /** Every call that writes: a label definition, a label edit, a session run or a detach. */
    writes: () => fake.calls.filter((c) => (c.command === "gh" && (c.args[1] === "edit" || c.args[1] === "create")) || (c.command !== "gh" && (c.args[0] === "run" || (c.args[0] === "agent" && c.args[1] === "detach")))),
  };
}

export type RegisterSetup = ReturnType<typeof setupRegister>;
export { ISSUE, REPO };

/** The preview of the world's issue, and the register input built from it with the fingerprint and prompt it gave. */
export async function previewOf(s: RegisterSetup, issue = ISSUE, repo = REPO) {
  return s.control.registerPreview({ repo, issue });
}

export function registerInputFrom(preview: { repo: string; issue: number; fingerprint: string | null; prompt: string }, extra: Record<string, unknown> = {}) {
  return {
    repo: preview.repo, issue: preview.issue, expectedFingerprint: preview.fingerprint, prompt: preview.prompt,
    provider: "claude", model: "claude-opus-5-5", ...extra,
  };
}
