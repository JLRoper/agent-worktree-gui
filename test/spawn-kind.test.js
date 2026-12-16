// A SPAWN-cut tree records WHAT KIND OF TREE IT IS, at the cut, in the one book the panel and the push rule read.
//
// The manual cut (`POST /api/worktree/child`) writes the record through `jobs.rememberParent`, and until this file the
// assistant's SPAWN path wrote a record only when the cut happened to be `plain`: a `SPAWN FROM <ref>` cut is PINNED, so
// `planCut` was never asked and the record carried no kind at all. Measured on this board at 08:47: the three live
// SPAWN-made trees were in branch-parents.json with `kind` absent, the Kind column read "-" for them, and the push rule
// read the same book, so nothing gated a push from them.
//
// What is pinned here:
//
//   1. a SPAWN-cut tree has a record, whatever cut made it - pinned (`SPAWN FROM`) included;
//   2. the kind reads what the ROW said: a row that states `research` records `research` as its stated kind, and a row
//      that states nothing records `statedKind: null` and leaves the word to the cut's own derivation (never a default
//      invented here, which would read as truth);
//   3. the parent is the branch the tree was cut from, `SPAWN FROM <ref>` included, so the lift route can find it;
//   4. the record carries what the manual cut carries: the kind, which half of it was stated, `localOnly`, and who
//      asked for the cut;
//   5. the lift answers with the record (the route's 200), not a 404 for a tree nobody recorded;
//   6. the non-assistant route writes EXACTLY ONE record per tree - two writers of one book is how the panel and the
//      checkout come to disagree.
//
// Driven through the REAL harvest, the REAL spawner (lib/features/spawn.js `assistantSpawnRun`), the REAL
// `Jobs.create`/`makeWorktree`, a real repository and a stub gateway that only counts what it was asked to start.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant, ASSISTANT_THREAD } from "../lib/assistant.js";
import { parseActions } from "../lib/assistant/actions.js";
import { createSpawn } from "../lib/features/spawn.js";
import { ParentBook } from "../lib/parents.js";
import { planTurnoverCut } from "../lib/project-turnover.js";
import { configureRepo, git, post, slash, startPanel, waitForRow } from "../tools/panel-testkit.mjs";

const kindRecordOf = (jobs, branch) => [...jobs.treeParents.values()].find((rec) => rec && rec.branch === branch) || null;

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
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: "running", output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    posts,
    close: () => new Promise((done) => (server.closeAllConnections?.(), server.close(done))),
  };
}

function repo(dir) {
  const tree = slash(path.join(dir, "demo"));
  mkdirSync(tree, { recursive: true });
  const run = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", `user.email=tester${String.fromCharCode(64)}example.invalid`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const gitIn = (...args) => run(tree, ...args);
  gitIn("init", "-q", "-b", "main");
  writeFileSync(path.join(tree, "README.md"), "seed\n");
  gitIn("add", "-A");
  gitIn("commit", "-q", "-m", "seed");
  gitIn("checkout", "-q", "-b", "feature/roll-up");
  writeFileSync(path.join(tree, "roll-up.md"), "the work that has not landed\n");
  gitIn("add", "-A");
  gitIn("commit", "-q", "-m", "the roll-up work");
  const rollUpSha = gitIn("rev-parse", "feature/roll-up");
  gitIn("checkout", "-q", "main");
  mkdirSync(path.join(tree, ".worktrees"), { recursive: true });
  return { tree, git: gitIn, inDir: (cwd, ...args) => run(cwd, ...args), rollUpSha };
}

async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-kind-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = { name: "demo", path: r.tree, mainBranch: "main" };
  const config = {
    jobsFile: path.join(dir, "logs", "jobs.json"),
    apiServer: { url: gw.url, key: "stub" },
    defaultCwd: dir,
    // The project's turnover branch, read per cut exactly as server.js wires it (lib/project-turnover.js
    // `turnoverLookup`): an implementation cut stands on its feature's branch, so its parent is that branch.
    turnoverBranchFor: (name) => getProjects().find((p) => p.name === name)?.turnoverBranch || "",
  };
  const getProjects = () => [project];
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const parents = new ParentBook({ file: path.join(dir, "logs", "parents.json"), onLog: () => {} });
  jobs.parents = parents;
  const spawn = createSpawn({ getConfig: () => config, getProjects, jobs, getRows: () => [] });
  const a = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "logs", "assistant.json") },
    jobs,
    getProjects,
    getRows: () => [],
    getChildren: () => ({}),
    spawner: spawn.assistantSpawnRun,
    onEvent: () => {},
    onLog: () => {},
  });
  a.settings.spawn = "auto";
  a.settings.autonomy = "auto";
  t.after(async () => {
    for (const j of jobs.jobs.values()) {
      j.ctrl?.abort();
      for (const timer of [j.timer, j.poller, j.textTimer, j.statsTimer]) clearTimeout(timer), clearInterval(timer);
    }
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (a[timer]) clearTimeout(a[timer]);
    await gw.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { dir, gw, repo: r, project, jobs, assistant: a, parents, kindRecordOf: (branch) => kindRecordOf(jobs, branch) };
}

// A row filed in this assistant's own queue. `kind` is the row's own statement of what its tree is; a row that states
// nothing carries none, which is every row written before the field existed.
function fileRow(a, { title, kind = null }) {
  const out = a.queueMutate("assistant-1", "add", { title, detail: "", ...(kind ? { kind } : {}) }, { by: "reader" });
  return out.task;
}

// ---- 1: a row that STATES a kind ----------------------------------------------------------------------------------
test("a SPAWN-cut tree records the kind its row stated, and the lift finds it", async (t) => {
  const p = await panel(t);
  const row = fileRow(p.assistant, { title: "read the seams", kind: "research" });
  await p.assistant.harvest({ id: "turn-kind-stated", thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: `SPAWN #${row.id} KIND research demo | read the seams where the two halves meet`, at: Date.now(), lid: 1 }] });

  const job = [...p.jobs.jobs.values()].find((j) => j.origin?.kind === "assistant-spawn");
  assert.ok(job?.cwd, `the SPAWN cut a tree: ${JSON.stringify([...p.jobs.jobs.values()].map((j) => j.origin))}`);
  const rec = p.kindRecordOf(job.branch);
  assert.ok(rec, "a SPAWN-cut tree has a branch-parents record");
  assert.equal(rec.parent, "main", "the parent is the branch the tree was cut from");
  assert.equal(rec.kind, "research", "the kind reads what the line said");
  assert.equal(rec.statedKind, "research", "the record says the word was the LINE's, not a derivation's");
  assert.equal(rec.inferredKind, undefined, "a stated kind is not also reported as inferred");
  assert.equal(rec.localOnly, true, "a research tree is local only, said on the record the push rule reads");
  assert.match(String(rec.by || ""), /assistant/, `the record names who asked for the cut: ${rec.by}`);

  // The lift route answers 200 for a tree with a record and 404 only when nothing was written: `liftKind` returning a
  // record IS that 200 (server.js `if (!rec) return 404`).
  const lifted = await p.jobs.liftKind({ tree: job.cwd, branch: job.branch });
  assert.ok(lifted, "the lift finds the SPAWN-cut tree's record (the route answers 200, not 404)");
  assert.equal(lifted.lifted, true);
  assert.equal(lifted.kind, "research", "a lift keeps the kind and adds the reader's answer");
});

// ---- 1b: AS BEFORE KIND, the order the grammar prints (queue row 894) ----------------------------------------------
//
// `SPAWN [EPHEMERAL] [AS <phrase>] [KIND <kind>] [<task id>] [ROW <row id>] <project> | <brief>` is the shape the
// preamble prints, so AS before KIND is the order a model is TOLD to write. At 1.216.1 the parser read KIND once at the
// head of the line and again only inside the task-id branch: the AS phrase was consumed, the word after it was never
// looked for, and the line was refused at the cut as "the SPAWN states no KIND" although it said turnover. Measured on
// the live panel (queue row 894, the exact line below with the live project's name). The parse is asserted here AND
// carried through the real harvest, because a parser that reads the word while a cut drops it would read right too.
test("a SPAWN that writes AS before KIND keeps its KIND and cuts the tree it describes", async (t) => {
  const p = await panel(t);
  // The turnover branch this container names is added without a permission card, so the cut is what the line does;
  // the ask path has its own tests and would park the row instead of cutting. server.js wires the same two calls.
  p.project.turnoverPolicy = "free";
  p.jobs.turnoverCutFor = (name, key = "", opts = {}) => planTurnoverCut({ project: p.project, key, name: opts.name || "", landing: false });
  // The refused line names `origin/main`; this harness repo has no remote, so the tracking ref is written directly.
  // The marker ORDER is what this test is about, not where the ref comes from.
  p.repo.git("update-ref", "refs/remotes/origin/main", p.repo.git("rev-parse", "main"));
  const row = fileRow(p.assistant, { title: "read the seams", kind: "turnover" });

  // THE EXACT REFUSED SHAPE, with this harness's project in place of the live one.
  const line = `SPAWN AS spawnRowTokenR2 KIND turnover FROM origin/main #${row.id} demo | read the seams where the two halves meet`;
  const parsed = parseActions(line).spawn[0];
  assert.equal(parsed.kind, "turnover", "the KIND after the AS phrase is read");
  assert.equal(parsed.kindRaw, "turnover", "and kept as the line wrote it, for a refusal that has to quote it");
  assert.equal(parsed.phrase, "spawnRowTokenR2", "the phrase is still the phrase");
  assert.equal(parsed.from, "origin/main", "the ref after KIND is still the ref");
  assert.equal(parsed.taskId, row.id, "the id after the ref is still the row");
  assert.equal(parsed.target, "demo", "and the project is the last token, not a marker left in it");

  // …and the harvest cuts on it: no refusal, a job, and the record the push rule reads.
  await p.assistant.harvest({ id: "turn-kind-after-as", thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: line, at: Date.now(), lid: 1 }] });
  assert.equal(p.assistant.journal.filter((e) => e.kind === "spawn-refused").length, 0, "nothing was refused for a missing KIND");
  const job = [...p.jobs.jobs.values()].find((j) => j.origin?.kind === "assistant-spawn");
  assert.ok(job?.cwd, `the line cut a tree: ${JSON.stringify([...p.jobs.jobs.values()].map((j) => j.error || j.state))} / journal ${JSON.stringify(p.assistant.journal.map((e) => `${e.kind}: ${e.text}`))}`);
  const rec = p.kindRecordOf(job.branch);
  assert.equal(rec.kind, "turnover", "the tree is recorded as the kind the line stated");
  assert.equal(rec.localOnly, false, "a container is never local only");

  // THE OTHER HALF OF THE ROW: a line that writes AS and truly states no KIND is still refused by name. Reading KIND
  // after the phrase must not turn the marker's presence into a kind nobody wrote.
  const silent = fileRow(p.assistant, { title: "read the other seams" });
  await p.assistant.harvest({ id: "turn-kind-after-as-missing", thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: `SPAWN AS spawnRowTokenR2 FROM origin/main #${silent.id} demo | read the other seams`, at: Date.now(), lid: 1 }] });
  const refused = p.assistant.journal.filter((e) => e.kind === "spawn-refused");
  assert.equal(refused.length, 1, `the silent line is refused: ${JSON.stringify(p.assistant.journal.map((e) => e.kind))}`);
  assert.match(refused[0].text, /states no KIND/);
  assert.equal([...p.jobs.jobs.values()].filter((j) => j.origin?.kind === "assistant-spawn").length, 1, "and it cut nothing");
});

// ---- 2: a row that says NOTHING -----------------------------------------------------------------------------------
test("a line that states no kind is refused by name, and a row with no kind is advisory only", async (t) => {
  const p = await panel(t);
  // THE LINE WITHOUT KIND IS REFUSED, before anything is cut, with the three words as the remedies. The row's silence
  // is irrelevant: nothing derives a kind from a brief any more.
  const row = fileRow(p.assistant, { title: "fix the loader" });
  assert.equal(row.kind, null, "the row states nothing");
  await p.assistant.harvest({ id: "turn-kind-missing", thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: `SPAWN #${row.id} demo | fix the loader so it reads a missing file as empty`, at: Date.now(), lid: 1 }] });
  assert.equal([...p.jobs.jobs.values()].filter((j) => j.origin?.kind === "assistant-spawn").length, 0, "nothing was cut");
  const refused = p.assistant.journal.filter((e) => e.kind === "spawn-refused");
  assert.equal(refused.length, 1, `the refusal is written down: ${JSON.stringify(p.assistant.journal.map((e) => e.kind))}`);
  assert.match(refused[0].text, /states no KIND/);
  assert.match(refused[0].text, /KIND research/);
  const card = p.assistant.alerts.find((a) => a.rule === "spawn-refused" && a.status === "open");
  assert.ok(card, "the refusal is a card the reader can see");
  assert.match(card.detail, /KIND research/, "with the three words as the fix");

  // A ROW WITH NO KIND IS ADVISORY: the line's word stands, and the record says the LINE stated it.
  p.project.turnoverBranch = "feature/roll-up";
  const second = fileRow(p.assistant, { title: "fix the loader again" });
  await p.assistant.harvest({ id: "turn-kind-stated-2", thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: `SPAWN #${second.id} KIND implementation demo | fix the loader so it reads a missing file as empty`, at: Date.now(), lid: 1 }] });
  const job = [...p.jobs.jobs.values()].find((j) => j.origin?.kind === "assistant-spawn");
  assert.ok(job?.cwd, `the second line cut a tree: ${JSON.stringify([...p.jobs.jobs.values()].map((j) => j.error || j.state))}`);
  const rec = p.kindRecordOf(job.branch);
  assert.equal(rec.parent, "feature/roll-up", "an implementation is cut from the branch it merges into");
  assert.equal(rec.statedKind, "implementation", "the line stated it, and the record says so");
  assert.equal(rec.inferredKind, undefined, "nothing is derived at a cut any more");
  assert.equal(rec.kind, "implementation");
});

// ---- 2b: a mismatch between the row and the line ---------------------------------------------------------------
// The refusal, as the harvest records it. Queue row 1038 moved this line's record from `spawn-failed` to
// `spawn-refused`: the audit reads `spawn-failed` as a cut that failed (MISSING, "no job exists"), so a line the
// panel had already refused was reported to its author as a line that vanished, with an instruction to re-issue it.
// The sentence itself is unchanged - it is the cut's own, and it names the row, the line and the fix.
test("a row that states one kind and a line that states another is refused in the row's name", async (t) => {
  const p = await panel(t);
  const row = fileRow(p.assistant, { title: "read the seams", kind: "research" });
  await p.assistant.harvest({ id: "turn-kind-mismatch", thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: `SPAWN #${row.id} KIND implementation demo | change the seams`, at: Date.now(), lid: 1 }] });
  assert.equal([...p.jobs.jobs.values()].filter((j) => j.origin?.kind === "assistant-spawn").length, 0, "nothing was cut");
  const failed = p.assistant.journal.filter((e) => e.kind === "spawn-refused");
  assert.equal(failed.length, 1, `the mismatch is written down: ${JSON.stringify(p.assistant.journal.map((e) => e.kind))}`);
  assert.match(failed[0].text, new RegExp(`#${row.id} is filed as a research tree`), "the refusal names the row");
  assert.match(failed[0].text, /the SPAWN says `KIND implementation`/, "and the line");
  assert.match(failed[0].text, /the line governs/, "and says which one wins");
});

// ---- 3: SPAWN FROM ------------------------------------------------------------------------------------------------
test("a SPAWN FROM cut records the branch it was cut from, with a kind, so the lift can work", async (t) => {
  const p = await panel(t);
  const job = await p.assistant.startSpawn({ target: "demo", project: "demo", from: "feature/roll-up", kind: "research", prompt: "carry the roll-up docs" }, { source: "assistant" });
  assert.equal(p.repo.inDir(job.cwd, "rev-parse", "HEAD"), p.repo.rollUpSha, "the tree was cut at the named branch's commit");

  const rec = p.kindRecordOf(job.branch);
  assert.ok(rec, "a PINNED SPAWN cut writes the record too");
  assert.equal(rec.parent, "feature/roll-up", "the parent is the branch the tree was cut from");
  assert.equal(rec.kind, "research", "the cut is recorded with the line's kind even though it is pinned to a named ref");
  assert.equal(rec.statedKind, "research", "the line stated the word, so the record claims it");
  assert.equal(rec.inferredKind, undefined, "nothing is inferred");
  assert.ok(await p.jobs.liftKind({ tree: job.cwd, branch: job.branch }), "the lift finds it (200, not 404)");
});

// ---- 4: a TURNOVER SPAWN lands ON the container its row owns ------------------------------------------------------
//
// Queue row 727. A turnover row's landing runs in the container the row already owns; the container carries the
// feature's unlanded commits, and that is a FACT the pre-flight reports (`tree-unlanded`, `allowed: true`), never a
// refusal. The child-at-the-tip cut - a throwaway child cut from the container just to give the landing somewhere to
// stand - is the workaround this replaces, so the proof is that no second tree appears.
test("a turnover SPAWN lands on its own container, with the unlanded commits reported and nothing refused", async (t) => {
  const p = await panel(t);
  const container = slash(path.join(p.repo.tree, ".worktrees", "rollup-container"));
  p.repo.inDir(p.repo.tree, "worktree", "add", "-q", container, "feature/roll-up");
  const row = fileRow(p.assistant, { title: "land the roll-up on its own container", kind: "turnover" });
  assert.equal(p.repo.inDir(container, "status", "--porcelain").trim(), "", "the container is clean");
  assert.equal(p.repo.inDir(container, "rev-list", "--count", "main..HEAD").trim(), "1", "and carries the feature's unlanded commit");

  // THE PRE-FLIGHT FIRST: the answer the author reads before writing the line.
  const pre = await p.assistant.spawnCheck({ assistantId: "assistant-1", taskId: row.id, project: "demo", tree: container });
  assert.equal(pre.ok, true, `a turnover landing on its own container is accepted: ${JSON.stringify(pre.checks)}`);
  const note = pre.checks.find((c) => c.code === "tree-unlanded");
  assert.ok(note, "the unlanded commit is reported");
  assert.equal(note.allowed, true, "and it is a note, not the obstacle");
  assert.match(note.reason, /carries 1 unlanded commit that main does not have/);
  assert.equal(pre.treeState.ahead, 1, "the count rides on the answer too");

  // THE CUT ITSELF: the same line carried out, in the container, with no child tree cut beside it.
  const before = p.repo.inDir(p.repo.tree, "worktree", "list", "--porcelain").trim().split(String.fromCharCode(10)).filter((l) => l.startsWith("worktree ")).length;
  const job = await p.assistant.startSpawn(
    { target: container, project: "demo", existing: true, taskId: row.id, kind: "turnover", prompt: "land the roll-up on its own container" },
    { source: "assistant" },
  );
  assert.equal(slash(job.cwd), container, "the worker stands in the container it owns");
  const after = p.repo.inDir(p.repo.tree, "worktree", "list", "--porcelain").trim().split(String.fromCharCode(10)).filter((l) => l.startsWith("worktree ")).length;
  assert.equal(after, before, "no child tree was cut at the tip: the landing runs ON the container");
  // The row is linked to the run, the way every accepted SPAWN links it.
  const linked = p.assistant.queueMutate("assistant-1", "edit", { id: row.id, title: row.title }).task;
  assert.ok(linked, "the row is still in this assistant's queue, so the cut did not refuse it");
});

// ---- 5: the NON-assistant route writes exactly one record ---------------------------------------------------------
test("the non-assistant cut still writes exactly one record, with the same shape", async (t) => {
  const base = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-kind-http-"));
  const scanRoot = path.join(base, "repos");
  const repoDir = path.join(scanRoot, "proj");
  mkdirSync(repoDir, { recursive: true });
  git(repoDir, ["init", "-q", "-b", "main"]);
  configureRepo(repoDir);
  writeFileSync(path.join(repoDir, "base.txt"), "base\n", "utf8");
  git(repoDir, ["add", "."]);
  git(repoDir, ["commit", "-q", "-m", "main: base"]);
  const parentTree = path.join(repoDir, ".worktrees", "the-turnover");
  git(repoDir, ["worktree", "add", "-q", "-b", "20261112_0900_DMR-70003_theKind", parentTree]);
  writeFileSync(path.join(parentTree, "parent.txt"), "the parent's work\n", "utf8");
  git(parentTree, ["add", "."]);
  git(parentTree, ["commit", "-q", "-m", "parent: its own commit"]);

  const bookPath = path.join(base, "logs", "branch-parents.json");
  const panelKit = await startPanel({ config: { scanRoots: [scanRoot], branchParentsFile: bookPath } });
  t.after(async () => {
    await panelKit.stop();
    rmSync(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const reload = await post(panelKit.base, "/api/reload", { body: {} });
  assert.equal(reload.status, 200);
  const parentRow = await waitForRow(panelKit.base, "proj", parentTree);

  const cut = await post(panelKit.base, "/api/worktree/child", { body: { project: "proj", path: parentRow.path, kind: "research", name: "the child" } });
  assert.equal(cut.status, 200, `the cut must answer 200: ${cut.text.slice(0, 300)}`);
  const made = cut.json;

  assert.equal(existsSync(bookPath), true, "the cut wrote the book");
  const book = JSON.parse(readFileSync(bookPath, "utf8"));
  const mine = Object.values(book).filter((rec) => rec && rec.branch === made.branch);
  assert.equal(mine.length, 1, `one cut, ONE record - not two writers of one book: ${JSON.stringify(mine)}`);
  assert.equal(mine[0].parent, "20261112_0900_DMR-70003_theKind");
  assert.equal(mine[0].kind, "research");
  assert.equal(mine[0].statedKind, "research", "the route's own kind is the stated one");
  assert.equal(mine[0].localOnly, true);
  assert.match(String(mine[0].by || ""), /reader|panel/, `the record says who asked: ${mine[0].by}`);

  const lift = await post(panelKit.base, "/api/worktree/kind-lift", { body: { path: made.path, branch: made.branch } });
  assert.equal(lift.status, 200, `kind-lift answers 200 for a recorded tree: ${lift.text.slice(0, 200)}`);
  assert.equal(lift.json.branchKind, "research");

  // …and the same route on a directory nobody recorded is the 404 the whole rule is about.
  const stranger = await post(panelKit.base, "/api/worktree/kind-lift", { body: { path: path.join(base, "nowhere"), branch: "nothing" } });
  assert.equal(stranger.status, 404, "no record is a 404, which is the answer the SPAWN trees used to get");
});
