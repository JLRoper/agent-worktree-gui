// WHO THE GATEWAY IS NOW, when a run it owed this panel has disappeared.
//
// A run lives in ONE gateway process's memory. When that process is replaced, its runs are gone and the panel is
// left holding a card for a run nobody has. The card must say so, and it must say WHAT proves the restart: a boot
// id, or a pid with the moment it started and how long it has been up. Without that number the sentence is the
// panel's guess ("the gateway restarted") about a fact the gateway itself can state.
//
// Two sources, both the gateway's own word and never an inference:
//
//   1. THE ANSWER TO THE STATUS READ. A gateway build that knows it was replaced can put its identity on the
//      404 (or on any run answer): `boot_id`, `booted_at`, `uptime_seconds`, `pid`. This is the freshest thing the
//      panel will ever see, because it arrives with the very answer that proved the run gone.
//   2. THE GATEWAY'S STATE FILE. `gateway_state.json` (lib/hermes-runtime.js `gatewayIdentity`) is the record a
//      live gateway writes about itself: pid, the process-start fingerprint Hermes uses as a PID-reuse guard, and
//      its state. The panel already reads it to prove a restart for the restart action and the boot sweep; this is
//      the same evidence, worded for a card.
//
// It is deliberately NOT a probe of its own: no request, no port, no side effect. Every caller already holds a
// fresh answer or can read the file, and a third source would be a third opinion.
//
// `gatewayStartMs` lives here because this is the only module that formats a start time, and lib/jobs.js
// `runPredatesGateway` - the comparison that asks whether a card's run predates the current process - uses the
// same conversion. One rule, one place: Windows records centiseconds since the epoch, Linux records clock ticks
// since boot (not a clock), and a number in no epoch band is honestly "unknown".

// The gateway's process-start fingerprint as a wall clock in milliseconds, or null when it is not one. Hermes
// uses the number as a PID-reuse guard, not as a clock, so the bands are what say whether it can be read as one:
// Windows centiseconds (179307913161 -> 2026-10-27T05:32:11Z), milliseconds, seconds. Anything else - a Linux
// boot-tick count - lands in no epoch band and is therefore "unknown" rather than invented.
export function gatewayStartMs(identity = null) {
  const n = Number(identity?.startTime);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n > 1e12 ? n : n > 1e11 ? n * 10 : n > 1e9 ? n * 1000 : null;
  if (ms === null) return null;
  const year = new Date(ms).getUTCFullYear();
  return year >= 2000 && year <= 2200 ? ms : null;
}

const firstString = (...vals) => {
  for (const v of vals) {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return null;
};

const firstNumber = (...vals) => {
  for (const v of vals) {
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
};

// How long the gateway has been up, in the register the diagnostics use (`41s`, `2m06s`, `1h04m`) so a card's
// reason line and errors.log read as the same measurement.
export function uptimeText(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n < 0) return null;
  const s = Math.round(n);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${String(s - m * 60).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  return `${h}h${String(m - h * 60).padStart(2, "0")}m`;
}

// The identity a gateway build can put on an answer body. Nested under `gateway` is accepted because that is
// where a prefix would put it; anything the body does not carry stays null rather than being filled in here.
export function bootOfBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const src = body.gateway && typeof body.gateway === "object" && !Array.isArray(body.gateway) ? { ...body, ...body.gateway } : body;
  const bootId = firstString(src.boot_id, src.bootId, src.gateway_boot_id, src.gatewayBootId);
  const bootedAt = firstString(src.booted_at, src.bootedAt, src.boot_time, src.started_at, src.startedAt, src.start_time);
  const uptimeSeconds = firstNumber(src.uptime_seconds, src.uptimeSeconds, src.uptime_s, src.uptime);
  const pid = firstNumber(src.pid, src.gateway_pid, src.gatewayPid);
  if (bootId === null && bootedAt === null && uptimeSeconds === null && pid === null) return null;
  return { bootId, bootedAt, uptimeSeconds, pid, source: "the gateway's answer" };
}

// The identity the gateway's own state file records about the process running now.
export function bootOfIdentity(identity = null, { now = Date.now() } = {}) {
  if (!identity || typeof identity !== "object") return null;
  const pid = firstNumber(identity.pid);
  const startedMs = gatewayStartMs(identity);
  const bootedAt = startedMs === null ? null : new Date(startedMs).toISOString();
  const uptimeSeconds = startedMs === null ? null : Math.max(0, Math.round((now - startedMs) / 1000));
  if (pid === null && bootedAt === null) return null;
  return { bootId: null, bootedAt, uptimeSeconds, pid, source: "the gateway's own state file" };
}

// The proof, in the order the panel can trust it: the answer that proved the run gone (freshest, and the only
// source a test or a remote gateway has), then the state file of the gateway running now.
export function restartProof({ body = null, identity = null, now = Date.now(), reason = null } = {}) {
  const fromAnswer = bootOfBody(body);
  const fromFile = bootOfIdentity(identity, { now });
  const boot = fromAnswer || fromFile;
  if (!boot) return null;
  return { ...boot, at: now, reason: reason || null };
}

// One clause for a sentence: `boot 4f1c9a2b, up 12s` or `pid 40212, since 09:03:06, up 41s`. Nothing here is
// invented: a part with no measurement is left out, and a proof with no part at all is null (the caller then
// says what it does know instead of quoting a number nobody gave it).
export function proofText(proof) {
  if (!proof || typeof proof !== "object") return null;
  const parts = [];
  if (proof.bootId) parts.push(`boot ${String(proof.bootId).slice(0, 40)}`);
  if (proof.pid !== null && proof.pid !== undefined) parts.push(`pid ${proof.pid}`);
  if (proof.bootedAt) {
    const at = Date.parse(String(proof.bootedAt));
    if (Number.isFinite(at)) parts.push(`since ${new Date(at).toLocaleTimeString()}`);
  }
  const up = proof.uptimeSeconds !== null && proof.uptimeSeconds !== undefined ? uptimeText(proof.uptimeSeconds) : null;
  if (up) parts.push(`up ${up}`);
  if (!parts.length) return null;
  return parts.join(", ");
}

// The sentence fragment a card carries: `the gateway answering now is boot 4f1c9a2b, up 12s`. A null proof is
// null, so a caller can say "there is no boot to quote" rather than printing an empty bracket.
export function proofClause(proof, { subject = "the gateway answering now is" } = {}) {
  const text = proofText(proof);
  return text ? `${subject} ${text}` : null;
}
