// What the page says about WHERE a turn came from.
//
// The reader asked whether the panel can tell a turn he typed from a turn an agent fed it, and the chip on the turn
// head answered "assistant woke itself" for the watchdog, the queue sweep, a watch, the cadence look and a waiting
// question alike - and the watchdog had a second path that read the prompt text, so one fact had two sources.
//
// The rule this file pins: ONE chip per turn, drawn from the turn's own `origin` record and from nothing else.
//   watchdog, sweep, watch, cadence, question   the wake's own bracket (lib/assistant/wakes.js rounds the reason)
//   the sender's own name                        an assistant-message origin
//   the seat that sent it, "assistant #2"       an assistant-to origin (a TO line's delivery, row 1171)
//   assistant                                    a turn the assistant wrote or started itself
//   (nothing)                                    a turn the reader typed, and any turn with no origin
//   one "From Assistant #N,"                     the body's leading preamble, retired when the origin is an
//                                                assistant seat (row 1204) - the chip already names the seat
// Read out of the page and run with no browser, like test/watchdog-turn-chip.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceRegion, sliceBetween } from "../tools/panel-testkit.mjs";

const src = readFileSync(new URL("../public/turns.js", import.meta.url), "utf8");
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const region = sliceRegion(src, "turn origin");
// Name the anchors inside the region before asserting on them: a failure then says the code left its section rather
// than that a chip vanished.
assert.match(region, /function turnSource\(turn\) \{/, "turnSource is not in the turn origin section");
assert.match(region, /function originHtml\(turn\) \{/, "originHtml is not in the turn origin section");

// displayPrompt and the head's inline line live below the region; both are read from the file rather than copied,
// so this pins what the page draws and not a paraphrase of it.
const display = sliceBetween(src, "const ATTACH_BLOCK_RE", "// What the reader attached to this turn");
const head = sliceBetween(src, "function turnHead(turn, index, open, copy = \"\", inline = false) {", "function inlinePrompt(turn, inline) {");
const { originHtml, turnSource, displayPrompt, WATCHDOG_TITLE } = new Function(
  "esc",
  `${region}; ${display}; return { originHtml, turnSource, displayPrompt, WATCHDOG_TITLE };`,
)(esc);

// The head is ONE chip and nothing else: it calls the one derivation once, and no second chip producer survives in
// this file to put a word beside it.
assert.equal((head.match(/\$\{originHtml\(turn\)\}/g) || []).length, 1, "the head draws originHtml once");
assert.doesNotMatch(head, /watchdogHtml|originAttributionHtml/);

const words = (html) => html.replace(/<[^>]*>/g, "").trim();
const title = (html) => (/title="([^"]*)"/.exec(html) || [])[1] || "";
const chipCount = (html) => (html.match(/class="turn-origin/g) || []).length;

// The store's own shapes, read off ~/.wag/state/jobs.json: the reason of a wake always starts with the bracket
// lib/assistant/wakes.js wrote there, and the kinds are the four the origin record carries.
const WATCHDOG = { kind: "watchdog", alerts: ["a1b2c3"], reason: "LONG RUN 71641c06 - a turn has been running 71 min" };
const CADENCE = { kind: "assistant-wake", event: false, reason: "[cadence] the 45-minute look, read every board's open rows", alerts: [] };
const SWEEP = { kind: "assistant-wake", event: false, reason: "[queuesweep] #1005 Document every POC-branch row", alerts: [] };
const WATCH = { kind: "assistant-wake", event: true, reason: "[watch] watch finished: spawned: Read the reports", alerts: [] };
const QUESTION = { kind: "assistant-wake", event: true, reason: "[question] waiting on your answer: The report is on the desk", alerts: [] };
const WATCHDOG_WAKE = { kind: "assistant-wake", event: true, reason: "[watchdog] LONG RUN 9c00d1d8 - Phase 2 step 6", alerts: ["z9"] };
const UNKNOWN_WAKE = { kind: "assistant-wake", event: true, reason: "[quiet] no new output for 4m on wtgui-depth", alerts: [] };
const DIRECTOR = { kind: "assistant-message", from: "assistant-5", name: "Director", id: "assistant-5", thread: "panel-assistant-5" };
const SEAT = { kind: "assistant-to", from: "assistant-2", name: "Assistant #2", id: "assistant-2", thread: "panel-assistant-2-r3" };
const SEAT_UNNAMED = { kind: "assistant-to", from: "assistant-4" };
const REPLY = { kind: "assistant-reply", by: "assistant", autonomy: "auto-safe" };
const TYPED = { kind: "assistant-reply", by: "reader", autonomy: "auto-safe" };

test("each origin kind draws its own short chip word", () => {
  const cases = [
    ["watchdog", WATCHDOG, "watchdog"],
    ["watchdog wake", WATCHDOG_WAKE, "watchdog"],
    ["cadence", CADENCE, "cadence"],
    ["queue sweep", SWEEP, "sweep"],
    ["watch", WATCH, "watch"],
    ["question", QUESTION, "question"],
    ["unknown wake bracket", UNKNOWN_WAKE, "assistant"],
    ["a message", DIRECTOR, "Director"],
    ["a delivery from another seat", SEAT, "assistant #2"],
    ["a delivery from a seat with no name", SEAT_UNNAMED, "assistant #4"],
    ["a reply the assistant wrote", REPLY, "assistant"],
    ["a spawn", { kind: "assistant-spawn", project: "agent-worktree-gui" }, "assistant"],
    ["a row refresh", { kind: "row-refresh", evidence: ["the branch moved"] }, "assistant"],
    ["a subagent delivery", { kind: "subagent-delivery", subagents: [{ index: 2, title: "the map" }] }, "from subagent #2 · the map"],
  ];
  for (const [label, origin, word] of cases) {
    const html = originHtml({ id: "t", prompt: "an ordinary request", origin });
    assert.equal(chipCount(html), 1, `${label} draws exactly one chip`);
    assert.equal(words(html), word, `${label} draws its own word`);
  }
});

test("a turn the reader typed is bare, and so is a turn with no origin", () => {
  assert.equal(originHtml({ id: "t", prompt: "the request I typed myself", origin: TYPED }), "", "a typed reply draws nothing");
  assert.equal(originHtml({ id: "t", prompt: "the request I typed myself" }), "", "no origin draws nothing");
  assert.equal(originHtml({ id: "t", prompt: "the request I typed myself", origin: null }), "", "a null origin draws nothing");
  assert.equal(originHtml(null), "", "and no turn at all draws nothing");
});

test("an origin this page does not know draws nothing rather than a wrong word", () => {
  assert.equal(originHtml({ id: "t", prompt: "x", origin: { kind: "who-knows" } }), "");
  assert.equal(originHtml({ id: "t", prompt: "x", origin: { kind: "" } }), "");
  // A wake with no reason at all has no source to name, so the true generic word is all it can say.
  assert.equal(words(originHtml({ id: "t", prompt: "x", origin: { kind: "assistant-wake" } })), "assistant");
});

test("the watchdog draws exactly one chip, and the prompt text never adds a second", () => {
  // The chip comes from the origin record: a watchdog turn is the watchdog's even when its prompt says nothing.
  const silent = originHtml({ id: "t", prompt: "please look at this", origin: WATCHDOG });
  assert.equal(chipCount(silent), 1);
  assert.equal(words(silent), "watchdog");
  // And a prompt that begins "Watchdog: " does NOT draw one on its own: no origin, no chip.
  assert.equal(originHtml({ id: "t", prompt: "Watchdog: LONG RUN 71641c06" }), "");
  // A turn whose prompt starts with the prefix but whose origin says the assistant wrote it draws ONE chip, the
  // assistant's, so the old prompt-prefix path cannot put a second chip beside it.
  const both = originHtml({ id: "t", prompt: "Watchdog: LONG RUN 71641c06", origin: REPLY });
  assert.equal(chipCount(both), 1, "never two chips");
  assert.equal(words(both), "assistant");
  assert.doesNotMatch(both, /is-watchdog/);
});

test("the dark chip is the watchdog's alone", () => {
  assert.match(originHtml({ id: "t", prompt: "x", origin: WATCHDOG }), /class="turn-origin is-watchdog mono"/);
  assert.match(originHtml({ id: "t", prompt: "x", origin: WATCHDOG_WAKE }), /class="turn-origin is-watchdog mono"/);
  for (const origin of [CADENCE, SWEEP, WATCH, QUESTION, DIRECTOR, SEAT, REPLY]) {
    const html = originHtml({ id: "t", prompt: "x", origin });
    assert.match(html, /class="turn-origin mono"/);
    assert.doesNotMatch(html, /is-watchdog/);
  }
});

test("the tooltip keeps the reason, and the autonomy when the record carries one", () => {
  assert.match(title(originHtml({ id: "t", prompt: "x", origin: WATCHDOG })), /71 min/, "the watchdog's reason is in the title");
  assert.match(title(originHtml({ id: "t", prompt: "x", origin: WATCHDOG })), /the panel's watchdog/);
  for (const origin of [CADENCE, SWEEP, WATCH, QUESTION, UNKNOWN_WAKE]) {
    assert.equal(title(originHtml({ id: "t", prompt: "x", origin })), origin.reason, "a wake's own reason is the title");
  }
  const reply = originHtml({ id: "t", prompt: "x", origin: REPLY });
  assert.match(title(reply), /written by the assistant/);
  assert.match(title(reply), /autonomy: auto-safe/);
  // A watchdog with no reason still says which watchdog it is.
  assert.equal(title(originHtml({ id: "t", prompt: "x", origin: { kind: "watchdog" } })), WATCHDOG_TITLE);
});

test("the head's opener is dropped only when the origin says the watchdog", () => {
  // The chip carries the two words, so the request starts the line.
  assert.equal(displayPrompt("Watchdog: LONG RUN 71641c06 - a run", { origin: WATCHDOG }), "LONG RUN 71641c06 - a run");
  // A reader's own request that happens to begin with the same words keeps them: no watchdog origin, no strip.
  assert.equal(displayPrompt("Watchdog: LONG RUN 71641c06 - a run", { origin: null }), "Watchdog: LONG RUN 71641c06 - a run");
  assert.equal(displayPrompt("Watchdog: why is this here", { origin: REPLY }), "Watchdog: why is this here");
  // The head draws exactly what displayPrompt says, with the one chip in front of it.
  assert.match(words(originHtml({ id: "t", prompt: "x", origin: WATCHDOG })), /^watchdog$/);
  assert.equal(displayPrompt("Watchdog: LONG RUN 71641c06 - a run", { origin: WATCHDOG }), "LONG RUN 71641c06 - a run");
});

test("nothing from the origin record is trusted as markup", () => {
  const html = originHtml({ id: "t", prompt: "x", origin: { kind: "assistant-message", name: '<script>alert(1)</script>' } });
  assert.doesNotMatch(html, /<script>/);
  assert.match(words(html), /&lt;script&gt;/, "the name is drawn as text, escaped");
  const wake = originHtml({ id: "t", prompt: "x", origin: { kind: "assistant-wake", reason: '<b>"quoted"</b>' } });
  assert.doesNotMatch(wake, /<b>/);
  assert.match(title(wake), /&quot;quoted&quot;/);
});

// THE THREE ORIGINS THE ROW NAMES (queue row 1171): a turn the reader typed, a turn a worker thread carries, and a
// turn another assistant delivered. The first two keep the header they had; the third draws the seat, in the sweep
// chip's own box.
test("a turn delivered by another assistant draws the seat, and reader and worker turns keep their header", () => {
  const typed = originHtml({ id: "t", prompt: "the request I typed myself", origin: TYPED });
  const worker = originHtml({ id: "t", prompt: "carry on with the tests", origin: { kind: "assistant-reply", by: "reader" } });
  assert.equal(typed, "", "a reader turn stays bare");
  assert.equal(worker, "", "a worker turn the reader started stays bare");
  // ...and the delivered turn: ONE chip, the seat's word, in the base purple box - the class a sweep chip wears.
  const html = originHtml({ id: "t", prompt: "From Assistant #2, on the reader's ask: the waveId rule", origin: SEAT });
  assert.equal(chipCount(html), 1, "one chip");
  assert.equal(words(html), "assistant #2");
  assert.match(html, /class="turn-origin mono"/, "the base chip box, which is the purple one");
  assert.doesNotMatch(html, /is-watchdog|gateway-chip/, "not the watchdog grey and not the profile blue");
  assert.match(html, /data-origin-kind="assistant-to"/, "the markup names what it is, not only the words it draws");
  // The tooltip can be traced back: the name it writes under and the thread it sent from.
  const t = title(html);
  assert.match(t, /assistant #2/);
  assert.match(t, /Assistant #2/, "the sender's own name is in the tooltip");
  assert.match(t, /panel-assistant-2-r3/, "and the thread it was written on");
});

// THE BODY'S PREAMBLE IS RETIRED (queue row 1204). Both seat shapes - a TO line's delivery and a message through
// the say door - lose ONE leading "From Assistant #N," from what the HEAD DRAWS, because the chip already names the
// sender. Nothing else moves: not a mid-body mention, not a quoted copy, and not one word of a turn the reader typed.
test("one leading 'From Assistant #N,' is retired when an assistant seat sent the turn", () => {
  const body = "From Assistant #2, on the reader's ask: the waveId rule for new queue items.";
  assert.equal(displayPrompt(body, { origin: SEAT }), "on the reader's ask: the waveId rule for new queue items.", "a TO line's seat strips the opener");
  // The say door's origin is the other assistant-seat shape, and it strips the same one opener.
  assert.equal(displayPrompt("From Assistant #5, check the queue", { origin: DIRECTOR }), "check the queue", "an assistant-message seat strips it too");
  // ONE only: a second copy is body text, and it stays.
  assert.equal(displayPrompt("From Assistant #2, From Assistant #2, x", { origin: SEAT }), "From Assistant #2, x", "only the leading preamble goes");
  // The reader's own words keep every word, and so does a turn with no record at all.
  assert.equal(displayPrompt(body, { origin: null }), body, "no origin, no strip");
  assert.equal(displayPrompt(body, { origin: TYPED }), body, "the reader's turn keeps its words");
  assert.equal(displayPrompt(body, { origin: REPLY }), body, "the assistant's own turn delivered nothing, so nothing is stripped");
  // Never mid-body, and never a quoted copy: only the first characters can be a preamble.
  const later = "the note says From Assistant #2, and the waveId rule follows";
  assert.equal(displayPrompt(later, { origin: SEAT }), later, "a mid-body mention keeps every word");
  const quoted = "> From Assistant #2, quoted";
  assert.equal(displayPrompt(quoted, { origin: SEAT }), quoted, "a quoted copy is not a preamble");
  // A prompt that is ONLY the preamble draws the chip alone: the head's line is empty, and still one chip.
  assert.equal(displayPrompt("From Assistant #3, ", { origin: SEAT }), "", "a bare preamble leaves no request line");
  assert.equal(displayPrompt("  From Assistant 3:  ", { origin: SEAT }), "", "the # is optional and leading space is allowed");
  const only = originHtml({ id: "t", prompt: "From Assistant #3, ", origin: SEAT });
  assert.equal(chipCount(only), 1, "the chip is still drawn");
  assert.equal(words(only), "assistant #2");
});

test("a seat id in another shape falls back to the name, never to a guessed number", () => {
  assert.equal(words(originHtml({ id: "t", prompt: "x", origin: { kind: "assistant-to", from: "director", name: "Director" } })), "Director");
  assert.equal(words(originHtml({ id: "t", prompt: "x", origin: { kind: "assistant-to", id: "assistant-7" } })), "assistant #7");
  assert.equal(words(originHtml({ id: "t", prompt: "x", origin: { kind: "assistant-to" } })), "assistant");
});
