// The live reasoning preview, as a row of the console.
//
// There is no thinking pane any more: a `thinkOnly` frame from lib/jobs.js grows a block under a stable `at`
// and the console record holds one preview row per block, in arrival order. The next `at` after a tool is a NEW
// thought and a NEW row; the store poll settles its text into the preview while the turn runs, and on settle the
// previews come out of the record and the store's blocks are merged by `at` - one copy of each thought.
//
// public/board/console.js is a classic script, so these drive the shipped regions against stubs the way
// text-styles.test.js / tool-call-rows.test.js do.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { consoleSource } from "../tools/panel-testkit.mjs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const consoleSrc = consoleSource(); // public/board/console.js and its four cuts, in page order
// Cut 1 of render-jobs.js: the stream body and the placeholder are public/board/stream-body.js.
const jobsSrc = `${read("public/board/stream-body.js")}\n${read("public/render-jobs.js")}`;

const sliceBetween = (src, a, b) => {
  const begin = src.indexOf(a);
  const end = src.indexOf(b, begin + a.length);
  assert.ok(begin > 0 && end > begin, `${a} .. ${b} is in the source`);
  return src.slice(begin, end);
};

// ---- the live block and its preview rows ------------------------------------------------------
function loadLiveThought() {
  const region = sliceBetween(consoleSrc, "// ---- the live thought, as a row of the console", "// ---- end the live thought");
  const state = { jobs: new Map(), jobLines: new Map(), thinkCache: new Map(), jobLineVersion: new Map() };
  const drawn = [];
  const make = new vm.Script(
    `(function(state, document, CSS, turnLive, thinkingOn, drawJobLine, trimJobLines, thinkLid){ ${region}; return { growLiveThought, endLiveThought, syncThoughtRows }; })`,
  ).runInThisContext();
  const api = make(
    state,
    { querySelector: () => null },
    { escape: (s) => String(s) },
    () => true,
    () => true,
    (evt) => drawn.push(evt.line),
    () => {},
    (at) => `think:${Number(at) || 0}`,
  );
  const turn = { id: "turn-1" };
  state.jobs.set(turn.id, turn);
  return { ...api, state, turn, drawn };
}

const frame = (at, think, thinkFrom = 0) => ({ think, thinkFrom, at, thinkOnly: true });

test("a thinkOnly frame opens a preview row of the console, marked live", () => {
  const t = loadLiveThought();
  t.growLiveThought(t.turn, frame(111, "Let me think"));
  const entry = t.state.thinkCache.get(t.turn.id);
  assert.equal(entry.blocks.length, 1, "one growing block");
  assert.equal(entry.blocks[0].text, "Let me think");
  assert.equal(entry.blocks[0].at, 111);
  assert.equal(entry.blocks[0].live, true, "the row carries the still-thinking mark");
  assert.equal(entry.blocks[0].preview, true, "marked so the settled read can take it out");
  const buf = t.state.jobLines.get(t.turn.id);
  assert.equal(buf.length, 1, "the preview is a line of the turn's own record");
  assert.equal(buf[0].kind, "think");
  assert.equal(buf[0].lid, "think:111");
  assert.equal(buf[0].text, "Let me think");
  assert.equal(buf[0].live, true);
  assert.equal(t.drawn.at(-1).mode, "new", "the first frame appends the row");
});

test("a contiguous chunk grows the same block and the same row in place", () => {
  const t = loadLiveThought();
  t.growLiveThought(t.turn, frame(111, "Let me ", 0));
  t.growLiveThought(t.turn, frame(111, "think.", 7));
  const entry = t.state.thinkCache.get(t.turn.id);
  assert.equal(entry.blocks.length, 1, "one block, not one per chunk");
  assert.equal(entry.blocks[0].text, "Let me think.");
  assert.equal(t.state.jobLines.get(t.turn.id).length, 1, "one row, not one per chunk");
  assert.equal(t.state.jobLines.get(t.turn.id)[0].text, "Let me think.");
  assert.equal(t.drawn.at(-1).mode, "set", "the later chunk updates the row it belongs to");
});

test("a tab that joined mid-block starts where it attached, then continues", () => {
  const t = loadLiveThought();
  t.growLiveThought(t.turn, frame(111, "later words", 400));
  assert.equal(t.state.thinkCache.get(t.turn.id).blocks[0].text, "later words");
  assert.equal(t.state.thinkCache.get(t.turn.id).blocks[0].base, 400, "the offset it started at is recorded");
  t.growLiveThought(t.turn, frame(111, " and more", 411));
  assert.equal(t.state.thinkCache.get(t.turn.id).blocks[0].text, "later words and more");
});

// A gap in the offsets is a frame this tab never drew (it attached mid-block, or a frame was lost). The words it HAS
// are kept: replacing the block with the chunk is what made a row begin mid-sentence with its own first words
// thrown away (row #285). The seam is filled by the store read, which hands the row the block's own characters.
test("a gap in the offsets keeps every word the row already drew", () => {
  const t = loadLiveThought();
  t.growLiveThought(t.turn, frame(111, "abc", 0));
  t.growLiveThought(t.turn, frame(111, "ghij", 6));
  const block = t.state.thinkCache.get(t.turn.id).blocks[0];
  assert.equal(block.text, "abcghij", "nothing drawn is dropped");
  assert.equal(block.gap, true, "the hole is recorded, so a reader of the block knows it is not contiguous");
  assert.equal(t.state.jobLines.get(t.turn.id)[0].text, "abcghij", "the row keeps its words too");
});

test("reasoning that resumes after a tool starts a NEW block and a NEW row", () => {
  const t = loadLiveThought();
  t.growLiveThought(t.turn, frame(111, "first thought"));
  // The call lands: the row keeps its words and loses the mark.
  t.endLiveThought(t.turn, 111);
  assert.equal(t.state.thinkCache.get(t.turn.id).blocks[0].live, false, "the first row stops thinking");
  // The next assistant message reasons: a new at, a new block, a new row after the call.
  t.growLiveThought(t.turn, frame(222, "second thought"));
  const blocks = t.state.thinkCache.get(t.turn.id).blocks;
  assert.equal(blocks.length, 2, "two thoughts, two rows");
  assert.equal(blocks[0].text, "first thought", "the first thought is not rewritten");
  assert.equal(blocks[1].text, "second thought");
  assert.equal(blocks[1].live, true);
  const rows = t.state.jobLines.get(t.turn.id);
  assert.deepEqual(
    rows.map((l) => `${l.lid}:${l.text}`),
    ["think:111:first thought", "think:222:second thought"],
    "the rows keep arrival order",
  );
  assert.equal(rows[0].live, false, "the old row's indicator is gone");
  assert.equal(rows[1].live, true);
});

test("a thinkEnd frame stops the mark without touching the words", () => {
  const t = loadLiveThought();
  t.growLiveThought(t.turn, frame(111, "still going"));
  t.endLiveThought(t.turn, 111);
  const row = t.state.jobLines.get(t.turn.id)[0];
  assert.equal(row.text, "still going");
  assert.equal(Boolean(row.live), false, "the mark is removed, nothing else");
});

// ---- reconcile: the store poll vs the live preview --------------------------------------------
function loadReconcile() {
  const region = sliceBetween(consoleSrc, "// ---- reconcile thinking ----", "// ---- end reconcile thinking ----");
  const make = new vm.Script(`(function(){ ${region}; return reconcileThinking; })`).runInThisContext();
  return make();
}

test("no preview: the store poll replaces wholesale", () => {
  const reconcile = loadReconcile();
  const fresh = [{ at: 999, text: "finished" }];
  assert.deepEqual(reconcile([{ at: 555, text: "old" }], fresh), fresh);
});

test("an empty or failed read keeps the preview", () => {
  const reconcile = loadReconcile();
  const prev = [{ at: 111, text: "streaming", live: true, preview: true }];
  assert.deepEqual(reconcile(prev, []), prev);
});

test("a live preview adopts the store's complete text under its own at (no re-key, no duplicate)", () => {
  const reconcile = loadReconcile();
  const prev = [{ at: 111, text: "stream", live: true, preview: true }];
  const out = reconcile(prev, [{ at: 999, text: "stream finished" }]);
  assert.equal(out.length, 1, "one row, not the preview and the block");
  assert.equal(out[0].at, 111, "the stable lid is preserved");
  assert.equal(out[0].text, "stream finished", "the recorded text is adopted");
  assert.equal(out[0].preview, true);
});

test("a settled turn takes the store's blocks and drops the previews", () => {
  const reconcile = loadReconcile();
  const prev = [
    { at: 111, text: "first", live: false, preview: true },
    { at: 222, text: "second", live: true, preview: true },
  ];
  const fresh = [{ at: 900, text: "first" }, { at: 901, text: "second" }];
  const out = reconcile(prev, fresh, true);
  assert.deepEqual(out, fresh, "the store is the transcript once the turn has settled");
});

// The store keeps ONE block per assistant message; the console draws ONE row per segment. A tab that joined late
// holds the newest segment, and the read finds it by ITS OWN WORDS - never by counting from the tail, which is what
// handed a row its neighbour's text and dropped the row that had no partner.
test("a late-joining tab's preview is placed by its own words, and no stray block is drawn beside it", () => {
  const reconcile = loadReconcile();
  const prev = [{ at: 222, text: "second", live: true, preview: true }];
  const out = reconcile(prev, [{ at: 900, text: "first" }, { at: 901, text: "second" }]);
  assert.equal(out.length, 1, "one row: the preview, with no second copy of the block above it");
  assert.equal(out[0].at, 222, "the preview keeps its lid");
  assert.equal(out[0].text, "second", "and the store's own characters");
  assert.equal(out[0].preview, true);
});

test("a row the store has no partner for KEEPS its words instead of being dropped", () => {
  const reconcile = loadReconcile();
  const prev = [
    { at: 111, text: "first thought", live: false, preview: true },
    { at: 222, text: "second thought, still arriving", live: true, preview: true },
  ];
  // Message 2 is not written yet, so the store holds message 1's block and nothing else - the state every live turn
  // passes through. The second row must survive it: a dropped preview is still on screen, and the next delta used to
  // rebuild it from that delta alone (growLiveThought), which is row #285's row that began mid-sentence.
  const out = reconcile(prev, [{ at: 900, text: "first thought" }]);
  assert.equal(out.length, 2, "both rows survive the read");
  assert.equal(out[0].text, "first thought", "the first row takes the store's text");
  assert.equal(out[1].at, 222, "the live row keeps its lid");
  assert.equal(out[1].text, "second thought, still arriving", "and every word it had already drawn");
});

test("two segments of ONE block each take their own slice, and together they spell the block", () => {
  const reconcile = loadReconcile();
  const block = "Findings so far: the toolset is wired.\n\nMaybe the panel excludes delegate_task?";
  const cut = block.indexOf("Maybe");
  const prev = [
    { at: 111, text: block.slice(0, cut), live: false, preview: true },
    { at: 222, text: block.slice(cut), live: true, preview: true },
  ];
  const out = reconcile(prev, [{ at: 900, text: block }]);
  assert.equal(out.length, 2, "two rows, one block");
  assert.equal(out[0].text, block.slice(0, cut), "the first row is the block's first slice");
  assert.equal(out[1].text, block.slice(cut), "the second row is the block's second slice");
  assert.equal(out[0].text + out[1].text, block, "nothing doubled, nothing lost");
  assert.equal(out[0].at, 111, "each row keeps its own lid");
  assert.equal(out[1].at, 222);
});

// ---- the row's markup ------------------------------------------------------------------------
function loadThinkRow() {
  const region = sliceBetween(consoleSrc, "// ---- reasoning: one row of the same stream", "// ---- end reasoning rows");
  const make = new vm.Script(
    `(function(esc, linkifyText, liveSuffix){ ${region}; return { thinkRowHtml, thinkLid, thinkOpenRows }; })`,
  ).runInThisContext();
  return make((s) => String(s), (s) => String(s), () => " · 3s");
}

test("a thinking row is dim, clipped by its own class, and addresses one lid", () => {
  const { thinkRowHtml } = loadThinkRow();
  const html = thinkRowHtml({ kind: "think", lid: "think:111", at: 111, text: "a thought" }, "jl-sep");
  assert.match(html, /class="jl jl-think think-row jl-sep"/, "the stream's own row and blank line");
  assert.match(html, /data-lid="think:111"/);
  assert.match(html, /data-think-row="1"/);
  assert.match(html, /class="think-text"/, "the clipped box");
  assert.doesNotMatch(html, /data-think-live/, "a settled thought carries no indicator");
});

test("a live row carries the still-thinking mark inside the console output", () => {
  const { thinkRowHtml } = loadThinkRow();
  const html = thinkRowHtml({ kind: "think", lid: "think:111", at: 111, text: "a thought", live: true });
  assert.match(html, /data-think-live="1"/, "the mark is part of the row, not a separate pane");
  assert.match(html, /thinking/, "it says what it means");
  assert.match(html, /data-live-from="111"/, "the age ticks from the thought's first word");
});

// ---- the hasLive rule, at the two writers that decide it --------------------------------------
// The writer is RUN, not grepped. `merge` is the observable: how many times it was asked, and with which options.
// A turn holding a preview row must be drawn from its record alone; a turn holding none must hand the store's
// blocks to the merge, and must ask for the old one-line dim preview to be dropped only when a whole block is there.
function loadStreamBody() {
  const merges = [];
  const ctx = {
    state: { thinkCache: new Map(), codeBoxOpen: null },
    wtStream: {
      merge: (shown, blocks, opts) => {
        merges.push({ shown: shown.map((l) => String(l.lid)), blocks: blocks.map((b) => b.text), opts });
        return [...shown, ...blocks.map((b) => ({ kind: "think", lid: `store:${b.at}`, text: b.text }))];
      },
      pieces: (rows) => rows.map((line) => ({ line, sep: false })),
    },
    thinkingOn: () => true,
    paceThinkBlock: () => {},
    mdRunHtml: (lines) => lines.map((l) => `<md>${l.text}</md>`).join(""),
    toolGroupHtml: () => "<group>",
    consoleMdIsProse: () => false,
    lineHtml: (l, live, sep) => `<row data-lid="${l.lid}" class="${sep}">${l.text}</row>`,
    TOOL_DONE_RE: /^\s*↳\s*([^\s·]+)/,
  };
  vm.runInNewContext(read("public/board/stream-body.js"), ctx);
  const turn = { id: "turn-1" };
  const withBlocks = (blocks) => ctx.state.thinkCache.set(turn.id, { blocks, at: 0 });
  return { ...ctx, turn, merges, withBlocks };
}

test("the stream draws a turn with previews from its record, and merges the store only without them", () => {
  // 1. A preview row in the record: the record IS the body, and the store is not merged beside it.
  const live = loadStreamBody();
  live.withBlocks([{ at: 900, text: "first" }]);
  const drawn = live.streamBodyHtml(live.turn, [
    { kind: "say", lid: "say:1", text: "answer" },
    { kind: "think", lid: "think:111", at: 111, text: "first", preview: true },
  ]);
  assert.equal(live.merges.length, 0, "previews win: the store is not merged beside a row that already carries the words");
  assert.match(drawn, /data-lid="think:111"/, "the record's preview row is what the turn draws");
  assert.match(drawn, /data-lid="say:1"/);
  assert.doesNotMatch(drawn, /store:900/, "the same thought is not drawn twice");

  // 2. No preview row and a whole store block: the store is merged, and the old one-line dim preview is dropped.
  const settled = loadStreamBody();
  settled.withBlocks([{ at: 900, text: "first" }]);
  const merged = settled.streamBodyHtml(settled.turn, [{ kind: "say", lid: "say:1", text: "answer" }]);
  assert.equal(settled.merges.length, 1, "without a preview the store's blocks are merged");
  assert.equal(settled.merges[0].opts.hidePreviews, true, "the old one-line dim preview is dropped beside a whole block");
  assert.match(merged, /store:900/, "and the block is drawn");

  // 3. No preview row and no block: nothing to hide, so the option says so - it tracks the blocks, not the branch.
  const empty = loadStreamBody();
  empty.streamBodyHtml(empty.turn, [{ kind: "say", lid: "say:1", text: "answer" }]);
  assert.equal(empty.merges.length, 1);
  assert.equal(empty.merges[0].opts.hidePreviews, false, "no block means no dim preview to hide");
});

// ---- the settled read, RUN against the record it edits ------------------------------------------
// The record is the observable. A live turn holds one preview think row per block; the settled read must take
// them out, and a live read must keep them. This is driven through loadThinking, not pattern-matched, so the
// call being removed, or its `!live` guard being lost, is exactly what turns it red.
function loadSettledRead({ settled = true, live = false } = {}) {
  const region = sliceBetween(consoleSrc, "// ---- reconcile thinking ----", "// ---- end settle thoughts");
  const state = {
    jobLines: new Map(),
    jobLineVersion: new Map(),
    thinkCache: new Map(),
    thinkLoading: new Set(),
    thinkSettled: new Set(),
  };
  const painted = [];
  const synced = [];
  const make = new vm.Script(
    `(function(state, document, CSS, turnLive, turnBounds, thinkingSessionFor, apiFetch, endGatewayWait, syncThoughtRows, paintStreamConsole, endLiveThought){ ${region}; return { loadThinking }; })`,
  ).runInThisContext();
  const api = make(
    state,
    { querySelector: () => null },
    { escape: (s) => String(s) },
    () => live,
    () => ({ from: 0, to: 1000 }),
    (t) => `session:${t.id}`,
    async () => ({ ok: true, json: async () => ({ blocks: [{ at: 900, text: "first" }] }) }),
    () => {},
    (turn, blocks) => synced.push(blocks),
    (turn, copy) => painted.push(copy),
    () => {},
  );
  // The record a live turn actually holds: the answer, then the wire's preview row under it.
  const turn = { id: "turn-1" };
  state.jobLines.set(turn.id, [
    { kind: "say", lid: "say:1", text: "answer" },
    { kind: "think", lid: "think:111", at: 111, text: "first", live: true, preview: true },
  ]);
  state.thinkCache.set(turn.id, { blocks: [{ at: 111, text: "first", preview: true }], at: 0 });
  return { ...api, state, turn, painted, synced };
}

test("the settled read removes the preview rows from the console record", async () => {
  const t = loadSettledRead();
  await t.loadThinking(t.turn, { settled: true });
  assert.deepEqual(
    t.state.jobLines.get(t.turn.id).map((l) => l.lid),
    ["say:1"],
    "the record keeps the answer and loses the wire's preview row",
  );
  assert.deepEqual(
    t.state.thinkCache.get(t.turn.id).blocks,
    [{ at: 900, text: "first" }],
    "the read was adopted: the store's block is what the cache holds",
  );
  assert.equal(t.painted.length, 1, "the console is repainted from the record the read just changed");

  // The control, in the same harness: the SAME record read while the turn still runs keeps its preview row, so
  // the case proves the branch's `!live` guard and not merely that the call exists somewhere.
  const live = loadSettledRead({ settled: false, live: true });
  await live.loadThinking(live.turn);
  assert.deepEqual(
    live.state.jobLines.get(live.turn.id).map((l) => l.lid),
    ["say:1", "think:111"],
    "a running turn keeps the preview row the wire put there",
  );
  assert.equal(live.synced.length, 1, "and the live branch re-syncs the rows from the store instead of dropping them");
  assert.equal(live.synced[0].length, 1, "the store's own preview block is handed to syncThoughtRows");
});

// ---- empty console "thinking…" placeholder ----------------------------------------------------
function loadEmptyConsole(turnLive) {
  const region = sliceBetween(jobsSrc, "// ---- thinking placeholder ----", "// ---- end thinking placeholder ----");
  const make = new vm.Script(`(function(turnLive, liveSuffix){ ${region}; return emptyConsoleHtml; })`).runInThisContext();
  return make(turnLive, () => "0s");
}
// turnLive mirrors board-scaffold.js LIVE_STATUS for these tests.
const liveStatus = new Set(["running", "starting", "waiting", "waiting_for_approval", "queued"]);
const turnLive = (t) => liveStatus.has(String(t?.status || ""));

test("a running turn shows the active, ticking thinking placeholder", () => {
  const html = loadEmptyConsole(turnLive)({ status: "running", startedAt: new Date().toISOString() });
  assert.match(html, /🧠 thinking…/, "active wording, not a passive stall");
  assert.match(html, /data-wait="1"/, "the first real line still removes it");
  assert.match(html, /data-live-from=/, "a clock that ticks without a repaint");
  assert.match(html, /jl-live/, "the ticking clock span");
});

test("a starting turn also shows the active placeholder from submit", () => {
  const html = loadEmptyConsole(turnLive)({ status: "starting", startedAt: new Date().toISOString() });
  assert.match(html, /🧠 thinking…/);
});

test("held, queued and settled turns keep the honest waiting wording", () => {
  const empty = loadEmptyConsole(turnLive);
  for (const status of ["waiting", "queued", "waiting_for_approval", "done", "failed"]) {
    const html = empty({ status, startedAt: new Date().toISOString() });
    assert.match(html, /waiting for output…/, `${status} must not claim the model is thinking`);
    assert.doesNotMatch(html, /data-live-from/, `${status} gets no clock`);
  }
});
