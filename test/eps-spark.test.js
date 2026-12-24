// The header's rate line and the sparkline beside it, pinned without a browser (queue row 1227, extended by row 1286).
//
// The page used to compute `events/s` from the SSE events this TAB had seen over its own lifetime, so the number had
// no window to name and vanished with the tab. The panel now serves the series (lib/eps-ring.js) and the block
// public/app.js used to hold
// draws it. This file evaluates the page's own region - `// ---- the rate's history` - against a fake SVG node, so
// the three things a later edit could undo silently are checked here:
//
//   1. no eps figure is ever printed without the window it covers ("row writes 0.6/s over 60s", and a stale sample
//      says when), and the chip NAMES WHAT IT COUNTS in the chip itself - row writes, the panel's own store writes -
//      not only in its hover (queue row 1286);
//   2. the line is drawn from the served samples, one stroke per unbroken stretch, so a gap in the panel's own
//      history reads as a BREAK rather than as a slope nobody measured;
//   3. the PROVIDER's figure beside it is printed from the pool the panel served (lib/turn-latency.js
//      poolTurnLatency), names the count it rests on, and says "no completed turns in the window yet" rather than a
//      blank or a zero. The pool here is the SHIPPED rule, so a change to the measurement turns this red instead of
//      letting the drawing drift from it.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { poolTurnLatency } from "../lib/turn-latency.js";
import { sliceBetween, sliceRegion } from "../tools/panel-testkit.mjs";

const lf = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
// THE BLOCK MOVED OUT OF public/app.js (row 1361, the cut recorded in docs/reports/), so this reads the
// classic script that carries it now. The region text is unchanged: the banner and the end marker travelled
// with the block, so what follows `// ---- the rate's history` is the same source the page ships.
const region = sliceRegion(lf("../public/board/rate-history.js"), "the rate's history");
const domFormat = lf("../public/core/dom-format.js");

/** The smallest SVG node the painter touches: attributes, children, a title, and remove(). */
function svgNode(tag) {
  return {
    tag,
    attrs: {},
    children: [],
    textContent: "",
    parent: null,
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    // THE ATTRIBUTE, because that is what the stylesheet reads: an SVG element has no `hidden` IDL property, so a
    // painter that assigns one draws a line nobody sees (queue row 1286 found exactly that in the header photo).
    removeAttribute(name) {
      delete this.attrs[name];
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name);
    },
    appendChild(child) {
      child.parent = this;
      this.children.push(child);
      return child;
    },
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    },
  };
}

function harness({ stats = null, spark = null } = {}) {
  const state = { stats, streamSparkKey: "", lastEventAt: Date.now() };
  const svg = svgNode("svg");
  // The shipped markup carries the attribute; nothing here may rely on a `hidden` FIELD the real element cannot have.
  svg.setAttribute("hidden", "");
  const document = { createElementNS: (ns, tag) => svgNode(tag) };
  const $ = (id) => (id === "stream-spark" ? spark || svg : null);
  // THE PAGE'S OWN FORMATTER, not a stub: `fmtDur` decides how a 12 s gap and a five-minute-old sample read, and a
  // fake one that said "0m" for 12 s would pass a test the page could never pass.
  const fmtDur = new Function(`${sliceBetween(domFormat, "function fmtDur(ms) {", "// Coarse on purpose", "public/core/dom-format.js")}; return fmtDur;`)();
  const api = new Function(
    "state",
    "$",
    "fmtDur",
    "document",
    `${region}
    return { streamRateBits, paintStreamSpark, epsRateTitle, epsSparkTitle, turnPoolText, turnPoolTitle, paceWords };`,
  )(state, $, fmtDur, document);
  return { ...api, state, svg };
}

// A FIXED `NOW` WAS A TIME BOMB. This file used to build its "fresh" series at 2026-12-18T09:00:00Z and ask the
// painter not to add an age; thirty minutes later the same fixture is half an hour old and the painter correctly says
// `sampled 33m ago`, so the test failed on a wall clock rather than on a change (measured while landing queue row
// 1256, which touched neither the painter nor this fixture).
//
// ONE CLOCK PER RUN, read once: a fresh series must be the SAME series every time a test builds it (a repaint key is
// `samples#at`, and two `Date.now()` reads a millisecond apart made two fixtures that disagreed by 1 ms), and it must
// be recent whenever the file runs. The stale case below still names its own clock explicitly.
const START = Date.now();
const at = (minutes, base = START) => new Date(base + minutes * 60_000).toISOString();

/** Three one-minute samples, the last of them owning a two-minute gap: the shape the painter must break at. */
function series({ currentAt = at(0), ageMinutes = 0 } = {}) {
  // Every stamp hangs off the SERIES' OWN last sample, so a stale fixture is stale from top to bottom and the
  // samples never read out of order.
  const base = Date.parse(currentAt);
  const from = (minutes) => at(minutes, base);
  const samples = [
    { startAt: from(-3), at: from(-2), seconds: 60, events: 12, eps: 0.2, gapSeconds: 0 },
    { startAt: from(-2), at: from(-1), seconds: 60, events: 6, eps: 0.1, gapSeconds: 0 },
    { startAt: from(-1), at: currentAt, seconds: 60, events: 36, eps: 0.6, gapSeconds: 120 },
  ];
  return {
    intervalSeconds: 60,
    limit: 60,
    samples,
    window: { from: from(-3), to: currentAt, seconds: 180, measuredSeconds: 180, gapSeconds: 120, samples: 3 },
    current: { ...samples[2] },
    ageMinutes,
  };
}

test("the served number is printed with its window, and a stale sample says when it was taken", () => {
  const fresh = harness({ stats: { rowEvents: 41, startedAt: "2026-12-19T05:30:23.000Z", eps: series() } });
  const bits = [];
  const eps = fresh.streamRateBits(bits);
  assert.ok(eps, "the series is returned so the line can be painted from the same payload");
  // THE CHIP SAYS WHAT IT COUNTS, IN THE CHIP (queue row 1286): not "\"/s\"", not "events", but row writes - the
  // panel's own store writes - with the window it covers.
  assert.equal(bits.join(" · "), "row writes 0.6/s over 60s", "the number, its name and the window it covers");
  assert.match(bits.join(" · "), /^row writes /, "the words a reader needs are the first thing in the chip");
  assert.doesNotMatch(bits.join(" · "), /^\d/, "a bare rate at the start of the chip was the whole defect");

  // Five minutes after the last sample, the same line admits the age instead of presenting it as now.
  const staleSeries = series({ currentAt: new Date(Date.now() - 5 * 60_000).toISOString() });
  const stale = harness({ stats: { rowEvents: 41, eps: staleSeries } });
  const staleBits = [];
  stale.streamRateBits(staleBits);
  assert.match(staleBits.join(" · "), /^row writes 0\.6\/s over 60s · sampled 5m00s ago$/);

  // A panel that has not completed its first minute says so, and prints no rate at all.
  const young = harness({ stats: { rowEvents: 0, eps: { ...series(), samples: [], window: null, current: null } } });
  const youngBits = [];
  young.streamRateBits(youngBits);
  assert.match(youngBits.join(" · "), /no row-write rate yet \(first 60s sample pending\)/);
  assert.doesNotMatch(youngBits.join(" · "), /\/s\b/);

  // The tooltip names the window, the sample count, the stretch the panel did not measure, the since-boot total AND
  // the sentence that keeps this figure from being read as the provider's.
  const title = fresh.epsRateTitle(series());
  assert.match(title, /row writes per second, over the last 60 s: 36 row events/);
  assert.match(title, /3 one-minute samples covering 3 min/);
  assert.match(title, /2 min with the panel down/);
  const bootClock = new Date("2026-12-19T05:30:23.000Z").toTimeString().slice(0, 5);
  assert.ok(title.includes(`The counter reads 41 row writes since this panel booted at ${bootClock}`), "the since-boot total is named, on the reader's own clock");
  assert.match(title, /average INCLUDES the writes a boot makes/, "the boot-inflated average is named where the reader can see it");
  assert.match(title, /not the provider's pace/, "the hover says which of the two figures this is");
  // The sparkline's own hover says row writes too, so the shape is never mistaken for the turn figure.
  assert.match(fresh.epsSparkTitle(series()), /0\.6 row writes\/s over 60 s/);
});

// THE OTHER FIGURE, FROM THE POOL THE PANEL SERVED (queue row 1286). The pool is built here with the SHIPPED rule
// (`poolTurnLatency` over live records), so this test breaks if the measurement changes shape, not just if the words do.
const T0 = Date.parse("2026-12-19T06:00:00.000Z");
const gapAt = (seconds, ms, kind = "thinking") => ({ from: new Date(T0 + seconds * 1000).toISOString(), at: new Date(T0 + seconds * 1000 + ms).toISOString(), ms, waitMs: kind === "thinking" ? 0 : ms, kind });
const liveJob = (id, gaps) => ({ id, status: "running", gapRecords: gaps });

test("the provider's turn figure is printed with the count it rests on, and says so when nothing is measurable", () => {
  const { turnPoolText, turnPoolTitle, paceWords } = harness();

  // ENOUGH GAPS ACROSS THREE LIVE RUNS. 12 s is the median of 4, 8, 12, 12, 31 s; the p95 is nearest rank, 31 s.
  const enough = poolTurnLatency([
    liveJob("a", [gapAt(0, 4_000), gapAt(20, 12_000)]),
    liveJob("b", [gapAt(60, 8_000), gapAt(90, 12_000)]),
    liveJob("c", [gapAt(200, 31_000)]),
  ]);
  assert.equal(enough.enough, true);
  assert.equal(turnPoolText(enough), "turns median 12s · p95 31s (5 gaps, 3 turns)");
  // IT NAMES HOW MANY TURNS IT RESTS ON, and the hover says which figure this is beside.
  const title = turnPoolTitle(enough);
  assert.match(title, /the provider's own pace, not the panel's activity/);
  assert.match(title, /pooled across 3 of the 3 live turns on this board/);
  assert.match(title, /served with the jobs - never recomputed here/);
  assert.match(title, /The number to its left counts the panel's own row writes/);

  // TWO GAPS IS NOT A DISTRIBUTION: the serving rule's own sentence, and never a figure.
  const thin = poolTurnLatency([liveJob("a", [gapAt(0, 4_000)]), liveJob("b", [gapAt(9, 8_000)])]);
  assert.equal(thin.enough, false);
  assert.equal(turnPoolText(thin), "turns: 2 of 3 samples - no median or p95 yet");
  assert.doesNotMatch(turnPoolText(thin), /\d+ms\b|^turns median/, "a two-gap pool drew a figure");
  assert.match(turnPoolTitle(thin), /2 gaps pooled across 2 of 2 live turns/);

  // NOTHING MEASURABLE: THE EXPLICIT SENTENCE, never a blank and never a zero.
  const none = poolTurnLatency([liveJob("a", [])]);
  assert.equal(turnPoolText(none), "turns: no completed turns in the window yet", "the sentence the row asks for, verbatim");
  assert.match(turnPoolTitle(none), /No number is printed rather than a zero, because a zero reads as fast/);
  assert.equal(turnPoolText(poolTurnLatency([])), "turns: no completed turns in the window yet");
  assert.match(turnPoolTitle(poolTurnLatency([])), /no turn is live on the board/);

  // A PANEL THAT SERVED NO POOL AT ALL is not the same fact as a pool with no samples, and says which it is - and a
  // page that has not had its first snapshot is a third thing (a cold boot, not an old panel).
  assert.equal(turnPoolText(null), "turns: waiting for the panel's pool", "no snapshot yet, so nothing is claimed about the panel");
  assert.match(turnPoolTitle(null), /No snapshot has arrived yet/);
  const oldPanel = harness();
  oldPanel.state.lastSnapshotAt = Date.now();
  assert.equal(oldPanel.turnPoolText(null), "turns: no pool from this panel");
  assert.match(oldPanel.turnPoolTitle(null), /served no pool with its jobs/);

  // A NULL SERVED WITH enough:true IS STILL A NULL: `Number(null)` is 0, and "median 0ms" reads as instant.
  const broken = { enough: true, samples: 5, turns: 2, live: 3, medianMs: null, p95Ms: null, note: "no median or p95 yet", minSamples: 3 };
  assert.equal(turnPoolText(broken), "turns: no median or p95 yet");
  assert.doesNotMatch(turnPoolText(broken), /median 0ms|p95 0ms/);
  assert.doesNotMatch(turnPoolText(broken), /\(5 gaps/);

  // A SUB-SECOND GAP keeps its milliseconds rather than a fmtDur "0s" that would read as no measurement at all.
  assert.equal(paceWords(420), "420ms");
  assert.equal(paceWords(12_000), "12s");
  assert.equal(turnPoolText(poolTurnLatency([liveJob("a", [gapAt(0, 300), gapAt(5, 400), gapAt(9, 500)])])), "turns median 400ms · p95 500ms (3 gaps, 1 turn)");
});

test("the line is drawn from the served samples, breaks at a gap, and repaints only when a sample lands", () => {
  const { paintStreamSpark, state, svg } = harness();
  paintStreamSpark(series());
  // THE ATTRIBUTE, NOT A FIELD: this is the one the stylesheet reads, and the header stayed blank for a year because
  // the painter set a property an SVG element cannot have (queue row 1286).
  assert.equal(svg.hasAttribute("hidden"), false, "two or more samples are a shape, and the line is SHOWN");
  const path = svg.children.find((n) => n.tag === "path");
  assert.ok(path, "a path was appended");
  // One M for the opening sample and one for the sample that owns the gap: two strokes, not a joined slope.
  assert.equal((path.attrs.d.match(/M/g) || []).length, 2);
  assert.equal((path.attrs.d.match(/L/g) || []).length, 1);
  assert.equal(path.attrs.fill, "none");
  assert.equal(svg.children.find((n) => n.tag === "circle").attrs.r, "1.6", "the newest sample is dotted");
  const title = svg.children.find((n) => n.tag === "title");
  assert.match(title.textContent, /0\.6 row writes\/s over 60 s · 3 one-minute samples over 3 min, 2 min unmeasured/);

  // Same identity (same count, same newest at): nothing is rebuilt on the one-second clock.
  const before = svg.children.length;
  paintStreamSpark(series());
  assert.equal(svg.children.length, before);
  assert.equal(state.streamSparkKey, `3#${at(0)}`);

  // One sample is not a shape: the line hides rather than drawing a dot with no history.
  const single = series();
  single.samples = single.samples.slice(0, 1);
  single.window = { from: at(-3), to: at(-2), seconds: 60, measuredSeconds: 60, gapSeconds: 0, samples: 1 };
  single.current = { ...single.samples[0] };
  paintStreamSpark(single);
  assert.equal(svg.hasAttribute("hidden"), true, "one point is not a shape, and hiding is the ATTRIBUTE again");
  assert.equal(svg.children.length, 0);
});
