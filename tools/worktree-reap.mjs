#!/usr/bin/env node
// tools/worktree-reap.mjs
//
// The BULK reaper: export every worktree whose branch is older than a cutoff, then remove the tree and delete the
// branch. Nothing younger than the cutoff is touched, so a later pass can look at it.
//
// WHY AGE, AND WHY AN EXPORT. This repository lands by SQUASH under `required_linear_history`, so a landed branch is
// never an ancestor of main and its commit patch-ids never equal the squash commit's. `git merge-base --is-ancestor`
// and `git cherry` therefore read almost every landed tree as "keep" (`lib/cleanup-plan.js` rules 7 and 8), and the
// branch count never moves. Landed-ness is not the usable test for these trees; AGE is the test the reader chose, and
// the EXPORT is what makes it safe: the patch folder is the only copy of the work once the tree is gone.
//
//   node tools/worktree-reap.mjs                    the dry run: one line per worktree, counts, nothing written
//   node tools/worktree-reap.mjs --apply            export, remove, delete branches, prune, scrub state records
//   node tools/worktree-reap.mjs --older-than-days 14
//   node tools/worktree-reap.mjs --export-root C:/ProjectDevelopment/worktree-exports/2026-12-18
//   node tools/worktree-reap.mjs --state-dir C:/Users/roper/.wag/state
//   node tools/worktree-reap.mjs --no-prs           skip the merged-PR read; nothing is PROVABLE this run
//   node tools/worktree-reap.mjs --json             the same rows as JSON
//
// THE VERDICTS, in the order they are asked:
//
//   KEEP                 younger than the cutoff (the reader's 14-day rule), OR held by one of the guards below.
//   PROVABLE             at or past the cutoff, and its branch is the head of a MERGED pull request (by branch name,
//                        or by tip sha when the panel renamed the branch after the run finished). The work is on
//                        main through that PR, so no export is written - UNLESS the working copy is dirty, because a
//                        merged PR proves the commits and says nothing about uncommitted or untracked files. A dirty
//                        PROVABLE tree is exported first all the same.
//   EXPORT_THEN_REMOVE   at or past the cutoff with no merged PR to prove it: export first, remove only when the
//                        export is complete.
//
// THE GUARDS, any one of which wins over age: the primary checkout; the repository's own base branch (main); a
// turnover container (`TURNOVER_NAME_RE` from `lib/cleanup-plan.js` - a feature container, never a leaf); a worktree
// git itself records as locked; a tree the panel's job store shows a LIVE run for; and the tree this process is
// standing in. A tree whose branch cannot be read (a detached HEAD) is kept: there is nothing to delete with it.
//
// BRANCH AND TIP ARE RESOLVED AT USE TIME, FROM `git worktree list`, and every line is anchored on the TIP SHA. This
// panel RENAMES a finished run's branch (`20261209_0252_KEY-741984_clarifyParen1612` became
// `wtgui/clarifyParen1612-421234`), so a folder name is not a branch name and a note taken yesterday is not the tip
// today. The path is printed for the reader; the sha is what the report may be trusted on.
//
// THE EXPORT FOLDER SITS OUTSIDE EVERY REPO: `<export-root>/<branch>/` holding
//
//   diff.patch      `git -C <tree> diff <main>`: the tree's whole difference from main, committed or uncommitted
//   untracked.tar   a tar of exactly the files `git status` calls untracked
//   README.md       branch, tip sha, tree path, the commit date the age was measured from, and a count line
//
// A tree whose export FAILS is not removed: the failure is named and the tree stays.
//
// AFTER THE REMOVALS the state directory is grepped for each removed tree's path and thread slug, and the records
// that point at them are cleared, one line per store naming how many records went. The store shapes are listed in
// STATE_STORES below; a store this tool does not know is REPORTED, not rewritten. Every file it rewrites is backed up
// first through `lib/state-backup.js` (`backups/<file>.<YYYYMMDD-HHMM>`).
//
// Nothing here pushes, merges or fetches: it removes local trees and local branches only.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isTurnoverName } from "../lib/cleanup-plan.js";
import { jobTreePath } from "../lib/job-trees.js";
import { resolveLayout } from "../lib/paths.js";
import { backupFile } from "../lib/state-backup.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The reader's cutoff: a branch younger than this is left for a later pass. */
export const DEFAULT_OLDER_THAN_DAYS = 14;

export const VERDICT = Object.freeze({
  PROVABLE: "PROVABLE",
  EXPORT: "EXPORT_THEN_REMOVE",
  KEEP: "KEEP",
});

/** A job whose turn is still holding its tree. `queued` is in the set for the reason lib/worktrees.js gives it. */
export const LIVE_STATUS = new Set(["running", "starting", "waiting", "queued", "pending"]);

const DAY_MS = 24 * 60 * 60 * 1000;
const ZERO_SHA_RE = /^0{40,64}$/;

export const clean = (s) => String(s ?? "").replace(/\r/g, "").trim();
const norm = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const pathKey = (p) => norm(p).toLowerCase();

/** Is `child` the same directory as `parent`, or inside it? Case-insensitive, separator-normalised. */
export function isInsidePath(parent, child) {
  const p = pathKey(parent);
  const c = pathKey(child);
  if (!p || !c) return false;
  return c === p || c.startsWith(`${p}/`);
}

/** One git (or gh, or tar) call with its exit code kept, its raw stdout, and no shell. */
export function makeRunner({ env = process.env, spawn = execFile } = {}) {
  return function run(cwd, args, { timeout = 120_000, command = "git" } = {}) {
    return new Promise((resolve) => {
      const full = command === "git" ? ["-C", cwd, ...args] : args;
      spawn(
        command,
        full,
        {
          cwd: command === "git" ? undefined : cwd,
          encoding: "utf8",
          timeout,
          windowsHide: true,
          maxBuffer: 256 * 1024 * 1024,
          env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
        },
        (error, stdout, stderr) => {
          const raw = String(stdout ?? "");
          const err = clean(stderr || (error && error.message) || "");
          if (error) resolve({ ok: false, code: typeof error.code === "number" ? error.code : 1, out: clean(raw), raw, err });
          else resolve({ ok: true, code: 0, out: clean(raw), raw, err });
        },
      );
    });
  };
}

// ---- reading the repository ---------------------------------------------------------------------------------------

/** Parse `git worktree list --porcelain` into one record per tree. */
export function parseWorktreeList(text) {
  const rows = [];
  for (const block of String(text ?? "").split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).filter(Boolean);
    if (!lines.length) continue;
    const first = lines[0];
    if (!first.startsWith("worktree ")) continue;
    const row = {
      path: norm(first.slice("worktree ".length)),
      head: "",
      branch: null,
      bare: false,
      detached: false,
      locked: false,
      lockReason: "",
      prunable: false,
    };
    for (const line of lines.slice(1)) {
      if (line.startsWith("HEAD ")) row.head = line.slice(5).trim();
      else if (line.startsWith("branch refs/heads/")) row.branch = line.slice("branch refs/heads/".length).trim();
      else if (line === "bare") row.bare = true;
      else if (line === "detached") row.detached = true;
      else if (line === "locked" || line.startsWith("locked ")) {
        row.locked = true;
        row.lockReason = line.slice("locked".length).trim();
      } else if (line === "prunable" || line.startsWith("prunable ")) row.prunable = true;
    }
    if (!row.branch) row.detached = true;
    rows.push(row);
  }
  return rows;
}

/** The owner/repo a GitHub remote URL names, for the merged-PR read. */
export function githubCoordsFromRemote(url) {
  const text = clean(url);
  const ssh = text.match(/^(?:git@|ssh:\/\/git@)([^:/]+)[:/]([^/]+)\/(.+?)(?:\.git)?$/);
  if (ssh) return { host: ssh[1], owner: ssh[2], repo: ssh[3].replace(/\.git$/, "") };
  const http = text.match(/^https?:\/\/([^/]+)\/([^/]+)\/(.+?)(?:\.git)?$/);
  if (http) return { host: http[1], owner: http[2], repo: http[3].replace(/\.git$/, "") };
  return null;
}

/**
 * The merged pull requests, ONE paged read per run. Both indexes are built from the same read: by branch name, and
 * by head sha - the panel renames a finished run's branch, and the tip sha is what survives a rename.
 */
export async function readMergedPrs({ repo, run, timeout = 180_000 } = {}) {
  const remote = await run(repo, ["remote", "get-url", "origin"]);
  if (!remote.ok) return { ok: false, total: 0, byName: new Map(), bySha: new Map(), error: `no origin remote: ${remote.err}` };
  const coords = githubCoordsFromRemote(remote.out);
  if (!coords) return { ok: false, total: 0, byName: new Map(), bySha: new Map(), error: `origin is not a GitHub URL: ${remote.out}` };
  const query = `repos/${coords.owner}/${coords.repo}/pulls?state=closed&per_page=100&sort=updated&direction=desc`;
  const read = await run(repo, ["api", "--paginate", "--method", "GET", query, "--jq", ".[] | select(.merged_at != null) | [(.number|tostring), .head.ref, .head.sha] | @tsv"], {
    command: "gh",
    timeout,
  });
  if (!read.ok) return { ok: false, total: 0, byName: new Map(), bySha: new Map(), error: `gh api failed: ${read.err}` };
  const byName = new Map();
  const bySha = new Map();
  let total = 0;
  for (const line of read.raw.split(/\r?\n/)) {
    const [number, name, sha] = line.split("\t");
    if (!number || !sha) continue;
    total += 1;
    const entry = { number: Number(number), branch: name || "", sha };
    if (entry.branch) {
      const seen = byName.get(entry.branch) || [];
      seen.push(entry);
      byName.set(entry.branch, seen);
    }
    bySha.set(sha, entry);
  }
  return { ok: true, total, byName, bySha, error: null, coords };
}

/** The date a tree's age is measured from: its branch tip's own commit date, never a directory's mtime. */
export async function tipDate({ repo, sha, branch, run } = {}) {
  const rev = sha && !ZERO_SHA_RE.test(sha) ? sha : branch;
  if (!rev) return null;
  const read = await run(repo, ["log", "-1", "--format=%cI", rev]);
  if (!read.ok || !read.out) return null;
  const at = new Date(read.out);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** The tree's working-copy state, as `git status` reports it: the count, and the untracked list to tar. */
export async function workingCopy({ tree, run } = {}) {
  if (!existsSync(tree)) return { ok: false, dirty: null, untracked: [], error: "the tree directory is missing" };
  const status = await run(tree, ["status", "--porcelain"]);
  if (!status.ok) return { ok: false, dirty: null, untracked: [], error: status.err || "git status failed" };
  const lines = status.raw.split(/\r?\n/).filter((l) => l.trim());
  const dirty = lines.length;
  const untracked = lines.filter((l) => l.startsWith("?? ")).map((l) => l.slice(3));
  return { ok: true, dirty, untracked, error: null };
}

// ---- the decision -------------------------------------------------------------------------------------------------

/**
 * Decide one tree. Pure: every fact it judges arrives measured, so a test can put a rule in front of it without
 * building a repository, and the run cannot decide something its own printed line did not contain.
 */
export function verdictFor(row = {}, ctx = {}) {
  const cutoff = Number.isFinite(ctx.olderThanDays) ? ctx.olderThanDays : DEFAULT_OLDER_THAN_DAYS;
  const guard = (why) => ({ verdict: VERDICT.KEEP, why });
  if (!row.branch) return guard("detached HEAD: no branch to delete with it");
  if (pathKey(row.path) === pathKey(ctx.primary)) return guard("primary checkout");
  if (pathKey(row.branch) === pathKey(ctx.defaultBranch || "main")) return guard(`protected branch (${ctx.defaultBranch || "main"})`);
  if (isTurnoverName(row.branch)) return guard("turnover container (TURNOVER_NAME_RE)");
  if (row.locked) return guard(`locked${row.lockReason ? ` (${row.lockReason})` : ""}`);
  if (ctx.liveByTree && ctx.liveByTree.get(pathKey(row.path))) {
    const job = ctx.liveByTree.get(pathKey(row.path));
    return guard(`live run holds it (${job.id || "a run"}, ${job.status})`);
  }
  for (const own of ctx.ownPaths || []) {
    if (isInsidePath(row.path, own) || isInsidePath(own, row.path)) return guard("the tree this run is standing in");
  }
  if (!Number.isFinite(row.ageDays)) return guard("age not measurable (no branch tip date)");
  if (row.ageDays <= cutoff) return guard(`younger than ${cutoff} days (${row.ageDays.toFixed(1)} d)`);
  if (row.proof) return { verdict: VERDICT.PROVABLE, why: `merged PR #${row.proof.number} is its head (${row.proof.via})` };
  return { verdict: VERDICT.EXPORT, why: `older than ${cutoff} days, no merged PR names it` };
}

/**
 * The whole board, measured and decided. `merged` is `{byName, bySha}`; `jobs` is the panel's job list; every tree's
 * branch, tip and date is read HERE, at use time.
 */
export async function measureAll({ repo, run, primary, defaultBranch = "main", merged = null, jobs = [], ownPaths = [], olderThanDays = DEFAULT_OLDER_THAN_DAYS, now = new Date() } = {}) {
  const listed = await run(repo, ["worktree", "list", "--porcelain"]);
  if (!listed.ok) return { ok: false, error: listed.err || "git worktree list failed", rows: [] };
  const trees = parseWorktreeList(listed.raw);
  const liveByTree = new Map();
  for (const job of jobs || []) {
    if (!job || !LIVE_STATUS.has(String(job.status || ""))) continue;
    const tree = jobTreePath(job);
    if (tree) liveByTree.set(pathKey(tree), job);
  }
  const rows = [];
  for (const tree of trees) {
    const date = tree.branch ? await tipDate({ repo, sha: tree.head, branch: tree.branch, run }) : null;
    const ageDays = date ? (now.getTime() - date.getTime()) / DAY_MS : null;
    const proofOf = (name, sha) => {
      if (merged && merged.byName && name && merged.byName.has(name)) {
        const first = merged.byName.get(name)[0];
        return { number: first.number, sha: first.sha, via: "branch name" };
      }
      if (merged && merged.bySha && sha && merged.bySha.has(sha)) {
        const hit = merged.bySha.get(sha);
        return { number: hit.number, sha: hit.sha, via: "tip sha" };
      }
      return null;
    };
    const row = {
      path: tree.path,
      branch: tree.branch,
      sha: tree.head,
      date: date ? date.toISOString() : null,
      ageDays,
      locked: tree.locked,
      detached: tree.detached,
      prunable: tree.prunable,
      dirty: null,
      proof: null,
    };
    row.proof = proofOf(row.branch, row.sha);
    const copy = await workingCopy({ tree: row.path, run });
    row.dirty = copy.ok ? copy.dirty : null;
    row.untracked = copy.ok ? copy.untracked.length : null;
    if (!copy.ok) row.copyError = copy.error;
    const decided = verdictFor(row, { primary, defaultBranch, liveByTree, ownPaths, olderThanDays });
    row.verdict = decided.verdict;
    row.why = decided.why;
    if (row.verdict !== VERDICT.KEEP && !copy.ok) {
      row.verdict = VERDICT.KEEP;
      row.why = `working copy unreadable: ${copy.error}`;
      row.failed = true;
    }
    rows.push(row);
  }
  return { ok: true, error: null, rows, primary, defaultBranch };
}

/** The counts the report quotes, computed here so no reader has to add them up by eye. */
export function countsOf(rows = []) {
  const counts = {
    seen: rows.length,
    provable: 0,
    provable_dirty: 0,
    export_then_remove: 0,
    keep: 0,
    keep_younger: 0,
    keep_protected: 0,
    keep_live: 0,
    keep_primary_or_own: 0,
    keep_other: 0,
  };
  for (const row of rows) {
    if (row.verdict === VERDICT.PROVABLE) {
      counts.provable += 1;
      if (Number(row.dirty) > 0) counts.provable_dirty += 1;
    } else if (row.verdict === VERDICT.EXPORT) counts.export_then_remove += 1;
    else {
      counts.keep += 1;
      const why = String(row.why || "");
      if (/^younger than/.test(why)) counts.keep_younger += 1;
      else if (/primary checkout|standing in/.test(why)) counts.keep_primary_or_own += 1;
      else if (/^live run/.test(why)) counts.keep_live += 1;
      else if (/turnover container|protected branch|^locked/.test(why)) counts.keep_protected += 1;
      else counts.keep_other += 1;
    }
  }
  return counts;
}

/** One line per tree, the shape the dry run prints and the report quotes. The sha is the anchor. */
export function formatRow(row = {}) {
  const verdict = String(row.verdict || "?").padEnd(18);
  const age = Number.isFinite(row.ageDays) ? `${row.ageDays.toFixed(1)}d`.padStart(6) : "     ?";
  const sha = String(row.sha || "").slice(0, 12).padEnd(12);
  const date = String(row.date || "-").slice(0, 19).padEnd(19);
  const copy = row.dirty == null ? "" : row.dirty ? `dirty ${row.dirty}` : "clean";
  return `${verdict} ${age} ${sha} ${date} ${row.branch || "(detached)"} | ${row.path} | ${copy} | ${row.why || ""}`;
}

// ---- the export ---------------------------------------------------------------------------------------------------

/** A branch name as a folder below the export root: slashes make subdirectories, exactly as the branch reads. */
export function exportDirFor(exportRoot, branch) {
  const parts = String(branch || "").split("/").filter(Boolean);
  return path.join(String(exportRoot || ""), ...parts);
}

/**
 * Export one tree BEFORE anything is removed. Returns `{ok:false}` when any part of the capture failed, and the
 * caller then keeps the tree: a partial export is not a copy of anything.
 */
export async function exportTree({ tree, exportRoot, mainRef = "origin/main", run, now = new Date() } = {}) {
  const dir = exportDirFor(exportRoot, tree.branch);
  const result = { ok: false, dir, files: [], changedFiles: 0, insertions: 0, deletions: 0, untrackedFiles: 0, error: null };
  try {
    if (!tree.branch) throw new Error("no branch to name the export folder");
    mkdirSync(dir, { recursive: true });
    mkdirSync(exportRoot, { recursive: true });
  } catch (error) {
    result.error = `could not create ${dir}: ${String((error && error.message) || error)}`;
    return result;
  }

  const diff = await run(tree.path, ["diff", mainRef, "--"]);
  if (!diff.ok) {
    result.error = `git diff ${mainRef} failed in the tree: ${diff.err}`;
    return result;
  }
  const numstat = await run(tree.path, ["diff", "--numstat", mainRef, "--"]);
  if (numstat.ok) {
    for (const line of numstat.raw.split(/\r?\n/)) {
      const [adds, dels, file] = line.split("\t");
      if (!file) continue;
      result.changedFiles += 1;
      if (Number.isFinite(Number(adds))) result.insertions += Number(adds);
      if (Number.isFinite(Number(dels))) result.deletions += Number(dels);
    }
  }

  const untracked = await run(tree.path, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (!untracked.ok) {
    result.error = `git ls-files --others failed in the tree: ${untracked.err}`;
    return result;
  }
  const names = untracked.raw.split("\u0000").filter(Boolean);
  result.untrackedFiles = names.length;

  try {
    writeFileSync(path.join(dir, "diff.patch"), diff.raw, "utf8");
    result.files.push("diff.patch");
  } catch (error) {
    result.error = `could not write diff.patch: ${String((error && error.message) || error)}`;
    return result;
  }

  const listFile = path.join(dir, "untracked.list");
  try {
    writeFileSync(listFile, names.join("\u0000") + (names.length ? "\u0000" : ""), "utf8");
  } catch (error) {
    result.error = `could not write the untracked list: ${String((error && error.message) || error)}`;
    return result;
  }
  const tar = await run(dir, ["-cf", "untracked.tar", "-C", tree.path, "--null", "--files-from", "untracked.list"], { command: "tar" });
  if (!tar.ok) {
    result.error = `tar of the untracked files failed: ${tar.err}`;
    return result;
  }
  try {
    if (!statSync(path.join(dir, "untracked.tar")).size && names.length) throw new Error("the tar is empty");
    result.files.push("untracked.tar");
  } catch (error) {
    result.error = `untracked.tar is not a capture: ${String((error && error.message) || error)}`;
    return result;
  }

  const readme = [
    `# ${tree.branch}`,
    "",
    `- branch: \`${tree.branch}\``,
    `- tip sha: \`${tree.sha}\``,
    `- tree path: \`${tree.path}\``,
    `- commit date: ${tree.date || "unknown"} (the date the age was measured from)`,
    `- exported at: ${now.toISOString()}`,
    `- base the diff was taken against: \`${mainRef}\``,
    "",
    `captured: ${result.changedFiles} changed file(s) in diff.patch (${result.insertions} insertion(s), ${result.deletions} deletion(s)), ${result.untrackedFiles} untracked file(s) in untracked.tar`,
    "",
    "The tree this was taken from was removed after this export was written, so this folder is the only copy of the",
    "work that was in it. To read it back into a fresh tree cut from main:",
    "",
    "```",
    "git apply diff.patch",
    "tar -xf untracked.tar",
    "```",
    "",
  ].join("\n");
  try {
    writeFileSync(path.join(dir, "README.md"), readme, "utf8");
    result.files.push("README.md");
  } catch (error) {
    result.error = `could not write README.md: ${String((error && error.message) || error)}`;
    return result;
  }
  result.ok = true;
  return result;
}

// ---- removal ------------------------------------------------------------------------------------------------------

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const HELD_RE = /permission denied|used by another process|ebusy|eperm|directory not empty|access is denied|resource busy/i;

/** `git worktree remove --force`, retried: Windows holds a directory for a moment after a process lets go of it. */
export async function removeTree({ repo, tree, run, sleep = sleepMs, delays = [0, 2000, 4000] } = {}) {
  let last = null;
  for (const delay of delays) {
    if (delay) await sleep(delay);
    const removed = await run(repo, ["worktree", "remove", "--force", tree.path]);
    if (removed.ok) {
      last = null;
      break;
    }
    last = removed;
    if (!HELD_RE.test(`${removed.err} ${removed.out}`)) break;
  }
  if (last) return { ok: false, stage: "worktree", error: last.err || last.out || "git worktree remove failed" };

  const listed = await run(repo, ["worktree", "list", "--porcelain"]);
  const still = listed.ok ? parseWorktreeList(listed.raw).some((t) => pathKey(t.path) === pathKey(tree.path)) : false;
  if (still || existsSync(tree.path)) {
    return { ok: false, stage: "worktree", error: `git reported success but ${tree.path} is still registered on disk` };
  }

  const deleted = await run(repo, ["branch", "-D", "--", tree.branch]);
  if (!deleted.ok) return { ok: false, stage: "branch", error: deleted.err || deleted.out || `git branch -D ${tree.branch} failed` };
  const check = await run(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${tree.branch}`]);
  if (check.ok) return { ok: false, stage: "branch", error: `branch ${tree.branch} still resolves after -D` };
  return { ok: true, stage: null, error: null };
}

/**
 * `git worktree prune`, guarded: prune drops the admin record of any tree whose directory is GONE, which would erase
 * the only trace of a tree this run KEPT or failed to export. When such a path is in that set the prune is skipped
 * and the reason is named.
 */
export async function guardedPrune({ repo, run, protectedPaths = [] } = {}) {
  const listed = await run(repo, ["worktree", "list", "--porcelain"]);
  if (!listed.ok) return { ok: false, pruned: false, error: listed.err || "git worktree list failed" };
  const missing = parseWorktreeList(listed.raw).filter((t) => !existsSync(t.path));
  const guarded = missing.filter((t) => protectedPaths.some((p) => pathKey(p) === pathKey(t.path)));
  if (guarded.length) {
    return {
      ok: true,
      pruned: false,
      error: null,
      skipped: `prune skipped: it would clear ${guarded.map((t) => t.path).join(", ")}, a tree this run kept or failed`,
    };
  }
  const pruned = await run(repo, ["worktree", "prune"]);
  if (!pruned.ok) return { ok: false, pruned: false, error: pruned.err || "git worktree prune failed" };
  const after = await run(repo, ["worktree", "list", "--porcelain"]);
  const count = after.ok ? parseWorktreeList(after.raw).length : null;
  return { ok: true, pruned: true, error: null, cleared: missing.length, remaining: count };
}

// ---- the state records that point at a removed tree -----------------------------------------------------------------

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
};

/** The style a state file is written in, so a rewrite does not reformat a 14 MB store. Written temp + rename, the
 *  same way the panel writes its own stores: a kill in the middle of a 14 MB write must not truncate the store. */
function writeJsonLike(file, doc, before) {
  const pretty = /\n\s{2}"/.test(String(before || "").slice(0, 400));
  const body = pretty ? `${JSON.stringify(doc, null, 2)}\n` : `${JSON.stringify(doc)}\n`;
  const tmp = `${file}.${process.pid}.reap.tmp`;
  writeFileSync(tmp, body, "utf8");
  renameSync(tmp, file);
}

const namesAny = (values, targets) => values.some((v) => v != null && targets.has(String(v)));

/** The paths, branches and thread slugs one run is scrubbing for, in the one shape every scrubber reads. */
export function makeTargets(removed = []) {
  const paths = new Set();
  const branches = new Set();
  const threads = new Set();
  const all = new Set();
  for (const entry of removed || []) {
    if (!entry) continue;
    if (entry.path) {
      const key = pathKey(entry.path);
      paths.add(key);
      all.add(key);
      all.add(norm(entry.path));
    }
    if (entry.branch) {
      branches.add(entry.branch);
      all.add(entry.branch);
    }
  }
  const addThreads = (list) => {
    for (const thread of list || []) {
      if (!thread) continue;
      threads.add(thread);
      all.add(thread);
    }
  };
  return { paths, branches, threads, all, addThreads };
}

/** A store key carries its subject inside the key: `project::<path>`, `tree:<path>`. Strip the prefix. */
function keyPathOf(value) {
  const low = pathKey(value);
  const at = low.lastIndexOf("::");
  if (at >= 0) return low.slice(at + 2);
  if (low.startsWith("tree:")) return low.slice(5);
  return low;
}

/** Do a record's own identity fields name one of the trees, branches or threads? */
function recordNames(record, targets) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return false;
  const all = targets.all || targets;
  const paths = targets.paths || all;
  const says = (value) => {
    if (typeof value !== "string" || !value) return false;
    if (all.has(value) || all.has(pathKey(value))) return true;
    const bare = keyPathOf(value);
    if (paths.has(bare)) return true;
    // a deliverable's target is a FILE inside the tree, so containment is the test that catches it
    for (const tree of paths) if (isInsidePath(tree, value)) return true;
    return false;
  };
  for (const field of ["path", "tree", "treePath", "worktree", "worktreePath", "cwd", "ownerPath", "dir", "key"]) {
    if (says(record[field])) return true;
  }
  if (typeof record.branch === "string" && targets.branches && targets.branches.has(record.branch)) return true;
  if (typeof record.branch === "string" && all.has(record.branch)) return true;
  if (typeof record.thread === "string" && all.has(record.thread)) return true;
  if (Array.isArray(record.threads) && namesAny(record.threads, all)) return true;
  if (record.threadTrees && typeof record.threadTrees === "object") {
    for (const [key, value] of Object.entries(record.threadTrees)) {
      if (all.has(key)) return true;
      if (recordNames(value, targets)) return true;
      if (typeof value === "string" && all.has(value)) return true;
    }
  }
  if (Array.isArray(record.trees) && record.trees.some((t) => recordNames(t, targets))) return true;
  if (record.cut && typeof record.cut === "object" && recordNames(record.cut, targets)) return true;
  if (Array.isArray(record.runAttempts) && record.runAttempts.some((t) => recordNames(t, targets))) return true;
  return false;
}

/** The thread slugs a record names, gathered BEFORE anything is pruned so they join the target set. */
function threadsIn(record, out) {
  if (!record || typeof record !== "object") return out;
  if (typeof record.thread === "string" && record.thread) out.add(record.thread);
  if (Array.isArray(record.threads)) for (const t of record.threads) if (typeof t === "string") out.add(t);
  if (record.threadTrees && typeof record.threadTrees === "object") for (const k of Object.keys(record.threadTrees)) out.add(k);
  if (record.threadRuns && typeof record.threadRuns === "object") for (const k of Object.keys(record.threadRuns)) out.add(k);
  return out;
}

const pruneArray = (arr, pred) => {
  if (!Array.isArray(arr)) return 0;
  const keep = arr.filter((item) => !pred(item));
  const gone = arr.length - keep.length;
  arr.length = 0;
  arr.push(...keep);
  return gone;
};

const pruneMap = (map, pred) => {
  if (!map || typeof map !== "object") return 0;
  let gone = 0;
  for (const key of Object.keys(map)) {
    if (pred(key, map[key])) {
      delete map[key];
      gone += 1;
    }
  }
  return gone;
};

/**
 * The stores, and the one shape each keeps its records in. A store not listed here is left alone and NAMED in the
 * report: guessing at an unknown shape is how a scrub deletes something nobody asked it to.
 */
export const STATE_STORES = [
  {
    name: "todos.json",
    scrub(doc, targets) {
      return pruneMap(doc && doc.lists, (key, list) => recordNames({ key, ...(list || {}) }, targets));
    },
  },
  {
    name: "tree-names.json",
    scrub(doc, targets) {
      return pruneMap(doc && doc.trees, (key, value) => recordNames({ key, ...(value || {}) }, targets));
    },
  },
  {
    name: "descriptions.json",
    scrub(doc, targets) {
      return pruneMap(doc && doc.trees, (key, value) => recordNames({ key, ...(value || {}) }, targets));
    },
  },
  {
    name: "parents.json",
    scrub(doc, targets) {
      return pruneArray(doc && doc.records, (item) => recordNames(item, targets));
    },
  },
  {
    name: "branch-parents.json",
    scrub(doc, targets) {
      // keyed `tree:<lowercased path>` and `tag:<six hex>`: only the tree keys can name a removed tree
      return pruneMap(doc, (key, value) => targets.paths.has(keyPathOf(key)) || recordNames({ key, ...(value || {}) }, targets));
    },
  },
  {
    name: "tree-cache.json",
    scrub(doc, targets) {
      return pruneArray(doc && doc.trees, (item) => recordNames(item, targets));
    },
  },
  {
    name: "pipeline-records.json",
    scrub(doc, targets) {
      return pruneMap(doc && doc.trees, (key, value) => targets.paths.has(pathKey(key)) || recordNames({ ...(value || {}) }, targets));
    },
  },
  {
    name: "push-guard.json",
    scrub(doc, targets) {
      return pruneMap(doc && doc.trees, (key, value) => targets.paths.has(pathKey(key)) || recordNames({ ...(value || {}) }, targets));
    },
  },
  {
    name: "jobs.json",
    scrub(doc, targets, { removedPaths }) {
      return pruneArray(doc && doc.jobs, (job) => {
        if (!job || LIVE_STATUS.has(String(job.status || ""))) return false;
        return removedPaths.has(pathKey(job.worktreePath)) || removedPaths.has(pathKey(job.cwd)) || removedPaths.has(pathKey(job.ownerPath));
      });
    },
  },
  {
    name: "links.json",
    scrub(doc, targets) {
      return pruneArray(doc && doc.links, (item) => recordNames(item, targets));
    },
  },
  {
    name: "deliverables.json",
    scrub(doc, targets) {
      return pruneArray(doc && doc.entries, (item) => recordNames(item, targets));
    },
  },
  {
    name: "collisions.json",
    scrub(doc, targets) {
      return pruneArray(doc && doc.records, (item) => recordNames(item, targets));
    },
  },
  {
    name: "reviews.json",
    scrub(doc, targets) {
      return pruneArray(doc && doc.entries, (item) => recordNames(item, targets));
    },
  },
  {
    name: "clarify-history.json",
    scrub(doc, targets) {
      return pruneArray(doc && doc.entries, (item) => recordNames(item, targets));
    },
  },
  {
    name: "thread-models.json",
    scrub(doc, targets) {
      return pruneMap(doc, (key) => targets.threads.has(key));
    },
  },
  {
    name: "thread-context.json",
    scrub(doc, targets) {
      return pruneMap(doc, (key) => targets.threads.has(key));
    },
  },
  {
    name: "waves.json",
    scrub(doc, targets) {
      const byInitiative = doc && doc.byInitiative;
      if (!byInitiative || typeof byInitiative !== "object") return 0;
      let gone = 0;
      for (const list of Object.values(byInitiative)) gone += pruneArray(list, (wave) => recordNames(wave, targets));
      return gone;
    },
  },
];

/** A queue row in one of these states is finished; only a finished row can be cleared with its tree. */
export const TERMINAL_ROW_STATES = new Set(["done", "failed", "cancelled", "canceled", "dropped", "closed", "error", "abandoned", "settled"]);

/** How many records in one parsed document still name a target: the scrub's own read-back. */
export function namedCount(doc, targets) {
  let count = 0;
  const walk = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (recordNames(item, targets)) count += 1;
        else walk(item);
      }
    } else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        if (recordNames({ key, ...(item && typeof item === "object" && !Array.isArray(item) ? item : {}) }, targets)) count += 1;
        else if (item && typeof item === "object") walk(item);
      }
    }
  };
  walk(doc);
  return count;
}

/** Every JSON file under the state directory that still has a record naming a removed tree. The scrub's proof. */
export function grepState({ stateDir, targets, skip = ["backups", "logs", "node_modules"] } = {}) {
  const found = [];
  const visit = (dir) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skip.includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (!entry.name.endsWith(".json") || entry.name.includes(".tmp")) continue;
      const doc = readJson(full);
      if (!doc) continue;
      const count = namedCount(doc, targets);
      if (count) found.push({ store: path.relative(stateDir, full).replace(/\\/g, "/"), records: count });
    }
  };
  visit(stateDir);
  return found;
}

/**
 * Grep the state directory for the removed trees' paths and thread slugs, and clear the records that point at them.
 * Returns one entry per store: how many records went, or why it was left alone, plus the read-back that says whether
 * anything still names a removed tree.
 */
export async function scrubState({ stateDir, removed = [], now = new Date(), onLog = () => {} } = {}) {
  const report = { stateDir, stores: [], targets: null, records: 0, leftover: [], error: null };
  if (!stateDir || !existsSync(stateDir)) {
    report.error = `no state directory at ${stateDir || "(none)"}`;
    return report;
  }
  const targets = makeTargets(removed);
  const removedPaths = new Set(removed.map((t) => pathKey(t.path)));
  const files = STATE_STORES.map((s) => ({ ...s, file: path.join(stateDir, s.name) })).filter((s) => existsSync(s.file));
  const queueFiles = [];
  const assistantsDir = path.join(stateDir, "assistants");
  if (existsSync(assistantsDir)) {
    for (const id of readdirSync(assistantsDir)) {
      const file = path.join(assistantsDir, id, "queue.json");
      if (existsSync(file)) queueFiles.push(file);
    }
  }

  // Pass one: every thread slug any store ties to a removed tree, so a thread-keyed record can be found later.
  const collect = (doc) => {
    const walk = (value) => {
      if (Array.isArray(value)) for (const item of value) walk(item);
      else if (value && typeof value === "object") {
        if (recordNames(value, targets)) targets.addThreads([...(threadsIn(value, new Set()) || [])]);
        for (const item of Object.values(value)) walk(item);
      }
    };
    walk(doc);
  };
  for (const store of files) collect(readJson(store.file));
  for (const file of queueFiles) collect(readJson(file));
  report.targets = { paths: [...targets.paths], branches: [...targets.branches], threads: [...targets.threads] };

  // Pass two: prune, one store at a time, backing each file up before it is rewritten.
  const apply = (file, scrub, label) => {
    const before = readFileSync(file, "utf8");
    const doc = JSON.parse(before.replace(/^\uFEFF/, ""));
    const gone = scrub(doc);
    if (!gone) return { store: label, records: 0, changed: false, verified: true };
    backupFile({ file, now });
    writeJsonLike(file, doc, before);
    const after = readJson(file);
    const remaining = after ? namedCount(after, targets) : -1;
    return { store: label, records: gone, changed: true, verified: remaining === 0, remaining };
  };

  for (const store of files) {
    try {
      const out = apply(store.file, (doc) => store.scrub(doc, targets, { removedPaths }), store.name);
      report.stores.push(out);
      if (out.records) onLog(`state: ${store.name} ${out.records} record(s) removed`);
      if (!out.verified) onLog(`state: ${store.name} still names a removed tree after the scrub (${out.remaining} record(s))`);
    } catch (error) {
      report.stores.push({ store: store.name, records: 0, changed: false, error: String((error && error.message) || error) });
      onLog(`state: ${store.name} FAILED: ${String((error && error.message) || error)}`);
    }
  }

  for (const file of queueFiles) {
    const label = path.relative(stateDir, file).replace(/\\/g, "/");
    try {
      const out = apply(
        file,
        (doc) => {
          const rows = doc && Array.isArray(doc.tasks) ? doc.tasks : Array.isArray(doc) ? doc : null;
          if (!rows) return 0;
          return pruneArray(rows, (task) => {
            if (!task || typeof task !== "object") return false;
            if (!TERMINAL_ROW_STATES.has(String(task.state || ""))) return false;
            return recordNames(task, targets);
          });
        },
        label,
      );
      report.stores.push(out);
      if (out.records) onLog(`state: ${label} ${out.records} row(s) removed`);
    } catch (error) {
      report.stores.push({ store: label, records: 0, changed: false, error: String((error && error.message) || error) });
      onLog(`state: ${label} FAILED: ${String((error && error.message) || error)}`);
    }
  }
  report.records = report.stores.reduce((n, s) => n + (s.records || 0), 0);
  report.leftover = grepState({ stateDir, targets });
  for (const hit of report.leftover) onLog(`state: ${hit.store} still names a removed tree (${hit.records} record(s)); shape not known to this tool`);
  return report;
}

// ---- the run -------------------------------------------------------------------------------------------------------

/** Everything the CLI needs, resolved once. */
export function resolveContext({ repo, stateDir = null, exportRoot = null, now = new Date(), cwd = process.cwd() } = {}) {
  const clone = path.resolve(repo || path.join(HERE, ".."));
  let layout = null;
  try {
    layout = resolveLayout({ here: clone });
  } catch {
    layout = null;
  }
  const resolvedState = stateDir || layout?.paths?.stateDir || path.join(os.homedir(), ".wag", "state");
  const configured = (layout?.config?.projects || []).find((p) => p && p.path && path.resolve(p.path) === clone);
  const defaultBranch = configured?.mainBranch || "main";
  const stamp = now.toISOString().slice(0, 10);
  const resolvedExport = exportRoot || path.join("C:/ProjectDevelopment/worktree-exports", stamp);
  return { repo: clone, stateDir: path.resolve(resolvedState), exportRoot: path.resolve(resolvedExport), defaultBranch, now, cwd: path.resolve(cwd) };
}

/** The primary checkout: the first entry `git worktree list` prints, which is the repository's own working tree. */
export async function primaryOf({ repo, run } = {}) {
  const listed = await run(repo, ["worktree", "list", "--porcelain"]);
  if (!listed.ok) return null;
  const trees = parseWorktreeList(listed.raw);
  return trees.length ? trees[0].path : null;
}

export function parseArgs(argv = []) {
  const opts = { apply: false, json: false, prs: true, olderThanDays: DEFAULT_OLDER_THAN_DAYS, repo: null, stateDir: null, exportRoot: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") opts.apply = true;
    else if (arg === "--dry-run") opts.apply = false;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--no-prs") opts.prs = false;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--older-than-days") opts.olderThanDays = Number(argv[(i += 1)]);
    else if (arg === "--repo") opts.repo = argv[(i += 1)];
    else if (arg === "--state-dir") opts.stateDir = argv[(i += 1)];
    else if (arg === "--export-root") opts.exportRoot = argv[(i += 1)];
    else if (arg === "--now") opts.now = new Date(argv[(i += 1)]);
    else if (arg === "--resume-from") opts.resumeFrom = argv[(i += 1)];
    else throw new Error(`unknown option: ${arg}`);
  }
  if (!Number.isFinite(opts.olderThanDays) || opts.olderThanDays < 0) throw new Error("--older-than-days needs a number of days");
  return opts;
}

/** Write the run's own record of what it removed, so a killed run's removals still get their state records cleared. */
export function writeJournal(file, removed = [], now = new Date()) {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ at: now.toISOString(), removed }, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

/** The whole run: measure, decide, (dry run prints) or export, remove, prune, scrub, count. */
export async function reap({
  repo,
  stateDir,
  exportRoot,
  olderThanDays = DEFAULT_OLDER_THAN_DAYS,
  now = new Date(),
  apply = false,
  readPrs = true,
  mergedFixture = null,
  resumeFrom = null,
  cwd = process.cwd(),
  run,
  log = () => {},
} = {}) {
  const primary = await primaryOf({ repo, run });
  if (!primary) return { ok: false, error: `not a git repository: ${repo}` };
  const context = resolveContext({ repo: primary, stateDir, exportRoot, now, cwd });
  const journalFile = path.join(context.exportRoot, "reap-journal.json");

  const jobsDoc = readJson(path.join(context.stateDir, "jobs.json"));
  const jobs = (jobsDoc && Array.isArray(jobsDoc.jobs) && jobsDoc.jobs) || [];
  const merged =
    mergedFixture ||
    (readPrs
      ? await readMergedPrs({ repo: primary, run })
      : { ok: false, total: 0, byName: new Map(), bySha: new Map(), error: "skipped (--no-prs)" });
  if (!merged.ok) log(`prs: ${merged.error} - nothing can be PROVABLE this run`);

  const mainRefCheck = await run(primary, ["rev-parse", "--verify", "--quiet", "origin/main"]);
  const mainRef = mainRefCheck.ok ? "origin/main" : "main";

  const measured = await measureAll({
    repo: primary,
    run,
    primary,
    defaultBranch: context.defaultBranch,
    merged,
    jobs,
    ownPaths: [cwd],
    olderThanDays,
    now,
  });
  if (!measured.ok) return { ok: false, error: measured.error };

  const before = await run(primary, ["branch", "--format=%(refname:short)"]);
  const branchesBefore = before.ok ? before.raw.split(/\r?\n/).filter(Boolean).length : null;

  const result = {
    ok: true,
    dryRun: !apply,
    repo: primary,
    stateDir: context.stateDir,
    exportRoot: context.exportRoot,
    olderThanDays,
    resumed: 0,
    now: now.toISOString(),
    mainRef,
    prs: { ok: merged.ok, total: merged.total, error: merged.error || null },
    rows: measured.rows,
    counts: countsOf(measured.rows),
    exportRootUsed: context.exportRoot,
    exported: [],
    removed: [],
    failures: [],
    kept: [],
    scrub: null,
    prune: null,
    branchesBefore,
    branchesAfter: null,
  };

  for (const row of measured.rows) {
    if (row.verdict === VERDICT.KEEP) result.kept.push({ path: row.path, branch: row.branch, sha: row.sha, why: row.why });
  }

  if (!apply) {
    result.branchesAfter = result.branchesBefore;
    return result;
  }

  // A run that was killed mid-way leaves its removals in this journal (and a caller may hand over a list from a log).
  // Those trees are gone, so their state records still have to be cleared: the scrub runs for the union.
  const prior =
    (readJson(journalFile) && readJson(journalFile).removed) || [];
  const resumed = Array.isArray(prior) ? [...prior] : [];
  if (resumeFrom) {
    const handed = readJson(resumeFrom);
    if (handed && Array.isArray(handed.removed)) resumed.push(...handed.removed);
    else log(`resume: ${resumeFrom} could not be read as {removed:[...]}`);
  }
  if (resumed.length) log(`resume: ${resumed.length} tree(s) from an earlier pass still need their state records cleared`);

  for (const row of measured.rows.filter((r) => r.verdict !== VERDICT.KEEP)) {
    // A merged PR proves the branch's COMMITS are on main; it says nothing about a working copy that still holds
    // uncommitted or untracked files. Those are the only copy of that work, so a dirty PROVABLE tree is exported
    // too - "no export needed" is about the landed commits, and the export is what makes the delete safe.
    const dirtyProof = row.verdict === VERDICT.PROVABLE && Number(row.dirty) > 0;
    if (row.verdict === VERDICT.EXPORT || dirtyProof) {
      const exported = await exportTree({ tree: row, exportRoot: context.exportRoot, mainRef, run, now });
      if (!exported.ok) {
        result.failures.push({ branch: row.branch, sha: row.sha, path: row.path, stage: "export", error: exported.error });
        log(`export FAILED ${row.branch} ${row.sha.slice(0, 12)}: ${exported.error}`);
        continue;
      }
      result.exported.push({
        branch: row.branch,
        sha: row.sha,
        path: row.path,
        dir: exported.dir,
        changedFiles: exported.changedFiles,
        untrackedFiles: exported.untrackedFiles,
        why: dirtyProof ? "dirty working copy on a tree a merged PR proves" : "older than the cutoff, no merged PR",
      });
      log(`exported ${row.branch} ${row.sha.slice(0, 12)} -> ${exported.dir}`);
    }
    const removal = await removeTree({ repo: primary, tree: row, run });
    if (!removal.ok) {
      result.failures.push({ branch: row.branch, sha: row.sha, path: row.path, stage: removal.stage, error: removal.error, exported: row.verdict === VERDICT.EXPORT });
      log(`remove FAILED ${row.branch} ${row.sha.slice(0, 12)} (${removal.stage}): ${removal.error}`);
      continue;
    }
    result.removed.push({ branch: row.branch, sha: row.sha, path: row.path, proof: row.proof ? row.proof.number : null, exported: row.verdict === VERDICT.EXPORT || dirtyProof });
    writeJournal(journalFile, [...resumed, ...result.removed], now);
    log(`removed ${row.branch} ${row.sha.slice(0, 12)} ${row.path}`);
  }

  const protectedPaths = [
    ...result.kept.map((k) => k.path),
    ...result.failures.map((f) => f.path),
  ];
  result.prune = await guardedPrune({ repo: primary, run, protectedPaths });
  if (result.prune.skipped) log(result.prune.skipped);

  result.resumed = resumed.length;
  const scrubSet = [...resumed, ...result.removed];
  result.scrub = await scrubState({ stateDir: context.stateDir, removed: scrubSet, now, onLog: log });

  const after = await run(primary, ["branch", "--format=%(refname:short)"]);
  result.branchesAfter = after.ok ? after.raw.split(/\r?\n/).filter(Boolean).length : null;
  result.ok = result.failures.length === 0;
  return result;
}

// ---- the CLI -------------------------------------------------------------------------------------------------------

function usage() {
  process.stdout.write(`worktree-reap - export and remove worktrees older than a cutoff, then delete their branches

  node tools/worktree-reap.mjs [options]

  --apply                  do it: export, remove, delete branches, prune, scrub state. Default is the dry run.
  --older-than-days <n>    the cutoff (default ${DEFAULT_OLDER_THAN_DAYS})
  --repo <dir>             the repository (default: this checkout)
  --export-root <dir>      where the patch folders go (default C:/ProjectDevelopment/worktree-exports/<today>)
  --state-dir <dir>        the panel state directory (default: resolved from config, else ~/.wag/state)
  --no-prs                 skip the merged-PR read; nothing is PROVABLE this run
  --resume-from <file>     a {removed:[...]} list from an earlier, killed run whose records still need clearing
  --json                   print the run as JSON
`);
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`worktree-reap: ${String((error && error.message) || error)}\n`);
    process.exit(2);
  }
  if (opts.help) {
    usage();
    return;
  }
  const run = makeRunner();
  const result = await reap({
    repo: opts.repo || path.join(HERE, ".."),
    stateDir: opts.stateDir,
    exportRoot: opts.exportRoot,
    olderThanDays: opts.olderThanDays,
    now: opts.now || new Date(),
    apply: opts.apply,
    readPrs: opts.prs,
    resumeFrom: opts.resumeFrom || null,
    run,
    log: (line) => process.stdout.write(`${line}\n`),
  });
  if (!result.ok && result.error) {
    process.stderr.write(`worktree-reap: ${result.error}\n`);
    process.exit(1);
  }
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const head = result.dryRun ? "DRY RUN (nothing written, nothing removed)" : "APPLIED";
    process.stdout.write(`${head} ${result.repo} cutoff ${result.olderThanDays} d, base ${result.mainRef}, export root ${result.exportRoot}\n`);
    for (const row of result.rows) process.stdout.write(`${formatRow(row)}\n`);
    const c = result.counts;
    process.stdout.write(`\ncounts: seen ${c.seen}, PROVABLE ${c.provable} (${c.provable_dirty} with a dirty copy, exported first), EXPORT_THEN_REMOVE ${c.export_then_remove}, KEEP ${c.keep} (younger ${c.keep_younger}, protected ${c.keep_protected}, live ${c.keep_live}, primary/own ${c.keep_primary_or_own}, other ${c.keep_other})\n`);
    if (!result.dryRun) {
      process.stdout.write(`removed ${result.removed.length} tree(s), exported ${result.exported.length}, failed ${result.failures.length}, branches ${result.branchesBefore} -> ${result.branchesAfter}\n`);
      for (const failure of result.failures) process.stdout.write(`FAILED ${failure.branch} ${String(failure.sha).slice(0, 12)} (${failure.stage}): ${failure.error}\n`);
      if (result.prune && result.prune.pruned) process.stdout.write(`pruned ${result.prune.cleared} stale record(s), ${result.prune.remaining} tree(s) remain registered\n`);
      if (result.scrub) process.stdout.write(`state: ${result.scrub.records} record(s) removed across ${result.scrub.stores.filter((s) => s.records).length} store(s) in ${result.scrub.stateDir}\n`);
    }
  }
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(`worktree-reap: ${String((error && error.stack) || error)}\n`);
    process.exit(1);
  });
}
