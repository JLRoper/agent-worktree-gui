// ONE READ PASS PER REPAINT (queue row 1425).
//
// The defect this file sits under: fitTarget reads the room a table has and applyStickOffset reads where its header
// pins, and both ran per table in the middle of that table's writes. After the board's sections are replaced the first
// read flushes the whole layout, and every table after it flushes again because the table before it wrote its widths:
// measured 337.9 + 346.5 ms of reads on one 691 row board with 132 projects open, 2.6 ms a table each.
//
// The decision is the ORDER, so that is what is pinned here, over stubbed tables and one shared log: inside a pass
// every layout read there is comes before the first write there is, and the top bar is read once for the board rather
// than once a table. A single fit keeps the same two halves, so a caller outside a pass still reads and writes its
// own table.
//
// The geometry itself is proved in a browser (tools/measure-fit-pass.mjs: the drawn set at seven steps an arm, holes
// 0); this file proves the shape, which a browser cannot see.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const lf = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const columns = lf("../public/board/columns.js");

// ---- one stubbed table, with every read and every write put in ONE log -----------------------------------------
function bag(log, name) {
  const vars = new Map();
  return {
    getPropertyValue: (k) => vars.get(k) || "",
    setProperty: (k, v) => {
      vars.set(k, v);
      log.push({ kind: "write", what: `${name}:${k}` });
    },
    removeProperty: (k) => vars.delete(k),
    minWidth: "",
  };
}

// `width` is the room the card gives the chart: narrower than the columns' floors (77) is the card's own sideways
// scroller - the header pins at 0 there and the table's place in the page is not asked - and wider is the page case.
function tableStub(log, id, { width = 400 } = {}) {
  const th = {
    style: bag(log, `${id}:th`),
    querySelector: () => null,
    appendChild: () => {},
    getBoundingClientRect: () => ({ width: 120 }),
  };
  const tbody = { rows: [] };
  const sec = {
    dataset: { project: null },
    style: bag(log, `${id}:sec`),
    querySelectorAll: () => [
      {
        getBoundingClientRect: () => {
          log.push({ kind: "read", what: `${id}:head` });
          return { height: 81 };
        },
      },
    ],
    querySelector: () => null,
  };
  const wrapper = {
    style: bag(log, `${id}:wrap`),
    classList: { contains: () => true, toggle: () => log.push({ kind: "write", what: `${id}:is-scroll` }) },
  };
  Object.defineProperty(wrapper, "clientWidth", {
    get() {
      log.push({ kind: "read", what: `${id}:wrap` });
      return width;
    },
  });
  const table = {
    isConnected: true,
    style: bag(log, `${id}:table`),
    tHead: { rows: [{ cells: [th] }] },
    tBodies: [tbody],
    parentElement: wrapper,
    // No parentNode: a plan that would have to measure the cells takes its early answer instead, so the log holds the
    // FIT's reads only - a plan measurement is row 1398's cost, not this row's.
    closest: () => sec,
    getBoundingClientRect: () => {
      log.push({ kind: "read", what: `${id}:table-rect` });
      return { top: 640 };
    },
  };
  wrapper.parentElement = { parentElement: null };
  return { table, sec, wrapper, th, tbody };
}

function context(log) {
  const root = { style: bag(log, "root") };
  const bar = {
    isConnected: true,
    getBoundingClientRect: () => {
      log.push({ kind: "read", what: "bar" });
      return { height: 88 };
    },
  };
  const sandbox = {
    Math,
    Number,
    Set,
    JSON,
    WeakSet,
    parseFloat,
    document: {
      documentElement: root,
      querySelector: (sel) => (sel === ".topbar" ? bar : null),
      createElement: () => ({ style: {}, dataset: {}, setAttribute() {}, addEventListener() {}, appendChild() {} }),
    },
    window: { scrollY: 0, scrollTo() {} },
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: (fn) => fn(),
    getComputedStyle: () => ({ overflowX: "visible", overflowY: "visible", borderTopWidth: "0px" }),
    CHART_COLUMNS: [{ id: "name", give: 1 }],
    COL_MIN: [77],
    COL_GIVE: [1],
    WT_COLS: 1,
    shownColumns: () => [0],
    $: () => null,
    // The two write seams live in public/settings.js on the page; here they are the log's proof that one happened.
    applyFitMode: () => log.push({ kind: "write", what: "mode" }),
    applyColumnWidths: () => log.push({ kind: "write", what: "widths" }),
  };
  vm.createContext(sandbox);
  vm.runInContext(columns, sandbox);
  return sandbox;
}

const reads = (log) => log.filter((e) => e.kind === "read").map((e) => e.what);
const writes = (log) => log.filter((e) => e.kind === "write").map((e) => e.what);

test("a pass reads every table's boxes before it writes any of them", () => {
  const log = [];
  const sandbox = context(log);
  const a = tableStub(log, "a");
  const b = tableStub(log, "b");
  const pass = sandbox.beginFitPass();
  sandbox.fitColumns(a.table);
  sandbox.fitColumns(b.table);
  // Nothing is written while the pass is collecting: the repaint's own writes are what would dirty the layout.
  assert.deepEqual(writes(log), [], "a collected fit writes nothing");
  sandbox.endFitPass(pass);
  const firstWrite = log.findIndex((e) => e.kind === "write");
  const lastRead = log.reduce((at, e, i) => (e.kind === "read" ? i : at), -1);
  assert.ok(firstWrite > 0, `the pass wrote the tables it collected: ${JSON.stringify(writes(log))}`);
  assert.ok(lastRead < firstWrite, `every read precedes every write (last read ${lastRead}, first write ${firstWrite})`);
});

test("each table's box and head are read, and the top bar once for the board", () => {
  const log = [];
  const sandbox = context(log);
  const a = tableStub(log, "a");
  const b = tableStub(log, "b");
  const pass = sandbox.beginFitPass();
  sandbox.fitColumns(a.table);
  sandbox.fitColumns(b.table);
  sandbox.endFitPass(pass);
  assert.deepEqual(reads(log), ["a:wrap", "a:head", "bar", "a:table-rect", "b:wrap", "b:head", "b:table-rect"], "two boxes, two heads, one top bar");
  assert.equal(writes(log).filter((w) => w === "mode").length, 2, "both tables were fitted");
});

test("the top bar is one read for the whole board, not one a table", () => {
  const log = [];
  const sandbox = context(log);
  const pass = sandbox.beginFitPass();
  for (let n = 0; n < 4; n += 1) sandbox.fitColumns(tableStub(log, `t${n}`).table);
  sandbox.endFitPass(pass);
  assert.equal(reads(log).filter((w) => w === "bar").length, 1, "one read of the top bar for the pass");
});

test("a fit outside a pass still reads and writes its own table", () => {
  const log = [];
  const sandbox = context(log);
  sandbox.fitColumns(tableStub(log, "a").table);
  assert.deepEqual(reads(log), ["a:wrap", "a:head", "bar", "a:table-rect"], "its own box, its own head, the bar, its own place");
  assert.ok(writes(log).length > 0, "and the fit is written");
});

test("a nested caller joins the pass that is open instead of closing it", () => {
  const log = [];
  const sandbox = context(log);
  const a = tableStub(log, "a");
  const b = tableStub(log, "b");
  const outer = sandbox.beginFitPass();
  assert.equal(sandbox.beginFitPass(), null, "the second ask is told a pass is already open");
  sandbox.fitColumns(a.table);
  sandbox.endFitPass(null); // a nested caller's own (null) pass must not close the outer one
  assert.deepEqual(writes(log), [], "the pass is still collecting");
  sandbox.fitColumns(b.table);
  sandbox.endFitPass(outer);
  assert.equal(writes(log).filter((w) => w === "mode").length, 2, "both tables were fitted by the one pass");
});
