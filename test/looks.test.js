// The panel's four LOOKS on the PAGE: public/core/looks.js, driven over a small page.
//
// WHY THIS FILE EXISTS. The four values that used to live only in localStorage - the project theme colours, the
// console's size and weight and its row spacing - are the server's record now (config.json `looks`), and the page is
// where the reader sees them. Two things have to be true and neither is visible in a schema:
//
//   1. A PAGE WITH AN EMPTY CACHE PAINTS THE SERVER'S RECORD. That is the whole repair: a reader who opens the board
//      on 0.0.0.0 after using it on localhost, or in a browser that keeps no site data, must still see the colours
//      and the console size. The test runs the REAL functions - public/core/looks.js, public/core/theme-hue.js,
//      public/settings.js's appliers and public/app.js's console readers - over a fake page and reads the CSS
//      variables and the project sections they wrote.
//   2. THE ONE-TIME ADOPTION POSTS ONCE. A page whose cache still holds the old keys, opened against a server with no
//      record, posts them with `adopt: true` exactly once - and a page with an EMPTY cache posts NOTHING, because the
//      record it would create is the defaults and another browser's real colours could never replace it.
//
// The last test reads the four gesture call sites out of the sources: the Ctrl+click, the two console pickers, the
// row-spacing slider and the reset button each have to reach the route, and the two gesture banners keep their words.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const source = {
  // The Settings > Display band lives in public/settings-display.js (cut 11, row 1361), which the page loads before
  // app.js, so the page's text is read in that order.
  app: [page("public/settings-display.js"), page("public/app.js")].join("\n"),
  settings: page("public/settings.js"),
  anchor: page("public/board/anchor.js"),
  html: page("public/index.html"),
  looks: page("public/core/looks.js"),
  themeHue: page("public/core/theme-hue.js"),
};

// The console's own readers: the fonts block down to the text styles, exactly the region
// test/console-row-space.test.js drives (termSize, termWeight, the row spacing and its clamp).
const FONTS = (() => {
  const from = source.app.indexOf("// ---- fonts: two settings, not one");
  const to = source.app.indexOf("// ---- text styles:");
  assert.ok(from > 0 && to > from, "public/app.js still carries the fonts block");
  return source.app.slice(from, to);
})();

// The add-agent bar: its green's five variables and its place. The page's appliers (public/settings.js) read these
// two blocks, and so does public/core/looks.js when it paints a server record that holds them.
const ADDBAR = (() => {
  const from = source.app.indexOf("// ---- the add-agent bar's green");
  const to = source.app.indexOf("// The grey flash says");
  assert.ok(from > 0 && to > from, "public/app.js still carries the add-agent bar block");
  return source.app.slice(from, to);
})();

// The command card's seven numbers: the tables, the readers, the applier and its boot init. The margin the reader
// means by "the margin" is the card's side margin and the console text's own inset, both in here.
const CMD_LOOK = (() => {
  const from = source.app.indexOf("// ---- the assistant console command card's look");
  const to = source.app.indexOf("// public/assistant.js's keydown calls this by name on window.");
  assert.ok(from > 0 && to > from, "public/app.js still carries the command card look block");
  return source.app.slice(from, to);
})();

// A page small enough to drive: the storage, `:root`'s style, one section per project, the control elements the
// appliers repaint, and a recorder for the route calls. `state` is a plain object, as it is in app.js - looks.js only
// assigns `state.projectHues` and reads it back.
function makePage({ stored = {}, answer = null } = {}) {
  const vars = new Map();
  const sections = new Map();
  const posts = [];
  const banners = [];
  const store = { ...stored };
  const els = {
    "term-size-select": { value: "" },
    "term-weight-select": { value: "" },
    "term-preview": { style: {} },
    "con-row-space": { value: "", tagName: "INPUT" },
    "con-row-space-px": { textContent: "" },
    "addbar-bright": { value: "" },
    "addbar-pct": { textContent: "" },
    "addbar-top": { checked: true },
  };
  // The body's classes are how the add-agent bar's place is drawn (`addbar-top`), so the fake page records them.
  const classes = new Set();
  const body = {
    classList: {
      contains: (c) => classes.has(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
    },
    classes,
  };
  const section = (name) => {
    if (!sections.has(name)) {
      const classes = new Set();
      const style = new Map();
      sections.set(name, {
        dataset: { project: name },
        classList: {
          contains: (c) => classes.has(c),
          toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
        },
        style: {
          setProperty: (k, v) => style.set(String(k), String(v)),
          removeProperty: (k) => style.delete(String(k)),
        },
        classes,
        styleMap: style,
        querySelector: () => null,
      });
    }
    return sections.get(name);
  };
  const ctx = vm.createContext({
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? String(store[k]) : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    },
    document: {
      documentElement: { style: { setProperty: (k, v) => vars.set(String(k), String(v)) } },
      body,
      activeElement: null,
      querySelector: (sel) => {
        const m = /^section\.project\[data-project="(.*)"\]$/.exec(String(sel));
        return m ? section(m[1]) : null;
      },
      querySelectorAll: () => [],
      getElementById: () => null,
    },
    // The command card's fold is measured on the next frame; the fake page has none, so the callback is dropped.
    requestAnimationFrame: (fn) => {
      if (typeof fn === "function") fn();
    },
    CSS: { escape: (s) => String(s) },
    $: (id) => els[id] || null,
    headTitle: () => "",
    updateColorsRow: () => {},
    // The route: every call is recorded, and the answer is whatever the test set. looks.js calls this through
    // apiFetch (core/transport.js in the real page).
    apiFetch: async (url, opts) => {
      posts.push({ url, body: JSON.parse(opts.body) });
      const body = typeof answer === "function" ? answer(posts.length) : answer;
      return { ok: true, status: 200, json: async () => body };
    },
    showBanner: (msg) => banners.push(msg),
    console,
  });
  vm.runInContext(source.themeHue, ctx);
  ctx.state = { projectHues: ctx.wtThemeHue.load("wm.projectHues") };
  vm.runInContext(source.looks, ctx);
  vm.runInContext(FONTS, ctx);
  vm.runInContext(ADDBAR, ctx);
  vm.runInContext(CMD_LOOK, ctx);
  vm.runInContext(source.settings, ctx);
  // A Map made in THIS realm is not `instanceof Map` inside the vm's (each context has its own intrinsics), and
  // looks.js asks that question of `state.projectHues`. So the hue map a test wants to plant is built in the
  // context, exactly as the page builds it.
  const setHues = (entries) => {
    vm.runInContext(`state.projectHues = new Map(${JSON.stringify(entries)});`, ctx);
  };
  return { ctx: ctx.wtLooks, state: ctx.state, vars, store, els, posts, banners, section, setHues };
}

// The route is reached through a promise chain inside looks.js; one macrotask is enough for the stub above.
const settle = () => new Promise((r) => setTimeout(r, 5));

test("a page with an EMPTY cache paints the server's hue, console size, weight and row spacing", () => {
  const page = makePage({ stored: {} });
  const outcome = page.ctx.applySettings({
    looks: { projectHues: { alpha: 210 }, termSize: 13, termWeight: "600", conRowSpace: 1.9 },
  });
  assert.equal(outcome, "painted");
  // The console: the same two variables the console's font rule reads, and the line-height multiplier.
  assert.equal(page.vars.get("--term-size"), "13px", "the server's console size is on :root");
  assert.equal(page.vars.get("--term-weight"), "600");
  assert.equal(page.vars.get("--con-row-space"), "1.9");
  // The project: the class the section is drawn with and the variable its colours come from.
  assert.equal(page.state.projectHues.get("alpha"), 210, "the in-memory map is the server's record");
  assert.equal(page.section("alpha").classes.has("has-hue"), true, "the project section is marked as coloured");
  assert.equal(page.section("alpha").styleMap.get("--proj-hue"), "210", "and carries the hue the section is drawn with");
  // The cache is filled from the server, so the NEXT first frame paints before the socket answers.
  assert.equal(page.store["wtgui.termSize"], "13");
  assert.equal(page.store["wtgui.termWeight"], "600");
  assert.equal(page.store["wtgui.conRowSpace"], "1.9");
  assert.deepEqual(JSON.parse(page.store["wm.projectHues"]), { alpha: 210 });
});

test("a stale cache loses to the server, and a colour the record no longer holds comes off its section", () => {
  const page = makePage({
    stored: {
      "wm.projectHues": JSON.stringify({ alpha: 40, beta: 300 }),
      "wtgui.termSize": "10",
      "wtgui.termWeight": "300",
      "wtgui.conRowSpace": "2.2",
    },
  });
  // The page has already painted the cache at load (the appliers read it while `state` is built); the section exists.
  page.section("alpha");
  page.section("beta");
  page.ctx.applySettings({ looks: { projectHues: { alpha: 210 }, termSize: 13, termWeight: "400", conRowSpace: 1.5 } });

  assert.equal(page.state.projectHues.get("alpha"), 210, "the server's hue, not the cached 40");
  assert.equal(page.state.projectHues.has("beta"), false, "a colour the record does not hold is gone from the map");
  assert.equal(page.section("beta").classes.has("has-hue"), false, "and off its section");
  assert.equal(page.section("beta").styleMap.has("--proj-hue"), false);
  assert.equal(page.vars.get("--term-size"), "13px", "the server's size, not the cached 10");
  assert.deepEqual(JSON.parse(page.store["wm.projectHues"]), { alpha: 210 }, "the cache is corrected, not merged");
});

test("the same record twice is one paint, and a moved one repaints", () => {
  const page = makePage({ stored: {} });
  const record = { projectHues: { alpha: 210 }, termSize: 13, termWeight: "400", conRowSpace: 1.5 };
  assert.equal(page.ctx.applySettings({ looks: record }), "painted");
  assert.equal(page.ctx.applySettings({ looks: { ...record } }), "same", "a snapshot that says the same thing costs nothing");
  assert.equal(page.ctx.applySettings({ looks: { ...record, termSize: 14 } }), "painted");
  assert.equal(page.vars.get("--term-size"), "14px");
});

test("the one-time adoption posts the page's cache ONCE, and paints the record the server answers with", async () => {
  // This browser still holds the old keys; the server has no record. The post carries the values the page is
  // painting, with adopt: true. The answer is the record a FASTER browser adopted a moment earlier - the loser
  // paints the winner's values rather than its own.
  const winner = { projectHues: { beta: 300 }, termSize: 10, termWeight: "300", conRowSpace: 2.2 };
  const page = makePage({
    stored: { "wm.projectHues": JSON.stringify({ alpha: 250 }), "wtgui.termSize": "13" },
    answer: { ok: true, adopted: false, looks: winner },
  });
  assert.equal(page.ctx.applySettings({ looks: null }), "adopting");
  await settle();
  assert.equal(page.posts.length, 1, "one post, not one per snapshot");
  assert.equal(page.posts[0].url, "/api/settings/looks");
  assert.deepEqual(
    page.posts[0].body,
    { projectHues: { alpha: 250 }, termSize: 13, adopt: true },
    "the names this browser actually holds, asking to adopt - a name it has no cache for is not posted as a guess",
  );
  assert.equal(page.state.projectHues.get("beta"), 300, "the answer's record is painted");
  assert.equal(page.state.projectHues.has("alpha"), false, "and replaces the cache it lost to");
  assert.equal(page.vars.get("--term-size"), "10px");
  assert.deepEqual(JSON.parse(page.store["wm.projectHues"]), { beta: 300 }, "the cache is the server's now");

  assert.equal(page.ctx.applySettings({ looks: null }), "adopted", "a later snapshot does not ask again");
  await settle();
  assert.equal(page.posts.length, 1);
});

test("nothing is adopted from an EMPTY cache, and nothing is adopted over a record that exists", async () => {
  const empty = makePage({ stored: {} });
  assert.equal(empty.ctx.applySettings({ looks: null }), "empty", "a browser that never set a look has nothing to say");
  await settle();
  assert.equal(empty.posts.length, 0, "and must not create the record with the defaults");

  const held = makePage({ stored: { "wtgui.conRowSpace": "2.1" } });
  assert.equal(held.ctx.applySettings({ looks: { projectHues: {}, termSize: 11.5, termWeight: "400", conRowSpace: 1.6 } }), "painted");
  await settle();
  assert.equal(held.posts.length, 0, "a server record is never overwritten by an adoption");
});

test("a gesture's save is the whole record, and the answer is what the page keeps", async () => {
  const page = makePage({
    stored: {},
    // The route normalises: it answers the stored record, which is what the page must end on.
    answer: { ok: true, adopted: false, looks: { projectHues: { alpha: 10 }, termSize: 12, termWeight: "500", conRowSpace: 1.8 } },
  });
  page.setHues([["alpha", 370]]);
  page.ctx.save({ conRowSpace: 1.8, termSize: 12, termWeight: "500" });
  await settle();
  assert.equal(page.posts.length, 1);
  assert.deepEqual(
    page.posts[0].body,
    {
      projectHues: { alpha: 370 },
      termSize: 12,
      termWeight: "500",
      conRowSpace: 1.8,
      addBarBright: 40,
      addBarTop: true,
      cmdLook: { rows: 2, side: 0, pad: 8, padTop: 0, padBottom: 0, blank: 0, con: 10 },
      theme: "slate",
    },
    "every field is sent, so a save is self-contained - the eight, not only the seven",
  );
  assert.equal(page.state.projectHues.get("alpha"), 10, "the stored (wrapped) hue is what the page ends on");
});

// ---- the four gestures, read out of the sources ---------------------------------------------------------------
test("the Ctrl+click, the two console pickers, the row slider and the reset all reach the route", () => {
  const save = /wtLooks\.save\(\{ projectHues: state\.projectHues \}\)/;
  assert.match(source.anchor, save, "the hue writer (Ctrl+click, Ctrl+Shift+click and reset) posts the map");
  assert.match(
    source.anchor,
    /function saveProjectHues\(\) \{\s*\/\/[\s\S]{0,600}wtThemeHue\.save\(PROJECT_HUE_KEY, state\.projectHues\);\s*if \(typeof wtLooks === "object" && wtLooks\) wtLooks\.save\(/,
    "one door: saveProjectHues caches and then posts",
  );
  assert.match(source.settings, /wtLooks\.save\(\{ termSize: n, termWeight: w \}\)/, "the console size and weight post together");
  assert.match(source.app, /wtLooks\.save\(\{ conRowSpace: n \}\)/, "the row-spacing slider posts its number");

  // The page loads the module after the transport it posts through and before the files whose appliers it calls.
  const at = (file) => source.html.indexOf(`<script src="${file}"></script>`);
  assert.ok(at("/core/looks.js") > at("/core/transport.js"), "looks.js loads after transport.js (apiFetch)");
  assert.ok(at("/core/looks.js") < at("/settings.js"), "and before the appliers it calls");
  assert.ok(at("/core/looks.js") < at("/app.js"));
  assert.ok(at("/core/theme-hue.js") < at("/core/looks.js"), "and after theme-hue.js, whose reader it uses");
});

test("the two gestures' banners are the words they have always been", () => {
  assert.match(
    source.app,
    /showBanner\(`\$\{name\}: colour cleared`\)/,
    "Ctrl+Shift+click still says \"<project>: colour cleared\"",
  );
  assert.match(
    source.app,
    /showBanner\(`\$\{name\}: themed hue \$\{hue\}° — Ctrl\+click again for another, Ctrl\+Shift\+click to clear`\)/,
    "Ctrl+click still says what it said",
  );
  assert.match(source.app, /Ctrl\+click themes the box instead of folding it/, "and the gesture is still Ctrl+click");
});
