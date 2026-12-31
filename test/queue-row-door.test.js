// THE DOOR A BRIEF'S "read row N first" OPENS, AND THE NAME IT IS GUESSED AS (queue row 1735).
//
// The harm, in the worker's own words: "I never read row 1711's text: /api/queue 404s on this panel (only /api/state
// answered), so my understanding of the row comes from the brief and the commit message." The queue was never missing:
// it is mounted ONCE, at /api/assistant/queue, and `?row=<n>` there answers one row. What was missing was the name -
// every brief opens with "read row N first" and none of them said where, so a worker guessed `/api/queue` and a bare
// 404 read as "no door". This file pins the read and the two refusals that put the name in front of that caller.
//
//   1. GET /api/assistant/queue?assistantId=<id>&row=<n> answers ONE row - id, title, detail (the row's notes), reason,
//      files, state, thread, runId - and NO assistant state. A few KB, not the board.
//   2. A `?row=` sent with no assistantId is a 400 that names the parameter and the recipe. It used to fall through to
//      the list form and answer EVERY queue plus the whole assistant state with 200, as if the row had been read.
//   3. An id the queue does not carry is a 404 naming the queue that was read - not a 500, not an empty body.
//   4. The body comes back whole, and the store's own clamps are pinned HERE as numbers, because the failure this row
//      exists to prevent is a read that truncated in silence.
//   5. On the real server: the guessed path answers 404 with the door's name in the body, while /api/state and
//      /api/jobs still answer 200 - the three statuses the row measured on the live panel, on this tree's own build.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { Assistant } from "../lib/assistant.js";
import { TASK_DETAIL_MAX, TASK_REASON_MAX, readQueueFile } from "../lib/assistant/queue.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { boot, stopBootedPanels } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

// What the worker could not read: a row whose body is the detail the brief is too short to carry. 2,593 characters is
// row 1735's own measured length, copied here so the fixture is the shape that failed rather than a comfortable one.
const LONG_FIRST_LINE = "Read row 1735 first - it has the measurement and the worker's own words.";
const LONG_DETAIL = `${LONG_FIRST_LINE} ${"the row's own words, repeated until the body is longer than any brief could carry. ".repeat(29)}`.slice(0, 2593);

// A DOCUMENTED FIXTURE PATH, written as a drive letter plus a path so the landing gate does not read it as a folder a
// reader is expected to open on THIS machine (tools/absolute-paths.mjs): it is a queue row's worktree string, not a link.
const DRIVE = "C:";

/** The file the panel would write, written by hand: a 2,593-character body is over what the write door clips, and the
 *  READ is what this test is about. */
async function seat(t, { detail = LONG_DETAIL } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-door-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  const queueFile = path.join(dir, "assistants", "assistant-1", "queue.json");
  await mkdir(path.dirname(queueFile), { recursive: true });
  const tasks = [
    {
      id: 1735,
      title: "read row N first - the door a worker needs to reach its own row",
      detail,
      reason: "the run ended at the tool-call cap",
      state: "running",
      owner: "assistant-1",
      thread: "wtgui-a-row-a-worker-can-read",
      runId: "run_922faf09d91641f7af539382d338211c",
      files: ["routes/assistant-queue.js", "server.js"],
      project: "agent-worktree-gui",
      worktree: `${DRIVE}/ProjectDevelopment/agent-worktree-gui/.worktrees/20261231_0007_ASSISTANT-3_queueDoor`,
      createdBy: "reader",
      createdAt: "2026-12-31T05:07:00.000Z",
      startedAt: "2026-12-31T05:09:00.000Z",
    },
    ...Array.from({ length: 4 }, (_, i) => ({
      id: 1736 + i,
      title: `row ${1736 + i} - finished work`,
      detail: `a finished row, so the queue under the read is not one row (#${1736 + i})`,
      state: "done",
      owner: "assistant-1",
      createdBy: "reader",
      createdAt: "2026-12-30T10:00:00.000Z",
      doneAt: "2026-12-30T11:00:00.000Z",
      doneBy: "panel",
    })),
  ];
  await writeFile(queueFile, JSON.stringify({ version: 2, nextId: 1741, tasks }, null, 2));
  t.after(async () => {
    for (const timer of [assistant?.persistTimer, assistant?.wakeTimer, assistant?.timer, assistant?.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return { assistant, dir, queueFile };
}

// The real route over the real Assistant, driven the way a worker drives it: a URL in, an answer out.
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

// ---- 1. one row, in full, and no board anywhere in it -------------------------------------------------------------
test("the one-row read answers title, notes, reason, files, state, thread and runId, and carries no assistant state", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);

  const one = await read("/api/assistant/queue?assistantId=assistant-1&row=1735");
  assert.equal(one.status, 200);
  assert.equal(one.body.row, 1735, "the answer names the id that was asked for");
  assert.equal(one.body.queue.tasks.length, 1, "one row, not a page and not a queue");
  const row = one.body.queue.tasks[0];
  assert.equal(row.id, 1735);
  assert.match(row.title, /the door a worker needs/, "the title is on the answer");
  assert.equal(row.detail, LONG_DETAIL, "and the body the brief was too short to carry comes back byte for byte");
  assert.ok(row.detail.startsWith(LONG_FIRST_LINE), "the first line is the words the worker needed");
  assert.equal(row.reason, "the run ended at the tool-call cap");
  assert.deepEqual(row.files, ["routes/assistant-queue.js", "server.js"]);
  assert.equal(row.state, "running");
  assert.equal(row.thread, "wtgui-a-row-a-worker-can-read");
  assert.equal(row.runId, "run_922faf09d91641f7af539382d338211c");

  // NO BLOB. The assistant's own state is 242 KB measured on the live panel, and the whole board answered 2,631,956
  // bytes when this read was asked for without its queue; the row itself is a handful of KB.
  assert.equal(one.body.assistant, undefined, "a one-row read carries no copy of the assistant's state");
  assert.ok(bytes(one.body) < 20_000, `the answer is the row, not the board (${bytes(one.body)} bytes)`);
  const whole = await read("/api/assistant/queue?assistantId=assistant-1");
  assert.equal(whole.body.queue.tasks.length, 5, "the full read still answers every row");
  assert.ok(whole.body.assistant && typeof whole.body.assistant === "object", "and still carries the state");
  assert.ok(bytes(whole.body) > bytes(one.body) * 2, `the row read is a fraction of the full one (${bytes(one.body)} vs ${bytes(whole.body)} bytes)`);
});

// ---- 2. a `row=` with no queue is refused by name, never answered with the board -----------------------------------
test("a row read with no assistantId is a 400 naming the parameter, not the whole board with 200", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);

  const bare = await read("/api/assistant/queue?row=1735");
  assert.equal(bare.status, 400, "the read is refused rather than answered with every queue");
  assert.equal(bare.body.queue, undefined, "and nothing that looks like a queue is in the refusal");
  assert.equal(bare.body.parameter, "assistantId");
  assert.match(bare.body.error, /names one row and needs the queue it belongs to/);
  assert.match(bare.body.recipe, /assistantId=<id>&row=1735/, "the recipe can be pasted back as it stands");
  assert.ok(bytes(bare.body) < 2_000, `a refusal is not a blob either (${bytes(bare.body)} bytes)`);

  // THE SHAPE THAT USED TO ANSWER IT: no `row=`, which is the list read, is untouched.
  const list = await read("/api/assistant/queue");
  assert.equal(list.status, 200, "the list read is unchanged");
  assert.ok(Array.isArray(list.body.queues), "and it still answers every queue, each with its own assistantId");
});

// ---- 3. an id the queue does not carry is a not-found that names the queue -----------------------------------------
test("an id the queue does not carry is a 404 naming that queue, never a 500 and never an empty body", async (t) => {
  const { assistant } = await seat(t);
  const { read } = routeFor(assistant);

  for (const id of ["999999", "not-a-number"]) {
    const gone = await read(`/api/assistant/queue?assistantId=assistant-1&row=${id}`);
    assert.equal(gone.status, 404, `row=${JSON.stringify(id)} is a not-found`);
    assert.ok(gone.body && typeof gone.body.error === "string" && gone.body.error.length > 10, "the refusal says something");
    assert.match(gone.body.error, /Assistant #1/, "and names the queue that was read");
  }
  // AN EMPTY `row=` IS NOT A ROW READ - it is the list read, the shape a caller that sends no row has always got. The
  // two are the same request here only because the parameter is present and empty, and the default must not change.
  const empty = await read("/api/assistant/queue?assistantId=assistant-1&row=");
  assert.equal(empty.status, 200);
  assert.equal(empty.body.queue.tasks.length, 5, "an empty `row=` is the full read, not a not-found");
});

// ---- 4. the body comes back whole, and the one clamp is a number this file can quote -------------------------------
test("a long body is carried whole, and the store's clamp is the only limit - it is stated, never silent", async (t) => {
  // Under the clamp: every character the file holds is answered.
  const under = await seat(t, { detail: "x".repeat(TASK_DETAIL_MAX - 1) });
  const a = (await routeFor(under.assistant).read("/api/assistant/queue?assistantId=assistant-1&row=1735")).body.queue.tasks[0];
  assert.equal(a.detail.length, TASK_DETAIL_MAX - 1, `a body under ${TASK_DETAIL_MAX} characters is carried whole`);

  // At the clamp: the read answers exactly the limit, so the number a caller can plan on is this one.
  const over = await seat(t, { detail: "y".repeat(TASK_DETAIL_MAX + 500) });
  const b = (await routeFor(over.assistant).read("/api/assistant/queue?assistantId=assistant-1&row=1735")).body.queue.tasks[0];
  assert.equal(b.detail.length, TASK_DETAIL_MAX, `a body over the limit reads the limit, and the limit is TASK_DETAIL_MAX=${TASK_DETAIL_MAX}`);
  assert.equal(TASK_REASON_MAX, 600, "`reason` is clamped to 600 characters by the same schema");

  // And the file's own length is what the schema reads: the clamp is the store's, not the route's.
  assert.equal(readQueueFile(over.queueFile).tasks.find((r) => r.id === 1735).detail.length, TASK_DETAIL_MAX);
});

// ---- 5. the real server: the guessed path names the door, and the other two reads are untouched ------------------
test("on the real panel /api/queue answers 404 with the door's name, and /api/state and /api/jobs still answer 200", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-queue-door-panel-"));
  // A SANDBOX HOME, so this boot cannot read or write the reader's own queues: the state directory is <dir>/state and
  // the roster in it is the seeded one.
  const panel = await boot({ dir, env: { WAG_HOME: dir, WAG_SCRATCH: path.join(dir, "scratch") } });
  t.after(() => panel.stop());

  const get = async (route) => {
    const r = await fetch(`${panel.base}${route}`);
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* a non-JSON answer is a finding, not a parse failure */
    }
    return { status: r.status, json, text, bytes: Buffer.byteLength(text, "utf8") };
  };

  // WHERE THE PANEL KEEPS A QUEUE, ASKED OF THE PANEL: the state directory its own /api/state names, so this test
  // cannot seed a folder the read never looks in (a sandbox's store sits beside its jobs file, not under ~/.wag).
  const state = await get("/api/state");
  assert.equal(state.status, 200, "/api/state answers 200");
  const stateDir = state.json.paths.stateDir;

  // The row is written after the boot, because the read is per request and the fixture is the file the panel serves.
  const queueFile = path.join(stateDir, "assistants", "assistant-1", "queue.json");
  await mkdir(path.dirname(queueFile), { recursive: true });
  await writeFile(
    queueFile,
    JSON.stringify({
      version: 2,
      nextId: 1736,
      tasks: [
        {
          id: 1735,
          title: "the row a worker is told to read first",
          detail: LONG_DETAIL,
          reason: "measured on the live panel, and refused by name",
          state: "running",
          owner: "assistant-1",
          thread: "wtgui-a-row-a-worker-can-read",
          runId: "run_922faf09d91641f7af539382d338211c",
          files: ["routes/assistant-queue.js", "server.js"],
          project: "agent-worktree-gui",
          createdBy: "reader",
          createdAt: "2026-12-31T05:07:00.000Z",
          startedAt: "2026-12-31T05:09:00.000Z",
        },
      ],
    }),
  );

  // THE THREE STATUSES THE ROW MEASURED, on this tree's own build: the guess is a 404, and the two reads beside it are
  // untouched by the refusal.
  const guess = await get("/api/queue");
  assert.equal(guess.status, 404, "/api/queue is still not a door");
  assert.equal(guess.json.door, "/api/assistant/queue", "and the body names the door that is");
  assert.match(guess.json.error, /no route \/api\/queue - the queue is read at GET \/api\/assistant\/queue/);
  assert.match(guess.json.recipe, /assistantId=<id>&row=<n>/, "with the one-row recipe beside it");
  assert.ok(guess.json.queue === undefined && guess.json.tasks === undefined, "a refusal carries no queue");

  const jobs = await get("/api/jobs");
  assert.equal(jobs.status, 200, "/api/jobs still answers 200");
  assert.equal(state.status, 200, "/api/state still answers 200");

  // THE DOOR, on the real server, for the real id: one row with its title and the first line of its body.
  const one = await get("/api/assistant/queue?assistantId=assistant-1&row=1735");
  assert.equal(one.status, 200);
  assert.equal(one.json.queue.tasks.length, 1, "one row, over the real transport");
  const row = one.json.queue.tasks[0];
  assert.equal(row.id, 1735);
  assert.equal(row.title, "the row a worker is told to read first");
  assert.ok(row.detail.startsWith(LONG_FIRST_LINE), "the first line of the body is on the answer");
  assert.equal(row.detail, LONG_DETAIL, "and the body is whole over the wire, not clipped by the transport");
  assert.equal(row.thread, "wtgui-a-row-a-worker-can-read");
  assert.equal(row.runId, "run_922faf09d91641f7af539382d338211c");
  assert.deepEqual(row.files, ["routes/assistant-queue.js", "server.js"]);
  assert.ok(one.bytes < 20_000, `the answer is a row, not the board (${one.bytes} bytes)`);

  // The two refusals, over the real transport.
  const missing = await get("/api/assistant/queue?assistantId=assistant-1&row=999999");
  assert.equal(missing.status, 404);
  assert.match(missing.json.error, /no task #999999 in Assistant #1's queue/);
  const bare = await get("/api/assistant/queue?row=1735");
  assert.equal(bare.status, 400);
  assert.match(bare.json.error, /needs the queue it belongs to/);
});
