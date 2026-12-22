// worktree-count.js - WHAT THE WORKTREE NUMBER ON A PROJECT ROW COUNTS.
//
// THE DEFECT THIS FILE EXISTS FOR (queue row 1457). The project header's tree capsule drew `rows.length`: every row
// the chart holds for the project. Three kinds of row in that set are NOT worktrees, and one of them is not even a
// branch:
//
//   a turnover CONTAINER row is a branch the project names that no worktree stands on (public/board/project-row.js
//   `turnoverPlaceholderRow`) - a chart row of its own so the branch's children have a container to hang under;
//   the ORPHAN group row is a fold over branches, never a tree (the same file, `orphanGroupRow`);
//   a STALE row is kept only so an agent's card stays under the tree it named after git stopped listing it.
//
// Measured on ruleset-multi by the sweep that ran before this row (queue row 1456): the capsule read 24 while
// `git worktree list` named 14 - the project's own checkout and 13 trees under .worktrees - and every row over that
// 14 was a container row or the orphan group. A reader who compares the number with the disk is reading a lie about
// how many trees are on it, and the brief that carried the number could not tell which of the row's fields it came
// from.
//
// THE RULE is one line per row: a row is a worktree when it has a path, is not a placeholder, is not the orphan group
// and is not stale. A container, a fold and a row kept for an agent are each counted under their OWN name and are
// never added to this number.
//
// AND THE NUMBER IS READ FROM THE ROWS EVERY TIME IT IS DRAWN. It is not a total stored on the project record, and it
// does not consult `lastScanAt`: the rows are what the panel last saw on disk, a removal or a prune drops its row on
// the same event that did the removing, and a stamp left old by a scan that could not run cannot move a number that
// is never read from the stamp.
//
// ONE RULE, TWO READERS. This file is the page's classic script (loaded by public/index.html before board-scaffold.js,
// which draws the capsule) AND the server's reading: lib/worktree-count.js imports it, so the board record's
// `worktreeCount` and the capsule a reader presses cannot disagree - the same pattern lib/collision-book.js uses for
// the reader's half of a collision record.
//
// AND ITS SENTENCE CARRIES THE CHART'S FOLD (queue row 1388). The rows a chart is holding back used to be a capsule of
// their own, "N more hidden", and the reader asked for that capsule to go. `read()` therefore takes `held`/`topCount`
// and states them as the LAST clause of the sentence, which is the sentence the capsule's tooltip and its accessible
// name carry - so one capsule reports on the project and the chart's fold is not lost with the capsule that said it.
(function (root) {
  "use strict";

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  /**
   * Is this row a worktree on disk? The three exclusions are the whole rule, and each names a row that is drawn for a
   * different reason (see the header). A row with no path is not a tree either: every real row carries the path git
   * listed.
   */
  function isWorktree(row) {
    if (!row || !row.path) return false;
    if (row.placeholder) return false; // a turnover branch with no tree behind it
    if (row.orphanGroup) return false; // a fold over orphan branches
    if (row.stale) return false; // kept for an agent after git stopped listing it
    return true;
  }

  /** The number alone, for every caller that needs nothing else. */
  function countWorktrees(rows) {
    let n = 0;
    for (const row of Array.isArray(rows) ? rows : []) if (isWorktree(row)) n += 1;
    return n;
  }

  // How old the newest read of a counted row is, in the board's own words (public/core/dom-format.js `relTime`
  // prints the same shapes). Kept here so this file answers alone, in a test or in the server, with no page loaded.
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
   * What a project's rows say about its trees: the count, the rows that are NOT trees (each under its own name), and
   * the sentence a chip carries so the number says what it counts.
   *
   * `at` is the project's own read stamp, used ONLY when no counted row carries a `scannedAt`: it labels the age of
   * the reading, and nothing is derived from it.
   *
   * `held` and `topCount` are the chart's fold, offered by the caller that drew the strip (queue row 1388): `held` is
   * how many of the project's rows its chart is holding back (public/charts.js chartTopSplit(rows).held.length) and
   * `topCount` is the N it holds them behind. A `held` above zero adds one last clause to the sentence, in the words
   * the retired "N more hidden" capsule carried, so a collapsed chart cannot make this number a quiet lie.
   */
  function read(rows, { at = null, now = Date.now(), held = 0, topCount = 0 } = {}) {
    const list = Array.isArray(rows) ? rows : [];
    let worktrees = 0;
    let containers = 0;
    let stale = 0;
    let cached = 0;
    let newest = 0;
    for (const row of list) {
      if (!row) continue;
      if (row.orphanGroup) continue; // its own row already says how many branches it folds
      if (row.placeholder) {
        containers += 1;
        continue;
      }
      if (row.stale) {
        stale += 1;
        continue;
      }
      if (!row.path) continue;
      worktrees += 1;
      if (row.cached) cached += 1;
      const t = Date.parse(row.scannedAt || "");
      if (Number.isFinite(t) && t > newest) newest = t;
    }
    const age = agoText(newest ? new Date(newest).toISOString() : at, now);
    const label = `${worktrees} worktree${worktrees === 1 ? "" : "s"}`;
    // THE ONE SENTENCE the capsule carries. It names the source (git's own list), the age of the rows it was read
    // from, and every row this number leaves out - so a reader who saw 24 where the disk held 14 can see which rows
    // the 24 held.
    const bits = [`${label} git worktree list reports for this project, its own checkout included`];
    if (age) bits.push(`last read ${age} ago`);
    if (containers) {
      bits.push(
        `${plural(containers, "turnover branch", "turnover branches")} with no worktree ${
          containers === 1 ? "is drawn as a container row and is" : "are drawn as container rows and are"
        } not counted here`,
      );
    }
    if (stale) {
      bits.push(
        `${plural(stale, "row", "rows")} git no longer lists ${stale === 1 ? "is" : "are"} kept for ${
          stale === 1 ? "its" : "their"
        } agent and not counted here`,
      );
    }
    if (cached) bits.push(`${cached} of the counted rows came from the cached tree list and have not been read yet`);
    bits.push("the number is the rows themselves, so a tree the panel removes or prunes leaves it on the same event that takes its row");
    // THE FOLD IS THIS CAPSULE'S LAST CLAUSE NOW (queue row 1388). A project whose chart draws the top N used to grow a
    // SECOND capsule reading "35 more hidden" beside this one, and it was the only chip in the strip that reported on
    // the CHART rather than on the project: the reader asked for that capsule to go. The fact could not go with it -
    // "47 worktrees" is a quiet lie whenever the fold is holding trees back - so it is appended here, in the words the
    // capsule carried, and the caller puts this same sentence on the capsule's accessible name. The words are the
    // chart's own number and its own order, because the arrow at the bottom of that chart prints them too.
    let heldSay = "";
    const hidden = Number.isFinite(Number(held)) && Number(held) > 0 ? Math.round(Number(held)) : 0;
    const top = Number.isFinite(Number(topCount)) && Number(topCount) > 0 ? Math.round(Number(topCount)) : 0;
    if (hidden && top) {
      heldSay = `${plural(hidden, "worktree", "worktrees")} below the top ${top} - newest activity first, then by name; the arrow at the bottom of the chart shows ${hidden === 1 ? "it" : "them"} in that same order`;
      bits.push(heldSay);
    }
    return {
      worktrees,
      containers,
      stale,
      cached,
      held: hidden,
      heldSay,
      age,
      label,
      say: bits.join("; "),
      containerLabel: `${containers} turnover branch${containers === 1 ? "" : "es"} with no tree`,
      containerSay: `${plural(
        containers,
        "turnover branch this project names",
        "turnover branches this project names",
      )} that no worktree stands on: each is drawn as a container row so its children have a container to hang under, and none is a worktree on disk`,
      staleLabel: `${stale} off disk`,
      staleSay: `${plural(
        stale,
        "row whose tree git no longer lists",
        "rows whose trees git no longer list",
      )}, kept so an agent's card stays under the tree it named - these are not worktrees and are not counted above`,
    };
  }

  root.wtWorktreeCount = { isWorktree, countWorktrees, read, agoText };
})(typeof globalThis !== "undefined" ? globalThis : this);
