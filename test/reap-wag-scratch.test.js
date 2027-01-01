// THE RULE THAT DECIDES WHICH RUN FOLDER IS OVER, AND THE DRY RUN A LIVE RUN MAY ACT ON (queue row 1813).
//
// The pile this is about measured 66 GB over 683 job folders on this host, and nothing had ever removed one: the panel
// removes a run's folder when the run SETTLES (`sweepRunScratch`), so a killed run, a restored board, or an install
// older than that sweep leaves its folder standing forever. This file pins the rule that names the rest, one claim per
// test, and every claim is a refusal the rule must make before it may take anything:
//
//   1. a live run's folder, a folder holding a git worktree and a DONE job's folder side by side: only the done one is
//      NAMED, and the printed dry run says by which rule each of the other two was kept;
//   2. a queue row that names a folder as its tree keeps that folder even when the job record says the run is done;
//   3. a folder the job store has forgotten is KEPT by default - absence from a store that keeps only 80 records is
//      not proof of a finished run - and is named only under the widening, and only when nothing has written to it
//      inside that bound;
//   4. the age bound is a SECOND condition: a settled job's folder written to inside the bound is kept;
//   5. `--apply` without a plan is refused, and `--apply --plan` removes exactly the planned folders - a folder that
//      became a live job's between the two reads is skipped, and a second apply takes nothing (idempotence);
//   6. the census counts bytes, files and folders (an inode is spent as surely as a byte), bands them by the newest
//      write INSIDE each folder, and never follows a link;
//   7. a landing receipt that names a file inside a run's folder keeps that folder, and a proving box beside the tree
//      that merely shares its name prefix is not read as a path under the root at all.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  applyPlan,
  formatReapReport,
  judgeEntry,
  measureScratch,
  parseReapArgs,
  planDocument,
  planReap,
  readJobStore,
  readQueueTrees,
} from "../tools/reap-wag-scratch.mjs";

const HOUR = 3600000;

// A fixture root with a name of its own, so nothing under the live scratch tree can be read or removed by a test.
// `t.after` takes it away whatever the assertions did.
function fixtureRoot(t, name = "wtgui-reapscratch-") {
  const root = mkdtempSync(path.join(os.tmpdir(), name));
  t.after(() => {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
    } catch {
      /* a fixture root left behind is not worth a failed run */
    }
  });
  return root;
}

// A run's folder with files in it, last written `ageHours` ago. The age read is the FILE's, because a folder's own
// timestamp moves only when a child is added or removed.
function folder(root, name, { ageHours = 48, files = 1, bytes = 2048 } = {}) {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  const when = (Date.now() - ageHours * HOUR) / 1000;
  for (let i = 0; i < files; i += 1) {
    const file = path.join(dir, `evidence-${i}.json`);
    writeFileSync(file, "x".repeat(bytes), "utf8");
    utimesSync(file, when, when);
  }
  utimesSync(dir, when, when);
  return dir;
}

// A state directory as the panel writes it: the job store, one assistant's queue, and the project list.
function state(t, { jobs = [], rows = [], projects = [] } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-reapstate-"));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
    } catch {
      /* the fixture root above carries the meaning; this one is best effort */
    }
  });
  writeFileSync(path.join(dir, "jobs.json"), `${JSON.stringify({ savedAt: new Date().toISOString(), jobs, flushed: null })}\n`, "utf8");
  mkdirSync(path.join(dir, "assistants", "assistant-1"), { recursive: true });
  writeFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), `${JSON.stringify({ tasks: rows })}\n`, "utf8");
  writeFileSync(path.join(dir, "projects.json"), `${JSON.stringify({ projects })}\n`, "utf8");
  return dir;
}

const namedIds = (report) => report.named.map((hit) => hit.id);
const keptReason = (report, id) => (report.kept.find((hit) => hit.id === id) || {}).why || "";

test("1. a running job's folder and a live worktree sit beside a done one, and only the done one is named", (t) => {
  const root = fixtureRoot(t);
  const doneDir = folder(root, "aaaaaaaa", { ageHours: 30 });
  const liveDir = folder(root, "bbbbbbbb", { ageHours: 30 });
  const worktreeDir = folder(root, "cccccccc", { ageHours: 30 });
  mkdirSync(path.join(worktreeDir, "work", ".git"), { recursive: true });
  // A fixture repository four levels down, the shape the real tree held 8 of: a test kit cuts it inside a run's own
  // folder, and it is a repository somebody can still open, so the refusal is at whatever depth it sits.
  const deepDir = folder(root, "a1b2c3d4", { ageHours: 30 });
  mkdirSync(path.join(deepDir, "run132", "fixture", "repos", "proj-001", ".git"), { recursive: true });
  const stateDir = state(t, {
    jobs: [
      { id: "aaaaaaaa", status: "done", startedAt: new Date(Date.now() - 40 * HOUR).toISOString(), endedAt: new Date(Date.now() - 30 * HOUR).toISOString() },
      { id: "bbbbbbbb", status: "running", startedAt: new Date(Date.now() - HOUR).toISOString() },
      { id: "cccccccc", status: "done", startedAt: new Date(Date.now() - 40 * HOUR).toISOString(), endedAt: new Date(Date.now() - 30 * HOUR).toISOString() },
    ],
  });
  const report = planReap({ root, stateDir, processLines: [], now: Date.now() });

  assert.equal(report.ok, true, report.error || "");
  assert.ok(doneDir && liveDir && worktreeDir);
  assert.deepEqual(namedIds(report), ["aaaaaaaa"], "the done job's folder is the only one named");
  assert.equal(report.named[0].rule, "job-record");
  assert.match(report.named[0].why, /records job aaaaaaaa as done/);
  assert.match(keptReason(report, "bbbbbbbb"), /still lists job bbbbbbbb as live/, "the live run's folder is kept and the store is what says so");
  assert.match(keptReason(report, "cccccccc"), /holds a git checkout/, "the folder holding a worktree is kept by what is on disk, not by a list");
  assert.match(keptReason(report, "a1b2c3d4"), /holds a git checkout \(run132\/fixture\/repos\/proj-001\/\.git\)/, "a repository four levels down keeps the folder too");
  assert.equal(report.keptByRule["live-job"], 1);
  assert.equal(report.keptByRule.git, 2);
  assert.equal(report.named[0].bytes, 2048, "the named folder's bytes are measured, not guessed");
  assert.equal(report.named[0].files, 1);

  // The printed dry run names the rule for each of the three, so a reader can check the judgement without the code.
  const printed = formatReapReport(report).join("\n");
  assert.match(printed, /NAMED aaaaaaaa .* job-record: the job store records job aaaaaaaa as done/);
  assert.match(printed, /KEPT\s+1 by live-job: the job store still lists job bbbbbbbb as live/);
  assert.match(printed, /KEPT\s+2 by git: it holds a git checkout/);

  // And the plan is the printed list: the same id, the same path, the same bytes.
  const plan = planDocument(report);
  assert.deepEqual(plan.entries.map((entry) => entry.id), ["aaaaaaaa"]);
  assert.equal(plan.entries[0].path, doneDir);
  assert.equal(plan.entries[0].bytes, report.named[0].bytes);
});

test("2. a queue row that names the folder as its tree keeps it, even when the job record says done", (t) => {
  const root = fixtureRoot(t);
  const dir = folder(root, "dddddddd", { ageHours: 40 });
  const stateDir = state(t, {
    jobs: [{ id: "dddddddd", status: "done", endedAt: new Date(Date.now() - 40 * HOUR).toISOString() }],
    rows: [{ id: 1813, worktree: dir, trees: [{ path: dir }], threadTrees: { t: { path: dir } } }],
  });
  const report = planReap({ root, stateDir, processLines: [], now: Date.now() });
  assert.deepEqual(namedIds(report), [], "a folder a row names is never named");
  assert.match(keptReason(report, "dddddddd"), /queue row 1813 names/);
  assert.equal(report.keptByRule["queue-row"], 1);

  // And the row reader is the one that found it, read from disk with no server running.
  const queue = readQueueTrees(stateDir);
  assert.equal(queue.rows.length, 3, "worktree, trees[] and threadTrees all count as a path the row names");
  assert.ok(queue.rows.every((row) => row.id === 1813));
});

test("3. a folder the store has forgotten is kept by default, and the widening is what names it", (t) => {
  const root = fixtureRoot(t);
  folder(root, "eeeeeeee", { ageHours: 100 });
  const stateDir = state(t, { jobs: [] });

  const closed = planReap({ root, stateDir, processLines: [], now: Date.now() });
  assert.deepEqual(namedIds(closed), [], "with the widening off, a forgotten folder is kept");
  assert.match(keptReason(closed, "eeeeeeee"), /no job record names it/);
  assert.equal(closed.keptByRule.unrecorded, 1);

  const widened = planReap({ root, stateDir, processLines: [], now: Date.now(), unrecordedAge: 24 });
  assert.deepEqual(namedIds(widened), ["eeeeeeee"], "the widening names it");
  assert.equal(widened.named[0].rule, "unrecorded");
  assert.match(widened.named[0].why, /has forgotten job eeeeeeee .* nothing has written to it for 100 h/);

  // The widening still reads a write: a folder written to inside the bound stays, whatever the store says.
  folder(root, "ffffffff", { ageHours: 1 });
  const fresh = planReap({ root, stateDir, processLines: [], now: Date.now(), unrecordedAge: 24 });
  assert.deepEqual(namedIds(fresh), ["eeeeeeee"], "a folder written to an hour ago is not named by a 24 h widening");
  assert.match(keptReason(fresh, "ffffffff"), /inside the 24 h bound/);

  // And the floor: below the panel's own wall clock cap a live run could still be the writer, so it is refused.
  assert.throws(() => parseReapArgs(["--unrecorded-age", "1"]), /under the 2 h floor/);
});

test("4. the age bound is a second condition: a settled job's folder written to inside the bound is kept", (t) => {
  const root = fixtureRoot(t);
  folder(root, "11111111", { ageHours: 2 });
  const stateDir = state(t, { jobs: [{ id: "11111111", status: "done", endedAt: new Date(Date.now() - 2 * HOUR).toISOString() }] });
  const report = planReap({ root, stateDir, processLines: [], now: Date.now(), minAgeHours: 24 });
  assert.deepEqual(namedIds(report), []);
  assert.match(keptReason(report, "11111111"), /newest write is 2 h old, inside the 24 h bound/);

  const low = planReap({ root, stateDir, processLines: [], now: Date.now(), minAgeHours: 1 });
  assert.deepEqual(namedIds(low), ["11111111"], "the same folder is named once the stated bound is passed");
});

test("5. the live run removes only what the dry run printed, skips what changed, and takes nothing on a second pass", (t) => {
  const root = fixtureRoot(t);
  const first = folder(root, "22222222", { ageHours: 50 });
  const second = folder(root, "33333333", { ageHours: 50 });
  const jobs = [
    { id: "22222222", status: "done", endedAt: new Date(Date.now() - 50 * HOUR).toISOString() },
    { id: "33333333", status: "done", endedAt: new Date(Date.now() - 50 * HOUR).toISOString() },
  ];
  const stateDir = state(t, { jobs });
  const report = planReap({ root, stateDir, processLines: [], now: Date.now() });
  assert.deepEqual(namedIds(report).sort(), ["22222222", "33333333"]);
  const plan = planDocument(report);

  // --apply without a plan is refused before anything is read.
  assert.throws(() => parseReapArgs(["--apply"]), /--apply needs --plan/);

  // A folder that became a live job's after the dry run is skipped and said so: a plan is not a permission to remove
  // what the rule would now refuse.
  const store = readJobStore(path.join(stateDir, "jobs.json"));
  store.liveIds.add("33333333");
  store.jobs.set("33333333", { ...store.jobs.get("33333333"), status: "running" });
  const result = applyPlan(plan, { store, processLines: [] });
  assert.equal(result.ok, true);
  assert.deepEqual(result.removed.map((entry) => entry.id), ["22222222"]);
  assert.deepEqual(result.skipped.map((entry) => entry.id), ["33333333"]);
  assert.match(result.skipped[0].why, /no longer reapable: the job store still lists job 33333333 as live/);
  assert.equal(result.totals.removedBytes, report.named.find((hit) => hit.id === "22222222").bytes);
  assert.equal(existsSync(first), false, "the planned folder is gone");
  assert.equal(existsSync(second), true, "the folder the store now calls live is still there");

  // A second pass with the same plan and the same readings removes nothing and is not an error: that is what makes it
  // a rule, not a mop.
  const again = applyPlan(plan, { store, processLines: [] });
  assert.equal(again.ok, true);
  assert.equal(again.totals.removed, 0);
  assert.equal(again.totals.alreadyGone, 1, "the removed folder is simply gone the second time");
  assert.deepEqual(again.removed, []);
});

test("6. the census counts bytes, files and folders, bands them by the newest write inside, and never follows a link", (t) => {
  const root = fixtureRoot(t);
  folder(root, "44444444", { ageHours: 2, files: 3, bytes: 1000 });
  folder(root, "55555555", { ageHours: 10 * 24, files: 2, bytes: 500 });
  writeFileSync(path.join(root, "loose.json"), "x".repeat(300), "utf8");
  // A folder inside a run's folder: it counts as a folder, because the walk is what sees an inode spent.
  mkdirSync(path.join(root, "44444444", "inner"), { recursive: true });
  writeFileSync(path.join(root, "44444444", "inner", "note.txt"), "z".repeat(700), "utf8");

  // A link out of the tree is counted, never walked: following one is how a census measures somebody else's disk.
  const outside = fixtureRoot(t, "wtgui-reapoutside-");
  writeFileSync(path.join(outside, "secret.txt"), "y".repeat(999999), "utf8");
  let linked = false;
  try {
    symlinkSync(outside, path.join(root, "66666666"), "junction");
    linked = true;
  } catch {
    /* a host that refuses a link still proves the rest of the census */
  }

  const census = measureScratch({ root, now: Date.now() });
  assert.equal(census.ok, true);
  assert.equal(census.jobDirs, 2);
  assert.equal(census.rootFiles, 1);
  assert.equal(census.files, 3 + 1 + 2 + 1, "every file inside the folders and the loose one at the root");
  assert.equal(census.dirs, 3, "the two folders and the one inside a run's folder: an inode is spent as surely as a byte");
  assert.equal(census.bands.under1d, 1);
  assert.equal(census.bands.d7to30, 1);
  assert.equal(census.bands.over30d, 0);
  assert.ok(census.bytes >= 1000 * 3 + 700 + 500 * 2 + 300, "the sizes inside add up");
  assert.ok(census.bytes < 999999 + 1000 * 3 + 700 + 500 * 2 + 300, "the link's target is not counted at all");
  assert.equal(census.largest[0].name, "44444444", "the largest folder is named by the bytes inside it");
  if (linked) assert.equal(census.links, 1, "the link is counted as a link and not walked");

  // A folder with no write anywhere inside it still has a judgement: it is not named, and the reason says why.
  const empty = path.join(root, "77777777");
  mkdirSync(empty, { recursive: true });
  const stateDir = state(t, { jobs: [{ id: "77777777", status: "done" }] });
  const verdict = judgeEntry(empty, {
    root,
    store: readJobStore(path.join(stateDir, "jobs.json")),
    queue: readQueueTrees(stateDir),
    projects: { rows: [] },
    pointed: { paths: [] },
    processLines: [],
    now: Date.now(),
    minAgeHours: 24,
    unrecordedAge: null,
  });
  assert.equal(verdict.verdict, "keep");
  assert.equal(verdict.rule, "no-writes");
});

test("7. a receipt that names a file inside a run's folder keeps it, and a sibling that only shares the prefix does not", (t) => {
  const root = fixtureRoot(t);
  const dir = folder(root, "88888888", { ageHours: 100 });
  folder(root, "99999999", { ageHours: 100 });
  const stateDir = state(t, { jobs: [] });
  mkdirSync(path.join(stateDir, "landing-receipts"), { recursive: true });
  // One receipt about a proving box BESIDE the tree (its name starts with the root's own name) and one about a
  // report that really sits inside a run's folder.
  const beside = `${root}-box`;
  writeFileSync(path.join(stateDir, "landing-receipts", "pr-1.json"), JSON.stringify({ tree: beside, note: `${beside}/content` }), "utf8");
  writeFileSync(path.join(stateDir, "landing-receipts", "pr-2.json"), JSON.stringify({ page: path.join(dir, "evidence-0.json") }), "utf8");

  const report = planReap({ root, stateDir, processLines: [], now: Date.now(), unrecordedAge: 24 });
  assert.deepEqual(namedIds(report), ["99999999"], "the folder a record points into is kept; the one that only shares a prefix is not");
  assert.match(keptReason(report, "88888888"), /a record still points at .*evidence-0\.json, which is inside it/);
  assert.equal(report.readings.pointed.paths, 1, "the sibling that shares the prefix is not read as a path under the root");
});
