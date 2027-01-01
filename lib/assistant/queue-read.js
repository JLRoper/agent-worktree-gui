// The queue's READ MODEL: the derived flags a card and a preamble draw, the lane order, the counts and the digest.
//
// The first cut of the module-separation card for lib/assistant/queue.js
// (docs/reports/module-separation-plan-2026-11-28.html, entry #12, measured at 3bb43694), taken on 89f868eb. The card's
// range is 1,458-1,952. Re-measured on this base, the movable span is 1,458-1,944: the section's last declaration is
// settleTasks, whose closing brace is line 1,944, and the comment block after it (1,947-1,952) documents the HTTP
// surface that stays in the parent, so it stays with the file it describes.
//
// Four private helpers the moved section reads are also read by the operations that remain: `clip`, `nowIso`,
// `liveRunStatus` (with LIVE_RUN_STATUS) and `holdIsLiveStatus` (with HOLD_LIVE_STATUS). They are private on the
// parent's surface, so exporting them from there would change it; they move DOWN into this module and are exported
// at the foot, and the parent imports them back without re-exporting them. That is the only thing this move adds,
// and it is why the two files import each other: every read one makes of the other happens inside a function body,
// after both modules are evaluated, so the cycle is inert (proved by importing each file first in a fresh process).
//
// The public names are unchanged: decorateTasks, queueCounts, queueDigest and settleTasks are exported here and
// re-exported by ./queue.js, so every import site and every test still reads the old path.
// `sentenceOf` and `liveRowHolders` (the lane sentence and the holder list) came with the digest, which is the only
// reader of both; `roundOwesAssembly` came with the settle, which is the only caller.
import { jobTreePath } from "../job-trees.js";
import { notePathOf } from "../note-path.js";
import { laneRefusal, liveRowHolders, sentenceOf } from "../spawn-check.js";
import { intersectingFiles, normQueueFile } from "../queue-files.js";
import { roundOwesAssembly } from "../task-pipeline.js";
// The row's own run budget (queue row 915): the digest states it in seconds when the row names one, the same number
// the cut sends as run_budget.
import { budgetSeconds } from "../run-budget.js";
// THE WALK A ROW LEFT: the settle's close appends the landing entry to the same `trees` history the cut writes
// (queue row 956). Pure and shared, so the two writers cannot normalise an entry differently.
import { noteLanding, rowTreeOf } from "../row-trees.js";
// THE ATTEMPT LIST AS A CARD READS IT (queue row 1201): the live attempt first, the record behind it folded. Pure,
// and the same function the digest and the route read, so a card and a script cannot present one row two ways.
import { presentAttempts } from "../row-attempts.js";
// THE TOOL-CALL CAP (queue row 1625): a row whose run ended at its tool-call budget reads CAPPED, not STALE, and offers
// one press to continue the work in its own tree. The reading lives in lib/run-cap.js so the settle, the row and the
// continue brief all say the same number.
import { capOf, capSpent } from "../run-cap.js";
import {
  DIGEST_SIZE_DEFAULT,
  DIGEST_SIZE_MAX,
  TASK_OPEN,
  TASK_REASON_MAX,
  TASK_STATES,
  byQueueOrder,
  currentThread,
  holdState,
  holdTaskId,
  isTaskState,
  normRunId,
  roundLiveness,
  runLiveness,
  runOfTask,
  staleReason,
  taskAttempts,
  taskStateWord,
  taskThreads,
  taskThreadTrees,
  threadOfRun,
} from "./queue.js";

const clip = (s, n) => {
  const t = String(s ?? "");
  return t.length > n ? t.slice(0, n) : t;
};
const nowIso = (at) => new Date(at || Date.now()).toISOString();

// A job status whose turn is still going. The same list the page's own chip reads (public/queue-cards.js's
// QUEUE_LIVE), kept here because this module owns the verdict and the two must not drift.
const LIVE_RUN_STATUS = new Set(["running", "starting", "waiting", "waiting_for_approval", "queued"]);
const liveRunStatus = (status) => LIVE_RUN_STATUS.has(String(status || "").toLowerCase());

// A job status whose turn the panel is still holding. Kept local rather than imported from lib/jobs.js: this module
// is the queue's own schema and has never reached into the job store — the caller hands `jobs` in.
const HOLD_LIVE_STATUS = new Set(["running", "starting", "waiting"]);
const holdIsLiveStatus = (status) => HOLD_LIVE_STATUS.has(String(status || "").toLowerCase());

// ---- what a reader (and a preamble) is shown ----------------------------------------------------------

// HOW MANY FINISHED ROWS THE PANE DRAWS ON OPEN, and therefore how many of them a read asks the disk about (queue row
// 1174). The pane's own copy of this number is QUEUE_FIRST in public/board/queue-row.js - a page cannot import a server
// constant, so the two are pinned equal by a test rather than by a shared module. Every OPEN row is always drawn and
// always read; the finished history is drawn twenty at a time, and `Load 50 more` only widens the window over rows a
// read has already answered for.
export const TREE_READ_WINDOW = 20;

// The ids of the finished rows a read should look at: the newest `window` of them that name a tree. A row the pane
// never draws is a row no reader can act on, and asking the disk about it is the stat this rule exists to save.
function finishedReadIds(list, window) {
  const raw = Number(window);
  // `Infinity` is how a caller says "look at every row" (a settle, a proof); anything unusable asks about none.
  const n = raw === Infinity ? Number.MAX_SAFE_INTEGER : Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
  if (n <= 0) return new Set();
  return new Set(
    list
      .filter((t) => t?.state === "done" && t?.worktree)
      .map((t) => Number(t.id))
      .filter((id) => Number.isFinite(id))
      .sort((a, b) => b - a)
      .slice(0, n),
  );
}

// THE TREE a live run holds, for a row: the one fact a SPAWN needs about a tree that the row's state word does not
// say. Same comparison lib/jobs.js `liveJobsInTree` makes (a path key, live statuses only), kept here on the two
// facts the caller hands in (`jobs`, `worktree`); the row's OWN run is left out by run id and by thread, because
// that run is the row running, not somebody else holding its tree.
const normTreeKey = (p) =>
  String(p ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
function treeHolder(tree, jobs, { runId = null, thread = null } = {}) {
  const at = normTreeKey(tree);
  if (!at || !Array.isArray(jobs)) return null;
  const held = jobs.find(
    (j) =>
      j &&
      holdIsLiveStatus(j.status) &&
      String(j.id || "") !== String(runId || "") &&
      String(j.thread || "") !== String(thread || "") &&
      normTreeKey(jobTreePath(j)) === at,
  );
  return held ? { id: held.id, thread: held.thread || null, status: held.status } : null;
}

/**
 * The tasks with their DERIVED flags, without touching the file. Two rules:
 *
 *   stale    a task marked running whose thread has no live run in the job store. The run is gone; the task is not
 *            running any more, whatever the file says. A task with no thread at all is stale too — nothing is running
 *            it and nothing ever will until somebody gives it one.
 *   conflict a queued task whose files touch those of a row a live job is working. It is skipped with the reason, in
 *            the digest and on the tab: starting it would put two workers in one file. A running row whose thread
 *            has no live run is STALE and holds nothing, and a restored run reads unknown until the gateway answers,
 *            so neither skips anything. The live holder's own title and id travel with the reason, so the assistant
 *            can decide which one waits.
 *
 * A parked row also carries its hold's verdict (`holdState`), and the open rows carry their lane (see `laneInfo`).
 * Both are computed here rather than in the digest so the tab, the preamble and a script read the same answer.
 *
 * `rowFor(task)` returns the scanned row for the task's worktree (or null), so a running task can carry its PR verdict
 * without a second git read. A task with no worktree carries no row. `jobs` is optional: the route's read hands in
 * `isLive` and `rowFor` and no job list, and a hold whose verdict needs the store then reads `null` (honest) rather
 * than a guess. The settle always has the store, and that is the pass that acts.
 */
export function decorateTasks(tasks, { isLive = () => false, rowFor = () => null, jobs = null, permissionStatus = null, childrenFor = null, treeExists = null, treeWindow = TREE_READ_WINDOW, at = new Date(), todoCountsOf = null } = {}) {
  const list = Array.isArray(tasks) ? tasks : [];
  // Two passes on purpose: the stale flag belongs to a running task, and a queued task's conflict is judged against
  // the running rows as they were decorated. The live-holder rule is the whole test: a queued row is skipped ONLY by
  // a row a LIVE job is working, and a running row whose thread has no live run reads STALE and holds nothing. A
  // stale row is therefore never a holder, never appears in `conflict.with`, and is never named as a blocker in a
  // skip reason. A CAPPED row (queue row 1625) holds nothing for the same reason - its run has ended - and reads its
  // own word instead of STALE, with the one press that continues the work in its own tree.
  const running = list.filter((t) => t.state === "running").map((t) => runningFlag(t, { isLive, rowFor, jobs, childrenFor, todoCountsOf }));
  const out = list.map((t) => {
    if (t.state === "running") return running.find((r) => r.id === t.id) || runningFlag(t, { isLive, rowFor, jobs, childrenFor, todoCountsOf });
    const o = { ...t, files: [...t.files] };
    // The row's own project is the fallback a card uses when the task itself does not name one: a task with no
    // worktree (queued, never cut) is still about a project when its row knows.
    const rawRow = t.worktree ? rowFor(t) : null;
    const facts = rowFacts(rawRow, t.worktree);
    if (facts) o.row = facts;
    // THE ATTEMPT LIST, on a row that is not running too (queue row 1201): a queued row can carry the attempts that
    // died, and a done row the one that finished. Nothing here is reordered - the card draws `threads` in the record's
    // order - and `runAttempts` is the same presented list a live row carries, newest first with the history folded.
    const attempts = taskAttempts(t, { jobs, isLive: liveRunStatus });
    const presented = presentAttempts(attempts, { runId: normRunId(t.runId) });
    if (presented.length) o.runAttempts = presented;
    // THE ATTEMPT THE ROW IS ON, for a row that is NOT running (queue row 1193). `threads[]` ends on the newest LINK,
    // and a cancelled duplicate can be linked after a run ended; the record keeps which run each link was made for
    // (`threadRuns`), so the attempt is the thread recorded for the run the row names. It is read from the RECORD
    // because that is all a done row has - nothing live is left to resolve against - and a queue file written before
    // that field existed falls back to the store, which can still place the run while it holds it.
    const onRun = threadOfRun(t) || (Array.isArray(jobs) ? String(runOfTask(t, jobs)?.thread || "").trim() : "") || null;
    if (onRun) {
      o.runThread = onRun;
      o.thread = onRun;
      // …AND IT IS ON THE CARD'S LIST (queue row 1201). The attempt a row is ON may be a thread `threads` never got -
      // a keyless cut wrote only its receipt - so the agent line for the run that finished (or died) had no line to
      // draw. Appending it keeps the record's order, and for a done row the append IS the newest link, which is what
      // `currentThread` reads. A row whose record already carries it is left exactly as it was.
      const knownThreads = Array.isArray(o.threads) ? o.threads : [];
      if (!knownThreads.includes(onRun)) o.threads = [...knownThreads, onRun];
    }
    // The agent lines are built AFTER `threads` is final: `agentRows[i]` must be the tree of `threads[i]`, or a card
    // paints the live attempt's path on the dead attempt's line.
    withAgentRows(o, t, rowFor, attempts);
    withChildren(o, t, rawRow, childrenFor);
    // HOW LONG AND HOW FAR BEHIND, on the row itself: READY is a state word a card cannot explain alone.
    if (t.state === "ready") o.ready = readyFacts(o, rawRow, at);
    if (t.state === "queued" && t.files.length) {
      // THE LANE, decided by the same predicate the cut refuses with (lib/spawn-check.js `laneRefusal`). Before this,
      // the digest skipped a row whenever a running row touched its files - including a STALE running row whose run
      // had ended - while the cut refused only a live worker on the ROW or a live run in the TREE. A shared file was
      // neither, so the digest printed SKIP and the pre-flight answered ok:true for the same row. Now both read
      // `liveRowHolders` + `laneRefusal`: a holder is another row a live job is working, and the sentence built here
      // is the sentence the cut throws.
      const holders = liveRowHolders({
        task: o,
        rows: running,
        // THE SAME PROJECT THE CUT USES (queue row 1306): `docs` in this repository is not `docs` in another, and a
        // SKIP printed from a cross-project path is a sentence about two different files.
        project: String(o.project || o.row?.project || "").trim() || null,
        liveness: (r) =>
          r.stale || r.capped
            ? { live: false }
            : {
                live: true,
                thread: currentThread(r),
                // A round's live job is the one the round's ledger names; a plain row's is the run it NAMES. The row's
                // own id is not a run id, so it is never used as one: an unnamed run is named by its thread instead.
                jobId: r.runBy === "round" && r.runJob ? r.runJob : normRunId(r.runId),
                // EVERY NAME of that run, so an allow-overlap entry written against the panel's job id covers a row
                // the digest names by its run id (lib/lane-allow.js).
                runs: [r.runBy === "round" && r.runJob ? r.runJob : normRunId(r.runId), r.runId, r.runJob].filter(Boolean),
                status: r.runStatus || "running",
              },
      });
      const lane = holders.length ? laneRefusal({ task: o, holders }) : null;
      if (lane && lane.allowed !== true) {
        o.conflict = {
          with: holders.map((h) => ({ id: h.id, title: h.title || "", thread: h.thread, job: h.jobId || null })),
          files: [...new Set(holders.flatMap((h) => h.files.map(normQueueFile)))],
        };
        o.skipped = sentenceOf(lane);
        o.laneRefusal = { code: lane.code, holder: lane.holder, files: lane.files };
      } else if (lane) {
        // A recorded exception is not a SKIP and not a silence: the row may start, and the digest says who allowed the
        // overlap and which file, because a waiver nobody can read later is the same as no record at all.
        o.laneAllowed = { holder: lane.holder, files: lane.files, allow: lane.allow };
      }
    }
    // THE TREE a live run holds. A row's state word says what the ROW is doing; it does not say that a SPAWN naming
    // that tree would be refused, which is the fact the assistant needs before it writes the line (lib/jobs.js
    // refuses a second cut in a held tree). The row's own run is not a holder - it is the row running - so it is
    // left out by run id and by thread, and the digest's LIVE half already reports it.
    if (Array.isArray(jobs)) {
      const held = treeHolder(t.worktree, jobs, {
        runId: t.state === "running" ? t.runId : null,
        // Only a RUNNING row's own thread is excluded: on a queued row a live run on its thread is the leftover
        // attempt that would make a SPAWN carrying its id refused, which is exactly the fact worth naming.
        thread: t.state === "running" ? currentThread(t) : null,
      });
      if (held) o.treeHeld = held;
    }
    return o;
  });
  // WHICH ROWS A READ LOOKS AT (queue row 1174). Every OPEN row is drawn, so every open row is asked about. The finished
  // history is only ever drawn through the pane's window (`finishedReadIds`), so only that window is asked about: 316
  // rows naming a tree in the reader's own store, ~200 of them finished and never on screen, was the stat per row per
  // read that made the tab take ten to fifteen seconds to be current. A row outside the window is answered from what
  // this process already read for its path (`treeExists.known`) and NEVER stat-ed for it: asked nothing, it carries no
  // flag, which is the same "not looked" an absent flag has always meant here.
  const looked = typeof treeExists === "function" ? finishedReadIds(out, treeWindow) : null;
  for (const t of out) {
    // THE TREE THIS ROW NAMES IS GONE FROM DISK. Derived here, once, for every reader of the decorated row: the card,
    // the digest and the briefing draw the same answer, and the page never stats a path itself. `treeExists` is the
    // caller's read (the route hands a memoised one); a caller that hands none gets NO field rather than a guess -
    // an absent flag and a false one must not be two ways of saying "I did not look". A row with no binding has
    // nothing to lose, so the flag is only ever set from a path the row actually carries.
    if (typeof treeExists === "function" && t.worktree) {
      const drawn = t.state !== "done" || looked.has(Number(t.id));
      const answer = drawn ? treeExists(t.worktree) : typeof treeExists.known === "function" ? treeExists.known(t.worktree) : undefined;
      if (answer === false) t.worktreeGone = true;
      else if (answer === true) delete t.worktreeGone;
    }
    // A FINISHED ROW AND THE TREE IT RAN IN (queue row 1789). The binding is cleared the moment the directory is gone
    // (lib/queue-prune.js), and a card that then said nothing could not be told from a row that ran in no tree at all -
    // which is the keyless cut, and the fact a wave needs to pin its lane. Both answers are derived HERE, once, from the
    // row's own record (lib/row-trees.js rowTreeOf), so the card draws a field and stats nothing, and the two states can
    // never be confused: `treeRecorded` means the record still names the tree, `treeGap` means nothing does.
    if (t.state === "done" || t.state === "parked") {
      if (!t.worktree) {
        const recorded = rowTreeOf(t);
        if (recorded) t.treeRecorded = { path: recorded.path, from: recorded.from };
        else t.treeGap = true;
      }
    }
    // A hold is judged on every row that CARRIES one, not only on a park: a queued row's `task` hold is the rule the
    // pane's drag obeys ("cannot go above the row it holds for"), and the tab reads the same verdict the digest does.
    if (t.hold) t.holdState = holdState(t.hold, { isLive, jobs, tasks: list, task: t, permissionStatus });
    // THE WAVE FILING THE READER HAS NOT ANSWERED YET (queue row 1198). A cut at a tier that asks writes `asked` on the
    // row and nothing on the map; the answer lives in the permission store, so this read resolves it here: still
    // pending stays `asked` (the row says the filing waits), a deny is `denied`, a swept record is `expired`, and any
    // other answer is the resume's own `attached`. One read per row that carries the field, and no write: the row's
    // record is evidence, and the store's state is the truth about the card.
    if (t.initiativeAttach && t.initiativeAttach.state === "asked" && typeof permissionStatus === "function") {
      let read = null;
      try {
        read = permissionStatus(t.initiativeAttach.requestId);
      } catch {
        read = null;
      }
      if (read) {
        if (read.expired) t.initiativeAttach = { ...t.initiativeAttach, state: "expired", why: read.why || null };
        else if (!read.pending && String(read.choice || "").trim().toLowerCase() === "deny") {
          t.initiativeAttach = { ...t.initiativeAttach, state: "denied", why: read.why || null };
        } else if (!read.pending) t.initiativeAttach = { ...t.initiativeAttach, state: "attached", why: read.why || null };
      }
    }
    // …and a park the panel cannot TEST is judged one step further, so the digest can say its prose has gone stale.
    // This is a DERIVED field only: `settleTasks` still refuses to touch such a row, and nothing here writes.
    const stale = staleReason(t, list);
    if (stale) t.staleReason = stale;
  }
  return laneInfo(out);
}

/**
 * Order the rows that claim a common file, without starting anything.
 *
 * Two rows that claim ANY file in common are in one LANE, named by a file they share: `lib/assistant.js`. The lane is
 * the CONNECTED SET of rows under the file rule (`filesIntersect`), not one row's head file: A and B share x, B and C
 * share y, so A, B and C are one lane even though A and C share nothing. Membership by a single lane name would drop C
 * out of the order - and a row outside the lane is a row nobody is told to wait for - which is exactly how two workers
 * reached the same file while the digest was printing an order that did not name either of them.
 *
 * A lane is ordered by id, and a row whose run is LIVE heads it: it is already going, and calling a queued row with a
 * lower id "the head" would tell the live row to wait for a start that has not happened. With no live member the head is
 * the lowest id, as before. Every QUEUED member with a live peer reads `waitingOn`, carrying the FILE it shares with
 * that peer (and the peer's id), so the sentence names the file the two rows actually collide on - which is often not
 * the lane's own name. Starting either row now would put two workers in that file, which is the same rule the conflict
 * flag states, said as an order rather than as a warning.
 *
 * Only a QUEUED or RUNNING row takes part. A parked row is not a candidate to go first - it is waiting for somebody to
 * release it - so it neither heads a lane nor is ordered behind one; saying "after #2" about a row that will not start
 * until a reader acts is a worse answer than saying nothing.
 *
 * The lane is derived, not stored, unless a row carries its own (`lane` on the file), which still names the lane for
 * every member of its connected set: a queue file written before lanes existed still orders correctly, and there is one
 * fewer fact to keep in step. Nothing here changes a state or an id - the panel renders the order and the assistant
 * decides what to start.
 */
function laneInfo(rows) {
  const open = rows
    .filter((t) => t.state === "queued" || t.state === "running")
    .slice()
    .sort((a, b) => Number(a.id) - Number(b.id));
  if (open.length < 2) return rows;
  // A UNION-FIND over every claimed file, so "same lane" is exactly "reaches another member through shared files".
  const parent = new Map(open.map((t) => [t, t]));
  const rootOf = (t) => {
    let at = t;
    while (parent.get(at) !== at) at = parent.get(at);
    return at;
  };
  const label = new Map(); // root -> the lowest path the set shares, used when no member names a lane
  const join = (a, b, shared) => {
    const ra = rootOf(a);
    const rb = rootOf(b);
    const best = [label.get(ra), label.get(rb), ...shared].filter(Boolean).sort()[0] || null;
    if (ra === rb) {
      label.set(ra, best);
      return;
    }
    parent.set(rb, ra);
    label.set(ra, best);
  };
  for (let i = 0; i < open.length; i += 1) {
    for (let j = i + 1; j < open.length; j += 1) {
      const shared = intersectingFiles(open[i].files, open[j].files).map(normQueueFile).sort();
      if (shared.length) join(open[i], open[j], shared);
    }
  }
  const groups = new Map();
  for (const t of open) {
    const root = rootOf(t);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(t);
  }
  for (const members of groups.values()) {
    // One row alone in a connected set has nothing to be ordered against, so it is left exactly as it was.
    if (members.length < 2) continue;
    // A row that carries its own lane name still names the set (the lowest id that carries one wins, so every member
    // agrees); otherwise the lowest path the set shares is the name.
    const carried = (members.find((t) => String(t.lane || "").trim()) || {}).lane;
    const lane = String(carried || "").trim() || label.get(rootOf(members[0])) || intersectingFiles(members[0].files, members[1].files).map(normQueueFile).sort()[0];
    if (!lane) continue;
    // The LIVE members are already going, so the lowest-id one heads the lane; a queued row with a lower id is behind
    // it whatever the ids say. No live member: the lowest id heads it, as it always did.
    //
    // A ROW WHOSE RUN HAS ENDED DOES NOT HEAD A LANE (queue row 1625). It stayed a member because its state still reads
    // `running` - a capped row, and a stale one, both keep the work open - and with a lower id it took the head, so the
    // dependant row read "lane lib/x.js after #1618" and waited behind a run that had already finished. That is the
    // twenty minutes measured on row 1624. The order is who GOES next, so a member that cannot go - stale, or capped
    // until somebody presses Continue - is put behind every member that can.
    const live = members.filter((t) => t.state === "running" && t.stale !== true && !t.capped);
    const ready = members.filter((t) => t.state === "queued");
    const head = (live.length ? live : ready.length ? ready : members)[0];
    for (const t of members) {
      t.lane = lane;
      t.laneHead = t.id === head.id;
      t.laneHeadId = head.id;
      delete t.waitingOn;
      if (t.state !== "queued") continue;
      // A recorded exception lifts the WAIT on the file it names, not the order and not the other files: a row allowed
      // to overlap on one file is still held by a live peer on any other file it claims.
      const covered = Array.isArray(t.laneAllowed?.files) ? t.laneAllowed.files : [];
      const uncovered = (files) => files.filter((f) => !covered.some((c) => normQueueFile(c) === normQueueFile(f)));
      const holder = live.find((m) => m !== t && uncovered(intersectingFiles(t.files, m.files)).length);
      if (!holder) continue;
      // The file named is the first this row shares with the holder that no record covers - the one that stops it.
      const file = uncovered(intersectingFiles(t.files, holder.files)).map(normQueueFile).sort()[0] || null;
      t.waitingOn = { id: Number(holder.id), lane, file };
    }
  }
  return rows;
}

// One scanned row, reduced to the facts a CARD draws. `project` and `branchKindLabel` ride along because the per-agent
// line needs them (see `agentRowsFor`), and the queue pane's meta line already reads `project` when the task itself
// names none.
function rowFacts(row, fallbackPath = null) {
  if (!row) return null;
  return {
    path: row.path || fallbackPath || null,
    branch: row.branch || null,
    head: row.head || null,
    project: String(row.project || "").trim() || null,
    verdict: row.verdict || null,
    ahead: Number.isFinite(Number(row.ahead)) ? Number(row.ahead) : null,
    // HOW FAR BEHIND THE BASE THE ROW SITS, which is the half of a READY row's sentence the state word cannot carry.
    behind: Number.isFinite(Number(row.behind)) ? Number(row.behind) : null,
    // The remote's own answer about the branch: READY needs a pushed branch, and `exists` is the only word that proves
    // one. A row whose remote was not read keeps `unknown`, never an assumed push.
    remoteBranch: row.remoteBranch || null,
    parent: row.parent || null,
    parentSha: row.parentSha || null,
    pr: row.pr && typeof row.pr === "object"
      ? {
          number: row.pr.number || null,
          state: row.pr.state || null,
          headRefOid: row.pr.headRefOid || null,
          mergeable: row.pr.mergeable || null,
          mergeStateStatus: row.pr.mergeStateStatus || null,
        }
      : null,
    kind: row.branchKind || null,
    kindLabel: row.branchKindLabel || null,
    turnoverContainer: row.turnoverContainer || null,
  };
}

// THE AGENT LINES THE CARD DRAWS, one per thread of `threads`, in the order it receives them.
//
// `threads` is the record's whole history (oldest first) - or, on a LIVE row, the order `runningFlag` presents: the
// live attempt first (queue row 1201). `attempts` is the same row's attempt list (`taskAttempts`), which is what tells
// an agent line the TREE it worked in even when `threadTrees` never got an entry - the keyless cut's receipt names
// it, and that is how a live attempt whose thread was never appended still draws with its project and landing.
// A thread with no tree anywhere answers null: absence is drawn as absence, never as the task's own verdict.
function agentRowsFor(t, rowFor, threads = null, attempts = null) {
  const trees = taskThreadTrees(t) || {};
  const list = Array.isArray(threads) ? threads : taskThreads(t);
  const byThread = new Map((Array.isArray(attempts) ? attempts : []).map((one) => [one.thread, one]));
  return list.map((thread) => {
    const rec = trees[thread] || null;
    const at = byThread.get(thread) || null;
    const path = rec?.path || at?.tree || null;
    if (!path) return null;
    const facts = rowFacts(rowFor({ worktree: path }), path);
    return {
      thread,
      path,
      project: (facts && facts.project) || rec?.project || null,
      verdict: facts ? facts.verdict : null,
      pr: facts ? facts.pr : null,
      kind: facts ? facts.kind : null,
      kindLabel: facts ? facts.kindLabel : null,
      // THE ATTEMPT'S OWN HALF (queue row 1201): the branch the cut made, the run these facts were read for, when it
      // started and whether it is the live one. A thread the queue recorded no attempt for keeps them null, which is
      // the same answer it gave before.
      branch: at?.branch || null,
      runId: at?.runId || null,
      at: at?.at || null,
      live: at ? at.live === true : false,
      status: at?.status || null,
    };
  });
}

// THE CHILDREN A CONTAINER OWNS, on the row that owns them, and the READY clock beside them. A row's own tree stays
// `worktree`/`branch`/`row`; this adds the other AGENTS of the feature - the child trees cut from it - so a card can
// list both. A caller that has no reader (a single queue's read with no rows, a unit test) gets no array at all, which
// is the same answer a row with no children gives.
function withChildren(out, t, row, childrenFor) {
  if (typeof childrenFor !== "function") return out;
  const kids = childrenFor(t, row);
  if (Array.isArray(kids) && kids.length) out.children = kids;
  return out;
}

// Attach the per-agent facts only when at least one thread has a tree: a queue of 600 rows must not carry 600 arrays
// of nulls, and an empty answer is the same answer the card draws nothing for.
function withAgentRows(out, t, rowFor, attempts = null) {
  const rows = agentRowsFor(t, rowFor, out.threads, attempts);
  if (rows.some(Boolean)) out.agentRows = rows;
  return out;
}

/** One running task with its run's liveness and its row's PR verdict - the half a queued task's conflict names. */
function runningFlag(t, { isLive = () => false, rowFor = () => null, jobs = null, childrenFor = null, todoCountsOf = null } = {}) {
  const out = { ...t, files: [...t.files] };
  const row = t.worktree ? rowFor(t) : null;
  const facts = rowFacts(row, t.worktree);
  if (facts) out.row = facts;
  // The RUN the row names decides: a thread can hold a dead attempt and a live retry at once, and judging the row by
  // the slug is how a row whose own run failed read "running" because a second record on that thread was going.
  // A PIPELINE row's round decides instead when the run it names has ended: the stage it moved to has its own run on
  // its own thread, and the round's ledger names it (`runBy` "round", with the stage and thread it read).
  // With no run id the old answer stands, but it is marked as the guess it is (`runBy` "tree"/"thread", `guessed`),
  // so the card can say where the verdict came from instead of passing a guess off as evidence.
  const liveness = runLiveness(t, { jobs, isLive });
  out.runBy = liveness.by;
  out.runStatus = liveness.status;
  if (liveness.by === "round") {
    out.runStage = liveness.stage || null;
    out.runThread = liveness.thread || null;
    out.runJob = liveness.job || null;
  } else if (liveness.by === "run" && liveness.run && liveness.run.thread) {
    // THE THREAD THE ROW'S OWN RUN IS ON. `threads[]` is every agent that has carried the task, first first, and its
    // LAST entry is only the newest LINK - not necessarily the thread the run the row names is on, because a cancelled
    // duplicate can be linked after a live run. Without this the card has to guess which line the run belongs to, and
    // it guessed the newest one: the dead thread's line then wore the live run's state and its id. This is the store's
    // own answer for the run `runId` names, so each agent line can be told whether that run is its own.
    out.runThread = String(liveness.run.thread);
    // …AND THE LEGACY FIELD NAMES IT TOO (queue row 1189). `thread` is what a reader that knows only that field reads,
    // and a running row must hand it the live attempt: the store can be more exact than the record here, because a
    // duplicate linked after the live run makes the newest LINK the dead one. A row whose run the store cannot place
    // keeps the field its record gave it, and a done row keeps the attempt that finished.
    out.thread = out.runThread;
  }
  if (liveness.guessed) out.guessed = true;
  // ---- THE ROW'S ATTEMPTS, AND THE LIVE ONE AT THE HEAD (queue row 1201) -------------------------------
  //
  // One list, written by the cut and read here: the stored `runAttempts` merged with what `threads` and the `cut`
  // receipt still prove, so a row cut before the field existed reads too (row 1202's live run is in its receipt and
  // nowhere else). `runAttempts` travels on the payload in PRESENTED order - the live attempt first, every earlier
  // one after it marked `folded` - which is what a card draws one line from instead of a stack of dead agents.
  const attempts = taskAttempts(t, { jobs, isLive: liveRunStatus });
  const namedRun = liveness.by === "run" ? normRunId(t.runId) : null;
  const liveThread =
    liveness.live === true ? String((liveness.by === "round" ? liveness.thread : liveness.run?.thread) || "").trim() || null : null;
  if (namedRun && liveness.live === true) {
    // The row's own verdict is read from THIS run, so its attempt says the same thing even when the store's list holds
    // a second record on the thread that is not going.
    for (const attempt of attempts) {
      if (String(attempt.runId || "") === namedRun) {
        attempt.live = true;
        attempt.status = liveness.status || attempt.status;
      }
    }
  }
  const presented = presentAttempts(attempts, { runId: namedRun || normRunId(t.runId) });
  if (presented.length) out.runAttempts = presented;
  // THE LIVE ATTEMPT DRAWS FIRST, and only then the record behind it. A running row whose store names the thread its
  // run is on presents that thread first, so the card's first agent line - and the chip on it, which reads this run -
  // is the live worker. Every other row keeps the record's own order (oldest first): reordering a done row would move
  // `currentThread`, which is the last attempt that FINISHED, and that is the one a done card is read through.
  if (liveThread && presented.length) {
    const order = [];
    for (const attempt of presented) if (attempt.thread && !order.includes(attempt.thread)) order.push(attempt.thread);
    for (const thread of out.threads) if (!order.includes(thread)) order.push(thread);
    out.threads = order;
    out.thread = liveThread;
  } else {
    // A run whose thread the record never carried (the keyless cut): the attempt names it, so the card draws it. It is
    // appended rather than moved to the front - only a LIVE run earns the head of the list (see the block above).
    const runThreadNow = liveThread || String(liveness.run?.thread || liveness.thread || "").trim() || null;
    if (runThreadNow && !out.threads.includes(runThreadNow)) {
      out.threads = [...out.threads, runThreadNow];
      if (liveness.live === true) out.thread = runThreadNow;
    }
  }
  withAgentRows(out, t, rowFor, attempts);
  withChildren(out, t, row, childrenFor);
  // THE TOOL-CALL CAP (queue row 1625). A run the gateway ended CLEANLY at its budget is not abandoned work: it has a
  // tree full of what it did, a TODO list of what it never reached, and ONE press that continues it in that same tree.
  // So it reads CAPPED, its own word, and it is NOT marked stale - STALE is the word for a run whose thread died, and
  // the repair it offers (Requeue) starts nothing.
  //
  // The reading is the RUN's own record (`cap` written at the settle, or the `capped` outcome word on a card recorded
  // before the field existed), never a count of how long the row sat there: a run that ended normally mid-task keeps
  // the STALE shape exactly as it did before this existed, and that is the case the last check below still draws.
  const cap = liveness.live !== true ? capOf(liveness.run) : null;
  if (cap) {
    // THE UNFINISHED TODOS, from the tree's own list - the items the worker ran out of calls before reaching. A panel
    // with no todo store says so with null rather than 0: "no unfinished items" and "nobody looked" are different
    // facts, and the count is what a manager decides on.
    const counts = typeof todoCountsOf === "function" && t.worktree ? todoCountsOf(t.worktree, t.project || out.row?.project || null) : null;
    out.capped = {
      word: "CAPPED",
      calls: cap.calls,
      cap: cap.cap,
      spent: capSpent(cap),
      todos: counts ? { open: Number(counts.open) || 0, total: Number(counts.total) || 0, doing: Number(counts.doing) || 0 } : null,
      runId: normRunId(t.runId) || null,
      at: liveness.run?.endedAt || null,
      why: `its run ended at its tool-call cap (${capSpent(cap)})${counts ? ` with ${Number(counts.open) || 0} TODO item${Number(counts.open) === 1 ? "" : "s"} unfinished` : ""} - the work is in its tree, and Continue starts a new session in it`,
    };
    // THE ONE PRESS THE LABEL OWES. It is the panel's own cut, named here so the card, the digest and a script read one
    // description of what pressing it does - and so nothing has to write a SPAWN IN by hand to resume the work.
    out.capRepair = {
      action: "continue",
      label: "Continue in this tree",
      why: out.capped.why,
      lines: [`POST /api/assistant/queue {"action":"continue","id":${Number(t.id)},"assistantId":"<queue owner>"}`],
      does: "cuts a NEW session in this row's own tree, briefed with the row, the tree, the branch, the last commit, the dirty files and this tree's leftover TODO list, and re-takes the row's lane; nothing about the row's work is rewritten",
      route: `POST /api/assistant/queue {"action":"continue","id":${Number(t.id)}}`,
    };
  } else if (liveness.live !== true) {
    out.stale = true;
    out.staleWhy = liveness.why;
    // THE REPAIR THE LABEL OWES (row 570). STALE is derived, so no write of ours can clear it; the row needs a door.
    // `requeue` is that door: one POST clears the dead run, marks the row queued and starts nothing. The route, its
    // label and the sentence that says what pressing it DOES travel on the row, so the tab, the digest and a script
    // read one description and cannot drift from the action that is actually offered.
    out.staleRepair = {
      action: "requeue",
      label: "Requeue",
      why: String(liveness.why || ""),
      does: "clears the dead run and its STALE label, marks the row queued and starts nothing; press Start or SPAWN it when you want it to run again",
      route: `POST /api/assistant/queue {"action":"requeue","id":${Number(t.id)}}`,
    };
  }
  return out;
}

/**
 * The queue's counts: each state, the two derived flags, and the one split the done number owes its reader.
 *
 * DONE IS LANDED WORK (queue row 1387). A row the collision flow files is a NOTICE - it carries no thread, no tree
 * and no run - and closing it answers the notice rather than delivering work. Counted together, the done number read
 * 114 closed notices as landed work (534 closed rows across the live store, measured 2026-12-22), which is what made a
 * notice's own card read DONE with no agent and no price. So a closed notice is counted in `notice` and a closed work
 * row in `done`: the two are printed apart, and a queue that files no notice reads exactly as it did (`notice: 0`).
 *
 * THE BUCKETS SUM TO THE TOTAL (queue row 1784). Every row lands in exactly one bucket - the six states, `notice` for
 * a closed notice, and `unknown` for a state word outside the six - so `queued + running + ready + parked + done +
 * abandoned + notice + unknown === total`, always. Before this bucket existed an unknown row was counted in `total`
 * and in NO state: a queue whose buckets do not sum to its total is the arithmetic form of the lie the pane stopped
 * telling (row 1780), and a reader who adds up the line found work that no number on it accounted for.
 *
 * EXCLUDED FROM `total` was the other way, and it is refused here: the row exists in the store, a person can see it in
 * the file, and a total that leaves it out says the queue is smaller than it is. The bucket is additive instead - the
 * word the row holds is kept, counted by its own name, and stated on the counts line.
 *
 * `stale`, `capped` and `conflict` are NOT buckets: they are flags on a row that is still in one of the states, and one
 * row can carry two of them. Only the eight above partition the list.
 */
export function queueCounts(tasks = []) {
  const list = Array.isArray(tasks) ? tasks : [];
  // `abandoned` is the sixth count (queue row 1779): a row a person DROPPED for a named reason is closed, and it is
  // counted apart from `done` because the two say opposite things about a landing. A queue that printed it under any
  // other word would report dropped work as either finished or still open.
  const out = { total: list.length, queued: 0, running: 0, ready: 0, parked: 0, done: 0, abandoned: 0, unknown: 0, notice: 0, stale: 0, capped: 0, conflict: 0 };
  for (const t of list) {
    // THE WORD IS READ THE WAY THE STORE READS IT (taskStateWord: trimmed, and the schema's `queued` when the file
    // carries none), so a row a caller hands in raw is counted where a load of the same row would count it. A word
    // outside the six is counted as `unknown` and in no state - never folded into `queued`, which is the laundering
    // row 1781 closed one layer down.
    const word = taskStateWord(t?.state);
    if (word === "done" && t.notice === true) out.notice += 1;
    else if (isTaskState(word)) out[word] += 1;
    else out.unknown += 1;
    if (t.stale) out.stale += 1;
    // A CAPPED ROW IS NOT COUNTED AS STALE (queue row 1625): the two words are different findings, and a manager
    // reading "3 stale" is being told three runs died, not three runs ran out of calls.
    if (t.capped) out.capped += 1;
    if (t.conflict) out.conflict += 1;
  }
  return out;
}

// THE MARKS, from the ONE vocabulary the store keeps: the six words of TASK_STATES and no private copy of them.
//
// The glyph map is the only part that cannot be imported (a mark is a character, not a rule), so it is written once
// here and pinned to the door's six by test/queue-state-vocabulary.test.js: a seventh state added to TASK_STATES with
// no mark in this map is a RED, exactly as the pane's own copy is pinned by test/assistant-queue-ui.test.js.
//
// A WORD OUTSIDE THE SIX DRAWS `?` (queue row 1784), never the queued mark. `markerOf` used to END in "○", so a row
// the pane marked `unknown (paused)` was drawn by the server as waiting work - the same lie row 1780 took out of the
// card, one layer down. `?` is the pane's own unknown mark (public/board/queue-row.js QUEUE_UNKNOWN_MARK), so a card
// and a digest describe one row the same way.
export const TASK_STATE_MARKS = Object.freeze({ queued: "○", running: "●", ready: "◎", parked: "⏸", done: "✓", abandoned: "✕" });
export const TASK_UNKNOWN_MARK = "?";
/** The mark one row draws: its state's own glyph, or `?` for a word the store does not know. */
export function markerOf(t) {
  const word = taskStateWord(t?.state);
  return isTaskState(word) ? TASK_STATE_MARKS[word] : TASK_UNKNOWN_MARK;
}

// Every digest line carries the same five facts, in the same order, so a turn can compare two tasks without
// re-reading the sentence: the state, the thread that runs it, the worktree it works in, what its PR reads, and
// the reason it is not going. A line that leaves one out is a line the model guesses at, and the guess it makes
// is "nothing is running this" — which is how a second worker lands on the same files.
export function taskFacts(t) {
  // The thread the row's run is ON, when the store named it (`runThread`). `threads[]` ends on the newest LINK, and a
  // cancelled duplicate linked after a live run would otherwise be the thread this line pairs the run id with.
  const now = String(t?.runThread || "").trim() || currentThread(t);
  const earlier = taskThreads(t).length - (now ? 1 : 0);
  // The current agent is the one the next turn has to look at (its console, its `TO`), so it is the one named; the
  // count says the task has been carried before, without spending five lines on agents that already ended.
  const thread = now ? `${now}${earlier ? ` (+${earlier} earlier)` : ""}` : "(none)";
  // The RUN the row is on, beside the thread it is on: the id is what a turn quotes to /api/jobs when it wants the
  // evidence for a row rather than the name it happens to carry. Absent rows say nothing rather than "(guessing)",
  // which the row's own LIVE/STALE half already says.
  const run = t.state === "running" && normRunId(t?.runId) ? ` · run ${clip(normRunId(t.runId), 60)}` : "";
  const tree = t.worktree ? String(t.worktree).replace(/\\/g, "/") : "(none)";
  // A tree the disk no longer has is NAMED AS GONE here, not printed as the place the work is: a turn reading
  // `tree <path>` has no way to know the folder was deleted, and a SPAWN into it would be refused by a cut that
  // could not start. The flag is the server's read (decorateTasks `treeExists`), never the line's own guess.
  const treeText = t.worktreeGone ? `${tree} (gone)` : tree;
  const state = String(t.row?.pr?.state || "").trim().toUpperCase();
  const number = t.row?.pr?.number;
  // The PR read is the PR's own state, not the row's verdict: a row whose only PR is CLOSED has no PR to
  // name, and "PR MERGED (3 commits) #607" for it was a claim about a merge that never happened. OPEN and
  // MERGED are the two states a row may name (the same pair lib/project.js `prFor` hands it), so a dead PR
  // reads `none` even when the branch is still remembered as MERGED by the scan.
  const pr = state === "OPEN" || state === "MERGED" ? `PR ${clip(state, 60)}${number ? ` #${number}` : ""}` : "PR none";
  return ` · thread ${thread}${run} · tree ${clip(treeText, 130)} · ${pr}`;
}

/**
 * The compact digest the preamble carries. Exactly the brief's list: the top `size` queued tasks, every running task
 * with its thread, and every stale one — which is every running task whose thread is gone, already in that list and
 * marked there. Parked work is listed too, because a parked task is blocked and the one thing worth saying about it is
 * why; done work is a count in the header only. An empty queue returns [] — a preamble that says "you have no queue"
 * on every turn is a preamble nobody reads.
 *
 * Every line carries the same five facts — state, thread, worktree, PR state, and the reason it is not going — so a
 * turn can compare two tasks without re-reading the sentence, and a live thread says LIVE rather than leaving the
 * reader to infer it from the absence of STALE.
 *
 * Two additions, each placed where a clip cannot take what matters:
 *
 *   the HOLD  `- ⏸ #45 parked on thread 396ea9 (ended 22:43) · …` — FIRST, ahead of the title and the free-text reason,
 *             both of which are clipped (90 and 100 characters). The old line put the reason last, so the half that got
 *             cut was the thread name — the only part anybody could act on. A park with no hold says
 *             `parked (manual)`: it is a decision, and it never releases by itself.
 *   the LANE  on a queued row that claims a file another open row claims: ` · lane lib/x.js (head)` for the one that
 *             goes first, ` · waiting on #12 (lane lib/x.js)` behind a live peer, carrying the file the pair actually
 *             collide on when it is not the lane's own name (`(lane lib/x.js on lib/y.js)`). Appended last on the line,
 *             after the skip reason, so the facts that were already there keep their order.
 *   the BLOCK the state's own word does not say. A PARKED line ends ` · PARKED, and a SPAWN carrying this id is refused
 *             until it is unparked: <reason>`, a LIVE one ends ` · LIVE, and a SPAWN into its tree is refused until this
 *             run ends`, and a row whose tree another live run holds carries ` · TREE HELD by job <id> on thread <t> - a
 *             SPAWN into it is refused until that run ends`. Before this, a line said what the row WAS and left the
 *             author to discover the refusal at the cut, which is how a SPAWN naming parked row 184 was refused after
 *             the reader had already been told the run started.
 */
export function queueDigest(tasks, { size = DIGEST_SIZE_DEFAULT, isLive = () => false, rowFor = () => null, jobs = null, permissionStatus = null, treeExists = null, label = "Your task queue", by = "", decorated = false } = {}) {
  const list = decorated ? tasks : decorateTasks(tasks, { isLive, rowFor, jobs, permissionStatus, treeExists });
  if (!list.length) return [];
  const n = Math.max(1, Math.min(DIGEST_SIZE_MAX, Number(size) || DIGEST_SIZE_DEFAULT));
  const c = queueCounts(list);
  // THE CLOSED NOTICES ARE SAID, not folded into `done` (queue row 1387). The segment is absent on a queue that files
  // none, so an ordinary digest reads exactly as it did; when there are any, the reader can tell landed work from a
  // notice that was answered - the number `done` alone used to mix.
  const noticesClosed = c.notice ? ` · ${c.notice} notice${c.notice === 1 ? "" : "s"} closed` : "";
  // THE UNKNOWN BUCKET IS PRINTED LIKE THE OTHERS (queue row 1784): it is absent at zero, and a queue holding one
  // shows ` · 1 unknown`, so every NONZERO bucket is on the line and the printed numbers add up to the store's rows.
  // The reason it is a bucket rather than a footnote is above `queueCounts`.
  const unknownClosed = c.unknown ? ` · ${c.unknown} unknown` : "";
  const lines = [
    `${label} (${c.queued} queued · ${c.running} running${c.ready ? `, ${c.ready} ready` : ""}${c.stale ? `, ${c.stale} stale` : ""}${c.capped ? `, ${c.capped} capped` : ""} · ${c.parked} parked · ${c.done} done${c.abandoned ? ` · ${c.abandoned} abandoned` : ""}${unknownClosed}${noticesClosed}):`,
  ];
  const queued = list.filter((t) => t.state === "queued").sort(byQueueOrder);
  for (const t of queued.slice(0, n)) {
    const who = t.owner ? ` · owner ${t.owner}` : "";
    const files = t.files.length ? ` · files ${t.files.slice(0, 4).join(", ")}${t.files.length > 4 ? "…" : ""}` : "";
    const skip = t.conflict ? ` · SKIP: ${t.skipped}` : "";
    lines.push(`- ${markerOf(t)} #${t.id} queued · ${clip(t.title, 90)}${taskFacts(t)}${budgetNote(t)}${who}${files}${skip}${allowedNote(t)}${heldNote(t)}${laneNote(t)}`);
  }
  if (queued.length > n) lines.push(`- … and ${queued.length - n} more queued — open the Queue tab to see them`);
  for (const t of list.filter((x) => x.state === "running").sort(byQueueOrder)) {
    // LIVE is said out loud rather than left to the absence of STALE: a turn that has to infer liveness from a
    // missing word reads a live thread as one it may start again. It also says what that LIVE blocks - a SPAWN into
    // the tree the run holds is refused by lib/jobs.js, and a reader planning the next line needs that in the same
    // sentence as the state, not one refusal later.
    // A CAPPED ROW IS NOT STALE AND SAYS SO (queue row 1625): its run ended at its tool-call budget with its work in
    // the tree, so the line carries the count it spent, the TODO items it never reached and the ONE press that
    // continues it in that same tree - a SPAWN IN written by hand is no longer the only way to resume the work.
    const live = t.capped
      ? ` · CAPPED: ${t.capped.why}`
      : t.stale
        ? ` · STALE: ${t.staleWhy}`
        : " · LIVE, and a SPAWN into its tree is refused until this run ends";
    // A STALE label without a door is a dead end (row 570): the repair the row carries is named, with the route that
    // performs it and the sentence that says what it does, so the assistant's next turn can act on the fact it was
    // just told rather than reading the row as unusable.
    const repair =
      t.capped && t.capRepair
        ? ` · REPAIR: ${t.capRepair.label} (${t.capRepair.route}) - ${t.capRepair.does}`
        : t.stale && t.staleRepair
          ? ` · REPAIR: ${t.staleRepair.label} (${t.staleRepair.route}) - ${t.staleRepair.does}`
          : "";
    const files = t.files.length ? ` · files ${t.files.slice(0, 4).join(", ")}${t.files.length > 4 ? "…" : ""}` : "";
    lines.push(`- ${markerOf(t)} #${t.id} running · ${clip(t.title, 90)}${taskFacts(t)}${files}${budgetNote(t)}${live}${repair}${heldNote(t)}${laneNote(t)}`);
  }
  // A READY ROW IS WAITING ON A REVIEWER, NOT ON A RUN. The line says the two facts the state word leaves out - how
  // long it has waited and how far behind the base its PR sits - because "ready" with no clock is a row a reader
  // cannot tell from one that has been ready for a minute and one that has waited all week.
  for (const t of list.filter((x) => x.state === "ready").sort(byQueueOrder)) {
    const r = t.ready || readyFacts(t, t.row);
    const behind = r.behind === null ? "behind main: unknown" : `${r.behind} behind main`;
    const pr = t.row?.pr?.number ? `PR #${t.row.pr.number} open and mergeable` : "its pull request is open and mergeable";
    lines.push(
      `- ${markerOf(t)} #${t.id} ready · ${clip(t.title, 90)}${taskFacts(t)} · READY ${r.forLabel} · ${pr} · ${behind}`,
    );
  }
  for (const t of list.filter((x) => x.state === "parked").sort(byQueueOrder)) {
    lines.push(
      `- ${markerOf(t)} #${t.id} parked${holdNote(t)} · ${clip(t.title, 90)}${taskFacts(t)} · PARKED, and a SPAWN carrying this id is refused until it is unparked: ${t.reason ? clip(t.reason, 100) : "no reason recorded"}`,
    );
  }
  // THE ROWS WHOSE STATE IS NOT ONE OF THE SIX (queue row 1784). They were counted in `total` and printed NOWHERE, so a
  // digest could report work that no line described: the reader saw a number it could not account for. Each one now
  // gets the mark `?`, the word the file actually holds, and the one press that moves it into a real state - the same
  // three facts the card draws, in the same words, so the digest and the pane cannot describe one row two ways.
  //
  // NOTHING IS CLAIMED ABOUT THE WORK: the sentence says the state is unknown, not that the row is waiting, running or
  // closed. The row is inert until a person moves it - the door refuses the word (row 1781) and no run starts one - so
  // the line names the repair rather than a status.
  const unknownRows = list.filter((x) => !isTaskState(taskStateWord(x?.state))).sort(byQueueOrder);
  for (const t of unknownRows.slice(0, n)) {
    const word = taskStateWord(t.state);
    lines.push(
      `- ${markerOf(t)} #${t.id} unknown (${word}) · ${clip(t.title, 90)}${taskFacts(t)} · UNKNOWN STATE: "${word}" is not one of the queue's six (${TASK_STATES.join(", ")}), so nothing here claims the work is waiting, running or closed and no run will start it - move it into a real state: POST /api/assistant/queue {"action":"state","id":${Number(t.id)},"state":"queued","by":"<you>"}`,
    );
  }
  if (unknownRows.length > n) lines.push(`- … and ${unknownRows.length - n} more unknown - open the Queue tab to see them`);
  // THE ROWS THAT CARRY NO WAVE, counted and named on one line at the FOOT of every digest. Two facts make this worth
  // a line every wake: the number is what stays honest after the novelty of a wave wears off, and the payload is the
  // attach itself, so an assistant that reads "3 open rows carry no wave" can act on it in the same turn instead of
  // opening a tab first. It encourages and never forces: nothing here refuses a filing, a spawn or a read, and a row
  // whose subject matches no wave is named here exactly like one that does.
  //
  // IT GOES LAST. The rows above it are the digest's reading order (queued, running, ready, parked), and a row's own
  // line is what a reader scanning for `#12` finds first; this line closes the digest with the one count that is
  // about the queue as a whole. Its names are its own (six, plus a count for the rest): the digest's row window is
  // about how much QUEUED work is printed, and a loose row outside that window is still a row this line must count.
  const noWave = noWaveDigestLine(list, { by });
  if (noWave) lines.push(noWave);
  return lines;
}

/**
 * The one line that counts the open rows carrying no wave, names them, and carries the one-press attach.
 *
 * A row "carries a wave" when its own `waveId` names one (lib/assistant/queue.js), which is the same field every
 * member list is folded from: no second record can disagree. CLOSED rows are left out - done because its membership
 * is history rather than a plan the reader is being nudged to make, and abandoned (queue row 1779) because a row
 * somebody DROPPED is not work waiting to be filed: nudging its wave would put dropped work back on the board.
 *
 * The line is absent when there is nothing to count - a digest that ends "0 open rows carry no wave" every wake is
 * noise an assistant learns to skip, which is the opposite of the point.
 */
function noWaveDigestLine(tasks, { by = "", limit = 6 } = {}) {
  const open = (Array.isArray(tasks) ? tasks : []).filter((t) => t && TASK_OPEN.includes(String(t.state || "")) && !String(t.waveId ?? "").trim());
  if (!open.length) return "";
  const one = open.length === 1;
  const named = open
    .slice(0, limit)
    .map((t) => `#${t.id} ${clip(t.title, 60)}`)
    .join("; ");
  const more = open.length > limit ? `; and ${open.length - limit} more` : "";
  const actor = String(by || "").trim();
  const payload = `{"action":"edit","id":${open[0].id},"wave":"<wave id>"${actor ? `,"by":${JSON.stringify(actor)}` : ""}}`;
  return `- ⚑ ${open.length} open row${one ? "" : "s"} carr${one ? "ies" : "y"} no wave: ${named}${more} - attach one in a press: POST /api/assistant/queue ${payload}, or press its card's no wave chip, which lists the candidates ranked on project, files and title`;
}

/** The row's own run budget, when it states one (queue row 915). The default is NOT printed: a row that names none
 * runs at the panel's number, and repeating it on every line would read as a choice the row made. */
function budgetNote(t) {
  const budget = budgetSeconds(t?.budget);
  return budget ? ` · budget ${budget}s` : "";
}

/** What a state BLOCKS, on a row whose tree a live run holds. `LIVE` and `PARKED` say what the row is doing; this
 * says that a line naming that tree would be refused, and by which run, which is the half an author can act on. */
function heldNote(t) {
  if (!t.treeHeld) return "";
  const thread = t.treeHeld.thread ? ` on thread ${t.treeHeld.thread}` : "";
  return ` · TREE HELD by job ${t.treeHeld.id}${thread} - a SPAWN into it is refused until that run ends`;
}

/** The hold, said first, before the title and the reason can be clipped. A manual park says so; a manual park whose
 * prose names a row that is already done says the reason is stale instead, because nothing will ever release it for
 * that row. */
function holdNote(t) {
  const testable = t.holdState && t.holdState.kind !== "manual";
  if (!testable && t.staleReason) return ` (manual, stale reason: ${t.staleReason.why})`;
  return ` ${t.holdState?.short || (t.hold ? holdState(t.hold).short : "(manual)")}`;
}

/** The lane, said last: the head goes first, and a queued row behind a live head is waiting on it. A recorded overlap
 * exception removes the wait (see laneInfo), and the note it prints instead is `allowedNote`, ahead of this one. */
function laneNote(t) {
  if (!t.lane) return "";
  // A WAIT comes before the head claim: a row that shares a file with a live peer is told to wait even when its id is
  // the lowest in its lane, and naming it "the head" over that would be the false order this lane exists to stop. The
  // file is named when it is not the lane's own name, because the pair may collide on a file behind the one the lane
  // is named for.
  if (t.waitingOn) {
    const found = String(t.waitingOn.file || "").trim();
    const on = found && normQueueFile(found) !== normQueueFile(t.lane) ? ` on ${found}` : "";
    return ` · waiting on #${t.waitingOn.id} (lane ${t.lane}${on})`;
  }
  if (t.laneHead) return ` · lane ${t.lane} (head)`;
  if (t.laneAllowed) return "";
  // A running or parked row behind the head is already where it is; only a queued one is being asked to wait.
  if (t.state !== "queued") return "";
  return ` · lane ${t.lane} after #${t.laneHeadId}`;
}

/** The recorded exception, on the row it was written for: who allowed it, which file, and the holder it names. It is
 * NOT a SKIP - the row may start - so it is the only lane sentence such a row carries. */
function allowedNote(t) {
  if (!t.laneAllowed) return "";
  const by = t.laneAllowed.allow?.by || "someone";
  const files = Array.isArray(t.laneAllowed.files) ? t.laneAllowed.files.join(", ") : "";
  return ` · LANE ALLOWED by ${by} on ${files} (overlaps #${t.laneAllowed.holder?.id})`;
}

const FAILED_STATUS = new Set(["failed", "error", "exited", "interrupted", "stopped"]);

// A ROW THAT WATCHES A PULL REQUEST SOMEBODY ELSE LANDS. The shape is `<owner>/<repo>#<n>`, one field on the row
// (`reviewPr`), because the reviewer's own tree never holds the PR: a review is research, and a research tree is
// refused a push and a PR. The row is done when THAT PR reads MERGED at the reviewer's own verdict, not when the
// reviewer's last run ends. Parsed strictly: a value that does not have the shape is no watch at all, which the settle
// treats as "no PR named" rather than as a PR that never merges.
export function parseReviewPr(value) {
  const said = String(value ?? "").trim();
  const m = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/.exec(said);
  return m ? { owner: m[1], repo: m[2], number: Number(m[3]), ref: `${m[1]}/${m[2]}#${m[3]}` } : null;
}

// WHETHER THE ROW'S TREE IS A RESEARCH TREE, from the two records a row can carry: the board's own scanned row
// (`branchKind`, stamped from the branch-parents book every snapshot) and, when no row was scanned, the row's own
// stated `kind`. A recorded implementation is not re-read from the row's word, and a tree with no record at all keeps
// the ordinary PR rule rather than being guessed at.
function researchKind(t, row) {
  const recorded = String(row?.branchKind || row?.branchKindLabel || "").trim().toLowerCase();
  if (recorded === "research tree") return true;
  if (recorded) return recorded === "research";
  return String(t?.kind || "").trim().toLowerCase() === "research";
}

// THE PROJECT'S BASE, AS A ROW RECORDS IT. Every research tree cut at the repository root records the base as its
// parent (`main` in 35 of the panel's own cut records, `master` in the thirty-sixth), and lib/parents.js has no word
// for "this tree has no parent" other than no record at all. Read literally, that parent is a CARRYING parent, and a
// research tree pushes nothing, so the content proof can never hold and the row refuses forever with "its commit is
// not in main". A recorded parent that IS the base carries nothing: the base was where the tree started, not where its
// work was meant to land. The base is the bare `main` or `master`, the row's own measured base branch (`dev` in a fleet
// project), or that base with its remote on it (`origin/main`).
const BASE_BRANCH_NAMES = new Set(["main", "master"]);

function bareBranch(ref) {
  return String(ref ?? "")
    .trim()
    .toLowerCase()
    .replace(/^refs\/heads\//, "")
    .replace(/^refs\/remotes\/[^/]+\//, "");
}

function isBaseParent(parent, row) {
  const said = String(parent ?? "").trim().toLowerCase();
  const name = bareBranch(said);
  if (!name) return false;
  const names = new Set(BASE_BRANCH_NAMES);
  const baseBranch = bareBranch(row?.baseBranch);
  if (baseBranch) names.add(baseBranch);
  if (names.has(name)) return true;
  // `origin/main`: the same base with the remote on it. A base name behind ONE remote segment is read as the base,
  // and when the row recorded its own base ref the segment has to be that ref's remote, so a feature branch that
  // happens to end in `/main` is not mistaken for it.
  const baseRef = bareBranch(row?.baseRef);
  if (baseRef && baseRef === name) return true;
  const parts = name.split("/");
  if (parts.length !== 2 || !names.has(parts[1])) return false;
  return baseRef ? parts[0] === baseRef.split("/")[0] : true;
}

// WHETHER THE ROW'S TREE IS THE FEATURE CONTAINER. A scanned container is `branchKind: turnover`; a tree standing on
// one of the project's turnover branches is stamped `turnoverContainer` even when no record was written for it. Either
// is the row whose DONE needs the base to have moved past the cut point, not merely a PR that reads MERGED.
function turnoverKind(t, row) {
  if (String(row?.branchKind || "").trim().toLowerCase() === "turnover") return true;
  if (String(row?.turnoverContainer || "").trim()) return true;
  return String(t?.kind || "").trim().toLowerCase() === "turnover";
}

// WHETHER THE ROW IS AN IMPLEMENTATION CHILD, whose done is its commit in its parent's tree rather than a PR.
function implementationKind(t, row) {
  const recorded = String(row?.branchKind || "").trim().toLowerCase();
  if (recorded) return recorded === "implementation";
  return String(t?.kind || "").trim().toLowerCase() === "implementation";
}

// A CACHED VERDICT THAT STARTS MERGED WHILE ITS OWN HEAD HAS MOVED is the stale claim the settle must never close on.
// A MERGED claim is about the commit the scan measured; `verdictHead` is that commit, stamped when the verdict was
// computed, and a row whose tip no longer matches it (or which the store already marked `verdictStale`) must read the
// PR again. A reader that answers nothing leaves the row open.
export function staleVerdict(row) {
  if (!/^MERGED/i.test(String(row?.verdict || "").trim())) return false;
  if (row?.verdictStale === true) return true;
  const measured = String(row?.verdictHead || "").trim().toLowerCase();
  const tip = String(row?.head || "").trim().toLowerCase();
  if (!measured || !tip) return false; // nothing was stamped to compare: the scanned MERGED word stands
  return !(measured.startsWith(tip) || tip.startsWith(measured));
}

// A DURATION a reader can act on: `4m`, `2h 10m`, `3d 4h`. The READY word says how long the reviewer has held the
// row, and a bare millisecond count is not a sentence anybody reads.
export function fmtWait(ms) {
  const n = Math.max(0, Number(ms) || 0);
  const m = Math.floor(n / 60000);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}d ${h % 24}h` : `${d}d`;
}

// WHAT A READY ROW SHOWS BESIDES ITS WORD: how long it has waited and how far behind the base its PR sits. Both come
// from facts already on the row - `readyAt` is the settle's own stamp, `row.behind` is the scan's count against main -
// and an absent one is `null`, drawn as unknown rather than as zero.
export function readyFacts(t, row, at = new Date()) {
  const since = t?.readyAt && Number.isFinite(Date.parse(String(t.readyAt))) ? Date.parse(String(t.readyAt)) : null;
  const ms = since === null ? null : Math.max(0, new Date(at).getTime() - since);
  const behind = Number.isFinite(Number(row?.behind)) ? Number(row.behind) : null;
  return {
    since: since === null ? null : new Date(since).toISOString(),
    forMs: ms,
    forLabel: ms === null ? "unknown" : fmtWait(ms),
    behind,
    pr: row?.pr?.number || row?.prLast?.number || null,
    head: row?.head || null,
  };
}

// THE CHILDREN A ROW OWNS, derived from the three records that know them and never stored a second time: the scanned
// rows' recorded parent (`row.parent`, from the cut book), the queue rows that name each child's tree, and the job
// store for the thread that ran there. Each entry is the row shape's child - `{thread, tree, branch, commit, state}` -
// plus `landed`, the content proof the settle gates on (`landedFor`), which is `null` when the caller could not read
// it. A child's own ROW reading done is not the proof: a child tree never lands, and its done is its commit in the
// owning tree with that branch on the remote (rule 3 of the reader's model).
export function buildChildrenIndex({ rows = [], jobs = [], tasks = [] } = {}) {
  const byTree = new Map();
  for (const t of Array.isArray(tasks) ? tasks : []) {
    const where = String(t?.worktree || "").trim().toLowerCase();
    if (where && !byTree.has(where)) byTree.set(where, t);
  }
  const newestJobByTree = new Map();
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if (!j || !holdIsLiveStatus(j.status)) continue;
    const where = String(jobTreePath(j) || "").trim().toLowerCase();
    if (!where) continue;
    const prev = newestJobByTree.get(where);
    if (!prev || String(j.startedAt || "").localeCompare(String(prev.startedAt || "")) > 0) {
      newestJobByTree.set(where, j);
    }
  }
  const rowsByParent = new Map();
  for (const child of Array.isArray(rows) ? rows : []) {
    if (!child) continue;
    const parent = String(child.parent || "").trim();
    if (!parent) continue;
    let bucket = rowsByParent.get(parent);
    if (!bucket) {
      bucket = [];
      rowsByParent.set(parent, bucket);
    }
    bucket.push(child);
  }
  return { byTree, newestJobByTree, rowsByParent };
}

export function childrenOf(task, row, { rows = [], jobs = [], tasks = [], landedFor = null, index = null } = {}) {
  const branch = String(row?.branch || "").trim();
  if (!branch) return [];
  const parentPath = String(row?.path || "").trim().toLowerCase();
  const idx = index || buildChildrenIndex({ rows, jobs, tasks });
  const candidates = idx.rowsByParent.get(branch);
  if (!candidates || !candidates.length) return [];
  const out = [];
  for (const child of candidates) {
    const where = String(child.path || "").trim().toLowerCase();
    if (!child || where === parentPath) continue;
    const own = idx.byTree.get(where) || null;
    const live = idx.newestJobByTree.get(where) || null;
    const proof = typeof landedFor === "function" ? landedFor({ child, task: own || task, row, parentBranch: branch }) : null;
    const recorded = String(own?.state || "").trim();
    // A CHILD'S OWN `done` WITHOUT THE CONTENT PROOF IS NOT DONE HERE. It is drawn as running with the reason, because
    // a row that reads done while its commit is not in the owning tree is exactly the defect the gate exists to stop.
    let state = recorded || (live ? "running" : "queued");
    if (proof && proof.landed !== true && state === "done") state = "running";
    if (proof && proof.landed === true) state = "done";
    out.push({
      thread: currentThread(own) || String(live?.thread || "").trim() || null,
      tree: child.path || null,
      branch: child.branch || null,
      commit: child.head || null,
      state,
      landed: proof ? proof.landed === true : null,
      ...(proof && proof.why ? { why: proof.why } : {}),
    });
    if (out.length >= 20) break;
  }
  return out;
}

// WHETHER A ROW MAY READ READY, and the sentence a reader can act on when it may not. Three facts, each from the
// board's own read: the branch is on the remote (`exists`, never `unknown`), the pull request is OPEN, and GitHub's own
// answer reads MERGEABLE with a merge state that is not a conflict. A research or implementation tree never takes this
// path: their done is a local commit or a parent's content, never a PR.
function readyProof(t, row) {
  const no = (why) => ({ ok: false, why });
  if (!t?.worktree) return no("the row names no tree");
  if (!row) return no("the board has no scanned row for its tree");
  if (researchKind(t, row)) return no("a research tree never pushes, so it cannot be ready");
  if (implementationKind(t, row)) return no("an implementation child lands in its parent, never by a PR of its own");
  const branch = String(row.branch || "").trim();
  if (!branch) return no("its tree has no branch checked out");
  const remote = String(row.remoteBranch || "").trim().toLowerCase();
  if (remote !== "exists") return no(`its branch is ${remote || "unread"} on the remote, so the push is not proved`);
  const pr = row.pr && typeof row.pr === "object" ? row.pr : null;
  const state = String(pr?.state || "").toUpperCase();
  if (state !== "OPEN") return no(`its pull request reads ${state || "no answer"}, not OPEN`);
  const mergeable = String(pr?.mergeable || "").toUpperCase();
  const mergeState = String(pr?.mergeStateStatus || "").toUpperCase();
  if (mergeable !== "MERGEABLE") return no(`GitHub reads PR #${pr.number || "?"} ${mergeable || "with no mergeable answer"}`);
  if (mergeState === "DIRTY" || mergeState === "CONFLICTING") return no(`GitHub reads PR #${pr.number || "?"} ${mergeState}, which cannot merge`);
  return { ok: true, why: `PR #${pr.number || "?"} is open and mergeable and ${branch} is on the remote` };
}

// A ROW WITH CHILDREN CLOSES ONLY WHEN EVERY ONE OF THEM IS IN ITS TREE. The sentence names the first child that is
// not, because "cannot close" without a name is a row the reader cannot act on.
function childrenRefusal(t, kids) {
  const open = (Array.isArray(kids) ? kids : []).filter((c) => c.landed !== true);
  if (!open.length) return null;
  const first = open[0];
  const name = `#${t.id}`;
  return `${name} has ${open.length} child${open.length === 1 ? "" : "ren"} not in its tree: ${first.tree || first.branch || "a child"}${first.why ? ` (${first.why})` : ""}`;
}


/**
 * Eager completion, on the panel's own clock. A running task whose thread has no live run is settled by the facts the
 * board already holds, without asking the assistant:
 *
 *   - the thread's last run ended `done` AND the task's tree reads MERGED (or it has no tree to land) — the work is
 *     finished and landed. Mark it done, doneBy "panel", and leave it in place greyed: the row is the record that the
 *     panel saw it land, not a task that vanished. A turnover row's DONE additionally needs the base to have MOVED
 *     past the cut point, and a row's cached MERGED verdict is re-read when its head sha has moved (see below).
 *   - the row NAMES a reviewed PR (`reviewPr`, `<owner>/<repo>#<n>`) - its done is that PR, never the row's own
 *     verdict and never the run's word: close it only when the PR reads MERGED. While it reads OPEN or CLOSED the
 *     row stays running, with the reason naming the PR and the head sha it is waiting on, so the wait is visible
 *     rather than a silent no-op. The pause itself is the assistant's own park write ("WAITING ON <coder|reviewer> -
 *     <repo>#<n> at <sha>"); this settle never parks on its own, and the coder's new head is what wakes the row.
 *   - the row's tree is a RESEARCH tree (the recorded kind on the scanned row, or the row's own stated kind) - a
 *     research row cut AT THE ROOT, whose recorded parent is the project's base or nothing at all, closes on its own
 *     note: its local commit (the branch holds a commit its parent does not, read by landed.js's cherry and tree
 *     equality, never by an ahead-by-N count) with the note path named beside its sha, or, when the tree holds no
 *     commit, the note path the row names. No PR is read and none is required, and a row with neither a commit nor a
 *     note is refused with the plain reason. A research CHILD of a turnover container closes in that parent by
 *     content, exactly as an implementation child does.
 *   - the row's tree is an IMPLEMENTATION child with a recorded parent - its done is its commit IN THAT PARENT'S TREE
 *     by content (patch-id or tree equality), with the parent branch on the remote. It never opens a PR of its own.
 *   - the row's own tree has a PR that is OPEN, its branch is pushed, and GitHub reads it MERGEABLE - the row is
 *     READY, not running: the wait is the reviewer's, and `readyAt` is the clock the digest and the card read. A slow
 *     reviewer parks a row in READY; the next sweep that reads MERGED (and, for a turnover row, a base that moved past
 *     the cut point) closes it.
 *   - a row with CHILDREN closes only when every child's commit is in the owning tree and the owning branch is on the
 *     remote. The settle reads the children by content and refuses the close by name; a child's own row reading done
 *     is not that proof.
 *   - the thread's last run ended failed (or interrupted/stopped) — the attempt did not land. Put it back in the
 *     queue with attempts+1 and the reason, so the next turn knows what went wrong and how many times.
 *   - the thread's last run ended cancelled - the word a gateway shutdown hands back, and one the settle had no branch
 *     for, so the row read `running` for ever (queue row 1546). It goes back in the queue with attempts+1 and the
 *     reason, the last-seen instant and the tree, EXCEPT when the card records a stop somebody asked for
 *     (`stopped.by`): that row is left as it reads, with the reason naming who ended it.
 *   - the thread's last run ended done but its PR does NOT read MERGED — leave it running and STALE. That is the
 *     assistant's judgement to make: land it, fix it, or re-queue it. The panel does not guess, and it does not hide
 *     the phantom either.
 *
 * A PARKED row is settled the same way, by its HOLD, which is the half of the park the panel can test: a hold on a
 * thread or job that is no longer live and whose run has ended, on a row that reads done, or on a path that is gone, is
 * over — the row goes back to `queued` with `hold ended: <kind> <value> — <evidence>` as its reason, so the next turn
 * reads why it is back and starts it. A park with no hold (or `manual`) is never touched: "needs a decision" is not a
 * condition that becomes false, and inventing a TTL for it would release work somebody is still holding. Nothing here
 * wakes anybody — a settle already does, and the row is in the digest either way.
 *
 * A READY row is settled by its PR and its base, never by a run: MERGED plus a base that moved past the cut point is
 * done; a PR that is no longer open and mergeable (or a branch no longer on the remote) goes back to running with the
 * fact that changed, because the reviewer's wait is over and the work needs a person.
 *
 * A task with no thread, or a thread the job store no longer holds at all, is left alone and reads stale. Nothing here
 * invents a completion from silence.
 *
 * EVERY CLOSE ALSO WRITES THE WALK'S LAST ENTRY: the row's current tree is appended to `trees` with the sha the close
 * was measured at as its reason (`lib/row-trees.js` `noteLanding`), so the history says where the work ended as well as
 * where it went. A close re-run with the same sha appends nothing.
 *
 * THE READERS ARE HANDED IN, like `rowFor` and `isLive`, because this module is the queue's read model and has never
 * run git or `gh`: `localCommitFor(task, row)` answers the local commit landed.js read (`{ sha, note }`, or null),
 * `reviewPrFor(ref)` answers the reviewed PR's own read (`{ state, headSha, number }`, or null); `prReadFor(task,row)`
 * re-reads THIS row's PR when its cached MERGED verdict is stale; `baseMovedFor(task,row)` answers
 * `{ moved, base, tip, cutSha, why }`; `childLandedFor(task,row)` answers `{ landed, parentOnRemote, why }` for an
 * implementation child; and `childrenFor(task,row)` answers the derived `children[]`. A reader that is absent answers
 * "nothing was read", which never closes a row.
 * @returns {{tasks: object[], changed: object[]}}
 */
export function settleTasks(tasks, { jobs = [], rowFor = () => null, isLive = () => false, permissionStatus = null, at = new Date(), by = "panel", localCommitFor = null, reviewPrFor = null, prReadFor = null, baseMovedFor = null, childLandedFor = null, childrenFor = null } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const changed = [];
  const done = (t, why, sha = null) => {
    changed.push({ id: t.id, title: t.title, thread: t.thread, from: t.state, to: "done", why });
    const closed = { ...t, state: "done", doneAt: nowIso(at), doneBy: String(by || "panel"), reason: clip(why, TASK_REASON_MAX) };
    // THE LANDING ENTRY, written on the one close that proves it: the row's CURRENT tree, marked with the sha the close
    // was measured at. A turnover close hands the base tip the landing moved main to, a closed pull request the sha the
    // merge was read at, and a research or reviewed close hands no sha, so the reason is its own close sentence. The
    // whole walk is capped and de-duplicated by lib/row-trees.js, so a re-run of the same close appends nothing.
    const walked = noteLanding(t.trees, {
      path: t.worktree || null,
      branch: t.cut && typeof t.cut === "object" ? t.cut.branch || null : null,
      kind: t.kind || null,
      reason: why,
      sha,
      at,
    }, { currentPath: t.worktree });
    if (walked) closed.trees = walked;
    return closed;
  };
  // A REFUSAL IS ONE WRITE PER NEW FACT, never one per sweep: the reason is corrected when it changes and the row is
  // otherwise left exactly as it read. That is the same rule the review wait follows, and it is what keeps a refused
  // close visible without turning the queue file into a per-wake journal.
  const refuse = (t, why) => {
    const text = clip(why, TASK_REASON_MAX);
    if (text === t.reason) return t;
    changed.push({ id: t.id, title: t.title, thread: t.thread, from: t.state, to: t.state, code: "close-refused", why: text });
    return { ...t, reason: text };
  };
  const readyRow = (t, why) => {
    const next = { ...t, state: "ready", readyAt: t.readyAt || nowIso(at), doneAt: null, doneBy: null, hold: null, reason: clip(why, TASK_REASON_MAX) };
    changed.push({ id: t.id, title: t.title, thread: t.thread, from: t.state, to: "ready", why: next.reason });
    return next;
  };
  // A row that was READY but is no longer goes back to RUNNING, not to queued: the work still has a tree, a branch and
  // a run that ended, and running-with-no-live-run is exactly the STALE verdict the assistant acts on.
  const backToWork = (t, why) => {
    const text = clip(why, TASK_REASON_MAX);
    if (t.state === "running" && text === t.reason) return t;
    changed.push({ id: t.id, title: t.title, thread: t.thread, from: t.state, to: "running", code: "ready-ended", why: text });
    return { ...t, state: "running", readyAt: null, reason: text };
  };
  // WHICH PR VERDICT TO TRUST: the cached one, unless it is a MERGED claim whose head has moved. A stale claim is put
  // to the reader, and a reader that answers nothing is "no proof", never a close.
  const prVerdict = (t, row) => {
    const cached = String(row?.verdict || "");
    // `sha` is the commit the close is measured at, handed to the landing entry (lib/row-trees.js `noteLanding`). It is
    // the branch head the scanned row read - the commit the merge carried - and the re-read's own head when the cached
    // claim was stale. Unknown is null, never a guess.
    if (!staleVerdict(row)) {
      return { merged: /^MERGED/i.test(cached), why: cached ? `PR reads ${clip(cached, 80)}` : "", sha: String(row?.head || "").trim() || null };
    }
    const fresh = typeof prReadFor === "function" ? prReadFor(t, row) : null;
    const state = String(fresh?.state || "").toUpperCase();
    const tip = String(row?.head || "").trim().toLowerCase();
    const freshHead = String(fresh?.headSha || "").trim().toLowerCase();
    if (state !== "MERGED") {
      return {
        merged: false,
        why: state
          ? `the cached MERGED verdict is stale: PR #${fresh.number || row?.prLast?.number || "?"} re-reads ${state}`
          : "the cached MERGED verdict is stale and its PR could not be re-read, so it cannot close this row",
        sha: null,
      };
    }
    const atTip = !freshHead || !tip || freshHead.startsWith(tip) || tip.startsWith(freshHead);
    return atTip
      ? { merged: true, why: `PR reads MERGED at ${freshHead || tip || "its head"}`, sha: freshHead || tip || null }
      : { merged: false, why: `the cached MERGED verdict is stale: PR #${fresh.number || row?.prLast?.number || "?"} reads MERGED at ${freshHead}, but the branch tip is ${tip}`, sha: null };
  };
  const next = list.map((t) => {
    if (t.state === "parked") {
      if (!t.hold || t.hold.kind === "manual") return t;
      const judged = holdState(t.hold, { isLive, jobs, tasks: list, task: t, permissionStatus });
      if (judged.held !== false) return t;
      const target = t.hold.kind === "task" ? `#${holdTaskId(t.hold.value) ?? t.hold.value}` : t.hold.value;
      // A permission hold's `why` already names the record and the answer it got ("permission rw_x expired: ..."), so
      // prefixing the kind and the id again would read "permission rw_x - permission rw_x". One sentence, the record's.
      const why = t.hold.kind === "permission" ? `hold ended: ${judged.why}` : `hold ended: ${t.hold.kind} ${target} — ${judged.why}`;
      changed.push({ id: t.id, title: t.title, thread: t.thread, from: "parked", to: "queued", why });
      return { ...t, state: "queued", hold: null, startedAt: null, doneAt: null, doneBy: null, readyAt: null, reason: clip(why, TASK_REASON_MAX) };
    }
    // ---- a READY row: the reviewer's wait, re-judged ------------------------------------------------
    if (t.state === "ready") {
      const row = t.worktree ? rowFor(t) : null;
      if (!t.worktree) return backToWork(t, "its tree is gone, so the reviewer's PR has nothing left to land");
      const round = roundLiveness(t, { jobs, isLive });
      if (round && round.live === true) return backToWork(t, "a run is carrying the row again, so it is no longer waiting on the reviewer");
      if (roundOwesAssembly(t)) return backToWork(t, "its round still owes the assembly branch, so the row cannot be finished by its own PR");
      const kids = typeof childrenFor === "function" ? childrenFor(t, row) || [] : [];
      const verdict = prVerdict(t, row);
      if (verdict.merged) {
        if (turnoverKind(t, row) && typeof baseMovedFor === "function") {
          const moved = baseMovedFor(t, row);
          if (!moved || moved.moved !== true) return backToWork(t, `PR reads MERGED but ${moved?.why || "the base's move past the cut point could not be proved"}`);
          const childStop = childrenRefusal(t, kids);
          if (childStop) return backToWork(t, `cannot close: ${childStop}`);
          return done(t, `${verdict.why}; ${moved.why}`, moved.tip || verdict.sha);
        }
        const childStop = childrenRefusal(t, kids);
        if (childStop) return backToWork(t, `cannot close: ${childStop}`);
        return done(t, verdict.why, verdict.sha);
      }
      const ready = readyProof(t, row);
      if (ready.ok) return t;
      return backToWork(t, `its READY wait ended: ${ready.why}`);
    }
    // The settle is about the run carrying the task NOW. When the row NAMES its run, that run is the one whose ending
    // settles it — a live retry on the same thread must not keep a row alive whose own run has failed, and a failed
    // attempt on that thread must not settle a row whose retry is the one going. The thread's last run is the fallback
    // only for a row that names no run (or whose run the store has trimmed, where the thread is all the evidence left).
    //
    // A PIPELINE row is settled by its ROUND for the same reason its liveness is read from it: the run the row names
    // may be the stage that just ended while the stage it moved to is working on a later thread. Settling on the named
    // link alone would requeue (or close) a row whose round is still going, so a live round answers first, and the
    // round's own job is the status the settle reads when it is not.
    if (t.state !== "running") return t;
    const round = roundLiveness(t, { jobs, isLive });
    if (round && round.live === true) return t;
    const thread = currentThread(t);
    const named = runOfTask(t, jobs);
    const runs = thread ? jobs.filter((j) => String(j.thread || "") === thread).sort((a, b) => String(a.startedAt || "").localeCompare(String(b.startedAt || ""))) : [];
    const last = (round && round.run) || named || runs[runs.length - 1];
    if (!last) return t;
    if (liveRunStatus(last.status)) return t;
    // …and the thread's own liveness is asked only when the thread is what the row was judged by: with a named run,
    // another record's live turn says nothing about whether THIS row's run ended.
    if (!named && !round && thread && isLive(thread)) return t;
    const status = String((round && round.status) || last.status || "").toLowerCase();
    if (status === "done") {
      // A LIVE ROUND IS THE DRIVER'S (docs/task-pipeline.md, "What the last stage does, and what stays open"). Its
      // stages are on their own branches until the assembly puts them on the round's parent tree, and a MERGED PR on
      // one stage tree is not that branch: closing the row here would settle a round that has nothing to land. The
      // driver asks for the assembly first and takes the ordinary end afterwards.
      if (roundOwesAssembly(t)) return t;
      const row = t.worktree ? rowFor(t) : null;
      const kids = typeof childrenFor === "function" ? childrenFor(t, row) || [] : [];
      // (1) A REVIEW ROW'S DONE IS THE REVIEWED PR. A named `reviewPr` makes that PR the only authority: the row's own
      // verdict is about a tree that will never push, so reading it would close the row on a merge it never made.
      // MERGED closes it; anything else (OPEN, CLOSED, or nothing read) leaves it running with the wait written down.
      const review = parseReviewPr(t.reviewPr);
      if (review) {
        const read = typeof reviewPrFor === "function" ? reviewPrFor(review) : null;
        const prState = String(read?.state || "").toUpperCase();
        const headSha = String(read?.headSha || "").trim();
        const atHead = headSha ? ` at ${headSha}` : "";
        if (prState !== "MERGED") {
          const why = `${review.ref} reads ${prState || "no answer"}${atHead} - a review row closes only when the reviewed PR reads MERGED`;
          const reviewWait = { pr: review.ref, state: prState || null, headSha: headSha || null };
          const before = t.reviewWait && typeof t.reviewWait === "object" ? t.reviewWait : {};
          const same = before.pr === reviewWait.pr && before.state === reviewWait.state && before.headSha === reviewWait.headSha;
          // One write per NEW fact: a wait whose PR and head have not moved is not written again on every sweep, and
          // the coder's new head is what refreshes the reason (the wake the brief names).
          if (!same) changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "running", code: "review-wait", why });
          return { ...t, state: "running", reason: clip(why, TASK_REASON_MAX), reviewWait };
        }
        const childStop = childrenRefusal(t, kids);
        if (childStop) return refuse(t, `cannot close: ${childStop}`);
        return done(t, `its reviewed PR ${review.ref} reads MERGED${atHead}`);
      }
      // (2) A RESEARCH CHILD'S DONE IS ITS COMMIT IN THE PARENT'S TREE, exactly like an implementation child: the spec
      // says research and implementation children close the same way, with the parent branch on the remote, because a
      // research tree pushes nothing of its own. A research row cut AT THE ROOT is not a child: its recorded parent is
      // the project's BASE (main or master), which is where it started and not where its work lands, so it carries no
      // parent (isBaseParent). It closes on its own note - the local commit with the note that commit wrote named
      // beside its sha, or, when the tree holds no commit, the note path the row names. A row with neither is refused
      // with the plain reason, never closed on silence.
      if (researchKind(t, row)) {
        const parentBranch = String(row?.parent || "").trim();
        if (parentBranch && !isBaseParent(parentBranch, row)) {
          const proof = typeof childLandedFor === "function" ? childLandedFor(t, row) : null;
          if (proof && proof.landed === true) return done(t, `its commit is in ${parentBranch} by content${proof.why ? ` (${proof.why})` : ""}`);
          return refuse(t, `its commit is not in ${parentBranch}${proof?.why ? ` (${proof.why})` : ", and the content proof was not read"}${proof && proof.parentOnRemote === false ? ", and the parent branch is not on the remote" : ""}`);
        }
        const local = typeof localCommitFor === "function" ? localCommitFor(t, row) : null;
        const sha = String(local?.sha || "").trim();
        const note = String(local?.note || "").trim() || notePathOf(t?.files);
        if (sha) {
          const childStop = childrenRefusal(t, kids);
          if (childStop) return refuse(t, `cannot close: ${childStop}`);
          return done(t, note ? `local commit only (research) ${sha} - note ${note}` : `local commit only (research) ${sha}`);
        }
        if (note) {
          const childStop = childrenRefusal(t, kids);
          if (childStop) return refuse(t, `cannot close: ${childStop}`);
          return done(t, `local note only (research) ${note} - the tree holds no commit, so the note is the proof`);
        }
        const why = String(local?.why || "").trim();
        return refuse(t, `nothing to close on: its tree holds no commit${why ? ` (${why})` : ""}, and the row names no note`);
      }
      // (3) AN IMPLEMENTATION CHILD'S DONE IS ITS COMMIT IN THE PARENT'S TREE. A child never lands and never opens a
      // PR: the proof is the parent's own branch carrying the child's content (patch-id or tree equality) with that
      // branch on the remote. A row with no recorded parent falls through to the ordinary PR rule, which is the only
      // answer a legacy implementation row cut before the parent book existed can give.
      if (implementationKind(t, row) && String(row?.parent || "").trim()) {
        const proof = typeof childLandedFor === "function" ? childLandedFor(t, row) : null;
        if (proof && proof.landed === true) return done(t, `its commit is in ${row.parent} by content${proof.why ? ` (${proof.why})` : ""}`);
        return refuse(t, `its commit is not in ${row.parent}${proof?.why ? ` (${proof.why})` : ", and the content proof was not read"}`.concat(proof && proof.parentOnRemote === false ? ", and the parent branch is not on the remote" : ""));
      }
      // (4) THE ROW'S OWN PR. A cached MERGED verdict whose head has moved is re-read; a stale claim that cannot be
      // re-read never closes. A turnover row additionally needs the base to have moved PAST THE CUT POINT, which is
      // the half a MERGED word alone cannot say.
      if (!t.worktree) return done(t, "the thread settled done with no tree to land");
      const verdict = prVerdict(t, row);
      if (!verdict.merged) {
        // The tree has a PR that is open and mergeable and its branch is on the remote: the row is waiting on a
        // reviewer, not on a run. READY is that fact, said as the row's state. A stale MERGED claim that could not be
        // proven and is not even ready keeps its own sentence, so the next turn can see why the row did not close.
        const ready = readyProof(t, row);
        if (ready.ok) return readyRow(t, `READY: ${ready.why}`);
        return /stale/i.test(String(verdict.why || "")) ? refuse(t, verdict.why) : t;
      }
      const childStop = childrenRefusal(t, kids);
      if (childStop) return refuse(t, `cannot close: ${childStop}`);
      if (turnoverKind(t, row) && typeof baseMovedFor === "function") {
        const moved = baseMovedFor(t, row);
        if (!moved || moved.moved !== true) return refuse(t, `PR reads MERGED but ${moved?.why || "the base's move past the cut point could not be proved"}`);
        return done(t, `${verdict.why}; ${moved.why}`, moved.tip || verdict.sha);
      }
      const why = t.worktree ? verdict.why : "the thread settled done with no tree to land";
      return done(t, why, verdict.sha);
    }
    if (FAILED_STATUS.has(status)) {
      const detail = clip(String(last.finalMessage || last.summary || last.lastLine || ""), 220);
      const why = `the run ended ${status}${detail ? `: ${detail}` : " with no final message"}`;
      changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "queued", why });
      return { ...t, state: "queued", startedAt: null, doneAt: null, doneBy: null, readyAt: null, attempts: t.attempts + 1, reason: clip(why, TASK_REASON_MAX) };
    }
    // A RUN THAT ENDED `cancelled` (queue row 1546). The set above has no word for it, so a row whose run a gateway
    // restart killed stayed `running` for ever while its card said, correctly, that the run was cancelled. Proved live
    // on 2026-12-27 (row 1545: a clean tree, three commits, a PR one command away, and a row nobody would start again
    // without a person). The ending is put back like a failure - attempts+1 and the reason - EXCEPT when the card
    // records a stop somebody asked for: a row stopped on purpose must not be re-queued behind their back.
    //
    // The discriminator is `stopped`, the record the stop paths write (`stopped.by` names who ended it), and NOT
    // `outcome.source`: a wall-clock cap also reads "the panel's own stop" while its card carries no `stopped`, so the
    // source alone cannot tell a person's stop from the panel's own budget. `stopped` is on the summary the settle
    // already reads, so this branch adds no field and no read.
    if (status === "cancelled") {
      const stop = last.stopped && typeof last.stopped === "object" ? last.stopped : null;
      if (stop) {
        const who = clip(String(stop.by || "").trim() || "someone", 60);
        const when = String(stop.at || "").trim();
        const said = clip(String(stop.why || "").trim(), 160);
        const why = `the run was cancelled by a stop from ${who}${when ? ` at ${when}` : ""}${said ? `: ${said}` : ""} - left as it reads, because a stop somebody asked for is not a failed attempt`;
        const text = clip(why, TASK_REASON_MAX);
        if (text === t.reason) return t;
        changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "running", code: "stopped", why: text });
        return { ...t, reason: text };
      }
      const at = String(last.endedAt || "").trim();
      const tree = String(t.worktree || last.worktree || "").trim();
      // The ender, when the card's own outcome has a word for it (the gateway's restart, the cap, a reap): the generic
      // "the run was cancelled" is the card saying it has nothing more, and is replaced by the sentence this branch
      // exists to write.
      const said = clip(String(last.outcome?.reason || "").trim(), 160);
      const detail = clip(String(last.finalMessage || last.summary || last.lastLine || "").trim(), 200);
      const ender =
        said && !/^the run was cancelled$/i.test(said)
          ? `the run ended cancelled (${said})`
          : "the run ended cancelled by a restart of the gateway while this panel had lost its stream";
      const why = `${ender}; it last worked at ${at || "an unrecorded instant"}${tree ? ` in ${tree}` : ""}${detail ? `; its last words were: ${detail}` : ", and the gateway published no final message from it"}`;
      changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "queued", why });
      return { ...t, state: "queued", startedAt: null, doneAt: null, doneBy: null, readyAt: null, attempts: t.attempts + 1, reason: clip(why, TASK_REASON_MAX) };
    }
    return t;
  });
  return { tasks: next, changed };
}

// The four private helpers the parent still calls: exported here, imported back there, and NOT re-exported by
// it, so the module's public surface is exactly what it was.
export { clip, holdIsLiveStatus, liveRunStatus, nowIso };
