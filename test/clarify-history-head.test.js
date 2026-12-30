// THE WARM HEAD: the light projection the header's count tick carries (routes/clarify-history.js `?head=`).
//
// The popup used to paint nothing until a page read landed, so opening it waited on GET /api/clarify/history?limit=50 -
// a read that carries every attempt of every row in full. The count tick now also carries the newest page as a LIGHT
// summary: the fields a row is drawn from and nothing that is a body. This file pins the projection, one claim each:
//
//   1. THE SHAPE. `?head=50` answers 50 rows, newest first, with the store's ITEM total beside them, and no row carries
//      `attempts`, `links` or `context` - the three fields that make a page heavy.
//   2. THE SIZE. The head is a small fraction of the page read and of the unbounded read: it is a first paint, not a
//      second copy of the store.
//   3. ONE REQUEST, BOTH READS. `?cards=1&head=50` carries the card lists the console draws AND the same 50 rows the
//      head read answers - the tick asks once.
//   4. THE CONSOLE'S READ DOES NOT GROW. `?cards=1` alone carries no `head` at all.
//   5. THE BOUND. `?head` with no number is the page the popup draws; a number above the ceiling is clamped, never
//      refused and never the whole store.
//   6. THE STATES AGREE. A row the head calls answered carries the page's answer, and one it calls open is in the
//      page's `open` list: the two reads are one derivation, only projected differently.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { CLARIFY_HEAD_DEFAULT, CLARIFY_HEAD_MAX, ClarifyHistory } from "../lib/clarify-history.js";
import { createClarifyHistoryRoutes } from "../routes/clarify-history.js";

const NOW = Date.UTC(2026, 11, 30, 5, 0);
const iso = (ms) => new Date(ms).toISOString();
const QUESTION =
  "the run is parked on this question and the reader has to choose a direction before it can go on, so the row carries the sentence the agent wrote and every label it offered";
const CHOICES = ["the turn that asked", "only the agent", "Finish: land it", "Ask: one more thing"];

/** A 400 row store: 380 answered, 17 closed, and 3 open with a turn parked on each - the shape a busy panel reaches. */
function seeded() {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-head-"));
  const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW });
  const open = new Set([400, 399, 398]);
  for (let i = 1; i <= 400; i += 1) {
    const key = `clarify:job-${i}:prompt-${i}`;
    store.ask({
      key,
      requestId: `prompt-${i}`,
      jobId: `job-${i}`,
      thread: `thread-${i}`,
      agent: `the clarify gate's agent ${i}`,
      tree: `wt-clarify-${i}`,
      assistantId: "assistant-3",
      assistantName: "Assistant #3",
      question: `Question ${i}: ${QUESTION}`,
      choices: CHOICES,
      askedAt: iso(NOW - (400 - i) * 60_000),
      base: "/worktrees/x", // the asking turn's tree: an absolute base, with no machine's drive in the fixture
    });
    if (open.has(i)) continue;
    if (i % 20 === 0) store.closed(key, { why: "timed out", at: iso(NOW - (400 - i) * 60_000 + 60_000) });
    else store.answered(key, { answer: CHOICES[i % CHOICES.length], at: iso(NOW - (400 - i) * 60_000 + 30_000) });
  }
  const parked = (i) => ({ id: `job-${i}`, status: "waiting", thread: `thread-${i}`, question: { key: `clarify:job-${i}:prompt-${i}` } });
  const jobs = {
    clarifyHistory: store,
    list: () => [],
    get: (id) => {
      const n = Number(String(id || "").replace(/^job-/, ""));
      return open.has(n) ? parked(n) : null;
    },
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
    sendReask: async () => ({ ok: false, error: "nothing is re-asked here" }),
  });
  const read = async (q) => {
    const before = answers.length;
    await route({ method: "GET", url: q }, {}, "/api/clarify/history", new URL(`http://127.0.0.1${q}`));
    assert.equal(answers.length, before + 1, `the route answered ${q}`);
    return answers[answers.length - 1];
  };
  return { dir, store, read, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const bytes = (out) => Buffer.byteLength(JSON.stringify(out.body), "utf8");
// ONE FIXTURE FOR THE FILE: every test here only reads it, and a 400 row store written once keeps the file quick.
const T = seeded();
test.after(() => T.done());
const seqs = (rows) => (Array.isArray(rows) ? rows.map((r) => Number(r.seq)) : []);

test("the head carries one page of summary rows and the store's own item total", async () => {
  const t = T;
    const head = await t.read("/api/clarify/history?head=50");
    assert.equal(head.status, 200, "the read answers");
    assert.equal(head.body.head.length, 50, "one page of rows");
    assert.equal(head.body.total, 400, "with the store's total beside it, never the page's own count");
    assert.deepEqual(seqs(head.body.head), Array.from({ length: 50 }, (_, i) => 400 - i), "newest first");

    for (const row of head.body.head) {
      assert.equal(Number.isFinite(Number(row.seq)), true, "every row keeps its id");
      assert.equal(typeof row.question, "string", "and the question it draws");
      assert.equal(Array.isArray(row.choices), true, "and the labels it offers");
      assert.equal(typeof row.askedAt, "string", "and when it was asked");
      assert.equal("attempts" in row, false, "no attempt bodies");
      assert.equal("links" in row, false, "no links");
      assert.equal("context" in row, false, "no resume context");
    }
    assert.equal(head.body.entries, undefined, "and never the store's entries array");
    assert.equal(head.body.items, undefined, "nor the page's items");

    // THE OPEN ROWS ARE STILL OPEN IN THE PROJECTION: the head and the page are one derivation.
    assert.deepEqual(seqs(head.body.head.slice(0, 3)), [400, 399, 398], "the three open rows are the newest");
    for (const row of head.body.head.slice(0, 3)) assert.equal(row.state, "open", `row ${row.seq} reads open`);
    // THE CARD LISTS ARE `cards=1`'S ANSWER, NOT THIS READ'S (queue row 1667): `?head` alone is the head, the item total
    // and the read's own stamp, and the test below proves the cards pass is not even made.
    assert.equal(head.body.open, undefined, "a head-only read carries no card list");
    assert.equal(head.body.outstanding, undefined, "nor the waiting count the cards read owns");
    assert.equal(typeof head.body.at, "string", "but it keeps a stamp of the read that answered it");
});

test("the head is a small fraction of the page read and of the unbounded read", async () => {
  const t = T;
    const head = await t.read("/api/clarify/history?head=50");
    const page = await t.read("/api/clarify/history?limit=50");
    const whole = await t.read("/api/clarify/history");
    const tick = await t.read("/api/clarify/history?cards=1");
    const withHead = await t.read("/api/clarify/history?cards=1&head=50");

    assert.equal(page.body.items.length, 50, "the page read still carries fifty items");
    assert.equal(whole.body.items.length, 400, "and the unbounded read the store");
    assert.ok(bytes(head) * 2 < bytes(page), `the head is under half the page: ${bytes(head)} against ${bytes(page)} bytes`);
    assert.ok(bytes(head) * 10 < bytes(whole), `and a tenth of the store: ${bytes(head)} against ${bytes(whole)} bytes`);
    // THE TICK'S ADDED COST, which is the number the row asks for: the same request with the head beside the cards.
    const delta = bytes(withHead) - bytes(tick);
    assert.ok(delta > 0, `the tick carries the head beside the cards: +${delta} bytes`);
    assert.ok(delta < bytes(page) / 2, `and under half the page the open used to wait for: ${delta} against ${bytes(page)} bytes`);
    assert.ok(bytes(withHead) < bytes(page), `the whole tick read is still smaller than that page: ${bytes(withHead)} against ${bytes(page)} bytes`);
    // A HEAD-ONLY READ IS NOW SMALLER THAN THE TICK, because it no longer pays for card lists it did not ask for
    // (queue row 1667): the tick is the cards PLUS the head, and the head-only read is the head alone.
    assert.ok(bytes(head) < bytes(withHead), `the head alone is under the tick that carries it: ${bytes(head)} against ${bytes(withHead)} bytes`);
});

test("one request carries both the card lists and the same head", async () => {
  const t = T;
    const head = await t.read("/api/clarify/history?head=50");
    const both = await t.read("/api/clarify/history?cards=1&head=50");
    assert.deepEqual(seqs(both.body.head), seqs(head.body.head), "the same fifty rows, from the one derivation");
    assert.equal(both.body.total, head.body.total, "and the same total");
    assert.equal(both.body.outstanding, 3, "the card lists ride along");
    assert.equal(both.body.open.length, 3, "the three answerable cards");
    assert.deepEqual(seqs(both.body.open), [400, 399, 398], "and they are the three open rows");
    assert.equal(Array.isArray(both.body.reasked), true, "with the store's re-ask records, as the console's read always had");
    assert.equal(typeof both.body.at, "string", "and the read's own stamp");
});

test("a head-only read is the head and the total, and the tick is ONE derivation", async () => {
  const t = T;
  // THE PROOF IS THE PASSES, NOT THE SHAPE (queue rows 1667 and 1675). A head-only read that still DERIVED the card
  // lists would have paid CPU the bytes no longer show, and the tick that carries both used to derive TWICE - once
  // for the cards, once for the head. `store.derivations` counts them, so this pins the number of passes each read
  // makes rather than guessing at one from a body.
  const passes = () => t.store.derivations;
  const head = await t.read("/api/clarify/history?head=50");
  for (const field of ["open", "unplaced", "reasked", "outstanding"]) {
    assert.equal(field in head.body, false, `a ?head read carries no \`${field}\``);
  }
  assert.equal(head.body.head.length, 50, "the head is what it asked for");
  assert.equal(head.body.total, 400, "with the store's total");
  assert.equal(typeof head.body.at, "string", "and the read's own stamp");

  const beforeTick = passes();
  const both = await t.read("/api/clarify/history?cards=1&head=50");
  assert.equal(passes() - beforeTick, 1, "the tick's own read derives ONCE, not once per half");
  assert.equal(both.body.open.length, 3, "and carries the cards it asked for");
  assert.equal(both.body.outstanding, 3, "with the waiting count");

  const beforeCards = passes();
  const cardsOnly = await t.read("/api/clarify/history?cards=1");
  assert.equal(passes() - beforeCards, 0, "the console's cards-only read keeps its narrow pass: only open groups collapse");
  assert.equal(cardsOnly.body.open.length, 3, "and still answers the cards");
  assert.equal("head" in cardsOnly.body, false, "without paying for a head it did not ask for");
});

test("the console's own read does not grow: ?cards=1 carries no head", async () => {
  const t = T;
    const tick = await t.read("/api/clarify/history?cards=1");
    assert.equal("head" in tick.body, false, "a read that did not ask for the head does not pay for it");
    assert.equal("total" in tick.body, false, "and carries no item total it did not ask for");
    assert.equal(tick.body.open.length, 3, "the card lists are what it always answered");
});

test("the head is bounded: no number is one page, a huge number is clamped", async () => {
  const t = T;
    const bare = await t.read("/api/clarify/history?head");
    assert.equal(bare.body.head.length, CLARIFY_HEAD_DEFAULT, "?head with no number is the page the popup draws");
    const huge = await t.read("/api/clarify/history?head=5000");
    assert.equal(huge.body.head.length, CLARIFY_HEAD_MAX, `a huge number is clamped to ${CLARIFY_HEAD_MAX}, not served as the store`);
    assert.equal(huge.body.total, 400, "the total is still the store's");
    const one = await t.read("/api/clarify/history?head=1");
    assert.equal(one.body.head.length, 1, "and a one row head is one row");
});

test("the head and the page agree about every row they share", async () => {
  const t = T;
    const head = await t.read("/api/clarify/history?head=50");
    const page = await t.read("/api/clarify/history?limit=50");
    const bySeq = new Map(page.body.items.map((it) => [Number(it.seq), it]));
    for (const row of head.body.head) {
      const item = bySeq.get(Number(row.seq));
      assert.ok(item, `row ${row.seq} is in the page too`);
      assert.equal(row.state, item.state, `row ${row.seq} reads the same state in both reads`);
      assert.equal(String(row.answer || ""), String(item.answer || ""), `and the same answer`);
      assert.equal(String(row.closedWhy || ""), String(item.closedWhy || ""), `and the same close`);
      assert.equal(Number(row.attemptCount), Number(item.attemptCount), `and the same attempt count`);
    }
});
