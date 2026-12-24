// The two 1 s clocks, in ONE tick, with the work each one does still on screen.
//
// WHAT THIS PINS. public/app.js ran tickLiveClocks on one 1000 ms interval and tickQuestionClocks on another, plus a
// third 1 s painter for the ages, the live pulses and the status bar. Row 1344 puts the clocks on the page's one
// clock and runs all of them inside a single callback. A timer deleted without its replacement is exactly what this
// file is here to catch: the function is driven with the shipped body, so a body that stops writing the slot, or a
// clock that stops being registered, is red.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const app = page("public/app.js");
// The question half of the tick is public/board/question.js now (cut 3, row 1361), and the live clocks are
// public/board/live-pulse.js (rank 5, row 1361); both load before app.js. The page's one clock and clockTick stay
// in app.js, so the test reads all three files.
const question = page("public/board/question.js");
const pulse = page("public/board/live-pulse.js");
const stream = page("public/board/console-stream.js");

// The shipped body of one top-level function, cut out of the file it is defined in.
function grab(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name}() is still declared`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is still a top-level function`);
  return source.slice(start, end + 3);
}

// A source assertion that fails with its own sentence instead of 13,000 lines of public/app.js.
function holds(source, re, message) {
  assert.ok(re.test(source), message);
}
function lacks(source, re, message) {
  assert.ok(!re.test(source), message);
}

function evalPage(code, globals = {}) {
  const context = { console, Math, Number, String, Boolean, Map, Set, Array, Object, JSON, ...globals };
  vm.createContext(context);
  vm.runInContext(code, context, { filename: "clocks.js" });
  return context;
}

// ---- one tick, three clocks ------------------------------------------------------------------------------------
test("the page's clock tick runs all four 1 s clocks in one call", () => {
  const ran = [];
  const context = evalPage(grab(app, "clockTick"), {
    tickLiveClocks: () => ran.push("tickLiveClocks"),
    paintSecondHand: () => ran.push("paintSecondHand"),
    tickApprovals: () => ran.push("tickApprovals"),
    tickQuestionClocks: () => ran.push("tickQuestionClocks"),
  });
  context.clockTick();
  assert.deepEqual(ran, ["tickLiveClocks", "paintSecondHand", "tickApprovals", "tickQuestionClocks"]);
});

test("every clock is registered on the one clock, and no interval carries it any more", () => {
  holds(app, /wtClock\.add\("clocks", 1000, clockTick/, "the clocks ride the page clock at 1 s");
  lacks(app, /setInterval\(\s*tickLiveClocks/, "the live clocks own no interval");
  lacks(app, /setInterval\(\s*tickQuestionClocks/, "the question clocks own no interval");
  lacks(question, /setInterval\(/, "the question module owns no interval either");
  lacks(app, /setInterval\(\s*\(\)\s*=>\s*\{[\s\S]{0,200}?queue-ago/, "the second hand owns no interval");
  // One literal setInterval is left in the page: the 400 ms console pin sweep, whose cadence belongs to the scroll
  // path rows 1342 and 1343 froze. Anything else is a second clock.
  const intervals = app.match(/setInterval\(/g) || [];
  assert.equal(intervals.length, 1, "public/app.js keeps exactly one interval");
  holds(app, /setInterval\(sweepConsolePins, 400\);/, "and it is the 400 ms console pin sweep");
});

// ---- the live clocks' visible effect ---------------------------------------------------------------------------
test("tickLiveClocks moves the run clock and the gateway wait age on the node that is already there", () => {
  const NOW = 1_800_000_000_000;
  const clockNode = {
    dataset: { liveFrom: String(NOW - 65_000) },
    textContent: "",
    toggled: [],
    matches: (sel) => sel === "[data-tgrp-clock]",
    querySelector: () => null,
    classList: { toggle(cls, on) { this.owner.toggled.push([cls, Boolean(on)]); } },
  };
  clockNode.classList.owner = clockNode;
  const label = { textContent: "" };
  const age = { textContent: "" };
  const waitNode = {
    dataset: { gwait: String(NOW - 90_000) },
    toggled: [],
    querySelector: (sel) => (sel === "[data-gwait-label]" ? label : sel === "[data-gwait-age]" ? age : null),
    classList: { toggle(cls, on) { this.owner.toggled.push([cls, Boolean(on)]); } },
  };
  waitNode.classList.owner = waitNode;
  const document = {
    querySelectorAll: (sel) => (sel === "[data-live-from]" ? [clockNode] : sel === "[data-gwait]" ? [waitNode] : []),
  };
  const context = evalPage(
    [
      "const PULSE_SILENT_SECONDS = 20;",
      `const GW_WAIT_STARTED = ${JSON.stringify("run started - the gateway has sent nothing yet · ")};`,
      `const GW_WAIT_SILENT = ${JSON.stringify("the run is still live - the gateway has sent nothing for ")};`,
      grab(pulse, "liveLabel"),
      grab(app, "fmtSeconds"),
      grab(stream, "waitLineWords"),
      grab(pulse, "tickLiveClocks"),
    ].join("\n"),
    { document, Date: { now: () => NOW } },
  );
  context.tickLiveClocks();
  assert.equal(clockNode.textContent, " · running 1m05s", "the run clock advanced to a minute and five seconds");
  assert.deepEqual(clockNode.toggled, [["is-long", true]], "past a minute it stops being quiet");
  assert.equal(label.textContent, "the run is still live - the gateway has sent nothing for ", "the wait line says the silence plainly");
  assert.equal(age.textContent, "1m 30s", "and the age is the moving part");
  assert.deepEqual(waitNode.toggled, [["is-silent", true]]);
});

// ---- the question clock's visible effect -----------------------------------------------------------------------
test("tickQuestionClocks moves the countdown, and at zero it takes the answer away", () => {
  const NOW = 1_800_000_000_000;
  const fill = { style: { width: "" } };
  const left = { textContent: "" };
  const controls = [{ disabled: false }, { disabled: false }];
  const note = { dataset: {}, textContent: "" };
  const card = {
    querySelectorAll: () => controls,
    querySelector: (sel) => (sel === "[data-qnote]" ? note : null),
  };
  const el = {
    dataset: { qDeadline: String(NOW + 45_000), qWindow: "60000" },
    toggled: [],
    querySelector: (sel) => (sel === ".tq-timer > span" ? fill : sel === ".tq-left" ? left : null),
    classList: { toggle(cls, on) { el.toggled.push([cls, Boolean(on)]); } },
    closest: (sel) => (sel === ".turn-question" ? card : null),
  };
  const context = evalPage(
    [
      "const WINDOW_OVER_NOTE = 'the window is over';",
      "const placedNodes = (sel) => document.querySelectorAll(sel);",
      grab(question, "clockLabel"),
      grab(question, "fmtLeft"),
      grab(question, "tickQuestionClocks"),
    ].join("\n"),
    { document: { querySelectorAll: () => [el] }, Date: { now: () => NOW } },
  );
  context.tickQuestionClocks();
  assert.equal(left.textContent, "~45s left", "the countdown moved");
  assert.equal(fill.style.width, "75.00%", "the bar is the time left over the window");
  assert.deepEqual(el.toggled, [["is-low", false], ["is-over", false]]);

  el.dataset.qDeadline = String(NOW - 1000);
  el.toggled.length = 0;
  context.tickQuestionClocks();
  assert.equal(left.textContent, "time is up");
  assert.deepEqual(el.toggled, [["is-low", true], ["is-over", true]]);
  assert.deepEqual(controls.map((c) => c.disabled), [true, true], "the answer is gone at the deadline");
  assert.equal(note.textContent, "the window is over");
  context.tickQuestionClocks();
  assert.equal(note.textContent, "the window is over", "the note is written once, not every second");
});
