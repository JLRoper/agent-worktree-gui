// TWO FAILURES A CUT CAN MEET, WORDED APART.
//
// Queue row 730. Measured 2026-12-02 (run ee9a73e0): a cut the kind rule refused reported itself as
// "could not create a worktree in <repo>: an implementation tree cannot stand at the repository root (main) ...".
// Nothing had been created and nothing was half-cut, but the prefix sent the reader at stale worktree entries, a
// branch checked out twice and Windows path length - three filesystem causes, all ruled out the same minute. The
// refusal sentence that named the fix was buried behind a claim that the disk had failed.
//
// The four claims, each driven through the real code rather than a mock of it:
//
//   1. a root-rule refusal reads as a refusal, names the rule and its remedy, says no tree was cut, and the job
//      record says WHICH kind of failure it was (`errorKind: "refused"`);
//   2. a queue row whose kind disagrees with the SPAWN line is refused the same way, before anything is cut;
//   3. a STALE tree is refused the same way, on the queue row's own cut receipt, and a DIRTY tree is not a refusal
//      at all (queue row 989): it is a warning the reader can see, never a refused cut;
//   4. a simulated mkdir failure keeps the filesystem wording - `could not create a worktree in <repo>: <git error>` -
//      and is marked with the other kind (`errorKind: "worktree"`), so the two never read alike.
//
// `Jobs.create`/`makeWorktree`, `Assistant.startSpawn`, the real spawner (lib/features/spawn.js) and real git
// repositories. The gateway is a stub that answers the spawner's capability probe; no run is ever posted, because
// every cut here is refused or fails first.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant, ASSISTANT_THREAD } from "../lib/assistant.js";
import { ParentBook } from "../lib/parents.js";
import { createSpawn } from "../lib/features/spawn.js";
import { readQueueFile } from "../lib/assistant/queue.js";
import { ERROR_KIND_REFUSED, ERROR_KIND_WORKTREE, REFUSED_PREFIX, cutFailure, isPolicyCutRefusal, refusedLine } from "../lib/cut-refusal.js";
import { TRIVIAL_BEHIND, dirtyTreeWarning, treeFitnessRefusal } from "../lib/spawn-check.js";

const EMAIL = ["cut", "example.invalid"].join(String.fromCharCode(64));
const TURNOVER = "20261202_0900_TASK-730_cutErrorText";

// A stub gateway: the real spawner probes capabilities before `jobs.create`, and every cut below is decided either
// before that point or after it. It answers the probe and counts the runs it was asked to start, which stays zero.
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
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: "running", output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return { url: `http://127.0.0.1:${server.address().port}`, posts, close: () => new Promise((done) => (server.closeAllConnections?.(), server.close(done))) };
}

// A real repository on main, with one commit and the project's turnover branch in it.
function repo(t, { worktreesAsFile = false } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-cut-refusal-"));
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
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "seed.txt"), "the base's work\n");
  git("add", "-A");
  git("commit", "-qm", "the base's work");
  git("branch", TURNOVER);
  // A FILE where `.worktrees` should be is the simulated mkdir failure: git cannot create the tree's leading
  // directory, and the error it raises is a real one rather than an injected throw.
  if (worktreesAsFile) writeFileSync(path.join(dir, ".worktrees"), "not a directory\n");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return { dir, git };
}

function jobsAt(dir, extra = {}) {
  const jobs = new Jobs({
    config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 60, defaultCwd: dir, ...extra },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.parents = new ParentBook({ file: path.join(dir, "logs", "parents.json"), onLog: () => {} });
  return jobs;
}

// The trees a cut would have made. A refusal leaves this empty; that is the "no tree cut" half of the claim.
function cutTrees(dir) {
  const root = path.join(dir, ".worktrees");
  try {
    return statSync(root).isDirectory() ? readdirSync(root) : [];
  } catch {
    return [];
  }
}

// THE CLASSIFIER'S TWO DEFAULTS, before the paths below exercise them: an unlisted code is a filesystem failure, a
// listed one is a refusal, and a line that already carries the marker never gets a second one.
test("the classifier keeps a policy refusal and a filesystem failure apart, and never double-prefixes", () => {
  const policy = Object.assign(new Error("a rule said no"), { code: "implementation-at-root" });
  assert.equal(isPolicyCutRefusal(policy), true);
  assert.deepEqual(cutFailure("the repo", policy), {
    errorKind: ERROR_KIND_REFUSED,
    errorCode: "implementation-at-root",
    error: `${REFUSED_PREFIX}a rule said no`,
  });
  const broken = Object.assign(new Error("fatal: could not create leading directories"), { code: "ENOENT" });
  assert.equal(isPolicyCutRefusal(broken), false, "an unknown code is not a refusal");
  assert.equal(cutFailure("the repo", broken).errorKind, ERROR_KIND_WORKTREE);
  assert.equal(cutFailure("the repo", broken).error, "could not create a worktree in the repo: fatal: could not create leading directories");
  assert.equal(
    isPolicyCutRefusal(Object.assign(new Error("held"), { code: "tree_busy", reasonCode: "tree_live_run" })),
    true,
    "a held tree is refused by its own code even when the reason code is the more specific one",
  );
  assert.equal(refusedLine(`${REFUSED_PREFIX}a rule said no`), `${REFUSED_PREFIX}a rule said no`, "the marker is idempotent");
});

// ---- 1: the root rule -------------------------------------------------------------------------------------------
test("a cut refused by the root rule says it was refused and that no tree was cut", async (t) => {
  const r = repo(t);
  const jobs = jobsAt(r.dir);
  const out = await jobs.create({
    prompt: "fix the push gate in lib/push-permissions.js",
    thread: "t-root-refusal",
    project: "demo",
    mainBranch: "main",
    kind: "implementation",
  });
  assert.equal(out.status, "failed");
  assert.equal(out.errorKind, ERROR_KIND_REFUSED, "the store says a rule refused it");
  assert.equal(out.errorCode, "implementation-at-root", "and which rule");
  assert.ok(out.error.startsWith(REFUSED_PREFIX), `the failure line is the refusal, marked: ${out.error}`);
  assert.match(out.error, /an implementation tree cannot stand at the repository root \(main\)/, "the rule's own sentence");
  assert.match(out.error, /KIND turnover/, "and the remedy it already carried");
  assert.doesNotMatch(out.error, /could not create a worktree/, "a refusal must never read as a filesystem fault");
  assert.deepEqual(cutTrees(r.dir), [], "nothing was cut");
  assert.equal(r.git("branch", "--list", "wtgui/*").trim(), "", "and no branch of this cut's name was made");
});

// ---- 1b: the same refusal on a row's own cut, which is the surface run ee9a73e0 showed -------------------------
test("a row's cut refused at the root leaves the refusal on the row, with no rollback story", async (t) => {
  const r = repo(t);
  const gw = await stubGateway();
  t.after(() => gw.close());
  const jobs = jobsAt(r.dir, { apiServer: { url: gw.url } });
  const a = await assistantAt(t, r, jobs, gw.url);
  const row = fileRow(a, { title: "fix the push gate in lib/push-permissions.js", kind: "implementation" });
  await assert.rejects(
    () => a.startSpawn({ taskId: row.id, target: "demo", project: "demo", kind: "implementation", prompt: "fix the push gate in lib/push-permissions.js" }, { source: "assistant" }),
    (e) => {
      // THE RULE'S OWN CODE, NOT `spawn-failed` (queue row 1040). `spawn-failed` was this error's code while a root
      // refusal still arrived as a FAILED JOB RECORD: `makeWorktree` refused, `jobs.create` answered `status: failed`
      // with no run id, and `cutForRow`'s step 7 threw the generic code over a receipt that carried the rule's own.
      // Queue row 1053 (3cd3ecbc) put `planCut` in FRONT of `jobs.create` (the spawner's `cutPlanFor` in
      // lib/features/spawn.js), so the refusal now travels under its own code and leaves no failed record - the shape
      // the receipt assertion below pins, and the one test/spawn-line-dry-run.test.js pins on the keyless cut.
      // `spawn-failed` keeps exactly one meaning, a job that could not start (lib/assistant.js `cutForRow` step 7);
      // a rule that said no is not that, and reading it as one is what queue row 1038 undid for the kind refusal.
      assert.equal(e.code, "implementation-at-root", "the rule's own code: a refusal is not a failed cut");
      // THE THROWN LINE IS THE RULE'S OWN SENTENCE; THE MARKER LIVES ON THE RECEIPT. A refusal `spawnSpecPrep` makes
      // is thrown through `refusedLine` and carries the prefix, but one the SPAWNER makes travels as lib/branch-kind.js
      // wrote it and is marked by `journalled` and the `spawn-refused` journal line, with `refused, no tree cut:` on
      // the row's receipt - asserted four lines below, and read the same way by the stale-tree case further down this
      // file. What this must never do is read as a filesystem fault, which is the fact the prefix exists to carry.
      assert.doesNotMatch(e.message, /could not create a worktree/, `the failure never reads as a filesystem fault: ${e.message}`);
      assert.match(e.message, /cannot stand at the repository root/, "with the rule's own sentence");
      return true;
    },
  );
  const read = readQueueFile(a.queuePathOf(a.assistantRecord("assistant-1"))).tasks.find((x) => Number(x.id) === Number(row.id));
  assert.equal(read?.cut?.refused, true, "the row carries a refusal receipt");
  assert.equal(read.cut.code, "implementation-at-root", "named by the rule that refused it");
  assert.ok(String(read.cut.reason).startsWith(REFUSED_PREFIX), `the receipt reads as a refusal: ${read.cut.reason}`);
  // A REFUSAL MADE NO TREE, SO THERE IS NO ROLLBACK STORY TO TELL (queue row 1040). The old tail here - "nothing was
  // cut, so there was nothing to roll back" - was written by `cutForRow` step 7, the path that ran when a refusal
  // arrived as a FAILED JOB RECORD and a rollback had to be talked out of a tree that never existed. Since queue row
  // 1053 the refusal is thrown before a job, so the receipt is the marker plus the rule's sentence and nothing else.
  assert.doesNotMatch(String(read.cut.reason), /roll(ed)? back/, "a refusal made no half-cut tree, so no rollback story");
  assert.match(String(read.cut.reason), /cannot stand at the repository root/, "the receipt carries the rule's own sentence");
  assert.equal(gw.posts.length, 0, "no run was posted");
  assert.deepEqual(cutTrees(r.dir), [], "and no tree was made");
});

// ---- 2: the row's kind against the line's ---------------------------------------------------------------------
// The Assistant and the real spawner, because the mismatch is refused in `startSpawn` before the cut - the same seam
// that left the run card empty while the sentence existed only in a journal.
async function assistantAt(t, r, jobs, apiUrl) {
  const project = { name: "demo", path: r.dir, mainBranch: "main" };
  const config = { jobsFile: path.join(r.dir, "logs", "jobs.json"), apiServer: { url: apiUrl }, defaultCwd: r.dir };
  const getProjects = () => [project];
  const spawn = createSpawn({ getConfig: () => config, getProjects, jobs, getRows: () => [] });
  const a = new Assistant({
    config: { ...config, assistantFile: path.join(r.dir, "logs", "assistant.json") },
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
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (a[timer]) clearTimeout(a[timer]);
  });
  return a;
}

function fileRow(a, { title, kind = null }) {
  return a.queueMutate("assistant-1", "add", { title, detail: "", ...(kind ? { kind } : {}) }, { by: "reader" }).task;
}

test("a row kind and a line kind that disagree are refused as a refusal, and nothing is cut", async (t) => {
  const r = repo(t);
  const gw = await stubGateway();
  t.after(() => gw.close());
  const jobs = jobsAt(r.dir, { apiServer: { url: gw.url } });
  const a = await assistantAt(t, r, jobs, gw.url);
  const row = fileRow(a, { title: "read the seams", kind: "research" });
  await assert.rejects(
    () => a.startSpawn({ taskId: row.id, target: "demo", project: "demo", kind: "implementation", prompt: "change the seams" }, { source: "assistant" }),
    (e) => {
      assert.equal(e.code, "kind-mismatch");
      assert.ok(e.message.startsWith(REFUSED_PREFIX), `the failure line is marked as a refusal: ${e.message}`);
      assert.match(e.message, new RegExp(`#${row.id} is filed as a research tree`), "the row is named");
      assert.match(e.message, /the SPAWN says `KIND implementation`/, "and the line");
      return true;
    },
  );
  assert.equal(jobs.jobs.size, 0, "no run was made");
  assert.deepEqual(cutTrees(r.dir), [], "and no tree");
});

// ---- 2b: the same mismatch, read by the audit that talks to the author (queue row 1038) --------------------------
//
// The refusal is decided in `startSpawn` (`spawnSpecPrep`), before the spawner is called - so it never reaches the
// cut's own policy-refusal catch. Thrown from there it landed in `carry` as the generic `spawn-failed`, and the
// command audit reads that kind as "the cut failed" (MISSING), not as a refusal: the line was reported as
// `no job exists for the demo this line cut`, with an instruction to re-issue a line that refuses identically
// every time, while the sentence naming the row and the fix sat in the journal ring nobody reads. What is pinned
// here is the READING of one refusal - one journal line, one card, one audit verdict - so the two messages can
// never drift apart again.
test("a row-kind mismatch reads as a refusal on the journal, the card and the audit - never as a cut that found no job", async (t) => {
  const r = repo(t);
  const gw = await stubGateway();
  t.after(() => gw.close());
  const jobs = jobsAt(r.dir, { apiServer: { url: gw.url } });
  const a = await assistantAt(t, r, jobs, gw.url);
  const row = fileRow(a, { title: "read the seams", kind: "research" });
  const turnId = "turn-mismatch-reads-as-refusal";
  await a.harvest({ id: turnId, thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: `SPAWN #${row.id} KIND implementation demo | change the seams`, at: Date.now(), lid: 1 }] });

  assert.equal(jobs.jobs.size, 0, "nothing was cut");
  assert.deepEqual(cutTrees(r.dir), [], "and no tree was made");
  const refused = a.journal.filter((e) => e.kind === "spawn-refused");
  assert.equal(refused.length, 1, `one refusal line, not a generic failure: ${JSON.stringify(a.journal.map((e) => e.kind))}`);
  assert.match(refused[0].text, new RegExp(`#${row.id} is filed as a research tree`), "it names the row");
  assert.match(refused[0].text, /the SPAWN says `KIND implementation`/, "and the line");
  assert.match(refused[0].text, /Change the line to `KIND research`/, "and the fix");
  assert.match(refused[0].text, /nothing was cut/, "and that nothing was cut");
  assert.equal(a.journal.filter((e) => e.kind === "spawn-failed").length, 0, "a refusal is not a failed cut");

  const card = a.alerts.find((x) => x.rule === "spawn-refused" && x.status === "open");
  assert.ok(card, "the reader has a card where the board shows refusals");
  assert.equal(card.code, "kind-mismatch", "named by the rule that refused it");
  assert.match(card.detail, /the fix: /, "and carrying the remedy beside the reason");

  const [entry] = a.commandAudit.forTurn(turnId);
  assert.ok(entry, "the line has an audit entry");
  assert.equal(entry.state, "refused", `the audit reads a refusal, not a lost line: ${entry.state}`);
  assert.match(String(entry.reason), /is filed as a research tree/, "with the refusal's own sentence");
  assert.doesNotMatch(String(entry.showed), /no job exists/, "never the 'no job exists' report a dropped line gets");
});

// ---- 3: a stale tree, and the dirty answer that is no longer a refusal -----------------------------------------
// Queue row 989: uncommitted files stopped refusing a cut, so the receipt case here is the ONE fitness refusal left
// (a base main has left far behind). The dirty answer is pinned as a NOTE, which is what keeps it off this module's
// policy list - a refusal the reader cannot see, or a note worded as one, are the two ways this split goes wrong.
test("a stale tree is refused as a refusal on the row's own cut receipt, and a dirty tree is not a refusal at all", async (t) => {
  const r = repo(t);
  const gw = await stubGateway();
  t.after(() => gw.close());
  const jobs = jobsAt(r.dir, { apiServer: { url: gw.url } });
  const a = await assistantAt(t, r, jobs, gw.url);
  const tree = path.join(r.dir, ".worktrees", "stale-tree");
  r.git("worktree", "add", "-q", "-b", "wtgui/stale-tree", tree, "main");
  // FIFTY-ONE EMPTY COMMITS IN ONE PROCESS (the same fast-import fixture test/spawn-record-and-fit-tree.test.js uses):
  // one `git commit` per commit would spend half a minute on nothing.
  const email = ["cut", "example.invalid"].join(String.fromCharCode(64));
  const lines = [];
  for (let i = 0; i < TRIVIAL_BEHIND + 1; i += 1) {
    lines.push("commit refs/heads/main");
    lines.push(`committer Test <${email}> ${Math.floor(Date.now() / 1000) + i} +0000`);
    const message = `main moves ${i + 1}`;
    lines.push(`data ${Buffer.byteLength(message)}`, message);
    if (i === 0) lines.push(`from ${r.git("rev-parse", "main")}`);
  }
  execFileSync("git", ["-C", r.dir, "fast-import", "--quiet"], { input: `${lines.join(String.fromCharCode(10))}${String.fromCharCode(10)}`, stdio: ["pipe", "pipe", "pipe"] });
  assert.equal(
    execFileSync("git", ["-C", tree, "rev-list", "--count", "HEAD..main"], { encoding: "utf8" }).trim(),
    String(TRIVIAL_BEHIND + 1),
    "the fixture tree is genuinely far behind",
  );

  const row = fileRow(a, { title: "read the seams", kind: "research" });
  await assert.rejects(
    () => a.startSpawn({ taskId: row.id, target: tree, existing: true, kind: "research", prompt: "read the seams where the two halves meet" }, { source: "assistant" }),
    (e) => {
      assert.equal(e.code, "tree_unfit");
      assert.equal(e.errorKind, ERROR_KIND_REFUSED, "the error itself is marked as a policy refusal");
      assert.equal(e.reasonCode, "tree_stale");
      return true;
    },
  );
  // The row's receipt is the board's own surface for a cut that produced no worker.
  const rec = a.assistantRecord("assistant-1");
  const read = readQueueFile(a.queuePathOf(rec)).tasks.find((x) => Number(x.id) === Number(row.id));
  assert.equal(read?.cut?.refused, true, "the row carries a refusal receipt");
  assert.equal(read.cut.code, "tree_stale", "the receipt names the tree's own state");
  assert.ok(String(read.cut.reason).startsWith(REFUSED_PREFIX), `the receipt reads as a refusal: ${read.cut.reason}`);
  assert.match(String(read.cut.reason), /trails main by 51 commits/, "and says what refused it");
  assert.equal(existsSync(tree), true, "the tree is somebody's work: a refusal never removes it");

  // THE DIRTY ANSWER IS NOT A REFUSAL (queue row 989): the cut's own gate answers null for a dirty tree, and the
  // warning is a NOTE that this module's classifier cannot read as a policy refusal.
  assert.equal(treeFitnessRefusal({ path: tree, branch: "wtgui/stale-tree", dirty: 7, behind: 0, ahead: 4, main: "main" }), null, "dirt does not refuse");
  const warning = dirtyTreeWarning({ path: tree, dirty: 1, files: ["uncommitted.txt"] });
  assert.equal(warning.allowed, true);
  assert.equal(isPolicyCutRefusal({ code: warning.code }), false, "a dirty note is not on the policy refusal list");
});

// ---- 4: the filesystem failure ----------------------------------------------------------------------------------
test("a mkdir failure keeps the worktree wording and names the repo and git's error", async (t) => {
  const r = repo(t, { worktreesAsFile: true });
  const jobs = jobsAt(r.dir);
  const out = await jobs.create({
    prompt: "fix the push gate in lib/push-permissions.js",
    thread: "t-mkdir-failure",
    project: "demo",
    mainBranch: "main",
    turnoverBranch: TURNOVER,
    kind: "implementation",
  });
  assert.equal(out.status, "failed");
  assert.equal(out.errorKind, ERROR_KIND_WORKTREE, "the store says the tree could not be made");
  assert.ok(out.error.startsWith(`could not create a worktree in ${r.dir}: `), `the filesystem wording is kept: ${out.error}`);
  assert.doesNotMatch(out.error, new RegExp(`^${REFUSED_PREFIX}`), "it is never marked as a policy refusal");
  assert.match(out.error, /\.worktrees/, "the path git could not make is in the error");
});
