// The assistant button's alert counter is gone; the spawn badge is the count that stays.
//
// Row #833: the reader never used the violet #assistant-badge, so the span, its writer and its CSS rule are removed.
// #assistant-spawn-badge is a DIFFERENT signal - spawn cards waiting on a click, so nothing has started - and it
// stays. This file pins both halves so a later repaint cannot quietly bring the alert count back, and so the spawn
// badge cannot be removed as collateral.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8").replace(/\r\n/g, "\n");

const html = read("public/index.html");
const app = read("public/assistant.js");
const css = read("public/assistant.css");

test("the alert-count element and its writer are gone", () => {
  assert.doesNotMatch(html, /id="assistant-badge"/, "index.html no longer draws the alert counter");
  assert.doesNotMatch(app, /assistant-badge/, "assistant.js no longer reads, writes or names it");
  assert.doesNotMatch(app, /function paintAssistantBadge\b/, "the writer is renamed to the button's own paint");
  assert.doesNotMatch(css, /#assistant-badge/, "the sheet no longer styles a badge nothing draws");
});

test("the spawn badge is a different signal and stays, one writer for one element", () => {
  assert.match(html, /<span id="assistant-spawn-badge" class="as-spawn-badge" hidden>0<\/span>/, "the spawn badge is still in the button");
  assert.match(app, /function paintSpawnBadge\(\)/, "and still has its one painter");
  assert.match(app, /paintSpawnBadge\(\)/, "the button's paint calls it");
  assert.match(css, /#assistant-spawn-badge \{/, "its own rule survives the alert badge's removal");
});

test("the button's paint follows the spawn cards only", () => {
  const paint = app.slice(app.indexOf("function paintAssistantButton()"), app.indexOf("// The spawn badge: ONE element"));
  assert.ok(paint.length > 200, "the paint is a real function");
  assert.match(paint, /const cards = spawnCards\(\);/, "it reads the spawn cards");
  assert.doesNotMatch(paint, /alertsInScope|state\.assistant\?\.alerts/, "and no longer counts the plain alerts");
  assert.match(paint, /paintSpawnBadge\(\)/, "the badge is the button's one count");
  assert.match(paint, /spawn card/, "the title names what the number counts");
});
