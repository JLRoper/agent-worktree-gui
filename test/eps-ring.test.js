// The events-per-second ring (queue row 1227). The reader watched the number fall from above 4/s to about 2/s and
// could not tell a real slowdown from the panel's own average-since-boot, because stats carried `rowEvents` and the
// panel's `startedAt` and nothing else. These tests pin the two properties the row asks for by name:
//
//   1. the ring WRAPS past its bound without losing the newest samples, and it reports the window it covers;
//   2. the payload the state route serves carries the SERIES and the current number computed over the same
//      window, so the two cannot disagree (the current number is literally the newest sample).
//
// Two more pin the parts a restart depends on: the history a panel wrote before it stopped is served after the
// boot, and the downtime between the last stored sample and the new process is a GAP, never a negative or smeared
// rate.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { createEpsRing, EPS_MAX_AGE_MS } from "../lib/eps-ring.js";
import { Store } from "../lib/store.js";
import { createStateRoutes, STATE_PATH } from "../routes/state.js";

const MIN = 60_000;
const T0 = Date.parse("2026-12-18T03:00:00.000Z");
const at = (minutes) => T0 + minutes * MIN;
const iso = (ms) => new Date(ms).toISOString();

/** No timers: every case walks the clock by hand, so the ring must never schedule anything real. */
const noTimer = { setTimer: () => null, clearTimer: () => {} };

/** The recorder routes/state.js is driven with: what status, what body. */
function recorder() {
  const out = { status: 0, body: "" };
  const res = {
    writeHead(status) {
      out.status = status;
    },
    end(body) {
      out.body = String(body);
    },
  };
  return { out, res };
}

test("the ring wraps past its bound and keeps the newest samples, and names the window it covers", () => {
  const ring = createEpsRing({ limit: 4, intervalMs: MIN, ...noTimer });
  ring.start({ events: 0, at: at(0) });
  // Seven one-minute intervals, with 10, 20, ... 70 row events in them: the counter is cumulative, and each sample
  // records the DELTA. The ring holds four.
  let counter = 0;
  for (let minute = 1; minute <= 7; minute += 1) {
    counter += minute * 10;
    ring.sample({ events: counter, at: at(minute) });
  }

  const payload = ring.payload();
  assert.equal(payload.samples.length, 4, "the bound is the ring's own limit");
  assert.equal(payload.limit, 4);
  assert.deepEqual(
    payload.samples.map((s) => s.events),
    [40, 50, 60, 70],
    "the four newest intervals survive in order; the three oldest were dropped",
  );
  assert.deepEqual(
    payload.samples.map((s) => s.at),
    [iso(at(4)), iso(at(5)), iso(at(6)), iso(at(7))],
    "each sample names the moment its window closed",
  );
  assert.equal(payload.samples.at(-1).startAt, iso(at(6)), "and the moment it opened");
  assert.equal(payload.samples.at(-1).seconds, 60);
  assert.equal(payload.samples.at(-1).eps, 1.166667, "seventy events over sixty seconds, rounded to six places");

  // THE WINDOW: the span the retained series covers, from the first window's start to the last window's end.
  assert.deepEqual(payload.window, {
    from: iso(at(3)),
    to: iso(at(7)),
    seconds: 240,
    measuredSeconds: 240,
    gapSeconds: 0,
    samples: 4,
  });
  assert.equal(payload.current.at, payload.samples.at(-1).at);
  assert.equal(payload.current.eps, payload.samples.at(-1).eps);
});

test("the state route serves the series and the current number over the same window, so they cannot disagree", async () => {
  const ring = createEpsRing({ limit: 5, intervalMs: MIN, ...noTimer });
  ring.start({ events: 0, at: at(0) });
  ring.sample({ events: 12, at: at(1) }); // 0.2/s
  ring.sample({ events: 30, at: at(2) }); // 18 events in the second minute: 0.3/s

  const store = new Store();
  // The panel's one wiring line: the instant the ring has a series, the store's own stats carry it. Everything
  // below reads the payload off the response, not off the ring.
  store.stats.eps = ring.payload();

  const routes = createStateRoutes({
    snapshotText: () => JSON.stringify(store.snapshot({ settings: {} })),
    boardText: () => JSON.stringify({ board: true }),
    sendJsonText: (res, status, body) => {
      res.writeHead(status);
      res.end(body);
    },
    fullReady: () => true,
  });
  const { out, res } = recorder();
  assert.equal(await routes({ method: "GET" }, res, STATE_PATH), true);
  assert.equal(out.status, 200);

  const served = JSON.parse(out.body);
  const eps = served.stats.eps;
  assert.ok(eps, "the state read carries the series under stats.eps");
  assert.equal(eps.samples.length, 2);
  assert.equal(eps.intervalSeconds, 60);
  assert.equal(eps.limit, 5);

  // THE CURRENT NUMBER is the newest sample's own eps, not the mean of the series: 0.3, never the lifetime 0.25.
  assert.equal(eps.current.eps, 0.3);
  assert.equal(eps.current.eps, eps.samples.at(-1).eps);
  assert.deepEqual([eps.current.events, eps.current.seconds], [18, 60]);
  const mean = eps.samples.reduce((sum, s) => sum + s.events, 0) / eps.window.seconds;
  assert.notEqual(eps.current.eps, mean, "a lifetime average would read 0.25; the served number is the last window");

  // THE WINDOW the number and the series share, spelled on both sides of the response.
  assert.equal(eps.current.startAt, eps.samples.at(-1).startAt);
  assert.equal(eps.window.from, eps.samples[0].startAt);
  assert.equal(eps.window.to, eps.current.at);
  assert.equal(eps.window.seconds, 120);
  assert.equal(eps.window.measuredSeconds, 120);
  assert.equal(eps.window.samples, eps.samples.length);
});

test("a restart serves the history it wrote before it, and the downtime is a gap rather than a rate", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-eps-ring-"));
  const file = path.join(dir, "eps-history.json");
  try {
    const before = createEpsRing({ file, limit: 5, intervalMs: MIN, now: () => at(2), ...noTimer });
    before.start({ events: 0, at: at(0) });
    before.sample({ events: 15, at: at(1) });
    before.sample({ events: 30, at: at(2) });

    // The panel stops after 03:02 and starts again at 03:07 : five unmeasured minutes, and a counter at zero.
    const restartAt = at(7);
    const after = createEpsRing({ file, limit: 5, intervalMs: MIN, now: () => at(8), ...noTimer });
    assert.deepEqual(after.load(), { loaded: 2, dropped: 0 });
    after.start({ events: 0, at: restartAt });
    assert.equal(after.payload().current.at, iso(at(2)), "the pre-restart history is served, not an empty buffer");
    assert.equal(after.payload().samples.length, 2);

    // The first interval after the boot is measurable again, and it OWNS the downtime as a gap.
    after.sample({ events: 6, at: at(8) });
    const payload = after.payload();
    assert.equal(payload.samples.length, 3);
    assert.equal(payload.samples.at(-1).eps, 0.1, "six events over the sixty seconds after the boot");
    assert.equal(payload.samples.at(-1).gapSeconds, 300, "the five minutes the panel was down are named, not averaged in");
    assert.equal(payload.window.gapSeconds, 300);
    assert.equal(payload.window.seconds, 480);
    assert.equal(payload.window.measuredSeconds, 180);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a counter that goes backwards is a gap, and a series older than the window is not loaded", () => {
  const ring = createEpsRing({ limit: 5, intervalMs: MIN, ...noTimer });
  ring.start({ events: 100, at: at(0) });
  // A reset under a running process: the next interval cannot be a negative rate.
  assert.equal(ring.sample({ events: 5, at: at(1) }), null);
  assert.equal(ring.payload().samples.length, 0);
  ring.sample({ events: 11, at: at(2) });
  assert.equal(ring.payload().samples.at(-1).eps, 0.1);
  assert.equal(ring.payload().samples.at(-1).gapSeconds, 60);

  const dir = mkdtempSync(path.join(tmpdir(), "wag-eps-ring-"));
  const file = path.join(dir, "eps-history.json");
  try {
    const old = createEpsRing({ file, limit: 5, intervalMs: MIN, now: () => at(0), ...noTimer });
    old.start({ events: 0, at: at(0) });
    old.sample({ events: 10, at: at(1) });
    const muchLater = createEpsRing({ file, limit: 5, intervalMs: MIN, now: () => at(1) + EPS_MAX_AGE_MS + MIN, ...noTimer });
    assert.deepEqual(muchLater.load(), { loaded: 0, dropped: 1 }, "a line older than two windows is not stretched across the absence");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
