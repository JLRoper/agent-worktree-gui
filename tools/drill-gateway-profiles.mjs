// THE FIVE GATEWAY-PROFILE DRILLS (queue row 1030), each one named, each one refusing to pass on a coincidence.
//
//   node tools/drill-gateway-profiles.mjs                 # the fake half, then the live refusals on this box
//   node tools/drill-gateway-profiles.mjs --no-live       # the fake half only (a box with no gateway up)
//
// WHAT EACH DRILL PROVES, AND WHAT WOULD PASS IT BY ACCIDENT
//
//   1. `refusal-401-key`        A served profile whose own .env carries no API_SERVER_KEY refuses a run BY NAME
//                                (401 `key`) and sends not one POST /v1/runs. Passed by accident if the run falls back
//                                to the default base: the drill asserts the recorded refused profile and a null base.
//   2. `refusal-404-profile_unknown`
//                                An unserved name refuses by name (404 `profile_unknown`) and no base is built from the
//                                string. Passed by accident if any URL under /p/<that name>/ is ever requested.
//   3. `profile-removed-mid-run` The served set loses the profile while the run is LIVE. Poll and sweep must both read
//                                the prefix's 404 body and leave the card live with a hold that names the profile; the
//                                served set publishing it again releases the hold and the run is asked at its own base
//                                again. Passed by accident if the card settles: `status` stays `running` and `error`
//                                stays empty for the whole unserved window, then a real end still settles it.
//   4. `host-restart-two-profiles`
//                                Two live runs on two profiles, ONE host gateway restart driven through the real
//                                RestartController. Every live run comes out `interrupted` with the gateway-restarted
//                                reason, and each card still names its own profile and base. NO PROCESS IS STOPPED:
//                                the identity, the restart command and the proof turn are injected, and the stop/start
//                                fallback is armed to fail the drill if it is ever reached.
//   5. `poll-base-of-a-parked-run`
//                                While parked, every request for the run went to ITS profile base, never the listener
//                                base - and the listener base really does 404 that run id in the fixture, so a fallback
//                                would have settled a live run dead.
//
// PLUS THE TWO LIVE REFUSALS (`live-401-key`, `live-404-profile_unknown`), asked of the REAL gateway and the REAL
// panel on this box: the profile's own .env is read to know whether 401 is today's answer (no key) or whether the key
// card has landed (the drill then requires 200 from the same door).
//
// THE FAKE HALF IS A REAL HTTP SERVER, not a fetch stub: the panel's own `fetch`, its own headers and its own body
// reads run unmodified against a listener whose `/p/<name>/` prefix refuses exactly as Hermes does. The LIVE half
// never writes anything: two GETs and two panel Test presses, both bounded.
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { RestartController } from "../lib/restart.js";
import { Jobs } from "../lib/jobs.js";
import { GATEWAY_KEY_NAME, keyRefFor, readKeyRef } from "../lib/gateway-profile.js";

const PROFILE = "intelligent-automation";
const SECOND = "second-profile";
const PANEL_KEY = "drill-panel-key";
const PROFILE_KEY = "drill-profile-key";
const SECOND_KEY = "drill-second-key";

const argOf = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const LIVE = !process.argv.includes("--no-live");
const GATEWAY = argOf("--gateway", "http://127.0.0.1:8642").replace(/\/+$/, "");
const PANEL = argOf("--panel", "http://127.0.0.1:7331").replace(/\/+$/, "");

let checks = 0;
let failures = 0;
const pass = (name, evidence) => {
  checks += 1;
  console.log(`PASS  ${name}${evidence ? `\n      ${evidence}` : ""}`);
};
const fail = (name, why) => {
  checks += 1;
  failures += 1;
  console.log(`FAIL  ${name}\n      ${why}`);
};
const ok = (name, cond, evidence) => (cond ? pass(name, evidence) : fail(name, evidence));
const note = (text) => console.log(`      · ${text}`);
const json = (v) => JSON.stringify(v);

// ---- the Hermes home the panel reads ---------------------------------------------------------
const root = mkdtempSync(path.join(tmpdir(), "wtgui-drill-"));
const home = path.join(root, "hermes");
mkdirSync(path.join(home, "profiles", PROFILE), { recursive: true });
mkdirSync(path.join(home, "profiles", SECOND), { recursive: true });
const priorHome = process.env.HERMES_HOME;
// The REAL install's home, captured BEFORE the drill points HERMES_HOME at its own fixture: the live refusals are
// questions about the gateway this box is actually running, and its profile .env is what says whether 401 is right.
const realHome = priorHome || path.join(process.env.LOCALAPPDATA || process.env.HOME || "", "hermes");
process.env.HERMES_HOME = home;
const adviseHome = (names) =>
  writeFileSync(
    path.join(home, "gateway_state.json"),
    JSON.stringify({ platforms: { api_server: { listener_base: LISTENER } }, served_profiles: names.map((profile_id) => ({ profile_id })) }),
  );
writeFileSync(path.join(home, ".env"), `API_SERVER_KEY=${PANEL_KEY}\nOPENROUTER_API_KEY=drill-provider-key\n`);
writeFileSync(path.join(home, "profiles", PROFILE, ".env"), `API_SERVER_KEY=${PROFILE_KEY}\n`);
writeFileSync(path.join(home, "profiles", SECOND, ".env"), `API_SERVER_KEY=${SECOND_KEY}\n`);

// ---- the gateway ------------------------------------------------------------------------------
let LISTENER = "";
const served = new Set([PROFILE, SECOND]);
const calls = [];
const runs = new Map();

function route(req, res, body) {
  const url = new URL(req.url, LISTENER);
  const u = `${LISTENER}${url.pathname}`;
  const method = String(req.method || "GET").toUpperCase();
  calls.push({ url: u, method, auth: String(req.headers.authorization || "(none)") });
  const send = (status, payload) => {
    const text = json(payload);
    res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
    res.end(text);
  };
  const prefix = /^\/p\/([^/]+)\//.exec(url.pathname);
  const name = prefix ? prefix[1] : "default";
  if (name !== "default" && !served.has(name)) return send(404, { error: "Unknown or unconfigured profile", code: "profile_unknown" });
  if (url.pathname === "/health") return send(200, { ok: true });
  if (url.pathname.endsWith("/v1/capabilities")) return send(200, { features: {}, version: "drill" });
  if (/\/v1\/runs$/.test(url.pathname) && method === "POST") {
    const id = `run_${name}_${runs.size + 1}`;
    runs.set(id, { name, status: "running" });
    return send(200, { run_id: id });
  }
  const mine = /^(.*)\/v1\/runs\/([^/]+)(\/.*)?$/.exec(u);
  if (mine) {
    const [, base, id, rest = ""] = mine;
    // THE DEFECT, IN THE FIXTURE: a profile's run does not exist at the listener base.
    if (base === LISTENER) return send(404, { error: { code: "run_not_found" } });
    const run = runs.get(id);
    if (!run) return send(404, { error: { code: "run_not_found" } });
    if (!rest && method === "GET") return send(200, { status: run.status, run_id: id });
    if (rest === "/stop" && method === "POST") {
      run.status = "stopped";
      return send(200, { status: "stopped" });
    }
    if (rest === "/events") return send(404, { error: "no stream yet" });
    return send(200, { ok: true });
  }
  return send(200, { ok: true });
}

const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => route(req, res, body));
});

async function listen() {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  LISTENER = `http://127.0.0.1:${server.address().port}`;
}
const advise = (...names) => {
  served.clear();
  for (const name of names) served.add(name);
  adviseHome(names);
};

// ---- the panel under the drill ----------------------------------------------------------------
// Constructed AFTER the stand-in listens: the panel's apiServer.url is the drill's own server, and a Jobs built before
// the port exists would fall back to the Hermes default and ask the REAL gateway with the drill's fake key.
let jobs = null;
function buildJobs() {
  jobs = new Jobs({
    config: { jobsFile: path.join(root, "jobs.json"), apiServer: { url: LISTENER, key: PANEL_KEY }, jobMaxRuntimeSeconds: 7200, defaultCwd: root },
    onEvent: () => {},
    onLog: () => {},
    children: { killScope: () => 0 },
  });
}

async function liveRun(profile) {
  const made = await jobs.create({ prompt: "read the board", cwd: root, anchorCwd: false, worktree: false, gatewayProfile: profile });
  if (made.status !== "running") throw new Error(`the drill's run was not accepted: ${made.error || made.status}`);
  const record = jobs.jobs.get(made.id);
  clearInterval(record.poller);
  await new Promise((r) => setTimeout(r, 40));
  return record;
}
const asks = (since = 0) => calls.slice(since).filter((c) => c.method === "GET" && /\/v1\/runs\/[^/]+$/.test(c.url));

// ---- drill 1: 401 key -------------------------------------------------------------------------
async function drill401() {
  const name = "refusal-401-key";
  const ref = path.join(home, "profiles", PROFILE, ".env");
  // The keyless state is STAGED and then put back: drills 3 to 5 need this profile's key, and drill 1 is the one that
  // must meet a served profile with no API_SERVER_KEY. On this box that is the live state of intelligent-automation.
  writeFileSync(ref, "");
  const key = readKeyRef({ file: ref, name: GATEWAY_KEY_NAME });
  const before = calls.length;
  let job = null;
  try {
    if (key) throw new Error(`the drill's ${PROFILE} .env still carries a key after it was blanked`);
    job = await jobs.create({ prompt: "read the board", cwd: root, anchorCwd: false, worktree: false, gatewayProfile: PROFILE });
  } finally {
    writeFileSync(ref, `API_SERVER_KEY=${PROFILE_KEY}\n`);
  }
  const posts = calls.slice(before).filter((c) => c.method === "POST" && /\/v1\/runs$/.test(c.url));
  const good =
    job.status === "failed" &&
    job.errorKind === "refused" &&
    job.errorCode === "profile_refused" &&
    job.gatewayProfile === PROFILE &&
    job.gatewayBase === null &&
    job.gatewayRefused?.status === 401 &&
    job.gatewayRefused?.code === "key" &&
    posts.length === 0;
  ok(name, good, `profile ${PROFILE} refused ${job.gatewayRefused?.status} ${job.gatewayRefused?.code}, card failed/refused, ${posts.length} POST /v1/runs: "${job.error}"`);
}

// ---- drill 2: 404 profile_unknown --------------------------------------------------------------
async function drill404() {
  const name = "refusal-404-profile_unknown";
  const ghost = "drill-no-such-profile";
  const before = calls.length;
  const job = await jobs.create({ prompt: "read the board", cwd: root, anchorCwd: false, worktree: false, gatewayProfile: ghost });
  const touched = calls.slice(before).filter((c) => c.url.includes(`/p/${ghost}`));
  const posts = calls.slice(before).filter((c) => c.method === "POST" && /\/v1\/runs$/.test(c.url));
  const good =
    job.status === "failed" &&
    job.errorKind === "refused" &&
    job.gatewayProfile === ghost &&
    job.gatewayBase === null &&
    job.gatewayRefused?.status === 404 &&
    job.gatewayRefused?.code === "profile_unknown" &&
    touched.length === 0 &&
    posts.length === 0;
  ok(name, good, `profile "${ghost}" refused 404 profile_unknown, ${touched.length} request(s) under its prefix, ${posts.length} POST /v1/runs`);
}

// ---- drill 3: removed mid-run ------------------------------------------------------------------
async function drillRemovedMidRun() {
  const name = "profile-removed-mid-run";
  advise(PROFILE, SECOND);
  const record = await liveRun(PROFILE);
  advise(SECOND);
  await jobs.poll(record);
  const held = record.profileHold && record.profileHold.kind === "profile" && record.profileHold.value === PROFILE;
  const heldRead = json(record.profileHold);
  const parkedLive = record.status === "running" && !record.error;
  const lost = await jobs.sweepOrphanedRuns();
  const sweepAgrees = lost.length === 0 && record.status === "running" && held;
  const reap = jobs.reapExempt(record);
  advise(PROFILE, SECOND);
  const since = calls.length;
  await jobs.sweepOrphanedRuns();
  const released = record.profileHold === null && record.status === "running";
  const askedOwnBase = asks(since).some((c) => c.url === `${LISTENER}/p/${PROFILE}/v1/runs/${record.runId}`);
  runs.get(record.runId).status = "completed";
  await jobs.poll(record);
  const settled = record.status === "done" && record.profileHold === null;
  const good = held && parkedLive && sweepAgrees && reap === `its gateway profile ${PROFILE} is not served` && released && askedOwnBase && settled;
  ok(
    name,
    good,
    `hold ${heldRead}; live through the unserved window; sweep lost ${lost.length}; reaper said "${reap}"; released on the served set and asked ${LISTENER}/p/${PROFILE}/v1/runs/${record.runId}; a real end then settled it (${record.status})`,
  );
}

// ---- drill 4: the host-restart drill -----------------------------------------------------------
async function drillHostRestart() {
  const name = "host-restart-two-profiles";
  advise(PROFILE, SECOND);
  const first = await liveRun(PROFILE);
  const second = await liveRun(SECOND);
  let pid = 5100;
  let fellBack = null;
  const controller = new RestartController({
    config: { restartFile: path.join(root, "restart.json"), pythonBin: "node" },
    jobs,
    assistant: null,
    home,
    log: () => {},
    credentials: () => ({ url: LISTENER, key: PANEL_KEY }),
    identity: () => ({ pid, startTime: "drill", state: "running" }),
    runGatewayRestart: () => {
      pid += 1;
      return { command: "drill gateway restart (stub; no process is stopped)", pid: 999, log: "", at: new Date().toISOString() };
    },
    proveGateway: () => ({ ok: true, stage: "turn", runId: "run_proof", status: 200, output: "ok", ms: 1 }),
    stopProcess: (p) => {
      fellBack = `stopProcess(${json(p)})`;
      return { ok: false, reason: "the drill must not stop a process" };
    },
    spawnGateway: (plan) => {
      fellBack = `spawnGateway(${json(plan)})`;
      return { pid: null };
    },
    sleepFn: async () => {},
    pollMs: 1,
  });
  const entry = { id: "drill-gateway-restart", target: "gateway", reason: "drill: two live runs on two profiles", requestedBy: "drill", state: "queued", queuedAt: new Date().toISOString() };
  controller.queue.push(entry);
  await controller.execute(entry);

  const cards = [first, second].map((record) => {
    const card = jobs.list().find((j) => j.id === record.id);
    return { id: record.id, status: record.status, error: record.error, profile: card?.gatewayProfile, base: card?.gatewayBase };
  });
  const named = (card, profile, base) => card.profile === profile && card.base === `${base}`;
  const good =
    entry.state === "done" &&
    entry.outcome?.ok === true &&
    entry.interrupted?.length === 2 &&
    fellBack === null &&
    cards.every((c) => c.status === "interrupted" && /^the gateway restarted while this was running/.test(String(c.error || ""))) &&
    named(cards[0], PROFILE, `${LISTENER}/p/${PROFILE}`) &&
    named(cards[1], SECOND, `${LISTENER}/p/${SECOND}`);
  ok(
    name,
    good,
    `restart ${entry.state}, outcome ok ${entry.outcome?.ok}, interrupted ${entry.interrupted?.length}; ${cards.map((c) => `${c.id} ${c.status} on ${c.profile}`).join(" · ")}; nothing was stopped or spawned${fellBack ? ` (FALLBACK REACHED: ${fellBack})` : ""}`,
  );
}

// ---- drill 5: the poll base of a parked run ----------------------------------------------------
async function drillPollBase() {
  const name = "poll-base-of-a-parked-run";
  advise(PROFILE, SECOND);
  const record = await liveRun(PROFILE);
  advise(SECOND);
  const since = calls.length;
  await jobs.poll(record);
  await jobs.sweepOrphanedRuns();
  const asked = asks(since);
  const ownBase = asked.length > 0 && asked.every((c) => c.url === `${LISTENER}/p/${PROFILE}/v1/runs/${record.runId}`);
  const keys = asked.every((c) => c.auth === `Bearer ${PROFILE_KEY}`);
  const noDefault = !calls.slice(since).some((c) => c.url.startsWith(`${LISTENER}/v1/runs/`));
  const atDefault = await fetch(`${LISTENER}/v1/runs/${record.runId}`);
  const good = ownBase && keys && noDefault && atDefault.status === 404 && record.status === "running" && record.profileHold?.value === PROFILE;
  ok(name, good, `${asked.map((c) => c.url).join(", ") || "no ask"}; ${noDefault ? "no door asked the default base" : "A DOOR ASKED THE DEFAULT BASE"}; the default base answers ${atDefault.status} for that run id; the card is ${record.status} on ${record.profileHold?.value}`);
  advise(PROFILE, SECOND);
}

// ---- the live refusals -------------------------------------------------------------------------
async function liveRefusals() {
  const short = (ms) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), ms);
    return { signal: ctrl.signal, done: () => clearTimeout(t) };
  };
  const ask = async (url, opts = {}) => {
    const b = short(6000);
    try {
      const res = await fetch(url, { ...opts, signal: b.signal });
      let body = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      return { status: res.status, body, error: null };
    } catch (e) {
      return { status: null, body: null, error: String((e && e.message) || e) };
    } finally {
      b.done();
    }
  };

  // The real gateway's own answers, asked directly so the drill's claim is not the panel's paraphrase.
  const health = await ask(`${GATEWAY}/health`);
  if (health.status !== 200) {
    fail("live-404-profile_unknown", `the gateway at ${GATEWAY} did not answer /health (${health.status ?? health.error}) - the live refusals cannot be proved on this box`);
    fail("live-401-key", `the gateway at ${GATEWAY} is not answering, so today's 401 cannot be proved`);
    return;
  }
  const ghost = `drill-not-served-${process.pid % 1000}`;
  const unserved = await ask(`${GATEWAY}/p/${ghost}/v1/capabilities`);
  ok(
    "live-404-profile_unknown",
    unserved.status === 404 && String(unserved.body?.code || "") === "profile_unknown",
    `GET ${GATEWAY}/p/${ghost}/v1/capabilities -> ${unserved.status} ${json(unserved.body)}`,
  );

  // The served profile's own .env decides which answer is RIGHT today: no key -> 401 `key`; a key -> the door answers.
  const liveKey = (() => {
    try {
      return readFileSync(keyRefFor(PROFILE, realHome).file, "utf8");
    } catch {
      return "";
    }
  })();
  const carries = new RegExp(`^\\s*${GATEWAY_KEY_NAME}\\s*=`, "m").test(liveKey);
  const caps = await ask(`${GATEWAY}/p/${PROFILE}/v1/capabilities`);
  const right = carries ? caps.status === 200 : caps.status === 401;
  ok(
    "live-401-key",
    right,
    `${PROFILE}'s own .env ${carries ? "carries" : "carries no"} ${GATEWAY_KEY_NAME}, so today's right answer at ${GATEWAY}/p/${PROFILE}/v1/capabilities is ${carries ? 200 : 401} - the gateway answered ${caps.status}`,
  );

  // The same two refusals through the PANEL's Test press, which is the surface the reader presses.
  const panel404 = await ask(`${PANEL}/api/assistant/gateway-test`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: json({ profile: ghost }),
  });
  const refused404 = panel404.body?.refusal?.status === 404 && panel404.body?.refusal?.code === "profile_unknown" && panel404.body?.base === null;
  ok("live-panel-404-profile_unknown", refused404, `POST ${PANEL}/api/assistant/gateway-test {profile:"${ghost}"} -> ${panel404.status} ${json(panel404.body?.refusal || panel404.body?.summary || panel404.body)}`);

  const panelCaps = await ask(`${PANEL}/api/assistant/gateway-test`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: json({ profile: PROFILE }),
  });
  const capsCheck = (panelCaps.body?.checks || []).find((c) => c.name === "capabilities");
  const panelRight = carries ? capsCheck?.status === 200 : capsCheck?.status === 401 && panelCaps.body?.keyed === false;
  ok(
    "live-panel-401-key",
    Boolean(panelRight),
    `POST ${PANEL}/api/assistant/gateway-test {profile:"${PROFILE}"} -> ${panelCaps.status}, keyed ${panelCaps.body?.keyed}, capabilities ${capsCheck?.status}${capsCheck?.note ? ` ("${capsCheck.note}")` : ""}`,
  );
  note(`the panel named ${PROFILE}'s base as ${panelCaps.body?.base || "(none)"}`);
}

// ---- run --------------------------------------------------------------------------------------
try {
  await listen();
  buildJobs();
  advise(PROFILE, SECOND);
  console.log(`drills 1 to 5 run against a real HTTP stand-in at ${LISTENER} and the shipped lib/jobs.js + lib/restart.js\n`);
  await drill401();
  await drill404();
  await drillRemovedMidRun();
  await drillHostRestart();
  await drillPollBase();
  if (LIVE) {
    console.log("");
    await liveRefusals();
  } else {
    note("--no-live: the two live refusals were not asked");
  }
} catch (e) {
  failures += 1;
  console.log(`FAIL  the drill run itself\n      ${String((e && e.stack) || e)}`);
} finally {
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
  await new Promise((r) => server.close(r));
  if (priorHome === undefined) delete process.env.HERMES_HOME;
  else process.env.HERMES_HOME = priorHome;
  rmSync(root, { recursive: true, force: true });
}

console.log(`\n${checks - failures}/${checks} drills passed${failures ? ` - ${failures} FAILED` : ""}`);
process.exit(failures ? 1 : 0);
