// THE STEER LINE ANSWERS WITH THREE READINGS, AND EVERY ONE OF THEM IS READ FROM THE RUN (queue rows 1332, 1346).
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
// ACCEPTED IS NOT DELIVERED, AND THE RUN'S STATUS IS NOT THE ANSWER EITHER (row 1346). The old reading took the run's
// status after the POST: still running and no `pending_steer` was called DELIVERED. Both were true for a steer the
// worker never read - accepted 1,243 ms before the run's own completion event, with no boundary in between and no
// `pending_steer` on the run (run_ab90e48a88694e06bd6f71f4be86f858, proved on branch
// wtgui/proveSteerVerbEndEndAgainstRealGateway-618f56). So the verdict is read from the run's OWN EVENT STREAM
// (`GET /v1/runs/{id}/events`), from a cursor taken before the POST:
//
//   DELIVERED   the stream shows the gateway's acceptance (`run.steered`) followed by a boundary of the model's own
//               turn - a tool completed or started, text arriving - while the run was still running. That is the one
//               thing the stream can prove: the run passed a drain point after taking the text.
//   PENDING     it was queued and never placed. Either the run is still going and has not reached a boundary since the
//               acceptance, or the run ended and handed the text back as `pending_steer` (the gateway's own word that
//               nothing read it).
//   DROPPED     the run ended after accepting the text, its stream shows no boundary where it could have been read, and
//               the gateway did not hand it back. The text exists nowhere and the sender gets it back whole, to re-send
//               as a TO - which is the case row 1346 exists for.
//   UNCONFIRMED the gateway accepted the POST but the run's stream could not be read, so delivery is not proved either
//               way. This is not a fourth delivery reading: nothing here claims a delivery the gateway did not confirm,
//               and a streamless answer must never be DELIVERED.
//
// WHAT IT NEVER DOES: it never calls a door that starts a run (no `answerThread`, no `say`, no `jobs.create`), it never
// retries a refusal as a TO, and it never retries a DROPPED steer - a lost steer is the sender's to re-send.
import { TERMINAL_RUN } from "../run-words.js";
import { isLiveJobStatus } from "../live-status.js";

/** The run's own stream shows the text placed in a turn the model was still running. */
export const STEER_DELIVERED = "DELIVERED";
/** Queued and never placed: still held for the next boundary, or handed back by a run that ended first. */
export const STEER_PENDING = "PENDING";
/** Accepted, then the run ended with no boundary and no hand-back: the text was lost, and rides back whole. */
export const STEER_DROPPED = "DROPPED";
/** Accepted by the gateway, but the run's own stream could not be read: delivery is not proved either way. */
export const STEER_UNCONFIRMED = "UNCONFIRMED";

/** The marker this module writes on a job's console, and the one the card draws its chip from. */
export const STEER_MARK = "\u21e2 steered by ";

/** The sentence every refusal of the two named cases carries: what to do instead. */
export const STEER_REMEDY = "use TO for a new run, or write to its queue row";

const clip = (value, max) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
};

// ---- the run's own stream, read once ----------------------------------------------------------------
// WHAT A BOUNDARY IS, and why this set is the whole of the proof. The stream does not echo the steer sentence:
// `run.steered` carries `accepted: true` and nothing else (gateway `_handle_steer_run`). The agent drains a steer at
// two places only - the iteration prep before a model call, and the end of a tool batch (`agent/turn_iteration_prep.py`
// and `agent/tool_executor.py`). So an event from the model's own turn AFTER the acceptance is evidence the run passed
// one of them while it was still running: a tool call, a tool result, or text arriving. `run.usage` is a readout,
// `hermes.status` is lifecycle text, `run.steered` is the acceptance restated, and an `approval.request` parks the turn
// without reaching a drain - none of them is a boundary.
const STEER_BOUNDARY = new Set(["tool.started", "tool.completed", "message.delta", "message.interim"]);
/** The events a run ends with; the stream writes one of these, then closes. */
const STEER_END = new Set(["run.completed", "run.failed", "run.cancelled", "run.interrupted"]);

// One SSE frame -> its payloads, in the shape `lib/jobs.js` frameEvent reads: `id: <seq>` plus `data:` lines, separated
// by a blank line. A comment frame (`: open`, `: keepalive`, `: stream closed`) carries no data and is not an event.
function frameOf(frame) {
  let seq = null;
  let data = "";
  for (const raw of String(frame || "").split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.startsWith("id:")) {
      const n = Number(line.slice(3).trim());
      if (Number.isInteger(n) && n >= 0) seq = n;
    } else if (line.startsWith("data:")) {
      data += (data ? "\n" : "") + line.slice(5).trim();
    }
  }
  if (!data) return null;
  let evt;
  try {
    evt = JSON.parse(data);
  } catch {
    return null; // a cut frame is not an event: the next blank line carries the rest
  }
  if (!evt || typeof evt !== "object") return null;
  if (seq !== null && !Number.isInteger(evt.seq)) evt.seq = seq;
  return evt;
}

/**
 * READ THE RUN'S OWN EVENT STREAM, ONCE, FROM THE CURSOR THE PANEL HELD BEFORE ITS POST (queue row 1346).
 *
 * It stops at the first thing that settles the question - the run's terminal event, or a boundary after the acceptance
 * - and at its budget, because this read sits inside a sender's request and a run inside a long tool call must not hold
 * that request open. It never throws: a gateway that will not stream answers `{read: false, why}`, which is a fact the
 * caller reports rather than a delivery it invents.
 *
 * `closed` (the stream ended) and `sawEnd` (a terminal event arrived) together are what make a read COMPLETE: only a
 * complete read may say the stream shows no placement.
 */
async function readRunStream({ jobs, job, cursor = -1, budgetMs = 1200 } = {}) {
  const read = { read: false, events: [], closed: false, sawEnd: false, truncated: false, why: "" };
  const door = typeof jobs.doorFor === "function" ? jobs.doorFor(job) : null;
  if (!door || !door.url) {
    read.why = "this panel has no gateway door for the run";
    return read;
  }
  const headers = { Accept: "text/event-stream" };
  if (Number.isInteger(cursor) && cursor >= 0) headers["Last-Event-ID"] = String(cursor);
  if (typeof jobs.headersFor === "function") {
    for (const [k, v] of Object.entries(jobs.headersFor(job))) if (k.toLowerCase() !== "content-type") headers[k] = v;
  }
  const budget = Math.max(50, Number(budgetMs) || 1200);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), budget);
  let accepted = false;
  try {
    const res = await fetch(`${door.url}/v1/runs/${job.runId}/events`, { headers, signal: ctrl.signal });
    if (!res || !res.ok || !res.body) {
      read.why = `the run's events route answered ${(res && res.status) || "nothing"}`;
      return read;
    }
    read.read = true;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let stop = false;
    while (!stop) {
      const { value, done } = await reader.read();
      if (done) {
        read.closed = true;
        break;
      }
      buf += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buf.indexOf("\n\n")) !== -1) {
        const evt = frameOf(buf.slice(0, cut));
        buf = buf.slice(cut + 2);
        if (!evt) continue;
        read.events.push(evt);
        if (evt.event === "replay.truncated") read.truncated = true;
        if (evt.event === "run.steered" && evt.accepted !== false) accepted = true;
        if (STEER_END.has(evt.event)) {
          read.sawEnd = true;
          stop = true;
          break;
        }
        if (accepted && STEER_BOUNDARY.has(evt.event)) {
          stop = true;
          break;
        }
      }
    }
    try {
      await reader.cancel();
    } catch {
      /* the stream was already closed */
    }
  } catch (e) {
    read.why = ctrl.signal.aborted
      ? `the run's stream did not answer within ${budget}ms`
      : String((e && e.message) || e || "the run's stream could not be read");
  } finally {
    clearTimeout(timer);
    try {
      ctrl.abort();
    } catch {
      /* already gone */
    }
  }
  return read;
}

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
export function steerRowNote({ outcome = "", thread = "", runId = "", by = "reader", at = null, handedBack = false } = {}) {
  const when = at ? ` at ${new Date(at).toISOString()}` : "";
  const from = steerSenderLabel(by);
  const run = runId ? String(runId) : "the run";
  if (outcome === STEER_DELIVERED) return `steer DELIVERED${when}: ${from} steered ${run}, and the run's own stream shows the text placed in the turn it was running`;
  if (outcome === STEER_PENDING) {
    if (handedBack) {
      return `steer PENDING${when}: ${from} sent text to ${run}, but the run ended before it was read, so it did NOT reach the worker - send a TO for a new run, or carry the text into this row by hand`;
    }
    return `steer PENDING${when}: ${from} sent text to ${run} and the gateway accepted it, but the run has not reached a boundary since, so the text is queued and has not been placed yet - check the run's console before relying on it`;
  }
  if (outcome === STEER_DROPPED) {
    return `steer DROPPED${when}: ${from} sent text to ${run}, the run ended after the gateway accepted it, and its own stream shows no boundary where it was read, so it did NOT reach the worker - the text is handed back: send a TO for a new run, or carry the text into this row by hand`;
  }
  if (outcome === STEER_UNCONFIRMED) {
    return `steer UNCONFIRMED${when}: ${from} sent text to ${run} and the gateway accepted it, but the run's own stream could not be read, so delivery is not proved`;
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
 * Steer the run a live job is carrying, and report which of the three readings the run's own record gives.
 *
 * `{jobs, thread|jobId, text, by, rowId, readMs}` in; `{ok:true, outcome, runId, jobId, thread, endpoint, text, stream}`
 * out, or `{ok:false, code, error}` with the sentence a reader can act on. `readMs` is the budget for the one read of
 * the run's own stream that decides the outcome (1200 ms by default; the read stops as soon as the stream settles it).
 * `jobs.steer` is the panel's one door to `POST /v1/runs/{id}/steer`, so the steerable predicate, the run id and the
 * refusal classification are the same ones the card's own Steer control uses.
 */
export async function steerLiveRun({ jobs, thread = "", jobId = "", text = "", by = "reader", rowId = null, readMs = 1200 } = {}) {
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
  // THE CURSOR THE PANEL HELD WHEN THE TEXT WAS POSTED. The gateway writes the acceptance to the run's stream before it
  // answers 200, and the panel's own follower can consume that frame while this call is in flight, so the read below
  // asks for everything after this point instead of trusting a cursor taken afterwards.
  const cursor = Number.isInteger(job.lastSeq) ? job.lastSeq : -1;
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
  // THREE READINGS, ALL OF THEM FROM THE RUN (queue row 1346). Accepted is not delivered, and a run's status is not the
  // answer either: `running` with no `pending_steer` was true for a steer the worker never read. So the run's own event
  // stream is read from the cursor above, and it is the stream (not the POST, not the absence of a marker) that says
  // which of the three this is.
  const stream = await readRunStream({ jobs, job, cursor, budgetMs: readMs });
  const probe = typeof jobs.runProbe === "function" ? await jobs.runProbe(job) : null;
  const run = probe && probe.known === true && probe.run ? probe.run : null;
  const runStatus = run ? String(run.status || "") : "";
  const ended = TERMINAL_RUN.has(runStatus);
  const pending = String((run && run.pending_steer) || "").trim();
  const handedBack = Boolean(pending) && (pending.includes(sent) || sent.includes(pending));
  // THE LAST ACCEPTANCE IN THE REPLAY IS THIS STEER'S: a read from a cursor of -1 replays earlier steers as well, and an
  // older `run.steered` followed by a boundary would read as a placement of THIS text. Placement is a boundary after
  // that acceptance and before the run's terminal event.
  const accAt = stream.events.findLastIndex((e) => e.event === "run.steered" && e.accepted !== false);
  const endAt = stream.events.findIndex((e) => STEER_END.has(e.event));
  const boundaryAt = accAt < 0 ? -1 : stream.events.findIndex((e, i) => i > accAt && STEER_BOUNDARY.has(e.event) && (endAt < 0 || i < endAt));
  const acceptance = accAt >= 0 ? stream.events[accAt] : null;
  const boundary = boundaryAt >= 0 ? stream.events[boundaryAt] : null;
  const placed = Boolean(boundary);
  // ONLY A COMPLETE READ MAY SAY THE STREAM SHOWS NO PLACEMENT: the stream reached its end, and the ring did not drop the
  // events the read asked for.
  const complete = Boolean(stream.read && (stream.closed || stream.sawEnd));
  let outcome = STEER_UNCONFIRMED;
  if (placed) {
    outcome = STEER_DELIVERED;
  } else if (handedBack) {
    // The gateway's own word: the turn ended and handed the text back, so nothing read it.
    outcome = STEER_PENDING;
  } else if (!stream.read || !acceptance) {
    // No stream, or a stream that does not carry this steer: nothing here proves where the text went.
    outcome = STEER_UNCONFIRMED;
  } else if (ended && complete && !stream.truncated) {
    // The run ended after accepting the text, its whole stream shows no boundary where it could have been read, and the
    // gateway did not hand it back. The text exists nowhere: this is the case the row was opened for.
    outcome = STEER_DROPPED;
  } else if (ended) {
    outcome = STEER_UNCONFIRMED;
  } else {
    // Still running with no boundary since: queued for the next one, and placed by nothing yet.
    outcome = STEER_PENDING;
  }
  const detail =
    outcome === STEER_DELIVERED
      ? `the run's own stream shows ${String(boundary.event)} after the gateway accepted it, so the turn carried the text${ended ? ` (the run ended ${runStatus} afterwards)` : ""}`
      : outcome === STEER_PENDING
        ? handedBack
          ? "the run ended first and handed the text back, so it did NOT reach the worker - send a TO for a new run, or write it into the queue row"
          : "the gateway accepted it and the run is still going with no boundary since, so the text is queued for the next one and has not been placed"
        : outcome === STEER_DROPPED
          ? `the run ended ${runStatus || "after accepting it"} and its own stream shows no boundary where the text was read, so it did NOT reach the worker and the text is handed back`
          : `delivery is not proved: ${
              !stream.read
                ? `the run's own stream could not be read (${stream.why || "no answer"})`
                : !acceptance
                  ? "the run's stream carries no acceptance for this steer"
                  : "the run ended before the stream showed the whole turn"
            }`;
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
    dropped: outcome === STEER_DROPPED,
    unconfirmed: outcome === STEER_UNCONFIRMED,
    // What the stream showed, so a caller can say why rather than repeat the word: the acceptance exists, a boundary
    // followed it, and the run ended afterwards or did not.
    placed,
    placedBy: boundary ? String(boundary.event) : null,
    ended,
    handedBack,
    thread: at,
    jobId: job.id,
    runId: job.runId,
    endpoint: `/v1/runs/${job.runId}/steer`,
    runStatus: runStatus || null,
    stream: { read: Boolean(stream.read), complete, why: stream.why || null },
    text: sent,
    note: steerRowNote({ outcome, thread: at, runId: job.runId, by, at: Date.now(), handedBack }),
  };
}
