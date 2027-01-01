// The cleanup run: measure a project's worktrees, hand the measurements to the planner, and act on the rows the
// planner marked `remove` or `merge`.
//
// Three pieces compose here, all of them already in the panel:
//
//   lib/worktree-remove.js   the ONE remover (`deleteWorktreeRow`), with its own guards: the reader's lock, a live
//                            agent, the project's own checkout, and the junction links a tree may hold;
//   lib/locks.js             the reader's lock, read per tree so a lock taken a second ago counts;
//   lib/own-tree.js          "is this directory a TREE, or a directory that still exists" - a leftover folder makes
//                            every `git -C` inside it answer for the checkout ABOVE it, which is how an audit once
//                            read the reader's own files as a worker's leftover;
//   lib/worktrees.js         the normalised path key and the job-holds-tree test the release path uses.
//
// Two boundaries are deliberate:
//
//   NO `--force` ANYWHERE. The remover's own `git worktree remove --force` is inside lib/worktree-remove.js and is
//   the panel's act, not this module's: nothing here passes it. A branch delete is `git branch -d` when history
//   proves it landed, and `git update-ref -d <ref> <sha>` (a compare-and-set) when only CONTENT proves it - the
//   cherry-equivalent case, where git's own merge test says "not fully merged" although the work is in main - or when
//   the repository's LANDING RECORD proves it (a merged pull request's head, the squash shape). That is a
//   proof-backed delete, not a forced one.
//
//   NO PUSH. Nothing in this file names a remote. A merge lands in a LOCAL child branch; publishing it is the
//   reader's call and lives on their own landing path.
//
// The merge uses git's plumbing (`merge-tree --write-tree`, `commit-tree`, `update-ref`) rather than a scratch
// checkout: it writes the same --no-ff merge commit with two parents, touches no working tree (so a dirty tree is
// never disturbed and never consulted), and leaves nothing behind to clean up if the merge conflicts.
import path from "node:path";
import { readdir, stat } from "node:fs/promises";
import { childExec } from "./child-tree.js";
import { isLiveJobStatus } from "./jobs.js";
import { jobTreePath } from "./job-trees.js";
import { lockReason } from "./locks.js";
import { ownTree } from "./own-tree.js";
import { isInsideProject, worktreeList } from "./project.js";
import { planCleanup } from "./cleanup-plan.js";
import { mergedPrsFor } from "./merged-prs.js";
import { forgetLeftover, readLeftovers, deleteUnusedCutBranch } from "./worktree-remove.js";
import { normTreePath, pathKey, recordedParentFor } from "./worktrees.js";
// The three ends a command can have, and the line that says which, are lib/worktree-prune.js's (queue row 1706).
// Imported rather than restated (queue row 1734): a second copy of the wording is how one caller drifts back into
// calling a command that never started a failed one.
import { RUN_STATE, runLine } from "./worktree-prune.js";

const clean = (s) => String(s ?? "").replace(/\r/g, "").trim();
const ZERO_SHA = "0000000000000000000000000000000000000000";

// One git call with its exit code kept. `gitIn` (lib/scan.js) collapses a non-zero exit into `ok:false` with no
// code, and this module has to tell "not an ancestor" (exit 1) from "git could not answer" (which must not be
// read as either).
//
// THE THREE ENDS (queue rows 1706 and 1734). `state` says which end this call had; `code` is a NUMBER only when a
// process exited; `spawnError` carries the spawn failure's own code (`ENOENT`, `EACCES`) when nothing started, and
// `signal` names a child that was killed and so has no exit code either. A spawn failure used to resolve
// `code: 1` - a fabricated exit status - and every exit-1 read in this file took it: the orphan sweep's
// `git merge-base --is-ancestor` read 1 as git's own "not an ancestor" and KEPT a directory while telling the
// reader its branch "is not merged into main", which git had never been asked.
async function run(cwd, args, timeout = 30_000) {
  try {
    const { stdout } = await childExec("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      timeout,
      windowsHide: true,
      maxBuffer: 48 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
    });
    return { ok: true, code: 0, out: clean(stdout), err: "", state: RUN_STATE.PASSED, spawnError: null, signal: null, label: `git ${args.join(" ")}` };
  } catch (e) {
    const code = typeof e?.code === "number" ? e.code : null;
    const state = code === null ? RUN_STATE.COULD_NOT_RUN : RUN_STATE.FAILED;
    return {
      ok: false,
      code,
      out: clean(e?.stdout),
      err: clean(e?.stderr || e?.message),
      state,
      spawnError: state === RUN_STATE.COULD_NOT_RUN && typeof e?.code === "string" ? e.code : null,
      signal: typeof e?.signal === "string" ? e.signal : null,
      label: `git ${args.join(" ")}`,
    };
  }
}

const slug = (s) =>
  String(s ?? "")
    .replace(/^refs\/heads\//, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "branch";

/** `20261114-0930` in local time: the report's own stamp, and the child branch's suffix. */
export function stampOf(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}`;
}

// ---- the read ----------------------------------------------------------------------------------------------------

/**
 * Every worktree of one project, measured. Each entry is what `planCleanup` judges, plus the facts the planner
 * refuses to guess: whether the directory is still a tree of its own, what a live job is doing in it, and the branch
 * it was CUT FROM.
 *
 * `parent` comes from the project's cut book (lib/parents.js, `branch-parents.json`): the ONE exact record of a cut,
 * written when the panel made the tree. It is what rule 5 reads to tell a live turnover container (a child is still
 * cut from it) from a dead one. An absent book, or a tree cut by hand, simply has no parent recorded - the planner
 * then treats the turnover branch as having no child, and the ordinary proof still has to justify any drop.
 */
// The queue states that hold a tree: lib/assistant/queue.js `TASK_OPEN`. Restated as a set because this module
// already shares the constant only through the file read in the composition root, and a queue file's word is raw.
const OPEN_QUEUE_STATES = new Set(["queued", "running", "ready", "parked"]);

export async function probeWorktrees({ project = {}, jobs = null, locks = null, timeout = 30_000, parents = null, queueTasks = null } = {}) {
  const repo = String(project?.path || "").trim();
  const main = String(project?.mainBranch || "").trim() || "main";
  if (!repo) return { trees: [], error: "the project names no checkout", queueChecked: false };
  // The cut book, read once per probe rather than once per tree. `jobs` owns it (jobs.parentsPath); a caller that
  // already holds the map may pass it as `parents`, which is what a test does.
  const book = parents && typeof parents === "object" ? parents : jobs && typeof jobs.loadParents === "function" ? jobs.loadParents() : null;
  // THE QUEUE, flattened to `{ id, state, worktree }` by the composition root. `queueChecked` is true only when the
  // caller passed an array: a caller that read nothing gets the old rules rather than "no open queue row".
  const queueChecked = Array.isArray(queueTasks);
  const queueOpenByTree = new Map();
  const queueLastByTree = new Map();
  if (queueChecked) {
    for (const task of queueTasks) {
      if (!task) continue;
      const where = normTreePath(String(task.worktree || "")).toLowerCase();
      if (!where) continue;
      const state = String(task.state || "").trim().toLowerCase();
      const info = { id: task.id != null ? task.id : null, state: state || "unknown" };
      queueLastByTree.set(where, info);
      if (OPEN_QUEUE_STATES.has(state)) queueOpenByTree.set(where, info);
    }
  }
  let list;
  try {
    list = await worktreeList(repo);
  } catch (e) {
    return { trees: [], error: `could not list the worktrees of ${project?.name || repo}: ${String((e && e.message) || e)}`, queueChecked };
  }
  const live = (jobs?.list?.() || []).filter((j) => isLiveJobStatus(j.status) && jobTreePath(j));
  const trees = [];
  for (const wt of list) {
    const treePath = normTreePath(wt.path);
    const branch = wt.branch ? String(wt.branch) : null;
    // `git worktree list` answers for the REPOSITORY, not for the project: a lander's comparison tree under a scratch
    // folder is a worktree of this repo and NOT a row of this board (lib/project.js `isInsideProject` is the board's own
    // membership test). Such a tree gets a row here so the page can say why it is out of play, and then nothing more:
    // no status, no counts, no verdict that could delete it. Judging it would be the cleanup arriving one guard short
    // of the row's x, and removing a tree the board does not own is exactly what that guard exists to stop.
    if (!isInsideProject(repo, treePath)) {
      trees.push({
        path: treePath,
        branch,
        head: null,
        dirty: false,
        dirtyFiles: [],
        ancestor: false,
        behind: 0,
        ageHours: null,
        cherry: { ahead: 0, unique: 0, equivalent: 0 },
        main,
        locked: false,
        lockReason: "",
        liveJob: null,
        notOwnTree: "",
        outside: true,
        parent: null,
      });
      continue;
    }
    // Is the directory still a tree of its own? A leftover folder answers every `git -C` with the checkout ABOVE it.
    const own = await ownTree(treePath, { timeout: 15_000 });
    const lock = locks?.check ? locks.check({ project: project.name, path: treePath, branch }) : { locked: false };
    const job = live.find((j) => normTreePath(jobTreePath(j)).toLowerCase() === treePath.toLowerCase());
    // The cut book's answer, matched by tree path first and branch tag second (lib/worktrees.js). A tree the panel
    // cut from a turnover branch carries that branch here; a tree cut by hand has no record and answers null.
    const cut = recordedParentFor(book, { tree: treePath, branch });
    const entry = {
      path: treePath,
      branch,
      head: null,
      dirty: false,
      dirtyFiles: [],
      ancestor: false,
      behind: 0,
      ageHours: null,
      cherry: { ahead: 0, unique: 0, equivalent: 0 },
      main,
      locked: Boolean(lock?.locked),
      lockReason: lock?.locked ? lockReason(lock) : "",
      liveJob: job ? String(job.id || "(unnamed job)") : null,
      notOwnTree: own.ok ? "" : String(own.why || "not a tree of its own"),
      parent: cut ? String(cut.parent) : null,
    };
    if (queueChecked) {
      const where = treePath.toLowerCase();
      entry.queueOpen = queueOpenByTree.has(where);
      entry.queueTask = queueOpenByTree.get(where) || queueLastByTree.get(where) || null;
    }
    if (!own.ok) {
      trees.push(entry);
      continue;
    }
    const head = await run(treePath, ["rev-parse", "HEAD"], 15_000);
    entry.head = head.ok ? head.out.split("\n").pop() || null : null;
    // THE AGE OF THE BRANCH TIP, the only date the plan's floor reads. The COMMITTER date (`%ct`), not the worktree
    // folder's mtime: a folder's mtime moves whenever anything touches it, and the brief's question is how old the WORK
    // is. A read that fails leaves `ageHours` null, and the planner does not gate a row it has no measurement for.
    const tipDate = await run(treePath, ["log", "-1", "--format=%ct", "HEAD"], 15_000);
    const tipSeconds = Number(tipDate.ok ? tipDate.out.split("\n").pop() : "");
    if (Number.isFinite(tipSeconds) && tipSeconds > 0) {
      entry.ageHours = Math.max(0, (Date.now() - tipSeconds * 1000) / 3_600_000);
    }
    // The tree's own working state, read in the tree. Safe ONLY because `ownTree` just proved the directory is not a
    // leftover: in one, `git status` walks up to the primary checkout and answers with the reader's files.
    const status = await run(treePath, ["status", "--porcelain"], 30_000);
    if (status.ok) {
      const lines = status.out.split("\n").filter(Boolean);
      entry.dirty = lines.length > 0;
      entry.dirtyFiles = lines.map((l) => l.slice(3).trim()).filter(Boolean);
    }
    // How much main lacks, and whether content already covers it. `main..HEAD` is empty exactly when HEAD is an
    // ancestor of main, so one count answers the ancestor question without a second call and without reading an
    // exit code as a fact.
    const ahead = await run(treePath, ["rev-list", "--count", `${main}..HEAD`], 30_000);
    if (ahead.ok) {
      const n = Number(ahead.out) || 0;
      entry.cherry.ahead = n;
      entry.ancestor = n === 0;
      entry.cherry = { ahead: n, unique: 0, equivalent: 0, measured: false };
      if (n > 0) {
        const cherry = await run(treePath, ["cherry", main, "HEAD"], 60_000);
        if (cherry.ok) {
          const marks = cherry.out.split("\n").filter((l) => /^[+-] /.test(l));
          entry.cherry = {
            ahead: n,
            equivalent: marks.filter((l) => l.startsWith("- ")).length,
            unique: marks.filter((l) => l.startsWith("+ ")).length,
            measured: true,
          };
        }
        // A cherry that cannot be read is not a proof: `measured` stays false, and the planner only offers a content
        // delete on a measurement it actually holds.
      }
    }
    const behind = await run(treePath, ["rev-list", "--count", `HEAD..${main}`], 15_000);
    if (behind.ok) entry.behind = Number(behind.out) || 0;
    trees.push(entry);
  }
  return { trees, error: "", queueChecked };
}

/**
 * Probe, then plan. The one call a route or a test needs for a dry run.
 *
 * THE LANDING RECORD IS READ ONCE HERE, not per tree and not by the planner: `mergedPrsFor` pages the merged pull
 * requests of the project's GitHub repository and remembers the answer for the length of its window, so a 100-tree
 * plan costs one read. It NEVER fails the plan - an unreadable record comes back as `answered: false` with its reason,
 * the plan carries that fact so the page can say the third proof had no source, and the two git proofs still decide.
 *
 * `landingRecord` lets a caller that already holds the record (a test, a second plan in the same press) hand it in,
 * and `prReader` swaps the reader itself.
 */
export async function readCleanup({
  project = {},
  jobs = null,
  locks = null,
  ownPath = "",
  parents = null,
  olderThanHours,
  landingRecord = null,
  prReader = mergedPrsFor,
  queueTasks = null,
} = {}) {
  const probed = await probeWorktrees({ project, jobs, locks, parents, queueTasks });
  if (probed.error) return { ok: false, error: probed.error, plan: null };
  let record = landingRecord;
  if (!record && typeof prReader === "function") {
    try {
      record = await prReader(project);
    } catch (e) {
      record = { ok: false, answered: false, repo: "", byBranch: new Map(), prs: 0, error: String((e && e.message) || e) };
    }
  }
  const plan = planCleanup({
    project,
    trees: probed.trees,
    primaryPath: project.path,
    ownPath,
    olderThanHours,
    mergedPrs: record?.byBranch || null,
    prRead: record,
    queueChecked: probed.queueChecked === true,
  });
  return { ok: true, error: "", plan };
}

// ---- the merge ---------------------------------------------------------------------------------------------------

/**
 * Merge `branch` into a child cut from `base`, with a --no-ff merge commit, entirely in git's object database.
 *
 * `merge-tree --write-tree` resolves the merge and prints the resulting tree; a conflict exits non-zero and the tree
 * it prints must never be committed, so the exit code decides. `commit-tree` then writes a commit with TWO parents
 * (the base and the branch), which is what --no-ff means, and `update-ref` creates the child branch with a
 * compare-and-set against the all-zero sha: a name that already exists is refused rather than moved.
 */
export async function mergeIntoChild({ repo, branch, branchSha = "", base = "main", fallbackBase = "main", at = new Date(), timeout = 120_000 } = {}) {
  const into = String(base || "").trim() || "main";
  const fallback = String(fallbackBase || "").trim() || "main";
  // The base the plan named is tried first. When the repo no longer HAS that ref, the merge is still possible on the
  // line that does exist: the child is cut from `fallbackBase` and the answer SAYS so, with git's own words for the
  // missing one. A plan is written against a branch list read minutes ago and a turnover branch can be deleted
  // between the two presses; failing every row of a good plan because of that is the cleanup arriving one read short
  // of the repository it is acting on. Nothing is pushed either way, so the recorded fallback is reversible.
  let baseRev = await run(repo, ["rev-parse", "--verify", `${into}^{commit}`], 15_000);
  let baseName = into;
  let baseFallback = "";
  if (!baseRev.ok) {
    const missingGit = baseRev.err || baseRev.out || "git could not resolve it";
    if (fallback === into) {
      return { ok: false, step: "the merge base", git: missingGit, error: `the merge base ${into} is not a commit in this repo (git: ${missingGit})` };
    }
    baseRev = await run(repo, ["rev-parse", "--verify", `${fallback}^{commit}`], 15_000);
    if (!baseRev.ok) {
      const gitWords = baseRev.err || baseRev.out || missingGit;
      return {
        ok: false,
        step: "the merge base",
        git: gitWords,
        error: `neither the merge base ${into} nor ${fallback} is a commit in this repo (git: ${gitWords})`,
      };
    }
    baseName = fallback;
    baseFallback = `${into} is not a commit in this repo (git: ${missingGit}), so the child was cut from ${fallback}`;
  }
  const branchRev = branchSha ? { ok: true, out: String(branchSha) } : await run(repo, ["rev-parse", "--verify", `${String(branch)}^{commit}`], 15_000);
  if (!branchRev.ok) {
    const gitWords = branchRev.err || branchRev.out || "git could not resolve it";
    return { ok: false, step: "the branch tip", git: gitWords, error: `could not read the tip of ${branch} (git: ${gitWords})` };
  }
  const baseSha = baseRev.out.split("\n").pop();
  const tip = branchRev.out.split("\n").pop();
  if (tip === baseSha) return { ok: false, step: "the branch tip", git: "", error: `${branch} is already at ${baseName}` };

  // The child's name carries the branch it preserves and the minute it ran, so two runs cannot collide and a reader
  // can see which cleanup a child belongs to.
  const child = `cleanup/${slug(branch)}-${stampOf(at)}-${Math.random().toString(16).slice(2, 6)}`;
  const merged = await run(repo, ["merge-tree", "--write-tree", baseSha, tip], timeout);
  // The tree is the FIRST line of `merge-tree --write-tree`; the informational lines ("Auto-merging ...") and a
  // conflict's own words follow it. Messages are NOT suppressed: "CONFLICT (content): Merge conflict in <path>" is
  // git's own sentence and the one the row's failure has to carry, and `--no-messages` is exactly what used to leave
  // a reader with "Command failed: git ... merge-tree" instead of the reason.
  const tree = merged.out.split("\n").map((l) => l.trim()).find((l) => /^[0-9a-f]{40,64}$/.test(l));
  if (!merged.ok || !tree) {
    // A conflicted merge is a KEEP with the reason, never a forced resolution: the branch's history is not changed
    // and the reader is told the two sides disagree.
    const printed = merged.out
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !/^[0-9a-f]{40,64}$/.test(l) && !/^\d{6} [0-9a-f]{40,64} [0-9]+\t/.test(l));
    const gitWords = printed.join(" ").trim() || (merged.err && !/^Command failed:/.test(merged.err) ? merged.err : "") || "git refused the merge";
    return { ok: false, conflict: true, step: "the merge", git: gitWords, error: `the merge of ${branch} into ${baseName} conflicts: ${gitWords}` };
  }
  const message = `cleanup: merge ${branch} into ${child}\n\nThe tree on ${branch} holds ${baseName} work that main lacks; this child keeps it on the\n${baseName} line without moving ${baseName} itself. Merged with --no-ff by the panel's cleanup chip.`;
  const commit = await run(repo, ["commit-tree", tree, "-p", baseSha, "-p", tip, "-m", message], timeout);
  if (!commit.ok) {
    const gitWords = commit.err || commit.out || "git refused the commit";
    return { ok: false, step: "the merge commit", git: gitWords, error: `could not write the merge commit: ${gitWords}` };
  }
  const sha = commit.out.split("\n").pop();
  const made = await run(repo, ["update-ref", `refs/heads/${child}`, sha, ZERO_SHA], 15_000);
  if (!made.ok) {
    const gitWords = made.err || made.out || "git refused the ref";
    return { ok: false, step: "the child branch", git: gitWords, error: `could not create ${child}: ${gitWords}` };
  }
  const stats = await mergeStats({ repo, from: baseSha, to: sha });
  return { ok: true, conflict: false, child, commit: sha, base: baseName, baseFallback, baseSha, branch, branchSha: tip, ...stats };
}

/**
 * What the merge ADDED, in files and bytes, read from the two trees themselves.
 *
 * Line counts come from `diff --numstat`; bytes come from `ls-tree -r -l` on both sides (the blob size is the only
 * number git prints for a file as it stands), summed over the paths whose size moved. A path the merge deleted
 * counts as its own negative, so the total is the NET change and the report says so.
 */
async function mergeStats({ repo, from, to } = {}) {
  const count = await run(repo, ["diff", "--numstat", from, to], 60_000);
  let files = 0;
  let linesAdded = 0;
  let linesRemoved = 0;
  if (count.ok) {
    for (const line of count.out.split("\n").filter(Boolean)) {
      const [add, del] = line.split("\t");
      files += 1;
      if (/^\d+$/.test(add)) linesAdded += Number(add);
      if (/^\d+$/.test(del)) linesRemoved += Number(del);
    }
  }
  const sizes = async (rev) => {
    const out = new Map();
    const r = await run(repo, ["ls-tree", "-r", "-l", rev], 60_000);
    if (!r.ok) return out;
    for (const line of r.out.split("\n").filter(Boolean)) {
      if (!line.includes("\t")) continue;
      const meta = line.slice(0, line.indexOf("\t")).split(/\s+/);
      const file = line.slice(line.indexOf("\t") + 1);
      if (meta[1] !== "blob") continue;
      out.set(file, Number(meta[3]) || 0);
    }
    return out;
  };
  const before = await sizes(from);
  const after = await sizes(to);
  let bytes = 0;
  for (const [file, size] of after) bytes += size - (before.get(file) || 0);
  for (const [file, size] of before) if (!after.has(file)) bytes -= size;
  return { files, bytes, linesAdded, linesRemoved };
}

// ---- the act -----------------------------------------------------------------------------------------------------

// The row's own name in a sentence: the tree's last segment and the branch, so a failure is about a tree the reader
// can find on the board rather than about a path buried in a bar.
export function rowLabel(row = {}) {
  const p = String(row?.path || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const tree = p.slice(p.lastIndexOf("/") + 1) || p || "(no tree)";
  const branch = String(row?.branch || "").trim();
  return branch ? `${tree} (branch ${branch})` : tree;
}

/** The one sentence shape every failure in this act uses: the row, the step, and git's own words. */
export function failureWhy(row, step, error, git = "") {
  const words = String(error || "").trim() || "no reason was returned";
  const raw = String(git || "").trim();
  const saidByGit = raw && !words.includes(raw) ? ` (git said: ${raw})` : "";
  return `${rowLabel(row)}: ${String(step || "the act").trim()} failed: ${words}${saidByGit}`;
}

/**
 * Run a plan. Rows the planner marked `skip` or `keep` are recorded and left alone; `remove` goes through the panel's
 * own remover and then deletes the branch by the proof that justified it; `merge` writes the child merge commit.
 *
 * `removalsOnly` turns every merge row into a keep, with the reason naming the run: the daily pass and a reader who
 * asked for removals only must not have a branch merged into a child behind a switch they did not move.
 *
 * `removeTree` is injected (server.js hands in `deleteWorktreeRow`) so a test can drive the same code without the
 * Recycle Bin step, and `platform` travels with it for the same reason lib/worktree-remove.js has the seam.
 *
 * EVERY ROW ANSWERS, even when its act throws: a row's body is caught here and recorded as that row's failure with
 * the step and git's words. The alternative is what this run exists to stop - one throw inside one tree's act taking
 * the whole page with it, so the reader gets a pressed button and no record of what happened to the other ninety.
 */
export async function applyCleanup({
  project = {},
  plan,
  jobs = null,
  locks = null,
  removeTree,
  platform = process.platform,
  onLog = () => {},
  now = new Date(),
  removalsOnly = false,
} = {}) {
  if (!plan || !Array.isArray(plan.rows)) return { ok: false, error: "no plan to apply" };
  if (typeof removeTree !== "function") return { ok: false, error: "applyCleanup needs removeTree (lib/worktree-remove.js deleteWorktreeRow)" };
  const repo = String(project?.path || "").trim();
  const fallbackBase = String(plan.main || project?.mainBranch || "").trim() || "main";
  const rows = [];
  for (const row of plan.rows) {
    const out = { ...row, result: { acted: false, ok: true, why: "" } };
    // REMOVALS-ONLY: a merge row is a KEEP for this run, decided BEFORE the branch is read or any ref could move. It
    // is the shape the daily pass applies under, so a pass nobody is watching can never merge a branch into a child
    // on its own; the row's own reason is kept after the sentence that says why nothing happened.
    if (removalsOnly && row.verdict === "merge") {
      out.verdict = "keep";
      out.call = "keep";
      out.reason = `removals-only run: the merge was not done - ${row.reason}`;
      out.result = { acted: false, ok: true, why: out.reason };
      rows.push(out);
      continue;
    }
    try {
      if (row.verdict === "remove") {
        // A STALE ARCHIVE ROW: the branch still holds commits main lacks. Archive its tip under refs/archive/ BEFORE
        // the tree is removed, so the commits stay recoverable even if the removal is interrupted; nothing is
        // removed when the archive ref cannot be written.
        let archiveRef = "";
        if (row?.proof?.kind === "archive") {
          const arch = await archiveBranchTip({ repo, row, at: now });
          if (!arch.ok) {
            out.result = {
              acted: false,
              ok: false,
              step: "the archive ref",
              git: String(arch.git || ""),
              why: failureWhy(row, "the archive ref", `nothing was removed: ${arch.error}`, arch.git),
            };
            rows.push(out);
            continue;
          }
          archiveRef = arch.ref;
        }
        const rem = await removeTree({
          project,
          row: { name: path.basename(row.path), path: row.path, branch: row.branch },
          target: row.path,
          jobs,
          locks,
          platform,
          onLog,
        });
        if (!rem?.ok) {
          // THE PATH AND THE ERROR, never a claim: a removal that failed is reported with where it failed and what
          // the filesystem said, because "cleaned up" for a tree that is still standing is the sentence that left two
          // landed trees on this disk with no branch and no record of why.
          const where = String(rem?.path || row.path || "(no path)");
          const gitWords = String(rem?.error || "the remover refused it");
          const attempts = Number(rem?.attempts) || 0;
          const branchWords = row.branch ? `the branch ${row.branch} was kept` : "no branch was deleted";
          // The remover's own sentence already names the path and the attempt count when it has them; a stub, or a
          // remover that only answers an error, gets the path added here. Either way the reader reads WHERE and WHAT.
          const named = gitWords.includes(where) ? gitWords : `${where}: the tree was NOT removed: ${gitWords}`;
          const why = `${named}; ${branchWords}`;
          out.result = {
            acted: false,
            ok: false,
            step: rem?.step || "the remove tree step",
            path: where,
            attempts,
            branchKept: Boolean(row.branch),
            git: gitWords,
            why,
          };
          rows.push(out);
          continue;
        }
        // The branch goes only after the tree is gone: git refuses to delete a branch a worktree still has checked out.
        const branch = await deleteBranchByProof({ repo, row, onLog, archiveRef });
        out.archiveRef = archiveRef || undefined;
        out.result = branch.ok
          ? archiveRef
            ? { acted: true, ok: true, why: `worktree removed, ${row.branch} archived at ${archiveRef} and deleted (archive)` }
            : { acted: true, ok: true, why: `worktree removed and ${row.branch} deleted (${row.proof.kind})` }
          : archiveRef
            ? {
                acted: true,
                ok: false,
                step: "the branch delete",
                git: String(branch.git || ""),
                why: failureWhy(row, "the branch delete", `the worktree was removed, ${row.branch} is archived at ${archiveRef}, but the branch stayed: ${branch.error}`, branch.git),
                branchDeleted: false,
                branchError: branch.error,
                archiveRef,
              }
            : {
                acted: true,
                ok: false,
                step: "the branch delete",
                git: String(branch.git || ""),
                why: failureWhy(row, "the branch delete", `the worktree was removed and ${row.branch} stayed: ${branch.error}`, branch.git),
                branchDeleted: false,
                branchError: branch.error,
              };
        rows.push(out);
        continue;
      }
      if (row.verdict === "merge") {
        const merged = await mergeIntoChild({
          repo,
          branch: row.branch,
          branchSha: row.head,
          base: row.merge?.base || plan.main,
          fallbackBase,
          at: now,
        });
        if (!merged.ok) {
          out.result = { acted: false, ok: false, step: merged.step || "the merge", git: merged.git || "", why: failureWhy(row, merged.step || "the merge", merged.error, merged.git) };
          out.merge = { ...(row.merge || {}), error: merged.error, conflict: Boolean(merged.conflict) };
          rows.push(out);
          continue;
        }
        out.merge = { ...merged, treeKept: Boolean(row.dirty) };
        out.result = {
          acted: true,
          ok: true,
          why: `merged --no-ff into ${merged.child} (${merged.files} file${merged.files === 1 ? "" : "s"}, ${merged.bytes} bytes)${merged.baseFallback ? `; ${merged.baseFallback}` : ""}${row.dirty ? `; the tree was left in place with ${row.dirtyFiles.length} uncommitted file${row.dirtyFiles.length === 1 ? "" : "s"}` : ""}`,
        };
        if (merged.baseFallback) onLog(`cleanup: ${rowLabel(row)}: ${merged.baseFallback}`);
        rows.push(out);
        continue;
      }
    } catch (e) {
      const msg = String((e && e.message) || e);
      out.result = { acted: false, ok: false, step: "the act", git: msg, why: `${rowLabel(row)}: the act threw before it could answer: ${msg}` };
    }
    out.result = out.result && out.result.ok === false ? out.result : { acted: false, ok: true, why: row.reason };
    rows.push(out);
  }
  const counts = { remove: 0, merge: 0, keep: 0, skip: 0, failed: 0 };
  for (const row of rows) {
    counts[row.verdict] = (counts[row.verdict] || 0) + 1;
    if (row.result.ok === false) counts.failed += 1;
  }
  return { ok: true, error: "", main: plan.main, rows, counts };
}

/**
 * Delete one branch by the proof the planner used.
 *
 * `ancestor` is git's own merge test, so `git branch -d` (lowercase, the safe one) accepts it. A cherry-equivalent
 * branch is refused by `-d` because its SHAS are not in main, although its content is - that is what `git cherry`
 * proved - so the ref is deleted with `update-ref -d <ref> <sha>`, a compare-and-set on the exact commit the proof
 * was about. A `pr` proof is the same shape as cherry and for the same reason: the squash commit GitHub wrote has a
 * sha this branch never had, so `-d` refuses it, and the compare-and-set deletes exactly the tip the merged pull
 * request's head named. Neither call passes a force flag.
 */
/**
 * ARCHIVE AND DELETE ONE LOCAL BRANCH. The cleanup drop on the card removed the worktree through the panel's single-row
 * delete, which never deletes a branch; this is the missing half. The branch tip is written to
 * `refs/archive/<stamp>/<branch>` first (create-if-absent), then the local head is deleted by compare-and-set to that
 * same tip. A failed archive leaves the branch alone and says why. Answers `{ ok, deleted, ref, error }`.
 */
export async function archiveAndDeleteBranch({ repo, branch, at = new Date(), onLog = () => {} } = {}) {
  const name = String(branch || "").trim();
  const root = String(repo || "").trim();
  if (!name || !root) return { ok: false, deleted: false, ref: "", error: "a branch and a repository are required" };
  const tipRead = await run(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}^{commit}`], 15_000);
  const tip = String(tipRead.out || "").trim().split("\n").pop().trim();
  if (!tipRead.ok || !tip) return { ok: true, deleted: false, ref: "", error: "" };
  const arch = await archiveBranchTip({ repo: root, row: { branch: name, head: tip }, at });
  if (!arch.ok) return { ok: false, deleted: false, ref: "", error: arch.error };
  const del = await run(root, ["update-ref", "-d", `refs/heads/${name}`, tip], 30_000);
  if (del.ok) {
    onLog(`cleanup: deleted ${name} (its tip is archived at ${arch.ref})`);
    return { ok: true, deleted: true, ref: arch.ref, error: "" };
  }
  const why = del.err || del.out || "git update-ref refused";
  return { ok: false, deleted: false, ref: arch.ref, error: `the branch ${name} was archived at ${arch.ref} but the delete was refused: ${why}` };
}

/**
 * Archive one branch tip under `refs/archive/<stamp>/<branch>` before a stale tree and branch are removed.
 *
 * The ref is created with a compare-and-set against the zero sha (create-if-absent); when the same name already
 * points at the same tip that archive IS this branch's record and succeeds, and a different tip under the name gets
 * a random suffix so no existing archive is moved. Nothing is forced and no branch is deleted here.
 */
async function archiveBranchTip({ repo, row, at = new Date() } = {}) {
  const branch = String(row?.branch || "").trim();
  const head = String(row?.head || "").trim();
  if (!branch || !head) {
    return { ok: false, ref: "", git: "", error: `the tip of ${branch || "(no branch)"} was never read, so no archive ref could be pinned and nothing was removed` };
  }
  const stamp = stampOf(at);
  const base = `refs/archive/${stamp}/${slug(branch)}`;
  let lastGit = "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ref = attempt === 0 ? base : `${base}-${Math.random().toString(16).slice(2, 6)}`;
    const made = await run(repo, ["update-ref", ref, head, ZERO_SHA], 15_000);
    if (made.ok) return { ok: true, ref, git: "" };
    lastGit = made.err || made.out || "";
    const existing = await run(repo, ["rev-parse", "--verify", `${base}^{commit}`], 15_000);
    if (existing.ok && existing.out.split("\n").pop() === head) return { ok: true, ref: base, git: "" };
  }
  return { ok: false, ref: "", git: lastGit, error: `could not create an archive ref for ${branch} under ${base}${lastGit ? ` (git: ${lastGit})` : ""}` };
}

async function deleteBranchByProof({ repo, row, onLog = () => {}, archiveRef = "" } = {}) {
  const branch = String(row?.branch || "").trim();
  if (!branch || !repo) return { ok: false, step: "the branch delete", git: "", error: "no branch to delete" };
  const proof = row?.proof?.kind;
  if (proof === "archive") {
    const head = String(row?.head || "").trim();
    if (!head) {
      return { ok: false, step: "the branch delete", git: "", error: `the tip of ${branch} was never read, so the delete cannot be pinned to the commit the archive holds` };
    }
    const del = await run(repo, ["update-ref", "-d", `refs/heads/${branch}`, head], 30_000);
    if (del.ok) {
      onLog(`cleanup: deleted ${branch} (its tip is archived at ${archiveRef || "refs/archive/"})`);
      return { ok: true, error: "" };
    }
    const gitWords = del.err || del.out || "git update-ref refused";
    return { ok: false, step: "the branch delete", git: gitWords, error: gitWords };
  }
  if (proof === "ancestor") {
    const del = await run(repo, ["branch", "-d", branch], 30_000);
    if (del.ok) {
      onLog(`cleanup: deleted ${branch} (an ancestor of ${row?.proof?.detail || "main"})`);
      return { ok: true, error: "" };
    }
    const gitWords = del.err || del.out || "git branch -d refused";
    return { ok: false, step: "the branch delete", git: gitWords, error: gitWords };
  }
  if (proof === "cherry" || proof === "pr") {
    const head = String(row?.head || "").trim();
    // The compare-and-set NEEDS the exact commit the proof was about. Without it there is nothing to pin the delete
    // to, and deleting the name alone could take commits the proof never judged.
    if (!head) {
      return {
        ok: false,
        step: "the branch delete",
        git: "",
        error: `the tip of ${branch} was never read, so the delete cannot be pinned to the commit the ${proof} proof was about`,
      };
    }
    const del = await run(repo, ["update-ref", "-d", `refs/heads/${branch}`, head], 30_000);
    if (del.ok) {
      onLog(
        proof === "pr"
          ? `cleanup: deleted ${branch} (the head of merged pull request #${row?.proof?.pr || "?"})`
          : `cleanup: deleted ${branch} (every commit main lacks is cherry-equivalent)`,
      );
      return { ok: true, error: "" };
    }
    const gitWords = del.err || del.out || "git update-ref refused";
    return { ok: false, step: "the branch delete", git: gitWords, error: gitWords };
  }
  return { ok: false, step: "the branch delete", git: "", error: "no proof this branch is landed" };
}

// ---- the boot sweep ----------------------------------------------------------------------------------------------

/**
 * WHAT A FAILED REMOVAL LEFT STANDING IS TRIED AGAIN, once per boot.
 *
 * A tree whose removal ran out of retries is recorded by the remover itself (lib/worktree-remove.js
 * `recordLeftover`): the path, the project, the branch if any, the error and the attempt count. This is the second
 * attempt that record exists for. It runs through the SAME remover, so every guard still decides - the reader's lock,
 * a live agent, the project's own checkout, the link unlink.
 *
 * THE BRANCH A CUT MADE GOES WITH THE DIRECTORY (queue row 1483). This pass used to never touch a branch, and that
 * left the one state a retry cannot get past: a 0-commit ref whose directory the sweep had already cleared, so the
 * next cut under the same phrase was refused `already exists`. When the ledger entry carries the cut's own record
 * (`cutMadeBranch` and the commit it started from), the branch is deleted by the proof the row names - still at that
 * commit, or 0 commits ahead of the base - and only then. A branch carrying a commit of its own, one a registered
 * worktree still holds, or one a live run is working on is KEPT with its reason in `branches`; a branch the ledger
 * cannot prove the cut made is kept too. `deleteUnusedCutBranch` owns every one of those guards.
 *
 * A path the ledger names that is already gone is a removed tree, not a failure. A project the board no longer has is
 * dropped with its reason, because keeping a record nothing can act on is a ledger that grows forever. A tree that
 * fails again stays recorded, with the newest error, for the next boot. Nothing here throws: a boot sweep that dies
 * on one path must still try the rest.
 */
export async function sweepStandingRemovals({
  projects = [],
  jobs = null,
  locks = null,
  removeTree,
  file = "",
  onLog = () => {},
  platform = process.platform,
  retryDelays,
  sleep,
} = {}) {
  const entries = readLeftovers(file);
  if (!entries.length) return { ok: true, tried: 0, removed: [], failed: [], dropped: [], branches: [], standing: 0 };
  if (typeof removeTree !== "function") {
    return { ok: false, error: "sweepStandingRemovals needs removeTree (lib/worktree-remove.js deleteWorktreeRow)", tried: 0, removed: [], failed: [], dropped: [], branches: [], standing: entries.length };
  }
  const list = Array.isArray(projects) ? projects.filter((p) => p && p.path) : [];
  // The cut book, read ONCE: a tree cut from a turnover branch is measured against that branch, not against main -
  // a child's own commits are ahead of main legitimately, and only the branch it was cut from can prove it empty.
  const book = jobs && typeof jobs.loadParents === "function" ? jobs.loadParents() : null;
  const removed = [];
  const failed = [];
  const dropped = [];
  const branches = [];
  for (const entry of entries) {
    const tree = String(entry.path || "");
    const wanted = String(entry.projectPath || "").toLowerCase();
    const project = list.find((p) => wanted && normTreePath(p.path).toLowerCase() === wanted) || list.find((p) => p.name === entry.project);
    if (!project) {
      forgetLeftover(file, tree);
      dropped.push({ path: tree, why: `no project ${entry.project || entry.projectPath || "(unnamed)"} on the board` });
      continue;
    }
    // Gone from the disk already: the ledger is what was stale, not the removal.
    if (!(await stat(tree).then((s) => s.isDirectory()).catch(() => false))) {
      forgetLeftover(file, tree);
      removed.push(tree);
      continue;
    }
    let out = null;
    try {
      out = await removeTree({
        project,
        row: { name: path.basename(tree), path: tree, branch: entry.branch || null },
        target: tree,
        jobs,
        locks,
        onLog,
        platform,
        leftoversFile: file,
        retryDelays,
        sleep,
      });
    } catch (e) {
      out = { ok: false, path: tree, error: String((e && e.message) || e) };
    }
    if (out?.ok) {
      removed.push(tree);
      forgetLeftover(file, tree);
      onLog(`worktree removal sweep: removed ${tree}`);
      // THE DIRECTORY IS GONE; NOW THE REF THE SAME CUT LEFT. Only a ledger entry that names a branch asks the
      // question, and `deleteUnusedCutBranch` answers it on the cut's own record plus the emptiness proof: a branch
      // with a commit of its own, one a registered worktree still holds or one a live run is on is kept and said.
      if (entry.branch) {
        const cut = recordedParentFor(book, { tree, branch: entry.branch });
        const branchOut = await deleteUnusedCutBranch({
          projectPath: project.path,
          treePath: tree,
          branch: entry.branch,
          startSha: entry.startSha || "",
          base: (cut && cut.parent) || "",
          mainBranch: project.mainBranch || "",
          cutMadeBranch: entry.cutMadeBranch === true,
          jobs,
          onLog,
        });
        branches.push({ path: tree, branch: entry.branch, deleted: Boolean(branchOut.deleted), kept: branchOut.kept || "", proof: branchOut.proof || "", error: branchOut.error || "" });
        if (branchOut.deleted) onLog(`worktree removal sweep: deleted the branch ${entry.branch} (${branchOut.proof})`);
        else if (branchOut.kept) onLog(`worktree removal sweep: kept the branch ${entry.branch}: ${branchOut.kept}`);
        // A git REFUSAL of the branch delete is said in `branches`, with its error: the directory went, so there is
        // no ledger entry left to retry, and the next cut under this name may still be refused "already exists".
      }
    } else {
      // The remover has already refreshed the ledger entry with this attempt's error and count.
      failed.push({ path: tree, error: String(out?.error || "the remover refused it"), attempts: Number(out?.attempts) || 0 });
      onLog(`worktree removal sweep: ${tree} is still standing: ${String(out?.error || "the remover refused it")}`);
    }
  }
  const standing = readLeftovers(file).length;
  // A branch git REFUSED to delete is a cleanup that did not finish, so `ok` says so - but it is never a reason to
  // re-record the tree: its directory is gone, and a ledger entry for a path that no longer exists is a record the
  // next boot can only drop.
  const branchFailed = branches.filter((b) => b.error);
  return { ok: failed.length === 0 && branchFailed.length === 0, tried: entries.length, removed, failed, dropped, branches, standing };
}

// ---- the orphan sweep: directories git no longer knows ------------------------------------------------

/**
 * ONE PASS OVER `<project>/.worktrees`, KEEPING ONLY THE DIRECTORIES GIT STILL REGISTERS.
 *
 * The ledger sweep above can only retry a tree a removal FAILED on, because that is what the ledger records. A
 * directory whose record was dropped while the folder stayed - the Permission-denied shape, where git's rmdir fails
 * but its bookkeeping is gone, or a `git worktree remove` whose branch was deleted and whose folder was then
 * abandoned - never reaches the ledger, so nothing ever looks at it again. Measured on this checkout on 2026-12-14:
 * 102 worktrees registered, 128 directories under `.worktrees`, 27 of them unknown to git, the oldest 12.7 days old.
 *
 * The diff is the whole test: `git worktree list --porcelain` is the set git knows, `readdir(<repo>/.worktrees)` is
 * the set on disk, and a directory in the second set and not the first is a candidate.
 *
 * FOUR GUARDS, and every one of them can only ever KEEP a directory:
 *
 *   1. REGISTERED IS UNTOUCHABLE. A directory whose path git lists is not a candidate at all, and no code path below
 *      reaches it. That is the guard the row exists for: this pass must never be a second, worse `prune`.
 *   2. THE BRANCH DECIDES FIRST. A directory is named after the branch it was cut for. When `refs/heads/<name>`
 *      exists and is NOT an ancestor of the merged tip (`mainBranch`, or `origin/<mainBranch>` when the local ref is
 *      gone), the directory stands: a branch with work nobody has merged is the one thing a folder's emptiness cannot
 *      prove irrelevant, and deleting it is how the last copy of an unlanded branch's checkout disappears. When the
 *      branch does not exist, or is already contained in the tip, guard 3 still has to pass.
 *   3. IT HAS TO LOOK LIKE A TREE, OR LIKE WHAT IS LEFT OF ONE. An EMPTY directory is the leftover a held rmdir
 *      leaves behind, and a directory carrying a `.git` entry is a tree git has forgotten. Anything else - a folder
 *      with content and no `.git` - is not a worktree and is not this pass's to delete (`.worktrees/.board-header-shots`
 *      holds screenshots, and `wag-*` folders hold probe output); it is reported instead.
 *   4. THE REMOVER'S OWN GUARDS STILL RUN. The act goes through `deleteWorktreeRow`, so the reader's lock, a live
 *      agent in the tree and the project's own checkout are refused there, and the Permission-denied retry
 *      (`RETRY_DELAYS_MS`, five attempts inside about twenty seconds) is the same one a reader's x uses.
 *
 * The answer is counts plus one entry per directory that STANDS, with the reason it stood: a sweep that removes
 * everything it was allowed to and says nothing about the rest is a sweep nobody can audit.
 */
export async function sweepOrphanWorktrees({
  projects = [],
  jobs = null,
  locks = null,
  removeTree,
  leftoversFile = "",
  onLog = () => {},
  platform = process.platform,
  retryDelays,
  sleep,
  removeDir,
  dryRun = false,
  // The git read, injectable for the same reason `removeTree` is: a test proves the refusals without a broken git on
  // the machine (queue row 1734 - a spawn failure here used to read as git's own "not an ancestor").
  runGit = run,
} = {}) {
  const list = Array.isArray(projects) ? projects.filter((p) => p && p.path) : [];
  const out = { ok: true, dryRun: Boolean(dryRun), found: 0, removed: [], standing: [], registered: 0, onDisk: 0, projects: [] };
  if (!list.length) return out;
  if (!dryRun && typeof removeTree !== "function") {
    return { ...out, ok: false, error: "sweepOrphanWorktrees needs removeTree (lib/worktree-remove.js deleteWorktreeRow) to remove anything" };
  }
  for (const project of list) {
    const repo = String(project.path || "").trim();
    const base = path.join(repo, ".worktrees");
    const entries = await readdir(base, { withFileTypes: true }).catch(() => null);
    if (!entries) continue;
    const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);
    if (!dirs.length) continue;
    // Git's own answer. A listing that cannot be read is not an empty listing: with no proof of what is registered
    // every directory would look like an orphan, so the project is refused and named rather than swept blind.
    let registered;
    try {
      registered = await worktreeList(repo);
    } catch (e) {
      const why = `git worktree list failed: ${String((e && e.message) || e)}`;
      out.ok = false;
      out.projects.push({ project: project.name, repo, error: why, found: 0, removed: [], standing: [] });
      onLog(`worktree orphan sweep: ${project.name}: refused, ${why}`);
      continue;
    }
    const known = new Set(registered.map((w) => pathKey(w.path)));
    out.registered += registered.length;
    out.onDisk += dirs.length;
    const orphans = dirs.filter((name) => !known.has(pathKey(path.join(base, name))));
    if (!orphans.length) {
      out.projects.push({ project: project.name, repo, found: 0, removed: [], standing: [] });
      continue;
    }
    // The branch list is ONE call per project: `for-each-ref` answers every name at once, where a `show-ref` per tree
    // would be one child process per orphan. A list that cannot be read keeps every orphan - unproven, not removable.
    const refs = await runGit(repo, ["for-each-ref", "--format=%(refname:short)", "refs/heads"], 30_000);
    const branches = refs.ok ? new Set(refs.out.split("\n").map((l) => l.trim()).filter(Boolean)) : null;
    // The merged tip, and the name it was read by: the reason a kept directory prints names the tip that decided.
    const main = String(project.mainBranch || "").trim() || "main";
    let tip = await runGit(repo, ["rev-parse", "--verify", `${main}^{commit}`], 15_000);
    let tipName = main;
    if (!tip.ok) {
      tipName = `origin/${main}`;
      tip = await runGit(repo, ["rev-parse", "--verify", `${tipName}^{commit}`], 15_000);
    }
    const tipSha = tip.ok ? tip.out.split("\n").pop() : "";
    const found = [];
    const removed = [];
    const standing = [];
    for (const name of orphans) {
      const tree = normTreePath(path.join(base, name));
      found.push(tree);
      const keep = (why) => {
        standing.push({ path: tree, why });
        onLog(`worktree orphan sweep: keeping ${tree}: ${why}`);
      };
      if (!branches) {
        keep("could not read this repo's branch list, so the branch guard cannot answer");
        continue;
      }
      if (branches.has(name)) {
        if (!tipSha) {
          keep(`the merged tip ${tipName} cannot be read, so #${name} cannot be proved merged`);
          continue;
        }
        const merged = await runGit(repo, ["merge-base", "--is-ancestor", name, tipSha], 15_000);
        const label = { label: `git merge-base --is-ancestor ${name} ${tipSha.slice(0, 12)}` };
        if (!merged.ok && merged.state === RUN_STATE.COULD_NOT_RUN) {
          // A git that never started answered NOTHING about this branch. Before queue row 1734 its fabricated
          // `code: 1` fell through to the exit-1 sentence below, so a directory was KEPT with the claim that "the
          // branch is not merged into main" - a verdict git had never given. The directory is still kept (a read
          // that proves nothing removes nothing), but the reason now says the read never ran.
          keep(`git could not answer whether ${name} is merged into ${tipName}: ${runLine(merged, label)}`);
          continue;
        }
        if (!merged.ok && merged.code !== 1) {
          keep(`git could not answer whether ${name} is merged into ${tipName}: ${runLine(merged, label)}`);
          continue;
        }
        if (!merged.ok) {
          // Exit 1 is git's own "not an ancestor": the branch carries work the merged tip lacks.
          keep(`the branch ${name} is not merged into ${tipName}`);
          continue;
        }
      }
      const inside = await readdir(tree, { withFileTypes: true }).catch(() => null);
      if (!inside) {
        keep("the directory could not be read");
        continue;
      }
      if (inside.length && !inside.some((e) => e.name === ".git")) {
        keep(`not a worktree folder: ${inside.length} entr${inside.length === 1 ? "y" : "ies"} and no .git entry`);
        continue;
      }
      if (dryRun) {
        standing.push({ path: tree, why: "would be removed (dry run)", wouldRemove: true });
        continue;
      }
      let res = null;
      try {
        res = await removeTree({
          project,
          row: { name, path: tree, branch: null },
          target: tree,
          jobs,
          locks,
          onLog,
          platform,
          leftoversFile,
          retryDelays,
          sleep,
          removeDir,
        });
      } catch (e) {
        res = { ok: false, path: tree, error: String((e && e.message) || e) };
      }
      if (res?.ok) {
        removed.push(tree);
        forgetLeftover(leftoversFile, tree);
        onLog(`worktree orphan sweep: removed ${tree}`);
      } else {
        const why = String(res?.error || "the remover refused it");
        standing.push({ path: tree, why, attempts: Number(res?.attempts) || 0 });
        onLog(`worktree orphan sweep: ${tree} is still standing: ${why}`);
      }
    }
    out.found += found.length;
    out.removed.push(...removed);
    out.standing.push(...standing);
    out.projects.push({ project: project.name, repo, found: found.length, removed, standing });
    if (standing.some((s) => !s.wouldRemove)) out.ok = false;
  }
  return out;
}

/**
 * The sweep's ONE line: the counts, then every path that STANDS with why. A boot that leaves a directory behind says
 * which one and why in the same sentence a reader can grep, because "27 orphans, 3 left" with no names is a number
 * nobody can act on.
 */
export function orphanSweepLine(out = {}) {
  const found = Number(out.found) || 0;
  const removed = Array.isArray(out.removed) ? out.removed.length : 0;
  const standing = Array.isArray(out.standing) ? out.standing.filter((s) => !s.wouldRemove) : [];
  const verb = out.dryRun ? "would remove" : "removed";
  const head = `worktree orphans: ${found} found, ${out.dryRun ? `${found - standing.length} ${verb}` : `${removed} ${verb}`}, ${standing.length} still standing`;
  if (!standing.length) return head;
  return `${head}: ${standing.map((s) => `${s.path} (${s.why})`).join("; ")}`;
}
