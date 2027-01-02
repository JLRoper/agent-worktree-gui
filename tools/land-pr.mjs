#!/usr/bin/env node
// tools/land-pr.mjs - one command that LANDS, RENDERS and ANCHORS: merge the pull request, bring the primary
// checkout to the merged tip, move the release's tag onto the commit the merge produced, render CHANGELOG.md
// there, and prove the check reads current.
//
// THE ANSWER IS THE LANDING'S RECORD, NOT THE LAST COMMAND'S EXIT CODE. The merge is printed with its commit the
// moment the PR reads MERGED, then each step that finishes the landing is reported on its own line, judged by the
// STATE it leaves: the render by whether the tip is one pushed CHANGELOG.md commit and the file is current, the
// tag move by whether the remote carries an annotated v<version> at the commit that first declared it, the check
// by what the check itself says. A command that commits, pushes and then exits non-zero has still done its work,
// and answering "failed" for it is what made two workers in one hour re-verify a finished landing: one saw its
// render's commit on the base while the tool reported the render failed, the other saw its render landed while the
// final check refused over a tag. So the steps run in the order their results are KNOWABLE - fetch, tree proof,
// fast-forward, render, tag move, check - the render runs before the tag move (tools/land.mjs moves the tag inside
// its own render, so the explicit step confirms or repairs that anchor instead of racing it), and a step that is
// genuinely incomplete names itself, what it did and what is left, exiting non-zero only for that state.
//
// WHY: every `gh pr merge --rebase --admin` bypasses the pre-push hook that renders, so a landing that stopped at
// "merged" left CHANGELOG.md stale at the next tip. It happened at 1.53.6, at 1.60.0 through 1.60.3, at 1.65.0 and
// at 1.65.3 - because the render was a SECOND command an agent had to remember, in a brief that named only the
// merge. `tools/land.mjs` already renders; what was missing was the half that comes before it. This is that half,
// and it is composed rather than duplicated: the merge and the fast-forward, then land.mjs's own render, then the
// check in the check's own words.
//
//   node tools/land-pr.mjs [<pr>]        merge the PR (this branch's when no number is given), fast-forward the
//                                        primary checkout to the merged tip, run tools/land.mjs there, and confirm
//                                        `tools/changelog.mjs --check` reads current
//   node tools/land-pr.mjs --check       judge only: read the PR and the primary checkout, say whether the command
//                                        would merge, and read the record a landing leaves - a MERGED PR whose
//                                        checkout carries the merge and whose changelog is current is DONE, and a
//                                        merged one whose render is missing fails by name. Reads GitHub's own
//                                        mergeable and mergeStateStatus and refuses CONFLICTING, DIRTY and UNKNOWN
//                                        by name. Writes and merges nothing.
//
// The refusals all happen BEFORE the merge, which is the property that makes this safe to run: a primary checkout
// on another branch, a checkout carrying tracked changes, a checkout with commits the base does not have, a PR
// that targets another base, or a PR GitHub itself reads as CONFLICTING or DIRTY are all judged first. The one
// thing worse than a stale changelog is a merge that cannot be followed by its render, because then nobody owns
// the render.
//
// THE NUMBER IS A PULL REQUEST, NOT A QUEUE ROW (queue row 1753). Row ids and PR numbers share one integer space, and a
// run passed its ROW id to `npm run land:pr`: number 1741 was a different branch's pull request, already merged, and
// the lander read it, said MERGED, opened nothing, and only failed later on a tree proof that reads like a puzzle. Four
// things now make that shape impossible to mistake for a landing. The first line printed names the pull request's own
// title and head, so a wrong number is visible before anything else. The plan refuses a pull request whose head is not
// this tree's branch - naming both - unless this tree was CUT FROM that head, which the head commit's ancestry proves.
// A pull request merged BEFORE the call says so and reports no landing, because a run that merged nothing must never be
// read as one that did. And after the merge the lineage is required, not assumed: the merge commit must contain the
// local tip, or the tree proof must carry the branch when a rebase or a squash re-created the commits, and a merge that
// carries neither fails loudly as `MERGED but does not carry this branch` with the remedy in the same sentence.
//
// TWO ORDERING DEFECTS ON A MOVED BASE (queue row 1596, bugs #9 and #10). A refusal that runs before the step that
// would settle it strands the landing, and both of these did. The CONFLICTING check came BEFORE the alignment, so a
// branch whose base moved over its version bump could never reach the rewrite that removes exactly that disagreement:
// the only way through was a hand rebase and a force-push. The alignment now runs first when this clone's own merge
// shows the conflict is over the files the landing writes - and only then; any other conflict is refused where it was.
// And the tree proof compared the merged tree with `mergeCommit^1`, which is the base only on a branch that collapsed
// to one commit: on a longer one it is the previous replayed commit, so `merge-tree` of it and the tip counts the
// branch's earlier work twice and a merge GitHub had already made read as dropped - the version, render and tag steps
// never ran. The proof now resolves the base the merge used (the tree of a merge between it and the tip), and when no
// candidate answers it compares the branch's own delta path by path. Only a path the merge really dropped stops the
// landing there.
//
// THE SAME MOVED BASE, ONE WINDOW LATER (queue row 1598, bug #13). Fixing the two above still left the receipt's
// pre-flight and the merge about thirteen minutes apart: the pre-flight rebases the branch onto origin/main and runs
// the touched tests there, and the merge then asks the host to rebase onto whatever main IS. On PR #1678 attempt 1
// main moved inside that window, the pre-flight was green, and the merge answered "Pull Request has merge
// conflicts"; attempt 2 landed only because main stayed quiet. So the base is now re-read immediately before the
// merge, and when it differs from the base the receipt proved, the branch is re-aligned onto the new base and the
// receipt is taken again - about thirteen minutes slower, and NEVER a merge on a proof taken on another base. A
// quiet base costs the one extra read and lands in the single pass it always did.
//
// AND THAT RE-READ IS NOT A VOTE ON A RED PRE-FLIGHT (queue row 1601, bug #15). On PR #1685 attempt 1 the base moved
// between the alignment's read and the receipt's rebase: the pre-flight went RED saying the branch no longer rebased
// cleanly, the re-read then saw a quiet base - the receipt had already read the base the merge landed on - and the
// lander merged on the red. So a red pre-flight is now an unconditional refusal, judged before the base is read
// again. The re-run that followed refused to re-align because the need to align was read back from the first run
// (the branch's version line and entry were already the base's, `needsAlign` false), and the branch needed a hand
// rebase onto main. So the need to align is now DERIVED from the branch and the base on every run: when the branch
// no longer rebases cleanly over the files the landing writes, and the branch's copies of them are copies the base
// itself carried, the branch is aligned onto the base again and the receipt proved there before any merge.
//
// THE FIELD THAT SAYS THE MERGE CANNOT BE ATTEMPTED (queue row 1855). `mergeable` and `rebaseable` answer different
// questions: mergeable says a merge can be MADE, rebaseable says the head can be LINEARISED onto the base. A head
// carrying a merge commit of its base reads `mergeable: true` with `rebaseable: false` - PR #1876 did, on this
// repository - and this tool's only merge is `--rebase`, so that merge could only ever be refused. It was refused with
// "Base branch was modified. Review and try the merge again.", a sentence about the base nobody had touched, and the
// intended squash fallback never fired because that text matched none of its patterns. So `rebaseable` is read in the
// plan and the head is refused BY NAME before the merge is attempted, with the remedy; the generic sentence is taught
// to the fallback; and a refusal that talks about the base is checked against the base's actual sha before it is
// repeated. The same push of a merge-free head on the same base read `rebaseable: true` and merged at once.
//
// A rebase merge GitHub will not perform - a turnover branch that merged the base into itself carries merge
// commits, and GitHub refuses to rebase those - falls back to `--squash --admin`, and the merged tree is proved
// against the branch tip before the landing is called finished. A squash collapses commits, so only the TREE
// proves nothing was dropped. A tree that differs from the branch tip ONLY in CHANGELOG.md is not a stopped
// landing: the branch carried a render made before other landings, the merge kept the base's copy, and the render
// below rewrites that file from the merged history, so the tag move and the render still run. Any other dropped
// path still stops the landing before the checkout moves, with the same sentence it has always printed.
//
// THE NUMBER IS THE LANDING'S, TAKEN FROM THE TARGET (queue row 1577). A branch's number is a guess made when it
// was cut, and two branches make it at once: that is the conflict this landing removes. Before the merge the
// branch's package.json version line and CHANGELOG.md are set to the TARGET's own (tools/land-version.mjs), so no
// two branches can disagree about either file and neither merge needs a rebase; after it, at the merged tip, the
// lander writes the next number above the target's at the LEVEL the branch judged, places the branch's changelog
// entry at the top of the target's file with its text verbatim, and claims the number with an annotated tag at the
// commit that declares it. What the branch judged is recorded before the rewrite, so a re-run reads it back instead
// of guessing, and a level that cannot be read stops the landing BEFORE the merge.
//
// A LANDING-TIME REPORT IS JUDGED AGAINST THE NUMBER THIS LANDING WILL WRITE (row 1582). The page gate used to
// compare a page's claim with the branch's package.json, which is the BASE's number on a branch that leaves the bump
// to the lander: PR #1660's page honestly named the next minor, the gate called the page the fault, and its suggested
// repair was a no-op. The comparison is now against `takeover.version` - the number this run is about to write - so a
// feat commit with a page naming the next minor lands with no manual bump, and a page that names a number the landing
// will not write is refused with the branch's number, the landing's number, and the command that fixes the wrong half.
//
// A SALVAGE COMMIT IS FOLDED, NEVER LANDED. The panel commits a reaped run's uncommitted files as
// `wip: row <id> salvaged from run <run>` (lib/jobs.js). Landed by a rebase, that machine subject reaches the base
// as its own commit and tools/changelog.mjs lists it under "### Other" - which is how five of them were published
// by v2.26.0. So before the merge, the branch's own commits are read; each salvage commit is folded into the
// commit that follows it (the successor's tree already carries the salvaged files, so the fold preserves every
// tree byte for byte), the branch is rewritten locally and force-pushed with a lease, and the land log names each
// fold. A salvage commit with no successor, a salvage merge commit, or a landing run from a tree that is not the
// PR's branch falls back to `--squash --admin`, which collapses the branch to one commit so no salvage subject
// reaches the base either way. The renderer's own predicate is the second net for a landing by hand.
//
// The render itself stays in tools/land.mjs - the incremental path, the one-file commit, the docs-only push and
// the proof are already there, and a second implementation would drift from it. This tool's own output is the
// landing's record: the merge commit, the tip the checkout moved to, and the release count the check printed.
//
// A LANDING MUST NOT DEPEND ON THE PRIMARY CHECKOUT (bug 20, queue rows 1626 and 1632), measured twice in one night.
// `npm run land:pr` refused two pull requests because the PRIMARY checkout carried work the landing does not own:
// first three dirty tracked files another run had left (lib/memory-watch.js, server.js, test/memory-watch.test.js),
// then a STAGED CHANGELOG.md left by an earlier lander that staged it and aborted. Both times the worker fell back to
// a hand REST merge, both merges are untagged, and the second produced a red receipt because a parallel landing had
// touched the same files. One stale index entry in a checkout nobody was watching cost two landings their proof.
//
// THE RULE, and it is the whole of this change: a landing is decided by the BRANCH, the pull request and the REMOTE.
// The primary checkout's working tree is not a fact about the landing, so it is never a reason to refuse one, and
// nothing in this run writes its working tree or stages into its index. The post-merge half - the version write, the
// changelog render, the tag move and the check - is the part that needs a clean checkout, so it runs in a SCRATCH
// CLONE the lander cuts for itself (`openLandingTree`): a `git clone --shared` of the primary, which shares the
// objects the landing has just fetched, checked out on the base at the merged tip. The primary is READ only - a
// fetch, a fast-forward OFFERED at the very end when its tree is in the way of nothing, and one index snapshot taken
// so that an abort can prove it put back exactly what it found (`primaryGuard`). A refusal that does name a foreign
// path names THAT path and says this landing did not stage it, so a manager can clear it in one look.
//
// Every guarantee the command had is kept: the base is re-read between the receipt and the merge, a red pre-flight
// refuses the merge, the number is written at the merged tip, the changelog is rendered there, the release tag is
// moved onto the commit that first declares it, and the receipt is taken from origin/main. What changed is only
// WHERE the working-tree half runs, and who may refuse whom.
//
// THE HEAD IS RE-ALIGNED WHERE IT LIVES, OR BY REF (queue row 1720). A landing run is cut FOR a pull request, so its
// own checkout is on a branch of the panel's (`wtgui/<phrase>`), and the head branch it has to move when the base
// moves is checked out in another tree - usually the turnover tree that owns it. That made every base move inside the
// receipt's fifteen-minute proof a STRANDED landing: the run could not re-align a head it did not have checked out,
// it said so, and the only way to finish was a second run from the tree that did. Measured on 2026-12-30, three
// landings moved main inside one proof. So the route is chosen before anything is rewritten (exported `alignRoute`):
// when this tree IS the head, nothing changes; when another worktree holds it with no tracked change, the branch is
// re-aligned THERE, in place; otherwise it is re-aligned BY REF in a scratch tree of the landing's own, and
// `refs/heads/<branch>` is pushed to the remote by lease (`openRefAlignTree`). A refusal that cannot be avoided ends
// on the next move - the tree and the command that finish it (`realignNextMove`) - because a refusal with no way
// forward is what cost the board an hour of sleep-polling.
//
// A CONFLICTING ANSWER JUST AFTER THIS RUN'S OWN PUSH IS NOT A CONFLICT (queue row 1737). GitHub recomputes
// mergeability asynchronously and serves the old answer until it does, so a read taken seconds after a force-push can
// name the head that push replaced and call it CONFLICTING - measured on PR #1817, quoted in full at `SETTLE_WAITS_MS`
// below. The read is what was wrong, so the read is what changed: a CONFLICTING or DIRTY answer never ends the wait on
// its own, because it may be the answer GitHub computed for the head this push replaced, so anything short of a verdict
// that permits the merge is re-read on a named, bounded backoff (2 s, 4 s, 8 s; 14 s in all) before it can refuse
// anything - and the trail names the sha each answer described. The wait is reported by name - polls, answers, the head
// each described, elapsed - in the success line and in the refusal, and a refusal that never waited says so, so a stale
// CONFLICTING can never be read as a real one. This is the defect row 1720 named in its own close and did not fix.
//
// THE BASE THAT MOVES UNDER A LANDING, CLOSED IN ONE LOOP WITH A STATED BOUND (queue row 1825). Row 1816's landing
// (PR #1837, 3.92.18) realigned main twice while its worker waited - 3.92.15 and then 3.92.16 landed underneath it -
// and the lander refused twice: first on `mergeable UNKNOWN` (which is "not yet", not "no"), then on `CONFLICTING`
// AFTER its own realignment. The worker reset onto main, re-cherry-picked, re-bumped and landed by hand. The lane
// serialises the landings THIS repository makes; it cannot serialise the ones other assistants make against the same
// base, and this repository now takes a landing every few minutes. So the landing survives a moving base on its own:
//
//   1. AN UNKNOWN ANSWER IS WAITED ON, NOT REFUSED (`waitForMergeable`): it is re-read on the same named backoff the
//      post-push settle uses (2 s, 4 s, 8 s - 14 s in all), and only an answer still UNKNOWN after that bound is a
//      refusal. The plan's own UNKNOWN refusal is unchanged and still names it, so what changed is WHEN it is asked.
//   2. A CONFLICTING OR DIRTY ANSWER READS THE PATHS ITSELF (`conflictRepair`): when every path git's own merge names
//      is a file this landing rewrites, the base moved over the branch's number or its entry and the alignment is what
//      removes it - so the branch is re-aligned onto the base as it now is and GitHub is asked again, up to
//      `CONFLICT_ATTEMPTS` (3) realignments for the whole run. When any path is a file the alignment does not rewrite,
//      or the clone's own merge of the base and the branch is clean, the conflict is REAL and is refused with its own
//      words - nothing is forced, and no realign is spent on a guess.
//   3. EVERY REALIGN RE-DERIVES THE NUMBER from the base as it NOW is (`versionFor` with the fresh target and the
//      fetched tags), which is the same call the receipt-time realignment makes. This is the whole of the number
//      rule: the number is written at the merge by tools/land-version.mjs's `applyTakeover`, never here, so a realign
//      never bumps and nothing double-bumps - it only makes sure the number this run announces is above the base it
//      will actually land on.
//   4. AFTER THE LAST ATTEMPT THE REFUSAL IS BY NAME: what moved (both shas), how many attempts were spent, the
//      bound, and the exact remedy. Never a generic message, and never an unbounded loop - the loop is three
//      realignments, the same judgement `BASE_REREAD_ROUNDS` makes about a base that will not hold still.
//
// The hard limits are the ones the row states: a PR whose conflicts are REAL still refuses rather than forcing
// anything; a force-push is only ever the lease the alignment already uses, never over another assistant's commits;
// and the head a merge is asked for is always the head this run just re-read.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { branchesHolding, findDeclaration, repoRoot } from "./release-history.mjs";
import { isSalvageSubject } from "./changelog-scope.mjs";
import { moveReleaseTag, readRemoteTagMap } from "./release-tag.mjs";
import { checkReportVersions, confirmLandingVersions, writeLandingVersions } from "./report-landing-version.mjs";
import { compareVersions, inferLevel, nextVersion } from "./version-number.mjs";
import {
  LANDING_TREE_FAMILY,
  clearLandingRecord,
  landingReceiptStep,
  sweepLandingScratch,
  writeLandingRecord,
} from "./verify-landing.mjs";
import { boxRoots, shortRoot } from "./landing-own-scratch.mjs";
import {
  alignBranch,
  branchCommits as commitsInRange,
  levelChoice,
  readAt,
  readRecord,
  repoKey,
  takeoverStep,
  readTakeover,
  readVersionAt,
  remoteVersions,
  suggestLevel,
  versionFor,
  writeRecord,
  CHANGELOG_FILE,
  PACKAGE_FILE,
  RECORD_SCHEMA,
  releasedAt,
} from "./land-version.mjs";
import { acquireLandingLane, landingOwnedPaths, resolveStateDir } from "../lib/landing-receipt.js";
import { treeOnBranch, worktreeRows } from "../lib/spawn-target.js";

const DASHED = "\u2014"; // the separator tools/changelog.mjs and tools/land.mjs print

// THE PRE-FLIGHT'S OWN BOUNDS, AND WHY THE LANDER PASSES THEM (queue row 1601).
//
// verify-landing.mjs's defaults - 600 s for one file, 900 s for the whole phase - were sized for a touched set of
// small files, and its 600 is that tool's per-FILE number. This repository's lander fixtures are not small:
// test/land-pr-repo.test.js runs its heavy cases in ten lanes, drives a real `git` and a real landing child per
// case, and its wall time has grown landing by landing as each new fixture joined it. Measured from this host's own
// receipts under `.wag/state/landing-receipts`, one row per landing:
//
//   #1655 161 s    #1656 212 s    #1658 255 s    #1659 249 s    #1664 320 s, killed at its 300 s bound
//   #1676 370 s    #1678 425 s    #1685 615 s, green with 15 s of the 20 s grace left    #1687 620 s, killed
//
// The file is progressing, not wedged - every killed run had already printed its landings - so a whole-file bound
// under its measured cost is a red about the host, which is the same defect that file's own header records for its
// per-case bounds. 900 s puts the file bound above the measured cost with room for the fixture or two a later
// landing will add; each case still carries its own ceiling, so a wedged case is killed and named rather than
// hanging the run.
//
// The phase budget buys the rest of the set: the first file is followed by test/land-pr.test.js (~25 s) and
// test/land-version-collision.test.js (~250 to 300 s), and the last of them is only reached with what the first
// left. 1800 s covers the three with room, and a landing that does burn it is still a bounded stop, not a turn
// spent waiting.
//
// RAISED FOR BUG 20 (queue rows 1626 and 1632), measured: a landing now cuts a tree of its own, so each case in
// test/land-pr-repo.test.js pays about twenty more git spawns, and this host currently pays one to two seconds per
// spawn under load. Measured 2026-12-30 with the file's own lanes: 390 s for seven of its cases in flight and 444 s for
// a single case that overran its old 300 s bound, and the whole file (30 cases, ten lanes) has taken 20 minutes or more
// while other landings ran beside it. 1200 s was still under that on PR #1710, whose pre-flight went RED on the file's
// bound alone with no failing test. 1800 s puts the file bound above the measured cost with room for the fixture or two
// a later landing will add; each case still carries its own ceiling, so a wedged case is killed and named.
const RECEIPT_FILE_BOUND_S = 1800;
const RECEIPT_BUDGET_S = 2400;

function run(cmd, args, { cwd, timeout = 120000 } = {}) {
  const r = execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return String(r || "").trim();
}

function git(root, args) {
  return run("git", ["-C", root, ...args]);
}

function gitOk(root, args) {
  try {
    return git(root, args);
  } catch {
    return null;
  }
}

// Whether a rev resolves here. A PR head that this clone does not carry is not an error: the tree proof then uses
// the tip of the tree the landing runs in.
function gitHas(root, rev) {
  try {
    git(root, ["cat-file", "-e", rev]);
    return true;
  } catch {
    return false;
  }
}

// THE PATHS GITHUB READS AS CONFLICTING, read from this clone (queue row 1596, bug #10). `merge-tree --write-tree`
// writes the merge's tree and lists the conflicted paths, exiting 1 when there is a conflict; the tree line comes
// first, so the paths are what follows it. A merge that is clean answers []; a command that could not run answers
// `ok: false`, because "the merge did not run" is not "nothing conflicts".
export function conflictedPaths({ root, base, tip }) {
  if (!base || !tip) return { ok: false, paths: [], why: "no base and branch tip to compare" };
  // The tree is always the first line, clean or not: what follows it is the conflicted paths, and nothing else can be
  // read as one - a clean merge must answer [] rather than the tree's own oid.
  const parse = (text) => String(text || "").split("\n").map((line) => line.trim()).filter(Boolean).slice(1);
  try {
    const out = run("git", ["-C", root, "merge-tree", "--write-tree", "--no-messages", "--name-only", base, tip]);
    return { ok: true, paths: parse(out) };
  } catch (e) {
    const status = e && typeof e.status === "number" ? e.status : null;
    if (status !== 1) {
      return { ok: false, paths: [], why: `git merge-tree did not run - ${String((e && (e.stderr || e.message)) || e).trim().split("\n")[0] || "unknown error"}` };
    }
    return { ok: true, paths: parse(e.stdout) };
  }
}

// ---------- the pure half: what is this landing ----------

export function parseArgs(argv) {
  const opt = { pr: null, base: "main", remote: null, check: false, fetch: true, gh: null, help: false, method: "rebase", admin: false, sweep: true, laneWaitS: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--check") opt.check = true;
    else if (a === "--base") opt.base = String(argv[(i += 1)] || "");
    else if (a === "--remote") opt.remote = String(argv[(i += 1)] || "");
    else if (a === "--lane-wait") opt.laneWaitS = Number(argv[(i += 1)] || "");
    else if (a === "--no-fetch") opt.fetch = false;
    // The landing prompt names the route it wants: `npm run land:pr -- <n> --squash --admin`. Every merge this
    // command makes already carries --admin, and the flag is accepted so that prompt runs as written instead of
    // failing on a second spelling of the same bypass. --rebase is the default and is accepted for symmetry.
    else if (a === "--squash") opt.method = "squash";
    else if (a === "--rebase") opt.method = "rebase";
    else if (a === "--admin") opt.admin = true;
    // A test seam, not a feature: the suite answers for gh with a script, so the orchestration (which gh
    // arguments, in which order, against which checkout) is proved without a live pull request.
    else if (a === "--gh-script") opt.gh = String(argv[(i += 1)] || "");
    // THE SWEEP IS ON BY DEFAULT (queue row 1643): a landing in flight is the one thing that can finish what a killed
    // landing could not, and its pre-flight is the only moment every landing pays anyway. `--no-sweep` exists for a
    // fixture that must read a temp directory exactly as it wrote it.
    else if (a === "--no-sweep") opt.sweep = false;
    else if (a === "--help" || a === "-h") opt.help = true;
    else if (/^\d+$/.test(a) || /^https?:\/\//.test(a)) opt.pr = a;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opt;
}

// GitHub's own answer about whether it can merge, reduced to the two fields the plan and `--check`'s verdict both
// read. `mergeable` is MERGEABLE, CONFLICTING or UNKNOWN; `mergeStateStatus` adds DIRTY for a branch carrying
// conflicts, plus BLOCKED (branch protection, which --admin is for) and BEHIND (a base that moved, which a merge
// handles). An absent field reads UNKNOWN, the honest default: GitHub computes mergeability lazily after a push.
export function mergeRead(pr) {
  return {
    mergeable: String((pr && pr.mergeable) || "UNKNOWN").toUpperCase(),
    mergeStateStatus: String((pr && pr.mergeStateStatus) || "UNKNOWN").toUpperCase(),
    // `rebaseable` is the second question (queue row 1855), and it is kept as a THREE-WAY answer: true, false, or null
    // when the host did not send it. A stand-in host and a GitHub that has not computed it both send nothing, and
    // "not said" must never be read as "no" - only an explicit false refuses.
    rebaseable: pr && typeof pr.rebaseable === "boolean" ? pr.rebaseable : null,
  };
}

// The refusal GitHub's own answer earns, or null when nothing in it forbids the merge. CONFLICTING and DIRTY are
// the two that mean GitHub cannot merge this at all, and each is named by the field it was read from. UNKNOWN is
// neither a no nor a yes - after a push GitHub has not computed it yet - so it is refused AS UNKNOWN rather than
// borrowing either answer.
export function mergeRefusal(pr) {
  const read = mergeRead(pr);
  if (read.mergeable === "CONFLICTING") return { field: "mergeable", value: "CONFLICTING", unknown: false };
  if (read.mergeStateStatus === "DIRTY") return { field: "mergeStateStatus", value: "DIRTY", unknown: false };
  if (read.mergeable === "UNKNOWN") return { field: "mergeable", value: "UNKNOWN", unknown: true };
  if (read.mergeStateStatus === "UNKNOWN") return { field: "mergeStateStatus", value: "UNKNOWN", unknown: true };
  return null;
}

// IS THIS ANSWER THE HOST SAYING "NOT YET"? (queue row 1825.) UNKNOWN is the field GitHub serves while it has not
// computed mergeability for a head - after a push, after a force-push, after a branch is created - and it is neither a
// no nor a yes. It is the one answer the lander WAITS on rather than refuses (`waitForMergeable`), so the test for it
// is named once, here, and read by the wait and by the caller that decides whether to wait at all.
export function mergeUnknown(pr) {
  const blocked = mergeRefusal(pr);
  return Boolean(blocked && blocked.unknown);
}

// A HEAD THAT CANNOT BE LINEARISED, REFUSED BEFORE THE MERGE IS ATTEMPTED (queue row 1855). PR #1876 read
// `rebaseable: false` with `mergeable: true` because its head carried a merge commit of main, and this lander's only
// merge is `--rebase`, so the merge could only ever be refused - with GitHub's "Base branch was modified. Review and
// try the merge again.", which reads as a base that moved and had not. The field is knowable at the plan, so it is
// answered here, by name, with the remedy in the same sentence: a head that cannot be rebased is rebuilt merge-free,
// it is not re-run. A MERGED PR is exempt, and `rebaseable: null` is never a refusal - a host that did not say must
// not be read as a no.
//
// AND THE SAME CONDITION IS READ FROM THE BRANCH ITSELF, because GitHub computes `rebaseable` lazily and answers null
// until it has. Every merge commit in base..tip is a commit GitHub's rebase cannot replay, so `merges` - the branch's
// own history, read by the caller with `git rev-list --merges` - makes the refusal fire before the host has said
// anything. That is the difference between a guard and a guard whose trigger cannot fire.
//
// THE SQUASH ROUTE IS NOT REFUSED. A squash does not replay the branch on the base, so a merge commit in the head is
// no obstacle to it - and squashing is exactly the fallback this tool's own rebase route takes when GitHub will not
// rebase. Refusing the one route that can land this head would delete the escape hatch instead of warning about it,
// so the refusal names that route in the remedy it prints.
export function unrebaseableRefusal({ pr = null, baseRef = "main", method = "rebase", merges = [] } = {}) {
  if (!pr || pr.merged) return null;
  if (method === "squash") return null;
  const said = mergeRead(pr).rebaseable === false;
  const carrying = (Array.isArray(merges) ? merges : []).filter(Boolean);
  if (!said && !carrying.length) return null;
  const evidence = said
    ? `rebaseable: false${carrying.length ? `, and ${carrying.length} merge commit${carrying.length === 1 ? "" : "s"} in ${baseRef}..HEAD` : ""}`
    : `${carrying.length} merge commit${carrying.length === 1 ? "" : "s"} in ${baseRef}..HEAD`;
  return {
    action: "refuse",
    code: "rebaseable",
    why:
      `PR #${pr.number} is not rebaseable (${evidence}) - the head carries a merge commit of its base, so it cannot be ` +
      `linearised; rebuild it merge-free (git log --merges ${baseRef}..HEAD names each merge to drop, then push the branch) ` +
      `and run this again; no merge was attempted, and --squash --admin lands this head as it stands`,
  };
}

// WHAT THE BASE DID, MEASURED RATHER THAN REPEATED (queue row 1855). GitHub answers a rebase it cannot apply with
// "Base branch was modified. Review and try the merge again." - a sentence about the base - and this lander passed it
// on as the cause. On PR #1876 it was measured false twice: origin/main was 39be9b6 before the attempt and 39be9b6
// after the refusal. So the claim is READ and then CHECKED: the sha the merge was asked on is compared with the base
// now, and only a changed sha is reported as a base that moved. An unchanged one says so, with the sha, and the
// merge's own words stay the answer - printed verbatim by the caller.
export function baseMoveClaimed(text) {
  return /base branch (?:was|has been) (?:modified|updated)/i.test(String(text || ""));
}

export function baseMoveClaim({ said = null, askedBase = null, currentBase = null, baseRef = "origin/main" } = {}) {
  if (!baseMoveClaimed(said)) return { moved: null, why: null };
  if (askedBase && currentBase && askedBase === currentBase) {
    return {
      moved: false,
      why:
        `${baseRef} did not move - it is still ${short(askedBase)}, the base this merge was asked on - so "the base was ` +
        `modified" is the host's own wording, not this repository's state`,
    };
  }
  if (askedBase && currentBase) {
    return {
      moved: true,
      why: `${baseRef} moved from ${short(askedBase)} to ${short(currentBase)} while this merge was being attempted, so the refusal is about the base`,
    };
  }
  return {
    moved: null,
    why: `${baseRef} could not be read after the refusal, so whether it moved cannot be said - the merge's answer stands on its own`,
  };
}

// The PR as gh reports it, reduced to the facts the landing judges. `merged` is the only state this command acts
// on; a CLOSED PR is a refusal, because landing a closed one is somebody else's PR and somebody else's branch.
// `mergeable` and `mergeStateStatus` are GitHub's answer, read here so the plan can refuse before any merge is
// attempted; `headCommit` is the PR's head sha, which the tree proof prefers when this clone carries it.
export function readPullRequest(json) {
  const view = typeof json === "string" ? JSON.parse(json) : json || {};
  const state = String(view.state || "").toUpperCase();
  return {
    number: view.number ?? null,
    url: view.url || null,
    // THE PULL REQUEST'S OWN NAME (queue row 1753). A number alone cannot tell a worker whose pull request it is, and
    // the first line this command prints names the title and the head so a number read off the wrong list is visible
    // before anything is merged.
    title: view.title || null,
    state,
    merged: state === "MERGED",
    mergeCommit: view.mergeCommit && view.mergeCommit.oid ? String(view.mergeCommit.oid) : null,
    base: view.baseRefName || null,
    head: view.headRefName || null,
    headCommit: view.headRefOid ? String(view.headRefOid) : null,
    ...mergeRead(view),
  };
}

// ---------- the number is a pull request, not a queue row (queue row 1753) ----------
//
// A ROW ID AND A PR NUMBER SHARE ONE INTEGER SPACE, and that collision already cost a night's work. A run finished row
// 1741's work as c9f29de1 and called `npm run land:pr -- 1741` with its ROW id where a pull request number goes.
// Number 1741 was a different pull request - another branch's, already merged - and the lander read it, said it was
// MERGED, opened nothing, and only failed later on a tree proof that reads like a puzzle rather than a refusal. A
// lander that prints MERGED on somebody else's pull request teaches every worker to close a row that never landed.
//
// So the FIRST question the plan asks is whether the pull request belongs to this tree at all. Two shapes are this
// tree's own landing, and nothing else is:
//
//   - the tree is checked out ON the pull request's head branch (the ordinary landing run); or
//   - the tree was CUT FROM that head - the panel's landing branch, `wtgui/<phrase>` - which is proved by the head
//     commit being an ancestor of this tree's HEAD **and** the head not already being in the base. The second half is
//     what the first real reproduction taught: a pull request merged an hour ago fast-forwards main to its own head,
//     so every checkout at main "contains" it, and ancestry alone would wave the collision straight through.
//
// That read needs git, so the caller makes it and the decision stays pure: the refusal is pinned by
// test/land-pr.test.js with no repository at all.
//
// A pull request whose head is neither is refused by name, before its state, its base or GitHub's mergeability is
// judged - every sentence below would otherwise be about the wrong pull request.
export function prHeadRefusal({ pr = null, branch = null, headIsAncestor = false, headLanded = false, base = null } = {}) {
  if (!pr || !pr.head) return null; // the host named no head branch: there is nothing to compare
  if (branch && branch === pr.head) return null; // this tree IS the pull request's branch
  if (headIsAncestor && !headLanded) return null; // cut from that head, which is not already landed: a landing branch of its own
  return {
    code: "head",
    why:
      `PR #${pr.number} is head ${pr.head}, this tree is on ${branch || "a detached HEAD"}, so ${pr.number} does not name ` +
      `this branch's pull request${pr.title ? ` (PR #${pr.number} is "${pr.title}")` : ""}` +
      `${headLanded ? `; its head is already in ${base || "the base"}, so it is somebody else's landed pull request, not a branch this tree carries` : ""}` +
      `; a queue row id is not a pull request number - run this command in the tree checked out on ${pr.head}, or pass the ` +
      `number of THIS branch's own pull request`,
  };
}

// The decision, every input named. It is made before anything is merged, so `why` is also the reason nothing was
// touched. The inputs are the pull request, its target and the route - NEVER the primary checkout (bug 20, rows 1626
// and 1632). A checkout's dirty files, its staged index and the branch it happens to be on are facts about that
// checkout; the landing renders and stages in a scratch clone of its own (`openLandingTree`), so none of them can
// decide whether a pull request may land. `primaryStanding` is what reports them, in a line that is not a refusal.
export function landPrPlan({ pr, base, method = "rebase", branch = null, headIsAncestor = false, headLanded = false, settle = null, baseRef = null, merges = [] }) {
  // The route the caller asked for, named in every message that offers one: a squash and a rebase leave different
  // history, and the fix for a CONFLICTING branch differs too (a squash route merges the base INTO the branch; a
  // rebase route replays it, which is what GitHub's own rebase would produce).
  const via = method === "squash" ? "--squash --admin" : "--rebase --admin";
  const clearConflict =
    method === "squash"
      ? `merge ${base} into the branch, push it and run this again`
      : `rebase it onto ${base}, force-push and run this again`;
  if (!pr || !pr.state) {
    return { action: "refuse", code: "no-pr", why: "gh did not report a pull request - nothing to land" };
  }
  // THE PULL REQUEST MUST BE THIS TREE'S, and that is asked first (queue row 1753). A number that names another
  // branch's pull request is the wrong number, and CLOSED, base and mergeability would all be sentences about it.
  const stranger = prHeadRefusal({ pr, branch, headIsAncestor, headLanded, base });
  if (stranger) return { action: "refuse", code: stranger.code, why: stranger.why };
  if (pr.state === "CLOSED") {
    return { action: "refuse", code: "closed", why: `PR #${pr.number} is CLOSED, not MERGED - there is nothing to land; reopen it, or open a new pull request` };
  }
  if (pr.base && pr.base !== base) {
    return { action: "refuse", code: "base", why: `PR #${pr.number} targets ${pr.base}, not ${base} - this command lands ${base} and renders its changelog` };
  }
  // GitHub's own answer, refused by name BEFORE anything is merged. A branch GitHub cannot rebase (a turnover
  // branch carrying merge commits) and a branch GitHub reads as conflicting both used to surface only after the
  // command had decided to proceed, which is how PR #956 cost a run. A MERGED PR is exempt: GitHub stops computing
  // mergeability once a PR is merged, and there is no merge left to gate.
  if (!pr.merged) {
    const blocked = mergeRefusal(pr);
    if (blocked && blocked.unknown) {
      const read = mergeRead(pr);
      return {
        action: "refuse",
        code: "unknown",
        why:
          `GitHub has not finished computing whether PR #${pr.number} can merge (mergeable ${read.mergeable}, mergeStateStatus ${read.mergeStateStatus}) - that is not a no and not a yes, so this command will not guess; re-read it in a moment` +
          ` - ${settleSentence(settle)}`,
      };
    }
    if (blocked) {
      return {
        action: "refuse",
        code: blocked.value === "CONFLICTING" ? "conflicting" : "dirty",
        why:
          (blocked.value === "CONFLICTING"
            ? `PR #${pr.number} is CONFLICTING against ${base} (mergeable CONFLICTING) - GitHub cannot merge it until the branch carries ${base}: ${clearConflict}`
            : `PR #${pr.number} is DIRTY against ${base} (mergeStateStatus DIRTY) - GitHub reads the branch as carrying conflicts: ${clearConflict}`) +
          ` - ${settleSentence(settle)}`,
      };
    }
    // THE HEAD'S OWN SHAPE, judged beside GitHub's mergeability and before anything is merged (queue row 1855). A
    // head carrying a merge commit of its base reads mergeable but not rebaseable, and the rebase route cannot land
    // it: refused here, by name, with the remedy, instead of by the host's generic sentence afterwards. `merges` is
    // the same condition read from the branch, so a host that has not computed the field cannot hide it.
    const shape = unrebaseableRefusal({ pr, baseRef: baseRef || base, method, merges });
    if (shape) return shape;
  }
  // THE PRIMARY CHECKOUT'S STATE IS NOT ASKED HERE (bug 20, rows 1626 and 1632). It used to be three refusals - a
  // checkout on another branch, a checkout carrying tracked changes, a checkout with commits the base does not have -
  // and every one of them let a run that had nothing to do with this landing stop it. The working-tree half of a
  // landing now happens in the lander's own scratch clone, so what is left is the fast-forward OFFERED at the end,
  // which the primary's own state may decline without the landing being any less finished.
  if (pr.merged) {
    // ALREADY MERGED BEFORE THIS CALL IS NOT A LANDING (queue row 1753). The passenger of the row-id collision was
    // exactly this: a pull request that read MERGED because somebody else merged it earlier tonight, reported as if
    // this run had landed it. The action stays `skip-merge`, because a genuine re-run does have the version, the
    // render and the tag still to do, but the sentence says what is true and the final verdict refuses to call it a
    // landing: the pull request was merged BEFORE this call, and this run merges nothing.
    return {
      action: "skip-merge",
      code: "already-merged",
      why: `PR #${pr.number} was already MERGED before this call${pr.mergeCommit ? ` at ${pr.mergeCommit.slice(0, 7)}` : ""} - this run merges nothing and reports no landing; only the version, the render and the tag are left`,
    };
  }
  const { mergeable, mergeStateStatus } = mergeRead(pr);
  return {
    action: "merge",
    why: `PR #${pr.number} would be merged with ${via} (mergeable ${mergeable}, mergeStateStatus ${mergeStateStatus}), the changelog rendered at the merged tip in a tree of the landing's own, and the primary checkout offered a fast-forward at the end`,
  };
}

const short = (oid) => String(oid || "").slice(0, 7);

// A rebase or a squash re-creates the branch's content on a NEW commit, so the tree is the only thing that survives
// the merge - and comparing trees is what proves the landing carried the branch whole. A merged tree equal to the
// branch tip's is byte identity. When the base moved after the branch was cut, the merged tree is instead the tree
// of a merge between that base and the tip, which is what GitHub's own merge produces; that still proves every
// branch change is present. Anything else is content the landing dropped or changed, and must not be reported.
export function verifyMergedTree({ mergedTree, tipTree, expectedTree, tipCommit, mergedCommit, base }) {
  if (!mergedTree) {
    return { ok: false, identical: false, why: `the merged commit ${short(mergedCommit)} carries no readable tree, so this landing cannot be proved` };
  }
  if (tipTree && mergedTree === tipTree) {
    return {
      ok: true,
      identical: true,
      why: `the merged tree ${short(mergedTree)} is byte-identical to the branch tip ${short(tipCommit)}`,
    };
  }
  if (expectedTree && mergedTree === expectedTree) {
    return {
      ok: true,
      identical: false,
      why: `the merged tree ${short(mergedTree)} is the merge of ${base} and the branch tip ${short(tipCommit)}, so every branch change is present (${base} moved after the branch was cut)`,
    };
  }
  return {
    ok: false,
    identical: false,
    why:
      `the merged tree ${short(mergedTree)} is neither the branch tip ${short(tipCommit)}` +
      (expectedTree ? ` nor the merge of ${base} and it (${short(expectedTree)})` : "") +
      ` - the landing dropped or changed content, so it cannot be reported as finished`,
  };
}

// THE MERGE MUST CONTAIN THIS BRANCH, and "MERGED" is not that claim (queue row 1753). A pull request state is a fact
// about a NUMBER on the host; whether the commit that landed was this tree's work is a fact git can answer, and it was
// not being asked. The collision it cost: a run merged nothing, read another branch's PR as MERGED, and its tree proof
// failed with two blob ids and no remedy, which is the shape a tired worker closes a row on.
//
// So the answer is one of three, and the first two are a line a reader can quote:
//
//   ancestor  `git merge-base --is-ancestor <tip> <merged>` said the merge contains this branch's tip. The strongest
//             answer, and the ordinary one when the branch was aligned onto the base and the host fast-forwarded.
//   tree      the tip is NOT in the merge's ancestry - a rebase or a squash RE-CREATES the commits, so it never is -
//             and the tree proof carries the branch instead: the merged tree is byte-identical to the tip's tree, or
//             the tree of a merge between the base and it. The line says which, because the two are different proofs.
//   neither   MERGED but does not carry this branch: the one refusal this row exists to print, with the remedy in the
//             same sentence, and never as success.
//
// `treeWhy` is the tree proof's own sentence when it passed (see verifyMergedTree); the caller passes it so the two
// proofs are never re-worded into a third.
export function mergeCarriesBranch({
  tipCommit = null,
  mergedCommit = null,
  branch = null,
  ancestor = false,
  treeCarried = false,
  treeWhy = null,
  treeFailure = null,
  base = null,
} = {}) {
  const at = short(mergedCommit);
  if (!mergedCommit || !tipCommit) {
    return {
      ok: false,
      via: "none",
      why: `there is no merge commit and no branch tip to compare, so MERGED cannot be called this branch's landing`,
    };
  }
  // A TREE PROOF THAT FAILED IS NOT OUTWEIGHED BY ANCESTRY: a merge commit can contain the branch's tip as a parent and
  // still resolve its content away, which is what the tree proof exists to catch. The failure sentence is the row's,
  // with the tree proof's own finding in it and the remedy after it.
  if (treeFailure) {
    return {
      ok: false,
      via: "none",
      why:
        `MERGED but does not carry this branch: ${treeFailure}${branch ? ` (${branch})` : ""} - push ${branch || "the branch"} and open a new PR; ` +
        `nothing was fast-forwarded or rendered, and this is not a landing`,
    };
  }
  if (ancestor) {
    return {
      ok: true,
      via: "ancestor",
      why: `the merge carries this branch - ${at} contains ${short(tipCommit)} (git merge-base --is-ancestor), and this tree is on ${branch || "its own branch"}`,
    };
  }
  if (treeCarried) {
    return {
      ok: true,
      via: "tree",
      why:
        `the merge carries this branch - git merge-base --is-ancestor says ${short(tipCommit)} is not in ${at}'s ancestry, which is what a rebase or a squash leaves, ` +
        `and the tree proof carries it instead: ${treeWhy || "the merged tree is the branch tip's"}`,
    };
  }
  return {
    ok: false,
    via: "none",
    why:
      `MERGED but does not carry this branch: the merge at ${at} does not contain ${short(tipCommit)}${branch ? ` (${branch})` : ""}` +
      `${base ? ` and it is not the tree of ${base} merged with it` : ""} - push ${branch || "the branch"} and open a new PR; ` +
      `nothing below this point ran, and this is not a landing`,
  };
}

// The one delta a landing can repair in the same run. A branch that carried a render made before other landings
// brings its own CHANGELOG.md, and the merge can keep the base's copy instead: the merged tree then differs from
// the branch tip, but only in that one file. The render that follows rewrites CHANGELOG.md from the merged
// history, so the file the merge chose cannot be content the landing lost - the tag move and the render must
// still run. Any other path is a real drop, and the landing stops and says so.
export const CHANGELOG_PATH = "CHANGELOG.md";

export function changelogOnlyDelta(statusLines = []) {
  const paths = [];
  for (const raw of Array.isArray(statusLines) ? statusLines : []) {
    const line = String(raw ?? "").trim();
    if (!line) continue;
    // `--name-status` writes `<status>\t<path>`; a rename or copy carries a second path, and both are changes.
    // The whitespace split is the fallback for a line that lost its tab (a caller's own fixture, not git's).
    const parts = line.includes("\t") ? line.split("\t") : line.split(/\s+/);
    for (const part of parts.slice(1)) {
      const at = part.trim();
      if (at) paths.push(at);
    }
  }
  return paths.length > 0 && paths.every((at) => at === CHANGELOG_PATH);
}

// THE TWO FILES A MOVED BASE LEAVES BEHIND, AND WHY THE LANDING SURVIVES THEM (queue row 1593).
//
// The version and the changelog entry are written at the merged tip by the version step, from the merged history -
// not carried by the branch. So when the base moves between the branch's alignment and the merge, the landed tree
// carries the NEW base's package.json and CHANGELOG.md, while the branch tip still carries the base's number as it
// was when the branch was aligned. The delta is exactly those two files, and both are files this landing rewrites
// afterwards. A proof that stopped on them stranded the version step - the lander announced 3.59.0, never ran its
// write, and main stayed at 3.58.0 with a page claiming 3.59.0 (PR #1664).
//
// So the tree proof accepts a delta over these two paths, says which files and who repairs them, and keeps stopping
// on every other path: content the merge dropped is content nobody would rewrite.
//
// THE LIST ITSELF LIVES IN lib/landing-receipt.js (queue row 1573), because the post-merge receipt has to exclude the
// same two paths from its own blob compare and two spellings of the rule would let one gate tolerate what the other
// reddens. This name stays for the callers and tests that already read it.
export const LANDING_OWNED_DELTA = landingOwnedPaths();

export function landingOwnedDelta(statusLines = []) {
  const paths = [];
  for (const raw of Array.isArray(statusLines) ? statusLines : []) {
    const line = String(raw ?? "").trim();
    if (!line) continue;
    const parts = line.includes("\t") ? line.split("\t") : line.split(/\s+/);
    for (const part of parts.slice(1)) {
      const at = part.trim();
      if (at) paths.push(at);
    }
  }
  return paths.length > 0 && paths.every((at) => LANDING_OWNED_DELTA.includes(at));
}

// The same question about a bare path list (a CONFLICTING read is a set of paths, not a `--name-status` delta). Used
// by the one conflict the lander can settle itself (bug #10, below): the two files it rewrites are the only ones a
// conflict may touch for the alignment to be allowed to run BEFORE the refusal.
export function allLandingOwned(paths = []) {
  const list = (Array.isArray(paths) ? paths : []).map((at) => String(at ?? "").trim()).filter(Boolean);
  return list.length > 0 && list.every((at) => LANDING_OWNED_DELTA.includes(at));
}

// ---------- the conflict a moved base makes, and the conflict it cannot (queue row 1825) ----------
//
// The exact fetch a remedy names, from the spelling the base was read at: `origin/main` is one fetch of one branch,
// and a bare `main` has no remote to name.
const fetchLine = (baseRef) => {
  const parts = String(baseRef || "").split("/").filter(Boolean);
  return parts.length > 1 ? `git fetch ${parts[0]} ${parts.slice(1).join("/")}` : "git fetch";
};

// HOW MANY TIMES ONE LANDING WILL RE-ALIGN THE BRANCH FOR A CONFLICTING ANSWER. The same bound the receipt-time
// realignment uses (`BASE_REREAD_ROUNDS`, three), because it is the same judgement: a base that will not hold still
// for one landing cannot be landed on, and a fourth attempt is no more likely to be quiet than the third. The count is
// for the WHOLE run - every realignment made because GitHub answered CONFLICTING or DIRTY draws on it - so no path
// through this file can loop: after the third, the refusal below is the only answer left.
export const CONFLICT_ATTEMPTS = 3;

/**
 * THE DECISION A CONFLICTING OR DIRTY ANSWER EARNS, AND THE WHOLE OF THE MOVED-BASE RETRY (queue row 1825).
 *
 * Row 1816's landing realigned main twice under its worker and the lander refused on CONFLICTING AFTER its own
 * realignment; the worker then reset, re-cherry-picked, re-bumped and landed by hand. The distinction the refusal was
 * missing is the one git can answer: WHICH PATHS the conflict is over.
 *
 *   - every path is a file this landing rewrites (`package.json`, `CHANGELOG.md`): the base moved over the branch's
 *     number or its entry, and the alignment - which pins both to the base's own copies - is exactly what removes it.
 *     So the branch is re-aligned onto the base AS IT NOW IS and the host is asked again, and the answer says which
 *     attempt this is and how many there are.
 *   - any path is a file the alignment does not rewrite: the same lines changed on both sides. A realignment would
 *     force a resolution nobody chose, so it is refused with the paths named, the base's own movement quoted, and the
 *     remedy in the same sentence. This is the hard limit the row states, kept as the first branch that is not owned.
 *   - no path at all, because this clone's own merge of the base and the branch is clean: the answer is the host's
 *     stale one (row 1737's window, one layer out), and it is refused as that - it is not a conflict a realign could
 *     settle, and pretending to realign would spend an attempt proving nothing.
 *   - the paths could not be read: refused as unreadable. A realign on a guess is the one thing this must not do.
 *
 * `attempt` is how many realignments this run has ALREADY spent on conflicts; the bound is `maxAttempts`. The
 * refusals are pure: no git, no clock, no host, so every branch above is pinned in test/land-pr.test.js.
 *
 * WHERE THE NUMBER FITS, EXACTLY (the row's third requirement): this function never writes a number and never bumps.
 * The number is written at the merge, by tools/land-version.mjs's `applyTakeover`, from the base the merge landed on;
 * every caller of this function re-derives the number it ANNOUNCES with `versionFor` against the FRESH base before it
 * re-aligns, so a number another landing spent cannot be the one this run carries. Nothing here can double-bump.
 */
export function conflictRepair({
  pr = null,
  code = "CONFLICTING",
  paths = null,
  readError = null,
  attempt = 0,
  maxAttempts = CONFLICT_ATTEMPTS,
  movedFrom = null,
  movedTo = null,
  baseRef = "origin/main",
} = {}) {
  const said = code === "DIRTY" ? "DIRTY (mergeStateStatus DIRTY)" : "CONFLICTING";
  const list = Array.isArray(paths) ? paths.map((at) => String(at ?? "").trim()).filter(Boolean) : null;
  const whatMoved =
    movedFrom && movedTo && String(movedFrom) !== String(movedTo)
      ? `${baseRef} moved from ${short(movedFrom)} to ${short(movedTo)}`
      : movedFrom && movedTo
        ? `${baseRef} is still ${short(movedTo)}`
        : `${baseRef} could not be compared with the base this branch was cut from`;
  if (list === null) {
    return {
      action: "refuse",
      code: "unreadable-conflict",
      why:
        `PR #${pr} reads ${said} and the paths it conflicts over could not be read - ${readError || "git merge-tree answered nothing"} - ` +
        `so whether a re-alignment could settle it cannot be said; this run does not re-align a branch on a guess - ` +
        `read the conflict yourself (git merge-tree ${baseRef} HEAD), resolve it, and run this again`,
    };
  }
  const beyond = list.filter((at) => !LANDING_OWNED_DELTA.includes(at));
  if (beyond.length) {
    return {
      action: "refuse",
      code: "real-conflict",
      why:
        `PR #${pr} is ${said} over ${list.join(", ")}, and ${beyond.join(", ")} ${beyond.length === 1 ? "is" : "are"} not ` +
        `${beyond.length === 1 ? "a file" : "files"} this landing rewrites - the same lines changed on both sides, so a re-alignment ` +
        `cannot settle it and this run will not force one (${whatMoved}); rebase the branch onto ${baseRef} by hand, resolve ` +
        `${beyond.join(", ")}, push it and run this again`,
    };
  }
  if (!list.length) {
    return {
      action: "refuse",
      code: "clean-locally",
      why:
        `PR #${pr} reads ${said}, but this clone's own merge of ${baseRef} and the re-aligned branch is clean and names no ` +
        `conflicting path - so the answer is the host's own, served for a head this run already replaced, and a re-alignment ` +
        `has nothing left to remove (${whatMoved}); re-read the pull request (gh pr view ${pr}) and run this again`,
    };
  }
  if (attempt >= maxAttempts) {
    return {
      action: "refuse",
      code: "attempts",
      why:
        `PR #${pr} still reads ${said} over ${list.join(", ")} after ${attempt} re-alignment${attempt === 1 ? "" : "s"} ` +
        `(the bound is ${maxAttempts}), and ${whatMoved}: each attempt pinned ${LANDING_OWNED_DELTA.join(" and ")} to the base's ` +
        `own copies, so the base moved over this branch once more than the bound allows; nothing was merged. Remedy: ` +
        `${fetchLine(baseRef)}, read what moved under the branch (git log --oneline HEAD..${baseRef}), and run ` +
        `npm run land:pr -- ${pr} again - a quiet base lands on the first pass`,
    };
  }
  return {
    action: "realign",
    attempt: attempt + 1,
    maxAttempts,
    why:
      `PR #${pr} is ${said} over ${list.join(", ")}, which ${list.length === 1 ? "is a file" : "are files"} this landing ` +
      `rewrites itself, and ${whatMoved}; the branch is re-aligned onto ${baseRef}'s own copies (attempt ${attempt + 1} of ` +
      `${maxAttempts}), the number this landing writes is re-derived from the base as it now is, and the host is asked ` +
      `again before any merge`,
  };
}

/**
 * THE PART OF A CONFLICT REFUSAL THAT NAMES THE FILE AND THE CHECKOUT (bug 20, requirement 2; queue row 1632). The
 * refusal that stopped PR #1705 named nothing: a landing stopped, a person had to work out by hand which path was
 * conflicting and in which tree that was read, and the shape of the earlier instance - "the primary checkout carries 1
 * tracked change" - is the same defect one layer down. So a conflict refusal carries three facts:
 *
 *   - the paths git's own merge named (the only authority for WHAT conflicts, rather than GitHub's field);
 *   - the tree that merge was READ in, named as a PATH, because a refusal over a path has to say where that path is
 *     conflicting: a merge-tree is an object read and cannot be moved by an index, so the tree named here is never
 *     the reason for the refusal, it is where the evidence was taken;
 *   - and which of those paths the alignment would not settle, so the one action left - rebase the branch - is the
 *     action the sentence offers.
 *
 * A refusal that cannot name a path says THAT, with the read it tried: silence about the file is what this exists to
 * end, and "the merge was clean" is a finding, not an omission.
 */
export function conflictDetail({ paths = [], readIn = null, readError = null } = {}) {
  const list = (Array.isArray(paths) ? paths : []).map((at) => String(at ?? "").trim()).filter(Boolean);
  const where = readIn ? `read by git merge-tree in ${readIn}` : "read by git merge-tree in this clone";
  if (readError) return `the paths it conflicts over could not be read - ${where} - ${readError}`;
  if (!list.length) return `no conflicting path can be named - ${where}, and that merge of the base and the branch is clean`;
  const beyond = list.filter((at) => !LANDING_OWNED_DELTA.includes(at));
  const owned = LANDING_OWNED_DELTA.join(" and ");
  const settle = beyond.length
    ? `${beyond.join(", ")} ${beyond.length === 1 ? "is" : "are"} not a file the alignment rewrites, so this conflict is not one it settles`
    : `the alignment rewrites ${owned}, so nothing here is a file it would drop`;
  return `the conflict is over ${list.join(", ")} - ${where} - and ${settle}`;
}

// THE SAME SENTENCE AT EVERY PLACE A CONFLICT REFUSES (bug 20, requirement 2; queue row 1632). The first plan and the
// re-plan taken after a base move both used to stop on GitHub's field alone, so a refusal that is genuinely needed
// named neither the file nor the tree that read it. Measured on PR #1736: the re-align's refusal read "PR #1736 is
// CONFLICTING against main (mergeable CONFLICTING) ... rebase it onto main" with no path, and this clone's own merge
// of the base and the re-aligned branch was clean - the ordinary shape in the seconds after a force-push.
function withConflictDetail(plan, { root, baseRef, tipCommit, read = null }) {
  if (!plan || plan.action !== "refuse" || (plan.code !== "conflicting" && plan.code !== "dirty")) return plan;
  const at = read || conflictedPaths({ root, base: baseRef, tip: tipCommit });
  return {
    ...plan,
    why: `${plan.why}; ${conflictDetail({ paths: at.ok ? at.paths : [], readIn: root, readError: at.ok ? null : at.why })}`,
  };
}

// ---------- the moved base (queue row 1596, bug #9) ----------
//
// THE MERGED TREE CANNOT BE PROVED AGAINST `mergeCommit^1` ON A MOVED BASE. A rebase merge re-creates the branch's
// commits on the base, so `mergeCommit^1` is the base ONLY when the branch collapsed to one commit. For a branch
// carrying more than one, that parent is the PREVIOUS REPLAYED COMMIT, already holding the branch's earlier work,
// and `merge-tree` of it and the branch tip counts that work twice: measured on a two-commit branch whose base moved,
// the merge's tree was 7e20568f, the branch tip's f1dc6bc5, and `merge-tree` of the parent and the tip exited 1 with a
// conflict on the one file the branch appends to. Neither comparandum could match, so a merge GitHub had already made
// was reported as a dropped landing and the version, render and tag steps never ran.
//
// THE PROOF IS RESOLVED, NOT LOOSENED. First the base the merge actually used: every candidate base is asked for the
// tree of a merge between itself and the tip, and the merged tree is proved against the one that answers. When no
// candidate answers (the base is no longer in the clone, or the three-way merge of the whole delta conflicts where the
// commit-by-commit replay did not), the branch's OWN delta is compared path by path: every path the branch changed -
// except the files this landing rewrites and the paths the base moved too, where a three-way result is a resolution
// and not a drop - must carry the branch's bytes in the merged tree. A path the merge really dropped fails there by
// name, which is the only thing that may stop a landing after GitHub has merged it.

export function droppedBranchPaths({ branchDelta = [], baseTouched = [], tipBlobs = {}, mergedBlobs = {}, owned = LANDING_OWNED_DELTA }) {
  const touched = new Set((Array.isArray(baseTouched) ? baseTouched : []).map((at) => String(at ?? "").trim()).filter(Boolean));
  const dropped = [];
  const checked = [];
  for (const raw of Array.isArray(branchDelta) ? branchDelta : []) {
    const parts = String(raw ?? "").trim().split(/\s+/);
    const status = parts[0] || "";
    const at = (parts[1] || "").trim();
    if (!at) continue;
    if (owned.includes(at)) continue;
    if (touched.has(at)) continue;
    checked.push(at);
    const wants = Object.prototype.hasOwnProperty.call(tipBlobs, at) ? tipBlobs[at] : null;
    const has = Object.prototype.hasOwnProperty.call(mergedBlobs, at) ? mergedBlobs[at] : null;
    // A deletion the branch made must stay deleted; anything else must be there, with the branch's own bytes.
    if (status.startsWith("D")) {
      if (has !== null) dropped.push(at);
    } else if (wants === null || has !== wants) {
      dropped.push(at);
    }
  }
  return { ok: dropped.length === 0 && checked.length > 0, dropped, checked };
}

// `path -> blob` for a whole tree, read once: the delta proof compares blobs, never file contents on disk.
export function treeBlobs(root, rev) {
  const text = gitOk(root, ["ls-tree", "-r", rev]);
  const map = {};
  if (!text) return map;
  for (const line of text.split("\n")) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const meta = line.slice(0, tab).trim().split(/\s+/);
    const at = line.slice(tab + 1).trim();
    if (meta.length >= 3 && at) map[at] = meta[2];
  }
  return map;
}

// The proof, resolved. Returns the step's own answer: `ok` with the sentence that says which comparison proved the
// merge, or `ok: false` with the paths the merge really dropped. Never the last command's exit code.
export function resolveMovedBase({ root, baseRef, tipCommit, mergedCommit, mergedTree, bases = [] }) {
  const candidates = [];
  for (const candidate of [mergedCommit ? `${mergedCommit}^1` : null, ...bases, baseRef]) {
    if (!candidate) continue;
    const sha = gitOk(root, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]);
    if (sha && !candidates.includes(sha)) candidates.push(sha);
  }
  for (const base of candidates) {
    const tree = gitOk(root, ["merge-tree", "--write-tree", "--no-messages", base, tipCommit]);
    if (tree && mergedTree && tree === mergedTree) {
      return {
        ok: true,
        how: "merge",
        base,
        tree,
        why: `the merged tree ${short(mergedTree)} is the merge of ${short(base)} and the branch tip ${short(tipCommit)}, so every branch change is present (the base moved between the alignment and the merge)`,
      };
    }
  }
  const from = gitOk(root, ["merge-base", baseRef, tipCommit]);
  if (!from) {
    return { ok: false, how: "none", dropped: [], why: `the merged tree ${short(mergedTree)} cannot be proved: ${baseRef} and ${short(tipCommit)} have no merge base this clone can read` };
  }
  const branchDelta = (gitOk(root, ["diff", "--name-status", "--no-renames", from, tipCommit]) || "").split("\n").filter(Boolean);
  const baseTouched = (gitOk(root, ["diff", "--name-only", "--no-renames", from, baseRef]) || "").split("\n").filter(Boolean);
  const verdict = droppedBranchPaths({
    branchDelta,
    baseTouched,
    tipBlobs: treeBlobs(root, tipCommit),
    mergedBlobs: mergedCommit ? treeBlobs(root, mergedCommit) : {},
  });
  if (verdict.ok) {
    return {
      ok: true,
      how: "delta",
      base: from,
      checked: verdict.checked,
      why:
        `the merged tree ${short(mergedTree)} carries the branch's own bytes on every path it changed that the base did not ` +
        `(${verdict.checked.length}: ${verdict.checked.slice(0, 4).join(", ")}${verdict.checked.length > 4 ? ", ..." : ""}), so nothing was dropped ` +
        `(the base moved between the alignment and the merge; ${baseTouched.length} path${baseTouched.length === 1 ? "" : "s"} of it, and the files this landing writes, are resolved at the merged tip)`,
    };
  }
  return {
    ok: false,
    how: "delta",
    dropped: verdict.dropped,
    checked: verdict.checked,
    why:
      `the merge at ${short(mergedCommit)} dropped or changed ` +
      `${verdict.dropped.join(", ") || "content"} - the branch's own bytes are not at that path, and nothing in this run rewrites it`,
  };
}

// ---------- the base the receipt proved, re-read before the merge (queue row 1598, bug #13) ----------

// HOW MANY TIMES A LANDING WILL RE-ALIGN AND RE-PROVE BEFORE IT REFUSES. The same bound the version alignment uses
// (three re-alignments), because it is the same judgement: a base that will not hold still for the length of one
// proof cannot be landed on, and a fourth attempt is not more likely to be quiet than the third.
export const BASE_REREAD_ROUNDS = 3;

/**
 * THE DECISION BETWEEN THE RECEIPT'S PRE-FLIGHT AND THE MERGE, as a verdict over two commit ids.
 *
 * The receipt proves the content main will contain by rebasing the branch onto origin/main and running the touched
 * tests there; the merge then asks the host to rebase onto whatever main IS. On PR #1678 attempt 1 those were about
 * thirteen minutes apart, main moved inside that window, and the merge answered "Pull Request has merge conflicts"
 * after a green pre-flight - attempt 2 landed only because main happened to stay quiet. The reader's decision
 * (2026-12-29) is that a MOVED BASE RE-ALIGNS THE BRANCH AND RE-PROVES THE RECEIPT ON THE NEW BASE, about thirteen
 * minutes slower, and NEVER merges an aligned tree whose pre-flight was taken on a different base.
 *
 * So: `provedBase` is the base the receipt at hand rebased onto (its `base_commit`); `currentBase` is the base read
 * immediately before the merge. Equal means the quiet base, and today's single pass. A different base means the
 * branch is re-aligned onto it and the receipt taken again. `round` is how many re-alignments have already happened
 * in this run, and a base that keeps moving past the bound is a refusal, never a merge on the wrong proof.
 *
 * A run whose receipt named no base (`provedBase` null - a receipt that could not be produced, or a host that named
 * none) cannot be compared, and says so in a line instead of inventing a proof; that is the behaviour the landing
 * had before this rule, kept so a red receipt still reports rather than stranding a merge the reader asked for.
 */
export function baseRereadVerdict({ provedBase = null, currentBase = null, round = 0, maxRounds = BASE_REREAD_ROUNDS, baseRef = "origin/main" } = {}) {
  if (!currentBase) {
    return {
      action: "refuse",
      why: `refused - ${baseRef} could not be read immediately before the merge, so there is no proof the merge would be on the base the receipt was taken on; nothing was merged`,
    };
  }
  if (!provedBase) {
    return {
      action: "merge",
      why: `no receipt named the base it proved, so ${baseRef} at ${short(currentBase)} is the only base this run has and the merge is not compared against a proof it never took`,
    };
  }
  if (String(provedBase) === String(currentBase)) return { action: "merge", why: null };
  if (round >= maxRounds) {
    return {
      action: "refuse",
      why:
        `refused - ${baseRef} moved again while the receipt was being proved, after ${maxRounds} re-alignment${maxRounds === 1 ? "" : "s"} ` +
        `(now ${short(currentBase)}, the receipt proved ${short(provedBase)}); nothing was merged, and this landing needs a quiet base to prove itself on`,
    };
  }
  return {
    action: "realign",
    why:
      `${baseRef} moved from ${short(provedBase)} to ${short(currentBase)} while the receipt was being proved, so the branch is ` +
      `re-aligned onto it and the receipt is proved again before any merge (round ${round + 1} of ${maxRounds})`,
  };
}

// ---------- where the head branch is re-aligned from (queue row 1720) ----------

// Two spellings of one path: resolved separators, no trailing one, case folded where the filesystem is. Used only to
// ask whether a tree the listing named IS the primary checkout, which a landing never writes.
const samePath = (a, b) => {
  if (!a || !b) return false;
  const norm = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "");
  const x = norm(a);
  const y = norm(b);
  return process.platform === "win32" ? x.toLowerCase() === y.toLowerCase() : x === y;
};

/**
 * THE ROUTE THE HEAD IS RE-ALIGNED BY, decided from facts and before anything is rewritten (queue row 1720).
 *
 * A landing run is cut FOR a pull request, so its own checkout is on a branch of the panel's. When the base moves
 * during the receipt's proof the run has to move the pull request's head, and the tree that holds that head is
 * usually the turnover tree - somebody else's checkout, or the one that asked. The three answers:
 *
 *   here       this tree is on the pull request's branch. The rewrite is this tree's own, exactly as it always was.
 *   head-tree  another worktree holds the branch, has no tracked change and is not the primary checkout, so the
 *              branch is re-aligned THERE, in place. That keeps the tree that owns the head and the remote in step.
 *   by-ref     nobody may be written in - no tree holds the branch, or the one that does is dirty, locked or IS the
 *              primary checkout. The head is re-aligned in a scratch tree of the landing's own and
 *              `refs/heads/<branch>` is pushed to the remote by lease.
 *
 * `none` is the one answer that cannot act: the pull request named no head branch. Everything else finishes.
 */
export function alignRoute({ branchName = null, prHead = null, headTree = null, headTreeTracked = 0, headTreeLocked = false, primary = null } = {}) {
  if (!prHead) {
    return { route: "none", root: null, held: null, why: "the pull request names no head branch, so there is no branch to re-align" };
  }
  if (branchName && branchName === prHead) {
    return { route: "here", root: null, held: null, why: `this tree is on ${prHead}` };
  }
  // THE PRIMARY CHECKOUT IS NEVER WRITTEN (bug 20, queue rows 1626 and 1632): it is the checkout a manager's own work
  // lives in, and a landing that re-aligned a branch there would be writing a tree nobody named for it.
  const named = headTree && headTree.path ? headTree : null;
  const isPrimary = Boolean(named && primary && samePath(named.path, primary));
  const held = isPrimary ? null : named;
  const locked = Boolean(held && (headTreeLocked || held.locked));
  const tracked = Number(headTreeTracked) || 0;
  if (held && !locked && !tracked) {
    return {
      route: "head-tree",
      root: held.path,
      held,
      why: `the tree that holds ${prHead} (${held.path}) carries no tracked change, so the branch is re-aligned there, in place`,
    };
  }
  const where = !held
    ? isPrimary
      ? `${named.path} is the primary checkout, which a landing never writes, so ${prHead} has no tree this run may write in`
      : `no worktree of this repository holds ${prHead}`
    : `the tree that holds ${prHead} (${held.path}) ${locked ? "is locked" : `carries ${tracked} tracked change${tracked === 1 ? "" : "s"}`}, so it is not free`;
  return {
    route: "by-ref",
    root: null,
    held: held || null,
    why: `${where} - the head is re-aligned by REF in a scratch tree of the landing's own, and refs/heads/${prHead} is pushed to the remote by lease`,
  };
}

/**
 * WHAT THE READER DOES NEXT, on a re-align that still cannot finish (queue row 1720). The refusal this replaces was
 * measured and its text was already good; the defect was that it named no way forward. So every refusal on this path
 * ends on the one tree and the one command that finish the landing - the tree that holds the head when there is one,
 * and otherwise the two ways of getting a tree that does.
 */
export function realignNextMove({ prHead = null, headTree = null, pr = null, primary = null } = {}) {
  const cmd = `npm run land:pr -- ${pr == null ? "<n>" : String(pr)}`;
  const named = headTree && headTree.path ? headTree.path : null;
  if (named && !(primary && samePath(named, primary))) {
    return `the next move is ${cmd} in ${named}, the tree that holds ${prHead}: there the branch is re-aligned in place, with no cross-tree route to take`;
  }
  if (prHead) {
    return (
      `the next move is a tree checked out on ${prHead} (git worktree add <dir> ${prHead}, then cd <dir>) and ${cmd} run there, ` +
      `or a re-run of this command once ${prHead} has stopped moving`
    );
  }
  return `the next move is the same command run once the pull request names its head branch and that branch has stopped moving`;
}

// ---------- a red pre-flight refuses the merge (queue row 1601, bug #15) ----------

// A RED PRE-FLIGHT IS AN UNCONDITIONAL REFUSAL. The pre-flight is the one place a landing proves the content main
// will contain: the receipt rebases the branch onto the base and runs the touched tests there. It USED to report
// only, on the reasoning that the merge is the reader's decision, and PR #1685 attempt 1 is what that cost - the base
// moved between the alignment's read and the receipt's rebase, the pre-flight went RED saying the branch no longer
// rebases cleanly, the pre-merge base re-read saw a quiet base (it had already been read by the receipt), and the
// lander merged on the red. So the verdict below is judged before the base is read again: nothing the re-read says
// can turn a red pre-flight into a merge, and a receipt that could not be produced at all is the same answer - an
// unproved tree is never merged.
export function preflightVerdict({ ok = false, receipt = null, error = null, path: receiptPath = null } = {}) {
  if (ok) return { action: "proceed", why: null };
  const reds = receipt && Array.isArray(receipt.reds) ? receipt.reds.filter((r) => r && r.message) : [];
  const first = reds.length ? String(reds[0].message) : error ? String(error) : null;
  const where = receiptPath ? `; the receipt is ${receiptPath}` : "";
  if (!receipt) {
    return {
      action: "refuse",
      why:
        `refused - the pre-flight produced no receipt${first ? ` (${first})` : ""}, so nothing about the content main would carry is proved${where}; ` +
        `an unproved tree is not merged, and nothing was merged`,
    };
  }
  const count = reds.length || 1;
  return {
    action: "refuse",
    why:
      `refused - the pre-flight is RED on ${count} finding${count === 1 ? "" : "s"}${first ? ` (${first})` : ""}: ` +
      `a red pre-flight is never merged on, whatever the base re-read then says; nothing was merged, and this landing is proved again before any merge${where}`,
  };
}

// ---------- the need to align, re-derived from the branch and the base (queue row 1601, bug #15) ----------

// HOW MANY COMMITS OF THE BASE'S OWN HISTORY ARE READ FOR ONE PATH when deciding whether the branch's copy of a
// landing-owned file is a copy the base itself carried. An alignment takes the base's file as it stands, so the copy
// an earlier run left behind is a blob of the last few hours - a path the base has not touched in hundreds of commits
// cannot be one an alignment wrote, and there the answer is the safe one (not stale, so not the alignment's to take).
export const STALE_LOOKBACK = 200;

// THE FILE'S TEXT AT MANY COMMITS, IN ONE SUBPROCESS. A `git show` per commit costs 100-300 ms on this host, and a
// path like CHANGELOG.md is touched by nearly every release, so the walk below would be minutes of spawns. This is
// `release-history.mjs`'s own trick: `cat-file --batch` answers in request order, one entry per spec -
// `<oid> blob <size>\n<bytes>\n`, or `<spec> missing\n` - so the parse walks the specs and the bytes together.
function readTextsAtSpecs(root, specs) {
  const out = new Map();
  if (!specs.length) return out;
  let raw;
  try {
    raw = execFileSync("git", ["-C", root, "cat-file", "--batch"], {
      input: specs.join("\n") + "\n",
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 120000,
      maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  } catch {
    return out;
  }
  let at = 0;
  for (const spec of specs) {
    const nl = raw.indexOf(0x0a, at);
    if (nl < 0) break;
    const header = raw.toString("utf8", at, nl);
    at = nl + 1;
    if (!/^[0-9a-f]{40,64} blob \d+$/.test(header)) continue;
    const size = Number(header.split(" ")[2]);
    out.set(spec, raw.toString("utf8", at, at + size));
    at += size + 1; // the newline cat-file writes after the object
  }
  return out;
}

/**
 * THE TEXTS `base` CARRIED AT `rel`, for the last `lookback` commits that touched it.
 *
 * BY TEXT, NOT BY BLOB ID, and the difference is the whole point. An alignment takes the target's file as `readAt`
 * returns it - `git show` through the helper that TRIMS - so the copy it leaves in the branch is the base's text
 * with its trailing whitespace gone, and its blob id is one the base never had. Comparing blob ids missed every copy
 * the lander itself wrote, which is the copy this question is about.
 */
export function baseCarriedTexts({ root, base, rel, lookback = STALE_LOOKBACK }) {
  const commits = (gitOk(root, ["log", "--format=%H", "-n", String(lookback), base, "--", rel]) || "").split("\n").filter(Boolean);
  const texts = readTextsAtSpecs(root, commits.map((c) => `${c}:${rel}`));
  return new Set([...texts.values()].map((text) => text.trim()));
}

/**
 * WHETHER THE BRANCH HAS TO BE ALIGNED ONTO THE BASE AGAIN, DERIVED ON THIS RUN FROM THE BRANCH AND THE BASE.
 *
 * A re-run used to trust what the FIRST run had decided about aligning: `takeover.needsAlign`, read from the version
 * line and the branch's changelog entries. That is false for the shape every earlier alignment leaves behind - the
 * branch's two landing-owned files are then the base's own copies, so the version line equals the base's and there is
 * no entry of the branch's left to place - and it stays false after the base moves again over CHANGELOG.md, which is
 * what a sibling landing's render does. PR #1685 then needed a hand rebase onto main, because the lander refused the
 * re-run with "the alignment has nothing to rewrite" while the branch really did not rebase cleanly.
 *
 * So the question is asked of git instead: does the branch still rebase cleanly onto the base? When it does not, the
 * conflicting paths must all be the files the alignment rewrites, and the branch's copy of each must be a copy the
 * BASE ITSELF carried earlier - which is what makes taking the base's text again safe. A copy the base never carried
 * is the branch's own edit (a dependency added to package.json, say), the alignment would drop it, and the answer is
 * a refusal that names it, never a rewrite somebody did not ask for.
 */
export function rederivedAlignNeed({ root, base = "origin/main", tip = null, lookback = STALE_LOOKBACK } = {}) {
  if (!tip) return { need: false, paths: [], why: "the branch tip is not in this clone, so whether it rebases cleanly cannot be read" };
  const read = conflictedPaths({ root, base, tip });
  if (!read.ok) return { need: false, paths: [], why: `the branch's merge with ${base} could not be read - ${read.why}` };
  const paths = read.paths;
  if (!paths.length) return { need: false, paths, why: `the branch rebases cleanly onto ${base}` };
  const beyond = paths.filter((rel) => !LANDING_OWNED_DELTA.includes(rel));
  if (beyond.length) {
    return {
      need: false,
      paths,
      why: `the branch's merge with ${base} conflicts over ${beyond.join(", ")}, which the alignment does not rewrite`,
    };
  }
  const stale = [];
  const own = [];
  for (const rel of paths) {
    const tipText = gitOk(root, ["show", `${tip}:${rel}`]);
    const carried = tipText === null ? null : baseCarriedTexts({ root, base, rel, lookback });
    if (carried && carried.has(tipText)) stale.push(rel);
    else own.push(rel);
  }
  if (own.length) {
    return {
      need: false,
      paths,
      why: `the branch's copy of ${own.join(", ")} is not a copy ${base} ever carried, so it is the branch's own edit and the alignment would drop it`,
    };
  }
  return {
    need: true,
    paths,
    why:
      `${stale.join(", ")} ${stale.length === 1 ? "is a copy" : "are copies"} ${base} itself carried earlier, so the branch's ` +
      `${stale.length === 1 ? "copy is stale" : "copies are stale"} against ${base} and the alignment takes ${base}'s own text`,
  };
}

// ---------- the salvage fold ----------

// The fold, as a decision over the branch's own commits (oldest first, each {sha, parents, subject}). Consecutive
// salvage commits group together and are folded into the first commit that is not one: that successor's tree
// already carries the salvaged files, so dropping them changes no tree and leaves the successor's own message as
// the one record of the work. `alone` is a salvage commit with nothing after it, `merges` one that is a merge:
// neither can be folded by dropping, and the landing squashes the branch to one commit instead.
export function salvageFoldPlan(commits = []) {
  const folds = [];
  const alone = [];
  const merges = [];
  let group = [];
  for (const c of commits) {
    if (isSalvageSubject(c.subject)) {
      if ((c.parents || []).length > 1) {
        merges.push(c);
        continue;
      }
      group.push(c);
      continue;
    }
    if (group.length) {
      folds.push({ commits: group, into: c });
      group = [];
    }
  }
  if (group.length) alone.push(...group);
  return { folds, alone, merges };
}

// The one sentence a landing prints for a fold plan: what it will fold, into what, by short sha and subject. The
// same sentence serves `--check` (with "would fold") and the real landing (with "folded"), so a reader of either
// reads the same facts.
export function foldSentence(folds) {
  const one = (f) => {
    const from = f.commits.map((c) => `${short(c.sha)} "${c.subject}"`).join(", ");
    return `${from} into ${short(f.into.sha)} "${f.into.subject}"`;
  };
  return folds.map(one).join("; ");
}

// One commit object with its parent lines replaced and every other byte kept: the tree, the author, the committer
// and the message are what make the commit the same change, so a fold moves only the parent links. The parent
// lines sit directly after the tree line in the object git writes; they are inserted there so the header keeps its
// order even when the commit carries a signature.
export function rewriteParents(raw, newParents = []) {
  const lines = String(raw || "").split("\n");
  const kept = [];
  let wrote = false;
  for (const line of lines) {
    if (line.startsWith("parent ")) continue;
    kept.push(line);
    if (!wrote && line.startsWith("tree ")) {
      for (const p of newParents) kept.push(`parent ${p}`);
      wrote = true;
    }
  }
  return kept.join("\n");
}

// The branch's own commits, oldest first, with the parents the rewrite needs: one `git log` over the range the
// landing is about to merge. A commit this clone is missing is not read here at all - the range is the tip's own.
function branchCommits(root, from, tip) {
  const raw = git(root, ["log", "--reverse", "--topo-order", "--format=%H%x1f%P%x1f%s", `${from}..${tip}`]);
  return String(raw || "")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", parents = "", subject = ""] = line.split("\x1f");
      return { sha: sha.trim(), parents: parents.trim() ? parents.trim().split(/\s+/) : [], subject: subject.trim() };
    })
    .filter((c) => c.sha);
}

// `git hash-object -t commit -w --stdin` with the rewritten object on stdin: the one way to write a commit whose
// every byte but the parent lines is the original's.
function writeCommitObject(root, text) {
  const out = execFileSync("git", ["-C", root, "hash-object", "-t", "commit", "-w", "--stdin"], {
    encoding: "utf8",
    input: text,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return String(out || "").trim();
}

// The rewrite itself: every non-salvage commit is re-created with its parent remapped, every salvage commit is
// collapsed onto its own (mapped) parent, and the branch is moved and force-pushed with a lease so a branch that
// moved under the landing is refused rather than overwritten. The tip's tree is proved equal before anything is
// written, because that is the property the fold exists to keep: no content moves, only one commit stops existing.
function foldSalvage({ root, baseRef, tipCommit, branch, remote, folds }) {
  const dirty = (gitOk(root, ["status", "--porcelain", "-uno"]) || "")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.replace(/^[ MADRCU?!]{1,2}\s+/, "").trim());
  if (dirty.length) {
    return {
      ok: false,
      error: `${foreignPathsRefusal({ paths: dirty, where: `the landing tree ${root}`, effect: "a rewritten branch would carry somebody else's work" })}`,
    };
  }
  const salvage = new Set(folds.flatMap((f) => f.commits.map((c) => c.sha)));
  const map = new Map();
  try {
    for (const c of branchCommits(root, baseRef, tipCommit)) {
      if (salvage.has(c.sha)) {
        // A dropped commit attaches its children to the mapped first parent. salvageFoldPlan refuses a merge, so
        // there is exactly one parent to follow here.
        map.set(c.sha, map.get(c.parents[0]) || c.parents[0]);
        continue;
      }
      const parents = c.parents.map((p) => map.get(p) || p);
      const raw = git(root, ["cat-file", "commit", c.sha]);
      map.set(c.sha, writeCommitObject(root, rewriteParents(raw, parents)));
    }
  } catch (e) {
    return { ok: false, error: `the branch could not be rewritten - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}` };
  }
  const newTip = map.get(tipCommit);
  if (!newTip) return { ok: false, error: `the branch tip ${short(tipCommit)} was not in the range ${baseRef}..${tipCommit}, so nothing could be folded` };
  const newTree = gitOk(root, ["rev-parse", `${newTip}^{tree}`]);
  const oldTree = gitOk(root, ["rev-parse", `${tipCommit}^{tree}`]);
  if (!newTree || newTree !== oldTree) {
    return { ok: false, error: `the rewritten tip ${short(newTip)} carries tree ${short(newTree)}, not the branch's ${short(oldTree)} - the fold would change content, so it is refused` };
  }
  try {
    git(root, ["update-ref", `refs/heads/${branch}`, newTip, tipCommit]);
  } catch (e) {
    return { ok: false, error: `the branch could not be moved to the folded tip - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}` };
  }
  try {
    git(root, ["push", `--force-with-lease=refs/heads/${branch}:${tipCommit}`, remote, `refs/heads/${branch}:refs/heads/${branch}`]);
  } catch (e) {
    // The local ref moves back so the tree is left exactly as it was found; the remote was never touched.
    try {
      git(root, ["update-ref", `refs/heads/${branch}`, tipCommit, newTip]);
    } catch {
      /* the rollback is a courtesy; the error below already says the push failed */
    }
    return {
      ok: false,
      error: `the fold is written locally but the push to ${remote} was refused (the local branch was moved back) - ${String((e.stderr || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error")}`,
    };
  }
  const there = (gitOk(root, ["ls-remote", remote, `refs/heads/${branch}`]) || "").split(/\s+/)[0] || "";
  if (there !== newTip) {
    return { ok: false, sha: newTip, error: `the push returned, but ${remote}/${branch} reads ${short(there) || "nothing"}, not ${short(newTip)}` };
  }
  return { ok: true, sha: newTip, before: tipCommit, tree: newTree };
}

// ---------- the number, re-checked at landing time ----------

// The decision, pure: the branch's number against the base's, and the tags the remote already carries. `carry` is
// the ordinary landing (the branch is above the base). `move` is the row-870 case: the base has caught up with, or
// passed, the branch's number, so merging it would re-create the bump commit as a no-op. `unknown` is said rather
// than guessed when either side is unreadable.
export function landingBump({ branchVersion, baseVersion, tags = [], level = null, baseRef = "origin/main" }) {
  if (!branchVersion || !baseVersion) {
    return {
      action: "unknown",
      why: `the branch's package.json reads ${branchVersion || "nothing"} and ${baseRef} reads ${baseVersion || "nothing"}, so there is no number to compare`,
    };
  }
  const order = compareVersions(branchVersion, baseVersion);
  if (order === null) {
    return { action: "unknown", why: `${branchVersion} and ${baseVersion} are not both major.minor.patch numbers, so there is no number to compare` };
  }
  if (order > 0) {
    return { action: "carry", version: branchVersion, baseVersion, why: `the branch's bump ${branchVersion} is above ${baseRef}'s ${baseVersion}` };
  }
  const at = level || inferLevel(branchVersion, baseVersion);
  const held = new Set(tags || []);
  let to = nextVersion(baseVersion, at);
  for (let guard = 0; to && guard < 64; guard += 1) {
    const cmp = compareVersions(to, baseVersion);
    if (cmp !== null && cmp > 0 && !held.has(to)) break;
    to = nextVersion(to, at);
  }
  if (!to) {
    return { action: "unknown", why: `no free number above ${baseRef}'s ${baseVersion} at ${at}` };
  }
  return {
    action: "move",
    from: branchVersion,
    baseVersion,
    to,
    level: at,
    why:
      `the branch's bump ${branchVersion} is already carried by ${baseRef} (${baseVersion}), so the merge would ` +
      `re-create it as a no-op and its tag would name the base's commit - the number must move to ${to}`,
  };
}

// THE REFUSAL A PAGE THAT NAMES A NUMBER THIS LANDING WILL NOT WRITE EARNS (row 1582). The page gate judges a
// landing-time report against the number this landing will write, so a finding that survives is a page claiming a
// number the landing will not produce - and TWO halves can be the wrong one, with a different command for each:
//
//   the page    the claim is not a number any level writes above the base, so the page is given the number this
//               landing writes: node tools/report-landing-version.mjs --write <landingVersion>
//   the level   the claim IS the next number above the base at another level - the branch's bump read as a patch
//               while the page names the minor - so the branch states the page's level instead, and the landing then
//               writes exactly the page's number: node tools/version.mjs apply <level>
//
// NAMING THE WRONG HALF IS THE DEFECT THIS ROW REMOVES. The old advice was a single --write command with the
// landing's number, which is a no-op on a page that already names it: PR #1660's worker followed it, landed red
// again, and escaped by bumping the branch by hand. The line below says which number the branch declares, which
// number the landing writes, and which of the two commands repairs the half that is actually wrong.
export function landingReportRefusal({
  findings = [],
  branchVersion = null,
  landingVersion = null,
  targetVersion = null,
  level = null,
  baseRef = "origin/main",
} = {}) {
  const lines = [];
  const others = [];
  const seen = new Set();
  const levels = ["patch", "minor", "major"];
  for (const f of findings) {
    if (!f.landing || f.kind !== "mismatch") {
      others.push(f);
      continue;
    }
    const claim = String(f.claimed || "");
    const at = targetVersion ? levels.find((l) => nextVersion(targetVersion, l) === claim) : null;
    if (at && level && at !== level) {
      if (seen.has(`level:${at}`)) continue;
      seen.add(`level:${at}`);
      lines.push(
        `  the branch's level is the half that is wrong: ${claim} is the next ${at} above ${baseRef}'s ${targetVersion}, and this landing is judged a ${level}`,
        `    fix the level:  node tools/version.mjs apply ${at}`,
        `                    the landing then writes ${claim}, the number the page names, and the branch declares it too`,
      );
      continue;
    }
    if (seen.has(`page:${f.path}`)) continue;
    seen.add(`page:${f.path}`);
    lines.push(
      `  the page is the half that is wrong: this landing will write ${landingVersion || "<version>"}, not ${claim}` +
        (at ? "" : ` - no level takes ${baseRef}'s ${targetVersion} to ${claim}`),
      `    fix the page:   node tools/report-landing-version.mjs --write ${landingVersion || "<version>"}`,
      '                    then git commit -am "docs: the landing version the page now names" && git push, and run this again',
    );
  }
  if (others.length) {
    // A PAGE THE RELEASE ALREADY CARRIED IS NOT RESTAMPED WITH THIS LANDING'S NUMBER (row 1694): --write is for the
    // pages this change adds that no release carries yet, and --repair restores the release that first carried a page.
    // Both commands ask the page's own add commit, so neither applies one release's number to another release's page.
    lines.push(
      `  a page must name the release that carries it, or the number this landing will write (${landingVersion || "<version>"}):`,
      `    node tools/report-landing-version.mjs --write ${landingVersion || "<version>"}   # the pages this change adds that no release carries yet`,
      "    node tools/report-landing-version.mjs --repair                       # a page an earlier release carried, or a page git does not carry; it never restamps a page a release owns",
    );
  }
  return lines;
}

// The version a ref's package.json declares, or null when the ref or the file cannot be read.
function versionFromRef(root, ref) {
  const shown = gitOk(root, ["show", `${ref}:package.json`]);
  if (shown === null) return null;
  try {
    const v = JSON.parse(shown).version;
    return v == null ? null : String(v).trim() || null;
  } catch {
    return null;
  }
}

// Every v<major>.<minor>.<patch> tag the remote carries, as a list of numbers. Bounded, and a remote that cannot be
// read degrades to this checkout's tags with a note: the tag move at the end reads origin for itself, so a number
// missed here costs a step, never a wrong anchor.
export function remoteVersionTags(root, remote) {
  if (!remote) return { versions: [], note: "no remote named, so only this checkout's tags were read" };
  const local = () =>
    (gitOk(root, ["tag", "-l"]) || "")
      .split("\n")
      .map((t) => /^v(\d+\.\d+\.\d+)$/.exec(t.trim()))
      .filter(Boolean)
      .map((m) => m[1]);
  let text;
  try {
    text = run("git", ["-C", root, "ls-remote", "--tags", remote], { cwd: root, timeout: 15000 });
  } catch (e) {
    const said = String((e.stderr || e.message || "").trim().split("\n").filter(Boolean)[0] || "unknown error");
    return { versions: local(), note: `could not read ${remote}'s tags (${said}), so only this checkout's tags were read` };
  }
  const versions = [];
  for (const line of String(text || "").split("\n")) {
    const ref = line.split("\t")[1] || "";
    const m = /^refs\/tags\/v(\d+\.\d+\.\d+)$/.exec(ref);
    if (m) versions.push(m[1]);
  }
  return { versions, note: null };
}

// THE BUMP MOVES TO THE TARGET (queue row 1577). This used to write a free number above the base's onto the
// branch, which is a guess made twice by two lanes: the same number taken by the other landing, an hour of rebasing,
// and a release number force-moved off a commit. Now the landing takes the branch's number AWAY: every one of the
// branch's own commits is re-created with package.json's version line and CHANGELOG.md exactly as the target has
// them, so no two branches can disagree about either file and neither merge needs a rebase. What the branch
// contributed - the level its bump declared and the entry its copy of the file carried - is recorded before the
// rewrite and written at the merged tip by the landing's own version step.
//
// The report pages the branch carries follow the number they will land as, written BEFORE the rewrite so the
// rewritten commits carry them: the field is the same one tools/report-landing-version.mjs judges, and a page that
// claims a number the landing does not carry is the finding row 1573 filed.
function moveBranchBump({ root, baseRef, tipCommit, targetVersion, targetText, remote, branch, align = null }) {
  const extra = align ? align(targetVersion) : [];
  const aligned = alignBranch({ root, baseRef, tipCommit, branch, remote, targetVersion, targetText, pages: extra });
  if (!aligned.ok) return { ok: false, error: aligned.why };
  return { ok: true, sha: aligned.sha, before: aligned.before, commits: aligned.commits, changed: aligned.changed };
}

// A rebase merge GitHub refuses because of what the branch carries, or because the head it was asked for is not the
// one the host holds. A turnover branch that merged the base into itself has merge commits, and GitHub will not
// rebase those - PR #956 hit exactly that, and the merge step could not run at all. PR #1876 hit the second shape and
// lost an hour to it (queue row 1855): its head carried a merge commit of main, so the rebase could not be applied,
// and GitHub answered "Base branch was modified. Review and try the merge again." - a sentence about the base, which
// had not moved, that matched none of the patterns below. So the intended squash fallback never fired and the tool
// reported a cause that was not true. The generic sentence is a refused rebase, and it licenses the fallback.
export function rebaseRefused(text) {
  const said = String(text || "");
  if (!said) return false;
  if (/can'?t be rebased|cannot be rebased|has merge commits|contains merge commits|with merge commits/i.test(said)) return true;
  if (/rebase/i.test(said) && /not allowed|disabled|not permitted|does not allow|refus/i.test(said)) return true;
  if (/base branch (?:was|has been) (?:modified|updated)/i.test(said)) return true;
  return false;
}

// `changelog: CHANGELOG.md is current` followed by the release count (the separator is DASHED, kept out of this
// source): the count the landing reports, read from the line both tools print rather than counted a second way.
export function releaseCount(text) {
  const m = String(text || "").match(new RegExp(`${DASHED} (\\d+) releases`));
  return m ? Number(m[1]) : null;
}

// The one line worth repeating out of a tool's output, with the long dash these tools print turned into a plain
// one: this file's own sentences carry no long dash, and a reader should not see two spellings of one separator.
const plainDash = (text) => String(text || "").split(DASHED).join("-");

// What a failed step said, in one line: the sentence a tool or a node process named its failure in ("land: ...",
// "Error: ...", "fatal: ..."), else the first thing it printed, else node's own message. Stack frames are never
// repeated - they are exactly why a thrown step reads as noise instead of a next move.
function failureLine(e) {
  const lines = `${(e && e.stdout) || ""}\n${(e && e.stderr) || ""}`
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const named = lines.filter((line) => /^(?:(?:[A-Za-z_$][\w.$]*)?Error:|land:|changelog:|fatal:)/.test(line));
  // THE LAST NAMED LINE, not the first: a tool prints its progress before it says what went wrong, so land.mjs's
  // "land: committed 63f8ffe ..." comes before the "land: FAILED - ..." that is the actual answer.
  const picked = named.length ? named[named.length - 1] : lines[0] || String((e && e.message) || e || "").split("\n")[0] || "unknown error";
  return plainDash(picked.replace(/^(?:land|changelog):\s*/, "").replace(/^Error:\s*/, ""));
}

// A step after the merge, run through one boundary. THE MERGE CANNOT BE UNDONE, so nothing in the post-merge half
// may leave this process as a stack trace: a thrown step is reported in one line, and its output is KEPT, because
// whether the step completed is read from the state it left rather than from this call's answer.
function runStep({ name, left = null, did = null }, fn) {
  try {
    return { name, done: true, value: fn(), output: "", said: null, did, left: null };
  } catch (e) {
    const output = `${(e && e.stdout) || ""}\n${(e && e.stderr) || ""}`;
    return { name, done: false, value: null, output, said: failureLine(e), did: null, left };
  }
}

// The render's state, read from the checkout the render ran in - the landing's own tree, never the primary's: the tip,
// the one file it may carry, whether the base names it, whether the tree is clean, and what the renderer printed.
// Every question is asked of git, so a renderer that said one thing and left another cannot decide the answer.
function readRenderState({ tree, baseRef, mergeCommit, output }) {
  const head = gitOk(tree, ["rev-parse", "HEAD"]);
  const baseTip = gitOk(tree, ["rev-parse", "--verify", "--quiet", baseRef]) || null;
  return renderState({
    head,
    mergeCommit,
    files: (gitOk(tree, ["show", "--name-only", "--format=", "HEAD"]) || "").split("\n").filter(Boolean),
    subject: gitOk(tree, ["log", "-1", "--format=%s", "HEAD"]) || "",
    clean: (gitOk(tree, ["status", "--porcelain", "-uno"]) || "").trim() === "",
    pushed: Boolean(baseTip) && baseTip === head,
    output,
  });
}

// The anchor's state, read from the remote: the version HEAD declares, the commit whose patch first declared it,
// and the tag origin publishes for it. Only used when the move did not confirm itself, because the move already
// read the same two facts back. `HEAD` is the landing tree's, which is the tip the landing published.
function readTagState({ tree, remote, ref = "HEAD" }) {
  const version = versionFromRef(tree, ref);
  let declared = null;
  if (version) {
    try {
      declared = findDeclaration({ root: tree, ref, version }).declaration;
    } catch {
      declared = null;
    }
  }
  const read = readRemoteTagMap(tree, remote);
  const tag = read.kind === "remote" && version ? read.tags.get(`v${version}`) || null : null;
  return tagState({
    version,
    declared: declared ? declared.sha : null,
    remoteTag: tag,
    readable: read.kind === "remote",
    remote,
  });
}

// WHAT THE MERGED BASE IS OWED WHEN THE VERSION STEP COULD NOT RUN (queue row 1839). A landing whose merge happened and
// whose version step never ran leaves the base declaring the number it carried BEFORE the merge - the drift this row
// was reported for, and the one thing a reader needs named: which file is stale, and what it should carry.
//
// It reads the two files from the base the merge just moved. `fetch` is one bounded attempt, because the merge moved a
// ref this clone only learns about by asking; a host that cannot be reached is said ("as this clone last read it")
// rather than guessed at. Nothing here writes: the remedy is the lander's own version step, which is safe to repeat.
export function versionStaleAfterMerge({ root = null, base = "main", baseRef = "origin/main", remote = "origin", owed = null, level = null, fetch = true } = {}) {
  let fetched = Boolean(fetch && root);
  if (fetched) {
    try {
      git(root, ["fetch", "--prune", "--force", "--tags", remote, base]);
    } catch {
      fetched = false;
    }
  }
  const current = root ? readVersionAt(root, baseRef) : null;
  const changelog = (root && readAt(root, baseRef, CHANGELOG_FILE)) || "";
  const entry = owed ? new RegExp(`^## v${String(owed).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\s|$)`, "m").test(changelog) : false;
  const where = `${PACKAGE_FILE} on ${baseRef}${fetched ? "" : " as this clone last read it"}`;
  const again = "run npm run land:pr again - the version step writes both files from the merged history and is safe to repeat";
  const noEntry = entry ? "" : `; ${CHANGELOG_FILE} carries no v${owed} entry yet`;
  if (!owed) {
    return {
      owed: null,
      current,
      entry,
      line:
        `the version write did not run, so ${where} is the file now stale: it carries ${current || "nothing readable"}, and the number this landing owes ` +
        `could not be resolved (the level is ${level || "unreadable"}); read the number with node tools/version.mjs suggest in a tree at the merged tip, then ${again}`,
      left: `resolve the number in a tree at the merged tip (node tools/version.mjs suggest), then run npm run land:pr again`,
    };
  }
  if (current && String(current) === String(owed)) {
    return {
      owed,
      current,
      entry,
      line: `the version write did not run, so ${where} cannot be confirmed: it already declares ${owed}${noEntry}; ${again}`,
      left: `confirm ${PACKAGE_FILE} declares ${owed} and settle the ${CHANGELOG_FILE} entry, then run npm run land:pr again`,
    };
  }
  return {
    owed,
    current,
    entry,
    line:
      `the version write did not run, so ${where} is the file now stale: it carries ${current || "nothing readable"}, and the release this landing ` +
      `owes declares ${owed}${noEntry}; ${again}`,
    left: `settle ${PACKAGE_FILE} so it declares ${owed}${entry ? "" : ` and place the v${owed} entry in ${CHANGELOG_FILE}`}, then run npm run land:pr again`,
  };
}

// Whether `commit` is reachable from `ref`. A commit this clone cannot walk is not an ancestor, which is the honest
// answer for the one question this serves: is the tag's commit part of the history the merge will carry.
function isAncestor(cwd, commit, ref) {
  try {
    git(cwd, ["merge-base", "--is-ancestor", commit, ref]);
    return true;
  } catch {
    return false;
  }
}

// A stranded claim used to be read here and refused before the merge. Under the version-ownership rule (row 1577)
// the landing writes the anchor itself, at the commit that declares the number, so a claim the target does not carry
// is MOVED by the version step instead of blocking the landing: a worker who rebased after `version.mjs apply` is
// the normal case, not a fault. The pure judgement is kept for its unit test and for a caller that needs to say
// what a tag means; nothing refuses on it any more.

// The line that names the changelog's state, taken from what `tools/land.mjs --check` printed: its file line when
// it has one ("CHANGELOG.md is current" or "CHANGELOG.md is stale - it would add v1.2.3"), and its first line when
// it refused before naming the file. Pure, so the reading is pinned without running a repository.
export function changelogLine(text) {
  const lines = String(text || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const named = lines.find((line) => /CHANGELOG\.md is (current|stale)/.test(line));
  return plainDash((named || lines[0] || "").replace(/^(?:land|changelog):\s*/, ""));
}

// ---------- the answer: the merge, then one line per step that finishes it ----------

// The three steps that finish a landing, in the order their results are KNOWABLE. The render writes the file and
// pushes it; the tag move anchors the release at the commit that declares it, and is a confirmation rather than a
// repeat when the render's own move already made it; the check reads both back. The tag move used to run FIRST,
// which is why one state came back as three different answers: the tag step said it had not moved, the render then
// moved it again and failed for its own reason, and the final check refused over whatever was left.
export const RENDER_STEP = "the changelog render";
export const TAG_STEP = "the release tag move";
export const CHECK_STEP = "the changelog check";
export const VERSION_STEP = "the version and the changelog entry";
// The tree the post-merge half runs in (bug 20). It is a step because a merge with no tree to finish it in is a landing
// with three steps still owed, and the record has to say which one stopped.
export const LANDING_TREE_STEP = "the landing's own tree";
// THE READ-BACK AFTER THE MERGE, AS A STEP (queue row 1839). It is named here with the other steps because a read that
// cannot see the merge is a phase of this landing, not a footnote: it is the step the version, the render, the tag and
// the check all stand on, and a run that stops on it owes every one of them.
export const READBACK_STEP = "the pull request read-back";
// The merge's lineage: does the commit that landed contain this branch (queue row 1753). It is a step so a failed one
// is a FAILED line with the remedy, and never a landing with three green steps beside it.
export const CARRY_STEP = "the merge's lineage";

// One step's line. DONE is decided by the state the step exists to produce, never by its command's exit code, and
// the line says both when they disagree: a renderer that committed and pushed and then failed over the anchor has
// still rendered the file, and answering "the render failed" there is the sentence that made a worker re-run a
// landing that was finished. FAILED always carries what the command said and what is left to do, so a reader knows
// whether the landing is good and what remains, without reading anything else.
export function stepLine(step = {}) {
  const { name = "a step", done = false, did = null, said = null, left = null } = step;
  if (done) {
    const aside = said ? ` (its command said "${said}", but the state it produces is in place)` : "";
    return `land-pr: step ${name}: done${did ? ` - ${did}` : ""}${aside}`;
  }
  return `land-pr: step ${name}: FAILED${said ? ` - ${said}` : ""}${did ? `; it ${did}` : ""}${left ? `; left to do: ${left}` : ""}`;
}

// The verdict, built from the steps: DONE only when every step's state is in place. A step still owed is a state a
// person must fix, so that is what the run exits non-zero for - never for a merge that happened and a step that
// completed - and the line names the step and what is left instead of calling the landing failed.
//
// TWO FACTS GATE THE SUCCESS LINE (queue row 1753), because a verdict is the one sentence a worker quotes back:
//   - `carry` is the merge's own lineage proof (mergeCarriesBranch). A failed one is never turned into a landing, and
//     the sentence is its own, so the remedy is the one that proof wrote.
//   - `merged` says whether THIS RUN merged. A pull request that was already MERGED before the call is a re-run that
//     finished an owed render, not a landing, and calling it "PR #n landed" is the overclaim that cost a night.
export function landingVerdict({ number = null, mergeCommit = null, via = null, steps = [], carry = null, merged = true } = {}) {
  const owed = steps.filter((s) => !s.done);
  const at = mergeCommit ? ` at ${short(mergeCommit)}` : "";
  const squash = via === "squash" ? " via squash" : "";
  if (carry && carry.ok === false) {
    return { ok: false, line: `land-pr: no landing is reported - ${carry.why}` };
  }
  if (owed.length) {
    const each = owed.map((s) => `${s.name}${s.said ? ` (${s.said})` : ""}${s.left ? ` - ${s.left}` : ""}`);
    return {
      ok: false,
      line: `land-pr: ${merged ? "merged" : "PR was already MERGED before this call"}, but ${owed.length === 1 ? "one step is" : `${owed.length} steps are`} still to do - PR #${number} is MERGED${at}${squash}: ` +
        `${each.join("; ")}. The merge cannot be undone, and every step not named here is complete.`,
    };
  }
  const done = steps.filter((s) => s.done);
  const check = done.find((s) => s.name === CHECK_STEP);
  const tag = done.find((s) => s.name === TAG_STEP && s.version && s.commit);
  const count = check && check.count != null ? check.count : null;
  if (!merged) {
    return {
      ok: true,
      line:
        `land-pr: done - PR #${number} was already MERGED${at} before this call, so this run merged nothing; ` +
        `the version, the render and the tag it owed are in place, changelog --check reads current${count === null ? "" : ` - ${count} releases`}` +
        (tag ? `, tag v${tag.version} at ${String(tag.commit).slice(0, 7)}` : ""),
    };
  }
  return {
    ok: true,
    line:
      `land-pr: done - PR #${number} landed${at}${squash}, changelog --check reads current${count === null ? "" : ` - ${count} releases`}` +
      (tag ? `, tag v${tag.version} at ${String(tag.commit).slice(0, 7)}` : ""),
  };
}

// Did the render land? Read from the tree it writes and from the renderer's own "is current" line, never from its
// exit code. A render is DONE when the base the landing pushes to names the checkout's tip, the tree is clean, and
// the tip is either the merge commit with a current file (nothing was owed) or exactly one CHANGELOG.md commit.
// Pure, so the reading is pinned by test/land-pr.test.js without building a repository for each state.
export function renderState({ head = null, mergeCommit = null, files = [], subject = "", clean = true, pushed = false, output = "" } = {}) {
  const text = String(output || "");
  const fromSubject = String(subject || "").match(/(\d+)\s+releases?\b/);
  const count = releaseCount(text) ?? (fromSubject ? Number(fromSubject[1]) : null);
  const current = /CHANGELOG\.md is current/.test(text);
  if (!head) return { done: false, count, why: "the checkout names no HEAD, so no render can be read" };
  if (!clean) return { done: false, count, why: "the tree carries tracked changes, so the file on disk is not what the base carries" };
  if (!pushed) return { done: false, count, why: `the base does not name ${short(head)}, so the render was not pushed` };
  if (mergeCommit && head === mergeCommit) {
    return current
      ? { done: true, nothing: true, commit: head, count, why: `the merged tip ${short(head)} already carries a current CHANGELOG.md, so nothing was owed` }
      : { done: false, count, why: `the checkout is still at the merge commit ${short(head)} and its changelog is not current, so the render wrote nothing` };
  }
  const listed = Array.isArray(files) ? files.filter(Boolean) : [];
  if (listed.length !== 1 || listed[0] !== CHANGELOG_PATH) {
    return { done: false, count, why: `the tip ${short(head)} carries ${listed.length ? listed.slice(0, 4).join(", ") : "no files"}, not one CHANGELOG.md commit` };
  }
  return { done: true, nothing: false, commit: head, count, why: `it committed ${short(head)} (${String(subject || "a changelog render").trim()}) and pushed it to the base` };
}

// Did the anchor move? Read from the remote, the way the gate reads it: an annotated tag at the commit whose patch
// first declares the version. A move command that returned non-zero after writing and pushing the tag has still
// anchored the release, and a command that returned zero while the remote carries something else has not.
export function tagState({ version = null, declared = null, remoteTag = null, readable = true, remote = "origin" } = {}) {
  if (!readable) return { done: false, version, commit: declared, why: `could not read ${remote}'s tags, so the anchor cannot be judged` };
  if (!version) return { done: false, version: null, commit: null, why: "the checkout declares no readable version, so there is no anchor to read" };
  if (!declared) return { done: false, version, commit: null, why: `no commit reachable from HEAD first declares ${version}, so the tag has no anchor` };
  if (!remoteTag) return { done: false, version, commit: declared, why: `${remote} carries no v${version} tag` };
  if (remoteTag.commit !== declared) {
    return { done: false, version, commit: declared, why: `${remote}'s v${version} names ${short(remoteTag.commit)}, not ${short(declared)}, the commit that first declared it` };
  }
  if (!remoteTag.annotated) return { done: false, version, commit: declared, why: `${remote}'s v${version} is a lightweight tag, and the gate reads an annotated one` };
  return { done: true, version, commit: declared, why: `v${version} is an annotated tag at ${short(declared)} on ${remote}, the commit that first declared it` };
}

// A RELEASE TAG IS STRANDED when the commit it names is reachable from neither the base this landing merges into
// nor the branch it merges. Such a tag is a claim no reader of the merged base can open: the section a render writes
// for that release would link a sha the base does not carry, and the landing's own tag move owns exactly one
// version, the one its tree declares. When the stranded tag is for the version THIS LANDING CARRIES, merging would
// leave the render and the check refusing over it with the merge already made and nothing left to merge again, so it
// is refused BEFORE the merge, with the tag, the commit and the branch named. The normal pre-landing anchor is not
// this shape: `version.mjs apply` tags the branch's own bump commit, which the branch does carry.
export function strandedTagRefusal({ version = null, name = null, commit = null, onBase = true, onBranch = false, branches = [], branch = null, baseRef = "origin/main" } = {}) {
  if (!version || !name || !commit) return null;
  if (onBase || onBranch) return null;
  const held = branches.length ? `held by ${branches.join(", ")}` : "no branch holds it";
  const mine = branch ? `${branch} does not carry it` : "the branch being landed does not carry it";
  return {
    tag: name,
    version,
    commit,
    branch: branches[0] || branch || null,
    why:
      `the release tag ${name} names ${String(commit).slice(0, 10)}, a commit ${baseRef} never carried and ${mine} (${held}) - ` +
      `the render at the merged tip would write v${version}'s section from that commit, and the anchor this landing moves is the one its own tree declares. ` +
      `Re-point ${name} at the commit that declares ${version} (node tools/release-tag.mjs --ref ${baseRef}), or delete it and name the branch that held it, then run this again. Nothing was merged.`,
  };
}

// The changelog, judged by the tool that owns the judgement: tools/land.mjs --check renders in memory and writes
// nothing, so the landing's own gate and this judge answer from one implementation and cannot disagree about the
// same history. A failure is the tool's sentence and its exit code, never a stack trace.
//
// JUDGED IN A TREE OF ITS OWN, NEVER IN THE READER'S CHECKOUT (bug 20, requirement 4; queue rows 1626 and 1632).
// `tools/land.mjs --check` compares the render against the file ON DISK, so a staged or uncommitted CHANGELOG.md in the
// primary checkout made this judge answer "not current" - and on a MERGED pull request that reads as an owed render,
// which is a refusal over the reader's working tree rather than over what main carries. The render is judged in a
// detached worktree of the primary's HEAD - the content the commit holds - and the checkout is only read. The worktree
// is removed before this returns and a husk left by a kill is recognisable by CHANGELOG_JUDGE_PREFIX.
export const CHANGELOG_JUDGE_PREFIX = "wag-changelog-judge-";

function judgeChangelog(primary) {
  const box = mkdtempSync(path.join(os.tmpdir(), CHANGELOG_JUDGE_PREFIX));
  let cut = false;
  try {
    try {
      run("git", ["-C", primary, "worktree", "add", "--detach", "--quiet", box, "HEAD"], { timeout: 120000 });
      cut = true;
    } catch (e) {
      // A checkout that cannot cut a worktree is judged where it is, and the line says which tree answered.
      console.log(`land-pr: the changelog is judged in ${primary} because a worktree at its HEAD could not be cut - ${oneLine(e)}`);
    }
    const at = cut ? box : primary;
    const out = run(process.execPath, [path.join(at, "tools", "land.mjs"), "--check", "--no-fetch"], {
      cwd: at,
      timeout: 600000,
    });
    return { ok: true, count: releaseCount(out), line: changelogLine(out), readIn: at };
  } catch (e) {
    const text = `${e.stdout || ""}\n${e.stderr || ""}`;
    return { ok: false, count: null, line: changelogLine(text) || failureLine(e), readIn: cut ? box : primary };
  } finally {
    if (cut) {
      try {
        run("git", ["-C", primary, "worktree", "remove", "--force", box], { timeout: 120000 });
      } catch {
        // the sweep of the temp family collects it, and the prefix makes it recognisable
      }
    }
    try {
      rmSync(box, { recursive: true, force: true });
    } catch {
      // a directory a handle still holds is a husk, not a failed landing
    }
  }
}

// The primary checkout: `git worktree list` names it first, always, from whichever tree asks. A linked tree
// renders its own branch's shas, so the render has to happen there, not here.
export function primaryCheckout(root) {
  const out = git(root, ["worktree", "list", "--porcelain"]);
  const first = out.split("\n").find((line) => line.startsWith("worktree "));
  if (!first) throw new Error("git did not name a primary checkout");
  return first.slice("worktree ".length).trim();
}

export function trackedChanges(root) {
  const lines = git(root, ["status", "--porcelain", "-uno"]).split("\n").filter(Boolean);
  return { count: lines.length, lines };
}

// One line out of a thrown command, for a sentence that has to stay one line. git writes its reason last (fatal:,
// error:), and node's message is its first line.
function oneLine(e) {
  const text = `${(e && e.stderr) || ""}\n${(e && e.message) || ""}`.split("\n").map((l) => l.trim()).filter(Boolean);
  return text[0] || "unknown error";
}

// THE PATH A `git status --porcelain` LINE NAMES, which is what a refusal has to print: the count alone sends a
// manager looking through a whole checkout. A rename carries two paths and the first is the one that moved.
export function porcelainPath(line) {
  return String(line ?? "").replace(/^[ MADRCU?!]{1,2}\s+/, "").replace(/^"|"$/g, "").trim();
}

// ---------- the primary checkout: read, and never written (bug 20, queue rows 1626 and 1632) ----------

// WHAT THE PRIMARY CHECKOUT IS, AS ONE SENTENCE AND ONE DECISION. This is everything a landing says about a checkout
// it no longer uses: whether it can be offered the fast-forward at the end, and why it cannot when it cannot. It is a
// REPORT - nothing here refuses a landing, which is the whole point of the rows above.
export function primaryStanding({ primary = null, branch = null, base = "main", tracked = 0, dirtyLines = [], ahead = 0, localOnly = [] } = {}) {
  const paths = (Array.isArray(dirtyLines) ? dirtyLines : []).map(porcelainPath).filter(Boolean);
  const named = paths.slice(0, 6).join("; ");
  if (branch !== base) {
    return {
      canFastForward: false,
      paths,
      why: `it is on ${branch || "a detached HEAD"}, not ${base}`,
      line:
        `land-pr: the primary checkout ${primary} is on ${branch || "a detached HEAD"}, not ${base}; a landing is decided by the branch, ` +
        `the pull request and the remote, so that is not a reason to refuse this one and nothing here switches it`,
    };
  }
  if (tracked > 0) {
    return {
      canFastForward: false,
      paths,
      why: `it carries ${tracked} tracked change${tracked === 1 ? "" : "s"} this landing did not stage (${named})`,
      line:
        `land-pr: the primary checkout ${primary} carries ${tracked} tracked change${tracked === 1 ? "" : "s"} this landing did not stage ` +
        `(${named}); the landing works in a tree of its own, so they do not block it and it does not touch them`,
    };
  }
  if (ahead > 0) {
    // NAMED BY SHA AND SUBJECT, never by a count alone (the third instance of 2026-12-30: "the primary checkout carries 1
    // commit main does not have" - another lane's unpushed CHANGELOG render - which sent a worker off to rescue the
    // commits onto a stranded branch before the lander would run at all). The commits are nobody's problem: the landing
    // publishes its own tree and never rewrites what a checkout carries.
    const commits = (Array.isArray(localOnly) ? localOnly : []).map((c) => String(c || "").trim()).filter(Boolean);
    const list = commits.slice(0, 3).join("; ");
    return {
      canFastForward: false,
      paths,
      localOnly: commits,
      why: `it carries ${ahead} commit${ahead === 1 ? "" : "s"} ${base} does not have${list ? ` (${list})` : ""}`,
      line:
        `land-pr: the primary checkout ${primary} carries ${ahead} commit${ahead === 1 ? "" : "s"} ${base} does not have` +
        `${list ? ` (${list}${commits.length > 3 ? ", ..." : ""})` : ""}; the landing publishes its own tree and does not rewrite them, ` +
        `so they do not block it and it does not touch that checkout - move them to a branch when convenient`,
    };
  }
  return {
    canFastForward: true,
    paths,
    why: "it is on the base with no tracked changes",
    line:
      `land-pr: the primary checkout ${primary} is on ${base} with no tracked changes, so it is fast-forwarded to the landing's tip ` +
      `at the end; the landing itself never works there`,
  };
}

// THE SENTENCE A REFUSAL OWES A FOREIGN PATH (bug 20, requirement 2). A count is what made the two landings of
// 2026-12-30 unreadable: "the primary checkout carries 1 tracked change". A refusal that stops over a path this
// landing did not write now names the path and says so, in one line a manager can act on.
export function foreignPathsRefusal({ paths = [], where = "the tree", effect = "the landing cannot show that its commit is the whole of the change" } = {}) {
  const list = (Array.isArray(paths) ? paths : []).map((p) => String(p ?? "").trim()).filter(Boolean);
  if (!list.length) return null;
  const named = list.slice(0, 6).join("; ");
  const more = list.length > 6 ? ` and ${list.length - 6} more` : "";
  return (
    `${where} carries ${list.length} tracked change${list.length === 1 ? "" : "s"} this landing did not stage (${named}${more}), ` +
    `so ${effect} - clear ${list.length === 1 ? "it" : "them"} and run this again`
  );
}

// THE INDEX'S BYTES, AND PUTTING THEM BACK (bug 20, requirement 3). The staged CHANGELOG.md of row 1632 was left by a
// lander that staged it and then aborted, and it refused every landing after it. This run stages nothing in the
// primary - the render and the version step both run in the landing tree - so the snapshot below is a PROOF that the
// index it found is the index it left, taken on every exit path including a crash. It restores only when the index
// moved while this run was not moving the primary's HEAD, and it says so when it has to.
export function indexFileOf(dir) {
  const at = gitOk(dir, ["rev-parse", "--git-path", "index"]);
  if (!at) return null;
  return path.isAbsolute(at) ? at : path.resolve(dir, at);
}

export function snapshotIndex(dir) {
  const file = indexFileOf(dir);
  if (!file) return { ok: false, dir, file: null, bytes: null, error: `the index of ${dir} could not be located` };
  try {
    return { ok: true, dir, file, bytes: readFileSync(file), error: null };
  } catch (e) {
    // A checkout whose index has never been written has nothing to put back, and that is not a failure of the landing.
    return { ok: false, dir, file, bytes: null, error: oneLine(e) };
  }
}

export function restoreIndex(snapshot) {
  if (!snapshot || !snapshot.ok || !snapshot.bytes) return { restored: false, why: "there was no index to put back" };
  let now = null;
  try {
    now = readFileSync(snapshot.file);
  } catch {
    now = null;
  }
  if (now && now.equals(snapshot.bytes)) return { restored: false, why: "unchanged" };
  try {
    writeFileSync(snapshot.file, snapshot.bytes);
    return { restored: true, why: `the index of ${snapshot.dir} had moved, and was put back to the bytes this run found` };
  } catch (e) {
    return { restored: false, failed: true, why: `the index of ${snapshot.dir} could not be put back - ${oneLine(e)}` };
  }
}

/**
 * THE GUARD A LANDING RUNS UNDER, for the one checkout it must not disturb. `movedByThisRun()` is called before the
 * fast-forward the lander offers the primary, because git's own merge rewrites the index and that is not drift;
 * `settle()` runs on every exit path and answers what the index looks like now. `snapshot` is a seam for a caller that
 * already took one (and for the case that pins the guard without building a repository).
 *
 * IT PUTS THE BYTES BACK ONLY FOR ITS OWN WRITE, and that is the correction of a measured mistake: on PR #1710 the guard
 * restored the primary's index because ANOTHER lane's landing had moved it while this one was proving its base, which
 * is a concurrent writer's staging thrown away by a landing that never writes there. Post-fix this run stages nothing in
 * the primary, so a drift is somebody else's work: it is REPORTED, by path, and left alone. `wroteIndex()` is the one
 * thing that licenses a restore, and no step of this landing calls it.
 */
export function primaryGuard(dir, snapshot = null) {
  const taken = snapshot || snapshotIndex(dir);
  let moved = false;
  let wrote = false;
  return {
    dir,
    snapshot: taken,
    movedByThisRun() {
      moved = true;
    },
    wroteIndex() {
      wrote = true;
    },
    settle() {
      if (moved) return { restored: false, why: "this run fast-forwarded the primary checkout, and git's own merge is what rewrote its index" };
      if (wrote) return restoreIndex(taken);
      // NOTHING OF THIS RUN IS IN THAT INDEX, so the only honest answer about a drift is the paths that moved it.
      return driftedIndex(taken);
    },
  };
}

/** What to say about an index that moved under a run which never writes it: the paths, and whose they are. */
export function driftedIndex(snapshot) {
  if (!snapshot || !snapshot.ok || !snapshot.bytes) return { restored: false, drifted: false, why: "there was no index to compare" };
  let now = null;
  try {
    now = readFileSync(snapshot.file);
  } catch {
    now = null;
  }
  if (now && now.equals(snapshot.bytes)) return { restored: false, drifted: false, why: "unchanged" };
  const paths = (gitOk(snapshot.dir, ["status", "--porcelain", "-uno"]) || "")
    .split("\n")
    .map((line) => porcelainPath(line))
    .filter(Boolean);
  return {
    restored: false,
    drifted: true,
    paths,
    why:
      `the index of ${snapshot.dir} changed while this run was landing, and this run only ever reads it, so it was left ` +
      `alone${paths.length ? ` (${paths.slice(0, 6).join("; ")})` : ""} - nothing this landing did is in it`,
  };
}

// The commits a checkout carries that the base does not, three at most, as `<short sha> <subject>`: the sentence a
// manager needs to recognise an unpushed render left on the primary's own main (the third shape measured on
// 2026-12-30) instead of a count that sends them rescuing commits a landing never needed.
function localOnlyCommits(primary, baseRef, limit = 3) {
  return (gitOk(primary, ["log", "--format=%h %s", "-n", String(limit), `${baseRef}..HEAD`]) || "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

// ---------- the landing tree: a scratch clone the lander cuts for itself (bug 20) ----------

// The prefix of every tree this tool cuts, so a leftover one is recognisable in a temp directory. The family token
// itself lives in the sweep tool, which is the one module that reads a temp directory by name: two spellings of it
// would be two matchers, and the sweep would keep missing the trees this file cuts.
export const LANDING_TREE_PREFIX = LANDING_TREE_FAMILY;

// THE CONFIG A LANDING TREE MUST INHERIT to behave like the checkout it was cut from: the identity its commits carry
// (a clone does not copy local config, and a fixture's repository has no global one), the ignore file and line-ending
// rules its checkout was made under, and the hooks the base push faces - the pre-push render gate is one of them.
export const LANDING_TREE_CONFIG = [
  "user.name",
  "user.email",
  "commit.gpgsign",
  "core.autocrlf",
  "core.excludesFile",
  "core.hooksPath",
  "core.symlinks",
  "core.ignorecase",
  "core.longpaths",
];

// Every tree this run cut, removed on every exit path: a scratch clone that outlives its landing is a checkout nobody
// will ever look at again, and Windows keeps a handle on a directory a child process still sits in.
const liveTrees = new Set();

// The record each live tree carries, so a PHASE can be stamped onto it without re-deriving the document. A leftover
// tree then says not only who cut it but how far the landing got before it died - which is the first question a reader
// asks of one.
const treeDocs = new Map();

// THE RECORD IS WHAT SURVIVES A KILL (queue row 1643). The removal below runs on every path that RETURNS - a refusal,
// a failed step, a crash - and on a console interrupt, through the CLI's signal handlers. A process killed outright
// runs no code at all, so the tree it cut is found again by the record `openLandingTree` writes, and the next landing's
// pre-flight (`sweepLandingScratch`) or the reader's one command collects it. Without the record a leftover tree is
// unattributable, and an unattributable tree is never deleted: `rm -rf` over a name pattern is how a live landing dies.
function stampTree(dir, phase) {
  const doc = treeDocs.get(dir);
  if (!doc) return;
  doc.phase = phase;
  doc.updatedAt = new Date().toISOString();
  treeDocs.set(dir, doc);
  writeLandingRecord(dir, doc);
}

/**
 * Stamp the phase a landing has reached onto its tree's record. Exported because the phases are worth naming at the
 * places they happen (the pre-flight, the merge, the render), and a phase is the only part of a record that moves.
 */
export function setLandingPhase(tree, phase) {
  if (tree && tree.dir) stampTree(tree.dir, phase);
}

function removeOneTree(dir) {
  liveTrees.delete(dir);
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* a temp directory left behind is not a failed landing; the record below is what names it */
  }
  // THE RECORDS GO ONLY WHEN THE TREE IS GONE. A tree the OS would not release keeps its record, which is exactly
  // what lets the next sweep name the holder instead of forgetting the directory.
  if (!existsSync(dir)) clearLandingRecord(dir);
  treeDocs.delete(dir);
}

/** Remove every tree this process cut. Safe to call twice, and called from the exit and signal paths. */
export function removeLandingTrees() {
  for (const dir of [...liveTrees]) removeOneTree(dir);
}

/**
 * CUT A LANDING TREE: a `git clone --shared` of the primary - the objects are the ones the landing has just fetched,
 * so this costs a checkout and not a copy of this repository's history - with every remote the primary carries, the
 * config above, and the base checked out at the tip the primary's `refs/remotes/<remote>/<base>` names.
 *
 * It is CUT BEFORE THE MERGE on the landing path, which is what makes a tree that cannot be cut a refusal with
 * nothing merged behind it. `refreshLandingTree` brings it to the base again after the merge, and a hard reset is the
 * whole of that: nothing in this tree is anybody's work.
 */
export function openLandingTree({ primary = null, remote = "origin", base = "main", pr = null, timeout = 180000 } = {}) {
  const fail = (error) => ({ ok: false, dir: null, error });
  if (!primary) return fail("no primary checkout was named, so there is no repository to cut a landing tree from");
  let dir = null;
  try {
    // ONE PARENT FOR THE POST-MERGE HALF (queue row 1760), the same one the pre-flight's box is cut in: the leaf keeps
    // the family token so the sweep and `tools/landing-own-scratch.mjs` find it, and every box the lander writes is in a
    // single fixed-shape directory under the temp root rather than scattered in it.
    mkdirSync(shortRoot(), { recursive: true });
    dir = mkdtempSync(path.join(shortRoot(), `${LANDING_TREE_PREFIX}pr${pr == null ? "" : String(pr)}-`));
  } catch (e) {
    return fail(`the landing tree's directory could not be made - ${oneLine(e)}`);
  }
  // THE RECORD GOES DOWN BEFORE THE CLONE (queue row 1643). `git clone` refuses a destination that is not empty, so
  // the sidecar beside the directory is the only copy that can exist in the window between `mkdtemp` and the first
  // object on disk - and that window is a real one: it is a second of a loaded host, and a kill inside it is exactly
  // the leak this record exists to make collectable. The inside copy is written by `stampTree` once `.git` exists.
  const doc = {
    kind: "wag-landing-tree",
    pid: process.pid,
    host: os.hostname(),
    at: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    pr: pr == null ? null : String(pr),
    primary: path.resolve(primary),
    remote,
    base,
    runId: process.env.WAG_RUN_ID || process.env.HERMES_RUN_ID || null,
    phase: "cut",
  };
  treeDocs.set(dir, doc);
  const recorded = writeLandingRecord(dir, doc);
  if (!recorded) {
    console.log(
      `land-pr: note - the scratch record for ${dir} could not be written; this landing still removes its tree on every path it can, ` +
        "but a landing killed outright would leave one no sweep can attribute",
    );
  }
  liveTrees.add(dir);
  const scrap = () => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* the record beside it still names the tree; the next sweep reports it */
    }
    if (!existsSync(dir)) clearLandingRecord(dir);
    treeDocs.delete(dir);
    liveTrees.delete(dir);
  };
  try {
    run("git", ["clone", "--shared", "--no-checkout", "--quiet", primary, dir], { timeout });
    // THE INSIDE COPY, now that `.git` is there: it travels with the tree, and `git status` never sees it.
    stampTree(dir, "cut");
    // THE REMOTES COME WITH IT. The render needs a GitHub remote for every section's links, and the push goes to the
    // remote the caller named; a clone's own `origin` points at the primary's PATH, which is never where a landing
    // publishes. Both lists are read in ONE spawn each: a landing is already ~60 git spawns, and on a loaded host a
    // spawn is one to two seconds - the difference between a landing that fits its bound and one that is killed.
    for (const [name, url] of primaryRemotes(primary)) {
      try {
        if (name === "origin") git(dir, ["remote", "set-url", "origin", url]);
        else git(dir, ["remote", "add", name, url]);
      } catch {
        /* a name this clone already carries is set by the branch above on the next pass */
      }
    }
    for (const [key, value] of primaryConfig(primary)) {
      try {
        git(dir, ["config", "--local", "--add", key, value]);
      } catch {
        /* a key this git does not accept is not a landing's business */
      }
    }
    const tree = { ok: true, dir, primary, remote, base, error: null };
    const brought = refreshLandingTree(tree);
    if (!brought.ok) {
      scrap();
      return fail(brought.error);
    }
    tree.sha = brought.sha;
    tree.remove = () => removeOneTree(dir);
    return tree;
  } catch (e) {
    scrap();
    return fail(`the landing tree could not be cut from ${primary} - ${oneLine(e)}`);
  }
}

/** The primary's remotes as `[name, url]`, read in one `git remote -v`. */
export function primaryRemotes(primary) {
  const out = [];
  const seen = new Set();
  for (const line of (gitOk(primary, ["remote", "-v"]) || "").split("\n")) {
    const m = /^(\S+)\s+(\S+)\s+\((fetch|push)\)$/.exec(line.trim());
    if (!m || m[3] !== "fetch" || seen.has(m[1])) continue;
    seen.add(m[1]);
    out.push([m[1], m[2]]);
  }
  return out;
}

/** The keys in LANDING_TREE_CONFIG the primary carries LOCALLY, as `[key, value]`, read in one spawn. */
export function primaryConfig(primary) {
  // GIT LOWERCASES A KEY IT PRINTS (`core.excludesfile`), so the allowlist is compared in the same case: matching
  // `core.excludesFile` against it by eye is how the hooks path and the ignore file would silently not be copied.
  const wanted = new Set(LANDING_TREE_CONFIG.map((key) => key.toLowerCase()));
  const out = [];
  for (const line of (gitOk(primary, ["config", "--local", "--get-regexp", "."]) || "").split("\n")) {
    const at = line.indexOf(" ");
    const key = (at < 0 ? line : line.slice(0, at)).trim().toLowerCase();
    const value = at < 0 ? "" : line.slice(at + 1);
    if (!wanted.has(key) || !value) continue;
    out.push([key, value]);
  }
  return out;
}

/** Bring a landing tree's base to the tip the primary's own `refs/remotes/<remote>/<base>` names. */
export function refreshLandingTree({ dir, primary, remote = "origin", base = "main" } = {}) {
  if (!dir || !primary) return { ok: false, error: "a landing tree needs its own directory and the primary checkout to read the base from" };
  const ref = `refs/remotes/${remote}/${base}`;
  const sha = gitOk(primary, ["rev-parse", "--verify", "--quiet", ref]);
  if (!sha) return { ok: false, error: `${remote}/${base} could not be read in ${primary}, so the landing tree cannot be brought to it` };
  try {
    git(dir, ["update-ref", ref, sha]);
    // THE TAGS COME FROM THE PRIMARY, which is where every fetch of this repository lands: the landing tree's copy is
    // otherwise frozen at the moment it was cloned, and a tag another landing published since would not be visible in
    // it - which is a number this landing would then try to claim twice.
    try {
      git(dir, ["fetch", "--quiet", "--force", primary, "+refs/tags/*:refs/tags/*"]);
    } catch {
      /* a repository with no tags fetches nothing; the tag reads below still name what the tree carries */
    }
    const on = gitOk(dir, ["symbolic-ref", "--short", "-q", "HEAD"]);
    if (on === base) git(dir, ["reset", "-q", "--hard", ref]);
    else git(dir, ["checkout", "-q", "-B", base, ref]);
  } catch (e) {
    return { ok: false, error: `the landing tree could not be brought to ${short(sha)} - ${oneLine(e)}` };
  }
  return { ok: true, sha };
}

/**
 * A TREE OF THE LANDING'S OWN ON THE PULL REQUEST'S HEAD (queue row 1720): the BY-REF route.
 *
 * A landing run is cut FOR a pull request, so its own checkout is on a branch of the panel's, and the head it has to
 * re-align when the base moves is checked out in another tree. No repository lets two worktrees hold one branch, and
 * `alignBranch` moves `refs/heads/<branch>`, so the rewrite cannot happen in the tree that already holds it - that is
 * exactly the refusal this route removes. Here it happens in a shared clone of the primary: the branch there is this
 * tree's own, the rewrite moves a ref nobody else has checked out, and the push by lease sends the SAME branch name to
 * the remote. Nothing this route does touches the tree that owns the branch, the tree the landing runs in, or the
 * primary checkout.
 */
export function openRefAlignTree({ primary = null, remote = "origin", base = "main", branch = null, tip = null, baseSha = null, pr = null, timeout = 180000 } = {}) {
  const fail = (error) => ({ ok: false, dir: null, error });
  if (!branch) return fail("the pull request names no head branch, so there is no branch to re-align by ref");
  if (!tip) return fail("the pull request's head is not in this clone, so there is no commit to re-align by ref");
  const tree = openLandingTree({ primary, remote, base, pr, timeout });
  if (!tree.ok) return tree;
  try {
    // THE BASE THIS ALIGNMENT IS ONTO, by the sha the run read: a shared clone maps the primary's LOCAL <base> to
    // origin/<base>, and a local branch can lag the fetch this run has just made.
    if (baseSha) git(tree.dir, ["update-ref", `refs/remotes/${remote}/${base}`, baseSha]);
    git(tree.dir, ["update-ref", `refs/heads/${branch}`, tip]);
    git(tree.dir, ["checkout", "-q", branch]);
  } catch (e) {
    tree.remove();
    return fail(`the tree the branch would be re-aligned in could not be put on ${branch} at ${short(tip)} - ${oneLine(e)}`);
  }
  return { ...tree, branch, tip };
}

/**
 * THE ALIGNED TIP HAS TO EXIST WHERE IT IS PROVED. The by-ref tree is a `--shared` clone: it borrows the primary's
 * objects and nothing it writes is visible there, while the tree proof, the salvage read and the receipt all read the
 * tip from the primary's side. So the objects come back in one LOCAL fetch - no network, the clone is on disk - into a
 * private ref that is deleted at once, and the expected commit is then read back by sha to prove the import landed.
 */
export function bringAlignedTip({ primary = null, from = null, branch = null, expect = null, pr = null } = {}) {
  if (!primary || !from || !branch) {
    return { ok: false, why: "an aligned tip needs the primary checkout, the tree that wrote it and the branch it was written on" };
  }
  const ref = `refs/wag-align/${pr == null ? "pr" : String(pr)}`;
  let said = null;
  try {
    git(primary, ["fetch", "--quiet", "--force", "--no-tags", from, `+refs/heads/${branch}:${ref}`], { timeout: 120000 });
  } catch (e) {
    said = oneLine(e);
  } finally {
    gitOk(primary, ["update-ref", "-d", ref]);
  }
  if (said) return { ok: false, why: `the aligned tip could not be read back into ${primary} - ${said}` };
  if (expect && !gitHas(primary, `${expect}^{commit}`)) {
    return { ok: false, why: `the aligned tip was fetched, but ${primary} still does not carry ${short(expect)}` };
  }
  return { ok: true };
}

/**
 * THE FAST-FORWARD THE LANDING OFFERS THE PRIMARY, and the sentence it prints either way. It is offered only when the
 * checkout is on the base and its tree is in the way of nothing - the landing is already complete on the remote at
 * that point, so a checkout that cannot take it is a note about the checkout, never a step the landing owes.
 */
export function fastForwardPrimary({ primary, base = "main", baseRef = "origin/main", remote = "origin", branch = null, timeout = 180000 } = {}) {
  if (!primary) return { moved: false, why: "no primary checkout was named" };
  const before = gitOk(primary, ["rev-parse", "HEAD"]);
  if (!before) return { moved: false, why: `its HEAD cannot be read` };
  try {
    // `--force --tags` IS NOT DECORATION (measured): a fetch with an explicit refspec on the command line disables
    // git's own tag auto-following, and a tag is never fast-forwarded, so without both flags a landing that MOVES
    // `v<version>` in its own tree leaves the primary's local tag on the branch's pre-merge sha - which is exactly the
    // sha a tag read there must not name any more.
    run("git", ["-C", primary, "fetch", "--prune", "--force", "--tags", remote, base], { timeout });
  } catch (e) {
    return { moved: false, why: `the fetch of ${baseRef} failed - ${oneLine(e)}` };
  }
  const at = gitOk(primary, ["rev-parse", "--verify", "--quiet", baseRef]);
  if (!at) return { moved: false, why: `${baseRef} could not be read` };
  if (at === before) return { moved: false, at, before, why: "already at the landing's tip" };
  try {
    // `--ff-only` is the whole of the promise: this never rewrites a commit the checkout carries, and it never touches
    // a file the checkout has modified - git refuses that by itself, and the refusal is the note below.
    git(primary, ["merge", "--ff-only", baseRef]);
  } catch (e) {
    return { moved: false, at, before, why: `the fast-forward was refused - ${oneLine(e)}` };
  }
  const after = gitOk(primary, ["rev-parse", "HEAD"]);
  return { moved: after !== before, at, before, after, why: null };
}

// The salvage fold this landing would make, read from the branch's own commits: `{folds, alone, merges}`. Pure over
// the range, so `--check` can report it without writing anything.
function readSalvagePlan(root, baseRef, tipCommit) {
  if (!tipCommit) return { folds: [], alone: [], merges: [] };
  return salvageFoldPlan(branchCommits(root, baseRef, tipCommit));
}

// ---------- the CLI ----------

const USAGE = [
  "node tools/land-pr.mjs [<pr>] [--base main] [--remote origin] [--check] [--squash] [--no-fetch] [--gh-script <file>]",
  "  land and render in one step: merge the PR (--rebase --admin, or --squash --admin with --squash), render CHANGELOG.md",
  "  at the merged tip in a tree of the landing's own, move the release's tag onto the commit that first declared its",
  "  number, and confirm the check. The merge is reported first, with its commit; each step after it is reported",
  "  separately, by the state it leaves.",
  "  The landing is decided by the branch, the pull request and the remote: the POST-MERGE HALF RUNS IN A SCRATCH CLONE",
  "  the tool cuts for itself, so the primary checkout's dirty files and staged index cannot refuse a landing and are",
  "  never written by one. The primary is offered a fast-forward at the end, when its own tree is in the way of nothing.",
  "  <pr>        the pull request number or URL; omit it for the pull request of the current branch. A number is a",
  "              pull request number and NEVER a queue row id: the first line names the PR's title and head, and a",
  "              number whose head is not this tree's branch is refused by name before anything is merged",
  "  --check     judge only: read the PR, GitHub's mergeable/mergeStateStatus, the primary checkout and the",
  "              changelog, and say what the landing's record is - done when the merge is carried and the render is",
  "              current, not done when the render is owed. Touch nothing",
  "  --base      the base branch this landing lands (default main)",
  "  --lane-wait the seconds this landing waits for a sibling landing on the same repository to release the landing",
  "              lane, before refusing (default 1800). One landing at a time: the lane is taken before the version is",
  "              chosen and released after the tag and the render, so a sibling cannot move origin/main under a receipt",
  "              that is being proved. The proof itself is unchanged - a base moved by anything else is still re-proved",
  "  --no-sweep  do not reap the scratch trees a finished or killed landing left in the temp root before this run",
  "              starts; the sweep takes only what a record attributes to a process that is gone, and is on by default",
];

// Exported for `npm run land:pr`'s own command (tools/land-pr-command.mjs), which reads the pull request back
// after the landing and decides on its state: one grammar for the arguments, one reading of a PR, in both places.
export function ghRunner(opt) {
  if (!opt.gh) return (args) => run("gh", args);
  return (args) => run(process.execPath, [opt.gh, ...args]);
}

export function ghView(gh, pr) {
  const args = [
    "pr",
    "view",
    ...(pr ? [String(pr)] : []),
    "--json",
    "number,url,state,mergeCommit,baseRefName,headRefName,headRefOid,mergeable,mergeStateStatus,title",
  ];
  return readPullRequest(gh(args));
}

// `rebaseable` IS NOT WHERE IT LOOKS, and it was measured on this repository before it was written (queue row 1855).
// `gh pr view --json` does not carry the field - asking for it answers `Unknown JSON field: "rebaseable"` and the whole
// read fails - and the GraphQL PullRequest type does not carry it either: `Field 'rebaseable' doesn't exist on type
// 'PullRequest'`. The REST pull request object DOES, once GitHub has computed mergeability for the head (measured on
// PR #1700: mergeable false, rebaseable false). So it is read there, by the owner and name the view's own url already
// carries, and ONE boolean comes back. A host that has not computed it, a stand-in, or an error answers null, which is
// never a refusal: the plan treats "not said" as "do not gate on this", exactly as it did before the field was read.
export function ghRebaseable(gh, pr) {
  if (!pr || !pr.number || !pr.url) return null;
  const where = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\//.exec(String(pr.url));
  if (!where) return null;
  try {
    const said = JSON.parse(gh(["api", `repos/${where[1]}/${where[2]}/pulls/${pr.number}`]));
    return said && typeof said.rebaseable === "boolean" ? said.rebaseable : null;
  } catch {
    return null;
  }
}

// GITHUB COMPUTES MERGEABILITY LAZILY (queue row 1596, bug #10): a branch aligned and pushed a second ago answers
// UNKNOWN, and refusing that would strand the very landing the alignment repaired. A bounded re-read, then the
// answer as it stands - never a guess, and never an unbounded wait.
const sleepSync = (ms) => {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    /* a host without SharedArrayBuffer reads once and moves on */
  }
};

// ---------- a CONFLICTING answer just after this run's own push is not a conflict (queue row 1737) ----------
//
// GITHUB RECOMPUTES MERGEABILITY ASYNCHRONOUSLY, AND SERVES THE OLD ANSWER UNTIL IT DOES. Measured on PR #1817 (this
// repository, 2026-12-31): a head force-pushed by ref from a conflicting head onto a clean one, read through the
// same GraphQL fields `gh pr view --json mergeable,mergeStateStatus,headRefOid` returns -
//
//   settled before the push: mergeable=CONFLICTING mergeStateStatus=DIRTY       headRefOid=e3ddbc9
//   pushed by ref: e3ddbc9 -> e4ad666 in 3570 ms
//   t+  276 ms  mergeable=CONFLICTING mergeStateStatus=DIRTY       headRefOid=e3ddbc9 (THE PRE-PUSH HEAD)
//   t+  672 ms  mergeable=CONFLICTING mergeStateStatus=DIRTY       headRefOid=e3ddbc9 (THE PRE-PUSH HEAD)
//   t+ 1179 ms  mergeable=UNKNOWN     mergeStateStatus=UNKNOWN     headRefOid=e3ddbc9
//   t+ 1666 ms  mergeable=UNKNOWN     mergeStateStatus=UNKNOWN     headRefOid=e4ad666 (the pushed head)
//   t+ 2711 ms  mergeable=MERGEABLE   mergeStateStatus=BLOCKED     headRefOid=e4ad666 (the pushed head)
//
// The branch was clean from the instant of the push (`git merge-tree` of origin/main and e4ad666 is empty), and the
// field said CONFLICTING for a commit the push had already replaced. The old read (`rereadMergeable`) only ever
// re-read an UNKNOWN answer, so a CONFLICTING one was returned to the plan immediately and the plan refused - which
// is what cost PR #1736 and PR #1772 their runs: "the re-align path refuses on GitHub's CONFLICTING field read
// seconds after its own force-push".
//
// SO THE READ IS FIXED, NOT THE PUSH. An answer is only worth acting on when it describes the head THIS RUN wrote
// and its field is a verdict: a read naming another commit is the state before the push, and a CONFLICTING or DIRTY
// read naming the pushed commit may be the pre-push answer served from the cache. Both are re-read on a NAMED,
// BOUNDED backoff (2 s, 4 s, 8 s - 14 s in all), and only what is still there when the budget is spent is the
// settled answer. What the wait did is printed either way: the polls, the answer and the head sha each described,
// and the elapsed time, in the success line and in the refusal - a silent wait would be the same defect as a silent
// refusal. A refusal that never polls says it did not wait (`settleSentence`), so nobody reads it as a conflict.
export const SETTLE_WAITS_MS = Object.freeze([2000, 4000, 8000]);

// Is this answer the one the landing may act on? `headSha` is the commit this run pushed; null means this run wrote
// no head, and then the read is what it is - there is nothing to compare it against and nothing to wait for.
//
// THE CONFLICT WORDS ARE WHAT A PUSH INVALIDATES. GitHub's cached answer for the head a push replaced can be
// CONFLICTING or DIRTY, and those are the two that refuse a branch that is clean, so they never end the wait on their
// own: the poll runs until one of them is still there when the budget is spent, and the trail says which head each one
// described. UNKNOWN is not an answer either (bug #10). A MERGEABLE answer is acted on as it always was - the landing's
// own merge is the backstop if the head it describes is not the one on the remote any more, and refusing a good answer
// because a stand-in host did not refresh its head sha is the same defect in mirror image.
export function mergeAnswerFinal(view, headSha = null) {
  if (!headSha) return true;
  const read = mergeRead(view);
  if (read.mergeable === "UNKNOWN" || read.mergeStateStatus === "UNKNOWN") return false;
  if (read.mergeable === "CONFLICTING" || read.mergeStateStatus === "DIRTY") return false;
  return true;
}

// Read the pull request back after this run pushed `headSha`, and re-read it on the named backoff until the answer is
// about that commit and is a verdict. Returns the poll record with the view, because the sentence that reports the
// wait (and the refusal that ends on it) is built from exactly these reads.
export function settleMergeRead({ gh, pr, headSha = null, waits = SETTLE_WAITS_MS, sleep = sleepSync, now = () => Date.now() } = {}) {
  const started = now();
  const polls = [];
  const read = () => {
    const view = ghView(gh, String(pr.number));
    const { mergeable, mergeStateStatus } = mergeRead(view);
    polls.push({ at: now() - started, mergeable, mergeStateStatus, sha: view.headCommit || null });
    return view;
  };
  let view = read();
  let used = 0;
  while (headSha && used < waits.length && !mergeAnswerFinal(view, headSha)) {
    sleep(waits[used]);
    used += 1;
    view = read();
  }
  return {
    pr: view,
    polls,
    waitsMs: waits,
    waitedMs: now() - started,
    waited: used > 0,
    wroteHead: Boolean(headSha),
    headSha: headSha || null,
    // `final` is "this run may act on the answer"; `settled` is "the wait is over", which is true either because the
    // answer became actable or because the named budget was spent. A refusal is built on a settled answer, never on a
    // read that merely ran out of turn.
    final: mergeAnswerFinal(view, headSha),
    settled: !headSha || used === waits.length || mergeAnswerFinal(view, headSha),
  };
}

// EVERY POLL, as one line: the elapsed time, the answer, and the head sha it described. Shared by the refusal's
// sentence and the success line, so both say the same thing about the same reads.
export function pollTrail(polls = []) {
  const seconds = (ms) => `${(Number(ms || 0) / 1000).toFixed(1)}s`;
  return (Array.isArray(polls) ? polls : [])
    .map(
      (p) =>
        `${seconds(p.at)} ${p.mergeable}${p.mergeStateStatus && p.mergeStateStatus !== p.mergeable ? ` (mergeStateStatus ${p.mergeStateStatus})` : ""} ` +
        `for head ${p.sha ? String(p.sha).slice(0, 7) : "the host named none"}`,
    )
    .join(", ");
}

// WHAT THE WAIT DID, in one sentence, for the refusal and for the success line. Every poll's answer, the head sha it
// described and the elapsed time: the brief of a wait nobody can read is the same defect as a refusal nobody can act
// on. A read that never waited says so by name, so a single CONFLICTING answer is never mistaken for a conflict the
// field settled on.
export function settleSentence(settle = null) {
  const seconds = (ms) => `${(Number(ms || 0) / 1000).toFixed(1)}s`;
  const polls = Array.isArray(settle && settle.polls) ? settle.polls : [];
  if (!settle || !settle.wroteHead) {
    // A WAIT WITHOUT A PUSH IS STILL A WAIT (queue row 1825). The compute wait re-reads an UNKNOWN answer for a head
    // this run did not write, and a refusal that told the reader "read once, with no waiting" would be false. The
    // sentence is the same fact told once: no push, so nothing was invalidated - and here is what the field did.
    if (settle && settle.waited && polls.length) {
      const backoff = (Array.isArray(settle.waitsMs) ? settle.waitsMs : MERGE_COMPUTE_WAITS_MS).map((w) => `${Number(w) / 1000}s`).join(", ");
      return (
        `this run pushed no head; it waited on GitHub's own computation - ${polls.length} reads over ${seconds(settle.waitedMs)} ` +
        `(backoff ${backoff}): ${pollTrail(polls)}`
      );
    }
    return "that answer was read once, with no waiting: this run pushed no head, so a CONFLICTING answer served before GitHub recomputed cannot be told from a real conflict";
  }
  const backoff = (Array.isArray(settle.waitsMs) ? settle.waitsMs : SETTLE_WAITS_MS).map((w) => `${Number(w) / 1000}s`).join(", ");
  return (
    `after this run pushed ${String(settle.headSha || "").slice(0, 7)} it re-read GitHub's mergeable field ` +
    `${polls.length} ${polls.length === 1 ? "time" : "times"} over ${seconds(settle.waitedMs)} (backoff ${backoff}): ${pollTrail(polls)}`
  );
}

// THE SUCCESS SIDE OF THE SAME RECORD, printed only when this run really waited AND the answer it settled on permits
// the merge: a first read that already agreed is not news, and a settled CONFLICTING is reported by the refusal that
// carries the same polls - one sentence for one fact, whichever side of the merge it lands on.
export function settleLine(settle = null) {
  const polls = Array.isArray(settle && settle.polls) ? settle.polls : [];
  if (!settle || !settle.waited || !polls.length) return null;
  const last = polls[polls.length - 1];
  if (last.mergeable !== "MERGEABLE" || last.mergeStateStatus === "DIRTY" || last.mergeStateStatus === "UNKNOWN") return null;
  return (
    `land-pr: GitHub's mergeable settled to ${last.mergeable} for head ${String(last.sha || "").slice(0, 7)} on re-read ${polls.length} ` +
    `of ${polls.length} after ${(Number(settle.waitedMs || 0) / 1000).toFixed(1)}s: ${pollTrail(polls)}`
  );
}

// ---------- an UNKNOWN answer is a wait, not a verdict (queue row 1825) ----------
//
// `mergeable UNKNOWN` IS THE HOST SAYING "NOT YET". GitHub computes mergeability lazily - after a push, after a
// force-push, after a branch is created - and until it has, the field reads UNKNOWN for a head that is perfectly
// mergeable. The plan refuses UNKNOWN by name and always will (an answer nobody has computed is not a yes), but a
// landing that refuses AT ONCE on it sends a worker to reset, re-cherry-pick and re-bump by hand for an answer that
// would have arrived two seconds later. Row 1816's landing (PR #1837, 3.92.18) lost exactly that way: main moved
// twice under it, the first pass refused on UNKNOWN, the second on CONFLICTING after its own realignment.
//
// SO THE READ IS WAITED ON, BOUNDED, BEFORE THE PLAN IS ASKED. The interval is the post-push settle's own backoff
// (2 s, 4 s, 8 s - 14 s in all), reused rather than invented: one stated interval for one field. Three waits and no
// more, because a host that cannot compute an answer in fourteen seconds is not a host this landing should stand
// behind, and a wait with no bound is the sleep-poll the board pays for. What the wait did is printed either way, so
// a refusal that ran out of budget says how many reads it spent and which head each described.
export const MERGE_COMPUTE_WAITS_MS = SETTLE_WAITS_MS;

// `read` is one host read (the caller binds it to `gh pr view <n>`). A verdict - MERGEABLE, CONFLICTING, DIRTY -
// ends the wait on the first read that carries it; only UNKNOWN is re-read. Returns the same record shape
// `settleMergeRead` returns, so `settleSentence` and `pollTrail` report both waits in one vocabulary, with
// `wroteHead: false` because this wait is not about a head this run wrote.
export function waitForMergeable({ read, waits = MERGE_COMPUTE_WAITS_MS, sleep = sleepSync, now = () => Date.now() } = {}) {
  const started = now();
  const polls = [];
  const take = (view) => {
    const { mergeable, mergeStateStatus } = mergeRead(view);
    polls.push({ at: now() - started, mergeable, mergeStateStatus, sha: view.headCommit || null });
    return view;
  };
  let view = take(read());
  let used = 0;
  while (mergeUnknown(view) && used < waits.length) {
    sleep(waits[used]);
    used += 1;
    view = take(read());
  }
  return {
    pr: view,
    polls,
    waitsMs: waits,
    waitedMs: now() - started,
    waited: used > 0,
    wroteHead: false,
    headSha: null,
    // `unknown` is the answer as it stands; `settled` is "the wait is over", which is true because a verdict arrived
    // or because the named budget was spent. The plan is asked on this view either way: an answer still UNKNOWN is
    // then refused by the plan's own sentence, which quotes what the wait did.
    unknown: mergeUnknown(view),
    settled: !mergeUnknown(view) || used === waits.length,
  };
}

// THE SUCCESS LINE OF THAT WAIT, printed only when it really waited and the answer that ended it permits the merge:
// a first read that already said MERGEABLE is not news. It names the answer GitHub had not computed, the backoff,
// and every read - so a landing that took an extra six seconds says why, and a reader can tell it from a stall.
export function computeWaitLine(wait = null) {
  const polls = Array.isArray(wait && wait.polls) ? wait.polls : [];
  if (!wait || !wait.waited || !polls.length) return null;
  const last = polls[polls.length - 1];
  if (last.mergeable !== "MERGEABLE" || last.mergeStateStatus === "DIRTY" || last.mergeStateStatus === "UNKNOWN") return null;
  const backoff = (Array.isArray(wait.waitsMs) ? wait.waitsMs : MERGE_COMPUTE_WAITS_MS).map((w) => `${Number(w) / 1000}s`).join(", ");
  const which = wait.pr && wait.pr.number ? `PR #${wait.pr.number}'s` : "the pull request's";
  return (
    `land-pr: GitHub had not computed ${which} mergeability, so this run waited on it rather than refusing: ` +
    `${polls.length} reads over ${(Number(wait.waitedMs || 0) / 1000).toFixed(1)}s (backoff ${backoff}): ${pollTrail(polls)}`
  );
}

// ---------- the read-back after the merge is part of the gate (queue row 1839) ----------
//
// THE DEFECT THIS EXISTS FOR. `gh pr merge` returns, the merge has happened, and the next thing this run does is read
// the pull request back to learn the merge commit every later step stands on. That read was ONE attempt, with no wait
// and no step of its own: a host publishing the merge a second or two after the call, or a transport that dropped one
// response, ended the run right there. The version write never ran, the merge announcement had already been printed,
// and the words a reader stops at said the landing had happened. A post-merge half that never ran, behind a line that
// reads like success, is invisible until a tag and package.json disagree - and by then nobody knows which landing lost
// it. That is the shape this row was reported for.
//
// SO THE READ-BACK IS A NAMED PHASE WITH A STATED RETRY. `READBACK_ATTEMPTS` reads, `READBACK_WAIT_MS` apart, and the
// answer that lets the run continue is the only one that carries the merge commit: MERGED with a merge commit. A THROW
// and an answer that is not merged are the same fact here - the merge commit is not in hand - so both are retried. A
// run that cannot get it on the last read reports `READBACK_STEP` FAILED with the reason and the count, prints no
// success line, and reports the version write as the step it left owed, with the stale file and the number it should
// carry (`versionStaleAfterMerge` below). The receipt of such a run never reads GREEN.
export const READBACK_ATTEMPTS = 3;
export const READBACK_WAIT_MS = 1500;

export function readBackMerged({ read, attempts = READBACK_ATTEMPTS, waitMs = READBACK_WAIT_MS, sleep = sleepSync } = {}) {
  const reads = [];
  let error = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (attempt > 1) sleep(waitMs);
    try {
      const pr = read();
      const merged = Boolean(pr && pr.merged && pr.mergeCommit);
      if (merged) {
        reads.push({ attempt, state: pr.state || null, merged: true, why: null });
        return { ok: true, pr, attempts, ran: attempt, waitMs, reads, why: null };
      }
      error = `it reads ${(pr && pr.state) || "unknown"} with no merge commit`;
      reads.push({ attempt, state: (pr && pr.state) || null, merged: false, why: error });
    } catch (e) {
      error = failureLine(e);
      reads.push({ attempt, state: null, merged: false, why: error });
    }
  }
  return { ok: false, pr: null, attempts, ran: attempts, waitMs, reads, why: error || "the host answered nothing" };
}

// WHAT THE WAIT DID, in one line, printed only when a retry was actually needed: a read that worked on its first
// attempt is not news. The first attempt's reason is quoted, because it is what makes the retry visible as a
// transient rather than an accident nobody can reproduce.
export function readBackLine(back = null) {
  if (!back || !back.ok || !(back.ran > 1)) return null;
  const first = (back.reads || [])[0] || null;
  const waited = ((Number(back.ran || 1) - 1) * Number(back.waitMs || 0)) / 1000;
  return (
    `land-pr: ${READBACK_STEP} recovered on read ${back.ran} of ${back.attempts} after ${waited.toFixed(1)} s - ` +
    `PR #${back.pr ? back.pr.number : "?"} reads MERGED at ${short(back.pr && back.pr.mergeCommit)}; the first read ${first && first.why ? first.why : "did not answer"}`
  );
}

// The merge this process has already made, or null. Set the moment the PR reads MERGED, and read by the CLI's
// last-resort handler below: BEFORE a merge a stack trace is the honest report, and AFTER one it is the report that
// leaves an operator unable to tell a good landing from a broken one.
let landedMerge = null;

// The guard over the primary checkout's index (bug 20, requirement 3). It is module-level because the exit hook below
// has to find it after main() has returned - or after it never returned at all.
let primaryGuardAtExit = null;

// THE LANDING LANE THIS RUN HOLDS (queue row 1768), module-level for the same reason: every exit path - a refusal
// after the lane was taken, a crash, a signal - has to release it, or the next landing waits for a holder that is
// gone. `release()` is idempotent and only removes a record that names this process.
let landingLaneAtExit = null;

// Every exit path, including a crash: the landing tree is removed, the lane is released, and the primary's index is
// proved to be the index this run found. Synchronous on purpose - an exit handler cannot await anything.
function settleTheRun() {
  removeLandingTrees();
  if (landingLaneAtExit) {
    const released = landingLaneAtExit.release();
    if (!released.ok) console.error(`land-pr: ${released.why}`);
    landingLaneAtExit = null;
  }
  if (!primaryGuardAtExit) return;
  const settled = primaryGuardAtExit.settle();
  primaryGuardAtExit = null;
  if (settled.restored) console.log(`land-pr: ${settled.why}; the next landing cannot be blocked by this one`);
  else if (settled.drifted) console.log(`land-pr: ${settled.why}`);
  else if (settled.failed) console.error(`land-pr: ${settled.why}`);
}

function main(argv) {
  let opt;
  try {
    opt = parseArgs(argv);
  } catch (e) {
    console.error(`land-pr: ${e.message}`);
    return 2;
  }
  if (opt.help) {
    for (const line of USAGE) console.log(line);
    return 0;
  }

  // THE PRE-FLIGHT SWEEP (queue row 1643). A landing that is STARTING is the one process guaranteed to be here after
  // one was killed, so it finishes what that kill could not: a scratch tree whose record names a process that is gone
  // is removed before this run reads anything else. The cost is one readdir of the temp root plus one record read per
  // candidate - no tree is ever walked - and it takes nothing a record does not attribute to a finished or killed
  // landing, so a landing in flight (this one included) cannot lose its tree to it. `--check` runs it not at all: that
  // route is a judge and touches nothing. A sweep that fails is reported and stepped over: a temp directory is never
  // a reason to refuse a landing.
  if (opt.sweep && !opt.check) {
    try {
      // BOTH ROOTS (queue row 1760): the landing's own clone is cut in `<tmp>/wl/` now, and the clones an earlier run
      // cut sit directly in the temp root. One sweep per root, merged, so neither pile is left behind.
      const taken = [];
      let scanned = 0;
      let kept = 0;
      let bytes = 0;
      let ms = 0;
      for (const rootPath of boxRoots()) {
        const swept = sweepLandingScratch({ apply: true, commandLine: false, root: rootPath });
        taken.push(...swept.taken);
        scanned += swept.scanned;
        kept += swept.kept.length;
        bytes += swept.bytesTaken;
        ms += swept.ms;
      }
      if (taken.length) {
        for (const hit of taken) console.log(`land-pr: reaped a killed landing's leftover ${hit.kind} at ${hit.path} - ${hit.why}`);
        console.log(
          `land-pr: reaped ${taken.length} scratch ${taken.length === 1 ? "tree" : "trees"} left by finished or killed landings ` +
            `(${(bytes / 1e6).toFixed(1)} MB) after reading ${scanned} temp entries in ${ms} ms; ` +
            `${kept} kept, which are attributed to a live process or carry no record at all`,
        );
      }
    } catch (e) {
      console.log(`land-pr: note - the sweep of killed landings' scratch trees did not run - ${oneLine(e)}`);
    }
  }

  let root;
  try {
    root = repoRoot(process.cwd());
  } catch {
    console.error("land-pr: not inside a git repository");
    return 2;
  }

  const base = opt.base || "main";
  let primary;
  try {
    primary = primaryCheckout(root);
  } catch (e) {
    console.error(`land-pr: ${e.message}`);
    return 2;
  }

  // THE PRIMARY CHECKOUT IS READ, AND ONLY READ (bug 20, rows 1626 and 1632). Its index's bytes are taken here, before
  // any command runs, so that every exit path - a refusal, a thrown step, a crash - can put back exactly what this run
  // found. Nothing below stages into it: the post-merge half runs in a tree of the landing's own.
  const guard = primaryGuard(primary);
  primaryGuardAtExit = guard;

  const remotes = (gitOk(primary, ["remote"]) || "").split("\n").filter(Boolean);
  const remote = opt.remote || (remotes.includes("origin") ? "origin" : remotes[0] || null);
  if (!remote) {
    console.error("land-pr: this clone carries no remote - a landing is a merge on a host, and there is none to land on");
    return 2;
  }
  const baseRef = `${remote}/${base}`;

  // THE PULL REQUEST IS READ BEFORE THE BASE IS FETCHED (queue row 1768): whether the lane is needed is decided by
  // `pr.merged`, and the lane has to be held BEFORE this run reads origin/main, or a landing that waited for the lane
  // would align its branch and choose its number from a base it fetched while a sibling still held it - which is the
  // same moved-base conflict one layer up. The read is a host call and does not depend on the fetch.
  const gh = ghRunner(opt);
  let pr;
  try {
    pr = ghView(gh, opt.pr);
  } catch (e) {
    console.error(`land-pr: gh could not read the pull request - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`);
    return 2;
  }
  // THE FIELD gh pr view DOES NOT CARRY (queue row 1855), read once here so the plan judges the head's shape before
  // anything is merged. A MERGED pull request is skipped: GitHub stops computing the field and there is no merge left
  // to gate. The answer is ATTACHED, never folded into the view, so every other field is exactly what gh said.
  if (pr && !pr.merged) {
    const rebaseable = ghRebaseable(gh, pr);
    if (rebaseable !== null) pr = { ...pr, rebaseable };
  }

  // WHERE THE LANDING'S OWN RECORD LIVES, and the key the lane serialises. Both are reads that do not depend on the
  // base, so they are taken here, before anything about origin/main is read under the lane.
  const stateDir = resolveStateDir(process.env);
  const repoId = repoKey(primary);

  // THE LANDING LANE (queue row 1768), TAKEN HERE - BEFORE THE FETCH, THE NUMBER AND THE ALIGNMENT. A receipt rebases
  // the branch onto origin/main and runs the touched tests there, which takes minutes; a sibling landing that merges
  // inside that window moves the base, and the lander's own re-read then re-aligns and pays for a fresh receipt - or
  // worse, refuses over a landing-owned file the sibling's render moved (measured on row 1742: tag surgery and a hand
  // resolved package.json conflict). One lane per repository, held from here until the merge, the tag and the render
  // are done, is what stops that without weakening anything the receipt proves: the lane decides WHEN this landing
  // runs, never WHAT is proved. A base moved by anything else is still detected and still re-proved. A holder that died
  // is broken by name; a live one is waited for, bounded. `--check` and a PR a previous run already merged merge
  // nothing, so neither takes the lane.
  let laneHeld = null;
  if (!opt.check && !pr.merged) {
    const lane = acquireLandingLane({
      stateDir,
      repo: repoId,
      tree: primary,
      pr: pr.number,
      base: baseRef,
      waitMs: Number.isFinite(opt.laneWaitS) && opt.laneWaitS >= 0 ? opt.laneWaitS * 1000 : undefined,
      onLine: (line) => console.log(line),
    });
    if (!lane.ok) {
      console.error(`land-pr: refused - ${lane.error}`);
      return 1;
    }
    laneHeld = lane;
    landingLaneAtExit = lane;
  }

  if (opt.fetch) {
    try {
      git(primary, ["fetch", "--prune", "--force", "--tags", remote, base]);
    } catch (e) {
      console.error(`land-pr: could not fetch ${remote} - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`);
      return 2;
    }
  }
  if (laneHeld) laneHeld.touch("base read");

  const primaryBranch = gitOk(primary, ["symbolic-ref", "--short", "-q", "HEAD"]);
  // The tree proof's comparanda, read BEFORE anything moves: the PR's head sha when this clone carries it, its
  // remote-tracking ref when the branch was fetched rather than checked out, and the tip of the tree the landing
  // runs in only when that tree IS the PR's head. A landing run from the primary checkout would otherwise read the
  // fast-forwarded tip as "the branch" and prove nothing. Null means the head is not here at all, which a re-run for
  // an already-merged PR has to say rather than fail.
  const branchName = gitOk(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const headRef = pr.head ? `refs/remotes/${remote}/${pr.head}` : null;
  // THIS TREE'S OWN HEAD OUTRANKS THE PULL REQUEST'S RECORDED SHA when the tree is on the pull request's branch: a
  // gh answer is a snapshot from before the read, and a branch that moved since (a worker's push, a rebase, this
  // landing's own alignment on a re-run) would be judged by a commit it no longer points at. A landing run from the
  // primary checkout or from a detached tree still reads the recorded sha, then the remote-tracking ref.
  const onBranch = Boolean(branchName && pr.head && branchName === pr.head);
  const readTip = () =>
    onBranch
      ? git(root, ["rev-parse", "HEAD"])
      : pr.headCommit && gitHas(root, `${pr.headCommit}^{commit}`)
        ? pr.headCommit
        : headRef && gitHas(root, `${headRef}^{commit}`)
          ? git(root, ["rev-parse", headRef])
          : null;
  let tipCommit = readTip();
  let tipTree = tipCommit ? gitOk(root, ["rev-parse", `${tipCommit}^{tree}`]) : null;
  // WHOSE PULL REQUEST THIS IS, SAID FIRST (queue row 1753). The number is the one input a tired worker gets wrong, and
  // a row id and a PR number share one integer space. The title and the head are printed before anything else is read
  // about it, so a number taken off the wrong list is visible in the first line instead of after a merge.
  console.log(
    `land-pr: ${opt.pr ? `number ${opt.pr} resolves to` : "no number was given, so this is"} PR #${pr.number}${pr.title ? ` "${pr.title}"` : ""}, ` +
      `head ${pr.head || "(none)"}, base ${pr.base || "(none)"}, ${pr.state || "unknown"} - this tree is on ${branchName || "a detached HEAD"}`,
  );
  // THE HEAD THAT PROVES A LANDING BRANCH OF THIS TREE'S OWN (queue row 1753): a tree cut FROM the pull request's head
  // (the panel's `wtgui/<phrase>`) is this pull request's landing even though it is not checked out on it, and the head
  // commit being an ancestor of this tree's HEAD is what says so. A pull request from another branch answers no here,
  // which the plan refuses by name before anything is merged.
  const headTip = pr.headCommit && gitHas(root, `${pr.headCommit}^{commit}`)
    ? pr.headCommit
    : headRef && gitHas(root, `${headRef}^{commit}`)
      ? gitOk(root, ["rev-parse", headRef])
      : null;
  // ...AND THE TREE'S OWN HEAD IS WHAT "CUT FROM IT" IS MEASURED AGAINST, never `tipCommit`: when this tree is not on the
  // pull request's branch, `readTip` returns the PULL REQUEST's head, and asking whether that head is an ancestor of
  // itself answers yes for every number in the repository. The first reproduction against a real merged PR caught
  // exactly that, with the guard waving through a pull request that was not this tree's.
  const treeHead = gitOk(root, ["rev-parse", "HEAD"]);
  const headIsAncestor = Boolean(headTip && treeHead && isAncestor(root, headTip, treeHead));
  // ...AND WHETHER THAT HEAD IS ALREADY LANDED. A pull request merged by fast-forward leaves its head in main, so a
  // checkout at main "contains" it; a head the base already carries is somebody else's finished work, never a branch to
  // cut from, and the second half of the proof refuses it.
  const headLanded = Boolean(headTip && isAncestor(root, headTip, baseRef));
  const { count: tracked, lines: dirtyLines } = trackedChanges(primary);
  const remoteKnown = Boolean(gitOk(primary, ["rev-parse", "--verify", "--quiet", baseRef]));
  const ahead = remoteKnown ? Number(git(primary, ["rev-list", "--count", `${baseRef}..HEAD`]) || 0) : 0;
  const behind = remoteKnown ? Number(git(primary, ["rev-list", "--count", `HEAD..${baseRef}`]) || 0) : 0;

  // ONE LINE SAYS WHAT THE PRIMARY CHECKOUT IS, and none of it can refuse the landing (bug 20): its dirty files, its
  // staged index, its own commits and its branch are facts about that checkout, and the landing does not work there.
  const standing = primaryStanding({ primary, branch: primaryBranch, base, tracked, dirtyLines, ahead, localOnly: ahead > 0 ? localOnlyCommits(primary, baseRef) : [] });
  console.log(standing.line);

  // ---------- WHERE THE HEAD IS RE-ALIGNED FROM (queue row 1720) ----------
  //
  // Decided ONCE per run, from the worktree listing, and reused by every alignment this run makes: the first (a branch
  // that still carries its own number or entry) and each re-alignment after the receipt. `here` is the tree that asked;
  // `head-tree` is the worktree that holds the head branch, taken only when it carries no tracked change and is not the
  // primary checkout; `by-ref` cuts a tree of the landing's own and pushes the branch there by lease. The route is
  // printed where it is chosen, so a landing's own record says which tree it wrote, and the one route that cannot act
  // returns the refusal AND the next move - no failure here is a stop with nothing after it.
  let alignAt = null;
  // THE ALIGNMENT THIS RUN MAKES, whichever tree it is written in (queue row 1720). Declared out here because two halves
  // of the run use it - the first alignment (a branch that still carries its own number or entry) and each re-alignment
  // after the receipt - and they live in different blocks of `main`; it is ASSIGNED once, where the landing's number and
  // its justified page set are known.
  let alignHead = null;
  // THE MOVED-BASE LOOP IS SHARED THE SAME WAY, AND FOR THE SAME REASON (queue row 1825): the first alignment and the
  // re-alignment after the receipt live in two different blocks of `main`, and both have to end in the same read and
  // the same re-plan. One binding, assigned once beside `alignHead`.
  let alignForConflict = null;
  const alignWhere = () => {
    if (alignAt) return alignAt;
    let rows = [];
    try {
      rows = worktreeRows(git(root, ["worktree", "list", "--porcelain"]));
    } catch {
      rows = [];
    }
    const held = treeOnBranch({ rows, branch: pr.head, exclude: root });
    // A TREE THIS RUN CANNOT READ IS NOT FREE (the listing is a read, not a promise): a worktree removed a second ago
    // must send the route to the scratch tree, never crash a landing that was about to write in it.
    let heldTracked = 0;
    if (held) {
      try {
        heldTracked = trackedChanges(held.path).count;
      } catch {
        heldTracked = 1;
      }
    }
    const route = alignRoute({ branchName, prHead: pr.head, headTree: held, headTreeTracked: heldTracked, primary });
    const next = () => realignNextMove({ prHead: pr.head, headTree: held, pr: pr.number, primary });
    if (route.route === "here") {
      alignAt = { ok: true, route: "here", root, held: null };
      return alignAt;
    }
    if (route.route === "none") {
      alignAt = { ok: false, route: "none", error: route.why, next: next() };
      return alignAt;
    }
    if (route.route === "head-tree") {
      console.log(`land-pr: route head-tree - ${route.why}; this tree is on ${branchName || "a detached HEAD"}, not ${pr.head}`);
      alignAt = { ok: true, route: "head-tree", root: route.root, held };
      return alignAt;
    }
    const cut = openRefAlignTree({
      primary,
      remote,
      base,
      branch: pr.head,
      tip: tipCommit,
      baseSha: gitOk(root, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]),
      pr: pr.number,
    });
    if (!cut.ok) {
      alignAt = { ok: false, route: "by-ref", error: cut.error, next: next() };
      return alignAt;
    }
    console.log(`land-pr: route by-ref - ${route.why}; written in ${cut.dir}, and this tree is on ${branchName || "a detached HEAD"}`);
    alignAt = { ok: true, route: "by-ref", root: cut.dir, held };
    return alignAt;
  };

  // THE HEAD'S OWN HISTORY, READ HERE (queue row 1855): every merge commit in base..tip is a commit GitHub's rebase
  // cannot replay, which is the same condition `rebaseable: false` reports - and this read does not wait for the host
  // to compute that field. It is a FUNCTION, not a value, because this run's own alignment rewrites the tip, and a
  // re-plan after it must judge the head that exists then.
  const headMerges = () =>
    tipCommit ? String(gitOk(root, ["rev-list", "--merges", `${baseRef}..${tipCommit}`]) || "").split("\n").filter(Boolean) : [];

  // THE TWO SHAS EVERY CONFLICT REFUSAL QUOTES (queue row 1825): the base this branch was cut from, and the base as it
  // is NOW. Both are read at the moment of the decision - the whole point of the retry is that they differ - and both
  // come from git rather than from the host's field, so a refusal that says "main moved" can be checked.
  const baseShaNow = () => gitOk(root, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]);
  const cutBaseNow = () => (tipCommit ? gitOk(root, ["merge-base", baseRef, tipCommit]) : null);

  // ... AND THE PATHS A CONFLICT IS OVER ARE READ AGAINST THAT SAME FRESH BASE. A local origin/main minutes old would
  // call a moved-base conflict clean and hand the reader "this clone's merge is clean" about a branch that really does
  // not rebase - the failure mode this whole row exists for, one layer down. So the decision fetches first, once and
  // bounded, and a fetch that fails does not decide anything: the paths are read from the ref this clone carries, and
  // the sentence says which read it was.
  const conflictPathsNow = () => {
    let fetched = true;
    if (opt.fetch) {
      try {
        git(primary, ["fetch", "--prune", "--force", "--tags", remote, base]);
      } catch (e) {
        fetched = false;
        console.log(
          `land-pr: the fetch before the conflict read failed - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}; ` +
            `the paths are read from the ${baseRef} this clone already carries`,
        );
      }
    }
    return { ...conflictedPaths({ root, base: baseRef, tip: tipCommit }), fetched };
  };

  // The wait the plan's own UNKNOWN refusal quotes, when this run took one. Declared here because the plan below is
  // built from it, and a name that only exists inside the branch above would be read before it is set.
  let planWait = null;

  // AN UNKNOWN ANSWER IS WAITED ON BEFORE THE PLAN IS ASKED (queue row 1825). GitHub computes mergeability lazily, so a
  // head pushed a minute ago - or one this repository's own alignment pushed on a re-run - can read UNKNOWN for a
  // branch that is perfectly mergeable. Refusing that at once is what sent row 1816's worker to reset, re-cherry-pick
  // and re-bump by hand. The wait is bounded and the interval is stated (`MERGE_COMPUTE_WAITS_MS`, the settle
  // backoff: 2 s, 4 s, 8 s - 14 s in all); what it did is printed whether or not it settled. `--check` never waits -
  // it is a judgement pass that writes nothing, and a judge that sleeps is a judge nobody runs - and a MERGED pull
  // request has no merge left to gate.
  if (!opt.check && !pr.merged && mergeUnknown(pr)) {
    const before = pr;
    let wait = null;
    try {
      wait = waitForMergeable({ read: () => ghView(gh, String(pr.number)) });
    } catch (e) {
      console.error(
        `land-pr: PR #${pr.number} reads UNKNOWN and gh could not re-read it - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}; nothing was merged, and no wait was spent`,
      );
      return 1;
    }
    pr = wait.pr;
    // `gh pr view` does not carry `rebaseable` (queue row 1855), so the field read above is carried over rather than
    // dropped by a re-read: the head did not move during the wait, it is the same commit, and losing the field would
    // quietly unarm the one refusal that reads it.
    if (typeof before.rebaseable === "boolean" && typeof pr.rebaseable !== "boolean") pr = { ...pr, rebaseable: before.rebaseable };
    const line = computeWaitLine(wait);
    if (line) console.log(line);
    if (wait.unknown) {
      // The wait spent its bound and the answer is still UNKNOWN. The plan below refuses it by name, and its sentence
      // quotes exactly these reads (`settleSentence`), so the refusal says what was waited as well as what was seen.
      planWait = wait;
    }
  }

  let plan = landPrPlan({ pr, base, method: opt.method, branch: branchName, headIsAncestor, headLanded, settle: planWait, baseRef, merges: headMerges() });

  // BUG #10 (queue row 1596): A CONFLICT OVER THE FILES THE LANDER REWRITES IS THE ALIGNMENT'S TO SETTLE. The plan
  // refuses a CONFLICTING or DIRTY answer, and that refusal used to come BEFORE the alignment - so a branch whose
  // base moved over its version bump could never reach the rewrite that removes exactly that disagreement, and the
  // only way through was a hand rebase and a force-push. When this clone's own merge shows the conflict is over those
  // files alone, the landing aligns first and judges GitHub's next answer; any other conflict is refused here.
  //
  // THE DECISION IS `conflictRepair` NOW (queue row 1825), and it is the same decision the re-plan after every
  // alignment makes: the paths git's own merge names decide, the attempt counts against one stated bound, and a
  // conflict over a file the alignment does not rewrite is refused with its own words - never aligned away.
  let conflictAttempt = 0;
  let alignedForConflict = null;
  if (plan.action === "refuse" && (plan.code === "conflicting" || plan.code === "dirty")) {
    const read = conflictPathsNow();
    const paths = read.ok ? read.paths : [];
    const repair = conflictRepair({
      pr: pr.number,
      code: plan.code === "dirty" ? "DIRTY" : "CONFLICTING",
      paths: read.ok ? paths : null,
      readError: read.ok ? null : read.why,
      attempt: conflictAttempt,
      maxAttempts: CONFLICT_ATTEMPTS,
      movedFrom: cutBaseNow(),
      movedTo: baseShaNow(),
      baseRef,
    });
    if (repair.action === "realign" && read.ok && allLandingOwned(paths)) {
      conflictAttempt += 1;
      alignedForConflict = paths;
      plan = {
        action: "merge",
        code: "align-first",
        why:
          `PR #${pr.number} reads ${plan.code === "dirty" ? "DIRTY" : "CONFLICTING"} against ${base} only over the files this landing writes ` +
          `(${paths.join(", ")}), read by git merge-tree in ${root}; the branch is aligned onto ${base} first and merged after, and the conflict is the one the alignment removes`,
      };
      console.log(`land-pr: ${plan.why}`);
      console.log(`land-pr: ${repair.why}`);
    } else {
      // THE REFUSAL NAMES THE FILE AND THE CHECKOUT THAT READ IT (bug 20, requirement 2; queue row 1632). A refusal
      // over nothing a reader can see - the shape that stopped PR #1705 - is a stop nobody can act on, so the paths
      // git's own merge named and the tree it read them in are appended to the sentence that refuses. The repair's own
      // sentence follows it with the fact git alone cannot state: whether a re-alignment could settle it, and why not.
      const refused = withConflictDetail(plan, { root, baseRef, tipCommit, read });
      plan = repair.action === "refuse" ? { ...refused, code: repair.code, why: `${refused.why}; ${repair.why}` } : refused;
    }
  }

  // THE NUMBER AND THE ENTRY ARE THE LANDING'S, TAKEN FROM THE TARGET (queue row 1577). A branch's number is a
  // guess made when it was cut, and two branches make it at once - that is the conflict this row removes. What the
  // branch does judge is the LEVEL, read from the shape of its own bump or, when it did not bump, from the commits
  // `node tools/version.mjs suggest` reads. The number above the target's, and where the entry sits, come from
  // origin/main at the moment of the merge. A re-run reads the level back out of the landing's own record, because
  // by then the branch has been aligned and carries no bump to read.
  const baseVersion = versionFromRef(primary, baseRef);
  const branchVersion = tipCommit ? versionFromRef(root, tipCommit) : null;
  const tagRead = remoteVersionTags(primary, remote);
  const cutBase = tipCommit ? gitOk(root, ["merge-base", tipCommit, baseRef]) : null;
  const cutVersion = cutBase ? versionFromRef(root, cutBase) : null;
  const recorded = readRecord(stateDir, pr.number, repoId);
  // WHAT BLOCKS A NUMBER: only a number whose tag names a commit the TARGET carries. A tag another branch claimed
  // and has not landed is a draft, and the target's own line must not wait for it - that lane renumbers by the same
  // rule when it lands.
  const tagMap = readRemoteTagMap(primary, remote);
  const blocked = (version) => {
    if (tagMap.kind !== "remote") return false;
    const tag = tagMap.tags.get(`v${version}`);
    return Boolean(tag && tag.commit) && isAncestor(primary, tag.commit, baseRef);
  };
  const level =
    recorded && recorded.level
      ? { level: recorded.level, source: "the landing's own record", why: `this pull request's record already judged a ${recorded.level}` }
      : levelChoice({ branchVersion, cutVersion, suggested: suggestLevel({ root }).level, baseRef });
  const bump = landingBump({ branchVersion, baseVersion, tags: tagRead.versions, level: level.level, baseRef });

  let salvage = readSalvagePlan(root, baseRef, tipCommit);

  if (opt.check) {
    const read = mergeRead(pr);
    console.log(
      `land-pr: PR #${pr.number} reads ${pr.state || "unknown"}${pr.mergeCommit ? ` at ${pr.mergeCommit.slice(0, 7)}` : ""}, mergeable ${read.mergeable}, mergeStateStatus ${read.mergeStateStatus}`,
    );
    console.log(`land-pr: primary checkout ${primary} is on ${primaryBranch || "a detached HEAD"}, ${ahead} ahead and ${behind} behind ${baseRef}`);
    if (plan.action === "refuse") {
      console.log(`land-pr: refused - ${plan.why}`);
      if (tagRead.note) console.log(`land-pr: ${tagRead.note}`);
      return 1;
    }
    if (tagRead.note) console.log(`land-pr: ${tagRead.note}`);

    // A STRANDED CLAIM IS NOT REFUSED ANY MORE, IT IS REPAIRED (row 1577). A tag for the version this landing
    // carries that names a commit neither the base nor the branch can reach used to be unrepairable, because the
    // landing's anchor was the branch's own claim and merging over it left the render and the check refusing. The
    // anchor is now written by the landing at the commit that declares the number, so a claim the target does not
    // carry (a rebase dangled it, a worker's push was rewritten) is moved by the version step, and the check says
    // which commit it moves. What is still refused is a tag for a number the TARGET already carries - that is a
    // release, not a claim, and the version check above names it.

    // THE NUMBER AND THE ENTRY (row 1577). A merged pull request has already spent its number and placed its
    // entry; what is written here is the reading an unmerged one would act on, so the repair is visible before
    // anything is pushed.
    console.log(`land-pr: ${level.level ? `the level is the branch's own judgement - ${level.why}` : `the level cannot be read - ${level.why}`}`);
    if (!level.level) {
      console.log("land-pr: the landing would refuse before the merge, because a number it cannot justify is not one it may write");
      return 1;
    }
    if (!tipCommit) {
      console.log(`land-pr: the branch tip is not in this clone, so the entry and the alignment cannot be read (--check writes nothing)`);
    } else {
      const preview = readTakeover({ root, baseRef, tipRef: tipCommit, level: level.level, tags: tagRead.versions, blocked });
      if (!preview.ok) {
        console.log(`land-pr: the landing would refuse before the merge - ${preview.why}`);
        return 1;
      }
      if (pr.merged) {
        console.log(`land-pr: PR #${pr.number} is MERGED, so the number and the entry were decided at the merge; the record is ${recorded ? `v${recorded.version} (${recorded.status})` : "absent"}`);
      } else {
        console.log(`land-pr: ${preview.why} (--check writes nothing)`);
        if (preview.entries.length) {
          console.log(
            `land-pr: the branch's entry ${JSON.stringify(preview.entries[0].heading)} would be placed at the top of ${baseRef}'s ${CHANGELOG_FILE} under v${preview.version}, its text untouched`,
          );
        }
        if (preview.needsAlign) {
          const commits = commitsInRange(root, baseRef, tipCommit).length;
          console.log(
            `land-pr: the branch's ${PACKAGE_FILE} version line and ${CHANGELOG_FILE} would be taken from ${baseRef} across ${commits} of its own commits, so two landings cannot conflict on either (--check writes nothing)`,
          );
        } else {
          const redo = rederivedAlignNeed({ root, base: baseRef, tip: tipCommit });
          if (redo.need) {
            console.log(
              `land-pr: the branch no longer rebases cleanly onto ${baseRef} - ${redo.why}, so it would be aligned onto ${baseRef} again and the receipt proved there before any merge (--check writes nothing)`,
            );
          } else {
            console.log(`land-pr: the branch carries neither a number nor a changelog entry, so neither file is rewritten before the merge`);
          }
        }
      }
      if (bump.action === "unknown") console.log(`land-pr: the branch's number was not compared - ${bump.why}`);
      else if (bump.action === "move") console.log(`land-pr: the branch's bump ${bump.from} is not above ${baseRef}'s ${bump.baseVersion}, which no longer matters: the number is the target's, at ${preview.version}`);
      else console.log(`land-pr: the branch's bump ${bump.version} is above ${baseRef}'s ${bump.baseVersion}; the number the landing carries is ${preview.version}, taken from the target`);
    }

    // THE SALVAGE FOLD, reported but never written: `--check` reads the branch's own commits and says what the
    // landing would do about a machine subject, so the repair is visible before anything is pushed.
    if (salvage.folds.length) {
      console.log(`land-pr: would fold ${foldSentence(salvage.folds)} so no salvage subject reaches ${base} (--check writes nothing)`);
    } else if (salvage.alone.length || salvage.merges.length) {
      const odd = salvage.alone.length ? salvage.alone[0] : salvage.merges[0];
      console.log(
        `land-pr: the salvage commit ${short(odd.sha)} ${salvage.alone.length ? "has nothing after it" : "is a merge"}, so it would be landed with --squash --admin rather than folded (--check writes nothing)`,
      );
    }

    // THE RENDER, judged on the tree the landing renders in. This is the state a landing leaves behind, so it is the
    // half of the verdict that can tell a finished landing from one whose render is still owed: a MERGED PR whose
    // checkout carries the merge and whose changelog is current is DONE and reads clean, and a MERGED PR whose file
    // is not current fails the check by name. Before the merge the file is expected to lag (the landing renders it
    // at the merged tip), so there it is reported and does not fail anything.
    const render = judgeChangelog(primary);
    const renderLine = render.ok
      ? `land-pr: the changelog is current${render.count === null ? "" : ` - ${render.count} releases`}`
      : `land-pr: the changelog is not current - ${render.line}`;
    if (pr.merged && !render.ok) console.error(renderLine);
    else console.log(renderLine);

    if (!pr.merged) {
      console.log(`land-pr: would proceed - ${plan.why}`);
      return 0;
    }
    const owed = [];
    if (!render.ok) {
      // THE CHECKOUT'S OWN STATE IS NOT AN OWED LANDING STEP (bug 20, rows 1626 and 1632). `judgeChangelog` renders in
      // the primary, so a primary behind the base cannot answer for what the base carries: that is a fact about the
      // checkout, and the landing is complete when origin/main carries the render. Where the checkout IS at the base, a
      // stale file is the render really owed, and the sentence names it as such.
      if (behind > 0) {
        console.log(
          `land-pr: the changelog check ran in ${primary}, which is ${behind} commit${behind === 1 ? "" : "s"} behind ${baseRef}, ` +
            `so its file cannot answer for the base; git -C ${primary} merge --ff-only ${baseRef} reads it there, and no landing step is owed`,
        );
      } else owed.push("the render is owed");
    }
    if (owed.length) {
      console.error(
        `land-pr: not done - PR #${pr.number} is MERGED${pr.mergeCommit ? ` at ${pr.mergeCommit.slice(0, 7)}` : ""}, but ${owed.join("; ")}; run npm run land:pr to finish it`,
      );
      return 1;
    }
    console.log(
      `land-pr: done - PR #${pr.number} is MERGED${pr.mergeCommit ? ` at ${pr.mergeCommit.slice(0, 7)}` : ""}, ${baseRef} carries it and the changelog is current; nothing is left to land`,
    );
    return 0;
  }

  if (plan.action === "refuse") {
    console.error(`land-pr: refused - ${plan.why}`);
    return 1;
  }
  // A PULL REQUEST MERGED BEFORE THIS CALL IS NAMED AS SUCH (queue row 1753), before the version, the render and the tag
  // run: those are a landing's owed half, not evidence of a merge this run made, and the sentence says so once here and
  // again in the final verdict.
  if (plan.action === "skip-merge") console.log(`land-pr: ${plan.why}`);

  // A STRANDED CLAIM IS REPAIRED BY THE VERSION STEP, NOT REFUSED (row 1577). The old rule assumed the landing's
  // anchor was the branch's own claim; it is now written at the commit that declares the number, so a claim the
  // target does not carry is moved and the note says from which commit. A tag for a number the TARGET carries is a
  // release, and the tag read above refuses that before this point.

  // THE VERSION AND THE ENTRY ARE TAKEN FROM THE TARGET BEFORE THE MERGE (row 1577). Two things happen here, and
  // both are refusals-first: the landing reads what it will write (the level, the number, the entry) and records it,
  // then rewrites the branch's package.json version line and CHANGELOG.md to the target's own, so the branch stops
  // carrying either and no sibling landing can conflict with it. A level that cannot be read stops the landing
  // BEFORE the merge - a number it cannot justify is not one it may write - and so does a branch that carries more
  // than one entry, or a tree that is not the pull request's own.
  let takeover = { ok: false, why: "the pull request is already merged, so the merge decided its number" };
  // THE TREE THE POST-MERGE HALF RUNS IN (bug 20): cut for the landing, never the primary checkout. It is created on
  // the landing path before the merge, and on a re-run for an already merged pull request just before the version step.
  let landingTree = null;
  // The pages this landing carries, so the post-merge write touches its own report and no other page on disk.
  let pagePaths = [];
  // THE PAGE STAMP, in THIS scope because a landing can be aligned twice: once before the receipt, and once more
  // when origin/main moves while the receipt is being proved (queue row 1598, bug #13). Both alignments call this one
  // function, so a re-alignment can never stamp a page with a number the landing will not write. THE LANDING'S OWN
  // PAGES, NAMED - including none (row 1579): without this list the write read docs/reports and every page the
  // folder holds became a candidate, which is how 20 private copies of pages from November were stamped with 3.53.1.
  // `pagePaths` is the set the pull request ADDS, read from git.
  const stampPages = (version, at = root) => {
    const written = writeLandingVersions({ root: at, version, base: baseRef, only: pagePaths });
    if (!written.ok) {
      console.log(`land-pr: the landing-version field was not written - ${written.error}`);
      return [];
    }
    const touched = [...written.changed, ...written.added];
    pagePaths = touched;
    // A PAGE GIT DOES NOT CARRY IS SKIPPED BY THE REWRITE AND SAID IN ONE LINE (row 1578). The branch rewrite
    // reads the folder, and a private copy in the checkout is not this landing's page: the count and the
    // reason are printed once, and nothing is owed for it.
    if (written.note) console.log(`land-pr: ${written.note}`);
    // A PAGE A RELEASE ALREADY CARRIES IS LEFT ALONE, BY NAME (row 1694): the release's number is the page's, and this
    // alignment may not relabel it with the number this landing writes.
    for (const f of written.foreign || []) console.log(`land-pr: ${f.path} was not restamped - ${f.why}`);
    // A FILE THAT IS NOT A TEXT PAGE IS REFUSED BY NAME, AND NOTHING IS WRITTEN TO IT (row 1770). The landing carries
    // the assets its report links, and an asset is git's to copy: this pass may stamp a page and nothing else.
    for (const f of written.refused || []) console.log(`land-pr: ${f.path} was not stamped - ${f.why}; nothing was written`);
    if (touched.length) {
      console.log(
        `land-pr: the landing-version field follows the number into ${version} (${touched.length} page${touched.length === 1 ? "" : "s"}): ${touched.join(", ")}`,
      );
    }
    return touched;
  };
  if (!pr.merged) {
    if (!level.level) {
      console.error(`land-pr: refused - ${level.why}`);
      return 1;
    }
    if (tagRead.note) console.log(`land-pr: ${tagRead.note}`);
    if (!tipCommit) {
      console.error(`land-pr: refused - the pull request's head is not in this clone, so the version and the entry it carries cannot be read; nothing was merged`);
      return 1;
    }
    takeover = readTakeover({ root, baseRef, tipRef: tipCommit, level: level.level, tags: tagRead.versions, blocked });
    if (!takeover.ok) {
      console.error(`land-pr: refused - ${takeover.why}`);
      return 1;
    }
    const entries = takeover.entries;
    pagePaths = [...(takeover.pages || [])];
    // THE VERSION A LANDING-TIME REPORT CLAIMS (row 1573), judged HERE: before the branch's files are taken from
    // the target, so the tree still carries the page the branch wrote. The number it is judged against is the one
    // THIS LANDING WILL WRITE (row 1582), not the branch's package.json: a branch that leaves the bump to the lander
    // still declares the base's number, and a feat commit whose page names the next minor is the change working.
    // The alignment below then moves the field to the number this landing carries, which is why a page that
    // disagrees is refused now - the landing is the last actor that can refuse it, and the last one that can still
    // say WHICH file, WHICH number, and WHICH half is wrong.
    // A re-run whose branch this landing has already aligned is exempt: its pages already carry the landing's
    // number, and the tree's number is the target's, so the comparison this gate makes would be against the wrong
    // side of a write this run already made.
    const rewroteBefore = Boolean(
      recorded && recorded.status === "pending" && recorded.targetVersion && recorded.targetVersion === takeover.targetVersion && compareVersions(takeover.branchVersion, takeover.targetVersion) === 0,
    );
    if (rewroteBefore) {
      console.log(`land-pr: this branch was already aligned to ${baseRef}'s ${takeover.targetVersion} by an earlier run of this landing, so its pages are not judged again`);
    } else {
      const carriedNumber = takeover.version;
      const claims = checkReportVersions({ root, base: baseRef, landingVersion: carriedNumber });
      if (claims.code === 2) {
        console.error(`land-pr: refused - the landing-time reports under docs/reports could not be judged - ${claims.error}`);
        return 1;
      }
      if (!claims.ok) {
        // ONLY THE PAGES THIS CHANGE TOUCHES REFUSE IT (row 1694). A stale stamp on a page another landing added is
        // an inherited finding: tools/report-landing-version.mjs names it with its release and its landing, and this
        // branch is not held for it - the same distinction rows 1669 and 1685 gave the shapes and version-tags gates.
        const owned = claims.owned && claims.owned.length ? claims.owned : claims.findings;
        console.error(
          `land-pr: refused - ${owned.length} finding${owned.length === 1 ? "" : "s"} in the ` +
            `landing-time reports; the branch declares ${takeover.branchVersion || "nothing"} and the number this landing writes is ${carriedNumber || "unknown"}`,
        );
        for (const f of owned) console.error(`  ${f.kind.padEnd(10)} ${f.message}`);
        for (const line of landingReportRefusal({
          findings: owned,
          branchVersion: takeover.branchVersion,
          landingVersion: carriedNumber,
          targetVersion: takeover.targetVersion,
          level: level.level,
          baseRef,
        })) {
          console.error(line);
        }
        // The inherited pages are named beside the refusal too: they are not this branch's, and the reader still gets
        // to see which landing's page is stale (and the one command that repairs it).
        for (const f of claims.inherited || []) console.error(`  ${"inherited".padEnd(10)} ${f.message}`);
        return 1;
      }
      // A STALE STAMP A LANDING DID NOT WRITE IS NAMED, NEVER PAID FOR (row 1694): every inherited finding is printed
      // with the release that carries its page and the landing that wrote the number it names, and the landing goes on.
      if (claims.inherited && claims.inherited.length) {
        const n = claims.inherited.length;
        console.log(
          `land-pr: ${n} landing-time report${n === 1 ? "" : "s"} on ${baseRef} name a release that does not carry ${n === 1 ? "it" : "them"}, ` +
            `and this branch does not touch ${n === 1 ? "it" : "them"} - inherited, not this branch's:`,
        );
        for (const f of claims.inherited) console.log(`  ${"inherited".padEnd(10)} ${f.message}`);
        console.log("land-pr: node tools/report-landing-version.mjs --repair restores the release that first carried each page");
      }
      if (claims.claimed) {
        console.log(
          `land-pr: ${claims.claimed} landing-time report${claims.claimed === 1 ? "" : "s"} name the release that carries ` +
            `${claims.claimed === 1 ? "it" : "them"}${claims.inFlight ? ` (${claims.inFlight} in flight at ${carriedNumber}, the number this landing writes)` : ""}`,
        );
      }
    }
    // THE NEED TO ALIGN IS RE-DERIVED FROM THE BRANCH AND THE BASE ON EVERY RUN (queue row 1601, bug #15), never read
    // back from what an earlier run decided. `takeover.needsAlign` is false for the shape every earlier alignment
    // leaves: the branch's two landing-owned files ARE the base's copies, the version line equals the base's and no
    // entry of the branch's is left in the file. A re-run that trusted that refused with "the alignment has nothing to
    // rewrite" after the base moved again over CHANGELOG.md, and the branch - which really did not rebase cleanly -
    // needed a hand rebase onto main. So git is asked instead: when the branch no longer rebases cleanly over the
    // files the landing writes, and the branch's copies are ones the base itself carried, the branch is aligned onto
    // the base again before the receipt. Anything else is still the refusal it was, and says which path and why.
    //
    // `takeover.needsAlign` still decides the ordinary case - a branch that carries a number or an entry of its own
    // has to be aligned whether or not git calls it conflicting - so the derivation is what answers when it reads
    // false. That is the only reading this run trusts, and the sentence it prints says so.
    let alignNeed = Boolean(takeover.needsAlign);
    let alignDerived = null;
    if (!alignNeed) {
      alignDerived = rederivedAlignNeed({ root, base: baseRef, tip: tipCommit });
      alignNeed = alignDerived.need;
      if (alignNeed) {
        console.log(
          `land-pr: the branch no longer rebases cleanly onto ${baseRef} - ${alignDerived.why}; the need to align was never read back from an earlier run's decision, ` +
            `so the branch is aligned onto ${baseRef} again and the receipt is proved there before any merge`,
        );
      }
    }
    if (alignedForConflict && !alignNeed) {
      console.error(
        `land-pr: refused - PR #${pr.number} reads CONFLICTING only over ${alignedForConflict.join(", ")}, but the branch carries neither a number nor an entry for ${baseRef} to take, ` +
          `so the alignment has nothing to rewrite; resolve the conflict on the branch and run this again`,
      );
      if (alignDerived && alignDerived.why) {
        console.error(`land-pr: whether the branch could be aligned again was derived from the branch and ${baseRef} - ${alignDerived.why}`);
      }
      return 1;
    }
    // ONE ALIGNMENT, WHICHEVER TREE IT IS WRITTEN IN (queue row 1720). Every alignment this run makes goes through
    // here, so the route is decided once (`alignWhere`), and the objects a BY-REF rewrite wrote in a tree of the
    // landing's own are brought back to the checkout that proves them before anything reads the tip.
    alignHead = ({ targetVersion, targetText }) => {
      const where = alignWhere();
      const next = () => realignNextMove({ prHead: pr.head, headTree: where.held, pr: pr.number, primary });
      if (!where.ok) return { ok: false, error: where.error, next: where.next };
      // The align callback keeps the number THIS LANDING WILL WRITE, never the base's (see `stampPages` above and
      // queue row 1593): each alignment stamps the number that alignment's base resolves to, so a page can never
      // name a release the write will not carry.
      const moved = moveBranchBump({
        align: () => stampPages(takeover.version, where.root),
        root: where.root,
        baseRef,
        tipCommit,
        targetVersion,
        targetText,
        remote,
        branch: pr.head,
      });
      if (!moved.ok) return { ok: false, error: moved.error, next: next() };
      if (where.route === "by-ref") {
        const brought = bringAlignedTip({ primary, from: where.root, branch: pr.head, expect: moved.sha, pr: pr.number });
        if (!brought.ok) return { ok: false, error: brought.why, next: next() };
      }
      return { ok: true, moved, where };
    };

    // ONE ALIGNMENT, ONE READ, ONE PLAN (queue row 1825). Every alignment this run makes - the first one, the one a
    // conflict earns, and the one a base that moved during the receipt earns - ends in the same three steps: the push,
    // the read of GitHub's answer for the head that push wrote (on the named backoff, queue row 1737), and the plan.
    // They live here once because a second copy of them is exactly how one path reads an answer the other forgets to
    // wait for. `say` is the sentence this caller prints for its own alignment, given the alignment's facts: the first
    // alignment and a re-alignment describe themselves differently, and the line has to land where it always did.
    const alignThenPlan = ({ targetVersion, targetText, say = null, what = "aligned" }) => {
      const redo = alignHead({ targetVersion, targetText });
      if (!redo.ok) return { ok: false, error: redo.error, next: redo.next };
      tipCommit = redo.moved.sha;
      tipTree = gitOk(root, ["rev-parse", `${tipCommit}^{tree}`]);
      takeover = { ...takeover, targetVersion, targetText };
      if (say) console.log(say(redo));
      let settle = null;
      try {
        settle = settleMergeRead({ gh, pr, headSha: redo.moved.sha });
        pr = settle.pr;
        const line = settleLine(settle);
        if (line) console.log(line);
      } catch (e) {
        return {
          ok: false,
          unread: true,
          error:
            `the branch was ${what} and pushed, but gh could not read the pull request back - ` +
            `${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`,
        };
      }
      // THE PLAN IS TAKEN WITHOUT ITS CONFLICT DETAIL HERE, and that is deliberate (queue row 1825): the paths a
      // conflict is over have to be read against the base AS IT NOW IS, and at this instant the base may have moved
      // since this clone's last fetch - a detail taken here named "no conflicting path ... that merge is clean" about
      // a branch that was really conflicting, which is the stale-read defect row 1737 fixed one layer up. The detail
      // is added where the decision is made, on the fresh read `conflictPathsNow` takes.
      plan = landPrPlan({ pr, base, method: opt.method, branch: branchName, headIsAncestor, headLanded, settle, baseRef, merges: headMerges() });
      return { ok: true, moved: redo.moved, where: redo.where };
    };

    // THE MOVED-BASE LOOP (queue row 1825), AND THE WHOLE OF IT. Align, ask the host, and while the answer is a
    // conflict over the files this landing writes - the base moved over the branch's number or its entry again -
    // align again onto the base as it now is and ask again. The number this landing will write is re-derived from the
    // FRESH base before each re-alignment (`versionFor`), so a number another landing spent in the window cannot be
    // the one this run announces; the number is written at the merge, so nothing here bumps twice. `conflictAttempt`
    // is the run's one count and `CONFLICT_ATTEMPTS` is its bound: when the last attempt is spent, the refusal is
    // `conflictRepair`'s own, naming the bound, both base shas and the remedy. A conflict over a path the alignment
    // does not rewrite is never retried - it returns here with `repair` set, and the caller refuses with its words.
    alignForConflict = ({ targetVersion, targetText, say = null }) => {
      let done = alignThenPlan({ targetVersion, targetText, say });
      while (done.ok && plan.action === "refuse" && (plan.code === "conflicting" || plan.code === "dirty")) {
        const read = conflictPathsNow();
        const repair = conflictRepair({
          pr: pr.number,
          code: plan.code === "dirty" ? "DIRTY" : "CONFLICTING",
          paths: read.ok ? read.paths : null,
          readError: read.ok ? null : read.why,
          attempt: conflictAttempt,
          maxAttempts: CONFLICT_ATTEMPTS,
          movedFrom: cutBaseNow(),
          movedTo: baseShaNow(),
          baseRef,
        });
        if (repair.action !== "realign") {
          // THE PLAN'S SENTENCE IS LEFT EXACTLY AS IT WAS, and the decision's own sentence is a second line: the
          // refusal a reader already knows keeps its wording (and the trail it ends on), and the fact git alone cannot
          // state - a real conflict, or the bound spent, with what moved and the remedy - is named beside it.
          plan = { ...plan, code: repair.code };
          return { ...done, repair };
        }
        conflictAttempt += 1;
        console.log(`land-pr: ${repair.why}`);
        const atVersion = readVersionAt(root, baseRef);
        const atText = readAt(root, baseRef, CHANGELOG_FILE);
        if (atVersion === null || atText === null) {
          return {
            ok: false,
            error: `${baseRef} carries no readable ${atVersion === null ? PACKAGE_FILE : CHANGELOG_FILE} to align the branch onto`,
          };
        }
        const again = versionFor({ targetVersion: atVersion, level: level.level, tags: tagRead.versions, blocked, baseRef });
        if (again.ok) takeover = { ...takeover, version: again.version };
        const before = tipCommit;
        done = alignThenPlan({
          targetVersion: atVersion,
          targetText: atText,
          say: (redo) =>
            `land-pr: the branch was re-aligned onto ${baseRef}'s ${atVersion} (${short(before)} -> ${short(redo.moved.sha)}, ` +
            `pushed to ${pr.head}), and the number this landing writes is ${takeover.version}`,
        });
      }
      return done;
    };
    if (alignNeed) {
      const first = alignForConflict({
        targetVersion: takeover.targetVersion,
        targetText: takeover.targetText,
        say: (redo) =>
          `land-pr: the branch's ${PACKAGE_FILE} version line and ${CHANGELOG_FILE} are taken from ${baseRef} ` +
          `(${takeover.targetVersion}), across ${redo.moved.commits} of its own commits; every other byte of its tip is unchanged ` +
          `(${short(redo.moved.before)} -> ${short(redo.moved.sha)} pushed to ${pr.head}, by the ${redo.where.route} route)`,
      });
      if (!first.ok) {
        console.error(
          `land-pr: refused - this branch's ${PACKAGE_FILE} version line and ${CHANGELOG_FILE} have to be taken from ${baseRef}, ` +
            `and the branch cannot be re-aligned from here - ${first.error}`,
        );
        console.error(`land-pr: ${first.next || realignNextMove({ prHead: pr.head, pr: pr.number, primary })}`);
        return 1;
      }
      if (plan.action === "refuse") {
        // A CONFLICT THAT SURVIVED THE LOOP IS REFUSED WITH ITS OWN WORDS (queue row 1825): the plan's sentence first,
        // then `conflictRepair`'s own - which paths, what moved, the attempts spent, the bound and the remedy.
        console.error(`land-pr: the branch was aligned and pushed, but the landing stopped - ${plan.why}`);
        if (first.repair && first.repair.why) console.error(`land-pr: ${first.repair.why}`);
        return 1;
      }
      // The target can move while the branch is being rewritten, and a branch aligned to a number main has left
      // behind is the conflict this row removes. Read the target again and align again, bounded: after three
      // moves the answer is a refusal that names them, never a merge into a conflict.
      for (let again = 0; again < 3; again += 1) {
        const now = readVersionAt(root, baseRef);
        const nowText = readAt(root, baseRef, CHANGELOG_FILE);
        if (now === takeover.targetVersion && nowText === takeover.targetText) break;
        // THE NUMBER IS RESOLVED AGAIN FOR THE MOVED BASE, and the pages follow it (queue row 1593): a re-alignment
        // to a new target resolves a new number, and leaving the page on the first one would make the page name a
        // release this landing no longer writes.
        const againNumber = versionFor({ targetVersion: now, level: level.level, tags: tagRead.versions, blocked, baseRef });
        if (againNumber.ok) takeover = { ...takeover, version: againNumber.version };
        const beforeAgain = tipCommit;
        // THE SAME SHARED STEP (queue row 1825): the second alignment's read waits on the named backoff and its answer
        // is planned for the head it wrote, so a conflict this alignment exposes is handled by the same loop - the
        // number was just re-derived from the moved base, and nothing here writes it.
        const redo = alignForConflict({
          targetVersion: now,
          targetText: nowText,
          say: (moved) =>
            `land-pr: ${baseRef} moved to ${now} while the branch was being aligned, so the branch was aligned again ` +
            `(${short(beforeAgain)} -> ${short(moved.moved.sha)}) and the number this landing writes is ${takeover.version}`,
        });
        if (!redo.ok) {
          console.error(
            `land-pr: refused - ${baseRef} moved to ${now} while the branch was being aligned, and the second alignment failed - ` +
              `${redo.error}; nothing was merged`,
          );
          console.error(`land-pr: ${redo.next || realignNextMove({ prHead: pr.head, pr: pr.number, primary })}`);
          return 1;
        }
        if (plan.action === "refuse") {
          console.error(`land-pr: the branch was aligned again onto ${baseRef}'s ${now}, but the landing stopped - ${plan.why}`);
          if (redo.repair && redo.repair.why) console.error(`land-pr: ${redo.repair.why}`);
          return 1;
        }
      }
      const finalTarget = readVersionAt(root, baseRef);
      if (finalTarget !== takeover.targetVersion) {
        console.error(
          `land-pr: refused - ${baseRef} moved three times while this branch was being aligned (now ${finalTarget}); nothing was merged, and the landing needs a quiet moment to write its version`,
        );
        return 1;
      }
    }
    const next = versionFor({ targetVersion: takeover.targetVersion, level: level.level, tags: tagRead.versions, blocked, baseRef });
    if (!next.ok) {
      console.error(`land-pr: refused - ${next.why}`);
      return 1;
    }
    takeover = { ...takeover, version: next.version, entries };
    // THE RECORD, written before the merge so a re-run does not have to guess what this landing owns: the level the
    // branch judged, the entry its copy of the file carried, and the target the number was taken from.
    const kept = writeRecord(stateDir, {
      schema: RECORD_SCHEMA,
      pr: pr.number,
      branch: pr.head,
      tip: tipCommit,
      level: level.level,
      cutVersion,
      targetVersion: takeover.targetVersion,
      version: takeover.version,
      entries,
      pages: pagePaths,
      status: "pending",
      at: new Date().toISOString(),
    }, repoId);
    if (!kept.ok) console.error(`land-pr: the landing's own record could not be kept - ${kept.error}; the landing continues, and a re-run will re-read the branch`);
    console.log(`land-pr: ${takeover.why}`);
    console.log(
      `land-pr: the landing carries ${takeover.version} at the ${level.level} the branch judged (${level.source}), and ` +
        `${entries.length ? `the branch's entry is placed at the top of ${CHANGELOG_FILE} under v${takeover.version}, on the branch, before the merge` : `the branch carries no changelog entry, so the number is written alone`}`,
    );
  }

  // The report-version gate (row 1573) already judged the pages this landing carries, above and before the branch's
  // files were taken from the target. What is left for the post-merge half is the field's write, which the version
  // step makes inside its own commit.

  // The alignment may have put a commit on top of the branch, so the range the fold reads is read again here: a
  // salvage commit that was the tip is no longer one once the branch has been rewritten.
  salvage = readSalvagePlan(root, baseRef, tipCommit);

  let mergedVia = null;
  // THE MERGE'S LINEAGE PROOF (queue row 1753), held where `finish()` can read it: it is set from the tree proof below,
  // and the final verdict refuses to be a landing when it failed, however green the steps beside it are.
  let carry = null;
  // THE SALVAGE FOLD. One commit of machine provenance must not land as its own commit: it is folded into the
  // commit that follows it, on the branch, before the merge. The routes that cannot fold here all squash instead,
  // which collapses the branch to one commit and keeps the subject off the base just the same: an explicit
  // --squash route already does that, a salvage commit with no successor (or a salvage merge) cannot be dropped,
  // and a landing run from a tree that is not the PR's branch cannot write and push the rewrite.
  const useSquash = () => {
    console.log(`land-pr: landing with --squash --admin instead, so the branch lands as one commit and no salvage subject reaches ${base}`);
    opt.method = "squash";
    plan = landPrPlan({ pr, base, method: opt.method, branch: branchName, headIsAncestor, headLanded, baseRef, merges: headMerges() });
  };
  if (salvage.folds.length || salvage.alone.length || salvage.merges.length) {
    if (pr.merged) {
      console.log(
        `land-pr: PR #${pr.number} is already MERGED, so a salvage commit it carried cannot be folded out of ${base} - the changelog's own filter keeps it out of the release`,
      );
    } else if (opt.method === "squash") {
      console.log(`land-pr: the squash route collapses the branch into one commit, so no salvage subject reaches ${base} - nothing to fold`);
    } else if (salvage.alone.length || salvage.merges.length) {
      const odd = salvage.alone.length ? salvage.alone[0] : salvage.merges[0];
      console.log(
        `land-pr: the salvage commit ${short(odd.sha)} ${salvage.alone.length ? "has nothing after it to be folded into" : "is a merge commit, so folding it would drop a parent"}`,
      );
      useSquash();
    } else if (!pr.head || branchName !== pr.head) {
      console.log(
        `land-pr: this tree is on ${branchName || "a detached HEAD"}, not ${pr.head || "the PR's branch"}, so the fold cannot be written and pushed from here`,
      );
      useSquash();
    } else {
      const folded = foldSalvage({ root, baseRef, tipCommit, branch: pr.head, remote, folds: salvage.folds });
      if (!folded.ok) {
        console.error(`land-pr: refused - the salvage commit could not be folded - ${folded.error}`);
        return 1;
      }
      console.log(`land-pr: folded ${foldSentence(salvage.folds)} (the tip's tree is unchanged at ${short(folded.tree)})`);
      console.log(`land-pr: the branch ${pr.head} was rewritten ${short(folded.before)} -> ${short(folded.sha)} and force-pushed to ${remote}`);
      // The head this run now lands is the folded tip - no re-read can be fresher, and the tree proof below reads
      // the tree that tip carries.
      tipCommit = folded.sha;
      tipTree = gitOk(root, ["rev-parse", `${tipCommit}^{tree}`]);
      try {
        pr = ghView(gh, String(pr.number));
      } catch (e) {
        console.error(
          `land-pr: the fold was pushed, but gh could not read the PR back - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}; nothing was merged`,
        );
        return 1;
      }
      plan = landPrPlan({ pr, base, method: opt.method, branch: branchName, headIsAncestor, headLanded, baseRef, merges: headMerges() });
      if (plan.action === "refuse") {
        console.error(`land-pr: the fold was pushed, but the landing stopped - ${plan.why}`);
        return 1;
      }
    }
  }

  if (plan.action === "merge") {
    // THE LANDING'S OWN TREE IS CUT BEFORE THE MERGE (bug 20, rows 1626 and 1632). The version write, the render, the
    // tag move and the check all need a clean checkout at the merged tip, and the primary's is not that checkout: one
    // run's dirty tracked file or an earlier abort's staged CHANGELOG.md used to refuse the landing outright. The tree
    // is cut HERE, before anything is merged, so a tree that cannot be cut is a refusal with nothing merged behind it
    // rather than a merge with no render left to run behind it.
    if (!landingTree) {
      landingTree = openLandingTree({ primary, remote, base, pr: pr.number });
      if (!landingTree.ok) {
        console.error(`land-pr: refused - ${landingTree.error}; nothing was merged, and the primary checkout is untouched`);
        return 1;
      }
      console.log(
        `land-pr: the post-merge half runs in a tree of the landing's own (${landingTree.dir}), cut at ${short(landingTree.sha)}, ` +
          `so no checkout of yours has to be clean for this to land`,
      );
    }
    // The phase a KILLED landing would be found in: the pre-flight is the ten to fifteen minutes of a landing with no
    // output, and it is where the bound that kills one fires. The record says so, so a leftover tree explains itself.
    setLandingPhase(landingTree, "preflight");
    if (landingLaneAtExit) landingLaneAtExit.touch("pre-flight");
    // THE LANDING RECEIPT'S PRE-FLIGHT (queue row 1576), and the only test run this landing pays for. It rebases the
    // branch onto current origin/main in a THROWAWAY worktree that is never pushed, runs the touched test files there
    // whole (bounded, counts printed), records the tested sha and tree, and discards the worktree. That content is
    // what main will contain, so a green there is a green at main - which is why the run happens BEFORE the merge and
    // never again after it, unless main moves underneath. A RED ONE STOPS THE LANDING (queue row 1601, bug #15): it
    // used to report only and let the merge through, and PR #1685 attempt 1 merged on a red whose branch no longer
    // rebased cleanly. Nothing about the merge is decided before the pre-flight's own verdict now. A PR that touched
    // no test file cuts no worktree here and starts no process.
    //
    // THE BASE IS RE-READ IMMEDIATELY BEFORE THE MERGE, AND A BASE THAT MOVED IS PROVED AGAIN (queue row 1598, bug
    // #13). The receipt answers "what content does main carry after this branch lands"; the merge then asks the host
    // to rebase onto whatever main IS. Those were two different questions asked about thirteen minutes apart, and on
    // PR #1678 attempt 1 the second one answered "Pull Request has merge conflicts" after a green pre-flight, because
    // main had moved inside the window; attempt 2 landed only because main stayed quiet. The reader's decision
    // (2026-12-29) is the re-align-and-re-prove below, never a merge on a proof taken elsewhere: about thirteen
    // minutes slower when the base moves, and the single pass it always was when it does not.
    //
    // ONE BOUNDED READ OF THE BASE. The fetch is what makes the answer a fact about the remote rather than about this
    // clone's last fetch - that staleness is the defect. `--no-fetch` is honoured, and the line says the read is the
    // local ref's. A read that fails answers null, and the verdict refuses rather than merging on an unknown base.
    const baseNow = () => {
      if (opt.fetch) {
        try {
          git(primary, ["fetch", "--prune", "--force", "--tags", remote, base]);
        } catch (e) {
          return { sha: null, why: `could not fetch ${remote} - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}` };
        }
      }
      const sha = gitOk(primary, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`]);
      return sha ? { sha, why: null } : { sha: null, why: `${baseRef} does not resolve in ${primary}` };
    };

    // THE RE-ALIGNMENT ONTO THE MOVED BASE, as the landing's own alignment step: the branch's version line, changelog
    // and pages are taken from the NEW base, so a base that moved OVER those files can no longer conflict with the
    // branch. What proves the content is the receipt that follows, because it rebases onto the base it reads. THE TREE
    // IT IS WRITTEN IN IS NOT ASSUMED (queue row 1720): `align` takes the route this run chose - this tree, the tree
    // that holds the head, or a scratch tree of the landing's own pushed by lease - so a head this run does not have
    // checked out is no longer a reason to strand a landing. Never a merge on a branch this run could not move.
    const realignForBase = () => {
      // THE SAME MOVED-BASE LOOP, ONE BASE LATER (queue row 1825). A re-alignment made for a base that moved during
      // the receipt ends in the same read and the same plan, so a base that moved AGAIN over the branch's own number
      // is the conflict the loop already knows how to close - and the number this landing writes is re-derived from
      // the fresh base on every pass. A conflict over a path the alignment does not rewrite stops here, refused with
      // its own sentence, and never merged on.
      for (;;) {
        const atVersion = readVersionAt(root, baseRef);
        const atText = readAt(root, baseRef, CHANGELOG_FILE);
        if (atVersion === null || atText === null) {
          return { ok: false, error: `${baseRef} carries no readable ${atVersion === null ? PACKAGE_FILE : CHANGELOG_FILE} to align the branch onto` };
        }
        const again = versionFor({ targetVersion: atVersion, level: level.level, tags: tagRead.versions, blocked, baseRef });
        if (again.ok) takeover = { ...takeover, version: again.version };
        const before = tipCommit;
        const done = alignForConflict({
          targetVersion: atVersion,
          targetText: atText,
          say: (moved) =>
            `land-pr: the branch was re-aligned onto ${baseRef}'s ${atVersion} (${short(before)} -> ${short(moved.moved.sha)}, ` +
            `pushed to ${pr.head}), and the number this landing writes is ${takeover.version}`,
        });
        if (!done.ok) return { ok: false, error: done.error, next: done.next };
        if (plan.action !== "refuse") return { ok: true };
        if (!(plan.code === "conflicting" || plan.code === "dirty")) return { ok: false, error: plan.why };
        const read = conflictPathsNow();
        const repair = conflictRepair({
          pr: pr.number,
          code: plan.code === "dirty" ? "DIRTY" : "CONFLICTING",
          paths: read.ok ? read.paths : null,
          readError: read.ok ? null : read.why,
          attempt: conflictAttempt,
          maxAttempts: CONFLICT_ATTEMPTS,
          movedFrom: cutBaseNow(),
          movedTo: baseShaNow(),
          baseRef,
        });
        if (repair.action !== "realign") {
          const refused = withConflictDetail(plan, { root, baseRef, tipCommit, read });
          return { ok: false, error: `${refused.why}; ${repair.why}` };
        }
        conflictAttempt += 1;
        console.log(`land-pr: ${repair.why}`);
      }
    };

    let provedBase = null;
    let mergedBase = null;
    for (let round = 0; ; round += 1) {
      // The base as fresh as this clone can make it BEFORE the receipt proves it: a receipt taken on a ref that is
      // already minutes stale is the same defect one layer down.
      const start = baseNow();
      if (!start.sha) console.log(`land-pr: ${start.why}; the receipt proves the ${baseRef} this clone already carries`);
      // A stand-in host (--gh-script) is handed to the receipt, so a fixture's landing proves its base against the
      // fixture's own origin instead of declining to prove anything: the pre-flight is a git read plus the tests, and
      // the only thing the stand-in supplies is the pull request's record.
      const preflight = landingReceiptStep({ repo: primary, remote, base, pr: pr.number, phase: "pre", fetch: false, gh: opt.gh ? gh : null, timeoutS: RECEIPT_FILE_BOUND_S, budgetS: RECEIPT_BUDGET_S });
      for (const line of preflight.lines) console.log(line);
      if (landingLaneAtExit) landingLaneAtExit.touch(`pre-flight proved${round ? ` (re-alignment ${round})` : ""}`);
      // A RED PRE-FLIGHT REFUSES THE MERGE HERE, BEFORE THE BASE IS READ AGAIN (queue row 1601, bug #15). The
      // receipt is the proof of the content main would carry; a red one - the branch that no longer rebases cleanly,
      // a touched test that failed, a receipt that could not be produced at all - is an unconditional refusal.
      // PR #1685 attempt 1 merged on one because the re-read below saw a quiet base: the receipt had already read
      // the base the merge landed on, so the comparison came out equal and the red never got a vote. It does now,
      // and nothing the re-read says can overturn it.
      const redPreflight = preflightVerdict({ ok: preflight.ok, receipt: preflight.receipt, error: preflight.error, path: preflight.path });
      if (redPreflight.action === "refuse") {
        console.error(`land-pr: ${redPreflight.why}`);
        return 1;
      }
      // WHAT THE RECEIPT PROVED: its own `base_commit`, which is the base it rebased onto. A receipt that could not be
      // produced names none, and then the base read before it is the best this run has - and it is still compared,
      // because a base that moved during the window is exactly what must not be merged on.
      provedBase = (preflight.receipt && preflight.receipt.base_commit) || start.sha || null;
      // IMMEDIATELY BEFORE THE MERGE, the base is read AGAIN. Nothing but another landing can move it after this read,
      // and a merge that loses that race is the host's own conflict, reported by the merge itself.
      const at = baseNow();
      const verdict = baseRereadVerdict({ provedBase, currentBase: at.sha, round, maxRounds: BASE_REREAD_ROUNDS, baseRef });
      if (verdict.why) {
        if (verdict.action === "refuse") console.error(`land-pr: ${verdict.why}`);
        else console.log(`land-pr: ${verdict.why}`);
      }
      if (verdict.action === "merge") {
        mergedBase = at.sha;
        break;
      }
      if (verdict.action === "refuse") return 1;
      const realigned = realignForBase();
      if (!realigned.ok) {
        console.error(
          `land-pr: refused - ${baseRef} moved to ${short(at.sha)} while the receipt was being proved, and the branch could not be re-aligned onto it - ${realigned.error}; nothing was merged`,
        );
        console.error(`land-pr: ${realigned.next || realignNextMove({ prHead: pr.head, pr: pr.number, primary })}`);
        return 1;
      }
    }
    // The merge's own base, printed BEFORE the merge so the fact is in the record even when the host refuses it.
    console.log(
      `land-pr: the merge is on ${baseRef} at ${short(mergedBase)}${provedBase ? `, the base the receipt proved (${short(provedBase)})` : ""}`,
    );
    if (landingLaneAtExit) landingLaneAtExit.touch("merge");
    // WHAT THE BASE DID, READ ONLY WHEN A REFUSAL TALKS ABOUT IT (queue row 1855). `mergedBase` is the sha this merge
    // was asked on; if the host's answer names the base and that sha is still the base, the answer is the host's own
    // and not this repository's state. One fetch plus one rev-parse, on a path that is already stopping.
    const sayBaseMove = (said) => {
      if (!baseMoveClaimed(said)) return null;
      const claim = baseMoveClaim({ said, askedBase: mergedBase, currentBase: baseNow().sha, baseRef });
      if (claim.why) console.log(`land-pr: ${claim.why}`);
      return claim;
    };
    if (opt.method === "squash") {
      // The route the landing prompt names. A squash has no refused-then-fallback shape: it is the mode the reader
      // asked for, so a refusal is reported as a refusal and nothing is retried behind their back.
      try {
        gh(["pr", "merge", String(pr.number), "--squash", "--admin"]);
        mergedVia = "squash";
      } catch (e) {
        const said = String((e.stderr || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error");
        sayBaseMove(said);
        console.error(`land-pr: the squash merge was refused - ${said}`);
        console.error("land-pr: nothing was fast-forwarded and nothing was rendered; the tip is unchanged and the render is still owed.");
        return 1;
      }
    } else {
      try {
        gh(["pr", "merge", String(pr.number), "--rebase", "--admin"]);
        mergedVia = "rebase";
      } catch (e) {
        const said = String((e.stderr || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error");
        sayBaseMove(said);
        if (!rebaseRefused(said)) {
          console.error(`land-pr: the merge was refused - ${said}`);
          console.error("land-pr: nothing was fast-forwarded and nothing was rendered; the tip is unchanged and the render is still owed.");
          return 1;
        }
        console.log(`land-pr: GitHub refused the rebase merge - ${said}`);
        // A merge that took anyway (a racing landing, or an error after the merge) reads MERGED here, and a squash
        // would then be refused as already merged. Ask before falling back.
        let now = null;
        try {
          now = ghView(gh, String(pr.number));
        } catch {
          now = null;
        }
        if (now && now.merged) {
          mergedVia = "rebase";
        } else {
          console.log(
            "land-pr: falling back to --squash --admin - GitHub squashes the branch into one commit, and the merged tree is proved against the branch tip below",
          );
          try {
            gh(["pr", "merge", String(pr.number), "--squash", "--admin"]);
            mergedVia = "squash";
          } catch (e2) {
            console.error(`land-pr: the squash merge was refused too - ${String((e2.stderr || e2.message || "").trim().split("\n").slice(-2).join(" ") || "unknown error")}`);
            console.error("land-pr: nothing was fast-forwarded and nothing was rendered; the tip is unchanged and the render is still owed.");
            return 1;
          }
        }
      }
    }
    // THE READ-BACK IS PART OF THE GATE, NOT A REPORT ABOUT IT (queue row 1839). The merge cannot be undone, and every
    // step after this one - the version, the render, the tag, the check - needs the merge commit only this read can
    // name. One attempt with no wait made a host that was a second late (or dropped one response) look like a landing
    // with a broken tail: the merge announcement was already printed, and the run ended before the version write with
    // nothing saying which phase had stopped. It now reads `READBACK_ATTEMPTS` times `READBACK_WAIT_MS` apart, and a
    // run that cannot get MERGED WITH A MERGE COMMIT on the last read says so as a FAILED step, names the reason, and
    // reports the version write it could not reach as a step still owed, with the stale file and the number it should
    // carry. The receipt of that run does not read GREEN, and the exit code is 1.
    const back = readBackMerged({ read: () => ghView(gh, String(pr.number)) });
    if (!back.ok) {
      const stale = versionStaleAfterMerge({ root: primary, base, baseRef, remote, owed: (takeover && takeover.version) || null, level: level.level, fetch: opt.fetch });
      const readBackStep = {
        name: READBACK_STEP,
        done: false,
        said:
          `gh could not read PR #${pr.number} back as MERGED - ${back.attempts} read${back.attempts === 1 ? "" : "s"} ` +
          `${(Number(back.waitMs || 0) / 1000).toFixed(1)} s apart, the last one said ${back.why}`,
        left: `read the pull request with gh pr view ${pr.number} to see what the host makes of the merge, then run npm run land:pr again; nothing below this step ran`,
      };
      // THE STEP THE FAILED READ TOOK WITH IT. It is in the record by name, because a landing that stopped here owes it
      // and a reader must not have to infer that from the order of the lines above.
      const versionStep = {
        name: VERSION_STEP,
        done: false,
        said: "it never ran, because the pull request could not be read back after the merge",
        left: stale.left,
      };
      console.error(stepLine(readBackStep));
      console.error(stepLine(versionStep));
      console.error(`land-pr: ${stale.line}`);
      console.error(
        `land-pr: the post-merge receipt is NOT GREEN - ${READBACK_STEP} failed, so ${back.attempts} reads ${(Number(back.waitMs || 0) / 1000).toFixed(1)} s apart ` +
          "could not confirm the merge, and the steps that finish it never ran",
      );
      console.error(landingVerdict({ number: pr.number, mergeCommit: null, via: mergedVia, steps: [readBackStep, versionStep], carry: null, merged: mergedVia !== null }).line);
      return 1;
    }
    const recovered = readBackLine(back);
    if (recovered) console.log(recovered);
    pr = back.pr;
  }

  // ---------- the merge is the answer, and it is printed first ----------
  //
  // The merge cannot be undone, so the answer cannot be one word decided by the LAST command that ran. It is: the
  // merge, with its commit, the moment the PR reads MERGED; then one line per step that finishes the landing, each
  // judged by the state it leaves; then a verdict naming only what is really left. That is the difference between a
  // reader who knows the landing is good and two workers who each had to reason past a "failed" that was untrue.
  const mergeCommit = pr.mergeCommit || null;
  landedMerge = mergeCommit;
  // Past the merge the record says so: a tree left behind by a kill from here on belongs to a landing whose merge
  // cannot be undone, and a reader needs to know that before anything else about the leftover.
  setLandingPhase(landingTree, "after");
  if (landingLaneAtExit) landingLaneAtExit.touch("post-merge");
  // A MERGE IS ANNOUNCED ONLY WHEN THIS RUN MADE ONE (queue row 1753). A pull request that was already MERGED before
  // the call prints its own line instead: the same words for both shapes is what let a run that merged nothing read as
  // a landing, and the reader has to be able to tell them apart from the first line after the merge block.
  if (mergedVia) {
    console.log(
      `land-pr: merged - PR #${pr.number} is MERGED${mergeCommit ? ` at ${short(mergeCommit)} (merge commit ${mergeCommit})` : ""}${mergedVia === "squash" ? " via squash" : ""}`,
    );
  } else {
    console.log(
      `land-pr: no merge is made by this run - PR #${pr.number} was already MERGED${mergeCommit ? ` at ${short(mergeCommit)}` : ""} before this call; only the steps this landing still owes run below`,
    );
  }

  // The landing's own record. `finish()` is the only place the exit code is decided: 0 when every step's state is in
  // place, 1 when one is not, and never 1 for a merge that happened and a step that completed.
  const steps = [];
  const finish = () => {
    const verdict = landingVerdict({ number: pr.number, mergeCommit, via: mergedVia, steps, carry, merged: mergedVia !== null });
    if (verdict.ok) console.log(verdict.line);
    else console.error(verdict.line);
    return verdict.ok ? 0 : 1;
  };
  const stopAt = (step) => {
    steps.push(step);
    console.error(stepLine(step));
    return finish();
  };

  // 1. THE FETCH. The merged commit has to be here before the proof, the landing tree, the render or the anchor can
  //    read it, so a fetch that fails leaves nothing knowable - and says that as its own step, after the merge.
  const fetched = runStep(
    { name: "the fetch of the merged tip", left: "check that the remote answers, then run npm run land:pr again; nothing below this step ran" },
    () => git(primary, ["fetch", "--prune", "--force", "--tags", remote, base]),
  );
  if (!fetched.done) return stopAt(fetched);

  // The proof that the merge carried the branch whole, made BEFORE anything in the landing tree moves. A rebase or a
  // squash re-creates the branch's content on a new commit, so tree equality is the only surviving evidence: the merged
  // tree is compared with the branch tip's, and with the tree of a merge between the base and that tip. A PROOF THAT
  // FAILS ONLY ON CHANGELOG.md is not a stopped landing: the render below rewrites that file from the merged
  // history, so the run carries on and repairs it. The tag move and the render are the steps that finish a landing,
  // and a single repairable file must not be able to strand them.
  const mergedTree = mergeCommit ? gitOk(primary, ["rev-parse", `${mergeCommit}^{tree}`]) : null;
  if (!tipCommit) {
    // A re-run for a PR merged by an earlier run has no branch commit to compare (a squash does not bring one, and
    // the head branch may be gone). Say that plainly: the tag and the render are still owed. A FRESH merge with no
    // tip is a landing nothing can vouch for, and is refused.
    if (plan.action === "merge") {
      return stopAt({
        name: "the tree proof",
        done: false,
        said: `the branch tip is not in this clone, so the merge at ${short(mergeCommit)} cannot be proved against it`,
        left: `inspect the merge at ${short(mergeCommit)} and run npm run land:pr again from the PR's own tree; nothing was fast-forwarded or rendered`,
      });
    }
    console.error(
      `land-pr: the PR head ${pr.headCommit ? short(pr.headCommit) : "(gh reported no sha)"} is not in this clone, so the merged tree cannot be proved against the branch tip - PR #${pr.number} reads MERGED at ${short(mergeCommit)}; the tag and the render still run`,
    );
  } else {
    const firstParent = mergeCommit ? gitOk(primary, ["rev-parse", `${mergeCommit}^1`]) : null;
    const expectedTree = firstParent ? gitOk(primary, ["merge-tree", "--write-tree", firstParent, tipCommit]) : null;
    const proof = verifyMergedTree({ mergedTree, tipTree, expectedTree, tipCommit, mergedCommit: mergeCommit, base: baseRef });
    const differs = proof.ok
      ? []
      : (gitOk(primary, ["diff", "--name-status", tipCommit, mergeCommit]) || "").split("\n").filter(Boolean);
    // WHAT THE TREE PROOF PROVED, kept as two locals so the lineage proof below QUOTES it instead of re-wording it: a
    // second spelling of "the merge carried the branch" is how two gates end up disagreeing. `treeFailure` is the
    // proof's own finding when it failed - evidence printed above, and the substance of the lineage sentence below.
    let treeCarried = false;
    let treeWhy = proof.why;
    let treeFailure = null;
    if (proof.ok) {
      treeCarried = true;
      console.log(`land-pr: ${proof.why}`);
    } else if (landingOwnedDelta(differs)) {
      // THE DELTA A MOVED BASE LEAVES IS THE ONE THIS LANDING REWRITES (queue row 1593). Both paths named here are
      // written from the merged history by the version step and the render below, so stopping on them is what left
      // PR #1664's announced number unwritten. The run continues, and says which files the base moved under it and
      // which steps correct them - so a reader can tell this from a green proof that nothing was checked.
      treeCarried = true;
      treeWhy =
        `the merged tree ${short(mergedTree)} differs from the branch tip ${short(tipCommit)} only in the files this landing writes ` +
        `(${differs.map(plainDash).join("; ")}), which the version step and the render rewrite from the merged history`;
      console.log(
        `land-pr: the merged tree ${short(mergedTree)} differs from the branch tip ${short(tipCommit)} only in the files this landing writes ` +
          `(${differs.map(plainDash).join("; ")}), because ${baseRef} moved after the branch was aligned; the version step and the render ` +
          `rewrite them from the merged history, so the number and the tag still run`,
      );
    } else {
      // BUG #9 (queue row 1596): THE BASE THAT PRODUCED THE MERGE IS RESOLVED, NOT ASSUMED. `mergeCommit^1` is the
      // base only when the branch collapsed to one commit; on a longer branch it is the previous replayed commit, and
      // the merge of it and the tip double-counts the branch's earlier work, so a merge GitHub made reads as dropped.
      // The resolver asks every candidate base for the tree of a merge with the tip, then compares the branch's own
      // delta path by path; a path the merge really dropped still stops the landing here, by name.
      const resolved = resolveMovedBase({ root: primary, baseRef, tipCommit, mergedCommit: mergeCommit, mergedTree });
      if (resolved.ok) {
        treeCarried = true;
        treeWhy = resolved.why;
        console.log(`land-pr: ${resolved.why}`);
      } else {
        // The tree comparison's own sentence is kept beside the resolved one: the first says what was compared, the
        // second names the path the merge lost, and a reader needs both to tell a moved base from a dropped file.
        // They are EVIDENCE now, not the verdict: the verdict is the lineage sentence below, which names the remedy.
        treeFailure = resolved.why || proof.why;
        console.error(`land-pr: ${proof.why}`);
        if (resolved.why && resolved.why !== proof.why) console.error(`land-pr: ${resolved.why}`);
        for (const line of differs.slice(0, 5)) console.error(`  differs: ${line}`);
      }
    }
    // 1b. THE LINEAGE PROOF (queue row 1753): does the commit that landed CONTAIN this branch? git answers the
    //     ancestry half - the merge commit must contain the local tip - and a rebase or a squash, which re-creates the
    //     commits, is carried by the tree proof above instead. When NEITHER carries it, this is the sentence: the row's
    //     own, with the remedy in it, and never a "merged, one step left" that reads as a landing with a chore.
    carry = mergeCarriesBranch({
      tipCommit,
      mergedCommit: mergeCommit,
      branch: branchName || pr.head,
      ancestor: isAncestor(primary, tipCommit, mergeCommit),
      treeCarried,
      treeWhy,
      treeFailure,
      base: baseRef,
    });
    if (!carry.ok) {
      return stopAt({
        name: CARRY_STEP,
        done: false,
        said: carry.why,
        left: `push ${branchName || pr.head || "this branch"} and open a new PR; nothing was fast-forwarded or rendered`,
      });
    }
    console.log(`land-pr: ${carry.why}`);
  }

  // 2. THE LANDING'S OWN TREE (bug 20, rows 1626 and 1632). Everything below - the version write, the render, the tag
  //    move and the check - stages, commits and reads a working tree, so it runs HERE and not in the primary checkout:
  //    one run's dirty tracked file or an earlier abort's staged CHANGELOG.md must not refuse a landing, and a landing
  //    must not leave either behind. The tree was cut before the merge on the landing path; a re-run for an already
  //    merged pull request cuts it now. It is brought to the base again, because the merge - and anything that landed
  //    beside it - moved the base.
  if (!landingTree) {
    landingTree = openLandingTree({ primary, remote, base, pr: pr.number });
    if (!landingTree.ok) {
      return stopAt({
        name: LANDING_TREE_STEP,
        done: false,
        said: landingTree.error,
        left: `run npm run land:pr again from a host with room for a scratch clone; the merge at ${short(mergeCommit)} is not undone, and the version, the render and the tag are owed`,
      });
    }
  }
  const brought = refreshLandingTree(landingTree);
  if (!brought.ok) {
    return stopAt({
      name: LANDING_TREE_STEP,
      done: false,
      said: brought.error,
      left: `run npm run land:pr again; the merge at ${short(mergeCommit)} is not undone, and the version, the render and the tag are owed`,
    });
  }
  const work = landingTree.dir;
  console.log(
    `land-pr: the post-merge half runs in a tree of the landing's own at ${short(brought.sha)} (${work}), ` +
      `so the primary checkout's working tree is not part of this landing`,
  );
  if (mergeCommit && brought.sha !== mergeCommit) {
    console.log(
      `land-pr: note - ${baseRef} is at ${short(brought.sha)}, past the merge commit ${short(mergeCommit)}; ` +
        `the render is made at the tip, which names every release that landed before it`,
    );
  }

  // 3b. THE VERSION AND THE CHANGELOG ENTRY (queue row 1577), written HERE and not beside the record: the render
  //     and the tag move below both read the version this step writes, so it has to come first. It is one more
  //     entry in the landing's own list of judged steps, and its DONE is the state it leaves - the target declares
  //     the number, the file carries the entry, and the tag anchors the commit that declares it - never the exit
  //     code of a command. A step that cannot place the entry fails by name, with the file and the reason: a
  //     CHANGELOG that has lost one must never be what this run lands.
  // 3b. THE VERSION AND THE CHANGELOG ENTRY (queue row 1577), written HERE and not beside the record: the render
  //     and the tag move below both read the version this step writes, so it has to come first. It is one more
  //     entry in the landing's own list of judged steps, and its DONE is the state it leaves - the target declares
  //     the number, the file carries the entry, and the tag anchors the commit that declares it - never the exit
  //     code of a command. A step that cannot place the entry fails by name, with the file and the reason: a
  //     CHANGELOG that has lost one must never be what this run lands.
  const VERSION_LEFT = `settle the number in ${PACKAGE_FILE} (node tools/version.mjs apply patch|minor|major), push it, then run npm run land:pr again`;
  const versionStep = (() => {
    try {
      // ONE read of the local tags for this step, not one per number it tries: the question "did this number's tag
      // reach the base" is asked up to 64 times by versionFor's guard, and a release is a tag the base carries.
      const read = takeoverStep({
        // THE WRITE RUNS IN THE LANDING'S OWN TREE (bug 20): the number, the entry and the page field are staged and
        // committed there, and pushed from there, so no checkout of the reader's has to be clean - and none of them is
        // left staged by an abort. The tag map it judges against is the PRIMARY's, which is where every fetch lands.
        root: work,
        baseRef,
        remote,
        record: readRecord(stateDir, pr.number, repoId),
        level: level.level,
        stateDir,
        repo: repoId,
        pages: pagePaths,
        tags: tagRead.versions,
        // THE NUMBER IS RESOLVED AGAINST WHAT THE BASE CARRIES NOW, not against the tags this run read before the
        // merge (queue row 1593): another landing merged between this branch's alignment and its merge, and a number
        // whose tag reached the base since is a release this landing may not claim.
        blocked: (version) => releasedAt(primary, baseRef, version),
      });
      for (const note of read.notes || []) console.log(`land-pr: ${note}`);
      return {
        name: VERSION_STEP,
        done: Boolean(read.done),
        did: read.why || null,
        said: read.said || null,
        left: read.done ? null : read.left || VERSION_LEFT,
        version: read.version || null,
        commit: read.commit || null,
        tip: read.tip || read.commit || null,
      };
    } catch (e) {
      return { name: VERSION_STEP, done: false, said: failureLine(e), left: VERSION_LEFT };
    }
  })();
  steps.push(versionStep);
  console.log(stepLine(versionStep));

  // 3c. THE LANDING-VERSION FIELD, WRITTEN AND THEN CONFIRMED (row 1694). The version step's own write stamps the
  //     pages the landing carried with the number it writes; this reading says whether it took, asked of the same two
  //     facts the check asks - the release whose tag carries the page, else this landing's number. It writes nothing:
  //     a page that already names another release is that release's, and re-labelling it here would be the defect.
  //     A page the write could not reach is named with the one command that repairs it, before the run ends.
  if (pagePaths.length && versionStep.done && versionStep.version) {
    const confirmed = confirmLandingVersions({ root: work, version: versionStep.version, base: baseRef, pages: pagePaths });
    if (confirmed.ok) {
      console.log(
        `land-pr: the landing-version field is confirmed on ${confirmed.confirmed.length} page${confirmed.confirmed.length === 1 ? "" : "s"} ` +
          `(${confirmed.confirmed.map((p) => p.path).join(", ")}): each names ${versionStep.version}, the release this landing writes`,
      );
    } else {
      for (const p of confirmed.wrong) {
        console.log(
          `land-pr: the landing-version field is NOT confirmed on ${p.path} - it claims ${p.claimed || "nothing"}, and the number the release ` +
            `that carries it names is ${p.real}${p.tag ? ` (${p.tag})` : ""}; node tools/report-landing-version.mjs --repair rewrites it`,
        );
      }
      for (const p of confirmed.missing) console.log(`land-pr: the landing-version field cannot be confirmed - ${p} is not in the landing's tree`);
    }
  }

  // 4. THE CHANGELOG RENDER, its own step, in the order that makes its result knowable. tools/land.mjs is the whole
  //    of it (the incremental path, the one-file commit, the docs-only push, its own re-render proof) and it runs in
  //    THE LANDING'S OWN TREE at the merged tip - the same tools, the same commit, a checkout whose index nobody else
  //    writes. Its exit code is not the step's result: a renderer that committed, pushed and then failed over the
  //    anchor has still rendered the file, and `readRenderState` reads that from the tree. This step runs BEFORE the
  //    tag move because land.mjs moves the tag inside its own render: the explicit move below cannot then be racing a
  //    step that runs after it.
  const renderLeft = `run npm run land:pr again - it renders in a tree of its own at the merged tip, so no checkout has to be clean for it`;
  const rendered = runStep({ name: RENDER_STEP, left: renderLeft }, () =>
    run(process.execPath, [path.join(work, "tools", "land.mjs"), "--no-fetch", "--base", base, "--remote", remote], { cwd: work, timeout: 600000 }),
  );
  const renderOut = rendered.done ? rendered.value : "";
  if (renderOut) for (const line of String(renderOut || "").split("\n").filter(Boolean)) console.log(`  ${line}`);
  // THE VERSION STEP'S OWN COMMIT IS WHERE THE RENDER STARTED. Without this, a run whose entry commit is the tip
  // reads its own commit as the render's, and answers "it committed <the entry commit>" - a sentence that sends a
  // reader looking for a render that never happened. The tip the render began at is the comparandum.
  const renderStart = versionStep.done && versionStep.tip ? versionStep.tip : mergeCommit;
  const renderRead = readRenderState({ tree: work, baseRef, mergeCommit: renderStart, output: rendered.done ? renderOut : rendered.output });
  const renderStep = {
    name: RENDER_STEP,
    done: renderRead.done,
    did: renderRead.done ? renderRead.why : null,
    said: rendered.done ? null : rendered.said,
    left: renderRead.done ? null : renderLeft,
    count: renderRead.count == null ? null : renderRead.count,
  };
  steps.push(renderStep);
  console.log(stepLine(renderStep));

  // 5. THE RELEASE TAG MOVE, its own step. A rebase merge re-creates the branch's bump commit, so the tag
  //    `version.mjs apply` put on the branch names a sha the base does not have - which is how v1.66.6 was left on
  //    e0a2875 while main carried d11bb9bf. tools/land.mjs runs the same move inside its render, so this step
  //    normally CONFIRMS the anchor and repairs it when that move failed; reading origin is what makes the outcome
  //    knowable, and the command's own answer is not consulted for it.
  const tagLeft = `re-point the tag with node tools/release-tag.mjs --ref ${baseRef} (it force-moves it where the base moved), then run npm run land:pr again`;
  const tagRun = runStep({ name: TAG_STEP, left: tagLeft }, () => moveReleaseTag({ root: work, ref: "HEAD", remote, push: true }));
  if (tagRun.done) for (const line of tagRun.value.notes) console.log(`land-pr: ${line}`);
  const anchorRead =
    tagRun.done && tagRun.value.ok
      ? {
          done: true,
          version: tagRun.value.version,
          commit: tagRun.value.commit,
          why: `v${tagRun.value.version} is an annotated tag at ${short(tagRun.value.commit)} on ${remote}, the commit that first declared it`,
        }
      : readTagState({ tree: work, remote });
  const tagStep = {
    name: TAG_STEP,
    done: anchorRead.done,
    did: anchorRead.done ? anchorRead.why : null,
    said: tagRun.done ? (tagRun.value.ok ? null : tagRun.value.error) : tagRun.said,
    left: anchorRead.done ? null : tagLeft,
    version: anchorRead.version || null,
    commit: anchorRead.commit || null,
  };
  steps.push(tagStep);
  console.log(stepLine(tagStep));

  // 6. THE CHECK, in the check's own words, at the tree that was just pushed. Its refusal is THIS step's outcome and
  //    nothing else's: the merge, the render and the anchor above are not undone because a release some other branch
  //    left stranded is still stranded, and the line says which of the three it is about.
  const checkLeft = `settle what the check names (node tools/release-tag.mjs --ref ${baseRef} re-points a tag the base moved; a tag of another branch's claim is deleted and the branch named), then run npm run land:pr again`;
  const checked = runStep({ name: CHECK_STEP, left: checkLeft }, () =>
    run(process.execPath, [path.join(work, "tools", "changelog.mjs"), "--check"], { cwd: work, timeout: 600000 }),
  );
  const checkOut = checked.done ? checked.value : "";
  if (checkOut) for (const line of String(checkOut || "").split("\n").filter(Boolean)) console.log(`  ${line}`);
  const count = releaseCount(checkOut) ?? (renderStep.count == null ? null : renderStep.count);
  const checkStep = {
    name: CHECK_STEP,
    done: checked.done,
    did: checked.done ? `CHANGELOG.md is current${count == null ? "" : ` - ${count} releases`}` : null,
    said: checked.done ? null : changelogLine(checked.output) || checked.said,
    left: checked.done ? null : checkLeft,
    count,
  };
  steps.push(checkStep);
  console.log(stepLine(checkStep));

  // 7. THE LANDING RECEIPT'S POST-MERGE PROOF (queue row 1576), and the last thing this run does. The expensive half
  //    already ran BEFORE the merge (the pre-flight above: one test run, on a throwaway rebase of the branch onto
  //    main), so this half is cheap and starts no test process: the merge is re-read, every touched file's blob at
  //    origin/main is compared with the TESTED commit's, and the touched pages under docs/reports are judged by
  //    tools/report-landing-version.mjs's own rule. The pre-flight's counts are reused unless the merge does not carry
  //    the tested tree (main moved underneath), in which case the touched tests run again at main and the receipt
  //    says so - the one re-run the cost model allows.
  //
  //    IT REPORTS AND NEVER DECIDES THIS RUN. The merge cannot be undone, so a red receipt must not turn a landed
  //    landing into a failed command: the exit code below is the landing's, decided by `finish()` from the merge, the
  //    landing tree, the version, the render, the tag and the check. What acts on the receipt is the QUEUE: `state: "done"`
  //    on a row that names a PR is refused without a green post-merge receipt, and the refusal prints the command.
  //
  //    RECOMMENDATION 2 (the version/changelog takeover) ADDS ITS STEP DIRECTLY BELOW THIS BLOCK, as one more entry
  //    in `steps` before `finish()`: the landing record is already a list of judged steps, and that step belongs in
  //    the same list rather than beside it.
  //
  //    A STAND-IN HOST IS NOT A LANDING. `--gh-script` drives a merge through a test's own script, so there is no
  //    remote whose main could be compared and no receipt to write: the run says that rather than asking gh about a
  //    pull request that only exists in a fixture.
  //
  //    THE BASE IS READ AGAIN FIRST, because the landing's own commits were pushed from the landing tree (bug 20) and
  //    the receipt compares what origin/main carries. A read that fails is said in one line, and the receipt then
  //    reports on the base this clone already carries.
  if (!opt.gh) {
    try {
      git(primary, ["fetch", "--prune", "--force", "--tags", remote, base]);
    } catch (e) {
      console.log(`land-pr: the base could not be fetched again before the receipt - ${oneLine(e)}; the receipt reads the base this clone already carries`);
    }
  }
  const receipt = opt.gh
    ? { lines: ["landing-receipt: not produced - this run landed through a stand-in gh (--gh-script), so there is no origin/main to verify against"] }
    : landingReceiptStep({ repo: primary, remote, base, pr: pr.number, phase: "post", fetch: false, timeoutS: RECEIPT_FILE_BOUND_S, budgetS: RECEIPT_BUDGET_S });
  for (const line of receipt.lines) console.log(line);

  // 8. THE PRIMARY CHECKOUT IS OFFERED THE LANDING, AND THE LANDING NEVER NEEDED IT (bug 20, rows 1626 and 1632). The
  //    landing is complete on the remote by now: this is a courtesy to the checkout, offered only when it is on the
  //    base with nothing of its own in the way, and its answer - a refusal, a dirty tree, another branch - is a note
  //    about the checkout rather than an owed step of the landing. That is the whole of the change: a manager clearing
  //    a stale index entry is housekeeping, never the thing that unblocks a release.
  const fresh = trackedChanges(primary);
  const nowBranch = gitOk(primary, ["symbolic-ref", "--short", "-q", "HEAD"]);
  const nowAhead = remoteKnown ? Number(gitOk(primary, ["rev-list", "--count", `${baseRef}..HEAD`]) || 0) : 0;
  if (nowBranch !== base || fresh.count > 0 || nowAhead > 0) {
    const read = primaryStanding({ primary, branch: nowBranch, base, tracked: fresh.count, dirtyLines: fresh.lines, ahead: nowAhead, localOnly: nowAhead > 0 ? localOnlyCommits(primary, baseRef) : [] });
    console.log(`land-pr: ${primary} was left alone - ${read.why}; the landing is complete at ${short(brought.sha)}, and no checkout of yours was a reason to refuse it`);
  } else {
    // git's own merge is the one thing in this run that may rewrite the primary's index, so the guard stops expecting
    // the bytes it found from here.
    guard.movedByThisRun();
    const ff = fastForwardPrimary({ primary, base, baseRef, remote, branch: nowBranch });
    if (ff.moved) console.log(`land-pr: ${primary} fast-forwarded ${short(ff.before)} -> ${short(ff.after)}`);
    else if (ff.at && ff.at === ff.before) console.log(`land-pr: ${primary} already carries the landing at ${short(ff.before)}`);
    else console.log(`land-pr: ${primary} was not fast-forwarded - ${ff.why}; the landing is complete at ${short(brought.sha)}, and the checkout being behind it is never a reason to refuse a landing`);
  }

  // THE TREE IS REMOVED AND THE INDEX IS PROVED UNTOUCHED, on this path and - through the exit hook - on every other,
  // including a crash: the next landing cannot be blocked by this one.
  landingTree.remove();
  const settled = guard.settle();
  if (settled.restored) console.log(`land-pr: ${settled.why}; the next landing cannot be blocked by this one`);
  else if (settled.drifted) console.log(`land-pr: ${settled.why}`);

  // THE LANE IS RELEASED BEFORE THE VERDICT (queue row 1768): the merge, the tag and the render are done, so the next
  // landing may start - and the line that says so is printed where a reader looks for it, not after the last word.
  if (landingLaneAtExit) {
    const freed = landingLaneAtExit.release();
    if (!freed.ok) console.error(`land-pr: ${freed.why}`);
    landingLaneAtExit = null;
  }

  return finish();
}

// The entry-point test, made honest on Windows. It used to be `path.resolve(process.argv[1]) ===
// fileURLToPath(import.meta.url)`: a STRING compare, so a run started by a path spelled with another case (or
// through a link) matched nothing, executed none of this file, printed nothing and exited 0 - a landing that
// cannot be told from a successful no-op, which is the silence row 1082 was filed over. The two paths are now
// compared as REAL paths, case-insensitively where the filesystem is, so "this file was started" is answered by
// identity rather than by spelling. Exported so the test pins that a differently-spelled path still runs the tool.
export function invokedAsScript(argv1 = process.argv[1]) {
  if (!argv1) return false;
  const real = (p) => {
    let at = p;
    try {
      at = realpathSync.native(p);
    } catch {
      // A path that is not on disk cannot be this file; the path as given keeps the answer about identity.
    }
    return process.platform === "win32" ? at.toLowerCase() : at;
  };
  return real(path.resolve(argv1)) === real(fileURLToPath(import.meta.url));
}

if (invokedAsScript()) {
  // THE EXIT HOOK (bug 20, requirement 3): whatever brought this run to an end - a refusal, a step that failed, a crash
  // before the merge - the landing tree is removed and the primary checkout's index is proved to be the index this run
  // found. It is what makes "an abort leaves the index exactly as it found it" true of the CRASH path too, not only of
  // the paths that reach a `return`.
  process.on("exit", () => {
    try {
      settleTheRun();
    } catch {
      /* an exit handler that throws would swallow the exit code; nothing here is worth that */
    }
  });
  // THE KILL PATH THAT CAN BE CAUGHT (queue row 1643). A console interrupt - a reader pressing Ctrl+C, a manager
  // closing a pty, a bound implemented as a signal - arrives as a signal the process can still act on, and acting on it
  // is the difference between a cleanup and a leftover. SIGINT and SIGBREAK are the two Windows delivers from a
  // console; SIGTERM and SIGHUP are registered for the hosts that deliver them. What canNOT be caught is
  // TerminateProcess (`taskkill /F`, the platform's own kill), and that path is why the record exists: the next
  // landing's pre-flight finds the tree by name and collects it.
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGBREAK", 149], ["SIGHUP", 129]]) {
    try {
      process.on(signal, () => {
        try {
          settleTheRun();
        } catch {
          /* the exit below is the promise; a cleanup that throws must not turn an interrupt into a hang */
        }
        process.exit(code);
      });
    } catch {
      /* a signal this platform does not deliver is not a handler this process needs */
    }
  }
  // The last resort, and the reason it exists: a landing that reached its merge must never end as a bare stack
  // trace. Every post-merge step already runs through runStep and reports its own line; this
  // catches what is left (a fault in this file itself, or in a line added later) and reports the same way. Before
  // the merge the stack is printed, because there the trace is the honest report of a tool that did not run.
  process.on("uncaughtException", (e) => {
    if (!landedMerge) {
      console.error(e && e.stack ? e.stack : String(e));
      process.exitCode = 1;
      return;
    }
    console.error(
      `land-pr: the landing stopped at an unexpected failure after the merge landed at ${short(landedMerge)} - ${failureLine(e)}; ` +
        "the merge cannot be undone, so run npm run land:pr again once the cause is fixed",
    );
    process.exitCode = 1;
  });
  // `process.exitCode`, never `process.exit`, at the end of a run: on Windows a write to a PIPE (npm, a pipe, a
  // log capture) is asynchronous, and exiting straight after a console.log is how the last line of a landing -
  // often the verdict - was dropped. Setting the code lets node flush every write before it goes.
  process.exitCode = main(process.argv.slice(2));
}
