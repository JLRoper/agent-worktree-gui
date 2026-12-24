// Row #818: submitting an input latches the session pane to the bottom of every arriving turn.
//
// WHAT THIS PINS. A reader types into a session's input and submits; the answer arrives below the window, because the
// pane's own follow only ever carried a reader who was ALREADY at the foot. The fix is one latch with one decision:
// a submit (or the jump-to-latest chip) arms it, a turn or a composer growth or a resize re-pins while it is armed,
// the reader's own scroll up past the band lets go, and switching session clears it. This file drives:
//
//   the PURE RULE       `followTailNext` evaluated straight out of public/board/conversation.js - no DOM, no state
//   the DOM HOOK        `followTailEvent` / `followTailSubmit` / `followTailScroll` / `followTailShow`, evaluated from
//                       the same region against fake boxes that obey the browser's one scroll rule
//   the APPEND PATH     `stickCardBodySoon` and `cardBodyFollowing` out of public/board/job-line.js, which is what a
//                       streamed line actually calls - a pane whose latch is on follows even after a clamp has written
//                       `_atBottom = false`
//
// There is no layout engine in `npm test`, so a box here is `scrollHeight` / `clientHeight` / a clamped `scrollTop`
// that records every write. The shipped code changes behaviour only by changing what this rule answers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readRepliesSource } from "./replies-source.js";
import vm from "node:vm";
import { consoleSource, sliceRegion } from "../tools/panel-testkit.mjs";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const conversation = page("public/board/conversation.js");
const consoleSrc = consoleSource();

function grab(src, name, where) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${where} still carries ${name}()`);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is still a top-level function`);
  return src.slice(start, end + 3);
}

// ---- the fixture: the latch region, the append path, and one browser rule ---------------------------------------
const code = [
  "const cardStickPending = new Set();",
  "let cardStickFrame = 0;",
  sliceRegion(conversation, "the follow latch"),
  grab(consoleSrc, "cardBodyFollowing", "public/board/job-line.js"),
  grab(consoleSrc, "stickCardBodySoon", "public/board/job-line.js"),
].join("\n");

const frames = [];
const context = {
  state: { followTail: { on: false, thread: null } },
  WeakSet,
  Set,
  Map,
  Math,
  Number,
  Boolean,
  String,
  CSS: { escape: (s) => String(s) },
  requestAnimationFrame: (fn) => {
    frames.push(fn);
    return frames.length;
  },
  // The page's own pieces, stubbed to the one answer each has to give here.
  isCardScrollport: (body) => Boolean(body) && body._pane !== false,
  cardBodyHeld: () => false,
  cardTailConsole: () => null,
  paintToBottom: () => {},
  cardBodyOf: (el) => (el && el._body) || null,
  // The console's ONE writer: a clamped assignment that remembers where the panel put the box.
  setScroll: (el, v) => {
    el.scrollTop = v;
    el._selfTop = el.top;
  },
  document: { querySelectorAll: () => [] },
};
vm.createContext(context);
vm.runInContext(code, context);

const settle = () => {
  while (frames.length) frames.shift()();
};

// The page's own document, as much of it as the latch uses: every card drawn for a thread, and its body. A rebuilt
// card is a fresh node, so the registry is reset with each fresh pane below.
const cards = [];
context.document = {
  querySelectorAll: (sel) => {
    const m = /data-thread="([^"]+)"/.exec(String(sel));
    return cards.filter((c) => !m || c.dataset.thread === m[1]);
  },
};

// A press of Enter / Send from inside the pane: the hook is handed the box the reader typed in, and the stub
// cardBodyOf above resolves the body the box is drawn in.
const press = (body) => context.followTailSubmit("turn-1", { _body: body });

// ---- the boxes ---------------------------------------------------------------------------------------------------
class Box {
  constructor({ content = 3000, view = 400, top = 0, thread = "turn-1" } = {}) {
    this.content = content;
    this.clientHeight = view;
    this.top = top;
    this.thread = thread;
    this.isConnected = true;
    this.dataset = { thread };
    this.writes = [];
  }
  get scrollHeight() {
    return this.content;
  }
  get scrollTop() {
    return this.top;
  }
  set scrollTop(v) {
    const clamped = Math.max(0, Math.min(Number(v) || 0, this.scrollHeight - this.clientHeight));
    this.writes.push(clamped);
    this.top = clamped;
  }
  get max() {
    return this.scrollHeight - this.clientHeight;
  }
  grow(px) {
    this.content += px;
  }
  closest(sel) {
    return sel === ".job[data-thread]" ? { dataset: { thread: this.thread } } : null;
  }
}

// A console drawn inside the pane: the append path is handed the turn's <pre>, and the pane is what follows.
const consoleIn = (body) => ({ _body: body });

const fresh = () => {
  context.state.followTail = { on: false, thread: null };
  cards.length = 0;
  const body = new Box({ top: 3000 - 400 - 200 }); // a reader parked 200 px above the foot, mid-history
  cards.push({ dataset: { thread: body.thread }, querySelector: (sel) => (sel === ".job-body" ? body : null) });
  return body;
};

// The reader's own scroll, as the page hears it: the scroll listener records `_atBottom` with the sheet's band first
// (noteCardBodyScroll) and then asks the latch.
const CARD_TAIL_PX = 8;
const readerScroll = (body, top) => {
  body.scrollTop = top;
  body._atBottom = body.max - body.top <= CARD_TAIL_PX;
  context.followTailScroll(body);
};

// ---- the pure rule -----------------------------------------------------------------------------------------------

test("the rule is one small function of (latch, event): submit arms, in the session's own thread", () => {
  const armed = context.followTailNext({ on: false, thread: null }, "submit", { thread: "t1" });
  assert.deepEqual({ ...armed }, { on: true, thread: "t1" }, "a submit arms on the thread the box is bound to");
  assert.deepEqual({ ...context.followTailNext(null, "submit", { thread: "t1" }) }, { on: true, thread: "t1" });
});

test("a turn while armed keeps following; a turn in another session neither arms nor clears this one", () => {
  const armed = { on: true, thread: "t1" };
  assert.equal(context.followTailNext(armed, "turn", { thread: "t1" }).on, true, "the turn that arrives follows");
  assert.equal(context.followTailNext(armed, "grow", { thread: "t1" }).on, true, "a taller composer follows too");
  const foreign = context.followTailNext(armed, "turn", { thread: "t2" });
  assert.deepEqual({ ...foreign }, { on: true, thread: "t1" }, "another thread's turn leaves the record alone");
});

test("a scroll up past the band lets go; a reader still within the band is still following", () => {
  const armed = { on: true, thread: "t1" };
  assert.equal(context.followTailNext(armed, "scroll", { thread: "t1", gap: 40 }).on, false, "40 px up is reading");
  assert.equal(context.followTailNext(armed, "scroll", { thread: "t1", gap: 4 }).on, true, "4 px is the band");
  assert.equal(context.followTailNext({ on: false, thread: "t1" }, "scroll", { thread: "t1", gap: 0 }).on, false, "scrolling down to the foot is not a latch");
});

test("switching session clears it; a jump re-arms it", () => {
  assert.deepEqual({ ...context.followTailNext({ on: true, thread: "t1" }, "session", { thread: "t2" }) }, { on: false, thread: "t2" });
  assert.deepEqual({ ...context.followTailNext({ on: false, thread: "t1" }, "jump", { thread: "t1" }) }, { on: true, thread: "t1" });
});

// ---- the DOM hook ------------------------------------------------------------------------------------------------

test("a submit from the composer latches the pane and puts it on its foot", () => {
  const body = fresh();
  assert.equal(body.max - body.top, 200, "the reader is mid-history");
  press(body);
  assert.equal(context.state.followTail.on, true, "the press armed the latch");
  assert.equal(context.state.followTail.thread, "turn-1");
  assert.equal(body.max - body.top, 0, "and the pane went to its foot");
  assert.equal(body.writes.length, 1, "one write, through the console's own writer");
  assert.equal(body._followLatch, true, "the node carries the latch for every append path to read");
});

test("the appended turn re-pins: a clamp that wrote _atBottom = false does not stop a latched pane", () => {
  const body = fresh();
  press(body);
  body._atBottom = false; // a rebuild or the browser's clamp, mid-repaint
  assert.equal(context.cardBodyFollowing(body), true, "the latch outranks the node's own record");

  const pre = consoleIn(body);
  body.writes.length = 0;
  body.grow(240); // the answer lands
  context.stickCardBodySoon(pre);
  settle();
  assert.equal(body.max - body.top, 0, "the newest line is on screen: the pane followed it");
  assert.deepEqual(body.writes, [body.max], "exactly one write, to the new foot");
});

test("a reader who scrolled up is not fought: the scroll unlatches, and the next turn moves nothing", () => {
  const body = fresh();
  press(body);
  // the reader drags the bar back up
  readerScroll(body, body.max - 120);
  assert.equal(context.state.followTail.on, false, "past the band the latch lets go");
  assert.equal(body._followLatch, false, "and the node stops following");

  body.writes.length = 0;
  body.grow(300);
  context.stickCardBodySoon(consoleIn(body));
  settle();
  context.followTailEvent(body, "turn", { thread: "turn-1" });
  assert.deepEqual(body.writes, [], "no stick path wrote to a pane the reader is reading");
  assert.equal(body.max - body.top, 420, "the content grew and the view stayed where the reader left it");
});

test("a scroll in a pane that was never armed is not read as an instruction", () => {
  const body = fresh();
  readerScroll(body, body.max - 60);
  assert.equal(context.state.followTail.on, false, "an untouched pane stays untouched");
  body.writes.length = 0;
  context.stickCardBodySoon(consoleIn(body));
  settle();
  assert.deepEqual(body.writes, [], "and nothing was moved for it");
});

test("the jump-to-latest chip re-arms, and the next turn follows again", () => {
  const body = fresh();
  press(body);
  readerScroll(body, body.max - 300);
  assert.equal(context.state.followTail.on, false, "the reader took the pane over");

  context.followTailEvent(body, "jump", { thread: "turn-1" });
  assert.equal(context.state.followTail.on, true, "the reader's own jump is a submit's equal");
  assert.equal(body.max - body.top, 0, "and it landed on the newest turn");
  body.writes.length = 0;
  body.grow(180);
  context.stickCardBodySoon(consoleIn(body));
  settle();
  assert.equal(body.max - body.top, 0, "the next turn follows the jump");
});

test("switching session clears the latch, and the new session's turns are not followed", () => {
  const body = fresh();
  press(body);
  context.followTailShow("turn-2");
  assert.equal(context.state.followTail.on, false, "the latch belongs to the session it was armed in");
  assert.equal(context.state.followTail.thread, "turn-2");
  assert.equal(body._followLatch, false, "the node the reader left stops following");

  readerScroll(body, body.max - 200);
  body.writes.length = 0;
  body.grow(400);
  context.stickCardBodySoon(consoleIn(body));
  settle();
  context.followTailEvent(body, "turn", { thread: "turn-2" });
  assert.deepEqual(body.writes, [], "a turn in the session now on screen does not move the old pane");
});

test("the composer growing and the pane resizing re-pin a latched pane", () => {
  const body = fresh();
  press(body);
  body.grow(60); // the composer wrapped to another line, so the foot moved down
  context.followTailEvent(body, "grow", { thread: "turn-1" });
  assert.equal(body.max - body.top, 0, "the taller composer did not push the newest turn under the fold");

  body.clientHeight = 240; // the pane shrank
  context.followTailEvent(body, "grow", { thread: "turn-1" });
  assert.equal(body.max - body.top, 0, "and a resized pane still ends on its newest line");
});

// ---- the call sites the page hands these events from -------------------------------------------------------------
// The hook is only as good as the wiring: a submit, the reader's scroll, the jump chip, a resize, a session switch.
test("the shipped page arms on submit, reads the reader's scroll, and relatches on the jump chip", () => {
  const replies = readRepliesSource();
  assert.ok(replies.includes("if (!preset && !heldId && typeof followTailSubmit === \"function\") followTailSubmit(thread, target);"), "Enter / Send arms the latch");
  assert.ok(replies.includes("typeof followTailSubmit === \"function\") followTailSubmit(thread, target);\n  // The flight is claimed"), "Queue reply arms it too");
  assert.ok(replies.includes("typeof followTailSubmit === \"function\") followTailSubmit(thread, pressed);"), "Ctrl+Enter / Steer arms it too");

  // The jump chip's press is public/board/click-router.js's since step 2.1, and the page loads it just before app.js.
  const app = `${page("public/board/click-router.js")}\n${page("public/app.js")}`;
  assert.ok(app.includes("followTail: { on: false, thread: null },"), "the latch has its page record");
  assert.ok(app.includes("        followTailScroll(pre);"), "the session pane's own scroll asks the latch");
  assert.ok(app.includes('followTailEvent(body, "jump", { thread: followTailThreadOf(body) });'), "the jump chip relatches");
  assert.ok(app.includes('for (const body of document.querySelectorAll(".job-body")) followTailEvent(body, "grow");'), "a resize re-pins");
  assert.ok(app.includes("if (cardBody && cardBody._followLatch) followTailEvent(cardBody, \"grow\");"), "a taller composer re-pins");
  assert.ok(app.includes("followTailShow(next);"), "another tree's chat on screen clears it");

  const assistant = page("public/assistant.js");
  assert.ok(assistant.includes("if (id === activeSessionId()) followTailShow(thread);"), "switching session clears it");
  assert.ok(assistant.includes("!body._followLatch"), "the assistant's own pin honours the latch");
  assert.ok(consoleSrc.includes("body._followLatch === true ||"), "cardBodyFollowing reads the latch for every append path");
});
