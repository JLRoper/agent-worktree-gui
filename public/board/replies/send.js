// board/replies/send.js - THE TWO THINGS THE BOX'S BUTTONS DO: sendReply and steerTurn, and steerFromBox, which is the
// button and the Ctrl/Cmd+Enter chord resolving into that one call.
//
// One of the four pieces of public/board/replies.js (row 1271's split), loaded by public/index.html before
// /board/replies.js. Classic scripts, one global scope: every name here is the page-wide binding it always was.
//
// THE ORDER A PRESS OWNS (row 1271). A press clears the box, the draft map and the paste-chip mirror BEFORE any request
// is made, because the moment the turn starts that box is the STEER box: the sent words used to sit in all three stores
// for the whole round trip of POST /api/assistant/say, with Steer turn one press from sending them a second time. A
// REFUSAL (offline, HTTP 500, unknown_thread) gives the draft back into the box the reader typed in, beside the
// [data-reply-warn] line, so one press resends and nothing was sent twice. Both functions take the box the press came
// from (pressBoxFor, drafts.js) rather than re-querying the thread's first one.
//
// WHAT IT REACHES OUT FOR (by name, at call time): state.jobs, state.replyPress; apiFetch (core/transport.js);
// readBox, writeBox (board/paste-chips.js); replyBoundTo, pressBoxFor, clearSentDraft, restoreSentDraft (drafts.js);
// queueReply (queue.js); attachmentsFor, attachmentBlockFor, attachmentBlock, clearAttachments (board/attachments.js);
// rememberReply, assistantSessionFor, updateJob, applyAssistant, focusReplyBox, ownSendFocus, followTailSubmit,
// inflightToolName, jobLines, turnLive, wtTurnOwnSend, wtTurnOrigin (the one origin fact) and public/app.js's own warn
// line.

// One press of Steer turn, from the button or from Ctrl/Cmd+Enter: send what the box holds into the turn that is
// running now. The button carries the id of the turn it was drawn for; from the keyboard the live turn on this
// thread is looked up instead, which is the same turn the card drew its button for. `pressed` is the element the
// press came from - the button, or the box from a keystroke - and it is what steerTurn greys for the round trip.
function steerFromBox(thread, turnId = null, pressed = null) {
  // The box the press came from: the box itself from the keyboard, else the one in the card the button belongs to,
  // else the thread's own box. Two boxes can share a thread, and the steer's clear must empty the one that was typed in.
  const target = pressBoxFor(thread, pressed);
  // From the keyboard the turn is found through the SAME predicate the card drew its button from, never through any
  // live turn on the thread: a steer that names a different turn than the button would be a second gesture.
  const id =
    turnId ||
    [...state.jobs.values()].find((j) => (j.thread || j.id) === thread && turnLive(j) && j.steerable?.ok)?.id;
  if (!id) return Promise.resolve(false);
  return steerTurn(thread, id, readBox(target), pressed, target);
}
async function sendReply(thread, preset = null, presetAttachments = null, { heldId = null, origin = null, box = null, via = "" } = {}) {
  // THE BOX THIS PRESS CAME FROM, when the caller was a press (the Send button, Enter, a card's own control). A
  // preset (Retry turn, Continue, the queue's drain) has no press and falls back to the thread's own box on the page.
  // The caller resolves it with pressBoxFor, so a thread drawn twice is never answered by the other box.
  const pressedBox = box || null;
  const target = pressedBox || document.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`);
  // The thread the BOX is bound to, resolved once: the draft stores below are keyed on this, never on a name
  // the send path happens to hold a moment later.
  const bound = replyBoundTo(target, thread);
  // The one place a box's text is read. A chip serializes back to the text it swallowed, IN PLACE: quotes
  // the reader put around it and the prose on either side arrive in the order they are on screen.
  const typed = String(preset ?? (target ? readBox(target) : "")).trim();
  // A queued reply hands its OWN files in: the block is built from those, and the composer's staged set is a
  // later message's — never read, never cleared here. A box send passes null and the staged set is its own.
  const held = Array.isArray(presetAttachments);
  const files = held ? presetAttachments : attachmentsFor(thread);
  // A SEND THE READER PRESSED, as against the panel writing a turn: only a press owns a box, so only a press clears
  // on the press and restores into that box on a refusal. `preset` and `heldId` are the two preset kinds (Retry turn
  // or Continue, and a held record replayed), and both keep the clear where it was, on the panel's acceptance.
  const pressSend = !preset && !heldId;
  // A HELD reply is accepted by the panel from its own record (POST action send): the words and the files are the
  // copy it stored before any turn existed, so this page does not send them a second time - it only asks for that
  // record's turn. The panel's claim is what makes the page's press and the panel's own replay unable to start two.
  // `"gone"` is the one answer that takes the entry out of the queue without a turn: it was sent (or taken back)
  // already, so the page's copy is a duplicate of a settled fact. `false` means the record is still owed a turn.
  const acc = heldId ? await acceptHeldReply(heldId, thread) : null;
  if (heldId && !acc.ok) return acc.gone ? (acc.state === "sent" ? "sent" : "gone") : false;
  const attached = heldId ? "" : attachmentBlockFor(files);
  if (!typed && !attached && !acc) return false;
  const text = typed + attached;
  // The origin a caller supplies (the clarify popup's queued re-ask names itself `clarify-reask`) travels with the
  // turn, so an automated message is never counted as the reader answering the question it asks again. A held record
  // carries its own copy to the panel, which is why this only rides the body this page posts itself.
  //
  // A PRESET IS NOT A TYPIST (queue row 1816). Retry, Continue, the Ask owner chip and the probe sweep all send the
  // page's own words, and they used to post with NO origin at all - which the page's fold book read as "a person typed
  // this" (so the turn opened and took the card) while the follow rule read as "nobody sent this" (so the page did not
  // move). A turn with no record now means exactly one thing: the console's own box was typed in and Send pressed. So
  // every preset records its initiator, and public/core/turn-origin.js is what every reader asks.
  const turnOrigin =
    origin && typeof origin === "object"
      ? origin
      : preset && !heldId
        ? (typeof wtTurnOrigin === "object" && wtTurnOrigin && typeof wtTurnOrigin.press === "function"
            ? wtTurnOrigin.press(wtTurnOrigin.PANEL, { via })
            : { kind: "panel-press", ...(via ? { via } : {}) })
        : null;
  // The typed part only: the attachment block is panel-added, and recalling it would duplicate the files.
  rememberReply(thread, typed);
  // CLEAR ON THE PRESS, BEFORE ANY REQUEST IS MADE (row 1271). The typed words leave the box, the draft map and the
  // paste-chip mirror in the same tick the reader presses Enter or Send, because the moment the turn starts that box
  // is the STEER box: for the whole round-trip of the POST the sent words used to sit in all three stores at once,
  // with Steer turn one press from sending them a second time. `text` is already built above, so the turn still
  // carries exactly what was typed, and a box holding something the reader typed since is left where it is.
  if (pressSend) clearSentDraft(bound, typed, target);
  // A press of Enter or Send arms the follow latch: the answer this turn produces re-pins the session pane to its
  // foot until the reader scrolls away (board/conversation.js). A preset or held reply is the panel sending, not the
  // reader pressing, so it does not latch.
  if (!preset && !heldId && typeof followTailSubmit === "function") followTailSubmit(thread, target);
  const btn = document.querySelector(`.btn-reply[data-thread="${CSS.escape(thread)}"]`);
  if (btn) btn.disabled = true;
  // The assistant's thread is answered through its own route: the server attaches the scratchpad and the
  // board digest to that turn, and a plain reply here would start a turn with neither.
  const toAssistant = assistantSessionFor(thread);
  try {
    const r = heldId
      ? { ok: true, json: async () => acc.body }
      : await apiFetch(toAssistant ? "/api/assistant/say" : "/api/agents/reply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            toAssistant
              ? { text, assistantId: toAssistant.id, ...(turnOrigin ? { origin: turnOrigin } : {}) }
              : { thread, text, attachments: files, ...(turnOrigin ? { origin: turnOrigin } : {}) },
          ),
        });
    const d = await r.json();
    if (!r.ok) {
      // A SESSION THE PANEL NO LONGER HOLDS is not a retryable failure: nothing will ever create that thread again,
      // so the entry leaves the queue exactly as one the panel already settled does, and the clarify record it
      // belongs to is released rather than left claiming a queue that can never send. A PRESS is the other answer:
      // it has a box of its own, so the reader's words go back into it instead of out of reach.
      if (String(d?.code || "") === "unknown_thread") {
        if (pressSend) {
          restoreSentDraft(bound, typed, target);
          const goneWarn = document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`);
          if (goneWarn) goneWarn.textContent = "the session that queued this reply is gone, so it was not sent";
          return false;
        }
        const warn = document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`);
        if (warn) warn.textContent = "the session that queued this reply is gone, so it was not sent";
        return "gone";
      }
      throw new Error(d.error || `HTTP ${r.status}`);
    }
    // ONE clear, once the post is ACCEPTED, for the two preset kinds: a press has already cleared on the press, and
    // clearing again would only rewrite the record it wrote. The map, the paste-chip mirror for the thread the box
    // is bound to, and every box for it - so nothing between the accept and the response's repaint can put the words
    // back (the landing repaint is exactly when the box is rebuilt). A box holding something the reader typed since
    // is left alone, with its draft and its chips.
    if (!pressSend) clearSentDraft(bound, typed, target);
    if (!held) clearAttachments(bound);
    updateJob(d.job, { scroll: true });
    if (d.assistant && typeof applyAssistant === "function") applyAssistant(d.assistant);
    // Sending a reply is you switching to the new turn: the card goes to its last page, every turn folds, the new
    // one opens and its tail is followed. THAT IS THE READER'S OWN SEND ONLY. A preset (the Ask owner chip, a retry,
    // a continue, a queued entry the panel sends when the thread frees up) and a held replay are the panel writing a
    // turn, and a repaint is not a send at all: public/core/turn-own-send.js is the one rule that tells them apart,
    // and it is asked here, at the only place that knows the page just posted from the console's own box.
    //
    // THE ASSISTANT'S CONSOLE IS A CONSOLE. `/api/assistant/say` answers with a job whose origin is null too, so the
    // predicate already says these words are the reader's; this call used to be guarded with `!toAssistant`, which
    // skipped the landing for the one card he briefs his assistant from all day (row 939: job 74bdf991, thread
    // panel-assistant-3 - the tail followed his turn because the press arms the pane's own latch, and nothing folded
    // and no page moved). The route decides where the turn RUNS, not who pressed Send.
    const ownSend = wtTurnOwnSend.isOwnSend({
      path: !preset && !heldId ? wtTurnOwnSend.SEND : "",
      origin: d.job && d.job.origin,
    });
    // The card the press came from travels with it: a thread drawn twice must not be followed in the other copy.
    if (ownSend) ownSendFocus(thread, d.job.id, target?.closest?.(".job") || null);
    // Sending is one keystroke away from the follow-up: keep the caret in the box instead of dropping
    // it (the click on Send used to move focus to the button, and the rebuild replaces the textarea). A press puts the
    // caret back in the box it came from when that node is still on the page; the two later calls find the rebuilt one.
    focusReplyBox(thread, pressSend ? target : null);
    setTimeout(() => focusReplyBox(thread), 0);
    setTimeout(() => focusReplyBox(thread), 80);
    return true;
  } catch (err) {
    // A REFUSED PRESS (offline, HTTP 500, anything the route throws) GIVES THE DRAFT BACK: the words are in the box
    // the reader typed them in, with the warning beside it, so one press resends them and nothing was sent twice. A
    // preset has no box of its own: its entry stays on the queue, which is where the drain will find it again.
    if (pressSend) restoreSentDraft(bound, typed, target);
    const warn = document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`);
    if (warn) warn.textContent = `reply failed: ${err.message}`;
    return false;
  } finally {
    if (btn) btn.disabled = false;
  }
}
// `pressed` is the element the press came from - the [data-steer] button from a click, the box from Enter - and it
// is what the press's two controls are resolved from, so a steer waiting on the gateway is never a still frame.
async function steerTurn(thread, id, text, pressed = null, box = null) {
  const warn = document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`);
  // The box this steer was typed in: the node the press came from when it is one, else the box in the card the
  // button belongs to. Two boxes can share one thread, so the clear and the restore are keyed on THIS box.
  const target = box || pressBoxFor(thread, pressed);
  const typed = String(text ?? "").trim();
  const attached = attachmentBlock(thread);
  if (!typed && !attached) {
    focusReplyBox(thread);
    if (warn) warn.textContent = "type what the agent should do instead";
    return false;
  }
  // The two controls this press owns: the Steer button and the box it sends. Read from the element that was pressed
  // and, on the way back, from the page as it stands THEN - a repaint can replace either node while the fetch is
  // open, so the node captured at the press would be the detached one. The box is contenteditable, where `disabled`
  // paints nothing: it takes a class (public/style.css, beside button:disabled), and the button its own property.
  const steerPaint = (on, from) => {
    const reply =
      from?.closest?.(".reply") ||
      document.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`)?.closest(".reply") ||
      null;
    const btn = reply?.querySelector("[data-steer]");
    const box = reply?.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`);
    if (btn) btn.disabled = on;
    if (box) box.classList.toggle("steer-pending", on);
  };
  const body = typed + attached;
  rememberReply(thread, typed);
  // A steer is a submit too: the turn this text joins will answer below the pane's foot.
  if (typeof followTailSubmit === "function") followTailSubmit(thread, pressed);
  // CLEAR ON THE PRESS, as the send does and for the same reason: the steer's words have left the reader's hands, so
  // they leave the box, the draft map and the mirror before the request goes out. A refusal gives them back below.
  clearSentDraft(replyBoundTo(target, thread), typed, target);
  steerPaint(true, pressed);
  try {
    const res = await apiFetch("/api/jobs/steer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, text: body, attachments: attachmentsFor(thread) }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.ok) {
      // One sentence per reason, because the three refusals want three different next actions (docs/steer-refusal.md
      // §2.2/§2.4). `out.reason` is classified by the route from the same predicate the card drew its button from;
      // a refusal it could not classify falls through to the plain sentence rather than guessing a case.
      const reason = String(out.reason || "").trim();
      const why = String(out.error || "").trim() || `HTTP ${res.status}`;
      // The route settled a run the gateway no longer has and carried the card back: repaint now, so the Steer control
      // and the card's "running" word go in the same round trip as the answer.
      if (out.card && typeof updateJob === "function") {
        try {
          updateJob(out.card);
        } catch {
          /* the job frame that follows repaints anyway */
        }
      }
      if (reason === "past_boundary") {
        // A GENUINE 409: the run exists and is already past its last tool boundary, so this text cannot land in it and
        // no later press will land either. Hold it as the reply the reader asked for, the same hold the Queue reply
        // press makes, and say it was held, so nobody is left thinking the instruction was lost. The staged files are
        // read HERE and held ON the entry: the drain sends those, not whatever is staged by then, and the text stays
        // the reader's words (the block would be a second copy of the paths). The box was cleared on the press, so
        // there is nothing left in it to clear again.
        const files = attachmentsFor(thread);
        queueReply(thread, typed, files);
        // After the repaint queueReply causes: it replaces the card, and the old warnline with it.
        const heldWarn = document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`);
        if (heldWarn) heldWarn.textContent = `steer held — ${why}; your text is queued and goes out as the next turn on this thread.`;
        steerPaint(false, null);
        return false;
      }
      // NOTHING LANDED, so the words are the reader's draft again: back into the box the steer was typed in, with the
      // reason beside it, and one press sends them as a plain reply.
      restoreSentDraft(replyBoundTo(target, thread), typed, target);
      const advice =
        reason === "parked"
          ? "Nothing was queued — answer the approval above and Steer works again."
          : reason === "gone"
            ? "Nothing was queued — the card is settled now, and Send reply starts a new turn."
            : "Nothing was queued; your text is back in the box.";
      // The repaint above replaced the warnline with the card, so the sentence goes on the node that is on the page
      // now — the one captured when this press started may already be detached.
      const liveWarn = document.querySelector(`[data-reply-warn="${CSS.escape(thread)}"]`) || warn;
      if (liveWarn) liveWarn.textContent = `steer refused — ${why}. ${advice}`;
      steerPaint(false, null);
      return false;
    }
    // The text went into the LIVE turn, so the draft stays cleared: leaving it would invite sending the same
    // instruction twice, once as a steer and once as the next turn. The press cleared it in the box it was typed in;
    // the staged files go the same way now that the steer has landed.
    clearAttachments(thread);
    if (warn) {
      // A steer only lands at a tool boundary, and `delegate_task` is one call that can run for minutes: say what
      // it is waiting for, and what happens if the wait outlasts the turn.
      const waitingOn = inflightToolName(jobLines(id));
      warn.textContent = waitingOn === "delegate_task"
        ? "steered — it waits for delegate_task to return; if the turn ends first it comes back to this box unsent"
        : "steered — the agent reads this at its next tool boundary";
    }
    focusReplyBox(thread, target);
    return true;
  } catch (err) {
    // The request never landed: the words go back into the box the steer was typed in, as a draft, with the reason
    // beside them. Nothing was steered, so nothing can be steered twice.
    restoreSentDraft(replyBoundTo(target, thread), typed, target);
    if (warn) warn.textContent = `steer failed: ${err.message}`;
    steerPaint(false, null);
    return false;
  }
}
