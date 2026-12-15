// THE SWEEP'S FLOOR, CEILING AND BACKOFF LIVE IN SETTINGS > GENERAL (reader correction 2026-12-15, row 1110).
//
// The three fields were drawn only in the assistant float's own pane, and the reader failed to find them there
// twice: the Settings window's search walks THIS window's panels (SETTINGS_SEARCH_ID, paintSettingsRows in
// public/settings-window.js), so a control the window never draws is a control the search cannot see. This file
// pins the facts that make the move safe:
//
//   1. ONE OWNER. The General panel carries the row and the block its painter fills (one line per assistant);
//      the assistant float no longer draws the three inputs, their save button or their error line - the pane
//      points at Settings > General instead. No third state exists where both draw them.
//
//   2. THE WORDS THE READER TYPES ARE IN THE ROW. sweep, floor, ceiling and backoff all appear in the row's own
//      text and tooltips, so the settings search finds it even before the block is painted; the search's own
//      function (sliced out of the window script and driven against a row built from the real markup) keeps the
//      row for each of those words and filters it for a word it does not carry.
//
//   3. A LINE SHOWS THE STORED NUMBER OR NOTHING. One line per assistant is built from the assistant payload the
//      page already reads (state/assistants/<id>/settings.json); an assistant with nothing stored shows empty
//      boxes whose placeholders name the defaults (30 / 180 / 1.00), because an empty box on save clears the
//      key rather than freezing a number.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceRegion } from "../tools/panel-testkit.mjs";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const assistantSrc = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8").replace(/\r/g, "");
const windowSrc = readFileSync(new URL("../public/settings-window.js", import.meta.url), "utf8").replace(/\r/g, "");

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

test("one owner: the General row exists, and the assistant pane no longer draws the three fields", () => {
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
  // The float's settings pane draws none of the three: no inputs, no save, no error line.
  const code = assistantSrc.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(code, /as-sweep-min|as-sweep-max|as-sweep-back/, "the float draws no sweep number inputs");
  assert.doesNotMatch(code, /asSweepsave|data-as-sweepsave/, "and no save button for them");
  assert.doesNotMatch(code, /as-sweep-err/, "and no error line for a save that cannot happen there any more");
  assert.doesNotMatch(html, /as-sweep-min|as-sweep-max|as-sweep-back/, "the page draws them once, in the window");
  // Its own wake cadence is untouched, and the pane says where the three went.
  assert.match(code, /as-cad-\$\{esc\(n\)\}/, "the standing wake is still the pane's");
  assert.match(assistantSrc, /Settings &gt; General/, "the pane points at where the fields live now");
  // The window owns the whole path: the painter, the save, the tab repaint, the delegated press.
  assert.match(windowSrc, /function paintGeneralSweep\(/, "the window owns the painter");
  assert.match(windowSrc, /function saveGeneralSweep\(/, "and the save");
  assert.match(windowSrc, /if \(key === "general"\) paintGeneralSweep\(\)/, "the block repaints when its tab opens");
  assert.match(windowSrc, /data-gsweep-save/, "the press is delegated from the block");
  assert.match(windowSrc, /queueSweepMinMinutes: boxValue\(/, "and the save posts the three profile fields");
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

test("a line shows the stored number, or an empty box whose placeholder names the default", () => {
  const region = sliceRegion(windowSrc, "settings > general: the queue sweep's cadence");
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const api = new Function("esc", `${region}; return { sweepLineHtml };`)(esc);
  // A stored cadence paints the reader's numbers.
  const stored = api.sweepLineHtml({ id: "assistant-2", name: "Assistant #2", queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 2 });
  assert.match(stored, /data-sweep-line="assistant-2"/);
  assert.match(stored, /id="gsweep-min-2" value="30"/);
  assert.match(stored, /id="gsweep-max-2" value="240"/);
  assert.match(stored, /id="gsweep-backoff-2" value="2"/);
  assert.match(stored, /data-gsweep-save="assistant-2"/);
  // An assistant with nothing stored shows empty boxes, and the placeholders are the defaults.
  const fresh = api.sweepLineHtml({ id: "assistant-5", name: "Director" });
  assert.match(fresh, /id="gsweep-min-5" value="" placeholder="30"/);
  assert.match(fresh, /id="gsweep-max-5" value="" placeholder="180"/);
  assert.match(fresh, /id="gsweep-backoff-5" value="" placeholder="1.00"/);
  // A missing record still paints a line rather than throwing - the payload can be partial.
  const bare = api.sweepLineHtml({});
  assert.match(bare, /data-sweep-line=""/);
  // The save names the fields the route reads (`/api/assistant/profile` in server.js).
  assert.match(windowSrc, /queueSweepMaxMinutes: boxValue\(/);
  assert.match(windowSrc, /queueSweepBackoff: boxValue\(/);
});
