// board/replies/render.js - WHAT THE CARD SHOWS about a queue and an editor: the face of a press in flight, the two
// offers Enter obeys, the held-reply line and the editor it opens into, and the click-away that can only revert.
//
// One of the four pieces of public/board/replies.js (row 1271's split), loaded by public/index.html before
// /board/replies.js. Classic scripts, one global scope: every name here is the page-wide binding it always was.
//
// WHAT IS HERE
//
//   the press face  paintQueueWait: the Queue reply button off, the box read-only, "queued, waiting" in its place. The
//                   card's render draws the SAME face from the same predicate, so a repaint cannot reopen a box
//                   mid-press.
//   the offers      queueOfferedFor, steerOfferedFor: whether the card is offering Queue reply or Steer turn right now,
//                   which is what makes Enter and Ctrl/Cmd+Enter mean what the button means.
//   the held line   queuedEditFor and ghostTurnHtml: one held reply on the card, its age, its chips, and the textarea
//                   that takes the line's place while it is open.
//   the editor      openQueuedEdit, saveQueuedEdit, cancelQueuedEdit, revertEditOnClickAway: an edit is committed only
//                   by Enter or Save, and a click away can only revert it.
//
// WHAT IT REACHES OUT FOR (by name, at call time): state.replyEdit, state.replySent; replyQueued, takeQueuedReply,
// queuePressInFlight, queueWaitPhrase, cancelHeldReply, postHeldReply (queue.js); renderConversation, growReplyBox,
// esc, fmtDur, linkifyText, attachmentChipsFor (public/app.js and board/attachments.js).

// The face of a press that is still IN FLIGHT, applied to the live DOM: the Queue reply button off, the box
// read-only and the note saying "queued, waiting". A press applies it when it claims the thread and takes it off
// when it settles; the card's render draws the same face from queuePressInFlight, so a repaint cannot reopen a box
// mid-press. Once the press has settled the box is OPEN - a reply being held is no reason to refuse the next
// message - and the note counts what is held instead.
function paintQueueWait(thread) {
  const inFlight = queuePressInFlight(thread);
  const held = replyQueued(thread).filter((e) => e && e.state !== "parked").length;
  const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
  const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`);
  const btn = card?.querySelector("[data-queue-reply]");
  if (btn) {
    btn.disabled = inFlight;
    if (inFlight) btn.setAttribute("aria-disabled", "true");
    else btn.removeAttribute("aria-disabled");
  }
  if (box) {
    box.setAttribute("contenteditable", inFlight ? "false" : "true");
    if (inFlight) box.setAttribute("aria-readonly", "true");
    else box.removeAttribute("aria-readonly");
    box.classList.toggle("queued-waiting", inFlight);
    // The placeholder is the renderer's, kept beside the live one on data-ph-idle: the closed face borrows the box
    // for one task, it does not own the sentence the box goes back to.
    if (box.dataset && box.dataset.phIdle != null) box.dataset.ph = inFlight ? queueWaitPhrase() : box.dataset.phIdle;
  }
  const note = card?.querySelector("[data-queue-wait]");
  if (note) {
    note.hidden = !inFlight && !held;
    note.textContent = inFlight ? "queued, waiting" : held ? `${held} queued` : "";
  }
  return inFlight;
}
// Is the Queue reply button offered for this card right now? It is drawn for two reasons - a turn is running, or
// a finished turn whose subagents are still out - and Enter means the same thing as that button. Asking the page
// where the card drew it is what keeps the gesture and the button from ever disagreeing about whether there is
// anything to hold: no button, nothing to wait for, so Enter sends.
function queueOfferedFor(box) {
  return Boolean(box && box.closest(".reply")?.querySelector("[data-queue-reply]"));
}
// Is the Steer turn button offered for this card right now? It is drawn while a turn is live on the thread, and
// Ctrl/Cmd+Enter means the same thing as that button - the same question asked of the same markup.
function steerOfferedFor(box) {
  return Boolean(box && box.closest(".reply")?.querySelector("[data-steer]"));
}
// The held reply the reader has open in its own editor, if any. One editor at a time, and it names the entry by the
// entry's own `at` — which is the identity everything here works in: a save writes back to that one entry, and an
// edit never becomes a new queue entry with a new timestamp.
function queuedEditFor(thread) {
  const edit = state.replyEdit;
  if (!edit) return null;
  return thread && edit.thread !== thread ? null : edit;
}
// One held reply on the card: the badge, the age it has been waiting and the line saying when it goes out. Its text
// is a ghost line — or, when this is the entry the reader has open, a textarea in that line's place, seeded with the
// entry's text and nothing else about the card moved. The age is the entry's own `at` either way, so an edit does not
// restart the clock: editing is not re-queueing.
function ghostTurnHtml(thread, q, edit, freeToSend) {
  // The head is the same for a held reply and for the one being edited — the badge, the age counting from the entry's
  // own `at`, the line saying when it goes out, and the × that takes this ONE entry back (usable while it is being
  // edited: the removal closes the editor with it).
  const head = (when, editing) =>
    `<div class="ghost-turn${editing ? " editing" : ""}"><div class="ghost-head mono"><span class="ghost-badge">queued</span><span class="queue-ago" data-queued-at="${q.at}">${fmtDur(Date.now() - q.at)}</span><span class="dimmer">${when}</span><button class="ghost-cancel" type="button" data-queue-cancel="${esc(thread)}" data-queue-cancel-at="${q.at}" title="cancel this queued reply — it will not be sent, and if the reply box is empty its text comes back as your draft" aria-label="cancel this queued reply for ${esc(thread)}">✕</button></div>`;
  // The entry's own files, under its text: the same chip the composer drew, opening the same path. They are
  // drawn from the ENTRY, never from the composer, so a file staged later cannot appear in this bubble.
  const chips = q.attachments?.length
    ? `<div class="ghost-chips">${attachmentChipsFor(q.attachments)}</div>`
    : "";
  // A PARKED entry: the panel could not start it and will not ask again. It keeps its place, its words and its age,
  // and offers the two honest actions - Retry (the panel revives the record) or the × (cancel it).
  if (q.state === "parked") {
    const why = q.why || "the panel could not start a turn for it";
    return `<div class="ghost-turn parked"><div class="ghost-head mono"><span class="ghost-badge parked">not sent</span><span class="queue-ago" data-queued-at="${q.at}">${fmtDur(Date.now() - q.at)}</span><span class="dimmer" title="${esc(why)}">parked — ${esc(why)}</span><button class="ghost-retry" type="button" data-queue-retry="${esc(thread)}" data-queue-retry-id="${esc(q.heldId || "")}" data-queue-retry-at="${q.at}" title="try this held reply once more">Retry</button><button class="ghost-cancel" type="button" data-queue-cancel="${esc(thread)}" data-queue-cancel-at="${q.at}" title="cancel this held reply — it will not be sent" aria-label="cancel this held reply for ${esc(thread)}">✕</button></div><div class="ghost-prompt">${linkifyText(q.text)}</div>${chips}</div>`;
  }
  if (!edit || edit.at !== q.at) {
    return `${head("sends when the current turn finishes", false)}<div class="ghost-prompt" data-edit-queued-open="${q.at}" data-edit-thread="${esc(thread)}" role="button" tabindex="0" title="click to edit this held reply">${linkifyText(q.text)}</div>${chips}</div>`;
  }
  // An editor is open on this entry, so the line above it cannot keep promising a send: while the reader is in the
  // box this reply is held, and the card says which hold it is — still waiting for the turn and its subagents, or free
  // to go the moment it is saved.
  const when = freeToSend
    ? "the turn has finished — this held reply waits for your edit; save and it goes"
    : "editing — it is not sent while you edit it; save sends it, Escape leaves it as it was";
  return `${head(when, true)}<div class="ghost-edit" data-edit-for="${q.at}"><textarea class="ghost-edit-box mono" data-edit-queued="${q.at}" data-edit-thread="${esc(thread)}" rows="2" spellcheck="false" aria-label="edit this held reply">${esc(edit.text)}</textarea><div class="ghost-edit-actions mono"><button class="btn-edit-save" type="button" data-edit-save="${q.at}" data-edit-thread="${esc(thread)}" title="save this edit — the held reply becomes this text (Enter)">Save</button><button class="btn-edit-cancel" type="button" data-edit-cancel="${q.at}" data-edit-thread="${esc(thread)}" title="leave this held reply exactly as it was (Escape)">Cancel</button></div></div>${chips}</div>`;
}
// Open the editor on one held reply, named by its own `at`. The text it opens on is remembered, so Escape, Cancel and
// a click away all put that entry back exactly as it was: nothing the reader did not save can reach the queue. One
// editor at a time — opening another leaves the first as it was.
function openQueuedEdit(thread, at) {
  const entry = replyQueued(thread).find((e) => e && e.at === at);
  if (!entry) return false;
  const already = queuedEditFor(null);
  if (already && (already.thread !== thread || already.at !== at)) cancelQueuedEdit(already.thread, already.at);
  state.replyEdit = { thread, at, original: entry.text, text: entry.text };
  renderConversation(thread);
  const box = document.querySelector(`.ghost-edit-box[data-edit-queued="${at}"][data-edit-thread="${CSS.escape(thread)}"]`);
  if (box) {
    box.focus({ preventScroll: true });
    growReplyBox(box);
    // The caret goes to the end: the reader clicked a held line to add to it, not to retype it.
    try {
      box.setSelectionRange(box.value.length, box.value.length);
    } catch {
      /* not a text field any more: nothing to place */
    }
  }
  return true;
}
// Save the edit to the ONE entry it belongs to, found by its `at`: not a new queue entry, and not the thread's whole
// queue. The entry keeps its place and its `at`, so its age carries on from when it was first held. Enter or the Save
// button is the only thing that commits an edit — nothing here sends.
function saveQueuedEdit(thread, at) {
  const edit = queuedEditFor(thread);
  if (!edit || edit.at !== at) return false;
  const box = document.querySelector(`.ghost-edit-box[data-edit-queued="${at}"][data-edit-thread="${CSS.escape(thread)}"]`);
  const text = String(box ? box.value : edit.text).trim();
  state.replyEdit = null;
  const q = replyQueued(thread);
  const i = q.findIndex((e) => e && e.at === at);
  if (i < 0) {
    // The entry left the queue while the editor was open (the × stays usable mid-edit): there is nothing to write to.
    renderConversation(thread);
    return false;
  }
  if (!text) {
    // An empty box is the reader saying the same thing the × says: that entry goes. Taken out by the same removal, so
    // the queue has one way out rather than two — and nothing is sent.
    const gone = takeQueuedReply(thread, at);
    // The panel's copy goes with it: a hold left `held` there would be started by the panel's own replay, which is
    // exactly the message the reader just withdrew.
    cancelHeldReply(gone);
    renderConversation(thread);
    const warn = document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`);
    if (warn) warn.textContent = "that held reply was saved empty — it is gone, and nothing was sent";
    void drainReplyQueue(thread);
    return true;
  }
  q[i] = { ...q[i], text };
  state.replyQueue.set(thread, q);
  // The panel's record carries the words it will start a turn with, so an edit that stays only in this tab would be
  // undone by a restart: the new text goes to the record too, and a record already claimed answers "sending", which
  // the card would show anyway.
  if (q[i].heldId || q[i].recordId) postHeldReply(thread, q[i], { action: "edit" });
  renderConversation(thread);
  // Sendable again the moment the edit is saved: if the turn and its subagents are already done, the drain sends it
  // now; if they are not, it stays held exactly as it was and goes when they finish.
  void drainReplyQueue(thread);
  return true;
}
// Leave the edit: the entry goes back to the text it had when the editor opened, and nothing else on the card moves.
// This is what Escape and Cancel do, and what clicking away does.
function cancelQueuedEdit(thread, at) {
  const edit = queuedEditFor(thread);
  if (!edit || (at && edit.at !== at)) return false;
  state.replyEdit = null;
  renderConversation(thread);
  return true;
}
// Clicking anywhere outside the open editor means the same one thing every time: REVERT — exactly what Escape means.
// An edit is therefore only ever committed by Enter or Save, an accidental click can never write text the reader had
// not finished, and no click can send anything. The editor's own box and buttons are not "away".
function revertEditOnClickAway(target) {
  const edit = state.replyEdit;
  if (!edit) return false;
  if (target && target.closest && target.closest(`.ghost-edit[data-edit-for="${edit.at}"]`)) return false;
  return cancelQueuedEdit(edit.thread, edit.at);
}
