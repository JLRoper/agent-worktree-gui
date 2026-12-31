#!/usr/bin/env node
// tools/sweep-landed-branches.mjs - the PRESS that retires a treeless LOCAL branch whose work has landed (row 1710).
//
// THE DEFECT. 119 local branches in this repo on 2026-12-31, 53 standing in a worktree, 66 with no tree at all, and
// every one of those 66 local-only. Nothing retires them: the orphan fold (public/core/orphan-containers.js) keeps any
// local head by its `local` fact, monotone, so a branch that lands and loses its tree is kept for ever; the registry
// prune (lib/turnover-prune.js) only drops a name that resolves NOWHERE; and the chart's death test cannot drop them
// because `merge-base --is-ancestor` answers "unmerged" for every squash landing - GitHub re-creates the commit, so the
// branch's own shas never appear on main.
//
// THE ONE FACT THAT SURVIVES A SQUASH. The files a branch touched, compared byte for byte with the base. That is the
// fact lib/turnover-prune.js already knew how to measure for remote-only orphans, and `sweepFate` is its rule for a
// treeless local branch. This tool is the press: a DRY RUN that prints every branch with the proof for each, and an
// `--apply --plan <file>` that removes ONLY the pile-1 rows that plan lists, re-measured at press time.
//
// WHAT IT NEVER DOES.
//   - it never deletes a branch on a clock, at a landing, or on its own: the dry run is a read, and a press must name
//     the plan file the dry run wrote;
//   - it never deletes a branch a worktree stands on, a live run holds, or whose tree is dirty (the tree fact comes
//     first whatever any pile says);
//   - it never deletes salvage/, keep/ (the only copy of that work) or backup/ (the reader named it in neither half,
//     so it is listed on its own line as awaiting his decision);
//   - it never deletes a cleanup/* branch on this press: it prints the carriage proof, and a cleanup row is removed only
//     by a press that names it (`--apply --plan <file> --include cleanup`);
//   - it never pushes, never deletes a remote ref, never touches the registry, and never removes a worktree.
//
// WHY A PLAN FILE AND NOT JUST A SECOND FLAG. The plan pins each branch's TIP. A branch whose tip moved between the
// dry run and the press is a different branch - somebody committed to it - so `--apply` re-measures it, refuses a moved
// tip, and refuses anything whose fate is no longer pile 1. A name alone is not a proof of anything.
//
//   node tools/sweep-landed-branches.mjs                       # DRY RUN: the plan, nothing removed
//   node tools/sweep-landed-branches.mjs --json <plan.json>    # the same, plus the audit a press can name
//   node tools/sweep-landed-branches.mjs --apply --plan <plan.json>   # remove exactly the pile-1 rows it lists
//   node tools/sweep-landed-branches.mjs --apply --plan <plan.json> --include cleanup   # and the proved cleanup rows
//
//   --repo <path>      the checkout to sweep (default: this tool's own repo root)
//   --project <name>   the project name the report prints (default: the repo folder's name)
//   --base <ref>       the line "landed" is measured against (default origin/main)
//   --json <path>      write the audit (the dry run's plan) - the file `--apply` must name
//   --apply            remove the plan's pile-1 rows; asks for --plan
//   --plan <path>      the audit JSON a dry run wrote
//   --include <class>  `cleanup` also removes cleanup rows whose carriage this press PROVES; `sweep` (default) is pile 1
//   --no-dirty         skip the `git status` read of the trees (a tree already keeps its branch; this is the extra fact)
//   --panel <url>      read live runs from the panel's /api/jobs (the panel's own ports answer without a token)
//   --live <tree>      a tree a live run holds (repeatable; for a fixture or a panel that is not running)
//   --limit <n>        how many local heads to read (default 400)
//   --quiet            print the counts and the removal set only (the lines are still in --json)
//   --help             this text
//
// EVERY LINE IT PRINTS IS THE PROOF. A branch is named with its ahead count, its last commit's subject and date, and
// the byte-identity verdict that decided it - so the reader can disagree with the rule on evidence, not on trust.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  SWEEP_AWAITING,
  SWEEP_KEPT,
  SWEEP_PILE_1,
  SWEEP_PILE_2,
  readBranchContent,
  readSweepFacts,
  sweepCounts,
  sweepFate,
} from "../lib/turnover-prune.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const USAGE = `sweep-landed-branches - print (and then, on a named plan, remove) the treeless local branches whose work landed

  node tools/sweep-landed-branches.mjs [options]                      # DRY RUN: the plan, nothing removed
  node tools/sweep-landed-branches.mjs --json <plan>                  # the same, plus the audit a press can name
  node tools/sweep-landed-branches.mjs --apply --plan <plan>          # remove the pile-1 rows that plan lists

  --repo <path>      the checkout to sweep (default: this tool's repo root)
  --project <name>   the project name the report prints (default: the repo folder's name)
  --base <ref>       the line "landed" is measured against (default origin/main)
  --json <path>      write the audit (the dry run's plan) - the file --apply must name
  --apply            remove the plan's pile-1 rows; asks for --plan
  --plan <path>      the audit JSON a dry run wrote
  --include <class>  "cleanup" also removes cleanup rows whose carriage this press PROVES (default: sweep only)
  --no-dirty         skip the git status read of the trees
  --panel <url>      read live runs from the panel's /api/jobs
  --live <tree>      a tree a live run holds (repeatable)
  --limit <n>        how many local heads to read (default 400)
  --quiet            counts and the removal set only
  --help             this text

A dry run writes nothing unless --json names a file. An apply removes LOCAL refs only, one at a time, and re-measures
every row before it acts: a branch whose tip moved, or whose files no longer match the base, is refused and named.`;

function parseArgs(argv) {
  const out = { repo: ROOT, project: "", base: "origin/main", json: "", apply: false, plan: "", include: [], dirty: true, panel: "", live: [], limit: 400, quiet: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const one = String(argv[i]);
    const next = () => {
      i += 1;
      return String(argv[i] ?? "");
    };
    if (one === "--help" || one === "-h") out.help = true;
    else if (one === "--repo") out.repo = next();
    else if (one === "--project") out.project = next();
    else if (one === "--base") out.base = next();
    else if (one === "--json") out.json = next();
    else if (one === "--apply") out.apply = true;
    else if (one === "--plan") out.plan = next();
    else if (one === "--include") out.include.push(next().trim().toLowerCase());
    else if (one === "--no-dirty") out.dirty = false;
    else if (one === "--panel") out.panel = next();
    else if (one === "--live") out.live.push(next());
    else if (one === "--limit") out.limit = Math.max(1, Number(next()) || 400);
    else if (one === "--quiet") out.quiet = true;
    else throw new Error(`sweep-landed-branches: unknown option ${one}`);
  }
  return out;
}

/** The panel's reader shape: `(dir, args, timeout)` -> `{ ok, out, err }`. Async on purpose: the fleet read batches
 *  eight branches at a time, and a synchronous spawn would make that batching a lie. Never throws on a git exit: a
 *  refusal is an answer, and the rule reads it as an unread field rather than as a zero. */
function gitIn(dir, args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", dir, ...args],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) resolve({ ok: false, out: String(stdout || ""), err: String(stderr || err.message || "git did not answer") });
        else resolve({ ok: true, out: String(stdout || ""), err: "" });
      },
    );
  });
}

/** One bounded read where the caller needs the answer before it can go on (the base's sha, the repo check). */
function gitNow(dir, args, timeout = 20000) {
  try {
    const out = execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    return { ok: true, out: String(out || ""), err: "" };
  } catch (err) {
    return { ok: false, out: String((err && err.stdout) || ""), err: String((err && (err.stderr || err.message)) || "git did not answer") };
  }
}

function fromGit(args = [], { dir = ROOT } = {}) {
  const read = gitNow(dir, args, 30000);
  if (!read.ok) throw new Error(`git ${args.join(" ")} failed in ${dir}: ${read.err.trim()}`);
  return String(read.out || "").trim();
}

const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const short = (sha) => String(sha || "").trim().slice(0, 12);
const plural = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;
const line = (text = "") => process.stdout.write(`${text}\n`);

/** The live trees the panel's own run cards hold, read with one bounded request. Anything it cannot read answers none,
 *  and the dry run says so: a TREELESS branch has no tree for a run to hold, so this can only ADD keeps. */
async function liveTreesFromPanel(url) {
  const base = String(url || "").trim().replace(/\/+$/, "");
  if (!base) return { trees: [], why: "no panel was named" };
  try {
    const res = await fetch(`${base}/api/jobs`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { trees: [], why: `the panel answered HTTP ${res.status}` };
    const body = await res.json();
    const jobs = Array.isArray(body?.jobs) ? body.jobs : [];
    const trees = [];
    for (const job of jobs) {
      const status = String(job?.status || "").trim().toLowerCase();
      if (status === "done" || status === "failed" || status === "cancelled" || status === "canceled") continue;
      // THE TREE A RUN HOLDS IS ITS `cwd` on this panel's cards; `worktree` is the WORKSPACE's label, not a path.
      const tree = String(job?.cwd || job?.dir || job?.tree?.path || "").trim();
      if (tree) trees.push(tree);
    }
    return { trees, why: `${plural(trees.length, "live run", "live runs")} read from ${base}` };
  } catch (err) {
    return { trees: [], why: `the panel could not be read (${String((err && err.message) || err).slice(0, 120)})` };
  }
}

function printCounts(counts) {
  line(
    `  total ${counts.total}: pile 1 ${counts.pile1} + pile 2 ${counts.pile2} + kept ${counts.kept} + awaiting ${counts.awaiting}` +
      ` = ${counts.pile1 + counts.pile2 + counts.kept + counts.awaiting}`,
  );
  line(`  treeless ${counts.treeless} (the branches this sweep exists for), of which deletable now ${counts.deletable}`);
  if (counts.cleanupProved) line(`  cleanup rows whose carriage is proved: ${counts.cleanupProved} (a press that names them removes them)`);
  const reasons = Object.entries(counts.byReason || {}).sort((a, b) => b[1] - a[1]);
  line(`  by reason: ${reasons.map(([reason, n]) => `${reason} ${n}`).join(", ")}`);
}

/** The plan's rows, one fate each: deletable first, then the reader's keeps, then the awaiting line. */
function planRows(facts = []) {
  return (Array.isArray(facts) ? facts : [])
    .filter((f) => f && f.branch)
    .map((f) => {
      const fate = f.fate && f.fate.pile ? f.fate : sweepFate(f);
      return {
        branch: f.branch,
        tip: f.tip || "",
        pile: fate.pile,
        reason: fate.reason,
        deletable: fate.deletable || null,
        why: fate.why,
        ahead: f.ahead,
        identical: f.identical,
        files: f.files,
        differing: f.differing,
        lastSubject: f.lastSubject || "",
        lastDate: f.lastDate || "",
        tree: Boolean(f.tree),
        run: Boolean(f.run),
        dirty: Boolean(f.dirty),
        target: f.target || "",
        targetCarries: f.targetCarries === true,
      };
    });
}

function printPlan({ facts, counts, base, rows, quiet }) {
  const byPile = (pile) => rows.filter((r) => r.pile === pile);
  const section = (title, list) => {
    if (!list.length) return;
    line("");
    line(`${title} (${list.length})`);
    for (const row of list) line(`  ${row.branch}: ${row.why}`);
  };
  line("");
  line(`PILE 1 - landed, safe to delete (${byPile(SWEEP_PILE_1).length})`);
  for (const row of byPile(SWEEP_PILE_1)) line(`  ${row.branch}: ${row.why}`);
  const pile2 = byPile(SWEEP_PILE_2);
  line("");
  line(`PILE 2 - work the base does not have, NOT this sweep's to delete (${pile2.length})`);
  for (const group of ["reader-keep", "only-copy", "unread", "cleanup-proved", "cleanup-unproved"]) {
    const list = pile2.filter((r) => r.reason === group);
    if (!list.length) continue;
    const head =
      group === "reader-keep"
        ? "  salvage/ and keep/ - KEPT, the only copy of that work"
        : group === "only-copy"
          ? "  the only copy of their work - kept"
          : group === "unread"
            ? "  not measured - kept, because an unread branch is not a dead one"
            : group === "cleanup-proved"
              ? "  cleanup/ whose merge target carries its work - deletable on a press that names them"
              : "  cleanup/ whose merge target does NOT carry its work - kept";
    line(head);
    for (const row of list) line(`    ${row.branch}: ${row.why}`);
  }
  section("AWAITING DECISION - backup/, named in neither half of the reader's ruling - kept", byPile(SWEEP_AWAITING));
  const keptRows = byPile(SWEEP_KEPT);
  for (const group of ["run", "dirty", "tree"]) {
    const list = keptRows.filter((r) => r.reason === group);
    if (!list.length) continue;
    const phrase =
      group === "run" ? "a live run holds the tree" : group === "dirty" ? "its tree has uncommitted changes" : "a worktree stands on it";
    line("");
    line(`KEPT BY A FACT - ${phrase} (${list.length})`);
    if (!quiet || group !== "tree") for (const row of list) line(`  ${row.branch}: ${row.why}`);
    else line(`  ${list.length} branches, each named in the --json audit`);
  }
  line("");
  line("COUNTS");
  printCounts(counts);
  line("");
  line(`nothing was removed. To remove pile 1, name this plan: --apply --plan <the .json a dry run wrote> against ${base}.`);
}

/** The dry run's audit. Written only when --json names a file: a sweep that litters the tree it just measured is the
 *  next run's dirty branch. */
function writePlanFile(file, payload) {
  const target = path.resolve(file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return target;
}

/** One removal, re-measured first. Answers `{ removed, why }`; a refusal never deletes and always says what it read. */
async function removeOne({ repo, base, row, timeout = 30000 }) {
  const name = String(row?.branch || "").trim();
  if (!name) return { removed: false, why: "the plan row names no branch" };
  const again = await readBranchContent({ dir: repo, git: gitIn, base, branch: name, timeout });
  if (!again.tip) return { removed: false, why: `${name} does not resolve as a local head now` };
  if (row.tip && again.tip !== row.tip) {
    return { removed: false, why: `${name} moved since the dry run (${short(row.tip)} -> ${short(again.tip)}), so it is a different branch - refused` };
  }
  const fate = sweepFate({ ...again, base });
  const wanted = row.deletable === "cleanup" ? "cleanup" : "sweep";
  if (fate.deletable !== wanted) {
    return { removed: false, why: `${name} is no longer ${wanted === "cleanup" ? "a proved cleanup row" : "pile 1"}: ${fate.why}` };
  }
  const del = await gitIn(repo, ["branch", "-D", "--", name], timeout);
  if (!del.ok) {
    return { removed: false, why: `${name} could not be deleted: ${String(del.err || "").trim().split(/\r?\n/)[0] || "git branch -D did not answer ok"}` };
  }
  // READ IT BACK: the delete's own exit code is not the proof that the ref is gone.
  const still = await gitIn(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], timeout);
  if (still.ok && String(still.out || "").trim()) {
    return { removed: false, why: `${name} still resolves after git branch -D - the ref was not removed` };
  }
  return { removed: true, why: `${name}: removed - ${fate.why}` };
}

async function applyPlan({ repo, base, planFile, include, quiet = false }) {
  const plan = JSON.parse(readFileSync(path.resolve(planFile), "utf8"));
  const problems = [];
  if (norm(plan.repo) !== norm(repo)) problems.push(`the plan was measured on ${plan.repo}, not ${repo}`);
  if (String(plan.base || "").trim() !== String(base).trim()) problems.push(`the plan was measured against ${plan.base}, not ${base}`);
  if (problems.length) {
    line(`sweep-landed-branches: refusing the plan - ${problems.join("; ")}`);
    return 1;
  }
  const rows = (Array.isArray(plan.rows) ? plan.rows : []).filter((r) => r && r.branch);
  const pressed = rows.filter((r) => r.deletable === "sweep" || (r.deletable === "cleanup" && include.includes("cleanup")));
  const held = rows.filter((r) => !pressed.includes(r));
  const baseRead = await gitIn(repo, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`], 20000);
  const nowBase = String(baseRead.out || "").trim();
  if (!baseRead.ok || !nowBase) {
    line(`sweep-landed-branches: refusing the plan - the base ${base} does not resolve in ${repo}, so no row can be re-measured`);
    return 1;
  }
  line(`sweep-landed-branches: applying ${pressed.length} of ${rows.length} rows from ${planFile}`);
  line(`  repo ${repo}`);
  line(`  base ${base} at ${short(nowBase)}${plan.baseSha && plan.baseSha !== nowBase ? ` (the dry run measured ${short(plan.baseSha)}; every row is re-measured now)` : ""}`);
  if (held.length) line(`  held: ${held.length} rows the press does not name (pile 2, kept, awaiting, and cleanup rows without --include cleanup)`);
  let removed = 0;
  let refused = 0;
  for (const row of pressed) {
    const answer = await removeOne({ repo, base, row });
    line(`  ${answer.removed ? "removed" : "REFUSED"} ${answer.why}`);
    if (answer.removed) removed += 1;
    else refused += 1;
  }
  line("");
  line(`sweep-landed-branches: removed ${removed}, refused ${refused}, held ${held.length}.`);
  if (!quiet && held.length) {
    line("  held branches were not touched; the dry run's lines are the proof they stay:");
    for (const row of held) line(`    ${row.branch}: ${row.why}`);
  }
  return refused ? 1 : 0;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    line(String((err && err.message) || err));
    return 2;
  }
  if (args.help) {
    line(USAGE);
    return 0;
  }
  const repo = path.resolve(args.repo);
  const isRepo = gitNow(repo, ["rev-parse", "--git-dir"], 15000);
  if (!isRepo.ok) {
    line(`sweep-landed-branches: ${repo} is not a checkout (${String(isRepo.err || "").trim().split(/\r?\n/)[0] || "git did not answer"})`);
    return 2;
  }
  if (args.apply) {
    if (!args.plan) {
      line("sweep-landed-branches: --apply needs --plan <the audit a dry run wrote>; nothing was removed");
      return 2;
    }
    return applyPlan({ repo, base: args.base, planFile: args.plan, include: args.include, quiet: args.quiet });
  }
  const panel = args.panel ? await liveTreesFromPanel(args.panel) : { trees: [], why: "no panel was named" };
  const liveTrees = [...panel.trees, ...args.live];
  const project = { name: args.project || path.basename(repo), path: repo, remote: "origin" };
  const read = await readSweepFacts({ project, git: gitIn, base: args.base, dirty: args.dirty, liveTrees, limit: args.limit });
  if (read.ok !== true) {
    line(`sweep-landed-branches: the fleet was not read - ${read.why}`);
    line("  an unread checkout is not an empty one, so nothing was measured and nothing can be pressed.");
    return 1;
  }
  const rows = planRows(read.facts);
  const counts = sweepCounts(read.facts);
  const baseSha = fromGit(["rev-parse", "--verify", "--quiet", `${read.base}^{commit}`], { dir: repo });
  const payload = {
    tool: "sweep-landed-branches",
    at: new Date().toISOString(),
    repo,
    project: project.name,
    base: read.base,
    baseSha,
    liveRunTrees: liveTrees,
    liveRunNote: panel.why,
    counts,
    rows,
  };
  line(`sweep-landed-branches: ${repo}`);
  line(`  base ${read.base} at ${short(baseSha)}; ${plural(read.heads.length, "local head", "local heads")} read, ${plural(read.trees.length, "worktree", "worktrees")} listed`);
  line(`  live runs: ${panel.why}${panel.trees.length || args.live.length ? ` (+ ${args.live.length} named by hand)` : ""}`);
  printPlan({ facts: read.facts, counts, base: read.base, rows, quiet: args.quiet });
  if (args.json) {
    const written = writePlanFile(args.json, payload);
    line(`  audit written: ${written}`);
  }
  return 0;
}

const code = await main();
process.exitCode = code;
