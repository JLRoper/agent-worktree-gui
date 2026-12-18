#!/usr/bin/env node
// THE BOOT BENCH: one boot pass over this machine's real fleet, with a lag sampler beside it.
//
// WHY. A restart's handshake is fast and the boot pass is not: the 06:21 boot on this host mapped 41 projects and
// 400 trees in 52.7s while the loop was held 18 times for 33.6s in total artist and the worst hold was 3274ms. The
// boot timing line in the log names the phases but not what the loop paid, and the loop is what a reader feels.
//
// WHAT THIS MEASURES, and why each part is real:
//   - the projects: the panel's own discovery cache (copied into a scratch folder, never written through), so the
//     pass walks the fleet the panel walks rather than a fixture of it;
//   - the rows: the panel's own tree cache, seeded into a fresh Store exactly as server.js seeds it, so a boot in
//     `cached` mode takes the same path the reader's restart takes;
//   - the git: the real Pool, with its worker threads, so a spawn held off the main loop stays off it here too;
//   - the turnover reads: wired the way server.js wires them (one `for-each-ref` per project per hook), because on
//     this host a spawn on the main thread is the expensive thing the boot does;
//   - the loop: a 10ms sampler, which is the same shape lib/loop-lag.js uses.
//
//   node tools/bench-boot.mjs                     measure this checkout against the panel's own state
//   node tools/bench-boot.mjs --json              the same numbers as one JSON object
//   node tools/bench-boot.mjs --repeat 2           two passes, the second over the warm caches
//   node tools/bench-boot.mjs --threads 4          the pool's size (default: the panel's config)
//   node tools/bench-boot.mjs --stall-ms 150       what counts as a stall in the summary
//   node tools/bench-boot.mjs --no-turnover        leave the turnover hooks off (isolate their cost)
//
// It writes nothing under the panel's state folder: the cache copies and the tier book live in a scratch folder that
// is removed on the way out unless --keep is given.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_SEED_FILE, Hosts } from "../lib/hosts.js";
import { readTurnoverRefs } from "../lib/turnover-prune.js";
import { gitIn } from "../lib/scan.js";
import { Pool } from "../lib/pool.js";
import { ProjectRegistry } from "../lib/projects.js";
import { Scheduler } from "../lib/scheduler.js";
import { Store } from "../lib/store.js";
import { readTreeCache } from "../lib/tree-cache.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const HOME = process.env.WAG_HOME ? path.resolve(process.env.WAG_HOME) : path.join(os.homedir(), ".wag");

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith("--") ? v : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

const JSON_OUT = flag("json");
const REPEAT = Math.max(1, Number(arg("repeat", 1)) || 1);
const STALL_MS = Math.max(20, Number(arg("stall-ms", 150)) || 150);
const KEEP = flag("keep");
const NO_TURNOVER = flag("no-turnover");
const say = (...a) => {
  if (!JSON_OUT) console.log(...a);
};
const round = (n) => Math.round(n * 10) / 10;

// The panel's settings live in the primary checkout (a config.json is the reader's file, not a repo file), so a run
// from a worktree reads it there. --config overrides both.
const configFile = (() => {
  const explicit = arg("config", null);
  if (explicit) return path.resolve(String(explicit));
  for (const file of [path.join(ROOT, "config.json"), path.resolve(ROOT, "..", "..", "config.json"), path.join(HOME, "config.json")]) {
    if (existsSync(file)) return file;
  }
  return null;
})();
const panelConfig = (() => {
  try {
    return JSON.parse(readFileSync(configFile, "utf8"));
  } catch {
    return {};
  }
})();

const WORK = mkdtempSync(path.join(os.tmpdir(), "wag-boot-bench-"));
const stateDir = path.join(HOME, "state");
const projectsCache = path.join(WORK, "projects.json");
const treeCacheFile = path.join(WORK, "tree-cache.json");
const tierFile = path.join(WORK, "tiers.json");
let seededRows = 0;
let paddedRows = 0;

// The registry's cache and the tree cache, copied: a bench must not move the live board's files.
for (const [from, to] of [
  [path.join(stateDir, "projects.json"), projectsCache],
  [path.join(stateDir, "tree-cache.json"), treeCacheFile],
  [path.join(stateDir, "tiers.json"), tierFile],
]) {
  try {
    if (existsSync(from)) copyFileSync(from, to);
  } catch {
    /* a missing file is a cold cache, not a failed bench */
  }
}

// A sampler, not a profiler: it asks for a 10 ms timer and records how late each one was. That lateness IS the cost
// one turn of the loop paid, and every synchronous span the pass holds shows up in it.
function lagSampler() {
  const lags = [];
  let expected = performance.now() + 10;
  let timer = null;
  let stopped = false;
  const tick = () => {
    const now = performance.now();
    lags.push(Math.max(0, now - expected));
    expected = now + 10;
    if (!stopped) timer = setTimeout(tick, 10);
  };
  timer = setTimeout(tick, 10);
  return () => {
    stopped = true;
    clearTimeout(timer);
    const sorted = [...lags].sort((a, b) => a - b);
    const q = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);
    const stalls = lags.filter((ms) => ms >= STALL_MS);
    return {
      samples: lags.length,
      p50: round(q(0.5)),
      p95: round(q(0.95)),
      max: round(sorted[sorted.length - 1] || 0),
      stalls: stalls.length,
      stallMs: round(stalls.reduce((sum, ms) => sum + ms, 0)),
    };
  };
}

// The turnover hooks, wired the way server.js wires them: ONE `for-each-ref` per project per hook. They are on this
// bench because they are on the boot path today, and on this host a spawn on the main thread holds the loop for
// around a second (test/meta-off-loop.test.js:3).
function turnoverHooks() {
  if (NO_TURNOVER) return { pruneTurnover: null, checkTurnover: null };
  const read = (project) => readTurnoverRefs(project, { git: gitIn });
  return {
    pruneTurnover: async (project) => {
      await read(project);
      return { ok: true, dropped: [] };
    },
    checkTurnover: async (project) => {
      await read(project);
      return { ok: true };
    },
  };
}

function build() {
  const store = new Store();
  const cached = readTreeCache(treeCacheFile, { log: () => {} });
  seededRows = 0;
  for (const t of cached.trees || []) {
    try {
      store.seedCached(t);
      seededRows += 1;
    } catch {
      /* a cache entry the store refuses is a cold row, not a failed bench */
    }
  }
  // A project the cache holds no row for would be READ by the boot (bootCached is false), and the panel's own 06:21
  // boot read none ("0 row scan(s), 400 deferred"). Seed one row per such project so the bench walks the shape the
  // panel walks, and say how many it had to add.
  const cfg = {
    scanRoots: panelConfig.scanRoots || [],
    projects: [],
    discovery: panelConfig.discovery || { worktreeSource: "git" },
    tierDays: panelConfig.tierDays,
    tierBuckets: panelConfig.tierBuckets,
    tierCheckSeconds: panelConfig.tierCheckSeconds,
    threads: Number(arg("threads", panelConfig.threads ?? 4)) || 4,
    scanMode: "all",
    bootMode: "cached",
    bootRowsPerProject: 10,
    bootBacklogSeconds: 120,
    fetchSeconds: -1,
    remoteCacheSeconds: 0,
    prCacheSeconds: 0,
    turnoverPruneSeconds: 300,
    turnoverCheckSeconds: 30,
    slowSeconds: panelConfig.slowSeconds || 60,
    stateDir: WORK,
  };
  const registry = new ProjectRegistry({
    getConfig: () => cfg,
    store,
    cacheFile: projectsCache,
    tierFile,
    log: () => {},
  });
  // Now that the projects are known, pad the gaps so every one of them takes the cached path.
  for (const project of registry.projects) {
    if (store.rowsFor(project.name).length) continue;
    store.seedCached({ project: project.name, path: project.path, branch: project.mainBranch || null, readAt: new Date().toISOString() });
    paddedRows += 1;
  }
  seededRows += paddedRows;
  const pool = new Pool(cfg.threads);
  const hosts = new Hosts({ file: null, seedFile: DEFAULT_SEED_FILE });
  const scheduler = new Scheduler({
    config: cfg,
    store,
    pool,
    registry,
    hosts,
    getProjects: () => registry.projects,
    listWorktrees: async () => [],
    ...turnoverHooks(),
  });
  return { cfg, store, registry, pool, scheduler };
}

// The boot pass, one repeat. `scheduler.bootPass()` is the unit start() runs; a build without it (the base this bench
// is measuring a change against) gets the same sequence inline, so a before number is measured by the same harness.
async function onePass({ scheduler, projects }) {
  const lag = lagSampler();
  const t0 = Date.now();
  if (typeof scheduler.bootPass === "function") {
    await scheduler.bootPass();
  } else {
    scheduler.bootReport = {
      at: new Date(t0).toISOString(),
      totalMs: null,
      projects: 0,
      recentRead: 0,
      rowsScanned: 0,
      trees: 0,
      remoteAnswers: 0,
      remoteAnswerMs: 0,
      metaMs: 0,
      reconcileMs: 0,
      boardMs: 0,
      rowsMs: 0,
      perProject: [],
    };
    try {
      await scheduler.fullPass({ discover: true, fetch: false, rows: true, boot: true });
    } finally {
      const report = scheduler.bootReport;
      scheduler.bootReport = null;
      report.totalMs = Date.now() - t0;
      scheduler.stats.lastBoot = report;
    }
  }
  const wallMs = Date.now() - t0;
  return { wallMs, loop: lag(), report: scheduler.bootTiming || scheduler.stats.lastBoot || null, projects };
}

const { cfg, registry, pool, scheduler } = build();
const projects = registry.projects.map((p) => p.name);
say(`boot bench: ${configFile || "no config"} | ${projects.length} project(s), ${seededRows} seeded row(s) (${paddedRows} padded), pool ${cfg.threads}, stall limit ${STALL_MS}ms`);

const runs = [];
for (let i = 0; i < REPEAT; i += 1) {
  const out = await onePass({ scheduler, projects });
  const r = out.report || {};
  runs.push({
    pass: i + 1,
    wallMs: out.wallMs,
    bootMs: r.totalMs ?? out.wallMs,
    projects: r.projects ?? 0,
    trees: r.trees ?? 0,
    rowsScanned: r.rowsScanned ?? 0,
    rowsDeferred: r.rowsDeferred ?? 0,
    phases: {
      metaMs: r.metaMs ?? 0,
      reconcileMs: r.reconcileMs ?? 0,
      boardMs: r.boardMs ?? 0,
      remoteMs: r.remoteAnswerMs ?? 0,
      rowsMs: r.rowsMs ?? 0,
    },
    slices: r.slices ?? null,
    loop: out.loop,
    slowest: (r.perProject || []).slice(0, 5).map((p) => `${p.name} ${p.ms}ms`),
  });
  say(
    `  pass ${i + 1}: bootMs ${out.wallMs} (report ${r.totalMs ?? "n/a"}) | ${r.projects ?? 0} project(s), ${r.trees ?? 0} tree(s), ${r.rowsScanned ?? 0} row scan(s), ${r.rowsDeferred ?? 0} deferred` +
      ` | loop max ${out.loop.max}ms, ${out.loop.stalls} stall(s) >= ${STALL_MS}ms totalling ${out.loop.stallMs}ms, p95 ${out.loop.p95}ms` +
      (r.slices != null ? ` | ${r.slices} slice(s)` : ""),
  );
}

await pool.close?.();
try {
  rmSync(WORK, { recursive: true, force: true });
} catch {
  /* a scratch folder that will not go is not a failed bench */
}
if (JSON_OUT) console.log(JSON.stringify({ config: configFile, stallMs: STALL_MS, runs }, null, 1));
