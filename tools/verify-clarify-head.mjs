#!/usr/bin/env node
// THE CLARIFY POPUP OPENS FROM A WARM, FROZEN LIST: the headless proof, and the measurement of what the warm head
// costs the tick that carries it.
// HARNESS: HEADLESS - no browser, no window and no screenshot. `npm run verify:clarify-head`.
//
//   node tools/verify-clarify-head.mjs
//
// THE CLAIMS, each run against the SHIPPED code - the real route (routes/clarify-history.js) over the real store
// (lib/clarify-history.js) in a throwaway folder, and public/clarify-history.js run whole in a vm with only the
// popup's element and the transport stubbed:
//
//   1. THE OPEN PAINTS BEFORE ANY HISTORY READ RESOLVES. The count tick has already carried the newest page as the
//      light head, so pressing the button draws rows on that same call; the page read the open starts is held
//      unresolved for the whole check and the list is already full.
//   2. A CARD ASKED WHILE THE LIST IS OPEN RAISES THE BADGE AND THE HEAD LINE, AND INSERTS NOTHING. The tick that
//      carries it is the same one that counts it, the popup head reads "1 new - include", and the drawn rows
//      are the same rows in the same order - the new card is not among them.
//   3. CLOSING AND REOPENING SHOWS IT. A tick while the popup is closed warms the head with the new card; the next
//      open paints it as a row, and the "new - include" line is gone (and the include press inserts it, pinned in
//      test/clarify-popup-warm.test.js).
//   4. A ROW RESOLVED ELSEWHERE IS TAGGED, NOT REMOVED. A card answered on its own turn keeps its row, its place and
//      the count, and wears "answered since you opened".
//   5. AN ANSWER FROM A FROZEN ROW STILL LANDS, IN PLACE. A press on a row's choice answers through the one answer
//      path, that row becomes its receipt where it stands, and no row moves or disappears.
//   6. THE TICK NEVER POLLS THE HEAVY PAGE. The popup's count read names `cards=1&head=<page>` and never a `limit=`.
//   7. THE HEAD RIDES THE HOOK THAT ALREADY EXISTS - NO NEW TIMER. The read that now carries it is the popup's own
//      count read: `clarifyHistoryHookStream` fires it on the existing EventSource's debounced "jobs" frame and
//      `clarifyHistoryCountStart` keeps the 4 s tick as the backstop (`document.hidden` guarded). This check dispatches
//      a jobs frame against the popup's shipped hook and requires the head read to follow with NO interval created by
//      it: the 50 row head costs a frame's read, not a loop.
//
// THE MEASUREMENT (printed below, and the reason the head is a light projection): `?cards=1` (the tick before),
// `?cards=1&head=50` (the tick now), `?head=50`, `?limit=50` (the read an open used to wait for) and the unbounded
// read, each answered by the real route over a 400 row store. Bytes are what the route serialises; time is the
// route's own handler and CPU is `process.cpuUsage` across it - the projection's own cost, not the socket's. A COLD
// sample is the first call (the store's load and the JIT); the WARM numbers are the median, min and max of the 20
// that follow.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { CLARIFY_HEAD_DEFAULT, ClarifyHistory } from "../lib/clarify-history.js";
import { createClarifyHistoryRoutes } from "../routes/clarify-history.js";

// THE PAGE'S OWN PURE HALVES, imported the way the page loads them: each attaches itself to the global object, which
// is what the vm's `window` is, so the popup's shipped code reads them exactly as it does in a browser.
await import("../public/core/link-search.js");
await import("../public/core/clarify-history.js");
await import("../public/core/clarify-frozen.js");
await import("../public/core/clarify-cards.js");
await import("../public/core/clarify-answer-card.js");

// ---- the fixture: a 400 row store, the shape a busy panel reaches -------------------------------------------------
// The fixture is a minute old when the run starts, so the popup's real clock sees every seeded row as ASKED BEFORE
// the open and only the card this tool asks for as arriving after it.
const NOW = Date.now() - 60_000;
const iso = (ms) => new Date(ms).toISOString();
const QUESTION =
  "the run is parked on this question and the reader has to choose a direction before it can go on, so the row carries the sentence the agent wrote and every label it offered";
const CHOICES = ["the turn that asked", "only the agent", "Finish: land it", "Ask: one more thing"];
const OPEN = new Set([400, 399, 398]);

const dir = mkdtempSync(path.join(tmpdir(), "wag-clarify-head-"));
const store = new ClarifyHistory({ file: path.join(dir, "clarify-history.json"), now: () => NOW });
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
  if (OPEN.has(i)) continue;
  if (i % 20 === 0) store.closed(key, { why: "timed out", at: iso(NOW - (400 - i) * 60_000 + 60_000) });
  else store.answered(key, { answer: CHOICES[i % CHOICES.length], at: iso(NOW - (400 - i) * 60_000 + 30_000) });
}

// The job store the route is checked against: a turn is parked on each open row, and on every row this tool opens
// while it runs. Nothing else in the job store is needed for a read.
const parked = new Map([...OPEN].map((i) => [i, { id: `job-${i}`, status: "waiting", thread: `thread-${i}`, question: { key: `clarify:job-${i}:prompt-${i}` } }]));
const jobs = {
  clarifyHistory: store,
  list: () => [...parked.values()],
  get: (id) => parked.get(Number(String(id || "").replace(/^job-/, ""))) || null,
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

async function readRoute(q) {
  const before = answers.length;
  await route({ method: "GET", url: q }, {}, "/api/clarify/history", new URL(`http://127.0.0.1${q}`));
  const out = answers[answers.length - 1];
  if (answers.length !== before + 1 || !out) throw new Error(`the route answered nothing for ${q}`);
  return out;
}

// ---- the checks ---------------------------------------------------------------------------------------------------
let checks = 0;
let failures = 0;
const ok = (label, cond, detail = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${label}${detail ? `: ${detail}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${label}${detail ? `: ${detail}` : ""}`);
  }
};

// ---- 1..5: the popup's shipped code, run whole in a vm ------------------------------------------------------------
const popupSource = readFileSync(new URL("../public/clarify-history.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

function popupHarness() {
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
    setAttribute() {},
    classList: { add() {}, remove() {}, toggle() {} },
    querySelector: () => null,
    ...over,
  });
  const nodes = {
    list: node(),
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
  const timers = { intervals: 0, timeouts: [] };
  const held = { on: false, settle: null, promise: null };
  const apiFetch = async (url, opts = {}) => {
    calls.push({ url: String(url), opts });
    if (held.on && /[?&]limit=/.test(String(url))) {
      // THE READ AN OPEN STARTS, HELD UNRESOLVED: this is what "the open never waits for it" has to mean.
      return held.promise;
    }
    const out = await readRoute(String(url));
    return { ok: out.status < 400, status: out.status, json: async () => JSON.parse(JSON.stringify(out.body)) };
  };
  const answerRunQuestion = async (id, answer) => ({ ok: true, answer: Array.isArray(answer) ? answer.join(" · ") : answer, id });
  const ctx = vm.createContext({
    window: globalThis,
    document: { activeElement: null, hidden: false, addEventListener() {}, getElementById: (id) => (id === "btn-clarify" ? nodes.btn : null) },
    CSS: { escape: (s) => String(s) },
    esc: (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]),
    clipText: (s, n) => String(s ?? "").slice(0, n),
    apiFetch,
    answerRunQuestion,
    paintClarifyButton: () => {},
    repaintProjectChips: () => {},
    setInterval: () => {
      timers.intervals += 1;
      return 0;
    },
    clearInterval: () => {},
    setTimeout: (fn, ms) => {
      timers.timeouts.push({ fn, ms });
      return timers.timeouts.length;
    },
    clearTimeout: (id) => {
      if (id) timers.timeouts[Number(id) - 1] = null;
    },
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
  ctx.clarifyHistoryPopEl = () => pop;
  // The place and size are the popup's geometry, proved by `verify:clarify-history`; this run is about the rows, so
  // the placement is a no-op here rather than a second (weaker) proof of where the panel sits.
  ctx.clarifyHistPlace = () => {};
  const state = (code) => vm.runInContext(code, ctx);
  const rows = () => (nodes.list.innerHTML.match(/class="ch-row/g) || []).length;
  const drawnSeqs = () => [...nodes.list.innerHTML.matchAll(/data-seq="(\d+)"/g)].map((m) => Number(m[1]));
  const flushTimeouts = () => {
    for (const t of timers.timeouts) if (t && typeof t.fn === "function") t.fn();
    timers.timeouts.length = 0;
  };
  return { ctx, calls, state, rows, drawnSeqs, held, nodes, apiFetch, timers, flushTimeouts };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function main() {
  // ---- 1. the open paints before any history read resolves --------------------------------------------------------
  const h = popupHarness();
  await h.ctx.clarifyHistoryRefreshCount(); // the tick that runs whether or not the popup is open
  const warm = h.state("clarifyHist.warm.head.length");
  ok("the count tick warms the head without opening the popup", warm === CLARIFY_HEAD_DEFAULT, `${warm} rows held, ${h.calls.length} request${h.calls.length === 1 ? "" : "s"} made`);
  ok("the tick's read is the count and the head, never the page", h.calls.every((c) => !/[?&]limit=/.test(c.url)) && h.calls[0].url === `/api/clarify/history?cards=1&head=${CLARIFY_HEAD_DEFAULT}`, h.calls.map((c) => c.url).join(" "));

  h.held.on = true;
  h.held.promise = new Promise((resolve) => {
    h.held.settle = resolve;
  });
  h.calls.length = 0;
  h.ctx.clarifyHistoryOpen();
  const paintedAtOnce = h.rows();
  const pageReadsInFlight = h.calls.filter((c) => /[?&]limit=/.test(c.url)).length;
  ok("the open paints rows from memory before the page read resolves", paintedAtOnce === CLARIFY_HEAD_DEFAULT && pageReadsInFlight === 1, `${paintedAtOnce} rows drawn while ${pageReadsInFlight} page read is unresolved`);
  ok("the painted rows are the warmed head, newest first", JSON.stringify(h.drawnSeqs().slice(0, 3)) === JSON.stringify([400, 399, 398]), h.drawnSeqs().slice(0, 3).join(","));
  ok("the head has no include line yet", h.nodes.fresh.hidden === true && h.nodes.fresh.textContent === "", JSON.stringify(h.nodes.fresh.textContent));

  // ---- 2. a card asked while the list is open: badge and head line, no insertion ----------------------------------
  const before = { rows: h.rows(), seqs: h.drawnSeqs(), pending: h.state("clarifyPendingCount()") };
  store.ask({
    key: "clarify:job-new:prompt-new",
    requestId: "prompt-new",
    jobId: "job-new",
    thread: "thread-new",
    agent: "the clarify gate's agent new",
    tree: "wt-clarify-new",
    assistantId: "assistant-3",
    assistantName: "Assistant #3",
    question: "Question 401: the reader should see this counted, not inserted",
    choices: CHOICES,
    askedAt: iso(Date.now() + 5_000),
  });
  parked.set(401, { id: "job-new", status: "waiting", thread: "thread-new", question: { key: "clarify:job-new:prompt-new" } });
  await h.ctx.clarifyHistoryRefreshCount();
  const after = { rows: h.rows(), seqs: h.drawnSeqs(), pending: h.state("clarifyPendingCount()") };
  ok("a card asked while the list is open raises the header badge", after.pending === before.pending + 1, `${before.pending} to ${after.pending} waiting`);
  ok("and the popup head says how many arrived", h.nodes.fresh.hidden === false && /^1 new - include$/.test(h.nodes.fresh.textContent), JSON.stringify(h.nodes.fresh.textContent));
  ok("the list did not move: same rows, same order", after.rows === before.rows && JSON.stringify(after.seqs) === JSON.stringify(before.seqs), `${after.rows} rows, first ${after.seqs[0]}`);
  ok("the new card is NOT a row while the list is open", !after.seqs.includes(401), `seqs ${after.seqs.slice(0, 3).join(",")} ... ${after.seqs.slice(-1)}`);

  // ---- 4. a row resolved elsewhere keeps its row, tagged ---------------------------------------------------------
  const rowSeq = 399;
  const rowIndex = h.drawnSeqs().indexOf(rowSeq);
  store.answered("clarify:job-399:prompt-399", { answer: "only the agent", at: iso(NOW + 6_000) });
  await h.ctx.clarifyHistoryRefreshCount();
  const resolved = { rows: h.rows(), seqs: h.drawnSeqs(), html: h.nodes.list.innerHTML };
  ok("a row resolved elsewhere keeps its place", resolved.rows === before.rows && resolved.seqs[rowIndex] === rowSeq, `row ${rowSeq} still at index ${resolved.seqs.indexOf(rowSeq)}`);
  const taggedRow = resolved.html.split('class="ch-row').find((chunk) => chunk.includes(`data-seq="${rowSeq}"`)) || "";
  ok("and wears 'answered since you opened'", taggedRow.includes("data-ch-since") && taggedRow.includes("answered since you opened"), "the row's own tag line");
  ok("the answered row reads answered, not waiting", /^\s*is-answered/.test(taggedRow), "greyed in place");

  // ---- 5. an answer from a frozen row lands in that row ----------------------------------------------------------
  const answerSeq = 400;
  const answerIndex = h.drawnSeqs().indexOf(answerSeq);
  const landed = await h.ctx.clarifyHistoryAnswer(answerSeq, "the turn that asked");
  const answered = { rows: h.rows(), seqs: h.drawnSeqs(), html: h.nodes.list.innerHTML };
  const answeredRow = answered.html.split('class="ch-row').find((chunk) => chunk.includes(`data-seq="${answerSeq}"`)) || "";
  ok("an answer pressed on a frozen row is accepted", landed === true, "the one answer path took it");
  ok("and lands in that row, in place", answered.rows === before.rows && answered.seqs[answerIndex] === answerSeq && /^\s*is-answered/.test(answeredRow), `row ${answerSeq} at ${answered.seqs.indexOf(answerSeq)}, ${answered.rows} rows`);
  ok("a row the reader answered here is not tagged 'answered since you opened'", !answeredRow.includes("data-ch-since"), "the receipt is theirs");

  // THE HELD PAGE READ LANDS NOW: a stale page read (it predates every change above) must not move the list either.
  h.held.settle({ ok: true, status: 200, json: async () => ({ items: [], total: 400, kept: 400 }) });
  await tick();
  await tick();
  const settled = { rows: h.rows(), seqs: h.drawnSeqs() };
  ok("a page read landing late neither empties nor reorders the frozen list", settled.rows === before.rows && JSON.stringify(settled.seqs) === JSON.stringify(answered.seqs), `${settled.rows} rows`);
  h.held.on = false;

  // ---- 3. closing and reopening shows the new card --------------------------------------------------------------
  h.ctx.clarifyHistoryClose();
  await h.ctx.clarifyHistoryRefreshCount(); // the tick keeps warming while the popup is closed
  h.calls.length = 0;
  h.ctx.clarifyHistoryOpen();
  const reopened = { rows: h.rows(), seqs: h.drawnSeqs() };
  ok("closing and reopening shows the card that was counted", reopened.seqs.includes(401), `seq ${reopened.seqs[0]} first, ${reopened.rows} rows`);
  ok("and the include line is gone", h.nodes.fresh.hidden === true && h.nodes.fresh.textContent === "", JSON.stringify(h.nodes.fresh.textContent));
  const openSeq = reopened.seqs.indexOf(401);
  ok("the reopened list is the store's order, newest first", openSeq === 0, `the new card is row ${openSeq + 1}`);

  // ---- 7. the head rides the jobs frame hook, and starts no interval -------------------------------------------
  const frame = popupHarness();
  const listeners = new Map();
  frame.ctx.state = { es: { addEventListener: (name, fn) => listeners.set(name, fn) } };
  frame.ctx.clarifyHistoryHookStream();
  ok("the count read is wired to the event source the panel already streams", listeners.has("jobs"), "one debounced jobs listener, no new stream");
  frame.calls.length = 0;
  frame.timers.intervals = 0;
  listeners.get("jobs")();
  ok("a jobs frame schedules the read through the existing debounce", frame.calls.length === 0 && frame.timers.timeouts.length === 1, `${frame.timers.timeouts.length} timer(s), ${frame.calls.length} read(s) at the frame itself`);
  frame.flushTimeouts();
  await tick();
  const frameUrls = frame.calls.map((c) => c.url);
  ok("the debounced frame reads the light head, never the heavy page", frameUrls.length === 1 && frameUrls[0] === `/api/clarify/history?cards=1&head=${CLARIFY_HEAD_DEFAULT}`, frameUrls.join(" "));
  ok("the frame's read creates no interval of its own", frame.timers.intervals === 0, `${frame.timers.intervals} interval(s) started by the count read`);

  // ---- 6. the measurement: what the warm head costs the tick -----------------------------------------------------
  const urls = [
    ["?cards=1", "/api/clarify/history?cards=1"],
    ["?cards=1&head=50", `/api/clarify/history?cards=1&head=${CLARIFY_HEAD_DEFAULT}`],
    ["?head=50", `/api/clarify/history?head=${CLARIFY_HEAD_DEFAULT}`],
    ["?limit=50", "/api/clarify/history?limit=50"],
    ["(no limit)", "/api/clarify/history"],
  ];
  const SAMPLES = 21; // one cold + twenty warm
  // CPU IS MEASURED OVER A BATCH, NOT ONE READ. This host's process timer is quantised to the 16 ms tick, so a single
  // 2 ms read reports 0.00 and the next reports 16 - a per-read sample would be noise. One hundred reads of the same
  // request divide that error by a hundred.
  const CPU_BATCH = 100;
  const measured = new Map();
  for (const [label, url] of urls) {
    const times = [];
    let bytes = 0;
    for (let i = 0; i < SAMPLES; i += 1) {
      const started = process.hrtime.bigint();
      const out = await readRoute(url);
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      bytes = Buffer.byteLength(JSON.stringify(out.body), "utf8");
      if (i === 0) measured.set(`${label} cold`, { ms, bytes });
      else times.push(ms); // sample 0 is the cold one: the store's load and the JIT
    }
    times.sort((a, b) => a - b);
    const cpu0 = process.cpuUsage();
    for (let i = 0; i < CPU_BATCH; i += 1) await readRoute(url);
    const used = process.cpuUsage(cpu0);
    const cpuMs = (used.user + used.system) / 1000 / CPU_BATCH;
    measured.set(label, { ms: times[Math.floor(times.length / 2)], min: times[0], max: times[times.length - 1], cpuMs, bytes });
  }
  console.log("");
  console.log(`MEASURED  the tick's read and the page it no longer waits for: ${SAMPLES} samples each (1 cold, ${SAMPLES - 1} warm) for time and bytes,`);
  console.log(`          ${CPU_BATCH} reads each for CPU (this host's timer is quantised to 16 ms, so one read cannot be timed), 400 row store`);
  for (const [label, m] of measured) {
    const cpu = m.cpuMs === undefined ? "" : `  ${m.cpuMs.toFixed(2).padStart(6)} ms CPU/read`;
    console.log(
      `  ${label.padEnd(18)} ${String(m.bytes).padStart(9)} bytes  ${m.ms.toFixed(2).padStart(7)} ms${cpu}${m.min === undefined ? "  (cold)" : `  median of ${SAMPLES - 1} (min ${m.min.toFixed(2)}, max ${m.max.toFixed(2)})`}`,
    );
  }
  const tickBefore = measured.get("?cards=1");
  const tickNow = measured.get("?cards=1&head=50");
  const page = measured.get("?limit=50");
  const whole = measured.get("(no limit)");
  const addedBytes = tickNow.bytes - tickBefore.bytes;
  const addedMs = tickNow.ms - tickBefore.ms;
  const addedCpu = (tickNow.cpuMs || 0) - (tickBefore.cpuMs || 0);
  ok(
    "the tick's added cost is the head, and it is small",
    addedBytes > 0 && addedBytes < page.bytes / 2,
    `+${addedBytes} bytes (+${((addedBytes / page.bytes) * 100).toFixed(1)}% of the page), +${addedMs.toFixed(2)} ms and +${addedCpu.toFixed(2)} ms CPU per read, warm median of ${SAMPLES - 1}`,
  );
  ok(
    "the added CPU per tick is a fraction of a frame",
    addedCpu >= 0 && addedCpu < 16,
    `+${addedCpu.toFixed(2)} ms CPU against the 16 ms a 60 Hz frame has`,
  );
  ok(
    "the tick read is still far smaller than the page an open used to wait for",
    tickNow.bytes * 2 < page.bytes && tickNow.bytes * 10 < whole.bytes,
    `${tickNow.bytes} bytes against ${page.bytes} (page) and ${whole.bytes} (store)`,
  );
  ok("the head read itself is a light projection, not the page", measured.get("?head=50").bytes * 2 < page.bytes, `${measured.get("?head=50").bytes} bytes against ${page.bytes}`);

  console.log("");
  console.log(`${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ""}`);
  return failures;
}

let code = 1;
try {
  code = await main();
} catch (e) {
  checks += 1;
  failures += 1;
  console.log(`FAIL  the run threw: ${String((e && e.stack) || e)}`);
  code = failures;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(code ? 1 : 0);
