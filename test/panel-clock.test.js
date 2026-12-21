// ONE clock for the page: every periodic piece of work registers here, and the browser gets ONE interval.
//
// WHAT THIS PINS. public/app.js carried thirteen setInterval registrations at load, and the audit on row 1341
// counted twenty-three timers on the running page spending 126 ms of callback time in an 8 s window. The cost was
// never the wakeup: it was the DOM work each timer did on its own schedule, and the 250 ms and 500 ms ones did it
// four and two times a second whether anything had changed or not. This module is the replacement. One 1 s
// heartbeat, a task becomes due at its own period, and the clocks all run inside one tick.
//
// A SUB-SECOND PERIOD IS REFUSED ON PURPOSE. The 250 ms focus applier and the 500 ms thinking sweeper are the two
// timers row 1344 exists to delete; a clock that quietly accepted 250 ms would let them straight back in. The one
// sub-second timer the page keeps (the 400 ms console pin sweep) does not use this module, because its cadence is
// the scroll path's and folding it into a 1 s clock would re-time scrolling.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../public/core/panel-clock.js", import.meta.url), "utf8");

// The page as far as this module can see it: one recording setInterval, and nothing else it needs.
function page() {
  const timers = [];
  const context = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Map,
    Array,
    Object,
    Error,
    setInterval: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearInterval: (handle) => {
      const at = timers.map((t) => t.handle).indexOf(handle);
      if (at >= 0) timers.splice(at, 1);
    },
  };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: "panel-clock.js" });
  return { wtClock: context.wtClock, timers };
}

// A clock whose wall clock the test moves by hand.
function handClock(t, options = {}) {
  const { wtClock } = page();
  return wtClock.createClock({ wallNow: () => t.at, monoNow: () => t.at, ...options });
}

test("the module starts no timer of its own until something registers", () => {
  const { wtClock, timers } = page();
  assert.equal(typeof wtClock.createClock, "function");
  assert.equal(timers.length, 0, "loading the module costs the page no timer");
  void wtClock;
});

test("one interval drives every task, whatever its period", () => {
  const t = { at: 0 };
  const { wtClock, timers } = page();
  const clock = wtClock.createClock({ wallNow: () => t.at, monoNow: () => t.at });
  const ran = [];
  clock.add("clocks", 1000, () => ran.push("clocks"));
  clock.add("roster", 5000, () => ran.push("roster"));
  clock.add("resync", 30000, () => ran.push("resync"));
  assert.equal(timers.length, 1, "three tasks, one browser timer");
  assert.equal(timers[0].ms, 1000, "the heartbeat is the 1 s clock");
  for (let i = 0; i < 8; i++) {
    t.at += 1000;
    timers[0].fn();
  }
  assert.equal(ran.filter((n) => n === "clocks").length, 8, "a 1 s task runs once a second");
  assert.equal(ran.filter((n) => n === "roster").length, 1, "a 5 s task runs once in eight ticks");
  assert.equal(ran.filter((n) => n === "resync").length, 0, "a 30 s task has not come due");
});

test("the clocks run inside ONE tick, in the order they were registered", () => {
  const t = { at: 0 };
  const { wtClock, timers } = page();
  const clock = wtClock.createClock({ wallNow: () => t.at, monoNow: () => t.at });
  const order = [];
  clock.add("live", 1000, () => order.push("live"));
  clock.add("second-hand", 1000, () => order.push("second-hand"));
  clock.add("questions", 1000, () => order.push("questions"));
  t.at += 1000;
  timers[0].fn();
  assert.deepEqual(order, ["live", "second-hand", "questions"], "one callback, three clocks");
});

test("a task that throws cannot stop the clock or its neighbours", () => {
  const t = { at: 0 };
  const { wtClock, timers } = page();
  const errors = [];
  const clock = wtClock.createClock({ wallNow: () => t.at, monoNow: () => t.at, onError: (e, name) => errors.push(name) });
  let after = 0;
  clock.add("bad", 1000, () => {
    throw new Error("a task threw");
  });
  clock.add("good", 1000, () => {
    after += 1;
  });
  t.at += 1000;
  timers[0].fn();
  t.at += 1000;
  timers[0].fn();
  assert.equal(after, 2, "the task after a throwing one still runs, on both ticks");
  assert.deepEqual(errors, ["bad", "bad"], "the throw is reported against the task that made it");
  const bad = clock.census().tasks.find((task) => task.name === "bad");
  assert.equal(bad.errors, 2);
  assert.equal(clock.running(), true, "the clock is still up");
});

test("a hidden page skips a repainter and does not burst when the reader comes back", () => {
  const t = { at: 0 };
  let hidden = true;
  const { wtClock, timers } = page();
  const clock = wtClock.createClock({ wallNow: () => t.at, monoNow: () => t.at, hidden: () => hidden });
  let calls = 0;
  clock.add("paint", 1000, () => {
    calls += 1;
  });
  for (let i = 0; i < 5; i++) {
    t.at += 1000;
    timers[0].fn();
  }
  assert.equal(calls, 0, "nothing painted while nobody was looking");
  assert.equal(clock.census().tasks[0].skipped, 5, "the ticks are counted as skipped, not owed");
  hidden = false;
  t.at += 1000;
  timers[0].fn();
  assert.equal(calls, 1, "coming back runs the task once, not five times");
});

test("a task that must run in the background asks for it", () => {
  const t = { at: 0 };
  const { wtClock, timers } = page();
  const clock = wtClock.createClock({ wallNow: () => t.at, monoNow: () => t.at, hidden: () => true });
  let calls = 0;
  clock.add("deliver", 1000, () => {
    calls += 1;
  }, { skipHidden: false });
  t.at += 1000;
  timers[0].fn();
  assert.equal(calls, 1);
});

test("a sub-second period is refused, so the 250 ms and 500 ms ticks cannot come back", () => {
  const t = { at: 0 };
  const clock = handClock(t);
  assert.throws(() => clock.add("focus", 250, () => {}), /below the clock/);
  assert.throws(() => clock.add("thinking", 500, () => {}), /below the clock/);
  assert.equal(clock.size(), 0, "a refused task is not registered");
});

test("remove takes a task off the clock and re-adding replaces it", () => {
  const t = { at: 0 };
  const { wtClock, timers } = page();
  const clock = wtClock.createClock({ wallNow: () => t.at, monoNow: () => t.at });
  let first = 0;
  let second = 0;
  clock.add("reorder", 5000, () => {
    first += 1;
  });
  clock.remove("reorder");
  t.at += 5000;
  timers[0].fn();
  assert.equal(first, 0, "a removed task does not run");
  clock.add("reorder", 5000, () => {
    second += 1;
  });
  t.at += 5000;
  timers[0].fn();
  assert.equal(second, 1);
  assert.equal(clock.census().tasks.length, 1, "the same name is one task, at its newest period");
});

test("the census names every task with its period, its calls and what it cost", () => {
  const t = { at: 0 };
  const { wtClock, timers } = page();
  const clock = wtClock.createClock({ wallNow: () => t.at, monoNow: () => t.at });
  clock.add("clocks", 1000, () => {});
  clock.add("roster", 5000, () => {});
  for (let i = 0; i < 5; i++) {
    t.at += 1000;
    timers[0].fn();
  }
  const census = clock.census();
  assert.equal(census.base, 1000);
  assert.equal(
    JSON.stringify(census.tasks.map((task) => [task.name, task.every, task.calls])),
    JSON.stringify([
      ["clocks", 1000, 5],
      ["roster", 5000, 1],
    ]),
  );
});

test("the page's shared clock is one clock: three add calls make one timer", () => {
  const { wtClock, timers } = page();
  wtClock.add("clocks", 1000, () => {});
  wtClock.add("roster", 5000, () => {});
  wtClock.add("questions", 1000, () => {});
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 1000);
  assert.equal(wtClock.clock.census().tasks.length, 3);
});
