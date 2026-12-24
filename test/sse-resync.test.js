// THE STREAM PATH'S SAFETY NET AND ITS BOOT, IN THE TWO SHAPES TWO LATER LANDINGS LEFT (row 1408).
//
// WHAT THIS PINS, and it is still what it always pinned: a heartbeat is transport health and not snapshot freshness,
// so a quiet-but-open stream is re-read on a bounded clock; a stream that is down, that reopened without its first
// snapshot, or whose helper failed to load still gets that read; a failed read does not reset freshness; a paused
// board neither applies a pending automatic read nor starts another; and the boot waits for the stream's first
// snapshot before it decides whether to fetch over HTTP.
//
// WHAT MOVED UNDER IT, twice, and why neither is a product change to the behaviour above:
//   - 2ba0ae1e (row 1344, "one clock for the page") folded this page's periodic work onto public/core/panel-clock.js.
//     The 30 s safety net stopped being an interval of its own, so its body is now the named top-level
//     tickAntiEntropy() and its cadence is the 30 000 on `wtClock.add("resync", 30000, tickAntiEntropy)`.
//   - the body itself is public/board/second-hand.js now (cut 12 of row 1361): a pure move, so the fixture
//     reads tickAntiEntropy from the module and the 30 s registration from app.js, where it stayed.
//   - e58e9963 (row 1353, "connect before GET /api/config") moved the boot's await on connect() out of its `if` and
//     named the answer `framed`, so the config answer could land between the two statements. The fallback read is
//     still issued only when the stream never sent its first snapshot.
//
// So the fixture cuts the shipped body out by NAME and reads the cadence off the registration, and the boot case cuts
// out the two shipped statements in order. Every case is the same case: nothing here is skipped, deleted or loosened.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";

const source = (file) => readFileSync(new URL(`../public/${file}`, import.meta.url), "utf8");
const appSource = () => source("app.js").replace(/\r\n/g, "\n");
// The anti-entropy tick moved to public/board/second-hand.js (cut 12, row 1361, rank 13 of
// docs/reports/appjs-seams-2026-12-24.html), which the shell loads before app.js. The cadence stays in
// app.js, so the registration is still read off that file and the body off the module.
const secondHandSource = () => source("board/second-hand.js").replace(/\r\n/g, "\n");

// The shipped body of one top-level function, cut out of the file it is defined in.
function grab(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name}() is still declared`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is still a top-level function`);
  return source.slice(start, end + 3);
}

// The boot's decision, as two shipped statements in the order the boot runs them: the await that answers whether the
// stream sent its first snapshot, and the fallback read that reads that answer. What is pinned is the pair - a boot
// that stops waiting for the stream, or that reads without reading its own answer, is red.
function bootSnippet(source) {
  const lines = source.split(/\r?\n/);
  const awaited = lines.findIndex((line) => line.includes("const framed = await connect({ waitForSnapshot: true });"));
  assert.ok(awaited >= 0, "boot waits for the stream before deciding whether to fetch");
  const fallback = lines.findIndex((line) =>
    line.includes("if (!framed && !state.paused && state.awaitingStreamSnapshot) await resync({ automatic: true });"));
  assert.ok(fallback > awaited, "the fallback read is issued on the stream's own answer");
  // Comments in the boot name connect() in prose; only a CODE line would be a second stream connect between the two.
  const between = lines.slice(awaited + 1, fallback);
  assert.ok(!between.some((line) => /^\s*[^/\s]/.test(line) && line.includes("connect(")),
    "nothing between the await and the fallback is a second stream connect");
  return `${lines[awaited]}\n${lines[fallback]}`;
}

function fixture() {
  let now = 1_800_000_000_000;
  const requests = [];
  const snapshots = [];
  const banners = [];
  const elements = new Map();
  class Clock extends Date { static now() { return now; } }
  class EventSource {
    constructor(url) { this.url = url; this.readyState = 0; this.listeners = new Map(); }
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(listener);
    }
    emit(type, data = {}) {
      for (const listener of this.listeners.get(type) || []) listener({ data: JSON.stringify(data) });
    }
    close() { this.readyState = 2; }
  }
  const state = { es: null, paused: false, lastEventAt: null, lastTransportAt: null, lastSnapshotAt: null,
    snapshotGeneration: 0, events: 0, jobs: new Map(), projects: new Map() };
  const context = vm.createContext({
    window: {}, state, EventSource, Date: Clock, Headers, AbortController, URL, URLSearchParams, setTimeout, clearTimeout,
    location: { search: "", href: "http://example.test/" }, localStorage: { getItem: () => null }, history: {},
    $: (id) => { if (!elements.has(id)) elements.set(id, {}); return elements.get(id); },
    applySnapshot: (snapshot) => snapshots.push(snapshot),
    showBanner: (message) => banners.push(message),
    queueRow: () => {},
    fetch: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
  });
  for (const file of ["core/liveness.js", "core/transport.js", "core/sse.js"]) vm.runInContext(source(file), context);
  const app = appSource();
  // ONE CLOCK, 30 s (2ba0ae1e, row 1344): the safety net is a task on public/core/panel-clock.js at 30000 ms, and its
  // body is the named top-level tickAntiEntropy(). This asserts the registration and the period - a body that is
  // unregistered, or registered at another cadence, is red here rather than silently testing nothing.
  const registration = app.match(/wtClock\.add\("resync", (\d+), tickAntiEntropy\)/);
  assert.ok(registration, "the safety net is registered on the page clock");
  assert.equal(Number(registration[1]), 30000, "the safety net keeps its 30 s cadence");
  context.matrixSettingsShowing = () => false;
  vm.runInContext(grab(secondHandSource(), "tickAntiEntropy"), context);
  context.tick = context.tickAntiEntropy;
  return { context, state, requests, snapshots, banners, advance: (ms) => { now += ms; }, now: () => now,
    respond: (index, snapshot, ok = true) => requests[index].resolve({ ok, status: ok ? 200 : 503, json: async () => snapshot }) };
}

test("heartbeats do not trigger idle reads, but anti-entropy repairs a missed event", async () => {
  const f = fixture();
  f.context.connect();
  const es = f.state.es;
  es.readyState = 1;
  es.emit("open");
  es.emit("snapshot", { version: 1 });
  for (let i = 0; i < 3; i++) {
    f.advance(30000);
    es.emit("heartbeat", { pool: { inFlight: 0 } });
    f.context.tick();
  }
  assert.equal(f.requests.length, 0);
  assert.equal(f.state.lastSnapshotAt, f.now() - 90000, "heartbeat is not snapshot freshness");
  f.advance(30000);
  es.emit("heartbeat", { pool: { inFlight: 0 } });
  f.context.tick();
  assert.equal(f.requests.length, 1);
  const pending = f.context.resync({ automatic: true });
  assert.equal(f.requests.length, 1, "overlapping automatic reads share the request");
  f.respond(0, { version: 2 });
  await pending;
  assert.deepEqual(f.snapshots.map((s) => s.version), [1, 2]);
  assert.equal(f.state.lastSnapshotAt, f.now());
});

test("safety net still works when the liveness helper failed to load", async () => {
  const f = fixture();
  f.context.connect();
  const es = f.state.es;
  es.readyState = 1;
  es.emit("open");
  es.emit("snapshot", { version: 1 });
  delete f.context.wtLive;
  f.advance(120000);
  es.emit("heartbeat", { pool: {} });
  f.context.tick();
  assert.equal(f.requests.length, 1);
  const pending = f.context.resync({ automatic: true });
  f.respond(0, { version: 2 });
  await pending;
  assert.deepEqual(f.snapshots.map((s) => s.version), [1, 2]);
});

test("boot uses the first stream snapshot, with HTTP fallback on error or timeout", async () => {
  // e58e9963 (row 1353): the boot's await on connect() is its own statement and the fallback read reads `framed`, so
  // the case drives BOTH shipped statements, in the order the boot runs them, rather than one rewritten line.
  const bootLine = bootSnippet(appSource());
  const healthy = fixture();
  const boot = vm.runInContext(`(async () => { ${bootLine} })()`, healthy.context);
  healthy.state.es.readyState = 1;
  healthy.state.es.emit("open");
  healthy.state.es.emit("snapshot", { version: 1 });
  await boot;
  assert.equal(healthy.requests.length, 0, "the first snapshot avoids a duplicate HTTP request");

  const failed = fixture();
  const retrying = vm.runInContext(`(async () => { ${bootLine} })()`, failed.context);
  failed.state.es.emit("error");
  await Promise.resolve();
  assert.equal(failed.requests.length, 1);
  failed.respond(0, { version: 2 });
  await retrying;
  assert.deepEqual(failed.snapshots.map((s) => s.version), [2]);

  const stalled = fixture();
  let expire;
  stalled.context.setTimeout = (fn, ms) => { assert.equal(ms, 10000); expire = fn; return 1; };
  stalled.context.clearTimeout = () => {};
  const waiting = stalled.context.connect({ waitForSnapshot: true });
  expire();
  assert.equal(await waiting, false, "a stream that never sends a snapshot is bounded");
});

test("disconnect, reconnect snapshot, failed reads, and pause retain recovery", async () => {
  const f = fixture();
  f.context.connect();
  const es = f.state.es;
  es.readyState = 1;
  es.emit("open");
  es.emit("snapshot", { version: 1 });
  es.readyState = 0;
  es.emit("error");
  f.context.tick();
  assert.equal(f.requests.length, 1, "disconnected streams fetch on the safety-net tick");
  const pending = f.context.resync({ automatic: true });
  es.readyState = 1;
  es.emit("open");
  es.emit("snapshot", { version: 3 });
  f.respond(0, { version: 2 });
  await pending;
  assert.deepEqual(f.snapshots.map((s) => s.version), [1, 3], "an older pending automatic read cannot overwrite a reconnect snapshot");
  f.advance(30000);
  es.emit("heartbeat", { pool: {} });
  f.context.tick();
  assert.equal(f.requests.length, 1, "reconnect snapshot makes another read unnecessary");
  es.readyState = 0;
  f.context.tick();
  const failed = f.context.resync({ automatic: true });
  f.respond(1, { error: "synthetic failure" }, false);
  await failed;
  assert.match(f.banners.at(-1), /synthetic failure/);
  f.context.tick();
  assert.equal(f.requests.length, 3, "a failed read does not reset freshness or suppress retries");
  const paused = f.context.resync({ automatic: true });
  f.state.paused = true;
  f.respond(2, { version: 4 });
  await paused;
  f.context.tick();
  assert.deepEqual(f.snapshots.map((s) => s.version), [1, 3]);
  assert.equal(f.requests.length, 3, "paused board neither applies a pending automatic read nor starts another");
});

test("a reconnected stream missing its initial snapshot still triggers a catch-up", async () => {
  const f = fixture();
  f.context.connect();
  const es = f.state.es;
  es.readyState = 1;
  es.emit("open");
  es.emit("snapshot", { version: 1 });
  es.readyState = 0;
  es.emit("error");
  es.readyState = 1;
  es.emit("open");
  es.emit("heartbeat", { pool: {} });
  f.context.tick();
  assert.equal(f.requests.length, 1, "heartbeat cannot stand in for the reconnect snapshot");
  const pending = f.context.resync({ automatic: true });
  f.respond(0, { version: 2 });
  await pending;
  assert.deepEqual(f.snapshots.map((s) => s.version), [1, 2]);
  es.emit("snapshot", { data: { version: 3 } });
  assert.equal(f.state.awaitingStreamSnapshot, false);
  assert.deepEqual(f.snapshots.map((s) => s.version), [1, 2, 3], "both snapshot envelope shapes work");
});

test("user refresh after a write waits for an in-flight read and is not lost", async () => {
  const f = fixture();
  const first = f.context.resync({ automatic: true });
  const afterWrite = f.context.resync();
  const anotherWrite = f.context.resync();
  assert.strictEqual(afterWrite, anotherWrite);
  assert.equal(f.requests.length, 1);
  f.respond(0, { version: 1 });
  await first;
  await Promise.resolve();
  assert.equal(f.requests.length, 2, "one follow-up read starts after the first settles");
  f.respond(1, { version: 2 });
  await afterWrite;
  assert.deepEqual(f.snapshots.map((s) => s.version), [1, 2]);
});
