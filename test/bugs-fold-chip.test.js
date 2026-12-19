// The bug count is drawn on the FOLD header, so a folded project still says how many open bugs it holds (queue row
// 1285).
//
// WHY THE PLACEMENT IS THE TEST. The chip used to sit in `.project-head.meta-line`, and `section.project.collapsed`
// hides that line: a folded project lost its count, and the chip had no box to press until the project was unfolded.
// The fix is not a new renderer, it is where the one chip is emitted - so that is what this file pins, against the two
// files that decide it:
//
//   1. `projectSection` (public/board/project-order.js) emits `bugChipHtml(name)` in the FIRST head line, the one the
//      fold gesture belongs to, and not in the meta line;
//   2. it is emitted OUTSIDE the `.chips` strip, because `refreshChips` rewrites that strip and a chip inside it would
//      come back without the count;
//   3. public/board-table.css hides the meta line under `.collapsed` and nothing else the chip rides, so the folded
//      header is where it stays.
//
// The real box, the Tab reach and both widths are proved by `node tools/verify-bugs-slice.mjs`, which drives a live
// panel with the project folded at 1440 and 390.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const order = readFileSync(new URL("../public/board/project-order.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/board-table.css", import.meta.url), "utf8");

// The project section's own template: from `function projectSection` to the end of the file is too much, so cut at the
// return that builds the section and read forward to its closing tag.
function sectionTemplate() {
  const at = order.indexOf("function projectSection(");
  assert.ok(at > 0, "the project section is a function in project-order.js");
  const ret = order.indexOf("return `<section class=\"project", at);
  assert.ok(ret > at, "and it returns the section's markup");
  const end = order.indexOf("</section>`;", ret);
  assert.ok(end > ret, "which ends with its closing tag");
  return order.slice(ret, end);
}

// The slice of the template from one opening marker to the next one, so a head is read whole rather than cut at the
// chips strip's own closing tag (the bug chip is a SIBLING of that strip, still inside the head).
function between(template, from, to) {
  const at = template.indexOf(from);
  assert.ok(at >= 0, `${from} is in the template`);
  const end = template.indexOf(to, at + from.length);
  assert.ok(end > at, `${to} follows ${from}`);
  return template.slice(at, end);
}

test("the folded project's own head line carries the bug count", () => {
  const template = sectionTemplate();
  const foldHead = between(template, `<div class="project-head" data-toggle-project`, `<div class="project-head meta-line">`);
  const metaLine = between(template, `<div class="project-head meta-line">`, "${projectBarsHtml(name)}");

  assert.ok(foldHead.includes("bugChipHtml(name)"), "the fold header emits the bug chip");
  assert.ok(!metaLine.includes("bugChipHtml(name)"), "and the meta line, which a fold hides, does not");
});

test("the chip is outside the strip the row chips repaint", () => {
  const template = sectionTemplate();
  const foldHead = between(template, `<div class="project-head" data-toggle-project`, `<div class="project-head meta-line">`);
  const stripAt = foldHead.indexOf(`<div class="chips" data-chips="`);
  assert.ok(stripAt >= 0, "the strip is the row tally");
  const stripEnd = foldHead.indexOf("</div>", stripAt);
  const stripHtml = foldHead.slice(stripAt, stripEnd);
  assert.ok(stripHtml.includes("chipsHtml(name)"), "the strip draws the tally");
  assert.ok(!stripHtml.includes("bugChipHtml(name)"), "and the bug chip is not inside it: refreshChips rewrites this strip");
  assert.ok(foldHead.slice(stripEnd).includes("bugChipHtml(name)"), "it is emitted after the strip, in the same head");
});

test("a fold hides the meta line and nothing the bug chip rides", () => {
  // The one collapse rule for a project's own rows.
  const rule = css.match(/section\.project\.collapsed[^{]*\{[^}]*\}/g) || [];
  assert.ok(rule.length > 0, "the collapsed project has its own hiding rule");
  const hidesMeta = rule.some((r) => r.includes(".project-head.meta-line"));
  assert.ok(hidesMeta, "that rule hides the meta line");
  assert.ok(
    !rule.some((r) => r.includes("btn-bugs") || r.includes("data-bugs-project") || r.includes(".chips")),
    "and it does not hide the chips strip or the bug chip that rides the fold header",
  );
});
