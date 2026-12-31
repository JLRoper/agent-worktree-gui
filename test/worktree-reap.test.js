// THE BULK REAPER: the guards, the export, the removal and the state records, on throwaway repositories.
//
// Why this test exists at all: the tool deletes trees, and the only thing that makes a delete safe is the export
// written BEFORE it. So the fixture is built to make each verdict reachable in one repo - an old clean tree with no
// PR, an old DIRTY tree holding one uncommitted edit and one untracked file, a young tree, a turnover container, a
// tree a merged PR proves, and a tree a live job holds - and the assertions are on the artefacts: the patch folder's
// three files, the tree that is gone, the branch that is gone, the young tree that is still standing, and the state
// records that no longer name the removed trees.
//
// Throwaway repositories under the OS temp dir; nothing here touches this checkout, the panel or its state.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { configureRepo, git, GIT_TEST_ENV, ROOT } from "../tools/panel-testkit.mjs";
import { makeRunner as pruneMakeRunner, runLine, RUN_STATE } from "../lib/worktree-prune.js";
import {
  collectHusks,
  countsOf,
  exportDirFor,
  exportTree,
  formatRow,
  githubCoordsFromRemote,
  grepState,
  holdersOf,
  huskSummary,
  HUSK_MAX_AGE_MS,
  makeRunner,
  makeTargets,
  namesPathIn,
  parseArgs,
  parseWorktreeList,
  reap,
  REAP_MAX_BUFFER,
  removeTree,
  selectHusks,
  sweepHusks,
  verdictFor,
  VERDICT,
} from "../tools/worktree-reap.mjs";

const slash = (p) => String(p).replace(/\\/g, "/");
// The one clock this file measures from: the fixture's dates are placed around it and every run is handed it - the
// in-process calls as `now:`, and the one case that runs the tool as a CLI as `--now`. A run that leaves it unset
// measures its rows against the wall clock instead, so a green assertion ages into a red one as the calendar moves.
const NOW = new Date("2026-12-18T03:00:00.000Z");
const OLD = { GIT_AUTHOR_DATE: "2026-11-28T09:00:00-05:00", GIT_COMMITTER_DATE: "2026-11-28T09:00:00-05:00" };
const OLDER = { GIT_AUTHOR_DATE: "2026-11-18T09:00:00-05:00", GIT_COMMITTER_DATE: "2026-11-18T09:00:00-05:00" };
const YOUNG = { GIT_AUTHOR_DATE: "2026-12-16T09:00:00-05:00", GIT_COMMITTER_DATE: "2026-12-16T09:00:00-05:00" };

const roots = [];
function scratch(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wtgui-reap-${prefix}-`));
  roots.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of roots) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a locked worktree left on disk is the OS's problem, not the suite's */
    }
  }
});

function commit(repo, file, text, message, dates = null) {
  const full = path.join(repo, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
  git(repo, ["add", "--", file]);
  git(repo, ["commit", "-q", "-m", message], dates ? { env: { ...GIT_TEST_ENV, ...dates } } : undefined);
}

function initRepo(prefix) {
  const repo = scratch(prefix);
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  commit(repo, "README.md", "the fixture\n", "the first commit", OLDER);
  return repo;
}

function addTree(repo, name, branch, dates) {
  const tree = path.join(repo, ".worktrees", name);
  git(repo, ["worktree", "add", "-q", "-b", branch, tree, "main"]);
  commit(tree, `${name}.txt`, `${name}\n`, `work in ${name}`, dates);
  return slash(tree);
}

function headOf(tree) {
  return git(tree, ["rev-parse", "HEAD"]);
}

// ---- the pure decisions -----------------------------------------------------------------------------------------

test("parseWorktreeList reads the branch, the tip, a lock and a detached tree", () => {
  const text = [
    "worktree C:/repo",
    "HEAD 1111111111111111111111111111111111111111",
    "branch refs/heads/main",
    "",
    "worktree C:/repo/.worktrees/one",
    "HEAD 2222222222222222222222222222222222222222",
    "branch refs/heads/wtgui/one-abcdef",
    "",
    "worktree C:/repo/.worktrees/two",
    "HEAD 3333333333333333333333333333333333333333",
    "detached",
    "",
    "worktree C:/repo/.worktrees/three",
    "HEAD 4444444444444444444444444444444444444444",
    "branch refs/heads/wtgui/three-abcdef",
    "locked the reader is reading it",
    "",
  ].join("\n");
  const rows = parseWorktreeList(text);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].path, "C:/repo");
  assert.equal(rows[0].branch, "main");
  assert.equal(rows[1].branch, "wtgui/one-abcdef");
  assert.equal(rows[1].head, "2222222222222222222222222222222222222222");
  assert.equal(rows[2].branch, null);
  assert.equal(rows[2].detached, true);
  assert.equal(rows[3].locked, true);
  assert.equal(rows[3].lockReason, "the reader is reading it");
});

test("verdictFor: age gates candidacy, then the proof decides whether an export is written", () => {
  const base = { path: "C:/repo/.worktrees/t", branch: "wtgui/t", ageDays: 20, proof: null };
  const ctx = { primary: "C:/repo", defaultBranch: "main", olderThanDays: 14 };
  assert.equal(verdictFor(base, ctx).verdict, VERDICT.EXPORT);
  assert.equal(verdictFor({ ...base, proof: { number: 9 } }, ctx).verdict, VERDICT.PROVABLE);
  // younger than the cutoff wins over a merged PR: the reader's rule leaves the young ones for a later pass
  assert.equal(verdictFor({ ...base, ageDays: 3, proof: { number: 9 } }, ctx).verdict, VERDICT.KEEP);
  assert.match(verdictFor({ ...base, ageDays: 3 }, ctx).why, /younger than 14 days/);
  assert.equal(verdictFor({ ...base, path: "C:/repo" }, ctx).verdict, VERDICT.KEEP);
  assert.equal(verdictFor({ ...base, branch: "main" }, ctx).verdict, VERDICT.KEEP);
  assert.match(verdictFor({ ...base, branch: "20261201_0140_TASK-853_oldContainer" }, ctx).why, /turnover container/);
  assert.equal(verdictFor({ ...base, locked: true }, ctx).verdict, VERDICT.KEEP);
  assert.equal(verdictFor({ ...base, branch: null }, ctx).verdict, VERDICT.KEEP);
  assert.equal(verdictFor({ ...base, ageDays: null }, ctx).verdict, VERDICT.KEEP);
  const live = new Map([[slash(base.path).toLowerCase(), { id: "job1", status: "running" }]]);
  assert.match(verdictFor(base, { ...ctx, liveByTree: live }).why, /live run holds it/);
  assert.match(verdictFor(base, { ...ctx, ownPaths: [base.path + "/sub"] }).why, /standing in/);
});

test("countsOf and formatRow: the row is anchored on the sha, and the counts add up", () => {
  const rows = [
    { verdict: VERDICT.PROVABLE, branch: "wtgui/a", sha: "aaaaaaaaaaaaaaaa", ageDays: 20, why: "merged PR #1 is its head (branch name)" },
    { verdict: VERDICT.EXPORT, branch: "wtgui/b", sha: "bbbbbbbbbbbbbbbb", ageDays: 18, why: "older than 14 days, no merged PR names it" },
    { verdict: VERDICT.KEEP, branch: "wtgui/c", sha: "cccccccccccccccc", ageDays: 2, why: "younger than 14 days (2.0 d)" },
    { verdict: VERDICT.KEEP, branch: "20261201_0140_TASK-1_cont", sha: "dddddddddddddddd", ageDays: 40, why: "turnover container (TURNOVER_NAME_RE)" },
    { verdict: VERDICT.KEEP, branch: "wtgui/e", sha: "eeeeeeeeeeeeeeee", ageDays: 20, why: "live run holds it (job9, running)" },
  ];
  const counts = countsOf(rows);
  assert.equal(counts.seen, 5);
  assert.equal(counts.provable, 1);
  assert.equal(counts.export_then_remove, 1);
  assert.equal(counts.keep, 3);
  assert.equal(counts.keep_younger, 1);
  assert.equal(counts.keep_protected, 1);
  assert.equal(counts.keep_live, 1);
  const line = formatRow(rows[1]);
  assert.match(line, /^EXPORT_THEN_REMOVE\s+18\.0d bbbbbbbbbbbb /);
  assert.match(line, /wtgui\/b/);
});

test("exportDirFor nests a branch's slashes and githubCoordsFromRemote reads the ssh and https forms", () => {
  assert.equal(slash(exportDirFor("C:/exports", "wtgui/one-abcdef")), "C:/exports/wtgui/one-abcdef");
  assert.equal(slash(exportDirFor("C:/exports", "20261201_0140_TASK-853_x")), "C:/exports/20261201_0140_TASK-853_x");
  assert.deepEqual(githubCoordsFromRemote("git@github.com:JLRoper/agent-worktree-gui.git"), { host: "github.com", owner: "JLRoper", repo: "agent-worktree-gui" });
  assert.deepEqual(githubCoordsFromRemote("https://github.com/JLRoper/agent-worktree-gui"), { host: "github.com", owner: "JLRoper", repo: "agent-worktree-gui" });
  assert.equal(githubCoordsFromRemote("C:/local/path"), null);
});

test("parseArgs defaults to the dry run and refuses an unknown option", () => {
  const dry = parseArgs([]);
  assert.equal(dry.apply, false);
  assert.equal(dry.olderThanDays, 14);
  assert.equal(parseArgs(["--apply", "--older-than-days", "30"]).olderThanDays, 30);
  assert.equal(parseArgs(["--apply"]).apply, true);
  assert.throws(() => parseArgs(["--nope"]), /unknown option/);
  assert.throws(() => parseArgs(["--older-than-days", "soon"]), /number of days/);
});

test("makeTargets and grepState: a record that names the tree is found, a note that mentions it is not", () => {
  const tree = "C:/repo/.worktrees/old-one";
  const targets = makeTargets([{ path: tree, branch: "wtgui/old-one" }]);
  assert.equal(targets.paths.has(slash(tree).toLowerCase()), true);
  assert.equal(targets.branches.has("wtgui/old-one"), true);
  const dir = scratch("grep");
  const state = path.join(dir, "state");
  mkdirSync(state, { recursive: true });
  writeFileSync(
    path.join(state, "known.json"),
    JSON.stringify({ lists: { [`proj::${tree}`]: { key: `proj::${tree}`, path: tree } } }),
  );
  writeFileSync(
    path.join(state, "notes.json"),
    JSON.stringify({ notes: [{ text: `a run once worked in ${tree} and said so` }] }),
  );
  const found = grepState({ stateDir: state, targets });
  assert.deepEqual(
    found.map((hit) => hit.store),
    ["known.json"],
  );
});

// ---- the run, end to end ----------------------------------------------------------------------------------------

function buildFixture() {
  const repo = initRepo("e2e");
  const trees = {
    oldClean: addTree(repo, "old-clean", "wtgui/old-clean", OLD),
    oldDirty: addTree(repo, "old-dirty", "wtgui/old-dirty", OLD),
    young: addTree(repo, "young", "wtgui/young", YOUNG),
    container: addTree(repo, "container", "20261120_0900_TASK-1_oldContainer", OLD),
    proved: addTree(repo, "proved", "wtgui/proved", OLD),
    provedDirty: addTree(repo, "proved-dirty", "wtgui/proved-dirty", OLD),
    live: addTree(repo, "live", "wtgui/live", OLD),
  };
  // the dirty tree: one tracked edit and one untracked file, both of them the only copy
  writeFileSync(path.join(trees.oldDirty, "old-dirty.txt"), "edited while dirty\n");
  mkdirSync(path.join(trees.oldDirty, "notes"), { recursive: true });
  writeFileSync(path.join(trees.oldDirty, "notes", "untracked.txt"), "only copy\n");
  // the tips are read BEFORE the run: after a removal there is no tree to ask
  const heads = Object.fromEntries(Object.entries(trees).map(([name, tree]) => [name, headOf(tree)]));
  // a tree a merged PR proves, with an untracked file its PR never carried: it must still be exported
  mkdirSync(path.join(trees.provedDirty, "scratch"), { recursive: true });
  writeFileSync(path.join(trees.provedDirty, "scratch", "after-the-pr.txt"), "not in any commit\n");

  const dir = scratch("state");
  const exportRoot = path.join(dir, "exports-2026-12-18");
  const stateDir = path.join(dir, "state");
  mkdirSync(path.join(stateDir, "assistants", "assistant-9"), { recursive: true });
  const threadOld = "wtgui-old-clean-123abc";
  const threadYoung = "wtgui-young-456def";
  writeFileSync(
    path.join(stateDir, "jobs.json"),
    JSON.stringify(
      {
        version: 1,
        jobs: [
          { id: "job-live", status: "running", worktreePath: trees.live, cwd: trees.live },
          { id: "job-old", status: "done", worktreePath: trees.oldClean, cwd: trees.oldClean, thread: threadOld },
          { id: "job-young", status: "done", worktreePath: trees.young, cwd: trees.young, thread: threadYoung },
        ],
      },
      null,
      2,
    ),
  );
  writeFileSync(
    path.join(stateDir, "todos.json"),
    JSON.stringify({
      version: 1,
      lists: {
        [`agent-worktree-gui::${trees.oldClean}`]: { key: `agent-worktree-gui::${trees.oldClean}`, path: trees.oldClean, items: [] },
        [`agent-worktree-gui::${trees.young}`]: { key: `agent-worktree-gui::${trees.young}`, path: trees.young, items: [] },
      },
    }),
  );
  writeFileSync(
    path.join(stateDir, "tree-cache.json"),
    JSON.stringify({ version: 1, trees: [{ path: trees.oldClean, branch: "wtgui/old-clean" }, { path: trees.young, branch: "wtgui/young" }] }),
  );
  writeFileSync(
    path.join(stateDir, "branch-parents.json"),
    JSON.stringify({
      [`tree:${slash(trees.oldClean).toLowerCase()}`]: { parent: "main", branch: "wtgui/old-clean", tree: trees.oldClean },
      [`tree:${slash(trees.young).toLowerCase()}`]: { parent: "main", branch: "wtgui/young", tree: trees.young },
    }),
  );
  writeFileSync(path.join(stateDir, "thread-models.json"), JSON.stringify({ [threadOld]: "a-model", [threadYoung]: "a-model" }));
  writeFileSync(
    path.join(stateDir, "deliverables.json"),
    JSON.stringify({
      version: 1,
      entries: [
        { seq: 1, kind: "file", target: `${trees.oldClean}/docs/report.html`, treePath: trees.oldClean, branch: "wtgui/old-clean", thread: threadOld },
        { seq: 2, kind: "file", target: `${trees.young}/docs/report.html`, treePath: trees.young, branch: "wtgui/young", thread: threadYoung },
      ],
    }),
  );
  writeFileSync(
    path.join(stateDir, "assistants", "assistant-9", "queue.json"),
    JSON.stringify(
      {
        nextId: 3,
        tasks: [
          { id: 1, state: "done", title: "the old one", worktree: trees.oldClean, thread: threadOld },
          { id: 2, state: "running", title: "the live one", worktree: trees.live, thread: "wtgui-live-789ghi" },
        ],
      },
      null,
      2,
    ),
  );

  const merged = {
    ok: true,
    total: 2,
    byName: new Map([
      ["wtgui/proved", [{ number: 901, sha: headOf(trees.proved), branch: "wtgui/proved" }]],
      ["wtgui/proved-dirty", [{ number: 902, sha: headOf(trees.provedDirty), branch: "wtgui/proved-dirty" }]],
    ]),
    bySha: new Map(),
    error: null,
  };
  return { repo, trees, heads, dir, exportRoot, stateDir, merged, threadOld, threadYoung };
}

test("the dry run writes nothing, prints one anchored line per tree, and names the counts", () => {
  const fixture = buildFixture();
  // `--now` is not decoration: this is the only case that spawns the tool as the CLI, and the tool measures every age
  // from `now`. Without the flag the young row (YOUNG, two days before NOW) is aged against the wall clock, crosses
  // the 14-day cutoff as the calendar moves, and the counts below go red with nothing wrong in the code they guard -
  // it did exactly that on 2026-12-30. The seam was already here; this caller was the one that left it unset.
  const out = execFileSync(
    process.execPath,
    [
      path.join(ROOT, "tools", "worktree-reap.mjs"),
      "--repo",
      fixture.repo,
      "--state-dir",
      fixture.stateDir,
      "--export-root",
      fixture.exportRoot,
      "--no-prs",
      "--older-than-days",
      "14",
      "--now",
      NOW.toISOString(),
    ],
    { encoding: "utf8", env: { ...GIT_TEST_ENV } },
  );
  assert.match(out, /DRY RUN \(nothing written, nothing removed\)/);
  assert.match(out, /counts: seen 8, PROVABLE 0 \(0 with a dirty copy, exported first\), EXPORT_THEN_REMOVE 4, KEEP 4/);
  const line = out.split(/\r?\n/).find((l) => l.includes("wtgui/old-dirty"));
  assert.ok(line, "the dirty tree has a line");
  assert.match(line, new RegExp(`^EXPORT_THEN_REMOVE\\s+\\d+\\.\\dd ${headOf(fixture.trees.oldDirty).slice(0, 12)} `));
  assert.equal(existsSync(fixture.exportRoot), false, "the dry run created no export folder");
  for (const tree of Object.values(fixture.trees)) assert.equal(existsSync(tree), true, `${tree} still stands`);
  assert.equal(
    JSON.parse(readFileSync(path.join(fixture.stateDir, "jobs.json"), "utf8")).jobs.length,
    3,
    "the dry run scrubbed nothing",
  );
});

test("the apply run exports before it removes, deletes the branches, keeps the young and the guarded, scrubs the state", async () => {
  const fixture = buildFixture();
  const run = makeRunner();
  const result = await reap({
    repo: fixture.repo,
    stateDir: fixture.stateDir,
    exportRoot: fixture.exportRoot,
    olderThanDays: 14,
    now: NOW,
    apply: true,
    readPrs: false,
    mergedFixture: fixture.merged,
    cwd: fixture.dir,
    run,
  });
  assert.equal(result.ok, true, JSON.stringify(result.failures));
  const byBranch = Object.fromEntries(result.rows.map((row) => [row.branch, row]));
  assert.equal(byBranch["wtgui/old-clean"].verdict, VERDICT.EXPORT);
  assert.equal(byBranch["wtgui/old-dirty"].verdict, VERDICT.EXPORT);
  assert.equal(byBranch["wtgui/proved"].verdict, VERDICT.PROVABLE);
  assert.equal(byBranch["wtgui/proved-dirty"].verdict, VERDICT.PROVABLE);
  assert.equal(byBranch["wtgui/young"].verdict, VERDICT.KEEP);
  assert.equal(byBranch["20261120_0900_TASK-1_oldContainer"].verdict, VERDICT.KEEP);
  assert.equal(byBranch["wtgui/live"].verdict, VERDICT.KEEP);
  assert.equal(result.counts.seen, 8);
  assert.equal(result.counts.provable, 2);
  assert.equal(result.counts.provable_dirty, 1);
  assert.equal(result.counts.export_then_remove, 2);
  assert.equal(result.counts.keep, 4);

  // the young, the container and the live tree are still standing, branch and all
  for (const tree of [fixture.trees.young, fixture.trees.container, fixture.trees.live]) {
    assert.equal(existsSync(tree), true, `${tree} still stands`);
    assert.ok(git(tree, ["rev-parse", "--abbrev-ref", "HEAD"]));
  }
  // the three candidates are gone, tree and branch
  for (const tree of [fixture.trees.oldClean, fixture.trees.oldDirty, fixture.trees.proved, fixture.trees.provedDirty]) {
    assert.equal(existsSync(tree), false, `${tree} is gone`);
  }
  const branches = git(fixture.repo, ["branch", "--format=%(refname:short)"]).split(/\r?\n/).filter(Boolean);
  assert.deepEqual(branches.sort(), ["20261120_0900_TASK-1_oldContainer", "main", "wtgui/live", "wtgui/young"].sort());
  assert.equal(result.branchesBefore, 8);
  assert.equal(result.branchesAfter, 4);

  // the dirty tree has its three files, and the untracked one is in the tar
  const dirtyDir = exportDirFor(fixture.exportRoot, "wtgui/old-dirty");
  const patch = readFileSync(path.join(dirtyDir, "diff.patch"), "utf8");
  assert.match(patch, /old-dirty\.txt/);
  assert.match(patch, /edited while dirty/);
  const readme = readFileSync(path.join(dirtyDir, "README.md"), "utf8");
  assert.match(readme, /branch: `wtgui\/old-dirty`/);
  assert.match(readme, new RegExp(`tip sha: \`${fixture.heads.oldDirty}\``));
  assert.match(readme, /commit date: 2026-11-28T14:00:00/);
  assert.match(readme, /captured: 1 changed file\(s\) in diff\.patch/);
  const tarList = execFileSync("tar", ["-tf", "untracked.tar"], { encoding: "utf8", cwd: dirtyDir });
  assert.match(tarList, /notes\/untracked\.txt/);

  // the clean PROVABLE tree is removed with no export folder: the PR is its proof
  assert.equal(existsSync(exportDirFor(fixture.exportRoot, "wtgui/proved")), false);
  // the dirty PROVABLE tree was exported anyway: its untracked file is in no commit the PR landed
  const provedDirtyDir = exportDirFor(fixture.exportRoot, "wtgui/proved-dirty");
  assert.equal(existsSync(provedDirtyDir), true);
  const provedDirtyTar = execFileSync("tar", ["-tf", "untracked.tar"], { encoding: "utf8", cwd: provedDirtyDir });
  assert.match(provedDirtyTar, /scratch\/after-the-pr\.txt/);
  assert.equal(existsSync(exportDirFor(fixture.exportRoot, "wtgui/old-clean")), true);

  // the state records that named the removed trees are gone; the young tree's are not
  const todos = JSON.parse(readFileSync(path.join(fixture.stateDir, "todos.json"), "utf8"));
  assert.deepEqual(Object.keys(todos.lists), [`agent-worktree-gui::${fixture.trees.young}`]);
  const jobs = JSON.parse(readFileSync(path.join(fixture.stateDir, "jobs.json"), "utf8"));
  assert.deepEqual(jobs.jobs.map((job) => job.id).sort(), ["job-live", "job-young"]);
  const models = JSON.parse(readFileSync(path.join(fixture.stateDir, "thread-models.json"), "utf8"));
  assert.deepEqual(Object.keys(models), [fixture.threadYoung]);
  const parents = JSON.parse(readFileSync(path.join(fixture.stateDir, "branch-parents.json"), "utf8"));
  assert.deepEqual(Object.keys(parents), [`tree:${slash(fixture.trees.young).toLowerCase()}`]);
  const cache = JSON.parse(readFileSync(path.join(fixture.stateDir, "tree-cache.json"), "utf8"));
  assert.deepEqual(cache.trees.map((t) => t.path), [fixture.trees.young]);
  const deliverables = JSON.parse(readFileSync(path.join(fixture.stateDir, "deliverables.json"), "utf8"));
  assert.deepEqual(deliverables.entries.map((e) => e.treePath), [fixture.trees.young]);
  const queue = JSON.parse(readFileSync(path.join(fixture.stateDir, "assistants", "assistant-9", "queue.json"), "utf8"));
  assert.deepEqual(queue.tasks.map((t) => t.id), [2], "the finished row for the removed tree went, the live row stayed");
  assert.equal(result.scrub.records > 0, true);
  assert.deepEqual(result.scrub.leftover, [], "nothing in the state directory still names a removed tree");

  // and the tree list itself: seven seen, four standing
  const listed = parseWorktreeList(git(fixture.repo, ["worktree", "list", "--porcelain"]));
  assert.equal(listed.length, 4);
  assert.equal(result.prune.pruned, true);
});

test("an export that fails keeps its tree and is reported by name", async () => {
  const repo = initRepo("fail");
  const tree = addTree(repo, "old-one", "wtgui/old-one", OLD);
  const dir = scratch("fail-state");
  const stateDir = path.join(dir, "state");
  mkdirSync(stateDir, { recursive: true });
  // the export root is a FILE, so no folder can be created under it: this is the failure the run must survive
  const exportRoot = path.join(dir, "exports");
  writeFileSync(exportRoot, "not a directory\n");
  const result = await reap({
    repo,
    stateDir,
    exportRoot,
    olderThanDays: 14,
    now: NOW,
    apply: true,
    readPrs: false,
    cwd: dir,
    run: makeRunner(),
  });
  assert.equal(result.ok, false);
  assert.equal(result.removed.length, 0);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0].branch, "wtgui/old-one");
  assert.equal(result.failures[0].stage, "export");
  assert.match(result.failures[0].error, /could not create/);
  assert.equal(existsSync(tree), true, "a tree whose export failed is not removed");
  assert.ok(git(repo, ["rev-parse", "--verify", "--quiet", "refs/heads/wtgui/old-one"]));
});

// ---- a command that could not run is not a command that failed (queue row 1734) -------------------------------------
//
// The defect this section pins, in this tool: `makeRunner` resolved `code: 1` for any error that was not a number, so
// a spawn failure's STRING code (`ENOENT`, `EACCES`) - a git that never started - was recorded as a FAILED command
// with a fabricated exit status, and the export printed "git diff origin/main failed in the tree" for a repository
// that had not been asked anything. The reader could not tell a real git refusal (a locked worktree, a bad ref) from a
// broken tool, and the tree was kept for a reason nobody could act on. Three states now: RAN AND PASSED (exit 0),
// RAN AND FAILED (exit N), COULD NOT RUN (spawn <code>) with no code claimed. `RUN_STATE` and `runLine` are
// lib/worktree-prune.js's (row 1706), imported here rather than restated.

/** A runner whose git answers everything except one subcommand, which either never starts (a missing binary) or runs
 *  and exits `code` in a real process. Everything else is the real git, so the fixture reaches the leg under test. */
function plantedRunner({ subcommand, code = null }) {
  const planted = (command, args, options, cb) => {
    if (args.includes(subcommand)) {
      if (code === null) {
        // execFile's own shape for a binary that is not on PATH: a STRING code and no exit code at all.
        cb(Object.assign(new Error(`spawn ${command} ENOENT`), { code: "ENOENT", errno: -4058 }), "", "");
        return;
      }
      execFile(process.execPath, ["-e", `process.exit(${code})`], options, cb);
      return;
    }
    execFile(command, args, options, cb);
  };
  return makeRunner({ spawn: planted });
}

/** Every file under a directory, by relative name and sha256: the "byte-identical before and after" reading. */
function treeHashes(dir) {
  const lines = [];
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else lines.push(`${slash(path.relative(dir, full))}:${createHash("sha256").update(readFileSync(full)).digest("hex")}`);
    }
  };
  walk(dir);
  return lines.sort().join("\n");
}

function exportFixture(prefix) {
  const repo = initRepo(prefix);
  const tree = addTree(repo, "old-one", "wtgui/old-one", OLD);
  const record = { path: tree, branch: "wtgui/old-one", sha: headOf(tree), date: "2026-11-28T14:00:00.000Z" };
  return { repo, tree, record, exportRoot: path.join(scratch(`${prefix}-x`), "exports") };
}

test("a git that never started is COULD NOT RUN with no exit code claimed, and a git that exits 3 is RAN AND FAILED", async () => {
  const f = exportFixture("spawn-code-ends");
  const never = await exportTree({ tree: f.record, exportRoot: f.exportRoot, mainRef: "main", run: plantedRunner({ subcommand: "diff" }) });
  assert.equal(never.ok, false);
  assert.match(never.error, /COULD NOT RUN/, never.error);
  assert.match(never.error, /spawn ENOENT/);
  assert.doesNotMatch(never.error, /exit \d/, "a command that never started may not claim an exit code");
  assert.doesNotMatch(never.error, /failed in the tree/, "the old sentence called a command that never started a failed one");

  const three = await exportTree({ tree: f.record, exportRoot: f.exportRoot, mainRef: "main", run: plantedRunner({ subcommand: "diff", code: 3 }) });
  assert.equal(three.ok, false);
  assert.match(three.error, /RAN AND FAILED \(exit 3\)/, three.error);

  // The record itself, at the runner: the same three ends row 1706 gave the prune runner.
  const cwd = scratch("spawn-code-cwd");
  const pass = await makeRunner()(cwd, ["--version"]);
  assert.equal(pass.state, RUN_STATE.PASSED);
  assert.equal(pass.code, 0);
  assert.match(runLine(pass), /RAN AND PASSED \(exit 0\)/);
});

test("one runner: makeRunner takes maxBuffer (64MB by default), and the reaper's boundary is that runner at 256MB", async () => {
  const seen = [];
  const record = (command, args, options, cb) => {
    seen.push(options.maxBuffer);
    cb(null, "", "");
  };
  const cwd = scratch("one-runner-buffers");
  await pruneMakeRunner({ spawn: record })(cwd, ["--version"]);
  await pruneMakeRunner({ spawn: record, maxBuffer: 1024 })(cwd, ["--version"]);
  await makeRunner({ spawn: record })(cwd, ["--version"]);
  assert.deepEqual(
    seen,
    [64 * 1024 * 1024, 1024, REAP_MAX_BUFFER],
    "the shared default, an explicit cap, then the reaper's own boundary - one body, three buffers",
  );
  assert.equal(REAP_MAX_BUFFER, 256 * 1024 * 1024, "the reaper's buffer did not change when its private copy went");

  // The reaper's runner is the shared one: the same call answers the same three-state record.
  const passed = await makeRunner({ spawn: record })(cwd, ["--version"]);
  assert.equal(passed.state, RUN_STATE.PASSED);
  assert.equal(passed.code, 0);
  assert.equal(passed.spawnError, null);
});

test("a real tool error keeps its real code, and the tree it could not remove is still standing", async () => {
  const f = exportFixture("spawn-code-remove");
  const removal = await removeTree({ repo: f.repo, tree: { path: f.tree, branch: "wtgui/old-one" }, run: plantedRunner({ subcommand: "remove", code: 128 }), delays: [0] });
  assert.equal(removal.ok, false);
  assert.equal(removal.stage, "worktree");
  assert.match(removal.error, /RAN AND FAILED \(exit 128\)/, removal.error);
  assert.equal(existsSync(f.tree), true, "a removal that failed leaves the tree standing");

  // And a spawn failure on that same leg claims no code at all: it used to read as exit 1 and print "failed".
  const gone = await removeTree({ repo: f.repo, tree: { path: f.tree, branch: "wtgui/old-one" }, run: plantedRunner({ subcommand: "remove" }), delays: [0] });
  assert.equal(gone.ok, false);
  assert.match(gone.error, /COULD NOT RUN/, gone.error);
  assert.doesNotMatch(gone.error, /exit \d/);
  assert.equal(existsSync(f.tree), true);
});

test("a passing fixture is byte-identical before and after: the export is the only thing a green run writes", async () => {
  const f = exportFixture("spawn-code-pass");
  const before = treeHashes(f.tree);
  const exported = await exportTree({ tree: f.record, exportRoot: f.exportRoot, mainRef: "main", run: makeRunner() });
  assert.equal(exported.ok, true, exported.error);
  assert.deepEqual(exported.files.sort(), ["README.md", "diff.patch", "untracked.tar"]);
  assert.equal(treeHashes(f.tree), before, "the tree is byte-identical: a passing export writes nothing into it");
  assert.match(readFileSync(path.join(exported.dir, "diff.patch"), "utf8"), /old-one\.txt/, "the patch carries the tree's own work");
});

// ---- the husk class: an EMPTY directory under .worktrees that git does not know -----------------------------------
//
// Four proofs, one rule. The pure selection proves the rule tells a husk from somebody's work; the fixture proves it on
// a real repository with a real `git worktree add`, a real file, and a real live holder; the collection test proves the
// refusal is never silent; the guard test proves a sweep that cannot read git collects nothing at all.

const HUSK_NOW = Date.parse("2026-12-28T15:00:00.000Z");
// One made-up root, so the fixtures read as paths without the file carrying a path concrete enough to open.
const HUSK_ROOT = "C:/repo/.worktrees";
const HUSK_LEAF = "20261228_0903_ASSISTANT-3_plantedHusk";

function huskRow(extra = {}) {
  const dir = extra.dir || `${HUSK_ROOT}/${HUSK_LEAF}`;
  return {
    dir,
    name: path.basename(slash(dir)),
    entries: 0,
    mtimeMs: HUSK_NOW - 3 * 60 * 60_000,
    link: false,
    notDirectory: false,
    registered: false,
    readError: null,
    ...extra,
  };
}

test("selectHusks: only an unregistered, EMPTY, quiet directory is due; every other shape is left with its reason", () => {
  const picked = selectHusks([huskRow()], { now: HUSK_NOW });
  assert.equal(picked.due.length, 1);
  assert.equal(picked.left.length, 0);
  assert.equal(picked.due[0].quietMin, 180);
  const reason = (extra) => selectHusks([huskRow(extra)], { now: HUSK_NOW }).left[0].reason;
  // a registered tree wins over emptiness and age alike: this is the line the rule must not cross
  assert.equal(reason({ registered: true }), "registered with git");
  // one file in it is somebody's work
  assert.equal(reason({ entries: 1 }), "holds 1 entry");
  assert.equal(reason({ entries: 7 }), "holds 7 entries");
  // younger than the bound
  assert.equal(reason({ mtimeMs: HUSK_NOW - 5 * 60_000 }), "younger than 60 min (quiet for 5 min)");
  // a link or a junction is never followed
  assert.match(reason({ link: true }), /link or junction/);
  // a dot name is a person's folder, not a run's tree
  assert.match(reason({ dir: `${HUSK_ROOT}/.board-header-shots` }), /dot name/);
  // a file is not a directory
  assert.equal(reason({ notDirectory: true }), "not a directory");
  // an unreadable entry is never assumed to be empty
  assert.match(reason({ readError: "EPERM: operation not permitted" }), /^unreadable/);
  // the tree this run is standing in
  assert.match(
    selectHusks([huskRow()], { now: HUSK_NOW, ownPaths: [`${HUSK_ROOT}/${HUSK_LEAF}`] }).left[0].reason,
    /standing in/,
  );
  // an unreadable entry count is refused, not read as zero
  assert.equal(reason({ entries: null }), "entries unreadable");
});

test("holdersOf: a holder is named by its command line or its working directory, never by a longer name", () => {
  const dir = `${HUSK_ROOT}/${HUSK_LEAF}`;
  const rows = [
    { pid: 11, name: "node.exe", commandLine: `node -e "process.chdir('${dir}')"` },
    { pid: 12, name: "bash.exe", commandLine: `bash -lc cd ${HUSK_ROOT}/someOtherTree && npm test` },
    { pid: 13, name: "node.exe", commandLine: "node server.js", cwd: `${dir}/logs` },
    { pid: 14, name: "cmd.exe", commandLine: `cmd /c cd ${dir}2` },
    { pid: 15, name: "powershell.exe", commandLine: `powershell -Command Get-ChildItem '${dir.toUpperCase()}'` },
  ];
  const found = holdersOf(dir, rows);
  assert.deepEqual(found.map((h) => h.pid), [11, 13, 15]);
  assert.match(found[0].why, /command line names it/);
  assert.match(found[1].why, /working directory is the tree/);
  assert.equal(found[0].name, "node.exe");
  assert.equal(namesPathIn(`"${dir}"`, dir), true);
  assert.equal(namesPathIn(`${dir}2`, dir), false, "a longer name that starts with the directory is not the directory");
});

test("huskSummary counts the left rows by reason, and a registered tree is only ever a number", () => {
  const line = huskSummary({
    dryRun: true,
    husks: {
      ok: true,
      dir: HUSK_ROOT,
      seen: 4,
      due: [{}],
      left: [
        { row: { name: "a-registered-tree", dir: `${HUSK_ROOT}/a-registered-tree` }, reason: "registered with git" },
        { row: { name: "b", dir: `${HUSK_ROOT}/b` }, reason: "holds 1 entry" },
      ],
      removed: [],
      held: [],
      refused: [],
    },
  });
  assert.match(line, /seen 4 director\(ies\) under/);
  assert.match(line, /1 would be removed/);
  assert.match(line, /left 2 \(1 registered with git, 1 holds 1 entry\)/);
  assert.equal(line.includes("a-registered-tree"), false);
});

test("collectHusks: a refusal carries the OS error and the holder, and emptiness is re-read at remove time", async () => {
  const dir = scratch("husk-collect");
  const empty = path.join(dir, "held");
  mkdirSync(empty);
  const row = { dir: slash(empty), name: "held", entries: 0, mtimeMs: 0, quietMin: 100 };
  const busy = Object.assign(new Error("EBUSY: resource busy or locked, rmdir"), { code: "EBUSY" });
  const held = await collectHusks([{ ...row }], {
    remove: () => {
      throw busy;
    },
    holders: () => [{ pid: 4242, name: "node.exe", why: "its command line names it" }],
    sleep: async () => {},
  });
  assert.deepEqual(held.removed, []);
  assert.deepEqual(held.refused, []);
  assert.equal(held.held.length, 1);
  assert.equal(held.held[0].why.startsWith("EBUSY: "), true);
  assert.equal(held.held[0].holders[0].pid, 4242);
  assert.equal(existsSync(empty), true, "a refused directory is still standing");

  // a file that appeared after the scan makes the directory somebody's work: refused by name, and never rmdir'd
  const occupied = path.join(dir, "occupied");
  mkdirSync(occupied);
  writeFileSync(path.join(occupied, "late.txt"), "late\n");
  let asked = false;
  const refused = await collectHusks([{ ...row, dir: slash(occupied), name: "occupied" }], {
    remove: () => {
      asked = true;
    },
    sleep: async () => {},
  });
  assert.equal(asked, false, "no removal was attempted on a directory that stopped being empty");
  assert.equal(refused.refused.length, 1);
  assert.match(refused.refused[0].why, /not empty at remove time \(1 entry appeared since the scan\)/);
  assert.equal(existsSync(path.join(occupied, "late.txt")), true);

  // and a real empty directory is really removed, with no injected remover at all
  const real = path.join(dir, "real");
  mkdirSync(real);
  const done = await collectHusks([{ ...row, dir: slash(real), name: "real" }], { sleep: async () => {} });
  assert.equal(done.removed.length, 1);
  assert.equal(existsSync(real), false);
});

test("the husk sweep refuses everything it cannot prove: no registered list, and a directory that is not this repo's own", async () => {
  const repo = initRepo("husk-guard");
  const worktrees = path.join(repo, ".worktrees");
  mkdirSync(worktrees, { recursive: true });
  const planted = path.join(worktrees, "20261228_0903_ASSISTANT-3_plantedHusk");
  mkdirSync(planted);
  const old = new Date("2026-12-20T10:00:00.000Z");
  utimesSync(planted, old, old);
  // A read that RAN and exited 128: the refusal quotes that real code. A read that never started is the separate
  // case below (queue row 1734), where no code may be claimed at all.
  const blind = await sweepHusks({
    repo,
    worktreesDir: worktrees,
    apply: true,
    run: async () => ({ ok: false, code: 128, state: "failed", err: "boom", out: "", raw: "" }),
  });
  assert.equal(blind.ok, false);
  assert.match(blind.error, /RAN AND FAILED \(exit 128\)/);
  assert.match(blind.error, /boom/);
  assert.equal(existsSync(planted), true, "nothing is removed without the registered list");
  const outside = await sweepHusks({ repo, worktreesDir: path.dirname(repo), apply: true, run: makeRunner() });
  assert.equal(outside.ok, false);
  assert.match(outside.error, /not a directory inside/);
});

test("parseArgs carries the husk options, and refuses a minute count that is not a number", () => {
  const opts = parseArgs(["--husks-only", "--husk-older-than-min", "15", "--worktrees-dir", HUSK_ROOT]);
  assert.equal(opts.husksOnly, true);
  assert.equal(opts.huskOlderThanMin, 15);
  assert.equal(opts.worktreesDir, HUSK_ROOT);
  assert.equal(parseArgs([]).huskOlderThanMin, HUSK_MAX_AGE_MS / 60000);
  assert.equal(parseArgs([]).husksOnly, false);
  assert.throws(() => parseArgs(["--husk-older-than-min", "soon"]), /needs a number of minutes/);
});

function buildHuskFixture() {
  const repo = initRepo("husk");
  const worktrees = path.join(repo, ".worktrees");
  mkdirSync(worktrees, { recursive: true });
  const planted = path.join(worktrees, "20261228_0903_ASSISTANT-3_plantedHusk");
  mkdirSync(planted);
  const registered = addTree(repo, "20261228_0903_ASSISTANT-3_registered", "wtgui/registered", OLDER);
  const oneFile = path.join(worktrees, "20261228_0903_ASSISTANT-3_oneFile");
  mkdirSync(oneFile);
  writeFileSync(path.join(oneFile, "keep.txt"), "somebody's work\n");
  const held = path.join(worktrees, "20261228_0903_ASSISTANT-3_heldHusk");
  mkdirSync(held);
  const old = new Date("2026-12-20T10:00:00.000Z");
  for (const dir of [planted, oneFile, held]) utimesSync(dir, old, old);
  return { repo, worktrees, planted, registered, oneFile, held };
}

test("the husk sweep on a real repository: the planted husk is named and removed, the registered tree and the one-file directory are not", async () => {
  const fixture = buildHuskFixture();
  // The holder is real: its working directory is the husk (which is what makes Windows refuse the rmdir), and its argv
  // names the same directory (which is what a live run's argv looks like, and what the probe can read back).
  const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)", fixture.held], {
    cwd: fixture.held,
    stdio: "ignore",
    windowsHide: true,
  });
  try {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const tool = path.join(ROOT, "tools", "worktree-reap.mjs");
    const args = ["--repo", fixture.repo, "--worktrees-dir", fixture.worktrees, "--husks-only", "--husk-older-than-min", "60"];

    const dry = execFileSync(process.execPath, [tool, ...args], { encoding: "utf8", env: { ...GIT_TEST_ENV } });
    // (1) the planted husk is in the collection, named by its full path
    assert.match(dry, /would remove husk .*20261228_0903_ASSISTANT-3_plantedHusk \(quiet for \d+ min\)/);
    // (2) a registered worktree is never named at all, not even as a survivor
    assert.equal(dry.includes("20261228_0903_ASSISTANT-3_registered"), false, "a registered worktree is never named");
    // (3) a directory holding one file is never in the collection
    assert.equal(/would remove husk .*20261228_0903_ASSISTANT-3_oneFile/.test(dry), false, "a one-file directory is not a husk");
    // the survivor is named with the reason it was left
    assert.match(dry, /left husk 20261228_0903_ASSISTANT-3_oneFile: holds 1 entry/);
    // the held husk IS due: nothing short of the rmdir tells Windows a handle is on it, and a dry run does not try
    assert.match(dry, /would remove husk .*20261228_0903_ASSISTANT-3_heldHusk/);
    // nothing was written or removed by the dry run
    assert.equal(existsSync(fixture.planted), true);
    assert.equal(readFileSync(path.join(fixture.oneFile, "keep.txt"), "utf8"), "somebody's work\n");
    assert.equal(git(fixture.repo, ["rev-parse", "--abbrev-ref", "HEAD"]), "main");

    const apply = execFileSync(process.execPath, [tool, ...args, "--apply"], { encoding: "utf8", env: { ...GIT_TEST_ENV } });
    // (1) the planted husk is gone
    assert.equal(existsSync(fixture.planted), false, "the planted husk was removed");
    assert.match(apply, /removed husk .*20261228_0903_ASSISTANT-3_plantedHusk/);
    // (4) the held husk is still there, and the line says what holds it
    assert.equal(existsSync(fixture.held), true, "a held husk is never forced");
    assert.match(apply, /held husk .*20261228_0903_ASSISTANT-3_heldHusk: (EBUSY|EPERM|EACCES): /);
    assert.match(apply, new RegExp(`pid ${holder.pid} `), "the holder is named by pid");
    assert.match(apply, /its command line names it/);
    // (2) and (3) stand, with their contents, and the branch behind the registered tree is untouched
    assert.equal(readFileSync(path.join(fixture.oneFile, "keep.txt"), "utf8"), "somebody's work\n");
    assert.equal(existsSync(path.join(fixture.registered, "20261228_0903_ASSISTANT-3_registered.txt")), true);
    assert.match(git(fixture.repo, ["worktree", "list", "--porcelain"]), /20261228_0903_ASSISTANT-3_registered/);
    assert.ok(git(fixture.repo, ["rev-parse", "--verify", "--quiet", "refs/heads/wtgui/registered"]));
    assert.equal(git(fixture.repo, ["branch", "--format=%(refname:short)"]).split(/\r?\n/).filter(Boolean).length, 2, "no branch was deleted");
  } finally {
    holder.kill();
  }
});
