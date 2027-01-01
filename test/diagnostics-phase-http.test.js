import assert from "node:assert/strict";
import test from "node:test";
import { get } from "node:http";
import { gunzipSync } from "node:zlib";
import { startPanel } from "../tools/panel-testkit.mjs";

test("the real panel exposes bounded synchronous phase diagnostics", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());
  const response = await fetch(`${panel.base}/api/diagnostics`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.syncPhases.thresholdMs, 250);
  assert.equal(typeof body.syncPhases.count, "number");
  assert.ok(Array.isArray(body.syncPhases.recent));
  assert.ok(body.syncPhases.recent.length <= 20);
});

// WHAT THE RETAINED MAP IS CALLED, AND WHAT SHAPE ITS VALUES TAKE (row 1687). The names moved in 3.75.5: row 1641
// (d02ecfbf) replaced entry COUNTS with BYTES, so `activity.memoKeys` (how many keys) became `activity.memo` (how many
// bytes those keys hold) and the three `activity.touchedSessions` / `activity.touchedCalls` / `activity.touchedPaths`
// counts became the one `activity.touched` byte figure. This test kept asserting the old names, so it read as a panel
// defect on main: no key called `activity.memoKeys` has been served since that release, and nothing else noticed
// because no other test reads the served map.
//
// TWO SHAPES ARE VALID ANSWERS, so the assertion is the union of them and never one branch of it. A set or a small map
// the server keeps reports a flat number of BYTES. A structure the panel holds to a BOUND may report
// `{ bytes, count, cap }` instead - lib/memory-watch.js normalises both, and the entries that carry a cap
// (memoCapFor(), TOUCHED_MAX_SESSIONS, TOUCHED_MAX_CALLS) are the ones that can answer this way - because "5.0 MB"
// without "against a bound of 606" cannot say whether the bound holds. Asserting a number therefore rejects the
// bounded shape, and asserting an object rejects the flat one that is served today: either half alone is the same
// drift that got this test red in the first place.
// `collisionRegisteredCache` was on this list until queue row 1824 retired the cache; the test below pins that it is
// gone from the served map rather than silently dropped from the list a reader still checks.
const RETAINED_NAMES = [
  "activity.memo",
  "activity.touched",
  "jobs.store",
  "checkedAnswers",
  "pendingChecked",
  "jobStatusSeen",
  "jobTreeMisses",
  "heldFailureLogged",
  "clientRowPrints",
];
// The three entries whose bound the panel can state, so the three that answer in the bounded shape. `jobs.store` is
// deliberately not one of them: nothing bounds that Map in memory (KEEP_JOBS caps the file it persists), so it keeps
// the flat figure rather than a cap nobody could derive.
const BOUNDED_RETAINED = new Set(["activity.memo", "activity.touched", "clientRowPrints"]);

function assertRetainedEntry(name, value) {
  if (typeof value === "number") {
    assert.ok(Number.isFinite(value), `retained["${name}"] is a byte count`);
    return;
  }
  const shape = value === null ? "null" : typeof value;
  assert.equal(shape, "object", `retained["${name}"] is a byte count or { bytes, count, cap }, not ${shape}`);
  assert.ok(Number.isFinite(value.bytes), `retained["${name}"].bytes is a byte count`);
  assert.ok(Number.isFinite(value.count), `retained["${name}"].count is how many entries those bytes hold`);
  if (BOUNDED_RETAINED.has(name)) {
    assert.ok(Number.isFinite(value.cap), `retained["${name}"].cap is the bound its count is held to`);
  }
}

test("the real panel reports the heap split and the sizes of what it retains", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());
  const body = await (await fetch(`${panel.base}/api/diagnostics`)).json();

  assert.equal(typeof body.memory.heapUsedMB, "number");
  assert.equal(typeof body.memory.heapTotalMB, "number");
  assert.equal(typeof body.memory.rssMB, "number");
  assert.ok(body.memory.heapUsedMB > 0, "a live panel has a used heap");

  // The retained structures the memory work touched are countable, so the next climb is visible before it OOMs.
  assert.ok(body.retained && typeof body.retained === "object", "the panel serves a retained map");
  for (const name of RETAINED_NAMES) assert.ok(name in body.retained, `the panel reports retained["${name}"]`);
  // THE RETIRED CACHE IS NOT SERVED (queue row 1824): its map is gone from server.js, so a name that still answered here
  // would be a second cache of the registration fact rebuilt behind the flow's own list.
  assert.equal("collisionRegisteredCache" in body.retained, false, "the retired registration cache is not reported");
  // Every entry it serves, not only the named ones: the next structure added is held to the same two shapes.
  for (const [name, value] of Object.entries(body.retained)) assertRetainedEntry(name, value);

  // The activity cache stats carry their documented caps, and the sentinel is wired but not tripped.
  assert.equal(typeof body.activityCaches.memoKeys, "number");
  assert.equal(typeof body.activityCaches.memoCap, "number");
  assert.equal(typeof body.activityCaches.touched.sessionCap, "number");
  assert.equal(body.memoryWatch.warned, false);
  assert.equal(typeof body.memoryWatch.thresholdBytes, "number");
});

// EVERY BOUNDED STRUCTURE REPORTS ONE SHAPE, AND THE UNBOUNDED ONE SAYS SO (queue row 1689).
// A byte figure cannot answer "is this map bounded, and how close is it?": the clientRowPrints ledger read 4.78 MB on
// the live board with no entry count, so a reader could not tell a 604-row fleet from a leak. The structures held to a
// bound therefore travel as { bytes, count, cap } - the shape lib/memory-watch.js prints as "N entries, K over the M
// bound" - and the store's map, which no bound holds in memory, keeps the flat byte figure instead of a cap nobody
// could derive. test/memory-watch.test.js pins the same rule one layer down, on the sentinel's own input.
test("every retained structure with a bound reports its entries against it, and the unbounded one reports bytes alone", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());
  const body = await (await fetch(`${panel.base}/api/diagnostics`)).json();

  for (const name of BOUNDED_RETAINED) {
    const entry = body.retained[name];
    assert.ok(entry && typeof entry === "object", `${name} is measured as { bytes, count, cap }, not bytes alone`);
    assert.equal(typeof entry.bytes, "number", `${name}.bytes`);
    assert.equal(typeof entry.count, "number", `${name}.count`);
    assert.equal(typeof entry.cap, "number", `${name}.cap`);
  }

  // THE LEDGER'S BOUND IS THE BOARD IT SERVES: one print per row, rebased wholesale by each frame, so on an empty
  // sandbox it reads zero of zero. A fabricated cap would be a number nothing here could derive.
  assert.equal(body.retained.clientRowPrints.count, 0);
  assert.equal(body.retained.clientRowPrints.cap, 0);
  // The memo's cap is derived from those same rows (6 global keys plus 2 per row), so it is a real number even on an
  // empty board, and the touched map carries the session cap its read is held to.
  assert.ok(body.retained["activity.memo"].cap > 0, "the memo's derived cap is reported");
  assert.equal(body.retained["activity.touched"].cap, 300, "the touched read's session cap");

  // THE ONE WITHOUT A BOUND: nothing evicts a job card from memory (KEEP_JOBS caps the file the store persists), so
  // jobs.store keeps the flat figure, and the sentinel that sees it claims no count and no cap for it.
  assert.equal(typeof body.retained["jobs.store"], "number");
  const sentinel = body.memoryWatch.retained["jobs.store"];
  assert.ok(!sentinel || (sentinel.count === null && sentinel.cap === null), "the unbounded map claims no bound");
});

test("the real panel serves a decodable compressed state snapshot", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());
  const response = await new Promise((resolve, reject) => {
    const req = get(`${panel.base}/api/state`, { headers: { "accept-encoding": "gzip" } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.once("error", reject);
      res.once("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.once("error", reject);
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers["content-encoding"], "gzip");
  assert.equal(response.headers["content-length"], undefined);
  assert.ok(JSON.parse(gunzipSync(response.body)).projects);
});

test("a real SSE subscriber receives the board frame first, then the full snapshot", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());
  // Health answers while the boot pass is still walking, and nothing goes on the wire during it: the full read is
  // deferred to the boot's own broadcast (routes/state.js answers the board frame until then). Wait for the full read
  // the way the page waits for it, then attach.
  for (let i = 0; i < 100; i += 1) {
    const body = await (await fetch(`${panel.base}/api/state`)).json();
    if ("jobs" in body) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const controller = new AbortController();
  t.after(() => controller.abort());
  const timeout = setTimeout(() => controller.abort(), 5000);
  t.after(() => clearTimeout(timeout));
  const response = await fetch(`${panel.base}/api/stream`, { signal: controller.signal });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const readFrame = async (buf) => {
    while (!buf.includes("\n\n")) {
      const part = await reader.read();
      assert.equal(part.done, false, "stream ended before the frame arrived");
      buf += decoder.decode(part.value, { stream: true });
      assert.ok(buf.length < 5 * 1024 * 1024, "unexpectedly large sandbox frame");
    }
    return buf;
  };
  const payloadOf = (frame) => JSON.parse(frame.slice(frame.indexOf("data: ") + 6, frame.indexOf("\n\n")));

  // The board frame is what makes the page drawable before the full snapshot is built: it must come first, and it
  // must carry the projects and rows the page paints.
  let buf = await readFrame("");
  assert.match(buf, /^event: board\ndata: /);
  const board = payloadOf(buf);
  assert.ok(Array.isArray(board.projects), "the board frame carries the project list");
  assert.ok("settings" in board && "treeList" in board, "…and the settings and tree list the page draws with");
  assert.ok(!("jobs" in board), "the board frame leaves the job pane to the full snapshot");
  buf = buf.slice(buf.indexOf("\n\n") + 2);

  // …and the full snapshot still follows on the same connection, with the panes the board frame leaves out.
  buf = await readFrame(buf);
  assert.match(buf, /^event: snapshot\ndata: /);
  const full = payloadOf(buf);
  assert.ok(Array.isArray(full.projects));
  assert.ok("jobs" in full || "assistant" in full, "the full snapshot carries the panes the board frame omits");
  controller.abort();
});
