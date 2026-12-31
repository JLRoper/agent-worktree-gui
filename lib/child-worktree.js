// A child worktree cut from a ROW's branch — the missing half of the roll-up.
//
// The roll-up (lib/steward.js `rollUp`) merges a child into the branch it was cut from, INSIDE that parent's own
// worktree. It has one precondition the panel could not satisfy: a parent that is a local worktree branch. The only
// place the panel cut a tree was `jobs.makeWorktree`, and that cuts from the PROJECT CHECKOUT's HEAD by design — it
// is where a run starts, and the checkout is on main. So every tree the panel made was a child of main, and the one
// target a roll-up may never use is main. A reader could roll a child up only if they had cut the parent by hand.
//
// This module is the other direction: `git worktree add -b <child> <path> <parentBranch>`, where the start ref is the
// ROW's branch rather than HEAD. Nothing here knows about the panel's books; the caller writes the cut down in the two
// places a parent is read from (lib/parents.js ParentBook, lib/jobs.js `rememberParent`) because only the caller has
// both a project name and a job store. That record is "cut" — the only source a roll-up will act on — so a child cut
// here is exactly the child the UNMERGED chip has been offering an outcome it could not reach.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { gitIn } from "./scan.js";
import { isMainName } from "./parents.js";
import { isTurnoverBranch } from "./branch-kind.js";
// The cut's own ceiling for the checkout, and the sentence a starved one says (queue row 1468, lib/cut-ceiling.js).
import { checkoutCeilingForRepo, cutCeilingError } from "./cut-ceiling.js";
// And the act that takes a half-cut tree back off the disk. Imported rather than injected: this module is the cut,
// and a cut that fails at the ceiling has to leave nothing behind wherever it is called from (lib/worktree-remove.js
// has the measured shape of what a killed `git worktree add` leaves).
import { discardHalfCutTree } from "./worktree-remove.js";

// The same 24 characters the panel names a tree from a prompt with: long enough to read, short enough that the
// directory and the branch stay usable in a prompt or a shell.
export const CHILD_SLUG_MAX = 24;

const norm = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const lastLine = (s) => String(s || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || "";

// What the child is called, from the parent's branch: `wtgui/fix-the-chart-1a2b3c` becomes `fix-the-chart`. The
// six-hex tag is dropped because the child gets its own (it is what makes the name unique and what survives a
// rename, lib/tree-names.js); keeping the parent's would read as the same tree twice. A name the reader typed wins
// and goes through the same slug pass, so "Child two" and "child/two" both land somewhere legal.
export function childSlug(parentBranch, asked = "") {
  const typed = String(asked ?? "").trim();
  // Only the BRANCH is read for its last path segment: a name the reader typed is a name, even when it has a slash
  // ("child of feat/parent" is that whole phrase slugged, not the word "parent").
  const fromBranch = String(parentBranch ?? "").replace(/\\/g, "/").split("/").filter(Boolean).pop() || "";
  // A TURNOVER parent is the only parent a child may have (RULE 1), and its name is a stamp and a ticket followed by
  // the feature's words: `20261201_0140_TASK-853_parentWork`. The stamp and the ticket are the branch's identity, not
  // its subject - dropping them earns the child a name a reader can say (`parent-work`), and a legacy hyphenated name
  // reads the same way. A branch of any other shape is read whole, exactly as before.
  const inherited = isTurnoverBranch(fromBranch)
    ? fromBranch
        .replace(/^[0-9]{8}_[0-9]{4}_/, "")
        .replace(/^[A-Z][A-Z0-9]+-[0-9]+_/, "")
        // The phrase is one camelCase token (`parentWork`); its words are what a slug is made of.
        .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    : fromBranch;
  const source = typed || inherited.replace(/-[0-9a-f]{6}$/i, "");
  const slug = source
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, CHILD_SLUG_MAX)
    .replace(/-+$/, "");
  return slug || "child";
}

export const childBranchFor = (slug, tag) => `wtgui/${slug}-${tag}`;
export const childPathFor = (repoDir, slug, tag) => `${norm(repoDir)}/.worktrees/${slug}-${tag}`;

// The cut. Returns the facts the caller needs to write down — the branch, the directory, the parent it came from and
// the commit that parent resolved to at THIS moment (git forgets it the instant `worktree add` returns) — or a
// sentence saying why nothing was cut. `run` is the subprocess seam, so a test can drive the refusals without git.
export async function cutChildWorktree({
  repoDir,
  parentBranch,
  mainBranch = null,
  name = "",
  tag = null,
  allowMainParent = false,
  run = gitIn,
  onLog = () => {},
} = {}) {
  const repo = norm(repoDir);
  if (!repo) return { ok: false, error: "no project directory to cut a child worktree in" };
  const parent = String(parentBranch ?? "").trim();
  if (!parent) return { ok: false, error: "this row has no branch, so there is nothing to cut a child from" };
  // No branch name the panel calls main may be a roll-up target, so an IMPLEMENTATION "child" of one is a tree with
  // nowhere to go - that is the New-agent card's job, or the feature container the auto-cut makes first. A RESEARCH
  // tree is the exception and says so: it never merges, so a top-level tree beside main is exactly right for it.
  if (isMainName(parent, mainBranch) && !allowMainParent) {
    return { ok: false, error: `${parent} is a main branch — a child of it has no roll-up to arrive at; start that work from the New-agent card` };
  }
  const local = await run(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${parent}`], 15000);
  if (!local.ok) {
    return { ok: false, error: `${parent} is not a local branch of this repository, so no child can be cut from it` };
  }
  // RULE 1: A CHILD IS CUT FROM A TURNOVER BRANCH, NEVER FROM ANOTHER CHILD. A local branch that is not the turnover
  // shape is either main (refused above, except the research case that never merges) or a tree's own branch - and a
  // child of that is a second layer: its work would roll into a branch that itself has a parent to roll into, which
  // is the stacked shape this rule removes. The refusal names the rule and both remedies, because a reader whose
  // plus button just refused needs to know where the cut is allowed to happen.
  if (!isMainName(parent, mainBranch) && !isTurnoverBranch(parent)) {
    return {
      ok: false,
      error:
        `refused: ${parent} is not a turnover branch, so it is not a parent a child may have - a child is cut from its ` +
        `feature's turnover branch only (YYYYMMDD_HHMM_<KEY>_<slug>), never from another child tree. Press + on the ` +
        `feature's turnover tree, or start this work from the New-agent card`,
    };
  }
  const sha = await run(repo, ["rev-parse", parent], 15000);
  const slug = childSlug(parent, name);
  let stone = String(tag ?? "").trim() || randomUUID().slice(0, 6);
  let branch = childBranchFor(slug, stone);
  let treePath = childPathFor(repo, slug, stone);
  // A branch of this name may already stand ON THE REMOTE, with a PR opened on it and closed. `git worktree add
  // -b` does not mind that: the name exists only on the remote, so git makes a second local branch with the same
  // name, and the board's PR lookup, which matches by name, hands the new tree the dead PR's number (measured: a
  // tree cut onto a closed PR's head read that PR's number on a live row). The cut takes a FRESH name instead:
  // the tag is the tree's identity, so a second stone is the right answer and the reader never sees the dead PR.
  //
  // A branch that exists LOCALLY is a different case and stays a refusal: that name is a tree standing here, and
  // two trees must not share it. Only the remote-only case retries.
  const onRemote = async (ref) => {
    const refs = await run(repo, ["for-each-ref", "--format=%(refname:short)", "refs/remotes"], 15000);
    if (!refs.ok) return false; // a read that failed is not evidence of a branch: the local checks still stand
    const suffix = `/${ref}`;
    return String(refs.out || "").split(String.fromCharCode(10)).some((line) => line.trim().endsWith(suffix));
  };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    // Both halves are checked so the answer is a sentence rather than git's own refusal, which does not say
    // which half was taken.
    if (existsSync(treePath)) return { ok: false, error: `${treePath} is already there — pick another name` };
    const taken = await run(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], 15000);
    if (taken.ok) return { ok: false, error: `${branch} already exists — pick another name` };
    if (!(await onRemote(branch))) break;
    stone = randomUUID().slice(0, 6);
    branch = childBranchFor(slug, stone);
    treePath = childPathFor(repo, slug, stone);
  }
  // The start ref is the parent BRANCH, stated: `worktree add -b <branch> <path>` with no start ref silently uses
  // HEAD, which is the bug this whole module exists to correct.
  //
  // THE CEILING IS THE CUT'S OWN (queue row 1468), and since queue row 1786 it is the repo's shape's too: 45,000 ms of
  // a full clone's 90 s, or 115,000 ms of a partial clone's 160 s (lib/cut-ceiling.js). `parentSha` is the commit the
  // cleanup is allowed to see the branch still standing on - one commit further and it is somebody's work.
  const checkoutStarted = Date.now();
  const parentSha = sha.ok ? String(sha.out || "").trim() || null : null;
  // WHICH CEILING THIS REPO NEEDS (queue row 1786): a remote that carries a blob filter makes every file's blob a
  // network fetch, so the checkout asks for the fuller share; a full clone keeps the 45,000 ms one. The read is one
  // local `git config`, and a read that fails answers the full clone's number - never a longer ceiling on the strength
  // of a read that did not answer.
  const ceiling = await checkoutCeilingForRepo(repo, async (dir, args) => {
    const got = await run(dir, args, 5_000);
    return got && got.ok ? String(got.out || "") : null;
  });
  const add = await run(repo, ["worktree", "add", "-b", branch, treePath, parent], ceiling.ceilingMs);
  if (!add.ok) {
    const why = lastLine(add.err || add.out) || "no reason given";
    // A CUT THAT DIED AT THE CEILING TAKES ITS HALF-MADE TREE BACK (queue row 1468). Left standing it is a registered
    // worktree marked `locked initializing` with a half-written checkout, or - when the checkout finished before the
    // kill - a complete tree with 0 commits whose row the spawn check then refuses as "already finished".
    let cleanup = null;
    try {
      cleanup = await discardHalfCutTree({ projectPath: repo, target: treePath, branch, startSha: parentSha, createdBranch: true, onLog });
    } catch (e) {
      cleanup = { ok: false, error: String((e && e.message) || e), sentence: "what the failed cut left behind could not be checked" };
    }
    const failed = cutCeilingError(new Error(why), { elapsed: Date.now() - checkoutStarted, partialClone: ceiling.partialClone, cleanup });
    return {
      ok: false,
      // A starved box reads as the ceiling sentence (it names the phase and the number); git's own refusal keeps
      // git's words, which is the sentence this path has always given.
      error: failed instanceof Error && failed.message !== why ? failed.message : `git worktree add refused: ${why}`,
      phase: failed.phase || null,
      cleanup,
      branch,
      path: treePath,
      parent,
      parentSha,
    };
  }
  return {
    ok: true,
    branch,
    path: treePath,
    parent,
    parentSha: parentSha || null,
    slug,
    tag: stone,
    name: path.basename(treePath),
  };
}
