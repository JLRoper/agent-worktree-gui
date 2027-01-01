import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";

import { readSource, sliceBetween, sliceRegion } from "../tools/panel-testkit.mjs";

const turnsSrc = readSource("public/turns.js").replace(/\r\n/g, "\n");
const appSrc = readSource("public/app.js").replace(/\r\n/g, "\n");
const scaffoldSrc = readSource("public/board-scaffold.js").replace(/\r\n/g, "\n");

function grab(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name}() must exist`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() end not found`);
  return source.slice(start, end + 3);
}

test("conversations() memoizes unchanged jobs and invalidates on any structural or sort/archive change", () => {
  let parseCalls = 0;
  let showArch = false;
  const state = { jobs: new Map() };
  const RealDate = Date;
  const CountingDate = {
    parse(s) {
      parseCalls += 1;
      return RealDate.parse(s);
    },
  };
  const ctx = vm.createContext({
    state,
    Date: CountingDate,
    showArchivedAgents: () => showArch,
    agentArchived: (j) => Boolean(j && j.archivedAt),
    Map,
    Set,
    Array,
    String,
    Boolean,
  });
  vm.runInContext(
    [
      sliceBetween(turnsSrc, "let turnStateHold = null;", "// ---- end the page's state, read through one door"),
      sliceBetween(turnsSrc, "const turnOrder = (a, b) =>", "function turnSeqOf("),
    ].join("\n"),
    ctx,
  );

  const j1 = { id: "j1", thread: "t1", startedAt: "2026-12-01T10:00:00Z", turn: 1 };
  const j2 = { id: "j2", thread: "t1", startedAt: "2026-12-01T10:01:00Z", turn: 2 };
  const j3 = { id: "j3", thread: "t2", startedAt: "2026-12-01T10:02:00Z", turn: 1, archivedAt: "2026-12-02T00:00:00Z" };
  state.jobs.set("j1", j1);
  state.jobs.set("j2", j2);
  state.jobs.set("j3", j3);

  const first = ctx.conversations();
  assert.equal(first.length, 1);
  assert.equal(first[0].thread, "t1");
  assert.equal(parseCalls, 3, "Date.parse runs once per job during rebuild");

  const second = ctx.conversations();
  assert.equal(second, first, "unchanged jobs return the exact memoized array");
  assert.equal(parseCalls, 3, "cache hit performs zero Date.parse calls");

  showArch = true;
  const withArch = ctx.conversations();
  assert.equal(withArch.length, 2, "flipping showArchivedAgents() refreshes filtered view");
  assert.equal(parseCalls, 3, "filtering change reuses memoized grouping without re-parsing");

  showArch = false;
  j3.archivedAt = "";
  const unarchived = ctx.conversations();
  assert.equal(unarchived.length, 2, "in-place archivedAt mutation invalidates memo");
  assert.equal(parseCalls, 6);

  j1.startedAt = "2026-12-01T10:05:00Z";
  const reordered = ctx.conversations();
  assert.equal(reordered[0].thread, "t1");
  assert.equal(reordered[0].latest.id, "j1", "in-place startedAt mutation re-sorts turns");

  const replacement = { ...j2, startedAt: "2026-12-01T10:10:00Z" };
  state.jobs.set("j2", replacement);
  const replaced = ctx.conversations();
  assert.equal(replaced[0].latest.id, "j2", "job replacement invalidates memo");

  state.jobs.delete("j3");
  assert.equal(ctx.conversations().length, 1, "delete invalidates memo");

  state.jobs = new Map();
  assert.equal(ctx.conversations().length, 0, "replacing state.jobs invalidates memo");
});

test("sweepThinking() skips conversations() when thinking is off and calls it once across multiple open cards", () => {
  let convCalls = 0;
  const loads = [];
  const state = { thinkCache: new Map() };
  const cards = [
    { dataset: { thread: "t1" } },
    { dataset: { thread: "t2" } },
    { dataset: { thread: "t3" } },
  ];
  let enabled = false;
  const ctx = vm.createContext({
    state,
    Date: { now: () => 10_000 },
    document: { querySelectorAll: () => cards },
    thinkingOn: () => enabled,
    conversations: () => {
      convCalls += 1;
      return [
        { thread: "t1", turns: [{ id: "a" }] },
        { thread: "t2", turns: [{ id: "b" }] },
        { thread: "t3", turns: [{ id: "c" }] },
      ];
    },
    turnLive: () => true,
    loadThinking: (t) => loads.push(t.id),
    Map,
  });
  vm.runInContext(grab(appSrc, "sweepThinking"), ctx);

  ctx.sweepThinking();
  assert.equal(convCalls, 0, "no cards with thinking on -> zero conversations() calls");
  assert.deepEqual(loads, []);

  enabled = true;
  ctx.sweepThinking();
  assert.equal(convCalls, 1, "multiple open cards share one conversations() call per tick");
  assert.deepEqual(loads, ["a", "b", "c"]);
});

test("paintHeaderStatsPopover() skips hidden popover and topStatsOpen(true) still paints before showing", () => {
  const region = sliceRegion(appSrc, "the header bar's facts");
  let popQueries = 0;
  const valNode = { textContent: "", title: "", getAttribute() { return this.title || null; }, setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; } };
  const slotNode = { textContent: "42", getAttribute() { return "forty-two"; } };
  const pop = {
    hidden: true,
    querySelectorAll() {
      popQueries += 1;
      return [{ dataset: { popStat: "live" }, querySelector: () => valNode }];
    },
  };
  const btn = { setAttribute() {} };
  const byId = { "topstats-pop": pop, "btn-top-stats": btn, "stream-state": slotNode };
  const api = new Function(
    "state",
    "localStorage",
    "document",
    "$",
    "paintStreamSpark",
    `${region}\nreturn { paintHeaderStatsPopover, topStatsOpen };`,
  )({ headerStatsOff: null }, { getItem: () => null, setItem() {}, removeItem() {} }, { getElementById: (id) => byId[id] || null, querySelectorAll: () => [] }, (id) => byId[id] || null, () => {});

  api.paintHeaderStatsPopover();
  assert.equal(popQueries, 0, "hidden popover is skipped");
  assert.equal(valNode.textContent, "");

  api.topStatsOpen(true);
  assert.equal(popQueries, 1, "opening the popover forces an immediate paint");
  assert.equal(valNode.textContent, "42");
  assert.equal(pop.hidden, false);
});

test("rowChipReposition listeners attach only while a .rowchip-pop exists", () => {
  const docAdds = [];
  const docRems = [];
  const winAdds = [];
  const winRems = [];
  let hasPop = false;
  const popEl = {
    _anchor: { isConnected: true },
    dataset: { rowchipPop: "result", popKey: "k1" },
    remove() { hasPop = false; },
  };
  const ctx = vm.createContext({
    document: {
      querySelector: (sel) => (sel === ".rowchip-pop" && hasPop ? popEl : null),
      querySelectorAll: (sel) => (sel === ".rowchip-pop" && hasPop ? [popEl] : []),
      addEventListener: (t, fn, cap) => docAdds.push([t, fn, cap]),
      removeEventListener: (t, fn, cap) => docRems.push([t, fn, cap]),
    },
    window: {
      addEventListener: (t, fn) => winAdds.push([t, fn]),
      removeEventListener: (t, fn) => winRems.push([t, fn]),
    },
    setRowChipOpen() {},
    placeRowChipPop() {},
  });
  vm.runInContext(
    `${sliceBetween(scaffoldSrc, "let rowChipListenersOn = false;", "// ---- end the two cards as chips")}\nthis.rowChipReposition = rowChipReposition;`,
    ctx,
  );

  assert.equal(docAdds.length, 0, "no scroll listener attached on load");
  assert.equal(winAdds.length, 0, "no resize listener attached on load");

  hasPop = true;
  ctx.syncRowChipListeners();
  assert.equal(docAdds.length, 1);
  assert.equal(winAdds.length, 1);
  ctx.syncRowChipListeners();
  assert.equal(docAdds.length, 1, "idempotent while already attached");

  popEl._anchor.isConnected = false;
  ctx.rowChipReposition();
  assert.equal(hasPop, false);
  assert.equal(docRems.length, 1, "detaches scroll listener when last popover is removed");
  assert.equal(winRems.length, 1, "detaches resize listener when last popover is removed");
});

test("pruneClientCaches() bounds all six client caches while protecting live, open, loading, and visible entries", () => {
  const state = {
    jobs: new Map([
      ["live-1", { id: "live-1", thread: "th-live", status: "running" }],
      ["open-1", { id: "open-1", thread: "th-open", status: "done" }],
    ]),
    thinkCache: new Map(),
    thinkLoading: new Set(["loading-1"]),
    openSubConsole: new Set(["sub-open"]),
    subConsoles: new Map(),
    subConsoleReads: new Map(),
    subConsoleTop: new Map(),
    outScrolls: {},
    outPinned: {},
  };
  for (let i = 0; i < 6; i += 1) {
    state.thinkCache.set(`old-${i}`, { blocks: [], at: i });
    state.subConsoles.set(`sub-old-${i}`, { running: false });
    state.subConsoleReads.set(`sub-old-${i}`, i);
    state.subConsoleTop.set(`sub-old-${i}`, i * 10);
    state.outScrolls[`old-${i}`] = { top: i, atBottom: false };
    state.outPinned[`old-${i}`] = false;
  }
  state.thinkCache.set("loading-1", { blocks: [], at: 1 });
  state.thinkCache.set("open-1", { blocks: [], at: 1 });
  state.thinkCache.set("live-1", { blocks: [], at: 1 });
  state.subConsoles.set("sub-open", { running: false });
  state.subConsoles.set("sub-run", { running: true });
  state.subConsoleReads.set("sub-open", 3);
  state.subConsoleTop.set("sub-open", 55);
  state.outScrolls["vis-1@pin"] = { top: 99, atBottom: false };
  state.outPinned["vis-1@pin"] = false;
  state.outScrolls["live-1"] = { top: 10, atBottom: true };

  const ctx = vm.createContext({
    state,
    MAX_TURN_BUFFERS: 3,
    placedNodes: () => [{ dataset: { out: "vis-1" } }],
    document: { querySelectorAll: () => [{ dataset: { thread: "th-open" } }] },
    turnLive: (j) => Boolean(j && j.status === "running"),
    Set,
    Map,
    Object,
    String,
    Boolean,
  });
  vm.runInContext(
    [
      grab(appSrc, "trimMapCache"),
      grab(appSrc, "trimObjectCache"),
      grab(appSrc, "pruneClientCaches"),
    ].join("\n"),
    ctx,
  );

  ctx.pruneClientCaches(3);
  assert.equal(state.thinkCache.size, 3);
  assert.ok(state.thinkCache.has("loading-1"));
  assert.ok(state.thinkCache.has("open-1"));
  assert.ok(state.thinkCache.has("live-1"));

  assert.equal(state.subConsoles.size, 3);
  assert.ok(state.subConsoles.has("sub-open"));
  assert.ok(state.subConsoles.has("sub-run"));
  assert.equal(state.subConsoleReads.size, 3);
  assert.ok(state.subConsoleReads.has("sub-open"));
  assert.equal(state.subConsoleTop.size, 3);
  assert.ok(state.subConsoleTop.has("sub-open"));

  assert.equal(Object.keys(state.outScrolls).length, 3);
  assert.ok("vis-1@pin" in state.outScrolls);
  assert.ok("live-1" in state.outScrolls);
  assert.equal(Object.keys(state.outPinned).length, 3);
  assert.ok("vis-1@pin" in state.outPinned);
});

test("app.js throttles resize via rAF, skips copy-block self-mutations, and scopes non-passive wheel/gesture to .job-out", () => {
  assert.match(appSrc, /let resizeMeasureFrame = 0;[\s\S]{0,160}requestAnimationFrame\(/);
  assert.match(appSrc, /if \(node\.classList\?\.contains\("copy-block"\)\) continue;/);
  assert.match(appSrc, /zone\.addEventListener\("wheel", onConsoleWheel, \{ passive: false, capture: true \}\)/);
  assert.match(appSrc, /zone\.addEventListener\("gesturestart", onConsoleGesture, \{ passive: false, capture: true \}\)/);
  assert.match(appSrc, /zone\.addEventListener\("gesturechange", onConsoleGesture, \{ passive: false, capture: true \}\)/);
  assert.doesNotMatch(appSrc, /window\.addEventListener\("wheel", onConsoleWheel/);
});
