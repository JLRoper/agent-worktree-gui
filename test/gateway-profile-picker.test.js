// The assistant card's profile picker and its Test: the live served set, and the status a Test actually got.
//
// What this file is the contract for (queue row 1028, initiative "Per-assistant Hermes gateway profiles"):
//
//   1. THE PICKER'S ONLY SOURCE IS THE LIVE SET. GET /api/assistant/gateway-profiles answers
//      `gateway_state.json` `served_profiles` as it stands at the moment of the request: a name added to
//      the record shows up on the next read without a restart, a name removed from it disappears, and a
//      profile directory that merely exists on disk is never offered. The page has no other list.
//
//   2. THE TEST ASKS THE GATEWAY, at the door a run would use: `<listener>/health` and
//      `<listener>/v1/capabilities` for the default profile (no `/p/` prefix), `/p/<name>` under the same
//      listener for a served name.
//
//   3. A 401 IS AN ANSWER. A profile that is served but whose own `.env` carries no API_SERVER_KEY is
//      still asked, with no key, and the 401 it gives is reported as a REFUSAL (`ok: false`) in words the
//      pane prints. The panel does not refuse it before asking (that would hide the answer), and it does
//      not draw it green.
//
//   4. A NAME THAT IS NOT SERVED IS NOT TESTED. No request leaves the panel for it: the resolver's 404
//      `profile_unknown` is the answer and the summary says nothing was asked.
//
//   5. THE KEY IS NEVER IN THE ANSWER, and no profile `.env` is written. The test reads the key at the
//      moment of the request, sends it in one Authorization header, and reports `keyed` as a boolean.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { sendJson } from "../lib/http/respond.js";
import { resolveGatewayProfile } from "../lib/gateway-profile.js";
import { CAPABILITIES_PATH, GATEWAY_PROFILES_PATH, GATEWAY_TEST_PATH, createGatewayRoutes, HEALTH_PATH } from "../routes/assistant-gateway.js";

const TOKEN = "tok-gateway-picker";

/** A gateway stand-in that records every request it is asked and answers the two routes the Test uses. */
async function fakeGateway(t, { keys = {} } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || "");
    const key = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    seen.push({ path: req.url, key });
    if (/\/health$/.test(req.url)) return sendJson(res, 200, { ok: true });
    if (/\/v1\/capabilities$/.test(req.url)) {
      const profile = /^\/p\/([^/]+)\//.exec(req.url)?.[1] || "default";
      const want = keys[profile];
      if (!want || key !== want) return sendJson(res, 401, { error: "unauthorized" });
      return sendJson(res, 200, { version: "0.9-test", features: { run_submission: true } });
    }
    return sendJson(res, 404, { error: "no such route" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { base: `http://127.0.0.1:${server.address().port}`, seen };
}

/** A Hermes home with a gateway record and (optionally) profile .env files. */
async function hermesHomeWith(t, { served = [], listener, keys = {} } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-gwpick-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, "hermes");
  await mkdir(home, { recursive: true });
  await writeFile(
    path.join(home, "gateway_state.json"),
    JSON.stringify({ platforms: { api_server: { listener_base: listener } }, served_profiles: served }),
  );
  for (const [profile, value] of Object.entries(keys)) {
    const profileDir = profile === "default" ? home : path.join(home, "profiles", profile);
    await mkdir(profileDir, { recursive: true });
    await writeFile(path.join(profileDir, ".env"), `API_SERVER_KEY=${value}\n`);
  }
  const record = async () => JSON.parse(await readFile(path.join(home, "gateway_state.json"), "utf8"));
  const setServed = async (names, base = listener) => {
    await writeFile(
      path.join(home, "gateway_state.json"),
      JSON.stringify({ platforms: { api_server: { listener_base: base } }, served_profiles: names }),
    );
  };
  return { home, record, setServed };
}

/** The real route module behind a real http server, so readBody, sendJson and the status codes are the panel's. */
async function panelRoute(t, { home, api }) {
  const handler = createGatewayRoutes({
    assistant: null,
    config: { token: TOKEN },
    sendJson,
    readBody: (req) =>
      new Promise((resolve, reject) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          if (!raw) return resolve({});
          try {
            resolve(JSON.parse(raw));
          } catch {
            reject(new Error("bad json"));
          }
        });
        req.on("error", reject);
      }),
    authorised: (req, token) => req.headers["x-panel-token"] === token,
    home: () => home,
    getApi: () => api,
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    handler(req, res, url.pathname, url)
      .then((handled) => {
        if (!handled) sendJson(res, 404, { error: "not found" });
      })
      .catch((err) => sendJson(res, 500, { error: String((err && err.message) || err) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (route, { method = "GET", body = null, token = TOKEN } = {}) => {
    const res = await fetch(`${base}${route}`, {
      method,
      headers: { "x-panel-token": token, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  return { call };
}

test("the served set is the picker's only source, and it is read at use time", async (t) => {
  const gateway = await fakeGateway(t, { keys: { default: "panel-key" } });
  const hermes = await hermesHomeWith(t, { served: ["default", "alpha"], listener: gateway.base, keys: { default: "panel-key" } });
  const route = await panelRoute(t, { home: hermes.home, api: { url: gateway.base, key: "panel-key" } });

  const first = await route.call(GATEWAY_PROFILES_PATH);
  assert.equal(first.status, 200);
  assert.deepEqual(first.json.served, ["default", "alpha"], "the record's names, in its order");
  assert.equal(first.json.listener, gateway.base, "the listener the panel itself talks to");
  assert.deepEqual(Object.keys(first.json.keyed), ["alpha"], "a presence flag per NAMED profile; default's key is the panel's own");
  assert.equal(first.json.keyed.alpha, false, "alpha has no .env, and the picker can say so");
  assert.equal(gateway.seen.length, 0, "reading the roster asks the gateway nothing");

  // A profile directory with a key but no served entry is still not a name.
  await mkdir(path.join(hermes.home, "profiles", "ghost"), { recursive: true });
  await writeFile(path.join(hermes.home, "profiles", "ghost", ".env"), "API_SERVER_KEY=ghost-key\n");
  assert.ok(!(await route.call(GATEWAY_PROFILES_PATH)).json.served.includes("ghost"), "a directory is not a served profile");

  // The gateway restarts with a different roster: the next read is the new one, with no panel restart.
  await hermes.setServed(["default", "beta"]);
  assert.deepEqual((await route.call(GATEWAY_PROFILES_PATH)).json.served, ["default", "beta"]);
});

test("the Test asks the door a run would use, and reports the status each check gave", async (t) => {
  const gateway = await fakeGateway(t, { keys: { default: "panel-key", alpha: "alpha-key" } });
  const hermes = await hermesHomeWith(t, {
    served: ["default", "alpha"],
    listener: gateway.base,
    keys: { default: "panel-key", alpha: "alpha-key" },
  });
  const route = await panelRoute(t, { home: hermes.home, api: { url: gateway.base, key: "panel-key" } });

  const named = await route.call(GATEWAY_TEST_PATH, { method: "POST", body: { profile: "alpha" } });
  assert.equal(named.status, 200);
  assert.equal(named.json.ok, true, named.json.summary);
  assert.equal(named.json.base, `${gateway.base}/p/alpha`, "a named profile sits under /p/<name>");
  assert.deepEqual(
    named.json.checks.map((c) => [c.name, c.status]),
    [["health", 200], ["capabilities", 200]],
  );
  assert.equal(named.json.keyed, true);
  assert.match(named.json.summary, /would be accepted/);
  assert.deepEqual(
    gateway.seen.filter((s) => s.path.startsWith("/p/alpha")),
    [
      { path: "/p/alpha/health", key: "" },
      { path: "/p/alpha/v1/capabilities", key: "alpha-key" },
    ],
    "health is a liveness question and carries no key; capabilities carries THAT profile's key",
  );

  const plain = await route.call(GATEWAY_TEST_PATH, { method: "POST", body: { profile: "" } });
  assert.equal(plain.json.ok, true, plain.json.summary);
  assert.equal(plain.json.base, gateway.base, "the default profile is the listener base, with no prefix");
  assert.deepEqual(
    gateway.seen.filter((s) => s.path === "/v1/capabilities"),
    [{ path: "/v1/capabilities", key: "panel-key" }],
    "the default profile takes the panel's own key",
  );
});

test("a 401 from a profile with no key is the answer, shown as a refusal and not hidden", async (t) => {
  // THE LIVE INSTALL'S SHAPE, reproduced: `intelligent-automation` is served and its .env has no API_SERVER_KEY.
  const gateway = await fakeGateway(t, { keys: { default: "panel-key" } });
  const hermes = await hermesHomeWith(t, { served: ["default", "intelligent-automation"], listener: gateway.base, keys: { default: "panel-key" } });
  const route = await panelRoute(t, { home: hermes.home, api: { url: gateway.base, key: "panel-key" } });

  const out = await route.call(GATEWAY_TEST_PATH, { method: "POST", body: { profile: "intelligent-automation" } });
  assert.equal(out.status, 200, "the test itself succeeded: it got an answer");
  assert.equal(out.json.ok, false, "the door is not green");
  assert.equal(out.json.keyed, false, "no key was available for that door");
  const caps = out.json.checks.find((c) => c.name === "capabilities");
  assert.equal(caps.status, 401, "the gateway's own 401, not the resolver's guess");
  assert.match(caps.note, /401/);
  assert.match(caps.note, /API_SERVER_KEY/, "the sentence names why the gateway refused it");
  assert.match(out.json.summary, /REFUSAL, not a working door/, "the pane's sentence says what the status means");
  assert.equal(out.json.checks.find((c) => c.name === "health").status, 200, "the listener is up; only the key is refused");
  assert.deepEqual(
    gateway.seen.find((s) => s.path === "/p/intelligent-automation/v1/capabilities"),
    { path: "/p/intelligent-automation/v1/capabilities", key: "" },
    "the panel asked instead of refusing before asking, and sent no invented key",
  );

  // The same profile with a key in its .env is a working door: the 401 was about the key, not the name.
  await mkdir(path.join(hermes.home, "profiles", "intelligent-automation"), { recursive: true });
  await writeFile(path.join(hermes.home, "profiles", "intelligent-automation", ".env"), "API_SERVER_KEY=ia-key\n");
  const gateway2 = await fakeGateway(t, { keys: { "intelligent-automation": "ia-key" } });
  await hermes.setServed(["default", "intelligent-automation"], gateway2.base);
  const route2 = await panelRoute(t, { home: hermes.home, api: { url: gateway2.base, key: "panel-key" } });
  const fixed = await route2.call(GATEWAY_TEST_PATH, { method: "POST", body: { profile: "intelligent-automation" } });
  assert.equal(fixed.json.ok, true, fixed.json.summary);
  assert.deepEqual(gateway2.seen.map((s) => s.key).filter(Boolean), ["ia-key"], "its own key, read at use time");
});

test("a name the gateway does not serve is refused without asking anything", async (t) => {
  const gateway = await fakeGateway(t, { keys: { default: "panel-key" } });
  const hermes = await hermesHomeWith(t, { served: ["default"], listener: gateway.base, keys: { default: "panel-key" } });
  const route = await panelRoute(t, { home: hermes.home, api: { url: gateway.base, key: "panel-key" } });

  const out = await route.call(GATEWAY_TEST_PATH, { method: "POST", body: { profile: "ghost" } });
  assert.equal(out.status, 200);
  assert.equal(out.json.ok, false);
  assert.equal(out.json.refusal.status, 404);
  assert.equal(out.json.refusal.code, "profile_unknown");
  assert.match(out.json.refusal.message, /ghost/);
  assert.deepEqual(out.json.checks, [], "nothing was asked");
  assert.match(out.json.summary, /nothing was asked/);
  assert.equal(gateway.seen.length, 0, "no request left the panel for a name that is not served");
  assert.equal(out.json.base, null, "no base is built from an unserved name");

  // A typo a hand-edited file carries is refused by name, never swapped for the default.
  const typo = await route.call(GATEWAY_TEST_PATH, { method: "POST", body: { profile: "My Profile" } });
  assert.equal(typo.json.refusal.code, "profile_unknown");
  assert.equal(gateway.seen.length, 0);
});

test("the key is never in an answer and the test writes no profile .env", async (t) => {
  const SECRET = "alpha-listener-key-7f3a";
  const gateway = await fakeGateway(t, { keys: { alpha: SECRET } });
  const hermes = await hermesHomeWith(t, { served: ["default", "alpha"], listener: gateway.base, keys: { default: "panel-key", alpha: SECRET } });
  const envFile = path.join(hermes.home, "profiles", "alpha", ".env");
  const before = await readFile(envFile, "utf8");
  const installEnv = path.join(hermes.home, ".env");
  const installBefore = await readFile(installEnv, "utf8");
  const listing = (await readdir(path.join(hermes.home, "profiles", "alpha"))).sort();
  const route = await panelRoute(t, { home: hermes.home, api: { url: gateway.base, key: "panel-key" } });

  const out = await route.call(GATEWAY_TEST_PATH, { method: "POST", body: { profile: "alpha" } });
  assert.equal(out.json.ok, true, out.json.summary);
  assert.ok(!JSON.stringify(out.json).includes(SECRET), "the answer carries no key value");
  assert.ok(!JSON.stringify(out.json).includes("panel-key"), "and not the panel's either");
  assert.equal(await readFile(envFile, "utf8"), before, "the profile .env is byte-identical");
  assert.deepEqual((await readdir(path.join(hermes.home, "profiles", "alpha"))).sort(), listing, "and nothing was created beside it");
  assert.equal(await readFile(installEnv, "utf8"), installBefore, "the install .env is byte-identical too");
});

test("the routes refuse another method and another token", async (t) => {
  const gateway = await fakeGateway(t, { keys: { default: "panel-key" } });
  const hermes = await hermesHomeWith(t, { served: ["default"], listener: gateway.base, keys: { default: "panel-key" } });
  const route = await panelRoute(t, { home: hermes.home, api: { url: gateway.base, key: "panel-key" } });

  assert.equal((await route.call(GATEWAY_PROFILES_PATH, { method: "POST", body: {} })).status, 405);
  assert.equal((await route.call(GATEWAY_TEST_PATH, { method: "GET" })).status, 405);
  assert.equal((await route.call(GATEWAY_PROFILES_PATH, { token: "wrong" })).status, 403);
  assert.equal((await route.call(GATEWAY_TEST_PATH, { method: "POST", body: { profile: "" }, token: "wrong" })).status, 403);
  assert.equal(gateway.seen.length, 0, "a refused request asked the gateway nothing");
});

test("the resolver still refuses a keyless profile for a RUN, and only a test may address it", async (t) => {
  const hermes = await hermesHomeWith(t, { served: ["default", "alpha"], listener: "http://127.0.0.1:8642" });
  // A run must never be posted where Hermes fails closed: this is the default, and it is unchanged.
  assert.throws(
    () => resolveGatewayProfile("alpha", { home: hermes.home }),
    (err) => err.status === 401 && err.code === "key",
    "a run is refused at the profile with no key",
  );
  // The test is the one caller that passes requireKey: false, and it gets the door so it can ask.
  const door = resolveGatewayProfile("alpha", { home: hermes.home, requireKey: false });
  assert.equal(door.base, "http://127.0.0.1:8642/p/alpha");
  assert.equal(door.keyRef.name, "API_SERVER_KEY");
  // An unserved name is still refused with the option off: the option relaxes the KEY, never the roster.
  assert.throws(
    () => resolveGatewayProfile("ghost", { home: hermes.home, requireKey: false }),
    (err) => err.status === 404 && err.code === "profile_unknown",
  );
});
