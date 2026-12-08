// One resolver, one name source, two refusals.
//
// What this file is the contract for (queue row 1025, initiative "Per-assistant Hermes gateway profiles"):
//
//   1. THE NAMES COME FROM THE GATEWAY, NOT FROM THIS BUILD. `served_profiles` in the live
//      `gateway_state.json` is the only list the resolver checks against, and it is read at use time: a name
//      added to the record resolves without a code change, a name removed from it is refused, and a profile
//      directory that merely EXISTS on disk is not a name. That last one is the defect a hardcoded roster or
//      a `profiles/` scan would create - the panel would offer a name the gateway answers 404 for.
//
//   2. THE BASE IS THE LISTENER, OR THE LISTENER PLUS /p/<name>. The default profile is the listener's own
//      surface (`_served_from_identity`: a standalone gateway publishes an EMPTY served set and still serves
//      its own profile), so it is never looked up in the list; any other served name is `/p/<name>` under the
//      same base. There is no per-profile listener to be down, which is why the base is the only address.
//
//   3. EXACTLY TWO REFUSALS. 404 `profile_unknown` when the name is not served (the gateway's own vocabulary
//      for a rejected `/p/<name>/` prefix), and 401 `key` when the profile is served but its own `.env` has no
//      read-readable API_SERVER_KEY. Nothing else is reachable: no third refusal is invented here.
//
//   4. THE KEY IS A REFERENCE, NEVER A VALUE. The answer is `{base, keyRef}`; the key is read from that
//      profile's own `.env` at the moment a request is sent, and the resolver never copies it into the
//      answer, never logs it and never writes a `.env`. This file proves the bytes on disk are untouched.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_GATEWAY_PROFILE,
  servedProfiles,
  pickGatewayProfile,
  keyRefFor,
  readKeyRef,
  resolveGatewayProfile,
} from "../lib/gateway-profile.js";

const STATE = (served, listener = "http://127.0.0.1:8642") => ({ platforms: { api_server: { listener_base: listener } }, served_profiles: served });

async function homeWith(t, { served = [], listener, keys = {}, state = undefined } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-gwprofile-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, "hermes");
  await mkdir(home, { recursive: true });
  if (state !== null) {
    await writeFile(path.join(home, "gateway_state.json"), JSON.stringify(state === undefined ? STATE(served, listener) : state));
  }
  for (const [profile, body] of Object.entries(keys)) {
    const profileDir = profile === DEFAULT_GATEWAY_PROFILE ? home : path.join(home, "profiles", profile);
    await mkdir(profileDir, { recursive: true });
    await writeFile(path.join(profileDir, ".env"), body);
  }
  // A key file for a profile, with its value; the tests never assert on a value's presence in a message.
  const writeKey = async (profile, value) => {
    const profileDir = profile === DEFAULT_GATEWAY_PROFILE ? home : path.join(home, "profiles", profile);
    await mkdir(profileDir, { recursive: true });
    await writeFile(path.join(profileDir, ".env"), `API_SERVER_KEY=${value}\n`);
  };
  return { dir, home, writeKey };
}

test("served_profiles is the only name source, and it is read at use time", async (t) => {
  const { home, writeKey } = await homeWith(t, { served: ["default", "alpha"], keys: { default: "API_SERVER_KEY=default-key\n" } });
  await writeKey("alpha", "alpha-key");
  assert.deepEqual(servedProfiles({ home }), ["default", "alpha"], "the list is the record's own");

  const alpha = resolveGatewayProfile("alpha", { home });
  assert.equal(alpha.profile, "alpha");
  assert.equal(alpha.base, "http://127.0.0.1:8642/p/alpha", "a named profile sits at /p/<name> under the listener");

  // A directory with a key but no entry in the served set is NOT a name. This is the defect a scan of
  // `profiles/` would ship: the panel would offer a profile the gateway's own prefix answers 404 for.
  await writeKey("ghost", "ghost-key");
  assert.throws(
    () => resolveGatewayProfile("ghost", { home }),
    (err) => err.status === 404 && err.code === "profile_unknown" && /ghost/.test(err.message),
    "a profile directory is not a served name",
  );

  // The record moves while the panel is up: the next resolve reads the new list, not a cached one.
  await writeFile(path.join(home, "gateway_state.json"), JSON.stringify(STATE(["default", "beta"])));
  await writeKey("beta", "beta-key");
  assert.equal(resolveGatewayProfile("beta", { home }).base, "http://127.0.0.1:8642/p/beta");
  assert.throws(
    () => resolveGatewayProfile("alpha", { home }),
    (err) => err.status === 404 && err.code === "profile_unknown",
    "alpha left the served set, so it is refused without a restart",
  );
});

test("default is the listener itself and needs no served entry", async (t) => {
  // A standalone gateway publishes an EMPTY served list and still serves its own profile at the base.
  const { home } = await homeWith(t, { served: [], keys: { default: "API_SERVER_KEY=from-the-home-env\n" } });
  for (const name of [undefined, null, "", "default", "DEFAULT"]) {
    const out = resolveGatewayProfile(name, { home });
    assert.equal(out.profile, "default");
    assert.equal(out.base, "http://127.0.0.1:8642", "the default profile has no /p/ prefix");
    assert.equal(out.keyRef.file, path.join(home, ".env"), "its key is the install's own .env");
  }
  assert.deepEqual(servedProfiles({ home }), [], "the list itself is not padded with a name the gateway did not publish");
});

test("404 profile_unknown is the only refusal for a name that is not served", async (t) => {
  const { home } = await homeWith(t, { served: ["default"], keys: { default: "API_SERVER_KEY=k\n", ghost: "API_SERVER_KEY=also-a-key\n" } });
  for (const name of ["ghost", "intelligent automation", "../default"]) {
    assert.throws(
      () => resolveGatewayProfile(name, { home }),
      (err) => {
        assert.equal(err.status, 404);
        assert.equal(err.code, "profile_unknown");
        assert.equal(err.refusal, true);
        assert.ok(!("base" in err), "a refusal carries no base");
        return true;
      },
      `${name} must be refused by name`,
    );
  }
  // A missing gateway_state.json is an empty served set, not an invented one: only the listener remains.
  const { home: bare } = await homeWith(t, { state: null, keys: { default: "API_SERVER_KEY=k\n" } });
  assert.throws(() => resolveGatewayProfile("anything", { home: bare }), (err) => err.status === 404 && err.code === "profile_unknown");
  assert.equal(resolveGatewayProfile("", { home: bare }).base, "http://127.0.0.1:8642", "the listener's own profile still resolves");
});

test("401 key when the profile's own .env has no key, and the value is never in the answer", async (t) => {
  const { home, writeKey } = await homeWith(t, { served: ["default", "alpha"], keys: { default: "API_SERVER_KEY=default-key\n" } });
  // The profile is served and its directory may not even exist yet; either way there is no key to read.
  assert.throws(
    () => resolveGatewayProfile("alpha", { home }),
    (err) => err.status === 401 && err.code === "key" && /alpha/.test(err.message) && /API_SERVER_KEY/.test(err.message),
  );
  await mkdir(path.join(home, "profiles", "alpha"), { recursive: true });
  await writeFile(path.join(home, "profiles", "alpha", ".env"), "OPENROUTER_API_KEY=unrelated\n");
  assert.throws(
    () => resolveGatewayProfile("alpha", { home }),
    (err) => err.status === 401 && err.code === "key",
    "another key in the file is not this profile's listener key",
  );

  const SECRET = "alpha-listener-key-7f3a";
  await writeKey("alpha", SECRET);
  const out = resolveGatewayProfile("alpha", { home });
  assert.deepEqual(Object.keys(out).sort(), ["base", "keyRef", "profile"]);
  assert.deepEqual(Object.keys(out.keyRef).sort(), ["file", "name"], "a reference, not a value");
  assert.equal(out.keyRef.name, "API_SERVER_KEY");
  assert.equal(out.keyRef.file, path.join(home, "profiles", "alpha", ".env"));
  assert.ok(!JSON.stringify(out).includes(SECRET), "the resolver's answer carries no key value");
  assert.equal(readKeyRef(out.keyRef), SECRET, "the value is read from the file at use time");
});

test("the key is read at use time, and resolving writes nothing", async (t) => {
  const { home, writeKey } = await homeWith(t, { served: ["default", "alpha"] });
  await writeKey("alpha", "first-key");
  const envFile = path.join(home, "profiles", "alpha", ".env");
  const before = await readFile(envFile);
  const listing = (await readdir(path.join(home, "profiles", "alpha"))).sort();
  const out = resolveGatewayProfile("alpha", { home });
  assert.equal(readKeyRef(out.keyRef), "first-key");
  // The reader rotates the key: the next use reads the new value, because the resolver kept no copy.
  await writeKey("alpha", "rotated-key");
  assert.equal(readKeyRef(out.keyRef), "rotated-key");
  assert.notEqual(before.toString("utf8"), await readFile(envFile, "utf8"), "the rotation happened on disk");
  assert.deepEqual((await readdir(path.join(home, "profiles", "alpha"))).sort(), listing, "the resolver created no file beside it");
  assert.equal(await readFile(path.join(home, ".env"), "utf8").catch(() => null), null, "and never wrote the default .env");
});

test("both published entry shapes name the same roster, and junk is not offered", async (t) => {
  const { home } = await homeWith(t, {
    state: {
      platforms: { api_server: { listener_base: "http://127.0.0.1:8642" } },
      served_profiles: ["default", { profile_id: "alpha", home: "hermes/profiles/alpha" }, { profile: "beta" }, "Bad Name", "", "default"],
    },
  });
  assert.deepEqual(servedProfiles({ home }), ["default", "alpha", "beta"], "a dict entry is reduced to its name; a non-id is not a name");
});

test("a door's own listener wins, normalised, and the record is the fallback", async (t) => {
  const { home, writeKey } = await homeWith(t, { served: ["default", "alpha"], listener: "http://127.0.0.1:8642", keys: { default: "API_SERVER_KEY=default-key\n" } });
  await writeKey("alpha", "k");
  assert.equal(resolveGatewayProfile("alpha", { home, listener: "http://127.0.0.1:9999/" }).base, "http://127.0.0.1:9999/p/alpha");
  assert.equal(resolveGatewayProfile("default", { home, listener: "http://127.0.0.1:9999/" }).base, "http://127.0.0.1:9999");
  // A record that answers no listener falls back to the Hermes default port, the same one apiConfig() uses.
  const { home: noListener, writeKey: writeBare } = await homeWith(t, { served: ["default"], state: { served_profiles: ["default"] } });
  await writeBare("default", "k");
  assert.equal(resolveGatewayProfile("default", { home: noListener }).base, "http://127.0.0.1:8642");
});

test("the field is one normalised name, and a hand-edited typo still reaches the resolver", () => {
  assert.equal(pickGatewayProfile("  Intelligent-Automation  "), "intelligent-automation", "trimmed and lowercased like the profile id on disk");
  assert.equal(pickGatewayProfile(""), "");
  assert.equal(pickGatewayProfile(null), "");
  assert.equal(pickGatewayProfile("x".repeat(120)).length, 64, "bounded");
  // Not dropped: the rule is refuse-by-name, never fall back to the default, so a typo has to survive to the 404.
  assert.equal(pickGatewayProfile("my profile"), "my profile");
});

test("keyRefFor refuses a name no served profile can answer, before any path is joined", () => {
  // A home built here, never a drive path in the file: the reference is one join away from whatever home it is given.
  const home = path.join(os.tmpdir(), "wtgui-hermes-home");
  assert.throws(() => keyRefFor("../outside", home), (err) => err.status === 404 && err.code === "profile_unknown");
  assert.equal(keyRefFor("default", home).file, path.join(home, ".env"));
  assert.equal(keyRefFor("alpha", home).file, path.join(home, "profiles", "alpha", ".env"));
});
