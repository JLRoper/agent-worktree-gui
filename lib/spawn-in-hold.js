// WHAT A SPAWN IN FOUND IN THE TREE IT NAMED, IN ONE SENTENCE.
//
// A SPAWN IN starts in a tree that already stands, so there is no cut to fail and no new tree to name. When it
// produces no run, the only record it used to leave was silence, and the command audit then found SOME job with that
// cwd and called the line applied: measured 2026-12-14 on main 2.23.4, three SPAWN IN lines into
// 20261214_1546_ASSISTANT-3_twoQuestionClarifyCardShownOneQuestion settled `applied` against job efa3f9d3, which had
// been finished since 20:52, while no run existed for any of them.
//
// The sentence this module writes is what the panel says instead: the tree, the thread it carries, the run on that
// thread, and whether anything is live on it. It is composed ONCE and read by both doors - the harvest's own journal
// line (lib/assistant/apply.js) and the command audit's reconciliation (lib/assistant/command-audit.js) - so the two
// cannot describe the same tree two ways.
//
// A LIVE RUN IS THE ONLY REFUSAL (queue row 1203). A tree whose last run ENDED is not closed: the panel's own re-issue
// rule says a DEAD run may be started again in its SAME tree, and the cut already does that (lib/reuse-policy.js
// `reissueRefusal` refuses only a run the runs API still calls live, and lib/jobs.js hands the new agent the
// read-before-overwrite brief). This module used to answer such a tree with "this line is refused rather than counted
// as carried out", which said the opposite of that rule and sent the author to cut a fresh tree over work the next run
// was meant to continue. So `refused` is true for a LIVE run only - the one hazard, two runs editing the same files -
// and a tree whose last run ended gets a NOTE that names the run, says nothing is live there, and tells the author to
// write the line again.
//
// Read only and pure: a target, the job summaries the store already holds, an optional turn to skip. No store writes.
import { isLiveJobStatus } from "./live-status.js";

const normPath = (value) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

const jobPath = (job) => job?.cwd || job?.worktreePath || job?.tree?.path || job?.worktree || "";

const ms = (value) => {
  const t = Date.parse(String(value || ""));
  return Number.isFinite(t) ? t : 0;
};

const jobAt = (job) => ms(job?.endedAt || job?.startedAt || job?.createdAt || job?.at);

/**
 * The thread a SPAWN IN's tree carries, and the run on it, as one sentence a reader can act on.
 *
 * `null` when the tree has no run in the store at all: nothing was carried there, so there is no thread to name and
 * the caller keeps its own sentence about a tree with no job.
 *
 * `refused` is the discriminator every caller reads. True only for a run that is LIVE in the tree, because a second
 * run there would edit the same files. False for a tree whose last run ended: that tree takes a re-issue, and the
 * sentence says how to write the line again.
 *
 * @param {string} target the tree the SPAWN IN named
 * @param {Array<object>} jobs the job summaries the store holds
 * @param {{exceptTurn?: string|null}} [opts] a turn whose own job is not evidence (the line's own turn)
 * @returns {{thread:string, job:string, live:boolean, refused:boolean, sentence:string}|null}
 */
export function spawnInHold(target, jobs = [], { exceptTurn = null } = {}) {
  const want = normPath(target);
  if (!want) return null;
  // A NULL exceptTurn SKIPS NOTHING. It used to compare against "", so a job with no turn stamp was skipped whenever
  // the caller had no turn to exclude - the one job the tree does carry, invisible, and the caller fell back to "no
  // job exists" about a tree that stood on a run.
  const skip = String(exceptTurn || "").trim();
  const inTree = (Array.isArray(jobs) ? jobs : []).filter(
    (job) => job && job.id && normPath(jobPath(job)) === want && (!skip || String(job?.origin?.turnId || "") !== skip),
  );
  if (!inTree.length) return null;
  const live = inTree.filter((job) => isLiveJobStatus(job.status)).sort((a, b) => jobAt(b) - jobAt(a))[0] || null;
  const last = [...inTree].sort((a, b) => jobAt(b) - jobAt(a))[0];
  const held = live || last;
  const thread = String(held.thread || "").trim() || "(a thread whose name the store did not keep)";
  if (live) {
    return {
      thread,
      job: String(live.id),
      live: true,
      refused: true,
      sentence:
        `no run was started in ${target}: the thread ${thread} is held by run ${live.id} (${live.status}), ` +
        `so a second run there would edit the same files - steer that run, or wait for it to end and write the ` +
        `SPAWN IN again: a tree whose last run ended takes a new run`,
    };
  }
  const status = String(last.status || "ended").trim();
  const ended = String(last.endedAt || last.startedAt || "").trim();
  return {
    thread,
    job: String(last.id),
    live: false,
    refused: false,
    sentence:
      `no run was started in ${target}: the thread ${thread} carried run ${last.id}, which ended ${status}` +
      `${ended ? ` at ${ended}` : ""}, and nothing is live on it - the tree is not closed: a DEAD run may be ` +
      `re-issued into its SAME tree, so write the SPAWN IN again, and the new agent reads the work already ` +
      `there before it overwrites anything`,
  };
}
