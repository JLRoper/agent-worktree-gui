#!/usr/bin/env node
// THE NAMED BACKFILL STEP for the branch-kind record: the trees cut before the assistant's SPAWN path wrote one.
//
// Nothing runs this at boot and nothing calls it from the panel. It is a step the reader asks for, by name, and it is a
// DRY RUN until told otherwise:
//
//     node tools/backfill-branch-kinds.mjs            # what it would write, and how many trees it leaves alone
//     node tools/backfill-branch-kinds.mjs --apply    # write it, through the panel's own writer
//
// WHAT IT TOUCHES, and what it refuses to touch:
//
//   * only a tree an assistant SPAWN cut (a job whose `origin.kind` is `assistant-spawn`), never a hand-cut tree, never
//     a turnover container, never a tree the reader is working in now;
//   * only a record with NO kind. A record that already says `kind` is left exactly as it is, whatever wrote it;
//   * it writes the DERIVED kind and says so: `statedKind: null` (no row ever said a word here - inventing one is
//     what this whole rule exists to prevent), `inferredKind` the derivation's answer, and `by` naming the backfill,
//     so a later reader can tell a backfilled record from a cut's;
//   * a tree with no parent branch (a cut from a detached HEAD) is NOT written: `rememberParent` needs a parent, and a
//     record with a made-up one would be worse than the blank it replaces. Those are counted and named instead.
//
// The write goes through lib/jobs.js `rememberParent`, the same writer both cut paths use: this file is a caller, not a
// second writer of the book.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Jobs } from "../lib/jobs.js";
import { planCut } from "../lib/branch-kind.js";
import { resolveConfigPath, statePaths } from "../lib/paths.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apply = process.argv.includes("--apply");
const show = Math.max(1, Number((process.argv.find((a) => a.startsWith("--show=")) || "--show=10").split("=")[1]) || 10);

const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

const cfgPath = resolveConfigPath({ here: ROOT });
let config = {};
if (existsSync(cfgPath)) {
  try {
    config = JSON.parse(readFileSync(cfgPath, "utf8"));
  } catch {
    config = {};
  }
}
const paths = statePaths(config);
const jobs = new Jobs({ config: { ...config, jobsFile: paths.jobsFile, branchParentsFile: paths.branchParentsFile }, onEvent: () => {}, onLog: () => {} });

const rows = [];
const seen = new Set();
for (const job of jobs.jobs.values()) {
  if (String(job.origin?.kind || "") !== "assistant-spawn") continue;
  const tree = String(job.worktreePath || job.cwd || "").trim();
  const branch = String(job.branch || "").trim();
  if (!tree || !branch) continue;
  const key = `${norm(tree)}|${branch}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const rec = jobs.treeKindFor({ tree, branch });
  if (rec && rec.kind) continue;
  const parent = String(rec?.parent || job.origin?.fromRef || job.parent || "").trim();
  const plan = planCut({ project: job.origin?.project || job.project || "", parent, mainBranch: job.mainBranch || null, brief: String(job.prompt || "") });
  rows.push({ tree, branch, parent, plan, recorded: Boolean(rec) });
}

const withParent = rows.filter((r) => r.parent);
const orphan = rows.filter((r) => !r.parent);

console.log(`branch-parents book: ${paths.branchParentsFile}`);
console.log(`assistant-spawned trees with no kind: ${rows.length} (${withParent.length} can be recorded, ${orphan.length} have no parent branch)`);
for (const r of withParent.slice(0, show)) {
  console.log(`  ${r.recorded ? "record without a kind" : "no record at all"}: ${r.branch} -> parent ${r.parent} | ${r.plan.kind} (${r.plan.stated ? "stated" : "derived"})`);
}
for (const r of orphan.slice(0, show)) {
  console.log(`  no parent branch, left blank: ${r.branch}`);
}
if (!rows.length) {
  console.log("nothing to backfill: every assistant-spawned tree in this book already says what it is");
  process.exit(0);
}
if (!apply) {
  console.log("this was a DRY RUN - nothing was written. Re-run with --apply to record these through lib/jobs.js rememberParent.");
  process.exit(0);
}

let wrote = 0;
for (const r of withParent) {
  await jobs.rememberParent(r.tree, r.branch, r.parent, {
    kind: r.plan.kind,
    // NOTHING WAS STATED: this is a derivation, and the record says so rather than lending it a row's authority.
    statedKind: null,
    inferredKind: r.plan.kind,
    localOnly: Boolean(r.plan.localOnly),
    by: "the branch-kind backfill (derived from the SPAWN's own brief)",
  });
  wrote += 1;
}
console.log(`wrote ${wrote} record${wrote === 1 ? "" : "s"}; left ${orphan.length} tree${orphan.length === 1 ? "" : "s"} blank for want of a parent branch`);
