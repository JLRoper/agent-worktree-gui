// The profile-key exit gate: 200 for the profile's own key, a refusal for the listener's, and a red gate for every
// way those two can be confused.
//
// WHY: tools/verify-profile-key.mjs is what W1 waits on, so it has to be wrong in the LOUD direction. These cases
// drive the real tool against a real HTTP listener and a throwaway Hermes home: a copied listener key, a stub that
// accepts both keys, a profile file with no key, a door that refuses the profile key, and a gateway that answers
// nothing. Each case asserts the exit code AND that neither key value ever reaches stdout or stderr.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ROOT } from "../tools/panel-testkit.mjs";

const TOOL = path.join(ROOT, "tools", "verify-profile-key.mjs");
const PROFILE = "intelligent-automation";
const LISTENER_KEY = "listener-key-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const PROFILE_KEY = "profile-key-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const NAME = "API_SERVER_KEY";

// A Hermes home with the install's own .env and one profile's .env. `profile` is null for a profile with no key line.
async function home(t, { listener = LISTENER_KEY, profile = PROFILE_KEY } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-profile-key-"));
  const hermes = path.join(dir, "hermes");
  await mkdir(path.join(hermes, "profiles", PROFILE), { recursive: true });
  if (listener) await writeFile(path.join(hermes, ".env"), `${NAME}=${listener}\nOPENROUTER_API_KEY=unrelated\n`);
  await writeFile(path.join(hermes, "profiles", PROFILE, ".env"), "SOME_SETTING=1\n" + (profile ? `${NAME}=${profile}\n` : ""));
  t.after(async () => rm(dir, { recursive: true, force: true }));
  return hermes;
}

// A listener that answers the profile prefix the way Hermes does: 200 for an accepted key, 401 otherwise.
async function gateway(t, accepted) {
  const server = createServer((req, res) => {
    const key = String(req.headers.authorization || "").replace(/^Bearer\s+/, "");
    const ok = accepted.has(key);
    res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
    res.end(JSON.stringify(ok ? { profile: PROFILE, features: {} } : { error: { message: "Invalid gateway API key (API_SERVER_KEY)" } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

// A CHILD PROCESS, not spawnSync: the stub gateway below lives in THIS process, and a synchronous spawn would
// block the event loop that has to answer the tool's three requests - every leg then timed out at 8 s.
function run(hermes, base, extra = []) {
  const env = { ...process.env, HERMES_HOME: hermes, windowsHide: "1" };
  delete env.API_SERVER_KEY;
  delete env.API_SERVER_URL;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TOOL, "--base", base, ...extra], { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    const timer = setTimeout(() => child.kill(), 60000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

const both = (r) => {
  assert.ok(!r.out.includes(PROFILE_KEY), "the profile key never reaches the output");
  assert.ok(!r.out.includes(LISTENER_KEY), "the listener key never reaches the output");
};

test("green: the profile's own key answers 200 and the listener's is refused", async (t) => {
  const hermes = await home(t);
  const base = await gateway(t, new Set([PROFILE_KEY]));
  const r = await run(hermes, base);
  both(r);
  assert.equal(r.code, 0, r.out);
  for (const leg of ["profile-key-present", "keys-differ", "profile-key-200", "default-key-refused", "no-key-refused"]) {
    assert.match(r.out, new RegExp(`^PASS\\s+${leg}:`, "m"), `${leg} passed`);
  }
  assert.match(r.out, /PASS\s+profile key intelligent-automation - 5\/5 legs held/);
});

test("red: a listener key copied into the profile is caught by name, not passed on the 200", async (t) => {
  // The listener accepts the copied value too (it is the listener's own key), so only the keys-differ leg can refuse.
  const hermes = await home(t, { profile: LISTENER_KEY });
  const base = await gateway(t, new Set([LISTENER_KEY, PROFILE_KEY]));
  const r = await run(hermes, base);
  both(r);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^FAIL\s+keys-differ:.*IS the listener key/m);
  assert.match(r.out, /^PASS\s+profile-key-200:/m);
});

test("red: a door that answers 200 to the listener's key fails the default-key leg", async (t) => {
  const hermes = await home(t);
  const base = await gateway(t, new Set([PROFILE_KEY, LISTENER_KEY]));
  const r = await run(hermes, base);
  both(r);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^FAIL\s+default-key-refused:.*-> 200/m);
  assert.match(r.out, /^FAIL\s+profile key intelligent-automation/m);
});

test("red: a profile file with no key stops at the first leg and says which file", async (t) => {
  const hermes = await home(t, { profile: null });
  const base = await gateway(t, new Set([PROFILE_KEY]));
  const r = await run(hermes, base);
  both(r);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^FAIL\s+profile-key-present: no API_SERVER_KEY in .*profiles[\\/]intelligent-automation[\\/]\.env/m);
  assert.match(r.out, /the other legs need this key/);
});

test("red: a door that refuses the profile key fails the 200 leg and still reports the refusal leg", async (t) => {
  const hermes = await home(t);
  const base = await gateway(t, new Set());
  const r = await run(hermes, base);
  both(r);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /^FAIL\s+profile-key-200:.*-> 401/m);
  assert.match(r.out, /^PASS\s+default-key-refused:/m);
});

test("cannot: a gateway that answers nothing is exit 2, never a pass or a refusal", async (t) => {
  const hermes = await home(t);
  // A port this test held and then closed: nothing listens there, so every leg gets a connection error.
  const dead = createServer(() => {});
  await new Promise((resolve) => dead.listen(0, "127.0.0.1", resolve));
  const port = dead.address().port;
  await new Promise((resolve) => dead.close(resolve));
  const r = await run(hermes, `http://127.0.0.1:${port}`, ["--timeout", "2000"]);
  both(r);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /CANNOT\s+the gateway at .* answered nothing/);
});
