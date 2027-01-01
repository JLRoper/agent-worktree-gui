// THE BOOK SETTLES ONCE PER GENERATION, AND ONE ROW'S ANSWER INSIDE A COLLISION IS STILL THE SAME ANSWER (queue row
// 1844).
//
// WHAT WAS WRONG. `forTree` and `historyFor` re-entered `viewsFor` once per row of the board, and every `viewsFor` call
// re-ran `settleSuppressed` over the whole book. That pass asks `verdictOf` of every record waiting on the reader, and
// `verdictOf` measures a version line by READING the two trees' manifests and main's - so a build of 784 rows paid the
// book's settle 1,568 times. Measured on this host against the reader's own store (234 records): 81.4 ms p50 per
// board walk, and the settle was 69 of it.
//
// THE HEADLINE IS THE FIRST TEST: one row inside a collision answers with the pair, its counterpart, the shared path and
// its state - and a walk of the whole board, repeated, settles the book exactly ONCE. The rest of the file is the other
// half of a cache: that it is INVALIDATED by every writer, so a replay after a ruling, a stand-down, a version reading,
// a landing or a supersede cannot serve the generation before it.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { CollisionBook, pairKey, sideOf } from "../lib/collisions.js";

const NOW = Date.parse("2027-01-01T12:00:00.000Z");
const PROJECT = "book-once-proj";
const ROOT = mkdtempSync(path.join(os.tmpdir(), "wag-book-once-"));
const TREE = (name, over = {}) => ({
  project: PROJECT,
  path: `${ROOT.replace(/\\/g, "/")}/${PROJECT}/.worktrees/${name}`,
  name,
  branch: `wtgui/${name}`,
  head: String(name === "once-a" ? "a" : "b").repeat(40).slice(0, 40),
  parent: "main",
  live: true,
  dirtyFiles: [{ code: "M", path: "lib/shared.js" }],
  untrackedFiles: [],
  commitFiles: [],
  ...over,
});
const SIDE_A = sideOf(TREE("once-a"));
const SIDE_B = sideOf(TREE("once-b"));
const PAIR = {
  key: pairKey(TREE("once-a"), TREE("once-b")),
  project: PROJECT,
  a: SIDE_A,
  b: SIDE_B,
  files: ["lib/shared.js"],
  relations: [{ kind: "shared-file", files: ["lib/shared.js"] }],
};
const FILLER = (i) => `${ROOT.replace(/\\/g, "/")}/${PROJECT}/.worktrees/filler-${String(i).padStart(3, "0")}`;

let dirs = 0;
const tempDir = () => {
  dirs += 1;
  const dir = path.join(ROOT, `case-${dirs}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/**
 * A book with one live pair waiting on the reader, written to disk and read back, so every test starts from the store
 * the panel has after a restart rather than from objects this file built in memory.
 */
function seededBook({ escalate = true } = {}) {
  const file = path.join(tempDir(), "collisions.json");
  const writer = new CollisionBook({ file, now: () => NOW });
  writer.upsertDetected({ ...PAIR }, NOW);
  if (escalate) writer.escalate(PAIR.key, { at: NOW, why: "no-stand-down" });
  writer.save();
  return new CollisionBook({ file, now: () => NOW });
}

/**
 * Count what the book REALLY does, not a hook it offers: the prototype's own settle pass, wrapped for the duration of
 * one test and restored whatever happens. A test that counted `book.settles` alone would trust the counter it is
 * testing; this one watches the call.
 */
function counted(fn) {
  const real = CollisionBook.prototype.settleSuppressed;
  const seen = { calls: 0 };
  CollisionBook.prototype.settleSuppressed = function countedSettle(...args) {
    seen.calls += 1;
    return real.apply(this, args);
  };
  try {
    return fn(seen);
  } finally {
    CollisionBook.prototype.settleSuppressed = real;
  }
}

test.after(() => rmSync(ROOT, { recursive: true, force: true }));

// ---- the headline ---------------------------------------------------------------------------------------------
test("one row inside a collision answers the pair, and a repeated walk of the board settles the book ONCE", () => {
  counted((seen) => {
    const book = seededBook();
    const first = book.forTree(SIDE_A.path);
    assert.equal(first.length, 1, "the row is in exactly one collision");
    const view = first[0];
    // ONE ROW'S ANSWER INSIDE THE COLLISION: the pair, both sides, the counterpart and the evidence path.
    assert.equal(view.key, PAIR.key);
    assert.equal(view.state, "reader", "the pair is waiting on a person");
    assert.equal(view.waiting, true);
    assert.equal(view.role, "a", "this tree is the pair's `a` side");
    assert.equal(view.project, PROJECT);
    assert.equal(view.a.name, "once-a");
    assert.equal(view.b.name, "once-b");
    assert.equal(view.other.name, "once-b", "the row names its counterpart");
    assert.equal(view.resolution.kind, "tree");
    assert.deepEqual(view.files, ["lib/shared.js"], "the evidence path travels with the row");
    assert.equal(view.canRule, true, "two trees and a measured path offer the press");

    // The same pair seen from the OTHER tree: the same record, the other role, the other counterpart.
    const fromB = book.forTree(SIDE_B.path);
    assert.equal(fromB.length, 1);
    assert.equal(fromB[0].key, view.key);
    assert.equal(fromB[0].role, "b");
    assert.equal(fromB[0].other.name, "once-a");
    assert.equal(fromB[0].files[0], "lib/shared.js");

    // NOW WALK THE BOARD the way `withCollisions` does - 784 rows, twice, with history - and pay nothing more. This is
    // the assertion the row exists for, counted at the call site rather than from a number the book reports.
    const callsAfterFirstReads = seen.calls;
    const board = [SIDE_A.path, SIDE_B.path, ...Array.from({ length: 782 }, (_, i) => FILLER(i))];
    for (let build = 0; build < 2; build += 1) {
      for (const p of board) {
        book.forTree(p);
        book.historyFor(p);
      }
    }
    assert.equal(seen.calls, callsAfterFirstReads, "1,568 row reads settle the book zero more times");
    assert.equal(book.settles, 1, "the book settled once for the whole generation, both rows and every later row");
    // And every answer in the walk is the answer the first read gave, not a rebuilt one that drifted.
    assert.deepEqual(book.forTree(SIDE_A.path), first);
    assert.deepEqual(book.viewsFor(SIDE_A.path), first, "viewsFor is the same list forTree sorts");

    // A VIEW IS THE CALLER'S OWN: mutating what a row was handed cannot reach the book or the next row's copy.
    first[0].files.push("lib/invented.js");
    first[0].state = "ruled";
    const again = book.forTree(SIDE_A.path);
    assert.deepEqual(again[0].files, ["lib/shared.js"]);
    assert.equal(again[0].state, "reader");
    assert.equal(book.settles, 1, "a caller's edit does not start a generation");
  });
});

// ---- the cache's other half: a writer invalidates it ----------------------------------------------------------
// Each case is one writer and the answer the row must give AFTER it. The count is pinned at "one more settle, not one
// per read": a missed `moved()` would leave `settles` at 1 and the check would fail on the stale answer.
const WRITERS = [
  {
    name: "a ruling",
    write: (book) => book.rule(PAIR.key, { pick: "a", note: "reader says a first", at: NOW }),
    check: (view) => {
      assert.equal(view.state, "ruled");
      assert.equal(view.ruling.pick, "a");
      assert.equal(view.waiting, false, "a ruled pair is not waiting on anybody");
    },
  },
  {
    name: "a stand-down",
    write: (book) => book.standDown(PAIR.key, "a", { taskId: 7, state: "done" }, NOW),
    check: (view) => {
      assert.equal(view.stoodDown.length, 1);
      assert.equal(view.stoodDown[0].side, "a");
      assert.equal(view.stoodDown[0].taskId, 7);
    },
  },
  {
    name: "an absence verdict",
    write: (book) => book.markAbsent(PAIR.key, { at: NOW, how: "trees-gone", why: "both trees are gone" }),
    check: (view, book) => {
      assert.equal(view.absent.how, "trees-gone");
      assert.equal(view.state, "absent");
      assert.equal(book.state().count, 0, "and it leaves the reader count");
    },
  },
  {
    name: "a supersede by a landing",
    write: (book) => book.supersede(PAIR.key, { side: "b", commit: "c".repeat(40), landedAt: "2027-01-01T11:00:00.000Z" }),
    check: (view) => assert.equal(view.superseded.commit, "c".repeat(40)),
    // A superseded record is HISTORY: it leaves the live lane and appears in `historyFor`.
    move: true,
  },
  {
    name: "a measured overlap",
    write: (book) => book.rememberEvidence(PAIR.key, { ok: true, files: ["lib/a.js", "lib/b.js"], base: "d".repeat(40) }, NOW),
    check: (view) => {
      assert.deepEqual(view.files, ["lib/a.js", "lib/b.js"]);
      assert.equal(view.evidence.ok, true);
    },
  },
  {
    name: "a version-only land order",
    write: (book) =>
      book.markLandOrder(PAIR.key, { pick: "a", files: ["package.json"], versions: { a: "1.0.0", b: "1.0.1" }, why: "version line only", at: NOW }),
    check: (view) => {
      assert.equal(view.state, "ruled");
      assert.equal(view.landOrder.pick, "a");
      assert.equal(view.ruling.basis, "version");
    },
  },
  {
    name: "a landing answer",
    write: (book) => book.rememberLand(PAIR.key, { landed: true, main: "e".repeat(40) }),
    check: (view) => assert.equal(view.land.landed, true),
  },
  {
    name: "a version reading",
    write: (book) => book.rememberVersionCheck(PAIR.key, { ok: true, versionOnly: false, files: ["package.json"], versions: { a: "1.0.0", b: "1.0.1" } }, NOW),
    check: (view) => assert.equal(view.versionCheck.ok, true),
  },
  {
    name: "a pair that is no longer detected",
    // A pair still waiting on the reader is kept by design, so this one starts in the assistants' pass.
    seed: { escalate: false },
    write: (book) => book.closeUndetected([], NOW),
    check: (view) => assert.equal(view ?? null, null, "the record is dropped, so the row carries nothing"),
  },
  {
    name: "a pair whose trees are dead",
    write: (book) => book.forgetDead({ facts: { treeOnDisk: () => false, branchLive: () => false } }),
    check: (view) => assert.equal(view ?? null, null, "the dead pair is forgotten"),
  },
];

for (const item of WRITERS) {
  test(`the settle is invalidated by ${item.name}: the next read answers the new record, and settles once more`, () => {
    counted((seen) => {
      const book = seededBook(item.seed || {});
      const before = book.forTree(SIDE_A.path);
      assert.equal(before.length, 1, "the fixture starts with the pair in the live lane");
      assert.equal(book.settles, 1);
      const calls = seen.calls;

      item.write(book);
      const after = book.forTree(SIDE_A.path);
      if (item.move) {
        assert.equal(after.length, 0, "a superseded pair leaves the live lane");
        const past = book.historyFor(SIDE_A.path);
        assert.equal(past.length, 1, "and is history on the same row");
        item.check(past[0], book);
      } else {
        item.check(after[0], book);
      }
      assert.equal(book.settles, 2, "the write started a second generation, and only one");
      assert.equal(seen.calls, calls + 1, "one settle for the new generation, not one per read");
      // Repeated reads of the new generation are free, and identical.
      const settled = after.map((v) => v.key);
      for (let i = 0; i < 20; i += 1) book.forTree(SIDE_A.path);
      assert.equal(book.settles, 2, "twenty more reads settle nothing");
      assert.deepEqual(book.forTree(SIDE_A.path).map((v) => v.key), settled);
    });
  });
}

// ---- a note filed and then read ------------------------------------------------------------------------------
test("a worker's note is a row's answer too, and forgetting it is a generation", () => {
  counted((seen) => {
    const book = seededBook({ escalate: false });
    const said = book.recordNote({
      project: PROJECT,
      treePath: SIDE_A.path,
      branch: SIDE_A.branch,
      head: SIDE_A.head,
      target: SIDE_B.name,
      text: "we are both rewriting lib/shared.js",
      rows: [TREE("once-a"), TREE("once-b")],
      queues: [],
      liveAgents: [],
      at: "2027-01-01T12:00:00.000Z",
    });
    assert.equal(said.saved, true);
    const noteKey = said.record.key;
    const asRead = book.forTree(SIDE_A.path).find((v) => v.key === noteKey);
    assert.ok(asRead, "the note is on the reporting tree's row");
    assert.equal(asRead.notes.length, 1);
    assert.equal(asRead.notes[0].text, "we are both rewriting lib/shared.js");
    assert.equal(asRead.other.name, "once-b", "the note resolved its counterpart to a tree");
    const calls = seen.calls;

    const gone = book.forget(noteKey);
    assert.equal(gone.ok, true);
    assert.equal(book.forTree(SIDE_A.path).some((v) => v.key === noteKey), false, "the reader read it, so it is gone");
    assert.equal(seen.calls, calls + 1, "and the drop is one more settle, not a stale view");
  });
});

// ---- the version line is measured once, not once per row ------------------------------------------------------
test("a version-only pair is measured against the manifests once per generation, not once per row", () => {
  // The four files the rule reads: main's manifest and each tree's, all carriers, so the settle has real disk work.
  const projectRoot = `${ROOT.replace(/\\/g, "/")}/${PROJECT}`;
  mkdirSync(projectRoot, { recursive: true });
  const versionPair = {
    key: pairKey(TREE("once-c"), TREE("once-d")),
    project: PROJECT,
    a: sideOf(TREE("once-c", { head: "c".repeat(40) })),
    b: sideOf(TREE("once-d", { head: "d".repeat(40) })),
    files: ["package.json"],
    relations: [{ kind: "shared-file", files: ["package.json"] }],
  };
  writeFileSync(path.join(projectRoot, "package.json"), `${JSON.stringify({ name: PROJECT, version: "1.2.0" }, null, 2)}\n`, "utf8");
  for (const [name, version] of [["once-c", "1.0.0"], ["once-d", "1.0.1"]]) {
    mkdirSync(path.join(projectRoot, ".worktrees", name), { recursive: true });
    writeFileSync(path.join(projectRoot, ".worktrees", name, "package.json"), `${JSON.stringify({ name: PROJECT, version }, null, 2)}\n`, "utf8");
  }
  const file = path.join(tempDir(), "collisions.json");
  const writer = new CollisionBook({ file, now: () => NOW });
  writer.upsertDetected({ ...versionPair }, NOW);
  writer.escalate(versionPair.key, { at: NOW, why: "no-stand-down" });
  writer.save();

  counted((seen) => {
    const book = new CollisionBook({ file, now: () => NOW });
    const first = book.forTree(versionPair.a.path);
    assert.equal(first.length, 1);
    // BOTH TREES ARE BEHIND MAIN'S 1.2.0, so the land step already settled this line: a verdict, not a question.
    assert.equal(first[0].state, "absent");
    assert.equal(first[0].absent.how, "behind-main");
    assert.equal(first[0].waiting, false);
    const calls = seen.calls;
    // The board walks past this row 200 times: the manifests are read once, not 200 times.
    for (let i = 0; i < 200; i += 1) book.forTree(versionPair.a.path);
    assert.equal(seen.calls, calls, "the measured answer is the generation's, not each read's");

    // THE READING FOLLOWS THE BOOK, and this is the trade the row makes explicit: a manifest changed on disk is
    // re-measured when the SWEEP next writes this pair (the ten-second pass that produced the reading), not on the
    // next row read. A write is what starts the generation.
    writeFileSync(path.join(projectRoot, ".worktrees", "once-c", "package.json"), `${JSON.stringify({ name: PROJECT, version: "1.3.0" }, null, 2)}\n`, "utf8");
    assert.equal(book.forTree(versionPair.a.path)[0].state, "absent", "a disk change alone does not re-measure mid-generation");
    book.rememberVersionCheck(versionPair.key, { ok: true, versionOnly: false, files: [], versions: { a: "1.3.0", b: "1.0.1" } }, NOW);
    const after = book.forTree(versionPair.a.path)[0];
    assert.equal(after.versionCheck.ok, true, "the sweep's write is the reading the row sees");
    assert.notEqual(after.absent, null, "the absence verdict stays until a rule says otherwise");
  });
});
