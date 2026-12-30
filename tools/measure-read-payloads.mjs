// THE READS THE SEARCH WAITS BEHIND, TIMED IN TWO ARMS (queue row 1639).
//
// The reader's failure: the assistant's turn box declared "the panel server did not answer within 8s" for a query that
// had hits. The search waits on the panel's own loop, so the row's question is what the panel's biggest reads cost and
// what they ship - GET /api/jobs and GET /api/state - and what the search itself costs beside the box's ceiling.
//
//   node tools/measure-read-payloads.mjs                       # this tree against origin/main
//   node tools/measure-read-payloads.mjs --base HEAD --samples 5 --json out.json
//   node tools/measure-read-payloads.mjs --keep                # leave both sandboxes on disk
//
// WHAT IT MEASURES, and on what:
//
//   the fixture    ONE copy of the reader's own state (the named files only, hashed and printed), handed to both arms.
//                  The live panel writes while it is read, so a polled read is not reproducible across two moments; a
//                  frozen copy is the only way two arms measure one board.
//   both arms      the base exported with `git archive <ref>`, and the head from this tree (uncommitted work
//                  included), each booted as its own panel on its own free port, with the scans frozen and the
//                  assistant's own tick an hour away, so a sample is the request and not a background pass.
//   COLD           for /api/jobs, a read on a cache key the panel has never held (`?_=<n>`): the handler runs, so the
//                  number is the list's own build and stringify plus the transfer. Five of them, five distinct keys.
//                  for /api/state and the search, the FIRST read that answered a full body in that process (n=1 and n=1
//                  - printed with the count, never presented as five).
//   WARM           five sequential reads with the caches holding (for /api/jobs the panel's own read cache says so with
//                  `x-wag-read-cache: hit`, and that header is recorded beside the sample).
//   CONTENDED      the search started while a board read is in flight - the reader's own case, three rounds - so the
//                  claim "the search waits behind the panel's reads" is measured rather than asserted.
//
// WHAT IT IS NOT: a gate. It asserts nothing and exits 0 with a table. It never touches the reader's panel: own ports,
// own data directory, own copy of the state.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const KEEP = argv.includes("--keep");
const JSON_OUT = opt("--json", "");
const TOKEN = "measure-read-payloads";
const SEARCH_QUERY = opt("--query", "turn");
const WORK = path.join(os.tmpdir(), `wag-measure-payloads-${process.pid}`);
const slash = (p) => String(p || "").replace(/\\/g, "/");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const median = (list) => {
  const s = [...list].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length / 2))] : null;
};
const worst = (list) => (list.length ? Math.max(...list) : null);
const git = (...args) => execFileSync("git", ["-C", slash(TREE), ...args], { encoding: "utf8", windowsHide: true }).trim();
const BASE = git("rev-parse", argv.includes("--base") && opt("--base") ? opt("--base") : "origin/main");
const HEAD = git("rev-parse", "HEAD");

// ---- the fixture -----------------------------------------------------------------------------------------------
// NAMED FILES: the live state folder also carries journals and stale temp files no read in this table touches, and
// copying them would make the two arms start from different bytes for no gain.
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
  "tree-cache.json",
];

function snapshotState(from, to) {
  mkdirSync(path.join(to, "assistants"), { recursive: true });
  const copied = [];
  for (const name of SNAPSHOT_FILES) {
    const src = path.join(from, name);
    if (!existsSync(src)) continue;
    copyFileSync(src, path.join(to, name));
    copied.push(name);
  }
  const assistants = path.join(from, "assistants");
  for (const id of existsSync(assistants) ? readdirSync(assistants) : []) {
    for (const name of ["queue.json", "settings.json", "turns.json", "search.json"]) {
      const src = path.join(assistants, id, name);
      if (!existsSync(src)) continue;
      mkdirSync(path.join(to, "assistants", id), { recursive: true });
      copyFileSync(src, path.join(to, "assistants", id, name));
      copied.push(`assistants/${id}/${name}`);
    }
  }
  return copied;
}

// The hash is over the COPIED bytes, so the report can say the two arms read one fixture rather than two copies of it.
function hashTree(dir) {
  const h = createHash("sha256");
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = path.join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else h.update(`${slash(p).replace(slash(dir), "")}:`).update(readFileSync(p));
    }
  };
  walk(dir);
  return h.digest("hex");
}

const QUIESCE_MS = 3_600_000;
function quiesce(stateDir) {
  const patch = (file) => {
    if (!existsSync(file)) return;
    try {
      const doc = JSON.parse(readFileSync(file, "utf8"));
      if (!doc || typeof doc !== "object") return;
      if (doc.settings && typeof doc.settings === "object") doc.settings.seconds = QUIESCE_MS / 1000;
      writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    } catch {
      /* an unreadable copy states nothing; the boot will say so */
    }
  };
  patch(path.join(stateDir, "assistant.json"));
  patch(path.join(stateDir, "assistants.json"));
  const dir = path.join(stateDir, "assistants");
  for (const id of existsSync(dir) ? readdirSync(dir) : []) patch(path.join(dir, id, "settings.json"));
}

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
  const rows = Array.isArray(jobs.jobs) ? jobs.jobs : [];
  const projects = read("tree-cache.json", { projects: [] });
  return {
    jobs: rows.length,
    live: rows.filter((j) => ["running", "queued", "starting"].includes(String(j.status))).length,
    lines: rows.reduce((n, j) => n + (Array.isArray(j.lines) ? j.lines.length : 0), 0),
    projects: Array.isArray(projects.projects) ? projects.projects.length : 0,
    bytes: Object.fromEntries(
      SNAPSHOT_FILES.map((name) => [name, existsSync(path.join(stateDir, name)) ? statSync(path.join(stateDir, name)).size : 0]).filter(([, n]) => n > 0),
    ),
  };
}

// ---- one arm ---------------------------------------------------------------------------------------------------
async function measureArm({ label, source, fixtureDir }) {
  const dir = path.join(WORK, `arm-${label}`);
  makeArm(dir, source);
  const data = path.join(dir, "data");
  const stateDir = path.join(data, "state");
  mkdirSync(data, { recursive: true });
  snapshotState(fixtureDir, stateDir);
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
  const headers = { "x-panel-token": TOKEN };
  const read = async (url) => {
    const t0 = performance.now();
    try {
      const res = await fetch(panel.base + url, { headers });
      const text = await res.text();
      return { ms: performance.now() - t0, bytes: Buffer.byteLength(text), status: res.status, text, cache: res.headers.get("x-wag-read-cache") || "" };
    } catch (err) {
      return { ms: performance.now() - t0, bytes: 0, status: 0, text: "", cache: "", error: String(err?.message || err) };
    }
  };
  const waitReady = async () => {
    for (let i = 0; i < 120; i += 1) {
      const r = await read("/api/config");
      if (r.status === 200) return r;
      await sleep(250);
    }
    return null;
  };

  await waitReady();

  // ---- /api/jobs, COLD: five keys the read cache has never held, so all five run the handler --------------------
  const jobsCold = [];
  let jobsBody = null;
  for (let i = 0; i < SAMPLES; i += 1) {
    const r = await read(`/api/jobs?cold=${i + 1}`);
    jobsCold.push(r);
    if (!jobsBody) jobsBody = r;
  }
  // ---- /api/jobs, WARM: the plain URL the page and the tools ask for. The first read fills the key, five are timed.
  await read("/api/jobs");
  const jobsWarm = [];
  for (let i = 0; i < SAMPLES; i += 1) jobsWarm.push(await read("/api/jobs"));

  // ---- /api/state, COLD: the first read that answered a FULL board (the pane-carrying frame). -------------------
  const stateCold = [];
  let stateFull = null;
  for (let i = 0; i < 30 && !stateFull; i += 1) {
    const r = await read("/api/state");
    if (/^\{/.test(r.text)) {
      try {
        if (Array.isArray(JSON.parse(r.text).jobs)) stateFull = r;
      } catch {
        /* a compact or torn frame is not the read this row is about */
      }
    }
    if (!stateFull) await sleep(250);
  }
  if (stateFull) stateCold.push(stateFull);
  const stateWarm = [];
  for (let i = 0; i < SAMPLES; i += 1) stateWarm.push(await read("/api/state"));

  // ---- the search: its own cold and warm numbers, with the page's own parameters and the row's ------------------
  const searchUrl = (limit) => `/api/assistant/search?q=${encodeURIComponent(SEARCH_QUERY)}&scope=all&limit=${limit}`;
  const searchCold = [];
  const firstSearch = await read(searchUrl(30));
  searchCold.push(firstSearch);
  const searchWarm30 = [];
  for (let i = 0; i < SAMPLES; i += 1) searchWarm30.push(await read(searchUrl(30)));
  const searchWarm10 = [];
  await read(searchUrl(10));
  for (let i = 0; i < SAMPLES; i += 1) searchWarm10.push(await read(searchUrl(10)));

  // ---- CONTENDED: the search started while a board read is in flight - the reader's own case -------------------
  const contended = [];
  for (let i = 0; i < 3; i += 1) {
    const board = read("/api/state");
    await sleep(100);
    const s = await read(searchUrl(10));
    const b = await board;
    contended.push({ ms: s.ms, bytes: s.bytes, status: s.status, boardMs: b.ms });
    await sleep(100);
  }

  const linesOf = (r) => {
    try {
      const body = JSON.parse(r.text);
      const list = Array.isArray(body.jobs) ? body.jobs : [];
      const bytes = list.reduce((n, j) => n + Buffer.byteLength(JSON.stringify(j.lines ?? null)), 0);
      const count = list.reduce((n, j) => n + (Array.isArray(j.lines) ? j.lines.length : 0), 0);
      const omitted = list.reduce((n, j) => n + (Number(j.linesOmitted) || 0), 0);
      return { cards: list.length, linesBytes: bytes, lines: count, omitted };
    } catch {
      return null;
    }
  };
  const matchedOf = (r) => {
    try {
      const body = JSON.parse(r.text);
      return { matched: body.matched ?? null, displayed: body.displayed ?? null, hits: Array.isArray(body.hits) ? body.hits.length : null };
    } catch {
      return null;
    }
  };
  const state = { jobsCold, jobsWarm, stateCold, stateWarm, searchCold, searchWarm30, searchWarm10, contended };
  const out = {
    label,
    base: BASE,
    head: HEAD,
    base64: false,
    root: dir,
    bootedAt: new Date().toISOString(),
    shape,
    endpoints: {
      "jobs-cold": { n: jobsCold.length, ms: jobsCold.map((r) => r1(r.ms)), bytes: jobsCold[0]?.bytes ?? 0, cache: jobsCold[0]?.cache ?? "", attribution: linesOf(jobsBody || jobsCold[0] || {}) },
      "jobs-warm": { n: jobsWarm.length, ms: jobsWarm.map((r) => r1(r.ms)), bytes: jobsWarm[0]?.bytes ?? 0, cache: jobsWarm[0]?.cache ?? "", attribution: linesOf(jobsWarm[0] || {}) },
      "state-cold": { n: stateCold.length, ms: stateCold.map((r) => r1(r.ms)), bytes: stateCold[0]?.bytes ?? 0, tookMs: stateCold[0] ? safeTook(stateCold[0].text) : null },
      "state-warm": { n: stateWarm.length, ms: stateWarm.map((r) => r1(r.ms)), bytes: stateWarm[0]?.bytes ?? 0, tookMs: stateWarm[0] ? safeTook(stateWarm[0].text) : null },
      "search-cold": { n: searchCold.length, ms: searchCold.map((r) => r1(r.ms)), bytes: searchCold[0]?.bytes ?? 0, answer: matchedOf(searchCold[0] || {}) },
      "search-warm-limit30": { n: searchWarm30.length, ms: searchWarm30.map((r) => r1(r.ms)), bytes: searchWarm30[0]?.bytes ?? 0, answer: matchedOf(searchWarm30[0] || {}) },
      "search-warm-limit10": { n: searchWarm10.length, ms: searchWarm10.map((r) => r1(r.ms)), bytes: searchWarm10[0]?.bytes ?? 0, answer: matchedOf(searchWarm10[0] || {}) },
      contended: { n: contended.length, ms: contended.map((c) => r1(c.ms)), boardMs: contended.map((c) => r1(c.boardMs)) },
    },
    raw: state,
  };
  try {
    panel.stop();
  } catch {
    /* the panel may already be down */
  }
  return out;
}

function safeTook(text) {
  try {
    return JSON.parse(text).tookMs ?? null;
  } catch {
    return null;
  }
}

// ---- both arms --------------------------------------------------------------------------------------------------
mkdirSync(WORK, { recursive: true });
const fixture = path.join(WORK, "fixture");
const copied = snapshotState(LIVE_STATE, fixture);
const fixtureHash = hashTree(fixture);
const shape = storeShape(fixture);
say(`fixture   ${copied.length} files from the live state, sha256 ${fixtureHash.slice(0, 16)}`);
say(`          ${shape.jobs} job cards (${shape.live} live), ${shape.lines} console lines, ${shape.projects} cached projects`);
say(`base      origin/main ${BASE.slice(0, 8)}   head ${HEAD.slice(0, 8)}`);

const arms = [];
for (const [label, source] of [["base", "archive"], ["head", "tree"]]) {
  const arm = await measureArm({ label, source, fixtureDir: fixture });
  arms.push(arm);
  say(`\n== ${label} arm ==`);
  for (const [id, row] of Object.entries(arm.endpoints)) {
    if (id === "contended") {
      say(`   ${id.padEnd(20)} n=${row.n}  ms ${row.ms.join(" / ")}  board read ${row.boardMs.join(" / ")}`);
      continue;
    }
    const att = row.attribution ? `  lines ${row.attribution.lines} (${row.attribution.linesBytes} B) omitted ${row.attribution.omitted}` : "";
    const ans = row.answer ? `  matched ${row.answer.matched} displayed ${row.answer.displayed}` : "";
    say(`   ${id.padEnd(20)} n=${row.n}  med ${String(r1(median(row.ms))).padStart(8)}  max ${String(r1(worst(row.ms))).padStart(8)}  ${String(row.bytes).padStart(8)} B${row.cache ? `  cache ${row.cache}` : ""}${att}${ans}`);
  }
}

if (JSON_OUT) {
  writeFileSync(JSON_OUT, `${JSON.stringify({ fixtureHash, shape, base: BASE, head: HEAD, samples: SAMPLES, arms }, null, 2)}\n`, "utf8");
  say(`\njson      ${JSON_OUT}`);
}
if (!KEEP) rmSync(WORK, { recursive: true, force: true });
else say(`sandboxes ${WORK}`);

function say(line) {
  process.stdout.write(`${line}\n`);
}
