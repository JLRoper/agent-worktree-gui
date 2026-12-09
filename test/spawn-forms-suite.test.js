// THE SPAWN FORM SUITE (queue row 1053) - the test set the initiative "SPAWN lines must succeed on the first try" is
// judged by.
//
// ONE CASE PER DOCUMENTED FORM, each driven through the REAL parser, the REAL assistant harvest path, the REAL
// `Assistant#startSpawn` and the REAL spawner (`lib/features/spawn.js` `assistantSpawnRun`), `Jobs#create` and
// `Jobs#makeWorktree`, on a real repository and a stub gateway. Every accepted case asserts the same three facts:
// a JOB exists, its ROW is linked (state running, the job's thread, run id and tree), and the tree is where the form
// says it should be. The forms covered are the ones the prompt and docs/using-the-board.md document:
//
//   project                   SPAWN KIND <kind> <project>                      (a tree is cut, no row claimed)
//   AS + research             SPAWN AS <phrase> KIND research ROW <id> <project>
//   AS + turnover             SPAWN AS <phrase> KIND turnover ROW <id> <project>
//   AS + implementation       SPAWN AS <phrase> KIND implementation FROM <container> ROW <id> <project>
//   #id                       SPAWN KIND research #<id> <project>              (the leading id; campaign key)
//   ROW id                    SPAWN KIND research ROW <id> <project>           (keyless, row linked)
//   FROM branch               SPAWN KIND research ROW <id> FROM <branch> <project>
//   FROM sha                  SPAWN KIND research ROW <id> FROM <sha> <project> (a commit a branch carries)
//   IN a standing tree        SPAWN IN #<id> <tree> KIND turnover             (no tree cut)
//   EPHEMERAL                 SPAWN EPHEMERAL KIND research AS <phrase> ROW <id> <project>
//   BUDGET                    SPAWN KIND research BUDGET <seconds> ROW <id> <project>
//
// ONE CASE PER ILLEGAL FORM, each asserting the refusal NAMES ITS REASON and leaves NO TREE and NO JOB - measured on
// the disk (the .worktrees directory) and in the job store (`jobs.jobs.size`), never on what was thrown:
//
//   no KIND                   refused `kind-missing`
//   implementation at root    refused `implementation-at-root`
//   a ref that does not exist refused `from-missing`
//   a row carried by a live run refused `task-live`
//   (and the boundary of the sha rule: a commit NO branch carries is refused `from-commit`)
//
// The dry run is asserted beside every cut: `spawnLineCheck` answers `ok` exactly when the cut accepts the line, and
// the same sentence when it refuses it, so a green pre-flight can never mean a refusal a beat later (the gap queue
// row 1051 measured).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { parseActions, spawnSpecFromAction } from "../lib/assistant/actions.js";
import { createSpawn } from "../lib/features/spawn.js";
import { addTask, readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { ParentBook } from "../lib/parents.js";
import { planTurnoverCut, turnoverBranchForKey } from "../lib/project-turnover.js";

const slash = (p) => String(p ?? "").replace(/\\/g, "/");
const norm = (p) => slash(p).replace(/\/+$/, "").toLowerCase();

// The turnover container the implementation form is cut from. The name is the fleet's own shape
// (`YYYYMMDD_HHMM_TICKET_phrase`), which is what lib/branch-kind.js reads as a turnover branch.
const CONTAINER = "20261209_0300_KEY-741984_spawnForms";

// A stub gateway: it records every run it is asked to start and answers the status of every run with one word the
// test can change - that word is the runs API's verdict, which is the only thing that makes a run DEAD or LIVE.
async function stubGateway() {
  const posts = [];
  const state = { runStatus: "running" };
  const server = createServer((req, res) => {
    const url = String(req.url || "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") : {};
      const json = (code, out) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(out));
      if (req.method === "GET" && url === "/v1/capabilities") {
        return json(200, { version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true } });
      }
      if (req.method === "POST" && url === "/v1/runs") {
        posts.push(body);
        return json(200, { run_id: `run_${posts.length}`, session_id: String(body.session_id || "") });
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+\/events$/.test(url)) {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": open\n\n");
        req.on("close", () => res.end());
        return;
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: state.runStatus, output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  server.keepAliveTimeout = 0;
  server.headersTimeout = 0;
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    posts,
    setRunStatus: (value) => (state.runStatus = value),
    close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }),
  };
}

// A real repository: main, a `feature/roll-up` branch ONE COMMIT AHEAD of it (so "cut from the right place" is
// measured rather than assumed), a detached commit NO branch carries, a turnover container branch, and .worktrees.
function repo(dir) {
  const tree = slash(path.join(dir, "demo"));
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  mkdirSync(tree, { recursive: true });
  const run = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const git = (...args) => run(tree, ...args);
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(tree, "README.md"), "seed\n");
  git("add", "-A");
  git("commit", "-q", "-m", "seed");
  const mainSha = git("rev-parse", "main");
  git("checkout", "-q", "-b", "feature/roll-up");
  writeFileSync(path.join(tree, "roll-up.md"), "the work that has not landed\n");
  git("add", "-A");
  git("commit", "-q", "-m", "the roll-up work");
  const rollUpSha = git("rev-parse", "feature/roll-up");
  git("checkout", "-q", "main");
  // The container an implementation child rolls up into.
  git("branch", CONTAINER, "main");
  // A commit on a detached HEAD: it exists in the object database and no branch contains it.
  git("checkout", "-q", "--detach", mainSha);
  writeFileSync(path.join(tree, "loose.md"), "a commit on no branch\n");
  git("add", "-A");
  git("commit", "-q", "-m", "loose work");
  const looseSha = git("rev-parse", "HEAD");
  git("checkout", "-q", "main");
  mkdirSync(path.join(tree, ".worktrees"), { recursive: true });
  return { tree, git, inDir: (cwd, ...args) => run(cwd, ...args), mainSha, rollUpSha, looseSha };
}

async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-form-suite-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = { name: "demo", path: r.tree, mainBranch: "main", remote: null, turnoverBranches: [], turnoverPolicy: "free" };
  const rows = [];
  const config = { jobsFile: path.join(dir, "logs", "jobs.json"), apiServer: { url: gw.url, key: "stub" }, defaultCwd: dir };
  const getProjects = () => [project];
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  jobs.turnoverBranchFor = (name, key) => turnoverBranchForKey(getProjects().find((p) => p.name === name) || null, key);
  // The container planner, wired exactly as server.js wires it (its own `turnoverCutFor`): a KIND turnover cut reads
  // the PROJECT's policy, so a free project cuts its container rather than parking on a question nobody can answer.
  jobs.turnoverCutFor = (name, key = "", opts = {}) =>
    planTurnoverCut({ project: getProjects().find((p) => p.name === name) || null, key, name: opts.name || "", at: opts.at instanceof Date ? opts.at : new Date(), landing: opts.landing === true });
  const parents = new ParentBook({ file: path.join(dir, "logs", "parents.json"), onLog: () => {} });
  jobs.parents = parents;
  jobs.probe = async () => ({ reachable: true, capabilities: { runs: true } });
  const spawn = createSpawn({ getConfig: () => config, getProjects, jobs, getRows: () => rows });
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "logs", "assistant.json") },
    jobs,
    getProjects,
    getRows: () => rows,
    getChildren: () => ({}),
    spawner: spawn.assistantSpawnRun,
    onEvent: () => {},
    onLog: () => {},
  });
  assistant.settings.spawn = "auto";
  assistant.settings.autonomy = "auto";
  t.after(async () => {
    for (const j of jobs.jobs.values()) {
      j.ctrl?.abort();
      for (const timer of [j.timer, j.poller, j.textTimer, j.statsTimer]) {
        clearTimeout(timer);
        clearInterval(timer);
      }
    }
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    await gw.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const queueFile = () => assistant.queuePathOf(assistant.assistantRecord("assistant-1"));
  const rowOf = (taskId) => (readQueueFile(queueFile()).tasks || []).find((x) => Number(x.id) === Number(taskId)) || null;
  const fileRow = (taskId, fields = {}) => {
    const out = readQueueFile(queueFile());
    const added = addTask(out.tasks, { state: "queued", files: [], ...fields }, { nextId: Number(taskId) });
    writeQueueFile(queueFile(), added.tasks, added.nextId);
    return added.tasks.find((x) => Number(x.id) === Number(taskId));
  };
  const trees = () => (existsSync(path.join(r.tree, ".worktrees")) ? readdirSync(path.join(r.tree, ".worktrees")).filter(Boolean) : []);
  const worktree = (name, branch) => {
    const at = slash(path.join(r.tree, ".worktrees", name));
    r.inDir(r.tree, "worktree", "add", "-q", "-b", branch, at);
    return at;
  };
  return { dir, gw, repo: r, project, rows, jobs, parents, assistant, rowOf, fileRow, trees, worktree };
}

// The cut for one parsed line, thrown by the REAL `startSpawn`, with what it left on disk and in the store.
async function cut(p, line, assistantId = "assistant-1") {
  const action = parseActions(line).spawn[0];
  assert.ok(action, `the line parses as a SPAWN: ${line}`);
  const treesBefore = p.trees().length;
  const jobsBefore = p.jobs.jobs.size;
  const postsBefore = p.gw.posts.length;
  try {
    const job = await p.assistant.startSpawn(spawnSpecFromAction(action), { source: "test", assistantId });
    return { ok: true, job, treesAdded: p.trees().length - treesBefore, jobsAdded: p.jobs.jobs.size - jobsBefore, postsAdded: p.gw.posts.length - postsBefore };
  } catch (e) {
    return {
      ok: false,
      message: String(e?.message || e),
      code: String(e?.code || ""),
      reason: String(e?.reason || ""),
      treesAdded: p.trees().length - treesBefore,
      jobsAdded: p.jobs.jobs.size - jobsBefore,
      postsAdded: p.gw.posts.length - postsBefore,
    };
  }
}

// The dry run the line's author is given before writing it: the same verdict, and the same sentence when refused.
async function dryRun(p, line) {
  return p.assistant.spawnLineCheck({ line, assistantId: "assistant-1" });
}

// A legal form: the job exists and the row it names is linked to it.
function started(p, out, { row = null, says = "" } = {}) {
  assert.equal(out.ok, true, `the line starts first try: ${out.message || ""}`);
  assert.equal(out.jobsAdded, 1, "exactly one job was created");
  assert.equal(out.postsAdded, 1, `exactly one run was posted to the gateway ${says}`);
  const job = p.jobs.jobs.get(out.job.id);
  assert.ok(job, "the job record is in the store");
  assert.ok(String(job.thread || "").trim(), "the job has a thread");
  assert.ok(String(job.runId || "").trim(), "the job has a run id");
  if (row === null) {
    assert.equal(job.queueRow, null, "this form names no row, and the job claims none");
    return job;
  }
  assert.equal(job.queueRow, Number(row), "the job carries the row the line named");
  const at = p.rowOf(row);
  assert.ok(at, `row #${row} is in Assistant #1's queue`);
  assert.equal(at.state, "running", "the row is linked and running");
  assert.equal(at.thread, job.thread, "the row names the job's thread");
  assert.equal(at.runId, job.runId, "the row names the job's run");
  // A SPAWN IN's job has no `worktreePath` of its own (it cut no tree): its tree is the owner path it was handed,
  // which is the same fact `linkSpawnTask` writes on the row.
  assert.equal(norm(at.worktree), norm(job.worktreePath || job.ownerPath || job.cwd), "the row names the tree the job stands in");
  return job;
}

// An illegal form: the refusal names its reason, the dry run says the same, and nothing exists afterwards.
async function refused(p, out, dry, { code, says, row = null, rowState = "queued", rowTree = null, source = "error" } = {}) {
  assert.equal(out.ok, false, "the line is refused");
  assert.match(out.message, says, `the refusal names its reason: ${out.message}`);
  assert.equal(out.treesAdded, 0, "no tree was cut");
  assert.equal(out.jobsAdded, 0, "no job was made");
  assert.equal(out.postsAdded, 0, "no run was posted");
  assert.equal(dry.ok, false, "the dry run refuses the same line");
  assert.equal(dry.code, code, "with the same code");
  assert.match(String(dry.reason || ""), says, "and the same sentence");
  if (row === null) {
    assert.equal(out.code, code, `the refusal carries its code (${code}) on the thrown error: ${out.message}`);
  } else {
    const at = p.rowOf(row);
    // A refusal decided after the row check is written on the row's cut receipt, which is the record the reader acts
    // on; one decided before the row is read carries its code on the thrown error. The dry run answers the same code
    // either way, which is the agreement this suite exists to prove.
    if (source === "receipt") assert.equal(at.cut?.code, code, `the row's receipt carries the refusal's code (${code}): ${JSON.stringify(at.cut)}`);
    else assert.equal(out.code, code, `the thrown refusal carries its code (${code}): ${out.message}`);
    assert.equal(at.state, rowState, `row #${row} was left as it was`);
    if (rowTree) assert.equal(norm(at.worktree), norm(rowTree), `row #${row} still names its own tree`);
  }
}

// ---------------------------------------------------------------------------------------------
// THE DOCUMENTED FORMS
// ---------------------------------------------------------------------------------------------
test("form: project - a KIND turnover cut of the project starts and claims no row", async (t) => {
  const p = await panel(t);
  const line = "SPAWN AS plainCut KIND turnover demo | write the feature's own fix";
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts the project form: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { says: "for the project form" });
  assert.equal(out.treesAdded, 1, "a fresh cut makes one tree");
  assert.ok(existsSync(job.worktreePath), "the tree is on disk");
  assert.equal(p.repo.inDir(job.worktreePath, "rev-parse", "--abbrev-ref", "HEAD"), job.branch, "the tree is on its own branch");
});

test("form: AS <phrase> + KIND research - the phrase names the tree and the row is linked", async (t) => {
  const p = await panel(t);
  p.fileRow(2, { title: "the research question" });
  const line = "SPAWN AS researchForm KIND research ROW 2 demo | answer the question";
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts AS with research: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { row: 2 });
  assert.match(path.basename(job.worktreePath), /^researchForm-[0-9a-f]+$/, "the phrase names the tree's directory");
});

test("form: AS <phrase> + KIND turnover - the container kind is accepted and the row is linked", async (t) => {
  const p = await panel(t);
  p.fileRow(3, { title: "the container work" });
  const line = "SPAWN AS turnoverForm KIND turnover ROW 3 demo | do the container work";
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts AS with turnover: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { row: 3 });
  assert.match(String(job.branch), /^[0-9]{8}_[0-9]{4}_/, "the container is a turnover branch, not a child");
});

test("form: AS <phrase> + KIND implementation - a child of a named container starts and the row is linked", async (t) => {
  const p = await panel(t);
  p.fileRow(4, { title: "the implementation work" });
  const line = `SPAWN AS implForm KIND implementation FROM ${CONTAINER} ROW 4 demo | change the code`;
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts implementation under the container: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { row: 4 });
  assert.equal(p.repo.inDir(job.worktreePath, "rev-parse", "--abbrev-ref", "HEAD"), job.branch);
  const rec = p.parents.rowsFor("demo").find((x) => x.branch === job.branch);
  assert.ok(rec, "the cut is recorded in the parent book");
  assert.equal(rec.parent, CONTAINER, "the implementation tree's parent is the container it rolls up into");
});

test("form: #<id> - the leading task id cuts and links that row", async (t) => {
  const p = await panel(t);
  p.fileRow(5, { title: "a row carried by the leading id" });
  const line = "SPAWN KIND research #5 demo | read the seam";
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts the leading id: ${dry.reason}`);
  const out = await cut(p, line);
  started(p, out, { row: 5 });
});

test("form: ROW <id> - the keyless row token cuts and links that row", async (t) => {
  const p = await panel(t);
  p.fileRow(6, { title: "a row carried by the ROW token" });
  const line = "SPAWN KIND research ROW 6 demo | read the other seam";
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts ROW: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { row: 6 });
  assert.equal(job.queueRow, 6, "ROW links the row without filing under a campaign key");
});

test("form: FROM <branch> - the tree is cut at that branch's commit and the row is linked", async (t) => {
  const p = await panel(t);
  p.fileRow(7, { title: "the branch-pinned work" });
  const line = "SPAWN KIND research ROW 7 FROM feature/roll-up demo | carry the roll-up docs";
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts FROM a branch: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { row: 7 });
  assert.equal(p.repo.inDir(job.worktreePath, "rev-parse", "HEAD"), p.repo.rollUpSha, "the tree stands at the named branch's commit");
  assert.equal(job.parent, "feature/roll-up", "the branch is recorded as the tree's parent");
});

test("form: FROM <sha> - a commit a branch carries starts, and that branch is recorded as the parent", async (t) => {
  const p = await panel(t);
  p.fileRow(8, { title: "the commit-pinned work" });
  const line = `SPAWN KIND research ROW 8 FROM ${p.repo.rollUpSha} demo | carry the roll-up docs`;
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts a sha a branch carries: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { row: 8 });
  assert.equal(p.repo.inDir(job.worktreePath, "rev-parse", "HEAD"), p.repo.rollUpSha, "the tree stands at the commit the line named");
  assert.equal(job.parent, "feature/roll-up", "the branch git says carries the commit is the parent the chart hangs it under");
  assert.equal(job.parentSha, p.repo.rollUpSha, "the pin is the parent record's commit");
});

test("form: IN a standing tree - the worker starts in that tree, no tree is cut, the row is linked", async (t) => {
  const p = await panel(t);
  const tree = p.worktree("standingTree-aaaa11", "wtgui/standingTree-aaaa11");
  p.fileRow(9, { title: "continue in the standing tree", worktree: tree });
  const line = `SPAWN IN #9 ${tree} KIND turnover | continue the work already here`;
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts SPAWN IN: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { row: 9 });
  assert.equal(out.treesAdded, 0, "a SPAWN IN cuts no tree");
  assert.equal(norm(job.cwd), norm(tree), "the worker runs in the tree the line named");
  assert.equal(norm(job.worktreePath || job.ownerPath), norm(tree), "and that tree owns the run");
});

test("form: EPHEMERAL - the marker reaches the job record and the row is linked", async (t) => {
  const p = await panel(t);
  p.fileRow(10, { title: "the ephemeral probe" });
  const line = "SPAWN EPHEMERAL KIND research AS ephProbe ROW 10 demo | a short probe";
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts EPHEMERAL: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { row: 10 });
  assert.equal(job.ephemeral, true, "the job is marked ephemeral, so its session goes at the settle");
});

test("form: BUDGET - the number reaches the job record and the row is linked", async (t) => {
  const p = await panel(t);
  p.fileRow(11, { title: "the budgeted probe" });
  const line = "SPAWN KIND research BUDGET 2400 ROW 11 demo | a budgeted read";
  const dry = await dryRun(p, line);
  assert.equal(dry.ok, true, `the dry run accepts BUDGET: ${dry.reason}`);
  const out = await cut(p, line);
  const job = started(p, out, { row: 11 });
  assert.equal(job.budget, 2400, "the run's budget is the number on the line");
});

// ---------------------------------------------------------------------------------------------
// THE ILLEGAL FORMS
// ---------------------------------------------------------------------------------------------
test("illegal: no KIND - refused by name, no tree and no job", async (t) => {
  const p = await panel(t);
  p.fileRow(12, { title: "a line that states no kind" });
  const line = "SPAWN AS noKindKind ROW 12 demo | do the work";
  const dry = await dryRun(p, line);
  const out = await cut(p, line);
  await refused(p, out, dry, { code: "kind-missing", says: /states no KIND/, row: 12 });
});

test("illegal: implementation at the repository root - refused by name, no tree and no job", async (t) => {
  const p = await panel(t);
  p.fileRow(13, { title: "a child cut at the root" });
  const line = "SPAWN AS atRootForm KIND implementation ROW 13 demo | change the code at the root";
  const dry = await dryRun(p, line);
  const out = await cut(p, line);
  await refused(p, out, dry, { code: "implementation-at-root", says: /cannot stand at the repository root/, row: 13, source: "receipt" });
});

test("illegal: a ref that does not exist - refused by name, no tree and no job", async (t) => {
  const p = await panel(t);
  p.fileRow(14, { title: "a line naming a branch nobody has" });
  const line = "SPAWN KIND research ROW 14 FROM no/such-branch demo | cut from a branch nobody has";
  const dry = await dryRun(p, line);
  const out = await cut(p, line);
  await refused(p, out, dry, { code: "from-missing", says: /is not a ref in/, row: 14, source: "receipt" });
});

test("illegal: a row already carried by a live run - refused by name, no tree and no job", async (t) => {
  const p = await panel(t);
  const tree = p.worktree("liveRowTree-bbbb22", "wtgui/liveRowTree-bbbb22");
  p.fileRow(15, { title: "the row already working", worktree: tree });
  // The run the panel cut for this row, live: the stub answers `running`, which is the runs API's live verdict.
  p.jobs.follow = async () => {};
  const held = await p.jobs.create({ prompt: "work in flight", cwd: tree, existing: true, ownerPath: tree, thread: "thr-row-15", assistantId: "assistant-1", queueRow: 15 });
  const line = "SPAWN KIND turnover ROW 15 demo | start a second worker on this row";
  const dry = await dryRun(p, line);
  const out = await cut(p, line);
  await refused(p, out, dry, { code: "task-live", says: /already has a live run/, row: 15, rowState: "queued", rowTree: tree, source: "receipt" });
  assert.match(out.message, new RegExp(String(held.thread)), "the refusal names the run that holds the row");
});

test("illegal: a commit NO branch carries - refused by name, no tree and no job", async (t) => {
  const p = await panel(t);
  p.fileRow(16, { title: "a pin to a commit on no branch" });
  const line = `SPAWN KIND research ROW 16 FROM ${p.repo.looseSha} demo | pin to a commit nobody carries`;
  const dry = await dryRun(p, line);
  const out = await cut(p, line);
  await refused(p, out, dry, { code: "from-commit", says: /names a commit no branch carries/, row: 16, source: "receipt" });
});
