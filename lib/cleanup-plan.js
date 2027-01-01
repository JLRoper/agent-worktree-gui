// The ONE decision table behind the project card's cleanup chip: which worktrees a project may shed, which
// branches may go with them, and what stops the rest.
//
// The planner is PURE. It never runs git, never reads the disk and never removes anything: the facts it judges
// (`ahead`, `dirty`, `ancestor`, the cherry counts, the lock and the live job) arrive already measured, so a test
// can put a rule in front of it without building a repository, and the run cannot decide something the read it
// printed did not contain. `lib/cleanup-run.js` gathers those facts and acts on the plan.
//
// The rules, in the order they are asked, and each one is a test in test/cleanup-plan.test.js:
//
//   1. the project's PRIMARY checkout is never a candidate, whatever its branch holds. It is the reader's working
//      copy, not a tree the panel cut;
//   2. the panel's OWN tree is never a candidate either: its cwd is inside it, so on Windows the folder stays busy
//      and removing the code that is running is not a cleanup. "Own" is the tree that CONTAINS the cwd (or is it),
//      never a tree that merely sits under the same folder: a panel started from the primary checkout has its cwd
//      AT the project root, and reading that as "everything under here is mine" marks every worktree skip;
//   2b. a worktree of the same REPOSITORY that sits outside the project's folder is skipped too: the board does not
//      draw it as a row, so the cleanup has no control over it to offer;
//   3. a LOCKED worktree is skipped, with the lock's own sentence (lib/locks.js), because the lock is the reader
//      saying "not this one" and it outranks every count below;
//   4. a tree a LIVE JOB holds is skipped: the job's shell is in it, and a merge or a remove there would fight the
//      agent that is working;
//   4b. a tree an OPEN QUEUE ROW holds (queued, running, ready or parked - the states lib/assistant/queue.js keeps
//      open) is skipped the same way: the work may still run in it. A done or abandoned row does not hold a tree.
//      Only read when the caller passed `queueChecked` - a caller that did not read the queues gets the old rules;
//   5. the branch the project marks as its base is never deleted, and a TURNOVER branch - the brief's
//      `^[0-9]{8}_[A-Z]+_`, widened below to the fleet's real `YYYYMMDD_HHMM_TICKET_desc` shape - is protected only
//      while it is still a container: a worktree row in the project was cut from it, or it holds a commit main lacks
//      that is not proved cherry-equivalent AND is not stale (old, clean, no open queue row holding it). A turnover
//      branch with no child row that is stale is an abandoned container and gets the ordinary rules below, which
//      archive it before removing it. A turnover branch with neither children nor unlanded work is a dead container
//      from a finished feature, and it becomes an ordinary candidate below too;
//   6. a tree with NO branch (detached HEAD) is kept: there is no branch for the proof to be about;
//   7. a branch that is an ANCESTOR of main is already landed: the worktree and the branch may go;
//   8. a branch whose commits main lacks are ALL cherry-equivalent (git cherry marks none as `+`) is landed by
//      content even though the shas differ: the worktree and the branch may go;
//   8b. a branch whose TIP is the head of a MERGED pull request is landed by the repository's own landing record: the
//      worktree and the branch may go, and the proof carries the PR number. This is the rule squash landing needs -
//      an ancestor proof and a cherry proof both fail when GitHub re-creates the commit, so without it every landed
//      branch reads "keep" forever. See `proofOf` and lib/merged-prs.js;
//   9. a branch holding commits main lacks, with a CLEAN tree, is STALE-ARCHIVED when the queues were read and hold
//      no open row for it and the tree is past the age floor: the branch tip is archived under `refs/archive/` by the
//      run, then the worktree is removed and the branch ref deleted. Otherwise - a young or unmeasured row, or a
//      caller that did not read the queues - it is MERGED (`--no-ff`) into a child cut from the project's turnover
//      branch when it has one, else from main, and the tree stays. Removing a worktree only ever fires for rules 7,
//      8, 8b, or for this stale-archive rule 9;
//  10. a branch holding commits main lacks with a DIRTY tree has its BRANCH merged the same way, and its working
//      tree is never touched: uncommitted files are the only copy of that work, so the tree is left exactly where
//      it is and named in the report;
//  11. anything else - a branch main already contains whose tree is dirty - is kept, and the reason names the
//      dirty files;
//  12. THE AGE FLOOR: a row whose branch tip is younger than `olderThanHours` (24 by default) is kept, whatever
//      proof sits above it. It is a NARROWING gate only: an old branch is never deletable for being old, so an
//      unlanded branch stays a keep call however old it is, and its reason names the age. A row whose age was never
//      measured (a pure test fixture, a failed `log` read) is not gated - the floor narrows a measurement, it is
//      not one.
//
// NOTHING here deletes, merges or moves a ref itself. The plan says what could be done and why; `applyCleanup`
// refuses to act on a row this file did not mark `remove` or `merge`.
//
// THE TURNOVER BRANCH IS READ FROM THE LIST, through `turnoverBranchOf`: the project record's `turnoverBranches` is
// the stored answer, and the first entry is the base this planner protects and merges into. A singular first-entry
// mirror on the board record would agree today and is not a second source worth reading.
import { turnoverBranchOf } from "./project-turnover.js";

/** The brief's turnover pattern, widened to the names this fleet really cuts. */
// The brief protects `^[0-9]{8}_[A-Z]+_`. Every turnover branch this panel has actually cut is
// `YYYYMMDD_HHMM_TICKET_desc`, where the segment after the date is `1338`, not letters - the literal brief pattern
// would miss all of them. A protection that misses the real names is worse than none, so the middle segment takes
// letters AND digits: a SUPERSET of the brief's pattern, never a narrower rule. The cost of being too wide is a
// needless "keep", which is the safe direction; the cost of being too narrow is a deleted turnover branch.
export const TURNOVER_NAME_RE = /^[0-9]{8}_[A-Za-z0-9]+_/;

/** Is this branch name one the planner must never delete? */
export function isTurnoverName(branch) {
  const name = String(branch ?? "")
    .trim()
    .replace(/^refs\/heads\//, "");
  return Boolean(name) && TURNOVER_NAME_RE.test(name);
}

/** The age floor a plan applies when its caller names none: one day, the reader's own sentence. */
export const DEFAULT_OLDER_THAN_HOURS = 24;

/** How old a branch tip is, in the plan's own words: minutes under an hour, one decimal under two days, else hours. */
export function ageText(hours) {
  const h = Number(hours);
  if (!Number.isFinite(h) || h < 0) return "";
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${Math.round(h)} h`;
}

/** A measured age, or null. `typeof` first: `Number(null)` is 0 and would read as a newborn branch. */
function hoursOf(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** The clause an actionable row carries so the report can say how old the branch is; empty when unmeasured. */
function ageClause(row) {
  return row?.ageHours == null ? "" : `, and its branch tip is ${ageText(row.ageHours)} old`;
}

/** The branches a project marks as its own base: its main branch and its turnover branch. */
export function baseBranchesOf(project = {}) {
  const main = String(project?.mainBranch || "").trim() || "main";
  const turnover = turnoverBranchOf(project);
  return [...new Set([main, turnover].filter(Boolean))];
}

/**
 * Why this branch is protected from deletion, or "" when it is not.
 *
 * The project's base branch (its main branch, or the turnover branch the reader named in its settings) is kept
 * unconditionally: a plan that could delete the branch its own merges are cut from is not a plan.
 *
 * A TURNOVER name is kept only while it is still a container. `facts` are the measurements the plan already holds:
 *
 *   children  how many worktree rows of this project were cut from it (lib/cleanup-run.js reads the cut book);
 *   ahead     the commits main lacks, as the tree's own `rev-list --count` answered;
 *   landed    true when main carries every one of them, by history or by a COMPLETE content proof.
 *
 * With a child the branch is a roll-up target and deleting it would orphan that row. With unlanded work it is a
 * container whose feature is not finished. With neither it is a dead container from a finished feature, and it
 * answers "" so the ordinary rules below can judge it: the drop is still announced as a turnover container, and it
 * still only happens on an apply the reader presses.
 */
export function branchProtection(branch, project = {}, facts = {}) {
  const name = String(branch ?? "").trim();
  if (!name) return "";
  const turnover = isTurnoverName(name);
  if (baseBranchesOf(project).includes(name)) {
    return turnover
      ? `the project's base branch and a turnover branch (${name}) - it is never deleted`
      : `the project's base branch (${name}) - it is never deleted`;
  }
  if (!turnover) return "";
  const children = Math.max(0, Number(facts.children) || 0);
  if (children > 0) {
    return `turnover branch (${name}) - ${children} worktree row${children === 1 ? " was" : "s were"} cut from it, so deleting it would orphan ${children === 1 ? "that row" : "those rows"}`;
  }
  const ahead = Math.max(0, Number(facts.ahead) || 0);
  if (ahead > 0 && facts.landed !== true && facts.stale !== true) {
    return `turnover branch (${name}) - it holds ${ahead} commit${ahead === 1 ? "" : "s"} main lacks that ${ahead === 1 ? "is" : "are"} not proved cherry-equivalent, so it is never deleted`;
  }
  return "";
}

/** The sentence every unproved row carries: it is what tells a reader a tree is ABANDONED rather than landed. */
export const NO_LANDEDNESS_PROOF =
  "no landedness proof - the branch name is not any merged PR's head and the content cannot be proved from git";

const shortSha = (sha) => String(sha || "").trim().slice(0, 12) || "(no sha)";

/**
 * The landing record's answer for one tree: `{ number, head, shortTip }` when the branch's name is a merged pull
 * request's head AND its tip is the commit that pull request merged. A name alone never answers: a turnover branch
 * that took later merges still carries the name of the pull request that first landed it, and its tip is no longer
 * that commit, so the name would delete work the record never proved.
 */
export function mergedPrProofOf(tree = {}) {
  const pr = tree?.mergedPr || null;
  const number = Number(pr?.number);
  if (!pr || !Number.isFinite(number) || number <= 0) return null;
  const tip = String(tree?.head || "").trim().toLowerCase();
  const merged = String(pr.head || "").trim().toLowerCase();
  if (!tip || !merged || tip !== merged) return null;
  return { number, head: merged, shortTip: shortSha(tree.head) };
}

/**
 * Why a row no proof answers for is not proved. Three shapes, and the first is the plain sentence a reader needs:
 * nothing names it, its name is a merged pull request's head but its tip moved, or the landing record itself could
 * not be read - which must never be reported as "not any merged PR's head".
 */
export function noProofSentence(tree = {}) {
  const pr = tree?.mergedPr || null;
  const number = Number(pr?.number);
  if (pr && Number.isFinite(number) && number > 0) {
    const merged = String(pr.head || "").trim();
    if (!merged) {
      return `no landedness proof - the branch name is the head of merged pull request #${number}, but that record carries no head commit, so the content cannot be proved from git`;
    }
    return `no landedness proof - the branch name is the head of merged pull request #${number}, but its tip ${shortSha(tree?.head)} is not the commit that pull request merged (${shortSha(merged)}), so it moved after the merge and the content cannot be proved from git`;
  }
  if (tree?.prRead && tree.prRead.answered === false) {
    return `no landedness proof - the merged pull request list could not be read (${String(tree.prRead.error || "no reason was returned")}), so no branch name could be matched to a pull request, and the content cannot be proved from git`;
  }
  return NO_LANDEDNESS_PROOF;
}

/** One proof line, so the report and the chip cannot describe the same branch differently. */
export function proofOf(tree = {}) {
  const main = tree.main || "main";
  // 8b's proof FIRST: the repository's own landing record is the authority a squash landing leaves behind, and it is
  // the one proof that carries the pull request number a report can cite. Ancestor and cherry keep their exact rules.
  const pr = mergedPrProofOf(tree);
  if (pr) {
    return {
      kind: "pr",
      pr: pr.number,
      detail: `${tree.branch || "its branch"} is the head of merged pull request #${pr.number} and its tip ${pr.shortTip} is the commit that PR merged, so the repository's landing record says this branch landed`,
    };
  }
  if (tree.ancestor === true) {
    return { kind: "ancestor", detail: `${tree.branch || "its branch"} is an ancestor of ${main} - every commit it carries is already there` };
  }
  const cherry = tree.cherry || null;
  // A content proof has to account for EVERY commit main lacks. `git cherry` writes one mark per non-merge commit, so
  // a branch holding a merge commit prints fewer marks than `rev-list --count` counts: `unique === 0` would then be
  // true while a commit went unjudged. `equivalent === ahead` is what makes this a proof rather than a gap.
  if (cherry && cherry.ahead > 0 && cherry.measured !== false && cherry.unique === 0 && Number(cherry.equivalent) === Number(cherry.ahead)) {
    return {
      kind: "cherry",
      detail: `git cherry marks all ${cherry.ahead} commit${cherry.ahead === 1 ? "" : "s"} main lacks as cherry-equivalent (-), so the content is already in ${main}`,
    };
  }
  if (cherry && cherry.ahead > 0 && cherry.unique > 0) {
    return {
      kind: "none",
      detail: `${cherry.unique} of ${cherry.ahead} commit${cherry.ahead === 1 ? "" : "s"} main lacks ${cherry.unique === 1 ? "is" : "are"} not in ${main} by content; ${noProofSentence(tree)}`,
    };
  }
  if (cherry && cherry.ahead > 0 && cherry.measured !== false && cherry.unique === 0) {
    const marked = Number(cherry.equivalent) || 0;
    return {
      kind: "none",
      detail: `git cherry marked only ${marked} of ${cherry.ahead} commit${cherry.ahead === 1 ? "" : "s"} main lacks (a merge commit prints no mark), so ${cherry.ahead - marked} ${cherry.ahead - marked === 1 ? "commit is" : "commits are"} unproved; ${noProofSentence(tree)}`,
    };
  }
  return { kind: "none", detail: noProofSentence(tree) };
}

/**
 * The plan.
 *
 * `trees` are already-measured worktrees of ONE project:
 *
 *   { path, branch, head, dirty, dirtyFiles, ancestor, cherry: { ahead, unique, equivalent }, main,
 *     locked, lockReason, liveJob, notOwnTree, parent }
 *
 * `parent` is the branch the tree was CUT FROM, when the project's cut book records one (lib/parents.js and
 * lib/worktrees.js `recordedParentFor`); it is what lets rule 5 tell a live turnover container from a dead one.
 * `mergedPrs` is the landing record's map (lib/merged-prs.js): branch name -> `{ number, head }`, read ONCE for the
 * plan by lib/cleanup-run.js and passed in, so this file stays pure and a test can hand it a map. A tree whose branch
 * is not in it simply has no pr proof, which is the same shape as an unread record and never a failed plan.
 * The rest names the two trees that are never candidates. Every row answers with a verdict, the proof, the
 * keep-or-drop call the report prints as a button, and one sentence. `remove` is the only verdict that deletes
 * anything; `merge` preserves a branch's commits and leaves the tree alone.
 */
export function planCleanup({
  project = {},
  trees = [],
  primaryPath = "",
  ownPath = "",
  mainBranch = "",
  olderThanHours = DEFAULT_OLDER_THAN_HOURS,
  mergedPrs = null,
  prRead = null,
  queueChecked = false,
} = {}) {
  const main = String(mainBranch || project?.mainBranch || "").trim() || "main";
  // The age floor, once: a non-number, 0 or a negative value turns it off, because a caller that named no floor
  // meant no floor - the DEFAULT is the 24 h the brief fixes, not a value this line invents.
  const floor = Number(olderThanHours);
  const floorOn = Number.isFinite(floor) && floor > 0;
  const floorText = floorOn ? (Number.isInteger(floor) ? String(floor) : floor.toFixed(1)) : "0";
  const primary = normKey(primaryPath || project?.path || "");
  const own = normKey(ownPath || "");
  const isPrimary = (p) => Boolean(primary) && normKey(p) === primary;
  // The own tree is the one the cwd sits IN, not one that sits under the cwd's folder. `ownPath` is the process's
  // cwd, and a panel started from the primary checkout has it AT the project root: `tree.startsWith(own + "/")` then
  // matched every worktree under the repo and marked all of them skip, so the chip read 0 to drop. The containment
  // has to be asked the other way round: `own.startsWith(tree + "/")` is "the cwd is inside this tree". That is the
  // question `holdsCwd` in lib/worktree-remove.js already asks of the remover, so the plan and the act agree.
  const isOwn = (p) => {
    const key = normKey(p);
    return Boolean(own) && Boolean(key) && (key === own || own.startsWith(`${key}/`));
  };
  // HOW MANY WORKTREE ROWS WERE CUT FROM EACH BRANCH. The cut book records it per tree (lib/parents.js); this is
  // the same fact counted one way, so rule 5 can ask it per turnover branch without a second git read. A tree of
  // this repository that sits outside the project's folder is not a row of this board and does not count, and a
  // leftover directory that is no longer a tree of its own is not a child either.
  const childrenOf = new Map();
  for (const tree of trees) {
    if (tree?.outside === true || tree?.notOwnTree) continue;
    const parent = branchKey(tree?.parent);
    if (!parent || parent === branchKey(tree?.branch)) continue;
    childrenOf.set(parent, (childrenOf.get(parent) || 0) + 1);
  }
  const rows = [];

  for (const tree of trees) {
    // The landing record's entry for this branch, if any: rule 8b's fact, and proofOf decides whether the tip makes
    // it a proof. The lookup is exact: a git branch name is case-sensitive, and so is the head ref GitHub recorded.
    const mergedPr = mergedPrFor(mergedPrs, tree?.branch);
    const row = {
      path: String(tree?.path || "").replace(/\\/g, "/"),
      branch: tree?.branch ? String(tree.branch) : null,
      head: tree?.head ? String(tree.head) : null,
      dirty: tree?.dirty === true,
      dirtyFiles: Array.isArray(tree?.dirtyFiles) ? tree.dirtyFiles.slice(0, 20) : [],
      ahead: Number(tree?.cherry?.ahead) || 0,
      behind: Number(tree?.behind) || 0,
      ageHours: hoursOf(tree?.ageHours),
      proof: { kind: "none", detail: "" },
      verdict: "keep",
      call: "keep",
      reason: "",
      merge: null,
      // Rule 5's announcement: the branch is a turnover container. True even when it is protected, so the report
      // and the popup can say what a row IS rather than only what happens to it.
      turnoverContainer: false,
      // Rule 4b's facts, when the caller read the queues: an open task row holds the tree, and the newest task row
      // (open or closed) is carried for the reason text.
      queueOpen: tree?.queueOpen === true,
      queueTask: tree?.queueTask ? { ...tree.queueTask } : null,
      stale: false,
    };
    row.proof = proofOf({ ...tree, main, mergedPr, prRead });
    row.turnoverContainer = isTurnoverName(row.branch);

    // 1 and 2: the two trees this feature never touches.
    if (isPrimary(row.path)) {
      rows.push({ ...row, verdict: "skip", reason: "the project's primary checkout - the plan never touches it" });
      continue;
    }
    if (isOwn(row.path)) {
      rows.push({ ...row, verdict: "skip", reason: "the panel's own tree - its cwd is this folder, so nothing here may remove it" });
      continue;
    }
    // 2b: a tree of this REPOSITORY that sits outside the project's folder. The board never draws it as a row, so a
    // control here would be a control the row's own x does not have, over a tree the reader never saw on this card.
    if (tree?.outside === true) {
      rows.push({
        ...row,
        verdict: "skip",
        reason: `sits outside ${String(project?.path || "the project's checkout")} - a worktree of this repository that is not this project's to clean up`,
      });
      continue;
    }
    // 3: the reader's lock, named in its own words.
    if (tree?.locked === true) {
      rows.push({ ...row, verdict: "skip", reason: String(tree.lockReason || "locked by the reader - nothing may touch it") });
      continue;
    }
    // 4: a live job's shell is inside the tree.
    if (tree?.liveJob) {
      rows.push({ ...row, verdict: "skip", reason: `a live job holds it (${String(tree.liveJob)})` });
      continue;
    }
    // 4b: an OPEN QUEUE ROW holds it - queued, running, ready or parked. A done or abandoned row does not hold a
    // tree, so a completed queue task no longer blocks cleanup once the tree is old and clean.
    if (row.queueOpen) {
      const qt = row.queueTask || {};
      const tag = [qt.id != null ? `#${qt.id}` : "", String(qt.state || "").trim()].filter(Boolean).join(" ");
      rows.push({ ...row, verdict: "skip", reason: `an open queue row holds it${tag ? ` (${tag})` : ""}` });
      continue;
    }
    // A directory that is not a tree of its own (lib/own-tree.js): git would answer for the checkout above it.
    if (tree?.notOwnTree) {
      rows.push({ ...row, verdict: "skip", reason: String(tree.notOwnTree) });
      continue;
    }
    // STALE: the queues were read and hold no open row for this tree, the age was measured and cleared the floor,
    // and the tree is clean. Only a stale row may archive-and-remove an unlanded branch; a caller that did not read
    // the queues or did not measure the age (queueChecked false, ageHours null) keeps the old conservative answers.
    const stale = queueChecked && floorOn && row.ageHours != null && row.ageHours >= floor && !row.dirty;
    row.stale = stale;
    // 6: nothing to judge.
    if (!row.branch) {
      rows.push({ ...row, verdict: "keep", reason: "no branch is checked out (detached HEAD) - there is no branch for the proof to be about" });
      continue;
    }
    // 5: the project's base branch, and a turnover branch that still has a reason to exist. A turnover name with no
    // worktree row cut from it and no unlanded work (or a stale, clean container past the floor with no open queue
    // row) falls through to the ordinary rules below: its ref carries nothing main does not already have, and its
    // reason there announces it as a turnover container.
    const protection = branchProtection(row.branch, { ...project, mainBranch: main }, {
      children: childrenOf.get(branchKey(row.branch)) || 0,
      ahead: row.ahead,
      landed: landedByProof(tree, mergedPr, prRead),
      stale,
    });
    if (protection) {
      rows.push({ ...row, verdict: "keep", reason: protection });
      continue;
    }
    // 12: THE AGE FLOOR. Placed after the protections and before the first act, so it can only ever take a row
    // that would have been acted on and turn it into a keep. A young tree is not a safer tree; it is one the reader
    // has not finished with, and the daily pass must never be the thing that removes the tree an agent cut an hour
    // ago. An UNMEASURED age is not gated: the floor narrows a measurement, and a read that did not happen is never
    // treated as "too young to prove" any more than as a proof.
    if (floorOn && row.ageHours != null && row.ageHours < floor) {
      rows.push({
        ...row,
        verdict: "keep",
        reason: `its branch tip is ${ageText(row.ageHours)} old, younger than the ${floorText} h age floor - kept, and no act was taken on it`,
      });
      continue;
    }
    // 7: landed by history.
    if (tree?.ancestor === true) {
      if (row.dirty) {
        rows.push({
          ...row,
          verdict: "keep",
          reason: `its commits are in ${main} but its tree holds uncommitted work (${row.dirtyFiles.length || "some"} file${row.dirtyFiles.length === 1 ? "" : "s"}) - remove the tree from its row's x first`,
        });
        continue;
      }
      rows.push({
        ...row,
        verdict: "remove",
        call: "drop",
        reason: row.turnoverContainer
          ? `turnover container with no worktree row cut from it and no commit ${main} lacks - every commit it holds is already in ${main} by history, and the tree is clean${ageClause(row)}`
          : `already in ${main} by history, and the tree is clean${ageClause(row)}`,
      });
      continue;
    }
    // 8: landed by content. The proof must cover every commit main lacks: `equivalent === ahead`, not just
    // `unique === 0`, because `git cherry` prints no mark for a merge commit and that commit would go unjudged.
    if (tree?.cherry && tree.cherry.measured !== false && tree.cherry.ahead > 0 && tree.cherry.unique === 0 && Number(tree.cherry.equivalent) === Number(tree.cherry.ahead)) {
      if (row.dirty) {
        rows.push({
          ...row,
          verdict: "keep",
          reason: `its commits are cherry-equivalent in ${main} but its tree holds uncommitted work - remove the tree from its row's x first`,
        });
        continue;
      }
      rows.push({
        ...row,
        verdict: "remove",
        call: "drop",
        reason: row.turnoverContainer
          ? `turnover container with no worktree row cut from it and no commit ${main} lacks - every commit ${main} lacks is cherry-equivalent, and the tree is clean${ageClause(row)}`
          : `every commit ${main} lacks is cherry-equivalent, and the tree is clean${ageClause(row)}`,
      });
      continue;
    }
    // 8b: landed by the repository's own LANDING RECORD. This repo lands by squash under required_linear_history, so
    // a landed branch is never an ancestor of main and its patch-ids never equal the squash commit's - this is the
    // proof that answers where 7 and 8 cannot. The proof already required the tip to equal the merged PR's head, so
    // the ref holds exactly the commit GitHub merged; the delete is the same compare-and-set rule 8 uses, which is
    // why no force is needed. The PR number is carried in the proof so the report can cite it.
    if (row.proof.kind === "pr") {
      if (row.dirty) {
        rows.push({
          ...row,
          verdict: "keep",
          reason: `its branch is the head of merged pull request #${row.proof.pr} but its tree holds uncommitted work - remove the tree from its row's x first`,
        });
        continue;
      }
      rows.push({
        ...row,
        verdict: "remove",
        call: "drop",
        reason: row.turnoverContainer
          ? `turnover container with no worktree row cut from it - its branch is the head of merged pull request #${row.proof.pr}, so the repository's landing record says it landed, and the tree is clean${ageClause(row)}`
          : `the head of merged pull request #${row.proof.pr}, which the repository's landing record says merged, and the tree is clean${ageClause(row)}`,
      });
      continue;
    }
    // 9 and 10: a branch with work main does not have.
    if (row.ahead > 0) {
      if (stale) {
        rows.push({
          ...row,
          verdict: "remove",
          call: "drop",
          proof: {
            kind: "archive",
            detail: `${row.branch || "its branch"} is not proved landed (${row.ahead} commit${row.ahead === 1 ? "" : "s"} ${main} lacks), but the tree is clean, no open queue row holds it, and it is past the ${floorText} h floor - the run archives its tip under refs/archive/ before removing the tree and the branch`,
          },
          reason: row.turnoverContainer
            ? `stale turnover container with ${row.ahead} commit${row.ahead === 1 ? "" : "s"} ${main} lacks and nothing holding it - archive the branch tip under refs/archive/ and remove the tree${ageClause(row)}`
            : `${row.ahead} commit${row.ahead === 1 ? "" : "s"} ${main} lacks, the tree is clean and nothing holds it - archive the branch tip under refs/archive/ and remove the tree${ageClause(row)}`,
        });
        continue;
      }
      const base = turnoverBranchOf(project) || main;
      rows.push({
        ...row,
        verdict: "merge",
        merge: { base, treeKept: row.dirty },
        reason: row.dirty
          ? `${row.ahead} commit${row.ahead === 1 ? "" : "s"} ${main} lacks, and the tree is dirty: merge the branch into a child of ${base} and leave the tree, and never the working tree, alone${ageClause(row)}`
          : `${row.ahead} commit${row.ahead === 1 ? "" : "s"} ${main} lacks: merge the branch --no-ff into a child of ${base}${ageClause(row)}`,
      });
      continue;
    }
    // 11: nothing ahead, nothing to remove (its tree is not an ancestor of main, so this is a branch main already
    // has and a tree holding files).
    rows.push({
      ...row,
      verdict: "keep",
      reason: row.dirty
        ? `nothing for ${main} to take from it, but its tree holds uncommitted work - left alone`
        : `nothing for ${main} to take from it, and no proof it is safe to drop - left alone`,
    });
  }

  const counts = { remove: 0, merge: 0, keep: 0, skip: 0 };
  for (const row of rows) counts[row.verdict] = (counts[row.verdict] || 0) + 1;
  return {
    project: String(project?.name || ""),
    main,
    // The floor this plan was judged under, so a page or a journal can say it without guessing the default.
    olderThanHours: floorOn ? floor : 0,
    turnoverBranch: turnoverBranchOf(project) || null,
    primaryPath: String(primaryPath || project?.path || "").replace(/\\/g, "/"),
    ownPath: String(ownPath || "").replace(/\\/g, "/") || null,
    rows,
    counts,
    // The one number the chip shows: how many trees this plan would DROP.
    droppable: counts.remove,
    // What the plan's ONE landing-record read answered (lib/merged-prs.js), so the page can say whether the third
    // proof had a source at all. Null when no read was even attempted (a pure fixture, a caller with no project),
    // and never a failed plan: an unread record simply leaves the two git proofs to answer.
    landingRecord: prRead
      ? {
          ok: prRead.ok === true,
          answered: prRead.answered !== false,
          repo: String(prRead.repo || ""),
          mergedPrs: Number(prRead.prs) || 0,
          heads: mergedPrs && typeof mergedPrs.size === "number" ? mergedPrs.size : 0,
          error: String(prRead.error || ""),
        }
      : null,
  };
}

/** The same spelling every comparison in this repo uses: resolved-ish, forward slashes, case folded, no tail. */
function normKey(p) {
  const raw = String(p ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return raw.toLowerCase();
}

/** A branch name as the child count compares it: trimmed, without `refs/heads/`, case folded. */
function branchKey(name) {
  return String(name ?? "").trim().replace(/^refs\/heads\//i, "").toLowerCase();
}

/** The landing record's entry for a branch, from a Map (lib/merged-prs.js) or a plain object (a test fixture). */
function mergedPrFor(mergedPrs, branch) {
  const name = String(branch ?? "").trim();
  if (!name || !mergedPrs) return null;
  if (typeof mergedPrs.get === "function") return mergedPrs.get(name) || null;
  return Object.prototype.hasOwnProperty.call(mergedPrs, name) ? mergedPrs[name] : null;
}

/**
 * True when main already carries every commit this tree holds: by HISTORY (`ancestor`, which the probe sets when
 * `main..HEAD` is empty), by a COMPLETE content proof (`git cherry` marked every commit main lacks and the counts
 * account for all of them - the same proof rule 8 acts on), or by the LANDING RECORD (the branch tip is the head of a
 * merged pull request - rule 8b). This asks `proofOf` rather than repeating the three rules, so the protection rule
 * and the delete rule can never disagree about what "landed" means. A read that did not happen is never a proof.
 */
function landedByProof(tree, mergedPr = null, prRead = null) {
  return proofOf({ ...tree, mergedPr, prRead }).kind !== "none";
}
