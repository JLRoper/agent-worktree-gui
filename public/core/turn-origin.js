// core/turn-origin.js - ONE fact about who wrote a turn, and the four readers that used to answer it differently.
//
// THE FACT. A turn is a PERSON's when a person typed its words into a reply box, and a MACHINE START otherwise. The
// panel records that in exactly two shapes, and this file is the one place they are read:
//
//   no record at all      the console's own box records no origin (lib/assistant/messages.js: "A reply the READER's
//                         own click sent has `origin: null`, and every automated writer records a kind"). Nothing to
//                         read is the reader's hand, and the head draws no chip for it.
//   by: "reader"          a door that knows who wrote the words says so (`/api/assistant/answer` passes
//                         `source: "reader"`), and lib/assistant/search.js `isReaderTurn` reads the same word on the
//                         server. One vocabulary, so a turn cannot be the reader's on the page and a machine's in the
//                         store.
//
// Everything else is a machine start, including a record this file has never seen: a writer the panel cannot name is
// not evidence of the reader's hand (the same rule search.js states for the same reason - guessing "reader" is what
// put a watch's own sentences in the reader's list).
//
// WHY IT IS A MODULE. Four readers used to answer "did a person write this turn" for themselves, and two of them
// answered it from the ABSENCE of a record while a third sent machine turns with no record at all:
//
//   public/core/turn-fold.js       the newest turn opens only when it is the reader's - read `origin == null`
//   public/core/turn-own-send.js   only the reader's own send may move the page - read `origin == null` plus a stamp
//   public/board/replies/send.js   put `origin` on the wire only when its caller passed one
//   public/turns.js                drew the chip, and answered null for a turn with no origin
//
// A Continue press is the shape that broke it: `public/board/spawn.js` sends a canned sentence through the reply path
// with no origin, so the fold book called the resulting turn the reader's (it opened, as the newest turn) while the
// follow rule called it nobody's (no send stamp). One turn, two answers - because the record that would have decided
// it was never written. So the send path now WRITES one for every send that is not a person's, and every reader asks
// this file instead of asking absence.
//
// No DOM here. Published on globalThis as `wtTurnOrigin`; loaded before turn-fold.js, turn-own-send.js and app.js in
// public/index.html, imported by test/turn-origin.test.js and test/turn-scroll-owner.test.js.
(function (root) {
  "use strict";

  // The word a record uses for a person's own hand. It is the server's word too (lib/assistant/search.js READER_BY).
  const READER = "reader";

  // The kinds a PANEL CONTROL records when no person typed the words. A press is not a typist: the words are the
  // panel's, the press is a button, and the turn must arrive collapsed and move nothing.
  const CONTINUE = "continue-press"; // the not-running pill, and the "probe all stopped" sweep (CONTINUE_TEXT)
  const RETRY = "retry-press"; // the Retry on a settled turn's foot or on the spawn card
  const PANEL = "panel-press"; // the answer for a preset this file has not been taught: still a record, never absence

  // A record's kind, as one word. A bare string is its own kind (a writer that only ever wrote a name).
  function kindOf(origin) {
    if (origin == null) return "";
    if (typeof origin === "string") return origin.trim();
    if (typeof origin !== "object") return "";
    return String(origin.kind || "").trim();
  }

  // Who the record says wrote it, when it says: `by: "reader"` is the reader's hand and nothing else is.
  function writerOf(origin) {
    if (typeof origin === "string") return origin.trim();
    if (!origin || typeof origin !== "object") return "";
    return String(origin.by || "").trim();
  }

  // THE FACT. True only for a person's own words; false for every machine start, every press, and every record whose
  // writer this file cannot name.
  function readerWrote(origin) {
    if (origin == null) return true;
    const kind = kindOf(origin);
    const by = writerOf(origin);
    if (!kind && !by) return false; // an empty record is still a record, and it names nobody
    return by === READER;
  }

  // The same question about a turn: every caller here holds the turn, not the record.
  function isTyped(turn) {
    return readerWrote(turn && typeof turn === "object" ? turn.origin : turn);
  }

  // The record a panel control sends. `extra` carries what the chip's tooltip says (`via`: which control it was).
  function press(kind, extra = {}) {
    const k = String(kind || "").trim() || PANEL;
    const out = { kind: k };
    for (const [name, value] of Object.entries(extra || {})) {
      if (value === undefined || value === null || value === "") continue;
      out[name] = value;
    }
    return out;
  }
  const continuePress = (extra = {}) => press(CONTINUE, extra);
  const retryPress = (extra = {}) => press(RETRY, extra);

  root.wtTurnOrigin = {
    READER,
    CONTINUE,
    RETRY,
    PANEL,
    kindOf,
    writerOf,
    readerWrote,
    isTyped,
    press,
    continuePress,
    retryPress,
  };
})(globalThis);
