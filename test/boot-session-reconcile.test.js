// THE BOOT PASS THAT CLOSES SESSIONS NOBODY IS RUNNING (queue row 1077).
//
// What was wrong, measured on the live gateway after the 2.20.2 bounce: 204 sessions listed, 148 with no `ended_at`,
// and only 20 of those matching a job record the panel still held. A bounce ends runs without anybody stamping
// `ended_at` on their sessions, so the gateway keeps sessions that read open for ever, a re-attach pass is handed
// sessions that look live and link to nothing, and a row can read stale while its session reads running.
//
// The contract these tests pin, driven against the SHIPPED `Jobs` store and a stub gateway on an ephemeral port (the
// live panel on :7331 and the live gateway on :8642 are never touched, and no live session is ever closed):
//
//   1. an orphan session - open in the gateway, named by no job at all - is CLOSED at boot, and the close writes
//      `ended_at` with a reason that says the panel closed it;
//   2. a real live run is still LINKED to its card and is NOT closed: its session takes the existing re-attach path
//      unchanged, which is the one-live-agent rule;
//   3. a run whose JOB RECORD was lost but which the runs API still knows is REPORTED by run id and its tree (from
//      the queue row's own `runId` and `worktree`), not silently killed; and an answer the runs API could not give
//      leaves the session open too, because a question nobody answered is not evidence;
//   4. a list that never arrived closes NOTHING, and a session this panel did not open (a cli session) is never its
//      to close.
//
//   node --test test/boot-session-reconcile.test.js
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { PANEL_CLOSE_REASON } from "../lib/session-reconcile.js";
import { writeQueueFor } from "../lib/assistant/queue.js";

const dir = mkdtempSync(path.join(tmpdir(), "wtgui-boot-sessions-"));
const work = path.join(dir, "work");
mkdirSync(work, { recursive: true });
const START = "2026-12-09T09:00:00.000Z";
const LAST = "2026-12-09T09:04:00.000Z";

// A gateway that answers the three routes this pass touches: the session list, the runs API (per run id), and the
// session PATCH. `patch` records every close so a test can prove WHICH sessions were closed and why.
function makeGateway({ sessions = [], runs = {}, listStatus = 200 } = {}) {
  const state = { sessions: sessions.map((s) => ({ ...s })), runs: new Map(Object.entries(runs)), patches: [], lists: 0, streams: 0 };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const url = new URL(req.url || "/", "http://stub");
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] === "v1" && parts[1] === "capabilities") {
      return json(res, 200, { version: "boot-sessions-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } });
    }
    if (parts[0] === "api" && parts[1] === "sessions" && parts.length === 2 && req.method === "GET") {
      state.lists += 1;
      if (listStatus !== 200) return json(res, listStatus, { error: { message: "session store unavailable", code: "session_db_unavailable" } });
      return json(res, 200, { object: "list", data: state.sessions, limit: Number(url.searchParams.get("limit") || 50), offset: Number(url.searchParams.get("offset") || 0), has_more: false });
    }
    if (parts[0] === "api" && parts[1] === "sessions" && parts.length === 3 && req.method === "PATCH") {
      const id = decodeURIComponent(parts[2]);
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        let sent = {};
        try {
          sent = JSON.parse(body || "{}");
        } catch {
          sent = {};
        }
        state.patches.push({ id, body: sent });
        const row = state.sessions.find((s) => s.id === id);
        if (!row) return json(res, 404, { error: { message: "Session not found", code: "session_not_found" } });
        row.ended_at = 1796800000.5;
        row.end_reason = String(sent.end_reason || "");
        return json(res, 200, { object: "hermes.session", session: { id, ended_at: row.ended_at, end_reason: row.end_reason } });
      });
      return;
    }
    if (parts[0] === "v1" && parts[1] === "runs" && parts.length >= 3) {
      const id = decodeURIComponent(parts[2]);
      if (parts[3] === "events") {
        state.streams += 1;
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": attached\n\n");
        const timer = setInterval(() => res.write(": held\n\n"), 300);
        req.on("close", () => clearInterval(timer));
        return;
      }
      const answer = state.runs.get(id);
      if (answer === undefined || answer === 404) return json(res, 404, { error: { message: "Run not found", code: "run_not_found" } });
      if (answer === 500) return json(res, 500, { error: { message: "internal error" } });
      return json(res, 200, { run_id: id, ...answer });
    }
    return json(res, 404, { error: { message: "not found" } });
  });
  return {
    state,
    server,
    listen: () => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}

// The card the outgoing panel's store held. `status: "running"` + a run id is the live shape `load()` brings back
// awaiting the gateway's answer; `done` is the ordinary finished card.
const card = (id, runId, over = {}) => ({
  id,
  thread: `wtgui-${id}`,
  sessionId: `wtgui-${id}`,
  turn: 1,
  prompt: `the turn behind ${id}`,
  cwd: work,
  status: "running",
  exitCode: null,
  startedAt: START,
  endedAt: null,
  runId,
  worktree: false,
  existing: false,
  lines: [{ kind: "tool", lid: 1, at: Date.parse(LAST), text: "terminal · build it" }],
  ...over,
});

const openSession = (id, over = {}) => ({ id, source: "api_server", title: `session ${id}`, started_at: 1796800000, ended_at: null, end_reason: null, last_active: 1796800100, ...over });

async function boot(t, { cards = [], gateway = {} } = {}) {
  const gw = makeGateway(gateway);
  const url = await gw.listen();
  const store = path.join(dir, `jobs-${(boot.seq = (boot.seq || 0) + 1)}.json`);
  writeFileSync(store, JSON.stringify({ savedAt: START, jobs: cards }), "utf8");
  const logs = [];
  const jobs = new Jobs({
    config: { jobsFile: store, defaultCwd: work, assistantCwd: path.join(dir, "assistant"), apiServer: { url, key: "test-key" } },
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
    clearTimeout(jobs.persistTimer);
    await gw.close();
  });
  return { jobs, gw, logs, url };
}

after(() => rmSync(dir, { recursive: true, force: true }));

test("an orphan session with no job at all is closed at boot, and says the panel closed it", async (t) => {
  const { jobs, gw, logs } = await boot(t, {
    cards: [card("j-done", "run_done", { status: "done", endedAt: LAST })],
    gateway: {
      sessions: [
        openSession("wtgui-orphan-111"),
        openSession("wtgui-j-done"),
        openSession("wtgui-ended-333", { ended_at: 1796799999.25, end_reason: "completed" }),
        openSession("local-cli-1", { source: "cli", title: "" }),
      ],
      runs: {},
    },
  });

  const out = await jobs.reconcileBootSessions();

  assert.equal(out.read, true, "the gateway's list was read");
  assert.deepEqual(out.closed.map((c) => c.id), ["wtgui-orphan-111", "wtgui-j-done"], "both sessions no live job holds are closed, the finished one included");
  assert.equal(gw.state.patches.length, 2, "exactly two closes reached the gateway");
  const orphanPatch = gw.state.patches.find((p) => p.id === "wtgui-orphan-111");
  assert.equal(orphanPatch.body.end_reason, PANEL_CLOSE_REASON, "the reason is the panel's own sentence");
  assert.match(orphanPatch.body.end_reason, /panel closed it/, "the reason says WHO closed it");
  assert.match(orphanPatch.body.end_reason, /no live job/, "and WHY");
  assert.equal(out.closed.find((c) => c.id === "wtgui-orphan-111").endedAt, 1796800000.5, "the gateway's own ended_at stamp comes back with the close");
  assert.ok(!gw.state.patches.some((p) => p.id === "wtgui-ended-333"), "a session already ended is never touched");
  assert.ok(!gw.state.patches.some((p) => p.id === "local-cli-1"), "a cli session is not this panel's to close");
  assert.deepEqual(out.left.map((s) => s.id), ["local-cli-1"], "and it is reported as left alone");
  assert.ok(logs.some((l) => /boot sessions: closed 2, kept 0 live/.test(l)), `the pass writes its counts down (${logs.join(" | ")})`);
});

test("a real live run still links to its card and its session is not closed", async (t) => {
  const { jobs, gw } = await boot(t, {
    cards: [card("j-live", "run_live")],
    gateway: {
      sessions: [openSession("wtgui-j-live"), openSession("wtgui-orphan-222")],
      runs: { run_live: { status: "running", output: "" } },
    },
  });
  const j = jobs.jobs.get("j-live");

  // The boot order the server uses: reconcile the restored cards FIRST, then close the sessions nobody holds.
  const settled = await jobs.reconcileRestored();
  assert.deepEqual(settled, ["j-live"], "the live card was answered for");
  assert.equal(j.status, "running", "the gateway still has the run, so the card is live");
  const text = (j.lines || []).map((l) => String(l.text || "")).join("\n");
  assert.match(text, /re-attached/, "and it took the existing re-attach path");

  const out = await jobs.reconcileBootSessions();

  assert.deepEqual(out.kept.map((s) => s.id), ["wtgui-j-live"], "the live run's session is kept");
  assert.deepEqual(out.closed.map((c) => c.id), ["wtgui-orphan-222"], "the orphan beside it is still closed");
  assert.ok(!gw.state.patches.some((p) => p.id === "wtgui-j-live"), "the live session was never patched");
  assert.equal(j.status, "running", "and the card is untouched by the session pass");
});

test("a run whose job record was lost is reported by run id and tree, not killed", async (t) => {
  const { jobs, gw } = await boot(t, {
    cards: [], // the job store lost the record: nothing here names run_lost
    gateway: {
      sessions: [openSession("wtgui-lost-222")],
      runs: { run_lost: { status: "running", output: "" } },
    },
  });

  const out = await jobs.reconcileBootSessions({
    runPointers: [{ session: "wtgui-lost-222", runId: "run_lost", tree: "/repo/.worktrees/the-lost-tree", row: 42 }],
  });

  assert.deepEqual(out.reported, [
    { session: "wtgui-lost-222", runId: "run_lost", tree: "/repo/.worktrees/the-lost-tree", row: 42, status: "running", why: "the runs API still holds this run" },
  ], "the session is reported by the run id and the tree the row recorded");
  assert.deepEqual(out.closed, [], "and nothing was closed");
  assert.equal(gw.state.patches.length, 0, "the gateway saw no close for it");
});

test("a lost record whose run the runs API has ended IS closed; an unanswerable runs API is not", async (t) => {
  const { jobs, gw } = await boot(t, {
    cards: [],
    gateway: {
      sessions: [openSession("wtgui-lost-ended"), openSession("wtgui-lost-unreadable"), openSession("wtgui-lost-forgotten")],
      runs: { run_ended: { status: "completed", output: "" }, run_unreadable: 500 },
    },
  });

  const out = await jobs.reconcileBootSessions({
    runPointers: [
      { session: "wtgui-lost-ended", runId: "run_ended", tree: "a-tree" },
      { session: "wtgui-lost-unreadable", runId: "run_unreadable", tree: "another-tree" },
      { session: "wtgui-lost-forgotten", runId: "run_forgotten", tree: "a-third-tree" },
    ],
  });

  assert.deepEqual(out.closed.map((c) => c.id), ["wtgui-lost-ended", "wtgui-lost-forgotten"], "a run the API ended, and one it no longer knows (404), release their sessions");
  assert.deepEqual(out.reported.map((r) => r.runId), ["run_unreadable"], "the run nobody could be asked about stays open and is reported");
  assert.match(out.reported[0].why, /could not be asked/);
  assert.equal(gw.state.patches.length, 2, "two closes, and none for the unreadable run");
});

test("an unresolved card's session is not an orphan while its question is owed", async (t) => {
  // Queue row 1207: the third state holds no tree, but the RUN may still be alive, so the boot pass that closes
  // sessions no live job holds must not close this card's session before the question is answered.
  const { jobs, gw } = await boot(t, {
    cards: [card("j-unresolved", "run_unasked")],
    gateway: { sessions: [openSession("wtgui-j-unresolved"), openSession("wtgui-orphan-555")], runs: { run_unasked: 500 } },
  });

  // The server's order: the reconcile first (it leaves the card unresolved on a 5xx), then the session pass.
  await jobs.reconcileRestored();
  assert.equal(jobs.jobs.get("j-unresolved").status, "unknown", "the card is unresolved, not running");
  const out = await jobs.reconcileBootSessions();

  assert.deepEqual(out.kept.map((s) => s.id), ["wtgui-j-unresolved"], "the unresolved card's session is kept");
  assert.deepEqual(out.closed.map((c) => c.id), ["wtgui-orphan-555"], "the orphan beside it is still closed");
  assert.ok(!gw.state.patches.some((p) => p.id === "wtgui-j-unresolved"), "nothing was written to that session");
});

test("a list that never arrived closes nothing", async (t) => {
  const { jobs, gw, logs } = await boot(t, {
    cards: [card("j-live", "run_live", { status: "done", endedAt: LAST })],
    gateway: { sessions: [openSession("wtgui-orphan-444")], listStatus: 503 },
  });

  const out = await jobs.reconcileBootSessions();

  assert.equal(out.read, false, "the read is its own answer");
  assert.deepEqual(out.closed, [], "nothing was closed on a list that never arrived");
  assert.equal(gw.state.patches.length, 0, "and nothing reached the gateway");
  assert.ok(logs.some((l) => /could not be read .*nothing was closed/.test(l)), "the failure is written down as the reason nothing happened");
});

test("the queue rows still name the run ids a trimmed job store has lost", async (t) => {
  const home = path.join(dir, "assistant-home");
  mkdirSync(home, { recursive: true });
  writeFileSync(
    path.join(home, "assistant.json"),
    JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }),
    "utf8",
  );
  const assistant = new Assistant({
    config: { jobsFile: path.join(home, "jobs.json"), assistantFile: path.join(home, "assistant.json"), defaultCwd: home },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    getRows: () => [],
    onLog: () => {},
  });
  const rec = assistant.assistants[0];
  writeQueueFor(path.dirname(assistant.file), rec.id, [
    { id: 1077, title: "a row whose record was lost", state: "running", runId: "run_lost", thread: "wtgui-lost-222", threads: ["wtgui-lost-222", "wtgui-lost-older"], worktree: "/repo/.worktrees/the-lost-tree" },
    { id: 1078, title: "a queued row with no run", state: "queued", runId: null, thread: null },
  ]);
  t.after(() => rmSync(home, { recursive: true, force: true }));

  const pointers = assistant.queuedRunPointers();

  assert.deepEqual(pointers.map((p) => p.session).sort(), ["wtgui-lost-222", "wtgui-lost-older"], "every thread the row has carried is a pointer");
  for (const p of pointers) {
    assert.equal(p.runId, "run_lost");
    assert.equal(p.tree, "/repo/.worktrees/the-lost-tree");
    assert.equal(p.row, 1077);
    assert.equal(p.assistantId, rec.id);
  }
});
