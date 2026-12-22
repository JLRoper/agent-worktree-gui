// The Queue card SHAPE's first layout, paid once off-screen before the reader opens the tab (queue row 1444).
//
// WHY. Row 1443 left the reader's first Queue switch at 50.5 ms with 40.5 ms of it LAYOUT: the card shape's
// first-ever layout, paid inside the click because nothing has laid a card out before the tab is opened. The second
// switch, the same 64 cards over a pane that already holds them, spends 14.7 ms on the same work. The page now lays
// ONE card out off-screen, once, at an idle moment after the first paint.
//
// WHAT THIS FILE PINS, from the paint's own code rather than from a screenshot:
//   1. it builds exactly ONE card, from the pane's own markup (taskCardHtml), in a box that is hidden, off screen and
//      of the card's own width, and reads one layout out of it;
//   2. the box is removed in the same task, so the page keeps no node and the pane's first-fill check never sees it;
//   3. a rail that has no width yet (the reader has not opened it) warms nothing and waits for the rail's first size,
//      then warms once;
//   4. one attempt per page load: a second call builds nothing, and a warm-up that throws leaves no box behind and is
//      not retried.
import assert from "node:assert/strict";
import test from "node:test";
import { queueCardsSource, sliceRegions } from "../tools/panel-testkit.mjs";

const cards = queueCardsSource();
const region = sliceRegions(cards, "the queue sub-tab");

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// ---- the page's globals, as the warm-up sees them -------------------------------------------------------
// The page provides these three at call time: relTime is app.js's own formatter, and the two frame clocks are the
// browser's. Synchronous here so one call is one turn of the test.
globalThis.relTime = () => "90m";

let clockMode = "sync";
globalThis.requestAnimationFrame = (fn) => {
  if (clockMode === "sync") fn();
  return 1;
};
let idleCalls = 0;
globalThis.requestIdleCallback = (fn) => {
  idleCalls += 1;
  if (clockMode === "sync") fn();
  return 1;
};

// The observers the region keeps: one per instance, disconnected as soon as the warm-up lands.
class FakeResizeObserver {
  constructor(fn) {
    this.fn = fn;
    this.observed = [];
    this.disconnected = 0;
    FakeResizeObserver.last = this;
  }
  observe(el) {
    this.observed.push(el);
  }
  disconnect() {
    this.disconnected += 1;
  }
}
globalThis.ResizeObserver = FakeResizeObserver;

// A document as far as the warm-up needs one: the rail it measures (or the absence of it), the node it builds, and
// the body it appends to. `reads` records every offsetHeight the code asks for - the layout it forces.
function fakeDocument({ railWidth = 479, railHidden = false, rail = true } = {}) {
  const made = [];
  const body = {
    children: [],
    appendChild(node) {
      body.children.push(node);
    },
  };
  const bodyBox = {
    clientWidth: railWidth,
    clientHeight: 700,
  };
  const railEl = rail
    ? {
        hidden: railHidden,
        querySelector: (sel) => (sel === ".as-body" ? bodyBox : null),
      }
    : null;
  const document_ = {
    getElementById: (id) => (id === "assistant" ? railEl : null),
    createElement: (tag) => {
      const node = {
        tag,
        attrs: {},
        style: { cssText: "" },
        innerHTML: "",
        children: [],
        removed: 0,
        reads: 0,
        setAttribute(name, value) {
          node.attrs[name] = value;
        },
        appendChild(child) {
          node.children.push(child);
        },
        remove() {
          node.removed += 1;
          body.children = body.children.filter((c) => c !== node);
        },
      };
      Object.defineProperty(node, "offsetHeight", {
        get() {
          node.reads += 1;
          return 96;
        },
      });
      made.push(node);
      return node;
    },
    body,
  };
  return { document: document_, body, made };
}

// The region, as the pane's own tests build it: the row cut and the drag cut come with it (their markers carry the
// same name), and each deps name is handed in exactly as public/queue-cards.js hands it to the page.
function build() {
  const state = { assistant: { assistantId: "assistant-1" }, assistantView: { subTab: "chat", assistant: "assistant-1" } };
  const api = new Function(
    "esc",
    "assistantIds",
    "sessionById",
    "assistantThreadName",
    "hostFor",
    "paneIdFor",
    "typingInside",
    "state",
    "apiFetch",
    "applyAssistant",
    "setErr",
    "asPost",
    "as$",
    "activeSessionId",
    "isAssistant",
    `${region}
return { scheduleQueueCardWarmup, warmQueueCardLayout, QUEUE_WARM_TASK };`,
  )(
    esc,
    () => ["assistant-1"],
    (id) => ({ id, name: "Assistant #1" }),
    (t) => t,
    () => null,
    (id, kind) => `as-${id}-${kind}`,
    () => false,
    state,
    async () => reply({ queue: { tasks: [] }, assistant: {} }),
    () => {},
    () => {},
    async () => ({}),
    () => null,
    () => "assistant-1",
    (id) => String(id) === "assistant-1",
  );
  return api;
}

test("the warm-up lays ONE card out, in a hidden box of the card's own width, and throws the box away", () => {
  clockMode = "sync";
  const { document: doc, body, made } = fakeDocument({ railWidth: 479 });
  globalThis.document = doc;
  const api = build();
  api.scheduleQueueCardWarmup();

  assert.equal(made.length, 1, "one node is built, not a list");
  const box = made[0];
  assert.equal(box.attrs["aria-hidden"], "true", "the box is out of the accessibility tree");
  // 479 is the rail body's content box and 16 is the subpane's two 8 px paddings: the box is the `.as-qpane` group's
  // own width, so the card inside it is the width a real card is.
  assert.match(box.style.cssText, /position:fixed/, "fixed, so it can be parked far off screen without a scrollbar");
  assert.match(box.style.cssText, /left:-20000px/, "off screen to the left");
  assert.match(box.style.cssText, /visibility:hidden/, "hidden but still laid out (display:none would warm nothing)");
  assert.match(box.style.cssText, /pointer-events:none/, "nothing can hover or press it");
  assert.match(box.style.cssText, /width:463px/, "the card's own width, not a guess");
  assert.equal(
    (box.innerHTML.match(/data-as-qrow="/g) || []).length,
    1,
    "exactly one card, built from the pane's own markup",
  );
  for (const part of ["as-qpane", "as-task-head", "as-task-title", "as-task-body", "as-task-actions"]) {
    assert.ok(box.innerHTML.includes(part), `the warm card carries the pane's own ${part}`);
  }
  assert.equal(box.reads, 1, "one layout is forced, and it is the layout the first Queue switch would have paid");
  assert.equal(box.removed, 1, "the box is removed in the same task");
  assert.deepEqual(body.children, [], "the page keeps no node from the warm-up");
});

test("one attempt per page load: a second ask builds nothing", () => {
  clockMode = "sync";
  const { document: doc, made } = fakeDocument();
  globalThis.document = doc;
  const api = build();
  api.scheduleQueueCardWarmup();
  api.scheduleQueueCardWarmup();
  api.warmQueueCardLayout();
  assert.equal(made.length, 1, "the shape is warmed once, however many paints ask for it");
});

test("a rail with no width yet warms nothing, waits for its first size, and warms then", () => {
  clockMode = "sync";
  const first = fakeDocument({ railHidden: true });
  globalThis.document = first.document;
  const api = build();
  api.scheduleQueueCardWarmup();
  assert.equal(first.made.length, 0, "a hidden rail has no width to warm at");
  const observer = FakeResizeObserver.last;
  assert.ok(observer, "one ResizeObserver is left waiting on the rail");
  assert.equal(observer.observed.length, 1, "it watches the rail itself");
  assert.equal(observer.disconnected, 0, "and stays connected while there is nothing to measure");

  // The reader opens the rail: the same document, now with a width.
  first.document.getElementById = (id) =>
    id === "assistant"
      ? { hidden: false, querySelector: (sel) => (sel === ".as-body" ? { clientWidth: 479 } : null) }
      : null;
  observer.fn([{ contentRect: { width: 479 } }]);
  assert.equal(observer.disconnected, 1, "the observer is disconnected the moment the warm-up lands");
  assert.equal(first.made.length, 1, "one card, laid out at the rail's own width");
  assert.match(first.made[0].style.cssText, /width:463px/);
});

test("a warm-up that throws leaves no box behind and is not retried", () => {
  clockMode = "sync";
  const { document: doc, body, made } = fakeDocument();
  const realAppend = body.appendChild;
  let appends = 0;
  body.appendChild = (node) => {
    appends += 1;
    if (appends === 1) throw new Error("the body refused the node");
    realAppend(node);
  };
  globalThis.document = doc;
  const api = build();
  api.scheduleQueueCardWarmup();
  assert.equal(appends, 1, "the attempt was made");
  assert.equal(made[0].removed, 1, "the box is removed even when the append threw");
  api.scheduleQueueCardWarmup();
  assert.equal(appends, 1, "a failed warm-up is not retried: the click costs what it did before this row");
});
