// The CLARIFY HISTORY: every question the panel has asked the reader, kept after it settles.
//
// The job record holds ONE question and only while it is open: `clarify.settled`, a stop or the turn's own end
// nulls `j.question` and leaves `questionDone` as one line with no question text, no choices and no tree. So a
// popup that listed "every clarify question this panel has asked" from the live job store would forget a question
// the moment it was answered, and a restart would empty the list completely. This is the durable record instead.
//
// THE SHAPE OF A RECORD, and why each field is here:
//
//   seq          the identity the page sends back on a click, and the order. One number per ask, never reused.
//   key          the question's own key from lib/jobs.js (`clarify:<job>:<prompt id>`): a re-ask of the same prompt
//                updates THIS record in place, so the list cannot grow a second row for one question.
//   jobId        the turn that asked. The page reveals it with wtTurnFold.reveal, so a question from an hour ago
//                lands the reader on the turn it was asked in rather than only on the agent.
//   thread       the agent that asked; agent/tree/assistant are the three names a row carries.
//   status       open | answered | closed. "closed" is the honest third state: no answer exists because the card was
//                cancelled, timed out or withdrawn, and it must not be greyed as though it had been answered.
//   askedAt      when the prompt reached the panel. The row's age and the "cancelled after 16m" span count from here.
//   answer       what the reader actually chose, written by Jobs.noteAnswered (or the reply path) at the moment the
//                gateway accepted it, never inferred later from a repaint.
//   answeredBy   who answered. "reader" through the panel; the reply path names the surface it came through.
//   answeredAt   when. Stamped beside the answer, from the same call that closed the box.
//   via          how the answer reached the panel. "reply" is the one value the page draws differently: the panel
//                delivered the answer as a turn on the asking thread.
//   reply        THE REPLY TURN that answer landed on, when it landed as one: `{jobId, thread, at, text}`, written by
//                Assistant.noteAnswerByReply and by nothing else. It is what lets a row say "answered in a reply" and
//                open a REAL turn. NOTHING IS PAIRED FROM THE JOB LIST: a later turn on the thread - a queued message
//                delivered after a restart, a new question about another row - is never evidence about a parked card.
//                An inferred answer is not an answer, so a card that closed unanswered stays closed unanswered however
//                many turns its thread has.
//   closedWhy    for a closed row, why: cancelled, timed out, closed unanswered, the turn ended. The row says it.
//   reask        the READER's own re-ask of a question they missed: `{ at, by, jobId, thread, sha256, chars }`, written
//                the moment the panel accepted the send and not before. It is the item's one-send record: a second
//                press finds it and sends nothing, and it names the turn the re-asked card will be asked in.
//
// THE FILE is `clarify-history.json` beside `jobs.json` (lib/paths.js owns that spelling), never inside a checkout:
// it is state, not source. One Node process writes it, so the store is its own lock, and every write goes through a
// temp file + rename so a reader never sees half a list.
//
// A CAP IS THE ONLY BOUND. `CLARIFY_HISTORY_KEEP` rows are kept, newest first, and the oldest are forgotten on write.
// The page's own render cap (50 of the kept rows, with an honest "showing 50 of N") is a separate thing: this file
// only bounds the store, it never silent-truncates a total it reports.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
// Whether a turn is still live, from the one module that owns that word (lib/live-status.js). `reconcile` closes a
// stale open row with the word the page draws, and the page's own gate for a dead card is this same predicate.
import { isLiveJobStatus, owesLivenessAnswer } from "./live-status.js";
// The shape verdict (lib/clarify-shape.js) is stored, not re-derived: the choices a record keeps are the labels the
// card drew, and a future vocabulary change must not silently relabel a card the reader already saw. `normalizeShape`
// reads back what was written, or null when the build that asked kept no verdict.
import { normalizeShape } from "./clarify-shape.js";
// What a LATE answer must carry (lib/clarify-answer.js): the digest is stored with the question, normalized to the
// same bounded shape the job writes, so a record read back from disk cannot grow an unbounded field.
import { normalizeResumeContext } from "./clarify-answer.js";

export const CLARIFY_HISTORY_VERSION = 1;
export const CLARIFY_HISTORY_KEEP = 400;
export const CLARIFY_HISTORY_STATES = ["open", "answered", "closed"];

const nowIso = (ms = Date.now()) => new Date(ms).toISOString();
const oneLine = (s, n = 400) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const isoOrNull = (v) => {
  const t = String(v || "").trim();
  if (!t) return null;
  const at = Date.parse(t);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
};

// The word a closed row says. Kept to the ones the reader can act on, because the gateway does not tell the panel
// which of them happened: a deadline that passed is a timeout, a stopped run is a cancellation, a turn that ended
// took the waiter with it, a question that was never drawn on the card was never asked of the reader at all, and
// anything else was closed somewhere the panel cannot see.
//
// "expired" IS THE CARD'S OWN CAP, and it is the one close the panel decides from the record alone (queue row 1741):
// the window the card was asked with has passed and nobody answered, so the question is over and the row can say WHEN
// it ran out. "timed out" stays for the same ending written by an older build (and for the gateway giving up on its
// own waiter); both read as a passed deadline in the popup, and a row written today says "expired".
//
// "unasked" IS NOT "closed unanswered". A question the run moved past before the card drew it never offered the
// reader a press, and calling that unanswered tells him he ignored something he never saw. It is the word for a
// question the panel holds a row for and never showed (see `unshown` below).
export const CLOSED_WHYS = ["cancelled", "timed out", "closed unanswered", "the turn ended", "unasked", "expired"];

// ---- the READER's re-ask: the one text a missed question is sent back with -------------------------------------
//
// The popup draws a question through `oneLine(question, 400)` (public/core/clarify-history.js `questionLine`, and the
// store's own collapseKey), so a quote built from the RENDERED line is a mutilated question: cut at 400 characters and
// with every newline collapsed to a space. A re-ask that quoted that would silently ask the agent to re-ask something
// the reader never saw. So the text is built from the STORED record (`entry.question`, `entry.choices`), and
// `reaskQuoteCheck` is the guard that refuses to send a body which does not carry the original byte for byte.
//
// The question sits inside a fenced block, NOT prefixed per line: a per-line quote marker would break the byte-for-byte
// containment this whole feature is judged on. The fence is one backtick longer than the longest run inside the
// question, so a question that itself carries a fence cannot close the block early.
export const REASK_LINE = "Can you please re-ask this clarify question if it is still valid?";

const fenceFor = (text) => {
  const runs = String(text ?? "").match(/`+/g) || [];
  const longest = runs.reduce((n, r) => Math.max(n, r.length), 0);
  return "`".repeat(Math.max(3, longest + 1));
};

/**
 * The whole body of a re-ask: the line the reader's button stands for, then the question VERBATIM, then the choices it
 * carried. Empty when the record holds no question (a row from an old build may), which the caller refuses.
 */
export function reaskText(rec = {}) {
  const question = String(rec.question ?? "");
  if (!question.trim()) return "";
  const fence = fenceFor(question);
  const lines = [REASK_LINE, "", fence, question, fence];
  const choices = (Array.isArray(rec.choices) ? rec.choices : []).map((c) => String(c)).filter((c) => c.trim());
  if (choices.length) {
    lines.push("", rec.multiSelect ? "Choices (choose any):" : "Choices:", ...choices.map((c) => `- ${c}`));
  }
  return lines.join("\n");
}

/** What the sent body must contain to be a quote at all: the question's own bytes, every choice, the reader's line. */
export function reaskQuoteCheck(rec = {}, text = "") {
  const body = String(text ?? "");
  const question = String(rec.question ?? "");
  const missing = [];
  if (!question.trim()) missing.push("the question");
  else if (!body.includes(question)) missing.push("the question, byte for byte");
  if (!body.includes(REASK_LINE)) missing.push("the re-ask line");
  for (const c of Array.isArray(rec.choices) ? rec.choices : []) {
    const said = String(c);
    if (said.trim() && !body.includes(said)) missing.push(`the choice ${JSON.stringify(said)}`);
  }
  return { ok: missing.length === 0, missing };
}

/** The digest the record keeps, so what was sent is provable later without storing the question a second time. */
export function reaskDigest(text = "") {
  return createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");
}

// ---- the ITEMS the popup draws: one per question, however many times it was asked ---------------------------------
//
// A list built from the store's records alone shows every ATTEMPT as its own row, so a question that was asked, closed
// and then asked again arrives as two rows: one ANSWERED and one "closed unanswered". That reads as though the reader
// ignored a question they actually answered, which makes the whole list untrustworthy. The popup therefore draws ITEMS:
// the attempts of one question, collapsed by the question's own words and the agent that asked them.
//
// The rules, in the order they decide a row:
//
//   answered  ANY attempt carries an answer. That wins over every closed word, including an attempt whose own card was
//             cancelled or timed out: the reader did answer, and no later card's outcome can take that back.
//   open      no attempt has an answer and one is still waiting.
//   replied   no attempt has an answer, and either the store holds the PANEL'S OWN RECORD of the reply turn an answer
//             landed on (`reply`, written by Assistant.noteAnswerByReply), or a READER'S OWN REPLY turn arrived WHILE
//             THE CARD WAS STILL OPEN - after the ask, before the row closed, and before the next question on that
//             thread. That second half is the prose answer: the reader answered on the thread instead of pressing the
//             card. A turn that arrived AFTER the close is never an answer, so a queued message delivered when the card
//             was already gone leaves it closed with its own word. An ANSWERED row whose answer came in a reply stays
//             "answered" and draws the same words from its `via`.
//   closed    nothing above: the card really did go unanswered and says its own word ("cancelled", "timed out",
//             "closed unanswered", "the turn ended"). It stays that way however many turns its thread has.
export const CLARIFY_ITEM_STATES = ["open", "answered", "replied", "closed"];

/** Two attempts of ONE question share this key: the question's own words and the agent that asked it. */
export function collapseKey(entry = {}) {
  const q = oneLine(entry.question, 400).toLowerCase();
  if (!q) return `seq:${Number(entry.seq) || 0}`;
  const who = oneLine(entry.agent || entry.thread, 120).toLowerCase() || "an agent";
  return `${who}\u0000${q}`;
}

const timeOf = (v) => {
  const t = Date.parse(String(v ?? ""));
  return Number.isFinite(t) ? t : 0;
};

/**
 * One item per question. `attempts` is newest first and carries every ask with its own timestamps, so the popup can
 * fold them behind the row; the item itself is the newest attempt's fields with the state resolved across all of them.
 */
export function collapseItems(entries = []) {
  const groups = new Map();
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== "object") continue;
    const k = collapseKey(e);
    const list = groups.get(k);
    if (list) list.push(e);
    else groups.set(k, [e]);
  }
  const items = [];
  for (const [group, list] of groups) {
    const attempts = list
      .slice()
      .sort((a, b) => Number(b.seq || 0) - Number(a.seq || 0) || timeOf(b.askedAt) - timeOf(a.askedAt));
    const newest = attempts[0];
    const answering =
      attempts.find((a) => String(a.status) === "answered" && String(a.answer ?? "").trim()) ||
      attempts.find((a) => String(a.status) === "answered") ||
      null;
    const waiting = attempts.find((a) => String(a.status) === "open") || null;
    const askedTimes = attempts.map((a) => timeOf(a.askedAt)).filter(Boolean);
    const firstAsked = askedTimes.length ? Math.min(...askedTimes) : 0;
    const item = {
      ...newest,
      group,
      attempts,
      attemptCount: attempts.length,
      // The item's AGE counts from the first ask: "asked 2h ago" is the question's age, not its latest retry's. Each
      // attempt's own time is in `attempts` and the fold prints it.
      firstAskedAt: firstAsked ? nowIso(firstAsked) : newest.askedAt || null,
      askedAt: firstAsked ? nowIso(firstAsked) : newest.askedAt || null,
      state: "closed",
      // The reader's own re-ask of this question, from ANY attempt (newest record wins). A question asked, missed and
      // re-asked is ONE item, and the record has to travel with the item or a collapsed group would offer the button
      // again the moment a new attempt arrived - which is exactly the second send this record exists to stop.
      reask: attempts.find((a) => a && a.reask && typeof a.reask === "object")?.reask || null,
    };
    if (answering) {
      item.state = "answered";
      item.status = "answered";
      item.answer = String(answering.answer ?? "");
      item.answeredBy = String(answering.answeredBy || "reader");
      item.answeredAt = answering.answeredAt || null;
      item.via = String(answering.via || "");
      item.closedWhy = "";
      item.closedAt = answering.answeredAt || null;
    } else if (waiting) {
      item.state = "open";
      item.status = "open";
      item.answer = "";
      item.answeredBy = "";
      item.answeredAt = null;
      item.closedWhy = "";
      item.closedAt = null;
    } else {
      item.state = "closed";
      item.status = "closed";
      item.answer = "";
      item.answeredBy = "";
      item.answeredAt = null;
      item.closedWhy = String(newest.closedWhy || "closed unanswered");
      item.closedAt = newest.closedAt || null;
      // The closed line counts from the attempt that closed, never from the item's first ask: a question asked twice
      // and cancelled the second time waited for the second card, and "cancelled after 7m" must say that.
      item.closedAskedAt = newest.askedAt || null;
    }
    items.push(item);
  }
  return items.sort(
    (a, b) => Number(b.seq || 0) - Number(a.seq || 0) || timeOf(b.askedAt) - timeOf(a.askedAt),
  );
}

// ---- WHICH OPEN CARD CAN STILL BE ANSWERED, and which one is a leftover ---------------------------------------
//
// THE ROW THIS EXISTS FOR. The popup lists the persisted clarify store; the console draws the job records. A card
// can be open in the store while no turn holds it: the turn that asked was trimmed by a restart and never restored,
// a run raised two prompts and the job keeps only the last, or a settle left the record where the page draws
// nothing. The reader then sees an UNANSWERED card he cannot answer anywhere. These three words are what a leftover
// says instead, and they are the same words the popup, the console and the re-ask read.
export const CARD_LEFT_GONE = "the turn is gone from this board";
export const CARD_LEFT_ENDED = "the turn ended";
export const CARD_LEFT_MOVED = "the turn moved past this question";
// A question that was never ON the card. It is the one leftover the reader is not answerable for: the run asked
// it, the panel holds its row with its own ask and deadline, and it was never drawn (see `unshown` in
// `clarifyHistoryEntry`). "the turn moved past this question" is the WRONG word there - it says the reader had a
// card and did not press it, which is exactly the misreport 2026-12-14 produced for the second question of a
// two-question call.
export const CARD_LEFT_UNASKED = "unasked";

// THE CARD'S CAP, AND THE MOMENT IT PASSES (queue row 1741). A question is asked with a window - the gateway's own
// wait - and the record has carried that window since the ask (`deadline`, and `timeoutSeconds` beside it). What the
// record never carried was the moment the window CLOSED: a card past its cap read exactly like one inside it, so no
// surface could say "expired" and no sweep had a stamp to compare. Measured on this board 2026-12-31: two open rows
// whose asking runs had both ended and landed still advertised themselves as waiting, every entry carrying a
// `deadline` and a null everything-else.
//
// `capOf` is the ONE place the window is read. A row from a build that kept the seconds but not the deadline gets the
// same moment from the ask plus its own window, so an old record is not thrown away as uncapped.
export function capOf(entry = {}) {
  const due = Number(entry?.deadline);
  if (Number.isFinite(due) && due > 0) return due;
  const asked = timeOf(entry?.askedAt);
  const seconds = Number(entry?.timeoutSeconds);
  return asked && Number.isFinite(seconds) && seconds > 0 ? asked + seconds * 1000 : null;
}

/**
 * When this card's cap PASSED, or null while it is inside its window (or has none). The moment returned is the cap
 * itself, not the instant somebody noticed: an expired question is stamped with the deadline it missed, so the record
 * says when the reader's chance ran out rather than when a sweep happened to look.
 */
export function expiredAtFor(entry = {}, { at = Date.now() } = {}) {
  const cap = capOf(entry);
  if (!cap) return null;
  const when = Number.isFinite(Number(at)) ? Number(at) : Date.now();
  return when >= cap ? cap : null;
}


// The run statuses that are the READER's own stop. An answer never restarts one of those (lib/clarify-answer.js
// `answerDelivery` refuses them), so a row whose job carries one is not answerable late either.
const STOPPED_JOB_STATUS = new Set(["cancelled", "canceled", "stopped", "killed"]);

/**
 * Is this open item still parked on a turn the panel holds? `jobOf(id)` reads the job store and `settled(job)` says
 * whether that job's run is over. With no `jobOf` the answer is "yes, unanswered" - a caller that does not hold the
 * job list (a store-only test, a tool) must not have its rows quietly closed.
 *
 * ONE MATCH IS ENOUGH. A re-asked question has several attempts across several jobs; the newest open attempt whose
 * job is still parked on the same key is the card the reader can answer. Any other open attempt on the item is a
 * leftover, but the item itself stays open while one live attempt exists.
 */
export function resolveCard(item = {}, { jobOf = null, settled = null, at = Date.now() } = {}) {
  const state = String(item.state || item.status || "").trim();
  // An answer is an answer: only a row nobody answered is decided here.
  if (state === "answered" || state === "replied") return item;
  // THE CAP PASSED, SO THE QUESTION IS OVER - whatever the run is doing. This is decided BEFORE the job store is
  // asked, because a window does not depend on a turn the panel still holds: the reader's chance ran out, and a card
  // past it must neither be counted nor offered again ("expired", never "open"). It is checked only on a row the
  // store still holds OPEN: a closed row keeps the word it was closed with, so a cancellation is never re-labelled
  // by a deadline it happened to outlive.
  if (state === "open") {
    const expiredAt = expiredAtFor(item, { at });
    if (expiredAt) {
      return {
        ...item,
        state: "closed",
        status: "closed",
        answer: "",
        answeredBy: "",
        answeredAt: null,
        closedWhy: "expired",
        // The cap's own moment, both as the close and as the row's own field: an expired card says WHEN the window
        // closed, so the popup and the record agree on the instant and neither has to count a span nobody measured.
        closedAt: item.closedAt || nowIso(expiredAt),
        expiredAt: nowIso(expiredAt),
        closedAskedAt: item.closedAskedAt || item.askedAt || null,
        expired: true,
        leftover: false,
        answerable: false,
        late: false,
        pending: false,
        waiting: false,
        cardWhy: "expired",
      };
    }
  }
  if (typeof jobOf !== "function") return item;
  const attempts = (Array.isArray(item.attempts) ? item.attempts : [item])
    .filter((a) => a && typeof a === "object")
    // Newest first: the newest attempt that names a question the panel still holds decides the row.
    .sort((a, b) => (Number(b.seq) || 0) - (Number(a.seq) || 0));
  const over = (j) => (typeof settled === "function" ? Boolean(settled(j)) : false);
  let sawJob = false;
  let ended = false;
  let moved = false;
  for (const a of attempts) {
    const j = jobOf(String(a.jobId || ""));
    if (!j) continue;
    sawJob = true;
    const key = String(a.key || "").trim();
    const parked = j.question && typeof j.question === "object" ? j.question : null;
    const done = j.questionDone && typeof j.questionDone === "object" ? j.questionDone : null;
    if (!over(j)) {
      // A CLOSED ROW IS CLOSED, HOWEVER LIVE THE RUN IS (queue row 1741). The store closed it - at its cap, at a
      // settle, or by the reader - so the question's chance is over, and a run still parked on the same key does not
      // reopen it: the cap case is the one that matters, because the run outlives its own window and this loop used
      // to read that parked run as "waiting on the reader", putting an expired card back on the chip. The console's
      // own box on that turn is drawn from the JOB record and still answers, so nothing is stranded by leaving the
      // history row closed.
      if (state !== "open") return item;
      if (parked && key && String(parked.key || "") === key) {
        // Parked on this card: the reader can answer it, so it IS unanswered - and it is the only state that is
        // WAITING in the sense the project chip counts (row 1741): a run is stopped here until the reader decides.
        return { ...item, state: "open", status: "open", answerable: true, late: false, leftover: false, pending: false, waiting: true, cardWhy: "" };
      }
      // ON THE JOB'S OWN WAITING LIST: the run asked it, this turn is still live, and the card is drawing an
      // earlier question of the same call. It is not a leftover and it is not answerable YET - the panel promotes
      // it the moment the card above settles (Jobs.promotePendingQuestion) - so it reads open and pending, and
      // the header count (outstandingOf) does not offer it as a card the reader can press.
      const queued =
        Array.isArray(j.questionsPending) &&
        j.questionsPending.some((q) => q && key && String(q.key || "") === key);
      if (queued) {
        return { ...item, state: "open", status: "open", answerable: false, late: false, leftover: false, pending: true, waiting: false, cardWhy: "" };
      }
      moved = true;
      continue;
    }
    ended = true;
    // THE TURN ENDED UNDER THE QUESTION, AND AN ANSWER STILL CONTINUES IT. The delivery model answers a card whose
    // run has ended as a REPLY on the asking thread, from the digest captured at ask time (lib/clarify-answer.js
    // `answerDelivery`, mode "reply"), so this row is answerable LATE rather than a dead leftover. Two facts have to
    // hold: the settled record still carries THIS question (its key), and the reader did not stop that run - an
    // answer never restarts a stop (lib/clarify-answer.js refuses it), so neither does this row offer one.
    if (
      // THE CLOSE THE STORE RECORDED STANDS (queue row 1741). A row a settle or a cap already closed is not reopened
      // here: the late answer is a card the store still holds OPEN whose run ended under it, not a second life for a
      // question whose record says it is over.
      state === "open" &&
      done &&
      key &&
      String(done.key || "") === key &&
      !STOPPED_JOB_STATUS.has(String(j.status || "").trim().toLowerCase()) &&
      !j.stoppedBy
    ) {
      return {
        ...item,
        state: "open",
        status: "open",
        answer: "",
        answeredBy: "",
        answeredAt: null,
        // The reason the wait stopped travels with the row so it can say it: "timed out after 5m", "the turn ended".
        closedWhy: String(item.closedWhy || done.why || "").trim() || CARD_LEFT_ENDED,
        closedAt: item.closedAt || null,
        closedAskedAt: item.closedAskedAt || item.askedAt || null,
        leftover: false,
        answerable: true,
        late: true,
        // ANSWERABLE IS NOT WAITING. The turn is over, so nothing is stopped until this is answered: the chip, the
        // header count and the popup's counted set all read this field, and this card is in none of them (row 1741).
        waiting: false,
        cardWhy: "",
      };
    }
  }
  if (state !== "open") return item;
  // A ROW THE CARD NEVER DREW says so with its own word. `unshown` is written when the question is queued behind
  // one already on the card and cleared the moment it is promoted (ClarifyHistory.shown), so this can only fire for
  // a question whose whole life happened off screen: the run moved on, the waiter returned, and no press was ever
  // offered. Calling it "the turn moved past this question" is the misreport this word exists to end.
  const why = item.unshown === true
    ? CARD_LEFT_UNASKED
    : !sawJob ? CARD_LEFT_GONE : ended ? CARD_LEFT_ENDED : moved ? CARD_LEFT_MOVED : CARD_LEFT_MOVED;
  return {
    ...item,
    state: "closed",
    status: "closed",
    answer: "",
    answeredBy: "",
    answeredAt: null,
    // No invented time: the store did not record when this stopped being answerable, so the row says why and
    // nothing else rather than counting a span nobody measured.
    closedWhy: why,
    closedAt: null,
    closedAskedAt: item.closedAskedAt || item.askedAt || null,
    leftover: true,
    answerable: false,
    late: false,
    waiting: false,
    cardWhy: why,
  };
}

/**
 * THE STORE'S OWN RE-ASK RECORDS, one row per question the reader asked again. A re-ask is written on the STORE entry
 * (finishReask), and the turn card is drawn from the JOB record, which never learns about it: a card folded to one line
 * has to be folded from the store's record or the two surfaces disagree about the same question. These rows are the
 * identity the card joins on (its stored key, the gateway's prompt id and the asking turn) plus that record, and
 * nothing else - the question itself is on the card already, and the popup's own row (items) carries the same
 * `reask`, so one press reads the same bytes on both surfaces.
 */
export function clarifyReaskCards(entries = []) {
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== "object") continue;
    const reask = e.reask && typeof e.reask === "object" ? e.reask : null;
    if (!reask) continue;
    out.push({
      key: String(e.key || ""),
      requestId: String(e.requestId || ""),
      jobId: String(e.jobId || ""),
      thread: String(e.thread || ""),
      seq: Number(e.seq) || 0,
      reask: { ...reask },
    });
  }
  return out;
}

/**
 * The list the console draws and the popup counts, from the store and the job list it is checked against.
 * `open` is the cards the reader can still answer; `unplaced` is the leftovers, which the console draws dead with
 * the turn named so a listed card is never simply missing. Cheap when nothing is open: only the groups that hold an
 * open entry are collapsed.
 */
export function clarifyCards(entries = [], { replies = [], jobOf = null, settled = null, at = Date.now() } = {}) {
  const all = Array.isArray(entries) ? entries : [];
  const openEntries = all.filter((e) => String(e?.status || "").trim() === "open");
  if (!openEntries.length) return { open: [], late: [], unplaced: [], outstanding: 0 };
  const groups = new Set(openEntries.map((e) => collapseKey(e)));
  const items = clarifyItems(all.filter((e) => groups.has(collapseKey(e))), { replies }).map((it) =>
    resolveCard(it, { jobOf, settled, at }),
  );
  // A CARD IS IN `open` ONLY WHILE IT IS WAITING ON THE READER (queue row 1741). Three states are answerable or
  // nearly so and none of them is a wait: `late` (the asking run has ended - an answer continues a thread, it does
  // not release a run), `pending` (a question queued behind the card on screen) and `expired` (the cap passed, so
  // the row resolves closed). `open` is the list the project header's chip counts and the popup's counted set is,
  // so it carries exactly what a reader is stopped at - and `late` travels beside it, because the console still
  // draws those cards' boxes.
  const open = items.filter((it) => String(it.state) === "open" && it.waiting !== false && !it.pending && !it.late);
  const late = items.filter((it) => String(it.state) === "open" && it.late === true);
  const unplaced = items.filter((it) => it.leftover && String(it.state) !== "open");
  return { open, late, unplaced, outstanding: outstandingOf(open) };
}

/**
 * A REPLY TURN AS THE STORE KEEPS IT, or null. Written by `Assistant.noteAnswerByReply` at the moment the panel
 * delivered an answer as a turn on the asking thread, so it is a record of what happened, not a reading of the thread.
 * A mark that names no turn (`jobId` empty) is not a record: a row cannot say "open the turn" about nothing.
 */
export function replyRecordOf(value) {
  if (!value || typeof value !== "object") return null;
  const jobId = String(value.jobId || "").trim();
  if (!jobId) return null;
  const thread = String(value.thread || "").trim();
  return { jobId, thread: thread || null, at: isoOrNull(value.at), text: oneLine(value.text, 240) };
}

/**
 * Give an item the "answered in a reply" shape ONLY when one of its own attempts carries the panel's recorded reply
 * turn. There is no second input and no window: the job list is not read here at all.
 *
 * THE DEFECT THIS REPLACES. This function used to pair ANY later turn by the reader on the asking thread with a card
 * that closed unanswered, inside a window from the ask to the next question. Measured 2026-12-30 06:08Z: a message the
 * reader had QUEUED for an assistant arrived as a turn after the node service restarted, and the popup drew a card the
 * store holds as `closed`, answer empty, answeredAt null, as "answered in a reply" with that queued message - a new
 * question about another row - as its answer. A turn on a thread is not evidence about a card: it can be a queued
 * input delivered late, a re-ask, or the reader starting something else. An inferred answer is not an answer, so this
 * pass now reads only what the panel wrote down.
 */
export function withRecordedReply(items = []) {
  const source = Array.isArray(items) ? items : [];
  for (const item of source) {
    const state = String(item.state || item.status || "").trim();
    if (state !== "closed" && state !== "answered") continue;
    const attempts = Array.isArray(item.attempts) && item.attempts.length ? item.attempts : [item];
    const recorded = attempts.map((a) => replyRecordOf(a && a.reply)).find(Boolean);
    if (!recorded) continue;
    // An ANSWERED row stays answered: it draws the stored answer with "answered in a reply" and the time
    // (public/clarify-history.js, from `via`). A row the store holds CLOSED while the panel recorded a reply turn under
    // it is the one the reply row exists for, and it says how the answer arrived instead of calling it missed.
    if (state === "closed") item.state = "replied";
    item.reply = recorded;
    // The press opens the turn the answer landed on, because that turn is the record's own subject. A row whose mark
    // names a different thread takes the reply's thread too: revealing a turn on the wrong thread would misplace it.
    item.jobId = recorded.jobId;
    if (recorded.thread) item.thread = recorded.thread;
    // AND EVERY ATTEMPT THE ROW IS DRAWN FROM NAMES THAT SAME TURN (queue row 1748). The popup resolves a press by the
    // row's `seq`, and a seq belongs to an ATTEMPT whenever the question was asked more than once - so a projection
    // that re-pointed only the item still opened the turn that ASKED. Measured on the gate's own replied row: the
    // item named the reply turn (t2) while its one attempt still named t5, the popup resolved the attempt first, and
    // the press landed on the asking turn with the reply's words nowhere on screen.
    //
    // The attempts are COPIES: the store's own record keeps the turn that asked, and `reply.jobId` keeps the turn
    // that answered, so nothing here rewrites what happened - this is the shape the row now lives on, and a read that
    // saved it would be inventing history.
    if (Array.isArray(item.attempts) && item.attempts.length) {
      item.attempts = attempts.map((a) =>
        a && typeof a === "object" && String(a.jobId || "") !== recorded.jobId ? { ...a, jobId: recorded.jobId } : a,
      );
    }
  }
  return source;
}

/** The one entry point the route and the page's tests read: collapse, then name a recorded reply, then let a reply that
 * arrived while the card was still open soften what closed afterwards. */
export function clarifyItems(entries = [], { replies = [] } = {}) {
  return withReplyEvidence(withRecordedReply(collapseItems(entries)), replies);
}

/**
 * The reader's own replies, read off the job store: a reply turn starts with `origin.by` naming who sent it, and only
 * "reader" (the reply box) and "clarify-answer" (the panel delivering a clarify choice as a reply) are the reader's.
 * An assistant's own TO line is a reply too, and it is NOT evidence about a card.
 *
 * A RE-ASK's turn (origin.kind "clarify-reask") is skipped by kind: it asks the agent to ask the question again, so it is
 * never the words the reader answered with.
 */
export function readerReplies(jobs = []) {
  const out = [];
  for (const j of Array.isArray(jobs) ? jobs : []) {
    if (!j || !j.reply) continue;
    const by = String(j.origin?.by || "").trim();
    if (by !== "reader" && by !== "clarify-answer") continue;
    if (String(j.origin?.kind || "").trim() === "clarify-reask") continue;
    const thread = String(j.thread || "").trim();
    const at = timeOf(j.startedAt);
    if (!thread || !at) continue;
    out.push({ jobId: String(j.id || ""), thread, at, atIso: nowIso(at), text: oneLine(j.prompt, 240) });
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * A card that closed unanswered is softened to "answered in a reply" ONLY by a reply that arrived WHILE THE CARD WAS
 * STILL OPEN. Two facts decide it, both from the record: the reply started after the ask, and it started BEFORE the row
 * closed.
 *
 * THE ARRIVAL TIME IS THE WHOLE RULE, and it is what the measured defect turned on. A message the reader had QUEUED for
 * an assistant was delivered as a turn 95 seconds AFTER its card had closed (2026-12-30 06:06:27Z closed, 06:08:02Z the
 * turn), and the old pairing - which only asked "a reply came after the ask, before the next question" - drew the card
 * as answered in a reply with a new question about another row as its answer. A turn that arrives after the close is not
 * an answer to a card that was already gone. A reply that arrives while the card is open still pairs, because that is
 * what answering in prose looks like.
 *
 * A row with NO closedAt (a leftover the read resolved) has no arrival window to prove anything against, so it is left
 * closed. The next-question bound stays as well: a reply after another question was asked is more likely about that one.
 */
export function withReplyEvidence(items = [], replies = []) {
  const list = Array.isArray(replies) ? replies : [];
  const source = Array.isArray(items) ? items : [];
  for (const item of source) {
    if (item.state !== "closed") continue;
    const threads = new Set((Array.isArray(item.attempts) ? item.attempts : [item]).map((a) => String(a.thread || "")).filter(Boolean));
    if (!threads.size || !list.length) continue;
    const first = timeOf(item.firstAskedAt || item.askedAt);
    const closedAt = timeOf(item.closedAt);
    // No ask time or no close time, no window: nothing can prove the card was open when a turn arrived.
    if (!first || !closedAt) continue;
    let next = 0;
    for (const other of source) {
      if (other === item) continue;
      if (!(Array.isArray(other.attempts) ? other.attempts : [other]).some((a) => threads.has(String(a.thread || "")))) continue;
      const at = timeOf(other.firstAskedAt || other.askedAt);
      if (at > first && (!next || at < next)) next = at;
    }
    const hit = list.find((r) => threads.has(r.thread) && r.at >= first && r.at < closedAt && (!next || r.at < next));
    if (!hit) continue;
    item.state = "replied";
    item.reply = { jobId: hit.jobId, thread: hit.thread, at: hit.atIso, text: hit.text };
    item.jobId = hit.jobId;
    item.thread = hit.thread;
  }
  return source;
}

// ---- THE WARM HEAD: the newest rows as the SUMMARY the popup's list draws -------------------------------------
//
// The popup's list is drawn from what a page read carries, and a page of ITEMS is heavy: every item carries every
// attempt in full (`attempts`), and each attempt carries its own links, shape and resume context, so fifty rows cost
// far more than the fifty lines a reader sees. The header button's count tick therefore builds a LIGHT projection of
// the newest page instead: one object per question with exactly the fields `public/clarify-history.js` draws a row
// from - its id, the thread and turn it came from, the question, its state, the labels it offered, when it was asked,
// and the answer or the close that settled it - and NOT `attempts`, NOT `links`, NOT `context`, and never the
// `entries` array or the console's card lists.
//
// It is the SAME derivation as `items()` (`clarifyItems` + `resolveCard`), so a row the head calls open is open in the
// page read too; only the projection differs. The popup paints from the head at once and lets the page read reconcile
// it, so a stale head can never win a disagreement - it is a first paint, not an answer.
//
// `HEAD_FIELDS` is the list, on purpose: a field a row draws is named here, and a field that grows a body is not.
// `firstAskedAt` and `status` are left out because `items()` sets them to the same values as `askedAt` and `state`:
// the head carries one copy of each fact, since every byte here is paid on a tick.
const HEAD_FIELDS = [
  "seq",
  "group",
  "key",
  "requestId",
  "jobId",
  "thread",
  "agent",
  "tree",
  "treePath",
  "base",
  "project",
  "assistantId",
  "assistantName",
  "question",
  "choices",
  "multiSelect",
  "state",
  "late",
  "leftover",
  "pending",
  "cardWhy",
  "answer",
  "answeredBy",
  "answeredAt",
  "via",
  "closedWhy",
  "closedAt",
  "closedAskedAt",
  "askedAt",
  "attemptCount",
  "reask",
  "reply",
];

/**
 * One item as the light head carries it: the fields a row is drawn from, and nothing that is a body. An absent or
 * falsy field stays absent rather than becoming `false` or `null`, so a head row merged over a fuller row never
 * blanks what it does not know.
 */
export function clarifyHeadRow(item = {}) {
  const out = {};
  for (const field of HEAD_FIELDS) {
    const value = item?.[field];
    if (value === undefined || value === null || value === "" || value === false) continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if ((field === "reask" || field === "reply") && typeof value !== "object") continue;
    out[field] = value;
  }
  return out;
}

/** The newest `count` items, projected. Input is ordered newest first by `items()`; no re-sort happens here. */
export function clarifyHead(items = [], count = 50) {
  const list = Array.isArray(items) ? items : [];
  const n = Number(count);
  const want = Number.isFinite(n) && n > 0 ? Math.floor(n) : list.length;
  return list.slice(0, want).map(clarifyHeadRow);
}

/** The default page the warm head carries, and the most a caller may ask for. The popup draws 50 (RENDER_CAP). */
export const CLARIFY_HEAD_DEFAULT = 50;
export const CLARIFY_HEAD_MAX = 200;

/** How many ITEMS are still waiting on an answer. The header button's count, and never a count of attempts. */
export function outstandingOf(items = []) {
  // A LATE row is answerable but nothing is parked on it, and the header button means "a run is stopped until you
  // answer": the popup lists a late question in full colour, the count does not claim it is holding a turn. A
  // PENDING row is the same read from the other side: a question queued behind the card on screen is not a card the
  // reader can press, so it must not inflate a count that promises one.
  return (Array.isArray(items) ? items : []).filter(
    (i) => String(i?.state || i?.status || "") === "open" && !i?.late && !i?.pending,
  ).length;
}

// ---- the count the popup prints: cards that offered four directions ------------------------------------------------
//
// The rule is only real if it has a denominator, so the popup says "N of M cards this week offered four directions".
// It counts ITEMS, not asks: a question asked twice is one card the reader saw twice, and counting attempts would make
// a re-ask look like a second card. `week` is the last seven days by the item's FIRST ask, which is the question's own
// age. `all` is the kept store, so a reader can see the habit's whole record against the week's number.
export const SHAPE_WINDOW_DAYS = 7;

export function fourDirectionsOf(items = [], { now = Date.now(), days = SHAPE_WINDOW_DAYS } = {}) {
  const list = Array.isArray(items) ? items : [];
  const at = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const since = at - Math.max(1, Number(days) || SHAPE_WINDOW_DAYS) * 24 * 60 * 60 * 1000;
  let week = 0;
  let weekCards = 0;
  let all = 0;
  for (const item of list) {
    const ok = item?.shape?.ok === true;
    if (ok) all += 1;
    const asked = timeOf(item?.firstAskedAt || item?.askedAt);
    if (asked && asked >= since) {
      weekCards += 1;
      if (ok) week += 1;
    }
  }
  return { week, weekCards, all, allCards: list.length, days: Math.max(1, Number(days) || SHAPE_WINDOW_DAYS) };
}

export function closedWhyFor({ deadline = null, status = "", at = Date.now() } = {}) {
  const stop = new Set(["cancelled", "canceled", "stopped", "killed"]);
  const when = Number.isFinite(Number(at)) ? Number(at) : Date.now();
  const due = Number(deadline) > 0 ? Number(deadline) : 0;
  if (due && when >= due) return "timed out";
  if (stop.has(String(status || "").trim().toLowerCase())) return "cancelled";
  if (String(status || "").trim()) return "the turn ended";
  return "closed unanswered";
}

// One ask as the store keeps it. `rec` is the job record's own facts, read by Jobs when the prompt arrives; a
// missing field is null or empty, never invented.
export function clarifyHistoryEntry(rec = {}, { seq = 0, at = nowIso() } = {}) {
  const askedAt = isoOrNull(rec.askedAt) || at;
  return {
    seq: Number(seq) || 0,
    key: String(rec.key || ""),
    requestId: rec.requestId ? String(rec.requestId) : null,
    jobId: rec.jobId ? String(rec.jobId) : null,
    thread: rec.thread ? String(rec.thread) : null,
    agent: oneLine(rec.agent, 120) || String(rec.thread || "") || "an agent",
    tree: oneLine(rec.tree, 120) || "",
    treePath: rec.treePath ? String(rec.treePath).replace(/\\/g, "/") : "",
    project: rec.project ? String(rec.project) : "",
    assistantId: rec.assistantId ? String(rec.assistantId) : null,
    assistantName: oneLine(rec.assistantName, 80) || "",
    question: String(rec.question ?? ""),
    choices: (Array.isArray(rec.choices) ? rec.choices : []).map((c) => String(c)).filter((c) => c.trim()),
    // How the card was shaped against the four-direction rule when it was asked. Stored, never enforced: the card
    // raises and answers whatever the verdict says, and the popup counts the ones that offered all four.
    shape: normalizeShape(rec.shape),
    multiSelect: Boolean(rec.multiSelect),
    links: Array.isArray(rec.links) ? rec.links : [],
    base: rec.base ? String(rec.base) : "",
    // What the asking turn was working on, captured at ask time. Kept on the durable row so a question read back
    // after its turn is gone can still say which turn asked, what task it was on and how the run ended.
    context: normalizeResumeContext(rec.context),
    askedAt,
    deadline: Number(rec.deadline) > 0 ? Number(rec.deadline) : null,
    timeoutSeconds: Number(rec.timeoutSeconds) > 0 ? Number(rec.timeoutSeconds) : null,
    // THE CAP ITSELF, and the moment it passed (queue row 1741). `expiresAt` is the window's own end, stamped at the
    // ask so every later read knows when the reader's chance runs out without re-deriving it from two fields; and
    // `expiredAt` is the instant it DID pass, written by the close that noticed, null while the card is inside its
    // window. A record that carries neither (an older build) still answers `capOf` from `deadline`, so nothing here
    // invents a window that was not asked with.
    expiresAt: capOf({
      deadline: Number(rec.deadline) > 0 ? Number(rec.deadline) : null,
      timeoutSeconds: Number(rec.timeoutSeconds) > 0 ? Number(rec.timeoutSeconds) : null,
      askedAt,
    }),
    expiredAt: isoOrNull(rec.expiredAt),
    // WAS THIS QUESTION EVER ON THE CARD? Absent on every question the panel parked and drew. It is written only
    // when the prompt had to wait behind another one from the same call, and cleared the moment it is promoted
    // (`ClarifyHistory.shown`), so its presence says one thing and only one: this row's card was never drawn.
    // Absent rather than false, so an ordinary entry's shape is exactly what every earlier build wrote.
    ...(rec.unshown ? { unshown: true } : {}),
    reasks: Math.max(0, Number(rec.reasks) || 0),
    // The hand-off: who the reader asked to decide, until when, and how it ended. Kept on the row so a question the
    // reader handed on reads differently from one they answered themselves, even after the job record has moved on.
    ownerAsk: rec.ownerAsk && typeof rec.ownerAsk === "object" ? rec.ownerAsk : null,
    status: "open",
    answer: "",
    answeredBy: "",
    answeredAt: null,
    // How the answer reached the panel, and the reply turn it landed on when it landed as one. Both are written by the
    // call that took the answer (`answered`), never derived, and both survive a read back from disk.
    via: "",
    reply: replyRecordOf(rec.reply),
    closedWhy: "",
    closedAt: null,
    reask: null,
  };
}

export class ClarifyHistory {
  constructor({ file = null, log = null, keep = CLARIFY_HISTORY_KEEP, now = () => Date.now() } = {}) {
    this.file = file ? String(file) : null;
    this.log = typeof log === "function" ? log : null;
    this.keep = Math.max(1, Number(keep) || CLARIFY_HISTORY_KEEP);
    this.now = typeof now === "function" ? now : () => Date.now();
    // Newest first. `seq` is monotonic and never re-sorted except as a defensive read, so an entry keeps the place
    // it was asked in even while a re-ask updates its text.
    this.entries = [];
    this.seq = 0;
    this.loaded = false;
    // THE STORE'S OWN CHANGE STAMP. Every write to this store passes through save(), so a counter here is the one
    // cheap fact that says "these records moved". It is what a read reports beside its rows (`rev`) and what a test
    // reads to prove a read after a write is a NEW derivation rather than a remembered one.
    this.rev = 0;
    // HOW MANY DERIVATIONS THIS STORE HAS BUILT, ever. One read is one derivation (lib/clarify-history.js `derive`),
    // and the tick that answers cards AND head is one read: a test counts this to refuse the second pass coming back.
    this.derivations = 0;
  }

  load() {
    if (this.loaded) return this;
    this.loaded = true;
    if (!this.file || !existsSync(this.file)) return this;
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8").replace(/^\uFEFF/, ""));
      const list = Array.isArray(raw?.entries) ? raw.entries : [];
      this.entries = list
        .filter((e) => e && typeof e === "object" && e.key)
        .map((e) => normalizeLoaded(e))
        .sort((a, b) => Number(b.seq) - Number(a.seq))
        .slice(0, this.keep);
      this.seq = Number(raw?.seq) > 0 ? Number(raw.seq) : this.entries.reduce((n, e) => Math.max(n, Number(e.seq) || 0), 0);
    } catch (e) {
      this.entries = [];
      this.seq = 0;
      this.log?.(`clarify history: could not read ${this.file} (${String((e && e.message) || e)}); starting empty`);
    }
    return this;
  }

  save() {
    // THE CHANGE STAMP MOVES BEFORE THE WRITE IS TRIED: an in-memory write that cannot reach its file is still a
    // change to what this process holds, and the next read must not be able to answer as if it were not.
    this.rev = (Number(this.rev) || 0) + 1;
    if (!this.file) return;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const body = JSON.stringify(
        {
          version: CLARIFY_HISTORY_VERSION,
          seq: this.seq,
          // The in-flight claim is memory only: a claim written to disk would survive a restart as a permanent
          // "already being sent" on a question nothing is sending any more.
          entries: this.entries.map((e) => {
            if (!e || !("_reaskClaim" in e)) return e;
            const { _reaskClaim, ...rest } = e;
            return rest;
          }),
        },
        null,
        0,
      );
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, body, "utf8");
      renameSync(tmp, this.file);
    } catch (e) {
      this.log?.(`clarify history: could not write ${this.file} (${String((e && e.message) || e)})`);
    }
  }

  find(key) {
    this.load();
    const k = String(key || "");
    if (!k) return null;
    return this.entries.find((e) => e.key === k) || null;
  }

  /**
   * A prompt arrived (or was re-asked). One record per key: an open question is updated where it stands, a closed
   * one that a gateway asks again is reopened at the top, and a missing one is a new row.
   */
  ask(rec = {}) {
    this.load();
    const key = String(rec.key || "").trim();
    if (!key) return null;
    const at = nowIso(this.now());
    const existing = this.find(key);
    if (existing) {
      if (existing.status === "open") {
        existing.question = String(rec.question ?? existing.question ?? "");
        if (Array.isArray(rec.choices) && rec.choices.length) existing.choices = rec.choices.map((c) => String(c)).filter((c) => c.trim());
        // A re-ask that offers different choices is a differently shaped card, and the record says what this ask drew.
        if (rec.shape) existing.shape = normalizeShape(rec.shape) || existing.shape;
        existing.multiSelect = rec.multiSelect == null ? existing.multiSelect : Boolean(rec.multiSelect);
        existing.links = Array.isArray(rec.links) ? rec.links : existing.links;
        existing.base = rec.base ? String(rec.base) : existing.base;
        if (rec.context) existing.context = normalizeResumeContext(rec.context);
        existing.deadline = Number(rec.deadline) > 0 ? Number(rec.deadline) : existing.deadline;
        existing.timeoutSeconds = Number(rec.timeoutSeconds) > 0 ? Number(rec.timeoutSeconds) : existing.timeoutSeconds;
        existing.reasks = Math.max(existing.reasks || 0, Number(rec.reasks) || 0);
        if (rec.agent) existing.agent = oneLine(rec.agent, 120);
        if (rec.tree) existing.tree = oneLine(rec.tree, 120);
        if (rec.treePath) existing.treePath = String(rec.treePath).replace(/\\/g, "/");
        if (rec.assistantId) existing.assistantId = String(rec.assistantId);
        if (rec.assistantName) existing.assistantName = oneLine(rec.assistantName, 80);
        if (rec.ownerAsk && typeof rec.ownerAsk === "object") existing.ownerAsk = rec.ownerAsk;
        // The queue marker follows THIS ask: a prompt that has to wait behind the card is marked, and a prompt the
        // card is drawing is not. Absent, not false, so the ordinary row keeps the shape it always had.
        if (rec.unshown) existing.unshown = true;
        else delete existing.unshown;
        this.save();
        return existing;
      }
      // A settled prompt asked again with the same key: the old row cannot keep an answer this ask has not received.
      this.entries = this.entries.filter((e) => e.key !== key);
    }
    this.seq += 1;
    const entry = clarifyHistoryEntry({ ...rec, askedAt: rec.askedAt || at }, { seq: this.seq, at });
    this.entries.unshift(entry);
    if (this.entries.length > this.keep) this.entries.length = this.keep;
    this.save();
    return entry;
  }

  /**
   * A question that was QUEUED behind one already on the card has reached the card. The row stops reading as
   * never shown, so from here it is an ordinary open question: the reader has a press, and a close will say what
   * happened to a card he saw. Nothing else about the row changes, which is why there is nothing to stamp.
   */
  shown(key) {
    this.load();
    const entry = this.find(key);
    if (!entry || entry.unshown !== true) return entry || null;
    delete entry.unshown;
    this.save();
    return entry;
  }

  /**
   * The hand-off on a question's row: written when the reader hands the card to an owner, when the owner's window
   * ends, and when the answer lands. One field, from the act, so the popup can tell a question the reader answered
   * from one that was decided for them at their request.
   */
  owner(key, { ownerAsk = null } = {}) {
    this.load();
    const entry = this.find(key);
    if (!entry) return null;
    entry.ownerAsk = ownerAsk && typeof ownerAsk === "object" ? ownerAsk : null;
    this.save();
    return entry;
  }

  /**
   * The reader answered. Written from the call that accepted the answer, so it records who and when, not a guess.
   *
   * `via` is how it reached the panel, and `reply` is the REPLY TURN it landed on when the panel delivered it as a turn
   * on the asking thread (`{jobId, thread, at, text}`). That mark is the only thing on this store that can make a row
   * read "answered in a reply" and open a turn, so it is written where the turn is created and nowhere else.
   */
  answered(key, { answer = "", by = "reader", at = null, via = "", reply = null } = {}) {
    this.load();
    const entry = this.find(key);
    if (!entry) return null;
    if (entry.status === "answered") return entry;
    entry.status = "answered";
    entry.answer = String(answer ?? "");
    entry.answeredBy = String(by || "reader");
    entry.answeredAt = isoOrNull(at) || nowIso(this.now());
    entry.closedWhy = "";
    entry.closedAt = entry.answeredAt;
    if (via) entry.via = String(via);
    const mark = replyRecordOf(reply);
    if (mark) entry.reply = mark;
    this.save();
    return entry;
  }

  /** The prompt went away with no answer. `why` is one of CLOSED_WHYS; the row says it instead of greying. */
  closed(key, { why = "", at = null, context = null } = {}) {
    this.load();
    const entry = this.find(key);
    if (!entry || entry.status === "answered") return entry || null;
    const when = isoOrNull(at) || nowIso(this.now());
    entry.status = "closed";
    entry.closedWhy = CLOSED_WHYS.includes(String(why)) ? String(why) : "closed unanswered";
    entry.closedAt = when;
    // How the run ended, written by the close that knew it. A later late answer reads this row when the job's own
    // record has been pruned, and without it the resume would have to pretend it did not know the run had ended.
    if (context) entry.context = normalizeResumeContext(context);
    this.save();
    return entry;
  }

  /**
   * The reader pressed Re-ask on a question they MISSED. Two steps, and the split is the double-press guard:
   *
   *   beginReask(entry)   synchronously claims the record, before the first await. Two presses that arrive together
   *                       both resolve the same stored entry; the second finds the claim and is refused HERE, not
   *                       after a round trip has already been started.
   *   finishReask(...)    writes the durable record (when the panel accepted the send) and releases the claim. A
   *                       re-ask that had to be QUEUED behind a live run is recorded the same way with
   *                       `queued: true` and the run it waits behind, so the one-send rule holds from the press and
   *                       not from the send.
   *   abandonReask(entry) releases the claim and records nothing, for a send that was refused.
   *   abandonQueuedReask(entry) drops a QUEUED record (its thread is gone, or the reader's page cannot hold the
   *                       text): a queue nobody can deliver must not keep a question looking re-asked for ever.
   *
   * The record is keyed on the ENTRY (the item's newest attempt, the exact row the reader pressed), so a question
   * asked again later is a new attempt and may be re-asked once more - while the attempt the reader already re-asked
   * can never send a second time, and the record survives a restart because it lives in the file.
   */
  beginReask(entry) {
    this.load();
    if (!entry) return { ok: false, why: "no entry" };
    if (entry.reask) {
      const queued = entry.reask.queued === true;
      return {
        ok: false,
        queued,
        why: queued ? "this re-ask is already queued - it sends when the running turn ends" : "this question was already re-asked",
        reask: entry.reask,
      };
    }
    if (entry._reaskClaim) return { ok: false, why: "a re-ask of this question is already being sent", pending: true };
    entry._reaskClaim = true;
    return { ok: true };
  }

  finishReask(entry, { at = null, by = "reader", jobId = null, thread = "", text = "", queued = false, running = [], where = "" } = {}) {
    this.load();
    if (!entry) return null;
    const when = isoOrNull(at) || nowIso(this.now());
    entry.reask = {
      at: when,
      by: String(by || "reader"),
      jobId: jobId ? String(jobId) : null,
      thread: String(thread || entry.thread || ""),
      key: String(entry.key || ""),
      chars: String(text ?? "").length,
      sha256: reaskDigest(text),
    };
    if (queued) {
      // The press was accepted as a QUEUE entry, not a turn: the record says so, and carries the live run the reader
      // is waiting behind so the popup can name it without a second read.
      entry.reask.queued = true;
      entry.reask.where = String(where || "thread");
      entry.reask.running = (Array.isArray(running) ? running : [])
        .map((r) => ({ id: String(r?.id || ""), status: String(r?.status || "") }))
        .filter((r) => r.id);
    }
    delete entry._reaskClaim;
    this.save();
    return entry.reask;
  }

  abandonReask(entry) {
    if (entry) delete entry._reaskClaim;
    return entry || null;
  }

  /** Drop a re-ask that is still QUEUED: nothing was sent, so nothing may go on claiming the one send. */
  abandonQueuedReask(entry) {
    if (!entry) return null;
    delete entry._reaskClaim;
    if (entry.reask && entry.reask.queued === true) {
      delete entry.reask;
      this.save();
    }
    return entry;
  }

  /**
   * The reply queue DRAINED the queued re-ask and a turn exists for it. The record stops reading as queued - the
   * popup draws "re-asked" instead of "queued - sends when <turn> ends", and a second press is the ordinary
   * already-re-asked refusal - without losing the one-send record itself.
   */
  sentQueuedReask(entry, { at = null } = {}) {
    this.load();
    if (!entry || !entry.reask || entry.reask.queued !== true) return null;
    entry.reask.queued = false;
    entry.reask.sentAt = isoOrNull(at) || nowIso(this.now());
    this.save();
    return entry.reask;
  }

  /** The record for a stored entry, or null: the page and the route both ask this one question. */
  reaskFor(entry) {
    this.load();
    return entry && entry.reask && typeof entry.reask === "object" ? entry.reask : null;
  }

  /**
   * A settled job that RECORDED an answer is proof the reader answered, even when the store was closed under it. The
   * gateway's `clarify.settled` can land before the answer is written down (it does: on this board the close and the
   * answer arrived 21ms and 106ms apart), and a store written by a build that read `j.question.key` after that settle
   * holds "closed unanswered" about a question the reader answered. This pass repairs those rows from the job's own
   * `questionDone`, and only where it can PROVE which question it was: the row's own key when the job kept one, or -
   * for a record from a build that kept none - the one question that job asked. A turn that asked twice is left alone
   * rather than given an answer it may not have received.
   */
  repairAnswers(jobs = []) {
    this.load();
    const byJob = new Map();
    for (const j of Array.isArray(jobs) ? jobs : []) {
      if (j && j.id) byJob.set(String(j.id), j);
    }
    const perJob = new Map();
    for (const e of this.entries) {
      const id = String(e.jobId || "");
      perJob.set(id, (perJob.get(id) || 0) + 1);
    }
    let changed = 0;
    for (const e of this.entries) {
      if (e.status === "answered") continue;
      const job = byJob.get(String(e.jobId || ""));
      const done = job && job.questionDone && typeof job.questionDone === "object" ? job.questionDone : null;
      const answer = String(done?.answer || "").trim();
      if (!answer) continue;
      if (done.key && String(done.key) !== String(e.key)) continue;
      if (!done.key && (perJob.get(String(e.jobId || "")) || 0) > 1) continue;
      e.status = "answered";
      e.answer = answer;
      e.answeredBy = String(done.by || "reader");
      e.answeredAt = isoOrNull(done.at) || e.answeredAt || nowIso(this.now());
      e.closedWhy = "";
      e.closedAt = e.answeredAt;
      if (done.via) e.via = String(done.via);
      changed += 1;
    }
    if (changed) this.save();
    return changed;
  }

  /**
   * After a restart the store can hold a row whose question nobody can answer any more. An open row survives only
   * while the job that asked is still on the board with that same prompt open AND the card is still inside its
   * window; anything else is closed with the word that says why - "expired" for a cap that passed, "the turn ended"
   * or "the turn is gone" for a run the panel lost - never left saying "unanswered" about a turn that is gone. A row
   * that a settle closed under a recorded answer is repaired by `repairAnswers`, so the one list that has to be
   * trusted never calls an answered question missed.
   */
  reconcile(jobs = []) {
    this.load();
    const byJob = new Map();
    for (const j of Array.isArray(jobs) ? jobs : []) {
      if (j && j.id) byJob.set(String(j.id), j);
    }
    let changed = 0;
    const nowMs = this.now();
    const at = nowIso(nowMs);
    for (const e of this.entries) {
      if (e.status !== "open") continue;
      // THE CAP PASSED WHILE THE CARD STILL READ OPEN (queue row 1741). This is the write that gives "expired" a
      // record: the row is closed with that word, and `expiredAt` is the deadline it missed - not the instant this
      // sweep happened to look - so the file and the page name the same moment. A run that is still alive does not
      // save the card: the window belongs to the question, and the reader's chance is what ran out.
      const expired = expiredAtFor(e, { at: nowMs });
      if (expired) {
        const when = nowIso(expired);
        e.status = "closed";
        e.closedWhy = "expired";
        e.closedAt = when;
        e.expiredAt = when;
        changed += 1;
        continue;
      }
      const j = byJob.get(String(e.jobId || ""));
      const q = j && j.question && typeof j.question === "object" ? j.question : null;
      if (q && (!e.key || String(q.key || "") === e.key)) continue;
      // A TURN NOBODY HAS ANSWERED FOR YET HAS NOT MOVED PAST ANYTHING (queue row 1748). The job store keeps
      // `questionDone` and never the live prompt, so EVERY card a restart restores comes back with no `j.question` at
      // all - and this sweep runs at restore, BEFORE the boot reconcile has asked the gateway what the run is parked
      // on. Closing here wrote "the turn ended" over a question the gateway still held, and the row could never
      // recover: `resolveCard` keeps a closed row closed however live the run is (queue row 1741). Two shapes are
      // therefore DEFERRED, not closed: a live card with no prompt on it (a park this panel has not heard), and a card
      // whose run nobody has answered for yet (`owesLivenessAnswer`, lib/live-status.js). The boot reconcile rebuilds
      // the park from the run's own pending control (`Jobs.adoptParkedQuestion`); a gateway that does not list it
      // leaves the read to resolve the row as the leftover it is, which is the same word this sweep would have written.
      if (!q && j && (isLiveJobStatus(String(j.status || "")) || owesLivenessAnswer(j))) continue;
      // STILL ON THE JOB'S WAITING LIST: the run asked it and the card has not drawn it yet. It is waiting, not
      // left behind, so it stays open - exactly what resolveCard answers for the same row.
      const queued =
        Array.isArray(j?.questionsPending) && j.questionsPending.some((p) => p && String(p.key || "") === String(e.key || ""));
      if (queued) continue;
      // The same words the read uses (`resolveCard`), so the file and the page say one thing: never drawn, the turn
      // is gone, the turn is over, or it moved on to another question.
      e.status = "closed";
      e.closedWhy = e.unshown === true
        ? CARD_LEFT_UNASKED
        : !j ? CARD_LEFT_GONE : isLiveJobStatus(String(j.status || "")) ? CARD_LEFT_MOVED : CARD_LEFT_ENDED;
      e.closedAt = at;
      changed += 1;
    }
    if (changed) this.save();
    changed += this.repairAnswers(jobs);
    return changed;
  }

  /** Newest first, with the honest total beside a page of rows. `limit` never changes what `total` reports. */
  list({ limit = null } = {}) {
    this.load();
    const all = [...this.entries].sort((a, b) => Number(b.seq) - Number(a.seq));
    const n = Number(limit);
    const rows = Number.isFinite(n) && n > 0 ? all.slice(0, Math.floor(n)) : all;
    return { entries: rows, total: all.length, kept: this.entries.length, cap: this.keep };
  }

  /**
   * THE ONE DERIVATION (queue row 1675). Every surface of this store is the same arithmetic - collapse the asks into
   * items, then decide which open item a turn is still parked on - and only the projection differs: the page read
   * sends the items, the warm head sends the light rows, the console's read sends the two card lists. It used to be
   * built once per SURFACE, so the tick that answers cards AND head walked the whole store twice: measured on this
   * host at 400 rows, 2.37 ms for the tick against 1.56 ms for one pass, and at 1000 rows 5.65 against 4.55.
   *
   * `derive` is that pass, and nothing else in this class collapses or resolves. `derivations` counts the calls, so a
   * test can refuse a second pass coming back through a surface that quietly rebuilt its own.
   *
   * NOTHING IS CACHED. The answer depends on the store (entries plus `rev`) AND on the job store this read is handed
   * (`jobOf`/`settled` decide whether an open row is still answerable) AND on the reader's replies, so a memo keyed
   * on the store's stamp alone would serve a stale answer the moment a run settled - and a stale answer about "can I
   * still press this" is worse than a slow one. The reads that were two passes are one, and a write or a settle is
   * visible to the very next read because there is nothing held between them.
   */
  derive({ replies = [], jobOf = null, settled = null, at = this.now() } = {}) {
    const all = this.list();
    this.derivations = (Number(this.derivations) || 0) + 1;
    const items = clarifyItems(all.entries, { replies }).map((it) => resolveCard(it, { jobOf, settled, at }));
    return { all, items };
  }

  /**
   * ONE READ, EVERY SURFACE THE TICK CARRIES: the card lists the console draws AND the warm head the popup paints
   * from, over a single derivation. The route's `?cards=1&head=N` is this method; a read that asks for one half gets
   * the other as null and pays for neither.
   *
   * `total` is the number of ITEMS (never attempts). A read with no head asked for still reports it when the card
   * pass ran, and reports null when it did not: `?cards=1` on a store with nothing open takes the shortcut below
   * rather than collapsing 400 rows to answer two empty lists, exactly as `cards()` always has.
   */
  view({ count = 0, replies = [], jobOf = null, settled = null, at = this.now() } = {}) {
    const all = this.list();
    const atIso = nowIso(at);
    const wantHead = Number(count) > 0;
    // A CARDS-ONLY READ KEEPS ITS NARROW PASS. `clarifyCards` collapses only the groups that hold an open entry, which
    // is why a read with nothing (or little) open is cheap; a head read must collapse the whole store anyway, because
    // the head IS the newest page. So a read that asks for the head derives once and both halves come off it, and a
    // read that asks for the cards alone pays exactly what it paid before this method existed.
    if (!wantHead) {
      const out = clarifyCards(all.entries, { replies, jobOf, settled, at });
      return {
        at: atIso,
        rev: this.rev,
        total: null,
        attempts: all.total,
        kept: all.kept,
        cap: all.cap,
        head: null,
        open: out.open,
        cardsOpen: out.open,
        // The cards whose run has ended: answerable as a reply, never waiting, so they are never counted.
        late: out.late,
        unplaced: out.unplaced,
        outstanding: out.outstanding,
        reasked: clarifyReaskCards(all.entries),
      };
    }
    const { items } = this.derive({ replies, jobOf, settled, at });
    const open = items.filter((it) => String(it.state) === "open");
    return {
      at: atIso,
      rev: this.rev,
      total: items.length,
      attempts: all.total,
      kept: all.kept,
      cap: all.cap,
      head: clarifyHead(items, count),
      // The two lists are DIFFERENT questions and stay so: `open` is every item a turn is still parked on (the page
      // read's list, pending ones included), `cardsOpen` is the cards that are WAITING on the reader (what the console
      // draws and what the project chip counts).
      open,
      cardsOpen: open.filter((it) => !it.pending && !it.late && it.waiting !== false),
      late: open.filter((it) => it.late === true),
      unplaced: items.filter((it) => it.leftover && String(it.state) !== "open"),
      outstanding: outstandingOf(open),
      reasked: clarifyReaskCards(all.entries),
    };
  }

  /**
   * The list the popup DRAWS: one item per question (collapseItems), with a reply the PANEL RECORDED standing in for the
   * answer it delivered as a turn (`withRecordedReply`). `total` is the number of ITEMS, `attempts` the number
   * of stored asks behind them, and `outstanding` the count of items still waiting - never of attempts.
   *
   * Nothing here reads the job store for evidence about a card's answer: an item is closed because the store says so,
   * however many turns its thread has. `jobOf`/`settled` only decide whether an OPEN row is still answerable
   * (lib/clarify-history.js `resolveCard`): an open
   * row whose turn is gone, over, or parked on a different question is NOT waiting on the reader, and `outstanding`
   * must not count it. It is drawn as the closed leftover it is, with the word that says why.
   */
  items({ limit = null, replies = [], jobOf = null, settled = null, at = this.now() } = {}) {
    const { all, items: derived } = this.derive({ replies, jobOf, settled, at });
    const n = Number(limit);
    const rows = Number.isFinite(n) && n > 0 ? derived.slice(0, Math.floor(n)) : derived;
    return {
      items: rows,
      total: derived.length,
      attempts: all.total,
      outstanding: outstandingOf(derived),
      // The console's two lists, from the SAME read: the cards WAITING on the reader, and the leftovers it draws with
      // their turn named. A page that lists a card and a console that draws it can never read two different answers.
      open: derived.filter((it) => String(it.state) === "open"),
      // The cards whose asking run has ended. Answerable (as a reply) and never waiting, so they ride beside `open`
      // instead of inside it: the console still draws their box, the chip and the count do not see them.
      late: derived.filter((it) => String(it.state) === "open" && it.late === true),
      unplaced: derived.filter((it) => it.leftover && String(it.state) !== "open"),
      // Counted over EVERY item before the page cap, like `total`: a popup that drew 50 of 137 must not report the
      // habit of the 50 it chose to draw.
      fourDirections: fourDirectionsOf(derived),
      kept: all.kept,
      cap: all.cap,
      // The store's re-ask records, so the console's card can fold itself from the same record the popup's row
      // draws (clarifyReaskCards). Cheap: a filter over the store it has already read.
      reasked: clarifyReaskCards(all.entries),
    };
  }

  /**
   * THE WARM HEAD: the newest `count` items as the light summary the popup's list draws, from the same derivation
   * `items()` uses - so a row the head calls open is open in the page read too. `total` counts the ITEMS (never
   * attempts) so the footer and the head's count stay honest over a list that holds one page.
   *
   * This is the ONE read the header's count tick adds (`routes/clarify-history.js` `?head=`), and it is deliberately
   * not the page: no `entries`, no card lists, no attempt bodies. A cold popup paints from it at once and lets the
   * page read reconcile the rows in place.
   */
  head({ count = CLARIFY_HEAD_DEFAULT, replies = [], jobOf = null, settled = null, at = this.now() } = {}) {
    const { items: derived } = this.derive({ replies, jobOf, settled, at });
    return { head: clarifyHead(derived, count), total: derived.length, at: nowIso(at) };
  }

  /**
   * The card lists alone, for a page that keeps them fresh without opening the popup: the open cards and the
   * leftovers. Same derivation as `items`, narrowed to the groups that hold an open entry, so a panel with nothing
   * waiting answers this without collapsing the whole store.
   */
  cards({ replies = [], jobOf = null, settled = null, at = this.now() } = {}) {
    const one = this.view({ count: 0, replies, jobOf, settled, at });
    return { open: one.cardsOpen, late: one.late, unplaced: one.unplaced, outstanding: one.outstanding, reasked: one.reasked, at: one.at };
  }

  /** How many rows the store holds, for a journal line or a test. Never a page's render cap. */
  count() {
    this.load();
    return this.entries.length;
  }
}

// A file written by another build (or hand-edited) is read into the shape the page expects: an unknown state reads
// as closed with its own word, rather than as an answer nobody gave.
function normalizeLoaded(e) {
  const out = clarifyHistoryEntry(e, { seq: e.seq, at: isoOrNull(e.askedAt) || nowIso() });
  out.seq = Number(e.seq) || 0;
  out.status = CLARIFY_HISTORY_STATES.includes(String(e.status)) ? String(e.status) : "closed";
  out.answer = String(e.answer ?? "");
  out.answeredBy = String(e.answeredBy ?? "");
  out.answeredAt = isoOrNull(e.answeredAt);
  out.closedWhy = CLOSED_WHYS.includes(String(e.closedWhy)) ? String(e.closedWhy) : out.status === "closed" ? "closed unanswered" : "";
  out.closedAt = isoOrNull(e.closedAt) || (out.status === "closed" ? out.answeredAt : null);
  // HOW THE ANSWER ARRIVED SURVIVES THE RESTART. `via` and `reply` are what the page draws "answered in a reply" and
  // "open the turn" from, and a read that dropped them made an answered-by-reply row read "answered by the reader" -
  // or, once the reply mark is gone, lose the turn it names - after every panel restart.
  out.via = String(e.via ?? "");
  out.reply = replyRecordOf(e.reply);
  out.reasks = Math.max(0, Number(e.reasks) || 0);
  out.links = Array.isArray(e.links) ? e.links : [];
  // Only when it is true: a row read back from disk keeps the shape it was written with.
  if (e.unshown === true) out.unshown = true;
  else delete out.unshown;
  out.reask = e.reask && typeof e.reask === "object" ? { ...e.reask } : null;
  return out;
}
