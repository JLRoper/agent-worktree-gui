// The Settings > Board row for the two live-tree caps: the page half of queue row 936.
//
// The route test (test/settings-tree-caps-route.test.js) proves the numbers are stored and applied; this file pins the
// control that lets the reader type them, and the wiring between it and the one route. It is a SOURCE read because
// that is the half a typo moves in silence: an input with no listener saves nothing, and a painter left out of the
// snapshot handler shows a stale number beside a cap the cut is already applying.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const settings = readFileSync(new URL("../public/settings.js", import.meta.url), "utf8");
const settingsRoutes = readFileSync(new URL("../routes/settings.js", import.meta.url), "utf8");
const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");

const ROWS = ["tree-cap-assistant", "tree-cap-branch"];

test("the two cap rows exist once each, as whole-number fields inside the route's own range", () => {
  for (const id of ROWS) {
    assert.equal(html.split(`id="${id}"`).length - 1, 1, `#${id} exists exactly once in the page`);
    assert.equal(html.split(`for="${id}"`).length - 1, 1, `#${id} has one label`);
    const input = html.match(new RegExp(`<input id="${id}"[^>]*>`));
    assert.ok(input, `index.html still carries the #${id} input`);
    assert.match(input[0], /type="number"/, `${id} is a number field`);
    assert.match(input[0], /step="1"/, `${id} takes whole trees`);
    assert.match(input[0], /min="1"/, `${id} cannot be set below one`);
    assert.match(input[0], /max="20"/, `${id} cannot be set above twenty`);
  }
  assert.equal(html.split('id="tree-cap-preview"').length - 1, 1, "the row's sentence is drawn once");
});

test("both boxes save on change and on Enter, and one route writes them", () => {
  // One route, in routes/settings.js; the server.js chain no longer answers it.
  assert.equal(app.split('"/api/settings/tree-caps"').length - 1, 1, "the page posts to one route");
  assert.equal(settingsRoutes.split('"/api/settings/tree-caps"').length - 1, 1, "the prefix module answers it once");
  assert.equal(server.split('"/api/settings/tree-caps"').length - 1, 0, "the chain does not answer it a second time");
  for (const id of ROWS) {
    assert.ok(app.includes(`$("${id}")?.addEventListener("change"`), `${id} saves when the box is left`);
    assert.ok(app.includes(`$("${id}")?.addEventListener("keydown"`), `${id} saves on Enter`);
  }
});

test("the numbers are painted from the snapshot, at boot and when another tab saves", () => {
  assert.match(app, /function paintTreeCapSettings\(/, "the painter exists");
  assert.match(app, /function treeCapSentence\(/, "the row's sentence exists");
  assert.match(app, /set in config\.json/, "the row says where the number lives");
  assert.ok(app.includes("paintTreeCapSettings();"), "the boot paints the row");
  assert.ok(settings.includes("paintTreeCapSettings();"), "a settings event repaints the row");
});
