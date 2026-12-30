// board/turn-words.js - the held turn's figures and its words: what a card says while the gateway
// has its turn waiting for a run slot, the head's status word and the class it draws in, and the
// token figures a turn's own record carries. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane of 12,767 lines, and
// docs/reports/appjs-seams-2026-12-24.html measures this block as rank 2 of its 15 units: 213
// lines, 14 top-level names, no caller in any other script and not one line that runs at load. It
// is cut 2 of the six in docs/reports/app-js-module-map-2026-12-22.html's card for this file. It
// is a MOVE, not a module conversion - not one body was rewritten and not one call site touched.
// The shape is cut 1's (public/board/banner.js), cut 3's (public/board/question.js) and the rate's
// history's (public/board/rate-history.js): a classic script loaded before app.js, whose top-level
// declarations are page-wide, and one window.WMApp door in app.js that re-exports the same names.
//
// WHAT IS HERE
//
//   the hold          isWaiting, waitTries, waitNext, waitNote: the one status a held turn has, where
//                     the gateway's 429 cap has got to (its attempt, its total, its next try), and
//                     the one-line note a folded card carries.
//   the figures       tokenFigure, signedTok, turnCallTally, callNoun, turnCallCount, turnTokens,
//                     turnTokensTitle: the size the turn ended at, the context it added, the tool
//                     calls it made, and the hovers that say what each number counts.
//   the words         turnStateText, jobStatusWord, jobStatusClass: the head's one place for its
//                     state words, and the class those words are drawn in.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, which calls these names
// by bare name and re-exports them on window.WMApp.turnWords. Nothing here runs at load: the 14
// declarations only declare, so the tag position costs nothing and nothing here waits on boot. The
// names it reads elsewhere are read at CALL time, after every script has loaded: fmtTok from app.js,
// `elapsed` from public/core/dom-format.js and `turnLive` from public/board-scaffold.js.
//

// ---- a turn held on the gateway's 429 cap -----------------------------------------------------
// The gateway answers `POST /v1/runs` with 429 when its concurrent-run cap is reached — "no slot right
// now", not "this run is broken" — and lib/jobs.js holds the turn and sends the same request again. These
// three helpers are what the card says while that happens: the head's state words, the countdown under
// them, and the one-line note a folded card carries. `waiting` is the status only a held turn has.
function isWaiting(j) {
  return String(j?.status || "") === "waiting";
}

// "try 2 of 6 · next in 3s" — where the hold has got to, from the hold record the panel publishes. Only
// what is known is said: a record without an attempt count says nothing about attempts.
function waitTries(j) {
  const w = j?.waiting || {};
  const total = Number(w.attempts);
  const n = Number(w.attempt);
  if (!Number.isFinite(total) || !Number.isFinite(n)) return "";
  return `try ${Math.min(n + 1, total)} of ${total}`;
}

function waitNext(j) {
  const until = Date.parse(String(j?.waiting?.until || ""));
  if (!Number.isFinite(until)) return "";
  const left = Math.ceil((until - Date.now()) / 1000);
  return left > 0 ? `next in ${left}s` : "sending now";
}

function waitNote(j) {
  const bits = [waitTries(j), waitNext(j)].filter(Boolean);
  return bits.length ? bits.join(" · ") : "held for a free run slot";
}

// THE TURN HEAD'S ONE TOKEN FIGURE (queue row 1104): how much THIS turn ADDED to the session's context, drawn
// against the model's window - `+104k/1.05M`.
//
// What it replaces, and why: the head drew input and output under two arrows (queue row 1099), and those are the SUM
// of every model call's whole prompt in the turn. A seven-call turn at ~149k a call reads ~1M while the session's
// own context counter moved about 100k, because every call re-reads the transcript and 95 to 99.8% of that read
// came from the prompt cache (gateway lines `in=110347 cache=105856/110347` and `in=335087 cache=334464/335087`).
// A sum of reads is a bill; the reader asked for the one number that says how full the window got, so the head
// draws the growth and the bill moves to the hover.
//
// The growth is the prompt of the turn's LAST model call minus its FIRST: the first prompt is the context the turn
// inherited, so the difference is what it put in. A turn that COMPACTS falls, and the head draws the negative
// (lib/token-cache-report.js `contextGrowth` never clamps it); a single call has no span INSIDE the turn, so ITS
// growth is measured against the size the session already held before it (queue row 1132: the whole prompt read as
// growth drew "315k tok +315k" on a turn that added about 5k), and a single-call turn with no earlier call to
// measure against carries no delta at all. A turn whose calls are not in the log carries no delta either, and then
// the head shows status and duration alone - a wrong figure on a turn line is worse than a missing one. Nothing is
// lost when the arrows leave the line: the hover still names input, output and the summed throughput.
function tokenFigure(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// The growth with its direction in front: "+104k", "-600k", "0". The sign IS the figure (a compaction is the case
// the reader must be able to see), so it is written here rather than left to a formatter that might drop it.
function signedTok(n) {
  const v = tokenFigure(n);
  if (v === null) return "";
  if (v > 0) return `+${fmtTok(v)}`;
  if (v < 0) return `-${fmtTok(-v)}`;
  return "0";
}

// THE TURN'S TOOL CALLS, COUNTED RATHER THAN MEASURED (queue row 1121). `toolTimings` is the turn's list of completed
// calls, but the store trims it to its own cap (lib/jobs.js TOOL_TIMING_CAP), so on a long turn its length stops
// rising: a 214-call turn would be drawn as a bare "200" and read as exact. `toolCallCount` is the counter the record
// keeps instead, and it never falls for the life of the turn. A turn recorded BEFORE that counter existed carries no
// count, so its trimmed length is used as a floor and marked with a "+" when it has reached the cap ("200+ calls") -
// never a bare 200 that reads as exact.
//
// A turn that made NO tool calls draws nothing, and that silence is a DECISION, not an omission (queue row 1132
// asked for one or the other). The store has no count for such a turn: `toolCallCount` is created by the first
// recorded call (lib/jobs.js increments it at the push site, from zero on that first call), so a turn with no tools
// reports null - and a drawn "0 calls" could not be told apart from a turn whose count was never observed at all (a
// record from before the counter existed, or a run reaped before its first call). The parenthesis names calls the
// turn actually made, and drawing nothing is the claim the record can support. The head's hover still says what the
// turn ran: the model-call span is there for every turn with a figure. NOT `contextGrowth.calls` - that is MODEL
// calls, already in the hover, and one model call can run thirty tools.
//
// THE TALLY AND ITS WORD, IN ONE PLACE. `turnCallTally` answers how many tool calls the turn made and whether that
// number is a FLOOR (the record's list had reached the store's cap, so the true count is at least this), or null when
// the turn made none. `callNoun` is the word that follows a count: ONE call is a call and every other count is calls,
// and a capped tally stays plural ("1+") because it means at least one, never exactly one.
function turnCallTally(turn) {
  const counted = tokenFigure(turn?.toolCallCount);
  // A COUNT REBUILT FROM A TRUNCATED REPLAY IS A FLOOR (queue row 1636): the gateway keeps the last 1000 events, so on a
  // long run the front of its own list is gone and the rebuilt figure is the store's count plus the calls the panel had
  // not counted. It carries the same "+" a capped list carries, because it means the same thing: at least this many.
  const floor = turn?.countFrom?.truncated === true;
  if (counted !== null) return counted > 0 ? { n: Math.round(counted), capped: floor } : null;
  const list = Array.isArray(turn?.toolTimings) ? turn.toolTimings.length : 0;
  if (list <= 0) return null;
  const cap = tokenFigure(turn?.toolCallCap);
  return { n: list, capped: cap !== null && cap > 0 && list >= cap };
}

function callNoun(n, capped) {
  return capped || n !== 1 ? "calls" : "call";
}

// A ONE-CALL turn reads "(1 call)" and every other count reads "(N calls)" (queue row 1137: the head drew
// "(1 calls)" on the turn behind the reader's screenshot). The capped form keeps its plus and its plural.
function turnCallCount(turn) {
  const tally = turnCallTally(turn);
  if (!tally) return "";
  return `${tally.n}${tally.capped ? "+" : ""} ${callNoun(tally.n, tally.capped)}`;
}

// WHAT THE TURN HEAD SAYS ABOUT SIZE: the session size the turn ENDED at, then the context the turn ADDED, then one
// parenthesis carrying the tool calls it made: " . 312k tok +5.48k (27 calls)".
//
// The SIZE comes first (queue row 1126, the reader's own ask on a screenshot): "187k tok +2.97k (4 calls)" reads the
// way he says the figure out loud - the session as it stood, then what this turn put on top of it. The parenthesis
// carries ONLY the count now, and the two token figures stand on their own. `contextGrowth.last` is the prompt of the
// turn's LAST model call - the session as it stood when the turn finished - and it is the turn's OWN recorded figure,
// NEVER a live read of the running session: a live read would put today's size on every row of the transcript, which
// is the one thing the reader said he did not want. A turn with no recorded closing size draws no size (and no empty
// parentheses), exactly as a turn with no delta draws no figure at all.
function turnTokens(turn) {
  const delta = tokenFigure(turn?.contextGrowth?.delta);
  if (delta === null) return "";
  const ended = tokenFigure(turn?.contextGrowth?.last);
  // The size is its own word, then the signed delta, then the count alone in the parenthesis - in that order, so the
  // space that joins them lives in `size` and is drawn only when a size is there.
  const size = ended !== null && ended > 0 ? `${fmtTok(ended)} tok ` : "";
  const calls = turnCallCount(turn);
  return ` \u00b7 ${size}${signedTok(delta)}${calls ? ` (${calls})` : ""}`;
}

// Everything the head no longer draws, on its hover: the growth in words (its window, the first and last prompt, the
// call count) and then the throughput the arrows used to carry - input read, output written, and the sum of every
// call's prompt. Every figure is in full, because the head rounds to three. The head's figures are NAMED here in the
// order it draws them (queue rows 1121 and 1126): first what its size is (this turn's own closing session, not
// today's), then what its parenthesis counts (tool calls, not the model calls the span sentence already names).
function turnTokensTitle(turn) {
  const group = (n) => Math.round(n).toLocaleString("en-US");
  const growth = turn?.contextGrowth || null;
  const delta = tokenFigure(growth?.delta);
  const input = tokenFigure(turn?.tokens?.input);
  const output = tokenFigure(turn?.tokens?.output);
  const total = tokenFigure(turn?.tokens?.total);
  const parts = [];
  if (delta !== null) {
    const window = tokenFigure(growth?.window);
    const calls = tokenFigure(growth?.calls);
    const first = tokenFigure(growth?.first);
    const last = tokenFigure(growth?.last);
    const prev = tokenFigure(growth?.prev);
    const span =
      growth?.single === true || calls === 1
        ? prev !== null
          ? `one model call, its prompt ${group(last)} tokens against the ${group(prev)} the session already held when the turn began`
          : `one model call, its prompt ${group(last)} tokens`
        : `${group(calls)} model calls, first prompt ${group(first)} tokens, last ${group(last)}`;
    const endsAt =
      last !== null && last > 0
        ? `the head opens with ${group(last)} tokens - the session size THIS turn ended at, before the ${delta < 0 ? "fall" : "growth"} it added - from this turn's own record and not a live read of the session as it stands today`
        : "";
    const tally = turnCallTally(turn);
    const made = tally
      ? `the head's parenthesis counts ${tally.n}${tally.capped ? "+" : ""} tool ${callNoun(tally.n, tally.capped)} made in this turn - not the model calls the span names, because one model call can run several tools`
      : "";
    parts.push(
      [`context ${delta < 0 ? "fell" : "grew"} ${group(Math.abs(delta))} tokens this turn (${span})` +
        `${window !== null ? ` of the ${group(window)} token window` : ""}`, endsAt, made]
        .filter(Boolean)
        .join("; "),
    );
  }
  if (input !== null) parts.push(`\u2191 ${group(input)} input tokens read`);
  if (output !== null) parts.push(`\u2193 ${group(output)} output tokens written`);
  if (total !== null) parts.push(`${group(total)} tokens through the turn, every call's prompt summed`);
  return parts.join("; ");
}

// The turn head's state words, in ONE place: the head draws them and the one-second ticker rewrites them,
// so a held turn says the same thing in both. This is the word that used to be "failed".
function turnStateText(turn) {
  // Rebuilt from the gateway's store: there is no duration to report, and "done · 0s" claims a run of zero
  // seconds that never happened here.
  if (turn.revived) return "revived";
  if (isWaiting(turn)) {
    const note = waitNote(turn);
    return `waiting for a slot ${elapsed(turn)} · ${note}`;
  }
  if (turnLive(turn)) return `running ${elapsed(turn)}`;
  return `${turn.status} · ${elapsed(turn)}${turnTokens(turn)}`;
}

// A minimized card is a head and one line, and the head's pill only says whether the agent is LIVE - not how its
// last turn ended. The line under it carries the outcome: the same status word the turn's own head shows (done,
// failed, interrupted, cancelled, waiting, running), how long the turn ran, and then either the reason it died or
// the last thing it printed. A reason beats the last output: "the panel restarted while this was running" is what
// a reader needs, and it was only visible with the card open.
function jobStatusWord(j) {
  // A turn rebuilt from the gateway's store never ran here: "done · 0s" would be a claim about a duration this panel
  // never measured, so it says "revived", the same word the turn's own head uses.
  if (j.revived) return "revived";
  // Waiting for a run slot is its OWN word — not "failed", which is what the card used to say the instant the
  // gateway answered 429, and not "running", which it is not yet. The turn is held, not lost (lib/jobs.js).
  if (isWaiting(j)) return "waiting for a slot";
  if (turnLive(j)) return "running";
  return String(j.status || "").trim() || "unknown";
}

function jobStatusClass(j) {
  const s = jobStatusWord(j);
  if (s === "failed") return "failed";
  if (s === "waiting for a slot") return "waiting";
  // Interrupted means the run outlived something - the panel restarting, a stream dying. That is the one a folded
  // card has to say out loud, because the gateway may still be working on it.
  if (s === "interrupted") return "interrupted";
  if (s === "running") return "run";
  return "quiet";
}
