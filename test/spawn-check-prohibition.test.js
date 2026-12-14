// A BRIEF THAT FORBIDS A FILE MUST NOT RESERVE IT (queue row 1092).
//
// MEASURED ON 2026-12-14: a SPAWN for row 1091 was refused at the cut with "the cut #1091 would touch
// newModelGetsCharterFullKeySendRecord, and the live tree ... already holds it", while that path appeared in the
// brief ONLY inside a prohibition ("do NOT touch it, because row 1090 holds that file in another tree right now")
// and was absent from the row's own `files` field. Removing every mention of the path from the brief made the same
// check answer ok - so the guard builds its touched-file set from FILE NAMES IN THE PROSE and cannot read intent.
//
// The set is built in `lib/cut-receipt.js` `cutFiles` (line 115 on the code this file was written against), which
// walks the row's `files` field and then every path `FILE_RE` matches in the prompt. `prohibitionAt` now reads the
// narrow shapes a prohibition takes, and `cutFileSources` carries WHICH SOURCE named each file so the refusal can
// say it. This file pins the whole seam, in the four shapes the row asked for plus the ones that must NOT change.
//
// The fixture is the one `test/cut-receipt.test.js` proves the lane with: a real repository under the OS temp dir,
// a real second worktree holding a real uncommitted file, and the live run that makes it a holder.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import * as receipt from "../lib/cut-receipt.js";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

// The two names below are this branch's: `cutFileSources` and `prohibitionAt` do not exist on origin/main, where
// `cutFiles` alone builds the set. The fallbacks bind the OLD answer so this file RUNS on main and the shapes it
// pins fail as assertions rather than as a module error - which is the red measurement the PR body quotes.
const cutFiles = receipt.cutFiles;
const cutFileSources =
  receipt.cutFileSources || ((opts = {}) => cutFiles(opts).map((file) => ({ file, sources: ["brief"] })));
const prohibitionAt = receipt.prohibitionAt || (() => false);

const slash = (p) => String(p).replace(/\\/g, "/");
const T0 = Date.parse("2026-12-14T18:20:00.000Z");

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
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-prohibition-"));
  const repo = makeRepo(dir);
  const project = { name: "demo", path: repo, mainBranch: "main" };
  const board = [];
  const rows = [];
  const jobs = {
    list: () => board,
    firstOfThread: (thread) => board.find((j) => j.thread === thread) || null,
    busyFor: () => ({ held: false, where: null, by: [] }),
    modelFor: () => null,
    create: async (opts) => ({ id: "job-created", ...opts }),
    answerQuestion: async () => ({ ok: true }),
    stop: async () => ({ ok: true }),
    get: () => null,
    runStateOf: async (runId) => ({ read: true, runId: String(runId || ""), status: "running" }),
    clarify: { state: () => null },
  };
  const made = [];
  const spawner = async (spec) => {
    const slug = made.length ? `cut-${made.length + 1}` : "cut-1";
    const branch = `wtgui/${slug}-aaaa11`;
    const tree = slash(path.join(repo, ".worktrees", `${slug}-aaaa11`));
    git(repo, "worktree", "add", "-q", "-b", branch, tree, "main");
    made.push({ tree, branch, spec });
    return {
      id: `job-${made.length}`,
      thread: `t-${made.length}`,
      runId: `run_${made.length}`,
      status: "running",
      cwd: tree,
      worktreePath: tree,
      branch,
      lines: [],
    };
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

// A real second worktree, dirtied on `file`, with the scanned row the panel would have for it AND the live run that
// row records. Both halves are required: a tree is a holder only while a RUN in it is live.
function liveTreeWith(fx, { branch = "wtgui/live-aaaa11", file = "lib/report.js" } = {}) {
  const tree = slash(path.join(fx.repo, ".worktrees", branch.slice("wtgui/".length)));
  git(fx.repo, "worktree", "add", "-q", "-b", branch, tree, "main");
  mkdirSync(path.join(tree, path.dirname(file)), { recursive: true });
  writeFileSync(path.join(tree, file), "the live tree's uncommitted work\n");
  fx.board.push({
    id: "job-live",
    runId: "run_live",
    thread: "t-live",
    status: "running",
    cwd: tree,
    worktreePath: tree,
    prompt: "the live tree's own run, which is what makes the tree a holder",
    lines: [],
  });
  fx.rows.push({
    path: tree,
    branch,
    live: true,
    runId: "run_live",
    parent: "main",
    dirty: 1,
    dirtyFiles: [{ code: " M", path: file }],
    untrackedFiles: [],
    commitFiles: [],
    ahead: 0,
  });
  return tree;
}

const PROHIBITION_BRIEF = "Do NOT touch lib/report.js, because row 1090 holds that file in another tree right now.";
const GENUINE_BRIEF = "Rewrite lib/report.js so the totals agree with the ledger.";
const FREE_BRIEF = "Add a note to docs/notes.md and leave the rest alone.";

// ---- the set itself: which paths a prohibition drops ------------------------------------------

test("a path named only inside a prohibition is not in the cut's set", () => {
  const shapes = [
    PROHIBITION_BRIEF,
    "Never open lib/report.js in this cut.",
    "lib/report.js is outside this row.",
    "lib/report.js is not yours.",
    'The spawn was refused: "the cut #1091 would touch lib/report.js, and the live tree .worktrees/live-aaaa11 already holds it".',
    "outside this row: lib/report.js",
    "You must not change lib/report.js today.",
    "Row 1090 holds lib/report.js in another tree, so do NOT touch it.",
    "The row holds lib/report.js. Never open it.",
  ];
  for (const brief of shapes) {
    assert.deepEqual(cutFiles({ prompt: brief }), [], `a prohibition does not reserve the file: ${brief}`);
  }
});

test("a genuine mention is still in the cut's set, in the same sentence and in the next one", () => {
  assert.deepEqual(cutFiles({ prompt: GENUINE_BRIEF }), ["lib/report.js"], "the file the brief asks for is reserved");
  assert.deepEqual(
    cutFiles({ prompt: "Do not touch lib/jobs.js. Rewrite lib/report.js so the totals agree." }),
    ["lib/report.js"],
    "a prohibition in another sentence does not drop the file this sentence asks for",
  );
  assert.deepEqual(
    cutFiles({ prompt: "Do not touch lib/jobs.js, but update lib/report.js." }),
    ["lib/report.js"],
    "the last instruction verb before the path decides: a plain one after a negation asks for it",
  );
  assert.deepEqual(
    cutFiles({ prompt: "Rewrite lib/report.js and do not forget to update it." }),
    ["lib/report.js"],
    "a double negative that is really an instruction is not a prohibition",
  );
});

test("the row's files field is never filtered by a prohibition in the brief", () => {
  const claims = cutFileSources({ prompt: "Do NOT touch lib/report.js.", task: { files: ["lib/report.js"] } });
  assert.deepEqual(claims, [{ file: "lib/report.js", sources: ["row"] }], "a row claim keeps the file reserved");
});

test("the source of every path is recorded: row field, brief prose, or both", () => {
  const claims = cutFileSources({ prompt: "Rewrite lib/report.js and add docs/notes.md.", task: { files: ["lib/report.js"] } });
  assert.deepEqual(claims, [
    { file: "lib/report.js", sources: ["row", "brief"] },
    { file: "docs/notes.md", sources: ["brief"] },
  ]);
  assert.equal(prohibitionAt(PROHIBITION_BRIEF, PROHIBITION_BRIEF.indexOf("lib/report.js"), "lib/report.js"), true);
  assert.equal(prohibitionAt(GENUINE_BRIEF, GENUINE_BRIEF.indexOf("lib/report.js"), "lib/report.js"), false);
});

// ---- the cut: the same four shapes the row asked for ------------------------------------------

test("shape 1: a prohibition-only mention is allowed while the live tree holds the file", async (t) => {
  const fx = fixture(t);
  liveTreeWith(fx, { file: "lib/report.js" });
  const added = fx.task({ title: "the cut that was warned away" });

  const job = await fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: PROHIBITION_BRIEF, taskId: added.id }, { source: "assistant" });
  assert.ok(job?.id, "the cut is not refused on its own warning");
  assert.equal(fx.made.length, 1, "one tree was cut");
  assert.equal(fx.row(added.id).cut?.refused, undefined, "the row carries a completed receipt");
});

test("shape 2: a genuine mention is still refused while the live tree holds the file", async (t) => {
  const fx = fixture(t);
  const live = liveTreeWith(fx, { file: "lib/report.js" });
  const added = fx.task({ title: "the cut that asks for the held file" });
  const before = fx.made.length;

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: GENUINE_BRIEF, taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.match(err.message, /lib\/report\.js/, "the shared file is named");
      assert.ok(err.message.includes(live), "the live tree that already holds it is offered as the remedy");
      return true;
    },
  );
  assert.equal(fx.made.length, before, "no second tree was cut");
  assert.equal(fx.row(added.id).cut?.refused, true, "the row records the refusal");
});

test("shape 3: the same prohibition brief against a FREE tree behaves as today", async (t) => {
  const fx = fixture(t);
  const added = fx.task({ title: "the same brief with nobody in the way" });

  const job = await fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: PROHIBITION_BRIEF, taskId: added.id }, { source: "assistant" });
  assert.ok(job?.id, "a prohibition with no live tree cuts exactly as it did before");
  assert.equal(fx.made.length, 1);
  assert.equal(fx.row(added.id).cut?.refused, undefined);

  const free = fx.task({ title: "a disjoint brief" });
  const other = await fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: FREE_BRIEF, taskId: free.id }, { source: "assistant" });
  assert.ok(other?.id, "an ordinary brief still cuts");
});

test("shape 4: the refusal names the BRIEF PROSE when the brief is what named the file", async (t) => {
  const fx = fixture(t);
  liveTreeWith(fx, { file: "lib/report.js" });
  const added = fx.task({ title: "a brief that asks for the held file" });

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: GENUINE_BRIEF, taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.match(err.message, /from the brief prose/, "the refusal says which source named the file");
      assert.doesNotMatch(err.message, /from the row's files field/, "and does not blame the row's field");
      return true;
    },
  );
});

test("shape 4: the refusal names the ROW FILES FIELD when the row is what named the file", async (t) => {
  const fx = fixture(t);
  liveTreeWith(fx, { file: "lib/report.js" });
  const added = fx.task({ title: "a row that claims the held file", files: ["lib/report.js"] });

  await assert.rejects(
    () => fx.assistant.startSpawn({ target: "demo", kind: "research", prompt: "Cut a tree and start the work the row describes.", taskId: added.id }, { source: "assistant" }),
    (err) => {
      assert.match(err.message, /from the row's files field/, "the refusal says the row's files field named it");
      assert.match(err.message, /lib\/report\.js/);
      return true;
    },
  );
});

// The control that holds the whole file: the two-agent-in-one-tree refusal is NOT touched by any of this. The same
// tree, named by SPAWN IN, is refused for a live run in it whatever the brief says about prohibitions.
test("the two-agent-in-one-tree refusal stands exactly as it is", async (t) => {
  const fx = fixture(t);
  const live = liveTreeWith(fx, { file: "lib/report.js" });

  const out = await fx.assistant.spawnCheck({ tree: live });
  assert.equal(out.ok, false, "a tree with a live run in it is still not a place to start a second worker");
  const busy = out.checks.find((c) => c.check === "hold" && /already has a live run/.test(String(c.reason || "")));
  assert.ok(busy, `the held-tree check fired: ${JSON.stringify(out.checks)}`);
  assert.match(out.reason || "", /already has a live run/, "and it is the answer the pre-flight gives");
});
