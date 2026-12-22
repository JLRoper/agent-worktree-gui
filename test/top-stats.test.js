// THE HEADER BAR KEEPS THREE FACTS AND PUTS THE OTHER EIGHT ONE PRESS AWAY (queue row 1391).
//
// The reader chose the defaults himself: live, running and the project count stay in the bar; version, both scan
// cadences, the scan thread count, the host, the run pool, the conversation count, the row-write rate (with its
// sparkline) and the turn percentiles move behind a chevron. Every one of them is a checkbox in Settings > Display,
// and the bar and the chevron's popover are painted from ONE map so a number cannot be fresh in one and stale in the
// other.
//
// WHAT THIS FILE PINS, and why by name rather than by reading a screenshot:
//
//   1. THE DEFAULT ON-SET IS EXACTLY live, running and projects - not "about three", not whatever order the catalog
//      happens to have. A browser that has never answered anything gets those three and nothing else.
//   2. THE CHOICE IS STORED AS THE OFF SET, WITH THE CATALOG IT WAS WRITTEN AGAINST. That is what makes a stat added
//      in a later build appear only if it is in the defaults list: a name no record has seen takes its default, a
//      name the record knows takes the reader's answer, and a default-off fact a reader switched ON stays on.
//   3. THE PAGE IS WIRED TO THE CATALOG: one span[data-top-stat] per name, a chevron, a popover listing all eleven,
//      one Settings row per name, and a painter that writes into the slot by name and only paints the popover while
//      it is open.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

await import("../public/core/top-stats.js");
const stats = globalThis.wtTopStats;

const storage = (initial = null) => {
  const map = new Map(initial == null ? [] : [[stats.KEY, initial]]);
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
};

const ELEVEN = ["live", "running", "projects", "pool", "conversations", "rowWrites", "turns", "version", "cadence", "threads", "host"];

// ---- 1. the default on-set ------------------------------------------------------------------------------------

test("the default on-set is exactly live, running and projects", () => {
  assert.deepEqual(stats.NAMES, ELEVEN, "the catalog is the eleven the row names, in the bar's order");
  assert.deepEqual(stats.DEFAULTS, ["live", "running", "projects"], "the reader's own three, and no fourth");
  // A browser that never answered anything: no storage, a blank value, a browser that refuses to read.
  assert.deepEqual(stats.onNames(stats.read(null)), ["live", "running", "projects"], "no storage at all is the default, not all-on");
  assert.deepEqual(stats.onNames(stats.read(storage())), ["live", "running", "projects"], "a storage that never held the key is the default");
  assert.deepEqual(stats.onNames(stats.read(storage(""))), ["live", "running", "projects"]);
  assert.deepEqual(
    stats.onNames(
      stats.read({
        getItem: () => {
          throw new Error("private mode");
        },
      }),
    ),
    ["live", "running", "projects"],
    "a browser that refuses storage answers the default rather than an error the page must catch",
  );
  assert.deepEqual(stats.onNames(stats.read(storage("{not json"))), ["live", "running", "projects"], "an unreadable record is the default");
  for (const name of ELEVEN) assert.equal(stats.defaultOn(name), stats.DEFAULTS.includes(name), `${name} answers its own default`);
});

test("the eight behind the chevron are off by default and the three in the bar are on", () => {
  const on = new Set(stats.onNames(stats.read(null)));
  for (const name of ["version", "cadence", "threads", "host", "pool", "conversations", "rowWrites", "turns"]) {
    assert.equal(on.has(name), false, `${name} is the reader's off default`);
  }
  for (const name of ["live", "running", "projects"]) assert.equal(on.has(name), true, `${name} is the reader's on default`);
});

// ---- 2. the stored choice -------------------------------------------------------------------------------------

test("the key holds the OFF set, and reading it back answers exactly what was written", () => {
  const store = storage();
  const written = stats.write(store, ["live", "projects", "rowWrites"]);
  assert.deepEqual(stats.onNames(written), ["live", "projects", "rowWrites"], "the write answers its own record");
  const raw = JSON.parse(store.getItem(stats.KEY));
  assert.ok(Array.isArray(raw.off), "the key stores an `off` list");
  assert.equal(raw.off.includes("running"), true, "a fact the reader switched off is in it");
  assert.equal(raw.off.includes("version"), true, "and so is a fact that is off by default");
  assert.equal(raw.off.includes("live"), false, "a fact that is on is not");
  assert.equal(store.dump()[stats.KEY] !== undefined && Object.keys(store.dump()).length, 1, "one key, not one per fact");
  assert.deepEqual(stats.onNames(stats.read(store)), ["live", "projects", "rowWrites"], "read back is what the row wrote");

  // Switching a DEFAULT-OFF fact on is a real on, and survives the round trip: that is the half a pure "off set
  // only" record cannot express, which is why the record carries `known` beside `off`.
  stats.write(store, [...stats.onNames(stats.read(store)), "turns"]);
  assert.deepEqual(stats.onNames(stats.read(store)), ["live", "projects", "rowWrites", "turns"]);
});

test("a stat added later appears only if it is in the defaults list", () => {
  // A record written by a build whose catalog had only the first nine names. `turns` and `host` are the two names it
  // has never seen: one default-off, one default-off too - so both must read OFF, never "on because the record does
  // not mention them".
  const older = JSON.stringify({ off: ELEVEN.slice(3, 9), known: ELEVEN.slice(0, 9) });
  const record = stats.read(storage(older));
  assert.equal(stats.on("turns", record), false, "a name the record has never seen takes its default, not the off list's absence");
  assert.equal(stats.on("host", record), false);
  assert.equal(stats.on("live", record), true, "a name the record KNOWS keeps the reader's answer");
  assert.equal(stats.on("pool", record), false);

  // The same shape with a default-ON name the record has never seen: it must be on, because the defaults list is
  // what a new stat is judged by.
  const olderNoRunning = JSON.stringify({ off: ["version"], known: ["live", "projects"] });
  const partial = stats.read(storage(olderNoRunning));
  assert.equal(stats.on("running", partial), true, "a new default-on fact appears");
  assert.equal(stats.on("version", partial), false, "and the name the record knows stays off");
});

test("a hand-written array is read as the off list, and a name it does not mention keeps its default", () => {
  const record = stats.read(storage(JSON.stringify(["host"])));
  assert.equal(stats.on("host", record), false);
  assert.equal(stats.on("version", record), false, "an unmentioned default-off fact is still off");
  assert.equal(stats.on("live", record), true, "and an unmentioned default-on fact is on");
});

test("a browser that refuses the write still answers the record the press built", () => {
  const refusing = {
    getItem: () => null,
    setItem: () => {
      throw new Error("quota");
    },
  };
  const record = stats.write(refusing, ["live"]);
  assert.deepEqual(stats.onNames(record), ["live"], "the press is honoured for this page even when the save is refused");
});

test("every name has a label, a group and one sentence, and the groups are the row's three", () => {
  assert.deepEqual(stats.GROUPS, ["Status", "Telemetry", "Build"], "the popover's order is the row's own");
  for (const name of ELEVEN) {
    assert.ok(stats.label(name), `${name} has a label`);
    assert.ok(stats.GROUPS.includes(stats.group(name)), `${name} is filed in one of the three groups`);
    assert.ok(stats.title(name).length > 20, `${name} carries the sentence its hover says`);
  }
  assert.equal(stats.group("live"), "Status");
  assert.equal(stats.group("turns"), "Telemetry");
  assert.equal(stats.group("host"), "Build");
});

// ---- 3. the page is wired to the catalog ----------------------------------------------------------------------

test("Settings > Display carries one checkbox per name, all unchecked in the markup, in the catalog's order", () => {
  const html = read("public/index.html");
  assert.match(html, /<div class="settings-row" id="top-stats-row"/, "the group's heading exists");
  assert.match(html, /<div id="top-stats-settings"><\/div>/, "the rows are built into their own container");
  assert.match(html, /id="top-stats-count"/, "the heading carries a count");
  assert.match(html, /id="top-stats-reset"/, "and there is a way back to the defaults");
  assert.match(html, /src="\/core\/top-stats\.js"/, "the page loads the catalog before app.js");
  assert.ok(html.indexOf('src="/core/top-stats.js"') < html.indexOf('src="/app.js"'), "and before the painter that uses it");

  const rows = stats.settingsRowsHtml();
  const names = [...rows.matchAll(/data-top-stat-setting="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names, ELEVEN, "one row per name, in the bar's order");
  assert.equal((rows.match(/type="checkbox"/g) || []).length, ELEVEN.length, "each row is one checkbox");
  assert.doesNotMatch(rows, /\schecked[\s>]/, "no row ships ticked: the stored record is the only thing that draws a tick");
  assert.match(rows, /Saved in this browser/, "each row says where the choice lives");
});

test("the popover lists all eleven, in three groups, with a slot per value", () => {
  const pop = stats.popoverHtml();
  const cells = [...pop.matchAll(/data-top-stat-pop="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(cells, ELEVEN, "every fact is in the popover, whichever ones the bar draws");
  const groups = [...pop.matchAll(/data-top-stat-group="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(groups, ["Status", "Telemetry", "Build"], "the three groups, in order");
  assert.match(pop, /id="pop-spark"/, "the row-write row carries its own sparkline");
  assert.ok(pop.indexOf('data-top-stat-group="Status"') < pop.indexOf('data-top-stat-group="Telemetry"'), "Status first");
});

test("the page carries one slot per fact, a chevron and a hidden popover, and no second string-built line", () => {
  const html = read("public/index.html");
  const bar = html.slice(html.indexOf('id="config-line"'), html.indexOf('<div class="controls">'));
  const slots = [...bar.matchAll(/data-top-stat="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(slots, ELEVEN, "the bar's own slots are the catalog, in order");
  assert.match(bar, /id="stream-state"/, "the live fact is still the stream's own element");
  assert.match(bar, /id="frame-stamp"/, "the bar carries the frame's own freshness line");
  assert.match(bar, /id="top-stats-more"/, "and the chevron");
  assert.match(bar, /aria-controls="top-stats-pop"/, "which names the popover it opens");
  assert.match(bar, /id="top-stats-pop" role="dialog"[^>]*hidden/, "the popover is in the page, hidden");
  for (const id of ["stream-rate", "stream-writes", "stream-pace"]) {
    assert.equal(html.includes(`id="${id}"`), false, `#${id} is gone: one slot per fact, not a second line of bits`);
  }
});

test("the painter writes into the slot by name, and paints the popover only while it is open", () => {
  const app = read("public/app.js");
  const paint = app.slice(app.indexOf("function paintTopStats("), app.indexOf("function topStatsPopOpen("));
  assert.match(paint, /querySelectorAll\("\[data-top-stat\]"\)/, "the bar's slots are found by the attribute the markup carries");
  assert.match(paint, /slot\.querySelector\("\.ts-text"\)/, "the value is written into the slot's own text child");
  assert.match(paint, /if \(hidden\) continue;/, "a hidden slot is not rewritten");
  assert.match(paint, /if \(topStatsPopOpen\(\)\) paintTopStatsPopover\(/, "the popover is behind the open test");
  assert.match(app, /function topStatsPopOpen\(\)[\s\S]*?return Boolean\(pop && !pop\.hidden\)/, "and that test reads the element's own hidden state");

  // The popover painter is never called from anywhere but paintTopStats and the press that opens it: no timer, no
  // clock, no second reader.
  const calls = [...app.matchAll(/paintTopStatsPopover\(/g)].length;
  assert.equal(calls, 3, "the declaration, the guarded tick and the press that opens it: no timer, no second reader");

  // The one tick that used to build the second line as a string now asks for the bar.
  const secondHand = app.slice(app.indexOf("function paintSecondHand("), app.indexOf("function tickAntiEntropy("));
  assert.match(secondHand, /paintTopStats\(\);/, "the 1 s clock paints the bar from the slots");
  assert.doesNotMatch(secondHand, /stream-rate|stream-writes|stream-pace/, "and no longer assembles the old line");
  assert.doesNotMatch(app, /function streamRateBits\(/, "the bits array painter is gone");
  assert.match(app, /function streamRateValue\(\)/, "replaced by one fact's value");
  assert.match(app, /sampled \$\{fmtDur\(age \* 1000\)\} ago/, "and the staleness hedge still travels with the rate");
});

test("the settings press writes through the module and repaints both surfaces", () => {
  const app = read("public/app.js");
  const setter = app.slice(app.indexOf("function setTopStat("), app.indexOf("function buildTopStatsSettings("));
  assert.match(setter, /wtTopStats\.write\(localStorage, \[\.\.\.names\]\)/, "the row writes the module's own record");
  assert.match(setter, /paintTopStatsSettings\(\);/, "the count and the ticks follow the press");
  assert.match(setter, /paintTopStats\(\);/, "and the bar repaints at once");
  const build = app.slice(app.indexOf("function buildTopStatsSettings("), app.indexOf("buildTopStatsSettings();", app.indexOf("function buildTopStatsSettings(")));
  assert.match(build, /wtTopStats\.settingsRowsHtml\(\)/, "the rows are the catalog's");
  assert.match(build, /wtTopStats\.popoverHtml\(\)/, "and so is the popover's body");
  assert.match(build, /top-stats-reset[\s\S]*localStorage\.removeItem\(wtTopStats\.KEY\)/, "the reset drops the one key");
});
