// A RUN'S ARM ANSWERS FROM THE LIVE STORE IT IS AN ARM OF (queue row 1650).
//
// WHAT THIS FILE PINS, and the three answers the row asked for, in its own order:
//
//   1. AN ARM CUT FROM A LIVE STORE HOLDING N ROWS HOLDS N, AND A SPAWN NAMING ONE OF THEM LINKS. A run's turns are
//      served by a panel instance of their own at `<scratch>/<runId>/arm`, and that instance used to boot on a
//      scaffold: `queue.json` with `version, nextId, tasks` and ZERO tasks. Measured 2026-12-30: three SPAWN lines
//      naming row 1648 were refused `no task #1648 in Assistant #3's queue` while the live store held the row and
//      `GET /api/assistant/queue` listed it. The seed at boot (lib/arm-state.js, called from lib/assistant.js
//      `seedArmState`) copies the live roster and every queue the arm has not started, so the same check now finds
//      the row and the pre-flight answers ok.
//
//   2. AN ARM DELIBERATELY LEFT EMPTY REFUSES BY NAMING THE ARM AS THE REASON. `armSeed: false` is the shape a
//      reader or a launcher asks for when the arm must not borrow the live rows. The refusal then says what is
//      true - the arm holds 0 rows, the live store holds N for the same assistant, and the row exists there - and it
//      says it ONCE, with the code `task-missing-arm`, instead of the bare `no task #N` that sent an author hunting a
//      typo in a row that existed all along.
//
//   3. THE LIVE STORE IS UNCHANGED BY BOTH. The seed reads the live store and writes the arm; every later write on
//      the arm (a row linked to a run, a row added, a row closed) lands in the arm's own copy. Both tests compare the
//      live file byte for byte before and after, and the third test drives the arm's own writes and reads the live
//      store's bytes again.
//
// Nothing here boots a panel, starts a gateway timer or touches `~/.wag`: each fixture is a temp directory, and the
// live store is named with `armOf` rather than inferred from the reader's home.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { Jobs } from "../lib/jobs.js";
import { armLinkFor, armQueueFacts, armShapedDataDir } from "../lib/arm-state.js";
import { readQueueFile } from "../lib/assistant/queue.js";

const row = (id, title, extra = {}) => ({ id, title, state: "queued", createdBy: "reader", createdAt: "2026-12-30T10:00:00.000Z", ...extra });

function writeRoster(stateDir, ids) {
  mkdirSync(stateDir, { recursive: true });
  const assistants = ids.map((id, i) => ({
    id,
    name: i === 0 ? "Assistant #1" : `Assistant #${id.replace("assistant-", "")}`,
    roleId: "assistant-agent-manager",
    threadId: i === 0 ? "panel-assistant" : `panel-assistant-${id.replace("assistant-", "")}`,
    rules: [],
    createdAt: "2026-12-30T10:00:00.000Z",
  }));
  writeFileSync(path.join(stateDir, "assistants.json"), `${JSON.stringify({ version: 1, assistants }, null, 1)}\n`, "utf8");
}

function writeQueue(stateDir, id, tasks, nextId = null) {
  const dir = path.join(stateDir, "assistants", id);
  mkdirSync(dir, { recursive: true });
  const body = { version: 1, nextId: nextId || Math.max(0, ...tasks.map((t) => Number(t.id) || 0)) + 1, tasks };
  writeFileSync(path.join(dir, "queue.json"), `${JSON.stringify(body, null, 1)}\n`, "utf8");
  return path.join(dir, "queue.json");
}

/** A live install: `<root>/state/assistants/<id>/queue.json`, the layout lib/paths.js gives the default install. */
function liveStore(t, { rowsFor } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-arm-live-"));
  const stateDir = path.join(root, "state");
  const rows = rowsFor || {
    "assistant-1": [row(1, "#1's own row")],
    "assistant-2": [row(1, "Reviewer's row")],
    "assistant-3": [row(7, "the row the SPAWN names"), row(8, "the row after it")],
  };
  writeRoster(stateDir, Object.keys(rows));
  const files = {};
  for (const [id, tasks] of Object.entries(rows)) files[id] = writeQueue(stateDir, id, tasks);
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return { root, stateDir, files };
}

/** One run's arm over its own temp scratch, the shape `lib/paths.js` resolves: `<scratch>/<runId>/arm`. */
function armPanel(t, { liveStateDir, armSeed = true }) {
  const scratch = mkdtempSync(path.join(os.tmpdir(), "wtgui-arm-scratch-"));
  const armDir = path.join(scratch, "run-20335bcb", "arm");
  const config = {
    dataDir: armDir,
    scratchDir: scratch,
    defaultCwd: armDir,
    // The live store is NAMED, so the test never depends on the runner's home directory being anybody's ~/.wag.
    ...(liveStateDir ? { armOf: liveStateDir } : {}),
    ...(armSeed === false ? { armSeed: false } : {}),
  };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const assistant = new Assistant({
    config,
    jobs,
    getProjects: () => [],
    getRows: () => [],
    getChildren: () => ({}),
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const queueFile = (id) => path.join(armDir, "state", "assistants", id, "queue.json");
  return { scratch, armDir, config, jobs, assistant, queueFile };
}

test("an arm is the run-scoped directory the panel keeps, never a sandbox one segment under the scratch root", () => {
  // Relative-looking paths on purpose: a drive-letter path in a source line names one machine, so the examples here
  // are rooted forms that read the same everywhere and resolve consistently under `path.resolve`.
  const scratch = "/reader/Temp/wag";
  assert.equal(armShapedDataDir(`${scratch}/20335bcb/arm`, scratch), true, "the measured arm, `<scratch>/<runId>/arm`, is an arm");
  assert.equal(armShapedDataDir(`${scratch}/click-arm-warm`, scratch), false, "a sandbox's own folder is not: seeding it would break the empty board every verify tool depends on");
  assert.equal(armShapedDataDir(`${scratch}/20335bcb`, scratch), false, "one segment is a run's folder, not an arm");
  assert.equal(armShapedDataDir(`${scratch}/20335bcb/arm/state`, scratch), false, "the state directory inside an arm is not the arm itself");
  assert.equal(armShapedDataDir("/reader/home/.wag", scratch), false, "the live store is never an arm of itself");
  // THE MEASURED SHAPE NAMES NO SCRATCH DIR AT ALL: the arm was a PANEL_CONFIG instance with a `dataDir` only, so its
  // resolved scratch was `<dataDir>/scratch` while the directory sat under the panel's default `<tmpdir>/wag`.
  const measured = path.join(os.tmpdir(), "wag", "bf6c71b6", "arm");
  assert.equal(armShapedDataDir(measured), true, "the arm found on 2026-12-30 is recognised from its own path, with no scratch key in its config");
  const home = path.join(os.tmpdir(), "a-reader-home");
  const resolved = armLinkFor({ config: { dataDir: measured }, env: {}, home });
  assert.deepEqual(
    { arm: resolved.arm, source: resolved.source, live: resolved.liveStateDir },
    { arm: true, source: "arm-dir", live: path.join(home, ".wag", "state") },
    "an arm that names no store is an arm of the default install, whose state is `<home>/.wag/state`",
  );
  // A named store wins outright and needs no shape at all: a launcher that builds an arm out of a second data
  // directory says which store it is an arm of, and that answer is a fact rather than a guess.
  const liveStateDir = path.join(home, ".wag", "state");
  const named = armLinkFor({ config: { dataDir: "/elsewhere/arm", armOf: liveStateDir }, env: {} });
  assert.deepEqual({ arm: named.arm, source: named.source, live: named.liveStateDir, seed: named.seed }, { arm: true, source: "named", live: liveStateDir, seed: true });
  // AND AN ARM LEFT EMPTY ON PURPOSE SAYS SO, whether the switch is a config key or the environment.
  assert.equal(armLinkFor({ config: { dataDir: measured, armSeed: false }, env: {} }).seed, false);
  assert.equal(armLinkFor({ config: { dataDir: measured, armSeed: false }, env: {} }).seedSource, "armSeed");
  assert.equal(armLinkFor({ config: { dataDir: measured }, env: { WAG_ARM_SEED: "0" } }).seed, false);
  const live = armLinkFor({ config: { dataDir: path.join(home, ".wag") }, env: {}, home });
  assert.equal(live.arm, false, "the live board itself answers not-an-arm and nothing in the seed path runs for it");
  assert.equal(live.seed, false);
});

test("an arm cut from a live store holding N rows holds N, and a SPAWN naming one of them links", async (t) => {
  const live = liveStore(t);
  const before = Object.fromEntries(Object.entries(live.files).map(([id, file]) => [id, readFileSync(file)]));
  const p = armPanel(t, { liveStateDir: live.stateDir });

  // THE ROSTER CAME WITH IT: an arm seeded from a three-assistant store can serve the assistant the row belongs to.
  assert.deepEqual(p.assistant.assistants.map((a) => a.id), ["assistant-1", "assistant-2", "assistant-3"], "the arm's roster is the live store's, not the seeded Assistant #1");

  // N ROWS IN, N ROWS HERE: the live store holds 2 for Assistant #3 and the arm holds the same 2, ids and titles.
  const liveRows = readQueueFile(live.files["assistant-3"]).tasks;
  const armRows = readQueueFile(p.queueFile("assistant-3")).tasks;
  assert.equal(armRows.length, liveRows.length, "the arm holds as many rows as the live store");
  assert.deepEqual(armRows.map((r) => r.id), [7, 8], "the arm holds the live store's ids");
  assert.deepEqual(armRows.map((r) => r.title), liveRows.map((r) => r.title), "the rows are the same rows, not copies with their titles lost");
  for (const id of ["assistant-1", "assistant-2"]) assert.equal(readQueueFile(p.queueFile(id)).tasks.length, 1, `${id}'s queue was seeded too`);

  // THE ROW LINK ANSWERS: the check that refused the measured SPAWN is the check this file drives, and the pre-flight
  // the route serves answers ok for a row the live store holds.
  const rec = p.assistant.assistantRef("assistant-3");
  assert.equal(p.assistant.taskRowCheck(rec, 7), null, "the row the live store holds is found on the arm");
  const check = await p.assistant.spawnCheck({ assistantId: "assistant-3", taskId: 7 });
  assert.equal(check.ok, true, `a SPAWN naming #7 links: ${check.reason || ""}`);
  assert.equal(check.reason, null);

  // THE LIVE STORE IS UNCHANGED BY THE SEED AND BY THAT CHECK, byte for byte.
  for (const [id, bytes] of Object.entries(before)) assert.deepEqual(readFileSync(live.files[id]), bytes, `${id}'s live queue is untouched by the arm's boot and its row check`);
});

test("an arm deliberately left empty refuses by naming the arm as the reason, not the row as missing", async (t) => {
  const live = liveStore(t);
  const before = readFileSync(live.files["assistant-1"]);
  const p = armPanel(t, { liveStateDir: live.stateDir, armSeed: false });

  // Deliberately empty: nothing was borrowed, and the arm's own queue is written by the panel as the empty store it is.
  assert.equal(readQueueFile(p.queueFile("assistant-1")).tasks.length, 0, "`armSeed: false` leaves the arm's queue empty");
  assert.equal(p.assistant.arm.arm, true, "the panel still KNOWS it is an arm");
  assert.equal(p.assistant.arm.seed, false, "and that it was left empty on purpose");

  const rec = p.assistant.assistantRef("assistant-1");
  const refusal = p.assistant.taskRowCheck(rec, 1);
  assert.ok(refusal, "the row the live store holds is still refused here");
  assert.equal(refusal.code, "task-missing-arm", "the refusal is the ARM's, not a missing row's");
  assert.match(refusal.reason, /ON THIS RUN'S ARM/, "the sentence names the arm as the subject");
  assert.match(refusal.reason, /holds 0 rows/, "and states the arm's own count");
  assert.match(refusal.reason, /holds 1 for Assistant #1/, "against the live store's count for the same assistant");
  assert.match(refusal.reason, /the row exists in the live store and this panel cannot see it/, "it says the row exists, which is the fact the old sentence denied");
  assert.match(refusal.reason, /left empty on purpose \(armSeed\)/, "and that the emptiness was a decision, not a fault");
  assert.match(refusal.remedy, /live panel/, "the remedy names the door that can cut it");
  assert.doesNotMatch(refusal.reason, /a SPAWN can only link a row that exists there/, "the bare missing-row sentence is not what an empty arm answers with");

  // The same sentence reaches the route's own pre-flight, so a line can be refused BEFORE it is written.
  const check = await p.assistant.spawnCheck({ assistantId: "assistant-1", taskId: 1 });
  assert.equal(check.ok, false, "the pre-flight refuses the line the cut would refuse");
  assert.equal(check.checks.find((c) => c.code === "task-missing-arm")?.code, "task-missing-arm");

  // And the live store is unchanged: nothing was read into a write, and the seed never ran.
  assert.deepEqual(readFileSync(live.files["assistant-1"]), before, "the live store is byte for byte what it was");
});

test("the arm's own writes land in the arm, and the live store still carries its rows afterwards", async (t) => {
  const live = liveStore(t);
  const before = Object.fromEntries(Object.entries(live.files).map(([id, file]) => [id, readFileSync(file)]));
  const p = armPanel(t, { liveStateDir: live.stateDir });

  // A row added on the arm numbers from the live store's own next id, and a row the arm now carries can be moved to
  // running there: the link a cut writes is the arm's business.
  const added = p.assistant.queueMutate("assistant-3", "add", { title: "work filed on the arm" }).task;
  assert.equal(added.id, 9, "the arm numbers from the live store's nextId, so its rows do not collide with it");
  const moved = p.assistant.queueMutate("assistant-3", "state", { id: 7, state: "running" });
  assert.ok(!moved.error, `the arm can move the row it seeded (${moved.error || ""})`);
  assert.equal(readQueueFile(p.queueFile("assistant-3")).tasks.find((r) => r.id === 7).state, "running", "the row reads running ON THE ARM");

  // THE PROMISE: the live store's bytes are the bytes it had before the boot, the add and the state change.
  for (const [id, bytes] of Object.entries(before)) assert.deepEqual(readFileSync(live.files[id]), bytes, `${id}'s live queue never received the arm's writes`);
  const liveRows = readQueueFile(live.files["assistant-3"]).tasks;
  assert.deepEqual(liveRows.map((r) => r.id), [7, 8], "the live store still holds exactly the rows it filed");
  assert.equal(liveRows.find((r) => r.id === 7).state, "queued", "and #7 is still queued there: the arm's move did not reach it");
});

test("a live board is not an arm, so the seed and the arm sentence never touch it", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-arm-live-board-"));
  const config = { dataDir: path.join(root, ".wag"), defaultCwd: root };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const assistant = new Assistant({ config, jobs, getProjects: () => [], getRows: () => [], getChildren: () => ({}), onEvent: () => {}, onLog: () => {} });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  assert.equal(assistant.arm.arm, false, "the default install's own store is not an arm of anything");
  assert.equal(assistant.armStateFacts(assistant.assistantRecord("assistant-1")), null, "and the row check gets no arm evidence from it");
  assert.equal(armQueueFacts({ armStateDir: "", liveStateDir: "", assistantId: "assistant-1" }).liveTasks, 0, "an absent store answers 0 rows rather than throwing");
});
