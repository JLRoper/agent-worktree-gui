// ---- one assistant's gateway profile, resolved to a base and a key reference -------------------
// The panel does not own the gateway, and it does not get to invent which Hermes profiles exist. A
// Hermes install can serve several profiles from ONE multiplexed listener: the default profile sits at
// the listener base and a named profile sits under `/p/<name>`. The names it serves are published by
// the live gateway itself in `gateway_state.json` `served_profiles`, so that list is the ONLY source
// this module offers names from - no hardcoded roster, no directory scan of `profiles/` (a profile on
// disk that the gateway does not serve answers 404 from the prefix, so offering it would be a lie).
//
// Read on demand, never cached: a gateway restart can change the served set while the panel is up.
//
// THE TWO REFUSALS, and there are only two this build can reach:
//
//   * 404 `profile_unknown` - the name is not in the served set. This is the gateway's own vocabulary
//     for a `/p/<name>/` prefix it does not serve (`gateway/platforms/api_server_profile_prefix.py`
//     answers `{"error": "Unknown or unconfigured profile", "code": "profile_unknown"}`), so a panel
//     refusal and the gateway's refusal read the same way.
//   * 401 `key` - the profile is served but its own `.env` carries no `API_SERVER_KEY`, or the file
//     cannot be read. Hermes fails a named profile closed in exactly this case (`_check_auth`: no
//     profile-scoped key means 401, never the owner's key), and this install is in that state until
//     the W0 key card lands, so the refusal is live rather than theoretical. A NAMED profile only: the
//     default profile is served by the listener with the panel's own key, and a panel that has none has
//     its own refusal on the probe and the POST, which is not a profile refusing.
//
// There is no third refusal. There is no per-profile listener that can be down: one listener serves
// every profile, so "the profile's gateway is not running" is not a thing the resolver can say.
//
// THE KEY IS NEVER A VALUE HERE. `resolveGatewayProfile` answers `{base, keyRef}`; `keyRef` is a
// reference (`{file, name}`) and the value is read from that file at the moment a door sends its
// request (`readKeyRef`). The resolver checks the reference is readable so the 401 is raised where the
// refusal is named, but it never returns, copies, logs or stores the key - and it never writes a
// profile `.env`. Keeping the key out of the panel store is the hard rule this module exists to hold.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { hermesHome, readGatewayState } from "./hermes-runtime.js";

/** The listener's own profile. It is served at the base, with no `/p/` prefix. */
export const DEFAULT_GATEWAY_PROFILE = "default";
/** The variable a profile's own `.env` holds its listener key in. */
export const GATEWAY_KEY_NAME = "API_SERVER_KEY";
/** A profile name is bounded like a Hermes profile id; a longer field is clipped, not trusted. */
export const GATEWAY_PROFILE_MAX = 64;
/** Hermes' own profile id rule (`hermes_constants.PROFILE_ID_RE`), so a name this stores is one it serves. */
export const PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** The port a Hermes gateway listens on by default, and the one `apiConfig()` already falls back to. */
const FALLBACK_LISTENER = "http://127.0.0.1:8642";

/**
 * The field as it is stored on an assistant's settings.json: trimmed, lowercased (Hermes normalises a
 * `/p/<name>/` prefix to the lowercase id on disk), bounded, and "" when the assistant never chose one.
 *
 * A name that is not a legal profile id is still RETURNED rather than dropped: the reader's rule is
 * that an unreachable profile refuses by name and never falls back to the default, so a hand-edited
 * typo has to reach the resolver and be refused there. Dropping it here would silently turn it into a
 * default run, which is the one outcome the rule forbids. The resolver builds no base from an unserved
 * name, so the string is inert until the served set proves it is real.
 */
export function pickGatewayProfile(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .slice(0, GATEWAY_PROFILE_MAX);
}

const refusal = (status, code, message) => Object.assign(new Error(message), { code, status, refusal: true });

/** The gateway's own code for a `/p/<name>/` prefix it does not serve (`gateway/platforms/api_server_profile_prefix.py`). */
export const PROFILE_UNSERVED_CODE = "profile_unknown";

/**
 * THE PREFIX REFUSING, READ OFF A 404 BODY - the one answer that is NOT a fact about a run (queue row 1030).
 *
 * A run's door is `/p/<name>/v1/runs/<id>`. When the live gateway stops serving that profile, the prefix answers
 * before the route does: HTTP 404 with `{"error": "Unknown or unconfigured profile", "code": "profile_unknown"}`.
 * That says the PROFILE is not served, and nothing about the run behind it, which may still be executing. It must
 * never be read as `run_not_found`, because that word settles a live card as a gateway restart - a dead run for a
 * profile that may only be temporarily unserved.
 *
 * `null` for every other body: a 404 carrying `run_not_found` (or no code at all) stays the caller's own answer, and
 * the listener's own profile has no prefix to refuse, so a `profile_unknown` there is not a profile hold.
 */
export function unservedAnswerOf(body, profile) {
  const b = body && typeof body === "object" ? body : null;
  if (!b) return null;
  const err = b.error && typeof b.error === "object" ? b.error : null;
  const code = String(b.code || (err && err.code) || "").trim();
  if (code !== PROFILE_UNSERVED_CODE) return null;
  const name = pickGatewayProfile(profile);
  if (!name || name === DEFAULT_GATEWAY_PROFILE) return null;
  const raw = typeof b.error === "string" ? b.error : String((err && (err.message || err.code)) || b.message || "");
  return { code, profile: name, message: raw.replace(/\s+/g, " ").trim().slice(0, 200) };
}

const normaliseBase = (url) => String(url || "").trim().replace(/\/+$/, "");

/**
 * The names the live gateway publishes in `gateway_state.json` `served_profiles`, in its order.
 *
 * Newer Hermes publishes each entry as `{"profile_id", "home"}` and older ones publish a bare name
 * (`gateway/host_attach.py _served_from_identity`); both spell the same roster, so a dict entry is
 * reduced to its name here. An entry that is not a legal profile id is not offered: a name no
 * `/p/<name>/` route can answer is not a name the panel may store.
 */
export function servedProfiles({ home = hermesHome(), state } = {}) {
  const record = state === undefined ? readGatewayState(home) : state;
  const list = record && Array.isArray(record.served_profiles) ? record.served_profiles : [];
  const out = [];
  for (const entry of list) {
    const raw = typeof entry === "string" ? entry : entry && typeof entry === "object" ? entry.profile_id || entry.profile || entry.name : "";
    const name = pickGatewayProfile(raw);
    if (!name || !PROFILE_ID_RE.test(name) || out.includes(name)) continue;
    out.push(name);
  }
  return out;
}

/** The listener base the live gateway wrote about itself, or "" when it has not written one. */
export function listenerBase({ home = hermesHome(), state } = {}) {
  const record = state === undefined ? readGatewayState(home) : state;
  return normaliseBase(record && record.platforms && record.platforms.api_server && record.platforms.api_server.listener_base);
}

/**
 * The directory one profile's own store lives in. `default` is the Hermes home itself; a named profile
 * is `profiles/<name>` under it (`lib/hermes-maintenance.js` reads session stores the same way).
 *
 * An illegal name is refused as `profile_unknown` rather than joined onto a path: this helper is what
 * keeps a hand-edited field from pointing a key read at a file outside the profiles directory.
 */
export function gatewayProfileDir(profile, home = hermesHome()) {
  const name = pickGatewayProfile(profile) || DEFAULT_GATEWAY_PROFILE;
  if (name !== DEFAULT_GATEWAY_PROFILE && !PROFILE_ID_RE.test(name)) {
    throw refusal(404, "profile_unknown", `gateway profile "${name}" is not a profile id, so no served profile can answer it`);
  }
  return name === DEFAULT_GATEWAY_PROFILE ? String(home || "") : path.join(String(home || ""), "profiles", name);
}

/** WHERE one profile's key lives. A reference only; the value is read by `readKeyRef` at use time. */
export function keyRefFor(profile, home = hermesHome()) {
  return { file: path.join(gatewayProfileDir(profile, home), ".env"), name: GATEWAY_KEY_NAME };
}

/**
 * The key value, read at the moment a request is sent. Null when the file is absent, unreadable or
 * carries no `API_SERVER_KEY` - never a made-up or inherited one. Quotes around the value are stripped
 * the same way `apiConfig()`'s `.env` read strips them.
 */
export function readKeyRef(keyRef) {
  const file = keyRef && typeof keyRef === "object" ? keyRef.file : null;
  const name = (keyRef && keyRef.name) || GATEWAY_KEY_NAME;
  if (!file) return null;
  try {
    if (!existsSync(file)) return null;
    const m = new RegExp(`^\\s*${name}\\s*=\\s*(.+?)\\s*$`, "m").exec(readFileSync(file, "utf8"));
    if (!m) return null;
    return m[1].trim().replace(/^["']|["']$/g, "") || null;
  } catch {
    return null;
  }
}

/**
 * THE DOOR ONE JOB'S REQUESTS GO TO, from the gateway record that job carries and the panel's own API answer.
 *
 * A job stores `{profile, base}` - the name and the base that ACCEPTED it - and never a key. `url` is that base, or
 * the panel's own listener for a job written before this record existed (a restored card, a bare test). `key` is
 * read AT USE TIME: the default profile takes the panel's own key (the same value `apiConfig()` resolved), while a
 * named profile takes ITS OWN `API_SERVER_KEY` from its `.env`, because Hermes fails a named profile closed - the
 * owner's key is not a substitute there, and sending it would be a 401 dressed as a working door.
 *
 * This is why every per-run request asks here rather than reading `this.api` directly (queue row 1027): a run
 * posted at `/p/<name>` and then polled at the listener base answers 404, and a 404 on a live run is exactly what
 * lets the reaper settle it as a gateway restart.
 */
export function jobDoor(gateway, api = {}) {
  const profile = pickGatewayProfile(gateway && gateway.profile) || DEFAULT_GATEWAY_PROFILE;
  // The base a request goes to, in the order the facts are good: the run's own recorded base (what accepted it),
  // the panel's configured listener, and only then the base the LIVE gateway published about itself - a config
  // with no apiServer.url is answered by the gateway that is running rather than by a port guessed here.
  const base =
    normaliseBase(gateway && gateway.base) ||
    normaliseBase(api.url) ||
    listenerBase() ||
    FALLBACK_LISTENER;
  const key = profile === DEFAULT_GATEWAY_PROFILE ? api.key || null : readKeyRef(keyRefFor(profile)) || null;
  return { profile, url: base, key };
}

/**
 * THE PANEL'S OWN DOOR (queue row 1029): a request with no run behind it - a settings read, the model catalogue,
 * the restart proof, a spawn's pre-flight. It takes the same resolver every run's door takes, with no profile
 * name, so the answer is the listener's own base and the panel's key: the same two facts, from one place.
 *
 * A panel-wide surface that asked `api.url` directly would be the one door left building its URL from the
 * default base alone, which is what the default-base gate fails on.
 */
export function panelDoor(api = {}) {
  return jobDoor(null, api);
}

/**
 * Resolve one assistant's `gatewayProfile` into `{profile, base, keyRef}`.
 *
 * `listener` is the base a door already talks to (`jobs.api.url` in this build); when it is not
 * passed, the live gateway's own `listener_base` is used, and the Hermes default port is the last
 * resort (`apiConfig()` falls back to it too). `state` is for tests and for a caller that already read
 * the record; omitted means read `gateway_state.json` now.
 *
 * `default` is served by the listener itself, so it is never looked up in `served_profiles`. That is
 * Hermes' own rule, not an exception invented here: a standalone gateway publishes an EMPTY
 * `served_profiles` and still serves its own profile at the base (`gateway/host_attach.py`
 * `_served_from_identity`), and this install's record lists `default` explicitly. Every OTHER name
 * must appear in the published list or it is refused - the list is the only name source.
 *
 * `requireKey` is the one caller-shaped difference, and the Test button is the only caller that passes
 * false. A run must never be posted at a profile with no key (Hermes fails it closed), so the refusal
 * stays the default. A TEST has to be able to address the profile anyway: the whole point of the press is
 * to report what the gateway answers, and for a served profile with no key that answer IS 401. Refusing
 * before asking would hide the answer the reader pressed for.
 */
export function resolveGatewayProfile(name, { home = hermesHome(), listener = null, state, requireKey = true } = {}) {
  const profile = pickGatewayProfile(name) || DEFAULT_GATEWAY_PROFILE;
  const record = state === undefined ? readGatewayState(home) : state;
  const served = servedProfiles({ home, state: record });
  if (profile !== DEFAULT_GATEWAY_PROFILE && !served.includes(profile)) {
    const names = served.length ? ` (served: ${served.join(", ")})` : " (the gateway publishes no served_profiles)";
    throw refusal(404, "profile_unknown", `gateway profile "${profile}" is not served by the gateway${names}`);
  }
  // The base is built only from `default` or a name the served set proved, so no unserved string ever
  // reaches the URL. `keyRefFor` refuses an illegal name as well, before any path is joined.
  const keyRef = keyRefFor(profile, home);
  // THE KEY IS REQUIRED FOR A NAMED PROFILE ONLY. Hermes fails a named profile closed: no `API_SERVER_KEY` in that
  // profile's own .env means 401 for every authenticated route, never the owner's key. The DEFAULT profile is served
  // by the listener with the PANEL's own key (`apiConfig()`: config, the environment, or the install's .env), and a
  // panel that has none has its own refusal on the probe and the POST - that is not a profile refusing, and reporting
  // it here would turn an install with a config-file key into a refused run.
  if (requireKey && profile !== DEFAULT_GATEWAY_PROFILE && !readKeyRef(keyRef)) {
    throw refusal(401, "key", `gateway profile "${profile}" has no ${GATEWAY_KEY_NAME} at ${keyRef.file}`);
  }
  const base = normaliseBase(listener) || listenerBase({ home, state: record }) || FALLBACK_LISTENER;
  return {
    profile,
    base: profile === DEFAULT_GATEWAY_PROFILE ? base : `${base}/p/${profile}`,
    keyRef,
  };
}
