// THE TWO STEERS A LIVE RUN IS OWED, and nothing else.
//
// Measured on this board in three runs on one day. #1091 merged its own pull request at about 18:50 and kept working
// until the watchdog fired at 58 minutes: the row had landed itself, and the run was still editing a branch whose PR
// read MERGED. #1092 sat 58 minutes with a complete branch and no pull request, parked on two process waits until a
// person steered it. #1093 spent twelve patch calls rewording one test file with no test run between them. In all
// three the panel held the two facts that decided them, the row's PR state and the elapsed time since the last
// commit, and used them only to raise a card: by the time the reader saw the card, the run had already spent the
// minutes. A card is for a decision; these two are not decisions.
//
// So there are two rules, and this module owns both:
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
// WHAT IT MUST NEVER DO, because each one is a regression the three measured runs did not have:
//
//   * a run that is progressing is never steered. A commit inside the stall window is progress, whatever the run's
//     age, and a missing commit date is not proof of stagnation: no read, no steer.
//   * a run with no PR is untouched by the merged check. No row, no row read, no PR, or a PR that does not read
//     MERGED all answer "not this rule", and the budget rule is still free to fire.
//   * a run is steered once. The steer record is keyed by the run, so the same run is never steered again while a
//     NEW run on the same row (a re-issue) gets its own chance. The merged rule obeys this too: one steer per run.
//   * a steer is never a second run. Nothing here starts anything: the caller hands the text to the SAME steer path
//     a person's reply uses (lib/jobs.js `steer`, the one behind POST /api/jobs/steer), which injects it at the
//     run's next tool boundary, so the worker sees one message on its own turn.
//
// This file is the DECISION and the words, with no store, no git and no network: it is pure over the task, the
// scanned row and the run summary, so a node:test can prove every case without a panel. The caller (lib/assistant/
// queue-ops.js `steerLiveRuns`) owns the gateway call, the row write and the journal line.

import { budgetSeconds } from "./run-budget.js";

/** The steer budget when the row names none: 45 minutes. A default the panel chose, not the reader's decision. */
export const STEER_BUDGET_SECONDS = 45 * 60;

/** How long without a commit counts as "nothing is landing": 30 minutes. */
export const STEER_COMMIT_WINDOW_SECONDS = 30 * 60;

/** The two kinds of steer this module issues, and the only two a row's `panelSteer` record may name. */
export const PANEL_STEER_KINDS = ["merged", "budget"];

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
 * WHAT, IF ANYTHING, THIS RUN IS OWED. One decision per run per pass, merged first: a row whose PR has landed has
 * nothing left to do whatever its budget says, so the stop is the stronger order and the other rule never piles on.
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

  // (2) BUDGET. Both halves are required: the run is past its budget AND nothing has landed in the window. A commit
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
 */
export function planSteers({ tasks = [], rowFor = () => null, jobFor = () => null, now = Date.now() } = {}) {
  const out = [];
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (!task || String(task.state || "") !== "running") continue;
    const job = jobFor(task);
    if (!liveRunOf(job)) continue;
    const decision = steerFor({ task, row: rowFor(task), job, now });
    if (decision) out.push(decision);
  }
  return out;
}
