// orphan-containers.js - THE ONE RULE that says a container row is not a container in use.
//
// WHY THIS EXISTS. The worktree chart draws a row for every turnover branch a project names, and a branch with no
// worktree standing on it is drawn as a container row. Nothing ever retired those rows for the branches whose work
// had already landed and whose local head was gone: the registry prune keeps a branch that resolves on the REMOTE
// (lib/turnover-prune.js - a branch that exists only on the remote is still a branch), and `merge-base --is-ancestor`
// answers "unmerged" for every squash-landed branch, so the chart's own death test can never drop them. Measured on
// 2026-12-17: twenty container rows from 2026-12-03 to 2026-12-05, every one of them a remote-only branch, none of
// them running anything, all twenty drawn as if a feature were waiting there.
//
// THE RULE, in the order the facts are trusted. A container row is KEPT by any one of four facts, because each of
// them is a way for the branch to still be in use:
//
//   tree    a worktree stands on it          - the row is a real tree and is drawn as one, never folded
//   local   its branch is a local head       - a local-only branch is what a container is before its first push
//   run     a live run holds its tree        - something is working here, whatever the refs say
//   dirty   its tree has uncommitted changes - work nobody has committed is still work
//
// Nothing else keeps it. A container whose branch exists ONLY as a remote ref, with no tree, no local head, no live
// run and nothing uncommitted, is not a container in use: it is an orphan branch, and the chart folds it into one
// group per project instead of drawing it as a row of the panel's live work. A branch that resolves NOWHERE is not
// folded either - the registry prune owns that name and drops it on its own clock (lib/turnover-prune.js), and two
// writers retiring one entry is how they come to disagree.
//
// FOLDING IS NOT DELETING. This module decides what the group CONTAINS and what a delete would LOSE (the ahead
// count, the last commit's subject and date, and whether the files the branch touched are byte-identical to main).
// Nothing here deletes a branch, removes a worktree or writes anything: the sweep that acts on that answer is a
// separate decision, and it is not this file's.
//
// PUBLISHED ONCE, READ BY BOTH SIDES. The page loads this as a classic script (public/index.html, before app.js)
// and reads `wtOrphanContainers`; lib/turnover-prune.js imports it for its global and asks the SAME function, so the
// chart's group and the prune's idea of an orphan cannot drift into two rules. The facts arrive from the server,
// stamped on the project record (`project.turnoverContainers`) by the panel's turnover pass - this module never runs
// git and never reads a config file.
(function (root) {
  "use strict";

  // The four facts that keep a container row, in the order `containerFate` asks them. The keys are the field names a
  // facts record carries; the sentences are what the chart's tooltip carries, so a kept row can say WHY it is kept.
  var KEEP_REASONS = [
    { key: "tree", why: "a worktree stands on it" },
    { key: "local", why: "its branch is a local head" },
    { key: "run", why: "a live run holds its tree" },
    { key: "dirty", why: "its tree has uncommitted changes" },
  ];

  // The one fold reason, and the sentence the group's own row carries.
  var FOLD_REASON = "orphan";
  var FOLD_WHY =
    "its branch exists only on the remote - no worktree stands on it, it is not a local head, no live run holds " +
    "its tree and nothing in it is uncommitted";

  // A branch that resolves nowhere: kept for now, because the registry prune is the writer that retires it.
  var NOWHERE_WHY = "its branch resolves nowhere - the turnover registry's own prune retires that name";

  // A container whose facts have not been read yet is KEPT. Fail closed: a stamp that has not landed (a project's
  // first pass, a git read that did not answer) is not evidence that a branch is dead.
  var UNREAD_WHY = "its refs have not been read yet - an unread branch is not a dead one";

  /**
   * THE RULE. `facts` is one record: `{ branch, tree, local, remote, run, dirty }`, every flag a boolean the server
   * read. Answers `{ fold, reason, why }` - `fold` true only for the orphan case, `reason` one of the four keep keys,
   * `FOLD_REASON`, `not-remote` or `unread`, and `why` the sentence a tooltip prints.
   */
  function containerFate(facts) {
    var f = facts && typeof facts === "object" ? facts : {};
    for (var i = 0; i < KEEP_REASONS.length; i += 1) {
      var reason = KEEP_REASONS[i];
      if (f[reason.key] === true) return { fold: false, reason: reason.key, why: reason.why };
    }
    if (f.remote === true) return { fold: true, reason: FOLD_REASON, why: FOLD_WHY };
    // `remote === false` is a read that answered "nowhere"; anything else is a read that has not happened.
    if (f.remote === false) return { fold: false, reason: "not-remote", why: NOWHERE_WHY };
    return { fold: false, reason: "unread", why: UNREAD_WHY };
  }

  /** The group's own row name. One line, in the reader's words, with the count that was folded. */
  function groupName(count) {
    var n = Math.max(0, Math.trunc(Number(count) || 0));
    return n === 1 ? "orphan branch - 1, nothing running" : "orphan branches - " + n + ", nothing running";
  }

  /** The facts a project's record carries for one branch, or null when the server has not stamped any. */
  function factsFor(project, branch) {
    var want = String(branch || "").trim().toLowerCase();
    if (!want) return null;
    var list = Array.isArray(project && project.turnoverContainers) ? project.turnoverContainers : [];
    for (var i = 0; i < list.length; i += 1) {
      var row = list[i];
      if (row && String(row.branch || "").trim().toLowerCase() === want) return row;
    }
    return null;
  }

  /**
   * One branch's fate, read from a project record. `null` when the project has stamped nothing about it, which the
   * chart reads as "keep it exactly as today".
   */
  function fateOfBranch(project, branch) {
    var facts = factsFor(project, branch);
    if (!facts) return null;
    return containerFate(facts);
  }

  /** Every orphan of one project, in the order the project's turnover list carries them. */
  function orphansOf(project) {
    var list = Array.isArray(project && project.turnoverContainers) ? project.turnoverContainers : [];
    var out = [];
    for (var i = 0; i < list.length; i += 1) {
      var facts = list[i];
      if (!facts || !facts.branch) continue;
      if (containerFate(facts).fold) out.push(facts);
    }
    return out;
  }

  /** The exact byte-identity verdict, in words. `null` is a verdict nobody measured, never a "no". */
  function identicalWords(orphan) {
    var value = orphan ? orphan.identical : null;
    if (value === true) return "its touched files are byte-identical to main";
    if (value === false) return "its touched files differ from main";
    return "its touched files were not compared to main";
  }

  /** The last commit's subject and date, as one line. Never invents either half. */
  function lastCommitWords(orphan) {
    var subject = String((orphan && orphan.lastSubject) || "").trim();
    var date = String((orphan && orphan.lastDate) || "").trim();
    var when = date ? " on " + date.slice(0, 10) : "";
    if (subject) return "\u201c" + subject + "\u201d" + when;
    return date ? "a commit" + when : "its last commit was not read";
  }

  /** The ahead count, in words. `null` is unread, and the sentence says so rather than printing a zero. */
  function aheadWords(orphan) {
    var n = orphan ? orphan.ahead : null;
    if (n === null || n === undefined || !isFinite(Number(n))) return "its ahead count was not read";
    var count = Math.max(0, Math.trunc(Number(n)));
    return count === 0 ? "nothing ahead of main" : count + " commit" + (count === 1 ? "" : "s") + " ahead of main";
  }

  /**
   * WHAT A DELETE WOULD LOSE for one orphan, as the three facts the row requires and nothing else: the ahead count,
   * the last commit's subject and date, and whether the branch's own touched files are byte-identical to main.
   */
  function lossOf(orphan) {
    var branch = String((orphan && orphan.branch) || "").trim();
    return {
      branch: branch,
      ahead: aheadWords(orphan),
      last: lastCommitWords(orphan),
      identical: identicalWords(orphan),
      touched: isFinite(Number(orphan && orphan.files)) ? Number(orphan.files) : null,
      line:
        branch +
        ": " +
        aheadWords(orphan) +
        ", " +
        lastCommitWords(orphan) +
        ", " +
        identicalWords(orphan),
    };
  }

  /** Every orphan's loss, for the delete card. */
  function lossesOf(project) {
    return orphansOf(project).map(lossOf);
  }

  root.wtOrphanContainers = {
    KEEP_REASONS: KEEP_REASONS,
    FOLD_REASON: FOLD_REASON,
    FOLD_WHY: FOLD_WHY,
    NOWHERE_WHY: NOWHERE_WHY,
    UNREAD_WHY: UNREAD_WHY,
    containerFate: containerFate,
    groupName: groupName,
    factsFor: factsFor,
    fateOfBranch: fateOfBranch,
    orphansOf: orphansOf,
    lossOf: lossOf,
    lossesOf: lossesOf,
    identicalWords: identicalWords,
    lastCommitWords: lastCommitWords,
    aheadWords: aheadWords,
  };
})(typeof window !== "undefined" ? window : globalThis);
