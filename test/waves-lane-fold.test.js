// The wave fold as the lane draws it: the summary as the control, what a folded wave keeps, what it hides, and the
// one-row press. The DEFAULT state's three decisions live in test/wave-fold.test.js; this file proves the drawing half
// reads that answer and that a press moves one wave and nothing else.
//
// ROW 947 IS THE LANE HALF: a folded wave is its head and its information line and nothing else, whatever its lane
// count, so the lane drawings, the three-or-more summary strip and the join note are all BODY and all fold together.
// The one thing drawn outside the body is the refusal sentence, because a wave that cannot close must say so while it
// is folded.
//
// KEY-741984 IS THE CONTROL: the head line and the information line are one press target, the head is the control a
// keyboard and a screen reader name (role=button, tabindex=0, aria-expanded, aria-controls), and the chevron button and
// its caret glyph are gone. A press that belongs to an interactive child, and the end of a drag that selected text, do
// not fold.
//
// A browser is what can prove the tab order, the focus after a press and the pixels (tools/verify-wave-folds.mjs); what
// this file can prove without one is the markup, the press decision, and the handlers installReports puts on a
// document, which a fake document captures and fires.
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

test("the head is the wave's fold control, and the card draws no chevron and no caret glyph", () => {
  const markup = lane.waveHtml(wave("wave_01", 1, [member(4, "running")]), null);
  const head = markup.slice(markup.indexOf('class="wave-head"'), markup.indexOf('class="wave-info"'));
  // THE ONE NAMED CONTROL: the head carries the role, the tab stop, the state and the id of the box it hides.
  assert.match(head, /^class="wave-head" role="button" tabindex="0" data-wave-fold="wave_01" aria-expanded="true" aria-controls="wave-members-wave_01"/);
  const pos = head.indexOf('class="wave-pos"');
  const title = head.indexOf('class="wave-title"');
  assert.ok(pos > -1 && title > pos, "the marker is drawn first and the title after it");
  // THE BUTTON AND ITS GLYPH ARE GONE: neither the old control class nor the caret span is drawn anywhere.
  assert.doesNotMatch(markup, /class="wave-fold"/, "the chevron button is gone");
  assert.doesNotMatch(markup, /wave-caret/, "and so is its glyph");
  assert.doesNotMatch(markup, /aria-label="(un)?fold wave/, "the head's accessible name is its own text, not a fold sentence");
  // THE INFORMATION LINE IS THE SAME PRESS for a pointer, and it is not a second tab stop or a second role.
  assert.match(markup, /<div class="wave-info" data-wave-fold-info="wave_01">/);
  assert.equal((markup.match(/tabindex="0"/g) || []).length, 1, "the head is the summary's one tab stop");
  assert.equal((markup.match(/role="button"/g) || []).length, 1, "and its one named control");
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
  assert.match(folded, /class="wave-head" role="button"[^>]*aria-expanded="false"/, "the head says it is folded");
});

test("an open wave draws the same boxes with no hidden attribute, so nothing is folded by accident", () => {
  const open = lane.waveHtml(wave("wave_01", 1, [member(4, "running")]), null, undefined, { folded: false });
  assert.match(open, /data-wave-folded="false"/);
  assert.match(open, /<div class="wave-members" id="wave-members-wave_01" data-wave-members-box>/);
  assert.doesNotMatch(open, /data-wave-members-box[^>]*hidden/);
  assert.match(open, /class="wave-head" role="button"[^>]*aria-expanded="true"/);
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
  assert.match(cards, /aria-controls="wave-body-wave_01"/, "the head names the one box it hides");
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

test("a press on the head folds one wave, a press on the information line unfolds it, and siblings are untouched", () => {
  const box = () => ({ hidden: false, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); }, removeAttribute(k) { this.attrs.delete(k); } });
  const ui = (waveId, boxes) => {
    const section = { getAttribute: () => "init_a" };
    const row = {
      attrs: new Map([["data-wave-folded", "false"]]),
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
      setAttribute(k, v) { this.attrs.set(k, String(v)); },
    };
    const head = {
      attrs: new Map([["data-wave-fold", waveId], ["aria-expanded", "true"]]),
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
      setAttribute(k, v) { this.attrs.set(k, String(v)); },
    };
    const info = { getAttribute: (k) => (k === "data-wave-fold-info" ? waveId : null) };
    row.querySelector = (sel) => (sel === "[data-wave-fold]" ? head : null);
    row.querySelectorAll = () => boxes;
    row.boxes = boxes;
    const near = (control) => (sel) => {
      if (sel === ".wave-row") return row;
      if (sel === "[data-init-waves]") return section;
      if (sel === "[data-wave-fold], [data-wave-fold-info]") return control;
      return null;
    };
    head.closest = near(head);
    info.closest = near(info);
    return { row, head, info };
  };
  const a = ui("wave_1", [box(), box()]);
  const b = ui("wave_2", [box()]);

  assert.equal(lane.pressWaveFold(a.head), true, "the first press folds wave 1");
  assert.equal(a.row.getAttribute("data-wave-folded"), "true");
  assert.equal(a.head.getAttribute("aria-expanded"), "false");
  assert.ok(a.row.boxes.every((x) => x.hidden === true && x.attrs.has("inert")), "every box of the pressed wave is hidden and inert");
  assert.equal(a.row.querySelector("[data-wave-fold]"), a.head, "the control is the same element after the paint, so focus on it stays");
  assert.equal(b.row.getAttribute("data-wave-folded"), "false", "the sibling is untouched");
  assert.equal(b.row.boxes[0].hidden, false);
  assert.equal(b.head.getAttribute("aria-expanded"), "true", "the sibling's head was never repainted");

  assert.equal(lane.pressWaveFold(a.info), false, "a press on the information line unfolds it");
  assert.equal(a.row.getAttribute("data-wave-folded"), "false");
  assert.ok(a.row.boxes.every((x) => x.hidden === false && !x.attrs.has("inert")));
  assert.equal(b.row.getAttribute("data-wave-folded"), "false", "and the sibling is still untouched");
});

test("a press is the summary's unless a child owns it, a selection covers it, or the pointer dragged", () => {
  // The nearest interactive thing under a press decides: a title span folds, the wave's own pencil does not.
  const head = { name: "head" };
  const title = { closest: () => null };
  const pencil = { closest: (sel) => (sel === lane.FOLD_CHILD_SELECTOR ? pencil : null) };
  assert.equal(lane.foldPressWanted({ target: title, control: head }), true, "a press on plain text is the summary's");
  assert.equal(lane.foldPressWanted({ target: pencil, control: head }), false, "the pencil keeps its own press");
  assert.equal(lane.foldChildPressed(head, head), false, "the head is not its own interactive child");
  // A drag that selected text on the summary is the end of a selection, not a press.
  const text = { nodeType: 3 };
  const selecting = { isCollapsed: false, toString: () => "wave 1", anchorNode: text, focusNode: text };
  const host = { contains: (node) => node === text };
  assert.equal(lane.selectionInside(host, selecting), true, "the live selection is inside the control");
  assert.equal(lane.selectionInside(host, { isCollapsed: true, anchorNode: text, focusNode: text }), false, "a caret is not a selection");
  assert.equal(lane.selectionInside(host, { isCollapsed: false, toString: () => "", anchorNode: text, focusNode: text }), false, "an empty selection selects nothing");
  assert.equal(lane.foldPressWanted({ target: title, control: host, selection: selecting }), false, "a selecting drag does not fold");
  // A pointer that travelled further than the slop is a drag even when nothing is selected yet.
  assert.equal(lane.foldPressWanted({ target: title, control: head, from: { x: 10, y: 10 }, at: { x: 10 + lane.FOLD_DRAG_SLOP, y: 10 } }), true, "within the slop is a press");
  assert.equal(lane.foldPressWanted({ target: title, control: head, from: { x: 10, y: 10 }, at: { x: 80, y: 10 } }), false, "a drag is not");
  assert.equal(lane.foldPressWanted({ target: title, control: head, at: { x: 80, y: 10 } }), true, "no pointerdown means no drag, as on a keyboard press");
});

test("a wave with no id draws no control, because there is nothing to name its members by", () => {
  const markup = lane.waveHtml(wave("", 1, [member(4, "running")]), null);
  assert.doesNotMatch(markup, /data-wave-fold=/);
  assert.doesNotMatch(markup, /data-wave-fold-info/);
  assert.doesNotMatch(markup, /role="button"/);
  assert.doesNotMatch(markup, /tabindex="0"/);
});

// ---- the installed listeners --------------------------------------------------------------------------------------
// installReports is what a page runs, so a fake document that records the listeners proves the same handlers the browser
// would call. One install per process is the module's own contract (reportsBound), so they are captured once here and
// every case below fires through them.
const listeners = new Map();
const LIVE = { selection: null };
const fakeDocument = {
  head: { appendChild() {} },
  getElementById: () => ({}),
  createElement: () => ({ set id(value) {}, set textContent(value) {} }),
  addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
  getSelection: () => LIVE.selection,
};
// The notice the press announces, captured on the same document the module was installed on.
const EVENTS = [];
fakeDocument.dispatchEvent = (event) => {
  EVENTS.push(event);
  return true;
};
assert.equal(lane.installReports({ document: fakeDocument }), true, "the installer binds the fake document");

const fire = (type, event) => {
  const prevented = { count: 0, stopped: 0 };
  const full = {
    target: null,
    key: "",
    clientX: 40,
    clientY: 40,
    preventDefault() { prevented.count += 1; },
    stopPropagation() { prevented.stopped += 1; },
    ...event,
  };
  for (const fn of listeners.get(type) || []) fn(full);
  return prevented;
};

const fakeUi = (waveId) => {
  const boxes = [{ hidden: false, attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); }, removeAttribute(k) { this.attrs.delete(k); } }];
  const section = { getAttribute: () => "init_a" };
  const text = { nodeType: 3 };
  const row = {
    attrs: new Map([["data-wave-folded", "false"]]),
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    querySelectorAll: () => boxes,
  };
  const head = {
    attrs: new Map([["data-wave-fold", waveId], ["aria-expanded", "true"]]),
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    contains: (node) => node === text,
    closest(sel) {
      if (sel === "[data-wave-fold]") return head;
      if (sel === "[data-wave-fold], [data-wave-fold-info]") return head;
      if (sel === ".wave-row") return row;
      if (sel === "[data-init-waves]") return section;
      return null;
    },
  };
  row.querySelector = (sel) => (sel === "[data-wave-fold]" ? head : null);
  const info = {
    closest(sel) {
      if (sel === "[data-wave-fold], [data-wave-fold-info]") return info;
      if (sel === ".wave-row") return row;
      if (sel === "[data-init-waves]") return section;
      return null;
    },
  };
  const title = {
    closest(sel) {
      if (sel === "[data-wave-fold], [data-wave-fold-info]") return head;
      if (sel === ".wave-row") return row;
      if (sel === "[data-init-waves]") return section;
      return null;
    },
  };
  const pencil = {
    closest(sel) {
      if (sel === "[data-wave-fold], [data-wave-fold-info]") return head;
      if (sel === lane.FOLD_CHILD_SELECTOR) return pencil;
      if (sel === ".wave-row") return row;
      if (sel === "[data-init-waves]") return section;
      return null;
    },
  };
  return { row, head, info, title, pencil, text };
};

test("a click on the title text folds the wave, and a click on the information line unfolds it", () => {
  const ui = fakeUi("wave_ui");
  const first = fire("click", { target: ui.title, clientX: 12, clientY: 12 });
  assert.equal(ui.row.getAttribute("data-wave-folded"), "true", "a click anywhere on the head folds it in place");
  assert.equal(ui.head.getAttribute("aria-expanded"), "false");
  assert.ok(first.count > 0 && first.stopped > 0, "the press is consumed by the fold");
  const second = fire("click", { target: ui.info, clientX: 12, clientY: 12 });
  assert.equal(ui.row.getAttribute("data-wave-folded"), "false", "the information line is the same press");
  assert.equal(ui.head.getAttribute("aria-expanded"), "true");
  assert.ok(second.count > 0, "and it is consumed too");
});

test("a click on the wave's pencil keeps its own job and never folds", () => {
  const ui = fakeUi("wave_pencil");
  const spared = fire("click", { target: ui.pencil, clientX: 12, clientY: 12 });
  assert.equal(ui.row.getAttribute("data-wave-folded"), "false", "the pencil does not fold the wave");
  assert.equal(spared.count, 0, "and the press is not consumed, so the pencil's own handler runs");
});

test("a drag that selects text on the summary does not fold on its release", () => {
  // A live selection inside the head is the first guard.
  const selected = fakeUi("wave_drag");
  LIVE.selection = { isCollapsed: false, toString: () => "wave 1", anchorNode: selected.text, focusNode: selected.text };
  const bySelection = fire("click", { target: selected.title });
  assert.equal(selected.row.getAttribute("data-wave-folded"), "false", "a selected drag is not a press");
  assert.equal(bySelection.count, 0, "nothing is consumed");
  LIVE.selection = null;
  // The pointer's own travel is the second: a press that ends far from where it went down is a drag even with no text
  // selected yet.
  const dragged = fakeUi("wave_drag_2");
  fire("pointerdown", { target: dragged.title, clientX: 10, clientY: 10 });
  const byTravel = fire("click", { target: dragged.title, clientX: 90, clientY: 10 });
  assert.equal(dragged.row.getAttribute("data-wave-folded"), "false", "a pointer that travelled does not fold");
  assert.equal(byTravel.count, 0);
  // The control: the same press without the travel folds.
  const pressed = fakeUi("wave_press");
  fire("pointerdown", { target: pressed.title, clientX: 10, clientY: 10 });
  fire("click", { target: pressed.title, clientX: 12, clientY: 11 });
  assert.equal(pressed.row.getAttribute("data-wave-folded"), "true", "a press within the slop folds");
});

test("Enter and Space on the head toggle it, and the same keys on a child are the child's", () => {
  const byEnter = fakeUi("wave_enter");
  const enter = fire("keydown", { target: byEnter.head, key: "Enter" });
  assert.equal(byEnter.row.getAttribute("data-wave-folded"), "true", "Enter folds the head that has focus");
  assert.ok(enter.count > 0, "and the key is consumed");
  const space = fire("keydown", { target: byEnter.head, key: " " });
  assert.equal(byEnter.row.getAttribute("data-wave-folded"), "false", "Space unfolds it");
  assert.ok(space.count > 0);
  // A key pressed inside the head is not a second press: the child's own click is what runs.
  const child = fakeUi("wave_child_key");
  const onChild = fire("keydown", { target: child.pencil, key: "Enter" });
  assert.equal(child.row.getAttribute("data-wave-folded"), "false", "Enter on the pencil does not fold");
  assert.equal(onChild.count, 0, "and is not consumed");
  // Any other key is left alone.
  const other = fakeUi("wave_other_key");
  const onOther = fire("keydown", { target: other.head, key: "a" });
  assert.equal(other.row.getAttribute("data-wave-folded"), "false");
  assert.equal(onOther.count, 0);
});

// ---- the press sentence (row 1001) ---------------------------------------------------------------------------------
// The sentence is the one control on the summary that starts work. These cases fire through the same installed click
// listener the browser uses: a press on the button posts the wave's id, folds nothing, and announces the answer; a
// press on the plain span (a wave that cannot open) is still the summary's fold.
const sentenceButton = (waveId, ui) => {
  const section = { getAttribute: (k) => (k === "data-init-waves" ? "init_a" : null) };
  const button = {
    attrs: new Map([["data-wave-start", waveId]]),
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    removeAttribute(k) { this.attrs.delete(k); },
    closest(sel) {
      if (sel === "[data-wave-start]") return button;
      if (sel === "[data-wave-fold], [data-wave-fold-info]") return ui.info;
      if (sel === ".wave-row") return ui.row;
      if (sel === "[data-init-waves]") return section;
      if (sel === lane.FOLD_CHILD_SELECTOR) return button;
      return null;
    },
  };
  return button;
};

const withFetch = async (answer, fn) => {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts, body: JSON.parse(String(opts && opts.body)) });
    return { ok: answer.ok, status: answer.status, json: async () => answer.body };
  };
  try {
    await fn(calls);
  } finally {
    globalThis.fetch = real;
  }
};

test("a press on the sentence posts the wave, starts its first queued card and never folds the card", async () => {
  const ui = fakeUi("wave_next");
  const button = sentenceButton("wave_next", ui);
  await withFetch({ ok: true, status: 200, body: { ok: true, opened: true, asked: false, waveId: "wave_next", taskId: 5, job: { id: "job_9", thread: "thread_9" }, why: "W1 done, W2 ready and its press opened it: #5 started now" } }, async (calls) => {
    const press = fire("click", { target: button, clientX: 12, clientY: 12 });
    assert.ok(press.count > 0 && press.stopped > 0, "the sentence consumes its own press");
    assert.equal(ui.row.getAttribute("data-wave-folded"), "false", "and the card does not fold");
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(calls.map((c) => c.url), ["/api/waves/open"]);
    assert.deepEqual(calls[0].body, { initiativeId: "init_a", id: "wave_next" });
    assert.equal(button.getAttribute("aria-busy"), null, "the working mark is cleared when the answer lands");
    const notice = EVENTS[EVENTS.length - 1];
    assert.equal(notice.type, lane.WAVE_OPEN_EVENT);
    assert.equal(notice.detail.ok, true);
    assert.equal(notice.detail.taskId, 5);
    assert.match(notice.detail.why, /started now/);
  });
});

test("a refused press says why on the notice and still does not fold", async () => {
  const ui = fakeUi("wave_shut");
  const button = sentenceButton("wave_shut", ui);
  await withFetch({ ok: false, status: 409, body: { ok: false, refused: true, code: "start-refused", error: "#5's tree is held by a live run - nothing is started in a tree a live run holds" } }, async () => {
    fire("click", { target: button, clientX: 12, clientY: 12 });
    assert.equal(ui.row.getAttribute("data-wave-folded"), "false");
    await new Promise((r) => setTimeout(r, 5));
    const notice = EVENTS[EVENTS.length - 1];
    assert.equal(notice.detail.ok, false);
    assert.match(notice.detail.error, /held by a live run/);
  });
});

test("a press that lands on the plain sentence of a wave that cannot open is the summary's fold", () => {
  const ui = fakeUi("wave_cannot");
  // The span form: no data-wave-start anywhere above the press, so the fold answers as it always has.
  const pressed = fire("click", { target: ui.info, clientX: 12, clientY: 12 });
  assert.equal(ui.row.getAttribute("data-wave-folded"), "true", "the information line is still the fold press");
  assert.ok(pressed.count > 0);
});

test("no em dash and no en dash in the files this change touches", () => {
  const files = [
    new URL("../public/core/waves-lane.js", import.meta.url),
    new URL("../public/initiatives.css", import.meta.url),
    new URL("./waves-lane-fold.test.js", import.meta.url),
    new URL("./wave-fold.test.js", import.meta.url),
  ];
  const hits = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const found = [...text.matchAll(/[\u2013\u2014]/g)].length;
    if (found) hits.push(`${file.pathname}: ${found}`);
  }
  assert.deepEqual(hits, [], "the count of em dashes and en dashes is zero");
});
