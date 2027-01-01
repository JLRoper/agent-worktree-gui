// tools/measure-push-churn.mjs - what one write's push allocates, pass by pass, on a board of the live shape.
//
// WHY. Queue row 1822 read a heap climb from about 300 MB to 635 MB with 361 MB of large_object_space, then the same
// panel back at 307 MB. A climb that recovers is not a leak until a measurement says so, and the panel's retained
// readout names SETS (clientRowPrints, jobs.store, activity.memo) - not the transient bytes a push allocates. This
// tool measures the other half: per pass, how many bytes of row-print text one push builds, and what the heap does
// under a storm of writes.
//
// WHAT IT DRIVES. The panel's own modules, in the order broadcastSnapshot runs them:
//
//   snapshotRowPrints(snap)                    the ledger the delta compares against
//   snapshotBaseline(snap, { rowPrints })      the same prints, per row
//   snapshotDelta(baseline, snap, ...)         what a tab is sent
//   stateSequence.observe(snap)                the sequence a poll names (fingerprints every unit)
//   frameParts.textFor(snap, { prints })       the frame text, per-project blobs
//
// Two arms, one process, one board:
//
//   today   every consumer computes its own prints: observe fingerprints all 731 rows again, and the frame build
//           does too - three full print passes beside the baseline.
//   shared  the pass's own map is handed to observe and to the frame build - one print pass per push.
//
// The difference is the number the row is about: bytes allocated per push, and the peak a storm reaches before a
// major GC reclaims it.
//
// READ:
//   node tools/measure-push-churn.mjs --state <a saved /api/state body.json> [--pushes 40] [--sample-every 5]
//   node tools/measure-push-churn.mjs --panel http://127.0.0.1:7331 --pushes 40
//   node tools/measure-push-churn.mjs --state board.json --json out.json
//
// The state file is an ARGUMENT, never a default: a machine's own path written into a tracked file is what
// tools/absolute-paths.mjs refuses. The file is read, never written, and nothing here talks to a store or a socket
// unless `--panel` names one.
import { readFileSync, writeFileSync } from "node:fs";
import v8 from "node:v8";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { snapshotDelta, snapshotBaseline, snapshotRowPrints, createStateSequence } from "../lib/snapshot-delta.js";
import { createFrameParts } from "../lib/frame-parts.js";

const MB = 1024 * 1024;

function usage(why) {
  if (why) process.stderr.write(`measure-push-churn: ${why}\n`);
  process.stderr.write(
    "usage: node tools/measure-push-churn.mjs --state <saved /api/state body.json> [--panel <url>] " +
      "[--pushes 40] [--sample-every 5] [--json <out>]\n",
  );
  process.exit(2);
}

const args = process.argv.slice(2);
const opt = (name, fallback = null) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const num = (name, fallback) => {
  const raw = opt(name);
  const value = raw === null ? NaN : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

const statePath = opt("state");
const panel = opt("panel");
if (!statePath && !panel) usage("one of --state or --panel is required");
const pushes = num("pushes", 40);
const sampleEvery = num("sample-every", 5);
const repeats = num("repeats", 1);
const jsonOut = opt("json");

const spaceBytes = (name) => {
  const space = v8.getHeapSpaceStatistics().find((s) => s.space_name === name);
  return space ? space.space_size : 0;
};
const sample = (label) => {
  const usageNow = process.memoryUsage();
  return {
    label,
    heapUsed: usageNow.heapUsed,
    heapTotal: usageNow.heapTotal,
    rss: usageNow.rss,
    external: usageNow.external,
    oldSpace: spaceBytes("old_space"),
    largeObjectSpace: spaceBytes("large_object_space"),
  };
};
const gc = () => {
  if (typeof global.gc !== "function") throw new Error("run with --expose-gc: this tool measures what a major GC leaves");
  global.gc();
  global.gc();
};
// The bytes the print ledger holds, measured the way server.js's smallMapBytes measures it: both halves of every
// entry, plus a fixed per-entry overhead.
const mapBytes = (map) => {
  let total = 0;
  for (const [key, value] of map) total += key.length * 2 + value.length * 2 + 64;
  return total;
};
// The bytes every print in one baseline holds - panes, project fields, rows and job cards - measured the way the
// ledger above is. This is the ruler the "how much did this push serialise" figure is read against.
const baselineBytes = (baseline) => {
  if (!baseline || baseline.wagSnapshotBaseline !== true) return 0;
  let total = 0;
  const add = (key, print) => {
    total += key.length * 2 + String(print).length * 2 + 64;
  };
  for (const key of Object.keys(baseline.panes || {})) add(key, baseline.panes[key]);
  for (const project of baseline.projects || []) {
    for (const key of Object.keys(project.fields || {})) add(key, project.fields[key]);
    for (const row of project.rows || []) add(`${project.name}::${row.path}`, row.print);
  }
  for (const job of baseline.jobs || []) add(String(job.id), job.print);
  return total;
};

async function boardFrom() {
  if (statePath) return JSON.parse(readFileSync(path.resolve(statePath), "utf8"));
  const res = await fetch(`${panel}/api/state`);
  if (!res.ok) throw new Error(`GET ${panel}/api/state answered ${res.status}`);
  return res.json();
}

// The snapshot the panel builds: projects with their rows, the panes, the job cards.
const shape = (board) => ({
  ...board,
  projects: (board.projects || []).map((project) => ({ ...project, worktrees: project.worktrees || [] })),
  jobs: board.jobs || [],
});

const board = shape(await boardFrom());
const rows = board.projects.reduce((n, project) => n + project.worktrees.length, 0);
if (!rows) usage("the board has no rows: nothing to print, so nothing to measure");

// ONE PUSH, arm by arm. `shared` is the landing's shape: the pass's prints are handed to observe and to the frame
// build. `today` is what the composition root did when the row was filed: each of them prints the board again.
function push(pass, state, { shared, frame }) {
  const startedAt = performance.now();
  const rowPrints = snapshotRowPrints(state.snap);
  const printBytes = mapBytes(rowPrints);
  const afterPrints = performance.now();
  const baseline = snapshotBaseline(state.snap, { rowPrints });
  const afterBaseline = performance.now();
  const delta = snapshotDelta(state.baseline, state.snap, { printOf: state.ledger, rowPrints });
  const lean = delta ? JSON.stringify({ type: "snapshot", delta: true, data: delta }) : "";
  const afterDelta = performance.now();
  // The sequence a poll names. Today it is handed the snapshot alone, so it fingerprints every unit itself - the
  // rows included, which is the whole cost. The landing hands it what the push already measured on this state: the
  // ledger, and the baseline's own prints (server.js's push call, `stateSequence.observe(snap, { rowPrints, baseline })`).
  pass.sequence.observe(state.snap, shared ? { rowPrints, baseline } : undefined);
  const afterObserve = performance.now();
  // The frame text, built only when a full frame is needed - a classic tab, an attach, or a delta that is not
  // smaller than the frame it replaces. `frame` arms measure that write; `lean` arms are the delta-only push a lean
  // tab receives, which is what a write storm between polls mostly is.
  const text = frame ? pass.parts.textFor(state.snap, { prints: shared ? rowPrints : snapshotRowPrints(state.snap) }) : null;
  const afterText = performance.now();
  state.ledger.clear();
  for (const [key, value] of rowPrints) state.ledger.set(key, value);
  state.baseline = baseline;
  return {
    printBytes,
    textBytes: text ? text.length : 0,
    frameBytes: lean.length,
    ms: {
      prints: afterPrints - startedAt,
      baseline: afterBaseline - afterPrints,
      delta: afterDelta - afterBaseline,
      observe: afterObserve - afterDelta,
      text: afterText - afterObserve,
      total: afterText - startedAt,
    },
  };
}

function arm(name, { shared, frame }) {
  gc();
  const start = sample("start");
  const state = { snap: structuredClone(board), ledger: new Map(), baseline: null };
  const pass = { sequence: createStateSequence(), parts: createFrameParts() };
  const series = [start];
  let last = null;
  const t0 = performance.now();
  for (let i = 0; i < pushes; i += 1) {
    // A write moves one row: the drawn fields a todo edit moves, and nothing else. The state object is NEW on every
    // write (the panel drops its cached snapshot on a write and builds another), which is what makes the sequence
    // observe it - a WeakMap keyed on the object, so the same object is a lookup and a new one is a full pass.
    const project = state.snap.projects[i % state.snap.projects.length];
    const row = project.worktrees[i % Math.max(1, project.worktrees.length)];
    if (row) row.ageMs = (Number(row.ageMs) || 0) + 1000;
    state.snap = { ...state.snap };
    last = push(pass, state, { shared, frame });
    if ((i + 1) % sampleEvery === 0 || i === pushes - 1) {
      const units = pass.sequence.stats ? pass.sequence.stats() : null;
      series.push({ ...sample(`push ${i + 1}`), ...last, ledgerCount: state.ledger.size, unitCount: units ? units.units : null });
    }
  }
  const elapsedMs = performance.now() - t0;
  const atEnd = sample("end");
  const sequenceStats = pass.sequence.stats ? pass.sequence.stats() : null;
  // THE DETERMINISTIC FIGURE: the bytes of print text the push serialised, arm by arm. A heap sample depends on where
  // a major GC happens to fall; this does not - it is the sum of what the passes wrote. Every pass writes the same
  // strings the baseline holds (one print per pane, per project field, per row, per job card), so the baseline is the
  // ruler: `rowPrints` is the ledger's share of it and the whole of it is what `observe` writes when it is handed
  // nothing.
  const statePrints = baselineBytes(state.baseline);
  const serialisedBytes =
    (last ? last.printBytes : 0) + (shared && sequenceStats && sequenceStats.printed === 0 ? 0 : statePrints) + (frame && !shared && last ? last.printBytes : 0);
  const retained = { ledger: mapBytes(state.ledger), state: statePrints, sequence: sequenceStats };
  gc();
  const afterGc = sample("end-gc");
  const peak = series.reduce((a, b) => (b.heapUsed > a.heapUsed ? b : a), series[0]);
  const peakLos = series.reduce((a, b) => (b.largeObjectSpace > a.largeObjectSpace ? b : a), series[0]);
  const peakOld = series.reduce((a, b) => (b.oldSpace > a.oldSpace ? b : a), series[0]);
  return {
    arm: name,
    pushes,
    elapsedMs: Math.round(elapsedMs),
    msPerPush: +(elapsedMs / pushes).toFixed(1),
    start,
    atEnd,
    afterGc,
    peak,
    peakLos,
    peakOld,
    climb: peak.heapUsed - start.heapUsed,
    recovered: afterGc.heapUsed - start.heapUsed,
    serialisedBytes,
    retained,
    lastPass: last,
    series,
  };
}

const report = {
  serves: panel || statePath,
  board: {
    projects: board.projects.length,
    rows,
    jobs: board.jobs.length,
    stateBytes: JSON.stringify(board).length,
    rowPrintBytes: mapBytes(snapshotRowPrints(board)),
  },
  repeats,
  // A HEAP SAMPLE DEPENDS ON WHERE A MAJOR GC FALLS, so every arm is run `repeats` times and the median of each figure
  // is the answer. One run of one arm can read a third lower than the next for no reason but the collector's timing.
  arms: [
    arm("lean, today", { shared: false, frame: false }),
    arm("lean, shared", { shared: true, frame: false }),
    arm("full frame, today", { shared: false, frame: true }),
    arm("full frame, shared", { shared: true, frame: true }),
  ].map((one) => {
    if (repeats <= 1) return one;
    const runs = [one];
    for (let r = 1; r < repeats; r += 1) {
      runs.push(arm(one.arm, { shared: one.arm.includes("shared"), frame: one.arm.includes("full frame") }));
    }
    const median = (pick) => {
      const values = runs.map(pick).sort((a, b) => a - b);
      return values[Math.floor(values.length / 2)];
    };
    return {
      ...runs[runs.length - 1],
      climb: median((x) => x.climb),
      recovered: median((x) => x.recovered),
      msPerPush: median((x) => x.msPerPush),
      runs: runs.map((x) => ({ climb: x.climb, recovered: x.recovered, peak: x.peak.heapUsed, peakLos: x.peakLos.largeObjectSpace, peakOld: x.peakOld.oldSpace })),
    };
  }),
};

const pretty = (n) => `${(n / MB).toFixed(1)} MB`;
for (const a of report.arms) {
  process.stdout.write(
    `\n${a.arm}: ${a.pushes} pushes, ${a.msPerPush} ms each\n` +
      `  print text serialised    ${pretty(a.serialisedBytes)} per push (board's row prints ${pretty(report.board.rowPrintBytes)})\n` +
      `  passes per push          prints ${a.lastPass.ms.prints.toFixed(1)}ms  baseline ${a.lastPass.ms.baseline.toFixed(1)}ms  ` +
      `delta ${a.lastPass.ms.delta.toFixed(1)}ms  observe ${a.lastPass.ms.observe.toFixed(1)}ms  text ${a.lastPass.ms.text.toFixed(1)}ms\n` +
      `  heapUsed start           ${pretty(a.start.heapUsed)}\n` +
      `  heapUsed peak            ${pretty(a.peak.heapUsed)} (climb ${pretty(a.climb)} at sample "${a.peak.label}")\n` +
      `  large_object_space peak  ${pretty(a.peakLos.largeObjectSpace)} (at "${a.peakLos.label}")\n` +
      `  old_space peak           ${pretty(a.peakOld.oldSpace)} (at "${a.peakOld.label}")\n` +
      `  after a major GC         ${pretty(a.afterGc.heapUsed)} (${a.recovered >= 0 ? "+" : ""}${pretty(a.recovered)} against the start)\n` +
      `  rss end / after GC       ${pretty(a.atEnd.rss)} / ${pretty(a.afterGc.rss)}\n` +
      `  retained by the pass     ledger ${pretty(a.retained.ledger)}, whole state ${pretty(a.retained.state || 0)}` +
      `${a.retained.sequence ? `, sequence units ${a.retained.sequence.units} (${pretty(a.retained.sequence.printBytes)} of prints, ${a.retained.sequence.printed} value(s) serialised by observe)` : ""}\n` +
      `  samples                  ${a.series.length} at every ${sampleEvery} push(es)\n`,
  );
}
for (let i = 0; i < report.arms.length; i += 2) {
  const before = report.arms[i];
  const after = report.arms[i + 1];
  process.stdout.write(
    `\n${before.arm.replace(", today", "")}: serialised ${pretty(before.serialisedBytes)} -> ${pretty(after.serialisedBytes)} per push, ` +
      `climb ${pretty(before.climb)} -> ${pretty(after.climb)} (${(100 - (after.climb / before.climb) * 100).toFixed(0)} percent less), ` +
      `recovered ${pretty(before.recovered)} -> ${pretty(after.recovered)}\n`,
  );
}

if (jsonOut) {
  writeFileSync(path.resolve(jsonOut), JSON.stringify(report, null, 1));
  process.stdout.write(`json written to ${path.resolve(jsonOut)}\n`);
}
void fileURLToPath;
