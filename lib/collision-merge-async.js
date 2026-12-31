// THE MERGE PROBE'S ASYNC TWIN: the same question, the same answer, asked without holding the panel's only thread.
//
// WHY THIS FILE EXISTS (queue row 1715). `lib/collision-merge.js` `probePairMerge` runs a real `git merge-tree` PAIR per
// candidate - aFirst and bFirst - with `execFileSync`, so the sweep's merge question was one synchronous stretch of up
// to nine git processes per pair and six pairs per sweep (`COLLISION_PROBE_CAP`), inside a hold that opened NO phase.
// W17's latency gate read it, correctly, as `no synchronous phase`. This module is the twin row 1691 gave the evidence
// probe: the same steps through `execFile`, awaited, so git runs off the panel's thread while the sweep keeps its turn.
//
// ONE ANSWER, NOT TWO. Both twins answer the same shape - `{ok, at, repo, tips, mergeBase, aFirst, bFirst, a, b, error}`
// - and the parts most able to drift are literally the same code: `mergeConflictPaths` is imported from
// `lib/collision-merge.js` rather than copied, and every step below is the synchronous step with `await` in front of it,
// in the same order, over the same arguments. `test/collision-pair-probe.test.js` holds the two answers EQUAL, pair for
// pair, on a real repository - a clean pair (with both sides' tie-break facts), a conflicted pair (with its paths) and
// two refusals - because a verdict that changes with the thread model is a bug, not a refactor.
//
// WHERE THE TWIN LIVES, AND WHY NOT BESIDE ITS OTHER HALF. It belongs next to `probePairMerge` in
// `lib/collision-merge.js`, and it is not there because that module landed an hour before this row began (row 1691,
// PR #1763) and this row's lane does not include it. The split is a file boundary, not a second design: fold this
// function into `lib/collision-merge.js` the next time that file is open, and delete this one.
//
// WHAT WAS VERIFIED ABOUT A MERGE-TREE'S OUTPUT THROUGH THIS RUNNER, before anything below claims it (git 2.56.1,
// Windows, `node:child_process` `execFile` promisified): a `merge-tree --write-tree --name-only --no-messages` that
// CONFLICTS exits 1 and its stdout is still on the rejection - the resulting tree's oid on the first line and the
// conflicted paths under it - byte for byte what `execFileSync` hands its thrown error. A clean merge exits 0 and its
// stdout is the oid. A name git cannot resolve ALSO exits 1, with EMPTY stdout and git's own sentence on stderr, which
// is why no answer here is built from an exit code alone: both tips are resolved to commit SHAs before merge-tree is
// asked (`commitOf`), so a refusal is a refusal - `ok: false` with a sentence - and never a conflict with no paths.
// The exit code arrives in `error.code` as a NUMBER, which is the one shape difference `execFileSync` does not have.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mergeConflictPaths } from "./collision-merge.js";

const MAX_BUFFER = 8 * 1024 * 1024;

const execFileAsync = promisify(execFile);

const text = (value) => String(value ?? "").replace(/\r\n/g, "\n").trim();

// THE RUNNER, in the shape `lib/collision-merge.js` `gitAsync` has: same arguments, same environment (no credential
// prompt), same buffer ceiling, same mapping of a non-zero exit to `status`. A timeout or a missing binary has no exit
// code and reads `status: null` - "git could not answer" - which is never a conflict (1) and never a clean merge (0).
async function gitAsync(cwd, args, timeout) {
  try {
    const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      timeout,
      windowsHide: true,
      maxBuffer: MAX_BUFFER,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
    });
    return { status: 0, out: text(stdout), err: "" };
  } catch (error) {
    // `execFile`'s rejection carries the exit code in `code` (a number) where `execFileSync` throws one with `status`;
    // stdout and stderr ride on the same error object, which is what makes a conflicted merge-tree readable here.
    const code = typeof error?.code === "number" ? error.code : typeof error?.status === "number" ? error.status : null;
    return { status: code, out: text(error?.stdout), err: text(error?.stderr || error?.message) };
  }
}

async function commitOf(cwd, rev, timeout) {
  const want = text(rev);
  if (!want) return null;
  const run = await gitAsync(cwd, ["rev-parse", "--verify", "--quiet", `${want}^{commit}`], timeout);
  if (run.status !== 0) return null;
  const sha = run.out.split("\n").filter(Boolean).pop() || "";
  return /^[0-9a-f]{40,64}$/i.test(sha) ? sha.toLowerCase() : null;
}

async function direction(repo, ours, theirs, timeout) {
  const run = await gitAsync(repo, ["merge-tree", "--write-tree", "--name-only", "--no-messages", ours, theirs], timeout);
  if (run.status === 0) return { clean: true, conflicts: [], error: null };
  if (run.status === 1) return { clean: false, conflicts: mergeConflictPaths(run.out), error: null };
  return {
    clean: null,
    conflicts: [],
    error: text(run.err || run.out).split("\n")[0].slice(0, 300) || `git exited ${run.status === null ? "without a code" : run.status}`,
  };
}

/** The moment a side's line began: the oldest reflog entry for its branch, then its first own commit, then nothing. */
async function cutOf(repo, side, tip, base, timeout) {
  const branch = text(side?.branch).replace(/^refs\/heads\//, "");
  if (branch) {
    const log = await gitAsync(repo, ["reflog", "show", "--date=unix", "--format=%gd", `refs/heads/${branch}`], timeout);
    if (log.status === 0) {
      const lines = log.out.split("\n").map((line) => line.trim()).filter(Boolean);
      const oldest = lines[lines.length - 1] || "";
      const at = /@\{(\d{9,12})\}/.exec(oldest);
      if (at) return Number(at[1]) * 1000;
    }
  }
  if (!base) return null;
  const log = await gitAsync(repo, ["log", "--format=%ct", "--reverse", `${base}..${tip}`], timeout);
  if (log.status !== 0) return null;
  const first = log.out.split("\n").map((line) => line.trim()).find(Boolean);
  const stamp = Number(first);
  return Number.isFinite(stamp) && stamp > 0 ? stamp * 1000 : null;
}

async function sideFacts(repo, side, tip, base, timeout) {
  let commits = null;
  if (base) {
    const count = await gitAsync(repo, ["rev-list", "--count", `${base}..${tip}`], timeout);
    const n = Number(count.out);
    if (count.status === 0 && Number.isFinite(n) && n >= 0) commits = n;
  }
  return { commits, cutAt: await cutOf(repo, side, tip, base, timeout) };
}

// THE ONE FAILURE AND THE ONE ANSWER, in one place each: a caller reads a probe's shape without having to know which
// twin wrote it, and a field added here is added to both.
function pairFailure({ at, repo, error }) {
  return { ok: false, at, repo: repo || null, tips: null, mergeBase: null, aFirst: null, bFirst: null, a: null, b: null, error };
}

/**
 * Ask git about ONE pair, without blocking the loop. `pair.a` and `pair.b` are the record's sides (path, branch and the
 * scanned tip in `head`). Answers exactly what `probePairMerge` answers: `aFirst.clean` is `true`, `false`, or `null`
 * when git could not answer, and `ok` is false only when there is no repository or a tip the repository cannot resolve.
 */
export async function probePairMergeAsync(pair = {}, { timeout = 8000, now = () => new Date() } = {}) {
  const at = now().toISOString();
  const a = pair?.a || null;
  const b = pair?.b || null;
  const repo = text(a?.path || b?.path).replace(/\\/g, "/");
  const fail = (error) => pairFailure({ at, repo, error });
  if (!repo) return fail("the pair names no tree, so there is no repository to ask");
  const tipA = await commitOf(repo, a?.head || a?.branch, timeout);
  const tipB = await commitOf(repo, b?.head || b?.branch, timeout);
  if (!tipA || !tipB) {
    const which = !tipA ? a?.name || a?.branch || "the first side" : b?.name || b?.branch || "the second side";
    return fail(`the tip of ${which} does not resolve in ${repo}, so git cannot be asked`);
  }
  // A first means B merges ONTO A: git's first branch is the target of the merge, so A is passed first.
  const aFirst = await direction(repo, tipA, tipB, timeout);
  const bFirst = await direction(repo, tipB, tipA, timeout);
  const baseRun = await gitAsync(repo, ["merge-base", tipA, tipB], timeout);
  const mergeBase = baseRun.status === 0 ? baseRun.out.split("\n").map((l) => l.trim()).find(Boolean) || null : null;
  // The tie-break facts are only worth two more git calls when the answer is "either order is clean".
  const bothClean = aFirst.clean === true && bFirst.clean === true;
  return {
    ok: true,
    at,
    repo,
    tips: { a: tipA, b: tipB },
    mergeBase,
    aFirst,
    bFirst,
    a: bothClean ? await sideFacts(repo, a, tipA, mergeBase, timeout) : null,
    b: bothClean ? await sideFacts(repo, b, tipB, mergeBase, timeout) : null,
    error: null,
  };
}
