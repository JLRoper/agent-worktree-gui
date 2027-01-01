// turns.js - the turn's own face: the list a card pages through, the head and its chips, the two ways a turn is
// drawn shut, and the two display switches that change what a turn shows. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js held 22,000 lines and a third of the board's work landed in it, so one file
// was one lane. This is step 4 of the order of work in docs/reports/module-map-2026-11-07.html ("turns.js out of
// app.js. It carries the origin chips, which is the code the reader keeps asking about, so it is worth isolating"),
// moved line for line: not one body was rewritten and not one call site was touched.
//
// WHAT IS HERE
//
//   the list a card pages     conversations() groups the turns of one thread and orders them by the clock;
//   through                   turnOrder is that order, with the counter as the tiebreaker for one millisecond,
//                             and turnSeqOf is the number a turn is drawn under. The page itself, its offset and
//                             the arrows that move it, is public/core/turn-fold.js.
//   the fold book's names     turnKey, turnIsOpen and toggleTurn: the three names this renderer has always used,
//                             answered by public/core/turn-fold.js, which the assistant's own card reads too, so a
//                             turn cannot be open in one file's answer and shut in the other's.
//   the head's chips          turnSource, the one derivation every chip on a head comes from, and originHtml the
//                             head draws it with; watchdogPromptText and messagePromptText drop an opener, and
//                             sessionReplacedHtml says a turn had to move to a new gateway session, and
//                             gatewayProfileChipHtml names the profile that served it (or the one that refused it).
//   the head and its          turnHead, the inline prompt it carries (inlinePrompt, displayPrompt and the
//   shut form                 attachment paragraph it strips), turnAttachmentsHtml, and the ONE way a turn is
//                             drawn shut: the peek (turnPeekLine, firstSentence, peekHtml, refreshTurnPeek) -
//                             head plus one clamped line, whether or not the turn was ever opened.
//   the display               the thinking switch (THINK_KEY, thinkDefault, thinkMode, thinkingOn, thinkingAuto,
//   switch                    THINK_AUTO, setThinkMode, setThinking, cycleThinking): one press walks off, folded and
//                             auto, a per-session answer over a global default, read while a card renders, and it
//                             does nothing but write localStorage and ask the one thread it changed to repaint.
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   state                     NEVER read bare. Conversations and turnSeqOf read `jobs`; turnKey, turnIsOpen and
//                             toggleTurn hand the object to the fold book; turnHead reads `pinnedTurns`; turnPeekLine
//                             reads `jobLines`; the turn-view latch reads `turnView` and `turnViewFrame`. Every one of
//                             those goes through turnState() below, which answers the page's own state when app.js has
//                             declared it and this module's hold when it has not.
//   esc                       every chip and every head this file builds.
//   CSS.escape                toggleTurn's console lookup and refreshTurnPeek's peek lookup.
//   setScroll                 toggleTurn puts a turn it just opened at its newest line.
//   turnLive, turnStateText   whether the head says running, and whether the peek shows the call in flight.
//   turnTokensTitle           the words for the head's one token figure, on its hover: the context the turn added,
//                             then the input, output and summed throughput it replaced (app.js owns the figure and
//                             the arithmetic; this file only asks what they are).
//   wtTurnFold                the fold book (public/core/turn-fold.js).
//   renderConversation        the two switches repaint the one card they changed, and the press hands it that card.
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level
// `function` here is a window property and a top-level `let` is a binding every other script reads by bare name.
// This file DECLARES ONLY: the consts here are literals and regexes, nothing reads an app.js binding while it
// loads, and neither switch is called until a card renders. public/app.js re-exports these names on
// window.WMApp.turns.

// ---- the page's state, read through one door ---------------------------------------------------
// public/app.js DECLARES `state` and public/index.html loads this file BEFORE it, so every read of `state` in this
// file can land before that declaration has run - and on a page served while the panel restarts, app.js can fail to
// load at all, where it never runs. That read threw `Uncaught ReferenceError: state is not defined` from the reader's
// wheel listener below (client.log 2026-12-31T00:41:42.696Z, turns.js:864). So the name is read HERE and nowhere
// else: the page's own state when it exists, and a hold of this module's own when it does not.
//
// The hold carries the initial values app.js's literal gives the fields this file reads, so a card drawn on a page
// with no app.js takes the same branches an empty board does rather than a different one. On the normal path the
// accessor answers the page's own object, so every write below still lands on `state` itself.
let turnStateHold = null;
function turnState() {
  if (typeof state !== "undefined" && state && typeof state === "object") return state;
  if (!turnStateHold) {
    turnStateHold = {
      jobs: new Map(),
      pinnedTurns: new Set(),
      jobLines: new Map(),
      codeBoxOpen: new Set(),
      // The two books turnIsOpen hands to the fold book (public/core/turn-fold.js reads state.turnOpen and
      // state.turnPage out of whatever object it is given), so that call cannot throw either.
      turnOpen: new Map(),
      turnPage: new Map(),
      turnView: { on: false, thread: null, turnId: "", at: 0 },
      turnViewFrame: 0,
    };
  }
  return turnStateHold;
}
// ---- end the page's state, read through one door ------------------------------------------------

// ---- conversations ------------------------------------------------------------
// Every turn of one thread is a separate CLI process, but they are one conversation: group
// them so the card reads top to bottom and the reply box continues the same session.
// The order a thread's turns are drawn in: by the clock, with the counter as the tiebreaker for one millisecond.
// The collapse tiers name the newest turn through this same order, so "the turn drawn open" cannot drift from
// the one the card paints.
const turnOrder = (a, b) =>
  (Date.parse(a.startedAt || "") || 0) - (Date.parse(b.startedAt || "") || 0) || (a.turn || 0) - (b.turn || 0);

// Memoize grouped/sorted conversations against the live jobs Map and the fields grouping, sorting, or archiving read.
// Kept inside this block so tests slicing from `turnOrder` to `turnSeqOf` receive the helpers together.
let convMemo = null;
function sameConvJobs(jobs, snap) {
  if (!snap || jobs.size !== snap.refs.length) return false;
  let i = 0;
  for (const j of jobs.values()) {
    if (
      j !== snap.refs[i] ||
      j.id !== snap.ids[i] ||
      (j.thread || j.id) !== snap.threads[i] ||
      (j.startedAt || "") !== snap.started[i] ||
      (j.turn || 0) !== snap.turns[i] ||
      (j.archivedAt || "") !== snap.archived[i]
    ) {
      return false;
    }
    i += 1;
  }
  return true;
}

function allConversations() {
  const jobs = turnState().jobs;
  if (convMemo && convMemo.jobs === jobs && sameConvJobs(jobs, convMemo.snap)) {
    return convMemo.all;
  }
  const refs = [];
  const ids = [];
  const threads = [];
  const started = [];
  const turnNums = [];
  const archived = [];
  const startedMs = new Map();
  const groups = new Map();
  for (const j of jobs.values()) {
    const key = j.thread || j.id;
    const rawStarted = j.startedAt || "";
    const turnNum = j.turn || 0;
    refs.push(j);
    ids.push(j.id);
    threads.push(key);
    started.push(rawStarted);
    turnNums.push(turnNum);
    archived.push(j.archivedAt || "");
    startedMs.set(j, Date.parse(rawStarted) || 0);
    const arr = groups.get(key) || [];
    arr.push(j);
    groups.set(key, arr);
  }
  const cmp = (a, b) => (startedMs.get(a) - startedMs.get(b)) || (a.turn || 0) - (b.turn || 0);
  const out = [];
  for (const [thread, turns] of groups) {
    // By the clock, not by `turn`. That counter is `siblings.length + 1` over the jobs KEEP_JOBS still holds, so
    // trimming old turns moves it BACKWARDS: the turn that resumed an interrupted thread got 7 while the dead turn
    // it replaced was still 8, and the card drew "turn 7 · running" ABOVE "turn 8 · interrupted" — running on top
    // of interrupted, which is exactly what a reader reads as a contradiction (measured live on 7473). The clock
    // only moves forward, so it orders the list; the counter is the tiebreaker for one millisecond.
    turns.sort(cmp);
    out.push({ thread, turns, first: turns[0], latest: turns[turns.length - 1] });
  }
  out.sort((a, b) => String(b.latest.startedAt).localeCompare(String(a.latest.startedAt)));
  convMemo = {
    jobs,
    snap: { refs, ids, threads, started, turns: turnNums, archived },
    all: out,
    filtered: null,
    showArch: false,
    agentArchivedFn: null,
  };
  return out;
}

// Every conversation this page treats as an AGENT, which is every thread the store has not archived. An archived card
// (queue row 1620: a released card whose last turn ended more than `archiveUnattachedDays` ago) is a RECORD THAT IS
// KEPT, not a card on the board: it is out of every count, badge and list until the reader presses the Unattached
// card's "show archived" control, and that is a fact of this browser (state.showArchived, public/app.js). The store
// wrote the stamp and the page only reads it, so a row's agents and the unattached card cannot disagree about one.
// `allConversations` is the same grouping with nothing dropped, for the list that has to count what is hidden.
function conversations() {
  const all = allConversations();
  // A script that runs before app.js has executed has neither predicate yet (a classic page is one scope, and app.js
  // declares both): nothing is filtered on that page, which is the behaviour every build before this one had.
  if (typeof showArchivedAgents !== "function" || typeof agentArchived !== "function") return all;
  const showArch = Boolean(showArchivedAgents());
  if (
    convMemo &&
    convMemo.all === all &&
    convMemo.filtered &&
    convMemo.showArch === showArch &&
    convMemo.agentArchivedFn === agentArchived
  ) {
    return convMemo.filtered;
  }
  const filtered = showArch ? all : all.filter((c) => !agentArchived(c.latest));
  if (convMemo && convMemo.all === all) {
    convMemo.showArch = showArch;
    convMemo.agentArchivedFn = agentArchived;
    convMemo.filtered = filtered;
  }
  return filtered;
}

// The number a turn is drawn under (see `turnHead`): its place in the thread by the clock. The one-second clock tick
// rewrites a running head's text in place, so it has to agree with the render or the label jumps a second later.
function turnSeqOf(j) {
  const turns = [...turnState().jobs.values()].filter((x) => (x.thread || x.id) === (j.thread || j.id));
  turns.sort(turnOrder);
  const i = turns.findIndex((x) => x.id === j.id);
  return i < 0 ? j.turn || "?" : i + 1;
}

// The fold book and the pager's arithmetic live in ONE place — public/core/turn-fold.js — because the assistant's
// own card reads and writes the same state (assistant.js), and two files spelling three books is how a turn ended up
// unfolded on a page that was not showing it. These two names are the ones this renderer has always used, so every
// call site below still reads the same; the answers behind them are the module's.
function turnKey(turn, copy = "") {
  return wtTurnFold.key(turn.id, copy);
}

// A turn is open when the reader opened it; otherwise only the newest turn is, and only when HE sent it: the panel's
// automated turns (a watchdog, a wake, a spawn, a message, a row refresh, a held reply, a clarify) arrive folded with
// their one-line peek and open on his click. `turnSource` is the page's one derivation of which is which, and the
// fold book asks it by name (public/core/turn-fold.js `ownTurn`), so this wrapper carries the conversation's newest
// turn and no rule of its own. The pinned copy of a turn keeps its own open state (`pin:<id>`), so unfolding it never
// unfolds the original in the page - and a pinned turn starts folded.
function turnIsOpen(conv, turn, copy = "") {
  return wtTurnFold.isOpen(turnState(), turn, conv.latest.id, copy);
}

function toggleTurn(key) {
  // The pinned duplicate toggles under its own key, so it opens and closes independently of the turn
  // it was cloned from.
  const page = turnState();
  const turn = page.jobs.get(wtTurnFold.idOf(key));
  if (!turn) return;
  const conv = conversations().find((c) => c.thread === (turn.thread || turn.id));
  if (!conv) return;
  const copy = wtTurnFold.isPinCopy(key) ? wtTurnFold.PIN : "";
  const open = wtTurnFold.toggle(page, turn, conv.latest.id, copy);
  renderConversation(conv.thread);
  // A turn that was just opened should show its newest lines, not its first line.
  if (open) {
    const pre = document.querySelector(`pre[data-out="${CSS.escape(turn.id)}${copy}"]`);
    if (pre) setScroll(pre, pre.scrollHeight);
  }
}

// ---- turn origin ---------------------------------------------------------------------------
// `inline` puts the turn's request on the head line itself — the folded form is two rows: the head with
// the request, then one line saying what the turn is doing (or, once done, what it concluded).
// A turn the reader did not start: it answers a delivery, and the head should say which. One child names itself;
// several are listed in the tooltip, in the same order the collect prompt numbered them.
//
// THE ONE DERIVATION OF A TURN'S SOURCE. Every chip on a turn head comes from the turn's own `origin` record and
// from nothing else, so a turn can never wear two chips and a turn with no origin wears none. The prompt text
// decides neither the chip nor whether the head drops an opener.
//
// The kinds the store writes, and the word each one draws:
//   watchdog            the panel's sentry announced a run: "watchdog", in the dark box.
//   assistant-wake      the assistant woke itself. lib/assistant/wakes.js starts the reason with the source in
//                       square brackets ([cadence], [queuesweep], [watch], [question], [watchdog]), so that bracket
//                       is the source: "cadence", "sweep", "watch", "question", "watchdog". A bracket this page does
//                       not know reads "assistant", which is true, rather than a guessed word.
//   assistant-message   another assistant's message started the turn: the sender's own name (Director, Assistant #2).
//   assistant-to        another assistant's TO line delivered a turn here: the SEAT that sent it, "assistant #2" for
//                       assistant-2 (queue row 1171). The body is the sender's own words and keeps its opener.
//   assistant-reply     by "reader" is a turn the reader typed, and it is left bare; by the assistant reads "assistant".
//   assistant-spawn     the assistant cut a tree and started the turn: "assistant", with the tree in the tooltip.
//   row-refresh         the refresh press on a worktree row: "assistant", with what it found in the tooltip.
//   subagent-delivery   a subagent's result started the turn: "from subagent #N".
//   continue-press      the not-running pill (or the "probe all stopped" sweep) sent the panel's own canned sentence:
//                       "continue". No person typed it, so the turn arrives collapsed and this chip says why.
//   retry-press         the Retry on a settled turn's foot or on the spawn card: "retry".
//   panel-press         a preset this page has not been taught a word for: "panel". A record is never absence.
// Anything else, and any turn with no origin at all, draws nothing: an absent record is not evidence for a word.
const WATCHDOG_PROMPT_PREFIX = "Watchdog: ";
const WATCHDOG_TITLE = "the panel's watchdog: a turn the sentry started when it found a run worth reporting";
// The bracket lib/assistant/wakes.js writes in front of a wake's reason, and the short word each one draws.
const WAKE_TAG = /^\[([a-z0-9_-]+)\]/i;
const WAKE_SOURCE_WORDS = new Map([
  ["cadence", "cadence"],
  ["queuesweep", "sweep"],
  ["watch", "watch"],
  ["question", "question"],
  ["watchdog", "watchdog"],
]);
// The prompt the head shows, minus the sentry's own opener: the chip already carries it, and repeating it costs
// the reader the first words of the request in a head that is one line long. Only a turn whose ORIGIN is the
// watchdog loses the opener, so a reader's request that happens to begin with the same words keeps them.
function watchdogPromptText(text, turn = null) {
  const s = String(text || "");
  const source = turnSource(turn);
  if (!source || source.word !== "watchdog") return s;
  return s.startsWith(WATCHDOG_PROMPT_PREFIX) ? s.slice(WATCHDOG_PROMPT_PREFIX.length) : s;
}
// A turn another assistant's message started. The store writes its line as "message from <name>: <request>", so
// the head would spend its one line naming the sender; the chip carries the sender's own name instead, in the same
// purple box every assistant attribution wears, and the opener is dropped the way the watchdog's is. The tooltip
// names the sender and the thread the message was written on, so a head in the All view can be traced back to it.
const MESSAGE_PROMPT_OPENER = "message from ";
function messageOrigin(turn) {
  const o = turn && turn.origin;
  return o && o.kind === "assistant-message" ? o : null;
}
// The sender's own name; an origin recorded before the name was stored falls back to its id, never to "the assistant".
function messageSenderName(o) {
  return String(o.name || o.from || "another assistant");
}
// The prompt the head shows, minus the sender's opener: the chip already carries the name, and the request is what
// the head's one line is for. Only a turn whose origin says a message started it is stripped, so a reader's own
// request that happens to begin with the same words keeps them.
function messagePromptText(text, turn) {
  const s = String(text || "");
  const o = messageOrigin(turn);
  if (!o) return s;
  const named = `${MESSAGE_PROMPT_OPENER}${messageSenderName(o)}: `;
  if (s.startsWith(named)) return s.slice(named.length);
  const m = /^message from [^:\n]+: /.exec(s);
  return m ? s.slice(m[0].length) : s;
}
// THE PREAMBLE IS RETIRED IN THE RENDERER (queue row 1204). The head already names the sending seat with its chip,
// so a body that opens "From Assistant #3, ..." says who twice. One leading preamble is removed for a turn whose
// origin is an assistant seat, and ONLY one: the regex is anchored, so a mid-body mention or a quoted copy keeps
// every word, and a turn the reader typed is never touched (no seat origin, no strip). The stored prompt and the
// transcript keep the full words; this is what the page DRAWS.
const ASSISTANT_SEAT_KINDS = new Set(["assistant-message", "assistant-to"]);
const ASSISTANT_SEAT_PREAMBLE = /^\s*From Assistant #?\d+\s*[,:]\s*/i;
function assistantSeatPromptText(text, turn = null) {
  const s = String(text || "");
  const o = turn && turn.origin;
  if (!o || !ASSISTANT_SEAT_KINDS.has(String(o.kind || ""))) return s;
  return s.replace(ASSISTANT_SEAT_PREAMBLE, "");
}
// WHAT THE HEAD SHOULD SAY about where this turn came from, or null when it should say nothing. This is the only
// reader of `turn.origin` that draws a chip; the record's kinds and the word each draws are listed at the top of
// this section, and an unrecognised kind is treated as no record at all rather than guessed at.
// THE SEAT THAT SENT IT (queue row 1171). A TO line from another assistant starts a turn here, and the sender's own
// words open the body, so the head needs one short word for WHO: the seat number, built from the recorded id
// ("assistant-2" -> "assistant #2"), which is the reader's own spelling of it. An id in any other shape falls back to
// the name the sender wrote under, then to the id - never to a guessed number, and never to "the assistant".
function senderSeatWord(o) {
  const id = String(o.from || o.id || "").trim();
  const seat = /^assistant[-_ ]?(\d+)$/i.exec(id);
  return seat ? `assistant #${seat[1]}` : String(o.name || id || "assistant");
}
function turnSource(turn) {
  const o = turn && turn.origin;
  if (!o || !o.kind) return null;
  const autonomy = o.autonomy ? ` · autonomy: ${o.autonomy}` : "";
  if (o.kind === "watchdog") {
    return { word: "watchdog", dark: true, title: `${WATCHDOG_TITLE}${o.reason ? `: ${o.reason}` : ""}${autonomy}` };
  }
  if (o.kind === "assistant-wake") {
    const tag = WAKE_TAG.exec(String(o.reason || "").trim());
    const word = (tag && WAKE_SOURCE_WORDS.get(tag[1].toLowerCase())) || "assistant";
    return { word, dark: word === "watchdog", title: String(o.reason || "the assistant woke itself") + autonomy };
  }
  if (o.kind === "assistant-message") {
    const name = messageSenderName(o);
    const id = String(o.id || o.from || "");
    const thread = String(o.thread || turn.thread || "");
    const title = `started by a message from ${name}${id && id !== name ? ` (${id})` : ""}${thread ? ` on thread ${thread}` : ""}`;
    return { word: name, title };
  }
  if (o.kind === "assistant-to") {
    // The sender's own words are the body, so the chip is the only place the head says who delivered this: the seat
    // ("assistant #2"), with the name it writes under and the thread it sent from in the tooltip. Nothing is stripped
    // from the request - see `senderSeatWord` above.
    const word = senderSeatWord(o);
    const name = String(o.name || "").trim();
    const thread = String(o.thread || "").trim();
    const named = name && name !== word ? ` (${name})` : "";
    const title = `delivered by a TO line from ${word}${named}${thread ? ` on thread ${thread}` : ""} - the request below is that message's own words`;
    return { word, title };
  }
  if (o.kind === "assistant-reply") {
    // A turn the reader typed is bare: the reader knows it was his, and a chip on it would only be noise.
    if (o.by === "reader") return null;
    return { word: "assistant", title: `written by the assistant${autonomy}` };
  }
  if (o.kind === "assistant-spawn") {
    const where = o.project ? `a worktree cut in ${o.project}` : "a directory that already existed";
    // A SPAWN IN name that had to be resolved to a real tree: the panel says which one it picked here, because
    // a chip that only says "the assistant started this" hides the one fact that was in doubt.
    const fit = o.resolvedPath ? `; ${o.resolvedFrom} had been renamed, resolved to ${o.resolvedPath} (${o.resolvedHow || "matched"})` : "";
    return { word: "assistant", title: `${where}${fit}${autonomy}` };
  }
  if (o.kind === "row-refresh") {
    const what = Array.isArray(o.evidence) && o.evidence.length ? o.evidence.join(" · ") : "nothing that moved";
    const title = `started by the refresh press on this worktree's row to double-check the TODO, the description and the merge state; what it found: ${what}`;
    return { word: "assistant", title };
  }
  if (o.kind === "continue-press" || o.kind === "retry-press" || o.kind === "panel-press") {
    // A PRESS IS NOT A TYPIST (queue row 1816). The panel sent the words and a person pressed a button, so the turn is
    // not the reader's own: it arrives collapsed and this chip is how the head says so - the chip in front of the
    // composer names what started it. `via` is the control that pressed, when the caller named one.
    const word = o.kind === "continue-press" ? "continue" : o.kind === "retry-press" ? "retry" : "panel";
    const via = String(o.via || "").trim();
    const title = `the ${via || word} press started this turn with the panel's own words - no person typed it, so it arrives collapsed and moves nothing`;
    return { word, title };
  }
  if (o.kind !== "subagent-delivery") return null;
  const subs = Array.isArray(o.subagents) ? o.subagents : [];
  const one = subs.length === 1 ? subs[0] : null;
  const list = subs.map((s) => `#${s.index} ${s.title || "(untitled)"}`).join("\n");
  const text = one ? `from subagent #${one.index} · ${one.title || "untitled"}` : `from ${subs.length} subagents`;
  const title = subs.length
    ? `this turn was started by the delivery of:\n${list}`
    : "this turn was started by a subagent delivery";
  return { word: text, title };
}
// One chip, in the box the head has always used. The dark variant is the watchdog's alone: the panel reporting a run
// is not a reply in the conversation, and the colour says so before the word is read.
function sourceChipHtml(source) {
  if (!source) return "";
  const kind = source.kind ? ` data-origin-kind="${esc(source.kind)}"` : "";
  return ` <span class="turn-origin${source.dark ? " is-watchdog" : ""} mono"${kind} title="${esc(source.title)}">${esc(source.word)}</span>`;
}
// The head's chip: exactly one, from turnSource, or nothing at all.
function originHtml(turn) {
  const source = turnSource(turn);
  // The kind rides the markup as a hook, so a proof (and a future sheet) can select a chip by what it IS and not by
  // the words it happens to draw. It changes nothing about the word or the box.
  return source ? sourceChipHtml({ ...source, kind: String((turn && turn.origin && turn.origin.kind) || "") }) : "";
}
// ---- end turn origin -----------------------------------------------------------------------

// ---- session replaced ------------------------------------------------------------------------
// A turn the panel had to move into a NEW gateway session, because the session its thread was on had been lost: the
// gateway admitted the previous run and never executed it, so continuing that id would have queued for ever. The head
// says so — the answer under this turn is a cold start, not a continuation of the conversation above it, and a reader
// comparing the two needs to know which it is. Absent on every ordinary turn, warm retries included.
function sessionReplacedHtml(turn) {
  const r = turn && turn.sessionReplaced;
  if (!r) return "";
  const from = String(r.from || "");
  const to = String(r.to || "");
  if (!from || !to) return "";
  const why = String(r.why || "");
  const title = `the gateway lost session ${from}${why ? ` (${why})` : ""} — this turn starts ${to} in the same tree`;
  return ` <span class="turn-origin mono" data-session-replaced="${esc(from)}" title="${esc(title)}">\u21ba new session</span>`;
}
// ---- end session replaced --------------------------------------------------------------------

// ---- the gateway profile ----------------------------------------------------------------------
// WHICH PROFILE SERVED THIS TURN (queue row 1027). A run on a second Hermes profile is otherwise indistinguishable
// from a default one: same card, same status, same tree, and its config, skills, memory and sessions are somebody
// else's. The chip names the profile and the base it was posted to, and it is drawn ONLY when there is something to
// say - a named profile, or a refusal. A chip reading "profile default" on every card would be the panel's default
// repeated as if the reader had chosen it, which is the noise the row's own budget chip refuses.
//
// A REFUSED RUN READS REFUSED BY NAME. The record carries the profile it was refused FOR, the gateway's own code and
// sentence, and the card says so in words: the run was not started, and it was NOT quietly sent to the default base.
function gatewayProfileChipHtml(turn) {
  const name = String((turn && turn.gatewayProfile) || "").trim();
  // `default` is the resolver's own name for the listener's profile (lib/gateway-profile.js), and it is what every
  // run records when the reader assigned none. It draws nothing: that is the absence the chip exists to contrast with.
  if (!name || name === "default") return "";
  const refused = turn && turn.gatewayRefused && typeof turn.gatewayRefused === "object" ? turn.gatewayRefused : null;
  if (refused) {
    const code = String(refused.code || "refused");
    const status = Number(refused.status) > 0 ? `HTTP ${Number(refused.status)} · ` : "";
    const why = String(refused.message || "").trim();
    const title = `gateway profile "${name}" was refused (${status}${code}${why ? `: ${why}` : ""}) - this run was not started, and it was NOT sent to the default profile`;
    return ` <span class="turn-origin gateway-chip is-refused mono" data-gateway-profile="${esc(name)}" data-gateway-refused="${esc(code)}" title="${esc(title)}">refused ${esc(name)}</span>`;
  }
  const base = String((turn && turn.gatewayBase) || "").trim();
  // PARKED ON AN UNSERVED PROFILE (queue row 1030): the gateway stopped serving the profile, so every request for the
  // run meets the prefix's 404 and the card is held, not ended. The chip says PARKED in the same slot the profile chip
  // already occupies, so a reader never has to read "running" and wonder why nothing moves.
  const hold = turn && turn.profileHold && typeof turn.profileHold === "object" ? turn.profileHold : null;
  if (hold && String(hold.value || "").trim() === name) {
    const at = String(hold.base || base || "").trim();
    const title = `the gateway no longer serves profile "${name}" (${String(hold.code || "profile_unknown")}) - this run is PARKED at ${at || "its own base"}, not ended, and it resumes on its own when the profile is served again`;
    return ` <span class="turn-origin gateway-chip is-held mono" data-gateway-profile="${esc(name)}" data-gateway-held="1"${at ? ` data-gateway-base="${esc(at)}"` : ""} title="${esc(title)}">parked ${esc(name)}</span>`;
  }
  const title = `this turn is served by the Hermes gateway profile "${name}"${base ? ` at ${base}` : ""} - that profile has its own config, skills, memory and sessions`;
  return ` <span class="turn-origin gateway-chip mono" data-gateway-profile="${esc(name)}"${base ? ` data-gateway-base="${esc(base)}"` : ""} title="${esc(title)}">profile ${esc(name)}</span>`;
}

// ---- the reply handle's chip (queue row 1621) ---------------------------------------------------------------
// Every console turn can be ANSWERED a few turns later without the reader copying its text by hand. The chip is the
// return arrow the Clarify history already uses for "answered in a reply", in the turn's own head: a small glyph, not a
// text button and not a label, and the LAST thing the head draws, so it appends at the right edge and moves nothing that
// is already on the line (the request beside it is the head's one flexible item and absorbs the width).
//
// Pressing it writes `@turn <jobId>:<lid>` into that turn's own reply box at the caret (public/board/conversation.js owns
// the press - the head is the click router's, and this file only draws). THE LID IS PINNED, never "the last turn": a live
// turn keeps growing, so the handle names a POSITION, and the scoped form names the turn that position belongs to - a bare
// lid is an ambiguous key that says nothing across a restart. A turn the page holds no drawn line for yet (a run that has
// not said anything) has no position to pin, so it draws no chip until its first line lands.
//
// THE GLYPH CARRIES U+FE0E (the text-presentation selector). Chromium resolves U+21A9 to the EMOJI face by default, which
// painted a bright blue rounded square in the middle of a dark monospace head - measured in this row's own gate. With the
// selector the same character draws as the thin text arrow the Clarify history means by "answered in a reply".
const REPLY_BOOKKEEPING = ["cmd", "init", "result"];
function replyPinOf(turn) {
  const lines = Array.isArray(turn && turn.lines) ? turn.lines : [];
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line || line.lid === undefined || line.lid === null || line.lid === "") continue;
    const kind = String(line.kind || "raw");
    if (kind === "think") continue;
    const skip = typeof isBookkeeping === "function" ? isBookkeeping(line) : REPLY_BOOKKEEPING.includes(kind);
    if (skip) continue;
    return { jobId: String(turn.id || ""), lid: String(line.lid) };
  }
  return null;
}

function replyTurnChipHtml(turn) {
  const pin = replyPinOf(turn);
  if (!pin || !pin.jobId) return "";
  const handle = `${pin.jobId}:${pin.lid}`;
  return `<button type="button" class="turn-reply" data-reply-turn="${esc(handle)}" title="Reply to this turn" aria-label="Reply to this turn">\u21a9\ufe0e</button>`;
}
// ---- end the reply handle's chip ---------------------------------------------------------------------------

function turnHead(turn, index, open, copy = "", inline = false) {
  // The number the reader counts down the thread. Not `turn.turn`: that counter is trimmed with the store and can
  // repeat (a restarted board showed two "turn 6" and two "turn 7" in one card), while `index` is the turn's place in
  // the clock-ordered list that the pager already counts ("turns 5–7 of 7").
  const label = `turn ${index + 1}`;
  const pinned = turnState().pinnedTurns.has(turn.id);
  const state_ = turnStateText(turn);
  // The figures' words ride the state text, not the head: hovering the numbers says what they are, while hovering
  // the rest of the head still says collapse or expand. Empty for a turn with no usage, so nothing is added there.
  const tokensTitle = turnTokensTitle(turn);
  return `<div class="turn-head mono dimmer" data-turn-head="${esc(turn.id)}" data-toggle-turn="${esc(turnKey(turn, copy))}" title="${open ? "collapse" : "expand"} this turn"><button type="button" class="btn-star${pinned ? " on" : ""}" data-star-turn="${esc(turn.id)}" title="${pinned ? "unpin this turn" : "pin this turn above the paged turns"}">${pinned ? "\u2605" : "\u2606"}</button><span class="chev">${open ? "\u25be" : "\u25b8"}</span> <span class="turn-text"${tokensTitle ? ` title="${esc(tokensTitle)}"` : ""}>${esc(label)} · ${esc(state_)}</span>${originHtml(turn)}${sessionReplacedHtml(turn)}${gatewayProfileChipHtml(turn)}${inlinePrompt(turn, inline)}${replyTurnChipHtml(turn)}</div>`;
}

function inlinePrompt(turn, inline) {
  const text = inline ? displayPrompt(turn.prompt, turn) : "";
  if (!text) return "";
  return `<span class="turn-prompt-inline" title="${esc(text)}">${esc(text)}</span>`;
}

// One turn: its head, then either the full prompt + output, or a single line carrying the request
// that turn was about. The one-line form is what makes a long conversation readable.
// `copy` marks the pinned duplicate's transcript so it cannot collide with the paged one.
// The prompt the agent was given vs the prompt the card shows. Attachment paths are appended to the
// request as a paragraph of machine text — the agent needs them, the reader has the chips for them — so
// that paragraph is stripped before the prompt is drawn.
const ATTACH_BLOCK_RE = /(?:\r?\n){1,2}Attachment: [^\n]*? — (?:read_file it|use vision_analyze on it) before answering\./g;
function displayPrompt(text, turn = null) {
  return assistantSeatPromptText(messagePromptText(watchdogPromptText(String(text || "").replace(ATTACH_BLOCK_RE, ""), turn).trim(), turn).trim(), turn).trim();
}

// What the reader attached to this turn, under its prompt: a link to the file, no x (the file is
// already part of this turn — removing it here would mean editing history the agent has seen).
function turnAttachmentsHtml(turn) {
  const list = Array.isArray(turn.attachments) ? turn.attachments : [];
  if (!list.length) return "";
  return `<div class="turn-attachments">${list
    .map(
      (a) =>
        `<button type="button" class="turn-attach mono" data-open-path="${esc(a.path)}" title="open ${esc(a.path)} in Notepad++">[${esc(a.name)}]</button>`,
    )
    .join("")}</div>`;
}

// ---- the assistant's command lines, as the tool card -----------------------------------------
// A reply ends with lines in the panel's own vocabulary, and public/core/assistant-command.js is the one reader of
// them: it answers with the same `.code-box` frame a tool's result is drawn in (public/core/console-format.js
// publishes it), with the body folded to two lines. DISPLAY ONLY - it reads the line a second time and never
// changes what the panel does with it, so a line whose title is malformed or absent draws exactly what it drew
// before this existed.
//
// The module is asked at call time, and a page without it draws the plain line: nothing here may be the reason a
// card comes back blank.
function commandCardHtml(line, key, open = turnState().codeBoxOpen) {
  const mod = globalThis.wtAssistantCommand;
  if (!mod || typeof mod.cardHtml !== "function") return "";
  return mod.cardHtml(line, { key, open });
}

// A block of text with every command line drawn as a card, in ITS own text: the Messages pane's renderer
// (public/assistant.js) is the one surface that still draws a whole reply this way. A closed turn does not - it is
// the peek, one line, and never a block.
// ---- end the assistant's command lines -------------------------------------------------------

// The answer a turn ended on: the first sentence of what the agent said AFTER its last tool call. Not the
// console, not the tool output, not the thinking — the line a reader would have kept.
function firstSentence(text) {
  const s = String(text || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const m = /^(.{12,}?[.!?])(\s|$)/.exec(s);
  const out = m ? m[1] : s;
  return out.length > 220 ? `${out.slice(0, 217)}…` : out;
}

function turnPeekLine(turn) {
  const lines = turnState().jobLines.get(turn.id) || turn.lines || [];
  if (!lines.length) return null;
  const running = turnLive(turn);
  if (running) {
    // What it is doing right now: the newest tool CALL, drawn exactly as the console draws it. The
    // completion line ("↳ terminal") is skipped while a call exists — swapping to it for two seconds
    // read as the peek going backwards.
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i];
      if (l && l.kind === "tool" && String(l.text || "").trim()) return { kind: "tool", text: String(l.text).trim() };
    }
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i];
      if (l && l.kind === "tool-out" && String(l.text || "").trim()) return { kind: "tool", text: String(l.text).trim() };
    }
    return null;
  }
  // Finished: the first sentence it said after its last tool call.
  let last = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    const k = lines[i] && lines[i].kind;
    if (k === "tool" || k === "tool-out") { last = i; break; }
  }
  const after = lines
    .slice(last + 1)
    .filter((l) => l && l.kind === "text" && String(l.text || "").trim())
    .map((l) => String(l.text).trim())
    .join(" ");
  const said = firstSentence(after);
  if (said) return { kind: "answer", text: said };
  // A turn that ended on a tool still has an answer somewhere: fall back to its last words.
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (l && l.kind === "text" && String(l.text || "").trim()) {
      return { kind: "answer", text: firstSentence(l.text) };
    }
  }
  return null;
}

// A closed turn is ONE line, drawn by `peekHtml` below - whether it was never opened or opened and closed again.
// It used to have a second form (a six-line `.turn-compact` block with its folded-tool footer) for a turn that had
// been showing when the reader sent the next one, and two shapes for one state is what that form was: the same
// closed turn read as a sentence or as a block depending on how it got there. The block, its footer and the fold
// book's `turnCompact` mark are gone; nothing here may grow a second closed shape again.

function peekHtml(turn) {
  const peek = turnPeekLine(turn);
  if (!peek) return `<div class="turn-peek" data-peek-turn="${esc(turn.id)}" hidden></div>`;
  // A command line the turn ended on is drawn as its card: its title is what the reader is looking for, and the
  // one-line peek would cut it at the window's width.
  const card = commandCardHtml(peek.text, `peek|${turn.id}`);
  if (card) return `<div class="turn-peek is-command" data-peek-turn="${esc(turn.id)}" title="${esc(peek.text)}">${card}</div>`;
  return `<div class="turn-peek${peek.kind === "tool" ? " is-tool" : ""}" data-peek-turn="${esc(turn.id)}" title="${esc(peek.text)}">${esc(peek.text)}</div>`;
}

// A folded turn has no console on the page, so the peek is repainted by hand as its lines arrive.
function refreshTurnPeek(turn) {
  if (!turn || !turn.id) return;
  // A line arrived for this turn: a submit's own pin (see "the new turn's page" below) keeps that turn's streaming
  // output in view. Asked here because this is the one call every recorded line makes, and it is a boolean when no
  // submit armed anything.
  followPinnedTurn(turn);
  for (const el of document.querySelectorAll(`.turn-peek[data-peek-turn="${CSS.escape(turn.id)}"]`)) {
    const peek = turnPeekLine(turn);
    el.hidden = !peek;
    el.classList.toggle("is-tool", Boolean(peek && peek.kind === "tool"));
    const text = peek ? peek.text : "";
    const card = peek ? commandCardHtml(text, `peek|${turn.id}`) : "";
    el.classList.toggle("is-command", Boolean(card));
    // The card is redrawn only when the line behind it changed: a repaint of an unchanged card would take the
    // reader's focus off the head they just pressed (the fold itself is kept in the page's own book).
    if (card) {
      if (el.dataset.cmdText !== text) {
        el.innerHTML = card;
        el.dataset.cmdText = text;
      }
    } else {
      if (el.dataset.cmdText) {
        el.innerHTML = "";
        delete el.dataset.cmdText;
      }
      if (el.textContent !== text) el.textContent = text;
    }
    el.title = text;
  }
}

// ---- thinking -----------------------------------------------------------------------------
// What the agent thought before it acted. The runs stream only carries a 500-char preview (and not at all on the
// durable path), so this is read from the store per turn. It is a per-session preference with a global default:
// thinking is 1-2 KB per block, which is the whole point on one agent and noise across forty cards.
//
// THREE POSITIONS, ONE PRESS. The brain control on a card is a cycle, and this is the model behind it:
//
//   off      reasoning is hidden: no row of the console is drawn for this card
//   folded   the rows are drawn shut - a thought's first section with the four dots, which is what the old two-state
//            switch did whenever it was on
//   auto     the rows are drawn shut, AND a thought that arrives after the press opens itself. Only the ones that
//            arrive after it: the thoughts already on the card stay folded exactly as they are, which the press
//            records through markThinkRowsSeen (public/board/console-stream.js)
//
// The answer is stored per session card under the key the two-state switch already used, so nothing on this box has
// to be migrated: "0" is off, "1" is folded (every answer stored today) and "auto" is the third position.
// thinkingOn answers TRUE for both on-states, so every caller that only asks "is reasoning shown" keeps its answer.
const THINK_KEY = "wtgui.think"; // global default, "1" when a card without its own answer should show thinking
const THINK_AUTO = "auto"; // the third position's token in the per-session key
const THINK_CYCLE = ["off", "folded", "auto"]; // the order ONE press walks, wrapping at the end
const THINK_PRESS_MS = 25; // how long a press is remembered for the second handler on the same click (cycleThinking)

function thinkDefault() {
  try {
    return localStorage.getItem(THINK_KEY) === "1";
  } catch {
    return false;
  }
}

// The card's position: its own stored answer first, the global default only where it has none.
function thinkMode(thread) {
  try {
    const own = localStorage.getItem(`wtgui.think.${thread}`);
    if (own === "0") return "off";
    if (own === "1") return "folded";
    if (own === THINK_AUTO) return "auto";
  } catch {
    /* private mode: fall through to the default */
  }
  return thinkDefault() ? "folded" : "off";
}

function thinkingOn(thread) {
  // BOTH on-states answer true: a row drawn, a thought opened on arrival, and the switch that hides it are one
  // question to every caller that only asks whether reasoning is shown.
  return thinkMode(thread) !== "off";
}

function thinkingAuto(thread) {
  return thinkMode(thread) === THINK_AUTO;
}

// Where one press takes the card, from wherever it is now: off, folded, auto, off.
function thinkNextMode(thread) {
  const now = thinkMode(thread);
  return THINK_CYCLE[(THINK_CYCLE.indexOf(now) + 1) % THINK_CYCLE.length];
}

function writeThinkMode(thread, mode) {
  const token = mode === "off" ? "0" : mode === "folded" ? "1" : THINK_AUTO;
  try {
    localStorage.setItem(`wtgui.think.${thread}`, token);
  } catch {
    /* the choice just will not persist */
  }
}

function setThinkMode(thread, mode, card = null) {
  writeThinkMode(thread, mode);
  // Entering the third position records what the card already holds: those thoughts are history and stay folded.
  // From here on only a thought that arrives opens itself (public/board/console-stream.js noteThinkArrival).
  if (mode === THINK_AUTO && card && typeof markThinkRowsSeen === "function") markThinkRowsSeen(card);
  // Leaving it closes what the position opened, so folded still means every row folded.
  if (mode !== THINK_AUTO && typeof leaveThinkAuto === "function") leaveThinkAuto();
  // Repaint the card the press came from, not whatever card a lookup by thread finds first: a thread can be drawn
  // in more than one host (the float owns its assistants, the board owns the rest), and the reader's press must
  // change the card under the pointer.
  renderConversation(thread, { card });
}

// ONE press of the card's brain control: off, then folded, then auto, then off again.
function cycleThinking(thread, card = null) {
  const next = thinkNextMode(thread);
  // public/app.js carries a SECOND handler for this same button (its `[data-think-thread]` branch, line 8008) and it
  // runs on this click right after this file's listener, writing the position back to a boolean
  // (`setThinking(thread, !thinkingOn(thread))`). That file is held by another row, so the press is stamped here for
  // the length of the task and setThinking answers that one call by doing nothing. The click still reaches every
  // other listener on the page, and setThinking stays the plain setter it has always been for every other caller.
  thinkPressThread = String(thread);
  thinkPressAt = Date.now();
  setThinkMode(thread, next, card);
  return next;
}

let thinkPressThread = "";
let thinkPressAt = 0;

// The two-state setter, kept working for every caller that speaks on/off. It never downgrades the third position:
// a card already showing its reasoning is left where it is when asked for "on".
function setThinking(thread, on, card = null) {
  if (thinkPressThread === String(thread) && Math.abs(Date.now() - thinkPressAt) <= THINK_PRESS_MS) {
    thinkPressThread = ""; // this click's press was answered by cycleThinking
    return;
  }
  if (!on) {
    setThinkMode(thread, "off", card);
    return;
  }
  if (thinkMode(thread) === "off") setThinkMode(thread, "folded", card);
  else renderConversation(thread, { card });
}

// ---- one stream ------------------------------------------------------------------------------
// A card draws ONE stream: what the agent thought, said, called and got back, in the order it happened,
// with no burst to open. What is NOT folded there is the run of calls itself: a result is still the shut box
// it is in the condensed view (core/console-format.js), so the stream is one flow of what happened rather
// than a wall of output. There used to be a 🌊 button and two settings to choose this per session; the
// reasoning pane it replaced is gone, so the stream IS the console and there is no choice left to store.

// ---- the new turn's page, in the scroller that holds it -------------------------------------------------------
// A submit already writes the fold book (public/core/turn-fold.js `reveal`: the new turn open, un-frozen, on its own
// page) and the shipped pin puts the console that answers in it on its foot. What neither of those moves is the
// scroller the whole GROUP of five turns stands in: on a board card that is the page itself, and a reader whose view
// was somewhere else - below the board, up the transcript, or on a card the store rebuilt under them - got the new
// turn above or below the fold with nothing in front of them, and scrolled to find it.
//
// So a submit ARMS a pin of its own, over the scroller the group lives in:
//
//   arm     the press wrote the page and repainted the card (one repaint); this turn is the one the reader asked for
//   reveal  one write: the turn's head to the top edge when it is ABOVE the scroller, its foot to the bottom edge
//           when it is BELOW, and NOTHING at all when it is already inside - a reader looking at the card is not jolted
//   line    each arriving line re-seats the pin on the turn's TAIL, so the streaming output is not written off-screen
//   stand   the reader's own wheel or pointer takes the view over; the pin is done and writes nothing again
//
// Three guards, each with its own way of going wrong: a card the console's corner gesture holds is never written
// through (`outGripHoldsCard` - a hand owns that geometry), a pin that named its turn never moves another one, and a
// pin whose card has left the page stands down rather than pinning nothing for two minutes.
//
// A `.job-body` that the sheet draws as a scroller (a maximized card, the docked Chat pane) is NOT written here: the
// follow latch already puts that pane's foot in view on the same press, and a second writer aiming at the head would
// fight it for the two frames it takes to settle. `turnScrollerOf` says which box this is, and reveal leaves the
// latched one to the latch.
//
// Pure rule, DOM hook: `turnViewNext` and `turnViewDelta` are evaluated by test/turn-view-pin.test.js with no page.
const TURN_VIEW_MARGIN = 8; // px kept between the turn and the scroller's edge
const TURN_VIEW_MAX_MS = 120_000; // a pin that outlived its run: the fence, not the rule

// The pin's book, one event at a time. `now` is handed in, so a test drives the clock.
function turnViewNext(pin, event, { thread = null, turnId = null, now = 0 } = {}) {
  const on = Boolean(pin && pin.on);
  const held = pin && pin.thread ? String(pin.thread) : "";
  const want = pin && pin.turnId ? String(pin.turnId) : "";
  const who = thread ? String(thread) : held || null;
  const at = Number(pin && pin.at) || 0;
  const ev = String(event || "");
  if (ev === "stand") return { on: false, thread: held || who, turnId: "", at: now || at };
  if (ev === "arm") return { on: true, thread: who, turnId: turnId ? String(turnId) : "", at: now || at };
  if (!on) return { on: false, thread: held || who, turnId: "", at };
  // An arriving line for another thread is not this pin's: the record stays where the reader armed it.
  if (held && who && held !== who) return { on, thread: held, turnId: want, at };
  if (now && at && now - at > TURN_VIEW_MAX_MS) return { on: false, thread: held || who, turnId: "", at: now };
  return { on, thread: held || who, turnId: want, at };
}

// How far the scroller has to move for the turn to be inside it; 0 when it already is. `tail` asks for the turn's
// BOTTOM edge (the line that just streamed in) rather than its head. Both rectangles are in viewport coordinates and
// the answer is a scrollTop delta, so a positive number scrolls the content up.
function turnViewDelta(view, rect, { tail = false, margin = TURN_VIEW_MARGIN } = {}) {
  const top = Number(view && view.top) || 0;
  const bottom = Number(view && view.bottom) || 0;
  const rTop = Number(rect && rect.top) || 0;
  const rBottom = Number(rect && rect.bottom) || 0;
  if (tail) {
    // The line that just arrived is the end the reader came for: keep the turn's foot off the bottom edge. A turn
    // wholly ABOVE the scroller is the other case - only a panel write can put it there with the pin still armed (a
    // reader's own scroll stands the pin down), so its head comes back to the top edge.
    if (rBottom > bottom - margin) return rBottom - (bottom - margin);
    if (rBottom < top + margin) return rTop - (top + margin);
    return 0;
  }
  if (rTop >= top + margin && rBottom <= bottom - margin) return 0;
  // Below the scroller: a turn that fits comes up by its foot (the least move that shows all of it), and one taller
  // than the scroller by its head, which is the end that says WHICH turn.
  if (rBottom > bottom - margin) {
    const fits = rBottom - rTop <= bottom - top - margin * 2;
    return fits ? rBottom - (bottom - margin) : rTop - (top + margin);
  }
  // Above it: the head comes down to the top edge.
  if (rTop < top + margin) return rTop - (top + margin);
  return 0;
}

function armTurnView(thread, turnId) {
  const page = turnState();
  page.turnView = turnViewNext(page.turnView, "arm", { thread, turnId, now: Date.now() });
  return page.turnView;
}

function standDownTurnView() {
  const page = turnState();
  const pin = page.turnView;
  if (!pin || !pin.on) return null;
  cancelTurnViewFrame();
  page.turnView = turnViewNext(pin, "stand", { now: Date.now() });
  return page.turnView;
}

function cancelTurnViewFrame() {
  const page = turnState();
  if (page.turnViewFrame) {
    cancelAnimationFrame(page.turnViewFrame);
    page.turnViewFrame = 0;
  }
}

// The element a turn is drawn in, in the card the caller is holding (a rebuilt card replaces it, so the id is looked
// up again on every use rather than kept).
function turnElementOf(turnId, card = null) {
  const root = card && card.isConnected ? card : document;
  return root.querySelector(`.turn[data-turn="${CSS.escape(String(turnId))}"]`);
}

// The scroller the group of turns lives in: the card's own body where the sheet draws it as one, the page everywhere
// else on the board. `isCardScrollport` is the sheet's own question, asked of the markup.
function turnScrollerOf(turnEl) {
  const body = turnEl && turnEl.closest ? turnEl.closest(".job-body") : null;
  if (body && typeof isCardScrollport === "function" && isCardScrollport(body)) return body;
  return document.scrollingElement || document.documentElement;
}

function turnViewBox(scroller) {
  if (!scroller || scroller === document.scrollingElement || scroller === document.documentElement) {
    // The page's own top edge is not the reader's: the sticky top bar stands over it, and a head written to y=8 is
    // UNDER that bar (measured at 1280x900: the bar covers 0-52). So the page's view starts where the bar ends.
    const bar = document.querySelector(".topbar");
    let inset = 0;
    if (bar) {
      const r = bar.getBoundingClientRect();
      if (r.height > 0 && r.top <= 0 && r.bottom > 0) inset = Math.min(r.bottom, Math.max(0, window.innerHeight * 0.4));
    }
    return { top: inset, bottom: window.innerHeight, page: true, bar: inset };
  }
  const r = scroller.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, page: false, bar: 0 };
}

// One write, measured before and after: returns the numbers it read and the px it moved, so a caller can print them.
function revealTurnInView(turnId, { card = null, tail = false } = {}) {
  const el = turnElementOf(turnId, card);
  if (!el || !el.isConnected) return { found: false, moved: 0 };
  const job = el.closest(".job[data-thread]");
  // A card a corner gesture is holding is sized and scrolled by the pointer: nothing here writes through the hand.
  if (job && typeof outGripHoldsCard === "function" && outGripHoldsCard(job)) return { found: true, held: true, moved: 0 };
  const scroller = turnScrollerOf(el);
  const view = turnViewBox(scroller);
  // A body the latch already owns on this same press (see the header): leave it to the latch.
  if (!view.page) return { found: true, latched: true, moved: 0 };
  const rect = el.getBoundingClientRect();
  const from = scroller.scrollTop;
  const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const delta = turnViewDelta(view, rect, { tail });
  if (!delta) return { found: true, moved: 0, from, max, delta: 0 };
  const want = Math.max(0, Math.min(from + delta, max));
  if (want === from) return { found: true, moved: 0, from, max, delta };
  if (typeof programmaticScroll === "function") programmaticScroll();
  window.scrollTo({ top: want });
  if (typeof refreshAnchorBaseline === "function") refreshAnchorBaseline();
  return { found: true, moved: want - from, from, to: want, max, delta };
}

// One line arrived for a turn: while a submit's pin names it, keep its tail in view - one frame later, because
// recordJobLine asks this before drawJobLine puts the line in the console, in the same task.
function followPinnedTurn(turn) {
  const page = turnState();
  const pin = page.turnView;
  if (!pin || !pin.on) return false;
  const id = turn && turn.id ? String(turn.id) : "";
  if (!id || (pin.turnId && id !== pin.turnId)) return false;
  if (pin.at && Date.now() - pin.at > TURN_VIEW_MAX_MS) {
    standDownTurnView();
    return false;
  }
  if (page.turnViewFrame) return true;
  page.turnViewFrame = requestAnimationFrame(() => {
    page.turnViewFrame = 0;
    const held = page.turnView;
    if (!held || !held.on || !held.turnId) return;
    if (!turnElementOf(held.turnId)) {
      // The card left the page (a fold, a cleared job): there is nothing left to keep in view.
      standDownTurnView();
      return;
    }
    revealTurnInView(held.turnId, { tail: true });
  });
  return true;
}

// The reader's own gesture ends the pin, whatever it was about to do for them: the wheel is them reading, and a press
// on anything in the page is them choosing where to look. Registered only when this file is a PAGE script - a harness
// that loads it as a classic script in a bare vm (test/assistant-command-card.test.js) gets the functions and none of
// the wiring, exactly as the page's other script files behave.
if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  for (const ev of ["wheel", "pointerdown", "touchstart"]) {
    document.addEventListener(
      ev,
      () => {
        const page = turnState();
        if (page.turnView && page.turnView.on) standDownTurnView();
      },
      { capture: true, passive: true },
    );
  }
}
// ---- end the new turn's page
