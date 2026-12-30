#!/usr/bin/env node
// WHAT A CLICK, A KEYSTROKE AND A READ ACTUALLY COST ON THIS PANEL, measured rather than judged.
//
// The row this answers (1648) was decided with one word: MEASURE FIRST. The responsiveness initiative carries five
// waves and its claim - 100x on interaction latency - has never been put against a clock, so nothing says which of
// those waves still matter. This file is the clock. It changes no product code and asserts nothing: it prints a table,
// writes a JSON payload on request, and exits 0.
//
// WHAT IT MEASURES, in three parts:
//
//   1. THE READS a surface makes, five samples each, with bytes: /api/state, /api/jobs, /api/assistant/queue with and
//      without `done=`, the search in both scopes, and the turn handle's read. Each read is timed twice: COLD, on a
//      query string the read cache has never answered (a cache miss, so the handler really runs), and WARM, on the
//      plain URL. On the sandbox the FIRST plain read after boot is recorded separately, because that is the only
//      moment a fresh process pays every parse at once.
//   2. THE INTERACTIONS, in a real browser at 1440x900, on a sandbox panel of THIS checkout: the Ctrl+P focus walk,
//      Ctrl+Q into the search box, the first result after three characters, one ArrowDown step, Ctrl+Enter's reply
//      chord landing the caret in a reply box, a tab switch, and the approvals dock drawing a row. Every one carries
//      a Performance mark taken at the input event itself and closed after two painted frames, so the number is
//      input-to-paint rather than input-to-handler.
//   3. THE PANEL'S OWN SELF-REPORT from GET /api/diagnostics: the slow synchronous phase ring (count, max, and every
//      entry seen during the arm), the event-loop lag summary, the heap split, the snapshot build, and the read
//      cache. Diagnostics is polled after EVERY read sample, so a sample that was slow can be matched to a snapshot
//      build or a commit that finished inside its own window - the difference between "the read is expensive" and
//      "the read waited behind the panel's own synchronous work".
//
// WHAT IT IS NOT: a gate, a fix, or a pass/fail. It never writes to the reader's panel: the live arm is GETs only,
// and every interaction runs on a sandbox panel on its own free port over a COPY of the store named by --state. It
// never touches server.js, lib/jobs.js, routes/jobs.js or a page file; rows 1639 and 1641 own those.
//
//   node tools/verify-latency.mjs                       # the sandbox arm (reads + interactions), then the live reads
//   node tools/verify-latency.mjs --samples 5 --rounds 3
//   node tools/verify-latency.mjs --no-live             # sandbox only (a box with no panel running)
//   node tools/verify-latency.mjs --no-browser          # reads and self-report only
//   node tools/verify-latency.mjs --json out.json       # the whole payload, for a report
//   node tools/verify-latency.mjs --keep                # leave the sandbox store and panel behind
//   node tools/verify-latency.mjs --base http://127.0.0.1:7331 --state ~/.wag/state
//
// The live panel's URL is read from the panel's own wtgui-hooks/panel file when one exists; --base overrides it and
// --no-live skips it. A browser half needs Playwright; without one it prints the repo's BROWSER-HALF-NOT-RUN sentence
// and the read half still runs.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startPanel } from "./panel-testkit.mjs";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const flag = (name) => argv.includes(`--${name}`);

const SAMPLES = Math.max(1, Number(opt("samples", 5)) || 5);
const ROUNDS = Math.max(1, Number(opt("rounds", 3)) || 3);
const READ_TIMEOUT_MS = Math.max(5_000, Number(opt("read-timeout", 60_000)) || 60_000);
const STATE_DIR = path.resolve(String(opt("state", path.join(os.homedir(), ".wag", "state"))));
const JSON_OUT = opt("json", "");
const KEEP = flag("keep");
const NO_LIVE = flag("no-live");
const NO_BROWSER = flag("no-browser");
const TOKEN = "verify-latency";
const AID = String(opt("assistant", "assistant-3"));
const VIEWPORT = { width: 1440, height: 900 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slash = (p) => String(p || "").replace(/\\/g, "/");
const round = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const say = (line = "") => console.log(line);

function pct(list, p) {
  const s = [...list].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  return round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
}
const median = (list) => pct(list, 50);
const worst = (list) => (list.length ? round(Math.max(...list)) : null);
const wave = (list) => (list.length ? round(Math.max(...list) - Math.min(...list)) : null);

// The reader's panel names its own URL in the hooks folder the board writes. A worktree's git common dir is the
// primary checkout's .git, so the file resolves from anywhere in the project.
function liveUrl() {
  try {
    const common = execFileSync("git", ["-C", slash(ROOT), "rev-parse", "--git-common-dir"], { encoding: "utf8", windowsHide: true }).trim();
    const file = path.resolve(ROOT, common, "wtgui-hooks", "panel");
    if (existsSync(file)) {
      const url = readFileSync(file, "utf8").trim();
      if (url) return url;
    }
  } catch {
    /* no git, no panel file: the caller's --base or the default below answers instead */
  }
  return "http://127.0.0.1:7331";
}
const LIVE_BASE = NO_LIVE ? null : String(opt("base", liveUrl())).replace(/\/$/, "");

const version = (() => {
  try {
    return JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  } catch {
    return "unknown";
  }
})();
const head = (() => {
  try {
    return execFileSync("git", ["-C", slash(ROOT), "rev-parse", "--short=8", "HEAD"], { encoding: "utf8", windowsHide: true }).trim();
  } catch {
    return "unknown";
  }
})();

// ---- the store the sandbox is handed --------------------------------------------------------------------------
// NAMED FILES, not the folder: the live state carries hundreds of stale job temp files and journals no read here
// touches, and copying them would only make the copy slow to build. The turn store is jobs.json (lib/assistant/search
// reads the persisted turns from it), so the search and the turn handle answer over the reader's real history.
const SNAPSHOT_FILES = [
  "assistants.json",
  "assistant.json",
  "jobs.json",
  "element.json",
  "clarify-history.json",
  "collisions.json",
  "deliverables.json",
  "permissions-history.json",
  "initiatives.json",
  "waves.json",
  "tree-names.json",
  "held-replies.json",
  "bugs.json",
  "tags.json",
  "links.json",
];

function snapshotStore(from, to) {
  const state = path.join(to, "state");
  mkdirSync(path.join(state, "assistants"), { recursive: true });
  const copied = [];
  for (const name of SNAPSHOT_FILES) {
    const src = path.join(from, name);
    if (!existsSync(src)) continue;
    copyFileSync(src, path.join(state, name));
    copied.push(name);
  }
  const assistants = path.join(from, "assistants");
  for (const id of existsSync(assistants) ? readdirSync(assistants) : []) {
    for (const name of ["queue.json", "settings.json"]) {
      const src = path.join(assistants, id, name);
      if (!existsSync(src)) continue;
      mkdirSync(path.join(state, "assistants", id), { recursive: true });
      copyFileSync(src, path.join(state, "assistants", id, name));
      copied.push(`assistants/${id}/${name}`);
    }
  }
  return { state, copied };
}

// The panel's sentry ends its tick in a sweep of every queue; parked an hour away, a sample is the read rather than
// whatever a background pass was doing. Same rule as tools/measure-panel-reads.mjs.
const QUIESCE_MS = 3_600_000;
function quiesce(stateDir) {
  const patch = (obj) => {
    if (!obj || typeof obj !== "object" || !obj.settings || typeof obj.settings !== "object") return false;
    obj.settings.seconds = QUIESCE_MS / 1000;
    return true;
  };
  for (const file of [path.join(stateDir, "assistant.json"), path.join(stateDir, "assistants.json")]) {
    if (!existsSync(file)) continue;
    try {
      const doc = JSON.parse(readFileSync(file, "utf8"));
      let touched = patch(doc);
      for (const rec of Array.isArray(doc?.assistants) ? doc.assistants : []) touched = patch(rec) || touched;
      if (touched) writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    } catch {
      /* an unreadable copy states nothing; the boot will say so */
    }
  }
  const dir = path.join(stateDir, "assistants");
  for (const id of existsSync(dir) ? readdirSync(dir) : []) {
    const file = path.join(dir, id, "settings.json");
    if (!existsSync(file)) continue;
    try {
      const doc = JSON.parse(readFileSync(file, "utf8"));
      doc.seconds = QUIESCE_MS / 1000;
      writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    } catch {
      /* as above */
    }
  }
}

function readJson(file, dflt) {
  try {
    return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return dflt;
  }
}

// What the store holds, counted from the copy itself, so a table quotes the store it was measured on.
function storeShape(stateDir) {
  const jobs = readJson(path.join(stateDir, "jobs.json"), { jobs: [] });
  const rows = Array.isArray(jobs.jobs) ? jobs.jobs : [];
  const queues = [];
  const dir = path.join(stateDir, "assistants");
  for (const id of existsSync(dir) ? readdirSync(dir) : []) {
    const q = readJson(path.join(dir, id, "queue.json"), { tasks: [] });
    const tasks = Array.isArray(q.tasks) ? q.tasks : [];
    queues.push({ id, rows: tasks.length, done: tasks.filter((t) => String(t.state) === "done").length });
  }
  const bytes = {};
  for (const name of SNAPSHOT_FILES) {
    const file = path.join(stateDir, name);
    if (existsSync(file)) bytes[name] = statSync(file).size;
  }
  const clarify = readJson(path.join(stateDir, "clarify-history.json"), { entries: [] });
  const collisions = readJson(path.join(stateDir, "collisions.json"), { records: [], pairs: [] });
  return {
    jobs: rows.length,
    live: rows.filter((j) => ["running", "queued", "starting"].includes(String(j.status))).length,
    queues,
    clarifyRows: Array.isArray(clarify.entries) ? clarify.entries.length : 0,
    collisionPairs: Array.isArray(collisions.records) ? collisions.records.length : Array.isArray(collisions.pairs) ? collisions.pairs.length : 0,
    bytes,
  };
}

// A turn handle the store really carries: the newest finished card with at least two console lines. The turn read is
// keyed on `<jobId>:<lid>`, and the reply chord reads the same handle with ?stub=1, so both are measured on one row.
function pickHandle(stateDir) {
  const jobs = readJson(path.join(stateDir, "jobs.json"), { jobs: [] });
  const rows = Array.isArray(jobs.jobs) ? jobs.jobs : [];
  for (const job of rows) {
    if (String(job.status) !== "done") continue;
    const line = (Array.isArray(job.lines) ? job.lines : []).find((l) => l && Number.isFinite(Number(l.lid)));
    if (line) return { handle: `${job.id}:${line.lid}`, jobId: job.id, lid: Number(line.lid) };
  }
  const any = rows.find((job) => (Array.isArray(job.lines) ? job.lines : []).some((l) => l && Number.isFinite(Number(l.lid))));
  if (!any) return null;
  const line = any.lines.find((l) => l && Number.isFinite(Number(l.lid)));
  return { handle: `${any.id}:${line.lid}`, jobId: any.id, lid: Number(line.lid) };
}

// ---- the reads --------------------------------------------------------------------------------------------------
// `nonce` is appended for the cold sample: the read cache keys on the path AND the query (lib/read-cache.js), so a
// never-seen query is a real handler run while the same query twice is the cache's own answer. `who` names the
// surface that makes the read, because a number with no owner is a number nobody can move.
const READS = [
  { id: "state", url: "/api/state", nonce: true, who: "the board's reconnect read and every /api/state poll" },
  { id: "jobs", url: "/api/jobs", nonce: true, who: "the queue panes and the board's status chips" },
  { id: "queue", url: `/api/assistant/queue?assistantId=${AID}`, nonce: true, who: "the Queue tab's full read, no done=" },
  { id: "queue-head", url: `/api/assistant/queue?assistantId=${AID}&head=30`, nonce: true, who: "the Queue tab's warm head (row 1615)" },
  { id: "queue-done", url: `/api/assistant/queue?assistantId=${AID}&done=30`, nonce: true, who: "the archive's first page, done=30" },
  { id: "queue-done-page", url: `/api/assistant/queue?assistantId=${AID}&done=30&before=`, nonce: true, who: "the archive's next page under the cursor (row 1616)" },
  { id: "search-all", url: "/api/assistant/search?q=turn&scope=all&limit=10", nonce: true, who: "the search box with the `mine` chip widened (scope=all), the page's own limit (public/assistant.js:1000)" },
  { id: "search-input", url: "/api/assistant/search?q=turn&scope=input&limit=10", nonce: true, who: "the search box's default: the reader's own input, limit 10 (public/assistant.js:698,1000)" },
  { id: "turn-window", url: "/api/turn/", nonce: true, who: "GET /api/turn/<job>:<lid>, the assistant's own read" },
  { id: "turn-stub", url: "/api/turn/", nonce: true, who: "the reply chord's stub read (Ctrl+Enter waits on it)" },
];

function urlFor(read, { nonce = 0, cursor = null, handle = null } = {}) {
  let url = read.url;
  if (url === "/api/turn/") url = `/api/turn/${encodeURIComponent(handle || "")}${read.id === "turn-stub" ? "?stub=1" : "?before=5&after=5"}`;
  if (url.includes("before=") && url.endsWith("before=")) url += encodeURIComponent(cursor || "");
  if (nonce) url += `${url.includes("?") ? "&" : "?"}probe=${nonce}`;
  return url;
}

async function readOnce(base, url, headers) {
  const t0 = performance.now();
  const at = new Date().toISOString();
  try {
    const res = await fetch(base + url, { headers, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    const buf = Buffer.from(await res.arrayBuffer());
    return { ms: round(performance.now() - t0), bytes: buf.length, status: res.status, at, endedAt: new Date().toISOString(), text: buf.toString("utf8") };
  } catch (err) {
    return { ms: round(performance.now() - t0), bytes: 0, status: 0, error: String((err && err.message) || err), at, endedAt: new Date().toISOString(), text: "" };
  }
}

// The panel's own account of itself, cut to the fields this row gates on. `recent` is the whole ring it keeps (20),
// which is why the caller accrues it after every sample rather than reading it once at the end.
function diagSummary(d) {
  if (!d || typeof d !== "object") return null;
  const sp = d.syncPhases || {};
  const lag = d.loopLag || {};
  const mem = d.memory || {};
  return {
    version: d.version || null,
    uptimeSeconds: d.uptimeSeconds ?? null,
    sync: { thresholdMs: sp.thresholdMs ?? null, count: sp.count ?? null, maxMs: sp.maxMs ?? null, recent: (sp.recent || []).map((e) => ({ phase: e.phase, ms: e.ms, at: e.at })) },
    loop: {
      samples: lag.samples ?? null,
      currentMs: lag.currentMs ?? null,
      maxMs: lag.maxMs ?? null,
      maxMs1m: lag.maxMs1m ?? null,
      maxMs10m: lag.maxMs10m ?? null,
      stalls: lag.stalls ?? null,
      lastStall: lag.lastStall ? { ms: lag.lastStall.ms, at: lag.lastStall.at, activity: lag.lastStall.activity } : null,
    },
    heap: { heapUsedMB: mem.heapUsedMB ?? null, heapTotalMB: mem.heapTotalMB ?? null, rssMB: mem.rssMB ?? null },
    snapshot: d.snapshot
      ? { lastBuildMs: d.snapshot.lastBuildMs ?? null, lastBuiltAt: d.snapshot.lastBuiltAt ?? null, invalidations: d.snapshot.invalidations ?? null, frameAgeMs: d.snapshot.frameAgeMs ?? null }
      : null,
    readCache: d.readCache ? { hits: d.readCache.hits, misses: d.readCache.misses, stored: d.readCache.stored, held: d.readCache.held, bytesHeld: d.readCache.bytesHeld } : null,
    stream: d.stream ? { clients: d.stream.clients, lastSnapshot: d.stream.lastSnapshot || null } : null,
    slowRequests: (d.slowRequests && d.slowRequests.recent ? d.slowRequests.recent : []).map((r) => ({ route: r.route, ms: r.ms, at: r.at })),
    memoryMB: d.memoryMB ?? null,
  };
}

async function diagOnce(base, headers) {
  const one = await readOnce(base, "/api/diagnostics", headers);
  if (!one.text) return null;
  try {
    return diagSummary(JSON.parse(one.text));
  } catch {
    return null;
  }
}

// Per-phase statistics over every entry the arm saw. The ring is bounded, so the arm polls it after each sample and
// keeps the union: a build that finished between two samples is still counted once.
function phaseStats(entries) {
  const by = {};
  for (const e of entries) {
    const key = e.phase || "?";
    by[key] = by[key] || { phase: key, n: 0, ms: [], };
    by[key].n += 1;
    by[key].ms.push(e.ms);
  }
  return Object.values(by).map((p) => ({
    phase: p.phase,
    n: p.n,
    avgMs: round(p.ms.reduce((a, b) => a + b, 0) / p.n),
    maxMs: worst(p.ms),
    minMs: p.ms.length ? round(Math.min(...p.ms)) : null,
  }));
}

// ---- one read arm -----------------------------------------------------------------------------------------------
// Every sample carries the diagnostics read taken right after it, so a slow sample can be attributed: `overlapped`
// lists the slow phases whose own `at` fell inside the sample's window (sync-timing stamps the entry when the phase
// FINISHES, so an entry inside the window is work that held the loop while the request waited).
async function readArm({ label, base, headers, handle, cold = true, bootFirst = false }) {
  const startedAt = new Date().toISOString();
  // The archive's page cursor is LEARNED, never guessed: the queue-done read answers `queue.page.next`, and that is
  // the only string the route promises to accept. The reads run in table order, so queue-done answers it before
  // queue-done-page is asked.
  let cursor = null;
  const startDiag = await diagOnce(base, headers);
  const seen = new Map();
  const accrue = (d) => {
    for (const e of d?.sync?.recent || []) seen.set(`${e.phase}|${e.at}`, e);
  };
  accrue(startDiag);
  // The ring holds 20 entries from BEFORE the arm; only the ones the arm added are the arm's own phases.
  const preArm = new Set((startDiag?.sync?.recent || []).map((e) => `${e.phase}|${e.at}`));
  const out = {};
  let nonce = 0;
  for (const read of READS) {
    const plan = [];
    if (bootFirst) plan.push({ kind: "boot", url: urlFor(read, { cursor, handle }), gap: 300 });
    if (cold) for (let i = 0; i < SAMPLES; i += 1) plan.push({ kind: "cold", url: urlFor(read, { cursor, handle, nonce: (nonce += 1) }), gap: 500 });
    // THE WARM ARM IS A BURST. The read cache keeps an answer for 1000 ms (lib/read-cache.js, per-route TTLs in
    // /api/diagnostics `readCache.routes`), and every real poll is seconds away, so a read one gap apart is a cache
    // MISS wearing the warm arm's name. Five reads 120 ms apart is what a second surface or a burst of keystrokes
    // actually does, and it is the only shape in which the cache's own answer is measurable.
    for (let i = 0; i < SAMPLES; i += 1) plan.push({ kind: "warm", url: urlFor(read, { cursor, handle }), gap: i === 0 ? 400 : 120 });
    const samples = { boot: [], cold: [], warm: [] };
    for (const step of plan) {
      await sleep(step.gap ?? 200);
      const before = new Set(seen.keys());
      const one = await readOnce(base, step.url, headers);
      const d = await diagOnce(base, headers);
      accrue(d);
      const fresh = [...seen.entries()].filter(([k]) => !before.has(k)).map(([, e]) => e);
      const overlapped = fresh.filter((e) => e.at >= one.at && e.at <= one.endedAt);
      samples[step.kind].push({
        ms: one.ms,
        bytes: one.bytes,
        status: one.status,
        at: one.at,
        endedAt: one.endedAt,
        error: one.error || null,
        loopMs: d?.loop?.currentMs ?? null,
        syncCount: d?.sync?.count ?? null,
        freshPhases: fresh.map((e) => ({ phase: e.phase, ms: e.ms, at: e.at })),
        overlapped: overlapped.map((e) => ({ phase: e.phase, ms: e.ms, at: e.at })),
      });
      if (read.id === "queue-done" && one.text) {
        try {
          const body = JSON.parse(one.text);
          const next = body?.queue?.page?.next || null;
          if (next) cursor = next;
        } catch {
          /* a body that is not JSON states nothing about the cursor */
        }
      }
      if (step.kind === "boot" && one.status !== 200) say(`   ${read.id.padEnd(16)} the boot read answered ${one.status} ${one.error || ""}`);
    }
    const pack = (list) => ({
      n: list.length,
      samples: list.map((s) => s.ms),
      median: median(list.map((s) => s.ms)),
      p95: pct(list.map((s) => s.ms), 95),
      max: worst(list.map((s) => s.ms)),
      spread: wave(list.map((s) => s.ms)),
      bytes: list.length ? list[list.length - 1].bytes : null,
      status: list.length ? list[list.length - 1].status : null,
      overBuild: list.filter((s) => s.overlapped.length > 0).length,
      detail: list,
    });
    out[read.id] = { who: read.who, boot: bootFirst ? pack(samples.boot) : null, cold: cold ? pack(samples.cold) : null, warm: pack(samples.warm) };
    const r = out[read.id];
    say(
      `   ${read.id.padEnd(16)} first ${String(r.boot?.median ?? "-").padStart(7)}  cold ${String(r.cold?.median ?? "-").padStart(7)}/p95 ${String(r.cold?.p95 ?? "-").padStart(7)}` +
        `  warm ${String(r.warm.median).padStart(6)}/p95 ${String(r.warm.p95).padStart(6)}  ${String(r.warm.bytes).padStart(8)} B`,
    );
  }
  const endDiag = await diagOnce(base, headers);
  accrue(endDiag);
  const entries = [...seen.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const armEntries = [...seen.entries()].filter(([k]) => !preArm.has(k)).map(([, e]) => e);
  return {
    label,
    base,
    startedAt,
    endedAt: new Date().toISOString(),
    cursor,
    reads: out,
    diagnostics: {
      start: startDiag,
      end: endDiag,
      phases: phaseStats(armEntries),
      preArmPhases: preArm.size,
      phaseCountDelta: startDiag && endDiag ? Number(endDiag.sync.count) - Number(startDiag.sync.count) : null,
      entries,
    },
  };
}

// ---- the interactions -------------------------------------------------------------------------------------------
// The page half. Every subject is a REAL press or a REAL request, and the measurement is taken in the page: the start
// mark is written by the input event's own capture listener (so the CDP round trip is not in the number), and the end
// mark after two animation frames, so the paint is in it. `long-animation-frame` entries overlapping the window are
// carried beside each number where the browser publishes them.
const INSTALL_START = ({ id, on }) => {
  const key = `lat:${id}:start`;
  window.__lat = window.__lat || {};
  const fire = () => {
    try {
      performance.mark(key);
    } catch {
      /* a page that refused a mark states nothing; __latFired says so */
    }
    window.__latFired = id;
  };
  window.__lat[id] = fire;
  if (on === "keydown") window.addEventListener("keydown", fire, { capture: true, once: true });
  if (on === "click") window.addEventListener("click", fire, { capture: true, once: true });
  return true;
};

const END_MARK = async (id) => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  let ms = null;
  try {
    performance.mark(`lat:${id}:end`);
    performance.measure(`lat:${id}`, `lat:${id}:start`, `lat:${id}:end`);
    const entry = performance.getEntriesByName(`lat:${id}`).pop();
    ms = entry ? Math.round(entry.duration * 10) / 10 : null;
  } catch {
    ms = null;
  }
  const loaf = typeof performance.getEntriesByType === "function" ? performance.getEntriesByType("long-animation-frame") : [];
  const start = (() => {
    try {
      return performance.getEntriesByName(`lat:${id}:start`).pop()?.startTime ?? null;
    } catch {
      return null;
    }
  })();
  const end = start === null ? null : start + (ms || 0);
  const overlapping = loaf.filter((e) => end === null || (e.startTime + e.duration >= start && e.startTime <= end));
  // WHAT THE WINDOW SPENT ITS TIME ON: the page's own resource timings that STARTED inside it. A number with a
  // 5000 ms /api/turn read beside it is the page waiting on the panel, not the page drawing slowly.
  const net =
    start === null
      ? []
      : performance
          .getEntriesByType("resource")
          .filter((e) => e.startTime >= start - 5 && e.startTime <= end + 100 && /\/api\//.test(e.name))
          .map((e) => ({ route: e.name.replace(/^https?:\/\/[^/]+/, "").split("?")[0], at: Math.round((e.startTime - start) * 10) / 10, ms: Math.round(e.duration * 10) / 10 }))
          .slice(0, 8);
  return {
    ms,
    fired: true,
    loaf: overlapping.length,
    blockingMs: overlapping.length ? Math.round(Math.max(...overlapping.map((e) => e.blockingDuration || 0)) * 10) / 10 : 0,
    net,
  };
};

async function startMark(page, id, on) {
  await page.evaluate(INSTALL_START, { id, on });
}

async function fireMark(page, id) {
  await page.evaluate((key) => {
    const fire = window.__lat && window.__lat[key];
    if (typeof fire === "function") fire();
  }, id);
}

async function focusInfo(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    return {
      tag: a ? a.tagName : null,
      activeId: a ? a.id : null,
      cls: a ? String(a.className || "") : null,
      reply: Boolean(a && a.closest && a.closest(".reply-box")),
      search: Boolean(a && a.id === "as-search-q"),
      flash: Boolean(a && (a.classList.contains("flash-focus") || (a.closest && a.closest(".flash-focus")))),
      text: a ? String(a.textContent || "").slice(0, 80) : null,
    };
  });
}

async function oneInteraction(page, id, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return { id, ms: detail.ms, ok: true, ...detail, wallMs: Date.now() - t0 };
  } catch (err) {
    return { id, ms: null, ok: false, why: String((err && err.message) || err).split("\n")[0], wallMs: Date.now() - t0 };
  }
}

async function browserArm({ base, rounds }) {
  const playwright = loadPlaywright();
  if (!playwright) return { ran: false, why: notRun("the interaction arm", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)") };
  const rows = [];
  const notes = [];
  const verdict = await withBrowser(
    async ({ page }) => {
      await page.setViewportSize(VIEWPORT);
      const errors = [];
      page.on("pageerror", (e) => errors.push(String((e && e.message) || e)));
      await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.waitForSelector("#btn-assistant", { timeout: 60_000 });
      // A bare `a` is the panel's documented way in (public/assistant.js), so the rail opens on the keyboard the way a
      // reader opens it. A rail that did not open leaves the search rows unmeasurable, which the notes say.
      await page.keyboard.press("a");
      await page.waitForSelector("#assistant:not([hidden])", { timeout: 30_000 });
      await page.waitForSelector("#as-chat [data-turn]", { timeout: 60_000 }).catch(() => notes.push("the rail drew no turn row; the search and reply rows may refuse"));
      // LET THE PAGE FINISH ARRIVING. The SSE stream sends its first snapshot of the board (about 1 MB on this store)
      // right after the connection opens, and an interaction measured on top of that apply is the apply's number. The
      // health dot goes green when that stream is connected (public/app.js), so it is the page's own ready signal.
      const settledAt = Date.now();
      await page.waitForSelector("#health.ok", { timeout: 30_000 }).catch(() => notes.push("the health dot never read ok; the settle wait is a plain pause"));
      await page.waitForTimeout(1_500);
      notes.push(`page settled in ${Date.now() - settledAt} ms before the first round`);
      // The filter is the first three characters of a word the NEWEST drawn turn really carries, so the first result
      // belongs to a turn the rail has drawn (a reply chord on an undrawn turn writes nothing by design).
      const filter = await page.evaluate(() => {
        const turn = [...document.querySelectorAll("#as-chat [data-turn]")].pop();
        const text = String(turn?.textContent || "");
        const word = (text.match(/[A-Za-z][A-Za-z0-9]{2,}/g) || []).find((w) => w.length >= 4) || "turn";
        return word.slice(0, 3).toLowerCase();
      });
      notes.push(`search filter "${filter}" (three characters of a word the newest drawn turn carries)`);
      // THE FOCUS WALK NEEDS A LEDGER. Ctrl+P walks the boxes the reader has typed in, and a fresh page has none, so
      // the setup types one character into the board's own prompt field - the same field a reader starts a run from.
      await page.evaluate(() => document.activeElement?.blur?.());
      if (await page.$("#job-prompt")) {
        await page.click("#job-prompt");
        await page.keyboard.type("latency ledger seed");
        await page.evaluate(() => document.activeElement?.blur?.());
        notes.push("focus ledger seeded with one press in #job-prompt");
      } else {
        notes.push("no #job-prompt on the board; the Ctrl+P walk may have no stop to land on");
      }
      for (let r = 1; r <= rounds; r += 1) {
        // ---- 1. Ctrl+P, the focus walk (row 1606) and its flash (row 1613) --------------------------------
        rows.push(
          await oneInteraction(page, "ctrl-p", async () => {
            await page.evaluate(() => document.activeElement?.blur?.());
            await startMark(page, "ctrl-p", "keydown");
            await page.keyboard.press("Control+p");
            await page.waitForFunction(
              () => {
                const a = document.activeElement;
                return Boolean(a && a !== document.body && (a.matches("input,textarea,[contenteditable]") || a.closest("input,textarea,[contenteditable]")));
              },
              { timeout: 10_000 },
            );
            const out = await page.evaluate(END_MARK, "ctrl-p");
            return { ...out, ...(await focusInfo(page)) };
          }),
        );
        // ---- 2. Ctrl+Q, the caret into the search box ------------------------------------------------------
        rows.push(
          await oneInteraction(page, "ctrl-q", async () => {
            await startMark(page, "ctrl-q", "keydown");
            await page.keyboard.press("Control+q");
            await page.waitForFunction(() => document.activeElement && document.activeElement.id === "as-search-q", { timeout: 10_000 });
            const out = await page.evaluate(END_MARK, "ctrl-q");
            return { ...out, ...(await focusInfo(page)) };
          }),
        );
        // ---- 3. the first result after three characters ----------------------------------------------------
        rows.push(
          await oneInteraction(page, "search-3", async () => {
            await page.keyboard.press("Escape");
            await page.keyboard.press("Control+q");
            await page.keyboard.type(filter.slice(0, 2));
            await startMark(page, "search-3", "keydown");
            await page.keyboard.type(filter.slice(2));
            await page.waitForFunction(
              () => {
                const pop = document.getElementById("as-search-pop");
                return Boolean(pop && !pop.hidden && pop.querySelector("[data-search-hit]"));
              },
              { timeout: 30_000 },
            );
            const out = await page.evaluate(END_MARK, "search-3");
            const rows = await page.evaluate(() => document.querySelectorAll("#as-search-pop [data-search-hit]").length);
            return { ...out, rows };
          }),
        );
        // ---- 4. one step: ArrowDown moves the walk one row ------------------------------------------------
        // The popover marks the row it stands on with class `is-current` and `aria-current="true"`; the index it
        // carries is `data-search-hit`. A step is the index changing, which is what a reader sees.
        rows.push(
          await oneInteraction(page, "search-step", async () => {
            const current = () =>
              page.evaluate(() => {
                const row = [...document.querySelectorAll("#as-search-pop [data-search-hit]")].find((h) => h.getAttribute("aria-current") === "true");
                return row ? Number(row.dataset.searchHit) : -1;
              });
            const before = await current();
            await startMark(page, "search-step", "keydown");
            await page.keyboard.press("ArrowDown");
            await page.waitForFunction(
              (was) => {
                const pop = document.getElementById("as-search-pop");
                if (!pop || pop.hidden) return false;
                const row = [...pop.querySelectorAll("[data-search-hit]")].find((h) => h.getAttribute("aria-current") === "true");
                const now = row ? Number(row.dataset.searchHit) : -1;
                return now >= 0 && now !== was;
              },
              before,
              { timeout: 10_000 },
            );
            const out = await page.evaluate(END_MARK, "search-step");
            const at = await current();
            return { ...out, from: before, to: at };
          }),
        );
        // ---- 5. Ctrl+Enter: the reply chord lands the caret in a reply box --------------------------------
        rows.push(
          await oneInteraction(page, "reply-chord", async () => {
            // Back to the row the filter matched first, which is the newest drawn turn, so the chord has an arrow.
            for (let i = 0; i < 4; i += 1) {
              const at = await page.evaluate(() => {
                const row = [...document.querySelectorAll("#as-search-pop [data-search-hit]")].find((h) => h.getAttribute("aria-current") === "true");
                return row ? Number(row.dataset.searchHit) : -1;
              });
              if (at <= 0) break;
              await page.keyboard.press("ArrowUp");
              await page.waitForTimeout(120);
            }
            await startMark(page, "reply-chord", "keydown");
            await page.keyboard.press("Control+Enter");
            await page.waitForFunction(
              () => {
                const a = document.activeElement;
                return Boolean(a && a.closest && a.closest(".reply-box"));
              },
              { timeout: 20_000 },
            );
            const out = await page.evaluate(END_MARK, "reply-chord");
            const box = await page.evaluate(() => {
              const a = document.activeElement;
              const box = a && a.closest ? a.closest(".reply-box") : null;
              return { reply: Boolean(box), handle: box ? /@turn\s+\S+:\d+/.exec(String(box.textContent || ""))?.[0] || null : null, inRail: Boolean(box && box.closest("#as-chat")) };
            });
            if (!box.handle) throw new Error("the reply box took the caret but carries no @turn handle");
            return { ...out, ...box };
          }),
        );
        // ---- 6. a tab switch -------------------------------------------------------------------------------
        rows.push(
          await oneInteraction(page, "tab-switch", async () => {
            // The search popover sits over the tab strip while it is open, and the caret is in a reply box after the
            // chord: Escape there would close the whole rail. So the list is closed the way the reader closes it - the
            // search box takes the caret (Ctrl+Q) and then clears and closes (Escape) - and the tabs are then clear.
            await page.keyboard.press("Control+q");
            await page.keyboard.press("Escape");
            await page.evaluate(() => document.querySelector('#as-tabs [data-as-tab="assistant-1"]')?.click());
            await page.waitForTimeout(200);
            await startMark(page, "tab-switch", "click");
            await page.click('#as-tabs [data-as-tab="initiatives"]');
            await page.waitForFunction(
              () => {
                const pane = document.getElementById("as-initiatives");
                return Boolean(pane && !pane.classList.contains("hidden") && pane.textContent.trim().length > 0);
              },
              { timeout: 20_000 },
            );
            const out = await page.evaluate(END_MARK, "tab-switch");
            const len = await page.evaluate(() => document.getElementById("as-initiatives")?.textContent.trim().length || 0);
            return { ...out, chars: len };
          }),
        );
        // ---- 7. the approvals dock drawing a row -----------------------------------------------------------
        rows.push(
          await oneInteraction(page, "approvals-row", async () => {
            const countRows = () =>
              page.evaluate(
                () =>
                  document.querySelectorAll(
                    "#approval-list .approval[data-approval], #approval-list .turn-approval[data-remote-write], #approval-list [data-rw-record], #approval-list [data-rw-review]",
                  ).length,
              );
            const before = await countRows();
            const tree = path.join(path.dirname(base), "no-projects", `latency-${Date.now()}`).replace(/\\/g, "/");
            await startMark(page, "approvals-row", "none");
            await fireMark(page, "approvals-row");
            const res = await fetch(`${base}/api/remote-write/request`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-panel-token": TOKEN },
              body: JSON.stringify({ worktree: tree, branch: `latency-${r}`, remote: "origin", refs: `refs/heads/latency-${r}`, remoteUrl: "probe" }),
            });
            const body = await res.json().catch(() => ({}));
            const parked = Boolean(body && (body.id || (body.pending && body.pending.id)));
            let drawn = before;
            try {
              await page.waitForFunction(
                (was) =>
                  document.querySelectorAll(
                    "#approval-list .approval[data-approval], #approval-list .turn-approval[data-remote-write], #approval-list [data-rw-record], #approval-list [data-rw-review]",
                  ).length > was,
                before,
                { timeout: 20_000 },
              );
              drawn = await countRows();
            } catch {
              // A POST that was allowed instead of parked draws no row by design; the note carries the answer.
              throw new Error(`the dock drew no row: POST answered ${res.status} ${JSON.stringify(body).slice(0, 120)}`);
            }
            const out = await page.evaluate(END_MARK, "approvals-row");
            return { ...out, status: res.status, parked, drawn };
          }),
        );
        // Reset the panes the next round starts from (setup, not measured).
        await page.keyboard.press("Escape").catch(() => {});
        await page.evaluate(() => document.querySelector('#as-tabs [data-as-tab="assistant-1"]')?.click()).catch(() => {});
        await page.waitForTimeout(200);
      }
      if (errors.length) notes.push(`page errors: ${errors.slice(0, 3).join(" | ")}`);
      return rows;
    },
    { viewport: VIEWPORT, deviceScaleFactor: 1 },
  );
  return { ran: true, rows: verdict, notes };
}

// ---- run -------------------------------------------------------------------------------------------------------
// Which parts run. `interactions` also boots the sandbox (it needs a panel of this checkout to drive) but skips the
// read table; `live` reads the reader's panel and nothing else, which is how a second reading is taken on a panel
// that has been up for a while without redoing the browser half.
const ONLY = String(opt("only", "all")).toLowerCase();
if (!["all", "sandbox", "interactions", "live"].includes(ONLY)) {
  console.error(`--only takes all, sandbox, interactions or live; ${ONLY} is none of them`);
  process.exit(2);
}
const WANT_SANDBOX = ONLY === "all" || ONLY === "sandbox";
const WANT_INTERACTIONS = (ONLY === "all" || ONLY === "interactions") && !NO_BROWSER;
const WANT_LIVE = (ONLY === "all" || ONLY === "live") && Boolean(LIVE_BASE);
const WORK = path.join(os.tmpdir(), `wag-verify-latency-${Date.now().toString(36)}`);
mkdirSync(WORK, { recursive: true });
const store = snapshotStore(STATE_DIR, WORK);
const shape = storeShape(store.state);
const picked = pickHandle(store.state);
quiesce(store.state);

say(`verify-latency - ${version} at ${head} - ${new Date().toISOString()} - ${os.cpus().length} cpu(s), ${round(os.freemem() / 1e9)} GB free`);
say(`store     ${slash(STATE_DIR)} (${store.copied.length} files copied)`);
say(`shape     ${shape.jobs} jobs (${shape.live} live), queues ${shape.queues.map((q) => `${q.id}:${q.rows} rows/${q.done} done`).join(" ") || "none"}, ${shape.clarifyRows} clarify rows, ${shape.collisionPairs} collision pairs`);
say(`handle    ${picked ? picked.handle : "none - the turn reads will answer 404"}`);
say(`samples   ${SAMPLES} cold + ${SAMPLES} warm per read, ${ROUNDS} interaction round(s) at ${VIEWPORT.width}x${VIEWPORT.height}`);

const payload = {
  at: new Date().toISOString(),
  version,
  head,
  viewport: VIEWPORT,
  samples: SAMPLES,
  rounds: ROUNDS,
  store: { dir: slash(STATE_DIR), copied: store.copied.length },
  shape,
  handle: picked ? picked.handle : null,
  sandbox: null,
  live: null,
  interactions: null,
};

let panel = null;
try {
  // ---- the sandbox arm -----------------------------------------------------------------------------------------
  if (WANT_SANDBOX || WANT_INTERACTIONS) {
    say(`\n== the sandbox panel (this checkout, a copy of the store, its own port)`);
    panel = await startPanel({
      root: ROOT,
      dir: path.join(WORK, "panel"),
      token: TOKEN,
      freeze: false,
      config: {
        dataDir: path.join(WORK, "data"),
        jobsFile: path.join(store.state, "jobs.json"),
        assistantFile: path.join(store.state, "assistant.json"),
        assistantsFile: path.join(store.state, "assistants.json"),
        scanRoots: [path.join(WORK, "no-projects")],
        worktreeSeconds: 3600,
        midSeconds: 3600,
        dormantSeconds: 3600,
        slowSeconds: 3600,
        liveSeconds: 3600,
        refreshSeconds: 3600,
        fetchSeconds: -1,
        registrySeconds: 3600,
        assistant: { enabled: false },
        apiServer: { url: "http://127.0.0.1:9", key: "unused" },
        remoteBranchPolicy: "local-only",
      },
    });
    say(`   sandbox   ${panel.base}`);
    if (WANT_SANDBOX) {
      const headers = { "x-panel-token": TOKEN };
      const sandbox = await readArm({ label: "sandbox", base: panel.base, headers, handle: picked?.handle || null, cold: true, bootFirst: true });
      payload.sandbox = sandbox;
      printArm(sandbox);
    }

    // ---- the interactions ---------------------------------------------------------------------------------------
    say(`\n== the interactions (a real browser, the sandbox above)`);
    if (!WANT_INTERACTIONS) {
      say(NO_BROWSER ? "   skipped (--no-browser)" : "   skipped (--only)");
      payload.interactions = { ran: false, why: NO_BROWSER ? "--no-browser" : "--only" };
    } else {
      const interactions = await browserArm({ base: panel.base, rounds: ROUNDS });
      payload.interactions = interactions;
      if (!interactions.ran) {
        say(`   ${interactions.why}`);
      } else {
        say("   interaction        n   median    min    max   note");
        for (const id of [...new Set(interactions.rows.map((r) => r.id))]) {
          const list = interactions.rows.filter((r) => r.id === id);
          const ok = list.filter((r) => r.ok && Number.isFinite(r.ms));
          const why = list.find((r) => !r.ok)?.why || "";
          say(
            `   ${id.padEnd(18)} ${String(list.length).padStart(2)}  ${String(median(ok.map((r) => r.ms)) ?? "-").padStart(7)} ` +
              `${String(ok.length ? round(Math.min(...ok.map((r) => r.ms))) : "-").padStart(6)} ${String(worst(ok.map((r) => r.ms)) ?? "-").padStart(6)}   ${why.slice(0, 60)}`,
          );
        }
        for (const n of interactions.notes) say(`   note   ${n}`);
      }
    }
  }

  // ---- the live arm -------------------------------------------------------------------------------------------
  if (WANT_LIVE) {
    say(`\n== the reader's panel (${LIVE_BASE}, GETs only)`);
    const liveHeaders = {};
    const live = await readArm({ label: "live", base: LIVE_BASE, headers: liveHeaders, handle: picked?.handle || null, cold: true, bootFirst: false });
    payload.live = live;
    printArm(live);
  } else {
    say(`\n== the reader's panel skipped (${NO_LIVE ? "--no-live" : "--only"})`);
  }
} finally {
  if (panel) await panel.stop();
  if (!KEEP) {
    try {
      rmSync(WORK, { recursive: true, force: true });
    } catch {
      /* a scratch folder that will not go is not a failed measurement */
    }
  } else {
    say(`\nkept      ${slash(WORK)}`);
  }
}

function printArm(arm) {
  say(`   ${arm.label} arm ${arm.startedAt} .. ${arm.endedAt}`);
  say("   read               first   cold med  cold p95   warm med  warm p95     bytes  over-build");
  for (const read of READS) {
    const r = arm.reads[read.id];
    const cell = (p) => (p ? String(p.median).padStart(9) : "        -");
    const cell95 = (p) => (p ? String(p.p95).padStart(9) : "        -");
    say(
      `   ${read.id.padEnd(18)} ${String(r.boot?.median ?? "-").padStart(5)} ${cell(r.cold)} ${cell95(r.cold)} ${cell(r.warm)} ${cell95(r.warm)} ` +
        `${String(r.warm?.bytes ?? r.cold?.bytes ?? "-").padStart(9)}  ${String((r.cold?.overBuild || 0) + (r.warm?.overBuild || 0)).padStart(3)}`,
    );
  }
  const d = arm.diagnostics;
  if (d.start) {
    say(
      `   self-report  heap ${d.start.heap.heapUsedMB} MB used / ${d.start.heap.rssMB} MB rss | loop max ${d.start.loop.maxMs} ms, 10m ${d.start.loop.maxMs10m} ms, ${d.start.loop.stalls} stalls | ` +
        `sync phases ${d.start.sync.count} (max ${d.start.sync.maxMs} ms) | snapshot last build ${d.start.snapshot?.lastBuildMs ?? "?"} ms`,
    );
  }
  if (d.phases.length) say(`   slow phases in the arm   ${d.phases.map((p) => `${p.phase}: ${p.n} x avg ${p.avgMs} / max ${p.maxMs} ms`).join(" | ")}`);
  if (d.phaseCountDelta !== null) say(`   slow phases counted       +${d.phaseCountDelta} during the arm (the panel's own count delta)`);
}

if (JSON_OUT) {
  writeFileSync(JSON_OUT, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  say(`\njson      ${JSON_OUT}`);
}
