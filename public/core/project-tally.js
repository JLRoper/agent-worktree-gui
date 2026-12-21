// project-tally.js - a project's worktree mix as ONE proportional bar, and the one chip that appears when
// a human is needed in that project.
//
// WHY THIS EXISTS. The project header used to spend four capsules on the rows' verdicts - "N merged", "N no
// commits", "N unmerged", "N dirty" - and the reader said he reads none of them: four numbers of the same
// kind are four things to add up before the bar he never asked for can be seen. They are one bar now, drawn
// from these counts, and the numbers are SPOKEN (aria-label, title, the hover panel) instead of drawn.
//
// THE THREE READINGS, and why they are here rather than in the renderer:
//
//   the tally     five counts over the project's own rows - merged, no commits, unmerged, dirty and PENDING - with
//                 the same verdict words the board has always used. `segments` turns them into the bar's widths:
//                 proportional to how many counted rows there are, a segment for every non-zero count, and
//                 ONE neutral segment when the project has nothing to count. A dirty tree is also counted
//                 under its verdict (a merged tree can be dirty), so the bar's denominator is the counted
//                 rows, not the worktree total, and `barNote` says so where the reader can read it.
//
//                 A PENDING row is a verdict still being computed (the board's "…"), and it is a segment of its
//                 OWN, drawn last, because it is the share of the bar nobody has painted yet. The four verdict
//                 counts EXCLUDE it: a row whose verdict is "…" used to fall through `isUnmerged` and paint amber,
//                 which said a tree carried work to merge when nobody had looked at it yet. It is dirty-or-not on
//                 its own, though: `isDirty` reads the checkout, not the verdict, so a pending dirty row is
//                 counted twice (pending and dirty) exactly as a merged dirty row is. That chip - "N reclassifying",
//                 a separate capsule - is gone; its count is `N still classifying` on the bar's own sentence.
//
//   attention     who in this project is waiting on a human: the agents parked on a live permission request
//                 plus the clarify questions still waiting for an answer. The chip exists only when that
//                 sum is above zero, and `surface` says where its press lands - the approvals dock when an
//                 approval is waiting, the clarify history otherwise.
//
// Published on globalThis as `wtProjectTally`, loaded as a classic script by public/index.html (before
// board-scaffold.js, which draws with it) and imported by test/row-chips.test.js - the same load contract
// public/core/row-chips.js has.
(function (root) {
  "use strict";

  // The five counts, in the order the bar draws them. `verdict` above is the count's key on the tally object.
  // PENDING IS LAST on purpose: it is the share still being painted, so it reads as the bar's remainder rather
  // than as a fifth verdict sitting among the four.
  const SEGMENTS = [
    { key: "merged", label: "merged", cls: "tal-merged" },
    { key: "noCommits", label: "no commits", cls: "tal-nocommits" },
    { key: "unmerged", label: "unmerged", cls: "tal-unmerged" },
    { key: "dirty", label: "dirty", cls: "tal-dirty" },
    { key: "pending", label: "still classifying", cls: "tal-pending" },
  ];

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // The board's own verdict words, read once here so the bar, the hover and the row cannot disagree.
  function verdictOf(row) {
    return String(row?.verdict || "");
  }

  /**
   * A row whose verdict is being computed - or was never computed in this process - is PENDING, not a verdict.
   * The board marks it `verdictStale`, and lib/store.js gives the word "…" to two roads into that state: a fast
   * scan whose commit count moved, and the tree-cache PLACEHOLDER (`seedCached`, verdict "…" plus `cached: true`)
   * that paints the board before the first full read. Both arrive here flagged, so this is the SAME set the
   * removed "N reclassifying" chip counted - the cached placeholder does not widen it, it was always inside it.
   */
  function isPending(row) {
    return Boolean(row?.verdictStale);
  }

  function isMerged(row) {
    return !isPending(row) && verdictOf(row).startsWith("MERGED");
  }

  function isNoCommits(row) {
    if (isPending(row)) return false;
    const v = verdictOf(row);
    return v.startsWith("NO COMMITS") || v.startsWith("EMPTY REPO");
  }

  function isUnmerged(row) {
    // PENDING FIRST: "…" would otherwise fall through every test below and be counted as work waiting to merge.
    if (isPending(row)) return false;
    const v = verdictOf(row);
    // A RELEASED row is a folder left behind, not work waiting to merge: it is counted in the tree total only.
    // A STALE row is a tree gone from disk, kept so its cards stay under it - also not work waiting to merge
    // (lib/store.js markStale). ON MAIN and ON BASE have nothing to merge by definition.
    return !isMerged(row) && !isNoCommits(row) && v !== "ON MAIN" && v !== "ON BASE" && v !== "RELEASED" && v !== "STALE";
  }

  // DIRT IS NOT A VERDICT. `dirty` and `untracked` are read off the checkout, so a pending row that is dirty is
  // counted twice - once as pending, once as dirty - the same rule the bar already states for a dirty merged tree.
  // Reading it the other way would say "clean" about a tree that is not clean for as long as its verdict is stale.
  function isDirty(row) {
    return Boolean(row?.dirty || row?.untracked);
  }

  /** One project's counts, from the rows the board holds for it. Never invented: an absent row is not counted.
   *
   * `worktrees` is HOW MANY OF THOSE ROWS ARE WORKTREES (queue row 1457), supplied by the caller because the rule that
   * decides it is public/core/worktree-count.js and this file must not spell it a second time. The header passes the
   * number its tree capsule states, so the capsule and this sentence cannot state two different ones; a caller that
   * says nothing (a harness calling this alone) falls back to the row count it always used.
   */
  function counts(rows, { worktrees = null } = {}) {
    const list = Array.isArray(rows) ? rows.filter((r) => r && typeof r === "object") : [];
    const trees = worktrees === null || worktrees === undefined || !Number.isFinite(Number(worktrees)) ? list.length : Math.max(0, Math.trunc(Number(worktrees)));
    return {
      rows: list.length,
      worktrees: trees,
      merged: list.filter(isMerged).length,
      noCommits: list.filter(isNoCommits).length,
      unmerged: list.filter(isUnmerged).length,
      dirty: list.filter(isDirty).length,
      pending: list.filter(isPending).length,
      removable: list.filter((r) => r.mergeable).length,
    };
  }

  /** How many rows the bar is drawing: the five counts, which can exceed the tree total when a tree is dirty. */
  function counted(c) {
    return SEGMENTS.reduce((n, s) => n + Math.max(0, Number(c?.[s.key]) || 0), 0);
  }

  /**
   * The bar's segments. A zero count has NO segment (an empty sliver is a mark that says nothing), and a
   * project with nothing counted gets ONE neutral segment so the bar is still a bar and not a missing chip.
   * `count` is the flex weight: the widths are the counts' shares of the counted rows. The pending segment,
   * being last in SEGMENTS, is the last child the bar draws.
   */
  function segments(c) {
    const out = SEGMENTS.filter((s) => Number(c?.[s.key]) > 0).map((s) => ({
      key: s.key,
      label: s.label,
      cls: s.cls,
      count: Number(c[s.key]),
    }));
    if (!out.length) return [{ key: "none", label: "nothing counted", cls: "tal-none", count: 1, neutral: true }];
    return out;
  }

  /** The exact numbers, for the aria-label and the title: the bar's whole content, said rather than drawn. */
  function barSay(c) {
    const t = c || {};
    // THE TREES IT SAYS ARE THE TREES THE CAPSULE COUNTS (queue row 1457): `worktrees` when the caller supplied the
    // one rule's number, the row count only when nothing did.
    const trees = plural(Number(t.worktrees ?? t.rows) || 0, "worktree", "worktrees");
    const numbers = `${Number(t.merged) || 0} merged, ${Number(t.noCommits) || 0} no commits, ${Number(t.unmerged) || 0} unmerged, ${Number(t.dirty) || 0} dirty, ${Number(t.pending) || 0} still classifying`;
    if (!counted(t)) {
      return `${trees} in this project - nothing counted: no merged, no-commits, unmerged, dirty or still-classifying tree here, and ${Number(t.removable) || 0} safe to remove`;
    }
    return `${trees}: ${numbers} - ${Number(t.removable) || 0} safe to remove`;
  }

  /**
   * How to read the bar, for the hover panel: the denominator is stated because a dirty tree is counted twice
   * (once under its verdict, once as dirty) and a pending row is counted as a share of its own, so a bar whose
   * numbers do not add up to the tree count needs to say why on its own face rather than leave the reader to
   * guess. `N still classifying` is here as well as in `barSay`, so the hover names the count it is drawing.
   */
  function barNote(c) {
    const total = counted(c);
    if (!total) return "the bar is neutral until a plain tree shows up in this project";
    const pending = Math.max(0, Number(c?.pending) || 0);
    const share = pending ? `, ${pending} still classifying` : "";
    return `the bar is each count's share of the ${plural(total, "counted row", "counted rows")}${share}; a dirty tree is also counted under its verdict, and a pending row is its own share rather than any verdict`;
  }

  /**
   * Who is waiting on a human in this project: the agents parked on a live permission request, plus the
   * clarify questions still waiting for an answer. `null` when nobody is - the chip exists only then, so its
   * presence is the signal and it never has to say "0".
   */
  function attention({ approvals = 0, clarifies = 0, project = "" } = {}) {
    const a = Math.max(0, Math.floor(Number(approvals) || 0));
    const q = Math.max(0, Math.floor(Number(clarifies) || 0));
    const total = a + q;
    if (!total) return null;
    const parts = [];
    if (a) parts.push(`${plural(a, "agent", "agents")} parked on a permission request`);
    if (q) parts.push(`${plural(q, "clarify question", "clarify questions")} waiting for an answer`);
    // An approval wins the press: it is the one that holds a running turn. The clarify history is the other
    // surface, and it is where a press lands when the questions are all there is.
    const surface = a ? "approvals" : "clarify";
    const where = surface === "approvals" ? "the approvals dock" : "the clarify history";
    const name = String(project || "").trim();
    const label = `${total} waiting on you`;
    return {
      total,
      approvals: a,
      clarifies: q,
      surface,
      label,
      say: `${total} waiting on you in ${name || "this project"}: ${parts.join(" and ")} - press to open ${where}`,
    };
  }

  root.wtProjectTally = { SEGMENTS, counts, counted, segments, barSay, barNote, attention, isMerged, isNoCommits, isUnmerged, isDirty, isPending };
})(typeof globalThis !== "undefined" ? globalThis : this);
