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
import { changelogOnlyDelta, changelogLine, foldSentence, landPrPlan, mergeRead, parseArgs, readPullRequest, rebaseRefused, releaseCount, rewriteParents, salvageFoldPlan, verifyMergedTree } from "../tools/land-pr.mjs";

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
