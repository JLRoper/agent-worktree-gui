// board/replies/drafts.js - THE DRAFT a reply press consumes: the stores it lives in, the one clear, the one restore,
// and what a rebuilt box comes back as.
//
// One of the four pieces of public/board/replies.js (row 1271's split). public/index.html loads this file before
// /board/replies.js, which is the module's barrel; the page is one global scope, so every function here is the same
// page-wide binding it was when the module was one file, and nothing here reads a `state` field or an app.js binding
// while it loads.
//
// WHAT IS HERE
//
//   the clear      clearSentDraft: the ONE place a sent reply leaves state.replyDrafts, the paste-chip mirror for the
//                  thread and every box drawn for it, per store and per box, on the predicate the comment above it
//                  states.
//   the press box  replyBoundTo and pressBoxFor: which thread and which box a press belongs to. ONE THREAD CAN HAVE
//                  TWO BOXES (the Assistant float and the board's console card), so a press never re-queries the
//                  thread's first box and gets the one the reader did not type in.
//   a refusal      restoreSentDraft: the same stores, the other way round, for a press the panel refused. It writes an
//                  EMPTY box only, so a draft typed after the press survives the refusal.
//   the rebuild    restoreBoxDraftFor and captureTyping: what a rebuilt box comes back as, and the typing a repaint
//                  has to put back.
//   the words      turnPrompts: everything the reader said on one session, oldest first, which is what Up steps back
//                  through.
//
// WHAT IT REACHES OUT FOR (by name, at call time, as before the split): state.replyDrafts, state.replyNav,
// state.justSent, state.jobs; readBox, writeBox, clearBoxDraft, restoreBoxDraft, restorePersistedBox,
// forgetReplyDraft and caretOffset (board/paste-chips.js); replyHistoryStore, replyHistoryEntries, promptClock,
// replyHistoryKeyOf, replyBoxHistoryKey and PANEL_PROMPT (public/app.js). Every history key is resolved through
// public/app.js, never built here: the walk's identity is the assistant's record AND the thread.

// ---- the draft a send consumed, cleared in ONE place ------------------------------------------------
// A sent reply must leave nothing a repaint can hand back, and the draft lives in three stores:
// state.replyDrafts (the map the box's input listener writes), the paste-chip mirror this tab keeps for a draft
// that ever carried a chip (state.boxModels + sessionStorage, public/board/paste-chips.js), and the box's own
// DOM. They used to be cleared by separate statements keyed on whatever thread name the send path happened to
// hold, and the mirror was reachable only THROUGH a box node the send could still see. So a send whose card was
// rebuilt, moved or folded away for the length of the POST left the mirror behind, and the landing repaint - the
// moment the box IS rebuilt - took the sent words, chip and all, back out of it and drew them under the answer.
// A preset send (the queue's drain, Retry turn, Continue) had the hole the other way round: it was allowed to
// clear only an EMPTY box, yet it wiped the draft map regardless, so the reader's next plain draft died on the
// following repaint while a chipped one survived on the mirror alone.
//
// ONE THREAD CAN HAVE TWO BOXES. The Assistant float draws its own composer for the same assistant the board's
// console card draws, and both are `.reply-box[data-reply="panel-assistant-N"]`. The clear used to be
// all-or-nothing: if ANY box for the thread held a different non-empty text it returned false and cleared
// NOTHING - not the box that sent, not the map, not the mirror - and the very next repaint put the sent words
// straight back from the map. So the clear is PER STORE and PER BOX, on one predicate:
//
//   a box that holds exactly the sent text is the send's to empty;
//   a box that holds something else is the reader's newer draft and is left exactly as it is;
//   the map and the mirror are cleared while they hold the sent text, and left while they hold a newer draft;
//   the just-sent record is written either way, and restoreBoxDraftFor asks that same record before it puts
//   anything back.
//
// `thread` is the name the send path holds; the BOX's own binding (box.dataset.reply) wins over it, because the
// panel can rename a thread while a turn settles and the draft belongs to the box, not to the name. `sent` is the
// text that went out.
function clearSentDraft(thread, sent, box = null) {
  const bound = String((box && box.dataset && box.dataset.reply) || thread || "");
  if (!bound) return false;
  const text = String(sent == null ? "" : sent).trim();
  // The response's repaint may restore a typing snapshot taken while the POST was open: this is the record
  // that tells restoreTyping (and a pending steer's seed) that the snapshot is the text that has just gone out.
  state.justSent.set(bound, { text, at: Date.now() });
  const boxes = [...document.querySelectorAll(`.reply-box[data-reply="${CSS.escape(bound)}"]`)];
  if (box && box.nodeType === 1 && !boxes.includes(box)) boxes.push(box);
  let cleared = false;
  for (const el of boxes) {
    // Exactly the sent text (or nothing at all) is the send's to empty. Anything else is what the reader has
    // typed since, and it survives with its draft and its chips.
    const held = readBox(el).trim();
    if (held && held !== text) continue;
    if (held) cleared = true;
    writeBox(el, "");
  }
  // The map holds what the box's own input listener last wrote for this thread: clear it while it is the sent
  // text, and leave a newer draft (and the history walk that belongs to it) alone. The walk is keyed by the box's
  // identity (thread plus the assistant whose pane drew it), so the clear names the box, never the bare thread.
  const draft = String(state.replyDrafts[bound] == null ? "" : state.replyDrafts[bound]).trim();
  if (!draft || draft === text) {
    if (draft) cleared = true;
    state.replyDrafts[bound] = "";
    const navKey =
      box && String((box.dataset && box.dataset.reply) || "") && typeof replyBoxHistoryKey === "function"
        ? replyBoxHistoryKey(box)
        : typeof replyHistoryKeyOf === "function"
          ? replyHistoryKeyOf(bound)
          : bound;
    state.replyNav.delete(navKey);
  }
  // The mirror is keyed on the thread, never on a node: it is cleared whether or not a box is still on the page,
  // and only while the model it holds is the text that went out (a newer chip draft keeps its chips).
  if (forgetReplyDraft(bound, text)) cleared = true;
  return cleared;
}
// The thread a press belongs to, from the box that was pressed: the BOX's own binding wins over any name the
// caller holds, because the panel can rename a thread while a turn settles and the draft belongs to the box.
function replyBoundTo(box, thread = "") {
  return String((box && box.dataset && box.dataset.reply) || thread || "");
}
// THE BOX A PRESS CAME FROM. A press is a button, a keystroke or the box itself, and one thread can be drawn by TWO
// composers (the Assistant float and the board's console card), so a bare querySelector can hand back the box the
// reader did NOT type in: the clear would empty the other one, and a refusal would put the words back somewhere they
// were never typed. Resolved in one place, and every press path asks it: the box itself when it was the press's
// target, else the box in the card the press came from, else the thread's own box on the page.
function pressBoxFor(thread, node = null) {
  const el = node && node.nodeType === 1 ? node : null;
  if (el && el.classList && el.classList.contains("reply-box")) return el;
  const card = el && el.closest ? el.closest(".reply") : null;
  const inCard = card && card.querySelector ? card.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`) : null;
  if (inCard) return inCard;
  return document.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`);
}
// A PRESS THE PANEL REFUSED GIVES THE DRAFT BACK. The words never reached a turn, so the reader must not have to
// type them again: the text returns to the box the press came from, and to the draft map with it, or the next repaint
// would find an empty map and empty the box a second time. Only an EMPTY box is written: a box holding something the
// reader typed since the press is a newer draft and is left exactly as it is, which is the predicate clearSentDraft
// applies on the way out.
//
// The just-sent record goes with it. It is what tells a repaint's typing snapshot that these words are not a draft
// (20 seconds, restoreBoxDraftFor), and that is true of a SENT reply only: left in place it would empty the box this
// function has just refilled.
function restoreSentDraft(thread, sent, box = null) {
  const bound = replyBoundTo(box, thread);
  const text = String(sent == null ? "" : sent).trim();
  if (!bound || !text) return false;
  const target = box || null;
  state.justSent.delete(bound);
  const draft = String(state.replyDrafts[bound] == null ? "" : state.replyDrafts[bound]).trim();
  // The map is what a repaint reads, so it gets the text back while it holds nothing newer.
  if (!draft) state.replyDrafts[bound] = text;
  // The box the reader typed in, and only that one: another box on the same thread is not where this press was.
  if (!target) return !draft;
  if (readBox(target).trim()) return false;
  if (!restoreBoxDraft(target, text)) writeBox(target, text);
  return true;
}
// WHAT ONE BOX COMES BACK AS after a rebuild or a repaint, in the same terms the send clears in. The map is keyed
// on the THREAD, and two boxes can share one, so the box's own words are never written over:
//
//   a box holding the text that just went out comes back EMPTY (the snapshot a repaint captured mid-POST is not a
//   draft), and its chip model goes with it when the send's own mirror clear missed the key the box used;
//   a box holding anything else is the reader's own text, and a box holding exactly the map's draft is already
//   right - neither is rewritten (rewriting costs the caret and the engine's own spacing);
//   an empty box is filled from the map, else from the paste-chip mirror this tab kept for it.
//
// A draft typed after the press is newer than the send, so it takes the box back even over the sent text.
// Returns what the box holds now, which is what the autosize measures.
function restoreBoxDraftFor(box) {
  const thread = box.dataset.reply;
  const held = readBox(box);
  const draft = String(state.replyDrafts[thread] == null ? "" : state.replyDrafts[thread]);
  const sent = state.justSent.get(thread);
  const fresh = Boolean(sent && Date.now() - sent.at < 20000);
  const holdsSent = Boolean(fresh && held.trim() === sent.text);
  // A map that still names the text that just went out is not a draft, whatever put it there: the send's own clear
  // empties it, and a repaint that finds it again must not hand it back.
  const draftGone = !draft || Boolean(fresh && draft.trim() === sent.text);
  if (held && !holdsSent && held !== draft) return held;
  if (!draftGone) {
    if (held !== draft) {
      // The chip model the panel holds for this draft, else the draft's own text.
      if (!restoreBoxDraft(box, draft)) writeBox(box, draft);
    }
    return readBox(box);
  }
  if (holdsSent) {
    writeBox(box, "");
    clearBoxDraft(box);
    return "";
  }
  if (restorePersistedBox(box)) return readBox(box);
  return readBox(box);
}
// Typing state inside a card, so a rebuild can put it back. Row events arrive every few seconds for a
// fast-polling row, and the detail row is rebuilt on each one — without this, a half-typed reply was
// thrown away mid-sentence and the cursor went with it.
function captureTyping(root) {
  const el = document.activeElement;
  if (!el || !root.contains(el)) return null;
  // The clarify card's answer box is the one field a reader types a whole sentence into while the board is live, and
  // it is a plain textarea the card rebuilds from its draft map - so the draft survived a repaint and the CARET did
  // not: the box came back full and unfocused, mid-sentence. Captured here, put back in restoreTyping().
  if (el.classList?.contains("tq-other")) {
    return {
      qbox: el.dataset.qother || "",
      qcopy: el.dataset.qcopy || "",
      value: el.value,
      start: el.selectionStart,
      end: el.selectionEnd,
    };
  }
  // The held reply's editor is a textarea inside the card, so a repaint takes it away the same way it takes the reply
  // box — and the reader can be mid-edit exactly when a turn ends. Captured here, put back in restoreTyping().
  if (el.classList?.contains("ghost-edit-box")) {
    return { edit: el.dataset.editThread, editAt: Number(el.dataset.editQueued) || 0, value: el.value, start: el.selectionStart, end: el.selectionEnd };
  }
  if (!el.classList?.contains("reply-box")) return null;
  // The caret is captured in the units readBox measures in, so a chip in the draft cannot move it: the
  // value is the serialized text, which is exactly what the send path posts.
  const at = caretOffset(el);
  return { thread: el.dataset.reply, value: readBox(el), start: at, end: at };
}
// Everything the reader said on ONE session, oldest first. Up steps back from the end of this array. `assistant` is the
// record whose pane drew the box (public/app.js assistantOfBox), and it is part of the key the browser's own list is
// stored under: a thread id is derived from the assistant's number, so two records can carry one thread and the bare
// thread is not an identity. A board card passes nothing and keeps its thread as its key, exactly as before.
function turnPrompts(thread, assistant = null) {
  if (!thread) return [];
  const entries = [];
  for (const j of state.jobs.values()) {
    // Strictly this composer's session, by its thread and nothing else. `(j.thread || j.id)` recalled a record that
    // carries no thread through its own id, which is another session's box as soon as the two strings meet.
    if (j.thread !== thread || j.origin) continue;
    // A prompt that carried attachments holds the panel's file block at the end; recalling it must not
    // re-attach anything, so the block comes off and the words are what moves through the box.
    const text = String(j.prompt || "").replace(/(?:\n\n?Attachment: [^\n]*before answering\.)+$/g, "").trim();
    if (!text || PANEL_PROMPT.test(text)) continue;
    // A missing turn number is NOT a zero. Zero sorted the record in front of the session's whole history, which is
    // the out-of-order entry this fixes; the stamp places it, and the number only breaks a tie on one millisecond.
    const turn = Number(j.turn);
    entries.push({ text, at: promptClock(j), turn: Number.isFinite(turn) && turn > 0 ? turn : null, order: entries.length });
  }
  // A turn record the store wrote before it kept a stamp has nothing to sort on. Its number says which prompt it
  // came AFTER, so it borrows that prompt's clock; a record with neither goes after the timed ones, in arrival order.
  const newestTimed = entries.reduce((max, e) => (e.at != null && e.at > max ? e.at : max), 0);
  for (const e of entries) {
    if (e.at != null) continue;
    const earlier = entries.filter((o) => o.at != null && o.turn != null && e.turn != null && o.turn < e.turn);
    const later = entries.filter((o) => o.at != null && o.turn != null && e.turn != null && o.turn > e.turn);
    if (earlier.length) e.at = Math.max(...earlier.map((o) => o.at)) + 1;
    else if (later.length) e.at = Math.min(...later.map((o) => o.at)) - 1;
    else e.at = newestTimed + 1 + e.order;
  }
  // Then what this browser sent, on the same clock: the only record of a steer, and of a reply whose turn this
  // panel has not been told about yet. Appending this list AFTER the turns made every typed entry claim to be newer
  // than every turn, so a session whose newest entry was typed in the box could read a stale turn prompt instead.
  const sent = replyHistoryEntries(replyHistoryStore()[typeof replyHistoryKeyOf === "function" ? replyHistoryKeyOf(thread, assistant) : thread]).filter(
    (e) => !PANEL_PROMPT.test(e.text),
  );
  const tailClock = entries.reduce((max, e) => (e.at != null && e.at > max ? e.at : max), 0);
  sent.forEach((e, i) => {
    // An entry with no clock of its own keeps its place at the end of the walk, in the order the store kept it: the
    // reader's own words are the newest thing this build can name for it, which is where the append had them.
    entries.push({ text: e.text, at: e.at != null ? e.at : tailClock + 1 + i, turn: null, order: entries.length });
  });
  entries.sort((a, b) => a.at - b.at || (a.turn ?? Infinity) - (b.turn ?? Infinity) || a.order - b.order);
  // One entry per text, at its NEWEST place: the turn echo of what the reader typed is the same entry as the typed
  // one rather than a second step, and a repeated prompt is one step where the reader last said it.
  const seen = new Set();
  const out = [];
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const text = entries[i].text;
    if (seen.has(text)) continue;
    seen.add(text);
    out.unshift(text);
  }
  return out;
}
