// A STEER LINE ADDRESSES THE RUN, NOT THE THREAD (queue row 1332).
//
// The board could not change a live worker's course. A TO line to a thread that already has a run is refused, and the
// only other doors (a reply, a SPAWN) start a SECOND run on the same files - the failure the board exists to prevent.
// The reader's answer was to wait for the run to settle and write the correction into its queue row for the next turn.
//
// The gateway has served the capability all along: `POST /v1/runs/{run_id}/steer` behind the `run_steer` feature
// (gateway/platforms/api_server_runs.py `_handle_steer_run`), which injects guidance into the turn that is ALREADY
// running. This module is the panel's one call to it, and it takes the run id from the live job - so the line it
// carries out cannot start a second run even by accident: there is no other route in here.
//
// THE TWO ANSWERS ARE DIFFERENT AND BOTH ARE SAID OUT LOUD:
//
//   DELIVERED   the gateway took the text into the running turn. The worker reads it at its next tool boundary.
//   PENDING     the run ended first. The gateway hands the text back as `pending_steer` on the terminal event (and on
//               `GET /v1/runs/{id}`), which means it did NOT reach the worker. A row that called this a success would
//               be lying about the one thing the reader asked for, so PENDING is reported as its own outcome.
//   UNCONFIRMED the gateway accepted the POST but the run could not be read back, so delivery is not proved. This is
//               the third answer only because "accepted" is not "delivered": nothing here claims a delivery the
//               gateway did not confirm.
//
// WHAT IT NEVER DOES: it never calls a door that starts a run (no `answerThread`, no `say`, no `jobs.create`), and it
// never retries a refusal as a TO. One verb, one effect.
import { TERMINAL_RUN } from "../run-words.js";
import { isLiveJobStatus } from "../live-status.js";

/** The gateway took the text into the running turn. */
export const STEER_DELIVERED = "DELIVERED";
/** The run ended before the text reached it: the gateway holds it as `pending_steer`, and the worker never saw it. */
export const STEER_PENDING = "PENDING";
/** Accepted by the gateway, but the run could not be read back: delivery is not proved either way. */
export const STEER_UNCONFIRMED = "UNCONFIRMED";

/** The marker this module writes on a job's console, and the one the card draws its chip from. */
export const STEER_MARK = "\u21e2 steered by ";

/** The sentence every refusal of the two named cases carries: what to do instead. */
export const STEER_REMEDY = "use TO for a new run, or write to its queue row";

const clip = (value, max) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
};

/** Who sent the steer, read the way a worker reads it: the reader, or the assistant the line belongs to. */
export function steerSenderLabel(by) {
  const name = String(by ?? "").trim();
  return !name || name === "reader" ? "the reader" : name;
}

/**
 * The text posted to the run. It is an ORDINARY MESSAGE WITH THE SENDER NAMED, so the worker meets it as
 * instruction from someone rather than as a naked line that appeared in its own turn. `rowId` is named when the run
 * is carrying a queue row, because that is where a reader will look for the rest of the story.
 */
export function steerMessageText({ text = "", by = "reader", rowId = null } = {}) {
  const said = String(text ?? "").trim();
  const from = steerSenderLabel(by);
  const row = Number(rowId) > 0 ? ` (queue row #${Number(rowId)})` : "";
  return `Steer from ${from}${row}: ${said}`;
}

/** The console line that makes a steer visible on the card, and the shape `public/board/conversation.js` reads. */
export function steerMarkerText({ by = "reader", outcome = "", detail = "" } = {}) {
  const said = String(detail || "").trim();
  return `${STEER_MARK}${steerSenderLabel(by)}: ${String(outcome || "").trim()}${said ? ` - ${said}` : ""}`;
}

/** One sentence a queue row can be given, so a row never reads as if a pending steer reached the worker. */
export function steerRowNote({ outcome = "", thread = "", runId = "", by = "reader", at = null } = {}) {
  const when = at ? ` at ${new Date(at).toISOString()}` : "";
  const from = steerSenderLabel(by);
  const run = runId ? String(runId) : "the run";
  if (outcome === STEER_DELIVERED) return `steer DELIVERED${when}: ${from} steered ${run}, and the run takes the text at its next tool boundary`;
  if (outcome === STEER_PENDING) {
    return `steer PENDING${when}: ${from} sent text to ${run}, but the run ended before it was read, so it did NOT reach the worker - send a TO for a new run, or carry the text into this row by hand`;
  }
  if (outcome === STEER_UNCONFIRMED) {
    return `steer UNCONFIRMED${when}: ${from} sent text to ${run} and the gateway accepted it, but the run could not be read back, so delivery is not proved`;
  }
  return `steer ${outcome || "refused"}${when}: ${from} sent nothing to ${run} (${thread || "no thread"})`;
}

/** The refusal for a thread whose job cannot be steered, named in the line's own terms with the way out. */
export function steerRefusalText({ thread = "", status = "", why = "not-live", runId = "" } = {}) {
  const name = String(thread || "").trim() || "(no thread)";
  if (why === "no-thread") {
    return `STEER ${name}: no thread on the board answers to that name, so there is no run to steer; ${STEER_REMEDY}.`;
  }
  if (why === "no-run-id") {
    return `STEER ${name}: it is ${status || "live"} but carries no run id, so no run can be addressed; ${STEER_REMEDY}.`;
  }
  if (why === "other-thread" && runId) {
    return `STEER ${name}: no run of that thread is live, and job ${runId} holds its tree from another thread, so nothing was steered; ${STEER_REMEDY}.`;
  }
  if (why === "job-unknown") {
    return `STEER ${name}: no job on the board answers to that id, so there is no run to steer; ${STEER_REMEDY}.`;
  }
  return `STEER ${name}: it is not live (${status || "no run"}), so there is no run to steer; ${STEER_REMEDY}.`;
}

/**
 * Resolve the live job a STEER line addresses. A thread's OWN live run is the only one a line may steer: a run in the
 * same tree under another thread is a different conversation, and steering it from here would be a surprise the
 * worker cannot place.
 */
function liveJobFor({ jobs, thread = "", jobId = "" } = {}) {
  if (jobId) {
    const job = typeof jobs.get === "function" ? jobs.get(String(jobId)) : null;
    return job ? { job, why: null } : { job: null, why: "job-unknown" };
  }
  const name = String(thread || "").trim();
  const busy = typeof jobs.busyFor === "function" ? jobs.busyFor(name) : null;
  if (busy?.held && busy.where === "thread" && Array.isArray(busy.by) && busy.by.length) {
    const job = busy.by.map((b) => jobs.get(String(b.id))).find(Boolean) || null;
    if (job) return { job, why: null };
  }
  // A live run holding the same TREE from another thread: named, and never steered from here.
  if (busy?.held && busy.where === "tree" && Array.isArray(busy.by) && busy.by.length) {
    return { job: null, why: "other-thread", runId: busy.by[0].id };
  }
  const first = typeof jobs.firstOfThread === "function" ? jobs.firstOfThread(name) : null;
  if (!first) return { job: null, why: "no-thread" };
  const latest = (typeof jobs.list === "function" ? jobs.list() : [])
    .filter((j) => j && j.thread === name)
    .sort((a, b) => String(b.startedAt || "").localeCompare(String(a.startedAt || "")))[0];
  return { job: null, why: "not-live", status: String((latest && latest.status) || first.status || "") };
}

/**
 * Steer the run a live job is carrying, and report which of the gateway's two answers it gave.
 *
 * `{jobs, thread|jobId, text, by, rowId}` in; `{ok:true, outcome, runId, jobId, thread, endpoint, text}` out, or
 * `{ok:false, code, error}` with the sentence a reader can act on. `jobs.steer` is the panel's one door to
 * `POST /v1/runs/{id}/steer`, so the steerable predicate, the run id and the refusal classification are the same
 * ones the card's own Steer control uses.
 */
export async function steerLiveRun({ jobs, thread = "", jobId = "", text = "", by = "reader", rowId = null } = {}) {
  if (!jobs) return { ok: false, code: "steer-no-jobs", error: "STEER: this panel has no job store, so no run can be addressed." };
  const name = String(thread || "").trim();
  const said = String(text ?? "").trim();
  if (!said) {
    return { ok: false, code: "steer-empty", error: `STEER ${name || "(no thread)"}: the line carries no text, so nothing was sent.` };
  }
  const found = liveJobFor({ jobs, thread: name, jobId });
  if (!found.job) {
    return {
      ok: false,
      code: `steer-${found.why || "not-live"}`,
      reason: found.why || "not-live",
      thread: name || null,
      error: steerRefusalText({ thread: name, status: found.status, why: found.why || "not-live", runId: found.runId || "" }),
    };
  }
  const job = found.job;
  const at = String(job.thread || name);
  // A job named by id can be any job; a thread's is live by construction. THE TWO NAMED REFUSALS come first, in the
  // order a reader thinks in: "is that run going at all", then "does it have a run to address". A settled job with a
  // run id left on it is NOT steerable, so the live check decides before the id is looked at.
  if (!isLiveJobStatus(job.status)) {
    return {
      ok: false,
      code: "steer-not-live",
      reason: "not-live",
      thread: at,
      jobId: job.id,
      runId: job.runId || null,
      error: steerRefusalText({ thread: at, status: String(job.status || "no run"), why: "not-live" }),
    };
  }
  if (!job.runId) {
    return {
      ok: false,
      code: "steer-no-run-id",
      reason: "no-run-id",
      thread: at,
      jobId: job.id,
      error: steerRefusalText({ thread: at, status: String(job.status || ""), why: "no-run-id" }),
    };
  }
  // A job the store calls live can still be short of a turn: `starting` has not reached the gateway's running state
  // yet and `waiting` is a card parked on a person. Neither has a turn in flight to steer, and both are refused by
  // name rather than handed to a door that would answer with a status word the reader has to translate.
  if (String(job.status || "") !== "running") {
    return {
      ok: false,
      code: "steer-not-running",
      reason: "not-running",
      thread: at,
      jobId: job.id,
      runId: job.runId || null,
      error: `STEER ${at}: it is ${String(job.status || "not running")}, not a turn in flight, so there is nothing to steer; ${STEER_REMEDY}.`,
    };
  }
  const sent = steerMessageText({ text: said, by, rowId: rowId ?? job.queueRow ?? null });
  const out = await jobs.steer(job.id, sent);
  if (!out || out.ok !== true) {
    const why = String((out && (out.code || out.reason)) || "refused");
    const detail = String((out && (out.error || out.reason)) || "the gateway refused the steer");
    // A refused steer is NOT retried as a TO and NOT retried as a new run: the line did nothing, and it says so.
    return {
      ok: false,
      code: `steer-gateway-${why}`,
      reason: why,
      thread: at,
      jobId: job.id,
      runId: job.runId || null,
      gatewayStatus: (out && out.gatewayStatus) || null,
      error: `STEER ${at}: the gateway refused it (${why}): ${clip(detail, 240)} Nothing reached the run.`,
    };
  }
  // ACCEPTED IS NOT DELIVERED. Read the run once, from the same door the POST went to, and let the run's own answer
  // decide: a `pending_steer` that carries this text is the gateway saying the turn ended first.
  const probe = typeof jobs.runProbe === "function" ? await jobs.runProbe(job) : null;
  const run = probe && probe.known === true && probe.run ? probe.run : null;
  let outcome = STEER_UNCONFIRMED;
  let runStatus = null;
  if (run) {
    runStatus = String(run.status || "");
    const pending = String(run.pending_steer || "").trim();
    const held = Boolean(pending) && (pending.includes(sent) || sent.includes(pending));
    outcome = held ? STEER_PENDING : STEER_DELIVERED;
  }
  const detail =
    outcome === STEER_DELIVERED
      ? runStatus && TERMINAL_RUN.has(runStatus)
        ? `the run took it and ended ${runStatus}`
        : "the run takes it at its next tool boundary"
      : outcome === STEER_PENDING
        ? "the run ended first, so the text did NOT reach the worker - send a TO for a new run, or write it into the queue row"
        : `the gateway accepted it, but the run could not be read back (${(probe && (probe.error || (probe.status ? `HTTP ${probe.status}` : ""))) || "no answer"})`;
  // ONE VISIBLE MARKER on the job's console: it names the sender, the outcome and the run, so the card can draw a
  // chip and a reader can see a run was steered without opening the gateway.
  if (typeof jobs.push === "function") {
    jobs.push(job, { kind: "dim", text: steerMarkerText({ by, outcome, detail: `${detail} (run ${job.runId})` }) });
  }
  return {
    ok: true,
    outcome,
    delivered: outcome === STEER_DELIVERED,
    pending: outcome === STEER_PENDING,
    unconfirmed: outcome === STEER_UNCONFIRMED,
    thread: at,
    jobId: job.id,
    runId: job.runId,
    endpoint: `/v1/runs/${job.runId}/steer`,
    runStatus: runStatus || null,
    text: sent,
    note: steerRowNote({ outcome, thread: at, runId: job.runId, by, at: Date.now() }),
  };
}
