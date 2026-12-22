// The frame the board is drawn from says how old it is (queue row 1326).
//
// Row 1312 landed the persisted boot frame (PR #1436, v3.37.0) and measured first board paint at 2.2 s against 10.4 to
// 19.0 s before. Its own report named the gap this file pins: the page did not draw the frame's age, so a board one
// second old looked identical to one an hour old, and a reader watching a worker settle could be looking at a frame
// from before the settle. The snapshot is served marked cached (lib/snapshot-cache.js markCachedFrame cuts
// `snapshotFrame: { cached, at, ageMs }` in as the payload's first key) and nothing read it.
//
// WHAT IS PINNED HERE, and why it is read off the shipped functions rather than off a copy:
//   * THE MARKER IS RECOGNISED BY ITS FIRST KEY: the five megabyte frame is never parsed to read three fields, and a
//     payload that is not a marker (a frame this process built, a delta, garbage) answers null instead of "cached".
//   * THE WORDS IN BOTH STATES: a cached frame with a readable build time reads its age MEASURED NOW (a tab that
//     attaches minutes into a boot must not print the age the boot measured then); a marker with nothing readable
//     reads "age unknown" and never a fresh-looking blank; and the frame this process assembles says so in the same
//     place, which is what stops an age from quietly becoming zero.
//   * THAT THE HEADER LINE DRAWS IT, and that the stream's own frame is what drives the change - #config-line carries
//     the segment after a marked frame and the assembly's words after the frame that replaces it. Nothing here reads
//     index.html, so a landing that stops drawing it fails here.
//
// The page's classic scripts are evaluated in a vm with the real formatter and the real paintConfigLine, the way
// test/board-lookups.test.js reads them; the marker text is written by the module's own markCachedFrame.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { markCachedFrame } from "../lib/snapshot-cache.js";

const ROOT = new URL("../", import.meta.url);
const page = (rel) => readFileSync(new URL(rel, ROOT), "utf8").replace(/\r\n/g, "\n");
const scaffold = page("public/board-scaffold.js");
const app = page("public/app.js");

// One top-level function, cut from the page it lives in. A column-0 `}` is what ends one (the body's own braces are
// indented), so the slice is the whole function and nothing after it.
function grab(src, name, where) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${where} carries ${name}() - the test fails on a page that does not draw the frame's age`);
  const end = src.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function in ${where}`);
  return src.slice(start, end + 3);
}

// One top-level `const NAME = ...;` declaration, for the constant a grabbed function closes over.
function grabConst(src, name) {
  const found = src.match(new RegExp(`^const ${name} = .*;$`, "m"));
  assert.ok(found, `the page carries the ${name} constant`);
  return found[0];
}

// THE PAGE, in a vm: the real $ from public/core/dom-format.js, the real catalog, the shipped reader, words and
// painter, and a bar made of the SAME slots the page carries - one per name, each with its own .ts-text. `state` is
// the page's own literal, narrowed to what this line reads; the eleven facts' values are stubbed, because the
// question here is where the frame's age is drawn, not what a project count says.
const BAR_SLOTS = ["live", "running", "projects", "pool", "conversations", "rowWrites", "turns", "version", "cadence", "threads", "host"];
function boardPage() {
  const slots = new Map();
  for (const name of BAR_SLOTS) {
    const text = { textContent: "" };
    slots.set(name, { dataset: { topStat: name }, hidden: false, title: "", textContent: "", querySelector: () => text, text });
  }
  const bar = { title: "", dataset: {}, querySelectorAll: () => [...slots.values()] };
  const stamp = { textContent: "", title: "", hidden: true };
  const els = new Map([
    ["config-line", bar],
    ["frame-stamp", stamp],
  ]);
  const state = { frame: null, settings: {}, projects: new Map() };
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  const ctx = {
    state,
    window: {},
    localStorage: storage,
    document: { getElementById: (id) => els.get(id) || null },
    // The eleven facts' values, and the surfaces this file is not about.
    topStatValues: () => ({
      values: new Map(BAR_SLOTS.map((name) => [name, { text: `${name} value`, title: `${name} sentence` }])),
      eps: null,
    }),
    conversations: () => [],
    assistantSessionFor: () => false,
    convLive: () => false,
    paintStreamSpark: () => {},
    paintPopSpark: () => {},
    topStatsPopOpen: () => false,
    paintTopStatsPopover: () => {},
  };
  vm.createContext(ctx);
  const source = [
    page("public/core/dom-format.js"),
    page("public/core/top-stats.js"),
    grabConst(scaffold, "FRAME_MARKER_KEY"),
    grab(scaffold, "frameMarkerOf", "public/board-scaffold.js"),
    grab(scaffold, "frameStampOf", "public/board-scaffold.js"),
    grab(app, "topStatsChoice", "public/app.js"),
    "let topStatsRecord = null;",
    grab(app, "paintConfigLine", "public/app.js"),
    grab(app, "paintTopStats", "public/app.js"),
    grab(app, "noteStreamFrame", "public/app.js"),
  ].join("\n");
  vm.runInContext(source, ctx);
  return { el: bar, stamp, slots, state, ctx };
}

const BODY = JSON.stringify({ generatedAt: "2026-12-20T20:29:18.000Z", projects: [] });
const AT = "2026-12-20T20:29:18.000Z";
const CACHED = markCachedFrame(BODY, { at: AT, ageMs: 42_000 });

test("the marker is read off the payload's first key, and only a marker reads as cached", () => {
  const { ctx } = boardPage();
  const marker = ctx.frameMarkerOf(CACHED);
  assert.deepEqual({ ...marker }, { at: AT, ageMs: 42_000 }, "the cached frame's own build time and age come back");

  // A frame this process assembled carries no snapshotFrame at all (lib/snapshot-cache.js), and neither does a delta.
  assert.equal(ctx.frameMarkerOf(BODY), null, "the first text a process builds carries no marker");
  const delta = JSON.stringify({ type: "snapshot", delta: true, data: { generatedAt: AT } });
  assert.equal(ctx.frameMarkerOf(delta), null, "a delta frame is not a cached frame");

  // Anything that is not the marker: a wrong type, a non-object payload, a payload that only looks like one.
  assert.equal(ctx.frameMarkerOf(undefined), null);
  assert.equal(ctx.frameMarkerOf(42), null);
  assert.equal(ctx.frameMarkerOf("[1,2]"), null);
  assert.equal(ctx.frameMarkerOf('{"snapshotFrame":{"cached":false,"at":null,"ageMs":null},}'), null, "cached:false is not cached");
  assert.equal(ctx.frameMarkerOf('{"snapshotFrame":'), null, "a torn marker is not a marker");

  // The whole point of reading a prefix: a frame with megabytes behind the marker costs the three fields.
  const big = markCachedFrame(JSON.stringify({ generatedAt: AT, projects: [], pad: "x".repeat(2_000_000) }), { at: AT, ageMs: 1000 });
  const started = process.hrtime.bigint();
  assert.equal(ctx.frameMarkerOf(big).at, AT);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.ok(ms < 50, `reading the marker off a 2 MB frame is a prefix compare, not a parse (took ${ms.toFixed(1)}ms)`);
});

test("a cached frame reads its age as it is drawn now, never the age it was stamped with", () => {
  const { ctx } = boardPage();
  const now = Date.parse("2026-12-20T20:30:00.000Z");

  // The build time is the anchor: the same frame drawn a minute later is a minute older, without a new frame.
  assert.equal(ctx.frameStampOf({ cached: true, at: "2026-12-20T20:29:18.000Z", ageMs: 0 }, now).text, "board frame cached · built 42s ago");
  assert.equal(ctx.frameStampOf({ cached: true, at: "2026-12-20T20:29:18.000Z", ageMs: 0 }, now + 60_000).text, "board frame cached · built 1m42s ago");

  // No build time: the marker's own ageMs counts from when this page received the frame.
  assert.equal(ctx.frameStampOf({ cached: true, at: null, ageMs: 5_000, seenAt: now - 3_000 }, now).text, "board frame cached · built 8s ago");

  // NOTHING READABLE IS "UNKNOWN", never a blank and never anything that reads as fresh. This is the fail-safe the
  // row names: the drawing must not become a freshness claim it cannot support.
  const unknown = ctx.frameStampOf({ cached: true, at: null, ageMs: null }, now);
  assert.equal(unknown.text, "board frame cached · age unknown");
  assert.match(unknown.title, /not a fresh frame/, "and the hover says so in words");

  // The assembled frame says what replaced the age, in the same place.
  assert.equal(ctx.frameStampOf({ cached: false, at: null, ageMs: null }, now).text, "board frame assembled here");

  // No frame at all: nothing is drawn, so a page that was never handed a marker makes no claim about its frame.
  assert.deepEqual({ ...ctx.frameStampOf(null) }, { text: "", title: "" });
});

test("the header's own bar draws the age, and the assembly replaces it there", () => {
  const { el, stamp, slots, state, ctx } = boardPage();
  state.settings = { host: "127.0.0.1", version: "3.38.0", worktreeSeconds: 30, slowSeconds: 1200, threads: 8 };
  state.projects = new Map([["agent-worktree-gui", {}]]);

  // A board with no marker: the bar paints the reader's three defaults and says nothing about a frame.
  ctx.paintConfigLine();
  assert.equal(el.title, "", "no frame tooltip on a page that has not been handed one");
  assert.equal(stamp.hidden, true, "and no age on the bar");
  assert.equal(stamp.textContent, "", "not even an empty claim");
  const visible = [...slots.values()].filter((s) => !s.hidden).map((s) => s.dataset.topStat);
  assert.deepEqual(visible, ["live", "running", "projects"], "the bar draws the reader's three facts, not all eleven");
  assert.equal(slots.get("projects").text.textContent, "projects value", "a visible slot is written by name");

  // THE CACHED STATE, as the stream hands it: the marker is the frame's first key, and the bar draws its age. The
  // fixture's build time is 42 s ago, so the words are exact rather than a pattern.
  const recent = markCachedFrame(BODY, { at: new Date(Date.now() - 42_000).toISOString(), ageMs: 42_000 });
  ctx.noteStreamFrame(recent);
  assert.equal(state.frame.cached, true);
  assert.equal(stamp.hidden, false, "a cached frame's age IS drawn");
  assert.match(stamp.textContent, /^board frame cached \u00b7 built 4[12]s ago$/, "the age, measured now");
  assert.match(el.title, /the frame the last panel process assembled/, "the staleness sentence is the bar's title");
  assert.match(el.title, /\d+s old/, "and carries the same age it drew");
  // THE AGE IS NOT ONE OF THE ELEVEN. The bar is still drawing the reader's three facts, and the age is there beside
  // them; the all-off case (every fact hidden, the age still drawn) is proved on the real page by
  // tools/capture-top-stats.mjs, which can switch all eleven off.
  assert.equal([...slots.values()].filter((s) => !s.hidden).length, 3, "three facts on the bar");

  // Age 42 s at the marker's stamp, so a later draw reads a later age: the words come from the build time, not from a
  // number the server computed once and the page froze.
  const at = Date.parse(AT);
  assert.equal(ctx.frameStampOf({ cached: true, at: AT, ageMs: 0 }, at + 1_000).text, "board frame cached \u00b7 built 1s ago", "one second on, the words move");
  assert.equal(ctx.frameStampOf({ cached: true, at: AT, ageMs: 0 }, at + 61_000).text, "board frame cached \u00b7 built 1m01s ago", "and a minute on, they move again");

  // THE LIVE STATE: the frame this process assembled replaces the cached one, and the bar stops drawing an age. The
  // assembly's own words live in the title, where the staleness sentence has always been.
  state.settings = { host: "127.0.0.1", version: "3.38.0", worktreeSeconds: 30, slowSeconds: 1200, threads: 8 };
  ctx.noteStreamFrame(JSON.stringify({ type: "snapshot", delta: true, data: { generatedAt: AT } }));
  assert.equal(state.frame.cached, false);
  assert.equal(stamp.hidden, true, "an assembled frame draws no age");
  assert.match(el.title, /assembled by this panel/, "and the title says what replaced it");

  // A later delta says the same thing: no second rebuild of a claim that has not moved, and no age back on the bar.
  const settled = [stamp.hidden, stamp.textContent, el.title].join("|");
  ctx.noteStreamFrame(JSON.stringify({ type: "snapshot", delta: true, data: { generatedAt: AT } }));
  assert.equal([stamp.hidden, stamp.textContent, el.title].join("|"), settled);
});
