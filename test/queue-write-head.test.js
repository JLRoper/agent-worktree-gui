// A WRITE ANSWERS THE HEAD, NOT THE STORE (queue row 1675).
//
// A POST that changes ONE row used to answer the assistant's whole queue, because the pane caches what a write hands
// it and a write must not make it re-read. Measured on the live store by the worker that landed the head: 464,497
// bytes a write against the head read's 40,076 - eleven times the read the pane actually draws from, for a change that
// is one row. This file pins the two halves of the fix:
//
//   1. THE SERVER. A write's answer carries every OPEN row, the newest page of finished ones and the store's own
//      counts, stamp and archive cursor - and none of the bodies. Its bytes are a fraction of the full view's, and
//      the row the write changed is named in it (as `task` and in the page).
//   2. THE PANE. The answer is drawn as a head: the changed row moves, and the archive pages the reader had already
//      loaded stay on screen under it. That second half is the reason a head-shaped answer is safe at all - the pane
//      keeps its older pages in their own record, so a write can never take them away.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { QUEUE_HEAD_DONE } from "../lib/assistant/queue-ops.js";
import { queueCardsSource, sliceRegions } from "../tools/panel-testkit.mjs";

const OPEN_ROWS = 5;
const DONE_ROWS = 195;
const PROSE =
  "the prose the row was filed with, long enough that a full store of it is the payload the write used to answer with: every row carried its detail, its tree history and its run ledger on every POST";

/** A 200 row queue: five open rows and a finished archive under them, each finished row carrying its bodies. */
function seeded() {
  const tasks = [];
  for (let i = 1; i <= OPEN_ROWS + DONE_ROWS; i += 1) {
    const open = i <= OPEN_ROWS;
    tasks.push({
      id: i,
      title: `row ${i}`,
      detail: `${PROSE} (row ${i})`,
      state: open ? (i === 1 ? "queued" : i === 2 ? "running" : "parked") : "done",
      createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString(),
      createdBy: "reader",
      owner: open ? null : "assistant-1",
      thread: open ? `thread-${i}` : null,
      worktree: `/trees/row-${i}`,
      project: "agent-worktree-gui",
      treeHeld: null,
      reason: open ? "waiting for the gate" : "landed",
      files: ["public/board/queue-detail.js"],
      trees: [{ path: `/trees/row-${i}`, branch: `row-${i}`, kind: "turnover", reason: "cut" }],
      threadTrees: { [`thread-${i}`]: { path: `/trees/row-${i}`, project: "agent-worktree-gui" } },
      runAttempts: [{ runId: `run-${i}`, at: "2026-12-01T00:00:00.000Z" }],
      loopSteers: [{ at: "2026-12-01T00:00:00.000Z", text: PROSE }],
      cut: { tree: `/trees/row-${i}`, branch: `row-${i}`, runId: `run-${i}`, thread: `thread-${i}`, at: "2026-12-01T00:00:00.000Z" },
      doneAt: open ? null : new Date(Date.UTC(2026, 11, 2, 0, 0, i)).toISOString(),
      doneBy: open ? null : "assistant-1",
    });
  }
  return { version: 2, nextId: OPEN_ROWS + DONE_ROWS + 1, tasks };
}

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-write-head-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const queueFile = path.join(dir, "assistants", "assistant-1", "queue.json");
  await writeFile(queueFile, JSON.stringify(seeded()));
  return { assistant, dir };
}

const bytes = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");

test("a write answers every open row and the newest page, never the store - and names the row it changed", async (t) => {
  const { assistant } = await panel(t);
  const full = assistant.queueView("assistant-1");
  const fullBytes = bytes(full);
  const write = assistant.queueMutate("assistant-1", "state", { id: 1, state: "parked", reason: "the gate record could not be read" }, { by: "reader" });
  assert.equal(write.ok, true, `the write landed: ${write.error || ""}`);

  // 1. THE SHAPE.
  const head = write.queue;
  assert.equal(head.head, QUEUE_HEAD_DONE, "the answer says which page it is");
  assert.equal(head.done, QUEUE_HEAD_DONE, "and how many finished rows it carried");
  assert.equal(head.tasks.filter((row) => row.state !== "done").length, OPEN_ROWS, "every open row is in it");
  assert.equal(head.tasks.filter((row) => row.state === "done").length, QUEUE_HEAD_DONE, "and the newest page of finished ones");
  assert.ok(head.tasks.every((row) => row.summary === true), "every row says it is a summary");
  assert.ok(head.tasks.every((row) => row.detail === undefined), "not one row carries the prose");
  assert.ok(head.tasks.every((row) => row.trees === undefined && row.threadTrees === undefined && row.runAttempts === undefined), "nor the bodies");
  assert.deepEqual(head.counts, assistant.queueView("assistant-1").counts, "the counts are the whole store's, not the page's");
  assert.equal(head.stamp, assistant.queueView("assistant-1").stamp, "the file's stamp is the one the write left");
  assert.match(String(head.page.next), /~\d+$/, "the archive cursor names the head's oldest finished row");
  assert.ok(head.page.remain > 0, "and says how many finished rows are under it");
  assert.deepEqual(head.digest, [], "no digest: no turn reads a pane's paint");

  // 2. THE CHANGE IS NAMED.
  assert.equal(write.task.id, 1, "the answer carries the row it wrote as `task`");
  assert.equal(write.task.state, "parked");
  assert.equal(head.tasks.find((row) => row.id === 1).state, "parked", "and the same row in the page says it too");

  // 3. THE BYTES. The full view is the answer this write used to send.
  const writeBytes = bytes(write);
  assert.ok(
    writeBytes * 3 < fullBytes,
    `the write answered ${writeBytes} bytes against the full view's ${fullBytes} (${(writeBytes / fullBytes).toFixed(3)} of it)`,
  );
});

test("the pane draws a write's head answer and keeps the archive pages the reader had loaded", async () => {
  const cards = queueCardsSource();
  const region = sliceRegions(cards, "the queue sub-tab");
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const row = (id, state, title) => ({ id, title, state, summary: true, project: "agent-worktree-gui" });
  const headView = (rows, extra = {}) => ({
    assistantId: "assistant-1",
    name: "Assistant #1",
    thread: "panel-assistant-1",
    file: "/panel/state/assistants/assistant-1/queue.json",
    found: true,
    error: null,
    stamp: "31:2048",
    head: QUEUE_HEAD_DONE,
    done: rows.filter((r) => r.state === "done").length,
    page: { next: "1798657957040.541:3", remain: 40, more: true },
    tasks: rows,
    counts: { total: 45, queued: 1, running: 1, parked: 3, done: 40 },
    digest: [],
    ...extra,
  });

  const hosts = new Map();
  const state = { assistant: { assistantId: "assistant-1" }, assistantView: { subTab: "queue", assistant: "assistant-1" } };
  const hostFor = (id) => {
    if (!hosts.has(id)) hosts.set(id, { id, innerHTML: "" });
    return hosts.get(id);
  };
  const host = (id = "assistant-1") => hostFor(id);
  const calls = [];
  const headRows = [row(1, "queued", "the row the write changes"), row(2, "running", "a running row"), row(3, "done", "newest finished"), row(4, "done", "second finished")];
  const olderRows = [row(40, "done", "an older page's first row"), row(39, "done", "an older page's second row")];
  const apiFetch = (url) => {
    if (String(url).startsWith("/api/jobs")) return Promise.resolve(reply({ jobs: [] }));
    calls.push(String(url));
    if (String(url).includes("&done=")) return Promise.resolve(reply({ queue: { ...headView(olderRows), tasks: olderRows } }));
    return Promise.resolve(reply({ queue: headView(headRows), assistant: {} }));
  };
  // THE WRITE'S ANSWER: a head, exactly what the route now sends - the changed row says parked, and the finished page
  // is the same three newest rows the head read carries.
  const writeAnswer = headView([
    { ...row(1, "parked", "the row the write changes") },
    row(2, "running", "a running row"),
    row(3, "done", "newest finished"),
    row(4, "done", "second finished"),
  ]);
  const posted = [];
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
    `${region}
return { renderAssistantQueue, loadQueue, queueAct, loadQueueOlder, queueOlderOf, queueOlderMerged, queueCache, queueInflight, queueJobs, queueIsHead };`,
  )(
    esc,
    () => ["assistant-1"],
    (id) => ({ id, name: "Assistant #1" }),
    (t) => t,
    hostFor,
    (id, kind) => `as-${id}-${kind}`,
    () => false,
    state,
    apiFetch,
    () => {},
    () => {},
    async (url, body) => {
      posted.push({ url, body });
      return { queue: writeAnswer };
    },
    () => null,
    () => "assistant-1",
    (id) => String(id) === "assistant-1",
  );

  api.renderAssistantQueue("assistant-1", true);
  await api.queueInflight.get("assistant-1");
  assert.equal(api.queueIsHead(api.queueCache.get("assistant-1").view), true, "the pane's own read is the head");
  assert.match(host().innerHTML, /newest finished/, "the head's rows are drawn");

  // THE READER'S OLDER PAGES ARE LOADED, in their own record.
  await api.loadQueueOlder("assistant-1");
  assert.equal(api.queueOlderOf("assistant-1").rows.length, 2, "two archive rows were appended");
  api.renderAssistantQueue("assistant-1");
  assert.match(host().innerHTML, /an older page's first row/, "and they are on the pane");

  // THE WRITE, and its head-shaped answer.
  const out = await api.queueAct("assistant-1", "state", { id: 1, state: "parked" });
  assert.equal(posted.length, 1, "one press, one POST");
  assert.equal(api.queueIsHead(api.queueCache.get("assistant-1").view), true, "the write's answer is a head the pane caches as one");
  const html = host().innerHTML;
  assert.match(html, /the row the write changes/, "the changed row is still drawn");
  assert.match(html, /parked/, "and it draws its new state");
  assert.match(html, /an older page's first row/, "the older page the reader loaded survived the write");
  assert.match(html, /an older page's second row/, "all of it, not just the first row");
});
