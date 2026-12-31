// In-memory state for every project + worktree, with change events the server
// forwards over SSE. Nothing here touches git.
import { syncState } from "./sync-state.js";
import { countWorktrees } from "./worktree-count.js";

export class Store {
  constructor() {
    this.projects = new Map();
    this.rows = new Map();
    this.listeners = new Set();
    this.stats = { rowEvents: 0, startedAt: new Date().toISOString() };
    // THE WRITE COUNTER the queue sweep's reuse signal reads (lib/assistant/queue-ops.js
    // `sweepSignals`, injected through the Assistant's `getRowsVersion`): bumped exactly where the
    // `row` events below are emitted - a put whose content moved (or a forced write), a liveness
    // touch that changed a field, a redecorate that moved one, a dropped row. A scan that re-puts a
    // row it has already seen leaves it alone (putRow's own `changed` test, `scannedAt` excluded),
    // so a quiet board's sweep can reuse its last snapshot; any mutation that could alter the
    // fingerprint moves this number.
    this.generation = 0;
    // THE PER-PROJECT ROW INDEX (queue row 1820). `rowsFor` is asked by every project-scoped read - the snapshot's
    // project records, the initiatives route's row lookup, the queue's row index, the scheduler's passes - and it used
    // to walk the WHOLE rows Map with a string-prefix test on every call, so one project's read paid for every other
    // project's rows. The index is a Map per project name holding the same row objects, kept in step with `rows` at
    // the four places that write it (putRow, touch, redecorate, and the two drops); `rows` stays the store's own copy
    // and every reader that iterates it directly still does.
    this.rowIndex = new Map();
  }

  onEvent(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(evt) {
    for (const fn of this.listeners) {
      try {
        fn(evt);
      } catch {
        /* a slow client must never break the scanner */
      }
    }
  }

  ensureProject(project) {
    const existing = this.projects.get(project.name) || {};
    // Keep everything discovery learned (activityAt, empty, lastCommit, prRepo, ...): the
    // panel orders projects by recency and needs those. Only the checked-out branch is noise.
    const meta = { ...existing, ...project, name: project.name };
    delete meta.head;
    this.projects.set(project.name, meta);
    return meta;
  }

  // A project that disappeared from the discovery roots stops being monitored, rows and all. It reads the project's
  // own slice of the index rather than the whole rows Map, so the work is the rows this project holds and no others.
  dropProject(name) {
    let dropped = 0;
    const index = this.rowIndex.get(name);
    if (index) {
      for (const [key, row] of [...index]) {
        if (this.rows.delete(key)) {
          dropped += 1;
          this.emit({ type: "drop", project: name, path: row.path });
        }
      }
      this.rowIndex.delete(name);
    }
    if (dropped) this.generation += 1;
    return this.projects.delete(name);
  }

  patchProject(name, fields) {
    const cur = this.projects.get(name) || { name };
    const next = { ...cur, ...fields };
    this.projects.set(name, next);
    this.emit({ type: "project", project: this.publicProject(name) });
    return next;
  }

  rowKey(projectName, rowPath) {
    return `${projectName}::${rowPath}`;
  }

  // The index's two writes, kept beside the two `rows` writes they mirror. A row put under a key already in the index
  // replaces it IN PLACE (a Map keeps the first insertion's position on an overwrite), so the order rowsFor answers with
  // is the order the old full scan answered with: the rows Map's own insertion order, filtered by project.
  indexRow(projectName, key, row) {
    let index = this.rowIndex.get(projectName);
    if (!index) {
      index = new Map();
      this.rowIndex.set(projectName, index);
    }
    index.set(key, row);
  }

  unindexRow(projectName, key) {
    const index = this.rowIndex.get(projectName);
    if (!index) return;
    index.delete(key);
    // An empty slice is dropped rather than kept: a project whose rows have all gone is not a project the index holds,
    // and a long-lived panel adding and removing projects must not accumulate empty Maps.
    if (!index.size) this.rowIndex.delete(projectName);
  }

  // THE PROJECT'S ROWS, and only its rows. O(rows of that project), never O(all rows): the index is maintained on
  // insert (putRow, touch, redecorate) and on drop (dropRow, dropProject), so this is a copy of one Map's values. A
  // FRESH ARRAY every call, as before: `snapshot` sorts the answer in place, and a caller must not be able to reorder
  // the index by sorting what a read handed it.
  rowsFor(projectName) {
    const index = this.rowIndex.get(projectName);
    return index ? [...index.values()] : [];
  }

  // Forget one row: a worktree removed on purpose. Emits the same "drop" the UI already handles when
  // a tree disappears between scans, so the row goes away without a full re-read.
  dropRow(projectName, rowPath) {
    const key = this.rowKey(projectName, rowPath);
    if (this.rows.delete(key)) {
      this.unindexRow(projectName, key);
      this.generation += 1;
      this.emit({ type: "drop", project: projectName, path: rowPath });
    }
  }

  markError(projectName, rowPath, err) {
    const key = this.rowKey(projectName, rowPath);
    // A read that failed BECAUSE the worktree was deleted must not create a row for it: the ✕ drops the
    // row, then the in-flight scan errors on the missing folder and this used to put it back as ERROR.
    const prev = this.rows.get(key);
    if (!prev) return;
    this.putRow(projectName, { ...prev, verdict: "ERROR", error: String((err && err.message) || err) }, "full", { force: true });
  }

  // A row the panel has not read yet, placed from the tree list its last successful scan wrote down (lib/tree-cache.js).
  // It is a real row in every way the page cares about - the same key, the same path, the same branch, the same agents
  // filed under it - and it is marked `cached` so the page can say the list is the cached one and the scan that
  // replaces it can be told from a genuinely new tree. Its verdict is the unknown one: a cached row has not been read
  // in this process, and claiming MERGED (or ON MAIN) from a week-old list is exactly the kind of guess the board
  // exists to avoid.
  seedCached(entry = {}) {
    const project = String(entry.project || "").trim();
    const treePath = String(entry.path || "").replace(/\\/g, "/").replace(/\/+$/, "");
    if (!project || !treePath) return null;
    return this.putRow(
      project,
      {
        path: treePath,
        name: entry.name || treePath.split("/").filter(Boolean).pop() || treePath,
        branch: entry.branch || null,
        parent: entry.parentBranch || null,
        head: entry.sha || null,
        headFull: entry.headFull || null,
        lastCommit: entry.lastCommit || null,
        verdict: "…",
        cached: true,
        cachedAt: entry.readAt || null,
      },
      "fast",
      { force: true },
    );
  }

  // The tree this row names is gone from disk. Its row is KEPT - with the moment it was last read and the path it was
  // read at - so the agents filed under it stay under it and read as stale-with-reason, rather than falling into the
  // unattached list because a scan could not find their tree. The next successful read of the path clears it (putRow).
  markStale(projectName, rowPath, { reason = "the tree is gone from disk", lastSeenAt = null } = {}) {
    const key = this.rowKey(projectName, rowPath);
    const prev = this.rows.get(key);
    if (!prev) return null;
    // Re-marking the same row with the same last-seen is what every pass after the first does: no write, no event.
    if (prev.stale && String(prev.stale.lastSeenAt || "") === String(lastSeenAt || "")) return prev;
    const seen = String(lastSeenAt || prev.scannedAt || prev.cachedAt || "").trim();
    const when = seen && Number.isFinite(Date.parse(seen)) ? new Date(seen).toISOString().replace("T", " ").slice(0, 19) : "an earlier scan";
    const line = `last seen ${when} at ${rowPath} - ${reason}`;
    // FULL, not fast: the fast branch inherits the previous VERDICT by design (a cheap read cannot classify), and that
    // would immediately overwrite the one word this method is here to write. `cached` is cleared with it: the row has a
    // definite answer now, so it must not keep counting toward "the list is served from the file".
    return this.putRow(projectName, { ...prev, verdict: "STALE", cached: false, cachedAt: null, stale: { reason, lastSeenAt: seen || null, path: rowPath, line } }, "full", { force: true });
  }

  // mode "fast" merges cheap fields over the last full scan; "full" replaces the
  // expensive ones (cherry patch-ids, verdict, commit list, diffstat).
  putRow(projectName, incoming, mode = "fast", { force = false } = {}) {
    const key = this.rowKey(projectName, incoming.path);
    const prev = this.rows.get(key) || {};
    const project = this.projects.get(projectName) || {};
    let row;

    if (mode === "full") {
      row = { ...prev, ...incoming };
      row.fullAhead = incoming.ahead;
      row.fullVerdict = incoming.verdict;
      row.verdictStale = false;
    } else {
      row = { ...prev, ...incoming };
      if (incoming.verdict === "RELEASED") {
        // The path is not a tree of its own any more (lib/own-tree.js): the row says so and KEEPS saying so, with the
        // no-counts row the scan returned, instead of falling back to the verdict it held while the tree was there —
        // a released row used to keep "MERGED" (or the primary checkout's "branch main, 2 modified") for as long as
        // the leftover folder existed.
        row.verdict = "RELEASED";
        row.verdictStale = false;
      } else if (incoming.verdict === "EMPTY REPO") {
        // A repo with no commits at all: never relabel this as ON MAIN / MERGED just because
        // its branch name happens to match the main branch and its commit count is zero.
        row.verdict = "EMPTY REPO";
        row.verdictStale = false;
      } else if (incoming.ahead === 0 && incoming.baseBranch && incoming.branch === incoming.baseBranch) {
        // The row stands on ITS base - the project's main, or an environment branch (dev/qa/uat/prod) in a project
        // whose base list names one. lib/scan.js resolved which; the word keeps `ON MAIN` for the main branch because
        // the removal and reuse readers already key on it, and says `ON BASE` for any other base branch.
        row.verdict = project.mainBranch && incoming.branch === project.mainBranch ? "ON MAIN" : "ON BASE";
        row.verdictStale = false;
      } else if (prev.verdict === "RELEASED") {
        // The path is a tree again — a re-cut at the same path, or a folder somebody filled back in. The released
        // verdict described a path that was NOT a tree, so it is not inherited by one that is: the row goes back to
        // the unknown verdict a full scan classifies, instead of claiming RELEASED over a live tree's dirt.
        row.verdict = "…";
        row.verdictStale = true;
      } else if (prev.verdict === "STALE") {
        // The tree the row described was gone from disk and is being read again — a tree re-cut at the same path, or a
        // folder put back. STALE was a claim about a path that was not there, so it is not inherited: the row says
        // the verdict a full scan will classify it with, not the one its absence earned.
        row.verdict = "…";
        row.verdictStale = true;
      } else if (prev.fullAhead !== undefined && incoming.ahead === prev.fullAhead && prev.verdict) {
        row.verdict = prev.verdict; // unchanged commit count: last full verdict still holds
        row.verdictStale = false;
      } else {
        row.verdict = prev.verdict || "…";
        row.verdictStale = true; // commit count moved: a full scan will classify it
      }
      // THE COMMIT THE INHERITED VERDICT WAS MEASURED AT travels with it, and a MERGED word whose head has moved is
      // STALE even when the ahead count happens to match (a rebased or rewritten branch moves the sha without changing
      // the count). The queue's settle re-reads a stale MERGED claim instead of closing a row on it.
      if (row.verdictHead == null && prev.verdictHead) row.verdictHead = prev.verdictHead;
      const measured = String(row.verdictHead || "").toLowerCase();
      const tip = String(row.head || "").toLowerCase();
      if (/^MERGED/i.test(String(row.verdict || "")) && measured && tip && !(measured.startsWith(tip) || tip.startsWith(measured))) {
        row.verdictStale = true;
      }
    }

    row.scannedAt = new Date().toISOString();
    // A row seeded from the tree cache (lib/tree-cache.js) is a PLACEHOLDER: its path, branch and last sha are what
    // the last successful read saw, its verdict is not known yet. The first fresh scan of that path clears the flag in
    // the same put, which is how the page tells a cached first paint from a read one; `cachedAt` is when that read was.
    row.cached = Boolean(incoming.cached);
    row.cachedAt = row.cached ? incoming.cachedAt || incoming.readAt || null : null;
    // A tree that has vanished from disk keeps its row with the reason (see markStale) instead of dropping to the
    // unattached list. A scan never carries `stale`, so any successful read of the path clears it - a tree re-cut at
    // the same path is not stale for a moment longer than it takes to read it.
    row.stale = incoming.stale || null;
    // "Safe to remove" is a claim about the WORK, not about the commit graph:
    //   * MERGED…     the work is on main — by ancestry, by squash/rebase patch-id, or by identical content
    //   * NO COMMITS  the branch has nothing off main at all, so there is nothing on it to lose
    // NOT "NO COMMITS?" — the reflog could not be read, so nothing is known — and not UNMERGED, "…" or ERROR.
    // A dirty or untracked file disqualifies either verdict: it is the only copy of something, whatever the
    // branch says. So does a live run, because a worker mid-turn has often not written its first file yet.
    // Keying this on the word MERGED alone left every squashed-and-therefore-unmatched branch and every
    // zero-commit tree out of the count, which is why merged work kept sitting on the board unremarked.
    const verdict = String(row.verdict || "");
    row.mergeable =
      (verdict.startsWith("MERGED") || verdict === "NO COMMITS") &&
      row.dirty === 0 && row.untracked === 0 && !row.live;

    // The branch against its OWN copy on the remote (lib/sync-state.js) — what the Remote column draws. It is
    // derived HERE, on every put, because its raw facts (`upstream`, `upstreamAhead`, `upstreamBehind`) arrive with
    // every scan, fast ones included, while `remoteBranch` is carried from the last full pass: a commit or a push
    // shows on the next scan instead of waiting for the next full one. `row.ahead` / `row.behind` stay the count
    // against the project's main, which the verdict is built from.
    row.sync = syncState({ row, remote: project.remote, fetchNote: project.fetchNote });

    const before = JSON.stringify({ ...prev, scannedAt: null });
    const after = JSON.stringify({ ...row, scannedAt: null });
    const changed = before !== after;
    this.rows.set(key, row);
    this.indexRow(projectName, key, row);
    this.stats.rowEvents += 1;
    if (changed || force) {
      this.generation += 1;
      this.emit({ type: "row", project: projectName, row, changed });
    }
    return row;
  }

  // Liveness-only update: the cheap pass refreshes evidence without touching git fields.
  // Emits like putRow but flags it so the UI can repaint without flashing the row.
  touch(projectName, rowPath, fields) {
    const key = this.rowKey(projectName, rowPath);
    const prev = this.rows.get(key);
    if (!prev) return null;
    const row = { ...prev, ...fields };
    const before = JSON.stringify({ ...prev, scannedAt: null });
    const after = JSON.stringify({ ...row, scannedAt: null });
    if (before === after) return prev;
    this.rows.set(key, row);
    this.indexRow(projectName, key, row);
    this.stats.rowEvents += 1;
    this.generation += 1;
    this.emit({ type: "row", project: projectName, row, changed: true, livenessOnly: true });
    return row;
  }

  // A row whose git fields were just read and whose DECORATION arrived later: the answers behind `branchUrl`, `pr`
  // and `remoteBranch` come from the remote, and a boot pass reads its rows before them (Scheduler.fullPassProject).
  // Emits the same `row` event a scan does so an open board repaints those cells, but keeps `scannedAt` - the row was
  // not read again, and its "read 4s ago" must not move. Nothing is created here: a path the store does not hold is a
  // tree that was dropped while the answers were in flight, and it stays dropped.
  redecorate(projectName, row) {
    const key = this.rowKey(projectName, row.path);
    const cur = this.rows.get(key);
    if (!cur) return null;
    const next = { ...cur, ...row, scannedAt: cur.scannedAt };
    // A FIELD THE DECORATION SAYS IS GONE, IS GONE (queue row 1283). The spread above cannot remove a key: a row that
    // stops awaiting its remote answer sends the field as `undefined`, and without this the old value would win.
    for (const [field, value] of Object.entries(row || {})) {
      if (value === undefined) delete next[field];
    }
    const before = JSON.stringify({ ...cur, scannedAt: null });
    const after = JSON.stringify({ ...next, scannedAt: null });
    this.rows.set(key, next);
    this.indexRow(projectName, key, next);
    if (before !== after) {
      this.stats.rowEvents += 1;
      this.generation += 1;
      this.emit({ type: "row", project: projectName, row: next, changed: true });
    }
    return next;
  }

  summaryFor(projectName) {
    const s = { total: 0, merged: 0, unmerged: 0, noCommits: 0, onMain: 0, released: 0, staleTrees: 0, dirty: 0, live: 0, removable: 0, stale: 0 };
    for (const w of this.rowsFor(projectName)) {
      s.total += 1;
      const v = String(w.verdict || "");
      if (v.startsWith("MERGED")) s.merged += 1;
      else if (v === "ON MAIN" || v === "ON BASE") s.onMain += 1;
      else if (v.startsWith("NO COMMITS")) s.noCommits += 1;
      // A path that is not its own tree holds no work to merge: counting it as unmerged made a row whose folder was
      // left behind read as outstanding work on the project's header (lib/own-tree.js answers it, lib/scan.js reports it).
      else if (v === "RELEASED") s.released += 1;
      // A tree that vanished from disk is not outstanding work either: it is a row kept so its agents stay under it
      // with the reason, and counting it under UNMERGED would put a claim on the project header that nothing read.
      else if (v === "STALE") s.staleTrees += 1;
      else s.unmerged += 1;
      if (w.dirty || w.untracked) s.dirty += 1;
      if (w.live) s.live += 1;
      if (w.mergeable) s.removable += 1;
      if (w.verdictStale) s.stale += 1;
    }
    return s;
  }

  publicProject(name) {
    const p = this.projects.get(name) || { name };
    // THE WORKTREE COUNT (queue row 1457). `summary.total` counts every row the project holds, and three kinds of row
    // are not worktrees (a turnover container row, the orphan group, a row kept for an agent after git stopped listing
    // its tree). This is the number a project row states, computed from the rows at READ time by the one rule the page
    // draws with (lib/worktree-count.js -> public/core/worktree-count.js), so an API reader, a sweep and the header
    // capsule cannot spell it three ways. It moves on the same call that moves the rows: a removal or a prune drops its
    // row, and the next read counts one fewer - never at the next scan, and never from `lastScanAt`.
    return { ...p, summary: this.summaryFor(name), worktreeCount: countWorktrees(this.rowsFor(name)) };
  }

  // Why the project's last fetch failed, as `Scheduler.maybeFetch` recorded it (null once a fetch succeeds). A row
  // quotes it, so the reader learns *why* the remote could not be asked without leaving the branch cell.
  fetchNoteFor(name) {
    return String(this.projects.get(name)?.fetchNote || "");
  }

  snapshot({ tookMs = null, settings = {} } = {}) {
    return {
      generatedAt: new Date().toISOString(),
      tookMs,
      settings,
      stats: this.stats,
      projects: [...this.projects.keys()].map((name) => ({
        ...this.publicProject(name),
        worktrees: this.rowsFor(name).sort((a, b) => String(a.path).localeCompare(String(b.path))),
      })),
    };
  }
}
