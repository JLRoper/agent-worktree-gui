// The landing's DECISIONS, pinned where they are made: what the arguments mean, what a PR's view reduces to, which
// states refuse before anything is merged, how the merged tree is proved, and how a salvage commit is folded.
//
// This is the PURE half of the gate. It spawns no git and builds no repository: the one case that touches the disk
// writes a temporary directory with a stand-in index file, to pin the guard that puts an index back. It is the half a
// developer runs on every edit, and on this host it is about a second: `node --test test/land-pr.test.js`.
// The repository half - the 16 cases that need a real repository, a linked worktree, a stand-in gh and a landing -
// lives in test/land-pr-repo.test.js. node --test runs each FILE in its own process and in parallel, so the two
// halves overlap instead of queueing; that split is the whole point.
//
// The defect both files are about: `gh pr merge --rebase --admin` bypasses the pre-push render, so a landing that
// stopped at the merge left CHANGELOG.md stale at 1.53.6, at 1.60.0 through 1.60.3, at 1.65.0 and at 1.65.3.
// The fix is one command that does both, and the refusals are the part that has to happen FIRST: a merge that
// cannot be followed by its render is worse than no merge, because nobody then owns the render.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BASE_REREAD_ROUNDS, CONFLICT_ATTEMPTS, MERGE_COMPUTE_WAITS_MS, SETTLE_WAITS_MS, alignRoute, baseMoveClaim, baseMoveClaimed, baseRereadVerdict, changelogOnlyDelta, changelogLine, computeWaitLine, conflictDetail, conflictRepair, foldSentence, foreignPathsRefusal, ghRebaseable, landPrPlan, landingReportRefusal, landingVerdict, mergeCarriesBranch, mergeRead, mergeUnknown, parseArgs, prHeadRefusal, preflightVerdict, primaryGuard, primaryStanding, readBackLine, readBackMerged, readPullRequest, realignNextMove, rebaseRefused, releaseCount, renderState, restoreIndex, rewriteParents, salvageFoldPlan, settleSentence, stepLine, strandedTagRefusal, tagState, unrebaseableRefusal, verifyMergedTree, waitForMergeable, RENDER_STEP, TAG_STEP, CHECK_STEP, READBACK_ATTEMPTS, READBACK_WAIT_MS, allLandingOwned, droppedBranchPaths } from "../tools/land-pr.mjs";

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);
const DASH = String.fromCharCode(8212); // the separator the check prints, kept out of the source on purpose

// ---------- the pure half ----------

test("parseArgs takes a number, a URL or nothing, and refuses the rest", () => {
  assert.deepEqual(parseArgs([]).pr, null);
  assert.equal(parseArgs(["412"]).pr, "412");
  assert.equal(parseArgs(["https://github.com/JLRoper/agent-worktree-gui/pull/412"]).pr, "https://github.com/JLRoper/agent-worktree-gui/pull/412");
  const opt = parseArgs(["412", "--base", "trunk", "--check", "--gh-script", "fake.mjs"]);
  assert.equal(opt.base, "trunk");
  assert.equal(opt.check, true);
  assert.equal(opt.gh, "fake.mjs");
  assert.equal(opt.method, "rebase", "the default route is a rebase");
  // The landing prompt's own command: `npm run land:pr -- <n> --squash --admin` must parse as the reader wrote it.
  const squash = parseArgs(["412", "--squash", "--admin"]);
  assert.equal(squash.method, "squash");
  assert.equal(squash.admin, true);
  assert.throws(() => parseArgs(["--nope"]), /unknown argument/);
});

test("readPullRequest reduces gh's view to the facts the landing judges, GitHub's mergeable answer included", () => {
  const open = readPullRequest(
    '{"number":7,"state":"OPEN","mergeCommit":null,"baseRefName":"main","headRefName":"feature","headRefOid":"abc1234def","mergeable":"MERGEABLE","mergeStateStatus":"CLEAN"}',
  );
  assert.deepEqual(
    { number: open.number, state: open.state, merged: open.merged, mergeCommit: open.mergeCommit, base: open.base },
    { number: 7, state: "OPEN", merged: false, mergeCommit: null, base: "main" },
  );
  assert.equal(open.headCommit, "abc1234def");
  // The pull request's own name is carried (queue row 1753): the first line the lander prints is the title and the head,
  // so a number read off the wrong list is visible. A view with no title is not given one.
  assert.equal(open.title, null);
  const named = readPullRequest('{"number":1741,"state":"MERGED","title":"fix: a card claims no room for the approvals dock","headRefName":"20261230_2130_ASSISTANT-2_approvalsDock","baseRefName":"main"}');
  assert.equal(named.title, "fix: a card claims no room for the approvals dock");
  assert.equal(named.head, "20261230_2130_ASSISTANT-2_approvalsDock");
  assert.deepEqual(mergeRead(open), { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN", rebaseable: null });

  const merged = readPullRequest({ number: 7, state: "MERGED", mergeCommit: { oid: "abc1234def" }, baseRefName: "main" });
  assert.equal(merged.merged, true);
  assert.equal(merged.mergeCommit, "abc1234def");

  // A view that carries neither field is not "fine": it reads UNKNOWN, the same as GitHub mid-computation. `rebaseable`
  // is a THIRD answer with its own default (queue row 1855): null, never false, because a host that did not say must
  // not be read as a no.
  const bare = readPullRequest({ number: 7, state: "OPEN", baseRefName: "main" });
  assert.deepEqual(mergeRead(bare), { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN", rebaseable: null });
  // The field travels through readPullRequest unchanged, in all three of its states.
  assert.equal(readPullRequest({ number: 7, state: "OPEN", baseRefName: "main", mergeable: "MERGEABLE", rebaseable: false }).rebaseable, false);
  assert.equal(readPullRequest({ number: 7, state: "OPEN", baseRefName: "main", mergeable: "MERGEABLE", rebaseable: true }).rebaseable, true);
  assert.equal(readPullRequest({ number: 7, state: "OPEN", baseRefName: "main", mergeable: "MERGEABLE" }).rebaseable, null);
});

test("releaseCount reads the count out of the line the check prints, and invents none", () => {
  assert.equal(releaseCount(`changelog: CHANGELOG.md is current ${DASH} 445 releases`), 445);
  assert.equal(releaseCount("changelog: CHANGELOG.md is out of date"), null);
  assert.equal(releaseCount(""), null);
});

test("changelogLine reads the file's own line out of the check's output, with no long dash left in it", () => {
  assert.equal(
    changelogLine(`land: rendered CHANGELOG.md ${DASH} 445 releases\nchangelog: CHANGELOG.md is current ${DASH} 445 releases\n`),
    "CHANGELOG.md is current - 445 releases",
  );
  assert.equal(
    changelogLine(`land: CHANGELOG.md is stale ${DASH} it would add v1.2.3\nland: run npm run land on main after the merge`),
    "CHANGELOG.md is stale - it would add v1.2.3",
  );
  // A refusal that never named the file still has a sentence worth repeating.
  assert.equal(changelogLine(`land: refused ${DASH} this render names 1 commit main does not carry`), "refused - this render names 1 commit main does not carry");
  assert.equal(changelogLine(""), "");
});

const ok = {
  pr: { number: 7, state: "OPEN", base: "main", merged: false, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" },
  base: "main",
  // THE PRIMARY CHECKOUT'S FACTS, kept in the fixture so the cases below can hand them to the plan and prove they are
  // NOT read (bug 20): a checkout's branch, its tracked changes and its own commits used to be three refusals.
  primaryBranch: "main",
  tracked: 0,
  ahead: 0,
  behind: 2,
};

test("landPrPlan decides on the pull request, the base and the route, and every refusal names the reason", () => {
  assert.equal(landPrPlan(ok).action, "merge");
  assert.match(landPrPlan(ok).why, /--rebase --admin/);
  // A squash route is named as itself, and its conflict fix is a merge of the base into the branch, not a rebase:
  // the two leave different history, so one route's instructions must not be printed for the other.
  assert.match(landPrPlan({ ...ok, method: "squash" }).why, /would be merged with --squash --admin/);
  assert.match(
    landPrPlan({ ...ok, method: "squash", pr: { ...ok.pr, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" } }).why,
    /merge main into the branch, push it and run this again/,
  );
  // The verdict carries GitHub's own two fields, so a reader of --check sees what was read, not only the answer.
  assert.match(landPrPlan(ok).why, /mergeable MERGEABLE, mergeStateStatus CLEAN/);

  const closed = landPrPlan({ ...ok, pr: { number: 7, state: "CLOSED", base: "main", merged: false } });
  assert.equal(closed.action, "refuse");
  assert.match(closed.why, /CLOSED, not MERGED/);

  const otherBase = landPrPlan({ ...ok, pr: { number: 7, state: "OPEN", base: "release", merged: false } });
  assert.match(otherBase.why, /targets release, not main/);

  assert.equal(landPrPlan({ pr: null }).action, "refuse");
});

// BUG 20 (queue rows 1626 and 1632): A LANDING IS DECIDED BY THE BRANCH, THE PULL REQUEST AND THE REMOTE. The primary
// checkout's working tree is not one of them. Three states that used to refuse a landing are handed to the plan here,
// and none of them may: the post-merge half runs in a scratch clone the lander cuts for itself.
test("a primary checkout on another branch, carrying tracked changes or carrying its own commits does not refuse a landing", () => {
  const states = [
    { primaryBranch: "wtgui/somewhere" },
    { tracked: 2, dirtyLines: [" M package.json", "M  CHANGELOG.md"] },
    { ahead: 3 },
    { primaryBranch: "wtgui/somewhere", tracked: 9, ahead: 4 },
  ];
  for (const state of states) {
    const plan = landPrPlan({ ...ok, ...state });
    assert.equal(plan.action, "merge", `the plan refused over ${JSON.stringify(state)}: ${plan.why}`);
    assert.equal(plan.code, undefined);
  }
});

// What the primary checkout IS is reported by its own line, and that line names the paths and whose they are - the
// sentence a manager reads instead of the refusal the row removed.
test("the primary checkout's standing names the paths it carries and never reads as a refusal", () => {
  const dirty = primaryStanding({ primary: "work", branch: "main", base: "main", tracked: 2, dirtyLines: [" M package.json", "M  CHANGELOG.md"] });
  assert.equal(dirty.canFastForward, false);
  assert.deepEqual(dirty.paths, ["package.json", "CHANGELOG.md"]);
  assert.match(dirty.line, /2 tracked changes this landing did not stage \(package\.json; CHANGELOG\.md\)/);
  assert.match(dirty.line, /they do not block it and it does not touch them/);
  assert.doesNotMatch(dirty.line, /refus/i);

  const offBranch = primaryStanding({ primary: "work", branch: "wtgui/somewhere", base: "main", ahead: 0 });
  assert.equal(offBranch.canFastForward, false);
  assert.match(offBranch.line, /is on wtgui\/somewhere, not main/);
  assert.match(offBranch.line, /not a reason to refuse this one/);

  const ahead = primaryStanding({ primary: "work", branch: "main", base: "main", ahead: 2, localOnly: ["a1b2c3d docs: the render another lane left unpushed", "e4f5a6b chore: 3.72.0 - the version this landing carries"] });
  assert.match(ahead.line, /carries 2 commits main does not have/);
  // NAMED BY SHA AND SUBJECT, not by a count: the third instance of the defect (row 1624) was one unpushed render on
  // the primary's main, and a worker had to rescue it onto a stranded branch before the lander would run.
  assert.match(ahead.line, /\(a1b2c3d docs: the render another lane left unpushed; e4f5a6b chore: 3\.72\.0/);
  assert.match(ahead.line, /does not rewrite them/);
  assert.match(ahead.line, /move them to a branch when convenient/);

  const clean = primaryStanding({ primary: "work", branch: "main", base: "main", tracked: 0, ahead: 0 });
  assert.equal(clean.canFastForward, true);
  assert.match(clean.line, /fast-forwarded to the landing's tip at the end/);
  assert.match(clean.line, /never works there/);
});

test("a refusal over a foreign path names the path and says this landing did not stage it", () => {
  const one = foreignPathsRefusal({ paths: ["CHANGELOG.md"], where: "the primary checkout" });
  assert.match(one, /the primary checkout carries 1 tracked change this landing did not stage \(CHANGELOG\.md\)/);
  assert.match(one, /clear it and run this again/);

  const many = foreignPathsRefusal({ paths: ["a.js", "b.js", "c.js"], where: "this tree", effect: "a rewritten branch would carry somebody else's work" });
  assert.match(many, /3 tracked changes this landing did not stage \(a\.js; b\.js; c\.js\)/);
  assert.match(many, /somebody else's work/);
  assert.equal(foreignPathsRefusal({ paths: [] }), null);
});

// BUG 20, REQUIREMENT 2 (queue row 1632): a conflict refusal that is genuinely needed names the FILE and the CHECKOUT
// the conflict was read in. All three shapes are pinned here, because the shape that cost the two hand merges of
// 2026-12-30 was the one that named neither.
test("a conflict refusal names the file and the checkout it was read in, or says why it cannot", () => {
  const one = conflictDetail({ paths: ["tools/land.mjs"], readIn: "/tmp/wag-landing-ab12" });
  assert.match(one, /the conflict is over tools\/land\.mjs/);
  assert.match(one, /read by git merge-tree in \/tmp\/wag-landing-ab12/);
  assert.match(one, /tools\/land\.mjs is not a file the alignment rewrites, so this conflict is not one it settles/);

  // The landing-owned file is named like any other, and the sentence says what the alignment would do with it.
  const owned = conflictDetail({ paths: ["CHANGELOG.md", "tools/land.mjs", "package.json"], readIn: "/tmp/wag-landing-cd34" });
  assert.match(owned, /CHANGELOG\.md, tools\/land\.mjs, package\.json/);
  assert.match(owned, /tools\/land\.mjs is not a file the alignment rewrites/);
  assert.doesNotMatch(owned, /the alignment rewrites CHANGELOG\.md and package\.json, so nothing here/, owned);

  // A conflict GitHub reports that this clone's own merge cannot see is a finding, not an omission: it says so.
  const clean = conflictDetail({ paths: [], readIn: "/tmp/wag-landing-ef56" });
  assert.match(clean, /no conflicting path can be named - read by git merge-tree in \/tmp\/wag-landing-ef56/);
  assert.match(clean, /that merge of the base and the branch is clean/);

  // And a read that did not run names its error rather than reporting a clean merge it never saw.
  const failed = conflictDetail({ paths: [], readIn: "/tmp/wag-landing-gh78", readError: "git merge-tree did not run - fatal: bad object" });
  assert.match(failed, /could not be read - read by git merge-tree in \/tmp\/wag-landing-gh78/);
  assert.match(failed, /git merge-tree did not run - fatal: bad object/);
  assert.doesNotMatch(failed, /is clean/);
});

// THE INDEX GUARD (bug 20, requirement 3): an abort must leave the index exactly as it found it, and the guard is what
// proves it - it puts the bytes back when they moved under a run that was not moving the primary's HEAD.
test("the index guard puts back the bytes a run found, and stands down once this run's own merge rewrote them", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-index-guard-"));
  try {
    const file = path.join(dir, "index");
    const found = Buffer.from("the index as this run found it\n", "utf8");
    writeFileSync(file, found);
    const snapshot = { ok: true, dir: "work", file, bytes: found };

    // UNCHANGED: nothing to put back, and nothing written.
    assert.equal(restoreIndex(snapshot).restored, false);
    assert.equal(readFileSync(file, "utf8"), "the index as this run found it\n");

    // DRIFTED: the bytes go back, and the line says so.
    writeFileSync(file, "somebody else's staged CHANGELOG.md\n");
    const restored = restoreIndex(snapshot);
    assert.equal(restored.restored, true);
    assert.match(restored.why, /put back to the bytes this run found/);
    assert.deepEqual(readFileSync(file), found);

    // A RUN THAT MOVED THE PRIMARY'S HEAD owns the rewrite: git's own merge wrote it, so it is not drift.
    const guard = primaryGuard(dir, { ...snapshot, dir });
    assert.equal(guard.snapshot.ok, true);
    guard.movedByThisRun();
    writeFileSync(file, "the merged tree's index\n");
    const settled = guard.settle();
    assert.equal(settled.restored, false);
    assert.match(settled.why, /fast-forwarded the primary checkout/);
    assert.equal(readFileSync(file, "utf8"), "the merged tree's index\n");

    // A RUN THAT NEVER WRITES THE INDEX REPORTS A DRIFT AND LEAVES IT ALONE - the correction of a measured mistake: on
    // PR #1710 this guard put back the primary's index because ANOTHER lane's landing had moved it, throwing away a
    // concurrent writer's staging. Nothing this landing does is in that index, so it is named, never reverted.
    const watcher = primaryGuard(dir, { ...snapshot, dir });
    writeFileSync(file, "another lane's staged entry\n");
    const drifted = watcher.settle();
    assert.equal(drifted.restored, false);
    assert.equal(drifted.drifted, true);
    assert.match(drifted.why, /changed while this run was landing, and this run only ever reads it/);
    assert.equal(readFileSync(file, "utf8"), "another lane's staged entry\n", "a concurrent writer's index is not thrown away");

    // A RUN THAT DID STAGE THERE licenses the restore, and only then.
    const stager = primaryGuard(dir, { ...snapshot, dir });
    stager.wroteIndex();
    assert.equal(stager.settle().restored, true);
    assert.deepEqual(readFileSync(file), found);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("GitHub's own mergeable answer decides the plan: MERGEABLE proceeds, CONFLICTING and DIRTY refuse by name, UNKNOWN refuses as unknown", () => {
  const at = (mergeable, mergeStateStatus) => ({ ...ok, pr: { ...ok.pr, mergeable, mergeStateStatus } });

  // 1. MERGEABLE: the only state that proceeds, and the base moving (BEHIND) or branch protection (BLOCKED) is not
  //    a refusal - a merge handles the first and --admin is for the second.
  assert.equal(landPrPlan(at("MERGEABLE", "CLEAN")).action, "merge");
  assert.equal(landPrPlan(at("MERGEABLE", "BEHIND")).action, "merge");
  assert.equal(landPrPlan(at("MERGEABLE", "BLOCKED")).action, "merge");

  // 2. CONFLICTING: refused by the field it was read from, before any merge is attempted.
  const conflicting = landPrPlan(at("CONFLICTING", "DIRTY"));
  assert.equal(conflicting.action, "refuse");
  assert.match(conflicting.why, /PR #7 is CONFLICTING against main \(mergeable CONFLICTING\)/);

  // 3. DIRTY: GitHub reads the branch as carrying conflicts even when `mergeable` itself says MERGEABLE.
  const dirty = landPrPlan(at("MERGEABLE", "DIRTY"));
  assert.equal(dirty.action, "refuse");
  assert.match(dirty.why, /PR #7 is DIRTY against main \(mergeStateStatus DIRTY\)/);

  // 4. UNKNOWN: after a push GitHub has not computed mergeability yet. It is neither a no nor a yes, so the plan
  //    says so instead of borrowing either answer.
  const unknown = landPrPlan(at("UNKNOWN", "UNKNOWN"));
  assert.equal(unknown.action, "refuse");
  assert.match(unknown.why, /has not finished computing/);
  assert.match(unknown.why, /mergeable UNKNOWN, mergeStateStatus UNKNOWN/);
  assert.doesNotMatch(unknown.why, /would be merged/);
  // THE CLAIM, NOT THE WORD (row 1737 broke this assertion by explaining itself). The refusal must not say THIS PR is
  // CONFLICTING or DIRTY - and since 58dde2a3 it quotes "a CONFLICTING answer served before GitHub recomputed" as the
  // answer it cannot tell from a real conflict, which is the opposite of a claim, so the word alone is not the test.
  assert.doesNotMatch(unknown.why, /PR #7 is (?:CONFLICTING|DIRTY)/, "the UNKNOWN refusal does not call the branch conflicting");

  // A merged PR is exempt: GitHub stops computing it, so skip-merge must not be turned into an UNKNOWN refusal.
  const merged = landPrPlan({ ...ok, pr: { ...ok.pr, state: "MERGED", merged: true, mergeCommit: "abc1234def", mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" } });
  assert.equal(merged.action, "skip-merge");
});

test("an already-merged PR skips the merge and leaves only the version, the render and the tag", () => {
  const merged = landPrPlan({ ...ok, pr: { number: 7, state: "MERGED", base: "main", merged: true, mergeCommit: "abc1234def" } });
  assert.equal(merged.action, "skip-merge");
  // A PULL REQUEST MERGED BEFORE THE CALL IS NOT A LANDING (queue row 1753): the sentence names when it was merged and
  // that this run merges nothing, so a reader cannot quote it back as a fresh landing.
  assert.equal(merged.code, "already-merged");
  assert.match(merged.why, /PR #7 was already MERGED before this call at abc1234/);
  assert.match(merged.why, /this run merges nothing and reports no landing/);
  assert.match(merged.why, /only the version, the render and the tag are left/);
});

// THE ROW-1753 COLLISION, pinned where it is decided: row ids and PR numbers share one integer space, so a number is
// asked whose pull request it is before its state, its base or its mergeability is judged.
test("a pull request whose head is another branch is refused by name, and nothing about it is judged", () => {
  const rowId = {
    number: 1741,
    title: "fix: a card claims no room for the approvals dock",
    state: "MERGED",
    merged: true,
    mergeCommit: "c7fceba5aa11",
    base: "main",
    head: "20261230_2130_ASSISTANT-2_approvalsDock",
  };
  const branch = "20261231_0028_ASSISTANT-3_deadClarifyChip";
  const plan = landPrPlan({ pr: rowId, base: "main", branch });
  assert.equal(plan.action, "refuse");
  assert.equal(plan.code, "head");
  assert.match(plan.why, /PR #1741 is head 20261230_2130_ASSISTANT-2_approvalsDock, this tree is on 20261231_0028_ASSISTANT-3_deadClarifyChip/);
  assert.match(plan.why, /a queue row id is not a pull request number/);
  assert.match(plan.why, /PR #1741 is "fix: a card claims no room for the approvals dock"/);
  // The old sentences are never reached: this is not a CLOSED refusal and not a skip-merge.
  assert.doesNotMatch(plan.why, /CLOSED, not MERGED/);
  assert.doesNotMatch(plan.why, /already MERGED before this call/);
  assert.equal(landPrPlan({ pr: rowId, base: "main", branch: undefined }).code, "head", "a detached tree cannot claim it either");
  // THE REAL REPRODUCTION: this tree is cut from main AFTER #1741 landed, so that pull request's head IS in this tree's
  // history. Ancestry alone waved it through on the first run against the real PR, which is why "not already landed" is
  // the second half of the proof.
  const atMain = landPrPlan({ pr: rowId, base: "main", branch: "20261231_0207_ASSISTANT-3_landerGuard", headIsAncestor: true, headLanded: true });
  assert.equal(atMain.code, "head");
  assert.match(atMain.why, /its head is already in main, so it is somebody else's landed pull request/);
});

test("a landing branch cut from the pull request's head is this pull request's landing, and one cut from anywhere else is not", () => {
  const pr = { number: 7, state: "OPEN", merged: false, base: "main", head: "feature", mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" };
  // The panel cuts a landing run into `wtgui/<phrase>` from the PR's own head (queue row 1720): the head is an ancestor
  // of that tree's HEAD, and the landing is this pull request's.
  assert.equal(landPrPlan({ ...ok, pr, branch: "wtgui/somewhere", headIsAncestor: true }).action, "merge");
  // The same tree shape for a pull request it was not cut from is the collision this row is about.
  assert.equal(landPrPlan({ ...ok, pr, branch: "wtgui/somewhere", headIsAncestor: false }).code, "head");
  // ...and a head the base already carries is somebody else's finished work, never a branch to cut from.
  assert.equal(landPrPlan({ ...ok, pr, branch: "wtgui/somewhere", headIsAncestor: true, headLanded: true }).code, "head");
  // A gh answer that names no head branch cannot be judged, and the plan is not made stricter than its facts.
  assert.equal(landPrPlan({ ...ok, pr: { ...pr, head: null }, branch: "wtgui/somewhere" }).action, "merge");
});

// THE MERGE'S LINEAGE (queue row 1753): ancestry is the strongest answer, the tree proof carries a rebase or a squash,
// and neither is a refusal whose remedy is in the same sentence.
test("the merge's lineage is proved by ancestry when it can be, by the tree when a rebase re-created the commits, and refused with the remedy otherwise", () => {
  const v = { tipCommit: "961d8284aaa", mergedCommit: "c7fceba5bbb", branch: "feature", base: "origin/main" };

  const ancestor = mergeCarriesBranch({ ...v, ancestor: true });
  assert.equal(ancestor.ok, true);
  assert.equal(ancestor.via, "ancestor");
  assert.match(ancestor.why, /the merge carries this branch - c7fceba contains 961d828 \(git merge-base --is-ancestor\)/);

  const tree = mergeCarriesBranch({ ...v, treeCarried: true, treeWhy: "the merged tree 3ab57aa8 is byte-identical to the branch tip 961d828" });
  assert.equal(tree.ok, true);
  assert.equal(tree.via, "tree");
  assert.match(tree.why, /961d828 is not in c7fceba's ancestry, which is what a rebase or a squash leaves/);
  assert.match(tree.why, /byte-identical to the branch tip/);

  const stranger = mergeCarriesBranch({ ...v, branch: "20261231_0028_ASSISTANT-3_deadClarifyChip" });
  assert.equal(stranger.ok, false);
  assert.match(stranger.why, /^MERGED but does not carry this branch/);
  assert.match(stranger.why, /push 20261231_0028_ASSISTANT-3_deadClarifyChip and open a new PR/);
  assert.match(stranger.why, /this is not a landing/);

  // With no tip there is nothing to claim: the answer is not a quiet yes.
  assert.equal(mergeCarriesBranch({ mergedCommit: v.mergedCommit }).ok, false);

  // A TREE PROOF THAT FAILED OUTWEIGHS ANCESTRY: a merge commit can contain the tip and still resolve its content away,
  // and the sentence then names the path the merge lost and the remedy, in one line.
  const dropped = mergeCarriesBranch({ ...v, ancestor: true, treeFailure: "the merge of origin/main and 961d828 dropped or changed lib/capability.js" });
  assert.equal(dropped.ok, false);
  assert.match(dropped.why, /^MERGED but does not carry this branch: the merge of origin\/main and 961d828 dropped or changed lib\/capability\.js \(feature\)/);
  assert.match(dropped.why, /push feature and open a new PR/);
});

// A verdict is the sentence a worker quotes back, so it may not call a run that merged nothing a landing, and a failed
// lineage may not be turned green by three green steps beside it.
test("the final verdict never reports a landing for a run that merged nothing, and refuses on a failed lineage", () => {
  const steps = [
    { name: CHECK_STEP, done: true, count: 2 },
    { name: TAG_STEP, done: true, version: "1.1.0", commit: "abcdef12345" },
  ];
  const landed = landingVerdict({ number: 7, mergeCommit: "abc1234def", via: "rebase", steps });
  assert.match(landed.line, /^land-pr: done - PR #7 landed at abc1234/);

  const resumed = landingVerdict({ number: 7, mergeCommit: "abc1234def", via: null, steps, merged: false });
  assert.equal(resumed.ok, true);
  assert.match(resumed.line, /done - PR #7 was already MERGED at abc1234 before this call, so this run merged nothing/);
  assert.doesNotMatch(resumed.line, /landed/);

  const owedResume = landingVerdict({ number: 7, mergeCommit: "abc1234def", via: null, steps: [{ name: RENDER_STEP, done: false, said: "the file is stale" }], merged: false });
  assert.equal(owedResume.ok, false);
  assert.match(owedResume.line, /PR was already MERGED before this call, but one step is still to do/);
  assert.doesNotMatch(owedResume.line, /^land-pr: merged,/);

  const refused = landingVerdict({ number: 1741, mergeCommit: "c7fceba5aa11", via: "rebase", steps, carry: { ok: false, why: "MERGED but does not carry this branch: x" } });
  assert.equal(refused.ok, false);
  assert.match(refused.line, /^land-pr: no landing is reported - MERGED but does not carry this branch/);
});

test("the tree proof accepts byte identity with the branch tip, accepts the base-plus-tip merge when the base moved, and refuses anything else", () => {
  const v = { tipCommit: "aaaaaaa1111", mergedCommit: "bbbbbbb2222", base: "origin/main" };

  // Byte identity: the strongest claim, and the one a squash makes when the base has not moved.
  const identical = verifyMergedTree({ ...v, mergedTree: "t1tree", tipTree: "t1tree", expectedTree: "t1tree" });
  assert.equal(identical.ok, true);
  assert.equal(identical.identical, true);
  assert.match(identical.why, /is byte-identical to the branch tip aaaaaaa/);

  // The base moved after the branch was cut: the merged tree is the merge of the base and the tip, not the tip.
  const moved = verifyMergedTree({ ...v, mergedTree: "t2tree", tipTree: "t1tree", expectedTree: "t2tree" });
  assert.equal(moved.ok, true);
  assert.equal(moved.identical, false);
  assert.match(moved.why, /is the merge of origin\/main and the branch tip aaaaaaa/);

  // A squash that dropped the branch's change is neither, and must not be reported as a landing.
  const dropped = verifyMergedTree({ ...v, mergedTree: "t3tree", tipTree: "t1tree", expectedTree: "t2tree" });
  assert.equal(dropped.ok, false);
  assert.match(dropped.why, /is neither the branch tip aaaaaaa nor the merge of origin\/main and it \(t2tree\)/);
  assert.match(dropped.why, /cannot be reported as finished/);

  // No readable tree on the merged commit is a failure, not a pass.
  assert.equal(verifyMergedTree({ ...v, mergedTree: null, tipTree: "t1tree" }).ok, false);
});

test("only a CHANGELOG.md-only delta is the repair the landing makes in the same run", () => {
  // The shape a branch's own pre-merge render leaves: the merge kept the base's CHANGELOG.md, so the tree proof
  // fails on that one file and nothing else.
  assert.equal(changelogOnlyDelta(["M\tCHANGELOG.md"]), true);
  assert.equal(changelogOnlyDelta(["A\tCHANGELOG.md"]), true);
  assert.equal(changelogOnlyDelta(["D\tCHANGELOG.md"]), true);
  // Real content dropped beside the render is not repairable: the landing must stop and be inspected.
  assert.equal(changelogOnlyDelta(["M\tCHANGELOG.md", "M\tpackage.json"]), false);
  assert.equal(changelogOnlyDelta(["M\tlib/assistant.js"]), false);
  // A rename carries two paths; either one not being the changelog is a change to that file too.
  assert.equal(changelogOnlyDelta(["R100\tdocs/old.md\tCHANGELOG.md"]), false);
  assert.equal(changelogOnlyDelta(["R100\tCHANGELOG.md\tdocs/changelog-archive.md"]), false);
  // No delta is not a repairable delta - a proof that failed for another reason must still stop.
  assert.equal(changelogOnlyDelta([]), false);
  assert.equal(changelogOnlyDelta(["", "   "]), false);
  // A line that lost its tab (a hand-written fixture) still reads as its path.
  assert.equal(changelogOnlyDelta(["M CHANGELOG.md"]), true);
});

test("only the refusal a branch carrying merge commits earns licenses the squash fallback", () => {
  assert.equal(rebaseRefused("GraphQL: This branch can't be rebased because it has merge commits (mergePullRequest)"), true);
  assert.equal(rebaseRefused("GraphQL: Rebase merging is not allowed for this repository (mergePullRequest)"), true);
  assert.equal(rebaseRefused("GraphQL: Pull request has merge conflicts (mergePullRequest)"), false);
  assert.equal(rebaseRefused("HTTP 502: Bad gateway"), false);
  assert.equal(rebaseRefused(""), false);
  // THE SENTENCE THAT COST ROW 1806 AN HOUR (queue row 1855). PR #1876's head carried a merge commit of main, so the
  // rebase could not be applied, and GitHub answered with a sentence about the base that was measured FALSE twice -
  // origin/main was 39be9b6 before the attempt and 39be9b6 after the refusal. It matched nothing above, so the
  // intended squash fallback never fired and the tool printed a cause that was not true.
  assert.equal(rebaseRefused("GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)"), true);
  assert.equal(rebaseRefused("Base branch has been updated. Review and try the merge again."), true);
  // A refusal that names the base but is not the merge's own answer is still not a rebase refusal.
  assert.equal(rebaseRefused("GraphQL: the base branch was deleted (mergePullRequest)"), false);
});

test("a head GitHub cannot linearise is refused by name with the remedy, before any merge", () => {
  // THE MEASURED SHAPE (queue row 1855): PR #1876 read rebaseable false while mergeable true, and the lander's only
  // merge is --rebase, so the merge could only ever be refused. The refusal is the plan's, by the field's own name,
  // with the remedy in the same sentence - and it is knowable BEFORE the merge is attempted.
  const shape = landPrPlan({ ...ok, pr: { ...ok.pr, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", rebaseable: false }, baseRef: "origin/main" });
  assert.equal(shape.action, "refuse");
  assert.equal(shape.code, "rebaseable");
  assert.match(shape.why, /PR #7 is not rebaseable \(rebaseable: false\)/);
  assert.match(shape.why, /the head carries a merge commit of its base, so it cannot be linearised; rebuild it merge-free/);
  assert.match(shape.why, /git log --merges origin\/main\.\.HEAD/);
  assert.match(shape.why, /no merge was attempted/);

  // THE SAME REFUSAL WITHOUT THE FIELD. GitHub computes `rebaseable` lazily and answers null until it has, so one
  // merge commit in origin/main..HEAD is the same condition read from the branch - and it fires on its own.
  const local = landPrPlan({
    ...ok,
    pr: { ...ok.pr, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", rebaseable: null },
    baseRef: "origin/main",
    merges: ["a".repeat(40)],
  });
  assert.equal(local.action, "refuse");
  assert.equal(local.code, "rebaseable");
  assert.match(local.why, /PR #7 is not rebaseable \(1 merge commit in origin\/main\.\.HEAD\)/);
  assert.match(local.why, /cannot be linearised; rebuild it merge-free/);
  // Both readings at once name both, in one sentence.
  const both = landPrPlan({ ...ok, pr: { ...ok.pr, rebaseable: false }, baseRef: "origin/main", merges: ["a", "b"] });
  assert.match(both.why, /\(rebaseable: false, and 2 merge commits in origin\/main\.\.HEAD\)/);
  // The squash route is exempt with the field, without it, and with both - the route does not replay the branch.
  assert.equal(landPrPlan({ ...ok, method: "squash", baseRef: "origin/main", merges: ["a"] }).action, "merge");

  // THE ANSWERS THAT MUST NOT REFUSE. `rebaseable: true` is the healthy PR and lands exactly as it did: the
  // ordinary reading in this repository is MERGEABLE + BLOCKED, and that is a merge.
  const healthy = landPrPlan({ ...ok, pr: { ...ok.pr, mergeStateStatus: "BLOCKED", rebaseable: true } });
  assert.equal(healthy.action, "merge");
  assert.equal(healthy.why, landPrPlan({ ...ok, pr: { ...ok.pr, mergeStateStatus: "BLOCKED" } }).why);
  assert.match(healthy.why, /would be merged with --rebase --admin \(mergeable MERGEABLE, mergeStateStatus BLOCKED\)/);
  // A host that did not send the field, and a MERGED pull request GitHub has stopped computing, are both not a no.
  assert.equal(landPrPlan({ ...ok, pr: { ...ok.pr, mergeStateStatus: "BLOCKED", rebaseable: null } }).action, "merge");
  assert.equal(landPrPlan({ ...ok, pr: { ...ok.pr, rebaseable: false, state: "MERGED", merged: true } }).action, "skip-merge");
  // THE SQUASH ROUTE CAN LAND THAT HEAD: a squash does not replay the branch on the base, and it is the fallback the
  // rebase route itself takes, so the gate does not delete the one route that works.
  const squash = landPrPlan({ ...ok, method: "squash", pr: { ...ok.pr, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED", rebaseable: false }, baseRef: "origin/main" });
  assert.equal(squash.action, "merge");
  assert.match(squash.why, /--squash --admin/);
  // And the helper alone answers nothing for a PR the host did not describe.
  assert.equal(unrebaseableRefusal({ pr: null }), null);
});

test("the rebaseable field is read through the REST pull object, because gh pr view and GraphQL do not carry it", () => {
  // MEASURED AGAINST THE REAL HOST (queue row 1855), all three in one sitting: `gh pr view --json ...,rebaseable`
  // answers `Unknown JSON field: "rebaseable"`; the GraphQL type answers `Field 'rebaseable' doesn't exist on type
  // 'PullRequest'`; and the REST pull object carries it once mergeability is computed (PR #1700: mergeable false,
  // rebaseable false).
  const pr = { number: 7, url: "https://github.com/JLRoper/agent-worktree-gui/pull/7" };
  const seen = [];
  const answer = (payload) => (args) => {
    seen.push(args.join(" "));
    return payload;
  };
  assert.equal(ghRebaseable(answer('{"number":7,"mergeable":true,"rebaseable":false}'), pr), false);
  assert.equal(ghRebaseable(answer('{"number":7,"mergeable":true,"rebaseable":true}'), pr), true);
  // The read asks the REST object by the owner and name the url already carries, and nothing else.
  assert.deepEqual(seen, ["api repos/JLRoper/agent-worktree-gui/pulls/7", "api repos/JLRoper/agent-worktree-gui/pulls/7"]);
  // A host that cannot answer is "not said", never a no: an error, a null from an uncomputed field, a url that is not
  // a pull request, and a view with no url at all.
  assert.equal(ghRebaseable(() => {
    throw new Error("HTTP 502: Bad gateway");
  }, pr), null);
  assert.equal(ghRebaseable(answer('{"number":7,"mergeable":null,"rebaseable":null}'), pr), null);
  assert.equal(ghRebaseable(answer("not json"), pr), null);
  assert.equal(ghRebaseable(answer("{}"), { number: 7, url: "https://example.test/x/y" }), null);
  assert.equal(ghRebaseable(answer("{}"), { number: 7 }), null);
});

test("a refusal that claims the base moved is checked against the base, and only a changed sha says it moved", () => {
  const said = "GraphQL: Base branch was modified. Review and try the merge again. (mergePullRequest)";
  // The measured case: the same sha before the attempt and after the refusal. The claim is the host's, and the tool
  // says so with the sha rather than repeating a cause that is not true.
  const held = baseMoveClaim({ said, askedBase: "39be9b6a1c", currentBase: "39be9b6a1c", baseRef: "origin/main" });
  assert.equal(held.moved, false);
  assert.match(held.why, /origin\/main did not move - it is still 39be9b6/);
  assert.match(held.why, /the host's own wording/);
  // A base that really moved is reported as moved, with both shas.
  const moved = baseMoveClaim({ said, askedBase: "39be9b6a1c", currentBase: "51c0d77ee2", baseRef: "origin/main" });
  assert.equal(moved.moved, true);
  assert.match(moved.why, /origin\/main moved from 39be9b6 to 51c0d77/);
  // A refusal about something else says nothing about the base, and neither does one whose base could not be read.
  assert.deepEqual(baseMoveClaim({ said: "GraphQL: Pull request has merge conflicts (mergePullRequest)", askedBase: "a", currentBase: "a" }), { moved: null, why: null });
  assert.equal(baseMoveClaim({ said, askedBase: "39be9b6a1c", currentBase: null }).moved, null);
  // The predicate is the one the merge step asks before it spends a fetch on the answer.
  assert.equal(baseMoveClaimed(said), true);
  assert.equal(baseMoveClaimed("GraphQL: This branch can't be rebased because it has merge commits"), false);
});

// The fold, as a decision over the branch's own commits. The successor's tree already carries the salvaged files,
// so dropping the machine commit changes no tree and leaves the successor's own message as the record of the work.
test("a salvage commit is planned onto the commit that follows it, and one with nothing after it is left for the squash route", () => {
  const WIP = "wip: row 1112 salvaged from run run_32f9464ac3fb43d99960321de4d3a848";
  const commits = [
    { sha: "a".repeat(7), parents: ["base"], subject: "feat: the first capability" },
    { sha: "b".repeat(7), parents: ["a".repeat(7)], subject: WIP },
    { sha: "c".repeat(7), parents: ["b".repeat(7)], subject: "feat: the capability after the salvage" },
    { sha: "d".repeat(7), parents: ["c".repeat(7)], subject: "chore: 1.1.0 - the version this landing carries" },
  ];
  const plan = salvageFoldPlan(commits);
  assert.equal(plan.folds.length, 1, "one fold, into one successor");
  assert.deepEqual(plan.folds[0].commits.map((c) => c.sha), ["b".repeat(7)]);
  assert.equal(plan.folds[0].into.sha, "c".repeat(7));
  assert.deepEqual(plan.alone, []);
  assert.match(foldSentence(plan.folds), /bbbbbbb "wip: row 1112 salvaged from run run_32f9464ac3fb43d99960321de4d3a848" into ccccccc "feat: the capability after the salvage"/);

  // Two consecutive salvage commits are one fold, not two, and the ordinary commits around them are not touched.
  const pair = salvageFoldPlan([
    { sha: "1".repeat(7), parents: ["base"], subject: "chore: tidy" },
    { sha: "2".repeat(7), parents: ["1".repeat(7)], subject: WIP },
    { sha: "3".repeat(7), parents: ["2".repeat(7)], subject: "salvaged from run run_second" },
    { sha: "4".repeat(7), parents: ["3".repeat(7)], subject: "fix: the work the runs left" },
  ]);
  assert.equal(pair.folds.length, 1);
  assert.deepEqual(pair.folds[0].commits.map((c) => c.sha), ["2".repeat(7), "3".repeat(7)]);
  assert.equal(pair.folds[0].into.sha, "4".repeat(7));

  // A salvage commit with nothing after it cannot be folded by dropping, and a salvage MERGE would lose a parent.
  const lone = salvageFoldPlan([{ sha: "5".repeat(7), parents: ["base"], subject: WIP }]);
  assert.deepEqual(lone.folds, []);
  assert.equal(lone.alone.length, 1);
  const merge = salvageFoldPlan([{ sha: "6".repeat(7), parents: ["a".repeat(7), "b".repeat(7)], subject: WIP }, { sha: "7".repeat(7), parents: ["6".repeat(7)], subject: "feat: x" }]);
  assert.equal(merge.folds.length, 0, "a salvage merge is never folded: dropping it would lose a parent");
  assert.equal(merge.merges.length, 1, "and the landing reads it to choose the squash route");

  // A branch with no salvage commit plans nothing at all: the landing's behaviour is unchanged.
  assert.deepEqual(salvageFoldPlan([{ sha: "8".repeat(7), parents: ["base"], subject: "feat: ordinary" }]), { folds: [], alone: [], merges: [] });
});

test("a rewritten commit object keeps every byte but its parent lines", () => {
  const raw = [
    "tree 1111111111111111111111111111111111111111",
    "parent aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "parent bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "author A U Thor <author@example.invalid> 1700000000 +0000",
    "committer C O Mitter <committer@example.invalid> 1700000001 +0000",
    "",
    "feat: the capability after the salvage",
    "",
    "The body, with a blank line and a trailing note.",
    "",
  ].join("\n");
  const out = rewriteParents(raw, ["c".repeat(40)]);
  assert.equal(out, raw.replace(`parent ${"a".repeat(40)}\nparent ${"b".repeat(40)}`, `parent ${"c".repeat(40)}`));
  assert.equal(out.split("\n").filter((l) => l.startsWith("parent ")).length, 1);
  assert.match(out, /^tree 1+$/m);
  assert.match(out, /^The body, with a blank line and a trailing note\.$/m);
});

// ---------- the answer: the merge, then one line per step ----------
//
// Row 1257. The tool merged the PR, moved the tag and committed the render, then answered "failed" - twice in one
// hour, to two workers who each had to reason past it. The answer is now built from the STATE each step leaves, so
// the three shapes below are the whole contract: a render that landed with its command exiting non-zero reads done,
// a step that is really owed names itself and what is left, and the verdict never calls a merge failed.

test("a step that completed reads done even when its command said otherwise, and one that did not names what is left", () => {
  const completed = stepLine({
    name: RENDER_STEP,
    done: true,
    did: "it committed 1234567 (docs: render the changelog - 2 releases) and pushed it to the base",
    said: "FAILED - the anchor ledger could not be read",
  });
  assert.match(completed, /^land-pr: step the changelog render: done - it committed 1234567/);
  assert.match(completed, /but the state it produces is in place/);

  const owed = stepLine({ name: RENDER_STEP, done: false, said: "the renderer could not read the tag ledger", left: "run npm run land" });
  assert.equal(owed, "land-pr: step the changelog render: FAILED - the renderer could not read the tag ledger; left to do: run npm run land");
});

test("the verdict reports the merge as merged whatever the steps did, and is not ok only for a step still owed", () => {
  const landed = landingVerdict({
    number: 7,
    mergeCommit: "a".repeat(40),
    steps: [
      { name: RENDER_STEP, done: true, did: "it committed bbbbbbb and pushed it", count: 2 },
      { name: TAG_STEP, done: true, version: "1.1.0", commit: "a".repeat(40) },
      { name: CHECK_STEP, done: true, count: 2 },
    ],
  });
  assert.equal(landed.ok, true);
  assert.equal(landed.line, "land-pr: done - PR #7 landed at aaaaaaa, changelog --check reads current - 2 releases, tag v1.1.0 at aaaaaaa");

  // The squash route is named, because the history it leaves differs from a rebase's.
  assert.match(landingVerdict({ number: 7, mergeCommit: "a".repeat(40), via: "squash", steps: [{ name: CHECK_STEP, done: true, count: 1 }] }).line, /landed at aaaaaaa via squash/);

  const owed = landingVerdict({
    number: 7,
    mergeCommit: "a".repeat(40),
    steps: [
      { name: RENDER_STEP, done: false, said: "the renderer could not read the tag ledger", left: "run npm run land" },
      { name: CHECK_STEP, done: false, said: "CHANGELOG.md is stale", left: "settle the check" },
    ],
  });
  assert.equal(owed.ok, false);
  assert.match(owed.line, /^land-pr: merged, but 2 steps are still to do - PR #7 is MERGED at aaaaaaa: /);
  assert.match(owed.line, /the changelog render \(the renderer could not read the tag ledger\) - run npm run land/);
  assert.match(owed.line, /the changelog check \(CHANGELOG\.md is stale\) - settle the check/);
  assert.match(owed.line, /every step not named here is complete/);
  assert.doesNotMatch(owed.line, /failed/i, "the merge is not called failed");
});

test("the render is judged by the tree it leaves: one pushed CHANGELOG.md commit is done, whatever its command returned", () => {
  const merge = "a".repeat(40);
  const head = "b".repeat(40);

  const rendered = renderState({ head, mergeCommit: merge, files: ["CHANGELOG.md"], subject: "docs: render the changelog - 2 releases", clean: true, pushed: true });
  assert.equal(rendered.done, true);
  assert.equal(rendered.count, 2);
  assert.match(rendered.why, /it committed bbbbbbb \(docs: render the changelog - 2 releases\) and pushed it to the base/);

  // The shape row 1250's worker hit: the renderer committed and pushed, then exited non-zero over the anchor. The
  // tree is the evidence, and it says the step completed.
  assert.equal(renderState({ head, mergeCommit: merge, files: ["CHANGELOG.md"], subject: "docs: render the changelog - 1170 releases", clean: true, pushed: true, output: "land: FAILED - the anchor could not be read" }).done, true);

  // Nothing owed: the merged tip itself carries a current file, and the renderer said so in its own words.
  assert.equal(renderState({ head: merge, mergeCommit: merge, files: [], clean: true, pushed: true, output: `changelog: CHANGELOG.md is current ${DASH} 445 releases` }).done, true);
  // The merged tip with no such line is not a render: the renderer refused before writing anything.
  const refused = renderState({ head: merge, mergeCommit: merge, files: [], clean: true, pushed: true, output: "land: refused - the tree is dirty" });
  assert.equal(refused.done, false);
  assert.match(refused.why, /the render wrote nothing/);

  // Every other way a tree can be short of a finished render names the condition it failed.
  assert.match(renderState({ head, mergeCommit: merge, files: ["CHANGELOG.md"], clean: true, pushed: false }).why, /was not pushed/);
  assert.match(renderState({ head, mergeCommit: merge, files: ["CHANGELOG.md"], clean: false, pushed: true }).why, /tracked changes/);
  assert.match(renderState({ head, mergeCommit: merge, files: ["CHANGELOG.md", "package.json"], clean: true, pushed: true }).why, /not one CHANGELOG\.md commit/);
  assert.match(renderState({ head, mergeCommit: merge, files: [], clean: true, pushed: true }).why, /carries no files/);
  assert.match(renderState({ head: null }).why, /names no HEAD/);
});

test("the anchor is judged at the remote: annotated at the declaring commit is done, anything else names what it found", () => {
  const declared = "d".repeat(40);
  const done = tagState({ version: "1.1.0", declared, remoteTag: { commit: declared, annotated: true }, remote: "origin" });
  assert.equal(done.done, true);
  assert.equal(done.version, "1.1.0");
  assert.equal(done.commit, declared);
  assert.match(done.why, /v1\.1\.0 is an annotated tag at ddddddd on origin/);

  // The move a rebase merge owes, before it is made: origin still names the branch's pre-merge commit.
  const early = tagState({ version: "1.1.0", declared, remoteTag: { commit: "e".repeat(40), annotated: true } });
  assert.equal(early.done, false);
  assert.match(early.why, /names eeeeeee, not ddddddd, the commit that first declared it/);

  assert.match(tagState({ version: "1.1.0", declared, remoteTag: { commit: declared, annotated: false } }).why, /lightweight/);
  assert.match(tagState({ version: "1.1.0", declared, remoteTag: null }).why, /carries no v1\.1\.0 tag/);
  assert.match(tagState({ version: "1.1.0", declared: null }).why, /no commit reachable from HEAD first declares/);
  assert.match(tagState({ version: "1.1.0", declared, readable: false }).why, /could not read origin's tags/);
  assert.match(tagState({}).why, /declares no readable version/);
});

test("a stranded release tag is refused with the tag, the commit and the branch named, and the normal anchor is not stranded", () => {
  // The normal pre-landing anchor: `version.mjs apply` tags the branch's own bump commit, which the branch carries.
  // Nothing is refused, because the tag move settles it after the merge.
  assert.equal(strandedTagRefusal({ version: "1.1.0", name: "v1.1.0", commit: "f".repeat(40), onBase: false, onBranch: true, branch: "feature" }), null);
  // A tag the base already carries is the other settled shape.
  assert.equal(strandedTagRefusal({ version: "1.1.0", name: "v1.1.0", commit: "f".repeat(40), onBase: true, onBranch: false }), null);
  // A tag with no version, no name or no commit is not judged by this read at all.
  assert.equal(strandedTagRefusal({}), null);

  const refused = strandedTagRefusal({
    version: "1.1.0",
    name: "v1.1.0",
    commit: "f".repeat(40),
    onBase: false,
    onBranch: false,
    branches: ["origin/wtgui/old-attempt"],
    branch: "feature",
    baseRef: "origin/main",
  });
  assert.equal(refused.tag, "v1.1.0");
  assert.equal(refused.commit, "f".repeat(40));
  assert.equal(refused.branch, "origin/wtgui/old-attempt");
  assert.match(refused.why, /^the release tag v1\.1\.0 names ffffffffff, a commit origin\/main never carried and feature does not carry it \(held by origin\/wtgui\/old-attempt\)/);
  assert.match(refused.why, /Re-point v1\.1\.0 at the commit that declares 1\.1\.0 \(node tools\/release-tag\.mjs --ref origin\/main\)/);
  assert.match(refused.why, /Nothing was merged\.$/);

  // A commit no branch holds is named as such, so the reader knows the claim has no branch to land.
  assert.match(
    strandedTagRefusal({ version: "1.1.0", name: "v1.1.0", commit: "f".repeat(40), onBase: false, onBranch: false, branch: "feature" }).why,
    /\(no branch holds it\)/,
  );
});

// ROW 1582: THE OLD REFUSAL BLAMED THE PAGE AND HANDED BACK A COMMAND THAT COULD NOT FIX IT. PR #1660's page named
// the next minor the feat earned, the branch had left the bump to the lander, and the gate compared the page with the
// branch's package.json (the base's number). The advice was one --write of the landing's number, which was a no-op on
// a page that already said it. The refusal now names the branch's number, the landing's number, and which half is
// wrong: the page (a number no level writes) or the branch's level (the page names the next number at another level).
test("the page refusal names both numbers and the half that is actually wrong", () => {
  const levelHalf = landingReportRefusal({
    findings: [{ kind: "mismatch", path: "docs/reports/p.html", claimed: "3.54.0", real: "3.53.3", landing: true }],
    branchVersion: "3.53.3",
    landingVersion: "3.53.3",
    targetVersion: "3.53.2",
    level: "patch",
    baseRef: "origin/main",
  }).join("\n");
  assert.match(levelHalf, /the branch's level is the half that is wrong: 3\.54\.0 is the next minor above origin\/main's 3\.53\.2, and this landing is judged a patch/);
  assert.match(levelHalf, /fix the level:  node tools\/version\.mjs apply minor/);
  assert.doesNotMatch(levelHalf, /fix the page/, "the page names the number the landing writes once the level moves");

  const pageHalf = landingReportRefusal({
    findings: [{ kind: "mismatch", path: "docs/reports/p.html", claimed: "3.55.0", real: "3.54.0", landing: true }],
    branchVersion: "3.53.3",
    landingVersion: "3.54.0",
    targetVersion: "3.53.2",
    level: "minor",
    baseRef: "origin/main",
  }).join("\n");
  assert.match(pageHalf, /the page is the half that is wrong: this landing will write 3\.54\.0, not 3\.55\.0 - no level takes origin\/main's 3\.53\.2 to 3\.55\.0/);
  assert.match(pageHalf, /fix the page:   node tools\/report-landing-version\.mjs --write 3\.54\.0/);
  assert.doesNotMatch(pageHalf, /fix the level/, "no level produces the page's number");

  // A finding about a page this landing is not the first to carry keeps the release's own repair, not a level.
  const other = landingReportRefusal({
    findings: [{ kind: "mismatch", path: "docs/reports/old.html", claimed: "3.40.0", real: "3.41.0", landing: false }],
    branchVersion: "3.53.3",
    landingVersion: "3.54.0",
    targetVersion: "3.53.2",
    level: "minor",
  }).join("\n");
  assert.match(other, /node tools\/report-landing-version\.mjs --repair/);
  assert.doesNotMatch(other, /fix the page:/);
});

// ---------- bugs #9 and #10 (queue row 1596): the ordering defects a moved base exposes ----------

test("a conflict is the lander's own only when every path it touches is a file the landing rewrites", () => {
  assert.equal(allLandingOwned(["package.json"]), true);
  assert.equal(allLandingOwned(["CHANGELOG.md", "package.json"]), true, "the two files the alignment pins, in either order");
  assert.equal(allLandingOwned(["package.json", "lib/assistant.js"]), false, "one path the alignment does not own is somebody else's conflict");
  assert.equal(allLandingOwned([]), false, "no conflict at all is not a conflict the alignment settles");
  assert.equal(allLandingOwned(["", "  "]), false);
});

test("the branch's own delta is proved path by path, and only a path the merge really lost is dropped", () => {
  // One branch: a modified file, an added page, a deletion, the landing's own changelog, and a file the base moved too.
  const delta = ["M\tlib/capability.js", "A\tdocs/reports/page.html", "D\told.txt", "M\tCHANGELOG.md", "M\tshared.txt"];
  const tip = { "lib/capability.js": "b1", "docs/reports/page.html": "b2", "shared.txt": "branch" };

  // EVERYTHING THE BRANCH CHANGED IS THERE: the landing rewrites CHANGELOG.md, and shared.txt is a path the base moved
  // too - a three-way resolution is not a drop, and neither file may stop the landing.
  const whole = droppedBranchPaths({
    branchDelta: delta,
    baseTouched: ["shared.txt", "package.json"],
    tipBlobs: tip,
    mergedBlobs: { "lib/capability.js": "b1", "docs/reports/page.html": "b2", "shared.txt": "resolved" },
  });
  assert.equal(whole.ok, true, JSON.stringify(whole));
  assert.deepEqual(whole.checked, ["lib/capability.js", "docs/reports/page.html", "old.txt"]);
  assert.deepEqual(whole.dropped, []);

  // THE DROP: the merge does not carry the capability at all, and that fails by name. The deletion is not a drop -
  // the merged tree has no old.txt either, which is what the branch asked for.
  const lost = droppedBranchPaths({ branchDelta: delta, baseTouched: [], tipBlobs: tip, mergedBlobs: { "docs/reports/page.html": "b2" } });
  assert.equal(lost.ok, false);
  assert.deepEqual(lost.dropped.sort(), ["lib/capability.js", "shared.txt"].sort());

  // A DELETION THE BRANCH MADE MUST STAY DELETED: a file the merge kept is a change the branch did not make.
  const undeleted = droppedBranchPaths({ branchDelta: ["D\told.txt"], baseTouched: [], tipBlobs: {}, mergedBlobs: { "old.txt": "still-here" } });
  assert.equal(undeleted.ok, false);
  assert.deepEqual(undeleted.dropped, ["old.txt"]);

  // A branch that changed nothing outside the landing's own files proves nothing, and that is not a pass.
  const onlyOwned = droppedBranchPaths({ branchDelta: ["M\tpackage.json"], baseTouched: [], tipBlobs: {}, mergedBlobs: {} });
  assert.equal(onlyOwned.ok, false);
  assert.deepEqual(onlyOwned.checked, []);
});

test("the plan's conflict refusals carry a code, so the alignment can run before the one it settles", () => {
  const conflicting = landPrPlan({ ...ok, pr: { ...ok.pr, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" } });
  assert.equal(conflicting.action, "refuse");
  assert.equal(conflicting.code, "conflicting");
  assert.match(conflicting.why, /is CONFLICTING against main/);

  const dirty = landPrPlan({ ...ok, pr: { ...ok.pr, mergeable: "MERGEABLE", mergeStateStatus: "DIRTY" } });
  assert.equal(dirty.code, "dirty", "a DIRTY branch is the same conflict read from the other field");

  const unknown = landPrPlan({ ...ok, pr: { ...ok.pr, mergeable: "UNKNOWN" } });
  assert.equal(unknown.code, "unknown");

  // THE REFUSALS THAT ARE NOT ABOUT A CONFLICT KEEP THEIR OWN CODE, because none of them may be aligned away.
  assert.equal(landPrPlan({ ...ok, pr: { ...ok.pr, state: "CLOSED" } }).code, "closed");
  assert.equal(landPrPlan({ ...ok, pr: { ...ok.pr, base: "trunk" } }).code, "base");
  // THE PRIMARY CHECKOUT'S OWN STATE IS NOT ONE OF THEM ANY MORE (bug 20): a dirty, staged, off-branch or ahead checkout
  // used to answer "tracked", "primary-branch" and "ahead" here, and each one could stop a landing it had nothing to
  // do with. The alignment must never be sent looking for a conflict that no longer exists.
  assert.equal(landPrPlan({ ...ok, primaryBranch: "feature" }).action, "merge");
  assert.equal(landPrPlan({ ...ok, tracked: 1, dirtyLines: ["M lib/x.js"] }).action, "merge");
  assert.equal(landPrPlan({ ...ok, ahead: 1 }).action, "merge");
  // The decision that merges carries no code at all: it is not a refusal.
  assert.equal(landPrPlan(ok).code, undefined);
});

// THE BASE BETWEEN THE RECEIPT AND THE MERGE (queue row 1598, bug #13). The verdict is the whole rule, so it is pinned
// here without a repository: a quiet base merges on the single pass, a base that moved asks for a re-align and another
// receipt, and a base that will not hold still refuses rather than merging on a proof taken somewhere else. The
// fixture that drives it end to end - a base that really advances while the pre-flight runs - lives in the repository
// half (test/land-pr-repo.test.js).
test("a base that moved between the receipt and the merge is re-aligned and re-proved, never merged on the old proof", () => {
  const A = "a".repeat(40);
  const B = "b".repeat(40);

  // THE QUIET BASE: one pass, exactly as before, and no line to print.
  const quiet = baseRereadVerdict({ provedBase: A, currentBase: A });
  assert.equal(quiet.action, "merge");
  assert.equal(quiet.why, null, "a quiet base prints nothing: the single pass stays the single pass");

  // THE MOVED BASE: the branch is re-aligned onto the new base and the receipt taken again.
  const moved = baseRereadVerdict({ provedBase: A, currentBase: B });
  assert.equal(moved.action, "realign");
  assert.match(moved.why, /moved from aaaaaaa to bbbbbbb/);
  assert.match(moved.why, /re-aligned onto it and the receipt is proved again/);
  assert.match(moved.why, /round 1 of 3/);

  // A BASE THAT WILL NOT HOLD STILL: the last allowed round refuses, and names both bases.
  const spent = baseRereadVerdict({ provedBase: A, currentBase: B, round: BASE_REREAD_ROUNDS });
  assert.equal(spent.action, "refuse");
  assert.match(spent.why, /moved again while the receipt was being proved/);
  assert.match(spent.why, /nothing was merged/);
  assert.match(spent.why, /needs a quiet base/);
  // The round BEFORE the last one still re-aligns: the bound is three re-alignments, not three proofs.
  assert.equal(baseRereadVerdict({ provedBase: A, currentBase: B, round: BASE_REREAD_ROUNDS - 1 }).action, "realign");

  // THE UNREADABLE BASE: not a merge and not a guess.
  const unread = baseRereadVerdict({ provedBase: A, currentBase: null });
  assert.equal(unread.action, "refuse");
  assert.match(unread.why, /could not be read immediately before the merge/);

  // A RECEIPT THAT NAMED NO BASE cannot be compared, and the run says so instead of inventing a proof.
  const unproved = baseRereadVerdict({ provedBase: null, currentBase: B });
  assert.equal(unproved.action, "merge");
  assert.match(unproved.why, /no receipt named the base it proved/);
  assert.match(unproved.why, /not compared against a proof it never took/);
});

// WHERE THE HEAD IS RE-ALIGNED FROM (queue row 1720). The route is a decision over facts, so it is pinned here without
// a repository: the tree that asked (unchanged), the tree that holds the head and is free (taken, in place), and every
// shape that may not be written in (dirty, locked, the primary checkout, or nobody holding it) going BY REF. The
// end-to-end halves - a base that really moves mid-proof, in a tree that is not the head - are in the repository file.
test("the re-align route takes this tree, the tree that holds the head, or the branch by ref, and never the primary", () => {
  const head = "20261230_1844_ASSISTANT-3_stampOwner";

  // THIS TREE IS THE HEAD: the rewrite is its own, exactly as it always was.
  const here = alignRoute({ branchName: head, prHead: head });
  assert.equal(here.route, "here");
  assert.equal(here.root, null, "no other tree is named when this one already holds the branch");

  // THE TREE THAT HOLDS THE HEAD IS FREE: it is taken, in place, and the answer names it.
  const free = alignRoute({ branchName: "wtgui/landerAlign-abc123", prHead: head, headTree: { path: "/srv/proj/.worktrees/stampOwner", branch: head } });
  assert.equal(free.route, "head-tree");
  assert.equal(free.root, "/srv/proj/.worktrees/stampOwner");
  assert.match(free.why, /carries no tracked change, so the branch is re-aligned there, in place/);

  // BUT NOT WHEN SOMEBODY IS WORKING IN IT: a tracked change is not a tree to rewrite.
  const dirty = alignRoute({ branchName: "wtgui/x", prHead: head, headTree: { path: "/srv/proj/.worktrees/stampOwner" }, headTreeTracked: 2 });
  assert.equal(dirty.route, "by-ref");
  assert.equal(dirty.root, null);
  assert.match(dirty.why, /carries 2 tracked changes, so it is not free/);
  assert.match(dirty.why, /by REF in a scratch tree of the landing's own/);
  assert.match(dirty.why, new RegExp(`refs/heads/${head} is pushed to the remote by lease`));

  // A LOCKED TREE IS NOT FREE even with nothing in it (git's own hands-off).
  assert.equal(alignRoute({ branchName: "wtgui/x", prHead: head, headTree: { path: "/srv/proj/t", locked: true } }).route, "by-ref");
  assert.match(alignRoute({ branchName: "wtgui/x", prHead: head, headTree: { path: "/srv/proj/t", locked: true } }).why, /is locked/);

  // NOBODY HOLDS IT: by ref, and the sentence says so rather than calling a tree free.
  const nobody = alignRoute({ branchName: "wtgui/x", prHead: head, headTree: null });
  assert.equal(nobody.route, "by-ref");
  assert.match(nobody.why, /no worktree of this repository holds/);

  // THE PRIMARY CHECKOUT IS NEVER WRITTEN (bug 20): the branch checked out there has no tree this run may write in.
  const primary = "/srv/proj";
  const atPrimary = alignRoute({ branchName: "wtgui/x", prHead: head, headTree: { path: "/srv/proj" }, primary });
  assert.equal(atPrimary.route, "by-ref", "a landing never re-aligns a branch in the primary checkout");
  assert.match(atPrimary.why, /is the primary checkout, which a landing never writes/);
  // ... and a trailing separator is the same checkout, not a second one.
  assert.match(alignRoute({ branchName: "wtgui/x", prHead: head, headTree: { path: "/srv/proj/" }, primary: "/srv/proj" }).why, /primary checkout/);

  // NO HEAD BRANCH AT ALL: the one answer that cannot act, and it is not a silent by-ref.
  const none = alignRoute({ branchName: "wtgui/x", prHead: null });
  assert.equal(none.route, "none");
  assert.match(none.why, /names no head branch/);
});

// THE REFUSAL THAT HAS A WAY FORWARD (queue row 1720). The measured refusal was already good and named nothing to do
// next, which is what cost the board an hour: each shape below ends on one tree and one command.
test("a re-align refusal names the tree and the command that finish the landing", () => {
  const head = "20261230_1844_ASSISTANT-3_stampOwner";
  const tree = "/srv/proj/.worktrees/20261230_1844_ASSISTANT-3_stampOwner";

  // THE TREE THAT HOLDS IT: the same command, there, and no cross-tree route.
  const there = realignNextMove({ prHead: head, headTree: { path: tree }, pr: 1762 });
  assert.match(there, /npm run land:pr -- 1762/);
  assert.ok(there.includes(tree), there);
  assert.match(there, /the tree that holds 20261230_1844_ASSISTANT-3_stampOwner/);

  // NO TREE: two ways of getting one, both named - cut one, or wait for the branch to stop moving.
  const nowhere = realignNextMove({ prHead: head, pr: 1762 });
  assert.ok(nowhere.includes(`git worktree add <dir> ${head}`), nowhere);
  assert.match(nowhere, /npm run land:pr -- 1762/);
  assert.match(nowhere, /once 20261230_1844_ASSISTANT-3_stampOwner has stopped moving/);

  // THE PRIMARY IS NOT OFFERED AS THE PLACE TO RUN (bug 20): the next move names a tree, never that checkout.
  const atPrimary = realignNextMove({ prHead: head, headTree: { path: "/srv/proj" }, pr: 1762, primary: "/srv/proj" });
  assert.ok(!atPrimary.includes("in /srv/proj,"), atPrimary);
  assert.match(atPrimary, /git worktree add/);

  // A PR WITH NO NUMBER STILL NAMES A COMMAND rather than printing "null".
  assert.match(realignNextMove({ prHead: head }), /npm run land:pr -- <n>/);
});

// BUG #15 (queue row 1601): THE RED PRE-FLIGHT IS JUDGED BEFORE THE BASE IS READ AGAIN, and there is no answer it can
// give that turns into a merge. Measured on PR #1685 attempt 1, where the re-read saw a quiet base - because the
// receipt had already read the base the merge landed on - and the lander merged on the red. The end-to-end half is in
// the repository file: a base that really moves between the alignment's read and the receipt's rebase.
test("a red pre-flight refuses the merge whatever the base re-read then says, and a receipt that could not be taken is the same refusal", () => {
  // GREEN IS THE ONLY MERGE. No line to print, exactly the single pass it always was.
  const green = preflightVerdict({ ok: true, receipt: { ok: true, reds: [] }, path: "state/landing-receipts/pr-7-jtest-sandbox.json" });
  assert.equal(green.action, "proceed");
  assert.equal(green.why, null, "a green pre-flight prints nothing");

  // RED REFUSES, names the finding, and says the re-read cannot overturn it.
  const red = preflightVerdict({
    ok: false,
    receipt: { ok: false, reds: [{ kind: "rebase", message: "the branch does not rebase cleanly onto origin/main" }] },
    path: "state/landing-receipts/pr-7-jtest-sandbox.json",
  });
  assert.equal(red.action, "refuse");
  assert.match(red.why, /the pre-flight is RED on 1 finding/);
  assert.match(red.why, /the branch does not rebase cleanly onto origin\/main/);
  assert.match(red.why, /a red pre-flight is never merged on, whatever the base re-read then says/);
  assert.match(red.why, /nothing was merged/);
  assert.match(red.why, /pr-7-jtest-sandbox\.json/, "the refusal names the receipt on disk");

  // TWO FINDINGS ARE COUNTED, not collapsed into one.
  const two = preflightVerdict({ ok: false, receipt: { reds: [{ message: "one" }, { message: "two" }] } });
  assert.equal(two.action, "refuse");
  assert.match(two.why, /RED on 2 findings \(one\)/);

  // NO RECEIPT IS AN UNPROVED TREE: the same refusal, with the reason the step could not produce one.
  const none = preflightVerdict({ ok: false, receipt: null, error: "the worktree could not be created" });
  assert.equal(none.action, "refuse");
  assert.match(none.why, /produced no receipt \(the worktree could not be created\)/);
  assert.match(none.why, /an unproved tree is not merged/);

  // A RECEIPT THAT SAYS NOTHING IS STILL NOT A GREEN ONE, and a caller that forgot every field is refused rather
  // than read as the proceed the default `ok = false` would otherwise be argued out of.
  const bare = preflightVerdict({});
  assert.equal(bare.action, "refuse");
  assert.match(bare.why, /produced no receipt/);
});

// THE READ-BACK AFTER THE MERGE IS A PHASE WITH A STATED RETRY (queue row 1839), pinned here where the retry policy
// lives rather than only in the repository half: the count, the wait, the two shapes that count as a failed read (a
// throw and an answer with no merge commit), and the one line that reports a recovery. The receipt's own wording -
// FAILED, NOT GREEN, and the stale file - is pinned end to end in test/land-pr-repo.test.js, on a real landing.
test("the read-back after the merge retries a stated number of times, a stated wait apart, and only MERGED with a merge commit ends it", () => {
  assert.equal(READBACK_ATTEMPTS, 3, "the stated number of reads");
  assert.equal(READBACK_WAIT_MS, 1500, "the stated wait between them");
  const merged = { number: 7, state: "MERGED", merged: true, mergeCommit: "a".repeat(40) };

  // A READ THAT THROWS EVERY TIME: the stated reads, the stated waits BETWEEN them, and the last reason as the answer.
  let reads = 0;
  const slept = [];
  const failed = readBackMerged({
    read: () => {
      reads += 1;
      const e = new Error("boom");
      e.stderr = "fatal: HTTP 502: unexpected EOF";
      throw e;
    },
    sleep: (ms) => slept.push(ms),
  });
  assert.equal(reads, READBACK_ATTEMPTS, "every attempt really read");
  assert.equal(failed.ok, false);
  assert.equal(failed.ran, READBACK_ATTEMPTS);
  assert.deepEqual(slept, [READBACK_WAIT_MS, READBACK_WAIT_MS], "one stated wait between each pair of reads, and none after the last");
  assert.match(failed.why, /HTTP 502/, "the reason is kept, so the receipt can name it");

  // AN ANSWER THAT IS NOT MERGED IS THE SAME FACT as a throw: the merge commit is not in hand, so it is retried too.
  const open = readBackMerged({ read: () => ({ number: 7, state: "OPEN", merged: false, mergeCommit: null }), sleep: () => {} });
  assert.equal(open.ok, false);
  assert.equal(open.reads.length, READBACK_ATTEMPTS);
  assert.match(open.why, /it reads OPEN with no merge commit/);

  // A TRANSIENT FAILURE THAT RECOVERS: the trail keeps what the first read answered, and the line says what the wait bought.
  const trail = [{ number: 7, state: "OPEN", merged: false, mergeCommit: null }, merged];
  let at = 0;
  const waited = [];
  const back = readBackMerged({ read: () => trail[at++], sleep: (ms) => waited.push(ms) });
  assert.equal(back.ok, true);
  assert.equal(back.ran, 2, "it stopped reading as soon as the answer carried the merge");
  assert.deepEqual(waited, [READBACK_WAIT_MS]);
  assert.match(readBackLine(back), /^land-pr: the pull request read-back recovered on read 2 of 3 after 1\.5 s - PR #7 reads MERGED at aaaaaaa; the first read it reads OPEN with no merge commit$/);

  // A FIRST-READ SUCCESS IS NOT NEWS, and it must not wait at all.
  const first = readBackMerged({ read: () => merged, sleep: () => assert.fail("a first read that answered must not wait") });
  assert.equal(first.ran, 1);
  assert.equal(readBackLine(first), null);
});

// ---------- the base that moves under a landing (queue row 1825) ----------
//
// Two decisions close this row and both are pure, so both are pinned here: the wait an UNKNOWN answer earns, and the
// repair a CONFLICTING one earns. The repository half - a stand-in host whose field flips UNKNOWN to MERGEABLE while
// the run waits, a base that moves over the branch's number after the lander's own realignment, a real conflict and
// the bound - is in test/land-pr-repo.test.js, driven through a real `node tools/land-pr.mjs` in a real repository.

// A host read plus a fake clock, so a wait is arithmetic instead of a sleep: every read costs `ms`, every sleep is
// recorded, and the trail the landing prints is built from exactly these two.
const fakeHost = (views, { ms = 250 } = {}) => {
  const clock = { t: 0 };
  const sleeps = [];
  let at = 0;
  const host = {
    sleeps,
    get reads() {
      return at;
    },
    now: () => clock.t,
    sleep: (wait) => {
      sleeps.push(wait);
      clock.t += wait;
    },
    read: () => {
      const view = views[Math.min(at, views.length - 1)];
      at += 1;
      clock.t += ms;
      return view;
    },
  };
  return host;
};

const viewAt = (mergeable, mergeStateStatus, over = {}) => ({
  number: 7,
  url: "https://github.com/JTest/sandbox/pull/7",
  state: "OPEN",
  merged: false,
  mergeCommit: null,
  base: "main",
  head: "feature",
  headCommit: "c".repeat(40),
  mergeable,
  mergeStateStatus,
  ...over,
});

// THE JOB'S FIRST HALF: an UNKNOWN answer is waited on, on a stated interval, until a verdict arrives or the bound is
// spent - and the landing says which happened. The bound is the post-push settle's own backoff, reused rather than
// invented, so one stated interval is stated once.
test("an UNKNOWN answer is waited on: the wait ends on the first verdict or at the stated bound, and it says what it read", () => {
  assert.deepEqual([...MERGE_COMPUTE_WAITS_MS], [2000, 4000, 8000], "the stated interval: 2 s, 4 s, 8 s - 14 s in all");
  assert.equal(MERGE_COMPUTE_WAITS_MS, SETTLE_WAITS_MS, "one interval for the field, taken from the settle it already had");

  // 1. UNKNOWN, UNKNOWN, MERGEABLE: the answer arrives while the landing waits, and the wait stops there.
  const host = fakeHost([viewAt("UNKNOWN", "UNKNOWN"), viewAt("UNKNOWN", "UNKNOWN"), viewAt("MERGEABLE", "CLEAN")]);
  const settled = waitForMergeable({ read: host.read, sleep: host.sleep, now: host.now });
  assert.deepEqual(host.sleeps, [2000, 4000], "the backoff, and nothing more once a verdict arrived");
  assert.equal(host.reads, 3, "three reads: the first, and two on the backoff");
  assert.equal(settled.unknown, false);
  assert.equal(settled.waited, true);
  assert.equal(settled.settled, true);
  assert.equal(settled.wroteHead, false, "this wait is not about a head this run wrote");
  assert.deepEqual(settled.polls.map((p) => p.mergeable), ["UNKNOWN", "UNKNOWN", "MERGEABLE"]);
  // AND THE LINE SAYS WHAT IT WAITED FOR, on the same trail the refusal uses.
  const line = computeWaitLine(settled);
  assert.match(line, /^land-pr: GitHub had not computed PR #7's mergeability, so this run waited on it rather than refusing: 3 reads over \d\.\ds \(backoff 2s, 4s, 8s\):/);
  assert.match(line, /UNKNOWN for head ccccccc, .*MERGEABLE \(mergeStateStatus CLEAN\) for head ccccccc$/);

  // 2. STILL UNKNOWN WHEN THE BOUND IS SPENT: the whole 14 s, and the plan's own refusal then quotes exactly this.
  const stuck = fakeHost([viewAt("UNKNOWN", "UNKNOWN")]);
  const spent = waitForMergeable({ read: stuck.read, sleep: stuck.sleep, now: stuck.now });
  assert.deepEqual(stuck.sleeps, [2000, 4000, 8000], "three waits and no more: a wait with no bound is a sleep-poll");
  assert.equal(stuck.reads, 4, "the first read plus one after each wait");
  assert.equal(spent.unknown, true);
  assert.equal(spent.settled, true);
  assert.equal(computeWaitLine(spent), null, "no verdict is not a success line");
  const refused = landPrPlan({ pr: viewAt("UNKNOWN", "UNKNOWN"), base: "main", settle: spent, branch: "feature" });
  assert.equal(refused.action, "refuse");
  assert.equal(refused.code, "unknown");
  assert.match(refused.why, /has not finished computing whether PR #7 can merge/);
  assert.match(refused.why, /pushed no head; it waited on GitHub's own computation - 4 reads over \d+\.\ds \(backoff 2s, 4s, 8s\)/);
  assert.doesNotMatch(refused.why, /read once, with no waiting/, "a wait that happened is never reported as no wait");

  // 3. A FIRST READ THAT IS ALREADY A VERDICT WAITS NOT AT ALL, and a verdict that refuses ends the wait just as fast:
  //    the wait is for the field to be COMPUTED, never for it to say yes.
  const quick = fakeHost([viewAt("MERGEABLE", "CLEAN")]);
  const none = waitForMergeable({ read: quick.read, sleep: quick.sleep, now: quick.now });
  assert.deepEqual(quick.sleeps, [], "a computed answer is not waited on");
  assert.equal(none.waited, false);
  assert.equal(computeWaitLine(none), null, "a first read that agreed is not news");
  for (const [mergeable, state] of [["CONFLICTING", "DIRTY"], ["MERGEABLE", "DIRTY"]]) {
    const verdict = fakeHost([viewAt(mergeable, state), viewAt("MERGEABLE", "CLEAN")]);
    const got = waitForMergeable({ read: verdict.read, sleep: verdict.sleep, now: verdict.now });
    assert.deepEqual(verdict.sleeps, [], `${mergeable}/${state} is an answer, so it is not waited on`);
    assert.equal(got.unknown, false);
    assert.equal(verdict.reads, 1);
  }

  // 4. THE SAME RECORD, TOLD AS THE PLAN'S REFUSAL TELLS IT: the sentence names every read and the head each described.
  const sentence = settleSentence(spent);
  assert.match(sentence, /^this run pushed no head; it waited on GitHub's own computation - 4 reads over \d+\.\ds \(backoff 2s, 4s, 8s\): 0\.3s UNKNOWN for head ccccccc/);
  assert.equal(settleSentence(null), "that answer was read once, with no waiting: this run pushed no head, so a CONFLICTING answer served before GitHub recomputed cannot be told from a real conflict");
});

// THE JOB'S SECOND HALF: a conflict over the files the landing rewrites is re-aligned and retried, against one stated
// bound, with what moved named both ways; a conflict over anything else is refused and is NEVER re-aligned; and the
// last attempt is a refusal that names the bound, the shas and the remedy.
test("a conflict over the files the landing writes re-aligns to the bound, and a real conflict refuses instead", () => {
  assert.equal(CONFLICT_ATTEMPTS, 3, "the stated bound: three realignments for the whole run");
  assert.equal(CONFLICT_ATTEMPTS, BASE_REREAD_ROUNDS, "the same judgement the receipt-time realignment makes");
  const FROM = "a".repeat(40);
  const TO = "b".repeat(40);
  const moved = { pr: 7, movedFrom: FROM, movedTo: TO, baseRef: "origin/main" };

  // 1. THE LANDING'S OWN TWO FILES: realign, and say which attempt this is and what moved.
  const first = conflictRepair({ ...moved, code: "CONFLICTING", paths: ["package.json"], attempt: 0 });
  assert.equal(first.action, "realign");
  assert.equal(first.attempt, 1);
  assert.match(first.why, /PR #7 is CONFLICTING over package\.json, which is a file this landing rewrites itself/);
  assert.match(first.why, /origin\/main moved from aaaaaaa to bbbbbbb/);
  assert.match(first.why, /attempt 1 of 3/);
  assert.match(first.why, /re-derived from the base as it now is/, "the number is re-derived on every realign, and never written here");
  const both = conflictRepair({ ...moved, paths: ["CHANGELOG.md", "package.json"], attempt: 1 });
  assert.equal(both.action, "realign");
  assert.equal(both.attempt, 2);
  assert.match(both.why, /are files this landing rewrites itself/);
  // A DIRTY branch is the same conflict read from the other field, and its sentence says which field.
  assert.match(conflictRepair({ ...moved, code: "DIRTY", paths: ["package.json"] }).why, /is DIRTY \(mergeStateStatus DIRTY\) over package\.json/);

  // 2. THE BOUND, SPENT: refused by name - the attempts, the bound, both shas and the exact remedy.
  const spent = conflictRepair({ ...moved, paths: ["package.json"], attempt: CONFLICT_ATTEMPTS });
  assert.equal(spent.action, "refuse");
  assert.equal(spent.code, "attempts");
  assert.match(spent.why, /still reads CONFLICTING over package\.json after 3 re-alignments \(the bound is 3\)/);
  assert.match(spent.why, /origin\/main moved from aaaaaaa to bbbbbbb/);
  assert.match(spent.why, /nothing was merged/);
  assert.match(spent.why, /Remedy: git fetch origin main/);
  assert.match(spent.why, /git log --oneline HEAD\.\.origin\/main/);
  assert.match(spent.why, /npm run land:pr -- 7 again/);
  assert.match(conflictRepair({ ...moved, paths: ["package.json"], attempt: 99 }).why, /after 99 re-alignments \(the bound is 3\)/);

  // 3. A REAL CONFLICT: the same lines changed on both sides, refused with the paths and the remedy, at any attempt -
  //    including the first, which is the whole of the hard limit: nothing is forced and no attempt is spent.
  for (const attempt of [0, 1, CONFLICT_ATTEMPTS]) {
    const real = conflictRepair({ ...moved, paths: ["lib/capability.js"], attempt });
    assert.equal(real.action, "refuse", `attempt ${attempt}`);
    assert.equal(real.code, "real-conflict");
    assert.match(real.why, /PR #7 is CONFLICTING over lib\/capability\.js, and lib\/capability\.js is not a file this landing rewrites/);
    assert.match(real.why, /the same lines changed on both sides/);
    assert.match(real.why, /will not force one \(origin\/main moved from aaaaaaa to bbbbbbb\)/);
    assert.match(real.why, /rebase the branch onto origin\/main by hand, resolve lib\/capability\.js/);
  }
  // ONE foreign path is enough, and only it is named as the one to resolve - the landing's own files are not the work.
  const mixed = conflictRepair({ ...moved, paths: ["package.json", "lib/x.js", "CHANGELOG.md"] });
  assert.equal(mixed.code, "real-conflict");
  assert.match(mixed.why, /resolve lib\/x\.js, push it and run this again/);

  // 4. A CONFLICT THIS CLONE CANNOT SEE: its own merge of the base and the branch is clean, so the answer is the
  //    host's stale one and a realignment would spend an attempt proving nothing.
  const clean = conflictRepair({ ...moved, paths: [] });
  assert.equal(clean.action, "refuse");
  assert.equal(clean.code, "clean-locally");
  assert.match(clean.why, /this clone's own merge of origin\/main and the re-aligned branch is clean and names no conflicting path/);
  assert.match(clean.why, /gh pr view 7/);

  // 5. NO PATHS AT ALL BECAUSE GIT COULD NOT ANSWER: never a realign on a guess.
  const unread = conflictRepair({ ...moved, paths: null, readError: "git merge-tree did not run - fatal: bad object" });
  assert.equal(unread.action, "refuse");
  assert.equal(unread.code, "unreadable-conflict");
  assert.match(unread.why, /paths it conflicts over could not be read - git merge-tree did not run/);
  assert.match(unread.why, /does not re-align a branch on a guess/);

  // 6. WHAT MOVED, WHEN IT DID NOT MOVE OR CANNOT BE COMPARED: the sentence says which, from the shas it was given.
  assert.match(conflictRepair({ pr: 7, paths: ["package.json"], movedFrom: TO, movedTo: TO }).why, /origin\/main is still bbbbbbb/);
  assert.match(conflictRepair({ pr: 7, paths: ["package.json"] }).why, /origin\/main could not be compared with the base this branch was cut from/);
  assert.match(conflictRepair({ pr: 7, paths: ["package.json"], movedFrom: FROM, movedTo: TO, baseRef: "upstream/trunk" }).why, /upstream\/trunk moved from/);
  // The fetch the remedy names follows the ref spelling it was read at, rather than inventing "origin".
  assert.match(conflictRepair({ pr: 7, paths: ["package.json"], attempt: 3, movedFrom: FROM, movedTo: TO, baseRef: "upstream/trunk" }).why, /Remedy: git fetch upstream trunk/);

  // 7. AND THE PLAN IS UNTOUCHED BY ANY OF THIS: its conflict refusals still carry their own code, so the alignment
  //    still runs for the one it settles and a real conflict still refuses before the merge.
  const plan = landPrPlan({ pr: viewAt("CONFLICTING", "DIRTY"), base: "main", branch: "feature" });
  assert.equal(plan.code, "conflicting");
  assert.match(plan.why, /rebase it onto main, force-push and run this again/);
  assert.equal(mergeUnknown(viewAt("UNKNOWN", "CLEAN")), true, "either field reading UNKNOWN is not-yet");
  assert.equal(mergeUnknown(viewAt("MERGEABLE", "UNKNOWN")), true);
  assert.equal(mergeUnknown(viewAt("MERGEABLE", "CLEAN")), false);
  assert.equal(mergeUnknown(viewAt("CONFLICTING", "DIRTY")), false);
});
