// One composer's Up history belongs to ONE assistant's ONE session, and the assistant page never hands a press a box
// that is another agent's.
//
// THE DEFECT THIS PINS (row 1313; the reader's report was that Up in one agent box showed what was typed into another).
//
// The walk was stored under the box's bare thread (`REPLY_HISTORY_KEY`, bucketed by `data-reply`), and a thread id is
// not an identity: it is DERIVED from the assistant's number (lib/assistants.js `threadFor`), so two records can carry
// one thread (a copied or hand-edited roster, a number handed out again), and every box that carries it shared one
// list. The assistant page carried the second half of the same hole: when the thread it was given missed, `chatBoxOf`
// fell back to the FIRST reply box in the pane, whatever thread that box carried.
//
// THE THREE CASES, the row's own:
//   1. two assistants whose boxes carry one thread do not see each other's words, in either direction, and the two
//      buckets are keyed by the RECORD's id and the thread;
//   2. the assistant page's lookup refuses a box whose thread is another record's, answers with this assistant's own
//      box when the thread it was given is stale, and falls through to its intro box otherwise;
//   3. a project card keeps its own list under the bare thread it has always used, so nothing a reader typed before
//      this change moves, and the bare bucket an older build wrote is still walked.
//
// RED-FIRST, against another checkout without touching this tree:
//   WTGUI_APP_SRC=<that checkout's public/app.js> WTGUI_ASSISTANT_SRC=<that checkout's public/assistant.js> \
//     node --test test/reply-history-identity.test.js
// On that build the two boxes share one bucket, so case 1 fails on the first Up, and case 2 hands back the foreign box.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";
import { readRepliesSource } from "./replies-source.js";
import vm from "node:vm";

const APP_SRC = process.env.WTGUI_APP_SRC || new URL("../public/app.js", import.meta.url);
const ASSISTANT_SRC = process.env.WTGUI_ASSISTANT_SRC || new URL("../public/assistant.js", import.meta.url);
const app = readFileSync(APP_SRC, "utf8").replace(/\r\n/g, "\n");
// The replies module as the page loads it, plus the spawn box's own walk (recallReply).
const repliesSrc = [readRepliesSource(), readFileSync(new URL("../public/board/spawn.js", import.meta.url), "utf8")]
  .join("\n")
  .replace(/\r\n/g, "\n");
const pageSrc = `${app}\n${repliesSrc}`;
const assistantSrc = readFileSync(ASSISTANT_SRC, "utf8").replace(/\r\n/g, "\n");
const STORE_KEY = "wtgui.replyHistory";

// One top-level `const X = ...;` from the page, so the test reads the same storage key the page does.
function constLine(name) {
  const m = new RegExp(`^const ${name} = .*;$`, "m").exec(app);
  assert.ok(m, `the page carries ${name}`);
  return m[0];
}

// One top-level function from a classic script, by name. `async` is part of some of them, so the prefix is optional.
function grab(src, name) {
  const m = new RegExp(`(?:^|\\n)(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `the page carries ${name}()`);
  const start = m.index + (m[0].startsWith("\n") ? 1 : 0);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return src.slice(start, end + 3);
}

// Only on the build that has it: an older app.js must still LOAD here, so the failure is an assertion about the walk
// rather than "the page does not carry this helper".
function maybeGrab(src, name) {
  try {
    return grab(src, name);
  } catch {
    return "";
  }
}

const source = [
  constLine("PANEL_PROMPT"),
  constLine("REPLY_HISTORY_KEY"),
  constLine("REPLY_HISTORY_MAX"),
  // The identity half. Absent on the build before this change, which is the point: without them every key below is
  // the bare thread and the first case is red.
  maybeGrab(app, "assistantHistoryScope"),
  maybeGrab(app, "replyHistoryKey"),
  maybeGrab(app, "assistantOfBox"),
  maybeGrab(app, "assistantOwnerOf"),
  maybeGrab(app, "replyHistoryKeyOf"),
  maybeGrab(app, "replyBoxHistoryKey"),
  maybeGrab(app, "assistantSessionFor"),
  grab(pageSrc, "replyHistoryStore"),
  maybeGrab(pageSrc, "replyHistoryEntries"),
  grab(pageSrc, "rememberReply"),
  maybeGrab(pageSrc, "promptClock"),
  grab(pageSrc, "turnPrompts"),
  grab(pageSrc, "recallReply"),
].join("\n");

assert.ok(constLine("REPLY_HISTORY_KEY").includes(STORE_KEY), `the page's history store is ${STORE_KEY}`);

const THREAD = "panel-assistant-4";
const PROJECT = "wtgui-alpha-1111";
const T0 = Date.UTC(2026, 0, 1, 10, 0, 0);
const at = (ms) => T0 + ms;
const iso = (ms) => new Date(at(ms)).toISOString();
const record = (id, threadId, previousThreads = []) => ({ id, name: id, threadId, previousThreads });
const job = (o) => ({ origin: null, ...o });
// A vm array carries the vm's Array prototype, which deepStrictEqual refuses to match against a host array.
const rows = (list) => Array.from(list || []);

// ---- the page's world, small enough to see -------------------------------------------------------------
// `state.assistant.assistants` is the roster the server sent, and `state.lastReplyBox` is the box the reader is in
// (public/app.js writes it from the box's own focus and input listeners, which is why a send with a press behind it
// resolves its scope exactly).
function harness({ assistants = [], jobs = [] } = {}) {
  const stored = new Map();
  const localStorage = {
    getItem: (key) => (stored.has(key) ? stored.get(key) : null),
    setItem: (key, value) => stored.set(key, String(value)),
    removeItem: (key) => stored.delete(key),
  };
  const ctx = {
    localStorage,
    JSON,
    Map,
    Set,
    String,
    Number,
    Boolean,
    Array,
    Date,
    Math,
    RegExp,
    state: {
      jobs: new Map(jobs.map((j) => [j.id, j])),
      replyNav: new Map(),
      replyDrafts: {},
      assistant: { assistants },
      lastReplyBox: null,
    },
    readBox: (box) => String(box.value),
    writeBox: (box, text) => {
      box.value = String(text == null ? "" : text);
    },
    clearBoxDraft: () => {},
    setCaretOffset: (box, offset) => {
      box.caret = offset;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  // A composer standing where its box stands: the PANE the assistant page drew it in (public/assistant.js writes
  // `data-as-chat-own` on every session's chat pane) and the thread its card carries. `own` absent is a board card,
  // which has no assistant and whose thread is its own identity.
  const boxFor = (thread, { own = null, value = "" } = {}) => ({
    dataset: { reply: thread },
    value,
    caret: value.length,
    isConnected: true,
    closest: (sel) => (sel === "[data-as-chat-own]" && own ? { dataset: { asChatOwn: own } } : null),
  });
  const walk = (box, steps) => steps.map((n) => (ctx.recallReply(box, n), box.value));
  // The real gesture: the box takes the focus, then the send remembers what was typed in it.
  const type = (box, text) => {
    ctx.state.lastReplyBox = box;
    ctx.rememberReply(box.dataset.reply, text);
  };
  return { ctx, boxFor, walk, type, stored };
}

// ---- 1. two assistants, one thread, two walks ---------------------------------------------------------
test("two assistants whose boxes carry one thread never walk each other's words", () => {
  // The records a copied or reused roster leaves behind: two ids, one thread. Each box's pane names its own record.
  const h = harness({ assistants: [record("assistant-2", THREAD), record("assistant-4", THREAD)] });
  const two = h.boxFor(THREAD, { own: "assistant-2" });
  const four = h.boxFor(THREAD, { own: "assistant-4" });
  h.type(two, "typed in #2");
  h.type(four, "typed in #4");

  assert.deepEqual(h.walk(two, [1, 1]), ["typed in #2", "typed in #2"], "Up in #2 reads #2's own words, then holds");
  assert.deepEqual(h.walk(four, [1, 1]), ["typed in #4", "typed in #4"], "and #4's box reads #4's");
  // At every step of both walks, the other box's words are unreachable.
  for (const text of h.walk(h.boxFor(THREAD, { own: "assistant-2" }), [1, 1])) assert.doesNotMatch(text, /#4/);
  for (const text of h.walk(h.boxFor(THREAD, { own: "assistant-4" }), [1, 1])) assert.doesNotMatch(text, /#2/);

  // The store keeps them apart under the RECORD's id and the thread, which is the key this change introduces.
  const store = JSON.parse(h.stored.get(STORE_KEY));
  assert.deepEqual(Object.keys(store).sort(), [`assistant-2::${THREAD}`, `assistant-4::${THREAD}`]);
  // And the walk state is keyed the same way, so a second press continues the right one instead of starting over.
  assert.deepEqual([...h.ctx.state.replyNav.keys()].sort(), [`assistant-2::${THREAD}`, `assistant-4::${THREAD}`]);
});

// ---- 2. the assistant page's lookup -------------------------------------------------------------------
// `chatBoxOf` is the assistant page's own function, sliced out of public/assistant.js and driven over a stub pane:
// `hostFor` gives the pane, `as$` gives the intro box, and `firstBoxId` is the page's own id scheme.
const chatSrc = sliceBetween(assistantSrc, "function chatBoxOf(own, thread) {", "// A SENTENCE THE READER HAS NOT FINISHED");
const recordsFor = [
  { id: "assistant-2", name: "Assistant #2", threadId: "panel-assistant-2", previousThreads: ["panel-assistant-2-r2"] },
  { id: "assistant-3", name: "Assistant #3", threadId: "panel-assistant-3", previousThreads: [] },
];
const boxStub = (thread) => ({ dataset: { reply: thread } });
const paneStub = (boxes) => ({
  dataset: {},
  querySelector: (sel) => {
    const exact = /^\.reply-box\[data-reply="([^"]*)"\]$/.exec(sel);
    if (exact) return boxes.find((b) => b.dataset.reply === exact[1]) || null;
    if (sel === ".reply-box[data-reply]") return boxes[0] || null;
    return null;
  },
});
const chatBoxOfFor = ({ own, boxes = [], intro = null }) =>
  new Function(
    "hostFor",
    "as$",
    "firstBoxId",
    "sessionRecords",
    "CSS",
    `${chatSrc}\nreturn chatBoxOf;`,
  )(
    (id) => (id === own ? paneStub(boxes) : null),
    () => intro,
    (id) => `as-first-text-${String(id).replace(/^assistant-/, "")}`,
    () => recordsFor,
    { escape: (s) => String(s) },
  );

test("the assistant page never hands back a box whose thread is another assistant's", () => {
  const foreign = boxStub("panel-assistant-3");
  const intro = { id: "as-first-text-2" };
  const chatBoxOf = chatBoxOfFor({ own: "assistant-2", boxes: [foreign], intro });
  // A stale thread the caller held (an initiative row stored it before a hard restart) must not become #3's box just
  // because it is the first reply box on #2's pane: that box is another agent's composer and its Up is #3's history.
  assert.equal(chatBoxOf("assistant-2", "panel-assistant-9"), intro, "the foreign box is refused, and #2's intro answers");
  assert.notEqual(chatBoxOf("assistant-2", "panel-assistant-9"), foreign, "another assistant's box is never the answer");
});

test("the assistant page still answers with this assistant's own box, current or stale", () => {
  const ownBox = boxStub("panel-assistant-2");
  const intro = { id: "as-first-text-2" };
  const chatBoxOf = chatBoxOfFor({ own: "assistant-2", boxes: [ownBox], intro });
  assert.equal(chatBoxOf("assistant-2", "panel-assistant-2"), ownBox, "the exact thread's own box");
  assert.equal(chatBoxOf("assistant-2", "panel-assistant-8"), ownBox, "and a stale thread resolves to it, not to nothing");
  // A previous thread of the SAME assistant is still that assistant's: a hard restart's sentence lands in its card,
  // and it is the box the pane actually draws.
  const previous = boxStub("panel-assistant-2-r2");
  const again = chatBoxOfFor({ own: "assistant-2", boxes: [previous], intro });
  assert.equal(again("assistant-2", "panel-assistant-2"), previous, "the old thread's box is this assistant's own");
  assert.equal(again("assistant-2", "panel-assistant-2-r2"), previous, "and its own thread answers with it exactly");
});

// ---- 3. a project card keeps its own list --------------------------------------------------------------
test("a project card walks its own thread, including what the build before this change stored", () => {
  const h = harness({
    assistants: [record("assistant-2", "panel-assistant-2")],
    jobs: [job({ id: "p1", thread: PROJECT, turn: 1, prompt: "a turn on the project thread", startedAt: iso(0) })],
  });
  // No pane ancestor: this is the board's card, and its thread is its identity as it has always been.
  const card = h.boxFor(PROJECT);
  h.type(card, "a project prompt");
  assert.deepEqual(h.walk(card, [1, 1]), ["a project prompt", "a turn on the project thread"], "newest first, the turn under it");
  assert.deepEqual(Object.keys(JSON.parse(h.stored.get(STORE_KEY))), [PROJECT], "the bare thread is still the card's key");
  // A bucket an older build wrote (bare strings, no clock) is still walked: the key did not move for a board card.
  h.ctx.localStorage.setItem(STORE_KEY, JSON.stringify({ [PROJECT]: ["an older build's entry"] }));
  h.ctx.state.replyNav.clear();
  assert.deepEqual(h.walk(h.boxFor(PROJECT), [1]), ["an older build's entry"]);
  assert.ok(rows(h.ctx.turnPrompts(PROJECT)).includes("a turn on the project thread"), "and the turn is still on the walk");
});
