// THE SWEEP'S ONE INTERVAL CONTROL AND ITS ONE WRITER: the three fields are drawn - and written - in Settings >
// General's sweep row, and the assistant float draws the clock those numbers make, read-only (reader rows 1110,
// 1111 and 1112, 2026-12-15).
//
// Row 1110 moved the three fields from the float into Settings > General so the settings search could find them.
// Row 1111 settled the clock question ("is it either the sweep backoff OR the cadence? why do we get both
// settings?"): the sweep's floor, ceiling and backoff ARE the one interval control, and the wake-every field is
// deliberately drawn as the unconditional heartbeat only. Row 1112 settles PANE OWNERSHIP, which had flipped
// with 1111: ONE WRITER PER KEY, and it is the Settings > General row - the row the search finds - while the
// float shows the values read-only with the line naming the writer. This file pins the facts that make that safe:
//
//   1. ONE OWNER. The General row draws the three inputs, their save button and their per-row note; the float's
//      "Its cadence" group draws the clock read-only from `sweepCadenceFieldsHtml` and carries NO input, NO save
//      and NO error line for the three keys. No third state exists where both draw a writer.
//
//   2. THE WORDS THE READER TYPES ARE IN THE ROW. sweep, floor, ceiling and backoff all appear in the row's own
//      markup (text and tooltips), so the settings search finds it; the search's own function (sliced out of the
//      window script and driven against a row built from the real markup) keeps the row for each of those words
//      and filters it for a word it does not carry.
//
//   3. THE WRITER WRITES. `sweepLineHtml` draws one row per assistant off the payload the page already reads
//      (state/assistants/<id>/settings.json) and `saveGeneralSweep` posts all three fields - an emptied box as
//      null, so its key is removed and the default reads back - through the same profile route the float's
//      heartbeat uses; the route's refusal is drawn beside the row that asked.
//
//   4. THE GUARD. One test below scans BOTH panes' sources for each of the three keys and FAILS if more than one
//      pane carries a writer for any of them, and fails if the writer is not the General row. A second writer
//      added to the float - the state row 1111 left behind - is exactly the failure it names.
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

test("one owner: the General row draws the three fields, and the float draws the clock read-only", () => {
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
  // The WRITER lives here: the three inputs, one save for all three, and the per-row note it answers on.
  assert.match(windowSrc, /function sweepLineHtml\(/, "the window draws the rows from their own helper");
  assert.match(windowSrc, /gsweep-min-/, "the floor input is the row's");
  assert.match(windowSrc, /gsweep-max-/, "and the ceiling input");
  assert.match(windowSrc, /gsweep-backoff-/, "and the backoff input");
  assert.match(windowSrc, /data-gsweep-save/, "with the row's own save button");
  assert.match(windowSrc, /gsweep-note-/, "and its own note line");
  assert.match(windowSrc, /function saveGeneralSweep\(/, "one save posts the three fields");
  assert.match(windowSrc, /function initGeneralSweep\(/, "wired once, for every row's Save");
  // The float draws the CLOCK those numbers make, read-only, and says where the writer is. No input, no save,
  // no error line for the three keys: a second writer is exactly what this row removes.
  assert.match(assistantSrc, /function sweepCadenceFieldsHtml\(/, "the pane draws the clock from its own helper");
  assert.match(assistantSrc, /data-as-sweepclock/, "the clock line names itself");
  assert.match(assistantSrc, /read-only/, "and says it is read-only");
  assert.match(assistantSrc, /Settings &gt; General/, "and names the pane that writes it");
  assert.doesNotMatch(assistantSrc, /as-sweep-min-|as-sweep-max-|as-sweep-back-/, "the float draws no sweep inputs");
  assert.doesNotMatch(assistantSrc, /data-as-sweepsave/, "and no sweep save button");
  assert.doesNotMatch(assistantSrc, /as-sweep-err/, "and keeps no sweep error line");
  // Its heartbeat stays beside them, plainly the unconditional standing wake and not a second interval.
  assert.match(assistantSrc, /as-cad-\$\{esc\(n\)\}/, "the heartbeat is still the pane's");
  assert.match(assistantSrc, /heartbeat/, "and it is named the heartbeat");
  // The page draws no sweep inputs in static markup either - the rows are painted from the payload.
  assert.doesNotMatch(html, /as-sweep-min|as-sweep-max|as-sweep-back/, "the page draws no sweep inputs outside the pane");
  assert.doesNotMatch(html, /gsweep-min|gsweep-max|gsweep-backoff/, "and none in the static General row");
  // The app wires the writer's listener at boot and keeps painting the block from the payload. The boot statement
  // moved with the Settings Display band (cut 11) into public/settings-display.js, which index.html loads after
  // settings-window.js and before app.js; paintGeneralSweep(); stays in app.js because its callee paints from that
  // file's own `state` literal. Read the page's two files for the boot, and app.js for the paint.
  const displaySrc = readFileSync(new URL("../public/settings-display.js", import.meta.url), "utf8").replace(/\r/g, "");
  const bootPages = `${appSrc}\n${displaySrc}`;
  // Anchored to its own line: the boot is a STATEMENT, and a comment that mentions the call must not satisfy the pin
  // (settings-display.js's own banner names it in prose three hundred lines above the call).
  assert.match(bootPages, /^\s*initGeneralSweep\(\);\s*$/m, "the app boots the writer's press listener");
  assert.match(appSrc, /paintGeneralSweep\(\);/, "and paints the block");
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

test("the row draws the three inputs and the save, and the save posts all three through the profile route", async () => {
  const region = sliceRegion(windowSrc, "settings > general: the queue sweep's cadence");
  const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  // The row's markup, from the page's own helper: values open on the stored numbers, an empty box names its
  // default, and the three are saved by ONE press that names the assistant it writes.
  const render = new Function("esc", `${region}; return { sweepLineHtml, saveGeneralSweep };`)(esc);
  const stored = render.sweepLineHtml({ id: "assistant-2", name: "Assistant #2", queueSweepMinMinutes: 30, queueSweepMaxMinutes: 240, queueSweepBackoff: 1.5 });
  assert.match(stored, /data-sweep-line="assistant-2"/);
  assert.match(stored, /Assistant #2/);
  assert.match(stored, /id="gsweep-min-2"[^>]*value="30"/, "the floor opens on the stored number");
  assert.match(stored, /id="gsweep-max-2"[^>]*value="240"/, "the ceiling beside it");
  assert.match(stored, /id="gsweep-backoff-2"[^>]*value="1\.5"/, "and the backoff");
  assert.match(stored, /data-gsweep-save="assistant-2"/, "saved through its own button, naming the assistant");
  assert.match(stored, /id="gsweep-note-2"/, "with its own note line");
  const bare = render.sweepLineHtml({});
  assert.match(bare, /id="gsweep-min-"[^>]*value=""[^>]*placeholder="30"/, "an empty floor box names its default");
  assert.match(bare, /id="gsweep-max-"[^>]*placeholder="180"/, "and the ceiling its own");
  assert.match(bare, /id="gsweep-backoff-"[^>]*placeholder="1\.00"/, "and the backoff its own");

  // The save itself, driven with stubs: one POST of all three fields, an emptied box as null.
  function writerApi({ values = {}, fetchImpl = null } = {}) {
    const notes = new Map();
    const calls = [];
    const document = {
      getElementById: (id) => {
        if (String(id).startsWith("gsweep-note-")) {
          if (!notes.has(id)) notes.set(id, { className: "settings-sweep-note", textContent: "" });
          return notes.get(id);
        }
        return id in values ? { value: values[id] } : null;
      },
      activeElement: null,
    };
    const apiFetch = async (url, init, opts) => {
      calls.push({ url, init, opts });
      return fetchImpl ? fetchImpl(url, init) : { ok: true, status: 200, json: async () => ({ assistant: { assistants: [] } }) };
    };
    const api = new Function("esc", "apiFetch", "document", "window", `${region}; return { sweepLineHtml, saveGeneralSweep };`)(esc, apiFetch, document, {});
    return { api, calls, notes };
  }

  const written = writerApi({ values: { "gsweep-min-2": "15", "gsweep-max-2": "", "gsweep-backoff-2": "1.05" } });
  await written.api.saveGeneralSweep("assistant-2");
  assert.equal(written.calls.length, 1, "one press is one POST");
  assert.equal(written.calls[0].url, "/api/assistant/profile", "through the profile route the heartbeat beside it uses");
  assert.deepEqual(
    JSON.parse(written.calls[0].init.body),
    {
      assistantId: "assistant-2",
      queueSweepMinMinutes: 15,
      queueSweepMaxMinutes: null,
      queueSweepBackoff: 1.05,
    },
    "all three fields travel, and an emptied box is sent as null so its key is removed",
  );
  assert.match(written.notes.get("gsweep-note-2").textContent, /^saved - the sentry reads these on its next pass/, "the note answers on the row");

  // A box holding something that is not a number is caught before the route: nothing is sent.
  const notNumber = writerApi({ values: { "gsweep-min-2": "abc" } });
  await notNumber.api.saveGeneralSweep("assistant-2");
  assert.equal(notNumber.calls.length, 0, "nothing was sent");
  assert.match(notNumber.notes.get("gsweep-note-2").textContent, /queueSweepMinMinutes must be a number - nothing was saved/);

  // The route's refusal is drawn beside the row that asked, verbatim.
  const refused = writerApi({
    values: { "gsweep-backoff-2": "1.234" },
    fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: "queueSweepBackoff must be a number from 1.00 to 10.00 with at most two decimals - got 1.234" }) }),
  });
  await refused.api.saveGeneralSweep("assistant-2");
  assert.equal(refused.notes.get("gsweep-note-2").className, "settings-sweep-note bad");
  assert.match(refused.notes.get("gsweep-note-2").textContent, /queueSweepBackoff must be a number from 1\.00 to 10\.00 with at most two decimals - got 1\.234/);
});

// ---- the guard: ONE writer per key, and a failure the moment there are two --------------------------------

// A "writer" for a key is the write-shaped occurrence of its name - `key:` as an object property posted to the
// profile route. The float's read-only display names the keys without assigning them (`rec?.queueSweepMinMinutes`),
// which is why the colon is the tell. This is deliberately source-level: the two panes are two scripts, and the
// only thing that can drift between them is whether both carry the write.
const WRITER_PATTERN = {
  queueSweepMinMinutes: /queueSweepMinMinutes\s*:/,
  queueSweepMaxMinutes: /queueSweepMaxMinutes\s*:/,
  queueSweepBackoff: /queueSweepBackoff\s*:/,
};

function writersFor(key, floatSrc = assistantSrc, settingsSrc = windowSrc) {
  return [
    [floatSrc, "public/assistant.js"],
    [settingsSrc, "public/settings-window.js"],
  ]
    .filter(([src]) => WRITER_PATTERN[key].test(src))
    .map(([, name]) => name);
}

test("one writer per sweep key - the Settings > General row - and a test that fails if both panes write any of them", () => {
  for (const key of Object.keys(WRITER_PATTERN)) {
    assert.deepEqual(writersFor(key), ["public/settings-window.js"], `${key} has exactly one writer, the Settings > General row`);
    assert.doesNotMatch(assistantSrc, WRITER_PATTERN[key], `the float's read-only display is not a writer for ${key}`);
  }
  // The failure this guard exists for: a float that carries the write too. Fed main's own save line - the state
  // row 1111 left behind - the checker must fail, not pass with a shrug.
  const floatWritesToo = [
    "const patch = {",
    '  queueSweepMinMinutes: boxValue("min"),',
    '  queueSweepMaxMinutes: boxValue("max"),',
    '  queueSweepBackoff: boxValue("back"),',
    "};",
  ].join("\n");
  for (const key of Object.keys(WRITER_PATTERN)) {
    assert.throws(
      () => assert.deepEqual(writersFor(key, floatWritesToo), ["public/settings-window.js"]),
      `a second writer in the float fails the check for ${key}`,
    );
  }
});
