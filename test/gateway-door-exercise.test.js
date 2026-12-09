// THE POLL-BASE GATE AND THE STOP-AND-STEER EXERCISE (queue row 1029, gates b and c).
//
// Three runtime tests against a fake gateway that records every URL and every Authorization header it is sent. The fake
// has the property the defect had: a run posted at `/p/<profile>` does not exist at the listener base, and answers 404
// there. So a door that falls back to the default base cannot pass any of these by accident.
//
//   (b) THE POLL BASE. `jobs.poll` asks the exact profile URL the run was accepted on, and the default base answers 404
//       for that run id - the 404-as-restart path the reaper used to settle a live run on.
//
//   (c) THE EXERCISE. A stop and a steer are driven against the profile base, and each test NAMES the profile URL it
//       used. Neither passes on a bare 200:
//         * the STOP passes when the run is gone at its own profile base - the id answers 404 there - and not because
//           the default base said so;
//         * the STEER passes when the steer is READ BACK from the run - the `run.steered` frame on that profile's
//           stream, and the run's own `pending_steer` at that base - never from the 200 the steer call returns.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";

const LISTENER = "http://gateway.test:8642";
const PROFILE = "intelligent-automation";
const PROFILE_BASE = `${LISTENER}/p/${PROFILE}`;
const PANEL_KEY = "panel-key";
const PROFILE_KEY = "profile-key-1";

const answer = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  body: null,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

// One SSE response carrying the frames given, then EOF - the shape `streamOnce` reads.
function sse(frames) {
  const encoded = frames.map((f) => `id: ${f.id}\nevent: ${f.event}\ndata: ${JSON.stringify(f.data)}\n\n`).join("");
  const bytes = new TextEncoder().encode(encoded);
  let sent = false;
  return {
    getReader: () => ({
      read: async () => (sent ? { done: true, value: undefined } : ((sent = true), { done: false, value: bytes })),
    }),
  };
}

async function hermesHome(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-doors-home-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, "hermes");
  await mkdir(path.join(home, "profiles", PROFILE), { recursive: true });
  await writeFile(
    path.join(home, "gateway_state.json"),
    JSON.stringify({ platforms: { api_server: { listener_base: LISTENER } }, served_profiles: [{ profile_id: PROFILE }] }),
  );
  await writeFile(path.join(home, ".env"), `API_SERVER_KEY=${PANEL_KEY}\n`);
  await writeFile(path.join(home, "profiles", PROFILE, ".env"), `API_SERVER_KEY=${PROFILE_KEY}\n`);
  process.env.HERMES_HOME = home;
  return home;
}

// The gateway the panel talks to. Runs live ONLY under the profile prefix; the listener base has no run of this
// profile - which is what makes a default-base door fail here instead of passing on a permissive stub.
function fakeGateway() {
  const calls = [];
  const runs = new Map();
  let seq = 0;
  const state = { steeredStream: false };

  const handler = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || "GET").toUpperCase();
    const headers = init.headers || {};
    calls.push({ url: u, method, auth: String(headers.Authorization || headers.authorization || "(none)") });

    if (u === `${PROFILE_BASE}/v1/capabilities`) {
      return answer({ features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_compact: true }, version: "test" });
    }
    if (u === `${PROFILE_BASE}/v1/runs` && method === "POST") {
      const id = `run_${++seq}`;
      runs.set(id, { status: "running", pendingSteer: null });
      return answer({ run_id: id });
    }
    const mine = new RegExp(`^${PROFILE_BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/v1/runs/([^/]+)(/.*)?$`).exec(u);
    if (mine) {
      const id = mine[1];
      const rest = mine[2] || "";
      const run = runs.get(id);
      if (!run) return answer({ error: { code: "run_not_found" } }, 404);
      if (rest === "" && method === "GET") {
        if (run.status === "stopped") return answer({ error: { code: "run_not_found" } }, 404);
        return answer({ status: run.status, run_id: id, ...(run.pendingSteer ? { pending_steer: run.pendingSteer } : {}) });
      }
      if (rest === "/stop" && method === "POST") {
        run.status = "stopped";
        return answer({ status: "stopped" });
      }
      if (rest === "/steer" && method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        run.pendingSteer = String(body.input || "");
        return answer({ status: "accepted" });
      }
      if (rest === "/clarify" && method === "POST") return answer({ error: { code: "run_not_found" } }, 404);
      if (rest === "/events" && method === "GET") {
        if (state.steeredStream) return { ...answer({}), body: sse([{ id: 7, event: "run.steered", data: { event: "run.steered", run_id: id } }]) };
        return answer({ error: "no stream yet" }, 404);
      }
      return answer({ ok: true });
    }
    // THE DEFECT, IN THE FIXTURE: a run of a profile does not exist at the listener base.
    if (u.startsWith(`${LISTENER}/v1/runs`)) return answer({ error: { code: "run_not_found" } }, 404);
    if (u === `${LISTENER}/v1/capabilities`) return answer({ features: {}, version: "test" });
    return answer({ ok: true });
  };
  return { calls, handler, state, runs };
}

async function panel(t, { home }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-doors-"));
  const gateway = fakeGateway();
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
  return { jobs, gateway, events, dir };
}

// A run on the profile, and the card it made. `follow()` is fire-and-forget and the fake's events route answers 404, so
// the card settles into poll-only; stopping its poller keeps each test's call list to the door it is exercising.
async function liveRunOnProfile(t) {
  const home = await hermesHome(t);
  const p = await panel(t, { home });
  const made = await p.jobs.create({ prompt: "read the board", cwd: p.jobs.config.defaultCwd, anchorCwd: false, worktree: false, gatewayProfile: PROFILE });
  assert.equal(made.status, "running", `the run was accepted: ${made.error || ""}`);
  const record = p.jobs.jobs.get(made.id);
  clearInterval(record.poller);
  await new Promise((r) => setTimeout(r, 60)); // let follow()'s first stream attempt land
  return { ...p, record, runId: record.runId, calls: p.gateway.calls, gateway: p.gateway };
}

test("the poll-base gate: a run on http://gateway.test:8642/p/intelligent-automation is polled at exactly that URL, and the default base answers 404 for it", async (t) => {
  const { jobs, calls, record, runId } = await liveRunOnProfile(t);
  calls.length = 0;

  await jobs.poll(record);

  const polls = calls.filter((c) => c.method === "GET" && c.url.includes("/v1/runs/"));
  assert.equal(polls.length, 1, `the poll asked once (${polls.map((c) => c.url).join(", ")})`);
  assert.equal(polls[0].url, `${PROFILE_BASE}/v1/runs/${runId}`, "the poll URL IS the profile base");
  assert.equal(polls[0].auth, `Bearer ${PROFILE_KEY}`, "and it carries that profile's key");
  assert.equal(calls.some((c) => c.url.startsWith(`${LISTENER}/v1/runs/`)), false, "and no door asked the default base");

  // The defect is live in the fixture: the same id at the listener base answers 404, which is what the reaper used to
  // read as a gateway restart. The poll never went there (asserted above, before this probe is recorded as a call).
  const atDefault = await fetch(`${LISTENER}/v1/runs/${runId}`);
  assert.equal(atDefault.status, 404, "the fixture really does 404 this run at the default base");
});

test("the exercise, stop: at http://gateway.test:8642/p/intelligent-automation the run is GONE at that base - a 200 is not the pass", async (t) => {
  const { jobs, calls, record, runId } = await liveRunOnProfile(t);
  calls.length = 0;

  const stopped = await jobs.stop(record.id);
  assert.equal(stopped, true, "the reader's stop went out");
  const stopCalls = calls.filter((c) => c.method === "POST" && c.url.endsWith("/stop"));
  assert.equal(stopCalls.length, 1);
  assert.equal(stopCalls[0].url, `${PROFILE_BASE}/v1/runs/${runId}/stop`, "the stop URL IS the profile base");

  // THE PASS CONDITION: the run is gone at its OWN base, read back through the same door.
  calls.length = 0;
  const probe = await jobs.runProbe(record);
  assert.equal(probe.reachable, true);
  assert.equal(probe.known, false, "the run id answers 404 at its own profile base");
  assert.equal(calls[0].url, `${PROFILE_BASE}/v1/runs/${runId}`, "the read-back asked the profile base");
  // ...and the answer could not have come from the default base, which 404s this id whether or not the stop landed.
  assert.equal(calls.some((c) => c.url.startsWith(`${LISTENER}/v1/runs/`)), false);
});

test("the exercise, steer: at http://gateway.test:8642/p/intelligent-automation the steer is READ BACK from the run's own stream - the 200 is not the pass", async (t) => {
  const { jobs, calls, record, runId, gateway, events } = await liveRunOnProfile(t);
  calls.length = 0;

  const steered = await jobs.steer(record.id, "change course");
  assert.equal(steered.ok, true, `the steer was accepted: ${steered.error || ""}`);
  const steerCalls = calls.filter((c) => c.method === "POST" && c.url.endsWith("/steer"));
  assert.equal(steerCalls.length, 1);
  assert.equal(steerCalls[0].url, `${PROFILE_BASE}/v1/runs/${runId}/steer`, "the steer URL IS the profile base");

  // THE PASS CONDITION, half one: the run's own stream at that base delivers `run.steered`.
  gateway.state.steeredStream = true;
  const ctrl = new AbortController();
  t.after(() => ctrl.abort());
  calls.length = 0;
  const heard = await jobs.streamOnce(record, ctrl);
  assert.equal(heard.status, 200, "the event stream was served at the profile base");
  assert.equal(heard.heard, 1, "one frame was consumed");
  assert.equal(calls[0].url, `${PROFILE_BASE}/v1/runs/${runId}/events`, "the stream URL IS the profile base");
  assert.ok(events.some((e) => e.type === "job"), "run.steered repainted the card from that frame");

  // THE PASS CONDITION, half two: the run itself carries the held steer at the same base.
  const readBack = await fetch(`${PROFILE_BASE}/v1/runs/${runId}`);
  const body = await readBack.json();
  assert.equal(body.pending_steer, "change course", "the run at the profile base holds the steer that was sent to it");
  assert.equal(calls.some((c) => c.url.startsWith(`${LISTENER}/v1/runs/`)), false, "no door asked the default base");
});
