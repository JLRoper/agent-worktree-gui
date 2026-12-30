// ONE JOB LIST PER BOARD PASS (queue row 1692).
//
// THE DEFECT THIS PINS. `assistant.state()` needs the run cards four times over - the roster's `live` flag,
// `assistantLive`, and the digest's items and head - and each of those called `jobs.list()`, which summarises every
// card and (lib/session-usage.js `sessionIndex`) asks the session index per card. A V8 profile of the snapshot's panes
// pass on a live-size board (400 trees, 80 cards, 138 projects) put 82% of the pass inside that step. The pane pass
// already builds the cards for its own jobs pane, so the fix is the same list handed down: `snapshotPanes` puts the
// pass's list in `ctx.summaries`, and the approvals step hands it to `state({ jobs })`.
//
// WHAT THE TWO HALVES ARE. This file reads the pane block out of server.js (sliced, like test/snapshot-parts.test.js,
// because the composition root is not importable without booting a panel) and then drives the real Assistant with a
// counting store, so neither half can regress on its own.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
function slice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `server.js no longer carries ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `${startMarker} has no closing marker in server.js`);
  return source.slice(start, end + endMarker.length);
}
const PANES = slice("const SNAPSHOT_PANE_STEPS = [", "\n];");
const CALLS =
  "\nfunction snapshotPanes(snap, ctx = {}) {" +
  "\n  for (const [, step] of SNAPSHOT_PANE_STEPS) step(snap, ctx);" +
  "\n  return snap;" +
  "\n}";

function paneApi({ jobs = null } = {}) {
  const calls = { lists: 0, handed: [] };
  const rows = jobs || [
    { id: "job_1", status: "running", thread: "t-worker", lines: [] },
    { id: "job_2", status: "done", thread: "t-other", lines: [] },
  ];
  const bindings = {
    pathsInfo: () => ({ roots: [] }),
    jobs: {
      list: () => {
        calls.lists += 1;
        return rows.map((j) => ({ ...j }));
      },
      transportInfo: () => ({ kind: "api_server" }),
      maxRuntimeSeconds: 7200,
    },
    boardJobs: (list) => list.map((j) => ({ id: j.id, status: j.status })),
    turnLatencyPoolNow: () => ({ ms: 1 }),
    treeListInfo: () => ({ count: 0 }),
    approvalFeed: () => [],
    approvals: { count: 0 },
    remoteWrites: { state: () => [] },
    assistant: {
      state: (opts = {}) => {
        calls.handed.push(opts && opts.jobs ? opts.jobs : null);
        return { thread: "t1", built: true };
      },
    },
    hosts: { state: () => ({ projects: {} }), view: () => ({}) },
    registry: { projects: [], skipped: [] },
    config: { scanRoots: [], defaultCwd: "/checkout/x" },
  };
  const api = new Function(...Object.keys(bindings), `${PANES}\n${CALLS}\nreturn { SNAPSHOT_PANE_STEPS, snapshotPanes };`)(...Object.values(bindings));
  return { api, calls, rows };
}

test("a pane pass builds the run cards once and hands them to the assistant's state", () => {
  const h = paneApi();
  const snap = h.api.snapshotPanes({}, {});
  assert.equal(h.calls.lists, 1, "one jobs list per pass, and it is the pass's own");
  assert.deepEqual(snap.jobs, [{ id: "job_1", status: "running" }, { id: "job_2", status: "done" }], "the page gets the cut list, as before");
  assert.equal(h.calls.handed.length, 1, "the approvals step handed the state exactly one list");
  assert.equal(h.calls.handed[0].length, 2, "the untrimmed summaries, so the digest reads what it always read");
  assert.ok(h.calls.handed[0].every((j) => j.thread), "the handed list is the store's summary, not the board's cut of it");
});

test("the pass's context belongs to that pass: a second build carries its own list", () => {
  const first = paneApi();
  const second = paneApi({ jobs: [{ id: "job_9", status: "running", thread: "t-other", lines: [] }] });
  const a = first.api.snapshotPanes({}, {});
  const b = second.api.snapshotPanes({}, {});
  assert.equal(first.calls.lists, 1);
  assert.equal(second.calls.lists, 1);
  assert.equal(a.jobs.length, 2);
  assert.equal(b.jobs.length, 1, "nothing is shared between two builds");
  assert.equal(first.calls.handed[0][0].id, "job_1");
  assert.equal(second.calls.handed[0][0].id, "job_9");
});

test("a caller that runs the steps one by one still works, and the state builds its own list", () => {
  // test/snapshot-parts.test.js drives the steps with no context at all, and a step that demanded one would be a
  // crash there rather than a measurement. The state stub records that it was handed nothing.
  const h = paneApi();
  const snap = {};
  for (const [, step] of h.api.SNAPSHOT_PANE_STEPS) step(snap);
  assert.equal(h.calls.handed[0], null, "no list to hand in, so the state is asked without one");
  assert.equal(h.calls.lists, 1, "the pane's own list is still built exactly once");
});

// ---- the assistant's half, driven with a store that counts -------------------------------------
function countingJobs(rows) {
  const calls = { lists: 0 };
  return {
    calls,
    rows,
    list: () => {
      calls.lists += 1;
      return rows.map((j) => ({ ...j }));
    },
    get: () => null,
    create: async (body) => ({ id: "job-1", ...body }),
  };
}

async function assistantWith(t, jobs) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-pane-list-"));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir },
    jobs,
    getRows: () => [],
    onLog: () => {},
  });
  t.after(() => rm(dir, { recursive: true, force: true }));
  return assistant;
}

const ROWS = [
  { id: "job_1", status: "running", thread: "t-worker", at: "2026-12-30T00:00:00.000Z", startedAt: "2026-12-30T00:00:00.000Z", lines: [] },
  { id: "job_2", status: "done", thread: "t-other", at: "2026-12-30T00:00:01.000Z", startedAt: "2026-12-30T00:00:01.000Z", lines: [] },
];

test("state() reads the run cards once, not once per reader", async (t) => {
  const jobs = countingJobs(ROWS);
  const assistant = await assistantWith(t, jobs);
  const state = assistant.state();
  assert.equal(jobs.calls.lists, 1, "the roster's live flag, assistantLive and the two digest reads share one list");
  assert.ok(state.digest.length > 0, "and the digest is still built");
  assert.equal(state.assistants.length, 1, "the roster is still answered");
});

test("state({ jobs }) is built from the list a board pass handed in, and builds none of its own", async (t) => {
  const jobs = countingJobs(ROWS);
  const assistant = await assistantWith(t, jobs);
  const handed = ROWS.map((j) => ({ ...j }));
  const state = assistant.state({ jobs: handed });
  assert.equal(jobs.calls.lists, 0, "nothing was read: the pass's list is the one the frame is built from");
  assert.ok(state.digest.length > 0);
  // THE SCOPE IS CLOSED WHEN THE CALL RETURNS. A later read is not answered from the list a snapshot happened to carry.
  assistant.state();
  assert.equal(jobs.calls.lists, 1, "the next state() builds its own list, so nothing is cached across reads");
});

test("a handed list is not kept when the build throws", async (t) => {
  const jobs = countingJobs(ROWS);
  const assistant = await assistantWith(t, jobs);
  const handed = ROWS.map((j) => ({ ...j }));
  const original = assistant.boardState;
  assistant.boardState = () => {
    throw new Error("a build that fails");
  };
  assert.throws(() => assistant.state({ jobs: handed }), /a build that fails/);
  assistant.boardState = original;
  assistant.state();
  assert.equal(jobs.calls.lists, 1, "the instance was restored, so the failed pass did not leave its list behind");
});
