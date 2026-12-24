// board/rate-history.js - the rate's history: the panel's served events-per-second series, the
// sparkline drawn from it beside the header's row-write rate, and the tooltips that say what each
// figure counts. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane of 12,958 lines, and
// docs/reports/appjs-seams-2026-12-24.html measures this block as the next cut of row 1361: 215
// lines, 13 top-level names, no caller in any other script, and not one line that runs at load. It
// is a MOVE, not a module conversion - not one body was rewritten and not one call site was
// touched. The shape is cut 1's (public/board/banner.js) and cut 3's (public/board/question.js): a
// classic script loaded before app.js, whose top-level declarations are page-wide, and one
// window.WMApp door in app.js that re-exports the same names.
//
// WHAT IS HERE
//
//   the served series      streamRateBits reads stats.eps off /api/state and pushes the number onto
//                          the header's bits; streamSparkSvgs, paintStreamSpark and paintSparkInto
//                          draw the line into #stream-spark and #topstats-spark from those same
//                          samples, one stroke per unbroken stretch, so a minute the panel did not
//                          measure reads as a break rather than as a slope nobody took.
//   the words beside it    epsRateTitle, epsSparkTitle, turnPoolText, turnPoolTitle, paceWords,
//                          servedMs, clockOf and minutesText: the row-write rate and the provider's
//                          turn cadence, each printed with the window and the count it rests on.
//   the line's visibility  showSpark moves the ATTRIBUTE, because an SVG element has no `hidden`
//                          IDL property and an expando is a line nobody sees.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, which calls these names
// by bare name and re-exports them on window.WMApp.rateHistory. Nothing here runs at load: the 13
// declarations only declare, so the tag position costs nothing and nothing here waits on boot. The
// names it reads from app.js (`state`, `headerStatsOn`, `$`, `fmtDur`) are read at CALL time, after
// every script has loaded.

// ---- the rate's history: the served eps series and the line beside it (queue row 1227) -------------------------
// The header used to compute its own rate: SSE events received since this PAGE loaded, divided by the page's own
// age. That number could only ever drift toward the tab's lifetime average, it vanished with the tab, and it had no
// window to name. The panel now keeps the rate as a series (lib/eps-ring.js) and serves it on /api/state under
// stats.eps; everything below reads that payload and never invents a rate of its own.
const clockOf = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toTimeString().slice(0, 5);
};
const minutesText = (seconds) => {
  const mins = Math.round(Number(seconds) / 60);
  return `${mins} min`;
};

// The tooltip on the NUMBER: what it measures, the window it covers, and the gap the panel did not measure.
function epsRateTitle(eps) {
  const cur = eps.current;
  const win = eps.window;
  const stats = state.stats || null;
  const total = stats && Number.isFinite(stats.rowEvents) ? stats.rowEvents : null;
  const bootedAt = stats && stats.startedAt ? clockOf(stats.startedAt) : "";
  const counted = total == null
    ? ""
    : ` The counter reads ${total} row write${total === 1 ? "" : "s"}${bootedAt ? ` since this panel booted at ${bootedAt}` : " since this panel booted"}, and that average INCLUDES the writes a boot makes, which is why the one-minute sample is the number to read.`;
  const which = " What this counts is THIS PANEL's own store writes - its rows being scanned and rewritten - not the provider's pace. The turn figure beside it is the provider's.";
  if (!cur) return `row writes per second: waiting for the panel's first one-minute sample.${which}`;
  const window = win ? `over the last ${Math.round(cur.seconds)} s: ${cur.events} row events in that window` : `over ${Math.round(cur.seconds)} s: ${cur.events} row events in that window`;
  const gap = win && win.gapSeconds > 0 ? `, and ${minutesText(win.gapSeconds)} with the panel down` : "";
  const series = win
    ? ` The line beside it is ${win.samples} one-minute sample${win.samples === 1 ? "" : "s"} covering ${minutesText(win.seconds)} from ${clockOf(win.from)} to ${clockOf(win.to)}${gap}.`
    : "";
  return (
    `row writes per second, ${window}.${series} The ring keeps one hour and is written beside the panel's ` +
    `state, so a restart keeps the history it recorded and a break in the line is time the panel did not measure.` +
    `${counted}${which}`
  );
}

// The tooltip on the LINE: the same facts, short, because the pointer is on the shape.
function epsSparkTitle(eps) {
  const win = eps.window;
  const cur = eps.current;
  if (!win || !cur) return "row writes per second";
  const gap = win.gapSeconds > 0 ? `, ${minutesText(win.gapSeconds)} unmeasured` : "";
  return `${cur.eps.toFixed(1)} row writes/s over ${Math.round(cur.seconds)} s · ${win.samples} one-minute samples over ${minutesText(win.seconds)}${gap}`;
}

// THE PROVIDER'S PACE, AND THE PANEL'S ACTIVITY, ARE TWO DIFFERENT QUESTIONS (queue row 1286).
//
// The bar printed one rate and a reader read it as model speed: it is the panel writing its own rows. The honest
// provider number is the turn cadence lib/turn-latency.js measures - the interval from a tool result to the next tool
// call - pooled by that module over the LIVE runs and served beside the jobs. THIS file only prints it: no percentile
// is computed here, so the figure on the bar and the chip on a card are one rule's answer, and a later change to the
// measurement moves both or neither.
//
// Each state says only what the served payload proves:
//   enough gaps    "turns median 12s · p95 31s (9 gaps, 3 turns)" - the two percentiles and the count they rest on.
//   one or two     the payload's own sentence, "2 of 3 samples - no median or p95 yet".
//   none           "turns: no completed turns in the window yet", never a blank and never a zero, because a zero
//                  reads as fast.
function paceWords(ms) {
  const n = Math.max(0, Number(ms) || 0);
  return n < 1000 ? `${Math.round(n)}ms` : fmtDur(n);
}

// A served figure is a NUMBER or it is null, and `Number(null)` is 0: judged raw, so a null can never be drawn as a
// zero that reads as instant - the same refusal public/board/conversation.js makes on a card's chip.
function servedMs(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

function turnPoolText(pool) {
  // A PAGE THAT HAS NOT HAD A SNAPSHOT YET is not the same fact as a panel that served jobs without a pool: the
  // first is a cold boot (a flash), the second is a panel too old to send one. Both say which they are.
  if (!pool) return state.lastSnapshotAt ? "turns: no pool from this panel" : "turns: waiting for the panel's pool";
  const median = servedMs(pool.medianMs);
  const p95 = servedMs(pool.p95Ms);
  if (pool.enough !== true || median === null || p95 === null) return `turns: ${pool.note || "no median or p95 yet"}`;
  const gaps = Math.max(0, Math.round(Number(pool.samples) || 0));
  const turns = Math.max(0, Math.round(Number(pool.turns) || 0));
  return `turns median ${paceWords(median)} · p95 ${paceWords(p95)} (${gaps} gap${gaps === 1 ? "" : "s"}, ${turns} turn${turns === 1 ? "" : "s"})`;
}

function turnPoolTitle(pool) {
  const head =
    "the provider's own pace, not the panel's activity: the interval from a tool result to the next tool call, over " +
    "the gaps no person was inside (lib/turn-latency.js, the same measurement a card's cadence chip draws).";
  if (!pool) {
    return `${head} ${state.lastSnapshotAt ? "This panel served no pool with its jobs, so there is none to print." : "No snapshot has arrived yet, so there is nothing to print."}`;
  }
  const live = Math.max(0, Math.round(Number(pool.live) || 0));
  const turns = Math.max(0, Math.round(Number(pool.turns) || 0));
  const gaps = Math.max(0, Math.round(Number(pool.samples) || 0));
  const liveWords = `${live} live turn${live === 1 ? "" : "s"}`;
  if (!gaps) {
    return (
      `${head} Nothing is measured right now: ${live ? `none of the ${liveWords} on the board has closed a gap yet` : "no turn is live on the board"}.` +
      " No number is printed rather than a zero, because a zero reads as fast."
    );
  }
  if (pool.enough !== true) {
    return `${head} ${gaps} gap${gaps === 1 ? "" : "s"} pooled across ${turns} of ${liveWords}; ${pool.minSamples || 3} are needed before a median and a p95 mean anything, so the count is printed instead of a figure.`;
  }
  return (
    `${head} Median and p95 are nearest rank over the ${gaps} gaps pooled across ${turns} of the ${liveWords} on this board, ` +
    `computed once by lib/turn-latency.js and served with the jobs - never recomputed here. A turn that settles leaves this ` +
    `figure, so it describes the runs going now. The number to its left counts the panel's own row writes and answers a ` +
    `different question.`
  );
}

// The number and its window, pushed onto the header's bits. Returns the series so the caller can paint the line.
function streamRateBits(bits) {
  const stats = state.stats || null;
  const eps = stats && stats.eps ? stats.eps : null;
  if (eps && eps.current) {
    const cur = eps.current;
    const seconds = Math.max(0, Number(cur.seconds) || 0);
    const age = Math.max(0, (Date.now() - Date.parse(cur.at)) / 1000);
    // A number older than its own window is not "current": say when it was sampled, never pass it off as now.
    const stale = age > Math.max(90, seconds + 30);
    // THE CHIP SAYS WHAT IT COUNTS (queue row 1286). It used to read "0.1/s over 75s" beside a count of events, and a
    // reader took it for model throughput; it counts store.stats.rowEvents (lib/eps-ring.js) - the panel writing its
    // own rows. The two words travel WITH the number, so no hover is needed to know which figure this is.
    let text = `row writes ${Number(cur.eps).toFixed(1)}/s over ${Math.round(seconds)}s`;
    if (stale) text += ` · sampled ${fmtDur(age * 1000)} ago`;
    bits.push(text);
    return eps;
  }
  if (eps) bits.push(`no row-write rate yet (first ${Math.round(Number(eps.intervalSeconds) || 60)}s sample pending)`);
  else if (state.lastEventAt) bits.push("no row-write rate from this panel");
  else bits.push("no changes yet");
  return eps;
}

// The line. One stroke per unbroken stretch: a sample that owns a gap (the panel was down before it) starts a new
// M, so a hole reads as a break rather than as a slope nobody measured. Repainted only when the series' identity
// moves (a new sample landed), never on the one-second clock.
//
// AN SVG ELEMENT HAS NO `hidden` IDL PROPERTY, and this cost the line its picture (measured while landing queue row
// 1286: the header's own screenshot showed an empty 96px gap where the sparkline belongs). `svg.hidden = false` writes
// an expando on the JS wrapper and leaves the ATTRIBUTE that `.stream-spark[hidden]` matches, so the drawing was made,
// kept and never shown - and the unit test could not see it, because its fake node carried a `hidden` field. The
// attribute is what the stylesheet reads, so the attribute is what these two move.
function showSpark(svg, on) {
  if (on) svg.removeAttribute("hidden");
  else svg.setAttribute("hidden", "");
}

// THE LINE, DRAWN WHEREVER IT IS READ (queue row 1391). The bar draws it beside the row-write rate while that fact is
// on, and the popover's own row draws the SAME line while it is off - one series, one call, so the shape behind the
// chevron can never be a sample behind the shape on the bar. `streamSparkKey` stays the identity of the series last
// drawn (a new sample landed), so the one-second clock still repaints nothing; only visibility is re-read on a key
// that has not moved, because the reader's choice can change without the series changing.
function streamSparkSvgs() {
  return [$("stream-spark"), $("topstats-spark")].filter(Boolean);
}

function paintStreamSpark(eps) {
  state.streamSparkEps = eps || null;
  const svgs = streamSparkSvgs();
  if (!svgs.length) return;
  const key = eps && eps.current ? `${eps.samples.length}#${eps.current.at}` : "none";
  const enough = Boolean(eps && eps.samples && eps.samples.length >= 2);
  const shown = (svg) => enough && (svg.id !== "stream-spark" || headerStatsOn("rowWrites"));
  if (key === state.streamSparkKey) {
    for (const svg of svgs) showSpark(svg, shown(svg));
    return;
  }
  state.streamSparkKey = key;
  for (const svg of svgs) {
    for (const node of [...svg.children]) node.remove();
    if (!enough) {
      showSpark(svg, false);
      continue;
    }
    paintSparkInto(svg, eps);
    showSpark(svg, shown(svg));
  }
}

function paintSparkInto(svg, eps) {
  const W = 96;
  const H = 14;
  const PAD = 1.5;
  const values = eps.samples.map((s) => Math.max(0, Number(s.eps) || 0));
  const top = Math.max(...values, 0.0001);
  const step = (W - PAD * 2) / Math.max(1, values.length - 1);
  const xOf = (i) => PAD + i * step;
  const yOf = (i) => H - PAD - (values[i] / top) * (H - PAD * 2);
  let d = "";
  eps.samples.forEach((s, i) => {
    const starts = i === 0 || Number(s.gapSeconds) > 0;
    d += `${starts ? "M" : "L"}${xOf(i).toFixed(2)} ${yOf(i).toFixed(2)}`;
  });
  const NS = "http://www.w3.org/2000/svg";
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.1");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("stroke-linecap", "round");
  svg.appendChild(path);
  // The newest sample, dotted: which end of the line is now.
  const dot = document.createElementNS(NS, "circle");
  dot.setAttribute("cx", xOf(values.length - 1).toFixed(2));
  dot.setAttribute("cy", yOf(values.length - 1).toFixed(2));
  dot.setAttribute("r", "1.6");
  dot.setAttribute("fill", "currentColor");
  svg.appendChild(dot);
  const title = document.createElementNS(NS, "title");
  title.textContent = epsSparkTitle(eps);
  svg.appendChild(title);
}

// ---- end the rate's history
