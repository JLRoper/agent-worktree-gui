// THE CAP THAT MOVE WITHOUT SAYING SO, AND THE CAP MEASURED WHILE THE PANEL IS STILL BLIND (queue row 1230).
//
// The row answered the reader's question - the per-assistant cap does survive a node restart, from config.json, because
// server.js normalises it at boot and serves it from the live config on every GET /api/state - and then named the two
// ways it can still be lost:
//
//   (1) THE SILENT FALLBACK. lib/spawn-check.js compiles TREE_CAP_PER_ASSISTANT = 4 and `treeCapOrDefault` returns it
//       for any stored value it does not accept, and lib/paths.js can prefer a config.json moved into the data
//       directory over the checkout's. So a file that is missing, unreadable, hand-edited to a typo, or simply NOT
//       the file the reader is looking at drops every assistant's cap from 6 to 4 with no line anywhere saying so.
//       The fix is not to stop falling back (a typo must not stop every cut); it is to SAY it: `treeCapReading`
//       names the file, the value it rejected and the number in force, /api/state carries that record per key, and
//       the Settings row paints it. A dataDir-sourced cap is named the same way, so "which file holds my 6" has an
//       answer.
//
//   (2) THE BOOT WINDOW. The cap is a limit, not a stored counter: the live count is derived at request time from the
//       job store. During a boot the restored runs read `unknown` until the re-attach answers for each one - measured
//       on this panel at 03:52:23Z, four live runs read unknown and all four were alive again inside the minute - so a
//       cut issued then is measured against a floor. `liveTreeCaps` now carries the not-yet-answered cards beside the
//       holders and `treeCapRefusal` refuses a cut whose count PLUS those cards would reach the cap, with "the panel
//       is still resolving runs" as the reason. A short hold costs seconds; a seventh tree costs a landing.
//
// Every panel here is a sandbox (tools/panel-testkit.mjs) on its own port with its own config, and every repository is
// real and under the OS temp dir: the spawner stub cut nothing on a refused line, so `made.length` is git's own proof
// that the tree does not exist.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Assistant } from "../lib/assistant.js";
import { boot, configureRepo, git, stopBootedPanels } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const slash = (p) => String(p || "").replace(/\\/g, "/");
const state = async (panel) => (await fetch(`${panel.base}/api/state`)).json();

// ---- (1) a rejected stored cap is named, never silently replaced ---------------------------------------------

test("a stored cap the boot will not accept is served with a warning naming the file and the value", async () => {
  const panel = await boot({ config: { treeCapPerAssistant: "six", treeCapPerBranch: 3 } });
  try {
    const s = (await state(panel)).settings;
    assert.equal(s.treeCapPerAssistant, 4, "the compiled default is what a cut applies");
    assert.equal(s.treeCapPerBranch, 3, "the key that WAS acceptable is untouched");
    const src = s.treeCapSources?.perAssistant;
    assert.ok(src, "/api/state carries the reading of the assistant cap");
    assert.equal(src.accepted, false, "the stored value is reported as rejected");
    assert.equal(src.rejected, "six", "the value it rejected is named as the file wrote it");
    assert.equal(src.inForce, 4, "and the number in force rides beside it");
    assert.equal(slash(src.file), slash(panel.configPath), "the file it read is named");
    const warning = (s.settingsWarnings || []).find((w) => w.includes("treeCapPerAssistant"));
    assert.ok(warning, `a warning names the rejected key: ${JSON.stringify(s.settingsWarnings)}`);
    assert.ok(warning.includes(slash(panel.configPath)) || warning.includes(panel.configPath), "the warning names the file");
    assert.match(warning, /"six"/, "the warning quotes the value it rejected");
    assert.match(warning, /compiled default 4/, "and the number that stood in its place");
    assert.ok(panel.log().includes(`live-tree cap: ${warning}`), "the boot said the same sentence in its log");
  } finally {
    await panel.stop();
  }
});

// ---- (1b) a cap read from the data directory is NAMED, so the reader knows which file holds it ---------------

test("a cap served from a config.json in the data directory is named in /api/state", async () => {
  // No PANEL_CONFIG and WAG_HOME pointing at the sandbox: lib/paths.js resolveConfigPath finds the same file through
  // the moved-copy rule, and the source it reports is `dataDir` rather than the checkout. This is the panel whose
  // reader would otherwise open their checkout's config.json and see a number that is not the one in force.
  const panel = await boot({ configInDataDir: true, config: { treeCapPerAssistant: 6, treeCapPerBranch: 3 } });
  try {
    const s = (await state(panel)).settings;
    assert.equal(s.treeCapPerAssistant, 6, "the stored 6 IS the cap in force");
    const src = s.treeCapSources?.perAssistant;
    assert.ok(src, "/api/state carries the reading of the assistant cap");
    assert.equal(src.source, "dataDir", "the source is named as the data directory");
    assert.equal(slash(src.file), slash(path.join(panel.dir, "config.json")), "and the file is the moved copy");
    assert.equal(src.accepted, true, "an accepted value carries no rejection");
    assert.deepEqual(s.settingsWarnings, [], "a cap that is behaving raises no warning");
  } finally {
    await panel.stop();
  }
});

// ---- (2) a cut inside the re-attach window is REFUSED, not measured against a partial count -------------------

const T0 = Date.parse("2026-12-18T03:52:00.000Z");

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

function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-tree-cap-silence-"));
  const repo = makeRepo(dir);
  const project = { name: "demo", path: repo, mainBranch: "main" };
  const board = [];
  const rows = [];
  const made = [];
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
  const spawner = async (spec) => {
    const n = made.length + 1;
    const branch = `wtgui/cut-${n}-aaaa11`;
    const tree = slash(path.join(repo, ".worktrees", `cut-${n}-aaaa11`));
    git(repo, "worktree", "add", "-q", "-b", branch, tree, "main");
    made.push({ tree, branch, spec });
    return { id: `job-${n}`, thread: `t-${n}`, runId: `run_${n}`, status: "running", cwd: tree, worktreePath: tree, branch, lines: [] };
  };
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir },
    jobs,
    getProjects: () => [project],
    getRows: () => rows,
    spawner,
    now: () => T0,
  });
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
  return { dir, repo, project, assistant, jobs, board, rows, made, task, row };
}

// A live tree the assistant holds, as the scanner writes it, with the live run that stands in it.
function liveTree(fx, { name, thread, runId }) {
  const tree = slash(path.join(fx.repo, ".worktrees", name));
  const branch = `wtgui/${name}`;
  fx.rows.push({ path: tree, branch, live: true, parent: "main", dirty: 0, dirtyFiles: [], untrackedFiles: [], commitFiles: [], ahead: 0 });
  fx.board.push({ id: `job-${name}`, thread, runId, status: "running", assistantId: "assistant-1", cwd: tree, worktreePath: tree, branch, lines: [] });
  return { tree, branch, thread, runId };
}

// A restored run the boot has asked the gateway about and not been answered for: `unknown` is the honest word
// (lib/live-status.js), it holds no tree, and it is exactly the card the re-attach is about to turn back into a live
// tree. `restoredPending` is the summary's copy of the store's `awaitingGateway` marker.
const unresolved = (fx, { name, thread, runId }) => ({
  id: `job-${name}`,
  thread,
  runId,
  status: "unknown",
  restoredPending: true,
  awaitingGateway: true,
  assistantId: "assistant-1",
  cwd: slash(path.join(fx.repo, ".worktrees", name)),
  worktreePath: slash(path.join(fx.repo, ".worktrees", name)),
  branch: `wtgui/${name}`,
  lines: [],
});

const brief = "carry the next piece of this feature forward";

test("a cut during the re-attach window is refused with the reason, not measured against a partial count", async (t) => {
  const fx = fixture(t);
  // The reader's own number, as the live panel serves it.
  fx.assistant.config.treeCapPerAssistant = 6;
  for (let i = 1; i <= 4; i += 1) liveTree(fx, { name: `${i}-aaaa11`, thread: `t-own-${i}`, runId: `run_own_${i}` });
  const restored = [unresolved(fx, { name: "5-bbbb22", thread: "t-restored-1", runId: "run_rest_1" }), unresolved(fx, { name: "6-cccc33", thread: "t-restored-2", runId: "run_rest_2" })];
  fx.board.push(...restored);
  const added = fx.task({ title: "a cut issued while the panel is still re-attaching its runs" });

  // Four counted trees plus two the panel cannot vouch for is SIX: the cut would be the seventh, so it is held.
  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: brief, taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.equal(err.code, "spawn-lane", "the hold refuses through the cut's own path");
      assert.match(err.message, /the panel is still resolving runs/, "the reason says WHICH window this is");
      assert.match(err.message, /6 live trees per assistant/, "the cap in force is quoted");
      assert.match(err.message, /still moving/, "and the count is named as one that is still moving");
      for (const card of restored) assert.ok(err.message.includes(card.runId), `the unresolved run ${card.runId} is named`);
      assert.match(err.message, /not answered yet/, "an unresolved card is not described as a live run");
      return true;
    },
  );
  assert.equal(fx.made.length, 0, "no tree was cut: the spawner was never asked");
  const held = fx.row(added.id);
  assert.equal(held.state, "queued", "the work stays queued for the seconds the re-attach needs");
  assert.equal(held.cut?.refused, true, "the row carries the refusal");
  assert.match(String(held.cut?.reason || ""), /still resolving runs/);

  // ...and once the re-attach has answered, the same four trees plus the two it recovered are six live trees, so the
  // cut is refused by the CAP itself. The hold was about the count being unknown, not about the cap being thought full.
  for (const card of restored) {
    card.status = "running";
    card.restoredPending = false;
    card.awaitingGateway = false;
  }
  const again = fx.task({ title: "the same cut, once the re-attach has finished" });
  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: brief, taskId: again.id }, { source: "assistant" }),
    (err) => {
      assert.match(err.message, /the assistant cap fired/, "now the cap itself answers");
      assert.match(err.message, /6 live trees per assistant/);
      return true;
    },
  );
  assert.equal(fx.made.length, 0, "still no tree");

  // THE CONTROL: one unresolved card on four counted trees is five, under a cap of six, so the cut PROCEEDS. The hold
  // is the window plus the arithmetic, never a blanket refusal for the whole re-attach.
  const open = fixture(t);
  open.assistant.config.treeCapPerAssistant = 6;
  for (let i = 1; i <= 4; i += 1) liveTree(open, { name: `${i}-aaaa11`, thread: `t-own-${i}`, runId: `run_own_${i}` });
  open.board.push(unresolved(open, { name: "one-more-aaaa11", thread: "t-restored-1", runId: "run_rest_1" }));
  const fifth = open.task({ title: "a cut that stays under the cap even if the unknown card is alive" });
  const job = await open.assistant.startSpawn({ target: "demo", kind: "research", prompt: brief, taskId: fifth.id }, { source: "assistant" });
  assert.ok(job?.id, "five possible trees is under a cap of six, so the cut is made");
  assert.equal(open.made.length, 1, "the tree exists");
  assert.equal(open.row(fifth.id).cut?.refused, undefined);
});
