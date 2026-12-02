// WHICH KIND A BRIEF NAMES: the inference a brief gets when no KIND is stated, driven over real brief texts. No live
// cut reads it - `planCut` validates the stated word - but the review rank below is the rule it must keep.
//
// The rule is lib/branch-kind.js `inferKindFromBrief`: a brief that NAMES CODE or LANDING WORK is implementation, a
// brief that NAMES REVIEW WORK is research whatever else it names, and anything else is research. "Names code" is the
// reader's own list - one of the verbs implement, fix, add, change, refactor, patch, rename, upgrade, wire, build,
// test; a file path with a known extension; or a commit. It is deliberately not a semantic reading of the sentence: a
// brief that says "research the code" is research, because the verb is research and nothing in it names a thing to
// change.
//
// A REVIEW VERB OUTRANKS EVERY LANDING VERB (the reader's decision of 2026-12-02): the PR, the merge, the push or the
// version bump a review brief names is the OBJECT being reviewed, not work to land. So "Review IT/sales-web PR 3"
// infers research while "land PR 12", "fix lib/x.js" and "push the branch" stay implementation.
//
// The texts below are the shapes this board's briefs actually take: a LANDING block that orders a build, a commit
// subject from this repository's own log, a queue row that asks a question, an investigation that names a report, and
// the near-misses ("addendum", "testament", a person called Chang, "preview") that a loose stem match would get wrong.
import assert from "node:assert/strict";
import test from "node:test";

import { inferKindFromBrief, reviewSignal } from "../lib/branch-kind.js";

const IMPLEMENTATION = [
  // This worktree's own opening line, verb and all.
  "LANDING: this worktree is on wtgui/build-the-three-tree-kinds-and-the-f44376. Build the three tree kinds and the policy layer the reader designed on 2026-11-26.",
  // Commit subjects from this repository's log.
  "fix(permissions): a run's own approval reaches the permission history",
  "fix(roles): the manager drives every agent to its landing, not always a PR",
  // The verbs the reader named, one per case.
  "Implement the turnover policy in the project settings.",
  "Add a test for the push gate.",
  "Change the kind chip so it draws all three letters.",
  "Refactor the permission history into one store and change the route.",
  "Patch lib/remote-writes.js so a kind ask parks the card.",
  "Rename the tab to Waves and wire the new route.",
  "Upgrade the Node floor to 22 and rebuild the container.",
  "Wire the new turnover route into the mount table.",
  "Build the panel's own report page.",
  "Test the push gate against a local-only tree.",
  // A file path with an extension, with and without a directory.
  "lib/push-permissions.js needs the new local-only list.",
  "The behaviour lives in lib/branch-policy.js and README.md is out of date.",
  "fix lib/x.js",
  // A commit, by the word and by a sha written beside it.
  "The commit 4e8c371e is missing from main - cherry-pick it.",
  "Please commit the draft as it stands and report the sha.",
  // A LANDING VERB makes it a landing brief whatever the opening words say: a row that opens like a research brief
  // and only says "push and open the PR" at the end used to be cut as research, at the repo root.
  "Row #402 is the complete brief. When the work is done, push the branch and open the PR.",
  "Read the report, then land this on the turnover branch.",
  "land PR 12",
  "push the branch",
  // A near-miss on the review list: "preview" is not "review", so this brief is still landing work.
  "Preview the new layout before it lands.",
];

const RESEARCH = [
  // Queue rows that ask a question.
  "Read your queue row 292 first - it carries the report the reader wants.",
  "Research how the push guard decides a branch, and write up what you find.",
  "Investigate why the permission button stays at zero while a request is parked, and report the cause.",
  "What is the difference between a turnover tree and a research tree? Answer in the chat.",
  // Near-misses a loose stem match would misread as code words.
  "Write an addendum to the README about the roster.",
  "The testament of the old guard, in prose.",
  "Ask Chang what the board says about the roster.",
  // A landing verb that is naming the MACHINERY, not ordering an action: the word after it is a panel noun.
  "Research how the push guard decides a branch, and write up what you find.",
  "Why does the merge status read stale while the row says running?",
  // A brief that says "code" but names nothing to change.
  "Answer a question about the code.",
  // A REVIEW VERB is research even when the brief names a PR, a merge, a push, a version bump or a file path: what it
  // names is the object under review, not work to land.
  "Review IT/sales-web PR 3 - Abbott",
  "Review the diff of PR 12 and report what you find.",
  "Audit the push gate and write up the gaps.",
  "Inspect lib/x.js and say why the row reads stale.",
  "A read-only pass over the merge setting.",
  "Critique this plan: it lands by PR and bumps the version.",
  "Nothing at all is the quiet answer.",
  "",
  "   ",
];

test("a brief that names code is an implementation tree", () => {
  for (const text of IMPLEMENTATION) {
    assert.equal(inferKindFromBrief(text), "implementation", `expected implementation for: ${text.slice(0, 80)}`);
  }
});

test("a brief that names nothing to change is a research tree", () => {
  for (const text of RESEARCH) {
    assert.equal(inferKindFromBrief(text), "research", `expected research for: ${text.slice(0, 80)}`);
  }
});

test("a review verb is named by the brief, and it decides the kind even over a landing verb", () => {
  // The word itself, reported the way the record's `why` quotes it.
  assert.equal(reviewSignal("Review IT/sales-web PR 3 - Abbott"), "review");
  assert.equal(reviewSignal("audited the branch policy last week"), "audited");
  assert.equal(reviewSignal("a read-only pass over the merge setting"), "read-only");
  // The near-misses stay quiet: a stem would call these reviews.
  assert.equal(reviewSignal("Preview the new layout before it lands."), "");
  assert.equal(reviewSignal("The reviewer left a note."), "");
  assert.equal(reviewSignal(""), "");
  // The reader's example, with the landing words it names: PR is the object, not the order.
  assert.equal(inferKindFromBrief("Review IT/sales-web PR 3 - Abbott"), "research");
  assert.equal(inferKindFromBrief("Audit the push gate, then push the branch and open the PR."), "research");
  // …and the same briefs without a review verb are landing work, exactly as they were.
  assert.equal(inferKindFromBrief("IT/sales-web PR 3 - Abbott"), "implementation");
  assert.equal(inferKindFromBrief("Push the branch and open the PR."), "implementation");
});

test("the inference is pure and total: every string answers one of the three kinds", () => {
  for (const value of [undefined, null, 0, {}, [], "x"]) {
    const kind = inferKindFromBrief(value);
    assert.ok(kind === "research" || kind === "implementation", `${JSON.stringify(value)} answers a kind`);
  }
  // A huge brief is read by the same rule, not by its length.
  assert.equal(inferKindFromBrief(`${"prose ".repeat(400)}fix the bug`), "implementation");
});
