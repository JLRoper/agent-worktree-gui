// THE DELIVERABLE ROW the reader scans: its age, and the purple marker a clarify card puts on it.
//
// The page half is a classic script (`public/board/deliver-rows.js`), so it is loaded here the way the browser loads it:
// into a `node:vm` context whose globals are the page's own, with the REAL public/core/dom-format.js in the same
// context so the age is measured through `fmtAgo` rather than through a second spelling of it. The clock is fixed, so
// "2h ago" is an assertion and not a race.
//
// WHAT IS PINNED:
//
//   1. every row carries its age from its own `at`, in the existing helper's words, and the ABSOLUTE time rides on the
//      age's tooltip (the reader's half one: a short age that still answers "when exactly" on hover);
//   2. a row a clarify card presented draws the purple marker with the card's question and its ask time, and a row
//      without a card draws none - and the marker's press opens the CARD, never the file;
//   3. a card whose path had no deliverable creates the row (through the store), and that row then paints with its age
//      and its marker - the reader's real gap, end to end.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

process.env.HERMES_HOME = mkdtempSync(path.join(tmpdir(), "wtgui-deliver-age-home-"));
process.env.API_SERVER_KEY = "";
const { Deliverables } = await import("../lib/deliverables.js");

// THE CLOCK THE ROWS ARE MEASURED AGAINST. `Date` is the page's, so `fmtAgo(entry.at)` and every `toLocaleString`
// in a tooltip count from this instant. Static members a Date subclass inherits (`parse`, `UTC`) still work.
const NOW = Date.parse("2026-12-18T12:00:00.000Z");
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args) {
    if (!args.length) super(NOW);
    else super(...args);
  }
  static now() {
    return NOW;
  }
}

const ROWS_SRC = readFileSync(new URL("../public/board/deliver-rows.js", import.meta.url), "utf8");
const FORMAT_SRC = readFileSync(new URL("../public/core/dom-format.js", import.meta.url), "utf8");

// The page's own load: dom-format first (the age helper lives there), then the row surface. Every name the row file
// reaches for at load is a page global; `deliver` is the list's state object and stays mutable between cases.
function loadRows(t) {
  const ctx = {
    console,
    Date: FixedDate,
    document: { querySelectorAll: () => [], querySelector: () => null, getElementById: () => null },
    CSS: { escape: (s) => String(s) },
    // The page globals deliver-rows.js documents as back-edges, stubbed to what a row render actually touches.
    normPath: (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, ""),
    showBanner: () => {},
    closeDeliverPop: () => {},
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(FORMAT_SRC, ctx);
  vm.runInContext(ROWS_SRC, ctx);
  ctx.deliver = { entries: [], why: {}, opened: {}, active: 0, seenSeq: 0, filter: "", kindsOff: [] };
  t.after(() => {
    delete ctx.deliver;
  });
  return ctx;
}

const rowFor = (over = {}) => ({
  seq: 41,
  kind: "file",
  target: "/srv/worktrees/the-report-tree/docs/reports/handback.html",
  title: "The deliverables hand-back report",
  at: new Date(NOW - 2 * 60 * 60 * 1000 - 60 * 1000).toISOString(), // 2h and a minute
  project: "agent-worktree-gui",
  treePath: "/srv/worktrees/the-report-tree",
  branch: "20261217_2158_KEY-741984_deliverAgeClarify",
  jobId: "9f1e2d3c",
  task: "assistant-3#1218",
  thread: "wtgui-row-1218-the-card",
  turn: 1,
  agent: "Read row 1218",
  bytes: 48210,
  mtimeMs: 1797375392145,
  missingAt: null,
  ...over,
});

const ageOf = (html) => (html.match(/<span class="dl-age[^>]*>([^<]*)<\/span>/) || [])[1] || "";
const ageTag = (html) => (html.match(/<span class="dl-age[^>]*>/) || [])[0] || "";

// ---- 1. the age ----------------------------------------------------------------------------------------------------
test("every row carries a short age from its own `at`, and the absolute moment in the age's tooltip", (t) => {
  const ctx = loadRows(t);
  const twoHours = rowFor();
  const threeDays = rowFor({ seq: 42, at: new Date(NOW - 3 * 24 * 60 * 60 * 1000).toISOString(), target: "/srv/worktrees/x/docs/old.html" });

  const fresh = ctx.deliverRowHtml(twoHours);
  const old = ctx.deliverRowHtml(threeDays);
  assert.equal(ageOf(fresh), "2h ago", "a row delivered two hours ago reads 2h ago, in fmtAgo's own words");
  assert.equal(ageOf(old), "3d ago", "a row from three days ago reads 3d ago");
  assert.match(ageTag(fresh), /data-at="2026-12-18T09:59:00\.000Z"/, "the row keeps its own `at` for the page's age clock");
  assert.match(ageTag(fresh), /title="delivered .+ \(2026-12-18T09:59:00\.000Z\)"/, "the tooltip carries the absolute timestamp, local time and ISO");
  assert.match(ageTag(old), /title="delivered /, "and every row's age has one");

  // The age is a flex-none tail of the meta line, so a long agent/project/thread line cannot clip it (the reader's
  // report was made on a list where the meta line ran long; the number is what has to survive the ellipsis).
  assert.match(fresh, /<span class="dl-meta-line">/, "the meta text is the part that ellipsizes");
  assert.match(fresh, /<\/span><span class="dl-age"/, "and the age sits after it, outside the clipped span");
  assert.match(fresh, /just now|2h ago/, "the meta line still reads agent, project and the age, as it always did");
});

// ---- 2. the purple marker, and what its press opens ----------------------------------------------------------------
test("a row a clarify card presented draws the purple marker; one without a card draws none, and the press opens the card", (t) => {
  const ctx = loadRows(t);
  const plain = rowFor();
  const card = {
    seq: 12,
    key: "clarify:9f1e2d3c:prompt-1",
    askedAt: new Date(NOW - 26 * 60 * 60 * 1000).toISOString(),
    question: "Which of the two reports should I fold into the review?",
  };
  // A row the card created: its `at` IS the ask, which is the shape adoptClarify writes.
  const marked = rowFor({ seq: 43, at: card.askedAt, clarify: card });

  const plainHtml = ctx.deliverRowHtml(plain);
  const markedHtml = ctx.deliverRowHtml(marked);
  assert.doesNotMatch(plainHtml, /dl-clarify/, "a delivery nobody asked a question about has no clarify marker");
  assert.match(markedHtml, /class="dl-clarify"/, "a row the card presented has one");
  assert.match(markedHtml, /data-dl-clarify="43"/, "it names the row it belongs to");
  assert.match(markedHtml, /title="presented on a clarify card: Which of the two reports should I fold into the review\? - asked /, "its tooltip names the card's question");
  assert.match(markedHtml, /asked .+ \(2026-12-17T10:00:00\.000Z\)/, "and the time it asked, absolute and in ISO");
  assert.match(markedHtml, /click to open that card, not the file/, "and says what the press does");
  assert.equal(ageOf(markedHtml), "26h ago", "the marked row's age counts from the ask, which is when the reader saw it");
  assert.match(markedHtml, /title="presented /, "and its tooltip says presented, not delivered");

  // THE PRESS. `deliverOpenClarify` hands the STORED reference to the clarify history and opens no file: the file
  // opener is never reached, and an unmarked row has no card to open.
  ctx.deliver.entries = [plain, marked];
  const handed = [];
  let closed = 0;
  let openedFiles = 0;
  ctx.clarifyHistoryOpenCard = (ref) => {
    handed.push(ref);
    return Promise.resolve(true);
  };
  ctx.closeDeliverPop = () => {
    closed += 1;
  };
  ctx.deliverOpenTarget = () => {
    openedFiles += 1;
    return true;
  };
  assert.equal(ctx.deliverOpenClarify(43), true, "the marker's press reports that it acted");
  assert.equal(closed, 1, "the popover closes first, so the card it opens is not covered");
  assert.equal(openedFiles, 0, "and the file is NOT opened");
  assert.equal(handed.length, 1);
  assert.deepEqual({ ...handed[0] }, card, "the card's own key, seq, ask time and question are what travel - never a path or a title");
  assert.equal(ctx.deliverOpenClarify(41), false, "a row with no card cannot open one");
  assert.equal(handed.length, 1);

  // A page whose history module failed to load says so instead of pretending; no card is handed over.
  delete ctx.clarifyHistoryOpenCard;
  const said = [];
  ctx.showBanner = (line) => said.push(String(line));
  assert.equal(ctx.deliverOpenClarify(43), false);
  assert.match(said.join(" "), /cannot open a clarify card/, "the refusal is said on the page");
});

// ---- 3. a card that had no deliverable creates one, and it appears --------------------------------------------------
test("a card whose path had no deliverable creates one that then paints with its age and its marker", (t) => {
  const ctx = loadRows(t);
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-deliver-age-"));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* a Windows handle on the temp folder; the OS temp is throwaway */
    }
  });
  const tree = path.join(dir, "the-report-tree");
  mkdirSync(path.join(tree, "docs", "reports"), { recursive: true });
  writeFileSync(path.join(tree, "docs", "reports", "handback.html"), "<!doctype html><title>the hand-back report</title>\n");

  const store = new Deliverables({ file: path.join(dir, "deliverables.json"), log: () => {} });
  const askedAt = new Date(NOW - 3 * 24 * 60 * 60 * 1000).toISOString();
  const out = store.adoptClarify({
    key: "clarify:9f1e2d3c:prompt-1",
    seq: 12,
    askedAt,
    question: "Which of the two reports should I fold into the review?",
    links: [{ label: "the hand-back report", kind: "file", target: "docs/reports/handback.html", index: 0 }],
    base: tree,
    project: "agent-worktree-gui",
    treePath: tree,
    agent: "Read row 1218",
    thread: "wtgui-row-1218-the-card",
    jobId: "9f1e2d3c",
  });
  assert.equal(out.added, 1, "the card's file became a deliverable");
  assert.equal(out.saved, true);

  // What GET /api/deliverables answers: the list the popup paints.
  const listed = store.list().entries;
  assert.equal(listed.length, 1);
  const html = ctx.deliverRowHtml(listed[0]);
  assert.match(html, /<span class="dl-title">the hand-back report<\/span>/, "the row is named with the card's own label");
  assert.match(html, /docs\/reports\/handback\.html/, "and shows the file it points at");
  assert.equal(ageOf(html), "3d ago", "its age is the card's age, not the moment the panel read it");
  assert.match(html, /class="dl-clarify"/, "and it carries the purple marker");
  assert.match(html, new RegExp(`data-dl-clarify="${listed[0].seq}"`), "on its own seq");
});

test("closeDeliverPop clears rendered #dl-list DOM while keeping cached entries", (t) => {
  const ctx = loadRows(t);
  const listNode = { innerHTML: '<div class="dl-row">item</div>' };
  const btnNode = { setAttribute: () => {}, focus: () => {} };
  ctx.document.getElementById = (id) => (id === "btn-deliver" ? btnNode : null);
  ctx.clearInterval = () => {};
  ctx.deliver.entries = [rowFor()];
  ctx.deliver.open = true;
  ctx.deliver.el = { hidden: false, querySelector: (sel) => (sel === "#dl-list" ? listNode : null) };
  ctx.deliver.agesTimer = null;

  // Call the real closeDeliverPop from deliver-rows.js (remove the loadRows stub).
  vm.runInContext(ROWS_SRC.slice(ROWS_SRC.indexOf("function closeDeliverPop("), ROWS_SRC.indexOf("function toggleDeliverPop(")), ctx);
  ctx.closeDeliverPop();

  assert.equal(ctx.deliver.open, false);
  assert.equal(ctx.deliver.el.hidden, true);
  assert.equal(listNode.innerHTML, "", "closing clears rendered row DOM");
  assert.equal(ctx.deliver.entries.length, 1, "cached entries remain intact for instant repaint");
});
