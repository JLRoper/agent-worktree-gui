#!/usr/bin/env node
// tools/sweep-landed-branches.mjs - the CLI for the sweep of treeless LOCAL branches whose work has landed.
//
// THE DEFECT (queue row 1710). 119 local branches in this repo on 2026-12-31, 53 standing in a worktree, 66 with no tree
// at all, and every one of those 66 local-only. Nothing retires them: the orphan fold (public/core/orphan-containers.js)
// keeps any local head by its `local` fact, monotone, so a branch that lands and loses its tree is kept for ever; the
// registry prune (lib/turnover-prune.js) only drops a name that resolves NOWHERE; and the chart's death test cannot drop
// them because `merge-base --is-ancestor` answers "unmerged" for every squash landing - GitHub re-creates the commit, so
// the branch's own shas never appear on main.
//
// THE ONE FACT THAT SURVIVES A SQUASH. The files a branch touched, compared byte for byte with the base. That is the fact
// `sweepFate` reads (lib/turnover-prune.js), and this tool is one of its two doors: a DRY RUN that prints every branch
// with the proof for each, and an `--apply --plan <file>` that removes ONLY the pile-1 rows that plan lists, re-measured
// at press time.
//
// THE SECOND DOOR IS THE BOARD (queue row 1719). The plan, the printed lines and the apply loop live in
// lib/sweep-landed-branches.js now, and routes/sweep-branches.js plus the project header's press call the same
// functions - so the press on the panel and this command cannot describe a branch differently. This file is the arg
// parsing, the usage text and the printing; nothing about which branch is deletable is decided here.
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
import path from "node:path";

import { SWEEP_TOOL, applySweepPlanFile, readSweepPlan, sweepGitNow } from "../lib/sweep-landed-branches.js";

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

const line = (text = "") => process.stdout.write(`${text}\n`);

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
  const isRepo = sweepGitNow(repo, ["rev-parse", "--git-dir"], 15000);
  if (!isRepo.ok) {
    line(`${SWEEP_TOOL}: ${repo} is not a checkout (${String(isRepo.err || "").trim().split(/\r?\n/)[0] || "git did not answer"})`);
    return 2;
  }
  if (args.apply) {
    if (!args.plan) {
      line(`${SWEEP_TOOL}: --apply needs --plan <the audit a dry run wrote>; nothing was removed`);
      return 2;
    }
    const pressed = await applySweepPlanFile({ repo, base: args.base, planFile: args.plan, include: args.include, quiet: args.quiet });
    for (const one of pressed.lines) line(one);
    return pressed.code;
  }
  const read = await readSweepPlan({
    repo,
    project: args.project,
    base: args.base,
    dirty: args.dirty,
    liveTrees: args.live,
    panel: args.panel,
    limit: args.limit,
    auditFile: args.json,
    quiet: args.quiet,
  });
  for (const one of read.lines) line(one);
  return read.ok ? 0 : 1;
}

const code = await main();
process.exitCode = code;
