// A CUT THAT LANDED IS NEVER REPORTED DROPPED, AND A CLOSED ROW IS NEVER TOLD TO WRITE ITS LINE AGAIN (queue row 1369).
//
// MEASURED BY THE READER, 2026-12-21 22:09 local. Two [spawn-dropped] notices named SPAWN lines whose cuts had landed
// and merged - row 1364's job b481fc78 (PR 1466, b9fb9911) and row 1358's job 89d2bad7 (PR 1465, c5d580e7) - each
// saying "the store was read 12 times over the 6-minute cut window, and it holds nothing". The store that notice read
// was a copy of the board's state root (its own digest named a charter file inside
// AppData/Local/Temp/wag/1c52de1f/sandbox/data/state), and the copy did not carry the two jobs. The SAME copy's queue
// store carried both rows, `done`, each with the cut the panel wrote at the cut:
//
//   1364  cut {tree: ...20261221_1400_KEY-741984_offPaneDrawsRows, at: 19:01:42.768Z}   line at 19:00:38Z
//   1358  cut {tree: ...20261221_1327_KEY-741984_frameAfterChange,    at: 18:27:41.734Z}   line at 18:27:03Z
//
// So the detector asked the job store four questions and asked the row nothing, and its closing instruction - "write
// the corrected line in your next reply" - would have put a second worker on two closed, merged rows.
//
// THE CASES BELOW ARE THE ROW'S OWN ACCEPTANCE LINES, and each one is red on main eb52a48b:
//
//   1. a SPAWN whose cut landed but whose job the store does not hold is CARRIED OUT, from the row's own receipt, and
//      no drop notice and no MISSING card is written (the reproduction: a cut tree, an empty job store, silence);
//   2. the inverse still reports: a line whose cut truly failed reaches its author once, with the re-issue sentence,
//      because that author does owe the line;
//   3. a row already done is STRUCTURALLY impossible to re-issue: the row's own state stands the wake door down, the
//      entry is judged at once rather than held open, and no text anywhere says "write the corrected line";
//   4. the pure rules of the receipt: a refused cut, a cut from before the line, and a row with no cut answer nothing.
//
// AND THE FOUR FAULTS THE SAME NIGHT SHOWED BESIDE THE FIRST (the second half of the card):
//
//   5. the cut is matched on what it RECORDS - the row id, the row's assigned tree, and the threads the row has
//      carried - so a job whose tree is not in the store's path but whose thread is the row's own is the line's run;
//   6. a refusal is never BORROWED from another row: three lines in one turn, one refused, and the other two are not
//      stamped with its sentence (measured: #1368's kind-mismatch was the `why` on #1367 and #1369);
//   7. an OLD turn's refusal is never replayed as this line's: a refused run that ended hours before the line is
//      history, not the reason the line is owed;
//   8. a notice whose reason names a LIVE JOB never ends with "write the corrected line", because the reason says the
//      work is in flight and the instruction would put a second worker on it.
//
// The board is a real Assistant over a temp state directory with an injected clock; the job store is a mutable list,
// so "the store does not hold the job" is a state this suite can hold still. The queue rows are real rows in the
// assistant's own queue file, written the way the panel writes them.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";
import { SPAWN_CUT_WINDOW_MS, cutRunOfSpawn, refusalAnswersRow, refusedRunOfSpawn, rowCutOfLine, rowIdsInSentence, rowIsClosed } from "../lib/spawn-check.js";
import { liveJobInReason, spawnDroppedText } from "../lib/spawn-dropped.js";

const T0 = Date.parse("2026-12-21T19:00:38.360Z");
const MINUTE = 60_000;
const TREE_1364 = ".worktrees/20261221_1400_KEY-741984_offPaneDrawsRows";
const THREAD_1364 = "wtgui-read-queue-row-1364-in-full-23c65b";
const LINE_1364 = "SPAWN KIND turnover AS offPaneDrawsRows ROW 1364 agent-worktree-gui | Read queue row #1364 in full. This is a reader-reported regression with a screenshot.";

async function board(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-spawn-row-record-"));
  const clock = { t: T0 };
  const jobs = [];
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "logs", "jobs.json"),
      defaultCwd: dir,
      assistantFile: path.join(dir, "logs", "assistant.json"),
      charterFile: path.join(dir, "logs", "assistant-charter.md"),
    },
    jobs: {
      list: () => jobs,
      get: () => null,
      firstOfThread: () => null,
      busyFor: () => ({ held: false, where: null, by: [] }),
      push: () => null,
    },
    getProjects: () => [{ name: "agent-worktree-gui", path: path.join(dir, "agent-worktree-gui"), mainBranch: "main", remote: "origin" }],
    spawner: null,
    onEvent: () => {},
    onLog: () => {},
    now: () => clock.t,
  });
  assistant.setSettings({ spawn: "auto" });
  t.after(async () => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    await rm(dir, { recursive: true, force: true });
  });
  // A row the panel would have written: `queueMutate` makes it, and the fields the cut owns (`cut`, `thread`, `state`)
  // are stamped the way lib/assistant/queue.js stamps them at a cut.
  const row = (input = {}) => {
    const { task } = assistant.queueMutate(PRIMARY_ASSISTANT, "add", { title: input.title || "the row this line answers" });
    const file = assistant.queuePathOf(assistant.assistantRecord(PRIMARY_ASSISTANT));
    const q = JSON.parse(readFileSync(file, "utf8"));
    const at = q.tasks.findIndex((x) => x.id === task.id);
    Object.assign(q.tasks[at], input.stamp || {});
    writeFileSync(file, `${JSON.stringify(q, null, 1)}\n`, "utf8");
    return q.tasks[at].id;
  };
  return { assistant, clock, jobs, row };
}

// The record the harvest writes BEFORE it carries a line out, plus the audit entry it journals for the line. This is
// the live shape: the entry's turn is the turn id, `parsed.rowId` is the row the line named, `parsed.phrase` is the
// tree's AS phrase - the field the false notice named.
function lineRead(assistant, { turn = "c30ee229", rowId = null, phrase = "offPaneDrawsRows", at = T0, line = LINE_1364 } = {}) {
  assistant.noteSpawnIntent({ id: turn, thread: ASSISTANT_THREAD }, { target: "agent-worktree-gui", existing: false, phrase, rowId, prompt: "read the row" }, at);
  return assistant.commandAudit.journal({
    assistantId: PRIMARY_ASSISTANT,
    thread: ASSISTANT_THREAD,
    runId: "run-1369",
    turn,
    verb: "spawn",
    raw: line,
    parsed: { target: "agent-worktree-gui", existing: false, from: null, phrase, kind: "turnover", taskId: null, rowId, prompt: "read the row", promptChars: 12 },
    at: new Date(at).toISOString(),
    lineIndex: 0,
    occurrence: 0,
    baseline: { jobIds: [] },
    state: "pending",
  });
}

const wakesOf = (assistant, rule) => assistant.pendingWake.filter((w) => String(w.rule || "") === rule);
const entryOf = (assistant, turn) => assistant.commandAudit.forTurn(turn).find((e) => e.verb === "spawn" || e.verb === "spawnIn") || null;
const readNow = (assistant, turn) => assistant.reconcileCommandAudit({ id: turn, thread: ASSISTANT_THREAD });

// ---- 1. THE REPRODUCTION: the cut landed, the job store lost it, and nothing is reported -------------------------

test("a cut whose job the store does not hold is carried out from the row's own receipt, and wakes nobody", async (t) => {
  const { assistant, clock, row } = await board(t);
  // The row as the panel wrote it: done, with the cut receipt 64 seconds after the line. The job list is EMPTY -
  // the measured copy of the state root, which is the state the false notice was written in.
  const id = row({
    title: "W2: draw only the rows inside the viewport",
    stamp: {
      state: "done",
      thread: THREAD_1364,
      cut: { tree: TREE_1364, branch: "20261221_1400_KEY-741984_offPaneDrawsRows", runId: "run_b401b6f436a543718e69532620a78b83", thread: THREAD_1364, at: new Date(T0 + 64_000).toISOString() },
    },
  });
  lineRead(assistant, { rowId: id });

  // A minute in, the old read answered `unresolved` and spent the cut window; the row's receipt settles it at once.
  clock.t = T0 + MINUTE;
  readNow(assistant, "c30ee229");
  const first = entryOf(assistant, "c30ee229");
  assert.equal(first.state, "applied", `the row records the cut, so the line was carried out: ${first.state} / ${first.showed}`);
  assert.match(String(first.showed), /records the cut into .*offPaneDrawsRows/, `the sentence names the row's own receipt: ${first.showed}`);
  assert.equal(first.jobId, null, "no job is invented for it");
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "nobody is told to write the line again");

  // And after the window has closed - the moment the notice was raised - the store is still not asked to carry it.
  clock.t = T0 + SPAWN_CUT_WINDOW_MS + MINUTE;
  readNow(assistant, "c30ee229");
  const after = entryOf(assistant, "c30ee229");
  assert.equal(after.state, "applied", `the window closes with the row still answering for the line: ${after.state} / ${after.showed}`);
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "the drop notice does not exist for a cut that cut");
  assert.equal(assistant.alerts.filter((a) => a.rule === "command-missing").length, 0, "and no MISSING card is raised");
  assert.doesNotMatch(assistant.digest(), /offPaneDrawsRows/, "the next turn's digest does not name the line as a failed spawn");
  assert.doesNotMatch(assistant.digest(), /Write the corrected line/, "and never asks for it again");
});

// ---- 2. THE INVERSE: a line whose cut truly failed still reaches its author ---------------------------------------

test("a line whose cut truly failed still wakes its author once, with the sentence that repairs it", async (t) => {
  const { assistant, clock, row } = await board(t);
  // The measured refusal shape, from row 1368's own record: the panel said no, so no tree was cut.
  const id = row({
    title: "tools/measure-main-loop.mjs publishes a viewport it never applies",
    stamp: { state: "running", cut: { refused: true, reason: "refused, no tree cut: an implementation tree cannot stand at the repository root" } },
  });
  lineRead(assistant, { turn: "e945f8de", rowId: id, phrase: "frameAfterChange" });

  clock.t = T0 + 30_000;
  readNow(assistant, "e945f8de");
  assert.equal(entryOf(assistant, "e945f8de").state, "unresolved", "the window is still open, so no verdict yet");
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "and nobody is asked to re-issue it while the window is open");

  clock.t = T0 + SPAWN_CUT_WINDOW_MS + MINUTE;
  readNow(assistant, "e945f8de");
  const entry = entryOf(assistant, "e945f8de");
  assert.equal(entry.state, "MISSING", `a refused cut with nothing behind it is a dropped line: ${entry.state} / ${entry.showed}`);
  const wakes = wakesOf(assistant, "spawn-dropped");
  assert.equal(wakes.length, 1, `the author of a genuinely dropped line hears it exactly once, got ${wakes.length}`);
  const said = String(wakes[0].reason);
  assert.match(said, /was not carried out, so nothing was started/, "the notice is the dropped one");
  assert.match(said, /the job store was read \d+ times? over the 6-minute cut window/, `with the reads that prove the wait: ${said}`);
  assert.match(said, new RegExp(`Write the corrected line in your next reply for row #${id}`), "and the instruction an author who owes the line needs");
  assert.equal(assistant.alerts.filter((a) => a.rule === "command-missing").length, 1, "one board card, not a shower");
});

// ---- 3. THE GUARD: a row already done cannot be re-issued ---------------------------------------------------------

test("a row already done is structurally impossible to re-issue", async (t) => {
  const { assistant, clock, row } = await board(t);
  // A row closed BEFORE this line was written (a duplicate line, the exact shape that would put a second worker on
  // merged work), and no cut receipt that this line could claim.
  const id = row({ title: "the row that is already finished", stamp: { state: "done", thread: THREAD_1364 } });
  lineRead(assistant, { rowId: id, turn: "turn-closed" });

  // Half a minute in: the row is a settled fact, so the line is judged now instead of being held open for a cut
  // nobody needs - and the sentence says what is owed, which is nothing.
  clock.t = T0 + 30_000;
  readNow(assistant, "turn-closed");
  const entry = entryOf(assistant, "turn-closed");
  assert.equal(entry.state, "MISSING", `the store does hold nothing behind it: ${entry.state}`);
  assert.match(String(entry.showed), new RegExp(`row #${id} reads done - nothing is owed`), `the sentence names the closed row: ${entry.showed}`);
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "a closed row's line wakes nobody");

  // The structural half, read straight: the wake door itself refuses the line, whatever the caller believes.
  const direct = assistant.wakeDroppedSpawn({
    rawLine: LINE_1364,
    reason: "no job exists for the tree AS offPaneDrawsRows this line cut",
    rowId: id,
    turnId: "turn-closed",
    who: PRIMARY_ASSISTANT,
    readback: { reads: 12, windowMs: SPAWN_CUT_WINDOW_MS },
  });
  assert.equal(direct, null, "the door answers nothing for a row that reads done");
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "and no notice exists to be written again");
  assert.ok(
    assistant.journal.some((e) => e.kind === "spawn-dropped-settled" && String(e.text).includes(`row #${id}`)),
    "the stand-down is written down, so a reader can see why nobody was woken",
  );

  // Nothing this episode produced can say "write the corrected line".
  const digest = assistant.digest();
  assert.doesNotMatch(digest, /Write the corrected line/, "no re-issue instruction reaches the next turn");
  assert.doesNotMatch(digest, /Spawn attempts that FAILED/, "and the block that invites one does not name it");
  for (const wake of assistant.pendingWake) assert.doesNotMatch(String(wake.reason || ""), /Write the corrected line/);
});

// ---- 4. THE RULES OF THE RECEIPT, read on their own ---------------------------------------------------------------

test("the row's receipt is read on its own terms", () => {
  const at = new Date(T0).toISOString();
  const cut = { tree: TREE_1364, branch: "20261221_1400_KEY-741984_offPaneDrawsRows", thread: THREAD_1364, runId: "run-1", at: new Date(T0 + 64_000).toISOString() };

  assert.equal(rowCutOfLine({ row: { id: 1364, state: "done", cut }, rowId: 1364, at })?.tree, TREE_1364, "a cut after the line is the line's cut");
  assert.equal(rowCutOfLine({ row: { id: 1364, cut: { ...cut, at: new Date(T0 - MINUTE).toISOString() } }, rowId: 1364, at }), null, "a cut from BEFORE the line is another line's cut");
  assert.equal(rowCutOfLine({ row: { id: 1364, cut: { refused: true, reason: "no tree cut" } }, rowId: 1364, at }), null, "a refused cut is no cut");
  assert.equal(rowCutOfLine({ row: { id: 1364 }, rowId: 1364, at }), null, "a row with no receipt answers nothing");
  assert.equal(rowCutOfLine({ row: { id: 1364, cut: { tree: TREE_1364 } }, rowId: 1364, at })?.tree, TREE_1364, "an undated receipt is accepted: the panel wrote it on this row");
  assert.equal(rowCutOfLine({ row: { id: 1363, cut }, rowId: 1364, at }), null, "a receipt on another row is not this line's");
  assert.equal(rowCutOfLine({ row: { id: 1364, cut: { at: cut.at } }, rowId: 1364, at }), null, "a receipt naming no tree, branch or thread is no evidence");

  assert.equal(rowIsClosed({ state: "done" }), true, "done is closed");
  assert.equal(rowIsClosed({ state: "running" }), false, "a running row still owes its line");
  assert.equal(rowIsClosed({ state: "parked" }), false, "a parked row is held, not finished");
  assert.equal(rowIsClosed(null), false, "a row that cannot be read is never called closed");
});

// ---- 5. THE ROW'S OWN THREAD IS WHERE ITS RUN IS FOUND -------------------------------------------------------------

test("a job on the row's own thread is the line's run, with no queueRow and no tree in the store", async (t) => {
  const { assistant, clock, jobs, row } = await board(t);
  const thread = "wtgui-read-queue-row-1370-in-full-479ccc";
  const id = row({ title: "harnessViewportTruth", stamp: { state: "running", thread } });
  // The measured 22:34:59 shape: the line was called dropped while its run worked the row's own thread. The job
  // carries no queueRow and no tree path the phrase could match; the thread is the record the panel wrote.
  const job = { id: "83c6a26b", thread, status: "running", startedAt: new Date(T0 + 60_000).toISOString(), cwd: "" };
  jobs.push(job);
  lineRead(assistant, { turn: "f07d55e4", rowId: id, phrase: "harnessViewportTruth", at: T0, line: "SPAWN KIND turnover AS harnessViewportTruth ROW 1370 agent-worktree-gui | read the row" });

  clock.t = T0 + SPAWN_CUT_WINDOW_MS + MINUTE;
  readNow(assistant, "f07d55e4");
  const entry = entryOf(assistant, "f07d55e4");
  assert.equal(entry.state, "applied", `the row's own thread is the cut's record: ${entry.state} / ${entry.showed}`);
  assert.equal(entry.jobId, "83c6a26b", "and the job it names is the run on that thread");
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "so no drop notice is written for it");

  // The same run is found by the row's ASSIGNED TREE when the store has the path but the job lost its row stamp.
  const byTree = cutRunOfSpawn({
    jobs: [{ id: "j-tree", cwd: TREE_1364, startedAt: new Date(T0 + 60_000).toISOString() }],
    rowId: 9,
    rowTree: TREE_1364,
    since: T0,
  });
  assert.equal(byTree?.id, "j-tree", "the tree the panel assigned the row answers for the line");
});

// ---- 6. A REFUSAL IS NEVER BORROWED FROM ANOTHER ROW --------------------------------------------------------------

test("three lines in one turn: one refusal names its own row and is not stamped on the other two", async (t) => {
  const { assistant, clock, row } = await board(t);
  const refusedRow = row({ title: "harnessViewportTruth", stamp: { state: "running" } });
  const first = row({ title: "the jobs splice", stamp: { state: "running" } });
  const second = row({ title: "the drop detector", stamp: { state: "running" } });
  lineRead(assistant, { turn: "871f90c7", rowId: refusedRow, phrase: "harnessViewportTruth", at: T0, line: `SPAWN KIND turnover AS harnessViewportTruth ROW ${refusedRow} agent-worktree-gui | read row ${refusedRow}` });
  lineRead(assistant, { turn: "871f90c7", rowId: first, phrase: "proveTheJobsSplice", at: T0, line: `SPAWN KIND turnover AS proveTheJobsSplice ROW ${first} agent-worktree-gui | read row ${first}` });
  lineRead(assistant, { turn: "871f90c7", rowId: second, phrase: "dropDetectorTruth", at: T0, line: `SPAWN KIND turnover AS dropDetectorTruth ROW ${second} agent-worktree-gui | read row ${second}` });
  // The panel's refusal, at the cut, naming the row it refused - the measured sentence.
  clock.t = T0 + 2000;
  assistant.journalAdd(
    "spawn-refused",
    null,
    `SPAWN ROW ${refusedRow} agent-worktree-gui: #${refusedRow} is filed as a implementation tree, but the SPAWN says ` +
      "`KIND turnover` - the line governs, so the row is refused by name - nothing was cut",
  );

  clock.t = T0 + SPAWN_CUT_WINDOW_MS + MINUTE;
  readNow(assistant, "871f90c7");
  const entries = assistant.commandAudit.forTurn("871f90c7").filter((e) => e.verb === "spawn");
  const stateOf = (rid) => entries.find((e) => Number(e.parsed?.rowId) === rid)?.state || null;
  assert.equal(stateOf(refusedRow), "refused", "the refused line is refused, in the panel's own sentence");
  assert.notEqual(stateOf(first), "refused", `the first other line is not stamped refused: ${stateOf(first)}`);
  assert.notEqual(stateOf(second), "refused", `the second other line is not stamped refused: ${stateOf(second)}`);
  const borrowed = entries.filter((e) => Number(e.parsed?.rowId) !== refusedRow && /filed as a implementation tree/.test(String(e.showed || "")));
  assert.deepEqual(borrowed.map((e) => e.parsed?.rowId), [], `no other line borrowed #${refusedRow}'s refusal`);
  for (const wake of wakesOf(assistant, "spawn-dropped")) {
    const said = String(wake.reason || "");
    const answers = /the line answers row #(\d+)/.exec(said)?.[1];
    if (String(answers) === String(refusedRow)) continue;
    assert.doesNotMatch(said, /filed as a implementation tree/, `no notice for another row carries it: ${said}`);
  }
  // The rule itself, read straight.
  assert.equal(refusalAnswersRow(`#${refusedRow} is filed as a implementation tree`, second), false, "a sentence naming another row is not this line's");
  assert.equal(refusalAnswersRow(`#${second} is filed as a implementation tree`, second), true, "a sentence naming this row is");
  assert.equal(refusalAnswersRow("no such project demo - nothing was cut", second), true, "a sentence naming no row belongs to the line it was written for");
  assert.deepEqual(rowIdsInSentence(`SPAWN ROW ${refusedRow} proj: #${refusedRow} and #${first}`).sort(), [refusedRow, first].sort(), "both ids are read");
});

// ---- 7. AN OLD TURN'S REFUSAL IS NOT TONIGHT'S ----------------------------------------------------------------

test("a refused run that ended hours before the line is history, not the line's reason", async (t) => {
  const { assistant, clock, jobs, row } = await board(t);
  const id = row({ title: "the row being re-written", stamp: { state: "queued" } });
  const old = {
    id: "old-402",
    thread: "wtgui-an-older-turn",
    status: "failed",
    // The same row, refused at 402 three hours before this line was written.
    queueRow: id,
    startedAt: new Date(T0 - 4 * 60 * MINUTE).toISOString(),
    endedAt: new Date(T0 - 3 * 60 * MINUTE).toISOString(),
    refusal: { by: "provider", kind: "in-flight", status: 402, message: "credits", sentence: "the provider refused this run (HTTP 402): credits. The run had started and made 14 tool calls before it was refused." },
    error: "the provider refused this run (HTTP 402): credits",
  };
  jobs.push(old);
  lineRead(assistant, { turn: "tonight", rowId: id, phrase: "aNewLine", at: T0, line: `SPAWN KIND turnover AS aNewLine ROW ${id} agent-worktree-gui | read the row` });

  clock.t = T0 + SPAWN_CUT_WINDOW_MS + MINUTE;
  readNow(assistant, "tonight");
  const entry = entryOf(assistant, "tonight");
  assert.equal(entry.state, "MISSING", `an old refusal does not answer tonight's line: ${entry.state} / ${entry.showed}`);
  assert.doesNotMatch(String(entry.showed || ""), /HTTP 402|provider refused/, "and the old sentence is not printed as its reason");
  const wakes = wakesOf(assistant, "spawn-dropped");
  assert.equal(wakes.length, 1, "the line is reported on its own merits, once");
  assert.doesNotMatch(String(wakes[0].reason), /HTTP 402|provider refused/, "the notice does not replay the old refusal");

  // The rule, read straight: the same row's refusal INSIDE the window still answers for the line.
  const near = { ...old, id: "near-402", startedAt: new Date(T0 - 2 * MINUTE).toISOString(), endedAt: new Date(T0 - MINUTE).toISOString() };
  assert.equal(refusedRunOfSpawn({ jobs: [near], rowId: id, since: T0 })?.id, "near-402", "a refusal inside the cut window is still this line's");
  assert.equal(refusedRunOfSpawn({ jobs: [old], rowId: id, since: T0 }), null, "a refusal from three hours before is not");
});

// ---- 8. THE INSTRUCTION NEVER CONTRADICTS A LIVE-JOB REASON --------------------------------------------------------

test("a notice whose reason names a live job stops asking for the line to be written again", async (t) => {
  const { assistant } = await board(t);
  const reason = "task #1366 already has a live run (job 2ff3cdf9 on thread wtgui-read-queue-row-1366-in-full-0a2417, running) - a second dispatch would put two workers on the same files";
  assert.deepEqual(liveJobInReason(reason), { jobId: "2ff3cdf9", thread: "wtgui-read-queue-row-1366-in-full-0a2417" }, "the live job is read out of the reason");
  assert.equal(liveJobInReason("the thread WT-1 carried run 3647b3f1, which ended cancelled at 2026-12-20T10:55:10.914Z, and nothing is live on it"), null, "a run that ENDED is not live");

  const said = spawnDroppedText({ turnId: "turn-live", line: "SPAWN KIND turnover ROW 1366 agent-worktree-gui | read", reason, rowId: 1366, remedy: "write the corrected line in your next reply", readback: { reads: 12, windowMs: SPAWN_CUT_WINDOW_MS } });
  assert.doesNotMatch(said, /Write the corrected line/, `the instruction would contradict the reason: ${said}`);
  assert.match(said, /do not write it again/, "it says the opposite, in words an author can act on");
  assert.match(said, /job 2ff3cdf9 on thread wtgui-read-queue-row-1366-in-full-0a2417/, "and names the live run to wait for or steer");
  assert.match(said, /would put a second worker on the same files/, "with the reason the instruction changed");
  assert.doesNotMatch(said, /the window is closed with nothing behind this line/, "and it drops the read-back line that said the store held nothing, which a live job contradicts");

  // The door: a LIVE reason on an OPEN row wakes its author, and the text carries no re-issue sentence.
  const wake = assistant.wakeDroppedSpawn({ rawLine: "SPAWN KIND turnover ROW 1366 agent-worktree-gui | read", reason, rowId: null, turnId: "turn-live", who: PRIMARY_ASSISTANT });
  const text = String(wake?.reason || assistant.pendingWake.find((w) => w.rule === "spawn-dropped")?.reason || "");
  assert.doesNotMatch(text, /Write the corrected line/, `the delivered notice contradicts nothing: ${text}`);
});
