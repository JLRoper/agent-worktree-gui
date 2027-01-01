// The polled reads' cache (lib/read-cache.js, queue row 1287): one answer per key, one build at a time, and a write
// that drops both. Synthetic clock and promise: no panel, no store, no waiting on a real read.
import assert from "node:assert/strict";
import test from "node:test";
import { createReadCache } from "../lib/read-cache.js";

const url = (q = "") => new URL(`http://127.0.0.1/api/thing${q}`);

test("a route not in the table is not cached at all", () => {
  const cache = createReadCache({ routes: { "/api/thing": 500 } });
  assert.equal(cache.begin("/api/other", url()), null);
  assert.notEqual(cache.begin("/api/thing", url()), null);
});

test("a repeat inside the window is answered from the bytes already written", () => {
  const cache = createReadCache({ routes: { "/api/thing": 1_000 } });
  const first = cache.begin("/api/thing", url());
  assert.equal(first.kind, "build");
  first.capture(200, '{"a":1}');
  const second = cache.begin("/api/thing", url());
  assert.equal(second.kind, "hit");
  assert.equal(second.text, '{"a":1}');
  assert.equal(cache.stats().misses, 1);
  assert.equal(cache.stats().hits, 1);
});

test("the window is a clock, not a clock and a bit: an expired entry rebuilds", () => {
  let at = 1_000;
  const cache = createReadCache({ now: () => at, routes: { "/api/thing": 1_000 } });
  const first = cache.begin("/api/thing", url());
  first.capture(200, '{"a":1}');
  at += 999;
  assert.equal(cache.begin("/api/thing", url()).kind, "hit");
  at += 2;
  assert.equal(cache.begin("/api/thing", url()).kind, "build");
  assert.equal(cache.stats().expired, 1);
});

test("a different query string is a different key", () => {
  const cache = createReadCache({ routes: { "/api/thing": 1_000 } });
  cache.begin("/api/thing", url("?limit=1")).capture(200, '{"limit":1}');
  const other = cache.begin("/api/thing", url("?cards=1"));
  assert.equal(other.kind, "build");
  other.capture(200, '{"cards":1}');
  assert.equal(cache.begin("/api/thing", url("?limit=1")).text, '{"limit":1}');
  assert.equal(cache.begin("/api/thing", url("?cards=1")).text, '{"cards":1}');
});

test("a second caller during a build joins it instead of starting another", async () => {
  const cache = createReadCache({ routes: { "/api/thing": 1_000 } });
  const builder = cache.begin("/api/thing", url());
  assert.equal(builder.kind, "build");
  const joiner = cache.begin("/api/thing", url());
  assert.equal(joiner.kind, "join");
  builder.capture(200, '{"slow":true}');
  assert.equal(await joiner.promise, '{"slow":true}');
  // The joiner's answer is stored too, so the poll after both is a hit.
  assert.equal(cache.begin("/api/thing", url()).kind, "hit");
  assert.equal(cache.stats().misses, 1);
  assert.equal(cache.stats().joins, 1);
});

test("a build that answers non-200 stores nothing and releases its waiter with null", async () => {
  const cache = createReadCache({ routes: { "/api/thing": 1_000 } });
  const builder = cache.begin("/api/thing", url());
  const joiner = cache.begin("/api/thing", url());
  builder.capture(500, '{"error":"no"}');
  assert.equal(await joiner.promise, null);
  assert.equal(cache.begin("/api/thing", url()).kind, "build");
  assert.equal(cache.stats().stored, 0);
});

test("a write drops every held answer and releases a builder's waiter", async () => {
  const cache = createReadCache({ routes: { "/api/thing": 1_000 } });
  cache.begin("/api/thing", url("?a")).capture(200, '{"a":1}');
  const builder = cache.begin("/api/thing", url("?b"));
  const joiner = cache.begin("/api/thing", url("?b"));
  cache.noteWrite();
  assert.equal(await joiner.promise, null);
  assert.equal(cache.begin("/api/thing", url("?a")).kind, "build", "the pre-write answer is gone");
  // A build that started before the write must not commit its answer after it.
  builder.capture(200, '{"b":"stale"}');
  assert.equal(cache.begin("/api/thing", url("?b")).kind, "build", "the pre-write build did not store");
  assert.equal(cache.stats().writes, 1);
});

test("a zero window coalesces and stores nothing", async () => {
  const cache = createReadCache({ routes: { "/api/fresh": 0 } });
  const builder = cache.begin("/api/fresh", url());
  const joiner = cache.begin("/api/fresh", url());
  assert.equal(joiner.kind, "join");
  builder.capture(200, '{"x":1}');
  assert.equal(await joiner.promise, '{"x":1}');
  assert.equal(cache.begin("/api/fresh", url()).kind, "build");
  assert.equal(cache.stats().held, 0);
});

test("a builder that never answers releases its waiter at its own bound", async () => {
  const cache = createReadCache({ routes: { "/api/thing": 1_000 } });
  cache.begin("/api/thing", url(), { waitMs: 1_000 });
  const joiner = cache.begin("/api/thing", url(), { waitMs: 1_000 });
  assert.equal(joiner.kind, "join");
  // The release is an unref'd timer; this process's own loop is held by the awaited sleep.
  const released = await Promise.all([joiner.promise, new Promise((r) => setTimeout(r, 1_400))]).then(([text]) => text);
  assert.equal(released, null);
  assert.equal(cache.begin("/api/thing", url()).kind, "build", "the key is free again");
});

test("the cap evicts the oldest answer, by count and by bytes", () => {
  const cache = createReadCache({ routes: { "/api/thing": 60_000 }, maxEntries: 2 });
  for (const q of ["?a", "?b", "?c"]) cache.begin("/api/thing", url(q)).capture(200, `{"q":"${q}"}`);
  assert.equal(cache.stats().held, 2);
  assert.equal(cache.begin("/api/thing", url("?a")).kind, "build", "the oldest went first");
  // '{"a":1}' is 7 UTF-16 code units (14 bytes in memory), so a 16-byte budget holds one and evicts the first on the second.
  const small = createReadCache({ routes: { "/api/thing": 60_000 }, maxBytes: 16 });
  small.begin("/api/thing", url("?a")).capture(200, '{"a":1}');
  small.begin("/api/thing", url("?b")).capture(200, '{"b":1}');
  assert.equal(small.stats().held, 1, "a second body of the same size pushed the first out");
  assert.equal(small.stats().bytesHeld, 14, "bytesHeld accounts for UTF-16 code units (2 bytes each)");
});

test("a body larger than the whole budget is answered to joiners and not kept", async () => {
  const cache = createReadCache({ routes: { "/api/thing": 1_000 }, maxBytes: 8 });
  const builder = cache.begin("/api/thing", url());
  const joiner = cache.begin("/api/thing", url());
  const big = '{"big":"and too large to hold"}';
  builder.capture(200, big);
  assert.equal(await joiner.promise, big);
  assert.equal(cache.begin("/api/thing", url()).kind, "build");
  assert.equal(cache.stats().skippedLarge, 1);
});
