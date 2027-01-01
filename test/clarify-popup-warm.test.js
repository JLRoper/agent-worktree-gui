// THE POPUP'S WARM PAINT, ITS INCLUDE PRESS, AND A ROW THAT CAME BACK (queue row 1675).
//
// public/clarify-history.js run WHOLE in a vm, against the real store and the real route, with only the popup's element
// and the transport stubbed - the same harness shape tools/verify-clarify-head.mjs uses, so the code under test is the
// shipped file and not a re-implementation of it. Three claims:
//
//   1. A WARM PAINT THAT IS OLD SAYS SO. The open paints from the head the count tick already holds; past
//      CH_WARM_TTL_MS the list carries "painted from a warm read 60s old - refreshing" until a read lands, and a
//      fresh head paints without that line. A popup that showed an old read silently would be claiming freshness it
//      does not have.
//   2. THE INCLUDE PRESS INSERTS WHAT WAS COUNTED, WITHOUT MOVING THE VIEW. A question asked while the popup is open
//      is counted, not inserted; pressing the `N new - include` control puts it in its place, clears the count, and
//      moves the scroll by exactly the height the insert added ABOVE the reader's line - so the row they were reading
//      stays under their eyes.
//   3. A ROW THAT REAPPEARS IN THE HEAD IS THE HEAD'S COPY. A held row edited or reopened elsewhere comes back at the
//      top of the read; the stale copy loaded under it is dropped, so the question is drawn once, with the new words.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { ClarifyHistory } from "../lib/clarify-history.js";
import { createClarifyHistoryRoutes } from "../routes/clarify-history.js";

await import("../public/core/link-search.js");
await import("../public/core/clarify-history.js");
await import("../public/core/clarify-frozen.js");
await import("../public/core/clarify-cards.js");
await import("../public/core/clarify-answer-card.js");

const NOW = Date.now() - 60_000;
const iso = (ms) => new Date(ms).toISOString();
const QUESTION = "a question with enough words in it that a row reads like the row a reader sees on the board";
const CHOICES = ["the turn that asked", "only the agent", "Finish: land it", "Ask: one more thing"];
const PAGE = 50;

function fixture(rows = 60) {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-warm-"));
  const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW });
  for (let i = 1; i <= rows; i += 1) {
    const key = `clarify:job-${i}:prompt-${i}`;
    store.ask({
      key,
      requestId: `prompt-${i}`,
      jobId: `job-${i}`,
      thread: `thread-${i}`,
      agent: `the clarify gate's agent ${i}`,
      question: `Question ${i}: ${QUESTION}`,
      choices: CHOICES,
      askedAt: iso(NOW - (rows - i) * 60_000),
      base: "/worktrees/x",
    });
    store.answered(key, { answer: CHOICES[i % CHOICES.length], at: iso(NOW - (rows - i) * 60_000 + 30_000) });
  }
  const jobs = {
    clarifyHistory: store,
    list: () => [],
    get: () => null,
    busyFor: () => ({ held: false }),
    onLog: () => {},
  };
  const answers = [];
  const route = createClarifyHistoryRoutes({
    jobs,
    sendJson: (res, status, body) => answers.push({ status, body }),
    readBody: async () => ({}),
    authorised: () => true,
    config: {},
    now: () => NOW,
    sendReask: async () => ({ ok: false }),
  });
  const read = async (url) => {
    const before = answers.length;
    await route({ method: "GET", url }, {}, "/api/clarify/history", new URL(`http://127.0.0.1${url}`));
    const out = answers[answers.length - 1];
    assert.equal(answers.length, before + 1, `the route answered nothing for ${url}`);
    return { ok: out.status < 400, status: out.status, json: async () => JSON.parse(JSON.stringify(out.body)) };
  };
  return { dir, store, read, close: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A list node that builds its rows from the markup the paint wrote, with 50 px geometry - the anchor's own maths. */
function listNode() {
  let rows = [];
  const node = {
    scrollTop: 0,
    _rows: () => rows,
    get innerHTML() {
      return node._html || "";
    },
    set innerHTML(value) {
      node._html = String(value);
      // ONE NODE PER ROW. A closed row draws a re-ask button that also carries data-seq, so the parse is anchored on
      // the row's own class attribute: a phantom node from a button would move every offset below it.
      rows = [...String(value).matchAll(/class="ch-row[^"]*" data-seq="(\d+)"/g)].map((m, i) => ({
        dataset: { seq: m[1] },
        offsetTop: i * 50,
        offsetHeight: 50,
      }));
    },
    querySelectorAll: (sel) => (sel === ".ch-row" ? rows : []),
    querySelector: (sel) => {
      const m = /\.ch-row\[data-seq="(\d+)"\]/.exec(String(sel));
      return m ? rows.find((r) => r.dataset.seq === m[1]) || null : null;
    },
    addEventListener() {},
  };
  return node;
}

function popup(panel) {
  const node = (over = {}) => ({
    textContent: "",
    hidden: false,
    disabled: false,
    value: "",
    title: "",
    selectionStart: 0,
    setSelectionRange() {},
    focus() {},
    addEventListener() {},
    setAttribute() {},
    classList: { add() {}, remove() {}, toggle() {} },
    querySelector: () => null,
    ...over,
  });
  const nodes = {
    list: listNode(),
    foot: node(),
    more: node({ hidden: true }),
    count: node(),
    fresh: node({ hidden: true }),
    box: node(),
    clear: node({ disabled: true }),
    searchCount: node(),
    btn: node(),
  };
  const pop = {
    hidden: true,
    innerHTML: "",
    focus() {},
    addEventListener() {},
    setAttribute() {},
    classList: { add() {}, remove() {}, toggle() {} },
    querySelector: (sel) =>
      ({
        "#ch-list": nodes.list,
        "#ch-foot-text": nodes.foot,
        "#ch-more": nodes.more,
        "#ch-count": nodes.count,
        "[data-ch-new]": nodes.fresh,
        "#ch-shapes": null,
        "[data-ch-search]": nodes.box,
        "[data-ch-searchclear]": nodes.clear,
        "[data-ch-searchcount]": nodes.searchCount,
      })[sel] || null,
  };
  const calls = [];
  const ctx = vm.createContext({
    window: globalThis,
    document: {
      activeElement: null,
      hidden: false,
      addEventListener() {},
      getElementById: (id) => (id === "btn-clarify" ? nodes.btn : null),
      body: { append() {} },
      createElement: () => pop,
    },
    CSS: { escape: (s) => String(s) },
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]),
    clipText: (s, n) => String(s ?? "").slice(0, n),
    apiFetch: async (url) => {
      calls.push(String(url));
      return panel.read(String(url));
    },
    answerRunQuestion: async (id, answer) => ({ ok: true, answer, id }),
    setInterval: () => 0,
    clearInterval: () => {},
    clearTimeout: () => {},
    setTimeout: () => 0,
    console,
    Date,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Promise,
    Math,
    RegExp,
    encodeURIComponent,
  });
  vm.runInContext(readFileSync(new URL("../public/clarify-history.js", import.meta.url), "utf8"), ctx);
  ctx.clarifyHistoryPopEl = () => pop;
  ctx.clarifyHistPlace = () => {};
  // THE MODEL IS A LEXICAL BINDING, not a window property: the page's top-level `const clarifyHist` is readable from
  // an evaluation in the same context and from nowhere else (tools/verify-clarify-head.mjs reads it the same way).
  const stateOf = (code) => vm.runInContext(code, ctx);
  const hist = {
    get warm() {
      return stateOf("clarifyHist.warm");
    },
    get warmNote() {
      return stateOf("clarifyHist.warmNote");
    },
    get newSince() {
      return stateOf("clarifyHist.newSince");
    },
    get total() {
      return stateOf("clarifyHist.total");
    },
    get limit() {
      return stateOf("clarifyHist.limit");
    },
    set limit(n) {
      ctx.clarifyHistLimit = Number(n);
      stateOf(`clarifyHist.limit = ${Number(n)}`);
    },
  };
  return { ctx, nodes, calls, hist, stateOf };
}

// The page's own reads resolve through the real route; a few real macrotasks let the fetch chain paint.
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0));
};

const rowsDrawn = (nodes) => (String(nodes.list.innerHTML).match(/class="ch-row/g) || []).length;
// ONE SEQ PER ROW: a closed row also draws a re-ask BUTTON carrying the same data-seq, so the parse is anchored on
// the row's own class attribute rather than on any data-seq in the markup.
const seqsDrawn = (nodes) => [...String(nodes.list.innerHTML).matchAll(/class="ch-row[^"]*" data-seq="(\d+)"/g)].map((m) => Number(m[1]));

test("an old warm paint says its age; a fresh one does not", async () => {
  const panel = fixture();
  try {
    const h = popup(panel);
    await h.ctx.clarifyHistoryRefreshCount(); // the tick that warms the head
    assert.equal(h.hist.warm.head.length, PAGE, "the tick warmed one page");

    // A WARM HEAD READ A MINUTE AGO: past the TTL, and the open must say so rather than let it pass as current.
    h.hist.warm.at = Date.now() - 45_000;
    h.ctx.clarifyHistoryOpen();
    const old = String(h.nodes.list.innerHTML);
    assert.match(old, /data-ch-warm/, "the list carries the warm-age line");
    assert.match(old, /painted from a warm read 45s old - refreshing/, "with its own age in words");
    assert.equal(rowsDrawn(h.nodes), PAGE, "and the warm rows are still painted under it: a paint, not a blank");
    assert.equal(h.hist.warmNote.includes("45s"), true);
  } finally {
    panel.close();
  }
});

test("a fresh warm paint is painted silently, and a landed read clears an old paint's line", async () => {
  const panel = fixture();
  try {
    const h = popup(panel);
    await h.ctx.clarifyHistoryRefreshCount();
    h.ctx.clarifyHistoryOpen();
    assert.equal(h.nodes.list.innerHTML.includes("data-ch-warm"), false, "a current head claims nothing about age");
    assert.equal(h.hist.warmNote, "");

    // THE OLD PAINT, THEN THE PAGE READ IT STARTS LANDS: the line goes with the paint it described.
    h.ctx.clarifyHistoryClose();
    assert.equal(h.nodes.list.innerHTML, "", "closing clears rendered row DOM while keeping cached data");
    assert.ok(h.hist.warm.head.length > 0, "cached warm head survives close");
    h.hist.warm.at = Date.now() - 45_000;
    h.ctx.clarifyHistoryOpen();
    assert.match(String(h.nodes.list.innerHTML), /data-ch-warm/);
    await settle(); // the open's own page read
    assert.equal(h.hist.warmNote, "", "the landed read cleared the warm-age line");
  } finally {
    panel.close();
  }
});

test("the include press inserts what was counted and holds the reader's place", async () => {
  const panel = fixture();
  try {
    const h = popup(panel);
    await h.ctx.clarifyHistoryRefreshCount();
    h.ctx.clarifyHistoryOpen();
    await settle();
    const before = rowsDrawn(h.nodes);
    const seqs = seqsDrawn(h.nodes);
    assert.ok(before >= PAGE, `the open drew its page: ${before}`);

    // THE READER IS SCROLLED DOWN: the third row is the one under their eyes.
    h.nodes.list.scrollTop = 120;

    // A QUESTION ASKED WHILE THE POPUP IS OPEN.
    panel.store.ask({
      key: "clarify:job-999:prompt-999",
      requestId: "prompt-999",
      jobId: "job-999",
      thread: "thread-999",
      agent: "the clarify gate's agent 999",
      question: "Question 999: asked while the reader was reading",
      choices: CHOICES,
      askedAt: iso(NOW + 120_000),
    });
    const newSeq = panel.store.list().entries[0].seq;
    assert.ok(newSeq > 60, `the store minted a new seq: ${newSeq}`);
    await h.ctx.clarifyHistoryRefreshCount();
    assert.equal(h.hist.newSince, 1, "the arrival is counted");
    assert.equal(h.nodes.fresh.hidden, false, "the include control is drawn");
    assert.equal(h.nodes.fresh.textContent, "1 new - include", "with the count and the press in one label");
    assert.equal(seqsDrawn(h.nodes).includes(newSeq), false, "and it is NOT a row: the list is frozen");
    assert.equal(rowsDrawn(h.nodes), before, "nothing moved");

    // THE PRESS.
    assert.equal(h.ctx.clarifyHistoryIncludeNew(), true, "the control's own function ran");
    const after = seqsDrawn(h.nodes);
    assert.equal(after[0], newSeq, "the counted card is the first row, where its seq belongs");
    assert.equal(rowsDrawn(h.nodes), before, "the DRAW stays one page; the row it pushes off the tail is the oldest");
    assert.equal(h.hist.newSince, 0, "and the count is spent");
    assert.equal(h.nodes.fresh.hidden, true, "so the control is gone");
    // The page is capped at RENDER_CAP, so including a row at the top pushes the OLDEST drawn row off the tail - but
    // nothing that is still drawn has moved relative to anything else.
    assert.deepEqual(after.filter((seq) => seq !== newSeq), seqs.filter((seq) => after.includes(seq)), "every row still drawn kept its place and its order");
    assert.equal(h.nodes.list.scrollTop, 170, "the scroll moved by the 50 px the insert added above it (120 + 50)");
  } finally {
    panel.close();
  }
});

test("a row that reappears in the head replaces the stale copy the list loaded under it", async () => {
  const panel = fixture();
  try {
    const h = popup(panel);
    await h.ctx.clarifyHistoryRefreshCount();
    h.ctx.clarifyHistoryOpen();
    await settle();
    // SHOW ALL, so the popup holds the older rows as well as its page.
    h.hist.limit = h.hist.total;
    await h.ctx.clarifyHistoryFetch();
    const held = seqsDrawn(h.nodes);
    assert.ok(held.length > PAGE, `the whole store is loaded: ${held.length} rows`);
    const oldSeq = held[held.length - 1];

    // THE OLDEST QUESTION IS REOPENED ELSEWHERE: a new ask, a new seq at the top of the head, the same stored key.
    const key = `clarify:job-${oldSeq}:prompt-${oldSeq}`;
    panel.store.ask({
      key,
      requestId: `prompt-${oldSeq}`,
      jobId: `job-${oldSeq}`,
      thread: `thread-${oldSeq}`,
      agent: `the clarify gate's agent ${oldSeq}`,
      question: `Question ${oldSeq}: asked again with different words`,
      choices: CHOICES,
      askedAt: iso(NOW + 240_000),
    });
    const newSeq = panel.store.list().entries[0].seq;
    assert.ok(newSeq > 60, `the store minted a new seq: ${newSeq}`);
    await h.ctx.clarifyHistoryRefreshCount();
    assert.equal(h.hist.newSince, 0, "it is NOT counted as a new card: it is the question already on screen");
    // THE ROW IS REFRESHED WHERE IT STANDS: the same question, back under a new seq and new words, is ONE row, and
    // the list does not move - it is the held row, wearing what the store now says.
    const head = seqsDrawn(h.nodes);
    assert.equal(head.filter((seq) => seq === oldSeq).length, 0, "the old seq is gone from the list");
    assert.equal(head.filter((seq) => seq === newSeq).length, 1, "the row carries the new attempt");
    assert.equal(new Set(head).size, head.length, "no question is drawn twice");
    assert.equal(String(h.nodes.list.innerHTML).includes("asked again with different words"), true, "with the words the store now holds");
    // The list draws newest-first by the store's own seq, so the refreshed row is drawn where its NEW attempt belongs;
    // what matters for this row is that it is ONE question, not an old copy beside a new one.
    assert.equal(head[0], newSeq, "and it is drawn where its new seq belongs");
    assert.deepEqual(
      head.slice().sort((a, b) => a - b),
      held.map((seq) => (seq === oldSeq ? newSeq : seq)).sort((a, b) => a - b),
      "the same questions are drawn: one row, the new attempt, nothing added or lost",
    );

    // THE UNFROZEN PATH: a held row whose question reappears in the page is the PAGE'S copy, never a second row.
    const merged = h.ctx.chMergeOlder(
      [
        { seq: 70, group: "g-new", key: "clarify:job-1:prompt-1", question: "new words" },
        { seq: 65, group: "g-other", key: "clarify:job-2:prompt-2", question: "another" },
      ],
      [
        { seq: 70, group: "g-new", key: "clarify:job-1:prompt-1", question: "new words" },
        { seq: 40, group: "g-old", key: "clarify:job-1:prompt-1", question: "old words" },
        { seq: 30, group: "g-keep", key: "clarify:job-3:prompt-3", question: "kept" },
      ],
    );
    // (spread into a HOST array first: an array built inside the vm has the vm realm's prototype, which deepEqual refuses)
    assert.deepEqual([...merged].map((r) => r.seq), [70, 65, 30], "the stale copy of the row that came back is dropped, the rest kept");
  } finally {
    panel.close();
  }
});
