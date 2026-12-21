// ONE clock for the page: every periodic piece of work registers here, and the browser keeps ONE interval.
//
// WHY. public/app.js carried thirteen setInterval registrations at load, and the audit on row 1341 counted
// twenty-three timers on the running page spending 126 ms of callback time in an 8 s window, 1.6 percent of one main
// thread. Almost none of that was the wakeup: it was the DOM work each timer did on its own schedule, and the two
// fastest of them (a 250 ms focus applier and a 500 ms thinking sweeper) did it four and two times a second whether
// anything had changed or not. A quarter-second timer in a page that also re-renders is a permanent tax on every
// click, because a timer callback is a task the browser may put between the click and its paint.
//
// WHAT THIS IS. One heartbeat, 1000 ms. A task registers a period and a body; the tick runs the bodies that are due,
// in the order they were registered. A 5 s task runs on every fifth tick, a 30 s task on every thirtieth, and the
// tick itself is a loop over a handful of numbers, so a tick with nothing due costs microseconds. The clocks that
// used to own an interval each now run inside the SAME callback, which is the point: one entry in the task queue a
// second instead of four.
//
// A PERIOD BELOW THE BASE IS REFUSED. The 250 ms focus applier and the 500 ms thinking sweeper are the timers row
// 1344 exists to delete, and a clock that quietly accepted 250 ms would let them straight back in. The one sub-second
// timer the page keeps is the 400 ms console pin sweep, and it does not use this module: its cadence belongs to the
// scroll path, which rows 1342 and 1343 froze, and folding it into a 1 s clock would re-time scrolling.
//
// A THROWING TASK DOES NOT TAKE THE CLOCK WITH IT. The due time advances before the body runs, so a task that throws
// is late by exactly one period and cannot stall itself, its neighbours or the tick. The error is counted against
// the task that made it and handed to onError, which is the page's console: one broken painter must not stop the
// clocks or the polls.
//
// A HIDDEN PAGE IS SKIPPED, NOT OWED. A tab nobody is looking at repaints nothing (that rule is already in the
// painters, and it is what made coming back to the tab feel like a freeze). A skipped task still advances its due
// time, so coming back runs it once rather than once per missed period.
(function (root) {
  const BASE_MS = 1000;

  const round = (n) => Math.round(Number(n) * 100) / 100;

  // Two clocks, on purpose: a task's period is measured on the wall clock, which keeps counting while the tab is
  // throttled or the machine sleeps, and its cost is measured on the monotonic one, which a system clock adjustment
  // cannot move backwards. They default to the two the page already has.
  const wallDefault = () => Date.now();
  const monoDefault = () =>
    root.performance && typeof root.performance.now === "function" ? root.performance.now() : Date.now();

  function createClock(options = {}) {
    const base = Number(options.base) > 0 ? Number(options.base) : BASE_MS;
    const wallNow = options.wallNow || wallDefault;
    const monoNow = options.monoNow || monoDefault;
    const startTimer = options.setTimer || ((fn, ms) => root.setInterval(fn, ms));
    const stopTimer = options.clearTimer || ((handle) => root.clearInterval(handle));
    const isHidden = options.hidden || (() => Boolean(root.document && root.document.hidden));
    const onError = options.onError || ((err, name) => root.console && root.console.error(`clock: ${name} threw`, err));

    const tasks = new Map();
    let handle = null;
    let ticks = 0;

    function add(name, every, run, opts = {}) {
      const id = String(name || "").trim();
      if (!id) throw new Error("a clock task needs a name");
      if (typeof run !== "function") throw new Error(`clock task ${id} needs a body`);
      const period = Number(every);
      if (!Number.isFinite(period) || period <= 0) throw new Error(`clock task ${id} needs a period in ms`);
      if (period < base) {
        throw new Error(
          `clock task ${id} asks for ${period} ms, below the clock's ${base} ms base: a sub-second task does not belong on this clock`,
        );
      }
      tasks.set(id, {
        name: id,
        every: period,
        run,
        skipHidden: opts.skipHidden !== false,
        due: wallNow() + period,
        calls: 0,
        ms: 0,
        errors: 0,
        skipped: 0,
      });
      start();
      return tasks.get(id);
    }

    function remove(name) {
      return tasks.delete(String(name || "").trim());
    }

    function has(name) {
      return tasks.has(String(name || "").trim());
    }

    function size() {
      return tasks.size;
    }

    // NAMED, so the page's timer census reads what the one interval is: a browser test that wraps setInterval
    // (tools/measure-main-loop.mjs) lists each callback by name, and "panelClockTick" is the whole page's periodic
    // work in one entry.
    function panelClockTick() {
      ticks += 1;
      const at = wallNow();
      const hiddenNow = Boolean(isHidden());
      for (const task of tasks.values()) {
        if (at < task.due) continue;
        task.due = at + task.every;
        if (hiddenNow && task.skipHidden) {
          task.skipped += 1;
          continue;
        }
        const started = monoNow();
        try {
          task.run();
        } catch (err) {
          task.errors += 1;
          onError(err, task.name);
        } finally {
          task.ms += monoNow() - started;
          task.calls += 1;
        }
      }
      return ticks;
    }

    function start() {
      if (handle) return handle;
      handle = startTimer(panelClockTick, base);
      return handle;
    }

    function stop() {
      if (!handle) return false;
      stopTimer(handle);
      handle = null;
      return true;
    }

    function running() {
      return Boolean(handle);
    }

    function census() {
      return {
        base,
        running: running(),
        ticks,
        tasks: [...tasks.values()].map((task) => ({
          name: task.name,
          every: task.every,
          calls: task.calls,
          ms: round(task.ms),
          errors: task.errors,
          skipped: task.skipped,
        })),
      };
    }

    return { base, add, remove, has, size, tick: panelClockTick, start, stop, running, census };
  }

  // The page's own clock. It is built on first use, so loading this file costs the page no timer at all: a page that
  // registers nothing never wakes up.
  let shared = null;
  const sharedClock = () => {
    if (!shared) shared = createClock();
    return shared;
  };

  root.wtClock = {
    BASE_MS,
    createClock,
    get clock() {
      return sharedClock();
    },
    add(name, every, run, opts) {
      return sharedClock().add(name, every, run, opts);
    },
    remove(name) {
      return sharedClock().remove(name);
    },
    has(name) {
      return sharedClock().has(name);
    },
    census() {
      return sharedClock().census();
    },
    start() {
      return sharedClock().start();
    },
    stop() {
      return sharedClock().stop();
    },
  };
})(globalThis);
