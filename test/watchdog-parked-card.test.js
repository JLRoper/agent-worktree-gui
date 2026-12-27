// A PARK IS A PROMISE AND THE CLOCK BREAKS IT (row KEY-741984, 2026-12-27).
//
// Row 1555 named this shape in section 8 of docs/reports/watchdog-start-clock-key-741984-2026-12-27.html and left
// it alone: a LIVE card parked on an unserved gateway profile takes a hold and ONE DIM LINE (lib/jobs.js
// `parkOnProfile`), and from that line on the LINE clock judges it, not the start clock. The park's own sentence
// says the run "is parked at <base>, not ended, and it resumes when the profile is served again". The watchdog
// stopped it after four quiet windows - sixteen minutes on the shipped settings - so the panel killed the card the
// park had promised to keep.
//
// Two facts the tests quote rather than assume:
//   * the field the line clock reads is `turn.lines.at(-1).at` (lib/assistant.js `supervise()`), a writer's stamp
//     in milliseconds, and the bound it is compared against is `Math.max(300_000, quietSeconds * 1000 * 4)`;
//   * the park record itself is `j.profileHold` plus the dim line `parkOnProfile` pushes - both written by the
//     shipped method from a real `Jobs` store over a fake gateway, not by a fixture that copies its wording.
//
// The clock shift is a fixture, not a product change: the test cannot wait sixteen minutes, so after a park it
// moves the park's own line stamp and the hold's stamps back by that much - a record as it stands twenty minutes
// after the park - which is exactly the field the clock reads.
//
// The contract, both directions:
//   A. a card parked on an unserved profile is STILL THERE past the bound, and resumes when the profile returns;
//   B. a running card that never parked is stopped after the same bound exactly as before, and so is the row 1555
//      belt (a card whose run was never accepted): the exemption is the park's, never a thread's and never a licence
//      to hang.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { Jobs } from "../lib/jobs.js";
import { ASSISTANT_DIRECTOR_ID } from "../lib/roles.js";

const LISTENER = "http://gateway.test:8642";
const PANEL_KEY = "panel-key";
const PROFILE = "intelligent-automation";
const SECOND = "second-profile";
const PROFILE_BASE = `${LISTENER}/p/${PROFILE}`;
const PROFILE_KEY = "profile-key-1";
const SECOND_KEY = "profile-key-2";

const MINUTE = 60_000;
// The shipped quiet window (lib/assistant/config.js) and the bound four of them make: sixteen minutes.
const QUIET_SECONDS = 240;
const BOUND_MS = Math.max(300_000, QUIET_SECONDS * 1000 * 4);

const answer = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

// A Hermes home the resolver reads, with the live gateway's published served set in it. A drill rewrites the file
// and the router's own set together, because the requests and the resolver must read one served set.
async function hermesHome(t, { served = [PROFILE, SECOND] } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-parked-home-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, "hermes");
  await mkdir(home, { recursive: true });
  for (const name of [PROFILE, SECOND]) await mkdir(path.join(home, "profiles", name), { recursive: true });
  const writeState = (names) =>
    writeFile(
      path.join(home, "gateway_state.json"),
      JSON.stringify({ platforms: { api_server: { listener_base: LISTENER } }, served_profiles: names.map((name) => ({ profile_id: name })) }),
    );
  await writeState(served);
  await writeFile(path.join(home, ".env"), `API_SERVER_KEY=${PANEL_KEY}\nOPENROUTER_API_KEY=drill-provider-key\n`);
  await writeFile(path.join(home, "profiles", PROFILE, ".env"), `API_SERVER_KEY=${PROFILE_KEY}\n`);
  await writeFile(path.join(home, "profiles", SECOND, ".env"), `API_SERVER_KEY=${SECOND_KEY}\n`);
  process.env.HERMES_HOME = home;
  return { dir, home, writeState };
}

// The gateway with the defect in it: an unserved profile is refused by the PREFIX with the live body's own
// `profile_unknown`, and a run posted at the profile base really is running there when the profile is served.
function fakeGateway({ served }) {
  const calls = [];
  const runs = new Map();
  const state = { served: new Set(served) };
  const profileOf = (url) => {
    const m = /\/p\/([^/]+)\//.exec(url);
    return m ? m[1] : "default";
  };
  const handler = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || "GET").toUpperCase();
    calls.push({ url: u, method });
    const name = profileOf(u);
    if (name !== "default" && !state.served.has(name)) {
      return answer({ error: "Unknown or unconfigured profile", code: "profile_unknown" }, 404);
    }
    if (u.endsWith("/v1/capabilities")) return answer({ features: {}, version: "parked" });
    if (/\/v1\/runs$/.test(u) && method === "POST") {
      const id = `run_${name}_${runs.size + 1}`;
      runs.set(id, { name, status: "running" });
      return answer({ run_id: id });
    }
    const mine = /^(.*)\/v1\/runs\/([^/]+)(\/.*)?$/.exec(u);
    if (mine) {
      const base = mine[1];
      const id = mine[2];
      const rest = mine[3] || "";
      const run = runs.get(id);
      if (base === LISTENER) return answer({ error: { code: "run_not_found" } }, 404);
      if (!run) return answer({ error: { code: "run_not_found" } }, 404);
      if (rest === "" && method === "GET") return answer({ status: run.status, run_id: id });
      if (rest === "/stop" && method === "POST") {
        run.status = "stopped";
        return answer({ status: "stopped" });
      }
      return answer({ ok: true });
    }
    return answer({ ok: true });
  };
  return { calls, handler, state, runs };
}

// One real Jobs store and one real Assistant over the same board. The Assistant's own `endRun` is wrapped so the
// test can name the stops it asked for; the stop that lands is the store's real one.
async function panel(t, { home, gateway }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-parked-"));
  const jobs = new Jobs({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      apiServer: { url: LISTENER, key: PANEL_KEY },
      jobMaxRuntimeSeconds: 7200,
      defaultCwd: dir,
    },
    onEvent: () => {},
    onLog: () => {},
    children: { killScope: () => 0 },
  });
  const real = globalThis.fetch;
  globalThis.fetch = gateway.handler;

  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(
    assistantFile,
    JSON.stringify({ version: 2, settings: { enabled: true, quietSeconds: QUIET_SECONDS }, notes: "", rules: [], watches: [], alerts: [], journal: [] }),
  );
  const ended = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, defaultCwd: dir },
    jobs: {
      list: () => jobs.list(),
      endRun: async (id, opts = {}) => {
        ended.push({ id, ...opts });
        return jobs.endRun(id, opts);
      },
      create: (body) => jobs.create(body),
    },
    getProjects: () => [],
    getRows: () => [],
    onLog: () => {},
  });
  assistant.say = async () => ({ id: "said" });
  assistant.createAssistant({ roleId: ASSISTANT_DIRECTOR_ID });
  const rec = assistant.roster().at(-1);

  t.after(async () => {
    globalThis.fetch = real;
    if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    if (assistant.persistTimer) clearTimeout(assistant.persistTimer);
    if (assistant.settleTimer) clearTimeout(assistant.settleTimer);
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
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    assert.ok(home, "the Hermes home was written");
  });
  return { jobs, events: [], dir, assistant, ended, who: rec.id, thread: rec.threadId };
}

// One accepted run on a profile, with its poller stopped so the drill's own call is the door it exercises.
async function liveRun(p, profile) {
  const made = await p.jobs.create({ prompt: "read the board", cwd: p.jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: profile });
  assert.equal(made.status, "running", `the run was accepted: ${made.error || ""}`);
  const record = p.jobs.jobs.get(made.id);
  clearInterval(record.poller);
  await new Promise((r) => setTimeout(r, 40)); // let follow()'s first stream attempt land
  record.thread = p.thread;
  return record;
}

// The profile leaves the served set while the run is live: the record this test is about is the shipped park's.
async function park(p, record, hermes, gateway, names = [SECOND]) {
  gateway.state.served = new Set(names);
  await hermes.writeState(names);
  await p.jobs.poll(record);
}

// A record as it stands `ms` after its last line: the line stamp and, when one is held, the park's own stamps. The
// line clock reads `lines.at(-1).at`; this is that field and nothing else.
function ageLastLine(record, ms) {
  const at = Date.now() - ms;
  const line = record.lines.at(-1);
  line.at = at;
  if (record.profileHold) {
    record.profileHold.at = new Date(at).toISOString();
    record.profileHold.since = new Date(at).toISOString();
  }
  return line;
}

// What the watchdog's own arithmetic says about a record, so a test can prove the bound is passed rather than
// assume the reader believes it.
const quietOf = (record) => Date.now() - (Number(record.lines.at(-1)?.at) || Date.parse(record.startedAt || ""));

test("the bound this row is about is four quiet windows, sixteen minutes on the shipped settings", () => {
  assert.equal(QUIET_SECONDS * 1000 * 4, 960_000);
  assert.equal(BOUND_MS, 16 * MINUTE);
});

// ---- A. THE PARK WAITS ------------------------------------------------------------------------------------------

test("a live card parked on an unserved profile is still there past the bound, though the park's dim line is what the clock reads", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const record = await liveRun(p, PROFILE);

  await park(p, record, hermes, gateway);
  assert.equal(record.status, "running", "the park is not a settle");
  assert.ok(record.profileHold, "the park's own record names the profile");
  assert.equal(record.profileHold.value, PROFILE);
  // The park's promise, in its own words on the card.
  assert.match(record.lines.at(-1).text, /is parked at .*not ended, and it resumes when the profile is served again/);
  assert.match(record.profileHold.why, new RegExp(`${PROFILE}.*parked, not ended`));

  ageLastLine(record, 20 * MINUTE);
  assert.ok(quietOf(record) > BOUND_MS, "the line clock's own arithmetic is past the sixteen minute bound");

  const out = p.assistant.supervise();
  assert.deepEqual(out.stalledTurns, [], "a park is a wait, not a silence");
  assert.equal(p.ended.length, 0, "nothing was stopped");
  assert.equal(record.status, "running", "the card the park promised to keep is still there");
  assert.ok(record.profileHold, "and it still holds the profile it is waiting for");
});

test("the same parked card resumes when the profile is served again: the hold releases and the run is asked at its own base", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const record = await liveRun(p, PROFILE);
  await park(p, record, hermes, gateway);
  ageLastLine(record, 20 * MINUTE);
  assert.deepEqual(p.assistant.supervise().stalledTurns, [], "parked past the bound, still not stopped");

  // The served set publishes the profile again. The sweep is the park's own clock and releases it with no click.
  gateway.state.served = new Set([PROFILE, SECOND]);
  await hermes.writeState([PROFILE, SECOND]);
  gateway.calls.length = 0;
  await p.jobs.sweepOrphanedRuns();
  assert.equal(record.profileHold, null, "the park released");
  assert.equal(record.status, "running", "and the run is still live");
  assert.match(record.lines.at(-1).text, /is served again - this run is being asked at .* again/);
  assert.ok(
    gateway.calls.some((c) => c.url === `${PROFILE_BASE}/v1/runs/${record.runId}`),
    `the released run was asked at its own base (${gateway.calls.map((c) => c.url).join(", ")})`,
  );

  // The watchdog judges the released card from the release line: it just spoke, so nothing is stopped.
  assert.deepEqual(p.assistant.supervise().stalledTurns, []);
  assert.equal(p.ended.length, 0);

  // And the run's own word settles it as it would have before the park.
  gateway.runs.get(record.runId).status = "completed";
  await p.jobs.poll(record);
  assert.equal(record.status, "done");
});

test("a released park is judged again: the same card, silent past the bound after its release, is stopped", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const record = await liveRun(p, PROFILE);
  await park(p, record, hermes, gateway);
  gateway.state.served = new Set([PROFILE, SECOND]);
  await hermes.writeState([PROFILE, SECOND]);
  await p.jobs.sweepOrphanedRuns();
  assert.equal(record.profileHold, null, "the park released");

  // The exemption is the park's, not the card's: once the hold is gone the line clock finishes the job it exists for.
  ageLastLine(record, 20 * MINUTE);
  const out = p.assistant.supervise();
  assert.deepEqual(
    out.stalledTurns,
    [{ assistantId: p.who, thread: p.thread, turnId: record.id }],
    "the released run that went quiet is stopped",
  );
  assert.equal(p.ended.length, 1);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(record.status, "cancelled");
});

// ---- B. THE BELT STAYS PINNED -----------------------------------------------------------------------------------

test("a running card that never parked is stopped after the same bound, with a parked card beside it on the thread", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const parked = await liveRun(p, PROFILE);
  await park(p, parked, hermes, gateway);
  ageLastLine(parked, 20 * MINUTE);

  // A second live card on the SAME thread that never parked: it wrote a line twenty minutes ago and nothing since.
  // This is the card the line clock is for, and the parked one beside it must not carry it.
  const silent = await liveRun(p, SECOND);
  silent.lines = [{ kind: "tool", text: "terminal · npm run build", at: Date.now() - 20 * MINUTE }];

  const out = p.assistant.supervise();
  assert.deepEqual(out.stalledTurns, [{ assistantId: p.who, thread: p.thread, turnId: silent.id }], "only the silent card is stopped");
  assert.equal(p.ended.length, 1);
  assert.equal(p.ended[0].id, silent.id);
  assert.equal(parked.status, "running", "the parked card beside it is untouched");
  assert.ok(parked.profileHold, "and keeps its hold");
});

test("the row 1555 belt stays pinned: an unspoken card whose run was never accepted is still stopped by the start clock", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const parked = await liveRun(p, PROFILE);
  await park(p, parked, hermes, gateway);
  ageLastLine(parked, 20 * MINUTE);

  // The belt's own population: a card written `starting` with no line and no run id (lib/jobs/job-record.js), the
  // POST that never landed. It is not parked, so the park's exemption must leave it exactly where row 1555 left it.
  const unspoken = await liveRun(p, SECOND);
  Object.assign(unspoken, { status: "starting", runId: null, lines: [], startedAt: new Date(Date.now() - 40 * MINUTE).toISOString() });

  const out = p.assistant.supervise();
  assert.deepEqual(
    out.stalledTurns,
    [{ assistantId: p.who, thread: p.thread, turnId: unspoken.id }],
    "the start clock is the only stop left for it, and it fires",
  );
  assert.equal(p.ended.length, 1);
  assert.equal(p.ended[0].id, unspoken.id);
  assert.equal(parked.status, "running", "the parked card beside it is still waiting");
});
