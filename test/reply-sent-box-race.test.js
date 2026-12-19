// THE SENT BOX OF A THREAD THAT HAS TWO BOXES: a send on a quiet thread, the repaint that rebuilds the box, and a
// second composer for the same assistant thread holding a different draft. The clear must empty the box that sent
// and the thread's draft map, and leave the other box's draft exactly where it is; the restore that runs after the
// clear must not hand the sent text back.
//
// WHAT FAILS ON A BASE WITHOUT THE FIX, and why this test is written against the shipped code rather than a copy:
// clearSentDraft was all-or-nothing - if ANY `.reply-box[data-reply=<thread>]` on the page held a different
// non-empty text it returned false and cleared NOTHING (not the box that sent, not the map, not the mirror). The
// Assistant float draws its own composer for the same assistant, so a quiet thread can have two boxes; the next
// repaint then rebuilt the console's box and refilled it from the map, which still held the sent words. That is
// the "turn 17 ran with the prompt and the box still held the same text" report.
//
// WHAT IS DRIVEN: clearSentDraft and restoreBoxDraftFor are sliced out of public/board/replies.js, and restoreTyping
// out of public/app.js (the loop a board repaint runs), and run on test/fixtures/mini-dom.js with only their free
// variables supplied. Nothing here re-implements the clear or the restore.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createDom } from "./fixtures/mini-dom.js";
import { sendPage, warnOf } from "./fixtures/reply-send.js";
import { readRepliesSource } from "./replies-source.js";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const replies = readRepliesSource();
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const CLEAR = sliceBetween(replies, "function clearSentDraft(thread", "// Typing state inside a card");
// The per-box restore decision lives in replies.js on a tree that carries the fix. On a base that does not, this
// slice is empty and app.js's restoreTyping below (the base's own) never asks for it.
const HAS_RESTORE_BOX = replies.includes("function restoreBoxDraftFor(box)");
const RESTORE_BOX = HAS_RESTORE_BOX ? sliceBetween(replies, "function restoreBoxDraftFor(box)", "// Typing state inside a card") : "";
const TYPING = sliceBetween(app, "function restoreTyping(root, typing) {", "// After a repaint: the inline add-agent field");

const CSS = { escape: (s) => String(s).replace(/["\\\]]/g, (c) => `\\${c}`) };
const THREAD = "panel-assistant-3";
const SENT = "reply-press guard (queuePressInFlight) is this what prevents people from sending a new reply in flight?";
const OTHER = "a different draft, typed in the Assistant float for the same assistant";

function page(dom) {
  const state = { replyDrafts: {}, replyNav: new Map(), justSent: new Map() };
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
    "bindReplyBoxKeys",
    "growBoxToDraft",
    "REPLY_MAX_LINES",
    `${CLEAR}\n${RESTORE_BOX}\n${TYPING}\nreturn { clearSentDraft, restoreTyping };`,
  );
  const api = build(
    state,
    dom.document,
    CSS,
    (box) => (box ? String(box.textContent || "") : ""),
    (box, text) => box.replaceChildren(...(text ? [dom.document.createTextNode(String(text))] : [])),
    () => false, // restoreBoxDraft: no chip model in this fixture
    () => false, // restorePersistedBox
    () => true, // clearBoxDraft
    (thread) => {
      cleared.push(thread);
      return true; // the mirror held the sent text
    },
    () => {}, // bindReplyBoxKeys: key wiring is not what this test measures
    () => {}, // growBoxToDraft
    18,
  );
  return { ...api, state, cleared };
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

test("a send, the repaint after it, and a second box for the thread: the sent box and the map end empty, the other draft survives", () => {
  const dom = createDom();
  const p = page(dom);
  // The board's console box holds the message, and the input listener wrote it to the thread's draft map.
  const sentBox = boxOf(dom, THREAD, SENT);
  p.state.replyDrafts[THREAD] = SENT;
  // The Assistant float draws its own composer for the same assistant thread, with a draft of its own.
  const floatBox = boxOf(dom, THREAD, OTHER);

  // The POST is accepted and the clear runs while BOTH boxes are on the page. This is the predicate that failed on
  // main: one other box holding a different draft used to return false and clear nothing.
  assert.equal(p.clearSentDraft(THREAD, SENT, sentBox), true, "the clear proceeds with a second box for the thread on the page");
  assert.equal(p.state.replyDrafts[THREAD], "", "the map holds no copy of the sent text");
  assert.equal(sentBox.textContent, "", "the box that sent is empty");
  assert.equal(floatBox.textContent, OTHER, "the other box's draft is left exactly as it was");
  assert.equal(p.state.justSent.get(THREAD).text, SENT, "the just-sent record names the text that went out");

  // The response's repaint rebuilds the board's card: the box is a NEW, empty node for the same thread.
  dom.document.body.removeChild(sentBox);
  const rebuilt = boxOf(dom, THREAD, "");
  // The restore a board repaint runs (public/app.js restoreTyping), over every box on the page.
  p.restoreTyping(dom.document.body, null);

  assert.equal(rebuilt.textContent, "", "the rebuild does not hand the sent text back");
  assert.equal(floatBox.textContent, OTHER, "and the restore does not write one box's draft over the other");
  assert.equal(p.state.replyDrafts[THREAD], "", "the map is still empty after the restore");
});

test("a repaint that finds the sent text in the map still refuses to hand it back", () => {
  const dom = createDom();
  const p = page(dom);
  // A path that cleared nothing (the state the old all-or-nothing clear left behind) still names the sent text in
  // the map, and the just-sent record is fresh. A rebuilt box must come back empty anyway.
  p.state.replyDrafts[THREAD] = SENT;
  p.state.justSent.set(THREAD, { text: SENT, at: Date.now() });
  const rebuilt = boxOf(dom, THREAD, "");
  p.restoreTyping(dom.document.body, null);
  assert.equal(rebuilt.textContent, "", "the map's copy of the sent text is not a draft");

  // The same map, one minute later, is an ordinary draft again: the just-sent window has passed.
  p.state.justSent.set(THREAD, { text: SENT, at: Date.now() - 60_000 });
  p.restoreTyping(dom.document.body, null);
  assert.equal(rebuilt.textContent, SENT, "outside the send's window the map is the draft it says it is");
});

// ---- THE PRESS, WITH TWO BOXES ON THE PAGE ------------------------------------------------------------------------
//
// The other half of row 1271: a bare querySelector answers with the thread's FIRST box in the document, and the
// Assistant float's composer is not the board's. A press typed in the float must clear the float's box, and a refusal
// must put the words back THERE, with the board's own draft left exactly as it was.

test("a press from the second box of a thread clears and restores THAT box, not the thread's first", async () => {
  const dom = createDom();
  const p = sendPage(dom);
  p.route = { hold: true, status: 500, body: { error: "the panel could not start the turn" } };
  // The board's console card draws its box first in the document; the Assistant float draws its own for the same
  // assistant thread, and that one holds the message the reader pressed Enter in.
  const boardBox = boxOf(dom, THREAD, OTHER);
  const floatBox = boxOf(dom, THREAD, SENT);
  p.state.replyDrafts[THREAD] = SENT;
  const warn = warnOf(dom, THREAD);

  const sending = p.sendReply(THREAD, null, null, { box: floatBox });

  assert.equal(floatBox.textContent, "", "the box the press came from is emptied");
  assert.equal(boardBox.textContent, OTHER, "the thread's first box keeps the draft the reader typed in it");
  assert.equal(p.posts.length, 1);
  assert.equal(p.posts[0].body.text, SENT, "and the turn carries the words the pressed box held, not the other box's");

  p.release();
  assert.equal(await sending, false, "the panel refused it");
  assert.equal(floatBox.textContent, SENT, "the refused words go back into the box they were typed in");
  assert.equal(boardBox.textContent, OTHER, "and the other box is still holding its own draft");
  assert.equal(p.state.replyDrafts[THREAD], SENT, "the map carries the restored draft, so a repaint keeps it");
  assert.match(String(warn.textContent), /reply failed/, "with the warning beside the box");
});

test("an accepted press leaves the second box empty and the first box's draft alone", async () => {
  const dom = createDom();
  const p = sendPage(dom);
  p.route = { status: 200, body: { job: { id: "job-9" } } };
  const boardBox = boxOf(dom, THREAD, OTHER);
  const floatBox = boxOf(dom, THREAD, SENT);
  p.state.replyDrafts[THREAD] = SENT;
  assert.equal(await p.sendReply(THREAD, null, null, { box: floatBox }), true);
  assert.equal(floatBox.textContent, "", "the box that sent is empty");
  assert.equal(boardBox.textContent, OTHER, "the other composer's draft is untouched");
  assert.equal(p.state.replyDrafts[THREAD], "", "and the thread's draft map holds no copy of the sent words");
});
