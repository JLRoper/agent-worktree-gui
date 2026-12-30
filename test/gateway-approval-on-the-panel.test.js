// A live run parked on a gateway approval is a card on the panel, with the command, the request id and a clock.
//
// THE DEFECT THIS PINS (queue row 1253, measured 2026-12-18 08:23Z). Job f0c28764 sat on an answerable gateway
// approval - the command, a 600 s window, its own record reading `answerable: true` - while `GET /api/approvals`
// answered `{"pending": []}` and the board's approvals dock, which reads that same list, drew nothing. The only
// trace was the job's console line. A run parked on an approval burns its budget and dies at the gateway's deny,
// and the reader cannot answer what is not shown.
//
// The two acceptance cases are here, plus the wiring that serves the list:
//
//   1. a job holding an answerable approval with N seconds left is ON the panel's list with the command, the
//      gateway's requestId and the remaining time; the dock draws it with all four choices; and answering it goes
//      through the gateway's own route (`POST /v1/runs/{id}/approval`), never through the transport's local record;
//   2. an approval past its deadline is not answerable: the list does not carry it, the card draws the closed
//      ("expired") box with no choice, and the answer is refused by name - and the history reads EXPIRED.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { approvalFeed } from "../lib/approval-feed.js";
import { Approvals } from "../lib/approvals.js";
import { Jobs } from "../lib/jobs.js";
import { PermissionsHistory } from "../lib/permissions-history.js";
import { createRunApprovalBridge } from "../lib/run-permissions.js";

const TREE = "/repo/agent-worktree-gui/.worktrees/am-approval";
const RUN = "run_5a1c0ffee";
const COMMAND = "git add package.json && git commit && git tag && git push && npm run land:pr";
const FOUR = ["once", "session", "always", "deny"];

// public/board/approvals.js is a classic script with no exports: the page's load order is its module system. It is
// evaluated in a context carrying exactly the names its dock and its run card read, and the functions this test
// drives are handed out through one object - the same loader test/approvals-dock-shape.test.js uses.
function loadDock() {
  const source = readFileSync(new URL("../public/board/approvals.js", import.meta.url), "utf8");
  const escape = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const context = vm.createContext({
    console,
    esc: escape,
    fmtLeft: (ms) => `${Math.max(1, Math.round(Number(ms) / 1000))}s`,
    fmtClock: () => "12:00",
    // The card is drawn for a turn that is still live; the terminal-status rule is another file's contract.
    turnLive: () => true,
    state: { jobs: new Map(), approvals: new Map(), rwPending: new Map() },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    CSS: { escape: (value) => String(value) },
    localStorage: { getItem: () => null, setItem: () => {} },
    document: { querySelector: () => null, querySelectorAll: () => [] },
  });
  vm.runInContext(
    `${source}\n;globalThis.__dock = { approvalCard, approvalPrompt, dockAsks, dockRequestId, runApprovalRow, applyRunApproval };`,
    context,
    { filename: "approvals.js" },
  );
  return { ...context.__dock, state: context.state };
}

const dock = loadDock();

// A gateway whose answers this test decides: the run document (which names the pending control and the generation
// an answer has to echo) and the approval POST the panel's answer must reach.
function installGateway() {
  const calls = [];
  const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    const method = String(opts.method || "GET").toUpperCase();
    calls.push({ method, path: u.pathname, body: opts.body ? JSON.parse(String(opts.body)) : null });
    if (u.pathname === `/v1/runs/${RUN}/approval` && method === "POST") {
      return answer(200, { status: "resolved", resolved: "resolved" });
    }
    if (u.pathname === `/v1/runs/${RUN}`) {
      return answer(200, {
        run_id: RUN,
        status: "running",
        execution_generation: 3,
        pending_controls: [{ kind: "approval", prompt_id: "prompt-A", command: COMMAND, execution_generation: 3 }],
      });
    }
    return answer(404, { error: { code: "not_found", message: `unexpected ${u.pathname}` } });
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}

// The panel's own half, wired as server.js wires it: an EMPTY transport queue (a run's approval never reaches it),
// the durable history, the bridge between the run store and that history, and the approval feed both the snapshot
// and GET /api/approvals serve.
async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-gateway-approval-"));
  const gw = installGateway();
  const permissions = new PermissionsHistory({ file: path.join(dir, "permissions-history.json") });
  const approvals = new Approvals({ home: dir, onEvent: () => {} });
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: "http://gateway.test", key: "k" }, defaultCwd: dir },
    onEvent: () => {},
    onLog: () => {},
  });
  const bridge = createRunApprovalBridge({ jobs, permissions });
  jobs.onApproval = (evt) => bridge.onApproval(evt);
  t.after(() => {
    gw.restore();
    clearInterval(approvals.timer);
    clearInterval(jobs.approvalSweep);
    clearInterval(jobs.approvalReconcile);
    clearInterval(jobs.titleSweep);
    clearTimeout(jobs.persistTimer);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { dir, permissions, approvals, jobs, bridge, gw };
}

function seedJob(jobs, over = {}) {
  const j = {
    id: "job-1",
    thread: "wtgui-am-approval",
    runId: RUN,
    status: "running",
    turn: 1,
    cwd: TREE,
    worktreePath: TREE,
    projectPath: "/repo/agent-worktree-gui",
    branch: "wtgui/gateway-approval",
    startedAt: new Date(Date.now() - 60_000).toISOString(),
    endedAt: null,
    error: "",
    lines: [],
    ...over,
  };
  jobs.jobs.set(j.id, j);
  return j;
}

// The run's own event, as this gateway build publishes it: it names no prompt id, so the panel has to resolve the
// gateway's request id from the run's pending_controls. That is the measured shape of job f0c28764.
const request = (jobs, j, { at = Date.now() / 1000, timeout = 120 } = {}) =>
  jobs.consume(j, { event: "approval.request", command: COMMAND, choices: FOUR, timeout_seconds: timeout, timestamp: at });

// ---- 1. answerable, on the list, answerable through the gateway -----------------------------------------------
test("a live run's approval is on the panel's list with its command, requestId and time left, and answers to the gateway", async (t) => {
  const p = await panel(t);
  const j = seedJob(p.jobs);
  const clock = Date.now();
  request(p.jobs, j, { at: clock / 1000, timeout: 120 });

  // The gateway has not been asked yet: the record is a park, and the panel resolves the prompt id from the run.
  await p.jobs.reconcileApprovals(clock, [j.id]);
  const post = p.gw.calls.find((c) => c.method === "GET" && c.path === `/v1/runs/${RUN}`);
  assert.ok(post, "the reconcile read the run's own pending controls");
  assert.equal(j.approval.requestId, "prompt-A", "the gateway's request id was written onto the record");

  // THE PANEL'S LIST, which the snapshot and GET /api/approvals both serve. The transport queue is empty.
  assert.deepEqual(p.approvals.list(), [], "nothing was ever presented to the CLI transport");
  const list = approvalFeed({ approvals: p.approvals, jobs: p.jobs, now: clock });
  assert.equal(list.length, 1, "the live approval is ON the panel's list");
  const row = list[0];
  assert.equal(row.requestId, "prompt-A", "the gateway's own request id travels with the row");
  assert.equal(row.command, COMMAND, "the command is the one the reader is deciding about");
  assert.equal(row.jobId, "job-1");
  assert.equal(row.runId, RUN);
  assert.equal(row.runApproval, true, "the row says it belongs to a run");
  assert.equal(row.surface, "gateway run");
  assert.deepEqual(row.choices, FOUR, "all four choices the gateway offered are carried");
  assert.ok(row.remainingSeconds >= 119 && row.remainingSeconds <= 120, `time left is N seconds (got ${row.remainingSeconds})`);
  assert.ok(row.id.startsWith(`run:${RUN}:`), "the record id is the history key the history was written under");

  // THE LIVE FRAME PATH, between snapshots: the job's own summary (what the SSE `job` event carries, and what the
  // page's handler hands to the dock) projects to the SAME row id the panel's list carries, so the dock is current
  // immediately and the next snapshot replaces the row with itself instead of drawing a second card.
  const summary = p.jobs.summary(j);
  assert.equal(summary.approval.key, row.id, "the job frame names the same record id as the panel's list");
  assert.equal(dock.applyRunApproval(summary), true, "the page's job handler adds the card");
  assert.equal(dock.state.approvals.get(row.id)?.requestId, "prompt-A", "with the gateway's request id");
  assert.equal(dock.applyRunApproval(summary), false, "an identical frame does not repaint the dock");
  assert.equal(dock.applyRunApproval({ ...summary, approval: null }), true, "a frame with the park gone withdraws it");
  assert.equal(dock.state.approvals.has(row.id), false, "and the card leaves the dock");

  // THE DOCK'S CARD: the command, the request id, the countdown and the four choices, drawn by the page's own
  // function. A card that hid any of them is the invisibility row 1253 is about.
  const asks = dock.dockAsks({ writes: [], approvals: list });
  assert.equal(asks.length, 1, "the dock draws one card for it");
  const html = dock.approvalCard(row);
  assert.ok(html.includes(COMMAND.replace(/&/g, "&amp;")), "the card carries the command");
  assert.ok(html.includes("prompt-A"), "the card names the gateway's request id");
  assert.ok(html.includes("expires in"), "the card carries a countdown to the deadline");
  assert.ok(html.includes("live run's approval"), "the card says the answer goes to the run");
  for (const c of FOUR) assert.ok(html.includes(`data-approval-choice="${c}"`), `the card offers ${c}`);
  assert.equal((html.match(/data-approval-choice="/g) || []).length, 4, "exactly the four choices the gateway offered");

  // THE ANSWER GOES THROUGH THE GATEWAY'S OWN ROUTE. The dock posts the row's id to the panel route, whose first
  // door is the run bridge; the bridge answers with `jobs.approve`, and that is the call that reaches
  // POST /v1/runs/{id}/approval with the request id and the generation the gateway requires.
  const answered = await p.bridge.answer(row.id, "once");
  assert.ok(answered && answered.ok, `the run took the answer (${answered && answered.error ? answered.error : "no error"})`);
  const sent = p.gw.calls.find((c) => c.method === "POST" && c.path === `/v1/runs/${RUN}/approval`);
  assert.ok(sent, "the answer was posted to the gateway's own approval route");
  assert.equal(sent.body.choice, "once");
  assert.equal(sent.body.request_id, "prompt-A");
  assert.equal(sent.body.execution_generation, 3, "the run's own generation is echoed");

  // ...and NOT through the transport's local record: the queue never held this request, so the transport cannot
  // answer it and nothing is recorded as a local decision.
  const local = p.approvals.answer(row.id, "once");
  assert.equal(local.ok, false, "the transport holds no record of this request, so it cannot answer it");
  assert.equal(p.approvals.status(row.id).status, "unknown", "and no decision was written on the transport's side");
});

// ---- 2. past the deadline: expired, never answerable ---------------------------------------------------------
test("an approval past its deadline is shown as expired, not answerable", async (t) => {
  const p = await panel(t);
  const j = seedJob(p.jobs);
  const clock = Date.now();
  // The gateway started waiting 200 s ago with a 120 s window: the window is over, and no sweep has repainted yet.
  request(p.jobs, j, { at: (clock - 200_000) / 1000, timeout: 120 });

  assert.deepEqual(p.jobs.liveApprovals({ now: clock }), [], "a closed window is not a live request");
  assert.deepEqual(approvalFeed({ approvals: p.approvals, jobs: p.jobs, now: clock }), [], "and it is not on the panel's list");
  assert.equal(p.jobs.approvalAnswerable(j), false, "the panel will not offer a choice for it");
  assert.equal(dock.applyRunApproval(p.jobs.summary(j)), false, "a late job frame does not put the closed box on the dock");
  assert.equal(dock.state.approvals.size, 0, "the dock holds nothing for it");

  // THE CARD SAYS SO IN WORDS. The box is the closed one: the expired head, the expired clock, and no choice at all.
  const html = dock.approvalPrompt({ id: j.id, runId: RUN, status: "running", cwd: TREE, approval: j.approval });
  assert.ok(html.includes("is-expired"), "the card is drawn in its expired state");
  assert.ok(html.includes("already denied this command"), "the head says the gateway denied it when the window closed");
  assert.ok(html.includes(">expired<"), "the clock reads expired, not a countdown");
  assert.equal((html.match(/data-choice="/g) || []).length, 0, "no choice is offered on a wait that is over");
  assert.ok(html.includes("has not named this request's id yet"), "the card still names the request it was about, and says the id is not resolved");

  // AND THE ANSWER IS REFUSED BY NAME, with the card taken away and the history reading EXPIRED - never the `deny`
  // nobody pressed.
  const out = await p.jobs.approve(j.id, "once");
  assert.equal(out.ok, false);
  assert.equal(out.code, "approval_expired");
  assert.equal(j.approval, null, "the dead box is gone from the card");
  const row = p.permissions.list().entries.find((e) => e.status === "expired");
  assert.ok(row, "the durable record reads expired");
  assert.equal(row.command, COMMAND);
  assert.equal(p.permissions.outstanding(), 0, "nothing is waiting on a person any more");
});

// ---- the wiring: one list for the snapshot and for the endpoint ---------------------------------------------
test("the snapshot and GET /api/approvals serve the merged list, not the transport's queue alone", () => {
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  // The snapshot's pane is filled by `snapshotPanes` since queue row 1641 split the build in two, so the pin reads the
  // assignment that carries the code now rather than the object literal it used to sit in.
  assert.ok(server.includes("snap.approvals = approvalFeed({ approvals, jobs })"), "the snapshot carries the merged list");
  assert.ok(server.includes('pending: approvalFeed({ approvals, jobs })'), "GET /api/approvals carries it too");
  assert.equal(server.includes("approvals: approvals.list()"), false, "the old transport-only snapshot line is gone");
  assert.equal(server.includes('pending: approvals.list()'), false, "the old transport-only endpoint line is gone");
});
