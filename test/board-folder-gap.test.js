import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The folder layer draws a header (`root-head`) above a body (`root-body`) that holds the project cards.
// The first card's top gap is the body's padding-top; every later card's gap is `.project`'s margin-bottom.
// They are one rhythm, and the body's inset is a length of its own, never a top offset measured from the
// header - so a folder head that wraps to two or three lines moves everything below it and changes no gap.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const css = readFileSync(path.join(ROOT, "public", "board-table.css"), "utf8").replace(/\r\n/g, "\n");

function block(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `${selector} has a top-level block in public/board-table.css`);
  return match[1];
}

function declaration(body, name) {
  const match = body.match(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`));
  return match ? match[1].trim() : "";
}

test("the first project card starts on the same 18px rhythm as every card below it", () => {
  const body = block(".root-body");
  const project = block(".project");
  assert.equal(declaration(body, "padding").split(/\s+/)[0], "18px");
  assert.equal(declaration(project, "margin-bottom"), "18px");
});

test("the gap does not ride the folder head's height, so a wrapped head cannot reopen it", () => {
  const head = block(".root-head");
  const body = block(".root-body");
  assert.equal(declaration(head, "flex-wrap"), "wrap");
  assert.equal(declaration(head, "height"), "");
  assert.doesNotMatch(head, /position\s*:\s*sticky/);
  assert.doesNotMatch(body, /(?:^|;)\s*top\s*:/);
});
