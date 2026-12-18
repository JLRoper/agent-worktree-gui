// The header's rate line and the sparkline beside it, pinned without a browser (queue row 1227).
//
// The page used to compute `events/s` from the SSE events this TAB had seen over its own lifetime, so the number had
// no window to name and vanished with the tab. The panel now serves the series (lib/eps-ring.js) and public/app.js
// draws it. This file evaluates the page's own region - `// ---- the rate's history` - against a fake SVG node, so
// the two things a later edit could undo silently are checked here:
//
//   1. no eps figure is ever printed without the window it covers ("0.3/s over 60s", and a stale sample says when);
//   2. the line is drawn from the served samples, one stroke per unbroken stretch, so a gap in the panel's own
//      history reads as a BREAK rather than as a slope nobody measured.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { sliceRegion } from "../tools/panel-testkit.mjs";

const lf = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const region = sliceRegion(lf("../public/app.js"), "the rate's history");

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
  svg.hidden = true;
  const document = { createElementNS: (ns, tag) => svgNode(tag) };
  const $ = (id) => (id === "stream-spark" ? spark || svg : null);
  const fmtDur = (ms) => `${Math.round(Number(ms) / 60000)}m`;
  const api = new Function(
    "state",
    "$",
    "fmtDur",
    "document",
    `${region}
    return { streamRateBits, paintStreamSpark, epsRateTitle, epsSparkTitle };`,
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
  const fresh = harness({ stats: { rowEvents: 41, eps: series() } });
  const bits = [];
  const eps = fresh.streamRateBits(bits);
  assert.ok(eps, "the series is returned so the line can be painted from the same payload");
  assert.equal(bits.join(" · "), "41 events · 0.6/s over 60s", "the number and the window it covers, never the number alone");

  // Five minutes after the last sample, the same line admits the age instead of presenting it as now.
  const staleSeries = series({ currentAt: new Date(Date.now() - 5 * 60_000).toISOString() });
  const stale = harness({ stats: { rowEvents: 41, eps: staleSeries } });
  const staleBits = [];
  stale.streamRateBits(staleBits);
  assert.match(staleBits.join(" · "), /0\.6\/s over 60s · sampled 5m ago$/);

  // A panel that has not completed its first minute says so, and prints no rate at all.
  const young = harness({ stats: { rowEvents: 0, eps: { ...series(), samples: [], window: null, current: null } } });
  const youngBits = [];
  young.streamRateBits(youngBits);
  assert.match(youngBits.join(" · "), /no rate yet \(first 60s sample pending\)/);
  assert.doesNotMatch(youngBits.join(" · "), /\/s\b/);

  // The tooltip names the window, the sample count and the stretch the panel did not measure.
  const title = fresh.epsRateTitle(series());
  assert.match(title, /over the last 60 s: 36 row events/);
  assert.match(title, /3 one-minute samples covering 3 min/);
  assert.match(title, /2 min with the panel down/);
});

test("the line is drawn from the served samples, breaks at a gap, and repaints only when a sample lands", () => {
  const { paintStreamSpark, state, svg } = harness();
  paintStreamSpark(series());
  assert.equal(svg.hidden, false, "two or more samples are a shape");
  const path = svg.children.find((n) => n.tag === "path");
  assert.ok(path, "a path was appended");
  // One M for the opening sample and one for the sample that owns the gap: two strokes, not a joined slope.
  assert.equal((path.attrs.d.match(/M/g) || []).length, 2);
  assert.equal((path.attrs.d.match(/L/g) || []).length, 1);
  assert.equal(path.attrs.fill, "none");
  assert.equal(svg.children.find((n) => n.tag === "circle").attrs.r, "1.6", "the newest sample is dotted");
  const title = svg.children.find((n) => n.tag === "title");
  assert.match(title.textContent, /0\.6\/s over 60 s · 3 one-minute samples over 3 min, 2 min unmeasured/);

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
  assert.equal(svg.hidden, true);
  assert.equal(svg.children.length, 0);
});
