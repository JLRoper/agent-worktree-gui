// A SPAWN FROM line that ASKS for its turnover branch must record the tree the cut resolves, and the allowed answer
// must start the worker on it.
//
// MEASURED 2026-12-08, two `SPAWN FROM origin/main KIND turnover n8n-kubernetes` lines (turns cc96b781 and 9e4d2ef5,
// journal 15:46:27 and 16:32:19): the project's turnover policy is `ask`, so the cut parked on the permission card and
// the debt was written BEFORE the line was carried out. Three seconds into the park the sentry pass read that debt -
// it named no tree, because only a job ever stamped one - and settled it `landed` with "it names no tree at all". The
// reader answered the card, the container tree was cut, and NO job started: with no queue row named there was nothing
// for the answer to restart. Both trees existed, both debts read parked and treeless, and neither line ever ran.
//
// What is pinned here, one case per half of the defect:
//
//   1. THE PARK records the tree the cut will stand in, on the debt itself - not on a job that will never exist;
//   2. THE ANSWER cuts the container and starts the worker ON it, and the same debt is settled `job` with that tree;
//   3. THE REPLAY a FROM debt naming no tree is not evidence of a landing: it stays owed and says why once, so a cut
//      in flight can never be settled landed under itself;
//   4. THE REPLAY a FROM debt that DOES name its tree is judged against that tree, and a tree holding work main does
//      not have stays owed.
//
// Driven through the real spawner, the real `Jobs.create`/`makeWorktree`/`cutTurnoverTreeFor`, the real permission box
// and the real `allowTurnoverAsk`. Only the registry row, the gateway probe and the run POST are stubs, because a test
// machine has no Hermes gateway.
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

const EMAIL = ["tester", "example.invalid"].join(String.fromCharCode(64));
const BRIEF = "Port the sandbox screenshot work onto this tree's base and fix the cert path in kubernetes/sandbox-api.yaml";
const turn = (id, line) => ({ id, thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: line, at: Date.now(), lid: Math.random() }] });

// ---- the fabricated project: one real repository on main, with `origin/main` --------------------------------
function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-spawn-from-ask-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=From Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "From Fixture");
  git("config", "user.email", EMAIL);
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  mkdirSync(path.join(dir, "kubernetes"), { recursive: true });
  writeFileSync(path.join(dir, "kubernetes", "sandbox-api.yaml"), "apiVersion: v1\n");
  git("add", "-A");
  git("commit", "-qm", "the project's own work");
  const mainSha = git("rev-parse", "main");
  // The line names `origin/main`: the pinned ref has to resolve in the fixture exactly as it does in a clone.
  git("update-ref", "refs/remotes/origin/main", mainSha);
  // One branch of work main does not have, for the replay case that must stay owed.
  git("checkout", "-q", "-b", "feature/live");
  writeFileSync(path.join(dir, "live.txt"), "work main does not have\n");
  git("add", "-A");
  git("commit", "-qm", "the live work");
  const liveSha = git("rev-parse", "feature/live");
  git("checkout", "-q", "main");
  mkdirSync(path.join(dir, ".worktrees"), { recursive: true });
  return { dir, git, mainSha, liveSha };
}

const projectOf = (dir) => ({ name: "demo", path: dir, mainBranch: "main", turnoverBranches: [], turnoverPolicy: "ask" });

function panel(t) {
  const r = repo(t);
  const project = projectOf(r.dir);
  const config = { jobsFile: path.join(r.dir, "logs", "jobs.json"), defaultCwd: r.dir, apiServer: { url: "http://127.0.0.1:1", key: "test" } };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  jobs.parents = new ParentBook({ file: path.join(r.dir, "logs", "parents.json"), onLog: () => {} });
  jobs.probe = async () => ({ reachable: true, capabilities: { runs: true, clarifyRoute: true } });
  // The run POST is the one thing a test machine cannot answer: accept it so the case under test is the CUT and the
  // start, not a closed port.
  jobs.postRun = async (j) => {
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
    // THE DIRECTORY COMES LAST: a pending persist would recreate assistant.json mid-removal and Windows answers
    // ENOTEMPTY.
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
  return { dir: r.dir, repo: r, project, jobs, remoteWrites, assistant };
}

const containerPath = (dir, branch) => path.join(dir, ".worktrees", String(branch).replace(/[\\/]+/g, "-"));
// The panel records tree paths with forward slashes; path.join on Windows does not. Compare the spelling the record uses.
const slash = (p) => String(p).replace(/\\/g, "/").replace(/\/+$/, "");

async function answerCard(p, id, choice) {
  const resume = p.remoteWrites.takeResume(id);
  const out = p.remoteWrites.answer(id, choice, { by: "reader" });
  assert.equal(out.ok, true, `the card accepted ${choice}: ${out.error || ""}`);
  const resumed = resume && out.choice !== "deny" ? await resume() : null;
  return { out, resumed };
}

// ---- 1: the park records the tree the cut will stand in ---------------------------------------------------
test("a SPAWN FROM that asks records the tree the cut will stand in on the debt", async (t) => {
  const p = panel(t);
  await p.assistant.harvest(turn("turn-from-ask", `SPAWN FROM origin/main KIND turnover demo | ${BRIEF}`));

  // THE PARK. No tree is cut yet - the answer is what cuts it - and the card names the branch.
  const card = p.remoteWrites.list().find((r) => r.kind === "turnover");
  assert.ok(card, "the line parked on the turnover question");
  assert.equal(p.remoteWrites.status(card.id).status, "pending", "and the question is still on the panel");
  const intent = p.assistant.spawnIntents.find((x) => x.turnId === "turn-from-ask");
  assert.ok(intent, "the line has a debt");
  assert.equal(intent.outcome, "parked", "the debt reads parked, not owed and not failed");
  const want = containerPath(p.dir, card.branch);
  // BEFORE the fix this read `undefined`: the only writer of a debt's tree was a job, and a parked cut has none. A
  // treeless debt is what the boot replay then called "landed" - the measured 2026-12-08 shape.
  assert.equal(slash(intent.tree), slash(want), `the debt names the tree the cut will stand in: ${JSON.stringify(intent)}`);
  assert.equal(intent.branch, card.branch, "and the branch the tree stands on");
  assert.equal(existsSync(want), false, "nothing is cut before the answer");
});

// ---- 2: the allowed answer starts the worker on the tree, and settles the debt against it ------------------
test("the allowed answer starts the worker on the container when the line named no row", async (t) => {
  const p = panel(t);
  await p.assistant.harvest(turn("turn-from-start", `SPAWN FROM origin/main KIND turnover demo | ${BRIEF}`));
  const card = p.remoteWrites.list().find((r) => r.kind === "turnover");
  assert.ok(card, "the line parked on the turnover question");
  const want = containerPath(p.dir, card.branch);

  // THE ANSWER. The container is cut, and the worker starts ON it - there is no row to restart, so the answer
  // itself is what starts the line. Before this, the cut stood with no job and the debt stayed parked for ever.
  const { resumed } = await answerCard(p, card.id, "once");
  assert.equal(resumed.made.ok, true, "the container was cut");
  assert.equal(existsSync(want), true, "the container's tree exists");
  assert.equal(resumed.started.ok, true, `the worker started with no row to restart: ${resumed.started.error || ""}`);
  assert.equal(resumed.ok, true, "so the card reads as answered, not as a cut that started nothing");
  const job = p.jobs.get(resumed.started.job);
  assert.ok(job, "the run is in the store");
  assert.equal(path.resolve(job.cwd), path.resolve(want), "the worker works ON the container the debt named");
  assert.equal(execFileSync("git", ["-C", job.cwd, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim(), card.branch, "and the tree stands on the branch the question named");

  // THE DEBT now names the run and the same tree: no successful cut is left treeless or jobless.
  const after = p.assistant.spawnIntents.find((x) => x.turnId === "turn-from-start");
  assert.equal(after.outcome, "job", "the debt is settled against the run");
  assert.equal(after.jobThread, job.thread);
  assert.equal(slash(after.tree), slash(want));
  assert.equal(after.branch, card.branch);
});

// ---- 3: a FROM debt that names no tree is HELD, never settled as landed ----------------------------------
test("a FROM debt naming no tree is held by the replay, not settled as landed", async (t) => {
  const p = panel(t);
  const at = Date.now() - 10 * 60_000;
  p.assistant.spawnIntents = [
    { id: "from0001", turnId: "turn-from-bare", thread: "panel-assistant", at, target: "demo", existing: false, from: "origin/main", prompt: "a FROM line whose cut has not resolved a tree", outcome: "lost", tree: null, branch: null, reportedAt: null },
  ];

  const out = await p.assistant.skipLandedReplays({ force: true });
  assert.equal(out.length, 0, "nothing was settled");
  assert.equal(p.assistant.spawnIntents[0].outcome, "lost", "the debt stays owed");
  assert.equal(p.assistant.spawnIntents[0].landedWhy ?? null, null, "and is never given a landing reason");
  const line = p.assistant.journal.find((j) => j.kind === "replay-unresolved");
  assert.ok(line, `the hold is said once: ${JSON.stringify(p.assistant.journal.map((x) => x.kind))}`);
  assert.match(String(line.text), /names no tree at all/, "the reason is the honest one");
  assert.match(p.assistant.digest(), /a FROM line whose cut has not resolved a tree/, "the digest still advertises it as owed");
});

// ---- 4: a FROM debt that DOES name its tree is judged against it ------------------------------------------
test("a FROM debt naming its tree is judged against that tree, and a tree with work main lacks stays owed", async (t) => {
  const p = panel(t);
  const live = containerPath(p.dir, "feature-live");
  p.repo.git("worktree", "add", "-q", live, "feature/live");
  p.assistant.spawnIntents = [
    { id: "from0002", turnId: "turn-from-tree", thread: "panel-assistant", at: Date.now() - 10 * 60_000, target: "demo", existing: false, from: "feature/live", prompt: "a FROM line whose tree is really there", outcome: "lost", tree: live, branch: "feature/live", reportedAt: null },
  ];

  const out = await p.assistant.skipLandedReplays({ force: true });
  assert.equal(out.length, 0, "the work main does not hold is not a landing");
  assert.equal(p.assistant.spawnIntents[0].outcome, "lost");
  const line = p.assistant.journal.find((j) => j.kind === "replay-unresolved");
  assert.equal(line ?? null, null, "the tree resolved, so the debt is not held for naming none");
  assert.doesNotMatch(String(p.assistant.journal.find((j) => j.kind === "replay-skipped")?.text || ""), /names no tree at all/);
  assert.match(p.assistant.digest(), /a FROM line whose tree is really there/, "it stays on the digest as owed");
});
