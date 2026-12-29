// THE LIST THE JOBS READ CARRIES, AND THE GATEWAY IT NO LONGER WAITS ON (queue row 1583).
//
// `GET /api/jobs` is the one read a manager and every assistant wake on, and it is asked at the worst moment - a bounce,
// when the gateway is busy coming up. Two things were true of it before this file:
//
//   1. it answered `await jobs.probe()`, so the list carried the gateway's own round trip (measured 1050 ms on this host
//      against a gateway answering in 1000 ms, while the list itself was 12 ms);
//   2. it carried no rows, so a waker that wanted the board had to ask /api/state for it - even though the store is
//      already seeded at boot from the last successful scan (lib/tree-cache.js).
//
// The pattern is `test/jobs-stop-stranded.test.js`': the real createJobsRoutes over a recorder, with a jobs store this
// file decides. What it drives is the GET, and what it proves is the row count, the `cached` flag the page already
// handles, the row being REPLACED in place when a scan lands (same project + path, so the same store key), and that a
// probe that would hang or throw is never awaited on the read's own turn.
import test from "node:test";
import assert from "node:assert/strict";
import { Store } from "../lib/store.js";
import { treeListForRead } from "../lib/tree-cache.js";
import { createJobsRoutes } from "../routes/jobs.js";

const PROJECT = "alpha";
const TREE = "/repo/alpha/.worktrees/w-0";
const OTHER = "/repo/alpha/.worktrees/w-1";
const THIRD = "/repo/alpha/.worktrees/gone";

// A boot-shaped store: the rows server.js seeds from state/tree-cache.json before anything can be asked for them.
function seededStore() {
  const store = new Store();
  const at = "2026-12-29T05:59:50.674Z";
  store.seedCached({ path: TREE, branch: "cached/one", project: PROJECT, parentBranch: "main", sha: "a".repeat(40), readAt: at, name: "w-0" });
  store.seedCached({ path: OTHER, branch: "cached/two", project: PROJECT, parentBranch: "main", sha: "a".repeat(40), readAt: at, name: "w-1" });
  store.seedCached({ path: THIRD, branch: "cached/three", project: PROJECT, parentBranch: "main", sha: "a".repeat(40), readAt: at, name: "gone" });
  return store;
}

// The provider server.js builds (`treeListForJobs`): the list, the clocks, and the rows. A test uses the SAME function
// the route is wired to, so the count and the flag are the ones the wire carries.
const listFor = (store) => () => treeListForRead(store, { at: "2026-12-29T05:59:50.674Z", completedAt: null, maxAgeSeconds: 604800 });

// The GET, over the real route, with a recorder for sendJson. `probe` is deliberately a function that throws: a route
// that awaits it rejects here instead of answering, which is exactly the regression this file exists to catch.
function readJobs({ store, probe = () => { throw new Error("the list read must not probe the gateway"); } } = {}) {
  let probeCalls = 0;
  const jobs = {
    bootedAt: "2026-12-29T07:00:00.000Z",
    list: () => [{ id: "a1", thread: "t1", status: "running" }, { id: "b2", thread: "t2", status: "done" }],
    transportInfo: () => ({ reachable: true, checkedAt: 1 }),
    transportForRead: () => ({ transport: { reachable: true, checkedAt: 1 }, probing: false }),
    probe: () => {
      probeCalls += 1;
      return probe();
    },
  };
  const routes = createJobsRoutes({
    jobs,
    config: { token: "tok", defaultCwd: "/repo" },
    assistant: { askAboutComplete: () => ({ ok: true }) },
    broadcast: () => {},
    gonePointers: () => [],
    sendJson: (res, status, body) => {
      res.status = status;
      res.body = body;
    },
    readBody: async (req) => req.body || {},
    authorised: (req, token) => req.headers?.["x-panel-token"] === token,
    treeList: listFor(store),
  });
  const res = { status: 0, body: null };
  return routes({ method: "GET", url: "/api/jobs", headers: {} }, res, "/api/jobs").then((handled) => ({ handled, ...res, probeCalls: () => probeCalls }));
}

test("a boot-seeded store answers /api/jobs from the seed, with the row count and the cached flag", async () => {
  const store = seededStore();
  const answer = await readJobs({ store });
  assert.equal(answer.handled, true, "the GET answered");
  assert.equal(answer.status, 200);
  const list = answer.body.treeList;
  assert.equal(list.count, 3, "the three rows the last successful scan left are the list's count");
  assert.equal(list.cached, true, "and the list says it is the cached one, the flag /api/state already carries");
  assert.equal(list.cachedTrees, 3, "every one of them is still a placeholder");
  assert.equal(list.rows.length, 3, "the rows ride the read, so a waker needs no second request for the board");
  for (const row of list.rows) {
    assert.equal(row.cached, true, `${row.name} is marked cached`);
    assert.equal(row.verdict, "…", "a placeholder claims no verdict");
    assert.equal(row.project, PROJECT);
  }
  const w0 = list.rows.find((r) => r.path === TREE);
  assert.equal(w0.branch, "cached/one", "the branch is the one the last successful scan read");
  assert.equal(w0.name, "w-0");
  assert.equal(w0.head, "a".repeat(40));
  assert.equal(answer.body.jobs.length, 2, "and the cards are still the route's own answer");
  assert.equal(answer.probeCalls(), 0, "the read did not probe the gateway");
});

test("the row is REPLACED in place, never duplicated, when the scan lands", async () => {
  const store = seededStore();
  const before = (await readJobs({ store })).body.treeList;
  assert.equal(before.count, 3);

  // What a scan writes for the same tree: the same project and path (so the same store key), a real branch and a real
  // verdict, and NO `cached` - which is how the store clears the placeholder flag.
  store.putRow(PROJECT, { path: TREE, branch: "fixture/w-0", verdict: "NO COMMITS", head: "b".repeat(40), headFull: "b".repeat(40) }, "full", { force: true });

  const after = (await readJobs({ store })).body.treeList;
  assert.equal(after.count, 3, "one row replaced another: the count did not move");
  assert.equal(after.rows.length, 3, "and the list did not grow a second copy of the path");
  const mine = after.rows.filter((r) => r.path === TREE);
  assert.equal(mine.length, 1, "exactly one row stands at the path");
  assert.equal(mine[0].cached, false, "the scan's row is not a placeholder any more");
  assert.equal(mine[0].branch, "fixture/w-0", "it carries the branch the scan read");
  assert.equal(mine[0].verdict, "NO COMMITS");
  assert.equal(mine[0].head, "b".repeat(40));
  assert.equal(after.cachedTrees, 2, "the other two are still placeholders");
  assert.equal(after.cached, true, "so the list is still partly the cached one");

  // And the second scan of the same path replaces that row again, not a third.
  store.putRow(PROJECT, { path: TREE, branch: "fixture/w-0", verdict: "ON MAIN", head: "c".repeat(40) }, "full", { force: true });
  const again = (await readJobs({ store })).body.treeList;
  assert.equal(again.count, 3);
  assert.equal(again.rows.filter((r) => r.path === TREE).length, 1);
  assert.equal(again.rows.find((r) => r.path === TREE).verdict, "ON MAIN");
});

test("a scan that reads every seeded row clears the cached flag with the last of them", async () => {
  const store = seededStore();
  for (const [path, branch] of [[TREE, "fixture/w-0"], [OTHER, "fixture/w-1"], [THIRD, null]]) {
    store.putRow(PROJECT, { path, branch, verdict: THIRD === path ? "RELEASED" : "NO COMMITS" }, "full", { force: true });
  }
  const list = (await readJobs({ store })).body.treeList;
  assert.equal(list.cached, false, "nothing on the list is a placeholder now");
  assert.equal(list.cachedTrees, 0);
  assert.equal(list.count, 3, "and no row was lost in the exchange");
});

test("the read answers when the gateway probe cannot: it is never awaited on this request's turn", async () => {
  // A probe that never settles would hang the route if it were awaited; one that rejects would fail it. This is the
  // second: the route must still answer, because the gateway's health is not what the list is.
  const store = seededStore();
  const answer = await readJobs({
    store,
    probe: () => {
      throw new Error("the gateway is down");
    },
  });
  assert.equal(answer.status, 200, "the list is answered from the store, not from the gateway");
  assert.equal(answer.body.transport.reachable, true, "and carries the record the store already had");
});
