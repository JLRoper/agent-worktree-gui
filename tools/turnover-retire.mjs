#!/usr/bin/env node
// tools/turnover-retire.mjs - the first correction of the turnover registry: a DRY RUN that prints the plan, and a
// second run with the plan named that applies exactly it (queue row 1465).
//
// WHY A TOOL AND NOT A PASS. The rule that retires a name (lib/turnover-retire.js) runs in the ref check every project
// pass, but it only ever retires a name whose PROOF is held AND whose window has closed - so on the day the rule lands it
// retires nothing: the 173 names here have release stamps 1 to 15 days old and the window is 30. The reader asked for
// the first correction to be a deliberate act with a receipt, not a boot: this tool prints the whole plan (every name,
// its proof, its clock), writes a backup of the stored list and an audit JSON, and changes nothing until it is run again
// with `--apply --plan <that audit>`.
//
// THE WRITE IS THE STORE'S OWN FILE, ATOMIC AND BACKED UP (docs/state-backups.md): a copy of config.json goes under
// `backups/config.json.<YYYYMMDD-HHMM>` beside it first, the replacement is tmp+rename, and the result is READ BACK from
// the file - the plan's own numbers are never the proof. Only the names the audit lists are removed, and only while
// THIS run's ref read still finds them absent; a name that came back keeps its entry and is reported.
//
// READ IT AGAINST A COPY FIRST. `--config` and `--state` point at whatever files you hand it; the project PATHS still
// resolve to the real checkouts, so a dry run against a copy of the panel's config and state measures the fleet without
// touching a live file. That is the run the row's acceptance asks for, and it is the one the report quotes.
//
// WHAT IT NEVER DOES: it never deletes a branch, never touches a worktree, never changes what a landing records, never
// retires a name whose branch resolves now, never retires a name something hangs under, and never retires a name with
// no landing proof. A name with no clock (no release stamp and no first-absence) is printed and kept - the check starts
// that clock on its next pass, and the name retires thirty days after it.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { projectTurnoverRow, turnoverBranchesOf, turnoverListSignature, validateTurnoverBranches } from "../lib/project-turnover.js";
import { readTurnoverRefs } from "../lib/turnover-prune.js";
import { resolveTurnoverRefs } from "../lib/turnover-ref.js";
import { releaseStamps, withReleaseStamps } from "../lib/turnover-release.js";
import {
  TURNOVER_RETIRE_WINDOW_DAYS,
  planTurnoverRetirement,
  turnoverDependants,
  turnoverRetirementLine,
  withoutTurnoverBranches,
} from "../lib/turnover-retire.js";
import { turnoverLandingProofs } from "../lib/turnover-proofs.js";
import { prIndex } from "../lib/project.js";
import { Hosts } from "../lib/hosts.js";
import { backupFile } from "../lib/state-backup.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const USAGE = `turnover-retire - plan (and then, on a named plan, apply) the retirement of landed turnover names

  node tools/turnover-retire.mjs [options]                    # DRY RUN: print the plan, write the audit, change nothing
  node tools/turnover-retire.mjs --apply --plan <audit.json>   # retire exactly the names that audit lists

  --config <path>     the panel's config.json (default <this checkout>/config.json; a worktree does not carry one)
  --state <dir>       the panel's state folder (default <home>/.wag/state)
  --hosts <path>      the host mapping file (default <state>/hosts.json, seed <this checkout>/hosts.seed.json)
  --project <name>    one project (default: every project that names a turnover branch)
  --window <days>     the retirement window (default ${TURNOVER_RETIRE_WINDOW_DAYS})
  --limit <n>         how many names to print per class (default 10; 0 prints all)
  --apply             write the plan named by --plan
  --plan <path>       the audit JSON a dry run wrote; its names are the plan
  --help              this text

A dry run writes <dir of --config>/backups/turnover-retire.<YYYYMMDD-HHMM>.json: the plan, every kept name with its
reason, the list as it was read, and a signature of it. --apply refuses a file whose list no longer matches that
signature, and refuses any name this run's ref read no longer finds absent.`;

function args(argv) {
  const out = {
    config: path.join(ROOT, "config.json"),
    state: path.join(os.homedir(), ".wag", "state"),
    hosts: "",
    project: "",
    window: TURNOVER_RETIRE_WINDOW_DAYS,
    limit: 10,
    apply: false,
    plan: "",
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const one = argv[i];
    if (one === "--help" || one === "-h") out.help = true;
    else if (one === "--apply") out.apply = true;
    else if (one === "--config") out.config = path.resolve(String(argv[++i] || ""));
    else if (one === "--state") out.state = path.resolve(String(argv[++i] || ""));
    else if (one === "--hosts") out.hosts = path.resolve(String(argv[++i] || ""));
    else if (one === "--project") out.project = String(argv[++i] || "").trim();
    else if (one === "--plan") out.plan = path.resolve(String(argv[++i] || ""));
    else if (one === "--window") out.window = Math.max(1, Math.trunc(Number(argv[++i]) || TURNOVER_RETIRE_WINDOW_DAYS));
    else if (one === "--limit") out.limit = Math.max(0, Math.trunc(Number(argv[++i]) || 0));
    else if (one.startsWith("--")) {
      console.error(`turnover-retire: unknown option ${one}`);
      out.help = true;
    }
  }
  return out;
}

/** The panel's own git reader, in the shape lib/turnover-prune.js and lib/turnover-proofs.js take. */
const git = (repo, argv, timeout = 25000) => {
  try {
    const out = execFileSync("git", ["-C", repo, ...argv], { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    return { ok: true, out: String(out || "").replace(/\r\n/g, "\n").trim() };
  } catch (e) {
    return { ok: false, out: String(e?.stdout || "").trim(), err: String(e?.stderr || e?.message || e).trim() };
  }
};

const readJson = (file, fallback = null) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};

/** A short stamp, never a millisecond epoch (docs/state-backups.md: the provider's filter redacts long digit runs). */
function stampName(base) {
  const dir = path.join(path.dirname(base), "backups");
  mkdirSync(dir, { recursive: true });
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  let file = path.join(dir, `turnover-retire.${stamp}.json`);
  for (let n = 2; existsSync(file); n += 1) file = path.join(dir, `turnover-retire.${stamp}-${n}.json`);
  return file;
}

/** The three books the dependants gate reads, from the state folder this run was pointed at. */
function booksFor(stateDir, projectName) {
  const parentsRaw = readJson(path.join(stateDir, "parents.json"), null);
  const parents = (Array.isArray(parentsRaw?.records) ? parentsRaw.records : []).filter((row) => row && row.project === projectName);
  const treesRaw = readJson(path.join(stateDir, "branch-parents.json"), null);
  const treeParents = [];
  for (const rec of Object.values(treesRaw && typeof treesRaw === "object" ? treesRaw : {})) {
    if (!rec || typeof rec !== "object") continue;
    treeParents.push(rec);
  }
  return { parents, treeParents };
}

async function proofsFor(project, { absent, tips, now, windowDays }) {
  return turnoverLandingProofs({ project, absent, tips, now, windowDays, git, maxContent: Number.MAX_SAFE_INTEGER, requireClock: false });
}

/** One project's whole answer: the ref read, the stamps, the proofs, the plan. Nothing here writes. */
async function planProject(project, { stateDir, windowDays, at, hosts, hostWhy }) {
  const entries = turnoverBranchesOf(project);
  if (!entries.length) return null;
  const tipsBook = readJson(path.join(stateDir, "turnover-tips.json"), null);
  const tips = (tipsBook?.projects && tipsBook.projects[project.name]) || {};
  const refs = await readTurnoverRefs(project, { git });
  if (!refs.ok) return { project, ok: false, why: refs.why, entries };
  const resolution = resolveTurnoverRefs({ entries, heads: refs.heads, remoteBranches: refs.remoteBranches, shas: refs.shas, tips, confirmed: {}, at });
  // THE STAMP IS EARNED FROM THE PANEL'S OWN INDEX, exactly as the check earns it. A host that will not answer is
  // reported, never read as "nothing merged": that is the silent drop this row's first defect was made of.
  let prs = [];
  let prWhy = hostWhy || "";
  if (!prWhy) {
    try {
      const index = await prIndex(project, 1, hosts);
      const seen = new Set();
      for (const list of index?.byRef instanceof Map ? index.byRef.values() : []) {
        for (const pr of Array.isArray(list) ? list : []) {
          const key = String(pr?.number ?? "").trim();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          prs.push(pr);
        }
      }
      if (!prs.length) prWhy = "the pull-request list answered empty - an empty list cannot prove a landing";
    } catch (e) {
      prWhy = `the pull-request list could not be read (${String((e && e.message) || e)})`;
    }
  }
  const unreleased = resolution.absent.filter((row) => !row.releasedAt && !row.releasedPr);
  const stamps = prWhy ? { stamps: [], skipped: unreleased.map((row) => ({ branch: row.branch, why: prWhy })) } : releaseStamps({ absent: unreleased, prs, at });
  const marked = withReleaseStamps({ entries, stamps: stamps.stamps });
  const absentAll = [...resolution.absent, ...resolution.released];
  const proofs = await proofsFor(project, { absent: absentAll, tips, now: at, windowDays });
  const plan = planTurnoverRetirement({
    entries: marked.entries,
    absent: absentAll,
    offered: resolution.offered,
    tips,
    proofs: proofs.proofs,
    dependants: turnoverDependants(booksFor(stateDir, project.name)),
    now: at,
    windowDays,
  });
  return {
    project,
    ok: true,
    entries,
    marked,
    stamps,
    resolution,
    proofs,
    plan,
    prs: prs.length,
    prWhy,
    tips,
  };
}

function printProject(answer, { limit = 10 } = {}) {
  if (!answer) return;
  const name = answer.project.name;
  if (!answer.ok) {
    console.log(`\n${name}: NOT PLANNED - ${answer.why}`);
    return;
  }
  const { plan, stamps, proofs, resolution, marked } = answer;
  const c = plan.classes;
  const show = (rows, say) => (limit > 0 ? rows.slice(0, limit) : rows).forEach(say);
  console.log(`\n${name}: ${answer.entries.length} named, ${resolution.offered.length} resolve now`);
  console.log(`  pull requests    ${answer.prs} read${answer.prWhy ? ` (${answer.prWhy})` : ""}`);
  console.log(`  stamps earned    ${stamps.stamps.length}${stamps.skipped.length ? `, ${stamps.skipped.length} absent name(s) earned none` : ""}`);
  console.log(`  proofs read      ${Object.keys(proofs.proofs || {}).length}${proofs.capped ? `, ${proofs.capped} over the per-pass cap` : ""}`);
  console.log(`  LIVE (offered)   ${c.live}`);
  console.log(`  KEPT             ${plan.kept.length} (${c.inDoubt} with no landing record, ${c.noClock} proved but undated, ${c.held} held by a tree)`);
  console.log(`  TO RETIRE        ${c.plan} (${c.retire} past the window now, ${c.waiting} waiting on it)`);
  if (plan.retired.length) {
    console.log("  past the window:");
    show(plan.retired, (row) => console.log(`    - ${turnoverRetirementLine(row, { project: name })}`));
  }
  if (plan.waiting.length) {
    console.log("  proof held, clock running:");
    show(plan.waiting, (row) =>
      console.log(`    - ${row.branch}: ${row.proof}${row.releasedPr ? ` #${row.releasedPr}` : ""}; eligible ${row.eligibleAt.slice(0, 10)} (${row.clock} clock from ${String(row.clockAt).slice(0, 10)})`),
    );
  }
  if (plan.kept.length) {
    console.log("  kept:");
    show(plan.kept, (row) => console.log(`    - ${row.branch}: ${row.cls} - ${row.why}`));
  }
  if (marked.applied) console.log(`  (the plan's list would stamp ${marked.applied} name(s) as released in the same write)`);
}

/** Apply ONE project's plan: exactly the names the audit lists, only while this run still finds them absent. */
async function applyProject(answer, { wanted, configFile, raw, at }) {
  const name = answer.project.name;
  const drop = new Set((Array.isArray(wanted) ? wanted : []).map((row) => String(row).trim().toLowerCase()).filter(Boolean));
  const absentNow = new Set([...answer.resolution.absent, ...answer.resolution.released].map((row) => String(row.branch).trim().toLowerCase()));
  const present = [...drop].filter((row) => !absentNow.has(row));
  const planned = answer.marked.entries.filter((entry) => drop.has(String(entry.branch).trim().toLowerCase()) && absentNow.has(String(entry.branch).trim().toLowerCase()));
  if (present.length) console.log(`  ${name}: kept ${present.length} listed name(s) whose branch resolves now: ${present.slice(0, 6).join(", ")}${present.length > 6 ? ", ..." : ""}`);
  if (!planned.length) {
    console.log(`  ${name}: nothing to retire (none of the listed names is still absent)`);
    return { changed: 0, kept: present.length };
  }
  const next = withoutTurnoverBranches(answer.marked.entries, planned.map((row) => row.branch));
  const checked = validateTurnoverBranches(next);
  if (checked.error) {
    console.error(`  ${name}: the writer would refuse this list: ${checked.error}`);
    return { changed: 0, refused: checked.error };
  }
  const index = raw.projects.findIndex((p) => p && p.name === name);
  if (index < 0) {
    console.error(`  ${name}: the config file no longer carries this project`);
    return { changed: 0, refused: "no project row" };
  }
  // THE BACKUP IS THE PANEL'S OWN MODULE (lib/state-backup.js): a stamped copy under backups/, refused on a symlink and
  // verified by sha256 against its source, so a copy that did not land is removed rather than counted.
  const backup = backupFile({ file: configFile }).destination;
  // THE WRITE. It is the file the panel reads on its next turnover write; the running panel's in-memory list reaches the
  // same answer on that write, and nothing here claims otherwise.
  raw.projects[index] = projectTurnoverRow(raw.projects[index], name, checked.entries, undefined, undefined);
  const tmp = `${configFile}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`);
  renameSync(tmp, configFile);
  // READ THE FILE BACK: the answer a retirement is claimed on is the store's, never the write's own echo.
  const after = readJson(configFile, null);
  const afterRow = (after?.projects || []).find((p) => p && p.name === name) || null;
  const left = turnoverBranchesOf(afterRow).length;
  console.log(`  ${name}: retired ${planned.length}; the file now carries ${left} entr${left === 1 ? "y" : "ies"} (read back)`);
  for (const row of planned) console.log(`    - ${turnoverRetirementLine(row, { project: name })}`);
  return { changed: planned.length, backup, left, at };
}

async function main() {
  const opts = args(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  if (!existsSync(opts.config)) {
    console.error(`turnover-retire: no config at ${opts.config} - a worktree does not carry config.json, so pass --config <path>`);
    return 2;
  }
  const raw = readJson(opts.config, null);
  if (!raw || !Array.isArray(raw.projects)) {
    console.error(`turnover-retire: ${opts.config} is not a panel config (no projects array)`);
    return 2;
  }
  const at = new Date().toISOString();
  const hostsFile = opts.hosts || path.join(opts.state, "hosts.json");
  let hosts = null;
  let hostWhy = "";
  try {
    hosts = new Hosts({ file: hostsFile, seedFile: path.join(ROOT, "hosts.seed.json"), log: () => {} });
  } catch (e) {
    hostWhy = `the host mapping could not be read (${String((e && e.message) || e)})`;
  }
  const projects = raw.projects.filter((p) => p && (!opts.project || p.name === opts.project));
  if (!projects.length) {
    console.error(`turnover-retire: no project${opts.project ? ` named ${opts.project}` : ""} in ${opts.config}`);
    return 2;
  }
  const audit = opts.apply && opts.plan && existsSync(opts.plan) ? readJson(opts.plan, null) : null;
  if (opts.apply && !audit) {
    console.error(`turnover-retire: --apply needs --plan <the audit JSON a dry run wrote>`);
    return 2;
  }
  console.log(`turnover-retire: ${opts.config}`);
  console.log(`  state            ${opts.state}`);
  console.log(`  window           ${opts.window} days`);
  console.log(`  at               ${at}`);
  if (opts.apply) console.log(`  plan             ${opts.plan} (written ${audit.at || "?"})`);

  // THE PATH IS THE SCAN'S FACT, NOT THE READER'S: config.json names a turnover branch, and the store names where the
  // checkout is (the two files the panel itself keeps apart). A row in neither place is skipped with its reason, and a
  // project that names no turnover branch has nothing to retire and is not even printed.
  const storeRows = readJson(path.join(opts.state, "projects.json"), null);
  const storeByName = new Map(((Array.isArray(storeRows?.projects) ? storeRows.projects : []) || []).map((row) => [row.name, row]));
  const answers = [];
  for (const row of projects) {
    const stored = storeByName.get(row.name) || {};
    const project = { ...row, path: String(row.path || stored.path || "").trim(), mainBranch: row.mainBranch || stored.mainBranch || "main" };
    if (!turnoverBranchesOf(project).length) continue;
    if (!project.path) {
      console.log(`\n${project.name}: NOT PLANNED - neither the config row nor the store names a path, so its refs cannot be read`);
      continue;
    }
    answers.push(await planProject(project, { stateDir: opts.state, windowDays: opts.window, at, hosts, hostWhy }));
  }

  if (!opts.apply) {
    for (const answer of answers) printProject(answer, { limit: opts.limit });
    const totals = { live: 0, kept: 0, plan: 0, retire: 0, waiting: 0, noClock: 0, inDoubt: 0, held: 0, projects: 0, named: 0 };
    for (const answer of answers) {
      if (!answer?.ok) continue;
      totals.projects += 1;
      totals.named += answer.entries.length;
      totals.live += answer.plan.classes.live;
      totals.kept += answer.plan.kept.length;
      totals.plan += answer.plan.classes.plan;
      totals.retire += answer.plan.classes.retire;
      totals.waiting += answer.plan.classes.waiting;
      totals.noClock += answer.plan.classes.noClock;
      totals.inDoubt += answer.plan.classes.inDoubt;
      totals.held += answer.plan.classes.held;
    }
    console.log(`\nTOTAL: ${totals.named} names in ${totals.projects} project(s)`);
    console.log(`  live             ${totals.live}`);
    console.log(`  kept             ${totals.kept} (${totals.inDoubt} no landing record, ${totals.noClock} no clock, ${totals.held} held by a tree)`);
    console.log(`  to retire        ${totals.plan} (${totals.retire} past the window, ${totals.waiting} waiting on it)`);
    // THE AUDIT: the plan, every kept name with its reason, and the list as it was read. It is also the backup of the
    // stored list the row asks for: the entries are copied verbatim, so a reader can restore the file from it.
    const file = stampName(opts.config);
    const body = {
      version: 1,
      at,
      config: opts.config,
      state: opts.state,
      windowDays: opts.window,
      totals,
      projects: answers
        .filter((answer) => answer?.ok)
        .map((answer) => ({
          name: answer.project.name,
          path: answer.project.path,
          entries: answer.entries,
          signature: turnoverListSignature(answer.entries),
          stamped: answer.stamps.stamps.length,
          prs: answer.prs,
          prWhy: answer.prWhy,
          proofs: answer.proofs.proofs,
          classes: answer.plan.classes,
          plan: [...answer.plan.retired, ...answer.plan.waiting].map((row) => ({
            branch: row.branch,
            key: row.key || null,
            proof: row.proof,
            sha: row.sha,
            releasedAt: row.releasedAt || null,
            releasedPr: row.releasedPr || 0,
            clock: row.clock,
            clockAt: row.clockAt,
            eligibleAt: row.eligibleAt,
            pastWindow: answer.plan.retired.some((one) => one.branch === row.branch),
          })),
          kept: answer.plan.kept,
        })),
    };
    writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`);
    console.log(`\n  audit + backup   ${file}`);
    console.log("  wrote            nothing (a dry run; --apply --plan <that file> retires exactly its names)");
    return 0;
  }

  // APPLY: the audit's list, per project, and only while this run still finds the name absent.
  const byName = new Map((audit.projects || []).map((row) => [row.name, row]));
  let changed = 0;
  const applied = [];
  for (const answer of answers) {
    if (!answer?.ok) continue;
    const listed = byName.get(answer.project.name);
    if (!listed) {
      console.log(`\n${answer.project.name}: not in the plan - skipped`);
      continue;
    }
    // THE LIST MUST STILL BE THE LIST THE PLAN READ. A save, a prune or another pass since then is not the plan.
    if (String(listed.signature || "") !== turnoverListSignature(answer.entries)) {
      console.log(`\n${answer.project.name}: REFUSED - the stored list moved since the plan was written (planned ${String(listed.signature || "").split("\n").filter(Boolean).length}, now ${answer.entries.length})`);
      continue;
    }
    const out = await applyProject(answer, {
      wanted: (listed.plan || []).map((row) => row.branch),
      configFile: opts.config,
      raw,
      at,
    });
    changed += out.changed || 0;
    applied.push({ project: answer.project.name, retired: out.changed || 0, backup: out.backup || null, left: out.left ?? null, at: out.at || at });
  }
  console.log(`\nTOTAL: retired ${changed} name(s)`);
  const reread = readJson(opts.config, null);
  const left = (reread?.projects || []).reduce((n, p) => n + turnoverBranchesOf(p).length, 0);
  console.log(`  read back        ${left} turnover name(s) in ${(reread?.projects || []).length} project(s)`);
  // THE APPLIED AUDIT: what was retired, from which plan, behind which backup, and what the file answered afterwards.
  const receipt = stampName(opts.config).replace("turnover-retire.", "turnover-retire-applied.");
  writeFileSync(
    receipt,
    `${JSON.stringify({ version: 1, at, plan: opts.plan, config: opts.config, windowDays: opts.window, retired: changed, projects: applied, readBack: left }, null, 2)}
`,
  );
  console.log(`  audit            ${receipt}`);
  return 0;
}

const code = await main();
process.exitCode = code;
