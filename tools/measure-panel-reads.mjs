// THE PANEL'S POLLED READS, TIMED IN TWO ARMS (queue row 1287).
//
// The reader's symptom: a clarify card could not be answered because `GET /api/assistant/queue` answered in 290 s, and
// by count the panel logged 253 slow-request warnings in fifteen minutes across four polled reads. The row's first ask
// was a measurement, per endpoint, of what it reads and what it costs - and then the same measurement AFTER the fix,
// from the same panel, the same store and the same poller cadence.
//
//   node tools/measure-panel-reads.mjs                        # this tree against origin/main
//   node tools/measure-panel-reads.mjs --base HEAD --samples 3 --seconds 20 --json out.json
//   node tools/measure-panel-reads.mjs --fixture              # a synthetic store instead of the live one
//   node tools/measure-panel-reads.mjs --keep                 # leave both sandboxes on disk
//
// WHAT IT MEASURES, and on what:
//
//   the store         ONE copy of the reader's own state (the named files only), the same bytes handed to both arms, with
//                     the copy's job count, live-run count and clarify/collision row counts printed first. A polled read
//                     is not reproducible across two moments of a live panel: the panel writes while it is read.
//   both arms         the base exported with `git archive <ref>`, and the head copied from this tree (uncommitted work
//                     included), each started as its own panel on its own free port with scans OFF and the assistant's own
//                     tick an hour away, so a sample is the request rather than whatever a background pass was doing.
//   at rest           every endpoint in the table, one warm-up read then N samples, nothing else touching the panel.
//   under the page    the SAME cadences the page runs (read out of public/ and named in POLLERS below), for --seconds,
//                     with one /api/approvals probe every second. Every response is timed, so the number is what a poller
//                     waited for, not what an idle panel can do.
//   the log           the panel's own `slow request` lines, counted by endpoint and quoted whole for the worst one - the
//                     same line the reader's log carried.
//
// WHAT IT IS NOT: a gate. It asserts nothing and exits 0 with a table. It never touches the reader's panel: own ports,
// own data directory, own copy of the state.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startPanel } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const TREE = path.resolve(opt("--root", path.join(HERE, "..")));
const LIVE_STATE = opt("--live-state", path.join(os.homedir(), ".wag", "state"));
const SAMPLES = Math.max(1, Number(opt("--samples", 5)) || 5);
const SECONDS = Math.max(5, Number(opt("--seconds", 20)) || 20);
const KEEP = argv.includes("--keep");
const FIXTURE = argv.includes("--fixture");
const JSON_OUT = opt("--json", "");
const TOKEN = "measure-panel-reads";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slash = (p) => String(p || "").replace(/\\/g, "/");
const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
function pct(list, p) {
  const s = [...list].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] * 10) / 10;
}
const median = (list) => pct(list, 50);
const worst = (list) => (list.length ? Math.max(...list) : null);

const git = (...args) => execFileSync("git", ["-C", slash(TREE), ...args], { encoding: "utf8", windowsHide: true }).trim();
const BASE = argv.includes("--base") && opt("--base") ? git("rev-parse", opt("--base")) : git("rev-parse", "origin/main");

// ---- the endpoints --------------------------------------------------------------------------------------------
// `url` is what the page and the routes name; `who` is the surface that asks. Every one of these is a GET the row's log
// carried or the row's own live reads timed. The token is passed on every request: five of these routes are behind
// `authorised`, and a 403 would be a fast lie.
const ENDPOINTS = [
  { id: "state", url: "/api/state", who: "the board's reconnect read (public/core/transport.js)" },
  { id: "approvals", url: "/api/approvals", who: "the approval transport's feed, and the row's 14-byte probe" },
  { id: "jobs", url: "/api/jobs", who: "the queue pane's status chip (public/board/queue-detail.js)" },
  { id: "queue", url: "/api/assistant/queue", who: "the Queue tab, 20 s clock (queue-detail.js:777)" },
  { id: "clarify", url: "/api/clarify/history?limit=50", who: "the Clarify popup, 5 s while open (CH_POLL_MS)" },
  { id: "clarify-count", url: "/api/clarify/history?limit=1", who: "the header's badge, 4 s always (CH_COUNT_MS)" },
  { id: "clarify-cards", url: "/api/clarify/history?cards=1", who: "the console's card list, 4 s" },
  { id: "collisions", url: "/api/collisions/history", who: "the Collisions popup, 5 s while open (CO_POLL_MS)" },
  { id: "collisions-count", url: "/api/collisions/history?limit=1", who: "the header's badge, 4 s always (CO_COUNT_MS)" },
  { id: "element", url: "/api/assistant/element", who: "the settings pane's banner, 5 s (public/index.html)" },
  { id: "deliverables", url: "/api/deliverables", who: "the deliverables list, 60 s (DELIVER_POLL_MS)" },
];

// The page's cadences, each named beside the constant it comes from. One entry per timer a single open tab runs; the
// tool-results and thinking reads are per CARD (a live reasoning card asks once a second, an open result burst every
// two), so they ride the same loop at the cadence one card would.
const POLLERS = [
  { id: "clarify-count", url: "/api/clarify/history?limit=1", everyMs: 4_000, source: "public/clarify-history.js CH_COUNT_MS" },
  { id: "clarify-cards", url: "/api/clarify/history?cards=1", everyMs: 4_000, source: "the console's card read, same tick" },
  { id: "collisions-count", url: "/api/collisions/history?limit=1", everyMs: 4_000, source: "public/collision-history.js CO_COUNT_MS" },
  { id: "element", url: "/api/assistant/element", everyMs: 5_000, source: "public/index.html, 5 s" },
  { id: "thinking", url: "/api/thinking?thread=__THREAD__", everyMs: 1_000, source: "one live reasoning card, 1 s" },
  { id: "tool-results", url: "/api/tool-results?thread=__THREAD__&tool=patch", everyMs: 2_000, source: "one open result burst, 2 s" },
  { id: "queue", url: "/api/assistant/queue", everyMs: 20_000, source: "public/board/queue-detail.js:777, 20 s" },
  { id: "deliverables", url: "/api/deliverables", everyMs: 60_000, source: "DELIVER_POLL_MS, 60 s" },
];

// ---- the store ------------------------------------------------------------------------------------------------
// NAMED FILES. The live state folder carries a hundred stale job temp files and megabytes of journals no read in this
// table touches; copying the directory would make the two arms start from different bytes for no gain.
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
];
function snapshot(from, to) {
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

// A synthetic store for a box with no live panel: seven live runs, a conditional tree per queue row, and a clarify
// store of 400 rows and a collision store of 300, which is the shape the row's own numbers describe.
function fixtureStore(to) {
  const state = path.join(to, "state");
  mkdirSync(path.join(state, "assistants"), { recursive: true });
  const ids = ["assistant-1", "assistant-2", "assistant-3", "assistant-5"];
  const settings = { seconds: QUIESCE_MS / 1000, enabled: false, rules: {} };
  const roster = ids.map((id, i) => ({ id, name: `Assistant #${i + 1}`, threadId: `panel-${id}`, settings }));
  writeFileSync(path.join(state, "assistants.json"), `${JSON.stringify({ version: 1, assistants: roster }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "assistant.json"), `${JSON.stringify({ version: 1, settings, watches: [], alerts: [], journal: [] }, null, 2)}\n`, "utf8");
  const jobs = [];
  for (let i = 0; i < 70; i += 1) {
    const live = i < 7;
    jobs.push({
      id: `job${String(i).padStart(4, "0")}`,
      status: live ? "running" : "done",
      thread: live ? `fixture-thread-${i}` : `done-thread-${i}`,
      startedAt: new Date(Date.now() - i * 60_000).toISOString(),
      lines: [{ at: new Date().toISOString(), text: "line" }],
      eventCount: 12,
    });
  }
  writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ version: 1, jobs }, null, 2)}\n`, "utf8");
  const entries = [];
  for (let i = 1; i <= 400; i += 1) {
    entries.push({
      seq: i,
      key: `k${i}`,
      at: new Date(Date.now() - (400 - i) * 3600_000).toISOString(),
      askedAt: new Date(Date.now() - (400 - i) * 3600_000).toISOString(),
      assistantId: ids[i % ids.length],
      assistantName: `Assistant #${(i % ids.length) + 1}`,
      thread: `done-thread-${i % 70}`,
      jobId: `job${String(i % 70).padStart(4, "0")}`,
      question: `question ${i}?`,
      choices: ["one", "two", "three", "four"],
      status: "answered",
      answer: "one",
    });
  }
  writeFileSync(path.join(state, "clarify-history.json"), `${JSON.stringify({ version: 1, seq: 400, entries }, null, 2)}\n`, "utf8");
  // The book's own shape (lib/collision-book.js load): `records`, one per pair, with both sides and the shared files.
  const records = [];
  for (let i = 1; i <= 300; i += 1) {
    records.push({
      key: `fixture/${i}`,
      project: "fixture",
      source: "detected",
      a: { path: `trees/a${i}`, branch: `b${i}`, name: `tree a${i}` },
      b: { path: `trees/b${i}`, branch: `b${i}`, name: `tree b${i}` },
      files: [`lib/f${i}.js`],
      firstAt: new Date(Date.now() - i * 60_000).toISOString(),
      lastAt: new Date(Date.now() - i * 30_000).toISOString(),
      passes: 1 + (i % 3),
    });
  }
  writeFileSync(path.join(state, "collisions.json"), `${JSON.stringify({ version: 1, records }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "deliverables.json"), `${JSON.stringify({ version: 1, entries: [] }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "element.json"), `${JSON.stringify({ version: 1, messages: [], outbox: null, failures: [] }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "permissions-history.json"), `${JSON.stringify({ version: 1, entries: [] }, null, 2)}\n`, "utf8");
  const trees = path.join(to, "trees");
  mkdirSync(trees, { recursive: true });
  for (const id of ids) {
    const tasks = [];
    let nextId = 1;
    for (let i = 0; i < 3; i += 1) {
      const tree = path.join(trees, `${id}-live-${i}`);
      mkdirSync(tree, { recursive: true });
      tasks.push({ id: nextId++, title: `live ${i}`, state: i === 0 ? "running" : "queued", worktree: slash(tree), files: [`lib/live${i}.js`], threads: [`fixture-thread-${i}`] });
    }
    for (let i = 0; i < 47; i += 1) {
      const tree = path.join(trees, `${id}-done-${i}`);
      mkdirSync(tree, { recursive: true });
      tasks.push({ id: nextId++, title: `done ${i}`, state: "done", worktree: slash(tree), files: [], threads: [] });
    }
    mkdirSync(path.join(state, "assistants", id), { recursive: true });
    writeFileSync(path.join(state, "assistants", id, "queue.json"), `${JSON.stringify({ version: 1, nextId, tasks }, null, 2)}\n`, "utf8");
  }
  return { state, copied: ["fixture: 70 jobs (7 live), 400 clarify rows, 300 collisions, 4 queues x 50 rows"] };
}

// ---- the arms -------------------------------------------------------------------------------------------------
function makeArm(dir, from) {
  mkdirSync(dir, { recursive: true });
  if (from === "archive") {
    const tar = path.join(dir, "base.tar");
    execFileSync("git", ["-C", slash(TREE), "archive", "--format=tar", `--output=${slash(tar)}`, BASE], { windowsHide: true });
    execFileSync("tar", ["--force-local", "-xf", slash(tar), "-C", slash(dir)], { windowsHide: true });
    rmSync(tar, { force: true });
    return dir;
  }
  const tar = path.join(dir, "head.tar");
  execFileSync(
    "tar",
    ["--force-local", "-cf", slash(tar), "--exclude=.git", "--exclude=.worktrees", "--exclude=data", "--exclude=node_modules", "--exclude=logs", "-C", slash(TREE), "."],
    { windowsHide: true },
  );
  execFileSync("tar", ["--force-local", "-xf", slash(tar), "-C", slash(dir)], { windowsHide: true });
  rmSync(tar, { force: true });
  return dir;
}

// The panel's own sentry tick is parked on the copies: it ends in a sweep of every queue, which would put hundreds of
// stats inside every sample and stop the two arms being comparable. Same rule as tools/measure-queue-read.mjs.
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

function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const src = path.join(from, name);
    const dst = path.join(to, name);
    if (statSync(src).isDirectory()) copyTree(src, dst);
    else copyFileSync(src, dst);
  }
}

// WHAT THE GRADED GETS AND THE HANDLERS READ, counted from the copy itself so the report's table quotes the store it
// was measured on rather than a guess.
function storeShape(stateDir) {
  const read = (name, dflt) => {
    const file = path.join(stateDir, name);
    if (!existsSync(file)) return dflt;
    try {
      return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch {
      return dflt;
    }
  };
  const jobs = read("jobs.json", { jobs: [] });
  const jobRows = Array.isArray(jobs.jobs) ? jobs.jobs : [];
  const clarify = read("clarify-history.json", { entries: [] });
  const collisions = read("collisions.json", { pairs: [] });
  const queueRows = [];
  const dir = path.join(stateDir, "assistants");
  for (const id of existsSync(dir) ? readdirSync(dir) : []) {
    const q = read(path.join("assistants", id, "queue.json"), { tasks: [] });
    queueRows.push({ id, rows: Array.isArray(q.tasks) ? q.tasks.length : 0 });
  }
  return {
    jobs: jobRows.length,
    live: jobRows.filter((j) => ["running", "queued"].includes(String(j.status))).length,
    clarifyRows: Array.isArray(clarify.entries) ? clarify.entries.length : 0,
    // The book reads `records`; a store from an earlier build wrote `pairs`. Count whichever the file carries.
    collisionPairs: Array.isArray(collisions.records) ? collisions.records.length : Array.isArray(collisions.pairs) ? collisions.pairs.length : 0,
    queues: queueRows,
    bytes: Object.fromEntries(
      SNAPSHOT_FILES.map((name) => [name, existsSync(path.join(stateDir, name)) ? statSync(path.join(stateDir, name)).size : 0]).filter(([, n]) => n > 0),
    ),
  };
}

// ---- one arm ----------------------------------------------------------------------------------------------------
async function measureArm({ label, source, snapshotDir }) {
  const dir = path.join(WORK, `arm-${label}`);
  makeArm(dir, source);
  const data = path.join(dir, "data");
  mkdirSync(data, { recursive: true });
  copyTree(snapshotDir, path.join(data, "state"));
  const stateDir = path.join(data, "state");
  quiesce(stateDir);
  const shape = storeShape(stateDir);
  const panel = await startPanel({
    root: dir,
    dir: path.join(dir, "panel"),
    token: TOKEN,
    freeze: false,
    config: {
      dataDir: data,
      jobsFile: path.join(stateDir, "jobs.json"),
      assistantFile: path.join(stateDir, "assistant.json"),
      assistantsFile: path.join(stateDir, "assistants.json"),
      scanRoots: [path.join(dir, "no-projects")],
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
  const thread = `fixture-thread-0`;
  const headers = { "x-panel-token": TOKEN };
  const read = async (url) => {
    const t0 = performance.now();
    try {
      const res = await fetch(panel.base + url, { headers });
      const text = await res.text();
      return { ms: performance.now() - t0, bytes: text.length, status: res.status };
    } catch (err) {
      return { ms: performance.now() - t0, bytes: 0, status: 0, error: String(err?.message || err) };
    }
  };
  const urlFor = (u) => u.replace("__THREAD__", thread);
  try {
    // The panel's own boot passes finish in the first seconds (the store's first fold, the projects cache, the hosts
    // seed); a load phase started inside them measures the boot, not the pollers. Three seconds is longer than any
    // boot pass measured on this store and short enough to keep the harness a minute long.
    await sleep(3_000);
    // One warm-up per endpoint, discarded: the first read past the module loader and the first parse of each store are
    // not what a poller waits for.
    for (const e of ENDPOINTS) await read(urlFor(e.url));
    // A COLD READ AND A BURST. `cold` waits out the widest window in the table before every sample, so the number is the
    // read itself and not a held answer; `burst` is five polls 100 ms apart, which is what a second tab, a visibility
    // change or two surfaces on one clock actually do - and on the head arm the last four are what the cache answers.
    const COLD_GAP_MS = 1_200;
    const rest = {};
    for (const e of ENDPOINTS) {
      const samples = [];
      let bytes = 0;
      for (let i = 0; i < SAMPLES; i += 1) {
        await sleep(COLD_GAP_MS);
        const one = await read(urlFor(e.url));
        samples.push(one.ms);
        bytes = one.bytes;
      }
      const burst = [];
      for (let i = 0; i < 5; i += 1) {
        const one = await read(urlFor(e.url));
        burst.push(one.ms);
        if (i < 4) await sleep(100);
      }
      rest[e.id] = { samples: samples.map(r1), median: median(samples), max: r1(worst(samples)), bytes, burst: burst.map(r1), burstMax: r1(worst(burst)) };
    }

    // UNDER THE PAGE: every poller the page runs, at its own cadence, for --seconds. Every response is timed.
    const load = {};
    const bump = (id, ms) => {
      (load[id] = load[id] || []).push(ms);
    };
    const startedAt = Date.now();
    const timers = [];
    const probe = async (id, url) => {
      const one = await read(urlFor(url));
      bump(id, one.ms);
    };
    for (const p of POLLERS) {
      const fire = async () => {
        if (Date.now() - startedAt > SECONDS * 1000) return;
        await probe(p.id, p.url);
        if (Date.now() - startedAt > SECONDS * 1000) return;
        timers.push(setTimeout(() => void fire(), p.everyMs));
      };
      timers.push(setTimeout(() => void fire(), 30));
    }
    // The row's own 14-byte probe: /api/approvals once a second while everything else polls.
    const approvals = [];
    for (let t = 0; t <= SECONDS; t += 1) {
      await sleep(Math.min(1000, Math.max(0, startedAt + (t + 1) * 1000 - Date.now())));
      const one = await read("/api/approvals");
      approvals.push(one.ms);
      bump("approvals", one.ms);
      if (Date.now() - startedAt > SECONDS * 1000) break;
    }
    for (const t of timers) clearTimeout(t);
    await sleep(1200);
    const under = {};
    for (const [id, list] of Object.entries(load)) under[id] = { n: list.length, median: median(list), p95: pct(list, 95), max: r1(worst(list)) };

    const log = panel.log();
    const slow = log
      .split(/\r?\n/)
      .filter((l) => l.includes("slow request:"))
      .map((l) => l.trim());
    const slowBy = {};
    for (const line of slow) {
      const m = /slow request: (GET|POST) (\S+) took (\d+)ms/.exec(line);
      if (!m) continue;
      const key = m[2].split("?")[0];
      slowBy[key] = (slowBy[key] || 0) + 1;
    }
    const worstLine = slow
      .map((line) => {
        const m = /took (\d+)ms/.exec(line);
        return { line, ms: m ? Number(m[1]) : 0 };
      })
      .sort((a, b) => b.ms - a.ms)[0];
    return {
      label,
      shape,
      rest,
      under,
      approvals: { median: median(approvals), max: r1(worst(approvals)), bytes: (await read("/api/approvals")).bytes },
      slow: { count: slow.length, by: slowBy, worst: worstLine ? worstLine.line : null, lines: slow.slice(0, 40) },
      base: panel.base,
      stop: panel.stop,
    };
  } catch (err) {
    await panel.stop();
    throw err;
  }
}

// ---- run --------------------------------------------------------------------------------------------------------
const WORK = path.join(os.tmpdir(), `wag-panel-reads-${Date.now().toString(36)}`);
mkdirSync(WORK, { recursive: true });
const snapshotDir = path.join(WORK, "snapshot");
const store = FIXTURE ? fixtureStore(WORK) : snapshot(LIVE_STATE, WORK);
mkdirSync(path.join(WORK, "snapshot"), { recursive: true });
copyTree(store.state, snapshotDir);

const say = (s) => console.log(s);
say(`base            ${BASE}${argv.includes("--base") ? ` (--base ${opt("--base")})` : " (origin/main)"}`);
say(`store           ${FIXTURE ? "fixture" : slash(LIVE_STATE)}`);
const shape = storeShape(snapshotDir);
say(`store shape     ${shape.jobs} jobs (${shape.live} live), ${shape.clarifyRows} clarify rows, ${shape.collisionPairs} collision pairs, queues ${shape.queues.map((q) => `${q.id}:${q.rows}`).join(" ")}`);
say(`copied          ${store.copied.length} files`);
say(`samples         ${SAMPLES} at rest, ${SECONDS}s under the page's pollers`);

const arms = [];
for (const [label, source] of [["base", "archive"], ["head", "contents"]]) {
  say(`\n== ${label} arm`);
  const arm = await measureArm({ label, source, snapshotDir });
  arms.push(arm);
  say(`   at rest (ms, cold median / max; then a burst of 5 within the window, last)`);
  for (const e of ENDPOINTS) {
    const r = arm.rest[e.id];
    say(`   ${e.id.padEnd(17)} ${String(r.median).padStart(8)} / ${String(r.max).padStart(8)}  burst max ${String(r.burstMax).padStart(8)}   ${String(r.bytes).padStart(7)} B`);
  }
  say(`   under the page (ms, n / median / p95 / max)`);
  for (const [id, u] of Object.entries(arm.under)) say(`   ${id.padEnd(17)} ${String(u.n).padStart(4)}  ${String(u.median).padStart(8)} / ${String(u.p95).padStart(8)} / ${String(u.max).padStart(8)}`);
  say(`   approvals       ${arm.approvals.median} ms median, ${arm.approvals.max} ms max, ${arm.approvals.bytes} B`);
  say(`   slow lines      ${arm.slow.count} ${JSON.stringify(arm.slow.by)}`);
  if (arm.slow.worst) say(`   worst line      ${arm.slow.worst}`);
}

if (!KEEP) {
  for (const arm of arms) await arm.stop();
  rmSync(WORK, { recursive: true, force: true });
} else {
  say(`\nkept            ${slash(WORK)}`);
  for (const arm of arms) {
    say(`   ${arm.label} panel  ${arm.base}`);
    arm.stop();
  }
}

const payload = {
  at: new Date().toISOString(),
  base: BASE,
  fixture: FIXTURE,
  snapshot: FIXTURE ? "fixture" : slash(LIVE_STATE),
  samples: SAMPLES,
  seconds: SECONDS,
  shape,
  arms: arms.map((a) => ({ label: a.label, rest: a.rest, under: a.under, approvals: a.approvals, slow: { count: a.slow.count, by: a.slow.by, worst: a.slow.worst, lines: a.slow.lines } })),
};
if (JSON_OUT) writeFileSync(JSON_OUT, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
