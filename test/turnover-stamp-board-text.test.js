// THE BOARD ANSWERS THE TURNOVER STAMP IT HAS WRITTEN, ON THE READ AFTER IT (queue row 1563).
//
// THE DEFECT THIS FILE PINS. `checkTurnoverRefs` writes the stamp the whole board draws - `project.turnoverRef` and
// `store.patchProject(name, { turnoverRef: stamp })` (server.js) - and the store's project event bumps the snapshot
// generation through `broadcast`/`store.onEvent` (`invalidateSnapshot`). AN INVALIDATION IS NOT A DROP: `/api/state`
// answers the last text this process built (`snapshotText` -> `snapshotCache.freshText()`, then `lastText()`), and
// that text is replaced on the refresh FLOOR, not on the write:
//
//     SNAPSHOT_REFRESH_FLOOR_MS       3000    the panel is idle
//     SNAPSHOT_REFRESH_FLOOR_PASS_MS  10000   a full scan holds the loop
//
// Measured on this file's fixture before the drop was added (eight projects, so the loop sits inside a pass): the
// worst stamp was written and /api/state carried it 8.6 s later, with 54 consecutive answers still naming the stamp
// before it. That is a board whose turnover chip states an age the panel had already superseded.
//
// WHAT THE FIX IS. The stamp write drops the board text the way every other write that moves a drawn value does
// (`dropBoardText`, server.js): the next read answers a board built after the stamp. Nothing else about the write
// moved - the same two field writes in the same order, and no field of the stamp is named here.
//
// HOW THIS FILE MEASURES IT. The panel's own event stream is the WRITE's witness: a `project` frame carries the live
// record, so the FIRST frame naming a `turnoverRef.checkedAt` this file has not seen is a write it can date no earlier
// than its arrival - and the stamp's own `checkedAt` dates it exactly, because `checkTurnoverRefs` takes that instant
// immediately before the two field writes. The poll is the READ: `/api/state` is asked every 150 ms, and the gap
// between the two is the lag this row is about - dated from the write's own `checkedAt` to the first request ASKED
// after it that carries the stamp, because an answer to a request that was already in flight when the write landed
// describes a board built before it (measured here: the completion clock reported a 3529 ms "lag" on a read that had
// been asked three seconds before the stamp was written). Every sample is asserted, so a revert to a bare
// invalidation reds here with the floor's own seconds.
//
// AN ARRIVAL IS NOT A WRITE (found on main at 3.44.2, this file red). A `project` frame is emitted for EVERY change to
// a project's record - the scan rewrites each project's worktree rows every few seconds - so the frame that first
// carries a stamp can be delivered long after the write that made it. A stamp written before the counter's baseline
// read then arrives INSIDE the window and was counted as one of the window's writes, with no drop left in the delta to
// pay for it: measured on this fixture, a stamp written 58 ms before the baseline was answered was delivered 125 ms
// after the stream attached. That is the shortfall the assertion below used to report (15 drops for 16 writes, and a
// different number on the next run) - a race in the file's accounting, never a write that skipped its drop.
//
// AND A FIXED SPAN IS NOT A WINDOW (bug #12, this file red alone on main). The check's 10 s guard is a FLOOR, not the
// cadence: a pass over the eight projects pays its own reads and two git spawns per project, so a stamp lands about
// once per project per pass. A fixed 32 s span therefore held 5 measurable writes on one run of main's own bytes and
// 7 on the next, against SAMPLES_MIN = 6 - the count, not the panel, decided the run. The read now runs for at least
// WINDOW_MS and on to WINDOW_MAX_MS until the counter's own bracket holds SAMPLES_MIN writes, so every claim below is
// still measured over a real window and the window is the host's pass rather than a stopwatch.
//
// THE OTHER TWO CLAIMS ARE MEASURED IN THE SAME WINDOW, because a state answer that loses a corner to get faster is a
// worse trade than the lag:
//   * the write really DID drop the text: `snapshot.textDrops` (GET /api/diagnostics) grows by at least one per stamp
//     write, counted against the writes whose own `checkedAt` falls inside the bracket the two diagnostics reads put
//     around them, so the number cannot be satisfied by a drop the baseline already paid for;
//   * the answer never lost a corner: every read in the window answered 200 with EVERY project on it, and the fields
//     the board draws are all still on the stamp.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { boot, configureRepo, git, slash, stopBootedPanels, waitForState } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const PROJECTS = Array.from({ length: 8 }, (_, i) => `stampread-${i + 1}`);
// WHAT A STAMP WRITE MAY COST: one board build on the write's own turn (a few ms on this fixture, 300-585 ms on the
// live board) plus one poll interval. The defect's own floor is 3-10 s, so this bound separates the two by a factor.
const LAG_BOUND_MS = 2000;
// A measurement with too few writes in it proves nothing. `SAMPLES_MIN` is what the file asks for, and the window
// RUNS UNTIL IT HAS THEM: the fixture's check runs on a 10 s guard, but that guard is a FLOOR and not the cadence -
// one pass over the eight projects costs the panel its own worktree read, rows read and two git spawns per project,
// so the writes arrive one per project per pass. Measured on this host 2026-12-29: a fixed 32 s span held 5 measurable
// writes on one run and 7 on the next, against a threshold of 6 - a coin flip on main's own bytes, which is the
// bracket this row repairs. `WINDOW_MS` is now the span the read is GUARANTEED (the "no corner lost" claims are
// measured over at least this long) and `WINDOW_MAX_MS` the ceiling a slow host's pass may take to fill it.
const SAMPLES_MIN = 6;
const WINDOW_MS = 32_000;
const WINDOW_MAX_MS = 90_000;
const POLL_MS = 150;

function fixture(t) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "wag-stampread-"));
  const repos = path.join(sandbox, "repos");
  const projects = [];
  const branches = new Map();
  for (const name of PROJECTS) {
    const repo = path.join(repos, name);
    mkdirSync(repo, { recursive: true });
    git(repo, "init", "-q", "-b", "master");
    configureRepo(repo);
    writeFileSync(path.join(repo, "seed.txt"), `${name}\n`, "utf8");
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", `seed ${name}`);
    const branch = `20261220_1010_KEY-8_${name}_container`;
    git(repo, "branch", branch);
    branches.set(name, branch);
    projects.push({ name, path: slash(repo), mainBranch: "master", turnoverBranches: [{ branch, key: `task ${name}` }], turnoverPolicy: "free" });
  }
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  return { sandbox, repos, projects, branches };
}

const checkedAtOf = (project) => String(project?.turnoverCheckedAt || project?.turnoverRef?.checkedAt || "");
const projectOf = (state, name) => (state.projects || []).find((p) => p.name === name) || null;
const diagnostics = async (base) => (await (await fetch(`${base}/api/diagnostics`)).json())?.snapshot || null;

// THE PANEL'S OWN EVENT STREAM, as the write's witness. Returns the map it fills and the stop that closes it.
function watchProjectFrames(base, names) {
  const writes = new Map(); // `${project}|${checkedAt}` -> ms the frame arrived
  const ac = new AbortController();
  const reading = (async () => {
    try {
      const res = await fetch(`${base}/api/stream`, { signal: ac.signal, headers: { accept: "text/event-stream" } });
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let cut;
        while ((cut = buf.indexOf("\n\n")) !== -1) {
          const block = buf.slice(0, cut);
          buf = buf.slice(cut + 2);
          if (!/^event: project$/m.test(block)) continue;
          const data = (block.match(/^data: ([\s\S]*)$/m) || [])[1] || "";
          let evt;
          try {
            evt = JSON.parse(data);
          } catch {
            continue; // a keepalive or a comment frame, not a record
          }
          const p = evt.project || {};
          const checkedAt = String(p?.turnoverRef?.checkedAt || "");
          if (!names.has(p.name) || !checkedAt) continue;
          const key = `${p.name}|${checkedAt}`;
          if (!writes.has(key)) writes.set(key, Date.now());
        }
      }
    } catch {
      /* the test closes the stream when it has finished reading */
    }
  })();
  return {
    writes,
    stop: async () => {
      ac.abort();
      await reading.catch(() => {});
    },
  };
}

async function readEvery(base, names, forMs, { enough = null, maxMs = forMs } = {}) {
  const reads = [];
  const started = Date.now();
  for (;;) {
    const elapsed = Date.now() - started;
    if (elapsed >= maxMs) break;
    if (elapsed >= forMs && (typeof enough !== "function" || enough(reads, Date.now()))) break;
    // THE INSTANT THE POLL ASKED, kept beside the instant it was answered. A read can take seconds on this host while
    // the pass holds the loop in a git spawn, and the claim this file makes is about the READ AFTER THE WRITE: an
    // answer to a request that was already in flight when the write landed describes a board built before it, so
    // dating the sample by the answer measures the read loop's latency instead of the board's text.
    const askedAt = Date.now();
    try {
      const r = await fetch(`${base}/api/state`);
      if (r.ok) {
        const state = await r.json();
        const byProject = {};
        for (const name of names) byProject[name] = checkedAtOf(projectOf(state, name));
        reads.push({ askedAt, at: Date.now(), ok: true, projects: (state.projects || []).length, byProject });
      } else {
        reads.push({ askedAt, at: Date.now(), ok: false, status: r.status, projects: 0, byProject: {} });
      }
    } catch (error) {
      reads.push({ askedAt, at: Date.now(), ok: false, status: String(error?.message || error), projects: 0, byProject: {} });
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return reads;
}

// THE WRITES THE COUNTER'S BRACKET WILL HOLD, counted the way the assertion further down counts them: a stamp whose
// own `checkedAt` is at or after the baseline answer and far enough before the read that stopped the window for its
// drop to be in the delta. The window's stop condition uses this, so it asks for exactly the samples it will assert.
function writesInBracket(writes, baselineAt, now) {
  let count = 0;
  for (const key of writes.keys()) {
    const wroteAt = Date.parse(key.split("|")[1]);
    if (wroteAt >= baselineAt && wroteAt <= now - LAG_BOUND_MS) count += 1;
  }
  return count;
}

test("the stamp write drops the board text: the read after it carries that stamp, and no field is lost", async (t) => {
  const fx = fixture(t);
  const panel = await boot({
    config: {
      scanRoots: [slash(fx.repos)],
      projects: fx.projects,
      assistant: { enabled: false },
      // The check's own 10 s guard, and a pass cadence fast enough that the loop spends its wall clock inside a
      // "full scan" - which is the 10 s floor the defect's worst samples were measured under.
      turnoverCheckSeconds: 10,
      worktreeSeconds: 5,
      midSeconds: 5,
      dormantSeconds: 5,
      slowSeconds: 5,
    },
  });
  const names = new Set(PROJECTS);

  // THE WARM-UP IS A REAL WAIT: the board must have carried a stamp at all before a stamp write can be measured
  // late. A boot that never wrote one would otherwise pass the window with nothing in it. The bound is generous
  // because this file also runs in the batch, where eight files share the host: measured in `npm run test:changed`,
  // the fixture panel's loop stalled 4 to 6 s at a time and /api/state took 4760 ms, so the first pass took longer
  // than the 45 s this used to allow - the host's load, never the panel's silence.
  await waitForState(
    panel.base,
    (s) => PROJECTS.some((name) => checkedAtOf(projectOf(s, name))),
    "a turnover stamp reached the board",
    {
      panel,
      timeout: 90_000,
      stallAfter: 60_000,
      watch: (s) => PROJECTS.map((name) => `${name}=${checkedAtOf(projectOf(s, name)) || "none"}`).join(" "),
    },
  );

  // THE BASELINE, AND THE INSTANT IT WAS ANSWERED. `diagnostics()` reads the counter while it builds the answer, so
  // `baselineAt` (taken the moment the answer is in hand) is the earliest instant a `checkedAt` can name and still be
  // a write this baseline did NOT pay for. The after read gets the same instant taken BEFORE it is asked, less the
  // settle below: between `checkedAt` and the stamp write the pass still has its own work, and a write whose drop
  // landed after the answer would be a drop the delta does not hold.
  const before = await diagnostics(panel.base);
  const baselineAt = Date.now();
  const stream = watchProjectFrames(panel.base, names);
  const reads = await readEvery(panel.base, PROJECTS, WINDOW_MS, {
    // THE WINDOW CLOSES ON A SETTLED COUNTER: enough writes inside the bracket, and the last one old enough that the
    // reads after it have had their chance to answer. Without the settle the newest write would be sampled with no read
    // left to carry it, and the file would report a defect where it had simply stopped listening.
    enough: (_got, now) => {
      const seen = [...stream.writes.values()];
      const last = seen.length ? Math.max(...seen) : null;
      return writesInBracket(stream.writes, baselineAt, now) >= SAMPLES_MIN && (last === null || now - last >= LAG_BOUND_MS);
    },
    maxMs: WINDOW_MAX_MS,
  });
  await stream.stop();
  const afterAskedAt = Date.now();
  const afterSnap = await diagnostics(panel.base);

  // ---- THE SAMPLES. One row per stamp the panel WROTE while the read was being polled. THE READ AFTER IT IS A READ
  // ASKED AFTER IT: a request already in flight when the write landed is answered from a board built before it, and
  // counting that answer as late measures the loop's own latency (measured here: /api/state answered a stamp 3529 ms
  // "late" on a read that had been asked 3 s before the stamp was written). A write the window holds no read after is
  // not a sample - there is nothing that could have answered it.
  const samples = [];
  for (const [key] of stream.writes) {
    const [name, checkedAt] = key.split("|");
    // THE WRITE'S OWN INSTANT DATES IT (`checkTurnoverRefs` takes `checkedAt` immediately before the stamp writes), and
    // a write the BASELINE already paid for is not a sample: a stamp whose `checkedAt` precedes the baseline answer may
    // have had its drop counted by the counter that answer read.
    const wroteAt = Date.parse(checkedAt);
    if (!(wroteAt >= baselineAt)) continue;
    const after = reads.filter((r) => r.askedAt > wroteAt);
    if (!after.length) continue; // the window holds no read asked after this write: nothing could have answered it
    const first = after.find((r) => r.byProject[name] === checkedAt);
    samples.push({
      name,
      checkedAt,
      lagMs: first ? first.askedAt - wroteAt : Infinity,
      // HOW MANY ANSWERS STILL SAID THE OLD THING. This is the defect in one number: the poll is answered by a text
      // built before the write, so it keeps naming the previous stamp until the floor's rebuild lands.
      staleAnswers: after.filter((r) => r.byProject[name] !== checkedAt && (!first || r.askedAt < first.askedAt)).length,
    });
  }
  samples.sort((a, b) => a.lagMs - b.lagMs);
  const spanMs = reads[reads.length - 1].at - reads[0].askedAt;
  const describe = () => samples.map((s) => `${s.name} lag ${s.lagMs}ms, ${s.staleAnswers} stale answers`).join("\n  ");
  const worst = samples.reduce((top, s) => Math.max(top, s.lagMs), -Infinity);

  assert.ok(
    samples.length >= SAMPLES_MIN,
    `the window has to hold several stamp writes to measure anything: saw ${samples.length} in ${spanMs}ms ` +
      `(guaranteed ${WINDOW_MS}ms, ceiling ${WINDOW_MAX_MS}ms, ${stream.writes.size} write(s) witnessed)\n  ${describe()}`,
  );
  // EVERY SAMPLE, not the median: one answer ten seconds late is exactly the read this row fixes, and a median or a
  // p90 would let it through.
  for (const sample of samples) {
    assert.ok(
      sample.lagMs <= LAG_BOUND_MS,
      `${sample.name}'s stamp ${sample.checkedAt} was written and /api/state carried it ${sample.lagMs}ms later, over the ${LAG_BOUND_MS}ms bound (the cached board text was answered instead; the floor is 3000ms idle / 10000ms under a pass)\n  ${describe()}`,
    );
    assert.ok(
      sample.staleAnswers <= 1,
      `${sample.name}'s stamp ${sample.checkedAt} was preceded by ${sample.staleAnswers} /api/state answers still carrying the previous stamp\n  ${describe()}`,
    );
  }

  // ---- THE WRITE REALLY DID DROP THE TEXT, COUNTED AGAINST THE WRITES THE COUNTER CAN PROVE.
  //
  // `textDrops` counts `dropText` calls on the state text cache, so a stamp write that drops once per write takes it up
  // by at least one. WHAT IT MUST NOT BE COUNTED AGAINST IS A WRITE THE BASELINE ALREADY PAID FOR: the samples above
  // are keyed by the frame's ARRIVAL, and a frame carries a stamp written before the baseline as readily as one written
  // after it (a project frame is emitted for every change to the record, not only for the stamp). So the count below
  // is the writes the panel's own clock places inside the bracket the two diagnostics reads put around them: a write
  // whose `checkedAt` is at or after the answer that read the baseline, and far enough before the after read that its
  // drop is in the delta. Every one of those must have dropped. This is the half that names the FIX rather than its
  // effect, and it is the number the arrival-keyed count could not hold on the day it moved 3 -> 18.
  assert.ok(before && Number.isFinite(before.textDrops), "GET /api/diagnostics reports the state text cache");
  const dropped = Number(afterSnap?.textDrops) - Number(before.textDrops);
  // THE SETTLE IS THE TAIL'S OWN BOUND. `checkedAt` precedes the stamp write, and the write precedes its drop, so the
  // last LAG_BOUND_MS of the window is not a claim this file can make - the same reason a write in the last
  // LAG_BOUND_MS of the read window is not a lag sample.
  const bracketed = [];
  for (const key of stream.writes.keys()) {
    const [name, checkedAt] = key.split("|");
    const wroteAt = Date.parse(checkedAt);
    if (!(wroteAt >= baselineAt && wroteAt <= afterAskedAt - LAG_BOUND_MS)) continue;
    bracketed.push({ name, checkedAt });
  }
  const bracketedList = () => bracketed.map((w) => `${w.name}@${w.checkedAt}`).join(" ") || "(none)";
  assert.ok(
    bracketed.length >= SAMPLES_MIN,
    `the counter's bracket has to hold several stamp writes to prove anything: it holds ${bracketed.length} of the ` +
      `${stream.writes.size} write(s) the stream witnessed (baseline answered ${new Date(baselineAt).toISOString()}, ` +
      `after read asked ${new Date(afterAskedAt).toISOString()})\n  bracketed: ${bracketedList()}`,
  );
  assert.ok(
    dropped >= bracketed.length,
    `each of the ${bracketed.length} stamp writes inside the counter's bracket must drop the board text: textDrops ` +
      `moved ${before.textDrops} -> ${afterSnap?.textDrops}, ${dropped} drop(s) for ${bracketed.length} write(s)\n  ` +
      `bracketed: ${bracketedList()}\n  ${describe()}`,
  );

  // ---- THE ANSWER NEVER LOST A CORNER. A drop ends the build in flight and takes the text away; the read has to keep
  // answering, with the whole board, all the way through. Every read in the window is asserted, not a sample of them.
  assert.deepEqual(reads.filter((r) => !r.ok), [], "every /api/state in the window answered 200");
  assert.deepEqual(
    reads.filter((r) => r.projects < PROJECTS.length),
    [],
    `every answer carried all ${PROJECTS.length} projects`,
  );
  assert.ok(reads.length >= 100, `the window holds a read every ${POLL_MS}ms: saw ${reads.length} over ${spanMs}ms`);

  // ---- THE SAME FIELDS. The drop is a cache instruction, not a change to the stamp: every field the board draws is
  // still there, and it is still the resolver's own answer. The project is one the panel HAS checked - the stream holds
  // a write for it - because a pass over the eight projects may not have reached the first one by the end of the
  // window on a loaded host, and which project a pass reaches first is the host's business, not the stamp's.
  const state = await (await fetch(`${panel.base}/api/state`)).json();
  const name = String([...stream.writes.keys()][0] || "").split("|")[0] || PROJECTS[0];
  const project = projectOf(state, name);
  const stamp = project?.turnoverRef || null;
  assert.ok(stamp, `${name} still carries its turnover stamp`);
  for (const key of ["checkedAt", "byBranch", "absent", "released", "noTree", "renamed", "retired", "waiting", "notStamped", "clocks"]) {
    assert.ok(Object.prototype.hasOwnProperty.call(stamp, key), `the stamp still carries ${key}`);
  }
  assert.equal(checkedAtOf(project), stamp.checkedAt, "the age the chip draws is the stamp's own checkedAt");
  assert.match(stamp.checkedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "checkedAt is still the ISO instant the pass took");
  const byBranch = stamp.byBranch[fx.branches.get(name).toLowerCase()];
  assert.ok(byBranch, "byBranch is still keyed by the branch name the list carries");
  for (const key of ["state", "branch", "sha", "at"]) assert.ok(key in byBranch, `the resolved entry still carries ${key}`);
  assert.equal(byBranch.branch, fx.branches.get(name), "the entry names the live branch");
  assert.deepEqual(stamp.absent, [], "a live container is not reported absent");
  assert.equal((project.turnoverAbsent || []).length, 0, "the view carries no absent row for a live container");
  assert.ok(
    (project.turnoverBranches || []).some((row) => String(row.branch || "") === fx.branches.get(name)),
    "the live container is still offered as a base for a cut",
  );

  // ---- THE MEASUREMENT ITSELF, for the log line of a run that reads this file's output.
  console.log(
    `stamp writes measured: ${samples.length} (${bracketed.length} inside the counter's bracket), worst lag ${worst}ms (bound ${LAG_BOUND_MS}ms), textDrops ${before.textDrops} -> ${afterSnap?.textDrops} for ${bracketed.length} write(s), ${reads.length} reads all 200 with ${PROJECTS.length} projects\n  ${describe()}`,
  );
});
