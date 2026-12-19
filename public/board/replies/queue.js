// board/replies/queue.js - THE HELD REPLY and the queue that owes it a turn: the entry a press makes, the panel's own
// record of it, the reconcile, the drain, and the two ways an entry goes.
//
// One of the four pieces of public/board/replies.js (row 1271's split), loaded by public/index.html before
// /board/replies.js. Classic scripts, one global scope: every name here is the page-wide binding it always was.
//
// WHAT IS HERE
//
//   the entry       heldRecordId, queueReply, postHeldReply: one press is one entry, named as it is made, and written
//                   through to the panel BEFORE any turn is accepted.
//   the record      cancelHeldReply, retryHeldReply, loadHeldReplies, acceptHeldReply, applyHeldReplies, heldIdFor:
//                   the panel's copy of what this tab holds, and the one acceptor that starts a turn for it.
//   the press       queueReplyFromBox, queuePressInFlight, pressSettled: the flight a Queue reply press claims, which
//                   is what keeps a double press from holding twice.
//   the counts      queueWaitingOn, replyQueued, heldReplyBlocked, replyTakenByDrain, markReplySent,
//                   clarifyReaskRecord: what the card counts, what the drain may send, and what a queued clarify re-ask
//                   tells its own store.
//   the ways out    takeQueuedReply, cancelQueuedReply: one removal, so "it goes" means one thing.
//   the drain       drainReplyQueue: one entry per pass, the next only when that turn ends.
//   the liveness    childrenOut, threadBusy: a thread is busy while its turn runs OR its children are still out.
//
// queueWaitPhrase lives here because the sentence is the queue's; paintQueueWait, which writes it on the box, is in
// render.js.
//
// WHAT IT REACHES OUT FOR (by name, at call time): state.replyQueue, state.replyEdit, state.replySent, state.replyPress,
// state.jobs, state.replyDrafts, subagentFallback; apiFetch (core/transport.js); readBox, writeBox, addAttachments,
// setAttachments, renderChips (board/attachments.js and board/paste-chips.js); clearSentDraft and replyBoundTo
// (drafts.js); renderConversation, paintQueueWait (render.js), sendReply (send.js), and public/app.js's own turnLive
// and focus helpers.

// EVERY PRESS OWNS ITS RECORD'S ID. Until the panel's answer came back an entry had only `at`, so the reconcile could
// recognise a record for this page's press only while that record was still WAITING: a record the panel had already
// SETTLED by the time the page read its view (the panel's own drain on "a hold arrived", a boot repair after a restart,
// or another tab's press) was skipped by the add path and matched no entry, so the chip stayed on the card - and in the
// "N queued" beside the box - about a message that had already gone out as a turn. The page therefore names the record
// as it makes the entry and sends that id with the add: the entry is bound to its record from birth, the store is
// idempotent by id (a retried POST is still one record), and the record's own claim still decides who starts the turn.
function heldRecordId() {
  let rnd = "";
  try {
    rnd = String(globalThis.crypto?.randomUUID?.() || "").replace(/-/g, "");
  } catch {
    /* no crypto on this page: the clock and the dice are identity enough for one tab's own record */
  }
  if (rnd.length < 12) rnd = `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  // A `p` prefix keeps a page's names apart from the store's own eight-character random ones.
  return `p${rnd.slice(0, 11)}`;
}
// A reply typed while the agent is still working: hold it and start it the moment that turn ends, so
// Hermes never sees a second session on the same thread at once (which it answers with "busy").
//
// The hold is written to the PANEL as well as to this page (POST /api/held-replies, action add) BEFORE any turn is
// accepted: this Map is one tab's memory, and a panel bounce, a reloaded tab or a dead node process used to drop the
// words and leave the attachments it named as files nothing pointed at. The record's id rides on the entry
// (`heldId`), so the drain can ask the panel to start THAT record and a replay by the panel cannot start it twice
// (the record's claim is the one thing only one caller can win). A POST that failed leaves the entry with no id, and
// the drain then sends it exactly as this page always did - a panel that cannot store a hold must not also lose it.
function queueReply(thread, text, attachments = [], { origin = null } = {}) {
  const q = state.replyQueue.get(thread) || [];
  // `at` is this entry's identity — the × and the drain both key on it — so two replies held in the same
  // millisecond still get one each: the stamp is nudged until it is unique within this thread's queue.
  let at = Date.now();
  while (q.some((entry) => entry && entry.at === at)) at += 1;
  // The files travel WITH the entry. They leave the composer's staged set in the same breath: a chip that
  // stayed there would attach the same file to the next message as well, and a send would carry it twice.
  const files = (Array.isArray(attachments) ? attachments : []).filter((a) => a && a.path);
  // `origin` is for a message this page queued rather than the reader typed: the clarify popup's re-ask names itself
  // `clarify-reask`, so the turn it starts is never counted as an answer to the question it asks again - in this tab,
  // in another one, or in the panel's own replay. A typed reply has none, exactly as before.
  // `recordId` is this press's record on the panel, named HERE rather than by the answer: the panel may settle that
  // record before its answer lands, and an entry with no id could not be recognised as that record (heldRecordId).
  const entry = { text, at, attachments: files, recordId: heldRecordId(), ...(origin && typeof origin === "object" ? { origin } : {}) };
  q.push(entry);
  state.replyQueue.set(thread, q);
  postHeldReply(thread, entry);
  if (files.length) {
    const held = new Set(files.map((a) => a.path));
    setAttachments(thread, attachmentsFor(thread).filter((a) => !held.has(a.path)));
    renderChips(thread);
  }
  renderConversation(thread);
  return entry;
}
// The write-through that makes a held reply outlive this tab. Resolves to the panel's record (with its id) or null.
// Kept on the entry so the drain can await it instead of guessing: `entry.held`.
// The id travels on the ADD as well: it is the entry's own name for its record (heldRecordId), so a record the panel
// settles before this answer lands is still recognized as this entry's, and a retried POST is the same record.
function postHeldReply(thread, entry, { action = "add" } = {}) {
  const id = entry.heldId || entry.recordId || null;
  const body =
    action === "add"
      ? { action, ...(id ? { id } : {}), thread, text: entry.text, attachments: entry.attachments || [], at: entry.at, ...(entry.origin ? { origin: entry.origin } : {}) }
      : { action, id, text: entry.text };
  entry.held = apiFetch("/api/held-replies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
    .then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok || !d.reply) return null;
      entry.heldId = d.reply.id;
      return d.reply;
    })
    .catch(() => null);
  return entry.held;
}
// A hold the reader took back, or saved empty: the record is cancelled on the panel too, or the panel's own replay
// would start a message the reader had already withdrawn. Best effort - the page's answer is the removal it already
// made, and a cancel that arrives too late is answered `sending`/`sent`, which the next reconcile shows.
function cancelHeldReply(entry) {
  // The id the entry was BORN with counts: a press taken back while its add is still in flight would otherwise leave a
  // held record on the panel for a message the reader withdrew, and the panel's own replay would start it.
  const id = entry && (entry.heldId || entry.recordId);
  if (!id) return Promise.resolve(null);
  return apiFetch("/api/held-replies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "cancel", id }),
  }).catch(() => null);
}
// The Retry on a PARKED record (the panel could not start its turn and will not ask again). Only the panel may
// revive it - it owns the state - so this asks, then lets the drain try once more. The record's words never left
// the store, which is why a retry is possible at all.
async function retryHeldReply(entry, thread) {
  const id = entry && (entry.heldId || entry.recordId);
  if (!id) return false;
  const warn = thread ? document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`) : null;
  try {
    const r = await apiFetch("/api/held-replies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "retry", id }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) {
      if (warn) warn.textContent = `still parked — ${d.error || `HTTP ${r.status}`}`;
      return false;
    }
    entry.state = undefined;
    entry.why = undefined;
    renderConversation(thread);
    paintQueueWait(thread);
    void drainReplyQueue(thread);
    return true;
  } catch (err) {
    if (warn) warn.textContent = `still parked — the panel could not be asked (${err.message})`;
    return false;
  }
}
// The panel's own copy of what this tab holds, read ONCE when the page has a job snapshot (so it does not race the
// page's first paint): every record still owed a turn goes back into its thread's queue, with its text and its
// attachments, and a settled one is dropped. That is the whole point of the store - the tab that queued the message
// may not be the tab, or the process, that is running when it comes due.
let heldRepliesLoaded = false;
let heldRepliesReading = false;
// `fresh` asks the store again, and the page does that on every snapshot: a page that stays open across a panel restart
// is given a snapshot on reconnect, but the panel's own boot repair marks a claimed record `sent` with no broadcast at
// all (server.js replayHeldReplies), so a single boot-time read leaves that entry drawn as queued for ever. The read is
// cheap and idempotent - a settled record takes only its own entry off, and a record the page does not hold is put back
// only while it is still waiting - so asking again is always safe.
async function loadHeldReplies({ fresh = false } = {}) {
  if (heldRepliesReading || (heldRepliesLoaded && !fresh)) return;
  heldRepliesReading = true;
  try {
    const r = await apiFetch("/api/held-replies");
    if (!r.ok) return;
    const d = await r.json();
    heldRepliesLoaded = true;
    applyHeldReplies(d.replies);
  } catch {
    // A panel that cannot answer leaves the page's own queue exactly as it is: the held entries it already has are
    // still sendable, and the next snapshot tries again.
  } finally {
    heldRepliesReading = false;
  }
}
// Ask the panel to start the turn for one held record. The panel is the one acceptor: it rebuilds the words and the
// files from the record it stored before the turn existed, so nothing here can disagree with the copy a restart
// replays. Answers `{ok:true, body}` with the panel's own `{job}` answer, or `{ok:false, gone, why}` where `gone`
// means the record was already settled (sent or cancelled) and the page's copy is a duplicate.
async function acceptHeldReply(heldId, thread = "") {
  try {
    const r = await apiFetch("/api/held-replies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "send", id: heldId }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.ok && d.job) return { ok: true, body: d };
    const why = String(d.error || `HTTP ${r.status}`);
    const warn = thread ? document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`) : null;
    if (warn) {
      warn.textContent = d.gone
        ? "that queued reply was already sent, so it is off the queue"
        : d.parked
          ? "that queued reply is parked — it could not be sent, so use Retry on its card"
          : `still held — ${why}`;
    }
    // `state` is the panel's own word for a record it already settled: "sent" means another sender (its replay, or
    // another tab) started the turn, so the page takes its copy off as SENT rather than as taken back.
    return { ok: false, gone: Boolean(d.gone), state: String(d.state || ""), why };
  } catch (err) {
    const warn = thread ? document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`) : null;
    if (warn) warn.textContent = `still held — the panel could not be asked (${err.message})`;
    return { ok: false, gone: false, state: "", why: err.message };
  }
}
// One record's state from the panel, reconciled into this page's queue: an entry the panel has SETTLED comes off
// (its turn exists, or the reader took it back), and a record the page does not hold is put back where it belongs.
// This is what a reloaded tab and a panel that replayed a hold both need, and it is also how the SSE `held-replies`
// event keeps a card from promising a queue that has already gone out.
function applyHeldReplies(list) {
  const records = Array.isArray(list) ? list : [];
  const byId = new Map(records.map((r) => [String(r.id), r]));
  const threads = new Set();
  // ONE PRESS IS ONE ENTRY, even though a press writes to the panel twice before it is done: the entry goes into this
  // Map at once, and the panel's own record of it comes back - in the POST's answer, and in the `held-replies`
  // broadcast the drain sends - before that answer has had a chance to stamp `heldId` on the entry. So for a moment
  // the page holds an entry with no id, and a record it cannot find by id read as a record the page did NOT hold:
  // `queueReply` pushed one chip and this function pushed its twin, which is the reader's "2 queued" for one Enter.
  // The entry's own `at` is the identity the queue already works in, the panel stores and echoes it with the record,
  // and the text rides with it so a same-millisecond press in another tab cannot claim this entry's record. A record
  // that matches an entry this way is THAT entry: its id is adopted and nothing is added.
  // The id an entry is known by: the panel's answer when it has landed, else the name the press gave its record at birth
  // (`recordId`, heldRecordId). Comparing String(...) on both sides keeps an id that arrived as a number (an older store
  // file, an older answer) from reading as a different record.
  const idOf = (entry) => String((entry && (entry.heldId || entry.recordId)) || "");
  const sameEntry = (entry, rec) => {
    const id = idOf(entry);
    if (id) return id === String(rec.id);
    return (
      entry.at != null &&
      String(entry.at) === String(rec.at) &&
      String(entry.text ?? "") === String(rec.text ?? "")
    );
  };
  const entryFor = (thread, rec) => (state.replyQueue.get(thread) || []).find((e) => e && sameEntry(e, rec)) || null;
  // A record the panel settled: the page's copy of it is a duplicate.
  for (const [thread, q] of [...state.replyQueue]) {
    const keep = [];
    for (const entry of q) {
      if (!entry) continue;
      const rec = byId.get(idOf(entry)) || null;
      if (rec && (rec.state === "sent" || rec.state === "cancelled")) {
        threads.add(thread);
        continue;
      }
      // Parked: the panel could not start it and will not ask again. The entry STAYS on the card, with the reason
      // and a Retry, because the words are still the reader's and still stored.
      if (rec && rec.state === "parked") {
        entry.state = "parked";
        entry.why = rec.why || "";
        threads.add(thread);
      } else if (rec && rec.state === "held" && entry.state) {
        // A retry (here or in another tab) took it back off the parked shelf.
        entry.state = undefined;
        entry.why = undefined;
        threads.add(thread);
      }
      keep.push(entry);
    }
    if (keep.length !== q.length) {
      if (keep.length) state.replyQueue.set(thread, keep);
      else state.replyQueue.delete(thread);
      threads.add(thread);
    }
  }
  // A record the page does not hold: the panel kept it while this tab was gone (or restarted under it). It goes in by
  // its `seq` order, after whatever this page already holds for that thread and before anything held later.
  const known = new Set();
  for (const q of state.replyQueue.values()) for (const e of q) { const id = idOf(e); if (id) known.add(id); }
  for (const rec of records) {
    if (!rec || known.has(String(rec.id))) continue;
    if (rec.state !== "held" && rec.state !== "sending" && rec.state !== "parked") continue;
    if (!rec.thread || !String(rec.text || "").trim()) continue;
    const mine = entryFor(rec.thread, rec);
    if (mine) {
      // This page's own press, seen again before its answer stamped the id: the entry IS the record, so it takes the
      // panel's id (which the × and the drain both need) and the card is not given a second chip for one press.
      mine.heldId = rec.id;
      known.add(String(rec.id));
      continue;
    }
    const q = state.replyQueue.get(rec.thread) || [];
    q.push({
      text: rec.text,
      at: Number(rec.at) || Date.now(),
      attachments: rec.attachments || [],
      heldId: rec.id,
      // What KIND of message it is travels with the panel's record too, so a reloaded tab (or the panel's own replay)
      // starts a queued clarify re-ask as a re-ask and not as an answer to the question it asks again.
      ...(rec.origin && typeof rec.origin === "object" ? { origin: rec.origin } : {}),
      ...(rec.state === "parked" ? { state: "parked", why: rec.why || "" } : {}),
    });
    q.sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    state.replyQueue.set(rec.thread, q);
    threads.add(rec.thread);
  }
  for (const thread of threads) {
    renderConversation(thread);
    // The count beside Queue reply is drawn from the queue's SENDABLE entries, so a record that just became parked
    // (or was revived) has to repaint that note too - renderConversation does not touch the composer's line.
    paintQueueWait(thread);
    void drainReplyQueue(thread);
  }
}
// One press of Queue reply, from the button or from Enter: hold what the box holds and send it when the thread
// is free, instead of steering the turn that is running now. The draft is cleared BEFORE queueReply, which
// rebuilds the card - the rebuild would otherwise put the text back into the new box from the saved draft.
// The staged files are read before either happens: they are the held reply's now, not the composer's.
//
// ONE PRESS IS ONE ENTRY, AND ONLY THE PRESS'S OWN FLIGHT CLOSES THE CARD. The press claims the thread for the
// length of its own work - the commit of the entry plus the task the browser takes to draw it - and closes the
// card for exactly that window: the Queue reply button off, the box read-only, "queued, waiting" in place of its
// sentence. When it settles, success or failure, the face comes off and the box is back, EMPTY, so the next
// message can be typed and held as its own entry. A press that arrives inside the window is the same press: it is
// refused rather than racing the first for the same box, which is what keeps a double press from holding twice.
// The guard is asked HERE rather than in the click handler because Enter comes through this same function.
async function queueReplyFromBox(thread, box = null) {
  if (queuePressInFlight(thread)) {
    // Already in flight: this press is the same press. Put a node that missed the repaint back in step, and hold
    // nothing a second time.
    paintQueueWait(thread);
    return false;
  }
  // The box the press came from, never merely the thread's first box on the page: the Assistant float draws its own
  // composer for the same thread, and a held reply must be the words of the box the reader was typing in.
  const target = box || pressBoxFor(thread, null);
  // readBox, not box.value: what is held is what the agent would receive, a chip being the text it holds.
  const text = readBox(target).trim();
  if (!text) {
    if (target) target.focus();
    return false;
  }
  const files = attachmentsFor(thread);
  // Queueing from the composer is a submit as well: the turn this reply waits for may start minutes from now, and
  // the pane follows it when it does (board/conversation.js). The guard is for a slice of this file driven without a
  // page under it - the queue tests evaluate these bodies on their own.
  if (typeof followTailSubmit === "function") followTailSubmit(thread, target);
  // The flight is claimed BEFORE the box is touched, so a press that lands while this one is still committing is
  // refused by the guard above rather than reading a half-cleared box.
  state.replyPress.set(thread, true);
  paintQueueWait(thread);
  try {
    // The press's own text went out as a held reply: one clear covers the map, the mirror and the box - keyed on
    // the thread the BOX is bound to - before queueReply rebuilds the card.
    clearSentDraft(replyBoundTo(target, thread), text, target);
    queueReply(thread, text, files);
    // queueReply rebuilt the card, and the rebuild draws the closed face from this same predicate. The wait is
    // what makes the window real: a second press from a double click, a held key or a stale node lands inside it
    // and is refused instead of holding the same text again.
    await pressSettled();
    return true;
  } finally {
    state.replyPress.delete(thread);
    // Whatever happened - held, refused, or a commit that threw - the reader gets the box back, cleared, with the
    // replies that are still held counted beside it.
    paintQueueWait(thread);
  }
}
// Is a press of Queue reply still IN FLIGHT on this thread? The one question the press, the box's keys and the
// card's closed face ask, so none of them can disagree about the window. A HELD reply is not this: the queue may
// hold several separate messages, and the box stays open for the next one.
function queuePressInFlight(thread) {
  return Boolean(thread && state.replyPress.get(thread));
}
// Does this thread hold a reply that has not gone out yet? The count the card shows and the drain walks. A PARKED
// entry is not waiting to go: the panel will not send it, so it must not be counted as queued (it has its own card
// with Retry/×). It closes nothing either way.
function queueWaitingOn(thread) {
  return replyQueued(thread).some((e) => e && e.state !== "parked");
}
// The sentence a closed box carries while a press is in flight, in one place: the renderer writes it on the box
// and the painter puts it back when the flight ends.
function queueWaitPhrase() {
  return "queued, waiting - your reply goes out when this turn finishes";
}
// One task: long enough for the closed face to be drawn before it comes off, short enough that the reader never
// sees a delay.
function pressSettled() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
function replyQueued(thread) {
  return state.replyQueue.get(thread) || [];
}
// Take ONE held reply out of the queue, by its own identity: the removal an empty save makes and the removal the
// entry's × makes — one path, so "it goes" means the same thing however it was asked for. No other held reply on the
// thread is touched, and nothing is sent.
function takeQueuedReply(thread, at) {
  const q = replyQueued(thread);
  const i = q.findIndex((e) => e && e.at === at);
  if (i < 0) return null;
  const [entry] = q.splice(i, 1);
  if (!q.length) state.replyQueue.delete(thread);
  else state.replyQueue.set(thread, q);
  // An editor open on the entry that just left has nothing left to edit.
  const edit = queuedEditFor(thread);
  if (edit && edit.at === at) state.replyEdit = null;
  return entry;
}
// Why a held reply must NOT be sent right now, asked in ONE place so the two reasons can never disagree about the
// same entry:
//   "cancelled" — the reader took that entry back: it is out of the queue (the × takes it out; a flagged entry is the
//                 same answer), so it is never sent and the queue moves on without it
//   "editing"   — the reader has that entry open in its editor: it stays exactly where it is, holding everything
//                 behind it, and becomes sendable again when the edit is saved
// The × and the editor only ever change the state this reads, and the drain has no second opinion of its own. Asked
// about a held entry, the two answers it can give are "the reader is editing this" and ""; "cancelled" is what an entry
// the drain captured but the queue no longer carries looks like, so a × that removes its entry (or one that flags it)
// is answered here rather than by a check of the drain's own.
function heldReplyBlocked(thread, entry) {
  if (!entry) return "";
  if (entry.cancelled) return "cancelled";
  if (!replyQueued(thread).some((e) => e && e.at === entry.at)) return "cancelled";
  const edit = queuedEditFor(thread);
  return edit && edit.at === entry.at ? "editing" : "";
}
// The entries the drain has taken out of a thread's queue to send, newest last, so a × pressed after the send
// can tell "already sent" apart from "never held". Bounded: it is a record of the last few press answers, not a
// history of the thread.
function markReplySent(thread, entry) {
  const sent = state.replySent.get(thread) || [];
  sent.push({ at: entry.at, text: entry.text });
  state.replySent.set(thread, sent.slice(-8));
}
// The clarify store's record of a QUEUED re-ask, told what became of the reply-queue entry this page holds for it.
// `sent` once a turn exists (the record stops reading as queued and the popup draws "re-asked"), `abandon` when the
// entry is taken back or can never go (the record is released, so the popup offers the button again instead of
// refusing every later press as "already queued" about a message nothing will send). Best effort: the entry is the
// reader's and the x must work even when the panel cannot answer.
function clarifyReaskRecord(entry, action) {
  const origin = entry && entry.origin;
  if (!origin || String(origin.kind || "") !== "clarify-reask") return Promise.resolve(null);
  const body = { action: String(action || "") };
  if (origin.clarifyKey) body.key = String(origin.clarifyKey);
  if (Number(origin.seq) > 0) body.seq = Number(origin.seq);
  if (!body.key && !body.seq) return Promise.resolve(null);
  return apiFetch("/api/clarify/reask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
}
function replyTakenByDrain(thread, at) {
  return (state.replySent.get(thread) || []).some((entry) => entry.at === at);
}
// The × on a queued entry. It is keyed on the ENTRY's own identity — its `at` — never on the thread, so two
// held replies stay independent: cancelling the first leaves the second scheduled and still sending. An
// accidental × gives the text back as the draft when that thread's reply box is EMPTY, and leaves a box that
// already holds something alone (the reader's own words there are not ours to overwrite).
function cancelQueuedReply(thread, at) {
  // The removal is takeQueuedReply — the same one an empty save makes, so there is ONE way out of this queue and not
  // two. It keys on the entry's own `at`, and it closes an editor left open on the entry it takes, which is what keeps
  // the × working while the reader is editing one.
  const entry = takeQueuedReply(thread, at);
  if (!entry) {
    // The race, and the only two honest answers: the drain has already taken this entry out and its send is on
    // its way (the press cannot call it back, so say so), or it is simply not held here any more.
    const sent = replyTakenByDrain(thread, at);
    renderConversation(thread);
    const warn = document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`);
    if (warn) warn.textContent = sent ? "that one was already sent" : "that queued reply is no longer held";
    return sent ? "sent" : "gone";
  }
  const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`);
  // The box's own text, read the one way a prompt box is read now (a chip is the text it swallowed): the
  // answer decides whether the cancelled reply can come back as a draft.
  const backToDraft = Boolean(box && !readBox(box).trim() && entry.text);
  // The panel's record is cancelled first thing, before anything on the card moves: a hold the panel still thinks is
  // owed a turn would be started by its own replay.
  cancelHeldReply(entry);
  // A queued clarify re-ask is ONE record in two stores: the reply queue's entry (just taken out) and the clarify
  // store's queued re-ask. The second is released with the first, or the popup would refuse every later press as
  // "already queued" about a message the reader has taken back.
  void clarifyReaskRecord(entry, "abandon");
  if (backToDraft) state.replyDrafts[thread] = entry.text;
  // The entry's files come back to the composer the same way its text does — only into an empty box, so a file
  // staged since is never joined by one from a reply the reader took back.
  const back = backToDraft && entry.attachments?.length ? addAttachments(thread, entry.attachments) : 0;
  renderConversation(thread);
  // After the repaint: a rebuild replaces the card and the warnline with it, so the note goes in last.
  const warn = document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`);
  if (warn) {
    warn.textContent = backToDraft
      ? back
        ? `that queued reply is cancelled — the text and its ${back === 1 ? "file are" : `${back} files are`} back in the box`
        : "that queued reply is cancelled — the text is back in the box as your draft"
      : "that queued reply is cancelled";
  }
  return "cancelled";
}
// Children this thread started that are still working. A finished parent turn with children out is not "busy"
// in the run sense, but a reply sent then races them: the parent starts a new turn while its own children are
// still writing. So the queue waits for them too.
function childrenOut(thread) {
  if (!thread) return false;
  if ((subagentFallback.get(thread) || []).some((s) => s && s.running)) return true;
  return [...state.jobs.values()].some(
    (j) => (j.thread || j.id) === thread && (j.subagents || []).some((s) => s && s.running),
  );
}
function threadBusy(thread) {
  return [...state.jobs.values()].some((j) => (j.thread || j.id) === thread && turnLive(j));
}
async function drainReplyQueue(thread) {
  // The next entry is read here, then the queue is re-read at send time and that entry is looked up by its own
  // identity (`at`): the turn finishing and the reader working on a held reply can land in the same moment. ONE guard
  // answers for both of the reasons an entry must not be sent — the reader took it back with its ×, or the reader has
  // it open in its editor — so the queue has no second check that could disagree with either of them.
  // A PARKED entry cannot be sent - the panel will not start it - and it must not block the entries behind it: it
  // stays on the card with its reason and Retry/×, and the drain takes the first entry that can actually go.
  const next = replyQueued(thread).find((e) => e && !e.sending && e.state !== "parked");
  // `sending` is this page's own flight marker: a second drain call (one per job event) must not send the same entry
  // twice now that the entry stays in the queue until its turn exists.
  if (!next || threadBusy(thread) || childrenOut(thread)) return;
  const blocked = heldReplyBlocked(thread, next);
  if (blocked === "editing") {
    // Held, not sent: the entry keeps its place and its age, the card says why it is waiting, and saving the edit is
    // what makes it sendable again. Everything behind it waits with it, so the queue cannot re-order around it.
    renderConversation(thread);
    return;
  }
  if (blocked === "cancelled") {
    // Gone, not sent: an entry the reader took back leaves the queue, and the queue moves on to the one behind it.
    const rest = replyQueued(thread).filter((e) => e && !e.cancelled && e.at !== next.at);
    if (rest.length) state.replyQueue.set(thread, rest);
    else state.replyQueue.delete(thread);
    renderConversation(thread);
    return void drainReplyQueue(thread);
  }
  const q = state.replyQueue.get(thread) || [];
  const i = q.findIndex((entry) => entry && entry.at === next.at);
  if (i < 0) return;
  // The entry is NOT taken out here any more: a send can be refused (the panel still counts a live run in that tree,
  // the tree was released, the gateway declined the turn), and the old splice-then-send lost the reader's message on
  // every one of those. It leaves the queue when - and only when - a turn exists for it.
  const entry = q[i];
  entry.sending = true;
  renderConversation(thread);
  paintQueueWait(thread);
  let ok = false;
  try {
    // The entry's OWN files travel with the send (and, for a held record, the panel rebuilds the same block from the
    // copy it stored). The composer's staged set belongs to a later message and is neither read nor cleared here.
    // The entry's own origin travels too: a queued clarify re-ask says it is one, so the turn it starts is not read as
    // an answer to the question it asks again.
    ok = await sendReply(thread, entry.text, entry.attachments || [], {
      heldId: await heldIdFor(entry),
      origin: entry.origin || null,
    });
  } catch {
    /* sendReply reports its own errors */
  } finally {
    entry.sending = false;
  }
  // Already settled on the panel (sent by its own replay, or taken back): the page's copy is a duplicate, not a
  // message owed a turn, so it comes off without a warning. "sent" is the same removal for the one case that is a
  // turn: another sender started it, so the clarify record it belongs to must read SENT rather than abandoned.
  if (ok === "gone" || ok === "sent") {
    takeQueuedReply(thread, entry.at);
    void clarifyReaskRecord(entry, ok === "sent" ? "sent" : "abandon");
    renderConversation(thread);
    paintQueueWait(thread);
    return;
  }
  if (!ok) return;
  // Accepted: the entry's turn exists, so the held copy goes - the one path out that follows a send.
  takeQueuedReply(thread, entry.at);
  markReplySent(thread, entry);
  // A queued clarify re-ask drained into a turn: the store's record stops reading as queued, so the popup draws
  // "re-asked" and names no run it is still waiting behind.
  void clarifyReaskRecord(entry, "sent");
  renderConversation(thread);
  paintQueueWait(thread);
  // The next one behind it goes only when that turn ends, so this is one entry per pass, never a burst.
}
// The panel's id for one held entry, waiting for the write-through when it is still in flight. Null means the page's
// POST never landed: the drain then sends the words itself, exactly as it did before the panel kept a record.
async function heldIdFor(entry) {
  if (!entry) return null;
  if (entry.heldId) return entry.heldId;
  if (entry.held) {
    const rec = await entry.held.catch(() => null);
    return rec?.id || entry.heldId || null;
  }
  return null;
}
