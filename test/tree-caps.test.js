// THE TREE CAPS: three live children of one turnover branch, and four live trees for one assistant.
//
// Measured on this board: a turnover branch accumulated children faster than any of them landed, and one assistant
// held so many live trees that every new cut made the queue harder to read than the work it carried. The rule here is
// the one the reader asked for, and it refuses through the SAME place the lane at the cut refuses through
// (lib/assistant.js `cutForRow` step 3), so there is one answer for "may this cut happen" and not two.
//
// A refusal names the cap that fired AND the runs that hold the trees. The row stays QUEUED: a saturated branch is a
// moment, not a failure of the work, and the row is the thing that waits for that moment to pass.
//
// Every repository here is real and under the OS temp dir; the spawner stub cut nothing on a refused line, so
// `made.length` is git's own proof that the fourth tree does not exist.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
// Namespace import so a missing export is a FAILING ASSERTION here, not a module-load abort: the red this file
// must show is the cap not firing, not a loader error.
import * as spawnCheck from "../lib/spawn-check.js";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const { CHECK_CAP, TREE_CAP_PER_ASSISTANT, TREE_CAP_PER_BRANCH } = spawnCheck;

const slash = (p) => String(p).replace(/\\/g, "/");
const T0 = Date.parse("2026-12-01T04:20:00.000Z");
const TURNOVER = "20261130_2040_capsTurnover";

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
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-tree-caps-"));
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

// A live child of the turnover branch, as the scanner writes it, plus the live run that holds it. No files are
// written: the briefs below name no repo path, so the LANE check has nothing to say and the cap is the only question.
function liveChild(fx, { name, parent = TURNOVER, thread, runId, assistantId = "assistant-1" }) {
  const tree = slash(path.join(fx.repo, ".worktrees", name));
  const branch = `wtgui/${name}`;
  fx.rows.push({
    path: tree,
    branch,
    live: true,
    parent,
    dirty: 0,
    dirtyFiles: [],
    untrackedFiles: [],
    commitFiles: [],
    ahead: 0,
  });
  fx.board.push({
    id: `job-${name}`,
    thread,
    runId,
    status: "running",
    assistantId,
    cwd: tree,
    worktreePath: tree,
    branch,
    lines: [],
  });
  return { tree, branch, thread, runId };
}

const brief = "carry the next piece of this feature forward";

// ---- the branch cap ---------------------------------------------------------------------------

test("item caps: a fourth cut against a saturated turnover branch is refused by name, with the holding runs", async (t) => {
  const fx = fixture(t);
  const held = [
    liveChild(fx, { name: "one-aaaa11", thread: "t-cap-1", runId: "run_cap_1" }),
    liveChild(fx, { name: "two-bbbb22", thread: "t-cap-2", runId: "run_cap_2" }),
    liveChild(fx, { name: "three-cccc33", thread: "t-cap-3", runId: "run_cap_3" }),
  ];
  const added = fx.task({ title: "the fourth child" });

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", from: TURNOVER, kind: "research", prompt: brief, taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.equal(err.code, "spawn-lane", "the cap refuses through the lane's own path");
      assert.match(err.message, /three live child trees/, "the refusal names the cap that fired");
      assert.match(err.message, new RegExp(TURNOVER), "and the branch it is saturated on");
      for (const child of held) {
        assert.ok(err.message.includes(child.thread), `the holding thread ${child.thread} is listed`);
        assert.ok(err.message.includes(child.runId), `the holding run ${child.runId} is listed`);
      }
      return true;
    },
  );

  assert.equal(fx.made.length, 0, "the spawner was never asked: no fourth tree exists");
  const after = fx.row(added.id);
  assert.equal(after.state, "queued", "the work stays queued for the moment the branch frees up");
  assert.equal(after.cut?.refused, true, "the row carries the refusal");
  assert.match(String(after.cut?.reason || ""), new RegExp(TURNOVER));
});

test("item caps: two children are not saturated, so the third cut still cuts", async (t) => {
  const fx = fixture(t);
  liveChild(fx, { name: "one-aaaa11", thread: "t-cap-1", runId: "run_cap_1" });
  liveChild(fx, { name: "two-bbbb22", thread: "t-cap-2", runId: "run_cap_2" });
  const added = fx.task({ title: "the third child" });

  const job = await fx.assistant.startSpawn({ target: "demo", from: TURNOVER, kind: "research", prompt: brief, taskId: added.id }, { source: "assistant" });
  assert.ok(job?.id, "the third tree is under the cap and is cut");
  assert.equal(fx.made.length, 1);
  assert.equal(fx.row(added.id).cut?.refused, undefined);
});

// ---- the assistant cap ------------------------------------------------------------------------

test("item caps: a fifth live tree for one assistant is refused by name, with the trees it holds", async (t) => {
  const fx = fixture(t);
  const held = [
    liveChild(fx, { name: "a-aaaa11", parent: "main", thread: "t-own-1", runId: "run_own_1" }),
    liveChild(fx, { name: "b-bbbb22", parent: "main", thread: "t-own-2", runId: "run_own_2" }),
    liveChild(fx, { name: "c-cccc33", parent: "main", thread: "t-own-3", runId: "run_own_3" }),
    liveChild(fx, { name: "d-dddd44", parent: "main", thread: "t-own-4", runId: "run_own_4" }),
  ];
  const added = fx.task({ title: "the fifth tree for one assistant" });

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: brief, taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.equal(err.code, "spawn-lane", "the cap refuses through the lane's own path");
      assert.match(err.message, /4 live trees per assistant/, "the refusal names the cap that fired");
      assert.match(err.message, /assistant-1/, "and the assistant it is saturated for");
      for (const child of held) {
        assert.ok(err.message.includes(child.tree), `the held tree ${child.tree} is listed`);
        assert.ok(err.message.includes(child.thread), `the holding thread ${child.thread} is listed`);
      }
      return true;
    },
  );

  assert.equal(fx.made.length, 0, "no tree was cut");
  assert.equal(fx.row(added.id).state, "queued");
});

test("item caps: a SPAWN IN is not a cut, so the caps do not apply to it", async (t) => {
  const fx = fixture(t);
  const first = liveChild(fx, { name: "a-aaaa11", parent: "main", thread: "t-own-1", runId: "run_own_1" });
  liveChild(fx, { name: "b-bbbb22", parent: "main", thread: "t-own-2", runId: "run_own_2" });
  liveChild(fx, { name: "c-cccc33", parent: "main", thread: "t-own-3", runId: "run_own_3" });
  const added = fx.task({ title: "work in a tree that already stands" });

  const job = await fx.assistant.startSpawn({ target: first.tree, existing: true, kind: "research", prompt: brief, taskId: added.id }, { source: "assistant" });
  assert.ok(job?.id, "a SPAWN IN starts in a tree that already stands and is not a new live tree");
  assert.equal(fx.made.length, 1);
});

test("item caps: a project's own turnover branch is capped even when the SPAWN names no FROM", async (t) => {
  const fx = fixture(t);
  const added = fx.task({ title: "the fourth child of the project's branch" });
  // The branch the project files this row's work under, as routes/project-turnover.js stores it: the entry carries the
  // row's key. Nothing on the SPAWN line names it; the cut resolves it from the project and the row's key, exactly as
  // lib/jobs.js does.
  fx.project.turnoverBranches = [{ branch: TURNOVER, key: `task ${added.id}` }];
  liveChild(fx, { name: "one-aaaa11", thread: "t-cap-1", runId: "run_cap_1" });
  liveChild(fx, { name: "two-bbbb22", thread: "t-cap-2", runId: "run_cap_2" });
  liveChild(fx, { name: "three-cccc33", thread: "t-cap-3", runId: "run_cap_3" });

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: brief, taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.match(err.message, /branch cap fired/);
      assert.ok(err.message.includes(TURNOVER), "the project's branch is named");
      return true;
    },
  );
  assert.equal(fx.made.length, 0);
  assert.equal(fx.row(added.id).state, "queued");
});

test("item caps: the tree a row already records is a reuse, so it is not counted against the cap", async (t) => {
  const fx = fixture(t);
  const held = [
    liveChild(fx, { name: "a-aaaa11", parent: "main", thread: "t-own-1", runId: "run_own_1" }),
    liveChild(fx, { name: "b-bbbb22", parent: "main", thread: "t-own-2", runId: "run_own_2" }),
    liveChild(fx, { name: "c-cccc33", parent: "main", thread: "t-own-3", runId: "run_own_3" }),
    liveChild(fx, { name: "d-dddd44", parent: "main", thread: "t-own-4", runId: "run_own_4" }),
  ];
  const added = fx.task({ title: "the row whose tree already stands" });
  // The queue write a link makes: the row records the tree its work is in. The spawner would REUSE it (the ROW rule),
  // so the cut adds no fourth tree and the cap has nothing to refuse.
  fx.assistant.queueMutate("assistant-1", "edit", { id: added.id, worktree: held[0].tree });
  const check = fx.assistant.cutCapCheck({
    taskId: added.id,
    taskRow: fx.row(added.id),
    target: "demo",
    project: "demo",
    assistantId: "assistant-1",
    phrase: "",
  });
  assert.equal(check, null, "a reuse is not a cut, and the cap counts cuts");
});

// ---- the caps are the reader's numbers, and config.json carries them --------------------------

test("item caps: a stored 3 refuses the fourth tree and quotes the number the cut applied", async (t) => {
  const fx = fixture(t);
  // The Settings row writes config.json and the route writes the live config object; this is that second half.
  fx.assistant.config.treeCapPerAssistant = 3;
  const held = [
    liveChild(fx, { name: "a-aaaa11", parent: "main", thread: "t-own-1", runId: "run_own_1" }),
    liveChild(fx, { name: "b-bbbb22", parent: "main", thread: "t-own-2", runId: "run_own_2" }),
    liveChild(fx, { name: "c-cccc33", parent: "main", thread: "t-own-3", runId: "run_own_3" }),
  ];
  const added = fx.task({ title: "the fourth tree under a stored cap of three" });

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: brief, taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.equal(err.code, "spawn-lane");
      assert.match(err.message, /3 live trees per assistant/, "the refusal quotes the STORED number, not the compiled one");
      assert.match(err.message, /assistant-1/);
      for (const child of held) assert.ok(err.message.includes(child.tree), `the held tree ${child.tree} is listed`);
      return true;
    },
  );
  assert.equal(fx.made.length, 0, "no fourth tree exists");
  assert.equal(fx.row(added.id).state, "queued");
});

test("item caps: a stored 5 accepts the fifth tree and refuses the sixth naming five", async (t) => {
  const fx = fixture(t);
  fx.assistant.config.treeCapPerAssistant = 5;
  for (let i = 1; i <= 4; i += 1) {
    liveChild(fx, { name: `${i}-aaaa11`, parent: "main", thread: `t-own-${i}`, runId: `run_own_${i}` });
  }
  const fifth = fx.task({ title: "the fifth tree under a stored cap of five" });

  const job = await fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: brief, taskId: fifth.id }, { source: "assistant" });
  assert.ok(job?.id, "a raised cap lets the fifth tree be cut");
  assert.equal(fx.made.length, 1, "the fifth tree exists");
  assert.equal(fx.row(fifth.id).cut?.refused, undefined);

  // The tree the cut just made is live, as the board would read it on the next pass.
  fx.board.push({
    id: job.id,
    thread: job.thread,
    runId: job.runId,
    status: "running",
    assistantId: "assistant-1",
    cwd: job.worktreePath,
    worktreePath: job.worktreePath,
    branch: job.branch,
    lines: [],
  });
  const sixth = fx.task({ title: "the sixth tree under a stored cap of five" });
  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: brief, taskId: sixth.id }, { source: "assistant" }),
    (err) => {
      assert.match(err.message, /5 live trees per assistant/, "the sixth cut is refused with the raised number");
      assert.match(err.message, new RegExp(String(job.worktreePath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the fifth tree is named as a holder");
      return true;
    },
  );
  assert.equal(fx.made.length, 1, "the sixth tree was never cut");
});

test("item caps: the branch cap has its own stored number, and a stored 2 refuses the third child", async (t) => {
  const fx = fixture(t);
  fx.assistant.config.treeCapPerBranch = 2;
  liveChild(fx, { name: "one-aaaa11", thread: "t-cap-1", runId: "run_cap_1" });
  liveChild(fx, { name: "two-bbbb22", thread: "t-cap-2", runId: "run_cap_2" });
  const added = fx.task({ title: "the third child under a stored branch cap of two" });

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", from: TURNOVER, kind: "research", prompt: brief, taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.match(err.message, /branch cap fired/);
      assert.match(err.message, /the cap is 2 live child trees per turnover branch/, "the branch cap quotes its own stored number");
      assert.ok(err.message.includes(TURNOVER));
      return true;
    },
  );
  assert.equal(fx.made.length, 0);
});

test("item caps: a stored value outside the range falls back to the compiled default, never to zero", async (t) => {
  const fx = fixture(t);
  // A hand-edited file can carry anything. 0 would refuse every cut and 999 would remove the cap, so both read as
  // the compiled number instead.
  fx.assistant.config.treeCapPerAssistant = 0;
  for (let i = 1; i <= 4; i += 1) {
    liveChild(fx, { name: `${i}-aaaa11`, parent: "main", thread: `t-own-${i}`, runId: `run_own_${i}` });
  }
  const added = fx.task({ title: "the fifth tree under an unreadable stored cap" });
  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: brief, taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.match(err.message, /4 live trees per assistant/, "the compiled default is the cap in force");
      return true;
    },
  );
  assert.equal(fx.made.length, 0);
});

test("item caps: the stored value is read as a whole number inside 1 to 20, or not at all", () => {
  assert.equal(spawnCheck.treeCapSettingOf(4), 4);
  assert.equal(spawnCheck.treeCapSettingOf("5"), 5, "a value typed into a number box arrives as a string");
  assert.equal(spawnCheck.treeCapSettingOf(1), 1, "the floor is a real cap");
  assert.equal(spawnCheck.treeCapSettingOf(20), 20, "the ceiling is a real cap");
  for (const bad of [0, 21, -2, 2.5, "2.5", "", "  ", null, undefined, "many"]) {
    assert.equal(spawnCheck.treeCapSettingOf(bad), null, `${JSON.stringify(bad)} is refused`);
  }
  assert.equal(spawnCheck.treeCapOrDefault(undefined, 4), 4);
  assert.equal(spawnCheck.treeCapOrDefault(0, 4), 4, "an unreadable value falls back to the default");
});

// ---- the constants are the reader's numbers ----------------------------------------------------

test("item caps: the caps are three and four, exported so a card can quote them", () => {
  assert.equal(TREE_CAP_PER_BRANCH, 3);
  assert.equal(TREE_CAP_PER_ASSISTANT, 4);
  assert.equal(CHECK_CAP, "cap");
});
