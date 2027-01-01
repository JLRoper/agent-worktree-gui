// WHOSE TASK IS `#405` - the page's answer, and what a press on a reference does when the row is not where the pane
// is looking.
//
// public/board/queue-row.js owns two answers, and this pins them apart:
//
//   taskOwnerOf(id)   read at RENDER time, when the console turns `#405` into an anchor. Each assistant's queue
//                     numbers its own tasks, so two queues can both hold a 405: exactly one owner answers, and none
//                     or two answer null - the transcript then keeps the plain words it had rather than guessing.
//   queueOpenTask()   read at PRESS time, and its miss says WHICH fact is missing (queue row 1700). The reader's own
//                     press - `#1681`, in the queue, the 19th finished row, its card drawn a moment later - drew "not
//                     in this queue", which was a claim about the QUEUE made from a miss in the DOM. Four answers are
//                     pinned here: a row the pane HELD but had not painted is painted and landed on with NO note; a
//                     row outside the window is widened to (to its own place, no wider) and landed on with NO note; an
//                     id the queue's own `row=` read refuses says so in its own words; a closed row the page does not
//                     hold names its state and its PR instead; and a note left by a press that could not land yet is
//                     retired by the paint that draws the row, which also lands on it.
//
// The page's own region is run against stubs, the way assistant-queue-pane.test.js runs the pane: the same source the
// browser loads, with the page's helpers handed in.
import assert from "node:assert/strict";
import test from "node:test";
import { queueCardsSource, sliceRegions } from "../tools/panel-testkit.mjs";

const cards = queueCardsSource(); // public/queue-cards.js and its cuts, in page order
const region = sliceRegions(cards, "the queue sub-tab");

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

const task = (id, extra = {}) => ({
  id,
  state: "queued",
  title: `task ${id}`,
  place: 0,
  files: [],
  agents: [],
  notes: [],
  detail: "",
  ...extra,
});
const viewOf = (assistantId, tasks = [], extra = {}) => ({
  assistantId,
  name: assistantId === "assistant-1" ? "Assistant #1" : "Assistant #2",
  thread: `panel-${assistantId}`,
  // Where the panel keeps this assistant's queue, relative to its own state dir: the fixture is a path the page reads,
  // not a folder on the machine that wrote this test.
  file: `state/assistants/${assistantId}/queue.json`,
  found: true,
  error: null,
  tasks,
  counts: {},
  digest: [],
  ...extra,
});

// A drawn row: the press may centre it in a scroller (here `closest` says it is not in a queue pane, so the press
// falls back to scrollIntoView, which is recorded) and it pulses it. `sink` collects the scroll calls.
const rowNode = (sink = [], extra = {}) => ({
  scrollTop: 0,
  clientHeight: 400,
  scrollHeight: 1600,
  offsetHeight: 60,
  getBoundingClientRect: () => ({ top: 500 }),
  closest: () => null,
  scrollIntoView: (opts) => sink.push(opts),
  classList: { add() {}, remove() {} },
  ...extra,
});

// The pane's own region, run against the page: a fetch, the tab record, a host per pane, and the DOM calls the press
// makes (a scroll, an animation, a note). Everything the browser would do to a real row is recorded, not performed.
//
// TWO THINGS MODEL THE PAINT. `paints` counts the panes this page has WRITTEN (the host's innerHTML setter), so a
// fixture can say what the DOM holds after N paints - which is how the reader's own race is reproduced: the row is
// held from the first read and only reaches the DOM on a later paint. `flush` runs the timers the press queued, in
// the same order the page would, because the landing after a late paint is one frame later by construction.
function page({ read, rows = new Map() }) {
  const calls = [];
  const dispatched = [];
  const flashed = [];
  const timers = [];
  let paints = 0;
  const state = { assistant: { assistantId: "assistant-1" }, assistantView: { subTab: "queue", assistant: "assistant-1" } };
  // The row the press looks for: one object per "<own>:<id>", handed back by the pane's host when it is drawn.
  const hostFor = (id) => ({
    id,
    get innerHTML() {
      return "";
    },
    set innerHTML(_html) {
      paints += 1;
    },
    querySelector(sel) {
      const m = /data-as-qrow="([^"]+)"/.exec(sel);
      const row = m ? rows.get(`${id}:${m[1]}`) : null;
      return row || null;
    },
  });
  const apiFetch = (url) => {
    // THE JOBS READ NEVER SETTLES HERE. renderAssistantQueue asks /api/jobs on every paint and ITS answer repaints the
    // pane, so a fixture that answers it would count two paints where the page made one - and the paint count is how
    // this test says which paint drew the row. A read that stays in flight keeps the count to the pane's own paints.
    if (String(url).startsWith("/api/jobs")) return new Promise(() => {});
    calls.push(url);
    return read(url);
  };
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
    "document",
    "CustomEvent",
    "CSS",
    "restartClassAnimation",
    "flashRowMs",
    "setTimeout",
    "clearTimeout",
    `${region}
return {
  renderAssistantQueue, loadQueue, queueCache, queueInflight, queueWindowOf, queueShown,
  taskOwnerOf, taskIndexRev, ensureTaskIndex, queueOpenTask, queueDropNotes,
};`,
  )(
    esc,
    () => ["assistant-1", "assistant-2"],
    (id) => ({ id, name: `Assistant ${id}`, threadId: `panel-${id}` }),
    (t) => t,
    hostFor,
    (id, kind) => `as-${kind}-${id}`,
    () => false,
    state,
    apiFetch,
    () => {},
    () => {},
    async () => ({}),
    () => null,
    () => "assistant-1",
    (id) => ["assistant-1", "assistant-2"].includes(String(id)),
    { dispatchEvent: (e) => dispatched.push(e) },
    class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    { escape: (s) => String(s) },
    (el, cls) => flashed.push({ el, cls }),
    () => 900,
    (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    () => {},
  );
  return {
    api,
    calls,
    dispatched,
    state,
    flashed,
    get paints() {
      return paints;
    },
    // The page's queued work after a paint: the late landing is a rAF-then-timeout in the browser, so a fixture runs
    // the timers the press left, repeatedly, until none is left (a watcher tick may queue the next one).
    flush: () => {
      for (let round = 0; round < 16; round += 1) {
        const due = timers.splice(0);
        if (!due.length) return;
        for (const t of due) t.fn();
      }
    },
    row: (own, id) => rows.get(`${own}:${id}`),
    hosts: hostFor,
  };
}

test("an id one queue owns is placed; an id nobody owns, or two queues both own, is not", async () => {
  const one = task(405);
  const two = task(405);
  const p = page({
    read: async (url) => {
      if (String(url).includes("assistantId=assistant-1")) return reply({ queue: viewOf("assistant-1", [one]), assistant: {} });
      return reply({ queue: viewOf("assistant-2", [two, task(406)]), assistant: {} });
    },
  });
  await p.api.loadQueue("assistant-1");
  assert.equal(p.api.taskOwnerOf("405"), "assistant-1", "the only queue holding 405 answers for it");
  assert.equal(p.api.taskOwnerOf("406"), null, "an id no loaded queue holds is not placed");
  await p.api.loadQueue("assistant-2");
  assert.equal(p.api.taskOwnerOf("405"), null, "two queues both hold a 405: no guess");
  assert.equal(p.api.taskOwnerOf("406"), "assistant-2", "and the id only one queue holds is still placed");
  assert.equal(p.api.taskOwnerOf(""), null);
});

test("the index reads every queue ONCE, fills the caches, and says so", async () => {
  const p = page({
    read: async (url) => {
      if (String(url) === "/api/assistant/queue?index=1") {
        return reply({ queues: [viewOf("assistant-1", [task(405)]), viewOf("assistant-2", [task(406)])] });
      }
      throw new Error(`unexpected read ${url}`);
    },
  });
  const changed = await p.api.ensureTaskIndex();
  assert.equal(changed, true, "the answer filled two caches");
  assert.equal(p.calls.length, 1, "one read for every queue");
  assert.equal(p.dispatched.length, 1, "and one word to the page that it placed something new");
  assert.equal(p.api.taskOwnerOf("405"), "assistant-1");
  assert.equal(p.api.taskOwnerOf("406"), "assistant-2");
  // The throttle: a second ask inside the window joins nothing and starts no second read.
  await p.api.ensureTaskIndex();
  assert.equal(p.calls.length, 1, "the index is not re-read on every paint");
});

test("a cached queue is not replaced by the index answer - the pane's own read is what the reader sees", async () => {
  const p = page({
    read: async (url) => {
      if (String(url).includes("assistantId=assistant-1")) return reply({ queue: viewOf("assistant-1", [task(405)]), assistant: {} });
      return reply({ queues: [viewOf("assistant-1", [task(999)]), viewOf("assistant-2", [task(406)])] });
    },
  });
  await p.api.loadQueue("assistant-1");
  await p.api.ensureTaskIndex();
  assert.equal(p.api.taskOwnerOf("405"), "assistant-1", "the loaded queue still owns 405");
  assert.equal(p.api.taskOwnerOf("999"), null, "the index answer did not paint over a queue this tab holds");
  assert.equal(p.api.taskOwnerOf("406"), "assistant-2", "and the queue it DID fill is used");
});

test("opening a queue cached from the slim index upgrades it with a head read even when the stamp matches", async () => {
  const p = page({
    read: async (url) => {
      if (String(url) === "/api/assistant/queue?index=1") {
        return reply({ queues: [viewOf("assistant-1", [task(405)], { index: true, stamp: "100:10" })] });
      }
      if (String(url).includes("assistantId=assistant-1&head=")) {
        return reply({ queue: viewOf("assistant-1", [task(405)], { head: 30, stamp: "100:10" }) });
      }
      throw new Error(`unexpected read ${url}`);
    },
  });
  await p.api.ensureTaskIndex();
  assert.equal(p.api.queueCache.get("assistant-1").view.index, true);
  p.api.renderAssistantQueue("assistant-1");
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(p.calls.some((u) => String(u).includes("assistantId=assistant-1&head=")), "renderAssistantQueue upgrades the index entry via loadQueue");
  assert.equal(p.api.queueCache.get("assistant-1").view.index, undefined, "head response replaces the index marker");
});

// THE READER'S OWN PRESS (queue row 1700). The queue's read carries the row, it is the 19th of the finished ones (so
// the pane's first window covers it), and a paint has simply not happened yet - which is the state the pane's first
// fill leaves for a beat, and the one the old body turned into "it has just been read again, and #1681 is not in it".
test("a row the pane HOLDS but has not painted is painted and landed on, with NO note", async () => {
  const tasks = Array.from({ length: 40 }, (_, i) => task(470 - i, { state: "done" }));
  const target = tasks[18]; // 19th newest, inside the first window of 20
  const drawn = new Map([[`assistant-1:${target.id}`, rowNode()]]);
  // The DOM holds the row from the press's OWN paint on: the first read painted the pane, and the press is the paint
  // that draws the row - the state the reader photographed.
  const p = page({ rows: { get: (k) => (paintsSeen() >= 2 ? drawn.get(k) : null) }, read: async () => reply({ queue: viewOf("assistant-1", tasks), assistant: {} }) });
  function paintsSeen() {
    return p.paints;
  }
  await p.api.loadQueue("assistant-1");
  assert.equal(p.api.queueWindowOf("assistant-1"), 20, "the pane opens on its first window");
  const found = await p.api.queueOpenTask("assistant-1", String(target.id));
  assert.equal(found, true, "the press landed on the row it was already holding");
  assert.equal(p.api.queueDropNotes.get("assistant-1"), undefined, "and left NO note: the row was in the queue all along");
  assert.equal(p.api.queueWindowOf("assistant-1"), 20, "the window was not widened - it already covered the row");
  assert.equal(p.flashed.length, 1, "the green pulse was started on it");
  assert.equal(p.flashed[0].cls, "flash");
  assert.equal(p.calls.length, 1, "and not one read was made: the cache answered");
});

test("a press widens the window to a row the pane had not drawn - to its own place, no wider - and leaves no note", async () => {
  // 30 finished rows and the target the 26th of them: outside the pane's first 20, inside the queue.
  const tasks = Array.from({ length: 30 }, (_, i) => task(430 - i, { state: "done" }));
  const target = tasks[25]; // id 405
  const drawn = new Map([["assistant-1:405", rowNode()]]);
  const rows = { get: (k) => (p.api.queueWindowOf(k.split(":")[0]) >= 26 ? drawn.get(k) : null) };
  const p = page({ rows, read: async () => reply({ queue: viewOf("assistant-1", tasks), assistant: {} }) });
  await p.api.loadQueue("assistant-1");
  assert.equal(p.api.queueWindowOf("assistant-1"), 20, "the pane opens on its first window");
  const found = await p.api.queueOpenTask("assistant-1", String(target.id));
  assert.equal(found, true, "the row was found once the window widened");
  assert.equal(p.api.queueWindowOf("assistant-1"), 26, "widened to exactly the target, no wider");
  assert.equal(p.api.queueDropNotes.get("assistant-1"), undefined, "a row that was in the queue leaves no sentence");
  assert.equal(p.flashed.length, 1, "and the green pulse was started on it");
  assert.equal(p.flashed[0].cls, "flash");
  assert.equal(p.calls.length, 1, "no extra read: the queue was already here");
});

test("a press on a queue this tab has not read makes ONE read, then finds the row", async () => {
  const drawn = new Map([["assistant-2:405", rowNode()]]);
  // The row is on screen only once the read has landed: before that the press has nothing to look at.
  let painted = false;
  const p = page({
    rows: { get: (k) => (painted ? drawn.get(k) : null) },
    read: async () => {
      painted = true;
      return reply({ queue: viewOf("assistant-2", [task(405)]), assistant: {} });
    },
  });
  const found = await p.api.queueOpenTask("assistant-2", "405");
  assert.equal(found, true);
  assert.equal(p.calls.length, 1, "exactly one read");
  assert.equal(p.flashed.length, 1);
});

// THE THREE WAYS A MISS CAN BE RIGHT, and the one wording each owes the reader.
test("an id the queue's own read refuses says 'not in this queue' - and only that case does", async () => {
  const p = page({
    read: async (url) => {
      if (String(url).includes("&row=999")) return reply({ error: "no task #999 in Assistant #1's queue" }, 404);
      return reply({ queue: viewOf("assistant-1", [task(405)]), assistant: {} });
    },
  });
  const found = await p.api.queueOpenTask("assistant-1", "999");
  assert.equal(found, false);
  const note = p.api.queueDropNotes.get("assistant-1");
  assert.match(note, /task #999 is not in this queue/, "absence is said in its own words");
  assert.match(note, /holds no id 999/, "and names what was read: the queue's own store");
  assert.doesNotMatch(note, /not loaded yet|is closed|has just been read again/, "no page claim and no re-read claim");
  assert.equal(p.flashed.length, 0, "nothing was pulsed");
  assert.equal(p.calls.length, 2, "the pane's read, then the one-row read that proved the absence");
});

test("a closed row this pane's page does not hold is NAMED with its state and its PR, not called absent", async () => {
  const closed = task(1506, {
    state: "done",
    doneAt: "2026-12-24T07:32:51.584Z",
    row: { pr: { number: 1735, state: "MERGED" }, version: "3.82.2" },
  });
  const p = page({
    read: async (url) => {
      if (String(url).includes("&row=1506")) return reply({ queue: viewOf("assistant-1", [closed], { head: 30 }), row: 1506 });
      return reply({ queue: viewOf("assistant-1", [task(405)], { head: 30 }), assistant: {} });
    },
  });
  const found = await p.api.queueOpenTask("assistant-1", "1506");
  assert.equal(found, false, "a closed row is named, not paged to");
  const note = p.api.queueDropNotes.get("assistant-1");
  assert.match(note, /task #1506 is closed/, "it says the row is closed");
  assert.match(note, /done since 2026-12-24/, "its state, and when it closed");
  assert.match(note, /PR #1735 is merged/, "its PR, and that PR's state");
  assert.match(note, /3\.82\.2/, "and the version its landing recorded");
  assert.match(note, /Load more under the list/, "the control that pages to the card is named");
  assert.doesNotMatch(note, /not in this queue/, "a row the queue holds is never called absent");
  assert.equal(p.flashed.length, 0);
});

test("a read that did not answer is its own sentence, never an absence", async () => {
  const p = page({
    read: async (url) => {
      if (String(url).includes("&row=999")) throw new Error("socket hang up");
      return reply({ queue: viewOf("assistant-1", [task(405)]), assistant: {} });
    },
  });
  const found = await p.api.queueOpenTask("assistant-1", "999");
  assert.equal(found, false);
  const note = p.api.queueDropNotes.get("assistant-1");
  assert.match(note, /could not be looked up/, "the miss says the read failed");
  assert.match(note, /socket hang up/, "and carries the reason");
  assert.doesNotMatch(note, /not in this queue/, "a failed read is not the queue saying no");
});

// FIX THREE: the note does not outlive the row. The press leaves it, a later paint draws the row, and the sentence
// goes with that paint - and the press lands on the row it was owed, without a second press.
test("the note is retired by the paint that draws the row, and that paint lands on it", async () => {
  const drawn = new Map([["assistant-1:405", rowNode()]]);
  // The row reaches the DOM on the fourth paint only: the read's own, the press's reveal, the miss's sentence, and
  // then the paint that draws the row - which is the reader's sequence, a beat after the press.
  const p = page({ rows: { get: (k) => (p.paints >= 4 ? drawn.get(k) : null) }, read: async () => reply({ queue: viewOf("assistant-1", [task(405, { state: "done" })]), assistant: {} }) });
  await p.api.loadQueue("assistant-1");
  const found = await p.api.queueOpenTask("assistant-1", "405");
  assert.equal(found, false, "the press could not land yet");
  assert.match(p.api.queueDropNotes.get("assistant-1"), /task #405 is not loaded yet/, "and says exactly that");
  // A later paint draws the row - the reader's own sequence, a beat after the press.
  p.api.renderAssistantQueue("assistant-1");
  assert.equal(p.api.queueDropNotes.get("assistant-1"), undefined, "the sentence went with the paint that drew the row");
  p.flush();
  assert.equal(p.flashed.length, 1, "and the press landed on the row once it was there");
  assert.equal(p.flashed[0].cls, "flash");
});
