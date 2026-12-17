// THE SPAWN-DROPPED NOTICE MUST NOT RACE THE CUT IT JUDGES (queue row 1177).
//
// MEASURED BY THE READER, 2026-12-17: the build's cuts register slowly - a SPAWN line's job appears in /api/jobs two
// to several minutes after its turn ends (rows 1167, 1168, 1171, 1172) - while the command audit judged the line
// about a minute in, found nothing, and answered "no job exists for the tree AS <phrase> this line cut". At 08:54
// that notice was filed against row #1172's line while job 6320c831 was already cutting on thread
// wtgui-read-queue-row-1172-in-full-11f874. The author who follows the notice writes the line again, and the second
// line puts a second worker on the same row and the same files - the one-live-agent failure the panel exists to
// prevent, caused by its own notice.
//
// THE CONTRACT THESE CASES PIN, one per acceptance line of the row:
//
//   1. a SPAWN whose cut lands three minutes late produces NO spawn-dropped notice, and the entry ends `applied`
//      naming the job that landed;
//   2. a SPAWN that truly refused still wakes its author, with the refusal's own reason, inside the window;
//   3. the notice never says "nothing was started" unless the store was read and the window has closed - while the
//      window is open the line reads `unresolved` and its sentence says "not yet resolved", and nothing is asked of
//      the author;
//   4. a line the store never holds DOES reach the reader once the window closes, and the notice carries the number
//      of reads that prove the panel waited;
//   5. the row is read as well as the tree: a job whose tree is not registered yet but whose cut stamped the row is
//      the line's run.
//
// The board is a real Assistant over a temp state directory with an injected clock, and the job store is a mutable
// list: these cases are about the judgment's clock and its store reads, not about a cut, which other suites own.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { SPAWN_CUT_WINDOW_MS, cutRunOfSpawn, spawnCutWindowOpen } from "../lib/spawn-check.js";

const T0 = Date.parse("2026-12-17T08:54:00.000Z");
const MINUTE = 60_000;

// The measured late cut: job 6320c831, on the thread the row names, cutting for the turn that wrote the line.
const LATE_TREE = "agent-worktree-gui/.worktrees/canaryLate-6320c8";
const LATE_LINE = "SPAWN KIND implementation AS canaryLate ROW 1172 agent-worktree-gui | land the canary row";

async function board(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-spawn-canary-"));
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
  return { assistant, clock, jobs };
}

// The record the harvest writes BEFORE it carries a line out (`noteSpawnIntent`), and the audit entry it journals
// in the same turn. The debt is what tells the audit a cut was taken up and has not answered.
function cutTakenUp(assistant, { turn = "turn-late", line = LATE_LINE, target = "agent-worktree-gui", phrase = "canaryLate", rowId = 1172, prompt = "land the canary row", at = T0 } = {}) {
  const debt = assistant.noteSpawnIntent({ id: turn, thread: ASSISTANT_THREAD }, { target, existing: false, phrase, rowId, prompt }, at);
  const entry = assistant.commandAudit.journal({
    assistantId: "assistant-1",
    thread: ASSISTANT_THREAD,
    runId: "run-1",
    turn,
    verb: "spawn",
    raw: line,
    parsed: { target, existing: false, from: null, phrase, kind: "implementation", taskId: null, rowId, prompt, promptChars: prompt.length },
    at: new Date(at).toISOString(),
    lineIndex: 0,
    occurrence: 0,
    baseline: { jobIds: [] },
    state: "pending",
  });
  return { debt, entry };
}

const wakesOf = (assistant, rule) => assistant.pendingWake.filter((w) => String(w.rule || "") === rule);
const entryOf = (assistant, turn) => assistant.commandAudit.forTurn(turn).find((e) => e.verb === "spawn" || e.verb === "spawnIn") || null;
const readNow = (assistant, turn) => assistant.reconcileCommandAudit({ id: turn, thread: ASSISTANT_THREAD });

test("a SPAWN whose cut lands three minutes late produces no spawn-dropped notice", async (t) => {
  const { assistant, clock, jobs } = await board(t);
  cutTakenUp(assistant);

  // A minute in - the read the panel actually makes, and the one that filed the notice on 2026-12-17.
  clock.t = T0 + MINUTE;
  readNow(assistant, "turn-late");
  const first = entryOf(assistant, "turn-late");
  assert.equal(first.state, "unresolved", `the first read cannot call a live cut dropped: ${first.state} / ${first.showed}`);
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "nobody is told to write the line again");
  assert.equal(assistant.alerts.filter((a) => a.rule === "command-missing").length, 0, "and no MISSING card is raised");

  // ...and the cut lands three minutes after the turn, which is the measured lag.
  jobs.push({
    id: "6320c831",
    thread: "wtgui-read-queue-row-1172-in-full-11f874",
    runId: "run-6320",
    status: "running",
    cwd: LATE_TREE,
    branch: "wtgui/canaryLate-6320c8",
    queueRow: 1172,
    startedAt: new Date(T0 + 3 * MINUTE).toISOString(),
    origin: { kind: "assistant-spawn", turnId: "turn-late" },
  });
  clock.t = T0 + 3 * MINUTE + 20_000;
  readNow(assistant, "turn-late");
  const late = entryOf(assistant, "turn-late");
  assert.equal(late.state, "applied", `the late cut is the line's run: ${late.state} / ${late.showed}`);
  assert.equal(late.jobId, "6320c831", "the entry names the job that landed, not a guess");

  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "the whole episode woke nobody - one worker, one row");
  assert.equal(assistant.alerts.filter((a) => a.rule === "command-missing").length, 0, "and left no card behind");
  assert.ok(
    assistant.journal.some((e) => e.kind === "spawn-cut-unresolved" && String(e.text).includes("NOT YET RESOLVED")),
    "the board says the cut had not resolved yet, in those words",
  );
});

test("the notice never says nothing was started while the cut window is open", async (t) => {
  const { assistant, clock } = await board(t);
  cutTakenUp(assistant);

  clock.t = T0 + 30_000;
  readNow(assistant, "turn-late");
  const entry = entryOf(assistant, "turn-late");
  assert.equal(entry.state, "unresolved");
  assert.match(String(entry.showed), /not yet resolved/i, `the record says what is true: ${entry.showed}`);
  assert.doesNotMatch(String(entry.showed), /nothing was started/i, "and never the dropped line's sentence");
  assert.doesNotMatch(String(entry.showed), /not carried out/i, "nor its other spelling");
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "the dropped notice does not exist while the window is open");
  assert.equal(Number(entry.cutReads), 1, "the read is counted, so a later MISSING can say how long the panel looked");

  // The state is retryable, which is what puts the store read back on the sentry's clock.
  clock.t = T0 + 2 * MINUTE;
  readNow(assistant, "turn-late");
  assert.equal(entryOf(assistant, "turn-late").state, "unresolved", "still no verdict two minutes in");
  assert.equal(Number(entryOf(assistant, "turn-late").cutReads), 2, "and the second read is counted");
});

test("a line the store never holds reaches the reader once the window closes, with the reads that prove it", async (t) => {
  const { assistant, clock } = await board(t);
  cutTakenUp(assistant);

  for (const at of [T0 + 30_000, T0 + 2 * MINUTE, T0 + 5 * MINUTE]) {
    clock.t = at;
    readNow(assistant, "turn-late");
    assert.equal(entryOf(assistant, "turn-late").state, "unresolved", `still open at ${Math.round((at - T0) / 1000)}s`);
  }
  clock.t = T0 + SPAWN_CUT_WINDOW_MS + MINUTE;
  readNow(assistant, "turn-late");

  const entry = entryOf(assistant, "turn-late");
  assert.equal(entry.state, "MISSING", "the window closed with nothing behind the line, so it IS dropped");
  assert.match(String(entry.showed), /the store was read 3 times over the 6-minute cut window/, `the reads are on the record: ${entry.showed}`);

  const wakes = wakesOf(assistant, "spawn-dropped");
  assert.equal(wakes.length, 1, `a genuinely dropped line reaches its author once, got ${wakes.length}`);
  const said = String(wakes[0].reason);
  assert.match(said, /was not carried out, so nothing was started/, "the notice is the dropped one");
  assert.match(said, /the job store was read 3 times over the 6-minute cut window/, `with the evidence that it waited: ${said}`);
  assert.match(said, /the window is closed with nothing behind this line/, "and that the window is closed");
  assert.match(said, /row #1172/, "and the row the line answers");
  assert.equal(assistant.alerts.filter((a) => a.rule === "command-missing").length, 1, "one board card, not a shower");
});

test("a SPAWN the panel already knows failed is judged at once, not held open", async (t) => {
  const { assistant, clock } = await board(t);
  const { debt } = cutTakenUp(assistant);
  // The harvest's own moment: the spawner answered no run and no card, so the debt is settled `failed`.
  assistant.settleSpawnIntent(debt, "failed");

  clock.t = T0 + 30_000;
  readNow(assistant, "turn-late");
  const entry = entryOf(assistant, "turn-late");
  assert.equal(entry.state, "MISSING", "a cut that already answered nothing needs no window");
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 1, "and its author hears it at once");
});

test("a truly refused SPAWN still wakes its author with the refusal's own reason, inside the window", async (t) => {
  const { assistant, clock } = await board(t);
  cutTakenUp(assistant, { line: "SPAWN KIND research demo | write the docs", rowId: null });
  // The panel's own refusal, journalled at the cut - the door that must keep working while the window is open.
  assistant.journalAdd("spawn-refused", null, "SPAWN KIND research demo: no such project demo - nothing was cut");

  clock.t = T0 + 20_000;
  readNow(assistant, "turn-late");
  const entry = entryOf(assistant, "turn-late");
  assert.equal(entry.state, "refused", `the panel said no, and that is not a clock question: ${entry.state}`);
  const wakes = wakesOf(assistant, "spawn-dropped");
  assert.equal(wakes.length, 1, `the refusal reaches its author, got ${wakes.length}`);
  assert.match(String(wakes[0].reason), /no such project demo/, `with the refusal's own reason: ${wakes[0].reason}`);
});

test("a cut found by its ROW is the line's run even when its tree is not registered yet", async (t) => {
  const { assistant, clock, jobs } = await board(t);
  cutTakenUp(assistant);
  // The cut stamped the row in the write that created the job (lib/jobs/job-record.js `queueRow`) while its tree
  // is still unregistered: the old read, which looked only at the turn and the tree, called this line dropped.
  jobs.push({
    id: "row-stamp-1",
    thread: "wtgui-canary-row",
    status: "running",
    cwd: "",
    queueRow: 1172,
    startedAt: new Date(T0 + 40_000).toISOString(),
    origin: { kind: "assistant-spawn", turnId: "some-other-turn" },
  });

  clock.t = T0 + MINUTE;
  readNow(assistant, "turn-late");
  const entry = entryOf(assistant, "turn-late");
  assert.equal(entry.state, "applied", `the row is the linkage: ${entry.state} / ${entry.showed}`);
  assert.equal(entry.jobId, "row-stamp-1");
});

test("the window's own edges, and the four places a cut is found", () => {
  const at = T0;
  assert.equal(spawnCutWindowOpen(at, T0 + MINUTE), true, "a minute in is inside the window");
  assert.equal(spawnCutWindowOpen(at, T0 + SPAWN_CUT_WINDOW_MS - 1), true, "the last millisecond is inside");
  assert.equal(spawnCutWindowOpen(at, T0 + SPAWN_CUT_WINDOW_MS), false, "the window closes exactly at its number");
  assert.equal(spawnCutWindowOpen(0, T0), false, "a line with no clock is judged now, never held open on a guess");

  const job = { id: "j1", cwd: "C:/trees/canaryLate-6320c8", startedAt: new Date(T0 + MINUTE).toISOString(), origin: { turnId: "turn-1" }, queueRow: 7, prompt: "" };
  assert.equal(cutRunOfSpawn({ jobs: [job], turn: "turn-1", since: T0 })?.id, "j1", "by the turn");
  assert.equal(cutRunOfSpawn({ jobs: [{ ...job, origin: null }], rowId: 7, since: T0 })?.id, "j1", "by the row");
  assert.equal(cutRunOfSpawn({ jobs: [{ ...job, origin: null, queueRow: null }], phrase: "canaryl", since: T0 })?.id, "j1", "by the phrase in the tree's path");
  assert.equal(cutRunOfSpawn({ jobs: [{ ...job, origin: null, queueRow: null, cwd: "elsewhere" }], rowId: 7, since: T0 }), null, "a row in prose is not a row: no prompt line and no stamp answers nothing");
  assert.equal(cutRunOfSpawn({ jobs: [{ ...job, origin: null, queueRow: null, prompt: "SPAWN ROW 7 demo | do it" }], rowId: 7, since: T0 })?.id, "j1", "by a SPAWN line naming the row in the run's prompt");
  assert.equal(cutRunOfSpawn({ jobs: [job], turn: "turn-1", since: T0, exclude: ["j1"] }), null, "a job the turn already had is not its evidence");
});
