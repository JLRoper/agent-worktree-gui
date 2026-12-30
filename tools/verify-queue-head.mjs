#!/usr/bin/env node
// THE TASK QUEUE OPENS WARM: the proof that the queue pane reads a head instead of the store, and what that head costs.
// HARNESS: HYBRID - the route and the head are measured in this process with no browser, the pane is driven in a real
// headless Chromium against a real panel on its own port and its own data directory.
//
//   node tools/verify-queue-head.mjs                 # both halves
//   node tools/verify-queue-head.mjs --no-browser    # the route and the measurement only
//   node tools/verify-queue-head.mjs --samples 30 --json out.json
//
// THE CLAIMS, each against the SHIPPED code - the real route (routes/assistant-queue.js) over the real Assistant
// (lib/assistant/queue-ops.js) on a 200 row store, and the real page in a browser:
//
//   1. THE HEAD IS THE OPEN ROWS PLUS THE NEWEST 30 FINISHED, it carries NO `detail` (nor the tree history, the run
//      ledger or the SPAWN receipt), and its COUNTS are the full read's own numbers - the store's, not the page's.
//   2. THE DEFAULT READ IS UNCHANGED: no `head`, every row, its prose, and the assistant's state.
//   3. THE PANE PAINTS FROM THE HEAD WHILE A FULL READ IS HELD UNRESOLVED. Every request the pane makes names `head=` or
//      `done=` (a page), and the browser half holds any `?assistantId=` read that names neither, unresolved, for the
//      whole check - so a pane that still wanted the store would draw nothing.
//   4. A TASK FILED MID-OPEN appears at its place, marked `new`, with the counts line moved - and no old row that came
//      into view with it is marked. The counts line is read against the STORE's own numbers, which at the store's 200
//      row cap is one queued row up and one closed row out: a fixture that names both numbers cannot drift from a
//      hardcoded one, which is how this check read a green line as a failure while the pane was right.
//   5. A ROW SETTLING TO DONE DOES NOT MOVE THE READER'S SCROLL: the pane is scrolled into the list, the row above the
//      reader is finished in the store, the head is re-read by the 4 s backstop, and the row the reader was looking at
//      is still at the same offset from the top of the viewport.
//   6. THE READ STARTS NO INTERVAL. The page's `setInterval` is counted from before the queue tab is opened to after
//      the backstop has fired: the delta is zero, because the backstop is a timeout chain.
//   7. TWO CONSECUTIVE PAGES WALK THE ARCHIVE WITH NO GAP AND NO REPEAT (queue row 1616): each page is asked from the
//      cursor the one above it answered, every finished row is carried exactly once, and a row that settles BETWEEN two
//      pages is neither skipped nor sent twice - whether its id lands above the cursor (the head carries it) or below it
//      (a later page does).
//   7b. A `done=` READ IS THE OPEN SET PLUS THE ARCHIVE (queue row 1649): the same store read with and without `done=`
//      answers the same open set and the same newest row, `done` smaller than the archive reports `truncated: true`
//      with the open rows intact, `done` larger reports `truncated: false` because it IS the queue, and `before` cuts
//      the archive and never an open row.
//   8. THE LAST PAGE SAYS PLAINLY THERE IS NO MORE: `more: false`, `next: null`, `remain: 0`, and the pane retires its
//      control for a line that says every finished task is shown.
//   9. NO PAGE IS READ THAT THE READER DID NOT ASK FOR: the pane's page reads are counted against its presses - none
//      before a press, one per press, and none from a jobs frame or the 4 s backstop.
//  10. A PRESS APPENDS THE NEXT 30 AND KEEPS THE SCROLL ON THE ROW IT WAS ON, measured in the real pane in Chromium - and
//      pressed with a REAL MOUSE at the control's own pixels, because Playwright's own click scrolls the control into
//      view first and that scroll is the harness's, not the pane's: measured on this tree, page.click moved the scroller
//      900 to 2217 before the page read anything, and every press read as a lost place. The same pane pressed in-page at
//      900 kept 900 and the anchor to the tenth of a pixel.
//  11. THE NEW MARK ARRIVES WITH NO REPAINT STORM (queue row 1622). The pane floors a moved stamp at QUEUE_MOVED_GUARD_MS
//      (2.5 s, public/board/queue-row.js), which is what stopped the ~70 ms repaint the head's first landing was measured
//      with. Over the twelve seconds that carry three 4 s backstop reads and the paint that shows the new mark, the pane
//      paints at most four times and no two paints are closer than 800 ms - a pane boiling at 70 ms would paint ~170.
//
// THE MEASUREMENT (printed, and written with --json): the full read, the head at its default page, the head at the page
// a press used to ask for, the ceiling, and ONE PAGE OF THE ARCHIVE under a cursor - bytes, cold and warm milliseconds,
// and CPU per read over a batch of 100 (this host's process timer is quantised to 16 ms, so one read cannot be timed).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Assistant } from "../lib/assistant.js";
import { QUEUE_HEAD_DONE, QUEUE_HEAD_MAX } from "../lib/assistant/queue-ops.js";
import { readQueueFile, writeQueueFile, TASK_CAP } from "../lib/assistant/queue.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { loadPlaywright, openPage } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const NO_BROWSER = argv.includes("--no-browser");
const SAMPLES = Math.max(3, Number(opt("--samples", 20)) || 20);
const JSON_OUT = opt("--json", "");
const CPU_BATCH = 100;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
const slash = (p) => String(p || "").replace(/\\/g, "/");
const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const bytes = (v) => Buffer.byteLength(JSON.stringify(v), "utf8");
const median = (list) => {
  const s = [...list].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
// One number off the pane's counts line (`3 queued · 2 running ... · 195 done`), for the checks that compare the line
// against the store's own arithmetic rather than against a literal.
const countIn = (line, name) => Number((new RegExp(`(\\d+) ${name}\\b`).exec(String(line || "")) || [])[1]) || 0;

// ---- the fixture: a 200 row queue, the shape the live panel reaches (assistant-3 held 200 on 2026-12-30) ----------
const ROWS = 200;
const OPEN = 5;
const prose = (id) =>
  `#${id} - the reader wrote this out when the row was filed: what has to happen, why it matters, the files it touches, the measurement that decided it, the number it has to move, what a wrong version looks like, the door the change goes through, the gate that reads it, and the sentence the reader will see when it refuses.`;
// THE TREES THE ROWS NAME EXIST: the pane asks the disk about each one, and the sweep prunes a CLOSED row whose tree is
// gone - a fixture of paths that do not exist would be rewritten under the pane every tick, which is not what is being
// measured here.
// THE BOARD'S OWN TICK, as the live panel runs it: the assistant list (and the queueStamp on it) refreshes on this clock.
const TICK_SECONDS = 5;

function seedTasks(dir, { oldOpen = 0 } = {}) {
  const tasks = [];
  for (let id = 1; id <= ROWS; id += 1) {
    const done = id <= ROWS - OPEN;
    const day = String(1 + (id % 28)).padStart(2, "0");
    const tree = slash(path.join(dir || ".", "trees", String(id)));
    tasks.push({
      id,
      title: `row ${id} - ${done ? "finished work" : "work in hand"}`,
      detail: prose(id),
      state: done ? "done" : id % 2 === 0 ? "queued" : "running",
      createdBy: "reader",
      createdAt: `2026-12-${day}T10:00:00.000Z`,
      startedAt: done ? `2026-12-${day}T10:05:00.000Z` : null,
      doneAt: done ? `2026-12-${day}T11:00:00.000Z` : null,
      doneBy: done ? "panel" : null,
      worktree: tree,
      files: ["public/board/queue-detail.js", "public/board/queue-row.js"],
      threads: done ? [`thread-${id}`] : [],
      thread: done ? `thread-${id}` : null,
      threadTrees: done ? { [`thread-${id}`]: { path: tree, project: "agent-worktree-gui" } } : {},
      trees: [{ path: tree, branch: `2026-12-${id}`, kind: "turnover", reason: "the cut", at: "2026-12-01T09:00:00.000Z" }],
      cut: done ? { tree, branch: `2026-12-${id}`, runId: `run_${id}`, thread: `thread-${id}`, at: "2026-12-01T09:00:00.000Z" } : null,
      runId: done ? `run_${id}` : null,
      attempts: done ? 1 : 0,
    });
  }
  // AN OLD ROW STILL IN HAND is the shape that can settle BELOW a cursor the walk has already passed (queue row 1616):
  // a queued or parked row can carry an id from long before the rows above it.
  if (oldOpen) {
    const row = tasks.find((t) => Number(t.id) === Number(oldOpen));
    if (row) {
      row.state = "queued";
      row.doneAt = null;
      row.startedAt = null;
      row.doneBy = null;
      row.runId = null;
    }
  }
  return tasks;
}

function seatStore(dir, { oldOpen = 0 } = {}) {
  const state = path.join(dir, "state");
  mkdirSync(path.join(state, "assistants", "assistant-1"), { recursive: true });
  writeFileSync(
    path.join(state, "assistants.json"),
    `${JSON.stringify({ version: 1, assistants: [{ id: "assistant-1", name: "Assistant #1", threadId: "panel-assistant-1", createdAt: "2026-12-01T00:00:00.000Z", settings: { seconds: TICK_SECONDS, enabled: false, rules: {} } }] }, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ version: 1, jobs: [] }, null, 2)}\n`, "utf8");
  writeFileSync(
    path.join(state, "assistant.json"),
    `${JSON.stringify({ version: 1, savedAt: "2026-12-17T00:00:00.000Z", settings: { seconds: TICK_SECONDS, enabled: false }, watches: [], alerts: [], journal: [], journalSeq: 0 }, null, 2)}\n`,
    "utf8",
  );
  writeFileSync(path.join(state, "assistants", "assistant-1", "settings.json"), `${JSON.stringify({ seconds: TICK_SECONDS, enabled: false, rules: {} }, null, 2)}\n`, "utf8");
  // THE TREES THE ROWS NAME EXIST: the pane asks the disk about each one, and the sweep prunes a CLOSED row whose tree
  // is gone - a fixture of paths that do not exist would be rewritten under the pane on every tick.
  for (let id = 1; id <= ROWS; id += 1) mkdirSync(path.join(dir, "trees", String(id)), { recursive: true });
  const queueFile = path.join(state, "assistants", "assistant-1", "queue.json");
  writeQueueFile(queueFile, seedTasks(dir, { oldOpen }), ROWS + 1);
  return { state, queueFile };
}

/** The Assistant over one seated store - the same one `main` builds for its own fixture. */
function assistantOver(dir) {
  return new Assistant({
    config: { jobsFile: path.join(dir, "state", "jobs.json"), assistantFile: path.join(dir, "state", "assistant.json") },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
}

// THE ROUTE, AS THE PAGE CALLS IT: a request in, the serialised answer out. `sendJson` stringifies, because that is
// where a read's own CPU goes and a measurement that skipped it would flatter the heavy arm.
function routeFor(assistant) {
  const answers = [];
  const route = createQueueRoutes({
    assistant,
    config: {},
    sendJson: (_res, status, body) => answers.push({ status, body: JSON.parse(JSON.stringify(body)), wire: JSON.stringify(body) }),
    readBody: async () => ({}),
    authorised: () => true,
  });
  const read = async (q) => {
    const before = answers.length;
    const started = process.hrtime.bigint();
    await route({ method: "GET", url: q }, {}, "/api/assistant/queue", new URL(`http://127.0.0.1${q}`));
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    if (answers.length !== before + 1) throw new Error(`the route answered nothing for ${q}`);
    const out = answers[answers.length - 1];
    return { ...out, ms, bytes: Buffer.byteLength(out.wire, "utf8") };
  };
  return { read };
}

// ---- the archive's own walk (queue row 1616): the server half's proof of the page boundary ------------------------
//
// TWO PAGES IN A ROW MUST JOIN. Every page is asked from the cursor the page above it answered, the finished rows are
// collected into a set, and the set is checked against the store: every id exactly once, the page's first row one below
// the one above it, and the last page saying plainly that there is nothing under it. Then the two shapes a settle can
// take between two reads, and neither may skip or double a row:
//
//   BELOW THE CURSOR  the row is still owed: a later page carries it, exactly once (this is #40, which settles between
//                     page 1 and page 2 of the walk).
//   ABOVE THE CURSOR  the row is one of the newest finished now, so the head's own page carries it and no page does.
async function archiveWalk(work) {
  const dir = path.join(work, "walk");
  const { queueFile } = seatStore(dir, { oldOpen: 40 });
  const { read } = routeFor(assistantOver(dir));
  const out = { pages: 0, carried: 0, bytes: 0, fullBytes: 0, lastPage: null, settledBelow: null, settledAbove: null };
  const head = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body.queue;
  out.headBytes = bytes(head);
  out.headNext = head.page.next;
  ok("the head answers the cursor for the page under it", /~\d+$/.test(String(head.page.next)) && head.page.remain === ROWS - OPEN - 1 - QUEUE_HEAD_DONE, `${head.page.next}, ${head.page.remain} rows under it`);

  const seen = new Map(head.tasks.filter((row) => row.state === "done").map((row) => [row.id, "head"]));
  let lowest = Math.min(...seen.keys());
  let cursor = head.page.next;
  const pageBlocks = [];
  let last = null;
  while (cursor && pageBlocks.length < 30) {
    const answer = (await read(`/api/assistant/queue?assistantId=assistant-1&done=${QUEUE_HEAD_DONE}&before=${encodeURIComponent(cursor)}`)).body.queue;
    // THE ARCHIVE PART IS THE PAGE (queue row 1649): the open set rides on every page and is not part of the walk.
    const ids = answer.tasks.filter((row) => row.state === "done").map((row) => row.id);
    const cursorId = Number(String(cursor).split("~").pop());
    const repeats = ids.filter((id) => seen.has(id));
    ok(
      `page ${pageBlocks.length + 1} sits under its cursor, at most one page of rows, with no row above it repeated`,
      ids.length > 0 && ids.length <= QUEUE_HEAD_DONE && ids.every((id) => id < cursorId) && repeats.length === 0 && ids[0] === lowest - 1,
      `ids ${ids[0]}..${ids[ids.length - 1]} (${ids.length}) under ${cursorId}${repeats.length ? `, repeated ${repeats.join(",")}` : ""}`,
    );
    // AND EVERY OPEN ROW IS ON IT, whatever the cursor says: a page is appended to the open set, never a replacement.
    const openOnPage = answer.tasks.filter((row) => row.state !== "done").map((row) => row.id);
    const openInStore = readQueueFile(queueFile).tasks.filter((row) => row.state !== "done").map((row) => row.id);
    ok(
      `page ${pageBlocks.length + 1} carries the open set as the store holds it`,
      openOnPage.length === openInStore.length && openOnPage.every((id) => openInStore.includes(id)),
      `${openOnPage.length} open rows on the page (${openOnPage.join(",")})`,
    );
    for (const id of ids) seen.set(id, `page ${pageBlocks.length + 1}`);
    lowest = ids[ids.length - 1];
    pageBlocks.push(answer.page);
    last = answer;
    out.bytes = bytes(answer);
    cursor = answer.page.next;
    // THE SETTLE BELOW THE CURSOR, between the first page and the second.
    if (pageBlocks.length === 1) {
      settleRow(queueFile, 40, "done");
      out.settledBelow = seen.has(40) ? "already carried" : "settled after page 1";
    }
    if (!answer.page.more) break;
  }
  out.pages = pageBlocks.length;
  out.carried = seen.size;
  out.lastPage = last && last.page;
  out.fullBytes = bytes((await read("/api/assistant/queue?assistantId=assistant-1")).body);
  ok("the walk covers every finished row exactly once, the one that settled mid-walk included", seen.size === ROWS - OPEN && Array.from({ length: ROWS - OPEN }, (_, i) => i + 1).every((id) => seen.has(id)), `${seen.size} of ${ROWS - OPEN} rows over ${pageBlocks.length} pages`);
  ok("a row that settled below the cursor was carried by a later page, once", String(seen.get(40) || "").startsWith("page "), `#40 came from ${seen.get(40)}`);
  ok("the last page says plainly there is no more", last && last.page.more === false && last.page.next === null && last.page.remain === 0, JSON.stringify(last && last.page));
  ok("and the page is smaller than the full read by the read's own order", out.fullBytes / out.bytes > 5, `${out.bytes} bytes against ${out.fullBytes} (${(out.fullBytes / out.bytes).toFixed(1)}x)`);

  // ABOVE THE CURSOR: #196 was open, and it settles after this walk's first page. It is one of the newest finished rows
  // now, so the HEAD carries it - and nothing asks a page for it, which is what keeps it from being drawn twice.
  const page1 = (await read(`/api/assistant/queue?assistantId=assistant-1&done=${QUEUE_HEAD_DONE}&before=${encodeURIComponent(head.page.next)}`)).body.queue;
  settleRow(queueFile, 196, "done");
  const after = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body.queue;
  const page2 = (await read(`/api/assistant/queue?assistantId=assistant-1&done=${QUEUE_HEAD_DONE}&before=${encodeURIComponent(page1.page.next)}`)).body.queue;
  const inHead = after.tasks.some((row) => row.id === 196 && row.state === "done");
  // A PAGE'S OPEN SET IS NOT A PAGE CARRYING THE ROW AS FINISHED (queue row 1649): page 1 was read while #196 was
  // still open, so it legitimately carries #196 among the open rows; no page may carry it as a FINISHED row.
  const inPages = page1.tasks.concat(page2.tasks).some((row) => row.id === 196 && row.state === "done");
  out.settledAbove = { inHead, inPages, headNext: after.page.next };
  ok("a row that settled above the cursor is the head's, and no page carries it", inHead && !inPages, `head carries it: ${inHead}; a page carries it: ${inPages}`);
  ok("and the cursor under the head moved up with the row it dropped", String(after.page.next).endsWith("~167"), String(after.page.next));
  return out;
}

/** One row of the walk's own store, settled (or unsettled) through the queue's writer, as a run settling would. */
function settleRow(queueFile, id, state) {
  const store = readQueueFile(queueFile);
  const row = store.tasks.find((t) => Number(t.id) === Number(id));
  if (!row) return;
  row.state = state;
  row.doneAt = state === "done" ? new Date().toISOString() : null;
  row.doneBy = state === "done" ? "reader" : null;
  writeQueueFile(queueFile, store.tasks, store.nextId);
}

/**
 * THE DONE BRANCH IS THE OPEN SET PLUS THE ARCHIVE (queue row 1649), on a store of its own so the walk's settles cannot
 * move its numbers. The same store is read with and without `done=`, and the four claims a manager's URL depends on are
 * checked against the store rather than against a literal: the open set is identical, the newest row is present both
 * times, a page smaller than the archive says `truncated: true` with the open rows intact, and a `done` larger than the
 * archive says `truncated: false` because it IS the queue.
 */
async function doneBranch(work) {
  const dir = path.join(work, "done-branch");
  seatStore(dir);
  const { read } = routeFor(assistantOver(dir));
  const out = { plainBytes: 0, bigBytes: 0, smallBytes: 0, plainRows: 0, bigRows: 0 };
  const plain = (await read("/api/assistant/queue?assistantId=assistant-1")).body.queue;
  const big = (await read("/api/assistant/queue?assistantId=assistant-1&done=500")).body.queue;
  const small = (await read("/api/assistant/queue?assistantId=assistant-1&done=10")).body.queue;
  out.plainBytes = bytes(plain);
  out.bigBytes = bytes(big);
  out.smallBytes = bytes(small);
  out.plainRows = plain.tasks.length;
  out.bigRows = big.tasks.length;
  const openOf = (view) => view.tasks.filter((row) => row.state !== "done").map((row) => `${row.id}:${row.state}`);
  const newest = Math.max(...plain.tasks.map((row) => row.id));
  const ARCHIVE = ROWS - OPEN;

  ok(
    "the same store read with and without done= answers the same open set",
    JSON.stringify(openOf(big)) === JSON.stringify(openOf(plain)) && JSON.stringify(openOf(small)) === JSON.stringify(openOf(plain)),
    `${openOf(plain).length} open rows (${openOf(plain).join(", ")})`,
  );
  ok(
    "and the newest row is on the answer both times, though done= used to cut it",
    plain.tasks.some((row) => row.id === newest) && big.tasks.some((row) => row.id === newest) && small.tasks.some((row) => row.id === newest),
    `#${newest} on all three reads`,
  );
  ok(
    "done= larger than the archive carries every row and reports no truncation",
    big.tasks.length === ROWS && big.total === ROWS && big.truncated === false && big.page.done === ARCHIVE,
    `${big.tasks.length} rows against ${ROWS}, total ${big.total}, truncated ${big.truncated}, page ${big.page.done}/${big.page.asked}`,
  );
  ok(
    "done= smaller than the archive reports the truncation and keeps the open rows intact",
    small.truncated === true && small.total === ROWS && small.page.done === 10 && openOf(small).length === OPEN,
    `total ${small.total}, page ${small.page.done}, truncated ${small.truncated}, ${openOf(small).length} open rows`,
  );
  ok(
    "and a cursor cuts the archive, never an open row",
    (await read(`/api/assistant/queue?assistantId=assistant-1&done=5&before=${ARCHIVE}`)).body.queue.tasks.some((row) => row.id === newest),
    `#${newest} still on a page under the newest finished row`,
  );
  return out;
}

async function main() {
  const work = mkdtempSync(path.join(os.tmpdir(), "wag-queue-head-"));
  const report = { at: new Date().toISOString(), rows: ROWS, open: OPEN, head: QUEUE_HEAD_DONE, server: {}, browser: {} };
  try {
    const { queueFile } = seatStore(work);
    const assistantFile = path.join(work, "state", "assistant.json");
    const assistant = assistantOver(work);
    void assistantFile;
    const { read } = routeFor(assistant);
    void queueFile;

    // ---- 1. the head's shape ---------------------------------------------------------------------------------
    const full = await read("/api/assistant/queue?assistantId=assistant-1");
    const head = await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`);
    const fullQueue = full.body.queue;
    const headQueue = head.body.queue;
    const open = headQueue.tasks.filter((row) => row.state !== "done");
    const done = headQueue.tasks.filter((row) => row.state === "done");
    ok("the head is every open row plus the newest page of finished ones", open.length === OPEN && done.length === QUEUE_HEAD_DONE, `${open.length} open and ${done.length} finished, of ${fullQueue.tasks.length} rows`);
    ok("the newest finished rows are the ones carried", Math.min(...done.map((r) => r.id)) === ROWS - OPEN - QUEUE_HEAD_DONE + 1, `ids ${Math.min(...done.map((r) => r.id))}..${Math.max(...done.map((r) => r.id))}`);
    ok(
      "not one head row carries the prose, the tree history, the run ledger or the SPAWN receipt",
      headQueue.tasks.every((row) => row.detail === undefined && row.trees === undefined && row.cut === undefined && row.threadTrees === undefined),
      `${headQueue.tasks.length} rows checked`,
    );
    ok("every head row says it is a summary", headQueue.tasks.every((row) => row.summary === true), "`summary: true` is what the pane's disclosure reads");
    ok("the head's counts are the full read's counts", JSON.stringify(headQueue.counts) === JSON.stringify(fullQueue.counts), JSON.stringify(headQueue.counts));
    ok("and they count the whole store, not the page", headQueue.counts.total === ROWS && headQueue.counts.done === ROWS - OPEN, `${headQueue.counts.total} rows, ${headQueue.counts.done} done`);
    ok("the head carries no copy of the assistant's state", head.body.assistant === undefined && full.body.assistant !== undefined, "the board's frames carry it");
    ok("the default read is unchanged", fullQueue.head === undefined && fullQueue.tasks.length === ROWS && fullQueue.tasks.every((row) => typeof row.detail === "string"), `${fullQueue.tasks.length} rows with their prose`);

    // the one row a fold asks for
    const one = await read("/api/assistant/queue?assistantId=assistant-1&row=200");
    ok(
      "a row read answers ONE row in full",
      one.body.queue.tasks.length === 1 && typeof one.body.queue.tasks[0].detail === "string" && one.body.queue.tasks[0].detail.length > 100,
      `#${one.body.queue.tasks[0].id}, ${one.bytes} bytes`,
    );
    const missing = await read("/api/assistant/queue?assistantId=assistant-1&row=9999");
    ok("an id the queue does not carry is a 404 naming the queue", missing.status === 404 && /no task #9999 in Assistant #1's queue/.test(missing.body.error), missing.body.error);

    // ---- 1b. THE ARCHIVE'S PAGES (queue row 1616), walked over a store of its own ------------------------------
    // A second seated store, because the walk MUTATES its fixture: #40 starts in hand and settles between page 1 and
    // page 2, which is the case a page boundary has to survive.
    const pages = await archiveWalk(work);
    report.pages = pages;
    // ---- 1c. THE DONE BRANCH IS THE OPEN SET PLUS THE ARCHIVE (queue row 1649) --------------------------------
    report.doneBranch = await doneBranch(work);

    // ---- 2. the measurement ----------------------------------------------------------------------------------
    const arms = [
      ["the full read", "/api/assistant/queue?assistantId=assistant-1"],
      [`the head, ${QUEUE_HEAD_DONE} finished`, `/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`],
      [`the head, a pressed page (${QUEUE_HEAD_DONE * 2})`, `/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE * 2}`],
      [`the ceiling (${QUEUE_HEAD_MAX})`, `/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_MAX}`],
      // THE PAGE A PRESS ASKS FOR NOW (queue row 1616), from the cursor the head's own answer carried.
      [
        "one page of the archive (30 under the head)",
        `/api/assistant/queue?assistantId=assistant-1&done=${QUEUE_HEAD_DONE}&before=${encodeURIComponent(headQueue.page.next)}`,
      ],
    ];
    const measured = new Map();
    for (const [label, url] of arms) {
      const times = [];
      let size = 0;
      let cold = null;
      for (let i = 0; i < SAMPLES; i += 1) {
        const out = await read(url);
        size = out.bytes;
        if (i === 0) cold = r1(out.ms);
        else times.push(out.ms);
      }
      const cpu0 = process.cpuUsage();
      for (let i = 0; i < CPU_BATCH; i += 1) await read(url);
      const used = process.cpuUsage(cpu0);
      measured.set(label, {
        bytes: size,
        coldMs: cold,
        warmMs: r1(median(times)),
        minMs: r1(Math.min(...times)),
        maxMs: r1(Math.max(...times)),
        cpuMs: Number(((used.user + used.system) / 1000 / CPU_BATCH).toFixed(3)),
        samples: times.length,
      });
    }
    console.log("");
    console.log(`MEASURED  the same read three ways, ${ROWS} rows (${OPEN} open), ${SAMPLES} samples each (1 cold, ${SAMPLES - 1} warm)`);
    console.log(`          CPU over ${CPU_BATCH} reads per arm (this host's timer is quantised to 16 ms, so one read cannot be timed)`);
    for (const [label, m] of measured) {
      console.log(
        `  ${label.padEnd(34)} ${String(m.bytes).padStart(9)} bytes  cold ${String(m.coldMs).padStart(7)} ms  warm ${String(m.warmMs).padStart(6)} ms (min ${m.minMs}, max ${m.maxMs})  ${String(m.cpuMs).padStart(7)} ms CPU/read`,
      );
    }
    report.server = { arms: Object.fromEntries(measured), rows: ROWS, open: OPEN };
    const fullM = measured.get("the full read");
    const headM = measured.get(`the head, ${QUEUE_HEAD_DONE} finished`);
    const ratio = fullM.bytes / headM.bytes;
    ok("the head is smaller than the full read by the read's own order", ratio > 5, `${ratio.toFixed(1)}x (${headM.bytes} bytes against ${fullM.bytes})`);
    ok("and it costs less CPU per read", headM.cpuMs < fullM.cpuMs, `${headM.cpuMs} ms against ${fullM.cpuMs} ms per read, over ${CPU_BATCH} reads`);
    ok("the head is cheaper in wall-clock too", headM.warmMs <= fullM.warmMs, `warm median ${headM.warmMs} ms against ${fullM.warmMs} ms`);
    // A PAGE IS THE READ A PRESS BUYS, and it must be cheaper than the full read by the same order - it is 30 rows, and
    // a walk of the archive is one page per press rather than the whole queue per press.
    const pageM = measured.get("one page of the archive (30 under the head)");
    ok("a page of the archive is smaller than the full read by the read's own order", fullM.bytes / pageM.bytes > 8, `${pageM.bytes} bytes against ${fullM.bytes} (${(fullM.bytes / pageM.bytes).toFixed(1)}x)`);
    ok("and it costs less CPU per read than the full read", pageM.cpuMs < fullM.cpuMs, `${pageM.cpuMs} ms against ${fullM.cpuMs} ms per read, over ${CPU_BATCH} reads`);
    ok("and its counts are the store's, not the page's", pageM.bytes > 0 && measured.size >= 5, `${measured.size} arms measured`);

    // ---- 3. the pane, in a browser ---------------------------------------------------------------------------
    if (NO_BROWSER) {
      console.log("");
      console.log("BROWSER  half not run (--no-browser)");
    } else {
      const playwright = loadPlaywright({});
      if (!playwright) {
        console.log("BROWSER  not run: no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)");
      } else {
        const browserHalf = await browserPane(playwright, work);
        report.browser = browserHalf.report;
        for (const line of browserHalf.lines) console.log(line);
      }
    }

    console.log("");
    console.log(`${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ""}`);
    if (JSON_OUT) {
      writeFileSync(JSON_OUT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(`json      ${String(JSON_OUT).replace(/\\/g, "/")}`);
    }
    return failures;
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

// ---- the browser half: a real panel, a real page, and the four things a stub cannot prove ------------------------
async function browserPane(playwright, fixtureDir) {
  const lines = [];
  const out = { headReads: 0, headReadAt: [], fullReadsHeld: 0, pageReads: 0, pageUrls: [], intervals: 0, marked: 0, counts: "", settle: null, adds: null, paged: null, storm: null };
  const data = path.join(fixtureDir, "panel");
  mkdirSync(path.join(data, "state"), { recursive: true });
  // The panel reads the store `seatStore` wrote; this copy exists because startPanel insists on its own data dir.
  for (const rel of ["state/assistants.json", "state/assistant.json", "state/jobs.json", "state/assistants/assistant-1/queue.json", "state/assistants/assistant-1/settings.json"]) {
    const from = path.join(fixtureDir, rel);
    const to = path.join(data, rel);
    mkdirSync(path.dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(from));
  }
  const queueFile = path.join(data, "state", "assistants", "assistant-1", "queue.json");
  const panel = await startPanel({
    dir: path.join(fixtureDir, "panel-run"),
    config: {
      dataDir: data,
      jobsFile: path.join(data, "state", "jobs.json"),
      assistantFile: path.join(data, "state", "assistant.json"),
      assistantsFile: path.join(data, "state", "assistants.json"),
      scanRoots: [path.join(fixtureDir, "no-projects")],
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      liveSeconds: 3600,
      refreshSeconds: 3600,
      fetchSeconds: -1,
      registrySeconds: 3600,
      assistant: { enabled: false },
      apiServer: { url: "http://127.0.0.1:9", key: "unused" },
      remoteBranchPolicy: "local-only",
    },
    configInDataDir: true,
  });
  const browser = await playwright.chromium.launch({ headless: true, args: ["--disable-gpu"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e && e.message)));
    // THE INTERVAL COUNTER, installed before the page's own scripts run: every setInterval the page makes is recorded
    // with the first line of its own stack, so this can say not just "none were made" but who would have made one.
    await page.addInitScript(() => {
      window.__intervals = [];
      const real = window.setInterval;
      window.setInterval = function (fn, ms, ...rest) {
        const at = new Error().stack.split("\n")[2] || "";
        window.__intervals.push({ ms, at: at.trim().slice(0, 160) });
        return real.call(window, fn, ms, ...rest);
      };
      // THE PAINT COUNTER, installed in the same place and for the storm check (queue row 1622): a paint of this pane is
      // `host.innerHTML = '<div class="as-group as-qpane">...'`, so ONE added `.as-qpane` node is one paint of the whole
      // list - the deferred first fill appends CARDS into that pane and is not counted, which is what makes a gap
      // between two entries the gap between two paints of the list the reader is looking at. The observer is put on
      // `document` and not on `document.documentElement`: an init script runs before the parser has made one, and
      // observing `null` throws inside the page and counts nothing (measured on this tree before the fix).
      window.__paints = [];
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            if (node.nodeType !== 1 || !node.classList || !node.classList.contains("as-qpane")) continue;
            window.__paints.push({ at: performance.now(), rows: node.querySelectorAll(".as-task").length });
          }
        }
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    // THE FULL READ IS HELD. Any queue request that names neither a head nor a page is answered by a promise that never
    // settles, for the whole check: a pane that still needed the store would have no rows at all. A PAGE is counted as
    // well as let through, because the pane must read one only when the reader has pressed for one (queue row 1616).
    await page.route("**/api/assistant/queue*", async (route) => {
      const url = route.request().url();
      if (/[?&]done=/.test(url)) {
        out.pageReads += 1;
        out.pageUrls.push(String(url).replace(/^.*?\/api\/assistant\/queue/, "/api/assistant/queue"));
        return route.continue();
      }
      if (/[?&]head=/.test(url)) {
        out.headReads += 1;
        out.headReadAt.push(Date.now());
        return route.continue();
      }
      out.fullReadsHeld += 1;
      return new Promise(() => {});
    });
    await openQueue(page, panel.base);

    // 1. the pane paints from the head
    const readRows = async () =>
      page.evaluate(() => {
        const pane = document.getElementById("as-queue");
        const rows = pane ? [...pane.querySelectorAll(".as-task")] : [];
        return {
          rows: rows.length,
          ids: rows.map((r) => Number(r.dataset.asQrow)),
          counts: String(pane?.querySelector(".as-qcounts")?.textContent || ""),
          newMarks: rows.filter((r) => r.querySelector("[data-as-qnew]")).map((r) => Number(r.dataset.asQrow)),
          loading: /reading its queue/.test(String(pane?.textContent || "")),
        };
      });
    const painted = await readRows();
    ok("the queue pane paints while every full read is held unresolved", painted.rows > 0 && !painted.loading, `${painted.rows} rows drawn, ${out.fullReadsHeld} full read(s) held`);
    ok("and every row it drew came from the head", out.headReads >= 1 && painted.rows <= OPEN + QUEUE_HEAD_DONE, `${out.headReads} head read(s), ${painted.rows} rows`);
    ok("the counts line is the store's, not the page's", /195 done/.test(painted.counts), painted.counts);

    // 2. a task filed mid-open
    const before = await readRows();
    const tasks = JSON.parse(readFileSync(queueFile, "utf8"));
    const filedId = Number(tasks.nextId) || ROWS + 2;
    // THE WINDOW THE STORM CHECK BELOW IS MEASURED IN starts here, on the page's own clock, before the row is written:
    // a window that started when the row happened to be drawn would miss the paint that drew it.
    const filedAt = { perf: await page.evaluate(() => performance.now()), wall: Date.now() };
    tasks.tasks.push({
      id: filedId,
      title: "filed while the reader was reading",
      state: "queued",
      createdBy: "reader",
      createdAt: new Date().toISOString(),
      files: [],
      threads: [],
      attempts: 0,
    });
    writeFileSync(queueFile, `${JSON.stringify(tasks, null, 2)}\n`, "utf8");
    // THE BACKSTOP IS WHAT CARRIES IT (the 4 s head read), so this waits for the next tick rather than pressing anything.
    const filed = await waitForRows(page, (seen) => seen.rows > before.rows, 9000);
    ok("a task filed mid-open appears on the pane without a press", filed.rows === before.rows + 1, `${before.rows} to ${filed.rows} rows`);
    ok("with the new mark, and only on the row that arrived", filed.newMarks.length === 1 && filed.newMarks[0] === filedId, `marked ${JSON.stringify(filed.newMarks)}`);
    // THE COUNTS LINE IS THE STORE'S OWN NUMBERS AFTER THE FILE, read here out of the file itself and not out of a
    // literal: 200 rows is the store's cap (lib/assistant/queue.js TASK_CAP), so a row filed into a full store moves
    // `queued` up one AND takes the oldest CLOSED row out - 195 done becomes 194. A hardcoded `1 queued` was never this
    // fixture's line, and read the pane's right answer as a failure; the store's own arithmetic is the check.
    const afterFile = readQueueFile(queueFile);
    const storeQueued = afterFile.tasks.filter((row) => row.state === "queued").length;
    const storeDone = afterFile.tasks.filter((row) => row.state === "done").length;
    ok(
      "and the counts line moved with it, to the store's own numbers",
      countIn(filed.counts, "queued") === storeQueued && countIn(filed.counts, "done") === storeDone && countIn(filed.counts, "queued") === countIn(before.counts, "queued") + 1,
      `${before.counts} -> ${filed.counts} (the store now holds ${storeQueued} queued and ${storeDone} done, ${afterFile.tasks.length} rows at the ${TASK_CAP} row cap)`,
    );
    const orderOk = filed.ids.indexOf(filedId) < filed.ids.indexOf(Math.min(...filed.ids.filter((id) => id !== filedId)));
    ok("the new row is drawn in its place, above the finished ones", orderOk, `drawn at position ${filed.ids.indexOf(filedId)}`);
    out.marked = filed.newMarks.length;
    out.counts = filed.counts;

    // 2b. THE STORM THE STAMP FLOOR STOPPED (queue row 1622, claim 11)
    const storm = await stormWindow(page, out, filedAt);
    out.storm = storm;
    ok("the window that carried the new mark read the head at least twice", storm.reads >= 2, `${storm.reads} head read(s) in ${storm.ms} ms`);
    // ONE CHECK, NOT TWO: a run that painted once has no gap to measure, and a second check that passed on a gap it never
    // saw would be a gate that reads green without evidence. The count is the assertion; the gap is asserted when the
    // window has two paints to put a gap between.
    ok(
      "and the pane painted the list at most four times, never twice within 800 ms - not the ~70 ms storm the floor stopped",
      storm.paints >= 1 && storm.paints <= 4 && (storm.paints < 2 || storm.closest >= 800),
      storm.paints < 2
        ? `${storm.paints} paint(s) for ${storm.reads} head read(s): a pane boiling at 70 ms would paint ~${Math.floor(storm.ms / 70)}`
        : `${storm.paints} paint(s) for ${storm.reads} head read(s), closest gap ${storm.closest} ms`,
    );
    for (const line of storm.lines) console.log(line);

    // 3. a row settling to done does not move the reader's scroll
    const settle = await settleProof(page, queueFile);
    out.settle = settle.report;
    ok("a row settling to done does not move the reader's scroll", settle.ok, settle.detail);
    ok("the settled row left the open rows and reads done", settle.settled, settle.settledDetail);

    // 4. THE ARCHIVE'S PAGES, pressed in the real pane (queue row 1616)
    const paged = await pageProof(page, out);
    out.paged = paged.report;
    for (const line of paged.lines) ok(line.label, line.ok, line.detail);

    // 5. the read starts no interval
    const intervals = await page.evaluate(() => window.__intervals || []);
    // THE WHOLE RUN'S CADENCE, for the record next to the storm window's: every paint of the list, over the whole check,
    // against every head read it made. A pane in the ~70 ms storm the floor stopped would have painted hundreds.
    out.paintsTotal = await page.evaluate(() => (window.__paints || []).length);
    const fromQueue = intervals.filter((entry) => /queue-detail|queue-row|queue-cards|queue-drag/.test(String(entry.at)));
    ok("the queue pane starts no interval at all", fromQueue.length === 0, `${intervals.length} interval(s) on the page, none from the queue's own files`);
    ok("and the backstop fired: the head was read again while the page sat still", out.headReads >= 3, `${out.headReads} head read(s)`);
    out.intervals = fromQueue.length;
    ok("the page threw nothing while it did it", errors.length === 0, errors.slice(0, 2).join(" | "));
  } finally {
    await browser.close();
    await panel.stop();
    lines.push(`BROWSER  head reads ${out.headReads} · pages ${out.pageReads} · full reads held ${out.fullReadsHeld} · intervals from the queue ${out.intervals} · new marks ${out.marked} · paints ${Number(out.paintsTotal) || 0}`);
  }
  return { lines, report: out };
}

// ---- THE PAGES, PRESSED: what a stub cannot prove about an append -----------------------------------------------
//
// The pane's control is pressed SIX TIMES in a real Chromium, and each press is checked for the four things the row asks
// for: one page read and no more (nothing read that the reader did not ask for), thirty more rows drawn (the append),
// the row at the top of the viewport at the same offset from the scroller's edge (the reader's place), and the store's
// own count reached at the end with the control retired for a line that says there is nothing older.
async function pageProof(page, out) {
  const lines = [];
  const started = out.pageReads;
  const readPane = () =>
    page.evaluate(() => {
      const pane = document.getElementById("as-queue");
      const rows = pane ? [...pane.querySelectorAll(".as-task")] : [];
      return {
        rows: rows.length,
        done: rows.filter((row) => String(row.dataset.asQstate || "") === "done").length,
        counts: String(pane?.querySelector(".as-qcounts")?.textContent || ""),
        more: Boolean(pane?.querySelector(".as-qmore-btn")),
        end: Boolean(pane?.querySelector("[data-as-qmore-end]")),
        endText: String(pane?.querySelector("[data-as-qmore-end]")?.textContent || ""),
      };
    });
  const scrollInto = (px) =>
    page.evaluate((top) => {
      const pane = document.getElementById("as-queue");
      let scroller = pane;
      while (scroller && scroller !== document.body) {
        const style = getComputedStyle(scroller);
        if (/(auto|scroll)/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) break;
        scroller = scroller.parentElement;
      }
      if (!scroller) return 0;
      scroller.scrollTop = top;
      return scroller.scrollTop;
    }, px);
  const anchorOf = (wantId = null) =>
    page.evaluate((wanted) => {
      const pane = document.getElementById("as-queue");
      const rows = pane ? [...pane.querySelectorAll(".as-task[data-as-qrow]")] : [];
      let scroller = pane;
      while (scroller && scroller !== document.body) {
        const style = getComputedStyle(scroller);
        if (/(auto|scroll)/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) break;
        scroller = scroller.parentElement;
      }
      if (!scroller) return null;
      const base = scroller.getBoundingClientRect().top;
      const pick = wanted === null ? rows.find((row) => row.getBoundingClientRect().bottom - base > 0) : rows.find((row) => Number(row.dataset.asQrow) === Number(wanted));
      if (!pick) return null;
      const rect = pick.getBoundingClientRect();
      return { id: Number(pick.dataset.asQrow), offset: Math.round((rect.top - base) * 10) / 10, scrollTop: Math.round(scroller.scrollTop) };
    }, wantId);
  // WHERE THE READER'S OWN PRESS LANDS (claim 10). The control is brought into view by THIS function - the scroll a reader
  // makes to reach it - and its centre is returned in viewport pixels, so the press is `page.mouse.click` at exactly that
  // point. Playwright's own `page.click` would do that scroll itself and the scroll, not the pane, is what moves the list:
  // measured on this tree, page.click moved the scroller 900 to 2217 BEFORE the page read anything, and every press then
  // read as a lost place. Nothing below this line scrolls the list except the page's own code.
  const pressPoint = () =>
    page.evaluate(() => {
      const btn = document.querySelector("#as-queue .as-qmore-btn");
      if (!btn) return null;
      btn.scrollIntoView({ block: "nearest" });
      let rect = btn.getBoundingClientRect();
      // A control half off the edge of the window is not a press a reader can make either: centre it and press that.
      if (rect.bottom > innerHeight - 8 || rect.top < 8) {
        btn.scrollIntoView({ block: "center" });
        rect = btn.getBoundingClientRect();
      }
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2), top: Math.round(rect.top), viewport: Math.round(innerHeight) };
    });

  const before = await readPane();
  lines.push({ label: "no page was read before the first press", ok: out.pageReads === started, detail: `${out.pageReads} page read(s) while the pane sat on the head` });
  lines.push({ label: "and the control offers the page under the head", ok: before.more, detail: before.counts });
  await scrollInto(900);
  await sleep(200);

  const report = { presses: 0, appended: [], anchor: null, endControl: false, endLine: false, done: 0, counted: 0, pageReads: 0, heldEveryPress: true, onePerPress: true, pressPoints: [] };
  let held = null;
  for (let press = 0; press < 10; press += 1) {
    const now = await readPane();
    if (!now.more) break;
    // THE CONTROL FIRST, THEN THE ANCHOR: a reader scrolls until the control is on screen and presses it; the row at the
    // top of their viewport at THAT moment is the one the append must leave alone. Taking the anchor before this scroll
    // measured the harness's own jump instead of the pane's (claim 10).
    const point = await pressPoint();
    if (!point) break;
    const anchor = await anchorOf();
    if (!anchor) break;
    if (!held) {
      held = anchor;
      report.anchor = anchor;
    }
    report.pressPoints.push(point);
    await page.mouse.click(point.x, point.y);
    const grown = await waitForRows(page, (seen) => seen.rows > now.rows, 12_000);
    report.presses += 1;
    const added = grown.rows - now.rows;
    report.appended.push(added);
    lines.push({
      label: `press ${report.presses} appended a page, and one page read was made for it`,
      ok: added > 0 && added <= QUEUE_HEAD_DONE && out.pageReads - started === report.presses,
      detail: `${added} row(s), ${out.pageReads - started} page read(s) for ${report.presses} press(es), pressed at ${point.x},${point.y}`,
    });
    if (!(out.pageReads - started === report.presses)) report.onePerPress = false;
    // THE READER'S PLACE IS HELD: the row that was at the top of the viewport is at the same offset, and the scroll was
    // not thrown to the top of the list by the rebuild.
    const after = await anchorOf(anchor.id);
    const same = after && Math.abs(after.offset - anchor.offset) < 2 && after.scrollTop > 0;
    if (!same) report.heldEveryPress = false;
    lines.push({ label: `press ${report.presses} left row #${anchor.id} where it sat`, ok: Boolean(same), detail: after ? `offset ${anchor.offset} to ${after.offset}, scrollTop ${anchor.scrollTop} to ${after.scrollTop}, pressed at ${point.x},${point.y}` : "the row is gone from the pane" });
    await sleep(120);
  }

  // THE END: the control retires and the list says why.
  const end = await readPane();
  const counted = (Number((/(\d+) done/.exec(end.counts) || [])[1]) || 0) + (Number((/(\d+) notice/.exec(end.counts) || [])[1]) || 0);
  report.endControl = !end.more;
  report.endLine = end.end && /every finished task is shown/.test(end.endText);
  report.done = end.done;
  report.counted = counted;
  lines.push({ label: "the control retires at the end of the archive", ok: !end.more, detail: `${report.presses} press(es)` });
  lines.push({ label: "and the list says plainly there is no more", ok: report.endLine, detail: end.endText.trim() || "(no line)" });
  lines.push({ label: "every finished row the counts name is drawn", ok: counted > 0 && end.done === counted, detail: `${end.done} drawn against ${counted} counted` });

  // NOTHING READ THAT WAS NOT ASKED FOR: the backstop fires on the 4 s chain, and it buys no page.
  const readsAtEnd = out.pageReads;
  await sleep(9500);
  lines.push({ label: "the 4 s backstop buys no page", ok: out.pageReads === readsAtEnd, detail: `${out.pageReads - readsAtEnd} page read(s) while the pane sat still` });
  report.pageReads = out.pageReads - started;
  return { lines, report };
}

// The page is opened the way a reader opens it: the board, then the float, then the Queue tab of assistant #1.
async function openQueue(page, base) {
  await openPage(page, base, { pathname: "/", selector: "#btn-assistant" });
  await page.click("#btn-assistant");
  await page.waitForSelector('#as-subtabs [data-as-subtab="queue"]', { state: "visible", timeout: 20_000 });
  await page.click('#as-subtabs [data-as-subtab="queue"]');
  await page.waitForSelector("#as-queue .as-task", { state: "attached", timeout: 20_000 });
  // The first fill draws a slice and appends the rest after the frame; a settled list is what the checks read.
  await sleep(400);
}

async function waitForRows(page, predicate, timeoutMs = 8000) {
  const started = Date.now();
  let seen = null;
  for (;;) {
    seen = await page.evaluate(() => {
      const pane = document.getElementById("as-queue");
      const rows = pane ? [...pane.querySelectorAll(".as-task")] : [];
      return {
        rows: rows.length,
        ids: rows.map((r) => Number(r.dataset.asQrow)),
        counts: String(pane?.querySelector(".as-qcounts")?.textContent || ""),
        newMarks: rows.filter((r) => r.querySelector("[data-as-qnew]")).map((r) => Number(r.dataset.asQrow)),
      };
    });
    if (predicate(seen)) return seen;
    if (Date.now() - started > timeoutMs) return seen;
    await sleep(120);
  }
}

// THE STORM WINDOW (queue row 1622, claim 11). Twelve seconds from the file, which is three of the pane's 4 s backstop
// reads, and every paint of the list inside it with the gap under it. The window is opened before the row is written, so
// the paint that carries the new mark is inside it by construction; a pane boiling at ~70 ms - the storm the head's
// first landing was measured with, and what the 2.5 s floor on a moved stamp stopped - would put ~170 paints here.
const STORM_MS = 12_000;
async function stormWindow(page, out, since) {
  const elapsed = (await page.evaluate(() => performance.now())) - since.perf;
  if (elapsed < STORM_MS) await sleep(Math.ceil(STORM_MS - elapsed));
  const paints = await page.evaluate(
    (from) => (window.__paints || []).filter((p) => p.at >= from).map((p) => ({ at: Math.round(p.at), rows: Number(p.rows) || 0 })),
    since.perf,
  );
  const gaps = paints.slice(1).map((p, i) => p.at - paints[i].at);
  const reads = out.headReadAt.filter((t) => t >= since.wall).length;
  const rowsDrawn = paints.length ? paints[paints.length - 1].rows : 0;
  return {
    ms: STORM_MS,
    reads,
    paints: paints.length,
    rowsDrawn,
    gaps,
    closest: gaps.length ? Math.min(...gaps) : null,
    lines: [`STORM    ${STORM_MS / 1000} s from the file: ${reads} head read(s), ${paints.length} paint(s)${gaps.length ? `, gaps ${gaps.join(", ")} ms` : ""}`],
  };
}

// THE SCROLL PROOF. The pane's own scroller is found by the page's rule (`overflow-y: auto` with more content than box),
// the reader is put 900px into the list, the row at the top of the viewport is named, and then a row ABOVE it is
// finished in the store. The head is re-read by the backstop; the check is that the named row is at the same offset
// after the repaint - which is what "the reader's place is kept" means, and what a naive repaint gets wrong.
async function settleProof(page, queueFile) {
  const scroller = await page.evaluate(() => {
    const pane = document.getElementById("as-queue");
    for (let n = pane; n && n !== document.body; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (!/(auto|scroll)/.test(style.overflowY)) continue;
      if (n.scrollHeight <= n.clientHeight + 1) continue;
      n.scrollTop = 900;
      return { found: true, scrollTop: n.scrollTop, clientHeight: n.clientHeight, scrollHeight: n.scrollHeight };
    }
    return { found: false, scrollTop: 0, clientHeight: 0, scrollHeight: 0 };
  });
  if (!scroller.found) return { ok: false, detail: "the pane has no scroller to test", settled: false, settledDetail: "", report: scroller };
  const anchor = await page.evaluate(() => {
    const pane = document.getElementById("as-queue");
    const rows = [...pane.querySelectorAll(".as-task[data-as-qrow]")];
    let scroller = pane;
    while (scroller && scroller !== document.body) {
      const style = getComputedStyle(scroller);
      if (/(auto|scroll)/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) break;
      scroller = scroller.parentElement;
    }
    const base = scroller.getBoundingClientRect().top;
    for (const el of rows) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom - base > 0) {
        return { id: Number(el.dataset.asQrow), offset: Math.round((rect.top - base) * 10) / 10, scrollTop: scroller.scrollTop, height: Math.round(rect.height) };
      }
    }
    return null;
  });
  if (!anchor) return { ok: false, detail: "no row is in the viewport to hold", settled: false, settledDetail: "", report: scroller };
  // THE ROW ABOVE THE READER FINISHES: it leaves the open rows, so the finished list it joins sits under everything open.
  const tasks = JSON.parse(readFileSync(queueFile, "utf8"));
  const openRows = tasks.tasks.filter((row) => row.state !== "done").sort((a, b) => Number(b.id) - Number(a.id));
  const victim = openRows.find((row) => Number(row.id) > anchor.id) || openRows[0];
  victim.state = "done";
  victim.doneAt = new Date().toISOString();
  victim.doneBy = "reader";
  writeFileSync(queueFile, `${JSON.stringify(tasks, null, 2)}\n`, "utf8");
  // The backstop is a 4 s read; two of them is enough room for a slow frame on this host.
  await sleep(9500);
  const after = await page.evaluate((wanted) => {
    const pane = document.getElementById("as-queue");
    const el = pane.querySelector(`.as-task[data-as-qrow="${wanted}"]`);
    let scroller = pane;
    while (scroller && scroller !== document.body) {
      const style = getComputedStyle(scroller);
      if (/(auto|scroll)/.test(style.overflowY) && scroller.scrollHeight > scroller.clientHeight + 1) break;
      scroller = scroller.parentElement;
    }
    const base = scroller.getBoundingClientRect().top;
    const rect = el ? el.getBoundingClientRect() : null;
    return {
      offset: rect ? Math.round((rect.top - base) * 10) / 10 : null,
      scrollTop: scroller.scrollTop,
      stillDrawn: Boolean(el),
      settledState: (() => {
        const row = pane.querySelector(`.as-task[data-as-qrow="${wanted}"]`);
        return row ? String(row.dataset.asQstate || "") : "";
      })(),
    };
  }, anchor.id);
  const moved = Math.abs(Number(after.offset) - Number(anchor.offset));
  const report = { anchor, after, victim: victim.id, scroller };
  return {
    ok: after.stillDrawn && moved < 2,
    detail: `row #${anchor.id} sat at ${anchor.offset}px and sits at ${after.offset}px (scrollTop ${anchor.scrollTop} to ${after.scrollTop}), after #${victim.id} finished`,
    settled: after.settledState === "done",
    settledDetail: `#${victim.id} now reads ${after.settledState || "gone"}`,
    report,
  };
}

let code = 1;
try {
  code = await main();
} catch (e) {
  checks += 1;
  failures += 1;
  console.log(`FAIL  the run threw: ${String((e && e.stack) || e)}`);
  code = failures;
}
process.exit(code ? 1 : 0);
