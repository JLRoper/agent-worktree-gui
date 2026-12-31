// no-tree-count.js - HOW MANY BRANCHES HAVE NO WORKTREE, COUNTED ONE WAY FOR THE CARD AND FOR THE SWEEP.
//
// THE DEFECT THIS FILE EXISTS FOR (queue row 1783). The project card's chip read "41 turnover branches with no tree" while
// `npm run sweep:branches` printed "treeless 63 (the branches this sweep exists for), of which deletable now 5", on the
// same checkout, minutes apart. Both numbers were right and they still disagreed, because they were counting two
// different sets: the chip counted the turnover CONTAINER rows the chart draws (the branches the project NAMES that no
// worktree stands on), and the sweep counts EVERY local head with no worktree - cleanup/, backup/, keep/, salvage/, fix/
// and stranded/ names included. A reader had no way to tell that from either surface, and reconciled the two by hand.
//
// THE RULE IS ONE LINE. A branch is TREELESS when no worktree stands on it and no live run holds it and its tree is not
// dirty. That is the sweep's own rule (lib/turnover-prune.js `sweepFate` asks those three keep facts first), and it is
// what this file counts for both readers:
//
//   the SWEEP's plan      lib/turnover-prune.js `sweepCounts` is this file's `counts` over the fleet read's facts, so
//                         the plan's COUNTS block and the chip below are one derivation and cannot disagree;
//   the project CARD's chip  public/board-scaffold.js draws it from `read`, fed by the split the panel stamps on the
//                         project from the SAME ref read it already makes (server.js `checkTurnoverRefs`).
//
// ONE RULE, TWO READERS, the pattern public/core/worktree-count.js already set: this is the page's classic script AND
// the server's reading - lib/turnover-prune.js imports it - so a test can compare both answers and find one function.
//
// AND THE LABEL SAYS WHAT IT COUNTS. The number is never printed alone: "63 branches with no worktree" names the set,
// and when a sweep has measured the content the same label carries the deletable half ("of which 5 are safe to
// delete"). A narrower number is printed only with its own narrow words: when no split has been read for a project yet,
// the chip falls back to the container rows the chart draws and says "41 turnover branches with no tree", which is a
// different set and is labelled as one.
//
// WHAT THIS FILE DOES NOT DO: it does not decide what is safe to delete. `deletable` is copied from the fate
// lib/turnover-prune.js `sweepFate` answered, never recomputed here, and a branch nobody measured reads as `null` -
// never as zero, and never as deletable.
(function (root) {
  "use strict";

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  /** A branch name, trimmed. Everything this file counts is keyed by a name, so an unnamed row counts nothing. */
  const nameOf = (row) => String((row && row.branch) || "").trim();

  // THE FOUR PILE NAMES and the two deletable kinds, as the sweep spells them. `sweepFate` answers these strings and
  // lib/turnover-prune.js owns the rule; publishing them here lets that file ASSERT its own constants against this
  // object at import time, so a rename that reached only one side of the wire fails at load instead of counting zero.
  const piles = { PILE_1: "pile-1", PILE_2: "pile-2", KEPT: "kept", AWAITING: "awaiting-decision" };
  const deletableKinds = { SWEEP: "sweep", CLEANUP: "cleanup" };

  /** The worktrees a row says stand on its branch. A row may carry one (`tree` paths) or several. */
  function treesOf(row) {
    if (!row) return [];
    if (Array.isArray(row.trees)) return row.trees.map((t) => String(t || "").trim()).filter(Boolean);
    return row.tree ? [String(row.tree).trim()].filter(Boolean) : [];
  }

  /**
   * Is this branch one no worktree stands on? The three keep facts are asked in the sweep's own order (a live run, then
   * uncommitted work, then a tree at all), and a branch held by any of them is NOT treeless.
   */
  function isTreeless(row) {
    if (!nameOf(row)) return false;
    if (row.run === true) return false;
    if (row.dirty === true) return false;
    if (row.tree === true) return false;
    return treesOf(row).length === 0;
  }

  /**
   * THE COUNTS, from one list of branch records. `fateOf` is the reader's own rule (the sweep hands `sweepFate` in);
   * a record that already carries a `fate` keeps it, so a fleet read is never asked twice.
   *
   * Answers three groups that have to agree, and each is asserted by the readers rather than assumed here:
   *
   *   the FLAG SPLIT   `heads = treeless + tree + dirty + run`. Counted from the flags, strongest fact first, so a
   *                    head a live run holds is counted once - as a run, never also as a tree.
   *   the PILES        `treeless = pile1 + pile2 + awaiting`. Every treeless branch is in exactly one of the three,
   *                    and the kept pile is the tree-held half.
   *   the DELETABLE    `deletable` is pile 1, and `cleanupProved` is counted beside it rather than folded in: the sweep's
   *                    own apply removes pile 1, and a proved cleanup/ row needs a press that names that class.
   *
   * `measured` is true only when every counted branch carried a fate: it is what lets a label claim a deletable number
   * without inventing one over a fleet nobody compared to the base.
   */
  function counts(list, { fateOf = null } = {}) {
    const out = {
      heads: 0,
      treeless: 0,
      tree: 0,
      dirty: 0,
      run: 0,
      pile1: 0,
      pile2: 0,
      kept: 0,
      awaiting: 0,
      deletable: 0,
      cleanupProved: 0,
      measured: false,
      byReason: {},
    };
    const rows = Array.isArray(list) ? list : [];
    let fated = 0;
    for (const row of rows) {
      if (!row || !nameOf(row)) continue;
      out.heads += 1;
      if (row.run === true) out.run += 1;
      else if (row.dirty === true) out.dirty += 1;
      else if (row.tree === true || treesOf(row).length) out.tree += 1;
      else out.treeless += 1;
      const fate = row.fate && row.fate.pile ? row.fate : typeof fateOf === "function" ? fateOf(row) : null;
      if (!fate || !fate.pile) continue;
      fated += 1;
      if (fate.pile === piles.PILE_1) out.pile1 += 1;
      else if (fate.pile === piles.PILE_2) out.pile2 += 1;
      else if (fate.pile === piles.AWAITING) out.awaiting += 1;
      else out.kept += 1;
      if (fate.deletable === deletableKinds.SWEEP) out.deletable += 1;
      if (fate.deletable === deletableKinds.CLEANUP) out.cleanupProved += 1;
      if (fate.reason) out.byReason[fate.reason] = (out.byReason[fate.reason] || 0) + 1;
    }
    out.measured = out.heads > 0 && fated === out.heads;
    // THE SWEEP'S OWN SPELLING OF THE SAME NUMBER: `total` is every branch the list counted, which is `heads`. Kept as
    // an alias because the plan's printed line and every consumer of `counts.total` predate this file.
    out.total = out.heads;
    return out;
  }

  /**
   * THE PANEL'S CHEAP SPLIT: every local head of one checkout, against the branches its worktrees stand on. One ref read
   * and one worktree list, which is what server.js `checkTurnoverRefs` already holds for the project's own turnover
   * check - so the chip's number costs no read of its own.
   *
   * `heads` and `trees` are branch NAMES (not the worktree count), compared case-insensitively the way git's own branch
   * names are on this host. A head with no tree is treeless; the rest are `onTree`, because a run or a dirty tree is a
   * fact about a tree that exists.
   */
  function splitOf({ heads = [], trees = [], at = null } = {}) {
    const standing = new Set(
      (Array.isArray(trees) ? trees : []).map((t) => String(t || "").trim().toLowerCase()).filter(Boolean),
    );
    const list = (Array.isArray(heads) ? heads : [])
      .map((head) => String(head || "").trim())
      .filter(Boolean)
      .map((branch) => ({ branch, tree: standing.has(branch.toLowerCase()) }));
    const read = counts(list);
    return { at: String(at || "").trim() || new Date().toISOString(), heads: read.heads, onTree: read.tree, treeless: read.treeless };
  }

  /** How old a read is, in the board's own words. Kept here so this file answers alone, in a test or in the server. */
  function agoText(at, now = Date.now()) {
    const t = Date.parse(at || "");
    if (!Number.isFinite(t)) return "";
    const s = Math.max(0, Math.round((now - t) / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m}m`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h}h`;
    return `${Math.round(h / 24)}d`;
  }

  /**
   * WHAT THE PROJECT CARD'S CHIP SAYS, and every number in it from the one derivation above.
   *
   * `split`     the panel's stamped read (`{ at, heads, onTree, treeless }`), or null for a project the turnover pass
   *             has not reached yet;
   * `sweep`     the dry run's own `counts` object, when this pane has run one - the plan the reader is looking at beside
   *             the chip - or null;
   * `containers` the turnover container rows the chart draws (public/core/worktree-count.js `containers`): the NARROW
   *             set, printed only in its own words and only when no broader number is known.
   *
   * The label leads with the broad number whenever one is known. `safe` is the sweep's `deletable` (pile 1), and the
   * older, narrower label is never mixed with a broad number: a count without its definition is the defect this row
   * exists for.
   */
  function read({ project = "", split = null, sweep = null, containers = 0, now = Date.now() } = {}) {
    const name = String(project || "").trim();
    const narrow = Math.max(0, Math.trunc(Number(containers) || 0));
    const plan = sweep && typeof sweep === "object" && Number.isFinite(Number(sweep.treeless)) ? sweep : null;
    const stamp = split && typeof split === "object" && Number.isFinite(Number(split.treeless)) ? split : null;
    // THE PLAN WINS WHILE IT IS OPEN: it is the read the reader is looking at, one line above this chip, and agreeing
    // with it is the whole point. Otherwise the panel's own stamp is the number, and its age is said.
    const from = plan ? "plan" : stamp ? "stamp" : "";
    const treeless = plan ? Math.max(0, Math.trunc(Number(plan.treeless))) : stamp ? Math.max(0, Math.trunc(Number(stamp.treeless))) : null;
    // A DELETABLE NUMBER IS CLAIMED ONLY WHERE IT WAS MEASURED: `measured` is the sweep's own word for "every head was
    // compared to the base", and a plan read that refused half-way is not.
    const measured = Boolean(plan && plan.measured === true);
    const safe = measured ? Math.max(0, Math.trunc(Number(plan.deletable) || 0)) : null;
    const cleanupProved = measured ? Math.max(0, Math.trunc(Number(plan.cleanupProved) || 0)) : 0;
    const onTree = stamp ? Math.max(0, Math.trunc(Number(stamp.onTree) || 0)) : null;
    const heads = stamp ? Math.max(0, Math.trunc(Number(stamp.heads) || 0)) : null;
    // THE PLAN'S OWN INSTANT when it is the source, else the stamp's: an age printed against the wrong read is a small
    // lie of the same family as the two numbers this row exists for.
    const at = String((plan ? sweep?.at || "" : stamp?.at || "") || "").trim();
    const age = agoText(at, now);

    let label;
    let count;
    if (treeless !== null) {
      count = treeless;
      const which = `${treeless} ${treeless === 1 ? "branch" : "branches"} with no worktree`;
      label = safe === null ? which : `${which}, of which ${safe} ${safe === 1 ? "is" : "are"} safe to delete`;
    } else {
      count = narrow;
      label = `${narrow} turnover ${narrow === 1 ? "branch" : "branches"} with no tree`;
    }

    const bits = [];
    if (treeless !== null) {
      const where = name ? `${name}'s checkout` : "this checkout";
      bits.push(
        `${plural(treeless, "branch", "branches")} of ${where} that no worktree stands on, and that no live run holds and no uncommitted work sits in: ` +
          `every local head, so cleanup/, backup/, keep/, salvage/, fix/ and stranded/ names are counted, not only the turnover branches the chart draws`,
      );
      if (heads !== null) bits.push(`of the ${plural(heads, "local head", "local heads")}, ${plural(onTree || 0, "stands", "stand")} on a worktree`);
      if (safe === null) {
        bits.push(
          "no sweep has measured how many are safe to delete - the sweep beside this chip runs the dry run and prints the same number with the deletable half",
        );
      } else {
        const cleaned = cleanupProved
          ? `, beside ${plural(cleanupProved, "proved cleanup/ row", "proved cleanup/ rows")} that a press naming that class removes`
          : "";
        bits.push(
          `the sweep measured ${safe} of them safe to delete - every file each touches is byte-identical to the base${cleaned}`,
        );
      }
      if (narrow) {
        bits.push(
          `${plural(narrow, "turnover branch", "turnover branches")} this project names ${narrow === 1 ? "is" : "are"} among them and ${narrow === 1 ? "is" : "are"} drawn as the chart's container ${narrow === 1 ? "row" : "rows"}`,
        );
      }
      if (age) bits.push(`read ${age} ago${from === "plan" ? ", by the dry run beside it" : ""}`);
    } else {
      bits.push(
        `${plural(narrow, "turnover branch this project names", "turnover branches this project names")} that no worktree stands on, each drawn as a container row so its children have a container to hang under`,
      );
      bits.push(
        "this is the NARROW set: every local head with no worktree, cleanup/ and backup/ names included, has not been read for this project yet - it is the number the sweep's plan prints",
      );
    }
    if (name && treeless !== null) bits.push("press sweep beside this chip for the per-branch proof");
    return { count, treeless, safe, cleanupProved, heads, onTree, containers: narrow, measured, from, at, label, say: bits.join("; ") };
  }

  root.wtNoTreeCount = { isTreeless, counts, splitOf, read, agoText, piles, deletableKinds };
})(typeof globalThis !== "undefined" ? globalThis : this);
