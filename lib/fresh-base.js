// A FRESH BASE BEFORE A CUT FROM MAIN (reader decision 2026-12-01, item 2).
//
// The defect: the panel cut a tree from whatever the project's checkout had fetched, so a tree cut the morning after
// a landing started on a base nobody had fetched, and the worker's first report was a merge conflict. The reader
// asked for one rule before a cut that starts at main:
//
//   fetch, then compare the checkout's main with its upstream;
//   clean and behind    -> fast-forward automatically, and cut at the tip;
//   dirty or diverged   -> raise the permission card, with three routes: stash and fast-forward, cut from the remote,
//                          or cancel.
//
// This module owns the git half and the decision, and no card: `decideFreshBase` is pure, `freshBaseForCut` reads and
// moves the repository, and lib/jobs.js raises the question (the composition root wires the permission record). A
// fetch that cannot run - no remote, no network, a fixture with neither - answers `skip`, never a refusal: a cut must
// not stop working because a repository has no upstream to be fresh against.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// The three routes the card offers, in the order it draws them. `cancel` is a real answer: nothing is stashed, fetched
// or cut, and the row goes back to the queue with the reason.
export const FRESH_BASE_CHOICES = ["stash-ff", "cut-from-remote", "cancel"];

export const FRESH_BASE_LABELS = {
  "stash-ff": "stash the checkout's changes, fast-forward it, then cut",
  "cut-from-remote": "leave the checkout alone and cut from the remote's main",
  cancel: "cancel - cut nothing",
};

// The code `makeWorktree` throws the question with, and the one `create()` turns into `{ asked: true }` instead of a
// failed run (the same shape lib/turnover-ask.js uses for the turnover policy's question).
export const FRESH_BASE_ASK_CODE = "fresh-base-ask";

const cleanLine = (line) => String(line ?? "").trim();

// The decision, without a repository.
//
//   behind  commits the upstream has that the local branch does not
//   ahead   commits the local branch has that the upstream does not
//   dirty   files that would make an automatic fast-forward unsafe
//
// `behind` with nothing ahead is the only fast-forwardable case; equal tips are already fresh. Anything else - local
// work, uncommitted files, a divergence - is the reader's question, because the panel cannot choose between keeping
// their work and cutting from a tip they have not seen.
export function decideFreshBase({ behind = 0, ahead = 0, dirty = 0 } = {}) {
  const b = Math.max(0, Number(behind) || 0);
  const a = Math.max(0, Number(ahead) || 0);
  const d = Math.max(0, Number(dirty) || 0);
  if (a === 0 && b === 0) return { action: "current", behind: 0, ahead: 0, dirty: d };
  if (aheadZero(a) && d === 0) return { action: "ff", behind: b, ahead: 0, dirty: 0 };
  if (a > 0 && b === 0) return { action: "ahead", behind: 0, ahead: a, dirty: d };
  return { action: "ask", behind: b, ahead: a, dirty: d };
}

const aheadZero = (ahead) => Number(ahead) === 0;

async function git(cwd, args, timeout = 20_000) {
  try {
    const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    return { ok: true, out: String(stdout ?? "") };
  } catch (e) {
    return { ok: false, out: String(e?.stdout ?? ""), err: String(e?.stderr || e?.message || e) };
  }
}

// The remote a base comparison reads: `origin` when the checkout has it, else the only remote there is, else none. A
// project may call its remote `github`; the panel's convention honours that one answer rather than inventing `origin`.
export async function freshRemoteOf(repoDir) {
  const out = await git(repoDir, ["remote"]);
  if (!out.ok) return { remote: null, why: `git could not list the remotes: ${cleanLine(out.err)}` };
  const remotes = out.out.split(/\r?\n/).map(cleanLine).filter(Boolean);
  if (!remotes.length) return { remote: null, why: "this checkout has no remote" };
  if (remotes.includes("origin")) return { remote: "origin", why: "" };
  if (remotes.length === 1) return { remote: remotes[0], why: "" };
  return { remote: null, why: `this checkout has ${remotes.length} remotes and none is origin, so there is no one upstream to compare against` };
}

// The files that make an automatic fast-forward unsafe: tracked changes, and untracked files a merge could overwrite.
// The panel's own `.worktrees/` directory is excluded - every checkout on this host carries it as untracked, and
// counting it would turn every cut in every project into a permission card.
export async function dirtyFilesOf(repoDir) {
  const out = await git(repoDir, ["status", "--porcelain", "--untracked-files=normal"]);
  if (!out.ok) return { read: false, files: [], why: cleanLine(out.err) };
  const files = out.out
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ""))
    .filter(Boolean)
    .filter((line) => !/^\?\?\s+\.worktrees(\/|$)/.test(line))
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
  return { read: true, files, why: "" };
}

// THE READ AND THE MOVE. Answers:
//
//   { action: "skip",     why }                      nothing to compare, or the fetch could not run - cut as before
//   { action: "current",  branch, upstream, sha }    the checkout is level with its upstream
//   { action: "ahead",    branch, upstream, ahead }  the checkout is ahead: its own work is the base, cut as before
//   { action: "ff",       branch, upstream, sha, behind }  it was fast-forwarded to the upstream's tip
//   { action: "ask",      branch, upstream, behind, ahead, dirty, files, why }  the reader decides
export async function freshBaseForCut({ repoDir, mainBranch = "main", remote = null } = {}) {
  const branch = String(mainBranch ?? "").trim() || "main";
  const where = String(repoDir ?? "").trim();
  if (!where) return { action: "skip", why: "no repository directory" };
  const picked = remote ? { remote: String(remote).trim(), why: "" } : await freshRemoteOf(where);
  if (!picked.remote) return { action: "skip", why: picked.why || "no remote to compare against" };
  // The local branch is what a cut from main starts on. A checkout with no local main (a fresh clone parked on
  // something else) has nothing to fast-forward; the cut's own resolution reads the remote ref.
  const local = await git(where, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  const localSha = cleanLine(local.out).toLowerCase();
  if (!local.ok || !/^[0-9a-f]{40,64}$/.test(localSha)) return { action: "skip", why: `this checkout has no local ${branch} branch to compare` };
  const upstream = `${picked.remote}/${branch}`;
  // The fetch is bounded and its failure is not a refusal: a checkout that cannot reach its remote cuts the base it
  // has, exactly as it did before this rule existed.
  const fetched = await git(where, ["fetch", "--quiet", picked.remote, branch], 25_000);
  if (!fetched.ok) return { action: "skip", why: `fetching ${upstream} failed: ${cleanLine(fetched.err) || "no answer"}` };
  const up = await git(where, ["rev-parse", "--verify", "--quiet", `refs/remotes/${upstream}`]);
  const upSha = cleanLine(up.out).toLowerCase();
  if (!up.ok || !/^[0-9a-f]{40,64}$/.test(upSha)) return { action: "skip", why: `this checkout has no ${upstream} to compare against` };
  if (upSha === localSha) return { action: "current", branch, upstream, sha: localSha, remote: picked.remote };
  const counts = await git(where, ["rev-list", "--left-right", "--count", `refs/heads/${branch}...refs/remotes/${upstream}`]);
  if (!counts.ok) return { action: "skip", why: `comparing ${branch} with ${upstream} failed: ${cleanLine(counts.err)}` };
  const [aheadRaw, behindRaw] = cleanLine(counts.out).split(/\s+/);
  const ahead = Number(aheadRaw) || 0;
  const behind = Number(behindRaw) || 0;
  const dirty = await dirtyFilesOf(where);
  const decision = decideFreshBase({ behind, ahead, dirty: dirty.files.length });
  if (decision.action === "current") return { action: "current", branch, upstream, sha: localSha, remote: picked.remote };
  if (decision.action === "ahead") return { action: "ahead", branch, upstream, ahead, behind: 0, remote: picked.remote };
  if (decision.action === "ff") {
    const moved = await fastForward(where, branch, upstream);
    if (moved.ok) return { action: "ff", branch, upstream, sha: moved.sha, from: localSha, behind, remote: picked.remote };
    // A move that git refused is the reader's question, not a silent cut at a stale base: the files it named are the
    // evidence the card draws.
    return {
      action: "ask",
      branch,
      upstream,
      behind,
      ahead: 0,
      dirty: dirty.files.length,
      files: dirty.files,
      why: `the fast-forward was refused: ${moved.why}`,
      remote: picked.remote,
    };
  }
  return {
    action: "ask",
    branch,
    upstream,
    behind,
    ahead,
    dirty: dirty.files.length,
    files: dirty.files,
    why:
      dirty.files.length && behind && !ahead
        ? `the checkout is ${behind} commit${behind === 1 ? "" : "s"} behind ${upstream} and carries ${dirty.files.length} uncommitted file${dirty.files.length === 1 ? "" : "s"}`
        : `the checkout has diverged from ${upstream}: ${ahead} commit${ahead === 1 ? "" : "s"} of its own, ${behind} behind`,
    remote: picked.remote,
  };
}

// A fast-forward of the LOCAL main branch, whichever branch the checkout is standing on. Checked out: `merge
// --ff-only`, which git refuses rather than rewrites. Not checked out: a fetch of the remote ref into the local branch,
// which is also ff-only (no `+`, so git refuses a non-fast-forward refspec).
async function fastForward(repoDir, branch, upstream) {
  const head = await git(repoDir, ["symbolic-ref", "--short", "HEAD"]);
  const on = cleanLine(head.out);
  if (head.ok && on === branch) {
    const merged = await git(repoDir, ["merge", "--ff-only", "--quiet", upstream], 60_000);
    if (!merged.ok) return { ok: false, why: cleanLine(merged.err) || "git merge --ff-only refused" };
  } else {
    const fetched = await git(repoDir, ["fetch", "--quiet", ".", `refs/remotes/${upstream}:refs/heads/${branch}`], 60_000);
    if (!fetched.ok) return { ok: false, why: cleanLine(fetched.err) || "git fetch refused to move the local branch" };
  }
  const sha = await git(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  const out = cleanLine(sha.out).toLowerCase();
  return /^[0-9a-f]{40,64}$/.test(out) ? { ok: true, sha: out } : { ok: false, why: "the branch did not resolve after the fast-forward" };
}

// THE CARD'S ROUTE: the two answers that do a write before the cut restarts. `stash-ff` keeps the reader's bytes in a
// named stash and then fast-forwards; `cut-from-remote` moves nothing. Both answer the cut's own next step - the row is
// restarted by lib/turnover-ask.js `resumeRowAfterAsk`, with `from: origin/main` for the second route so the checkout
// is never touched.
export async function applyFreshBaseChoice({ repoDir, branch = "main", upstream = "", choice = "" } = {}) {
  const picked = String(choice ?? "").trim().toLowerCase();
  if (picked === "cut-from-remote") return { ok: true, action: "cut-from-remote", stash: null, sha: null };
  if (picked !== "stash-ff") return { ok: false, error: `${picked || "(none)"} is not a fresh-base choice` };
  const name = String(branch ?? "").trim() || "main";
  const up = String(upstream ?? "").trim() || `origin/${name}`;
  const dirty = await dirtyFilesOf(repoDir);
  let stash = null;
  if (dirty.files.length) {
    const saved = await git(repoDir, ["stash", "push", "--include-untracked", "-m", `wag: before a cut from ${up} (${new Date().toISOString()})`], 60_000);
    if (!saved.ok) return { ok: false, error: `stashing the checkout's changes failed: ${cleanLine(saved.err)}` };
    // `git stash` prints "No local changes to save" with exit 0 in some versions; only a real save names a stash.
    stash = /Saved working directory/.test(saved.out) ? "stash@{0}" : null;
  }
  const moved = await fastForward(repoDir, name, up);
  if (!moved.ok) return { ok: false, error: `the fast-forward after the stash was refused: ${moved.why}`, stash };
  return { ok: true, action: "stash-ff", stash, sha: moved.sha, upstream: up };
}
