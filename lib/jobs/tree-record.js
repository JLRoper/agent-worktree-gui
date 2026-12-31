// THE RUN'S TREE RECORD, AND THE FILES IT LEFT: the measurement, the produced-file sweep, and the one move
// that follows a rename.
//
// Cut out of lib/jobs.js (row 644; the plan's J3 seam at docs/arch-review-r1-a.md:386-390) so that measuring a
// tree, adopting the files a turn produced and following a rename land in a file of their own. The three method
// blocks below are verbatim from lib/jobs.js at 70e76e9b (lines 1994-2060, 2446-2513 and 3721-3888 of the
// 7,615-line blob), and lib/jobs.js extends this class, so no caller changed and no `this.` was rewritten.
//
// WHY THIS CUT, AND WHY IT IS THE SMALLEST THAT COULD MOVE PURELY. Measured on that base: J2 (persistence) is
// 233 lines, J4 (steering and stopping) 356, J1 (the POST half of create) 739, and this seam 303 plus the 20-line
// helper below. J2 is smaller on paper and cannot be a pure move: `load()` writes the module-level `lineSeq`
// binding (lib/jobs.js:1500) that `push()` (:2158) and `revive()` (:7586) also write, and an ESM import cannot
// be assigned. J4 reads seven bindings destructured from globalThis.wtSteerable (lib/jobs.js:191-199) plus
// TERMINAL_RUN, waitsOf and endedRunWord, so a move has to decide which module owns that destructuring first.
// This seam carries one helper pair, and everything else it reads was already an import on the line it was
// lifted from.
//
// THE HELPER THAT TRAVELLED: ARTIFACT_EXT and isArtifactPath. They are the artifact rule this sweep applies and
// that `addFileArtifact` (which stays in lib/jobs.js) applies too, so there is one definition and lib/jobs.js
// imports it back. They are the only lines in this cut that are not byte-identical: each declaration gains
// `export`, and the bodies are untouched.
//
// WHAT STAYS BEHIND: the job record itself, `push`/`emit`/`finalise`, and the harvest seams `measureTree` calls
// once the measurement lands (harvestRelease, harvestDeliverables, harvestReview, harvestCollisions). A parent
// class may call a method the subclass defines: `this` is a Jobs instance at run time, so every one of those
// calls still lands.
//
// NO CYCLE: this module imports nothing from lib/jobs.js. A cycle would be eager here rather than inert, because
// the heritage clause `class Jobs extends JobsTreeRecord` reads this module's binding while both are being
// evaluated.
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { panelChildren, scopeForJob } from "../child-tree.js";
// THE LIVE-RUN VOCABULARY, from its leaf module: `settleBootRuns` below is the pass that has to tell a card the
// record calls live from one that already carries an ending, and the third state (`unknown`) is neither. Imported
// here rather than from lib/jobs.js, which this module may not import at all (the heritage clause reads this
// module's binding while both are evaluated).
import { isLiveJobStatus, UNKNOWN_JOB_STATUS } from "../live-status.js";
import { jobTreePath } from "../job-trees.js";
import { proposeClosed, todoCounts } from "../todos.js";
// The tree measurement's two text helpers. They were already imported by lib/jobs.js for this code; the import
// moves with the code that reads it.
import { cleanPath, linesOf } from "./console-lines.js";

// ---- the files an agent produced for the reader ---------------------------------------
// The card offers a "N files" button for things the reader is about to OPEN — a markdown doc, a SQL
// script, a key — not for the source an agent edits in place. Two sources feed it:
//   1. a `write_file` result, which reports {resolved_path, bytes_written};
//   2. at the end of a turn, the untracked files git reports in the run's directory, because an agent
//      that writes with `cat > x.sql` or `sqlplus @script` emits no write_file event at all.
// Extensions decide what counts: a .ts file an agent created is code, a .md/.sql/.key is a deliverable.
export const ARTIFACT_EXT = new Set([
  ".md", ".markdown", ".mdx", ".txt", ".rst", ".adoc",
  ".sql", ".csv", ".tsv", ".json", ".yaml", ".yml", ".xml", ".ini", ".conf", ".properties",
  ".key", ".pem", ".crt", ".cer", ".pub", ".p12", ".env",
  ".sh", ".ps1", ".bat", ".cmd", ".log", ".diff", ".patch",
]);

export function isArtifactPath(file) {
  const p = String(file || "").replace(/\\/g, "/");
  if (!p) return false;
  if (/\/(node_modules|\.git)\//i.test(p)) return false;
  return ARTIFACT_EXT.has(path.extname(p).toLowerCase());
}

export class JobsTreeRecord {
  // A worktree renamed on disk — its directory AND its branch, which is what the panel's naming does — takes every
  // record the panel keeps about that tree with it. `cwd`, `ownerPath` and `worktreePath` were the first three and
  // for a while the only three: measured by the panel's own dogfood run, the job that cut the tree was left with
  // `branch` and `tree.branch` spelling a branch git no longer had, and `tree.path` / `completion.worktree`
  // spelling a directory that was gone. A record that quotes a dead path is worse than no record — the card, the
  // digest the assistant reads and the completion notice all say "this is where the work is", and it is not.
  //
  // `branch`/`oldBranch` are the branch the tree's branch became and the one the records were written with; both
  // optional, because a rename whose branch half did not land moves nothing by name. Branch names are
  // case-sensitive in git, so they are compared exactly; paths keep the case-insensitive comparison every other
  // path in this file uses. `renamedFrom` is stamped on the records that moved, so a card can say the tree was
  // renamed instead of pretending the new path was always the one it had.
  repointPath(oldPath, newPath, { branch = null, oldBranch = null } = {}) {
    const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const clean = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const from = norm(oldPath);
    const to = clean(newPath);
    const branchFrom = String(oldBranch || "").trim() || null;
    const branchTo = String(branch || "").trim() || null;
    const branchMoved = Boolean(branchFrom && branchTo && branchFrom !== branchTo);
    // A branch-only rename passes the SAME path twice (the directory was held open and git refused to move it), and
    // that is not a move: stamping `renamedFrom` there would tell the reader a directory changed when none did.
    const pathMoved = Boolean(from && to && from !== norm(to));
    if (!pathMoved && !branchMoved) return 0;
    // The worktree's TODO list is keyed on this path (the row's own key), so it moves with the tree: without this a
    // renamed tree would come back with an empty section and the old list would be orphaned.
    if (pathMoved) this.todos?.repointPath?.(oldPath, to);
    const renamedFrom = pathMoved ? clean(oldPath) : null;
    let moved = 0;
    for (const j of this.jobs.values()) {
      let touched = false;
      if (pathMoved) {
        for (const field of ["cwd", "ownerPath", "worktreePath"]) {
          if (j[field] && norm(j[field]) === from) {
            j[field] = to;
            touched = true;
          }
        }
        // The measured tree and the completion payload are the two records that quote where the work IS; both
        // carry a path field and both were left behind by the old repoint.
        for (const holder of [j.tree, j.completion]) {
          if (!holder || typeof holder !== "object") continue;
          for (const field of ["path", "worktree", "movedTo"]) {
            if (holder[field] && norm(holder[field]) === from) {
              holder[field] = to;
              holder.renamedFrom = renamedFrom;
              if ("treeExists" in holder) holder.treeExists = existsSync(to);
              touched = true;
            }
          }
        }
      }
      if (branchMoved) {
        for (const holder of [j, j.tree, j.completion]) {
          if (!holder || typeof holder !== "object" || !holder.branch) continue;
          if (holder.branch === branchFrom) {
            holder.branch = branchTo;
            touched = true;
          }
        }
      }
      if (!touched) continue;
      moved += 1;
      this.emit(j);
    }
    return moved;
  }

  // An agent that writes with a shell (`cat > x.sql`, `sqlplus @script`) leaves no tool event, but it
  // does leave an untracked file. Only UNTRACKED ones count: a tracked file it edited is a change,
  // not a deliverable.
  //
  // Only files this turn could have written. The directory is not private to the run: a run started in
  // a project ROOT rather than its own worktree shares that root with every other agent, so sweeping
  // it blindly adopts whatever stray deliverable was already lying there and files it under the wrong
  // agent — measured: a handoff doc and a code review that another row's agent wrote weeks earlier
  // appeared on an unrelated card. A file written during the turn has an mtime at or after its start.
  async sweepArtifacts(j) {
    if (!j.cwd) return;
    const since = Date.parse(j.startedAt || "") || 0;
    const grace = 2_000; // filesystem timestamp granularity, and the moment between create and start
    let out = "";
    try {
      // windowsHide matters here more than anywhere else in this file: the sweep runs the moment a turn
      // settles, which is exactly while the reader is typing the next message on a card somewhere else.
      // Registered under the job's scope: a sweep still running when its scope is killed dies with it.
      out = (await (this.children || panelChildren).exec(scopeForJob(j.id), "git", ["-C", j.cwd, "status", "--porcelain", "--untracked-files=normal"], {
        timeout: 15_000,
        kind: "git",
        maxBuffer: 8 * 1024 * 1024,
      })).stdout;
    } catch {
      return; // not a git repo, or no git: the write_file path still covers it
    }
    const mtimeOf = (target) => {
      try {
        return statSync(target).mtimeMs;
      } catch {
        return null; // vanished between git and stat
      }
    };
    const ours = (mtime) => !since || (mtime !== null && mtime >= since - grace);
    for (const row of out.split(/\r?\n/)) {
      if (!row.startsWith("?? ")) continue;
      const rel = row.slice(3).trim().replace(/^"(.*)"$/, "$1");
      if (!rel) continue;
      const full = path.join(j.cwd, rel);
      if (rel.endsWith("/")) {
        // `--untracked-files=normal` collapses a wholly-untracked directory into one line, so a
        // deliverable written into a NEW folder (`docs/plans/x.md`) never named itself and never
        // appeared. If the directory is itself this turn's, the files inside it are too: enumerate
        // that one directory rather than the tree.
        if (!ours(mtimeOf(full))) continue;
        let listed = "";
        try {
          listed = (await (this.children || panelChildren).exec(scopeForJob(j.id), "git", ["-C", j.cwd, "ls-files", "--others", "--exclude-standard", "--", rel], {
            timeout: 15_000,
            kind: "git",
            maxBuffer: 4 * 1024 * 1024,
          })).stdout;
        } catch {
          continue;
        }
        for (const inner of listed.split(/\r?\n/).slice(0, 200)) {
          const f = inner.trim();
          if (!f || !isArtifactPath(f)) continue;
          const innerFull = path.join(j.cwd, f);
          if (!ours(mtimeOf(innerFull))) continue;
          this.addFileArtifact(j, innerFull, null);
        }
        continue;
      }
      if (!ours(mtimeOf(full))) continue; // older than this turn: someone else's file
      this.addFileArtifact(j, full, null);
    }
  }

  // The tree the run worked in, measured now rather than trusted from a scanned row: a row is for a worktree
  // the panel is watching and it ages out, while a run's tree can be removed the moment its turn ends — which
  // is exactly the case a notice has to be able to tell apart from a run that committed and finished.
  async measureTree(j) {
    if (!j) return null;
    // `pending` says the tree facts have not landed yet. The notice is not filed until they have (the sentry
    // skips a finish whose measurement is in flight and files it on its next pass): measured on a live turn,
    // an alert fired in the same second as the settle read "commits not measured" and the reader had to reopen
    // the card to find out whether there was anything to merge.
    const tree = { at: Date.now(), pending: true, exists: false, path: null, branch: null, base: null, commits: null, subjects: [], dirty: null, untracked: null, note: "" };
    j.tree = tree;
    // A turn that was a reply has no tree of its own; the thread's first turn does, and the tree is the same.
    const owner = this.firstOfThread(j.thread);
    // The run's own directory first (lib/job-trees.js): a card mis-attached to the checkout that CONTAINS its
    // worktree would otherwise measure the reader's own tree — its dirty files, its branch — as the worker's.
    const guesses = [jobTreePath(j), j.worktreePath, j.cwd, owner?.worktreePath, owner?.ownerPath]
      .map(cleanPath)
      .filter((p, i, all) => p && all.indexOf(p) === i);
    const base = j.baseSha || null;
    tree.base = base ? base.slice(0, 8) : null;
    if (!guesses.length || !(j.worktreePath || j.ownerPath || j.existing)) {
      // A turn that was never meant to work in a project tree (the panel's own assistant reads the board):
      // saying so is the honest answer, and there is nothing to measure.
      tree.note = "this run had no tree of its own";
      tree.pending = false;
      this.finalise(j);
      this.emit(j);
      return tree;
    }
    const repo = cleanPath(j.projectPath || j.cwd || "") || null;
    // Every read this measurement makes is the job's own: registered under `job:<id>`, so a cancel or a second
    // settle kills one and the tree goes with it rather than a git read lingering on a card nobody is watching.
    const scope = scopeForJob(j.id);
    const git = (args, cwd = repo) =>
      (this.children || panelChildren)
        .exec(scope, "git", ["-C", cwd, ...args], { timeout: 20_000, kind: "git" })
        .then((r) => String(r.stdout || "").trim())
        .catch(() => null);
    // Where the tree is NOW. A finished tree is auto-named after its agent — the panel moves the directory and
    // renames its branch — and a measurement that lands inside that move reads a path that is already gone.
    // Measured live: a run the wall-clock cap killed was written up as "worktree gone, commits not measured"
    // while the tree sat one directory name over, with nothing committed in it. The recorded paths are the
    // first guess; `git worktree list --porcelain` is the authority, because it names every worktree WITH its
    // branch and follows a move that the panel's own records have not caught up with yet.
    const locate = async () => {
      for (const p of guesses) if (existsSync(p)) return p;
      const listed = await git(["worktree", "list", "--porcelain"]);
      if (!listed) return guesses[0];
      let block = null;
      for (const line of linesOf(listed)) {
        if (line.startsWith("worktree ")) block = { path: cleanPath(line.slice(9)) };
        else if (line.startsWith("branch ") && block) block.branch = cleanPath(line.slice(7)).replace("refs/heads/", "");
        else if (block && !line.trim()) {
          const samePlace = guesses.some((p) => p.toLowerCase() === block.path.toLowerCase());
          const sameBranch = Boolean(j.branch && block.branch) && j.branch.toLowerCase() === block.branch.toLowerCase();
          if ((samePlace || sameBranch) && existsSync(block.path)) {
            if (samePlace && !sameBranch) tree.movedTo = block.path;
            return block.path;
          }
          block = null;
        }
      }
      return guesses[0];
    };
    // One read of the tree, as its own function so it can be run twice: the panel renames a worktree AND its
    // branch the moment the agent's own title lands — which is right after a turn ends — and a git call that
    // lands inside that window fails. Measured live: a run that committed 329cfd3 read back "could not count
    // 44a6a57c..HEAD" at the settle, and the commit was there a second later under its new branch name.
    const readTree = async () => {
      const dir = await locate();
      tree.path = dir || null;
      tree.exists = Boolean(dir) && existsSync(dir);
      tree.subjects = [];
      if (tree.exists) {
        tree.branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"], dir)) || j.branch || null;
        const status = await git(["status", "--porcelain"], dir);
        if (status !== null) {
          const rows = status.split(/[\r\n]+/).filter((l) => l.trim());
          tree.untracked = rows.filter((l) => l.startsWith("??")).length;
          tree.dirty = rows.length - tree.untracked;
        }
        if (base) {
          const count = await git(["rev-list", "--count", `${base}..HEAD`], dir);
          tree.commits = count !== null && /^\d+$/.test(count) ? Number(count) : null;
          if (tree.commits) tree.subjects = ((await git(["log", "--format=%h %s", `-${Math.min(tree.commits, 8)}`, `${base}..HEAD`], dir)) || "").split(/[\r\n]+/).filter(Boolean);
          else if (tree.commits === null) tree.note = `git could not count ${tree.base}..HEAD in ${tree.path}`;
        } else {
          tree.note = "the commit this turn started from was never read (its directory is not a checkout)";
        }
      } else if (base && j.branch) {
        // The tree is gone (a `-w` run that commits nothing has its tree removed at the end). Its branch may
        // still have a ref in the repo it was cut from, and that is what tells the two cases apart.
        const count = await git(["rev-list", "--count", `${base}..${j.branch}`], repo);
        tree.commits = count !== null && /^\d+$/.test(count) ? Number(count) : null;
        if (tree.commits) {
          tree.subjects = ((await git(["log", "--format=%h %s", `-${Math.min(tree.commits, 8)}`, `${base}..${j.branch}`], repo)) || "").split(/[\r\n]+/).filter(Boolean);
        } else {
          tree.note = `the worktree is gone and ${j.branch} has no ref left to count against ${tree.base}`;
        }
      } else {
        tree.note = "the run's worktree is gone and it recorded no branch of its own";
      }
    };
    await readTree();
    // One more try when the tree could not be found or counted: both are what a rename in flight looks like,
    // and the second read asks git again rather than trusting the path the first read was given.
    if (base && (!tree.exists || tree.commits === null)) {
      tree.attempts = 2;
      await new Promise((r) => setTimeout(r, 1200));
      await readTree();
    }
    tree.pending = false;
    // ---- the TODO list, on the way out ---------------------------------------------------------------------
    // A worker cannot call the panel: it writes `TODO DONE 3` on its own line in its FINAL message and the panel
    // reads it here, once the run has settled and its tree has been measured. Every line is applied and journalled
    // with who claimed it, and NOTHING is refused in silence — an id that is not in this list, or a line that cannot
    // be read at all, is said on the card.
    //
    // Then the reconcile prompt, which is the reader's stated hard part: a run that left commits while claiming
    // NOTHING is the run whose list is now a lie. The card says so, with the commits it saw, and may PROPOSE which
    // items look closed — it never marks anything done on its own, because a wrong auto-completion is worse than an
    // unfinished line.
    if (this.todos && !j.todoHarvested) {
      j.todoHarvested = true;
      const harvest = this.todos.harvest({ job: j, finalText: String(j.finalMessage || "") });
      j.todo = harvest;
      const claimed = harvest.changes.filter((c) => c.op !== "add").length;
      for (const c of harvest.changes) {
        this.push(j, { kind: "dim", text: `⇢ TODO #${c.id} ${c.op}${c.status ? ` → ${c.status}` : ""}: ${String(c.text || "").slice(0, 120)}` });
      }
      for (const r of harvest.refused) {
        const which = r.id === null || r.id === undefined ? "" : ` ${r.id}`;
        this.push(j, { kind: "raw", text: `⚠ TODO ${r.op}${which} was NOT applied — ${r.error}` });
      }
      const commitCount = Number(tree.commits) || 0;
      const subjects = Array.isArray(tree.subjects) ? tree.subjects : [];
      if (commitCount > 0 && !claimed) {
        const list = this.todos.forRow(null, tree.path || j.worktreePath || j.ownerPath || j.cwd, { journal: 0 });
        const proposes = proposeClosed(list?.items || [], subjects);
        const counts = todoCounts(list?.items || []);
        this.push(j, {
          kind: "raw",
          text: `⚠ this run left ${commitCount} commit${commitCount === 1 ? "" : "s"} (${subjects.slice(0, 4).join(" · ") || "no subjects read"}) and claimed no TODO item — the list still reads ${counts.open} open${counts.total ? ` of ${counts.total}` : ""}${proposes.length ? `; ${proposes.map((p) => `#${p.id} looks closed by “${p.because}”`).join("; ")}` : ""}. Nothing was marked done on its own: reconcile it by hand, or have the assistant write the TODO lines.`,
        });
      }
    }
    // ---- the release request, on the way out ----------------------------------------------------------------
    // A worker can never remove its own tree: its cwd is inside it, and on Windows an open handle keeps the directory
    // busy. So it asks instead - one `RELEASE <tree> | <why it is finished>` line in its FINAL message - and the
    // request is recorded against the tree here, beside the TODO lines. NOTHING is acted on from this run: the
    // executor (lib/worktrees.js) is swept after the turn has settled, and it refuses unless every gate passes on
    // evidence the panel measured itself.
    this.harvestRelease(j);
    // The DELIVERABLES list, on the same seam: one `DELIVER <kind> <target> | <title>` line in the FINAL message is
    // resolved, validated against the filesystem NOW, and recorded — with the tree THIS pass located, not the path
    // the job was created with (a finished tree is auto-named, and the job's copy is already stale).
    this.harvestDeliverables(j, tree);
    // The REVIEW LANE, on the same seam and for the same reason: the delivery is the run's own last words plus the
    // row's close reason, read ONCE after the run has settled (`lib/review-inbox.js`). The card it becomes is drawn
    // by the PANEL from this record - the agent inside the run never emits it - so a reader who never presses
    // Reviewed costs the run nothing: the row simply stays amber and counted.
    this.harvestReview(j, tree);
    // …and the worker's own COLLISION lines, filed against this tree: the one overlap report the scan cannot produce.
    this.harvestCollisions(j, tree);
    this.finalise(j);
    this.emit(j);
    return tree;
  }

  // ---- THE BOOT SETTLE: what the panel owes every run its record still calls live ----------------
  //
  // MEASURED TWICE ON THE NIGHT OF 2026-12-30 (queue row 1697), and it cost work both times. A panel bounce kills
  // the in-flight runs; the cards afterwards carry the panel's own sentence about a run whose events answer 404 and
  // no tool count moves - but the STORE still calls the run `running`, so every repair door refuses: `queue action
  // requeue` answers "a requeue would take a live row", and a SPAWN naming the row answers "task already has a live
  // run", until some stale detector eventually fires. That left a MERGEABLE, FINISHED pull request (#1744)
  // unlandable for half an hour on row 1671, and cost row 1673 its completion report.
  //
  // THE CORRECTION THAT SHAPES THIS PASS, learned on the same night: a missing event stream and a frozen
  // `lastActiveAt` are NOT evidence of death. Row 1671's run answered 404 on its stream, sat at t131 for 26
  // minutes, refused every repair door - and then COMPLETED NORMALLY, its own gate having run a single
  // 1,196-second test call. So this pass is driven by ONE thing only: the gateway's own run status. Never by idle
  // time, never by the 404 alone, never by the record's own guess. A settle that kills a live run costs the work it
  // was doing, which is strictly worse than the blocked repair this exists to end.
  //
  // FOUR ANSWERS, and each one is recorded on the card:
  //   ALIVE       the gateway still has the run -> re-attach and settle NOTHING (`reattachRestored`);
  //   FINISHED    the gateway answers a normal terminal word (`completed`) -> adopt the run's own outcome
  //               (`adoptRun`): the card records what happened and is never called interrupted;
  //   ENDED       the gateway answers `interrupted`, has no record of the run, or declines to describe it ->
  //               `interrupted` with the reason and the moment the panel decided, its run hold released and its
  //               tree free (`markRunGone` / `markInterruptedByRestart`). That status is what the queue's own
  //               settle reads to put the row back to `queued` (lib/assistant/queue-read.js `settleTasks`, a file
  //               this module does not own and does not write), and it is what makes `requeue` and a re-issue
  //               legal again at once;
  //   NO ANSWER   the gateway cannot be reached, or answers without a verdict -> settle NOTHING and say so plainly,
  //               once, per card (`markRunUnanswered`), leaving the question owed for the orphan sweep.
  //
  // WHY IT RUNS FROM THE RECORD'S OWN `load()` AND NOT FROM THE SERVER'S LISTEN CALLBACK: the panel's boot
  // reconcile is called once, after a probe, and the server SKIPS it entirely when the gateway is not up yet - so a
  // bounce that comes back before the gateway does leaves every restored card unresolved with nothing said about
  // why. This pass runs at the one moment the record exists. It is safe to run when nothing answers, because a
  // gateway that is not there is not evidence about any run.
  //
  // The decision itself is NOT re-implemented here: each card goes through `settleRestoredRun` (lib/jobs.js), the
  // same one function the boot reconcile, the orphan sweep and the card's own press use, so the four answers can
  // never disagree with the rest of the board.

  /** The cards a boot has to ask the gateway about: a run id the record calls live, or one it has not answered for. */
  bootSettleCandidates() {
    return [...this.jobs.values()].filter(
      (j) =>
        j &&
        j.runId &&
        // A CARD THIS PROCESS IS WATCHING IS NOT BOOT SETTLE'S (queue row 1714). `follow()` holds the run's stream and
        // settles the card on the run's own ending with the full account - files saved, park withdrawn, tree released,
        // and the `resolvedWithoutStream` mark. A boot pass that asked about the same card raced that settle: on
        // 2026-12-31 the pass adopted a card whose events had answered 404 and its `adoptRun` wrote the status without
        // the salvage or the mark, so a test that pinned the mark read null on main. The boot pass exists for the cards
        // a boot restored and nobody is watching; a followed card has a watcher.
        !j.following &&
        // AND A CARD CREATED AFTER THE RECORD WAS READ IS NOT A BOOT QUESTION AT ALL: `load()` snapshots the ids it
        // restored, and those are the cards this pass asks about. Without the snapshot, a card created a moment after
        // the panel came up was caught by the timer below and adopted behind its own stream handler's back.
        (!this.bootCards || this.bootCards.has(String(j.id))) &&
        // A card already written off in THIS process is settled, not a candidate: `runGone` is only ever set by the
        // writer that recorded the ending.
        !j.runGone &&
        (isLiveJobStatus(j.status) || j.status === UNKNOWN_JOB_STATUS || j.awaitingGateway === true),
    );
  }

  /**
   * Settle every run the record still calls live, on the gateway's own answer and nothing else.
   *
   * `ask` is the per-card question - `settleRestoredRun` unless a caller hands its own (a test's script). `probe`,
   * when the caller already made one, is the transport read this pass would otherwise make.
   *
   * @returns {{asked: number, settled: string[], adopted: string[], reattached: string[], held: string[],
   *            unanswered: string[], unreached: boolean, at: string}}
   */
  async settleBootRuns({ reason = "boot", ask = null, probe = null, at = null } = {}) {
    const when = at == null ? new Date() : new Date(at);
    const stamp = when.toISOString();
    // ONE ASK PER RUN PER PROCESS. `load()` can legitimately run twice in one process (a caller re-seeding the
    // store, a test driving the boot), and a second boot must not re-subscribe a run the first one already
    // re-attached: two subscriptions to one run is a second stream and a second "re-attached" line, which is the
    // defect the single-flight `reconciling` already prevents for two CONCURRENT asks. This is the same rule for
    // two SEQUENTIAL ones. The orphan sweep and the card's own press still ask again - they call the decision, not
    // this pass - which is what keeps an unanswered run retryable.
    if (!this.bootSettleAsked) this.bootSettleAsked = new Set();
    const candidates = this.bootSettleCandidates().filter((j) => !this.bootSettleAsked.has(String(j.runId || "")));
    const out = { asked: 0, settled: [], adopted: [], reattached: [], held: [], unanswered: [], unreached: false, at: stamp };
    if (!candidates.length) return out;
    for (const j of candidates) this.bootSettleAsked.add(String(j.runId || ""));
    // ONE transport read before any card is asked: a gateway that is not there yet is a fact about the question, not
    // about any run, and asking eighty cards one by one would spend eighty refusals to learn it.
    let reach = probe;
    if (reach == null) {
      try {
        reach = await this.probe({ fresh: true });
      } catch (e) {
        reach = { reachable: false, error: String((e && e.message) || e) };
      }
    }
    if (!reach || reach.reachable !== true) {
      const why = String(
        (reach && (reach.error || (reach.status ? `the probe answered HTTP ${reach.status}` : ""))) || "the gateway gave no answer",
      );
      // NOTHING IS SETTLED ON SILENCE. Each card keeps its question and says, in its own voice, that this panel could
      // not tell - which is the opposite of the write-off that invented an ending for a run nobody had asked about.
      for (const j of candidates) this.markRunUnanswered(j, { probe: { reachable: false, error: why }, at: stamp });
      out.unreached = true;
      out.asked = candidates.length;
      out.unanswered = candidates.map((j) => j.id);
      this.onLog(
        `boot settle: the gateway cannot be reached (${why}) - nothing was settled about ${candidates.length} run(s); every card keeps its question and the orphan sweep asks again`,
      );
      this.schedulePersist();
      return out;
    }
    const readOne = typeof ask === "function" ? ask : (j) => this.settleRestoredRun(j);
    for (const j of candidates) {
      let verdict = null;
      try {
        verdict = await readOne(j);
      } catch (e) {
        verdict = { action: "unanswered", error: String((e && e.message) || e) };
      }
      out.asked += 1;
      const action = verdict && verdict.action ? String(verdict.action) : null;
      const status = String(j.status || "");
      // THE CARD'S OWN OUTCOME, not the ask's word: `interrupted` and `done` can both arrive as `adopted` (the
      // gateway ended the run itself), and it is the card the queue and the reader read.
      if (j.profileHold || action === "held") out.held.push(j.id);
      else if (status === "done" || status === "failed") {
        out.adopted.push(j.id);
        this.noteBootSettle(j, stamp, `the gateway answered ${action === "adopted" ? "a terminal word" : action} for run ${j.runId} and that ending was recorded as it came`);
      } else if (status === UNKNOWN_JOB_STATUS || action === "unanswered") out.unanswered.push(j.id);
      else if (isLiveJobStatus(status)) out.reattached.push(j.id);
      else {
        out.settled.push(j.id);
        // The hold the tree refusal reads is released by the writer that ended the run; this is the idempotent
        // second call, so a release can never depend on which writer ran first.
        try {
          this.releaseRunHold(j.runId, `boot settle (${reason}): the gateway answered for this run and it is over`);
        } catch {
          /* a ledger that cannot be written must not turn a settled card back into a live one */
        }
        this.noteBootSettle(j, stamp, `the gateway answered for run ${j.runId} and it is over - the card is ${status}, its tree is released, and its row goes back to queued`);
      }
    }
    if (out.settled.length || out.adopted.length || out.reattached.length || out.unanswered.length) {
      this.onLog(
        `boot settle (${reason}): asked ${out.asked} run(s) - ${out.settled.length} settled, ${out.adopted.length} recorded as the gateway ended them, ${out.reattached.length} re-attached, ${out.unanswered.length} with no verdict, ${out.held.length} parked`,
      );
    }
    if (out.settled.length || out.adopted.length) this.schedulePersist();
    return out;
  }

  // ONE line per card per boot, with the moment the panel decided: the reason and the time are the two things a
  // reader (and a requeue) need, and `bootSettledAt` is what keeps a second ask from writing a second line.
  noteBootSettle(j, stamp, said) {
    if (!j || j.bootSettledAt === stamp) return false;
    j.bootSettledAt = stamp;
    this.push(j, { kind: "dim", text: `⇢ boot settle ${stamp}: ${said}` });
    return true;
  }
}
