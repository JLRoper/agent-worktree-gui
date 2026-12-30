// THE SNAPSHOT'S CHEAP HALF, PINNED (queue row 1311).
//
// Queue row 1300 stopped sending a row's TODO list on every board poll. A row now carries its SUMMARY - `total`, the
// state counts, `oldest` (the lowest-id item still open) and `itemsOmitted` (the length of the list the unfolded read
// brings) - and the items themselves arrive from GET /api/todos. The jobs pane got the same treatment: `completion` and
// `toolTimings` are no longer on the snapshot's job records, the console tail is capped, and `linesOmitted` says how
// much was left out.
//
// Two harness tools read the old shapes and measured nothing: tools/verify-stream-delta.mjs counted `row.todo.items`,
// and tools/measure-stream-bytes.mjs counted `row.todo.items` and picked its write target with it. A harness that reads
// a removed field does not fail - it measures `undefined` and prints a number - so the shape is pinned HERE, where
// test:changed runs on an edit, instead of only in a tool nobody runs until something looks wrong.
//
// One sandbox panel, a real board, and the two state files written before the boot: every assertion reads /api/state,
// the same payload the page reads, so a rename fails by name at the field the page and the harnesses share.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ROOT, git, slash, startPanel } from "../tools/panel-testkit.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const EMAIL = ["summary-shape", "example.invalid"].join(String.fromCharCode(64));

// Four items, and the two that matter are not adjacent: the LOWEST id open is 1, a done item is 2, a doing item is 3
// and a dropped one is 4, so "oldest" can only answer 1 by the rule the strip draws (lowest open id, not last edit).
const ITEMS = [
  { id: 1, text: "the item the strip quotes", status: "todo", owner: null, at: at(90), by: "reader" },
  { id: 2, text: "already closed", status: "done", owner: null, at: at(80), by: "reader" },
  { id: 3, text: "the next one still open", status: "doing", owner: null, at: at(70), by: "reader" },
  { id: 4, text: "not doing this one", status: "dropped", owner: null, at: at(60), by: "reader" },
];

const lines = (n) =>
  Array.from({ length: n }, (_, i) => ({ kind: "text", text: `console line ${i + 1}`, at: at(50), lid: `lid-${i + 1}` }));

// A repo with one linked worktree: the board's two rows, one of which carries the seeded list.
function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-summary-shape-"));
  const repos = path.join(dir, "repos");
  const proj = path.join(repos, "summary-checkout");
  mkdirSync(proj, { recursive: true });
  git(proj, "init", "-q");
  git(proj, "-c", "user.name=Test", "-c", `user.email=${EMAIL}`, "commit", "-q", "--allow-empty", "-m", "first");
  const tree = path.join(proj, ".worktrees", "one");
  git(proj, "worktree", "add", "-q", tree, "-b", "feature/one");

  // The state the panel boots on. `logs/` is where a sandbox keeps jobs.json and todos.json (startPanel's own
  // jobsFile), and a list is keyed `<project>::<forward-slashed tree>` exactly as lib/todos.js keyFor builds it.
  const logs = path.join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  const project = "summary-checkout";
  const listKey = `${project}::${slash(tree)}`;
  writeFileSync(
    path.join(logs, "todos.json"),
    JSON.stringify({
      lists: {
        [listKey]: {
          key: listKey,
          project,
          path: slash(tree),
          nextId: 5,
          items: ITEMS,
          proposal: [],
          journal: [
            { at: at(90), by: "reader", op: "add", id: 1, text: "the item the strip quotes" },
            { at: at(80), by: "reader", op: "done", id: 2, text: "already closed" },
            { at: at(70), by: "assistant-3", op: "doing", id: 3, text: "the next one still open" },
          ],
        },
      },
    }),
    "utf8",
  );
  // Two job records, and the long one carries every field boardJob drops: 45 console lines (inside the store's own 60
  // line tail, so the 40-line cap is what `linesOmitted` has to account for), tool timings, and a settle payload. It
  // also carries the records the pane no longer ships at all (queue row 1639) beside the ones a surface still reads,
  // so the assertions below can tell a field that was cut from a field that was kept.
  writeFileSync(
    path.join(logs, "jobs.json"),
    JSON.stringify({
      savedAt: new Date().toISOString(),
      jobs: [
        {
          id: "job-boarded",
          thread: "wtgui-summary-long",
          turn: 1,
          status: "done",
          prompt: "a long console",
          title: "the long one",
          cwd: slash(tree),
          worktreePath: slash(tree),
          projectPath: slash(proj),
          startedAt: at(10),
          endedAt: at(5),
          toolCallCount: 45,
          lines: lines(45),
          toolTimings: [
            { tool: "terminal", ms: 1200 },
            { tool: "patch", ms: 80 },
            { tool: "read_file", ms: 12 },
          ],
          completion: { outcome: { word: "normal", exitCode: 0 }, finalMessage: "done" },
          // Never drawn by the board (audited in server.js BOARD_JOB_DROPS): each must be absent from the pane.
          answerSalvage: { at: at(6), why: "the answer arrived twice", chars: 12, how: "salvaged" },
          clarifyUnavailable: true,
          reapHeld: { at: at(7), why: "the gateway was still moving it" },
          streamReset: { at: at(8), why: "a reset at line 0", dropped: 4, kept: 0 },
          resolvedWithoutStream: { at: at(5), runStatus: "done", status: "done", why: "found already finished" },
          // Still read by a surface, so still shipped: the queue's requeue reason and the standing rule a manager
          // follows both read these (`lastLine` and `lastEvent` are DERIVED on the card by lib/jobs.js summary, so the
          // fixture seeds the record's own fields and the assertions read the card's).
          lastLine: "the last thing it said",
          lastEventName: "tool.completed",
          workerAt: Date.parse(at(5)),
          artifacts: [],
          approval: null,
          label: null,
        },
        {
          id: "job-short",
          thread: "wtgui-summary-short",
          turn: 1,
          status: "done",
          prompt: "a short console",
          title: "the short one",
          cwd: slash(proj),
          worktreePath: null,
          projectPath: slash(proj),
          startedAt: at(20),
          endedAt: at(15),
          lines: lines(3),
          artifacts: [],
          approval: null,
          label: null,
        },
      ],
    }),
    "utf8",
  );
  return { dir, repos, proj, tree, project };
}

const rowsOf = (snap) => (snap.projects || []).flatMap((p) => p.worktrees || []);
const rowOf = (snap, treePath) => rowsOf(snap).find((r) => slash(r.path) === slash(treePath)) || null;

// The board's own readiness, the same shape tools/verify-stream-delta.mjs waits for: two rows and a completed tree
// list. A panel that never gets there fails by name instead of timing out with nothing said.
async function bootBoard(base) {
  for (let i = 0; i < 60; i += 1) {
    const snap = await fetch(`${base}/api/state`).then((r) => r.json());
    if (rowsOf(snap).length >= 2 && (snap.treeList || {}).completedAt) return snap;
    await sleep(1000);
  }
  throw new Error("the sandbox board never came up with two rows");
}

test("the snapshot's row carries the todo summary, and the jobs pane its cheap half", async (t) => {
  const f = fixture();
  const panel = await startPanel({
    dir: f.dir,
    config: {
      scanRoots: [path.dirname(f.proj)],
      projects: [],
      threads: 1,
      assistant: { enabled: false },
      apiServer: { url: "http://127.0.0.1:9", key: "stub" },
      remoteBranchPolicy: "local-only",
      defaultCwd: f.proj,
    },
  });
  t.after(async () => {
    await panel.stop();
    rmSync(f.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const snap = await bootBoard(panel.base);
  const row = rowOf(snap, f.tree);
  assert.ok(row, "the seeded worktree is a row on the board");

  // ---- THE ROW'S SUMMARY -----------------------------------------------------------------------------------------
  const todo = row.todo;
  assert.ok(todo && typeof todo === "object", "a tree with a list carries a `todo` summary");
  assert.equal(typeof todo.total, "number", "row.todo.total is a NUMBER: this is the count the strip draws");
  assert.equal(todo.total, ITEMS.length, "total counts every item");
  assert.equal(typeof todo.itemsOmitted, "number", "row.todo.itemsOmitted is a NUMBER");
  assert.equal(todo.itemsOmitted, ITEMS.length, "itemsOmitted is the length of the list the unfolded read brings");
  assert.equal(todo.items, undefined, "the items themselves must NOT be on the row any more");
  assert.equal(todo.journal, undefined, "the journal must not be on the row either");
  assert.equal(typeof todo.sig, "string", "sig is the freshness key an open strip compares against");
  assert.equal(todo.done, 1);
  assert.equal(todo.doing, 1);
  assert.equal(todo.dropped, 1);
  assert.equal(todo.open, 2);

  // ---- THE OLDEST OPEN ITEM -------------------------------------------------------------------------------------
  assert.ok(todo.oldest && typeof todo.oldest === "object", "the row carries the oldest open item, not just a count");
  assert.equal(typeof todo.oldest.id, "number", "row.todo.oldest.id is a NUMBER");
  assert.equal(todo.oldest.id, 1, "oldest is the LOWEST id still open: 2 is done, 3 is doing, 4 is dropped");
  assert.equal(todo.oldest.text, ITEMS[0].text, "oldest carries the item's own text");
  assert.equal(todo.oldest.status, "todo", "oldest carries the item's own status");
  assert.equal(typeof todo.oldest.ageMs, "number", "oldest carries a numeric age for the collapsed line");

  // ---- THE UNFOLDED READ BRINGS EXACTLY WHAT itemsOmitted PROMISED ----------------------------------------------
  const q = `project=${encodeURIComponent(f.project)}&path=${encodeURIComponent(slash(f.tree))}`;
  const unfolded = await fetch(`${panel.base}/api/todos?${q}`).then((r) => r.json());
  assert.ok(unfolded.list, "GET /api/todos answers the list itself");
  assert.equal(unfolded.list.items.length, todo.itemsOmitted, "itemsOmitted is exactly the length that read brings");
  assert.equal(unfolded.summary.total, todo.total, "the unfolded read's summary and the row's total agree");
  assert.equal(unfolded.list.items[0].id, todo.oldest.id, "the oldest open item is one of the items that read answers");

  // ---- THE LIST IS LIVE, NOT A CONSTANT ------------------------------------------------------------------------
  const answer = await fetch(`${panel.base}/api/todos`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ op: "done", project: f.project, path: slash(f.tree), id: 1 }),
  }).then((r) => r.json());
  assert.equal(answer.ok, true, `closing item 1 was accepted: ${answer.message || answer.error || ""}`);
  let moved = null;
  for (let i = 0; i < 20 && !moved; i += 1) {
    const next = await fetch(`${panel.base}/api/state`).then((r) => r.json());
    const candidate = rowOf(next, f.tree);
    if (candidate && candidate.todo && candidate.todo.oldest && candidate.todo.oldest.id === 3) moved = candidate;
    else await sleep(250);
  }
  assert.ok(moved, "the summary follows the list: oldest moves to the next lowest OPEN id");
  assert.equal(moved.todo.done, 2, "the closed item moved the done count");
  assert.equal(moved.todo.total, ITEMS.length, "closing an item does not change the total");
  assert.notEqual(moved.todo.sig, todo.sig, "a write moves the freshness key an open strip watches");

  // ---- THE JOBS PANE'S CHEAP HALF ------------------------------------------------------------------------------
  const job = (snap.jobs || []).find((j) => j.id === "job-boarded");
  assert.ok(job, "the seeded job record travels on the snapshot");
  assert.equal(typeof job.linesOmitted, "number", "job.linesOmitted is a NUMBER");
  assert.equal(job.lineCount, 45, "and the count of everything the record holds travels beside it (queue row 1639)");
  assert.equal(job.lines.length, 40, "the console tail is capped at 40 lines on the snapshot");
  assert.equal(job.lines.length + job.linesOmitted, 45, "linesOmitted accounts for every line the cap left out");
  assert.equal(job.completion, undefined, "the settle payload is not sent on every board poll");
  assert.equal(job.toolTimings, undefined, "the completed tool calls are not sent on every board poll");
  assert.equal(job.toolCallCount, 45, "the count the turn head draws IS still sent");
  // THE FIELDS NO SCRIPT DRAWS (queue row 1639): each was on the polled pane and read by nothing under public/.
  for (const key of ["answerSalvage", "clarifyUnavailable", "reapHeld", "streamReset", "resolvedWithoutStream", "projectPath"]) {
    assert.equal(job[key], undefined, `the board pane does not ship ${key}: nothing under public/ reads it`);
  }
  // AND THE ONES A SURFACE DOES READ STAY: cutting a drawn field to save bytes is the regression this row was told to
  // refuse, so the two fields a reader's rule depends on are asserted present rather than assumed.
  assert.equal(job.lastLine, "console line 45", "the queue's requeue reason still reads the last line (built from the tail, so it names the newest one)");
  assert.equal(job.lastEvent?.name, "tool.completed", "the standing rule a manager follows still reads the last event");
  assert.equal(job.lastEvent?.completedTool, true, "and the fact the rule turns on is stated by the panel, not parsed");
  assert.equal(job.prompt, "a long console", "and the card still carries the brief it was given");
  const short = (snap.jobs || []).find((j) => j.id === "job-short");
  assert.ok(short, "the short job record is on the snapshot too");
  assert.equal(short.lines.length, 3, "a job under the cap keeps every line");
  assert.equal(short.linesOmitted, 0, "and says it left none out");
});

// The two harness tools are the readers this whole shape exists for, and they are not tests: a change that puts
// `todo.items` back into one of them would be green everywhere until somebody ran the tool. This reads them, which is
// also what makes `npm run test:changed` select this file when either one is edited.
test("both harness tools count the summary, not the removed list", () => {
  const tools = ["tools/verify-stream-delta.mjs", "tools/measure-stream-bytes.mjs"];
  for (const file of tools) {
    const text = readFileSync(path.join(ROOT, file), "utf8");
    assert.ok(/\.todo\.total\b/.test(text), `${file} counts row.todo.total, the field the snapshot sends`);
    assert.equal(text.includes("items || []).length"), false, `${file} no longer counts a list the snapshot dropped`);
    assert.equal(text.includes("todo.items[0]"), false, `${file} no longer picks an item out of the dropped list`);
  }
});