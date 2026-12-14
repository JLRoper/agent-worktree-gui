// A SPAWN LINE THAT BECOMES NOTHING WAKES ITS AUTHOR ONCE (queue row 1100).
//
// MEASURED BY THE READER, 2026-12-14, three lines against a standing tree: the journal recorded
// "spawn-lines | turn d4245d58: 1 SPAWN line read - 1 parsed, 0 unparsed", and /api/jobs held no job whose cwd was
// that tree. The reader asked why nothing warned him and there was no answer, because the wake that already existed
// (`wakeRefusedCommand`, queue row 1085) speaks only for a REFUSED line, and neither silent shape is a refusal when
// it happens:
//
//   unparsed     the grammar could not read the line. `spawn-unparsed` was journalled with its length and reason and
//                the line was dropped: no job, no card and no wake. Row 1101 did not touch this half.
//   not applied  the line parsed and the start it named did not happen. A SPAWN IN into a tree whose thread carried a
//                finished run is the measured one.
//
// THE CASES BELOW ARE THE ROW'S OWN PROOF, and each one is red on main 2.23.5:
//
//   1. an unparsed SPAWN wakes once with the line, the parser's own reason and the row it named;
//   2. a SPAWN IN that starts nothing wakes once with the hold sentence and the row (row 1101's judgment, read back
//      through the command audit, not decided a second time here);
//   3. a SPAWN that cuts a tree and starts a worker wakes nobody, and the audit entry names the job it made;
//   4. a REFUSED line is woken once by its own door, and the dropped door stands down for the same turn and line;
//   5. a re-read of the same stored turn - in this process and on a fresh Assistant over the same files - does not
//      wake again;
//   6. a dropped line that named no row is still reported, with the row named as none.
//
// The panel is a real Assistant over a temp state directory, and the spawner is a stub: these cases are about what
// the harvest does with a line, not about a cut, which other suites own.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { parseActions } from "../lib/assistant/actions.js";
import { readSpawnLine } from "../lib/spawn-line.js";

// The tree the reader measured, named by its worktrees path rather than by this machine's drive: the store never
// reads it, and the only thing the cases need is one identity the line, the hold sentence and the wake agree on.
const TREE = "agent-worktree-gui/.worktrees/20261214_1546_ASSISTANT-3_twoQuestionClarifyCardShownOneQuestion";
const OLD_THREAD = "wtgui-read-row-assistant-3-1097-fi-eab4aa";
const OLD_JOB = {
  id: "efa3f9d3",
  thread: OLD_THREAD,
  status: "done",
  cwd: TREE,
  startedAt: "2026-12-14T20:46:11.000Z",
  endedAt: "2026-12-14T20:52:02.000Z",
  origin: { kind: "assistant-spawn", turnId: "turn-2046" },
};

// The unreadable line the row is about: a SPAWN word, a KIND, a row and a target, and no pipe. The grammar refuses
// it for the pipe (lib/assistant/actions.js `spawnLineReason`), which is the sentence the wake has to carry.
const UNPARSED = "SPAWN #1100 KIND implementation demo write the docs";
const UNPARSED_NO_ROW = "SPAWN KIND research demo write the docs";

async function board(t, { spawner = null, jobs = [] } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-spawn-dropped-"));
  const config = {
    jobsFile: path.join(dir, "logs", "jobs.json"),
    defaultCwd: dir,
    assistantFile: path.join(dir, "logs", "assistant.json"),
    charterFile: path.join(dir, "logs", "assistant-charter.md"),
  };
  const project = { name: "agent-worktree-gui", path: path.join(dir, "agent-worktree-gui"), mainBranch: "main", remote: "origin" };
  const make = () => {
    const assistant = new Assistant({
      config,
      jobs: {
        list: () => jobs,
        get: () => null,
        firstOfThread: () => null,
        busyFor: () => ({ held: false, where: null, by: [] }),
        push: () => null,
      },
      getProjects: () => [project],
      spawner,
      onEvent: () => {},
      onLog: () => {},
    });
    assistant.setSettings({ spawn: "auto" });
    return assistant;
  };
  const assistant = make();
  t.after(async () => {
    for (const a of [assistant]) for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (a[timer]) clearTimeout(a[timer]);
    await rm(dir, { recursive: true, force: true });
  });
  return { assistant, dir, make };
}

const turnOf = (id, text) => ({
  id,
  thread: ASSISTANT_THREAD,
  status: "done",
  startedAt: "2026-12-14T21:59:20.000Z",
  endedAt: "2026-12-14T21:59:27.000Z",
  lines: [{ kind: "text", text, at: 1 }],
});

const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const wakesOf = (assistant, rule) => assistant.pendingWake.filter((w) => String(w.rule || "") === rule);
const entryOf = (assistant, turn) => assistant.commandAudit.forTurn(turn).find((e) => e.verb === "spawn" || e.verb === "spawnIn") || null;

test("an unparsed SPAWN wakes its author once with the parser's reason and the row it named", async (t) => {
  const { assistant } = await board(t);
  const turn = "turn-unparsed";
  await assistant.harvest(turnOf(turn, UNPARSED));
  await settle();

  // The parser really does refuse this line, and for the reason the wake has to carry.
  const dry = readSpawnLine(UNPARSED);
  assert.equal(dry.ok, false, "the fixture line is unreadable");
  assert.equal(dry.code, "spawn-unparsed");
  assert.match(dry.reason, /no pipe/, "the reader's own reason is the missing pipe");

  const wakes = wakesOf(assistant, "spawn-dropped");
  assert.equal(wakes.length, 1, `the unparsed line woke its author once, got ${wakes.length}`);
  const said = String(wakes[0].reason);
  assert.ok(said.includes(UNPARSED), "the wake carries the line: " + said);
  assert.match(said, /the line has no pipe/, "the wake carries the parser's own reason: " + said);
  assert.match(said, /the fix: /, "and the reader's remedy");
  assert.match(said, /row #1100/, "and names the row the line wrote: " + said);
  assert.equal(wakes[0].assistantId, "assistant-1", "it went to the assistant whose turn wrote the line");

  const entry = entryOf(assistant, turn);
  assert.ok(entry, "the line was audited");
  assert.ok(entry.droppedWokeAt, "the wake is stamped on the audit entry");
  assert.ok(
    assistant.journal.some((e) => e.kind === "spawn-dropped-wake" && String(e.text).includes(turn)),
    "the journal says the wake went out",
  );
});

test("a SPAWN IN that starts nothing wakes once with the hold sentence and the row", async (t) => {
  // A row-linked SPAWN IN into the measured tree: the cut resolves no new run, so the store keeps nothing of the line
  // and the audit's own reconcile names the thread and the finished run holding the tree (row 1101).
  const { assistant } = await board(t, { spawner: async () => null, jobs: [OLD_JOB] });
  const row = assistant.queueMutate("assistant-1", "add", { title: "the held start", kind: "research" }).task;
  const turn = "turn-held";
  await assistant.harvest(turnOf(turn, `SPAWN IN ${TREE} #${row.id} | Read the work already in this tree.`));
  await settle();

  const wakes = wakesOf(assistant, "spawn-dropped");
  assert.equal(wakes.length, 1, `the line that started nothing woke its author once, got ${wakes.length}`);
  const said = String(wakes[0].reason);
  assert.match(said, new RegExp(OLD_THREAD), "the wake names the thread the tree carries: " + said);
  assert.match(said, /efa3f9d3/, "and the run on it");
  assert.match(said, new RegExp(`row #${row.id}`), "and the row the line named");

  const entry = entryOf(assistant, turn);
  assert.notEqual(entry.state, "applied", "nothing ran, so the line cannot read applied");
  assert.ok(entry.droppedWokeAt, "the wake is stamped on the audit entry");
  assert.equal(wakesOf(assistant, "command-refused").length, 0, "a start that did not happen is not a refusal wake");
});

test("a SPAWN that cuts a tree and starts a worker wakes nobody", async (t) => {
  const jobs = [];
  const turn = "turn-cut-owned";
  const spawner = async (spec) => {
    const created = {
      id: "ff778899",
      thread: "wtgui-fresh-run",
      runId: "run-fresh",
      status: "running",
      cwd: spec.target,
      startedAt: "2026-12-14T21:59:29.000Z",
      origin: { kind: "assistant-spawn", turnId: turn },
    };
    jobs.push(created);
    return created;
  };
  const { assistant } = await board(t, { spawner, jobs });
  await assistant.harvest(turnOf(turn, "SPAWN KIND research agent-worktree-gui | read the docs and write a note"));
  await settle();

  const entry = entryOf(assistant, turn);
  assert.ok(entry, "the line was audited");
  assert.equal(entry.state, "applied", `an applied line is applied: ${entry.showed}`);
  assert.equal(entry.jobId, "ff778899", "and the entry names the job the line made");
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "a line that cut a tree and started a worker wakes nobody");
  assert.equal(wakesOf(assistant, "command-refused").length, 0, "and it is not a refusal");
  assert.ok(!assistant.journal.some((e) => e.kind === "spawn-dropped-wake"), "nothing was woken about it");
});

test("a refused SPAWN wakes once through its own door, and the dropped door stands down for it", async (t) => {
  const { assistant } = await board(t);
  const turn = "turn-refused";
  const line = "SPAWN KIND research #4242 agent-worktree-gui | write the docs";
  await assistant.harvest(turnOf(turn, line));
  await settle();

  const entry = entryOf(assistant, turn);
  assert.equal(entry.state, "refused", "the row check refused the line");
  const refused = wakesOf(assistant, "command-refused");
  assert.equal(refused.length, 1, `the refusal woke its author once, got ${refused.length}`);
  assert.ok(entry.remedyWokeAt, "the refusal's own stamp is on the entry");
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "the dropped door did not wake for a refusal");

  // THE TWO PATHS, ONE LINE: the dropped door is asked for the same turn and line, as a boot re-read would.
  const again = assistant.wakeDroppedSpawn({
    rawLine: line,
    reason: "no such row",
    remedy: "drop the id",
    rowId: 4242,
    turnId: turn,
    who: "assistant-1",
  });
  assert.equal(again, null, "the refusal's stamp answers the dropped door");
  assert.equal(wakesOf(assistant, "command-refused").length, 1, "still one refusal wake");
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 0, "and no second wake from the other path");
  assert.equal(assistant.pendingWake.length, 1, "one line, one wake");
});

test("a re-read of the same turn does not wake again", async (t) => {
  const { assistant, make } = await board(t);
  const turn = "turn-reread";
  const job = turnOf(turn, UNPARSED);
  await assistant.harvest(job);
  await settle();
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 1, "the first read wakes once");

  // The same turn read again in this process: the harvest's own intake, which is what a replay calls.
  assistant.journalSpawnIntake(job, parseActions(UNPARSED));
  assert.equal(wakesOf(assistant, "spawn-dropped").length, 1, "the in-process set answers the second read");

  // ...and read again by a FRESH Assistant over the same files, which is what a boot does.
  const reloaded = make();
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (reloaded[timer]) clearTimeout(reloaded[timer]);
  });
  reloaded.journalSpawnIntake(job, parseActions(UNPARSED));
  assert.equal(wakesOf(reloaded, "spawn-dropped").length, 0, "the durable stamp answers the second boot");
});

test("a dropped line that names no row is still reported, with the row named as none", async (t) => {
  const { assistant } = await board(t);
  await assistant.harvest(turnOf("turn-no-row", UNPARSED_NO_ROW));
  await settle();

  const wakes = wakesOf(assistant, "spawn-dropped");
  assert.equal(wakes.length, 1, "a keyless line is reported");
  const said = String(wakes[0].reason);
  assert.ok(said.includes(UNPARSED_NO_ROW), "the wake carries the line: " + said);
  assert.match(said, /the line names no row/, "the row is named as none: " + said);
  assert.ok(!/row #\d+/.test(said), "and no row id is invented: " + said);
});

test("a keyless SPAWN IN whose spawner returns no run wakes once from the harvest itself", async (t) => {
  // The harvest's own moment, before any reconcile: the line parsed, the spawner answered nothing, and the tree the
  // line named already carried a finished run. The wake is written where the line died, and the audit's later
  // judgment of the same entry is the SAME wake, not a second one.
  const { assistant } = await board(t, { spawner: async () => null, jobs: [OLD_JOB] });
  const turn = "turn-no-run";
  await assistant.harvest(turnOf(turn, `SPAWN IN ${TREE} | Read the work already in this tree.`));
  await settle();

  const wakes = wakesOf(assistant, "spawn-dropped");
  assert.equal(wakes.length, 1, `the line woke its author once, got ${wakes.length}`);
  const said = String(wakes[0].reason);
  assert.match(said, /no run was started/, "the wake carries the hold sentence: " + said);
  assert.match(said, new RegExp(OLD_THREAD), "naming the thread and its run");
  assert.match(said, /the line names no row/, "and the row it never named");
  assert.equal(wakesOf(assistant, "command-refused").length, 0, "this is not a refusal");

  const entry = entryOf(assistant, turn);
  assert.notEqual(entry.state, "applied");
  assert.ok(entry.droppedWokeAt, "the branch's wake is the one that stamped the entry");
  assert.equal(assistant.journal.filter((e) => e.kind === "spawn-dropped-wake").length, 1, "one journal line for one wake");
});
