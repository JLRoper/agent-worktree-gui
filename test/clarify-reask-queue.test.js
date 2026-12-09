// THE RE-ASK PRESSED ON A BUSY THREAD, AND WHERE THE MESSAGE GOES INSTEAD OF A REFUSAL.
//
// The defect this pins: the reader re-applied a Clarify question from the popup while the asking thread had a live run
// and got "a re-ask would start a second run on the same files, so nothing was sent". Nothing was wrong with the
// refusal's reasoning, only with its answer: the reader's words were dropped instead of held. The route now answers
// `queued` (routes/clarify-history.js step 7), and the popup hands that exact body to the reply queue a typed next
// message joins - so the ONE drain that already exists starts the turn when the live run ends.
//
// What this file drives, against the page's own functions (public/clarify-history.js and public/board/replies.js,
// sliced out of the shipped scripts, not copied):
//
//   1. the press puts the panel's own body into state.replyQueue through queueReply, and the held-reply record the
//      panel keeps carries the `clarify-reask` origin (so the turn it starts is never read as an answer);
//   2. the entry does NOT go while the thread is busy, and goes EXACTLY ONCE when the run ends - one send, one turn,
//      the queue empty afterwards;
//   3. an entry the panel says is gone (its session no longer exists) leaves the queue, and the clarify record it
//      belongs to is released rather than left claiming a queue that can never send.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const clarifySrc = page("public/clarify-history.js");
const repliesSrc = page("public/board/replies.js");

// One top-level function from a classic script, by name. `async` is part of some of them, so the prefix is optional.
function grab(src, name) {
  const m = new RegExp(`(?:^|\\n)(?:async )?function ${name}\\(`).exec(src);
  assert.ok(m, `the page carries ${name}()`);
  const start = m.index + (m[0].startsWith("\n") ? 1 : 0);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return src.slice(start, end + 3);
}

// The press, and the queue functions the drain walks. Everything else the page's functions reach for by bare name
// (the console's own repaint, the composer's chips, the DOM) is a stub here: this file is about the QUEUE, not a
// render.
const NAMES = [
  "queueReply",
  "postHeldReply",
  "replyQueued",
  "threadBusy",
  "childrenOut",
  "heldReplyBlocked",
  "queuedEditFor",
  "takeQueuedReply",
  "markReplySent",
  "heldIdFor",
  "clarifyReaskRecord",
  "drainReplyQueue",
  "acceptHeldReply",
];
const source = [grab(clarifySrc, "clarifyHistoryReask"), ...NAMES.map((n) => grab(repliesSrc, n))].join("\n");

const THREAD = "wtgui-read-queue-row-1070-in-assis-d1cc3d";
const KEY = "clarify:job-1:prompt-1";
const SEQ = 1070;
const LIVE = "job-live";
// The body the route builds from the stored record: the reader's line and the question, with newlines a display line
// would have folded away.
const BODY = "Can you please re-ask this clarify question if it is still valid?\n\n```\nShould the queued re-ask\nwait for the run to end?\n```";

const replyRes = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

function sandbox({ jobs = [{ id: LIVE, thread: THREAD, status: "running" }], answer = null } = {}) {
  const state = {
    jobs: new Map(jobs.map((j) => [j.id, { ...j }])),
    replyQueue: new Map(),
    replyPress: new Map(),
    replySent: new Map(),
    replyEdit: null,
    replyDrafts: {},
    justSent: new Map(),
  };
  const seen = { clarify: [], held: [], sends: [], renders: 0, notes: [], banners: [] };
  const apiFetch = async (route, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : {};
    if (route === "/api/clarify/reask") {
      seen.clarify.push(body);
      if (body.action) return replyRes(200, { ok: true, action: body.action, released: body.action === "abandon", sent: body.action === "sent" });
      // The store's one-send rule, as the route words it: a question already queued is refused, not queued twice.
      const known = ctx.clarifyHist.entries.find((e) => Number(e.seq) === Number(body.seq) || e.key === body.key);
      if (known?.reask?.queued) {
        return replyRes(409, {
          ok: false,
          already: true,
          code: "already_queued",
          queued: true,
          error: `that question is already queued behind turn ${known.reask.waitingOn || "?"}, so it was not queued again`,
          reask: known.reask,
        });
      }
      return replyRes(202, {
        ok: true,
        queued: true,
        code: "queued",
        thread: THREAD,
        text: BODY,
        turn: LIVE,
        running: [{ id: LIVE, status: "running" }],
        reask: { at: new Date().toISOString(), by: "reader", queued: true, jobId: null, waitingOn: LIVE, thread: THREAD, key: KEY },
      });
    }
    if (route === "/api/held-replies") {
      seen.held.push(body);
      return replyRes(201, { ok: true, added: true, reply: { id: "held-1", thread: body.thread, text: body.text, at: body.at, origin: body.origin || null } });
    }
    throw new Error(`unexpected route ${route}`);
  };
  // The send the drain would make. Its own acceptance is driven in the route tests and the live gate; here the answer
  // is the one under test: a turn, or the panel's "that session is gone".
  async function sendReply(thread, text, files, opts = {}) {
    seen.sends.push({ thread, text, files, heldId: opts.heldId || null, origin: opts.origin || null });
    if (answer === "gone") return "gone";
    return true;
  }
  const ctx = {
    state,
    apiFetch,
    sendReply,
    renderConversation: () => {
      seen.renders += 1;
    },
    paintQueueWait: () => {},
    turnLive: (j) => Boolean(j && ["running", "starting", "waiting"].includes(String(j.status || ""))),
    subagentFallback: new Map(),
    showNote: (t) => seen.notes.push(String(t)),
    showBanner: (t) => seen.banners.push(String(t)),
    clarifyHistoryClose: () => {},
    clarifyHistoryFetch: () => {},
    clarifyHistoryReaskLand: () => {},
    clarifyHist: {
      entries: [{ seq: SEQ, key: KEY, thread: THREAD, question: "Should the queued re-ask wait for the run to end?", state: "closed", reask: null }],
      reasking: new Set(),
      open: true,
    },
    setTimeout,
    console,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(`${source}\nthis.__api = { clarifyHistoryReask, queueReply, drainReplyQueue, replyQueued, state };`, ctx);
  return { ctx, state, seen, api: ctx.__api };
}

// ---- 1. the press joins the reply queue, through the same function a typed next message uses ----------------------
test("a queued press puts the panel's body into state.replyQueue, and the held record says it is a clarify re-ask", async () => {
  const s = sandbox();
  const before = s.seen.held.length;
  const said = await s.api.clarifyHistoryReask(SEQ, null);
  assert.equal(said, true, "a queued answer is a successful press");

  // The route was asked for the record, and nothing else: the body is the server's quote of the stored question.
  assert.deepEqual(s.seen.clarify[0], { seq: SEQ });

  const q = s.state.replyQueue.get(THREAD) || [];
  assert.equal(q.length, 1, "one entry, in the thread the question was asked in");
  assert.equal(q[0].text, BODY, "the entry carries the route's body byte for byte, not the popup's display line");
  assert.equal(q[0].files, undefined);
  assert.equal(q[0].attachments.length, 0);
  assert.equal(q[0].origin.kind, "clarify-reask", "the turn it starts must not read as an answer to the question");
  assert.equal(q[0].origin.clarifyKey, KEY);
  assert.equal(q[0].origin.seq, SEQ);
  assert.equal(q[0].origin.by, "reader");

  // The write-through to the panel's own record (the durability a typed reply gets) carries the same origin, so a
  // reloaded tab and the panel's replay both know what kind of message this is.
  assert.equal(s.seen.held.length, before + 1, "the entry was written to the panel's held-reply store");
  const rec = s.seen.held[s.seen.held.length - 1];
  assert.equal(rec.thread, THREAD);
  assert.equal(rec.text, BODY);
  assert.equal(rec.origin.kind, "clarify-reask");
  assert.equal(rec.origin.clarifyKey, KEY);

  // The popup says queued and names the running turn; it does not pretend anything was sent.
  assert.ok(s.seen.notes.some((n) => /queued for/.test(n) && n.includes(LIVE) && /turn ends/.test(n)), s.seen.notes.join(" | "));
  assert.equal(s.seen.banners.length, 0, "a queued press is not a refusal banner");
  assert.equal(s.seen.sends.length, 0, "nothing is sent while the thread is busy");
});

// ---- 2. the drain: none while the run is live, exactly one after it -------------------------------------------------
test("the entry waits for the live run and starts EXACTLY ONE turn when it ends", async () => {
  const s = sandbox();
  await s.api.clarifyHistoryReask(SEQ, null);
  const [entry] = s.state.replyQueue.get(THREAD);

  // The run is live: a drain (one is called on every job event) sends nothing and keeps the entry.
  await s.api.drainReplyQueue(THREAD);
  assert.equal(s.seen.sends.length, 0, "a busy thread gets no second run");
  assert.equal((s.state.replyQueue.get(THREAD) || []).length, 1, "the entry is still held");

  // The run ends. The next drain is the existing one - no new mechanism, no second timer.
  s.state.jobs.get(LIVE).status = "done";
  await s.api.drainReplyQueue(THREAD);
  assert.equal(s.seen.sends.length, 1, "exactly one turn was started");
  const sent = s.seen.sends[0];
  assert.equal(sent.thread, THREAD);
  assert.equal(sent.text, BODY, "the turn carries the queued body, not a re-derivation of it");
  assert.equal(sent.heldId, "held-1", "the panel's own record is what starts it, so a replay cannot start a second");
  assert.equal(sent.origin.kind, "clarify-reask", "the origin rides with the turn");
  assert.equal((s.state.replyQueue.get(THREAD) || []).length, 0, "the entry left the queue with its turn");

  // The clarify store's record stops reading as queued: the drain told it the message went out.
  const writeBack = s.seen.clarify.filter((b) => b.action === "sent");
  assert.equal(writeBack.length, 1, "one `sent` write-back, not a stream of them");
  assert.equal(writeBack[0].key, KEY);
  assert.equal(writeBack[0].seq, SEQ);

  // A second drain (a repaint, another job event) starts nothing else.
  await s.api.drainReplyQueue(THREAD);
  assert.equal(s.seen.sends.length, 1, "one entry, one turn - never a burst");
});

// ---- 3. a session that disappears takes the queued re-ask with it, and releases the record -------------------------
test("an entry whose session is gone leaves the queue and releases the clarify record", async () => {
  const s = sandbox({ answer: "gone" });
  await s.api.clarifyHistoryReask(SEQ, null);
  assert.equal((s.state.replyQueue.get(THREAD) || []).length, 1);
  s.state.jobs.get(LIVE).status = "done";
  await s.api.drainReplyQueue(THREAD);
  assert.equal((s.state.replyQueue.get(THREAD) || []).length, 0, "a session that is gone will never take the entry, so it comes off");
  const released = s.seen.clarify.filter((b) => b.action === "abandon");
  assert.equal(released.length, 1, "the clarify record is released with the entry");
  assert.equal(released[0].key, KEY);
  assert.equal(s.seen.clarify.filter((b) => b.action === "sent").length, 0, "a lost entry is not reported as sent");
});

// ---- 4. a second press while queued is refused by the store, not queued twice --------------------------------------
test("a second press while the entry is queued adds no second entry", async () => {
  const s = sandbox();
  const first = await s.api.clarifyHistoryReask(SEQ, null);
  assert.equal(first, true);
  // The store now refuses it as already queued (the popup's next read carries the record): the page's guard is the
  // entry it already holds, and the route's is the record. Both leave exactly one entry in the queue.
  s.ctx.clarifyHist.entries[0].reask = { queued: true, waitingOn: LIVE };
  const again = await s.api.clarifyHistoryReask(SEQ, null);
  assert.equal(again, false, "the refusal is the answer, not a second queueing");
  assert.equal((s.state.replyQueue.get(THREAD) || []).length, 1, "one press, one entry");
  assert.ok(s.seen.banners.some((b) => /already queued/.test(b) && b.includes(LIVE)), s.seen.banners.join(" | "));
  assert.equal(s.seen.sends.length, 0);
});
