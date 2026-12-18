// THE CARD'S LIVE ATTEMPT: a running row whose run is live must never draw NOT-RUNNING (queue row 1201).
//
// Two records are measured and both are fixtures here, verbatim in everything the read model touches:
//
//   #1202  `threads` carries ONE thread, its run ended (44867c), and the LIVE run is named by `runId` on a thread that
//           appears nowhere in `threads`/`threadTrees` - only in the `cut` receipt the keyless cut wrote. The card drew
//          the dead attempt with NOT-RUNNING and the run chip beside it.
//   #1201  `threads` is EMPTY and `thread` is null: the cut receipt is the only record of the run, so the card drew
//          "no agent yet" under a live worker.
//
// What this file pins:
//
//   1. the live attempt is on the row the card reads - `threads` carries it and `agentRows` names its tree, project and
//      run - with NO hand edit to the queue file;
//   2. it is drawn FIRST: `threads[0]` is the run's thread, which is where `queueAgentHtml` reads its chip from;
//   3. the row keeps `runBy: "run"` / `runStatus: "running"` and is not stale, so the chip on that line reads running;
//   4. `runAttempts` presents the live attempt first and folds the earlier one, and a row with nothing live presents its
//      newest attempt first without its `threads` being reordered (a done row's `currentThread` must not move);
//   5. a row with nothing recorded at all still carries no `agentRows`, exactly as before.
import assert from "node:assert/strict";
import test from "node:test";
import { decorateTasks } from "../lib/assistant/queue.js";

const DEAD = "wtgui-read-queue-row-1202-in-full-44867c";
const LIVE = "wtgui-read-queue-row-1202-in-full-22f012";
const LIVE_RUN = "run_0d90a49d2b59432d89ac4c2310db9a32";
const DEAD_RUN = "run_11b4280a8afe4607b21";
const DEAD_TREE = "agent-worktree-gui/.worktrees/20261217_1606_KEY-741984_mainURLs3";
const LIVE_TREE = "agent-worktree-gui/.worktrees/20261217_1807_KEY-741984_mainURLs7";

const job = (over = {}) => ({
  id: "job-1",
  runId: null,
  thread: null,
  status: "running",
  cwd: null,
  startedAt: "2026-12-17T23:07:41.327Z",
  ...over,
});

// The board's own read of a tree: the project and the landing verdict a card prints.
const rowFor = ({ worktree }) =>
  worktree === LIVE_TREE
    ? { path: LIVE_TREE, project: "agent-worktree-gui", verdict: "NO COMMITS" }
    : worktree === DEAD_TREE
      ? { path: DEAD_TREE, project: "agent-worktree-gui", verdict: "NO COMMITS" }
      : null;

const measured1202 = () => ({
  id: 1202,
  title: "Eleven checks are red on main",
  state: "running",
  thread: DEAD,
  threads: [DEAD],
  threadTrees: { [DEAD]: { path: DEAD_TREE, project: "agent-worktree-gui" } },
  runId: LIVE_RUN,
  worktree: LIVE_TREE,
  project: "agent-worktree-gui",
  files: [],
  attempts: 1,
  cut: { tree: LIVE_TREE, branch: "20261217_1807_KEY-741984_mainURLs7", runId: LIVE_RUN, thread: LIVE, at: "2026-12-17T23:07:41.327Z" },
});

const measured1201 = () => ({
  id: 1201,
  title: "A keyless cut that names a row in prose never links it",
  state: "running",
  thread: null,
  threads: [],
  runId: LIVE_RUN,
  worktree: LIVE_TREE,
  project: "agent-worktree-gui",
  files: [],
  attempts: 0,
  cut: { tree: LIVE_TREE, branch: "20261217_1854_KEY-741984_rowLinkModel", runId: LIVE_RUN, thread: LIVE, at: "2026-12-17T23:45:31.578Z" },
});

const jobsLive = () => [job({ id: "job-dead", runId: DEAD_RUN, thread: DEAD, status: "cancelled", cwd: DEAD_TREE }), job({ id: "job-live", runId: LIVE_RUN, thread: LIVE, status: "running", cwd: LIVE_TREE })];

test("row 1202 draws the LIVE attempt first: its thread, its tree and its run, under a running row", () => {
  const [out] = decorateTasks([measured1202()], { jobs: jobsLive(), rowFor, isLive: () => true });

  // 1. the live attempt is ON the card's list, with no hand edit
  assert.deepEqual(out.threads, [LIVE, DEAD], "the live attempt leads, the dead one follows");
  assert.equal(out.runThread, LIVE);
  assert.equal(out.thread, LIVE, "the legacy field names the live attempt too");

  // 2. its line carries the tree the cut made and the project and landing that tree reads
  assert.deepEqual(
    { thread: out.agentRows[0].thread, path: out.agentRows[0].path, project: out.agentRows[0].project, runId: out.agentRows[0].runId, live: out.agentRows[0].live, status: out.agentRows[0].status },
    { thread: LIVE, path: LIVE_TREE, project: "agent-worktree-gui", runId: LIVE_RUN, live: true, status: "running" },
  );
  assert.equal(out.agentRows[1].thread, DEAD, "the earlier attempt still draws its own line");
  assert.equal(out.agentRows[1].live, false);

  // 3. the row's verdict is the run's own, and it is not stale
  assert.equal(out.runBy, "run");
  assert.equal(out.runStatus, "running");
  assert.equal(out.stale, undefined, "a live run never reads STALE");
  assert.equal(out.staleWhy, undefined);

  // 4. the attempt list: live first, the record folded
  assert.deepEqual(out.runAttempts.map((one) => one.thread), [LIVE, DEAD]);
  assert.deepEqual(out.runAttempts.map((one) => one.live), [true, false]);
  assert.deepEqual(out.runAttempts.map((one) => one.folded), [false, true]);
  assert.equal(out.runAttempts[0].runId, LIVE_RUN);
});

test("row 1201 draws the live attempt when the record carried no thread at all", () => {
  const [out] = decorateTasks([measured1201()], { jobs: jobsLive(), rowFor, isLive: () => true });
  assert.deepEqual(out.threads, [LIVE], "the receipt's thread is on the row now");
  assert.equal(out.agentRows.length, 1, "and it is the agent line the card draws");
  assert.deepEqual(
    { thread: out.agentRows[0].thread, path: out.agentRows[0].path, live: out.agentRows[0].live },
    { thread: LIVE, path: LIVE_TREE, live: true },
  );
  assert.equal(out.runStatus, "running");
  assert.equal(out.stale, undefined);
});

test("the invariant: a running row with a live runId never draws its live attempt folded or stale", () => {
  for (const row of [measured1202(), measured1201()]) {
    const [out] = decorateTasks([row], { jobs: jobsLive(), rowFor, isLive: () => true });
    assert.equal(out.state, "running");
    assert.equal(out.runStatus, "running", `#${row.id} reads its own run`);
    assert.equal(out.runAttempts[0].runId, row.runId, `#${row.id}: the run the row names leads the attempt list`);
    assert.equal(out.runAttempts[0].live, true, `#${row.id}: and it is marked live`);
    assert.equal(out.runAttempts[0].folded, false, `#${row.id}: a live attempt is never folded`);
    assert.equal(out.threads[0], out.runThread, `#${row.id}: the first agent line drawn is the run's own thread`);
    assert.equal(out.stale, undefined, `#${row.id}: nothing about it says not-running`);
  }
});

test("a row with nothing live presents its newest attempt first and keeps its thread order", () => {
  const done = {
    id: 7,
    title: "a finished row",
    state: "done",
    thread: LIVE,
    threads: [DEAD, LIVE],
    threadTrees: { [DEAD]: { path: DEAD_TREE }, [LIVE]: { path: LIVE_TREE } },
    runId: LIVE_RUN,
    worktree: LIVE_TREE,
    files: [],
    cut: { tree: LIVE_TREE, branch: "b", runId: LIVE_RUN, thread: LIVE, at: "2026-12-17T23:07:41.327Z" },
  };
  const [out] = decorateTasks([done], { jobs: [job({ id: "job-live", runId: LIVE_RUN, thread: LIVE, status: "done", cwd: LIVE_TREE })], rowFor, isLive: () => false });
  assert.deepEqual(out.threads, [DEAD, LIVE], "a done row's order is the record's: `currentThread` is the attempt that finished");
  assert.deepEqual(out.runAttempts.map((one) => one.thread), [LIVE, DEAD], "the list a card folds presents the newest first");
  assert.equal(out.runAttempts[0].folded, false);
  assert.equal(out.runAttempts[1].folded, true);
});

test("a row with nothing recorded still carries no agentRows and no attempt list", () => {
  const [out] = decorateTasks([{ id: 9, title: "never cut", state: "queued", threads: [], files: [] }], { jobs: [], rowFor, isLive: () => false });
  assert.equal("agentRows" in out, false);
  assert.equal("runAttempts" in out, false);
});
