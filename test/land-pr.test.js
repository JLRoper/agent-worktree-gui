// The landing's DECISIONS, pinned where they are made: what the arguments mean, what a PR's view reduces to, which
// states refuse before anything is merged, how the merged tree is proved, and how a salvage commit is folded.
//
// This is the PURE half of the gate. It touches no repository: no spawn, no temp directory, no fixture. It is the
// half a developer runs on every edit, and on this host it is about a second: `node --test test/land-pr.test.js`.
// The repository half - the 16 cases that need a real repository, a linked worktree, a stand-in gh and a landing -
// lives in test/land-pr-repo.test.js. node --test runs each FILE in its own process and in parallel, so the two
// halves overlap instead of queueing; that split is the whole point.
//
// The defect both files are about: `gh pr merge --rebase --admin` bypasses the pre-push render, so a landing that
// stopped at the merge left CHANGELOG.md stale at 1.53.6, at 1.60.0 through 1.60.3, at 1.65.0 and at 1.65.3.
// The fix is one command that does both, and the refusals are the part that has to happen FIRST: a merge that
// cannot be followed by its render is worse than no merge, because nobody then owns the render.
import assert from "node:assert/strict";
import test from "node:test";
import { BASE_REREAD_ROUNDS, baseRereadVerdict, changelogOnlyDelta, changelogLine, foldSentence, landPrPlan, landingReportRefusal, landingVerdict, mergeRead, parseArgs, preflightVerdict, readPullRequest, rebaseRefused, releaseCount, renderState, rewriteParents, salvageFoldPlan, stepLine, strandedTagRefusal, tagState, verifyMergedTree, RENDER_STEP, TAG_STEP, CHECK_STEP, allLandingOwned, droppedBranchPaths } from "../tools/land-pr.mjs";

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
  assert.deepEqual(mergeRead(open), { mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" });

  const merged = readPullRequest({ number: 7, state: "MERGED", mergeCommit: { oid: "abc1234def" }, baseRefName: "main" });
  assert.equal(merged.merged, true);
  assert.equal(merged.mergeCommit, "abc1234def");

  // A view that carries neither field is not "fine": it reads UNKNOWN, the same as GitHub mid-computation.
  const bare = readPullRequest({ number: 7, state: "OPEN", baseRefName: "main" });
  assert.deepEqual(mergeRead(bare), { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" });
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
  primaryBranch: "main",
  tracked: 0,
  ahead: 0,
  behind: 2,
};

test("landPrPlan merges only a checkout it could then render, and every refusal names the reason", () => {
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

  const onBranch = landPrPlan({ ...ok, primaryBranch: "wtgui/somewhere" });
  assert.match(onBranch.why, /primary checkout is on wtgui\/somewhere, not main/);

  const tracked = landPrPlan({ ...ok, tracked: 2, dirtyLines: [" M package.json", "M lib/x.js"] });
  assert.match(tracked.why, /2 tracked changes \( M package\.json; M lib\/x\.js\)/);

  const ahead = landPrPlan({ ...ok, ahead: 1 });
  assert.match(ahead.why, /1 commit main does not have/);

  assert.equal(landPrPlan({ pr: null }).action, "refuse");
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
  assert.doesNotMatch(unknown.why, /CONFLICTING|DIRTY/);

  // A merged PR is exempt: GitHub stops computing it, so skip-merge must not be turned into an UNKNOWN refusal.
  const merged = landPrPlan({ ...ok, pr: { ...ok.pr, state: "MERGED", merged: true, mergeCommit: "abc1234def", mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" } });
  assert.equal(merged.action, "skip-merge");
});

test("an already-merged PR skips the merge and leaves only the fast-forward and the render", () => {
  const merged = landPrPlan({ ...ok, pr: { number: 7, state: "MERGED", base: "main", merged: true, mergeCommit: "abc1234def" } });
  assert.equal(merged.action, "skip-merge");
  assert.match(merged.why, /already MERGED at abc1234/);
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
  assert.equal(landPrPlan({ ...ok, primaryBranch: "feature" }).code, "primary-branch");
  assert.equal(landPrPlan({ ...ok, tracked: 1, dirtyLines: ["M lib/x.js"] }).code, "tracked");
  assert.equal(landPrPlan({ ...ok, ahead: 1 }).code, "ahead");
  assert.equal(landPrPlan({ ...ok, pr: { ...ok.pr, state: "CLOSED" } }).code, "closed");
  assert.equal(landPrPlan({ ...ok, pr: { ...ok.pr, base: "trunk" } }).code, "base");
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
