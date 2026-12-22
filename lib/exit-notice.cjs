// The exit notice a supervisor owes the helper that launched it (row 1424).
//
// TWO CLOCKS, ONE FACT. `pidAlive` reads the OS: a pid is gone. The exit CODE is a message the supervisor sends
// across an IPC channel, and on a loaded machine it lands after the pid is already gone. The helper's dead verdict
// used to be written on the first clock alone, so the record lost the code - the one fact a dead pid cannot tell -
// in about one run in eight at the suite's concurrency and never alone.
//
// This book is what makes the verdict WAIT ON THE CONDITION instead of on a delay: `notice()` records what the
// channel delivered, `close()` says the channel will never speak again, and `waitFor(pid)` returns the moment
// either fact covers the pid. The ceiling bounds a channel that is alive and silent; it is not the wait.
//
// It is its own module so the wait can be proved without racing a real supervisor: the ceiling is an input, and a
// notice can be delivered by the test at the instant it chooses.
"use strict";

function createExitBook({ ceilingMs = 4_000 } = {}) {
  const notices = new Map();
  const waiters = [];
  let closed = false;
  const wakeAll = () => {
    for (const wake of waiters.splice(0)) wake();
  };
  const key = (pid) => Number(pid);
  return {
    // What the supervisor reported: `{pid, code, signal}`. A notice that names no pid is not one.
    notice(exit) {
      const pid = key(exit && exit.pid);
      if (!Number.isInteger(pid) || pid <= 0) return;
      notices.set(pid, exit);
      wakeAll();
    },
    // The channel is gone: no notice can arrive for any pid, so a wait must not sit the ceiling out.
    close() {
      closed = true;
      wakeAll();
    },
    // The notice already in hand, or null. Never waits.
    seen(pid) {
      return notices.get(key(pid)) || null;
    },
    // The notice for this pid, as soon as it is known to be here or known never to come.
    async waitFor(pid) {
      const had = notices.get(key(pid));
      if (had) return had;
      if (closed) return null;
      await new Promise((resolve) => {
        const timer = setTimeout(wake, Math.max(0, Number(ceilingMs) || 0));
        function wake() {
          clearTimeout(timer);
          const at = waiters.indexOf(wake);
          if (at >= 0) waiters.splice(at, 1);
          resolve();
        }
        waiters.push(wake);
      });
      return notices.get(key(pid)) || null;
    },
  };
}

module.exports = { createExitBook };
