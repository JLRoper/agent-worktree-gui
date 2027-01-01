// THE PRE-FLIGHT ANSWERS EVERY REASON THE CUT REFUSES FOR (queue row 1764).
//
// MEASURED 2026-12-31. `GET /api/assistant/spawn-check?task=1726&assistantId=assistant-2` answered `ok: true` with no
// reason, and the SPAWN line it was asked about was refused at the CUT a minute later:
//
//   the feature's turnover branch `20261231_1114_KEY-741984_aiProviderSharedDb` has already landed on origin/main
//   - a landed branch is not a container, so a KIND turnover cut cannot stand on it
//
// Two runs died on it, eleven and seventeen seconds apart, each with no tree, no commits and no final message. The
// check was not wrong about what it asked; it asked the row, the lane and the tree, and never asked the CONTAINER, the
// CAP or the STANDING TREE'S KIND. A check that answers ok for a line the cut refuses is worse than no check: the
// author writes a line the panel has already decided not to cut.
//
// WHAT THIS FILE PINS, one test per state, each answered by the check and by the cut with the SAME sentence:
//
//   1. a landed turnover branch - the check refuses a `turnover` row without being told the kind, and
//      `jobs.makeWorktree` throws exactly the check's reason and remedy;
//   2. an assistant at its live-tree cap - the check asks the cut's own cap method and the cut's own refusal comes
//      back from `cutObstacleCheck`, byte for byte;
//   3. a row already carrying a live run - the check's sentence IS `spawnTaskRefusal`'s, the body `cutForRow` refuses
//      with;
//   4. a row whose kind disagrees with its tree's recorded kind - the check reads the tree's own book, and the REAL
//      spawner (lib/features/spawn.js) throws the same sentence for the SPAWN IN.
//
// The store is a fixture throughout: a real git repository, a real `Jobs`, a real `Assistant`, and the panel's own
// route handler. No live queue, no live job store and no gateway is read (the one gateway in the file is the stub that
// answers the spawner's capability probe, and it is never asked to start a run).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { SPAWN_CHECK_PATH, createSpawnCheckRoutes } from "../routes/assistant-spawn-check.js";
import { createSpawn } from "../lib/features/spawn.js";
import { planTurnoverCut } from "../lib/project-turnover.js";
import { TREE_CAP_PER_ASSISTANT } from "../lib/spawn-check.js";
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";

const EMAIL = ["parity", "example.invalid"].join(String.fromCharCode(64));
const slash = (p) => String(p).replace(/\\/g, "/");

// A real repository on main, with one commit: the container question is git's (`merge-base`, `rev-list`, `reflog`), so
// a string fixture could not answer it and a landed branch is a fact about commits rather than about a name.
function repo(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-spawn-check-parity-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Parity Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Parity Fixture");
  git("config", "user.email", EMAIL);
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "seed.txt"), "the base's own work\n");
  git("add", "-A");
  git("commit", "-qm", "the base's own work");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return { dir: slash(dir), git };
}

// One project, one Assistant, one route - the composition the panel itself builds, with the fixture's own store.
function board(t, { dir, project: extra = {} } = {}) {
  const project = { name: "demo", path: dir, mainBranch: "main", ...extra };
  const config = {
    jobsFile: path.join(dir, "logs", "jobs.json"),
    branchParentsFile: path.join(dir, "logs", "branch-parents.json"),
    assistantFile: path.join(dir, "logs", "assistant.json"),
    defaultCwd: dir,
  };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  // The cut's own plan for a feature's container, wired the way server.js wires it (a lookup by project NAME, so the
  // project's turnover list is read on every call and the check cannot answer from a captured copy).
  jobs.turnoverCutFor = (name, key = "", opts = {}) => planTurnoverCut({ project: project.name === name ? project : null, key, name: opts?.name || "", landing: false });
  // …AND THE RECORD A NAME STANDS FOR (queue row 1794), the second injection server.js makes. The cut reaches the
  // project by NAME and the check by RECORD, so without this the two would word the record half of the refusal from
  // different sources - the drift that run is about.
  jobs.projectRecordFor = (name) => (project.name === name ? project : null);
  const rows = [];
  const assistant = new Assistant({
    config,
    jobs,
    getProjects: () => [project],
    getRows: () => rows,
    getChildren: () => ({}),
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
  });
  const ask = async ({ task = "", tree = "", project: asked = "demo", assistantId = "", kind = "", token = "tok-parity" } = {}) => {
    const out = { status: null, body: null };
    const handler = createSpawnCheckRoutes({
      assistant,
      getProjects: () => [project],
      config: { token: "tok-parity" },
      sendJson: (res, status, body) => {
        out.status = status;
        out.body = body;
      },
      authorised: (req, t) => req.headers["x-panel-token"] === t,
    });
    const query = new URLSearchParams();
    if (task) query.set("task", String(task));
    if (tree) query.set("tree", tree);
    if (asked) query.set("project", asked);
    if (assistantId) query.set("assistantId", assistantId);
    if (kind) query.set("kind", kind);
    const url = new URL(`http://localhost${SPAWN_CHECK_PATH}${query.toString() ? `?${query}` : ""}`);
    await handler({ method: "GET", headers: { "x-panel-token": token } }, {}, SPAWN_CHECK_PATH, url);
    return out;
  };
  return { project, jobs, assistant, rows, ask };
}

// The row as the cut reads it: the queued record, never the query's echo of it.
const rowOf = (b, id) => readQueueFile(b.assistant.queuePathOf(b.assistant.assistantRecord("assistant-1"))).tasks.find((r) => Number(r.id) === Number(id)) || null;

// A stub gateway: the real spawner probes capabilities before it touches a tree. No run is ever posted here - every
// line below is refused before that point.
async function stubGateway() {
  const posts = [];
  const server = createServer((req, res) => {
    const url = String(req.url || "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const json = (code, out) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(out));
      if (req.method === "GET" && url === "/v1/capabilities") {
        return json(200, { version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true } });
      }
      if (req.method === "POST" && url === "/v1/runs") {
        posts.push(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
        return json(200, { run_id: `run_${posts.length}`, session_id: "" });
      }
      if (req.method === "GET") return json(200, { status: "running", output: "" });
      return json(200, {});
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return { url: `http://127.0.0.1:${server.address().port}`, posts, close: () => new Promise((done) => (server.closeAllConnections?.(), server.close(done))) };
}

// ---------------------------------------------------------------------------------------------
// 1. a landed turnover branch: the container a KIND turnover cut would stand on
// ---------------------------------------------------------------------------------------------
test("1. a landed turnover branch is refused before the line, in the cut's own words", async (t) => {
  const r = repo(t);
  // The feature's branch, a commit of its own, merged to main, and main then moved PAST it: the exact shape
  // `turnoverLanded` calls dead, and the shape the measured line met.
  const landed = "20261231_1114_KEY-741984_aiProviderSharedDb";
  r.git("checkout", "-q", "-b", landed);
  writeFileSync(path.join(r.dir, "docs", "landed.txt"), "the feature's landed work\n");
  r.git("add", "-A");
  r.git("commit", "-qm", "the feature's landed work");
  r.git("checkout", "-q", "main");
  r.git("merge", "-q", "--no-ff", "-m", "merge the feature", landed);
  writeFileSync(path.join(r.dir, "docs", "after.txt"), "main moved on\n");
  r.git("add", "-A");
  r.git("commit", "-qm", "main moved on");

  const b = board(t, { dir: r.dir, project: { turnoverBranches: [], turnoverPolicy: "free" } });
  // A row FILED AS TURNOVER: that is the word the cut holds a line to, so the check answers the container cut for it
  // without being told the kind - which is the query the defect measured (task and assistantId, nothing else).
  const row = b.assistant.queueMutate("assistant-1", "add", { title: "carry the feature", kind: "turnover" }).task;
  const key = `task assistant-1#${row.id}`;
  b.project.turnoverBranches = [{ branch: landed, key }];

  const out = await b.ask({ task: row.id, assistantId: "assistant-1" });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, false, "the check refuses a container that has already landed");
  assert.equal(out.body.checks[0].code, "turnover-landed", "and names the reason the cut names");
  assert.match(out.body.reason, new RegExp(landed), "the landed branch is named");
  assert.match(out.body.reason, /has already landed on/);
  assert.match(out.body.reason, /a landed branch is not a container/);
  assert.match(out.body.remedy, /new task id/, "and the remedy is the one that ends it");

  // THE CUT, on the same state: the same measurement and the same sentence, compared byte for byte.
  await assert.rejects(
    () =>
      b.jobs.makeWorktree(r.dir, "land the feature", {
        project: "demo",
        title: "land the feature",
        turnoverKey: key,
        statedKind: "turnover",
        mainBranch: "main",
      }),
    (e) => {
      assert.equal(e.code, "turnover-landed", `the cut is a policy refusal: ${e.code}`);
      assert.equal(e.message, `${out.body.reason}. ${out.body.remedy}.`, "the check's reason and remedy ARE the cut's sentence");
      return true;
    },
  );
});

// ---------------------------------------------------------------------------------------------
// 2. an assistant at its live-tree cap
// ---------------------------------------------------------------------------------------------
test("2. an assistant at its live-tree cap is refused before the line, with the cap's own counts", async (t) => {
  const r = repo(t);
  const b = board(t, { dir: r.dir });
  const row = b.assistant.queueMutate("assistant-1", "add", { title: "carry the next change" }).task;
  // The trees this assistant already holds: one live run each, in its own tree, as the store records them.
  for (let i = 1; i <= TREE_CAP_PER_ASSISTANT; i += 1) {
    b.jobs.jobs.set(`job-cap-${i}`, {
      id: `job-cap-${i}`,
      thread: `thread-cap-${i}`,
      runId: `run-cap-${i}`,
      status: "running",
      worktreePath: slash(path.join(r.dir, ".worktrees", `cap-${i}`)),
      assistantId: "assistant-1",
      prompt: "a live run holding a tree",
      lines: [],
      origin: { kind: "assistant-spawn" },
    });
  }
  const out = await b.ask({ task: row.id, assistantId: "assistant-1" });
  assert.equal(out.body.ok, false, "the cap the cut applies is the cap the check answers");
  assert.equal(out.body.checks[0].code, "tree_cap_assistant");
  assert.match(out.body.reason, new RegExp(`the cap is ${TREE_CAP_PER_ASSISTANT} live trees per assistant`));
  assert.match(out.body.remedy, /land or settle one of those trees first/);

  // THE CUT'S OWN STEP 3 - the method `cutForRow` refuses on - answered from the same rows and the same store.
  const atCut = await b.assistant.cutObstacleCheck({ taskRow: rowOf(b, row.id), taskId: row.id, project: "demo", assistantId: "assistant-1" });
  assert.ok(atCut, "the cut refuses this line too");
  assert.equal(atCut.code, out.body.checks[0].code);
  assert.equal(out.body.reason, atCut.reason, "one sentence, both doors");
  assert.equal(out.body.remedy, atCut.remedy);
});

// ---------------------------------------------------------------------------------------------
// 3. a row already carrying a live run
// ---------------------------------------------------------------------------------------------
test("3. a row whose run is still live is refused before the line, in `spawnTaskRefusal`'s own sentence", async (t) => {
  const r = repo(t);
  const b = board(t, { dir: r.dir });
  const row = b.assistant.queueMutate("assistant-1", "add", { title: "carry the docs", thread: "thread-live" }).task;
  b.jobs.jobs.set("job-live-row", {
    id: "job-live-row",
    thread: "thread-live",
    runId: "run-live-row",
    status: "running",
    cwd: slash(r.dir),
    // THE LINKAGE THE CUT WRITES: the job names the row it was cut for, so the row reads live even though its stored
    // thread never learned about the run.
    queueRow: row.id,
    assistantId: "assistant-1",
    prompt: "a live run on this row",
    lines: [],
    origin: { kind: "assistant-spawn" },
  });

  const out = await b.ask({ task: row.id, assistantId: "assistant-1" });
  assert.equal(out.body.ok, false, "a row with a live run is refused before the line");
  assert.equal(out.body.checks[0].check, "row");
  assert.equal(out.body.checks[0].code, "task-live");

  // THE CUT: `spawnTaskRefusal` is the body `cutForRow` throws, so the two sentences are one string.
  const atCut = b.assistant.spawnTaskRefusal("assistant-1", row.id);
  assert.ok(atCut, "the cut refuses the same id");
  assert.equal(`${out.body.reason}. ${out.body.remedy}.`, atCut);
});

// ---------------------------------------------------------------------------------------------
// 4. a standing tree whose recorded kind disagrees with the line
// ---------------------------------------------------------------------------------------------
test("4. a row whose tree carries another kind is refused by the check and by the real spawner alike", async (t) => {
  const r = repo(t);
  const gw = await stubGateway();
  t.after(() => gw.close());
  const b = board(t, { dir: r.dir });
  const tree = slash(path.join(r.dir, ".worktrees", "typed-tree"));
  r.git("worktree", "add", "-q", "-b", "wtgui/typed-tree", tree, "main");
  // THE TREE'S OWN BOOK, written the way the cut writes it: a container is recorded `turnover`.
  await b.jobs.rememberParent(tree, "wtgui/typed-tree", "main", { kind: "turnover", statedKind: "turnover", container: true, by: "the panel (a fixture's container cut)" });
  const row = b.assistant.queueMutate("assistant-1", "add", { title: "work in the typed tree" }).task;

  const out = await b.ask({ task: row.id, tree, kind: "implementation", assistantId: "assistant-1" });
  assert.equal(out.body.ok, false, "a KIND the standing tree was not cut with is refused before the line");
  assert.equal(out.body.checks[0].code, "kind-tree");
  assert.match(out.body.reason, /recorded as a turnover tree/);
  assert.match(out.body.reason, /the SPAWN says `KIND implementation`/);
  assert.match(out.body.remedy, /Change the line to `KIND turnover`/);

  // THE CUT: the REAL spawner (lib/features/spawn.js), on the same tree. It is refused before a run is posted.
  const spawn = createSpawn({ getConfig: () => ({ apiServer: { url: gw.url }, jobsFile: path.join(r.dir, "logs", "jobs.json") }), getProjects: () => [b.project], jobs: b.jobs, getRows: () => [] });
  await assert.rejects(
    () => spawn.assistantSpawnRun({ existing: true, target: tree, kind: "implementation", prompt: "read the tree first", thread: "thread-kind", project: "demo" }),
    (e) => {
      assert.equal(e.code, "kind-tree", `the cut is a policy refusal: ${e.code}`);
      assert.equal(e.message, `${out.body.reason}. ${out.body.remedy}.`, "the check's reason and remedy ARE the cut's sentence");
      return true;
    },
  );
  assert.equal(gw.posts.length, 0, "and no run was posted");
});
