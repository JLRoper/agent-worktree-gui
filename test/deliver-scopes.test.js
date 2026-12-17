// A delivery records its TASK, and one deliverables list serves four scopes without merging them.
//
// The defects this file pins, in the order the row names them:
//
//   1. an entry carried a thread, a tree and a branch but NO task, so a task line could only reach its deliveries by
//      a reverse join that fails exactly where it matters: a re-cut task, a row whose thread link never landed, an
//      ad-hoc run. Every entry now records `assistantId#rowId` at harvest;
//   2. the entries recorded before that field existed are joined ONCE - the row's threads first, then the row's
//      worktree against the entry's tree path - and an entry nothing can claim lives only in the board list;
//   3. an aggregate filters on the FULL key, so Assistant #2's #879 is never drawn on Assistant #3's task line;
//   4. the button on a task with nothing is present, quiet and says no number;
//   5. a wave head aggregates the union of its members' task keys, which is what follows a task across re-cuts;
//   6. every scope keeps its own seen mark, so opening one never clears another.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

await import("../public/core/deliver-scopes.js");
const scopes = globalThis.wtDeliverScopes;
await import("../public/core/waves-lane.js");
const lane = globalThis.wtWavesLane;

const { Deliverables, taskKeyOf } = await import("../lib/deliverables.js");
const { startPanel } = await import("../tools/panel-testkit.mjs");

function sandbox(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-deliver-scopes-"));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* a git handle on Windows; the OS temp is throwaway */
    }
  });
  return dir;
}

const esc = (value) =>
  String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A real file in a real tree, a store beside it, and the queue rows this panel holds.
function fixture(t) {
  const dir = sandbox(t);
  const tree = path.join(dir, "tree-879");
  mkdirSync(path.join(tree, "docs", "reports"), { recursive: true });
  const report = path.join(tree, "docs", "reports", "recheck.html");
  writeFileSync(report, "<h1>the recheck</h1>\n");
  const loose = path.join(tree, "docs", "reports", "loose.html");
  writeFileSync(loose, "<h1>the loose one</h1>\n");
  const file = path.join(dir, "logs", "deliverables.json");
  const rows = [
    { assistantId: "assistant-3", id: 879, thread: "t-879", threads: ["t-879", "t-879-old"], worktree: tree, runId: "run-879" },
  ];
  return {
    dir,
    tree,
    report,
    loose,
    file,
    rows,
    store: new Deliverables({ file, log: () => {}, tasks: () => rows }),
    job: { id: "run-879", thread: "t-879", turn: 1, project: "agent-worktree-gui", worktreePath: tree, branch: "b-879" },
    treeAt: { path: tree, branch: "b-879" },
  };
}

// 1. The key is written at harvest, from the row the run belongs to.
test("a settled delivery records the task it was made for, assistant-qualified", (t) => {
  const f = fixture(t);
  const out = f.store.record({ job: f.job, tree: f.treeAt, finalText: `DELIVER file ${f.report} | The recheck`, agent: "a3" });
  assert.equal(out.added, 1);
  const entry = f.store.list().entries[0];
  assert.equal(entry.task, "assistant-3#879", "the entry carries assistantId#rowId, not a bare number");
  assert.equal(entry.thread, "t-879");
  // The file on disk carries it too: a restart reads the key, it is not a read-time decoration.
  const onDisk = JSON.parse(readFileSync(f.file, "utf8"));
  assert.equal(onDisk.entries[0].task, "assistant-3#879");

  // A run whose row cannot be found is UNFILED on purpose and lives only in the board list.
  const loose = f.store.record({
    job: { ...f.job, id: "run-unfiled", thread: "t-unfiled", worktreePath: path.join(f.dir, "elsewhere") },
    tree: { path: path.join(f.dir, "elsewhere"), branch: null },
    finalText: `DELIVER file ${f.loose} | The unfiled recheck`,
    agent: "a3",
  });
  assert.equal(loose.added, 1);
  const unfiled = f.store.list().entries.find((e) => e.jobId === "run-unfiled");
  assert.equal(unfiled.task, null, "nothing matched, so nothing was guessed");
});

test("a task key needs both halves, and a bare row number is not one", () => {
  assert.equal(taskKeyOf("assistant-3", 879), "assistant-3#879");
  assert.equal(taskKeyOf("assistant-3", "879"), "assistant-3#879");
  assert.equal(taskKeyOf("", 879), null);
  assert.equal(taskKeyOf("assistant-3", 0), null);
  assert.equal(taskKeyOf("assistant-3", "879a"), null);
});

// 2. The one backfill pass: threads first, then the worktree against the entry's tree path.
test("the backfill joins an old entry by the row's threads, then by the row's worktree", (t) => {
  const dir = sandbox(t);
  const treeA = path.join(dir, "tree-a");
  const treeB = path.join(dir, "tree-b");
  mkdirSync(treeA, { recursive: true });
  mkdirSync(treeB, { recursive: true });
  const file = path.join(dir, "logs", "deliverables.json");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    JSON.stringify({
      version: 1,
      nextSeq: 4,
      seenSeq: 0,
      entries: [
        {
          seq: 1,
          kind: "file",
          target: path.join(treeA, "a.html").replace(/\\/g, "/"),
          title: "by its thread",
          at: "2026-12-02T10:00:00.000Z",
          thread: "t-old",
          treePath: path.join(dir, "a-tree-that-went").replace(/\\/g, "/"),
        },
        {
          seq: 2,
          kind: "file",
          target: path.join(treeB, "b.html").replace(/\\/g, "/"),
          title: "by its tree",
          at: "2026-12-02T11:00:00.000Z",
          thread: "t-never-landed",
          treePath: treeB.replace(/\\/g, "/"),
        },
        {
          seq: 3,
          kind: "file",
          target: path.join(dir, "c.html").replace(/\\/g, "/"),
          title: "owned by nobody",
          at: "2026-12-02T12:00:00.000Z",
          thread: "t-nowhere",
          treePath: path.join(dir, "no-row-here").replace(/\\/g, "/"),
        },
      ],
    }),
  );
  const rows = [
    { assistantId: "assistant-3", id: 879, thread: "t-live", threads: ["t-old"], worktree: path.join(dir, "re-cut") },
    { assistantId: "assistant-2", id: 812, thread: "t-812", threads: [], worktree: treeB },
  ];
  const log = [];
  const store = new Deliverables({ file, log: (line) => log.push(String(line)), tasks: () => rows });
  const bySeq = (n) => store.list().entries.find((e) => e.seq === n);
  assert.equal(bySeq(1).task, "assistant-3#879", "the row's threads list carries the entry");
  assert.equal(bySeq(2).task, "assistant-2#812", "the fallback is the row's worktree against the entry's tree path");
  assert.equal(bySeq(3).task, null, "an entry no row can claim stays in the board list only");
  assert.equal(log.filter((l) => l.includes("backfilled")).length, 1, "the pass says what it did, once");

  // It is written, so the next boot has nothing to do and says nothing.
  const onDisk = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(onDisk.entries.find((e) => e.seq === 1).task, "assistant-3#879");
  assert.equal(onDisk.entries.find((e) => e.seq === 3).task, null);
  const again = [];
  const reopened = new Deliverables({ file, log: (line) => again.push(String(line)), tasks: () => rows });
  reopened.list();
  assert.equal(again.filter((l) => l.includes("backfilled")).length, 0, "a second load writes nothing and logs nothing");
  assert.equal(reopened.list().entries.length, 3, "no row is lost by the pass");
});

// 3. The aggregate filters on the full key, never on the number alone.
test("a task's rows never include another assistant's row with the same number", () => {
  const entries = [
    { seq: 10, kind: "file", target: "a/ten.html", title: "mine", at: "2026-12-02T10:00:00.000Z", task: "assistant-3#879" },
    { seq: 11, kind: "file", target: "a/eleven.html", title: "theirs", at: "2026-12-02T11:00:00.000Z", task: "assistant-2#879" },
    { seq: 12, kind: "file", target: "a/twelve.html", title: "unfiled", at: "2026-12-02T12:00:00.000Z", task: null },
  ];
  const mine = scopes.rowsFor(entries, scopes.scopeOf("task:assistant-3#879"));
  assert.deepEqual(mine.map((r) => r.seq), [10], "only assistant-3's #879");
  const theirs = scopes.rowsFor(entries, scopes.scopeOf("task:assistant-2#879"));
  assert.deepEqual(theirs.map((r) => r.seq), [11]);
  const wave = scopes.rowsFor(entries, scopes.scopeOf("wave:wave_1", "assistant-3#879,assistant-2#879"));
  assert.deepEqual(wave.map((r) => r.seq), [11, 10], "the wave aggregates both keys, newest first");
  const board = scopes.rowsFor(entries, scopes.scopeOf("board"));
  assert.deepEqual(board.map((r) => r.seq), [12, 11, 10], "the board list still holds every row, unfiled ones included");
  assert.equal(scopes.scopeOf("task:879"), null, "a bare number is not a task scope");
});

// 4. The button is quiet, present, and counts nothing.
test("a task with nothing still draws its button, quiet, and no chip anywhere carries a count", () => {
  const state = { entries: [], marks: {} };
  const html = scopes.chipHtml("task:assistant-3#879", esc, state);
  assert.match(html, /^<button type="button" class="chip wave-deliver is-none"/);
  assert.match(html, /data-deliver-scope="task:assistant-3#879"/);
  assert.match(html, /data-deliver-kind="task"/);
  assert.doesNotMatch(html, /is-new/, "nothing has arrived, so nothing glows");
  const text = html.replace(/<[^>]*>/g, "").trim();
  assert.equal(text, "deliverables", "the label is one word and no number");
  assert.doesNotMatch(text, /\d/, "no counter anywhere");

  const withRow = scopes.chipHtml("task:assistant-3#879", esc, {
    entries: [{ seq: 4, kind: "file", target: "a/x.html", task: "assistant-3#879", at: "2026-12-02T10:00:00.000Z" }],
    marks: {},
  });
  assert.match(withRow, /wave-deliver is-new/, "a row above the mark glows");
  assert.equal(withRow.replace(/<[^>]*>/g, "").trim(), "deliverables");
  const seen = scopes.chipHtml("task:assistant-3#879", esc, {
    entries: [{ seq: 4, kind: "file", target: "a/x.html", task: "assistant-3#879", at: "2026-12-02T10:00:00.000Z" }],
    marks: { "task:assistant-3#879": { seq: 4 } },
  });
  assert.doesNotMatch(seen, /is-new/, "a mark at the newest row clears the glow");
  assert.doesNotMatch(seen, /is-none/, "and the button is no longer dashed");
});

// 5. The wave head sums its tasks, and the lane draws both scopes.
test("a wave head aggregates its members' task keys, and its lines carry their own", () => {
  const wave = {
    id: "wave_1",
    title: "the first wave",
    state: "ready",
    stateWord: "ready",
    members: [
      { id: 879, assistantId: "assistant-3", title: "a", state: "running" },
      { id: 812, assistantId: "assistant-3", title: "b", state: "queued" },
      { id: 879, assistantId: "assistant-2", title: "c", state: "queued" },
    ],
  };
  const html = lane.waveHtml(wave, null);
  assert.match(html, /data-deliver-scope="wave:wave_1"/, "the aggregate is at the wave head");
  assert.match(html, /data-deliver-tasks="assistant-3#879,assistant-3#812,assistant-2#879"/, "its scope is every member's key");
  assert.equal((html.match(/data-deliver-scope="task:assistant-3#879"/g) || []).length, 1, "one quiet button per task line");
  assert.match(html, /data-deliver-scope="task:assistant-2#879"/, "an id repeated under another assistant is its own line");

  const entries = [
    { seq: 20, kind: "file", target: "a/one.html", task: "assistant-3#879", at: "2026-12-02T10:00:00.000Z" },
    { seq: 21, kind: "file", target: "a/two.html", task: "assistant-3#812", at: "2026-12-02T11:00:00.000Z" },
    { seq: 22, kind: "file", target: "a/three.html", task: "assistant-2#879", at: "2026-12-02T12:00:00.000Z" },
    { seq: 23, kind: "file", target: "a/other.html", task: "assistant-3#999", at: "2026-12-02T13:00:00.000Z" },
  ];
  const tasks = wave.members.map(lane.memberTaskKey).join(",");
  assert.deepEqual(
    scopes.rowsFor(entries, scopes.scopeOf("wave:wave_1", tasks)).map((r) => r.seq),
    [22, 21, 20],
    "the head sums the wave's three tasks and nothing else",
  );
});

// 6. One mark per scope: the store's own writes, and the page's reading of them.
test("seen marks are independent per scope, and a board mark moves no other", (t) => {
  const f = fixture(t);
  f.store.record({ job: f.job, tree: f.treeAt, finalText: `DELIVER file ${f.report} | The recheck`, agent: "a3" });
  const seq = f.store.list().entries[0].seq;

  const task = f.store.markSeen(seq, { scope: "task:assistant-3#879" });
  assert.equal(task.scope, "task:assistant-3#879");
  assert.equal(task.seq, seq);
  assert.equal(task.moved, true);
  assert.equal(f.store.seenSeq, 0, "the board's watermark did not move");
  assert.equal(f.store.unseenCount, 1, "and the header badge still counts the row");

  const session = f.store.markSeen(seq, { scope: "session:t-879" });
  assert.equal(session.scope, "session:t-879");
  assert.equal(f.store.scopes["task:assistant-3#879"].seq, seq, "the task mark is untouched");

  const wave = f.store.markSeen(seq, { scope: "wave:wave_1" });
  assert.equal(wave.moved, true);
  assert.equal(f.store.scopes["session:t-879"].seq, seq, "a wave's open leaves the session's mark alone");

  const board = f.store.markSeen(seq);
  assert.equal(board.scope, "board");
  assert.equal(f.store.seenSeq, seq, "the header list's own door still moves the board's watermark");
  assert.equal(f.store.scopes["wave:wave_1"].seq, seq, "and a board open clears no narrower scope");
  assert.equal(f.store.unseenCount, 0);

  // The marks are written, and a restart reads them back with the scopes they name.
  const reopened = new Deliverables({ file: f.file, log: () => {}, tasks: () => f.rows });
  const read = reopened.list();
  assert.equal(read.scopes["task:assistant-3#879"].seq, seq);
  assert.equal(read.scopes["session:t-879"].seq, seq);
  assert.equal(read.scopes["wave:wave_1"].seq, seq);
  assert.equal(read.seenSeq, seq);

  // A page's own reading: each scope's glow clears only with its own mark.
  const entries = read.entries;
  const marks = { ...read.scopes, board: { seq: read.seenSeq } };
  assert.equal(scopes.unseenFor(entries, scopes.scopeOf("task:assistant-3#879"), marks), 0);
  assert.equal(scopes.unseenFor(entries, scopes.scopeOf("session:t-879"), marks), 0);
  assert.equal(scopes.unseenFor(entries, scopes.scopeOf("board"), marks), 0);
  const fresh = { board: { seq: 0 }, "task:assistant-3#879": { seq: 0 } };
  assert.equal(scopes.unseenFor(entries, scopes.scopeOf("task:assistant-3#879"), fresh), 1);
  assert.equal(scopes.unseenFor(entries, scopes.scopeOf("session:t-879"), fresh), 1, "an unmarked session still glows");
  assert.equal(scopes.unseenFor(entries, scopes.scopeOf("board"), fresh), 1);
});

test("a mark beyond the newest row is clamped, and a bad scope is refused", (t) => {
  const f = fixture(t);
  f.store.record({ job: f.job, tree: f.treeAt, finalText: `DELIVER file ${f.report} | The recheck`, agent: "a3" });
  const seq = f.store.list().entries[0].seq;
  const ahead = f.store.markSeen(seq + 500, { scope: "session:t-879" });
  assert.equal(ahead.seq, seq, "a page cannot claim a future the list does not hold");
  const bad = f.store.markSeen(seq, { scope: "somewhere-else" });
  assert.match(bad.error, /scope/);
  const nope = f.store.markSeen("nope", { scope: "session:t-879" });
  assert.match(nope.error, /seq/);
});

// The route the page posts to, with the scope on it: the answer carries the whole map and the board's fields.
test("POST /api/deliverables/seen takes a scope and answers every mark", async (t) => {
  const dir = sandbox(t);
  const report = path.join(dir, "tree", "docs", "reports", "recheck.html");
  mkdirSync(path.dirname(report), { recursive: true });
  writeFileSync(report, "<h1>the recheck</h1>\n");
  const deliverablesFile = path.join(dir, "logs", "deliverables.json");
  mkdirSync(path.dirname(deliverablesFile), { recursive: true });
  writeFileSync(
    deliverablesFile,
    JSON.stringify({
      version: 1,
      nextSeq: 40,
      seenSeq: 0,
      entries: [
        {
          seq: 39,
          kind: "file",
          target: report.replace(/\\/g, "/"),
          title: "The recheck",
          at: "2026-12-02T10:00:00.000Z",
          project: "agent-worktree-gui",
          thread: "t-route",
          task: "assistant-3#879",
          agent: "review-lane",
        },
      ],
    }),
  );
  const panel = await startPanel({ token: "deliver-scope-token", config: { deliverablesFile } });
  t.after(() => panel.stop());
  const auth = { "x-panel-token": "deliver-scope-token", "content-type": "application/json" };

  const before = await (await fetch(`${panel.base}/api/deliverables`)).json();
  assert.equal(before.entries[0].task, "assistant-3#879", "the read carries the task a task line filters on");
  assert.deepEqual(before.scopes, {}, "no marks yet");

  const answer = await fetch(`${panel.base}/api/deliverables/seen`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ seq: 39, scope: "task:assistant-3#879" }),
  });
  const body = await answer.json();
  assert.equal(answer.status, 200, JSON.stringify(body));
  assert.equal(body.scope, "task:assistant-3#879");
  assert.equal(body.seenSeq, 0, "the board's watermark stayed where it was");
  assert.equal(body.scopes["task:assistant-3#879"].seq, 39);

  const after = await (await fetch(`${panel.base}/api/deliverables`)).json();
  assert.equal(after.seenSeq, 0);
  assert.equal(after.scopes["task:assistant-3#879"].seq, 39);
  assert.equal(after.unseenCount, 1, "the badge still counts the row the task line has seen");

  const bad = await fetch(`${panel.base}/api/deliverables/seen`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ seq: 39, scope: "not-a-scope" }),
  });
  assert.equal(bad.status, 400);
});

// 7. THE SEARCH IS EVERY WORD, AND EVERY WORD IS A WILDCARD. A space used to be a literal, so a reader who typed
//    `recheck wave` narrowed to nothing unless one field held that exact run. The rule now: split on whitespace, every
//    segment must match (any of the row's name, title or target), each segment is case-insensitive with `*` spanning
//    any run, and the order does not matter. The rows, the count and the empty sentence are the SAME predicate, so the
//    number beside the box always describes the list under it.
test("a space in the search is an AND, and each word is a wildcard", () => {
  const rows = [
    { seq: 3, kind: "file", target: "/srv/t/docs/reports/wave-delete-recheck.html", title: "The wave delete recheck", task: "assistant-2#900", at: "2026-12-15T10:00:00.000Z" },
    { seq: 2, kind: "file", target: "/srv/t/docs/reports/other.html", title: "The other report", task: "assistant-2#900", at: "2026-12-15T09:00:00.000Z" },
    { seq: 1, kind: "file", target: "/srv/t/docs/wave-delete.md", title: "Wave delete notes", task: "assistant-2#900", at: "2026-12-15T08:00:00.000Z" },
  ];
  const task = scopes.scopeOf("task:assistant-2#900");
  const seqs = (query) => scopes.searchRows(rows, query).map((row) => row.seq);

  assert.deepEqual(seqs("recheck wave"), [3], "both words, in one order - each may sit in a different field");
  assert.deepEqual(seqs("wave recheck"), [3], "the same two words, in the other order");
  assert.deepEqual(seqs("recheck news"), [], "a segment with no hit empties the list");
  assert.deepEqual(seqs("wav*recheck"), [3], "a wildcard inside a segment still hits");
  assert.deepEqual(seqs("recheck "), [3], "a trailing space does not change the result");
  assert.deepEqual(seqs(""), [3, 2, 1], "no query leaves every row, in the list's own order");
  assert.deepEqual(seqs("*"), [3, 2, 1], "a query of stars alone is no query");
  assert.deepEqual(seqs("REPORT other"), [2], "the rule is case-insensitive");

  // THE COUNT AND THE EMPTY SENTENCE ARE THE SAME PREDICATE. A count that disagreed with the rows is the defect this
  // half of the row exists to stop.
  assert.equal(scopes.countFor(task, { entries: rows }, "wave recheck"), "1 of 3 rows");
  assert.equal(scopes.countFor(task, { entries: rows }, "recheck news"), "0 of 3 rows");
  assert.match(scopes.panelBodyHtml(task, esc, { entries: rows }, "recheck news"), /ds-no-match/, "the body says the query hid them");
  assert.doesNotMatch(scopes.panelBodyHtml(task, esc, { entries: rows }, "wave recheck"), /ds-empty/, "and draws the row when every word hits");
});
