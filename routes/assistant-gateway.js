// The assistant card's gateway profile picker: the live served set, and the two questions one profile answers.
//
//   GET  /api/assistant/gateway-profiles
//     -> { served: [name...], listener, at, keyed: { name: boolean } }
//
//   POST /api/assistant/gateway-test   { profile?, assistantId? }
//     -> { ok, profile, base, keyed, checks: [{ name, url, status, ok, timedOut, ms, note, version? }],
//          refusal: null | { status, code, message }, summary, at }
//
// WHY THE ROSTER IS A ROUTE AND NOT A FIELD ON /api/state. The names a picker may offer are the ones the
// LIVE gateway publishes in `gateway_state.json` `served_profiles` (lib/gateway-profile.js), and a
// gateway restart can change them while the panel is up. /api/state is rebuilt on every job event and
// every poll, so a roster carried there would be a file read multiplied by the board's own frame rate,
// and a page that painted from it would still be one snapshot stale when the reader opened the picker.
// This route is asked when the control is drawn and again when it takes focus, which is what "read at
// use time" means for a picker. A profile that is NOT in the answer is never offered: the page has no
// other name source, and the resolver would refuse the name anyway.
//
// WHY THE TEST ASKS THE GATEWAY INSTEAD OF TRUSTING THE RESOLVER. The resolver answers what a run WOULD
// get: it refuses a name the gateway does not serve, and refuses a named profile whose own .env has no
// API_SERVER_KEY. Those two refusals are exactly right for a run and are what keeps a tree from being cut
// for a door that can never accept it. A test is a different question - "what does this door answer?" -
// and for a served profile with no key the answer is 401. That 401 is a CORRECT ANSWER and the press
// exists to show it, so the test resolves with `requireKey: false`, sends whatever key the door really
// has (none for that profile), and reports the status the gateway gave. Nothing here upgrades a 401 into
// a tick or a tick into a 401: `ok` is true only when BOTH checks answered 200.
//
// THE KEY IS NEVER IN AN ANSWER. The test reads it at the moment a request is sent (lib/gateway-profile.js
// `readKeyRef`, through `jobDoor`), puts it in one Authorization header and reports only `keyed: boolean`
// - whether a key was available at all. It never prints the value, never returns it and never writes a
// profile `.env`; this route is a reader plus two GETs.
import {
  DEFAULT_GATEWAY_PROFILE,
  GATEWAY_KEY_NAME,
  keyRefFor,
  pickGatewayProfile,
  readKeyRef,
  resolveGatewayProfile,
  servedProfiles,
} from "../lib/gateway-profile.js";
import { hermesHome } from "../lib/hermes-runtime.js";
import { refuseWrite } from "../lib/http/transport.js";

export const GATEWAY_PROFILES_PATH = "/api/assistant/gateway-profiles";
export const GATEWAY_TEST_PATH = "/api/assistant/gateway-test";
/** The two questions a Test asks, in the order the pane prints them. */
export const HEALTH_PATH = "/health";
export const CAPABILITIES_PATH = "/v1/capabilities";
/** The budget one check gets. The gateway answers /v1/capabilities in 4 to 14 ms on this box, so 4 s is a
 *  timeout, not a wait; the two checks run together, so a Test is bounded by one budget rather than two. */
export const PROBE_TIMEOUT_MS = 4000;

const trimBase = (url) => String(url || "").trim().replace(/\/+$/, "");

/** Whether each served name's own `.env` carries a key. `default` is absent on purpose: its key is the
 *  panel's own, not a file under `profiles/`, and labelling it "no key" would be a claim about a file that
 *  is not the door. A presence flag only - the value is never read out to a caller. */
function keyedMap(names, home) {
  const out = {};
  for (const name of names) {
    if (name === DEFAULT_GATEWAY_PROFILE) continue;
    try {
      out[name] = Boolean(readKeyRef(keyRefFor(name, home)));
    } catch {
      out[name] = false;
    }
  }
  return out;
}

/** One GET, bounded, and the record it earns. `timedOut` is its own field so a slow box is never reported as
 *  a refusal: a status code is an answer, an abort is not. */
async function ask(url, { key = null } = {}) {
  const at = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    const headers = key ? { Authorization: `Bearer ${key}` } : {};
    const res = await fetch(url, { headers, signal: ctrl.signal });
    const ms = Date.now() - at;
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, ok: res.ok, timedOut: false, ms, body };
  } catch (err) {
    const ms = Date.now() - at;
    const timedOut = Boolean(err && (err.name === "AbortError" || err.name === "TimeoutError"));
    return { status: null, ok: false, timedOut, ms, body: null, error: String((err && err.message) || err) };
  } finally {
    clearTimeout(timer);
  }
}

/** The one check's record and the sentence the pane prints for it. */
function checkRecord(name, path, base, seen, { keyed }) {
  const url = `${base}${path}`;
  const out = { name, path, url, status: seen.status, ok: Boolean(seen.ok), timedOut: Boolean(seen.timedOut), ms: seen.ms, note: "" };
  if (seen.timedOut) {
    out.note = `${name} gave no answer within ${PROBE_TIMEOUT_MS} ms`;
    return out;
  }
  if (seen.status === null) {
    out.note = `${name} could not be reached: ${seen.error || "the connection failed"}`;
    return out;
  }
  if (seen.ok) {
    out.note = `${name} ${seen.status}`;
    const version = seen.body && typeof seen.body === "object" ? seen.body.version : null;
    if (version) {
      out.version = String(version);
      out.note += ` (gateway ${out.version})`;
    }
    return out;
  }
  if (seen.status === 401) {
    // THE CORRECT ANSWER FOR A PROFILE WITH NO KEY, said in the pane's own words so the reader can tell it
    // apart from a green tick and from a panel-side mistake. The verdict sentence adds what the status MEANS.
    out.note = keyed
      ? `${name} 401 - the key read from this profile's .env was refused`
      : `${name} 401 - no ${GATEWAY_KEY_NAME} in this profile's own .env`;
    return out;
  }
  out.note = `${name} ${seen.status}`;
  return out;
}

/**
 * The verdict in one sentence: what was asked, what came back, and whether that is a working door. The
 * page prints this verbatim, so the words a Test states live here and nowhere else.
 */
function summaryOf({ profile, base, checks, refusal, keyed }) {
  if (refusal) return `gateway profile "${profile}" was not tested: ${refusal.message} - nothing was asked`;
  const said = checks.map((c) => c.note).join("; ");
  const caps = checks.find((c) => c.name === "capabilities");
  if (checks.every((c) => c.ok)) return `${said} - this profile answers, and a run posted at ${base} would be accepted`;
  if (caps && caps.status === 401) {
    return keyed
      ? `${said} - that is a REFUSAL, not a working door: the gateway did not accept the key that profile carries`
      : `${said} - that is a REFUSAL, not a working door: the profile is served, and with no key of its own the gateway answers 401`;
  }
  return `${said} - that is not a working door`;
}

export function createGatewayRoutes({ assistant = null, config = {}, sendJson, readBody, authorised, home = null, getApi = null } = {}) {
  if (typeof sendJson !== "function" || typeof authorised !== "function") {
    throw new Error("createGatewayRoutes needs sendJson and authorised from the server's transport");
  }
  const hermes = () => (typeof home === "function" ? home() : home) || hermesHome();
  const api = () => (typeof getApi === "function" ? getApi() || {} : {}) || {};

  return async function gatewayRoutes(req, res, route, url) {
    if (route !== GATEWAY_PROFILES_PATH && route !== GATEWAY_TEST_PATH) return false;
    const allowed = route === GATEWAY_PROFILES_PATH ? req.method === "GET" : req.method === "POST";
    if (!allowed) {
      sendJson(res, 405, { error: `${req.method} is not allowed on ${route}` });
      return true;
    }
    if (refuseWrite(req, res, config.token, authorised, sendJson)) {
      return true;
    }

    if (route === GATEWAY_PROFILES_PATH) {
      const state = hermes();
      const served = servedProfiles({ home: state });
      sendJson(res, 200, {
        served,
        listener: trimBase(api().url) || null,
        default: DEFAULT_GATEWAY_PROFILE,
        keyed: keyedMap(served, state),
        at: new Date().toISOString(),
      });
      return true;
    }

    let body = {};
    try {
      body = (await readBody(req)) || {};
    } catch (e) {
      sendJson(res, 400, { error: String((e && e.message) || e) });
      return true;
    }
    // The PRESS TESTS WHAT THE BOX SHOWS, saved or not: a reader who is deciding between two profiles should
    // not have to write a name before finding out it answers 401. With no `profile` in the body the assistant's
    // saved choice is used, which is the field the resolver reads for that assistant's runs.
    const saved = body.assistantId && assistant && typeof assistant.profileOf === "function" ? assistant.profileOf(body.assistantId).gatewayProfile : "";
    const wanted = "profile" in body ? body.profile : saved;
    const home0 = hermes();
    let door = null;
    let refusal = null;
    try {
      door = resolveGatewayProfile(wanted, { home: home0, listener: api().url || null, requireKey: false });
    } catch (err) {
      if (!err || err.refusal !== true) throw err;
      refusal = { status: Number(err.status) || null, code: String(err.code || "refused"), message: String(err.message || err) };
    }
    if (!door) {
      const profile = pickGatewayProfile(wanted) || DEFAULT_GATEWAY_PROFILE;
      sendJson(res, 200, {
        ok: false,
        profile,
        base: null,
        keyed: false,
        checks: [],
        refusal,
        summary: summaryOf({ profile, base: null, checks: [], refusal, keyed: false }),
        at: new Date().toISOString(),
      });
      return true;
    }

    // THE DOOR'S OWN KEY, read at the moment of the request. The default profile is served by the listener with
    // the panel's key (the same value every other panel call sends); a named profile takes ITS OWN, and a named
    // profile with none takes nothing - which is the 401 the Test is meant to show.
    const key = door.profile === DEFAULT_GATEWAY_PROFILE ? api().key || null : readKeyRef(door.keyRef);
    const keyed = Boolean(key);
    const [health, caps] = await Promise.all([
      ask(`${door.base}${HEALTH_PATH}`),
      ask(`${door.base}${CAPABILITIES_PATH}`, { key }),
    ]);
    const checks = [checkRecord("health", HEALTH_PATH, door.base, health, { keyed }), checkRecord("capabilities", CAPABILITIES_PATH, door.base, caps, { keyed })];
    const out = {
      ok: checks.every((c) => c.ok),
      profile: door.profile,
      base: door.base,
      keyed,
      checks,
      refusal: null,
      summary: summaryOf({ profile: door.profile, base: door.base, checks, refusal: null, keyed }),
      at: new Date().toISOString(),
    };
    sendJson(res, 200, out);
    return true;
  };
}
