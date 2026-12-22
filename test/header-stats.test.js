// The header bar's facts: eleven names, three on screen, one chevron, every one a checkbox in Display (queue row 1391).
//
// THE ROW'S OWN CLAIM, and why it is pinned on the shipped functions rather than on a copy: the bar used to print
// eleven facts from two template strings with no way to say which of them a reader wanted, and the fix was not a
// prettier string - it was NAMES. Every fact now has one, one slot on the bar carrying `data-top-stat="<name>"`, one
// painter writing that slot, and one checkbox in Settings > Display > Header bar that decides whether the slot is
// drawn. This file evaluates the page's own region - `// ---- the header bar's facts` of public/app.js - against a
// fake bar and a fake localStorage, so the three things a later edit could undo silently are checked here:
//
//   1. THE DEFAULT ON-SET IS EXACTLY live, running and projects. Not "eight off" by accident and not "all on" when the
//      key is missing: the three the row names, and the eight it names off, from the shipped defaults list.
//   2. THE KEY HOLDS THE OFF SET, so a fact a later row adds draws by default - it is not in the stored set - while a
//      stored set is honoured name by name, and a garbage value falls back to the defaults instead of hiding the bar.
//   3. A FACT THAT IS OFF STILL RENDERS IN THE POPOVER WITH ITS LIVE VALUE: the bar's slot is hidden, the painter keeps
//      writing it, and the popover's row (which is never hidden) reads the same words back off that slot. The popover
//      is a PROJECTION, so the two surfaces cannot disagree.
//
// THE MARKUP IS READ TOO, because "the popover lists ALL of them, grouped Status / Telemetry / Build" is a claim about
// public/index.html: every name has a slot on the bar and a row behind the chevron, the three groups appear in that
// order, and no name is invented on one side or missing from the other.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { sliceRegion } from "../tools/panel-testkit.mjs";

const lf = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = lf("../public/app.js");
const page = lf("../public/index.html");
const region = sliceRegion(app, "the header bar's facts");

// THE ELEVEN NAMES, as the row writes them: three that stay on the bar and eight that go behind the chevron.
const ON_BY_DEFAULT = ["live", "running", "projects"];
const OFF_BY_DEFAULT = ["version", "cadence", "threads", "host", "pool", "conversations", "rowWrites", "turns"];
const ALL = [...ON_BY_DEFAULT, ...OFF_BY_DEFAULT];

/** The smallest node the painters touch: text, a title attribute, `hidden`, and a dataset. */
function barNode(extra = {}) {
  return {
    textContent: "",
    hidden: false,
    checked: false,
    dataset: {},
    attrs: {},
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
    },
    removeAttribute(name) {
      delete this.attrs[name];
    },
    ...extra,
  };
}

/**
 * The page, in a function body: the shipped region, one slot per name on the bar, one row per name in the popover,
 * one checkbox per name in Settings, and a localStorage of this browser's key. `paintStreamSpark` is a stub here -
 * the line's own drawing is test/eps-spark.test.js - so this file never depends on an SVG.
 */
function harness({ stored = null } = {}) {
  const store = new Map();
  if (stored !== null) store.set("wm.headerStatsOff", stored);
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };

  // THE BAR: every name has a slot, and the three that kept the panel's old ids keep them here too - that mapping is
  // what topStatSlot reads, so the fixture would fail on it rather than quietly agree with a wrong map.
  const slots = Object.fromEntries(ALL.map((name) => [name, barNode({ dataset: { topStat: name } })]));
  const SLOT_IDS = { live: "stream-state", rowWrites: "stream-writes", turns: "stream-pace" };
  const byId = {};
  for (const name of ALL) byId[SLOT_IDS[name] || `top-stat-${name}`] = slots[name];

  // THE POPOVER: one row per name, each row carrying a value node. A row is never hidden by the page, which is why
  // nothing here sets `hidden` on one.
  const values = Object.fromEntries(ALL.map((name) => [name, barNode()]));
  const rows = Object.fromEntries(
    ALL.map((name) => [name, barNode({ dataset: { popStat: name }, querySelector: (sel) => (sel === "[data-pop-value]" ? values[name] : null) })]),
  );
  const pop = barNode({ querySelectorAll: () => Object.values(rows) });
  const foot = barNode({ hidden: true });
  const btn = barNode();
  byId["topstats-pop"] = pop;
  byId["topstats-frame"] = foot;
  byId["btn-top-stats"] = btn;

  // THE CHECKBOXES: one per name, in the Display tab.
  const boxes = Object.fromEntries(ALL.map((name) => [name, barNode({ dataset: { headerStat: name } })]));

  const document = {
    getElementById: (id) => byId[id] || null,
    querySelectorAll: (sel) => {
      if (sel === "[data-header-stat]") return Object.values(boxes);
      // The bar's slots only: the popover's rows carry data-pop-stat, so a selector over data-top-stat never sees them.
      if (/data-top-stat/.test(sel)) return Object.values(slots);
      return [];
    },
  };
  const state = { headerStatsOff: null, streamSparkEps: null };
  let sparks = 0;
  const api = new Function(
    "state",
    "localStorage",
    "document",
    "$",
    "paintStreamSpark",
    `${region}
    return {
      HEADER_STATS, HEADER_STATS_DEFAULT_ON, HEADER_STATS_KEY, HEADER_STAT_IDS,
      topStatSlot, headerStatsOffFrom, headerStatsOff, headerStatsOn,
      setHeaderStatsOff, setHeaderStatOff, resetHeaderStats, applyHeaderStats,
      setTopStat, paintHeaderStatsPopover, topStatsOpen,
    };`,
  )(state, localStorage, document, (id) => byId[id] || null, () => {
    sparks += 1;
  });
  return { api, state, store, slots, rows, values, boxes, pop, foot, btn, sparks: () => sparks };
}

test("the bar keeps exactly three facts by default: live, running and the project count", () => {
  const h = harness();
  assert.deepEqual(
    h.api.HEADER_STATS.map((s) => s.name),
    ["version", "projects", "cadence", "threads", "host", "live", "pool", "conversations", "running", "rowWrites", "turns"],
    "the eleven names, in the order the bar draws them",
  );
  assert.deepEqual([...h.api.HEADER_STATS_DEFAULT_ON].sort(), [...ON_BY_DEFAULT].sort(), "the defaults list is the row's own three");

  // A BROWSER NOBODY HAS TOUCHED: no key, so the defaults list decides, and the ON set is exactly those three.
  const on = h.api.HEADER_STATS.map((s) => s.name).filter((name) => h.api.headerStatsOn(name));
  assert.deepEqual(on.sort(), [...ON_BY_DEFAULT].sort(), "three on the bar, and no fourth");
  for (const name of OFF_BY_DEFAULT) assert.equal(h.api.headerStatsOn(name), false, `${name} is off by default`);

  // The first paint writes the choice into the bar AND the checkboxes, from the one set.
  h.api.applyHeaderStats();
  for (const name of ALL) {
    assert.equal(h.slots[name].hidden, OFF_BY_DEFAULT.includes(name), `${name}: the slot is drawn exactly when it is on`);
    assert.equal(h.boxes[name].checked, !OFF_BY_DEFAULT.includes(name), `${name}: the checkbox says the same thing`);
  }
});

test("the key holds the OFF set, so a stored choice is honoured and a fact added later draws by default", () => {
  // A stored set: those names are off, everything else is on - including the ones the defaults turn off.
  const stored = harness({ stored: JSON.stringify(["rowWrites", "turns"]) });
  assert.equal(stored.api.headerStatsOn("rowWrites"), false);
  assert.equal(stored.api.headerStatsOn("turns"), false);
  assert.equal(stored.api.headerStatsOn("version"), true, "a name the reader never touched is on, not back to its default");
  assert.equal(stored.api.headerStatsOn("projects"), true);

  // A FACT A LATER ROW ADDS is not in the stored set, so it draws: that is what storing the OFF set buys.
  const later = harness({ stored: JSON.stringify(["version"]) });
  assert.equal(later.api.headerStatsOn("cadence"), true, "an unstored name draws until the reader says otherwise");

  // A key that is not JSON is not a choice, so the defaults answer - the bar is never left with nothing but a title on a
  // corrupted key. A name this build no longer knows is dropped from the set rather than acted on: the set is the OFF
  // list, so dropping it leaves that fact ON, which is the same rule a fact added later follows.
  assert.equal(harness({ stored: "{oops" }).api.headerStatsOn("version"), false, "unreadable storage falls back to the defaults");
  const unknown = harness({ stored: JSON.stringify(["aStatThatWasRemoved"]) });
  assert.deepEqual([...unknown.api.headerStatsOff()], [], "an unknown name is dropped rather than read as a choice about nothing");
  assert.equal(unknown.api.headerStatsOn("version"), true, "and nothing it did not name is turned off");

  // THE ONE WRITE: a checkbox's press stores the negation, and the bar follows in the same call.
  const h = harness();
  h.api.setHeaderStatOff("projects", true);
  assert.equal(h.api.headerStatsOn("projects"), false);
  assert.equal(h.slots.projects.hidden, true, "the bar stopped drawing it at once");
  assert.deepEqual(JSON.parse(h.store.get(h.api.HEADER_STATS_KEY)), [...h.api.headerStatsOff()], "the browser holds the OFF set");
  assert.equal(h.boxes.projects.checked, false);

  // And the defaults press forgets the key and puts the three back.
  h.api.resetHeaderStats();
  assert.equal(h.store.has(h.api.HEADER_STATS_KEY), false, "no key at all is the defaults");
  assert.equal(h.slots.projects.hidden, false);
  assert.equal(h.slots.version.hidden, true);
});

test("a fact switched off the bar still renders in the popover, with the live value the bar is painting", () => {
  const h = harness({ stored: JSON.stringify(["rowWrites", "turns"]) });
  h.api.applyHeaderStats();
  assert.equal(h.slots.rowWrites.hidden, true, "the bar's slot is hidden");

  // THE PAINTER KEEPS WRITING IT: a hidden slot is still a slot. This is the whole of "switching one on shows a number
  // rather than a blank" - the page never stops painting a fact because the reader stopped looking at it.
  h.api.setTopStat("rowWrites", "row writes 0.6/s over 60s", "row writes per second, over the last 60 s");
  h.api.setTopStat("turns", "turns median 12s · p95 31s (5 gaps, 3 turns)");
  assert.equal(h.slots.rowWrites.textContent, "row writes 0.6/s over 60s", "the hidden slot carries the live words");

  // THE POPOVER IS A PROJECTION OF IT: the same words, and the same hover, one press away.
  h.api.paintHeaderStatsPopover();
  assert.equal(h.rows.rowWrites.hidden, false, "a fact that is off is exactly what the popover is for");
  assert.equal(h.values.rowWrites.textContent, "row writes 0.6/s over 60s");
  assert.equal(h.values.rowWrites.getAttribute("title"), "row writes per second, over the last 60 s");
  assert.equal(h.values.turns.textContent, "turns median 12s · p95 31s (5 gaps, 3 turns)");
  assert.equal(h.values.turns.getAttribute("title"), null, "a fact with no hover claims none");

  // A fact with nothing to print yet says so with a dash rather than an empty cell, and a fact that has words again
  // replaces it: the row is a reading, not a snapshot taken when the popover was built.
  h.api.setTopStat("cadence", "");
  h.api.paintHeaderStatsPopover();
  assert.equal(h.values.cadence.textContent, "—");
  h.api.setTopStat("cadence", "cheap fields every 30s · verdict/PR every 1200s");
  h.api.paintHeaderStatsPopover();
  assert.equal(h.values.cadence.textContent, "cheap fields every 30s · verdict/PR every 1200s");

  // Turning it back on shows the number that was being painted all along - never a blank waiting for the next scan.
  h.api.setHeaderStatOff("rowWrites", false);
  assert.equal(h.slots.rowWrites.hidden, false);
  assert.equal(h.slots.rowWrites.textContent, "row writes 0.6/s over 60s");
});

test("every fact has a slot on the bar and a row behind the chevron, grouped Status, Telemetry, Build", () => {
  // THE BAR: one slot per name, and one name per slot - nothing invented on either side.
  const barSlots = [...page.matchAll(/data-top-stat="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...barSlots].sort(), [...ALL].sort(), "the bar's slots are exactly the eleven names");

  // AND EVERY SLOT RESOLVES BY THE ID THE PAINTER WRITES: topStatSlot names the element, so a slot whose id drifted
  // is a fact that silently never paints (the shape this landed with once: the five under the title had no id at all
  // and every one of them read as an empty dash in the popover).
  const h = harness();
  for (const name of ALL) {
    const id = h.api.HEADER_STAT_IDS[name] || `top-stat-${name}`;
    assert.match(
      page,
      new RegExp(`id="${id}"[^>]*data-top-stat="${name}"`),
      `${name} is written into #${id}, the element the slot map resolves`,
    );
  }

  // THE POPOVER: the same eleven, in the same one-each way, and the three group headings in the row's own order.
  const rows = [...page.matchAll(/data-pop-stat="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...rows].sort(), [...ALL].sort(), "the popover lists ALL of them - the eight that are off included");
  const groups = [...page.matchAll(/data-topstats-group="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(groups, ["Status", "Telemetry", "Build"], "grouped in the order the row names");

  // Every fact belongs to one of those three groups, and the three the bar keeps are the Status ones.
  const known = new Set(groups);
  for (const stat of h.api.HEADER_STATS) assert.ok(known.has(stat.group), `${stat.name} belongs to a drawn group`);
  assert.deepEqual(
    h.api.HEADER_STATS.filter((s) => s.group === "Status").map((s) => s.name).sort(),
    [...ON_BY_DEFAULT].sort(),
    "the three the bar keeps are the Status facts",
  );

  // THE CHEVRON is on the bar once, after the last fact, and it owns the popover: aria-controls is the panel it opens.
  assert.equal((page.match(/id="btn-top-stats"/g) || []).length, 1, "one chevron");
  assert.match(page, /id="btn-top-stats"[^>]*aria-controls="topstats-pop"/, "the chevron says which panel it opens");
  assert.match(page, /id="topstats-pop"[^>]*hidden/, "the popover starts shut");

  // A READER WHO TURNS EVERYTHING OFF gets an empty bar and a chevron: every slot hidden, nothing special-cased.
  const none = harness({ stored: JSON.stringify(ALL) });
  none.api.applyHeaderStats();
  for (const name of ALL) assert.equal(none.slots[name].hidden, true, `${name} is off`);
  assert.equal(none.btn.hidden, false, "the chevron is still there - the one control an empty bar keeps");
  // ...and the popover still reads every one of them.
  none.api.setTopStat("live", "● live");
  none.api.paintHeaderStatsPopover();
  assert.equal(none.values.live.textContent, "● live");
});
