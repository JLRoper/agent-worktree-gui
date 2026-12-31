// THE SNAPSHOT'S PHASES, UNDER A LOAD OF REAL READS WITH A WRITE ARRIVING (queue row 1641).
//
//   node tools/measure-snapshot-phases.mjs --base http://127.0.0.1:7391 --out <file.json> [--seconds 45]
//   node tools/measure-snapshot-phases.mjs --base <sandbox> --series docs/metrics/panel-series.jsonl --host quiet
//
// WHAT IT IS. A read-and-write harness against a panel that is already serving: it boots nothing and changes no product
// file. The write it makes is the panel's own `POST /api/settings/scan {mode:"all"}` - a real whole-board write that
// drops both memoised texts, arms the commit and broadcasts, with no side effect beyond a config value that is already
// "all". Point it at a SANDBOX panel, never at the one the reader is using.
//
// THE SERIES (queue row 1690). `--series <file>` appends one line per metric this run measured - `/api/state`'s p95
// under load, the panel's own snapshot build p50 and p95, and the write's p50 - to a JSONL series in the format
// tools/metric-series.mjs owns. `--host quiet|shared` is the host state the line carries, and it defaults to `shared`:
// a line that claims quiet without being told is the one claim this file must not make. The commit and version are read
// at write time, and a run that cannot read either appends nothing rather than a number with no landing. A metric whose
// sample count the run cannot state is refused by the same rule the file enforces.
//
// WHY THESE READS. They are the four the page and the dock poll (`/api/state` 4-5 s, `/api/jobs` 1-5 s,
// `/api/assistant/queue` 20 s, `/api/clarify/history` 4 s), each on its own worker, so the write arrives while reads are
// genuinely in flight rather than between them.
//
// WHAT IS MEASURED, and by whom:
//   cold       one request per route, in sequence, on a quiet board. The reader-visible latency of each read.
//   load       every request's own wall time, per route: p50 / p95 / max. This is the arm the two builds are compared on.
//   writes     the POST's own wall time - it is the write's turn, so it carries the commit. p50 / p95 / max.
//   server     what the panel says about itself before and after: `/api/stats` snapshot (builds, textMisses, textPatches,
//              the build-time series the cache keeps) and `/api/diagnostics` (loopLag stalls, sync phase ledger,
//              memory line). Quoted as before/after deltas, never inferred from the client side.
//   stalls     loopLag's stall count and its 1 m / 10 m maxima, read at both ends: an event-loop stall is the thing a
//              reader feels as "the board froze", and it cannot be seen from a request's own clock alone.
//
// Exit code 0 whatever the numbers say: this is a probe, not a gate.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { appendMeasurement } from "./metric-series.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const BASE = String(opt("--base", "http://127.0.0.1:7391")).replace(/\/$/, "");
const OUT = opt("--out", "");
const SERIES = opt("--series", "");
// A sentence the caller adds about the fixture the arm ran on (the board's size, its job store), because the harness
// can see the arm's shape and not the panel's. It rides beside the built note, never instead of it.
const NOTE = String(opt("--note", "")).trim();
// THE HOST STATE IS ASKED FOR, NEVER INFERRED. `shared` is the default because it is the claim that cannot be wrong
// without being told: a quiet line on a box another run was also measuring on is the one error this series exists to
// stop. A value that is neither is a usage error, and the run says so before it measures anything.
const HOST = String(opt("--host", "shared")).trim().toLowerCase();
const SECONDS = Math.max(5, Number(opt("--seconds", 45)) || 45);
const WRITE_EVERY_MS = Math.max(200, Number(opt("--write-every", 1200)) || 1200);
const WORKERS = Math.max(1, Number(opt("--workers", 4)) || 4);
// A READ-ONLY ARM: the same instrument against a panel that must not be written to (the reader's own board). The write
// arm is what proves the commit path, so a read-only run says so in its own result rather than reporting zero writes as
// a finding.
const READ_ONLY = argv.includes("--read-only");

const READ_ROUTES = ["/api/state", "/api/jobs", "/api/assistant/queue", "/api/clarify/history"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowMs = () => Number(process.hrtime.bigint()) / 1e6;
const round = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

function percentile(values, q) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1));
  return sorted[index];
}
const summarise = (values) => ({
  n: values.length,
  p50: round(percentile(values, 0.5)),
  p95: round(percentile(values, 0.95)),
  max: values.length ? round(Math.max(...values)) : null,
  mean: values.length ? round(values.reduce((a, b) => a + b, 0) / values.length) : null,
});

// EVERY REQUEST IS BOUNDED. A stalled panel is exactly the board this measures, and `fetch` with no timeout waits
// forever: the first run against the live board sat on one cold read for minutes. A timed-out request is recorded as
// status -2 with its own ms, so a slow arm reads as slow rather than as a harness that hung.
const REQUEST_TIMEOUT_MS = Math.max(1000, Number(opt("--request-timeout", 20_000)) || 20_000);

async function timed(route, init = null) {
  const startedAt = nowMs();
  let status = 0;
  let bytes = 0;
  try {
    const res = await fetch(`${BASE}${route}`, { ...(init || {}), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    status = res.status;
    const body = await res.text();
    bytes = body.length;
  } catch (err) {
    status = err?.name === "TimeoutError" ? -2 : -1;
    bytes = 0;
  }
  return { route, status, bytes, ms: nowMs() - startedAt };
}

async function serverRead(route) {
  try {
    const res = await fetch(`${BASE}${route}`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// A compact, comparable view of what the panel reports about itself. Both builds answer the fields that exist in both;
// a build that has the newer series says so in `snapshot.builds`.
function serverFacts(stats, diagnostics) {
  const snapshot = stats?.snapshot || {};
  const board = stats?.board || {};
  const loopLag = diagnostics?.loopLag || {};
  const phases = diagnostics?.syncPhases || null;
  return {
    snapshot: {
      lastBuildMs: snapshot.lastBuildMs ?? null,
      builds: snapshot.builds || null,
      textMisses: snapshot.textMisses ?? null,
      textPatches: snapshot.textPatches ?? null,
      textDrops: snapshot.textDrops ?? null,
      textBuilding: snapshot.textBuilding ?? null,
      generation: snapshot.generation ?? null,
      textGeneration: snapshot.textGeneration ?? null,
    },
    board: { lastBuildMs: board.lastBuildMs ?? null, textMisses: board.textMisses ?? null },
    buildCoalescer: diagnostics?.buildCoalescer || null,
    loopLag: {
      samples: loopLag.samples ?? null,
      maxMs: loopLag.maxMs ?? null,
      maxMs1m: loopLag.maxMs1m ?? null,
      maxMs10m: loopLag.maxMs10m ?? null,
      stalls: loopLag.stalls ?? null,
      descheduled: loopLag.descheduled ?? null,
      warnMs: loopLag.warnMs ?? null,
    },
    syncPhases: phases
      ? {
          count: phases.count ?? null,
          maxMs: phases.maxMs ?? null,
          byPhase: phases.byPhase || null,
          recent: Array.isArray(phases.recent) ? phases.recent.slice(-8) : null,
        }
      : null,
    memory: diagnostics?.memoryWatch
      ? {
          heapUsed: diagnostics.memoryWatch.heapUsed ?? null,
          heapTotal: diagnostics.memoryWatch.heapTotal ?? null,
          rss: diagnostics.memoryWatch.rss ?? null,
          warned: diagnostics.memoryWatch.warned ?? null,
          retainedBytes: diagnostics.memoryWatch.retainedBytes || null,
          largestSpace: diagnostics.memoryWatch.largestSpace || null,
        }
      : null,
  };
}

// THE LANDING THE LINE CARRIES. Read at write time from the tree the harness runs in: a measurement with no commit
// cannot be reproduced, and a version guessed from anywhere but package.json is a claim about a release this run did
// not read.
function landingFacts() {
  try {
    const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", timeout: 10_000 }).trim();
    const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
    if (!/^[0-9a-f]{7,40}$/.test(commit)) return { error: `git rev-parse HEAD answered "${commit}", which is not a commit id` };
    if (!version) return { error: "package.json carries no version" };
    return { commit, version };
  } catch (err) {
    return { error: err?.message || String(err) };
  }
}

// APPEND WHAT THIS RUN MEASURED, one line per metric. A value the panel did not report is not written at all (a null is
// not a measurement), and a metric with no sample count is left to the format's own refusal so the line never becomes
// a rumour with a timestamp.
function appendSeries(result) {
  const facts = landingFacts();
  const series = { file: SERIES, host: HOST, appended: [], refused: [] };
  if (facts.error) {
    series.refused.push({ metric: "*", why: `the landing cannot be read, so nothing was appended: ${facts.error}` });
    return series;
  }
  const tool = `node tools/measure-snapshot-phases.mjs ${argv.join(" ")}`.trim();
  // WHAT THE NUMBER WAS MEASURED ON, in the line's own words: the fixture is the half two numbers from two panels
  // cannot carry, and a series mixing a live fleet with a sandbox would compare them as if they were one board.
  const coldState = result.cold.find((c) => c.route === "/api/state");
  const note = [
    `${BASE}, ${SECONDS} s, ${result.workers.length} read worker(s), ` +
      `${result.writes.readOnly ? "read-only (no write arm)" : `one real write every ${WRITE_EVERY_MS} ms`}, ` +
      `cold /api/state ${coldState ? `${coldState.bytes} B` : "not read"}`,
    NOTE,
  ]
    .filter(Boolean)
    .join("; ");
  const at = new Date().toISOString();
  const builds = result.server.after.snapshot.builds || null;
  const stateLoad = result.load["/api/state"] || null;
  const wanted = [
    { metric: "state.read.p95", value: stateLoad?.p95 ?? null, unit: "ms", samples: stateLoad?.n ?? null },
    { metric: "snapshot.build.p50", value: builds?.p50Ms ?? null, unit: "ms", samples: builds?.samples ?? null },
    { metric: "snapshot.build.p95", value: builds?.p95Ms ?? null, unit: "ms", samples: builds?.samples ?? null },
  ];
  if (!result.writes.readOnly) {
    wanted.push({ metric: "write.commit.p50", value: result.writes.p50 ?? null, unit: "ms", samples: result.writes.count ?? null });
  }
  for (const w of wanted) {
    if (w.value == null) {
      series.refused.push({ metric: w.metric, why: "the panel did not report a value for it in this run, so no line was written" });
      continue;
    }
    const out = appendMeasurement(SERIES, {
      at,
      commit: facts.commit,
      version: facts.version,
      metric: w.metric,
      value: w.value,
      unit: w.unit,
      samples: w.samples,
      host: HOST,
      tool,
      note,
      reconstructed: false,
    });
    if (out.ok) series.appended.push({ metric: w.metric, value: w.value, unit: w.unit, samples: w.samples });
    else series.refused.push({ metric: w.metric, why: out.problems.join("; ") });
  }
  return series;
}

async function main() {
  if (!["quiet", "shared"].includes(HOST)) {
    console.log(`measure-snapshot-phases: --host ${JSON.stringify(opt("--host"))} is neither "quiet" nor "shared" - nothing was measured`);
    process.exitCode = 1;
    return;
  }
  const startedAtIso = new Date().toISOString();
  const before = serverFacts(await serverRead("/api/stats"), await serverRead("/api/diagnostics"));

  // COLD: one request per route, in sequence, nothing else running.
  const cold = [];
  for (const route of READ_ROUTES) cold.push(await timed(route));
  const coldBoard = await timed("/api/board");

  // LOAD: one worker per read route, each looping; a write every WRITE_EVERY_MS.
  const latencies = Object.fromEntries(READ_ROUTES.map((r) => [r, []]));
  const writeLatencies = [];
  const statuses = {};
  let writes = 0;
  let stopping = false;
  const deadline = nowMs() + SECONDS * 1000;
  const workers = READ_ROUTES.slice(0, WORKERS).map(async (route) => {
    while (!stopping && nowMs() < deadline) {
      const out = await timed(route);
      latencies[route].push(out.ms);
      statuses[`${route} ${out.status}`] = (statuses[`${route} ${out.status}`] || 0) + 1;
      await sleep(120);
    }
  });
  const writer = (async () => {
    if (READ_ONLY) return;
    while (!stopping && nowMs() < deadline) {
      const out = await timed("/api/settings/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "all" }),
      });
      writes += 1;
      writeLatencies.push(out.ms);
      statuses[`write ${out.status}`] = (statuses[`write ${out.status}`] || 0) + 1;
      await sleep(WRITE_EVERY_MS);
    }
  })();
  await Promise.all([...workers, writer]);
  stopping = true;

  await sleep(1500); // let the last build land so the after-read sees it
  const after = serverFacts(await serverRead("/api/stats"), await serverRead("/api/diagnostics"));

  const result = {
    base: BASE,
    startedAt: startedAtIso,
    seconds: SECONDS,
    workers: READ_ROUTES.slice(0, WORKERS),
    writeEveryMs: WRITE_EVERY_MS,
    cold,
    coldBoard,
    load: Object.fromEntries(Object.entries(latencies).map(([route, values]) => [route, summarise(values)])),
    readOnly: READ_ONLY,
    writes: { count: writes, readOnly: READ_ONLY, ...summarise(writeLatencies) },
    statuses,
    server: { before, after },
    buildSeries: after.snapshot.builds || null,
    phases: after.syncPhases?.byPhase || null,
  };
  // THE SERIES LINE IS WRITTEN BEFORE THE RESULT IS PRINTED, so a reader of this output can see what the file got.
  if (SERIES) result.series = appendSeries(result);
  console.log(JSON.stringify(result, null, 1));
  if (OUT) {
    mkdirSync(path.dirname(OUT), { recursive: true });
    writeFileSync(OUT, `${JSON.stringify(result, null, 1)}\n`);
  }
}

await main();
