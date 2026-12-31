// The branches with no worktree: ONE count for the project card's chip and for the sweep's COUNTS block (row 1783).
//
// THE DEFECT. On 2026-12-31, against this checkout at base b6fa527b, the project card's chip read "41 turnover branches
// with no tree" and `npm run sweep:branches` printed "treeless 63 (the branches this sweep exists for), of which
// deletable now 5", over 128 local heads and 66 worktrees. Both numbers were right: the chip counted the turnover
// CONTAINER rows the chart draws (the branches the project NAMES with no worktree) and the sweep counted every local
// head with no worktree, cleanup/, backup/, keep/, salvage/, fix/ and stranded/ names included. Neither surface said
// which set it had counted, so the reader reconciled 41 against 63 by hand.
//
// WHAT IS PINNED HERE:
//
//   1. ONE FUNCTION, TWO READERS. `sweepCounts` (the plan's COUNTS block) is public/core/no-tree-count.js `counts` over
//      the same facts, and `read` (the chip) is that function's own arithmetic. The test derives BOTH from ONE fixture
//      with a known split - the row's own measured one - and asserts the chip's number IS the plan's treeless total.
//   2. THE ARITHMETIC, LINE BY LINE. The treeless total splits into pile 1 + pile 2 + awaiting, and the whole fleet
//      splits into treeless + tree + dirty + run. Both sums are asserted here and both are PRINTED by countsLines, so a
//      reader can add them up instead of trusting them.
//   3. THE CHIP'S LABEL SAYS WHAT IT COUNTS. A measured sweep gives "63 branches with no worktree, of which 5 are safe
//      to delete"; a split with no sweep gives "63 branches with no worktree" and says in its tooltip that nobody has
//      measured the deletable half; the NARROW turnover-only number survives only with its own words, and its tooltip
//      says it is the narrow set and names the wider one.
//   4. ONE REAL CHECKOUT ANSWERS THE SAME NUMBER TWICE. On a clone with a known number of trees and treeless heads, the
//      panel's cheap split (what the chip is fed: every `refs/heads` name against the worktree list) and the sweep's
//      fleet read (what the plan prints) agree - which is the claim the whole row rests on.
//   5. THE DELETION RULE IS UNTOUCHED. Only `identical === true` is pile 1, only a proved cleanup/ carriage is
//      `cleanup`, and a tree-held branch is never deletable. This row changes counters and labels, never what may go.
//
// Throwaway repositories under the OS temp dir; nothing here touches this checkout or the panel's own state.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { configureRepo, git } from "../tools/panel-testkit.mjs";
import { makeTempDir, removeTempDir } from "./helpers/temp-dir.mjs";
import {
  SWEEP_AWAITING,
  SWEEP_KEPT,
  SWEEP_PILE_1,
  SWEEP_PILE_2,
  readSweepFacts,
  readTurnoverRefs,
  sweepCounts,
  sweepFate,
  worktreeBranches,
} from "../lib/turnover-prune.js";
import { countsLines, planLines, planRows } from "../lib/sweep-landed-branches.js";
import "../public/core/no-tree-count.js";

const book = globalThis.wtNoTreeCount;
const { counts: noTreeCounts, read: readChip, splitOf } = book;

/** One branch record in the shape the fleet read answers: every flag a boolean it read, every count a measurement. */
const fact = (branch, extra = {}) => ({
  branch,
  base: "origin/main",
  tree: false,
  trees: [],
  run: false,
  dirty: false,
  local: true,
  remote: false,
  tip: "",
  ahead: null,
  files: null,
  differing: null,
  identical: null,
  lastSubject: "",
  lastDate: "",
  ...extra,
});

/**
 * THE ROW'S OWN SPLIT, as the 2026-12-31 sweep printed it: 128 local heads, of which 63 treeless - 5 with their content
 * on main (deletable now), 36 the only copy of their work, 15 cleanup/ whose merge target does not carry it, 4 backup/
 * awaiting the reader's ruling and 3 the reader keeps - and 65 held by a fact: 57 stand on a tree, 7 on a dirty tree and
 * 1 on a tree a live run holds.
 */
function measuredSplit() {
  const out = [];
  for (let i = 1; i <= 5; i += 1) out.push(fact(`landed/merged-${i}`, { identical: true, ahead: 1, files: 1, differing: 0, lastSubject: "feat: landed" }));
  for (let i = 1; i <= 36; i += 1) out.push(fact(`only/work-${i}`, { identical: false, ahead: 2, files: 1, differing: 1 }));
  for (let i = 1; i <= 15; i += 1) {
    out.push(fact(`cleanup/row-${i}-20261231-1200-abcd`, { identical: false, ahead: 4, files: 2, differing: 2, target: "origin/main", targetCarries: false, targetWhy: "2 of the 2 files it touched differ on origin/main" }));
  }
  for (let i = 1; i <= 4; i += 1) out.push(fact(`backup/b-${i}`, { identical: false, ahead: 3, files: 1, differing: 1 }));
  for (let i = 1; i <= 3; i += 1) out.push(fact(`keep/k-${i}`, { identical: false, ahead: 5, files: 1, differing: 1 }));
  for (let i = 1; i <= 57; i += 1) out.push(fact(`wt/tree-${i}`, { tree: true, trees: [`<tree-${i}>`] }));
  for (let i = 1; i <= 7; i += 1) out.push(fact(`dirty/d-${i}`, { tree: true, trees: [`<dirty-${i}>`], dirty: true }));
  out.push(fact("live/run-1", { tree: true, trees: ["<live>"], run: true }));
  return out;
}

/** What the panel's cheap split is fed: every head, and the branches the worktrees stand on. */
function splitFor(facts) {
  return splitOf({
    heads: facts.map((f) => f.branch),
    trees: facts.filter((f) => f.tree === true).map((f) => f.branch),
    at: "2026-12-31T14:20:00.000Z",
  });
}

test("the counts are the row's measured split, and every sum adds up", () => {
  const facts = measuredSplit();
  const counts = sweepCounts(facts);
  assert.equal(counts.heads, 128, "128 local heads were read");
  assert.equal(counts.treeless, 63, "63 of them have no worktree - the number the sweep printed");
  assert.equal(counts.pile1, 5);
  assert.equal(counts.pile2, 54, "36 only-copy + 15 cleanup-unproved + 3 reader-keep");
  assert.equal(counts.kept, 65);
  assert.equal(counts.awaiting, 4);
  assert.equal(counts.deletable, 5, "of which deletable now 5");
  assert.equal(counts.cleanupProved, 0);
  // THE TWO SUMS THE COUNTS BLOCK PRINTS, asserted rather than assumed.
  assert.equal(counts.pile1 + counts.pile2 + counts.awaiting, counts.treeless, "every treeless head is in exactly one of the three piles");
  assert.equal(counts.treeless + counts.tree + counts.dirty + counts.run, counts.heads, "treeless plus the three keep facts is every head");
  assert.deepEqual(
    [counts.tree, counts.dirty, counts.run],
    [57, 7, 1],
    "the keep facts, strongest first: a dirty tree counts as dirty, a live run as a run",
  );
  assert.deepEqual(counts.byReason, {
    "content-on-main": 5,
    "only-copy": 36,
    "cleanup-unproved": 15,
    "backup-unruled": 4,
    "reader-keep": 3,
    tree: 57,
    dirty: 7,
    run: 1,
  });
});

test("the plan's COUNTS block prints the arithmetic, line by line", () => {
  const counts = sweepCounts(measuredSplit());
  const lines = countsLines(counts);
  assert.equal(
    lines[0],
    "  total 128: pile 1 5 + pile 2 54 + kept 65 + awaiting 4 = 128",
    "the four piles add up to every head",
  );
  assert.match(lines[1], /^ {2}treeless 63 \(every local head no worktree, live run or uncommitted change stands on, so cleanup\//);
  assert.match(lines[1], /names are counted and not only the turnover branches the card draws\), of which deletable now 5$/);
  assert.equal(lines[2], "  the treeless split: pile 1 5 + pile 2 54 + awaiting 4 = 63, which is the treeless total");
  assert.equal(lines[3], "  heads 128: treeless 63 + tree 57 + dirty 7 + run 1 = 128, which is every local head read");
  // THE SAME FOUR LINES REACH THE PLAN THE BOARD DRAWS, inside its COUNTS section and in this order.
  const plan = planLines({ rows: planRows(measuredSplit()), counts, base: "origin/main" });
  const at = plan.indexOf("COUNTS");
  assert.ok(at > 0, "the plan prints a COUNTS block");
  assert.deepEqual(plan.slice(at + 1, at + 5), lines.slice(0, 4), "the block the plan draws is the block asserted above");
});

test("the chip and the COUNTS block are one derivation: the chip's number IS the plan's treeless total", () => {
  const facts = measuredSplit();
  const counts = sweepCounts(facts);
  const chip = readChip({
    project: "agent-worktree-gui",
    split: splitFor(facts),
    sweep: { ...counts, at: "2026-12-31T14:20:00.000Z" },
    containers: 41,
    now: Date.parse("2026-12-31T14:29:00.000Z"),
  });
  assert.equal(chip.count, counts.treeless, "the chip leads with the plan's treeless total, not with the container rows");
  assert.equal(chip.count, 63);
  assert.equal(chip.safe, counts.deletable);
  assert.equal(chip.safe, 5);
  assert.equal(chip.label, "63 branches with no worktree, of which 5 are safe to delete");
  assert.equal(chip.measured, true);
  // The narrower number the chip used to print is still in the sentence, said as what it is.
  assert.match(chip.say, /41 turnover branches this project names are among them and are drawn as the chart's container rows/);
  assert.match(chip.say, /every local head, so cleanup\/, backup\/, keep\/, salvage\/, fix\/ and stranded\/ names are counted/);
  assert.match(chip.say, /of the 128 local heads, 65 stand on a worktree/);
  assert.match(chip.say, /the sweep measured 5 of them safe to delete/);
  assert.match(chip.say, /read 9m ago, by the dry run beside it; press sweep beside this chip for the per-branch proof$/, chip.say);
  // AND THE FUNCTION IS THE SAME ONE: `sweepCounts` is `counts` with this file's fate rule handed in, not a copy of it.
  assert.deepEqual(counts, noTreeCounts(facts, { fateOf: sweepFate }));
});

test("a split with no sweep says the number and says the deletable half was never measured", () => {
  const facts = measuredSplit();
  const chip = readChip({ project: "agent-worktree-gui", split: splitFor(facts), containers: 41 });
  assert.equal(chip.count, 63);
  assert.equal(chip.safe, null, "no sweep, no deletable claim - never a zero");
  assert.equal(chip.label, "63 branches with no worktree");
  assert.match(chip.say, /no sweep has measured how many are safe to delete/);
  assert.match(chip.say, /press sweep beside this chip/);
});

test("the narrow turnover-only number survives only where the words say it is narrow", () => {
  const chip = readChip({ project: "agent-worktree-gui", containers: 41 });
  assert.equal(chip.count, 41);
  assert.equal(chip.label, "41 turnover branches with no tree");
  assert.match(chip.say, /this is the NARROW set: every local head with no worktree, cleanup\/ and backup\/ names included, has not been read/);
  assert.match(chip.say, /it is the number the sweep's plan prints/);
  // One container row reads as one branch.
  assert.equal(readChip({ containers: 1 }).label, "1 turnover branch with no tree");
  // And a project with nothing treeless and no container rows draws no chip at all: silence is not a zero.
  assert.equal(readChip({ project: "x", split: splitOf({ heads: ["main"], trees: ["main"] }), containers: 0 }).count, 0);
});

test("the split counts a head by the branch its worktree stands on, and never invents a worktree", () => {
  const split = splitOf({ heads: ["main", "feat/one", "cleanup/x", "MAIN"], trees: ["main"], at: "2026-12-31T14:20:00.000Z" });
  assert.equal(split.heads, 4, "every head is counted, including a case-variant of a name");
  assert.equal(split.onTree, 2, "the case-variant stands on the same tree as its lower-case spelling");
  assert.equal(split.treeless, 2);
  assert.equal(split.heads, split.treeless + split.onTree);
  assert.equal(split.at, "2026-12-31T14:20:00.000Z");
  // A detached worktree carries no branch, so it stands on nothing and takes no head with it.
  assert.equal(splitOf({ heads: ["a", "b"], trees: [""] }).treeless, 2);
});

test("the deletion rule is untouched: only a measured identity is pile 1, and a tree-held branch is never deletable", () => {
  const counts = sweepCounts(measuredSplit());
  // The counts above ARE the rule's answer, unchanged by the delegation: 5 deletable, and they are the 5 whose files are
  // byte-identical. Nothing a reader keeps, nothing the base has not got, nothing a tree holds.
  assert.equal(counts.deletable, counts.pile1);
  assert.equal(counts.cleanupProved, 0);
  for (const [facts, pile] of [
    [{ identical: null }, SWEEP_PILE_2],
    [{ identical: false, files: 1, differing: 1 }, SWEEP_PILE_2],
    [{ identical: false, branch: "backup/x" }, SWEEP_AWAITING],
    [{ identical: true, tree: true, trees: ["<t>"] }, SWEEP_KEPT],
    [{ identical: true, dirty: true, tree: true }, SWEEP_KEPT],
    [{ identical: true, run: true, tree: true }, SWEEP_KEPT],
  ]) {
    assert.equal(sweepFate(fact("probe", facts)).pile, pile, JSON.stringify(facts));
  }
  assert.equal(sweepFate(fact("probe", { identical: true })).deletable, "sweep");
  assert.equal(sweepFate(fact("probe", { identical: true, tree: true, trees: ["<t>"] })).deletable, null);
  // A cleanup/ row is deletable only on its proved carriage, as before.
  assert.equal(sweepFate(fact("cleanup/c", { identical: false, targetCarries: true, target: "main" })).deletable, "cleanup");
  assert.equal(sweepFate(fact("cleanup/c", { identical: false, targetCarries: false })).deletable, null);
});

// ---- the same number on a real checkout, read both ways ------------------------------------------------------------

/** The panel's async git shape, over the testkit's sync reader: a refusal is an answer, never a throw. */
const gitReader = async (dir, args) => {
  try {
    return { ok: true, out: git(dir, ...args), err: "" };
  } catch (err) {
    return { ok: false, out: String(err?.stdout || ""), err: String(err?.stderr || err?.message || "git did not answer") };
  }
};

test("a real checkout: the panel's split and the sweep's fleet read answer the same number", async (t) => {
  const dir = await makeTempDir("wtgui-notree-");
  t.after(() => removeTempDir(dir));
  const repo = path.join(dir, "proj");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "first"]);
  // TWO TREES, each on its own branch, and THREE treeless heads in the shapes the sweep exists for.
  git(repo, ["branch", "cleanup/one-20261231-1200-abcd"]);
  git(repo, ["branch", "fix/two"]);
  git(repo, ["branch", "salvage/three"]);
  git(repo, ["worktree", "add", "-q", "-b", "wtgui/tree-1", path.join(repo, ".worktrees", "tree-1")]);
  git(repo, ["worktree", "add", "-q", "-b", "wtgui/tree-2", path.join(repo, ".worktrees", "tree-2")]);
  const project = { name: "fixture", path: repo, mainBranch: "main", remote: "origin" };

  const refs = await readTurnoverRefs(project, { git: gitReader });
  assert.equal(refs.ok, true, refs.why);
  const listed = await gitReader(repo, ["worktree", "list", "--porcelain"]);
  const trees = worktreeBranches(listed.out);
  // THE CHIP'S READ: every local head against the branches the worktrees stand on. 6 heads (main, 3 treeless, 2 trees),
  // 3 of them on trees, so 3 treeless.
  const split = splitOf({ heads: refs.heads, trees: trees.map((tree) => tree.branch) });
  assert.deepEqual([split.heads, split.onTree, split.treeless], [6, 3, 3], JSON.stringify(split));

  // THE PLAN'S READ: the sweep's own fleet, over the same checkout. `salvage/` keeps its branch out of every pile but
  // the treeless total is the same number, which is the claim the card makes.
  const fleet = await readSweepFacts({ project, git: gitReader, base: "main", dirty: true });
  assert.equal(fleet.ok, true, fleet.why);
  assert.equal(fleet.counts.treeless, split.treeless, "the chip's number and the plan's are one number on one checkout");
  assert.equal(fleet.counts.heads, split.heads);
  const chip = readChip({ project: "fixture", split, sweep: fleet.counts, containers: 0 });
  assert.equal(chip.count, split.treeless);
  assert.equal(chip.safe, fleet.counts.deletable);
  assert.match(
    chip.label,
    new RegExp(`^${split.treeless} branches with no worktree, of which ${fleet.counts.deletable} (is|are) safe to delete$`),
    chip.label,
  );
  // The split's own heads arithmetic holds on the real thing, with no case games and no detached HEAD.
  assert.equal(split.heads, split.treeless + split.onTree);
});
