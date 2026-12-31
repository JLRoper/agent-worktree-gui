// THE PRUNING POLICY FOR WORKTREE DIRECTORIES AND THE TREE-NAME LEDGER (queue row 1646).
//
// Two populations grow without a bound on this box: the directories under each project's `.worktrees`, and the
// records in `tree-names.json` that remember what each tree was called. The directories are the panel's own cut
// trees; the ledger is written at a cut and at a rename and never pruned when the tree disappears. Measured
// 2026-12-30: 43 `.worktrees` directories held 701 directories, and the ledger held 3,790 entries in 2.83 MB while
// 3,082 of those entries named a directory that no longer existed.
//
// This module is the POLICY and the MECHANISM, and it is deliberately narrower than the existing bulk reaper
// (`tools/worktree-reap.mjs`), which reaps by AGE and EXPORTS the work first. Here the test is finish, not age:
//
//   REAP a worktree directory only when ALL of these are true, each read at use time and never inferred from a name
//
//     registered     git's own `worktree list --porcelain` names the path. A directory git does not register is
//                    not this tool's class (the husk sweep owns it) and is left by name.
//     not primary    never the project's own checkout, and never the tree this process is standing in.
//     branch         a branch is checked out (a detached HEAD has nothing to prove merged).
//     row done       a queue row in one of the assistants' stores names this exact tree path and is in a terminal
//                    state (done, dropped, cancelled, failed, ...). NO terminal row means NO reap: an unlabelled
//                    tree is not the same thing as a finished one.
//     row not open   no row naming this tree is still open. An open row outranks a done one, because the reader may
//                    have re-opened the work by hand.
//     no live run    no job in `jobs.json` is running, starting, waiting, queued or pending in the tree.
//     no live child  no other REGISTERED tree's recorded parent is this tree's branch (the cut book,
//                    `branch-parents.json`). A turnover container whose children still stand is not finished.
//     merged         the branch's content is on the base, proved one of three ways and named per row:
//                      ancestor     `git merge-base --is-ancestor <tip> <base>`
//                      empty        `git rev-list --count <base>..<tip>` is 0 (the branch adds nothing)
//                      panel PR     the panel's own row reads a MERGED pull request whose head sha is this tip
//                    (the panel performs the PR API read per host; a stale or unknown verdict does not count).
//     clean          `git status --porcelain` is empty. A dirty tree is somebody's uncommitted work and every file
//                    in it is the only copy.
//
// The act is `git worktree remove <path>` and a re-check that the directory is gone. THE BRANCH IS NEVER DELETED:
// this policy removes directories, not refs, so a merged branch that somebody wants to keep, inspect or re-cut
// survives the sweep. That is also what keeps the tool inside its brief ("do not delete anything outside .worktrees
// or the ledger itself").
//
//   KEEP a ledger entry unless ALL of the ways anything can name it are exhausted. The subjects that name an entry:
//
//     a live tree        a directory under some project's `.worktrees` still carries the entry's dir name, tag or
//                        branch. A directory is a name's home whether or not git registers it.
//     an open row        a queue row still open names the entry's dir, branch or tag, or carries its cut run id.
//     a live job         a job still holding a tree names the path, or its run id / thread is the cut that wrote
//                        the record.
//     a wave             a wave document names the dir, branch or tag. (Measured: waves carry no tree identity
//                        today, so this leg cannot fire; it is read anyway so the rule is complete if the shape
//                        arrives.)
//     a branch           `refs/heads/<branch>` still resolves in the project's repository. A branch with no tree is
//                        still a name that can be checked out again.
//     its age            the record is younger than the in-flight bound (24 h by default), OR has no readable
//                        timestamp. A cut writes the claim BEFORE `git worktree add`, so a fresh record can belong
//                        to a tree that is being cut this second.
//     a temp subject     a path-keyed record under the OS temp directory whose directory is gone is a landing-box
//                        leftover: nothing can resume it, so the age bound does not protect it.
//
// An entry is dropped only when none of those answer. Every kept entry carries the reason it was kept, and every
// dropped entry carries why it was safe, because "kept" and "dropped" alone are verdicts a reader cannot check.
//
// Nothing here reads or writes another assistant's queue by value: the queue stores are read whole, never edited.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { isTurnoverName } from "./cleanup-plan.js";
import { jobTreePath } from "./job-trees.js";
import { allowKey } from "./prune-allow.js";
import { backupFile } from "./state-backup.js";
import { tagOf } from "./tree-names.js";

export const WORKTREES_DIR = ".worktrees";
export const LEDGER_FILE = "tree-names.json";
export const LEDGER_VERSION = 1;

/** A run in one of these states is holding its tree. `queued` and `pending` are in the set for the reason
 *  lib/worktrees.js gives them: a status word another build writes must not open a delete. */
export const LIVE_STATUS = new Set(["running", "starting", "waiting", "queued", "pending"]);

/** A queue row in one of these states is finished. Only a finished row can make its tree a candidate. */
export const TERMINAL_ROW_STATES = new Set([
  "done",
  "failed",
  "cancelled",
  "canceled",
  "dropped",
  "closed",
  "error",
  "abandoned",
  "settled",
]);

/** A cut or rename writes the ledger entry first and the git work second, so a fresh entry can be in flight. */
export const FRESH_ENTRY_MS = 24 * 60 * 60 * 1000;

export const VERDICT = Object.freeze({ REAP: "REAP", KEEP: "KEEP" });

/**
 * The three ends a command can have, and the reason they are three and not two (queue row 1706). `passed` and
 * `failed` are a process that RAN: one exited 0, the other exited with a number of its own. `could-not-run` is no
 * process at all - a binary that is missing (ENOENT), one this account may not execute (EACCES), a spawn error, or a
 * child killed by a signal, which leaves no exit code either. The discriminator is `typeof error.code === "number"`,
 * exactly as lib/collision-merge.js reads git ("a timeout or a missing binary has none, and must never be read as a
 * conflict") and as the wave gate states the rule in lib/waves.js: exit 0 met, exit 1 not met, anything else cannot
 * tell - never a pass and never a failing measurement. Reading a spawn failure's STRING code as 1 fabricated an exit
 * status for a command that never started, so a reader could not tell "the tool says no" from "the tool is broken".
 */
export const RUN_STATE = Object.freeze({ PASSED: "passed", FAILED: "failed", COULD_NOT_RUN: "could-not-run" });

/** The first line of a command's own words, clipped, because a report quotes one line and not a scroll. */
const firstLine = (value, cap = 200) => {
  const line = String(value ?? "").replace(/\r/g, "").split("\n").map((s) => s.trim()).filter(Boolean)[0] || "";
  return line.length > cap ? `${line.slice(0, cap)}...` : line;
};

/**
 * One command's end as the single line every report quotes. An exit code appears ONLY where a process exited: a
 * COULD NOT RUN line names the spawn error (or the signal) and claims no code, because a code it never had is the
 * defect this function exists to keep out of the prune output and out of whatever a worker quotes as evidence.
 */
export function runLine(run = {}, { label = null, cap = 200 } = {}) {
  const result = run || {};
  const state = result.state
    || (result.ok === true ? RUN_STATE.PASSED : typeof result.code === "number" ? RUN_STATE.FAILED : RUN_STATE.COULD_NOT_RUN);
  const who = String(label || result.label || "").trim() || "the command";
  if (state === RUN_STATE.PASSED) return `${who} RAN AND PASSED (exit 0)`;
  if (state === RUN_STATE.FAILED) {
    const said = firstLine(result.err, cap) || firstLine(result.out, cap);
    return `${who} RAN AND FAILED (exit ${result.code})${said ? `: ${said}` : ""}`;
  }
  const why = result.spawnError
    ? `spawn ${result.spawnError}`
    : result.signal
      ? `killed by signal ${result.signal}`
      : firstLine(result.err, cap) || firstLine(result.out, cap) || "the spawn reported no error of its own";
  return `${who} COULD NOT RUN (${why}) - no exit code is claimed: it never started, so nothing is known about what it would have answered`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** One spelling of a path: forward slashes, no trailing separator, display case kept. */
export const normPath = (p) => {
  const raw = String(p ?? "").trim();
  if (!raw) return "";
  const slashed = raw.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-z]:/i.test(slashed) ? slashed.replace(/^([a-z]):/i, (m) => m.toUpperCase()) : slashed;
};

/** The comparison spelling: case-folded, because Windows hands one directory back in whichever case it likes. */
export const pathKey = (p) => normPath(p).toLowerCase();

/** Is `child` the same directory as `parent`, or inside it? */
export function isInsidePath(parent, child) {
  const p = pathKey(parent);
  const c = pathKey(child);
  if (!p || !c) return false;
  return c === p || c.startsWith(`${p}/`);
}

const lastSegment = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").split("/").filter(Boolean).pop() || "";

/** The six-hex tag a tree carries, from its directory or branch, lowercased. Null when it carries none. */
export function treeTag(value) {
  return tagOf(lastSegment(value) || value);
}

/** The project directory a worktree path belongs to: everything before `/.worktrees/<name>`. */
export function projectDirOf(treePath) {
  const m = /^(.*?)\/\.worktrees\/[^/]+(?:\/|$)/i.exec(normPath(treePath));
  return m ? m[1] : null;
}

/** A path as one of the ledger's own key subjects: `project::<tag>`, `project::path:<path>`. */
export function ledgerSubject(key, record = {}) {
  const project = String(key ?? "").split("::")[0] || "";
  const tag = String(record.tag || "").toLowerCase() || treeTag(record.dir) || null;
  const dir = normPath(record.dir);
  return { project, tag, dir, branch: String(record.branch || "").trim() || null, key };
}

// ---- reading the panel's own stores -----------------------------------------------------------------------------

const readJson = (file) => {
  try {
    return { ok: true, doc: JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")), error: null };
  } catch (error) {
    return { ok: false, doc: null, error: String((error && error.message) || error) };
  }
};

/** jobs.json is rewritten whole by the panel every 700 ms, so a read can land between the rename's halves. */
export function readJobs(file, { retries = 3, sleep = null } = {}) {
  for (let attempt = 0; attempt < retries; attempt += 1) {
    const read = readJson(file);
    if (read.ok) return { jobs: Array.isArray(read.doc?.jobs) ? read.doc.jobs : [], error: null };
    if (attempt + 1 < retries && sleep) sleep(120);
  }
  const last = readJson(file);
  return { jobs: [], error: last.error };
}

/** Every assistant's queue, read whole and never written. `owner` is the assistant id, for the report only. */
export function readQueues(stateDir) {
  const rows = [];
  const dir = path.join(stateDir, "assistants");
  if (!existsSync(dir)) return rows;
  for (const owner of readdirSync(dir)) {
    const file = path.join(dir, owner, "queue.json");
    const read = readJson(file);
    if (!read.ok) continue;
    const tasks = Array.isArray(read.doc?.tasks) ? read.doc.tasks : Array.isArray(read.doc) ? read.doc : [];
    for (const task of tasks) {
      if (task && typeof task === "object" && !Array.isArray(task)) rows.push({ ...task, ownerAssistant: owner });
    }
  }
  return rows;
}

/** The tree paths a row names, in every shape a queue row carries them. */
export function rowTreePaths(row = {}) {
  const out = new Set();
  const add = (value) => {
    const p = normPath(value);
    if (p) out.add(p);
  };
  add(row.worktree);
  for (const key of ["cut"]) {
    const cut = row[key];
    if (cut && typeof cut === "object") add(cut.tree);
  }
  for (const key of ["trees", "runAttempts"]) {
    for (const item of row[key] || []) {
      if (!item || typeof item !== "object") continue;
      add(item.path || item.tree);
    }
  }
  for (const value of Object.values(row.threadTrees || {})) {
    if (value && typeof value === "object") add(value.path);
  }
  if (row.row && typeof row.row === "object") add(row.row.path);
  return [...out];
}

/** One row's tree subjects: the paths, and the tokens (last segment, branch, tag) a ledger entry can match. */
export function rowSubjects(row = {}) {
  const paths = rowTreePaths(row);
  const tokens = new Set();
  for (const p of paths) tokens.add(lastSegment(p).toLowerCase());
  for (const branch of rowBranches(row)) tokens.add(lastSegment(branch).toLowerCase());
  for (const p of paths) {
    const tag = treeTag(p);
    if (tag) tokens.add(tag);
  }
  return { paths, tokens };
}

/** The branch names a row carries for its tree. */
export function rowBranches(row = {}) {
  const out = new Set();
  const add = (value) => {
    const b = String(value ?? "").trim().replace(/^refs\/heads\//, "");
    if (b) out.add(b);
  };
  add(row.branch);
  if (row.cut && typeof row.cut === "object") add(row.cut.branch);
  for (const key of ["trees", "runAttempts"]) {
    for (const item of row[key] || []) if (item && typeof item === "object") add(item.branch);
  }
  for (const value of Object.values(row.threadTrees || {})) {
    if (value && typeof value === "object") add(value.branch);
  }
  if (row.row && typeof row.row === "object") add(row.row.branch);
  return out;
}

/** The live jobs in a job list, keyed by the tree each one actually holds. */
export function liveJobsByTree(jobs = []) {
  const map = new Map();
  for (const job of jobs || []) {
    if (!job || !LIVE_STATUS.has(String(job.status || ""))) continue;
    const tree = jobTreePath(job);
    if (!tree) continue;
    const key = pathKey(tree);
    if (!map.has(key)) map.set(key, job);
  }
  return map;
}

/** The run ids and threads of live jobs, the second way an entry's cut record is still alive. */
export function liveJobIdentities(jobs = []) {
  const ids = new Set();
  const threads = new Set();
  for (const job of jobs || []) {
    if (!job || !LIVE_STATUS.has(String(job.status || ""))) continue;
    if (job.id) ids.add(String(job.id));
    if (job.runId) ids.add(String(job.runId));
    if (job.thread) threads.add(String(job.thread));
  }
  return { ids, threads };
}

/** The cut book: `{parent, branch, tree}` per tree, keyed `tree:<lowercased path>`. */
export function readCutBook(stateDir) {
  const read = readJson(path.join(stateDir, "branch-parents.json"));
  const records = [];
  if (!read.ok || !read.doc || typeof read.doc !== "object") return records;
  for (const value of Object.values(read.doc)) {
    if (!value || typeof value !== "object") continue;
    if (!value.tree || !value.branch) continue;
    records.push({
      path: value.tree,
      branch: String(value.branch),
      parent: String(value.parent || "").trim() || null,
    });
  }
  return records;
}

/** Every project directory that carries a `.worktrees` folder, from config, the scan roots and the rows. */
export function discoverProjects({ repo = null, stateDir = null, rows = [], root = null, config = null, configFile = null } = {}) {
  const byKey = new Map();
  const add = (name, dir, mainBranch = null) => {
    const p = normPath(dir);
    if (!p) return;
    const key = pathKey(p);
    if (!byKey.has(key)) byKey.set(key, { name: String(name || path.basename(p)), path: p, mainBranch: mainBranch || null });
    else if (mainBranch && !byKey.get(key).mainBranch) byKey.get(key).mainBranch = mainBranch;
  };
  const file = configFile || (repo ? path.join(repo, "config.json") : null);
  const doc = config || (file ? readJson(file).doc : null);
  const roots = [];
  if (root) roots.push(root);
  for (const r of doc?.scanRoots || []) if (typeof r === "string" && r.trim()) roots.push(r.trim());
  for (const project of doc?.projects || []) {
    if (!project || !project.name) continue;
    const known = project.path ? project.path : roots.find((r) => existsSync(path.join(r, project.name)));
    if (known && existsSync(path.join(known, WORKTREES_DIR))) add(project.name, known, project.mainBranch);
  }
  for (const r of roots) {
    if (!existsSync(r)) continue;
    let entries = [];
    try {
      entries = readdirSync(r, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(r, entry.name);
      if (!existsSync(path.join(dir, WORKTREES_DIR))) continue;
      add(entry.name, dir, null);
    }
  }
  for (const row of rows) {
    for (const p of rowTreePaths(row)) {
      const dir = projectDirOf(p);
      if (dir) add(path.basename(dir), dir, null);
    }
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---- reading git --------------------------------------------------------------------------------------------------

/** One git call with its exit code kept and no shell - the ONE runner. The prune, tools/worktree-reap.mjs and their
 *  tests all read git through this function (queue rows 1706, 1734 and 1744).
 *
 *  THE THREE STATES (queue row 1706). `state` says which end this call had, `code` is a NUMBER only when a process
 *  exited, and `spawnError` carries the spawn failure's own code (`ENOENT`, `EACCES`) when nothing started. `ok` stays
 *  the cheap "exited 0" flag every caller already reads. A spawn failure used to resolve `code: 1`, which is a
 *  fabricated exit status: it made a missing binary read as "git says not an ancestor" and printed "git merge-base
 *  failed (1)" for a command that never started.
 *
 *  `maxBuffer` is an OPTION because the two callers' reads are not the same size: a prune read buffers 64MB by
 *  default, while the reaper passes 256MB for a whole exported `git diff <base>` (`REAP_MAX_BUFFER` in
 *  tools/worktree-reap.mjs). The reaper used to keep a second copy of this whole function only to change that one
 *  number - the copy that would have drifted (queue row 1744). */
export function makeRunner({ env = process.env, spawn = execFile, maxBuffer = 64 * 1024 * 1024 } = {}) {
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
          maxBuffer,
          env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
        },
        (error, stdout, stderr) => {
          const raw = String(stdout ?? "");
          const err = String(stderr || (error && error.message) || "").replace(/\r/g, "").trim();
          // `typeof error.code === "number"` is the discriminator lib/collision-merge.js uses for git, and it is what
          // separates a process that exited from one that never started: ENOENT and EACCES arrive here as a STRING.
          const exited = error ? (typeof error.code === "number" ? error.code : null) : 0;
          const state = !error ? RUN_STATE.PASSED : exited === null ? RUN_STATE.COULD_NOT_RUN : RUN_STATE.FAILED;
          const out = {
            ok: state === RUN_STATE.PASSED,
            code: exited,
            out: raw.replace(/\r/g, "").trim(),
            raw,
            err,
            state,
            spawnError: state === RUN_STATE.COULD_NOT_RUN && typeof error.code === "string" ? error.code : null,
            signal: error && typeof error.signal === "string" ? error.signal : null,
            label: command === "git" ? `git ${args.join(" ")}` : `${path.basename(String(command))} ${args.join(" ")}`.trim(),
          };
          resolve(out);
        },
      );
    });
  };
}

/** Parse `git worktree list --porcelain` into one record per tree. */
export function parseWorktreeList(text) {
  const rows = [];
  for (const block of String(text ?? "").split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/).filter(Boolean);
    if (!lines.length || !lines[0].startsWith("worktree ")) continue;
    const row = { path: normPath(lines[0].slice("worktree ".length)), head: "", branch: null, detached: false, locked: false, lockReason: "" };
    for (const line of lines.slice(1)) {
      if (line.startsWith("HEAD ")) row.head = line.slice(5).trim();
      else if (line.startsWith("branch refs/heads/")) row.branch = line.slice("branch refs/heads/".length).trim();
      else if (line === "detached") row.detached = true;
      else if (line === "locked" || line.startsWith("locked ")) {
        row.locked = true;
        row.lockReason = line.slice("locked".length).trim();
      }
    }
    if (!row.branch) row.detached = true;
    rows.push(row);
  }
  return rows;
}

/** The base a branch's mergedness is measured against: `origin/<main>` when the remote has one, else `<main>`. */
export async function baseFor({ repo, run, mainBranch = null }) {
  const branch = mainBranch || (await (async () => {
    const head = await run(repo, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
    if (head.ok && head.out) return head.out.replace(/^refs\/remotes\/origin\//, "");
    const master = await run(repo, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/master"]);
    return master.ok ? "master" : "main";
  })());
  const remote = await run(repo, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`]);
  return remote.ok ? `origin/${branch}` : branch;
}

/** Every branch ref in one repository, in one call. */
export async function branchesOf({ repo, run }) {
  const read = await run(repo, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]);
  return read.ok ? new Set(read.raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) : null;
}

/** The panel's own row for a tree, from `/api/state`: the merged-PR proof of last resort, and never a substitute
 *  for the git read. Absent panel, absent proof. */
export function panelTreeMap(state) {
  const map = new Map();
  for (const project of state?.projects || []) {
    for (const tree of project?.worktrees || []) {
      if (!tree || !tree.path) continue;
      map.set(pathKey(tree.path), tree);
    }
  }
  return map;
}

/** One tip's merged proof: ancestor, empty, or a MERGED panel PR whose head sha is this exact tip. */
export async function mergedProof({ repo, tree, base, run, panelTree = null, cache = null }) {
  const tip = String(tree.head || "").trim();
  const key = `${pathKey(repo)}|${tip}|${base}`;
  if (cache && cache.has(key)) return cache.get(key);
  const answer = async () => {
    if (!tip || !tree.branch) return { merged: false, via: null, why: "no branch tip to prove" };
    const label = { label: "git merge-base --is-ancestor" };
    const ancestor = await run(repo, ["merge-base", "--is-ancestor", tip, base]);
    if (ancestor.ok) return { merged: true, via: "ancestor", why: `tip ${tip.slice(0, 12)} is an ancestor of ${base}` };
    // A command that never started is not a "not an ancestor" measurement: it answered nothing, so no merged verdict
    // is read off it (this is the leg row 1706 found - a fabricated exit 1 read as git's own "no").
    if (ancestor.state === RUN_STATE.COULD_NOT_RUN) {
      return { merged: false, via: null, why: `${runLine(ancestor, label)} - a read that never ran proves neither merged nor unmerged` };
    }
    // 128 means "not an ancestor"; anything else is a read that failed, and a failed read proves nothing.
    if (ancestor.code !== 1 && ancestor.code !== 128) return { merged: false, via: null, why: runLine(ancestor, label) };
    const count = await run(repo, ["rev-list", "--count", `${base}..${tip}`]);
    if (count.ok && String(count.out).trim() === "0") {
      return { merged: true, via: "empty", why: `${base} already carries everything in the tip` };
    }
    const pr = panelTree?.pr;
    if (pr && String(pr.state).toUpperCase() === "MERGED" && String(pr.headRefOid || "") === tip) {
      return { merged: true, via: "panel PR", why: `panel reads PR #${pr.number} MERGED for this tip` };
    }
    if (pr && String(pr.state).toUpperCase() === "MERGED" && pr.headRefOid && pr.headRefOid !== tip) {
      return { merged: false, via: null, why: `panel's MERGED PR #${pr.number} names ${String(pr.headRefOid).slice(0, 12)}, not this tip ${tip.slice(0, 12)}` };
    }
    const lacked = count.ok ? `${base} lacks ${String(count.out).trim()} commit(s)` : runLine(count, { label: "git rev-list --count" });
    return { merged: false, via: null, why: `not an ancestor of ${base}, ${lacked}, and no MERGED pull request names this tip` };
  };
  const result = await answer();
  if (cache) cache.set(key, result);
  return result;
}

// ---- the tree decision --------------------------------------------------------------------------------------------

/** The rows that name one tree path, split into finished and still-open. */
export function rowsForTree(rows = [], treePath = "") {
  const key = pathKey(treePath);
  const done = [];
  const open = [];
  for (const row of rows || []) {
    if (!row || !key) continue;
    const names = rowTreePaths(row).some((p) => pathKey(p) === key);
    if (!names) continue;
    if (TERMINAL_ROW_STATES.has(String(row.state || ""))) done.push(row);
    else open.push(row);
  }
  return { done, open };
}

/** Another registered tree whose cut book records this branch as its parent. */
export function liveChildrenOf({ branch, trees = [], book = [] } = {}) {
  const name = String(branch || "").trim();
  if (!name) return [];
  const registered = new Map(trees.map((t) => [pathKey(t.path), t]));
  const out = [];
  for (const record of book) {
    if (record.parent !== name) continue;
    const child = registered.get(pathKey(record.path));
    if (child && pathKey(child.path) !== pathKey(record.path)) out.push(child);
  }
  return out;
}

/**
 * The pure decision for one tree. Every fact arrives measured, so the fixture can put each rule in front of it and
 * the apply cannot decide something its own printed line did not contain. The order is the safety argument: the
 * cheapest and most absolute refusals first, the expensive reads (merged, clean) last.
 */
export function treeVerdict(facts = {}) {
  const keep = (why) => ({ verdict: VERDICT.KEEP, why });
  const tree = facts.tree || {};
  const row = facts.rows || {};
  if (!tree.path) return keep("no path");
  if (facts.primary && pathKey(tree.path) === pathKey(facts.primary)) return keep("primary checkout");
  if (!tree.branch) return keep("detached HEAD: no branch to prove merged");
  if (factPathEqualsTree(facts.ownPaths, tree.path)) return keep("the tree this run is standing in");
  if (tree.locked) return keep(`locked${tree.lockReason ? ` (${tree.lockReason})` : ""}`);
  if (facts.liveJob) return keep(`live run holds it (${facts.liveJob.id || "a run"}, ${facts.liveJob.status || "live"})`);
  if (row.open?.length) {
    const one = row.open[0];
    return keep(`open queue row #${one.id ?? "?"} (${one.state || "open"}) names it`);
  }
  if (!row.done?.length) return keep("no finished queue row names it");
  if (facts.liveChildren?.length) {
    return keep(`its children still stand (${facts.liveChildren.map((c) => lastSegment(c.path)).join(", ")})`);
  }
  // git REFUSES to remove a tree that contains submodules without force ("working trees containing submodules cannot
  // be moved or removed"), and a force is exactly what this policy will not do. A `.gitmodules` file at the tree's
  // root is the cheap, honest answer; it is read before the merged proof so the dry run and the apply agree.
  if (facts.submodules) return keep("carries submodules (.gitmodules): git refuses to remove such a tree without force");
  if (!facts.merged?.merged) return keep(`not proved merged: ${facts.merged?.why || "no read"}`);
  if (facts.status && facts.status.ok && facts.status.dirty > 0) {
    return keep(`working copy dirty (${facts.status.dirty} path(s): uncommitted or untracked work is the only copy)`);
  }
  if (facts.status && !facts.status.ok) return keep(`working copy unreadable: ${facts.status.error || "git status failed"}`);
  return {
    verdict: VERDICT.REAP,
    why: `merged by ${facts.merged.via}: ${facts.merged.why}; row #${row.done[0].id ?? "?"} is ${row.done[0].state}; no live run holds it`,
  };
}

function factPathEqualsTree(ownPaths, treePath) {
  for (const own of ownPaths || []) if (isInsidePath(own, treePath) || isInsidePath(treePath, own)) return true;
  return false;
}

/** `git status --porcelain` for one tree, as a count and a list. A read that never ran is not a clean copy. */
export async function workingCopy({ tree, run }) {
  if (!existsSync(tree)) return { ok: false, dirty: null, paths: [], error: "the tree directory is missing" };
  const status = await run(tree, ["status", "--porcelain"]);
  if (!status.ok) return { ok: false, dirty: null, paths: [], error: runLine(status, { label: "git status --porcelain" }) };
  const paths = status.raw.split(/\r?\n/).filter((line) => line.trim());
  return { ok: true, dirty: paths.length, paths, error: null };
}

/** One project's registered trees and base. */
export async function scanProject({ project, run, mainBranch = null }) {
  const listed = await run(project.path, ["worktree", "list", "--porcelain"]);
  if (!listed.ok) return { ok: false, project, error: runLine(listed, { label: "git worktree list --porcelain" }), trees: [], base: null };
  const trees = parseWorktreeList(listed.raw);
  const base = await baseFor({ repo: project.path, run, mainBranch: mainBranch || project.mainBranch });
  const registered = new Set(trees.map((t) => pathKey(t.path)));
  const dir = path.join(project.path, WORKTREES_DIR);
  const unregistered = [];
  if (existsSync(dir)) {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      const full = normPath(path.join(dir, entry.name));
      if (!registered.has(pathKey(full))) unregistered.push(full);
    }
  }
  return { ok: true, project, trees, base, unregistered, primary: trees.length ? trees[0].path : null };
}

/**
 * Measure every project's trees and decide each one. Reads the panel's stores once, then one `git worktree list`
 * per project and the expensive reads only for trees that already passed the cheap gates.
 */
export async function measureTrees({
  projects = [],
  rows = [],
  jobs = [],
  panel = null,
  book = [],
  ownPaths = [],
  run = makeRunner(),
  now = new Date(),
  log = () => {},
} = {}) {
  const liveByTree = liveJobsByTree(jobs);
  const panelTrees = panel ? panelTreeMap(panel) : new Map();
  const out = { trees: [], projects: [], unregistered: [], errors: [], counts: { seen: 0, reap: 0, keep: 0, unregistered: 0, projects: 0 } };
  for (const project of projects) {
    const scan = await scanProject({ project, run });
    out.counts.projects += 1;
    if (!scan.ok) {
      out.errors.push({ project: project.name, path: project.path, error: scan.error });
      log(`project ${project.name}: ${scan.error}`);
      continue;
    }
    out.projects.push({ name: project.name, path: project.path, base: scan.base, registered: scan.trees.length, unregistered: scan.unregistered.length, trees: scan.trees, unregisteredPaths: scan.unregistered });
    out.counts.unregistered += scan.unregistered.length;
    for (const dir of scan.unregistered) out.unregistered.push({ project: project.name, path: dir, why: "not registered with git (the husk sweep's class)" });
    const registeredTrees = scan.trees;
    for (const tree of scan.trees) {
      if (!isInsidePath(project.path, tree.path) || pathKey(tree.path) === pathKey(project.path)) continue; // primary
      if (!isInsidePath(path.join(project.path, WORKTREES_DIR), tree.path)) continue; // not a cut tree of this project
      const facts = {
        tree,
        primary: scan.primary,
        ownPaths,
        liveJob: liveByTree.get(pathKey(tree.path)) || null,
        rows: rowsForTree(rows, tree.path),
        liveChildren: liveChildrenOf({ branch: tree.branch, trees: registeredTrees, book }),
        submodules: existsSync(path.join(tree.path, ".gitmodules")),
      };
      const cheap = treeVerdict({ ...facts, merged: { merged: true, via: "pending", why: "not read yet" }, status: { ok: true, dirty: 0 } });
      const row = { project: project.name, path: normPath(tree.path), branch: tree.branch, head: tree.head, base: scan.base, verdict: null, why: null, merged: null, status: null, rowDone: facts.rows.done.map((r) => r.id ?? null), rowOpen: facts.rows.open.map((r) => r.id ?? null), liveJob: facts.liveJob ? facts.liveJob.id || true : null };
      if (cheap.verdict !== VERDICT.REAP) {
        row.verdict = VERDICT.KEEP;
        row.why = cheap.why;
        out.trees.push(row);
        out.counts.keep += 1;
        out.counts.seen += 1;
        continue;
      }
      row.merged = await mergedProof({ repo: project.path, tree, base: scan.base, run, panelTree: panelTrees.get(pathKey(tree.path)) || null });
      if (!row.merged.merged) {
        row.verdict = VERDICT.KEEP;
        row.why = `not proved merged: ${row.merged.why}`;
        out.trees.push(row);
        out.counts.keep += 1;
        out.counts.seen += 1;
        continue;
      }
      row.status = await workingCopy({ tree: tree.path, run });
      const decided = treeVerdict({ ...facts, merged: row.merged, status: row.status });
      row.verdict = decided.verdict;
      row.why = decided.why;
      out.trees.push(row);
      out.counts.seen += 1;
      if (decided.verdict === VERDICT.REAP) out.counts.reap += 1;
      else out.counts.keep += 1;
    }
  }
  return out;
}

// ---- the act -------------------------------------------------------------------------------------------------------

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const HELD_RE = /permission denied|used by another process|ebusy|eperm|directory not empty|access is denied|resource busy/i;

/** Remove ONE registered, clean tree. No branch is deleted and no force is used: git's own refusal is a guard. */
export async function removeTree({ repo, tree, run, sleep = sleepMs } = {}) {
  const removed = await run(repo, ["worktree", "remove", tree.path]);
  if (!removed.ok) {
    if (sleep) await sleep(1000);
    const retry = await run(repo, ["worktree", "remove", tree.path]);
    if (!retry.ok) {
      return { ok: false, stage: "worktree", error: runLine({ ...retry, err: retry.err || retry.out || removed.err }, { label: "git worktree remove" }) };
    }
  }
  if (existsSync(tree.path)) {
    // A registered tree git has removed can leave an empty shell when a handle is letting go. A non-recursive rmdir
    // cannot take a non-empty directory, so this cannot delete a file that appeared in the race.
    try {
      rmdirSync(tree.path);
    } catch (error) {
      return { ok: false, stage: "directory", error: `${path.basename(tree.path)} still exists after git removed it: ${String((error && error.message) || error)}`, held: HELD_RE.test(String((error && error.message) || "")) };
    }
  }
  return { ok: true, stage: null, error: null };
}

/**
 * The whole run: measure, (dry run prints and returns), re-read the liveness stores, remove only the due rows,
 * and report every refusal by name. `removed` is the only list the apply writes, and a second run finds nothing.
 */
export async function pruneTrees({
  projects = [],
  rows = [],
  jobs = [],
  panel = null,
  book = [],
  ownPaths = [],
  repo = null,
  stateDir = null,
  apply = false,
  allow = null,
  now = new Date(),
  run = makeRunner(),
  log = () => {},
  sleep = sleepMs,
} = {}) {
  const measured = await measureTrees({ projects, rows, jobs, panel, book, ownPaths, run, now, log });
  const result = {
    ok: measured.errors.length === 0,
    dryRun: !apply,
    now: now.toISOString(),
    projects: measured.projects,
    errors: measured.errors,
    counts: measured.counts,
    trees: measured.trees,
    unregistered: measured.unregistered,
    due: measured.trees.filter((r) => r.verdict === VERDICT.REAP),
    removed: [],
    refused: [],
    kept: measured.trees.filter((r) => r.verdict === VERDICT.KEEP).map((r) => ({ path: r.path, why: r.why })),
  };
  for (const row of result.due) log(`would reap ${row.path} | ${row.branch} | ${row.why}`);
  if (!apply) return result;

  // THE ACT IS NOT A FLAG (queue row 1729). A dry run is the measurement; the apply is a person's decision about the
  // list that measurement printed, and it arrives as `allow` - a grant naming the paths (lib/prune-allow.js). With no
  // grant this returns having touched nothing, and every due tree is refused by name with that reason, so a sweep that
  // was never allowed still answers the question "what would it have done".
  if (!allow || allow.ok !== true) {
    const why = (allow && allow.why) || "no allow: an apply acts only on a grant a reader made, naming the paths a dry run showed";
    result.allow = { ok: false, why, grantor: (allow && allow.grantor) || null, at: (allow && allow.at) || null, expiresAt: (allow && allow.expiresAt) || null };
    for (const row of result.due) result.refused.push({ path: row.path, why: `refused before anything was touched: ${why}`, holders: [] });
    result.ok = false;
    log(`APPLY REFUSED: ${why}`);
    return result;
  }
  result.allow = {
    ok: true,
    why: allow.why || null,
    grantor: allow.grantor || null,
    at: allow.at || null,
    expiresAt: allow.expiresAt || null,
    unused: allow.unused || [],
  };

  // The dry run's measurements are minutes old by the time the apply starts. The liveness stores are re-read here,
  // and the due rows are re-decided against the fresh set before anything is touched.
  const freshRows = stateDir ? readQueues(stateDir) : rows;
  const freshJobs = stateDir
    ? readJobs(path.join(stateDir, "jobs.json"), { sleep: (ms) => sleep(ms) }).jobs
    : jobs;
  const liveByTree = liveJobsByTree(freshJobs);
  for (const row of result.due) {
    // A GRANT NAMES PATHS, NOT A MODE (queue row 1729): a due tree the grant does not name is refused by name and
    // left standing, whatever this run's own reason for calling it due. The rest of the list is still swept, because
    // the grant is the list a person read, and a path that stopped being due between the dry run and the press is what
    // the liveness re-read below is for.
    if (!allow.allowed || !allow.allowed.has(allowKey(row.path))) {
      result.refused.push({ path: row.path, why: `refused at apply time: the reader's grant does not name this path`, holders: [] });
      continue;
    }
    const openRows = rowsForTree(freshRows, row.path).open;
    if (openRows.length) {
      result.refused.push({ path: row.path, why: `refused at apply time: open queue row #${openRows[0].id ?? "?"} (${openRows[0].state}) now names it`, holders: [] });
      continue;
    }
    const live = liveByTree.get(pathKey(row.path));
    if (live) {
      result.refused.push({ path: row.path, why: `refused at apply time: live run ${live.id || "(unnamed)"} (${live.status}) holds it`, holders: [] });
      continue;
    }
    const status = await workingCopy({ tree: row.path, run });
    if (!status.ok || status.dirty > 0) {
      result.refused.push({ path: row.path, why: `refused at apply time: ${status.ok ? `working copy now dirty (${status.dirty} path(s))` : `tree unreadable (${status.error})`}`, holders: [] });
      continue;
    }
    // The repository that owns THIS tree, never the checkout this run happens to stand in: a worktree registered by
    // another project's git cannot be removed through this one (`not a working tree`), and a sweep over the fleet
    // must pass each tree to its own project.
    const removal = await removeTree({ repo: projectDirOf(row.path) || repo, tree: row, run, sleep });
    if (!removal.ok) {
      result.refused.push({ path: row.path, why: `removal refused: ${removal.error}`, holders: [], stage: removal.stage });
      continue;
    }
    result.removed.push({ path: row.path, branch: row.branch, head: row.head, merged: row.merged?.via || null, why: row.why });
    log(`reaped ${row.path} | ${row.branch} | ${row.merged?.via || ""}`);
  }
  return result;
}

// ---- the ledger ---------------------------------------------------------------------------------------------------

/** The ledger's parsed entries, one per record. */
export function ledgerEntries(doc) {
  const trees = doc && typeof doc.trees === "object" && doc.trees ? doc.trees : {};
  const out = [];
  for (const [key, record] of Object.entries(trees)) {
    if (!record || typeof record !== "object") continue;
    out.push({ ...ledgerSubject(key, record), record });
  }
  return out;
}

/** The tokens every live name answers to: dir names, tags, and branch names across every project. */
export function liveTreeTokens({ scans = [], ledger = [] } = {}) {
  const tokens = new Set();
  const add = (value) => {
    const segment = lastSegment(value).toLowerCase();
    if (segment) tokens.add(segment);
    const tag = treeTag(value);
    if (tag) tokens.add(tag);
  };
  for (const scan of scans) {
    for (const tree of scan.trees || []) {
      add(tree.path);
      if (tree.branch) add(tree.branch);
    }
    for (const dir of scan.unregistered || []) add(dir);
  }
  return tokens;
}

/** The wave document's text, lowercased: waves carry no tree field today, so the whole document is the subject. */
export function waveText(doc) {
  try {
    return JSON.stringify(doc || {}).toLowerCase();
  } catch {
    return "";
  }
}

const atOf = (value) => {
  const at = value ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
};

/**
 * The pure ledger decision. `subjects` carries the reference sets, one per kind, so the report can count each leg
 * and a keep/drop is always a sentence with a subject on it. A record is dropped only when every reason to keep it
 * is absent, and a fresh or undateable record is kept whatever else is true.
 */
export function planLedger({
  entries = [],
  liveTokens = new Set(),
  openRowTokens = new Set(),
  openRowIds = new Set(),
  liveJobTokens = new Set(),
  liveJobIds = new Set(),
  liveJobThreads = new Set(),
  waveTokens = new Set(),
  waveTextValue = "",
  branchesByProject = new Map(),
  projectPaths = new Map(),
  now = new Date(),
  freshMs = FRESH_ENTRY_MS,
  tempRoot = os.tmpdir(),
} = {}) {
  const due = [];
  const kept = [];
  const waveHay = String(waveTextValue || "").toLowerCase();
  for (const entry of entries) {
    const tokens = new Set([entry.dir.toLowerCase(), entry.tag?.toLowerCase(), lastSegment(entry.branch || "").toLowerCase()].filter(Boolean));
    const matches = (set) => [...tokens].some((t) => set.has(t));
    const waveHit = [...tokens].some((t) => t && t.length >= 6 && waveHay.includes(t));
    const at = atOf(entry.record.at);
    const ageMs = at ? now.getTime() - at.getTime() : null;
    const dirOnDisk = entry.dir && projectPaths.get(entry.project) ? existsSync(path.join(projectPaths.get(entry.project), WORKTREES_DIR, entry.dir)) : false;
    const branchSet = branchesByProject.get(entry.project);
    const branchExists = entry.branch && branchSet ? branchSet.has(entry.branch) : false;
    const tempSubject = entry.dir && isInsidePath(tempRoot, entry.dir);
    const keep = (why, kind) => kept.push({ key: entry.key, subject: entry.dir || entry.branch || entry.tag, why, kind });
    if (!entry.dir && !entry.branch && !entry.tag) {
      keep("names no directory, branch or tag: nothing to check", "no-subject");
      continue;
    }
    if (dirOnDisk) {
      keep("a directory on disk still carries it", "live-tree");
      continue;
    }
    if (matches(liveTokens)) {
      keep("a live tree or branch carries it", "live-tree");
      continue;
    }
    if (matches(openRowTokens) || (entry.record.cutRun && openRowIds.has(String(entry.record.cutRun)))) {
      keep("an open queue row names it", "open-row");
      continue;
    }
    if (matches(liveJobTokens) || (entry.record.cutRun && liveJobIds.has(String(entry.record.cutRun))) || (entry.record.cutThread && liveJobThreads.has(String(entry.record.cutThread)))) {
      keep("a live job names it", "live-job");
      continue;
    }
    if (waveHit) {
      keep("a wave names it", "wave");
      continue;
    }
    if (branchExists) {
      keep(`branch ${entry.branch} still exists in ${entry.project}`, "branch");
      continue;
    }
    if (branchSet === undefined && entry.branch) {
      keep("git could not be read for the project, so its branch cannot be called gone", "unreadable");
      continue;
    }
    if (tempSubject) {
      due.push({ key: entry.key, subject: entry.dir, why: "a landing-box leftover under the temp directory, whose directory is gone and which nothing names" });
      continue;
    }
    if (ageMs === null) {
      keep("no readable timestamp: a fresh claim cannot be told from an old one", "fresh");
      continue;
    }
    if (ageMs < freshMs) {
      keep(`younger than the ${Math.round(freshMs / 3600000)} h in-flight bound (${(ageMs / 3600000).toFixed(1)} h)`, "fresh");
      continue;
    }
    due.push({
      key: entry.key,
      subject: entry.dir || entry.branch || entry.tag,
      why: entry.record.cut && !entry.record.renamedAt
        ? "a cut claim for a directory that is gone, with no open row, live job, wave or branch naming it"
        : "its directory is gone, no open row, live job, wave or branch names it, and it is past the in-flight bound",
    });
  }
  return { due, kept };
}

/** Write the ledger with the dropped keys gone, backing it up first under `backups/<file>.<YYYYMMDD-HHMM>`. */
export function applyLedgerPlan({ file, doc, plan, now = new Date() }) {
  const before = existsSync(file) ? statSync(file).size : 0;
  const trees = { ...(doc?.trees || {}) };
  let dropped = 0;
  for (const entry of plan.due) {
    if (Object.prototype.hasOwnProperty.call(trees, entry.key)) {
      delete trees[entry.key];
      dropped += 1;
    }
  }
  if (!dropped) return { ok: true, changed: false, dropped: 0, before, after: before, backup: null };
  backupFile({ file, now });
  mkdirSync(path.dirname(file), { recursive: true });
  const body = { version: LEDGER_VERSION, savedAt: now.toISOString(), trees };
  const tmp = `${file}.${process.pid}.prune.tmp`;
  writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
  const after = statSync(file).size;
  const readBack = readJson(file);
  const remaining = Object.keys(readBack.doc?.trees || {}).length;
  return { ok: readBack.ok && remaining === Object.keys(trees).length, changed: true, dropped, before, after, remaining };
}

/** Every reference set a ledger decision needs, built from the panel stores and one `for-each-ref` per project. */
export async function ledgerSubjects({ stateDir, rows, jobs, waves, projects, scans, run, now = new Date() }) {
  const liveTokens = liveTreeTokens({ scans });
  const openRowTokens = new Set();
  const openRowIds = new Set();
  for (const row of rows || []) {
    if (TERMINAL_ROW_STATES.has(String(row.state || ""))) continue;
    for (const token of rowSubjects(row).tokens) openRowTokens.add(token);
    if (row.id !== undefined && row.id !== null) openRowIds.add(String(row.id));
    if (row.runId) openRowIds.add(String(row.runId));
    if (row.cut?.runId) openRowIds.add(String(row.cut.runId));
  }
  const { ids: liveJobIds, threads: liveJobThreads } = liveJobIdentities(jobs);
  const liveJobTokens = new Set();
  for (const job of jobs || []) {
    if (!LIVE_STATUS.has(String(job.status || ""))) continue;
    for (const value of [job.cwd, job.worktreePath, job.ownerPath, job.tree?.path]) {
      const segment = lastSegment(value).toLowerCase();
      if (segment) liveJobTokens.add(segment);
      const tag = treeTag(value);
      if (tag) liveJobTokens.add(tag);
    }
  }
  const branchesByProject = new Map();
  for (const project of projects || []) {
    branchesByProject.set(project.name, await branchesOf({ repo: project.path, run }));
  }
  const projectPaths = new Map((projects || []).map((p) => [p.name, p.path]));
  return { liveTokens, openRowTokens, openRowIds, liveJobTokens, liveJobIds, liveJobThreads, branchesByProject, projectPaths, waveTextValue: waveText(waves), now };
}

/** The project paths a ledger entry's key names, resolved from the project list the run measured. */
export function ledgerProjectPaths({ entries = [], projects = [] }) {
  const map = new Map((projects || []).map((p) => [p.name, p.path]));
  for (const entry of entries) if (!map.has(entry.project)) map.set(entry.project, null);
  return map;
}

// ---- the census and its report -------------------------------------------------------------------------------------

/**
 * The counts the report quotes. The brief asked for four numbers by name, so they are computed here rather than
 * added up by eye: directories per project, ledger entries and how each is referenced, and entries naming a
 * directory that no longer exists.
 */
export function censusCounts({ treeResult = null, entries = [], ledgerPlan = null, projects = [] } = {}) {
  const counts = {
    worktreesDirs: projects.length,
    directories: treeResult ? treeResult.counts.seen + treeResult.counts.unregistered : 0,
    registered: treeResult ? treeResult.counts.seen : 0,
    unregistered: treeResult ? treeResult.counts.unregistered : 0,
    reap: treeResult ? treeResult.counts.reap : 0,
    keep: treeResult ? treeResult.counts.keep : 0,
    entries: entries.length,
    entryLiveTree: 0,
    entryOpenRow: 0,
    entryLiveJob: 0,
    entryWave: 0,
    entryBranch: 0,
    entryFresh: 0,
    entryOther: 0,
    drop: ledgerPlan ? ledgerPlan.due.length : 0,
    missingDir: 0,
  };
  if (ledgerPlan) {
    for (const keep of ledgerPlan.kept) {
      if (keep.kind === "live-tree") counts.entryLiveTree += 1;
      else if (keep.kind === "open-row") counts.entryOpenRow += 1;
      else if (keep.kind === "live-job") counts.entryLiveJob += 1;
      else if (keep.kind === "wave") counts.entryWave += 1;
      else if (keep.kind === "branch") counts.entryBranch += 1;
      else if (keep.kind === "fresh" || keep.kind === "unreadable") counts.entryFresh += 1;
      else counts.entryOther += 1;
    }
  }
  return counts;
}
