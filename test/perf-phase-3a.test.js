// Unit tests for phase 3A frontend responsiveness fixes:
//   - batched/dirty/cached fitThinkRows + sweepThinkLids (public/board/console-stream.js)
//   - toolResultsEqual in ensureToolStore (public/board/console-stream.js)
//   - pruneJobLineVersions (public/board/console-rows.js)
//   - projectEventIsNew without JSON.stringify (public/core/sse.js)
//   - rowDetailEqual / stableStringify / rowDetailSig parity (public/board/row-order.js)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");

const streamSrc = read("public/board/console-stream.js");
const rowsSrc = read("public/board/console-rows.js");
const sseSrc = read("public/core/sse.js");
const orderSrc = read("public/board/row-order.js");

function sliceBetween(src, startMarker, endMarker) {
  const i = src.indexOf(startMarker);
  const j = src.indexOf(endMarker, i + startMarker.length);
  assert.ok(i >= 0 && j > i, `markers found: ${startMarker} .. ${endMarker}`);
  return src.slice(i, j);
}

test("fitThinkRows and sweepThinkLids batch reads before writes, skip hidden rows, and cache unchanged rows", () => {
  const events = [];
  let computedStyleCalls = 0;
  let rafQueue = [];
  let resizeCb = null;

  class FakeResizeObserver {
    constructor(cb) {
      resizeCb = cb;
      this.observed = new Set();
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
  }
  class FakeMutationObserver {
    observe() {}
  }

  function makeStyle(map = {}) {
    return {
      ...map,
      getPropertyValue: (k) => map[k] || "",
      setProperty: (k, v) => { map[k] = v; },
    };
  }

  function makeBox(row, width = 320, maxHeight = "60px") {
    let html = "";
    const box = {
      _w: width,
      firstChild: null,
      get clientWidth() {
        events.push(`read:width:${row.dataset.lid}`);
        return this._w;
      },
      get innerHTML() { return html; },
      set innerHTML(v) {
        events.push(`write:html:${row.dataset.lid}`);
        html = v;
        this.firstChild = v ? {} : null;
      },
      _cs: makeStyle({ maxHeight, fontSize: "12px", lineHeight: "18px" }),
    };
    return box;
  }

  function makeRow(lid, text, { width = 320, offsetParent = {}, connected = true, open = false } = {}) {
    const classes = new Set(open ? ["is-open"] : []);
    const box = makeBox({ dataset: { lid } }, width);
    const row = {
      nodeType: 1,
      dataset: { lid, thinkRow: "1", ltext: text },
      isConnected: connected,
      offsetParent,
      parentElement: container,
      classList: {
        add: (c) => { events.push(`write:class:${lid}`); classes.add(c); },
        contains: (c) => classes.has(c),
        toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      },
      setAttribute: (k, v) => { events.push(`write:attr:${lid}:${k}`); row[k] = String(v); },
      querySelector: (sel) => (sel === ":scope > .think-text" ? box : null),
      closest: (sel) => (sel === "pre.job-out, .sub-console" ? container : null),
      matches: (sel) => sel === ".jl-think[data-think-row]",
      _box: box,
    };
    return row;
  }

  let rows = [];
  const container = {
    isConnected: true,
    querySelectorAll: (sel) => (sel === ".jl-think[data-think-row]" ? rows : []),
  };
  const rootEl = { style: makeStyle({ "--term-size": "11.5px" }) };
  const probe = {
    isConnected: true,
    _sig: "",
    _w: 0,
    style: makeStyle({}),
    set textContent(v) { this._t = v; },
    getBoundingClientRect: () => ({ height: 40 }),
  };
  const document = {
    nodeType: 9,
    hidden: false,
    documentElement: rootEl,
    body: { appendChild: () => {} },
    createElement: () => ({ className: "", setAttribute() {}, appendChild() {} }),
    querySelectorAll: (sel) => (sel === ".jl-think[data-think-row]" ? rows : []),
  };
  const ctx = {
    document,
    MutationObserver: FakeMutationObserver,
    ResizeObserver: FakeResizeObserver,
    WeakSet,
    Set,
    Map,
    Object,
    String,
    Number,
    Boolean,
    Array,
    requestAnimationFrame: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    setTimeout: () => 1,
    setInterval: () => 1,
    getComputedStyle: (el) => {
      computedStyleCalls += 1;
      events.push(`read:style:${el === r1._box ? "1" : el === r2._box ? "2" : "x"}`);
      return el._cs;
    },
    linkifyText: (s) => s,
    thinkingAuto: () => false,
    esc: (s) => String(s),
    liveSuffix: () => "",
  };
  vm.createContext(ctx);
  const thinkRegion = sliceBetween(streamSrc, "const thinkOpenRows", "// ---- end a thought's first section");
  vm.runInContext(thinkRegion, ctx);
  // Seed probe so thinkProbe doesn't replace it with a stub div
  vm.runInContext("thinkMeasureBox = null;", ctx);
  ctx.document.createElement = (tag) => {
    if (tag === "span") return probe;
    return { className: "", setAttribute() {}, appendChild() {} };
  };

  const r1 = makeRow("think:1", "First paragraph.\n\nSecond paragraph.");
  const r2 = makeRow("think:2", "Another first.\n\nAnother second.");
  const hiddenZeroW = makeRow("think:3", "Hidden zero width.", { width: 0 });
  const hiddenNullParent = makeRow("think:4", "Hidden display none.", { width: 300, offsetParent: null });
  rows = [r1, r2, hiddenZeroW, hiddenNullParent];

  // First sweep: reads for r1 & r2 must ALL occur before writes for r1 & r2; hidden rows skipped completely.
  ctx.sweepThinkLids();
  const firstWriteIdx = events.findIndex((e) => e.startsWith("write:"));
  const lastReadIdx = events.findLastIndex((e) => e.startsWith("read:"));
  assert.ok(firstWriteIdx > 0 && lastReadIdx >= 0, "performed both reads and writes");
  assert.ok(lastReadIdx < firstWriteIdx, `reads finished before writes (${JSON.stringify(events)})`);
  assert.equal(computedStyleCalls, 2, "one getComputedStyle per visible folded row (not two)");
  assert.equal(hiddenZeroW._box.innerHTML, "", "zero-width row skipped during sweep");
  assert.equal(hiddenNullParent._box.innerHTML, "", "offsetParent===null row skipped during sweep");
  assert.equal(r1._box.innerHTML, 'First paragraph.<span class="think-more">....</span>');

  // Second sweep with nothing changed: zero getComputedStyle, zero writes.
  events.length = 0;
  computedStyleCalls = 0;
  ctx.sweepThinkLids();
  assert.equal(computedStyleCalls, 0, "unchanged rows do not re-call getComputedStyle");
  assert.equal(events.filter((e) => e.startsWith("write:")).length, 0, "unchanged rows do not write DOM");

  // Zoom variable change invalidates folded rows on the next sweep.
  rootEl.style.setProperty("--term-size", "14px");
  events.length = 0;
  computedStyleCalls = 0;
  ctx.sweepThinkLids();
  assert.equal(computedStyleCalls, 2, "zoom change triggers re-measure");

  // ResizeObserver marks rows dirty and schedules a single rAF flush.
  assert.ok(typeof resizeCb === "function", "ResizeObserver attached");
  events.length = 0;
  computedStyleCalls = 0;
  resizeCb([{ target: container }]);
  assert.equal(rafQueue.length, 1, "one rAF scheduled for resize");
  rafQueue.shift()();
  assert.equal(computedStyleCalls, 2, "rAF flush re-measured dirty rows");
});

test("toolResultsEqual compares tool result arrays without JSON.stringify for standard rows", () => {
  const fnSrc = sliceBetween(streamSrc, "function toolResultsEqual(", "// Ask the panel server for this turn's stored results");
  const stringifyCalls = [];
  const ctx = {
    JSON: {
      stringify: (v) => {
        stringifyCalls.push(v);
        return JSON.stringify(v);
      },
    },
    Array,
    Object,
  };
  vm.createContext(ctx);
  vm.runInContext(fnSrc, ctx);

  const a = [{ id: 1, at: 1000, text: "hello", truncated: false }];
  const b = [{ id: 1, at: 1000, text: "hello", truncated: false }];
  const c = [{ id: 1, at: 1000, text: "hello!", truncated: false }];
  const d = [{ id: 1, at: 1000, text: "hello", truncated: false, extra: { n: 2 } }];
  const e = [{ id: 1, at: 1000, text: "hello", truncated: false, extra: { n: 2 } }];

  assert.equal(ctx.toolResultsEqual(a, b), true);
  assert.equal(ctx.toolResultsEqual(a, c), false);
  assert.equal(ctx.toolResultsEqual(a, null), false);
  assert.equal(ctx.toolResultsEqual(a, []), false);
  assert.equal(stringifyCalls.length, 0, "standard {id,at,text,truncated} comparison never calls JSON.stringify");
  assert.equal(ctx.toolResultsEqual(d, e), true);
  assert.equal(ctx.toolResultsEqual(a, d), false);
});

test("pruneJobLineVersions evicts stale keys and bounds settled unbuffered entries", () => {
  const fnSrc = sliceBetween(rowsSrc, "const MAX_JOB_LINE_VERSIONS =", "// A store read changes ROWS");
  const state = {
    jobs: new Map([["live-1", { id: "live-1", status: "running" }]]),
    jobLines: new Map([["buf-1", []]]),
    jobLineVersion: new Map([
      ["stale-1", 3],
      ["stale-2", 7],
      ["live-1", 2],
      ["buf-1", 4],
    ]),
  };
  const ctx = {
    state,
    turnLive: (j) => j?.status === "running",
  };
  vm.createContext(ctx);
  vm.runInContext(fnSrc, ctx);

  const dropped = ctx.pruneJobLineVersions();
  assert.equal(dropped, 2);
  assert.equal(state.jobLineVersion.has("stale-1"), false);
  assert.equal(state.jobLineVersion.has("stale-2"), false);
  assert.equal(state.jobLineVersion.has("live-1"), true);
  assert.equal(state.jobLineVersion.has("buf-1"), true);

  // Add 510 settled unbuffered jobs; cap trims back down to MAX_JOB_LINE_VERSIONS (500).
  for (let i = 0; i < 510; i += 1) {
    const id = `done-${i}`;
    state.jobs.set(id, { id, status: "done" });
    state.jobLineVersion.set(id, 1);
  }
  ctx.pruneJobLineVersions();
  assert.equal(state.jobLineVersion.size, 500);
  assert.equal(state.jobLineVersion.has("live-1"), true, "live turn preserved");
  assert.equal(state.jobLineVersion.has("buf-1"), true, "buffered turn preserved");
});

test("projectEventIsNew avoids JSON.stringify and preserves nested/undefined semantics", () => {
  const fnSrc = sliceBetween(sseSrc, "function projectValueEqual(", "// The full snapshot is a few MB of JSON.");
  let stringifyCalls = 0;
  const ctx = {
    JSON: { stringify: () => { stringifyCalls += 1; return ""; } },
    Array,
    Object,
  };
  vm.createContext(ctx);
  vm.runInContext(fnSrc, ctx);

  assert.equal(ctx.projectEventIsNew({ name: "p", a: { x: 1, y: [2, 3] } }, { name: "p", a: { y: [2, 3], x: 1 } }), false);
  assert.equal(ctx.projectEventIsNew({ name: "p", a: { x: 1, y: [2, 3] } }, { name: "p", a: { x: 1, y: [3, 2] } }), true);
  assert.equal(ctx.projectEventIsNew({ name: "p", a: { x: 1, u: undefined } }, { name: "p", a: { x: 1 } }), false);
  assert.equal(stringifyCalls, 0, "projectEventIsNew never calls JSON.stringify");
});

test("rowDetailEqual avoids JSON.stringify and matches rowDetailSig semantics", () => {
  const fnSrc = sliceBetween(orderSrc, "const DETAIL_VOLATILE = new Set([", "function queueRow(");
  let stringifyCalls = 0;
  const realStringify = JSON.stringify;
  const ctx = {
    JSON: {
      stringify: (v) => {
        stringifyCalls += 1;
        return realStringify(v);
      },
    },
    Set,
    Array,
    Object,
    Number,
    String,
  };
  vm.createContext(ctx);
  vm.runInContext(fnSrc, ctx);

  const r1 = { project: "p", path: "w1", branch: "main", ahead: 1, meta: { a: 1, b: [true, 2] }, ageMs: 100 };
  const r2 = { project: "p", path: "w1", branch: "main", ahead: 1, meta: { b: [true, 2], a: 1 }, ageMs: 9999, scannedAt: "later" };
  const r3 = { project: "p", path: "w1", branch: "main", ahead: 2, meta: { a: 1, b: [true, 2] }, ageMs: 100 };

  assert.equal(ctx.rowDetailEqual(r1, r2), true, "volatile fields and key order ignored");
  assert.equal(ctx.rowDetailEqual(r1, r3), false, "non-volatile change detected");
  assert.equal(stringifyCalls, 0, "rowDetailEqual never calls JSON.stringify");

  assert.equal(ctx.rowDetailSig(r1), ctx.rowDetailSig(r2));
  assert.notEqual(ctx.rowDetailSig(r1), ctx.rowDetailSig(r3));
  assert.equal(ctx.stableStringify({ b: [1, true, null, "x"], a: 2.5 }), '{"a":2.5,"b":[1,true,null,"x"]}');
});
