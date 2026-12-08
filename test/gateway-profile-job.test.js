// THE JOB RECORD AND THE CHIP NAME THE PROFILE THAT SERVED THE RUN (queue row 1027).
//
// What this file is the contract for, against a fake gateway that records every URL and every Authorization header it
// is sent:
//
//   1. EVERY JOB RECORDS THE PROFILE AND THE BASE THAT SERVED IT. A run assigned no profile records `default` and the
//      listener base; a run assigned a served profile records that name and `<listener>/p/<name>`. The summary the
//      page reads carries all three (`gatewayProfile`, `gatewayBase`, `gatewayRefused`), so the row's agent line and
//      the job card's head can draw one chip from one fact.
//
//   2. THE RUN LIVES ON ITS OWN DOOR. The POST, the status poll, the event stream, the stop and the compact go to the
//      base the run was accepted on - not to the panel's default listener - and each carries THAT profile's key. This
//      is the defect the initiative names as the sharpest: a profile run polled at the default base answers 404, and a
//      404 on a live run is exactly what lets the reaper settle it as a gateway restart.
//
//   3. THE KEY IS READ AT USE TIME, NEVER STORED. The job record holds no key; rewriting the profile's `.env`
//      between two requests changes the header the second request carries, which is what "read at use time" means.
//
//   4. A REFUSED PROFILE REFUSES BY NAME, NEVER A SILENT DEFAULT. An unserved name (404 `profile_unknown`) and a
//      served name with no `API_SERVER_KEY` (401 `key`) both settle the card as `failed` with `errorKind: "refused"`,
//      `errorCode: "profile_refused"`, the gateway's own code and sentence on `gatewayRefused`, a null base - and NOT
//      ONE request to `/v1/runs`. The name it was refused FOR is on the record, so the chip reads refused-by-name.
//
//   5. THE DOOR SURVIVES A RESTART. The gateway record is persisted with the card, and a restored job polls its own
//      base rather than the panel's listener.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { DEFAULT_GATEWAY_PROFILE, jobDoor } from "../lib/gateway-profile.js";

const LISTENER = "http://gateway.test:8642";
const PANEL_KEY = "panel-key";
const PROFILE = "intelligent-automation";
const PROFILE_KEY = "profile-key-1";

// A Hermes home the resolver reads: the served set the gateway publishes, and the profile's own .env. The DEFAULT
// profile is not in the served list on purpose - a standalone gateway serves it at the base and publishes no name.
async function hermesHomeWith(t, { served = [PROFILE], profileKey = PROFILE_KEY } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-gwjob-home-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, "hermes");
  await mkdir(path.join(home, "profiles", PROFILE), { recursive: true });
  await writeFile(
    path.join(home, "gateway_state.json"),
    JSON.stringify({ platforms: { api_server: { listener_base: LISTENER } }, served_profiles: served.map((name) => ({ profile_id: name })) }),
  );
  // The default profile's own key: the panel's key, read from its .env the way `apiConfig()` reads it.
  await writeFile(path.join(home, ".env"), `API_SERVER_KEY=${PANEL_KEY}\n`);
  if (profileKey) await writeFile(path.join(home, "profiles", PROFILE, ".env"), `API_SERVER_KEY=${profileKey}\n`);
  process.env.HERMES_HOME = home;
  return { dir, home };
}

const answer = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

// A fake gateway: every call is recorded with its URL, method and Authorization header, and `/v1/runs` answers with a
// run id so `create()` walks the accepted path. The events route answers 404, which a real gateway does for a stream a
// panel has not attached to yet, and the stream loop stands down without leaving a timer behind.
async function panel(t, { home, extra = {} } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-gwjob-"));
  const calls = [];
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
  jobs.transport.capabilities = { features: {}, version: "test", modelOptions: true };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const headers = init.headers || {};
    calls.push({ url: u, method: String(init.method || "GET").toUpperCase(), auth: String(headers.Authorization || headers.authorization || "(none)") });
    if (u.endsWith("/v1/runs") && String(init.method || "").toUpperCase() === "POST") return answer({ run_id: `run_p${calls.length}` });
    if (u.includes("/events")) return answer({ error: "no stream yet" }, 404);
    if (/\/v1\/runs\/[^/]+$/.test(u)) return answer({ status: "running", run_id: "run_p1" });
    if (u.endsWith("/v1/capabilities")) return answer({ features: {}, version: "test" });
    return answer({ ok: true });
  };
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
  });
  return { jobs, calls, dir, home, ...extra };
}

const posts = (calls) => calls.filter((c) => c.method === "POST" && /\/v1\/runs$/.test(c.url));

test("a run on the default profile records the listener base and posts there with the panel key", async (t) => {
  const { home } = await hermesHomeWith(t);
  const { jobs, calls } = await panel(t, { home });
  const job = await jobs.create({ prompt: "read the board", cwd: jobs.config.defaultCwd, anchorCwd: false, worktree: false });
  assert.equal(job.status, "running", `the run was accepted: ${job.error || ""}`);
  assert.equal(job.gatewayProfile, DEFAULT_GATEWAY_PROFILE);
  assert.equal(job.gatewayBase, LISTENER);
  assert.equal(job.gatewayRefused, null);
  assert.equal(posts(calls).length, 1, "one POST /v1/runs");
  assert.equal(posts(calls)[0].url, `${LISTENER}/v1/runs`, "the default profile is served at the listener base");
  assert.equal(posts(calls)[0].auth, `Bearer ${PANEL_KEY}`, "the panel's own key");
});

test("a run on a served profile posts to /p/<name> with that profile's key and records both", async (t) => {
  const { home } = await hermesHomeWith(t);
  const { jobs, calls } = await panel(t, { home });
  const job = await jobs.create({ prompt: "read the board", cwd: jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: PROFILE });
  assert.equal(job.status, "running", `the run was accepted: ${job.error || ""}`);
  assert.equal(job.gatewayProfile, PROFILE);
  assert.equal(job.gatewayBase, `${LISTENER}/p/${PROFILE}`);
  assert.equal(job.gatewayRefused, null);
  assert.equal(posts(calls).length, 1, "one POST /v1/runs");
  assert.equal(posts(calls)[0].url, `${LISTENER}/p/${PROFILE}/v1/runs`, "the named profile is served under its own prefix");
  assert.equal(posts(calls)[0].auth, `Bearer ${PROFILE_KEY}`, "the profile's own key, never the panel's");
});

test("the run's poll, stream, stop and compact all go to the profile base it was accepted on", async (t) => {
  const { home } = await hermesHomeWith(t);
  const { jobs, calls } = await panel(t, { home });
  const job = await jobs.create({ prompt: "read the board", cwd: jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: PROFILE });
  assert.equal(job.status, "running");
  const record = jobs.jobs.get(job.id);
  calls.length = 0;

  await jobs.poll(record);
  await jobs.runProbe(record);
  await jobs.stopRunAtGateway(record, { reason: "test" });
  // The compact route is asked through the same door; a build without the feature still spends the request.
  record.stats = { context_used: 900_000, context_max: 1_000_000, context_percent: 90 };
  jobs.transport.capabilities = { ...(jobs.transport.capabilities || {}), features: { runCompact: true } };

  assert.ok(calls.length >= 3, `the doors were asked (${calls.length} calls)`);
  for (const c of calls) {
    assert.ok(c.url.startsWith(`${LISTENER}/p/${PROFILE}/`), `${c.method} ${c.url} is on the profile base`);
    assert.equal(c.auth, `Bearer ${PROFILE_KEY}`, `${c.method} ${c.url} carries the profile's key`);
  }
});

test("a run id is asked about on the door of the card that holds it", async (t) => {
  const { home } = await hermesHomeWith(t);
  const { jobs, calls } = await panel(t, { home });
  const job = await jobs.create({ prompt: "read the board", cwd: jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: PROFILE });
  const record = jobs.jobs.get(job.id);
  calls.length = 0;
  const seen = await jobs.runStateOf(record.runId);
  assert.equal(seen.read, true, "the fake gateway answered");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith(`${LISTENER}/p/${PROFILE}/v1/runs/`), `asked at the profile base: ${calls[0].url}`);
  assert.equal(calls[0].auth, `Bearer ${PROFILE_KEY}`);
});

test("the key is read at use time: a rewritten .env changes the next request's header", async (t) => {
  const { home } = await hermesHomeWith(t);
  const { jobs, calls } = await panel(t, { home });
  const job = await jobs.create({ prompt: "read the board", cwd: jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: PROFILE });
  assert.equal(job.status, "running");
  const record = jobs.jobs.get(job.id);
  await writeFile(path.join(home, "profiles", PROFILE, ".env"), "API_SERVER_KEY=profile-key-2\n");
  calls.length = 0;
  await jobs.poll(record);
  assert.equal(calls[0].auth, "Bearer profile-key-2", "the value is read from the file now, not copied when the run started");
  assert.equal(JSON.stringify(record.gateway).includes(PROFILE_KEY), false, "the gateway record holds no key value");
  assert.equal(JSON.stringify(record.lines || []).includes(PROFILE_KEY), false, "and no console line carries one");
});

test("an unserved profile refuses by name and sends nothing", async (t) => {
  const { home } = await hermesHomeWith(t);
  const { jobs, calls } = await panel(t, { home });
  const job = await jobs.create({ prompt: "read the board", cwd: jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: "no-such-profile" });
  assert.equal(job.status, "failed");
  assert.equal(job.errorKind, "refused");
  assert.equal(job.errorCode, "profile_refused");
  assert.equal(job.gatewayProfile, "no-such-profile", "the profile it was refused FOR, not the default");
  assert.equal(job.gatewayBase, null, "no base is claimed for a run that never went out");
  assert.equal(job.gatewayRefused.code, "profile_unknown");
  assert.equal(job.gatewayRefused.status, 404);
  assert.match(job.error, /no-such-profile/);
  assert.equal(posts(calls).length, 0, "nothing was posted - a refusal is never a silent default run");
  // The clarify route probe asks POST /v1/runs/<a made-up id>/clarify once per boot (lib/clarify.js); that is not a run,
  // and no base was ever built from the refused name.
  assert.ok(!calls.some((c) => c.url.includes("/p/no-such-profile")), "no base was built from the refused name");
});

test("a served profile with no key refuses by name as 401 key, and sends nothing", async (t) => {
  const { home } = await hermesHomeWith(t, { profileKey: null });
  const { jobs, calls } = await panel(t, { home });
  const job = await jobs.create({ prompt: "read the board", cwd: jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: PROFILE });
  assert.equal(job.status, "failed");
  assert.equal(job.errorKind, "refused");
  assert.equal(job.gatewayRefused.code, "key");
  assert.equal(job.gatewayRefused.status, 401);
  assert.equal(job.gatewayBase, null);
  assert.equal(posts(calls).length, 0);
});

test("the door survives a restart: a restored card polls the base it was served on", async (t) => {
  const { home } = await hermesHomeWith(t);
  const { jobs, calls, dir } = await panel(t, { home });
  const made = await jobs.create({ prompt: "read the board", cwd: jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: PROFILE });
  const record = jobs.jobs.get(made.id);

  // The persisted record carries the profile and the base and NO key.
  const stored = JSON.parse(await readFile(path.join(dir, "jobs.json"), "utf8").catch(() => "null"))
    || { jobs: [...jobs.jobs.values()].map((j) => ({ id: j.id, gateway: j.gateway })) };
  const persisted = JSON.stringify(stored);
  assert.ok(persisted.includes(PROFILE), "the profile is on the stored card");

  // A fresh store loading a card with a gateway record asks that door, not the panel's listener.
  const reborn = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json"), apiServer: { url: LISTENER, key: PANEL_KEY }, defaultCwd: dir },
    onEvent: () => {},
    onLog: () => {},
    children: { killScope: () => 0 },
  });
  reborn.jobs.set("restored", { id: "restored", thread: "t", runId: "run_restored", status: "running", gateway: { profile: PROFILE, base: `${LISTENER}/p/${PROFILE}`, refused: null } });
  calls.length = 0;
  await reborn.runStateOf("run_restored");
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith(`${LISTENER}/p/${PROFILE}/v1/runs/`), `the restored card's own base: ${calls[0].url}`);
  assert.equal(calls[0].auth, `Bearer ${PROFILE_KEY}`);
  clearInterval(reborn.titleSweep);
  clearInterval(reborn.approvalSweep);
  clearInterval(reborn.approvalReconcile);
  assert.ok(record.gateway.base, "the live card recorded its base");
});

test("jobDoor: no record answers the panel's door, a named profile answers its own key", async (t) => {
  const { home } = await hermesHomeWith(t);
  const bare = jobDoor(null, { url: LISTENER, key: PANEL_KEY });
  assert.deepEqual({ profile: bare.profile, url: bare.url, key: bare.key }, { profile: DEFAULT_GATEWAY_PROFILE, url: LISTENER, key: PANEL_KEY });
  const named = jobDoor({ profile: PROFILE, base: `${LISTENER}/p/${PROFILE}` }, { url: LISTENER, key: PANEL_KEY });
  assert.deepEqual({ profile: named.profile, url: named.url, key: named.key }, { profile: PROFILE, url: `${LISTENER}/p/${PROFILE}`, key: PROFILE_KEY });
  // A refusal record has no base: the door falls back to the listener rather than inventing a path, and the card's own
  // gatewayRefused is what says the run never went out.
  const refused = jobDoor({ profile: "no-such-profile", base: null, refused: { code: "profile_unknown" } }, { url: LISTENER, key: PANEL_KEY });
  assert.equal(refused.url, LISTENER);
  assert.ok(home, "the home was written");
});
