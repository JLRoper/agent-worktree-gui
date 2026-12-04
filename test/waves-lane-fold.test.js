// The wave fold as the lane draws it: the control's place in the header line, what a folded wave keeps, what it
// hides, and the one-row press. The DEFAULT state's three decisions live in test/wave-fold.test.js; this file proves
// the drawing half reads that answer and that a press moves one wave and nothing else.
//
// ROW 947 IS THE LANE HALF: a folded wave is its head and its information line and nothing else, whatever its lane
// count, so the lane drawings, the three-or-more summary strip and the join note are all BODY and all fold together.
// The one thing drawn outside the body is the refusal sentence, because a wave that cannot close must say so while it
// is folded.
//
// A browser is what can prove the tab order and the pixels (tools/verify-wave-folds.mjs); what this file can prove
// without one is that the markup puts `hidden` and `inert` on the body of a folded wave, so nothing inside it is
// focusable, reachable or read out, and that the head keeps the number, the name, the gates and the count.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import "../public/core/wave-fold.js";
import "../public/core/waves-lane.js";

const lane = globalThis.wtWavesLane;
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

const member = (id, state, over = {}) => ({ id, title: `task ${id}`, project: "agent-worktree-gui", state, ...over });
const wave = (id, position, members, over = {}) => ({
  id,
  initiativeId: "init_a",
  position,
  title: `wave ${position}`,
  template: null,
  templateResolved: null,
  auto: false,
  gates: {
    entry: { check: "clean", state: "met", met: true, cannotTell: false, why: "every member is clean" },
    exit: { check: "pr-merged", state: "unmet", met: false, cannotTell: false, why: "#4 names no pull request" },
  },
  state: "running",
  stateWord: "running",
  stateWhy: "",
  members,
  ...over,
});

const done = (id, position, over = {}) => wave(id, position, [member(id === "wave_1" ? 1 : 2, "done")], { state: "done", stateWord: "done", ...over });

test("the fold rule loads before the lane that asks it", () => {
  const rule = html.indexOf('/core/wave-fold.js');
  const drawer = html.indexOf('/core/waves-lane.js');
  const pane = html.indexOf('src="/assistant.js"');
  assert.ok(rule > 0, "index.html loads the fold rule");
  assert.ok(rule < drawer, "and loads it before the lane, which asks it for every wave");
  assert.ok(drawer < pane, "both before the pane that draws them");
});

test("the chevron sits in the wave's own head line, beside the station marker and before the title", () => {
  const markup = lane.waveHtml(wave("wave_01", 1, [member(4, "running")]), null);
  const head = markup.slice(markup.indexOf('class="wave-head"'), markup.indexOf('class="wave-info"'));
  const pos = head.indexOf('class="wave-pos"');
  const fold = head.indexOf('data-wave-fold="wave_01"');
  const title = head.indexOf('class="wave-title"');
  assert.ok(pos > -1 && fold > pos, "the marker is drawn first and the chevron is beside it");
  assert.ok(fold < title, "the chevron is before the title, so the title is not pushed off its place");
  assert.match(head, /class="wave-fold" data-wave-fold="wave_01" aria-expanded="true" aria-controls="wave-members-wave_01"/);
});

test("a folded wave keeps its number, its name, its gate chips and its member count, and hides only its member rows", () => {
  const folded = lane.waveHtml(wave("wave_01", 1, [member(4, "running"), member(5, "done")]), null, undefined, { folded: true });
  assert.match(folded, /data-wave-folded="true"/);
  assert.match(folded, /class="wave-pos"[^>]*>W1</, "the numbered circle is untouched");
  assert.match(folded, /class="wave-title">wave 1</);
  assert.match(folded, /data-wave-state-chip="running"/);
  assert.match(folded, /data-wave-count="2"[^>]*>2 tasks</, "the member count stays on the folded line");
  assert.match(folded, /data-wave-gate="entry"/, "the entry gate stays");
  assert.match(folded, /data-wave-gate="exit"/, "and so does the exit gate");
  // The one thing the fold hides is the member strip, and its members stay in the markup so a press can reveal them
  // without a second read.
  assert.match(folded, /<div class="wave-members" id="wave-members-wave_01" data-wave-members-box hidden inert>/);
  assert.match(folded, /data-wave-member="4"/);
  assert.match(folded, /data-wave-member="5"/);
  // The gates are outside the hidden box: a folded wave's line says what it is waiting on.
  assert.ok(folded.indexOf('class="wave-info"') < folded.indexOf("data-wave-members-box"));
  assert.match(folded, /class="wave-fold" data-wave-fold="wave_01" aria-expanded="false"/);
});

test("an open wave draws the same boxes with no hidden attribute, so nothing is folded by accident", () => {
  const open = lane.waveHtml(wave("wave_01", 1, [member(4, "running")]), null, undefined, { folded: false });
  assert.match(open, /data-wave-folded="false"/);
  assert.match(open, /<div class="wave-members" id="wave-members-wave_01" data-wave-members-box>/);
  assert.doesNotMatch(open, /data-wave-members-box[^>]*hidden/);
  assert.match(open, /class="wave-fold" data-wave-fold="wave_01" aria-expanded="true"/);
});

test("the default state is the read's: a complete wave is folded, the highest and the current stay open", () => {
  const waves = [done("wave_1", 1), wave("wave_2", 2, [member(3, "running")], { state: "running" }), done("wave_3", 3, { state: "done" })];
  const init = { id: "init_a", waves, waveCurrentId: "wave_2" };
  const markup = lane.laneHtml(init, null);
  const rowOf = (id) => markup.slice(markup.indexOf(`data-wave-id="${id}"`), markup.indexOf(`data-wave-id="${id}"`) + 900);
  assert.match(rowOf("wave_1"), /data-wave-folded="true"/, "all of wave 1's tasks are done, so it starts folded");
  assert.match(rowOf("wave_2"), /data-wave-folded="false"/, "a wave in flight stays open");
  assert.match(rowOf("wave_3"), /data-wave-folded="false"/, "the highest wave opens whatever its members say");
  // Computed on every load, remembered nowhere: the same read draws the same lane twice.
  assert.equal(lane.laneHtml(init, null), markup);
});

test("a folded wave is exactly its head and its information line at every lane count, and the whole body is the box", () => {
  const two = [
    { name: "cookie", state: "running", read: { ok: true }, trees: [{}], members: [member(11, "running")] },
    { name: "login", state: "done", read: { ok: true }, trees: [{}], members: [member(13, "done")] },
  ];
  const three = two.concat({ name: "retire", state: "queued", read: { ok: true }, trees: [{}], members: [member(14, "queued")] });

  // ONE LANE is the drawing the promise was written against: the member strip is the body, and it is the whole of
  // what the fold hides.
  const one = lane.waveHtml(wave("wave_01", 1, [member(4, "done"), member(5, "done")]), null, undefined, { folded: true });
  assert.match(one, /<div class="wave-members" id="wave-members-wave_01" data-wave-members-box hidden inert>/);
  assert.doesNotMatch(one, /wave-body/, "one lane needs no wrapper: its member strip is already the body");

  // TWO LANES: the lane cards and their join note are body, so the fold hides them together. Row 947 is this line.
  const cards = lane.waveHtml(wave("wave_01", 1, [], { lanes: two, laneJoinOwed: true }), null, undefined, { folded: true });
  assert.match(cards, /<div class="wave-body" id="wave-body-wave_01" data-wave-members-box hidden inert>/);
  assert.match(cards, /aria-controls="wave-body-wave_01"/, "the chevron names the one box it hides");
  assert.ok(cards.indexOf('class="wave-body"') > cards.indexOf('class="wave-info"'), "the body sits under the information line");
  const cardBody = cards.slice(cards.indexOf('id="wave-body-wave_01"'));
  assert.match(cardBody, /class="wave-lane" data-wave-lane="cookie"/, "the lane cards are inside the hidden body");
  assert.match(cardBody, /data-wave-join="2"/, "and so is the closing note");
  assert.doesNotMatch(cards.slice(0, cards.indexOf('id="wave-body-wave_01"')), /class="wave-lane"/, "no lane card survives outside it");

  // THREE LANES: the summary strip is body too, so a folded wave does not carry three lane chips above a hidden table.
  const table = lane.waveHtml(wave("wave_01", 1, [], { lanes: three }), null, undefined, { folded: true });
  assert.match(table, /<div class="wave-body" id="wave-body-wave_01" data-wave-members-box hidden inert>/);
  const tableBody = table.slice(table.indexOf('id="wave-body-wave_01"'));
  assert.match(tableBody, /lane retire - queued/, "the summary strip is inside the hidden body");
  assert.match(tableBody, /<div class="wave-manifest" id="wave-manifest-wave_01" data-wave-members-box hidden inert>/);
  assert.doesNotMatch(table.slice(0, table.indexOf('id="wave-body-wave_01"')), /wave-lane-sum/, "and none of it is drawn above the fold");

  // OPENED, the same boxes carry no hidden attribute, so the in-place press has one state to restore.
  const opened = lane.waveHtml(wave("wave_01", 1, [], { lanes: three }), null, undefined, { folded: false });
  assert.match(opened, /<div class="wave-body" id="wave-body-wave_01" data-wave-members-box>/);
  assert.doesNotMatch(opened, /data-wave-members-box[^>]*hidden/);
});

test("the fold names one box, and the lane boxes keep their own ids inside it", () => {
  assert.deepEqual(lane.memberBoxIds("wave_01", 1), ["wave-members-wave_01"]);
  assert.deepEqual(lane.memberBoxIds("wave_01", 2), ["wave-body-wave_01"]);
  assert.deepEqual(lane.memberBoxIds("wave_01", 6), ["wave-body-wave_01"], "the lane count cannot change what the press hides");
  assert.deepEqual(lane.memberBoxIds("", 3), [], "a wave with no id names nothing");
  assert.deepEqual(lane.laneBoxIds("wave_01", 2), ["wave-members-wave_01-1", "wave-members-wave_01-2"]);
  assert.deepEqual(lane.laneBoxIds("wave_01", 0), []);
});

test("a refused lane set says so on a folded wave, because the alert is not body", () => {
  const lanes = [
    { name: "cookie", state: "running", read: { ok: true }, trees: [{}], members: [member(11, "running")] },
    { name: "login", state: "queued", read: { ok: false, why: "both lanes hold tree x" }, trees: [], members: [] },
  ];
  const folded = lane.waveHtml(wave("wave_01", 1, [], { lanes, laneJoinOwed: true, laneRefused: "cookie and login both hold tree x" }), null, undefined, { folded: true });
  assert.match(folded, /The lanes cannot be isolated, so this wave cannot close/);
  assert.ok(folded.indexOf("wave-lanes-bad") < folded.indexOf('class="wave-body"'), "the refusal sits above the hidden body, never inside it");
  const open = lane.waveHtml(wave("wave_02", 2, [], { lanes, laneJoinOwed: true, laneRefused: "cookie and login both hold tree x" }), null, undefined, { folded: false });
  assert.match(open, /The lanes cannot be isolated/);
  // An ordinary lane set owes no alert at all.
  assert.equal(lane.laneRefusalHtml({ id: "w", lanes }, undefined), "");
});

test("a press folds one wave and leaves its siblings exactly as they were", () => {
  const caret = { textContent: "▾" };
  const box = () => ({ hidden: false, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); }, removeAttribute(k) { this.attrs.delete(k); } });
  const button = (row, waveId) => ({
    attrs: new Map([["data-wave-fold", waveId]]),
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    querySelector(sel) { return sel === ".wave-caret" ? caret : null; },
    closest(sel) {
      if (sel === ".wave-row") return row;
      if (sel === "[data-init-waves]") return { getAttribute: () => "init_a" };
      return null;
    },
  });
  const row = (waveId, position, boxes) => {
    const attrs = new Map([["data-wave-folded", "false"], ["data-wave-position", position]]);
    const b = button(null, waveId);
    const self = {
      attrs,
      boxes,
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      querySelector(sel) { return sel === "[data-wave-fold]" ? b : null; },
      querySelectorAll() { return boxes; },
    };
    b.closest = (sel) => (sel === ".wave-row" ? self : sel === "[data-init-waves]" ? { getAttribute: () => "init_a" } : null);
    return { row: self, button: b };
  };
  const a = row("wave_1", "1", [box(), box()]);
  const b = row("wave_2", "2", [box()]);

  assert.equal(lane.pressWaveFold(a.button), true, "the first press folds wave 1");
  assert.equal(a.row.getAttribute("data-wave-folded"), "true");
  assert.equal(a.button.getAttribute("aria-expanded"), "false");
  assert.equal(caret.textContent, "▸");
  assert.ok(a.row.boxes.every((x) => x.hidden === true && x.attrs.has("inert")), "every box of the pressed wave is hidden and inert");
  assert.equal(b.row.getAttribute("data-wave-folded"), "false", "the sibling is untouched");
  assert.equal(b.row.boxes[0].hidden, false);
  assert.equal(b.button.getAttribute("aria-expanded"), null, "the sibling's chevron was never repainted");

  assert.equal(lane.pressWaveFold(a.button), false, "the second press unfolds it");
  assert.equal(a.row.getAttribute("data-wave-folded"), "false");
  assert.ok(a.row.boxes.every((x) => x.hidden === false && !x.attrs.has("inert")));
  assert.equal(b.row.getAttribute("data-wave-folded"), "false", "and the sibling is still untouched");
});

test("a wave with no id draws no chevron, because there is nothing to name its members by", () => {
  const markup = lane.waveHtml(wave("", 1, [member(4, "running")]), null);
  assert.doesNotMatch(markup, /data-wave-fold=/);
});
