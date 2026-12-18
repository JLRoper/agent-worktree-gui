// A SPAWN IN THAT STARTS NOTHING MUST NOT READ AS CARRIED OUT (queue row 1101).
//
// MEASURED BY THE READER, 2026-12-14, on main 2.23.3/2.23.4 and the live panel. Three SPAWN IN lines were written
// into tree 20261214_1546_ASSISTANT-3_twoQuestionClarifyCardShownOneQuestion and every one of them read APPLIED in
// state/command-audit.json (21:49:54, 21:56:36 and 21:59:28) while /api/jobs held exactly one job ever in that tree -
// efa3f9d3, whose run ended at 20:52, before any of the three lines was written. Nothing was cut, no run existed, and
// the audit's word for the line was success.
//
// The grammar is NOT the fault and these cases pin that: the harvest's own reader (lib/spawn-line.js `readSpawnLine`)
// reads all five shapes the reader measured, and only the IN-first form loses the task id - which is a field, not a
// refusal. So the five shapes below are regression cases for the grammar, and the cases after them are the two rules
// this row buys:
//
//   1. an applied entry for a SPAWN-family line always names the job it started (or the card that holds it), so a
//      job that was already in the tree when the line was written can never make the line read applied;
//   2. a SPAWN IN into a tree whose thread carried a finished run either starts a run or says in words that no run
//      exists there - and the sentence names the thread, the run, and the remedy that works. A tree whose last run
//      ENDED did not refuse the line (queue row 1203): the re-issue rule accepts it, so the line is MISSING and the
//      sentence says to write it again. A tree with a LIVE run is the refusal, and keeps its own sentence.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { reconcileEntry } from "../lib/assistant/command-audit.js";
import { readSpawnLine } from "../lib/spawn-line.js";
import { spawnInHold } from "../lib/spawn-in-hold.js";

// The tree the reader measured, named by its worktrees path rather than by this machine's drive: the test only
// needs it to be one identity that the parsed target and the job records agree on, and the store never reads it.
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

const entryFor = (over = {}) => ({
  assistantId: "assistant-3",
  thread: "panel-assistant-3",
  runId: "run-1",
  turn: "turn-2159",
  verb: "spawnIn",
  raw: `SPAWN IN ${TREE} KIND implementation #1097 | Read the work already in this tree.`,
  parsed: { target: TREE, existing: true, from: null, phrase: null, kind: "implementation", taskId: 1097, rowId: null, prompt: "Read the work", promptChars: 18 },
  at: "2026-12-14T21:59:28.000Z",
  lineIndex: 0,
  occurrence: 0,
  baseline: {},
  state: "pending",
  ...over,
});

// ---- the grammar: five measured shapes, read by the harvest's own reader ----------------------------------------
test("the five measured shapes all parse, and only the IN-first form loses the task id", () => {
  const shapes = [
    { name: "IN-first with KIND and id", text: `SPAWN IN ${TREE} KIND implementation #1097 | Read the work.`, taskId: null },
    { name: "KIND then id then IN", text: `SPAWN KIND implementation #1097 IN ${TREE} | Read the work.`, taskId: 1097 },
    { name: "IN with no kind", text: `SPAWN IN ${TREE} | Read the work.`, taskId: null },
    { name: "KIND then IN with no id", text: `SPAWN KIND implementation IN ${TREE} | Read the work.`, taskId: null },
    { name: "KIND then ROW then IN", text: `SPAWN KIND implementation ROW 1097 IN ${TREE} | Read the work.`, taskId: null, rowId: 1097 },
  ];
  for (const shape of shapes) {
    const out = readSpawnLine(shape.text);
    assert.equal(out.ok, true, `${shape.name} parses: ${out.reason || ""}`);
    assert.equal(out.line.form, "SPAWN IN", `${shape.name} is the IN form`);
    assert.equal(out.line.kind, shape.name === "IN with no kind" ? null : "implementation", `${shape.name} kind`);
    assert.equal(out.line.taskId, shape.taskId, `${shape.name} task id`);
    if (Object.hasOwn(shape, "rowId")) assert.equal(out.line.rowId, shape.rowId, `${shape.name} row id`);
  }
});

// ---- rule 1: applied always names the job (or the card), never a run the tree already had -----------------------
test("a SPAWN IN is not applied on the job the tree already carried, and the entry names the thread and the run", () => {
  const out = reconcileEntry(entryFor(), { jobs: () => [OLD_JOB], alerts: () => [], journal: () => [] });
  assert.notEqual(out.state, "applied", "a finished run that predates the line is not evidence the line ran");
  // A TREE WHOSE LAST RUN ENDED DID NOT REFUSE THE LINE (queue row 1203): the store holds no run for the line, which
  // is MISSING, and `refused` is kept for a LIVE holder only. The sentence still names the thread and the run.
  assert.equal(out.state, "MISSING");
  assert.equal(out.jobId || null, null, "a line with no run of its own names no job");
  assert.match(out.showed, new RegExp(OLD_THREAD), "the sentence names the thread the tree carries");
  assert.match(out.showed, /efa3f9d3/, "and the run on it");
  assert.match(out.showed, /nothing is live on it/, "and says nothing is holding the tree");
  assert.match(out.showed, /write the SPAWN IN again/, "and names the remedy that works: the tree takes a re-issue");
  assert.doesNotMatch(out.showed, /is refused/, "a dead tree is not a refusal");
});

test("a SPAWN IN that did start a run is applied and names that job", () => {
  const fresh = { ...OLD_JOB, id: "aa11bb22", thread: "wtgui-fresh", status: "running", startedAt: "2026-12-14T21:59:29.000Z", endedAt: null, origin: { turnId: "turn-2159" } };
  const out = reconcileEntry(entryFor(), { jobs: () => [OLD_JOB, fresh], alerts: () => [], journal: () => [] });
  assert.equal(out.state, "applied");
  assert.equal(out.jobId, "aa11bb22", "the entry carries the id of the job the line created");
});

test("a SPAWN IN whose tree holds a LIVE run is refused by name, naming the holder", () => {
  const live = { ...OLD_JOB, id: "cc33dd44", thread: "wtgui-busy", status: "running", endedAt: null };
  const out = reconcileEntry(entryFor(), { jobs: () => [live], alerts: () => [], journal: () => [] });
  assert.equal(out.state, "refused");
  assert.match(out.reason, /wtgui-busy/);
  assert.match(out.reason, /cc33dd44/);
  assert.match(out.reason, /held by run/);
});

test("a refusal the panel wrote wins over the thread sentence, and it is still not applied", () => {
  const out = reconcileEntry(entryFor(), {
    jobs: () => [OLD_JOB],
    alerts: () => [],
    journal: () => [
      {
        id: 1,
        kind: "spawn-refused",
        at: "2026-12-14T21:59:28.500Z",
        text: `SPAWN IN ${TREE} (line 1417 chars): this tree is recorded as a turnover tree, but the SPAWN says \`KIND implementation\` - nothing was cut`,
      },
    ],
  });
  assert.equal(out.state, "refused");
  assert.match(out.reason, /recorded as a turnover tree/);
});

test("a SPAWN entry is not applied on a job that started before the line either", () => {
  const entry = entryFor({
    verb: "spawn",
    parsed: { target: "demo", existing: false, phrase: "auditDemo", kind: "research", taskId: null, rowId: null, prompt: "go", promptChars: 2 },
  });
  const stale = { id: "ee55ff66", thread: "wtgui-auditdemo-1", status: "done", cwd: "trees/auditDemo-1", startedAt: "2026-12-14T18:00:00.000Z", endedAt: "2026-12-14T18:10:00.000Z" };
  const out = reconcileEntry(entry, { jobs: () => [stale], alerts: () => [], journal: () => [] });
  assert.notEqual(out.state, "applied");
});

test("spawnInHold answers null for a tree with no run at all, so a fresh tree keeps its own MISSING sentence", () => {
  assert.equal(spawnInHold(TREE, [], {}), null);
  assert.equal(spawnInHold(TREE, [{ id: "x", cwd: "elsewhere", status: "done" }], {}), null);
});

// ---- rule 2: the harvest itself refuses in words, and the entry it leaves is not applied ------------------------
async function board(t, { spawner = null, jobs = [] } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-spawn-in-applied-"));
  const project = { name: "agent-worktree-gui", path: path.join(dir, "agent-worktree-gui"), mainBranch: "main", remote: "origin" };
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
    getProjects: () => [project],
    spawner,
    onEvent: () => {},
    onLog: () => {},
  });
  assistant.setSettings({ spawn: "auto" });
  t.after(async () => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    await rm(dir, { recursive: true, force: true });
  });
  return { assistant, dir };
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

test("a SPAWN IN that starts no run says so in words, naming the thread and the run the tree carried", async (t) => {
  const { assistant } = await board(t, { spawner: async () => null, jobs: [OLD_JOB] });
  await assistant.harvest(turnOf("turn-norun", `SPAWN IN ${TREE} | Read the work already in this tree before you touch anything.`));
  await settle();

  // The tree's last run ENDED, so nothing here is a refusal (queue row 1203): the panel starts nothing and says so,
  // and the remedy it names is the one that works, writing the SPAWN IN again.
  const said = assistant.journal.filter((e) => e.kind === "spawn-no-run" && String(e.text).includes(TREE.slice(-40)));
  assert.equal(said.length, 1, "one line names the tree it could not start in");
  assert.match(said[0].text, new RegExp(OLD_THREAD), "the sentence names the thread");
  assert.match(said[0].text, /efa3f9d3/, "and the run on it");
  assert.match(said[0].text, /nothing is live on it/, "and says nothing is holding the tree");
  assert.match(said[0].text, /write the SPAWN IN again/, "and names the remedy that works");
  assert.ok(!assistant.journal.some((e) => e.kind === "spawn-refused"), "a dead tree is not a refusal");

  const rows = assistant.commandAudit.forTurn("turn-norun");
  assert.equal(rows.length, 1, "the line was journalled once");
  assert.notEqual(rows[0].state, "applied", "nothing ran, so the line cannot read applied");
  assert.equal(rows[0].state, "MISSING", "the store holds no run for the line, which is MISSING, not a refusal");
  assert.equal(rows[0].jobId || null, null);
});

test("a SPAWN IN that does start a run settles applied and the entry names the job", async (t) => {
  const jobs = [OLD_JOB];
  const spawner = async (spec) => {
    const created = {
      id: "ff778899",
      thread: "wtgui-fresh-run",
      runId: "run-fresh",
      status: "running",
      cwd: spec.target,
      startedAt: "2026-12-14T21:59:29.000Z",
      origin: { kind: "existing", turnId: "turn-started" },
    };
    jobs.push(created);
    return created;
  };
  const { assistant } = await board(t, { spawner, jobs });
  await assistant.harvest(turnOf("turn-started", `SPAWN IN ${TREE} | Read the work already in this tree before you touch anything.`));
  await settle();

  const rows = assistant.commandAudit.forTurn("turn-started");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, "applied");
  assert.equal(rows[0].jobId, "ff778899", "an applied SPAWN IN names the job it created");
  assert.ok(!assistant.journal.some((e) => e.kind === "spawn-refused"), "a line that started a run is not refused");
});

// The refusal the measured lines actually met: the tree is recorded as a turnover tree and the line said
// `KIND implementation`. It has to reach the record as a REFUSAL with its reason and remedy, not as `spawn-failed`
// (a kind the audit does not read as a refusal), which is how the entry fell through to the stale job and read applied.
test("a KIND the standing tree was not cut with is refused by name, with its remedy, and the entry is not applied", async (t) => {
  const reason =
    "this tree is recorded as a turnover tree, but the SPAWN says `KIND implementation` - a tree that already stands " +
    "keeps the kind it was cut with";
  const spawner = async () => {
    throw Object.assign(new Error(`${reason}. Change the line to \`KIND turnover\`, or cut a new tree for the implementation work`), {
      code: "kind-tree",
      reason,
      remedy: "change the line to `KIND turnover`, or cut a new tree for the implementation work",
    });
  };
  const { assistant } = await board(t, { spawner, jobs: [OLD_JOB] });
  await assistant.harvest(turnOf("turn-kind", `SPAWN IN ${TREE} KIND implementation #1097 | Read the work already in this tree.`));
  await settle();

  const refused = assistant.journal.filter((e) => e.kind === "spawn-refused");
  assert.equal(refused.length, 1, "one refusal line, not a spawn-failed");
  assert.match(refused[0].text, /recorded as a turnover tree/);
  assert.match(refused[0].text, /nothing was cut/);
  assert.ok(!assistant.journal.some((e) => e.kind === "spawn-failed"), "a policy refusal is not a failed cut");

  const rows = assistant.commandAudit.forTurn("turn-kind");
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].state, "applied");
  assert.equal(rows[0].state, "refused");
  assert.equal(rows[0].jobId || null, null);
  assert.match(String(rows[0].reason || rows[0].showed), /recorded as a turnover tree/);
});

