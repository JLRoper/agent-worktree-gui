// THE POLL'S DELTA (queue row 1343). The stream has answered a write with a delta since row 1277, but the read the
// page makes on its own clock - /api/state - still answered the whole 4.4 MB board every tick, and the page's resync
// applied it whole. This file pins the three things that make a sequence number safe to hang a tick on:
//
//   1. a tick whose only change is one row costs that row's bytes, not the frame's;
//   2. a client whose baseline the server has forgotten gets a FULL frame, and can ask for one by name;
//   3. a delta never leaves a row on screen that the server no longer has, and never leaves one out that it does.
//
// The load-bearing test is the REPLAY one at the end: the sequence's frame and `snapshotDelta`'s frame for the same
// pair of states have to be the same bytes, because the page already applies that shape (public/settings.js
// applySnapshotDelta) and a second shape would be a second protocol.
import assert from "node:assert/strict";
import test from "node:test";

import { createStateRoutes, STATE_PATH } from "../routes/state.js";
import { createStateSequence, snapshotDelta, snapshotBaseline, snapshotRowPrints } from "../lib/snapshot-delta.js";

const row = (path, extra = {}) => ({
  path,
  branch: "main",
  name: path.split("/").pop(),
  sync: { ahead: 0, behind: 0 },
  todo: {
    total: 2,
    done: 0,
    items: [
      { id: 1, text: "a thing to do on this row", status: "todo", at: "2026-12-21T00:00:00.000Z", ageMs: 1000 },
      { id: 2, text: "another thing on the same row", status: "todo", at: "2026-12-21T00:10:00.000Z", ageMs: 500 },
    ],
  },
  ...extra,
});
const project = (name, rows) => ({ name, path: `/repos/${name}`, activityAt: "2026-12-21T05:00:00.000Z", worktrees: rows });
// A board big enough that a row is a small fraction of a frame: 30 projects of 10 rows, every row carrying a todo
// pair. Measured for this file: the frame is about 190 KB and one row about 1.4 KB.
function board() {
  const projects = [];
  for (let p = 0; p < 30; p += 1) {
    const rows = [];
    for (let r = 0; r < 10; r += 1) rows.push(row(`/repos/p${p}/wt${r}`));
    projects.push(project(`p${p}`, rows));
  }
  return {
    generatedAt: "2026-12-21T05:10:00.000Z",
    settings: { threads: 8 },
    stats: { rowEvents: 1200 },
    hosts: { projects: {} },
    treeList: { count: 300 },
    scanRoots: ["/repos"],
    projects,
    jobs: [{ id: "job_1", lines: [{ lid: 1, text: "hello" }] }],
    assistant: { thread: "t1" },
    approvals: [],
  };
}

/** The recorder routes/state.js is driven with: what status, what body. */
function recorder() {
  const out = { status: 0, body: "" };
  const res = {
    writeHead(status) {
      out.status = status;
    },
    end(body) {
      out.body = String(body);
    },
  };
  return { out, res };
}

/**
 * The composition root the route is handed, over one mutable state: `state.of` is the board, `seq` the sequence,
 * `fullBuilds` counts the frames that had to be stringified whole.
 */
function poll(initial) {
  const state = { of: initial };
  const sequence = createStateSequence();
  const out = { fullBuilds: 0, fullBytes: 0 };
  const fullText = () => {
    out.fullBuilds += 1;
    const text = JSON.stringify(state.of);
    out.fullBytes = text.length;
    return text;
  };
  const stateFrame = ({ since = null, full = false } = {}) => {
    const seq = sequence.observe(state.of);
    if (!full && Number.isFinite(since)) {
      const delta = sequence.since(since);
      if (delta) return JSON.stringify(delta);
    }
    // The full answer, stamped with the sequence of the state it was built from (server.js stateFrameText).
    const text = fullText();
    return `{"seq":${seq},${text.slice(1)}`;
  };
  const routes = createStateRoutes({
    snapshotText: fullText,
    boardText: () => '{"board":true}',
    sendJsonText: (res, status, body) => {
      res.writeHead(status);
      res.end(body);
    },
    fullReady: () => true,
    stateFrame,
  });
  const call = async (query = "") => {
    const r = recorder();
    const url = `${STATE_PATH}${query}`;
    assert.equal(await routes({ url }, r.res, STATE_PATH), true);
    assert.equal(r.out.status, 200);
    return r.out.body;
  };
  return { state, sequence, out, call };
}

// The page's own merge, in the smallest faithful form (public/settings.js applySnapshotDelta): panes replace, rows
// replace by path, jobs merge by id, dropped rows and projects leave, project fields merge.
function replay(prev, delta) {
  const next = { ...prev };
  for (const key of Object.keys(delta)) {
    if (["delta", "seq", "since", "generatedAt", "projects", "rows", "droppedRows", "droppedProjects", "jobs", "droppedJobs"].includes(key)) continue;
    next[key] = delta[key];
  }
  if (Array.isArray(delta.jobs) || Array.isArray(delta.droppedJobs)) {
    const byId = new Map((prev.jobs || []).map((j) => [j.id, j]));
    for (const id of delta.droppedJobs || []) byId.delete(id);
    for (const job of delta.jobs || []) byId.set(job.id, job);
    next.jobs = [...byId.values()];
  }
  const projects = (prev.projects || []).map((p) => ({ ...p, worktrees: [...(p.worktrees || [])] }));
  const byName = new Map(projects.map((p) => [p.name, p]));
  for (const name of delta.droppedProjects || []) byName.delete(name);
  for (const fields of delta.projects || []) {
    const { added, ...rest } = fields;
    const cur = byName.get(fields.name);
    if (cur) byName.set(fields.name, { ...cur, ...rest });
    else byName.set(fields.name, { ...rest, worktrees: [] });
  }
  for (const { project: name, row: fresh } of delta.rows || []) {
    const p = byName.get(name);
    assert.ok(p, `row for a project the delta never named: ${name}`);
    const at = p.worktrees.findIndex((w) => w.path === fresh.path);
    if (at === -1) p.worktrees.push(fresh);
    else p.worktrees[at] = fresh;
  }
  for (const { project: name, path } of delta.droppedRows || []) {
    const p = byName.get(name);
    if (!p) continue;
    p.worktrees = p.worktrees.filter((w) => w.path !== path);
  }
  next.projects = [...byName.values()];
  return next;
}

const clone = (value) => JSON.parse(JSON.stringify(value));

test("a tick whose only change is one row carries that row, not the frame", async () => {
  const p = poll(board());
  const first = await p.call();
  const frameBytes = first.length;
  assert.ok(frameBytes > 100000, `the fixture has to be frame sized to prove anything (it is ${frameBytes} bytes)`);
  assert.equal(p.out.fullBuilds, 1, "the first tick has no baseline, so it is the full frame");

  // One row, one field: a todo item finished. Everything else on the board is untouched.
  const changed = clone(p.state.of);
  changed.projects[7].worktrees[3].todo.items[0].status = "done";
  changed.projects[7].worktrees[3].todo.done = 1;
  changed.projects[7].worktrees[3].todo.total = 2;
  p.state.of = changed;

  const second = await p.call("?seq=1");
  assert.equal(p.out.fullBuilds, 1, "the second tick built no frame at all");
  assert.ok(second.length < frameBytes / 50, `a delta must be a fraction of the frame: ${second.length} against ${frameBytes}`);
  const delta = JSON.parse(second);
  assert.equal(delta.delta, true);
  assert.equal(delta.since, 1);
  assert.equal(delta.seq, 2);
  assert.equal(delta.rows.length, 1, "exactly the row that moved");
  assert.equal(delta.rows[0].project, "p7");
  assert.equal(delta.rows[0].row.path, "/repos/p7/wt3");
  // Proportional to the row, not to the frame: the row's own bytes plus the frame's envelope, within a small factor.
  const rowBytes = JSON.stringify(delta.rows[0]).length;
  assert.ok(second.length < rowBytes * 3, `the tick should cost about one row: ${second.length} against ${rowBytes}`);

  // And the tick replays to exactly the state the full frame describes.
  const replayed = replay(board(), JSON.parse(second));
  assert.deepEqual(clone(replayed), clone(changed));
});

test("a quiet tick costs the envelope and moves the sequence on", async () => {
  const p = poll(board());
  await p.call();
  const quiet = await p.call("?seq=1");
  const delta = JSON.parse(quiet);
  assert.equal(delta.delta, true);
  assert.equal(delta.rows, undefined, "nothing moved, so no row is carried");
  assert.equal(delta.seq, 1, "an unchanged state is the same sequence, not a new one");
  assert.ok(quiet.length < 200, `a quiet tick is an envelope: ${quiet.length}`);
});

test("a client whose baseline the server forgot gets a full frame, and can ask for one", async () => {
  const p = poll(board());
  await p.call();
  // A sequence this process never issued: a tab from before a restart, or one whose baseline was evicted.
  const forgotten = await p.call("?seq=999");
  assert.equal(p.out.fullBuilds, 2, "an unknown sequence is answered with the frame");
  assert.ok(forgotten.length > 100000);
  assert.equal(JSON.parse(forgotten).seq, 1);

  // And a client can ask for the frame by name, the way the stream's tabs ask for the delta by name (?shape=delta).
  const asked = await p.call("?shape=full");
  assert.equal(p.out.fullBuilds, 3);
  assert.equal(JSON.parse(asked).seq, 1);
  assert.equal(JSON.parse(asked).delta, undefined, "the named full frame is a full frame");
});

test("a delta names every row the server no longer has, and every row it has and the client does not", async () => {
  const p = poll(board());
  await p.call();
  const next = clone(p.state.of);
  // One row leaves, one arrives, one project leaves.
  next.projects[2].worktrees = next.projects[2].worktrees.filter((w) => w.path !== "/repos/p2/wt5");
  next.projects[4].worktrees.push(row("/repos/p4/wt9-new"));
  next.projects = next.projects.filter((proj) => proj.name !== "p9");
  p.state.of = next;

  const body = await p.call("?seq=1");
  const delta = JSON.parse(body);
  assert.deepEqual(delta.droppedRows, [{ project: "p2", path: "/repos/p2/wt5" }]);
  assert.deepEqual(delta.droppedProjects, ["p9"]);
  assert.equal(delta.rows.length, 1);
  assert.equal(delta.rows[0].row.path, "/repos/p4/wt9-new");

  // The page's merge: the dropped row and project leave the screen, the new row arrives, nothing else moves.
  const held = replay(board(), delta);
  const names = held.projects.map((proj) => proj.name);
  assert.ok(!names.includes("p9"), "a project the server dropped is dropped from the board");
  const p2 = held.projects.find((proj) => proj.name === "p2");
  assert.ok(!p2.worktrees.some((w) => w.path === "/repos/p2/wt5"), "a row the server dropped is not left on screen");
  const p4 = held.projects.find((proj) => proj.name === "p4");
  assert.ok(p4.worktrees.some((w) => w.path === "/repos/p4/wt9-new"), "a row the server has is not left off screen");
});

test("a row that leaves and comes back is still named to the client that missed the drop", async () => {
  const p = poll(board());
  await p.call();
  // The row is dropped, the client is told, then it returns with identical content: a baseline taken BEFORE the drop
  // must still name it, or a client that missed the drop keeps a row that left and never hears about its return.
  const gone = clone(p.state.of);
  gone.projects[1].worktrees = gone.projects[1].worktrees.filter((w) => w.path !== "/repos/p1/wt2");
  p.state.of = gone;
  const dropBody = await p.call("?seq=1");
  assert.deepEqual(JSON.parse(dropBody).droppedRows, [{ project: "p1", path: "/repos/p1/wt2" }]);

  const back = clone(gone);
  back.projects[1].worktrees.push(row("/repos/p1/wt2"));
  p.state.of = back;
  const backBody = await p.call("?seq=1");
  const delta = JSON.parse(backBody);
  assert.equal(delta.rows.length, 1, "the returned row is named");
  assert.equal(delta.rows[0].row.path, "/repos/p1/wt2");
});

test("the sequence's frame is the frame snapshotDelta builds for the same pair of states", () => {
  const before = board();
  const after = clone(before);
  after.projects[0].activityAt = "2026-12-21T06:00:00.000Z";
  after.projects[0].worktrees[1].sync.ahead = 4;
  after.projects[3].worktrees = after.projects[3].worktrees.filter((w) => w.path !== "/repos/p3/wt2");
  after.projects[5].worktrees.push(row("/repos/p5/wt10"));
  after.projects.push(project("p30", [row("/repos/p30/wt0")]));
  after.settings = { threads: 12 };
  after.jobs = [{ id: "job_1", lines: [{ lid: 1, text: "hello" }, { lid: 2, text: "again" }] }, { id: "job_2" }];
  after.assistant = { thread: "t2" };
  after.generatedAt = "2026-12-21T06:00:05.000Z";

  const sequence = createStateSequence();
  const first = sequence.observe(before);
  const second = sequence.observe(after);
  assert.equal(first, 1);
  assert.equal(second, 2, "the second state moved, so it is a new sequence");
  const fromSequence = JSON.parse(JSON.stringify(sequence.since(first)));
  const fromBaseline = snapshotDelta(snapshotBaseline(before), after);
  const fromFrame = snapshotDelta(before, after);
  delete fromSequence.seq;
  delete fromSequence.since;
  const strip = (value) => {
    const copy = clone(value);
    delete copy.seq;
    delete copy.since;
    return copy;
  };
  // Both sides carry `generatedAt` from the state, so the comparison is over the whole frame body.
  assert.deepEqual(strip(fromSequence), strip(fromBaseline));
  assert.deepEqual(strip(fromSequence), strip(fromFrame));
});

// ---- THE ONE PRINT PASS A WRITE PAYS (queue row 1822) ------------------------------------------------
//
// A push measures its state in four places, and three of them used to measure it from scratch: the ledger it keeps
// (`snapshotRowPrints`), the baseline the next push compares against (`snapshotBaseline`), the sequence a poll names
// (`observe`), and - when a full frame is needed - the frame's own parts. On the live board (141 projects, 716 rows)
// that was 18.0 MB of print text for a lean push and 24.2 MB for one that also builds the frame, every string a
// duplicate of one the same push had already written. `observe` now reads what the push measured. These tests pin the
// read, the fallback that keeps it honest, and the retained figure that makes the next pass visible.

const printedByAPush = (state) => {
  const rowPrints = snapshotRowPrints(state);
  return { rowPrints, baseline: snapshotBaseline(state, { rowPrints }) };
};

test("the sequence reads the prints a push already measured instead of serialising the board a second time", () => {
  const state = board();
  const rows = state.projects.reduce((n, project) => n + project.worktrees.length, 0);
  const { rowPrints, baseline } = printedByAPush(state);

  const shared = createStateSequence();
  const seq = shared.observe(state, { rowPrints, baseline });
  const stats = shared.stats();
  assert.equal(stats.rows, rows, "every row in the state is a unit");
  assert.equal(stats.printed, 0, "the sequence serialised nothing: the push had measured every unit it numbers");
  assert.ok(stats.printBytes > 0, "the units still hold the prints, they are the push's own");

  // THE SAME ANSWER THE SEQUENCE WOULD HAVE MEASURED ITSELF, and the number is the only thing that changed.
  const own = createStateSequence();
  assert.equal(own.observe(state), seq, "the same state numbers the same, measured or read");
  // Handed the ledger alone, the sequence skips exactly the rows and prints every other unit: the row hand-off is the
  // rows, and the baseline hand-off is what takes the rest to zero.
  const rowsOnly = createStateSequence();
  rowsOnly.observe(state, { rowPrints });
  assert.equal(own.stats().printed - rowsOnly.stats().printed, rows, "the row hand-off is exactly the rows");
  const strip = (value) => {
    const copy = clone(value);
    delete copy.seq;
    delete copy.since;
    return copy;
  };
  assert.deepEqual(strip(shared.since(0, state)), strip(own.since(0, state)), "the frame a client gets is unchanged");
});

test("a row the handed ledger does not carry is serialised by the sequence itself", () => {
  const state = board();
  const { rowPrints, baseline } = printedByAPush(state);
  const sequence = createStateSequence();
  sequence.observe(state, { rowPrints, baseline });
  // A row the ledger never measured - one added after the push took it - must still be numbered, because a sequence
  // that said "unchanged" about a row it did not measure would leave a reader drawing the row it had.
  const grown = clone(state);
  grown.projects[0].worktrees.push(row("/repos/p0/wt99"));
  grown.generatedAt = "2026-12-21T05:11:00.000Z";
  const after = sequence.observe(grown, { rowPrints, baseline });
  assert.equal(after, 2, "the new row moved, so the state is a new sequence");
  const frame = sequence.since(1, grown);
  assert.ok(
    frame.rows.some((entry) => entry.row.path === "/repos/p0/wt99"),
    "the row the sequence measured itself is in the frame",
  );
});

test("the sequence reports the bytes its units retain, so the next duplicate is a readout rather than a guess", () => {
  const state = board();
  const { rowPrints, baseline } = printedByAPush(state);
  const sequence = createStateSequence();
  assert.equal(sequence.stats().printBytes, 0, "nothing is held before a state is numbered");
  sequence.observe(state, { rowPrints, baseline });
  const stats = sequence.stats();
  // The units hold one print per unit - a row's print is the ledger's own string, and the fields and job cards add
  // their own - so the figure is above the ledger alone and below the ledger plus a second copy of the board.
  let ledgerBytes = 0;
  for (const [key, value] of rowPrints) ledgerBytes += key.length * 2 + value.length * 2 + 64;
  assert.ok(stats.printBytes > ledgerBytes, "the units hold more than the rows' prints");
  assert.ok(stats.printBytes < ledgerBytes * 2, "and not a second copy of the board beside the ledger");
});
