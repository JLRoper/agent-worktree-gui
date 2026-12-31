// A ROW ANSWERED IN A REPLY OPENS THE TURN THAT ANSWERED (queue row 1748).
//
// The popup resolves a row press by `seq`, and in public/clarify-history.js `clarifyHistoryEntryFor` that seq is looked
// up in the row's ATTEMPTS before the item itself: "the popup draws ITEMS (one per question, with every attempt folded
// behind it), so the `seq` a stored row carries can belong to an attempt rather than to the item on top". So a replied
// row whose attempt still named the turn that ASKED landed on that turn, with the reply's own words nowhere on screen -
// measured on the gate's own seven-turn fixture: the item named t2, its attempt named t5, and the press opened t5.
//
// The read in lib/clarify-history.js (`withRecordedReply`) therefore re-points the ATTEMPTS too, as copies. These
// claims pin that, and the fact that the store's record is not rewritten by it:
//
//   1. THE ROW NAMES ONE TURN. A closed row carrying a reply record reads "replied", its item names the reply turn, and
//      every attempt it is drawn from names the same turn.
//   2. THE PRESS OPENS IT. The page's own lookup, run in a vm over the shipped public/clarify-history.js, resolves the
//      row's seq to the reply turn - the turn the row is about - not the turn that asked.
//   3. THE STORE KEEPS BOTH FACTS. The stored entry still names the turn that ASKED, and `reply.jobId` still names the
//      turn that answered: the projection is a drawing, not a history.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { ClarifyHistory } from "../lib/clarify-history.js";

await import("../public/core/link-search.js");
await import("../public/core/clarify-history.js");
await import("../public/core/clarify-answer-card.js");
await import("../public/core/clarify-cards.js");

const popupSource = readFileSync(new URL("../public/clarify-history.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const THREAD = "wt-agent-thread";
const ASKED_IN = "t5";
const ANSWERED_IN = "t2";
const ANSWER = "yes, push it once the docs pair lands";

/** The gate's own replied row: the store holds it CLOSED, and the panel recorded the reply turn that answered it. */
function repliedStore() {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-reply-turn-"));
  const file = path.join(dir, "clarify-history.json");
  const askedAt = new Date(Date.now() - 90 * 60_000).toISOString();
  const at = new Date(Date.now() - 80 * 60_000).toISOString();
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      seq: 56,
      entries: [
        {
          seq: 56,
          key: "clarify:t5:p5",
          requestId: "p5",
          jobId: ASKED_IN,
          thread: THREAD,
          agent: "the clarify gate's agent",
          tree: "wt-clarify",
          treePath: "wt-clarify",
          project: "demo",
          assistantId: "assistant-1",
          assistantName: "Assistant #1",
          question: "Was the tag pushed for the docs pair?",
          choices: ["push it", "leave it"],
          multiSelect: false,
          links: [],
          base: "",
          askedAt,
          deadline: null,
          timeoutSeconds: null,
          reasks: 0,
          status: "closed",
          answer: "",
          answeredBy: "",
          answeredAt: null,
          closedWhy: "closed unanswered",
          closedAt: at,
          reply: { jobId: ANSWERED_IN, thread: THREAD, at, text: ANSWER },
        },
      ],
    }),
    "utf8",
  );
  const store = new ClarifyHistory({ file });
  return { store, file, done: () => rmSync(dir, { recursive: true, force: true }) };
}

/** public/clarify-history.js run whole in a vm, with the popup's element and transport stubbed (its own test does this). */
function popup() {
  const noop = () => {};
  const ctx = vm.createContext({
    window: globalThis,
    document: { activeElement: null, addEventListener: noop, hidden: false },
    CSS: { escape: (s) => String(s) },
    esc: (s) => String(s ?? ""),
    clipText: (s, n) => String(s ?? "").slice(0, n),
    apiFetch: async () => ({ ok: false, status: 599, json: async () => ({}) }),
    setInterval: () => 0,
    clearInterval: noop,
    setTimeout: () => 0,
    clearTimeout: noop,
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
  return ctx;
}

// ---- 1. the row names one turn -------------------------------------------------------------------------
test("a closed row with a recorded reply is drawn from one turn: the one that answered", () => {
  const t = repliedStore();
  try {
    const [item] = t.store.items().items;
    assert.equal(item.state, "replied", "the store closed it and the panel recorded a reply, so the row says how the answer arrived");
    assert.equal(item.jobId, ANSWERED_IN, "the item opens the reply turn");
    assert.equal(item.reply?.jobId, ANSWERED_IN, "and carries the reply mark itself");
    assert.equal(item.attempts.length, 1);
    assert.equal(item.attempts[0].jobId, ANSWERED_IN, "the attempt the row's seq belongs to names the same turn, because the popup resolves the seq there first");
    assert.equal(item.attempts[0].reply?.jobId, ANSWERED_IN, "and its own record of the reply turn is still on the copy");
  } finally {
    t.done();
  }
});

// ---- 2. the press opens it ------------------------------------------------------------------------------
test("the popup's own lookup resolves the replied row's seq to the reply turn, not to the turn that asked", () => {
  const t = repliedStore();
  try {
    const [item] = t.store.items().items;
    const ctx = popup();
    vm.runInContext("clarifyHist.entries = []; clarifyHist.loaded = true;", ctx);
    // The row the popup holds is what the page read paints: the item, with its attempts folded inside it.
    ctx.__rows = [item];
    vm.runInContext("clarifyHist.entries = __rows;", ctx);
    const hit = ctx.clarifyHistoryEntryFor(56);
    assert.ok(hit, "the row's seq resolves to something");
    assert.equal(hit.jobId, ANSWERED_IN, `the press opens the turn the answer landed on (${ANSWERED_IN}), never the one that asked (${ASKED_IN})`);
    assert.equal(hit.key, "clarify:t5:p5", "and it is this row's record");
  } finally {
    t.done();
  }
});

// ---- 3. the store keeps both facts ----------------------------------------------------------------------
test("the projection is not a rewrite: the stored row still names the turn that asked and the reply names the one that answered", () => {
  const t = repliedStore();
  try {
    t.store.items();
    t.store.head();
    t.store.cards();
    const stored = t.store.find("clarify:t5:p5");
    assert.equal(stored.jobId, ASKED_IN, "the store's record of the asking turn is untouched");
    assert.equal(stored.reply?.jobId, ANSWERED_IN, "and so is its record of the reply turn");
    assert.equal(stored.attempts ?? null, null, "a stored entry has no attempts: the fold is the read's, not the record's");
  } finally {
    t.done();
  }
});
