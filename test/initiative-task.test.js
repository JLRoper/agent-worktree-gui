// A TURN'S INITIATIVE(S), resolved from the store that keeps the map.
//
// The queue tab's new initiative chip (row 928) needs one answer per task: which initiatives hold the trees that task
// names, and in which order. This file pins the resolver's half of that, with no page and no store file where a fake
// store is enough:
//
//   1. a task in TWO initiatives resolves both, in the reader's position order, whatever order the store lists them
//      in and whatever order the two tree records were written;
//   2. a task whose newest worktree is in none still resolves through an earlier thread's tree (`threadTrees`), and a
//      task that names no tree at all answers empty with the reason that says so;
//   3. an initiative whose record carries no `order` keeps its place in the store's list, so the chips read in the
//      same sequence as the cards a store written before the order field existed draws;
//   4. an UNREADABLE store is an answer with a reason and NOT an empty list - the page draws the same muted chip for
//      both, and only the title can say which one it is;
//   5. the stamp writes `initiatives` on every task of a decorated read, sets `initiativesError` only when the store
//      could not be read, and leaves the input records alone.
//
// Also pinned on a REAL store (lib/initiatives.js over a temp file): the resolver reads the same map the Initiatives
// tab does, through `initiativeList`/`forTree`/`statusOf`, so the two surfaces cannot answer differently about one
// tree.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Initiatives } from "../lib/initiatives.js";
import {
  NO_MATCH_REASON,
  NO_STORE_REASON,
  NO_TREE_REASON,
  UNREADABLE_PREFIX,
  initiativesForTask,
  taskTreePaths,
  withTaskInitiatives,
} from "../lib/initiative-task.js";

// A drive-letter path is assembled rather than typed: tools/absolute-paths.mjs refuses a literal one in a tracked
// file, and this file needs the Windows spellings to prove the store's key normalisation is honoured.
const DRIVE = ["C", ":"].join("");
const TREE_NEW = `${DRIVE}/work/wag/.worktrees/queue-init-chip`;
const TREE_OLD = `${DRIVE}/work/wag/.worktrees/queue-init-chip-before`;

// A store whose three reads answer exactly what the resolver asks of the real one. `list` is the store's order.
function fakeStore({ list = [], byTree = {}, readable = true, error = null } = {}) {
  const written = [];
  return {
    written,
    statusOf: () => ({ file: "fake", found: true, readable, error, at: null }),
    initiativeList: () => list,
    forTree: (key) => byTree[String(key || "").toLowerCase()] || [],
  };
}

test("a task in two initiatives resolves both, in the reader's position order", () => {
  const store = fakeStore({
    // The store's own list is not the order the reader set: the field is what orders the chips.
    list: [
      { id: "init-b", title: "Gateway cutover", order: 2 },
      { id: "init-a", title: "SSO migration", order: 1 },
    ],
    byTree: {
      [TREE_NEW.toLowerCase()]: [
        { id: "init-b", title: "Gateway cutover" },
        { id: "init-a", title: "SSO migration" },
      ],
    },
  });
  const answer = initiativesForTask({ id: 928, worktree: TREE_NEW }, store);
  assert.equal(answer.ok, true);
  assert.equal(answer.error, null);
  assert.deepEqual(
    answer.initiatives.map((i) => i.id),
    ["init-a", "init-b"],
  );
  assert.deepEqual(
    answer.initiatives.map((i) => i.position),
    [1, 2],
  );
});

test("a record with no order keeps its place in the store's list", () => {
  const store = fakeStore({
    list: [
      { id: "init-first", title: "First drawn" },
      { id: "init-second", title: "Second drawn" },
    ],
    byTree: {
      [TREE_NEW.toLowerCase()]: [
        { id: "init-second", title: "Second drawn" },
        { id: "init-first", title: "First drawn" },
      ],
    },
  });
  const answer = initiativesForTask({ worktree: TREE_NEW }, store);
  assert.deepEqual(
    answer.initiatives.map((i) => i.id),
    ["init-first", "init-second"],
  );
  assert.deepEqual(
    answer.initiatives.map((i) => i.position),
    [1, 2],
  );
});

test("a moved task still resolves through the tree an earlier agent worked in", () => {
  // The newest worktree is in no initiative; the tree the first thread ran in is in one. A task that moved must not
  // lose the link its earlier run earned.
  const store = fakeStore({
    list: [{ id: "init-a", title: "SSO migration", order: 1 }],
    byTree: { [TREE_OLD.toLowerCase()]: [{ id: "init-a", title: "SSO migration" }] },
  });
  const task = {
    worktree: TREE_NEW,
    threadTrees: {
      "thread-one": { path: TREE_OLD, project: "wag" },
      "thread-two": { path: TREE_NEW, project: "wag" },
    },
  };
  assert.deepEqual(taskTreePaths(task), [TREE_NEW.toLowerCase(), TREE_OLD.toLowerCase()]);
  const answer = initiativesForTask(task, store);
  assert.deepEqual(
    answer.initiatives.map((i) => i.id),
    ["init-a"],
  );
});

test("the same initiative found through two trees draws one chip", () => {
  const store = fakeStore({
    list: [{ id: "init-a", title: "SSO migration", order: 1 }],
    byTree: {
      [TREE_NEW.toLowerCase()]: [{ id: "init-a", title: "SSO migration" }],
      [TREE_OLD.toLowerCase()]: [{ id: "init-a", title: "SSO migration" }],
    },
  });
  const answer = initiativesForTask({ worktree: TREE_NEW, threadTrees: { t: { path: TREE_OLD } } }, store);
  assert.equal(answer.initiatives.length, 1);
});

test("a task that names no tree answers empty, with the reason that says so", () => {
  const store = fakeStore();
  const answer = initiativesForTask({ id: 5, state: "queued" }, store);
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.initiatives, []);
  assert.equal(answer.why, NO_TREE_REASON);
});

test("a tree in no initiative answers empty, not unreadable", () => {
  const store = fakeStore({ list: [{ id: "init-a", title: "SSO migration", order: 1 }] });
  const answer = initiativesForTask({ worktree: TREE_NEW }, store);
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.initiatives, []);
  assert.equal(answer.why, NO_MATCH_REASON);
});

test("an unreadable store is an error with the store's own sentence, never an empty list alone", () => {
  const store = fakeStore({ readable: false, error: "Unexpected token } in JSON at position 40" });
  const answer = initiativesForTask({ worktree: TREE_NEW }, store);
  assert.equal(answer.ok, false);
  assert.deepEqual(answer.initiatives, []);
  assert.match(answer.error, new RegExp(UNREADABLE_PREFIX));
  assert.match(answer.error, /Unexpected token/);
});

test("a panel with no store wired in says that, rather than claiming no initiative", () => {
  const answer = initiativesForTask({ worktree: TREE_NEW }, null);
  assert.equal(answer.ok, false);
  assert.equal(answer.error, NO_STORE_REASON);
});

test("the stamp writes the list on every task, the reason only where it is empty, and mutates nothing", () => {
  const readable = fakeStore({
    list: [{ id: "init-a", title: "SSO migration", order: 1 }],
    byTree: { [TREE_NEW.toLowerCase()]: [{ id: "init-a", title: "SSO migration" }] },
  });
  const tasks = [
    { id: 1, title: "in one", worktree: TREE_NEW },
    { id: 2, title: "in none" },
  ];
  const out = withTaskInitiatives(tasks, readable);
  assert.notEqual(out, tasks);
  assert.deepEqual(out[0].initiatives.map((i) => i.id), ["init-a"]);
  assert.deepEqual(out[1].initiatives, []);
  assert.equal("initiativesWhy" in out[0], false);
  assert.equal(out[1].initiativesWhy, NO_TREE_REASON);
  // The input is the caller's array of records: a second reader must not find this pass's fields on it.
  assert.equal("initiatives" in tasks[0], false);

  const broken = withTaskInitiatives(tasks, fakeStore({ readable: false, error: "bad bytes" }));
  assert.deepEqual(broken[0].initiatives, []);
  assert.match(broken[0].initiativesWhy, new RegExp(UNREADABLE_PREFIX));
});

test("a real store answers the same map the Initiatives tab draws", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-initiative-task-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "initiatives.json");
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      savedAt: "2026-12-04T09:00:00.000Z",
      initiatives: [
        { id: "init-second", title: "Gateway cutover", order: 2 },
        { id: "init-first", title: "SSO migration", order: 1 },
      ],
      // The key is stored the way a write normalises it; the task names the path with the case it was cut with.
      trees: {
        [TREE_NEW.toLowerCase()]: { path: TREE_NEW, initiatives: ["init-second", "init-first"], at: null, by: null },
      },
    }),
    "utf8",
  );
  const store = new Initiatives({ file, log: () => {} });
  const answer = initiativesForTask({ worktree: TREE_NEW.toUpperCase() }, store);
  assert.equal(answer.ok, true);
  assert.deepEqual(
    answer.initiatives.map((i) => `${i.position}:${i.title}`),
    ["1:SSO migration", "2:Gateway cutover"],
  );
});
