// THE BOOT DOES NOT WAIT ON /api/config (queue row 1353).
//
// The measured audit (row 1341, plan item 5) found the boot's long pole was ONE awaited GET /api/config, 655 ms,
// with connect() behind it, while the board frame connect() is handed carries the same settings and the same
// scanRoots (server.js settingsOut() and boardSnapshot(), applied in public/settings.js applySnapshotPanes). These
// tests pin the ORDER and the VALUES, because a boot that is faster because a value went missing is not the change:
//
//   * THE STREAM GOES FIRST. connect() is reached while the config read is still in flight, so the board frame can
//     paint without waiting for it. Before this row connect() was never called until the read answered, so the first
//     test here is the red one.
//   * NOTHING GOES MISSING. A boot that got no frame keeps the whole answer, which is what a page whose stream never
//     opens paints from; a boot whose frame painted the settings keeps the FRAME's values (the newer word) and takes
//     only the field a frame has no counterpart for - scanRootsDetail, the per-folder existence the Settings tab
//     draws as "exists" / "missing".
//   * THE FRAME'S OWN HALF. applySnapshotPanes marks the settings as spoken for and repaints what the boot used to
//     paint from the route: #config-line, and the General tab's two cadence spans via paintScanCadence.
//
// The page is read as text and the code is RUN: the subject is the order two collaborators resolve in, which no
// source-shape assertion can pin. The boot block and the pane body are evaluated in a `with` scope of recording
// stubs - `has` answers false for the language's own globals (Array, Promise, Date, queueMicrotask) so they are
// found where they live, and true for every page name, so an unknown collaborator is a recorded no-op instead of a
// ReferenceError. That keeps this file about the order rather than about the boot's list of names.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const ROOT = new URL("../", import.meta.url);
const page = (rel) => readFileSync(new URL(rel, ROOT), "utf8").replace(/\r\n/g, "\n");
const APP = page("public/app.js");
const SETTINGS_JS = page("public/settings.js");

// What BOTH routes carry: settingsOut() (the record the frame's `settings` is built from) plus scanRootsOut()'s own
// keys. The two numbers are the General tab's cadence sentence, the two roots keys are the folders list, and
// scanRootsDetail is the one field only the config route answers with.
const RECORD = {
  version: "9.9.9",
  host: "127.0.0.1",
  worktreeSeconds: 45,
  slowSeconds: 180,
  scanMode: "all",
  scanRoots: ["/roots/one"],
  scanRootsConfigured: ["/roots/one"],
  scanRootsFallback: false,
  scanRootsFallbackPath: "/panel/own",
  scanRootsDetail: [{ path: "/roots/one", exists: true }],
};
// A frame's settings: the same record as another moment's read, moved in the two fields a settings save touches. A
// value that differs is what makes "the frame's word wins" observable.
const FRAME = { ...RECORD, worktreeSeconds: 60, slowSeconds: 240, version: "9.9.9" };

const LANGUAGE = new Set([
  "Array", "Date", "JSON", "Map", "Math", "Number", "Object", "Promise", "Set", "String", "Symbol",
  "clearTimeout", "console", "fetch", "queueMicrotask", "setTimeout",
]);

// One function, cut from the page it lives in: a column-0 `}` ends a top-level declaration (the body's own braces are
// indented), so the slice is the whole function and nothing after it.
function grab(src, name, where) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${where} still carries ${name}()`);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function in ${where}`);
  return src.slice(start, end + 3);
}

// The boot block: the async IIFE, from its opening line to the `})();` that closes it.
function bootSource() {
  const start = APP.indexOf("(async function boot() {");
  assert.ok(start >= 0, "public/app.js still carries the boot block");
  const end = APP.indexOf("\n})();", start);
  assert.ok(end > start, "the boot block ends at its own })();");
  return APP.slice(start, end + 5);
}

// `declared` is the names the slice itself defines: those must resolve to the REAL function the slice declares, or
// the boot would call the stub named after itself. Everything else is a stub, and an unknown name is a recorded
// no-op, so a boot that gains a collaborator is not a failing test.
function scope(target, record, declared = new Set()) {
  return new Proxy(target, {
    has: (_t, key) => !LANGUAGE.has(String(key)) && !declared.has(String(key)),
    get: (t, key) => {
      if (!(key in t)) t[key] = (...args) => record(String(key), args);
      return t[key];
    },
    set: (t, key, value) => {
      t[key] = value;
      return true;
    },
  });
}

// THE BOOT, RUN. The config answer is held open by a gate the test releases, because whether connect() is reached
// while that gate is shut IS the subject.
function runBoot({ connectSettles = true } = {}) {
  const order = [];
  let release = null;
  const gate = new Promise((r) => {
    release = r;
  });
  const state = { settings: {}, scanRoots: [], scanRootsDetail: new Map(), settingsFromFrame: false };
  const target = {
    state,
    wtLooks: { applySettings: () => order.push("looks") },
    apiFetch: (url) => {
      order.push(`fetch ${url}`);
      if (url === "/api/config") return gate;
      return Promise.resolve({ json: async () => ({}) });
    },
    connect: () => {
      order.push("connect");
      return Promise.resolve(connectSettles);
    },
    applyScanRootsAnswer: () => order.push("scanRootsAnswer"),
    paintConfigLine: () => order.push("paintConfigLine"),
    paintScanCadence: () => order.push("paintScanCadence"),
    paintGeneralSettings: () => order.push("paintGeneralSettings"),
  };
  // The boot's own reader travels with the boot block: it is the thing that decides what the late answer may paint,
  // and stubbing it by name would let this file pass while the page's own reader did nothing.
  const read = grab(APP, "applyBootConfig", "public/app.js");
  const run = new Function("__scope", `with (__scope) { ${read} return ${bootSource()} }`);
  const answered = { json: async () => RECORD };
  const declared = new Set(["applyBootConfig"]);
  return { order, state, release: () => release(answered), done: run(scope(target, (name) => order.push(name), declared)) };
}

test("the boot connects to the stream before the config answer lands", async () => {
  const run = runBoot();
  try {
    // Two turns of the timer queue: enough for every await the boot can reach while the config read is in flight.
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(
      run.order.includes("connect"),
      `the boot never reached connect() while GET /api/config was in flight, so the board frame still waits on it; order: ${run.order.join(" -> ")}`,
    );
    assert.ok(
      !run.order.includes("scanRootsAnswer"),
      `nothing could have been applied from a config answer that had not landed; order: ${run.order.join(" -> ")}`,
    );
  } finally {
    run.release();
    await run.done;
  }
});

test("a boot that got no frame keeps the whole config answer", async () => {
  // connect() answers false: no snapshot arrived inside its own wait, which is the page whose stream never opens.
  const run = runBoot({ connectSettles: false });
  run.release();
  await run.done;
  assert.equal(run.state.settings, RECORD, "the answer the route gave is the settings the page holds");
  assert.deepEqual(run.state.scanRoots, RECORD.scanRoots, "and its scanRoots, which a frame would otherwise carry");
  assert.ok(run.order.includes("looks"), "the panel's four looks are painted from that answer");
  assert.ok(run.order.includes("scanRootsAnswer"), "the folders list's own half of the answer is applied");
  assert.ok(run.order.includes("paintConfigLine"), "the header's sentence is painted from it");
  assert.ok(run.order.includes("paintScanCadence"), "and the General tab's two cadences");
  assert.ok(run.order.includes("paintGeneralSettings"), "the General tab itself, as before");
});

test("a frame that already painted the settings keeps them, and only the detail is taken from the answer", async () => {
  const run = runBoot();
  // What applySnapshotPanes has done by the time a frame has landed: the settings are the frame's, and the boot's
  // own read is the older word. The test below proves that is the flag the pane body really sets.
  run.state.settings = FRAME;
  run.state.settingsFromFrame = true;
  run.release();
  await run.done;
  assert.equal(run.state.settings, FRAME, "a config answer that lands after the first frame does not put older numbers back");
  assert.equal(run.state.settings.worktreeSeconds, 60, "the frame's own number is the one the page keeps");
  assert.ok(run.order.includes("scanRootsAnswer"), "the per-folder existence a frame cannot carry is still applied");
  assert.ok(!run.order.includes("paintScanCadence"), "the frame already painted the cadence, so the late answer repaints nothing");
});

test("the frame speaks for the settings and paints the two things the boot used to paint", () => {
  const panes = grab(SETTINGS_JS, "applySnapshotPanes", "public/settings.js");
  const order = [];
  const state = { settings: null, scanRoots: [], scanRootsDetail: new Map(), approvals: new Map() };
  const els = new Map();
  const element = () => ({ textContent: "", dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
  const target = {
    state,
    $: (id) => {
      if (!els.has(id)) els.set(id, element());
      return els.get(id);
    },
    paintConfigLine: () => order.push("paintConfigLine"),
    paintScanCadence: () => order.push("paintScanCadence"),
    paintGeneralSettings: () => order.push("paintGeneralSettings"),
  };
  const run = new Function(
    "__scope",
    "data",
    `with (__scope) { ${panes} return applySnapshotPanes(data); }`,
  );
  // `data` is the sliced function's own parameter: it must resolve to the argument, not to a stub.
  run(scope(target, (name) => order.push(name), new Set(["applySnapshotPanes", "data"])), {
    settings: FRAME,
    scanRoots: FRAME.scanRoots,
  });
  assert.equal(state.settings, FRAME, "the frame's settings are the page's settings");
  assert.equal(state.settingsFromFrame, true, "the frame is what the boot's own read must not overwrite");
  assert.deepEqual(state.scanRoots, FRAME.scanRoots, "and the frame's scanRoots are the page's");
  assert.ok(order.includes("paintConfigLine"), "the header's sentence is painted from the frame, not only from the route");
  assert.ok(order.includes("paintScanCadence"), "and the General tab's two cadence spans with it");
});

test("paintScanCadence writes both numbers from the settings the page holds", () => {
  const src = grab(APP, "paintScanCadence", "public/app.js");
  const els = new Map();
  const element = () => ({ textContent: null });
  const target = {
    state: { settings: { worktreeSeconds: 45, slowSeconds: 180 } },
    $: (id) => {
      if (!els.has(id)) els.set(id, element());
      return els.get(id);
    },
  };
  new Function("__scope", `with (__scope) { ${src} paintScanCadence(); }`)(scope(target, () => {}));
  assert.equal(els.get("f-worktree").textContent, "45", "the cheap-fields cadence the General tab states");
  assert.equal(els.get("f-slow").textContent, "180", "and the verdict/PR one beside it");
});
