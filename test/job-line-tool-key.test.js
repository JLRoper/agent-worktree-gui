// A TOOL LINE IS DRAWN ONCE, AND THE KEY IT IS DRAWN UNDER IS COMPUTED BEFORE IT IS READ.
//
// The live console crash: every tool line threw `Cannot access 'key' before initialization`. Inside the `isTool`
// branch of drawJobLine (public/board/job-line.js) the replay check called `drawnRowForKey(out, line, key)` while
// `const key = openGroup ? openGroup.dataset.tgrp : ...` was declared LOWER in the same block. A `const` shadows for
// the whole block, so the read was in its temporal dead zone and the branch threw before it drew anything - the board
// logged it every 10 s at job-line.js:833 on bundle 0c79422e30df. The read is at 833 and the declaration at 842 in
// the tree this test was written against; both numbers drift, the ORDER is the rule.
//
// The key is not decoration: a burst's group id IS the row's identity on the replay check, so the two must be the
// SAME value, computed once. Hoisting the expression is the fix; computing it twice (or computing it after the read)
// is the defect this file holds down.
//
// What is driven here is the shipped drawJobLine, read out of public/board/job-line.js between its own lines, over a
// console model with the one rule the append path reads off a node: the classes it carries, its attributes, and its
// children. The console's own key helpers are the real ones (public/board/console-stream.js, sliced by their
// markers the way test/console-stream-idempotent.test.js slices them), and `data-lid` is indexed the way the
// console's own index holds it (public/board/console-rows.js lidRows) - for a real tool line that index is the arm
// that answers a replay, and the key is the second one. The point of this file is that NEITHER is reached by a throw.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");

const lineSrc = read("public/board/job-line.js");
const streamSrc = read("public/board/console-stream.js");

function sliceOf(src, a, b) {
  const i = src.indexOf(a);
  const j = src.indexOf(b, i + a.length);
  assert.ok(i >= 0 && j > i, `markers found: ${a} .. ${b}`);
  return src.slice(i, j);
}

// ---- the console's own key helpers, as the page runs them -------------------------------------------------
const keyed = sliceOf(streamSrc, "// ---- a turn's stream, keyed", "// ---- end a turn's stream, keyed");
const keyHelpers = new Function(
  "lidRows",
  `${keyed}\nreturn { consoleRowKey, drawnRowForKey };`,
)(function lidRows(out, lid) {
  // The console's index, modelled: the rows that carry this id and are still inside the console.
  return (out.rows || []).filter((r) => String(r.dataset.lid) === String(lid) && inside(out, r));
});
const { consoleRowKey, drawnRowForKey } = keyHelpers;

// ---- a console, as the append path sees it ---------------------------------------------------------------
// `document.createElement` + `innerHTML` is how the append path builds a group, so the model parses the markup it is
// handed: divs, `class`, and `data-*` attributes. That is the whole of what the branch reads back (a group's
// `data-tgrp`, `data-filter`, `data-gflat`, `data-gofs`, its `.tgrp-body`, and the ids of the rows inside it).
function makeNode(tag = "div") {
  const el = {
    tag,
    children: [],
    parent: null,
    rows: null,
    _classes: new Set(),
    _text: "",
    dataset: {},
    _burst: null,
  };
  el.classList = {
    add: (...c) => c.forEach((x) => el._classes.add(x)),
    remove: (...c) => c.forEach((x) => el._classes.delete(x)),
    contains: (c) => el._classes.has(c),
  };
  Object.defineProperty(el, "className", {
    get: () => [...el._classes].join(" "),
    set: (v) => {
      el._classes = new Set(String(v || "").split(/\s+/).filter(Boolean));
    },
  });
  Object.defineProperty(el, "lastElementChild", { get: () => el.children.at(-1) || null });
  Object.defineProperty(el, "firstElementChild", { get: () => el.children[0] || null });
  Object.defineProperty(el, "textContent", {
    get: () => el._text + el.children.map((c) => c.textContent).join(""),
  });
  el.appendChild = (child) => {
    child.parent = el;
    el.children.push(child);
    return child;
  };
  el.replaceWith = (fresh) => {
    const at = el.parent ? el.parent.children.indexOf(el) : -1;
    if (at < 0) return;
    fresh.parent = el.parent;
    el.parent.children[at] = fresh;
    el.parent = null;
  };
  el.querySelectorAll = (sel) => {
    const want = /^\[data-lkey="(.*)"\]$/.exec(sel);
    if (want) return all(el).filter((n) => n.dataset && n.dataset.lkey === want[1]);
    if (sel === "[data-lid]") return all(el).filter((n) => n.dataset && n.dataset.lid != null && n.dataset.lid !== "");
    return [];
  };
  el.querySelector = (sel) => el.querySelectorAll(sel.replace(/^\./, "[data-class]"))[0] || byClass(el, sel);
  Object.defineProperty(el, "innerHTML", {
    set: (html) => {
      el.children = [];
      parse(el, String(html));
    },
    get: () => el.children.map((c) => c.outer).join(""),
  });
  return el;
}

// Every descendant of a node (the node itself is not one of its own descendants).
function all(el) {
  const out = [];
  const walk = (n) => {
    for (const c of n.children) {
      out.push(c);
      walk(c);
    }
  };
  walk(el);
  return out;
}
const byClass = (el, sel) => all(el).find((n) => n.classList.contains(String(sel).replace(/^\./, ""))) || null;

function inside(out, el) {
  let n = el;
  while (n) {
    if (n === out) return true;
    n = n.parent;
  }
  return false;
}

const unattr = (s) => String(s).replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const ATTR = /([a-z0-9:-]+)="([^"]*)"/gi;
function parse(parent, html) {
  const stack = [parent];
  const re = /<(\/?)([a-z0-9-]+)((?:\s+[a-z0-9:-]+="[^"]*")*)\s*>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (m[1]) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const child = makeNode(m[2]);
    for (const a of m[3].matchAll(ATTR)) {
      const name = a[1].toLowerCase();
      if (name === "class") child.className = unattr(a[2]);
      else if (name.startsWith("data-")) child.dataset[name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = unattr(a[2]);
    }
    stack.at(-1).appendChild(child);
    stack.push(child);
  }
}

// ---- the shipped drawJobLine, over that console ---------------------------------------------------------------
// Read out of the script, one function: the region is the whole of drawJobLine (it is the file's last function).
const drawSrc = lineSrc.slice(lineSrc.indexOf("// One line into every pane showing this turn."));
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A group wrapper with the attributes the append path reads, and its rows inside a .tgrp-body - the shape
// public/board/console-tools.js writes. The renderer itself is not what this file is about: what it must not lose
// is that a call row carries its `data-lid` (the index's arm) and the wrapper carries the group's key.
const toolGroupHtml = (lines, key, filter = "", openBody = false, anchor = "", gofs = null, opts = {}) => {
  const flat = Boolean(opts && opts.flat);
  const rows = lines.map((l) => `<div class="jl jl-${esc(l.kind)}" data-lid="${esc(l.lid ?? "")}" data-ltext="${esc(l.text)}" data-lkind="${esc(l.kind)}"></div>`).join("");
  return (
    `<div class="tgrp${flat ? " tgrp-flat" : ""}" data-tgrp="${esc(key)}" data-gat="${esc(anchor)}"` +
    `${filter ? ` data-filter="${esc(filter)}"` : ""}${gofs ? ` data-gofs="${esc(JSON.stringify(gofs))}"` : ""}` +
    `${flat ? ' data-gflat="1"' : ""}>` +
    `<div class="tgrp-body"${openBody ? "" : " hidden"}>${rows}</div></div>`
  );
};

function world() {
  const out = makeNode("pre");
  out.dataset.out = "turn-1";
  out.rows = []; // the console's own index of rows carrying an id (public/board/console-rows.js)
  const state = { jobs: new Map(), jobLines: new Map(), thinkCache: new Map(), jobLineVersion: new Map() };
  const document = { createElement: (tag) => makeNode(tag) };
  const indexSubtree = (target, el) => {
    if (!target || !el) return;
    for (const row of [el, ...all(el)]) {
      if (row.dataset && row.dataset.lid != null && row.dataset.lid !== "") target.rows.push(row);
    }
  };
  const unindexSubtree = (target, el) => {
    if (!target || !el) return;
    const gone = new Set([el, ...all(el)]);
    target.rows = target.rows.filter((r) => !gone.has(r));
  };
  const drawJobLine = new Function(
    ...[
      "state",
      "document",
      "isBookkeeping",
      "consoleMdIsProse",
      "consoleMdPhysicalLines",
      "placedNodes",
      "wireConsole",
      "typedText",
      "consoleRowKey",
      "consolePinned",
      "endGatewayWait",
      "drawnRowForKey",
      "thinkRowHtml",
      "patchThinkRow",
      "fitThinkRow",
      "indexSubtree",
      "unindexSubtree",
      "groupLines",
      "paceResultLine",
      "storeOffsetsBefore",
      "toolGroupsOn",
      "toolGroupHtml",
      "rememberToolGroup",
      "paintRawConsole",
      "drawRowText",
      "appendProseLine",
      "waitLineHtml",
      "grew",
      "stickSoon",
      "refreshJobPreview",
    ],
    `${drawSrc}\nreturn drawJobLine;`,
  )(
    state,
    document,
    (l) => l.kind === "bookkeeping",
    (kind) => kind === "text",
    (lines) => lines,
    () => [out],
    (el) => el,
    (line) => line.text,
    consoleRowKey,
    () => false,
    () => {},
    drawnRowForKey,
    (line) => `<div class="jl jl-think think-row" data-lid="${esc(line.lid ?? "")}" data-lkind="think"></div>`,
    () => {},
    () => {},
    indexSubtree,
    unindexSubtree,
    (grp) => grp._burst || [],
    () => {},
    () => null, // the store's per-tool offsets: nothing to carry on a fresh group
    () => true, // Settings > Count tool calls: the tallied shape, which is what ships
    toolGroupHtml,
    () => {},
    () => {},
    (el, text) => {
      el._text = String(text ?? "");
    },
    (target, line, _streaming, shown, key) => {
      const div = makeNode("div");
      div.className = `jl jl-${line.kind}`;
      if (key) div.dataset.lkey = key;
      div._text = String(shown ?? "");
      target.appendChild(div);
      return div;
    },
    (line) => esc(line.text),
    (target) => {
      target._grow = (Number(target._grow) || 0) + 1;
    },
    () => {},
    () => {},
  );
  return {
    out,
    state,
    draw: (line) => drawJobLine({ id: "turn-1", line }),
    groups: () => out.children.filter((c) => c.classList.contains("tgrp")),
    rowsFor: (lid) => all(out).filter((n) => String(n.dataset.lid) === String(lid)),
  };
}

// Lines as lib/jobs.js stamps them: every one carries a monotonic `lid` and the clock it was written at.
const call = (lid, text = "💻 terminal · npm run test:changed") => ({ kind: "tool", text, lid, at: 1_790_000_000_000 + lid });
const result = (lid, tool = "terminal") => ({ kind: "tool-out", text: `  ↳ ${tool}`, lid, at: 1_790_000_000_000 + lid });
const prose = (lid, text) => ({ kind: "text", text, lid, at: 1_790_000_000_000 + lid });

// ---- 1. the crash: a tool line is read for its key before the key exists ----------------------------------

test("a tool line appended twice throws nothing and is one row", () => {
  const w = world();
  const first = call(101);
  assert.doesNotThrow(() => w.draw(first), "the first tool line of a burst draws");
  assert.equal(w.groups().length, 1, "one burst");
  const key = w.groups()[0].dataset.tgrp;
  assert.ok(key.startsWith("turn-1#"), `the group is keyed by its turn: ${key}`);
  assert.equal(w.groups()[0]._burst.length, 1);
  assert.equal(w.rowsFor(101).length, 1, "the call row is on the console");

  // The replay: the same line handed over a second time (a resend, a reconnect, a store poll that re-reads it).
  assert.doesNotThrow(() => w.draw({ ...first }), "a line this console already drew is not a throw");
  assert.equal(w.groups().length, 1, "and not a second group");
  assert.equal(w.groups()[0].dataset.tgrp, key, "the burst keeps the key it was drawn under");
  assert.equal(w.groups()[0]._burst.length, 1, "the burst holds the line once");
  assert.equal(w.rowsFor(101).length, 1, "one row for the line, not two");
});

test("a tool line after a group throws nothing, joins the burst, and a new one starts a new group", () => {
  const w = world();
  w.draw(call(201));
  w.draw(result(202));
  assert.equal(w.groups().length, 1, "a call and its result are one burst");
  assert.equal(w.groups()[0]._burst.length, 2);

  // Prose ends the burst (the tail stops being a .tgrp), so the next call opens its own.
  w.draw(prose(203, "done - moving on"));
  assert.doesNotThrow(() => w.draw(call(204)), "a tool line after prose is not a throw");
  assert.equal(w.groups().length, 2, "a new burst where the prose put it");
  assert.ok(w.groups()[1].dataset.tgrp.startsWith("turn-1#"), "the new burst is keyed by the same turn");
  assert.equal(w.groups()[1]._burst.map((l) => l.lid).join(","), "204", "and holds only the call that opened it");
  assert.equal(w.rowsFor(201).length, 1, "the first burst's call is still one row");
  assert.equal(w.rowsFor(202).length, 1, "and so is its result");
  assert.equal(w.rowsFor(204).length, 1, "the new call is one row");
  assert.deepEqual(
    w.groups()[0]._burst.map((l) => l.lid),
    [201, 202],
    "the earlier burst was not rebuilt with the new line in it",
  );
});

// ---- 2. the shape of the fix: one expression, computed before it is read ----------------------------------

test("the group's key is computed once, above the replay check that reads it", () => {
  const branch = sliceOf(lineSrc, "const isTool = line.kind", "} else if (out.dataset.rawView");
  const decl = branch.indexOf("const key = openGroup ? openGroup.dataset.tgrp :");
  assert.ok(decl > 0, "the group's key is still one expression on one line");
  const reads = [...branch.matchAll(/drawnRowForKey\(out, line, key\)/g)].map((m) => m.index);
  assert.equal(reads.length, 1, "the replay check reads the key once");
  assert.ok(decl < reads[0], `the declaration is above the read (declared at ${decl}, read at ${reads[0]})`);
  assert.equal((branch.match(/const key =/g) || []).length, 1, "the same value is computed once, not twice");
});
