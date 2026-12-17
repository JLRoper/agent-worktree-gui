// The assistant pane's turn draw: a rebuilt card carries the turns it drew identically, and a console that was carried
// is not measured again.
//
// WHY. Row #1157, from row #1156's report: the largest remaining task on the busy fixture was the assistant pane
// drawing a turn - one conversation card rebuilt wholesale, 47.13 ms in the frame whose largest call was
// conversation.js:560 (docs/reports/project-section-rebuild-2.30.4.html). The card rebuild (public/assistant.js
// renderAssistantChat) replaced every node, and then restoreScrolls read scrollHeight/scrollTop of every console in the
// new card, forcing the whole card's layout inside the frame that had just swapped it in. Measured at five open turns:
// 32.2 ms task, 14.4 ms of it JavaScript, 7.2 ms of that the restore.
//
// WHAT IS DRIVEN: the shipped functions, sliced by name out of public/board/job-line.js and
// public/board/conversation.js (the pattern test/row-flush.test.js uses), over fake console nodes and fake turn nodes.
// The property asserted is the one the change is: a console the rebuild never touched is never measured, a console the
// rebuild did build is placed exactly as before, and an unchanged turn keeps its node.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const board = readFileSync(path.join(ROOT, "public/board/job-line.js"), "utf8").replace(/\r\n/g, "\n");
const conversation = readFileSync(path.join(ROOT, "public/board/conversation.js"), "utf8").replace(/\r\n/g, "\n");
const assistant = readFileSync(path.join(ROOT, "public/assistant.js"), "utf8").replace(/\r\n/g, "\n");

function fn(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `the page carries ${name}()`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return source.slice(start, end + 3);
}

// ---- the consoles -----------------------------------------------------------------------------------------------
// A fake pre.job-out: reading scrollHeight counts as a LAYOUT READ, which is exactly what the change must not do for a
// console it carried. `reads` is the ledger the assertion is made against.
function consoleNode(out, { top = 0, scrollHeight = 900, clientHeight = 300, selfTop = 120 } = {}) {
  const reads = { scrollHeight: 0, top: 0 };
  const node = {
    dataset: { out },
    writes: [],
    _selfTop: selfTop,
    style: {},
    get scrollTop() {
      reads.top += 1;
      return node._top;
    },
    set scrollTop(v) {
      node._top = v;
      node.writes.push(v);
    },
    get scrollHeight() {
      reads.scrollHeight += 1;
      return scrollHeight;
    },
    get clientHeight() {
      return clientHeight;
    },
    _top: top,
    reads,
  };
  return node;
}

function scrollContext({ nodes = [], pinned = new Set() } = {}) {
  const context = {
    Map,
    consolePinned: (out) => pinned.has(out),
    setScroll: (o, v) => {
      o.scrollTop = v;
      return true;
    },
    __nodes: nodes,
  };
  context.document = {
    querySelectorAll: (sel) => (String(sel).includes("job-out") ? context.__nodes : []),
  };
  return context;
}

function scrollHarness(nodes, opts) {
  const context = scrollContext({ nodes, ...opts });
  vm.createContext(context);
  vm.runInContext([fn(board, "captureScrolls"), fn(board, "restoreScrolls")].join("\n"), context);
  return context;
}

// ---- the turns --------------------------------------------------------------------------------------------------
// A fake card: `querySelector(".job-body")` answers a scope whose `.turn[data-turn]`s are this card's turns, which is
// the only question carryUnchangedTurns asks of a card.
function turnCard(turns) {
  const children = turns.map((t) => ({
    dataset: { turn: t.id, drawn: String(t.drawn) },
    node: t.node,
    replaced: false,
    next: null,
    replaceWith(next) {
      this.replaced = true;
      this.next = next;
    },
  }));
  const scope = { querySelectorAll: () => children };
  const pinned = { querySelectorAll: () => [] };
  return { children, scope, querySelector: (sel) => (sel === ".job-body" ? scope : sel === ".pinned-turns" ? pinned : null) };
}

function carryHarness() {
  const context = {};
  vm.createContext(context);
  vm.runInContext([fn(conversation, "carryUnchangedTurns"), "const CARRIED_SCOPES = " + JSON.stringify([".job-body", ".pinned-turns"]) + ";"].join("\n"), context);
  return context;
}

test("a console the rebuild carried is not measured again", () => {
  const kept = consoleNode("seed0060", { top: 40 });
  const rebuiltBefore = consoleNode("seed0061", { top: 50 });
  const ctx = scrollHarness([kept, rebuiltBefore]);
  const captured = ctx.captureScrolls(ctx.document);
  const readsAfterCapture = kept.reads.scrollHeight;

  // One turn was carried (the SAME node is in the new card), one was rebuilt beside it.
  const rebuiltAfter = consoleNode("seed0061", { top: 0 });
  ctx.__nodes = [kept, rebuiltAfter];
  ctx.restoreScrolls(ctx.document, captured);

  assert.equal(kept.reads.scrollHeight, readsAfterCapture, "a carried console is not read again");
  assert.equal(rebuiltAfter.reads.scrollHeight, 1, "a rebuilt console is measured once, as before");
  assert.equal(rebuiltAfter.writes.length, 1, "a rebuilt console is placed");
});

test("a rebuilt console is placed from its own capture, at the foot when it was there", () => {
  const before = consoleNode("seed0060", { top: 600, scrollHeight: 900, clientHeight: 300 });
  const ctx = scrollHarness([before]);
  const captured = ctx.captureScrolls(ctx.document);
  // At the foot: the capture recorded it, so the restore pins it to the new node's own height.
  const fresh = consoleNode("seed0060", { top: 0, scrollHeight: 1200, clientHeight: 300 });
  ctx.__nodes = [fresh];
  ctx.restoreScrolls(ctx.document, captured);
  assert.deepEqual(fresh.writes, [1200], "a console that was at its foot comes back at the new foot");

  // Scrolled up: the offset is put back, clamped to what the new body can show.
  const upBefore = consoleNode("seed0059", { top: 60, scrollHeight: 900, clientHeight: 300 });
  const ctx2 = scrollHarness([upBefore]);
  const held = ctx2.captureScrolls(ctx2.document);
  const upFresh = consoleNode("seed0059", { top: 0, scrollHeight: 400, clientHeight: 300 });
  ctx2.__nodes = [upFresh];
  ctx2.restoreScrolls(ctx2.document, held);
  assert.deepEqual(upFresh.writes, [60], "a reader scrolled up keeps their line");
});

test("a pinned console is still pinned to the foot", () => {
  const before = consoleNode("seed0060", { top: 700 });
  const ctx = scrollHarness([before], { pinned: new Set(["seed0060"]) });
  const captured = ctx.captureScrolls(ctx.document);
  const fresh = consoleNode("seed0060", { top: 0, scrollHeight: 1100 });
  ctx.__nodes = [fresh];
  ctx.restoreScrolls(ctx.document, captured);
  assert.deepEqual(fresh.writes, [1100], "a pinned console follows the foot it was pinned to");
});

test("an unchanged turn keeps its node, a changed one gets the rebuilt node", () => {
  const ctx = carryHarness();
  const same = { id: "seed0058", node: "live-same", drawn: 111 };
  const moved = { id: "seed0059", node: "live-moved", drawn: 222 };
  const oldCard = turnCard([same, { ...moved }]);
  const freshSame = { id: "seed0058", node: "fresh-same", drawn: 111 };
  const freshMoved = { id: "seed0059", node: "fresh-moved", drawn: 333 };
  const freshCard = turnCard([freshSame, freshMoved]);
  const carried = ctx.carryUnchangedTurns(oldCard, freshCard);
  assert.equal(carried, 1, "one of the two turns was drawn identically");
  const [a, b] = freshCard.children;
  assert.equal(a.replaced, true, "the identical turn is replaced by the live node");
  assert.equal(a.next.node, "live-same", "...and that node is the one that was on the page");
  assert.equal(b.replaced, false, "the changed turn keeps the rebuilt node");
});

test("the assistant pane carries before it swaps, and skips a console it carried", () => {
  const at = assistant.indexOf("carryUnchangedTurns(card, fresh)");
  assert.ok(at > 0, "renderAssistantChat carries the unchanged turns");
  const swap = assistant.indexOf("host.replaceChildren(", at);
  assert.ok(swap > at, "the carry happens before the card is handed to the page");
  assert.ok(
    /if \(was\.node === o && o\.scrollTop === was\.top\) continue;/.test(board),
    "restoreScrolls skips a carried console that is still on the line it was captured at",
  );
});

// THE CARRY IS NOT ALWAYS A STAY. A card carried into a fresh agent slot (fillAgentSlots, the detail swap placeRow
// performs) is a remove-then-insert: the browser hands the console back at 0 WITH THE NODE THE CAPTURE RECORDED. The
// same-node skip used to read that as "untouched" and left the reader's console at its first line - the red
// console-independence.test.js pinned on main (queue row 1186).
test("a carried console the swap reset is placed back, not skipped", () => {
  const kept = consoleNode("seed0060", { top: 300, scrollHeight: 900, clientHeight: 300 });
  const ctx = scrollHarness([kept]);
  const captured = ctx.captureScrolls(ctx.document);
  kept._top = 0; // the swap: same node, back in the page at its first line
  ctx.restoreScrolls(ctx.document, captured);
  assert.deepEqual(kept.writes, [300], "the reader's line is handed back to the same node");
});

test("a carried console the swap reset is pinned to the foot when it was at the foot", () => {
  const pinned = consoleNode("seed0061", { top: 600, scrollHeight: 900, clientHeight: 300 });
  const ctx = scrollHarness([pinned], { pinned: new Set(["seed0061"]) });
  const captured = ctx.captureScrolls(ctx.document);
  pinned._top = 0;
  ctx.restoreScrolls(ctx.document, captured);
  assert.deepEqual(pinned.writes, [900], "a pinned console follows the foot it was pinned to, same node or not");
});
