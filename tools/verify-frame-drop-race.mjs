#!/usr/bin/env node
// VERIFY: a read after a write never answers a frame built before that write (queue row 1423).
//
//   node tools/verify-frame-drop-race.mjs
//
// WHAT THIS ASKS. Row 1413 closed two routes by dropping the board text where they broadcast (server.js:1490
// dropBoardText). Its worker named one window it left alone: a drop that lands while a build is ALREADY IN FLIGHT.
// Two things are supposed to stop that build from becoming the frame the next read answers -
//
//   lib/snapshot-cache.js:174   textAsync captures the epoch it started in and refuses to commit across a drop, and
//   lib/snapshot-cache.js:311   dropText() ends the build in flight (textPending = null), and
//   server.js:1533              the drop arms a commit, so the write's own turn builds the board it just changed -
//
// and this script puts a number on each answer instead of trusting the reasoning: every read below records the branch
// it took in server.js:1688 snapshotText and the generation of the text it answered, so "the read after the write was
// answered from a frame built before it" is a printed fact, not a claim.
//
// WHAT IT DRIVES. The REAL lib/snapshot-cache.js. The composition's three steps are mirrored here, each line citing
// the one it copies, because server.js builds them around stores and a socket this script must not need:
//
//   write()   store write -> invalidateSnapshot() -> snapshotCache.dropText() -> armSnapshotCommit()   (server.js:1490)
//   commit()  the armed microtask -> commitSnapshotText(null): a fresh text short-circuits, a build in flight
//             short-circuits, the boot's frame short-circuits, else snapshotCache.text()                  (server.js:1533)
//   read()    freshText -> lastText -> textBuilding ? lastFrame() : a whole build                        (server.js:1688)
//
// THE BUILD. Every build stamps the text it produces with the generation it STARTED at and the store version it read
// (`{gen, store, n}`), which is what lets a reader of this script - and a reader of the report - say which board a
// text describes without parsing what it means. `--json` prints the table as JSON.
//
// THE CASES. A drop with no build (the control), a drop inside an in-flight ASYNC build (the row's literal case, on the
// serializer contract lib/snapshot-cache.js:148 documents: `serialize` may yield), a drop inside a SYNCHRONOUS build
// (the path the write commit and the read's own fallback take), and a bare drop that arms no commit at all (the module's
// own fallback, row 1345's frame - named so the one ordering that still answers a pre-write frame is on the record
// rather than assumed away).
//
// Exit code 1 when any read answers a board older than the write it follows. Every case prints PASS or the number that
// failed, so a regression reads as a number and not as a sentence.
import { createSnapshotCache } from "../lib/snapshot-cache.js";

const argv = process.argv.slice(2);
const asJson = argv.includes("--json");

const results = [];
function record(entry) {
  results.push(entry);
}

// A board whose every byte says which store version it was read from and which generation the build started in.
function makeBoard() {
  return { store: 0, writes: 0, builds: 0 };
}

function makeCache(board, { yielding = false, onBuild = null } = {}) {
  const gates = [];
  const cache = createSnapshotCache({
    build: () => {
      board.builds += 1;
      const startedAt = cache.stats().generation;
      const first = board.store;
      // A build that a store write reaches from INSIDE - the composition's build reads live stores, so any write that
      // lands while it is reading is the same event as the drop it causes. `onBuild` is where a case scripts that.
      if (onBuild) onBuild({ cache, board });
      return { gen: startedAt, store: first, second: board.store, n: board.builds };
    },
    serialize: (value) => {
      const text = JSON.stringify(value);
      return yielding ? new Promise((r) => gates.push(() => r(text))) : text;
    },
  });
  return { cache, gates, release: (i = 0) => gates[i]() };
}

// server.js:1490 dropBoardText - the write's own statement that the pre-change text must not answer.
function write(board, cache, { commit = true } = {}) {
  board.store += 1;
  board.writes += 1;
  cache.invalidate(); // invalidateSnapshot()
  cache.dropText(); // snapshotCache.dropText()
  const writeGeneration = cache.stats().generation;
  const writeStore = board.store;
  if (!commit) return { writeGeneration, writeStore };
  // server.js:1602 armSnapshotCommit -> server.js:1533 commitSnapshotText(null), on the turn's own microtask.
  queueMicrotask(() => {
    if (cache.freshText() !== null) return;
    if (cache.stats().textBuilding) return;
    if (cache.cachedFrameText() !== null) return;
    try {
      cache.text();
    } catch {
      /* server.js logs it and leaves the drop in place: the next read builds */
    }
  });
  return { writeGeneration, writeStore };
}

// server.js:1688 snapshotText - the whole read the poll answers with, branch and all.
function read(cache, label) {
  const fresh = cache.freshText();
  if (fresh !== null) return answer("freshText", fresh, label);
  const last = cache.lastText();
  if (last !== null) return answer("lastText", last, label);
  if (cache.stats().textBuilding) {
    const frame = cache.lastFrame();
    if (frame) {
      cache.noteFrameServed();
      return answer("lastFrame", frame.text, label);
    }
  }
  return answer("built", cache.text(), label);
}

function answer(branch, text, label) {
  const body = JSON.parse(text);
  return { branch, label, generation: body.gen, store: body.store, second: body.second, build: body.n };
}

const flush = () => new Promise((r) => setImmediate(r));

// ---- CASE 1: a drop with no build in flight (the control) -------------------------------------------------------
async function control() {
  const board = makeBoard();
  const { cache } = makeCache(board);
  read(cache, "warm");
  const { writeGeneration, writeStore } = write(board, cache);
  await flush();
  const after = read(cache, "read after the write");
  record({
    case: "a drop with no build in flight (the control)",
    writeGeneration,
    writeStore,
    read: after,
    ok: after.store >= writeStore,
  });
}

// ---- CASE 2: a drop lands inside a build already in flight (the row's literal case) ------------------------------
async function dropInsideInFlightBuild() {
  const board = makeBoard();
  const { cache, release } = makeCache(board, { yielding: true });
  read(cache, "warm"); // one committed text: the frame a read would otherwise answer
  cache.invalidate(); // a row frame made the board due; the refresh is now building
  const inFlight = cache.textAsync(); // the build that is ALREADY in flight
  const { writeGeneration, writeStore } = write(board, cache);
  await flush(); // the armed commit runs, as it does at the end of the write's own turn
  const during = read(cache, "read after the write, build still in flight");
  release(0); // the in-flight build finishes - the moment the row says the window opens
  await inFlight;
  const after = read(cache, "read after the write, that build finished");
  record({
    case: "a drop lands inside a build already in flight",
    writeGeneration,
    writeStore,
    read: during,
    also: after,
    ok: during.store >= writeStore && after.store >= writeStore,
  });
}

// ---- CASE 3: a drop lands inside a SYNCHRONOUS build ------------------------------------------------------------
// The composition's build is snapshotBody over the live stores, so a store write that reaches the cache from inside the
// assembly - a decorator that commits a row, a prune, an approval feed opening a record - is a drop inside a build. This
// is the path the write's own commit (server.js:1542) and the read's fallback (server.js:1722) take, and unlike case 2
// it has no `await` in it at all.
async function dropInsideSyncBuild() {
  const board = makeBoard();
  const armed = { done: false, dropped: 0 };
  const { cache } = makeCache(board, {
    onBuild: ({ cache: c, board: b }) => {
      if (armed.done) return;
      armed.done = true;
      // The write the assembly caused: the store moves and the change drops the text, mid-build.
      b.store += 1;
      b.writes += 1;
      c.invalidate();
      c.dropText();
      armed.dropped = c.stats().generation;
    },
  });
  const text = cache.text(); // the write commit's build, or the read's own fallback
  const body = JSON.parse(text);
  const stats = cache.stats();
  // The read the row is about: what /api/state answers on the poll that follows the write.
  const after = read(cache, "read after the build the write overtook");
  record({
    case: "a drop lands inside a synchronous build",
    writeGeneration: armed.dropped,
    writeStore: board.store,
    read: { branch: "text()", label: "the text the build answered with", generation: body.gen, store: body.store, second: body.second, build: body.n },
    also: after,
    // The text must describe the board AFTER the write, and the generation it carries must be the generation it was
    // built in - a build that started before the drop and committed under the generation the drop left is the whole of
    // this row (the answer would be marked current, and `stateFrameText` would stamp it with a sequence).
    ok:
      body.store >= board.store &&
      body.second >= board.store &&
      body.gen >= armed.dropped &&
      stats.textGeneration === body.gen &&
      stats.textDiscarded >= 1 &&
      after.store >= board.store,
  });
}

// ---- CASE 4: a bare drop that arms no commit (row 1345's frame) -------------------------------------------------
async function bareDropNoCommit() {
  const board = makeBoard();
  const { cache, release } = makeCache(board, { yielding: true });
  read(cache, "warm");
  const { writeGeneration, writeStore } = write(board, cache, { commit: false });
  cache.textAsync(); // a rebuild behind the drop, in flight
  const during = read(cache, "read after a drop that armed no commit");
  release(0);
  await flush();
  record({
    case: "a bare drop that arms no commit (row 1345's last-built-frame fallback)",
    writeGeneration,
    writeStore,
    read: during,
    // Named, not fixed: no dropBoardText caller in server.js arms nothing, so this ordering is not reachable from the
    // panel. Row 1345 gave this read a marked frame instead of a 1032 ms build; row 1423's rule is about drops the
    // write path made, and every one of those commits its own text.
    ok: during.branch === "lastFrame" ? null : during.store >= writeStore,
  });
}

await control();
await dropInsideInFlightBuild();
await dropInsideSyncBuild();
await bareDropNoCommit();

// ---- THE LIVE PANEL: the same rule, on the process that actually answers /api/state ---------------------------------
// The cache cases above are the ordering; this is the composition. It boots the real server against a throwaway config
// (tools/panel-testkit.mjs), saves a value the board draws, and reads the counters the panel publishes on /api/stats:
// the save's own turn must leave `textGeneration` equal to the generation it left, and the read after it must build
// none of it. `--panel` asks for it, because it costs a boot (~8 s) the cache cases do not.
async function panelArm() {
  const { post, startPanel, waitForState } = await import("./panel-testkit.mjs");
  const panel = await startPanel();
  const statsOf = async () => (await (await fetch(`${panel.base}/api/stats`)).json()).snapshot;
  try {
    await waitForState(panel.base, (s) => s.jobs !== undefined, "the full snapshot");
    const quiet = await statsOf();
    const saved = await post(panel.base, "/api/settings/looks", { body: { termSize: 15 } });
    if (saved.status !== 200) throw new Error(`the save answered ${saved.status}: ${saved.text}`);
    const afterSave = await statsOf();
    const state = await (await fetch(`${panel.base}/api/state`)).json();
    const afterRead = await statsOf();
    const live = {
      case: "a live panel: save, then the read the page makes the moment it answers",
      savedValue: state.settings?.looks?.termSize ?? null,
      dropBefore: quiet.textDrops,
      dropAfter: afterSave.textDrops,
      generation: afterSave.generation,
      textGeneration: afterSave.textGeneration,
      patchesBefore: quiet.textPatches,
      patchesAfter: afterSave.textPatches,
      readBuilt: afterRead.textMisses - afterSave.textMisses,
      textDiscarded: afterRead.textDiscarded,
      buildDiscarded: afterRead.buildDiscarded,
      ok:
        state.settings?.looks?.termSize === 15 &&
        afterSave.textDrops > quiet.textDrops &&
        // The write's own turn produced the answer the read takes: either a build for the generation it left
        // (`textGeneration === generation`) or the splice row 1365 adopted at the dropped generation - which is
        // deliberately stale-while, carries the change, and is why the generation check alone cannot be the whole test.
        (afterSave.textGeneration === afterSave.generation || afterSave.textPatches > quiet.textPatches) &&
        afterRead.textMisses === afterSave.textMisses,
    };
    results.push(live);
  } finally {
    panel.stop();
  }
}

if (argv.includes("--panel")) await panelArm();

const failed = results.filter((r) => r.ok === false);
if (asJson) {
  console.log(JSON.stringify({ results, failed: failed.length, pass: failed.length === 0 }, null, 2));
} else {
  console.log("a read after a write never answers a frame built before it (queue row 1423)\n");
  for (const r of results) {
    const verdict = r.ok === true ? "PASS" : r.ok === null ? "NAMED" : "FAIL";
    const one = (x) =>
      `${String(x.branch).padEnd(10)} generation ${x.generation ?? "-"} store ${x.store}/${x.second ?? "-"} build ${x.build ?? "-"}`;
    console.log(`${verdict}  ${r.case}`);
    if (r.read === undefined) {
      // the live panel's own row
      console.log(
        `        the save dropped the text (${r.dropBefore} -> ${r.dropAfter}) and left generation ${r.generation};` +
          ` the answerable text is generation ${r.textGeneration}, splices ${r.patchesBefore} -> ${r.patchesAfter}`,
      );
      console.log(
        `        the read carried termSize ${r.savedValue} and built ${r.readBuilt} text(s);` +
          ` overtaken builds: ${r.textDiscarded} text, ${r.buildDiscarded} object`,
      );
    } else {
      console.log(`        the write left generation ${r.writeGeneration}, store version ${r.writeStore}`);
      console.log(`        ${r.read.label}: ${one(r.read)}`);
      if (r.also) console.log(`        ${r.also.label}: ${one(r.also)}`);
      if (r.ok === null) console.log("        not reachable from the panel: every dropBoardText caller arms a commit");
    }
    console.log("");
  }
  const named = results.filter((r) => r.ok === null).length;
  console.log(
    `${results.length - failed.length - named} of ${results.length - named} cases pass the invariant` +
      (named ? ` (${named} named as unreachable from the panel)` : ""),
  );
}
process.exit(failed.length === 0 ? 0 : 1);
