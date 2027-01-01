// THE QUEUE OPENS WARM (queue row 1615): the head read, the page under it, and the pane that paints from it.
//
// The clarify popup's warm head (row 1608, landed at 3.67.0) is the shape this follows, and it is followed rather than
// re-derived: a light projection of the newest rows on the read that already ticks, never a freeze, and an explicit
// press for anything older. What a QUEUE needs that a list of questions does not is different in three ways, and each is
// pinned here:
//
//   IT MUST STILL CHANGE. A queue is a working list, so nothing is frozen: a row that arrives is drawn in its place and
//   marked `new`, and a row that settles to done does not take the reader's scroll with it (the pane anchors on the row
//   id at the top of the viewport across every repaint).
//
//   THE COUNTS ARE THE STORE'S, THE ROWS ARE THE PAGE. A truncated list that counts only what it drew would read as a
//   smaller queue; so `counts` is counted over every row - the decorated ones the head carries plus the raw ones it left
//   out - and a test here compares it with the full read's own numbers rather than against a number typed twice.
//
//   THE BODIES ARE ONE PRESS AWAY. `detail` (and the tree history, the run ledger and the SPAWN receipt) are not in the
//   head; the row's disclosure carries `data-as-qload`, opening it reads that one row, and the card is redrawn in full
//   with its fold left open.
//
// What this file pins, in order:
//   1. the head is the open rows plus the newest 30 finished, it carries no `detail`, and its counts equal the full
//      read's counts (and the full read is unchanged: every row, with its detail, and no `head` field);
//   2. a page of 60 is 60, a row read answers ONE row in full, and an id the queue does not carry is a 404 naming the
//      queue that was read;
//   3. the head is smaller than the full read by the measured order, not by a few percent;
//   3b. THE ARCHIVE'S PAGES: two consecutive pages walk it with no gap and no repeat, and a row that settles between
//      them is carried exactly once;
//   3c. THE DONE BRANCH IS THE OPEN SET PLUS THE ARCHIVE (queue row 1649): the same store read with and without `done=`
//      answers the same open set and the same newest row, `done` smaller than the archive reports `truncated: true`
//      with the open rows intact, and `done` larger than it reports `truncated: false` because it IS the queue;
//   4. the pane asks for the head and never for the store, and it paints while a full read would still be unresolved;
//   5. a task filed mid-open is drawn at its place, marked new, with the counts moved - and an OLD row that merely came
//      into view when the page grew is not marked;
//   6. a row settling to done leaves the reader exactly where they were (the anchor, measured in a stub scroller);
//   7. a head row's fold asks for the row, the merge lands in the cache, and the card it redraws carries the detail;
//   8. the read is driven by the jobs frame and a 4 s backstop, and the pane starts NO interval - a timeframe's read is
//      one read, and the timer the pane arms is a timeout.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { QUEUE_HEAD_DONE, QUEUE_HEAD_MAX, QUEUE_HEAD_DROP, QUEUE_HEAD_KEEP, QUEUE_HEAD_ROW_BUDGET, queueHeadUnclassified, queuePageCursor } from "../lib/assistant/queue-ops.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { queueCardsSource, sliceRegions } from "../tools/panel-testkit.mjs";

// ---- the fixture: 200 rows, the shape the live panel reaches (measured 2026-12-30: assistant-3 held 200) ----------
const ROWS = 200;
const OPEN = 5; // 3 running + 2 queued, as the live queue held on the day this row was measured
const DETAIL = [
  "the reader wrote this out when the row was filed: what has to happen, why it matters, and the files it touches",
  "the measurement that decided it, the number it has to move, and the shape it has to keep while it moves",
  "what a wrong version of this row looks like, so the worker can tell a finished piece of work from a plausible one",
  "the door the change goes through, the gate that reads it, and the sentence the reader will see when it refuses",
  "the worktree it was cut into, the branch it lands on, and the row it closes when the pull request reads MERGED",
]
  .map((line) => `${line}.`)
  .join(" ")
  .slice(0, 900);
// A DOCUMENTED FIXTURE PATH, written as a drive letter plus a path so the landing gate does not read it as a folder a
// reader is expected to open on THIS machine (tools/absolute-paths.mjs): it is a queue row's worktree string, not a link.
const DRIVE = "C:";
const TREES = `${DRIVE}/ProjectDevelopment/agent-worktree-gui/.worktrees/`;

/** A queue of `ROWS` rows: the newest OPEN ones open, every other one done, each carrying prose and a tree history. */
function seedTasks({ oldOpen = 0 } = {}) {
  const tasks = [];
  for (let i = 1; i <= ROWS; i += 1) {
    const id = i;
    const done = id <= ROWS - OPEN;
    tasks.push({
      id,
      title: `row ${id} - ${done ? "finished work" : "work in hand"}`,
      detail: `${DETAIL} (#${id})`,
      state: done ? "done" : id % 2 === 0 ? "queued" : "running",
      createdBy: "reader",
      createdAt: `2026-12-${String(1 + (id % 28)).padStart(2, "0")}T10:00:00.000Z`,
      startedAt: done ? `2026-12-${String(1 + (id % 28)).padStart(2, "0")}T10:05:00.000Z` : null,
      doneAt: done ? `2026-12-${String(1 + (id % 28)).padStart(2, "0")}T11:00:00.000Z` : null,
      doneBy: done ? "panel" : null,
      worktree: `${TREES}2026-december-${id}-tree`,
      files: ["public/board/queue-detail.js", "public/board/queue-row.js"],
      threads: done ? [`thread-${id}`] : [],
      thread: done ? `thread-${id}` : null,
      threadTrees: done ? { [`thread-${id}`]: { path: `${TREES}2026-december-${id}-tree`, project: "agent-worktree-gui" } } : {},
      trees: [{ path: `${TREES}2026-december-${id}-tree`, branch: `2026-12-${id}`, kind: "turnover", reason: "the cut", at: "2026-12-01T09:00:00.000Z" }],
      cut: done ? { tree: `${TREES}2026-december-${id}-tree`, branch: `2026-12-${id}`, runId: `run_${id}`, thread: `thread-${id}`, at: "2026-12-01T09:00:00.000Z" } : null,
      runId: done ? `run_${id}` : null,
      attempts: done ? 1 : 0,
      order: null,
      notice: false,
    });
  }
  // AN OLD ROW STILL IN HAND: a parked or queued row can carry an id from long before the rows above it, and it is the
  // one shape that can settle BETWEEN two pages with an id the walk has already passed (queue row 1616).
  if (oldOpen) {
    const row = tasks.find((x) => x.id === oldOpen);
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

async function seat(t, { oldOpen = 0 } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-head-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  const queueFile = path.join(dir, "assistants", "assistant-1", "queue.json");
  writeQueueFile(queueFile, seedTasks({ oldOpen }), ROWS + 1);
  t.after(async () => {
    for (const timer of [assistant?.persistTimer, assistant?.wakeTimer, assistant?.timer, assistant?.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return { assistant, dir, queueFile, assistantFile };
}

// The real route, over the real Assistant, driven the way the page drives it: a request in, an answer out.
function routeFor(assistant) {
  const answers = [];
  const route = createQueueRoutes({
    assistant,
    config: {},
    sendJson: (_res, status, body) => answers.push({ status, body }),
    readBody: async () => ({}),
    authorised: () => true,
  });
  const read = async (q) => {
    const before = answers.length;
    await route({ method: "GET", url: q }, {}, "/api/assistant/queue", new URL(`http://127.0.0.1${q}`));
    const out = answers[answers.length - 1];
    assert.equal(answers.length, before + 1, `the route answered nothing for ${q}`);
    return out;
  };
  return { read };
}

const bytes = (v) => Buffer.byteLength(JSON.stringify(v), "utf8");

// ---- 1. the head's shape, and the default read untouched ------------------------------------------
test("the head is every open row plus the newest 30 finished, carries no detail, and counts the whole store", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);
  const full = (await read("/api/assistant/queue?assistantId=assistant-1")).body;
  const head = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body;

  // THE DEFAULT IS UNCHANGED: every row, its detail, and no head field anywhere in the answer.
  assert.equal(full.queue.tasks.length, ROWS, "the full read still answers every row");
  assert.equal(full.queue.head, undefined, "and it does not claim to be a head");
  assert.ok(full.queue.tasks.every((row) => typeof row.detail === "string" && row.detail.length > 0), "every full row carries its prose");
  assert.ok(full.assistant && typeof full.assistant === "object", "the full read still carries the assistant's state");

  // THE HEAD: the open rows, then the newest 30 finished, and nothing above that page.
  const open = head.queue.tasks.filter((row) => row.state !== "done");
  const done = head.queue.tasks.filter((row) => row.state === "done");
  assert.equal(open.length, OPEN, `every open row is carried (${open.length})`);
  assert.equal(done.length, QUEUE_HEAD_DONE, `and exactly the page of finished ones (${done.length})`);
  assert.equal(head.queue.tasks.length, OPEN + QUEUE_HEAD_DONE, "nothing else is");
  assert.equal(head.queue.head, QUEUE_HEAD_DONE, "the view says which page it is");
  assert.equal(head.queue.done, QUEUE_HEAD_DONE, "and how many finished rows it actually carried");
  assert.deepEqual(done.map((row) => row.id), [166, 167, 168, 169, 170, 171, 172, 173, 174, 175, 176, 177, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 188, 189, 190, 191, 192, 193, 194, 195], "the NEWEST page (ids 166 to 195), in the file's own order - a read never re-orders what the pane sorts itself");

  // NO DETAIL - which is the field the disclosure exists for.
  assert.ok(head.queue.tasks.every((row) => row.detail === undefined), "not one head row carries the prose");
  assert.ok(head.queue.tasks.every((row) => row.summary === true), "every head row says it is a summary");
  // …and the bodies the card never draws on the row are gone with it.
  for (const field of ["trees", "threadTrees", "cut"]) {
    assert.ok(head.queue.tasks.every((row) => row[field] === undefined), `no head row carries \`${field}\``);
  }
  // WHAT A CARD DRAWS IS STILL THERE.
  const running = head.queue.tasks.find((row) => row.state === "running");
  assert.ok(running && running.title && running.id, "the identity is on the row");
  assert.ok(Array.isArray(running.files) && running.files.length, "the files the lane is judged on are on the row");

  // THE COUNTS ARE THE STORE'S. Not "counted over the page": the same numbers the full read answered, compared.
  assert.deepEqual(head.queue.counts, full.queue.counts, "the head's counts are the full read's counts");
  assert.equal(head.queue.counts.total, ROWS);
  assert.equal(head.queue.counts.done, ROWS - OPEN);
  assert.equal(head.queue.stamp, full.queue.stamp, "and the file's stamp is the stamp that was read");
  assert.equal(head.assistant, undefined, "a head carries no copy of the assistant's state: the board's frames carry it");
  assert.deepEqual(head.queue.digest, [], "and no digest - no turn reads a pane's paint");
  // WHERE THE ARCHIVE UNDER IT BEGINS (queue row 1616): the cursor for the first page below the head, and how many
  // finished rows are under it. The pane's press sends that cursor back and never invents one.
  assert.match(String(head.queue.page.next), /~166$/, "the cursor names the head's oldest finished row");
  assert.equal(head.queue.page.remain, ROWS - OPEN - QUEUE_HEAD_DONE, "and says how many finished rows are under it");
  assert.equal(head.queue.page.more, true, "with more of them to come");
  assert.equal(full.queue.page, undefined, "the full read carries no page: it IS the whole archive");
});

test("a page of 60 is 60 rows, ?head with no number is the default page, and the ceiling is clamped", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);
  const sixty = (await read("/api/assistant/queue?assistantId=assistant-1&head=60")).body.queue;
  assert.equal(sixty.tasks.filter((row) => row.state === "done").length, 60, "a press asks for its own page");
  const bare = (await read("/api/assistant/queue?assistantId=assistant-1&head")).body.queue;
  assert.equal(bare.head, QUEUE_HEAD_DONE, "`?head` with no number is the default page");
  const huge = (await read("/api/assistant/queue?assistantId=assistant-1&head=9999")).body.queue;
  assert.equal(huge.head, QUEUE_HEAD_MAX, "a number above the ceiling is clamped, not refused");
  // NO `head` AT ALL IS THE FULL VIEW - the one way this read can be wrong is by changing the default.
  const whole = (await read("/api/assistant/queue?assistantId=assistant-1")).body.queue;
  assert.equal(whole.head, undefined);
  assert.equal(whole.tasks.length, ROWS);
});

// ---- 2. the one row a fold asks for ----------------------------------------------------------------
test("a row read answers ONE row in full, and an id the queue does not carry is a 404 naming that queue", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);
  const one = await read("/api/assistant/queue?assistantId=assistant-1&row=200");
  assert.equal(one.status, 200);
  const row = one.body.queue.tasks[0];
  assert.equal(one.body.queue.tasks.length, 1, "one row, not a page");
  assert.equal(row.id, 200);
  assert.ok(row.detail && row.detail.length > 100, "with the prose the head dropped");
  assert.ok(Array.isArray(row.trees) && row.trees.length, "and the tree history it dropped");
  assert.equal(row.summary, undefined, "a row read in full is not a summary");
  assert.equal(one.body.queue.counts.total, ROWS, "its counts are still the store's");
  assert.equal(one.body.row, 200);

  const gone = await read("/api/assistant/queue?assistantId=assistant-1&row=9999");
  assert.equal(gone.status, 404);
  assert.match(gone.body.error, /no task #9999 in Assistant #1's queue/, "the refusal names the queue that was read");
});

// ---- 3. what the head saves ------------------------------------------------------------------------
test("the head is smaller than the full read by the measured order, not by a few percent", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);
  const full = (await read("/api/assistant/queue?assistantId=assistant-1")).body;
  const head = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body;
  const ratio = bytes(full) / bytes(head);
  assert.ok(ratio > 10, `the head is ${ratio.toFixed(1)}x smaller (${bytes(head)} bytes against ${bytes(full)})`);
  // …AND IT IS THE PROSE, not a smaller page: the same read with the detail left in is many times the head.
  const withDetail = { queue: { ...full.queue, tasks: full.queue.tasks.slice(0, OPEN + QUEUE_HEAD_DONE) } };
  assert.ok(bytes(withDetail) > bytes(head) * 2, `the same 35 rows with their prose are ${(bytes(withDetail) / bytes(head)).toFixed(1)}x the head`);
});

// ---- 3b. THE ARCHIVE'S PAGES (queue row 1616) ------------------------------------------------------
// THE ONE THING A PAGE MUST NOT DO is lose a row or send one twice across its boundary, and the boundary is exactly where
// both are possible: a row can settle between two reads, and a stamp can be shared by several rows. These four tests walk
// the real route over a real queue file and check the walk by set arithmetic - every finished id exactly once - rather
// than against numbers typed a second time.
const settle = (queueFile, id, state = "done") => {
  const store = readQueueFile(queueFile);
  const row = store.tasks.find((x) => Number(x.id) === Number(id));
  assert.ok(row, `the fixture carries #${id}`);
  row.state = state;
  row.doneAt = state === "done" ? new Date().toISOString() : null;
  row.doneBy = state === "done" ? "reader" : null;
  writeQueueFile(queueFile, store.tasks, store.nextId);
};

test("two pages of the archive walk it with no gap and no repeat, and the last page says plainly there is no more", async (t) => {
  // #40 IS STILL IN HAND when the walk starts, and it settles between page 1 and page 2: an OLD id going done below a
  // cursor the walk has already passed, which is the case a stamp-only cursor gets wrong in one direction or the other.
  const { assistant, queueFile } = await seat(t, { oldOpen: 40 });
  const { read } = routeFor(assistant);
  const head = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body.queue;
  assert.ok(head.tasks.some((row) => row.id === 40 && row.state === "queued"), "the old row is still in hand when the walk starts");
  assert.equal(head.page.remain, ROWS - OPEN - 1 - QUEUE_HEAD_DONE, "the head says how many finished rows are under its page");

  const seen = new Map(head.tasks.filter((row) => row.state === "done").map((row) => [row.id, "head"]));
  let lowest = Math.min(...seen.keys());
  let cursor = head.page.next;
  const pages = [];
  let last = null;
  while (cursor && pages.length < 20) {
    const answer = (await read(`/api/assistant/queue?assistantId=assistant-1&done=${QUEUE_HEAD_DONE}&before=${encodeURIComponent(cursor)}`)).body.queue;
    // THE ARCHIVE PART IS THE PAGE (queue row 1649): the open rows ride on every page and are not part of the walk.
    const ids = answer.tasks.filter((row) => row.state === "done").map((row) => row.id);
    const cursorId = Number(String(cursor).split("~").pop());
    assert.ok(ids.length > 0 && ids.length <= QUEUE_HEAD_DONE, `page ${pages.length + 1} carries at most one page of rows (${ids.length})`);
    assert.ok(ids.every((id) => id < cursorId), `page ${pages.length + 1} is entirely under its cursor`);
    assert.equal(ids[0], lowest - 1, `page ${pages.length + 1} joins the one above it with no gap (${ids[0]} after ${lowest})`);
    // AND EVERY OPEN ROW IS ON IT, whatever the cursor says: a page is appended to the open set, never a replacement.
    assert.deepEqual(
      answer.tasks.filter((row) => row.state !== "done").map((row) => row.id),
      readQueueFile(queueFile).tasks.filter((row) => row.state !== "done").map((row) => row.id),
      `page ${pages.length + 1} carries the open set as the store holds it`,
    );
    for (const id of ids) {
      assert.equal(seen.has(id), false, `row #${id} came back twice`);
      seen.set(id, `page ${pages.length + 1}`);
    }
    lowest = ids[ids.length - 1];
    pages.push(answer.page);
    last = answer;
    cursor = answer.page.next;
    // THE SETTLE, between the first page and the second: it is below the cursor, so a later page owes it.
    if (pages.length === 1) {
      assert.equal(seen.has(40), false, "the row that is about to settle is not on the page read so far");
      settle(queueFile, 40);
    }
    if (!answer.page.more) break;
  }

  // THE LAST PAGE SAYS PLAINLY THERE IS NO MORE.
  assert.equal(last.page.more, false, "the last page says there is nothing under it");
  assert.equal(last.page.next, null, "and carries no cursor to ask from");
  assert.equal(last.page.remain, 0, "and no rows left over");
  // NO GAP, NO REPEAT: every finished row of the store, exactly once, and the settled one among them.
  assert.equal(seen.size, ROWS - OPEN, `every finished row was carried once (${seen.size} of ${ROWS - OPEN})`);
  for (let id = 1; id <= ROWS - OPEN; id += 1) assert.ok(seen.has(id), `row #${id} was carried`);
  assert.match(String(seen.get(40)), /^page \d+$/, `the row that settled mid-walk was carried by a page (${seen.get(40)})`);
  // AND THE COUNTS WERE THE STORE'S ALL ALONG, so a page never read as a smaller queue.
  assert.equal(last.counts.total, ROWS);
  assert.equal(last.counts.done, ROWS - OPEN, "the counts moved with the row that settled");
});

test("a row that settles above the cursor is the head's, and no page carries it", async (t) => {
  const { assistant, queueFile } = await seat(t);
  const { read } = routeFor(assistant);
  const doneIds = (view) => view.tasks.filter((row) => row.state === "done").map((row) => row.id);
  const head = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body.queue;
  const page1 = (await read(`/api/assistant/queue?assistantId=assistant-1&done=${QUEUE_HEAD_DONE}&before=${encodeURIComponent(head.page.next)}`)).body.queue;
  assert.ok(doneIds(page1).some((id) => id === 165), "page 1 begins exactly under the head's oldest row");
  assert.equal(head.page.next, "2026-12-27T11:00:00.000Z~166", "the cursor is that row's own stamp and id");
  assert.ok(!doneIds(page1).some((id) => id === 166), "and the page does not send that row again: the head has it");

  // #196 WAS OPEN, and it is above every cursor this walk has reached. It settles now: it is one of the newest finished
  // rows, so the HEAD carries it - and asking the page under page 1 for it would be the repeat this read must not make.
  settle(queueFile, 196);
  const after = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body.queue;
  assert.ok(after.tasks.some((row) => row.id === 196 && row.state === "done"), "the head carries the row that settled above the cursor");
  assert.equal(Math.min(...after.tasks.filter((row) => row.state === "done").map((row) => row.id)), 167, "and dropped the row the page below it already carries");
  assert.equal(after.page.next, "2026-12-28T11:00:00.000Z~167", "so the cursor under the head moved UP with it");
  const page2 = (await read(`/api/assistant/queue?assistantId=assistant-1&done=${QUEUE_HEAD_DONE}&before=${encodeURIComponent(page1.page.next)}`)).body.queue;
  // THE ARCHIVE PART IS WHAT MUST NOT REPEAT A FINISHED ROW. Page 1 was read while #196 was still open, so its OPEN set
  // legitimately carries #196 - and page 2, read after the settle, does not: a settled row above the cursor is the head's.
  assert.ok(!doneIds(page1).concat(doneIds(page2)).some((id) => id === 196), "no page carries #196 as finished: it is above the cursor, and the head has it");
  assert.ok(!doneIds(page2).some((id) => doneIds(page1).includes(id)), "and page 2 repeats no finished row page 1 carried");
  assert.ok(!page2.tasks.some((row) => row.id === 196), "and #196 is not in page 2's open set either: it settled between the two reads");
  // THE ONE ROW THE HEAD DROPPED IS REACHABLE FROM THE HEAD'S NEW CURSOR - which is what the pane sends: it asks each
  // page from the head's own `page.next` when its own cursor is above it, and #166 is the first row of that page.
  const pageUnder = (await read(`/api/assistant/queue?assistantId=assistant-1&done=3&before=${encodeURIComponent(after.page.next)}`)).body.queue;
  assert.deepEqual(doneIds(pageUnder).slice(0, 3), [166, 165, 164], "the row the head dropped is the first row under its new cursor");
});

test("a page is smaller than the full read by the measured order, and its counts are the store's", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);
  const full = (await read("/api/assistant/queue?assistantId=assistant-1")).body;
  const head = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body;
  const page = (await read(`/api/assistant/queue?assistantId=assistant-1&done=${QUEUE_HEAD_DONE}&before=${encodeURIComponent(head.queue.page.next)}`)).body;
  const ratio = bytes(full) / bytes(page);
  assert.ok(ratio > 8, `a page is ${ratio.toFixed(1)}x smaller than the full read (${bytes(page)} bytes against ${bytes(full)})`);
  assert.equal(page.queue.page.done, QUEUE_HEAD_DONE, "and it is the page that was asked for");
  assert.deepEqual(page.queue.counts, full.queue.counts, "its counts are the store's, not the page's");
  assert.equal(page.assistant, undefined, "a page carries no assistant state either");
  assert.equal(page.queue.digest, undefined, "and no digest - no turn reads a pane's paint");
  assert.ok(page.queue.tasks.every((row) => row.detail === undefined && row.trees === undefined && row.summary === true), "drawing fields only");
  // THE PAGE PART IS FINISHED AND THE OPEN SET IS APPENDED TO IT (queue row 1649): a page is never a smaller queue.
  const done = page.queue.tasks.filter((row) => row.state === "done");
  assert.equal(done.length, QUEUE_HEAD_DONE, "the page part is the page that was asked for");
  assert.deepEqual(
    page.queue.tasks.filter((row) => row.state !== "done").map((row) => row.id),
    full.queue.tasks.filter((row) => row.state !== "done").map((row) => row.id),
    "and every open row rides on it, in the file's order",
  );
  assert.equal(page.queue.total, ROWS, "the answer says how many rows the store holds");
  assert.equal(page.queue.truncated, true, "and that it carries fewer than that");
});

test("a before= that is not a cursor is refused, and the refusal says what one is", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);
  const bad = await read("/api/assistant/queue?assistantId=assistant-1&done=30&before=2026-12-27T11:00:00.000Z");
  assert.equal(bad.status, 400, "a stamp on its own is not a page boundary");
  assert.match(bad.body.error, /before= is not a page cursor/, "the refusal names the parameter");
  assert.match(bad.body.error, /a stamp alone cannot cut a page/, "and says why: two rows can share one");
  // A ROW ID IS A CURSOR, and it is the same cut the composite makes.
  const byId = (await read("/api/assistant/queue?assistantId=assistant-1&done=3&before=100")).body.queue;
  assert.deepEqual(
    byId.tasks.filter((row) => row.state === "done").map((row) => row.id),
    [99, 98, 97],
    "a bare id asks for the finished rows under it",
  );
});

// ---- 3c. THE DONE BRANCH IS THE ARCHIVE APPENDED TO THE OPEN SET (queue row 1649) -------------------
//
// THE BRANCH THAT LIED. `?done=<n>` answered the page ALONE, so every queued and running row vanished and the newest
// rows were cut with them: measured on the live store 2026-12-30, `?assistantId=assistant-3` answered 200 rows with its
// open rows listed and `&done=500` answered 187, none of them open, newest id 1638 where the store held 1648. A manager
// asking "what is open" with the second URL was told nothing was. These read THE SAME STORE twice, one parameter
// apart, and pin the four things that say the branch is fixed:
//
//   (a) the open set is identical, row for row;
//   (b) the newest row is present both times;
//   (c) `done` smaller than the archive reports truncation with the open rows intact;
//   (d) `done` larger than the archive (and no cursor) reports no truncation - it IS the whole queue.
test("a done= read is the open set plus the archive, never a replacement for it", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);
  const plain = (await read("/api/assistant/queue?assistantId=assistant-1")).body.queue;
  const big = (await read("/api/assistant/queue?assistantId=assistant-1&done=500")).body.queue;
  const small = (await read("/api/assistant/queue?assistantId=assistant-1&done=10")).body.queue;
  const openOf = (view) => view.tasks.filter((row) => row.state !== "done");
  const doneOf = (view) => view.tasks.filter((row) => row.state === "done");
  const ARCHIVE = ROWS - OPEN;

  // (a) THE OPEN SET IS IDENTICAL - the ids, the states and the titles, row for row, in the file's own order.
  const shape = (row) => ({ id: row.id, state: row.state, title: row.title, files: row.files });
  assert.deepEqual(openOf(big).map(shape), openOf(plain).map(shape), "the open set is the same queue with and without done=");
  assert.deepEqual(openOf(small).map(shape), openOf(plain).map(shape), "and a small page carries the same open set as a large one");
  assert.equal(openOf(big).length, OPEN, `every open row is carried (${openOf(big).length} of ${OPEN})`);
  assert.equal(openOf(big).length > 0, true, "the read that used to say 'nothing is open' now says what is");

  // (b) THE NEWEST ROW IS PRESENT BOTH TIMES - it is the row the old branch cut first.
  const newest = Math.max(...plain.tasks.map((row) => row.id));
  assert.equal(newest, ROWS, "the fixture's newest row is the last one filed");
  assert.ok(plain.tasks.some((row) => row.id === newest), "the plain read carries it");
  assert.ok(big.tasks.some((row) => row.id === newest), "and so does the done= read");
  assert.ok(small.tasks.some((row) => row.id === newest), "and a page of ten does too: done= cuts the archive, not the queue");
  // …AND SO DOES A CURSOR BELOW IT. The cursor cuts the archive; an open row is not in the archive and is never cut.
  const under = (await read(`/api/assistant/queue?assistantId=assistant-1&done=5&before=${ROWS - OPEN}`)).body.queue;
  assert.ok(under.tasks.some((row) => row.id === newest), "a cursor below the newest row does not cut it");
  assert.deepEqual(openOf(under).map(shape), openOf(plain).map(shape), "and the whole open set rides on a paged read too");
  assert.equal(under.truncated, true, "which is a truncated answer, and says so");

  // (c) DONE SMALLER THAN THE ARCHIVE: truncation reported, open rows intact.
  assert.equal(small.page.asked, 10, "the page asked for ten");
  assert.equal(doneOf(small).length, 10, "and carried ten");
  assert.equal(small.page.more, true, "with more under it");
  assert.equal(small.page.remain, ARCHIVE - 10, "and the count of what is below it");
  assert.equal(small.total, ROWS, "the answer says how many rows the store holds");
  assert.equal(small.truncated, true, "and that it does not carry them all");
  assert.deepEqual(openOf(small).map(shape), openOf(plain).map(shape), "with every open row still on it");

  // (d) DONE LARGER THAN THE ARCHIVE, no cursor: the page is the whole archive, so the answer IS the queue.
  assert.equal(big.page.asked, 200, "a done= above the ceiling is clamped, not refused");
  assert.equal(doneOf(big).length, ARCHIVE, "the page is every finished row");
  assert.equal(big.total, ROWS, "the store's own row count");
  assert.equal(big.truncated, false, "and nothing was left out");
  assert.equal(big.tasks.length, ROWS, "so the answer carries every row the store holds");
  assert.deepEqual(big.counts, plain.counts, "its counts are the store's, as every read's are");
  assert.equal(big.assistant, undefined, "and it still carries no assistant state, exactly like a head");
  assert.equal(big.digest, undefined, "and no digest");
});

// ---- the pane, run whole against stubs ------------------------------------------------------------
const cards = queueCardsSource();
const region = sliceRegions(cards, "the queue sub-tab");
const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const QUEUE_FILE = `${DRIVE}/panel/state/assistants/assistant-1/queue.json`;
const headView = (tasks, extra = {}) => ({
  assistantId: "assistant-1",
  name: "Assistant #1",
  thread: "panel-assistant-1",
  file: QUEUE_FILE,
  found: true,
  error: null,
  stamp: "1000:200",
  head: QUEUE_HEAD_DONE,
  done: tasks.filter((row) => row.state === "done").length,
  // THE ARCHIVE UNDER THE HEAD (queue row 1616): the cursor the first press sends back, and how many rows are under it.
  page: { next: "166", remain: 165, more: true },
  counts: { total: 200, queued: 2, running: 3, ready: 0, parked: 0, done: 195, notice: 0, stale: 0, conflict: 0 },
  digest: [],
  tasks,
  ...extra,
});

// THE PANE'S OWN BODY, evaluated with the page's stubbed runtime. `document` and `getComputedStyle` are handed in as
// PARAMETERS because the drag cut's `queueScrollerOf` reads them, and the anchor test needs a scroller it can measure:
// one pane, one column of rows ROW_H tall, scrolled to wherever the test says.
const ROW_H = 20;
function pane({ read, scrollTop = 0, html = "" } = {}) {
  const state = { assistant: { assistantId: "assistant-1" }, assistantView: { subTab: "queue", assistant: "assistant-1" } };
  const calls = [];
  const paints = { n: 0 };
  const scroller = {
    scrollTop,
    scrollHeight: 4000,
    clientHeight: 600,
    getBoundingClientRect: () => ({ top: 0 }),
  };
  const nodes = [];
  const rowEl = (id, index) => ({
    dataset: { asQrow: String(id) },
    getBoundingClientRect: () => ({ top: index * ROW_H - scroller.scrollTop, height: ROW_H, bottom: index * ROW_H - scroller.scrollTop + ROW_H }),
  });
  const rebuild = () => {
    nodes.length = 0;
    const ids = [...String(html).matchAll(/data-as-qrow="(\d+)"/g)].map((m) => m[1]);
    ids.forEach((id, i) => nodes.push(rowEl(id, i)));
  };
  rebuild();
  const host = {
    id: "as-queue",
    isConnected: true,
    get innerHTML() {
      return html;
    },
    set innerHTML(v) {
      html = String(v);
      paints.n += 1;
      rebuild();
    },
    querySelectorAll: () => nodes.slice(),
    querySelector: (sel) => {
      const m = /data-as-qrow="(\d+)"/.exec(String(sel));
      return m ? nodes.find((n) => n.dataset.asQrow === m[1]) || null : null;
    },
    closest: (sel) => (String(sel).includes("data-subpane") ? scroller : null),
  };
  const document = {
    hidden: false,
    body: {},
    scrollingElement: null,
    addEventListener() {},
    querySelector: () => null,
    getElementById: () => null,
  };
  const getComputedStyle = () => ({ overflowY: "auto" });
  const apiFetch = (url) => {
    if (String(url).startsWith("/api/jobs")) return Promise.resolve({ ok: true, status: 200, json: async () => ({ jobs: [] }) });
    calls.push(String(url));
    return read(String(url));
  };
  const api = new Function(
    "esc",
    "assistantIds",
    "sessionById",
    "assistantThreadName",
    "hostFor",
    "paneIdFor",
    "typingInside",
    "state",
    "apiFetch",
    "applyAssistant",
    "setErr",
    "asPost",
    "as$",
    "activeSessionId",
    "isAssistant",
    "document",
    "getComputedStyle",
    `${region}
return { renderAssistantQueue, loadQueue, queueCache, queueInflight, queueJobs, queueShown, queueWindowOf,
  queueDoneWindow, queueIsHead, queueSeen, QUEUE_HEAD_DONE, QUEUE_HEAD_PAGE, taskCardHtml, loadQueueRow, queueHeadRefresh,
  queueHeadToggle, queueHeadStart, queueAnchorTake, queueAnchorRestore, queueMoreHtml, queueViewSig,
  loadQueueOlder, queueOlder, queueOlderOf, queueOlderCursor, queueOlderMerged, queuePagesWanted };`,
  )(
    esc,
    () => ["assistant-1", "assistant-2"],
    (id) => ({ id, name: id === "assistant-1" ? "Assistant #1" : "Assistant #2" }),
    (t) => t,
    () => host,
    () => "as-queue",
    () => false,
    state,
    apiFetch,
    () => {},
    () => {},
    async () => ({}),
    () => null,
    () => "assistant-1",
    (id) => ["assistant-1", "assistant-2"].includes(String(id)),
    document,
    getComputedStyle,
  );
  return { api, calls, state, host, scroller, paints, html: () => html, document };
}

const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const tick = () => new Promise((r) => setTimeout(r, 0));
const rowIds = (text) => [...String(text).matchAll(/data-as-qrow="(\d+)"/g)].map((m) => Number(m[1]));
// ONE CARD's markup, from its own `data-as-qrow` to the next card's: the cards nest (`as-task-main`, `as-task-head`),
// so splitting on the class would cut each one at its own second word.
const cardOf = (text, id) => {
  const html = String(text);
  const at = html.indexOf(`data-as-qrow="${id}"`);
  if (at < 0) return "";
  const next = html.indexOf('data-as-qrow="', at + 12);
  return html.slice(Math.max(0, at - 40), next < 0 ? html.length : next);
};

const headRows = (n = QUEUE_HEAD_DONE) => {
  const open = [196, 197, 198, 199, 200].map((id, i) => ({ id, title: `open ${id}`, state: i < 3 ? "running" : "queued", files: [], summary: true, threads: [] }));
  const done = Array.from({ length: n }, (_, i) => ({ id: 195 - i, title: `done ${195 - i}`, state: "done", files: [], summary: true, threads: [] }));
  return [...open, ...done];
};

// ---- 4. the head is what the pane asks for ---------------------------------------------------------
test("the pane asks for the head and never for the store, and it paints while a full read is held unresolved", async () => {
  // EVERY read WITHOUT `head` IS HELD FOREVER: if the pane needed the store it would paint nothing at all.
  const held = new Promise(() => {});
  const p = pane({ read: (url) => (/[?&]head=/.test(url) ? Promise.resolve(reply({ queue: headView(headRows()) })) : held) });
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueInflight.get("assistant-1");
  await tick();
  assert.ok(p.calls.length >= 1, "one read was made");
  assert.ok(
    p.calls.every((url) => /^\/api\/assistant\/queue\?assistantId=assistant-1&head=\d+$/.test(url)),
    `every read named the head: ${p.calls.join(" ")}`,
  );
  assert.ok(/head=30$/.test(p.calls[0]), `the page the pane opens with is ${QUEUE_HEAD_DONE}: ${p.calls[0]}`);
  assert.equal(rowIds(p.html()).length, 35, "and the pane drew every row the head carried");
  assert.match(p.html(), /3 running/, "the counts line is the store's");
});

test("a press buys one page of the archive and appends it, and the head read never grows", async (t) => {
  // THE ARCHIVE UNDER A HEAD OF 30: 165 finished rows, newest id first, served the way the route serves them - a page
  // under the cursor, its `next`, and `more`.
  const finished = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from - i, title: `done ${from - i}`, state: "done", files: [], summary: true, threads: [] }));
  const open = Array.from({ length: 5 }, (_, i) => ({ id: 200 - i, title: `open ${200 - i}`, state: i < 3 ? "running" : "queued", files: [], summary: true, threads: [] }));
  const head = [...open, ...finished(195, 30)];
  const older = finished(165, 165);
  const served = [];
  const counts = { total: 200, queued: 2, running: 3, ready: 0, parked: 0, done: 195, notice: 0, stale: 0, conflict: 0 };
  const read = (url) => {
    const text = String(url);
    if (!/[?&]done=/.test(text)) return Promise.resolve(reply({ queue: headView(head) }));
    const cursor = Number((/[?&]before=(\d+)/.exec(text) || [])[1] || 196);
    const pool = older.filter((row) => row.id < cursor);
    const page = pool.slice(0, 30);
    const lastRow = page[page.length - 1];
    const below = lastRow ? pool.filter((row) => row.id < lastRow.id).length : 0;
    served.push({ cursor, n: page.length });
    // A PAGE ANSWERS THE OPEN SET TOO (queue row 1649): the route appends every open row to the page it serves, so
    // the pane is handed them here exactly as the live read hands them.
    return Promise.resolve(
      reply({
        queue: {
          assistantId: "assistant-1",
          found: true,
          stamp: "1000:200",
          total: 200,
          truncated: below > 0,
          page: { done: page.length, asked: 30, before: cursor, next: below ? String(lastRow.id) : null, remain: below, more: below > 0 },
          tasks: [...open, ...page],
          counts,
        },
      }),
    );
  };
  const p = pane({ read });
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueInflight.get("assistant-1");
  await tick();
  assert.equal(rowIds(p.html()).length, 35, "the head drew its own page");
  assert.equal(served.length, 0, "and asked the archive for nothing: nobody has pressed anything");

  // THE BACKSTOP IS NOT A PRESS, nor is a jobs frame: a read that repaints the head buys no page.
  await p.api.loadQueue("assistant-1", { quiet: true });
  await tick();
  await p.api.loadQueue("assistant-1", { quiet: false });
  await tick();
  assert.equal(served.length, 0, `two head reads, no page read (${p.calls.join(" ")})`);
  assert.equal(rowIds(p.html()).length, 35, "and the pane is still the head's page");
  assert.ok(p.calls.every((url) => !/[?&]done=/.test(url)), "no request the pane made named a page");

  // ONE PRESS, ONE PAGE. The press (public/assistant.js) raises the pane's window by QUEUE_MORE and repaints.
  assert.equal(p.api.queuePagesWanted("assistant-1"), 0, "no page is wanted yet");
  p.api.queueShown.set("assistant-1", p.api.queueWindowOf("assistant-1") + 50);
  assert.equal(p.api.queuePagesWanted("assistant-1"), 1, "one press wants one page");
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueOlderOf("assistant-1").inflight;
  await tick();
  assert.deepEqual(served, [{ cursor: 166, n: 30 }], "the press asked for the page under the head's cursor, and one page of it");
  let ids = rowIds(p.html());
  assert.equal(ids.length, 65, "and the page is appended under the head's rows");
  assert.deepEqual(ids.slice(0, 5), [198, 199, 200, 196, 197], "the open rows still lead, running before queued, each bucket by id");
  assert.deepEqual(ids.slice(5, 8), [195, 194, 193], "then the head's finished rows, newest first");
  assert.deepEqual(ids.slice(35, 38), [165, 164, 163], "then the page, in the same order, under them");
  // THE PAGE'S OPEN ROWS ARE NOT THE ARCHIVE'S (queue row 1649): the head is the one source of what is open, so the
  // record the pane appends to holds finished rows only - a second copy of an open row there would be drawn as open
  // after it settled and fell off the head's page.
  const archived = p.api.queueOlderOf("assistant-1").rows;
  assert.ok(archived.length > 0 && archived.every((row) => row.state === "done"), `the appended record holds finished rows only (${archived.length} rows, ${archived.filter((row) => row.state !== "done").length} open)`);
  assert.equal(archived.filter((row) => row.id === 196).length, 0, "and no open row from the page was kept");

  // A HEAD RE-READ REPLACES THE VIEW AND KEEPS THE PAGE: the appended rows are the pane's, not the cache's.
  await p.api.loadQueue("assistant-1", { quiet: false });
  await tick();
  assert.equal(served.length, 1, "the head read bought no second page");
  assert.equal(rowIds(p.html()).length, 65, "and the page it already had is still drawn");

  // A SECOND PRESS BUYS THE PAGE UNDER THE FIRST, and only that one.
  p.api.queueShown.set("assistant-1", p.api.queueWindowOf("assistant-1") + 50);
  assert.equal(p.api.queuePagesWanted("assistant-1"), 2, "two presses want two pages");
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueOlderOf("assistant-1").inflight;
  await tick();
  assert.deepEqual(served, [{ cursor: 166, n: 30 }, { cursor: 136, n: 30 }], "the second page asked from the first page's own cursor");
  assert.equal(rowIds(p.html()).length, 95, "95 rows drawn: 5 open, 30 from the head and 60 from two pages");
  // AND THE HEAD IS STILL THE HEAD'S PAGE: the read behind the press never grew past it.
  assert.ok(p.calls.filter((url) => /[?&]head=/.test(url)).every((url) => /head=30$/.test(url)), `every head read asked for 30: ${p.calls.filter((url) => /head=/.test(url)).join(" ")}`);
});

test("an appended page leaves the reader where they were, and a row the head drops is kept rather than lost", async (t) => {
  // THE SEAM BETWEEN THE HEAD'S PAGE AND THE FIRST PAGE UNDER IT. A head read replaces its own page, so a row on its
  // tail can fall off it between two reads (the newest 30 finished rows move up when a row above them settles). The
  // pane must neither lose that row nor draw it twice, and an append must not move the reader.
  const open = Array.from({ length: 5 }, (_, i) => ({ id: 200 - i, title: `open ${200 - i}`, state: i < 3 ? "running" : "queued", files: [], summary: true, threads: [] }));
  const doneRows = (from, n) => Array.from({ length: n }, (_, i) => ({ id: from - i, title: `done ${from - i}`, state: "done", files: [], summary: true, threads: [] }));
  const older = doneRows(165, 165);
  const counts = { total: 200, queued: 2, running: 3, ready: 0, parked: 0, done: 195, notice: 0, stale: 0, conflict: 0 };
  let headNow = [...open, ...doneRows(195, 30)];
  let page = { next: "166", remain: 165, more: true };
  const p = pane({
    scrollTop: 500,
    read: (url) => {
      const text = String(url);
      if (!/[?&]done=/.test(text)) return Promise.resolve(reply({ queue: headView(headNow, { counts, page }) }));
      const cursor = Number((/[?&]before=(\d+)/.exec(text) || [])[1] || 196);
      const rows = older.filter((row) => row.id < cursor).slice(0, 30);
      const lastRow = rows[rows.length - 1];
      const below = rows.filter((row) => row.id < lastRow.id).length;
      return Promise.resolve(
        reply({ queue: { assistantId: "assistant-1", found: true, stamp: "1:1", page: { done: rows.length, asked: 30, before: cursor, next: below ? String(lastRow.id) : null, remain: below, more: below > 0 }, tasks: rows, counts } }),
      );
    },
  });
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueInflight.get("assistant-1");
  await tick();
  const anchor = p.api.queueAnchorTake(p.host);
  assert.ok(anchor, "the reader is scrolled into the list");
  const scrollBefore = p.scroller.scrollTop;

  // THE APPEND: the reader is not moved by thirty rows arriving under them.
  p.api.queueShown.set("assistant-1", p.api.queueWindowOf("assistant-1") + 50);
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueOlderOf("assistant-1").inflight;
  await tick();
  assert.equal(rowIds(p.html()).length, 65, "the page is drawn");
  assert.equal(p.scroller.scrollTop, scrollBefore, `the scroll did not jump (${scrollBefore} to ${p.scroller.scrollTop})`);
  const held = p.api.queueAnchorTake(p.host);
  assert.equal(held.id, anchor.id, `the row at the top of the viewport is the one that was there (#${anchor.id})`);
  assert.ok(Math.abs(held.offset - anchor.offset) < 1, `at the same offset (${held.offset} against ${anchor.offset})`);

  // AND THE HEAD DROPS ITS TAIL: #196 settles, so the head's page is 196 to 167 and #166 - which the pane drew a moment
  // ago - is no longer on it. It must still be drawn: what the reader has already seen is not taken away by a re-read.
  headNow = [...open.filter((row) => row.id !== 196), { id: 196, title: "settled", state: "done", files: [], summary: true, threads: [] }, ...doneRows(195, 29)];
  page = { next: "167", remain: 164, more: true };
  p.api.queueCache.set("assistant-1", { view: headView(headNow, { counts: { ...counts, queued: 1, done: 196 }, page }), at: Date.now(), error: null, loading: false });
  p.api.renderAssistantQueue("assistant-1", true);
  const ids = rowIds(p.html());
  assert.ok(ids.includes(196), "the row that settled is drawn, from the head");
  assert.equal(ids.filter((id) => id === 196).length, 1, "exactly once");
  assert.ok(ids.includes(166), "and the row the head dropped is kept, from the rows the pane had appended");
  assert.equal(ids.filter((id) => id === 166).length, 1, "exactly once, not twice");
  assert.equal(ids.length, 65, "nothing else moved: 4 open, 30 from the head, the kept row and the page");
});

test("the last page says plainly there is no more, and the control retires", async (t) => {
  const open = Array.from({ length: 5 }, (_, i) => ({ id: 40 - i, title: `open ${40 - i}`, state: i < 3 ? "running" : "queued", files: [], summary: true, threads: [] }));
  const finished = Array.from({ length: 35 }, (_, i) => ({ id: 35 - i, title: `done ${35 - i}`, state: "done", files: [], summary: true, threads: [] }));
  const head = [...open, ...finished.slice(0, 30)];
  const tail = finished.slice(30);
  const counts = { total: 40, queued: 2, running: 3, ready: 0, parked: 0, done: 35, notice: 0, stale: 0, conflict: 0 };
  const p = pane({
    read: (url) =>
      /[?&]done=/.test(String(url))
        ? Promise.resolve(reply({ queue: { assistantId: "assistant-1", found: true, stamp: "1:1", page: { done: tail.length, asked: 30, before: 6, next: null, remain: 0, more: false }, tasks: tail, counts } }))
        : Promise.resolve(reply({ queue: headView(head, { counts, page: { next: "6", remain: 5, more: true } }) })),
  });
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueInflight.get("assistant-1");
  await tick();
  assert.match(p.html(), /Load 5 more/, "the control offers what is under the head");
  p.api.queueShown.set("assistant-1", p.api.queueWindowOf("assistant-1") + 50);
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueOlderOf("assistant-1").inflight;
  await tick();
  const html = p.html();
  assert.equal(rowIds(html).length, 40, "every row is drawn");
  assert.doesNotMatch(html, /Load \d+ more/, "and the control retires: there is nothing left to ask for");
  assert.match(html, /data-as-qmore-end="1"/, "with a line that says so");
  assert.match(html, /every finished task is shown/, "in plain words, not by silence");
});

// ---- 5. a task filed mid-open ----------------------------------------------------------------------
test("a task filed mid-open is drawn at its place, marked new, and the counts moved with it", async (t) => {
  let tasks = headRows();
  const p = pane({ read: () => Promise.resolve(reply({ queue: headView(tasks) })) });
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueInflight.get("assistant-1");
  await tick();
  assert.equal(rowIds(p.html()).length, 35, "the first paint drew the page it was given");
  assert.doesNotMatch(p.html(), /data-as-qnew/, "and marked nothing: a cold pane's everything would be new");

  // THE ROW THE READER FILED, while they were reading: id 201, queued, so it belongs ABOVE every finished row.
  tasks = [...tasks, { id: 201, title: "filed while you were reading", state: "queued", files: [], summary: true, threads: [] }];
  const counts = { ...headView(tasks).counts, total: 201, queued: 3, done: 195 };
  p.api.queueCache.set("assistant-1", { view: headView(tasks, { counts }), at: Date.now(), error: null, loading: false });
  p.api.renderAssistantQueue("assistant-1", true);
  const html = p.html();
  const ids = rowIds(html);
  assert.ok(ids.includes(201), "the new row is on the pane");
  const order = ids.indexOf(201);
  assert.ok(order > ids.indexOf(200) && order < ids.indexOf(195), `and in its place - after the open rows, above the finished ones (at ${order})`);
  assert.match(cardOf(html, 201), /data-as-qnew="1"/, "it wears the new mark");
  assert.match(cardOf(html, 201), />new</, "in the pane's own quiet chip");
  assert.match(html, /3 queued/, "and the counts line moved with it");

  // AN OLD ROW THAT MERELY CAME INTO VIEW IS NOT NEW: growing the page is not filing a task.
  const bigger = [...tasks, ...Array.from({ length: 30 }, (_, i) => ({ id: 165 - i, title: `older ${165 - i}`, state: "done", files: [], summary: true, threads: [] }))];
  const p3 = pane({ read: () => Promise.resolve(reply({ queue: headView(bigger, { head: 60, done: 60, counts }) })) });
  p3.api.renderAssistantQueue("assistant-1", true);
  await p3.api.queueInflight.get("assistant-1");
  await tick();
  p3.api.queueCache.set("assistant-1", { view: headView(bigger, { head: 60, done: 60, counts }), at: Date.now(), error: null, loading: false });
  p3.api.renderAssistantQueue("assistant-1", true);
  const grown = p3.html();
  assert.equal(rowIds(grown).length, 66, "the page grew by 30 rows (6 open plus 60 finished)");
  assert.doesNotMatch(grown, /data-as-qnew/, "and not one of them is marked new");
});

// ---- 6. the reader's place -------------------------------------------------------------------------
test("a row settling to done does not move the reader's scroll", async (t) => {
  // A pane scrolled 500px into the list, and an OPEN row whose id sits BELOW the row the reader is on: it settles to
  // done, so it leaves the open block at the top and lands in the finished block at its own id - one row the reader is
  // not looking at moves out from above them, and everything under it would shift up if the pane did not put it back.
  const open = [
    { id: 200, title: "still running", state: "running", files: [], summary: true, threads: [] },
    { id: 199, title: "still running", state: "running", files: [], summary: true, threads: [] },
    { id: 198, title: "waiting", state: "queued", files: [], summary: true, threads: [] },
    { id: 100, title: "an old row that settles now", state: "queued", files: [], summary: true, threads: [] },
  ];
  const done = Array.from({ length: 40 }, (_, i) => ({ id: 197 - i, title: `done ${197 - i}`, state: "done", files: [], summary: true, threads: [] }));
  const before = [...open, ...done];
  const after = [
    ...open.slice(0, 3),
    // the settle: #100 leaves the open bucket and lands in the finished one, at its own id - below the reader
    ...done.slice(0, 38),
    { ...open[3], state: "done" },
    ...done.slice(38),
  ];
  const p = pane({ read: () => Promise.resolve(reply({ queue: headView(before) })), scrollTop: 500 });
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueInflight.get("assistant-1");
  await tick();
  const drawn = rowIds(p.html());
  // The reader is looking at the row at the top of the viewport, and its offset from the scroller's edge.
  const anchor = p.api.queueAnchorTake(p.host);
  assert.ok(anchor, "the pane has an anchor to hold");
  assert.equal(anchor.id, String(drawn[Math.floor(500 / ROW_H)]), `the top of the viewport is row ${anchor.id}`);
  assert.ok(Number(anchor.id) > 100, `the row that settles has a lower id, so it lands under the anchor (${anchor.id})`);
  const anchorOffset = anchor.offset;
  const scrollBefore = p.scroller.scrollTop;

  // THE ANSWER THAT MOVED A ROW ABOVE THEM.
  p.api.queueCache.set("assistant-1", { view: headView(after), at: Date.now(), error: null, loading: false });
  p.api.renderAssistantQueue("assistant-1", true);
  const afterOffset = (() => {
    const ids = rowIds(p.html());
    const index = ids.indexOf(Number(anchor.id));
    return index * ROW_H - p.scroller.scrollTop;
  })();
  assert.notEqual(p.scroller.scrollTop, scrollBefore, `the scroll was corrected (${scrollBefore} to ${p.scroller.scrollTop})`);
  assert.ok(Math.abs(afterOffset - anchorOffset) < 1, `row ${anchor.id} sits where it sat: ${afterOffset} against ${anchorOffset}`);
});

// ---- 7. the fold that asks -------------------------------------------------------------------------
test("a head row's fold asks for the row, and the card it redraws carries the detail", async (t) => {
  const shown = headRows();
  const full = { id: 195, title: "done 195", state: "done", files: ["public/x.js"], threads: ["thread-195"], detail: "the prose the head dropped", worktree: `${TREES}tree-195`, trees: [{ path: `${TREES}tree-195` }] };
  const p = pane({
    read: (url) => (/[?&]row=/.test(url) ? Promise.resolve(reply({ queue: { tasks: [full], counts: headView(shown).counts, stamp: "1000:200" } })) : Promise.resolve(reply({ queue: headView(shown) }))),
  });
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueInflight.get("assistant-1");
  await tick();
  const card = cardOf(p.html(), 195);
  assert.match(card, /data-as-qload="1"/, "the head row's disclosure says it has to ask");
  assert.match(card, /open to load/, "and says so in its summary");
  assert.doesNotMatch(card, /the prose the head dropped/, "the prose is not on the pane");

  // OPENING IT: the pane reads that ONE row and merges it into the cache.
  const read = await p.api.loadQueueRow("assistant-1", 195);
  assert.equal(read.detail, "the prose the head dropped");
  assert.ok(p.calls.some((url) => /[?&]row=195$/.test(url)), `the fold's read named one row: ${p.calls.join(" ")}`);
  const cached = p.api.queueCache.get("assistant-1").view.tasks.find((row) => row.id === 195);
  assert.equal(cached.detail, "the prose the head dropped", "the row is in the cache now");
  // …and the card that row draws is the full one: its prose, its tree, and NO asking disclosure.
  const redrawn = p.api.taskCardHtml(cached, "full", { own: "assistant-1", jobs: new Map(), byId: new Map(), alerts: [] });
  assert.match(redrawn, /the prose the head dropped/, "the redrawn card carries the detail");
  assert.doesNotMatch(redrawn, /data-as-qload/, "and no longer has to ask");
});

// ---- 8. what drives the read, and what it must not start -------------------------------------------
test("a jobs frame is one debounced read, the backstop is a timeout, and the pane starts NO interval", async (t) => {
  let intervals = 0;
  const timeouts = [];
  const realSetInterval = globalThis.setInterval;
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setInterval = (...a) => {
    intervals += 1;
    return realSetInterval(...a);
  };
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const id = realSetTimeout(fn, ms, ...rest);
    if (typeof id?.unref === "function") id.unref();
    if (ms >= 4000) timeouts.push({ ms, id });
    return id;
  };
  const listeners = new Map();
  try {
    const p = pane({ read: () => Promise.resolve(reply({ queue: headView(headRows()) })) });
    p.state.es = { addEventListener: (name, fn) => listeners.set(name, fn) };
    // The wiring the page makes at build time: the stream hook and the backstop.
    p.api.queueHeadStart();
    await p.api.queueHeadRefresh({ quiet: false });
    assert.equal(intervals, 0, "the head starts no interval");
    assert.ok(listeners.has("jobs"), "the read is wired to the event source the panel already streams");
    // A BURST OF FRAMES IS ONE READ: five frames inside the debounce, then one read.
    p.calls.length = 0;
    for (let i = 0; i < 5; i += 1) listeners.get("jobs")();
    await new Promise((r) => realSetTimeout(r, 400));
    assert.equal(p.calls.length, 1, `five frames, one read (${p.calls.join(" ")})`);
    // THE BACKSTOP IS A TIMEOUT, NOT AN INTERVAL, and it is the 4 s one.
    const p2 = pane({ read: () => Promise.resolve(reply({ queue: headView(headRows()) })) });
    p2.api.queueHeadRefresh({ quiet: true });
    await p2.api.queueInflight.get("assistant-1");
    assert.equal(intervals, 0, "and no interval is started by a read either");
  } finally {
    globalThis.setInterval = realSetInterval;
    globalThis.setTimeout = realSetTimeout;
  }
});

test("a backstop read that answers the picture already on screen does not repaint it", async () => {
  const answer = reply({ queue: headView(headRows()) });
  const p = pane({ read: () => Promise.resolve(answer) });
  p.api.renderAssistantQueue("assistant-1", true);
  await p.api.queueInflight.get("assistant-1");
  await tick();
  const paints = p.paints.n;
  await p.api.loadQueue("assistant-1", { quiet: true });
  await tick();
  assert.equal(p.paints.n, paints, "the same picture is not redrawn");
  // A FRAME is never gated that way: it repaints, because a frame means something moved.
  await p.api.loadQueue("assistant-1", { quiet: false });
  await tick();
  assert.equal(p.paints.n, paints + 1, "the frame's read repaints");
});

// ---- 9. THE HEAD'S FIELDS ARE A CONTRACT, NOT A DENYLIST (queue row 1667) ------------------------------------------
// `QUEUE_HEAD_DROP` alone was a guess that aged badly: a field somebody adds to a queue row next month rode into every
// head, page and 4 s read without a word, because "not on the drop list" meant "send it". These two tests make the pair
// of lists the contract and give the payload a ceiling of its own, so the failure is a red that names the field - never
// a leak nobody sees.
test("a new field on a queue row is a named red, not a silent leak into every head", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);
  const full = (await read("/api/assistant/queue?assistantId=assistant-1")).body.queue;
  const head = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body.queue;

  // EVERY FIELD A FULL ROW CARRIES IS CLASSIFIED: dropped as a body, or kept because a card draws it. A field neither
  // list names is the next `detail`, and this line is where its author is told so.
  for (const row of full.tasks) {
    const unknown = queueHeadUnclassified(row);
    assert.deepEqual(
      unknown,
      [],
      `row #${row.id} carries ${unknown.map((k) => `\`${k}\``).join(", ")} - add it to QUEUE_HEAD_KEEP if a card draws it, or to QUEUE_HEAD_DROP if it is a body`,
    );
  }
  // AND A HEAD ROW CARRIES only classified fields plus its own `summary` flag.
  for (const row of head.tasks) {
    const stray = Object.keys(row).filter((k) => k !== "summary" && !QUEUE_HEAD_KEEP.includes(k));
    assert.deepEqual(stray, [], `head row #${row.id} carries ${stray.map((k) => `\`${k}\``).join(", ")}, which no list names`);
  }
  // THE DROP LIST AND THE KEEP LIST DO NOT OVERLAP: a field on both is a contradiction, and the runtime would drop it
  // while the test said the card draws it.
  assert.deepEqual(QUEUE_HEAD_KEEP.filter((k) => QUEUE_HEAD_DROP.includes(k)), [], "no field is both dropped and kept");

  // THE PAYLOAD BUDGET: one carried row may not cost more than the ceiling, measured on the rows this fixture read.
  const perRow = head.tasks.map((row) => bytes(row));
  const worst = Math.max(...perRow);
  const average = perRow.reduce((n, b) => n + b, 0) / perRow.length;
  assert.ok(
    average <= QUEUE_HEAD_ROW_BUDGET,
    `a head row costs ${Math.round(average)} bytes on average, over the ${QUEUE_HEAD_ROW_BUDGET} byte budget: a body has leaked past QUEUE_HEAD_DROP`,
  );
  assert.ok(worst <= QUEUE_HEAD_ROW_BUDGET * 3, `the worst head row costs ${worst} bytes - a field with a body is riding on it`);
});

test("the cursor a read answers is one it takes back, and the id is the cut", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);
  const head = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body.queue;

  // THE READ'S OWN CURSOR: `<the row's stamp>~<its id>`, and the stamp is one it will accept back.
  const [stamp, id] = String(head.page.next).split("~");
  assert.ok(Number.isFinite(Date.parse(stamp)), `the cursor's stamp is a timestamp: ${stamp}`);
  assert.equal(Number(id), 166, "and the id is the row the head stopped on");

  // A COMPOSITE WHOSE STAMP IS NOT A TIMESTAMP IS REFUSED BY NAME - the shape this read never issues.
  const junk = await read(`/api/assistant/queue?assistantId=assistant-1&done=5&before=${encodeURIComponent("not-a-stamp~166")}`);
  assert.equal(junk.status, 400, "a junk stamp in a composite is refused");
  assert.match(junk.body.error, /not the row's stamp/, "and the refusal says which half is wrong");

  // A STALE STAMP OVER A REAL ID STILL CUTS AT THE ID: the row can be rewritten or capped away between two pages, and
  // its id is still the cut - so the answer is the same page a bare id asks for.
  const stale = (await read(`/api/assistant/queue?assistantId=assistant-1&done=5&before=${encodeURIComponent("1999-01-01T00:00:00.000Z~166")}`)).body.queue;
  const bare = (await read("/api/assistant/queue?assistantId=assistant-1&done=5&before=166")).body.queue;
  assert.deepEqual(
    stale.tasks.filter((row) => row.state === "done").map((row) => row.id),
    bare.tasks.filter((row) => row.state === "done").map((row) => row.id),
    "a stale receipt cuts where the id cuts",
  );

  // AND A ROW WHOSE OWN STAMP IS NOT A TIMESTAMP GETS A BARE ID, so the read never prints a cursor it would refuse.
  assert.equal(queuePageCursor({ id: 7, doneAt: "yesterday" }), "7", "a hand-edited stamp makes an id-only cursor");
  assert.equal(queuePageCursor({ id: 7, doneAt: "2026-12-30T11:00:00.000Z" }), "2026-12-30T11:00:00.000Z~7", "a real one rides along");
});

test("an old id with the newest stamp is still carried by a page, exactly once: the stamp never steers the cut", async (t) => {
  // #10 IS THE NON-MONOTONIC ROW: an id far BELOW the head's page, settled with the NEWEST stamp of all. A cut that
  // followed the stamp would place it above the cursor and lose it; the id cut places it under the cursor, where a page
  // owes it.
  const { assistant, queueFile } = await seat(t, { oldOpen: 10 });
  const { read } = routeFor(assistant);
  const head = (await read(`/api/assistant/queue?assistantId=assistant-1&head=${QUEUE_HEAD_DONE}`)).body.queue;
  settle(queueFile, 10);
  const settled = readQueueFile(queueFile).tasks.find((row) => Number(row.id) === 10);
  assert.ok(settled.doneAt > head.page.next.split("~")[0], "the settled row's stamp is newer than the cursor's");

  const seen = new Map(head.tasks.filter((row) => row.state === "done").map((row) => [row.id, "head"]));
  let cursor = head.page.next;
  let pages = 0;
  while (cursor && pages < 20) {
    const page = (await read(`/api/assistant/queue?assistantId=assistant-1&done=${QUEUE_HEAD_DONE}&before=${encodeURIComponent(cursor)}`)).body.queue;
    pages += 1;
    for (const row of page.tasks.filter((x) => x.state === "done")) {
      assert.equal(seen.has(row.id), false, `row #${row.id} came back twice`);
      seen.set(row.id, `page ${pages}`);
    }
    cursor = page.page.next;
    if (!page.page.more) break;
  }
  assert.equal(seen.size, ROWS - OPEN, `every finished row was carried once (${seen.size} of ${ROWS - OPEN})`);
  assert.match(String(seen.get(10)), /^page \d+$/, `the old id with the newest stamp was carried by a page (${seen.get(10)})`);
});

test("?index=1 returns the slim task index with no assistant state, no digest, and minimal task fields", async (t) => {
  const { assistant, queueFile } = await seat(t);
  const store = readQueueFile(queueFile);
  const first = store.tasks.find((x) => x.id === 1);
  first.owner = "assistant-1";
  first.order = 7;
  first.notice = true;
  first.pipelineRun = {
    pipeline: "feature",
    stage: "build",
    trees: [{ path: `${TREES}huge-tree`, branch: "b" }],
    history: [{ note: "heavy" }],
  };
  const second = store.tasks.find((x) => x.id === 2);
  second.pipelineRun = { trees: [{ path: `${TREES}missing-id` }] };
  const third = store.tasks.find((x) => x.id === 3);
  third.pipelineRun = "unreadable";
  writeQueueFile(queueFile, store.tasks, ROWS + 1);

  const { read } = routeFor(assistant);
  const full = (await read("/api/assistant/queue")).body;
  const idx = (await read("/api/assistant/queue?index=1")).body;
  const oneIdx = (await read("/api/assistant/queue?assistantId=assistant-1&index=1")).body;

  assert.equal(full.index, undefined, "default list read is unchanged");
  assert.ok(full.assistant && typeof full.assistant === "object", "default list read still carries assistant state");
  assert.equal(idx.index, true);
  assert.equal(idx.assistant, undefined, "index read omits assistant state");
  assert.equal(oneIdx.assistant, undefined, "single-queue index read omits assistant state");
  assert.equal(oneIdx.queue.index, true);

  const q = idx.queues.find((x) => x.assistantId === "assistant-1");
  const fullQ = full.queues.find((x) => x.assistantId === "assistant-1");
  assert.equal(q.index, true);
  assert.equal(q.name, fullQ.name);
  assert.equal(q.found, fullQ.found);
  assert.equal(q.error, null);
  assert.equal(q.stamp, fullQ.stamp);
  assert.deepEqual(q.counts, fullQ.counts);
  assert.equal(q.digest, undefined, "index read omits digest");
  assert.equal(q.thread, undefined, "index read omits queue thread");
  assert.equal(q.file, undefined, "index read omits queue file");
  assert.equal(q.tasks.length, ROWS, "index carries every row id across the whole queue");

  const t1 = q.tasks.find((x) => x.id === 1);
  assert.deepEqual(t1, {
    id: 1,
    title: first.title,
    state: first.state,
    summary: true,
    owner: "assistant-1",
    order: 7,
    notice: true,
    pipelineRun: { pipeline: "feature", stage: "build" },
  });
  const t2 = q.tasks.find((x) => x.id === 2);
  assert.deepEqual(t2.pipelineRun, {}, "object pipelineRun without pipeline name stays an empty object for unresolved rendering");
  const t3 = q.tasks.find((x) => x.id === 3);
  assert.equal(t3.pipelineRun, "unreadable", "non-object pipelineRun is preserved verbatim");

  const t200 = q.tasks.find((x) => x.id === 200);
  for (const field of ["detail", "trees", "threadTrees", "cut", "files", "worktree", "threads", "thread", "agentRows", "initiatives"]) {
    assert.equal(t200[field], undefined, `index row omits ${field}`);
  }
  const ratio = bytes(full) / bytes(idx);
  assert.ok(ratio > 10, `index payload is ${ratio.toFixed(1)}x smaller (${bytes(idx)} bytes against ${bytes(full)})`);
});
