// A TURNOVER NAME THAT LANDED IS MARKED, KEPT AND NO LONGER EXPLAINED (queue row 1390).
//
// THE MEASUREMENT THIS FILE EXISTS FOR. agent-worktree-gui names its turnover branches in config.json, and here the
// turnover branch is what merges into main, so the host deletes a merged pull request's head. Measured 2026-12-22 on the
// live store: 170 names, 70 live, 100 that resolve nowhere, and the bar spent 28,407 characters of the chip's title
// explaining the 100 as a lost tip - one 250-character sentence each. The names cannot be dropped: a branch name in this
// list is the parent record that hangs child trees under their container (`parents.json`, `branch-parents.json` read
// exactly these names), so what was missing is the FACT that says why the branch is gone.
//
// WHAT IS PINNED HERE, one claim per test:
//
//   1. an entry is `{ branch, key, releasedAt, releasedPr }`, and a save that sends a date that is not a date, or a
//      number that is not an integer, is REFUSED rather than stored;
//   2. a merged pull request whose head sha is the entry's recorded tip stamps it, and the entry is written back as an
//      object that still carries its key;
//   3. the refusal that makes the stamp honest: a branch that still resolves is NEVER stamped, a pull request whose head
//      sha is not the entry's tip is not its landing, and a closed pull request is not a merge;
//   4. the resolver answers such an entry as RELEASED (not absent, not offered), and the view carries it beside the
//      offered list so the page can draw one grey row;
//   5. nothing clears the stamp by itself: the prune keeps a released name even when no tip was ever recorded, and a save
//      that does not mention the stamp keeps it (the writer's carry-over is exercised in test/project-turnover.test.js).
import assert from "node:assert/strict";
import test from "node:test";

import {
  projectTurnoverRow,
  releasedAtFrom,
  releasedEntry,
  releasedFields,
  releasedPrFrom,
  turnoverBranchesOf,
  validateReleasedAt,
  validateReleasedPr,
  validateTurnoverBranches,
} from "../lib/project-turnover.js";
import { deadTurnoverEntries } from "../lib/turnover-prune.js";
import { resolveTurnoverRefs, turnoverReleaseLine, turnoverView } from "../lib/turnover-ref.js";
import { mergedPr, releaseStampFor, releaseStamps, withReleaseStamps } from "../lib/turnover-release.js";

const AT = "2026-12-17T01:10:10.000Z";
const MERGED_AT = "2026-12-17T01:10:10.000Z";
const TIP = "a".repeat(40);
const OTHER = "b".repeat(40);

const pr = (number, headRefName, headRefOid, extra = {}) => ({ number, state: "MERGED", mergedAt: MERGED_AT, headRefName, headRefOid, ...extra });

// ---- 1. the entry shape and its refusals ---------------------------------------------------------------------------
test("a release stamp is read forgivingly and written only as a date and an integer", () => {
  assert.equal(releasedAtFrom(MERGED_AT), MERGED_AT);
  assert.equal(releasedAtFrom("last Tuesday"), "");
  assert.equal(releasedAtFrom(null), "");
  assert.equal(releasedPrFrom(1294), 1294);
  assert.equal(releasedPrFrom("1294"), 1294);
  assert.equal(releasedPrFrom(1294.5), 0);
  assert.equal(releasedPrFrom("0"), 0);
  assert.deepEqual(releasedFields({ releasedAt: MERGED_AT, releasedPr: 1294 }), { releasedAt: MERGED_AT, releasedPr: 1294 });
  assert.deepEqual(releasedFields({}), {});

  assert.equal(validateReleasedAt(MERGED_AT).releasedAt, MERGED_AT);
  assert.match(validateReleasedAt("2026-12-17").releasedAt, /^2026-12-17T00:00:00\.000Z$/, "a date is normalised to its instant");
  assert.match(validateReleasedAt("a merged pull request").error, /releasedAt must be the ISO time/);
  assert.equal(validateReleasedPr("1294").releasedPr, 1294);
  assert.match(validateReleasedPr("1294.5").error, /releasedPr must be the pull request's number as an integer/);
  assert.match(validateReleasedPr(-1).error, /releasedPr must be/);

  // The list the writer stores: the stamp survives validation, and an entry that carries one is an object, not a string.
  const checked = validateTurnoverBranches([
    { branch: "landed-one", key: "task 1", releasedAt: MERGED_AT, releasedPr: 1294 },
    "still-a-string",
  ]);
  assert.equal(checked.error, undefined);
  assert.deepEqual(checked.entries, [{ branch: "landed-one", key: "task 1", releasedAt: MERGED_AT, releasedPr: 1294 }, { branch: "still-a-string" }]);
  const row = projectTurnoverRow(null, "demo", checked.entries);
  assert.deepEqual(row.turnoverBranches, [{ branch: "landed-one", key: "task 1", releasedAt: MERGED_AT, releasedPr: 1294 }, "still-a-string"]);
  // ...and it is read back the same way, which is what makes the stamp survive a round trip through the file.
  assert.deepEqual(turnoverBranchesOf(row), [
    { branch: "landed-one", key: "task 1", releasedAt: MERGED_AT, releasedPr: 1294 },
    { branch: "still-a-string", key: null },
  ]);
  // A file a hand edited into nonsense loses the stamp, never the branch.
  assert.deepEqual(turnoverBranchesOf({ turnoverBranches: [{ branch: "x", releasedAt: "yesterday", releasedPr: "soon" }] }), [{ branch: "x", key: null }]);
  assert.equal(validateTurnoverBranches([{ branch: "x", releasedAt: "yesterday" }]).error.includes("releasedAt must be"), true);
  assert.equal(validateTurnoverBranches([{ branch: "x", releasedPr: 12.5 }]).error.includes("releasedPr must be"), true);
});

test("releasedEntry is the one predicate: either field makes an entry released", () => {
  assert.equal(releasedEntry({ branch: "a" }), false);
  assert.equal(releasedEntry({ branch: "a", releasedAt: MERGED_AT }), true);
  assert.equal(releasedEntry({ branch: "a", releasedPr: 12 }), true);
  assert.equal(releasedEntry({ branch: "a", releasedAt: "yesterday", releasedPr: "soon" }), false);
});

// ---- 2. the stamp a merged head earns ------------------------------------------------------------------------------
test("a merged pull request at the recorded tip stamps the entry, and the name and the key are kept", () => {
  const absent = [{ branch: "20261217_0417_KEY-741984_queueReadCheap", key: "task assistant-3#1303", sha: TIP, verdict: "dropped" }];
  const { stamps, skipped } = releaseStamps({ absent, prs: [pr(1303, "20261217_0417_KEY-741984_queueReadCheap", TIP)], at: AT });
  assert.deepEqual(skipped, []);
  assert.deepEqual(stamps.map((row) => [row.branch, row.releasedPr, row.releasedAt]), [["20261217_0417_KEY-741984_queueReadCheap", 1303, MERGED_AT]]);

  const written = withReleaseStamps({ entries: [{ branch: "20261217_0417_KEY-741984_queueReadCheap", key: "task assistant-3#1303" }, { branch: "live-one", key: null }], stamps });
  assert.equal(written.applied, 1);
  assert.deepEqual(written.entries, [
    { branch: "20261217_0417_KEY-741984_queueReadCheap", key: "task assistant-3#1303", releasedAt: MERGED_AT, releasedPr: 1303 },
    { branch: "live-one", key: null },
  ]);
  // A second pass writes nothing: the stamp is already there.
  assert.equal(withReleaseStamps({ entries: written.entries, stamps }).applied, 0);
});

test("the newest merged pull request wins when a branch was landed twice, and the tip decides which one is its own", () => {
  const branch = "20261218_1148_ASSISTANT-3_inheritedRedMainTestQueueInitiativeChip";
  // #1367 merged the entry's own tip; #1368 merged a later commit under the same name.
  const both = releaseStampFor({ branch, sha: TIP }, { prs: [pr(1367, branch, TIP), pr(1368, branch, OTHER)] });
  assert.equal(both.ok, true);
  assert.equal(both.releasedPr, 1367, "the pull request whose head sha IS the recorded tip is the landing this entry names");
  // With no recorded tip the newest is the answer, and the stamp says so rather than pretending to know the commit.
  const newest = releaseStampFor({ branch }, { prs: [pr(1367, branch, TIP), pr(1368, branch, OTHER)] });
  assert.equal(newest.releasedPr, 1368);
  assert.equal(newest.byNameOnly, true);
});

// ---- 3. the refusals that keep the stamp honest --------------------------------------------------------------------
test("a branch that still resolves is never stamped, because only the resolver's absent list is offered to the rule", () => {
  // The rule is fed the resolver's own answer, so this is a property of the two together: a live branch is not absent.
  const entries = [{ branch: "live-one", key: null }, { branch: "landed-one", key: null }];
  const resolution = resolveTurnoverRefs({
    entries,
    heads: ["live-one"],
    remoteBranches: [],
    shas: { "live-one": OTHER },
    tips: { "landed-one": { branch: "landed-one", sha: TIP, at: AT } },
    at: AT,
  });
  assert.deepEqual(resolution.absent.map((row) => row.branch), ["landed-one"]);
  const { stamps } = releaseStamps({ absent: resolution.absent, prs: [pr(1, "live-one", OTHER), pr(2, "landed-one", TIP)], at: AT });
  assert.deepEqual(stamps.map((row) => row.branch), ["landed-one"], "a pull request for the live branch stamped nothing");
});

test("a name alone is not a commit: a merged head at another sha is a different landing", () => {
  const answer = releaseStampFor({ branch: "landed-one", sha: TIP }, { prs: [pr(9, "landed-one", OTHER)] });
  assert.equal(answer.ok, false);
  assert.match(answer.why, /no merged pull request names landed-one at its recorded tip aaaaaaaaaaaa/);
});

test("a closed pull request that never merged stamps nothing", () => {
  assert.equal(mergedPr({ number: 5, state: "CLOSED", mergedAt: null, headRefName: "x", headRefOid: TIP }), null);
  assert.equal(mergedPr({ number: 5, state: "OPEN", mergedAt: null, headRefName: "x", headRefOid: TIP }), null);
  // A MERGED state with no instant is still a merge: the host records the state and the tool fills the instant.
  assert.equal(mergedPr({ number: 5, state: "MERGED", headRefName: "x", headRefOid: TIP }).number, 5);
  const answer = releaseStampFor({ branch: "x", sha: TIP }, { prs: [{ number: 5, state: "CLOSED", mergedAt: null, headRefName: "x", headRefOid: TIP }], at: AT });
  assert.equal(answer.ok, false);
});

// ---- 4. the resolver and the view ----------------------------------------------------------------------------------
test("a released entry is answered as released with its pull request, and never tested for a rename", () => {
  // The recorded tip is shared with a live sibling, which is the shape that used to be followed as a rename. A released
  // entry must NOT be: the landing is the fact, and following the sha would hang the container under the wrong branch.
  const out = resolveTurnoverRefs({
    entries: [{ branch: "landed-one", key: "task 1", releasedAt: MERGED_AT, releasedPr: 1294 }],
    heads: ["sibling"],
    remoteBranches: [],
    shas: { sibling: TIP },
    tips: { "landed-one": { branch: "landed-one", sha: TIP, at: AT } },
    at: AT,
  });
  assert.deepEqual(out.offered, [], "nothing is offered: the branch is gone");
  assert.deepEqual(out.renamed, [], "no rename is guessed from a tip a sibling shares");
  assert.deepEqual(out.absent, [], "and it is not absent either - it landed");
  assert.deepEqual(out.released.map((row) => [row.branch, row.state, row.releasedPr, row.sha]), [["landed-one", "released", 1294, TIP]]);
  assert.deepEqual(out.byBranch["landed-one"].releasedAt, MERGED_AT);
  assert.match(turnoverReleaseLine(out.released[0]), /landed-one was released - merged as pull request #1294/);
});

test("a branch a human re-cut under a released name reads LIVE: the check wins and nothing clears the stamp", () => {
  const out = resolveTurnoverRefs({
    entries: [{ branch: "landed-one", key: null, releasedAt: MERGED_AT, releasedPr: 1294 }],
    heads: ["landed-one"],
    remoteBranches: [],
    shas: { "landed-one": OTHER },
    tips: null,
    at: AT,
  });
  assert.deepEqual(out.offered.map((row) => [row.branch, row.state]), [["landed-one", "live"]]);
  assert.deepEqual(out.released, []);
});

test("the view carries released entries beside the offered list and keeps absent entries apart", () => {
  const project = {
    turnoverBranches: [
      { branch: "live-one", key: "task 1" },
      { branch: "landed-one", key: "task 2", releasedAt: MERGED_AT, releasedPr: 1294 },
      { branch: "vanished-one", key: null },
      { branch: "stamped-by-the-check", key: null },
    ],
    turnoverRef: {
      checkedAt: AT,
      byBranch: {
        "live-one": { branch: "live-one", state: "live", sha: OTHER },
        "vanished-one": { branch: "vanished-one", state: "absent", sha: TIP, verdict: "dropped" },
        "stamped-by-the-check": { branch: "stamped-by-the-check", state: "released", sha: TIP, releasedAt: MERGED_AT, releasedPr: 7 },
      },
      absent: [],
      released: [],
      renamed: [],
    },
  };
  const view = turnoverView(project);
  assert.deepEqual(view.turnoverBranches.map((row) => row.branch), ["live-one"]);
  assert.deepEqual(view.turnoverReleased.map((row) => [row.branch, row.key, row.releasedPr]), [
    ["landed-one", "task 2", 1294],
    ["stamped-by-the-check", null, 7],
  ]);
  assert.deepEqual(view.turnoverAbsent.map((row) => row.branch), ["vanished-one"], "the two lists cannot disagree");
  // An entry stamped in the registry but not yet in the file is still released: the check's record is enough.
  assert.equal(view.turnoverReleased[1].releasedAt, MERGED_AT);
});

// ---- 5. nothing clears the stamp by itself -------------------------------------------------------------------------
test("the prune keeps a released name even when the panel never recorded a tip for it", () => {
  const out = deadTurnoverEntries(
    [{ branch: "landed-one", key: "task 1", releasedAt: MERGED_AT, releasedPr: 1294 }, { branch: "never-seen", key: null }],
    { heads: [], remoteBranches: [], recorded: [] },
  );
  assert.deepEqual(out.kept.map((row) => row.branch), ["landed-one"]);
  assert.deepEqual(out.dropped.map((row) => row.branch), ["never-seen"]);
  assert.deepEqual(out.absent.map((row) => row.branch), ["landed-one"]);
  // A branch that resolves is kept and is NOT reported absent, stamped or not: the stamp is history, the ref is the fact.
  assert.deepEqual(deadTurnoverEntries([{ branch: "landed-one", releasedAt: MERGED_AT }], { heads: ["landed-one"] }).absent, []);
});
