// The release executor on a REAL panel: the switch, the sweep, and the sentence the row ends up carrying.
//
// The gates themselves are proved in test/worktree-release.test.js; this file proves the wiring the reader actually
// meets — a request sitting in the store when the panel boots is swept, refused on the panel's own evidence, and the
// refusal is written back onto that tree's ROW in `/api/state`, which is the field the page draws. Nothing here needs
// GitHub: both cases are refused BEFORE the PR is ever asked about, which is also the point — a closed switch or one
// uncommitted file stops the act without a single remote call.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { configureRepo, git, post, ran, slash, startPanel, waitForRow } from "../tools/panel-testkit.mjs";

// A repo with one commit on main and one worktree `<repo>/.worktrees/tree-1a2b3c`, cut from main. The tree lives
// inside the project on purpose: a row is a tree this project OWNS (`isInsideProject`), and a tree outside it is not
// on the board at all.
async function makeBoard() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-release-panel-"));
  const repos = path.join(dir, "repos");
  const proj = path.join(repos, "proj");
  const tree = path.join(proj, ".worktrees", "tree-1a2b3c");
  await mkdir(proj, { recursive: true });
  git(proj, ["init", "-q", "-b", "main"]);
  configureRepo(proj);
  await writeFile(path.join(proj, "README.md"), "# test\n", "utf8");
  git(proj, ["add", "."]);
  git(proj, ["commit", "-q", "-m", "init"]);
  git(proj, ["worktree", "add", "-q", "-b", "feature", slash(tree)]);
  return { dir, repos, proj, tree };
}

// ONE BOARD PER TEST, WHICH IS ALSO ONE STORE ROOT PER TEST.
//
// `board.dir` is the panel's whole store: `logs/projects.json` (the discovery cache), `logs/jobs.json`, the tree
// cache and the releases file all live under it. Three tests shared one board, and the panel's first act on a boot is
// to read `logs/projects.json` as its project list (`lib/projects.js` `loadCache`, then `get projects`, which answers
// `this.list` whenever it is not empty) - a record that carries the repo's branches, remote and rules but NOT
// `releaseWorktrees`, because a discovery pass never writes the switches. The first test's panel wrote that cache
// behind its own boot pass; the second test's panel read it, `releasesEnabled(project)` was false while its own
// config.json said true, and its row carried the FIRST test's sentence ("releaseWorktrees is off for project proj"),
// so line 125 asserted against a neighbour's fixture. A board of its own is the one shape where that cannot happen:
// nothing a test's panel writes is on the next test's path.
async function boardFor() {
  return makeBoard();
}

// This board's own releases file, a panel on it, and ONE teardown hook for both: the panel stops (it holds the port
// and writes the store) and THEN the board goes, because a directory removed under a live panel fails on Windows and
// leaves the panel running. Two hooks could run in either order, so there is one.
async function panelOn(t, board, { releaseWorktrees, agentCleanup, runId }) {
  const { file } = await seedRequest(board, { runId });
  const panel = await startPanel({
    dir: board.dir,
    keep: true,
    config: configFor(board, { releaseWorktrees, agentCleanup, releasesFile: file }),
  });
  t.after(async () => {
    await panel.stop();
    await rm(board.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { panel, file };
}

const configFor = (board, { releaseWorktrees, agentCleanup, releasesFile }) => ({
  scanRoots: [slash(board.repos)],
  projects: [
    {
      name: "proj",
      path: slash(board.proj),
      mainBranch: "main",
      remote: null,
      ...(releaseWorktrees === undefined ? {} : { releaseWorktrees }),
    },
  ],
  // The board's own veto (Settings → Board → Agents clean up), above every project's grant.
  ...(agentCleanup === undefined ? {} : { agentCleanup }),
  jobsFile: path.join(board.dir, "logs", "jobs.json"),
  assistantFile: path.join(board.dir, "logs", "assistant.json"),
  projectsCacheFile: path.join(board.dir, "logs", "projects.json"),
  releasesFile: releasesFile || path.join(board.dir, "logs", "releases.json"),
  assistant: { enabled: false },
});

// A request already in the store, as lib/jobs.js would have written it as a turn ended. One file per board: the path
// is this board's own `logs/releases.json`, so a request can never arrive from a board another test made.
async function seedRequest(board, { runId = "run-seeded", why = "the PR is merged and the tree is clean" } = {}) {
  const file = path.join(board.dir, "logs", "releases.json");
  const key = `proj::${slash(board.tree)}`;
  const rec = {
    key,
    project: "proj",
    path: slash(board.tree),
    branch: "feature",
    why,
    requestedAt: new Date().toISOString(),
    runId,
    thread: "wtgui-release-probe",
    state: "requested",
    outcome: null,
    at: null,
    detail: "",
    steps: [],
  };
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ version: 1, requests: { [key]: rec } }, null, 2)}\n`, "utf8");
  return { file, key };
}

const hasRef = (cwd, ref) => ran(cwd, ["rev-parse", "--verify", "--quiet", ref]);

test("a request on a project with the switch off is refused, and nothing on disk is touched", { timeout: 120_000 }, async (t) => {
  const board = await boardFor();
  const { panel, file } = await panelOn(t, board, { releaseWorktrees: undefined, runId: "run-seeded" });
  const r = await post(panel.base, "/api/reload", { body: {} });
  assert.equal(r.status, 200, `reload must succeed: ${r.text.slice(0, 200)}`);

  const row = await waitForRow(panel.base, "proj", board.tree, { predicate: (w) => Boolean(w.release?.outcome), what: "the row's release outcome", timeout: 60_000 });
  assert.match(row.release.outcome, /^refused: releaseWorktrees is off for project proj/);
  assert.equal(row.release.state, "refused");
  assert.equal(row.release.runId, "run-seeded");
  assert.equal(row.release.path, slash(board.tree));
  assert.ok(row.release.requestedAt, "the row says when the request was made");
  assert.equal(row.release.why, "the PR is merged and the tree is clean");
  // The tree, its branch and the record itself are exactly where they were.
  assert.equal(existsSync(board.tree), true);
  assert.equal(hasRef(board.proj, "refs/heads/feature"), true, "the branch is still there");
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.equal(Object.values(saved.requests)[0].state, "refused");
  assert.equal(panel.log().includes("release "), true, "the panel logged the decision");
});

test("with the switch on, one uncommitted file refuses the release and the row says which gate", { timeout: 120_000 }, async (t) => {
  const board = await boardFor();
  await writeFile(path.join(board.tree, "scratch.txt"), "not committed\n", "utf8");
  const { panel } = await panelOn(t, board, { releaseWorktrees: true, runId: "run-dirty" });
  const r = await post(panel.base, "/api/reload", { body: {} });
  assert.equal(r.status, 200, `reload must succeed: ${r.text.slice(0, 200)}`);

  const row = await waitForRow(panel.base, "proj", board.tree, { predicate: (w) => Boolean(w.release?.outcome), what: "the row's release outcome", timeout: 60_000 });
  // The sentence is THIS test's request: the run that asked is the field a neighbour's row cannot carry, so a
  // sentence that arrived from another test's fixture fails here by name instead of at the gate it names.
  assert.equal(row.release.runId, "run-dirty", "the sentence on the row belongs to this test's request");
  assert.match(row.release.outcome, /^refused: the tree is not clean \(1 changed path\)/);
  assert.equal(row.release.state, "refused");
  // Nothing was removed: the tree, its untracked file and its branch are all still there.
  assert.equal(existsSync(board.tree), true);
  assert.equal(existsSync(path.join(board.tree, "scratch.txt")), true);
  assert.equal(git(board.proj, ["worktree", "list", "--porcelain"]).includes(slash(board.tree)), true);
  assert.equal(hasRef(board.proj, "refs/heads/feature"), true, "the branch is still there");
});

test("a project with the grant is still refused while the board's switch is off, and nothing on disk is touched", { timeout: 120_000 }, async (t) => {
  const board = await boardFor();
  const { panel, file } = await panelOn(t, board, { releaseWorktrees: true, agentCleanup: false, runId: "run-veto" });
  const r = await post(panel.base, "/api/reload", { body: {} });
  assert.equal(r.status, 200, `reload must succeed: ${r.text.slice(0, 200)}`);

  const row = await waitForRow(panel.base, "proj", board.tree, { predicate: (w) => Boolean(w.release?.outcome), what: "the row's release outcome", timeout: 60_000 });
  // The sentence names the row the reader pressed, not the project key they never edited: this refusal is the
  // switch's, and a reader who goes looking for `releaseWorktrees` in config.json finds it true and is confused.
  assert.match(row.release.outcome, /^refused: agent cleanup is off in Settings → Board → Agents clean up/);
  assert.equal(row.release.state, "refused");
  assert.equal(existsSync(board.tree), true);
  assert.equal(hasRef(board.proj, "refs/heads/feature"), true, "the branch is still there");
  const saved = JSON.parse(await readFile(file, "utf8"));
  assert.equal(Object.values(saved.requests)[0].state, "refused");
});
