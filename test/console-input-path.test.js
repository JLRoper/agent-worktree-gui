// The agent console's input path: the keystroke handler does the local minimum, Ctrl+Enter lands a newline on the
// FIRST press, and the autosize measure is scheduled into one animation frame instead of run per key.
//
// The defect this file pins (row 934): Ctrl+Enter in a reply box was the Steer gesture. When a steer was offered the
// press posted to the gateway and inserted nothing until the round trip came back; when it was not, the press fell
// through and SENT. Either way the reader asking for the next line got no newline, and a press that did not land had
// to be repeated. Typing cost a forced reflow per key as well: growReplyBox did getComputedStyle + scrollHeight +
// getBoundingClientRect, and the anchor's touch handler read six more boxes, all inside the input event.
//
// The page's OWN functions are run over a small DOM model (the pattern queue-single-press.test.js uses). The
// browser-level proof - 200 real keystrokes, 20 real Ctrl+Enter presses, a 5,000 character paste - is
// tools/measure-input-path.mjs and tools/verify-console-input-path.mjs against a live panel.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = page("public/app.js");
const chips = page("public/board/paste-chips.js");

// One top-level function from a classic script, by name. `async` is part of some of them, so the prefix is optional.
function grab(src, name) {
  const m = new RegExp(`(?:^|\\n)(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `the page carries ${name}()`);
  const start = m.index + (m[0].startsWith("\n") ? 1 : 0);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return src.slice(start, end + 3);
}

const NAMES = ["onReplyBoxKey", "acceptReplyNewline", "bindReplyBoxKeys", "scheduleGrowBox"];
const framesDecl = /const boxGrowFrames = new WeakMap\(\);/.exec(app);
assert.ok(framesDecl, "the page declares the per-box frame map");
const source = `${framesDecl[0]}\n${NAMES.map((n) => grab(app, n)).join("\n")}`;

// ---- a DOM small enough to see -----------------------------------------------------------------------------------
class Node {
  constructor(text) {
    this.nodeType = 3;
    this.textContent = String(text);
  }
}

class Box {
  constructor(thread, text = "") {
    this.tagName = "DIV";
    this.dataset = { reply: thread, chipbox: `reply:${thread}` };
    this.isConnected = true;
    this.listeners = new Map();
    this.value = text;
    this.selection = { at: text.length };
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  dispatchEvent(e) {
    for (const fn of this.listeners.get(e.type) || []) fn(e);
    return true;
  }
  fireKey(key, mods = {}) {
    let prevented = false;
    const e = {
      type: "keydown",
      key,
      shiftKey: Boolean(mods.shiftKey),
      ctrlKey: Boolean(mods.ctrlKey),
      metaKey: Boolean(mods.metaKey),
      preventDefault() {
        prevented = true;
      },
    };
    this.dispatchEvent(e);
    return prevented;
  }
  contains() {
    return true;
  }
}

function harness({ text = "line one", queueOffers = false, busy = false } = {}) {
  const inserted = [];
  const sent = [];
  const steered = [];
  const frames = [];
  const grown = [];
  const box = new Box("thread-under-test", text);
  const ctx = {
    document: {
      createTextNode: (t) => new Node(t),
      querySelector: () => box,
    },
    state: { replyDrafts: {}, replyNav: new Map(), justSent: new Map(), jobs: new Map() },
    Map,
    Set,
    WeakMap,
    Boolean,
    String,
    Array,
    Number,
    Object,
    Promise,
    queuePressInFlight: () => false,
    readBox: (el) => (el ? String(el.value) : ""),
    caretOffset: (el) => (el && el.selection ? el.selection.at : 0),
    recallReply: () => {},
    queueOfferedFor: () => queueOffers,
    threadBusy: () => busy,
    turnLive: () => false,
    steerTurn: async (thread, id, t) => {
      steered.push({ thread, id, text: t });
    },
    queueReplyFromBox: async (thread) => {
      sent.push({ thread, queued: true });
    },
    sendReply: (thread) => {
      sent.push({ thread, queued: false });
    },
    insertNodeAt: (el, node) => {
      inserted.push({ el, node });
      el.value += node.textContent;
      el.selection.at = el.value.length;
    },
    growReplyBox: (el) => grown.push(el),
    requestAnimationFrame: (fn) => {
      frames.push(fn);
      return frames.length;
    },
    __inserted: inserted,
    __sent: sent,
    __steered: steered,
    __frames: frames,
    __grown: grown,
    __box: box,
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return ctx;
}

// ---- (a) Ctrl+Enter lands exactly one newline, every press --------------------------------------------------------
test("(a) Ctrl+Enter inserts exactly one newline on the FIRST press, 20 presses in a row", async () => {
  const h = harness({ text: "line one", queueOffers: true, busy: true });
  h.bindReplyBoxKeys(h.__box);

  for (let i = 1; i <= 20; i += 1) {
    const before = h.__box.value.length;
    const prevented = h.__box.fireKey("Enter", { ctrlKey: true });
    assert.equal(prevented, true, `press ${i} claims the key`);
    assert.equal(h.__inserted.length, i, `press ${i} inserts exactly one node`);
    assert.equal(h.__inserted[i - 1].node.textContent, "\n", `press ${i} inserts a newline`);
    assert.equal(h.__box.value.length, before + 1, `press ${i} adds exactly one character`);
  }
  assert.equal(h.__sent.length, 0, "no press sent or queued a reply");
  assert.equal(h.__steered.length, 0, "no press steered a turn");
  assert.equal(h.__frames.length, 1, "20 presses coalesce into ONE growth frame for the box");
  h.__frames[0]();
  assert.equal(h.__grown.length, 1, "and that one frame measures the box once");
});

// ---- (b) the same press on a rebuilt box -----------------------------------------------------------------------
test("(b) a rebuilt box carries its own listener, so a repaint cannot leave Enter unbound", async () => {
  const h = harness();
  const first = new Box("thread-under-test");
  const second = new Box("thread-under-test"); // what a repaint draws: a NEW node, not the first one
  h.bindReplyBoxKeys(first);
  h.bindReplyBoxKeys(second);
  h.bindReplyBoxKeys(first); // idempotent: a second bind on the same node adds no second listener
  assert.equal(first.listeners.get("keydown").length, 1, "one listener on the first node");
  assert.equal(second.listeners.get("keydown").length, 1, "one on the rebuilt node");

  first.fireKey("Enter", { ctrlKey: true });
  second.fireKey("Enter", { ctrlKey: true });
  assert.equal(h.__inserted.length, 2, "each node answered its own press");
  assert.equal(h.__inserted[0].el, first, "the first press inserted into the first box");
  assert.equal(h.__inserted[1].el, second, "the second press inserted into the rebuilt box");

  const restore = grab(app, "restoreTyping");
  assert.ok(restore.includes("bindReplyBoxKeys(box)"), "restoreTyping binds every box a rebuild draws");
});

// ---- (c) the document handler stays out of a bound box's way ------------------------------------------------------
test("(c) the document keydown handler skips a box that answers its own keys", () => {
  const handler = app.slice(app.indexOf('document.addEventListener("keydown", async (e) => {'), app.indexOf("// A keystroke in a composer."));
  assert.ok(handler.includes('const box = e.target.closest && e.target.closest(".reply-box");'), "it finds the reply box");
  assert.ok(handler.includes("if (box.__replyKeysBound) return;"), "and returns for a box that is bound");
  assert.ok(handler.includes("void onReplyBoxKey(e, box);"), "otherwise it is the fallback for an unbound box");
});

// ---- (d) an ordinary key does not walk the box -------------------------------------------------------------------
test("(d) a letter key costs nothing: the handler returns before reading the box", async () => {
  const h = harness();
  let reads = 0;
  h.readBox = (el) => {
    reads += 1;
    return el.value;
  };
  h.__box.fireKey("a");
  assert.equal(reads, 0, "a letter never calls readBox");
  assert.equal(h.__inserted.length, 0, "and inserts nothing");
});

// ---- (e) the autosize measure is one frame, not one per key ------------------------------------------------------
test("(e) growReplyBox is scheduled once per frame, skipped when detached or when the text length did not move", () => {
  const h = harness();
  const box = h.__box;
  box.dataset.grownFor = String(box.value.length);
  h.scheduleGrowBox(box);
  h.scheduleGrowBox(box); // a second key in the same frame joins the same job
  assert.equal(h.__frames.length, 1, "two input events, one animation frame");
  h.__frames[0]();
  assert.equal(h.__grown.length, 0, "same length as the last measure: nothing to re-measure");

  box.value += "x";
  h.scheduleGrowBox(box);
  h.__frames[1]();
  assert.equal(h.__grown.length, 1, "a longer draft is measured, once");

  const dead = new Box("thread-under-test", "gone");
  dead.isConnected = false;
  h.scheduleGrowBox(dead);
  h.__frames[2]();
  assert.equal(h.__grown.length, 1, "a detached (rebuilt) box is not measured");

  const inputListener = app.slice(app.indexOf('// The reply and spawn boxes grow a line at a time'), app.indexOf("// A narrower window means fewer characters"));
  assert.ok(inputListener.includes("scheduleGrowBox(box)"), "the input listener schedules the measure");
  assert.ok(!inputListener.includes("growReplyBox(box)"), "and never runs it inside the event");
});

// ---- (f) a write that changes nothing is not made -----------------------------------------------------------------
test("(f) writeBox leaves a box alone when it already holds the text", () => {
  const write = grab(chips, "writeBox");
  const t = new Box("thread-under-test", "same words");
  let replaced = 0;
  t.replaceChildren = () => {
    replaced += 1;
  };
  const ctx = {
    String,
    Map,
    document: { createTextNode: (s) => new Node(s) },
    readBox: (el) => String(el.value),
    holdSpaces: (s) => s,
  };
  vm.createContext(ctx);
  vm.runInContext(write, ctx);
  ctx.writeBox(t, "same words");
  assert.equal(replaced, 0, "an identical write does not touch the box");
  ctx.writeBox(t, "other words");
  assert.equal(replaced, 1, "a different one does");
});
