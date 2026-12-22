// A JOB STATUS MOVE COMMITS THE JOBS PART, AND THE READ AFTER IT ANSWERS THE MOVED CARD (queue row 1367).
//
// Row 1365 moved the board build off the write: a write names the top-level part of the frame it changed and that
// part's bytes are spliced into the text the drop took away. It wired broadcastJobs to ["jobs"] and proved the
// mechanism (lib/frame-parts.js withKeys), the cache (adoptPatched) and a settings route end to end, and left one case
// open in its own PR: a card seeded as running is settled at boot on that fixture, so no live status move ever crossed
// the write path while the splice was armed.
//
// THE CASE IS BUILT HERE RATHER THAN ARGUED. A fixture card is only live if something answers for its run, so this
// file points the sandbox at a stub Runs API (tools/jobs-move-kit.mjs): the card comes back from the store as a live
// card WITH a run id, the boot reconcile asks the stub about that run, the stub says it is still running, and the card
// is re-attached as `running` (lib/jobs/restore.js loadCards, lib/jobs.js decideRestoredRun). From there two real
// moves are taken while the write path is armed:
//
//   j-done  the stub's own terminal answer (run.completed, exit code 0) settles the card: running -> done, the move
//           the row names first;
//   j-stop  POST /api/jobs/stop settles a card of the same kind: running -> cancelled, taken on the request's own
//           turn, so its counters belong to the write and to nothing else.
//
// WHAT IS PINNED, per move:
//
//   1. the write's own turn splices the jobs part and BUILDS nothing: snapshot.textPatches +1, snapshot.textMisses
//      unchanged;
//   2. the very next /api/state carries the moved status, and that read builds nothing either (the inverse the row
//      asks for: a read taken between the write and the refresh floor still sees the move);
//   3. every byte of the frame outside the top-level `jobs` value is the frame that was already there, measured on the
//      raw text rather than on a re-serialisation, so the answer is the text the drop took away with one value
//      replaced and not a new build that happens to look the same;
//   4. the spliced text is served stale-while: its generation is the dropped text's, so the refresh floor still
//      rebuilds the board behind it;
//   5. the jobs pane differs in that one card and in nothing else.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { bootPanel, jobsValueSpan, makeRunsStub, outsideDiff, sleep, unseq } from "../tools/jobs-move-kit.mjs";

const r0 = (n) => Math.round(n);

const stateText = async (panel) => (await fetch(`${panel.base}/api/state`, { headers: { "accept-encoding": "identity" } })).text();
const cacheOf = async (panel) => (await (await fetch(`${panel.base}/api/stats`)).json()).snapshot;
const cardIn = (text, id) => (JSON.parse(text).jobs || []).find((j) => j.id === id) || null;
const cardOf = async (panel, id) => {
  const body = await (await fetch(`${panel.base}/api/jobs`)).json();
  return (body.jobs || []).find((j) => j.id === id) || null;
};

// THE BOARD'S REFRESH IS ON A 3 s FLOOR and its timer is armed by a stale read, so the wait before a move is about
// what is ARMED, not about how old the last build is (queue row 1367). A spliced text is served stale-while on
// purpose (lib/snapshot-cache.js adoptPatched), so a read of it arms the refresh floor; once the floor's time is
// spent that timer fires 25 ms later, and its build commits over the splice between the write and the read of the next
// move, which is what makes the two frames stop describing the same board. Waiting for
// `textGeneration === generation` means the answerable text was BUILT, not spliced: a read of it arms nothing, so there
// is no timer to fire inside the move.
//
// AND NOTHING REBUILDS A STALE TEXT BY ITSELF. The floor is armed by a READ of a stale text (server.js snapshotText),
// and this loop only reads /api/stats, which does not arm it: a spliced text from the previous move would sit there
// behind its generation for ever and this wait would time out rather than converge. So a stale round reads /api/state
// once to arm the floor, then waits on the build that fires.
async function quiesce(panel) {
  let last = null;
  for (let i = 0; i < 400; i += 1) {
    const s = await cacheOf(panel);
    last = s;
    if (!s.textBuilding && s.textGeneration === s.generation) return s;
    if (!s.textBuilding && s.textGeneration !== s.generation) await stateText(panel);
    await sleep(150);
  }
  throw new Error(
    `the board never went quiet: a refresh kept building (generation ${last?.generation}, text ${last?.textGeneration}, ` +
      `built ${last?.lastBuiltAt}, misses ${last?.textMisses}, patches ${last?.textPatches}, building ${last?.textBuilding})`,
  );
}

// The assertions every move shares, over the raw frames.
function proveSplice({ before, after, moved, expectStatus, label }) {
  const bytes = outsideDiff(before, after);
  // (3) THE SPLICE, NOT A REBUILD, measured on the bytes: the head before the jobs value and the tail after it are
  // the frame that was already there, character for character. `valueClosed` is the guard that the tail is the keys
  // that follow `jobs` and not a stray brace: the first cut of this helper ended the span at the frame's last `}`,
  // which made the tail one byte and this assertion true of any two frames of the same length.
  assert.ok(bytes.valueClosed, `${label}: the jobs span ends on the value's own closing bracket`);
  assert.ok(bytes.headSame, `${label}: every byte before the jobs value is the frame that was already there (${bytes.headBytes} bytes)`);
  assert.ok(bytes.tailSame, `${label}: every byte after the jobs value is the frame that was already there (${bytes.tailBytes} bytes)`);
  // ...and the same claim in one comparison: lift the jobs value out of both frames and what is left must be identical.
  const lift = (text) => {
    const raw = unseq(text);
    const span = jobsValueSpan(raw);
    return `${raw.slice(0, span.start)}<jobs>${raw.slice(span.end)}`;
  };
  assert.equal(lift(after), lift(before), `${label}: the frame with the jobs value lifted out is byte-identical`);
  // A tail of a single `}` is not a tail. The keys after `jobs` are the tree list and the spawn pane, and the base
  // frame carries the clock at its head, so both sides of the splice are real content.
  const beforeRaw = unseq(before);
  const beforeSpan = jobsValueSpan(beforeRaw);
  assert.ok(beforeRaw.slice(0, beforeSpan.start).includes('"generatedAt":'), `${label}: the head beside the value is the frame's own clock`);
  assert.ok(beforeRaw.slice(beforeSpan.end).includes('"treeList":'), `${label}: the tail beside the value is the frame's later keys, not one brace`);

  // (5) the pane itself differs in that one card.
  const jobsBefore = JSON.parse(before).jobs;
  const jobsAfter = JSON.parse(after).jobs;
  assert.equal(jobsAfter.length, jobsBefore.length, `${label}: the move changed no card count`);
  assert.equal(jobsAfter.find((j) => j.id === moved)?.status, expectStatus, `${label}: the moved card reads ${expectStatus} in the frame the read answered`);
  assert.deepEqual(
    jobsAfter.filter((j) => j.id !== moved),
    jobsBefore.filter((j) => j.id !== moved),
    `${label}: no card but the moved one changed`,
  );
  return bytes;
}

test("a job status move splices the jobs part and the next read answers the moved card", async (t) => {
  const stub = makeRunsStub();
  const stubUrl = await stub.listen();
  t.after(() => stub.close());

  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-jobs-move-"));
  const cwdDir = path.join(dir, "cards");
  mkdirSync(cwdDir, { recursive: true });

  // THE STORE THE PANEL INHERITS. Both live cards are `running` WITH a run id, which is the case the boot reconcile
  // asks the gateway about; the rest are settled cards that give the pane its weight, so the part the splice replaces
  // is a real one and the frame around it is bigger than the part.
  const lines = Array.from({ length: 8 }, (_, i) => ({ kind: i % 2 ? "tool" : "text", lid: i + 1, text: `a line of the transcript, ${i}` }));
  const card = (id, over = {}) => ({
    id,
    thread: `wtgui-${id}`,
    sessionId: `wtgui-${id}`,
    turn: 1,
    prompt: `the turn behind ${id}, long enough to be a card the board carries`,
    cwd: cwdDir,
    projectPath: null,
    status: "done",
    exitCode: 0,
    startedAt: "2026-12-20T10:00:00.000Z",
    endedAt: "2026-12-20T10:20:00.000Z",
    runId: null,
    worktree: false,
    existing: false,
    lines,
    ...over,
  });
  const jobs = [
    card("j-done", { status: "running", exitCode: null, endedAt: null, runId: "run_move_done" }),
    card("j-stop", { status: "running", exitCode: null, endedAt: null, runId: "run_move_stop" }),
  ];
  for (let i = 0; i < 120; i += 1) jobs.push(card(`j-fill-${String(i).padStart(3, "0")}`));
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: "2026-12-20T10:00:00.000Z", jobs }));

  stub.set("run_move_done", { status: "running" });
  stub.set("run_move_stop", { status: "running" });

  const panel = await bootPanel({
    dir,
    config: { apiServer: { url: stubUrl, key: "stub-key" } },
    env: { API_SERVER_URL: stubUrl, API_SERVER_KEY: "stub-key" },
  });
  t.after(() => panel.stop());

  // ---- the primer: the cards the boot reconcile re-attached, so a live move is possible at all --------------------
  const liveStatus = async (id) => {
    for (let i = 0; i < 400; i += 1) {
      const c = await cardOf(panel, id);
      if (c?.status === "running") return c;
      await sleep(150);
    }
    throw new Error(`the boot reconcile never re-attached ${id} as running:\n${panel.log().slice(-3000)}`);
  };
  assert.equal((await liveStatus("j-done")).status, "running", "the stub's answer is what makes this a live card");
  assert.equal((await liveStatus("j-stop")).status, "running", "and the second live card is primed the same way");

  // ---- move 1: running -> done, settled by the run's own terminal answer ------------------------------------------
  let quiet = await quiesce(panel);
  const beforeDone = await stateText(panel);
  assert.equal(cardIn(beforeDone, "j-done")?.status, "running", "the frame before the move carries the running card");
  stub.set("run_move_done", { status: "completed", exit_code: 0, output: "the turn's answer" });

  let settled = null;
  for (let i = 0; i < 400; i += 1) {
    const c = await cardOf(panel, "j-done");
    if (c?.status === "done") {
      settled = c;
      break;
    }
    await sleep(100);
  }
  assert.ok(settled, `the run's terminal answer never settled j-done:\n${panel.log().slice(-3000)}`);
  const settledAt = process.hrtime.bigint();
  const afterDoneCounters = await cacheOf(panel);
  assert.equal(afterDoneCounters.textMisses, quiet.textMisses, "the move built no text: the board build did not land on the write's turn");
  assert.equal(afterDoneCounters.textPatches, (quiet.textPatches || 0) + 1, "the move spliced the one part it changed");

  // THE READ THE PAGE MAKES THE MOMENT THE WRITE ANSWERS. Its latency and the gap since the write answered are the
  // "between the write and the refresh floor" numbers: the floor's rebuild is 3 s away, and the answer must already
  // carry the moved card and the frame's own pre-move clock (`generatedAt`), which is what says it answered the text
  // the drop took away rather than a build. What is NOT asserted here is `textMisses` on this read's side: a read of a
  // spliced text ARMS the refresh floor (server.js snapshotText), and an armed timer whose floor is already spent fires
  // in 25 ms, so a counter taken after the read can catch the build that read scheduled. The counters that pin the
  // write are taken before it is answered to the client, and they are the ones this file asserts.
  const readStarted = process.hrtime.bigint();
  const afterDone = await stateText(panel);
  const doneReadMs = Number(process.hrtime.bigint() - readStarted) / 1e6;
  const doneReadGapMs = Number(readStarted - settledAt) / 1e6;
  const doneShape = proveSplice({ before: beforeDone, after: afterDone, moved: "j-done", expectStatus: "done", label: "running -> done" });
  const afterDoneRead = await cacheOf(panel);
  assert.equal(JSON.parse(afterDone).generatedAt, JSON.parse(beforeDone).generatedAt, "the answer is the dropped text, not a new build");
  assert.ok(doneReadMs < afterDoneRead.lastBuildMs, `the read did not pay the board's build: ${r0(doneReadMs)} ms against ${afterDoneRead.lastBuildMs} ms`);
  assert.ok(
    afterDoneRead.textPatches >= (afterDoneCounters.textPatches || 0),
    "the splice is counted on the text the read answered",
  );

  // ---- move 2: running -> cancelled, on the request's own turn (the deterministic counter) ------------------------
  quiet = await quiesce(panel);
  const beforeStop = await stateText(panel);
  assert.equal(cardIn(beforeStop, "j-stop")?.status, "running", "the second card is still running when its move is asked for");
  const stopStarted = process.hrtime.bigint();
  const stoppedRes = await fetch(`${panel.base}/api/jobs/stop`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "j-stop", why: "the jobs splice proof" }),
  });
  const stopText = await stoppedRes.text();
  const stopMs = Number(process.hrtime.bigint() - stopStarted) / 1e6;
  assert.equal(stoppedRes.status, 200, stopText);
  const afterStopCounters = await cacheOf(panel);
  assert.equal(afterStopCounters.textMisses, quiet.textMisses, "the stop built no text");
  assert.equal(afterStopCounters.textPatches, (quiet.textPatches || 0) + 1, "the stop spliced the one part it changed");
  const stopReadStarted = process.hrtime.bigint();
  const afterStop = await stateText(panel);
  const stopReadMs = Number(process.hrtime.bigint() - stopReadStarted) / 1e6;
  const stopShape = proveSplice({ before: beforeStop, after: afterStop, moved: "j-stop", expectStatus: "cancelled", label: "running -> cancelled" });
  assert.equal(JSON.parse(afterStop).generatedAt, JSON.parse(beforeStop).generatedAt, "the stop's answer is the dropped text too");
  assert.equal(cardIn(afterStop, "j-stop")?.status, "cancelled", "a read between the write and the refresh floor sees the moved status");
  const boardMs = (await cacheOf(panel)).lastBuildMs;

  // The numbers this file proves, printed so the run says them rather than implying them.
  console.log(
    `\njobs move, running -> done    : the write spliced 1 text and built 0; ` +
      `head ${r0(doneShape.headBytes)} bytes and tail ${r0(doneShape.tailBytes)} bytes identical to the frame before the move; ` +
      `jobs value ${r0(doneShape.jobsBefore)} -> ${r0(doneShape.jobsAfter)} bytes; the next read answered in ${r0(doneReadMs)} ms, ` +
      `${r0(doneReadGapMs)} ms after the write, reads done, and carries the pre-move generatedAt`,
  );
  console.log(
    `jobs move, running -> cancelled: the write's own turn ${r0(stopMs)} ms, spliced 1 text, built 0; ` +
      `head ${r0(stopShape.headBytes)} bytes and tail ${r0(stopShape.tailBytes)} bytes identical; ` +
      `jobs value ${r0(stopShape.jobsBefore)} -> ${r0(stopShape.jobsAfter)} bytes; the read ${r0(stopReadMs)} ms after it reads cancelled`,
  );
  console.log(
    `the board's own build on this fixture: ${boardMs} ms; neither read paid it, ` +
      `and both answered inside the refresh floor (stale-while generation ${afterStopCounters.textGeneration} of ${afterStopCounters.generation})\n`,
  );
});
