// THE NOTICE'S CLOSE (queue row 1668).
//
// A collision notice is a DECISION CARD, not work: lib/collision-flow.js files one per assistant per pair with
// `notice: true`, the queue counts a closed one apart from landed work, and a settled pair files none. What was
// missing was the CLOSE: a notice already filed stayed queued until a person or an assistant swept it, so eleven stale
// notices sat in one assistant's queue on 2026-12-30 and the digest read "17 queued" where six rows were work.
//
// This file drives the real flow, not a stub: `sweepCollisions` detects the pair, files through the same
// `filingKeyFor` + `addTask` writes the panel performs, and closes through `editTask` + `setTaskState` - the two writes
// server.js `closeCollisionNotice` makes. The cases:
//
//   1. a live pair files one notice per owning queue, and when BOTH SIDES settle the notice closes itself with the
//      settled rows in its reason, as a CLOSED NOTICE and never as landed work;
//   2. a notice whose pair is STILL LIVE is refused: it stays open, and the refusal names the live side. This is the
//      hazard the close path exists not to cause - a closed notice is a stand-down, so closing a live pair would
//      silence the lane guard for a pair still colliding;
//   3. a notice naming a worktree that is gone has its TEXT CORRECTED at close (each removed path marked), instead of
//      keeping prose that says a directory is live when it is not;
//   4. a SECOND PASS closes nothing new - the sweep runs every ten seconds, and a re-close would rewrite a row with the
//      same sentence forever;
//   5. a pair that collides AGAIN after its notice closed gets a NEW notice: the closed row keeps its filing key, and
//      reusing it would stand the live pair down on the next sweep.
import test from "node:test";
import assert from "node:assert/strict";

import { CollisionBook, filingKey, owningTaskFor, taskOpen } from "../lib/collisions.js";
import { filingKeyFor, noticeCloseDetail, noticeCloseReason, noticeSettlement, queueRowsFor, sweepCollisions } from "../lib/collision-flow.js";
import { addTask, editTask, queueCounts, setTaskState } from "../lib/assistant/queue.js";

const PROJECT = "agent-worktree-gui";
const WORKTREES = `/repos/${PROJECT}/.worktrees`;
const START = Date.parse("2026-12-30T15:00:00.000Z");

const tree = (name, over = {}) => ({
  project: PROJECT,
  path: `${WORKTREES}/${name}`,
  name,
  branch: `wtgui/${name}`,
  parent: "main",
  live: true,
  head: `${name}`.padEnd(40, "0"),
  dirtyFiles: [{ code: "M", path: "lib/shared.js" }],
  untrackedFiles: [],
  commitFiles: [],
  ...over,
});

// TWO LIVE TREES THAT COLLIDE, each with its own WORK row (never the notice: `owningTaskFor` skips the panel's own
// filing by its carried key), and the two queue writes the panel performs, against lists in memory.
function fixture({ one = "assistant-1", two = "assistant-1" } = {}) {
  const rows = [tree("close-one"), tree("close-two")];
  const owners = { one, two };
  const queues = new Map();
  const tasksIn = (id) => {
    if (!queues.has(id)) queues.set(id, []);
    return queues.get(id);
  };
  let nextId = 1;
  const file = (assistantId, payload, opts = {}) => {
    const out = addTask(tasksIn(assistantId), payload, { nextId, by: opts.by || "reader", carriedKey: opts.carriedKey || null, notice: opts.notice === true });
    queues.set(assistantId, out.tasks);
    nextId = out.nextId;
    return out.task;
  };
  const work = {
    one: file(owners.one, { title: "land close-one", worktree: rows[0].path, files: ["lib/shared.js"] }),
    two: file(owners.two, { title: "land close-two", worktree: rows[1].path, files: ["lib/shared.js"] }),
  };
  const closeWork = (which, state = "done") => {
    const task = work[which];
    const moved = setTaskState(tasksIn(owners[which]), task.id, state, { by: "reader", at: new Date("2026-12-30T15:05:00.000Z") });
    queues.set(owners[which], moved.tasks);
  };
  const queuesList = () => [...queues.entries()].map(([assistantId, tasks]) => ({ assistantId, assistant: assistantId, tasks }));
  const ownerOf = (side) => owners[side?.name === rows[1].name ? "two" : "one"];
  const deps = () => ({
    rows,
    ownerOf,
    nameOf: (id) => id,
    taskFor: (row) => owningTaskFor(row?.path, queuesList()),
    tasksFor: (id) => tasksIn(id),
    // THE FILING server.js `fileCollisionRow` performs: the pair's key, moved on when the row carrying it is closed.
    fileQueue: (payload) => {
      const key = filingKeyFor("collision", payload.pairKey, payload.assistantId, tasksIn(payload.assistantId).map((t) => ({ carriedKey: t.carriedKey, open: taskOpen(t.state) })));
      const task = file(
        payload.assistantId,
        { title: payload.title, detail: payload.detail, files: payload.files, project: payload.project, worktree: payload.worktree },
        { by: "panel", carriedKey: key, notice: payload.notice === true },
      );
      return { taskId: task.id };
    },
    // THE CLOSE server.js `closeCollisionNotice` performs: the corrected text first (only when the sweep built one),
    // then the state write with the settle sentence.
    closeQueue: (payload) => {
      if (typeof payload.detail === "string" && payload.detail.trim()) {
        const edited = editTask(tasksIn(payload.assistantId), payload.taskId, { detail: payload.detail, reason: payload.reason });
        if (edited) queues.set(payload.assistantId, edited.tasks);
      }
      const closed = setTaskState(tasksIn(payload.assistantId), payload.taskId, "done", { by: "panel", reason: payload.reason });
      if (!closed) return { error: `no #${payload.taskId} in ${payload.assistantId}` };
      queues.set(payload.assistantId, closed.tasks);
      return { ok: true, taskId: closed.task.id };
    },
    // THE ABSENCE PROBE. Neither tree is on this fixture's disk unless a case says so.
    treeExists: () => true,
    treeRegistered: () => true,
  });
  return { rows, owners, tasksIn, work, closeWork, deps, queuesList };
}

// The notices this fixture's queues hold, open or closed: the rows the close path is about.
const noticesIn = (tasks = []) => tasks.filter((t) => t.notice === true);

test("a live pair files one notice per queue, and both settling closes it as a NOTICE", async () => {
  const f = fixture({ one: "assistant-1", two: "assistant-2" });
  const book = new CollisionBook({});
  const first = await sweepCollisions({ ...f.deps(), book, now: START });
  assert.equal(first.pairs, 1, "the fixture is one pair");
  assert.deepEqual(first.filed.map((x) => x.assistantId).sort(), ["assistant-1", "assistant-2"], "one notice into each owning queue");
  assert.deepEqual(first.noticeClosed, [], "nothing closes on the sweep that files");
  for (const id of ["assistant-1", "assistant-2"]) {
    const notices = noticesIn(f.tasksIn(id));
    assert.equal(notices.length, 1, `${id} holds exactly one notice`);
    assert.equal(notices[0].state, "queued");
    assert.match(notices[0].detail, /Your side:/, "the notice names both trees in its own words");
  }

  // BOTH SIDES SETTLE: the work rows close the way a finished task does.
  f.closeWork("one");
  f.closeWork("two");
  const second = await sweepCollisions({ ...f.deps(), book, now: START + 10_000 });
  assert.equal(second.noticeClosed.length, 2, "both notices closed on the pass that saw both rows settle");
  const closedOne = second.noticeClosed.find((c) => c.assistantId === "assistant-1");
  assert.equal(closedOne.kind, "rows-closed", "the evidence is the rows that closed, not a guess");
  assert.match(closedOne.reason, /^The pair settled: /);
  assert.match(closedOne.reason, new RegExp(`task #${f.work.one.id} .* is done`), "the sentence names the row that closed");
  assert.match(closedOne.reason, new RegExp(`task #${f.work.two.id} .* is done`), "and the other side's");
  assert.match(closedOne.reason, /Closed automatically by the collision sweep; this row is a notice, never landed work\./);

  for (const id of ["assistant-1", "assistant-2"]) {
    const notices = noticesIn(f.tasksIn(id));
    assert.equal(notices.length, 1, "the close rewrote the row it was filed as; it did not file a second");
    assert.equal(notices[0].state, "done");
    assert.equal(notices[0].doneBy, "panel");
    assert.equal(notices[0].notice, true, "the row still knows what it was");
    assert.match(notices[0].reason, /^The pair settled: /);
  }
  // ... AND COUNTED AS A CLOSED NOTICE, NEVER AS LANDED WORK. Each queue holds one closed notice and two done rows:
  // its own work row and ... exactly one, so a done count of 2 is the two work rows and the notice is apart from them.
  for (const id of ["assistant-1", "assistant-2"]) {
    const counts = queueCounts(f.tasksIn(id));
    assert.equal(counts.notice, 1, `${id}: the closed notice is counted in notice`);
    assert.equal(counts.done, 1, `${id}: and only the work row is counted as done`);
  }
});

test("a notice whose pair is STILL LIVE is refused, and it stays open", async () => {
  const f = fixture({ one: "assistant-2", two: "assistant-2" });
  const book = new CollisionBook({});
  const first = await sweepCollisions({ ...f.deps(), book, now: START });
  assert.equal(first.filed.length, 1, "one assistant owns both trees, so one row names both");
  const [notice] = noticesIn(f.tasksIn("assistant-2"));
  assert.equal(notice.state, "queued");

  // BOTH TREES LIVE AND BOTH ROWS OPEN: the pair is still colliding, so a close would silence the lane guard.
  const second = await sweepCollisions({ ...f.deps(), book, now: START + 10_000 });
  assert.deepEqual(second.noticeClosed, [], "nothing closed: the pair is still live");
  const held = second.noticeHeld.find((h) => h.taskId === notice.id);
  assert.ok(held, "the refusal is reported, not silent");
  assert.match(held.why, /still live: /);
  assert.match(held.why, new RegExp(`task #${f.work.one.id}`), "and it names the live side's own row");
  const after = f.tasksIn("assistant-2").find((t) => Number(t.id) === Number(notice.id));
  assert.equal(after.state, "queued", "the notice is still open");
  assert.equal(after.reason, "", "and it carries no close sentence it did not earn");

  // ONE SIDE SETTLES AND THE OTHER IS STILL LIVE: still refused. Half a pair is not a settle.
  f.closeWork("one");
  const third = await sweepCollisions({ ...f.deps(), book, now: START + 20_000 });
  assert.deepEqual(third.noticeClosed, [], "one settled side does not close the notice");
  assert.match(third.noticeHeld.find((h) => h.taskId === notice.id)?.why || "", /still live: /);

  // BOTH SETTLE: now it closes, and the row that closed is the sentence.
  f.closeWork("two");
  const fourth = await sweepCollisions({ ...f.deps(), book, now: START + 30_000 });
  assert.equal(fourth.noticeClosed.length, 1, "the pair is settled now, so the notice closes");
  assert.equal(f.tasksIn("assistant-2").find((t) => Number(t.id) === Number(notice.id)).state, "done");
});

test("a notice naming a worktree that is gone has its text corrected at close", async () => {
  const f = fixture({ one: "assistant-1", two: "assistant-1" });
  const book = new CollisionBook({});
  await sweepCollisions({ ...f.deps(), book, now: START });
  const [notice] = noticesIn(f.tasksIn("assistant-1"));
  assert.ok(notice.detail.includes(f.rows[0].path), "the filed notice names the worktree by its path");
  f.closeWork("one");
  f.closeWork("two");

  // THE TREES ARE GONE. The disk and git both say so; the record still names their paths.
  const gone = await sweepCollisions({ ...f.deps(), book, now: START + 10_000, treeExists: () => false, treeRegistered: () => false });
  assert.equal(gone.noticeClosed.length, 1, "the pair whose trees are gone is settled, so its notice closes");
  const closed = gone.noticeClosed[0];
  // The book may have already written the ABSENCE verdict for the pair (step 3b, on the record the reader was shown);
  // either reading is the same evidence - the trees are not there - and both name it in the sentence.
  assert.ok(["absent", "trees-gone"].includes(closed.kind), `the evidence is the absence of the trees, not a guess (got ${closed.kind})`);
  assert.match(closed.reason, /gone|not a registered worktree/, "and the sentence says which evidence it closes on");
  assert.equal(closed.corrected, true, "the text was rewritten at close");
  const row = f.tasksIn("assistant-1").find((t) => Number(t.id) === Number(notice.id));
  assert.equal(row.state, "done");
  for (const path of [f.rows[0].path, f.rows[1].path]) {
    assert.match(row.detail, new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(worktree removed\\)`), `the closed text marks ${path} as removed`);
  }
  assert.match(row.detail, /^The pair settled: /, "the close sentence leads, so the field cannot clip it away");
  assert.equal(f.tasksIn("assistant-1").filter((t) => t.notice === true).length, 1, "the correction rewrote the row, it did not add one");
});

test("a second pass closes nothing new", async () => {
  const f = fixture({ one: "assistant-1", two: "assistant-1" });
  const book = new CollisionBook({});
  await sweepCollisions({ ...f.deps(), book, now: START });
  f.closeWork("one");
  f.closeWork("two");
  const closing = await sweepCollisions({ ...f.deps(), book, now: START + 10_000 });
  assert.equal(closing.noticeClosed.length, 1, "the first pass closes it");
  const afterFirst = f.tasksIn("assistant-1").find((t) => t.notice === true);
  const stamp = afterFirst.doneAt;
  const again = await sweepCollisions({ ...f.deps(), book, now: START + 20_000 });
  assert.deepEqual(again.noticeClosed, [], "the second pass closes nothing");
  const afterSecond = f.tasksIn("assistant-1").find((t) => t.notice === true);
  assert.equal(afterSecond.state, "done");
  assert.equal(afterSecond.doneAt, stamp, "and it does not rewrite the row's clock");
  assert.equal(afterSecond.reason, afterFirst.reason, "or its sentence");
});

test("a pair that collides AGAIN after its notice closed gets a NEW notice, not the closed one", async () => {
  const f = fixture({ one: "assistant-2", two: "assistant-2" });
  const book = new CollisionBook({});
  await sweepCollisions({ ...f.deps(), book, now: START });
  f.closeWork("one");
  f.closeWork("two");
  const closing = await sweepCollisions({ ...f.deps(), book, now: START + 10_000 });
  assert.equal(closing.noticeClosed.length, 1);
  const [first] = noticesIn(f.tasksIn("assistant-2"));
  assert.equal(first.state, "done");

  // THE WORK COMES BACK in both trees: two new open rows, and the pair is detected afresh on a book that never saw it.
  for (const which of ["one", "two"]) {
    const task = f.work[which];
    const moved = setTaskState(f.tasksIn(f.owners[which]), task.id, "queued", { by: "reader", at: new Date("2026-12-30T15:10:00.000Z") });
    f.tasksIn(f.owners[which]).splice(0, f.tasksIn(f.owners[which]).length, ...moved.tasks);
  }
  const fresh = new CollisionBook({});
  const again = await sweepCollisions({ ...f.deps(), book: fresh, now: START + 20_000 });
  assert.equal(again.filed.length, 1, "the live pair is filed again");
  const second = f.tasksIn("assistant-2").find((t) => t.id === again.filed[0].taskId);
  assert.equal(second.notice, true, "as a notice");
  assert.equal(second.state, "queued", "and it is OPEN, so the pair is not stood down by a closed row");
  assert.equal(second.carriedKey, `${filingKey("collision", filingKeyOf(fresh), "assistant-2")}:2`, "the key moves past the closed row");
  assert.notEqual(second.id, first.id, "a second row, not the closed one");
  assert.deepEqual(again.stoodDown, [], "and no side was stood down by the answered notice");
});

// The pair key the fresh book recorded, read back from the record it wrote: the fixture does not invent one, because
// the key is the detector's answer (path order, tree tags) and a guessed key would test nothing.
function filingKeyOf(book) {
  const [rec] = book.all().filter((r) => r.source === "detected");
  return rec?.key || "";
}

test("noticeSettlement reads the evidence, and never calls an open side settled", () => {
  const rec = {
    key: "pair",
    a: { path: `${WORKTREES}/one`, name: "one", task: { id: 1, name: "land one", state: "queued", open: true } },
    b: { path: `${WORKTREES}/two`, name: "two", task: { id: 2, name: "land two", state: "running", open: true } },
  };
  const open = noticeSettlement(rec);
  assert.equal(open.settled, false, "two open rows are not a settle");
  assert.match(open.why, /still live: one \(task #1 queued\), two \(task #2 running\)/);

  // A side with NO row and a tree still here is unknown, not finished: the close refuses rather than guesses.
  const unknown = noticeSettlement({ ...rec, b: { path: `${WORKTREES}/two`, name: "two" } });
  assert.equal(unknown.settled, false);
  assert.match(unknown.why, /two \(no queue row, and its tree is still here\)/);

  // Both rows closed: rows-closed, and the sentence names both.
  const shut = noticeSettlement({ ...rec, a: { ...rec.a, task: { id: 1, name: "land one", state: "done", open: false } }, b: { ...rec.b, task: { id: 2, name: "land two", state: "parked", open: false } } });
  assert.equal(shut.settled, true);
  assert.equal(shut.kind, "rows-closed");
  assert.equal(shut.reason, "task #1 (land one) is done; task #2 (land two) is parked");

  // Both trees gone: trees-gone, and both paths are named for the text correction.
  const gone = noticeSettlement(rec, { treeGone: (tree) => ({ gone: true, why: `${tree.name} is gone from disk` }) });
  assert.equal(gone.settled, true);
  assert.equal(gone.kind, "trees-gone");
  assert.deepEqual(gone.gonePaths.sort(), [`${WORKTREES}/one`, `${WORKTREES}/two`].sort());

  // A landing is the whole pair's settle, and the commit is the sentence.
  const landed = noticeSettlement({ ...rec, superseded: { side: "a", short: "abc123def456", main: "main", landedAt: "2026-12-30T15:09:00.000Z" } });
  assert.equal(landed.settled, true);
  assert.equal(landed.kind, "landed");
  assert.match(landed.reason, /one landed into main as commit abc123def456/);

  // A record that names no tree is not closable.
  assert.equal(noticeSettlement({ key: "x" }).settled, false);
});

test("noticeCloseReason and noticeCloseDetail say what they close on", () => {
  const reason = noticeCloseReason({ reason: "its two rows are done" });
  assert.equal(reason, "The pair settled: its two rows are done. Closed automatically by the collision sweep; this row is a notice, never landed work.");
  assert.equal(noticeCloseDetail({ detail: "your side: /a/b", gone: [], reason }), null, "nothing gone, nothing to correct");
  const corrected = noticeCloseDetail({ detail: "your side: /a/b and /a/c", gone: ["/a/b"], reason });
  assert.match(corrected, /^The pair settled: /, "the close sentence leads");
  assert.match(corrected, /\/a\/b \(worktree removed\)/, "the gone path is marked");
  assert.match(corrected, /and \/a\/c$/, "and the live one is untouched");
});

test("filingKeyFor moves past a closed row and keeps the open one", () => {
  const base = filingKey("collision", "path:a|path:b", "assistant-1");
  assert.equal(filingKeyFor("collision", "path:a|path:b", "assistant-1", []), base, "no row carries it: the pair's own key");
  assert.equal(filingKeyFor("collision", "path:a|path:b", "assistant-1", [{ carriedKey: base, open: true }]), base, "an OPEN row is found, not duplicated");
  assert.equal(filingKeyFor("collision", "path:a|path:b", "assistant-1", [{ carriedKey: base, open: false }]), `${base}:2`, "a closed row's key is spent");
  assert.equal(
    filingKeyFor("collision", "path:a|path:b", "assistant-1", [{ carriedKey: base, open: false }, { carriedKey: `${base}:2`, open: false }]),
    `${base}:3`,
    "and so is the one after it",
  );
  // The notice reading is by PREFIX, so every moved key is still a notice (lib/assistant/queue.js `isNotice`).
  assert.match(`${base}:2`, /^collision:/);
  // A pair nobody filed for answers exactly the key it always did: no row is rewritten by this.
  const [payload] = queueRowsFor({ key: "path:a|path:b", a: { path: "/repos/a", name: "a", branch: "a" }, b: { path: "/repos/b", name: "b", branch: "b" }, files: ["lib/shared.js"] }, { ownerOf: () => "assistant-1", nameOf: (id) => id, project: PROJECT });
  assert.equal(payload.pairKey, "path:a|path:b");
  assert.equal(payload.notice, true);
});
