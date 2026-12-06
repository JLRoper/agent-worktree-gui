// THE CUT FILES ITS TREE (row 975, Phase 1 / R3's first step): a cut carrying a row that names a wave attaches the new
// tree to that wave's initiative, in the same step that links the row and its receipt.
//
// WHAT IS PINNED HERE.
//   1. The wave is the source: no INITIATIVE token, no claim on the row and no policy - the row's own `waveId` names
//      the piece of work, and the attach lands with the ASSISTANT as the actor and one history entry.
//   2. Idempotent: a second link in the same tree adds no second membership and no second history entry.
//   3. A row that names no wave leaves the tree unfiled - the normal case, written nowhere.
//   4. A wave whose initiative the store does not hold leaves the tree unfiled, the CUT INTACT (branch, tree, row and
//      receipt), and one journal line naming what the map did not take.
//
// Every repository is real and under the OS temp dir; the spawner stub performs a real `git worktree add`, so "there is
// a tree" and "its path is that one" are git's answers, never the stub's claim.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { Initiatives, normTreePath } from "../lib/initiatives.js";
import { Waves } from "../lib/waves.js";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const slash = (p) => String(p).replace(/\\/g, "/");
const T0 = Date.parse("2026-12-05T16:00:00.000Z");

function makeRepo(root) {
  const repo = slash(path.join(root, "demo"));
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  configureRepo(repo);
  writeFileSync(path.join(repo, "README.md"), "seed\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "seed");
  mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
  return repo;
}

function fixture(t, { waveInitiative = null } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-cut-attach-"));
  const repo = makeRepo(dir);
  const project = { name: "demo", path: repo, mainBranch: "main" };
  const board = [];
  const journal = [];
  const jobs = {
    list: () => board,
    firstOfThread: (thread) => board.find((j) => j.thread === thread) || null,
    busyFor: () => ({ held: false, where: null, by: [] }),
    modelFor: () => null,
    create: async (opts) => ({ id: "job-created", ...opts }),
    answerQuestion: async () => ({ ok: true }),
    stop: async () => ({ ok: true }),
    get: () => null,
    clarify: { state: () => null },
  };
  // The stores are real files beside the queue, exactly as the panel keeps them: the attach is `initiatives.move`, the
  // same write POST /api/initiatives/move resumes, so its history and its member list are the reader's own records.
  const initiatives = new Initiatives({ file: path.join(dir, "logs", "initiatives.json"), log: () => {}, now: () => T0 });
  const made = initiatives.create({ title: "the piece of work", by: "reader" });
  assert.equal(made.ok, true, made.error);
  const initiativeId = made.initiative.id;
  const waves = new Waves({ file: path.join(dir, "logs", "waves.json"), log: () => {}, now: () => T0 });
  const created = waves.create({ initiativeId: waveInitiative || initiativeId, id: "wave_01", title: "the first wave", by: "reader" });
  assert.equal(created.ok, true, created.error);

  const spawner = async (spec) => {
    const slug = "cut-1";
    const branch = `wtgui/${slug}-aaaa11`;
    const tree = slash(path.join(repo, ".worktrees", `${slug}-aaaa11`));
    git(repo, "worktree", "add", "-q", "-b", branch, tree, "main");
    return { id: "job-1", thread: "t-1", cwd: tree, worktreePath: tree, branch, lines: [], runId: "run_1", status: "running" };
  };
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir },
    jobs,
    getProjects: () => [project],
    getRows: () => [],
    spawner,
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
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a tree the OS still holds open is the OS's problem, not the suite's */
    }
  });
  const task = (input = {}) => assistant.queueMutate("assistant-1", "add", { title: "a row", ...input }).task;
  const row = (id) => assistant.queueView("assistant-1").tasks.find((x) => x.id === id) || null;
  return { dir, repo, initiativeId, waves, initiatives, assistant, journal, task, row };
}

const attachedIds = (fx, tree) => (fx.initiatives.forTree(tree) || []).map((i) => i.id);
const attachHistory = (fx) => (fx.initiatives.historyFor(fx.initiativeId) || []).filter((e) => e.action === "attach");

test("a cut whose row names a wave files the new tree on the wave's initiative, with the assistant as actor", async (t) => {
  const fx = fixture(t);
  const added = fx.task({ title: "cut the tree for the wave", waveId: "wave_01" });
  const job = await fx.assistant.startSpawn({ target: "demo", kind: "implementation", prompt: "cut and file", taskId: added.id }, { source: "assistant" });
  assert.ok(job?.id, "the cut started");
  const after = fx.row(added.id);
  const tree = String(after.worktree || "");
  assert.ok(tree, "the row names the tree the cut made");

  assert.deepEqual(attachedIds(fx, tree), [fx.initiativeId], "the tree is filed on the wave's initiative");
  const info = fx.initiatives.attachmentInfo(tree, fx.initiativeId);
  assert.equal(info?.by, "assistant-1", "the attach records the assistant, not a nameless writer");
  // TWO ACTS, TWO ENTRIES: the row's own filing recorded the assistant when it named the wave, and the cut recorded
  // the tree the row now carries. The entry under test is the tree's, and it is one.
  const history = attachHistory(fx).filter((e) => e.tree);
  assert.equal(history.length, 1, JSON.stringify(history));
  assert.equal(history[0].by, "assistant-1");
  assert.equal(normTreePath(history[0].tree), normTreePath(tree));
  assert.ok(history[0].at, "the history entry carries its time");
  assert.deepEqual(fx.initiatives.assistantsFor(fx.initiativeId).map((a) => a.id), ["assistant-1"], "and the row's assistant is on the card");
  // The cut is still the cut: the receipt and the running row are untouched by the map write.
  assert.equal(after.state, "running");
  assert.equal(after.cut?.tree, tree);
});

test("a second link in the same tree adds no second membership and no second history entry", async (t) => {
  const fx = fixture(t);
  const added = fx.task({ title: "cut once", waveId: "wave_01" });
  await fx.assistant.startSpawn({ target: "demo", kind: "implementation", prompt: "cut and file", taskId: added.id }, { source: "assistant" });
  const after = fx.row(added.id);
  const again = fx.assistant.fileCutOnWaveInitiative("assistant-1", after, after.worktree);
  assert.equal(again?.ok, true);
  assert.equal(again?.changed, false, "the store says nothing moved");
  assert.deepEqual(attachedIds(fx, after.worktree), [fx.initiativeId], "still one membership");
  assert.equal(attachHistory(fx).filter((e) => e.tree).length, 1, "and one tree entry, not a second attach of the same pair");
});

test("a row that names no wave cuts its tree and files nothing: the unfiled tree is written nowhere", async (t) => {
  const fx = fixture(t);
  const added = fx.task({ title: "cut with no wave" });
  await fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: "cut and leave it", taskId: added.id }, { source: "assistant" });
  const after = fx.row(added.id);
  assert.ok(after.worktree, "the cut made a tree");
  assert.deepEqual(attachedIds(fx, after.worktree), [], "no wave, no initiative, no attach");
  assert.equal(attachHistory(fx).length, 0);
  assert.equal(fx.journal.filter((e) => e.kind === "initiative-unlinked").length, 0, "an honest absence is not a refusal");
});

test("a wave whose initiative the store does not hold leaves the tree unfiled, the cut intact and one journal line", async (t) => {
  const fx = fixture(t, { waveInitiative: "init_gone_from_the_store" });
  const added = fx.task({ title: "cut into a wave whose initiative is gone", waveId: "wave_01" });
  const job = await fx.assistant.startSpawn({ target: "demo", kind: "implementation", prompt: "cut and file", taskId: added.id }, { source: "assistant" });
  assert.ok(job?.id, "the cut stands: the map's refusal never rolls the cut back");
  const after = fx.row(added.id);
  assert.equal(after.state, "running");
  assert.ok(after.cut?.tree, "the receipt still names the tree");
  assert.deepEqual(attachedIds(fx, after.worktree), [], "the tree stays unfiled: the map is never guessed");
  const refused = fx.journal.filter((e) => e.kind === "initiative-unlinked");
  assert.ok(refused.length >= 1, JSON.stringify(fx.journal.map((e) => e.kind)));
  for (const line of refused) {
    assert.match(line.text, new RegExp(`#${added.id}`));
    assert.match(line.text, /init_gone_from_the_store/);
    assert.match(line.text, /no such initiative/);
  }
});
