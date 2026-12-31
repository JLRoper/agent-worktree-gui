// The queue read's TREE QUESTION, cut down to the rows a reader can see (queue row 1174).
//
// The defect: one list read of every assistant's queue asked the disk "is this tree still there" once per row that names
// a tree, DONE rows included - 316 stats on the reader's own store, twice over because `queueView` decorates the tab's
// rows and the digest's rows in the same answer. The pane draws every open row and the newest twenty finished ones, so
// that is what a read asks about; everything else is answered from what this process already read for its path, and a
// path nothing has looked at carries NO flag - which is what an absent flag has always meant here ("not looked"), never
// "gone".
//
// Three facts are pinned: the window is the pane's own (QUEUE_FIRST in public/board/queue-row.js, a page constant the
// server cannot import), a gone tree on a drawn row still reads `worktreeGone`, and one read asks each path at most once
// per TTL what a second read inside it costs nothing.
import assert from "node:assert/strict";
import test from "node:test";
import { TREE_READ_WINDOW, decorateTasks } from "../lib/assistant/queue-read.js";
import { TREE_READ_TTL_MS, createTreeChecker } from "../lib/tree-exists.js";
import { readSource } from "../tools/panel-testkit.mjs";

const row = (id, state, worktree) => ({ id, title: `task ${id}`, state, worktree, files: [], threads: [] });

// 4 open rows and 30 finished ones, each on its own tree: the shape the reader's store has (200 rows a queue, most of
// them finished). Ids are handed out in order, so the newest twenty finished rows are 35..54.
const OPEN = ["queued", "running", "parked", "ready"].map((state, i) => row(i + 1, state, `/trees/open-${i + 1}`));
const DONE = Array.from({ length: 30 }, (_, i) => row(25 + i, "done", `/trees/done-${25 + i}`));
const TASKS = [...OPEN, ...DONE];
const NEWEST_TWENTY = DONE.map((t) => t.id).sort((a, b) => b - a).slice(0, TREE_READ_WINDOW);

test("the server's window is the pane's own: QUEUE_FIRST from public/board/queue-row.js", () => {
  const client = readSource("public/board/queue-row.js");
  const said = /const QUEUE_FIRST = (\d+);/.exec(client);
  assert.ok(said, "public/board/queue-row.js still declares QUEUE_FIRST as a literal");
  assert.equal(TREE_READ_WINDOW, Number(said[1]), "the rows a read looks at are the rows the pane draws on open");
});

test("a read asks the disk about every open row and only the pane's finished window", () => {
  const asked = [];
  decorateTasks(TASKS, {
    treeExists: (path) => {
      asked.push(path);
      return true;
    },
  });
  const paths = asked.slice().sort();
  const want = [...OPEN.map((t) => t.worktree), ...NEWEST_TWENTY.map((id) => `/trees/done-${id}`)].sort();
  assert.deepEqual(paths, want, "four open rows plus the newest twenty finished rows, and not one of the ten older ones");
  assert.equal(asked.length, OPEN.length + TREE_READ_WINDOW);
});

test("a gone tree on a drawn row still reads worktreeGone, and an unlooked finished row claims nothing", () => {
  // The very newest finished row and the parked row are both gone; an older finished row is gone too, but nothing has
  // looked at it, so it carries no flag at all - absence is "not looked", which is what the card's own copy says.
  const gone = new Set(["/trees/open-3", "/trees/done-54", "/trees/done-30"]);
  const rows = decorateTasks(TASKS, { treeExists: (p) => !gone.has(p) });
  assert.equal(rows.find((t) => t.id === 3).worktreeGone, true, "the parked row's tree is gone and the row says so");
  assert.equal(rows.find((t) => t.id === 54).worktreeGone, true, "so is the newest finished row's - it is drawn on open");
  assert.equal(rows.find((t) => t.id === 30).worktreeGone, undefined, "a finished row outside the window carries no claim either way");
});

test("a row outside the window keeps the answer this process last read for its path, with no second stat", () => {
  // ONE checker for both reads, as the route and the sweep share one: the first read looks at everything (a caller may
  // ask for that with `treeWindow: Infinity`), the second only at the window. The older rows then carry the remembered
  // `gone` - truthfully, as of the read that looked - and the second read stat-ed nothing new for them.
  let stats = 0;
  const checker = createTreeChecker({
    ttlMs: TREE_READ_TTL_MS,
    exists: (p) => {
      stats += 1;
      return p !== "/trees/done-30";
    },
  });
  const wide = decorateTasks(TASKS, { treeExists: checker, treeWindow: Infinity });
  assert.equal(stats, TASKS.length, "a caller that asks about every row gets one stat per row");
  assert.equal(wide.find((t) => t.id === 30).worktreeGone, true);
  stats = 0;
  const window = decorateTasks(TASKS, { treeExists: checker });
  assert.equal(stats, 0, "the second read, inside the TTL, asks the disk nothing at all");
  assert.equal(window.find((t) => t.id === 30).worktreeGone, true, "and the row outside the window still reads gone");
  assert.equal(window.filter((t) => t.worktreeGone).length, wide.filter((t) => t.worktreeGone).length);
});

test("one read asks each path once per TTL, and asks again after it", () => {
  let at = 1_000_000;
  let stats = 0;
  const checker = createTreeChecker({
    ttlMs: 15_000,
    now: () => at,
    exists: () => {
      stats += 1;
      return true;
    },
  });
  // Two rows naming ONE tree is one question: the second answer comes from the cache.
  const twins = [row(1, "queued", "/trees/one"), row(2, "running", "/trees/one")];
  decorateTasks(twins, { treeExists: checker });
  assert.equal(stats, 1, "one path, one stat");
  const again = decorateTasks(TASKS, { treeExists: checker });
  assert.equal(again.find((t) => t.id === 1).worktreeGone, undefined, "a live tree carries no flag");
  assert.equal(stats, 1 + OPEN.length + TREE_READ_WINDOW, "the rest of the drawn rows, stat-ed once");
  at += 15_000;
  const before = stats;
  decorateTasks(TASKS, { treeExists: checker });
  assert.ok(stats > before, "past the TTL the drawn rows are read again - a deleted tree is reported within one TTL");
  const counts = checker.counts();
  assert.equal(counts.stats, stats);
  assert.ok(counts.hits >= 1, "and the asks it answered from the cache are counted");
});

test("a checker knows what it read, and answers no question it never looked at", () => {
  const checker = createTreeChecker({ exists: (p) => p === "/trees/here", now: () => 1 });
  assert.equal(checker.known("/trees/here"), undefined, "nothing is known before anything is looked at");
  assert.equal(checker("/trees/here"), true);
  assert.equal(checker("/trees/gone"), false);
  assert.equal(checker.known("/trees/gone"), false, "known() answers without asking the disk");
  assert.equal(checker.known("/trees/never"), undefined);
  assert.equal(checker.counts().stats, 2);
});

// A FINISHED ROW AND THE TREE IT RAN IN (queue row 1789). The binding is cleared when the directory is removed, and the
// card could not then tell "this landed in a tree that is gone" from "this ran in no tree at all": both drew nothing.
// The read stamps the two facts apart, from the row's own record, so the card draws a field and never stats a path.
test("a finished row is stamped with the tree its record names, or with the gap when nothing names one", () => {
  const tasks = [
    // the binding is gone, the walk still names the tree
    { id: 1, title: "landed, cleaned up", state: "done", worktree: null, files: [], threads: [], trees: [{ path: "/trees/one", branch: "b", at: "2026-12-31T01:00:00.000Z" }] },
    // the keyless cut: nothing on the record names a tree
    { id: 2, title: "ran nowhere", state: "done", worktree: null, files: [], threads: [] },
    // an open row is not asked: it has not run, so it owes nothing
    { id: 3, title: "not started", state: "queued", worktree: null, files: [], threads: [] },
    // a live binding is not restamped: the card's tree line already reads it
    { id: 4, title: "still in its tree", state: "done", worktree: "/trees/four", files: [], threads: [] },
  ];
  const out = decorateTasks(tasks, { treeExists: () => true });
  const byId = new Map(out.map((t) => [t.id, t]));
  assert.deepEqual(byId.get(1).treeRecorded, { path: "/trees/one", from: "trees" });
  assert.equal(byId.get(1).treeGap, undefined, "a recorded tree is not a gap");
  assert.equal(byId.get(2).treeGap, true, "the row that names nothing anywhere is the gap the wave cannot pin");
  assert.equal(byId.get(2).treeRecorded, undefined);
  assert.equal(byId.get(3).treeRecorded, undefined, "a queued row is not stamped");
  assert.equal(byId.get(3).treeGap, undefined);
  assert.equal(byId.get(4).treeRecorded, undefined, "a row that binds a live tree keeps its own line");
  assert.equal(byId.get(4).treeGap, undefined);
});
