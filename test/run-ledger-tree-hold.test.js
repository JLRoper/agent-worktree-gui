// ABSENCE FROM THE JOB STORE MUST STOP MEANING FREE (queue row 1265).
//
// MEASURED FROM THE OUTSIDE ON 2026-12-18. The panel booted at 13:44Z onto a jobs.json that carried only two cancelled
// records from 12:42, while the gateway was still executing two runs it had posted. At 13:47Z `/api/jobs` answered
// with those two cancelled records and nothing else, so both worktrees read FREE - and a second worker was SPAWNed
// into each. Two agents in one tree, the failure this panel exists to prevent, with nobody bypassing a check: the
// store said free and it was not.
//
// The fix these three tests pin, in the row's own words:
//
//   1. A RUN THE GATEWAY IS EXECUTING IS NEVER DROPPED FROM THE PANEL'S HOLD ON ITS TREE. The run ledger records every
//      run this panel posts, synchronously, before the card is written; the cut asks the runs API about that record
//      when the job store has none, and REFUSES BY NAME while the run is alive. Driven here by creating a job, removing
//      its record from the store exactly as a trim or a lost snapshot would, and asking the cut for the same tree.
//
//   2. THE PANEL SAYS WHICH SOURCE ANSWERED AND WHAT IT FOUND. `spawnCheck` serves a `liveness` block beside
//      `treeState`: `{tree, source, found}` where `source` is the job store or the runs API. Driven twice over one
//      tree - once while the card is there, once after the record is removed - and both answers are asserted.
//
//   3. A RUN TRIMMED AFTER IT ENDED DOES NOT HOLD ITS TREE FOR EVER. The same record, with the gateway now answering
//      `completed`: the read-only pre-flight reports the stale entry and says the tree is free, the cut RELEASES the
//      entry and takes the tree, and the ledger file no longer carries it.
//
// WHAT IS DRIVEN: the shipped `Jobs` store and the shipped `Assistant#spawnCheck`, over a temp store and a stub Runs
// API on an ephemeral port. The live panel on :7331 and the live gateway on :8642 are never touched.
//
//   node --test test/run-ledger-tree-hold.test.js
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Assistant } from "../lib/assistant.js";
import { Jobs } from "../lib/jobs.js";

const dir = mkdtempSync(path.join(tmpdir(), "wtgui-run-ledger-"));
const slash = (p) => String(p ?? "").replace(/\\/g, "/");
const treeA = path.join(dir, "tree-a");
const treeB = path.join(dir, "tree-b");
// The four trees queue row 1329 measured, by their own names, so the restart test reads as the report does.
const deadTrees = ["tree-dead-1", "tree-dead-2", "tree-dead-3", "tree-dead-4"].map((name) => path.join(dir, name));
for (const d of [treeA, treeB, ...deadTrees]) mkdirSync(d, { recursive: true });

// ---- the stub Runs API --------------------------------------------------------------------------------
// `runs` is the gateway's own memory: a run id in it answers with its status, an id that is not is a 404. The POST
// route admits a new run and stamps it running, which is what a real gateway does. Every SSE stream is held open, so
// a card created here stays live until the test says the run ended.
function makeStub() {
  const state = { runs: new Map(), submitted: [], status: [], seq: 0, streams: [] };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://stub");
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] === "v1" && parts[1] === "capabilities") {
      return json(res, 200, { version: "run-ledger-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_cwd: true } });
    }
    if (parts[0] === "v1" && parts[1] === "runs" && parts.length === 2 && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        state.seq += 1;
        const id = `run_stub_${state.seq}`;
        state.submitted.push({ id, body: raw ? JSON.parse(raw) : {} });
        state.runs.set(id, { status: "running" });
        json(res, 200, { run_id: id, status: "running" });
      });
      return;
    }
    if (parts[0] === "v1" && parts[1] === "runs" && parts.length >= 3) {
      const id = decodeURIComponent(parts[2]);
      if (parts[3] === "events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": attached\n\n");
        const timer = setInterval(() => res.write(": hold\n\n"), 400);
        state.streams.push(timer);
        req.on("close", () => clearInterval(timer));
        return;
      }
      state.status.push(id);
      const answer = state.runs.get(id);
      if (!answer) return json(res, 404, { error: { message: "Run not found", code: "run_not_found" } });
      return json(res, 200, { run_id: id, ...answer });
    }
    return json(res, 404, { error: { message: "not found" } });
  });
  return {
    state,
    server,
    listen: () => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`))),
    set: (id, body) => state.runs.set(id, body),
    close: () =>
      new Promise((resolve) => {
        for (const t of state.streams) clearInterval(t);
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

let seq = 0;
// One panel: a real Jobs over a temp store, a real Assistant over it, and the stub gateway. `jobs` and `assistant`
// share the SAME store, which is the actual wiring (server.js passes its own Jobs into the Assistant).
//
// EACH PANEL GETS ITS OWN DIRECTORY. The run ledger lives beside the job store, as it does on a real panel, so two
// panels sharing a directory would share a ledger - and a test that did that would be proving the guard against
// another test's run instead of its own.
async function boot(t) {
  seq += 1;
  const stub = makeStub();
  const url = await stub.listen();
  const home = path.join(dir, `panel-${seq}`);
  mkdirSync(home, { recursive: true });
  const store = path.join(home, "jobs.json");
  const assistantFile = path.join(home, "assistant.json");
  const logs = [];
  const jobs = new Jobs({
    config: { jobsFile: store, defaultCwd: dir, assistantCwd: path.join(home, "assistant-cwd"), apiServer: { url, key: "test-key" } },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
  });
  const assistant = new Assistant({
    config: { jobsFile: store, assistantFile, defaultCwd: dir, apiServer: { url, key: "test-key" } },
    jobs,
    getProjects: () => [],
    getRows: () => [],
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
  });
  const made = [];
  t.after(async () => {
    // Every card this test created, whether or not its record is still in the store: the timers and the SSE
    // subscription outlive the map entry, and a test that leaves them running never exits.
    for (const j of [...jobs.jobs.values(), ...made]) {
      clearTimeout(j.timer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* already closed */
      }
    }
    clearInterval(jobs.titleSweep);
    clearInterval(jobs.approvalSweep);
    clearInterval(jobs.ownerSweep);
    clearTimeout(jobs.persistTimer);
    try {
      jobs.close("test teardown");
    } catch {
      /* already closed */
    }
    await stub.close();
  });
  return { jobs, assistant, stub, store, url, logs, made };
}

// A SECOND PANEL OVER THE SAME FILES: a fresh process's memory, the same job store and the same run ledger. That is
// exactly what a restart is to the checks that read those two files, and it is how the four blocked trees are proved.
function reopen(t, { store, url, logs = [] }) {
  const home = path.dirname(store);
  const jobs = new Jobs({
    config: { jobsFile: store, defaultCwd: dir, assistantCwd: path.join(home, "reopened-assistant"), apiServer: { url, key: "test-key" } },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
  });
  const assistant = new Assistant({
    config: { jobsFile: store, assistantFile: path.join(home, "assistant.json"), defaultCwd: dir, apiServer: { url, key: "test-key" } },
    jobs,
    getProjects: () => [],
    getRows: () => [],
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
  });
  const made = [];
  t.after(async () => {
    for (const j of [...jobs.jobs.values(), ...made]) {
      clearTimeout(j.timer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* already closed */
      }
    }
    clearInterval(jobs.titleSweep);
    clearInterval(jobs.approvalSweep);
    clearInterval(jobs.ownerSweep);
    clearTimeout(jobs.persistTimer);
    try {
      jobs.close("test teardown");
    } catch {
      /* already closed */
    }
  });
  return { jobs, assistant, made, logs };
}

// Create one live run in a named tree, and hand back the record. `existing` is the SPAWN IN shape, which is the one
// whose tree the cut refuses a second worker on.
async function startInTree(jobs, tree, { prompt = "work in this tree" } = {}) {
  await jobs.create({ prompt, existing: true, cwd: tree, ownerPath: tree, worktreePath: tree, branch: `wtgui/${path.basename(tree)}-aaaa11` });
  const job = [...jobs.jobs.values()].find((j) => String(j.worktreePath || "") === tree) || [...jobs.jobs.values()].pop();
  return job;
}

after(() => rmSync(dir, { recursive: true, force: true }));

// ---- 1. the record is removed while the run is alive, and the tree is STILL refused --------------------------
test("a job whose record is removed while its gateway run is alive still refuses a second spawn in its tree", async (t) => {
  const { jobs, stub, made, logs } = await boot(t);
  const job = await startInTree(jobs, treeA);
  made.push({ ...job });
  const runId = String(job.runId || "");
  assert.match(runId, /^run_stub_/, "the stub gateway admitted the run");
  assert.equal(job.status, "running", "and the card reads running");

  // THE LEDGER WROTE ITS ENTRY AT ACCEPT, before the card was emitted.
  const held = jobs.heldRunsInTree(treeA);
  assert.equal(held.length, 1, "one ledger entry names the tree");
  assert.equal(held[0].runId, runId, "and it names the run");
  assert.equal(held[0].thread, job.thread, "and the thread");
  assert.equal(jobs.runLedgerState().count, 1, "GET /api/stats would serve it");

  // THE TRIM. This is what a KEEP_JOBS slice, a clear, or a store replaced by an older snapshot does to a record: the
  // card is gone from the store the read paths use, and nothing else changes.
  jobs.jobs.delete(job.id);
  assert.equal(jobs.list().length, 0, "the job store has no record of the run any more");
  assert.equal(jobs.heldRunsInTree(treeA).length, 1, "the ledger still holds its tree");

  // THE SECOND SPAWN, refused by name, from the SOURCE THAT ANSWERED rather than from the empty store.
  await assert.rejects(
    () => jobs.create({ prompt: "a second worker for the same tree", existing: true, cwd: treeA, ownerPath: treeA, worktreePath: treeA }),
    (err) => {
      assert.equal(err.code, "tree_busy", "the cut refuses a held tree with the same code it always has");
      assert.equal(err.reasonCode, "tree_held_by_run", "and names the ledger as the reason");
      assert.equal(err.statusCode || err.status, 409, "as a 409");
      assert.match(err.reason, /the store names no card for it/, `the sentence says the store had nothing (${err.reason})`);
      assert.match(err.reason, /runs API says .* is running/, "and quotes the runs API's own finding");
      assert.match(err.reason, /judged live by the runs API status field: running/, "and names the field that judged it live");
      assert.equal(err.holder.runId, runId, "the holder is the run the store forgot");
      assert.equal(err.holder.source, "runs API", "and the answer says which source it came from");
      assert.match(err.remedy, new RegExp(`/v1/runs/${runId}/stop`), "the remedy names the run's own stop route");
      return true;
    },
  );
  // The refusal asked the runs API about the run, which is the whole point: the store cannot answer, so the second
  // source has to.
  assert.ok(stub.state.status.includes(runId), "the refusal was built on a real GET /v1/runs/<id>");
  assert.ok(!logs.some((l) => /could not write/.test(l)), "the ledger wrote its file at accept without an error");
  assert.equal(jobs.list().length, 0, "nothing was created by the refused cut");
});

// ---- 2. the panel says which source answered, and what it found ---------------------------------------------
test("the spawn pre-flight says which source answered about the tree and what it found", async (t) => {
  const { jobs, assistant, made } = await boot(t);
  const job = await startInTree(jobs, treeB);
  made.push({ ...job });

  // FROM THE JOB STORE, while the card is there.
  const fromStore = await assistant.spawnCheck({ tree: treeB });
  assert.equal(fromStore.ok, false, "a live card refuses the tree");
  assert.equal(fromStore.liveness.source, "job store", "and says the job store answered");
  assert.equal(fromStore.liveness.found.job, job.id, "naming the card it found");
  assert.equal(fromStore.liveness.found.runId, job.runId, "and its run");
  assert.equal(fromStore.liveness.found.status, "running", "and the status the card carries");
  assert.equal(fromStore.liveness.found.ended, false, "a live card is not an ended run");
  assert.equal(fromStore.treeState.holder.source, "job store", "treeState names the same source");

  // FROM THE RUNS API, after the record is removed. The store has nothing; the ledger has the run, and the gateway
  // says it is still going.
  jobs.jobs.delete(job.id);
  const fromRuns = await assistant.spawnCheck({ tree: treeB });
  assert.equal(fromRuns.ok, false, "the tree is still refused");
  assert.equal(fromRuns.liveness.source, "runs API", "and the answer says the runs API answered");
  assert.equal(fromRuns.liveness.found.runId, job.runId, "naming the run the ledger remembered");
  assert.equal(fromRuns.liveness.found.thread, job.thread, "and its thread");
  assert.equal(fromRuns.liveness.found.status, "running", "and what the runs API found");
  assert.equal(fromRuns.liveness.found.jobStore, "no live record", "and what the job store had, which is nothing");
  const refusal = (fromRuns.checks || []).find((c) => c.code === "tree_held_by_run");
  assert.ok(refusal, "the answer carries the held-run refusal by code");
  assert.equal(refusal.source, "runs API", "the check names its own source");
  assert.equal(refusal.found.runId, job.runId, "and carries the finding, not only a sentence");
  assert.equal(fromRuns.treeState.holder.runId, job.runId, "treeState's holder is the ledger's run");
  assert.equal(fromRuns.treeState.holder.source, "runs API", "and names the second source");
  // The pre-flight WRITES NOTHING: the entry is still there for the cut to release on its own read.
  assert.equal(jobs.heldRunsInTree(treeB).length, 1, "a read-only pre-flight released nothing");
});

// ---- 3. a run trimmed AFTER it ended does not hold its tree for ever ----------------------------------------
test("a run trimmed after it ended does not hold its tree for ever", async (t) => {
  const { jobs, stub, made } = await boot(t);
  const job = await startInTree(jobs, treeA);
  made.push({ ...job });
  const runId = String(job.runId || "");
  const ledgerFile = jobs.runLedgerFile;
  assert.equal(JSON.parse(readFileSync(ledgerFile, "utf8")).runs.length, 1, "the ledger file carries the live run");

  // THE RUN ENDS, and its record is trimmed before anything on the panel can settle it. This is the shape the row
  // asks about: the run is over, and only the ledger still names its tree.
  stub.set(runId, { status: "completed", output: "done" });
  jobs.jobs.delete(job.id);
  assert.equal(jobs.jobs.size, 0, "the record is trimmed from the store");

  // THE READ-ONLY PRE-FLIGHT reports the stale entry and says the tree is free, with the source named.
  const preflight = await jobs.heldRunState(treeA);
  assert.equal(preflight.length, 1, "the ledger still names the run");
  assert.equal(preflight[0].ended, true, "and the runs API says it is over");
  assert.equal(preflight[0].status, "completed", "with the status it ended on");

  // THE CUT RELEASES IT. `heldRunInTree` is the release half, and it answers null: nothing holds the tree.
  const held = await jobs.heldRunInTree(treeA);
  assert.equal(held, null, "an ended run holds nothing");
  assert.deepEqual(jobs.heldRunsInTree(treeA), [], "and its entry is gone");
  assert.equal(JSON.parse(readFileSync(ledgerFile, "utf8")).runs.length, 0, "the file says so too, so a restart agrees");

  // THE TREE TAKES THE NEXT WORKER.
  const before = jobs.jobs.size;
  await jobs.create({ prompt: "the next worker in the same tree", existing: true, cwd: treeA, ownerPath: treeA, worktreePath: treeA });
  assert.equal(jobs.jobs.size, before + 1, "the cut created exactly one card");
  const now = [...jobs.jobs.values()][0];
  assert.notEqual(String(now.runId || ""), runId, "on a new run, not the ended one");
  made.push({ ...now });
  // ...and the new run is held, so the release did not weaken the guard for the run that IS live.
  assert.equal(jobs.heldRunsInTree(treeA).length, 1, "the tree is held by the new run");
  assert.equal(jobs.runLedgerState().count, 1, "and only by it");
});

// ---- 4. the boot puts the lost card BACK on the board, and the gateway settles it ----------------------------
// The row's first sentence is that a run the gateway is executing is never dropped from the panel's list while it
// lives. The refusal above keeps its TREE held; this is the other half: a boot whose store lost the card rebuilds it
// from the ledger, the board's own list names the run again, and the boot reconcile asks the runs API and re-attaches
// it. Driven by writing the store empty (exactly a snapshot that never happened) and booting a second panel over the
// same files.
test("a boot whose store lost the card rebuilds it from the ledger and re-attaches it when the gateway still has the run", async (t) => {
  const { jobs, store, url, made } = await boot(t);
  const job = await startInTree(jobs, treeA);
  made.push({ ...job });
  const runId = String(job.runId || "");

  // THE LOSS: the record is gone and the store file carries nothing, which is the shape the 13:44Z boot read.
  jobs.jobs.delete(job.id);
  writeFileSync(store, JSON.stringify({ savedAt: new Date().toISOString(), jobs: [] }), "utf8");

  // A SECOND PANEL over the same directory: same store, same ledger file, a fresh process's memory.
  const logs = [];
  const second = new Jobs({
    config: { jobsFile: store, defaultCwd: dir, assistantCwd: path.join(dir, "second-assistant"), apiServer: { url, key: "test-key" } },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
  });
  t.after(() => {
    for (const j of second.jobs.values()) {
      clearTimeout(j.timer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* already closed */
      }
    }
    clearInterval(second.titleSweep);
    clearInterval(second.approvalSweep);
    clearInterval(second.ownerSweep);
    clearTimeout(second.persistTimer);
    second.close("test teardown");
  });

  const rebuilt = [...second.jobs.values()].find((j) => String(j.runId || "") === runId) || null;
  assert.ok(rebuilt, "the lost card is back on the board");
  assert.equal(rebuilt.status, "unknown", "in the third state: the panel has not been told anything yet");
  assert.equal(rebuilt.restoredFromLedger.runId, runId, "the rebuild records the ledger entry it came from");
  assert.equal(slash(rebuilt.worktreePath), slash(treeA), "and the tree the run was in");
  assert.equal(rebuilt.thread, job.thread, "and the thread, so the reconcile asks the right run");
  assert.ok(logs.some((l) => /run ledger: run .* had no card in the store/.test(l)), "the boot says it rebuilt the card");

  // THE SAME BOOT RECONCILE every restored card goes through: the gateway still has the run, so the card is
  // re-attached and the tree is live again.
  const settled = await second.reconcileRestored();
  assert.deepEqual(settled, [rebuilt.id], "the rebuilt card was answered for");
  assert.equal(rebuilt.status, "running", "the gateway still has the run, so the card is live again");
  assert.equal(rebuilt.runId, runId, "on the same run, not a second one");
  assert.equal(second.heldRunsInTree(treeA).length, 1, "and the tree is still held by the ledger");
});

// ---- 5. a clear cannot drop the card a live run is held by ---------------------------------------------------
// The row's first sentence is that a run the gateway is executing is never dropped from the panel's list while it
// lives. The boot rebuild above covers a panel that came back; this covers the panel that never went away: a card in
// the third state (`unknown`, rebuilt or inherited) is not `running`, so the two clear paths used to delete it - the
// only card naming a run that was still executing, with no boot coming to put it back.
test("a clear cannot drop the card a live run is held by, and refuses the threaded clear by name", async (t) => {
  const { jobs, stub, made } = await boot(t);
  const job = await startInTree(jobs, treeA);
  made.push({ ...job });
  const runId = String(job.runId || "");

  // THE THIRD STATE, which is what a rebuilt card carries until the gateway answers (queue row 1207).
  job.status = "unknown";
  job.awaitingGateway = true;

  // THE BULK CLEAR keeps the one card whose run the ledger still holds, and clears the rest exactly as before.
  jobs.clearFinished();
  assert.equal(jobs.jobs.size, 1, "the clear kept the card whose run the ledger holds");
  assert.equal(jobs.heldRunsInTree(treeA).length, 1, "and the ledger still holds its tree");

  // THE THREADED CLEAR refuses, and says `held` rather than claiming a turn is running: nobody has asked the gateway.
  const refused = jobs.clearThread(job.thread);
  assert.equal(refused.ok, false, "one conversation cannot be cleared while its run is held");
  assert.equal(refused.running, 0, "no card reads running");
  assert.equal(refused.held, 1, "the ledger's hold is what refuses it");
  assert.equal(jobs.jobs.size, 1, "and the card is still there");

  // THE RUN ENDS. The cut's read releases the entry, and the same clear is allowed again: the guard is the run's
  // hold, not the card's existence.
  stub.set(runId, { status: "completed", output: "done" });
  assert.equal(await jobs.heldRunInTree(treeA), null, "an ended run holds nothing");
  assert.deepEqual(jobs.heldRunsInTree(treeA), [], "and its entry is gone");
  jobs.clearFinished();
  assert.equal(jobs.jobs.size, 0, "with the entry released, the clear drops the card");
});

// ---- 6. a TERMINAL card frees its tree, whatever the gateway says (queue row 1329) --------------------------
// MEASURED ON 2026-12-20. After the gateway died, jobs 818812d3, 939df28b, 91d3d571 and e810242f all read
// `interrupted` with `endedAt` set, and the gateway answered `unknown` for every one of them. The hold asked only the
// gateway, so all four trees stayed refused: a SPAWN inTree was refused by name at 04:12 and again at 04:16, a turn
// on the thread started nothing, and a requeue changed nothing. The store is the liveness the BOARD draws, so the
// hold reads it first: a terminal record means nothing is executing the run, and the tree is free.
test("a terminal job record frees its tree even when the gateway answers unknown, and the note names the field", async (t) => {
  const { jobs, assistant, stub, made } = await boot(t);
  const job = await startInTree(jobs, treeA);
  made.push({ ...job });
  const runId = String(job.runId || "");

  // THE ENDING THE PANEL ITSELF WROTE when the gateway could not be answered for: `interrupted`, with endedAt, and
  // the ledger entry KEPT (this is `markInterruptedByRestart` with `gone: false`, the exact write of the four cards).
  jobs.markInterruptedByRestart(job, {
    by: "gateway",
    detail: `the gateway answered unknown for run ${runId} and has not described it since`,
    reason: `the gateway answered unknown for run ${runId} - it is neither running nor finished there, so nothing here can watch or steer this turn`,
  });
  assert.equal(job.status, "interrupted", "the card reads interrupted");
  assert.ok(job.endedAt, "with its ending stamped");
  stub.set(runId, { status: "unknown" });
  assert.equal(jobs.heldRunsInTree(treeA).length, 1, "and the ledger still names the tree - the shape that held it");

  // THE PRE-FLIGHT: free, with the field that judged it ended on the answer.
  const pre = await assistant.spawnCheck({ tree: treeA });
  assert.equal(pre.ok, true, `the tree is free (${pre.reason})`);
  const note = (pre.checks || []).find((c) => c.code === "tree_run_ended");
  assert.ok(note, "the answer carries the ended-run note");
  assert.equal(note.allowed, true, "as a note, not a refusal");
  assert.equal(note.judgedBy, "job store status", "and names the field that judged the run ended");
  assert.match(note.reason, /reads interrupted in the job store/, `the sentence quotes the store's own words (${note.reason})`);
  assert.match(note.reason, /judged ended by the job store status field/, "and says which field judged it");
  assert.equal(pre.liveness.source, "runs API", "the gateway was still asked");
  assert.equal(pre.liveness.found.jobStore, "interrupted", "and the answer carries what the store said");
  assert.ok(pre.liveness.found.jobStoreEndedAt, "with its endedAt");
  assert.equal(jobs.heldRunsInTree(treeA).length, 1, "the read-only pre-flight released nothing");

  // THE CUT: the same tree takes the next worker, and the stale entry is released on its own read.
  await jobs.create({ prompt: "the next worker in the same tree", existing: true, cwd: treeA, ownerPath: treeA, worktreePath: treeA });
  const now = [...jobs.jobs.values()].find((j) => String(j.id) !== String(job.id)) || null;
  assert.ok(now, "the cut created a card");
  made.push({ ...now });
  assert.notEqual(String(now.runId || ""), runId, "on a new run, not the interrupted one");
  assert.deepEqual(jobs.heldRunsInTree(treeA).map((e) => e.runId), [String(now.runId)], "the interrupted run's entry is gone, and the new run holds the tree");
});

// ---- 7. a RUNNING card still refuses, and the refusal names the field that judged it live ------------------
// The other half of row 1329: the fix must not free a tree a genuinely live run stands in.
test("a running job record still refuses its tree, and the refusal names the field that judged it live", async (t) => {
  const { jobs, assistant, made } = await boot(t);
  const job = await startInTree(jobs, treeB);
  made.push({ ...job });
  assert.equal(job.status, "running", "the card is live");

  const pre = await assistant.spawnCheck({ tree: treeB });
  assert.equal(pre.ok, false, "a live card refuses the tree");
  const refusal = (pre.checks || []).find((c) => c.code === "tree_live_run");
  assert.ok(refusal, `the refusal is the store's own (${(pre.checks || []).map((c) => c.code).join(",")})`);
  assert.match(refusal.reason, /already has a live run/, "it says the tree is held");
  assert.match(refusal.reason, /judged live by the job store status field: running/, `and names the field that judged it live (${refusal.reason})`);
  assert.equal(refusal.judgedBy, "job store status", "the answer carries the field, not only a sentence");

  await assert.rejects(
    () => jobs.create({ prompt: "a second worker in a live tree", existing: true, cwd: treeB, ownerPath: treeB, worktreePath: treeB }),
    (err) => {
      assert.equal(err.code, "tree_busy", "the cut refuses a held tree");
      assert.match(err.reason, /judged live by the job store status field: running/, "with the same field named");
      return true;
    },
  );
});

// ---- 8. the four trees a dead gateway left behind take a SPAWN inTree after a restart of the panel --------
// The row's prove clause, in the shape it happened: four cards read `interrupted`, four ledger entries still name
// their trees, the gateway answers `unknown` for each - and then the panel RESTARTS (a second Jobs and Assistant over
// the same store and the same ledger file, a fresh process's memory). All four trees must take a worker.
test("the four trees a dead gateway left behind take a SPAWN inTree after a restart of the panel", async (t) => {
  const first = await boot(t);
  const interrupted = [];
  for (const tree of deadTrees) {
    const job = await startInTree(first.jobs, tree, { prompt: `work in ${path.basename(tree)}` });
    first.made.push({ ...job });
    const runId = String(job.runId || "");
    first.jobs.markInterruptedByRestart(job, {
      by: "gateway",
      detail: `the gateway answered unknown for run ${runId} and has not described it since`,
      reason: `the gateway answered unknown for run ${runId} - it is neither running nor finished there, so nothing here can watch or steer this turn`,
    });
    first.stub.set(runId, { status: "unknown" });
    interrupted.push({ job: { ...job }, tree, runId });
  }
  assert.equal(first.jobs.heldRunsInTree(deadTrees[0]).length, 1, "each tree is still held by its run's entry");

  // THE RESTART: the store carries the four interrupted cards, the ledger carries the four entries, and a second
  // panel reads both files with nothing in memory.
  first.jobs.flushPersistSync("test - before the restart");
  const second = reopen(t, { store: first.store, url: first.url });

  for (const { tree, runId } of interrupted) {
    const pre = await second.assistant.spawnCheck({ tree });
    assert.equal(pre.ok, true, `after the restart ${path.basename(tree)} is free (${pre.reason})`);
    const note = (pre.checks || []).find((c) => c.code === "tree_run_ended");
    assert.ok(note, "and says why");
    assert.match(note.reason, /reads interrupted in the job store/, "naming the store's own word for the run");
    assert.equal(note.judgedBy, "job store status", "and the field that judged it ended");

    // THE SPAWN IN ITSELF: the cut takes the tree.
    const beforeIds = new Set(second.jobs.jobs.keys());
    await second.jobs.create({ prompt: `a worker for ${path.basename(tree)} after the restart`, existing: true, cwd: tree, ownerPath: tree, worktreePath: tree });
    const now = [...second.jobs.jobs.values()].find((j) => j && !beforeIds.has(j.id)) || null;
    assert.ok(now, "the cut created a card in the tree");
    assert.equal(slash(now.worktreePath || now.cwd || ""), slash(tree), "in the tree the line named");
    second.made.push({ ...now });
    assert.notEqual(String(now.runId || ""), runId, "on a new run, not the interrupted one");
    assert.deepEqual(second.jobs.heldRunsInTree(tree).map((e) => e.runId), [String(now.runId)], "the interrupted entry is released, and the new run holds the tree");
  }
});
