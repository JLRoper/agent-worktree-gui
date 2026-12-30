// THE PANEL'S OWN HOLD READOUT, over the real route (queue row 1661): GET /api/diagnostics serves the finder's floor, its
// bounded ring and the gate it carries, and the sampler that feeds it watches at or below that floor. This is the one
// assertion that binds the finder to the panel a reader actually has: the in-process unit tests prove the arithmetic, and
// this proves the arithmetic reached the process's own diagnostics.
import assert from "node:assert/strict";
import test from "node:test";
import { startPanel } from "../tools/panel-testkit.mjs";

test("the real panel serves the hold finder: its floor, its bounded ring, and the gate it carries", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());
  const body = await (await fetch(`${panel.base}/api/diagnostics`)).json();
  assert.equal(body.holds.thresholdMs, 500);
  assert.equal(body.holds.findingMs, 500);
  assert.equal(typeof body.holds.count, "number");
  assert.ok(Array.isArray(body.holds.recent));
  assert.ok(body.holds.recent.length <= 25);
  assert.equal(typeof body.holds.findings, "number");
  assert.equal(body.holds.gate.thresholdMs, 500);
  assert.equal(typeof body.holds.gate.met, "boolean");
  // THE SAMPLER MUST BE FINER THAN THE FLOOR IT FEEDS. A 250 ms tick measures a 600 ms block as 350 to 600 ms late, so a
  // block can sit under a 500 ms floor and never be recorded; 100 ms sampling bounds that error at 100 ms.
  assert.equal(body.loopLag.holdMs, 500);
  assert.ok(body.loopLag.sampleMs <= 100, `the sampler must be finer than the hold floor, got ${body.loopLag.sampleMs}`);
});
