// conversation.js - the card a thread draws, and the render and update path that keeps it on the
// page: the stuck-turn chip on its head, conversationHtml and jobHtml, the two coalesced repaints, the
// unattached list and its chips, the row badge a job event moves, updateJob, conversationSignature,
// paintCardMeta and renderConversation.
// Cut 2 of the two in docs/reports/module-separation-2026-11-28.html, section 15, the card for
// public/render-jobs.js (read from 2ffacfef, measured at 3bb43694).
//
// WHAT MOVED, AND WHERE FROM. public/render-jobs.js lines 302-1,282, line for line: stuckChipHtml,
// conversationHtml, jobHtml, the two queued repaints and their coalescing timers, activeTextInput,
// scheduleRenderJobs, reaimHotHit, renderJobs, paintAgentBadges, the delta's batch and flushJobBatch,
// updateJob, conversationSignature, paintCardMeta and renderConversation. Not one body was rewritten,
// not one name renamed and not one call site touched. Line 302 is the stuck-turn chip's section
// heading, which the plan's card leaves at the end of its first range (46-302); it belongs with the
// function it introduces, so it travels here, and cut 1 took 46-300.
//
// HOW IT IS LOADED. public/index.html loads this as a classic script after /board/stream-body.js and
// before /render-jobs.js and /app.js. The page is one global scope, so every top-level function here is
// the same page-wide binding it was inside render-jobs.js: public/app.js's window.WMApp.jobs door (17
// of the 26 names), public/settings.js's flushJobBatch and every other bare-name caller read the name
// they read before. The five bindings that are not functions - jobsRefreshQueued, renderJobsQueued,
// renderJobsQuietTimer, renderJobsQuietSince and jobsBatch - stay script-scope bindings every other
// script reads by bare name, exactly as before.
//
// WHAT IT REACHES OUT FOR: the names the pre-cut render-jobs.js header listed, unchanged, plus the
// body and the block it is handed by public/board/stream-body.js (turnBody and turnBlock).

// ---- the stuck-turn chip ---------------------------------------------------------------------
// A worker run that stops producing events used to read `running` on its row until the 7200s wall-clock cap: a
// #354 run died at that cap after two hours, and another job read running for 45 minutes with no tree and no
// events. lib/jobs.js now reaps such a run (sweepStalledRuns) and records the compaction it asked for, and this is
// the one place a person SEES either without opening the job store: a chip on the card's head, beside the live
// pulse, drawn from the job's own fields only - `stuck`, `reaped` and `compaction`, the same objects /api/jobs
// carries. Nothing here measures the clock a second time: the state word is the server's, and the age in it is the
// quiet the server computed.
//
// Five states, five different facts:
//   stranded   a live run whose card waits on a person while the gateway holds nothing it could be waiting for: the
//              silence is not a build, it is a dead end, and the chip NAMES THE TREE so the row can be found from it.
//              Red: the way out is a stop.
//   quiet      a live run whose stream has said nothing past the quiet window. Amber: it is watched, not stopped,
//              until its age passes its own budget.
//   reaped     the reaper stopped it through the panel's own cancel path. Red-grey: this row is over, and the
//              reason names the quiet window and the budget.
//   compacting the gateway is compacting this run's context: the silence is explained, and the chip says so
//              instead of accusing it.
//   (none)     a moving run draws nothing.
function stuckChipHtml(turn) {
  const s = turn && turn.stuck;
  if (!s || !s.state) return "";
  const mins = (secs) => (secs === null || secs === undefined || !Number.isFinite(Number(secs)) ? "" : `${Math.max(1, Math.round(Number(secs) / 60))}m`);
  const quiet = mins(s.quietSeconds);
  if (s.state === "reaped") {
    const state = turn.compaction?.state;
    const compact = state ? ` The compaction the panel asked for was ${state}.` : "";
    const title = `${s.reason || "the panel's quiet-window reaper stopped this run"} — the row no longer waits for the panel's wall-clock cap.${compact}`;
    return `<span class="stuck-chip is-reaped" data-stuck="reaped" title="${esc(title)}">reaped${quiet ? ` · ${esc(quiet)} quiet` : ""}</span>`;
  }
  if (s.state === "compacting") {
    const title = `${s.reason || "the gateway is compacting this run's context"} — a compacting run is silent by design, so this is not a stall`;
    return `<span class="stuck-chip is-compacting" data-stuck="compacting" title="${esc(title)}">compacting${quiet ? ` · ${esc(quiet)}` : ""}</span>`;
  }
  if (s.state === "stranded") {
    const tree = String(s.treeName || "").trim();
    const why = String(s.reason || "").trim();
    const title = `${why ? `${why[0].toUpperCase()}${why.slice(1)}.` : "The gateway holds nothing this card is waiting for."} Nothing on this run's stream for ${quiet || "a while"} (the ${mins(s.windowSeconds) || "stranded"} window), and the run says ${s.runStatus || "it is waiting"}. The way out is a stop: POST /api/jobs/stop with this card's id releases ${tree || "its tree"}.`;
    return `<span class="stuck-chip is-stranded" data-stuck="stranded" title="${esc(title)}">stranded${tree ? ` · ${esc(tree)}` : ""}${quiet ? ` · ${esc(quiet)}` : ""}</span>`;
  }
  if (s.state === "quiet") {
    // A hold is the reaper already standing down, so the chip must not promise a stop that will not come: the
    // gateway says this run is still running and has moved since the panel last heard it (queue row 1022).
    const held = s.held
      ? ` The reaper stood down on its last pass: ${s.held.reason || "the gateway still says this run is running"}`
      : "";
    const over = s.held
      ? held
      : s.overBudget
        ? ` It is past its ${s.budgetSeconds}s budget, so the reaper stops it through the panel's cancel path on its next pass.`
        : ` It has not passed its ${s.budgetSeconds}s budget yet, so it is watched, not stopped.`;
    // THE STANDING RULE IS ANSWERED ON THE CHIP (queue row 1636): a quiet run is stalled only when its last event is a
    // completed tool result, no child of its tree is alive and no approval is open. The server computes the three facts
    // and the verdict (`stalled` is true, false, or null while a fact is missing), and the child is quoted by its
    // PROBE - whether that pid still existed when it was checked, and its command line - never as a bare pid.
    const stall =
      s.stalled === true
        ? ` Stalled: ${s.stallWhy}`
        : s.stalled === false
          ? ` Not stalled: ${s.stallWhy}`
          : ` The stall question is open: ${s.stallWhy || "no child of its tree has been probed"}`;
    const child =
      s.child && (s.child.commandLine || s.child.at)
        ? ` The child probe read${s.child.commandLine ? `: ${s.child.commandLine}` : ""} (pid ${s.child.pid}${
            s.child.at ? `, ${s.child.recent === false ? "checked before the quiet window opened" : `checked ${s.child.at}`}` : ""
          }).`
        : "";
    const title = `nothing on this run's stream for ${quiet || "a while"} (the ${mins(s.windowSeconds) || "quiet window"} window).${over}${stall}${child}`;
    return `<span class="stuck-chip is-quiet" data-stuck="quiet" data-stall="${s.stalled === true ? "stalled" : s.stalled === false ? "moving" : "open"}" title="${esc(title)}">quiet${quiet ? ` ${esc(quiet)}` : ""}${s.held ? " · held" : ""}${s.stalled === true ? " · stalled" : ""}</span>`;
  }
  return "";
}
// ---- end the stuck-turn chip -----------------------------------------------------------------

// ---- the landing time box chip ---------------------------------------------------------------
// A landing is a command, not an investigation (lib/watchdog.js). A live landing that is IDLE past its box without a
// push is flagged ON THE CARD, with the mechanical repair named, so the reader meets it at minute 16 instead of
// finding a run still "re-verifying" at minute 59. The panel never stops the run: the chip names the repair, and the
// manager cancels and re-issues with land:one - the per-run knobs that would kill a run are a gateway patch this
// board cannot assume. The state, the age, the box and the repair sentence are the SERVER's (`landingBox` on the job
// summary); nothing here measures the clock again or composes a second repair. The server only sends a box for a
// landing with no tool call in flight, so the chip is never shown over a gate that is running, and `boxMinutes` is
// the box that landing was judged against - 15 for a mechanical landing, 45 when the brief declares a gate to run.
function landingBoxChipHtml(turn) {
  const box = turn && turn.landingBox;
  if (!box || box.state !== "landing-unpushed") return "";
  const whole = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
  };
  const minutes = whole(box.minutes, null);
  const boxMinutes = whole(box.boxMinutes, 15);
  const gate = String(box.gate || "").trim();
  const at = minutes === null ? `past ${boxMinutes}m` : `${minutes}m`;
  const repair = String(box.repair || "").trim();
  const sentence = repair ? `${repair.charAt(0).toUpperCase()}${repair.slice(1)}.` : "";
  const why = gate
    ? `the box is ${boxMinutes} minutes: the brief declares ${gate}`
    : `the box is ${boxMinutes} minutes`;
  const title = `this landing is ${at} in and idle - no tool call is out - and it has not pushed (${why}).${sentence ? ` ${sentence}` : ""}`;
  return `<span class="stuck-chip is-landing" data-landing-box="unpushed" title="${esc(title)}">landing ${esc(at)} · re-issue with land:one</span>`;
}
// ---- end the landing time box chip ------------------------------------------------------------

// ---- the turn's own cadence chip ---------------------------------------------------------------
// THE FIGURES WERE SERVED AND NEVER DRAWN (queue row 1258). lib/turn-latency.js has measured a run's own cadence
// since row 1256, and /api/jobs carries it on every turn as `turnLatency`; no card read it, so a reader looking at a
// stalled run still saw the same words - and the one distinction the payload exists to make (a model thinking
// against a person holding the run) stayed inside the JSON.
//
// ONE CHIP, and each state says only what the payload proves:
//
//   a park is open     "waiting 6 min on an approval" (or "on a question"). Words, never a duration drawn as a
//                      latency figure: six minutes of a person's time is not a slow turn, and the measurement keeps
//                      the gaps it overlaps out of the median and the p95 in the first place.
//   enough samples     "median 13s · p95 16s (4 gaps, 4m10s)": the two percentiles, the count they rest on, and the
//                      stretch those gaps cover, in one parenthesis the way the turn head carries its call count.
//   one or two gaps    the payload's own sentence, "2 of 3 samples - no median or p95 yet". Below three gaps a
//                      median is one of the numbers and a p95 is the larger one wearing a name it has not earned.
//   no gap at all      NOTHING. A run that has not closed a gap has no cadence at all, and "0 of 3 samples" on every
//                      card in the board would be a zero that reads as instant - the one thing this chip must never
//                      draw. Silence is the claim the record supports.
//
// WHAT IT READS: `turn.turnLatency` alone, the object the job record already serves. No request of its own and no
// clock of its own: paintCardMeta rewrites a live park's minutes from the same record the card's other slots are
// painted from, so the wait moves on the card's existing poll and nothing new is asked of the panel.
//
// WHERE IT SITS: the card's head, beside the stuck chip and the live pulse - the line a reader is already looking at
// when they ask why a run feels slow. `latest` is the card's newest turn, and the hover says so, because a card can
// hold several turns and only the newest one is the run the head describes.
function latencyParkOf(lat) {
  for (const kind of ["approval", "clarify"]) {
    const w = lat && lat.waiting ? lat.waiting[kind] : null;
    if (!w || w.open !== true) continue;
    const ms = Number(w.openMs);
    return { kind, ms: Number.isFinite(ms) && ms > 0 ? ms : 0 };
  }
  return null;
}

// How long a person has held it, in words: seconds through the first minute, then whole minutes FLOORED, so a park
// of 6m59s never reads as the seven minutes it has not reached.
function heldWords(ms) {
  const s = Math.max(0, Number(ms) || 0) / 1000;
  return s < 60 ? `${Math.max(1, Math.round(s))}s` : `${Math.floor(s / 60)} min`;
}

// A gap is a millisecond count and can be under a second, where fmtDur would round it to a "0s" that reads as no
// measurement at all: the sub-second form keeps the number the record holds.
function gapWords(ms) {
  const n = Math.max(0, Number(ms) || 0);
  return n < 1000 ? `${Math.round(n)}ms` : fmtDur(n);
}

// A served figure is a NUMBER or it is null, and `Number(null)` is 0: judged on the raw value, so a null can never be
// drawn (or signed) as a zero that reads as instant.
function servedFigure(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

// The exclusions, in words, for the hover: what the median and the p95 did NOT count, and under whose name.
function excludedWords(excluded) {
  const counts = [];
  for (const kind of ["approval", "clarify"]) {
    const n = Number(excluded ? excluded[kind] : 0);
    if (Number.isFinite(n) && n > 0) counts.push({ n, noun: kind === "clarify" ? "a question" : "an approval" });
  }
  if (!counts.length) return "";
  const total = counts.reduce((sum, c) => sum + c.n, 0);
  const list = counts.map((c) => `${c.n} that overlapped ${c.noun}`).join(" and ");
  return ` ${list} ${total === 1 ? "was" : "were"} kept out of these figures on purpose and counted as waiting.`;
}

// THE CHIP ITSELF, as its parts: the state, the words the line carries and the hover behind it. Split from the
// markup so paintCardMeta can move a live park's minutes without re-writing the node it lives in - the same reason
// the stats row and the "last used" line are painted in place.
function latencyChip(turn) {
  const lat = turn && turn.turnLatency;
  if (!lat) return null;
  // 1. A PERSON IS HOLDING THE RUN. The wait is named, and no latency figure is drawn beside it.
  const park = latencyParkOf(lat);
  if (park) {
    const noun = park.kind === "clarify" ? "a question" : "an approval";
    const held = park.ms > 0 ? ` ${heldWords(park.ms)}` : "";
    const title =
      `this card's newest turn is parked on ${noun} right now${park.ms > 0 ? `, and has been held ${heldWords(park.ms)}` : ""}.` +
      ` Waiting on a person is its own category, not thinking time: the gaps it overlaps are kept out of the median and the p95` +
      ` (lib/turn-latency.js), so no latency figure here reads a person's minutes as the run being slow.`;
    return { state: "park", kind: park.kind, text: `waiting${held} on ${noun}`, title };
  }
  const cadence = lat.cadence || {};
  const samples = Number.isFinite(Number(cadence.samples)) && cadence.samples !== null && cadence.samples !== "" ? Math.round(Number(cadence.samples)) : 0;
  const min = Number(lat.minSamples) || 3;
  // 2. NO GAP HAS CLOSED YET: nothing to say, and nothing that could be misread as zero.
  if (samples <= 0) return null;
  // A served figure is a NUMBER or it is null: `Number(null)` is 0, and a null drawn as "0ms" is the zero that reads
  // as instant - so the raw value is judged, never its coercion.
  const median = servedFigure(cadence.medianMs);
  const p95 = servedFigure(cadence.p95Ms);
  // 3. TOO FEW GAPS FOR A DISTRIBUTION: the payload's own sentence, never a figure.
  if (cadence.enough !== true || median === null || p95 === null) {
    const note = String(cadence.note || `${samples} of ${min} samples - no median or p95 yet`);
    const title =
      `this card's newest turn has closed ${samples} gap${samples === 1 ? "" : "s"} between a tool result and the next tool call,` +
      ` and ${min} are needed before a median and a p95 mean anything: the record serves null figures and this count instead of` +
      ` a number nobody should read.`;
    return { state: "thin", kind: "", text: note, title };
  }
  // 4. ENOUGH GAPS: median, p95, the count they rest on, and the stretch they cover.
  const win = lat.window && Number.isFinite(Number(lat.window.seconds)) && Number(lat.window.seconds) > 0 ? Number(lat.window.seconds) : null;
  const span = win !== null ? `, ${fmtDur(win * 1000)}` : "";
  const count = `(${samples} gap${samples === 1 ? "" : "s"}${span})`;
  const from = lat.window && lat.window.from ? String(lat.window.from) : "";
  const to = lat.window && lat.window.to ? String(lat.window.to) : "";
  const where = from && to ? `, from ${from} to ${to}` : "";
  const title =
    `the newest turn of this card: its own cadence, median ${gapWords(median)} and p95 ${gapWords(p95)}, nearest rank over the` +
    ` ${samples} gap${samples === 1 ? "" : "s"} between a tool result and the next tool call that no person was inside.` +
    ` The window is the ${win !== null ? fmtDur(win * 1000) : "stretch"} those gaps cover${where}` +
    `${lat.window && Number(lat.window.samples) > samples ? `, out of ${Number(lat.window.samples)} retained gaps` : ""}.` +
    excludedWords(cadence.excluded);
  return { state: "figures", kind: "", text: `median ${gapWords(median)} · p95 ${gapWords(p95)} ${count}`, title };
}

// THE STEER THE PANEL SENT INTO THIS RUN (queue row 1332). The record is a console line `lib/assistant/steer.js` pushes
// on the job, and the card draws it so a reader can see a run was steered WITHOUT opening anything. The two outcomes
// are different words on purpose and must never collapse into "steered":
//   DELIVERED    the gateway took the text into the running turn; the worker reads it at its next tool boundary.
//   PENDING      the run ended first. The text did NOT reach the worker, so the chip says so and the hover names the
//                remedy (a TO for a new run, or the text written into the queue row).
//   UNCONFIRMED  accepted by the gateway, but the run could not be read back: delivery is not proved.
// The line's shape is written once in lib/assistant/steer.js (`STEER_MARK`); this is the reader of it, and the two are
// edited together because a marker the page cannot parse is a chip nobody sees.
const STEER_MARK_RE = /^\u21e2 steered by (.+?): (DELIVERED|PENDING|UNCONFIRMED)\b(.*)$/;

function steerMarkerOf(turn) {
  const lines = Array.isArray(turn?.lines) ? turn.lines : [];
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const hit = STEER_MARK_RE.exec(String(lines[i]?.text || ""));
    if (hit) return { by: String(hit[1] || "").trim(), outcome: hit[2], detail: String(hit[3] || "").replace(/^\s*-\s*/, "").trim() };
  }
  return null;
}

function steerChipHtml(turn) {
  const m = steerMarkerOf(turn);
  if (!m) return "";
  const pending = m.outcome === "PENDING";
  const unproved = m.outcome === "UNCONFIRMED";
  const word = pending ? "steer pending" : unproved ? "steer unproved" : "steered";
  const title = pending
    ? `${m.by} steered this run, but it ended before the text was read: the steer did NOT reach the worker. ${m.detail} Send a TO for a new run, or write the text into the run's queue row.`
    : unproved
      ? `${m.by} sent a steer to this run and the gateway accepted it, but the run could not be read back, so delivery is not proved. ${m.detail}`
      : `${m.by} steered this run: the worker reads the text at its next tool boundary. ${m.detail}`;
  return `<span class="pill steered${pending ? " is-pending" : ""}${unproved ? " is-unproved" : ""}" data-steer-outcome="${esc(m.outcome)}" title="${esc(title)}">${esc(word)}</span>`;
}

function latencyChipHtml(turn) {
  const chip = latencyChip(turn);
  if (!chip) return "";
  const kind = chip.kind ? ` data-latency-kind="${esc(chip.kind)}"` : "";
  return `<span class="latency-chip is-${chip.state}" data-latency="${chip.state}"${kind} title="${esc(chip.title)}">${esc(chip.text)}</span>`;
}

// Is a person holding this card's newest turn right now? Asked by the head itself, because the cadence chip has
// already said so in words WITH the duration, and the head's own plain "waiting on approval" word beside it was two
// amber chips saying one thing (queue row 1258: the picture showed the pair before this guard). The pressable
// "waiting on you" jump is not this: a control still has to offer its press.
function parkedNow(turn) {
  return Boolean(latencyParkOf(turn && turn.turnLatency));
}

// The repaint signature's own half: what makes the chip say something DIFFERENT, and nothing that moves on its own.
// A park's minutes are deliberately absent - they move every second, and a rebuild per second takes the console out
// from under the reader. A park OPENING or closing, the sample count crossing the minimum, and either percentile
// moving all rebuild, because the chip's words and hover are written at render time.
function latencySignature(turn) {
  const lat = turn && turn.turnLatency;
  if (!lat) return "";
  const park = latencyParkOf(lat);
  if (park) return `p:${park.kind}`;
  const c = lat.cadence || {};
  const samples = servedFigure(c.samples);
  if (samples === null || samples <= 0) return "n";
  const figure = (v) => (servedFigure(v) === null ? "-" : String(servedFigure(v)));
  return `c:${Math.round(samples)}:${c.enough === true ? 1 : 0}:${figure(c.medianMs)}:${figure(c.p95Ms)}`;
}
// ---- end the turn's own cadence chip -----------------------------------------------------------

// ---- the STORE card's turn, built from the card and nothing else -------------------------------
// A card the store still holds but no turn above draws is drawn at the top of the console. Its liveness is the
// CARD's, decided once by the caller: `open` means the panel still holds a turn parked on this prompt, so the body
// is the live box and a late answer is delivered as a reply; closed means the body is a trace. The job record is
// deliberately NOT spread in: that spread let `status: "done"` and the job's `endedAt` overwrite the placeholder
// `running`, so a live card's body read "the turn ended (done)" under a header that called it drawn here (queue
// row 1106). The asked time falls back to the store's `askedAt`, which is the only form the row carries.
function storeCardTurn(card, thread, live) {
  return {
    id: String(card?.jobId || card?.requestId || card?.key || ""),
    thread,
    status: live ? "running" : "",
    endedAt: live ? null : card?.closedAt || null,
    question: { ...card, at: card?.at || card?.askedAt || null },
    questionDone: null,
  };
}

function conversationHtml(conv) {
  const { thread, turns, latest } = conv;
  // One resolver per card, computed once: every turn block below draws the same anchors for the same ids.
  const taskLink = conversationTaskLink(conv);
  const collapsed = state.collapsedJobs.has(thread);
  const maximized = state.maximized === thread;
  const homeless = isHomelessConv(conv);
  const runningTurn = turns.find(turnLive);
  // A steer that missed its turn is offered back as an unsent draft: seed the box once, so the reader can send it,
  // edit it, or ignore it. Seeding is keyed on the steer itself, so a re-render cannot refill a box they cleared.
  const pendingSteer = latest.pendingSteer && typeof latest.pendingSteer.text === "string" ? latest.pendingSteer : null;
  if (pendingSteer) {
    const key = `${thread}|${pendingSteer.at || 0}`;
    const seeded = state.seededSteer || (state.seededSteer = new Set());
    // The same words can be BOTH the steer that came back and a reply this page has just sent (a steer refused at
    // the boundary is held and sent as the next turn). A repaint must not hand back what a send has just consumed,
    // so the seed stands down while `justSent` still holds this exact text - the card says "queued" instead of
    // drawing the message a second time in the box.
    const sent = state.justSent.get(thread);
    const justSent = Boolean(sent && Date.now() - sent.at < 20000 && pendingSteer.text.trim() === sent.text);
    if (!justSent && !state.replyDrafts[thread] && !seeded.has(key)) {
      seeded.add(key);
      state.replyDrafts[thread] = pendingSteer.text;
    }
  }
  // Steering while the agent sits inside delegate_task waits for that call to return. Say so at the moment it
  // matters, instead of promising a boundary the turn may never reach.
  const inDelegate = runningTurn ? inflightToolName(jobLines(runningTurn.id)) === "delegate_task" : false;
  const running = Boolean(runningTurn);
  // The Steer control's own question, asked once from the predicate the ROUTE refuses with (public/core/steerable.js,
  // carried on every job summary as `steerable`): a turn parked on an approval, past its last tool boundary, or one
  // whose run the gateway no longer has is live but not steerable, and must not offer a press the gateway refuses.
  const steerTurnFor = turns.find((t) => turnLive(t) && t.steerable?.ok) || null;
  const canSteer = Boolean(steerTurnFor);
  // The second reason Queue reply is offered: the turn is over but the subagents it started are still out. Asked
  // once here, because the placeholder, both button titles and the button itself all have to agree on it.
  const childrenStillOut = childrenOut(thread);
  const queue = state.replyQueue.get(thread) || [];
  // The ghost list draws EVERY entry the queue holds, a parked one included - it is the reader's words with an honest
  // "not sent" and its own Retry. The COUNT beside the box is what is actually WAITING: the panel will not start a parked
  // record, so counting it as queued promised a send that was never going to happen (public/board/replies.js
  // paintQueueWait counts the same way).
  const queueRows = queue.length;
  const queued = queue.filter((q) => q && q.state !== "parked").length;
  const queuedTitle = queue.map((q, i) => `${i + 1}. ${q.text}`).join("\n");
  // A reply is held and waiting: the COUNT the note carries, and the reason the Queue reply button is still offered
  // on a card whose turn has ended. It does not close the box - several separate replies may be held, and the next
  // one is written in this same box.
  const queueHeld = queueWaitingOn(thread);
  // The press that is still IN FLIGHT: the entry it commits and the task the browser takes to draw it. Only this
  // closes the card, and it ends the moment the press settles, so the box is open again for the next message.
  const queueInFlight = queuePressInFlight(thread);
  // The sentence the box carries when no press is in flight. Kept beside the live one on data-ph-idle, because the
  // press's painter has to put it back the moment the flight ends.
  const idlePh = running
    ? !canSteer
      // A live turn with no Steer press to offer: the box says what Enter does instead of promising a
      // gesture the card has taken away.
      ? runningTurn?.steerable?.why === "parked"
        ? "this turn is parked on an approval — Enter holds yours for the next turn"
        : "this turn cannot take a steer right now — Enter holds yours for the next turn"
      : inDelegate
        ? "a subagent is out — a steer lands when delegate_task returns; Ctrl+Enter steers it, Enter holds yours for the next turn"
        : "a turn is running - Enter holds yours for the next turn; Ctrl+Enter steers it"
    : childrenStillOut
      ? "this thread's subagents are still out - Enter holds yours until they finish"
      : "Reply to this agent - continues the same Hermes thread, Enter sends, Ctrl+Enter adds a line";
  // A turn can end while the children it delegated are still working. The card's state is what is happening, not what
  // the parent's turn did, so RUNNING outlives the turn for as long as something it started is still going.
  const liveSubs =
    turns.flatMap((t) => t.subagents || []).some((s) => s.running) ||
    (subagentFallback.get(thread) || []).some((s) => s.running);
  const runningNow = running || liveSubs;
  // A pending approval for this conversation means the agent is not thinking, it is waiting on you.
  const waitingApproval = [...state.approvals.values()].find((a) => a && a.thread && a.thread === thread) || null;
  // A run parks its own approval inside the turn (the Runs API path): same message, different
  // carrier, so the card can answer it without the CLI approval plugin. An approval whose window has closed is
  // not a signal any more — the gateway denied the command on its own and the box below says so.
  const runApprovalRaw = runningTurn?.approval || latest.approval || null;
  const runApproval = approvalLive(runApprovalRaw) ? runApprovalRaw : null;
  // …and the same for the agent's own question: the head says the agent is waiting on an ANSWER, which is
  // a different act from allowing a command, so it gets its own chip in the light purple.
  const runQuestion = runningTurn?.question || latest.question || null;
  // The session's own name is the card's title, and it is set like the revive row's: bold, with how long ago
  // the thread was last used in the same dimmed grey next to it. The cwd only appears when a session has no
  // name at all.
  const titleHtml = latest.title
    ? `<span class="job-title mono" title="${esc(latest.title)}">${esc(latest.title)}</span>`
    : "";
  // How stale the thread is, right after the state it belongs to: "NOT-RUNNING · 2m ago" reads as one fact,
  // while the same counter trailing a long session name sat far from the thing it describes.
  //
  // THE THREAD'S OWN STAMP, not the run's (queue row 1636). `lastActiveAt` on the served card is now the WORKER's last
  // activity - the field a liveness reader dates a run by - and this line means "when was this thread last used", which
  // is the session row's stamp (`sessionActiveAt`). Reading the worker's clock here would date a thread by one run's
  // events and lose a use from anywhere else; the fallback keeps a card from an older server drawing its age.
  const threadUsedAt = latest.sessionActiveAt || latest.lastActiveAt;
  const whenHtml = threadUsedAt
    ? `<span class="job-when mono" data-when="${esc(thread)}" title="last used ${esc(new Date(threadUsedAt).toLocaleString())}">${esc(fmtAgo(threadUsedAt))}</span>`
    : "";
  // Where this agent is actually working — the top of every card, one quiet line. A card is re-read to
  // answer "which tree is this one in", and that fact used to appear only on a card whose session never
  // got a title. Only the last segments are drawn; the full path, and the row this agent is filed under
  // when that is a different folder, are in the tooltip.
  const cwdHere = normPath(latest.cwd);
  const cwdRow = normPath(latest.ownerPath);
  const cwdLine = cwdHere || cwdRow;
  const cwdTitle = [
    cwdHere ? `working directory: ${cwdHere}` : null,
    cwdRow && cwdRow !== cwdHere ? `worktree row: ${cwdRow}` : null,
    latest.worktree ? `worktree: ${latest.worktree}` : null,
  ].filter(Boolean).join("\n");
  // The run id is bookkeeping, but it is the id the reader quotes back to the gateway, and a row of its own
  // cost a line of chrome for eight characters. It rides the cwd line now, beside the path it belongs to.
  const runIdShort = latest.runId ? String(latest.runId).replace(/^run_/, "").slice(0, 8) : "";
  // Why a card is in the unattached panel, said in the card's own terms. "no worktree" is false for a card whose
  // cwd is `.worktrees/<name>`: the tree is right there in the path, and the board either has a row for it (the
  // card is simply not attached) or has not read it yet. Name the project and the tree in the head's 12 px text,
  // instead of leaving the only visible tree fact to the cwd line's 10.5 px path tail and its title attribute.
  // The head stays path-derived on purpose: the first card paint can beat the scan, and a "not read" that was true
  // then would sit there after the row arrived. The picker, built on the press, is where the live read state is said.
  const cwdTree = worktreeRootOf(cwdHere);
  const cwdTreeName = cwdTree ? cwdTree.split("/").pop() : "";
  const cwdTreeProject = cwdTree ? projectOfTree(cwdTree) : "";
  const whyHomeless = latest.ownerPath
    ? `owner ${latest.ownerPath} (not in the scan)`
    : cwdTree
      ? `worktree ${cwdTreeName}${cwdTreeProject ? ` · ${cwdTreeProject}` : ""}`
      : "no worktree";
  // The head's meta line is built after the cwd line because the run id now lives there — it stays on this
  // line only for a card with no cwd line to draw it on.
  const meta = [
    // cwd is no longer listed here: it has its own line under the card's head, on every card, titled
    // or not.
    // Why this card is in the unattached panel: the answer is the `whyHomeless` fact built above.
    homeless ? whyHomeless : null,
    // With usage figures present the model leads that strip instead (it is what the numbers belong to);
    // without them this line is the only place it can appear.
    latest.stats ? null : latest.model ? `model ${latest.model}` : "(default model)",
    // The project the tree was cut from, where the bare word "worktree" used to stand — every card in this
    // row is one, so the word says nothing and the repository is what the reader cannot see. A tree path
    // that resolves no project keeps the bare word.
    latest.worktree
      ? `${projectOfTree(latest.worktreePath || latest.ownerPath || latest.cwd) || "worktree"} ${latest.worktree}`
      : null,
    latest.baseCheckout ? "in the project checkout (no worktree)" : latest.existing ? "in existing worktree" : null,
    turns.length > 1 ? `${turns.length} turns` : null,
    // …and the run id stays on this line only for the card with no cwd line to put it on.
    runIdShort && !cwdLine ? `run ${runIdShort}` : null,
  ].filter(Boolean).join(" · ");
  // The card's two rows, built once because every card — expanded or minimized — draws them the same way: the head
  // carries the state and the card's own controls, and the cwd line carries where the agent runs, the session's name
  // and the pencil that renames it. The five head controls are ONE block pinned to the head's right edge, so nothing on
  // the left can push them onto a line of their own (that is what a long name used to do); the name is the cwd line's
  // right-hand item with the pencil immediately after it, so the label and the control that edits it read as one pair,
  // and the name is the only thing on that line that gives up width. A card with no cwd line has nowhere else to put
  // the name, so that one keeps name, pencil and controls together in the head.
  const threadNameHtml = `<span class="mono dimmer thread-name" data-thread-name="${esc(thread)}" data-label="${esc(latest.label || "")}" title="${latest.label ? esc(`${latest.label} — Hermes thread ${thread}`) : "Hermes session thread — continue it any time"}">${esc(latest.label || thread)}</span>`;
  // The pencil rides the cwd line, immediately after the name (see cwdHtml below): the head's control block keeps the
  // other five. Same button, same delegated press — only its place in the card moved.
  const renameBtnHtml = `<button class="btn-rename" data-rename-thread="${esc(thread)}" type="button" title="rename this session — a label for the panel only; the Hermes thread id never changes">\u270e</button>`;
  // The card's brain control: ONE press, three positions, and it never says a word on its face (queue row 1306). The
  // glyph carries the position in its ink (off is a quiet glyph, folded is the violet state, auto gets a look of its
  // own from public/console.css) and the title names the position in one sentence on hover.
  const thinkModeNow = thinkMode(thread);
  const thinkTitle =
    thinkModeNow === "auto"
      ? "new thoughts open as they arrive; a press turns this session's reasoning off"
      : thinkModeNow === "folded"
        ? "this session's reasoning is shown folded to a few lines; a press opens new thoughts as they arrive"
        : "reasoning is hidden; a press shows this session's reasoning as rows of the console, read from the session store";
  const thinkBtnHtml =
    `<button class="btn-think${thinkModeNow === "off" ? "" : " is-on"}${thinkModeNow === "auto" ? " is-auto" : ""}" data-think-thread="${esc(thread)}" type="button" title="${thinkTitle}">🧠</button>`;
  const cardActionsHtml =
    `<span class="job-actions">` +
    `<button class="btn-pin${state.anchorThread === thread ? " is-on" : ""}" data-pin-thread="${esc(thread)}" type="button" title="${state.anchorThread === thread ? "this card holds its place while anything above it grows — click to release" : "pin this card: hold its place on screen while other cards above it grow (one pin at a time)"}">\u{1F4CC}</button>` +
    thinkBtnHtml +
    `<button class="btn-max" data-max-thread="${esc(thread)}" type="button" title="${maximized ? "shrink this chat back into the list (Esc)" : "expand this chat to fill the window (Esc to close)"}">${maximized ? "\u2921" : "\u2922"}</button>` +
    `<button class="btn-clear-thread" data-clear-thread="${esc(thread)}" type="button" title="forget this agent session — removes its turns and transcript from the panel (the worktree it made stays on disk)">✕</button>` +
    `</span>`;
  const cwdHtml = cwdLine
    ? `<div class="job-cwd" title="${esc(cwdTitle)}">` +
      `<span class="cwd-label">cwd</span>` +
      `<span class="cwd-path mono">${esc(tailPath(cwdLine))}</span>` +
      (runIdShort
        ? `<span class="cwd-run mono" title="the gateway run this card is attached to — ${esc(latest.runId)}">run ${esc(runIdShort)}</span>`
        : "") +
      (cwdRow && cwdHere && cwdRow !== cwdHere
        ? `<span class="cwd-row mono" title="the worktree row this agent is filed under">row ${esc(tailPath(cwdRow, 2))}</span>`
        : "") +
      threadNameHtml +
      renameBtnHtml +
      "</div>"
    : "";
  // A run has no process to exit. The pool maps run status onto 0/1 so the old CLI card keeps
  // rendering, but printing "exit 0" for it reads as if a child process came and went — answer
  // "what happened" instead. A legacy CLI turn still has a real exit code worth showing.
  const outcome = latest.runId
    ? `${latest.status}${latest.exitCode && latest.exitCode !== 0 ? ` · exit ${latest.exitCode}` : ""}`
    : `exit ${latest.exitCode ?? "?"}`;
  // No clock here while a turn runs: the turn head already says "turn 2 - running 12s", and a second
  // counter a few lines above the reply box only pushed the box down.
  const foot = turnLive(latest)
    ? ""
    : latest.revived
      // Rebuilt from the gateway's session store, so there was never a process here: "exit ?" and
      // "0s" would both describe a run that did not happen in this panel. Say when it was last used.
      ? `<span class="mono dim">revived · last active ${esc(relTime(latest.startedAt))} ago</span>`
      : `<span class="mono dim">${esc(outcome)} · ${esc(elapsed(latest))}${latest.tokens?.total ? ` · tokens ${fmtTok(latest.tokens.total)}` : ""}${latest.error ? ` · ${esc(latest.error)}` : ""}</span>${turnRetryHtml(latest, thread)}`;
  // The card's two lists: the thread's deliveries first, the recorded write_file artifacts only where no delivery
  // names the same file. public/core/card-deliverables.js owns the merge; this line is the card's only read of it.
  const artSplit = cardDeliverableSplit(conv);
  // A glow, not a count: the same signal a wave's task line carries. It reads THIS conversation's own seen mark, so
  // opening the card's popup clears it and opening the header list does not.
  const sessionNew = Boolean(window.wtDeliverScopes?.hasNew(`session:${thread}`));
  // The page this card is showing, sliced by the one module that owns the arithmetic. The pager's count, the arrows'
  // disabled ends and this strip are three readings of ONE range; they used to be three copies of the same sums.
  const blocks = (() => {
    const r = wtTurnFold.range(turns.length, wtTurnFold.offset(state, thread, turns.length));
    return { ...r, html: "" }; // filled below, once the question's one place is known
  })();
  const pages = blocks.pages;
  // Starred turns are repeated above the page — still accordions, and still present in their own
  // page, so pinning never moves a turn out from under its history.
  const pinned = turns.filter((t) => state.pinnedTurns.has(t.id));
  // ---- the question's ONE place ------------------------------------------------------------------------------------
  // A clarify question is drawn exactly once per card, and never behind the pager or under a fold:
  //   * its own turn is on the page  -> that turn block draws it;
  //   * the turn is pinned instead   -> the pinned copy draws it (the page does not have it);
  //   * the reader is on another page and the turn is not pinned -> the card draws an off-page block above the page,
  //     naming the turn it came from, so the question is still in the turn output rather than only in the header.
  // Measured on row #277: a parked turn the reader had folded drew no question at all, and the badge was the only cue.
  const pageTurns = turns.slice(blocks.start, blocks.end);
  const pageIds = new Set(pageTurns.map((t) => t.id));
  const pinnedIds = new Set(pinned.map((t) => t.id));
  // ---- the cards the STORE holds that no turn here draws -----------------------------------------------------------
  // ONE SOURCE, TWO SURFACES. The Clarify popup lists the persisted store; this card draws the job records. They can
  // disagree (a turn trimmed by a restart, a run that raised two prompts where the record keeps only the last, a
  // settle that left both `question` and `questionDone`), and the reader is then shown a waiting card with nowhere
  // to answer it. Every card the store still holds for this thread which no turn above draws is taken from here,
  // keyed by the gateway's prompt id. The list is the same one the popup counts (public/clarify-history.js
  // `clarifyOpenCards`/`clarifyUnplacedCards`, fed by routes/clarify-history.js), so the two read one answer.
  const unplacedCards = (() => {
    if (typeof clarifyOpenCards !== "function" || !window.wtClarifyCards) return [];
    const held = [...clarifyOpenCards(conv.thread), ...(typeof clarifyUnplacedCards === "function" ? clarifyUnplacedCards(conv.thread) : [])];
    const drawn = window.wtClarifyCards.drawnIds(turns);
    return held.filter((c) => !drawn.has(window.wtClarifyCards.idOf(c)));
  })();
  // WHERE each of those cards is drawn, by the turn its `jobId` names. A card whose turn is ON this board belongs
  // in that turn, even when the page's own copy of the turn lost the ask: a job record restored from disk carries
  // `questionDone` and not `question`, and a copy the page has not refreshed yet carries neither. Only a card whose
  // turn is NOT on the board keeps the fallback box at the top, with the turn named as gone - the cases that box was
  // built for. The reader's complaint (queue row 1122) is exactly the other case: a live ask drawn at the top of the
  // console while its own turn sat three lines below with nothing in it.
  const storePlace = (() => {
    if (typeof window.wtClarifyCards?.byTurn !== "function") return { placed: new Map(), gone: unplacedCards };
    return window.wtClarifyCards.byTurn(unplacedCards, turns);
  })();
  const storeAskFor = (t, copy = "") =>
    (storePlace.placed.get(String(t.id)) || [])
      .map((c) => {
        // LIVENESS IS DECIDED ONCE, HERE, FROM THE CARD. The body is built by `storeCardTurn` from that one decision
        // and the card's own fields; the job record is never spread over it, so a settled job cannot make a live
        // card's body say "the turn ended (done)" under a live header.
        const live = String(c.state || "") === "open";
        const storeTurn = storeCardTurn(c, conv.thread, live);
        return live ? questionPrompt(storeTurn, `${copy}@turn`) : questionEnded(storeTurn, `${copy}@turn`);
      })
      .join("");
  const askFor = (t, copy = "") => questionPrompt(t, copy) + questionAnswered(t) + storeAskFor(t, copy);
  const away = turns.filter(
    (t) => !pageIds.has(t.id) && !pinnedIds.has(t.id) && ((t.question && !t.questionDone) || storePlace.placed.has(String(t.id))),
  );
  const awayHtml = away.length
    ? `<div class="turn-question-away">${away
        .map((t) => `<div class="tqa-head mono" title="this turn is on another page of this thread - the question is drawn here until it is answered">turn ${turnSeqOf(t)} of this thread · not on the page you are reading</div>${questionPrompt(t, "away")}${storeAskFor(t, "away")}`)
        .join("")}</div>`
    : "";
  const unplacedHtml = storePlace.gone.length
    ? `<div class="turn-question-unplaced">${storePlace.gone
        .map((c) => {
          const id = window.wtClarifyCards.idOf(c);
          // No turn on this board holds this card: the turn that asked it was trimmed by a restart, or the reader's
          // card was cleared and the job with it. That is the one case this box is for, and the sentence says so.
          const live = String(c.state || "") === "open";
          const label = window.wtClarifyCards.turnLabel(c, turns);
          const why = live ? "the turn that asked it is no longer on this board"
            : String(c.cardWhy || c.closedWhy || "the turn that asked it is no longer on this board");
          const asked = c.askedAt ? ` · asked ${relTime(c.askedAt)} ago` : "";
          const head = `${label}${asked} · ${why}`;
          const storeTurn = storeCardTurn(c, conv.thread, live);
          const body = live ? questionPrompt(storeTurn, "@store") : questionEnded(storeTurn, "@store");
          return `<div class="tqu-head mono" title="${esc(head)}">${esc(head)}</div><div class="tqu-card" data-question-unplaced="${esc(id)}">${body}</div>`;
        })
        .join("")}</div>`
    : "";
  // ---- the approval box's ONE place --------------------------------------------------------------------------------
  // The same three cases, for the same reason, on the other park a turn can hold (row #286). The box and the record it
  // leaves are drawn by the turn block in every shape, so this only decides WHICH block: the turn's own copy while the
  // turn is on the page, the pinned copy when the turn is pinned and off the page, otherwise a block at the top of the
  // card naming the turn. Only a park still WAITING is pulled up here: a decided record is a trace and stays with the
  // turn it belongs to instead of following the reader across pages.
  const parkFor = (t, copy = "") => approvalPrompt(t, copy) + approvalDecided(t);
  const approvalsAway = turns.filter((t) => t.approval && !pageIds.has(t.id) && !pinnedIds.has(t.id));
  const approvalsAwayHtml = approvalsAway.length
    ? `<div class="turn-approval-away">${approvalsAway
        .map((t) => `<div class="taa-head mono" title="this turn is on another page of this thread - the approval it is parked on is drawn here until it is answered">turn ${turnSeqOf(t)} of this thread · not on the page you are reading</div>${parkFor(t, "away")}`)
        .join("")}</div>`
    : "";
  blocks.html = pageTurns.map((t, i) => turnBlock(conv, t, blocks.start + i, "", taskLink, askFor(t), parkFor(t))).join("");
  const pinnedHtml = pinned.length
    ? `<div class="pinned-turns">
        <div class="pinned-head mono"><span>\u2605 pinned</span><span class="dimmer">${pinned.length} of ${turns.length}</span></div>
        ${pinned.map((t) => turnBlock(conv, t, turns.indexOf(t), wtTurnFold.PIN, taskLink, pageIds.has(t.id) ? "" : askFor(t, wtTurnFold.PIN), pageIds.has(t.id) ? "" : parkFor(t, wtTurnFold.PIN))).join("")}
      </div>`
    : "";
  const pager = pages > 1
    ? `<span class="turn-pager" title="turns ${blocks.start + 1}–${blocks.end} of ${turns.length} — page through them here">` +
      `<button type="button" class="pager-btn" data-turn-page="older" data-thread-page="${esc(thread)}"${blocks.offset >= pages - 1 ? " disabled" : ""} title="older turns">\u25b2</button>` +
      `<button type="button" class="pager-btn" data-turn-page="newer" data-thread-page="${esc(thread)}"${blocks.offset === 0 ? " disabled" : ""} title="newer turns">\u25bc</button>` +
      `<span class="pager-n mono">${blocks.start + 1}–${blocks.end} / ${turns.length}</span>` +
      `</span>`
    : "";
  const jumped = state.jumpThread && state.jumpThread.thread === thread && Date.now() < state.jumpThread.until ? " jump" : "";
  const zoom = state.consoleZoom.get(thread);
  const sizeVars = zoom ? `--term-size:${zoom}px` : "";
  // The pill the reader already knows, for a card this panel has no line to. It still reads "not-running" — that is
  // the state, and the press is the same press: pick this up. What differs is behind the click. This one asks the
  // gateway about the run it lost BEFORE starting anything: still live -> the card re-attaches to that run and
  // steers it again; ended -> the run's own result is adopted; forgotten -> the card settles honestly and the thread
  // is continued, which is the pick-up that was asked for. It is only drawn while the run may still exist; once the
  // gateway has said it has no record of it (runGone) there is nothing left to ask, and the ordinary pill stands.
  // An `unknown` card (queue row 1207) is the same press for the opposite reason: the panel has never had an answer
  // about that run, so the card holds no tree and offers the question rather than a new turn on top of a run that
  // may still be alive.
  const runMayStillExist = (latest.status === "interrupted" || latest.status === "unknown") && Boolean(latest.runId) && !latest.runGone;
  const detachedChip = runMayStillExist
    ? `<button type="button" class="pill pill-notrunning pill-reattach" data-reattach-job="${esc(latest.id || thread)}" title="${esc(
        latest.status === "unknown"
          ? `unresolved: this panel has not been told whether run ${latest.runId} is alive, so this card holds no tree. Click to ask the gateway: still live -> the card re-attaches to that run and can steer it again; ended or forgotten -> the card settles on the gateway's own answer.`
          : `not running: this panel lost its line to run ${latest.runId}, which may still be going in the gateway - click to pick this up. Still live: the card re-attaches to that run and can steer it again. Ended: the run's result is adopted. Forgotten: the card settles as interrupted and this thread is continued.`,
      )}">${latest.status === "unknown" ? "unresolved" : "not-running"}<span class="pill-again" aria-hidden="true">\u21bb</span></button>`
    : "";
  // A finished agent is not a stopped one, and the reader asked for the difference: when the card's latest turn is
  // exactly `done` the pill reads COMPLETE in the panel's green and carries no refresh glyph, because nothing here is
  // being resumed. Same pill, same place, same size — a word, a colour, and a press that queues one ask for the board
  // assistant instead of nudging the agent that already finished. Every other status keeps the pill it has today, word
  // for word: `failed` stays "exited", `cancelled`/`interrupted`/lost stay "not-running", and the re-attach pill's own
  // path is untouched.
  const completeChip = latest.status === "done"
    ? `<button type="button" class="pill pill-complete" data-complete-ask="${esc(latest.id || thread)}" title="${esc(
        `done · ${elapsed(latest)} — click to queue one ask for the board assistant: whether this really is complete (the commits, the PR, the report) and what has to happen next for this worktree. Nothing is sent to this agent.`,
      )}">complete</button>`
    : "";
  const hotFlash = state.hotFlash.thread === thread && Date.now() < state.hotFlash.until;
  return `<div class="job${collapsed ? " collapsed" : ""}${maximized ? " maximized" : ""}${jumped}${hotFlash ? " hot-flash" : ""}" data-thread="${esc(thread)}" data-id="${esc(thread)}" data-sig="${esc(conversationSignature(conv))}"${sizeVars ? ` style="${sizeVars}"` : ""}>
    <div class="job-head" data-toggle="${esc(thread)}" title="${collapsed ? "expand" : "minimize"} this conversation">
      <span class="agent-glyph" title="a Hermes agent session — ⧉ marks an agent row">\u29c9</span>
      <span class="chev">${collapsed ? "\u25b8" : "\u25be"}</span>
      ${runningNow
        ? `<span class="pill pill-running" title="${esc(running ? `running ${elapsed(latest)}` : `this turn is ${latest.status}, but subagents it started are still running`)}">running</span>`
        : completeChip ||
          detachedChip ||
          `<button class="pill pill-notrunning pill-continue${latest.status === "failed" ? " is-failed" : ""}" data-continue-thread="${esc(thread)}" type="button" title="${esc(
            `${latest.status} · ${elapsed(latest)}${latest.error ? ` · ${latest.error}` : ""} — click to send this agent "${CONTINUE_TEXT}" and start its next turn`,
          )}">${latest.status === "failed" ? "exited" : "not-running"}<span class="pill-again" aria-hidden="true">\u21bb</span></button>`}
      ${livePulseHtml(latest)}
      ${stuckChipHtml(latest)}
      ${steerChipHtml(latest)}
      ${latencyChipHtml(latest)}
      ${landingBoxChipHtml(latest)}
      ${gatewayProfileChipHtml(latest)}
      ${whenHtml}
      ${waitingApproval ? `<button class="sig sig-approval" data-approval-jump="${esc(waitingApproval.id)}" title="this agent is blocked on an approval — click to answer it">waiting on you →</button>` : ""}
      ${runApproval && !waitingApproval && !parkedNow(latest) ? `<span class="sig sig-approval" title="this run is parked on a flagged command — answer it in the card below">waiting on approval</span>` : ""}
      ${runQuestion ? `<button type="button" class="sig sig-question" data-question-jump="${esc(thread)}" title="the agent stopped to ask you something — click to jump to its question box">waiting on your answer →</button>` : ""}
      ${titleHtml}
      ${meta ? `<span class="mono dim">${esc(meta)}</span>` : ""}
      ${artSplit.files.length ? `<button type="button" class="btn-artifacts${sessionNew ? " has-new" : ""}" data-artifacts="${esc(thread)}" data-artifacts-kind="file" title="${artSplit.files.length} file deliverable(s) this agent handed back - click to open one, copy its path or remove it from this list">\u{1F4C4} ${artSplit.files.length}</button>` : ""}
      ${artSplit.urls.length ? `<button type="button" class="btn-artifacts${sessionNew ? " has-new" : ""}" data-artifacts="${esc(thread)}" data-artifacts-kind="url" title="${artSplit.urls.length} link deliverable(s) this agent handed back - click to open one in a new tab, copy it or remove it from this list">\u{1F517} ${artSplit.urls.length}</button>` : ""}
      ${pager}
      <span class="spacer"></span>
      ${latest.yolo ? '<span class="pill yolo" title="this run was started with the --yolo flag (auto-approve, no prompts). The panel does not send it: approvals still come to this card.">yolo</span>' : ""}
      ${homeless ? `<button class="btn-attach" data-attach-toggle="${esc(thread)}" type="button" title="attach this agent to a worktree — it then lives under that row">\u2935 attach</button>` : ""}
      ${cwdLine ? "" : threadNameHtml + renameBtnHtml}
      ${cardActionsHtml}
    </div>
    ${cwdHtml}
    ${collapsed ? `<div class="job-preview mono" data-preview="${esc(thread)}">${jobPreviewHtml(latest)}</div>` : ""}
    ${homeless ? `<div class="attach-row" data-attach-row="${esc(thread)}" hidden>
      <span class="dimmer mono">attach to</span>
      <select data-attach-path="${esc(thread)}"></select>
      <button class="btn-attach-go" data-attach-go="${esc(thread)}" type="button">Attach</button>
    </div>` : ""}
    ${artSplit.files.length ? artifactsPopHtml(thread, artSplit.files, state.openArtifacts.get(thread)?.kind !== "url" ? state.openArtifacts.get(thread) : null, "file") : ""}
    ${artSplit.urls.length ? artifactsPopHtml(thread, artSplit.urls, state.openArtifacts.get(thread)?.kind === "url" ? state.openArtifacts.get(thread) : null, "url") : ""}
    <div class="job-body">
      ${approvalsAwayHtml}
      ${unplacedHtml}
      ${awayHtml}
      ${pinnedHtml}
      ${blocks.html}
      ${queueRows ? `<div class="ghost-turns">${queue
        .map((q) => ghostTurnHtml(thread, q, queuedEditFor(thread), !threadBusy(thread) && !childrenStillOut))
        .join("")}</div>` : ""}
      ${foot ? `<div class="job-foot">${foot}</div>` : ""}
      <div class="reply">
        <div class="reply-wrap">
          <div class="attach-chips" data-chips="${esc(thread)}">${attachmentChipsHtml(thread)}</div>
          <!-- A chip needs an inline atom, and a textarea cannot hold one: this box is contenteditable and
               the chip is a non-editable span inside it. Nothing changes for the reader — Enter, Ctrl+Enter,
               Shift+Enter, the ↑/↓ recall and the draft restore are the same gestures — and every reader of
               its text goes through readBox(box) (board/paste-chips.js), which gives a chip's own text back
               in place. The placeholder moved to data-ph, because :empty draws it on a div. -->
          <div class="reply-box chipbox${queueInFlight ? " queued-waiting" : ""}" contenteditable="${queueInFlight ? "false" : "true"}" role="textbox" aria-multiline="true"
            ${queueInFlight ? 'aria-readonly="true"' : ""} data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" autocomplete="off"
            data-reply="${esc(thread)}" data-chipbox="reply:${esc(thread)}" data-rows="2" spellcheck="false"
            data-ph="${esc(queueInFlight ? queueWaitPhrase() : idlePh)}" data-ph-idle="${esc(idlePh)}"></div>
          <div class="reply-actions">
            ${canSteer
              ? `<button class="btn-reply btn-steer-primary" data-steer="${esc(steerTurnFor.id)}" type="button" title="${inDelegate ? "send this into the running turn (Ctrl+Enter) - it waits for delegate_task to return, and if the turn ends first it comes back to this box unsent" : "send this into the running turn (Ctrl+Enter) - the agent reads it at its next tool boundary and the turn carries on"}">Steer turn</button>`
              : running
                // A live turn the gateway will not take a steer for right now — parked on an approval, past its last
                // tool boundary, or a run the gateway no longer has. No press at all: Queue reply holds text for the
                // next turn, and Cancel turn is the other thing this state can be given (docs/steer-refusal.md §2.2).
                ? ""
                : `<button class="btn-reply" data-thread="${esc(thread)}" type="button" title="${childrenStillOut ? "send this as the next turn now - the subagents this thread started are still out, and Enter holds it until they finish instead" : "send this as the next turn (Enter)"}">Send reply</button>`}
            ${running || childrenStillOut || queueHeld || queueInFlight
              ? `<button class="btn-queue" data-queue-reply="${esc(thread)}" type="button"${queueInFlight ? ' disabled aria-disabled="true"' : ""} title="${queueInFlight ? "this press is still landing - your reply goes out when this turn finishes, so a second press is the same press" : running ? "hold this reply and send it the moment the current turn finishes (Enter)" : "hold this reply until the subagents this thread started have finished, so the parent is not talking over them (Enter)"}">Queue reply</button>`
              : ""}
            ${queued ? `<span class="queue-note mono" data-queue-wait="${esc(thread)}" title="${esc(queuedTitle)}">${queueInFlight ? "queued, waiting" : `${queued} queued`}</span>` : ""}
            ${running ? `<button class="btn-cancel" data-id="${esc(runningTurn.id)}" type="button" title="cancel the run this agent is in the middle of">Cancel turn</button>` : ""}
          </div>
        </div>
        <div class="job-stats-slot" data-stats="${esc(thread)}">${statsRowHtml(latest, thread)}</div>
        ${pendingSteer
          ? `<div class="reply-note mono" data-pending-steer="${esc(thread)}" title="the turn ended before the gateway could read your steer at a tool boundary. It is in the box above, unsent — send it to continue on the same thread.">⇢ that steer missed the turn — it is in the box, unsent</div>`
          : ""}
        <div class="reply-row">
          <span class="warnline" data-reply-warn="${esc(thread)}"></span>
        </div>
      </div>
    </div>
  </div>`;
}

function jobHtml(j) {
  return conversationHtml({ thread: j.thread || j.id, turns: [j], first: j, latest: j });
}

// Rebuilding the unattached list is cheap but not free; anything that makes several rows appear at
// once (a boot pass, a discovery sweep) should coalesce into one repaint.
let jobsRefreshQueued = false;
function queueJobsRefresh() {
  if (jobsRefreshQueued) return;
  jobsRefreshQueued = true;
  requestAnimationFrame(() => {
    jobsRefreshQueued = false;
    renderJobs();
  });
}

// Rebuilding every card is the most expensive thing this page does, and a burst of job events (a spawn
// fanning out, several agents finishing at once) used to trigger it several times per frame. Coalesce
// to one rebuild per animation frame — the work is identical, only the count changes.
let renderJobsQueued = false;
let renderJobsQuietTimer = null;
let renderJobsQuietSince = 0;

// A rebuild walks every job to compute its list signature (~110ms for a board of 90 jobs) even when
// it ends up writing nothing. That work must not sit in the same frame as the keystroke the reader is
// waiting on, so while a text field has focus the rebuild is held for a short quiet window and the
// burst collapses into one. The window is bounded: a long typing run still sees the board refresh.
function activeTextInput() {
  const el = document.activeElement;
  if (!el || el.offsetParent === null || el.disabled || el.readOnly) return false;
  const tag = el.tagName;
  if (tag !== "INPUT" && tag !== "TEXTAREA" && !el.isContentEditable) return false;
  return !["checkbox", "radio", "button", "submit", "file", "range", "hidden"].includes(String(el.type || "").toLowerCase());
}

function scheduleRenderJobs() {
  if (activeTextInput()) {
    const now = Date.now();
    if (!renderJobsQuietSince) renderJobsQuietSince = now;
    const waited = now - renderJobsQuietSince;
    if (waited >= 500) {
      renderJobsQuietSince = 0;
      if (renderJobsQuietTimer) { clearTimeout(renderJobsQuietTimer); renderJobsQuietTimer = null; }
      // The board has been held long enough: flush once, then start a fresh quiet window.
      renderJobs();
      return;
    }
    if (renderJobsQuietTimer) clearTimeout(renderJobsQuietTimer);
    renderJobsQuietTimer = setTimeout(() => {
      renderJobsQuietTimer = null;
      renderJobsQuietSince = 0;
      scheduleRenderJobs();
    }, 120);
    return;
  }
  if (renderJobsQuietTimer) {
    clearTimeout(renderJobsQuietTimer);
    renderJobsQuietTimer = null;
    renderJobsQuietSince = 0;
  }
  if (renderJobsQueued) return;
  renderJobsQueued = true;
  requestAnimationFrame(() => {
    renderJobsQueued = false;
    renderJobs();
  });
}

// THE HOT AGENT LANDING'S ANCHOR. While the ring is on a turn, every render pass that has just re-placed the cards
// asks the landing to re-aim, so a repaint that moves the card by a screenful is corrected in the same pass rather
// than at the next 100ms sample - or not at all, once the ring's own window has closed. The landing clears the hook
// when it stops, and the deadline is checked here too, so a stale hook can never outlive the ring.
function reaimHotHit() {
  const hit = state.haHit;
  if (!hit || !hit.thread || !(Date.now() < hit.until)) return;
  if (typeof globalThis.wtHotAim === "function") globalThis.wtHotAim();
}

// ONE GROUP OF THE UNATTACHED CARD (queue row 1620): a fold line carrying the count, then the cards. The line is a real
// button, so it opens from the keyboard like every other control here, and a folded group hides its cards with the
// group's own attribute rather than removing them - a fold must never throw away a console the reader has scrolled, and
// the press repaints the same content.
function unattachedGroupHtml(name, list, { folded = false, head = "", title = "" } = {}) {
  if (!list.length) return "";
  const caret = folded ? "\u25b8" : "\u25be";
  return (
    `<div class="job-group" data-group="${esc(name)}"${folded ? ' data-folded="1"' : ""}>` +
    `<button type="button" class="job-group-head" data-fold-group="${esc(name)}" title="${esc(title)}"><span class="chev">${caret}</span> ${esc(head)}</button>` +
    `${list.map(conversationHtml).join("")}` +
    `</div>`
  );
}

// THE HEAD'S "show archived" CONTROL, CREATED WHEN THERE IS SOMETHING TO SHOW. It sits beside Clear finished in the
// card's own head and carries the count, so the reader can see what is behind it without opening anything, and it is
// removed the moment the last archived card goes (a control over nothing is worse than no control). Pressing it is the
// only thing that draws an archived card again: the record was never deleted, this page simply stopped drawing it.
function paintArchivedToggle(count) {
  const head = document.querySelector('#agents .project-head[data-toggle-fixed="agents"]');
  if (!head) return;
  const showing = state.showArchived === true;
  let button = head.querySelector("[data-archived-toggle]");
  if (!count) {
    if (button) button.remove();
    return;
  }
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.dataset.archivedToggle = "1";
    const clear = head.querySelector("#btn-clear-jobs");
    if (clear) clear.before(button);
    else head.append(button);
  }
  button.textContent = `${showing ? "Hide" : "Show"} archived (${count})`;
  button.title = showing
    ? "hide the archived cards again - they are kept, and this only stops drawing them"
    : `draw the ${count} archived card${count === 1 ? "" : "s"} again: finished agents whose tree is gone and whose last turn ended longer ago than the archive window. Nothing was deleted`;
}

function renderJobs() {
  // The reader's corner gesture is holding a console in the unattached list: this rebuild replaces every card in it,
  // and the box under their pointer with them. The release asks for the repaint back (public/core/console-grip.js end).
  // public/app.js declares outGripLive / outGripDefer on the page's one global scope; `?.` keeps a bench that evaluates
  // this file alone from throwing on a gesture it does not have.
  if (globalThis.outGripLive?.()) {
    globalThis.outGripDefer?.();
    return;
  }
  // Only unattached agents live here now: anything created in a worktree is listed under that
  // worktree's row, so this panel is the "homeless" workspace (project-root runs, pending spawns,
  // agents whose worktree was removed).
  // The assistant's thread is a conversation but not a board agent: it is counted on neither side of
  // "unattached / in worktrees", and it is rendered only inside its floating panel.
  const boardConvs = conversations().filter((c) => !assistantSessionFor(c.thread));
  // The assistant's thread is not a board agent and must not be drawn in #jobs. The layout pass used to find its card
  // in #jobs and in a row, keep the row copy and warn "dropped a duplicate card" on every load (panel-assistant-3/5).
  // Both lists the panel draws are filtered; the assistant's card is rendered only inside its floating panel.
  //
  // THE CARD'S THREE GROUPS (queue row 1620). Every homeless conversation the page holds - the ARCHIVED ones included,
  // because the head's control has to say how many are behind it - is split by the store's own stamps
  // (public/app.js unattachedGroupOf reads `releasedAt` and `archivedAt`, which lib/jobs.js measured):
  //
  //   open       drawn first, card for card, exactly as this list has always drawn them
  //   released   ONE COLLAPSED ROW carrying the count of finished agents whose tree is gone, then their cards
  //   archived   drawn only while the reader has pressed "show archived": a released card whose last turn ended
  //              longer ago than the archive window. The RECORD is untouched; this list just stops drawing it.
  //
  // Ownership still decides membership before any of this: a card a tree claims is on that tree's row and never
  // reaches this list at all (public/board/worktrees.js isHomelessConv), so the archive can only ever hide a card
  // whose tree is gone.
  const groups = { open: [], released: [], archived: [] };
  const homeless = allConversations()
    .filter((c) => !assistantSessionFor(c.thread))
    .filter((c) => isHomelessConv(c));
  for (const c of homeless) (groups[unattachedGroupOf(c)] || groups.open).push(c);
  const showArchived = state.showArchived === true;
  const convs = [...groups.open, ...groups.released, ...(showArchived ? groups.archived : [])];
  // A card whose tree the list has not named YET: no scan has completed in this process, so the page cannot say the
  // agent is unattached - its owner is a path the list has simply not reached (state/treeList.completedAt is the gate;
  // see isHomelessConv). They are drawn in their own group, above the unattached list and counted apart from it,
  // because "waiting for the first scan" and "unattached" are different statements and only the second one is a claim
  // about the work. A cached first paint has these resolved before the reader looks: the tree list arrives with the
  // rows, not after them.
  const pending = pendingScanConversations().filter((c) => !assistantSessionFor(c.thread));
  const listed = pending.length ? [...pending, ...convs] : convs;
  // Counted against the page's own set: `homeless` above is the whole box (archived cards included, so the head could
  // count them), while `boardConvs` is what this page treats as agents - subtracting one from the other read "-1 in
  // worktrees" the first time the two disagreed.
  const nested = boardConvs.length - homeless.filter((c) => showArchived || !agentArchived(c.latest)).length - pending.length;
  for (const id of [...state.collapsedJobs]) if (!allConversations().some((c) => c.thread === id)) state.collapsedJobs.delete(id);
  // Forgetting a cleared job's explicit turn state keeps the map from growing forever — and the module owns which
  // keys belong to which turn (a pinned copy prunes on the turn it was cloned from) and a cleared thread's page.
  const live = new Set([...state.jobs.keys()]);
  const threads = new Set([...state.jobs.values()].map((j) => j.thread || j.id));
  wtTurnFold.prune(state, { turnIds: live, threads });
  // ...and for a height the reader dragged on a console whose turn has left the board. A turn's thread going away is
  // the same event (the thread's turns go with it), so the turn id is the key that decides.
  pruneOutHeights(live);
  // The list is rebuilt wholesale, so remember where every open transcript was and put it back:
  // a `jobs` event must not cost the reader their place in an agent they are reading.
  //
  // This panel sits ABOVE the board, so its height is in front of everything the reader is looking at: a wholesale
  // rebuild that changes it (or a page that shrinks under a reader parked at the bottom) clamps their scroll and the
  // content above is gone for good. Hold the page position across the rebuild, and hand the sweep an anchor so the
  // board below follows it like it does for every other render path.
  const pageY = window.scrollY;
  const anchor = captureBoardAnchor();
  // A snapshot merges every job in and asks for this list again even when nothing a card DRAWS has moved — and `#jobs`
  // is appended to by each run's own stream, so a card that is streaming holds lines no snapshot carries. Rebuilding
  // the list from that content replaces the card node for nothing: the console, the thinking block and the reader's
  // place in both come back as new nodes. So the markup is only written when the set of cards, or any card's own
  // signature, has moved. A card whose run is alive therefore keeps its node through a resync, and a card that is
  // genuinely dead changes signature (its status, its run, its ownership) and is rebuilt exactly as before.
  const listSig = `${listed.map((c) => `${c.thread}:${conversationSignature(c)}`).join("|")}#${groups.open.length}|${groups.released.length}|${groups.archived.length}#${state.releasedOpen ? "r1" : "r0"}#${pending.length}`;
  const sameList = listSig === state.jobsListSig && $("jobs").querySelectorAll(".job[data-thread]").length === listed.length;
  state.jobsListSig = listSig;
  if (!sameList) {
    // The list is rebuilt wholesale, so remember where every open transcript was and put it back:
    // a `jobs` event must not cost the reader their place in an agent they are reading.
    //
    // This panel sits ABOVE the board, so its height is in front of everything the reader is looking at: a wholesale
    // rebuild that changes it (or a page that shrinks under a reader parked at the bottom) clamps their scroll and the
    // content above is gone for good. Hold the page position across the rebuild, and hand the sweep an anchor so the
    // board below follows it like it does for every other render path.
    const prevScrolls = captureScrolls($("jobs"));
    // These cards are rebuilt from scratch, so a selection standing in one is recorded and put back on the new nodes.
    const heldSelection = captureCardSelection();
    // And so is the caret: without this, typing in an unattached card's reply box ended the moment anything about the
    // job list changed - the box was replaced under the reader and focus fell to the page.
    const typing = captureTyping($("jobs"));
    const holder = document.createElement("div");
    // The pending group keeps its own shape; the open cards draw exactly as they always have; the released and archived
    // groups are one fold line each, so the card's head no longer reads as a pile of finished agents (row 1620).
    const pendingHtml = pending.length
      ? `<div class="job-pending" data-pending="${pending.length}"><p class="empty">Waiting for the first scan: ${pending.length} agent${pending.length === 1 ? "" : "s"} whose tree the list has not named yet. Not unattached - the tree list is still arriving.</p>${pending.map(conversationHtml).join("")}</div>`
      : "";
    const releasedHtml = unattachedGroupHtml("released", groups.released, {
      folded: !state.releasedOpen,
      head: `${groups.released.length} released · completed agents whose tree is gone`,
      title: "finished agents whose worktree was released - press to show or hide them. Nothing here is waiting on you",
    });
    const archivedHtml = showArchived
      ? unattachedGroupHtml("archived", groups.archived, {
          head: `${groups.archived.length} archived · kept, never deleted`,
          title: "finished agents whose tree is gone and whose last turn ended longer ago than the archive window. The record and its transcript are kept",
        })
      : "";
    holder.innerHTML = listed.length
      ? `${pendingHtml}${groups.open.map(conversationHtml).join("")}${releasedHtml}${archivedHtml}`
      : `<p class="empty">No unattached agents${nested ? ` — ${nested} agent${nested === 1 ? "" : "s"} listed under their worktree rows` : ""}${groups.archived.length ? ` · ${groups.archived.length} archived` : ""}.</p>`;
    // The list is rebuilt on every arrival, and a card that comes back with the same rows keeps those rows' NODES: a
    // fresh node for an unchanged turn is the jitter this landing is about (the console inside it is a new box at its
    // first line until a restore puts it back). The old cards are read before the swap; the rebuilt DOM is then moved
    // in as nodes rather than parsed again, so a carried row is not thrown away by a second parse.
    for (const freshCard of holder.querySelectorAll(".job[data-thread]")) {
      const oldCard = $("jobs").querySelector(`.job[data-thread="${CSS.escape(freshCard.dataset.thread)}"]`);
      if (oldCard) carryUnchangedTurns(oldCard, freshCard);
    }
    // The new list goes in BEFORE the old one comes out, and the two happen in one task with no layout read between
    // them: the container never shrinks, so the browser never clamps the page (a clamp is what the scroll restore
    // below was answering, one page write per arrival). `prepend` moves the nodes, so a carried row is not re-parsed.
    const oldKids = [...$("jobs").childNodes];
    $("jobs").prepend(...holder.childNodes);
    for (const node of oldKids) node.remove();
    // The rebuilt list's folded thought rows are fitted in the SAME task as the write, before anything below reads a
    // height: the page clamp, the scroll restores and the new-card jump all measure this list, and a row that folds
    // after they have read it moves the reader's line.
    fitThinkRows($("jobs"));
    restoreTyping($("jobs"), typing);
    // The panel above the board just changed height. This rebuild is one synchronous step, so a moved scroll is the
    // browser clamping the page (a shorter document pulls a reader parked at the bottom upward), never the reader
    // scrolling: put it back, then let the sweep hold the board's own anchor.
    if (window.scrollY !== pageY) {
      const maxY = Math.max(0, document.scrollingElement.scrollHeight - window.innerHeight);
      window.scrollTo({ top: Math.min(pageY, maxY) });
    }
    restoreScrolls($("jobs"), prevScrolls);
    applyStoredScrolls($("jobs"));
    for (const c of listed) restoreReplyDraft(c.thread);
    // After the drafts are back in their boxes, put the caret back in the one the reader was typing in - with
    // preventScroll, so a restore never drags the page to the box.
    restoreTyping($("jobs"), typing);
    restoreCardSelection(heldSelection);
    // Readers at the bottom stay at the bottom, readers scrolled up keep their line, and only genuinely new cards
    // jump to the newest output.
    restoreScrolls($("jobs"), prevScrolls);
    for (const c of listed) {
      if (state.collapsedJobs.has(c.thread)) continue;
      if (!prevScrolls.has(c.latest.id)) scrollThreadToBottom(c.thread);
    }
    // Their thinking blocks and any open picker have to be put back the way the row path does it: the blocks where the
    // reader had them, the picker under its control.
    settleScrolls($("jobs"));
    reaimHotHit();
  }
  scheduleBoardSweep(anchor);
  const running = listed.filter((c) => c.turns.some((t) => turnLive(t))).length;
  const folded = listed.filter((c) => state.collapsedJobs.has(c.thread)).length;
  const turns = boardConvs.reduce((n, c) => n + c.turns.length, 0);
  // THE COUNT LINE, AND EVERY NUMBER ON IT IS A GROUP'S CARD COUNT: the open cards drawn first, the folded released
  // group, and the archived cards while the reader is showing them. A chip never counts a card the list is not
  // drawing, which is the whole complaint this row answers - the old line said "2 unattached" over one live agent and
  // one card from a worktree released days before.
  $("agents-chips").innerHTML =
    `<span class="chip">${groups.open.length} unattached</span>` +
    (groups.released.length ? `<span class="chip">${groups.released.length} released</span>` : "") +
    (showArchived && groups.archived.length ? `<span class="chip">${groups.archived.length} archived</span>` : "") +
    // Counted apart from unattached on purpose: these are not a claim that the work has no tree, only that the list has
    // not finished arriving. The chip clears the moment the scan completes (or the cached list already named the tree).
    (pending.length ? `<span class="chip warn">${pending.length} waiting for the scan</span>` : "") +
    (nested ? `<span class="chip">${nested} in worktrees</span>` : "") +
    (turns > listed.length ? `<span class="chip">${turns} turns</span>` : "") +
    (running ? `<span class="chip warn">${running} running</span>` : "") +
    (folded ? `<span class="chip">${folded} minimized</span>` : "");
  paintArchivedToggle(groups.archived.length);
  const fold = $("btn-fold-jobs");
  if (fold) fold.textContent = listed.length && folded === listed.length ? "Expand all" : "Minimize all";
  paintAgentBadges();
  // A pending spawn target has to be re-applied here too — renderConversation bails out to renderJobs() whenever the
  // card did not exist yet.
  applyPendingFocus();
}

// Row badges ("⧉ 2 · 1 running") follow job events without rebuilding the table.
function paintAgentBadges() {
  for (const row of state.rows.values()) {
    const tr = document.querySelector(`tr.row[data-key="${CSS.escape(keyOf(row.project, row.path))}"]`);
    if (!tr) continue;
    // Inside the name cell's own flex row: appended to the <td> it lands after that row and drops onto a second
    // line, which made a row taller the moment an agent started in it.
    const cell = tr.querySelector("td.name > .name-line") || tr.querySelector("td.name");
    const existing = cell?.querySelector("[data-open-row]");
    const html = agentBadgeHtml(row);
    if (existing && !html) {
      existing.remove();
      continue;
    }
    if (!html) continue;
    if (existing) existing.outerHTML = html;
    else cell?.insertAdjacentHTML("beforeend", html);
  }
}

// ---- the delta's batch: ONE repaint for a burst of moved cards --------------------------------------------------
//
// A `delta` frame (lib/snapshot-delta.js) carries every card that moved, and the page applies each one through
// updateJob - the right path for a single `job` frame: one card, repainted where it stands. A BOOT or a reconnect
// delivers the WHOLE job list in one delta, and the per-card path then repaints the page once per card:
// renderConversation falls back to renderJobs() for a card whose row is collapsed, repaintAgentState walks every row
// and every project, and paintAgentBadges queries one `tr.row[data-key]` per row - on a board of 190 projects /
// ~400 rows that is ~80 (in the profile: 160) full passes over a 30k-node document inside one task.
//
// Measured on the seeded sandbox (2026-11-27, this branch): worst cold-load long task 15.7s, of which 13.4s was
// querySelector/querySelectorAll self time inside exactly these passes (the CDP profile attributes them to
// paintAgentBadges, repaintAgentState, refreshChips and paintRowChips, all called from updateJob's loop over the
// delta's jobs). The batch defers only the GLOBAL repaints - the list rebuild, the per-row/per-project sweeps, the
// landings - and runs them once at the flush; a card that IS on the page is still repainted in place by the same
// code the single-job frame goes through, and a card that is not gets no repaint of its own at all, because the
// flush's one rebuild draws it. Nothing here changes what is drawn, only how many times the identical work runs.
const jobsBatch = { active: false, listRender: false, projects: new Set(), landings: [] };

// The flush, run by the frame that applied the batch (public/settings.js applyJobDelta). One step does what the
// per-card calls used to sprinkle through the loop: the unattached list once, each owner row once, and the
// clarifications/approvals that arrived with the batch AFTER the cards that draw them are in the page.
function flushJobBatch() {
  if (!jobsBatch.active) return;
  jobsBatch.active = false;
  const { listRender, projects, landings } = jobsBatch;
  jobsBatch.listRender = false;
  jobsBatch.projects = new Set();
  jobsBatch.landings = [];
  if (listRender) renderJobs();
  for (const want of projects) {
    const row = [...state.rows.values()].find((r) => normPath(r.path).toLowerCase() === want);
    if (!row) continue;
    renderProjectRows(row.project);
    refreshChips(row.project);
  }
  for (const { kind, id, requestId } of landings) {
    if (kind === "question") {
      if (typeof landClarifyQuestion === "function") landClarifyQuestion(id, requestId);
    } else if (typeof landApprovalBlock === "function") landApprovalBlock(id, requestId);
  }
}

function updateJob(j, { scroll = false, batch = false } = {}) {
  jobsBatch.active = jobsBatch.active || batch;
  const prev = state.jobs.get(j.id);
  const statusChanged = !prev || prev.status !== j.status;
  // A question that has just arrived is a stop, not a line of output: the card can be pages down a long board, and
  // the only thing that used to change was a badge in the header. `landClarifyQuestion` brings the box to the reader
  // once per prompt, and only when it is not already on screen (public/app.js owns the scroll and the record).
  const askedNow =
    Boolean(j.question) &&
    (!prev?.question || String(prev.question.requestId || "") !== String(j.question.requestId || "") || prev.question.question !== j.question.question);
  // An approval that has just parked is the same kind of arrival, and gets the same landing (row #286): the box is
  // drawn by the turn block now, but it can still be pages down the board when the run stops.
  const approvalAskedNow =
    Boolean(j.approval) &&
    (!prev?.approval ||
      String(prev.approval.requestId || "") !== String(j.approval.requestId || "") ||
      String(prev.approval.command || "") !== String(j.approval.command || ""));
  // A parked approval appearing or being answered changes what the ROW badge and the project chip say,
  // and neither follows a status change (a run stays "running" through both). Without this the row kept
  // advertising "awaiting approval" after the question was answered.
  const approvalChanged =
    Boolean(prev?.approval) !== Boolean(j.approval) ||
    String(prev?.approvalDone?.choice || "") !== String(j.approvalDone?.choice || "") ||
    // An approval nobody answered replaces the box with a record line whose `choice` is empty on both sides, so
    // the expiry itself has to be compared or the card keeps the box it was just told to drop.
    Boolean(prev?.approvalDone?.expired) !== Boolean(j.approvalDone?.expired);
  const prevOwner = prev ? prev.ownerPath || null : null;
  const ownerChanged = (j.ownerPath || null) !== prevOwner;
  state.jobs.set(j.id, { ...prev, ...j });
  // No copy of `j.lines` into `state.jobLines` here: the record is what a turn without a buffer draws from
  // (`jobLines()`), and the only writer that needs a buffer of its own is `recordJobLine` — which seeds it from
  // this record for a turn that is still running. Copying it here retained the same 60 lines twice, once in the
  // record `/api/state` just delivered and once in the array nothing ever shrank.
  // A turn that has stopped has no more frames coming, so whatever either display buffer still holds is released:
  // a resumed, interrupted or failed run settles without a `result` line, and its card must not sit mid-paragraph.
  // The marching tail goes the instant the turn reads done - here, before the repaint, so no dot survives into the
  // settled card even for the one frame a rebuild takes (console.js marchEnd).
  if (statusChanged && !turnLive(j)) {
    flushTypeStream(j.id);
    marchEnd(j.id);
  }
  // One card, repainted where it stands — unless this call is part of a BATCH (the delta frame's whole-list apply,
  // see applyJobDelta): a card that is on the page is still repainted in place by the same code, and a card that is
  // NOT gets no repaint of its own at all, because the batch's flush rebuilds the list once instead. The per-card
  // fallback used to run renderJobs() (and with it paintAgentBadges over every row) once per card — the measured
  // cold-load freeze this file's batch comment describes.
  if (batch) {
    const threadId = j.thread || j.id;
    if (document.querySelector(`.job[data-thread="${CSS.escape(threadId)}"]`) || assistantSessionFor(threadId)) renderConversation(threadId, { scroll });
    else jobsBatch.listRender = true;
  } else {
    renderConversation(j.thread || j.id, { scroll });
  }
  if (askedNow) {
    // After the repaint, so the box that is landed on is the one this frame drew. In a batch that repaint may be the
    // flush's list rebuild, so the landing is queued to it; the assistant's own card is in the float (its body is the
    // scroller there), and the page-level helper reads whichever host holds it.
    if (batch) jobsBatch.landings.push({ kind: "question", id: j.thread || j.id, requestId: j.question?.requestId || "" });
    else if (typeof landClarifyQuestion === "function") landClarifyQuestion(j.thread || j.id, j.question?.requestId || "");
  }
  if (approvalAskedNow) {
    // The same landing, after the same repaint: an approval the reader never scrolled to is a turn that times out
    // while the amber box sits below the fold (row #286).
    if (batch) jobsBatch.landings.push({ kind: "approval", id: j.id, requestId: j.approval?.requestId || "" });
    else if (typeof landApprovalBlock === "function") landApprovalBlock(j.id, j.approval?.requestId || "");
  }
  // Starting or finishing a turn changes what the worktree rows should say about themselves.
  if (statusChanged || approvalChanged) {
    // repaintAgentState walks every row and every project; a batch runs it once, from the flush.
    if (!batch) repaintAgentState();
    // A queued reply goes out as soon as this thread has nothing running any more.
    const t = j.thread || j.id;
    if (!threadBusy(t)) void drainReplyQueue(t);
  }
  // Ownership decides which container the card belongs to — the unattached list or a worktree's
  // agents block. Repaint both sides the moment it changes (a spawn that starts out owned, a `-w`
  // tree appearing, an attach), instead of leaving the card where it was until the next snapshot.
  if (ownerChanged) {
    invalidatePanelMap();
    if (batch) {
      // The row repaints and the list rebuild are the flush's; reorderProjects and the hot bolt ride the flush's
      // repaintAgentState, so neither runs once per moved card.
      for (const from of new Set([prevOwner, j.ownerPath || null].filter(Boolean))) jobsBatch.projects.add(normPath(from).toLowerCase());
      jobsBatch.listRender = true;
    } else {
      scheduleRenderJobs();
      for (const from of new Set([prevOwner, j.ownerPath || null].filter(Boolean))) {
        const want = normPath(from).toLowerCase();
        const row = [...state.rows.values()].find((r) => normPath(r.path).toLowerCase() === want);
        if (!row) continue;
        renderProjectRows(row.project);
        refreshChips(row.project);
      }
      reorderProjects();
    }
  }
  // …and the HOT AGENTS bolt, which is the same list read the other way: a turn starting makes it appear, a turn
  // ending takes it away, and neither should wait for the next tick. (In a batch the flush's repaintAgentState
  // repaints it once.)
  if (!batch) paintHotButton();
}

// What the card actually draws. If none of this changed, the DOM does not need rebuilding — and
// rebuilding is what used to throw the reader back to the top of a chat mid-read.
function conversationSignature(conv) {
  const turns = conv.turns
    .map((t) => `${t.id}:${t.status}:${t.exitCode ?? ""}:${t.error ? 1 : 0}:${(t.artifacts || []).length}:${t.stuck?.state || ""}:${t.stuck?.held ? t.stuck.held.at || 1 : 0}`)
    .join(",");
  // A run's approval lives on the TURN (Runs API), not in state.approvals. Without it here, a prompt
  // arriving mid-turn changes nothing in the signature, so the card is not repainted and the approval
  // box only appears whenever some unrelated event forces a rebuild (observed: ~20 s later).
  const runApprovals = conv.turns
    .map((t) => `${t.id}:${t.approval ? t.approval.requestId || t.approval.command || 1 : 0}:${t.approvalDone ? t.approvalDone.choice || 1 : 0}`)
    .join(",");
  // The same for an agent's own question: without it here, a `clarify.request` landing mid-turn
  // changes nothing in the signature and the box only appears when some unrelated event repaints.
  const runQuestions = conv.turns
    .map((t) => `${t.id}:${t.question ? t.question.requestId || t.question.question?.slice(0, 40) || 1 : 0}:${t.question ? (t.question.choices || []).length : 0}:${t.questionDone ? (t.questionDone.answer || "closed").slice(0, 40) : 0}`)
    .join(",");
  // THE STORE'S OWN CARDS (row 931): the card renderer also draws a question the job records no longer hold, and
  // that list changes on its own tick. Without its ids here, a card that arrives in the store while the job record
  // is unchanged would not repaint this console at all.
  const storeCards = typeof clarifyOpenCards === "function"
    ? [...clarifyOpenCards(conv.thread), ...(typeof clarifyUnplacedCards === "function" ? clarifyUnplacedCards(conv.thread) : [])]
        .map((c) => {
          const id = window.wtClarifyCards ? window.wtClarifyCards.idOf(c) : String(c.requestId || c.key || "");
          return `${id}:${c.state || c.status || ""}:${c.cardWhy || c.closedWhy || ""}`;
        })
        .filter(Boolean)
        .sort()
        .join(",")
    : "";
  // The re-attach pill's own input, for the same reason as the two above: the gateway answering 404 for a card's run
  // settles it — the promise becomes the settled wording and `runGone` goes up — while its status stays `interrupted`
  // and it still carries an error, so nothing else in this signature moves. Without it the pill sat on a card whose
  // run is provably gone until some unrelated event forced a rebuild.
  const runReattach = conv.turns.map((t) => `${t.id}:${t.runGone ? 1 : 0}`).join(",");
  // Whether each turn may offer its Steer control, and why not: the gateway's 409 (`past_boundary`) and a proven 404
  // (`gone`) change the verdict while the card's status word stays `running`, so without this the control the route
  // just refused stayed drawn until some unrelated event forced a rebuild.
  const runSteerable = conv.turns.map((t) => `${t.id}:${t.steerable?.ok ? 1 : 0}:${t.steerable?.why || ""}`).join(",");
  // The steer marker the card's chip is drawn from: the newest line vanishes out of `lines` on a long turn and a new
  // steer changes the word, and neither move touches any other field in this signature.
  const runSteers = conv.turns.map((t) => `${t.id}:${steerMarkerOf(t)?.outcome || ""}`).join(",");
  const open = [...state.turnOpen].map(([k, v]) => `${k}${v ? 1 : 0}`).join(",");
  const approvals = [...state.approvals.values()]
    .filter((a) => a && a.thread === conv.thread)
    .map((a) => a.id)
    .join("|");
  const l = conv.latest;
  // The card's two deliverable buttons are drawn from the thread's DELIVERABLES and its write_file fallback, and
  // both arrive after the card was first built: the store read lands on its own schedule and a delivery settles at
  // any moment. Their seqs/targets are in the signature, so the count and an open popup repaint when that list
  // changes rather than waiting for an unrelated event. A page older than this file has no cardDeliverableSplit and
  // contributes nothing, which is what keeps the signature readable on its own.
  const dl = typeof cardDeliverableSplit === "function" ? cardDeliverableSplit(conv) : { files: [], urls: [] };
  const delivered = [...dl.files, ...dl.urls].map((r) => (r.seq == null ? `a:${r.target}` : `d:${r.seq}`)).join("|");
  // Which page of turns this card is showing: paging back must survive a repaint, and paging is a
  // structural change (different turn blocks), so it belongs in the signature.
  const pageOffset = state.turnPage.get(conv.thread) || 0;
  const pinned = conv.turns.filter((t) => state.pinnedTurns.has(t.id)).map((t) => t.id).join(",");
  return [
    conv.thread,
    turns,
    pageOffset,
    pinned,
    open,
    l.label || "",
    // The session's own name, which Hermes writes a moment after the first turn: a card created here can be
    // repainted by its title landing, so the title belongs in the signature even though nothing else changes.
    l.title || "",
    // l.lastActiveAt is NOT here: it moves with every event of a running turn, and rebuilding the whole card for
    // it destroyed the console under the reader several times a second - which is what made the scroll jump. It is
    // repainted in place by paintCardMeta().
    // Queued replies show as a note next to the buttons; a change must repaint the card.
    (state.replyQueue.get(conv.thread) || []).length,
    // The held reply the reader has open in the in-place editor, by its `at`: opening it swaps that entry's line for a
    // textarea and closing it puts the line back, so the card has to repaint on the open/close alone. The text being
    // typed is deliberately NOT here — a keystroke must not rebuild the card the reader is typing in.
    `e${queuedEditFor(conv.thread)?.at ?? ""}`,
    state.collapsedJobs.has(conv.thread) ? "c" : "o",
    state.maximized === conv.thread ? "m" : "-",
    isHomelessConv(conv) ? "h" : "-",
    approvals,
    runApprovals,
    runQuestions,
    `sc:${storeCards}`,
    runReattach,
    runSteerable,
    runSteers,
    `dl:${delivered}`,
    l.runId || "",
    l.cwd || "",
    // The row this agent is filed under: the card's cwd line falls back to it, so a change must repaint.
    l.ownerPath || "",
    l.model || "",
    l.yolo ? "y" : "",
    l.worktree || "",
    l.existing ? "e" : "",
    // l.tokens.total is NOT here: it changes with every event of a running turn, and each rebuild replaced the
    // card's buttons under the reader's cursor - which is what made an approval unclickable. The foot is repainted
    // in place (paintCardMeta) and a finished turn repaints anyway when its status changes.
    // A steer the turn never read comes back as a note in the reply area: without it here the card would not
    // repaint, and the note would only appear whenever something unrelated forced a rebuild.
    l.pendingSteer ? `s${l.pendingSteer.at || 1}` : "",
    conv.turns.map((x) => `${x.origin ? `o${x.id}` : ""}${x.collected ? "c" : ""}`).join(""),
    // The card's POSITION on the reasoning switch, not merely whether it is on: the third position answers true to
    // thinkingOn like folded does, so an on/off token here would let a press from folded to auto conclude that nothing
    // changed, take the in-place path, and leave the button drawn in the state it was pressed from.
    thinkMode(conv.thread),
    // …and the tool-call shape for the same reason, one level up: `toolGroupsOn` decides whether a run of calls in
    // this card is the tallied group or one row each, so a press in Settings (which repaints every conversation)
    // would otherwise conclude nothing changed and leave the console in the shape it was drawn under.
    toolGroupsOn() ? "g" : "-",
    // A card stays RUNNING while children it delegated are out, so that answer belongs in the signature.
    (subagentFallback.get(conv.thread) || []).some((s) => s.running) ||
    conv.turns.some((t) => (t.subagents || []).some((s) => s.running))
      ? "r"
      : "-",
    // The stats row is repainted in place too: a new reading must update the numbers, but it must not rebuild
    // the console under them.
    //
    // The cadence chip's own DECISION is here and its MINUTES are not (queue row 1258): a park opening or closing,
    // the sample count crossing the minimum and either percentile moving each rebuild the card, because the chip's
    // words and hover are written at render time - while the "6 min" inside a live park is left to paintCardMeta,
    // which rewrites it from the same record this signature was read from. A signature that carried the minutes
    // would rebuild the card every second and take the console out from under the reader.
    `lat:${latencySignature(l)}`,
  ].join("~");
}

// The two things on a card that move without changing its markup: when it was last used, and its usage figures.
// Writing them where they stand is what keeps a streaming turn from rebuilding (and resetting) its own console.
function paintCardMeta(el, conv) {
  const latest = conv.latest;
  const when = el.querySelector("[data-when]");
  if (when) {
    // The thread's own stamp, as on the first paint (queue row 1636): `lastActiveAt` is the worker's clock now.
    const usedAt = latest.sessionActiveAt || latest.lastActiveAt;
    const next = usedAt ? fmtAgo(usedAt) : "";
    if (when.textContent !== next) when.textContent = next;
    if (usedAt) when.title = `last used ${new Date(usedAt).toLocaleString()}`;
  }
  const slot = el.querySelector("[data-stats]");
  if (slot) {
    const html = statsRowHtml(latest, conv.thread);
    // The figures are the one part of a streaming card that rewrite themselves every poll, and a rewrite deletes
    // whatever the reader had selected in them: a full row selected and copied came back empty within a second.
    // Hold the markup while a selection stands inside it and let the first tick after they let go paint the current
    // numbers — a stale reading under a live selection is the honest trade, and it is the only one that keeps the
    // selection the reader just made.
    if (slot._html !== html && !selectionIn(slot)) {
      slot.innerHTML = html;
      slot._html = html;
    }
  }
  // THE CADENCE CHIP'S MINUTES (queue row 1258). Everything the chip decides - a park open or closed, a percentile
  // moved, the sample count crossing the minimum - is in conversationSignature, so those rebuild the card. The one
  // thing that moves WITHOUT a new fact is how long a person has held a live park, and it is rewritten here, in
  // place, on the poll this card is already on: the same record, no new request. Only the words and the hover move,
  // so the node the reader may have selected inside is left standing (the guard the stats row above uses).
  const chip = el.querySelector("[data-latency]");
  const want = latencyChip(latest);
  if (chip && want && !selectionIn(chip)) {
    if (chip.textContent !== want.text) chip.textContent = want.text;
    if (chip.title !== want.title) chip.title = want.title;
  }
}

// ---- carrying the rows that did not change ---------------------------------------------------------------------
// A card is rebuilt whenever its signature moves, and a new turn moves it. The rebuild used to hand back a fresh node
// for EVERY row, so every console the reader had open was a new box at its first line until the restore below put the
// place back, and each row inside it was drawn again for no reason: the "it jitters every time it is touched" report.
// A row whose generated markup came back byte for byte is the same row, so the OLD node is put in its place: same
// element, same console, same rows inside it, same scroll record. The comparison is the markup itself, which is the
// one description of a row that cannot drift from what is drawn, and it costs a string compare per drawn row.
const CARRIED_SCOPES = [".job-body", ".pinned-turns"];
function carryUnchangedTurns(oldCard, freshCard) {
  let carried = 0;
  for (const scope of CARRIED_SCOPES) {
    const from = oldCard.querySelector(scope);
    const to = freshCard.querySelector(scope);
    if (!from || !to) continue;
    const held = new Map();
    for (const turn of from.querySelectorAll(":scope > .turn[data-turn]")) held.set(turn.dataset.turn, turn);
    for (const turn of [...to.querySelectorAll(":scope > .turn[data-turn]")]) {
      const old = held.get(turn.dataset.turn);
      // `data-drawn` is the hash of the markup this row was generated as (board/stream-body.js turnRowHtml), so equal
      // hashes mean the rebuild would draw the same row. The live node is never read for the answer: it carries
      // decoration and a stored console height that are not part of the drawing.
      if (!old || !turn.dataset.drawn || old.dataset.drawn !== turn.dataset.drawn) continue;
      turn.replaceWith(old);
      carried += 1;
    }
  }
  return carried;
}

function renderConversation(thread, { scroll = false, card = null } = {}) {
  const conv = conversations().find((c) => c.thread === thread);
  // A press that knows which card it came from repaints THAT card. Looking the thread up in the document can only
  // find one of two hosts, and the reader pressed in the other one.
  const el = card && card.isConnected ? card : document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
  if (!conv) return renderJobs();
  if (!el) {
    // The assistant's card lives in the floating panel, not in #jobs. Rebuilding the unattached list would
    // leave the float empty until some unrelated render, so paint that one card in its own host.
    if (assistantSessionFor(thread) && typeof window.__assistantRenderChat === "function") {
      window.__assistantRenderChat(thread);
      return;
    }
    return renderJobs();
  }
  const sig = conversationSignature(conv);
  if (el.dataset.sig === sig) {
    // A card the corner gesture is holding is not repainted IN PLACE either: its head sits above the console, and a
    // chip that rewraps, a stats row that gains a digit or an artifact button that appears moves the top edge the drag
    // froze by its own height (measured: 24.3px of corner lost to a state poll landing under the hand). The release
    // draws what this refused to.
    if (globalThis.outGripHoldsCard?.(el)) {
      globalThis.outGripDefer?.();
      return;
    }
    paintCardMeta(el, conv);
    return;
  }
  // This rebuild replaces the card node, and the console inside it with it: while the reader's corner gesture holds a
  // console in this card, the card stays exactly as it is and the release draws it (see renderJobs above).
  if (globalThis.outGripHoldsCard?.(el)) {
    globalThis.outGripDefer?.();
    return;
  }
  // Rebuild, then put the reader back exactly where they were: every output pane, the maximized
  // body, and the page itself. Following the newest output only happens when they were already at
  // the bottom (or when the caller explicitly asks for it, e.g. a freshly spawned turn).
  const prev = [...el.querySelectorAll("pre.job-out")].map((o) => ({
    id: o.dataset.out,
    top: o.scrollTop,
    atBottom: o._selfTop == null || o.scrollHeight - o.scrollTop - o.clientHeight < 32,
  }));
  const prevBody = el.querySelector(".job-body");
  const bodyTop = prevBody ? prevBody.scrollTop : 0;
  // WHICH TURNS THIS CARD ALREADY HAD, read before the swap: the newest turn's id is compared against it below to tell
  // a REPAINT (the card is redrawn around the same turns) from an ARRIVAL (a turn this card did not hold a moment ago).
  const prevTurnIds = new Set([...el.querySelectorAll(":scope > .job-body > .turn[data-turn]")].map((n) => n.dataset.turn));
  // The body's own record wins over the band when it says NOT following. A corner gesture's release records this
  // transcript off its foot even when the gap is under a line (console-grip.js end -> noteCardBodyScroll(body, 0)), and
  // a rebuild that measured only the DOM read that gap as "on the foot", scrolled it away, and took the corner with
  // it: 8 px after the hand let go, measured at 820x1080 from a 140px start. An unrecorded body is measured as before.
  // A LATCHED pane is at its foot whatever the old node's record says: the reader armed it with a submit, and a
  // rebuild in the middle of the answer is not the reader leaving (board/conversation.js, the follow latch).
  const latchedTail = followTailOn(thread);
  const bodyAtBottom = latchedTail
    ? true
    : prevBody
      ? prevBody._atBottom !== false && prevBody.scrollHeight - prevBody.scrollTop - prevBody.clientHeight < 32
      : true;
  const pageY = window.scrollY;
  const typing = captureTyping(el);
  // A rebuild replaces the card node, which drops any selection standing in its readout; record it and put it back.
  const heldSelection = captureCardSelection();
  const holder = document.createElement("div");
  holder.innerHTML = conversationHtml(conv);
  const fresh = holder.firstElementChild;
  fresh.dataset.sig = sig;
  // Every row the rebuild would have drawn identically keeps the node it already had. This runs while both cards are
  // in memory and before the swap, so the rows move once, in this task, and nothing is painted in between.
  carryUnchangedTurns(el, fresh);
  el.replaceWith(fresh);
  // The rebuilt card's folded thought rows carry their source section until something measures them (the cut is a
  // measurement, see fitThinkRows): fit them HERE, in the task that drew the card, so the repaint the reader sees is
  // already folded. Fitting after the scroll restores would move every console by the rows' height after it was put
  // back, so it comes first.
  fitThinkRows(fresh);
  restoreTyping(fresh, typing);
  restoreCardSelection(heldSelection);
  if (window.scrollY !== pageY) {
    const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: Math.min(pageY, maxY) });
  }
  for (const o of fresh.querySelectorAll("pre.job-out")) {
    // The box is new (the card was rebuilt), so the height the reader dragged it to goes back on before the follow /
    // restore below decides where its line is: both read clientHeight, and a 420 px box clamped as a 320 px one puts
    // the reader's line somewhere they never left it.
    applyStoredHeight(o);
    const was = prev.find((p) => p.id === o.dataset.out);
    const follow = scroll || consolePinned(o.dataset.out) || (was ? was.atBottom : conv.latest.status === "running");
    if (follow) setScroll(o, o.scrollHeight);
    else if (was) setScroll(o, Math.min(was.top, Math.max(0, o.scrollHeight - o.clientHeight)));
  }
  // The card node was replaced, so an open child console in its subagent strip is a fresh box at its first line: put
  // it back in this same task instead of leaving it to the 400 ms sweep.
  applySubConsoleScrolls(fresh, { follow: scroll });
  const body = fresh.querySelector(".job-body");
  if (body) {
    // A rebuilt card is a fresh node: carry the latch onto it, or the pane the reader armed would follow the turn
    // that rebuilt it once and then fall back to "nobody touched me".
    body._followLatch = latchedTail && isCardScrollport(body);
    // A FOLD RULE IN FLIGHT OWNS THIS BODY'S PLACE (public/core/turn-scroll.js): it measured the pressed head (or the
    // composer) before this rebuild and seats it on its own passes, so the restore must not place the body first and
    // make the correction fight it. The fresh node starts at 0, which is exactly what that correction assumes.
    const heldByRule = typeof wtTurnScroll === "object" && wtTurnScroll && typeof wtTurnScroll.holdsBody === "function" && wtTurnScroll.holdsBody(body);
    if (!heldByRule) {
      // A TURN THE READER DID NOT TYPE MOVES NOTHING (queue row 1816). An agent's, a watchdog's, a watch's or a press's
      // turn arrives COLLAPSED; this rebuild must then keep the line the reader was on - not take the fresh body to its
      // foot, and not clamp it against the height this card has before the new turn is laid out, which is what put a
      // parked reader back 56 px up (measured, tools/verify-turn-fold-owner.mjs case 5b: body 120 -> 64 on a watch
      // arrival). The place is held across the same passes a fold gets, in public/core/turn-scroll.js `still`, because
      // the content this rebuild is still drawing changes the box's maximum on every one of them.
      const newestId = conv.latest && conv.latest.id != null ? String(conv.latest.id) : "";
      const readerTyped =
        typeof wtTurnOrigin === "object" && wtTurnOrigin && typeof wtTurnOrigin.readerWrote === "function"
          ? wtTurnOrigin.readerWrote(conv.latest ? conv.latest.origin : null)
          : !(conv.latest && conv.latest.origin);
      const arrival = Boolean(newestId) && !prevTurnIds.has(newestId) && !readerTyped && scroll !== true;
      // THE PLACE THIS REBUILD INTENDS IS THE PLACE IT GETS, ON EVERY CARD. The restore used to write that place once,
      // against a maximum measured before the fresh card was laid out - which is how a pane that was at its foot came
      // back 635 px up on a Continue press and 56 px up on a watch arrival. Now every rebuild states its intent and the
      // module keeps it for the same passes a fold gets: the reader's own line for an arrival or a parked pane, the
      // foot for a following one. The offset for an arrival is read before the swap (bodyTop), so nothing new moves it.
      const intend = arrival ? bodyTop : bodyAtBottom ? "foot" : bodyTop;
      const keep = typeof wtTurnScroll === "object" && wtTurnScroll && typeof wtTurnScroll.still === "function"
        ? wtTurnScroll.still(body, intend)
        : null;
      if (!keep || !keep.ran) setScroll(body, bodyAtBottom ? body.scrollHeight : Math.min(bodyTop, Math.max(0, body.scrollHeight - body.clientHeight)));
    }
    // …and the answer travels with the new node: `_atBottom` is what `stickCardBodySoon` reads before it lets an
    // arriving line carry the body down, and a fresh node would otherwise say "following" for a reader parked up
    // the transcript, who would be dragged to the bottom by the next streamed line. Read back off the box the panel
    // just placed rather than copied from the old node's measurement: a body that shrank under the reader ends up on
    // its foot, and that is following. The band is 0 - the panel's own placement is either the foot or it is not, and
    // an 8 px band let the settle pass scroll away the last few px a corner drag had just won.
    noteCardBodyScroll(body, 0);
  }
  settleScrolls(fresh);
  reaimHotHit();
  // A repaint replaces the card node, and the node that held the caret is gone with it — so a spawn
  // that asked for the reply box puts the caret back here, once the new card is in the document.
  applyPendingFocus();
}

// ---- the follow latch -------------------------------------------------------------------------------------------
// The reader's report: type into a session's input, submit, and the answer arrives below the window. The pane
// followed its foot only while its own scroll record said the reader was at it - and a submit is the moment the
// reader says "I am here". From then on the pane keeps its foot: every arriving turn, the composer growing and the
// pane being resized re-pin it, until the reader scrolls back up past the tail band or leaves the session.
//
// ONE PURE FUNCTION DECIDES, and the DOM hook only carries out its answer. `followTailNext` reads nothing: no DOM, no
// `state`, no clock. A unit test evaluates this body out of this file (test/session-follow-latch.test.js), and every
// render path that wants to move the pane asks the hook instead of writing a scrollTop of its own.
//
//   submit   a press of Enter, Send, Steer or Queue from the composer - arm on the session's own thread, and pin
//   turn     a line or a turn arrived, or the card was rebuilt - pin while armed, never arm
//   grow     the composer grew, or the pane was resized - pin while armed
//   scroll   the reader's own scroll - let go once they are up past the band, and only then
//   jump     the jump-to-latest chip under the newest turn - arm and pin
//   session  another session (or another tree's chat) is on screen now - a latch belongs to the session it was armed
//            in, so it clears instead of following a transcript the reader has left
const FOLLOW_TAIL_PX = 8;

function followTailNext(latch, event, { thread = null, gap = 0 } = {}) {
  const on = Boolean(latch && latch.on);
  const held = latch && latch.thread ? String(latch.thread) : "";
  const who = thread ? String(thread) : held || null;
  const ev = String(event || "");
  // An arriving line, a composer growth or a scroll in ANOTHER thread is not this pane's: the record is untouched,
  // which is what keeps a board full of bodies from clearing the one latch the reader armed.
  if (held && who && held !== who && (ev === "turn" || ev === "grow" || ev === "scroll")) return { on, thread: held };
  if (ev === "session") return { on: false, thread: who };
  if (ev === "submit" || ev === "jump") return { on: true, thread: who };
  if (ev === "scroll") {
    // A pane that is not armed stays as it is: scrolling down to the foot is not the reader asking for a latch.
    if (!on) return { on: false, thread: who };
    return { on: (Number(gap) || 0) <= FOLLOW_TAIL_PX, thread: who };
  }
  if (ev === "turn" || ev === "grow") return { on, thread: who };
  return { on, thread: who };
}

// The thread a card body is drawn for, read from the markup the pane is in.
function followTailThreadOf(body) {
  const card = body && typeof body.closest === "function" ? body.closest(".job[data-thread]") : null;
  return (card && card.dataset.thread) || null;
}

// Is this thread's pane latched? The page's record is the truth; a rebuilt node is marked from it.
function followTailOn(thread) {
  const latch = state.followTail;
  if (!latch || !latch.on) return false;
  const held = latch.thread ? String(latch.thread) : "";
  return !thread || !held || held === String(thread);
}

// The session pane a thread is drawn in, if it has one: the docked Chat pane or a maximized card. A board card's
// `.job-body` is `overflow: visible`, has nothing to scroll, and answers null.
function followTailBodyFor(thread) {
  if (!thread || typeof document === "undefined" || typeof CSS === "undefined") return null;
  for (const card of document.querySelectorAll(`.job[data-thread="${CSS.escape(String(thread))}"]`)) {
    const body = card.querySelector(".job-body");
    if (body && isCardScrollport(body)) return body;
  }
  return null;
}

// Put the pane on its foot. `setScroll` is the console's writer, so the box records where the panel put it and the
// scroll handler cannot read the panel's own write as the reader leaving (`selfScrolled`).
function followTailPin(body) {
  if (!isCardScrollport(body)) return false;
  if (typeof cardBodyHeld === "function" && cardBodyHeld(body)) return false;
  body._atBottom = true;
  setScroll(body, body.scrollHeight);
  const chip = cardTailConsole(body);
  if (chip) paintToBottom(chip);
  return true;
}

// THE ONE WRITER. Ask the rule, keep its answer, mark the node, paint the chip, and move the pane when it says follow.
// Nothing else in the page writes a latch or a pin of its own.
function followTailEvent(body, event, { thread = null, gap = 0 } = {}) {
  const who = thread || followTailThreadOf(body);
  const next = followTailNext(state.followTail, event, { thread: who, gap });
  state.followTail = next;
  // Only the pane the record names carries the latch: a foreign body is not marked and not moved.
  const mine = !who || !next.thread || String(next.thread) === String(who);
  if (body) body._followLatch = Boolean(next.on && mine);
  if (body && next.on && mine && event !== "scroll") followTailPin(body);
  return next;
}

// A press from the composer. The reply box is drawn inside the card body, so the pane the reader is looking at is the
// one their press is in; a card with no session pane (a board card, not maximized) has nothing to latch.
function followTailSubmit(thread, box) {
  const body = (box && typeof cardBodyOf === "function" ? cardBodyOf(box) : null) || followTailBodyFor(thread);
  return body ? followTailEvent(body, "submit", { thread }) : null;
}

// The reader's own scroll on a session pane. Above the band they have taken it over and the latch lets go; at the
// foot it was already on. Only a latched pane answers at all, so an untouched card pays one comparison.
function followTailScroll(body) {
  if (!body) return null;
  const thread = followTailThreadOf(body);
  if (!followTailOn(thread)) return null;
  const gap = body.scrollHeight - body.scrollTop - body.clientHeight;
  return followTailEvent(body, "scroll", { thread, gap });
}

// The pane has started showing another session, or another tree's chat. Clear the latch there, including the flag the
// old node carries, so coming back starts untouched rather than following from the reader's old press.
function followTailShow(thread) {
  const held = state.followTail && state.followTail.thread ? String(state.followTail.thread) : "";
  const now = thread ? String(thread) : null;
  if (held === (now || "")) return state.followTail;
  if (held && typeof document !== "undefined" && typeof CSS !== "undefined") {
    for (const card of document.querySelectorAll(`.job[data-thread="${CSS.escape(held)}"]`)) {
      const was = card.querySelector(".job-body");
      if (was) was._followLatch = false;
    }
  }
  state.followTail = followTailNext(state.followTail, "session", { thread: now });
  return state.followTail;
}
// ---- end the follow latch

// ---- the brain control's press ---------------------------------------------------------------------------------
// ONE press walks the card's three positions (public/turns.js cycleThinking), and the press is taken HERE because
// this file draws the button: a card is rebuilt on every change, so the listener is delegated from the document and
// bound once, when this script loads. public/index.html loads this file before public/app.js, so this listener is
// registered first and answers the click first; the two-state branch app.js still carries for the same button runs
// after it on that click and is answered by cycleThinking's own stamp, so nothing is stopped here and every other
// listener on the page still sees the press.
document.addEventListener("click", (e) => {
  const btn = e.target && e.target.closest ? e.target.closest("[data-think-thread]") : null;
  if (!btn) return;
  // A press that was the end of a drag-select is a selection, not a position change (the rule the console's rows use).
  const picked = document.getSelection ? document.getSelection() : null;
  if (picked && !picked.isCollapsed && picked.containsNode && picked.containsNode(btn, true)) return;
  e.preventDefault();
  cycleThinking(String(btn.dataset.thinkThread || ""), btn.closest(".job[data-thread]"));
});

// ---- the reply handle's press (queue row 1621) ------------------------------------------------------------------
// THE CHIP. public/turns.js draws a small return arrow on every console turn's head (title "Reply to this turn"), and
// the press writes a handle into THAT turn's own reply box at the caret:
//
//     @turn <jobId>:<lid> - "<the turn's first line, clipped>" ... "<its last line, clipped>"
//
// so a message the reader types a few turns later carries the turn it answers. The hint is decoration: it is read from
// the panel's own read (`GET /api/turn/<handle>?stub=1`) at press time, so it quotes the TURN's first and last line even
// when this page holds only a turn's tail (the board sends 40 lines), and a stub that cannot be read leaves the bare
// - which is still the whole of what the read needs (lib/turn-read.js).
//
// THE PRESS IS TAKEN HERE, for the reason the brain control's is: a card is rebuilt on every change, so the listener is
// delegated from the document and bound once, when this script loads. Two details are the mechanism, not polish:
//   * `mousedown` is prevented, because a button press would move focus out of the reply box and collapse the caret the
//     insertion point comes from. The reader clicks the arrow and keeps typing where he was.
//   * `stopImmediatePropagation` on the click, because the head's OWN handler is the fold (public/board/click-router.js
//     matches `[data-toggle-turn]` on any descendant) and it is registered on this same document AFTER this file. Without
//     this line, pressing the arrow folds the turn it is asking about.
function replyHandleText(handle, stub) {
  const quote = (s) => `"${String(s || "").replace(/"/g, "'")}"`;
  const first = stub && stub.first ? stub.first.text : "";
  const last = stub && stub.last ? stub.last.text : "";
  if (!first || !last) return `@turn ${handle}`;
  return `@turn ${handle} - ${quote(first)} ... ${quote(last)}`;
}

/** The turn's own reply box: the visible copy when the same thread is drawn twice (the board and the float). */
function replyBoxForThread(thread) {
  if (!thread) return null;
  const boxes = [...document.querySelectorAll(`.reply-box[data-reply="${CSS.escape(String(thread))}"]`)];
  return boxes.find((box) => box.offsetParent !== null) || boxes[0] || null;
}

/** The turn a chip belongs to, from the card it was drawn in. */
function replyHandleThreadOf(chip, jobId) {
  const card = chip.closest(".job[data-thread]");
  if (card && card.dataset.thread) return String(card.dataset.thread);
  const job = state.jobs && state.jobs.get ? state.jobs.get(jobId) : null;
  return job ? String(job.thread || job.id || "") : "";
}

/** What sits either side of the caret, so the handle is not welded to a word it is typed beside. */
function replyCaretSides(box) {
  const sel = window.getSelection ? window.getSelection() : null;
  const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
  const inside = Boolean(range && box.contains(range.startContainer));
  if (!inside) return { inside: false, padBefore: "", padAfter: "" };
  const before = range.startContainer.nodeType === 3 ? String(range.startContainer.textContent).slice(0, range.startOffset) : "";
  const after = range.endContainer.nodeType === 3 ? String(range.endContainer.textContent).slice(range.endOffset) : "";
  const prev = before.slice(-1);
  const next = after.slice(0, 1);
  return { inside: true, padBefore: prev && !/\s/.test(prev) ? " " : "", padAfter: next && !/\s/.test(next) ? " " : "" };
}

/** Insert the handle at the caret, through the composer's own writer (board/chip-edit.js), and touch the box so the
 *  draft, the box's growth and the queued-reply state all see it. */
function insertReplyHandle(box, text) {
  const edit = window.WMApp && window.WMApp.board ? window.WMApp.board.chipEdit : null;
  const sides = replyCaretSides(box);
  if (!sides.inside) {
    // No caret in this box: put one at the end, so the handle lands where the reader would have typed it and he can
    // carry on from there. `preventScroll` keeps the page still (the card may be the float, or far down the board).
    try {
      box.focus({ preventScroll: true });
    } catch {
      box.focus();
    }
    const sel = window.getSelection ? window.getSelection() : null;
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(box);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
  } else {
    try {
      box.focus({ preventScroll: true });
    } catch {
      /* a box that cannot take focus keeps the caret it has */
    }
  }
  const payload = `${sides.padBefore}${text}${sides.padAfter}`;
  if (edit && typeof edit.insertTextAt === "function") edit.insertTextAt(box, payload);
  else box.appendChild(document.createTextNode(payload));
  if (edit && typeof edit.touchBox === "function") edit.touchBox(box);
  else box.dispatchEvent(new Event("input", { bubbles: true }));
}

/** The turn's two boundary lines, clipped, from the route the handle names. Any failure answers null: a handle with no
 *  hint is still the handle, and a hint is never worth failing a press over. */
async function replyHandleStub(handle) {
  try {
    const res = await apiFetch(`/api/turn/${encodeURIComponent(handle)}?stub=1`, {}, { timeoutMs: 5000 });
    if (!res || !res.ok) return null;
    const body = await res.json();
    return body && body.ok && body.stub ? body.stub : null;
  } catch {
    return null;
  }
}

async function replyToTurnWithHandle(chip) {
  const handle = String((chip && chip.dataset && chip.dataset.replyTurn) || "").trim();
  if (!handle) return;
  const jobId = handle.split(":")[0];
  const thread = replyHandleThreadOf(chip, jobId);
  const stub = await replyHandleStub(handle);
  const box = replyBoxForThread(thread);
  if (!box) {
    if (typeof showNote === "function") showNote(`no reply box is open for ${thread || "that turn"} - open its card and press the arrow again`);
    return;
  }
  insertReplyHandle(box, replyHandleText(handle, stub));
}

document.addEventListener(
  "mousedown",
  (e) => {
    const chip = e.target && e.target.closest ? e.target.closest("[data-reply-turn]") : null;
    if (chip) e.preventDefault();
  },
  true,
);

document.addEventListener("click", (e) => {
  const chip = e.target && e.target.closest ? e.target.closest("[data-reply-turn]") : null;
  if (!chip) return;
  // A press that was the end of a drag-select is a selection, not a press (the rule the console's rows and the brain
  // control both use).
  const picked = document.getSelection ? document.getSelection() : null;
  if (picked && !picked.isCollapsed && picked.containsNode && picked.containsNode(chip, true)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  void replyToTurnWithHandle(chip);
});
// ---- end the reply handle's press ------------------------------------------------------------------------------

