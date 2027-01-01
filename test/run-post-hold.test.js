// A POST NOBODY SAW ACCEPTED STILL HOLDS ITS TREE (queue row 1808).
//
// MEASURED FROM THE RECORD ON 2026-12-31, 12:53:51 -0500. Two agent runs were alive in ONE worktree
// (20261231_1223_ASSISTANT-3_watchdogLauncher), 61 seconds apart, both briefed for row 1801. The panel that posted
// the first of them logged `run 4ecf9a4b: session ... cwd ...` at 17:23:31Z - a line lib/jobs.js writes BEFORE the
// POST - and then its process ended. The gateway accepted that POST at 17:23:32Z and ran the session for 62 minutes;
// the panel left no card (jobs.json carries none naming the tree) and no run-ledger entry. The replacement panel read
// both sources, found neither, and admitted the second run into the same tree at 17:24:32Z. Both agents then wrote
// the same seven files, and the first `git add` + `git commit` captured the other run's content under its own message
// (commit 8da40be5, dangling since).
//
// The hole is one window: the run ledger writes its entry AFTER the gateway's answer (`armAcceptedRun`), so a POST
// whose answer this panel never read leaves a run executing with no record in the panel at all. The fix these tests
// pin is the write-ahead hold: the entry is written BEFORE the POST, keyed `pending:<job id>`, released when the
// answer names the run (or when the POST throws), and released by age when no answer ever comes.
//
// WHAT IS DRIVEN: the shipped `Jobs` store over a temp store and a stub Runs API on an ephemeral port. The live panel
// on :7331 and the live gateway on :8642 are never touched.
//
//   node --test test/run-post-hold.test.js
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Jobs } from "../lib/jobs.js";
import { POST_HOLD_MS, pendingRunId } from "../lib/jobs/run-ledger.js";

const dir = mkdtempSync(path.join(tmpdir(), "wtgui-post-hold-"));
const treeA = path.join(dir, "tree-a");
const treeB = path.join(dir, "tree-b");
const treeC = path.join(dir, "tree-c");
for (const d of [treeA, treeB, treeC]) mkdirSync(d, { recursive: true });

// ---- the stub Runs API ----------------------------------------------------------------------------------------
// `holdPost` makes the gateway ADMIT the run and then say nothing: that is the one shape the incident needs, because
// a gateway that admits a POST is executing it whether or not the caller ever reads the answer.
function makeStub() {
  const state = { runs: new Map(), held: [], hold: false, seq: 0, streams: [] };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://stub");
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] === "v1" && parts[1] === "capabilities") {
      return json(res, 200, { version: "post-hold-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_cwd: true } });
    }
    if (parts[0] === "v1" && parts[1] === "runs" && parts.length === 2 && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        state.seq += 1;
        const id = `run_stub_${state.seq}`;
        state.runs.set(id, { status: "running" });
        const answer = () => json(res, 200, { run_id: id, status: "running" });
        if (state.hold) state.held.push(answer);
        else answer();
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
      const answer = state.runs.get(id);
      if (!answer) return json(res, 404, { error: { message: "Run not found", code: "run_not_found" } });
      return json(res, 200, { run_id: id, ...answer });
    }
    return json(res, 404, { error: { message: "not found" } });
  });
  return {
    state,
    listen: () => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`))),
    // Admit the next POST and keep its answer: the caller's read never completes.
    holdNext: () => {
      state.hold = true;
    },
    // Answer the held POST, as a gateway that had accepted it all along would.
    releaseHeld: () => {
      state.hold = false;
      for (const answer of state.held.splice(0)) answer();
    },
    close: () =>
      new Promise((resolve) => {
        for (const t of state.streams) clearInterval(t);
        for (const answer of state.held.splice(0)) answer();
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

const readLedger = (store) => {
  const file = path.join(path.dirname(store), "run-ledger.json");
  try {
    return JSON.parse(readFileSync(file, "utf8")).runs || [];
  } catch {
    return [];
  }
};
const waitFor = async (check, what) => {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
};

let seq = 0;
// One panel: a real Jobs over a temp store, its run ledger beside it, and the stub gateway.
async function boot(t, { url = null, home = null } = {}) {
  const stub = url ? null : makeStub();
  const base = url || (await stub.listen());
  seq += 1;
  const where = home || path.join(dir, `panel-${seq}`);
  mkdirSync(where, { recursive: true });
  const store = path.join(where, "jobs.json");
  const logs = [];
  const jobs = new Jobs({
    config: { jobsFile: store, defaultCwd: dir, assistantCwd: path.join(where, "assistant-cwd"), apiServer: { url: base, key: "test-key" } },
    onEvent: () => {},
    onLog: (m) => logs.push(String(m)),
  });
  t.after(async () => {
    for (const j of jobs.jobs.values()) {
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
    if (stub) await stub.close();
  });
  return { jobs, stub, store, logs };
}

const inTree = (tree, prompt = "work in this tree") => ({ prompt, existing: true, cwd: tree, ownerPath: tree, worktreePath: tree, branch: `wtgui/${path.basename(tree)}-aaaa11` });

after(() => rmSync(dir, { recursive: true, force: true }));

// ---- 1. THE DEFECT: a POST whose answer never arrived still holds its tree -----------------------------------
test("a run posted into a tree holds it before the gateway answers, so a second worker is refused by name", async (t) => {
  const { jobs, stub, store } = await boot(t);
  stub.holdNext();
  const first = jobs.create(inTree(treeA));
  // THE INCIDENT'S OWN STATE: the gateway has admitted the POST and has not answered, and the card is already gone -
  // a restart lost it, exactly as the incident's jobs.json carries no card naming the tree.
  await waitFor(() => stub.state.seq === 1, "the gateway to admit the POST");
  const card = [...jobs.jobs.values()][0];
  jobs.jobs.delete(card.id);
  assert.equal([...jobs.jobs.values()].filter((j) => j.status === "running").length, 0, "the store carries no live card");

  await assert.rejects(jobs.create(inTree(treeA)), (err) => {
    assert.equal(err.code, "tree_busy", "a tree with an unacknowledged POST is refused");
    assert.match(String(err.message), /never saw accepted|never answered/i);
    assert.match(String(err.message), new RegExp(`job ${card.id}`), "the refusal names the unanswered job");
    return true;
  }, "the second worker is refused while the first POST is unanswered");

  // The hold that refused it is the write-ahead entry, on disk before the gateway answered.
  const held = readLedger(store).find((e) => e.pending === true);
  assert.ok(held, "the pending hold is on disk while the POST is outstanding");
  assert.equal(held.tree.replace(/\\/g, "/").toLowerCase(), treeA.replace(/\\/g, "/").toLowerCase());

  // The gateway finally answers: the pending hold is replaced by the run's own entry, never left beside it.
  stub.releaseHeld();
  const job = await first;
  assert.match(String(job.runId || ""), /^run_stub_/, "the answered POST stamps its run id");
  const after = readLedger(store);
  assert.equal(after.filter((e) => e.pending === true).length, 0, "the ack released the pending hold");
  assert.ok(after.some((e) => e.runId === job.runId), "and the ledger holds the run by its own id");
});

// ---- 2. THE BOUND: a POST nothing ever answered stops holding after the window ------------------------------
test("a pending hold nothing answered is released by its window, and the tree is free again", async (t) => {
  const home = path.join(dir, "aged-panel");
  mkdirSync(home, { recursive: true });
  const store = path.join(home, "jobs.json");
  const stale = new Date(Date.now() - POST_HOLD_MS - 60_000).toISOString();
  writeFileSync(
    path.join(home, "run-ledger.json"),
    JSON.stringify({
      savedAt: stale,
      runs: [{ runId: pendingRunId("feed1234"), pending: true, jobId: "feed1234", thread: "wtgui-old-post", session: "wtgui-old-post", tree: treeB, branch: null, at: stale }],
    }),
  );
  const { jobs, logs } = await boot(t, { url: "http://127.0.0.1:9", home });
  assert.equal((await jobs.heldRunInTree(treeB)), null, "the aged hold does not hold the tree");
  assert.equal(readLedger(store).length, 0, "the entry is released from the file");
  assert.ok(logs.some((m) => /never answered|never saw accepted/i.test(m)), "and the release says so on the log");
});

// ---- 3. A POST THAT THREW LEAVES NO HOLD BEHIND ------------------------------------------------------------
test("a POST the gateway refused releases its pending hold, so the tree is not held by a run that never existed", async (t) => {
  const { jobs, store } = await boot(t, { url: "http://127.0.0.1:9" });
  const job = await jobs.create(inTree(treeC));
  assert.equal(job.status, "failed", "a POST to a dead port ends the card failed, and starts nothing");
  assert.equal(readLedger(store).filter((e) => e.pending === true).length, 0, "no pending hold survives a POST that never reached a gateway");
});
