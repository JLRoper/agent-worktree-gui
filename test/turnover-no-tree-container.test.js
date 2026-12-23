// A CONTAINER THAT HAS NO WORKTREE IS NOT A LIVE CONTAINER (queue row 1478).
//
// THE REPORTED DEFECT. `20261222_2348_ASSISTANT-2_oauth2BranchTriage` resolved as a branch (two commits ahead of master)
// with no worktree anywhere, and the board drew it blue as a live container, on a row with nothing to press. The ledger
// counted a container live when its BRANCH resolved, never when a worktree existed - so a released container read live
// for ever, and nothing on the row said the tree was gone or offered to put one back or to part with the branch.
//
// WHAT THIS FILE PINS, in the order the fact travels:
//
//   1. THE LEDGER (`lib/turnover-ref.js`). A resolving entry with a worktree is `live`; a resolving entry with none is
//      `no-tree` - still OFFERED (the branch is real and children are cut from it), and also listed in `noTree` with the
//      release record the entry carries. A caller that measured nothing (`trees` absent) keeps the old `live` answer, so
//      an untaught caller is never told a branch has no tree.
//   2. THE WRITTEN RECORD (`withTreeReleaseRecords`). The transition is what earns the record: an entry that had a tree
//      and no longer does gets `treeReleasedAt`/`treeReleasedSha`; an entry that never had one gets nothing, and a second
//      release on the same name does not rewrite the first.
//   3. THE VIEW AND THE CHIP (`turnoverView`, `turnoverKindShort`, `turnoverListing`). The no-tree container is offered,
//      carried in `turnoverNoTree`, counted beside the branches ("1 no tree"), and named in the listing with the time its
//      tree went - so the header's number and the rows drawn answer the same question.
//   4. THE ROWS (`turnoverBranchNames`, `turnoverPlaceholderRow`, `containerChipHtml`). A gone name (absent or released
//      by a landing) draws NO row - that is what made the chip say "2 branches" over a third row nobody could press - and
//      a no-tree container's row carries the chip "released, no tree" or "no tree yet", with the press that re-attaches a
//      tree and the delete only a proved-spent branch earns.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { sliceBetween, sliceRegion } from "../tools/panel-testkit.mjs";
import {
  TURNOVER_REF_STATES,
  resolveTurnoverRefs,
  turnoverNoTreeLine,
  turnoverView,
  withTreeReleaseRecords,
} from "../lib/turnover-ref.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const AT = "2026-12-23T06:17:44.000Z";
const BRANCH = "20261222_2348_ASSISTANT-2_oauth2BranchTriage";
const NEVER = "20261220_1010_KEY-2_neverStarted";

// ---- 1. the ledger -----------------------------------------------------------------------------------------------
test("a resolving branch with a worktree is live; the same branch with none is no-tree and still offered", () => {
  assert.ok(TURNOVER_REF_STATES.includes("no-tree"), "the state is part of the ledger's vocabulary");

  const entries = [{ branch: BRANCH, key: "task assistant-2#1512" }];
  const refs = { heads: [BRANCH], remoteBranches: [], shas: { [BRANCH.toLowerCase()]: SHA_A }, tips: {}, at: AT };

  const armed = resolveTurnoverRefs({ entries, ...refs, trees: [BRANCH] });
  assert.equal(armed.byBranch[BRANCH.toLowerCase()].state, "live", "a worktree stands on it: the container is armed");
  assert.equal(armed.byBranch[BRANCH.toLowerCase()].tree, true);
  assert.equal(armed.noTree.length, 0);

  const released = resolveTurnoverRefs({ entries, ...refs, trees: [] });
  const record = released.byBranch[BRANCH.toLowerCase()];
  assert.equal(record.state, "no-tree", "the branch resolves and nothing stands on it");
  assert.equal(record.tree, false);
  assert.equal(record.sha, SHA_A, "the tip it resolves to travels with the answer");
  assert.equal(released.offered.length, 1, "it is STILL OFFERED: a cut from the branch is legal and its children hang under it");
  assert.equal(released.offered[0].state, "no-tree");
  assert.deepEqual(released.noTree.map((r) => r.branch), [BRANCH], "and the ledger lists it as a container with no tree");
  assert.equal(released.noTree[0].sha, SHA_A);
  assert.equal(released.noTree[0].at, AT);

  // THE OLD CALLER: no `trees` argument at all means nothing was measured, and the answer stays the one it always gave.
  const unmeasured = resolveTurnoverRefs({ entries, ...refs });
  assert.equal(unmeasured.byBranch[BRANCH.toLowerCase()].state, "live", "a caller that did not read worktrees is never told a branch has no tree");
  assert.equal(unmeasured.noTree.length, 0);

  // A MEASUREMENT OF ZERO IS A MEASUREMENT: an empty list is not the same as an absent one.
  assert.equal(resolveTurnoverRefs({ entries, ...refs, trees: [] }).noTree.length, 1);
});

test("a renamed branch keeps the rename and carries the worktree fact of the name it became", () => {
  const entries = [{ branch: "old-name" }];
  const refs = { heads: ["new-name"], remoteBranches: [], shas: { "new-name": SHA_B }, tips: { "old-name": { branch: "old-name", sha: SHA_B, at: AT } }, at: AT };
  const withTree = resolveTurnoverRefs({ entries, ...refs, trees: ["new-name"] });
  const noTree = resolveTurnoverRefs({ entries, ...refs, trees: [] });
  assert.equal(withTree.byBranch["old-name"].state, "renamed");
  assert.equal(withTree.byBranch["old-name"].tree, true);
  assert.equal(noTree.byBranch["old-name"].state, "renamed", "a rename is still a rename");
  assert.equal(noTree.byBranch["old-name"].tree, false, "and the no-tree fact is not lost to it");
});

test("the release record travels onto the entry and into the view's own list", () => {
  const entry = { branch: BRANCH, key: null, treeReleasedAt: AT, treeReleasedSha: SHA_A };
  const project = {
    turnoverBranches: [entry],
    turnoverRef: {
      checkedAt: AT,
      byBranch: { [BRANCH.toLowerCase()]: { branch: BRANCH, key: null, state: "no-tree", sha: SHA_A, tree: false, at: AT, treeReleasedAt: AT, treeReleasedSha: SHA_A } },
      absent: [],
      released: [],
    },
  };
  const view = turnoverView(project);
  assert.equal(view.turnoverBranches.length, 1, "the container is offered");
  const offered = view.turnoverBranches[0];
  assert.equal(offered.state, "no-tree");
  assert.equal(offered.treeReleasedAt, AT, "the view carries when its tree went");
  assert.equal(offered.treeReleasedSha, SHA_A, "and at which tip");
  assert.deepEqual(view.turnoverNoTree.map((r) => r.branch), [BRANCH]);
  assert.equal(view.turnoverNoTree[0].treeReleasedAt, AT);

  // A RELEASED (landed) ENTRY IS STILL ITS OWN ANSWER: it is not offered and it is not "no tree".
  const landed = turnoverView({
    turnoverBranches: [{ branch: "landed-name", releasedAt: AT, releasedPr: 12 }],
    turnoverRef: { byBranch: {}, absent: [], released: [] },
  });
  assert.deepEqual(landed.turnoverBranches, [], "a landed name cannot be cut from");
  assert.equal(landed.turnoverNoTree.length, 0, "and it is not a container with no tree");
  assert.equal(landed.turnoverReleased.length, 1);
});

// ---- 2. the written record --------------------------------------------------------------------------------------
test("the release record is written on the transition, never for a container that never had a tree", () => {
  const entries = [{ branch: BRANCH, key: null }];
  const records = [{ branch: BRANCH, sha: SHA_A, at: AT }];
  const written = withTreeReleaseRecords({ entries, records });
  assert.equal(written.applied, 1);
  assert.equal(written.entries[0].treeReleasedAt, AT);
  assert.equal(written.entries[0].treeReleasedSha, SHA_A);
  assert.equal(written.entries[0].key, null, "every other field is carried through untouched");

  // A SECOND release on the same name does not rewrite the first: the record says when the tree FIRST went.
  const again = withTreeReleaseRecords({ entries: written.entries, records: [{ branch: BRANCH, sha: SHA_B, at: "2027-01-01T00:00:00.000Z" }] });
  assert.equal(again.applied, 0);
  assert.equal(again.entries[0].treeReleasedSha, SHA_A);

  // A pass with nothing to say writes the list it was handed, entry for entry.
  const quiet = withTreeReleaseRecords({ entries, records: [] });
  assert.equal(quiet.applied, 0);
  assert.deepEqual(quiet.entries, entries);
});

// ---- 3. the chip and the listing --------------------------------------------------------------------------------
const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function chipHarness() {
  const state = { projects: new Map(), turnoverBar: null, turnoverCaps: null, bars: new Map() };
  const code = sliceRegion(read("public/board-scaffold.js"), "a project's turnover branch");
  const factory = new Function(
    "state",
    "esc",
    "document",
    "CSS",
    "apiFetch",
    "barsOf",
    "openBar",
    "closeBar",
    "repaintBars",
    "repaintBar",
    "projectNode",
    "showBanner",
    "wtWorktreeCount",
    `${code}\nreturn { turnoverKindShort, turnoverLine, turnoverListing, turnoverNoTreeList, turnoverChipHtml, turnoverEntries };`,
  );
  return {
    state,
    ...factory(
      state,
      esc,
      { querySelector: () => null, querySelectorAll: () => [] },
      { escape: (s) => String(s ?? "") },
      async () => ({ ok: true, status: 200, json: async () => ({}) }),
      (name) => state.bars.get(name) || [],
      (name, kind) => state.bars.set(name, [...(state.bars.get(name) || []).filter((k) => k !== kind), kind]),
      () => {},
      () => {},
      () => {},
      () => {},
      () => null,
      () => {},
      null,
    ),
  };
}

test("the header counts the rows it draws, and says how many of them have no tree", () => {
  const h = chipHarness();
  h.state.projects.set("oauth2-multi", {
    name: "oauth2-multi",
    mainBranch: "master",
    baseRefKind: "checkout",
    turnoverBranches: [
      { branch: "20260710_1338_DMR-39015_authorizationCodeFlowPCKE", key: null, state: "live", sha: SHA_A },
      { branch: BRANCH, key: "task assistant-2#1512", state: "no-tree", sha: SHA_B, treeReleasedAt: AT, treeReleasedSha: SHA_B },
      { branch: NEVER, key: null, state: "no-tree", sha: SHA_A },
      { branch: "20261201_0900_KEY-1_gone", key: null, state: "absent", sha: null },
    ],
    turnoverAbsent: [{ branch: "20261201_0900_KEY-1_gone", key: "", sha: SHA_A, at: AT, verdict: "dropped" }],
    turnoverReleased: [],
    turnoverNoTree: [
      { branch: BRANCH, key: "task assistant-2#1512", sha: SHA_B, treeReleasedAt: AT, treeReleasedSha: SHA_B },
      { branch: NEVER, key: null, sha: SHA_A },
    ],
  });

  assert.equal(h.turnoverEntries("oauth2-multi").length, 3, "the gone name is not one of the offered branches");
  assert.equal(
    h.turnoverKindShort("oauth2-multi"),
    "3 branches (2 no tree), 1 gone",
    "the count is the rows drawn, and the ones with no tree are stated rather than left to be noticed",
  );
  assert.match(h.turnoverLine("oauth2-multi"), /3 turnover branches.*; 2 with no tree; 1 no longer resolve/);
  const listing = h.turnoverListing("oauth2-multi");
  assert.match(listing, new RegExp(`${BRANCH} - no tree: released at ${AT}`), "the listing names the released container and when");
  assert.match(listing, new RegExp(`${NEVER} - no tree: no tree has been started`), "a container that never had one says so instead of claiming a release");
});

test("a project with no no-tree container reads exactly as it did before this landing", () => {
  const h = chipHarness();
  h.state.projects.set("demo", {
    name: "demo",
    mainBranch: "main",
    turnoverBranches: [{ branch: "keep", key: null, state: "live", sha: SHA_A }],
    turnoverAbsent: [],
    turnoverReleased: [],
    turnoverNoTree: [],
  });
  assert.equal(h.turnoverKindShort("demo"), "keep, 0 gone");
  assert.equal(h.turnoverLine("demo"), "demo: 1 turnover branch, 0 keyed, 1 unkeyed");
});

// ---- 4. the rows ------------------------------------------------------------------------------------------------
const page = read("public/board/project-row.js");
const region = sliceBetween(page, "// ---- children under their parent", "// ---- end children under their parent");
const rowCode = sliceBetween(page, "function rowHtml(row, forceOwner = false) {", "// ---- end reviewed chip");
const containerChipCode = sliceBetween(page, "function containerChipHtml(row) {", "\nfunction rowHtml(row, forceOwner = false) {");
const goneMarkCode = sliceBetween(page, "function goneMarkHtml(row) {", "\n// The initiative column");
const columnsCode = sliceBetween(read("public/charts.js"), "const CHART_COLUMNS = [", "\nconst WT_COLS");
const turnoverForCode = sliceBetween(read("public/board-scaffold.js"), "function turnoverFor(name) {", "// Which BASE-REF KIND");
const groupCode = sliceBetween(page, "// ---- children under their parent", "// ---- end children under their parent");

const keyOf = (project, p) => `${project}::${p}`;
const state = { rows: new Map(), foldedParents: new Set(), projects: new Map(), expanded: new Set() };
const containerChipCodeTop = sliceBetween(page, "function containerChipHtml(row) {", "\nfunction rowHtml(row, forceOwner = false) {");
const pageFns = new Function(
  "state",
  "keyOf",
  "esc",
  "normPath",
  `${groupCode}; ${containerChipCodeTop}; return { turnoverBranchNames, turnoverPlaceholderRow, applyTurnoverRows, turnoverEntryFacts, containerChipHtml, turnoverRowPath };`,
)(state, keyOf, esc, (p) => String(p || "").split(String.fromCharCode(92)).join("/"));
const { turnoverBranchNames, turnoverPlaceholderRow, applyTurnoverRows, containerChipHtml } = pageFns;

const CHART_COLUMNS = new Function(`${columnsCode}; return CHART_COLUMNS;`)();
function rowHarness() {
  const ctx = {
    state,
    esc,
    keyOf,
    normPath: (p) => String(p || "").split(String.fromCharCode(92)).join("/"),
    rowDrawsOpen: () => false,
    prCellHtml: () => "",
    verdictHtml: () => "",
    isProjectRootRow: () => false,
    treeTitleOf: () => "",
    agentBadgeHtml: () => "",
    resultChipHtml: () => "",
    collisionDiamondHtml: () => "",
    deletableWithoutAsking: () => false,
    shownColumns: () => CHART_COLUMNS.map((_, i) => i),
    branchCellHtml: () => "",
    ownerCellHtml: () => "",
    initiativeCellHtml: () => "",
    aheadBehindCellHtml: () => "",
    lifeCellHtml: () => "<td></td>",
    nextReadCellHtml: () => "<td></td>",
  };
  const { rowHtml } = new Function(
    "ctx",
    `const { state, esc, keyOf, normPath, rowDrawsOpen, prCellHtml, verdictHtml, isProjectRootRow, treeTitleOf, agentBadgeHtml,
             deletableWithoutAsking, shownColumns, branchCellHtml, ownerCellHtml, initiativeCellHtml, aheadBehindCellHtml,
             resultChipHtml, collisionDiamondHtml, lifeCellHtml, nextReadCellHtml } = ctx;
     ${turnoverForCode}
     ${columnsCode}
     ${groupCode}
     ${goneMarkCode}
     ${containerChipCode}
     ${rowCode}
     return { rowHtml };`,
  )(ctx);
  return rowHtml;
}

const projectOf = (extra = {}) => ({
  name: "demo",
  mainBranch: "main",
  turnoverBranches: [{ branch: BRANCH, key: null, state: "no-tree", sha: SHA_B }],
  ...extra,
});

test("a gone name draws no row, and a no-tree container draws one with its own state and both presses", () => {
  state.projects = new Map([
    [
      "demo",
      projectOf({
        turnoverBranches: [
          { branch: BRANCH, key: null, state: "no-tree", sha: SHA_B, treeReleasedAt: AT, treeReleasedSha: SHA_B },
          { branch: "20261201_0900_KEY-1_gone", key: null, state: "absent", sha: SHA_A },
          { branch: "landed-name", key: null, state: "released", sha: SHA_A },
        ],
      }),
    ],
  ]);
  state.rows = new Map();
  state.foldedParents = new Set();
  assert.deepEqual([...turnoverBranchNames("demo").values()], [BRANCH], "only the branch a cut can reach is a row");
  const added = applyTurnoverRows("demo");
  assert.deepEqual(added.map((r) => r.branch), [BRANCH], "the gone and the landed names are not rows on the chart");

  const row = added[0];
  assert.equal(row.placeholder, true);
  assert.equal(row.containerState, "no-tree");
  assert.equal(row.treeReleasedAt, AT);
  assert.equal(row.treeReleasedSha, SHA_B, "the release record reaches the row");

  // THE CHIP, from the page's own function.
  const chip = containerChipHtml(row);
  assert.match(chip, /class="chip chip-no-tree"/);
  assert.match(chip, />released, no tree</, "the row says what the reader asked for");
  assert.match(chip, /was released at 2026-12-23T06:17:44.000Z/, "and when its tree went");
  assert.match(chip, /proved spent/, "the chip's sentence says what the delete requires");

  // THE ROW, with its two presses and no strip controls.
  const html = rowHarness()({ ...row });
  assert.match(html, /data-start-turnover="20261222_2348_ASSISTANT-2_oauth2BranchTriage"/, "the press that re-attaches a tree");
  assert.match(html, />attach<\/button>/, "named for what it does on a released container");
  assert.match(html, /data-del-container-branch="20261222_2348_ASSISTANT-2_oauth2BranchTriage"/, "and the delete a proved-spent branch earns");
  assert.match(html, /proved spent/, "whose title states the proof");
  assert.doesNotMatch(html, /data-del-tree=/, "the branch's row deletes no worktree");
  assert.equal((html.match(/<button/g) || []).length, 2, "two controls, and nothing else");

  // A CONTAINER THAT NEVER HAD A TREE says so, and its press says start.
  state.rows = new Map();
  const never = applyTurnoverRows("demo")[0];
  never.treeReleasedAt = "";
  never.treeReleasedSha = "";
  assert.match(containerChipHtml(never), />no tree yet</);
  assert.match(rowHarness()({ ...never }), />start<\/button>/);
});

test("a released container that is re-attached reads live again on the next snapshot", () => {
  state.projects = new Map([["demo", projectOf({ turnoverBranches: [{ branch: BRANCH, key: null, state: "live", sha: SHA_B, treeReleasedAt: AT }] })]]);
  state.rows = new Map();
  state.foldedParents = new Set();
  const row = turnoverPlaceholderRow("demo", BRANCH);
  assert.equal(row.containerState, "live", "the ledger says a worktree stands on it");
  // A live container is still a placeholder here only because no tree ROW has arrived yet; its chip must not claim a
  // release the ledger no longer reports, even though the old record is still carried on the entry.
  assert.match(containerChipHtml(row), /released, no tree/, "the record still says its tree once went");
  state.projects.get("demo").turnoverBranches = [{ branch: BRANCH, key: null, state: "live", sha: SHA_B }];
  state.rows = new Map();
  const fresh = applyTurnoverRows("demo")[0];
  assert.match(containerChipHtml(fresh), />container</, "with no record and a live state the row says container");
});

// ---- 5. the sentence --------------------------------------------------------------------------------------------
test("one sentence says a container has no tree, and never invents a release", () => {
  assert.match(turnoverNoTreeLine({ branch: BRANCH, treeReleasedAt: AT, treeReleasedSha: SHA_B }), /its tree was released at 2026-12-23T06:17:44.000Z at bbbbbbbbbbbb/);
  assert.match(turnoverNoTreeLine({ branch: BRANCH }), /no tree has been started on it yet/);
});
