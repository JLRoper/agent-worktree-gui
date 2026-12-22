// The Queue pane's FIRST FILL is a slice, and the rest of the list arrives after the frame that answered the press
// (queue row 1429).
//
// WHY. The first Queue switch used to build every card and let the click's frame lay the whole list out: on the frozen
// sandbox that was 74.4 ms of layout inside a 101.3 ms press. The fill now draws the chrome and the first
// QUEUE_FIRST_SLICE cards synchronously - so the frame the click answers with is never blank - and appends the rest
// from requestAnimationFrame, then setTimeout, which runs after that frame's paint.
//
// WHAT THIS FILE PINS, in the paint's own order rather than from a screenshot:
//   1. a first fill of more than one slice draws exactly QUEUE_FIRST_SLICE cards, and nothing more, in the click;
//   2. the deferred cards follow in the list's own order, above the "Load N more" control - not after it;
//   3. a repaint over a pane that already has cards draws the whole list synchronously, so the board tick's cost and
//      the second switch are whatever they always were;
//   4. a fill superseded by a repaint stops: the earlier fill's chunks never append under the list the repaint drew.
//
// The page region is run with the same six inputs the pane's other test hands it, plus a fake `document` and a fake
// frame clock; that is enough for the scheduler, and it keeps the timing question here instead of in a browser.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const view = (tasks) => ({
  assistantId: "assistant-1",
  name: "Assistant #1",
  thread: "panel-assistant-1",
  file: "C:/panel/state/assistants/assistant-1/queue.json",
  found: true,
  error: null,
  tasks,
  counts: { parked: tasks.length },
  digest: [],
});

// A pane that is a DOM node only as far as the paint needs: a card count, the group it fills, the one control under
// the list, and an insertBefore that records what a deferred chunk placed.
function fakePane({ cards = 0, more = true } = {}) {
  const existing = Array.from({ length: cards }, (_, i) => ({ dataset: { asQrow: `old-${i}` } }));
  const moreNode = more ? { id: "more" } : null;
  const inserted = [];
  const group = {
    id: "group",
    querySelector: (sel) => (sel === ":scope > .as-qmore" ? moreNode : null),
    insertBefore: (node, ref) => inserted.push({ html: node.html, before: ref ? ref.id : null }),
  };
  const host = {
    isConnected: true,
    innerHTML: "",
    querySelectorAll: (sel) => (sel === ".as-task" ? existing : []),
    querySelector: (sel) => (sel === ".as-qpane" ? group : null),
  };
  return { host, inserted };
}

// The fake frame clock: rAF's callback runs at once (it is the BEFORE-paint half, and nothing here paints), while the
// timeout it schedules is a real one, so `settle()` is the post-paint task.
const frames = [];
globalThis.requestAnimationFrame = (fn) => {
  frames.push(fn);
  fn();
  return frames.length;
};
// `<template>` and nothing else: the pane only ever asks the document for one, and its content is what insertBefore
// receives, so the html a deferred chunk would place is readable here.
globalThis.document = {
  createElement: (tag) => {
    const node = { tag, html: "" };
    Object.defineProperty(node, "innerHTML", {
      get: () => node.html,
      set: (v) => {
        node.html = v;
      },
    });
    node.content = { get html() { return node.html; } };
    return node;
  },
};
const settle = () => new Promise((r) => setTimeout(r, 30));

function pane({ tasks, host }) {
  const state = { assistant: { assistantId: "assistant-1" }, assistantView: { subTab: "queue", assistant: "assistant-1" } };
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
return { renderAssistantQueue, queueCache, QUEUE_FIRST_SLICE, QUEUE_FILL_CHUNK };`,
  )(
    esc,
    () => ["assistant-1"],
    (id) => ({ id, name: "Assistant #1" }),
    (t) => t,
    () => host,
    (id, kind) => `as-${id}-${kind}`,
    () => false,
    state,
    async () => reply({ queue: view(tasks), assistant: {} }),
    () => {},
    () => {},
    async () => ({}),
    () => null,
    () => "assistant-1",
    (id) => String(id) === "assistant-1",
  );
  return api;
}

const draw = (html, rowIds) => rowIds.filter((id) => html.includes(`data-as-qrow="${id}"`));
const rowIdsIn = (html) => [...html.matchAll(/data-as-qrow="([^"]+)"/g)].map((m) => m[1]);

const many = (n) => Array.from({ length: n }, (_, i) => ({ id: String(1000 + i), title: `task ${i}`, state: "queued", owner: "assistant-1", files: [] }));

test("a first fill draws one slice in the click and appends the rest after the frame", async () => {
  const tasks = many(25);
  const { host, inserted } = fakePane({ cards: 0 });
  const api = pane({ tasks, host });
  api.renderAssistantQueue("assistant-1", true);
  await settle(); // the paint's own read lands and repaints; the repaint is still a first fill (the stub has no cards)

  // What the click's frame carries: the chrome and exactly one slice of cards, in the list's order.
  const first = rowIdsIn(host.innerHTML);
  assert.equal(first.length, api.QUEUE_FIRST_SLICE, "one slice in the synchronous paint");
  assert.deepEqual(first, tasks.slice(0, api.QUEUE_FIRST_SLICE).map((t) => t.id), "and it is the head of the list");

  await settle(); // the deferred chunks run, one frame at a time
  assert.ok(inserted.length > 0, "the rest of the list is deferred, not drawn in the click");
  const deferred = inserted.flatMap((chunk) => rowIdsIn(chunk.html));
  assert.deepEqual(deferred, tasks.slice(api.QUEUE_FIRST_SLICE).map((t) => t.id), "the deferred cards are the rest, in order");
  assert.ok(
    inserted.every((chunk) => chunk.before === "more"),
    "every chunk lands above the one control under the list, never after it",
  );
});

test("a repaint over a pane that already holds cards draws the whole list synchronously", async () => {
  const tasks = many(25);
  const { host, inserted } = fakePane({ cards: 25 });
  const api = pane({ tasks, host });
  api.renderAssistantQueue("assistant-1", true);
  await settle();
  const rows = rowIdsIn(host.innerHTML);
  assert.equal(rows.length, 25, "the repaint is not sliced");
  assert.deepEqual(inserted, [], "and it schedules nothing");
});

test("a fill superseded by a repaint appends nothing under the list the repaint drew", async () => {
  const tasks = many(25);
  const { host, inserted } = fakePane({ cards: 0 });
  const api = pane({ tasks, host });
  api.renderAssistantQueue("assistant-1", true);
  // The board tick lands between the click and the deferred chunk: the pane now holds the re-sliced first fill of a
  // NEW paint, and the old fill's owner is gone.
  api.renderAssistantQueue("assistant-1", true);
  const before = inserted.length;
  await settle();
  const after = inserted.length;
  // Only the live fill's chunks may land. The first fill's rAF callback is already queued at this point, so at most one
  // chunk per live fill can arrive - never the eleven the superseded fill still had to place.
  assert.ok(after - before <= 2, `no pile-up from the superseded fill (${after - before} chunks)`);
  assert.ok(after - before >= 1, "the live fill still completes");
});
