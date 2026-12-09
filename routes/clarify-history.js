// The header's Clarify popup and its one write, over the store in lib/clarify-history.js. This adapter owns only the
// wire shape and the ORDER the refusals are decided in; the store owns the records.
//
//   GET  /api/clarify/history?limit=50   -> { entries, items, total, attempts, outstanding, kept, cap }
//   POST /api/clarify/reask              { seq }            -> { ok, thread, job, reask, text }
//
// `entries` is the store's own records (one per ASK, the shape this route answered before the popup learned to
// collapse). `items` is what the popup draws: one per QUESTION, with its attempts folded inside it and any answer in
// any attempt winning over a later card's closed word. `total` counts items, `attempts` counts the asks behind them,
// and `outstanding` is the number of items still waiting - the header button's count, read without opening the popup
// (`?limit=1` makes that read a single row).
//
// `limit` is the RENDER cap the page asks for, never a filter on the total: `total` always counts what the store holds,
// so "showing 50 of 137" cannot become a silent truncation. With no limit every kept row is returned (the store's own
// CLARIFY_HISTORY_KEEP is the only bound).
//
// The read is deliberately outside the state snapshot: the snapshot is polled every tick by every open page, and the
// history changes only when a prompt arrives or settles, so the popup fetches this when it opens (and on a slow tick
// while it is open) rather than making every board poll carry a growing list.
//
// ---- the RE-ASK, and the order its guards are decided in ---------------------------------------------------------
//
// The reader pressed Re-ask on a question they MISSED. The guards are separate refusals with their own sentences, in
// this order:
//
//   1. the record exists           404 - the question fell off the store's cap, so there is nothing to quote.
//   2. it has a question           400 - a row from a build that kept no text cannot be quoted.
//   3. its item is still MISSED    400 - answered, still open or answered in a reply is not a miss, and the button is
//                                  not drawn on those either; the route refuses what the page never offers. One
//                                  exception is proved from the job store: an open row whose asking turn has settled
//                                  (done, failed, cancelled) is a leftover, because the card is drawn dead then. The
//                                  route records the close the settle missed and the press carries on as the MISS it is.
//                                  A LATE row (a settled turn whose question the panel can still answer as a reply)
//                                  keeps this button beside its answer controls: the two are different acts, and the
//                                  reader may prefer asking again to carrying an answer to work that has moved on.
//   4. it was not already re-asked 409 - the durable record, and the in-flight claim for two presses that arrive
//                                  together. This is the one-send-per-item rule. A record that is QUEUED (the thread
//                                  held a live run when it was pressed) is refused with `already_queued` and the run it
//                                  waits behind. One exception: a queued record whose session is no longer on the board
//                                  can never go, so it is abandoned here and the press reads as the 404 it is.
//   5. the thread is still here    404 - a deleted agent (or a thread the panel no longer holds) is NAMED, never sent
//                                  into nothing.
//   6. the body quotes the record  500 - `reaskQuoteCheck` before anything is queued or sent: a body that lost the
//                                  question's bytes (a truncated display line, a newline folded to a space) is never
//                                  queued for a later turn either.
//   7. the thread is free          202 - the send. A live run on that thread (or in its tree) is not a refusal any
//                                  more: the re-ask is QUEUED behind it (202 with `queued: true`, the full text, the
//                                  thread and the running turn), and the popup puts that text into the reply queue a
//                                  typed next message joins, so the existing drain sends it when the run ends. Nothing
//                                  is started here for that path: the queue's own acceptance does it.
//
// Only after the guards does the injected `sendReask` run - the composition root's own thread-send path
// (`startThreadReply`, or the assistant's route for its thread), so this module starts no turn by a second route.
// Nothing here invents a pending mechanism: the re-asked card arrives the way every card does, from the run's own
// `clarify.request` into `j.question`.
//
// `{ seq, action: "abandon" }` and `{ seq, action: "sent" }` are the reply queue's two write-backs about a QUEUED
// re-ask: the reader took the entry back (the record is released, the row offers the button again), or the queue
// drained it into a turn (the record stops reading as queued). Both are idempotent and answer 200.

import { clarifyItems, collapseKey, fourDirectionsOf, readerReplies, reaskQuoteCheck, reaskText, resolveCard } from "../lib/clarify-history.js";
import { isLiveJobStatus } from "../lib/live-status.js";

/** The read the popup makes, and the prefix the mount table in server.js matches on. */
export const CLARIFY_HISTORY_PATH = "/api/clarify/history";
export const CLARIFY_REASK_PATH = "/api/clarify/reask";
export const CLARIFY_PATH = "/api/clarify";

// A history row that still reads open is only a wait while a turn the panel holds is parked on that same prompt.
// `isLiveJobStatus` (lib/live-status.js) is the word on whether the asking run is over; the job store also says
// whether it is still parked on THIS question, and `resolveCard` reads both. Nothing here looks only at a status
// set, because a turn that is gone from the board entirely is over for the reader too.

const ageOf = (iso, now = Date.now()) => {
  const at = Date.parse(String(iso || ""));
  if (!Number.isFinite(at)) return "";
  const ms = Math.max(0, now - at);
  const min = 60_000;
  if (ms < min) return "moments ago";
  if (ms < 60 * min) return `${Math.max(1, Math.round(ms / min))}m ago`;
  if (ms < 24 * 60 * min) return `${Math.round(ms / (60 * min))}h ago`;
  return `${Math.round(ms / (24 * 60 * min))}d ago`;
};

export function createClarifyHistoryRoutes({
  jobs,
  nameForAssistant = null,
  sendJson,
  readBody = null,
  authorised = null,
  config = {},
  sendReask = null,
  now = () => Date.now(),
} = {}) {
  if (!jobs) throw new Error("createClarifyHistoryRoutes needs the Jobs instance");
  if (typeof sendJson !== "function") throw new Error("createClarifyHistoryRoutes needs sendJson from the server's transport");
  const nameFor = typeof nameForAssistant === "function" ? nameForAssistant : () => null;

  // One line per press for the panel's log: named by the question's own key and the turn the re-asked card will be
  // asked in, so a reader can find the send after the popup has moved on.
  const journal = (line) => {
    try {
      if (typeof jobs.onLog === "function") jobs.onLog(`clarify re-ask: ${line}`);
    } catch {
      /* a log that refuses must not fail the press it describes */
    }
  };

  async function reask(req, res) {
    if (typeof authorised !== "function" || typeof readBody !== "function" || typeof sendReask !== "function") {
      sendJson(res, 501, { error: "this build has no clarify re-ask sender wired, so nothing was sent" });
      return true;
    }
    if (!authorised(req, config.token)) {
      sendJson(res, 403, { error: "bad or missing x-panel-token" });
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const seq = Number(body?.seq);
    const store = jobs.clarifyHistory;
    if (!store) {
      sendJson(res, 404, { error: "this panel keeps no clarify history, so there is nothing to re-ask", code: "no_history" });
      return true;
    }
    // ---- 1. the record -----------------------------------------------------------------------------------------
    const all = store.list().entries;
    let entry = Number.isFinite(seq) && seq > 0 ? all.find((e) => Number(e.seq) === seq) || null : null;
    if (!entry && body?.key) entry = store.find(String(body.key));
    if (!entry) {
      sendJson(res, 404, {
        error: "that question is no longer in the clarify history, so there is nothing to quote and nothing was sent",
        code: "clarify_gone",
      });
      return true;
    }
    // ---- the queue's two write-backs about a QUEUED re-ask -----------------------------------------------------
    // The reply queue owns a queued re-ask after this route hands it over (the popup pushes it into `state.replyQueue`
    // through `queueReply`). These are the only two things that can happen to that entry without a turn: the reader
    // takes it back, or the queue drains it into a run. Both are answered here so the one-send record can never go on
    // claiming a queue that is no longer holding anything.
    const action = String(body?.action || "").trim();
    if (action === "abandon" || action === "sent") {
      const thread = String(entry.thread || "").trim();
      if (action === "abandon") {
        const released = store.abandonQueuedReask(entry);
        if (released) journal(`${thread || entry.key}: the queued re-ask was abandoned - the entry left the reply queue`);
        sendJson(res, 200, { ok: true, action, thread, released: Boolean(released), reask: released?.reask || null });
      } else {
        const sent = store.sentQueuedReask(entry, { at: new Date(now()).toISOString() });
        if (sent) journal(`${thread || entry.key}: the queued re-ask went out - a turn now carries it`);
        sendJson(res, 200, { ok: true, action, thread, sent: Boolean(sent), reask: sent || null });
      }
      return true;
    }
    // ---- 2. it has a question to quote -------------------------------------------------------------------------
    const question = String(entry.question ?? "");
    if (!question.trim()) {
      sendJson(res, 400, {
        error: "that question was stored without its text, so it cannot be quoted and nothing was sent",
        code: "no_question",
      });
      return true;
    }
    // ---- 3. it is still a MISS ---------------------------------------------------------------------------------
    const jobsAll = typeof jobs.list === "function" ? jobs.list() : [];
    const jobOf = (id) => {
      const wanted = String(id || "").trim();
      if (!wanted) return null;
      if (typeof jobs.get === "function") {
        const one = jobs.get(wanted);
        if (one) return one;
      }
      return jobsAll.find((j) => String(j?.id || "") === wanted) || null;
    };
    const settledTurn = (j) => !isLiveJobStatus(String(j?.status || ""));
    const items = clarifyItems(all, { replies: readerReplies(jobsAll) });
    const item = items.find((i) => i.group === collapseKey(entry)) || null;
    // The question is still a MISS when nothing can answer it. That is the SAME resolution the popup reads
    // (lib/clarify-history.js `resolveCard`), so a row the popup draws closed is one this route will re-ask: an open
    // row whose turn is gone, has ended, or moved on to another question is not a wait.
    const resolved = resolveCard(item || entry, { jobOf, settled: settledTurn });
    const state = String(resolved.state || item?.state || entry.status || "").trim();
    if (state === "answered") {
      sendJson(res, 400, {
        error: "that question was answered, so there is nothing to re-ask",
        code: "answered",
      });
      return true;
    }
    if (state === "replied") {
      sendJson(res, 400, {
        error: "you answered that question in a reply, so there is nothing to re-ask",
        code: "replied",
      });
      return true;
    }
    if (state === "open" && !resolved.late) {
      sendJson(res, 400, {
        error: "that question is still waiting on the card, so there is nothing to re-ask",
        code: "open",
      });
      return true;
    }
    {
      // Every open attempt belongs to a turn that cannot answer it: gone from the board, settled, or already
      // asking a different question. Record the close each row should have received, with the word the popup
      // draws, then let this press carry on as the MISS it is.
      const waiting = (Array.isArray(item?.attempts) ? item.attempts : []).filter(
        (a) => String(a?.status || "").trim() === "open",
      );
      if (waiting.length) {
        const at = new Date(now()).toISOString();
        const why = String(resolved.cardWhy || resolved.closedWhy || "the turn ended");
        for (const a of waiting) store.closed(a.key, { why, at });
        journal(`${entry.key}: ${waiting.length} stale open row(s) closed because ${why}`);
      }
    }
    // ---- 4. one send per item ----------------------------------------------------------------------------------
    // The thread is resolved BEFORE the one-send refusal, because a QUEUED record has to be judged against it: a queue
    // entry that names a session the board no longer holds can never go, and telling the reader "already queued"
    // about it would be a promise nothing can keep.
    const thread = String(entry.thread || "").trim();
    const threadHere = () => Boolean(thread) && (typeof jobs.firstOfThread !== "function" ? true : Boolean(jobs.firstOfThread(thread)));
    let claim = store.beginReask(entry);
    if (!claim.ok && claim.queued && !threadHere()) {
      store.abandonQueuedReask(entry);
      journal(`${thread || entry.key}: the queued re-ask was abandoned - the session is no longer on the board`);
      claim = store.beginReask(entry);
    }
    if (!claim.ok) {
      const when = claim.reask?.at ? ` ${ageOf(claim.reask.at, now())}` : "";
      const queued = claim.queued === true;
      const behind = claim.reask?.waitingOn ? ` behind turn ${claim.reask.waitingOn}` : "";
      sendJson(res, 409, {
        ok: false,
        already: true,
        code: claim.code || (queued ? "already_queued" : "already_reasked"),
        queued,
        error: queued
          ? `that question is already queued${behind}${when ? ` (queued${when})` : ""}, so it was not queued again`
          : claim.reask
            ? `that question was already re-asked${when}${claim.reask.jobId ? ` (in turn ${claim.reask.jobId})` : ""}, so nothing was sent again`
            : String(claim.why || "a re-ask of that question is already being sent"),
        reask: claim.reask || null,
      });
      return true;
    }
    // From here every exit releases the claim: nothing may leave a question looking permanently "being sent".
    // ---- 5. the thread is still here ---------------------------------------------------------------------------
    if (!threadHere()) {
      store.abandonReask(entry);
      sendJson(res, 404, {
        error: thread
          ? `the session that asked "${thread}" is no longer on this board, so the re-ask was not sent`
          : "that question names no thread, so there is no session to send the re-ask to",
        code: "unknown_thread",
        thread: thread || null,
      });
      return true;
    }
    // ---- 6. the body quotes the record -------------------------------------------------------------------------
    // Before the busy branch: a body that lost the question is never QUEUED for a later turn either.
    const text = reaskText(entry);
    const quote = reaskQuoteCheck(entry, text);
    if (!text || !quote.ok) {
      store.abandonReask(entry);
      sendJson(res, 500, {
        error: `the re-ask body did not carry the stored question${quote.missing.length ? ` (missing ${quote.missing.join(", ")})` : ""}, so nothing was sent`,
        code: "quote_lost",
      });
      return true;
    }
    // ---- 7. the thread is free, or the re-ask QUEUES behind the turn that holds it -----------------------------
    // A live run is not a refusal any more. The answer carries the FULL body and the thread, exactly as an accepted
    // send does, plus the run the message waits behind: the popup puts that body into `state.replyQueue` through the
    // same `queueReply` a typed next message uses, and the queue's own drain starts the turn when this one ends.
    const hold = typeof jobs.busyFor === "function" ? jobs.busyFor(thread) : { held: false };
    if (hold.held) {
      const running = (Array.isArray(hold.by) ? hold.by : [])
        .filter((b) => b && String(b.id || "").trim())
        .map((b) => ({ id: String(b.id).trim(), status: String(b.status || "").trim() }));
      const reask = store.queueReask(entry, { at: new Date(now()).toISOString(), thread, text, running });
      const turn = running[0]?.id || null;
      const who = running.map((b) => `${b.id} ${b.status}`).join(", ");
      journal(`${thread}: re-ask queued behind turn ${turn || "?"} - it goes out when that run ends`);
      sendJson(res, 202, {
        ok: true,
        queued: true,
        code: "queued",
        thread,
        text,
        turn,
        running,
        reask,
        error: `${hold.where === "tree" ? `the worktree of ${thread}` : thread} already has a live run${who ? ` (${who})` : ""}; the re-ask is queued and will be sent when that turn ends`,
      });
      return true;
    }
    // ---- the send ----------------------------------------------------------------------------------------------
    let out;
    try {
      out = await sendReask({ entry, text, thread });
    } catch (e) {
      out = { ok: false, error: String((e && e.message) || e), code: (e && e.code) || null };
    }
    if (!out || out.ok !== true) {
      store.abandonReask(entry);
      const code = String(out?.code || "");
      const status =
        Number(out?.status) >= 400
          ? Number(out.status)
          : ["thread_busy", "tree_busy", "tree_released"].includes(code)
            ? 409
            : code === "unknown_thread"
              ? 404
              : 502;
      sendJson(res, status, {
        ok: false,
        code: code || null,
        thread,
        error: String(out?.error || "the panel could not send the re-ask"),
      });
      return true;
    }
    const reask = store.finishReask(entry, {
      at: out.at || null,
      by: "reader",
      jobId: out.job?.id || null,
      thread,
      text,
    });
    journal(`${thread}: re-asked "${String(question).slice(0, 80).replace(/\s+/g, " ")}" in turn ${out.job?.id || "?"}`);
    sendJson(res, 202, { ok: true, thread, job: out.job || null, reask, text });
    return true;
  }

  return async function clarifyHistoryRoutes(req, res, route, url) {
    if (route === CLARIFY_REASK_PATH) {
      if (req.method !== "POST") {
        sendJson(res, 405, { error: "only POST" });
        return true;
      }
      return reask(req, res);
    }
    if (route !== CLARIFY_HISTORY_PATH) return false;
    if (req.method !== "GET") {
      sendJson(res, 405, { error: "only GET" });
      return true;
    }
    const store = jobs.clarifyHistory;
    if (!store) {
      sendJson(res, 200, { entries: [], items: [], total: 0, attempts: 0, outstanding: 0, fourDirections: fourDirectionsOf([]), kept: 0, cap: 0 });
      return true;
    }
    const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;
    const raw = Number(params.get("limit"));
    const limit = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : null;
    // The reader's own replies are evidence that a card which closed unanswered was in fact answered in the reply box.
    // They come from the JOB store, because that is where a reply turn is recorded.
    const jobsAll = typeof jobs.list === "function" ? jobs.list() : [];
    const replies = readerReplies(jobsAll);
    // THE JOB LIST THE READ IS CHECKED AGAINST. One resolver for both surfaces: an open history row is unanswered
    // only while a turn the panel holds is parked on that same prompt. A row whose turn is gone, over, or asking
    // something else is a leftover and reads closed with the reason, so the popup never offers a card nobody can
    // answer and the header's count never promises one.
    const jobOf = (id) => {
      const wanted = String(id || "").trim();
      if (!wanted) return null;
      if (typeof jobs.get === "function") {
        const one = jobs.get(wanted);
        if (one) return one;
      }
      return jobsAll.find((j) => String(j?.id || "") === wanted) || null;
    };
    const settled = (j) => !isLiveJobStatus(String(j?.status || ""));
    // An assistant renamed since the ask shows its CURRENT name; the stored one is the fallback for a deleted one.
    const rename = (row) => {
      const live = row.assistantId ? nameFor(row.assistantId) : null;
      return live && live !== row.assistantName ? { ...row, assistantName: String(live) } : row;
    };
    // `cards=1`: the console's own read, kept fresh on a tick while the popup is closed. Two short lists from the
    // same derivation the popup draws, so a card in one is a card in the other.
    if (params.get("cards")) {
      const cards = store.cards({ replies, jobOf, settled });
      sendJson(res, 200, {
        open: cards.open.map(rename),
        unplaced: cards.unplaced.map(rename),
        outstanding: cards.outstanding,
        at: cards.at,
      });
      return true;
    }
    const out = store.items({ limit, replies, jobOf, settled });
    const entries = store.list({ limit }).entries;
    sendJson(res, 200, {
      entries: entries.map(rename),
      items: out.items.map(rename),
      total: out.total,
      attempts: out.attempts,
      outstanding: out.outstanding,
      // The console's two lists, from this same read: the cards still answerable and the leftovers it draws with
      // their turn named. A surface that lists a card and one that draws it never read two different answers.
      open: out.open.map(rename),
      unplaced: out.unplaced.map(rename),
      // "of the cards asked this week, how many offered four directions" - the design's measurement, counted over
      // every kept item rather than the page the popup draws.
      fourDirections: out.fourDirections,
      kept: out.kept,
      cap: out.cap,
    });
    return true;
  };
}
