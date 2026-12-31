// The reader's own send: the predicate, the page action it gates, and the tail's stop rule.
//
// What this proves, and why each piece is separate:
//
//   1. the predicate is true for the console's own send path and false for each of the nine origin kinds an automated
//      writer records, and false for anything else that does not hold the send stamp: a repaint cannot pass it;
//   2. the page action folds every turn, opens the one just sent (on both copies of a pinned turn), and lands the card
//      on its last page from every offset, including a thread the store has not grouped the new turn into yet;
//   3. the tail rule arms on a send, stays armed while the reader is on the newest line, stops the moment their own
//      scroll leaves it, and is untouched by a line or an automated turn arriving;
//   4. the wiring is what the row says: the module is loaded before app.js, its predicate gates the ONE page action,
//      and that action is called from the console's send path only.
//
// The browser half (a real page, a real press, four measured cases) is tools/verify-own-send-page.mjs; this file is
// the seam free half.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readRepliesSource } from "./replies-source.js";

await import("../public/core/turn-own-send.js");
await import("../public/core/turn-fold.js");
const own = globalThis.wtTurnOwnSend;
const fold = globalThis.wtTurnFold;

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = page("public/app.js");
const replies = readRepliesSource();
const html = page("public/index.html");

// ---- 1. the predicate ------------------------------------------------------------------------------------------
test("the console's own send is the reader's, and every recorded origin is not", () => {
  assert.equal(own.isOwnSend({ path: own.SEND }), true, "the send path with no origin is the reader's own turn");
  assert.equal(own.isOwnSend({ path: own.SEND, origin: null }), true, "an explicit null origin is still no origin");
  assert.equal(own.isOwnSend({ path: own.SEND, origin: undefined }), true, "an unanswered origin field is no origin");
  assert.equal(own.ORIGIN_KINDS.length, 13, "the ten automated kinds and the three presses are named once");
  for (const kind of own.ORIGIN_KINDS) {
    assert.equal(
      own.isOwnSend({ path: own.SEND, origin: { kind } }),
      false,
      `${kind} is a writer, not the reader: the send stamp cannot make it his`,
    );
    assert.equal(own.isOwnSend({ path: own.SEND, origin: kind }), false, `${kind} as a bare string is the same answer`);
  }
});

test("a repaint, a preset press or a held replay cannot pass the predicate", () => {
  assert.equal(own.isOwnSend(null), false, "nothing is not a send");
  assert.equal(own.isOwnSend(undefined), false);
  assert.equal(own.isOwnSend({}), false, "a turn with no stamp is a repaint, and absence proves nothing");
  assert.equal(own.isOwnSend({ path: "repaint" }), false, "only the console send path holds the stamp");
  assert.equal(own.isOwnSend({ path: "preset" }), false, "the Ask owner chip and the retry press are presets");
  assert.equal(own.isOwnSend({ path: "held-reply" }), false, "a held reply is the panel sending, not the reader");
  // An origin kind this page has never seen is still an origin: the rule is any record at all, not a list of known
  // writers, so a writer added after this file cannot inherit the reader's jump.
  assert.equal(own.isOwnSend({ path: own.SEND, origin: { kind: "a-writer-added-later" } }), false);
  assert.equal(own.isOwnSend({ path: own.SEND, origin: {} }), false, "an origin object with no kind is still a record");
});

// ---- 2. the page action ----------------------------------------------------------------------------------------
// A card's books: the two the fold module owns, plus the pinned set the action reads.
function card(turns, { at = 0, pinned = [] } = {}) {
  const state = { turnOpen: new Map(), turnPage: new Map(), pinnedTurns: new Set(pinned) };
  if (at) state.turnPage.set("t", at);
  return { state, turns, pinned: new Set(pinned) };
}
const twelve = Array.from({ length: 12 }, (_, i) => ({ id: `turn-${i + 1}` }));
const drawn = (state, turns) => turns.filter((t) => fold.isOpen(state, t, turns[turns.length - 1].id)).map((t) => t.id);

test("the page action folds every turn and opens the one just sent, from every page", () => {
  for (const at of [0, 1, 2]) {
    const { state, turns, pinned } = card(twelve, { at });
    const result = own.focus(state, "t", turns, "turn-13", pinned);
    assert.equal(result.page, 0, "the card is on its last page");
    assert.equal(fold.offset(state, "t", turns.length), 0, "and the book says so (the newest page is no offset)");
    assert.equal(result.found, false, "turn-13 is not in the store's list yet: the action still pages and folds");
    assert.deepEqual(drawn(state, turns), [], "every turn is folded");
    assert.equal(result.pageBefore, at, "the action reports the page it came from");
    assert.equal(result.changed, true);
  }
});

test("the turn he sent is the one open, and pinned copies follow the same gesture", () => {
  const turns = twelve.concat([{ id: "turn-13" }]);
  const { state, pinned } = card(turns, { at: 2, pinned: ["turn-4"] });
  // The reader had opened two turns by hand.
  fold.setOpen(state, "turn-4", true);
  fold.setOpen(state, "turn-4", true, fold.PIN);
  fold.setOpen(state, "turn-7", true);
  const result = own.focus(state, "t", turns, "turn-13", pinned);
  assert.equal(result.found, true);
  assert.equal(result.closed, 3, "two turns in the page and the pinned copy were open, and every one was closed");
  assert.deepEqual(drawn(state, turns), ["turn-13"], "the only open turn is the one he typed");
  assert.equal(fold.isOpen(state, "turn-4", "turn-13", fold.PIN), false, "the pinned copy is folded too");
  assert.equal(fold.isOpen(state, "turn-13", "turn-13"), true);
});

test("a turn already on the last page with everything folded reports nothing moved but still opens his turn", () => {
  const turns = twelve.concat([{ id: "turn-13" }]);
  const { state, pinned } = card(turns);
  own.focus(state, "t", turns, "turn-13", pinned);
  const again = own.focus(state, "t", turns, "turn-13", pinned);
  assert.equal(again.closed, 0, "nothing was open to close");
  assert.equal(again.pageBefore, 0);
  assert.equal(again.changed, false, "the books did not move: only the new turn is news");
  assert.deepEqual(drawn(state, turns), ["turn-13"]);
});

// ---- 3. the tail's stop rule -----------------------------------------------------------------------------------
test("a send arms the tail, the reader's own scroll up inside the turn stops it, and the next send arms it again", () => {
  let pinned;
  assert.equal(own.tailNext(pinned, "send"), true, "the press arms it");
  pinned = true;
  assert.equal(own.tailNext(pinned, "scroll", { gap: 0 }), true, "on the newest line it stays");
  assert.equal(own.tailNext(pinned, "scroll", { gap: 2 }), true, "2 px is the panel's own tail band");
  assert.equal(own.tailNext(pinned, "scroll", { gap: 24 }), false, "24 px up is the reader reading, and the tail stops");
  pinned = false;
  assert.equal(own.tailNext(pinned, "scroll", { gap: 0 }), false, "back at the foot it may re-arm only through the rule");
  assert.equal(own.tailNext(pinned, "wheel-up"), false, "a wheel up ends it");
  assert.equal(own.tailNext(undefined, "wheel-up"), false, "even a console never taken over ends on a wheel up");
  assert.equal(own.tailNext(false, "send"), true, "his next send arms it again");
});

test("a line, a repaint or an automated turn never arms or disarms the tail", () => {
  for (const event of ["line", "turn", "repaint", "watchdog"]) {
    assert.equal(own.tailNext(true, event), true, `${event} leaves an armed tail armed`);
    assert.equal(own.tailNext(false, event), false, `${event} never arms a tail the reader ended`);
    assert.equal(own.tailNext(undefined, event), true, `${event} does not take over a console nobody touched`);
  }
});

test("the armed set is per console, and the next send arms the next turn", () => {
  const state = {};
  assert.equal(own.armed(state, "turn-1"), false, "nothing is armed on a fresh page");
  own.arm(state, "turn-1");
  assert.equal(own.armed(state, "turn-1"), true);
  assert.equal(own.armed(state, "turn-2"), false, "the next turn starts unarmed");
  own.arm(state, "turn-1", false);
  assert.equal(own.armed(state, "turn-1"), false, "a scroll that ended the tail disarms it");
  assert.equal(own.arm(state, ""), false, "an unnamed console is never armed");
});

// ---- 4. the wiring ---------------------------------------------------------------------------------------------
test("the module is a classic script loaded before app.js, and app.js reads it by name", () => {
  const i = html.indexOf('<script src="/core/turn-own-send.js"></script>');
  const j = html.indexOf('<script src="/app.js"></script>');
  assert.ok(i > 0, "public/index.html loads /core/turn-own-send.js");
  assert.ok(j > i, "and it is loaded before app.js, which calls it at send time");
  assert.match(app, /function ownSendFocus\(/, "app.js carries the page action");
  assert.match(replies, /wtTurnOwnSend\.isOwnSend\(/, "the reply path asks the predicate");
});

test("the predicate and the fold book ask ONE origin fact, and it is loaded before both", async () => {
  // ONE FACT, FOUR READERS (queue row 1816). The send stamp and the fold book used to answer "did a person write this"
  // for themselves - this file from the absence of an origin, the fold book from the absence of a source chip - and a
  // Continue press, which posted with no origin at all, made both answers lies. They ask public/core/turn-origin.js now.
  await import("../public/core/turn-origin.js");
  const origin = globalThis.wtTurnOrigin;
  assert.ok(origin && typeof origin.readerWrote === "function", "public/core/turn-origin.js is on the page");
  const own = globalThis.wtTurnOwnSend;
  assert.equal(own.isOwnSend({ path: own.SEND, origin: { kind: "assistant-reply", by: "reader" } }), true, "a record that names the reader passes the stamp");
  assert.equal(own.isOwnSend({ path: own.SEND, origin: { kind: "continue-press", via: "pill" } }), false, "a press's record does not");
  const k = html.indexOf('<script src="/core/turn-origin.js"></script>');
  const m = html.indexOf('<script src="/core/turn-own-send.js"></script>');
  const f = html.indexOf('<script src="/core/turn-fold.js"></script>');
  assert.ok(k > 0 && m > k && f > k, "and index.html loads the fact before the two modules that read it");
});

test("the one page action is wired into the console's own send, and nowhere else", () => {
  const callers = [...app.matchAll(/ownSendFocus\(/g)].length + [...replies.matchAll(/ownSendFocus\(/g)].length;
  assert.equal(callers, 2, "one definition in app.js, one call in the send path, and nothing else");
  assert.match(
    replies,
    /const ownSend = wtTurnOwnSend\.isOwnSend\(\{[\s\S]{0,240}?\}\);/,
    "the send path passes its own stamp",
  );
  assert.match(
    replies,
    /if \(ownSend\) ownSendFocus\(thread, d\.job\.id, target\?\.closest\?\.\("\.job"\) \|\| null\);/,
    "and calls the action only when the predicate says yes, naming the CARD the press came from (one thread can be drawn twice)",
  );
  // AN ASSISTANT'S CONSOLE IS A CONSOLE. The landing must not be guarded by which route the turn runs on: the reader
  // presses the same Send in the same box, and `/api/assistant/say` answers with an origin-less job too (row 939: the
  // guard that used to read `!toAssistant && ownSend` is what left his assistant's card unfolded on its old page).
  assert.doesNotMatch(replies, /!toAssistant && ownSend/, "the landing is not withheld from the assistant's own thread");
  // The preset and held paths never hold the stamp: the Ask owner chip, a retry, a continue and a queued entry the
  // panel sends are the panel writing a turn, and the page must not move for them.
  assert.match(replies, /path: !preset && !heldId \? wtTurnOwnSend\.SEND : ""/, "only a typed box send passes SEND");
  // A repaint may not reach the action: the card renderer and the job update path are the two places that repaint.
  for (const file of ["public/board/conversation.js", "public/render-jobs.js", "public/turns.js", "public/assistant.js"]) {
    assert.doesNotMatch(page(file), /ownSendFocus\(/, `${file} repaints a card and must not move the page`);
  }
});
