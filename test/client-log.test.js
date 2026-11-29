// THE PAGE'S OWN RECORD, ON THE SERVER SIDE: lib/client-log.js.
//
// What this file pins:
//   * the query never rides the page path (a token can live there), and text is flattened and truncated;
//   * consecutive duplicates collapse into one entry with a count (an error inside a render loop is one row);
//   * only console warn/error, error and rejection are accepted; everything else costs a dropped counter;
//   * the per-client rolling minute is real, and a client presenting a new address does not leak the limiter;
//   * the ring and the byte cap both evict oldest-first, and a batch over the cap is counted, not ignored;
//   * the mirror line into the server log is throttled, and the suppression is counted.
import assert from "node:assert/strict";
import test from "node:test";

import { createClientLog } from "../lib/client-log.js";

const clock = (start = 1_700_000_000_000) => {
  let at = start;
  return { now: () => at, tick: (ms) => (at += ms) };
};

const consoleEntry = (text, level = "warn", kind = "console") => ({ kind, level, text });

test("the page path loses its query, and text is flattened and truncated", () => {
  const c = clock();
  const log = createClientLog({ now: c.now });
  const long = `  first\n\nsecond   ${"x".repeat(400)}  `;
  log.record("ip", { page: "/?token=secret#frag", entries: [consoleEntry(long)] });
  const entry = log.snapshot().entries[0];
  assert.equal(entry.page, "/", "the query and fragment never reach the ring");
  assert.equal(entry.text.length, 300, "the text is capped");
  assert.ok(entry.text.startsWith("first second"), "whitespace is flattened before the cap");
});

test("consecutive duplicates collapse into one entry with a count", () => {
  const c = clock();
  const log = createClientLog({ now: c.now });
  log.record("ip", { page: "/", entries: [consoleEntry("same"), consoleEntry("same"), consoleEntry("same")] });
  c.tick(10);
  log.record("ip", { page: "/", entries: [consoleEntry("same")] });
  const snap = log.snapshot();
  assert.equal(snap.kept, 1);
  assert.equal(snap.entries[0].count, 4);
  assert.equal(snap.entries[0].at, new Date(c.now()).toISOString(), "the collapsed row carries the latest arrival");
});

test("unknown kinds, unknown console levels and empty text are dropped, not stored", () => {
  const c = clock();
  const log = createClientLog({ now: c.now });
  const answer = log.record("ip", {
    page: "/",
    entries: [
      { kind: "beacon", level: "warn", text: "no" },
      consoleEntry("no", "info"),
      consoleEntry("   "),
      consoleEntry("yes", "error"),
      { kind: "error", level: "warn", text: "an error is always error" },
      { kind: "rejection", text: "a reason" },
    ],
  });
  const snap = log.snapshot();
  assert.equal(answer.accepted, 3);
  assert.equal(answer.dropped, 3);
  assert.deepEqual(snap.entries.map((e) => e.level), ["error", "error", "error"]);
});

test("the per-client minute is enforced, and a fresh client starts its own", () => {
  const c = clock();
  const log = createClientLog({ now: c.now, ratePerMinute: 2 });
  const post = (client, text) => log.record(client, { page: "/", entries: [consoleEntry(text)] });
  assert.equal(post("a", "one").accepted, 1);
  assert.equal(post("a", "two").accepted, 1);
  const refused = post("a", "three");
  assert.equal(refused.accepted, 0);
  assert.equal(refused.dropped, 1);
  assert.equal(post("b", "other client").accepted, 1, "one busy tab does not silence another address");
  c.tick(60_000);
  assert.equal(post("a", "next minute").accepted, 1);
});

test("the ring keeps the newest entries, and the byte cap evicts oldest-first", () => {
  const c = clock();
  const log = createClientLog({ now: c.now, kept: 3, bytesLimit: 1024 * 1024 });
  for (let i = 0; i < 5; i += 1) log.record("ip", { page: "/", entries: [consoleEntry(`entry ${i}`)] });
  assert.deepEqual(log.snapshot().entries.map((e) => e.text), ["entry 2", "entry 3", "entry 4"]);

  const tight = createClientLog({ now: c.now, kept: 100, bytesLimit: 120 });
  tight.record("ip", { page: "/", entries: [consoleEntry("a".repeat(80))] });
  tight.record("ip", { page: "/", entries: [consoleEntry("b".repeat(80))] });
  const snap = tight.snapshot();
  assert.ok(snap.kept <= 1, `the byte cap held (kept ${snap.kept}, bytes ${snap.bytes})`);
  assert.ok(snap.bytes <= snap.bytesLimit);
  assert.equal(snap.entries.at(-1).text[0], "b", "the newest survives");
});

test("a batch over the cap is counted as dropped", () => {
  const c = clock();
  const log = createClientLog({ now: c.now });
  const entries = Array.from({ length: 25 }, (_, i) => consoleEntry(`entry ${i}`));
  const answer = log.record("ip", { page: "/", entries });
  assert.equal(answer.accepted, 20);
  assert.equal(answer.dropped, 5);
});

test("the mirror line is throttled, and the suppression is counted", () => {
  const c = clock();
  const seen = [];
  const log = createClientLog({ now: c.now, mirrorGapMs: 5000, mirror: (line) => seen.push(line) });
  log.record("ip", { page: "/board", entries: [consoleEntry("first")] });
  c.tick(1000);
  log.record("ip", { page: "/board", entries: [consoleEntry("second")] });
  c.tick(5000);
  log.record("ip", { page: "/board", entries: [consoleEntry("third")] });
  assert.equal(seen.length, 2, "one line at once, one after the gap");
  assert.match(seen[0], /client warn \/board: first/);
  assert.match(seen[1], /third/);
  assert.equal(log.snapshot().mirrorSuppressed, 1);
});

test("a malformed call costs nothing and answers zeroes", () => {
  const c = clock();
  const log = createClientLog({ now: c.now });
  assert.deepEqual(log.record("ip", null), { accepted: 0, dropped: 0, kept: 0 });
  assert.deepEqual(log.record("ip", { page: 7, entries: "nope" }), { accepted: 0, dropped: 0, kept: 0 });
  const snap = log.snapshot();
  assert.equal(snap.kept, 0);
  assert.equal(snap.bytes, 0);
});

test("the durable sink sees errors and rejections, never console warnings", () => {
  const c = clock();
  const seen = [];
  const log = createClientLog({ now: c.now, sink: (entry) => seen.push(entry) });
  log.record("ip", {
    page: "/?token=x",
    entries: [
      consoleEntry("a warning", "warn"),
      consoleEntry("a console error", "error"),
      { kind: "error", level: "error", text: "page boom" },
      { kind: "rejection", text: "a reason" },
    ],
  });
  assert.deepEqual(
    seen.map((entry) => [entry.kind, entry.text, entry.page]),
    [
      ["error", "page boom", "/"],
      ["rejection", "a reason", "/"],
    ],
  );
  assert.equal(seen[0].at, new Date(c.now()).toISOString(), "the sink carries the arrival time");
});

test("a sink that throws does not break the ingest", () => {
  const c = clock();
  const log = createClientLog({
    now: c.now,
    sink: () => {
      throw new Error("disk full");
    },
  });
  const answer = log.record("ip", { page: "/", entries: [{ kind: "error", level: "error", text: "still recorded" }] });
  assert.equal(answer.accepted, 1);
  assert.equal(log.snapshot().entries[0].text, "still recorded", "the ring kept what the sink could not");
});
