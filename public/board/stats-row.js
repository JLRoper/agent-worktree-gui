// board/stats-row.js - the readout above a card's reply box: the token, context and cost figures a turn
// reports, the model chip that opens the picker, the context segment and its ceiling, the ten-cell meter
// behind it, and the two helpers that join them into a row. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane of 12,091 lines, and
// docs/reports/appjs-seams-2026-12-24.html measures the band this block belongs to as rank 4 of the seams
// left in it: 403 lines and 24 names in the map's own count, in TWO blocks. Cut 7
// (public/board/deliver-popovers.js) moved the larger half, the deliverable popovers, and left this one:
// the stats row, 164 lines and 9 names, at public/app.js:2409-2572 when that cut landed. Several cuts
// have landed since, so it sits lower now; it was located by its own banner,
// `--- the stats row above an agent's reply box`, and by the names it declares, never by a line number.
//
// It is a MOVE, not a module conversion - not one body was rewritten and not one call site was touched.
// The shape is cut 1's (public/board/banner.js), cut 3's (public/board/question.js), cut 5's
// (public/board/rate-history.js), cut 6's (public/board/console-buffers.js), cut 7's
// (public/board/deliver-popovers.js) and cut 8's (public/board/live-pulse.js): a classic script loaded
// before app.js, whose top-level declarations are page-wide, and one window.WMApp door in app.js that
// re-exports the same names.
//
// WHAT IS HERE
//
//   the figures   fmtTokens measures a token count the way the CLI does (~357K/1M), fmtTok cuts a turn's
//                 count to three significant digits and truncates rather than rounds, and fmtUsd prices a
//                 session at the size it comes in (a figure under a cent reads <$0.01, never free).
//   the meter     contextBar draws the ten-cell context gauge with a partial tail cell, so a nearly-empty
//                 context still reads as a gauge rather than a hatch of empty marks.
//   the segments  modelSegHtml is the model chip, which opens the picker on a double-click; contextSegHtml
//                 is the ceiling segment beside it, whose click cycles the sizes; usageSegHtml carries this
//                 session's cumulative tokens and dollars with the tooltip that says what each number
//                 counts.
//   the rows      statsLine joins the segments into the footer's readout, and statsRowHtml wraps that in
//                 the row a turn's card carries. Each segment is independently optional, because the
//                 gateway omits a figure it has no data for, and a row with no segments at all is not
//                 drawn: zeros there would claim knowledge the panel does not have.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, which calls these names by bare
// name and re-exports them on window.WMApp.statsRow. Nothing here runs at load: the 9 declarations only
// declare, so the tag position costs nothing and nothing here waits on boot. The names it reads elsewhere
// (`esc` from /core/dom-format.js and `modelsState` from /board/spawn.js) are read at CALL time, after
// every script has loaded.
//
// WHAT MOVED, BYTE FOR BYTE: the 164 lines from the section banner below through statsLine's closing
// brace, LF sha256 9881b6d409c73438e983aad5a512d1b5f22edc7cfa5bf7100e9b13c77052b3fd (CRLF in the checkout: 4f624bf6a1ab5f9ad43dfcac17c14fe47555ef5d6f79fecfc7bee86e3e4438e7). The 11 long dashes in
// those bytes are the source's own, on comment lines and inside three tooltips of the block; every line
// written for this file has none.

// --- the stats row above an agent's reply box ------------------------------------------------
// The CLI prints `~357K/1M │ [███░░░░░░░] ~34% │ ◎ 99.0% │ ◷ 4.2s │ ↑ 231 t/s` above its prompt;
// this is the same readout for the card. Each segment is independently optional because the gateway
// omits a figure it has no data for (no cache reads, no provider latency), and with no segments at
// all the row is not rendered — zeros there would claim knowledge we do not have.
function fmtTokens(n) {
  if (!Number.isFinite(n)) return "";
  const abs = Math.abs(n);
  const unit = abs >= 1e9 ? [1e9, "B"] : abs >= 1e6 ? [1e6, "M"] : abs >= 1e3 ? [1e3, "K"] : [1, ""];
  if (unit[0] === 1) return String(Math.round(n));
  const scaled = abs / unit[0];
  const text = (scaled < 10 ? scaled.toFixed(2) : scaled < 100 ? scaled.toFixed(1) : scaled.toFixed(0))
    .replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return `${n < 0 ? "-" : ""}${text}${unit[1]}`;
}

// Token counts on a turn line, in three significant digits: 636,816 reads "636k tok", not "636816 tok".
// Truncated, not rounded - 636,816 rounded to three places is 637k, which claims a figure the count does not
// have, and these numbers only ever grow, so a turn that read 636k can never appear to fall back to 635k.
function fmtTok(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "";
  const abs = Math.abs(v);
  if (abs < 1e3) return String(Math.round(v));
  const unit = abs >= 1e9 ? [1e9, "B"] : abs >= 1e6 ? [1e6, "M"] : [1e3, "k"];
  const digits = abs / unit[0];
  const places = digits >= 100 ? 0 : digits >= 10 ? 1 : 2;
  const cut = Math.floor(digits * 10 ** places) / 10 ** places;
  const text = cut
    .toFixed(places)
    .replace(/\.0+$/, "")
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");
  return `${v < 0 ? "-" : ""}${text}${unit[1]}`;
}

// A ten-cell meter whose tail cell is a partial block. Rounding to whole cells drew nothing at all
// below ~5%, so a nearly-empty context read as a bracketed hatch of ░ rather than a gauge; the eighth
// blocks keep a small value visible and the empty cells are middots, which stay clean at 11px.
function contextBar(pct, width = 10) {
  const safe = Math.max(0, Math.min(100, Number(pct) || 0));
  const PARTIAL = ["", "\u258f", "\u258e", "\u258d", "\u258c", "\u258b", "\u258a", "\u2589"];
  const cells = (safe / 100) * width;
  const full = Math.min(width, Math.floor(cells));
  const tail = full < width ? PARTIAL[Math.min(7, Math.round((cells - full) * 8))] : "";
  return "\u2588".repeat(full) + tail + "\u00b7".repeat(Math.max(0, width - full - (tail ? 1 : 0)));
}

// Double-click opens the picker; a single click does nothing, so a stray click on the readout cannot change a model.
function modelSegHtml(model, thread) {
  return `<button type="button" class="stat stat-model${thread ? "" : " is-static"}"${thread ? ` data-model-pick="${esc(thread)}"` : ""} title="${esc(model)} — double-click to pick the model this session runs with">${esc(String(model).split("/").pop())}</button>`;
}

function statsRowHtml(latest, thread) {
  const model = latest.effectiveModel || latest.model || modelsState?.defaultModel || null;
  if (!latest.stats && !model) return "";
  return `<div class="job-stats-row">${statsLine(latest.stats, model, thread, latest.contextLimit || null)}</div>`;
}

// Where this session is against the ceiling the reader picked (or the model's own window when there is none).
// Double-click opens the picker, exactly like the model beside it.
function contextSegHtml(stats, thread, contextLimit) {
  const used = Number.isFinite(stats.context_used) ? fmtTokens(stats.context_used) : null;
  const window = Number.isFinite(stats.context_max) && stats.context_max > 0 ? stats.context_max : null;
  const ceiling = contextLimit && window ? Math.min(contextLimit, window) : contextLimit || window;
  if (!ceiling) return "";
  const over = Number.isFinite(stats.context_used) && stats.context_used > ceiling;
  const shown = used ? `${used}/${fmtTokens(ceiling)}` : `ctx ${fmtTokens(ceiling)}`;
  const why = contextLimit
    ? `this card measures its context against ${fmtTokens(contextLimit)}${window ? ` (the model's own window is ${fmtTokens(window)})` : ""} — click to cycle through the sizes, right-click for the full list`
    : `the model's context window${window ? ` (${fmtTokens(window)})` : ""} — click to cycle through the sizes, right-click for the full list`;
  return `<button type="button" class="stat stat-ctx${over ? " is-over" : ""}" data-context-pick="${esc(thread)}" title="${esc(why)}">${esc(shown)}<span class="stat-caret">\u2304</span></button>`;
}

// Dollars, at the size they actually come in. A session often costs well under a cent, and "$0.00" for a
// session that did cost something reads as free: anything under a cent is shown as such. Above a thousand the
// cents stop meaning anything and the figure is rounded with its thousands separated.
function fmtUsd(usd) {
  const n = Number(usd);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n === 0) return "$0.00";
  if (n < 0.01) return "<$0.01";
  if (n >= 1000) return `$${Math.round(n).toLocaleString("en-US")}`;
  return `$${n.toFixed(2)}`;
}

// What this session has spent, in tokens and in dollars — the session's own cumulative totals, which is not
// the same thing as how full its context is. The context bar beside this legitimately falls when the
// transcript is compacted; these two must not, so they are read from the store's cumulative counters and are
// never derived from the context figure. The `~` is this readout's own mark for an estimate (the panel's
// cached prices, or the gateway's own estimate); without it the figure is what was actually billed.
function usageSegHtml(stats) {
  const hasIn = Number.isFinite(stats.input_tokens);
  const hasOut = Number.isFinite(stats.output_tokens);
  if (!hasIn && !hasOut) return "";
  const tokens = `\u2211 ${fmtTok(stats.input_tokens || 0)} in / ${fmtTok(stats.output_tokens || 0)} out`;
  const money = Number.isFinite(stats.cost_usd) ? `${stats.cost_estimated ? "~" : ""}${fmtUsd(stats.cost_usd)}` : "";
  const why = [
    `${tokens} is this session's cumulative token total — every call's share added up, not how full the context is now` +
      (stats.cache_read_tokens ? `, and ${fmtTok(stats.cache_read_tokens)} prompt tokens were read back from the prompt cache besides` : "") +
      ` — so it keeps rising when the transcript is compressed and is the same figure after a panel restart`,
    money ? `${money} is what this session has cost: ${stats.cost_note || "priced from the store"}` : stats.cost_note || "",
    stats.cost_other_usd
      ? `${fmtUsd(stats.cost_other_usd)} more has gone on this session's own background review, compaction and approvals — recorded by the store separately, and not part of the counts above`
      : "",
  ]
    .filter(Boolean)
    .join("; ");
  return `<span class="stat stat-usage" title="${esc(why)}">${esc(money ? `${tokens} \u00b7 ${money}` : tokens)}</span>`;
}

function statsLine(stats, model = null, thread = "", contextLimit = null) {
  // The model is a control even when there are no numbers to put beside it: it is the one place a session's model can
  // be changed, and a card whose run left no usage still needs to say (and offer) it.
  if (!stats || typeof stats !== "object") {
    const bits = [model ? modelSegHtml(model, thread) : "", contextLimit ? contextSegHtml({}, thread, contextLimit) : ""].filter(Boolean);
    return bits.length ? `<span class="job-stats mono">${bits.join(" · ")}</span>` : "";
  }
  const segs = [];
  const window = Number.isFinite(stats.context_max) && stats.context_max > 0 ? stats.context_max : null;
  const ceiling = contextLimit && window ? Math.min(contextLimit, window) : contextLimit || window;
  const pct =
    ceiling && Number.isFinite(stats.context_used) ? (stats.context_used / ceiling) * 100 : Number.isFinite(stats.context_percent) ? stats.context_percent : null;
  const mark = stats.context_estimated ? "~" : "";
  const known = Number.isFinite(stats.context_used) && Number.isFinite(stats.context_max) && stats.context_max > 0;
  // Kept out of `segs`: that list is escaped when it is joined, and this one is markup (a button).
  const ctxSeg = known ? contextSegHtml(stats, thread, contextLimit) : "";
  // The bar itself is held apart from the rest of `segs` so the session's cumulative counts can sit directly
  // beside it — the pair reads as "how full the context is now, and how much has gone through it altogether".
  let bar = "";
  if (known) {
    if (pct !== null) bar = `${contextBar(pct)} ${mark}${Math.round(pct)}%`;
  } else if (pct !== null) {
    bar = `${mark}${Math.round(pct)}%`;
  }
  if (Number.isFinite(stats.cache_hit_pct)) segs.push(`\u25ce ${stats.cache_hit_pct.toFixed(1)}%`);
  // Latency and throughput are the two figures the store does not record: they are computed over the
  // turn's wall clock minus its tool time, so they are marked as estimates rather than presented as
  // measurements. Cache, context and compactions are exact.
  const est = (flag) => (flag ? "~" : "");
  if (Number.isFinite(stats.avg_latency_s)) segs.push(`\u25f7 ${est(stats.latency_estimated)}${stats.avg_latency_s.toFixed(1)}s`);
  if (Number.isFinite(stats.avg_tps)) segs.push(`\u2191 ${est(stats.tps_estimated)}${Math.round(stats.avg_tps)} t/s`);
  // Shown even at 0: a compaction count that only appears after the first compaction reads as a
  // missing number, and this one is a real measurement.
  // Compactions get their own mark. \u29c9 was already the panel/agent glyph everywhere else in the board, so
  // the same square meant "an agent lives here" and "this transcript was compacted N times". A double arrow
  // pressed down reads as "condensed" and collides with nothing.
  if (Number.isFinite(stats.compressions)) segs.push(`\u21ca ${stats.compressions}`);
  const usageSeg = usageSegHtml(stats);
  if (!segs.length && !bar && !usageSeg) return "";
  // The model leads the line: these figures describe what that model did, and the id's owner prefix is
  // dropped for width (the full id stays in the tooltip).
  const modelSeg = model ? modelSegHtml(model, thread) : "";
  const title =
    "this session's usage: context occupancy, prompt-cache hit rate, and \u21ca = how many times the transcript was compacted into a summary; " +
    "latency and t/s are estimated from the turn's wall clock (~). \u2211 in / out are this session's cumulative token totals — not the current context occupancy — so they keep rising when the transcript is compacted; " +
    "the dollar figure beside them is what the session has cost, and a ~ in front of it means an estimate (hover it to see which price it came from)";
  const body = [modelSeg, ctxSeg, bar ? `<span class="stat">${esc(bar)}</span>` : "", usageSeg, segs.map((s) => `<span class="stat">${esc(s)}</span>`).join('<span class="stat-sep">\u2502</span>')]
    .filter(Boolean)
    .join('<span class="stat-sep">\u2502</span>');
  // A span, not a div: the readout belongs on the footer line with the outcome and the token count,
  // to their right, and a block element there costs a line of card height for nothing.
  return `<span class="job-stats mono" title="${esc(title)}">${body}</span>`;
}
