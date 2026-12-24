// WHAT A SESSION COST AND TOOK, AND WHAT THE TASK'S SESSIONS COME TO (queue row 1285).
//
// The reader answered four questions on 2026-12-19T06:12Z and this file pins the answers as the rules they are:
//
//   1. a session row reads `$0.42 · 12m` - the cost and the duration, compact - with the TOKEN count in its hover
//      title and NOT on the row;
//   2. the task's tally is a LIVE SUM of its sessions, marked "so far" while the row is open and frozen to a plain
//      total once it is done;
//   3. an estimated figure is PREFIXED with a tilde and its hover says "gateway estimate" in those words;
//   4. scope: the session rows and the tally only. The compact card (the Initiatives fold) draws neither, and no
//      other surface of the card is touched.
//
// THE FIGURES ARE THE RECORD'S OWN. Every job record already carries `stats.cost_usd` (with `cost_estimated`,
// `cost_basis` "record" and `cost_note`), `durationMs` and `tokens {total,input,output}`, so this row computes no
// price at all: the fixtures below are records measured off the live store, kept verbatim in every field the
// renderer reads. The money is FAKED only where a case needs a figure the store had not produced yet (a billed
// record, an unpriced one), and each of those says so in its name.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { queueCardsSource, sliceBetween, sliceRegions } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const statsRow = read("../public/board/stats-row.js");
const css = readStyleSheets().replace(/\r\n/g, "\n");
const cards = queueCardsSource();
const region = sliceRegions(cards, "the queue sub-tab");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
// The page's own dollar formatter, sliced out of public/board/stats-row.js (the stats row moved there from app.js
// in row 1361's cut 9): the card row and this test cannot drift on "$9.18"
// against "$9.2", and a figure under a cent keeps reading "<$0.01" rather than "free".
const fmtUsd = new Function(`${sliceBetween(statsRow, "function fmtUsd(usd) {", "// What this session has spent", "public/board/stats-row.js")}; return fmtUsd;`)();

const build = (settings = { taskPriceLimitUsd: 10 }) => {
  // THE PRICE LIMIT IS A SETTING NOW (queue row 1322), so the renderer reads `state.settings.taskPriceLimitUsd` where it
  // decides the chip's band. The sliced region is built inside a `new Function`, so the page's `state` has to be handed
  // in there the way `esc` and `fmtUsd` already are; the object is returned so a case can clear the limit without
  // rebuilding. 10 is the default a panel that has never saved the setting serves, which is what these cases pin.
  const state = { settings: { ...settings } };
  const api = new Function(
    "esc",
    "fmtUsd",
    "assistantIds",
    "sessionById",
    "assistantThreadName",
    "state",
    `${region}
return { taskCardHtml, queueTaskTally, queueSessionCostHtml, queueSessionTokens, queueSessionTook };`,
  )(esc, fmtUsd, () => ["assistant-3"], (id) => ({ id, name: `Assistant ${id}` }), (t) => t, state);
  const full = (row, jobs = new Map(), own = "assistant-3") => api.taskCardHtml(row, "full", { own, jobs });
  const compact = (row, jobs = new Map(), own = "assistant-3") => api.taskCardHtml(row, "compact", { own, jobs });
  return { ...api, state, full, compact };
};

// ONE SESSION'S RECORD, exactly as GET /api/jobs serves it: job 45bf7e2b, measured 2026-12-19 off the live store
// (a done turn on panel-assistant-3, 19.6 s, $9.175828 recorded by the gateway).
const measuredDone = (over = {}) => ({
  id: "45bf7e2b",
  thread: "panel-assistant-3",
  status: "done",
  startedAt: "2026-12-19T04:02:11.000Z",
  endedAt: "2026-12-19T04:02:30.604Z",
  durationMs: 19604,
  tokens: { total: 383855, input: 381871, output: 1984 },
  stats: {
    input_tokens: 96400516,
    output_tokens: 1122355,
    cache_read_tokens: 254675328,
    cache_hit_pct: 72.5,
    cost_usd: 9.175828,
    cost_estimated: true,
    cost_basis: "record",
    cost_note: "the gateway's own recorded estimate (provider_models_api)",
    cost_models: 1,
  },
  ...over,
});

// A LIVE turn: the store has the running counters on `stats` but no `durationMs`, no `endedAt` and no `tokens` yet
// (job 94e41494, measured the same minute, 12 minutes into its run).
const measuredLive = (startedAt) => ({
  id: "94e41494",
  thread: "wtgui-read-queue-row-1285-in-full-632c99",
  status: "running",
  startedAt,
  endedAt: null,
  durationMs: null,
  tokens: null,
  stats: {
    input_tokens: 7376,
    output_tokens: 1030,
    cache_read_tokens: 107648,
    cache_hit_pct: 93.6,
    cost_usd: 0.001365,
    cost_estimated: true,
    cost_basis: "record",
    cost_note: "the gateway's own recorded estimate (provider_models_api)",
  },
});

const task = (over = {}) => ({ id: 1285, title: "time and $ per agent session", state: "running", files: [], ...over });
const rowOf = (markup, cls) => {
  // Queue row 1301 gave the tally a band class after its own (`as-task-tally is-under`), so the class attribute is
  // matched up to a space OR the closing quote rather than by exact equality: the element's text is still read the same
  // way, from the tag's own `>` to its close.
  const at = markup.search(new RegExp(`class="${cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?: |")`));
  if (at < 0) return "";
  // The element's own text, from the class attribute to its closing tag: the span/div being read carries no nested
  // element, so the next ">" after the title= is its content.
  const open = markup.indexOf(">", at);
  const close = markup.indexOf("</", open);
  return markup.slice(open + 1, close);
};
const costSpan = (markup) => {
  const at = markup.indexOf('class="as-task-agent-cost"');
  return at < 0 ? "" : markup.slice(at, markup.indexOf("</span>", at) + 7);
};
const titleOf = (element) => (element.match(/title="([^"]*)"/) || [])[1] || "";

test("the row's time is coarse on purpose: seconds, then whole minutes, hours and days", () => {
  const { queueSessionTook } = build();
  assert.equal(queueSessionTook(19604), "20s", "19.6 s rounds to the second a reader reads");
  assert.equal(queueSessionTook(60_000), "1m");
  assert.equal(queueSessionTook(12 * 60_000 + 4_000), "12m", "12m04s is the console's readout, not this row's");
  assert.equal(queueSessionTook(3 * 3600_000), "3h");
  assert.equal(queueSessionTook(2 * 86400_000), "2d");
});

test("a done session row reads `~$9.18 · 20s` and keeps the tokens in its hover", () => {
  const { full } = build();
  const job = measuredDone();
  const markup = full(task({ threads: ["panel-assistant-3"], thread: "panel-assistant-3" }), new Map([["panel-assistant-3", job]]));
  const span = costSpan(markup);
  assert.equal(rowOf(span, "as-task-agent-cost"), "~$9.18 · 20s", "the cost and the duration, compact");
  assert.match(span, /data-as-qcost="estimate"/);
  const why = titleOf(span);
  assert.match(why, /gateway estimate/, "the marker's meaning is in the hover, in those words");
  assert.match(why, /383,855 tokens/, "the token count is in the hover");
  assert.match(why, /20s is how long its last turn took/);
  assert.doesNotMatch(rowOf(span, "as-task-agent-cost"), /token/i, "the row carries no token count");
});

test("the tilde is the estimate's mark, and a billed record goes without it", () => {
  const { full, queueSessionCostHtml } = build();
  const billed = measuredDone({ stats: { ...measuredDone().stats, cost_estimated: false, cost_basis: "record", cost_note: "what was actually billed" } });
  const span = queueSessionCostHtml(billed);
  assert.equal(rowOf(span, "as-task-agent-cost"), "$9.18 · 20s", "no tilde on a figure that was billed");
  assert.match(span, /data-as-qcost="billed"/);
  assert.doesNotMatch(titleOf(span), /gateway estimate/);
  const markup = full(task({ threads: ["panel-assistant-3"], thread: "panel-assistant-3" }), new Map([["panel-assistant-3", billed]]));
  assert.match(markup, /data-as-qcost="billed"/);
});

test("a live turn reads the record's own clock instead of no time at all", () => {
  const { queueSessionCostHtml } = build();
  const started = new Date(Date.now() - 12 * 60_000).toISOString();
  const span = queueSessionCostHtml(measuredLive(started));
  assert.equal(rowOf(span, "as-task-agent-cost"), "~&lt;$0.01 · 12m", "a live figure under a cent still reads as spent");
  const why = titleOf(span);
  assert.match(why, /12m so far - its turn is still running/);
  assert.match(why, /8,406 tokens on its last turn/, "the live counters on stats answer when tokens.total is absent");
  assert.match(why, /gateway estimate/);
});

test("a session with no priced record shows its time and no invented zero", () => {
  const { queueSessionCostHtml, full } = build();
  const unpriced = measuredDone({ stats: { input_tokens: 1200, output_tokens: 90 } });
  const span = queueSessionCostHtml(unpriced);
  assert.equal(rowOf(span, "as-task-agent-cost"), "20s", "no dollar figure at all");
  assert.doesNotMatch(span, /\$/, "never $0.00 for a session nobody priced");
  const markup = full(task({ threads: ["panel-assistant-3"], thread: "panel-assistant-3" }), new Map([["panel-assistant-3", unpriced]]));
  assert.doesNotMatch(markup, /class="as-task-tally/, "and no tally either");
});

test("nothing to say draws nothing: a job with no record and no clock", () => {
  const { queueSessionCostHtml } = build();
  assert.equal(queueSessionCostHtml(null), "");
  assert.equal(queueSessionCostHtml({ id: "x", thread: "t", status: "queued" }), "");
});

test("the task's tally sums its sessions, marked `so far` while the task is open", () => {
  const { full, queueTaskTally } = build();
  const jobs = new Map([
    ["panel-assistant-3", measuredDone()],
    ["wtgui-a", measuredDone({ id: "a", thread: "wtgui-a", durationMs: 101107, stats: { ...measuredDone().stats, cost_usd: 0.42 } })],
    ["wtgui-b", measuredDone({ id: "b", thread: "wtgui-b", durationMs: 5000, stats: { ...measuredDone().stats, cost_usd: 0.05 } })],
  ]);
  const running = task({ threads: ["panel-assistant-3", "wtgui-a", "wtgui-b"] });
  const div = queueTaskTally(running, "assistant-3", jobs, running.threads);
  assert.equal(rowOf(div, "as-task-tally"), "~$9.65 so far", "$9.175828 + $0.42 + $0.05, summed from the records");
  assert.match(div, /data-as-qtally-sessions="3"/);
  assert.doesNotMatch(div, /data-as-qtally-fixed/);
  const why = titleOf(div);
  assert.match(why, /3 sessions on this task, summed from their own records/);
  assert.match(why, /gateway estimate/);
  assert.match(why, /the task is not done/);
  // ...and it is drawn on the card as the META LINE's first chip, above the session rows it sums (queue row 1301 moved
  // it there from the facts block, which is where row 1285 first drew it).
  const markup = full(running, jobs);
  const metaAt = markup.indexOf('class="as-task-meta-line"');
  const factsAt = markup.indexOf('class="as-task-facts"');
  const tallyAt = markup.indexOf('class="as-task-tally');
  assert.ok(metaAt >= 0 && tallyAt > metaAt && tallyAt < factsAt, "the tally rides on the meta line, above the session rows");
});

test("a done task's tally is frozen: a plain total, no `so far`, no marker", () => {
  const { queueTaskTally } = build();
  const jobs = new Map([
    ["panel-assistant-3", measuredDone()],
    ["wtgui-a", measuredDone({ id: "a", thread: "wtgui-a", stats: { ...measuredDone().stats, cost_usd: 0.42 } })],
  ]);
  const done = task({ state: "done", threads: ["panel-assistant-3", "wtgui-a"] });
  const div = queueTaskTally(done, "assistant-3", jobs, done.threads);
  assert.equal(rowOf(div, "as-task-tally"), "~$9.60", "the total, and nothing after it");
  assert.match(div, /data-as-qtally-fixed/);
  assert.match(titleOf(div), /the task is done, so this is the final total/);
});

test("one session counted once, however many times the thread list names it", () => {
  const { queueTaskTally } = build();
  const jobs = new Map([["panel-assistant-3", measuredDone()]]);
  const twice = queueTaskTally(task({ threads: ["panel-assistant-3", "panel-assistant-3"] }), "assistant-3", jobs, ["panel-assistant-3", "panel-assistant-3"]);
  assert.equal(rowOf(twice, "as-task-tally"), "~$9.18 so far");
  assert.match(twice, /data-as-qtally-sessions="1"/);
});

test("the price limit is the panel SETTING, so the same sum changes band when the reader moves it", () => {
  // Queue row 1322. One task, one priced session ($9.18), four limits: 20 puts the sum under half, 10 (the default) in
  // the amber band, 5 over it, and 0 or an empty value means NO limit. The chip's own figure never moves, so the band is
  // the only thing under test, and it is read from `state.settings.taskPriceLimitUsd` rather than from a constant in the
  // renderer: a hard-coded 10 would answer "close" to all four.
  const jobs = new Map([["panel-assistant-3", measuredDone()]]);
  const one = task({ threads: ["panel-assistant-3"], thread: "panel-assistant-3" });
  const bandAt = (limit) => {
    const b = build(limit === undefined ? {} : { taskPriceLimitUsd: limit });
    const div = b.queueTaskTally(one, "assistant-3", jobs, one.threads);
    return { div, state: (div.match(/data-as-qtally-state="([a-z]+)"/) || [])[1] || "" };
  };
  assert.equal(bandAt(20).state, "under", "$9.18 is under half of a $20 limit");
  assert.equal(bandAt(10).state, "close", "$9.18 is over half of the default $10, and under it");
  assert.equal(bandAt(5).state, "over", "$9.18 is over a $5 limit");
  assert.equal(bandAt(9.175828).state, "over", "exactly the limit is red, never amber (the record sums to 9.175828, printed $9.18)");
  for (const cleared of [0, "", null]) {
    const m = bandAt(cleared);
    assert.equal(m.state, "unlimited", `${JSON.stringify(cleared)} means NO limit`);
    assert.match(m.div, /class="as-task-tally is-unlimited"/);
    assert.match(titleOf(m.div), /no price limit is set/, "the hover says plainly that nothing is limited");
    assert.doesNotMatch(titleOf(m.div), /price limit of|under half|over half/, "and does not claim a band it is not in");
  }
  // A page that has not received the settings payload yet falls back to the panel's own default rather than to a colour
  // nobody set: the band is the same as the served 10.
  assert.equal(bandAt(undefined).state, "close", "an absent key is the panel's default of 10");
});

test("a card with nothing priced draws nothing at all, with a limit or with none", () => {
  const withLimit = build();
  const none = build({ taskPriceLimitUsd: 0 });
  for (const b of [withLimit, none]) {
    assert.equal(b.queueTaskTally(task({ threads: ["wtgui-none"] }), "assistant-3", new Map(), ["wtgui-none"]), "");
    assert.doesNotMatch(b.full(task({ threads: ["wtgui-none"], thread: "wtgui-none" }), new Map()), /as-task-tally/);
  }
});

test("a task with no priced session yet shows no tally at all, not $0.00", () => {
  const { queueTaskTally, full } = build();
  assert.equal(queueTaskTally(task({ threads: ["wtgui-none"] }), "assistant-3", new Map(), ["wtgui-none"]), "");
  assert.equal(queueTaskTally(task({ threads: [] }), "assistant-3", new Map(), []), "");
  assert.doesNotMatch(full(task({ threads: ["wtgui-none"], thread: "wtgui-none" }), new Map()), /as-task-tally/);
  assert.doesNotMatch(full(task({ threads: [] }), new Map()), /\$0\.00/);
});

test("scope: the compact card draws neither figure, so the Initiatives fold is unchanged", () => {
  const { compact } = build();
  const jobs = new Map([["panel-assistant-3", measuredDone()]]);
  const markup = compact(task({ threads: ["panel-assistant-3"], thread: "panel-assistant-3", state: "running" }), jobs);
  assert.doesNotMatch(markup, /as-task-agent-cost/);
  assert.doesNotMatch(markup, /as-task-tally/);
});

test("the run chip is still the session row's last element (#410), with the figures left of it", () => {
  const { full } = build();
  const jobs = new Map([["panel-assistant-3", measuredDone()]]);
  const markup = full(task({ threads: ["panel-assistant-3"], thread: "panel-assistant-3", runId: "run_live0001", runBy: "run", runStatus: "done" }), jobs);
  const row = markup.slice(markup.indexOf('class="as-task-agent"'));
  assert.match(row, /class="as-task-agent-cost"[^>]*>[^<]*<\/span>\s*<span class="as-task-agent-run"/, "the figures sit between the status chip and the run chip");
});

test("the two new classes are styled by the queue sheet, and the sheet is the one the page links", () => {
  assert.match(css, /\.as-qpane \.as-task-agent \.as-task-agent-cost \{[^}]*white-space: nowrap;/);
  // Queue row 1301 moved the tally onto the meta line: the rule is a chip now (`flex: none` and a pill radius, the same
  // pill the run budget wears) and its three colour states are the panel's own green, amber and red.
  assert.match(css, /\.as-qpane \.as-task-tally \{[^}]*flex: none;[^}]*border-radius: 999px;/);
  assert.doesNotMatch(css, /\.as-qpane \.as-task-tally \{[^}]*flex: 1 0 100%;/, "it is no longer a row of its own");
  for (const [state, ink] of [["is-under", "#7ee787"], ["is-close", "#f0c674"], ["is-over", "#ff9c94"]]) {
    assert.match(css, new RegExp(`\\.as-qpane \\.as-task-tally\\.${state} \\{[^}]*color: ${ink};`), `the ${state} chip carries ${ink}`);
  }
  // NO LIMIT IS A FOURTH STATE, AND IT IS NOT ONE OF THE THREE (queue row 1322): its own rule, in the panel's neutral
  // tokens, and neither of the warning colours.
  assert.match(css, /\.as-qpane \.as-task-tally\.is-unlimited \{[^}]*color: var\(--dim\);[^}]*background: var\(--panel-2\);[^}]*border-color: var\(--line\);/);
  assert.doesNotMatch(css, /\.as-qpane \.as-task-tally\.is-unlimited \{[^}]*(#7ee787|#f0c674|#ff9c94)/, "neither green, amber nor red");
  const index = read("../public/index.html");
  assert.match(index, /\/queue\.css/, "public/queue.css is linked by the page the card is drawn in");
});

test("the standalone verifier hands the card the page's own `state`, or it never draws one (queue row 1502)", () => {
  // THE GATE BUILDS THE CARD WITHOUT A PAGE, SO THE PAGE'S GLOBALS ARE ITS ARGUMENTS. tools/verify-session-cost.mjs
  // rebuilds the shipped bodies inside a `new Function`; every name those bodies read from the page has to be passed in,
  // and queue row 1322 made the tally read `state.settings.taskPriceLimitUsd`. The harness was never given `state`, so
  // the gate threw `ReferenceError: state is not defined` at its first card, on main, before a single check - and every
  // worker that touched this lane had to re-prove the red was not its own. This test pins the wiring that was missing:
  // the harness cannot be imported (it is a script with top-level browser work), so its own parameter list and call are
  // read here, against the declaration `state` really has in the page.
  const verifier = read("../tools/verify-session-cost.mjs");
  const params = (verifier.match(/new Function\(\r?\n([\s\S]*?)\r?\n\s*`/) || [])[1] || "";
  assert.match(params, /"state"/, "the renderer's parameter list carries the page's state");
  assert.match(verifier, /`,\r?\n\)\(esc, fmtUsd, [\s\S]*?pageState\);/, "and the call passes a settings object in that slot");
  const app = read("../public/app.js");
  assert.match(app, /^const state = \{/m, "state is the page global public/app.js declares, not a name this gate may invent");
  // A NAME THE CARD GAINS AND THE HARNESS DOES NOT PASS IS A HARNESS GAP, NEVER A PRODUCT FAILURE: the build is guarded
  // so the next one exits 2 (never a pass) saying which name it was, instead of dying mid-render.
  assert.match(verifier, /error && error\.name === "ReferenceError"/, "the page build catches a missing page name");
  assert.match(verifier, /HARNESS-NOT-RUN/, "and says on its own line that the harness could not run");
});
