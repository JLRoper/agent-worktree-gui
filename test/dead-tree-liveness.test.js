// LIVENESS IS A RUN FACT, AND NOTHING THERE IS NOT FINISHED (queue row 899).
//
// Measured 2026-12-03 across three refused cuts: a worker run was killed mid-edit, and its board row still read
// `live: true` from the panel's agent registry minutes later. The lane at the cut then refused every new tree on
// files the DEAD tree held - nobody was in the files. The same tree was refused in the other direction by the reuse
// rules: a branch with NO COMMITS read as "already finished", so the work could be neither continued nor replaced.
//
// What this file pins:
//
//   1. `liveTreeHolders` counts a tree only while a RUN in it is live: a live card with no live job holds nothing, a
//      live job holds its files, and a run the gateway calls DEAD holds nothing;
//   2. the cut reads the same facts (`cutLaneCheck`), so a dead holder does not refuse a fresh cut and a live one
//      still does;
//   3. NO COMMITS splits in two: clean (or held by a live run) is finished, dirty with no live run is a RECOVERY;
//   4. a recovery tree is not unfit, and a landed or genuinely finished tree still refuses;
//   5. `recoveryTreeOf` reads the same shape from the cut's own fitness measurement.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { landedTreeCut, landedTreeOf, recoveryTreeOf, recoveryBrief, runVerdict } from "../lib/reuse-policy.js";
import { dirtyTreeWarning, liveRunInTree, liveTreeHolders, treeFitnessRefusal } from "../lib/spawn-check.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const ROOT = "/repos/demo";
const TREE = `${ROOT}/.worktrees/killed-tree`;
const project = { name: "demo", path: ROOT, mainBranch: "main" };

const liveRow = (extra = {}) => ({
  id: 80,
  path: TREE,
  branch: "wtgui/killed-tree",
  live: true,
  dirty: 1,
  dirtyFiles: ["lib/threaded.js"],
  untrackedFiles: [],
  commitFiles: [],
  ...extra,
});

const jobAt = (extra = {}) => ({
  id: "job-killed",
  thread: "t-was-killed",
  runId: "run_killed_1",
  status: "running",
  cwd: TREE,
  worktreePath: TREE,
  ...extra,
});

// ---- 1. the pure lookup ----------------------------------------------------------------------

test("a live card with no live RUN in its tree holds nothing", () => {
  assert.deepEqual(liveTreeHolders({ files: ["lib/threaded.js"], rows: [liveRow()], jobs: [], project }), [], "the registry hint alone is not a holder");

  const settled = liveTreeHolders({ files: ["lib/threaded.js"], rows: [liveRow()], jobs: [jobAt({ status: "interrupted" })], project });
  assert.deepEqual(settled, [], "an interrupted run holds nothing, however the row reads");

  const running = liveTreeHolders({ files: ["lib/threaded.js"], rows: [liveRow()], jobs: [jobAt()], project });
  assert.equal(running.length, 1, "a running job in the tree is a holder");
  assert.equal(running[0].jobId, "job-killed");
  assert.equal(running[0].runId, "run_killed_1");
  assert.equal(running[0].status, "running");
  assert.deepEqual(running[0].files, ["lib/threaded.js"]);
});

test("a run the gateway calls DEAD holds nothing, and a live one still holds", () => {
  const holders = liveTreeHolders({ files: ["lib/threaded.js"], rows: [liveRow()], jobs: [jobAt()], project });
  assert.equal(holders.length, 1);

  const dead = new Set(["run_killed_1"]);
  assert.deepEqual(liveTreeHolders({ files: ["lib/threaded.js"], rows: [liveRow()], jobs: [jobAt()], project, deadRunIds: dead }), [], "the gateway's verdict wins over the card's status");
});

test("a row that is not live is not even a candidate", () => {
  assert.deepEqual(liveTreeHolders({ files: ["lib/threaded.js"], rows: [liveRow({ live: false })], jobs: [jobAt()], project }), []);
  assert.equal(liveRunInTree({ row: liveRow({ live: false }), jobs: [jobAt()] })?.id, "job-killed", "the run lookup itself does not read the hint");
});

// ---- 2. the cut reads it too -----------------------------------------------------------------

function board(t, { jobs = [], rows = [], runStatus = "running" } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-dead-tree-"));
  mkdirSync(path.join(dir, "demo"), { recursive: true });
  const repo = slash(path.join(dir, "demo"));
  const at = slash(path.join(repo, ".worktrees", "killed-tree"));
  const proj = { name: "demo", path: repo, mainBranch: "main" };
  const store = jobs.map((j) => ({ ...j, cwd: at }));
  const list = {
    list: () => store,
    runStateOf: async () => ({ read: true, runId: "run_killed_1", status: runStatus }),
    firstOfThread: () => null,
  };
  // The row the scanner would write for the killed tree, with the caller's facts and THIS fixture's path.
  const boardRows = rows.length ? rows.map((r) => ({ ...r, path: at })) : [liveRow({ path: at })];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir },
    jobs: list,
    getProjects: () => [proj],
    getRows: () => boardRows,
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { dir, repo, proj, assistant, dead: boardRows[0], store };
}

test("the cut is not refused by a holder whose run is gone, and IS refused by one that is live", async (t) => {
  const gone = board(t, { jobs: [jobAt({ status: "interrupted", cwd: "/placeholder" })], rows: [liveRow({ path: "/placeholder" })] });
  const spec = { target: "demo", kind: "research", prompt: "rewrite lib/threaded.js so the lane reads the run" };
  assert.equal(await gone.assistant.cutLaneCheck(spec), null, "the dead tree's files do not refuse the cut");

  // The same board, with a run that is LIVE: the lane still fires, and names the tree.
  const alive = board(t, { jobs: [jobAt({ cwd: "/placeholder" })], rows: [liveRow({ path: "/placeholder" })] });
  const refusal = await alive.assistant.cutLaneCheck(spec);
  assert.equal(refusal?.code, "tree_file_busy", "a live run still holds its files");
  assert.match(refusal.reason, /lib\/threaded\.js/);
  assert.ok(refusal.reason.includes(alive.dead.path), "and the sentence names the tree");

  // A live card whose run the GATEWAY calls dead is the disruption case, not a lane.
  const stale = board(t, { jobs: [jobAt({ cwd: "/placeholder" })], rows: [liveRow({ path: "/placeholder" })], runStatus: "interrupted" });
  assert.equal(await stale.assistant.cutLaneCheck(spec), null, "the gateway's DEAD verdict settles the holder");
  const verdict = runVerdict({ read: true, runId: "run_killed_1", status: "interrupted" });
  assert.equal(verdict.dead, true, "and this is the verdict the cut read");
});

// ---- 3. NO COMMITS splits in two -------------------------------------------------------------

const noCommits = (extra = {}) => ({ path: TREE, branch: "wtgui/killed-tree", verdict: "NO COMMITS", ahead: 0, dirty: 0, untracked: 0, live: false, ...extra });

test("NO COMMITS and clean is finished, as before", () => {
  const tree = landedTreeOf(noCommits());
  assert.ok(tree, "a clean branch with nothing of its own is finished");
  assert.equal(tree.recovery, false);
  const cut = landedTreeCut({ row: noCommits(), taskId: 899, mainBranch: "main" });
  assert.equal(cut.refusal?.code, "tree_landed", "a row aimed at it is still refused");
});

test("NO COMMITS and dirty with no live run is a RECOVERY, and the cut is not refused", () => {
  const row = noCommits({ dirty: 12 });
  const tree = landedTreeOf(row);
  assert.equal(tree.recovery, true, "the tree is the place the killed run stopped");
  assert.equal(tree.landed, false, "and it is not landed");
  assert.equal(tree.dirty, 12);
  const cut = landedTreeCut({ row, taskId: 899, mainBranch: "main" });
  assert.equal(cut.refusal, null, "the cut goes into the same tree");
  assert.match(cut.note, /WARNED AND RESUMED/);
  assert.match(cut.note, /12 uncommitted files/);
  assert.match(cut.note, /Read what is already there before you overwrite anything/);
  assert.match(recoveryBrief({ tree: TREE, dirty: 1 }), /1 uncommitted file /, "one file is singular in the brief");
});

test("NO COMMITS and dirty while a run is LIVE is still held, not a recovery", () => {
  const tree = landedTreeOf(noCommits({ dirty: 2, live: true }));
  assert.equal(tree.recovery, false, "a live run is the tree's business, not a salvage");
  assert.equal(landedTreeCut({ row: noCommits({ dirty: 2, live: true }), taskId: 899 }).refusal?.code, "tree_landed");
});

test("MERGED is still landed, a dirty tree warns instead of refusing, and a stale base still refuses", () => {
  const merged = landedTreeOf({ path: TREE, branch: "b", verdict: "MERGED (3 commits)", ahead: 3, dirty: 2 });
  assert.equal(merged.landed, true, "a merged branch stays finished");
  assert.equal(merged.recovery, false);

  // QUEUE ROW 989: dirt is a warning at the cut, never a refusal. A tree with nothing committed and one over a
  // commit of its own both answer null here; `dirtyTreeWarning` is what names the files.
  assert.equal(treeFitnessRefusal({ path: TREE, branch: "b", dirty: 1, ahead: 0, behind: 0 }), null, "dirty and nothing committed is a resume");
  assert.equal(treeFitnessRefusal({ path: TREE, branch: "b", dirty: 1, ahead: 1, behind: 0 }), null, "dirty over its own commit is a resume too");
  const warning = dirtyTreeWarning({ path: TREE, dirty: 2, files: ["a.png", "b.png"] });
  assert.equal(warning.allowed, true, "the dirty answer is a NOTE, so no caller can classify it as a refusal");
  assert.deepEqual(warning.files, ["a.png", "b.png"]);
  assert.match(warning.reason, /a\.png, b\.png/, "every uncommitted file is named");
  assert.match(warning.reason, /WARNED, not refused/);
  assert.equal(dirtyTreeWarning({ path: TREE, dirty: 0, files: [] }), null, "a clean tree earns no warning");

  const stale = treeFitnessRefusal({ path: TREE, branch: "b", dirty: 1, ahead: 0, behind: 51 });
  assert.equal(stale?.code, "tree_stale", "and a base main left behind is the one fact that still refuses");
  assert.match(stale.reason, /trails main by 51 commits/, "naming the lag that refused it");
});

test("recoveryTreeOf reads the cut's own fitness measurement, and only that shape", () => {
  assert.equal(recoveryTreeOf({ tree: TREE, fitness: { read: true, ahead: 0, dirty: 4 } })?.dirty, 4);
  assert.equal(recoveryTreeOf({ tree: TREE, fitness: { read: true, ahead: 4, dirty: 0 } }), null, "nothing dirty is nothing to recover");
  assert.equal(recoveryTreeOf({ tree: TREE, fitness: { read: true, ahead: 4, dirty: 1 } }), null, "a tree with work of its own is not a recovery");
  assert.equal(recoveryTreeOf({ tree: TREE, fitness: { read: false, ahead: 0, dirty: 1 } }), null, "an unreadable tree is not claimed as anything");
});

// ---- 6. GIT READS BESIDE THE SCANNED ROW (queue row 952) --------------------------------------
//
// Measured 2026-12-04 14:12: row 935's tree held SEVEN modified files and no commit after a panel restart, and the
// scanned row still said NO COMMITS with dirty 0. The pre-flight answered "already finished ... cut a FRESH tree",
// which would have left the seven files behind. The split must be decided on git's answer, and a genuinely empty
// tree must still refuse a line that NAMES it - now as a tree that HOLDS NOTHING, told apart from landed work, with
// a remedy the plain line performs (queue row 1817).
test("a dirty tree with nothing committed RESUMES, and a genuinely empty one still REFUSES (queue row 952)", () => {
  const scanned = noCommits(); // the cheap read: NO COMMITS, dirty 0, ahead 0
  const sevenFiles = { read: true, dirty: 7, ahead: 0, behind: 0, branch: "wtgui/killed-tree" };
  const resumed = landedTreeOf(scanned, { measured: sevenFiles });
  assert.equal(resumed.recovery, true, "git says seven modified files, so the tree is where a run stopped");
  assert.equal(resumed.dirty, 7, "and the count is git's, not the stale row's zero");
  assert.equal(resumed.measured, true, "the answer says which read decided it");
  const resume = landedTreeCut({ row: scanned, measured: sevenFiles, taskId: 952, mainBranch: "main" });
  assert.equal(resume.refusal, null, "the cut goes into the same tree");
  assert.match(resume.note, /7 uncommitted files/);
  assert.match(resume.note, /WARNED AND RESUMED/);

  const empty = { read: true, dirty: 0, ahead: 0, behind: 0, branch: "wtgui/killed-tree" };
  const finished = landedTreeOf(scanned, { measured: empty });
  assert.equal(finished.recovery, false, "zero modified and zero commits is a tree with nothing in it");
  assert.equal(finished.empty, true, "and it is told apart from a landed branch: it HOLDS NOTHING (queue row 1817)");
  const refuse = landedTreeCut({ row: scanned, measured: empty, taskId: 952, mainBranch: "main" });
  assert.equal(refuse.refusal?.code, "tree_landed", "and a row aimed at it is still refused");
  assert.match(refuse.refusal.reason, /holds nothing \(NO COMMITS/);
  assert.match(refuse.refusal.remedy, /write the SPAWN for row #952 without IN/);
  assert.match(refuse.refusal.remedy, /makes a FRESH tree from main/);
});

test("the measurement never overrules what makes a tree held or landed (queue row 952)", () => {
  // A live run is the tree's business: git's dirt does not turn a held tree into a salvage.
  const held = landedTreeCut({ row: noCommits({ live: true }), measured: { read: true, dirty: 7, ahead: 0 }, taskId: 952 });
  assert.equal(held.refusal?.code, "tree_landed");

  // A MERGED verdict is the merge read, not the commit count; a local ref that has not caught up cannot undo it.
  const merged = landedTreeCut({ row: { path: TREE, branch: "b", verdict: "MERGED (3 commits)", ahead: 3 }, measured: { read: true, dirty: 0, ahead: 0 }, taskId: 952 });
  assert.equal(merged.refusal?.code, "tree_landed");

  // NO COMMITS contradicted by git's own commit count is a stale row: the tree holds work, so it is not finished and
  // the unlanded-work note is what reports it.
  assert.equal(landedTreeOf(noCommits(), { measured: { read: true, dirty: 0, ahead: 2 } }), null, "commits of its own contradict NO COMMITS");

  // A tree git cannot read falls back to the scanned row, never to a clean verdict.
  assert.equal(landedTreeOf(noCommits({ dirty: 3 }), { measured: { read: false, dirty: 0, ahead: 0 } }).recovery, true);
  assert.equal(landedTreeOf(noCommits(), { measured: { read: false, dirty: 0, ahead: 0 } }).recovery, false);
});
