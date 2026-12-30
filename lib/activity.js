// Liveness evidence for worktrees. Four independent sources, each cheap and
// cached, so the composite can name WHICH signal fired instead of guessing.
//
//   files  - mtimes of the files git reports dirty (a *recent edit*, not a session)
//   hermes - Hermes' own session store: a session whose cwd is this worktree
//   claude - Claude Code's ~/.claude/sessions files (live pid) and transcripts, placed the same way
//   board  - the repo's .agentboard/{PID}.json coordination claim, PID alive now
//   ports  - the dev server declared in that worktree's .env, actually listening
//
// Note on what is deliberately absent: process->worktree matching by command
// line. On this box hermes.exe exposes no cwd and Kilo runs as a generic node
// process, so a "some process is running" signal would be guesswork. The two
// authoritative identity sources (Hermes' session store, the repo's board) are
// used instead.
// The panel's child supervisor: every helper here carries a hard ceiling for its kind and is killed with
// its tree at the deadline, when its scope settles and on shutdown (lib/child-tree.js).
import { childExec, panelChildren } from "./child-tree.js";
import { existsSync } from "node:fs";
import { readFile, readdir, stat, open } from "node:fs/promises";
import path from "node:path";
import { Worker, isMainThread, threadId } from "node:worker_threads";
import { hermesHome } from "./hermes-runtime.js";
import { DEFAULT_GATEWAY_PROFILE, gatewayProfileDir, servedProfiles } from "./gateway-profile.js";
// Which sessions the panel itself opened (queue row 1077): a panel-named session is never placed on a row by
// looking open - its job record is the only link.
import { panelThreadId } from "./session-reconcile.js";

const pexec = childExec;

const TTL = { ports: 4000, pids: 4000, hermes: 5000, claude: 5000, board: 5000, env: 15000 };
const cache = new Map();

// ---- the memo cache is bounded by the rows the panel SERVES, not by a flat ceiling (queue row 1644) -----------
//
// A `board:<path>` or `env:<path>` memo key IS one row of the board: the key is the worktree path the row draws
// from. The cache used to be capped at a flat 512 keys, a number chosen for a smaller board. Measured on the live
// panel on 2026-12-30: 618 rows served, so 1,236 path keys are in use (2 per row) and the cache sat at exactly
// 512 - it evicted a LIVE row's entry on almost every pass, and the next pass re-read that row's `.agentboard`
// directory and `.env` file. A bound smaller than the store does not bound the heap; it only guarantees churn.
//
// SO THE BOUND IS THE STORE'S OWN SIZE: the fixed handful of global keys, plus two keys per live row. The live set
// is replaced wholesale by the pass that already walks every row (`hermesSessionRoots`/`claudeSessionRoots` are
// handed the board's tree list), so the set itself cannot grow - it is the store's row list, never a history of
// paths the panel has seen.
export const MEMO_GLOBAL_KEYS = 6; // hermes, hermesPaths, ports, pids, claude, claudePaths
export const MEMO_KEYS_PER_WORKTREE = 2; // board:<path>, env:<path>
// Before the first pass names its rows (a boot) there is no live set, and a small board needs a floor even then:
// 64 keys is a few dozen rows of slack, and it is small enough that a store which never reports its rows still
// cannot accumulate a per-path history.
export const MEMO_CACHE_MIN = 64;
// A tree list this large is not a fleet this panel serves. This is the one number that is not derived, and it is a
// backstop for a pathological store (a 100k-row list would otherwise ask for 200k keys), never the bound itself.
// Its cost is bounded with it: at 4096 keys the measured key+overhead figure is well under a megabyte, so the
// ceiling cannot become the leak it guards against.
export const MEMO_CACHE_MAX = 4096;

// The rows the store holds right now, normalised the way `board:`/`env:` keys are. Written by
// `noteLiveWorktrees` (wholesale) and by nothing else: a per-call "mark this path live" door would let an arbitrary
// caller grow the set, which is the same defect in a different map.
const liveWorktrees = new Set();

/**
 * The rows the panel serves now: the board's own tree list, handed in by the pass that walks it. Wholesale, not
 * merged - a row that left the store must leave this set in the same call, or it would keep its cache entry.
 */
export function noteLiveWorktrees(paths) {
  const next = new Set();
  for (const p of Array.isArray(paths) ? paths : []) {
    const key = norm(p);
    if (key) next.add(key);
  }
  let same = next.size === liveWorktrees.size;
  if (same) {
    for (const key of next) {
      if (!liveWorktrees.has(key)) {
        same = false;
        break;
      }
    }
  }
  if (!same) {
    liveWorktrees.clear();
    for (const key of next) liveWorktrees.add(key);
    // The bound moved with the store, so the cache is trimmed HERE and not on the next cache miss: a settled panel
    // reads only its live rows, and every one of those is a hit - without this, the rows that left would keep their
    // entries until a new worktree happened to be discovered.
    memoLiveDirty = true;
    evictMemoOverflow();
  }
  return liveWorktrees.size;
}

/** The cache's cap: the store's size, not a number picked to look small. */
export function memoCapFor(live = liveWorktrees.size) {
  const rows = Math.max(0, Number(live) || 0);
  return Math.min(MEMO_CACHE_MAX, Math.max(MEMO_CACHE_MIN, MEMO_GLOBAL_KEYS + MEMO_KEYS_PER_WORKTREE * rows));
}

/**
 * Bound a map keyed by row id on the rows the store still holds.
 *
 * `rowOf(key)` answers which row an entry belongs to (`null` for a key no row owns, like a global memo entry).
 * `live` is the set of rows the store holds right now. The rules, in order:
 *
 *   - an entry a LIVE row is drawn from is never evicted, whatever the cap says: dropping it costs a re-read of
 *     that row on the next pass, and a bound smaller than the store starves the rows it is meant to serve;
 *   - an entry whose row the store no longer holds cannot be read again, so it goes first, in Map order - callers
 *     re-insert on a hit, so order is recency, which makes this LRU among exactly the entries it is safe to drop;
 *   - an entry the caller marks busy (`keep`) keeps its slot: a refresh in flight is going to write it back.
 *
 * Answers what it did, so a diagnostics read can say the bound holds instead of claiming it.
 */
export function boundRowMap(map, { live = null, cap = 0, rowOf = (key) => key, keep = null } = {}) {
  const bound = Math.max(0, Number(cap) || 0);
  const result = { cap: bound, evicted: 0, kept: map instanceof Map ? map.size : 0, over: 0 };
  if (!(map instanceof Map) || bound <= 0 || map.size <= bound) return result;
  for (const [key, value] of map) {
    if (map.size <= bound) break;
    if (keep && keep(value, key)) continue;
    const row = rowOf(key);
    if (row !== null && row !== undefined && live && live.has(row)) continue;
    map.delete(key);
    result.evicted += 1;
  }
  result.kept = map.size;
  result.over = Math.max(0, map.size - bound);
  return result;
}

// What the cache's own bound cost and saved, for /api/diagnostics: a bound a reader cannot see is a claim.
let memoEvictions = 0;
let memoOverCap = 0;
// A row list that changed since the last trim: the pass that changes it is when rows leave the store, and that is
// the only moment a dead entry can appear in bulk. Set by `noteLiveWorktrees`, cleared by the trim.
let memoLiveDirty = false;

// `board:<key>` / `env:<key>` -> the row key; a global kind ("hermes", "pids", ...) owns no row.
const memoRowOf = (key) => {
  const at = String(key).indexOf(":");
  return at < 0 ? null : String(key).slice(at + 1);
};

// The touched read is already capped by the worker's own query (newest 250 tool-call rows globally). These are the
// belt-and-braces ceilings on the map a build may retain: keep the newest sessions first and never hold more call
// entries than this. Both are documented bounds a test pins; in practice neither is reached today.
export const TOUCHED_MAX_SESSIONS = 300;
export const TOUCHED_MAX_CALLS = 6000;
const TOUCHED_TTL_MS = 10_000;

// Sizes of what this module retains, for /api/diagnostics. `touched` describes the memoised raw map; the narrowed
// per-pass map is built, used and dropped inside hermesSessionRoots.
let touchedStats = { sessions: 0, calls: 0, paths: 0, bytes: 0 };
let lastSessions = 0;
let lastOpenSessions = 0;

function evictMemoOverflow() {
  const cap = memoCapFor();
  let dropped = 0;
  // 1. A row the store no longer holds cannot be read again, so its entry goes the moment the row list says so -
  //    not only when the cache happens to be over. Before the first pass names its rows nothing is known to be dead,
  //    so this waits (a boot's reads are not thrown away).
  if (memoLiveDirty && liveWorktrees.size) {
    memoLiveDirty = false;
    for (const [key, entry] of cache) {
      if (entry && entry.pending) continue; // a refresh in flight will write it back
      const row = memoRowOf(key);
      if (row !== null && !liveWorktrees.has(row)) {
        cache.delete(key);
        dropped += 1;
      }
    }
  }
  // 2. The live rows' own keys are held to the cap derived from the store. Only a store larger than the named
  //    ceiling can push this past the bound, and then the readout says how far (`memoOverCap`) instead of hiding it.
  const out = cache.size > cap ? boundRowMap(cache, { cap, live: liveWorktrees, rowOf: memoRowOf, keep: (entry) => Boolean(entry && entry.pending) }) : { evicted: 0, over: 0 };
  memoEvictions += dropped + out.evicted;
  memoOverCap = out.over;
}

// One in-flight call per key, not one per caller. `signalsFor` runs for every row on every
// liveness tick (~100 rows every 5s), and every one of those callers misses a 4s TTL at the
// same instant: without sharing the pending promise the panel spawned ~100 concurrent
// `tasklist` + `netstat` processes per pass, which is what made the whole machine (and this
// server's own event loop) crawl. A stale value is still served as the fallback when the
// refresh fails, so a transient error never blanks a chip.
async function memo(key, ttlMs, factory) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit) {
    if (hit.pending) return hit.pending; // a refresh is already running: share it
    if (now - hit.at < ttlMs) {
      // Approximate LRU: a fresh hit moves to the end so the per-path keys in use are the ones kept.
      cache.delete(key);
      cache.set(key, hit);
      return hit.value;
    }
  }
  const prev = hit ? hit.value : null;
  const entry = { at: now, value: prev, pending: null };
  entry.pending = Promise.resolve()
    .then(factory)
    .catch(() => prev)
    .then((value) => {
      entry.at = Date.now();
      entry.value = value;
      entry.pending = null;
      return value;
    });
  cache.set(key, entry);
  evictMemoOverflow();
  return entry.pending;
}

const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

import { logger } from "./log.js";

// One line per distinct failure, not one per tick: these readers run every few seconds, and a broken
// state.db must not become a log storm. memo() serves the previous value and forgets a rejection, so
// without a line here the error that explains every missing Hermes chip existed nowhere at all.
const warned = new Set();
function warnOnce(key, message) {
  if (warned.has(key)) return;
  warned.add(key);
  logger.warn(message);
}
const msgOf = (e) => String((e && e.message) || e);

// ---- ports actually listening ----
export function listeningPorts() {
  return memo("ports", TTL.ports, async () => {
    const { stdout } = await pexec("netstat", ["-ano"], { timeout: 15000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
    const set = new Set();
    for (const line of stdout.split(/\r?\n/)) {
      if (!line.includes("LISTENING")) continue;
      const m = /:(\d+)\s+\S+\s+LISTENING/i.exec(line);
      if (m) set.add(Number(m[1]));
    }
    return set;
  });
}

// ---- running PIDs (one cheap call, reused for board liveness) ----
// THE SPAWN IS NOT THIS THREAD'S ANY MORE (queue row 1589). `tasklist` is one CreateProcess, and this host's endpoint
// filter bills it to whichever thread starts it: measured 21-1252 ms of held loop on this box, and a synchronous
// prefix cannot be split by a yield. That read ran on the panel's own loop during a boot - the board pass and the
// pass's row phase both want the set - so every request waited behind it, and because the boot pass was the activity
// in flight the panel's sampler wrote `event loop stalled ... activity: full pass (boot)` and blamed the pass for a
// stall that was this spawn. It runs in lib/pids-worker.js now: same pid set, same callers, same TTL, and the
// fallback below keeps it answering on a host where a worker cannot start.
let lastPidsRead = null;
export function pidsReadStats() {
  return lastPidsRead ? { ...lastPidsRead } : null;
}

export function runningPids() {
  return memo("pids", TTL.pids, async () => {
    const started = Date.now();
    try {
      const read = await slotRead("pids", "process table", { timeoutMs: 20_000 }, 25_000);
      const pids = Array.isArray(read?.pids) ? read.pids : null;
      if (!pids) throw new Error("the process table worker returned no pids");
      lastPidsRead = { at: new Date(started).toISOString(), ms: Date.now() - started, threadId: read.threadId ?? null, count: pids.length };
      return new Set(pids);
    } catch (error) {
      warnOnce("pids-worker", `the process table worker did not answer (${msgOf(error)}) - reading tasklist on this thread`);
      const { stdout } = await pexec("tasklist", ["/FO", "CSV", "/NH"], { timeout: 15000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
      const set = new Set();
      for (const m of stdout.matchAll(/","(\d+)","/g)) set.add(Number(m[1]));
      lastPidsRead = { at: new Date(started).toISOString(), ms: Date.now() - started, threadId: null, count: set.size };
      return set;
    }
  });
}

// ---- the repo's own coordination claim ----
export async function boardEntries(rootPath) {
  const key = norm(rootPath);
  return memo(`board:${key}`, TTL.board, async () => {
    const dir = path.join(rootPath, ".agentboard");
    let files = [];
    try {
      files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    const out = [];
    for (const f of files) {
      try {
        let text = await readFile(path.join(dir, f), "utf8");
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        const j = JSON.parse(text);
        out.push({
          pid: Number(j.pid) || Number(f.replace(/\.json$/, "")) || null,
          goal: j.goal || null,
          status: j.status || null,
          current: j.current || null,
          progress: j.progress || null,
          started: j.started || null,
        });
      } catch {
        /* unreadable entry: ignore rather than fail the scan */
      }
    }
    return out;
  });
}

// ---- Hermes' session store: cwd -> worktree, authoritative for Hermes ----
// The home is read from lib/hermes-runtime.js, the one place this panel decides where Hermes is. This
// module used to carry its own copy and the two had drifted: that copy had no MSYS guard and no HOME
// fallback, so a HERMES_HOME written in `/c/...` form sent this reader to a state.db that does not
// exist while every other Hermes read in the panel fell back to the real home. The reader feeds the
// session chips and the driest liveness signal, so the symptom was a row that went quiet with nothing
// saying why.

// SQLite's DatabaseSync blocks the calling event loop even inside an async function. A large
// Hermes store made a single attribution query block the HTTP server for seconds. Run both reads
// in isolated workers, with one shared pending read per memo key and a finite lifetime.
// One worker per read kind, kept alive between ticks. Each spawn paid a worker bootstrap plus a fresh
// read-only open of the 7.35 GB store; the host now sends {id} messages to a worker that keeps the
// handle. A minute with nothing to do terminates it, so an idle panel holds neither the thread nor
// the connection. A hung query kills its worker and the next call starts clean.
const ACTIVITY_IDLE_MS = 60_000;
const activitySlots = new Map(); // kind -> { worker, pending, seq, idle }

// The worker behind each kind. `hermes` is the session-store reader; `pids` is the process table (queue row 1589) -
// one `tasklist`, which on this host costs the calling thread 21-1252 ms and cannot be split by a yield.
const ACTIVITY_WORKERS = {
  pids: new URL("./pids-worker.js", import.meta.url),
};
const HERMES_ACTIVITY_WORKER = new URL("./hermes-activity-worker.js", import.meta.url);

function armActivityIdle(kind, slot) {
  if (slot.idle) clearTimeout(slot.idle);
  slot.idle = setTimeout(() => {
    if (slot.pending.size) return;
    if (activitySlots.get(kind) === slot) activitySlots.delete(kind);
    void slot.worker.terminate();
  }, ACTIVITY_IDLE_MS);
  slot.idle.unref?.();
}

function activitySlot(kind) {
  const current = activitySlots.get(kind);
  if (current) return current;
  const worker = new Worker(ACTIVITY_WORKERS[kind] || HERMES_ACTIVITY_WORKER);
  // A worker refs the event loop; an idle panel must be able to exit and a test must not wait out the
  // idle timeout. Its pending reply is still delivered while the caller (an HTTP request, a test) holds
  // the loop open.
  worker.unref();
  const slot = { worker, pending: new Map(), seq: 0, idle: null };
  const fail = (error) => {
    for (const p of slot.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    slot.pending.clear();
    if (activitySlots.get(kind) === slot) activitySlots.delete(kind);
  };
  worker.on("message", (message) => {
    // A child the worker started, reported up (lib/pids-worker.js): terminating a worker does not touch the
    // processes it started, so the panel's own registry adopts the pid and this scope is what a timeout or a
    // shutdown kills.
    if (message?.type === "child") {
      panelChildren.adopt(`activity:${kind}`, message.pid, { kind: message.kind || "helper", label: message.label });
      return;
    }
    if (message?.type === "child-done") {
      if (panelChildren.entries.get(message.pid)?.scope === `activity:${kind}`) panelChildren.release(message.pid);
      return;
    }
    const p = slot.pending.get(message.id);
    if (!p) return;
    slot.pending.delete(message.id);
    clearTimeout(p.timer);
    if (message.error) {
      const error = new Error(message.error);
      error.phase = message.phase;
      p.reject(error);
      // A store that cannot be opened leaves nothing to keep: drop the thread now, not after the idle timeout.
      // (The next call starts a fresh worker; the error has already been reported once by the caller's memo.)
      if (message.phase === "open") {
        if (activitySlots.get(kind) === slot) activitySlots.delete(kind);
        if (slot.idle) clearTimeout(slot.idle);
        void slot.worker.terminate();
        return;
      }
    } else p.resolve(message.rows);
    armActivityIdle(kind, slot);
  });
  worker.on("error", (error) => fail(error));
  worker.on("exit", (code) => {
    if (slot.pending.size) fail(new Error(`Hermes ${kind} worker exited before replying (${code})`));
    else if (activitySlots.get(kind) === slot) activitySlots.delete(kind);
  });
  activitySlots.set(kind, slot);
  return slot;
}

// One request to a kind's worker: the pending entry, its deadline, and the payload the worker's own protocol reads.
// A deadline kills the worker AND this kind's child scope - a tasklist already in flight is a process the registry
// adopted, and terminating the thread that started it does not touch it.
function slotRead(kind, label, payload, timeoutMs = 60_000) {
  const slot = activitySlot(kind);
  if (slot.idle) {
    clearTimeout(slot.idle);
    slot.idle = null;
  }
  const id = ++slot.seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      slot.pending.delete(id);
      if (activitySlots.get(kind) === slot) activitySlots.delete(kind);
      void panelChildren.killScope(`activity:${kind}`, `${label} read timed out`).catch(() => {});
      void slot.worker.terminate();
      reject(new Error(`${label} read timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref();
    slot.pending.set(id, { resolve, reject, timer });
    slot.worker.postMessage({ id, ...payload });
  });
}

function hermesActivityRead(kind, dbPath, timeoutMs = 60_000, request = null) {
  return slotRead(kind, `Hermes ${kind}`, { kind, dbPath, now: Date.now() / 1000, request }, timeoutMs);
}

// The card reads that used to run on the HTTP event loop (`/api/thinking`, `/api/tool-results`). `kind` names the
// worker's query; `request` is the route's own argument object. The worker host and its idle/recycle rules are the
// same ones the activity reads use, so a hung store read costs a worker, never the panel.
export function hermesStoreRead(kind, dbPath, request, timeoutMs = 15_000) {
  return hermesActivityRead(kind, dbPath, timeoutMs, request);
}

// ---- the panel's OWN thread, and what it spent ----------------------------------------------------------------
// THE ONE CPU READING THE LOOP-LAG CLASSIFIER MAY USE (queue row 1591). `process.cpuUsage()` bills EVERY thread in
// the process, so once the blocking reads moved off the panel's loop and onto worker threads (3.60.0: the process
// table in lib/pids-worker.js, the Hermes store in lib/hermes-activity-worker.js) a worker's burn arrived in the
// number the sampler used to decide whether the panel's loop had been working. A tick delayed by anything else - a
// blocking syscall, a starved box - then read `loop-pause` and the activity breadcrumb took the blame for CPU the
// loop never spent. The panel's loop is ONE thread, the one every route runs on, so the classifier measures THAT
// thread's own time: `process.threadCpuUsage()` answers the calling thread's user+system microseconds in the same
// {user, system} shape as `process.cpuUsage()` (and it is the cheaper read: 0.45 us a call against 2.69 us,
// measured on this host). This module is where the panel's threads live - the activity slots above run every
// off-loop read, and `pidsReadStats()` already names the worker threadId a read ran on - so it is also the one
// place that names the panel's own.
export const PANEL_THREAD_ID = threadId;
export const PANEL_THREAD_IS_MAIN = isMainThread;

const readOwnThreadCpu = typeof process.threadCpuUsage === "function" ? (previous) => process.threadCpuUsage(previous) : null;

// What a reader of the evidence is told about cpuMs/cpuPct: `thread` is the panel's own thread; `process` is a
// runtime with no threadCpuUsage, where the reading degrades to the whole process - which is what 3.60.0 shipped.
export function panelThreadCpuScope() {
  return readOwnThreadCpu ? "thread" : "process";
}

export function panelThreadCpuUsage(previous) {
  if (readOwnThreadCpu) return readOwnThreadCpu(previous);
  return process.cpuUsage(previous);
}

export async function closeActivityWorkers() {
  const slots = [...activitySlots.values()];
  activitySlots.clear();
  for (const slot of slots) {
    if (slot.idle) clearTimeout(slot.idle);
    for (const p of slot.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error("the activity worker was closed"));
    }
    slot.pending.clear();
  }
  await Promise.all(slots.map((slot) => slot.worker.terminate()));
}

/**
 * EVERY HERMES STORE THIS BOARD READS, one entry per profile (queue row 1029, door 17).
 *
 * A profile's sessions and tool history live in that profile's own home - `profiles/<name>/state.db` - not in the
 * listener's store. Reading only the listener's `state.db` made every turn posted to `/p/<name>` invisible to session
 * attribution, so a profile's session chips and its worktree placement were silently missing. `default` is the
 * listener's own store and always first; a named profile is read only when the gateway SERVES it and its store file is
 * there (a profile on disk that is not served answers 404 from its prefix, so its store is not evidence of anything).
 */
export function hermesStores({ home = hermesHome() } = {}) {
  const out = [{ profile: DEFAULT_GATEWAY_PROFILE, dbPath: path.join(home, "state.db") }];
  for (const name of servedProfiles({ home })) {
    if (name === DEFAULT_GATEWAY_PROFILE) continue;
    let dir = "";
    try {
      dir = gatewayProfileDir(name, home);
    } catch {
      continue; // an illegal name is refused by the resolver; it can never be a store path
    }
    const dbPath = path.join(dir, "state.db");
    if (!existsSync(dbPath)) continue;
    out.push({ profile: name, dbPath });
  }
  return out;
}

export function hermesSessions() {
  return memo("hermes", TTL.hermes, async () => {
    const stores = hermesStores();
    // The open is the step that fails when node:sqlite is missing or state.db cannot be read. Caught
    // here, where the reason is known, rather than left to memo(): that resolved to `null`, and the
    // caller then threw "sessions is not iterable" a layer later - the error explaining the missing
    // chips replaced by a confusing one.
    //
    // ONE STORE PER PROFILE: a store that cannot be OPENED is skipped with its own line, because one profile's
    // missing file is not a reason to hide every other profile's sessions. Nothing opened at all is still the old
    // empty answer; a read that fails after opening still throws, so memo keeps the last good list.
    const sessions = [];
    let opened = 0;
    for (const { profile, dbPath } of stores) {
      let rows;
      try {
        rows = await hermesActivityRead("sessions", dbPath);
        opened += 1;
      } catch (e) {
        warnOnce(`hermesSessions:${profile}`, `Hermes session store unreadable (${dbPath}): ${msgOf(e)} - profile ${profile}'s chips stay off until it opens`);
        if (e.phase === "open") continue;
        throw e; // memo retains the last good result after query errors or timeouts
      }
      // The worker preserves lease state and the last-message fallback for one-shot sessions.
      for (const r of rows) {
        sessions.push({
          id: r.id,
          profile,
          title: r.title || null,
          cwd: norm(r.cwd),
          lastActivityAt: Number(r.last_activity_at) * 1000,
          open: !r.ended_at,
          running: Boolean(r.leased),
        });
      }
    }
    return opened ? sessions : [];
  }).then((sessions) => {
    const list = sessions || [];
    lastSessions = list.length;
    lastOpenSessions = list.reduce((n, s) => n + (s && s.open ? 1 : 0), 0);
    return list;
  });
}

// `sessions.cwd` is written once, when the session starts, and is NULL for a resumed (-c) thread.
// An agent that cd's into a worktree, or that was resumed somewhere else, therefore never matches
// the worktree it is actually editing — the panel sees its file edits and nothing else. The only
// per-turn placement Hermes records is the absolute paths in the tool calls it streamed, so that
// is what we read: the newest tool arguments of the open sessions, reduced to paths.
const WIN_PATH = /[A-Za-z]:[\\/][^\s"'`,;:)\]}]+/g;
const MSYS_PATH = /\/(?:mnt\/)?[a-z]\/[A-Za-z0-9_.\-/]+/g;

function pathsIn(text) {
  const out = [];
  for (const m of String(text || "").matchAll(WIN_PATH)) out.push(m[0]);
  for (const m of String(text || "").matchAll(MSYS_PATH)) out.push(m[0]);
  return out.map((p) => {
    let s = p.replace(/\\{1,}/g, "/").replace(/\/{2,}/g, "/");
    const m = /^\/(?:mnt\/)?([a-z])\/(.*)$/i.exec(s);
    if (m) s = `${m[1]}:/${m[2]}`;
    return s.replace(/[\\/]+$/, "").toLowerCase();
  });
}

// The last thing said in a session, so a revived card reads like the conversation it brings back
// instead of an empty shell. History, not a live feed — read straight from the store on demand.
export async function hermesSessionTail(sessionId, limit = 2, { profile = null } = {}) {
  if (!sessionId) return [];
  // WHICH STORE (queue row 1029, door 17): the session id names one profile's transcript, so every store is tried -
  // the profile the caller already knows first - and the first one that carries the session answers. Before this,
  // only the listener's store was opened, so a session served at `/p/<name>` read as an empty conversation.
  const stores = hermesStores();
  const ordered = profile ? [...stores.filter((s) => s.profile === profile), ...stores.filter((s) => s.profile !== profile)] : stores;
  const { DatabaseSync } = await import("node:sqlite");
  for (const { dbPath } of ordered) {
    if (!existsSync(dbPath)) continue;
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare(
          "select role, content from messages where session_id = ? and role in ('user','assistant') " +
            "and content is not null and length(content) > 0 order by timestamp desc, id desc limit ?",
        )
        .all(String(sessionId), Math.max(1, Number(limit) || 2));
      if (rows.length) return rows.reverse().map((r) => ({ role: r.role, text: String(r.content).trim().slice(0, 1500) }));
    } catch {
      /* a store that cannot be read is not this session's store */
    } finally {
      try {
        db?.close();
      } catch {
        /* already closed */
      }
    }
  }
  return [];
}

// Deterministically cap a session->calls map. Sessions are ranked by their newest call and the newest kept first;
// calls are then filled in until maxCalls. The map is returned unchanged when it is already inside both bounds, so
// the common small case costs nothing.
export function boundTouchedMap(map, { maxSessions = TOUCHED_MAX_SESSIONS, maxCalls = TOUCHED_MAX_CALLS } = {}) {
  if (!(map instanceof Map)) return new Map();
  let calls = 0;
  let over = false;
  for (const list of map.values()) {
    calls += Array.isArray(list) ? list.length : 0;
    if (calls > maxCalls) {
      over = true;
      break;
    }
  }
  if (map.size <= maxSessions && !over) return map;
  const newest = (list) => (Array.isArray(list) ? list.reduce((n, e) => Math.max(n, Number(e?.at) || 0), 0) : 0);
  const ranked = [...map.entries()].sort((a, b) => newest(b[1]) - newest(a[1]));
  const out = new Map();
  let kept = 0;
  for (const [id, list] of ranked) {
    if (out.size >= maxSessions) break;
    const room = maxCalls - kept;
    if (room <= 0) break;
    const slice = Array.isArray(list) ? list.slice(0, room) : [];
    if (!slice.length) continue;
    out.set(id, slice);
    kept += slice.length;
  }
  return out;
}

// Keep only the sessions that can be attributed NOW. Attribution has always skipped closed sessions
// (`placeSessions`), so dropping their entries changes no chip: an open session's result is identical whether
// it is placed against the full map or this narrowed one.
export function narrowTouched(map, sessionIds) {
  if (!(map instanceof Map)) return new Map();
  if (!sessionIds) return map;
  const out = new Map();
  for (const [id, list] of map) if (sessionIds.has(id)) out.set(id, list);
  return out;
}

export function hermesTouchedPaths({ sessionIds = null } = {}) {
  // The memo holds the BOUNDED raw map (newest sessions, newest calls) for one short window, shared by in-flight
  // callers. Narrowing to the open sessions happens per call and is not retained: the caller drops it after the
  // attribution pass.
  return memo("hermesPaths", TOUCHED_TTL_MS, async () => {
    // ONE STORE PER PROFILE (queue row 1029, door 17): a profile's tool history is in that profile's own state.db, and
    // attribution that read only the listener's store could never place a session served at `/p/<name>`.
    const rows = [];
    let opened = 0;
    for (const { profile, dbPath } of hermesStores()) {
      try {
        rows.push(...(await hermesActivityRead("touched", dbPath)));
        opened += 1;
      } catch (e) {
        warnOnce(`hermesTouchedPaths:${profile}`, `Hermes tool history unreadable (${dbPath}): ${msgOf(e)} - profile ${profile}'s session->worktree attribution falls back to the session's cwd`);
        if (e.phase === "open") continue;
        throw e;
      }
    }
    // Per session, the newest tool calls in order, each with the paths it named. Attribution
    // needs the ORDER: "what did it touch last" is the answer, not "everything it ever touched".
    // Rows arrive newest-first from each store, so the merged list is put in that one order before the cap is spent.
    if (!opened) return new Map();
    rows.sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
    const map = new Map();
    let calls = 0;
    for (const r of rows) {
      if (calls >= TOUCHED_MAX_CALLS) break;
      const paths = pathsIn(r.tool_calls);
      if (!paths.length) continue;
      const list = map.get(r.session_id) || [];
      if (list.length >= 40) continue;
      list.push({ at: Number(r.timestamp) * 1000, paths: paths.slice(0, 60) });
      map.set(r.session_id, list);
      calls += 1;
    }
    return boundTouchedMap(map);
  }).then((touched) => {
    const base = touched || new Map();
    let calls = 0;
    let paths = 0;
    for (const list of base.values()) {
      calls += list.length;
      for (const entry of list) paths += entry.paths.length;
    }
    touchedStats = { sessions: base.size, calls, paths, bytes: touchedBytes(base) };
    return narrowTouched(base, sessionIds);
  });
}

// Attribute each open session to the ONE worktree it is working in: score the newest few tool calls
// by which known worktree their paths fall under, most frequent wins, ties to the most recent.
// Falls back to the directory the session started in when its recent calls name no worktree.
export async function hermesSessionRoots(knownWorktrees, { exclude = null } = {}) {
  // THE ROWS THE PANEL SERVES, NOTED WHERE THEY ARE ALREADY COUNTED (row 1644). This pass is handed the board's
  // whole tree list every time it runs, which is exactly the set the memo cache is bounded by - so the bound moves
  // with the store and a row that leaves it leaves this set in the same call.
  noteLiveWorktrees(knownWorktrees);
  const sessions = await hermesSessions();
  // Only an open session can land on a worktree, and `exclude` (the panel's own job threads) never can: narrow the
  // touched read to exactly those ids, and skip it entirely when there are none to place.
  const openIds = new Set();
  for (const s of sessions || []) {
    if (!s || !s.open) continue;
    if (exclude && exclude.has(s.id)) continue;
    openIds.add(s.id);
  }
  const touched = openIds.size ? await hermesTouchedPaths({ sessionIds: openIds }) : new Map();
  return placeSessions(sessions, touched, knownWorktrees, { exclude });
}

// What this module retains, for /api/diagnostics. `touched.sessions/calls/paths` describe the memoised raw map
// (bounded by TOUCHED_MAX_SESSIONS and TOUCHED_MAX_CALLS), not the per-pass narrowed copy.
//
// THE SIZES ARE BYTES (queue row 1641). A memo key is a path or a session id, and a cache that is "512 keys" can be
// a few hundred kilobytes of paths; the warning that names the biggest retained structure prints a size, so this
// report has to carry one. What is measured is the UTF-16 size of the retained KEYS (plus a fixed per-entry
// overhead for the entry object); a value's own nested records are not walked, so the figure is the part that
// grows with the fleet, not a V8 heap measurement. The touched map is the exception where the VALUE is the weight:
// its paths are the megabytes, so `touched.bytes` sums those strings too.
const ENTRY_OVERHEAD_BYTES = 64;
const utf16Bytes = (value) => (typeof value === "string" ? value.length * 2 : 0);
function keyBytes(map) {
  let total = 0;
  for (const key of map.keys()) total += utf16Bytes(key) + ENTRY_OVERHEAD_BYTES;
  return total;
}
// session id -> [{at, paths: [string]}]: the paths are what a long-running panel accumulates, so they are counted.
function touchedBytes(map) {
  let total = 0;
  for (const [session, list] of map) {
    total += utf16Bytes(session) + ENTRY_OVERHEAD_BYTES;
    for (const entry of Array.isArray(list) ? list : []) {
      total += ENTRY_OVERHEAD_BYTES;
      for (const p of Array.isArray(entry.paths) ? entry.paths : []) total += utf16Bytes(p) + 16;
    }
  }
  return total;
}

function memoLiveKeyCount() {
  let live = 0;
  for (const key of cache.keys()) {
    const row = memoRowOf(key);
    if (row !== null && liveWorktrees.has(row)) live += 1;
  }
  return live;
}

export function activityStats() {
  const byKind = {};
  for (const key of cache.keys()) {
    const kind = key.includes(":") ? key.slice(0, key.indexOf(":")) : key;
    byKind[kind] = (byKind[kind] || 0) + 1;
  }
  const liveKeys = memoLiveKeyCount();
  return {
    // Which thread the sampler's CPU evidence describes, so a reader of /api/diagnostics can judge it (row 1591).
    panelThread: { id: PANEL_THREAD_ID, main: PANEL_THREAD_IS_MAIN, cpuScope: panelThreadCpuScope() },
    // THE CACHE, AGAINST THE STORE IT IS BOUNDED BY (row 1644). `memoCap` is derived from `memoLiveWorktrees`;
    // `memoLiveKeys`/`memoDeadKeys` split the keys by whether the row that owns them is still in the store, so a
    // reader can see a bound holding rather than take it on trust. `memoOverCap` is non-zero only when the live
    // rows themselves exceed the cap - the one case where the bound yields to the rows it serves.
    memoKeys: cache.size,
    memoBytes: keyBytes(cache),
    memoCap: memoCapFor(),
    memoCapBase: {
      globals: MEMO_GLOBAL_KEYS,
      perWorktree: MEMO_KEYS_PER_WORKTREE,
      floor: MEMO_CACHE_MIN,
      ceiling: MEMO_CACHE_MAX,
    },
    memoLiveWorktrees: liveWorktrees.size,
    memoLiveKeys: liveKeys,
    memoDeadKeys: cache.size - liveKeys,
    memoEvictions,
    memoOverCap,
    memoKeysByKind: byKind,
    sessions: lastSessions,
    openSessions: lastOpenSessions,
    touched: {
      ...touchedStats,
      sessionCap: TOUCHED_MAX_SESSIONS,
      callCap: TOUCHED_MAX_CALLS,
    },
  };
}

// Tests use this to make the module-level caches deterministic between cases.
export function clearActivityCaches() {
  cache.clear();
  warned.clear();
  liveWorktrees.clear();
  memoEvictions = 0;
  memoOverCap = 0;
  memoLiveDirty = false;
  touchedStats = { sessions: 0, calls: 0, paths: 0, bytes: 0 };
  lastSessions = 0;
  lastOpenSessions = 0;
}

// The attribution itself, shared by every agent whose sessions carry a start cwd and a trail of touched paths.
export function placeSessions(sessions, touched, knownWorktrees, { exclude = null } = {}) {
  const roots = new Set((knownWorktrees || []).map(norm).filter(Boolean));
  const pathRoots = new Map();
  const out = new Map(); // root -> [{ id, title, matched }]
  const deepest = (paths) => {
    let best = null;
    for (const p of paths) {
      let hit = pathRoots.get(p);
      if (hit === undefined) {
        // Walk ancestors, deepest first, instead of comparing every touched path with every
        // worktree in the fleet. Exact root matches count too, as they did in the original scan.
        let candidate = p;
        hit = null;
        while (candidate) {
          if (roots.has(candidate)) { hit = candidate; break; }
          const slash = candidate.lastIndexOf("/");
          if (slash < 0) break;
          candidate = candidate.slice(0, slash);
        }
        pathRoots.set(p, hit);
      }
      if (hit && (!best || hit.length > best.length)) best = hit;
    }
    return best;
  };
  // `sessions` is `[]` when its reader failed (see hermesSessions) and used to be `null`, which made
  // this loop throw instead of simply drawing no chips.
  for (const s of sessions || []) {
    if (!s.open) continue;
    // A session the panel started already has a card; reporting it here too is what put "⧉ hermes" and
    // "⧉ panel" on the same row for the same agent. `exclude` is the set of panel job threads.
    if (exclude && exclude.has(s.id)) continue;
    // A SESSION THE PANEL NAMED IS NEVER PLACED BY LOOKING OPEN (queue row 1077). The job record is what links a
    // panel run to its row - `agentPaths` draws the panel chip from the job store, and the boot session pass closes
    // a panel session no live job holds. A session whose card was lost would otherwise still light a row as a live
    // Hermes session, which is the "live-looking session" the row forbids. A reader's own session (cli, local,
    // oneshot, cron) is NOT named this way and is still placed: it is not the panel's to draw from a job record.
    if (panelThreadId(s.id)) continue;
    let root = s.cwd || null;
    let matched = "cwd";
    const score = new Map(); // root -> { count, at }
    for (const entry of ((touched instanceof Map ? touched.get(s.id) : null) || []).slice(0, 6)) {
      const hit = deepest(entry.paths);
      if (!hit) continue;
      const cur = score.get(hit) || { count: 0, at: 0 };
      cur.count += 1;
      cur.at = Math.max(cur.at, entry.at);
      score.set(hit, cur);
    }
    let bestHit = null;
    let bestScore = null;
    for (const [w, sc] of score) {
      if (!bestScore || sc.count > bestScore.count || (sc.count === bestScore.count && sc.at > bestScore.at)) {
        bestHit = w;
        bestScore = sc;
      }
    }
    if (bestHit) {
      root = bestHit;
      matched = "work";
    }
    if (!root) continue;
    const list = out.get(root) || [];
    list.push({ id: s.id, title: s.title, lastActivityAt: s.lastActivityAt, matched, running: s.running });
    out.set(root, list);
  }
  return out;
}

// ---- Claude Code's session files: cwd -> worktree, read-only ----
// `~/.claude/sessions/<pid>.json` is written by each running CLI (pid, sessionId, cwd, name, and a
// busy/idle `status`); the transcript is `~/.claude/projects/<cwd with non-alphanumerics as "-">/<id>.jsonl`.
// Neither is a documented interface, so every read is defensive: a file that does not parse, or a field
// that moved, drops that one session instead of the whole signal.
function claudeHome() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(process.env.USERPROFILE || process.env.HOME || "", ".claude");
}

const claudeTranscript = (s) => path.join(claudeHome(), "projects", String(s.rawCwd).replace(/[^A-Za-z0-9]/g, "-"), `${s.id}.jsonl`);

export function claudeSessions() {
  return memo("claude", TTL.claude, async () => {
    const dir = path.join(claudeHome(), "sessions");
    const names = (await readdir(dir).catch(() => [])).filter((n) => n.endsWith(".json"));
    if (!names.length) return [];
    const pids = await runningPids();
    const out = [];
    for (const name of names) {
      let o;
      try {
        o = JSON.parse(await readFile(path.join(dir, name), "utf8"));
      } catch {
        continue;
      }
      // A crashed CLI leaves its file behind; the pid is what says the session is still there.
      if (!o || !o.sessionId || !o.cwd || !o.pid || !pids || !pids.has(Number(o.pid))) continue;
      const s = { id: String(o.sessionId), rawCwd: String(o.cwd), pid: Number(o.pid), title: o.name || null, cwd: norm(o.cwd) };
      const written = await stat(claudeTranscript(s)).then((st) => st.mtimeMs, () => 0);
      out.push({
        id: s.id,
        title: s.title,
        cwd: s.cwd,
        rawCwd: s.rawCwd,
        pid: s.pid,
        lastActivityAt: Math.max(Number(o.statusUpdatedAt) || 0, Number(o.updatedAt) || 0, written),
        open: true,
        running: o.status === "busy",
      });
    }
    return out;
  });
}

// What a Claude session touched last: the paths in its newest tool calls, newest first, in the same shape
// as `hermesTouchedPaths` so one attribution serves both. Only the tail of each transcript is read.
const CLAUDE_TAIL_BYTES = 256 * 1024;
const claudePathKeys = ["file_path", "path", "notebook_path", "command", "cwd"];

async function transcriptTail(file) {
  let fh;
  try {
    fh = await open(file, "r");
    const { size } = await fh.stat();
    const start = Math.max(0, size - CLAUDE_TAIL_BYTES);
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    const lines = buf.toString("utf8").split(/\r?\n/);
    if (start > 0) lines.shift(); // the first line is cut mid-record
    return lines;
  } catch {
    return [];
  } finally {
    await fh?.close().catch(() => {});
  }
}

export function claudeTouchedPaths() {
  return memo("claudePaths", 10_000, async () => {
    const sessions = (await claudeSessions()) || [];
    const map = new Map();
    for (const s of sessions) {
      const calls = [];
      for (const line of (await transcriptTail(claudeTranscript(s))).reverse()) {
        if (calls.length >= 40) break;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        const content = ev?.message?.content;
        if (!Array.isArray(content)) continue;
        const at = Date.parse(ev.timestamp || "") || 0;
        for (const c of content) {
          if (c?.type !== "tool_use" || !c.input) continue;
          const text = claudePathKeys.map((k) => (typeof c.input[k] === "string" ? c.input[k] : "")).join(" ");
          const paths = pathsIn(text);
          if (paths.length) calls.push({ at, paths: paths.slice(0, 60) });
        }
      }
      if (calls.length) map.set(s.id, calls);
    }
    return map;
  });
}

export async function claudeSessionRoots(knownWorktrees) {
  noteLiveWorktrees(knownWorktrees); // the same store list, from the same pass (row 1644)
  const [sessions, touched] = await Promise.all([claudeSessions(), claudeTouchedPaths()]);
  return placeSessions(sessions, touched, knownWorktrees);
}

// ---- ports the worktree itself declares (WS_PORT is reserved/dormant: skip it) ----
export function declaredPorts(worktreePath) {
  const key = norm(worktreePath);
  return memo(`env:${key}`, TTL.env, async () => {
    try {
      const text = await readFile(path.join(worktreePath, ".env"), "utf8");
      const out = [];
      for (const line of text.split(/\r?\n/)) {
        const m = /^(API_PORT|PORT|VITE_PORT|SERVER_PORT)\s*=\s*(\d+)/.exec(line.trim());
        if (m) out.push(Number(m[2]));
      }
      return [...new Set(out)];
    } catch {
      return [];
    }
  });
}

// ---- the composite ----
export async function signalsFor(worktreePath, { lastEdit, liveMinutes = 5, sessionsByRoot = null, claudeByRoot = null } = {}) {
  const wt = norm(worktreePath);
  const windowMs = liveMinutes * 60_000;
  const now = Date.now();

  const edited = lastEdit ? now - Date.parse(lastEdit) < windowMs : false;

  const [boardE, declared, sessions] = await Promise.all([
    boardEntries(worktreePath),
    declaredPorts(worktreePath),
    sessionsByRoot ? null : hermesSessions(),
  ]);
  const [ports, pids] = await Promise.all([
    declared?.length ? listeningPorts() : null,
    boardE?.length ? runningPids() : null,
  ]);

  // Prefer the attribution the scheduler computed for this pass (which follows the session's newest
  // tool calls); fall back to the session's start directory when it was not supplied.
  const mine = sessionsByRoot
    ? sessionsByRoot.get(wt) || []
    : (sessions || []).filter((s) => s.open && s.cwd === wt && !panelThreadId(s.id));
  // A leased turn is executing this instant. That beats every timestamp, and it is the ONLY clock a
  // session that never wrote `last_activity_at` (one-shot `-q` runs, resumed threads) ever offers.
  const isLive = (s) => Boolean(s.running) || (s.lastActivityAt > 0 && now - s.lastActivityAt < windowMs);
  const hermes = mine.filter(isLive);
  const stale = mine.filter((s) => !isLive(s));
  // Claude Code sessions are placed by the scheduler's pass; without it there is nothing to attribute.
  const claudeMine = claudeByRoot ? claudeByRoot.get(wt) || [] : [];
  const claude = claudeMine.filter(isLive);
  const claudeStale = claudeMine.filter((s) => !isLive(s));

  const boardLive = (boardE || []).filter((e) => e.pid && pids && pids.has(e.pid) && String(e.status || "").toUpperCase() !== "DEAD");
  const boardDead = (boardE || []).filter((e) => e.pid && (!pids || !pids.has(e.pid) || String(e.status || "").toUpperCase() === "DEAD"));

  const openPorts = (declared || []).filter((p) => ports && ports.has(p));

  const signals = {
    files: { on: edited, at: lastEdit || null },
    // No per-session timestamps on purpose: they'd change every scan and flag the
    // row as "changed" constantly. The substance is on/idle/titles — plus how the session was
    // placed here: "cwd" (it started in this worktree) or "work" (its newest tool calls touched it).
    hermes: {
      on: hermes.length > 0,
      titles: hermes.map((s) => s.title),
      idle: stale.length,
      // WHICH sessions those are, so the row can offer to bring one back. The count alone told the
      // reader a session existed and gave them nothing to act on, while the card that would have
      // held it died with the panel's job store. The absolute timestamp is carried, not a rendered
      // "4h ago": a string would change on every scan and flag the row as changed constantly, while
      // the timestamp only moves when the session is actually used.
      idleList: stale.slice(0, 8).map((s) => ({ id: s.id, title: s.title || null, lastActivityAt: s.lastActivityAt || null })),
      // A leased turn means the session is executing THIS instant, not merely recently active.
      running: hermes.filter((s) => s.running).length,
      // The newest real activity among those sessions. Unlike the time of the scan this moves ONLY when
      // the session does something, which is what makes it usable as an ordering key: stamping every scan
      // made two live rows swap places every few seconds with no work done in either.
      at: hermes.reduce((n, s) => Math.max(n, Number(s.lastActivityAt) || 0), 0) || null,
      matched: hermes.length && hermes.every((s) => s.matched === "work") ? "work" : "cwd",
    },
    // Same shape and the same no-per-scan-timestamps rule as `hermes`. No idleList: that feeds "bring this
    // session back", which resumes through Hermes and cannot resume a Claude session.
    claude: {
      on: claude.length > 0,
      titles: claude.map((s) => s.title),
      idle: claudeStale.length,
      running: claude.filter((s) => s.running).length,
      at: claude.reduce((n, s) => Math.max(n, Number(s.lastActivityAt) || 0), 0) || null,
      matched: claude.length && claude.every((s) => s.matched === "work") ? "work" : "cwd",
    },
    board: { on: boardLive.length > 0, entries: boardLive.map((e) => ({ pid: e.pid, goal: e.goal, current: e.current })), dead: boardDead.length },
    ports: { on: openPorts.length > 0, listening: openPorts, declared: declared || [] },
  };

  const why = [];
  if (signals.hermes.on) why.push(`hermes(${hermes.length})`);
  if (signals.claude.on) why.push(`claude(${claude.length})`);
  if (signals.board.on) why.push(`board(${boardLive.length})`);
  if (signals.ports.on) why.push(`port:${openPorts.join(",")}`);
  if (signals.files.on) why.push("files");

  // A session that is OPEN but idle is a weaker claim than one that is working: it
  // stays visible as an idle chip, but it is not live evidence on its own.
  const working = why.length > 0;
  const open = !working && (stale.length > 0 || claudeStale.length > 0);
  if (open && stale.length) why.push(`hermes-open-idle(${stale.length})`);
  if (open && claudeStale.length) why.push(`claude-open-idle(${claudeStale.length})`);

  return { signals, live: working, open, liveWhy: why.join(" ") };
}

export function projectBoardSummary(rootPath) {
  return (async () => {
    const entries = await boardEntries(rootPath);
    if (!entries.length) return { total: 0, live: [], dead: 0 };
    const pids = await runningPids();
    const live = entries.filter((e) => e.pid && pids && pids.has(e.pid) && String(e.status || "").toUpperCase() !== "DEAD");
    return { total: entries.length, live: live.map((e) => ({ pid: e.pid, goal: e.goal })), dead: entries.length - live.length };
  })();
}
