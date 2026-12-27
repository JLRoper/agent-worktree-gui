// The reader's stop, the stranded sweep, and the approvals re-ask: three faces of one defect measured on this board
// on 2026-12-07.
//
// WHAT HAPPENED. A run reported `waiting_for_approval` after a panel restart, so its box was rebuilt from the run's
// own pending control ("the gateway is holding an approval this panel never saw arrive"). The reader answered it -
// the transcript says `approval answered from the panel: once` - /api/approvals was empty, and the run went on
// waiting. The board called it "quiet" for the rest of the hour, and `POST /api/jobs/stop` answered 404 because the
// route did not exist.
//
// THE THREE CLAIMS THIS FILE PINS:
//
//   1. STOP IS HONEST. POST /api/jobs/stop names the id, ends the card HERE whether or not the gateway answers,
//      saves its files, withdraws its park and releases its tree; an unknown id is a 404 and a settled one a 409
//      with the card that says so - the answers `cancel` (a bare boolean) never gave.
//   2. STRANDED IS NOT QUIET. A run that has said nothing for the window, whose card waits on a person while the
//      gateway holds no matching control, is marked ONCE with its tree named; a run whose control the gateway still
//      holds stays quiet, and a long call with nothing parked stays quiet too.
//   3. THE RE-ASK WORKS AGAIN. A request rebuilt from a run's pending control is REGISTERED LIVE with its poll
//      stamp: the asker's re-ask (GET /api/approvals/<prompt id>) answers `pending`, its real choices are offered and
//      answer through jobs.approve, and the run's box leaving the board hands the transport the same verdict. Where
//      the asker really is gone, Dismiss ends the run through the stop endpoint instead of leaving it parked.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Approvals } from "../lib/approvals.js";
import { Jobs } from "../lib/jobs.js";
import { dismissRunApproval } from "../lib/run-permissions.js";
import { createJobsRoutes } from "../routes/jobs.js";

const REPO = "/repo/agent-worktree-gui";
const TREE = `${REPO}/.worktrees/20261207_1455_stop_and_stranded`;
const OTHER_TREE = `${REPO}/.worktrees/20261207_1600_something_else`;
const RUN = "run_stranded_1";
const PROMPT = "prompt-A";

// A gateway whose answers this file decides. `run` is the run document controlContext reads (`status`,
// `pending_controls`, `execution_generation`); `stop` is the answer POST /v1/runs/<id>/stop gives (200 by default,
// 404 for "the gateway has already forgotten it" - the case the endpoint exists for).
function installGateway({ run = {}, stop = 200, approval = 200 } = {}) {
  const calls = [];
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    const method = String(opts.method || "GET").toUpperCase();
    calls.push({ method, path: u.pathname, body: opts.body ? JSON.parse(String(opts.body)) : null });
    if (u.pathname === `/v1/runs/${RUN}/stop` && method === "POST") return reply(stop, { ok: stop < 400 });
    if (u.pathname === `/v1/runs/${RUN}/approval` && method === "POST") return reply(approval, { status: "resolved", resolved: "resolved" });
    if (u.pathname === `/v1/runs/${RUN}` && method === "GET") {
      return reply(200, { run_id: RUN, status: "running", execution_generation: 3, pending_controls: [], ...run });
    }
    return reply(404, { error: { code: "not_found", message: `unexpected ${u.pathname}` } });
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}

async function board(t, { gateway = {}, hooks = {} } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-stop-stranded-"));
  const gw = installGateway(gateway);
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: "http://gateway.test", key: "k" }, defaultCwd: dir },
    onEvent: () => {},
    onLog: () => {},
    ...hooks,
  });
  t.after(() => {
    gw.restore();
    clearInterval(jobs.approvalSweep);
    clearInterval(jobs.approvalReconcile);
    clearInterval(jobs.titleSweep);
    // The store's own close (queue row 1259): the debounce is unref'd and this is what stops it arming after the
    // sandbox is gone, so the teardown list stays a list of things this test started.
    jobs.close("test teardown");
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { jobs, gw, dir };
}

// One live card, in the shape the store carries: a run in a tree, its stream silent for `quietMinutes`.
function seedJob(jobs, over = {}) {
  const quietMinutes = over.quietMinutes ?? 30;
  const at = Date.now() - quietMinutes * 60_000;
  const j = {
    id: "job-1",
    thread: "wtgui-stop-and-stranded",
    runId: RUN,
    status: "running",
    turn: 1,
    cwd: TREE,
    worktreePath: TREE,
    projectPath: REPO,
    branch: "wtgui/stop-and-stranded",
    startedAt: new Date(at).toISOString(),
    lastEventAt: at,
    endedAt: null,
    error: "",
    lines: [],
    ...over,
  };
  delete j.quietMinutes;
  jobs.jobs.set(j.id, j);
  return j;
}

// The route harness: the real createJobsRoutes over a recorder, with the token the server would check.
function routesFor(jobs) {
  const routes = createJobsRoutes({
    jobs,
    config: { token: "tok", defaultCwd: REPO },
    assistant: { askAboutComplete: () => ({ ok: true }) },
    broadcast: () => {},
    gonePointers: () => [],
    sendJson: (res, status, body) => {
      res.status = status;
      res.body = body;
    },
    readBody: async (req) => req.body || {},
    authorised: (req, token) => req.headers?.["x-panel-token"] === token,
  });
  return async (body, { token = "tok" } = {}) => {
    const req = { method: "POST", url: "/api/jobs/stop", body, headers: token ? { "x-panel-token": token } : {} };
    const res = { status: 0, body: null };
    const handled = await routes(req, res, "/api/jobs/stop");
    return { handled, status: res.status, body: res.body };
  };
}

// ---- 1. the stop endpoint -----------------------------------------------------------------------------------------

test("the stop route answers 400, 404 and 409 for the three ids it cannot end, and 200 for the one it can", async (t) => {
  const { jobs, gw } = await board(t, { gateway: { stop: 404 } });
  const post = routesFor(jobs);
  seedJob(jobs, { quietMinutes: 1 });

  const blank = await post({});
  assert.equal(blank.handled, true, "the route is mounted");
  assert.equal(blank.status, 400);
  assert.equal(blank.body.code, "blank_id");

  const unknown = await post({ id: "job-nope" });
  assert.equal(unknown.status, 404, "an id this board does not have is a 404, not a false success");
  assert.equal(unknown.body.code, "unknown_job");
  assert.match(unknown.body.error, /job-nope/);

  const live = await post({ id: "job-1" });
  assert.equal(live.status, 200, `a live run is ended: ${live.body.error || ""}`);
  assert.equal(live.body.ok, true);
  assert.equal(live.body.status, "cancelled");
  assert.equal(live.body.stop.status, 404, "the gateway's own answer rides back: it had already forgotten the run");
  assert.equal(live.body.stop.already, true, "a 404 is the state the stop is reaching for, not a failure");
  assert.ok(
    gw.calls.some((c) => c.method === "POST" && c.path === `/v1/runs/${RUN}/stop`),
    "the gateway was asked once",
  );

  const again = await post({ id: "job-1" });
  assert.equal(again.status, 409, "a settled card is a conflict, not a 404 and not a second stop");
  assert.equal(again.body.code, "already_settled");
  assert.equal(again.body.status, "cancelled");
  assert.match(again.body.error, /already settled as cancelled/);
  assert.ok(again.body.card, "the answer carries the card it refused to touch");
  assert.equal(again.body.card.status, "cancelled");
  assert.equal(
    gw.calls.filter((c) => c.method === "POST" && c.path === `/v1/runs/${RUN}/stop`).length,
    1,
    "the second press sent nothing anywhere",
  );
});

test("a stop ends the card here even when the gateway is unreachable, and withdraws the park it was holding", async (t) => {
  const { jobs } = await board(t, { gateway: { run: { status: "waiting_for_approval", pending_controls: [{ kind: "approval", prompt_id: PROMPT, command: "git push --force origin main" }] } } });
  const j = seedJob(jobs, { quietMinutes: 30 });
  j.approval = { requestId: PROMPT, command: "git push --force origin main", choices: ["once", "deny"], at: new Date(Date.now() - 30 * 60_000).toISOString(), deadline: Date.now() + 60_000, timeoutSeconds: 600 };
  // The gateway goes away entirely: nothing about this stop depends on it answering.
  globalThis.fetch = async () => {
    throw new Error("connect ECONNREFUSED 127.0.0.1:1");
  };

  const out = await jobs.endRun("job-1", { by: "reader" });
  assert.equal(out.ok, true, `the card is ended regardless: ${out.error || ""}`);
  assert.equal(j.status, "cancelled");
  assert.equal(j.approval, null, "the box a parked run was holding cannot outlive the run");
  assert.equal(j.stopped.by, "reader");
  assert.equal(j.termination.by, "reader", "who ended it is on the record before anything goes out");
  assert.ok(j.error === "", "a stop is not a failure: the card does not read as an error");
  assert.ok(
    j.lines.some((l) => String(l.text || "").includes("stopped from the board")),
    "the card keeps the sentence that says who stopped it",
  );
});

test("the board's Stop writes the record the queue reads, so its row is not requeued behind the reader", async (t) => {
  const { jobs } = await board(t, { gateway: { stop: 200 } });
  const j = seedJob(jobs, { quietMinutes: 1 });

  // The card's Stop button calls POST /api/jobs/cancel, which is a request to the gateway and a bare boolean back.
  // Before queue row 1546 that path wrote neither `stopped` nor the summary field the queue's settle reads, so a
  // cancelled card here could not be told from one a gateway restart killed.
  assert.equal(jobs.cancel("job-1"), true);
  await new Promise((done) => setImmediate(done));
  assert.equal(j.termination.by, "reader", "who ended it is on the record");
  assert.equal(j.stopped.by, "reader", "and on the record the queue reads");
  assert.equal(jobs.summary(j).stopped.by, "reader", "the summary the settle is handed carries it");
});

test("the stop releases the tree from this run, and says so when another run still stands in it", async (t) => {
  const { jobs } = await board(t, { gateway: { stop: 200 } });
  seedJob(jobs, { quietMinutes: 1 });

  const out = await jobs.endRun("job-1");
  assert.equal(out.ok, true);
  assert.equal(out.tree, TREE);
  assert.equal(out.treeName, "20261207_1455_stop_and_stranded", "the answer names the tree, not the whole path");
  assert.equal(out.released.freed, true, "nothing else stands in it, so the tree is free for the next run");
  assert.deepEqual(out.released.heldBy, []);
  assert.equal(out.card.released.freed, true, "and the card carries the same fact");

  // A second run in the SAME tree: the tree is not free, and the answer names who is in it.
  const again = await board(t, { gateway: { stop: 200 } });
  seedJob(again.jobs, { quietMinutes: 1 });
  seedJob(again.jobs, { id: "job-2", quietMinutes: 0, lastEventAt: Date.now(), runId: "run_stranded_2" });
  const second = await again.jobs.endRun("job-1");
  assert.equal(second.released.freed, false, "the sibling run still holds the tree");
  assert.deepEqual(second.released.heldBy, ["job-2"]);

  // And a stop never deletes: the tree path is reported, and every file in it is still there.
  assert.equal(second.released.tree, TREE);
});

// ---- 2. the stranded sweep ----------------------------------------------------------------------------------------

test("a quiet run whose card waits on an approval the gateway no longer holds is marked stranded, once, with its tree", async (t) => {
  const { jobs } = await board(t, { gateway: { run: { status: "waiting_for_approval", pending_controls: [] } } });
  const j = seedJob(jobs, { quietMinutes: 30 });
  j.approval = { requestId: PROMPT, command: "git push --force origin main", choices: ["once", "deny"], at: new Date(Date.now() - 30 * 60_000).toISOString(), deadline: Date.now() + 60_000, timeoutSeconds: 600 };

  const marked = await jobs.sweepStrandedRuns();
  assert.equal(marked.length, 1, "one stranded run is one mark");
  assert.equal(j.stranded.treeName, "20261207_1455_stop_and_stranded");
  assert.equal(j.stranded.treePath, TREE);
  assert.equal(j.stranded.parked, "approval");
  assert.equal(j.stranded.runStatus, "waiting_for_approval");
  assert.match(j.stranded.why, /the gateway no longer holds/);

  // The chip is the SERVER's word for this, not the page's.
  const stuck = jobs.stuckOf(j);
  assert.equal(stuck.state, "stranded", "the card says stranded, never merely quiet");
  assert.equal(stuck.treeName, "20261207_1455_stop_and_stranded", "the chip names the tree");
  assert.equal(jobs.summary(j).stranded.treeName, "20261207_1455_stop_and_stranded");

  // One silence is one mark: a second pass over the same unchanged run says nothing new.
  const again = await jobs.sweepStrandedRuns();
  assert.equal(again.length, 0, "the 15s clock must not re-mark one strand");
  assert.equal(jobs.list().length, 1, "and nothing was settled behind the reader's back");
});

test("a run the gateway still holds a control for stays quiet, and a long call with nothing parked is not stranded", async (t) => {
  // (a) The control is still there: a real park, however long.
  const held = await board(t, {
    gateway: { run: { status: "waiting_for_approval", pending_controls: [{ kind: "approval", prompt_id: PROMPT, command: "git push --force origin main" }] } },
  });
  const parked = seedJob(held.jobs, { quietMinutes: 30 });
  parked.approval = { requestId: PROMPT, command: "git push --force origin main", choices: ["once", "deny"], deadline: Date.now() + 60_000, timeoutSeconds: 600 };
  assert.deepEqual(await held.jobs.sweepStrandedRuns(), [], "the gateway holds exactly what the card may answer");
  assert.ok(!parked.stranded, "no mark");
  assert.equal(held.jobs.stuckOf(parked).state, "quiet", "and the chip is the old, honest quiet");

  // (b) Nothing parked and the run says it is running: a build looks exactly like this.
  const building = await board(t, { gateway: { run: { status: "running", pending_controls: [] } } });
  const long = seedJob(building.jobs, { quietMinutes: 30 });
  assert.deepEqual(await building.jobs.sweepStrandedRuns(), [], "a silent build is not a strand");
  assert.equal(building.jobs.stuckOf(long).state, "quiet");
});

test("a run that says it is waiting with nothing the panel can answer is stranded even with no box on its card", async (t) => {
  const { jobs } = await board(t, { gateway: { run: { status: "waiting_for_approval", pending_controls: [] } } });
  const j = seedJob(jobs, { quietMinutes: 30 });
  const marked = await jobs.sweepStrandedRuns();
  assert.equal(marked.length, 1);
  assert.equal(j.stranded.parked, "nothing");
  assert.match(j.stranded.why, /holds no control this panel can answer/);
});

test("a sweep that cannot read the run proves nothing and marks nothing", async (t) => {
  const { jobs } = await board(t, { gateway: {} });
  const j = seedJob(jobs, { quietMinutes: 30 });
  globalThis.fetch = async () => {
    throw new Error("gateway down");
  };
  assert.deepEqual(await jobs.sweepStrandedRuns(), [], "an unreadable run is not evidence of a strand");
  assert.ok(!j.stranded);
});

test("a stranded run that moves again loses its mark", async (t) => {
  const { jobs } = await board(t, { gateway: { run: { status: "waiting_for_approval", pending_controls: [] } } });
  const j = seedJob(jobs, { quietMinutes: 30 });
  await jobs.sweepStrandedRuns();
  assert.ok(j.stranded, "marked once");

  // The gateway now holds the control: the wait is real again, and the chip goes back to quiet.
  globalThis.fetch = async (url, opts = {}) => {
    const p = new URL(String(url)).pathname;
    if (p === `/v1/runs/${RUN}`) {
      return { ok: true, status: 200, json: async () => ({ status: "waiting_for_approval", pending_controls: [{ kind: "approval", prompt_id: PROMPT }] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  await jobs.sweepStrandedRuns({ now: Date.now() + 61_000 });
  assert.ok(!j.stranded, "a proven wait clears the strand");
});

// ---- 3. the approvals re-ask --------------------------------------------------------------------------------------

test("a request rebuilt from a run's pending control is registered LIVE, so the asker's re-ask answers pending", async (t) => {
  const clock = { now: Date.parse("2026-12-07T12:00:00.000Z") };
  const approvals = new Approvals({ now: () => clock.now, home: path.join(os.tmpdir(), "no-such-hermes-home-764b5e4c") });
  t.after(() => clearInterval(approvals.timer));
  const events = [];
  approvals.onEvent = (evt) => events.push(evt);
  const { jobs } = await board(t, {
    gateway: { run: { status: "waiting_for_approval", pending_controls: [{ kind: "approval", prompt_id: PROMPT, command: "git push --force origin main", choices: ["once", "deny"] }] } },
    hooks: {
      registerApproval: (job, a) =>
        approvals.present(
          { request_id: a.requestId, command: a.command, allowed_choices: a.choices, timeout_seconds: a.timeoutSeconds, thread: job.thread, surface: "gateway run" },
          { asker: "run", pulledAt: clock.now, receivedAt: Date.parse(a.at), deadline: a.deadline },
        ),
      retireApproval: (job, id, opts) => approvals.retire(id, { choice: opts.choice, by: opts.by }),
    },
  });
  const j = seedJob(jobs, { quietMinutes: 1 });
  // The run's own status is what rebuilds the box adaptively; drive the same door the poll uses.
  const adopted = jobs.adoptParkedApproval(j, { kind: "approval", prompt_id: PROMPT, command: "git push --force origin main", choices: ["once", "deny"] });
  assert.equal(adopted, true);

  const live = approvals.list();
  assert.equal(live.length, 1, "the transport now has ONE record for a request it never saw arrive");
  assert.equal(live[0].id, PROMPT, "keyed by the prompt id the asker polls");
  assert.equal(live[0].asker, "run");
  assert.equal(live[0].orphaned, false, "a rebuilt request is LIVE, not an orphan with one Dismiss");
  assert.ok(live[0].pulledAt > 0, "registered with its poll stamp");
  assert.deepEqual(live[0].allowed, ["once", "deny"], "the real choices travel");

  // THE RE-ASK: the asker's own poll collects a live answer instead of `unknown`.
  clock.now += 5_000;
  const polled = approvals.poll(PROMPT);
  assert.equal(polled.status, "pending", "the asker is told the request is still waiting");
  assert.equal(approvals.list()[0].pulledAt, clock.now, "and its poll is the sign of life the orphan test reads");

  // A local press on this record cannot quietly decide a run's approval: the run's own route is the one that answers.
  const wrongDoor = approvals.answer(PROMPT, "once");
  assert.equal(wrongDoor.ok, false);
  assert.equal(wrongDoor.code, "run_approval");

  // The real door: the run's own approval route, which retires the transport's copy with the same verdict.
  const out = await jobs.approve("job-1", "once", null);
  assert.equal(out.ok, true, `the run took the answer: ${out.error || ""}`);
  const after = approvals.status(PROMPT);
  assert.equal(after.status, "answered", "the asker's next re-ask collects the decision");
  assert.equal(after.choice, "once");
  assert.ok(events.some((e) => e.type === "approval-answered" && e.id === PROMPT && e.retired === true));
});

test("a rebuilt request that leaves the board (expiry or stop) is retired with a verdict, not left unknown", async (t) => {
  const clock = { now: Date.now() };
  const approvals = new Approvals({ now: () => clock.now, home: path.join(os.tmpdir(), "no-such-hermes-home-764b5e4c") });
  t.after(() => clearInterval(approvals.timer));
  const { jobs } = await board(t, {
    gateway: { stop: 200 },
    hooks: {
      registerApproval: (job, a) => approvals.present({ request_id: a.requestId, command: a.command, allowed_choices: a.choices }, { asker: "run", pulledAt: clock.now, receivedAt: Date.parse(a.at), deadline: a.deadline }),
      retireApproval: (job, id, opts) => approvals.retire(id, { choice: opts.choice, by: opts.by }),
    },
  });
  const j = seedJob(jobs, { quietMinutes: 1 });
  jobs.adoptParkedApproval(j, { kind: "approval", prompt_id: PROMPT, command: "git push --force origin main" });
  assert.equal(approvals.status(PROMPT).status, "pending");

  const out = await jobs.endRun("job-1", { by: "reader" });
  assert.equal(out.ok, true);
  const after = approvals.status(PROMPT);
  assert.equal(after.status, "answered", "the transport's copy is settled with the run, not left hanging");
  assert.equal(after.choice, "deny", "a stopped run's request fails closed");
});

test("Dismiss ends the stranded run through the stop endpoint instead of leaving it parked", async (t) => {
  const clock = { now: Date.now() };
  const approvals = new Approvals({ now: () => clock.now, home: path.join(os.tmpdir(), "no-such-hermes-home-764b5e4c") });
  t.after(() => clearInterval(approvals.timer));
  const { jobs, gw } = await board(t, {
    gateway: { stop: 404, run: { status: "waiting_for_approval", pending_controls: [] } },
    hooks: {
      registerApproval: (job, a) => approvals.present({ request_id: a.requestId, command: a.command, allowed_choices: a.choices }, { asker: "transport", pulledAt: 0, receivedAt: Date.parse(a.at) - 120_000, deadline: a.deadline }),
      retireApproval: (job, id, opts) => approvals.retire(id, { choice: opts.choice, by: opts.by }),
    },
  });
  const j = seedJob(jobs, { quietMinutes: 30 });
  jobs.adoptParkedApproval(j, { kind: "approval", prompt_id: PROMPT, command: "git push --force origin main" });
  // Nobody is polling this record any more: its asker is truly gone.
  clock.now += 60_000;
  assert.equal(approvals.list()[0]?.orphaned, true, "the card is an orphan on the transport's own evidence");

  const out = await dismissRunApproval({ jobs, approvals, id: PROMPT, by: "reader", why: "the asker was gone; the reader dismissed it" });
  assert.ok(out, "the id is a run approval, so this helper owns it");
  assert.equal(out.ok, true);
  assert.equal(j.status, "cancelled", "Dismiss ENDS the run - it cannot leave it parked on nothing");
  assert.equal(j.approval, null);
  assert.ok(out.stopped, "the stop's own answer rides back");
  assert.ok(gw.calls.some((c) => c.method === "POST" && c.path === `/v1/runs/${RUN}/stop`), "through the stop path, not a record delete");
  assert.equal(approvals.status(PROMPT).status, "answered");

  // An id that is not a run approval is not this helper's: the transport's own dismiss stays the caller's.
  assert.equal(await dismissRunApproval({ jobs, approvals, id: "not-a-run-approval" }), null);
});
