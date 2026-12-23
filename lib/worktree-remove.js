// Taking a worktree off this disk, in the ONE place that does it.
//
// Two callers arrive here: the row's ✕ (POST /api/worktree/delete), and the answer a CHECKING agent gives when the
// branch's own change is already on the base (lib/verify-prompt.js). Every rule about WHETHER a tree may go is in
// `deleteWorktreeRow` too, so a second caller cannot arrive one guard short of the first: the reader's lock, a live
// agent in the tree, and the project's own checkout are refused here rather than in the route.
//
// The order is deliberate, and each step exists because of a bug it fixed:
//   0. every directory link inside the tree is unlinked FIRST (lib/junction-links.js). `git worktree remove` recurses
//      THROUGH a junction, so a tree whose `node_modules` is a junction onto the primary checkout's own takes the
//      primary's dependencies with it - measured: 18 of 18 entries gone, dot-prefixed first, exit 0 and no complaint.
//      A link that will not come out refuses the removal rather than letting either step below run;
//   1. the folder goes to the Windows Recycle Bin (recoverable) while git still knows the tree, so a mistaken delete
//      can be undone for as long as Windows keeps it;
//   2. `git worktree remove --force` empties the tree and drops git's own record. Its LAST step is the rmdir, and on
//      Windows that fails whenever a process still has the folder as its working directory - which a worktree
//      routinely is, because the agent that built it, an editor, or a panel started from it is still running. So
//      "failed to delete ...: Permission denied" does NOT mean the worktree survived: by then the files and the
//      record are gone and only an EMPTY folder is left. That is why the error is not taken as a fact about the tree
//      - git's listing is;
//   3. what git still lists is the arbiter. A tree git still reports is still real and the caller must hear a
//      failure; a tree it no longer lists is gone, and only the folder can disagree;
//   4. a PERMISSION-DENIED step is retried: five attempts inside about twenty seconds (RETRY_DELAYS_MS). A holder is
//      routinely a run that is a second away from exiting, and answering a reader "another process holds it" after
//      one try is what left landed trees on this disk. Any other error is not retried - it is a fact about the tree,
//      not a race with a holder;
//   5. when the folder is STILL STANDING after those attempts, the removal FAILED: the answer names the path and the
//      error, the branch is left intact, and the tree is recorded in `leftoversFile` so the next boot sweep
//      (lib/cleanup-run.js `sweepStandingRemovals`) tries it again. A tree on disk whose branch was deleted is the
//      useless state this rule exists to stop - clean, branchless, and impossible to land from.
// The panel's child supervisor: every helper here carries a hard ceiling for its kind and is killed with
// its tree at the deadline, when its scope settles and on shutdown (lib/child-tree.js).
import { childExec } from "./child-tree.js";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm, stat } from "node:fs/promises";
import path from "node:path";
import { worktreeList } from "./project.js";
import { jobTreePath } from "./job-trees.js";
import { isLiveJobStatus } from "./jobs.js";
import { linkRefusal, unlinkLinkedDirs } from "./junction-links.js";

const execP = childExec;

export const cleanPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
const stillThere = (target) => stat(target).then((s) => s.isDirectory()).catch(() => false);

/**
 * How a refusal Windows answers once is retried: FIVE attempts inside about TWENTY seconds. The numbers are the
 * waits, not the count - 0 + 2 + 4 + 6 + 8 = 20s of backoff across five attempts, which is long enough for a run that
 * is exiting to let go of its cwd and short enough for a reader's ✕ to stay a click rather than a hang.
 */
export const RETRY_DELAYS_MS = [0, 2_000, 4_000, 6_000, 8_000];

/**
 * The ONE error shape that is retried. "Permission denied" and its friends mean a HOLDER: another process has the
 * folder, an antivirus has the file, the file is memory-mapped. Those can clear on their own. A missing repository, a
 * bad path or a refused link cannot, and retrying them only delays the sentence the reader needs.
 */
const HELD_RE = /failed to delete|permission denied|being used by another process|resource busy|EBUSY|EPERM|EACCES/i;
export const heldByAnotherProcess = (error) => HELD_RE.test(String(error || ""));

/**
 * Run one removal attempt, and run it again only while the error says a process is holding the target.
 *
 * `attempt(n)` answers `{ ok: true, ... }` or `{ ok: false, error }`, and may throw (a child process that failed
 * usually does). The answer always carries `attempts`, and on a failure it carries the last error VERBATIM: the
 * caller's sentence is the reader's only evidence of what went wrong, so nothing here rewrites it.
 */
export async function removeWithRetry({ path: target = "", attempt, delays = RETRY_DELAYS_MS, sleep = sleepMs, onLog = () => {} } = {}) {
  const waits = Array.isArray(delays) && delays.length ? delays : RETRY_DELAYS_MS;
  const where = String(target || "");
  if (typeof attempt !== "function") {
    return { ok: false, path: where, attempts: 0, error: "removeWithRetry needs an attempt function" };
  }
  let last = "";
  let lastStep = null;
  let attempts = 0;
  for (let i = 0; i < waits.length; i += 1) {
    const wait = Number(waits[i]) || 0;
    if (wait > 0) await sleep(wait);
    attempts += 1;
    let step;
    try {
      step = await attempt(attempts);
    } catch (e) {
      step = { ok: false, error: String((e && e.message) || e) };
    }
    if (step && step.ok !== false) return { ...step, ok: true, path: String(step.path || where), attempts, error: "" };
    lastStep = step && typeof step === "object" ? step : null;
    last = String((step && step.error) || "the removal returned no reason");
    const held = heldByAnotherProcess(last);
    const more = i + 1 < waits.length;
    onLog(
      `worktree removal: attempt ${attempts}/${waits.length} on ${where} failed: ${last}` +
        (held && more ? ` - retrying in ${Number(waits[i + 1]) || 0}ms` : ""),
    );
    // The failed step's own facts (git's words, what git still lists) travel with the answer, so the caller's
    // sentence can be built from them rather than from the error string alone.
    const facts = lastStep ? { ...lastStep } : {};
    if (!held) return { ...facts, ok: false, path: where, attempts, retried: attempts > 1, held: false, error: last };
  }
  const facts = lastStep ? { ...lastStep } : {};
  return { ...facts, ok: false, path: where, attempts, retried: attempts > 1, held: true, error: last };
}

// ---- the record of what is still standing ------------------------------------------------------------------------

/** The ledger of trees a removal failed to take, kept beside the panel's other state files. */
export const LEFTOVERS_FILE = "worktree-removals.json";
const LEFTOVERS_KEPT = 50;

/** What the ledger holds. A missing, empty or corrupt file reads as "nothing standing", never as a throw. */
export function readLeftovers(file) {
  if (!file) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.trees) ? parsed.trees : [];
    return list.filter((e) => e && typeof e === "object" && String(e.path || "").trim());
  } catch {
    return [];
  }
}

function writeLeftovers(file, list) {
  if (!file) return [];
  const kept = list.slice(-LEFTOVERS_KEPT);
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(kept, null, 2)}\n`, "utf8");
    renameSync(tmp, file);
  } catch {
    /* best effort: the ledger is what a LATER boot reads, never what this answer depends on */
  }
  return kept;
}

/**
 * Record a tree that is still standing, so the next boot tries it again. One entry per path (a second failure
 * replaces the first, with the newest error and attempt count), newest kept last, capped - the file is state, not a
 * log.
 */
export function recordLeftover(file, entry = {}, { now = new Date() } = {}) {
  const target = String(entry.path || "").trim();
  if (!file || !target) return readLeftovers(file);
  const key = cleanPath(target).toLowerCase();
  const previous = readLeftovers(file).find((e) => cleanPath(e.path).toLowerCase() === key) || null;
  const list = readLeftovers(file).filter((e) => cleanPath(e.path).toLowerCase() !== key);
  list.push({
    path: cleanPath(target),
    project: String(entry.project || previous?.project || ""),
    projectPath: cleanPath(entry.projectPath || previous?.projectPath || ""),
    branch: entry.branch ? String(entry.branch) : previous?.branch || null,
    // THE CUT'S OWN RECORD OF WHAT IT MADE (queue row 1483). `cutMadeBranch` is true only when the cleanup that
    // wrote this entry KNOWS its `git worktree add -b` created the branch - a branch that stood before the cut is
    // somebody else's and never carries it. `startSha` is the commit the cut started from, and it is what lets the
    // next boot prove the ref still points where the cut left it. Both travel through a later failure (the same tree
    // recorded again by a caller that does not know them) exactly as `branch` does.
    cutMadeBranch: Boolean(entry.cutMadeBranch) || (!("cutMadeBranch" in entry) && Boolean(previous?.cutMadeBranch)),
    startSha: entry.startSha ? String(entry.startSha).toLowerCase() : previous?.startSha || null,
    error: String(entry.error || "").trim(),
    attempts: Number(entry.attempts) || 0,
    // The first time this tree was seen standing survives the retries: "how long has this been stuck" is the question
    // a ledger entry is read to answer, and a record that reset it on every boot would answer nothing.
    firstAt: String(entry.firstAt || previous?.firstAt || (now instanceof Date ? now.toISOString() : now)),
    at: now instanceof Date ? now.toISOString() : String(now),
  });
  return writeLeftovers(file, list);
}

/** Drop one tree from the ledger: it is gone, or nothing can be done about it any more. */
export function forgetLeftover(file, target) {
  const key = cleanPath(target || "").toLowerCase();
  if (!file || !key) return readLeftovers(file);
  return writeLeftovers(
    file,
    readLeftovers(file).filter((e) => cleanPath(e.path).toLowerCase() !== key),
  );
}

// Whether a path is the panel's own working directory, or inside it: a panel started from a worktree cannot delete
// that worktree while it runs, and "restart the panel" is the only useful thing to say.
export function holdsCwd(target, cwd) {
  const a = cleanPath(target).toLowerCase();
  const b = cleanPath(cwd).toLowerCase();
  return Boolean(b) && (b === a || b.startsWith(`${a}/`));
}

/** Remove one folder now, answering WHETHER it went and WHY it did not - the retry loop needs both. */
async function removeDirNow(target) {
  let error = "";
  try {
    await rm(target, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
  } catch (e) {
    error = String((e && e.message) || e);
  }
  if (!(await stillThere(target))) return { ok: true, error: "" };
  // No error of its own (a folder that reappeared, or one `rm` skipped) is still a holder: the folder is there.
  return { ok: false, error: error || "the folder is still there" };
}

// The filesystem/git half, with no opinion about whether it was allowed: the caller has decided that. Returns the
// facts the response body and the card are built from, and never throws for a removal that half-happened.
//
// `removeDir` is the folder half's own seam, for the reason `run` is git's: a test that has to watch a Permission
// denial exhaust its retries cannot make Windows hold a directory for twenty seconds, and the refusal is the one
// behaviour that only shows up under a holder. Nothing else ever passes it.
export async function removeWorktreeDir({
  projectPath,
  target,
  platform = process.platform,
  onLog = () => {},
  retryDelays = RETRY_DELAYS_MS,
  sleep = sleepMs,
  run = execP,
  removeDir = removeDirNow,
  leftoversFile = "",
  branch = "",
} = {}) {
  const projectDir = String(projectPath || "").trim();
  const tree = path.resolve(String(target || "").trim());
  if (!projectDir || !tree) return { ok: false, status: 400, error: "projectPath and target are required" };

  // The links come out FIRST, before either step below can walk the tree. This is not a tidy-up: on git 2.53
  // `git worktree remove` recurses THROUGH a junction, so a tree prepared by this fleet - `node_modules` junctioned
  // onto the primary checkout's own - loses the PRIMARY's dependencies, not the tree's (measured: every entry gone,
  // dot-prefixed first, with the command reporting success). git 2.56.1 does not follow the link: it drops the record
  // and leaves the tree standing, so on that git the unlink is what lets the removal finish. The recycle step is no
  // substitute on either git: it is best effort by design, and its fallback is that same git call. A link that will
  // not come out is a refusal, because the next thing to touch the tree would delete through it.
  const links = await unlinkLinkedDirs(tree, { onLog });
  const linkBlock = linkRefusal(links);
  if (linkBlock) {
    onLog(`worktree delete refused for ${tree}: ${linkBlock}`);
    return {
      ok: false,
      status: 500,
      error: `could not remove the worktree: ${linkBlock}`,
      path: tree,
      linkBlocked: true,
      links: links.links,
      unlinked: links.unlinked,
    };
  }

  // Recycle first: a mistaken click is recoverable from the Recycle Bin for as long as Windows keeps it.
  // `git worktree remove --force` is the fallback when the shell cannot reach the Recycle Bin.
  const psCommand =
    "Add-Type -AssemblyName Microsoft.VisualBasic; " +
    `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${tree.replace(/'/g, "''")}','OnlyErrorDialogs','SendToRecycleBin')`;
  // Recorded before anything is deleted: the response should say whether this call removed a directory or merely
  // cleaned up the panel's record of one that was already gone.
  const hadDirectory = await stillThere(tree);
  let recycled = false;
  let recycleError = null;
  if (platform === "win32" && hadDirectory) {
    try {
      await run("powershell", ["-NoProfile", "-NonInteractive", "-Command", psCommand], { timeout: 90_000, windowsHide: true });
      recycled = !(await stillThere(tree));
      if (!recycled) recycleError = "the Recycle Bin refused it - the directory is still there";
    } catch (e) {
      recycleError = String((e && e.message) || e);
    }
  }

  // ONE attempt at git's own removal. It answers ok only when git no longer lists the tree, which is the arbiter: the
  // LAST step of `git worktree remove` is the rmdir, so its failure does not by itself mean the worktree survived.
  const removeFromGit = async () => {
    if (!(await stillThere(tree))) {
      // A TREE THE RECYCLE BIN TOOK IS GONE FROM DISK BUT STILL REGISTERED. Its folder is in the Recycle Bin, so this
      // branch used to return at once - and `git worktree list` went on naming a worktree that no longer existed, as
      // PRUNABLE, until something else pruned it. `test/verify-sweep.test.js` asserts the listing after a landed row
      // is swept, and on this host (where the Recycle Bin answers) it read "feat/landed" for a tree whose folder was
      // already gone: a deterministic red on main, measured for row 1142, with nothing else running. The prune is the
      // missing half of the recycle step, and the listing is read again so `stillRegistered` stays the truth.
      await run("git", ["-C", projectDir, "worktree", "prune"], { timeout: 30_000, windowsHide: true }).catch(() => {});
      const listing = await worktreeList(projectDir).catch(() => null);
      const stillRegistered = listing ? listing.some((w) => path.resolve(w.path) === tree) : null;
      return { ok: true, gitError: null, stillRegistered };
    }
    let gitError = null;
    try {
      await run("git", ["-C", projectDir, "worktree", "remove", "--force", tree], { timeout: 90_000, windowsHide: true });
    } catch (e) {
      gitError = String((e && e.message) || e);
    }
    await run("git", ["-C", projectDir, "worktree", "prune"], { timeout: 30_000, windowsHide: true }).catch(() => {});
    const listing = await worktreeList(projectDir).catch(() => null);
    const stillRegistered = listing ? listing.some((w) => path.resolve(w.path) === tree) : null;
    if (stillRegistered === true) {
      // git never let go of it: the worktree is still real, so the row has to stay and the caller has to hear a
      // failure rather than a claim of deletion. The last line of git's own words is the sentence the reader gets.
      const why = String(gitError || "git still lists it")
        .trim()
        .split("\n")
        .filter(Boolean)
        .pop();
      return { ok: false, error: `could not remove the worktree: ${why}`, gitError, stillRegistered };
    }
    if (stillRegistered === null && (await stillThere(tree)) && gitError && !heldByAnotherProcess(gitError)) {
      // git's listing could not be read AND its removal failed for some other reason: nothing here proves the
      // worktree is gone, so do not pretend it is. Not retryable - that error is not a holder.
      return { ok: false, error: `could not remove the worktree: ${gitError}`, gitError, stillRegistered };
    }
    return { ok: true, gitError, stillRegistered };
  };
  const gitStep = await removeWithRetry({ path: tree, attempt: removeFromGit, delays: retryDelays, sleep, onLog });
  const gitError = gitStep.gitError ?? null;
  const stillRegistered = gitStep.stillRegistered ?? null;
  if (!gitStep.ok) {
    const attempts = gitStep.attempts;
    const why = `${cleanPath(tree)}: the worktree was NOT removed after ${attempts} attempt${attempts === 1 ? "" : "s"}: ${gitStep.error}`;
    onLog(`worktree removal failed: ${why}`);
    recordLeftover(leftoversFile, { path: tree, projectPath: projectDir, branch, error: gitStep.error, attempts });
    return {
      ok: false,
      status: 500,
      error: why,
      path: cleanPath(tree),
      attempts,
      retried: attempts > 1,
      step: "the worktree removal",
      recycled,
      recycleError,
      gitError,
      stillRegistered,
    };
  }

  // Only the folder can disagree now, and it is retried on the same clock: a folder a process still holds is exactly
  // the Permission-denied case, and the retry is what lets a run that has just exited release it.
  const folder = await removeWithRetry({ path: tree, attempt: () => removeDir(tree), delays: retryDelays, sleep, onLog });
  if (!folder.ok) {
    // The tree is still STANDING, so this removal failed and the branch must stay: a tree on disk with its branch
    // gone is the useless state this module exists to prevent (clean, branchless, and nothing left to land).
    const panelHolds = holdsCwd(tree, process.cwd());
    const attempts = folder.attempts;
    const why = `${cleanPath(tree)}: the worktree record is gone but the FOLDER is still on disk after ${attempts} attempt${attempts === 1 ? "" : "s"}: ${folder.error}`;
    onLog(`worktree removal failed: ${why}${panelHolds ? " (this panel was started from that folder)" : ""}`);
    recordLeftover(leftoversFile, { path: tree, projectPath: projectDir, branch, error: folder.error, attempts });
    return {
      ok: false,
      status: 500,
      error: why,
      path: cleanPath(tree),
      attempts,
      retried: attempts > 1,
      step: "the leftover folder",
      dirLeft: true,
      leftStanding: true,
      panelHolds,
      recycled,
      recycleError,
      gitError,
      stillRegistered,
    };
  }

  // It went: the record is clean, and a tree that was standing from an earlier failure is no longer a leftover.
  forgetLeftover(leftoversFile, tree);
  return {
    ok: true,
    recycled,
    // The directory links that were taken out of the way before anything walked the tree - the panel's answer to
    // "why did removing that tree not eat the primary checkout's node_modules".
    unlinked: links.unlinked,
    links: links.links,
    // The Recycle Bin is best effort: when it declined, say why and let the card say the files are gone permanently
    // instead of promising recoverability that does not exist.
    recycleError,
    path: cleanPath(tree),
    // How many attempts the removal took: 1 is the ordinary answer, more means a holder let go inside the retry.
    attempts: gitStep.attempts,
    folderAttempts: folder.attempts,
    // The folder was already gone when this ran: say so rather than pretending we removed it.
    alreadyGone: !hadDirectory,
    gitError,
    stillRegistered,
  };
}

// ---- a cut that FAILED ----------------------------------------------------------------------------------------
//
// CLEAN UP WHAT A FAILED CUT MADE (queue row 1468). A `git worktree add` killed at its ceiling leaves a REAL
// worktree, not a scratch folder: git registers it before it checks anything out, so `git worktree list` names it and
// marks it `locked initializing`, the directory carries whatever the checkout had written (measured on git 2.56.1 by
// killing the add mid-checkout: 522 of 3,000 files, and every missing file reads as a deletion), and the branch it
// made sits at the commit it was cut from.
//
// Two shapes come out of that, and both are wrong to leave for the next attempt:
//
//   * the PARTIAL tree is dirty with no commit, which lib/reuse-policy.js reads as a RECOVERY and a resume writes
//     over a half-written checkout;
//   * the COMPLETE tree - the checkout finished and the kill landed after it - is clean with 0 commits of its own,
//     which is exactly the FINISHED shape `landedTreeOf` refuses a burst of new work for: "the tree ... is already
//     finished (NO COMMITS, branch ..., 0 commits ahead of main)". That is the refusal this half of the row closes.
//
// So the panel removes what its own cut made, before anything can read it:
//
//   1. the folder and git's registration through `git worktree remove --force --force`. TWO forces: a killed add
//      leaves the `locked initializing` state, and one force is refused by name ("use 'remove -f -f' to override");
//   2. `git worktree prune` for a record git has already half-lost, and the listing read back - the same arbiter
//      the remover above uses;
//   3. the FOLDER alone if git still lists it (a process can hold a directory git has finished with);
//   4. the BRANCH only when this cut created it AND it still points at the commit the cut started from. A branch that
//      carries a commit of its own, or one that stood before this cut, is somebody's work and is left exactly as it
//      is - a failed cut must never delete a feature branch it did not make.
//
// A cleanup that cannot finish is recorded in the leftovers ledger, so the next boot's sweep (lib/cleanup-run.js
// `sweepStandingRemovals`) tries it again instead of the reader being told to remove a directory by hand.

/**
 * Remove the half-cut tree a failed `git worktree add` left, and answer with a sentence the cut's own error carries.
 *
 * `createdBranch` says whether the cut made the branch (`git worktree add -b`) or stood on one that was already
 * there. `startSha` is the commit the cut started from: the branch is only deleted while it still points at it, which
 * is the one state in which nothing of anybody's has been committed in it. `run` and `removeDir` are the same seams
 * `removeWorktreeDir` has, for the same reason.
 */
export async function discardHalfCutTree({
  projectPath,
  target,
  branch = "",
  startSha = "",
  createdBranch = false,
  onLog = () => {},
  run = execP,
  removeDir = removeDirNow,
  leftoversFile = "",
} = {}) {
  const projectDir = String(projectPath || "").trim();
  const tree = path.resolve(String(target || "").trim());
  const name = String(branch || "").trim();
  if (!projectDir || !target) return { ok: false, anything: false, error: "projectPath and target are required", sentence: "" };
  if (path.resolve(projectDir) === tree) {
    return { ok: false, anything: false, error: "that is the project's own checkout, not a tree a cut made", sentence: "" };
  }
  // A panel started FROM the tree cannot remove it, and saying so is better than a half removal.
  if (holdsCwd(tree, process.cwd())) {
    const error = "this panel was started from that folder, so it cannot remove it while it runs";
    onLog(`half-cut cleanup refused for ${cleanPath(tree)}: ${error}`);
    return { ok: false, anything: true, path: cleanPath(tree), error, sentence: `the half-cut tree is still there: ${error}` };
  }

  // git's listing is the arbiter, before anything is deleted: a directory git does not know at a path a cut was
  // about to use is either absent (nothing to do) or somebody else's (not this act's to remove).
  const listing = await worktreeList(projectDir).catch(() => null);
  if (listing === null) {
    const error = "git's worktree listing could not be read, so nothing was removed";
    onLog(`half-cut cleanup refused for ${cleanPath(tree)}: ${error}`);
    return { ok: false, anything: true, path: cleanPath(tree), error, sentence: `the half-cut tree may still be there: ${error}` };
  }
  const registered = listing.some((w) => w && w.path && path.resolve(w.path) === tree);
  const existed = await stillThere(tree);
  if (!registered && !existed) {
    onLog(`half-cut cleanup: ${cleanPath(tree)} was never made - nothing to remove`);
    return { ok: true, anything: false, path: cleanPath(tree), removedDirectory: false, removedBranch: false, stillStanding: false, error: "", sentence: "nothing had been made yet, so nothing was left behind" };
  }

  // 1 + 2. git's own removal, twice-forced for the `locked initializing` a killed add leaves, then the prune that
  // clears a record whose directory git has already lost. Its failure is not the answer - the listing is.
  let gitError = "";
  if (registered) {
    try {
      await run("git", ["-C", projectDir, "worktree", "remove", "--force", "--force", tree], { timeout: 60_000, windowsHide: true });
    } catch (e) {
      gitError = String((e && e.message) || e);
    }
  }
  await run("git", ["-C", projectDir, "worktree", "prune"], { timeout: 30_000, windowsHide: true }).catch(() => {});

  // 3. The folder alone, when git has let go of it but it is still on disk. A half-written checkout is not the
  // reader's work, so it is deleted outright rather than sent to the Recycle Bin (that step is for a mistaken click).
  let dirError = "";
  if (await stillThere(tree)) {
    const gone = await removeDir(tree);
    if (!gone.ok) dirError = String(gone.error || "the folder is still there");
  }
  await run("git", ["-C", projectDir, "worktree", "prune"], { timeout: 30_000, windowsHide: true }).catch(() => {});
  const after = await worktreeList(projectDir).catch(() => null);
  const stillRegistered = after ? after.some((w) => w && w.path && path.resolve(w.path) === tree) : null;
  const stillStanding = (await stillThere(tree)) || stillRegistered === true;

  if (stillStanding) {
    const error = gitError || dirError || "git still lists it";
    onLog(`half-cut cleanup failed for ${cleanPath(tree)}: ${error}`);
    // THE BRANCH THE CUT MADE IS WRITTEN WITH THE TREE (queue row 1483). The cleanup above could not delete it, so
    // the next boot's sweep has to know BOTH that this cut made it and the commit it was cut from - otherwise it can
    // clear the directory and still leave a 0-commit ref that makes the next cut under the same name answer
    // "already exists". A branch that stood before the cut carries neither field, and the sweep never deletes it.
    recordLeftover(leftoversFile, {
      path: tree,
      projectPath: projectDir,
      branch: name,
      cutMadeBranch: Boolean(name && createdBranch),
      startSha: name && createdBranch ? String(startSha || "").trim() : null,
      error,
      attempts: 1,
    });
    return {
      ok: false,
      anything: true,
      path: cleanPath(tree),
      removedDirectory: false,
      removedBranch: false,
      stillStanding: true,
      gitError,
      error,
      sentence: `the half-cut tree ${cleanPath(tree)} could not be removed (${error}), so it is still standing and the next attempt may read it as finished`,
    };
  }

  // 4. The branch, only while it is still exactly what the cut made. Deleting it is what lets a NAMED cut (a round,
  // a child, a feature container) be attempted again: `git worktree add -b` refuses a branch that already exists.
  let removedBranch = false;
  let branchKept = "";
  if (name && createdBranch) {
    let tip = "";
    try {
      const { stdout } = await run("git", ["-C", projectDir, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`], { timeout: 30_000, windowsHide: true });
      tip = String(stdout || "").trim().toLowerCase();
    } catch {
      tip = ""; // no such branch: the add was killed before it made one
    }
    const started = String(startSha || "").trim().toLowerCase();
    if (tip && (!started || tip === started)) {
      try {
        await run("git", ["-C", projectDir, "branch", "-D", name], { timeout: 30_000, windowsHide: true });
        removedBranch = true;
      } catch (e) {
        branchKept = String((e && e.message) || e);
      }
    } else if (tip) {
      branchKept = `it carries a commit of its own (${tip.slice(0, 8)}), not the ${started ? started.slice(0, 8) : "(unknown)"} it was cut from`;
    }
  } else if (name) {
    branchKept = "it stood before this cut, so it is not this cleanup's to delete";
  }
  forgetLeftover(leftoversFile, tree);
  onLog(
    `half-cut cleanup: ${cleanPath(tree)} removed (directory${registered ? " and git's record" : ""}${removedBranch ? `, branch ${name}` : ""})` +
      `${branchKept ? ` - the branch ${name} was kept: ${branchKept}` : ""}`,
  );
  return {
    ok: true,
    anything: true,
    path: cleanPath(tree),
    removedDirectory: true,
    removedRegistration: registered,
    removedBranch,
    branchKept: branchKept || null,
    stillStanding: false,
    gitError,
    error: "",
    sentence:
      `the half-cut tree ${cleanPath(tree)} was removed (its directory${registered ? " and git's worktree record" : ""}` +
      `${removedBranch ? `, and the branch ${name} this cut made` : ""})` +
      `${branchKept ? `; the branch ${name} was kept because ${branchKept}` : ""}`,
  };
}

// ---- the branch a leftover tree left behind ----------------------------------------------------------------------
//
// A CLEANUP THAT COULD NOT FINISH LEAVES TWO THINGS, AND ONLY ONE OF THEM WAS BEING TAKEN (queue row 1483).
// `discardHalfCutTree` above takes the directory AND the branch while it can. When it cannot finish - a locked file,
// a junction, a busy handle - it records the tree in the leftovers ledger, and the next boot's sweep
// (lib/cleanup-run.js `sweepStandingRemovals`) clears the DIRECTORY through `deleteWorktreeRow`, which never deletes a
// branch. So the 0-commit ref survives a directory that is gone, and the next cut under the same phrase is refused
// with `fatal: a branch named ... already exists` - the dead end row 1468 closed for a cut that could clean up after
// itself, reopened for one that could not.
//
// This is the missing half, and it deletes on the SAME proof row 1468 uses, read from the ledger the cut wrote:
//
//   * THE CUT MADE THE BRANCH. The entry carries `cutMadeBranch`, written only by a cleanup whose own
//     `git worktree add -b` created it. A branch that stood before the cut is never deleted by this act, because no
//     record says the cut made it - "somebody's branch with nothing on it yet" and "a ref a dead cut left" look
//     identical in git, and only the cut's own record can tell them apart.
//   * NOTHING USED IT. The ref still points at the commit the cut started from, or it carries 0 commits ahead of the
//     base the cut started from. One `rev-list --count <base>..<tip>` answers both: 0 is "nothing of its own".
//   * NOTHING HOLDS IT. A branch any registered worktree still has checked out, or one a live run is working on, is
//     left exactly as it is - those are the two ways a branch can be in use while its tree is not.
//
// The delete is a compare-and-set on the exact commit the proof was about (`git update-ref -d <ref> <sha>`), so a
// commit that lands between the read and the delete refuses it instead of being thrown away. There is no force flag
// and no `branch -D`.

/**
 * Delete the ref a failed cut left, when the ledger proves the cut made it and nothing has used it.
 *
 * Answers `{ ok, branch, deleted, kept, tip, base, proof }`. `kept` is the sentence a sweep prints for a branch it
 * left alone; `ok` is false only when git was asked to delete and refused. `run` is the same seam the rest of this
 * module has.
 */
export async function deleteUnusedCutBranch({
  projectPath,
  treePath = "",
  branch = "",
  startSha = "",
  base = "",
  mainBranch = "",
  cutMadeBranch = false,
  jobs = null,
  run = execP,
  onLog = () => {},
} = {}) {
  const projectDir = String(projectPath || "").trim();
  const name = String(branch || "").trim();
  const tree = String(treePath || "").trim();
  const started = String(startSha || "").trim().toLowerCase();
  const answer = (extra) => ({ ok: true, branch: name, deleted: false, tip: extra.tip || "", base: extra.base || "", proof: "", ...extra });
  if (!projectDir || !name) return { ok: false, branch: name, deleted: false, error: "projectPath and branch are required" };
  // THE ONE RECORD THAT AUTHORIZES THE DELETE. Without it this is a branch nobody can prove a cut made, and the sweep
  // has no business deleting it however empty it looks.
  if (!cutMadeBranch) {
    return answer({ kept: "no record says this cut made the branch, so it is not the sweep's to delete" });
  }
  // A name that would read as a flag, or the project's own main branch, is never this act's.
  if (name.startsWith("-")) return answer({ kept: `"${name}" is not a branch name this act will pass to git` });
  const main = String(mainBranch || "").trim();
  if (main && name === main) return answer({ kept: `it is the project's main branch (${main})` });

  // HELD BY A REGISTERED WORKTREE: git allows a branch in one worktree at a time, so any registration naming it (or
  // the leftover path itself, which a remover that answered ok should have dropped) is a live holder. An unreadable
  // listing is not an empty one - with no proof of what is registered, the branch is kept.
  const listing = await worktreeList(projectDir).catch(() => null);
  if (listing === null) {
    return answer({ kept: "git's worktree listing could not be read, so the branch may still be checked out" });
  }
  const held = listing.find(
    (w) =>
      w &&
      ((w.branch && String(w.branch).trim() === name) || (tree && w.path && path.resolve(w.path) === path.resolve(tree))),
  );
  if (held) return answer({ kept: `a registered worktree still holds it (${cleanPath(held.path)})` });

  // HELD BY A LIVE RUN: the same question `deleteWorktreeRow` asks about a tree, asked about the branch.
  const live = (jobs?.list?.() || []).find(
    (j) =>
      j &&
      isLiveJobStatus(j.status) &&
      (String(j.branch || "").trim() === name ||
        (tree && jobTreePath(j) && path.resolve(jobTreePath(j)) === path.resolve(tree))),
  );
  if (live) return answer({ kept: `a live run holds it (${live.id || live.thread || "unnamed"})` });

  // THE REF ITSELF. No ref is a branch already gone: the retry this act exists for can be made.
  let tip = "";
  try {
    const { stdout } = await run("git", ["-C", projectDir, "rev-parse", "--verify", "--quiet", `refs/heads/${name}`], {
      timeout: 30_000,
      windowsHide: true,
    });
    tip = String(stdout || "").trim().toLowerCase();
  } catch {
    tip = "";
  }
  if (!tip) return answer({ gone: true, kept: "the branch was already gone" });

  // THE BASE IT IS MEASURED AGAINST: the commit the cut started from when the record names it, then the tree's
  // recorded parent (the branch a child tree was cut from, whose own commits are legitimately behind this one), then
  // the project's main branch. A base that cannot be resolved is not a base - the branch is kept.
  const baseRef = started || String(base || "").trim() || main;
  if (!baseRef) {
    return answer({ tip, kept: "neither the cut's start commit nor a base branch was recorded, so the branch cannot be proved empty" });
  }
  const count = await (async () => {
    try {
      const { stdout } = await run("git", ["-C", projectDir, "rev-list", "--count", `${baseRef}..${tip}`], {
        timeout: 30_000,
        windowsHide: true,
      });
      return { ok: true, out: String(stdout || "").trim() };
    } catch (e) {
      return { ok: false, err: String((e && e.message) || e) };
    }
  })();
  // A base may be a branch NAME or a commit: the sentence says whichever it is, and a commit is short enough to read.
  const baseText = /^[0-9a-f]{40}$/.test(baseRef) ? baseRef.slice(0, 8) : baseRef;
  const ahead = count.ok ? Number(count.out) : NaN;
  if (!count.ok || !Number.isFinite(ahead)) {
    return answer({ tip, base: baseRef, kept: `git could not count the commits ${name} carries ahead of ${baseText}: ${String(count.err || count.out || "no answer").trim().split("\n").pop()}` });
  }
  if (ahead > 0) {
    // A BRANCH WITH A COMMIT OF ITS OWN IS NEVER DELETED, whatever the directory looked like. The sentence names the
    // count and the commit so the reader can see what was kept and why.
    return answer({
      tip,
      base: baseRef,
      ahead,
      kept: `it carries ${ahead} commit${ahead === 1 ? "" : "s"} of its own (${tip.slice(0, 8)}) ahead of ${baseText}`,
    });
  }

  // THE DELETE, PINNED TO THE COMMIT THE PROOF WAS ABOUT. `started && tip === started` is the cut's own start commit;
  // 0 ahead of the base is the same fact read by history. Either way the ref must still be at `tip` or the delete is
  // refused by git itself - which is what stops a commit landing in the gap from being thrown away.
  const proof = started && tip === started ? `still at the commit the cut started from (${started.slice(0, 8)})` : `0 commits ahead of ${baseText}`;
  try {
    await run("git", ["-C", projectDir, "update-ref", "-d", `refs/heads/${name}`, tip], { timeout: 30_000, windowsHide: true });
  } catch (e) {
    const why = String((e && e.message) || e).trim().split("\n").pop();
    onLog(`branch cleanup: could not delete ${name} (${cleanPath(tree)}): ${why}`);
    return { ok: false, branch: name, deleted: false, tip, base: baseRef, error: `could not delete the branch ${name}: ${why}` };
  }
  onLog(`branch cleanup: deleted ${name} (${proof}) - the ref a cut that could not clean up after itself left behind`);
  return { ok: true, branch: name, deleted: true, tip, base: baseRef, proof, kept: "" };
}

// The whole act for one row: the guards every caller must pass, then the removal. `jobs.list()` is the panel's own
// answer to "is an agent running in that tree"; `locks.check` is the reader's answer to "may anything delete it".
// `platform` is only ever overridden by a test: the Recycle Bin step is Windows' own act and a test that moved its
// fixture there would be filling the reader's Recycle Bin with scratch repos. `run`, `retryDelays` and `sleep` are the
// same kind of seam for the retry: no test waits twenty seconds to watch a holder let go.
export async function deleteWorktreeRow({
  project,
  row,
  target,
  jobs,
  locks,
  onLog = () => {},
  platform = process.platform,
  retryDelays = RETRY_DELAYS_MS,
  sleep = sleepMs,
  run = execP,
  removeDir,
  leftoversFile = "",
} = {}) {
  if (!project || !project.path) return { ok: false, status: 404, error: `unknown project: ${project?.name || "(none)"}` };
  if (!row) return { ok: false, status: 404, error: `no worktree row for ${target || "(no path)"} in ${project.name}` };
  const tree = path.resolve(String(target || row.path || "").trim());
  if (path.resolve(project.path) === tree) {
    return { ok: false, status: 400, error: "that is the project's own checkout, not a worktree" };
  }
  // The reader's lock, before anything is even looked at: the row's ✕, a check agent's answer, a script that found
  // this module - every one of them arrives here, and every one of them is refused with the lock named. A silent
  // no-op would read as a broken button, so this is a 409 with the whole sentence (the board banners it).
  //
  // THE BRANCH A BRANCHLESS ROW HAS NOT READ YET. A branch lock is about the branch, never the row, and a placeholder
  // row (or one written before this read) carries no branch: checking with `branch: null` lets a tree cut on a locked
  // branch be deleted. One `git worktree list`, only when the row has no branch, names it from git's own registry;
  // a read that fails leaves the branch unknown and the tree lock still applies (nothing here can identify the branch
  // to refuse on).
  let branch = String(row.branch || "").trim();
  if (!branch && locks?.check) {
    const listed = await worktreeList(project.path).catch(() => null);
    const mine = (listed || []).find((w) => w && w.path && path.resolve(w.path) === tree);
    branch = String((mine && mine.branch) || "").trim();
  }
  const lock = locks?.check ? locks.check({ project: project.name, path: row.path, branch }) : { locked: false };
  if (lock.locked) {
    onLog(`worktree delete refused for ${row.path}: ${lock.reason}`);
    return { ok: false, status: 409, error: lock.reason, lock, path: cleanPath(tree) };
  }
  const busy = (jobs?.list?.() || []).find(
    (j) => isLiveJobStatus(j.status) && jobTreePath(j) && path.resolve(jobTreePath(j)) === tree,
  );
  if (busy) return { ok: false, status: 409, error: `an agent is running in that worktree (${busy.id})`, path: cleanPath(tree) };

  const out = await removeWorktreeDir({
    projectPath: project.path,
    target: tree,
    onLog,
    platform,
    retryDelays,
    sleep,
    run,
    removeDir,
    leftoversFile,
    branch: branch || "",
  });
  if (!out.ok) return { ...out, project: project.name, branch: branch || null };
  return {
    ...out,
    ok: true,
    name: row.name,
    branch: branch || null,
    // The key the panel and its rows use, so the browser can remove the right node. It is the STORE's path, not
    // `path.resolve()`: rows are keyed by the scanned path with forward slashes, and a resolved Windows path is a
    // different key - which is how a row survived its own deletion once already.
    rowPath: row.path,
  };
}
