// THE PANEL'S OWN ANSWER AFTER A RESTART (queue row 1207), driven against a real server.
//
// The Jobs-level suites pin what a restored card IS. This one pins what the board SERVES after a restart, because the
// measured defect was read off a board: at the 00:34:14Z restart four killed runs read `status=running` with 182-198
// minute ages, held their trees, and fed the watchdog.
//
// It boots the real server.js (tools/panel-testkit.mjs) over a job store carrying those four cards, pointed at a dead
// gateway, and reads the panel's own routes:
//   1. every restored card is served as `unknown` - not `running` - with `restoredPending` true and `unresolved` true;
//   2. the panel serves `bootedAt`, which is the stamp the long-run watchdog needs to tell an inherited card from a
//      run it has watched;
//   3. a tree that store names is spawnable: `/api/jobs` holds no live run in it and a SPAWN check against the board's
//      own job list is not refused by it;
//   4. the re-attach press on one of them answers 400 with the gateway's unreachability, and the card is STILL
//      `unknown` afterwards - nothing was invented about a run nobody could ask about.
//
//   node --test test/panel-liveness-reattach.test.js
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { liveRunInTree } from "../lib/spawn-check.js";
import { post, startPanel } from "../tools/panel-testkit.mjs";

const TOKEN = "row-1207-token";
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-panel-reattach-"));
const tree = path.join(dir, "repos", "demo", ".worktrees", "20261217_2100_aKilledTree");

// The four cards the row measured, as the outgoing store held them: status running, a run id, and a last line from
// 21:15-21:32 the previous evening.
const STORE_AT = "2026-12-18T00:34:14.000Z";
const zombie = (id, runId, startedAt, lastAt) => ({
  id,
  thread: `wtgui-${id}`,
  sessionId: `wtgui-${id}`,
  turn: 1,
  prompt: `the turn behind ${id}`,
  cwd: tree,
  status: "running",
  exitCode: null,
  startedAt,
  endedAt: null,
  runId,
  worktreePath: tree,
  lines: [{ kind: "tool", lid: 1, at: Date.parse(lastAt), text: "terminal · the last thing it said" }],
});
const CARDS = [
  zombie("2fff75bf", "run_56fbf562", "2026-12-17T21:30:41.000Z", "2026-12-17T21:31:51.000Z"),
  zombie("efb06322", "run_d5529ce3", "2026-12-17T21:30:40.000Z", "2026-12-17T21:32:10.000Z"),
  zombie("25c688e9", "run_7c6d723e", "2026-12-17T21:15:37.000Z", "2026-12-17T21:17:42.000Z"),
  zombie("3a021771", "run_69be0183", "2026-12-17T21:15:37.000Z", "2026-12-17T21:16:58.000Z"),
];

test("a restarted panel serves every killed run as unresolved, and holds no tree for it", async (t) => {
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: STORE_AT, jobs: CARDS }), "utf8");
  // A dead gateway, which is what a panel that comes back BEFORE its gateway meets: nothing can be asked, so nothing
  // may be claimed.
  const panel = await startPanel({ token: TOKEN, dir, env: { API_SERVER_URL: "http://127.0.0.1:9", API_SERVER_KEY: "" } });
  t.after(() => panel.stop());

  const res = await fetch(`${panel.base}/api/jobs`);
  assert.equal(res.status, 200);
  const feed = await res.json();
  const byId = new Map((feed.jobs || []).map((j) => [String(j.id), j]));
  for (const card of CARDS) {
    const job = byId.get(card.id);
    assert.ok(job, `${card.id} is on the board`);
    assert.equal(job.status, "unknown", `${card.id} is not served as running`);
    assert.equal(job.restoredPending, true, `${card.id} says its answer is still owed`);
    assert.equal(job.unresolved, true, `${card.id} reads the third state`);
    assert.equal(job.endedAt, null, `${card.id} has no end nobody saw`);
  }
  assert.ok(feed.bootedAt, "the panel serves its own boot stamp");
  assert.ok(Date.parse(feed.bootedAt) >= Date.parse(STORE_AT), "and it is this process's, not the store's");

  // NO TREE IS HELD: the board's own job list has no live run in the tree these cards name, so a spawn into it is not
  // refused by a run nobody is executing.
  const holders = (feed.jobs || []).filter((j) => ["running", "starting", "waiting"].includes(String(j.status)));
  assert.deepEqual(holders.map((j) => j.id), [], "no job on the board holds a tree after this restart");
  assert.equal(liveRunInTree({ row: { path: tree, runId: "run_56fbf562" }, jobs: feed.jobs || [] }), null, "and the spawn check finds no holder");

  // THE PRESS: asked again, still no answer, and the card is left exactly as unresolved as it was.
  const press = await post(panel.base, "/api/jobs/reattach", { token: TOKEN, body: { id: "2fff75bf" } });
  assert.equal(press.status, 400, "a press that cannot reach the gateway is refused rather than guessed");
  assert.equal(press.json.code, "gateway_unreachable", "with the reason the reader can act on");
  const after = await (await fetch(`${panel.base}/api/jobs`)).json();
  const card = (after.jobs || []).find((j) => String(j.id) === "2fff75bf");
  assert.equal(card.status, "unknown", "the card is still unresolved");
  assert.equal(card.runGone || false, false, "and nothing claims the run is gone");
});

test.after(() => rmSync(dir, { recursive: true, force: true }));
