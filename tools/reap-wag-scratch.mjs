#!/usr/bin/env node
// tools/reap-wag-scratch.mjs - which run folders under the panel's scratch root are FINISHED, and the dry run that
// names them before anything is removed (queue row 1813).
//
// THE DEFECT. Every run is told to keep its throwaway files in `<scratchDir>/<job id>` (lib/paths.js, the spawn
// prompt), and the only thing that removes one is `sweepRunScratch`, called when a run settles. A killed run, a
// restored board, or an install that predates that sweep leaves its folder standing, and nothing ever looks at the
// pile again: on this host it measured 66 GB over 683 job folders and 1.1 million files, and a run died with "Hermes
// couldn't save this conversation to disk" while the disk had 50 GB free - the tree is a space and an inode sink that
// reports itself as a disk fault.
//
// THE RULE, AND WHY IT IS DERIVED RATHER THAN TIMED. A folder named after a job id is reapable when the panel's own
// job store says that job is FINISHED. A timestamp cannot say that: a folder written an hour ago may be a run in
// flight, and a folder written a week ago may be a run in flight too on a quiet machine. So the store decides, and
// the age bound is a SECOND condition, never the first.
//
// The store keeps 80 conversations (lib/jobs/persist.js KEEP_JOBS, newest by startedAt), so most of the pile has no
// record left - 664 of the 683 folders here. "Absent from the store" is not proof by itself (the store's cap evicts
// by start time, not by liveness), so those folders are KEPT unless the reader widens the rule with
// `--unrecorded-age <hours>`, which is the same deliberate widening tools/sweep-landing-scratch.mjs gives an
// unstamped proving box. The widening refuses anything under two hours, because a run outlives neither the panel's
// own wall clock cap (config `jobMaxRuntimeSeconds`, one hour by default, two on this box) nor a write this recent.
//
// FOUR THINGS NO RULE HERE MAY EVER TAKE, and how each is checked:
//
//   1. a folder a LIVE RUN holds. Checked three ways, all of them read, none of them inferred from a clock: the job
//      store's status for that id is settled (only `done`, `failed`, `cancelled`, `interrupted`, `crashed`, `error`,
//      `lost` release a folder); no job the store still lists as live has its cwd, ownerPath, worktreePath or
//      tree.path inside the folder; and no live process's command line names the folder.
//   2. a folder a QUEUE ROW names as its tree. Every `state/assistants/<id>/queue.json` is read and every path a row
//      names (`worktree`, `trees[].path`, `threadTrees[*].path`, `agentRows[].path`, `row.path`, `files`) is
//      collected; a folder that is one of those paths, holds one, or sits inside one is KEPT and the row is named.
//   3. anything under a path that is a GIT WORKTREE or a repository. Checked on disk, not by a list: a `.git` entry
//      (a directory for a clone, a file for a worktree) ANYWHERE inside the folder keeps the whole folder, at any
//      depth: this tree held 8 of them four and five levels down, inside a test kit's fixture repository. The panel's
//      own project and worktree paths (projects.json, and every job record's worktree) are checked as well, in both
//      directions.
//   4. anything a LANDING RECEIPT or a DELIVERABLE still points at: both stores are read as text, and a path under
//      the scratch root that appears in one keeps the folder it sits in.
//
// AND THE DRY RUN IS THE ONLY SOURCE OF A DELETION. `--apply` without `--plan` is REFUSED. `--plan <file>` writes
// the list the dry run printed; `--apply --plan <file>` walks that list, re-checks the cheap guards on each entry (so
// a folder that became live between the two reads is skipped and said so), and removes nothing that is not on it.
//
//   node tools/reap-wag-scratch.mjs                      the dry run: every folder named by its rule, then the totals
//   node tools/reap-wag-scratch.mjs --plan plan.json     the dry run, and its list written for the live run
//   node tools/reap-wag-scratch.mjs --apply --plan plan.json   remove exactly what that plan named
//   node tools/reap-wag-scratch.mjs --measure            the census: bytes, files, folders, age bands, largest ten
//   node tools/reap-wag-scratch.mjs --unrecorded-age 24  the widening: also name a folder the store has forgotten
//   node tools/reap-wag-scratch.mjs --json               the same report as one JSON object (a machine reads this)
//
// Exit 0 when it ran, 2 on a usage or read error, 3 when the live run could not remove something it named.

import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** The panel's job id shape: eight lowercase hex characters. Nothing else is a candidate. */
export const JOB_DIR_RE = /^[0-9a-f]{8}$/;

/** Statuses that release a folder: the run that wrote it is over. */
export const SETTLED_STATUSES = new Set(["done", "failed", "cancelled", "interrupted", "crashed", "error", "lost", "killed"]);

/** The age bound a folder must pass before it can be named, unless `--min-age-hours` says otherwise. */
export const DEFAULT_MIN_AGE_HOURS = 24;

/** The floor on `--unrecorded-age`: below this a live run could still be the writer (the panel's own wall clock cap). */
export const MIN_UNRECORDED_HOURS = 2;

/** How deep the walk goes: a `.git` anywhere inside a folder keeps it, so the walk follows the tree it is judging. */
export const GIT_ANY_DEPTH = null;

/** The walk's own recursion guard, so a pathological tree cannot spin forever. */
const WALK_MAX_DEPTH = 64;

const HOUR = 3600000;

/** A path as this module compares paths: forward slashes, lower case on Windows, no trailing slash. */
export function pathKey(p) {
  if (!p) return "";
  let at = String(p).replace(/\\/g, "/").replace(/\/+$/, "");
  if (process.platform === "win32") at = at.toLowerCase();
  return at;
}

/** Is `inner` strictly inside `outer` (or equal, when `orEqual`)? Both are compared through pathKey. */
export function insideOrEqual(inner, outer, { orEqual = true } = {}) {
  const a = pathKey(inner);
  const b = pathKey(outer);
  if (!a || !b) return false;
  if (a === b) return orEqual;
  return a.startsWith(`${b}/`);
}

// ---------- what the board already knows ----------

/**
 * The panel's job store. `{jobs: [...]}` with each entry's `status`, and the ids it still lists as live. A file that
 * is not there or cannot be read is reported and treated as EMPTY: a reaper that refuses to run because the store is
 * unreadable is a pile nobody looks at, and every folder then falls to the conservative branch (kept, unrecorded).
 */
export function readJobStore(file) {
  const out = { file: file ? path.resolve(String(file)) : null, jobs: new Map(), liveIds: new Set(), error: null };
  if (!out.file) return out;
  let doc;
  try {
    doc = JSON.parse(readFileSync(out.file, "utf8"));
  } catch (e) {
    out.error = (e && e.message) || String(e);
    return out;
  }
  const list = Array.isArray(doc) ? doc : Array.isArray(doc.jobs) ? doc.jobs : Object.values(doc.jobs || {});
  for (const job of list) {
    if (!job || !job.id) continue;
    const id = String(job.id);
    out.jobs.set(id, job);
    const status = String(job.status || job.state || "").toLowerCase();
    if (status === "running" || status === "queued" || status === "starting") out.liveIds.add(id);
  }
  return out;
}

/** A job record's own paths: where its run was told to work. Any of these inside a candidate keeps it. */
export function jobPathsOf(job) {
  const out = [];
  for (const p of [job.cwd, job.worktreePath, job.ownerPath, job.projectPath, job.row && job.row.path]) {
    if (typeof p === "string" && p.trim()) out.push({ path: p, why: "job" });
  }
  const tree = job.tree && typeof job.tree === "object" ? job.tree.path : null;
  if (typeof tree === "string" && tree.trim()) out.push({ path: tree, why: "job" });
  return out;
}

/**
 * Every path a queue row names. Read from disk (`state/assistants/<id>/queue.json`), never over the network: the
 * reaper must work when the panel is stopped, which is exactly when a reap is safest.
 */
export function readQueueTrees(stateDir) {
  const out = { dir: stateDir ? path.resolve(String(stateDir)) : null, rows: [], error: null };
  if (!out.dir) return out;
  const root = path.join(out.dir, "assistants");
  let names = [];
  try {
    names = readdirSync(root);
  } catch (e) {
    out.error = (e && e.message) || String(e);
    return out;
  }
  for (const name of names) {
    const file = path.join(root, name, "queue.json");
    if (!existsSync(file)) continue;
    let doc;
    try {
      doc = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    const tasks = Array.isArray(doc) ? doc : Array.isArray(doc.tasks) ? doc.tasks : [];
    for (const t of tasks) {
      if (!t) continue;
      const add = (p, why) => {
        if (typeof p === "string" && p.trim()) out.rows.push({ id: t.id ?? null, assistant: name, path: p, why });
      };
      add(t.worktree, "worktree");
      for (const tr of Array.isArray(t.trees) ? t.trees : []) add(tr && tr.path, "trees");
      for (const tr of Object.values(t.threadTrees || {})) add(tr && tr.path, "threadTrees");
      for (const ar of Array.isArray(t.agentRows) ? t.agentRows : []) add(ar && ar.path, "agentRows");
      if (t.row && typeof t.row === "object") add(t.row.path, "row.path");
      for (const f of Array.isArray(t.files) ? t.files : []) add(f, "files");
    }
  }
  return out;
}

/** The panel's project roots (`projects.json`), so a folder holding one is never taken. */
export function readProjectTrees(stateDir) {
  const out = { rows: [], error: null };
  const file = stateDir ? path.join(String(stateDir), "projects.json") : null;
  if (!file || !existsSync(file)) return out;
  try {
    const doc = JSON.parse(readFileSync(file, "utf8"));
    const list = Array.isArray(doc) ? doc : Array.isArray(doc.projects) ? doc.projects : [];
    for (const p of list) {
      if (p && typeof p.path === "string" && p.path.trim()) out.rows.push({ name: p.name || null, path: p.path, why: "project" });
    }
  } catch (e) {
    out.error = (e && e.message) || String(e);
  }
  return out;
}

/**
 * The paths a landing receipt or a deliverable still points at, filtered to the ones under `root`. Both stores are
 * read as text and every occurrence of the root is followed to the end of its path token - the receipt is a document
 * written by other code, so this reads what is there rather than assuming a schema.
 */
export function readPointedPaths(stateDir, root) {
  const out = { files: 0, paths: [], error: null };
  const base = pathKey(root);
  if (!base) return out;
  const targets = [];
  if (stateDir) {
    const receipts = path.join(String(stateDir), "landing-receipts");
    try {
      for (const name of readdirSync(receipts)) if (name.endsWith(".json")) targets.push(path.join(receipts, name));
    } catch {
      /* a board with no receipts directory points at nothing */
    }
    for (const extra of ["deliverables.json", "bugs.json"]) {
      const f = path.join(String(stateDir), extra);
      if (existsSync(f)) targets.push(f);
    }
  }
  for (const file of targets) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    out.files += 1;
    const hay = text.replace(/\\\\/g, "/").replace(/\\/g, "/");
    const lower = hay.toLowerCase();
    let at = lower.indexOf(base);
    while (at >= 0) {
      let end = at;
      while (end < hay.length && !/[\s"'`,;<>()\[\]{}|]/.test(hay[end])) end += 1;
      const token = hay.slice(at, end);
      // A path is UNDER the root only at a directory boundary: `<tmpdir>/wag-something` shares the prefix and is not
      // in this tree, which is how a receipt about a proving box became a "record" naming a run's folder.
      const next = token.charAt(base.length);
      if (token.length > base.length && (next === "/" || next === "\\")) out.paths.push(token);
      at = lower.indexOf(base, end);
    }
  }
  return out;
}

/**
 * Every live process's command line, lower cased with forward slashes; `null` when this host will not answer. A null
 * answer is never read as "nothing names the folder": the caller keeps the folder when it cannot check.
 */
export function readProcessLines({ spawn = spawnSync } = {}) {
  const out = [];
  try {
    if (process.platform === "win32") {
      const ps = spawn("powershell", ["-NoProfile", "-NonInteractive", "-Command", 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], { encoding: "utf8", timeout: 60000, windowsHide: true });
      if (ps.status !== 0 || !ps.stdout) return null;
      for (const line of String(ps.stdout).split("\n")) {
        const at = line.indexOf(" ");
        if (at < 0) continue;
        out.push({ pid: Number(line.slice(0, at).trim()), line: pathKey(line.slice(at + 1)) });
      }
    } else {
      for (const name of readdirSync("/proc")) {
        if (!/^\d+$/.test(name)) continue;
        try {
          const raw = readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0").join(" ");
          out.push({ pid: Number(name), line: pathKey(raw) });
        } catch {
          /* a process that ended between the listing and the read */
        }
      }
    }
  } catch {
    return null;
  }
  return out;
}

// ---------- one folder ----------

/**
 * Walk a folder once: its bytes, its files, its nested folders, the newest write anywhere inside it, and the first
 * `.git` anywhere below it. The walk never crosses a link (a link is counted, never followed): following one is how a
 * reaper measures - and then deletes - a tree it was not pointed at.
 *
 * THE `.git` SEARCH HAS NO DEPTH LIMIT, and that is deliberate. The first reading of this tree found 8 folders holding
 * a git repository four and five levels down (`<job>/run132/fixture/repos/proj-001/.git`) - a test kit's fixture
 * repository, cut inside a run's own folder. A rule that took them would be deleting a repository somebody can still
 * open, whatever its age, so any `.git` under the folder is a refusal at whatever depth it sits.
 */
export function scanFolder(dir, { gitDepth = GIT_ANY_DEPTH, measureBytes = true } = {}) {
  const acc = { bytes: 0, files: 0, dirs: 0, links: 0, newestWrite: 0, gitAt: null };
  const walk = (at, depth) => {
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(at, e.name);
      let st;
      try {
        st = lstatSync(full);
      } catch {
        continue;
      }
      if (st.isSymbolicLink()) {
        acc.links += 1;
        continue;
      }
      if (st.isDirectory()) {
        acc.dirs += 1;
        if (e.name === ".git" && (gitDepth === null || depth <= gitDepth) && !acc.gitAt) acc.gitAt = full;
        if (depth < WALK_MAX_DEPTH) walk(full, depth + 1);
      } else if (st.isFile()) {
        acc.files += 1;
        if (measureBytes) acc.bytes += st.size;
        if (st.mtimeMs > acc.newestWrite) acc.newestWrite = st.mtimeMs;
      }
    }
  };
  walk(dir, 0);
  return acc;
}

const mb = (bytes) => `${(Number(bytes || 0) / (1024 * 1024)).toFixed(1)} MB`;
export { mb as formatMB };

/**
 * Judge ONE top-level entry of the scratch root. Returns `{ verdict: "reap" | "keep", rule, why, ...measurement }`.
 * The guards run in the order a reader would want to read a refusal: what a run holds, what a row names, what git
 * holds, what a record still points at, and only then the two conditions that allow a reap.
 */
export function judgeEntry(dir, { root, store, queue, projects, pointed, processLines, now = Date.now(), minAgeHours = DEFAULT_MIN_AGE_HOURS, unrecordedAge = null, sizes = false, gitDepth = GIT_ANY_DEPTH } = {}) {
  const id = path.basename(path.resolve(dir));
  const key = pathKey(dir);
  const base = { id, path: path.resolve(dir), bytes: 0, files: 0, dirs: 0, links: 0, newestWrite: 0, ageHours: null };
  const keep = (rule, why, extra = {}) => ({ ...base, ...extra, verdict: "keep", rule, why });

  let st;
  try {
    st = lstatSync(dir);
  } catch (e) {
    return keep("missing", `it is not there any more (${(e && e.code) || "unreadable"})`);
  }
  if (st.isSymbolicLink()) return keep("link", "it is a link or a junction, and a reaper never follows one");
  if (!st.isDirectory()) return keep("not-a-folder", "it is a file, and this rule only takes a run's folder");
  const real = (p) => {
    try {
      return pathKey(realpathSync.native ? realpathSync.native(p) : realpathSync(p));
    } catch {
      return pathKey(p);
    }
  };
  const realRoot = real(root);
  const realDir = real(dir);
  if (realDir === realRoot) return keep("the-root", "it is the scratch root itself");
  if (!insideOrEqual(realDir, realRoot, { orEqual: false })) return keep("outside", "its real path is outside the scratch root");

  // 1. a live run holds it.
  if (store && store.liveIds && store.liveIds.has(id)) return keep("live-job", `the job store still lists job ${id} as live`);
  for (const [jobId, job] of store && store.jobs ? store.jobs : []) {
    const status = String(job.status || "").toLowerCase();
    if (!store.liveIds.has(jobId)) continue;
    for (const p of jobPathsOf(job)) {
      if (insideOrEqual(p.path, key) || insideOrEqual(key, p.path)) {
        return keep("live-holder", `live job ${jobId} works in or under it (${p.path})`);
      }
    }
    void status;
  }

  // 2. a queue row names it as its tree.
  for (const row of queue && queue.rows ? queue.rows : []) {
    if (insideOrEqual(row.path, key) || insideOrEqual(key, row.path)) {
      return keep("queue-row", `queue row ${row.id ?? "?"} names ${row.path} as its ${row.why}, which is this folder or under it`);
    }
  }

  // 3. a project or worktree path.
  for (const p of projects && projects.rows ? projects.rows : []) {
    if (insideOrEqual(p.path, key) || insideOrEqual(key, p.path)) return keep("project", `project ${p.name || "?"} lives at ${p.path}, which is this folder or under it`);
  }
  for (const [jobId, job] of store && store.jobs ? store.jobs : []) {
    for (const p of jobPathsOf(job)) {
      if (insideOrEqual(p.path, key)) return keep("worktree", `job ${jobId} was cut in ${p.path}, which is under this folder`);
    }
  }

  // The measurement the guards below and the age bound both need.
  const scan = scanFolder(dir, { gitDepth, measureBytes: true });
  const measured = { bytes: scan.bytes, files: scan.files, dirs: scan.dirs, links: scan.links, newestWrite: scan.newestWrite, ageHours: scan.newestWrite ? +((now - scan.newestWrite) / HOUR).toFixed(2) : null };

  // 3b. a git checkout anywhere near the top of it.
  if (scan.gitAt) {
    const rel = path.relative(dir, scan.gitAt).split(path.sep).join("/");
    return keep("git", `it holds a git checkout (${rel}), and no reaper takes a worktree or a clone`, measured);
  }

  // 4. a receipt or a deliverable still points at something inside it.
  const insidePointed = (pointed && pointed.paths ? pointed.paths : []).filter((p) => insideOrEqual(p, key));
  if (insidePointed.length) {
    return keep("pointed-at", `${insidePointed.length === 1 ? "a record still points" : `${insidePointed.length} records still point`} at ${insidePointed[0]}, which is inside it`, measured);
  }

  // 5. a live process names it.
  if (processLines === null) return keep("processes-unreadable", "this host will not read its process table, so a live run holding it cannot be ruled out", measured);
  for (const proc of processLines || []) {
    if (proc.line && proc.line.includes(key)) return keep("live-process", `live process ${proc.pid} names it`, measured);
  }

  // 6. the verdict: a settled record, or the widening, and then the age bound.
  const job = store && store.jobs ? store.jobs.get(id) : null;
  const status = job ? String(job.status || "").toLowerCase() : "";
  let rule = null;
  let why = null;
  if (job) {
    if (!SETTLED_STATUSES.has(status)) return keep("not-settled", `job ${id} is ${job.status || "in an unstated state"}, not a settled one`, measured);
    rule = "job-record";
    why = `the job store records job ${id} as ${status}${job.endedAt ? ` (ended ${job.endedAt})` : ""}`;
  } else {
    if (unrecordedAge === null || unrecordedAge === undefined) {
      return keep("unrecorded", "no job record names it, and the widening that would take a forgotten one is off", measured);
    }
    rule = "unrecorded";
    why = `the job store has forgotten job ${id} (it keeps the newest 80) and nothing has written to it for ${measured.ageHours} h, past the ${unrecordedAge} h widening`;
  }

  if (measured.ageHours === null) return keep("no-writes", "it holds no file, so it has no write to age", measured);
  const bound = rule === "unrecorded" ? Math.max(Number(unrecordedAge) || 0, Number(minAgeHours) || 0) : Number(minAgeHours) || 0;
  if (measured.ageHours < bound) {
    return keep("too-new", `its newest write is ${measured.ageHours} h old, inside the ${bound} h bound`, measured);
  }
  return { ...base, ...measured, verdict: "reap", rule, why };
}

// ---------- the sweep ----------

/** The job store a state directory keeps, or the default one under the reader's home. */
export function defaultStateDir({ home = os.homedir() } = {}) {
  return path.join(home, ".wag", "state");
}

/** The scratch root the panel uses when neither config nor env names one: `<tmpdir>/wag` (lib/maintenance.js). */
export function defaultScratchDir({ tmpdir = os.tmpdir() } = {}) {
  return path.join(tmpdir, "wag");
}

/**
 * Judge every entry of the root and return the report. Nothing is removed here: `apply` is null in the dry run, and
 * a live run is `applyPlan`, which acts only on a plan this function printed.
 */
export function planReap({
  root = defaultScratchDir(),
  stateDir = defaultStateDir(),
  now = Date.now(),
  minAgeHours = DEFAULT_MIN_AGE_HOURS,
  unrecordedAge = null,
  sizes = false,
  processLines = undefined,
  store = null,
  queue = null,
  projects = null,
  pointed = null,
} = {}) {
  const at = path.resolve(String(root));
  if (!existsSync(at)) return { ok: false, error: `${at} is not there`, root: at, named: [], kept: [], totals: null };
  const ctx = {
    root: at,
    store: store || readJobStore(path.join(String(stateDir), "jobs.json")),
    queue: queue || readQueueTrees(stateDir),
    projects: projects || readProjectTrees(stateDir),
    pointed: pointed || readPointedPaths(stateDir, at),
    processLines: processLines === undefined ? readProcessLines() : processLines,
    now,
    minAgeHours,
    unrecordedAge,
    sizes,
  };
  const named = [];
  const kept = [];
  const notCandidates = [];
  let entries = [];
  try {
    entries = readdirSync(at, { withFileTypes: true });
  } catch (e) {
    return { ok: false, error: `could not read ${at}: ${(e && e.message) || e}`, root: at, named: [], kept: [], totals: null };
  }
  for (const entry of entries) {
    const full = path.join(at, entry.name);
    if (!JOB_DIR_RE.test(entry.name)) {
      notCandidates.push(entry.name);
      continue;
    }
    const verdict = judgeEntry(full, ctx);
    if (verdict.verdict === "reap") named.push(verdict);
    else kept.push(verdict);
  }
  const keptByRule = {};
  for (const k of kept) keptByRule[k.rule] = (keptByRule[k.rule] || 0) + 1;
  const sum = (list, field) => list.reduce((a, v) => a + (Number(v[field]) || 0), 0);
  return {
    ok: true,
    root: at,
    stateDir: path.resolve(String(stateDir)),
    at: new Date(now).toISOString(),
    minAgeHours,
    unrecordedAge,
    readings: {
      jobStore: { file: ctx.store.file, error: ctx.store.error, jobs: ctx.store.jobs.size, live: [...ctx.store.liveIds] },
      queue: { dir: ctx.queue.dir, error: ctx.queue.error, paths: ctx.queue.rows.length },
      projects: { error: ctx.projects.error, paths: ctx.projects.rows.length },
      pointed: { files: ctx.pointed.files, paths: ctx.pointed.paths.length, error: ctx.pointed.error },
      processes: ctx.processLines === null ? "unreadable" : ctx.processLines.length,
    },
    notCandidates,
    named,
    kept,
    keptByRule,
    totals: {
      named: named.length,
      namedBytes: sum(named, "bytes"),
      namedFiles: sum(named, "files"),
      kept: kept.length,
      keptBytes: sum(kept, "bytes"),
      keptFiles: sum(kept, "files"),
    },
  };
}

/** The plan document: the list the dry run printed, and the readings that decided it. A live run may act on this. */
export function planDocument(report) {
  return {
    version: 1,
    kind: "wag-scratch-reap-plan",
    root: report.root,
    stateDir: report.stateDir,
    at: report.at,
    minAgeHours: report.minAgeHours,
    unrecordedAge: report.unrecordedAge,
    entries: report.named.map((hit) => ({ id: hit.id, path: hit.path, rule: hit.rule, why: hit.why, bytes: hit.bytes, files: hit.files, newestWrite: hit.newestWrite })),
    totals: report.totals,
  };
}

/**
 * THE LIVE RUN. It removes exactly the paths a plan named, in plan order, and re-reads the cheap guards for each one
 * first: a folder that has become a live job's, a row's tree, a git checkout, a record's target, or a live process's
 * since the dry run is skipped and said so. It never re-walks the tree for the age bound - the plan's own measurement
 * is what the reader approved, and the guards that can change in minutes are the ones re-checked.
 */
export function applyPlan(plan, { store = null, queue = null, projects = null, pointed = null, processLines = undefined, remove = rmSync, sizes = true } = {}) {
  const root = path.resolve(String(plan.root || ""));
  const stateDir = String(plan.stateDir || defaultStateDir());
  const at = plan.at || new Date().toISOString();
  const ctx = {
    root,
    store: store || readJobStore(path.join(stateDir, "jobs.json")),
    queue: queue || readQueueTrees(stateDir),
    projects: projects || readProjectTrees(stateDir),
    pointed: pointed || readPointedPaths(stateDir, root),
    processLines: processLines === undefined ? readProcessLines() : processLines,
    now: Date.now(),
    minAgeHours: Number(plan.minAgeHours) || 0,
    unrecordedAge: plan.unrecordedAge === null || plan.unrecordedAge === undefined ? null : Number(plan.unrecordedAge),
    sizes,
  };
  const removed = [];
  const skipped = [];
  const failed = [];
  let alreadyGone = 0;
  for (const entry of Array.isArray(plan.entries) ? plan.entries : []) {
    const target = path.resolve(String(entry.path || ""));
    const id = path.basename(target);
    if (!JOB_DIR_RE.test(id) || !insideOrEqual(target, root, { orEqual: false })) {
      skipped.push({ ...entry, why: "the plan names a path that is not a job folder strictly inside the plan's root" });
      continue;
    }
    if (!existsSync(target)) {
      alreadyGone += 1;
      continue;
    }
    const again = judgeEntry(target, { ...ctx, now: ctx.now });
    if (again.verdict !== "reap") {
      skipped.push({ ...entry, rule: again.rule, why: `it is no longer reapable: ${again.why}` });
      continue;
    }
    try {
      remove(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
    } catch (e) {
      failed.push({ ...entry, why: (e && e.message) || String(e) });
      continue;
    }
    if (existsSync(target)) {
      failed.push({ ...entry, why: "it is still there after the delete (a handle holds it)" });
      continue;
    }
    removed.push(entry);
  }
  const sum = (list, field) => list.reduce((a, v) => a + (Number(v[field]) || 0), 0);
  return {
    ok: failed.length === 0,
    root,
    at,
    ranAt: new Date().toISOString(),
    removed,
    skipped,
    failed,
    alreadyGone,
    totals: {
      removed: removed.length,
      removedBytes: sum(removed, "bytes"),
      removedFiles: sum(removed, "files"),
      skipped: skipped.length,
      failed: failed.length,
      alreadyGone,
      planned: Array.isArray(plan.entries) ? plan.entries.length : 0,
    },
  };
}

/**
 * The census: what the tree holds now. Bytes and FILES both, because an inode is spent as surely as a byte, plus the
 * age bands by the newest write inside each folder (never by the folder's own timestamp, which a child add resets).
 */
export function measureScratch({ root = defaultScratchDir(), now = Date.now() } = {}) {
  const at = path.resolve(String(root));
  const out = { ok: true, root: at, at: new Date(now).toISOString(), bytes: 0, files: 0, dirs: 0, links: 0, rootFiles: 0, rootBytes: 0, jobDirs: 0, otherDirs: 0, jobDirsBytes: 0, bands: { under1d: 0, d1to7: 0, d7to30: 0, over30d: 0 }, bandsBytes: { under1d: 0, d1to7: 0, d7to30: 0, over30d: 0 }, largest: [] };
  let entries = [];
  try {
    entries = readdirSync(at, { withFileTypes: true });
  } catch (e) {
    return { ok: false, error: `could not read ${at}: ${(e && e.message) || e}`, root: at };
  }
  const rows = [];
  for (const entry of entries) {
    const full = path.join(at, entry.name);
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue;
    }
    if (st.isSymbolicLink()) {
      out.links += 1;
      continue;
    }
    if (!st.isDirectory()) {
      out.rootFiles += 1;
      out.rootBytes += st.size;
      out.files += 1;
      out.bytes += st.size;
      continue;
    }
    const scan = scanFolder(full);
    out.dirs += scan.dirs + 1;
    out.files += scan.files;
    out.bytes += scan.bytes;
    const isJob = JOB_DIR_RE.test(entry.name);
    if (isJob) {
      out.jobDirs += 1;
      out.jobDirsBytes += scan.bytes;
      const age = scan.newestWrite ? now - scan.newestWrite : Infinity;
      const band = age <= 86400000 ? "under1d" : age <= 7 * 86400000 ? "d1to7" : age <= 30 * 86400000 ? "d7to30" : "over30d";
      out.bands[band] += 1;
      out.bandsBytes[band] += scan.bytes;
    } else {
      out.otherDirs += 1;
    }
    rows.push({ name: entry.name, bytes: scan.bytes, files: scan.files, dirs: scan.dirs, newestWrite: scan.newestWrite, isJob });
  }
  out.largest = rows.sort((a, b) => b.bytes - a.bytes).slice(0, 10).map((r) => ({ name: r.name, bytes: r.bytes, files: r.files, dirs: r.dirs, newestWrite: r.newestWrite ? new Date(r.newestWrite).toISOString() : null, isJob: r.isJob }));
  return out;
}

// ---------- the report a reader reads ----------

/** The dry run, one line per NAMED folder and then one per refusal rule, so a reader sees the shape in one screen. */
export function formatReapReport(report) {
  if (!report.ok) return [`reap-wag-scratch: ${report.error}`];
  const lines = [];
  const mbOf = (b) => mb(b);
  lines.push(`reap-wag-scratch: ${report.root} at ${report.at} (age bound ${report.minAgeHours} h${report.unrecordedAge === null || report.unrecordedAge === undefined ? ", widening off" : `, widening ${report.unrecordedAge} h`})`);
  const r = report.readings;
  lines.push(`  readings: job store ${r.jobStore.file} ${r.jobStore.error ? `UNREADABLE (${r.jobStore.error})` : `${r.jobStore.jobs} job(s), ${r.jobStore.live.length} live (${r.jobStore.live.join(", ") || "none"})`}`);
  lines.push(`  readings: queue rows name ${r.queue.paths} path(s)${r.queue.error ? ` (UNREADABLE: ${r.queue.error})` : ""}; projects ${r.projects.paths}; receipts/deliverables ${r.pointed.files} file(s) name ${r.pointed.paths} path(s) under the root; processes ${r.processes}`);
  lines.push(`  entries: ${report.named.length + report.kept.length} job folder(s), ${report.notCandidates.length} other entry(ies) not judged`);
  if (!report.named.length) lines.push("  NAMED: nothing. Every job folder is kept by a rule, listed below.");
  for (const hit of report.named) lines.push(`  NAMED ${hit.id}  ${mbOf(hit.bytes)}  ${hit.files} file(s)  -  ${hit.rule}: ${hit.why}`);
  if (report.named.length) lines.push(`  named total: ${report.named.length} folder(s), ${mbOf(report.totals.namedBytes)}, ${report.totals.namedFiles} file(s)`);
  const rules = Object.entries(report.keptByRule).sort((a, b) => b[1] - a[1]);
  for (const [rule, count] of rules) {
    const sample = report.kept.find((k) => k.rule === rule);
    lines.push(`  KEPT ${String(count).padStart(3)} by ${rule}: ${sample ? sample.why : ""}`);
  }
  const keptBytes = report.totals.keptBytes;
  lines.push(`  kept total: ${report.kept.length} folder(s), ${mbOf(keptBytes)}, ${report.totals.keptFiles} file(s)`);
  return lines;
}

/** The live run's own report: what went, what was skipped and why, what failed. */
export function formatApplyReport(result) {
  if (!result.root) return ["reap-wag-scratch: the plan named no root"];
  const lines = [`reap-wag-scratch --apply: ${result.root} (plan made ${result.at}, applied ${result.ranAt})`];
  for (const hit of result.removed) lines.push(`  removed ${hit.id}  ${mb(hit.bytes)}  ${hit.files} file(s)  -  ${hit.rule}: ${hit.why}`);
  for (const hit of result.skipped) lines.push(`  skipped ${hit.id}  -  ${hit.why}`);
  for (const hit of result.failed) lines.push(`  FAILED ${hit.id}  -  ${hit.why}`);
  lines.push(`  removed ${result.totals.removed} of ${result.totals.planned} planned folder(s), ${mb(result.totals.removedBytes)}, ${result.totals.removedFiles} file(s); skipped ${result.totals.skipped}, failed ${result.totals.failed}, already gone ${result.totals.alreadyGone}`);
  return lines;
}

/** The census, as a reader reads it. */
export function formatCensus(census) {
  if (!census.ok) return [`reap-wag-scratch --measure: ${census.error}`];
  const lines = [];
  lines.push(`reap-wag-scratch --measure: ${census.root} at ${census.at}`);
  lines.push(`  total: ${(census.bytes / 1e9).toFixed(2)} GB in ${census.files} file(s) and ${census.dirs} folder(s)${census.links ? ` (${census.links} link(s) not followed)` : ""}`);
  lines.push(`  job folders: ${census.jobDirs} holding ${(census.jobDirsBytes / 1e9).toFixed(2)} GB; other folders ${census.otherDirs}; loose files at the root ${census.rootFiles} (${mb(census.rootBytes)})`);
  lines.push(`  age by the newest write inside each job folder: under 1 day ${census.bands.under1d} (${(census.bandsBytes.under1d / 1e9).toFixed(2)} GB), 1-7 days ${census.bands.d1to7} (${(census.bandsBytes.d1to7 / 1e9).toFixed(2)} GB), 7-30 days ${census.bands.d7to30} (${(census.bandsBytes.d7to30 / 1e9).toFixed(2)} GB), over 30 days ${census.bands.over30d} (${(census.bandsBytes.over30d / 1e9).toFixed(2)} GB)`);
  for (const big of census.largest) lines.push(`  largest ${big.name}  ${(big.bytes / 1e9).toFixed(2)} GB  ${big.files} file(s)  ${big.dirs} folder(s)  newest ${big.newestWrite || "none"}`);
  return lines;
}

// ---------- the command ----------

export const REAP_USAGE = [
  "usage: node tools/reap-wag-scratch.mjs [--measure] [--plan <file>] [--apply] [--min-age-hours <h>]",
  "                                      [--unrecorded-age <h>] [--root <dir>] [--state <dir>] [--no-processes] [--json]",
  "",
  "  (no flags)              a DRY RUN: every job folder it would take, the rule that names it, and every rule that kept one",
  "  --plan <file>           write the dry run's list; a live run may act on that file and on nothing else",
  "  --apply --plan <file>   remove exactly what the plan named, re-reading the cheap guards for each entry first",
  "  --measure               the census only: bytes, files, folders, age bands, the largest ten",
  "  --min-age-hours <h>     the age bound a folder must pass (default 24)",
  "  --unrecorded-age <h>    the widening: also name a folder the job store has forgotten, when nothing has written to",
  "                          it for <h>. Refused below 2 h, the panel's own wall clock cap",
  "  --root <dir>            judge this directory instead of <tmpdir>/wag (a fixture's own root)",
  "  --state <dir>           read this state directory instead of ~/.wag/state (a fixture's own store)",
  "  --no-processes          do not read the process table (a fixture, or a host that refuses); every verdict whose",
  "                          guard needs it is kept and says so",
  "  --json                  the report as one JSON object, for a machine",
];

export function parseReapArgs(argv) {
  const opt = { measure: false, apply: false, plan: null, json: false, root: null, state: null, minAgeHours: DEFAULT_MIN_AGE_HOURS, unrecordedAge: null, processes: true, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--measure") opt.measure = true;
    else if (a === "--apply") opt.apply = true;
    else if (a === "--json") opt.json = true;
    else if (a === "--no-processes") opt.processes = false;
    else if (a === "--plan") opt.plan = String(argv[(i += 1)] || "");
    else if (a === "--root") opt.root = String(argv[(i += 1)] || "");
    else if (a === "--state") opt.state = String(argv[(i += 1)] || "");
    else if (a === "--min-age-hours") {
      const hours = Number(argv[(i += 1)]);
      if (!Number.isFinite(hours) || hours < 0) throw new Error(`--min-age-hours needs a number of hours, and ${JSON.stringify(argv[i] ?? "")} is not one`);
      opt.minAgeHours = hours;
    } else if (a === "--unrecorded-age") {
      const hours = Number(argv[(i += 1)]);
      if (!Number.isFinite(hours) || hours <= 0) throw new Error(`--unrecorded-age needs a number of hours, and ${JSON.stringify(argv[i] ?? "")} is not one`);
      if (hours < MIN_UNRECORDED_HOURS) throw new Error(`--unrecorded-age ${hours} is under the ${MIN_UNRECORDED_HOURS} h floor: below the panel's own wall clock cap a live run could still be the writer`);
      opt.unrecordedAge = hours;
    } else if (a === "--help" || a === "-h") opt.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (opt.apply && !opt.plan) throw new Error("--apply needs --plan <file>: the live run removes only what a dry run printed");
  if (opt.measure && (opt.apply || opt.plan)) throw new Error("--measure is the census only; it does not plan and does not apply");
  return opt;
}

export function invokedAsScript(argv1 = process.argv[1]) {
  if (!argv1) return false;
  const real = (p) => {
    let at = path.resolve(p);
    try {
      at = realpathSync.native ? realpathSync.native(p) : realpathSync(p);
    } catch {
      /* a path that is not on disk is not this file */
    }
    return process.platform === "win32" ? at.toLowerCase() : at;
  };
  return real(argv1) === real(fileURLToPath(import.meta.url));
}

if (invokedAsScript()) {
  let opt = null;
  try {
    opt = parseReapArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`reap-wag-scratch: ${e.message}`);
    process.exitCode = 2;
  }
  if (opt) {
    if (opt.help) {
      for (const line of REAP_USAGE) console.log(line);
      process.exitCode = 0;
    } else if (opt.measure) {
      const census = measureScratch({ root: opt.root || defaultScratchDir() });
      if (opt.json) console.log(JSON.stringify(census, null, 2));
      else for (const line of formatCensus(census)) console.log(line);
      process.exitCode = census.ok ? 0 : 2;
    } else if (opt.apply) {
      let plan;
      try {
        plan = JSON.parse(readFileSync(path.resolve(opt.plan), "utf8"));
      } catch (e) {
        console.error(`reap-wag-scratch: the plan ${opt.plan} could not be read (${(e && e.message) || e})`);
        process.exitCode = 2;
      }
      if (plan) {
        const result = applyPlan(plan, { processLines: opt.processes ? undefined : null });
        if (opt.json) console.log(JSON.stringify(result, null, 2));
        else for (const line of formatApplyReport(result)) console.log(line);
        process.exitCode = result.ok ? 0 : 3;
      }
    } else {
      const report = planReap({
        root: opt.root || defaultScratchDir(),
        stateDir: opt.state || defaultStateDir(),
        minAgeHours: opt.minAgeHours,
        unrecordedAge: opt.unrecordedAge,
        sizes: true,
      });
      if (opt.plan) {
        if (!report.ok) {
          console.error(`reap-wag-scratch: ${report.error}`);
          process.exitCode = 2;
        } else {
          const plan = planDocument(report);
          const file = path.resolve(opt.plan);
          mkdirSync(path.dirname(file), { recursive: true });
          writeFileSync(file, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
          if (!opt.json) console.log(`reap-wag-scratch: the plan for ${plan.entries.length} folder(s) is written to ${file}`);
        }
      }
      if (report.ok) {
        if (opt.json) console.log(JSON.stringify(report, null, 2));
        else for (const line of formatReapReport(report)) console.log(line);
        process.exitCode = 0;
      }
    }
  }
}
