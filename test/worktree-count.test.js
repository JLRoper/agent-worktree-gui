// The worktree number on a project row, counted against real git.
//
// THE DEFECT (queue row 1457). The header's tree capsule drew `rows.length`: every row the chart holds for the project.
// Three kinds of row in that set are not worktrees - a turnover CONTAINER row (a branch the project names that no
// worktree stands on), the ORPHAN group row, and a STALE row kept for an agent after git stopped listing its tree -
// and the capsule counted all three as trees. Measured on ruleset-multi by the sweep in queue row 1456: the capsule
// read 24 while `git worktree list` named 14, and the ten rows in between were containers and the group. Nothing on the
// row said which of its fields the number came from, so the sweep could not even tell what had been counted.
//
// THE RULE IS ONE PREDICATE, public/core/worktree-count.js, and lib/worktree-count.js imports that same file so the
// board record's `worktreeCount` and the capsule a reader presses cannot spell the number two ways. The cases here:
//
//   1. THE NUMBER IS WHAT git COUNTS. A real repository with real trees: the record's count equals git's own listing,
//      and a container row, the orphan group and a stale row are each left out while their own names still say them.
//   2. A REMOVAL TAKES ONE OFF, with no rescan: one tree is removed through lib/worktree-remove.js (the panel's one
//      remover), its row is dropped the way POST /api/worktree/delete drops it, and the number - read from the rows -
//      falls by exactly one while the project's `lastScanAt` stays hours old.
//   3. A PRUNE THAT REMOVES NOTHING MOVES NOTHING: `git worktree prune` with no missing tree, and the panel's own
//      listing reconcile run over a listing that is already on the board, both leave the rows and the number alone.
//   4. A STALE SCAN STAMP CANNOT MAKE THE NUMBER DISAGREE WITH THE DISK: with `lastScanAt` six hours old, a tree removed
//      behind the panel's back is taken off the number by the next listing read, and no number here is ever derived
//      from the stamp.
//
// Throwaway repos under the OS temp dir; nothing here touches this checkout or the panel's own state.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { configureRepo, git, slash } from "../tools/panel-testkit.mjs";
import { worktreeList } from "../lib/project.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";
import { deleteWorktreeRow } from "../lib/worktree-remove.js";
import { countWorktrees, isWorktree, readWorktreeRows } from "../lib/worktree-count.js";

const quiet = { list: () => [], check: () => ({ locked: false }) };
const SIX_HOURS = 6 * 60 * 60 * 1000;

const roots = [];
test.after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

/** A real repository on main with `count` real worktrees under .worktrees, each on its own branch. */
async function fixture(count = 3) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wtgui-count-"));
  roots.push(root);
  const repo = slash(path.join(root, "proj"));
  await mkdir(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  await writeFile(path.join(repo, "README.md"), "# fixture\n", "utf8");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);
  const trees = [];
  for (let i = 1; i <= count; i += 1) {
    const tree = slash(path.join(repo, ".worktrees", `tree-${i}`));
    git(repo, ["worktree", "add", "-q", "-b", `wtgui/tree-${i}`, tree]);
    trees.push(tree);
  }
  const project = { name: "fixture", path: repo, mainBranch: "main" };
  return { root, repo, trees, project };
}

/** The board rows a discovery pass puts on the store for a project: one per tree git lists, the checkout included. */
async function board(project, { stamp = null } = {}) {
  const store = new Store();
  store.ensureProject(project);
  const listing = await worktreeList(project.path);
  for (const w of listing) {
    store.putRow(
      project.name,
      { path: slash(w.path), name: String(w.path).split(/[\\/]/).filter(Boolean).pop(), branch: w.branch || null, verdict: "…" },
      "fast",
      { force: true },
    );
  }
  if (stamp) store.patchProject(project.name, { lastScanAt: stamp });
  return { store, listing };
}

const rowsOf = (store, project) => store.rowsFor(project.name);
const countOf = (store, project) => store.publicProject(project.name).worktreeCount;

test("the rule leaves out every row that is not a worktree, and names what it left out", () => {
  const rows = [
    { path: "p/main", verdict: "ON MAIN" },
    { path: "p/a", verdict: "MERGED (1 commit)" },
    { path: "turnover:feat", branch: "feat", placeholder: true },
    { path: "orphans:p", orphanGroup: true, orphanCount: 5 },
    { path: "p/gone", verdict: "STALE", stale: { reason: "the folder is gone from disk" } },
    { verdict: "…" },
  ];
  assert.equal(isWorktree(rows[0]), true, "the project's own checkout is a worktree and is counted");
  assert.equal(isWorktree(rows[1]), true);
  assert.equal(isWorktree(rows[2]), false, "a turnover container row is a branch, not a tree");
  assert.equal(isWorktree(rows[3]), false, "the orphan group is a fold, not a tree");
  assert.equal(isWorktree(rows[4]), false, "a row kept for an agent after git stopped listing it is not a tree");
  assert.equal(isWorktree(rows[5]), false, "a row with no path is not a tree");
  assert.equal(countWorktrees(rows), 2);
  const read = readWorktreeRows(rows);
  assert.deepEqual([read.worktrees, read.containers, read.stale], [2, 1, 1]);
  assert.equal(read.label, "2 worktrees");
  // THE NARROW CHIP'S WORDS LIVE IN THE ONE FUNCTION THAT COUNTS BRANCHES (queue row 1783): this file answers the
  // `containers` NUMBER (the turnover names drawn as container rows) and never spells its label a second time.
  assert.equal(read.containerLabel, undefined);
  assert.match(read.say, /^2 worktrees git worktree list reports for this project, its own checkout included/);
  assert.match(read.say, /1 turnover branch with no worktree is drawn as a container row and is not counted here/);
  assert.match(read.say, /the number is the rows themselves/);
});

test("the count that read 24 where the disk held 14 now reads 14", () => {
  // The shape measured on ruleset-multi: the checkout, 13 trees under .worktrees, 9 container rows for turnover
  // branches with no worktree, and the orphan group. `rows.length` said 24; the disk said 14.
  const rows = [{ path: "ruleset-multi", verdict: "ON MAIN" }];
  for (let i = 1; i <= 13; i += 1) rows.push({ path: `ruleset-multi/.worktrees/tree-${i}`, verdict: "MERGED (1 commit)" });
  for (let i = 1; i <= 9; i += 1) rows.push({ path: `turnover:branch-${i}`, branch: `branch-${i}`, placeholder: true });
  rows.push({ path: "orphans:ruleset-multi", orphanGroup: true, orphanCount: 9 });
  assert.equal(rows.length, 24, "the row set the old capsule counted");
  assert.equal(countWorktrees(rows), 14, "the number a reader compares with `git worktree list`");
  assert.equal(readWorktreeRows(rows).containers, 9, "and the nine container rows are said, not counted");
});

test("the tree capsule's sentence carries the rows a chart is holding back, and nothing else does", () => {
  // QUEUE ROW 1388. A project whose chart draws the top N grew a second capsule reading "N more hidden" beside its
  // tree count, and the reader asked for that capsule to go. The fact could not go with it, so it is the LAST clause
  // of the capsule's own sentence - the same sentence its tooltip and its accessible name carry - in the words the
  // capsule used.
  const rows = [{ path: "p/main", verdict: "ON MAIN" }, { path: "p/a", verdict: "MERGED (1 commit)" }];
  const plain = readWorktreeRows(rows);
  assert.equal(plain.held, 0);
  assert.equal(plain.heldSay, "", "a chart holding nothing back has no clause to state");
  assert.equal(/below the top/.test(plain.say), false);
  const folded = readWorktreeRows(rows, { held: 35, topCount: 10 });
  assert.equal(folded.held, 35);
  assert.match(
    folded.say,
    /; 35 worktrees below the top 10 - newest activity first, then by name; the arrow at the bottom of the chart shows them in that same order$/,
    folded.say,
  );
  assert.equal(folded.say.endsWith(folded.heldSay), true, "the fold is the sentence's last clause, after the rows-it-counts sentence");
  assert.equal(folded.label, plain.label, "the capsule's own label is untouched: the fact rides the sentence, not the number");
  // One row held back reads as one.
  const one = readWorktreeRows(rows, { held: 1, topCount: 3 });
  assert.match(one.say, /; 1 worktree below the top 3 - newest activity first, then by name; the arrow at the bottom of the chart shows it in that same order$/);
  // No fold in front of it, no statement: "below the top 0" is not a chart any project has.
  assert.equal(readWorktreeRows(rows, { held: 4, topCount: 0 }).heldSay, "");
  // And the page's reading and the server's are this one function, so the two cannot spell the fold two ways.
  assert.equal(globalThis.wtWorktreeCount.read(rows, { held: 2, topCount: 5 }).say, readWorktreeRows(rows, { held: 2, topCount: 5 }).say);
});

test("a project record's worktreeCount is git's own listing of a real repository", async () => {
  const f = await fixture(3);
  const { store, listing } = await board(f.project);
  // git lists the checkout and the three trees; so does the board, and so does the number.
  assert.equal(listing.length, 4, `git worktree list named ${listing.length} entries`);
  assert.equal(rowsOf(store, f.project).length, 4);
  assert.equal(countOf(store, f.project), 4);
  assert.equal(countOf(store, f.project), listing.length, "the record's number and git's list are the same number");
});

test("removing one tree takes exactly one off the number, with no rescan and an hours-old scan stamp", async () => {
  const f = await fixture(3);
  const stamp = new Date(Date.now() - SIX_HOURS).toISOString();
  const { store, listing } = await board(f.project, { stamp });
  assert.equal(countOf(store, f.project), 4);
  const row = rowsOf(store, f.project).find((r) => r.path === f.trees[1]);
  assert.ok(row, "the tree to remove is a board row");

  // The panel's one remover, driven against real git (platform linux keeps the folder out of a recycle bin).
  const out = await deleteWorktreeRow({
    project: f.project,
    row,
    target: row.path,
    jobs: quiet,
    locks: quiet,
    platform: "linux",
  });
  assert.equal(out.ok, true, `the removal must succeed: ${out.error || ""}`);
  // Exactly what POST /api/worktree/delete does after it: the row goes, by the path the STORE knows.
  store.dropRow(f.project.name, row.path);

  assert.equal(countOf(store, f.project), 3, "one tree off the disk is one off the number");
  const after = await worktreeList(f.project.path);
  assert.equal(after.length, 3, `git now lists ${after.length}`);
  assert.equal(countOf(store, f.project), after.length, "and the number is still git's own count");
  assert.equal(
    store.projects.get(f.project.name).lastScanAt,
    stamp,
    "no rescan ran: the stamp is the one set hours ago, and the number moved anyway",
  );
  assert.deepEqual(
    rowsOf(store, f.project).map((r) => r.path).sort(),
    after.map((w) => slash(w.path)).sort(),
    "the rows and git's list are the same set",
  );
  assert.match(readWorktreeRows(rowsOf(store, f.project)).say, /^3 worktrees/, "and the capsule says three");
});

test("a prune that removes nothing leaves the rows and the number alone", async () => {
  const f = await fixture(2);
  const stamp = new Date(Date.now() - SIX_HOURS).toISOString();
  const { store, listing } = await board(f.project, { stamp });
  assert.equal(countOf(store, f.project), 3);

  // git's own prune with nothing missing: no tree is unregistered, so nothing changes on disk.
  git(f.repo, ["worktree", "prune", "-v"]);
  const afterPrune = await worktreeList(f.project.path);
  assert.equal(afterPrune.length, listing.length, "prune with nothing to prune is not a removal");
  assert.equal(countOf(store, f.project), 3, "and it is not a change to the number either");

  // The panel's own prune is the listing reconcile: rows add and drop to match git, and a listing already on the
  // board is a pass that changes nothing at all.
  const scheduler = new Scheduler({
    config: { projects: [f.project] },
    store,
    pool: { inFlight: 0, isBusy: () => false },
    getProjects: () => [f.project],
    listWorktrees: () => worktreeList(f.project.path),
  });
  const out = await scheduler.reconcile(f.project);
  assert.equal(out.dropped, 0, "nothing was dropped: every row git lists was already a row");
  assert.equal(countOf(store, f.project), 3, "the number is unchanged by a prune that removed nothing");
  assert.equal(store.projects.get(f.project.name).lastScanAt, stamp, "and no scan was needed to say so");
});

test("a tree removed behind the panel's back moves the number on the next listing, whatever the stamp says", async () => {
  const f = await fixture(3);
  const stamp = new Date(Date.now() - SIX_HOURS).toISOString();
  const { store } = await board(f.project, { stamp });
  assert.equal(countOf(store, f.project), 4);

  // No panel route, no row: the tree goes with git alone, which is how a sweep removes forty trees at once.
  git(f.repo, ["worktree", "remove", "--force", f.trees[0]]);
  assert.equal(countOf(store, f.project), 4, "the board is still holding the row: the number is the rows, not the disk");

  // The panel's listing reconcile is what re-reads it, and the number is derived from the rows on every read - never
  // from `lastScanAt`, which is still six hours old on both sides of this.
  const scheduler = new Scheduler({
    config: { projects: [f.project] },
    store,
    pool: { inFlight: 0, isBusy: () => false },
    getProjects: () => [f.project],
    listWorktrees: () => worktreeList(f.project.path),
  });
  await scheduler.reconcile(f.project);
  const after = await worktreeList(f.project.path);
  assert.equal(countOf(store, f.project), after.length, "the number is git's count again");
  assert.equal(countOf(store, f.project), 3);
  assert.equal(store.projects.get(f.project.name).lastScanAt, stamp, "and the stamp had nothing to do with it");
});

test("a row kept for an agent after git stopped listing its tree is a row, never a worktree", async () => {
  const f = await fixture(2);
  const { store } = await board(f.project);
  assert.equal(countOf(store, f.project), 3);
  const row = rowsOf(store, f.project).find((r) => r.path === f.trees[0]);
  git(f.repo, ["worktree", "remove", "--force", f.trees[0]]);
  store.markStale(f.project.name, row.path, { reason: "the folder is gone from disk", lastSeenAt: row.scannedAt });

  assert.equal(rowsOf(store, f.project).length, 3, "the row is kept, so the agent's card stays under it");
  assert.equal(countOf(store, f.project), 2, "and it is not one of the two worktrees git still lists");
  assert.equal(store.publicProject(f.project.name).summary.total, 3, "summary.total still counts every row");
});

test("the page and the server read one rule, not two", () => {
  const page = globalThis.wtWorktreeCount;
  assert.ok(page, "public/core/worktree-count.js publishes wtWorktreeCount");
  assert.equal(page.isWorktree, isWorktree, "the server's predicate IS the page's");
  assert.equal(page.countWorktrees, countWorktrees);
  assert.equal(page.read, readWorktreeRows);
});
