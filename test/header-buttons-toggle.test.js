// Every topbar button except Settings has one show/hide switch, and off means ABSENT.
//
// WHY THIS FILE EXISTS. The header used to decide for the reader which controls existed: Assistant, Clarify,
// Collisions, Permissions, Deliverables, Review and Collapse all were always drawn, while Active agents already had
// a Settings switch. Row #833 asks for the same switch on every other button, Reviews shipping OFF for a fresh
// profile, and a hidden button leaving no gap and owning no shortcut. The keys, defaults and one show decision live
// in public/core/header-buttons.js, and this file asks that module by name so a default cannot be a value one call
// site assumes and another contradicts.
//
// WHAT IT PINS
//
//   1. THE SET: one switch per topbar button except Settings, with the Active agents switch left to its own module.
//   2. THE DEFAULTS: on for every button except Review, which ships OFF; a stored choice wins either way.
//   3. HIDDEN MEANS ABSENT: apply() writes `hidden` on every control, and the sheet removes a hidden child of
//      .controls from the flex row, so the bar leaves no gap where the button was.
//   4. THE SHORTCUTS are gated by the same switch: A and Ctrl+Shift+A for Assistant, Ctrl+Shift+Q for Hot Agent
//      search, D for Deliverables. A hidden button's chord returns before it acts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

await import("../public/core/header-buttons.js");
const hb = globalThis.wtHeaderButtons;

const storage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    dump: () => Object.fromEntries(map),
  };
};

const html = read("public/index.html");
const app = read("public/app.js");
const assistant = read("public/assistant.js");
const chrome = read("public/chrome.css");

test("one switch per topbar button except Settings, and Active agents keeps its own", () => {
  const bar = /<header class="topbar">[\s\S]*?<\/header>/.exec(html);
  assert.ok(bar, "the topbar is still in index.html");
  const ids = [...bar[0].matchAll(/<button\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(
    ids,
    [
      "btn-top-stats",
      "btn-assistant",
      "btn-hot",
      "ha-search-open",
      "btn-clarify",
      "btn-collisions",
      "btn-permissions",
      "btn-deliver",
      "btn-bugs",
      "btn-review",
      "btn-review-all",
      "btn-settings",
      "btn-collapse-all",
    ],
    "the bar's controls are the set this switch list is built from",
  );
  // THE CHEVRON IS NOT A HEADER BUTTON A READER HIDES (queue row 1391). It is the door to the bar's eleven facts: what
  // is behind it is decided by the checkboxes in Settings > Display > Header bar, one per fact, and with every fact
  // switched off the bar keeps this button by design - so a General switch here would offer a reader the one state the
  // row forbids, an empty bar with no way back to the facts.
  const switched = ids.filter((id) => id !== "btn-settings" && id !== "btn-hot" && id !== "btn-top-stats");
  assert.deepEqual(hb.BUTTONS.map((b) => b.id), switched, "every button but Settings and the Active bolt has a spec");
  assert.ok(!hb.BUTTONS.some((b) => b.id === "btn-hot"), "Active agents is not duplicated: its own module owns that key");
  assert.ok(!hb.BUTTONS.some((b) => b.id === "btn-top-stats"), "the facts chevron owns no General switch: Display > Header bar is its list");

  for (const spec of hb.BUTTONS) {
    const box = html.match(new RegExp(`<input id="general-header-${spec.key}" type="checkbox" data-header-toggle="${spec.id}">`));
    assert.ok(box, `Settings > General carries the switch for ${spec.id}`);
    assert.doesNotMatch(box[0], /\bchecked\b/, `${spec.id}'s box is painted from storage, not hard-coded checked`);
  }
  assert.match(html, /id="header-buttons-row"[\s\S]*?Header buttons/, "the switches sit under one named block");
});

test("every switch is ON by default except Review, which ships OFF", () => {
  for (const spec of hb.BUTTONS) {
    assert.equal(hb.read(null, spec.id), spec.id === "btn-review" ? false : true, `${spec.id}'s default`);
    assert.equal(hb.on(spec.id, storage()), spec.id === "btn-review" ? false : true, `${spec.id}'s default with empty storage`);
  }
});

test("a stored choice wins for every switch, one way only", () => {
  for (const spec of hb.BUTTONS) {
    const key = hb.keyOf(spec.id);
    assert.equal(key, `wtgui.header.${spec.key}`, `${spec.id} owns one key`);
    for (const word of ["1", "true", "on", " TRUE "]) {
      assert.equal(hb.read(storage({ [key]: word }), spec.id), true, `${spec.id}: ${JSON.stringify(word)} is on`);
    }
    for (const word of ["0", "false", "off", " OFF "]) {
      assert.equal(hb.read(storage({ [key]: word }), spec.id), false, `${spec.id}: ${JSON.stringify(word)} is off`);
    }
    // Unreadable or unknown values are the DEFAULT, never guessed on.
    assert.equal(hb.read(storage({ [key]: "header" }), spec.id), spec.def, `${spec.id}: an unknown word is its default`);
    assert.equal(
      hb.read(
        {
          getItem: () => {
            throw new Error("private mode");
          },
        },
        spec.id,
      ),
      spec.def,
      `${spec.id}: a browser that refuses storage answers the default`,
    );
  }
  // The exact case the row names: Review's stored choice still wins over its OFF default.
  assert.equal(hb.read(storage({ "wtgui.header.review": "1" }), "btn-review"), true);
});

test("hidden means not drawn: apply writes the attribute on every static control", () => {
  const els = new Map(hb.BUTTONS.map((b) => [b.id, { hidden: false }]));
  const doc = { getElementById: (id) => els.get(id) || null };
  const off = storage(Object.fromEntries(hb.BUTTONS.map((b) => [hb.keyOf(b.id), "0"])));
  const applied = hb.apply(off, doc);
  const managed = hb.BUTTONS.filter((b) => b.managed).map((b) => b.id);
  assert.deepEqual(applied.map((a) => a.id), hb.BUTTONS.map((b) => b.id).filter((id) => !managed.includes(id)), "one reading per static control");
  for (const id of applied.map((a) => a.id)) {
    assert.equal(els.get(id).hidden, true, `${id} is absent when its switch is off`);
    assert.equal(hb.hidden(id, off), true, `${id}'s decision agrees with the paint`);
  }
  // A managed control (Mark all reviewed) is still ABSENT by decision; its own painter applies it with the extra
  // condition that the lane has rows and the filter is on.
  for (const id of managed) assert.equal(hb.hidden(id, off), true, `${id} is absent when its switch is off`);
  // And ON puts every static control back without touching the others.
  const on = storage(Object.fromEntries(hb.BUTTONS.map((b) => [hb.keyOf(b.id), "1"])));
  hb.apply(on, doc);
  for (const b of hb.BUTTONS) if (!b.managed) assert.equal(els.get(b.id).hidden, false, `${b.id} is drawn when its switch is on`);
});

test("a hidden button leaves no gap in the flex row", () => {
  assert.match(chrome, /\.topbar \.controls > \[hidden\] \{ display: none !important; \}/, "a hidden header control is out of the row");
  assert.match(app, /wtHeaderButtons\.apply\(localStorage, document\)/, "the page applies the module's switches at load");
  assert.match(app, /data-header-toggle/, "and the Settings rows are wired through the one change handler");
});

test("the shortcuts are gated by the switch the hidden button owns", () => {
  // The four chords a header control owns. Each branch asks the same module the paint does before it acts.
  assert.match(app, /if \(!headerButtonOn\("btn-deliver"\)\) return;/, "D is inert while Deliverables is hidden");
  assert.match(assistant, /if \(!headerButtonOn\("ha-search-open"\)\) return;/, "Ctrl+Shift+Q is inert while the Hot Agent search is hidden");
  const assistantGates = assistant.match(/if \(!headerButtonOn\("btn-assistant"\)\) return;/g) || [];
  assert.equal(assistantGates.length, 2, "both Assistant chords (A and Ctrl+Shift+A) ask the switch");
  // The other header controls own no bare-key chord: Settings keeps Ctrl+, and Ctrl+[ is the board's own fold
  // gesture, not Collapse all's button key. The page still names those in the commit body so the reader knows.
  assert.doesNotMatch(app, /btn-collapse-all"\)\) return/, "the fold chord is not the Collapse all button's key");
});
