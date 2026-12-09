// THE PROFILE'S FAILURES, AND THE RUN THAT MUST NOT DIE (queue row 1030).
//
// Five drills, each one a fact the row asks for by name, driven against the shipped `Jobs` and `RestartController`
// over a fake gateway that records every URL and Authorization header it is sent - plus the restored-card case, which
// is the same park met by a card a panel restart brought back:
//
//   1. REFUSAL 401 `key` - a served profile whose own .env carries no API_SERVER_KEY refuses the run BY NAME, settles
//      the card `failed` with `errorKind: "refused"` and sends not one POST /v1/runs. Hermes fails a named profile
//      closed, so this is the refusal the gateway itself would give.
//   2. REFUSAL 404 `profile_unknown` - a name the live gateway does not publish refuses by name, no base is built from
//      it, and nothing is posted at the default one either.
//   3. THE PROFILE REMOVED MID-RUN PARKS THE RUN, NEVER KILLS IT - the served set loses the profile while the run is
//      live; the poll and the orphan sweep must both read the prefix's 404 body and leave the card LIVE with a hold
//      that names the profile. When the served set publishes the profile again the hold releases on its own and the
//      run is asked at its own base again; nothing is re-posted.
//   4. THE HOST-RESTART DRILL - two live runs on two profiles, one gateway restart driven through the real
//      RestartController with its restart, identity and proof injected, so NO PROCESS IS STOPPED. Every live run comes
//      out `interrupted` with the gateway-restarted reason, and each run's card still names its own profile.
//   5. THE POLL BASE OF A PARKED RUN - while parked, every request for the run went to ITS profile base, and the
//      listener base really does 404 that run id in the fixture, so a door that fell back would have settled it dead.
//   6. THE RESTORED CARD - a live card a panel restart brought back parses the same prefix 404 and parks; it is never
//      written off as a restart's casualty just because it was the first card to ask.
//
// The fixture's shape is the defect: a run posted at `/p/<name>` does not exist at the listener base, and a profile
// removed from `served` answers the prefix's own 404 `profile_unknown` before it ever looks at the run.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { RestartController } from "../lib/restart.js";

const LISTENER = "http://gateway.test:8642";
const PANEL_KEY = "panel-key";
const PROFILE = "intelligent-automation";
const SECOND = "second-profile";
const PROFILE_BASE = `${LISTENER}/p/${PROFILE}`;
const SECOND_BASE = `${LISTENER}/p/${SECOND}`;
const PROFILE_KEY = "profile-key-1";
const SECOND_KEY = "profile-key-2";

const answer = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

// A Hermes home the resolver reads. `served` is the live gateway's published roster, written here and rewritten by a
// drill that removes a profile mid-run; `keys` says which profiles carry their own API_SERVER_KEY.
async function hermesHome(t, { served = [PROFILE, SECOND], keys = { [PROFILE]: PROFILE_KEY, [SECOND]: SECOND_KEY } } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-drills-home-"));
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
  // The default profile's key, and the provider key a queued restart's preflight reads.
  await writeFile(path.join(home, ".env"), `API_SERVER_KEY=${PANEL_KEY}\nOPENROUTER_API_KEY=drill-provider-key\n`);
  for (const [name, key] of Object.entries(keys)) {
    if (key) await writeFile(path.join(home, "profiles", name, ".env"), `API_SERVER_KEY=${key}\n`);
  }
  process.env.HERMES_HOME = home;
  return { dir, home, writeState, writeKey: (name, key) => writeFile(path.join(home, "profiles", name, ".env"), key ? `API_SERVER_KEY=${key}\n` : "") };
}

// The gateway, with the defect in it: a run of a profile does not exist at the listener base, and an unserved profile
// is refused by the PREFIX before the run route is read - body and code verbatim from the live gateway's 404.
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
    const headers = init.headers || {};
    calls.push({ url: u, method, auth: String(headers.Authorization || headers.authorization || "(none)") });
    const name = profileOf(u);
    if (name !== "default" && !state.served.has(name)) {
      return answer({ error: "Unknown or unconfigured profile", code: "profile_unknown" }, 404);
    }
    if (u.endsWith("/v1/capabilities")) return answer({ features: {}, version: "drill" });
    if (/\/v1\/runs$/.test(u) && method === "POST") {
      const id = `run_${name}_${runs.size + 1}`;
      runs.set(id, { name, status: "running", pendingSteer: null });
      return answer({ run_id: id });
    }
    const mine = /^(.*)\/v1\/runs\/([^/]+)(\/.*)?$/.exec(u);
    if (mine) {
      const base = mine[1];
      const id = mine[2];
      const rest = mine[3] || "";
      const run = runs.get(id);
      // THE DEFECT: the listener base has no record of a profile's run, whether or not it is live.
      if (base === LISTENER) return answer({ error: { code: "run_not_found" } }, 404);
      if (!run) return answer({ error: { code: "run_not_found" } }, 404);
      if (rest === "" && method === "GET") return answer({ status: run.status, run_id: id });
      if (rest === "/stop" && method === "POST") {
        run.status = "stopped";
        return answer({ status: "stopped" });
      }
      if (rest === "/events") return answer({ error: "no stream yet" }, 404);
      return answer({ ok: true });
    }
    return answer({ ok: true });
  };
  return { calls, handler, state, runs };
}

async function panel(t, { home, gateway }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-drills-"));
  const events = [];
  const jobs = new Jobs({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      apiServer: { url: LISTENER, key: PANEL_KEY },
      jobMaxRuntimeSeconds: 7200,
      defaultCwd: dir,
    },
    onEvent: (e) => events.push(e),
    onLog: () => {},
    children: { killScope: () => 0 },
  });
  const real = globalThis.fetch;
  globalThis.fetch = gateway.handler;
  t.after(async () => {
    globalThis.fetch = real;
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
    await rm(dir, { recursive: true, force: true });
    assert.ok(home, "the Hermes home was written");
  });
  return { jobs, events, dir };
}

// One accepted run on a profile, with its poller stopped so a drill's own call list is the door it is exercising.
async function liveRun(p, profile) {
  const made = await p.jobs.create({ prompt: "read the board", cwd: p.jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: profile });
  assert.equal(made.status, "running", `the run was accepted: ${made.error || ""}`);
  const record = p.jobs.jobs.get(made.id);
  clearInterval(record.poller);
  await new Promise((r) => setTimeout(r, 40)); // let follow()'s first stream attempt land
  return record;
}

const runRequests = (calls) => calls.filter((c) => c.method === "GET" && /\/v1\/runs\/[^/]+$/.test(c.url));

test("drill 1 - refusal 401 key: a served profile with no API_SERVER_KEY refuses by name and posts nothing", async (t) => {
  const hermes = await hermesHome(t, { keys: { [SECOND]: SECOND_KEY } });
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const before = gateway.calls.length;
  const job = await p.jobs.create({ prompt: "read the board", cwd: p.jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: PROFILE });
  assert.equal(job.status, "failed");
  assert.equal(job.errorKind, "refused");
  assert.equal(job.errorCode, "profile_refused");
  assert.deepEqual({ status: job.gatewayRefused.status, code: job.gatewayRefused.code }, { status: 401, code: "key" });
  assert.equal(job.gatewayProfile, PROFILE, "the card names the profile it was refused FOR");
  assert.equal(job.gatewayBase, null, "no base is claimed for a run that never went out");
  assert.equal(gateway.calls.slice(before).filter((c) => /\/v1\/runs$/.test(c.url) && c.method === "POST").length, 0, "not one POST /v1/runs");
});

test("drill 2 - refusal 404 profile_unknown: an unserved name refuses by name, builds no base and posts nothing", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const before = gateway.calls.length;
  const job = await p.jobs.create({ prompt: "read the board", cwd: p.jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: "no-such-profile" });
  assert.equal(job.status, "failed");
  assert.equal(job.errorKind, "refused");
  assert.deepEqual({ status: job.gatewayRefused.status, code: job.gatewayRefused.code }, { status: 404, code: "profile_unknown" });
  assert.equal(job.gatewayProfile, "no-such-profile");
  assert.equal(job.gatewayBase, null);
  assert.equal(gateway.calls.slice(before).some((c) => c.url.includes("/p/no-such-profile")), false, "no base was built from the refused name");
  assert.equal(gateway.calls.slice(before).filter((c) => c.method === "POST" && /\/v1\/runs$/.test(c.url)).length, 0, "nothing was posted");
});

test("drill 3 - the profile removed mid-run: the run PARKS with a hold that names the profile, and releases on the served set", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const record = await liveRun(p, PROFILE);
  assert.equal(record.status, "running");

  // The profile is removed from the served set while the run is live. Every request for it now meets the prefix:
  // the router the requests meet, and the file the resolver reads, are the same served set.
  const unserved = async (...names) => {
    gateway.state.served = new Set(names);
    await hermes.writeState(names);
  };
  await unserved(SECOND);
  await p.jobs.poll(record);
  assert.equal(record.status, "running", "the run is NOT settled by a prefix refusal");
  assert.equal(record.error || "", "", "and no dead-run sentence was written");
  assert.deepEqual(
    { kind: record.profileHold.kind, value: record.profileHold.value, code: record.profileHold.code, base: record.profileHold.base },
    { kind: "profile", value: PROFILE, code: "profile_unknown", base: PROFILE_BASE },
    "the hold reads the profile by name and the base it is parked at",
  );
  assert.match(record.profileHold.why, new RegExp(`${PROFILE}.*parked, not ended`));

  // The 15s sweep must agree with the poll: still live, still held, not `lost`.
  const lost = await p.jobs.sweepOrphanedRuns();
  assert.deepEqual(lost, [], "the sweep lost nothing");
  assert.equal(record.status, "running");
  assert.equal(p.jobs.reapExempt(record), `its gateway profile ${PROFILE} is not served`, "the reaper stands down while the profile is gone");

  // The served set publishes it again: the hold releases on its own, and the run is asked at its own base again.
  await unserved(PROFILE, SECOND);
  gateway.calls.length = 0;
  await p.jobs.sweepOrphanedRuns();
  assert.equal(record.profileHold, null, "the park released");
  assert.equal(record.status, "running", "and the run is still live");
  assert.ok(gateway.calls.some((c) => c.url === `${PROFILE_BASE}/v1/runs/${record.runId}`), `the released run was asked at its own base (${gateway.calls.map((c) => c.url).join(", ")})`);

  // A run that then really ends is settled by the gateway's own word - the park never spent its result.
  gateway.runs.get(record.runId).status = "completed";
  await p.jobs.poll(record);
  assert.equal(record.status, "done");
  assert.equal(record.profileHold, null);
});

test("drill 4 - the host-restart drill: two live runs on two profiles both park on the restart, and each card names its profile", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const first = await liveRun(p, PROFILE);
  const second = await liveRun(p, SECOND);
  assert.deepEqual([first.status, second.status], ["running", "running"]);

  // ONE PROCESS, ONE RESTART - and no process is stopped by this drill: the identity moves from a stub pid to another,
  // the restart command and the proof turn are injected, and the stop-and-start fallback is armed to fail loudly if it
  // is ever reached (it would mean the drill depended on killing a process that does not exist).
  let pid = 4100;
  const fallbacks = [];
  const controller = new RestartController({
    config: { restartFile: path.join(p.dir, "restart.json"), pythonBin: "node" },
    jobs: p.jobs,
    assistant: null,
    home: hermes.home,
    log: () => {},
    credentials: () => ({ url: LISTENER, key: PANEL_KEY }),
    identity: () => ({ pid, startTime: "drill", state: "running" }),
    runGatewayRestart: () => {
      pid += 1;
      return { command: "drill gateway restart (stub)", pid: 999, log: "", at: new Date().toISOString() };
    },
    proveGateway: () => ({ ok: true, stage: "turn", runId: "run_proof", status: 200, output: "ok", ms: 1 }),
    stopProcess: (p_) => {
      fallbacks.push(["stopProcess", p_]);
      return { ok: false, reason: "the drill must not stop a process" };
    },
    spawnGateway: (plan) => {
      fallbacks.push(["spawnGateway", plan]);
      return { pid: null };
    },
    sleepFn: async () => {},
    pollMs: 1,
  });

  // `execute()` is the same path `request()` takes once its wait is over: the real `executeGateway`, which settles
  // every live run BEFORE anything is stopped and then runs the injected restart and proof.
  const entry = {
    id: "drill-gateway-restart",
    target: "gateway",
    reason: "drill: two live runs on two profiles",
    requestedBy: "drill",
    state: "queued",
    queuedAt: new Date().toISOString(),
  };
  controller.queue.push(entry);
  await controller.execute(entry);

  assert.equal(entry.state, "done");
  assert.equal(entry.outcome.ok, true, "the restart's own verdict is a success");
  assert.equal(entry.interrupted.length, 2, "both live runs were given the restart's verdict");
  assert.deepEqual(fallbacks, [], "nothing was stopped or spawned: the drill never depended on a missing process");

  for (const [record, profile, base] of [
    [first, PROFILE, PROFILE_BASE],
    [second, SECOND, SECOND_BASE],
  ]) {
    assert.equal(record.status, "interrupted");
    assert.match(record.error, /^the gateway restarted while this was running/);
    const card = p.jobs.list().find((j) => j.id === record.id);
    assert.equal(card.gatewayProfile, profile, `the card names its profile (${profile})`);
    assert.equal(card.gatewayBase, base, `and the base that served it (${base})`);
  }
});

test("drill 5 - the poll base of a parked run is its own profile base, and the listener base 404s that run id", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const record = await liveRun(p, PROFILE);
  gateway.state.served = new Set([SECOND]);
  await hermes.writeState([SECOND]);

  gateway.calls.length = 0;
  await p.jobs.poll(record);
  await p.jobs.sweepOrphanedRuns();
  const asked = runRequests(gateway.calls);
  assert.ok(asked.length >= 1, `the parked run was asked (${gateway.calls.map((c) => c.url).join(", ")})`);
  for (const c of asked) {
    assert.equal(c.url, `${PROFILE_BASE}/v1/runs/${record.runId}`, "every ask went to the run's own profile base");
    assert.equal(c.auth, `Bearer ${PROFILE_KEY}`, "with that profile's key");
  }
  assert.equal(gateway.calls.some((c) => c.url.startsWith(`${LISTENER}/v1/runs/`)), false, "no door fell back to the default base");

  // The fallback would have been fatal, not harmless: the same id at the listener base answers 404 in the fixture.
  const atDefault = await gateway.handler(`${LISTENER}/v1/runs/${record.runId}`);
  assert.equal(atDefault.status, 404, "the default base really does 404 this run - a fallback would have settled it dead");
  assert.equal(record.status, "running", "the run is parked, never dead");
  assert.equal(record.profileHold.value, PROFILE);
});

test("drill 6 - a RESTORED card parks on an unserved profile instead of being written off as a restart", async (t) => {
  const hermes = await hermesHome(t);
  const gateway = fakeGateway({ served: [PROFILE, SECOND] });
  const p = await panel(t, { home: hermes.home, gateway });
  const record = await liveRun(p, PROFILE);
  // A card a panel restart brought back: live and owed one question to the gateway.
  record.awaitingGateway = true;
  await hermes.writeState([SECOND]);
  gateway.state.served = new Set([SECOND]);

  const { action } = await p.jobs.settleRestoredRun(record);
  assert.equal(action, "held", "the reconcile parks the card; it is not re-attached and not written off");
  assert.equal(record.status, "running", "the restored card stays live");
  assert.equal(record.profileHold?.value, PROFILE);
  assert.match(record.error || "", /^$/, "and carries no dead-run sentence");
});
