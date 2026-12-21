// THE TURN'S CADENCE, DRAWN ON THE CARD (queue row 1258).
//
// Row 1256 measured a run's own cadence and put it on the job record as `turnLatency`; nothing on the card read it,
// so the distinction the payload exists to make - a model thinking against a person holding the run - stayed inside
// the JSON. This is the drawing row: the median and the p95 with the count they rest on and the window they cover, a
// live park named in words, and silence when there is no cadence at all. The measurement is NOT touched here, and the
// tests below feed the chip with the payload the SHIPPED builder serves (`lib/turn-latency.js` turnLatencyPayload), so
// a change to the measurement turns these red instead of letting the drawing drift from it.
//
// The three cases the row asks for:
//   1. a served payload with an approval park draws the park in words and no latency figure as if the run were slow;
//   2. enough samples draw the median and the p95 with their window and their sample count;
//   3. under three samples: the payload's own "no median or p95 yet" sentence, and never a zero.
// ...and the fourth case every drawing needs: that the card head actually draws it, that the chip's node is repainted
// on the poll the card is already on rather than by a new request, and that its repaint signature moves on a NEW fact
// while the minutes of a park (which move every second) do not rebuild the card.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { turnLatencyPayload } from "../lib/turn-latency.js";
import { sliceBetween } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const conversation = read("../public/board/conversation.js");
const domFormat = read("../public/core/dom-format.js");
const css = readStyleSheets().replace(/\r\n/g, "\n");

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The shipped region, run with the page's own escaper and its own formatter: the same two globals the card head has
// when public/board/conversation.js is loaded as a classic script.
const region = sliceBetween(conversation, "// ---- the turn's own cadence chip", "// ---- end the turn's own cadence chip", "public/board/conversation.js");
const fmtDur = new Function(`${sliceBetween(domFormat, "function fmtDur(ms) {", "// Coarse on purpose", "public/core/dom-format.js")}; return fmtDur;`)();
const chip = new Function(
  "esc",
  "fmtDur",
  `${region}; return { latencyChip, latencyChipHtml, latencySignature, heldWords, gapWords, parkedNow };`,
)(esc, fmtDur);

// THE REPAINT SIGNATURE, driven rather than read (queue row 1258). The card is rebuilt when the signature moves, and
// the one thing that must NOT move it is the minutes of a live park: those are rewritten in place by paintCardMeta. A
// source-shaped assertion cannot see that, and the first cut of this landing shipped a signature that named a binding
// that did not exist (`latest` inside a function whose local is `l`), which broke the whole card render with a
// ReferenceError that no test here could see. So the shipped function is sliced out and CALLED, with the page's own
// collaborators faked down to what it touches.
//
// A COLLABORATOR THIS SLICE GAINS is a name this harness has to answer for, and the list below is positional: when
// the slice swapped thinkingOn for thinkMode (the three-position switch, row 1306) nothing here was updated, so the
// sliced body threw `ReferenceError: thinkMode is not defined` inside a cadence test and the failure named neither
// the missing binding nor this file (queue row 1343). The wrapper below turns any such throw into a sentence that
// says which page global is unbound and where to add it, so the next one is a diagnosis rather than a hunt.
const signatureSrc = sliceBetween(conversation, "function conversationSignature(conv) {", "// The two things on a card that move without changing its markup", "public/board/conversation.js");
// The card's own position on the reasoning switch, as the page's thinkMode answers it: mutable so a case can move it.
let thinkModeAnswer = "folded";
const signatureOf = new Function(
  "state",
  "queuedEditFor",
  "isHomelessConv",
  "thinkMode",
  "toolGroupsOn",
  "subagentFallback",
  "latencySignature",
  "steerMarkerOf",
  `${signatureSrc}\n; return conversationSignature;`,
)(
  {
    turnOpen: new Map(),
    approvals: new Map(),
    replyQueue: new Map(),
    collapsedJobs: new Set(),
    maximized: null,
    turnPage: new Map(),
    pinnedTurns: new Set(),
  },
  () => null,
  () => true,
  () => thinkModeAnswer,
  () => false,
  new Map(),
  chip.latencySignature,
  // The steer chip's marker (queue row 1332): these cases carry no console lines, so no card here was steered.
  () => null,
);
const signature = (conv) => {
  try {
    return signatureOf(conv);
  } catch (err) {
    if (err instanceof ReferenceError && /is not defined/.test(err.message)) {
      throw new Error(
        `public/board/conversation.js conversationSignature reads a page global this harness does not bind: ${err.message}. ` +
          "Add it to the new Function's parameter list (and its fake) beside thinkMode in test/turn-latency-chip.test.js.",
      );
    }
    throw err;
  }
};
const convFor = (turn) => ({ thread: "thread-1", turns: [turn], first: turn, latest: turn });

// A turn is the job summary the panel serves: `turnLatency` is the one field these cases need.
const card = (job) => ({ id: "job-1", thread: "thread-1", status: "running", ...job });
const html = (turn) => chip.latencyChipHtml(turn);
const text = (turn) => chip.latencyChip(turn)?.text ?? "";
const title = (turn) => chip.latencyChip(turn)?.title ?? "";
const unmatch = (s, re, why) => assert.doesNotMatch(s, re, why);

// The reader's screenshot, in the record's own units: four gaps from a tool result to the next tool call (10, 12, 14
// and 16 s), spread over a 4m10s stretch because each call between them took time of its own.
const T0 = Date.parse("2026-12-18T09:00:00.000Z");
const at = (ms) => new Date(T0 + ms).toISOString();
const gap = (fromMs, toMs) => ({ from: at(fromMs), at: at(toMs), ms: toMs - fromMs, waitMs: 0, kind: "thinking" });
const CADENCE = [gap(0, 10_000), gap(60_000, 72_000), gap(120_000, 134_000), gap(234_000, 250_000)];
const served = (job, nowMs) => card({ turnLatency: turnLatencyPayload(job, { now: T0 + nowMs }) });

test("a card with an approval park draws the park in words and no latency figure", () => {
  // ENOUGH SAMPLES AND A PARK AT THE SAME TIME: this is the case that would let a median be mistaken for the reason
  // the run looks slow, so the park must win the line outright.
  const parked = served({ gapRecords: CADENCE, parkWaits: [], parkOpen: { kind: "approval", from: T0 + 1_000_000 } }, 1_360_000);
  assert.equal(parked.turnLatency.waiting.approval.open, true, "the fixture is a live park");
  assert.equal(parked.turnLatency.cadence.enough, true, "the fixture also has enough samples for figures");
  assert.equal(text(parked), "waiting 6 min on an approval", "the park is named in words, with how long it has held");
  assert.match(html(parked), /data-latency="park"/, "the state is a field, not a colour");
  assert.match(html(parked), /class="latency-chip is-park"/);
  assert.match(html(parked), /data-latency-kind="approval"/);
  // NO FIGURE ALONGSIDE IT: not the median, not the p95, not a millisecond count that would read as the run's own pace.
  unmatch(text(parked), /median|p95|\d+ms/, `a parked card drew a latency figure: ${text(parked)}`);
  // The hover says why there is no figure, so the reader is not left guessing whether one is missing.
  assert.match(title(parked), /parked on an approval right now, and has been held 6 min/);
  assert.match(title(parked), /kept out of the median and the p95/);
  assert.match(title(parked), /not thinking time|its own category/);

  // A QUESTION IS THE OTHER KIND, named as one and drawn in its own state: the card must not call every park an
  // approval. One minute and change reads in seconds; two minutes reads in minutes.
  const asked = served({ gapRecords: [], parkWaits: [], parkOpen: { kind: "clarify", from: T0 + 1_000_000 } }, 1_125_000);
  assert.equal(text(asked), "waiting 2 min on a question");
  assert.match(html(asked), /data-latency-kind="clarify"/);
  const justOpened = served({ gapRecords: [], parkWaits: [], parkOpen: { kind: "approval", from: T0 } }, 45_000);
  assert.equal(text(justOpened), "waiting 45s on an approval", "the first minute is counted in seconds");

  // A park whose clock has not moved yet says the words and no duration at all, rather than "0s".
  const fresh = card({ turnLatency: turnLatencyPayload({ parkOpen: { kind: "approval", from: T0 } }, { now: T0 }) });
  assert.equal(text(fresh), "waiting on an approval");
  unmatch(text(fresh), /0s|0 min/, "a just-opened park drew a duration it does not have");
});

test("a card with enough samples draws the median and the p95 with their window and count", () => {
  const enough = served({ gapRecords: CADENCE, parkWaits: [] }, 400_000);
  const c = enough.turnLatency.cadence;
  // The figures the row is about, straight off the shipped payload.
  assert.equal(c.samples, 4);
  assert.equal(c.medianMs, 13_000);
  assert.equal(c.p95Ms, 16_000);
  assert.equal(enough.turnLatency.window.seconds, 250, "the fixture's window is 4m10s");
  assert.equal(text(enough), "median 13s · p95 16s (4 gaps, 4m10s)", "median, p95, the count they rest on and the window");
  assert.match(html(enough), /data-latency="figures"/);
  // The hover names what was measured and what was NOT: the window's own instants, the nearest-rank rule, the count.
  assert.match(title(enough), /its own cadence, median 13s and p95 16s/);
  assert.match(title(enough), /nearest rank over the 4 gaps between a tool result and the next tool call that no person was inside/);
  assert.match(title(enough), /The window is the 4m10s those gaps cover, from 2026-12-18T09:00:00\.000Z to 2026-12-18T09:04:10\.000Z/);
  unmatch(title(enough), /kept out of these figures/, "a clean window claims an exclusion it did not make");

  // A payload whose retained gaps include a park is honest about the difference: the figures rest on the model's gaps,
  // the window covers every retained gap, and the hover says how many of those were kept out and why.
  const withPark = served(
    {
      gapRecords: [...CADENCE, { from: at(250_000), at: at(700_000), ms: 450_000, waitMs: 420_000, kind: "approval" }],
      parkWaits: [{ kind: "approval", from: at(250_000), at: at(700_000), ms: 450_000 }],
    },
    720_000,
  );
  assert.equal(withPark.turnLatency.cadence.samples, 4, "the park gap is not one of the figure's samples");
  assert.equal(withPark.turnLatency.window.samples, 5, "the window still covers it");
  assert.equal(text(withPark), "median 13s · p95 16s (4 gaps, 11m40s)");
  assert.match(title(withPark), /out of 5 retained gaps/);
  assert.match(title(withPark), /1 that overlapped an approval was kept out of these figures on purpose and counted as waiting/);

  // Under a second is still a measurement: the sub-second form, never a fmtDur "0s" that would read as no data at all.
  assert.equal(chip.gapWords(420), "420ms");
  assert.equal(chip.gapWords(13_000), "13s");
});

test("a card under three samples draws the no-median sentence and never a zero", () => {
  const thin = served({ gapRecords: CADENCE.slice(0, 2), parkWaits: [] }, 120_000);
  assert.equal(thin.turnLatency.cadence.samples, 2);
  assert.equal(thin.turnLatency.cadence.medianMs, null, "the payload serves null, not a number");
  assert.equal(text(thin), "2 of 3 samples - no median or p95 yet", "the payload's own sentence is what the card prints");
  assert.match(html(thin), /data-latency="thin"/);
  assert.match(html(thin), /class="latency-chip is-thin"/);
  // NEVER A ZERO THAT READS AS INSTANT: no median, no p95, and no duration standing where a figure would be.
  unmatch(text(thin), /^median |^p95 |\d+ms\b|\b0s\b/, `a two-gap card drew a figure: ${text(thin)}`);
  assert.match(title(thin), /has closed 2 gaps between a tool result and the next tool call/);
  assert.match(title(thin), /3 are needed before a median and a p95 mean anything/);

  // ONE gap is the same state, with its own singular count and the same refusal to print a number.
  const one = served({ gapRecords: CADENCE.slice(0, 1), parkWaits: [] }, 60_000);
  assert.equal(text(one), "1 of 3 samples - no median or p95 yet");

  // NO GAP AT ALL IS SILENCE, not a zero: a run that has not closed a gap has no cadence, and "0 of 3 samples" on
  // every card in the board would be exactly the zero this row forbids.
  const none = served({ gapRecords: [], parkWaits: [] }, 60_000);
  assert.equal(none.turnLatency.cadence.samples, 0);
  assert.equal(html(none), "", "a card with no cadence at all draws nothing");
  assert.equal(html(card({})), "", "a turn from before the measurement draws nothing");
  assert.equal(html(null), "");

  // AND A NULL SERVED WITH `enough: true` IS STILL A NULL: the coercion `Number(null)` is 0, so a payload whose figure
  // never arrived must fall to the sentence rather than draw "median 0ms" as if the run had answered instantly.
  const broken = card({ turnLatency: { minSamples: 3, cadence: { samples: 5, medianMs: null, p95Ms: null, enough: true }, window: null } });
  unmatch(text(broken), /median 0ms|p95 0ms|\(5 gaps/, `a null figure was drawn as a zero: ${text(broken)}`);
  assert.match(text(broken), /no median or p95 yet/);
});

test("the card head draws the chip, and its minutes move without a new request", () => {
  // DRAWN BY THE HEAD, from the turn record the card already holds: one call site, beside the stuck chip.
  assert.match(conversation, /\$\{latencyChipHtml\(latest\)\}/, "conversationHtml's head does not draw the cadence chip");
  // REPAINTED IN PLACE on the poll the card is already on: the same record, no request of its own, no timer of its own.
  const paint = sliceBetween(conversation, "function paintCardMeta(el, conv) {", "// ---- carrying the rows that did not change", "public/board/conversation.js");
  assert.match(paint, /el\.querySelector\("\[data-latency\]"\)/, "paintCardMeta does not look for the chip");
  assert.match(paint, /latencyChip\(latest\)/, "paintCardMeta does not read the served payload");
  assert.match(paint, /chip\.textContent !== want\.text/, "the minutes are not rewritten in place");
  // The head is a flex row that cannot wrap, so the chip carries its own width the way the stuck chip does.
  assert.match(css, /\.latency-chip \{[^}]*flex: none/, "the chip has no flex:none and can squeeze the head's title");
  assert.match(css, /\.latency-chip \{[^}]*white-space: nowrap/);
  for (const state of ["is-park", "is-figures", "is-thin"]) {
    assert.ok(css.includes(`.latency-chip.${state}`), `public/console.css styles .latency-chip.${state}`);
  }
  assert.ok(css.includes('.latency-chip.is-park[data-latency-kind="clarify"]'), "a question's park has no colour of its own");

  // THE SIGNATURE MOVES ON A NEW FACT AND NOT ON THE CLOCK, and it is CALLED to prove it: a park six minutes old and
  // the same park twelve minutes old must produce ONE signature (the minutes are rewritten in place, not rebuilt), while
  // a park opening or closing and the sample count crossing the minimum must each move it.
  const parked = served({ gapRecords: CADENCE, parkWaits: [], parkOpen: { kind: "approval", from: T0 + 1_000_000 } }, 1_360_000);
  const alsoParked = served({ gapRecords: CADENCE, parkWaits: [], parkOpen: { kind: "approval", from: T0 + 1_000_000 } }, 1_720_000);
  assert.equal(text(parked), "waiting 6 min on an approval");
  assert.equal(text(alsoParked), "waiting 12 min on an approval", "the fixture's two reads are 6 minutes apart");
  assert.equal(signature(convFor(parked)), signature(convFor(alsoParked)), "the minutes are in the signature: the card rebuilds every second");
  const figures = served({ gapRecords: CADENCE, parkWaits: [] }, 400_000);
  assert.notEqual(signature(convFor(figures)), signature(convFor(parked)), "a park opening or closing does not rebuild the card");
  assert.notEqual(
    signature(convFor(served({ gapRecords: CADENCE.slice(0, 2), parkWaits: [] }, 120_000))),
    signature(convFor(figures)),
    "the count crossing the minimum does not rebuild the card",
  );
  // THE THIRD-POSITION SWITCH IS IN THE SIGNATURE (row 1306, and the drift queue row 1343 named): folded and auto both
  // answer true to thinkingOn, so the signature has to carry the POSITION. Moving it has to rebuild the card, or a
  // press concludes that nothing changed, takes the in-place path, and leaves the button drawn as it was pressed from.
  const atFolded = signature(convFor(figures));
  thinkModeAnswer = "auto";
  assert.notEqual(signature(convFor(figures)), atFolded, "a move from folded to auto does not rebuild the card");
  thinkModeAnswer = "off";
  assert.notEqual(signature(convFor(figures)), atFolded, "a move from folded to off does not rebuild the card");
  thinkModeAnswer = "folded";
  assert.equal(signature(convFor(figures)), atFolded, "the same position twice is one signature, so nothing is rebuilt");
  // A card from before the measurement carries no `turnLatency`: the signature must still answer rather than throw,
  // which is exactly the failure the first cut of this change shipped (a name that did not exist in that scope).
  assert.ok(signature(convFor(card({}))), "a turn with no cadence at all broke the whole card signature");

  // AND ONE PARK WORD, NOT TWO: the head's own plain "waiting on approval" span is drawn only when the cadence chip is
  // not already naming the park with its duration. The pixels are proven by tools/capture-latency-chip.mjs; this pins
  // the guard so a later edit cannot quietly put the second amber word back.
  assert.equal(chip.parkedNow(parked), true);
  assert.equal(chip.parkedNow(figures), false);
  assert.equal(chip.parkedNow(null), false);
  assert.match(conversation, /\$\{runApproval && !waitingApproval && !parkedNow\(latest\) \?/, "the head draws its plain approval word beside the park chip");

  // The row's own rule: no em dash and no en dash anywhere in what this landing wrote.
  unmatch(region.replace(/[\u00b7]/g, ""), /[\u2013\u2014]/, "the region carries an em dash or an en dash");
});
