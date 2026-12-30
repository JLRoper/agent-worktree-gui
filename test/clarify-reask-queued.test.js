// A CLARIFY RE-ASK PRESSED WHILE ITS THREAD IS TURNING IS QUEUED, NOT REFUSED.
//
// The defect this file pins: the popup's Re-ask on a missed question answered 409 `thread_busy` whenever the asking
// thread had a live run, and the reader lost the press. A busy thread is not a reason to send nothing - it is a
// reason to send LATER, through the mechanism the reply box already has: the text goes into the thread's reply queue
// (public/board/replies.js `queueReply`, the same function a typed next input uses) and the existing drain starts it
// when the running turn ends.
//
// What these tests pin, each as its own claim:
//
//   1. THE ROUTE ANSWERS QUEUED. A press on a missed question whose thread holds a live run answers 202 with
//      `queued: true`, the stored re-ask text and the thread, and names the run it is waiting behind. Nothing is
//      sent: no turn starts while the live run holds the thread.
//   2. ONE QUEUE ENTRY. The durable record `beginReask` writes says queued, so a second press reads `already_queued`
//      - 409, `already: true`, and still nothing is sent. The record is in the FILE, so a restarted panel refuses
//      the same press.
//   3. THE ENTRY DRAINS, ONCE. Put the returned text into `state.replyQueue` through the shipped `queueReply` and ask
//      the shipped `drainReplyQueue`: nothing goes while the run is live, exactly one turn starts when it ends, and
//      the queue is empty afterwards.
//   4. THE THREAD DISAPPEARING ABANDONS IT. A queued record whose thread is no longer on the board is released by
//      the next press and answered `unknown_thread`, so a question nobody can deliver does not stay "queued" for
//      ever.
//   5. THE POPUP HOLDS THE TEXT AND SAYS SO. The shipped re-ask handler, driven against a stub page, pushes the
//      route's text into the reply queue through `queueReply(thread, text, files)`, says queued, and names the
//      running turn; the shipped row draws "queued" with that turn named.
//   6. THE QUEUED TURN IS STILL A RE-ASK, NOT AN ANSWER. No turn on a thread answers a clarify card - a queued
//      message delivered after a restart least of all - so the question stays honestly missed whatever the drain
//      starts; the entry's origin keeps that turn attributable to the record, and the queue tells the store it went
//      out (`sent`), or releases the record when the session is gone (`abandon`).
//
// Everything is the SHIPPED code: routes/clarify-history.js against the store in lib/clarify-history.js, the queue
// functions sliced out of public/board/replies.js, and the popup's own `clarifyHistoryReask` and `chReaskHtml`
// sliced out of public/clarify-history.js.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { readRepliesSource } from "./replies-source.js";
import vm from "node:vm";
import { ClarifyHistory, clarifyItems, reaskText } from "../lib/clarify-history.js";
import { createClarifyHistoryRoutes } from "../routes/clarify-history.js";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const iso = (ms) => new Date(ms).toISOString();
const NOW = Date.UTC(2026, 0, 2, 12);
const KEY = "clarify:job-1:prompt-1";
const THREAD = "thread-1";
const QUESTION = "The run stopped on a question and I have moved on. Should the next turn re-ask it, or answer it now?";
const CHOICES = ["re-ask it", "answer it now"];

// ---- 1..4, the route and the store -----------------------------------------------------------------------------
function harness({ threadExists = (t) => t === THREAD, busy = () => ({ held: false }) } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "clarify-reask-queued-"));
  const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json") });
  store.ask({
    key: KEY,
    requestId: "prompt-1",
    jobId: "job-1",
    thread: THREAD,
    agent: "agent 1",
    tree: "tree-1",
    question: QUESTION,
    choices: CHOICES,
    askedAt: iso(NOW),
  });
  store.closed(KEY, { why: "timed out", at: iso(NOW + 60_000) });
  const sent = [];
  const answers = [];
  const jobs = {
    clarifyHistory: store,
    list: () => [],
    get: () => null,
    firstOfThread: (thread) => (threadExists(thread) ? { id: "job-1", thread } : null),
    busyFor: busy,
    onLog: () => {},
  };
  const routes = createClarifyHistoryRoutes({
    jobs,
    sendJson: (res, status, body) => answers.push({ status, body }),
    readBody: async (req) => req.__body || {},
    authorised: () => true,
    config: {},
    now: () => NOW + 120_000,
    sendReask: async ({ entry, text, thread }) => {
      sent.push({ entry, text, thread });
      return { ok: true, job: { id: "job-reask-1", thread }, at: iso(NOW + 120_000) };
    },
  });
  const call = async (body = { seq: 1 }) => {
    const res = {};
    const before = answers.length;
    await routes({ method: "POST", url: "/api/clarify/reask", __body: body }, res, "/api/clarify/reask", new URL("http://127.0.0.1/api/clarify/reask"));
    assert.equal(answers.length, before + 1, "the route answered the press");
    return answers[answers.length - 1];
  };
  return { dir, store, sent, call, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const LIVE = { held: true, where: "thread", by: [{ id: "job-live", thread: THREAD, status: "running" }] };

test("a press while the thread is turning answers QUEUED with the stored text, and starts no turn", async () => {
  const h = harness({ busy: () => LIVE });
  try {
    const out = await h.call();
    assert.equal(out.status, 202, JSON.stringify(out.body));
    assert.equal(out.body.ok, true);
    assert.equal(out.body.queued, true, "the answer is a queue receipt, not a refusal");
    assert.equal(out.body.code, undefined, "no thread_busy refusal rides with a queued answer");
    assert.equal(out.body.thread, THREAD);
    assert.equal(out.body.text, reaskText(h.store.find(KEY)), "the page gets the body the send would have used");
    assert.ok(out.body.text.includes(QUESTION), "which quotes the stored question");
    for (const c of CHOICES) assert.ok(out.body.text.includes(c), `and the choice ${JSON.stringify(c)}`);
    assert.deepEqual(
      Array.from(out.body.running || [], (r) => r.id),
      ["job-live"],
      "the running turn is named, so the popup can say what it waits behind",
    );
    assert.equal(h.sent.length, 0, "nothing was sent while the live run holds the thread");

    const entry = h.store.find(KEY);
    assert.equal(entry.reask?.queued, true, "the durable record says queued");
    assert.equal(entry.reask?.jobId, null, "and names no turn of its own yet");
    assert.equal(entry.reask?.thread, THREAD);
    assert.deepEqual(Array.from(entry.reask?.running || [], (r) => r.id), ["job-live"]);
    assert.equal(entry.reask?.where, "thread");
  } finally {
    h.done();
  }
});

test("a second press while the re-ask is queued is refused as already queued, and sends nothing", async () => {
  const h = harness({ busy: () => LIVE });
  try {
    const first = await h.call();
    assert.equal(first.status, 202);
    const twice = await h.call();
    assert.equal(twice.status, 409, JSON.stringify(twice.body));
    assert.equal(twice.body.ok, false);
    assert.equal(twice.body.already, true);
    assert.equal(twice.body.queued, true);
    assert.equal(twice.body.code, "already_queued");
    assert.match(twice.body.error, /already queued/);
    assert.match(twice.body.error, /job-live/, "the refusal names the run the queue is waiting behind");
    assert.equal(h.sent.length, 0, "the second press starts nothing");
    assert.equal(h.store.list().entries.filter((e) => e.reask).length, 1, "one record, not two");

    // It is in the FILE: a restarted panel refuses the same press from the same record.
    const again = new ClarifyHistory({ file: path.join(h.dir, "clarify-history.json") });
    assert.equal(again.reaskFor(again.find(KEY))?.queued, true);
    assert.equal(again.beginReask(again.find(KEY)).queued, true, "beginReask reads the queued record honestly");
  } finally {
    h.done();
  }
});

test("a queued re-ask whose thread has gone is abandoned, and the press says the session is gone", async () => {
  let present = true;
  const h = harness({ busy: () => LIVE, threadExists: (t) => present && t === THREAD });
  try {
    const first = await h.call();
    assert.equal(first.status, 202, JSON.stringify(first.body));
    assert.equal(h.store.find(KEY).reask?.queued, true);

    // The thread is deleted while the re-ask waits: the next press must release the queue claim rather than keep
    // answering "already queued" about a session nobody can deliver to.
    present = false;
    const out = await h.call();
    assert.equal(out.status, 404, JSON.stringify(out.body));
    assert.equal(out.body.code, "unknown_thread");
    assert.match(out.body.error, /no longer on this board/);
    assert.equal(h.store.find(KEY).reask, undefined, "the queued record is abandoned, not left blocking for ever");
    assert.equal(h.sent.length, 0);

    // The question is a miss again: once the thread is back, a press may re-ask it.
    present = true;
    const back = await h.call();
    assert.equal(back.status, 202, JSON.stringify(back.body));
    assert.equal(back.body.queued, true);
  } finally {
    h.done();
  }
});

test("a free thread still sends at once: queuing is the busy branch and nothing else", async () => {
  const h = harness();
  try {
    const out = await h.call();
    assert.equal(out.status, 202, JSON.stringify(out.body));
    assert.equal(out.body.ok, true);
    assert.equal(out.body.queued, undefined, "a free thread gets the turn, not a receipt");
    assert.equal(h.sent.length, 1, "one press, one send");
    assert.equal(h.store.find(KEY).reask?.queued, undefined, "the record is a sent re-ask");
    assert.equal(h.store.find(KEY).reask?.jobId, "job-reask-1");
  } finally {
    h.done();
  }
});

// ---- 3, the reply queue the popup hands the text to ------------------------------------------------------------
// The queue functions, by name, out of the shipped classic scripts in page order.
function grab(src, name) {
  const m = new RegExp(`(?:^|\\n)(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `the page carries ${name}()`);
  const start = m.index + (m[0].startsWith("\n") ? 1 : 0);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return src.slice(start, end + 3);
}
const replies = [page("public/app.js"), readRepliesSource()].join("\n");
const QUEUE_NAMES = [
  // The press names its own record as it makes the entry (queueReply calls it by bare name).
  "heldRecordId",
  "queueReply",
  "postHeldReply",
  "heldIdFor",
  "replyQueued",
  "takeQueuedReply",
  "heldReplyBlocked",
  "markReplySent",
  "drainReplyQueue",
  // The clarify store's write-back when a QUEUED clarify re-ask leaves the queue (sent) or is taken back (abandon).
  "clarifyReaskRecord",
];
const queueSource = QUEUE_NAMES.map((n) => grab(replies, n)).join("\n");

function queueHarness({ busy = true } = {}) {
  const renders = [];
  const sent = [];
  const clar = [];
  const ctx = {
    document: { querySelector: () => null },
    CSS: { escape: (s) => String(s) },
    Map,
    Set,
    Boolean,
    String,
    Array,
    Number,
    JSON,
    Date,
    RegExp,
    Promise,
    setTimeout,
    esc: (s) => String(s ?? ""),
    apiFetch: async (url, opts) => {
      if (String(url).includes("/api/clarify/reask")) clar.push(JSON.parse(opts.body));
      return { ok: true, json: async () => ({ ok: true, reply: { id: "held-1" } }) };
    },
    renderConversation: (thread) => renders.push(thread),
    paintQueueWait: () => {},
    attachmentsFor: () => [],
    setAttachments: () => {},
    renderChips: () => {},
    subagentFallback: new Map(),
    state: { replyQueue: new Map(), replySent: new Map(), replyEdit: null, jobs: new Map() },
    threadBusy: () => ctx.__busy,
    childrenOut: () => false,
    queuedEditFor: () => null,
    sendReply: async (thread, text, files, opts = {}) => {
      sent.push({ thread, text, origin: opts.origin || null, heldId: opts.heldId || null });
      return ctx.__sendAnswer || true;
    },
    __busy: busy,
  };
  vm.createContext(ctx);
  vm.runInContext(queueSource, ctx);
  return { ctx, sent, renders, clar };
}

test("the queued text drains when the live run ends and starts exactly ONE turn", async () => {
  const h = queueHarness({ busy: true });
  const text = reaskText({ question: QUESTION, choices: CHOICES });
  const origin = { kind: "clarify-reask", by: "reader", clarifyKey: KEY, seq: 1 };

  // What the popup does with the route's answer: the same queueReply a typed next input uses, carrying the record.
  h.ctx.queueReply(THREAD, text, [], { origin });
  assert.deepEqual(Array.from(h.ctx.replyQueued(THREAD), (e) => e.text), [text], "one queued entry");

  // The live run is still turning: the drain takes nothing.
  await h.ctx.drainReplyQueue(THREAD);
  assert.deepEqual(h.sent, [], "no second run starts while the live one holds the thread");
  assert.equal(h.ctx.replyQueued(THREAD).length, 1, "the entry keeps its place");

  // The run ends. The drain starts the held entry, and the queue is empty afterwards.
  h.ctx.__busy = false;
  await h.ctx.drainReplyQueue(THREAD);
  assert.deepEqual(h.sent, [{ thread: THREAD, text, origin, heldId: "held-1" }], "exactly one turn starts, carrying the re-ask and its record");
  assert.equal(h.ctx.replyQueued(THREAD).length, 0, "the entry left the queue when its turn existed");
  // The clarify record stops reading as queued: the drain told the store the message went out.
  assert.deepEqual(h.clar, [{ action: "sent", key: KEY, seq: 1 }], "one `sent` write-back, naming the record");

  // A second drain (one per job event) cannot start it again.
  await h.ctx.drainReplyQueue(THREAD);
  assert.equal(h.sent.length, 1, "still exactly one turn");
});

test("a queued entry whose session is gone releases its clarify record instead of sending", async () => {
  const h = queueHarness({ busy: true });
  const origin = { kind: "clarify-reask", by: "reader", clarifyKey: KEY, seq: 1 };
  h.ctx.queueReply(THREAD, "the body", [], { origin });
  h.ctx.__busy = false;
  h.ctx.__sendAnswer = "gone";
  await h.ctx.drainReplyQueue(THREAD);
  assert.equal(h.ctx.replyQueued(THREAD).length, 0, "the entry comes off, because no session will ever take it");
  assert.deepEqual(h.clar, [{ action: "abandon", key: KEY, seq: 1 }], "and the clarify record is released with it");
});

test("no turn on the asking thread answers the card, held reply or re-ask alike", () => {
  // The defect this replaces: a reply turn on the asking thread - a held reply the queue delivered, or the re-ask's own
  // turn - softened the missed row into "answered in a reply", the queued message held up as the card's answer. A queued
  // message is never a card's answer, so the derivation does not read the job list at all: a row is settled by what the
  // store recorded (an answer, and the reply turn that answer landed on) and nothing else.
  const at = Date.UTC(2026, 11, 9, 10);
  const store = new ClarifyHistory({ file: null });
  store.ask({
    key: KEY,
    jobId: "j1",
    thread: THREAD,
    agent: "an agent",
    question: QUESTION,
    choices: CHOICES,
    askedAt: new Date(at).toISOString(),
  });
  store.closed(KEY, { why: "timed out", at: new Date(at + 60_000).toISOString() });
  const text = reaskText(store.find(KEY));
  const turns = [
    { id: "j2", thread: THREAD, reply: true, startedAt: new Date(at + 120_000).toISOString(), origin: { kind: "held-reply", by: "reader" }, prompt: "I have a question about another row - give me an update" },
    { id: "j3", thread: THREAD, reply: true, startedAt: new Date(at + 180_000).toISOString(), origin: { kind: "clarify-reask", by: "reader", clarifyKey: KEY, seq: 1 }, prompt: text },
  ];
  assert.equal(turns.length, 2, "both turns exist on the board, which is the whole point");
  const items = clarifyItems(store.list().entries);
  assert.equal(items[0].state, "closed", "two later turns on the thread leave the question honestly missed");
  assert.ok(!items[0].reply, "and it points at no answer turn");
  assert.equal(items[0].answer, "", "and adopts no answer text");
  const row = store.find(KEY);
  assert.equal(row.status, "closed", "and the store row is untouched by the read");
  assert.equal(row.answer, "");
});

test("the queue's two write-backs: `sent` ends the queued record, `abandon` releases it and the press is fresh", async () => {
  // The drain started the turn: the record stops reading queued, and a second press is the ordinary already-re-asked.
  const sentHarness = harness({ busy: () => LIVE });
  try {
    assert.equal((await sentHarness.call()).status, 202);
    const sent = await sentHarness.call({ seq: 1, action: "sent" });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.ok, true);
    assert.equal(sent.body.sent, true);
    const rec = sentHarness.store.find(KEY).reask;
    assert.equal(rec.queued, false, "the record no longer claims a queue");
    assert.ok(rec.sentAt, "and carries the moment the queue drained it");
    const again = await sentHarness.call();
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "already_reasked", "a sent re-ask is not still queued");
    assert.equal(sentHarness.sent.length, 0, "the write-back starts nothing");
  } finally {
    sentHarness.done();
  }

  // The reader took the entry back: the record is released, and the next press (thread free) sends normally.
  let busy = true;
  const abandoned = harness({ busy: () => (busy ? LIVE : { held: false }) });
  try {
    assert.equal((await abandoned.call()).status, 202);
    const out = await abandoned.call({ seq: 1, action: "abandon" });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    assert.equal(out.body.released, true);
    assert.equal(abandoned.store.find(KEY).reask, undefined, "the queued record is gone");
    const idle = await abandoned.call({ seq: 1, action: "abandon" });
    assert.equal(idle.status, 200, "the write-back is idempotent");
    assert.equal(idle.body.released, false);
    busy = false;
    const fresh = await abandoned.call();
    assert.equal(fresh.status, 202, JSON.stringify(fresh.body));
    assert.equal(fresh.body.queued, undefined, "a free thread sends at once - the queued branch is for a live one");
    assert.equal(abandoned.sent.length, 1, "and the released button sent normally");
  } finally {
    abandoned.done();
  }
});

// ---- 5, the popup's press --------------------------------------------------------------------------------------
const popup = page("public/clarify-history.js");

test("the popup's press queues the route's text through queueReply and says queued, naming the running turn", async () => {
  const queued = [];
  const notes = [];
  const banners = [];
  const fetches = [];
  let closed = false;
  const source = [
    grab(popup, "chQueueReask"),
    grab(popup, "clarifyHistoryReask"),
  ].join("\n");
  const ctx = {
    clarifyHist: {
      entries: [{ seq: 1, key: KEY, thread: THREAD }],
      reasking: new Set(),
      open: true,
    },
    apiFetch: async () => ({
      ok: true,
      status: 202,
      json: async () => ({ ok: true, queued: true, thread: THREAD, text: "RE-ASK BODY", running: [{ id: "job-live", status: "running" }] }),
    }),
    window: { WMApp: { replies: { queueReply: (thread, text, files, opts) => queued.push({ thread, text, files, origin: opts?.origin || null }) } } },
    showNote: (line) => notes.push(line),
    showBanner: (line) => banners.push(line),
    clarifyHistoryFetch: () => fetches.push(1),
    clarifyHistoryClose: () => {
      closed = true;
    },
    clarifyHistoryReaskLand: () => {},
    Map,
    Set,
    Number,
    String,
    Array,
    JSON,
    Promise,
    Boolean,
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);

  const ok = await ctx.clarifyHistoryReask(1, null);
  assert.equal(ok, true, "the press reports the re-ask is held");
  assert.deepEqual(
    JSON.parse(JSON.stringify(queued)),
    [{ thread: THREAD, text: "RE-ASK BODY", files: [], origin: { kind: "clarify-reask", by: "reader", clarifyKey: KEY, seq: 1 } }],
    "the route's text went into the thread's queue through queueReply, carrying the record it quotes",
  );
  assert.equal(banners.length, 0, "a queued press is not a refusal");
  assert.equal(notes.length, 1);
  assert.match(notes[0], /queued/i, "the reader is told it is queued");
  assert.match(notes[0], /job-live/, "and the running turn is named");
  assert.equal(closed, false, "the popup stays open so the queued line is in front of the reader");
  assert.equal(fetches.length, 1, "the row is repainted from the store, which now carries the queued record");
});

test("the popup's row draws queued, naming the running turn, instead of the button", () => {
  const source = [grab(popup, "chQueueReask"), grab(popup, "chReaskHtml")].join("\n");
  const ctx = {
    clarifyHist: { reasking: new Set() },
    chCore: () => ({ ageText: () => "moments ago" }),
    chEsc: (s) => String(s ?? ""),
    window: { wtClarifyHistory: { ageText: () => "moments ago" } },
    esc: (s) => String(s ?? ""),
    Map,
    Set,
    Number,
    String,
    Array,
    JSON,
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  const html = ctx.chReaskHtml({ seq: 1, reask: { at: iso(NOW), queued: true, thread: THREAD, running: [{ id: "job-live", status: "running" }], where: "thread" } });
  assert.match(html, /queued/i, "the row says queued");
  assert.match(html, /job-live/, "and names the turn it waits behind");
  assert.doesNotMatch(html, /data-seq=/, "no second press is offered while it is queued");
  assert.doesNotMatch(html, /Re-ask this question/, "the control is replaced by the record");
});
