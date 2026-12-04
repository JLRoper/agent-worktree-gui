// The ONE answer a clarify card's choice presses: the body the route takes, the choices drawn beside it, and the
// receipt a card shows in place once the answer lands.
//
// WHY THIS FILE EXISTS. The Clarify popup could list a card and jump to its turn, but the controls that ANSWER it
// lived only on the turn - the one surface that sometimes fails to draw the card. So a card that was listed and
// unanswerable on its turn was answerable nowhere. The popup now draws the same choices the turn does and posts them
// through the same function the turn's control calls (public/app.js `answerRunQuestion`), and this module is the part
// the two surfaces share:
//
//   payload(card, value)     the exact body POST /api/jobs/answer takes - {id, answer, requestId}
//   choices(card)            the offered labels with the no-preference answer LAST, as the turn draws them
//   verdict(out)             what the route's answer MEANS: an answer, or a refusal that keeps the card
//   answered(card, outcome)  the card's record after its answer landed, in the store's own answered shape
//   receipt(answer, at)      one line: "answered: <label> - 15:42"
//
// TWO SURFACES, ONE ANSWER. A popup that built its own body, or its own idea of a refusal, could disagree with the
// turn's card about what the reader decided, and the reader would have no way to tell which one the run heard. So
// the decision lives here and both surfaces read it. The popup owns its RECEIPT and nothing else.
//
// PURE. No DOM, no fetch, and no clock except the one passed in. Node tests import this same file
// (test/clarify-popup-answer.test.js), and the popup (public/clarify-history.js) and the page (public/app.js) read
// it by name at call time.
(function (root) {
  "use strict";

  const clean = (v) => String(v ?? "").trim();
  const CARD = () => root.wtClarifyCards;
  const CHOICE = () => root.wtClarifyChoice;

  /** The card's identity, by the one rule every surface keys on (public/core/clarify-cards.js `idOf`). */
  function idOf(card) {
    const C = CARD();
    if (C && typeof C.idOf === "function") return C.idOf(card);
    return clean(card?.requestId || card?.key);
  }

  /** The turn the answer route names: the card's record, never the popup's display seq. */
  function turnIdOf(card) {
    return clean(card?.jobId || card?.turnId);
  }

  /** The gateway's prompt id, or null when the record kept none (the route then reads the turn's own prompt). */
  function requestIdOf(card) {
    return clean(card?.requestId) || null;
  }

  /**
   * The exact body POST /api/jobs/answer takes. A choice on a turn's card builds it here too, so the two surfaces
   * cannot post different shapes for the same decision. A multi-select question's answer travels as an ARRAY (the
   * clarify tool decodes a JSON array, lib/jobs/control.js), so one pressed choice on such a card is the one-item
   * array a single tick and Send posts - never a bare string the tool would have to guess at.
   */
  function payload(card, value) {
    const answer = Array.isArray(value) ? value.map((v) => String(v ?? "")) : String(value ?? "");
    return { id: turnIdOf(card), answer, requestId: requestIdOf(card) };
  }

  /**
   * The choices drawn on an open card: the labels the run offered, with the no-preference answer LAST. A card that
   * offers none has nothing to choose between, so it draws none and the reader answers it in words on its turn.
   */
  function choices(card) {
    const offered = (Array.isArray(card?.choices) ? card.choices : []).map((c) => String(c ?? "")).filter((c) => c.trim());
    if (!offered.length) return [];
    const C = CHOICE();
    if (C && typeof C.withNoPreference === "function") return C.withNoPreference(offered);
    return [...offered, "Doesn't matter"];
  }

  /** Whether a value is the no-preference answer (the turn's card draws it in its own dashed shape). */
  function isNoPreference(value) {
    const C = CHOICE();
    return C && typeof C.isNoPreference === "function" ? C.isNoPreference(value) : false;
  }

  /** "15:42": the time a receipt prints. Local time, because the reader was there. */
  function clockText(at) {
    const ms = typeof at === "number" ? at : Date.parse(String(at || ""));
    if (!Number.isFinite(ms)) return "";
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /** The receipt a card shows in place of its choices: the answer the reader gave, and when. */
  function receipt(answer, at) {
    const said = clean(answer) || "(no answer recorded)";
    const when = clockText(at);
    return `answered: ${said}${when ? ` - ${when}` : ""}`;
  }

  /**
   * What the answer route's reply MEANS. `ok` is an answer; anything else is a refusal, and a refusal is never an
   * answer: the card stays answerable and the sentence is drawn under it. `askerGone` is carried through for a route
   * that reports nobody is collecting answers any more, so a press that cannot land says so instead of pretending.
   */
  function verdict(out, { now = Date.now() } = {}) {
    const o = out && typeof out === "object" ? out : {};
    if (o.ok === true) {
      const ms = Number.isFinite(Number(now)) ? Number(now) : Date.now();
      return {
        ok: true,
        answer: clean(o.answer),
        at: new Date(ms).toISOString(),
        ms,
        via: clean(o.mode) === "reply" ? "reply" : "",
        by: clean(o.by) || "the reader",
      };
    }
    const askerGone = o.askerGone === true || clean(o.code) === "asker_gone";
    return {
      ok: false,
      askerGone,
      code: clean(o.code) || null,
      keepsCard: true,
      text:
        clean(o.error) ||
        (askerGone
          ? "the asker is gone - nobody is collecting answers for this question, so the card is still waiting"
          : "the panel refused the answer, so the card is still waiting"),
    };
  }

  /** The card's record once its answer landed: the store's answered shape, so a repaint reads it as one row. */
  function answered(card, outcome) {
    const v = outcome && typeof outcome === "object" ? outcome : {};
    return {
      ...card,
      state: "answered",
      status: "answered",
      answer: clean(v.answer),
      answeredAt: v.at || null,
      answeredBy: clean(v.by) || "the reader",
      via: clean(v.via) || "",
    };
  }

  /**
   * The store's rows with a just-answered card kept as its receipt while the store catches up. The answer route
   * answers the prompt before the store has written the record (a delivery that becomes a reply writes it after its
   * turn starts), so a read landing in that window must not put a live box back in front of the reader. The store
   * wins the moment it calls the row settled, and a receipt older than `maxMs` is dropped rather than standing
   * forever.
   */
  function withReceipts(rows, receipts, { now = Date.now(), maxMs = 120_000 } = {}) {
    const held = receipts instanceof Map ? receipts : new Map();
    const list = Array.isArray(rows) ? rows : [];
    if (!held.size) return list;
    const at = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    const keep = Math.max(0, Number(maxMs) || 0);
    return list.map((row) => {
      const id = idOf(row);
      const one = id ? held.get(id) : null;
      if (!one) return row;
      const state = clean(row?.state || row?.status);
      const fresh = at - (Number(one.ms) || 0) <= keep;
      if (state !== "open" || !fresh) {
        held.delete(id);
        return row;
      }
      return answered(row, one);
    });
  }

  root.wtClarifyAnswerCard = {
    idOf,
    turnIdOf,
    requestIdOf,
    payload,
    choices,
    isNoPreference,
    clockText,
    receipt,
    verdict,
    answered,
    withReceipts,
  };
})(typeof window !== "undefined" ? window : globalThis);
