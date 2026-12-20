// A reply box's Up history belongs to ONE RECORD, not to one number: an assistant deleted and created again under the
// same number must start with an empty walk.
//
// THE DEFECT THIS PINS (row 1325, the residual row 1313 named in its own words). The landed key is
// `assistant-<id>::<thread>`: the record's ID and its thread. Both are DERIVED from the assistant's NUMBER
// (lib/assistants.js `threadFor`), so a delete and a re-create hand the new record the old record's id and the old
// record's thread, which is the same history key: the new box walks the deleted assistant's prompts.
//
// The fix is a per-record CREATION STAMP on the roster the page already loads (lib/assistant.js `assistantList` serves
// `createdAt`), read by `assistantHistoryScope` and suffixed onto the key. A record with NO stamp keeps the landed key
// exactly, so every walk that works today is still its own.
//
// RED-FIRST against another checkout without touching this tree:
//   WTGUI_APP_SRC=<that checkout>/public/app.js node --test test/reply-history-record-stamp.test.js
// There the second record's box reads "typed before the delete", and the served roster carries no `createdAt` at all.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readFileSync } from "node:fs";
import { readRepliesSource } from "./replies-source.js";
import { startPanel } from "../tools/panel-testkit.mjs";
import vm from "node:vm";

const APP_SRC = process.env.WTGUI_APP_SRC || new URL("../public/app.js", import.meta.url);
const app = readFileSync(APP_SRC, "utf8").replace(/\r\n/g, "\n");
const repliesSrc = [readRepliesSource(), readFileSync(new URL("../public/board/spawn.js", import.meta.url), "utf8")].join("\n").replace(/\r\n/g, "\n");
const pageSrc = `${app}\n${repliesSrc}`;
const STORE_KEY = "wtgui.replyHistory";

function constLine(name) {
  const m = new RegExp(`^const ${name} = .*;$`, "m").exec(app);
  assert.ok(m, `the page carries ${name}`);
  return m[0];
}

function grab(src, name) {
  const m = new RegExp(`(?:^|\\n)(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `the page carries ${name}()`);
  const start = m.index + (m[0].startsWith("\n") ? 1 : 0);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return src.slice(start, end + 3);
}

// Only on the build that has it: the build BEFORE a change must still load here, so a missing helper reads as a
// failing assertion about the walk rather than as "the page does not carry this function".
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
const BEFORE = "2026-01-01T10:00:00.000Z";
const AFTER = "2026-02-02T11:00:00.000Z";
// One roster record: the number it was handed, the thread that number derives, and the stamp it was BORN with.
const record = (id, threadId, createdAt) => ({ id, name: id, threadId, previousThreads: [], createdAt });

// ---- the page's world, small enough to see -------------------------------------------------------------
function harness({ assistants = [] } = {}) {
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
      jobs: new Map(),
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
  const boxFor = (thread, { own = null, value = "" } = {}) => ({
    dataset: { reply: thread },
    value,
    caret: value.length,
    isConnected: true,
    closest: (sel) => (sel === "[data-as-chat-own]" && own ? { dataset: { asChatOwn: own } } : null),
  });
  const walk = (box, steps) => steps.map((n) => (ctx.recallReply(box, n), box.value));
  const type = (box, text) => {
    ctx.state.lastReplyBox = box;
    ctx.rememberReply(box.dataset.reply, text);
  };
  return { ctx, boxFor, walk, type, stored };
}

// ---- 1. the number comes back, the record does not -------------------------------------------------------
test("an assistant re-created under the same number starts its own Up history", () => {
  const h = harness({ assistants: [record("assistant-2", THREAD, BEFORE)] });
  const oldBox = h.boxFor(THREAD, { own: "assistant-2" });
  h.type(oldBox, "typed before the delete");

  // The reader deletes #2 and creates #2 again: same number, same derived thread, a NEW record with a new stamp.
  // The page keeps the store (localStorage) and drops its in-memory walk state, which is what a reload does.
  h.ctx.state.assistant.assistants = [record("assistant-2", THREAD, AFTER)];
  h.ctx.state.replyNav.clear();

  const fresh = h.boxFor(THREAD, { own: "assistant-2" });
  assert.deepEqual(h.walk(fresh, [1]), [""], "Up in the re-created box reads nothing of the deleted record's");
  h.type(fresh, "typed after the re-create");
  assert.deepEqual(h.walk(fresh, [1, 1, 1]), ["typed after the re-create", "typed after the re-create", "typed after the re-create"], "and it walks only its own words");

  // Two records, two buckets, and neither is the other's.
  const store = JSON.parse(h.stored.get(STORE_KEY));
  const keys = Object.keys(store).sort();
  assert.equal(keys.length, 2, `the two records own two buckets: ${JSON.stringify(keys)}`);
  assert.notEqual(keys[0], keys[1], "and the keys differ");
  for (const key of keys) {
    assert.ok(key.startsWith("assistant-2::"), `every key still names the record's id: ${key}`);
    assert.ok(key.endsWith(`::${THREAD}`), `and still names the thread: ${key}`);
  }
});

// ---- 2. a record with no stamp is exactly where it was ----------------------------------------------------
test("a record with no stamp keeps the landed key assistant-<id>::<thread>", () => {
  // A roster written before the stamp existed: the record carries no createdAt at all.
  const h = harness({ assistants: [{ id: "assistant-2", name: "Assistant #2", threadId: THREAD, previousThreads: [] }] });
  const box = h.boxFor(THREAD, { own: "assistant-2" });
  h.type(box, "a sentence from the old build");
  assert.deepEqual(Object.keys(JSON.parse(h.stored.get(STORE_KEY))), [`assistant-2::${THREAD}`], "the landed shape, unchanged");
  assert.deepEqual(h.walk(box, [1]), ["a sentence from the old build"], "and its walk still works");
});

// ---- 3. the same record keeps its walk across a repaint ---------------------------------------------------
test("a repaint of the same record keeps its walk", () => {
  const h = harness({ assistants: [record("assistant-2", THREAD, BEFORE)] });
  const box = h.boxFor(THREAD, { own: "assistant-2" });
  h.type(box, "one sentence");
  h.ctx.state.replyNav.clear(); // a repaint rebuilds the box; the record and its stamp did not move
  assert.deepEqual(h.walk(h.boxFor(THREAD, { own: "assistant-2" }), [1]), ["one sentence"], "the same record still walks its own words");
});

// ---- 4. the roster the page loads carries the stamp -------------------------------------------------------
// The served shape is what the page reads, so this is the ROUTE's answer, not the store on disk: a stamp the loader
// holds and the roster does not serve is a field the page can never read.
test("the roster serves each record's creation stamp as createdAt", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-stamp-"));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(
    path.join(dir, "assistants.json"),
    JSON.stringify({
      version: 1,
      assistants: [
        { id: "assistant-1", name: "Assistant #1", roleId: "agent-manager", threadId: "panel-assistant", rules: [], createdAt: BEFORE },
        { id: "assistant-2", name: "Assistant #2", roleId: "agent-manager", threadId: "panel-assistant-2", rules: [], createdAt: AFTER },
      ],
    }),
  );
  const panel = await startPanel({
    dir,
    config: { assistantsFile: path.join(dir, "assistants.json"), assistant: { enabled: false } },
  });
  t.after(async () => {
    await panel.stop();
  });
  const r = await fetch(`${panel.base}/api/state`);
  assert.equal(r.status, 200, "the page's own state route answers");
  const doc = await r.json();
  const roster = doc?.assistant?.assistants;
  assert.ok(Array.isArray(roster) && roster.length === 2, "the roster the page loads carries both records");
  assert.deepEqual(
    roster.map((a) => [a.id, a.createdAt]),
    [
      ["assistant-1", BEFORE],
      ["assistant-2", AFTER],
    ],
    "each record's own creation stamp, as served",
  );
});

// A read of the real file, so a loader that stopped normalising the field is caught here rather than by a page that
// quietly keeps one key for two records.
test("the roster file's stamps survive the loader", async () => {
  const { readAssistantsFile } = await import("../lib/assistants.js");
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-stamp-load-"));
  const file = path.join(dir, "assistants.json");
  await writeFile(
    file,
    JSON.stringify({
      version: 1,
      assistants: [
        { id: "assistant-1", name: "Assistant #1", threadId: "panel-assistant", createdAt: BEFORE },
        { id: "assistant-2", name: "Assistant #2", threadId: "panel-assistant-2", createdAt: AFTER },
      ],
    }),
  );
  try {
    const { assistants } = readAssistantsFile(file, { seed: false });
    assert.deepEqual(
      assistants.map((a) => [a.id, a.createdAt]),
      [
        ["assistant-1", BEFORE],
        ["assistant-2", AFTER],
      ],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// The stamp the page reads and the file's own bytes agree: this is the value the report quotes.
test("a fresh record is born with a stamp", async () => {
  const { nextAssistantRecord } = await import("../lib/assistants.js");
  const rec = nextAssistantRecord({ assistants: [{ id: "assistant-1" }], role: { id: "agent-manager" }, at: new Date(BEFORE) });
  assert.equal(rec.id, "assistant-2");
  assert.equal(rec.createdAt, BEFORE, "the creation stamp is the record's birth, written where the record is made");
  const again = nextAssistantRecord({ assistants: [{ id: "assistant-1" }], role: { id: "agent-manager" }, at: new Date(AFTER) });
  assert.notEqual(again.createdAt, rec.createdAt, "and a re-created record is born with a different one");
});
