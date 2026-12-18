// THE CLARIFY POPUP ASKS FOR A PAGE, AND A READ IN FLIGHT IS NOT AN EMPTY STORE (row 1248).
//
// MEASURED ON THIS PANEL BEFORE THE CHANGE: GET /api/clarify/history with NO limit answered 200 in 2.73 s and
// 3,526,158 bytes (3.5 MB); the same route with ?limit=50 answered in 0.44 s and 462 KB. The popup called it with no
// limit, so every open AND every 5 s tick paid the whole kept store before drawing a row - and while that read was in
// flight it printed "No clarify question has been asked on this panel yet" under a header badge that said one
// question was waiting.
//
// What this file pins, each as its own claim:
//
//   1. THE REQUEST IS BOUNDED. The popup's own read asks GET /api/clarify/history?limit=50 (the render cap), never the
//      route without a limit, and draws the returned page with the route's total: "showing 50 of 137", "show all 137".
//   2. A READ IN FLIGHT SAYS SO. The paint the fetch makes BEFORE its answer lands draws "reading the clarify
//      history", never the empty store's sentence, and the footer says "reading..." rather than "no questions yet".
//   3. EMPTY IS A COMPLETED READ. A read that answers with nothing prints the empty sentence; a read that FAILS says
//      it failed, keeps the rows it already had, and never prints the empty sentence.
//   4. A 400 ITEM STORE ANSWERS THE POPUP'S OWN CALL IN THE BOUNDED SHAPE: the shipped route, asked with the URL the
//      popup itself requests, returns 50 items with the store's total at a small fraction of the unbounded read's
//      bytes - and the card lists the console draws still come from the whole store, so a page truncates the LIST and
//      never the cards.
//   5. THE POLL KEEPS WHAT SHOW ALL LOADED. A 5 s tick reads one page and merges it with the older rows already held,
//      so a popup left open never pays the store's bytes again.
//
// WHAT IS SHIPPED CODE HERE. public/clarify-history.js is run whole in a vm, with the core modules it calls imported
// from public/core/ and only the popup's element and the transport stubbed; the route is the real
// routes/clarify-history.js over the real lib/clarify-history.js store in a throwaway folder. A change that makes the
// popup ask for the store again, or that lets a read in flight print the empty store's sentence, fails here.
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
await import("../public/core/clarify-answer-card.js");
await import("../public/core/clarify-cards.js");

const NOW = Date.UTC(2026, 11, 18, 6, 46);
const iso = (ms) => new Date(ms).toISOString();
const popupSource = readFileSync(new URL("../public/clarify-history.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

// ---- the popup's own read, over a stub element ----------------------------------------------------------------
// One row in the shape the route sends (an item: one per question, its id on the record).
const item = (n, over = {}) => ({
  seq: n,
  key: `clarify:job-${n}:prompt-${n}`,
  requestId: `prompt-${n}`,
  jobId: `job-${n}`,
  thread: `thread-${n}`,
  agent: "the clarify gate's agent",
  tree: "wt-clarify",
  assistantId: "assistant-3",
  assistantName: "Assistant #3",
  question: `Question ${n}: land it on the turn that asked, or only on the agent?`,
  choices: ["the turn that asked", "only the agent"],
  askedAt: iso(NOW - n * 60_000),
  state: "open",
  status: "open",
  answer: "",
  answeredAt: null,
  ...over,
});

/** An answer to one read: `count` items ending at `from` (newest first), with the route's total beside them. */
const page = (count, total, { from = count, ...over } = {}) => ({
  ok: true,
  body: {
    items: Array.from({ length: count }, (_, i) => item(from - i)),
    total,
    kept: 400,
    outstanding: 1,
    open: [],
    unplaced: [],
    reasked: [],
    fourDirections: null,
    cap: 400,
    ...over,
  },
});
const emptyPage = { ok: true, body: { items: [], total: 0, kept: 0, outstanding: 0, open: [], unplaced: [], reasked: [] } };

/** The popup element the paint reads, as a bag of nodes. `innerHTML` is a plain string here: the claims are about the
 *  markup the shipped renderer produces, not about a browser laying it out. */
function popNodes() {
  const node = (over = {}) => ({
    textContent: "",
    innerHTML: "",
    hidden: false,
    disabled: false,
    value: "",
    title: "",
    selectionStart: 0,
    setSelectionRange() {},
    focus() {},
    addEventListener() {},
    querySelector: () => null,
    ...over,
  });
  const nodes = { list: node(), foot: node(), more: node({ hidden: true }), count: node(), box: node(), clear: node({ disabled: true }), searchCount: node() };
  const pop = {
    querySelector: (sel) =>
      ({
        "#ch-list": nodes.list,
        "#ch-foot-text": nodes.foot,
        "#ch-more": nodes.more,
        "#ch-count": nodes.count,
        "#ch-shapes": null,
        "[data-ch-search]": nodes.box,
        "[data-ch-searchclear]": nodes.clear,
        "[data-ch-searchcount]": nodes.searchCount,
      })[sel] || null,
  };
  return { pop, ...nodes };
}

/**
 * The popup's shipped read and paint, run whole in a vm. `answers` is consumed one per request: `{ body }` answers 200
 * with that body, `{ status, body }` answers that status, and `{ fail }` throws instead (the transport dying, which is
 * what the reader's "the panel could not answer" sentence is for). The last answer repeats for any further request.
 */
function popupHarness(answers = []) {
  const dom = popNodes();
  const calls = [];
  let next = 0;
  const apiFetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    const step = answers[Math.min(next, answers.length - 1)];
    next += 1;
    if (!step) throw new Error(`the test supplied no answer for ${url}`);
    if (step.fail) throw step.fail;
    return { ok: step.status ? step.status < 400 : true, status: step.status || 200, json: async () => step.body };
  };
  const ctx = vm.createContext({
    // The core modules attach themselves to the realm's global object when there is no window; the popup reads them
    // through `window`, exactly as the page does.
    window: globalThis,
    document: { activeElement: null, addEventListener() {}, hidden: false },
    CSS: { escape: (s) => String(s) },
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]),
    clipText: (s, n) => String(s ?? "").slice(0, n),
    apiFetch,
    setInterval: () => 0,
    clearInterval: () => {},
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
  vm.runInContext(popupSource, ctx);
  // The shipped builder wants a real document; the paint only needs the nodes above, so the element is supplied here.
  ctx.clarifyHistoryPopEl = () => dom.pop;
  const state = (code) => vm.runInContext(code, ctx);
  const rows = () => (dom.list.innerHTML.match(/class="ch-row/g) || []).length;
  return { ctx, calls, state, rows, ...dom };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

// ---- 1. the request is bounded, and the page is drawn with the route's total -----------------------------------
test("the popup asks the route for one bounded page and draws it with the route's total", async () => {
  const h = popupHarness([page(50, 137)]);
  await h.ctx.clarifyHistoryFetch();

  assert.equal(h.calls.length, 1, "one open, one read");
  assert.equal(h.calls[0].url, "/api/clarify/history?limit=50", "the request names the page, never the kept store");
  assert.equal(new URL(h.calls[0].url, "http://127.0.0.1").searchParams.get("limit"), "50", "a numeric limit rides the request");
  assert.equal(h.state("clarifyHist.entries.length"), 50, "the returned page is what the popup holds, not the store");
  assert.equal(h.state("clarifyHist.total"), 137, "the route's own total is kept beside it");
  assert.equal(h.rows(), 50, "fifty rows are drawn");
  assert.equal(h.foot.textContent, "showing 50 of 137", "the footer says what is drawn of what exists");
  assert.equal(h.more.hidden, false, "and the rest is a press away");
  assert.equal(h.more.textContent, "show all 137", "named with the route's total");
  assert.equal(h.count.textContent, "137 questions", "the head names the store, not the page");

  // Show all is the ONE deliberate load: it asks the route for the total it just printed.
  h.calls.length = 0;
  h.ctx.clarifyHistoryShowAll();
  await tick();
  assert.equal(h.calls.length, 1, "the cap's press reads the rest");
  assert.equal(h.calls[0].url, "/api/clarify/history?limit=137", "and asks for the total the footer named");
});

// ---- 2 and 3. a read in flight is reading; a failed read says so; empty is a completed read ---------------------
test("the empty store's sentence is printed only by a completed read that is really empty", async () => {
  const h = popupHarness([page(2, 2), emptyPage]);

  // A FRESH POPUP, ITS FIRST READ IN FLIGHT. This is the paint the reader's screenshot caught: the badge said one
  // question was waiting while the list said no question had ever been asked.
  const flight = h.ctx.clarifyHistoryFetch();
  assert.equal(h.state("clarifyHist.error"), "", "nothing has failed yet");
  assert.doesNotMatch(h.list.innerHTML, /No clarify question has been asked on this panel yet/, "the empty sentence is not printed over a read in flight");
  assert.match(h.list.innerHTML, /reading the clarify history/, "the list says it is reading");
  assert.equal(h.count.textContent, "reading…", "the head says it is reading");
  assert.equal(h.foot.textContent, "reading…", "and the footer does not say 'no questions yet'");
  await flight;
  assert.doesNotMatch(h.list.innerHTML, /No clarify question has been asked/, "the answer was not empty, so the sentence is still absent");
  assert.equal(h.rows(), 2, "the two rows are drawn");

  // A COMPLETED READ WITH NOTHING IN IT is the only read that may say the store is empty.
  await h.ctx.clarifyHistoryFetch();
  assert.match(h.list.innerHTML, /No clarify question has been asked on this panel yet/, "a completed empty read says so");

  // A FAILED READ SAYS IT FAILED, and the rows it already had stay on screen.
  const drawn = popupHarness([page(2, 2), { fail: new Error("socket closed") }]);
  await drawn.ctx.clarifyHistoryFetch();
  assert.equal(drawn.rows(), 2, "two rows are on screen");
  await drawn.ctx.clarifyHistoryFetch();
  assert.match(drawn.list.innerHTML, /the panel could not answer: socket closed/, "the failure is named");
  assert.match(drawn.list.innerHTML, /try again/, "with the press that retries it");
  assert.equal(drawn.rows(), 2, "and the list the reader had is still there");
  assert.doesNotMatch(drawn.list.innerHTML, /No clarify question has been asked/, "a failed read is not an empty store");
  assert.equal(drawn.count.textContent, "2 questions", "the head keeps the last read's total");
  assert.doesNotMatch(drawn.foot.textContent, /no questions yet/, "and the footer does not borrow the empty store's words");
});

// ---- 4. a 400 item store answers the popup's own call in the bounded shape ------------------------------------
test("a 400 item store answers the popup's call with one page, not the whole store", async () => {
  // The URL the popup itself asks for, taken from its own shipped read.
  const popup = popupHarness([page(1, 1)]);
  await popup.ctx.clarifyHistoryFetch();
  const popupUrl = popup.calls[0].url;

  const dir = mkdtempSync(path.join(tmpdir(), "clarify-popup-read-"));
  try {
    const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json") });
    const OPEN_KEY = "clarify:job-open:prompt-open";
    const LONG =
      "the run is parked on this question and the reader has to choose a direction before it can go on, so the row carries the whole sentence the agent wrote and every label it offered";
    for (let i = 1; i <= 400; i += 1) {
      store.ask({
        key: i === 1 ? OPEN_KEY : `clarify:job-${i}:prompt-${i}`,
        requestId: i === 1 ? "prompt-open" : `prompt-${i}`,
        jobId: i === 1 ? "job-open" : `job-${i}`,
        thread: `thread-${i}`,
        agent: "the clarify gate's agent",
        tree: "wt-clarify",
        assistantId: "assistant-3",
        assistantName: "Assistant #3",
        question: `Question ${i}: ${LONG}`,
        choices: ["the turn that asked", "only the agent", "Finish: land it", "Ask: one more thing"],
        askedAt: iso(NOW + i * 1000),
      });
    }
    assert.equal(store.count(), 400, "the store really holds 400 rows");

    // The turn the OLDEST row came from is still parked on it, so that card is open and the console must keep it even
    // though the page stops at 50 rows.
    const jobs = {
      clarifyHistory: store,
      list: () => [],
      get: (id) => (String(id) === "job-open" ? { id: "job-open", status: "waiting", thread: "thread-1", question: { key: OPEN_KEY } } : null),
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
      now: () => NOW + 10 * 60_000,
      sendReask: async () => ({ ok: false, error: "nothing is re-asked here" }),
    });
    const read = async (pathAndQuery) => {
      const before = answers.length;
      await route({ method: "GET", url: pathAndQuery }, {}, "/api/clarify/history", new URL(`http://127.0.0.1${pathAndQuery}`));
      assert.equal(answers.length, before + 1, `the route answered ${pathAndQuery}`);
      return answers[answers.length - 1];
    };

    const full = await read("/api/clarify/history");
    const bounded = await read(popupUrl);
    const cards = await read("/api/clarify/history?cards=1");
    const bytes = (out) => Buffer.byteLength(JSON.stringify(out.body), "utf8");

    assert.equal(full.body.items.length, 400, "the unbounded read still carries the whole store");
    assert.equal(bounded.body.items.length, 50, "the popup's call carries one page");
    assert.equal(bounded.body.total, 400, "with the store's own total beside it");
    assert.ok(bytes(bounded) * 4 < bytes(full), `the page is a small fraction of the store: ${bytes(bounded)} bytes against ${bytes(full)}`);
    assert.ok(bytes(bounded) < 400_000, `and it stays page sized: ${bytes(bounded)} bytes`);

    // THE LEFTOVERS RIDE THE CONSOLE'S OWN READ, never inside the page: one object per old row is the whole store again
    // by the back door (measured 910 KB against 97 KB when they were carried).
    assert.equal(bounded.body.unplaced, undefined, "a paged read does not ship the leftovers");
    assert.equal(cards.body.unplaced.length, 399, "the console's own read carries every one of them");

    // A PAGE TRUNCATES THE LIST, NEVER THE CARDS: the open card is the OLDEST row, outside the page, and the popup's
    // own read still lists it for the console.
    assert.equal(bounded.body.open.length, 1, "the open card is still listed");
    assert.equal(bounded.body.open[0].key, OPEN_KEY, "and it is the one whose turn is parked");
    assert.equal(bounded.body.open.length, full.body.open.length, "the page and the store agree about the cards");
    assert.equal(bounded.body.outstanding, full.body.outstanding, "and about how many are waiting");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 5. the poll keeps what Show all loaded -------------------------------------------------------------------
test("the 5 s tick reads one page and keeps the older rows the reader loaded", async () => {
  const h = popupHarness([page(50, 137, { from: 137 }), page(137, 137), page(50, 137, { from: 137 })]);
  await h.ctx.clarifyHistoryFetch();
  assert.equal(h.state("clarifyHist.entries.length"), 50, "an open reads one page");

  h.ctx.clarifyHistoryShowAll();
  await tick();
  assert.equal(h.state("clarifyHist.entries.length"), 137, "Show all loaded the whole history");
  assert.equal(h.rows(), 137, "and every row is drawn");

  h.calls.length = 0;
  await h.ctx.clarifyHistoryFetch({ recent: true });
  assert.equal(h.calls[0].url, "/api/clarify/history?limit=50", "the tick reads one page, never the store it loaded");
  assert.equal(h.state("clarifyHist.entries.length"), 137, "and the older rows the reader loaded stay drawn");
  assert.equal(h.rows(), 137, "with no row dropped from the list");
});

// ---- the page size is the popup's own number, said once ------------------------------------------------------
test("the page the popup asks for is the render cap it draws, not a second constant", () => {
  const h = popupHarness([page(1, 1)]);
  assert.equal(h.state("chPageSize()"), globalThis.wtClarifyHistory.RENDER_CAP, "one page is the one number the list is capped by");
});
