// A REMOTE THAT RESETS THE HANDSHAKE STOPS BEING DIALED FOR A FEW PASSES.
//
// WHY. Ten projects on this host answer every fetch with `kex_exchange_identification: read: Connection reset by
// peer` (the row's 06:21 boot: fleet-kafka, java-ruleset, oauth2-multi, python-ruleset, n8n-pipelines,
// ai-pipeline-factory, pictureviewer, sales-territory-poc and two more). Each one is a full ssh handshake against
// an endpoint filter that takes seconds to start, and every pass paid it again: the fetch pass spent its whole
// budget on remotes that had already said no, and the reader's log filled with the same line every ten minutes.
//
// lib/remote-backoff.js HOLDS A HOST (a Bitbucket host, after two consecutive host-class failures, on a time
// clock). That is a different question. This book is per REMOTE, keyed by project path, and its clock is the FETCH
// PASS: a remote whose fetch answers a reset or a kex failure is skipped for the next N passes (N doubles on the
// next failure, capped), and the count and reason are named on /api/build so a reader asking "why is this repo
// stale" reads the answer in the panel instead of grepping stdout.
//
// It is skipped, not forgotten: after the window expires ONE attempt goes through (the probe). An answer clears the
// entry, a second failure restarts the window wider. That is the same shape as the host hold, on the axis that
// matters here: a boot retries everything once, and the ten remotes that cannot answer cost one pass each, not one
// per repo per pass.
//
// WHAT IS A RESET SHAPE, and what is not: `kex_exchange_identification`, `Connection reset by peer` (the plain ssh
// wording, which the host classifier's ECONNRESET token does not match), `ssh_exchange_identification`, a broken
// pipe, and a connection the remote closed. A 404, an auth refusal, a repository that was renamed and a missing
// token are per-repo or per-config answers: they repeat too, but they are not a handshake being cut, and holding
// them here would hide a mistake the reader can fix.

import { logger } from "./log.js";

export const RESET_SHAPES =
  /kex_exchange_identification|ssh_exchange_identification|connection reset|econnreset|broken pipe|connection closed by remote host|connection aborted/i;

export function isResetShape(text) {
  return RESET_SHAPES.test(String(text || ""));
}

export const DEFAULT_BACKOFF_PASSES = 6;
export const MAX_BACKOFF_PASSES = 24;

function backoffPassesFrom(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_BACKOFF_PASSES;
}

let now = () => Date.now();
let log = (line) => logger.info(line);
let basePasses = DEFAULT_BACKOFF_PASSES;
let maxPasses = MAX_BACKOFF_PASSES;
let pass = 0;
const table = new Map(); // project path -> { remote, failures, reason, window, skipUntilPass, skipped, lastFailedAt, returnedAt }

export function configure({ clock = null, sink = null, backoffPasses = null, maxBackoffPasses = null } = {}) {
  if (clock) now = clock;
  if (sink) log = sink;
  if (backoffPasses != null) basePasses = backoffPassesFrom(backoffPasses);
  if (maxBackoffPasses != null) maxPasses = Math.max(1, Math.floor(Number(maxBackoffPasses) || MAX_BACKOFF_PASSES));
}

export function reset() {
  table.clear();
  pass = 0;
}

// A fetch pass starts. Every held remote is judged against this number, so the window is counted in passes rather
// than wall time: a panel that restarts twice in a minute still only probes a dead remote once per pass.
export function openPass() {
  pass += 1;
  return pass;
}

export const currentPass = () => pass;

// false, or the hold: { untilPass, left, failures, reason, skipped }.
export function heldFor(projectPath, atPass = pass) {
  const entry = projectPath ? table.get(String(projectPath)) : null;
  if (!entry || !entry.skipUntilPass) return false;
  if (atPass >= entry.skipUntilPass) return false;
  return {
    untilPass: entry.skipUntilPass,
    left: entry.skipUntilPass - atPass,
    failures: entry.failures,
    reason: entry.reason || "",
    skipped: entry.skipped || 0,
  };
}

// One pass skipped this remote. Counted, and said once per pass in the log at `debug` level's ordinary volume: the
// per-remote failure line was the noise, so the skip is one line per pass that names the count instead.
export function skipped(projectPath) {
  const entry = projectPath ? table.get(String(projectPath)) : null;
  if (!entry) return 0;
  entry.skipped = (entry.skipped || 0) + 1;
  return entry.skipped;
}

// A fetch that answered a reset or a kex failure. Holds the remote for the current window, or widens it.
export function failed(projectPath, { remote = "", reason = "", atPass = pass } = {}) {
  const key = String(projectPath || "");
  if (!key) return null;
  const entry = table.get(key) || { remote: String(remote || ""), failures: 0, reason: "", window: 0, skipUntilPass: 0, skipped: 0, lastFailedAt: null };
  entry.failures += 1;
  if (remote) entry.remote = String(remote);
  entry.reason = String(reason || entry.reason || "the remote did not answer");
  entry.lastFailedAt = new Date(now()).toISOString();
  // The first failure holds for N passes, the next for 2N, then 4N, capped. The window is counted from the pass the
  // failure was seen in and the failing pass does not spend one of them: the NEXT N passes are the ones skipped, and
  // pass `atPass + window + 1` is the probe.
  const spent = entry.window || basePasses;
  entry.window = entry.failures === 1 ? basePasses : Math.min(maxPasses, Math.max(basePasses, spent * 2));
  entry.skipUntilPass = atPass + entry.window + 1;
  entry.skipped = 0;
  table.set(key, entry);
  return { ...entry };
}

// The remote answered: it leaves the book, and says so once if it had been held.
export function answered(projectPath) {
  const key = String(projectPath || "");
  const entry = table.get(key);
  if (!entry) return false;
  table.delete(key);
  if (entry.failures) log(`fetch remote ${entry.remote || key} answered again after ${entry.failures} failure(s)`);
  return true;
}

export function failuresFor(projectPath) {
  return table.get(String(projectPath || ""))?.failures || 0;
}

// What /api/build presents: the pass, the window rule, and one row per remote the book is holding (or has recently
// held). Small on purpose: ten remotes, four fields each, and nothing per healthy project.
export function snapshot() {
  const held = [];
  for (const [project, entry] of table) {
    if (!entry.failures) continue;
    const hold = heldFor(project);
    held.push({
      project,
      remote: entry.remote || null,
      failures: entry.failures,
      reason: entry.reason || null,
      windowPasses: entry.window,
      skipUntilPass: entry.skipUntilPass,
      skippedPasses: entry.skipped || 0,
      held: Boolean(hold),
      passesLeft: hold ? hold.left : 0,
      lastFailedAt: entry.lastFailedAt,
    });
  }
  held.sort((a, b) => b.failures - a.failures || String(a.project).localeCompare(String(b.project)));
  return { pass, backoffPasses: basePasses, maxBackoffPasses: maxPasses, held };
}
