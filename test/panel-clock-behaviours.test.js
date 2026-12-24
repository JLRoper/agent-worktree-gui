// The three behaviours the 250 ms and 500 ms intervals carried, still there without a poll.
//
// WHAT THIS PINKS. Row 1344 deletes the 250 ms focus applier poll and the 500 ms thinking sweeper. Neither is a
// behaviour the reader sees the end of: a spawn still puts the caret in the reply box, a live turn's reasoning still
// catches up from the store, and the board still tells the server which projects it is showing (the 5 s visibility
// heartbeat, now one task on the page's clock). Each is driven here through the shipped body, so a timer deleted
// without its replacement is red rather than quiet.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = page("public/app.js");
const settings = page("public/settings.js");
const conversation = page("public/board/conversation.js");
const visibility = page("public/board/visibility.js");
// The reporter's bodies and its two clock registrations live in the module now (cut 14, row 1361), which
// public/index.html loads immediately before app.js, so the page text these pins read is the two in load order.
const visibilityPage = `${visibility}\n${app}`;

function grab(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name}() is still declared`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is still a top-level function`);
  return source.slice(start, end + 3);
}

// A source assertion that fails with its own sentence instead of 13,000 lines of public/app.js.
function holds(source, re, message) {
  assert.ok(re.test(source), message);
}
function lacks(source, re, message) {
  assert.ok(!re.test(source), message);
}

function evalPage(code, globals = {}) {
  const context = { console, Math, Number, String, Boolean, Map, Set, Array, Object, JSON, CSS: { escape: (v) => v }, ...globals };
  vm.createContext(context);
  vm.runInContext(code, context, { filename: "behaviours.js" });
  return context;
}

// ---- the focus applier ----------------------------------------------------------------------------------------
// A spawn remembers the card it wants the caret in and keeps asking after every repaint. It used to ask every
// 250 ms for the whole life of the page. The repaint IS the event: renderConversation and renderJobs both apply the
// pending target, so the poll only ever re-asked a question nobody had changed.
test("a repaint still puts the caret in the reply box that asked for it, and centres it once", () => {
  const NOW = 1_800_000_000_000;
  const focused = [];
  const scrolled = [];
  let programmatic = 0;
  const card = {
    getBoundingClientRect: () => ({ top: 1_100, bottom: 1_160 }),
    scrollIntoView: (opts) => scrolled.push(opts),
  };
  const state = { pendingFocus: { thread: "th-1", until: NOW + 20_000, scrollUntil: NOW + 6_000 } };
  const window = { innerHeight: 900 };
  const context = evalPage(
    [
      "const state = globalThis.__state;",
      grab(settings, "applyPendingFocus"),
    ].join("\n"),
    {
      document: { querySelector: (sel) => (sel.includes("th-1") ? card : null) },
      window,
      Date: { now: () => NOW },
      __state: state,
      focusReplyBox: (thread) => focused.push(thread),
      programmaticScroll: () => {
        programmatic += 1;
      },
    },
  );
  // The slice reads the `state` binding by bare name; the page hands it in as a global.
  context.applyPendingFocus();
  assert.deepEqual(focused, ["th-1"], "the caret went to the card the spawn asked for");
  assert.equal(programmatic, 1);
  assert.equal(JSON.stringify(scrolled), JSON.stringify([{ block: "center", behavior: "auto" }]), "a card under the sticky bar is centred");
  // A second repaint before the reader takes over must not scroll the page again under them.
  context.applyPendingFocus();
  assert.equal(scrolled.length, 1, "once is a welcome; repeating it is the page fighting the reader");
  // And past the window it stops: the reader has moved on.
  state.pendingFocus.until = NOW - 1;
  context.applyPendingFocus();
  assert.equal(state.pendingFocus, null, "a stale target is dropped, not kept forever");
});

test("nothing polls for a pending focus any more, and the repaint path still applies it", () => {
  lacks(app, /setInterval\(\s*applyPendingFocus/, "the 250 ms focus applier is gone");
  holds(conversation, /applyPendingFocus\(\)/, "the repaint path applies the pending target it replaced");
});

// ---- the thinking sweeper -------------------------------------------------------------------------------------
// A card with thinking on reads its turns from the store: again every second while one runs, and once more after a
// turn settles with the wire's preview rows still in place. That was a 500 ms poll of the whole document, twice as
// fast as the 1000 ms staleness test it ran, so it could never use the extra tick.
test("a live turn's thinking is re-read only once its cache is a second old", () => {
  const NOW = 1_800_000_000_000;
  const loads = [];
  const turn = { id: "t1", live: true };
  const state = { thinkCache: new Map() };
  const context = evalPage(
    [
      "const state = globalThis.__state;",
      grab(app, "sweepThinking"),
    ].join("\n"),
    {
      document: { querySelectorAll: () => [{ dataset: { thread: "th-1" } }] },
      Date: { now: () => NOW },
      __state: state,
      thinkingOn: () => true,
      conversations: () => [{ thread: "th-1", turns: [turn] }],
      turnLive: (t) => t.live,
      loadThinking: (t) => loads.push(t.id),
    },
  );
  context.sweepThinking();
  assert.deepEqual(loads, ["t1"], "a turn with no cache is read at once");
  loads.length = 0;
  state.thinkCache.set("t1", { blocks: [], at: NOW - 400 });
  context.sweepThinking();
  assert.deepEqual(loads, [], "a cache younger than a second is not re-read");
  state.thinkCache.set("t1", { blocks: [], at: NOW - 1_500 });
  context.sweepThinking();
  assert.deepEqual(loads, ["t1"], "a live turn's cache goes stale after a second and is read again");
});

test("a settled turn holding the wire's preview rows is read once more, and stops when they are gone", () => {
  const NOW = 1_800_000_000_000;
  const loads = [];
  const turn = { id: "t2", live: false };
  const state = { thinkCache: new Map([["t2", { blocks: [{ preview: true }], at: NOW - 5_000 }]]) };
  const context = evalPage(
    [
      "const state = globalThis.__state;",
      grab(app, "sweepThinking"),
    ].join("\n"),
    {
      document: { querySelectorAll: () => [{ dataset: { thread: "th-1" } }] },
      Date: { now: () => NOW },
      __state: state,
      thinkingOn: () => true,
      conversations: () => [{ thread: "th-1", turns: [turn] }],
      turnLive: () => false,
      loadThinking: (t) => {
        loads.push(t.id);
        state.thinkCache.set(t.id, { blocks: [{ kind: "think" }], at: NOW });
      },
    },
  );
  context.sweepThinking();
  assert.deepEqual(loads, ["t2"], "the settle read replaces the live rows with the store's record");
  context.sweepThinking();
  assert.deepEqual(loads, ["t2"], "and it is one read, not a poll: the previews are gone");
});

test("a card with thinking off is never read", () => {
  const NOW = 1_800_000_000_000;
  const loads = [];
  const state = { thinkCache: new Map() };
  const context = evalPage(
    [
      "const state = globalThis.__state;",
      grab(app, "sweepThinking"),
    ].join("\n"),
    {
      document: { querySelectorAll: () => [{ dataset: { thread: "th-1" } }] },
      Date: { now: () => NOW },
      __state: state,
      thinkingOn: () => false,
      conversations: () => [{ thread: "th-1", turns: [{ id: "t1", live: true }] }],
      turnLive: () => true,
      loadThinking: (t) => loads.push(t.id),
    },
  );
  context.sweepThinking();
  assert.deepEqual(loads, []);
});

test("the thinking sweep rides the page clock at 1 s, and the 500 ms interval is gone", () => {
  holds(app, /wtClock\.add\("thinking", 1000, sweepThinking/, "the sweep is a task on the one clock");
  lacks(app, /setInterval\(\s*sweepThinking/, "the 500 ms sweeper is gone");
});

// ---- the visibility heartbeat ---------------------------------------------------------------------------------
// The server believes a visibility report for 45 s, so the page samples its visible projects often and posts them
// rarely: on a change, and as a 15 s heartbeat. That was two intervals, 3000 ms and 5000 ms.
test("the heartbeat posts the visible projects once 15 s have gone by, and a quiet second does not", () => {
  const NOW = 1_800_000_000_000;
  const posts = [];
  const context = evalPage(
    [
      "let visibleSentAt = 0;",
      'let visibleKey = "";',
      'let visibleSampleKey = "";',
      "let visibleTimer = 0;",
      "const state = globalThis.__state;",
      grab(visibility, "reportVisibility"),
    ].join("\n"),
    {
      __state: { settings: { scanMode: "visible" } },
      Date: { now: () => NOW },
      visibleProjects: () => ["proj-a", "proj-b"],
      apiFetch: (url, init) => {
        posts.push({ url, body: JSON.parse(init.body) });
        return { catch() {} };
      },
    },
  );
  // The first sample only settles the list: two identical samples decide.
  context.reportVisibility();
  assert.equal(posts.length, 0, "a still-settling list is not posted");
  context.reportVisibility();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, "/api/visible");
  assert.deepEqual(posts[0].body, { projects: ["proj-a", "proj-b"] }, "the server is told which projects are on screen");
  // Unchanged, and inside the 15 s window: nothing goes on the wire.
  context.reportVisibility({ force: true });
  assert.equal(posts.length, 2, "the heartbeat forces a post");
  // The shipped 5 s task only forces once the window has passed.
  holds(
    visibilityPage,
    /wtClock\.add\("visible-heartbeat", 5000, \(\) => reportVisibility\(\{ force: Date\.now\(\) - visibleSentAt > 15000 \}\)\)/,
    "the heartbeat is a 5 s task on the one clock",
  );
  holds(visibilityPage, /wtClock\.add\("visible-sample", 3000,/, "the sample is a 3 s task on the one clock");
  lacks(visibilityPage, /setInterval\(\(\) => reportVisibility/, "neither visibility interval is left");
});

test("a visibility report is not sent when the page is not in visible scan mode", () => {
  const posts = [];
  const context = evalPage(
    [
      "let visibleSentAt = 0;",
      'let visibleKey = "";',
      'let visibleSampleKey = "";',
      "let visibleTimer = 0;",
      "const state = globalThis.__state;",
      grab(visibility, "reportVisibility"),
    ].join("\n"),
    {
      __state: { settings: { scanMode: "all" } },
      Date: { now: () => 1 },
      visibleProjects: () => ["proj-a"],
      apiFetch: (url) => posts.push(url),
    },
  );
  context.reportVisibility({ force: true });
  assert.deepEqual(posts, []);
});
