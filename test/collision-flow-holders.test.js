// THE TWO HOLDERS, OFF THE LOOP (queue row 1767).
//
// Row 1758's stack sampler measured three holds on the panel's one thread and found them idle while they held it: a
// process the loop waits for, or a synchronous readdir, is time the loop cannot spend on a click. This file proves the
// two repairs this row makes in its own modules:
//
//   1. lib/collision-flow.js walks an untracked DIRECTORY itself, asynchronously and cached by mtime, before the
//      detector is asked - so `detectCollisions` reads no disk (`touchedOf` / `filesUnder` in lib/collision-detect.js
//      is `statSync` + a recursive `readdirSync`). The parity case below is the invariant that makes it safe: the files
//      the async walk finds are exactly the files the detector's own walk finds.
//   2. lib/collision-flow.js asks the registration question (`treeRegistered`: `git worktree list` through
//      `execFileSync`) ONLY where the scan's own rows cannot answer it, at most `COLLISION_REGISTER_PROBE_CAP` times per
//      sweep, and accepts a promise as its answer.
//
// The projects half (one process spawn per turn, the cache write awaited) is test/holders-async.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { CollisionBook, detectCollisions, filesUnder, pairKey, stateOf, touchedOf } from "../lib/collisions.js";
import { sweepCollisions } from "../lib/collision-flow.js";

// The two symbols this row ADDS are imported dynamically, so this file still loads on the base (where they do not
// exist) and fails there on its ASSERTIONS rather than at link time: a test that cannot import its subject says
// nothing about behaviour, and the point of this file is the behaviour.
const flow = () => import("../lib/collision-flow.js");

const root = mkdtempSync(path.join(os.tmpdir(), "wag-holders-"));
test.after(() => rmSync(root, { recursive: true, force: true }));

const PROJECT = "agent-worktree-gui";
const WORKTREES = `${root.replace(/\\/g, "/")}/.worktrees`;

/** Two trees that both wrote the same path under an untracked DIRECTORY - git reports it as one `? docs/new/` line. */
function untrackedPair() {
  const dirs = [`${WORKTREES}/tree-a`, `${WORKTREES}/tree-b`];
  for (const dir of dirs) {
    mkdirSync(`${dir}/docs/new/deeper`, { recursive: true });
    mkdirSync(`${dir}/docs/new/.git`, { recursive: true });
    writeFileSync(`${dir}/docs/new/shared.md`, "both trees wrote this\n");
    writeFileSync(`${dir}/docs/new/.git/ignored`, "never evidence\n");
  }
  // A file only ONE tree wrote: it is expanded as evidence for that side and shared by nobody, so it must not appear in
  // the pair's files.
  writeFileSync(`${dirs[1]}/docs/new/deeper/only-here.md`, "one tree wrote this\n");
  return dirs;
}

const tree = (dirName, over = {}) => ({
  project: PROJECT,
  path: `${WORKTREES}/${dirName}`,
  name: dirName,
  branch: `wtgui/${dirName}`,
  parent: "main",
  head: dirName.endsWith("a") ? "aaaaaaa" : "bbbbbbb",
  live: true,
  dirtyFiles: [],
  untrackedFiles: ["docs/new/"],
  commitFiles: [],
  ...over,
});

// ---- 1. the untracked directory, walked asynchronously ----------------------------------------------------------

test("the untracked directory is expanded off the loop, and the expansion is the detector's own walk", async () => {
  const [a] = untrackedPair();
  const row = tree("tree-a");
  const prepared = await (await flow()).withExpandedUntracked([row]);
  const expanded = prepared[0].untrackedFiles;
  assert.equal(prepared[0].path, row.path, "the row keeps its identity");
  assert.equal(
    expanded.some((entry) => /[\\/]$/.test(String(entry))),
    false,
    "no trailing-slash entry survives: that is the entry the detector would walk synchronously",
  );
  // THE PARITY INVARIANT: the async walk and `filesUnder` (the detector's synchronous walk) answer the same files.
  assert.deepEqual(
    expanded.map(String).sort(),
    filesUnder(a, "docs/new/").sort(),
    "the async expansion finds exactly the files the detector's own walk finds",
  );
  assert.deepEqual(expanded.map(String).sort(), ["docs/new/shared.md"], "tree-a wrote the shared file and nothing else");
  assert.equal(expanded.some((entry) => String(entry).includes(".git")), false, "a .git directory is never evidence");
});

test("a row with no untracked directory is handed on untouched, and a real directory still becomes the pair's evidence", async () => {
  untrackedPair();
  const plain = tree("tree-a", { untrackedFiles: [] });
  const [same] = await (await flow()).withExpandedUntracked([plain]);
  assert.equal(same, plain, "no copy and no walk when the row names no directory");

  // The detector's answer is unchanged by the expansion: same pair key, same files. `touchedOf` receives the prepared
  // row exactly as the sweep hands it over, and it must not reach the disk for it.
  const raw = [tree("tree-a"), tree("tree-b")];
  const prepared = await (await flow()).withExpandedUntracked(raw);
  const before = detectCollisions(raw);
  const after = detectCollisions(prepared);
  assert.equal(after.length, 1, "two trees that wrote the same file under an untracked directory are one pair");
  assert.deepEqual(after.map((pair) => pair.key), before.map((pair) => pair.key));
  assert.deepEqual(after[0].files, before[0].files);
  assert.deepEqual(after[0].files, ["docs/new/shared.md"]);
  assert.equal(touchedOf(prepared[0]).all.includes("docs/new/shared.md"), true);
});

// ---- 2. the registration question, asked only where the rows cannot answer ---------------------------------------

const ownerOf = (side) => (String(side.path).endsWith("tree-a") ? "assistant-1" : "assistant-2");
const filed = () => ({ taskId: 9001 });

/** A book with one pair in the READER state, built through the same two doors the sweep uses. */
function readerPair(rows, at = Date.parse("2026-12-31T09:00:00.000Z")) {
  const book = new CollisionBook({});
  const pair = detectCollisions(rows)[0];
  const { record } = book.upsertDetected({ ...pair, merge: null }, at);
  book.escalate(record.key, { why: "no-stand-down", at });
  assert.equal(stateOf(book.get(record.key)), "reader", "the fixture is a record waiting on the reader");
  return book;
}

test("a row the scan just read answers the registration question, so the synchronous worktree list is never asked", async () => {
  untrackedPair();
  const now = Date.parse("2026-12-31T09:00:00.000Z");
  const rows = [tree("tree-a", { scannedAt: new Date(now - 1000).toISOString() }), tree("tree-b", { scannedAt: new Date(now - 1000).toISOString() })];
  const book = readerPair(rows, now);
  let asked = 0;
  const report = await sweepCollisions({
    rows,
    book,
    now,
    ownerOf,
    tasksFor: () => [],
    fileQueue: filed,
    treeExists: () => true,
    treeRegistered: () => {
      asked += 1;
      return false;
    },
    probeMerge: () => null,
  });
  assert.equal(asked, 0, "a fresh row is the scan's own `git worktree list` answer: asking git again is the hold");
  assert.deepEqual(report.gone, [], "nothing is claimed absent");
  assert.equal(stateOf(book.all()[0]), "reader", "the pair still waits on the reader");
});

test("a side with no row at all is put to the probe once, and an explicit false marks the record absent", async () => {
  untrackedPair();
  const now = Date.parse("2026-12-31T09:00:00.000Z");
  const seeded = [tree("tree-a"), tree("tree-b")];
  const book = readerPair(seeded, now);
  // The scan no longer sees either tree: no row means the question cannot be answered from the board.
  const asked = [];
  const report = await sweepCollisions({
    rows: [],
    book,
    now,
    ownerOf,
    tasksFor: () => [],
    fileQueue: filed,
    treeExists: () => true,
    treeRegistered: (treePath) => {
      asked.push(treePath);
      return false;
    },
  });
  assert.deepEqual(asked, [`${WORKTREES}/tree-a`, `${WORKTREES}/tree-b`], "each side is asked once");
  assert.equal(report.gone.length, 1, "the pair is reported gone");
  assert.equal(report.gone[0].how, "tree-unregistered");
  assert.equal(stateOf(book.all()[0]), "absent", "the badge for a leftover directory leaves the count by itself");
});

test("the registration probe takes a promise, and a probe that cannot answer claims nothing", async () => {
  untrackedPair();
  const now = Date.parse("2026-12-31T09:00:00.000Z");
  const book = readerPair([tree("tree-a"), tree("tree-b")], now);
  const report = await sweepCollisions({
    rows: [],
    book,
    now,
    ownerOf,
    tasksFor: () => [],
    fileQueue: filed,
    treeExists: () => true,
    // An async twin is awaited exactly like the synchronous one (the seam every other probe in this sweep already has).
    treeRegistered: async () => null,
  });
  assert.deepEqual(report.gone, [], "a null answer is 'the question was not asked', never an absence");
  assert.equal(stateOf(book.all()[0]), "reader");
});

test("a board of unreadable rows cannot chain the synchronous probe past its cap", async () => {
  // Six independent pairs, every side with no row: without the cap this sweep would ask twelve synchronous
  // `git worktree list` questions in one stretch - the shape that held the live panel 518 ms (row 1758).
  const at = Date.parse("2026-12-31T09:00:00.000Z");
  const book = new CollisionBook({});
  const rowsByName = {};
  const cap = (await flow()).COLLISION_REGISTER_PROBE_CAP;
  for (let n = 0; n < cap + 2; n += 1) {
    const one = `cap-${n}-a`;
    const two = `cap-${n}-b`;
    const pairRows = [tree(one), tree(two)];
    for (const row of pairRows) {
      mkdirSync(`${row.path}/lib`, { recursive: true });
      writeFileSync(`${row.path}/lib/cap.js`, "shared\n");
      row.dirtyFiles = [{ code: "M", path: "lib/cap.js" }];
      row.untrackedFiles = [];
      rowsByName[row.path] = row;
    }
    const pair = detectCollisions(pairRows)[0];
    assert.ok(pair, `pair ${n} is detected`);
    const { record } = book.upsertDetected({ ...pair, merge: null }, at);
    book.escalate(record.key, { why: "no-stand-down", at });
  }
  let asked = 0;
  await sweepCollisions({
    rows: [],
    book,
    now: at,
    ownerOf,
    tasksFor: () => [],
    fileQueue: filed,
    treeExists: () => true,
    treeRegistered: () => {
      asked += 1;
      return false;
    },
  });
  assert.equal(asked, cap, "one sweep asks at most the cap, and the rest keep their state");
  // One side answered `false` is enough to mark a pair absent (a leftover directory is not a second worker), so the two
  // pairs whose every side was asked leave the count, and the pairs the cap left alone stay waiting on the reader.
  const absent = book.all().filter((rec) => stateOf(rec) === "absent").length;
  assert.equal(absent, cap / 2, "only the pairs whose sides were asked are closed");
  assert.equal(book.all().filter((rec) => stateOf(rec) === "reader").length, 4, "an unasked side is not closed on a guess");
});

// ---- 3. the pair key the fixture uses is the detector's own ------------------------------------------------------

test("the fixture's pair key is the detector's, so a record is the pair the sweep would re-detect", () => {
  untrackedPair();
  const rows = [tree("tree-a"), tree("tree-b")];
  const [pair] = detectCollisions(rows);
  assert.equal(pair.key, pairKey(pair.a, pair.b));
});
