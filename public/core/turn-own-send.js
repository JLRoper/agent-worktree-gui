// core/turn-own-send.js - the reader's own send: one predicate, one page action, one tail rule.
//
// WHAT IT ANSWERS. A turn reaches a console card two ways. The reader types into the card's input box and sends it, or
// something else writes the turn: the watchdog, an assistant wake, an assistant message, an assistant reply, a
// spawn, a row refresh, a held reply, a fresh clarify, a re-asked clarify, a re-asked permission, or a press on a
// control that sends for the reader (the not-running pill's Continue, a Retry). Only the first is the reader's own,
// and only the first may move the page: page to the last page, fold every turn, open the one he just sent, follow its
// tail. Every other turn must leave the page index, the folds and every scrollTop exactly where he left them.
//
// THE FACT IS ONE, AND IT LIVES IN public/core/turn-origin.js. `readerWrote(origin)` answers true for a person's own
// words and false for every machine start - including the presses, which the send path now RECORDS with a kind instead
// of sending no origin at all. That absence was this file's problem: a Continue press posted a canned sentence with no
// origin, so the page's fold book read it as the reader's own (and opened it) while this predicate read it as nobody's
// (no send stamp). Both read the same record now, so one turn cannot have two answers.
//
// WHY THE TRIGGER IS STILL THE SEND PATH. Each automated writer records an `origin` with a kind, and the console's own
// send records none - but "no chip" cannot be the test, because a repaint of a turn with no origin draws nothing
// either. The page knows it just posted, and only that call passes SEND. Any origin on the answered turn defeats the
// stamp, so a writer this page does not know yet can never inherit the reader's jump.
//
// THE THREE ANSWERS, all pure except the fold book they write through wtTurnFold:
//   isOwnSend   true only for the console send path with no recorded origin; false for each of ORIGIN_KINDS.
//   focus       the page action's book work: fold every turn, open the turn just sent, land on the last page.
//   tailNext    the tail's stop rule: a send arms it, the reader's own scroll up inside the turn stops it, and an
//               arriving line or an automated turn neither arms nor disarms it.
//
// No DOM here. Published on globalThis as `wtTurnOwnSend`; loaded before app.js in public/index.html, imported by
// test/turn-own-send.test.js.
(function (root) {
  "use strict";

  // The stamp only the console's own send path passes. A repaint, an SSE frame or a preset press has no reason to hold
  // it, and a path that does not hold it cannot move the page however the turn it drew came to exist.
  const SEND = "console-send";

  // The kinds every automated writer records on the job, and the three a PRESS records. The predicate below is
  // stricter than this list on purpose (any record that does not name the reader defeats the stamp), and the list is
  // here so the test can name each one and the report can say which writers were proven to leave the page alone.
  const ORIGIN_KINDS = Object.freeze([
    "watchdog",
    "assistant-wake",
    "assistant-message",
    "assistant-reply",
    "assistant-spawn",
    "row-refresh",
    "held-reply",
    "clarify-fresh",
    "clarify-reask",
    "permissions-reask",
    // The presses: a panel control sending for the reader. They were the hole - a Continue press sent no record at
    // all, so absence read as the reader's hand. public/core/turn-origin.js names them, public/board/replies/send.js
    // records them, and public/turns.js draws the chip that names their initiator.
    "continue-press",
    "retry-press",
    "panel-press",
  ]);

  // A job's origin, as the one word that says who wrote the turn. An object, a bare string or nothing at all.
  function originKind(origin) {
    if (origin == null) return "";
    if (typeof origin === "string") return origin.trim();
    return String(origin.kind || "").trim();
  }

  // THE PREDICATE. `mark` is what the send path knows at the moment the POST answers: that it was the console's own
  // send, and the origin the answered turn carries. True for the first with no record at all, false for everything
  // else. The record is read by the ONE fact (public/core/turn-origin.js): an origin holding anything that does not
  // name the reader as its writer (a kind, a bare word, an object with no kind yet) is a record of a writer, so the
  // stamp is defeated rather than guessed at.
  function isOwnSend(mark) {
    if (!mark || typeof mark !== "object") return false;
    if (mark.path !== SEND) return false;
    const origin = root.wtTurnOrigin;
    if (origin && typeof origin.readerWrote === "function") return origin.readerWrote(mark.origin);
    return mark.origin == null;
  }

  // THE PAGE ACTION, the book half. Fold every turn of the thread (both copies of a pinned one), open the turn the
  // reader just sent, and put the card on the last page. Returns what it changed, so a caller that already owns a
  // repaint can say why it repainted and a reader can be told when nothing moved.
  function focus(state, thread, turns, turnId, pinnedIds = null) {
    const fold = root.wtTurnFold;
    const list = Array.isArray(turns) ? turns : [];
    const pinned = pinnedIds && typeof pinnedIds.has === "function" ? pinnedIds : new Set(pinnedIds || []);
    const latestId = list.length ? list[list.length - 1].id : null;
    let closed = 0;
    for (const turn of list) {
      if (turn.id === turnId) continue;
      if (fold.isOpen(state, turn, latestId)) closed += 1;
      if (pinned.has(turn.id) && fold.isOpen(state, turn, latestId, fold.PIN)) closed += 1;
    }
    const pageBefore = fold.offset(state, thread, list.length);
    fold.foldAll(state, list, pinned, false);
    const found = list.some((turn) => turn.id === turnId);
    if (found) fold.setOpen(state, turnId, true);
    // The last page is the absence of an offset (the newest five turns), which is the same page the pager's newer
    // arrow is disabled on. Written even when the turn is not in the list yet, because "the card is on its last page"
    // is true the moment he sent, whether or not the store has grouped the turn.
    fold.setOffset(state, thread, 0);
    return { found, closed, page: 0, pageBefore, changed: closed > 0 || pageBefore !== 0 };
  }

  // THE TAIL'S STOP RULE. `pinned` is the console's own record: false only after the reader took it over. A send arms
  // the tail, the reader's own scroll keeps it only on the newest line (2 px, the panel's one tail band), a wheel up
  // ends it, and every other event (a line, a repaint, an automated turn) leaves the record exactly as it was.
  const TAIL_PX = 2;
  function tailNext(pinned, event, { gap = 0 } = {}) {
    const on = pinned !== false;
    const ev = String(event || "");
    if (ev === "send") return true;
    if (ev === "wheel-up") return false;
    if (ev === "scroll") return on && Number(gap) <= TAIL_PX;
    return on;
  }

  // Which consoles the reader's own send armed, so the page's scroll handler can tell "he is reading his own turn"
  // from "a clamp after a rebuild". The next send arms the next turn's console; the old one is left as he left it.
  function arm(state, turnId, on = true) {
    if (!state.ownTail) state.ownTail = new Set();
    const id = String(turnId == null ? "" : turnId);
    if (!id) return false;
    if (on) state.ownTail.add(id);
    else state.ownTail.delete(id);
    return Boolean(on);
  }

  function armed(state, turnId) {
    return Boolean(state.ownTail && state.ownTail.has(String(turnId == null ? "" : turnId)));
  }

  root.wtTurnOwnSend = { SEND, ORIGIN_KINDS, TAIL_PX, originKind, isOwnSend, focus, tailNext, arm, armed };
})(globalThis);
