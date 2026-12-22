// What a whole-board frame build costs, and what a client's first read after the boot actually does: a real CPU
// profile of the server process, the latency a second client sees while that read runs, the read classified from the
// panel's own cache counters, and the build itself quoted from the panel's own phase log.
//
//   node tools/measure-frame-build.mjs --config <panel-config.json> --port 7392 --out <prefix> [--settle-seconds 240]
//
// THERE IS NO COLD ARM HERE, ON PURPOSE (queue row 1400). The arm used to remove the persisted frame from the data
// directory and call the first GET /api/state "the cold read". It stopped being cold when the boot pass began building
// the board itself: server.js starts the boot slice before it walks the fleet (server.js bootSlice.start), the slice's
// first push falls through to broadcastSnapshot with no frame on disk, and broadcastSnapshot calls snapshot() - the
// board object - even with no tab attached. So the first client read finds the object built and either assembles the
// text over it or serves a text it already holds. Two published numbers came out of that arm and neither was a build:
// 94.1 ms in docs/reports/measure-main-loop-3.43.36.html, 77 ms on this row's run (a stale serve).
//
// WHAT IT MEASURES INSTEAD, and why each step is shaped that way:
//
//   1. Boots the panel's own entry point (`server.js`) as a child with `--inspect=0`, so the V8 profiler can be started
//      and stopped from outside without the process exiting. A `--cpu-prof` run only writes its file on a graceful exit,
//      and a killed child writes nothing; the inspector writes what was sampled when asked.
//   2. Waits for the boot pass to finish - not for the clock. A profile taken while the discovery pass walks the fleet
//      is a profile of ~900 git.exe spawns, not of the frame. The wait is bounded by `--settle-seconds` and its verdict
//      is reported (`settle.settled`), because a run whose wait ran out must not read as a settled one.
//   3. Records what the panel had ALREADY built before the tool's first look (GET /api/diagnostics .snapshot.misses,
//      .lastBuildMs, .lastBuiltAt): that marker is what makes the "no cold arm" claim checkable instead of rhetorical.
//   4. Starts the profiler, then makes ONE GET /api/state with the panel's counters read immediately before and after
//      it, and classifies the read from those counters (tools/frame-build-reading.mjs classifyRead): a build, an
//      assembly over a warm object, or a serve - and whether the text it answered with was current.
//   5. While that read is in flight, a second client polls `/api/build` every 25 ms and every answer's latency is
//      recorded: a route whose handler is microseconds answering in seconds is the loop being held, not a slow route.
//   6. Quotes the BUILD from the panel's own phase log (GET /api/diagnostics .syncPhases) with the log's shape stated:
//      phases at or above the threshold only, a ring of the last 20, {phase, ms, at} each. The panel's log lines for
//      the same phases are captured from the child's own output beside it.
//   7. Stops the profiler, writes the `.cpuprofile`, and sums each sample's timeDelta against its node's
//      `callFrame.url:line` for SELF time, grouped into (idle), serialisation, filesystem, store work and the rest.
//
// It writes nothing outside `--scratch` (its own data dir) and stops its child in `finally`.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

import { bootBuildMarker, classifyRead, frameCounts, phasesSince, readPhaseLog } from "./frame-build-reading.mjs";

const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const CONFIG = opt("--config");
const PORT = Number(opt("--port", 7392));
const OUT = opt("--out", path.join(process.cwd(), "frame-build"));
const SETTLE_SECONDS = Number(opt("--settle-seconds", 240));
const ROOT = path.resolve(opt("--root", path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://127.0.0.1:${PORT}`;
const round1 = (n) => Math.round(n * 10) / 10;

if (!CONFIG) {
  console.error("need --config <panel-config.json> (dataDir must be a scratch copy)");
  process.exit(2);
}

// The profile is one JSON document; self time per node id, then per call frame.
function aggregate(profile) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const byId = new Map();
  const deltas = profile.timeDeltas || [];
  for (let i = 0; i < (profile.samples || []).length; i++) {
    const id = profile.samples[i];
    const dt = deltas[i] || 0;
    byId.set(id, (byId.get(id) || 0) + dt);
  }
  const rows = [];
  for (const [id, us] of byId) {
    const n = nodes.get(id);
    if (!n) continue;
    const cf = n.callFrame || {};
    rows.push({ us, fn: cf.functionName || "(anonymous)", url: cf.url || "", line: (cf.lineNumber ?? -1) + 1 });
  }
  rows.sort((a, b) => b.us - a.us);
  const bucket = (r) => {
    const u = r.url || "";
    if (r.fn === "(idle)") return "idle";
    if (r.fn === "(program)" || r.fn === "(root)") return "program";
    if (u.startsWith("node:fs") || u.startsWith("node:internal/fs")) return "fs-builtin";
    if (u.includes("/lib/") || u.endsWith("/server.js") || u.includes("node:internal")) return "app";
    return "other";
  };
  const byBucket = {};
  for (const r of rows) byBucket[bucket(r)] = (byBucket[bucket(r)] || 0) + r.us;
  return {
    totalMs: Math.round(rows.reduce((s, r) => s + r.us, 0) / 1000),
    byBucket: Object.fromEntries(Object.entries(byBucket).map(([k, v]) => [k, Math.round(v / 1000)])),
    top: rows.slice(0, 40).map((r) => ({ ms: Math.round(r.us / 1000), fn: r.fn, url: r.url.replace(/^file:\/\/\//, "").replace(/^.*?([A-Za-z]:[\\/])/, "$1"), line: r.line })),
  };
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let next = 1;
    ws.addEventListener("open", () =>
      resolve({
        send(method, params = {}) {
          const id = next++;
          ws.send(JSON.stringify({ id, method, params }));
          return new Promise((res, rej) => pending.set(id, { res, rej }));
        },
        close: () => ws.close(),
      }),
    );
    ws.addEventListener("error", (e) => reject(new Error("inspector socket: " + (e.message || "error"))));
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
  });
}

const child = spawn(process.execPath, ["--inspect=0", path.join(ROOT, "server.js")], {
  cwd: ROOT,
  env: { ...process.env, PANEL_CONFIG: CONFIG },
  stdio: ["ignore", "pipe", "pipe"],
});

let childOut = "";
let inspectorUrl = null;
child.stdout.on("data", (d) => {
  childOut += String(d);
});
child.stderr.on("data", (d) => {
  childOut += String(d);
  const m = /ws:\/\/[^\s]+/.exec(String(d));
  if (m && !inspectorUrl) inspectorUrl = m[0];
});

const result = {
  at: new Date().toISOString(),
  port: PORT,
  settle: null,
  bootMarker: null,
  firstRead: null,
  secondRead: null,
  concurrent: null,
  phaseLog: null,
  profile: null,
  diagnostics: null,
};
let cdp = null;

// The panel's own diagnostics answer, or null. A read that fails must leave the run saying it could not look, never
// taking the child down with it.
async function diagnostics(timeoutMs = 10_000) {
  try {
    const r = await fetch(`${BASE}/api/diagnostics`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

try {
  // Wait for the inspector AND for the server to answer.
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && !inspectorUrl) await sleep(100);
  if (!inspectorUrl) throw new Error("no inspector URL: " + childOut.slice(-500));
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE}/api/build`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) break;
    } catch {
      /* not listening yet */
    }
    await sleep(250);
  }

  cdp = await connect(inspectorUrl);
  // WAIT FOR THE BOOT SCAN TO FINISH, AND SAY WHETHER IT DID. The frame read is smaller before the scan lands, so a
  // number taken mid-pass would not describe the frame a reader gets, and the profile would be of the scan.
  let idleReads = 0;
  let firstLook = null;
  let settleWhy = null;
  const settleStarted = Date.now();
  const settleDeadline = settleStarted + Math.max(1, SETTLE_SECONDS) * 1000;
  while (Date.now() < settleDeadline) {
    const d = await diagnostics();
    if (d) {
      if (!firstLook) firstLook = d;
      const busy = d.scanQueue && (d.scanQueue.inFlight > 0 || d.scanQueue.size > 0);
      const idle = String(d.activity || "").toLowerCase().startsWith("idle");
      settleWhy = busy ? `the boot pass was still scanning: ${d.activity}` : `activity read "${d.activity}"`;
      if (!busy && idle) idleReads += 1;
      else idleReads = 0;
      if (idleReads >= 2) break;
    }
    await sleep(1500);
  }
  const settled = idleReads >= 2;
  result.settle = {
    settled,
    idleReads,
    waitedMs: Date.now() - settleStarted,
    budgetSeconds: SETTLE_SECONDS,
    at: new Date().toISOString(),
    why: settled ? null : `the wait ran out after ${SETTLE_SECONDS}s: ${settleWhy || "no diagnostics answer arrived"}`,
  };
  // THE MARKER THAT MAKES "NO COLD ARM" CHECKABLE: what the panel had built before this tool could see anything.
  result.bootMarker = bootBuildMarker(firstLook);

  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  await cdp.send("Profiler.start");

  // A second client, polling a route whose handler is microseconds of work.
  const poll = [];
  let polling = true;
  const poller = (async () => {
    while (polling) {
      const s = performance.now();
      try {
        const r = await fetch(`${BASE}/api/build`, { signal: AbortSignal.timeout(30_000) });
        await r.arrayBuffer();
        poll.push({ at: Math.round(s), ms: round1(performance.now() - s), status: r.status });
      } catch (e) {
        poll.push({ at: Math.round(s), ms: round1(performance.now() - s), status: 0, error: String(e && e.message) });
      }
      await sleep(25);
    }
  })();

  await sleep(1500);
  // THE FIRST READ, with the panel's counters read either side of it. Those counters are the only thing that says what
  // the read did; the tool never assumes it was a build.
  const beforeRead = (await diagnostics())?.snapshot || null;
  const firstAt = new Date().toISOString();
  const firstStart = performance.now();
  const first = await fetch(`${BASE}/api/state`, { signal: AbortSignal.timeout(180_000) });
  const firstText = await first.text();
  const firstMs = round1(performance.now() - firstStart);
  const afterRead = (await diagnostics())?.snapshot || null;
  const counts = frameCounts(firstText);
  const reading = classifyRead({ before: beforeRead, after: afterRead, frameMarker: counts.marker !== null });
  result.firstRead = {
    at: firstAt,
    ms: firstMs,
    status: first.status,
    bytes: counts.bytes,
    kind: reading.kind,
    why: reading.why,
    deltas: reading.deltas,
    served: reading.served,
    frame: counts,
    counters: { before: beforeRead, after: afterRead },
  };
  await sleep(500);
  // THE SAME READ AGAIN. Context for the first number, never a second claim: a repeat poll answers from the same cache.
  const secondStart = performance.now();
  const second = await fetch(`${BASE}/api/state`, { signal: AbortSignal.timeout(180_000) });
  const secondBytes = Buffer.from(await second.arrayBuffer()).length;
  result.secondRead = { ms: round1(performance.now() - secondStart), bytes: secondBytes, status: second.status };
  await sleep(1000);
  polling = false;
  await poller;
  result.concurrent = {
    samples: poll.length,
    p50: poll.map((p) => p.ms).sort((a, b) => a - b)[Math.floor(poll.length / 2)],
    max: Math.max(0, ...poll.map((p) => p.ms)),
    over100: poll.filter((p) => p.ms > 100).length,
    over1000: poll.filter((p) => p.ms > 1000).length,
    timeline: poll.slice(0, 200),
  };

  const { profile } = await cdp.send("Profiler.stop");
  result.profile = aggregate(profile);
  writeFileSync(`${OUT}.cpuprofile`, JSON.stringify(profile));

  // THE BUILD, QUOTED FROM THE PANEL'S OWN LOG, with its shape and with which entries the tool watched arrive.
  const finalDiag = await diagnostics(60_000);
  result.phaseLog = finalDiag
    ? readPhaseLog(finalDiag)
    : { available: false, why: "the final diagnostics read did not answer", shape: null, phases: {}, entries: [] };
  result.phaseLog.watch = firstLook && finalDiag ? phasesSince(firstLook, finalDiag) : null;
  result.phaseLog.firstLookAt = result.at;
  result.diagnostics = finalDiag;
} catch (e) {
  result.error = String((e && e.stack) || e);
} finally {
  try {
    if (cdp) cdp.close();
  } catch {
    /* already gone */
  }
  child.kill();
  // The panel's own log lines for the phases, straight from the child's output: the same numbers the ring carries, in
  // the log a reader can grep. Kept short and unedited.
  result.childLog = childOut
    .split(/\r?\n/)
    .filter((line) => /slow synchronous phase|snapshot cache:/.test(line))
    .slice(-40);
  writeFileSync(`${OUT}.json`, JSON.stringify(result, null, 1));

  const phaseLog = result.phaseLog || {};
  const construction = phaseLog.construction || null;
  const commit = (phaseLog.phases && phaseLog.phases["snapshot commit"]) || null;
  const boardConstruction = (phaseLog.phases && phaseLog.phases["board construction"]) || null;
  const brief = {
    at: result.at,
    settle: result.settle,
    bootMarker: result.bootMarker,
    firstRead: result.firstRead && {
      at: result.firstRead.at,
      ms: result.firstRead.ms,
      bytes: result.firstRead.bytes,
      status: result.firstRead.status,
      kind: result.firstRead.kind,
      why: result.firstRead.why,
      deltas: result.firstRead.deltas,
      frame: result.firstRead.frame,
    },
    secondRead: result.secondRead,
    concurrentWhileFirstRead: result.concurrent && {
      samples: result.concurrent.samples,
      p50: result.concurrent.p50,
      max: result.concurrent.max,
      over100: result.concurrent.over100,
      over1000: result.concurrent.over1000,
    },
    build: {
      available: Boolean(phaseLog.available),
      why: phaseLog.why || null,
      shape: phaseLog.shape || null,
      construction,
      commit,
      boardConstruction,
      watch: phaseLog.watch || null,
    },
    profile: result.profile && { totalMs: result.profile.totalMs, byBucket: result.profile.byBucket, top: result.profile.top.slice(0, 18) },
    childLog: (result.childLog || []).slice(0, 12),
    error: result.error,
  };
  console.log(JSON.stringify(brief, null, 1));

  // The two numbers a reader is here for, side by side and each named for what it is.
  const readLine = result.firstRead
    ? `first read: ${result.firstRead.ms} ms for ${result.firstRead.bytes} bytes, kind ${result.firstRead.kind}`
    : "first read: not taken";
  const buildLine =
    construction && construction.n
      ? `build, panel phase log: snapshot construction ${construction.last.ms} ms (${construction.n} in the ring, median ` +
        `${construction.median} ms, first at ${construction.first.at})` +
        (commit && commit.n ? `, snapshot commit ${commit.last.ms} ms at ${commit.last.at}` : "")
      : `build, panel phase log: not quoted - ${phaseLog.why || "the log carried no frame phase"}`;
  const shapeLine = phaseLog.shape
    ? `log shape: ${phaseLog.shape.records}, ring of the last ${phaseLog.shape.ringCap}, fields ${phaseLog.shape.fields.join("/")} ` +
      `(${phaseLog.shape.count} recorded, ${phaseLog.shape.ringLength} in the ring, ${phaseLog.shape.dropped} dropped)`
    : "log shape: not read";
  console.log(`\n${readLine}\n${buildLine}\n${shapeLine}`);
  if (result.bootMarker && result.bootMarker.known) console.log(`boot marker: ${result.bootMarker.why}`);
}
