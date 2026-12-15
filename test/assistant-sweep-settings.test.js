// THE SWEEP'S ONE INTERVAL CONTROL: the three fields are drawn in the assistant float's own pane, and
// Settings > General keeps the pointer that makes them searchable (reader rows 1110 and 1111, 2026-12-15).
//
// Row 1110 moved the three fields from the float into Settings > General so the settings search could find them.
// Row 1111 settled the clock question the other way: the sweep's floor, ceiling and backoff ARE the one interval
// control ("is it either the sweep backoff OR the cadence? why do we get both settings?"), they belong beside the
// heartbeat they are measured against, and exactly one surface draws them. So the inputs live in the assistant's
// own pane again - under "Its cadence", rendered by `sweepCadenceFieldsHtml` - and the General row stays behind
// as the search handle. This file pins the facts that make that safe:
//
//   1. ONE OWNER. The assistant float draws the three inputs, their save button and their error line; the General
//      panel carries only the pointer row and the block its painter fills (one line per assistant). No third
//      state exists where both draw them.
//
//   2. THE WORDS THE READER TYPES ARE IN THE ROW. sweep, floor, ceiling and backoff all appear in the pointer
//      row's own text and tooltips, so the settings search finds it even before the block is painted; the
//      search's own function (sliced out of the window script and driven against a row built from the real
//      markup) keeps the row for each of those words and filters it for a word it does not carry.
//
//   3. THE POINTER LINE NAMES THE PANE AND DRAWS NO INPUTS. One line per assistant is built from the assistant
//      payload the page already reads (state/assistants/<id>/settings.json); the line says where the fields are
//      edited and what the defaults are (floor 30 minutes, ceiling 180 minutes, backoff 1.00), and it carries
//      no input, no save and no per-line note - a repaint cannot take a half-typed number with it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceRegion } from "../tools/panel-testkit.mjs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const assistantSrc = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8").replace(/\r/g, "");
const windowSrc = readFileSync(new URL("../public/settings-window.js", import.meta.url), "utf8").replace(/\r/g, "");
const appSrc = readFileSync(new URL("../public/app.js", import.meta.url), "utf8").replace(/\r/g, "");

// The General panel, and the sweep row inside it, cut from the real markup.
const panelStart = html.indexOf('id="settings-panel-general"');
assert.ok(panelStart > 0, "the General panel is in the page");
const panelHtml = html.slice(panelStart, html.indexOf('<div class="settings-group"', panelStart + 10));
const rowAt = panelHtml.indexOf('id="general-sweep-row"');
// On a tree that has not moved the row yet this is -1 and every case below fails by name rather than at load.
const rowHtml = rowAt >= 0 ? panelHtml.slice(rowAt, panelHtml.indexOf('<div class="settings-preview', rowAt)) : "";

// settingsRowText reads exactly three things off a row: its text, its own title, and the title of any control
// inside it. This stub is built from the real markup, so the words under test are the shipped ones.
function rowStub(source) {
  const classes = new Set(["settings-row"]);
  const titles = [...source.matchAll(/title="([^"]*)"/g)].map((m) => m[1]);
  return {
    classes,
    textContent: source.replace(/<[^>]*>/g, " "),
    getAttribute: (name) => (name === "title" ? titles[0] || "" : null),
    querySelectorAll: (sel) => (sel === "[title]" ? titles.slice(1).map((t) => ({ getAttribute: () => t })) : []),
    classList: { toggle: (n, on) => void (on ? classes.add(n) : classes.delete(n)), contains: (n) => classes.has(n) },
  };
}

// The page's own search region, executed against stub panels - the same shape test/settings-tabs.test.js drives,
// trimmed to the one question this file asks. `run` sets the box and calls the page's filter.
const searchRegion = sliceRegion(windowSrc, "settings search");

function searchPage(groups) {
  const box = { value: "", handlers: {}, addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); } };
  const countsSeen = new Map();
  const panelEls = groups.map(({ key, children = [] }) => ({ dataset: { settingsGroup: key }, children, hidden: false }));
  const api = new Function(
    "localStorage",
    "document",
    "CSS",
    "Highlight",
    "Range",
    "NodeFilter",
    "settingsTabPanels",
    "settingsTabButtons",
    "settingsTabKey",
    "paintSettingsTab",
    "paintSettingsTabCounts",
    "paintSkillsSearch",
    "paintPermissionsSearch",
    "paintBundlesSearch",
    `${searchRegion}; return { paintSettingsSearch, settingsRowText };`,
  )(
    { getItem: () => null, setItem: () => {} },
    { getElementById: (id) => (id === "settings-search" ? box : null) },
    undefined,
    undefined,
    undefined,
    undefined,
    () => panelEls,
    () => [],
    () => "general",
    () => {},
    (counts) => {
      for (const [key, n] of counts) countsSeen.set(key, n);
    },
    () => 0,
    () => 0,
    () => 0,
  );
  return {
    api,
    box,
    run(query) {
      box.value = query;
      api.paintSettingsSearch();
      return countsSeen.get("general") || 0;
    },
  };
}

test("one owner: the assistant pane draws the three fields, and the General row is the pointer", () => {
  // The row is a DIRECT child of the panel: the search walks panel.children, so a row nested in chrome the
  // search does not know would not be counted (settingsRowText / paintSettingsRows in public/settings-window.js).
  assert.ok(rowAt > 0, "Settings > General carries the sweep row");
  assert.ok(rowHtml.length > 200, "and the row is not an empty husk");
  assert.match(panelHtml, /\n        <div class="settings-row settings-gap" id="general-sweep-row"/, "the sweep row sits directly in the General panel");
  assert.match(rowHtml, /id="general-sweep"/, "with the block its painter fills");
  for (const word of ["sweep", "floor", "ceiling", "backoff"]) {
    assert.ok(rowHtml.toLowerCase().includes(word), `the row's own markup carries "${word}"`);
    assert.ok(rowHtml.toLowerCase().split(word).length > 2, `"${word}" appears in more than one place (text and tooltips)`);
  }
  // The float's settings pane draws the three, through a small helper of its own (the seam a daily clock extends):
  // inputs, one save for all three, and the group's own error line.
  assert.match(assistantSrc, /function sweepCadenceFieldsHtml\(/, "the pane draws them from their own helper");
  assert.match(assistantSrc, /as-sweep-min-/, "the floor input is the pane's");
  assert.match(assistantSrc, /as-sweep-max-/, "and the ceiling input");
  assert.match(assistantSrc, /as-sweep-back-/, "and the backoff input");
  assert.match(assistantSrc, /data-as-sweepsave/, "with the pane's own save button");
  assert.match(assistantSrc, /as-sweep-err/, "and its own error line");
  // Its heartbeat stays beside them, plainly the unconditional standing wake and not a second interval.
  assert.match(assistantSrc, /as-cad-\$\{esc\(n\)\}/, "the heartbeat is still the pane's");
  assert.match(assistantSrc, /heartbeat/, "and it is named the heartbeat");
  // The page draws them once, in the pane - never a second copy in the static markup or the window.
  assert.doesNotMatch(html, /as-sweep-min|as-sweep-max|as-sweep-back/, "the page draws no sweep inputs outside the pane");
  assert.doesNotMatch(windowSrc, /gsweep-min|gsweep-max|gsweep-backoff/, "the window draws no sweep inputs");
  assert.doesNotMatch(windowSrc, /data-gsweep-save/, "and no save for them");
  assert.doesNotMatch(windowSrc, /function saveGeneralSweep\(|function initGeneralSweep\(/, "the old window-side save and its wiring are gone");
  // The window keeps the pointer path: the painter, the tab repaint, and the app boot calling it.
  assert.match(windowSrc, /function paintGeneralSweep\(/, "the window owns the pointer painter");
  assert.match(windowSrc, /if \(key === "general"\) paintGeneralSweep\(\)/, "the block repaints when its tab opens");
  assert.match(windowSrc, /Its cadence/, "and the pointer names where the fields are edited");
  assert.match(appSrc, /paintGeneralSweep\(\);/, "the app boots the pointer painter");
  assert.doesNotMatch(appSrc, /initGeneralSweep\(\);/, "and no longer boots a press listener that cannot fire");
});

test("the settings search finds the row by sweep, floor, ceiling and backoff", () => {
  const sweep = rowStub(rowHtml);
  const other = rowStub('<div class="settings-row">Panel font</div>');
  const page = searchPage([
    { key: "general", children: [sweep, other] },
    { key: "display", children: [] },
  ]);
  for (const word of ["sweep", "floor", "ceiling", "backoff"]) {
    const hits = page.run(word);
    assert.ok(!sweep.classes.has("search-hidden"), `"${word}" keeps the sweep row`);
    assert.ok(other.classes.has("search-hidden"), `"${word}" filters a row that does not carry it`);
    assert.equal(hits, 1, `"${word}" counts one row on General`);
  }
  // The control: a word the row does not carry filters it out like any other row.
  const hits = page.run("zzz-a-word-nobody-typed");
  assert.ok(sweep.classes.has("search-hidden"), "a word the row does not carry filters it");
  assert.equal(hits, 0);
});

test("the pointer line names the pane, and draws no input", () => {
  const region = sliceRegion(windowSrc, "settings > general: where the queue sweep's cadence went");
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const api = new Function("esc", `${region}; return { sweepLineHtml };`)(esc);
  // A line carries the assistant's name and points at where the three fields are edited.
  const stored = api.sweepLineHtml({ id: "assistant-2", name: "Assistant #2", queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 2 });
  assert.match(stored, /data-sweep-line="assistant-2"/);
  assert.match(stored, /Assistant #2/);
  assert.match(stored, /Its cadence/);
  assert.match(stored, /floor 30 minutes, ceiling 180 minutes, backoff 1\.00/);
  // ...and draws no input, no save and no per-line note: nothing here can hold a half-typed number.
  assert.doesNotMatch(stored, /<input/);
  assert.doesNotMatch(stored, /data-gsweep-save/);
  assert.doesNotMatch(stored, /gsweep-note/);
  // A missing record still paints a line rather than throwing - the payload can be partial.
  const bare = api.sweepLineHtml({});
  assert.match(bare, /data-sweep-line=""/);
  // The save lives in the pane now, and it posts the three fields the route reads (`/api/assistant/profile`).
  assert.match(assistantSrc, /queueSweepMinMinutes: boxValue\("min"\)/);
  assert.match(assistantSrc, /queueSweepMaxMinutes: boxValue\("max"\)/);
  assert.match(assistantSrc, /queueSweepBackoff: boxValue\("back"\)/);
});
