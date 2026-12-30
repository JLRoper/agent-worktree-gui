// The Clarify history's pure half: what a row IS, the order it takes, the search that narrows it, and the honest count
// over the cap.
//
// The popup (public/clarify-history.js) owns the DOM, the fetch and the geometry. Everything a test wants to pin down
// without a browser lives here, in the same shape as the other core modules: one global object, no DOM and no clock
// except the one passed in.
//
// THE THREE STATES, and why "closed" is one of them:
//
//   open      the question is still parked on the turn. Full colour, its choices shown, an "unanswered" marker.
//   answered  the reader chose. The row is greyed, the chosen answer is the strongest element in it, and the question
//             sits muted behind the answer: the answer is what the reader is scanning for.
//   closed    no answer exists because the card was cancelled, timed out, was withdrawn or the turn ended. It must NOT
//             be greyed like an answered row, and it must say WHY and how long it waited: "cancelled after 16m".
//
// The store bounds itself (lib/clarify-history.js keeps 400). This file bounds the RENDER, and every count it prints
// counts the store: "showing 50 of 137" is the total the popup was handed, never the number it chose to draw.
(function (root) {
  "use strict";

  /** Rows drawn before the reader asks for the rest. The footer names the total either way. */
  const RENDER_CAP = 50;
  // Four states: the store writes three (open, answered, closed) and the READ resolves a fourth (replied) only for a
  // row the store holds closed while the panel RECORDED the reply turn an answer landed on - a record, never a turn
  // that merely came next on the thread. An unknown status reads as closed, never as an answer.
  const STATES = ["open", "answered", "replied", "closed"];

  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  const asMs = (v) => {
    if (typeof v === "number" && Number.isFinite(v)) return v;
    const t = Date.parse(String(v || ""));
    return Number.isFinite(t) ? t : 0;
  };

  /** One of the states, defensively: an unknown status reads as closed, never as an answer nobody gave. */
  function stateOf(entry) {
    // An ITEM (the collapsed view, lib/clarify-history.js `collapseItems`) carries its resolved `state`; a stored row
    // carries `status`. The state wins when present, so both read through this one function.
    const s = String(entry?.state || entry?.status || "").trim();
    if (STATES.includes(s)) return s;
    return s ? "closed" : "open";
  }

  /** Newest first, by the store's own sequence (askedAt only breaks a tie a hand-edited file could create). */
  function ordered(entries) {
    return (Array.isArray(entries) ? entries : [])
      .filter((e) => e && typeof e === "object")
      .slice()
      .sort((a, b) => Number(b.seq || 0) - Number(a.seq || 0) || asMs(b.askedAt) - asMs(a.askedAt));
  }

  /** "16m", "2h", "3d". The span a row prints beside its age or in "cancelled after 16m". */
  function spanText(ms) {
    const n = Math.max(0, Number(ms) || 0);
    if (n < MIN) return "moments";
    if (n < HOUR) return `${Math.max(1, Math.round(n / MIN))}m`;
    if (n < DAY) return `${Math.round(n / HOUR)}h`;
    return `${Math.round(n / DAY)}d`;
  }

  /** The row's age: when it was asked, as the reader reads a list. */
  function ageText(entry, now = Date.now()) {
    const asked = asMs(entry?.askedAt);
    if (!asked) return "";
    const ms = Math.max(0, Number(now) - asked);
    if (ms < MIN) return "just now";
    return `${spanText(ms)} ago`;
  }

  /**
   * What a closed row says. The store records the word and the moment; the span is counted from the ASK, because
   * "cancelled after 16m" is about how long the reader's card was waiting, not when the row was tidied away. An item
   * collapsed from several attempts carries `closedAskedAt` - the attempt that actually closed - so a question asked
   * twice does not report the first ask's age as the second card's wait.
   */
  function closedLine(entry) {
    const why = String(entry?.closedWhy || "closed unanswered").trim() || "closed unanswered";
    const asked = asMs(entry?.closedAskedAt || entry?.askedAt);
    const at = asMs(entry?.closedAt || entry?.answeredAt);
    if (!asked || !at || at < asked) return why;
    return `${why} after ${spanText(at - asked)}`;
  }

  /** The answer as the row prints it: the exact text the reader chose (or the joined multi-select answer). */
  function answerText(entry) {
    return String(entry?.answer ?? "").trim();
  }

  /** The reply's own first line, when a reply is the only evidence of an answer. */
  function replyText(entry) {
    return String(entry?.reply?.text ?? "").trim();
  }

  /**
   * One attempt's own line, for the fold: when it was asked, and how it settled. Every attempt keeps its own time, so a
   * reader can see that the same question was asked at 14:02 and again at 14:09 rather than reading one averaged row.
   */
  function attemptLine(attempt, now = Date.now()) {
    const asked = asMs(attempt?.askedAt);
    const when = asked ? `asked ${ageText(attempt, now)}`.trim() : "asked at an unrecorded time";
    const state = stateOf(attempt);
    if (state === "answered") {
      const said = answerText(attempt);
      return `${when} · answered${said ? `: ${said}` : ""}`;
    }
    if (state === "open") return `${when} · still waiting`;
    return `${when} · ${closedLine(attempt)}`;
  }

  /** A question's first line, for the muted line under an answered row and the title of any row. */
  function questionLine(entry) {
    return String(entry?.question ?? "").replace(/\s+/g, " ").trim();
  }

  /** The three names a row carries, each falling back rather than printing an empty cell. */
  function namesOf(entry) {
    const tree = String(entry?.tree || "").trim();
    const agent = String(entry?.agent || entry?.thread || "").trim() || "an agent";
    const assistant = String(entry?.assistantName || "").trim();
    return { agent, tree: tree || "(no tree)", assistant: assistant || (entry?.assistantId ? String(entry.assistantId) : "no assistant") };
  }

  /**
   * THE TREE A RELATIVE PATH IN THE RECORD BELONGS TO: the asking turn's own worktree.
   *
   * A clarify question can name a file the reader is meant to open (`docs/reports/x.html`), and the panel's one
   * linkifier resolves a relative target only against a base (public/core/dom-format.js `fileAnchor`). The record
   * keeps two spellings of the same tree: `base` is the question's own field, written from the asking job's cwd
   * (lib/jobs.js `questionBaseFor`, what the turn's card draws with), and `treePath` is the history row's own name
   * for the tree the ask came from. `base` wins so the popup resolves a path exactly where the card did; `treePath`
   * is the fallback for a record written before `base` travelled with the question.
   *
   * Only an ABSOLUTE value is a base. A tree name (`wt-clarify`) is what the row prints beside the question, and a
   * relative base would resolve a path against the panel's own working directory - a "no such file" the reader
   * cannot tell from a deleted report.
   */
  function baseOf(entry) {
    for (const value of [entry?.base, entry?.treePath]) {
      const t = String(value ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
      if (/^[A-Za-z]:\//.test(t) || t.startsWith("/")) return t;
    }
    return "";
  }

  /**
   * THE SEARCH IS THE BOARD'S ONE MATCHER, over the fields a Clarify row is made of.
   *
   * `globalThis.wtLinkSearch` (public/core/link-search.js) is the rule the Links and Initiatives popups already use -
   * a space means AND, every term a case-insensitive substring, a double quoted phrase stays one term - and this file
   * only names WHAT a Clarify record is searched by. No second matcher lives here: `filterEntries` hands the query to
   * `parseQuery` and the row to `rowMatches`, so a word cannot mean one thing in one box and another somewhere else.
   *
   * The fields are the row the reader is looking at: its question, the thread and turn it came from, the three names
   * the row prints beside it, every label it offered, and the answer the reader chose (or the reply that stood in
   * for one when the card was answered on its turn). An EMPTY query narrows nothing.
   */
  const SEARCH_FIELDS = ["question", "source", "names", "labels", "answer"];

  /** One record as the matcher sees it: the fields above, each a plain string, multi-values joined by a newline. */
  function searchRecordOf(entry) {
    const names = namesOf(entry);
    const choices = (Array.isArray(entry?.choices) ? entry.choices : []).map((c) => String(c ?? "").trim()).filter(Boolean);
    const source = [entry?.thread, entry?.jobId, entry?.requestId].map((v) => String(v ?? "").trim()).filter(Boolean);
    return {
      question: questionLine(entry),
      source: source.join("\n"),
      names: [names.agent, names.tree, names.assistant].join("\n"),
      labels: choices.join("\n"),
      answer: answerText(entry) || replyText(entry),
    };
  }

  /**
   * The rows a query keeps, in the order the caller handed them in. `query` is the reader's own text, parsed by the
   * one parser; a query of only spaces keeps everything.
   */
  function filterEntries(entries, query) {
    const list = Array.isArray(entries) ? entries : [];
    const S = root.wtLinkSearch;
    if (!S || typeof S.parseQuery !== "function" || typeof S.rowMatches !== "function") return list.slice();
    const parsed = S.parseQuery(String(query ?? ""));
    if (!parsed.terms.length) return list.slice();
    return list.filter((entry) => S.rowMatches(searchRecordOf(entry), parsed, SEARCH_FIELDS));
  }

  /**
   * The page of rows the popup draws, with the honest total. `limit` is a render cap, never a filter: `total` is what
   * the caller handed in, `shown` is what will be drawn, and `more` says whether anything is held back.
   */
  function capOf(entries, limit = RENDER_CAP) {
    const all = ordered(entries);
    const total = all.length;
    const n = Number(limit);
    const want = Number.isFinite(n) && n > 0 ? Math.floor(n) : RENDER_CAP;
    const rows = all.slice(0, want);
    const shown = rows.length;
    return { rows, total, shown, more: total > shown, foot: footText(shown, total) };
  }

  /** "showing 50 of 137", and "showing all 12" when nothing is held back: no silent truncation either way. */
  function footText(shown, total) {
    const s = Math.max(0, Number(shown) || 0);
    const t = Math.max(0, Number(total) || 0);
    if (!t) return "no questions yet";
    if (s >= t) return `showing all ${t}`;
    return `showing ${s} of ${t}`;
  }

  /**
   * The four-direction count the popup prints, from the route's `fourDirections` summary. It is the design's
   * denominator: "N of M cards this week offered four directions". A week with no card asked says so rather than
   * printing "0 of 0", which reads like a failure instead of an empty week.
   */
  function fourDirectionsText(summary) {
    const s = summary && typeof summary === "object" ? summary : {};
    const week = Math.max(0, Number(s.week) || 0);
    const cards = Math.max(0, Number(s.weekCards) || 0);
    if (!cards) return "four directions: no card asked this week";
    return `four directions: ${week} of ${cards} card${cards === 1 ? "" : "s"} this week`;
  }

  root.wtClarifyHistory = {
    RENDER_CAP,
    STATES,
    stateOf,
    ordered,
    spanText,
    ageText,
    closedLine,
    answerText,
    replyText,
    attemptLine,
    questionLine,
    namesOf,
    baseOf,
    SEARCH_FIELDS,
    searchRecordOf,
    filterEntries,
    capOf,
    footText,
    fourDirectionsText,
  };
})(typeof window !== "undefined" ? window : globalThis);
