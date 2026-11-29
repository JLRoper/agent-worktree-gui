// The interactive-traffic signal: the counter the scheduler's heavy-scan gate reads, the rule that decides which
// requests count, and the apply-loop slice helper. All clocks are injected; no server is needed except the one
// diagnostics test, which proves the wiring (an /api read counts, an open stream does not).
import assert from "node:assert/strict";
import test from "node:test";
import {
  applyInSlices,
  countsAsInteractive,
  createInteractiveTraffic,
  APPLY_SLICE_BUDGET_MS,
} from "../lib/interactive-traffic.js";
import { startPanel } from "../tools/panel-testkit.mjs";

test("the counter tracks in-flight requests and the quiet window on an injected clock", () => {
  let now = 1000;
  const traffic = createInteractiveTraffic({ now: () => now });

  assert.deepEqual(traffic.snapshot(), { inFlight: 0, lastFinishedAgoMs: null });
  assert.equal(traffic.hasPending(), false);
  assert.equal(traffic.quietFor(100), true, "a process that has served nothing is quiet");

  traffic.markRequestStart();
  traffic.markRequestStart();
  assert.equal(traffic.hasPending(), true);
  assert.equal(traffic.quietFor(100), false, "in-flight requests are never quiet");

  now += 50;
  traffic.markRequestEnd();
  assert.deepEqual(traffic.snapshot(), { inFlight: 1, lastFinishedAgoMs: 0 });
  assert.equal(traffic.quietFor(100), false, "one request still in flight");

  traffic.markRequestEnd();
  assert.deepEqual(traffic.snapshot(), { inFlight: 0, lastFinishedAgoMs: 0 });
  now += 99;
  assert.equal(traffic.quietFor(100), false, "99 ms after the last finish is still inside the window");
  now += 1;
  assert.equal(traffic.quietFor(100), true, "the window is measured from the last finish");

  assert.deepEqual(traffic.snapshot(), { inFlight: 0, lastFinishedAgoMs: 100 });
  traffic.markRequestEnd();
  assert.equal(traffic.snapshot().inFlight, 0, "an unmatched end cannot drive the count negative");
});

test("only /api routes other than the stream and the page's log flush count", () => {
  assert.equal(countsAsInteractive("/api/health"), true);
  assert.equal(countsAsInteractive("/api/state"), true);
  assert.equal(countsAsInteractive("/api/stream"), false, "a stream never finishes, so it can never be counted out");
  assert.equal(countsAsInteractive("/api/client-log"), false, "a diagnostic flush must not stand a scan down");
  assert.equal(countsAsInteractive("/app.js"), false);
  assert.equal(countsAsInteractive("/public/style.css"), false);
  assert.equal(countsAsInteractive("/"), false);
  assert.equal(countsAsInteractive(""), false);
  assert.equal(countsAsInteractive(null), false);
});

test("the apply loop yields between items while a request is waiting", async () => {
  const order = [];
  await applyInSlices(
    ["a", "b", "c"],
    async (item) => {
      order.push(item);
    },
    {
      traffic: { hasPending: () => true },
      yieldTo: (resolve) => {
        order.push("yield");
        setImmediate(resolve);
      },
    },
  );
  // One item per turn, and no empty turn after the last item.
  assert.deepEqual(order, ["a", "yield", "b", "yield", "c"]);
});

test("a quiet loop pays nothing under the slice budget and yields once the budget is spent", async () => {
  let now = 0;
  const order = [];
  const traffic = { hasPending: () => false };
  const yieldTo = (resolve) => {
    order.push("yield");
    setImmediate(resolve);
  };

  await applyInSlices(
    ["a", "b"],
    async () => {
      now += 4;
    },
    { traffic, now: () => now, budgetMs: APPLY_SLICE_BUDGET_MS, yieldTo },
  );
  assert.deepEqual(order, [], "two 4 ms applies stay inside one 8 ms slice");

  now = 0;
  await applyInSlices(
    ["a", "b", "c"],
    async () => {
      now += 5;
    },
    { traffic, now: () => now, budgetMs: APPLY_SLICE_BUDGET_MS, yieldTo },
  );
  assert.deepEqual(order, ["yield"], "the second apply crossed the slice and handed the loop one turn");
});

test("the real panel reports both counters and does not count an open stream", async (t) => {
  const panel = await startPanel();
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    panel.stop();
  });

  // The stream is an /api route that never finishes. If it were counted, the diagnostics request below would read
  // inFlight 2 (the stream plus itself); the rule says 1.
  const stream = await fetch(`${panel.base}/api/stream`, { signal: controller.signal });
  assert.equal(stream.status, 200);

  const body = await (await fetch(`${panel.base}/api/diagnostics`)).json();
  assert.equal(typeof body.interactive.inFlight, "number");
  assert.equal(body.interactive.inFlight, 1, "only the diagnostics request itself is in flight");
  assert.ok(
    body.interactive.lastFinishedAgoMs === null || typeof body.interactive.lastFinishedAgoMs === "number",
    "lastFinishedAgoMs is a number once something has finished, or null before the first",
  );

  assert.equal(typeof body.scanYield.deferred, "number");
  assert.equal(typeof body.scanYield.agedOut, "number");
  assert.equal(typeof body.scanYield.heavyRunning, "number");
  assert.equal(body.scanYield.heavyRunning, 0, "an idle panel has no heavy scan holding a slot");
});
