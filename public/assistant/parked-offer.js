// assistant/parked-offer.js - the parked card's three actions, drawn where the card is read and posted as the queue
// write each one names.
//
// THE GAP THIS FILE CLOSES (queue row 1791). POST /api/assistant/parked-card (PR #1813, v3.91.0) files ONE card
// listing every row parked on a person or a permission, and every action on that card already knows the exact queue
// write it means: `write: null` for leave parked, `{action: "state", state: "queued"}` for unpark and
// `{action: "delete"}` for drop. What the card did not have was a surface: the reader read it in the alerts pane and
// then walked to the Queue tab to act. This file draws those three presses beside the card and posts exactly the
// write each one carries.
//
// WHAT IT DELIBERATELY DOES NOT DO.
//   - It invents no fourth answer. The buttons are the card's own `choices`, in the card's own order and with the
//     card's own labels: a card that carried two actions would draw two, and a card that carried none draws none.
//   - It makes `drop` hard to hit by accident. Drop deletes a row's RECORD, so it is drawn last (the order the card
//     filed it), never as the primary button, and its first press only ASKS: the card's own text says what the second
//     press would delete. `leave parked` is first because it is the answer that writes nothing.
//   - It writes nothing beyond the write a press names. `leave parked` posts no request at all, and says so.
//   - It never names the person a row waits on. The card's own words are `a person` (lib/idle-queue.js
//     `classifyPark`), and this file adds no name, no @-mention, no ticket, no mail and no comment anywhere: the
//     sentences it writes are made of the row's id, its assistant and the STATE the queue answered. The no-ping match
//     is test/parked-card-press.test.js and tools/verify-parked-card-press.mjs.
//
// IT UPDATES FROM THE QUEUE, NOT FROM A GUESS. Every press first READS the row it is about
// (GET /api/assistant/queue?assistantId=<id>&row=<n>), then posts only when the row is not already in the state the
// action means, then quotes the state the QUEUE answered with. That is what makes a second press harmless: it reads
// `queued`, writes nothing, and says so, so nothing is doubled.
//
// WHY A FACTORY. public/assistant.js is one IIFE, so its helpers are not page-wide names. This file declares one
// thing - a factory, the same contract public/assistant/watches.js uses - and public/index.html loads it before
// assistant.js, which calls it once and hands its helpers in.
//
// IT REACHES OUT FOR (handed in by public/assistant.js at load):
//   esc       the page's escaper
//   apiFetch  the page's read helper (a Response, like window.fetch)
//   asPost    the page's POST helper: it applies the assistant state the route answers with, so the pane's repaint
//             reads the server's own state and never an optimistic copy of it.

window.WMApp = window.WMApp || {};
window.WMApp.parkedOffer = function parkedOffer(deps) {
  "use strict";
  const { esc, apiFetch, asPost } = deps || {};
  const QUEUE_PATH = "/api/assistant/queue";

  // The sentence a press leaves in the CARD'S OWN TEXT, per card id. It is kept here rather than written into the
  // alert: the card is the panel's record (lib/assistant.js `fileParkedCard`), and a surface that rewrote it would be
  // editing the record it is reading. A repaint of the pane keeps this map, because the map outlives the repaint.
  const said = new Map();
  // The cards whose `drop` press has been asked once. Cleared by any other press and by the drop itself, so a reader
  // who changed their mind is never one press from a deletion.
  const armed = new Set();

  const clip = (text, max) => {
    const s = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
    return s.length > max ? `${s.slice(0, Math.max(0, max - 1))}...` : s;
  };
  const textOf = (err) => String((err && err.message) || err || "the write was refused");

  const choicesOf = (a) => (Array.isArray(a && a.choices) ? a.choices.filter((c) => c && typeof c === "object") : []);
  const rowsOf = (a) => (Array.isArray(a && a.rows) ? a.rows : []).filter((r) => r && r.id);
  const where = (r) => `#${r.id}${r.assistantId ? ` (${r.assistantId})` : ""}`;
  const labelOf = (c) => String(c.label || c.value || "").trim() || String(c.value || "");
  const headOf = (c) => String(labelOf(c).split(" - ")[0] || c.value || "").trim();

  /**
   * Is this alert a PARKED OFFER: one card, a `rows` list, and OBJECT choices that each carry the queue write its
   * press means? A parked QUESTION's choices are strings and its press settles a run, so the two shapes can never be
   * read as one another; a card carrying no write on any choice is not an offer, whatever else it looks like.
   */
  function isParkedOffer(a) {
    if (!a || typeof a !== "object") return false;
    if (!rowsOf(a).length) return false;
    const choices = choicesOf(a);
    return choices.length > 0 && choices.every((c) => typeof c.value === "string" && "write" in c);
  }

  /** What the card's own answer currently reads, or "" before the first press. */
  function saidText(a) {
    const hit = said.get(String((a && a.id) || ""));
    return hit ? hit.text : "";
  }

  // What a press will do, in the button's own title. The destructive one says what it deletes, because that is the
  // difference between it and the two safe ones.
  function titleOf(c, isArmed) {
    const write = c.write && typeof c.write === "object" ? c.write : null;
    if (!write) return "writes nothing: the row stays parked, no trigger in this panel will start it, and nobody is told";
    if (String(write.action || "").trim() === "delete") {
      return isArmed
        ? "the second press: this deletes the row's record from the queue, and it cannot be undone"
        : "deletes the row's record from the queue - the first press only asks, and the card says so";
    }
    return `writes ${String(write.action || "").trim()}${write.state ? ` ${String(write.state)}` : ""} to the queue, then reads the row's state back`;
  }

  /**
   * The three presses and the card's own answer, as one block beside the card.
   *
   * The labels are the card's own words, exactly as filed, and the order is the card's own order: this file adds no
   * answer and moves none. The one thing it adds to the drawing is the `drop` marking, so the reader can see which of
   * the three deletes a record before pressing anything.
   */
  function parkedOfferActions(a) {
    if (!isParkedOffer(a)) return "";
    const isArmed = armed.has(String((a && a.id) || ""));
    const buttons = choicesOf(a)
      .map((c) => {
        const danger = String((c.write && c.write.action) || "").trim() === "delete";
        return `<button type="button" data-as-parkedact="${esc(c.value)}" data-id="${esc(a.id)}"${danger ? ' data-destructive="true"' : ""} title="${esc(titleOf(c, isArmed))}">${esc(labelOf(c))}</button>`;
      })
      .join("");
    return `<div class="as-choices as-offer" role="group" aria-label="the answers to a park, in the order the card filed them">${buttons}</div><div class="as-hint as-offer-said" data-as-offer-said="${esc(a.id)}">${esc(saidText(a))}</div>`;
  }

  /** Remember the answer for one card, and hand the same sentence back to the caller. */
  function remember(a, text) {
    const id = String((a && a.id) || "");
    const kept = clip(text, 700);
    if (id) {
      said.set(id, { text: kept, at: Date.now() });
      if (said.size > 40) said.delete(said.keys().next().value);
    }
    return kept;
  }

  /** One row's own record, read from the queue that holds it: `{state}` or `{gone}` or `{error}`. */
  async function readRow(row) {
    if (!row.assistantId) return { error: `${where(row)} names no assistant in this card, so there is no queue to read it from` };
    const url = `${QUEUE_PATH}?assistantId=${encodeURIComponent(row.assistantId)}&row=${encodeURIComponent(row.id)}`;
    let r = null;
    try {
      r = await apiFetch(url);
    } catch (err) {
      return { error: `${where(row)} could not be read: ${textOf(err)}` };
    }
    if (!r || !r.ok) {
      // A 404 from the one-row read is the queue saying it does not carry that row (routes/assistant-queue.js answers
      // `no task #N in <name>'s queue`): the row is gone, and a press that says so is the honest answer.
      if (r && Number(r.status) === 404) return { gone: true };
      return { error: `${where(row)} could not be read: HTTP ${(r && r.status) || "?"}` };
    }
    const d = await r.json().catch(() => ({}));
    const hit = ((d && d.queue && Array.isArray(d.queue.tasks) ? d.queue.tasks : []) || []).find((t) => Number(t.id) === Number(row.id)) || null;
    return hit ? { state: String(hit.state || "") } : { gone: true };
  }

  /** The state the QUEUE's own answer carries for one row, after a write. "" when it no longer lists the row. */
  function stateAfter(d, id) {
    const tasks = d && d.queue && Array.isArray(d.queue.tasks) ? d.queue.tasks : [];
    const hit = tasks.find((t) => Number(t.id) === Number(id)) || null;
    if (hit) return String(hit.state || "");
    // The queue's answer is the one that says where the row is: a row it no longer lists is GONE, and a `task` in the
    // same answer is the record the write produced (on a delete that is the row that left). Only an answer with no
    // queue view at all falls back to it.
    if (d && d.queue && Array.isArray(d.queue.tasks)) return "";
    if (d && d.task && Number(d.task.id) === Number(id)) return String(d.task.state || "");
    return "";
  }

  /**
   * One press. `value` is the card's own `choice.value`, so the write posted is the write the card filed - this file
   * maps no value to an action of its own.
   *
   * Answers the sentence it left in the card's text, and never throws for a refused write: a refusal is something the
   * card has to say, not something that leaves the pane blank.
   */
  async function press(a, value) {
    const id = String((a && a.id) || "");
    const choice = choicesOf(a).find((c) => String(c.value) === String(value)) || null;
    if (!choice) return remember(a, `nothing was written: this card carries no "${String(value)}" answer, and this surface adds none of its own`);
    const rows = rowsOf(a);
    const write = choice.write && typeof choice.write === "object" ? choice.write : null;
    const action = String((write && write.action) || "").trim();
    const want = String((write && write.state) || "").trim();
    // WAS THIS DROP ALREADY ASKED? Read before anything is cleared, because the second press is the one that writes.
    const wasArmed = armed.has(id);
    // A PRESS ON ANY OTHER ANSWER DISARMS A DROP: a reader who changed their mind is not one press from a deletion.
    if (!(action === "delete" && wasArmed)) armed.delete(id);

    // LEAVE PARKED WRITES NOTHING, and says so: that is the answer it is for, and a press that wrote nothing must
    // read back as one.
    if (!write) {
      return remember(
        a,
        `${headOf(choice)}: nothing was written, and ${rows.map(where).join(", ")} ${rows.length === 1 ? "stays" : "stay"} parked. No trigger in this panel will start ${rows.length === 1 ? "it" : "them"}, and nobody was told about this press`,
      );
    }

    // DROP DELETES A ROW'S RECORD, so its first press only asks. The question is in the card's own text, because that
    // is where the reader is looking, and the second press is the one that writes. The question names only the rows
    // that are STILL in their queue, read from the queue itself: asking about a row another press already removed
    // would be a question with nothing behind it.
    if (action === "delete" && !wasArmed) {
      armed.add(id);
      const live = [];
      const asked = [];
      for (const row of rows) {
        const before = await readRow(row);
        if (before.error) asked.push(before.error);
        else if (before.gone) asked.push(`${where(row)} is not in that queue any more`);
        else live.push(where(row));
      }
      if (!live.length) return remember(a, `nothing was written: ${asked.join("; ")}, so there is nothing to drop`);
      return remember(
        a,
        `drop was asked and nothing was deleted: a second press deletes ${live.join(", ")} from the queue, and a deleted row's record cannot be brought back`,
      );
    }
    // The ask is SPENT: a third press asks again rather than deleting on a question the reader answered long ago.
    if (action === "delete") armed.delete(id);

    const answers = [];
    let wrote = 0;
    for (const row of rows) {
      const before = await readRow(row);
      if (before.error) {
        answers.push(before.error);
        continue;
      }
      if (before.gone) {
        answers.push(`${where(row)} is not in that queue any more, so nothing was written`);
        continue;
      }
      if (action === "state" && want && before.state === want) {
        answers.push(`${where(row)} already reads ${want}, so this press wrote nothing and no second row was created`);
        continue;
      }
      // THE REASON A PARK STOPS BEING ONE. It carries the blocker the CARD named (`a person`, `permission rw_...`)
      // and nothing else: a queue row is a record, and this is the sentence the move is remembered by.
      const because = before.state ? `it had been ${before.state} on ${row.blocker && row.blocker.label ? row.blocker.label : "a person"}` : "it had been waiting";
      const body = { assistantId: row.assistantId, action, id: row.id, ...(want ? { state: want } : {}) };
      if (action === "state") body.reason = `the reader answered this card: unparked by hand, ${because}`;
      let d = null;
      try {
        d = await asPost(QUEUE_PATH, body);
      } catch (err) {
        answers.push(`${where(row)} was refused: ${textOf(err)}`);
        continue;
      }
      wrote += 1;
      const after = stateAfter(d, row.id);
      answers.push(after ? `${where(row)} was ${before.state || "there"} and the queue now reads ${after}` : `${where(row)} is gone from the queue, and the queue's own answer no longer lists it`);
    }

    const verb = action === "delete" ? "drop deleted" : "unpark wrote";
    const which = wrote === rows.length ? (rows.length === 1 ? "the row" : `all ${rows.length} rows`) : `${wrote} of ${rows.length} rows`;
    const head = wrote ? `${verb} ${which}: ${answers.join("; ")}` : `nothing was written: ${answers.join("; ")}`;
    return remember(a, head);
  }

  return { isParkedOffer, parkedOfferActions, press, saidText, reset: () => { said.clear(); armed.clear(); } };
};
