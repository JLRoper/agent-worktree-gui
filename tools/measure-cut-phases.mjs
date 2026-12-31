#!/usr/bin/env node
// MEASURE: the phases a panel cut spends its wall clock on, and which one owns it (queue row 1455).
//
//   node tools/measure-cut-phases.mjs                          # one cold cut, then two warm cuts, in this project
//   node tools/measure-cut-phases.mjs --arms cold,warm,load    # adds a cut while the pool's own scan load runs
//   node tools/measure-cut-phases.mjs --arms load --load 8 --json out.json
//   node tools/measure-cut-phases.mjs --repo <checkout>        # measure a different project's checkout
//
// WHY. Row 1457 timed `git worktree add` at 8.5 s before it pruned this project from 85 trees to 29 and 6.2 s after,
// with 38.1 s on a repeat at the same population - so the tree COUNT is not what spends a cut's 90 seconds, and the
// premise the row was filed on is disproved. Three cuts then died at the cut's own 90 s ceiling anyway
// (20261222_2013, _2037, _2040: "git -C ... timed out after 90s - its process tree was killed"). Nobody had measured
// where the time goes, so this tool does: it runs the REAL cut path (lib/jobs.js `makeWorktree`, a KIND turnover cut,
// the exact shape the three failures took) and times every phase around it.
//
// WHAT IS MEASURED. `makeWorktree` is driven as the panel drives it, through the same `panelChildren.exec` seam, and
// each phase is read three ways:
//
//   1. every git child it starts through that seam is recorded (argv, duration, exit) by wrapping the one function
//      the panel's own code calls, so the table is the real calls in the real order, not a re-enactment;
//   2. GIT_TRACE2_PERF writes one record per git PROCESS, which also sees the ones the seam cannot: the fresh-base
//      fetch and the reads lib/fresh-base.js runs through its own execFile. Inside `git worktree add` the trace names
//      its children (the `git branch` it makes, the `git reset --hard` that writes the files) and that child's own
//      regions (`Updating files`, the index write, the cache tree);
//   3. the remainder - wall time no git process was running - is the panel's own JS, plus the one file write a cut
//      makes itself, `saveParents` (the tree's parent record), timed on its own.
//
// THE ARMS. `cold` is the first cut of this run; `warm` (and `warm2`) repeat it immediately at the same population, so
// a page-cache difference would show as a difference between them. `load` cuts while K processes read `git status` on
// every tree of the project - the command lib/scan.js calls a fast scan, and the panel's pool runs eight of them at
// once - which is the condition the three failures were measured under: the panel's log for 01:12 to 01:42 on
// 2026-12-23 carries 15.4 s and 7.9 s event-loop stalls, "full scan: sales-territory-poc" and 24 s requests in the
// same minutes, and the cut's fresh-base fetch failed there too.
//
// The load runs in SEPARATE processes with tracing switched off: a load the instrument itself served would report its
// own CPU as the cut's, and an untraced scan is also what the panel's worker threads run.
//
// The trees this makes are probe trees, named from a PROBE key so they cannot be mistaken for work, and they are
// removed at the end (git's own listing is checked, not a claim). `--keep` leaves them for a look.
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

import { Jobs } from "../lib/jobs.js";
import { panelChildren } from "../lib/child-tree.js";
import { checkoutCeilingMs, partialCloneFilter } from "../lib/cut-ceiling.js";
import { turnoverNameFor } from "../lib/project-turnover.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);

// The checkout the panel cuts from: the project's own, which is the parent of the git COMMON directory - so it is
// right when this tool is run from a worktree, and it is right on a clone that has never seen this host.
function primaryCheckout() {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: HERE, encoding: "utf8", windowsHide: true }).trim();
    return common ? path.resolve(common, "..") : null;
  } catch {
    return null;
  }
}
const REPO = path.resolve(opt("--repo", primaryCheckout() || process.cwd())).replace(/\\/g, "/");
const MAIN = opt("--main", "main");
const LOAD = Math.max(1, Number(opt("--load", 8)) || 8);
const KEEP = argv.includes("--keep");
const JSON_OUT = opt("--json", null);
const KEY = opt("--key", "PROBE-1455");

function processStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
const TRACE = path.resolve(opt("--trace", path.join(os.tmpdir(), `wag-cut-trace-${processStamp()}`))).replace(/\\/g, "/");

// One entry per arm: the label names its trace directory, the phrase names its tree, and `load` is how many scan
// processes run beside it. A repeat gets its own phrase because a second cut in the same minute would otherwise ask
// for the same branch (lib/project-turnover.js `turnoverNameFor` stamps the branch to the minute).
const ARMS = {
  cold: { label: "cold", phrase: "cutPhaseCold", load: 0 },
  warm: { label: "warm", phrase: "cutPhaseWarm", load: 0 },
  warm2: { label: "warm-2", phrase: "cutPhaseWarmTwo", load: 0 },
  warm3: { label: "warm-3", phrase: "cutPhaseWarmThree", load: 0 },
  load: { label: "load", phrase: "cutPhaseLoad", load: LOAD },
  load2: { label: "load-2", phrase: "cutPhaseLoadTwo", load: LOAD },
  gc: { label: "gc", phrase: "cutPhaseGc", load: 0, gc: true },
};
const WANTED = String(opt("--arms", "cold,warm,warm2"))
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.now();
const r1 = (n) => Math.round(Number(n) * 10) / 10;
const line = (label, ms, total) => `${label.padEnd(38)} ${String(r1(ms)).padStart(9)} ms${total ? `  ${String(r1((100 * Number(ms || 0)) / total)).padStart(6)}%` : ""}`;

// `cwd` is the `-C` target: the cut's own commands run in the project, a scan of a row runs in that tree.
const gitRaw = (args, { cwd = REPO, timeout = 120_000 } = {}) =>
  new Promise((resolve, reject) => {
    execFile("git", ["-C", cwd, ...args], { windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) =>
      err ? reject(Object.assign(err, { stderr })) : resolve(String(stdout || "")),
    );
  });

// ---- the seam ---------------------------------------------------------------------------------------------
// Every git child the panel's own cut starts goes through `panelChildren.exec`; wrapping the instance is the whole
// instrument, and it changes nothing it measures.
const calls = [];
const writes = [];
const realExec = panelChildren.exec.bind(panelChildren);
panelChildren.exec = (scope, bin, args = [], opts = {}) => {
  const rec = { at: now(), bin: String(bin), args: args.map(String), scope, timeout: opts.timeout ?? null, ms: null, ok: null, err: null };
  calls.push(rec);
  return realExec(scope, bin, args, opts).then(
    (r) => {
      rec.ms = now() - rec.at;
      rec.ok = true;
      return r;
    },
    (e) => {
      rec.ms = now() - rec.at;
      rec.ok = false;
      rec.err = String((e && (e.message || e)) || "").slice(0, 240);
      throw e;
    },
  );
};

// The one file write a cut makes itself: the tree's parent record (lib/jobs.js saveParents).
function timingJobs(parentsFile) {
  const jobs = new Jobs({ config: { branchParentsFile: parentsFile }, onLog: () => {} });
  const realSave = jobs.saveParents.bind(jobs);
  jobs.saveParents = () => {
    const t = now();
    const answer = realSave();
    const wrapper = { at: t, ms: now() - t, path: parentsFile };
    if (answer && typeof answer.then === "function") {
      return answer.then((v) => {
        wrapper.ms = now() - t;
        writes.push(wrapper);
        return v;
      });
    }
    writes.push(wrapper);
    return answer;
  };
  return jobs;
}

// ---- phases -----------------------------------------------------------------------------------------------
// The verb of a `git -C <dir> <verb> ...` call: the first token that is neither a flag nor a flag's value.
function verbOf(args) {
  const takesValue = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace"]);
  for (let i = 0; i < args.length; i += 1) {
    const a = String(args[i] ?? "");
    if (!a) continue;
    if (takesValue.has(a)) {
      i += 1;
      continue;
    }
    if (a.startsWith("-")) continue;
    return a;
  }
  return "";
}
const isAdd = (args) => verbOf(args) === "worktree" && args.includes("add");
const isFetch = (args) => verbOf(args) === "fetch";
const READS = new Set(["rev-parse", "for-each-ref", "symbolic-ref", "branch", "worktree", "merge-base", "cat-file", "show-ref", "ls-remote"]);

function phasesOf(recs) {
  const out = { reads: 0, fetch: 0, add: 0, other: 0, children: 0 };
  for (const r of recs) {
    const ms = Number(r.ms) || 0;
    out.children += ms;
    if (isAdd(r.args)) out.add += ms;
    else if (isFetch(r.args)) out.fetch += ms;
    else if (READS.has(verbOf(r.args))) out.reads += ms;
    else out.other += ms;
  }
  return out;
}

// ---- trace2 -----------------------------------------------------------------------------------------------
// One file per git process. A process that some OTHER process reports on child_start is inside that process's
// duration, not a phase of its own: the branch the add makes, the checkout it runs, and the auto-maintenance a fetch
// detaches (`git maintenance run --detach`, which exits at once and leaves its own gc walking the objects).
const CHILD = /reset --hard|rev-list --objects --stdin|maintenance run|^ssh |^scp |^(?:-C\s+\S+\s+)?branch [^-]/;
const READ = /^(?:-C\s+\S+\s+|--no-optional-locks\s+)*(rev-parse|for-each-ref|symbolic-ref|worktree list|status|log|rev-list|cat-file|show-ref|ls-remote|merge-base|diff|cherry|branch --list)/;

function parseTrace(dir, repo = REPO) {
  const out = { add: null, children: [], reset: null, processes: [], sums: { reads: 0, fetch: 0, add: 0, other: 0 }, foreign: 0, maintenance: 0 };
  if (!existsSync(dir)) return out;
  const files = [];
  for (const name of readdirSync(dir)) {
    let text = "";
    try {
      text = readFileSync(path.join(dir, name), "utf8");
    } catch {
      continue;
    }
    const parsed = text
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => {
        const cells = l.split("|").map((c) => c.trim());
        return { cells, raw: l };
      });
    const startLine = parsed.find((p) => p.cells[3] === "start");
    if (startLine) files.push({ name, parsed, startLine });
  }
  const repoSlash = String(repo).replace(/\\/g, "/").toLowerCase();
  for (const f of files) {
    const argv = (f.startLine.cells[8] || "").replace(/^'/, "").replace(/'$/, "");
    const total = f.parsed.filter((p) => p.cells[3] === "exit").map((p) => Number(p.cells[5]) || 0).pop() || 0;
    const ms = total * 1000;
    const sentence = `${argv}`.replace(/^.*?git(?:\.exe)?['"]?\s+/, "");
    // A process reading a DIFFERENT directory is not this cut's (the load arm's scans, and any row scan a worker
    // thread happens to be running): it is counted, never attributed.
    const target = /^-C\s+(\S+)/.exec(sentence);
    const foreign = Boolean(target) && !target[1].replace(/\\/g, "/").toLowerCase().startsWith(repoSlash);
    const kind = CHILD.test(sentence)
      ? "child"
      : /worktree add/.test(sentence)
        ? "add"
        : /\bfetch\b/.test(sentence)
          ? "fetch"
          : READ.test(sentence)
            ? "read"
            : "other";
    if (foreign) out.foreign += 1;
    else if (kind !== "child") out.processes.push({ argv: sentence, ms: r1(ms), kind });
    if (foreign || kind === "child") {
      /* inside another process's duration, or another directory's work */
    } else if (kind === "add") out.sums.add += ms;
    else if (kind === "fetch") out.sums.fetch += ms;
    else if (kind === "read") out.sums.reads += ms;
    else out.sums.other += ms;
    if (/maintenance run/.test(sentence)) out.maintenance += 1;
    if (!foreign && kind === "add") {
      const starts = f.parsed.filter((p) => p.cells[3] === "child_start");
      const exits = f.parsed.filter((p) => p.cells[3] === "child_exit");
      for (let i = 0; i < starts.length; i += 1) {
        const argm = /argv:\[(.*)\]/.exec(starts[i].raw);
        const exit = exits[i];
        out.children.push({ argv: argm ? argm[1] : "?", ms: exit ? (Number(exit.cells[6]) || 0) * 1000 : null });
      }
      out.add = { totalMs: ms };
    }
    if (!foreign && /reset --hard/.test(sentence)) {
      const regions = {};
      for (const p of f.parsed) {
        if (p.cells[3] !== "region_leave") continue;
        const label = (p.cells[8] || "").replace(/^label:/, "");
        const rms = (Number(p.cells[6]) || 0) * 1000;
        if (label && (!regions[label] || regions[label] < rms)) regions[label] = rms;
      }
      out.reset = { totalMs: ms, regions: Object.fromEntries(Object.entries(regions).map(([k, v]) => [k, r1(v)])) };
    }
  }
  for (const k of Object.keys(out.sums)) out.sums[k] = r1(out.sums[k]);
  return out;
}

// The first read the pool makes of a new row: lib/scan.js's fast scan is this one command plus a log read.
async function firstScan(tree) {
  try {
    const t = now();
    await gitRaw(["--no-optional-locks", "status", "--porcelain=v2", "--branch"], { cwd: tree });
    const statusMs = now() - t;
    const t2 = now();
    await gitRaw(["log", "-1", "--format=%cI"], { cwd: tree });
    const logMs = now() - t2;
    return { statusMs: r1(statusMs), logMs: r1(logMs), totalMs: r1(statusMs + logMs) };
  } catch (e) {
    return { error: String((e && (e.message || e)) || e) };
  }
}

// ---- the load ---------------------------------------------------------------------------------------------
// K separate processes, each reading `git status` on every tree in turn until the stop file appears. They are started
// with tracing switched OFF: their processes are not this cut's, and a scan is untraced in the panel too.
function startLoad(trees, stopFile, k) {
  const script = `
    const { execFile } = require("node:child_process");
    const trees = JSON.parse(process.argv[1]);
    const stop = process.argv[2];
    const fs = require("node:fs");
    const env = { ...process.env };
    delete env.GIT_TRACE2_PERF;
    const run = (tree) => new Promise((done) => {
      execFile("git", ["-C", tree, "--no-optional-locks", "status", "--porcelain=v2", "--branch"], { windowsHide: true, timeout: 120000, env }, () => done());
    });
    (async () => {
      const until = Date.now() + 240000;
      while (!fs.existsSync(stop) && Date.now() < until) {
        for (const tree of trees) {
          if (fs.existsSync(stop) || Date.now() >= until) break;
          await run(tree);
        }
      }
      process.exit(0);
    })();
  `;
  const children = [];
  for (let i = 0; i < k; i += 1) {
    const child = spawn(process.execPath, ["-e", script, JSON.stringify(trees), stopFile], {
      windowsHide: true,
      stdio: "ignore",
      // Explicitly untraced: an arm that follows another leaves the variable set, and a load counted as the cut's
      // own processes would be exactly the error this arm exists to avoid.
      env: { ...process.env, GIT_TRACE2_PERF: "" },
    });
    children.push(child);
  }
  return children;
}

function stopLoad(children, stopFile) {
  try {
    writeFileSync(stopFile, "stop\n");
  } catch {
    /* the stop file is a courtesy; the kill below is the fact */
  }
  for (const child of children) {
    try {
      execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
    } catch {
      /* already gone */
    }
  }
}

// ---- one cut ----------------------------------------------------------------------------------------------
async function cutOnce(arm) {
  const armTrace = `${TRACE}/${arm.label}`;
  mkdirSync(armTrace, { recursive: true });
  const parentsFile = path.join(armTrace, "parents.json");
  const jobs = timingJobs(parentsFile);
  const containerBranch = turnoverNameFor({ key: KEY, name: arm.phrase, at: new Date() });
  const from = calls.length;
  const wFrom = writes.length;
  let made = null;
  let error = null;
  let load = [];
  let stopFile = null;
  let gcChild = null;
  let gcMs = null;
  const t0 = now();

  if (arm.gc) {
    // THE REPO'S OWN AUTO-MAINTENANCE, ON DEMAND. Every cut's fresh-base fetch ends with `git maintenance run --auto
    // --detach` (measured in this tool's own traces), and once the loose-object count passes gc.auto that detached
    // child is a full repack of the object store - running beside the checkout that is writing 228 MB of files, on
    // one disk queue. This arm starts that repack deliberately and times the cut against it.
    const g0 = now();
    gcChild = spawn("git", ["-C", REPO, "gc", "--quiet"], { windowsHide: true, stdio: "ignore", env: { ...process.env, GIT_TRACE2_PERF: "" } });
    gcChild.on("exit", () => {
      gcMs = now() - g0;
    });
    await sleep(800);
  }

  if (arm.load > 0) {
    const trees = (await gitRaw(["worktree", "list", "--porcelain"]))
      .split(/\r?\n/)
      .filter((l) => l.startsWith("worktree "))
      .map((l) => l.slice(9).trim());
    stopFile = path.join(armTrace, "stop.load");
    load = startLoad(trees, stopFile, arm.load);
    await sleep(1_500);
  }

  // Every git child this cut starts is traced into its own directory, one file per process. Set only now, so the
  // load's own reads (already running) were started without it.
  process.env.GIT_TRACE2_PERF = `${armTrace}/`;
  try {
    made = await jobs.makeWorktree(REPO, `probe the cut's phases (${arm.label})`, {
      project: path.basename(REPO),
      title: `probe ${arm.label}`,
      phrase: arm.phrase,
      turnoverKey: KEY,
      // The container's branch is NAMED, the way a landing cut names one: a project whose policy would ask is not
      // asking here, and a measurement is not a permission card. The name is the panel's own (lib/project-turnover.js
      // `turnoverNameFor`), so the tree and branch read exactly like a real container's.
      turnoverBranch: containerBranch,
      mainBranch: MAIN,
      statedKind: "turnover",
      cutBy: "row 1455 measurement",
    });
  } catch (e) {
    error = String((e && (e.message || e)) || e);
  }
  const total = now() - t0;
  if (arm.load > 0) stopLoad(load, stopFile);
  if (gcChild) {
    // Let the repack finish before the next arm: an interrupted gc is a state the next measurement would inherit.
    await new Promise((resolve) => {
      if (gcChild.exitCode !== null) return resolve();
      gcChild.on("exit", () => resolve());
      setTimeout(() => {
        try {
          gcChild.kill();
        } catch {
          /* gone */
        }
        resolve();
      }, 240_000);
    });
  }

  const recs = calls.slice(from);
  const ph = phasesOf(recs);
  const recWrites = writes.slice(wFrom);
  // Read the trace before the first scan, so the scan's own `git status` cannot be counted as a phase of the cut.
  const trace = parseTrace(armTrace);
  const accounted = trace.sums.reads + trace.sums.fetch + trace.sums.add + trace.sums.other;
  return {
    label: arm.label,
    phrase: arm.phrase,
    load: arm.load,
    totalMs: r1(total),
    gcMs: gcMs === null ? null : r1(gcMs),
    error,
    made: made ? { branch: made.branch, path: made.path, startRef: made.startRef, kind: made.kind } : null,
    phases: {
      seamChildren: r1(ph.children),
      seamReads: r1(ph.reads),
      seamAdd: r1(ph.add),
      seamFetch: r1(ph.fetch),
      saveParents: r1(recWrites.reduce((s, w) => s + w.ms, 0)),
      reads: trace.sums.reads,
      fetch: trace.sums.fetch,
      add: trace.sums.add,
      other: trace.sums.other,
      git: r1(accounted),
      outside: r1(total - accounted),
    },
    calls: recs.map((c) => ({ argv: `${c.bin} ${c.args.join(" ")}`.replace(REPO, "…"), ms: r1(c.ms), ok: c.ok, err: c.err, timeout: c.timeout })),
    writes: recWrites.map((w) => ({ ms: r1(w.ms) })),
    treeStatusMs: made ? await firstScan(made.path) : null,
    trace,
  };
}

async function removeTree(made) {
  if (!made) return { removed: false, why: "nothing was cut" };
  // The removal is not part of any arm: stop tracing so its git processes cannot be counted as a cut's read later.
  delete process.env.GIT_TRACE2_PERF;
  const before = await gitRaw(["worktree", "list", "--porcelain"]);
  if (!before.includes(made.path)) return { removed: true, why: "git does not list it" };
  try {
    await gitRaw(["worktree", "remove", "--force", made.path], { timeout: 300_000 });
  } catch (e) {
    return { removed: false, why: String((e && (e.message || e)) || e) };
  }
  try {
    await gitRaw(["branch", "-D", made.branch], { timeout: 60_000 });
  } catch {
    /* the branch may be gone with the tree */
  }
  const after = await gitRaw(["worktree", "list", "--porcelain"]);
  return { removed: !after.includes(made.path), why: after.includes(made.path) ? "git still lists it" : "git no longer lists it" };
}

// ---- main -------------------------------------------------------------------------------------------------
async function run() {
  mkdirSync(TRACE, { recursive: true });
  // WHICH CEILING THIS REPO'S CUT RUNS UNDER (queue row 1786). A remote carrying a blob filter makes the checkout pay
  // the network per blob, so the cut asks for the fuller ceiling; a report of a checkout's milliseconds that does not
  // say which shape it measured cannot be compared with the number the cut was bounded by.
  let cloneConfig = "";
  try {
    cloneConfig = await gitRaw(["config", "--get-regexp", "^remote\\..*\\.(promisor|partialclonefilter)$"], { timeout: 10_000 });
  } catch {
    cloneConfig = "";
  }
  const cloneFilter = partialCloneFilter(cloneConfig);
  const ceilingMs = checkoutCeilingMs({ partialClone: Boolean(cloneFilter) });
  const before = {
    at: new Date().toISOString(),
    repo: REPO,
    main: MAIN,
    cloneFilter,
    partialClone: Boolean(cloneFilter),
    checkoutCeilingMs: ceilingMs,
    head: (await gitRaw(["rev-parse", "HEAD"])).trim(),
    trees: (await gitRaw(["worktree", "list"])).trim().split(/\r?\n/).length,
    trackedFiles: (await gitRaw(["ls-files"])).trim().split(/\r?\n/).length,
    trackedBytes: (await gitRaw(["ls-tree", "-r", "-l", "HEAD"]))
      .split(/\r?\n/)
      .reduce((s, l) => s + (Number(l.split(/\s+/)[3]) || 0), 0),
    git: await new Promise((res) => execFile("git", ["--version"], (e, o) => res(String(o || "").trim()))),
  };

  console.log(`repo ${REPO}`);
  console.log(`HEAD ${before.head.slice(0, 8)} · ${before.trees} worktree(s) · ${before.trackedFiles} tracked files · ${r1(before.trackedBytes / 1048576)} MB · ${before.git}`);
  console.log(`clone ${before.cloneFilter ? `PARTIAL (${before.cloneFilter}) - a blob is network work per file` : "full"} · the checkout's ceiling here ${Math.round(before.checkoutCeilingMs).toLocaleString("en-US")} ms`);
  console.log(`trace ${TRACE}\n`);

  const arms = [];
  for (const wanted of WANTED) {
    const arm = ARMS[wanted];
    if (!arm) {
      console.log(`-- ${wanted}: no such arm (cold, warm, warm2, warm3, load, load2, gc)`);
      continue;
    }
    console.log(`-- ${arm.label} cut${arm.load ? ` (${arm.load} untraced scan processes on every tree)` : ""}${arm.gc ? " (a full repack of the object store runs beside it)" : ""}`);
    const result = await cutOnce(arm);
    arms.push(result);
    if (result.error) console.log(`   FAILED: ${result.error}`);
    if (result.gcMs) console.log(`   the repack beside it: ${result.gcMs} ms`);
    const p = result.phases;
    console.log(`   ${line("total", result.totalMs)}`);
    console.log(`   ${line("  reads (git, every process)", p.reads, result.totalMs)}`);
    console.log(`   ${line("  fresh-base fetch", p.fetch, result.totalMs)}`);
    console.log(`   ${line("  worktree add (the checkout phase)", p.add, result.totalMs)}`);
    // A CHECKOUT THAT USED MOST OF ITS CEILING SAYS SO. This is the reading queue row 1786 was filed on: 44,370 ms
    // against a 45,000 ms ceiling read as a healthy line in a table, and the next cut died on it.
    if (p.add && p.add >= ceilingMs * 0.9) console.log(`   NOTE: the checkout used ${Math.round((p.add / ceilingMs) * 100)}% of its ${Math.round(ceilingMs).toLocaleString("en-US")} ms ceiling`);
    console.log(`   ${line("  other git", p.other, result.totalMs)}`);
    console.log(`   ${line("  no git process (panel JS)", p.outside, result.totalMs)}`);
    console.log(`   seam only: ${p.seamChildren} ms of children, of which add ${p.seamAdd} ms and reads ${p.seamReads} ms; saveParents ${p.saveParents} ms`);
    if (result.trace.foreign) console.log(`   (${result.trace.foreign} traced process(es) belonged to another directory and were not counted)`);
    if (result.trace.add) {
      console.log(`   inside worktree add: total ${r1(result.trace.add.totalMs)} ms`);
      for (const c of result.trace.children) console.log(`     ${line(`  ${c.argv}`, c.ms, result.trace.add.totalMs)}`);
      if (result.trace.reset) {
        console.log(`     inside git reset --hard: total ${r1(result.trace.reset.totalMs)} ms`);
        for (const [k, v] of Object.entries(result.trace.reset.regions)) console.log(`       ${line(`  ${k}`, v, result.trace.reset.totalMs)}`);
      }
    }
    if (result.treeStatusMs) console.log(`   first scan of the new tree: status ${result.treeStatusMs.statusMs} ms, log ${result.treeStatusMs.logMs} ms`);
    console.log("");
  }

  const cleanup = [];
  if (!KEEP) {
    for (const arm of arms) {
      const answer = await removeTree(arm.made);
      cleanup.push({ branch: arm.made?.branch || null, ...answer });
      console.log(`removed ${arm.made?.branch || "(none)"}: ${answer.removed ? "yes" : "NO"} (${answer.why})`);
    }
  } else {
    console.log("--keep: the probe trees are left standing");
  }

  const summary = { at: new Date().toISOString(), before, arms, cleanup };
  if (JSON_OUT) {
    writeFileSync(path.resolve(JSON_OUT), `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`\nwrote ${path.resolve(JSON_OUT)}`);
  }
  return summary;
}

const summary = await run();
if (!summary.arms.length) process.exitCode = 1;
