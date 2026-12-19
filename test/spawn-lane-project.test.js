// THE LANE'S TWO DEFECTS, measured on queue row 1306 (2026-12-19), pinned here.
//
// DEFECT 1. The row lane keyed a claim by PATH ALONE, so a row in one repository claiming `docs` was refused against a
// live holder in ANOTHER repository claiming `docs`. The measured case: row 1293 in agent-worktree-gui (claiming
// package.json, test and docs) refused by job ec0a26cb writing docs/audit assets in ruleset-multi. Two directories in
// two checkouts cannot collide, and the refusal was true of the string and false of the file. The lane is keyed by
// (project, path) now - `lib/queue-files.js` `sameProjectKey`.
//
// DEFECT 2. allow-overlap accepted an entry and the cut still refused. The measured case: five entries answered ok,
// naming each holder row of ONE batched run (rows 1276, 1278, 1281, 1282 and 1283 were all job ec0a26cb in one tree),
// and the check went on refusing, naming #1278 with `job run_ae46db...` while the stored exception named a row id and
// no run at all. One run has two names on this panel - the gateway's `run_...` and the panel's own `ec0a26cb` - and the
// cut's tree lane compared a holder object that carried no row id, so even a matching entry could not clear it. The
// entry and the holder now carry the SAME identity set (`lib/lane-allow.js`), one entry covers every row of a run, the
// file is compared with the lane's own boundary matcher, and the tree lane hands its second filter the same object.
//
// What this file pins:
//
//   1. two rows in different projects claiming docs, with a live holder in a THIRD project: the cut is allowed, and so
//      is the digest;
//   2. two rows in the SAME project on the same file are still refused - naming the holder, its run and the file - at
//      both lanes;
//   3. allow-overlap round-trips for a batched holder run: ONE entry clears the refusal, a second identical refusal does
//      not come back, a second identical entry replaces rather than duplicates, and the cut's tree lane clears too.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { laneAllowCovers } from "../lib/lane-allow.js";
import { sameProjectKey } from "../lib/queue-files.js";
import { SPAWN_CHECK_PATH, createSpawnCheckRoutes } from "../routes/assistant-spawn-check.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const RUN = "run_ae46db7a575e412ea49da3ff7f5b4030";
const JOB = "ec0a26cb";

function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-lane-project-"));
  const gui = slash(path.join(dir, "gui"));
  const other = slash(path.join(dir, "other"));
  const third = slash(path.join(dir, "third"));
  const free = `${gui}/.worktrees/free-tree`;
  const live = `${gui}/.worktrees/live-tree`;
  const batched = `${third}/.worktrees/batched-run`;
  for (const at of [gui, other, third, free, live, batched]) mkdirSync(at, { recursive: true });
  for (const at of [free, live, batched]) writeFileSync(path.join(at, "README.md"), "seed\n");
  const projects = [
    { name: "gui", path: gui, mainBranch: "main" },
    { name: "other", path: other, mainBranch: "main" },
    { name: "third", path: third, mainBranch: "main" },
  ];
  const config = { jobsFile: path.join(dir, "jobs.json"), defaultCwd: dir };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  // A run the gateway is still working: the lane's only liveness source at the cut, and the one read that would leave
  // this host for a real run id.
  jobs.runStateOf = async (runId) => ({ read: true, runId, status: "running" });
  const rows = [];
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "assistant.json") },
    jobs,
    getProjects: () => projects,
    getRows: () => rows,
    getChildren: () => ({}),
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { dir, projects, jobs, assistant, gui, other, third, free, live, batched, rows };
}

// A queue row on one of the fixture's projects. `project` is the NAME a row carries, the key the lane is scoped by.
function queue(p, { title, files, project, thread = null }) {
  return p.assistant.queueMutate("assistant-1", "add", { title, files, project, ...(thread ? { thread } : {}) }).task;
}

function running(p, id, runId) {
  p.assistant.queueMutate("assistant-1", "state", { id, state: "running" });
  if (runId) p.assistant.queueMutate("assistant-1", "edit", { id, runId });
}

// The live job standing in a tree, as the job store holds it.
function standRun(p, { jobId, runId, thread, tree, status = "running" }) {
  p.jobs.jobs.set(jobId, {
    id: jobId,
    runId,
    thread,
    status,
    cwd: tree,
    worktreePath: tree,
    prompt: "a run standing on a tree",
    lines: [],
    origin: { kind: "assistant-spawn" },
  });
}

// The board's row for a live tree, with the files it touches (the collision detector's own input shape).
function boardRow(p, { id, project, at, untracked = [], dirty = [] }) {
  const row = { id, project, path: at, branch: "wtgui/live", live: true, dirtyFiles: dirty, untrackedFiles: untracked, commitFiles: [] };
  p.rows.push(row);
  return row;
}

function spawned(p) {
  const calls = [];
  p.assistant.spawner = async (spec) => {
    calls.push(spec);
    return { id: `job-new-${calls.length}`, thread: `t-new-${calls.length}`, cwd: p.free, status: "running", lines: [] };
  };
  return calls;
}

async function ask(p, { task, project = "" }) {
  const out = { status: null, body: null };
  const handler = createSpawnCheckRoutes({
    assistant: p.assistant,
    getProjects: () => p.projects,
    config: { token: "tok-test-alpha" },
    sendJson: (res, status, body) => {
      out.status = status;
      out.body = body;
    },
    authorised: (req, token) => req.headers["x-panel-token"] === token,
  });
  const query = new URLSearchParams();
  if (task) query.set("task", String(task));
  if (project) query.set("project", project);
  const url = new URL(`http://localhost${SPAWN_CHECK_PATH}${query.toString() ? `?${query}` : ""}`);
  await handler({ method: "GET", headers: { "x-panel-token": "tok-test-alpha" } }, {}, SPAWN_CHECK_PATH, url);
  return out;
}

// ---- the key itself --------------------------------------------------------------------------

test("a claim is keyed by (project, path): one project's docs is not another's", () => {
  assert.equal(sameProjectKey("gui", "gui"), true, "the same name is the same project");
  assert.equal(sameProjectKey("gui", "other"), false, "two names are two checkouts");
  assert.equal(sameProjectKey("/repos/gui", "gui"), true, "a checkout path and its short name are one project");
  assert.equal(sameProjectKey("gui", ""), true, "silence is not evidence of a different project");
  assert.equal(sameProjectKey("", ""), true, "two silent sides keep the old path-only answer");
});

// ---- 1. two rows in different projects, a live holder in a third -------------------------------

test("the cut is ALLOWED when two projects claim docs and the live holder is in a third", async (t) => {
  const p = fixture(t);
  // THE MEASURED HOLDER: one batched run, five rows, one tree in project third, each row a docs/audit asset.
  for (let i = 0; i < 5; i += 1) {
    const holder = queue(p, { title: `audit asset ${i}`, files: [`docs/audit/assets/asset-${i}.png`], project: "third", thread: "t-batch" });
    running(p, holder.id, JOB);
  }
  standRun(p, { jobId: JOB, runId: RUN, thread: "t-batch", tree: p.batched });
  boardRow(p, { id: 900, project: "third", at: p.batched, untracked: ["docs/audit/assets/asset-0.png"] });

  // TWO ROWS IN DIFFERENT PROJECTS, both claiming docs - they cannot collide with each other either.
  const mine = queue(p, { title: "the panel's full suite", files: ["package.json", "test", "docs"], project: "gui" });
  queue(p, { title: "another repository's suite", files: ["docs", "package.json"], project: "other" });

  // THE ROW LANE: the refusal row 1293 met, now silent - the holder is another repository's directory.
  assert.equal(p.assistant.spawnTaskRefusal("assistant-1", mine.id), null, "a claim in gui is not held by a run in third");
  const pre = await ask(p, { task: mine.id, project: "gui" });
  assert.equal(pre.status, 200);
  assert.equal(pre.body.ok, true, `the pre-flight allows the cut: ${pre.body.reason || ""}`);
  assert.deepEqual(pre.body.checks, [], "and nothing is standing in its way");

  // THE DIGEST agrees, in the same words: no SKIP, because the lane is the same predicate.
  const line = p.assistant.queueView("assistant-1").digest.find((l) => l.includes(`#${mine.id} queued`));
  assert.ok(line, "the row is in the digest");
  assert.ok(!line.includes("SKIP"), `a cross-project path is not a SKIP:\n${line}`);

  // THE CUT'S OWN TREE LANE, over the same board: the live tree is in another checkout.
  const cutRow = p.assistant.queueView("assistant-1").tasks.find((x) => x.id === mine.id);
  assert.equal(await p.assistant.cutLaneCheck({ taskRow: cutRow, taskId: mine.id, project: "gui" }), null, "the cut is allowed");

  // AND THE CUT ITSELF carries the line, which is what "the cut is allowed" means for this row.
  const calls = spawned(p);
  const job = await p.assistant.startSpawn({ prompt: "the panel's full suite", taskId: mine.id, existing: true, target: p.free, project: "gui", assistantId: "assistant-1" });
  assert.equal(calls.length, 1, "the cut reached the spawner");
  assert.equal(job.id, "job-new-1");
});

// ---- 2. the same project is still refused ------------------------------------------------------

test("the same project on the same file is still REFUSED, naming the holder, its run and the file", async (t) => {
  const p = fixture(t);
  const holder = queue(p, { title: "the live row", files: ["docs/reports/notes.html"], project: "gui", thread: "t-holder" });
  running(p, holder.id, "run_holder");
  standRun(p, { jobId: "job-holder", runId: "run_holder", thread: "t-holder", tree: p.live });
  boardRow(p, { id: 901, project: "gui", at: p.live, untracked: ["docs/reports/notes.html"] });

  const mine = queue(p, { title: "the same repository", files: ["docs"], project: "gui" });

  // THE ROW LANE: both rows are the same project, so `docs` really is held.
  const refusal = p.assistant.spawnTaskRefusal("assistant-1", mine.id);
  assert.ok(refusal, "a shared file in one project is still a hold");
  assert.match(refusal, new RegExp(`files in use by #${holder.id} \\(job run_holder on thread t-holder, running\\)`), "the holder and its run are named");
  assert.match(refusal, /#\d+ also claims docs/, "the file is named");
  const pre = await ask(p, { task: mine.id, project: "gui" });
  assert.equal(pre.body.ok, false, "the pre-flight refuses it too");
  assert.equal(pre.body.checks[0].code, "file_busy");

  // THE TREE LANE: the live tree in this project holds the file the cut says it will touch.
  const cutRow = p.assistant.queueView("assistant-1").tasks.find((x) => x.id === mine.id);
  const cut = await p.assistant.cutLaneCheck({ taskRow: cutRow, taskId: mine.id, project: "gui" });
  assert.equal(cut?.code, "tree_file_busy", "a live tree in the same project still holds its files");
  assert.ok(cut.reason.includes(p.live), "the tree is named");
  assert.match(cut.reason, /docs \(from the row's files field\)/, "and the file it holds, with the source that named it");

  // AND THE CUT DOES NOT MOVE: no spawner, the row still queued.
  const calls = spawned(p);
  await assert.rejects(
    () => p.assistant.startSpawn({ prompt: "the same repository", taskId: mine.id, existing: true, target: p.free, project: "gui", assistantId: "assistant-1" }),
    (err) => {
      assert.equal(err.code, "spawn-task");
      return true;
    },
  );
  assert.equal(calls.length, 0, "nothing was cut");
  assert.equal(p.assistant.queueView("assistant-1").tasks.find((x) => x.id === mine.id).state, "queued", "the row was not moved");
});

// ---- 3. the exception round-trips, for a batched holder run ------------------------------------

test("allow-overlap round-trips: ONE entry clears a batched holder run, and the refusal does not come back", async (t) => {
  const p = fixture(t);
  // THE MEASURED RUN: five rows, one run, one tree. Each row claims a DIFFERENT docs/audit asset, and the asking row
  // claims the `docs` directory they all live under - so the check names them one after another.
  const holders = [];
  for (let i = 0; i < 5; i += 1) {
    const holder = queue(p, { title: `audit asset ${i}`, files: [`docs/audit/assets/asset-${i}.png`], project: "gui", thread: "t-batch" });
    running(p, holder.id, JOB);
    holders.push(holder);
  }
  standRun(p, { jobId: JOB, runId: RUN, thread: "t-batch", tree: p.live });
  boardRow(p, { id: 902, project: "gui", at: p.live, untracked: ["docs/audit/assets/asset-0.png"] });

  const mine = queue(p, { title: "the panel's full suite", files: ["package.json", "test", "docs"], project: "gui" });

  // BEFORE: the row lane refuses, naming the FIRST row of the run by the gateway's run id, not the panel's job id.
  const before = p.assistant.spawnTaskRefusal("assistant-1", mine.id);
  assert.ok(before, "the overlap is real before the decision");
  assert.match(before, new RegExp(`files in use by #${holders[0].id} `), "the first holder row is named");
  assert.match(before, new RegExp(`job ${RUN}`), "and by the RUN id the check compares");
  assert.match(before, /also claims docs/, "with the file the two share");
  // AND THE CUT'S TREE LANE refuses the same overlap, for the same run.
  let cutRow = p.assistant.queueView("assistant-1").tasks.find((x) => x.id === mine.id);
  assert.equal((await p.assistant.cutLaneCheck({ taskRow: cutRow, taskId: mine.id, project: "gui" }))?.code, "tree_file_busy", "the cut refuses before the entry");

  // THE ONE ENTRY: the file the asking row claims, by a person, naming the run - not one per holder row.
  const allowed = p.assistant.queueMutate("assistant-1", "allow-overlap", {
    id: mine.id,
    file: "docs",
    by: "reader",
    reason: "the batched run writes audit captures, not the suite",
  });
  assert.equal(allowed.ok, true, JSON.stringify(allowed));
  assert.equal(allowed.task.laneAllow.length, 1, "ONE entry, not five");
  const entry = allowed.task.laneAllow[0];
  assert.equal(entry.file, "docs");
  assert.equal(entry.holder, holders[0].id, "the row the decision named");
  assert.deepEqual([...entry.runs].sort(), [JOB, RUN].sort(), "every name of the holder's run, so either spelling matches");
  assert.ok(laneAllowCovers(entry, { id: holders[4].id, runs: [JOB, RUN] }, "docs/audit/assets/asset-4.png"), "the entry covers the run's rows, not only the one it named");

  // AFTER: the refusal the entry was written for is gone - both lanes, and the digest.
  assert.equal(p.assistant.spawnTaskRefusal("assistant-1", mine.id), null, "the accepted exception clears the refusal");
  cutRow = p.assistant.queueView("assistant-1").tasks.find((x) => x.id === mine.id);
  const afterCut = await p.assistant.cutLaneCheck({ taskRow: cutRow, taskId: mine.id, project: "gui" });
  assert.ok(!afterCut || afterCut.allowed === true, `the cut's tree lane clears with the SAME entry: ${JSON.stringify(afterCut)}`);
  if (afterCut) assert.equal(afterCut.code, "tree_file_allowed", "it is the recorded note, not a second verdict");
  const pre = await ask(p, { task: mine.id, project: "gui" });
  assert.equal(pre.body.ok, true, `the pre-flight allows it: ${pre.body.reason || ""}`);
  const line = p.assistant.queueView("assistant-1").digest.find((l) => l.includes(`#${mine.id} queued`));
  assert.ok(!line.includes("SKIP"), `an allowed overlap is not a SKIP:\n${line}`);
  assert.match(line, /LANE ALLOWED by reader on docs \(overlaps #\d+\)/, line);

  // A SECOND IDENTICAL REFUSAL DOES NOT COME BACK: asking again reads the same answer, and a second identical entry
  // replaces the first rather than growing the record.
  assert.equal(p.assistant.spawnTaskRefusal("assistant-1", mine.id), null, "the second ask is answered the same way");
  const again = p.assistant.queueMutate("assistant-1", "allow-overlap", { id: mine.id, file: "docs", by: "reader", reason: "the same decision, restated" });
  assert.equal(again.ok, true);
  assert.equal(again.task.laneAllow.length, 1, "a restated decision replaces its entry, it does not duplicate it");
  assert.match(again.task.laneAllow[0].reason, /restated/);
  assert.equal(p.assistant.spawnTaskRefusal("assistant-1", mine.id), null, "and the refusal still does not come back");

  // AND THE CUT CARRIES THE ROW: the same line the decision was made for.
  const calls = spawned(p);
  const job = await p.assistant.startSpawn({ prompt: "the panel's full suite", taskId: mine.id, existing: true, target: p.free, project: "gui", assistantId: "assistant-1" });
  assert.equal(calls.length, 1, "the cut reached the spawner");
  assert.equal(job.id, "job-new-1");

  // A DIFFERENT RUN on the same file is still a hold, and is NOT revoked by this decision. The door names the holder
  // it is deciding about by any identity the check prints - here the gateway's run id.
  const second = queue(p, { title: "a second batched run", files: ["docs/audit/assets/other.png"], project: "gui", thread: "t-second" });
  running(p, second.id, "run_second");
  standRun(p, { jobId: "job-second", runId: "run_second", thread: "t-second", tree: p.free });
  const unknown = p.assistant.queueMutate("assistant-1", "allow-overlap", { id: mine.id, file: "docs", by: "reader", holder: "run_nobody" });
  assert.equal(unknown.ok, false, "a name no live holder carries is refused, not recorded");
  assert.match(unknown.error, /no live holder of docs on #\d+ is run_nobody/, "and the sentence lists the holders that are live");
  const still = p.assistant.queueMutate("assistant-1", "allow-overlap", { id: mine.id, file: "docs", by: "reader", holder: "run_second" });
  assert.equal(still.ok, true, JSON.stringify(still));
  assert.equal(still.task.laneAllow.length, 2, "the other run's decision stands beside this one: one entry per holder run");
  assert.deepEqual(
    still.task.laneAllow.map((a) => [...a.runs].sort().join("+")).sort(),
    [[JOB, RUN].sort().join("+"), ["job-second", "run_second"].sort().join("+")].sort(),
    "both runs are recorded, each by every name it is known by",
  );
  // ...and the second decision is the one that clears the second refusal, with the first still standing.
  const cutRow2 = p.assistant.queueView("assistant-1").tasks.find((x) => x.id === mine.id);
  const afterBoth = await p.assistant.cutLaneCheck({ taskRow: cutRow2, taskId: mine.id, project: "gui" });
  assert.ok(!afterBoth || afterBoth.allowed === true, "both live runs are now covered");
});
