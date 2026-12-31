// THE FOUR CARD CONTROLS LIVE IN THE CARD'S HEAD (row 1138).
//
// The reader circled one initiative card and named the move: edit, up, down and archive belong in the card's TOP row,
// right-justified, as SYMBOLS only, in that order - not an arrow pair at the front of the facts row and the words Edit
// and Archive at its end. This file pins the halves that a later edit could quietly undo, with no browser involved
// (the rendered proof is tools/capture-initiatives-card-controls.mjs):
//
//   1. THE MARKUP: one group inside `.init-head`, after the title button, FIVE controls in the order prompts, edit, up,
//      down, archive, drawn on every card open or folded, with no words on ANY of the five faces and every data-* key
//      intact. The prompts button (queue row 1618) is the group's fifth and first member: it is the card's own door to
//      the pre-written prompts, and since row 1756 its face is ONE memo emoji on the wave rows' own 22px box - the
//      reader circled the word "prompts" standing in a row of four glyphs, so the word moved into the aria-label and
//      the title, which is the only place a screen reader reads it from. It is NEVER disabled - reading a prompt and
//      sending a message is not a write on the map.
//   2. THE NAMES: each button keeps an aria-label AND a title carrying its sentence, so the symbol is never the only
//      carrier of what the press does.
//   3. THE RULES: up disabled at the first place, down at the last, both disabled while pinned, edit while the form is
//      already open, archive while the tier blocks writes - exactly the rules the old controls carried.
//   4. THE FACTS ROW: none of the five is still drawn there, and the old word buttons and arrow pair are gone.
//   5. THE SHEET: the group never shrinks (`flex: 0 0 auto`), its buttons are the wave rows' 22px control, and the
//      narrow pane wraps the group to its own top line so the title keeps the width it has today.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";

const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const lane = readFileSync(new URL("../public/core/waves-lane.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const sheet = readStyleSheets();

// The group's own template, and the card's return block around it.
const acts = sliceBetween(assistant, "const headActsHtml = `", "const fold = (name)", "the card's control group");
const card = sliceBetween(assistant, '<article class="as-group init-card', "</article>", "the initiative card");
const head = sliceBetween(card, '<div class="init-head">', "${descHtml}", "the card's head");
const chips = sliceBetween(card, '<div class="init-chips">', "</div>", "the facts row");

// One button per data key, in document order: the attribute the press, the focus restore and the route all key on.
const KEYS = ["data-init-prompt", "data-init-edit", "data-init-up", "data-init-down", "data-init-archive"];
const order = KEYS.map((key) => acts.indexOf(`${key}=`));
const buttons = [...acts.matchAll(/<button[\s\S]*?<\/button>/g)].map((m) => m[0]);
// BY KEY, NEVER BY POSITION: the disabled rules below name the control they are about, so a sixth control in the group
// cannot silently shift the four this file pins onto each other's assertions.
const byKey = Object.fromEntries(KEYS.map((key) => [key, buttons.find((b) => b.includes(`${key}=`)) || ""]));

test("the group holds the five controls in the order prompts, edit, up, down, archive", () => {
  assert.equal(buttons.length, 5, `five controls, not ${buttons.length}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, "the keys are written in the asked order");
  buttons.forEach((button, i) => assert.ok(button.includes(`${KEYS[i]}=`), `button ${i + 1} routes ${KEYS[i]}`));
  assert.equal(buttons[0], byKey["data-init-prompt"], "the prompts button is the group's first control");
});

test("the group sits in the head, after the title button, so a press on a control never folds the card", () => {
  assert.ok(head.includes("${headActsHtml}"), "the head draws the group");
  const toggle = head.indexOf("data-init-card-toggle");
  assert.ok(toggle >= 0 && head.indexOf("${headActsHtml}") > toggle, "the group comes after the title button");
  // A button cannot nest inside the title button, so the two are siblings and the title takes the free width.
  assert.equal(head.split("<button").length - 1, 1, "the title button is the only button written in the head's markup");
});

test("all five are drawn on every card, open or folded", () => {
  // No `open ?` guard in the group's own template and none around it in the card: the folded title card draws the same
  // four controls as the open plate.
  assert.ok(!acts.includes("${open ?"), "the group's template never asks whether the card is open");
  assert.ok(!/\$\{open \?[^`]*headActsHtml/.test(card), "the group is not conditional on the card being open");
});

test("the five faces carry no words, and the old word buttons and arrow pair are gone", () => {
  for (const word of [">Edit<", ">Archive<", ">▲<", ">▼<", "init-order", "init-arrow", ">prompts<"]) {
    assert.ok(!card.includes(word), `${word} is not drawn by the card any more`);
  }
  // THE FOUR SYMBOLS: the markup is the whole content - one icon call between the tag and `</button>` and nothing else.
  for (const key of ["data-init-edit", "data-init-up", "data-init-down", "data-init-archive"]) {
    const button = byKey[key];
    assert.ok(button, `${key} is drawn`);
    // The tag itself carries `>=` inside a ${...}, so the tail is the anchor, not a split.
    assert.match(button, />\$\{icon\("WAVE_ICON_[A-Z]+"\)\}<\/button>$/, `button content is an icon call, not words: ${button.slice(-70)}`);
  }
  // THE FIFTH IS A PICTURE TOO (row 1756): one memo emoji says "pre-written prompts" in the same width a glyph takes,
  // and every word the face dropped lives in the aria-label and the title below - which is what a screen reader reads
  // and what a hover shows. A face-only control with neither would be a control nobody can name.
  const prompts = byKey["data-init-prompt"];
  assert.match(prompts, />📝<\/button>$/, `the prompts button's face is the memo emoji, not a word: ${prompts.slice(-70)}`);
  assert.ok(!prompts.includes("WAVE_ICON_"), "and it borrows none of the wave rows' symbols");
  const promptsName = prompts.match(/aria-label="([^"]*)"/)?.[1] || "";
  assert.ok(promptsName.includes("pre-written prompts about ${init.title}"), `the spoken name still says prompts in words: ${promptsName}`);
  assert.ok(prompts.match(/title="([^"]*)"/)?.[1].includes("pre-written prompts about ${init.title}"), "and so does the tooltip");
});

test("every button keeps its aria-label and its title", () => {
  for (const button of buttons) {
    assert.match(button, /aria-label="/, "an accessible name");
    assert.match(button, /title="/, "a tooltip");
  }
  // The two arrows keep the sentence they carried before the move, title and name alike.
  assert.ok(acts.includes("one place up, or to the top with Ctrl"), "the up arrow still promises the Ctrl jump");
  assert.ok(acts.includes("one place down, or to the bottom with Ctrl"), "and the down arrow its own");
  assert.ok(acts.includes("the words are free to change"), "the pencil keeps the edit sentence");
  assert.ok(acts.includes("nothing is detached, lost or renumbered"), "the archive box keeps the archive sentence");
});

test("the disabled rules are the ones the old controls carried", () => {
  const up = byKey["data-init-up"];
  const down = byKey["data-init-down"];
  const edit = byKey["data-init-edit"];
  const archive = byKey["data-init-archive"];
  assert.ok(up.includes("blocked || pinned || position <= 1"), "up is disabled at the first place, while pinned and while blocked");
  assert.ok(down.includes("blocked || pinned || position >= total"), "down is disabled at the last place, while pinned and while blocked");
  assert.ok(edit.includes("blocked || editing"), "edit is disabled while blocked or already open");
  assert.ok(archive.includes("${blocked ?"), "archive is disabled while blocked");
  // THE FIFTH IS NEVER DISABLED: the sheet reads the served file and the press sends a message, so no tier, no pin and
  // no open form can take the reader's prompts away - the same reason the route is not gated on the writes tier.
  const prompts = byKey["data-init-prompt"];
  assert.ok(!prompts.includes("disabled"), "the prompts button carries no disabled rule at all");
  // Both arrows keep the Ctrl gesture: the route decides the jump from the same data keys the plain press uses.
  assert.ok(assistant.includes('closest("[data-init-up], [data-init-down]")'), "the arrow press still answers the two keys");
  assert.ok(assistant.includes("const ctrl = Boolean(e.ctrlKey || e.metaKey);"), "and still reads Ctrl as the jump");
});

test("the facts row no longer carries any of the five", () => {
  for (const needle of ["data-init-edit", "data-init-up", "data-init-down", "data-init-archive", "init-order"]) {
    assert.ok(!chips.includes(needle), `${needle} is not on the facts row`);
  }
});

test("the icons are the wave rows' own, borrowed from the lane module", () => {
  for (const name of ["WAVE_ICON_PENCIL", "WAVE_ICON_UP", "WAVE_ICON_DOWN", "WAVE_ICON_ARCHIVE"]) {
    assert.ok(lane.includes(`const ${name} = `), `${name} is defined beside the wave rows' icons`);
    assert.ok(new RegExp(`\\b${name},`).test(lane.slice(lane.lastIndexOf("waveActionsHtml,"))), `${name} is exported`);
    assert.ok(acts.includes(`icon("${name}")`), `the card draws ${name}`);
  }
  // The archive glyph is a box with a lid, not the trash can: the two presses must not read as the same act.
  const archive = lane.slice(lane.indexOf("const WAVE_ICON_ARCHIVE = "), lane.indexOf("const WAVE_ICON_ARCHIVE = ") + 700);
  assert.ok(archive.includes("<path") && !archive.includes("M2.8 4.3h10.4"), "archive is its own drawing, not the trash can");
});

test("the sheet keeps the group fixed and gives the narrow pane's width back to the title", () => {
  const group = sheet.match(/#as-initiatives \.init-acts \{[^}]*\}/)?.[0] || "";
  assert.ok(group.includes("flex: 0 0 auto"), "the group never shrinks, so the title keeps a fixed loss");
  assert.ok(group.includes("display: inline-flex"), "drawn inline, as one group");
  const button = sheet.match(/#as-initiatives \.init-acts \.init-mini \{[^}]*\}/)?.[0] || "";
  assert.ok(button.includes("width: 22px"), "the wave rows' 22px control, not a larger one");
  // The title button still takes the free width, and the head no longer reserves anything for Edit.
  const title = sheet.match(/#as-initiatives \.init-head-btn \{[^}]*\}/)?.[0] || "";
  assert.ok(title.includes("flex: 1 1 auto") && title.includes("min-width: 0"), "the title takes the free width");
  const narrow = sliceBetween(sheet, "@container (max-width: 559px) {", "/* ---- THE VIEW SWITCH", "the narrow pane's block");
  assert.ok(narrow.includes("#as-initiatives .init-head { flex-wrap: wrap"), "the head wraps at the narrow pane");
  assert.ok(narrow.includes("order: -1"), "the group paints above the title, the DOM order does not move");
  assert.ok(!sheet.includes("#as-initiatives .init-order {") && !sheet.includes(".init-arrow"), "the old arrow rules are gone");
});
