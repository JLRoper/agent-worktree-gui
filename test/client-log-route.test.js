// THE PAGE'S RECORDER, OVER A REAL SERVER: POST /api/client-log and the ring it feeds.
//
// What this file pins:
//   * a valid post answers 200 with the counters, and the entry is in GET /api/diagnostics under `client`;
//   * the page path loses its query on the way in;
//   * an invalid body is a 400 and an oversized one a 413, answered rather than reset;
//   * a POST is not "interactive traffic" - logging must not stand a scan down (the unit check lives in
//     interactive-traffic.test.js as well).
import assert from "node:assert/strict";
import test, { after } from "node:test";

import { boot, stopBootedPanels } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const panel = await boot({
  config: {
    assistant: { enabled: false },
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    refreshSeconds: 3600,
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    fetchSeconds: -1,
  },
});
after(() => panel.stop());

const post = (body) =>
  fetch(`${panel.base}/api/client-log`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

test("a page entry is accepted, normalized and served by /api/diagnostics", async () => {
  const body = JSON.stringify({
    page: "/?perf=1&token=secret",
    entries: [
      { kind: "console", level: "warn", text: "route marker  warn" },
      { kind: "error", level: "error", text: "route marker error" },
    ],
  });
  const r = await post(body);
  assert.equal(r.status, 200);
  const answer = await r.json();
  assert.equal(answer.ok, true);
  assert.equal(answer.accepted, 2);
  assert.equal(answer.dropped, 0);

  const diag = await (await fetch(`${panel.base}/api/diagnostics`)).json();
  assert.ok(diag.client, "diagnostics carries the client ring");
  const warned = diag.client.entries.find((e) => e.text === "route marker warn");
  const errored = diag.client.entries.find((e) => e.text === "route marker error");
  assert.ok(warned, "the console warning is in the ring");
  assert.ok(errored, "the page error is in the ring");
  assert.equal(warned.page, "/", "the query never rides the page path");
  assert.equal(warned.level, "warn");
  assert.equal(errored.level, "error");
  assert.ok(diag.client.kept >= 2);
  assert.ok(diag.client.bytes > 0);
});

test("an unknown kind costs a dropped counter, not an entry", async () => {
  const r = await post(JSON.stringify({ page: "/", entries: [{ kind: "beacon", level: "warn", text: "nope" }] }));
  const answer = await r.json();
  assert.equal(answer.accepted, 0);
  assert.equal(answer.dropped, 1);
});

test("invalid JSON is a 400 and an oversized body a 413, both answered", async () => {
  const bad = await post("{not json");
  assert.equal(bad.status, 400);
  const huge = await post(JSON.stringify({ page: "/", entries: [{ kind: "console", level: "warn", text: "x".repeat(20_000) }] }));
  assert.equal(huge.status, 413);
  // The panel is still answering after both.
  const health = await fetch(`${panel.base}/api/health`);
  assert.equal(health.status, 200);
});

test("a body that is not JSON is refused: a cross-origin form cannot drive-by the ring", async () => {
  const r = await fetch(`${panel.base}/api/client-log`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ page: "/", entries: [{ kind: "console", level: "warn", text: "form post" }] }),
  });
  assert.equal(r.status, 415);
  const answer = await r.json();
  assert.equal(answer.ok, false);
});
