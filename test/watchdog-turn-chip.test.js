// What the page says about a turn the panel's watchdog started.
//
// The watchdog does not ask a question: it POSTs its own announcement as the turn's prompt, so the prompt literally
// begins "Watchdog: LONG RUN ...". The old chip read that PREFIX, which gave one fact two sources: a turn whose
// origin said the assistant wrote it could wear a watchdog chip as well, and a turn whose origin said watchdog could
// wear none. The chip now comes from the origin record and from nothing else (turnSource in public/turns.js), the
// prompt no longer adds one, and the inline prompt still drops the opener when the record says watchdog so the
// request is what the head shows.
//
// Read out of the page and run with no browser, like test/session-replaced-ui.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceRegion, sliceBetween } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";

const src = readFileSync(new URL("../public/turns.js", import.meta.url), "utf8");
const css = readStyleSheets();
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const region = sliceRegion(src, "turn origin");
// Name the anchor inside the region before asserting on it: a failure then says the code left its section rather
// than that a class vanished.
assert.match(region, /function turnSource\(turn\) \{/, "turnSource is not in the turn origin section");
assert.match(region, /function originHtml\(turn\) \{/, "originHtml is not in the turn origin section");

const display = sliceBetween(src, "const ATTACH_BLOCK_RE", "// What the reader attached to this turn");
const head = sliceBetween(src, "function turnHead(turn, index, open, copy = \"\", inline = false) {", "function inlinePrompt(turn, inline) {");
const { originHtml, turnSource, watchdogPromptText, displayPrompt, WATCHDOG_TITLE } = new Function(
  "esc",
  `${region}; ${display}; return { originHtml, turnSource, watchdogPromptText, displayPrompt, WATCHDOG_TITLE };`,
)(esc);

// The head calls the one derivation exactly once, and no prompt-prefix chip producer survives to sit beside it.
assert.equal((head.match(/\$\{originHtml\(turn\)\}/g) || []).length, 1, "the head draws originHtml once");
assert.doesNotMatch(head, /watchdogHtml|isWatchdogTurn\(/);

const words = (html) => html.replace(/<[^>]*>/g, "").trim();
const title = (html) => (/title="([^"]*)"/.exec(html) || [])[1] || "";

// The store's own shape: the ledger turn lib/assistant.js opens carries `origin: {kind: "watchdog", alerts, reason}`.
const WATCHDOG = {
  id: "612bcbae",
  thread: "panel-assistant",
  prompt: "Watchdog: LONG RUN 71641c06 - Move board and charter markers out of system briefing has been running 71 min",
  origin: { kind: "watchdog", alerts: ["a1b2c3"], reason: "LONG RUN 71641c06 - Move board and charter markers has been running 71 min" },
};

test("a watchdog turn wears one dark lowercase chip, from its origin record", () => {
  const html = originHtml(WATCHDOG);
  assert.equal((html.match(/class="turn-origin/g) || []).length, 1, "exactly one chip");
  assert.match(html, /class="turn-origin is-watchdog mono"/, "the chip carries the dark variant's class");
  assert.equal(words(html), "watchdog", "the chip reads lowercase watchdog and nothing else");
  // The prompt is not drawn on the chip: the words live in the inline prompt, once.
  assert.doesNotMatch(words(html), /LONG RUN/);
});

test("the tooltip names the panel's watchdog and carries the record's reason", () => {
  const t = title(originHtml(WATCHDOG));
  assert.match(t, /the panel's watchdog/);
  assert.match(t, /has been running 71 min/, "the reason the sentry gave is in the title");
  assert.equal(title(originHtml({ id: "x", prompt: "Watchdog: a bare one", origin: { kind: "watchdog" } })), WATCHDOG_TITLE);
});

test("the prompt prefix alone draws NO chip: the record is the only source", () => {
  // The exact prompt from the store, with no origin recorded, is a turn nobody has said the source of.
  const silent = { id: "612bcbae", thread: "panel-assistant", prompt: WATCHDOG.prompt, origin: null };
  assert.equal(originHtml(silent), "", "no origin, no chip");
  assert.equal(turnSource(silent), null);
  // And a prompt that says nothing about a watchdog still wears the chip its ORIGIN records.
  const quiet = { id: "612bcbae", prompt: "please look at this run", origin: WATCHDOG.origin };
  assert.equal(words(originHtml(quiet)), "watchdog");
});

test("the inline prompt drops the sentry's opener only when the origin says watchdog", () => {
  assert.equal(
    displayPrompt(WATCHDOG.prompt, WATCHDOG),
    "LONG RUN 71641c06 - Move board and charter markers out of system briefing has been running 71 min",
  );
  // The same words on a turn with no such record keep their first two words.
  assert.equal(displayPrompt(WATCHDOG.prompt, { ...WATCHDOG, origin: null }), WATCHDOG.prompt);
  assert.equal(displayPrompt(WATCHDOG.prompt, { ...WATCHDOG, origin: { kind: "assistant-reply", by: "assistant" } }), WATCHDOG.prompt);
  // Only at the START, and only the word AND the space: a bare "Watchdog:" is a different string.
  assert.equal(watchdogPromptText("why did Watchdog: fire", WATCHDOG), "why did Watchdog: fire");
  assert.equal(watchdogPromptText("Watchdog:", WATCHDOG), "Watchdog:");
  assert.equal(watchdogPromptText("", WATCHDOG), "");
  assert.equal(watchdogPromptText(null, WATCHDOG), "");
});

test("a watchdog turn never carries a second chip", () => {
  // A prompt that begins with the old prefix, and an origin saying the assistant wrote the turn: one chip, and it
  // is the assistant's. This is the fold: there is no prompt-prefix chip left to sit beside the record's.
  const both = originHtml({ ...WATCHDOG, origin: { kind: "assistant-reply", by: "assistant" } });
  assert.equal((both.match(/class="turn-origin/g) || []).length, 1, "one chip");
  assert.equal(words(both), "assistant");
  assert.doesNotMatch(both, /is-watchdog/);
  // And the request still drops the opener only because the record no longer says watchdog, not because of the chip.
  assert.equal(displayPrompt(WATCHDOG.prompt, { ...WATCHDOG, origin: { kind: "assistant-reply", by: "assistant" } }), WATCHDOG.prompt);
});

test("nothing from the job store is trusted as markup", () => {
  const html = originHtml({ id: "x", prompt: 'Watchdog: <script>alert(1)</script> "quoted"', origin: { kind: "watchdog", reason: "<script>alert(1)</script>" } });
  assert.doesNotMatch(html, /<script>/);
  assert.match(title(html), /&lt;script&gt;/, "the reason is drawn as text, escaped");
  assert.match(title(html), /the panel's watchdog/);
});

test("the dark variant is a grey box beside .turn-origin, and the purple chip keeps its colours", () => {
  const base = /\.turn-origin \{([^}]*)\}/.exec(css);
  assert.ok(base, ".turn-origin rule is in the stylesheet");
  assert.match(base[1], /background: #241d33/, "the assistant's chip is still the purple one");
  assert.match(base[1], /color: #c8a6ff/);
  const dark = /\.turn-origin\.is-watchdog \{([^}]*)\}/.exec(css);
  assert.ok(dark, "the dark variant sits beside .turn-origin");
  const body = dark[1];
  assert.match(body, /background: #14171b/, "near-black background");
  assert.match(body, /border-color: #333a44/, "grey border");
  assert.match(body, /color: #b6bec9/, "light grey text");
  // The box is inherited from .turn-origin, so size and radius are the same rule: nothing here resizes it.
  assert.doesNotMatch(body, /font-size|border-radius|padding/, "size and radius come from .turn-origin");
  assert.doesNotMatch(body, /#c8a6ff|#241d33|#3d3350/, "no purple in the watchdog chip");
});
