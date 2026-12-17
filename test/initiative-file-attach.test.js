// A FILING WRITES BOTH HALVES OF THE INITIATIVE CARD (queue row 994): the row's WORKTREE into its Projects section, and
// the row's ASSISTANT into its Assistants section - the second even when the row carries no tree at all.
//
// WHAT IS PINNED HERE, over the real stores and a real queue directory (no browser, no panel):
//   1. WAVE FILING: a queue row added with a `waveId` names an initiative through its wave, and the write records the
//      tree (path and branch) and the assistant on that initiative, with one attach history entry.
//   2. NO TREE: the same row without a worktree records the assistant only - zero projects, zero worktrees, one
//      assistant - and the history line says an assistant was recorded rather than claiming a worktree moved.
//   3. IDEMPOTENT: re-filing the same row, or re-attaching the same pair, adds no second assistant, no second tree and
//      no second history entry.
//   4. ANOTHER ASSISTANT: a row that lives in another assistant's queue adds that assistant, and the card keeps both.
//   5. THE CARD'S FOLD draws a recorded assistant with no tree, with the exact row that filed it, and a recorded
//      assistant whose queue this read cannot see still appears (the record is the map, not a mirror of one directory).
//
// The wave is the source of the initiative, exactly as it is at the cut (test/cut-attach.test.js covers that path);
// these tests drive the queue's own filing door and the store's move directly, so the no-tree case is a row a panel
// really files rather than a shape invented for the test.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { Initiatives, normTreePath } from "../lib/initiatives.js";
import { Waves, taskWithOwner } from "../lib/waves.js";
import { initiativesView } from "../routes/initiatives-read.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const T0 = Date.parse("2026-12-05T18:00:00.000Z");

function fixture(t, { rows = [] } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-file-attach-"));
  const project = { name: "demo", path: slash(path.join(dir, "demo")), mainBranch: "main" };
  const initiatives = new Initiatives({ file: path.join(dir, "logs", "initiatives.json"), log: () => {}, now: () => T0 });
  const made = initiatives.create({ title: "the piece of work", by: "reader" });
  assert.equal(made.ok, true, made.error);
  const initiativeId = made.initiative.id;
  const waves = new Waves({ file: path.join(dir, "logs", "waves.json"), log: () => {}, now: () => T0 });
  const wave = waves.create({ initiativeId, id: "wave_01", title: "the first wave", by: "reader" });
  assert.equal(wave.ok, true, wave.error);
  const journal = [];
  const jobs = {
    list: () => [],
    firstOfThread: () => null,
    busyFor: () => ({ held: false, where: null, by: [] }),
    modelFor: () => null,
    create: async (opts) => ({ id: "job-created", ...opts }),
    answerQuestion: async () => ({ ok: true }),
    stop: async () => ({ ok: true }),
    get: () => null,
    clarify: { state: () => null },
  };
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir, initiativePermissions: "none" },
    jobs,
    getProjects: () => [project],
    getRows: () => rows,
    spawner: null,
    initiatives,
    waves,
    now: () => T0,
    onLog: () => {},
  });
  const journalAdd = assistant.journalAdd.bind(assistant);
  assistant.journalAdd = (kind, thread, text, opts) => {
    journal.push({ kind, thread, text });
    return journalAdd(kind, thread, text, opts);
  };
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const add = (input = {}) => assistant.queueMutate("assistant-1", "add", { title: "a row", ...input });
  const row = (id) => assistant.queueView("assistant-1").tasks.find((x) => x.id === id) || null;
  return { dir, project, initiatives, waves, assistant, journal, initiativeId, add, row };
}

const attachedPaths = (fx) => fx.initiatives.treesFor(fx.initiativeId).map((t) => normTreePath(t.path));
const recordedAssistants = (fx) => fx.initiatives.assistantsFor(fx.initiativeId).map((a) => a.id);
const attachHistory = (fx) => (fx.initiatives.historyFor(fx.initiativeId) || []).filter((e) => e.action === "attach");

test("a queue row filed into a wave records its tree, its branch and its assistant on that initiative", (t) => {
  const tree = slash(path.join(t.name.replace(/\W+/g, "-"), "demo", ".worktrees", "the-tree"));
  const fx = fixture(t, { rows: [{ path: tree, branch: "work/the-tree" }] });
  const made = fx.add({ title: "file the tree and the assistant", worktree: tree, project: "demo", waveId: "wave_01" });
  assert.equal(made.ok, true, made.error);

  assert.deepEqual(attachedPaths(fx), [normTreePath(tree)], "the tree lands in the card's Projects section");
  const record = fx.initiatives.treesFor(fx.initiativeId)[0];
  assert.equal(record.branch, "work/the-tree", "the branch the row carried is stored with the attachment");
  assert.equal(record.attachedBy, "reader", "the attach records its actor");
  assert.ok(record.attachedAt, "and its time");
  assert.deepEqual(recordedAssistants(fx), ["assistant-1"], "the queue row's owner lands in the Assistants section");
  const stored = fx.initiatives.assistantsFor(fx.initiativeId)[0];
  assert.equal(stored.by, "reader", "the assistant record carries who filed it");
  assert.ok(stored.at, "and when");
  const history = attachHistory(fx);
  assert.equal(history.length, 1, JSON.stringify(history));
  assert.equal(normTreePath(history[0].tree), normTreePath(tree));
  assert.equal(history[0].assistant, "assistant-1", "one event names both halves of the filing");
});

test("a row with no tree records the assistant only: zero projects, zero worktrees, one assistant", (t) => {
  const fx = fixture(t);
  const made = fx.add({ title: "a row with no worktree", waveId: "wave_01" });
  assert.equal(made.ok, true, made.error);

  assert.deepEqual(attachedPaths(fx), [], "nothing is invented for the Projects section");
  assert.deepEqual(recordedAssistants(fx), ["assistant-1"], "the assistant is still recorded");
  const history = attachHistory(fx);
  assert.equal(history.length, 1, JSON.stringify(history));
  assert.equal(history[0].tree, null, "the event names no tree");
  assert.equal(history[0].assistant, "assistant-1", "it names the assistant it recorded");
});

test("re-filing the same row, or re-attaching the same pair, makes no duplicate", (t) => {
  const tree = slash(path.join("re-file", "demo", ".worktrees", "the-tree"));
  const fx = fixture(t, { rows: [{ path: tree, branch: "work/the-tree" }] });
  const made = fx.add({ title: "file once", worktree: tree, project: "demo", waveId: "wave_01" });
  assert.equal(made.ok, true, made.error);

  // the SAME wave written again through the one door membership moves through
  const again = fx.assistant.queueMutate("assistant-1", "edit", { id: made.task.id, wave: "wave_01" });
  assert.equal(again.ok, true, again.error);
  // and the filer called directly, the way a second cut in the same tree would
  const direct = fx.assistant.fileCutOnWaveInitiative("assistant-1", fx.row(made.task.id), tree, { assistant: "assistant-1" });
  assert.equal(direct?.changed, false, "the store says nothing moved");

  assert.deepEqual(recordedAssistants(fx), ["assistant-1"], "still one assistant");
  assert.deepEqual(attachedPaths(fx), [normTreePath(tree)], "still one membership");
  assert.equal(attachHistory(fx).length, 1, "and one history entry, not a second attach of the same pair");
  const raw = JSON.parse(readFileSync(fx.initiatives.file, "utf8"));
  const rec = raw.initiatives.find((i) => i.id === fx.initiativeId);
  assert.equal(rec.assistants.length, 1, JSON.stringify(rec.assistants));
});

test("a row in another assistant's queue adds that assistant, and the card keeps both", (t) => {
  const fx = fixture(t);
  fx.assistant.assistants.push({ id: "assistant-5", name: "Assistant #5", threadId: "panel-assistant-5", enabled: true, roles: [] });
  const one = fx.add({ title: "assistant one files", waveId: "wave_01" });
  assert.equal(one.ok, true, one.error);
  const five = fx.assistant.queueMutate("assistant-5", "add", { title: "assistant five files", waveId: "wave_01" });
  assert.equal(five.ok, true, five.error);

  assert.deepEqual(recordedAssistants(fx), ["assistant-1", "assistant-5"], "both owners, in the order they filed");
});

test("the card's fold draws a recorded assistant with a no-tree row, and one whose queue the read cannot see", () => {
  // A real store, built by a real filing, then read by the fold the tab draws.
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-file-attach-read-"));
  try {
    const initiatives = new Initiatives({ file: path.join(dir, "logs", "initiatives.json"), log: () => {}, now: () => T0 });
    const made = initiatives.create({ title: "the piece of work", by: "reader" });
    assert.equal(made.ok, true, made.error);
    const id = made.initiative.id;
    const waves = new Waves({ file: path.join(dir, "logs", "waves.json"), log: () => {}, now: () => T0 });
    const wave = waves.create({ initiativeId: id, id: "wave_01", title: "the first wave", by: "reader" });
    assert.equal(wave.ok, true, wave.error);
    const filed = initiatives.move({ tree: "", initiative: id, action: "add", by: "reader", assistant: "assistant-5" });
    assert.equal(filed.ok, true, filed.error);
    assert.equal(filed.changed, true, "an assistant-only filing is a change");
    const ghost = initiatives.move({ tree: "", initiative: id, action: "add", by: "reader", assistant: "assistant-7" });
    assert.equal(ghost.ok, true, ghost.error);

    const roster = [
      { id: "assistant-5", name: "Assistant #5", threadId: "panel-assistant-5" },
      { id: "assistant-7", name: "Assistant #7", threadId: "panel-assistant-7" },
    ];
    const task = {
      id: 501,
      title: "a row with no worktree",
      state: "queued",
      waveId: "wave_01",
      worktree: null,
      project: "demo",
      createdAt: new Date(T0).toISOString(),
      threads: ["t-501"],
      thread: "t-501",
    };
    const doc = initiativesView({
      initiatives,
      projectForPath: () => ({ name: "demo" }),
      rowFor: () => null,
      assistants: roster,
      queueFor: (assistantId) => ({ tasks: assistantId === "assistant-5" ? [taskWithOwner(task, roster[0], "")] : [] }),
      waves,
      now: T0,
      boardTasks: [taskWithOwner(task, roster[0], "")],
    });
    const card = doc.initiatives[0];
    assert.equal(card.projectCount, 0, "no tree was filed");
    assert.equal(card.treeCount, 0, "so the Projects section stays empty");
    assert.equal(card.assistantCount, 2, "both recorded assistants draw");
    const five = card.assistants.find((a) => a.id === "assistant-5");
    assert.equal(five.tasks, 1, "the no-tree row is counted under its owner");
    assert.deepEqual(five.taskRows.map((r) => r.id), [501], "and its exact row is carried");
    assert.equal(five.counts.queued, 1, "the strip's queued chip reads the same row");
    const seven = card.assistants.find((a) => a.id === "assistant-7");
    assert.ok(seven, "a recorded assistant whose queue this read cannot see still draws");
    assert.equal(seven.tasks, 0);
    assert.ok(seven.lastAt, "with the filing's own time");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

test("the history line says an assistant was recorded, not that a worktree moved", async () => {
  const { readFileSync } = await import("node:fs");
  await import("../public/core/initiative-fold.js");
  const fold = globalThis.wtInitiativeFold;
  const line = fold.historyLine({ at: new Date(T0).toISOString(), by: "reader", action: "attach", tree: null, assistant: "assistant-3", detail: "the piece of work" });
  assert.equal(line.what, "recorded assistant-3");
  const tree = fold.historyLine({ at: new Date(T0).toISOString(), by: "assistant-3", action: "attach", tree: "w/demo/.worktrees/the-tree", assistant: "assistant-3", detail: "the piece of work" });
  assert.equal(tree.what, "attached the-tree", "a tree filing is still drawn as the tree it attached");
  assert.ok(readFileSync(new URL("../public/core/initiative-fold.js", import.meta.url), "utf8").includes("recorded ${String(ev.assistant)}"));
});
