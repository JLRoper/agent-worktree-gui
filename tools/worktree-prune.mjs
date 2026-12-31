#!/usr/bin/env node
// tools/worktree-prune.mjs
//
// THE HONEST, BOUNDED PRUNER for worktree directories and the tree-name ledger (queue row 1646). The policy it runs
// is `lib/worktree-prune.js`: a directory is reaped only when its branch is proved merged, a finished queue row names
// it, no open row and no live run holds it, no live child stands on it, and its working copy is clean. A ledger entry
// is dropped only when no live tree, open row, live job, wave or branch names it, it is past the in-flight bound,
// and its directory is gone.
//
//   node tools/worktree-prune.mjs                 the DRY RUN: every tree with a reason, the ledger census, nothing written
//   node tools/worktree-prune.mjs --apply         reap the due directories and drop the due ledger entries
//   node tools/worktree-prune.mjs --trees-only    the trees alone: no ledger read, no ledger write
//   node tools/worktree-prune.mjs --ledger-only   the ledger alone: no tree read, no directory touched
//   node tools/worktree-prune.mjs --json          the same report as JSON
//   node tools/worktree-prune.mjs --no-panel      do not read /api/state; the merged proof is git's own two legs
//   node tools/worktree-prune.mjs --fresh-hours 48   the in-flight bound for a ledger record (default 24)
//   node tools/worktree-prune.mjs --panel <url>   the panel whose live rows are the merged-PR proof (default 127.0.0.1:7331)
//   node tools/worktree-prune.mjs --root <dir>    a scan root beside the configured ones (repeatable)
//   node tools/worktree-prune.mjs --repo <dir>    this repository (default: the checkout this tool lives in)
//   node tools/worktree-prune.mjs --state-dir <dir>  the panel state directory (default: resolved from config)
//
// WHAT THE DRY RUN PRINTS, and every line is a verdict with its subject:
//
//   REAP   <path> | <branch> | merged by <ancestor|empty|panel PR> | row #N is done | no live run holds it
//   KEEP   <path> | <branch> | the gate that said no (an open row, a live run, a dirty copy, no merged proof, ...)
//   UNREG  <path> | not registered with git (the husk sweep's class)
//
// The ledger half prints the census by reference kind and a sample of the entries it would drop, with the reason.
//
// THE ACT IS ONE CALL PER DUE TREE: `git worktree remove <path>`, no force, no branch deletion. A tree that git
// refuses stays, and the refusal is printed with the OS error. The ledger is rewritten only after a backup exists
// under `<state>/backups/tree-names.json.<YYYYMMDD-HHMM>`.
//
// NOTHING OUTSIDE `.worktrees` AND THE LEDGER IS TOUCHED: no branch, no tag, no other state store, no queue row.
// This run's own tree is refused by name, and the primary checkout is never a candidate.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  applyLedgerPlan,
  censusCounts,
  discoverProjects,
  ledgerEntries,
  ledgerProjectPaths,
  ledgerSubjects,
  LIVE_STATUS,
  makeRunner,
  panelTreeMap,
  parseWorktreeList,
  pathKey,
  planLedger,
  pruneTrees,
  readCutBook,
  readJobs,
  readQueues,
  scanProject,
  TERMINAL_ROW_STATES,
  VERDICT,
  WORKTREES_DIR,
} from "../lib/worktree-prune.js";
import { ALLOW_FILE, allowLine, allowVerdict, readAllow, spendAllow } from "../lib/prune-allow.js";
import { resolveLayout } from "../lib/paths.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(path.join(HERE, ".."));

const readJson = (file) => {
  try {
    return { ok: true, doc: JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")), error: null };
  } catch (error) {
    return { ok: false, doc: null, error: String((error && error.message) || error) };
  }
};

/** The state directory the panel writes: the configured one, else the resolver's, else `~/.wag/state`. */
export function stateDirFor({ repo = REPO, explicit = null } = {}) {
  if (explicit) return path.resolve(explicit);
  try {
    const layout = resolveLayout({ here: repo });
    if (layout?.paths?.stateDir) return path.resolve(layout.paths.stateDir);
  } catch {
    /* a checkout with no config is still a repository; the default below is the panel's own */
  }
  return path.join(os.homedir(), ".wag", "state");
}

/** The merged verdict the panel holds for a tree path, for the census column only. Never a proof by itself. */
export function panelVerdict(panelMap, treePath) {
  const tree = panelMap ? panelMap.get(pathKey(treePath)) : null;
  if (!tree) return null;
  return {
    verdict: String(tree.verdict || "") || null,
    stale: tree.verdictStale === true,
    pr: tree.pr && typeof tree.pr === "object" ? { number: tree.pr.number ?? null, state: tree.pr.state || null } : null,
  };
}

const panelMerged = (entry) => Boolean(entry && !entry.stale && String(entry.verdict || "").startsWith("MERGED"));

export function parseArgs(argv = []) {
  const opts = {
    apply: false,
    allow: null,
    json: false,
    trees: true,
    ledger: true,
    panel: true,
    panelUrl: "http://127.0.0.1:7331",
    freshHours: 24,
    root: null,
    roots: [],
    repo: null,
    stateDir: null,
    now: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) throw new Error(`${arg} needs a value`);
      i += 1;
      return next;
    };
    if (arg === "--apply") opts.apply = true;
    else if (arg === "--dry-run") opts.apply = false;
    else if (arg === "--allow") opts.allow = value();
    else if (arg === "--json") opts.json = true;
    else if (arg === "--trees-only") opts.ledger = false;
    else if (arg === "--ledger-only") opts.trees = false;
    else if (arg === "--no-panel") opts.panel = false;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--panel") opts.panelUrl = value();
    else if (arg === "--fresh-hours") opts.freshHours = Number(value());
    else if (arg === "--root") opts.roots.push(value());
    else if (arg === "--repo") opts.repo = value();
    else if (arg === "--state-dir") opts.stateDir = value();
    else if (arg === "--now") opts.now = new Date(value());
    else throw new Error(`unknown option: ${arg}`);
  }
  if (!Number.isFinite(opts.freshHours) || opts.freshHours < 0) throw new Error("--fresh-hours needs a number of hours");
  return opts;
}

/** The panel's live state, read over loopback. A panel that does not answer is a MISSING PROOF, never a failure: the
 *  git legs still decide mergedness, and the report says the panel was not read. */
export async function readPanel({ url, timeout = 8000 } = {}) {
  try {
    const answer = await fetch(`${url.replace(/\/+$/, "")}/api/state`, { signal: AbortSignal.timeout(timeout) });
    if (!answer.ok) return { ok: false, state: null, error: `HTTP ${answer.status}` };
    return { ok: true, state: await answer.json(), error: null };
  } catch (error) {
    return { ok: false, state: null, error: String((error && error.message) || error) };
  }
}

/** The ledger census in one line per reference kind. */
export function ledgerCensus(counts) {
  return [
    `ledger: ${counts.entries} entries`,
    `referenced by a live tree ${counts.entryLiveTree}`,
    `by an open queue row ${counts.entryOpenRow}`,
    `by a live job ${counts.entryLiveJob}`,
    `by a wave ${counts.entryWave}`,
    `by an existing branch ${counts.entryBranch}`,
    `by the in-flight bound or an unanswerable read ${counts.entryFresh}`,
    `naming a directory that no longer exists ${counts.missingDir}`,
    `${counts.drop} due for drop`,
  ].join("; ");
}

/** One line per project: what the project holds and how much of it the panel already reads MERGED. */
export function projectLines(report) {
  const lines = [];
  const byProject = new Map();
  const panelMap = report.panel ? panelTreeMap(report.panel) : null;
  for (const tree of report.trees || []) {
    if (!byProject.has(tree.project)) byProject.set(tree.project, { reap: 0, keep: 0, panelMerged: 0 });
    const bucket = byProject.get(tree.project);
    if (tree.verdict === VERDICT.REAP) bucket.reap += 1;
    else bucket.keep += 1;
    if (panelMerged(panelVerdict(panelMap, tree.path))) bucket.panelMerged += 1;
  }
  for (const project of report.projects || []) {
    const bucket = byProject.get(project.name) || { reap: 0, keep: 0, panelMerged: 0 };
    lines.push(`${project.name}: ${project.registered} registered, ${project.unregistered} unregistered, ${bucket.panelMerged} panel-MERGED, ${bucket.reap} reap, ${bucket.keep} keep (base ${project.base})`);
  }
  return lines;
}

/** The panel's config.json: in the checkout this tool stands in, else in the primary checkout a worktree's common
 *  git directory points at (a worktree does not carry the local config file). */
export function panelConfigFor(repo) {
  const candidates = [path.join(repo, "config.json")];
  try {
    const common = execFileSync("git", ["-C", repo, "rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8", windowsHide: true, timeout: 20_000 }).trim();
    if (common) candidates.push(path.join(path.dirname(common), "config.json"));
  } catch {
    /* not a git checkout: the first candidate is the whole answer */
  }
  for (const file of candidates) if (existsSync(file)) return { doc: readJson(file).doc, file };
  return { doc: null, file: null };
}

/** The whole run, as one result a dry run, an apply and a test all see. */
export async function prune({
  repo = REPO,
  stateDir = null,
  roots = [],
  trees = true,
  ledger = true,
  apply = false,
  allow = null,
  panel = true,
  panelUrl = "http://127.0.0.1:7331",
  freshHours = 24,
  now = new Date(),
  ownPaths = [process.cwd()],
  run = makeRunner(),
  log = () => {},
} = {}) {
  const state = stateDirFor({ repo, explicit: stateDir });
  const ledgerFile = path.join(state, "tree-names.json");
  const rows = readQueues(state);
  const jobsRead = readJobs(path.join(state, "jobs.json"));
  if (jobsRead.error) log(`jobs.json unreadable (${jobsRead.error}); the live-run gate has no jobs to read`);
  const jobs = jobsRead.jobs;
  const waves = readJson(path.join(state, "waves.json"));
  const book = readCutBook(state);
  const config = panelConfigFor(repo);
  const configRoots = Array.isArray(config.doc?.scanRoots) ? config.doc.scanRoots.filter((r) => typeof r === "string") : [];
  const projects = discoverProjects({ repo, stateDir: state, rows, root: roots[0] || null, config: config.doc });
  for (const root of roots.slice(1)) {
    for (const project of discoverProjects({ rows: [], root })) {
      if (!projects.some((p) => pathKey(p.path) === pathKey(project.path))) projects.push(project);
    }
  }
  const panelRead = panel ? await readPanel({ url: panelUrl }) : { ok: false, state: null, error: "not read (--no-panel)" };
  if (!panelRead.ok) log(`panel not read (${panelRead.error}); the merged proof is git's own two legs`);
  const ledgerDoc = ledger ? readJson(ledgerFile) : { ok: false, doc: null, error: "not read (--trees-only)" };

  const result = {
    ok: true,
    dryRun: !apply,
    now: now.toISOString(),
    repo,
    stateDir: state,
    ledgerFile,
    allow: allow ? { ok: allow.ok === true, why: allow.why || null, grantor: allow.grantor || null, at: allow.at || null, expiresAt: allow.expiresAt || null } : null,
    panel: { read: panelRead.ok, error: panelRead.error, state: panelRead.state },
    roots: configRoots,
    rows: { total: rows.length, open: rows.filter((r) => !TERMINAL_ROW_STATES.has(String(r.state))).length, done: rows.filter((r) => TERMINAL_ROW_STATES.has(String(r.state))).length },
    jobs: { total: jobs.length, live: jobs.filter((j) => LIVE_STATUS.has(String(j.status))).length, error: jobsRead.error },
    trees: null,
    ledger: null,
    counts: null,
  };

  if (trees) {
    const treeResult = await pruneTrees({
      projects,
      rows,
      jobs,
      panel: panelRead.state,
      book,
      ownPaths,
      repo,
      stateDir: state,
      apply,
      allow,
      now,
      run,
      log,
    });
    result.trees = treeResult;
    result.ok = result.ok && treeResult.ok;
  }

  if (ledger) {
    if (!ledgerDoc.ok) {
      result.ledger = { ok: false, error: ledgerDoc.error, file: ledgerFile };
      result.ok = false;
    } else {
      const entries = ledgerEntries(ledgerDoc.doc);
      const projectPaths = ledgerProjectPaths({ entries, projects });
      const scansReal = [];
      if (!apply && result.trees?.projects?.length) {
        for (const project of result.trees.projects) scansReal.push({ trees: project.trees || [], unregistered: project.unregisteredPaths || [] });
      } else {
        for (const project of projects) {
          const scan = await scanProject({ project, run });
          scansReal.push(scan.ok ? { trees: scan.trees, unregistered: scan.unregistered } : { trees: [], unregistered: [] });
        }
      }
      const subjects = await ledgerSubjects({ stateDir: state, rows, jobs, waves: waves.doc, projects, scans: scansReal, run, now });
      const plan = planLedger({
        entries,
        liveTokens: subjects.liveTokens,
        openRowTokens: subjects.openRowTokens,
        openRowIds: subjects.openRowIds,
        liveJobTokens: subjects.liveJobTokens,
        liveJobIds: subjects.liveJobIds,
        liveJobThreads: subjects.liveJobThreads,
        waveTextValue: subjects.waveTextValue,
        branchesByProject: subjects.branchesByProject,
        projectPaths,
        now,
        freshMs: freshHours * 60 * 60 * 1000,
        tempRoot: os.tmpdir(),
      });
      let missingDir = 0;
      for (const entry of entries) {
        const base = projectPaths.get(entry.project);
        if (base && entry.dir && !existsSync(path.join(base, WORKTREES_DIR, entry.dir))) missingDir += 1;
      }
      let applied = null;
      const ledgerAllowed = !apply || (allow && allow.ok === true);
      // The grant names ledger keys as well as tree paths: only the records it names are dropped, and a grant that
      // names none leaves the file alone (queue row 1729).
      const allowedDue = allow && allow.allowedKeys ? plan.due.filter((entry) => allow.allowedKeys.has(String(entry.key))) : [];
      if (apply && plan.due.length && ledgerAllowed && allowedDue.length) {
        applied = applyLedgerPlan({ file: ledgerFile, doc: ledgerDoc.doc, plan: { ...plan, due: allowedDue }, now });
        if (!applied.ok) result.ok = false;
        log(`ledger: dropped ${applied.dropped} entries (${applied.before} -> ${applied.after} bytes)`);
      } else if (apply && plan.due.length && (!ledgerAllowed || !allowedDue.length)) {
        // The ledger is a destructive write too, and the same grant gates it: a sweep that was not allowed drops no
        // record either (queue row 1729).
        result.ok = false;
        const why = !ledgerAllowed ? (allow && allow.why) || "no allow: an apply acts only on a grant a reader made" : `the grant names none of the ${plan.due.length} ledger record${plan.due.length === 1 ? "" : "s"} this dry run calls due`;
        log(`APPLY REFUSED: the ledger was not rewritten - ${why}`);
      }
      result.ledger = {
        ok: true,
        file: ledgerFile,
        entries: entries.length,
        due: plan.due,
        kept: plan.kept,
        missingDir,
        applied,
      };
    }
  }

  const counts = censusCounts({ treeResult: result.trees, entries: ledgerEntries(ledgerDoc.doc), ledgerPlan: result.ledger?.due ? result.ledger : null, projects });
  counts.missingDir = result.ledger?.missingDir || 0;
  result.counts = counts;
  return result;
}

function usage() {
  process.stdout.write(`worktree-prune - reap only finished worktrees, and drop only names nothing holds

  node tools/worktree-prune.mjs [options]

  --apply                  act: reap the due directories and rewrite the ledger, and ONLY on a grant a reader made
                           (lib/prune-allow.js); with no grant the apply refuses and touches nothing
  --allow <file>           the grant naming the paths to reap and the ledger keys to drop
                           (default: <state>/prune-allow.json, written by the panel's press)
  --trees-only             the tree half alone: no ledger read, no ledger write
  --ledger-only            the ledger half alone: no tree read, no directory touched
  --no-panel               do not read /api/state; mergedness is git's own two legs
  --panel <url>            the panel to read (default http://127.0.0.1:7331)
  --fresh-hours <n>        a ledger record younger than this is kept (default 24)
  --root <dir>             a scan root beside the configured ones (repeatable)
  --repo <dir>             this repository (default: the checkout this tool lives in)
  --state-dir <dir>        the panel state directory (default: resolved from config)
  --json                   print the run as JSON
  --now <iso>              the clock the in-flight bound is measured from (a fixture uses it)
`);
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`worktree-prune: ${String((error && error.message) || error)}\n`);
    process.exit(2);
  }
  if (opts.help) {
    usage();
    return;
  }
  const run = makeRunner();
  const logLines = [];
  const repo = opts.repo || REPO;
  const now = opts.now || new Date();
  const stateDir = stateDirFor({ repo, explicit: opts.stateDir });
  const allowFile = opts.allow ? path.resolve(opts.allow) : path.join(stateDir, ALLOW_FILE);
  const base = {
    repo,
    stateDir: opts.stateDir,
    roots: opts.roots,
    trees: opts.trees,
    ledger: opts.ledger,
    panel: opts.panel,
    panelUrl: opts.panelUrl,
    freshHours: opts.freshHours,
    now,
    run,
    log: (line) => logLines.push(line),
  };

  // THE DRY RUN THE GRANT IS JUDGED AGAINST (queue row 1729). An apply starts with the measurement, reads the grant,
  // and refuses before a single directory or ledger byte is touched when the grant does not name what is due. The
  // apply then re-measures (pruneTrees re-reads the liveness stores anyway) and touches only paths BOTH due now and
  // named by the grant, so an old list cannot sweep a tree that came back to life.
  if (opts.apply) {
    const measured = await prune({ ...base, apply: false, allow: null });
    const read = readAllow(allowFile);
    const verdict = read.ok
      ? allowVerdict({ allow: read, due: measured.trees?.due || [], ledgerDue: (measured.ledger && measured.ledger.due) || [], now })
      : { ok: false, why: read.error, allowed: new Set(), allowedKeys: new Set(), unused: [], refused: [], refusedKeys: [] };
    if (!verdict.ok) {
      const dueTrees = (measured.trees?.due || []).length;
      const dueLedger = ((measured.ledger && measured.ledger.due) || []).length;
      process.stderr.write(`APPLY REFUSED: ${verdict.why}\n`);
      process.stderr.write(
        `nothing was removed and nothing was written: ${dueTrees} director${dueTrees === 1 ? "y is" : "ies are"} due and ${dueLedger} ledger record${dueLedger === 1 ? " is" : "s are"} due on this run\n`,
      );
      const shown = (measured.trees?.due || []).slice(0, 20);
      for (const entry of shown) process.stderr.write(`REFUSED ${entry.path} | ${verdict.why}\n`);
      if (dueTrees > shown.length) process.stderr.write(`... and ${dueTrees - shown.length} more directories refused for the same reason\n`);
      process.stderr.write(`to grant it, the reader writes ${allowFile} (POST /api/prune/allow from the board's card mints one)\n`);
      process.exit(3);
    }
    const applied = await prune({ ...base, apply: true, allow: verdict });
    const touched = [...(applied.trees?.removed || []).map((entry) => entry.path), ...((applied.ledger?.applied?.dropped || 0) > 0 ? ["ledger"] : [])];
    if (touched.length) {
      const spent = spendAllow({ file: allowFile, doc: read.doc, now, paths: (applied.trees?.removed || []).map((entry) => entry.path) });
      if (!spent.ok) process.stderr.write(`worktree-prune: ${spent.error}\n`);
      else process.stderr.write(`allow spent at ${spent.usedAt}: one grant is one apply\n`);
    }
    print(applied, opts, logLines, verdict, allowFile);
    if (!applied.ok) process.exitCode = 1;
    return;
  }

  const result = await prune({ ...base, apply: false, allow: null });
  print(result, opts, logLines, null, allowFile);
  if (!result.ok) process.exitCode = 1;
}

/** The one printer, so a dry run and an apply cannot drift in what they say. */
function print(result, opts, logLines, verdict, allowFile) {
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  const head = result.dryRun ? "DRY RUN (nothing written, nothing removed)" : "APPLIED";
  process.stdout.write(`${head} ${result.repo}\n`);
  process.stdout.write(`state ${result.stateDir}; rows ${result.rows.total} (open ${result.rows.open}, done ${result.rows.done}); jobs ${result.jobs.total} (live ${result.jobs.live}); panel ${result.panel.read ? "read" : `not read (${result.panel.error})`}\n`);
  // THE GATE'S OWN LINE, BEFORE ANYTHING ELSE A READER MIGHT ACT ON: whether a grant exists, whose it is, and what it
  // names. A dry run that lists 129 due trees and says nothing about the gate is how 114 of them went.
  process.stdout.write(`${allowLine(verdict || (result.allow ? { ok: result.allow.ok, why: result.allow.why } : null), allowFile)}\n`);
  if (result.trees) {
    process.stdout.write(`trees: ${result.trees.counts.seen} registered under .worktrees, ${result.trees.counts.unregistered} unregistered, ${result.trees.counts.reap} ${result.dryRun ? "would be reaped" : "due"}, ${result.trees.counts.keep} kept\n`);
    for (const line of projectLines({ ...result.trees, panel: result.panel.state })) process.stdout.write(`${line}\n`);
    if (!result.dryRun) {
      process.stdout.write(`reaped ${result.trees.removed.length}; refused ${result.trees.refused.length}; branch refs left in place by design\n`);
    }
  }
  if (result.ledger && result.ledger.ok) {
    process.stdout.write(`${ledgerCensus(result.counts)}\n`);
  }
  for (const line of logLines) process.stdout.write(`${line}\n`);
  // The two refusals the brief names are printed in full, whatever the count: a live run and an open row are the gates a
  // reader checks by eye, and burying them among 500 age keeps is how a sweep gets trusted for the wrong reason.
  for (const entry of result.trees?.kept || []) {
    if (/live run holds it|open queue row/.test(entry.why)) process.stdout.write(`KEEP ${entry.path} | ${entry.why}\n`);
  }
  const samples = (result.ledger?.due || []).slice(0, 12);
  for (const entry of samples) process.stdout.write(`DROP ${entry.key} | ${entry.subject || ""} | ${entry.why}\n`);
  if ((result.ledger?.due || []).length > samples.length) process.stdout.write(`... and ${result.ledger.due.length - samples.length} more ledger entries due\n`);
  for (const entry of result.trees?.refused || []) process.stdout.write(`REFUSED ${entry.path} | ${entry.why}\n`);
  for (const entry of result.trees?.unregistered || []) process.stdout.write(`UNREG ${entry.path} | ${entry.why}\n`);
  for (const key of verdict?.refusedKeys || []) process.stdout.write(`LEDGER KEPT ${key} | the grant does not name it\n`);
  if (!result.ok && result.dryRun) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(`worktree-prune: ${String((error && error.stack) || error)}\n`);
    process.exit(1);
  });
}
