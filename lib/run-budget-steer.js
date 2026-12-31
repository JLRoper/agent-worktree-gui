// THREE STEERS, and a fourth for the ceiling.
//
// Measured on this board in three runs on one day. #1091 merged its own pull request at about 18:50 and kept working
// until the watchdog fired at 58 minutes: the row had landed itself, and the run was still editing a branch whose PR
// read MERGED. #1092 sat 58 minutes with a complete branch and no pull request, parked on two process waits until a
// person steered it. #1093 spent twelve patch calls rewording one test file with no test run between them. In all
// three the panel held the two facts that decided them, the row's PR state and the elapsed time since the last
// commit, and used them only to raise a card: by the time the reader saw the card, the run had already spent the
// minutes. A card is for a decision; these two are not decisions.
//
// So there are three rules, and this module owns all three:
//
//   1. MERGED. When the row's PR reads MERGED, the run is steered to STOP and report. The work landed itself, so
//      every further edit, commit or pull request the run makes is work on something main already has. The row is
//      also recorded as having landed itself (`selfLanded`), which is the fact a later reader, a settle or a report
//      reads without asking the gateway.
//
//   2. BUDGET. When the run is past its budget and nothing has been committed for the stall window, it is steered
//      ONCE with what is owed: open the pull request, or open it and say in its body which case is unproven. The
//      budget is the row's own when it names one (lib/run-budget.js `budgetSeconds`) and 45 minutes otherwise; the
//      stall window is 30 minutes. Both numbers are recorded on the row with the steer, so a reader sees what was
//      judged rather than a default buried in this file. The 45/30 pair is the panel's default and NOT a decision
//      the reader made: nothing in the queue ever asked, and a steer says so.
//
//   3. LOOP. When one tool call has repeated with the same input three times, the run is steered ONCE PER INPUT with
//      the tool, the argument and the fix (row #1108). The loop detector (lib/loop-wake.js, read from the same
//      console lines) already saw it and woke the manager; the wake stays, and this rule is the half that ends the
//      spin without waiting for a person. Measured twice in one night: a worker polled `process_manage` twelve times
//      with the same process id, the board printed "called 12x with the same input", and the run sat for twenty
//      minutes until the manager steered it by hand. The dedupe key is the run AND the input, so a third and fourth
//      repeat of the same call say nothing more, while a second, different loop in the same run is still answered.
//
//   4. CAP RESERVE. When a live run's tool-call count reaches the WORK LIMIT (the cap less its reserve,
//      lib/tool-call-cap.js), it is steered ONCE, in one line, with the count it has spent and the calls it has left,
//      to stop starting work and write its close. MEASURED: a run reached 201 of its 200 calls and the cut fell on the
//      turn that would have written its final message, so a landing that had merged two pull requests read as a run
//      that said nothing - no TODO reconciliation, no DELIVER lines, and the next wake rebuilding it from git. The cap
//      is not moved by this rule and must not be: a bigger cap moves the same cliff further out, and the reserve is
//      what puts the close on the near side of it.
//
// WHAT IT MUST NEVER DO, because each one is a regression the three measured runs did not have:
//
//   * a run that is progressing is never steered. A commit inside the stall window is progress, whatever the run's
//     age, and a missing commit date is not proof of stagnation: no read, no steer.
//   * a run with no PR is untouched by the merged check. No row, no row read, no PR, or a PR that does not read
//     MERGED all answer "not this rule", and the budget rule is still free to fire.
//   * a run is steered once. The steer record is keyed by the run, so the same run is never steered again while a
//     NEW run on the same row (a re-issue) gets its own chance. The merged rule obeys this too: one steer per run.
//   * a loop steer does not consume the once-per-run record. It is keyed by the run AND the input and written to its
//     own row list, so the merged stop and the budget steer are still owed to a run that was already told off for a
//     loop, a fourth repeat of the same call says nothing, and a second, different loop is still answered. One
//     legitimate long poll is one call, and is never a loop.
//   * a steer is never a second run. Nothing here starts anything: the caller hands the text to the SAME steer path
//     a person's reply uses (lib/jobs.js `steer`, the one behind POST /api/jobs/steer), which injects it at the
//     run's next tool boundary, so the worker sees one message on its own turn.
//
// This file is the DECISION and the words, with no store, no git and no network: it is pure over the task, the
// scanned row and the run summary, so a node:test can prove every case without a panel. The caller (lib/assistant/
// queue-ops.js `steerLiveRuns`) owns the gateway call, the row write and the journal line.

import { budgetSeconds } from "./run-budget.js";
import { loopSignals, treeWriteOf } from "./loop-wake.js";
import { capReserve, capReserveText } from "./run-cap.js";
import { clip } from "./assistant/read.js";

/** The steer budget when the row names none: 45 minutes. A default the panel chose, not the reader's decision. */
export const STEER_BUDGET_SECONDS = 45 * 60;

/** How long without a commit counts as "nothing is landing": 30 minutes. */
export const STEER_COMMIT_WINDOW_SECONDS = 30 * 60;

/** How many identical calls are a loop worth steering: three. The detector already reaches twelve before a person acts. */
export const LOOP_STEER_REPEATS = 3;

/** How many loop steers one row remembers. Enough for a run that loops on several inputs, bounded so a row cannot grow. */
export const LOOP_STEER_MEMORY = 24;

/**
 * The two kinds a row's `panelSteer` record may name, and the third the ceiling adds. A loop steer (row #1108) is NOT
 * one of them: it is keyed by the input, it lives in the row's own `loopSteers` list, and it must not consume the
 * once-per-run record the merged stop, the budget steer and the cap reserve rely on.
 */
export const PANEL_STEER_KINDS = ["merged", "budget", "cap"];

const KINDS = new Set(PANEL_STEER_KINDS);

const iso = (ms) => new Date(Number(ms) || 0).toISOString();
const minutes = (seconds) => Math.round(Number(seconds || 0) / 60);

/**
 * The run this row is carrying, as the caller resolved it (`lib/assistant/queue.js runOfTask`). Only a run the
 * gateway will take a steer on is judged: the store's own status word is `running`, and the run has a gateway id.
 * `starting` and `waiting` are live for the board - the tree is taken and the turn is held - but they have no run to
 * inject into yet, so there is nothing to tell them; `lib/jobs.js steer` refuses exactly this, before it opens a
 * connection. A run that becomes `running` is picked up by the next pass.
 */
export function liveRunOf(job) {
  if (!job) return null;
  if (String(job.status || "") !== "running") return null;
  if (!String(job.runId || "").trim()) return null;
  return job;
}

/**
 * The budget this row is judged against, and where the number came from: the row's own when it names a usable one,
 * else STEER_BUDGET_SECONDS. `source` travels onto the record so a reader can tell a row's decision from the default.
 */
export function steerBudgetOf(task = {}) {
  const own = budgetSeconds(task?.budget);
  return own === null ? { seconds: STEER_BUDGET_SECONDS, source: "default" } : { seconds: own, source: "row" };
}

/** When the run's clock started: the run record's own start, then the row's, then nothing. */
function runStartOf(task = {}, job = {}) {
  for (const value of [job?.startedAt, task?.startedAt]) {
    const ms = Date.parse(String(value || ""));
    if (Number.isFinite(ms)) return { ms, iso: new Date(ms).toISOString() };
  }
  return null;
}

/** The row's last commit on its own branch, as the scan stamped it. Null is "nothing read", never "no commit". */
function lastCommitOf(row = {}) {
  const ms = Date.parse(String(row?.lastCommit || ""));
  return Number.isFinite(ms) ? ms : null;
}

/** The run id a steer record is keyed by: the gateway's id when the run has one, else the panel's job id. */
const runKeyOf = (task = {}, job = {}) => String(job?.runId || job?.id || task?.runId || "").trim();

/**
 * Has THIS run already been steered? A record for another run (a re-issue on the same row) does not count: the rule
 * is one steer per run, not one steer per row forever.
 */
export function alreadySteered(task = {}, job = {}) {
  const rec = task?.panelSteer;
  if (!rec || typeof rec !== "object") return false;
  const key = runKeyOf(task, job);
  return Boolean(key && String(rec.runId || "") === key);
}

/** The words the merged steer says: stop, do not add work, report the PR. */
export function mergedSteerText(pr = null) {
  const named = pr && pr.number ? `your pull request #${pr.number} reads MERGED` : "your row's pull request reads MERGED";
  return (
    `STOP: ${named}, so this row landed itself while you were still working. ` +
    `Make no further edits, commits, pushes or pull requests on this tree. ` +
    `End this turn now with a short report: what landed, the merged PR number, and anything you know is still unproven. ` +
    `The panel has recorded on the row that it landed itself, so nothing further is owed here.`
  );
}

/** The words the budget steer says: what is owed, and that this is the only steer the run gets. */
export function budgetSteerText({ runSeconds = 0, budgetSeconds: budget = STEER_BUDGET_SECONDS, budgetSource = "default", commitSeconds = 0 } = {}) {
  const which = budgetSource === "row" ? "the budget this row names" : "the panel's default budget, not a decision you were given";
  return (
    `You are ${minutes(runSeconds)} minutes into a ${minutes(budget)} minute budget (${which}) and nothing has been committed for ${minutes(commitSeconds)} minutes. ` +
    `Say what is owed now: if the work is done, open the pull request against main; if it is not, open the pull request anyway and say in its body exactly which case is unproven. ` +
    `Do not start anything new, do not re-run a suite you have already run, and do not open a second run on these files. ` +
    `This is the only steer you will get for this run.`
  );
}

/**
 * The words the loop steer says: the tool, the argument, and the fix. One sentence, because the worker has to read it
 * at its next tool boundary and act on it, not parse it. Row #1108 measured both shapes: `process_manage` polled with
 * the same process id, and a tool called with the same file over and over. "Kill it" is the poll's fix; for a call that
 * is not a process the same sentence still names the one thing to do, which is to stop repeating it.
 */
export function loopSteerText({ tool = "", argument = "", count = LOOP_STEER_REPEATS } = {}) {
  const name = String(tool || "a tool");
  const arg = clip(String(argument || ""), 120) || "(the same input)";
  const times = Number(count) || LOOP_STEER_REPEATS;
  return (
    `You have called ${name} ${times} times with the same input (${arg}) - ` +
    `read it once, kill it, or run the command in the foreground with a timeout, then finish.`
  );
}

/** Every loop steer this row remembers, newest last. A row written before this rule has no list at all. */
export function loopSteersOf(task = {}) {
  const list = Array.isArray(task?.loopSteers) ? task.loopSteers : [];
  return list.filter((r) => r && typeof r === "object" && String(r.runId || ""));
}

/** Has THIS run already been steered about THIS input? The key is the run and the call, never the repeat count. */
export function loopSteeredFor(task = {}, runId = "", key = "") {
  const run = String(runId || "").trim();
  const input = String(key || "").trim();
  if (!run || !input) return false;
  return loopSteersOf(task).some((r) => String(r.runId || "") === run && String(r.key || "") === input);
}

/**
 * The row with one loop steer written down. The same run and input is replaced rather than repeated, and the list keeps
 * its last LOOP_STEER_MEMORY entries: a row is read on every pass, so it must not grow without a bound.
 */
export function withLoopSteer(task = {}, record = null) {
  if (!record || typeof record !== "object") return task;
  const kept = loopSteersOf(task).filter(
    (r) => !(String(r.runId || "") === String(record.runId || "") && String(r.key || "") === String(record.key || "")),
  );
  return { ...task, loopSteers: [...kept, record].slice(-LOOP_STEER_MEMORY) };
}

/**
 * WHAT, IF ANYTHING, A LOOPING RUN IS OWED (row #1108). The detector's own signal is the input: lib/loop-wake.js
 * `loopSignals` returns the repeats the board already prints, strongest first, so this rule has no threshold of its own
 * beyond LOOP_STEER_REPEATS and cannot disagree with the wake about what a loop is.
 *
 * The tree stamp travels into the same call (queue row 1184): a repeat whose current streak contains a write under the
 * run's tree is progress - the red-green rhythm - and a run whose tree has not been read yet is deferred, exactly as
 * the wake defers it. Without that, the false wake this row measured would come back as a false steer.
 *
 * The answers that must stay null, each one a regression the two measured runs did not have:
 *   * no repeat: a single legitimate long poll is one call, and nothing here is a loop;
 *   * a finished run: an ended run (`endedAt`) or one that is no longer `running` has nothing left to be told;
 *   * the same run and input again: a third and a fourth identical call steer once, not twice;
 *   * a run the merged stop or the budget steer already ordered: one order at a time, and those two outrank this.
 *
 * A cycle (A -> B -> C -> A) is not a repeated call, so it is left to the wake: the sentence names one tool and one
 * argument, and a cycle has neither.
 */
export function loopSteerFor({ task = null, job = null, lines = null, limit = LOOP_STEER_REPEATS, now = Date.now() } = {}) {
  const live = liveRunOf(job);
  if (!live || !task) return null;
  if (String(task.state || "") !== "running") return null;
  if (job?.endedAt) return null;
  const runId = runKeyOf(task, live);
  if (!runId) return null;
  if (alreadySteered(task, live)) return null;
  const console = Array.isArray(lines) ? lines : Array.isArray(live.lines) ? live.lines : [];
  for (const signal of loopSignals(console, limit, { tree: treeWriteOf(live, console, now) })) {
    if (signal.kind !== "repeat") continue;
    if (loopSteeredFor(task, runId, signal.key)) continue;
    return {
      kind: "loop",
      taskId: task.id ?? null,
      jobId: live.id ?? null,
      runId,
      text: loopSteerText({ tool: signal.tool, argument: signal.argument, count: signal.count }),
      selfLanded: null,
      record: {
        kind: "loop",
        at: iso(now),
        runId,
        key: signal.key,
        tool: signal.tool,
        count: signal.count,
        argument: clip(signal.argument, 140),
        by: "panel",
      },
    };
  }
  return null;
}

/**
 * WHAT, IF ANYTHING, THIS RUN IS OWED. One decision per run per pass, merged first: a row whose PR has landed has
 * nothing left to do whatever its budget says, so the stop is the stronger order and the other rule never piles on.
 * The cap reserve outranks the budget for the same reason in the other direction: a run 180 calls into a 200-call
 * budget has a few minutes left at most, while the budget steer is a judgement about a clock.
 *
 * Answers null (nothing owed, or nothing provable) or:
 *   { kind, taskId, jobId, runId, text, selfLanded, record }
 * where `selfLanded` is the row fact for the merged case (null otherwise) and `record` is the `panelSteer` value the
 * caller writes only when the steer actually landed.
 */
export function steerFor({ task = null, row = null, job = null, now = Date.now() } = {}) {
  const live = liveRunOf(job);
  if (!live || !task) return null;
  if (String(task.state || "") !== "running") return null;
  const runId = runKeyOf(task, live);
  if (!runId) return null;
  if (alreadySteered(task, live)) return null;

  const at = iso(now);

  // (1) MERGED. The row's PR is the authority here, and only a row that HAS one can be judged: a run with no PR, or
  // a PR that is OPEN, CLOSED or unread, falls through to the budget rule and the merged check says nothing.
  const pr = row && typeof row === "object" && row.pr && typeof row.pr === "object" ? row.pr : null;
  const prState = String(pr?.state || "").trim().toUpperCase();
  if (pr && prState === "MERGED") {
    return {
      kind: "merged",
      taskId: task.id ?? null,
      jobId: live.id ?? null,
      runId,
      text: mergedSteerText(pr),
      selfLanded: {
        at,
        runId,
        pr: Number.isFinite(Number(pr.number)) && Number(pr.number) > 0 ? Number(pr.number) : null,
        state: "MERGED",
        by: "panel",
      },
      record: {
        kind: "merged",
        at,
        runId,
        pr: Number.isFinite(Number(pr.number)) && Number(pr.number) > 0 ? Number(pr.number) : null,
        by: "panel",
      },
    };
  }

  // (2) THE CAP RESERVE (queue row 1711). Checked before the budget rule and depending on none of its reads: the cap
  // is a COUNT, not a clock, so a run whose start or last commit nobody could read is still standing on the same
  // cliff. The wording is one line from lib/run-cap.js, which is the only place the count, the cap and the calls left
  // are put into a sentence - the steer, the console line and a reader quoting it all say the same thing.
  const reserve = capReserve(live);
  if (reserve) {
    return {
      kind: "cap",
      taskId: task.id ?? null,
      jobId: live.id ?? null,
      runId,
      text: capReserveText(reserve),
      selfLanded: null,
      record: {
        kind: "cap",
        at,
        runId,
        calls: reserve.calls,
        cap: reserve.cap,
        reserve: reserve.reserve,
        left: reserve.left,
        by: "panel",
      },
    };
  }

  // (3) BUDGET. Both halves are required: the run is past its budget AND nothing has landed in the window. A commit
  // date that cannot be read is not evidence of a stall, so it answers null rather than a steer.
  const start = runStartOf(task, live);
  if (!start) return null;
  const runSeconds = Math.round((Number(now) - start.ms) / 1000);
  const budget = steerBudgetOf(task);
  if (!Number.isFinite(runSeconds) || runSeconds < budget.seconds) return null;
  const commitAt = lastCommitOf(row);
  if (commitAt === null) return null;
  const commitSeconds = Math.round((Number(now) - commitAt) / 1000);
  if (!Number.isFinite(commitSeconds) || commitSeconds < STEER_COMMIT_WINDOW_SECONDS) return null;

  return {
    kind: "budget",
    taskId: task.id ?? null,
    jobId: live.id ?? null,
    runId,
    text: budgetSteerText({ runSeconds, budgetSeconds: budget.seconds, budgetSource: budget.source, commitSeconds }),
    selfLanded: null,
    record: {
      kind: "budget",
      at,
      runId,
      budgetSeconds: budget.seconds,
      budgetSource: budget.source,
      commitSeconds,
      by: "panel",
    },
  };
}

/**
 * Every running row whose run is owed a steer, in row order. `jobFor` is the caller's one answer to "which run is
 * carrying this row" (lib/assistant/queue.js `runOfTask`), and `rowFor` is the board's one answer to "what does this
 * row's tree look like". Neither is re-invented here: two readers of the same question is how a card and a rule start
 * disagreeing about which run is live.
 *
 * The order is the precedence: the merged stop, then the cap reserve, then the budget steer, then a loop. A run that
 * is owed two of them is told the stronger one in this pass, and the next pass is free to say the other (a loop steer
 * does not consume the merged/cap/budget record, and those three outrank a loop).
 */
export function planSteers({ tasks = [], rowFor = () => null, jobFor = () => null, now = Date.now() } = {}) {
  const out = [];
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (!task || String(task.state || "") !== "running") continue;
    const job = jobFor(task);
    if (!liveRunOf(job)) continue;
    const decision = steerFor({ task, row: rowFor(task), job, now }) || loopSteerFor({ task, job, now });
    if (decision) out.push(decision);
  }
  return out;
}
