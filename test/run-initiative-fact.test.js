// A SETTLED RUN SAYS WHAT HAPPENED TO ITS INITIATIVE ATTACH (queue row 1453).
//
// The defect: a worker's attach is one POST /api/initiatives/move at the end of its turn, answered by the panel and
// never by the run's own stream. So an add that came back 202 (the reader's tier put it in a dock) and an add posted
// to an instance that then died both left the completion payload silent, and a filed tree read exactly like an
// orphaned one. Measured on 2026-12-21 against the panel at 7397, which stopped answering mid-run while 7391 served
// the same board.
//
// WHAT IS PINNED HERE, one case each:
//   1. applied: the store says the tree is in an initiative, and the payload quotes who attached it and when.
//   2. queued on <port>: the 202 really is a record in THIS panel's dock, and the payload names the port and the id.
//   3. queued elsewhere: a question held by another panel is read off the durable history, and no port is invented.
//   4. not attempted, with the reason: an attempt answered deny reads as an attempt, not as silence.
//   5. not attempted, plain: a tree nobody tried to file says so out loud.
//   6. the settle carries it: Jobs.finalise puts the fact on the completion payload and the notice prints it.
//   7. no map, no claim: a panel with no initiative store, or one that throws, leaves the field absent rather than
//      claiming the run attempted nothing.
//
// The stores are the shipped ones (lib/initiatives.js, lib/remote-writes.js, lib/permissions-history.js, lib/jobs.js).
// Nothing here touches a panel process, a gateway or the network.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Initiatives } from "../lib/initiatives.js";
import { PermissionsHistory } from "../lib/permissions-history.js";
import { RemoteWrites } from "../lib/remote-writes.js";
import { Jobs } from "../lib/jobs.js";
import { jobTreePath } from "../lib/job-trees.js";
import { completionPayload, renderCompletionNotice } from "../lib/completion.js";
import { initiativeAttachLine, runInitiativeFact } from "../lib/run-initiative-fact.js";

const dir = mkdtempSync(path.join(tmpdir(), "wag-initiative-fact-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const TREE = "/work/demo/.worktrees/filed-one";
const OTHER_TREE = "/work/demo/.worktrees/unfiled-one";
const PORT = 7391;
let n = 0;
const file = (what) => path.join(dir, `${what}-${++n}.json`);

function store() {
  const initiatives = new Initiatives({ file: file("initiatives"), log: () => {} });
  const made = initiatives.create({ title: "Panel death visibility", description: "", by: "reader" });
  assert.equal(made.ok, true, made.error);
  return { initiatives, id: made.initiative.id };
}

// A permission dock with one initiative question parked in it, built the way the move route builds one
// (lib/initiative-attach.js `moveTreeWithTier`).
function dock({ initiative, tree = TREE, title = "Panel death visibility" } = {}) {
  const remoteWrites = new RemoteWrites({ onLog: () => {}, onEvent: () => {}, timeoutSeconds: 300 });
  const request = remoteWrites.request({
    kind: "initiative",
    worktree: tree,
    title: `Add ${path.basename(tree)} to "${title}"`,
    command: `add ${tree} to initiative "${title}"`,
    description: "an initiative is your map of the work",
    allowed: ["once", "deny"],
    grants: false,
    dedupeKey: `initiative-move:${initiative}:add:${tree}`,
  });
  return { remoteWrites, request };
}

// One durable history row about this tree, in the shape the panel's `onRecord` writes (server.js).
function history() {
  return new PermissionsHistory({ file: file("permissions"), log: () => {} });
}

function askRow(hist, { tree = TREE, requestId = "rw_hist_1", title = "Panel death visibility", command = null } = {}) {
  hist.ask({
    requestId,
    command: command || `add ${tree} to initiative "${title}"`,
    choices: ["once", "deny"],
    timeoutSeconds: 300,
    deadline: Date.now() + 295_000,
    receivedAt: new Date().toISOString(),
    surface: "permission card",
    tree: path.basename(tree),
    treePath: tree,
    agent: "assistant-2",
  });
  return requestId;
}

test("applied: the store's own record is quoted, with who attached the tree and when", () => {
  const { initiatives, id } = store();
  const moved = initiatives.move({ tree: TREE, initiative: id, action: "add", by: "assistant-2" });
  assert.equal(moved.ok, true, moved.error);

  const fact = runInitiativeFact({ tree: TREE, initiatives, remoteWrites: null, permissionsHistory: null, port: PORT });
  assert.equal(fact.state, "applied", "a tree the store holds is filed, whatever a dock says");
  assert.equal(fact.initiative, "Panel death visibility");
  assert.equal(fact.initiativeId, id);
  assert.equal(fact.by, "assistant-2");
  assert.ok(fact.at, "the attachment's own time is carried");

  const line = initiativeAttachLine(fact);
  assert.match(line, /^applied - the tree is on "Panel death visibility"/);
  assert.match(line, /attached by assistant-2/, "the reader can see who filed it");
});

test("queued on <port>: a 202 parked in this panel's dock names the port and the question", () => {
  const { initiatives, id } = store();
  const { remoteWrites, request } = dock({ initiative: id, title: "Panel death visibility" });
  assert.equal(remoteWrites.pending.has(request.id), true, "the dock really holds it");

  const fact = runInitiativeFact({ tree: TREE, initiatives, remoteWrites, permissionsHistory: null, port: PORT });
  assert.equal(fact.state, "queued", "a pending question is not silence");
  assert.equal(fact.requestId, request.id);
  assert.equal(fact.port, PORT);
  assert.equal(fact.initiativeId, id, "the dedupe key names the initiative");
  assert.equal(fact.initiative, "Panel death visibility");

  const line = initiativeAttachLine(fact);
  assert.match(line, new RegExp(`^queued on ${PORT} - "Panel death visibility" is waiting on your answer`));
  assert.match(line, new RegExp(request.id), "the reader can go and answer THIS question");
});

test("queued elsewhere: a question another panel holds is read off the history, and no port is invented", () => {
  const { initiatives } = store();
  const hist = history();
  const id = askRow(hist);
  // A dock with nothing in it: this panel is not the one that took the ask, which is the split-instance shape.
  const remoteWrites = new RemoteWrites({ onLog: () => {}, onEvent: () => {}, timeoutSeconds: 300 });

  const fact = runInitiativeFact({ tree: TREE, initiatives, remoteWrites, permissionsHistory: hist, port: PORT });
  assert.equal(fact.state, "queued");
  assert.equal(fact.requestId, id);
  assert.equal(fact.port, null, "the history carries no port, so none is claimed");
  assert.equal(fact.initiative, "Panel death visibility", "the title comes back out of the command text");

  const line = initiativeAttachLine(fact);
  assert.match(line, /^queued on another panel's dock/, "and the line says WHICH dock rather than a number it cannot know");
  assert.doesNotMatch(line, new RegExp(String(PORT)), "no port is quoted for a question this panel does not hold");
});

test("not attempted, with the reason: a deny is reported as an attempt, never as silence", () => {
  const { initiatives } = store();
  const hist = history();
  const id = askRow(hist);
  hist.answered(id, { choice: "deny", by: "reader" });

  const fact = runInitiativeFact({ tree: TREE, initiatives, remoteWrites: null, permissionsHistory: hist, port: PORT });
  assert.equal(fact.state, "not attempted");
  assert.match(fact.why, new RegExp(`the attach question \\(${id}\\) was answered deny`));
  assert.match(initiativeAttachLine(fact), /^not attempted - the attach question/);
});

test("not attempted, plain: a tree nobody tried to file says so out loud", () => {
  const { initiatives } = store();
  const fact = runInitiativeFact({ tree: OTHER_TREE, initiatives, remoteWrites: null, permissionsHistory: null, port: PORT });
  assert.equal(fact.state, "not attempted");
  assert.match(fact.why, /no initiative attachment names this tree and no attach question is waiting/);
  assert.match(initiativeAttachLine(fact), /^not attempted - /);
});

test("a run with no tree of its own says why instead of saying nothing", () => {
  const fact = runInitiativeFact({ tree: "", initiatives: store().initiatives, port: PORT });
  assert.equal(fact.state, "not attempted");
  assert.match(fact.why, /no tree of its own/);
});

// ---- the settle carries it ---------------------------------------------------------------------------------------
//
// The payload is the thing a reader and the board assistant actually see, so the fact is driven through the shipped
// `Jobs.finalise` rather than assembled by hand.

function boot({ reader } = {}) {
  const logs = [];
  const jobs = new Jobs({ config: { jobsFile: file("jobs"), defaultCwd: dir }, onEvent: () => {}, onLog: (m) => logs.push(String(m)) });
  if (reader) jobs.initiativeFactFor = reader;
  return { jobs, logs };
}

function card(id, over = {}) {
  return {
    id,
    thread: `wtgui-${id}`,
    turn: 1,
    prompt: `the run ${id}`,
    cwd: TREE,
    sessionId: `wtgui-${id}`,
    status: "running",
    exitCode: null,
    startedAt: new Date(Date.now() - 5000).toISOString(),
    endedAt: null,
    lines: [],
    ...over,
  };
}

function close(jobs) {
  for (const j of jobs.jobs.values()) {
    clearTimeout(j.timer);
    clearInterval(j.poller);
    clearInterval(j.statsTimer);
  }
  clearInterval(jobs.titleSweep);
  clearInterval(jobs.approvalSweep);
  clearInterval(jobs.approvalReconcile);
  clearTimeout(jobs.persistTimer);
}

test("the settle puts the fact on the payload and the notice prints it", () => {
  const { initiatives, id } = store();
  const { remoteWrites, request } = dock({ initiative: id });
  const { jobs } = boot({
    reader: (j) => runInitiativeFact({ tree: jobTreePath(j), initiatives, remoteWrites, permissionsHistory: null, port: PORT }),
  });
  const j = card("j-fact-1");
  jobs.jobs.set(j.id, j);

  jobs.settle(j, "completed", { output: "landed", exit_code: 0 });
  try {
    assert.equal(j.completion.initiative?.state, "queued", "the payload carries the attach fact");
    assert.equal(j.completion.initiative?.port, PORT);
    assert.equal(j.completion.initiative?.requestId, request.id);
    assert.equal(j.completion.initiative?.initiativeId, id);

    const notice = renderCompletionNotice(j.completion);
    assert.match(notice, /initiative attach: queued on 7391/, "the notice the assistant reads says so");
  } finally {
    close(jobs);
  }
});

// THE ROW'S OWN CASE, END TO END: the attach was posted while the run's own panel was down, so the instance that
// settles the run is not the instance that took the POST. Nothing is in its dock; the durable history is the only
// record, and the completion payload must still say the attach is queued rather than saying nothing.
test("an attach posted while the run's own panel is down reads queued at the settle", () => {
  const { initiatives } = store();
  const hist = history();
  const id = askRow(hist);
  const { jobs } = boot({
    reader: (j) =>
      runInitiativeFact({
        tree: jobTreePath(j),
        initiatives,
        // This panel's dock is empty: the ask went to the instance that died, and the history is what is left.
        remoteWrites: new RemoteWrites({ onLog: () => {}, onEvent: () => {}, timeoutSeconds: 300 }),
        permissionsHistory: hist,
        port: PORT,
      }),
  });
  const j = card("j-fact-down");
  jobs.jobs.set(j.id, j);
  jobs.settle(j, "completed", { output: "the work is done", exit_code: 0 });
  try {
    assert.equal(j.completion.initiative?.state, "queued", "the payload does not stay silent about a lost attach");
    assert.equal(j.completion.initiative?.requestId, id);
    const notice = renderCompletionNotice(j.completion);
    assert.match(notice, /initiative attach: queued on another panel's dock/, "and it says which dock is holding it");
  } finally {
    close(jobs);
  }
});

test("a panel with no initiative store, or a reader that throws, claims nothing", () => {
  const plain = boot();
  const j1 = card("j-fact-2");
  plain.jobs.jobs.set(j1.id, j1);
  plain.jobs.settle(j1, "completed", { output: "done", exit_code: 0 });
  try {
    assert.equal(j1.completion.initiative, null, "no store, no claim");
    assert.doesNotMatch(renderCompletionNotice(j1.completion), /initiative attach/);
  } finally {
    close(plain.jobs);
  }

  const broken = boot({
    reader: () => {
      throw new Error("the file is not readable");
    },
  });
  const j2 = card("j-fact-3");
  broken.jobs.jobs.set(j2.id, j2);
  broken.jobs.settle(j2, "completed", { output: "done", exit_code: 0 });
  try {
    assert.equal(j2.status, "done", "a failed map read never fails the settle");
    assert.equal(j2.completion.initiative, null);
    assert.match(broken.logs.join("\n"), /the initiative map could not be read at the settle/, "and the panel says so");
  } finally {
    close(broken.jobs);
  }
});

test("the payload keeps the field out of an unmeasured record, and copies it when one is handed in", () => {
  const bare = completionPayload({ thread: "t", status: "done", endedAt: new Date().toISOString() });
  assert.equal(bare.initiative, null, "a record built before this field existed reads as not measured");
  const fact = { state: "not attempted", why: "no initiative attachment names this tree and no attach question is waiting" };
  const withFact = completionPayload({ thread: "t", status: "done", endedAt: new Date().toISOString(), initiative: fact });
  assert.deepEqual(withFact.initiative, fact);
  assert.match(renderCompletionNotice(withFact), /initiative attach: not attempted - no initiative attachment names this tree/);
});
