// One job, one tree: the ROW or the PHRASE, never words shared between two briefs.
//
// A SPAWN names a job, not a directory. The rule this file pins was measured on 2026-11-30: three `SPAWN AS`
// lines were placed in OTHER rows' trees because the briefs shared the words admin, agent, card, detail, fix and
// json, while the spelled phrase never cut a tree. Row 828's worker edited row 797's branch twice and row 818's
// landed branch once. A shared word is not a key; a row and a phrase are.
//
// The pure half drives `reuseDecision` with no git at all: three overlapping briefs, a re-issued row, a phrase
// that names a tree, a phrase that names nothing, a landed tree, a held tree and an unfit tree. The integration
// half drives the REAL spawner (lib/features/spawn.js `assistantSpawnRun` -> lib/jobs.js `create` -> a real
// `git worktree add`) through the two placements that matter:
//
//   1. a queue row re-issued runs in the tree the ROW itself records, even when another tree's words overlap it;
//   2. a `SPAWN AS <phrase>` whose tree is only in the job store (the scan has not seen it yet) reuses that tree.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { createSpawn } from "../lib/features/spawn.js";
import { taskTitle, treeSlug } from "../lib/tree-slug.js";
import { phraseTreeName, reuseDecision, reuseKeyPaths, REUSE_RULES } from "../lib/spawn-reuse.js";
import { addTask, writeQueueFile } from "../lib/assistant/queue.js";

const slash = (p) => String(p).replace(/\\/g, "/");

// ---- the pure half: a project, three trees and job summaries --------------------------------------------
const PROJECT = { name: "demo", path: "/repos/demo", mainBranch: "main" };
const treeRow = (name, tag, extra = {}) => ({
  path: `/repos/demo/.worktrees/${name}-${tag}`,
  branch: `wtgui/${name}-${tag}`,
  verdict: "UNMERGED (2 commits)",
  ahead: 2,
  dirty: 0,
  untracked: 0,
  project: "demo",
  ...extra,
});
const jobIn = (tree, extra = {}) => ({
  id: `job-${String(tree.path).split("/").pop()}`,
  status: "done",
  cwd: tree.path,
  worktreePath: tree.path,
  branch: tree.branch,
  prompt: "work already done in this tree",
  ...extra,
});

// The three briefs from the measured defect: every pair shares the ordinary English a matcher used to call a task.
const GENERIC = ["admin", "agent", "card", "detail", "fix", "json"];
const BRIEFS = [
  "Fix the admin agent card detail json in the panel",
  "The agent card detail fix for json admin",
  "Admin detail json: fix the agent card",
];
const THREE = [
  treeRow("fix-admin-agent-card", "aaa111"),
  treeRow("fix-agent-card-detail", "bbb222"),
  treeRow("json-admin-detail-fix", "ccc333"),
];

// ---------------------------------------------------------------------------------------------
// 1. three briefs that share generic words reuse nothing
// ---------------------------------------------------------------------------------------------
test("three briefs that share generic words reuse nothing, because neither a row nor a phrase names a tree", () => {
  const jobs = THREE.map((tree) => jobIn(tree, { prompt: `fix the admin agent card detail json in ${tree.branch}` }));
  for (const brief of BRIEFS) {
    const decision = reuseDecision({ task: brief, rows: THREE, jobs, project: PROJECT, mainBranch: "main" });
    assert.equal(decision.reuse, null, `no tree may be reused for: ${brief}`);
    assert.equal(decision.refusal, null, "and nothing is refused: the cut is free to make a fresh tree");
    assert.equal(decision.note, "", "and the card says nothing about a reuse that did not happen");
  }
  assert.deepEqual(reuseKeyPaths({ rows: THREE, jobs, project: PROJECT }), [], "no key, no tree measured");
});

// ---------------------------------------------------------------------------------------------
// 2. the same row re-issued reuses its own tree, not the tree whose words overlap
// ---------------------------------------------------------------------------------------------
test("the same row re-issued reuses the tree the row records, never a tree whose words overlap", () => {
  const mine = treeRow("row828OnMain", "78d7f9");
  const other = THREE[1];
  const rows = [other, mine];
  const jobs = [jobIn(other, { prompt: "fix the admin agent card detail json" })];

  const decision = reuseDecision({ task: BRIEFS[0], row: { id: 828, worktree: mine.path }, rows, jobs, project: PROJECT, mainBranch: "main" });
  assert.equal(decision.rule, REUSE_RULES.ROW);
  assert.equal(decision.reuse?.path, mine.path, "the row's own tree, not the overlapping one");
  assert.equal(decision.reuse?.branch, mine.branch);
  assert.match(decision.note, /reused the tree row #828 already had/);
  assert.match(decision.note, /a second tree was not cut/);

  // The phrase is a FALLBACK, not an override: a spelled phrase names no tree here, and the row's tree still wins.
  const withPhrase = reuseDecision({ task: BRIEFS[0], phrase: "spawnPhraseCut", row: { id: 828, worktree: mine.path }, rows, jobs, project: PROJECT, mainBranch: "main" });
  assert.equal(withPhrase.reuse?.path, mine.path);
  assert.equal(withPhrase.rule, REUSE_RULES.ROW);
});

// ---------------------------------------------------------------------------------------------
// 3. the phrase names one exact directory; names none means a fresh cut
// ---------------------------------------------------------------------------------------------
test("a phrase reuses the exact directory it names, and a phrase that names no tree is a fresh cut", () => {
  const mine = treeRow("spawnPhraseCut", "983d11");
  const rows = [mine];
  assert.match("spawnPhraseCut-983d11", phraseTreeName("spawnPhraseCut"));
  assert.equal(phraseTreeName("spawn phrase"), null, "a phrase is one camelCase token");

  const reuse = reuseDecision({ phrase: "spawnPhraseCut", rows, project: PROJECT, mainBranch: "main" });
  assert.equal(reuse.rule, REUSE_RULES.PHRASE);
  assert.equal(reuse.reuse?.path, mine.path);
  assert.match(reuse.note, /reused the tree the phrase `spawnPhraseCut` already names/);

  const fresh = reuseDecision({ phrase: "spawnPhraseCut", rows: [treeRow("anotherTask", "abc999")], project: PROJECT, mainBranch: "main" });
  assert.equal(fresh.reuse, null);
  assert.equal(fresh.refusal, null);
  assert.equal(fresh.note, "", "a phrase that names no tree cuts one, and says nothing");
});

// ---------------------------------------------------------------------------------------------
// 4. a key that names a landed tree is refused BY NAME, and the sentence says which rule
// ---------------------------------------------------------------------------------------------
test("a phrase that names a landed tree is refused by the PHRASE rule", () => {
  const landed = treeRow("spawnPhraseCut", "983d11", { verdict: "MERGED (3 commits)", ahead: 0 });
  const decision = reuseDecision({ phrase: "spawnPhraseCut", rows: [landed], project: PROJECT, mainBranch: "main" });
  assert.equal(decision.reuse, null);
  assert.equal(decision.refusal?.rule, REUSE_RULES.PHRASE);
  assert.equal(decision.refusal?.code, "reuse_phrase_landed");
  assert.match(decision.refusal.reason, /PHRASE rule refused/);
  assert.match(decision.refusal.reason, /has landed/);
  assert.match(decision.refusal.remedy, /one phrase names one tree/);
});

test("a row whose own tree has landed is refused by the ROW rule", () => {
  const landed = treeRow("row828OnMain", "78d7f9", { verdict: "MERGED (1 commit)", ahead: 0 });
  const decision = reuseDecision({ row: { id: 828, worktree: landed.path }, rows: [landed], project: PROJECT, mainBranch: "main" });
  assert.equal(decision.reuse, null);
  assert.equal(decision.refusal?.rule, REUSE_RULES.ROW);
  assert.equal(decision.refusal?.code, "reuse_row_landed");
  assert.match(decision.refusal.reason, /ROW rule refused/);
  assert.match(decision.refusal.remedy, /close or requeue the row/);
});

// ---------------------------------------------------------------------------------------------
// 5. a tree that cannot take a worker is a refusal, not a silent second tree
// ---------------------------------------------------------------------------------------------
test("a live run in the row's tree is refused by the ROW rule, naming the holder", () => {
  const mine = treeRow("row828OnMain", "78d7f9");
  const jobs = [jobIn(mine, { id: "job-5962", status: "running", thread: "thread-abc" })];
  const decision = reuseDecision({ row: { id: 828, worktree: mine.path }, rows: [mine], jobs, project: PROJECT, mainBranch: "main" });
  assert.equal(decision.reuse, null);
  assert.equal(decision.refusal?.code, "reuse_row_held");
  assert.match(decision.refusal.reason, /ROW rule refused/);
  assert.match(decision.refusal.reason, /job-5962 on thread thread-abc/);
  assert.match(decision.refusal.remedy, /wait for/);
});

test("a tree the fitness gate refuses is a refusal by the key that named it, not a fresh cut", () => {
  const mine = treeRow("spawnPhraseCut", "983d11");
  const decision = reuseDecision({
    phrase: "spawnPhraseCut",
    rows: [mine],
    project: PROJECT,
    mainBranch: "main",
    unfit: () => "3 uncommitted files",
  });
  assert.equal(decision.reuse, null);
  assert.equal(decision.refusal?.rule, REUSE_RULES.PHRASE);
  assert.equal(decision.refusal?.code, "reuse_phrase_unfit");
  assert.match(decision.refusal.reason, /PHRASE rule refused/);
  assert.match(decision.refusal.reason, /3 uncommitted files/);
  assert.match(decision.refusal.remedy, /commit or discard/);
});

// ---------------------------------------------------------------------------------------------
// 6. the store's own record of the phrase's tree is enough (the scan has not seen it yet)
// ---------------------------------------------------------------------------------------------
test("the store record of a phrase's tree is enough to reuse it before the board has a row", () => {
  const justCut = { path: "/repos/demo/.worktrees/spawnPhraseCut-abc123", branch: "wtgui/spawnPhraseCut-abc123" };
  const jobs = [jobIn(justCut, { id: "job-1", status: "done" })];
  const decision = reuseDecision({ phrase: "spawnPhraseCut", rows: [], jobs, project: PROJECT, mainBranch: "main" });
  assert.equal(decision.rule, REUSE_RULES.PHRASE);
  assert.equal(decision.reuse?.path, justCut.path);
  assert.deepEqual(reuseKeyPaths({ phrase: "spawnPhraseCut", rows: [], jobs }), [justCut.path]);
});

test("a row whose recorded tree is gone falls through to the phrase instead of blocking the cut", () => {
  const mine = treeRow("spawnPhraseCut", "983d11");
  const decision = reuseDecision({
    phrase: "spawnPhraseCut",
    row: { id: 830, worktree: "/repos/demo/.worktrees/removed-old-abcdef" },
    rows: [mine],
    project: PROJECT,
    mainBranch: "main",
  });
  assert.equal(decision.reuse?.path, mine.path, "the phrase's tree still places the work");
  assert.equal(decision.rule, REUSE_RULES.PHRASE);
  assert.match(decision.note, /no longer on the board or in the job store/);
});

// ---- the integration half: the REAL spawner ----------------------------------------------------------------
async function stubGateway() {
  const posts = [];
  const server = createServer((req, res) => {
    const url = String(req.url || "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") : {};
      const json = (code, out) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(out));
      if (req.method === "GET" && url === "/v1/capabilities") {
        return json(200, { version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } });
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
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: "running", output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    posts,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections?.();
        server.close(done);
      }),
  };
}

function repo(dir) {
  const tree = slash(path.join(dir, "demo"));
  mkdirSync(tree, { recursive: true });
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  const git = (...args) =>
    execFileSync("git", ["-C", tree, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(tree, "README.md"), "seed\n");
  git("add", "-A");
  git("commit", "-q", "-m", "seed");
  return { tree, git };
}

// A tree cut by hand, exactly as the panel cuts one: `<repo>/.worktrees/<slug>-<tag>` on `wtgui/<slug>-<tag>`,
// with one commit of its own that main does not have. The row is what the scanner would have written for it.
function cutTree(r, name, tag) {
  const dir = slash(path.join(r.tree, ".worktrees", `${name}-${tag}`));
  const branch = `wtgui/${name}-${tag}`;
  r.git("worktree", "add", "-q", "-b", branch, dir);
  writeFileSync(path.join(dir, "work.txt"), "work\n");
  r.git("-C", dir, "add", "-A");
  r.git("-C", dir, "commit", "-q", "-m", "the work");
  return {
    dir,
    branch,
    row: { path: dir, branch, verdict: "UNMERGED (1 commit)", ahead: 1, dirty: 0, untracked: 0, live: false, project: "demo" },
  };
}

async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-reuse-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = { name: "demo", path: r.tree, mainBranch: "main", remote: null };
  const rows = [];
  const config = { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: gw.url, key: "stub" }, defaultCwd: dir };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const spawn = createSpawn({ getConfig: () => config, getProjects: () => [project], jobs, getRows: () => rows });
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "assistant.json") },
    jobs,
    getProjects: () => [project],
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

  const record = (job) => jobs.jobs.get(job.id);
  // End a run in the store without pretending the gateway did: the gateway is a stub, and what the matcher reads is
  // the panel's own record. Its timers are cleared so a poll cannot put the card back to running.
  const settle = (job) => {
    const rec = record(job);
    if (!rec) return rec;
    for (const timer of [rec.timer, rec.poller, rec.textTimer, rec.statsTimer]) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    rec.status = "done";
    return rec;
  };
  const trees = () => readdirSync(path.join(r.tree, ".worktrees")).sort();
  const cardText = (job) => (record(job)?.lines || []).map((l) => String(l.text || "")).join("\n");
  return { dir, gw, r, project, rows, jobs, assistant, record, settle, trees, cardText };
}

// ---------------------------------------------------------------------------------------------
// 7. a re-issued queue row runs in the tree the row itself records
// ---------------------------------------------------------------------------------------------
test("a spawn for a re-issued row runs in the tree the row records, not in a tree its brief overlaps", async (t) => {
  const p = await panel(t);
  const mine = cutTree(p.r, "row828OnMain", "78d7f9");
  const other = cutTree(p.r, "fix-agent-card-detail", "bbb222");
  p.rows.push(mine.row, other.row);
  // The other tree is what the OLD matcher would have picked: its name is the brief's own words. It stays untouched,
  // and nothing in the brief may pull the worker into it.
  const rec = p.assistant.assistantRecord("assistant-1");
  assert.ok(rec, "the primary assistant record");
  const file = p.assistant.queuePathOf(rec);
  const added = addTask([], { title: "Unattached agents card re-expands on a hard refresh", worktree: mine.dir, project: "demo" }, { nextId: 828 });
  writeQueueFile(file, added.tasks, added.nextId);

  const job = await p.assistant.startSpawn({ taskId: 828, project: "demo", prompt: "Fix the admin agent card detail json in the panel" }, { source: "assistant" });
  const made = p.record(job);

  assert.equal(made.existing, true, "the run attached to a tree rather than cutting one");
  assert.equal(slash(made.cwd), mine.dir, "the tree the ROW records");
  assert.equal(slash(made.ownerPath), mine.dir);
  assert.equal(p.trees().length, 2, "no second tree was cut");
  assert.equal(slash(p.gw.posts.at(-1).cwd), mine.dir, "the worker was posted into that tree");
  assert.match(p.cardText(job), /reused the tree row #828 already had/);
  assert.ok(p.cardText(job).includes(mine.dir), "and the card names it");
  assert.equal(made.origin.reused?.path, mine.dir);
  assert.equal(made.origin.reused?.rule, "row");
});

// ---------------------------------------------------------------------------------------------
// 8. a phrase whose tree is only in the store reuses it (no board row yet)
// ---------------------------------------------------------------------------------------------
test("a SPAWN AS phrase reuses the tree the store shows under its own name, before the scan sees it", async (t) => {
  const p = await panel(t);
  const first = await p.assistant.startSpawn({ project: "demo", prompt: "Cut the phrase tree", phrase: "spawnPhraseCut" }, { source: "assistant" });
  const cut = p.record(first);
  const tree = slash(cut.worktreePath);
  assert.match(path.basename(tree), /^spawnPhraseCut-[0-9a-f]{6}$/, "the first cut is named by the phrase");

  // The run is over; the store still shows the tree, and the board has no row for it yet.
  p.settle(first);
  assert.equal(p.rows.length, 0, "no scanned row names the tree");

  const second = await p.assistant.startSpawn({ project: "demo", prompt: "The same phrase, a second dispatch", phrase: "spawnPhraseCut" }, { source: "assistant" });
  const made = p.record(second);

  assert.equal(made.existing, true, "the phrase's own tree was reused");
  assert.equal(slash(made.cwd), tree);
  assert.equal(p.trees().length, 1, "no second tree was cut");
  assert.match(p.cardText(second), /reused the tree the phrase `spawnPhraseCut` already names/);
  assert.ok(p.cardText(second).includes(tree));
  assert.equal(made.origin.reused?.path, tree);
  assert.equal(made.origin.reused?.rule, "phrase");
});

// ---------------------------------------------------------------------------------------------
// 9. a phrase that names nothing cuts one, under the phrase
// ---------------------------------------------------------------------------------------------
test("a SPAWN AS phrase that names no tree cuts one, named by the phrase", async (t) => {
  const p = await panel(t);
  const job = await p.assistant.startSpawn({ project: "demo", prompt: "A brand new phrase", phrase: "spawnPhraseCut" }, { source: "assistant" });
  const rec = p.record(job);
  assert.equal(rec.existing, false);
  assert.match(path.basename(slash(rec.worktreePath)), /^spawnPhraseCut-[0-9a-f]{6}$/);
  assert.equal(p.trees().length, 1);
  assert.doesNotMatch(p.cardText(job), /reused the tree/, "nothing was reused");
});

// ---------------------------------------------------------------------------------------------
// 10. a fresh tree is named after the task's title, in whole words
// ---------------------------------------------------------------------------------------------
test("a tree cut from a task title is named in whole, readable words", async (t) => {
  const p = await panel(t);
  const a = await p.jobs.makeWorktree(p.r.tree, "Convert built-in ladder pipelines to PDL. Then convert the rest of the ladders.");
  const b = await p.jobs.makeWorktree(p.r.tree, "Convert all seven built-in ladder pipelines to PDL");
  const dirOf = (made) => path.basename(made.path).replace(/-[0-9a-f]{6}$/, "");

  assert.equal(dirOf(a), "convert-built-in-ladder-pipelines-to-pdl", "the cut name is the task's title, to the end of the first sentence");
  assert.equal(dirOf(b), "convert-all-seven-built-in-ladder", "the longer title is cut between words, at the budget");
  assert.notEqual(dirOf(a), dirOf(b), "two tasks for one job cannot read as one truncated name");

  // The old rule cut inside a word, which is what made two names unjoinable: no fragment of a word may survive.
  const WHOLE = new Set(["convert", "built", "in", "ladder", "pipelines", "to", "pdl", "all", "seven"]);
  for (const name of [dirOf(a), dirOf(b)]) {
    for (const word of name.split("-")) assert.ok(WHOLE.has(word), `whole word in ${name}: ${word}`);
    assert.ok(name.length <= 40, `the name stays inside the budget: ${name}`);
  }

  const made = await p.jobs.makeWorktree(p.r.tree, "the rendered stage prompt, which is boilerplate", { title: "Port the flavour roster" });
  assert.equal(path.basename(made.path).replace(/-[0-9a-f]{6}$/, ""), "port-the-flavour-roster");
  assert.equal(made.branch, `wtgui/${path.basename(made.path)}`);
});

test("the title is the prompt's first sentence, and a dotted token is never split", () => {
  assert.equal(taskTitle("Convert the ladder. Then do the rest."), "Convert the ladder");
  assert.equal(taskTitle("LANDING: cut the tree\n\nmore words"), "LANDING: cut the tree");
  assert.equal(taskTitle("Fix lib/jobs.js: the cut"), "Fix lib/jobs.js: the cut", "a dotted file name is not a sentence end");
  assert.equal(taskTitle("  ## Fix the cut  "), "Fix the cut");
  assert.equal(treeSlug("Convert built-in ladder pipelines to PDL"), "convert-built-in-ladder-pipelines-to-pdl");
  assert.equal(treeSlug(""), "agent");
});
