// THE SENT DRAFT STAYS SENT, in-process: the ONE clear a send makes (`clearSentDraft`, public/board/replies.js) covers
// every store a draft lives in - the map, the paste-chip mirror and the box's DOM - keyed on the thread the BOX is
// bound to, and it leaves a draft the reader has typed since exactly where it is.
//
// WHAT IS DRIVEN: the shipped `clearSentDraft` sliced out of public/board/replies.js (it was cut out of app.js as
// cut 2 of the eight in docs/reports/module-separation-2026-11-28.html) and run against test/fixtures/mini-dom.js
// with only its free variables supplied (state, document, CSS, readBox, writeBox, forgetReplyDraft). Nothing here
// re-implements the clear. The chip serialization itself is proved in a real browser by
// tools/verify-reply-draft-send.mjs; this test supplies the plain-text half of the same read/write contract.
import assert from "node:assert/strict";
import test from "node:test";
import { createDom } from "./fixtures/mini-dom.js";
import { sendPage, warnOf } from "./fixtures/reply-send.js";
import { readRepliesSource } from "./replies-source.js";
import { sliceBetween } from "../tools/panel-testkit.mjs";

// The module as the page loads it, pieces and barrel together (test/replies-source.js): a function sliced out of it is
// the shipped one wherever the split put it.
const replies = readRepliesSource();
const SOURCE = sliceBetween(replies, "function clearSentDraft(thread", "// Typing state inside a card");

const CSS = { escape: (s) => String(s).replace(/["\\\]]/g, (c) => `\\${c}`) };
const THREAD = "wtgui-thread-under-test-1111aa";

function page(dom, over = {}) {
  const state = {
    replyDrafts: {},
    replyNav: new Map(),
    justSent: new Map(),
    ...over,
  };
  // The paste-chip mirror as the module keeps it: one model per thread, and its TEXT is what the clear asks about.
  const mirror = new Map();
  const cleared = [];
  const build = new Function(
    "state",
    "document",
    "CSS",
    "readBox",
    "writeBox",
    "restoreBoxDraft",
    "restorePersistedBox",
    "clearBoxDraft",
    "forgetReplyDraft",
    `${SOURCE}\nreturn { clearSentDraft, restoreBoxDraftFor };`,
  );
  const api = build(
    state,
    dom.document,
    CSS,
    // The plain half of the module's contract: a box's text is its content.
    (box) => (box ? String(box.textContent || "") : ""),
    (box, text) => box.replaceChildren(...(text ? [dom.document.createTextNode(String(text))] : [])),
    () => false, // restoreBoxDraft: no chip model in this fixture
    () => false, // restorePersistedBox
    () => true, // clearBoxDraft
    (thread, text) => {
      // forgetReplyDraft(thread, text): only a model that IS the sent text goes.
      if (!mirror.has(thread)) return false;
      if (text != null && mirror.get(thread) !== String(text).trim()) return false;
      mirror.delete(thread);
      cleared.push(thread);
      return true;
    },
  );
  return { ...api, state, cleared, mirror };
}

// A reply box as the renderer draws it: the class the querySelector looks for, and its own bound thread.
function boxOf(dom, thread, text) {
  const el = dom.document.createElement("div");
  el.className = "reply-box chipbox";
  el.dataset.reply = thread;
  el.dataset.chipbox = `reply:${thread}`;
  if (text) el.replaceChildren(dom.document.createTextNode(text));
  dom.document.body.appendChild(el);
  return el;
}

test("the clear empties the map, the box and the mirror for the thread the box is bound to", () => {
  const dom = createDom();
  const p = page(dom);
  p.state.replyDrafts[THREAD] = "the words that went out";
  p.state.replyNav.set(THREAD, { back: 2 });
  p.mirror.set(THREAD, "the words that went out");
  const box = boxOf(dom, THREAD, "the words that went out");
  assert.equal(p.clearSentDraft(THREAD, "the words that went out", box), true);
  assert.equal(p.state.replyDrafts[THREAD], "", "the draft map is emptied, not left holding the sent words");
  assert.equal(p.cleared.length, 1, "the paste-chip mirror is cleared");
  assert.equal(p.cleared[0], THREAD, "by the thread the mirror is keyed on");
  assert.equal(box.textContent, "", "and the box itself is empty");
  assert.equal(p.state.replyNav.has(THREAD), false, "the history walk ends with the send");
  const sent = p.state.justSent.get(THREAD);
  assert.equal(sent.text, "the words that went out", "the just-sent record names the text, for a repaint's snapshot");
  assert.ok(sent.at > 0);
});

test("the thread comes from the BOX, never from a name the send path happens to hold", () => {
  const dom = createDom();
  const p = page(dom);
  const box = boxOf(dom, THREAD, "sent from this box");
  p.state.replyDrafts[THREAD] = "sent from this box";
  p.state.replyDrafts["a-stale-name"] = "someone else's draft";
  p.mirror.set(THREAD, "sent from this box");
  p.mirror.set("a-stale-name", "someone else's draft");
  // The clear is handed a different name (a thread renamed as a run settled), and the box's own is what counts.
  p.clearSentDraft("a-stale-name", "sent from this box", box);
  assert.equal(p.state.replyDrafts[THREAD], "", "the bound thread's draft is the one cleared");
  assert.equal(p.state.replyDrafts["a-stale-name"], "someone else's draft", "another thread's draft is untouched");
  assert.deepEqual(p.cleared, [THREAD], "the mirror clear follows the box too");
  assert.equal(p.mirror.get("a-stale-name"), "someone else's draft", "and leaves the other thread's model alone");
  assert.equal(box.textContent, "");
});

test("a box holding something the reader typed since keeps it, map and mirror included", () => {
  const dom = createDom();
  const p = page(dom);
  const box = boxOf(dom, THREAD, "the NEXT message, typed while the POST was open");
  p.state.replyDrafts[THREAD] = "the NEXT message, typed while the POST was open";
  p.mirror.set(THREAD, "the NEXT message, typed while the POST was open");
  assert.equal(p.clearSentDraft(THREAD, "the held reply that went out", box), false);
  assert.equal(box.textContent, "the NEXT message, typed while the POST was open", "the reader's newer draft stays");
  assert.equal(p.state.replyDrafts[THREAD], "the NEXT message, typed while the POST was open", "and stays the panel's draft");
  assert.deepEqual(p.cleared, [], "its chips are not dropped either");
  assert.equal(p.state.justSent.get(THREAD).text, "the held reply that went out", "the just-sent record is still written");
});

test("a mirror that still holds the SENT text is cleared even when the box has moved on", () => {
  const dom = createDom();
  const p = page(dom);
  const box = boxOf(dom, THREAD, "the NEXT message");
  p.state.replyDrafts[THREAD] = "the NEXT message";
  // The map has no chip model (a plain draft deletes it), so the mirror can still hold the previous, sent one.
  p.mirror.set(THREAD, "the held reply that went out");
  assert.equal(p.clearSentDraft(THREAD, "the held reply that went out", box), true);
  assert.equal(box.textContent, "the NEXT message", "the reader's new draft is untouched");
  assert.equal(p.state.replyDrafts[THREAD], "the NEXT message", "and stays the map's");
  assert.equal(p.mirror.has(THREAD), false, "the sent chip model is gone");
});

test("with no box on the page the mirror is still cleared by the thread", () => {
  const dom = createDom();
  const p = page(dom);
  p.state.replyDrafts[THREAD] = "sent from a card that has been rebuilt away";
  p.mirror.set(THREAD, "sent from a card that has been rebuilt away");
  // The card was rebuilt, moved or folded away for the length of the POST: nothing to query, nothing to write.
  assert.equal(p.clearSentDraft(THREAD, "sent from a card that has been rebuilt away", null), true);
  assert.deepEqual(p.cleared, [THREAD], "the mirror is keyed on the thread, so a missing box cannot leave it behind");
  assert.equal(p.state.replyDrafts[THREAD], "");
});

test("every box for the thread is cleared, including a copy the page has already detached", () => {
  const dom = createDom();
  const p = page(dom);
  const live = boxOf(dom, THREAD, "sent words");
  const moved = boxOf(dom, THREAD, "sent words");
  // The duplicate the sweep drops: the same thread drawn twice, one copy out of the document.
  dom.document.body.removeChild(moved);
  assert.equal(p.clearSentDraft(THREAD, "sent words", moved), true);
  assert.equal(live.textContent, "", "the copy on the page is emptied too");
  assert.equal(moved.textContent, "", "and so is the node the send started with");
});

// ---- THE PRESS, NOT THE ANSWER ------------------------------------------------------------------------------------
//
// ROW 1271. The reader typed a message with no turn running, pressed Enter, and watched "turn 60 - running 3m29s"
// appear above a composer that STILL HELD THE WHOLE MESSAGE, its buttons now reading Steer turn / Queue reply /
// Cancel turn. The cause was ordering inside sendReply: the draft was remembered before the POST and the box was
// emptied only after `await r.json()`, so for the whole round trip the sent words sat in the box, the draft map and
// the chip mirror at once, with Steer one press from sending them a second time.
//
// WHAT IS DRIVEN: the shipped sendReply and the shipped draft stores, sliced out of public/board/replies.js and run
// against test/fixtures/mini-dom.js with only their free variables supplied (test/fixtures/reply-send.js). The POST is
// a promise this file holds open, which is the case that matters: the box must be empty WHILE the request is out.
const SENT = "land the press-order fix, and prove the box empties on the press";
const NEXT = "the next message, typed while the POST was open";

test("a press empties the box, the map and the chip mirror before the POST is answered", async () => {
  const dom = createDom();
  const p = sendPage(dom);
  p.route = { hold: true, status: 200, body: { job: { id: "job-1" } } };
  p.state.replyDrafts[THREAD] = SENT;
  p.mirror.set(THREAD, SENT);
  const box = boxOf(dom, THREAD, SENT);

  const sending = p.sendReply(THREAD, null, null, { box });

  // The request is out and unanswered: this is the window the reader was looking at.
  assert.equal(p.posts.length, 1, "one POST is dispatched");
  assert.equal(p.posts[0].answered, false, "and it has not been answered yet");
  assert.equal(box.textContent, "", "the box is ALREADY empty, in the same tick as the press");
  assert.equal(p.state.replyDrafts[THREAD], "", "the draft map holds no copy of the sent words");
  assert.equal(p.mirror.has(THREAD), false, "and the paste-chip mirror is cleared");
  assert.equal(p.posts[0].body.text, SENT, "while the turn carries exactly the text that was typed");

  p.release();
  assert.equal(await sending, true);
  assert.equal(box.textContent, "", "and the box stays empty when the answer lands");
  assert.equal(p.state.replyDrafts[THREAD], "");
});

test("a refused press puts the text back in the box with the warning, and the next press carries it once", async () => {
  const dom = createDom();
  const p = sendPage(dom);
  p.route = { throw: "offline" };
  p.state.replyDrafts[THREAD] = SENT;
  const box = boxOf(dom, THREAD, SENT);
  const warn = warnOf(dom, THREAD);

  assert.equal(await p.sendReply(THREAD, null, null, { box }), false);
  assert.equal(box.textContent, SENT, "the words are back in the box the reader typed them in");
  assert.equal(p.state.replyDrafts[THREAD], SENT, "and in the map, so the next repaint keeps them");
  assert.match(warn.textContent, /reply failed/, "the warning is on the line beside the box");
  assert.equal(p.posts.length, 1, "one POST: a refusal is not a resend");
  assert.equal(p.state.justSent.has(THREAD), false, "the just-sent record is gone, or the box would be emptied again");

  // The second press, now that the panel answers: the same words, one turn, one POST.
  p.route = { status: 200, body: { job: { id: "job-2" } } };
  assert.equal(await p.sendReply(THREAD, null, null, { box }), true);
  assert.equal(p.posts.length, 2, "one POST per press, never two for one");
  assert.equal(p.posts[1].body.text, SENT, "and the second press carries exactly the text that was restored");
  assert.equal(box.textContent, "", "which is the box's own text, emptied again on the press");
});

test("an HTTP 500 and a session the panel no longer holds both give the draft back", async () => {
  for (const route of [
    { status: 500, body: { error: "the panel could not start the turn" } },
    { status: 404, body: { code: "unknown_thread", error: "no such thread" } },
  ]) {
    const dom = createDom();
    const p = sendPage(dom);
    p.route = route;
    p.state.replyDrafts[THREAD] = SENT;
    const box = boxOf(dom, THREAD, SENT);
    const warn = warnOf(dom, THREAD);
    assert.equal(await p.sendReply(THREAD, null, null, { box }), false, `a ${route.status} is a refusal, not a send`);
    assert.equal(box.textContent, SENT, `the draft is back after ${route.status}`);
    assert.equal(p.state.replyDrafts[THREAD], SENT, "and the map carries it");
    assert.ok(String(warn.textContent).trim().length > 0, "with a sentence on the warning line");
    assert.equal(p.state.justSent.has(THREAD), false);
  }
});

test("a draft typed after the press survives the answer, and a refusal does not write over it", async () => {
  const dom = createDom();
  const p = sendPage(dom);
  p.route = { hold: true, status: 200, body: { job: { id: "job-1" } } };
  p.state.replyDrafts[THREAD] = SENT;
  const box = boxOf(dom, THREAD, SENT);
  const sending = p.sendReply(THREAD, null, null, { box });
  // The reader types the next message while the POST is open: the box and the map both move.
  box.replaceChildren(dom.document.createTextNode(NEXT));
  p.state.replyDrafts[THREAD] = NEXT;
  p.release();
  assert.equal(await sending, true);
  assert.equal(box.textContent, NEXT, "the draft typed after the press is untouched by the send");
  assert.equal(p.state.replyDrafts[THREAD], NEXT, "and it is still the thread's draft");

  // The same window, refused: the text comes back only into an EMPTY box, so the newer draft wins.
  const dom2 = createDom();
  const q = sendPage(dom2);
  q.route = { hold: true, status: 500, body: { error: "the panel said no" } };
  q.state.replyDrafts[THREAD] = SENT;
  const box2 = boxOf(dom2, THREAD, SENT);
  const sending2 = q.sendReply(THREAD, null, null, { box: box2 });
  box2.replaceChildren(dom2.document.createTextNode(NEXT));
  q.state.replyDrafts[THREAD] = NEXT;
  q.release();
  assert.equal(await sending2, false);
  assert.equal(box2.textContent, NEXT, "a refused press never writes over a draft typed after it");
  assert.equal(q.state.replyDrafts[THREAD], NEXT, "nor over the map's");
});
