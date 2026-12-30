// THE SNAPSHOT'S PHASES, UNDER A LOAD OF REAL READS WITH A WRITE ARRIVING (queue row 1641).
//
//   node tools/measure-snapshot-phases.mjs --base http://127.0.0.1:7391 --out <file.json> [--seconds 45]
//
// WHAT IT IS. A read-and-write harness against a panel that is already serving: it boots nothing and changes no product
// file. The write it makes is the panel's own `POST /api/settings/scan {mode:"all"}` - a real whole-board write that
// drops both memoised texts, arms the commit and broadcasts, with no side effect beyond a config value that is already
// "all". Point it at a SANDBOX panel, never at the one the reader is using.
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
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const BASE = String(opt("--base", "http://127.0.0.1:7391")).replace(/\/$/, "");
const OUT = opt("--out", "");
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

async function main() {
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
  console.log(JSON.stringify(result, null, 1));
  if (OUT) {
    mkdirSync(path.dirname(OUT), { recursive: true });
    writeFileSync(OUT, `${JSON.stringify(result, null, 1)}\n`);
  }
}

await main();
