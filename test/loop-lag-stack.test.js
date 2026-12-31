// THE STACK OF A HOLD (queue row 1758): a phase name says which wrapped call was open, and the frame chain says which
// code was RUNNING. These tests hold three things together that the panel's own detector depends on: the window
// arithmetic over a V8 profile, the sampler's own lifecycle (armed, rotated, stopped and restarted across a capture),
// and the two seams that carry the answer - loop-lag's evidence and the finder's second line.
import assert from "node:assert/strict";
import test from "node:test";
import { createLoopLag, createLoopStackSampler, frameFileOf, framesInWindow } from "../lib/loop-lag.js";
import { createHoldFinder } from "../lib/hold-finder.js";

// A profile shaped like the one a busy loop produces: a native leaf (JSON.stringify has no url), the app frame that
// called it, its caller, and the root. Every sample below is one millisecond apart unless a delta says otherwise.
function profileOf({ samples, deltas }) {
  return {
    startTime: 1_000_000,
    endTime: 1_000_000 + deltas.reduce((a, b) => a + b, 0),
    nodes: [
      { id: 1, callFrame: { functionName: "(root)", url: "", lineNumber: -1 }, parent: undefined },
      { id: 2, callFrame: { functionName: "(program)", url: "", lineNumber: -1 }, parent: 1 },
      { id: 3, callFrame: { functionName: "handleState", url: "file:///srv/repo/routes/state.js", lineNumber: 119 }, parent: 1 },
      { id: 4, callFrame: { functionName: "sendJson", url: "file:///srv/repo/lib/http/respond.js", lineNumber: 68 }, parent: 3 },
      { id: 5, callFrame: { functionName: "stringify", url: "", lineNumber: -1 }, parent: 4 },
      { id: 6, callFrame: { functionName: "rowScan", url: "file:///srv/repo/lib/scan.js", lineNumber: 40 }, parent: 1 },
      { id: 7, callFrame: { functionName: "walk", url: "node:internal/fs/walk", lineNumber: 9 }, parent: 6 },
    ],
    samples,
    timeDeltas: deltas,
  };
}

test("framesInWindow reads a hold window out of the profile's own clock, leaf first, app frames only", () => {
  // 10 samples, 5 ms apart: the first two are outside the hold, the next six are the stringify chain, the last two are
  // a row scan.
  const profile = profileOf({
    samples: [5, 5, 5, 5, 5, 5, 5, 5, 7, 7],
    deltas: [5_000, 5_000, 5_000, 5_000, 5_000, 5_000, 5_000, 5_000, 5_000, 5_000],
  });
  const all = framesInWindow(profile, { fromMs: 0, toMs: 100 });
  assert.equal(all.samples, 10, "every sample is inside a window that covers the profile");
  assert.deepEqual(all.frames, ["sendJson (lib/http/respond.js:69)", "handleState (routes/state.js:120)"]);
  assert.equal(all.chains[0].samples, 8);

  // The hold's window: offsets 10 to 40 inclusive holds seven samples (10, 15, ..., 40), all of them the stringify
  // chain, so the count says how much of the window that chain filled.
  const held = framesInWindow(profile, { fromMs: 10, toMs: 40 });
  assert.equal(held.samples, 7);
  assert.deepEqual(held.frames, ["sendJson (lib/http/respond.js:69)", "handleState (routes/state.js:120)"]);

  // A window over the tail belongs to the other chain, and the node internals in it never reach the frame list.
  const tail = framesInWindow(profile, { fromMs: 41, toMs: 60 });
  assert.equal(tail.samples, 2);
  assert.deepEqual(tail.frames, ["rowScan (lib/scan.js:41)"], "node:internal frames are not a file a reader can open");

  // `depth` bounds the chain: the same window read two frames deep stops at the caller.
  const shallow = framesInWindow(profile, { fromMs: 10, toMs: 40, depth: 1 });
  assert.deepEqual(shallow.frames, ["sendJson (lib/http/respond.js:69)"]);

  // An empty window is an empty answer, never a guess.
  const none = framesInWindow(profile, { fromMs: 900, toMs: 1000 });
  assert.equal(none.samples, 0);
  assert.deepEqual(none.frames, []);
  assert.deepEqual(none.chains, []);
});

test("frameFileOf names the file a reader opens, whatever the absolute prefix is", () => {
  assert.equal(frameFileOf("file:///srv/repo/lib/http/respond.js"), "lib/http/respond.js");
  assert.equal(frameFileOf(["srv", "repo", "routes", "state.js"].join(String.fromCharCode(92))), "routes/state.js", "a Windows path is normalised, and its drive letter is not part of the name");
  assert.equal(frameFileOf("/home/x/repo/server.js"), "server.js");
  assert.equal(frameFileOf("file:///srv/repo/test/loop-lag-stack.test.js"), "test/loop-lag-stack.test.js");
  assert.equal(frameFileOf("node:internal/fs/walk"), "fs/walk", "a url with no repo marker keeps its last two segments");
  assert.equal(frameFileOf(""), "");
});

// A fake inspector session: it answers each Profiler method from a script and records the calls, so the sampler's
// lifecycle is asserted without a real profiler in the test process.
function fakeSession({ profiles = [] } = {}) {
  const calls = [];
  let started = 0;
  const queue = [...profiles];
  return {
    calls,
    async post(method, params) {
      calls.push({ method, params });
      if (method === "Profiler.start") {
        started += 1;
        return {};
      }
      if (method === "Profiler.stop") return { profile: queue.shift() || profileOf({ samples: [], deltas: [] }) };
      return {};
    },
    disconnect() {
      calls.push({ method: "disconnect" });
    },
  };
}

test("the sampler arms once, answers a window, and restarts so the next hold has its own profile", async () => {
  let mono = 0;
  const session = fakeSession({
    profiles: [
      profileOf({ samples: [5, 5, 5], deltas: [10_000, 10_000, 10_000] }),
      profileOf({ samples: [], deltas: [] }),
    ],
  });
  const sampler = createLoopStackSampler({
    connect: async () => session,
    mono: () => mono,
    setTimer: () => ({ unref() {} }),
    clearTimer: () => {},
  });
  assert.equal(await sampler.start(), true);
  assert.deepEqual(session.calls.map((c) => c.method), ["Profiler.enable", "Profiler.setSamplingInterval", "Profiler.start"]);

  // The arm happened at mono 0, so a hold from 10 to 25 ms is offsets 10..25 - the last two samples of the first
  // profile (offsets 10 and 20).
  mono = 30;
  const answer = await sampler.capture(10, 25);
  assert.equal(answer.samples, 2);
  assert.deepEqual(answer.frames, ["sendJson (lib/http/respond.js:69)", "handleState (routes/state.js:120)"]);
  assert.equal(answer.partial, false);
  assert.equal(answer.window.fromMs, 10);
  assert.equal(answer.window.toMs, 25);
  assert.deepEqual(
    session.calls.slice(3).map((c) => c.method),
    ["Profiler.stop", "Profiler.start"],
    "a capture stops the profile and re-arms it, so the buffer is the next hold's and nobody else's",
  );

  // A window that began BEFORE the armed profile is answered as a partial: the frames describe the tail and the
  // answer says so rather than claiming the head.
  const partial = await sampler.capture(-40, 10);
  assert.equal(partial.partial, true);

  const stats = sampler.stats();
  assert.equal(stats.armed, true);
  assert.equal(stats.captures, 2);
  assert.equal(stats.answered, 2);
  await sampler.stop();
  assert.equal(sampler.stats().armed, false);
});

test("a sampler that cannot arm answers null and leaves the hold exactly as it was", async () => {
  const sampler = createLoopStackSampler({
    connect: async () => {
      throw new Error("no inspector here");
    },
    setTimer: () => ({ unref() {} }),
    clearTimer: () => {},
  });
  assert.equal(await sampler.start(), false);
  assert.equal(await sampler.capture(0, 10), null);
  assert.match(sampler.stats().error, /no inspector here/);
});

// The virtual clock the loop-lag tests use: wall and monotonic move together, and timers run when advanced past.
function fakeClocks() {
  let wall = 100_000;
  let mono = 0;
  const queue = [];
  return {
    now: () => wall,
    mono: () => mono,
    setTimer: (fn, ms) => {
      const id = { fn, at: mono + ms, cancelled: false };
      queue.push(id);
      return id;
    },
    clearTimer: (id) => {
      id.cancelled = true;
    },
    advance(ms) {
      wall += ms;
      mono += ms;
    },
    runDue() {
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const id of [...queue]) {
          if (!id.cancelled && id.at <= mono) {
            id.cancelled = true;
            id.fn();
            progressed = true;
          }
        }
      }
    },
  };
}

test("loop-lag asks the sampler at the hold's own instants and rides the answer on the evidence", async () => {
  const clocks = fakeClocks();
  let cpuUs = 0;
  const asked = [];
  const holds = [];
  const lag = createLoopLag({
    warnMs: 1000,
    holdMs: 500,
    sampleMs: 100,
    now: clocks.now,
    mono: clocks.mono,
    uptime: () => clocks.mono(),
    cpuUsage: () => ({ user: cpuUs, system: 0 }),
    processCpuUsage: () => ({ user: cpuUs, system: 0 }),
    setTimer: clocks.setTimer,
    clearTimer: clocks.clearTimer,
    stackSampler: {
      capture(from, to) {
        asked.push({ from, to });
        return Promise.resolve({ frames: ["sendJson (lib/http/respond.js:69)"], chains: [{ frames: [], samples: 3 }], samples: 3, partial: false, window: { windowMs: 600 } });
      },
      stats: () => ({ armed: true }),
    },
    onHold: (evidence) => holds.push(evidence),
  });
  lag.start();
  // A 600 ms block: two ticks are consumed by the block, and the third arrives 600 ms late.
  clocks.advance(100);
  cpuUs += 600_000;
  clocks.advance(600);
  clocks.runDue();
  assert.equal(holds.length, 1);
  const evidence = holds[0];
  assert.equal(Math.round(evidence.ms), 600);
  assert.ok(evidence.frames && typeof evidence.frames.then === "function", "the evidence carries the pending stack");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].from, evidence.monoStart, "the window is the hold's own: due at monoStart, ran at monoEnd");
  assert.equal(asked[0].to, evidence.monoEnd);
  const answer = await evidence.frames;
  assert.equal(answer.samples, 3);
  assert.equal(lag.stats().stack.armed, true, "the sampler's state rides the loop stats");
});

test("the finder prints the frames of a hold it recorded as unnamed", async () => {
  const lines = [];
  const finder = createHoldFinder({
    thresholdMs: 500,
    findingMs: 500,
    warn: (...args) => lines.push(args.join(" ")),
  });
  const hold = finder.observe({
    ms: 710,
    at: Date.UTC(2026, 11, 31, 7, 12, 34),
    monoStart: 1000,
    monoEnd: 1710,
    kind: "loop-pause",
    cpuPct: 84,
    activity: "session attribution",
    frames: Promise.resolve({
      frames: ["sendJson (lib/http/respond.js:69)", "handleState (routes/state.js:120)"],
      chains: [{ frames: ["sendJson (lib/http/respond.js:69)"], samples: 48 }],
      samples: 48,
      partial: false,
      window: { windowMs: 700, samples: 48 },
    }),
  });
  assert.equal(hold.finding, true);
  assert.match(hold.line, /no synchronous phase/);
  await Promise.resolve();
  await Promise.resolve();
  const stackLine = lines.find((line) => line.includes("held by"));
  assert.ok(stackLine, "a second line names the frames");
  assert.match(stackLine, /held by sendJson \(lib\/http\/respond\.js:69\) <- handleState \(routes\/state\.js:120\) \(48 of 48 sample\(s\) of the 700 ms window\)/);
  assert.deepEqual(hold.frames, ["sendJson (lib/http/respond.js:69)", "handleState (routes/state.js:120)"]);
  assert.equal(finder.stats().stacked, 1);
});
