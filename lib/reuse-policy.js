// The worktree REUSE POLICY (queue row 323): three cases, and only two of them are reuse.
//
//   1. DISRUPTION RECOVERY. A run was cut off and the assistant needs that agent working again. It re-attaches
//      the EXISTING agent in its own tree (a reply continues the same thread and session). When re-attach is
//      impossible the NEW agent goes in the SAME tree, and that is allowed on exactly two conditions, both
//      enforced rather than assumed:
//        - the old run resolves DEAD through the runs API: an explicit terminal status, never a missing run
//          (a 404 is the gateway forgetting a run, not the run ending) and never the card's own stale word;
//        - the new agent's brief says work already exists in that tree from a previous run and must be read
//          before anything is overwritten (`priorWorkBrief`).
//      There is NO clean-tree requirement, and this module does not invent one: a disrupted tree is dirty with
//      the previous run's work by definition. Refusing it would be a rule nobody asked for.
//
//   2. STAGE PING-PONG. A coder and a reviewer in a capped loop hold TWO trees. The coder pushes to the shared
//      repo (usually a local git remote) and the reviewer reads that branch from its own tree, so its reports
//      stay isolated. git refuses two worktrees on ONE branch, so each round the reviewer cuts a PER-ROUND
//      REVIEW BRANCH from the coder's branch in its own tree, which is also what lets it commit notes and
//      fixups. The round is anchored on the SHA the review branch was cut from, so a later coder rebase cannot
//      silently move what was reviewed. Neither tree is the other's duplicate, and a second agent in the
//      REVIEWER's tree is not a second agent in the coder's.
//
//   3. NOT REUSE. A landed or finished tree handed to an UNRELATED new row. That is the defect row 313 hit: it
//      was cut into row 296's landed tree, reviewed itself against a stale base (its branch read 32 commits
//      ahead and had to be reset) and silently inherited that tree's initiative attachment. A new row cuts a
//      FRESH tree from current HEAD and inherits no attachment. A cut aimed at a landed tree is REFUSED by name
//      when it carries a queue row, and WARNED by name when it does not.
//
// What this module can and cannot prove. The DEAD verdict is the runs API's own answer (GET /v1/runs/<id>
// ending completed, failed, cancelled or interrupted); a 404 and an unreadable answer are both "not dead", so
// the panel refuses rather than pretending. The review branch's ANCESTRY is a git fact this module cannot
// read: it takes the coder's branch and SHA from the caller and refuses a form git itself would refuse (the
// same branch in two worktrees). The anchor is written into the branch name and into the brief, so a round
// says what it actually reviewed instead of claiming a review of whatever HEAD happens to be.
//
// Everything here is pure: rows and job summaries in, a decision out. The one network read (the runs API) is
// the caller's, in lib/jobs.js and lib/assistant.js, and both feed it into `runVerdict` here so the cut and the
// pre-flight read the same answer.
import { CHECK_HOLD, HOLDER_SOURCE, dirtyFileNames, heldTreeRefusal } from "./spawn-check.js";
import { isLiveJobStatus, isUnknownJobStatus } from "./live-status.js";
// The one place the write-ahead POST hold's window is defined (queue row 1808): the sentence below states it, and a
// second copy here would be a refusal that promises a different minute than the release uses.
import { POST_HOLD_MS } from "./jobs/run-ledger.js";

export const CHECK_LANDED = "landed";
export const CHECK_STAGE = "stage";

// The three cases, and the fresh cut that is none of them.
export const REUSE_CASES = Object.freeze({
  DISRUPTION: "disruption",
  STAGE: "stage",
  NOT_REUSE: "not-reuse",
  FRESH: "fresh",
});

// The runs API's terminal states. This is the ONLY thing that makes an old run DEAD.
export const DEAD_RUN_STATUS = new Set(["completed", "failed", "cancelled", "interrupted"]);

// WHO JUDGED A RUN LIVE, in the words a refusal prints (queue row 1329). A refusal that says only "a live run"
// leaves the next reader guessing between the two sources that can answer, and the two disagree exactly when it
// matters: on 2026-12-20 four runs read `interrupted` with `endedAt` set in the job store while the gateway answered
// `unknown` for all four, and the hold called them live for half an hour. Every sentence built here names the
// SOURCE and the FIELD beside the value that was read.
export const JUDGED_BY_JOB_STORE = "job store status";
export const JUDGED_BY_RUNS_API = "runs API status";
export const JUDGED_BY_RUNS_READ = "runs API read";

const norm = (p) =>
  String(p ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
const clean = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").trim();
const treeLabel = (tree) => clean(tree) || "that tree";
const lower = (s) => String(s ?? "").trim().toLowerCase();

/**
 * What the runs API's answer means for a re-issue. `run` is `{ runId, read, gone, status }` as
 * `Jobs#runStateOf` returns it; `null` is "the API was not asked". Only an explicit terminal status is DEAD:
 * a 404 is the gateway forgetting the run, and an unreadable or statusless answer proves nothing.
 * @returns {{dead:boolean, status:string, why:string}}
 */
export function runVerdict(run = null) {
  const id = String(run?.runId || run?.id || "").trim();
  const status = lower(run?.status);
  const name = id ? `run ${id}` : "the run";
  if (!run || run.read !== true) {
    if (run?.gone === true) {
      return { dead: false, status: "", why: `the runs API has no ${name} (404) - a missing run is not evidence the old one ended` };
    }
    return { dead: false, status: "", why: `the runs API could not be read for ${name}` };
  }
  if (!status) return { dead: false, status: "", why: `the runs API answered no status for ${name}` };
  if (DEAD_RUN_STATUS.has(status)) return { dead: true, status, why: `the runs API says ${name} is ${status}` };
  return { dead: false, status, why: `the runs API says ${name} is ${status}` };
}

/**
 * WHAT THE PANEL'S OWN RECORD SAYS ABOUT ONE RUN, for the tree hold (queue row 1329).
 *
 * The job store is the liveness the BOARD draws, and the hold did not read it: an entry in the run ledger is asked
 * only of the runs API, so a run whose card reads `interrupted` with `endedAt` set kept its tree for as long as the
 * gateway answered `unknown` - the shape measured on 2026-12-20, four trees, four wasted runs, a SPAWN IN refused by
 * name twice and a requeue that changed nothing. This reads the store's own words the way every other liveness check
 * does (`lib/live-status.js`): LIVE holds, TERMINAL frees, and the third state (`unknown`, a card nobody has answered
 * for) is NEITHER - it has no verdict, so the gateway is still asked.
 *
 * `null` when there is no record at all, which is the shape the ledger exists for: absence from the store must never
 * read as free on its own.
 * @returns {null|{ended:boolean|null, status:string, endedAt:string|null, judgedBy:string, why:string}}
 */
export function storeRunVerdict(record = null) {
  if (!record) return null;
  const id = String(record.id || "").trim();
  const job = id ? `job ${id}` : "the card";
  const status = lower(record.status);
  const endedAt = String(record.endedAt || "").trim() || null;
  if (isLiveJobStatus(status)) {
    return { ended: false, status, endedAt, judgedBy: JUDGED_BY_JOB_STORE, why: `${job} reads ${status} in the job store` };
  }
  if (isUnknownJobStatus(status) || record.awaitingGateway === true) {
    return {
      ended: null,
      status: status || "unknown",
      endedAt,
      judgedBy: JUDGED_BY_JOB_STORE,
      why: `${job} reads ${status || "unknown"} in the job store - a card nobody has answered for, so the store neither holds nor frees the tree`,
    };
  }
  if (!status) {
    return { ended: null, status: "", endedAt, judgedBy: JUDGED_BY_JOB_STORE, why: `${job} carries no status in the job store, so the store has no verdict on it` };
  }
  return {
    ended: true,
    status,
    endedAt,
    judgedBy: JUDGED_BY_JOB_STORE,
    why: `${job} reads ${status} in the job store${endedAt ? ` (endedAt ${endedAt})` : ""}`,
  };
}

/**
 * HAS ANYTHING STOPPED EXECUTING THIS RUN? The question a tree HELD BY THE RUN LEDGER asks (queue row 1265), and the
 * one place it is answered.
 *
 * It is NOT `runVerdict(...).dead`, and the difference is the point. `dead` asks whether the WORK is over, and a 404
 * is not an answer to that: the gateway forgot a run it may have executed half of. This asks only whether a gateway
 * is still EXECUTING it, and a run lives in one gateway process's memory, so a 404 from the door that accepted it
 * means no process is executing it. An unreadable answer, a 5xx, or a profile the prefix no longer serves still
 * proves nothing: the entry keeps holding its tree, because silence is not evidence that a tree is free.
 *
 * TWO ANSWERS END IT BESIDE A TERMINAL STATUS (queue row 1329):
 *
 *   the job store's own record   `store` is `storeRunVerdict`'s reading of the record for this run. A TERMINAL record
 *                                frees the tree even when the gateway shrugs: the store is the liveness the board
 *                                draws, and a run whose card says interrupted is the re-attach a person does by hand.
 *   the gateway's `unknown` word the same rule `lib/jobs.js settleRestoredRun` already applies to a restored card:
 *                                the gateway declined to describe the run, so it is neither running nor finished there,
 *                                and nothing here can watch or steer it.
 *
 * A LIVE record, a live status and every unreadable answer keep the hold. `judgedBy` names the field that decided,
 * so a refusal can say it rather than leaving the reader to guess.
 * @returns {{ended:boolean, status:string, judgedBy:string, why:string}}
 */
export function runEndedForHold(run = null, { store = null } = {}) {
  const id = String(run?.runId || run?.id || "").trim();
  const name = id ? `run ${id}` : "the run";
  // THE PANEL'S OWN RECORD FIRST: a terminal card is an ended run, whatever the gateway says about it.
  if (store && store.ended === true) return { ended: true, status: store.status, judgedBy: store.judgedBy, why: store.why };
  const verdict = runVerdict(run);
  if (verdict.dead) return { ended: true, status: verdict.status, judgedBy: JUDGED_BY_RUNS_API, why: verdict.why };
  // THE GATEWAY'S OWN `unknown` WORD (queue row 1329): not a run anything here can watch or steer.
  if (run && run.read === true && lower(run.status) === "unknown") {
    return {
      ended: true,
      status: "unknown",
      judgedBy: JUDGED_BY_RUNS_API,
      why: `the runs API answered unknown for ${name} - it is neither running nor finished there, so nothing is executing it`,
    };
  }
  if (run && run.read !== true && run.gone === true) {
    return { ended: true, status: "", judgedBy: JUDGED_BY_RUNS_READ, why: `the gateway has no ${name} (404), and a run lives in one gateway process, so nothing is executing it` };
  }
  const asked = verdict.status ? JUDGED_BY_RUNS_API : JUDGED_BY_RUNS_READ;
  const storeSaid = store && store.ended === null ? `; ${store.why}` : "";
  return { ended: false, status: verdict.status, judgedBy: asked, why: `${verdict.why}${storeSaid}` };
}

/**
 * The refusal for a tree a run from the LEDGER holds: the job store has no live card for that run, and the runs API says
 * it is still executing (queue row 1265). `entry` is one record from lib/jobs/run-ledger.js, `run` is
 * `Jobs#runStateOf`'s answer about it, `store` is `storeRunVerdict`'s reading of the panel's own record for the run
 * (null when the store carries none), and `verdict` is the `runEndedForHold` answer the caller already holds.
 *
 * This is the refusal that was missing on 2026-12-18. The tree checks asked the job store and the job store had no
 * record, so the tree read free; the run was alive the whole time. The sentence therefore says WHICH SOURCE answered
 * and WHAT IT FOUND, because a reader who is told only "that tree is busy" cannot tell a stale card from a real run -
 * and since queue row 1329 it also names the FIELD that judged the run live, so the next reader does not have to
 * guess between the store's status and the gateway's.
 * @returns {{check:string, code:string, reason:string, remedy:string, source:string, found:object}|null}
 */
export function heldRunTreeRefusal({ tree = "", entry = null, run = null, store = null, verdict = null } = {}) {
  const runId = String(entry?.runId || run?.runId || "").trim();
  if (!runId) return null;
  // A POST THE PANEL NEVER SAW ANSWERED (queue row 1808): no run id exists to ask about, so it gets its own sentence
  // rather than a runs-API reading of a key the gateway has never heard of.
  if (entry?.pending === true || /^pending:/.test(runId)) return postHoldTreeRefusal({ tree, entry });
  const found = verdict || runEndedForHold({ ...(run || { runId, read: false, gone: false, status: "" }), runId }, { store });
  const where = `run ${runId}${entry.thread ? ` on thread ${entry.thread}` : ""}${entry.jobId ? ` (job ${entry.jobId})` : ""}`;
  const seen = run?.read === true
    ? found.status
      ? `the runs API says ${where} is ${found.status}`
      : `the runs API answered ${where} with no status`
    : run?.gone === true
      ? `the runs API has no record of ${where} (404)`
      : `the runs API could not be read about ${where}`;
  const storeSaid = store ? `the store's record for job ${entry.jobId || "?"} reads ${store.status || "no status"}` : "the store names no card for it";
  // THE FIELD GOES FIRST, right after the run it belongs to: a journal line clips at 500 characters, and a clause
  // appended to the end of a sentence this long is the one a reader never sees.
  const judge = found.status
    ? `judged live by the ${found.judgedBy} field: ${found.status}`
    : `no field judged it live - nothing could be read about it, so the tree stays held`;
  const branch = String(entry.branch || "").trim();
  return {
    check: CHECK_HOLD,
    code: "tree_held_by_run",
    reason: `the worktree ${treeLabel(tree)} already has a live run (${where}): ${judge}; ${storeSaid}; ${seen} - a second worker in that tree would edit the same files${branch ? `, and its branch ${branch} is where the first one is working` : ""}`,
    remedy: run?.gone === true || found.ended
      ? `the ledger entry is released on this answer, so the tree is free on the next read; if this line was just written, write it again`
      : `wait for ${where} to end, stop it at its gateway (POST /v1/runs/${runId}/stop), or name a free tree`,
    source: HOLDER_SOURCE.RUNS_API,
    judgedBy: found.judgedBy || null,
    status: found.status || null,
    found: {
      runId,
      jobId: entry.jobId || null,
      thread: entry.thread || null,
      branch: entry.branch || null,
      tree: treeLabel(tree),
      status: found.status || null,
      judgedBy: found.judgedBy || null,
      read: run?.read === true,
      gone: run?.gone === true,
      entryAt: entry.at || null,
      jobStore: store ? store.status || "no status" : "no record",
      jobStoreEndedAt: store?.endedAt || null,
    },
  };
}

/**
 * The refusal for a tree held by a POST this panel made and never saw answered (queue row 1808).
 *
 * The ledger's ordinary refusal is built on a run id and an answer about it. This one has neither: the panel wrote the
 * request, the gateway may have admitted it, and the answer never came back - which is exactly what a panel killed
 * between the two leaves behind. The sentence names the job, the thread and the minute the POST was made, and says
 * how long the hold lasts, because a reader who is told only "busy" cannot tell this from a live card they can see.
 * @returns {{check:string, code:string, reason:string, remedy:string, source:string, judgedBy:string, status:string, found:object}}
 */
export function postHoldTreeRefusal({ tree = "", entry = null } = {}) {
  const jobId = String(entry?.jobId || "").trim();
  const where = `job ${jobId || "?"}${entry?.thread ? ` on thread ${entry.thread}` : ""}`;
  const posted = String(entry?.at || "").trim();
  const minutes = Math.max(1, Math.round(POST_HOLD_MS / 60000));
  return {
    check: CHECK_HOLD,
    code: "tree_post_unanswered",
    reason: `the worktree ${treeLabel(tree)} already has a run this panel posted and never saw accepted (${where}${posted ? `, posted ${posted}` : ""}): the gateway may be executing it, so a second worker in that tree would edit the same files - judged by the post-hold field: unanswered`,
    remedy: `wait for the gateway to answer or for the ${minutes}-minute hold to lapse, stop the run at its gateway if it is there, or name a free tree`,
    source: HOLDER_SOURCE.RUNS_API,
    judgedBy: "post-hold",
    status: "posted",
    found: {
      runId: entry?.runId || null,
      jobId: jobId || null,
      thread: entry?.thread || null,
      branch: entry?.branch || null,
      tree: treeLabel(tree),
      status: "posted",
      judgedBy: "post-hold",
      entryAt: posted || null,
    },
  };
}

/**
 * The refusal a re-issue into a held tree meets, or null when it may go ahead.
 *
 * null means one of: no live card stands in the tree (nothing to ask about), or the card's run resolved DEAD
 * through the runs API. A card with no run id cannot be proved dead, so it keeps the ordinary held-tree
 * refusal (`heldTreeRefusal`, the sentence `jobs.create` always threw) rather than inventing a softer one.
 * @returns {{check:string, code:string, reason:string, remedy:string}|null}
 */
export function reissueRefusal({ tree = "", holder = null, run = null } = {}) {
  if (!holder || !holder.id) return null;
  if (!String(holder.runId || "").trim()) return heldTreeRefusal({ tree, holder });
  // The holder names the run even when the caller's read failed, so the message can name it too.
  const verdict = runVerdict(run || { runId: String(holder.runId).trim(), read: false, gone: false, status: "" });
  if (verdict.dead) return null;
  const where = holder.thread ? `job ${holder.id} on thread ${holder.thread}` : `job ${holder.id}`;
  const state = lower(holder.status) || "running";
  const runId = String(holder.runId).trim();
  const gone = run?.gone === true;
  // WHICH FIELD SAID LIVE (queue row 1329): this refusal is built on a CARD, so the store's `status` is what judged
  // it, and the sentence says so beside the run it belongs to - near the front, because a journal line clips at 500
  // characters and a clause appended to the end of a long sentence is the one a reader never sees.
  const judge = `judged live by the ${JUDGED_BY_JOB_STORE} field: ${state}`;
  const reason = `the worktree ${treeLabel(tree)} already has a live run (${where}): ${judge}; ${verdict.why} - a re-issue into the same tree needs that run DEAD`;
  const remedy = gone
    ? `settle the unknown run first (Settings > Gateway > Reset assistant, or POST /v1/runs/${runId}/resolve-unknown), then re-issue into the same tree`
    : `wait for job ${holder.id} on thread ${holder.thread || "(unknown)"} to end, steer it, or name a free tree`;
  return { check: CHECK_HOLD, code: gone ? "tree_run_unknown" : "tree_live_run", reason, remedy, judgedBy: JUDGED_BY_JOB_STORE, status: state };
}

/**
 * The paragraph the NEW agent's brief carries when it is put into a tree a previous run already worked in.
 * It is the second enforced condition of the disruption case, so it is built here rather than left to a caller
 * to remember. It never asks for a clean tree: the work it names is supposed to be there.
 */
export function priorWorkBrief({ tree = "", holder = null, run = null } = {}) {
  if (!holder || !holder.id) return "";
  const verdict = runVerdict(run);
  const where = treeLabel(tree);
  const job = `job ${holder.id}${holder.thread ? ` on thread ${holder.thread}` : ""}`;
  const ended = verdict.status ? `ended ${verdict.status} per the runs API` : "is no longer running";
  return [
    `REUSE ON A DISRUPTION: work already exists in ${where} from a previous run (${job}, ${ended}).`,
    "Read it before you overwrite anything: run `git log --oneline -20`, `git status`, and read this tree's TODO list, then continue that work rather than replacing it.",
    "Nothing here asks for a clean tree: the files and commits you find are the previous run's work and they stay.",
  ].join(" ");
}

// ---- case 2: the coder/reviewer pair --------------------------------------------------------------------------

export const REVIEW_BRANCH_PREFIX = "review/";
const SHA_RE = /^[0-9a-f]{7,40}$/i;
const REVIEW_RE = /^review\/(.+)-r(\d+)-([0-9a-f]{7,40})$/i;

/**
 * The per-round review branch name, and the anchor it records. The caller supplies the coder's branch and the
 * SHA it stands at NOW; the anchor is the commit the round reviews, so a later coder rebase cannot move it.
 * A call with no anchor is refused rather than given a name with a made-up SHA.
 * @returns {{ok:true, branch:string, anchor:string, round:number, coderBranch:string}|{ok:false, error:string}}
 */
export function reviewRoundName({ coderBranch = "", coderSha = "", round = 1 } = {}) {
  const branch = String(coderBranch || "").trim().replace(/^refs\/heads\//, "");
  const sha = String(coderSha || "").trim();
  const n = Number(round);
  if (!branch) {
    return { ok: false, error: "a review round needs the coder's branch: the per-round branch is cut from it, never from main" };
  }
  if (!SHA_RE.test(sha)) {
    return {
      ok: false,
      error: `a review round needs an anchor SHA (7 to 40 hex characters) - got ${JSON.stringify(String(coderSha ?? ""))}; the round is anchored on the commit the review branch is cut from, so a coder rebase cannot move what was reviewed`,
    };
  }
  if (!Number.isFinite(n) || n < 1) {
    return { ok: false, error: `a review round is a whole number from 1 - got ${JSON.stringify(String(round ?? ""))}` };
  }
  const slug =
    branch
      .replace(/^wtgui\//, "")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "coder";
  const at = Math.trunc(n);
  return {
    ok: true,
    branch: `${REVIEW_BRANCH_PREFIX}${slug}-r${at}-${sha.slice(0, 7).toLowerCase()}`,
    anchor: sha.toLowerCase(),
    round: at,
    coderBranch: branch,
  };
}

/** The round a branch name records, or null when it is not a per-round review branch. */
export function reviewRoundOf(branch = "") {
  const m = REVIEW_RE.exec(String(branch || "").trim().replace(/^refs\/heads\//, ""));
  if (!m) return null;
  return { round: Number(m[2]), anchor: m[3].toLowerCase(), coderSlug: m[1] };
}

/**
 * The refusal for the one shape git itself refuses: both stages on ONE branch in two worktrees. The panel can
 * read this from the names it was handed, and it is the reason the reviewer gets a review branch at all.
 */
export function sameBranchRefusal({ coderBranch = "", reviewerBranch = "", coderTree = "", reviewerTree = "" } = {}) {
  const c = String(coderBranch || "").trim();
  const r = String(reviewerBranch || "").trim();
  if (!c || !r || lower(c) !== lower(r)) return null;
  const who = clean(reviewerTree) ? `the reviewer's tree ${clean(reviewerTree)}` : "the reviewer's tree";
  const other = clean(coderTree) ? `the coder's tree ${clean(coderTree)}` : "the coder's tree";
  return {
    check: CHECK_STAGE,
    code: "stage_same_branch",
    reason: `${who} and ${other} would both stand on ${r} - git refuses two worktrees on one branch, so the reviewer cannot take the coder's branch`,
    remedy: `cut a per-round review branch from ${r} in the reviewer's tree (${REVIEW_BRANCH_PREFIX}<slug>-r<N>-<sha7>), anchored on the SHA it was cut from`,
  };
}

/**
 * Whether two board rows are the coder and reviewer of ONE stage loop, from the board's own facts: the
 * reviewer's branch is a per-round review branch, and the board already records its parent as the coder's
 * branch. Two rows that do not answer both questions are not a pair, and nothing is guessed.
 * @returns {null|{pair:false, code:string, reason:string}|{pair:true, case:string, lineage:string, round:number, anchor:string, coder:object, reviewer:object}}
 */
export function stagePair({ coder = null, reviewer = null } = {}) {
  const c = coder && (coder.branch || coder.path) ? coder : null;
  const r = reviewer && (reviewer.branch || reviewer.path) ? reviewer : null;
  if (!c || !r) return null;
  if (norm(c.path) && norm(c.path) === norm(r.path)) {
    return {
      pair: false,
      code: "stage_same_tree",
      reason: `one tree cannot be both stages: ${clean(c.path) || "that tree"} is named as the coder's tree and the reviewer's`,
    };
  }
  const round = reviewRoundOf(r.branch);
  if (!round) return null;
  const lineage = String(r.parent || "").trim();
  if (!lineage || !c.branch || lower(lineage) !== lower(c.branch)) return null;
  return {
    pair: true,
    case: REUSE_CASES.STAGE,
    lineage: c.branch,
    round: round.round,
    anchor: round.anchor,
    coder: { path: clean(c.path), branch: String(c.branch).trim() },
    reviewer: { path: clean(r.path), branch: String(r.branch).trim() },
  };
}

/** The same classification when the caller has the rows and the row in hand. */
export function stagePairFor({ row = null, rows = [] } = {}) {
  if (!row) return null;
  const coder =
    (Array.isArray(rows) ? rows : []).find(
      (r) => r && r !== row && String(r.branch || "").trim() && lower(r.branch) === lower(row.parent),
    ) || null;
  if (!coder) return null;
  return stagePair({ coder, reviewer: row });
}

/** What the board says about a pair, on the row or the card: two trees on one lineage, neither the other. */
export function stagePairNote(pair = null) {
  if (!pair?.pair) return "";
  return `this tree is the reviewer's in a stage loop with the coder's tree ${pair.coder.path} (${pair.coder.branch}): ${pair.reviewer.branch} is round ${pair.round} anchored at ${pair.anchor}, so the two trees share one lineage and neither is the other's duplicate`;
}

/** The paragraph the reviewer's brief carries, so the round is cut and anchored the way case 2 requires. */
export function stageReviewBrief(pair = null) {
  if (!pair?.pair) return "";
  return [
    "STAGE LOOP - THIS TREE IS THE REVIEWER'S.",
    `The coder works in ${pair.coder.path} on ${pair.coder.branch} and pushes that branch to the shared repo (usually a local git remote).`,
    `Do not check out ${pair.coder.branch} in this tree: git refuses two worktrees on one branch, and that is why your round gets its own.`,
    `Each round, cut a PER-ROUND REVIEW BRANCH here from the coder's branch - ${pair.reviewer.branch} is round ${pair.round} anchored at ${pair.anchor} - and commit your notes and fixups on it.`,
    `Anchor every round on the SHA you cut it from and say that SHA in your report, so a coder rebase cannot move what you reviewed.`,
  ].join(" ");
}

// ---- case 3: a landed tree cannot take an unrelated new row ----------------------------------------------------

/**
 * A tree that HOLDS NOTHING (queue row 1817): no commit of its own, nothing uncommitted, and no live run in it.
 *
 * This is the case that could not be told from a finished one. `landedTreeOf` read NO COMMITS as "finished", and the
 * cut's own reuse preference read the same row as a tree a new run may go into - so a plain `SPAWN AS <phrase> #<row>`
 * (no IN) was re-pointed INTO the empty tree by the reuse decision and then refused by the landed guard, which named
 * "write the SPAWN without IN" as the remedy for the line it had just refused. The two cases are read apart here:
 * a tree that holds COMMITS is a RE-ISSUE (legitimate while its old run is DEAD, and the worker is told to read what
 * is there), and a tree that holds nothing is no re-issue at all - the row's recorded tree is ABSENT to this cut,
 * which makes a FRESH one.
 *
 * `ahead` must be a MEASURED ZERO, never an absent count: a tree whose commits nobody counted may hold work, and a
 * fresh tree cut silently over one that holds work is the one thing this rule must never do.
 */
export function holdsNothingOf(tree = null) {
  if (!tree) return false;
  if (tree.live === true) return false;
  const raw = tree.commits !== undefined && tree.commits !== null ? tree.commits : tree.ahead;
  if (raw === null || raw === undefined || raw === "") return false;
  const ahead = Number(raw);
  const dirty = Number(tree.dirty) || 0;
  return Number.isFinite(ahead) && ahead === 0 && dirty <= 0;
}

/**
 * The board's own reading of a FINISHED tree: its branch is merged into the project's base (MERGED, ON MAIN,
 * ON BASE) or carries nothing of its own (NO COMMITS). A cheap scan that has not measured a verdict is not
 * landed, and this returns null for it rather than guessing.
 *
 * NO COMMITS IS TWO CASES (queue rows 899 and 1817). It used to mean "finished" in every case, and two shapes hid
 * behind it: a DIRTY tree a killed worker left, which is a RECOVERY the cut must reuse rather than refuse, and a
 * CLEAN tree that holds nothing at all, which is neither a recovery nor a landed branch - it is a tree with nothing
 * in it, and a row whose recorded tree is that one gets a FIRST cut. `recovery` and `empty` are how a caller tells
 * them apart; the rest of the sentence is unchanged.
 *
 * GIT IS READ BESIDE THE SCANNED ROW (queue row 952). A scanned row is the cheap read: after a panel restart it can
 * hold verdict NO COMMITS with `dirty: 0` while the tree holds seven modified files, and the check told the author to
 * cut a FRESH tree over the very work a resume should continue. `measured` is git's own answer to the same question
 * (`lib/jobs.js treeFitness`: `{read, dirty, ahead, branch}`). When it answered (`read === true`), its counts decide
 * the split and the numbers the sentence quotes; the scanned row is the fallback for a tree git cannot read.
 *
 * The `ahead` contradiction is read too: a row that says NO COMMITS while git says the branch carries commits of its
 * own is a stale row, and a tree with work of its own is not finished - it is the `heldTreeWork` note's business. A
 * MERGED/ON MAIN/ON BASE verdict is left alone whatever the measurement says, because that verdict comes from the
 * PR/merge read rather than from the commit count and must not be undone by a local ref that has not been fetched.
 */
export function landedTreeOf(row = null, { measured = null } = {}) {
  if (!row) return null;
  const read = measured && measured.read === true ? measured : null;
  const dirtied = (n) => Number(n) > 0;
  // The board spells a verdict in capitals and then repeats it in parentheses (`MERGED (3 commits)`), so the
  // decision is read from the capitals and the MESSAGE keeps the row's own spelling - a reader should not be shown
  // `MERGED (3 COMMITS)` because a message builder uppercased a word it only had to compare.
  const said = String(row.verdict || "").trim();
  const verdict = said.toUpperCase();
  // The row's own count is what the sentence quotes (a MERGED row says how much the branch CARRIED, which git's
  // current count no longer shows); git's count is read only for the NO COMMITS contradiction below.
  const ahead = Number(row.ahead);
  const measuredAhead = read ? Number(read.ahead) : NaN;
  const landed = verdict.startsWith("MERGED") || verdict === "ON MAIN" || verdict === "ON BASE";
  const noCommits = verdict === "NO COMMITS" || verdict === "NO COMMITS?";
  const dirty = read ? Number(read.dirty) || 0 : Number(row.dirty || 0) + Number(row.untracked || 0);
  const live = row.live === true;
  if (noCommits && read && Number.isFinite(measuredAhead) && measuredAhead > 0) return null;
  if (noCommits && dirtied(dirty) && !live) {
    return {
      path: clean(row.path),
      branch: String(read?.branch || row.branch || "").trim() || null,
      verdict: said || null,
      ahead: Number.isFinite(ahead) ? ahead : null,
      landed: false,
      recovery: true,
      empty: false,
      dirty,
      measured: Boolean(read),
    };
  }
  const finished = landed || noCommits;
  if (!finished) return null;
  // A TREE WITH NOTHING IN IT IS ITS OWN CASE (queue row 1817). NO COMMITS, nothing uncommitted, no live run: there is
  // no work here to re-issue and no branch whose work landed - the row's recorded tree is absent to the next cut.
  const count = Number.isFinite(measuredAhead) ? measuredAhead : ahead;
  const empty = noCommits && !landed && !live && count === 0 && !dirtied(dirty);
  return {
    path: clean(row.path),
    branch: String(read?.branch || row.branch || "").trim() || null,
    verdict: said || null,
    ahead: Number.isFinite(ahead) ? ahead : null,
    landed,
    recovery: false,
    empty,
    dirty,
    measured: Boolean(read),
  };
}

/**
 * The paragraph the pre-flight carries when the board reads NO COMMITS and git finds files (queue rows 899 and 989).
 * It is the same paragraph `resumeBrief` writes for any dirty tree, so the two paths that resume a tree cannot word
 * it two ways; the caller here has only the count, so the files are not named.
 */
export function recoveryBrief({ tree = "", dirty = 0, files = [] } = {}) {
  return resumeBrief({ tree, dirty, files });
}

/** A dirty working tree with NOTHING committed, and no live run in it, from the cut's own fitness measurement. */
export function recoveryTreeOf({ tree = "", fitness = null } = {}) {
  if (!fitness || fitness.read === false) return null;
  const ahead = Number(fitness.ahead);
  const dirty = Number(fitness.dirty) || 0;
  if (!Number.isFinite(ahead) || ahead !== 0 || dirty <= 0) return null;
  return { tree: clean(tree), dirty, brief: recoveryBrief({ tree, dirty }) };
}

/**
 * The paragraph a worker is handed when it starts in a DIRTY tree that no live run holds (queue row 989).
 *
 * This is the general case `recoveryBrief` was the first half of. The reader's direction: a dirty worktree WARNS on a
 * new worker, it does not refuse one, because starting a worker in a dirty tree is how an interrupted run's work is
 * picked up. So the brief names the files, says they are the previous run's work and that they stay, and asks for
 * the read before the overwrite. The same paragraph serves a tree with no commit of its own and one that carries
 * commits nobody has landed; only the evidence sentence differs.
 */
export function resumeBrief({ tree = "", dirty = 0, files = [], ahead = null, branch = null } = {}) {
  const count = Number(dirty) || 0;
  const listed = dirtyFileNames(files);
  const named = listed.names ? ` (${listed.names}${listed.rest > 0 ? `, and ${listed.rest} more` : ""})` : "";
  const own = Number(ahead) > 0 ? `, and its branch ${branch || "(detached)"} carries ${Number(ahead)} unlanded commit${Number(ahead) === 1 ? "" : "s"}` : " and no commit of its own";
  return [
    `WARNED AND RESUMED: the tree ${treeLabel(tree)} holds ${count} uncommitted file${count === 1 ? "" : "s"}${named}${own}, and no live run stands there.`,
    "Read what is already there before you overwrite anything: run `git log --oneline -20` (the panel may have written a `wip:` salvage commit), `git status`, and read this tree's TODO list, then continue that work rather than replacing it.",
    "Nothing here asks for a clean tree: the files and commits you find are the previous run's work and they stay.",
  ].join(" ");
}

/**
 * A DIRTY tree the next worker may be started in, from the cut's own fitness measurement (queue row 989). `null` when
 * the tree is clean, unreadable, or too far behind its base - the last of those is the one fact that still refuses
 * (`treeFitnessRefusal`), and the caller has already answered it by the time this is asked.
 *
 * `case` is what the job record keeps: `recovery` for a tree with no commit of its own (queue row 899), `resume` for
 * one that carries work of its own and files beside it. The two read the same way to the worker; the record keeps the
 * difference so a later reader can tell what shape the tree was in.
 */
export function resumeTreeOf({ tree = "", fitness = null, stale = false } = {}) {
  if (stale || !fitness || fitness.read === false) return null;
  const dirty = Number(fitness.dirty) || 0;
  if (dirty <= 0) return null;
  const ahead = Number(fitness.ahead);
  const files = Array.isArray(fitness.files) ? fitness.files : [];
  const branch = String(fitness.branch || "").trim() || null;
  return {
    case: Number.isFinite(ahead) && ahead > 0 ? "resume" : "recovery",
    tree: clean(tree),
    dirty,
    files,
    ahead: Number.isFinite(ahead) ? ahead : null,
    branch,
    brief: resumeBrief({ tree, dirty, files, ahead: Number.isFinite(ahead) ? ahead : null, branch }),
  };
}

/**
 * The cut aimed at a finished tree. A cut that carries a queue row is REFUSED (the row 313 defect); one that
 * carries none is WARNED, because a person may deliberately re-enter a tree they know, and the message has to
 * name what they are entering. Both name the tree, the branch and the verdict, and both say that the tree's
 * initiative attachment belongs to the tree, not to this run.
 *
 * THE TWO FINISHED CASES ARE WORDED APART (queue row 1817). A MERGED branch is finished because its work LANDED; a
 * tree that holds nothing is not finished at all - there is no work in it - and saying "already finished" about it is
 * what made every plain SPAWN for its row unreadable. This guard is still asked for an explicit SPAWN IN (a line that
 * NAMES the tree, which stays refused for a row, as queue row 952 settled), and its remedy now names the door that
 * performs: the plain line, which this policy no longer lets the reuse decision point at the empty tree.
 *
 * `measured` is the caller's git read of the same tree (`lib/jobs.js treeFitness`), passed through to
 * `landedTreeOf`: a scanned row can read NO COMMITS with no dirt while the tree holds seven modified files, and
 * the split must be decided on git's answer, not the row's (queue row 952).
 * @returns {{refusal:object|null, note:string}}
 */
export function landedTreeCut({ row = null, measured = null, taskId = null, mainBranch = "main", projectPath = null } = {}) {
  const tree = landedTreeOf(row, { measured });
  if (!tree) return { refusal: null, note: "" };
  // The project's own CHECKOUT is not a finished worktree to hand anywhere: it is the tree every new one is cut from,
  // it reads `ON MAIN` by definition, and "run in place" is a choice the panel has always allowed. `unfinishedTree`
  // draws the same line for the reuse recommendation, and this one must not refuse what that one offers.
  if (projectPath && norm(tree.path) === norm(projectPath)) return { refusal: null, note: "" };
  // A RECOVERY is the other half of NO COMMITS (queue row 899): dirty, nothing committed, no live run. It is not
  // finished and nothing is refused - the cut goes into the same tree, and the note is what the caller hands the
  // worker so it reads the previous run's files before overwriting them.
  if (tree.recovery) {
    return {
      refusal: null,
      note: recoveryBrief({ tree: tree.path, dirty: tree.dirty }),
      recovery: { path: tree.path, branch: tree.branch, dirty: tree.dirty },
    };
  }
  const id = Number(taskId);
  const named = Number.isFinite(id) && id > 0 ? `row #${id}` : "a new row";
  const base = String(mainBranch || "main").trim() || "main";
  const ahead = tree.ahead === null ? "" : `, ${tree.ahead} commit${tree.ahead === 1 ? "" : "s"} ahead of ${base}`;
  const where = `${tree.verdict}${tree.branch ? `, branch ${tree.branch}` : ""}${ahead}`;
  const reason = tree.empty
    ? `the tree ${tree.path || "(unnamed)"} holds nothing (${where}, and nothing uncommitted) - it is not a re-issue: a cut here would start ${named} in a tree with no work in it and inherit that tree's initiative attachment, which it never earned`
    : `the tree ${tree.path || "(unnamed)"} is already finished (${where}) - a cut here would start ${named} against a stale base and inherit that tree's initiative attachment, which it never earned`;
  // BOTH REMEDIES NAME A LINE THAT RUNS (queue row 1817). The old one told the reader to "write the SPAWN without IN"
  // for a row whose recorded tree was empty, and that exact line was then refused against the same tree, because the
  // reuse preference had re-pointed it there. A row whose tree holds nothing is `empty`: the reuse decision treats
  // that tree as absent, so the plain line cuts a FRESH tree, and this sentence says which line that is.
  const remedy = tree.empty
    ? `write the SPAWN for ${named} without IN: its recorded tree holds nothing, so the cut treats that tree as absent, makes a FRESH tree from ${base} at current HEAD and names it on the card`
    : `cut ${named} a FRESH tree from ${base} at current HEAD (write the SPAWN without IN) and leave the finished tree alone`;
  if (Number.isFinite(id) && id > 0) return { refusal: { check: CHECK_LANDED, code: "tree_landed", reason, remedy }, note: "" };
  return {
    refusal: null,
    note: `${reason}. No queue row is carried, so this is a warning rather than a refusal: the tree's initiative attachment is not this run's`,
  };
}
