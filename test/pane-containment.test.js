import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readStyleSheets } from "./style-sheets.js";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const raw = readStyleSheets();
const css = raw.replace(/\/\*[\s\S]*?\*\//g, "");

// The pane's transcript cards are the only surface this row contains: a keystroke that grows the composer below
// them must not re-lay-out or repaint a turn above it. The rule is scoped to the docked Chat pane's own turns, so
// the board's cards, a maximized console and a subagent console keep the layout they had.
const CARD = '.as-subpane[data-subpane="chat"] > .job > .job-body > .turn';

function ruleBody(selector) {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `no rule for ${selector}`);
  const open = css.indexOf("{", at);
  const close = css.indexOf("}", open);
  return css.slice(open + 1, close);
}

test("the assistant pane's cards carry containment, and only that pane's cards do", () => {
  const body = ruleBody(CARD);
  assert.match(body, /contain:\s*layout\s+paint\s+style;/, "each turn is its own layout and paint box");
  assert.match(body, /content-visibility:\s*auto;/, "an offscreen turn is skipped, not painted");
  assert.match(body, /contain-intrinsic-size:\s*auto\s+56px;/, "and the scroller keeps a remembered height");
  // Scoped: the global `.turn` rule must not carry containment, or the board's cards would be skipped too.
  const turn = css.match(/\n\.turn \{([^}]*)\}/);
  assert.ok(turn, "the turn's base rule is gone");
  assert.doesNotMatch(turn[1], /contain|content-visibility/, "containment is the pane's, not every turn's");
  assert.doesNotMatch(css, /\n\.job-body > \.turn \{[^}]*content-visibility/, "the board's turn rule stays as it was");
});

test("containment adds no restyle: the card's box, ink and flow are untouched", () => {
  const body = ruleBody(CARD);
  for (const property of ["display", "flex", "height", "min-height", "max-height", "margin", "padding", "border", "background", "color", "font", "box-shadow", "overflow"]) {
    assert.doesNotMatch(body, new RegExp(`(^|[\\s;{])${property}\\s*:`), `${property} is not containment`);
  }
});

test("the composer stays sticky at the pane's foot and is not inside a contained card", () => {
  const replyRule = css.match(/\n\.as-subpane\[data-subpane="chat"\] > \.job > \.job-body > \.reply \{([^}]*)\}/);
  assert.ok(replyRule, "the composer's sticky rule is gone");
  assert.match(replyRule[1], /position:\s*sticky/, "the reply box is still pinned to the scrollport");
  assert.match(replyRule[1], /bottom:\s*0/, "and pinned at its foot");
  // The composer is a sibling of the turns, never a descendant: containment on a turn must not clip it.
  const body = ruleBody(CARD);
  assert.doesNotMatch(body, /reply/, "the composer must not be swept into a card's containment");
});

test("the sheet that owns the turns is loaded before the pane's layout sheet", () => {
  const turns = html.indexOf('href="/console-turns.css"');
  const pipeline = html.indexOf('href="/pipeline.css"');
  assert.ok(turns >= 0 && pipeline >= 0, "both sheets are linked");
  assert.ok(turns < pipeline, "the turn rules load before the pane layout that reads them");
});
