// A CUT THAT CANNOT START ITS JOB LEAVES NOTHING BEHIND, AND A RUN NEVER STANDS IN THE REPOSITORY ROOT (queue row 1799).
//
// MEASURED 2026-12-31 on project ai-provider-control: two SPAWN attempts on one row, a minute apart, left TWO worktrees
// on disk (`20261231_1113_KEY-741984_aiProviderSharedDb` and `..._1114_...`), and the answer that cut the first one was
// then refused - "ROW #1722 already has a live run (job 1a8b07db ...)". The container had been cut BEFORE the row was
// checked, so the refusal came with a tree already standing and no run in it. A leftover tree is indistinguishable from
// work quietly in progress, and it holds its files against the next cut. The same row also found a run standing in the
// project's own checkout, which is the shape an implementation SPAWN must refuse by name.
//
// What is pinned here, one case per property:
//
//   1. THE SAME REFUSED LINE, TWICE, LEAVES ZERO TREES - the row check runs before any tree exists, so a refusal is a
//      refusal and not a cut that was later abandoned;
//   2. A LINE WHOSE JOB CANNOT BE CREATED LEAVES ZERO TREES AND SAYS WHY - the tree the cut made is rolled back in the
//      same breath, and the sentence names the removal;
//   3. A ROOT-STANDING IMPLEMENTATION LINE IS REFUSED BY NAME, with the fix in the sentence, and the pre-flight route
//      answers with the cut's own words;
//   4. A LEGITIMATE TURNOVER CUT STILL LEAVES EXACTLY ONE TREE AND EXACTLY ONE JOB - the allowance cuts the feature's
//      container, starts the worker on it, and the park that IS the question is not mistaken for an obstacle.
//
// ...and the measured defect itself, in the two halves it was made of:
//
//   5. AN ANSWER THAT ARRIVES AFTER ITS ROW BECAME LIVE CUTS NOTHING AT ALL (the container is never made);
//   6. AN ANSWER WHOSE RESTART FAILS AFTER THE CUT REMOVES THE CONTAINER IT JUST CUT.
//
// Driven through the real spawner, the real `Jobs.create`/`makeWorktree`/`cutTurnoverTreeFor`, the real
// `allowTurnoverAsk` and the real queue store on a real git repository. Only the run POST is a stub - a test machine
// has no Hermes gateway - and it is the switch cases 2 and 6 use to make "the job could not be created" a fact.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant, ASSISTANT_THREAD } from "../lib/assistant.js";
import { createSpawn } from "../lib/features/spawn.js";
import { Jobs } from "../lib/jobs.js";
import { ParentBook } from "../lib/parents.js";
import { planTurnoverCut } from "../lib/project-turnover.js";
import { RemoteWrites } from "../lib/remote-writes.js";
import { allowTurnoverAsk, permissionStateOf } from "../lib/turnover-ask.js";
import { readQueueFile } from "../lib/assistant/queue.js";

const EMAIL = ["tester", "example.invalid"].join(String.fromCharCode(64));
const BRIEF = "the shared database for the gateway, in its own namespace, proved from inside the cluster";
const turn = (id, line) => ({ id, thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: line, at: Date.now(), lid: Math.random() }] });

// ---- the fabricated project: one real repository on main, with `origin/main` --------------------------------
function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-spawn-cut-order-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Cut Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Cut Fixture");
  git("config", "user.email", EMAIL);
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  mkdirSync(path.join(dir, "deploy"), { recursive: true });
  writeFileSync(path.join(dir, "deploy", "README.md"), "the project's own notes\n");
  git("add", "-A");
  git("commit", "-qm", "the project's own work");
  const mainSha = git("rev-parse", "main");
  git("update-ref", "refs/remotes/origin/main", mainSha);
  mkdirSync(path.join(dir, ".worktrees"), { recursive: true });
  return { dir, git, mainSha };
}

const projectOf = (dir) => ({ name: "demo", path: dir, mainBranch: "main", turnoverBranches: [], turnoverPolicy: "ask" });

// The two counts every case is measured on: the worktrees git itself lists, and the runs the store holds.
const trees = (dir) => execFileSync("git", ["-C", dir, "worktree", "list", "--porcelain"], { encoding: "utf8" }).split(/\r?\n/).filter((line) => line.startsWith("worktree ")).length;
const branches = (dir) => execFileSync("git", ["-C", dir, "branch", "--format=%(refname:short)"], { encoding: "utf8" }).split(/\r?\n/).filter(Boolean);
const slash = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "");
const containerPath = (dir, branch) => path.join(dir, ".worktrees", String(branch).replace(/[\\/]+/g, "-"));

function panel(t) {
  const r = repo(t);
  const project = projectOf(r.dir);
  const config = { jobsFile: path.join(r.dir, "logs", "jobs.json"), defaultCwd: r.dir, apiServer: { url: "http://127.0.0.1:1", key: "test" } };
  const state = { throwPost: false };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  jobs.parents = new ParentBook({ file: path.join(r.dir, "logs", "parents.json"), onLog: () => {} });
  jobs.probe = async () => ({ reachable: true, capabilities: { runs: true, clarifyRoute: true } });
  // THE RUN POST, and the one switch that makes "the job could not be created" a fact: the gateway accepting a run and
  // the connection failing under it are the same fact to the cut - no run id was minted - and the second one used to
  // leave its tree standing.
  jobs.postRun = async (j) => {
    if (state.throwPost) throw new Error("the gateway connection dropped before the run was accepted");
    j.runId = `run_${j.id}`;
    j.status = "running";
    return jobs.summary(j);
  };
  jobs.turnoverCutFor = (name, key, opts) => planTurnoverCut({ project, key, name: opts?.name || "", at: new Date() });
  const remoteWrites = new RemoteWrites({ getPolicy: () => "local-only", onEvent: () => {}, onLog: () => {} });
  t.after(() => {
    if (remoteWrites.timer) clearInterval(remoteWrites.timer);
  });
  const spawn = createSpawn({ getConfig: () => config, getProjects: () => [project], jobs, getRows: () => [] });
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(r.dir, "logs", "assistant.json") },
    jobs,
    getProjects: () => [project],
    getRows: () => [],
    getChildren: () => ({}),
    spawner: spawn.assistantSpawnRun,
    permissionStatus: (id) => permissionStateOf(remoteWrites.status(id)),
    onEvent: () => {},
    onLog: () => {},
  });
  assistant.settings.spawn = "auto";
  assistant.settings.autonomy = "auto";
  t.after(() => {
    for (const timer of ["persistTimer", "wakeTimer", "settleTimer", "timer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(r.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const remember = (branch, key) => {
    if (!project.turnoverBranches.some((entry) => String(entry.branch || entry).toLowerCase() === String(branch).toLowerCase())) {
      project.turnoverBranches.push(key ? { branch, key } : { branch });
    }
  };
  jobs.requestTurnoverBranch = ({ project: name, key = "", branch = "", policy = "", prompt = "", row = null, assistantId = null, todos = [], kind = null, from = null, phrase = null, tree = null } = {}) =>
    remoteWrites.request({
      kind: "turnover",
      worktree: r.dir,
      project: name,
      branch,
      title: `${name}: new turnover branch ${branch}`,
      command: `add the feature's turnover branch ${branch} to ${name}${key ? ` (key ${key})` : ""}`,
      description: `this project's turnover policy is ${policy}, so a new turnover branch waits for you.`,
      allowed: ["once", "deny"],
      grants: false,
      resume: async () =>
        allowTurnoverAsk({ assistant, jobs, repoDir: r.dir, project: name, mainBranch: "main", key, branch, rowId: row, assistantId, prompt, todos, tree, remember, extra: { kind, from, phrase } }),
    });

  const task = (title, kind = null) => assistant.queueMutate("assistant-1", "add", { title, ...(kind ? { kind } : {}) }).task;
  const rowOf = (id) => readQueueFile(assistant.queuePathOf(assistant.assistantRecord("assistant-1"))).tasks.find((x) => Number(x.id) === Number(id)) || null;
  const spawnJobs = () => [...jobs.jobs.values()].filter((j) => j.origin?.kind === "assistant-spawn");
  return { dir: r.dir, repo: r, project, jobs, remoteWrites, assistant, state, task, rowOf, spawnJobs, remember };
}

async function answerCard(p, id, choice) {
  const resume = p.remoteWrites.takeResume(id);
  const out = p.remoteWrites.answer(id, choice, { by: "reader" });
  assert.equal(out.ok, true, `the card accepted ${choice}: ${out.error || ""}`);
  return { out, resumed: resume && out.choice !== "deny" ? await resume() : null };
}

// ---- 1: the same refused line, twice, leaves zero trees ----------------------------------------------------
test("a refused row line cuts nothing, and the same line twice still leaves zero trees", async (t) => {
  const p = panel(t);
  const row = p.task("the shared database");
  // A worker already holds the row: a run stamped with the row's own id, which is the linkage the row check reads
  // first (`liveRunsOfRow`, place 2) and the exact shape the measured refusal named.
  const holder = await p.jobs.create({ prompt: "the first piece, already running", cwd: p.dir, existing: true, ownerPath: p.dir, queueRow: row.id, assistantId: "assistant-1", thread: "wtgui-row-1722-the-first-piece" });
  assert.equal(p.jobs.get(holder.id)?.status, "running", "the row's run is live");

  const treesBefore = trees(p.dir);
  const branchesBefore = branches(p.dir).length;
  const jobsBefore = p.jobs.list().length;

  for (const attempt of [1, 2]) {
    await assert.rejects(
      () => p.assistant.startSpawn({ project: "demo", prompt: BRIEF, taskId: row.id, kind: "research" }, { source: "assistant" }),
      (e) => {
        assert.match(e.message, /already has a live run/, `attempt ${attempt} was refused by the row check: ${e.message}`);
        assert.match(e.message, new RegExp(`#${row.id}`), "and names the row");
        return true;
      },
      `attempt ${attempt} was refused`,
    );
  }

  assert.equal(trees(p.dir), treesBefore, "no worktree was cut by either refusal");
  assert.equal(branches(p.dir).length, branchesBefore, "and no branch was made");
  assert.equal(p.jobs.list().length, jobsBefore, "and no job was created");
  assert.equal(p.spawnJobs().length, 0, "the spawner cut nothing for either line");
});

// ---- 2: a line whose job cannot be created leaves zero trees, and says why --------------------------------
test("a keyless line whose job cannot be created removes the tree it cut and says so", async (t) => {
  const p = panel(t);
  const treesBefore = trees(p.dir);
  const branchesBefore = branches(p.dir).length;
  p.state.throwPost = true;

  await assert.rejects(
    () => p.assistant.startSpawn({ project: "demo", prompt: BRIEF, kind: "research" }, { source: "assistant" }),
    (e) => {
      assert.match(e.message, /the gateway connection dropped before the run was accepted/, `the refusal names what refused it: ${e.message}`);
      assert.match(e.message, /rolled back/, `and says the cut was undone: ${e.message}`);
      assert.equal(e.rolledBack, true, "the error carries the rollback");
      return true;
    },
  );

  assert.equal(trees(p.dir), treesBefore, "the tree the cut made is gone: zero trees, not one");
  assert.equal(branches(p.dir).length, branchesBefore, "and the branch it made is gone too");
  const rolled = p.assistant.journal.filter((e) => e.kind === "cut-rolled-back");
  assert.equal(rolled.length, 1, `one rollback line in the journal: ${JSON.stringify(p.assistant.journal.map((x) => x.kind))}`);
  assert.match(String(rolled[0].text), /no tree is left without a job/, "and it says exactly that");
});

// ---- 2b: the same through a row, so the receipt and the sentence agree -------------------------------------
test("a row line whose job cannot be created removes the tree and the row's receipt says so", async (t) => {
  const p = panel(t);
  const row = p.task("a row whose cut cannot start");
  const treesBefore = trees(p.dir);
  p.state.throwPost = true;

  await assert.rejects(
    () => p.assistant.startSpawn({ project: "demo", prompt: BRIEF, taskId: row.id, kind: "research" }, { source: "assistant" }),
    (e) => {
      assert.match(e.message, /the gateway connection dropped/, `what refused it: ${e.message}`);
      assert.match(e.message, /rolled back/, `and that the cut was undone: ${e.message}`);
      return true;
    },
  );

  assert.equal(trees(p.dir), treesBefore, "zero trees are left behind");
  const read = p.rowOf(row.id);
  assert.equal(read?.cut?.refused, true, "the row carries a refused receipt");
  assert.match(String(read.cut.reason), /rolled back/, "which says the tree was removed, not merely that nothing was cut");
});

// ---- 3: a root-standing implementation line is refused by name --------------------------------------------
test("an implementation SPAWN whose resolved tree is the repository root is refused by name, with the fix", async (t) => {
  const p = panel(t);
  const jobsBefore = p.jobs.list().length;

  await assert.rejects(
    () => p.assistant.startSpawn({ existing: true, target: p.dir, prompt: BRIEF, kind: "implementation" }, { source: "assistant" }),
    (e) => {
      assert.equal(e.code, "implementation-in-root", `the refusal has its own code: ${e.code}`);
      assert.match(e.message, new RegExp(`IS the repository root of demo`), `it names the tree by path and the project: ${e.message}`);
      assert.ok(e.message.includes(slash(p.dir)), "the path is in the sentence");
      assert.match(e.message, /KIND implementation/, "and the word the line stated");
      assert.match(e.message, /SPAWN KIND turnover demo/, `with the fix in the same sentence: ${e.message}`);
      return true;
    },
  );
  assert.equal(p.jobs.list().length, jobsBefore, "nothing was started");

  // THE PRE-FLIGHT SAYS THE SAME THING: the route and the cut are one answer, which is why the check lives in
  // lib/spawn-check.js. `spawnCheck` is the function behind GET /api/assistant/spawn-check.
  const dry = await p.assistant.spawnCheck({ assistantId: "assistant-1", project: "demo", tree: p.dir, kind: "implementation" });
  assert.equal(dry.ok, false, "the pre-flight refuses it too");
  assert.match(String(dry.reason), /IS the repository root of demo/, `with the cut's own sentence: ${dry.reason}`);
  assert.match(String(dry.remedy), /SPAWN KIND turnover demo/, "and the cut's own remedy");

  // ...AND A RESEARCH RUN IN THAT SAME TREE IS WHAT THIS REFUSAL IS NOT ABOUT: the checkout is a legitimate tree for a
  // line that does not claim to land its work.
  const research = await p.assistant.spawnCheck({ assistantId: "assistant-1", project: "demo", tree: p.dir, kind: "research" });
  assert.equal(research.ok, true, `a research line in the same tree is not refused: ${research.reason || ""}`);
});

// ---- 4: a legitimate turnover cut still leaves exactly one tree and exactly one job -----------------------
test("a legitimate turnover answer still leaves exactly one tree and exactly one job", async (t) => {
  const p = panel(t);
  const row = p.task("the shared database, asked for");
  const treesBefore = trees(p.dir);

  await p.assistant.harvest(turn("turn-ask-ok", `SPAWN AS cutOrderOk KIND turnover ROW ${row.id} demo | ${BRIEF}`));
  const card = p.remoteWrites.list().find((r) => r.kind === "turnover");
  assert.ok(card, "the line parked on the turnover question");
  assert.equal(trees(p.dir), treesBefore, "and cut nothing while it waited");
  const parked = p.rowOf(row.id);
  assert.equal(parked?.state, "parked", "the row waits on the card");

  const { resumed } = await answerCard(p, card.id, "once");
  assert.equal(resumed.made?.ok, true, `the container was cut: ${resumed.made?.error || ""}`);
  assert.equal(resumed.started?.ok, true, `and the worker started on it: ${resumed.started?.error || ""}`);
  const want = containerPath(p.dir, card.branch);
  assert.equal(existsSync(want), true, "the container's tree stands");
  assert.equal(trees(p.dir), treesBefore + 1, "exactly ONE tree was cut for the answer");
  assert.equal(p.spawnJobs().length, 1, "and exactly one run was started");
  const job = p.jobs.get(resumed.started.job);
  assert.equal(slash(job.cwd), slash(want), "the worker works ON the container the question named");
});

// ---- 5: the measured defect - an answer that arrives after its row became live cuts nothing ----------------
test("an answer that arrives after its row became live cuts nothing at all", async (t) => {
  const p = panel(t);
  const row = p.task("the shared database, twice attempted");

  // THE CARD IS RAISED while the row is idle: this is the line the reader is asked about.
  await p.assistant.harvest(turn("turn-ask-live", `SPAWN AS cutOrderLive KIND turnover ROW ${row.id} demo | ${BRIEF}`));
  const card = p.remoteWrites.list().find((r) => r.kind === "turnover");
  assert.ok(card, "the line parked on the turnover question");
  const treesBefore = trees(p.dir);
  const branchesBefore = branches(p.dir).length;

  // THEN THE ROW BECOMES LIVE while the card waits - the measured shape: another run for the same row, stamped with
  // its id, a minute before the answer arrived.
  const holder = await p.jobs.create({ prompt: "the first piece, started while the card waited", cwd: p.dir, existing: true, ownerPath: p.dir, queueRow: row.id, assistantId: "assistant-1", thread: "wtgui-row-the-first-piece" });
  assert.equal(p.jobs.get(holder.id)?.status, "running");

  const { resumed } = await answerCard(p, card.id, "once");

  // THE WHOLE POINT: no container was cut, because the row was asked before the tree was made.
  assert.equal(resumed.ok, false, "the answer did not start a worker");
  assert.equal(resumed.made, null, "and it cut no container");
  assert.match(String(resumed.error), /already has a live run/, `the answer names the run that holds the row: ${resumed.error}`);
  assert.match(String(resumed.error), /cut NOTHING/, "and says that nothing was cut");
  assert.equal(trees(p.dir), treesBefore, "zero trees were cut by the refused answer");
  assert.equal(branches(p.dir).length, branchesBefore, "and no branch was made");
  assert.equal(existsSync(containerPath(p.dir, card.branch)), false, "the container directory does not exist");
});

// ---- 6: an answer whose restart fails after the cut removes the container it just cut ---------------------
test("an answer whose restart fails after the cut removes the container it just cut", async (t) => {
  const p = panel(t);
  const row = p.task("the shared database, whose restart cannot start");
  await p.assistant.harvest(turn("turn-ask-post", `SPAWN AS cutOrderPost KIND turnover ROW ${row.id} demo | ${BRIEF}`));
  const card = p.remoteWrites.list().find((r) => r.kind === "turnover");
  assert.ok(card, "the line parked on the turnover question");
  const treesBefore = trees(p.dir);
  const branchesBefore = branches(p.dir).length;

  // The restart's own run POST fails: the container is cut, and the worker it was cut for never gets a run.
  p.state.throwPost = true;
  const { resumed } = await answerCard(p, card.id, "once");

  assert.equal(resumed.ok, false, "the answer started nothing");
  assert.match(String(resumed.error), /gone again|rolled back|removed/, `the answer says the tree is not left standing: ${resumed.error}`);
  assert.equal(trees(p.dir), treesBefore, "zero trees are left behind by the failed answer");
  assert.equal(branches(p.dir).length, branchesBefore, "and no feature branch survives it");
  assert.equal(existsSync(containerPath(p.dir, card.branch)), false, "the container directory is gone");
});
