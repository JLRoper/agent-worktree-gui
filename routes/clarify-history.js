// The header's Clarify popup and its one write, over the store in lib/clarify-history.js. This adapter owns only the
// wire shape and the ORDER the refusals are decided in; the store owns the records.
//
//   GET  /api/clarify/history?limit=50   -> { entries, items, total, attempts, outstanding, kept, cap }
//   GET  /api/clarify/history?cards=1    -> { open, unplaced, reasked, outstanding, at, rev }
//   GET  /api/clarify/history?cards=1&head=50
//                                        -> { open, unplaced, reasked, outstanding, at, rev, head, total }
//   GET  /api/clarify/history?head=50    -> { head, total, at } (the head alone: no card lists, no card pass)
//   POST /api/clarify/reask              { seq }            -> { ok, thread, job, reask, text }
//                                                              or, while the thread is turning, the queue receipt
//                                                              { ok, queued, thread, text, running, reask }
//
// `rev` on a card read is the STORE'S OWN CHANGE STAMP, one number that moves on every write. It costs a few bytes
// and it lets a reader (or a test) say whether two answers describe the same store without comparing bodies.
//
// `entries` is the store's own records (one per ASK, the shape this route answered before the popup learned to
// collapse). `items` is what the popup draws: one per QUESTION, with its attempts folded inside it and any answer in
// any attempt winning over a later card's closed word. `total` counts items, `attempts` counts the asks behind them,
// and `outstanding` is the number of items still waiting - the header button's count, read without opening the popup
// (`?limit=1` makes that read a single row).
//
// `limit` is the RENDER cap the page asks for, never a filter on the total: `total` always counts what the store holds,
// so "showing 50 of 137" cannot become a silent truncation. With no limit every kept row is returned (the store's own
// CLARIFY_HISTORY_KEEP is the only bound). The popup asks for one page (the render cap) and shows the rest on a press,
// so the read that opens it is page sized rather than the kept store: 462 KB in 0.44 s against 3,526,158 bytes in
// 2.73 s measured for the unbounded read.
//
// A PAGED read omits `unplaced` (the leftovers whose turn is gone): one object per old row makes it the whole store by
// the back door, and its feed is the console's own `?cards=1` read, which carries it in full every 4 s. `open`, the
// cards the reader can still press, and `reasked` are complete on every read, because a truncated answerable list is
// the same defect from the other side.
//
// The read is deliberately outside the state snapshot: the snapshot is polled every tick by every open page, and the
// history changes only when a prompt arrives or settles, so the popup fetches this when it opens (and on a slow tick
// while it is open) rather than making every board poll carry a growing list.
//
// ---- the RE-ASK, and the order its guards are decided in ---------------------------------------------------------
//
// A question the reader MISSED (its card timed out or went away with no answer) carries one button. Pressing it sends
// ONE message into the SAME thread the question was asked in - the reader's line and the question quoted in full from
// the STORED record, never from the popup's 400-character display line - and records that it happened. The guards are
// separate refusals with their own sentences, in this order:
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
//                                  together. This is the one-send-per-item rule. A record that is still QUEUED (the
//                                  press was taken while the thread was turning, see 6) refuses here too, as
//                                  `already_queued` - one press, one queue entry, however many times it is pressed.
//   5. the thread is still here    404 - a deleted agent (or a thread the panel no longer holds) is NAMED, never sent
//                                  into nothing. A QUEUED record whose thread has gone is released here rather than
//                                  left blocking the question for ever.
//   6. the thread is free          202 - a live run on that thread (or in its tree) is the standing two-runs-in-one-
//                                  thread failure, so the re-ask is not SENT: it is QUEUED. The answer carries the
//                                  text and the thread, records `queued: true` with the run it waits behind, and the
//                                  popup puts the text into the thread's reply queue (public/board/replies.js
//                                  `queueReply`, the same path a typed next input takes), whose existing drain starts
//                                  it when the run ends. A free thread goes on to the send, as before.
//   7. the body quotes the record  500 - `reaskQuoteCheck` before either exit: a body that lost the question's bytes
//                                  (a truncated display line, a newline folded to a space) is never sent AND never
//                                  queued.
//
// Only after all seven does the injected `sendReask` run - the composition root's own thread-send path
// (`startThreadReply`, or the assistant's route for its thread), so this module starts no turn by a second route.
// Nothing here invents a pending mechanism: the re-asked card arrives the way every card does, from the run's own
// `clarify.request` into `j.question`. A queued re-ask is not a second mechanism either - it is the reply box's
// hold, carrying the same stored quote.

import { CLARIFY_HEAD_DEFAULT, CLARIFY_HEAD_MAX, clarifyItems, collapseKey, fourDirectionsOf, readerReplies, reaskQuoteCheck, reaskText, resolveCard } from "../lib/clarify-history.js";
import { isLiveJobStatus } from "../lib/live-status.js";
import { refuseWrite } from "../lib/http/transport.js";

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

/**
 * How many rows the warm head carries, from the request. Absent (`?head` not sent) is 0 - the read is not asked for.
 * `?head` with no number, or a number that is not positive, is the page the popup draws; a number above the ceiling
 * is clamped rather than refused, because the caller is asking for "the newest rows" and a bound is this route's job.
 */
function headOf(params) {
  if (!params.has("head")) return 0;
  const raw = Math.floor(Number(params.get("head")) || 0);
  const want = raw > 0 ? raw : CLARIFY_HEAD_DEFAULT;
  return Math.max(1, Math.min(want, CLARIFY_HEAD_MAX));
}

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
    if (refuseWrite(req, res, config.token, authorised, sendJson)) {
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
    // The reply queue owns a queued re-ask after this route hands it over (`chQueueReask` puts the body into
    // `state.replyQueue` through `queueReply`). These are the only two things that can happen to that entry without a
    // turn: the reader takes it back, or the queue drains it into a run. Both are answered here, so the one-send
    // record can never go on claiming a queue that is no longer holding anything.
    const action = String(body?.action || "").trim();
    if (action === "abandon" || action === "sent") {
      const thread = String(entry.thread || "").trim();
      if (action === "abandon") {
        const wasQueued = Boolean(entry.reask && entry.reask.queued === true);
        const released = wasQueued ? store.abandonQueuedReask(entry) : entry;
        if (wasQueued) journal(`${thread || entry.key}: the queued re-ask was abandoned - the entry left the reply queue`);
        sendJson(res, 200, { ok: true, action, thread, released: wasQueued, reask: released?.reask || null });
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
    const claim = store.beginReask(entry);
    if (!claim.ok) {
      // A QUEUED re-ask whose thread has gone is released: the queue entry it stood for can never be delivered, so
      // it must not keep answering "already queued" about a session nobody can send into. With the record gone the
      // press falls through to the thread guard below and gets its plain `unknown_thread`.
      const claimedThread = String(entry.thread || "").trim();
      const stillHere = claimedThread && (typeof jobs.firstOfThread !== "function" ? false : Boolean(jobs.firstOfThread(claimedThread)));
      if (claim.queued && !stillHere) {
        store.abandonQueuedReask(entry);
        journal(`${entry.key}: queued re-ask abandoned because ${claimedThread || "its thread"} is no longer on the board`);
      } else if (claim.queued) {
        const who = (Array.isArray(claim.reask?.running) ? claim.reask.running : []).map((b) => `${b.id}${b.status ? ` ${b.status}` : ""}`).join(", ");
        sendJson(res, 409, {
          ok: false,
          already: true,
          queued: true,
          code: "already_queued",
          error: `that question's re-ask is already queued${who ? ` behind ${who}` : ""} - it sends when the running turn ends, so nothing was sent again`,
          thread: claimedThread || null,
          reask: claim.reask || null,
          running: Array.isArray(claim.reask?.running) ? claim.reask.running : [],
        });
        return true;
      } else {
        const when = claim.reask?.at ? ` ${ageOf(claim.reask.at, now())}` : "";
        sendJson(res, 409, {
          ok: false,
          already: true,
          code: "already_reasked",
          error: claim.reask
            ? `that question was already re-asked${when}${claim.reask.jobId ? ` (in turn ${claim.reask.jobId})` : ""}, so nothing was sent again`
            : String(claim.why || "a re-ask of that question is already being sent"),
          reask: claim.reask || null,
        });
        return true;
      }
    }
    // From here every exit releases the claim: nothing may leave a question looking permanently "being sent".
    const thread = String(entry.thread || "").trim();
    // ---- 5. the thread is still here ---------------------------------------------------------------------------
    if (!thread || (typeof jobs.firstOfThread !== "function" ? false : !jobs.firstOfThread(thread))) {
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
    // ---- 7 (checked before 6's two exits). the body quotes the record ------------------------------------------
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
    // ---- 6. the thread is free, or the re-ask is QUEUED behind it ---------------------------------------------
    const hold = typeof jobs.busyFor === "function" ? jobs.busyFor(thread) : { held: false };
    if (hold.held) {
      // NOT a refusal: the press is kept. The record is written now so the one-send rule holds from this moment, and
      // the page puts the text into the thread's reply queue, whose drain sends it when the run ends.
      const running = (Array.isArray(hold.by) ? hold.by : []).map((b) => ({ id: String(b?.id || ""), status: String(b?.status || "") }));
      const who = running.map((b) => `${b.id}${b.status ? ` ${b.status}` : ""}`).join(", ");
      const reask = store.finishReask(entry, {
        at: new Date(now()).toISOString(),
        by: "reader",
        jobId: null,
        thread,
        text,
        queued: true,
        running,
        where: hold.where === "tree" ? "tree" : "thread",
      });
      journal(`${thread}: re-ask QUEUED behind ${who || "a live run"}`);
      sendJson(res, 202, {
        ok: true,
        queued: true,
        thread,
        text,
        running,
        where: hold.where === "tree" ? "tree" : "thread",
        reask,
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
    // THE JOB LIST THE READ IS CHECKED AGAINST. `jobOf`/`settled` decide whether an OPEN row is still parked on a turn
    // the panel holds, and the reader's own reply turns answer a card only while it was still OPEN when they arrived
    // (`withReplyEvidence`). A turn that arrived after the row closed is not an answer to it, however near it in time.
    const jobsAll = typeof jobs.list === "function" ? jobs.list() : [];
    const replies = readerReplies(jobsAll);
    // One resolver for both surfaces: an open history row is unanswered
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
    //
    // `head=N` is THE WARM HEAD and rides the same request: the newest N rows as the light summary the popup's list
    // draws (lib/clarify-history.js `head`), so the button's count tick also keeps the rows an open paints from. It
    // is NOT the page read: no `entries`, no `attempts`, no card bodies.
    //
    // AND THE CARD LISTS ARE `cards=1`'S ANSWER, never the head's - but the TWO ARE ONE PASS (queue row 1675). They
    // used to be two: `store.cards` and `store.head` each walked the whole store, and the tick that asks for both
    // paid for both - measured on this host at 400 rows, 2.37 ms a tick against 1.56 ms for one pass; at 1000 rows,
    // 5.65 against 4.55. `store.view` is that one pass, and each half of the answer is projected from it, so the
    // tick now costs what one read costs. A read that asks for `head` alone gets the head, the item total and the
    // read's own stamp, makes no card pass, and sends no card list; a read that asks for `cards` alone gets the
    // lists it always had.
    const head = headOf(params);
    const wantsCards = Boolean(params.get("cards"));
    if (wantsCards || head) {
      const one = store.view({ count: head, replies, jobOf, settled });
      const body = {};
      if (wantsCards) {
        body.open = one.cardsOpen.map(rename);
        // THE CARDS A RUN LEFT BEHIND (queue row 1741). `open` is the cards WAITING on the reader - the list the
        // project header's chip counts and the popup's counted set - and `late` is the cards whose asking run has
        // ended: still answerable as a reply on the thread that asked, and never counted as a wait. They travel
        // apart so a surface can never advertise a dead question as if a run were stopped at it.
        body.late = (one.late || []).map(rename);
        body.unplaced = one.unplaced.map(rename);
        // The store's re-ask records: the console folds a card with one of these to a single line, and the same
        // record is what the popup's row draws. One read, both surfaces.
        body.reasked = one.reasked || [];
        body.outstanding = one.outstanding;
        body.at = one.at;
        // THE STORE'S OWN CHANGE STAMP rides beside the count: the page compares it with the one it last drew, so a
        // quiet tick that changed nothing is a repaint this read can name rather than guess at. `rev` is one number,
        // so it costs a few bytes and never a body.
        body.rev = one.rev;
      }
      if (head) {
        body.head = one.head.map(rename);
        body.total = one.total;
        // The head carries its own stamp; a read that asked for no card lists takes the stamp from the same
        // derivation rather than paying for the one it did not ask for.
        if (!wantsCards) body.at = one.at;
      }
      sendJson(res, 200, body, { etag: true, etagOmit: ["at"] });
      return true;
    }
    const out = store.items({ limit, replies, jobOf, settled });
    const entries = store.list({ limit }).entries;
    // A PAGED READ DOES NOT CARRY THE UNPLACED LEFTOVERS. `unplaced` is one object per old row whose turn is gone, over
    // or asking something else, so a 50 row page that also ships every leftover is the whole store again by the back
    // door: measured on a 400 row store, 910 KB against 97 KB for the page alone. Their feed is the console's own
    // `?cards=1` read - every 4 s, and after every job frame - which carries them in full, so the page stays a page.
    // `open` (the cards the reader can still press) and `reasked` stay complete on every read: they are small, and a
    // truncated answerable list is the defect this route must not have either.
    const whole = !(Number.isFinite(Number(limit)) && Number(limit) > 0) || out.total <= Number(limit);
    sendJson(
      res,
      200,
      {
        entries: entries.map(rename),
        items: out.items.map(rename),
        total: out.total,
        attempts: out.attempts,
        outstanding: out.outstanding,
        // The console's two lists, from this same read: the cards still answerable and the leftovers it draws with
        // their turn named. A surface that lists a card and one that draws it never read two different answers.
        open: out.open.map(rename),
        // The cards whose run ended: answerable late, never a wait. Beside `open`, never inside it (row 1741).
        late: out.late.map(rename),
        ...(whole ? { unplaced: out.unplaced.map(rename) } : {}),
        // The same store re-ask records the console's own `cards=1` read carries, so a popup press folds the turn card
        // on the same paint (the popup's read applies these).
        reasked: out.reasked || [],
        // "of the cards asked this week, how many offered four directions" - the design's measurement, counted over
        // every kept item rather than the page the popup draws.
        fourDirections: out.fourDirections,
        kept: out.kept,
        cap: out.cap,
      },
      { etag: true },
    );
    return true;
  };
}
