#!/usr/bin/env node
// HARNESS: LIVE GATE
// tools/verify-profile-key.mjs - a served profile's own key, proved at the door it is for.
//
// WHY: a Hermes gateway fails a NAMED profile closed. `intelligent-automation` is served by the running gateway, and
// its own `.env` carried no `API_SERVER_KEY`, so every authenticated route under `/p/intelligent-automation` answered
// 401 while `/health` answered 200 - a door that looked open and refused every key offered to it. Three things have
// to be true together, and each one alone is a false pass: the key EXISTS in that profile's own file, it DIFFERS from
// the listener's own key (copying the default key in is the mistake this gate exists to catch), and the door TAKES it.
//
// This is the exit gate for the key card: W1 does not open until it passes. Both keys are read AT USE TIME - right
// before each request - so a key written a second ago is the key this sends, and neither value is printed, logged or
// written anywhere.
//
//   node tools/verify-profile-key.mjs                         # the live gateway, profile intelligent-automation
//   node tools/verify-profile-key.mjs --profile <name>
//   node tools/verify-profile-key.mjs --base http://127.0.0.1:8642 --home <hermes home>
//   node tools/verify-profile-key.mjs --json                  # one object on stdout, still no key values
//
// THE FIVE LEGS, each one named so a red gate says which property failed:
//
//   1. profile-key-present  the profile's `.env` carries `API_SERVER_KEY`, read through lib/gateway-profile.js -
//                           the panel's own reader - so the gate and a run cannot disagree about which file or line;
//   2. keys-differ          that key is not the listener's own key. A copy of the default key satisfies leg 1 and
//                           proves nothing, because the default key is exactly what the profile door refuses;
//   3. profile-key-200      GET `<base>/p/<profile>/v1/capabilities` with the profile key answers 200;
//   4. default-key-refused  the SAME url with the listener's key answers non-200 (401 today);
//   5. no-key-refused       the same url with no Authorization header answers non-200.
//
// Exit codes: 0 every leg held; 1 a leg failed; 2 the run could not measure (no key file, no default key to send, a
// gateway that answers nothing) - so a red gate is never a made-up pass and a broken box is never called a refusal.
import path from "node:path";
import { GATEWAY_KEY_NAME, keyRefFor, readKeyRef } from "../lib/gateway-profile.js";
import { apiConfig, hermesHome } from "../lib/hermes-runtime.js";

const opt = { profile: "intelligent-automation", base: "", home: "", json: false, timeout: 8000, help: false };

function parseArgs(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => String(argv[(i += 1)] || "");
    if (a === "--profile") opt.profile = next();
    else if (a === "--base") opt.base = next();
    else if (a === "--home") opt.home = next();
    else if (a === "--timeout") opt.timeout = Math.max(1000, Number(next()) || 8000);
    else if (a === "--json") opt.json = true;
    else if (a === "--help" || a === "-h") opt.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opt;
}

// The arguments are read BEFORE the two doors are resolved: `--base` and `--home` decide which files and which
// listener this run asks, so a parse that happened at the bottom of the file would leave every leg pointed at the
// installed gateway while the caller thought it named a fixture.
let parsed = true;
try {
  parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(String((err && err.message) || err));
  process.exitCode = 2;
  parsed = false;
}

const legs = [];
const out = (text) => {
  if (!opt.json) console.log(text);
};
const leg = (name, pass, evidence) => {
  legs.push({ name, pass: Boolean(pass), evidence: String(evidence || "") });
  out(`${pass ? "PASS" : "FAIL"}  ${name}: ${evidence}`);
  return Boolean(pass);
};
// A run that cannot measure is not a refusal and not a pass. It exits 2 with one sentence, so nobody reads a dead
// gateway or an unwritten key as a working door. The exit is made by setting process.exitCode and letting the loop
// drain: calling process.exit() here while undici's 401 sockets are still closing crashes this Node build on
// Windows (a libuv assertion), which turned a passing gate into exit 127.
class Stop extends Error {}
function cannot(reason) {
  out(`CANNOT  ${reason}`);
  if (opt.json) console.log(JSON.stringify({ ok: false, exitCode: 2, profile: opt.profile, base: opt.base, legs, reason }, null, 1));
  process.exitCode = 2;
  throw new Stop();
}

// ---- the two doors, resolved at use time ----------------------------------------------------------------
const home = opt.home ? path.resolve(opt.home) : hermesHome();
const base = String(opt.base || apiConfig({}).url || "").replace(/\/+$/, "");
const profileKeyFile = keyRefFor(opt.profile, home).file;
const defaultKeyFile = keyRefFor("default", home).file;

// The listener's own key, in the order lib/hermes-runtime's apiConfig() resolves it: the environment first (a
// deployment injects it there), then the install's own `.env`. Never a made-up value, and never a value copied from
// the profile.
function defaultKeyAtUseTime() {
  if (process.env.API_SERVER_KEY) return { key: process.env.API_SERVER_KEY, source: "the process environment" };
  const key = readKeyRef({ file: defaultKeyFile, name: GATEWAY_KEY_NAME });
  return { key, source: defaultKeyFile };
}

async function ask(url, key) {
  const headers = key ? { authorization: `Bearer ${key}` } : {};
  // A timer this run CLEARS in its own finally: AbortSignal.timeout leaves a uv handle that this Node build
  // asserts on at exit, which turned a passing gate into exit 127.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opt.timeout);
  try {
    const res = await fetch(url, { headers, signal: ctrl.signal });
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body, error: null };
  } catch (err) {
    return { status: null, body: null, error: String((err && err.message) || err) };
  } finally {
    clearTimeout(timer);
  }
}

// A status and a sentence, never a body dump: an answer to this url is small, and a key cannot travel in it.
const said = (r) =>
  r.status === null ? `no answer (${r.error})` : `${r.status}${r.body && r.body.error && r.body.error.message ? ` ${r.body.error.message}` : ""}`;

function main() {
  if (opt.help) {
    console.log("node tools/verify-profile-key.mjs [--profile <name>] [--base <url>] [--home <dir>] [--timeout <ms>] [--json]");
    return 0;
  }
  if (!base) cannot("no base to ask: pass --base, set API_SERVER_URL, or let the Hermes default apply");
  out(`profile ${opt.profile} at ${base}`);
  out(`  profile key: ${profileKeyFile}`);
  out(`  default key: ${process.env.API_SERVER_KEY ? "the process environment" : defaultKeyFile}`);

  // 1. the profile's own file carries a key, read now
  const profileKey = readKeyRef(keyRefFor(opt.profile, home));
  if (!leg("profile-key-present", Boolean(profileKey), profileKey ? `${GATEWAY_KEY_NAME} is in ${profileKeyFile}` : `no ${GATEWAY_KEY_NAME} in ${profileKeyFile}`)) {
    out("  the other legs need this key, so they were not asked: write the key first");
    if (opt.json) console.log(JSON.stringify({ ok: false, exitCode: 1, profile: opt.profile, base, legs }, null, 1));
    return 1;
  }

  // 2. it is the profile's own secret, not a copy of the listener's
  const listener = defaultKeyAtUseTime();
  if (!listener.key) cannot(`no listener key to send: the environment names no ${GATEWAY_KEY_NAME} and ${defaultKeyFile} carries none`);
  leg("keys-differ", profileKey !== listener.key, profileKey === listener.key ? `the profile key IS the listener key (${listener.source}); a copy proves nothing and the door will refuse it` : `the profile key differs from the listener key (${listener.source})`);

  // 3, 4, 5. the same door, three keys: the profile's, the listener's, none. Every read is taken HERE, not above.
  const url = `${base}/p/${encodeURIComponent(opt.profile)}/v1/capabilities`;
  return Promise.all([ask(url, readKeyRef(keyRefFor(opt.profile, home))), ask(url, defaultKeyAtUseTime().key), ask(url, "")]).then(([withProfile, withDefault, withNone]) => {
    if ([withProfile, withDefault, withNone].every((r) => r.status === null)) cannot(`the gateway at ${base} answered nothing: ${said(withProfile)}`);
    leg("profile-key-200", withProfile.status === 200, `GET ${url} with the profile key -> ${said(withProfile)}`);
    leg("default-key-refused", withDefault.status !== null && withDefault.status !== 200, `GET ${url} with the listener key -> ${said(withDefault)}`);
    leg("no-key-refused", withNone.status !== null && withNone.status !== 200, `GET ${url} with no key -> ${said(withNone)}`);
    const failed = legs.filter((l) => !l.pass);
    out(`\n${failed.length === 0 ? "PASS" : "FAIL"}  profile key ${opt.profile} - ${legs.length - failed.length}/${legs.length} legs held`);
    if (opt.json) {
      console.log(JSON.stringify({ ok: failed.length === 0, exitCode: failed.length === 0 ? 0 : 1, profile: opt.profile, base, legs, statuses: { profile: withProfile.status, listener: withDefault.status, none: withNone.status } }, null, 1));
    }
    return failed.length === 0 ? 0 : 1;
  });
}

if (parsed) {
  Promise.resolve(main())
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      if (err instanceof Stop) return; // cannot() already said why and set the code
      out(`CANNOT  the run threw before it finished: ${String((err && err.message) || err)}`);
      process.exitCode = 2;
    });
}
