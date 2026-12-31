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
// A FINISHED RUN LEAVES A GHOST DIRECTORY UNDER `.worktrees`, AND THIS TOOL USED TO LOOK STRAIGHT PAST IT. Every read
// above starts from `git worktree list`, so a directory git no longer registers is not a row at all: the panel
// unregisters a tree when its run settles, Windows refuses `git worktree remove --force` ("not a working tree") and
// `rm -rf` ("Device or resource busy") while a handle still holds it, and the empty directory stays for ever. Measured
// on 2026-12-28: `.worktrees/20261228_0903_ASSISTANT-3_hungToolStall` and `.worktrees/20261228_1008_ASSISTANT-3_watchdogResultWake`
// were both empty, both unknown to git, both unremovable at the moment they were measured. So this file also owns the
// HUSK class: a directory under the repository's own `.worktrees` that is (a) not a path git lists, (b) EMPTY, and
// (c) quiet for HUSK_MAX_AGE_MS. A husk has no branch, no commit and no file, so there is nothing to export and
// nothing to prove: the removal is the whole act.
//
// THE LINE THIS RULE MUST NOT CROSS is the one that separates a husk from somebody's work, and it is drawn by three
// facts, each read at the moment of use, never inferred from a name:
//   - NOT REGISTERED. `git worktree list --porcelain` is asked immediately before the sweep, and a path it lists is
//     left without regard to age or emptiness. If that read fails, NOTHING is collected: a sweep without the
//     registered list cannot tell a husk from a live tree.
//   - EMPTY, re-read at remove time. The scan's count is not trusted: a file written between the scan and the rmdir
//     makes the directory somebody's work, and the row is refused by name. The removal itself is a bare `rmdir`, which
//     cannot take a non-empty directory even under a race.
//   - A REAL DIRECTORY, never a link or junction, and never a dot name (`.board-header-shots` is a person's scratch
//     folder and proves the shape exists in this very directory). A directory named by one of these is reported as
//     left, with its reason.
// A refusal is never silent: the OS's own error code is printed, and so is every process that can be shown to name the
// directory - by its command line, or on POSIX by its working directory. On Windows this account cannot enumerate an
// arbitrary open handle, so when no process names the directory the line says exactly that, rather than claiming the
// directory is free.
//
// Nothing here pushes, merges or fetches: it removes local trees, local husks and local branches only.
import { execFile, execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isTurnoverName } from "../lib/cleanup-plan.js";
import { jobTreePath } from "../lib/job-trees.js";
import { resolveLayout } from "../lib/paths.js";
import { backupFile } from "../lib/state-backup.js";
// The three ends a command can have, and the one line that says which, are lib/worktree-prune.js's (queue row 1706).
// Imported rather than restated: the reaper and the prune read git the same way, and a second copy of the wording is
// how one of them drifts back into calling a command that never started a failed one. Queue row 1734.
import { RUN_STATE, runLine } from "../lib/worktree-prune.js";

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

/**
 * One git (or gh, or tar) call with its exit code kept, its raw stdout, and no shell.
 *
 * THE THREE ENDS (queue row 1734, the shape row 1706 landed for the prune runner). `state` says which end this call
 * had; `code` is a NUMBER only when a process exited; `spawnError` carries the spawn failure's own code (`ENOENT`,
 * `EACCES`) when nothing started, and `signal` names a child that was killed and therefore has no exit code either.
 * `ok` stays the cheap "exited 0" flag every caller already reads. The discriminator is `typeof error.code ===
 * "number"`: a missing binary and a permission refusal arrive as a STRING, and reading that as exit 1 reported a
 * command that NEVER STARTED as a FAILED command with a fabricated status. In this tool the misreading was invisible
 * in the record and printed as "git worktree remove failed" for a git that was not run at all - the export then
 * looked like a failed diff of a real repository, and the tree was kept for a reason nobody could act on.
 *
 * The runner is NOT imported from lib/worktree-prune.js even though `makeRunner` lives there: this one buffers 256MB
 * (an exported tree's whole `git diff main`), the prune's buffers 64MB, and makeRunner takes no cap. One runner for
 * both needs a `maxBuffer` option on the prune's - owed, named in queue row 1734's close.
 */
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
          const exited = error ? (typeof error.code === "number" ? error.code : null) : 0;
          const state = !error ? RUN_STATE.PASSED : exited === null ? RUN_STATE.COULD_NOT_RUN : RUN_STATE.FAILED;
          resolve({
            ok: state === RUN_STATE.PASSED,
            code: exited,
            out: clean(raw),
            raw,
            err,
            state,
            spawnError: state === RUN_STATE.COULD_NOT_RUN && typeof error.code === "string" ? error.code : null,
            signal: error && typeof error.signal === "string" ? error.signal : null,
            label: command === "git" ? `git ${args.join(" ")}` : `${path.basename(String(command))} ${args.join(" ")}`.trim(),
          });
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
  if (!remote.ok) return { ok: false, total: 0, byName: new Map(), bySha: new Map(), error: runLine(remote, { label: "git remote get-url origin" }) };
  const coords = githubCoordsFromRemote(remote.out);
  if (!coords) return { ok: false, total: 0, byName: new Map(), bySha: new Map(), error: `origin is not a GitHub URL: ${remote.out}` };
  const query = `repos/${coords.owner}/${coords.repo}/pulls?state=closed&per_page=100&sort=updated&direction=desc`;
  const read = await run(repo, ["api", "--paginate", "--method", "GET", query, "--jq", ".[] | select(.merged_at != null) | [(.number|tostring), .head.ref, .head.sha] | @tsv"], {
    command: "gh",
    timeout,
  });
  if (!read.ok) return { ok: false, total: 0, byName: new Map(), bySha: new Map(), error: runLine(read, { label: "gh api (the merged pull requests)" }) };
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
  if (!status.ok) return { ok: false, dirty: null, untracked: [], error: runLine(status, { label: "git status --porcelain" }) };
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
  if (!listed.ok) return { ok: false, error: runLine(listed, { label: "git worktree list --porcelain" }), rows: [] };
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
    // A diff that never ran is not a diff that failed: the difference decides whether this tree is kept, so the
    // sentence says which end it had (queue row 1734).
    result.error = runLine(diff, { label: `git diff ${mainRef} in the tree` });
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
    result.error = runLine(untracked, { label: "git ls-files --others in the tree" });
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
    result.error = `tar of the untracked files: ${runLine(tar, { label: "tar of the untracked files" })}`;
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
  if (last) return { ok: false, stage: "worktree", error: runLine(last, { label: "git worktree remove --force" }) };

  const listed = await run(repo, ["worktree", "list", "--porcelain"]);
  const still = listed.ok ? parseWorktreeList(listed.raw).some((t) => pathKey(t.path) === pathKey(tree.path)) : false;
  if (still || existsSync(tree.path)) {
    return { ok: false, stage: "worktree", error: `git reported success but ${tree.path} is still registered on disk` };
  }

  const deleted = await run(repo, ["branch", "-D", "--", tree.branch]);
  if (!deleted.ok) return { ok: false, stage: "branch", error: runLine(deleted, { label: `git branch -D ${tree.branch}` }) };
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
  if (!listed.ok) return { ok: false, pruned: false, error: runLine(listed, { label: "git worktree list --porcelain" }) };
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
  if (!pruned.ok) return { ok: false, pruned: false, error: runLine(pruned, { label: "git worktree prune" }) };
  const after = await run(repo, ["worktree", "list", "--porcelain"]);
  const count = after.ok ? parseWorktreeList(after.raw).length : null;
  return { ok: true, pruned: true, error: null, cleared: missing.length, remaining: count };
}

// ---- the husk class: an EMPTY directory under .worktrees that git does not know ------------------------------------

/** The directory the panel cuts its trees into, relative to the repository. */
export const HUSK_DIR_NAME = ".worktrees";

/**
 * The husk threshold: a directory must have been quiet this long before it can be collected. Three windows have to
 * clear: a CUT (`git worktree add` creates the directory, then populates and registers it inside one call - a window
 * measured in milliseconds, and the directory is empty only inside it), a HOLDER RELEASING a killed run's directory
 * (the handle goes when the process holding it exits - seconds, and the retry below covers 1.5 s of it), and a WRITE
 * into the directory, which moves its mtime. One hour is about 3600 times the cut window and thousands of times the
 * release window, and still collects a husk inside the same working day. Waiting longer costs only disk: a husk is
 * empty, unregistered, and holds nothing anyone can name, so there is no work to lose by being late.
 */
export const HUSK_MAX_AGE_MS = 60 * 60_000;

/** Removal retries: Windows holds a directory for a moment after the process that held it lets go. */
export const HUSK_RETRY_DELAYS_MS = [0, 300, 1200];

/** The registered paths, in the shape a comparison uses. Never inferred from a directory name. */
export function registeredPaths(listText) {
  const set = new Set();
  for (const tree of parseWorktreeList(listText)) set.add(pathKey(tree.path));
  return set;
}

/** One entry under .worktrees, with the facts the husk rule reads. Nothing is decided here. */
export function huskFacts(dir) {
  const row = { dir: norm(dir), name: path.basename(dir), entries: null, mtimeMs: null, link: false, notDirectory: false, readError: null };
  let st = null;
  try {
    st = lstatSync(dir); // never statSync: a junction must not lend another tree's age or entries to this one
  } catch (error) {
    row.readError = String((error && error.message) || error);
    return row;
  }
  row.mtimeMs = st.mtimeMs;
  row.link = st.isSymbolicLink();
  if (!st.isDirectory() || row.link) {
    row.notDirectory = !st.isDirectory();
    return row;
  }
  try {
    row.entries = readdirSync(dir).length;
  } catch (error) {
    row.readError = String((error && error.message) || error);
  }
  return row;
}

/** Every entry under the worktrees directory that could be a tree or a husk. Plain files are counted by nothing. */
export function scanHusks({ worktreesDir, registered = new Set() } = {}) {
  const out = [];
  let entries = [];
  try {
    entries = readdirSync(worktreesDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue; // a file here is never a tree, and never a husk
    const dir = path.join(worktreesDir, entry.name);
    const row = huskFacts(dir);
    row.registered = registered.has(pathKey(dir));
    out.push(row);
  }
  return out;
}

/**
 * The pure selection. An entry is due only when it is a real directory, not a dot name, NOT registered with git, EMPTY,
 * and quiet for the bound. Everything else is returned in `left` with the reason it was left, so a dry run can name
 * what it refuses instead of silently walking past it.
 */
export function selectHusks(rows, { now = Date.now(), maxAgeMs = HUSK_MAX_AGE_MS, ownPaths = [] } = {}) {
  const due = [];
  const left = [];
  const bound = Math.round(maxAgeMs / 60000);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row) continue;
    if (row.readError) {
      left.push({ row, reason: `unreadable (${row.readError})` });
      continue;
    }
    if (row.notDirectory) {
      left.push({ row, reason: "not a directory" });
      continue;
    }
    if (row.link) {
      left.push({ row, reason: "a link or junction, not a directory" });
      continue;
    }
    if (row.name.startsWith(".")) {
      left.push({ row, reason: "a dot name (a person's folder, not a run's tree)" });
      continue;
    }
    if (row.registered) {
      left.push({ row, reason: "registered with git" });
      continue;
    }
    if (row.entries === null) {
      left.push({ row, reason: "entries unreadable" });
      continue;
    }
    if (row.entries > 0) {
      left.push({ row, reason: `holds ${row.entries} ${row.entries === 1 ? "entry" : "entries"}` });
      continue;
    }
    if (!Number.isFinite(row.mtimeMs)) {
      left.push({ row, reason: "no readable mtime" });
      continue;
    }
    if (ownPaths.some((own) => isInsidePath(row.dir, own) || isInsidePath(own, row.dir))) {
      left.push({ row, reason: "the tree this run is standing in" });
      continue;
    }
    if (now - row.mtimeMs < maxAgeMs) {
      left.push({ row, reason: `younger than ${bound} min (quiet for ${Math.round((now - row.mtimeMs) / 60000)} min)` });
      continue;
    }
    due.push({ ...row, quietMin: Math.round((now - row.mtimeMs) / 60000) });
  }
  return { due, left };
}

const PATH_EDGE = new Set(["", "/", "\\", '"', "'", " ", "\t", "\r", "\n", "=", ":", ",", ";", "(", ")", "<", ">", "|", "&"]);

/** Does this text name the directory itself, and not a longer name that merely starts with it? */
export function namesPathIn(text, dir) {
  const hay = norm(text).toLowerCase();
  const needle = pathKey(dir);
  if (!hay || !needle) return false;
  let from = 0;
  while (from <= hay.length) {
    const at = hay.indexOf(needle, from);
    if (at < 0) return false;
    const before = at === 0 ? "" : hay[at - 1];
    const after = hay.slice(at + needle.length, at + needle.length + 1);
    if (PATH_EDGE.has(before) && (after === "" || PATH_EDGE.has(after))) return true;
    from = at + 1;
  }
  return false;
}

/**
 * The processes that can be shown to name a directory: their command line carries it, or their working directory is it
 * (or inside it). Pure, so the refusal line is testable without a real holder. On Windows the working directory is not
 * readable for another process, so only the command line can answer there.
 */
export function holdersOf(dir, rows = []) {
  const out = [];
  const seen = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row) continue;
    const pid = Number(row.pid);
    if (!Number.isInteger(pid) || pid <= 0 || seen.has(pid)) continue;
    const why = [];
    if (namesPathIn(row.commandLine, dir)) why.push("its command line names it");
    if (row.cwd && (pathKey(row.cwd) === pathKey(dir) || isInsidePath(dir, row.cwd))) why.push("its working directory is the tree");
    if (!why.length) continue;
    seen.add(pid);
    out.push({ pid, name: String(row.name || "").trim(), why: why.join(", ") });
  }
  return out;
}

/** Every process this account can name, with its command line and (on POSIX) its working directory. One query. */
export function probeHolders() {
  if (process.platform !== "win32") {
    const rows = [];
    let names = [];
    try {
      names = readdirSync("/proc");
    } catch {
      return rows;
    }
    for (const name of names) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      try {
        const commandLine = readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " ").trim();
        let cwd = "";
        try {
          cwd = realpathSync(`/proc/${pid}/cwd`);
        } catch {
          /* an unreadable cwd is one fewer fact, never a reason to widen the match */
        }
        rows.push({ pid, commandLine, cwd });
      } catch {
        /* the process vanished: it holds nothing now */
      }
    }
    return rows;
  }
  const script = [
    "Get-CimInstance Win32_Process | ForEach-Object {",
    "  [pscustomobject]@{ pid = [int]$_.ProcessId; name = $_.Name; commandLine = $_.CommandLine }",
    "} | ConvertTo-Json -Compress -Depth 3",
  ].join(" ");
  let text = "";
  try {
    text = execFileSync("powershell", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 20_000,
    });
  } catch {
    return [];
  }
  try {
    const parsed = JSON.parse(String(text || "[]").trim() || "[]");
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows.filter((r) => r && r.pid);
  } catch {
    return [];
  }
}

/** One OS error as a reader reads it: the code once, then the message the runtime gave (which usually repeats it). */
function errorLine(error) {
  const code = String((error && error.code) || "error");
  const message = String((error && error.message) || error || "");
  return message.startsWith(code) ? message : `${code}: ${message}`;
}

/**
 * The act for the husk class: an rmdir per due row, retried for a moment for a handle that is letting go. Emptiness is
 * re-read HERE, never trusted from the scan. A refusal carries the OS error and every process that names the
 * directory; nothing is forced, nothing is widened, and a refusal is never silent.
 */
export async function collectHusks(due, { dryRun = false, remove = null, holders = () => [], sleep = sleepMs, delays = HUSK_RETRY_DELAYS_MS } = {}) {
  const removed = [];
  const held = [];
  const refused = [];
  if (dryRun) return { removed, held, refused };
  for (const row of Array.isArray(due) ? due : []) {
    let entries = null;
    try {
      entries = readdirSync(row.dir).length;
    } catch (error) {
      refused.push({ row, why: `entries unreadable at remove time (${String((error && error.message) || error)})`, holders: [] });
      continue;
    }
    if (entries > 0) {
      refused.push({ row, why: `not empty at remove time (${entries} ${entries === 1 ? "entry" : "entries"} appeared since the scan)`, holders: [] });
      continue;
    }
    let last = null;
    for (const delay of delays) {
      if (delay) await sleep(delay);
      try {
        if (remove) await remove(row.dir);
        else rmdirSync(row.dir);
        last = null;
        break;
      } catch (error) {
        last = error;
        if (!HELD_RE.test(`${(error && error.code) || ""} ${(error && error.message) || ""}`)) break;
      }
    }
    if (!last) {
      removed.push(row);
      continue;
    }
    held.push({ row, why: errorLine(last), holders: holders(row.dir) });
  }
  return { removed, held, refused };
}

/**
 * The whole husk sweep: the registered list read at use time, the scan, the selection, the collection, and one line per
 * row that was collected, refused, held or left. A dry run writes nothing and removes nothing, and it cannot report a
 * held directory: nothing short of the rmdir ask tells Windows a handle is on it.
 */
export async function sweepHusks({
  repo,
  worktreesDir = null,
  now = Date.now(),
  apply = false,
  maxAgeMs = HUSK_MAX_AGE_MS,
  ownPaths = [],
  run,
  log = () => {},
  probe = probeHolders,
  remove = null,
  sleep = sleepMs,
} = {}) {
  const dir = path.resolve(String(worktreesDir || path.join(repo, HUSK_DIR_NAME)));
  const out = {
    ok: true,
    error: null,
    dir: norm(dir),
    maxAgeMs,
    dryRun: !apply,
    registered: 0,
    seen: 0,
    due: [],
    left: [],
    removed: [],
    held: [],
    refused: [],
    missing: false,
  };
  if (!isInsidePath(repo, dir) || pathKey(dir) === pathKey(repo)) {
    out.ok = false;
    out.error = `${out.dir} is not a directory inside ${repo}: this sweep collects only this repository's own ${HUSK_DIR_NAME}`;
    return out;
  }
  if (!existsSync(dir)) {
    out.missing = true;
    return out;
  }
  const listed = await run(repo, ["worktree", "list", "--porcelain"]);
  if (!listed.ok) {
    out.ok = false;
    out.error = `${runLine(listed, { label: "git worktree list --porcelain" })}: nothing can be collected without the registered list`;
    return out;
  }
  const registered = registeredPaths(listed.raw);
  out.registered = registered.size;
  const rows = scanHusks({ worktreesDir: dir, registered });
  out.seen = rows.length;
  const picked = selectHusks(rows, { now, maxAgeMs, ownPaths });
  out.due = picked.due;
  out.left = picked.left;
  // A registered tree is never printed by name: it is somebody's live work, and the only fact this sweep has about it
  // is that it is not a candidate. It is counted in the summary instead.
  const namedLeft = out.left.filter((entry) => entry.reason !== "registered with git");
  if (!apply) {
    for (const row of out.due) log(`would remove husk ${row.dir} (quiet for ${row.quietMin} min)`);
    for (const entry of namedLeft) log(`left husk ${entry.row.name}: ${entry.reason}`);
    return out;
  }
  let processRows = null;
  const collected = await collectHusks(out.due, {
    remove,
    // The process list is one query for the whole sweep, taken only when a removal was refused: a run with nothing held
    // never pays for it, and every held row reads the same snapshot of the machine.
    holders: (dir) => {
      if (!processRows) processRows = probe();
      return holdersOf(dir, processRows);
    },
    sleep,
  });
  out.removed = collected.removed;
  out.held = collected.held;
  out.refused = collected.refused;
  for (const row of out.removed) log(`removed husk ${row.dir} (quiet for ${row.quietMin} min)`);
  for (const entry of out.refused) log(`refused husk ${entry.row.dir}: ${entry.why}`);
  for (const entry of out.held) {
    const named = entry.holders.slice(0, 6);
    const more = entry.holders.length > named.length ? ` and ${entry.holders.length - named.length} more` : "";
    const who = named.length
      ? `${named.map((h) => `pid ${h.pid} ${h.name || "(unnamed)"} (${h.why})`).join(", ")}${more}`
      : "no process command line or working directory names it, and the OS still refused the removal";
    log(`held husk ${entry.row.dir}: ${entry.why} - held by: ${who}`);
  }
  for (const entry of namedLeft) log(`left husk ${entry.row.name}: ${entry.reason}`);
  return out;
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
  const opts = {
    apply: false,
    json: false,
    prs: true,
    olderThanDays: DEFAULT_OLDER_THAN_DAYS,
    repo: null,
    stateDir: null,
    exportRoot: null,
    worktreesDir: null,
    husksOnly: false,
    huskOlderThanMin: HUSK_MAX_AGE_MS / 60000,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") opts.apply = true;
    else if (arg === "--dry-run") opts.apply = false;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--no-prs") opts.prs = false;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--husks-only") opts.husksOnly = true;
    else if (arg === "--older-than-days") opts.olderThanDays = Number(argv[(i += 1)]);
    else if (arg === "--husk-older-than-min") opts.huskOlderThanMin = Number(argv[(i += 1)]);
    else if (arg === "--repo") opts.repo = argv[(i += 1)];
    else if (arg === "--state-dir") opts.stateDir = argv[(i += 1)];
    else if (arg === "--export-root") opts.exportRoot = argv[(i += 1)];
    else if (arg === "--worktrees-dir") opts.worktreesDir = argv[(i += 1)];
    else if (arg === "--now") opts.now = new Date(argv[(i += 1)]);
    else if (arg === "--resume-from") opts.resumeFrom = argv[(i += 1)];
    else throw new Error(`unknown option: ${arg}`);
  }
  if (!Number.isFinite(opts.olderThanDays) || opts.olderThanDays < 0) throw new Error("--older-than-days needs a number of days");
  if (!Number.isFinite(opts.huskOlderThanMin) || opts.huskOlderThanMin < 0) throw new Error("--husk-older-than-min needs a number of minutes");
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
  worktreesDir = null,
  husksOnly = false,
  huskMaxAgeMs = HUSK_MAX_AGE_MS,
  run,
  log = () => {},
} = {}) {
  const primary = await primaryOf({ repo, run });
  if (!primary) return { ok: false, error: `not a git repository: ${repo}` };
  const context = resolveContext({ repo: primary, stateDir, exportRoot, now, cwd });
  const journalFile = path.join(context.exportRoot, "reap-journal.json");

  // THE HUSK CLASS ALONE. `--husks-only` reads no PR, exports nothing, removes no tree, deletes no branch and writes no
  // state: it is the sweep, and only the sweep, so a claim about it can be checked without any of the bulk machinery
  // running around it.
  if (husksOnly) {
    const husks = await sweepHusks({ repo: primary, worktreesDir, now: now.getTime(), apply, maxAgeMs: huskMaxAgeMs, ownPaths: [cwd], run, log });
    return {
      ok: husks.ok,
      error: husks.error,
      dryRun: !apply,
      husksOnly: true,
      repo: primary,
      stateDir: context.stateDir,
      exportRoot: context.exportRoot,
      olderThanDays,
      resumed: 0,
      now: now.toISOString(),
      mainRef: null,
      prs: { ok: false, total: 0, error: "skipped (--husks-only)" },
      rows: [],
      counts: countsOf([]),
      exported: [],
      removed: [],
      failures: [],
      kept: [],
      scrub: null,
      prune: null,
      branchesBefore: null,
      branchesAfter: null,
      husks,
    };
  }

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
    husks: null,
  };

  for (const row of measured.rows) {
    if (row.verdict === VERDICT.KEEP) result.kept.push({ path: row.path, branch: row.branch, sha: row.sha, why: row.why });
  }

  // THE HUSK SWEEP RUNS IN BOTH MODES, and before the bulk pass: it reads the directory the trees stand in, so it is
  // measured before this run starts removing things from it. A husk is not a tree, has no branch, and is never a
  // candidate for export: the removal is the whole act.
  result.husks = await sweepHusks({
    repo: primary,
    worktreesDir,
    now: now.getTime(),
    apply,
    maxAgeMs: huskMaxAgeMs,
    ownPaths: [cwd],
    run,
    log,
  });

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
  --husks-only             the husk sweep alone: no PR read, no export, no tree, no branch, no state write
  --husk-older-than-min <n>  how quiet an empty unregistered directory must be to be collected
                           (default ${HUSK_MAX_AGE_MS / 60000})
  --worktrees-dir <dir>    the directory the husk sweep reads (default <repo>/${HUSK_DIR_NAME})
  --repo <dir>             the repository (default: this checkout)
  --export-root <dir>      where the patch folders go (default C:/ProjectDevelopment/worktree-exports/<today>)
  --state-dir <dir>        the panel state directory (default: resolved from config, else ~/.wag/state)
  --no-prs                 skip the merged-PR read; nothing is PROVABLE this run
  --resume-from <file>     a {removed:[...]} list from an earlier, killed run whose records still need clearing
  --json                   print the run as JSON
`);
}

/**
 * One line for the husk stage: what it saw, what it collected, and what it left, grouped by reason. A registered tree
 * is only ever one of these numbers: it is somebody's live work, and this sweep has no other fact about it.
 */
export function huskSummary(result) {
  const h = result && result.husks;
  if (!h) return null;
  if (h.missing) return `husks: no ${HUSK_DIR_NAME} directory at ${h.dir}`;
  if (!h.ok) return `husks: ${h.error}`;
  const reasons = new Map();
  for (const entry of h.left) {
    const base = String(entry.reason).replace(/\s*\(.*\)$/, "");
    reasons.set(base, (reasons.get(base) || 0) + 1);
  }
  const bits = [`seen ${h.seen} director(ies) under ${h.dir}`];
  bits.push(result.dryRun ? `${h.due.length} would be removed` : `${h.due.length} due, ${h.removed.length} removed`);
  if (h.left.length) bits.push(`left ${h.left.length} (${[...reasons].map(([why, n]) => `${n} ${why}`).join(", ")})`);
  if (h.held.length) bits.push(`held ${h.held.length}`);
  if (h.refused.length) bits.push(`refused ${h.refused.length}`);
  return `husks: ${bits.join("; ")}`;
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
  // The per-row lines are buffered: node writes them during the run, and the header and the counts are written after
  // it, so printing them straight through puts the rows above the title. `--json` must not carry a log line at all.
  const logLines = [];
  const result = await reap({
    repo: opts.repo || path.join(HERE, ".."),
    stateDir: opts.stateDir,
    exportRoot: opts.exportRoot,
    olderThanDays: opts.olderThanDays,
    now: opts.now || new Date(),
    apply: opts.apply,
    readPrs: opts.prs,
    resumeFrom: opts.resumeFrom || null,
    worktreesDir: opts.worktreesDir,
    husksOnly: opts.husksOnly,
    huskMaxAgeMs: opts.huskOlderThanMin * 60000,
    run,
    log: (line) => logLines.push(line),
  });
  if (!result.ok && result.error) {
    process.stderr.write(`worktree-reap: ${result.error}\n`);
    process.exit(1);
  }
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    const head = result.dryRun ? "DRY RUN (nothing written, nothing removed)" : "APPLIED";
    if (result.husksOnly) {
      process.stdout.write(`${head} ${result.repo} husks under ${result.husks.dir}, older than ${Math.round(result.husks.maxAgeMs / 60000)} min\n`);
    } else {
      process.stdout.write(`${head} ${result.repo} cutoff ${result.olderThanDays} d, base ${result.mainRef}, export root ${result.exportRoot}\n`);
    }
    for (const row of result.rows) process.stdout.write(`${formatRow(row)}\n`);
    const c = result.counts;
    if (!result.husksOnly) process.stdout.write(`\ncounts: seen ${c.seen}, PROVABLE ${c.provable} (${c.provable_dirty} with a dirty copy, exported first), EXPORT_THEN_REMOVE ${c.export_then_remove}, KEEP ${c.keep} (younger ${c.keep_younger}, protected ${c.keep_protected}, live ${c.keep_live}, primary/own ${c.keep_primary_or_own}, other ${c.keep_other})\n`);
    if (!result.dryRun && !result.husksOnly) {
      process.stdout.write(`removed ${result.removed.length} tree(s), exported ${result.exported.length}, failed ${result.failures.length}, branches ${result.branchesBefore} -> ${result.branchesAfter}\n`);
      for (const failure of result.failures) process.stdout.write(`FAILED ${failure.branch} ${String(failure.sha).slice(0, 12)} (${failure.stage}): ${failure.error}\n`);
      if (result.prune && result.prune.pruned) process.stdout.write(`pruned ${result.prune.cleared} stale record(s), ${result.prune.remaining} tree(s) remain registered\n`);
      if (result.scrub) process.stdout.write(`state: ${result.scrub.records} record(s) removed across ${result.scrub.stores.filter((s) => s.records).length} store(s) in ${result.scrub.stateDir}\n`);
    }
    for (const line of logLines) process.stdout.write(`${line}\n`);
    const husks = huskSummary(result);
    if (husks) process.stdout.write(`${husks}\n`);
  }
  if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(`worktree-reap: ${String((error && error.stack) || error)}\n`);
    process.exit(1);
  });
}
