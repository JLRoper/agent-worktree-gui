// What a whole-board frame build spends, by function: a real CPU profile of the server process,
// plus the latency a second client sees while the build runs.
//
//   node tools/measure-frame-build.mjs --config <panel-config.json> --port 7392 --out <prefix>
//
// WHAT IT DOES, and why each step is shaped that way:
//
//   1. Boots the panel's own entry point (`server.js`) as a child with `--inspect=0`, so the V8 profiler can be
//      started and stopped from outside without the process exiting. A `--cpu-prof` run only writes its file on a
//      graceful exit, and a killed child writes nothing; the inspector writes what was sampled when asked.
//   2. Starts `Profiler.start`, then makes the first `/api/state` read with NO persisted frame in the data directory.
//      `createSnapshotFile` seeds the last text a process wrote; with the file absent the first read has nothing to
//      answer with and builds the frame inline, construction and serialisation in one request. That is the cold read.
//   3. While that read is in flight, a second client polls `/api/build` every 25 ms and every answer's latency is
//      recorded: a route whose handler is microseconds answering in seconds is the loop being held, not a slow route.
//   4. Stops the profiler, writes the `.cpuprofile`, and sums each sample's timeDelta against its node's
//      `callFrame.url:line` for SELF time, grouped into (idle), serialisation, filesystem, store work and the rest.
//
// It writes nothing outside `--scratch` (its own data dir) and stops its child in `finally`.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const CONFIG = opt("--config");
const PORT = Number(opt("--port", 7392));
const OUT = opt("--out", path.join(process.cwd(), "frame-build"));
const ROOT = path.resolve(opt("--root", path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..")));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = `http://127.0.0.1:${PORT}`;

if (!CONFIG) {
  console.error("need --config <panel-config.json> (dataDir must be a scratch copy)");
  process.exit(2);
}

// The profile is one JSON document; self time per node id, then per call frame.
function aggregate(profile) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const byId = new Map();
  let lastTs = 0;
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

const result = { at: new Date().toISOString(), port: PORT, cold: null, warm: null, concurrent: null, profile: null, diagnostics: null };
let cdp = null;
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
  // WAIT FOR THE BOOT SCAN TO FINISH. A profile taken while the discovery pass is walking the fleet is a profile of
  // ~1,100 git.exe spawns (measured: 5.5 s of `spawn`), not of the frame build. The read is also smaller before the
  // scan lands, so the cold frame would not be the frame a reader gets.
  let idleReads = 0;
  const settleDeadline = Date.now() + 240_000;
  while (Date.now() < settleDeadline && idleReads < 2) {
    const r = await fetch(`${BASE}/api/diagnostics`, { signal: AbortSignal.timeout(10_000) });
    const d = await r.json();
    const busy = d.scanQueue && (d.scanQueue.inFlight > 0 || d.scanQueue.size > 0);
    if (!busy && String(d.activity || "").toLowerCase().startsWith("idle")) idleReads += 1;
    else idleReads = 0;
    await sleep(1500);
  }
  result.settle = { idleReads, at: new Date().toISOString() };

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
        poll.push({ at: Math.round(s), ms: Math.round((performance.now() - s) * 10) / 10, status: r.status });
      } catch (e) {
        poll.push({ at: Math.round(s), ms: Math.round((performance.now() - s) * 10) / 10, status: 0, error: String(e && e.message) });
      }
      await sleep(25);
    }
  })();

  await sleep(1500);
  const coldStart = performance.now();
  const cold = await fetch(`${BASE}/api/state`, { signal: AbortSignal.timeout(180_000) });
  const coldBytes = Buffer.from(await cold.arrayBuffer()).length;
  result.cold = { ms: Math.round((performance.now() - coldStart) * 10) / 10, bytes: coldBytes, status: cold.status };
  await sleep(500);
  const warmStart = performance.now();
  const warm = await fetch(`${BASE}/api/state`, { signal: AbortSignal.timeout(180_000) });
  const warmBytes = Buffer.from(await warm.arrayBuffer()).length;
  result.warm = { ms: Math.round((performance.now() - warmStart) * 10) / 10, bytes: warmBytes, status: warm.status };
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

  const diag = await fetch(`${BASE}/api/diagnostics`, { signal: AbortSignal.timeout(60_000) });
  result.diagnostics = await diag.json();
} catch (e) {
  result.error = String((e && e.stack) || e);
} finally {
  try {
    if (cdp) cdp.close();
  } catch {
    /* already gone */
  }
  child.kill();
  writeFileSync(`${OUT}.json`, JSON.stringify(result, null, 1));
  const brief = {
    cold: result.cold,
    warm: result.warm,
    concurrentWhileCold: result.concurrent && {
      samples: result.concurrent.samples,
      p50: result.concurrent.p50,
      max: result.concurrent.max,
      over100: result.concurrent.over100,
      over1000: result.concurrent.over1000,
    },
    profile: result.profile && { totalMs: result.profile.totalMs, byBucket: result.profile.byBucket, top: result.profile.top.slice(0, 18) },
    syncPhases: result.diagnostics?.syncPhases,
    snapshot: result.diagnostics?.snapshot,
    error: result.error,
  };
  console.log(JSON.stringify(brief, null, 1));
}
