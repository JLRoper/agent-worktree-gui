// THE EDIT FORM IS DRAWN UNDER THE BUTTON THAT OPENS IT (row 942).
//
// The reader's screenshot: pressing Edit opened the form at the very BOTTOM of the card, below Waves, Notes, Links,
// Assistants and History, so the thing the press asked for was out of sight below the press itself. The DOM already
// wrote the form between the chips line and the wave lane; the WIDE card is a grid, and the form had no area of its
// own, so `grid-column: 1 / -1` auto-placed it after the last named row. This file pins the three halves of the
// move, so a later edit cannot put it back at the bottom or let the press leave it unseen:
//
//   1. THE WIDE GRID: a `form` row of its own, between `chips` and `waves`, and the form's own rule places it there.
//      Every row below keeps the order it had.
//   2. THE MARKUP: the form is still written by the card, still only while Edit is open, still between the chips and
//      the wave lane, and nothing else in the card moved.
//   3. THE PRESS: it lands the form in the PANE's view (the pane alone scrolls, like the card landing it sits beside)
//      and puts the caret in the title without the browser's own focus scroll fighting it.
//
// Read out of the sheet and the two page files, with no browser, like test/initiative-chip-press.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceBetween } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";

const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const sheet = readStyleSheets();

// The wide card's own block: the @container that turns the plate into a grid.
const wideBlock = sliceBetween(sheet, "@container (min-width: 1000px) {", "/* ---- 9. THE READER'S ORDER");
const areaRows = [.../grid-template-areas:\s*([^;]+);/.exec(wideBlock)[1].matchAll(/"([^"]*)"/g)].map((m) => m[1].split(/\s+/));
const rowAt = (name) => areaRows.findIndex((names) => names.includes(name));

test("the wide card places the edit form between the chips line and the wave lane", () => {
  assert.ok(rowAt("form") >= 0, `no form row in the wide grid: ${JSON.stringify(areaRows)}`);
  assert.equal(rowAt("form"), rowAt("chips") + 1, "the form's row comes straight after the chips line");
  assert.equal(rowAt("form"), rowAt("waves") - 1, "and straight before the wave lane");
  // The form spans the plate, like every full width row under it, so the two columns do not narrow it.
  assert.deepEqual(areaRows[rowAt("form")], ["form", "form"]);
});

test("the section order under the form is the order the card always had", () => {
  assert.deepEqual(areaRows.slice(rowAt("waves")), [["waves", "waves"], ["notes", "notes"], ["links", "links"], ["assist", "assist"], ["hist", "hist"]]);
  assert.deepEqual(areaRows.slice(0, rowAt("form")), [["head", "head"], ["desc", "side"], ["chips", "side"]]);
});

test("the form's own rule is the only one that names the new area, and it still spans both columns", () => {
  const placements = [...sheet.matchAll(/grid-area:\s*form\b/g)];
  assert.equal(placements.length, 1, "one rule places the form in its area");
  assert.ok(wideBlock.includes("#as-initiatives .init-card > .init-form { grid-area: form; grid-column: 1 / -1; }"));
  // The wave line's own rules are untouched by this move: no rule here restyles the lane or its cards.
  assert.ok(!/grid-area:\s*form[\s\S]{0,200}init-wave/.test(sheet));
});

test("the card still writes the form between the chips and the wave lane, and only while Edit is open", () => {
  const card = sliceBetween(assistant, "function initCardHtml(init, at = 0, count = 1) {", "function initArchivedCardHtml");
  const editBlock = sliceBetween(card, "const editHtml = editing", "// THE DESCRIPTION, IN ITS THREE DRAWINGS");
  assert.ok(editBlock.includes('data-init-editform="${esc(init.id)}"'), "the form still carries the id the press lands on");
  assert.ok(editBlock.includes("data-init-save=") && editBlock.includes("data-init-cancel=\"edit\""), "Save words and Cancel are still the form's own controls");
  const form = card.indexOf("${editHtml}");
  const waves = card.indexOf("${wtWavesLane.laneHtml(");
  const chips = card.indexOf('<div class="init-chips">');
  assert.ok(form > chips, "the form is written after the chips line");
  assert.ok(waves > form, "and before the wave lane");
  // `editing` is the open state, so a closed card writes an empty string and the row collapses to nothing.
  assert.ok(card.includes("const editing = initEditId === init.id;"));
});

test("the Edit press lands the form in the pane's view and carries the caret into the title", () => {
  const handler = sliceBetween(assistant, "if (el.dataset.initEdit) {", "if (el.dataset.initAdd) {");
  assert.ok(handler.includes("landInitForm(init.id);"), "the press lands the form it just opened");
  assert.ok(handler.includes("?.focus({ preventScroll: true })"), "the caret must not re-scroll what the landing placed");
  // NEVER scrollIntoView ON A PANE PAGE: the board behind the float would jump with it.
  assert.ok(!handler.includes("scrollIntoView"), "the press does not scroll every ancestor of the form");
  const land = sliceBetween(assistant, "function landInitForm(id) {", "// THE TAB WITH NO CARD TO LAND ON");
  assert.ok(land.includes('form.closest(".as-pane")'), "the pane is the scroller");
  assert.ok(land.includes("pane.scrollTop -= Math.ceil(top - box.top)") && land.includes("pane.scrollTop += Math.ceil(box.bottom - bottom)"), "the pane's own scrollTop is the only thing written, by the least movement that shows the form");
  assert.ok(land.includes('data-init-editform="${CSS.escape(String(id))}"'), "the landing finds the form by the id the card wrote");
});
