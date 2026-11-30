// AN EPHEMERAL RUN LEAVES NO SESSION BEHIND (queue row 783).
//
// A job marked EPHEMERAL at its cut - `SPAWN EPHEMERAL <project> | ...` - says its transcript is not something anyone
// is meant to read again: the record is the branch, the pull request and the card. So when that run settles, on the
// path that already writes the outcome and the exit code, the panel asks the gateway to delete the session with its
// OWN key (`DELETE /api/sessions/<id>`) and journals the act.
//
// The contract these tests pin, one case each:
//   * the SPAWN line carries the marker with no new separator, and an ordinary SPAWN never carries it;
//   * an ephemeral job calls DELETE exactly once at settle, with the panel's key, and the card says so;
//   * a second finalise (the tree measurement re-reads the outcome) does not send a second DELETE;
//   * a job without the flag never calls it at all;
//   * a session another LIVE run still holds is never deleted;
//   * the panel's own assistant session is never deleted, marker or no marker;
//   * a refused DELETE is journalled and leaves the settle exactly as it was.
//
//   node --test test/ephemeral-settle.test.js
//
// WHAT IS DRIVEN: the shipped `Jobs.settle` / `finalise` / `retireEphemeralSession` and the shipped `parseActions` /
// `actionGrammar`, against a stub gateway on an ephemeral loopback port. No panel process is started and the live
// gateway is never touched.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { Jobs } from "../lib/jobs.js";
import { actionGrammar, parseActions } from "../lib/assistant/actions.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-ephemeral-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeoutMs = 4000, stepMs = 10, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    let got = false;
    try {
      got = await fn();
    } catch {
      got = false;
    }
    if (got) return true;
    if (Date.now() > until) throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    await sleep(stepMs);
  }
}

// A gateway that records every session DELETE it is handed and answers the code the test asks for. Nothing else is
// served: this panel is only ever asked about the delete here, and anything else it sends is recorded as `other`.
function makeGateway({ answer = () => 200, routeOf404 = "session" } = {}) {
  const state = { deletes: [], other: [] };
  const json = (res, code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const server = createServer((req, res) => {
    const parts = String(req.url || "").split("/").filter(Boolean);
    if (req.method === "DELETE" && parts[0] === "api" && parts[1] === "sessions") {
      const id = decodeURIComponent(parts[2] || "");
      state.deletes.push({ id, authorization: String(req.headers.authorization || "") });
      const code = Number(answer(id)) || 200;
      if (code === 404 && routeOf404 === "route") return json(res, 404, { error: { message: "not found" } });
      if (code === 404) return json(res, 404, { error: { message: "Session not found", code: "session_not_found" } });
      if (code >= 400) return json(res, code, { error: { message: "internal error", code: "boom" } });
      return json(res, 200, { id, deleted: true });
    }
    state.other.push(`${req.method} ${req.url}`);
    return json(res, 404, { error: { message: "not found" } });
  });
  return {
    state,
    listen: () => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`))),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

let seq = 0;

// The shipped store over a store file of its own, with the panel's log kept for the assertions.
async function boot(t, { answer, routeOf404 } = {}) {
  const gw = makeGateway({ answer, routeOf404 });
  const url = await gw.listen();
  const logs = [];
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, `jobs-${++seq}.json`), defaultCwd: dir, apiServer: { url, key: "test-key" } },
    onEvent: () => {},
    onLog: (line) => logs.push(String(line)),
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
    clearInterval(jobs.approvalReconcile);
    clearTimeout(jobs.persistTimer);
    await gw.close();
  });
  return { jobs, gw, logs };
}

// A live card, as the settle path finds it: the shape `settle` reads, not a full record built by `create`.
function card(id, over = {}) {
  return {
    id,
    thread: `wtgui-${id}`,
    turn: 1,
    prompt: `the run ${id}`,
    cwd: null,
    sessionId: `wtgui-${id}`,
    status: "running",
    exitCode: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    lines: [],
    ...over,
  };
}

const said = (j) => (j.lines || []).map((l) => String(l.text || "")).join("\n");

test("the SPAWN line carries EPHEMERAL with no new separator, and an ordinary SPAWN never does", () => {
  const acts = parseActions(
    [
      "SPAWN EPHEMERAL #783 agent-worktree-gui | land row 783",
      "SPAWN EPHEMERAL IN C:/ProjectDevelopment/agent-worktree-gui | continue there",
      "SPAWN #12 agent-worktree-gui | ordinary work",
      "SPAWN EPHEMERAL FROM wtgui/roll-up agent-worktree-gui | cut from the roll-up",
    ].join("\n"),
  );
  assert.equal(acts.spawn.length, 4, "all four SPAWN lines parsed");
  assert.deepEqual(acts.unparsed, [], "the marker never reads as a dropped line");
  const [cut, inside, plain, from] = acts.spawn;
  assert.equal(cut.ephemeral, true, "SPAWN EPHEMERAL marks the run");
  assert.equal(cut.taskId, 783, "and the task id that follows it still parses");
  assert.equal(cut.target, "agent-worktree-gui", "the project is not swallowed by the marker");
  assert.equal(inside.ephemeral, true, "SPAWN EPHEMERAL IN marks a run in a standing tree");
  assert.equal(inside.existing, true);
  assert.equal(inside.target, "C:/ProjectDevelopment/agent-worktree-gui");
  assert.equal(plain.ephemeral, false, "a line without the word is not ephemeral");
  assert.equal(plain.taskId, 12);
  assert.equal(from.ephemeral, true, "SPAWN EPHEMERAL FROM marks the run too");
  assert.equal(from.from, "wtgui/roll-up");
  assert.equal(from.target, "agent-worktree-gui");
  const grammar = actionGrammar({}, {}).join("\n");
  assert.match(grammar, /SPAWN \[EPHEMERAL\]/, "the prompt offers the marker");
  assert.match(grammar, /deletes its gateway session/, "and says what it costs");
});

test("an ephemeral job calls DELETE once at settle, with the panel's key, and the card says so", async (t) => {
  const { jobs, gw, logs } = await boot(t);
  const j = card("j-e1", { ephemeral: true, runId: "run_e1" });
  jobs.jobs.set(j.id, j);

  jobs.settle(j, "completed", { output: "done", exit_code: 0 });

  assert.equal(j.status, "done", "the settle still settles");
  assert.equal(j.exitCode, 0, "and still records the exit code");
  await waitFor(() => gw.state.deletes.length === 1, { what: "the session DELETE" });
  await waitFor(() => j.ephemeralRetired?.status === "deleted", { what: "the delete's answer on the record" });

  assert.deepEqual(gw.state.deletes.map((d) => d.id), [j.sessionId], "the DELETE names this run's session");
  assert.equal(gw.state.deletes[0].authorization, "Bearer test-key", "it is sent with the panel's own key");
  assert.match(said(j), /ephemeral run: session .* deleted at the gateway/, "the card journals the act");
  assert.ok(logs.some((l) => /ephemeral session .* deleted at the gateway/.test(l)), "and the panel log does too");
});

test("a second finalise does not send a second DELETE", async (t) => {
  const { jobs, gw } = await boot(t);
  const j = card("j-e2", { ephemeral: true });
  jobs.jobs.set(j.id, j);
  jobs.settle(j, "completed", { output: "done" });
  await waitFor(() => j.ephemeralRetired?.status === "deleted", { what: "the first delete" });

  // This is what `measureTree` does to a settled card: finalise again with the outcome already on the record.
  jobs.finalise(j, { runStatus: "completed", run: {} });
  jobs.finalise(j, {});
  await sleep(150);

  assert.equal(gw.state.deletes.length, 1, "one run, one delete");
});

test("a job without the flag never calls DELETE", async (t) => {
  const { jobs, gw } = await boot(t);
  const j = card("j-plain");
  jobs.jobs.set(j.id, j);

  jobs.settle(j, "completed", { output: "done" });
  await sleep(200);

  assert.equal(j.status, "done", "the ordinary run settled");
  assert.equal(gw.state.deletes.length, 0, "an unmarked run's session is left alone");
  assert.equal(j.ephemeralRetired, undefined, "and no delete was even considered");
});

test("a session another live run still holds is never deleted", async (t) => {
  const { jobs, gw } = await boot(t);
  const j = card("j-e3", { ephemeral: true });
  const live = card("j-e3-reply", { sessionId: j.sessionId, reply: true });
  jobs.jobs.set(j.id, j);
  jobs.jobs.set(live.id, live);

  jobs.settle(j, "completed", { output: "done" });
  await sleep(200);

  assert.equal(gw.state.deletes.length, 0, "the live run's transcript is not taken with the settled card");
  assert.equal(j.ephemeralRetired.status, "skipped");
  assert.equal(j.ephemeralRetired.code, "run_live");
});

test("the panel's own assistant session is never deleted, marker or no marker", async (t) => {
  const { jobs, gw } = await boot(t);
  const j = card("j-own", { ephemeral: true, assistant: true, thread: "panel-assistant-3", sessionId: "panel-assistant-3" });
  jobs.jobs.set(j.id, j);

  jobs.settle(j, "completed", { output: "done" });
  await sleep(200);

  assert.equal(gw.state.deletes.length, 0, "the board's own memory is not a worker's transcript");
  assert.equal(j.ephemeralRetired.code, "panel_assistant_session");
});

test("a 404 the gateway calls session_not_found is recorded as gone, not as a failure", async (t) => {
  const { jobs, gw } = await boot(t, { answer: () => 404 });
  const j = card("j-e5", { ephemeral: true });
  jobs.jobs.set(j.id, j);

  jobs.settle(j, "completed", { output: "done" });
  await waitFor(() => j.ephemeralRetired?.status === "gone", { what: "the gateway's own not-found answer" });

  assert.equal(j.ephemeralRetired.code, "session_not_found", "the gateway's code is kept");
  assert.match(said(j), /was already gone at the gateway/, "the card says the act had already happened");
  assert.equal(gw.state.deletes.length, 1, "it asked once");
});

test("a 404 from a gateway with no such route is a refusal, never a silent 'gone'", async (t) => {
  const { jobs } = await boot(t, { answer: () => 404, routeOf404: "route" });
  const j = card("j-e6", { ephemeral: true });
  jobs.jobs.set(j.id, j);

  jobs.settle(j, "completed", { output: "done" });
  await waitFor(() => j.ephemeralRetired?.status === "refused", { what: "the refusal" });

  assert.equal(j.ephemeralRetired.http, 404);
  assert.match(said(j), /gateway refused the session delete \(http 404\)/, "a route this build does not serve is not a deletion");
});

test("a refused DELETE is journalled and does not fail the settle", async (t) => {
  const { jobs, gw, logs } = await boot(t, { answer: () => 500 });
  const j = card("j-e4", { ephemeral: true });
  jobs.jobs.set(j.id, j);

  jobs.settle(j, "completed", { output: "done", exit_code: 0 });
  await waitFor(() => j.ephemeralRetired?.status === "refused", { what: "the refusal" });

  assert.equal(j.status, "done", "the card is still settled");
  assert.equal(j.exitCode, 0, "the exit code is still the run's");
  assert.equal(j.ephemeralRetired.http, 500);
  assert.equal(j.ephemeralRetired.code, "boom", "the gateway's own code is kept");
  assert.match(said(j), /gateway refused the session delete \(http 500 boom\)/, "the card says the session remains");
  assert.ok(logs.some((l) => /was NOT deleted \(http 500 boom\) - the run is settled anyway/.test(l)), "and the panel log says why");
  assert.equal(gw.state.deletes.length, 1, "it asked once");
});
