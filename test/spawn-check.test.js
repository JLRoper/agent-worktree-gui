// The SPAWN pre-flight: what the cut would refuse, and what would fix it, asked BEFORE the line is written.
//
// The route exists because the panel's refusals all arrived at the cut and none of them arrived before it: on
// 2026-11-21 a SPAWN naming parked row 184 was refused with "task #184 is parked" after the manager had already told
// the reader the run had started, and two SPAWNs went into trees that still held unlanded commits. Every one of
// those was knowable one call earlier.
//
// What this file pins:
//
//   1. the ok case, and the exact shape of the answer ({ok, reason, remedy, checks});
//   2. one case per refusal - a parked row, a row whose run is live, a tree a live run holds - each naming the FIX
//      and not only the obstacle;
//   3. the tree that holds unlanded work: reported with its branch and commit count, and NOT a refusal, because the
//      cut allows it (and may reuse that tree);
//   4. the route cannot drift from the cut: the tree_busy sentence the route reports IS the message `jobs.create`
//      throws for the same tree, compared byte for byte;
//   5. read only: no job is created, the queue file and the job store are byte-identical after the call, and
//      nothing on disk changes;
//   6. a row whose stored thread points at a dead run is still refused while a live run for it exists under another
//      thread, run id or title slug (queue row 771) - the duplicate SPAWN case, not only the happy one - and the
//      refusal names the row check that fired, so it cannot be read as the thread or tree check.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { jobRecord } from "../lib/jobs/job-record.js";
import { Assistant } from "../lib/assistant.js";
import { SPAWN_CHECK_PATH, createSpawnCheckRoutes } from "../routes/assistant-spawn-check.js";
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { treeFitnessRefusal } from "../lib/spawn-check.js";

const slash = (p) => String(p).replace(/\\/g, "/");

// A project whose one worktree is a real directory: the route's resolver checks that it EXISTS (a path is taken as
// written), so a fake string would answer "does not exist" before any check ran.
function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-check-"));
  const checkout = slash(path.join(dir, "checkout"));
  const held = slash(path.join(dir, "checkout", ".worktrees", "held-tree"));
  const free = slash(path.join(dir, "checkout", ".worktrees", "free-tree"));
  for (const at of [checkout, held, free]) mkdirSync(at, { recursive: true });
  writeFileSync(path.join(held, "README.md"), "held\n");
  writeFileSync(path.join(free, "README.md"), "free\n");
  const project = { name: "proj", path: checkout, mainBranch: "main" };
  const config = { jobsFile: path.join(dir, "jobs.json"), defaultCwd: dir };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const rows = [];
  const assistant = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "assistant.json") },
    jobs,
    getProjects: () => [project],
    getRows: () => rows,
    getChildren: () => ({}),
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { dir, project, jobs, assistant, rows, held, free, checkout };
}

async function ask(p, { task = "", tree = "", project = "proj", assistantId = "", token = "tok-test-alpha", method = "GET" } = {}) {
  const out = { status: null, body: null, handled: false };
  const send = (res, status, body) => {
    out.status = status;
    out.body = body;
  };
  const handler = createSpawnCheckRoutes({
    assistant: p.assistant,
    getProjects: () => [p.project],
    config: { token: "tok-test-alpha" },
    sendJson: send,
    authorised: (req, t) => req.headers["x-panel-token"] === t,
  });
  const query = new URLSearchParams();
  if (task) query.set("task", String(task));
  if (tree) query.set("tree", tree);
  if (project) query.set("project", project);
  if (assistantId) query.set("assistantId", assistantId);
  const url = new URL(`http://localhost${SPAWN_CHECK_PATH}${query.toString() ? `?${query}` : ""}`);
  out.handled = await handler({ method, headers: { "x-panel-token": token } }, {}, SPAWN_CHECK_PATH, url);
  return out;
}

// A live run standing in a tree, as the store holds one. The route reads the same record `jobs.create` refuses on,
// so this is the one place a job has to be minted without a gateway.
function standRun(p, { id, thread, tree, status = "running", runId = null, prompt = "a run standing in the tree", queueRow = null, assistantId = null }) {
  p.jobs.jobs.set(id, {
    id,
    thread,
    status,
    runId,
    cwd: tree,
    prompt,
    lines: [],
    origin: { kind: "assistant-spawn" },
    ...(Number(queueRow) > 0 ? { queueRow: Number(queueRow) } : {}),
    ...(assistantId ? { assistantId } : {}),
  });
  return { id, thread, status, cwd: tree };
}

test("a SPAWN with nothing against it answers ok, and nothing else", async (t) => {
  const p = fixture(t);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "write the docs" }).task;
  const out = await ask(p, { task: row.id, tree: p.free });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true);
  assert.equal(out.body.reason, null);
  assert.equal(out.body.remedy, null);
  assert.deepEqual(out.body.checks, [], "an accepted SPAWN has no check to report");
  assert.equal(out.body.tree, p.free, "the answer echoes the tree the cut would use");
  assert.equal(out.body.project, "proj");
});

test("a parked row is refused before the line, and the remedy is the queue action that unparks it", async (t) => {
  const p = fixture(t);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "carry the deploy" }).task;
  p.assistant.queueMutate("assistant-1", "state", { id: row.id, state: "parked", reason: "waiting on the deploy" });
  const out = await ask(p, { task: row.id });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, false);
  assert.equal(out.body.checks[0].code, "task-parked");
  assert.match(out.body.reason, /task #\d+ is parked \(waiting on the deploy\)/);
  assert.match(out.body.remedy, /queue action state queued with a reason/, "the fix is named");
  // The cut says the same thing: the route's reason and remedy are one sentence of the refusal it throws.
  assert.equal(`${out.body.reason}. ${out.body.remedy}.`, p.assistant.spawnTaskRefusal("assistant-1", row.id));
});

test("a row whose run is still live is refused, and the remedy names the job and thread to wait for", async (t) => {
  const p = fixture(t);
  const file = p.assistant.queuePathOf(p.assistant.assistantRecord("assistant-1"));
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "carry the docs", thread: "t-docs" }).task;
  p.assistant.queueMutate("assistant-1", "state", { id: row.id, state: "running" });
  writeQueueFile(file, readQueueFile(file).tasks.map((r) => (r.id === row.id ? { ...r, runId: "run_docs" } : r)));
  standRun(p, { id: "job-4242", thread: "t-docs", tree: p.held, runId: "run_docs" });
  const out = await ask(p, { task: row.id });
  assert.equal(out.body.ok, false);
  const check = out.body.checks[0];
  assert.equal(check.check, "row", "the row check fired, not the tree check");
  assert.equal(check.code, "task-live");
  assert.equal(check.via, "row", "the live run is the one the row names");
  assert.match(out.body.reason, /already has a live run \(job job-4242 on thread t-docs, running\)/);
  assert.match(out.body.reason, /row check fired: matched via the row's stored run/);
  assert.match(out.body.remedy, /wait for job job-4242 on thread t-docs to end, or steer it/);
});

test("a row whose stored thread points at a dead run is refused when a live run for it is under another thread, and NOT by a number in a prompt", async (t) => {
  const p = fixture(t);
  const file = p.assistant.queuePathOf(p.assistant.assistantRecord("assistant-1"));
  // Two rows as a duplicate SPAWN finds them: `running`, naming a run that has already ended on the stored thread.
  // Row A still lists an OLDER thread that is live; row B names no live thread at all, and a live run's PROMPT names
  // the row in prose. The older check read `currentThread(task)` alone and saw neither. A thread the row carried is an
  // identity and still refuses; a number in a sentence is not, and no longer does (queue row 866). A SPAWN LINE in a
  // prompt is a different thing and does match (queue row 926) - that is the case pinned further down this file.
  const a = p.assistant.queueMutate("assistant-1", "add", { title: "land the chip lane", thread: "t-a-old" }).task;
  const b = p.assistant.queueMutate("assistant-1", "add", { title: "carry the export", thread: "t-b-dead" }).task;
  writeQueueFile(
    file,
    readQueueFile(file).tasks.map((row) => {
      if (row.id === a.id) return { ...row, state: "running", runId: "run_dead_a", threads: ["t-a-old", "t-a-new"] };
      if (row.id === b.id) return { ...row, state: "running", runId: "run_dead_b", threads: ["t-b-dead"] };
      return row;
    }),
  );
  standRun(p, { id: "job-dead-a", thread: "t-a-new", tree: p.held, status: "failed", runId: "run_dead_a" });
  standRun(p, { id: "job-live-a", thread: "t-a-old", tree: p.free });
  standRun(p, { id: "job-dead-b", thread: "t-b-dead", tree: p.held, status: "failed", runId: "run_dead_b" });
  standRun(p, { id: "job-live-b", thread: "t-b-other", tree: p.free, prompt: `row #${b.id} - work the export in another tree` });

  // The premise: nothing live stands on either row's CURRENT thread, which is exactly what made both rows read idle.
  const live = (thread) => p.jobs.list().some((j) => j.thread === thread && j.status === "running");
  assert.equal(live("t-a-new"), false, "row A's current thread holds a dead run");
  assert.equal(live("t-b-dead"), false, "row B's only stored thread holds a dead run");

  // A: the live run is on another thread the row has carried. The refusal names THAT thread, not the stored one,
  // and says the row check fired through that thread.
  const byThread = await ask(p, { task: a.id });
  assert.equal(byThread.body.ok, false, "a live run on an older thread of the row still refuses the SPAWN");
  assert.equal(byThread.body.checks[0].check, "row");
  assert.equal(byThread.body.checks[0].code, "task-live");
  assert.equal(byThread.body.checks[0].via, "thread");
  assert.match(byThread.body.reason, /task #\d+ already has a live run \(job job-live-a on thread t-a-old, running\)/);
  assert.match(byThread.body.reason, /row check fired: matched via a thread the row has carried/);
  assert.match(byThread.body.remedy, /wait for job job-live-a on thread t-a-old to end, or steer it/);
  assert.equal(`${byThread.body.reason}. ${byThread.body.remedy}.`, p.assistant.spawnTaskRefusal("assistant-1", a.id));

  // B: nothing on the row names the live run; its PROMPT carries the row id in a sentence. A number in prose is not an
  // identity: the assistant's own sweep turn names every row it writes about, so a text match refused the rows it
  // reported on. The row is startable, and the live run it does not own is not named as a refusal.
  const byPrompt = await ask(p, { task: b.id });
  assert.equal(byPrompt.body.ok, true, "a live run whose PROMPT carries the row id does not refuse the SPAWN");
  assert.equal(p.assistant.spawnTaskRefusal("assistant-1", b.id), null, "and the cut agrees with the pre-flight");
  assert.equal(byPrompt.body.checks.some((c) => c.code === "task-live"), false, "no live-run refusal was invented from text");
});

test("a live run in another tree that carries the row's TITLE SLUG is not the row's run, so the SPAWN is not refused", async (t) => {
  const p = fixture(t);
  const file = p.assistant.queuePathOf(p.assistant.assistantRecord("assistant-1"));
  // The row's stored thread and run are both dead, and the live job names the row only by the title slug a tree cut
  // from that title would carry. That was the second text link the row check read (queue row 771); queue row 866
  // removed it, because two rows can share a title and a brief can quote another tree's name. The row starts.
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "carry the export to the far dock", thread: "t-slug-dead" }).task;
  writeQueueFile(
    file,
    readQueueFile(file).tasks.map((r) => (r.id === row.id ? { ...r, state: "running", runId: "run_slug_dead", threads: ["t-slug-dead"] } : r)),
  );
  standRun(p, { id: "job-slug-dead", thread: "t-slug-dead", tree: p.held, status: "failed", runId: "run_slug_dead" });
  standRun(p, { id: "job-slug-live", thread: "t-slug-other", tree: p.free, prompt: "take the late shift on carry the export to the far dock, in another tree" });
  const evidence = { jobs: p.jobs.list() };
  assert.equal(evidence.jobs.some((j) => j.thread === "t-slug-dead" && j.status === "running"), false, "the stored thread holds only a dead run");
  assert.equal(/row\s*#?\d+|#\d+/.test(evidence.jobs.find((j) => j.id === "job-slug-live").prompt), false, "the live prompt carries no row id");

  const out = await ask(p, { task: row.id });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true, "a slug in another job's prompt is not this row's run");
  assert.equal(p.assistant.spawnTaskRefusal("assistant-1", row.id), null, "the cut agrees with the pre-flight");
});

test("a row that carries no thread is still refused when the live job says its cut was for that row", async (t) => {
  const p = fixture(t);
  // THE MEASURED SHAPE (queue row 926): the cut created a job, the panel bounced before the harvest linked the row, so
  // the row read queued with no thread while its run was alive. Nothing on the row names the run; the JOB does,
  // because `queueRow` is written in the same record that creates it, before the run is posted.
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "carry the row linkage" }).task;
  assert.equal(row.thread || null, null, "the premise: the row carries no current thread");
  assert.deepEqual(Array.isArray(row.threads) ? row.threads : [], [], "and no thread it has carried");
  standRun(p, { id: "job-cut-1", thread: "t-cut", tree: p.free, queueRow: row.id });
  const out = await ask(p, { task: row.id });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, false, "the live run the cut stamped for this row refuses a second dispatch");
  const check = out.body.checks[0];
  assert.equal(check.check, "row", "the row check fired, not the tree check");
  assert.equal(check.code, "task-live");
  assert.equal(check.via, "cut", "matched by the job's own cut stamp, not by a thread");
  assert.match(out.body.reason, /already has a live run \(job job-cut-1 on thread t-cut, running\)/);
  assert.match(out.body.reason, /row check fired: matched via the cut that carries this row/);
  assert.match(out.body.remedy, /wait for job job-cut-1 on thread t-cut to end, or steer it/);
  // The cut says the same words: one refusal, two callers.
  assert.equal(`${out.body.reason}. ${out.body.remedy}.`, p.assistant.spawnTaskRefusal("assistant-1", row.id));
});

test("a live job whose prompt carries a SPAWN line for the row is that row's run, with no thread and no cut stamp", async (t) => {
  const p = fixture(t);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "carry the export" }).task;
  assert.equal(row.thread || null, null, "the row names no thread");
  standRun(p, { id: "job-line-1", thread: "t-line", tree: p.free, prompt: `SPAWN #${row.id} proj | carry the export` });
  const out = await ask(p, { task: row.id });
  assert.equal(out.body.ok, false, "the SPAWN line in the live prompt is the row's own claim");
  assert.equal(out.body.checks[0].via, "prompt");
  assert.match(out.body.reason, /row check fired: matched via a SPAWN line in a run's prompt/);
  assert.equal(`${out.body.reason}. ${out.body.remedy}.`, p.assistant.spawnTaskRefusal("assistant-1", row.id));
});

test("a sweep turn that names forty rows in prose matches nothing, so the row still starts", async (t) => {
  const p = fixture(t);
  const rows = [];
  for (let i = 0; i < 40; i += 1) rows.push(p.assistant.queueMutate("assistant-1", "add", { title: `carry item ${i}` }).task);
  const row = rows[7];
  assert.equal(row.thread || null, null, "no thread on the row the sweep reports on");
  const named = rows.map((r) => `#${r.id}`).join(", ");
  standRun(p, { id: "job-sweep-1", thread: "t-sweep", tree: p.free, prompt: `sweep: these rows read queued and none of them names a run - ${named}` });
  assert.match(p.jobs.list().find((j) => j.id === "job-sweep-1").prompt, new RegExp(`#${row.id}(?!\\d)`), "the sweep really names the row");
  const out = await ask(p, { task: row.id });
  assert.equal(out.body.ok, true, "a number in a sweep's prose is not a claim on the row");
  assert.equal(p.assistant.spawnTaskRefusal("assistant-1", row.id), null, "and the cut agrees with the pre-flight");
});

test("the cut's own record carries the row, and the summary hands it to the row check", async (t) => {
  const p = fixture(t);
  // THE LINKAGE IS WRITTEN AT THE CUT (queue row 926): `jobRecord` puts `queueRow` on the record before the run is
  // posted, and `summary` is what the row check reads. This pins the two halves the fixture above stands on, so that
  // test cannot pass on a hand-built field the real cut never writes.
  const j = jobRecord({ opts: { queueRow: 926 }, prompt: "carry the row", thread: "t-cut-record", siblings: [], sessionId: "t-cut-record" });
  assert.equal(j.queueRow, 926, "the job record carries the row its cut was for");
  assert.equal(p.jobs.summary(j).queueRow, 926, "and the summary the row check reads carries it too");
  const noRow = jobRecord({ opts: {}, prompt: "a run with no row", thread: "t-no-row", siblings: [], sessionId: "t-no-row" });
  assert.equal(noRow.queueRow, null, "a run with no row says null, never an invented id");
  assert.equal(p.jobs.summary(noRow).queueRow, null);
});

test("a job another assistant cut for its own row of the same number is not this row's run", async (t) => {
  const p = fixture(t);
  // An id is a number in ONE assistant's queue: the cut stamp is scoped to the assistant whose queue holds the row,
  // or #926 in another queue would refuse this #926 forever.
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "carry the export" }).task;
  standRun(p, { id: "job-other-1", thread: "t-other", tree: p.free, queueRow: row.id, assistantId: "assistant-2" });
  const out = await ask(p, { task: row.id });
  assert.equal(out.body.ok, true, "another assistant's job for its own row is not this row's run");
});

test("a live run on the row's OWN stored thread still refuses, and the refusal names the row check", async (t) => {
  const p = fixture(t);
  const added = p.assistant.queueMutate("assistant-1", "add", { title: "carry the export", thread: "t-own" }).task;
  standRun(p, { id: "job-own-thread", thread: "t-own", tree: p.free, prompt: "words that name no row" });
  const out = await ask(p, { task: added.id });
  assert.equal(out.body.ok, false, "the thread the row carries is an identity, and it is live");
  assert.equal(out.body.checks[0].code, "task-live");
  assert.equal(out.body.checks[0].via, "thread");
  assert.match(out.body.reason, /row check fired: matched via a thread the row has carried/);
});

// THE MEASURED CASE (queue row 1143, reproduced from row #1142 on 2026-12-16): GET /api/assistant/spawn-check with a
// row and its project answered ok with an empty reason and an empty remedy, and the very NEXT cut of that row was
// refused because the row's files overlapped a LIVE tree's changes. The pre-flight asked the row check and the tree
// checks and never the cut's own file-overlap test, so the one tool built to know a refusal BEFORE the line gave a
// false green. The overlap is the cut's own `cutLaneCheck`, so this test compares the two answers character for
// character rather than only asserting a refusal.
function liveTreeHolding(p, { id = 9001, branch = "wtgui/being-written", dirtyFiles = [], commitFiles = [], thread = "t-1142", jobId = "job-1142" } = {}) {
  p.rows.push({ id, path: p.held, branch, live: true, project: "proj", dirtyFiles, commitFiles, untrackedFiles: [] });
  standRun(p, { id: jobId, thread, tree: p.held });
  return { id, branch, thread, jobId };
}

test("a row whose files overlap a live tree's changes is refused before the line, in the cut's own words (queue row 1143)", async (t) => {
  const p = fixture(t);
  // The #1142 shape: the row claims package.json, and a live tree holds it in its uncommitted diff.
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "make test:changed deterministic", files: ["package.json"] }).task;
  liveTreeHolding(p, { dirtyFiles: ["package.json"] });

  const out = await ask(p, { task: row.id });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, false, "the overlap that refuses the cut refuses the pre-flight too, not a green");
  const check = out.body.checks.find((c) => c.code === "tree_file_busy");
  assert.ok(check, `the cut's own overlap check fired: ${JSON.stringify(out.body.checks)}`);
  assert.match(out.body.reason, new RegExp(`the cut #${row.id} would touch package\\.json( \\(from the row's files field\\))?, and the live tree`));
  assert.match(out.body.reason, /already holds it \(thread t-1142 is working there\)/);
  assert.match(out.body.remedy, /wait for thread t-1142 to end and land wtgui\/being-written first, then cut/);
  assert.equal(out.body.task, String(row.id), "the response shape is kept");

  // The SAME sentence, not a paraphrase: `spawnCheck` answers with the cut's own `cutLaneCheck` over the same row.
  const cutRow = readQueueFile(p.assistant.queuePathOf(p.assistant.assistantRecord("assistant-1"))).tasks.find((r) => r.id === row.id);
  const cut = await p.assistant.cutLaneCheck({ taskRow: cutRow, taskId: row.id, project: "proj" });
  assert.equal(cut?.code, "tree_file_busy", "the cut refuses the same row and the same live tree");
  assert.equal(out.body.reason, cut.reason, "the pre-flight's reason IS the cut's reason");
  assert.equal(out.body.remedy, cut.remedy, "and its remedy IS the cut's remedy");
});

test("the overlap test reads a bare directory as a prefix, so `tools` covers tools/test-changed.mjs (queue row 1143)", async (t) => {
  const p = fixture(t);
  // A row that claims a DIRECTORY, and a live tree whose own commits change one file under it. The cut reads the
  // directory as a prefix (lib/queue-files.js `filesIntersect`), so the check must read it the same way.
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "make the runner deterministic", files: ["tools"] }).task;
  liveTreeHolding(p, { branch: "wtgui/live-tools", commitFiles: ["tools/test-changed.mjs"], thread: "t-tools", jobId: "job-tools" });

  const out = await ask(p, { task: row.id });
  assert.equal(out.body.ok, false, "a directory claim overlaps the file under it, exactly as it does at the cut");
  assert.match(out.body.reason, new RegExp(`the cut #${row.id} would touch tools( \\(from the row's files field\\))?, and the live tree`));
  assert.match(out.body.remedy, /wait for thread t-tools to end and land wtgui\/live-tools first, then cut/);
});

test("the same row reads ok once the holding tree retires (queue row 1143)", async (t) => {
  const p = fixture(t);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "make test:changed deterministic", files: ["package.json"] }).task;
  const holder = liveTreeHolding(p, { dirtyFiles: ["package.json"] });
  const held = await ask(p, { task: row.id });
  assert.equal(held.body.ok, false, "the premise: the live tree holds the file");

  // The tree retires: the run that held it has ended. The row's files still overlap what that tree wrote, but nothing
  // is working there any more, so the cut takes the row and the pre-flight must agree.
  p.jobs.jobs.get(holder.jobId).status = "done";
  const free = await ask(p, { task: row.id });
  assert.equal(free.body.ok, true, `a retired tree holds nothing: ${JSON.stringify(free.body.checks)}`);
  assert.equal(free.body.checks.some((c) => c.code === "tree_file_busy"), false, "no overlap is reported against a settled run");
  assert.equal(await p.assistant.cutLaneCheck({ taskRow: readQueueFile(p.assistant.queuePathOf(p.assistant.assistantRecord("assistant-1"))).tasks.find((r) => r.id === row.id), taskId: row.id, project: "proj" }), null, "the cut agrees");
});

test("a tree a live run holds is refused, naming the holder and the free tree", async (t) => {
  const p = fixture(t);
  standRun(p, { id: "job-5962", thread: "t-hold", tree: p.held });
  const out = await ask(p, { tree: p.held });
  assert.equal(out.body.ok, false);
  assert.equal(out.body.checks[0].code, "tree_busy");
  assert.match(out.body.reason, /already has a live run \(job-5962 on thread t-hold, running\)/);
  assert.match(out.body.remedy, /wait for job job-5962 on thread t-hold to end, steer it, or name a free tree/);
  assert.deepEqual(
    { id: out.body.treeState.holder.id, thread: out.body.treeState.holder.thread, dead: out.body.treeState.holder.dead },
    { id: "job-5962", thread: "t-hold", dead: false },
    "the live run holding the tree is a fact on the answer, not only in the sentence",
  );
  // The SAME words the cut refuses with: lib/jobs.js builds its 409 from this module, so this comparison is the
  // proof that the route cannot answer differently from the cut.
  await assert.rejects(
    () => p.jobs.create({ prompt: "a second worker in a held tree", thread: "t-second", existing: true, cwd: p.held }),
    (err) => {
      assert.equal(err.code, "tree_busy");
      assert.equal(err.message, `${out.body.reason}. ${out.body.remedy}.`);
      return true;
    },
  );
});

test("a tree that still holds unlanded commits is reported, with the branch and the count, and is not a refusal", async (t) => {
  const p = fixture(t);
  // The scanned row the board would hold for a tree whose branch carries two commits main does not have.
  p.rows.push({ path: p.held, branch: "wtgui/land-the-review-chip-lane-58597e", ahead: 2, dirty: 0, untracked: 0, project: "proj", verdict: "UNMERGED (2 commits)" });
  const out = await ask(p, { tree: p.held });
  assert.equal(out.body.ok, true, "the cut allows a SPAWN into a tree with unlanded work - the reuse rule may even pick it");
  assert.equal(out.body.checks[0].code, "tree-unlanded");
  assert.match(out.body.reason, /still holds work of its own: its branch wtgui\/land-the-review-chip-lane-58597e carries 2 unlanded commits that main does not have/);
  assert.match(out.body.remedy, /land wtgui\/land-the-review-chip-lane-58597e first, or start the worker here and tell its brief the branch already carries 2 unlanded commits/);
});

test("a tree the board reads MERGED is not reported as holding work, but is warned by name as a landed tree", async (t) => {
  const p = fixture(t);
  p.rows.push({ path: p.held, branch: "wtgui/landed", ahead: 3, dirty: 0, untracked: 0, project: "proj", verdict: "MERGED (3 commits)" });
  const out = await ask(p, { tree: p.held });
  assert.equal(out.body.ok, true, "no queue row is carried, so this is a warning rather than a refusal");
  const codes = out.body.checks.map((c) => c.code);
  assert.equal(codes.includes("tree-unlanded"), false, "a landed branch is a tree to sweep, not a tree holding work");
  assert.deepEqual(codes, ["tree_landed"], "and it is warned by name: an unrelated new row must not be cut here");
  assert.match(out.body.reason, /is already finished \(MERGED \(3 commits\), branch wtgui\/landed, 3 commits ahead of main\)/);
  assert.match(out.body.reason, /inherit that tree's initiative attachment, which it never earned/);
});

test("a done row and a row in another assistant's queue are refused with their own fix", async (t) => {
  const p = fixture(t);
  const done = p.assistant.queueMutate("assistant-1", "add", { title: "the finished one" }).task;
  p.assistant.queueMutate("assistant-1", "state", { id: done.id, state: "done", by: "assistant" });
  const first = await ask(p, { task: done.id });
  assert.equal(first.body.checks[0].code, "task-done");
  assert.match(first.body.remedy, /requeue it first \(queue action state queued with a reason\)/);

  const other = { id: "assistant-2", name: "Assistant 2" };
  p.assistant.assistants.push(other);
  writeQueueFile(p.assistant.queuePathOf(other), [{ id: 613, title: "assistant 2's own row", state: "queued", files: [] }]);
  const foreign = await ask(p, { task: 613 });
  assert.equal(foreign.body.ok, false, "ids are per queue: #613 is not Assistant #1's row");
  assert.equal(foreign.body.checks[0].code, "task-foreign");
  assert.match(foreign.body.reason, /task #613 is in Assistant 2's queue, not Assistant #1's/);
  assert.match(foreign.body.remedy, /write the SPAWN on Assistant 2's thread/);
});

// A CLOSED ROW IN ANOTHER QUEUE CONTENDS FOR NOTHING (queue row 1369). Measured 2026-12-21: #1366, #1367, #1369 and
// #1370 each existed as a DONE row in Assistant #2's queue and as a live row in Assistant #3's, and the check answered
// "names a row in more than one other queue" with the finished row printed as a contender. An id is ambiguous only
// when two OPEN rows would both answer to it; a done row is history, and the asking assistant's own row is what its
// cut resolves either way.
test("a closed row in another queue contends for nothing, and only two OPEN rows are ambiguous", async (t) => {
  const p = fixture(t);
  const two = { id: "assistant-2", name: "Assistant 2" };
  const three = { id: "assistant-3", name: "Assistant 3" };
  p.assistant.assistants.push(two, three);

  writeQueueFile(p.assistant.queuePathOf(two), [{ id: 1366, title: "a rule summary rewrite", state: "done", files: [] }]);
  writeQueueFile(p.assistant.queuePathOf(three), [{ id: 1366, title: "row window page proof", state: "queued", files: [], worktree: p.free }]);

  const foreign = await ask(p, { task: 1366 });
  assert.equal(foreign.body.ok, false, "an id in another queue is still not Assistant #1's row");
  assert.equal(foreign.body.checks[0].code, "task-foreign");
  assert.match(foreign.body.reason, /task #1366 is in Assistant 3's queue/, "the OPEN row is the one named");
  assert.doesNotMatch(foreign.body.reason, /more than one other queue/, "one open row is not an ambiguity");
  assert.doesNotMatch(foreign.body.reason, /Assistant 2/, "and the done row is not printed as a contender");

  // Both closed: nothing contends, so the answer says the row is missing here and that the other copy is finished.
  writeQueueFile(p.assistant.queuePathOf(three), [{ id: 1366, title: "row window page proof", state: "done", files: [] }]);
  const bothDone = await ask(p, { task: 1366 });
  assert.equal(bothDone.body.checks[0].code, "task-missing");
  assert.match(bothDone.body.reason, /no task #1366 in Assistant #1's queue/);
  assert.match(bothDone.body.reason, /reads done, so it contends for nothing and is not the row this line means/);

  // Two OPEN rows: the ambiguity is real, and both are named with their trees.
  writeQueueFile(p.assistant.queuePathOf(two), [{ id: 1366, title: "a rule summary rewrite", state: "queued", files: [] }]);
  writeQueueFile(p.assistant.queuePathOf(three), [{ id: 1366, title: "row window page proof", state: "queued", files: [] }]);
  const clash = await ask(p, { task: 1366 });
  assert.equal(clash.body.checks[0].code, "task-foreign");
  assert.match(clash.body.reason, /names a row in more than one other queue/);
  assert.match(clash.body.reason, /Assistant 2's queue/);
  assert.match(clash.body.reason, /Assistant 3's queue/);

  // The asking assistant's own row is what its cut resolves, whatever the other queues hold.
  for (const id of ["assistant-2", "assistant-3"]) {
    const mine = await ask(p, { task: 1366, assistantId: id, tree: p.free });
    assert.doesNotMatch(String(mine.body.reason || ""), /more than one other queue|is in Assistant \d's queue/, `${id} reads its own row: ${mine.body.reason}`);
  }
});

test("the route is read only: it writes nothing, starts nothing and changes no state", async (t) => {
  const p = fixture(t);
  const row = p.assistant.queueMutate("assistant-1", "add", { title: "carry the docs" }).task;
  p.assistant.queueMutate("assistant-1", "state", { id: row.id, state: "parked", reason: "waiting" });
  standRun(p, { id: "job-1", thread: "t-1", tree: p.held });
  const file = p.assistant.queuePathOf(p.assistant.assistantRecord("assistant-1"));
  const before = readFileSync(file, "utf8");
  const jobsBefore = [...p.jobs.jobs.keys()].sort();
  const out = await ask(p, { task: row.id, tree: p.held });
  assert.equal(out.body.ok, false);
  assert.equal(readFileSync(file, "utf8"), before, "the queue file is byte-identical");
  assert.deepEqual([...p.jobs.jobs.keys()].sort(), jobsBefore, "no job was created");
  assert.equal([...p.jobs.jobs.values()].filter((j) => String(j.origin?.kind || "").includes("spawn-check")).length, 0);
  assert.equal(readQueueFile(file).tasks.find((x) => x.id === row.id).state, "parked", "the row is still parked");
});

test("the wire refuses a call that names neither a row nor a tree, and a task that is not a number", async (t) => {
  const p = fixture(t);
  const bare = await ask(p, {});
  assert.equal(bare.status, 400);
  assert.equal(bare.body.ok, false);
  assert.match(bare.body.error, /pass line=<a raw SPAWN line>, task=<id>, tree=<path>, or both/);
  const bad = await ask(p, { task: "row-184" });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /task is a queue row id \(a whole number/);
  const denied = await ask(p, { task: "1", token: "wrong" });
  assert.equal(denied.status, 403);
});

test("a project or a tree the cut would not resolve is answered as a refusal with a fix", async (t) => {
  const p = fixture(t);
  const unknown = await ask(p, { task: "1", project: "no-such-project" });
  assert.equal(unknown.body.ok, false);
  assert.match(unknown.body.reason, /unknown project: no-such-project/);
  assert.match(unknown.body.remedy, /name a project the panel has/);
  const gone = await ask(p, { tree: path.join(p.dir, "deleted-tree"), project: "proj" });
  assert.equal(gone.body.ok, false);
  assert.match(gone.body.reason, /does not exist or is not a directory/);
  assert.match(gone.body.remedy, /write SPAWN without IN to cut a new tree/);
});

// ---------------------------------------------------------------------------------------------
// A NAMED TREE is MEASURED, not read off a board card (queue row 419).
//
// The 2026-11-28 defect: two SPAWN IN lines named trees carrying 70+ unlanded commits and uncommitted files,
// spawn-check answered ok for them, and the panel refused the cut only after each line was written. The route now
// asks git - the same `jobs.treeFitness` the cut refuses on - so the counts are in the answer and `ok` cannot be
// true for a tree the cut refuses a beat later.
// ---------------------------------------------------------------------------------------------

function gitRepo(p) {
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  const run = (dir, ...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  run(p.checkout, "init", "-q", "-b", "main");
  writeFileSync(path.join(p.checkout, "README.md"), "seed\n");
  run(p.checkout, "add", "-A");
  run(p.checkout, "commit", "-q", "-m", "seed");
  return run;
}

test("a named tree that is ahead of main and dirty answers ok with a warning that names every file (queue row 989)", async (t) => {
  const p = fixture(t);
  const run = gitRepo(p);
  const tree = slash(path.join(p.dir, "fit-dirty"));
  run(p.checkout, "worktree", "add", "-q", "-b", "wtgui/fit-dirty", tree);
  for (let i = 1; i <= 3; i += 1) run(tree, "commit", "-q", "--allow-empty", "-m", `unlanded ${i}`);
  writeFileSync(path.join(tree, "dirty-one.txt"), "one\n");
  writeFileSync(path.join(tree, "dirty-two.txt"), "two\n");
  // A TRACKED file, modified: its porcelain line is ` M path`, and the first line of the status would lose its
  // leading space to a trimming read - the path came back as `EADME.md` before the raw read (queue row 989).
  writeFileSync(path.join(tree, "README.md"), "the tree's own edit\n");
  assert.equal(run(tree, "rev-list", "--count", "main..HEAD").trim(), "3", "the fixture tree is genuinely ahead");
  assert.equal(run(tree, "status", "--porcelain").trim().split(String.fromCharCode(10)).length, 3, "and genuinely dirty");

  const out = await ask(p, { tree });
  assert.equal(out.status, 200);
  // THE SPAWN PROCEEDS (queue row 989): uncommitted files are where an interrupted run stopped, so the answer is ok
  // with a warning, never a refusal.
  assert.equal(out.body.ok, true, "a dirty tree with no live run passes the pre-flight");
  assert.deepEqual(
    out.body.checks.filter((c) => c.allowed !== true),
    [],
    "no refusal was raised for dirt alone",
  );
  const warning = out.body.checks.find((c) => c.code === "tree_dirty");
  assert.ok(warning, `the dirty warning is in the answer: ${JSON.stringify(out.body.checks)}`);
  assert.equal(warning.allowed, true, "it is a NOTE, so no caller can classify it as the refusal");
  assert.deepEqual(warning.files, ["README.md", "dirty-one.txt", "dirty-two.txt"], "the files are on the answer as well as in words");
  assert.match(warning.reason, /3 uncommitted files/);
  assert.match(warning.reason, /README\.md, dirty-one\.txt, dirty-two\.txt/, "the warning NAMES the files, the first tracked one included");
  assert.match(warning.reason, /WARNED, not refused/);
  assert.match(warning.remedy, /the files stay, and the new worker reads/);
  assert.equal(out.body.reason, warning.reason, "the note is the answer's own reason");
  // The machine-readable half: quoted numbers, the paths, and which read produced them.
  assert.deepEqual(
    { read: out.body.treeState.read, source: out.body.treeState.source, ahead: out.body.treeState.ahead, dirty: out.body.treeState.dirty, branch: out.body.treeState.branch },
    { read: true, source: "git", ahead: 3, dirty: 3, branch: "wtgui/fit-dirty" },
  );
  assert.deepEqual(out.body.treeState.files, ["README.md", "dirty-one.txt", "dirty-two.txt"]);
  // The cut's own gate for the same facts answers null, which is why the SPAWN that follows is not refused.
  assert.equal(
    treeFitnessRefusal({ path: tree, branch: "wtgui/fit-dirty", dirty: 3, ahead: 3, behind: 0, main: "main" }),
    null,
    "the cut allows the same tree the pre-flight allowed",
  );
});

test("a clean tree ahead of main answers with its count and the cut's allowance", async (t) => {
  const p = fixture(t);
  const run = gitRepo(p);
  const tree = slash(path.join(p.dir, "fit-ahead"));
  run(p.checkout, "worktree", "add", "-q", "-b", "wtgui/fit-ahead", tree);
  for (let i = 1; i <= 7; i += 1) run(tree, "commit", "-q", "--allow-empty", "-m", `unlanded ${i}`);

  const out = await ask(p, { tree });
  assert.equal(out.body.ok, true, "the cut allows a tree with unlanded work");
  const work = out.body.checks.find((c) => c.code === "tree-unlanded");
  assert.ok(work, `the unlanded work is reported: ${JSON.stringify(out.body.checks)}`);
  assert.match(work.reason, /its branch wtgui\/fit-ahead carries 7 unlanded commits that main does not have/);
  assert.equal(work.allowed, true, "the fact is marked as a NOTE, so no caller can classify it as a refusal");
  assert.deepEqual(
    out.body.checks.filter((c) => c.allowed !== true),
    [],
    "a clean tree with unlanded commits carries no refusal at all",
  );
  assert.equal(out.body.treeState.ahead, 7);
  assert.equal(out.body.treeState.dirty, 0);
  assert.equal(out.body.treeState.source, "git");
});

// ---------------------------------------------------------------------------------------------
// QUEUE ROW 727: the other three answers are UNCHANGED.
//
// A clean tree carrying unlanded commits is REPORTED (ok true, a `tree-unlanded` note). A STALE base still refuses,
// and so does a live run standing in the tree: the marker that lets the work note through must not let anything else
// through, and a turnover landing on its own container is the case those guards exist for. Dirt is a warning now
// (queue row 989), so it is the stale half and the holder that are pinned here.
// ---------------------------------------------------------------------------------------------

test("a clean tree far behind main still refuses, and unlanded commits ride as evidence rather than as the reason", async (t) => {
  const p = fixture(t);
  const run = gitRepo(p);
  const tree = slash(path.join(p.dir, "fit-stale"));
  run(p.checkout, "worktree", "add", "-q", "-b", "wtgui/fit-stale", tree);
  // Fifty commits is the written-down line (`TRIVIAL_BEHIND`): a same-day drift is normal, a tree a week stale is not.
  for (let i = 1; i <= 51; i += 1) run(p.checkout, "commit", "-q", "--allow-empty", "-m", `main moves ${i}`);
  assert.equal(run(tree, "rev-list", "--count", "HEAD..main").trim(), "51", "the fixture tree is genuinely far behind");
  assert.equal(run(tree, "status", "--porcelain").trim(), "", "and genuinely clean");

  const out = await ask(p, { tree });
  assert.equal(out.body.ok, false, "far behind still refuses: a worker there would commit onto a dead base");
  const fitness = out.body.checks.find((c) => c.check === "tree");
  assert.ok(fitness, `the fitness refusal is in the answer: ${JSON.stringify(out.body.checks)}`);
  assert.equal(fitness.code, "tree_stale");
  assert.match(fitness.reason, /trails main by 51 commits/);
  assert.equal(fitness.allowed, undefined, "a refusal carries no note marker");
  assert.equal(out.body.reason, fitness.reason, "the obstacle, not a note, is the answer");
  assert.equal(out.body.checks.some((c) => c.code === "tree-unlanded"), false, "a refused tree is not also sold as merely busy");
});

test("a tree a live run stands in still refuses, and says it also carries unlanded commits", async (t) => {
  const p = fixture(t);
  const run = gitRepo(p);
  const tree = slash(path.join(p.dir, "fit-held"));
  run(p.checkout, "worktree", "add", "-q", "-b", "wtgui/fit-held", tree);
  for (let i = 1; i <= 4; i += 1) run(tree, "commit", "-q", "--allow-empty", "-m", `unlanded ${i}`);
  standRun(p, { id: "job-7271", thread: "t-held-work", tree });

  const out = await ask(p, { tree });
  assert.equal(out.body.ok, false, "the one-live-run guard is untouched: a second worker on one tree refuses");
  assert.equal(out.body.checks[0].code, "tree_busy");
  assert.match(out.body.reason, /already has a live run \(job-7271 on thread t-held-work, running\)/);
  assert.match(out.body.remedy, /wait for job job-7271 on thread t-held-work to end/);
  assert.deepEqual(
    { ahead: out.body.treeState.ahead, dirty: out.body.treeState.dirty, holder: out.body.treeState.holder?.id },
    { ahead: 4, dirty: 0, holder: "job-7271" },
    "the counts travel on the answer even when the tree is refused, so the refusal is not the only evidence",
  );
  assert.equal(
    out.body.checks.some((c) => c.code === "tree-unlanded"),
    true,
    "the work is still reported beside the holder, and it is what treeState quotes",
  );
  assert.equal(
    out.body.checks.filter((c) => c.allowed !== true).map((c) => c.code).includes("tree-unlanded"),
    false,
    "but it is marked as a note, so the holder stays the only refusal",
  );
});

test("the unlanded-work note's own doc matches what it answers", async (t) => {
  const p = fixture(t);
  const run = gitRepo(p);
  const tree = slash(path.join(p.dir, "fit-note"));
  run(p.checkout, "worktree", "add", "-q", "-b", "wtgui/fit-note", tree);
  run(tree, "commit", "-q", "--allow-empty", "-m", "one unlanded commit");

  const out = await ask(p, { tree });
  const work = out.body.checks.find((c) => c.code === "tree-unlanded");
  assert.ok(work, "the note is reported for one commit");
  // The doc block says a note, and the answer says a note: `allowed` is the marker, and the sentence says N and the
  // branch so a brief can be written against the tree without a second read.
  assert.equal(work.allowed, true);
  assert.equal(work.check, "work");
  assert.match(work.reason, /still holds work of its own: its branch wtgui\/fit-note carries 1 unlanded commit that main does not have/);
  // The remedy names BOTH honest routes, and starting here is one of them: a turnover landing runs on the container
  // it owns, so the note must not read as "do not start here" (queue row 727, item 3).
  assert.match(work.remedy, /land wtgui\/fit-note first, or start the worker here and tell its brief the branch already carries 1 unlanded commit/);
  // Nothing else is wrong with this tree, so the note is the whole answer and `ok` is the cut's own word.
  assert.equal(out.body.ok, true);
  assert.equal(out.body.reason, work.reason);
  assert.equal(out.body.remedy, work.remedy);
});
