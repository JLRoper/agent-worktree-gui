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
import { laneRefusal, liveRowHolders, sentenceOf } from "../spawn-check.js";
import { intersectingFiles, normQueueFile } from "../queue-files.js";
import { roundOwesAssembly } from "../task-pipeline.js";
import {
  DIGEST_SIZE_DEFAULT,
  DIGEST_SIZE_MAX,
  TASK_REASON_MAX,
  byQueueOrder,
  currentThread,
  holdState,
  holdTaskId,
  normRunId,
  roundLiveness,
  runLiveness,
  runOfTask,
  staleReason,
  taskThreads,
  taskThreadTrees,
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
 *   conflict a queued task whose files touch a running task's files. It is skipped with the reason, in the digest and
 *            on the tab: starting it would put two workers in one file. The blocker's own title and id travel with the
 *            reason, so the assistant can decide which one waits.
 *
 * A parked row also carries its hold's verdict (`holdState`), and the open rows carry their lane (see `laneInfo`).
 * Both are computed here rather than in the digest so the tab, the preamble and a script read the same answer.
 *
 * `rowFor(task)` returns the scanned row for the task's worktree (or null), so a running task can carry its PR verdict
 * without a second git read. A task with no worktree carries no row. `jobs` is optional: the route's read hands in
 * `isLive` and `rowFor` and no job list, and a hold whose verdict needs the store then reads `null` (honest) rather
 * than a guess. The settle always has the store, and that is the pass that acts.
 */
export function decorateTasks(tasks, { isLive = () => false, rowFor = () => null, jobs = null, permissionStatus = null } = {}) {
  const list = Array.isArray(tasks) ? tasks : [];
  // Two passes on purpose: the stale flag belongs to a running task, and a queued task's conflict report names the
  // blockers' staleness. Computing both in one map would need the map's own half-built output as input — so the
  // running tasks are decorated FIRST and the queued ones judge against those decorated records. A stale blocker is
  // named as stale in the skip reason, because "files in use by #4" and "files in use by #4 (stale)" ask a reader for
  // two different decisions: wait, or take the work over.
  const running = list.filter((t) => t.state === "running").map((t) => runningFlag(t, { isLive, rowFor, jobs }));
  const out = list.map((t) => {
    if (t.state === "running") return running.find((r) => r.id === t.id) || runningFlag(t, { isLive, rowFor, jobs });
    const o = { ...t, files: [...t.files] };
    // The row's own project is the fallback a card uses when the task itself does not name one: a task with no
    // worktree (queued, never cut) is still about a project when its row knows.
    const facts = rowFacts(t.worktree ? rowFor(t) : null, t.worktree);
    if (facts) o.row = facts;
    withAgentRows(o, t, rowFor);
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
        liveness: (r) =>
          r.stale
            ? { live: false }
            : {
                live: true,
                thread: currentThread(r),
                // A round's live job is the one the round's ledger names; a plain row's is the run it NAMES. The row's
                // own id is not a run id, so it is never used as one: an unnamed run is named by its thread instead.
                jobId: r.runBy === "round" && r.runJob ? r.runJob : normRunId(r.runId),
                status: r.runStatus || "running",
              },
      });
      const lane = holders.length ? laneRefusal({ task: o, holders }) : null;
      if (lane && lane.allowed !== true) {
        o.conflict = {
          with: holders.map((h) => ({ id: h.id, title: h.title || "", thread: h.thread, job: h.jobId || null, stale: Boolean(running.find((r) => r.id === h.id)?.stale) })),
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
  for (const t of out) {
    // A hold is judged on every row that CARRIES one, not only on a park: a queued row's `task` hold is the rule the
    // pane's drag obeys ("cannot go above the row it holds for"), and the tab reads the same verdict the digest does.
    if (t.hold) t.holdState = holdState(t.hold, { isLive, jobs, tasks: list, task: t, permissionStatus });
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
    const live = members.filter((t) => t.state === "running" && t.stale !== true);
    const head = (live.length ? live : members)[0];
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
    project: String(row.project || "").trim() || null,
    verdict: row.verdict || null,
    ahead: Number.isFinite(Number(row.ahead)) ? Number(row.ahead) : null,
    pr: row.pr && typeof row.pr === "object" ? { number: row.pr.number || null, state: row.pr.state || null } : null,
    kind: row.branchKind || null,
    kindLabel: row.branchKindLabel || null,
  };
}

// THE TREE EACH AGENT RAN IN, in the order of `threads`, as the card's agent lines read it. One entry per thread: the
// project and the landed verdict of THAT thread's tree, or null where the queue recorded no tree (every row written
// before `threadTrees` existed, and a thread linked by hand). A tree the board no longer scans still keeps the project
// the link wrote and says nothing about the landing - absence is drawn as absence, never as the task's own verdict.
function agentRowsFor(t, rowFor = () => null) {
  const trees = taskThreadTrees(t) || {};
  return taskThreads(t).map((thread) => {
    const rec = trees[thread];
    if (!rec || !rec.path) return null;
    const facts = rowFacts(rowFor({ worktree: rec.path }), rec.path);
    return {
      thread,
      path: rec.path,
      project: (facts && facts.project) || rec.project || null,
      verdict: facts ? facts.verdict : null,
      pr: facts ? facts.pr : null,
      kind: facts ? facts.kind : null,
      kindLabel: facts ? facts.kindLabel : null,
    };
  });
}

// Attach the per-agent facts only when at least one thread has a tree: a queue of 600 rows must not carry 600 arrays
// of nulls, and an empty answer is the same answer the card draws nothing for.
function withAgentRows(out, t, rowFor) {
  const rows = agentRowsFor(t, rowFor);
  if (rows.some(Boolean)) out.agentRows = rows;
  return out;
}

/** One running task with its run's liveness and its row's PR verdict - the half a queued task's conflict names. */
function runningFlag(t, { isLive = () => false, rowFor = () => null, jobs = null } = {}) {
  const out = { ...t, files: [...t.files] };
  const row = t.worktree ? rowFor(t) : null;
  const facts = rowFacts(row, t.worktree);
  if (facts) out.row = facts;
  withAgentRows(out, t, rowFor);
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
  }
  if (liveness.guessed) out.guessed = true;
  if (liveness.live !== true) {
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

/** Counts by state, plus the derived halves a header line wants. */
export function queueCounts(tasks = []) {
  const list = Array.isArray(tasks) ? tasks : [];
  const out = { total: list.length, queued: 0, running: 0, parked: 0, done: 0, stale: 0, conflict: 0 };
  for (const t of list) {
    if (out[t.state] !== undefined) out[t.state] += 1;
    if (t.stale) out.stale += 1;
    if (t.conflict) out.conflict += 1;
  }
  return out;
}

const markerOf = (t) => (t.state === "done" ? "✓" : t.state === "parked" ? "⏸" : t.state === "running" ? "●" : "○");

// Every digest line carries the same five facts, in the same order, so a turn can compare two tasks without
// re-reading the sentence: the state, the thread that runs it, the worktree it works in, what its PR reads, and
// the reason it is not going. A line that leaves one out is a line the model guesses at, and the guess it makes
// is "nothing is running this" — which is how a second worker lands on the same files.
function taskFacts(t) {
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
  const state = String(t.row?.pr?.state || "").trim().toUpperCase();
  const number = t.row?.pr?.number;
  // The PR read is the PR's own state, not the row's verdict: a row whose only PR is CLOSED has no PR to
  // name, and "PR MERGED (3 commits) #607" for it was a claim about a merge that never happened. OPEN and
  // MERGED are the two states a row may name (the same pair lib/project.js `prFor` hands it), so a dead PR
  // reads `none` even when the branch is still remembered as MERGED by the scan.
  const pr = state === "OPEN" || state === "MERGED" ? `PR ${clip(state, 60)}${number ? ` #${number}` : ""}` : "PR none";
  return ` · thread ${thread}${run} · tree ${clip(tree, 120)} · ${pr}`;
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
export function queueDigest(tasks, { size = DIGEST_SIZE_DEFAULT, isLive = () => false, rowFor = () => null, jobs = null, permissionStatus = null, label = "Your task queue" } = {}) {
  const list = decorateTasks(tasks, { isLive, rowFor, jobs, permissionStatus });
  if (!list.length) return [];
  const n = Math.max(1, Math.min(DIGEST_SIZE_MAX, Number(size) || DIGEST_SIZE_DEFAULT));
  const c = queueCounts(list);
  const lines = [
    `${label} (${c.queued} queued · ${c.running} running${c.stale ? `, ${c.stale} stale` : ""} · ${c.parked} parked · ${c.done} done):`,
  ];
  const queued = list.filter((t) => t.state === "queued").sort(byQueueOrder);
  for (const t of queued.slice(0, n)) {
    const who = t.owner ? ` · owner ${t.owner}` : "";
    const files = t.files.length ? ` · files ${t.files.slice(0, 4).join(", ")}${t.files.length > 4 ? "…" : ""}` : "";
    const skip = t.conflict ? ` · SKIP: ${t.skipped}` : "";
    lines.push(`- ○ #${t.id} queued · ${clip(t.title, 90)}${taskFacts(t)}${who}${files}${skip}${allowedNote(t)}${heldNote(t)}${laneNote(t)}`);
  }
  if (queued.length > n) lines.push(`- … and ${queued.length - n} more queued — open the Queue tab to see them`);
  for (const t of list.filter((x) => x.state === "running").sort(byQueueOrder)) {
    // LIVE is said out loud rather than left to the absence of STALE: a turn that has to infer liveness from a
    // missing word reads a live thread as one it may start again. It also says what that LIVE blocks - a SPAWN into
    // the tree the run holds is refused by lib/jobs.js, and a reader planning the next line needs that in the same
    // sentence as the state, not one refusal later.
    const live = t.stale ? ` · STALE: ${t.staleWhy}` : " · LIVE, and a SPAWN into its tree is refused until this run ends";
    // A STALE label without a door is a dead end (row 570): the repair the row carries is named, with the route that
    // performs it and the sentence that says what it does, so the assistant's next turn can act on the fact it was
    // just told rather than reading the row as unusable.
    const repair = t.stale && t.staleRepair ? ` · REPAIR: ${t.staleRepair.label} (${t.staleRepair.route}) - ${t.staleRepair.does}` : "";
    const files = t.files.length ? ` · files ${t.files.slice(0, 4).join(", ")}${t.files.length > 4 ? "…" : ""}` : "";
    lines.push(`- ● #${t.id} running · ${clip(t.title, 90)}${taskFacts(t)}${files}${live}${repair}${heldNote(t)}${laneNote(t)}`);
  }
  for (const t of list.filter((x) => x.state === "parked").sort(byQueueOrder)) {
    lines.push(
      `- ⏸ #${t.id} parked${holdNote(t)} · ${clip(t.title, 90)}${taskFacts(t)} · PARKED, and a SPAWN carrying this id is refused until it is unparked: ${t.reason ? clip(t.reason, 100) : "no reason recorded"}`,
    );
  }
  return lines;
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
  const recorded = String(row?.branchKind || "").trim().toLowerCase();
  if (recorded) return recorded === "research";
  return String(t?.kind || "").trim().toLowerCase() === "research";
}

/**
 * Eager completion, on the panel's own clock. A running task whose thread has no live run is settled by the facts the
 * board already holds, without asking the assistant:
 *
 *   - the thread's last run ended `done` AND the task's tree reads MERGED (or it has no tree to land) — the work is
 *     finished and landed. Mark it done, doneBy "panel", and leave it in place greyed: the row is the record that the
 *     panel saw it land, not a task that vanished.
 *   - the row NAMES a reviewed PR (`reviewPr`, `<owner>/<repo>#<n>`) - its done is that PR, never the row's own
 *     verdict and never the run's word: close it only when the PR reads MERGED. While it reads OPEN or CLOSED the
 *     row stays running, with the reason naming the PR and the head sha it is waiting on, so the wait is visible
 *     rather than a silent no-op. The pause itself is the assistant's own park write ("WAITING ON <coder|reviewer> -
 *     <repo>#<n> at <sha>"); this settle never parks on its own, and the coder's new head is what wakes the row.
 *   - the row's tree is a RESEARCH tree (the recorded kind on the scanned row, or the row's own stated kind) - its
 *     done is a LOCAL COMMIT: the branch holds at least one commit its parent does not, read by landed.js's cherry
 *     and tree equality and never by an ahead-by-N count. No PR is read and none is required.
 *   - the thread's last run ended failed (or interrupted/stopped) — the attempt did not land. Put it back in the
 *     queue with attempts+1 and the reason, so the next turn knows what went wrong and how many times.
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
 * A task with no thread, or a thread the job store no longer holds at all, is left alone and reads stale. Nothing here
 * invents a completion from silence.
 *
 * THE TWO READERS ARE HANDED IN, like `rowFor` and `isLive`: `localCommitFor(task, row)` answers the local commit
 * landed.js read (`{ sha }`, or null), and `reviewPrFor(ref)` answers the reviewed PR's own read
 * (`{ state, headSha, number }`, or null). Neither is shelled out from here: this module is the queue's read model
 * and has never run git or `gh`, so the caller owns the read and the wait, and a reader that is absent answers
 * "nothing was read", which never closes a row.
 * @returns {{tasks: object[], changed: object[]}}
 */
export function settleTasks(tasks, { jobs = [], rowFor = () => null, isLive = () => false, permissionStatus = null, at = new Date(), by = "panel", localCommitFor = null, reviewPrFor = null } = {}) {
  const list = Array.isArray(tasks) ? tasks.slice() : [];
  const changed = [];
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
      return { ...t, state: "queued", hold: null, startedAt: null, doneAt: null, doneBy: null, reason: clip(why, TASK_REASON_MAX) };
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
        const why = `its reviewed PR ${review.ref} reads MERGED${atHead}`;
        changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "done", why });
        return { ...t, state: "done", doneAt: nowIso(at), doneBy: String(by || "panel"), reason: clip(why, TASK_REASON_MAX) };
      }
      // (2) A RESEARCH ROW'S DONE IS A LOCAL COMMIT. It never opens a PR, so the PR rule below could never close it.
      // The commit is the landed.js read the caller hands in (cherry and tree equality, never an ahead-by-N count),
      // and no commit yet leaves the row running exactly as the PR rule leaves an unmerged tree.
      if (researchKind(t, row)) {
        const local = typeof localCommitFor === "function" ? localCommitFor(t, row) : null;
        const sha = String(local?.sha || "").trim();
        if (sha) {
          const why = `local commit only (research) ${sha}`;
          changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "done", why });
          return { ...t, state: "done", doneAt: nowIso(at), doneBy: String(by || "panel"), reason: clip(why, TASK_REASON_MAX) };
        }
      }
      const verdict = String(row?.verdict || "");
      const merged = !t.worktree || /^MERGED/i.test(verdict);
      if (!merged) return t;
      const why = t.worktree ? `PR reads ${clip(verdict, 80)}` : "the thread settled done with no tree to land";
      changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "done", why });
      return { ...t, state: "done", doneAt: nowIso(at), doneBy: String(by || "panel"), reason: clip(why, TASK_REASON_MAX) };
    }
    if (FAILED_STATUS.has(status)) {
      const detail = clip(String(last.finalMessage || last.summary || last.lastLine || ""), 220);
      const why = `the run ended ${status}${detail ? `: ${detail}` : " with no final message"}`;
      changed.push({ id: t.id, title: t.title, thread: t.thread, from: "running", to: "queued", why });
      return { ...t, state: "queued", startedAt: null, doneAt: null, doneBy: null, attempts: t.attempts + 1, reason: clip(why, TASK_REASON_MAX) };
    }
    return t;
  });
  return { tasks: next, changed };
}

// The four private helpers the parent still calls: exported here, imported back there, and NOT re-exported by
// it, so the module's public surface is exactly what it was.
export { clip, holdIsLiveStatus, liveRunStatus, nowIso };
