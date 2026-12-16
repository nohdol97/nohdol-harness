import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ISSUES_JQ, PULLS_JQ } from "../server/executor";
import { commentsRead, ghComments, ghIssue, ghIssues, ghOwner, ghPulls, parseJson } from "../server/sources";
import { fixture, HERE } from "./helpers";

// Spec R161–R163 (2026-12-16 REST reads): the REST adapters — C327 field mapping, C328 the comments page, C332 the list projections.

const REPO = "nohdol97/nohdol-harness";

test("C327 (R162): the real REST epic list maps to the model — author, times, url, OPEN·CLOSED, comment count", () => {
  const list = ghIssues.parse(fixture("gh-api-issues.json"));
  assert.deepEqual(list.map((i) => [i.number, i.state, i.author.login, i.closedAt, i.updatedAt, i.url, i.commentCount]), [
    [43, "OPEN", "nohdol97", null, "2026-11-29T03:53:37Z", "https://github.com/nohdol97/nohdol-harness/issues/43", 9],
    [41, "CLOSED", "nohdol97", "2026-07-26T04:22:58Z", "2026-07-26T04:22:58Z", "https://github.com/nohdol97/nohdol-harness/issues/41", 4],
  ]);
  assert.match(list[0].body, /## 태스크/);
  assert.equal("comments" in list[0], false, "a list answer carries no comments, only their count");
});

test("C327 (R162): the real REST issue, comments and repository map to the model", () => {
  const issue = ghIssue.parse(fixture("gh-api-issue.json"));
  assert.deepEqual([issue.number, issue.state, issue.author.login, issue.commentCount], [43, "OPEN", "nohdol97", 9]);
  const comments = ghComments.parse(fixture("gh-api-issue-comments.json"));
  assert.equal(comments.length, 9);
  assert.deepEqual(comments[0], {
    author: { login: "nohdol97" }, authorAssociation: "OWNER", createdAt: "2026-11-29T02:42:22Z",
    body: "착수: T1 스펙 작성 진행 중 (Paseo 0.18.1 플러그인 API·CLI 실측 수집 중)",
  });
  assert.deepEqual(ghOwner.parse(fixture("gh-api-repo.json")).owner, { login: "nohdol97" });
});

test("C327 (R162): PR state — merged_at makes MERGED, else open → OPEN and closed → CLOSED; html_url, updated_at, user map", () => {
  const real = ghPulls.parse(fixture("gh-api-pulls.json"));
  assert.ok(real.length === 3 && real.every((p) => p.state === "MERGED" && p.url.startsWith("https://github.com/nohdol97/nohdol-harness/pull/")));
  const pr = (extra: Record<string, unknown>) => ({
    number: 7, title: "t", state: "open", merged_at: null, user: { login: "a" }, html_url: "https://github.com/o/r/pull/7", updated_at: "2026-12-16T00:00:00Z", body: "b", ...extra,
  });
  const parsed = ghPulls.parse([pr({}), pr({ state: "closed" }), pr({ state: "closed", merged_at: "2026-12-15T00:00:00Z" }), pr({ user: null, body: null })]);
  assert.deepEqual(parsed.map((p) => p.state), ["OPEN", "CLOSED", "MERGED", "OPEN"]);
  assert.deepEqual(parsed[0], { number: 7, title: "t", state: "OPEN", url: "https://github.com/o/r/pull/7", updatedAt: "2026-12-16T00:00:00Z", body: "b", author: { login: "a" } });
  assert.deepEqual([parsed[3].author.login, parsed[3].body], ["ghost", ""], "a deleted user is ghost, a PR without a body has an empty one");
});

const issueItem = (extra: Record<string, unknown> = {}) => ({
  number: 5, title: "에픽", state: "open", user: { login: "a" }, author_association: "OWNER", body: "## 태스크\n", comments: 0,
  closed_at: null, updated_at: "2026-12-16T00:00:00Z", html_url: "https://github.com/o/r/issues/5", ...extra,
});

test("C327 (R161 ①·R162): PR items in the issue list (`pull_request` kept by the projection — D193) are dropped; a null user is ghost, a null body empty", () => {
  const list = ghIssues.parse([
    issueItem(),
    issueItem({ number: 6, pull_request: true }),
    issueItem({ number: 8, user: null, body: null, state: "closed", closed_at: "2026-12-15T00:00:00Z" }),
  ]);
  assert.deepEqual(list.map((i) => [i.number, i.state, i.author.login, i.body]), [[5, "OPEN", "a", "## 태스크\n"], [8, "CLOSED", "ghost", ""]]);
});

test("C327 (R162): an issue state outside open·closed, a PR draft state or a count that is not an integer is 「형식 다름」", () => {
  const bad = (schema: Parameters<typeof parseJson>[3], value: unknown) => parseJson(JSON.stringify(value), "github", 0, schema, "gh");
  for (const [schema, value] of [
    [ghIssues, [issueItem({ state: "merged" })]],
    [ghIssues, [issueItem({ comments: "3" })]],
    [ghIssue, issueItem({ comments: -1 })],
    [ghIssue, issueItem({ html_url: undefined })],
    [ghPulls, [{ number: 7, title: "t", state: "draft", merged_at: null, user: { login: "a" }, html_url: "u", updated_at: "x", body: "" }]],
    [ghComments, [{ user: { login: "a" }, author_association: "OWNER", body: "x" }]],
  ] as const) {
    const read = bad(schema, value);
    assert.ok(!read.ok && read.detail === "gh: 형식 다름", JSON.stringify(value));
  }
});

test("C327 (R22·R162): <private> is redacted in issue titles and bodies, comment bodies and PR titles; PR bodies stay as read", () => {
  const issue = ghIssue.parse(issueItem({ title: "제목 <private>T</private>", body: "본문 <private>B</private>" }));
  assert.deepEqual([issue.title, issue.body], ["제목 「비공개 1줄 숨김」", "본문 「비공개 1줄 숨김」"]);
  const [c] = ghComments.parse([{ user: { login: "a" }, author_association: "OWNER", body: "로그 <private>C</private>", created_at: "2026-12-16T00:00:00Z" }]);
  assert.equal(c.body, "로그 「비공개 1줄 숨김」");
  const [p] = ghPulls.parse([{ number: 7, title: "feat <private>P</private>", state: "open", merged_at: null, user: { login: "a" }, html_url: "u", updated_at: "x", body: "Closes #5 <private>K</private>" }]);
  assert.deepEqual([p.title, p.body], ["feat 「비공개 1줄 숨김」", "Closes #5 <private>K</private>"]);
});

test("C328 (R163): the comments read is none without comments, page-less up to 100, else the last page", () => {
  const at = (count: number) => commentsRead(REPO, { number: 43, commentCount: count });
  assert.equal(at(0), null, "no comments: no read");
  assert.deepEqual(at(1), { kind: "gh-issue-comments", repo: REPO, issue: 43, page: null });
  assert.deepEqual(at(100), { kind: "gh-issue-comments", repo: REPO, issue: 43, page: null });
  assert.deepEqual(at(101), { kind: "gh-issue-comments", repo: REPO, issue: 43, page: 2 });
  assert.deepEqual(at(200), { kind: "gh-issue-comments", repo: REPO, issue: 43, page: 2 });
  assert.deepEqual(at(250), { kind: "gh-issue-comments", repo: REPO, issue: 43, page: 3 });
});

test("C332 (R161 ①④·D193): each list projection keeps every field its adapter reads, and the list fixtures are the answers of that projection", () => {
  const keys = (shape: object) => Object.keys(shape).sort();
  for (const [jq, fields] of [
    [ISSUES_JQ, keys(ghIssue.in.shape)],
    [PULLS_JQ, keys(ghPulls.element.in.shape)],
  ] as const) {
    for (const f of fields) assert.match(jq, new RegExp(`[{,] ?${f}\\b`), `the projection keeps ${f}`);
    assert.match(jq, /user: \(if \.user then \{login: \.user\.login\} else null end\)/, "user cut to its login, null kept");
  }
  assert.match(ISSUES_JQ, /\(if \.pull_request then \{pull_request: true\} else \{\} end\)/, "a PR item keeps the key the adapter drops it by");
  for (const [name, jq, fields] of [
    ["gh-api-issues.json", ISSUES_JQ, keys(ghIssue.in.shape)],
    ["gh-api-pulls.json", PULLS_JQ, keys(ghPulls.element.in.shape)],
  ] as const) {
    const doc = JSON.parse(readFileSync(join(HERE, "fixtures", name), "utf8"));
    assert.equal(doc._source.jq, jq, `${name} was projected with the current constant`);
    assert.ok(doc._source.command.endsWith(` --jq '${jq}'`), name);
    for (const item of doc.data) assert.deepEqual(keys(item), fields, `${name}: only the projected fields`);
  }
});
