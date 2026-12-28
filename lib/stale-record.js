// WHAT COUNTS AS A LIVE RECORD, and the one bound that was missing (board stall, 2026-12-26).
//
// MEASURED. A run sat on a terminal call from 02:18:14Z to 18:02:18Z, fifteen hours forty-four minutes, and on the
// assistant thread the same shape lasts for ever: `assistantLive()` answered true for any record whose status read
// `running`, the cadence driver read that answer as "a turn is in progress" and wrote `now` into its own clock on
// every five second pass, so the standing look could never come due. One record that never settled therefore
// silenced the only clock that reads the other threads' queues. The same answer refuses a new turn at the door and
// refuses a queued wake, so nothing else could move either.
//
// THE RULE. A status is a CLAIM, not a fact. A record is live for the purpose of holding a clock only while it has
// said something inside `staleBoundMs()`. Past that bound it is a corpse that still carries the word `running`, and
// the cadence, the daily clock and the wake admission must treat it as one.
//
// WHY THE BOUND IS THE ASSISTANT'S OWN QUIET WINDOW TIMES FOUR, FLOORED AT THIRTY MINUTES: the assistant
// turn watchdog (`lib/assistant.js` `supervise()`) stops a stalled turn at four quiet windows, so the watchdog always
// gets the first chance to end the turn properly, with a stop and a wake. This bound is the belt behind that
// braces - for a record the watchdog cannot see (a thread id it no longer knows, a stop that never reached the
// gateway, a panel that died before the settle) and for the cadence, which must resume even when the stop cannot
// land.
//
// WHAT IS NEVER STALE: a turn parked on a question or an approval. That silence is a wait a person can answer, and
// calling it stale would open a second turn under a card the reader is about to press. The stranded sweep owns
// those, and it asks the gateway before it decides anything.
//
// AND A TURN THAT HAS NOT SPOKEN YET IS NOT A SILENT RUN (row KEY-741984, 2026-12-27). The bound above judges how long
// a run has been SILENT, and silence is measured from the last thing a run said: the newest stream event, else the
// newest console line. `startedAt` is not that measurement - it is when the turn began - and reading it as one turned
// a turn that had not written its first line into a corpse: the cadence driver stopped restarting its clock behind a
// live turn and called the assistant due twenty minutes in, which is the second turn behind a running one the bound
// exists to prevent (test/assistant-director.test.js, "a live turn is the clock"). So the two facts are kept apart:
// `staleLiveRecord` is the bound, unchanged, and `silentLiveTurn` is the bound narrowed to a record that has actually
// spoken. `silentLiveTurn` is what the assistant's readers ask; the raw bound stays for a caller that has only a
// clock and no console. Every real card writes its first line the moment its run starts (lib/jobs.js:5869, the
// `init` line), so a card with no line at all is a run that has not started writing, not a run that stopped.

/** The floor, in ms: a record silent for thirty minutes is not holding anything open. */
export const STALE_RECORD_FLOOR_MS = 30 * 60_000;

/** Never below a minute, whatever a caller passes: a sub-minute bound would age a run between two tool calls. */
const STALE_RECORD_MIN_MS = 60_000;

/**
 * The bound for one assistant, in ms: four of its own quiet windows, floored at thirty minutes. `quietSeconds` is
 * the number the watchdog already uses, so a reader who widens the quiet window widens this by the same factor and
 * the watchdog keeps first refusal.
 */
export function staleBoundMs(quietSeconds = null) {
  const own = Number(quietSeconds) > 0 ? Number(quietSeconds) * 1000 * 4 : 0;
  return Math.max(STALE_RECORD_FLOOR_MS, own);
}

/**
 * How long this record has said nothing, in ms: the last event the panel heard on its stream, else the newest
 * console line, else when it started. Null when the card carries none of the three - nothing to judge, and a
 * record that cannot be judged is never called stale.
 *
 * `lastActiveAt` is deliberately NOT read: it is the session row's last-used stamp copied onto every record of a
 * thread (lib/jobs.js `summary()`), so it reads days old on a turn one minute old (measured: 15,442 minutes on
 * `panel-assistant-3` across sixteen turns). That field is why the board LOOKS stalled; it is not the run's clock.
 */
export function recordQuietMs(j, now = Date.now()) {
  if (!j) return null;
  const heard = Number(j.lastEventAt);
  if (Number.isFinite(heard) && heard > 0) return Math.max(0, now - heard);
  const lines = Array.isArray(j.lines) ? j.lines : [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const at = Number(lines[i]?.at);
    if (Number.isFinite(at) && at > 0) return Math.max(0, now - at);
  }
  const started = Date.parse(j.startedAt || "");
  return Number.isFinite(started) && started > 0 ? Math.max(0, now - started) : null;
}

/**
 * Is this record a live status that has gone quiet past the bound? True means: do not let it hold a clock.
 *
 * `boundMs` is optional; without it the thirty minute floor is used, so a caller that has no settings still gets
 * the rule rather than an exemption.
 */
export function staleLiveRecord(j, now = Date.now(), boundMs = STALE_RECORD_FLOOR_MS) {
  if (!j) return false;
  // A wait a person can answer is never stale (see the header). `question`/`approval` are the same two fields
  // `isLive()` and `awaitsPerson()` read, so the three readers agree on what a park is.
  if (j.question || j.approval) return false;
  const status = String(j.status || "").toLowerCase();
  const live = status === "running" || status === "starting" || status === "waiting" || status === "waiting_for_approval" || status === "queued";
  if (!live) return false;
  const quiet = recordQuietMs(j, now);
  if (quiet === null) return false;
  const bound = Math.max(STALE_RECORD_MIN_MS, Number(boundMs) > 0 ? Number(boundMs) : STALE_RECORD_FLOOR_MS);
  return quiet >= bound;
}

/**
 * Has this record said anything at all: a stream event with a time on it, or a console line with a time on it? Those
 * are the two clocks the record keeps about its own speech, and the only two that can date a SILENCE. `startedAt` is
 * when the turn began, not when it last spoke, and `lastActiveAt` is the session row's stamp (see `recordQuietMs`).
 *
 * A record with neither has not written its first line: the run it names has not started saying anything, so there is
 * no silence here to measure and nothing for a bound to judge.
 */
export function recordHasSpoken(j) {
  if (!j) return false;
  const heard = Number(j.lastEventAt);
  if (Number.isFinite(heard) && heard > 0) return true;
  const lines = Array.isArray(j.lines) ? j.lines : [];
  return lines.some((l) => Number.isFinite(Number(l?.at)) && Number(l.at) > 0);
}

/**
 * THE BOUND, NARROWED TO A TURN THAT HAS SPOKEN (row KEY-741984). A live record past the bound is a corpse only when
 * the record carries the silence - the last event or the last line is itself older than the bound. A record that has
 * never carried one is a turn that has not written its first line yet, and the answer for it is "no": the cadence
 * must keep restarting behind it and the watchdog must not stop it, because a turn in flight is not a stall until it
 * has been quiet, and quiet is a thing it has to have been.
 *
 * This is the reader the assistant's own questions use (`assistantLive`, `staleTurnsOf`). The turn watchdog
 * (`lib/assistant.js` `supervise()`) deliberately does NOT ask it: it is the only reader that STOPS a turn, and a card
 * whose run was never accepted has spoken nothing for this predicate to judge, so narrowing the watchdog too would
 * leave that card holding its thread and the door with nothing able to end it. The test named after the belt
 * ("the watchdog's start clock stops a card whose run never spoke", test/assistant-stale-record.test.js) is what
 * fails when a later sweep narrows it. The raw `staleLiveRecord` above is left exactly as it was, so the fifteen hour
 * stall shape - a run that spoke at 02:18:14Z and said nothing for fifteen hours - is still a corpse by the same
 * bound and the same number.
 */
export function silentLiveTurn(j, now = Date.now(), boundMs = STALE_RECORD_FLOOR_MS) {
  // A CALL IN FLIGHT PAST ITS OWN ALLOWANCE IS SILENCE (queue row 1569). Everything above dates a silence by the
  // last thing the run SAID, and a busy gateway says things while a tool works: a `hermes.status` frame, a steer
  // ack, a usage snapshot. Each of those pushes the clock forward, so a turn hung on a tool that never returned
  // read as "it just spoke" for as long as the gateway kept talking, and the cadence behind it never came due.
  // The call's own flight time cannot be reset by any of those: it starts when the call starts and ends only at
  // its result. That is the clock this line reads first.
  if (callOverdueMs(j, now, boundMs) > 0) return true;
  if (!recordHasSpoken(j)) return false;
  return staleLiveRecord(j, now, boundMs);
}

// ---- THE CALL IN FLIGHT (queue row 1569, board stall 2026-12-28) ------------------------------------------
//
// MEASURED. Watch run 8c5dbb1d called the terminal tool at 08:19:40Z and got no result until 13:01:08Z. The
// journal's stop at 13:01:07 says 4h 41m; the panel's own loop-lag sampler says the process ran no CPU for
// 16,820,665 ms across that window (lib/loop-lag.js, labelled `system-sleep`), so nothing read the card at all
// until the loop came back - and the first pass after it stopped the turn with the right number, which is how
// this rule's absence stayed hidden: the quiet window was never wrong, it was never asked.
//
// THE FACT WAS ALREADY ON THE RECORD. `jobs.noteToolStart` (lib/jobs.js:6097-6113) pushes every call onto
// `j.inflight` with the tool, its one-line preview and the millisecond it started, and `noteToolDone` splices it
// off at its result. `jobs.reapExempt` (lib/jobs.js:8688-8692) already reads it - "a tool is in flight is a
// BUILD ... bounded by the run's own budget" - but that reader is the REAPER, and the reaper skips every
// assistant thread by design (lib/jobs.js:1196). So the one job class with no second opinion is the one class
// whose watchdog reads only the last console line. This module is where the watchdog's clock is defined, so the
// rule lives here and both readers now ask the same question.

/** The oldest call this card is waiting on: the one that never returned, not the newest one stacked behind it. */
function oldestCall(j) {
  const list = Array.isArray(j?.inflight) ? j.inflight : [];
  let oldest = null;
  for (const c of list) {
    const at = Number(c?.at);
    if (!Number.isFinite(at) || at <= 0) continue;
    if (!oldest || at < oldest.at) {
      oldest = { tool: String(c.tool || "tool"), call: String(c.call || ""), at, id: c.id || null };
    }
  }
  return oldest;
}

/** The commands a declared timeout can be read off. Any other tool has no command text to parse. */
const COMMAND_TOOLS = new Set(["terminal", "bash", "shell", "sh", "run", "exec", "command"]);

/** A declared bound is clipped here: a call may hold the board for an hour, never more (see `callAllowanceMs`). */
export const CALL_BOUND_CEILING_MS = 60 * 60_000;

const UNIT_MS = { "": 1000, s: 1000, m: 60_000, h: 60 * 60_000, d: 24 * 60 * 60_000 };

/**
 * The bound a tool call declares for ITSELF, in ms, or null when it declares none.
 *
 * Only the two shapes where the bound covers the WHOLE command are read, because a bound that covers part of a
 * command is worse than none: a `curl -m 8 && npm run build` would otherwise say "eight seconds" and a
 * twenty minute build would be killed for it.
 *   * GNU `timeout` at the front: `timeout 120 npm run test:full`, `timeout -s KILL 5m ...`
 *   * a plain `curl` at the front with its own `-m` / `--max-time`
 * Anything else - a powershell call, a chain, a build - declares nothing here and gets the quiet window.
 */
export function callBoundMs(call, tool = "") {
  const text = String(call || "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const name = String(tool || "").toLowerCase();
  if (name && !COMMAND_TOOLS.has(name)) return null;
  // A CHAIN DECLARES NOTHING. A bound wraps one command, and in `curl -m 8 ... && npm run build` it is the curl's:
  // reading it as the command's would kill a twenty minute build for an eight second timeout. Refusing every chain
  // costs an agent nothing (it falls back to the window) and cannot invent a bound that is not there.
  if (/&&|\|\||;|\|/.test(text)) return null;
  const clip = (ms) => (Number.isFinite(ms) && ms > 0 ? Math.min(ms, CALL_BOUND_CEILING_MS) : null);
  const wrapped = /^(?:timeout|gtimeout)\s+(?:-{1,2}[A-Za-z-]+\s+(?:[A-Za-z0-9_]+)?\s*)*(\d+(?:\.\d+)?)([smhd]?)\b/.exec(text);
  if (wrapped) return clip(Number(wrapped[1]) * UNIT_MS[wrapped[2].toLowerCase()]);
  if (/^curl(?:\.exe)?\s/.test(text)) {
    const own = /(?:^|\s)(?:-m|--max-time)[\s=]+(\d+(?:\.\d+)?)\b/.exec(text);
    if (own) return clip(Number(own[1]) * 1000);
  }
  return null;
}

/**
 * The tool call this record is waiting on, or null. Shape: `{tool, call, at, boundMs}`.
 *
 * THE CALL MUST STILL BE THE RECORD'S LAST WORD. A line the model wrote after it - an answer, another call, a
 * result - means the call is over and its `inflight` entry is a leftover from a stream that missed the
 * completion (`noteToolStart` keeps the last eight for exactly that reason). Only a `dim` frame may follow a call
 * that is still running, because a gateway status frame is the one thing said while a tool works - and reading
 * those as speech is the hole this rule closes.
 */
export function callInFlight(j) {
  if (!j) return null;
  // A wait a person can answer, or a park on an unserved profile, is not work: same exemptions as `staleLiveRecord`.
  if (j.question || j.approval || j.profileHold) return null;
  const status = String(j.status || "").toLowerCase();
  if (!(status === "running" || status === "starting" || status === "waiting" || status === "queued")) return null;
  const oldest = oldestCall(j);
  if (!oldest) return null;
  const lines = Array.isArray(j.lines) ? j.lines : [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const at = Number(lines[i]?.at);
    if (!Number.isFinite(at) || at < oldest.at) break; // not after the call: nothing to judge
    const kind = String(lines[i]?.kind || "");
    if (kind === "dim" || kind === "tool") continue; // a status frame, or a parallel sibling in the same batch
    return null;
  }
  return { ...oldest, boundMs: callBoundMs(oldest.call, oldest.tool) };
}

/**
 * How long this call may be in flight before its silence is a stall.
 *
 *   unbounded   the stale bound: four quiet windows, FLOORED AT THIRTY MINUTES (`STALE_RECORD_FLOOR_MS`). The
 *               floor is not decoration: the turn watchdog's own four windows are 16 minutes at the default
 *               quietSeconds of 240, and a full suite on this project runs 18 to 19 - a call judged at 16 would be
 *               killed while it was working, which is the worse bug. Thirty is the number `staleBoundMs` already
 *               uses for the belt, so the stop and the cadence behind it read one number.
 *   bounded     its own declared bound plus one stall window of grace: `timeout 1800 npm ...` gets an hour, because
 *               a command that promised thirty minutes and took thirty one is a slow build, not a hang.
 *
 * THE TRADEOFF. A call that declares no bound and legitimately runs past the window is still stopped - that is the
 * false positive this rule allows, and it is why the parser reads `timeout` and a bare `curl` only: an agent that
 * needs longer says so in the command, and `npm run test:full` at eighteen minutes sits well inside thirty.
 */
export function callAllowanceMs(call, quietMs = STALE_RECORD_FLOOR_MS) {
  const said = Number(quietMs) > 0 ? Number(quietMs) : 0;
  const floor = Math.max(STALE_RECORD_FLOOR_MS, said);
  const bound = Number(call?.boundMs);
  if (Number.isFinite(bound) && bound > 0) return bound + floor;
  return floor;
}

/**
 * The call's flight time in ms once it is PAST its allowance, else 0. The number is the flight, not the excess,
 * because the number a reader needs is "it has been in there 45 minutes", and `silentLiveTurn` only asks whether
 * this is zero.
 */
export function callOverdueMs(j, now = Date.now(), quietMs = STALE_RECORD_FLOOR_MS) {
  const call = callInFlight(j);
  if (!call) return 0;
  const flight = Math.max(0, Number(now) - call.at);
  const allowance = callAllowanceMs(call, quietMs);
  return flight > allowance ? flight : 0;
}
