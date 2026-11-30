// lib/watchdog.js - the landing time box: fifteen minutes, then the mechanical repair is named.
//
// A landing is a COMMAND, not an investigation. Measured on this board: a mechanical landing pushed at minute 4
// and merged at minute 21, while two runs that failed were still re-verifying at minute 55. The row that produced
// the branch already ran its gate, so a landing has nothing left to learn after fifteen minutes - a landing still
// running at that point is not thinking, it is stuck, and the reader should not have to notice it at minute 59.
//
// WHAT THIS MODULE OWNS
//
//   1. Which runs are LANDING runs. The panel's own merge control starts one with lib/merge-prompt.js, whose first
//      line is `MERGING into <BASE>` and whose label is `MERGING into <BASE>` (server.js's merge route). A run that
//      carries an explicit landing command (`land:one`, `land:pr`, `npm run land`, `tools/land-one.mjs`) is one
//      too. A generic worker brief is NOT: every worker brief carries a LANDING paragraph, and a feature that
//      legitimately spends forty minutes before its push must not be flagged at minute 15.
//
//   2. What PUSHED means, from the run's own record: a tool call that ran `git push`, `gh pr create`, or one of
//      the landing commands and completed without an error. A mention of the word push in prose is not evidence;
//      only a call the run made is, and a call that failed is not. jobs.js records the attempt when the call starts
//      and sets `pushedAt` when it completes cleanly, so the answer survives the tool-timing cap; `toolTimings` and
//      `inflight` are read as the fallback for a card restored from the store.
//
//   3. The FLAG, once the landing is IDLE past its box: `{ state, minutes, boxMinutes, gate, idle, startedAt,
//      repair }`, which jobs.js carries on the card summary as `landingBox` and the page draws as a chip. The
//      repair is NAMED on the card, because an alarm that only says "late" makes the reader diagnose what this
//      panel already knows.
//
// TWO THINGS THE FIRST VERSION GOT WRONG, both found on a healthy landing that was flagged:
//
//   A. A TOOL CALL IN FLIGHT IS NOT AN IDLE LANDING. `lib/jobs.js` records every start in `inflight` and clears it
//      on the completion; while one is out, the run is inside a call - a gate, a build, the push itself - and the
//      box has nothing to say. The card's silence there is the call's, not the landing's. `hasToolInFlight` reads
//      that record, and `landingBoxOf` answers null while it is true.
//
//   B. THE BOX IS THE GATE THE BRIEF DECLARES. A brief that orders the full suite or the changed set before the
//      push is landing in a longer shape than a mechanical one, and fifteen minutes flags a healthy run. A
//      mechanical landing (`land:one`, `land:pr`, the panel's merge prompt) runs no tests and keeps fifteen; a
//      brief that names `npm run test:full` / `npm run test:changed` as a gate it will RUN gets forty-five. The
//      gate is read from a positive command, never from a mention: the merge prompt names both commands in its
//      FORBIDDEN and refusal paragraphs, and must stay a fifteen-minute landing.
//
// WHAT IT DELIBERATELY DOES NOT DO. It never cancels, stops, steers or re-issues anything. The per-run knobs that
// would let the panel kill a run are a gateway patch this board cannot assume, so the kill stays the manager's:
// cancel the run, then re-issue the landing mechanically with `land:one`. The flag is the whole deliverable, and a
// watchdog that acted on its own would be a second landing trying to land the same branch.
//
// IT IS NOT THE QUIET WATCHDOG. lib/jobs.js `stuckOf` and the assistant's own supervise() answer "is this stream
// silent"; this answers "is this landing still un-pushed". A run can be talking steadily, running a verify script
// for the fifth time, and be exactly the run this box exists for.
//
// AND IT IS NOT THE LOCAL-ONLY CASE. A tree whose brief says merge LOCALLY and do not push has nothing to push, so
// the box does not apply: a flag there would tell the reader to re-issue a landing the brief forbids. The
// exemption is read from the prompt's own words (`remote: none`, `LOCALLY ... do not push`, the local-only
// LANDING paragraph), never assumed from a project setting.

import { isLiveJobStatus } from "./live-status.js";

/** The box: a landing that declares no gate and has not pushed by this minute is flagged. */
export const LANDING_BOX_MINUTES = 15;

/**
 * The box for a landing whose brief declares a gate it will RUN (the full suite or the changed set): the gate is
 * minutes of work before the first landing command, so the mechanical fifteen would flag a healthy run.
 */
export const LANDING_GATE_MINUTES = 45;

/**
 * The named mechanical repair, printed on the flag and on the card. It names the ONE command that does the landing
 * mechanically (tools/land-one.mjs, `npm run land:one`) so the reader does not have to compose a second brief.
 */
export const LANDING_REPAIR =
  "cancel this run and re-issue it mechanically with land:one - one command fetches, bumps above main, pushes the branch and its tag in one push, opens one PR and lands it, and runs no tests";

/** The panel's own merge prompt and the label its card carries (lib/merge-prompt.js, server.js's merge route). */
const MERGE_PROMPT = /^MERGING into /m;
const MERGE_LABEL = /^MERGING into /;

/** An explicit landing command in the brief: the run was told to land with one of these. */
const LANDING_COMMAND = new RegExp(
  [
    "(?<![A-Za-z0-9])(?:land:one|land:pr)(?![A-Za-z0-9])",
    "\\bnpm\\s+run\\s+land(?::(?:one|pr))?\\b",
    "\\bnode\\s+tools/land-(?:one|pr)?\\.mjs\\b",
  ].join("|"),
  "i",
);

/**
 * The brief's own landing instruction, in the words the repo writes: "land it", "land this branch", "merge it",
 * "push it and open a pull request". A bare "merge" in passing ("merge the two lists") is not enough, and neither
 * is the word "PR" on its own: every worker brief carries a LANDING paragraph, and accusing a feature that is
 * legitimately still building at minute 15 would teach everyone to ignore this chip.
 */
const LANDING_PHRASE =
  /\bland (?:it|this|the (?:branch|work|change|row|pr))\b|\bmerge (?:it|this|the (?:branch|change|work))\b/i;
const PUSH_AND_PR =
  /\b(?:git\s+)?push\b[\s\S]{0,160}\b(?:pull request|PR)\b|\b(?:pull request|PR)\b[\s\S]{0,160}\b(?:git\s+)?push\b/i;

/**
 * A brief that says the landing is LOCAL: nothing is pushed, so the box would be accusing the run of failing to do
 * the one thing the brief forbids. Each phrase is one the repo's own briefs write (lib/branch-policy.js's
 * `LOCALLY ... do not push` paragraphs, lib/merge-prompt.js's `remote: none`, the local-only stage paragraph).
 */
const LOCAL_ONLY_BRIEFS = [
  /\bremote:\s*none\b/i,
  /\bthis repo is local only\b/i,
  /\bLOCALLY\b[\s\S]{0,200}\bdo not push\b/i,
  /\bdo not push\b[\s\S]{0,200}\bLOCALLY\b/i,
  /\bthis stage's artifact is not a pull request\b/i,
  /\blocal-only\b[\s\S]{0,120}\bdo not push\b/i,
];

/**
 * The gate a brief DECLARES IT WILL RUN: the full suite or the changed set. Both are positive command forms - `npm
 * run test:full` / `npm run test:changed` - or a run verb naming the suite, so the words a brief uses to FORBID the
 * gate ("FORBIDDEN during the landing ... test:changed", "never run it from a landing", "tests: not run in this
 * landing ... test:changed") are not read as a declaration. A brief that declares no gate is a mechanical one.
 */
const GATE_FULL = [
  /\bnpm\s+run\s+test:(?:full|all)\b/i,
  /\b(?:run|runs|running|rerun|re-run)\b[^\n]{0,48}\bfull\s+(?:test\s+)?suite\b/i,
];
const GATE_CHANGED = [
  /\bnpm\s+run\s+test:changed\b/i,
  /\b(?:run|runs|running|rerun|re-run)\b[^\n]{0,48}\btest:changed\b/i,
];
/** A line that forbids the gate is not a line that declares it, however the command is spelled. */
const GATE_REFUSED = /\b(?:do not|don't|never|must not|forbidden|refuses?)\b/i;

/**
 * Which gate this brief declares, or null for a mechanical landing. The full suite wins over the changed set: a brief
 * that names both runs the longer one. Read line by line, so one forbidding paragraph cannot hide the positive gate
 * another line declares.
 */
export function declaredGate(prompt) {
  const text = String(prompt || "");
  if (!text) return null;
  let full = false;
  let changed = false;
  for (const line of text.split(/\n/)) {
    const clause = line.trim();
    if (!clause) continue;
    // "Do not run the full suite here" names the gate and forbids it; a landing that is told not to run it is a
    // mechanical landing, so the line declares nothing.
    if (GATE_REFUSED.test(clause)) continue;
    if (GATE_FULL.some((pattern) => pattern.test(clause))) full = true;
    if (GATE_CHANGED.some((pattern) => pattern.test(clause))) changed = true;
  }
  if (full) return "test:full";
  if (changed) return "test:changed";
  return null;
}

/**
 * Is a tool call out right now? `lib/jobs.js` writes every start into `inflight` and clears it on the completion, so
 * this is the panel's own record of a call still running. A landing inside one is not idle and is not flagged: the
 * gate, the build or the push itself is what the card's silence is.
 */
export function hasToolInFlight(job) {
  if (!job || !isLiveJobStatus(job.status)) return false;
  return Array.isArray(job.inflight) && job.inflight.length > 0;
}

/**
 * A command that pushes (or lands, which pushes): the only evidence that a landing got past its push. `land:one`
 * and `land:pr` are counted only as an invoked command, never as a bare word, so a run that writes the repair
 * sentence into a file or greps for it is not read as having pushed.
 */
const PUSH_CALL = new RegExp(
  [
    "(?:^|[\\s;&|(])git\\s+(?:-[Cc]\\s+\\S+\\s+)?push\\b",
    "(?:^|[\\s;&|(])gh\\s+pr\\s+create\\b",
    "\\bnpm\\s+run\\s+land(?::(?:one|pr))?\\b",
    "\\bnode\\s+tools/land-(?:one|pr)?\\.mjs\\b",
  ].join("|"),
  "i",
);

/** True when this prompt is a landing: the panel's merge prompt, its label, or an explicit landing command. */
export function isLandingPrompt(prompt, label = "") {
  const text = String(prompt || "");
  if (MERGE_PROMPT.test(text) || MERGE_LABEL.test(String(label || ""))) return true;
  if (LANDING_COMMAND.test(text) || LANDING_PHRASE.test(text)) return true;
  return PUSH_AND_PR.test(text);
}

/** True when the brief itself says this landing is local and pushes nothing. */
export function isLocalOnlyBrief(prompt) {
  const text = String(prompt || "");
  return LOCAL_ONLY_BRIEFS.some((pattern) => pattern.test(text));
}

/** True when one tool call's own text is a push (or a landing command, which pushes). */
export function isPushCall(call) {
  const text = String(call || "");
  if (!text) return false;
  return PUSH_CALL.test(text);
}

/**
 * Has this run pushed? `pushedAt` is the durable answer jobs.js writes when such a call COMPLETES without an error;
 * the two call lists are the fallback for a card restored from the store (or a test's fixture), so the flag cannot
 * outlive the evidence it was judged against.
 */
export function hasPushed(job) {
  if (!job) return false;
  if (job.pushedAt) return true;
  const calls = [];
  for (const entry of Array.isArray(job.toolTimings) ? job.toolTimings : []) {
    // A call that errored is not a push: a landing whose `git push` was refused has not pushed.
    if (entry && entry.call && entry.error !== true) calls.push(entry.call);
  }
  for (const entry of Array.isArray(job.inflight) ? job.inflight : []) {
    if (entry && entry.call) calls.push(entry.call);
  }
  return calls.some(isPushCall);
}

/** Whole minutes since the run started, or null when the record carries no usable clock. */
export function minutesSinceStart(job, now = Date.now()) {
  const started = Date.parse(String(job?.startedAt || ""));
  if (!Number.isFinite(started)) return null;
  return Math.floor((Number(now) - started) / 60_000);
}

/**
 * The landing box for one job: null when the box does not apply, else the flag the card draws.
 *
 *   { state: "landing-unpushed", minutes, boxMinutes, gate, idle: true, startedAt, repair }
 *
 * A `waiting` job (the gateway's 429 hold) and a settled one are not judged: neither is a landing running out its
 * box. `starting` is judged, because a cut that takes fifteen minutes is the same defect as a landing that does.
 *
 * A landing with a tool call in flight is not judged either: the call is the gate or the push itself, and the chip
 * is for a genuinely IDLE landing (hasToolInFlight). The box is the gate the brief declares: 45 minutes when it
 * names the full suite or the changed set it will run, 15 for a mechanical landing that runs no tests.
 */
export function landingBoxOf(job, now = Date.now()) {
  if (!job) return null;
  if (!isLiveJobStatus(job.status) || String(job.status) === "waiting") return null;
  if (!isLandingPrompt(job.prompt, job.label)) return null;
  if (isLocalOnlyBrief(job.prompt)) return null;
  if (hasToolInFlight(job)) return null;
  const minutes = minutesSinceStart(job, now);
  const gate = declaredGate(job.prompt);
  const boxMinutes = gate ? LANDING_GATE_MINUTES : LANDING_BOX_MINUTES;
  if (minutes === null || minutes < boxMinutes) return null;
  if (hasPushed(job)) return null;
  return {
    state: "landing-unpushed",
    minutes,
    boxMinutes,
    gate,
    idle: true,
    startedAt: job.startedAt || null,
    repair: LANDING_REPAIR,
  };
}
