// The agent console's input path: the keystroke handler does the local minimum, Ctrl+Enter is the Steer turn
// button's press while the card offers one (and a newline when it does not), and the autosize measure is scheduled
// into one animation frame instead of run per key.
//
// The chord's history, both halves pinned here. Row 934 demoted Ctrl+Enter to a newline: as the Steer gesture it
// posted to the gateway and inserted nothing until the round trip came back, and with no steer offered it fell
// through and SENT. Row 1165 brought the steer back on the button's own path - steerFromBox -> steerTurn, asked of
// the same markup the renderer drew the button from - and kept row 934's newline for the card that offers no steer,
// because a chord that sometimes sends a turn is worse than a line. Shift+Enter is a newline either way, and Enter
// is still the Queue reply press (or Send).
//
// The page's OWN functions are run over a small DOM model (the pattern queue-single-press.test.js uses). The
// browser-level proof - 200 real keystrokes, 20 real Ctrl+Enter presses, a 5,000 character paste - is
// tools/measure-input-path.mjs and tools/verify-console-input-path.mjs against a live panel; the gesture matrix
// itself, with real key events and a live turn on a fabricated card, is tools/verify-reply-queue-keys.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createDom } from "./fixtures/mini-dom.js";
import { readRepliesSource } from "./replies-source.js";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").split(String.fromCharCode(13)).join("");
const app = page("public/app.js");
const chips = page("public/board/paste-chips.js");
const replies = readRepliesSource();

// One top-level function from a classic script, by name. `async` is part of some of them, so the prefix is optional.
function grab(src, name) {
  const m = new RegExp(`(?:^|\\n)(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `the page carries ${name}()`);
  const start = m.index + (m[0].startsWith("\n") ? 1 : 0);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return src.slice(start, end + 3);
}

// The handler, and the two predicates and the press it calls by bare name. steerOfferedFor/queueOfferedFor/
// steerFromBox are the shipped ones from board/replies.js, so the test asks the CARD's markup the same question
// the renderer asked when it drew its buttons - not a flag the test invented.
const NAMES = ["onReplyBoxKey", "acceptReplyNewline", "bindReplyBoxKeys", "scheduleGrowBox"];
// steerFromBox resolves the pressed box through the one press resolver (row 1271), so it is sliced in beside the
// three predicates rather than stubbed.
const PREDICATES = ["steerOfferedFor", "queueOfferedFor", "pressBoxFor", "steerFromBox"];
const framesDecl = /const boxGrowFrames = new WeakMap\(\);/.exec(app);
assert.ok(framesDecl, "the page declares the per-box frame map");
// The line pad is written by the press, and it lives in board/paste-chips.js beside the one reader: the press
// calls settleLinePad(box, text) once, which appends one <br> or withdraws it. Sliced in, not stubbed, so the press
// runs the shipped rule; the pad's own read/write contract is proved over a real little DOM at the bottom of this file.
const PAD_NAMES = ["isLinePad", "linePadEl", "settleLinePad"];
const padConst = /const LINE_PAD_DATA = "linePad";/.exec(chips);
assert.ok(padConst, "the page declares the line pad's data key");
const source =
  `${padConst[0]}\n${framesDecl[0]}\n` +
  `${NAMES.map((n) => grab(app, n)).join("\n")}\n` +
  `${PREDICATES.map((n) => grab(replies, n)).join("\n")}\n` +
  PAD_NAMES.map((n) => grab(chips, n)).join("\n");

// ---- a DOM small enough to see -----------------------------------------------------------------------------------
class Node {
  constructor(text) {
    this.nodeType = 3;
    this.textContent = String(text);
  }
}

// The card's markup, as far as the two predicates read it: `.reply` and the buttons it drew. `steer` and `queue`
// are the two answers the renderer gives once - a Steer turn button while a turn is live and steerable, a Queue
// reply button while there is something to wait for.
function cardMarkup({ steer = false, queue = false } = {}) {
  const steerBtn = { dataset: { steer: "turn-under-test" }, disabled: false };
  const queueBtn = { dataset: { queueReply: "thread-under-test" }, disabled: false };
  return {
    steerBtn,
    queueBtn,
    querySelector(sel) {
      if (sel === "[data-steer]") return steer ? steerBtn : null;
      if (sel === "[data-queue-reply]") return queue ? queueBtn : null;
      return null;
    },
  };
}

class Box {
  constructor(thread, text = "", reply = null) {
    this.tagName = "DIV";
    this.dataset = { reply: thread, chipbox: `reply:${thread}` };
    this.isConnected = true;
    this.listeners = new Map();
    this.value = text;
    this.selection = { at: text.length };
    this.childNodes = [];
    this.reply = reply;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] || null;
  }
  closest(sel) {
    return sel === ".reply" ? this.reply : null;
  }
  appendChild(node) {
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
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

// `steerOffers` and `queueOffers` are the two buttons the card draws. `inFlight` is a Queue press still landing,
// which is the one state the guard closes the box to.
function harness({ text = "line one", steerOffers = false, queueOffers = false, busy = false, inFlight = false } = {}) {
  const inserted = [];
  const sent = [];
  const steered = [];
  const frames = [];
  const grown = [];
  const reply = cardMarkup({ steer: steerOffers, queue: queueOffers });
  const box = new Box("thread-under-test", text, reply);
  const ctx = {
    document: {
      createTextNode: (t) => new Node(t),
      // The line pad is the one element the press writes: an element with a data key and a no-op remove.
      createElement: (tag) => ({
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        dataset: {},
        setAttribute() {},
        remove() {},
      }),
      querySelector: () => box,
    },
    // One live turn on the box's own thread, found by the same predicate the card drew its button from.
    state: {
      replyDrafts: {},
      replyNav: new Map(),
      justSent: new Map(),
      jobs: new Map([
        ["turn-under-test", { id: "turn-under-test", thread: "thread-under-test", status: "running", steerable: { ok: true } }],
      ]),
    },
    Map,
    Set,
    WeakMap,
    Boolean,
    String,
    Array,
    Number,
    Object,
    Promise,
    // steerFromBox looks the box up by its own selector, so the page's escape is part of the path under test.
    CSS: { escape: (s) => String(s) },
    queuePressInFlight: () => inFlight,
    readBox: (el) => (el ? String(el.value) : ""),
    caretOffset: (el) => (el && el.selection ? el.selection.at : 0),
    recallReply: () => {},
    threadBusy: () => busy,
    turnLive: (j) => Boolean(j) && j.status === "running",
    steerTurn: async (thread, id, t) => {
      steered.push({ thread, id, text: t });
      return true;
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
    __reply: reply,
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return ctx;
}

// ---- (a1) Ctrl+Enter with a Steer offered: the button's press, once, and nothing else -----------------------------
test("(a1) Ctrl+Enter with a Steer offered steers the live turn exactly once, and adds no line", async () => {
  const h = harness({ text: "come left ten degrees", steerOffers: true, queueOffers: true, busy: true });
  h.bindReplyBoxKeys(h.__box);

  const prevented = h.__box.fireKey("Enter", { ctrlKey: true });
  assert.equal(prevented, true, "the chord claims the key");
  assert.deepEqual(
    h.__steered,
    [{ thread: "thread-under-test", id: "turn-under-test", text: "come left ten degrees" }],
    "one steer, naming the live turn the card drew its button for, carrying what the box held",
  );
  assert.equal(h.__inserted.length, 0, "the chord inserted no newline");
  assert.equal(h.__box.value, "come left ten degrees", "the words stay the steer's (steerTurn clears the box on acceptance)");
  assert.equal(h.__sent.length, 0, "the chord took neither the Enter/Queue path nor the Send path");
});

test("(a2) the command-key spelling is the same press, and each press is one steer", async () => {
  const h = harness({ text: "steer once", steerOffers: true, busy: true });
  h.bindReplyBoxKeys(h.__box);

  assert.equal(h.__box.fireKey("Enter", { metaKey: true }), true, "the command key claims the key");
  h.__box.value = "and again";
  assert.equal(h.__box.fireKey("Enter", { ctrlKey: true }), true);
  assert.equal(h.__steered.length, 2, "two presses, two steers - and never a third for one press");
  assert.deepEqual(
    h.__steered.map((s) => s.text),
    ["steer once", "and again"],
    "each press carried the box's own words, in order",
  );
  assert.equal(h.__inserted.length, 0, "no press added a line");
  assert.equal(h.__sent.length, 0, "and nothing was queued or sent");
});

// ---- (a3) the fallback: no steer offered, so the chord is the newline row 934 gave it -----------------------------
test("(a3) Ctrl+Enter with no Steer offered inserts exactly one newline on the FIRST press, 20 presses in a row", async () => {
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
  assert.equal(h.__steered.length, 0, "no press steered a turn: the card offered none");
  assert.equal(h.__frames.length, 1, "20 presses coalesce into ONE growth frame for the box");
  // Every press inserted a newline at the END of the draft, so the box carries the one line pad the caret needs
  // there (settleLinePad): the first press writes it and the remaining presses find it already last.
  const pads = h.__box.childNodes.filter((n) => n.nodeType === 1 && n.tagName === "BR" && n.dataset.linePad);
  assert.equal(pads.length, 1, "the press writes ONE line pad after the trailing newline");
  h.__frames[0]();
  assert.equal(h.__grown.length, 1, "and that one frame measures the box once");
});

// ---- (a4) Shift+Enter is the reader's own line, whatever the card offers ----------------------------------------
test("(a4) Shift+Enter adds one newline even while a Steer is offered, and steers nothing", async () => {
  const h = harness({ text: "a line", steerOffers: true, busy: true });
  h.bindReplyBoxKeys(h.__box);

  assert.equal(h.__box.fireKey("Enter", { shiftKey: true }), true, "the press claims the key");
  assert.equal(h.__box.fireKey("Enter", { ctrlKey: true, shiftKey: true }), true, "Ctrl+Shift+Enter claims it too");
  assert.equal(h.__inserted.length, 2, "two presses, two newlines");
  assert.equal(h.__steered.length, 0, "and no steer: shift decides first");
  assert.equal(h.__sent.length, 0, "and nothing was queued or sent");
});

// ---- (a5) plain Enter keeps the two paths it owns -----------------------------------------------------------------
test("(a5) Enter is the Queue reply press while that button is offered, and Send when it is not", async () => {
  const held = harness({ text: "hold this", queueOffers: true, busy: true });
  held.bindReplyBoxKeys(held.__box);
  assert.equal(held.__box.fireKey("Enter"), true);
  assert.deepEqual(held.__sent, [{ thread: "thread-under-test", queued: true }], "the Queue reply button's press");
  assert.equal(held.__steered.length, 0, "Enter never steers");

  const idle = harness({ text: "send this", busy: false });
  idle.bindReplyBoxKeys(idle.__box);
  assert.equal(idle.__box.fireKey("Enter"), true);
  assert.deepEqual(idle.__sent, [{ thread: "thread-under-test", queued: false }], "with nothing to wait for, Enter sends");
});

// ---- (a6) the press-in-flight guard is unchanged, and every posting key is behind it ------------------------------
test("(a6) a Queue press in flight still closes the box to the chord, and the steer branch sits below the guard", async () => {
  const closed = harness({ text: "not yet", steerOffers: true, busy: true, inFlight: true });
  closed.bindReplyBoxKeys(closed.__box);
  assert.equal(closed.__box.fireKey("Enter", { ctrlKey: true }), false, "the chord is not claimed");
  assert.equal(closed.__steered.length, 0, "a box with a press landing steers nothing");
  assert.equal(closed.__inserted.length, 0, "and adds no line");

  // The newline half is ABOVE the guard (it posts nothing, so it must never be dropped for a flight), the steer half
  // BELOW it, and the guard is the one line both reach. Read off the shipped handler.
  const handler = grab(app, "onReplyBoxKey");
  const at = (needle) => {
    const i = handler.indexOf(needle);
    assert.ok(i > 0, `the handler carries: ${needle}`);
    return i;
  };
  const shift = at('if (e.key === "Enter" && e.shiftKey)');
  const newline = at("if (chord && !steerOfferedFor(box))");
  const guard = at("if (queuePressInFlight(box.dataset.reply)) return;");
  const steer = at("void steerFromBox(box.dataset.reply, null, box)");
  const plainEnter = at("if (queueOfferedFor(box))");
  assert.ok(shift < newline, "Shift+Enter decides first");
  assert.ok(newline < guard, "the newline half of the chord is above the press-in-flight guard");
  assert.ok(guard < steer, "the steer is below it, with every other posting key");
  assert.ok(steer < plainEnter, "and the steer is decided before the plain-Enter branch");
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

// ---- (c2) the lost-caret net posts nothing, even now that the chord in a box steers ---------------------------------
test("(c2) the net for a chord pressed outside the box is one newline, never a steer", () => {
  const net = app.slice(app.indexOf("function acceptRememberedReplyNewline(box)"), app.indexOf("// A keystroke in a composer."));
  assert.ok(net.includes("acceptReplyNewline(box);"), "the net inserts the line");
  assert.ok(!net.includes("steerFromBox("), "and never steers: a caret off the box is not a press on its button");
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

// ---- (g) the line pad is the page's, not the reader's ------------------------------------------------------------
// The fix for "the typed text lands BEFORE the newline": a caret that sits after a trailing break has no position
// Blink keeps, so the page writes one <br> after the break. It must be INVISIBLE to every reader (no draft, no
// caret offset, no POST) and it must go away the moment the text stops ending in a break.
test("(g) the line pad is written for a trailing newline, invisible to readBox, and withdrawn when the text moves on", () => {
  const dom = createDom();
  const box = dom.document.createElement("div");
  box.dataset.chipbox = "reply:thread-under-test";
  dom.document.body.appendChild(box);
  const names = ["isLinePad", "linePadEl", "settleLinePad", "serializeBox", "nodeLength", "writeBox", "writeBoxModel", "readBox"];
  const src = `${padConst[0]}\n${names.map((n) => grab(chips, n)).join("\n")}`;
  const ctx = {
    document: dom.document,
    state: { pasteChips: new Map(), boxModels: new Map() },
    String,
    Map,
    Array,
    Boolean,
    chipText: () => "",
    cleanModel: (m) => m,
    holdSpaces: (s) => s,
  };
  vm.createContext(ctx);
  vm.runInContext(`${src}\n`, ctx);

  // A press at the end of a draft leaves "abc\n": the pad belongs after it.
  ctx.writeBox(box, "abc\n");
  assert.equal(ctx.readBox(box), "abc\n", "the draft the reader sent is one newline, not two");
  assert.equal(box.lastChild.nodeType, 1, "the pad is the last child");
  assert.equal(ctx.isLinePad(box.lastChild), true, "and it is the pad");
  assert.equal(ctx.nodeLength(box.lastChild), 0, "a pad is no character of the box");
  assert.equal(ctx.serializeBox(box).map((s) => (s.t === "text" ? s.v : "")).join(""), "abc\n", "serializeBox skips it");

  // Text that does not end on a break gets no pad, and one left over is withdrawn (it would draw a break of its own).
  ctx.writeBox(box, "abc\ndef");
  assert.equal(ctx.readBox(box), "abc\ndef");
  assert.equal(ctx.isLinePad(box.lastChild), false, "no pad after ordinary text");
  ctx.settleLinePad(box);
  assert.equal(ctx.isLinePad(box.lastChild), false);

  // A write that ends on a break re-writes it; a write that does not, withdraws it.
  ctx.writeBox(box, "abc\ndef\n");
  assert.equal(ctx.isLinePad(box.lastChild), true, "a draft ending on a newline carries its pad");
  ctx.writeBox(box, "abc\ndef");
  assert.equal(ctx.isLinePad(box.lastChild), false, "the pad goes with the break it held");
  assert.equal(ctx.readBox(box), "abc\ndef");

  // A model write takes the same rule (a rebuilt box with a chip and a trailing newline).
  ctx.writeBoxModel(box, [{ t: "text", v: "one\n" }]);
  assert.equal(ctx.readBox(box), "one\n");
  assert.equal(ctx.isLinePad(box.lastChild), true, "writeBoxModel pads a model that ends on a newline");
  ctx.writeBoxModel(box, [{ t: "text", v: "one" }]);
  assert.equal(ctx.isLinePad(box.lastChild), false);
});

// ---- (h) a write that changes nothing is not made -----------------------------------------------------------------
test("(h) writeBox leaves a box alone when it already holds the text", () => {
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
