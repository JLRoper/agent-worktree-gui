// WHAT A CARD SPENT STAYS WITH THE CARD, AFTER ITS SESSIONS ARE GONE (queue row 1331).
//
// A task card's dollar total used to be computed at paint time and never stored: queueTaskTally summed the live
// `stats.cost_usd` of the card's threads and drew nothing where no session was priced. Cleaning up or detaching the
// sessions behind a card therefore erased its spend for ever, and the reader watched three settled cards read no chip
// at all.
//
// THE IDENTITY THAT IS RIGHT UNDER DETACH, REATTACH AND PRUNE is the one these three cases pin: the card total is the
// recorded spend of every finished session on the card PLUS the live cost of each thread's CURRENT session, counted
// once. It is keyed by SESSION ID, never by thread, because one thread hosts several sessions over its life: adding a
// thread's recorded figure back while its session row still exists double counts it, and taking a max loses the older
// session when a thread is reused. So the recorded store is written per session (lib/jobs.js), served on the row
// beside the queue (lib/assistant/queue-ops.js), and spent here.
//
// EACH CASE FAILS ON THE TREE BEFORE THE FIX, which is what makes them a proof rather than a description: with no
// record to read, the detached card draws no chip at all (case 1), the reattached card reads only the live half (case
// 2), and the pruned card reads only the live half too - which is nothing (case 3).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { queueCardsSource, sliceBetween, sliceRegions } from "../tools/panel-testkit.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
// The stats row lives in public/board/stats-row.js since the app.js split's rank 4 second block (row 1361);
// the dollar formatter the card draws with moved there with it.
const statsRow = read("../public/board/stats-row.js");
const cards = queueCardsSource();
const region = sliceRegions(cards, "the queue sub-tab");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
// The page's own dollar formatter, sliced out of public/board/stats-row.js, so this file cannot drift from the card on "$1.00".
const fmtUsd = new Function(`${sliceBetween(statsRow, "function fmtUsd(usd) {", "// What this session has spent", "public/board/stats-row.js")}; return fmtUsd;`)();

const build = (settings = { taskPriceLimitUsd: 10 }) => {
  const state = { settings: { ...settings } };
  const api = new Function(
    "esc",
    "fmtUsd",
    "assistantIds",
    "sessionById",
    "assistantThreadName",
    "state",
    `${region}
return { taskCardHtml, queueTaskTally, queueSessionCostHtml };`,
  )(esc, fmtUsd, () => ["assistant-3"], (id) => ({ id, name: `Assistant ${id}` }), (t) => t, state);
  const full = (row, jobs = new Map(), own = "assistant-3") => api.taskCardHtml(row, "full", { own, jobs });
  return { ...api, state, full };
};

// One session's job record as GET /api/jobs serves it: the thread it ran on, the SESSION that thread was on, and the
// figure that session's own store row carries. `cost: null` is the pruned-session shape - the row is gone, so the job
// has counters and no priced figure at all.
const sessionJob = ({ id = "45bf7e2b", thread, sessionId = null, cost = null, estimated = true }) => ({
  id,
  thread,
  sessionId: sessionId || thread,
  status: "done",
  startedAt: "2026-12-19T04:02:11.000Z",
  endedAt: "2026-12-19T04:02:30.604Z",
  durationMs: 19604,
  tokens: { total: 383855, input: 381871, output: 1984 },
  stats:
    cost === null
      ? { input_tokens: 1200, output_tokens: 90 }
      : {
          input_tokens: 96400516,
          output_tokens: 1122355,
          cache_read_tokens: 254675328,
          cost_usd: cost,
          cost_estimated: estimated,
          cost_basis: "record",
        },
});

const task = (over = {}) => ({ id: 1331, title: "a card's dollar total survives its sessions", state: "running", files: [], ...over });
const rowOf = (markup, cls) => {
  const at = markup.search(new RegExp(`class="${cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: |")`));
  if (at < 0) return "";
  const open = markup.indexOf(">", at);
  const close = markup.indexOf("</", open);
  return markup.slice(open + 1, close);
};
const titleOf = (element) => (element.match(/title="([^"]*)"/) || [])[1] || "";

test("detaching a card's thread keeps its spend: the recorded session draws the same number", () => {
  const { queueTaskTally, full } = build();
  const jobs = new Map([["wtgui-read-1331", sessionJob({ thread: "wtgui-read-1331", cost: 9.175828 })]]);
  const spend = [{ thread: "wtgui-read-1331", sessionId: "wtgui-read-1331", usd: 9.175828, estimated: true }];
  // Attached first: the chip reads the live figure, which is the number the reader has been looking at.
  const attached = task({ threads: ["wtgui-read-1331"], sessionSpend: spend });
  assert.equal(rowOf(queueTaskTally(attached, "assistant-3", jobs, attached.threads), "as-task-tally"), "~$9.18 so far");
  // ...then the thread is detached: it is not in `threads` any more, and the only thing left of its session is the
  // record the queue read serves on the row.
  const detached = task({ threads: [], sessionSpend: spend });
  const div = queueTaskTally(detached, "assistant-3", jobs, detached.threads);
  assert.equal(rowOf(div, "as-task-tally"), "~$9.18 so far", "the chip reads the same number detached as attached");
  assert.match(div, /data-as-qtally-sessions="1"/, "the session is still counted, once");
  assert.match(titleOf(div), /1 session no longer attached to the card/, "the hover says the figure is a record of a session the card no longer carries");
  // ...and it is drawn on the card, not merely returned by the function.
  assert.match(full(detached, jobs), /class="as-task-tally is-/);
});

test("reattaching a session does not double it: the record is not added on top of the live figure", () => {
  const { queueTaskTally } = build();
  // A thread hosts several sessions. `s1-old` settled at $0.35 and the thread was reused for `s2-current`, whose live
  // record is $0.65 - and the settle wrote a record for that one too, because it is the session the thread is on.
  // The card is attached to the thread, so the total is $0.35 (the session the thread moved past) plus $0.65 (the one
  // it is on, counted once). $0.65 loses `s1-old`; $1.65 counts `s2-current` twice.
  const jobs = new Map([["wtgui-reused", sessionJob({ id: "j2", thread: "wtgui-reused", sessionId: "s2-current", cost: 0.65, estimated: false })]]);
  const row = task({
    threads: ["wtgui-reused"],
    sessionSpend: [
      { thread: "wtgui-reused", sessionId: "s1-old", usd: 0.35, estimated: false },
      { thread: "wtgui-reused", sessionId: "s2-current", usd: 0.65, estimated: false },
    ],
  });
  const div = queueTaskTally(row, "assistant-3", jobs, row.threads);
  assert.equal(rowOf(div, "as-task-tally"), "$1.00 so far", "$0.35 for the finished session plus $0.65 live, counted once");
  assert.match(div, /data-as-qtally-sessions="2"/, "two sessions, once each");
  assert.doesNotMatch(div, /1\.65/, "the current session's own record is not added on top of its live figure");
  assert.match(titleOf(div), /\$0\.35 of it is recorded on 1 session no longer attached/, "the hover names the half that is a record");
  // The band reads the same sum the chip prints, so the figure and its colour cannot disagree.
  const bandSum = (div.match(/data-as-qtally-state="([a-z]+)"/) || [])[1];
  assert.equal(bandSum, "under", "$1.00 is under half of the default $10 limit");
});

test("a pruned session row still draws the card's recorded total, read back from the store on disk", async () => {
  const { queueTaskTally } = build();
  const spend = await import("../lib/session-usage.js");
  assert.equal(typeof spend.SessionSpendStore, "function", "lib/session-usage.js carries the recorded-spend store");
  assert.equal(spend.SESSION_SPEND_FILE, "session-spend.json", "the store's file is named beside the queue");
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-qspend-"));
  const file = path.join(dir, spend.SESSION_SPEND_FILE);
  const writer = new spend.SessionSpendStore({ file, flushMs: 0 });
  writer.record({ assistant: "assistant-3", cardId: 1331, thread: "wtgui-read-1331", sessionId: "wtgui-read-1331", usd: 2.5, estimated: true });
  writer.flush();
  // THE STORE'S OWN SHAPE: one object keyed by session id, and the card named with its assistant because a queue row
  // id is per assistant.
  const onDisk = JSON.parse(readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(onDisk), ["wtgui-read-1331"], "keyed by SESSION id, not by thread");
  const entry = onDisk["wtgui-read-1331"];
  assert.equal(entry.cardId, "assistant-3:1331", "the card is its assistant plus its row id");
  assert.equal(entry.thread, "wtgui-read-1331");
  assert.equal(entry.sessionId, "wtgui-read-1331");
  assert.equal(entry.usd, 2.5);
  assert.equal(entry.estimated, true, "the tilde's evidence is kept with the figure");
  assert.match(String(entry.at), /^\d{4}-\d{2}-\d{2}T/, "when it was written");
  // A SECOND READER (a restart) sees the same entry, and the card's own row carries it.
  const reader = new spend.SessionSpendStore({ file });
  const recorded = spend.sessionSpendFor(reader.snapshot(), "assistant-3", 1331);
  assert.equal(recorded.length, 1, "the entry outlives the process that wrote it");
  assert.deepEqual(spend.sessionSpendFor(reader.snapshot(), "assistant-2", 1331), [], "another assistant's #1331 is not this card");
  // THE SESSION ROW IS PRUNED: the job the card is still attached to carries counters and no priced figure at all.
  const jobs = new Map([["wtgui-read-1331", sessionJob({ thread: "wtgui-read-1331", cost: null })]]);
  const row = task({ state: "done", threads: ["wtgui-read-1331"], thread: "wtgui-read-1331", sessionSpend: recorded });
  const div = queueTaskTally(row, "assistant-3", jobs, row.threads);
  assert.equal(rowOf(div, "as-task-tally"), "~$2.50", "the recorded total survives the session row being pruned");
  assert.match(div, /data-as-qtally-fixed/, "a done card's total is a plain total");
  assert.doesNotMatch(titleOf(div), /no longer attached/, "the pruned session is still the card's own, so it is not counted as gone");
  // ...AND THE WRITER THE PANEL USES records against this same file. `recordSessionSpend` is the method lib/jobs.js
  // calls as a turn settles and as a card changes session; driven here on a real Jobs prototype, it must write ONE
  // entry keyed by session id, with the card named for its assistant. A second card id keeps the assertion above
  // untouched.
  const { Jobs } = await import("../lib/jobs.js");
  const panel = Object.create(Jobs.prototype);
  panel.sessionSpend = new spend.SessionSpendStore({ file, flushMs: 0 });
  panel.onLog = () => {};
  const wrote = panel.recordSessionSpend({
    queueRow: 1332,
    thread: "wtgui-read-1331",
    sessionId: "s-settled",
    assistantId: "assistant-3",
    stats: { cost_usd: 0.5, cost_estimated: false },
  });
  assert.equal(wrote?.usd, 0.5, "the settle's method recorded the figure it was handed");
  panel.sessionSpend.flush();
  const settled = spend.sessionSpendFor(new spend.SessionSpendStore({ file }).snapshot(), "assistant-3", 1332);
  assert.deepEqual(
    settled.map((r) => [r.sessionId, r.usd, r.estimated]),
    [["s-settled", 0.5, false]],
    "one entry, keyed by session id, with the record's own estimate marker",
  );
});
