// THE BOOT'S SLICE BUDGET: how much synchronous work one pass may do before it hands the loop back.
//
// WHY. A restart's handshake is fast and its boot pass is not. Measured on this host at 06:21: the pass mapped 41
// projects and 400 trees in 52.7 s while the loop was held 18 times for 33.6 s in total, the worst hold 3274 ms, and
// 34 requests waited through it with the worst at 19996 ms. A reader pressing anything in that minute sees a dead
// panel, and that is the "the restart took ten minutes" the row is about even though the restart handshake was 23 s.
//
// The pass walks projects and trees in a fixed order and each unit it finishes is a small piece of work - a store
// write, a boarding record, a reconcile step - so the loop can be handed back between them. What it must NOT do is
// run a whole project, or a whole fleet of trees, inside one turn. This module is that rule in one place: a budget
// that says "you have held the loop for ~100 ms, give it a turn", and answers the same for a request that is waiting
// between two units even inside the window.
//
// It is deliberately NOT a scheduler: `take()` is called at unit boundaries by the code that owns them, so a unit
// that is itself one long synchronous span (a Windows process spawn under the endpoint filter, for instance) cannot
// be split by it. Those are removed from the boot pass instead of chunked (see fullPassProject's turnover note).
//
// The numbers are the row's own: a ~100 ms slice keeps one hold plus the unit that ends it under the 150 ms ceiling
// a reader can feel, and a test drives a pass over many fixture trees and asserts that the longest gap between two
// turns stays under it.

export const BOOT_SLICE_MS = 100;
export const BOOT_STALL_LIMIT_MS = 150;

// One turn of the loop, as a MACROTASK: a plain `await` (microtask) does not return control to the poll phase, so
// the HTTP handlers queued behind a pass would still wait. Same reason lib/scheduler-lifecycle.js's yieldToLoop
// uses setImmediate.
const turnOfLoop = () => new Promise((resolve) => setImmediate(resolve));

export function createSliceBudget({ sliceMs = BOOT_SLICE_MS, now = Date.now, yieldTo = null, pending = null } = {}) {
  const turn = typeof yieldTo === "function" ? yieldTo : turnOfLoop;
  let since = now();
  let yields = 0;
  return {
    sliceMs,
    get yields() {
      return yields;
    },
    // The loop owes no turn yet: has this slice been spent, and is anyone waiting?
    spent(at = now()) {
      if (typeof pending === "function" && pending() === true) return true;
      return at - since >= sliceMs;
    },
    // Hand the loop back when the slice is spent or a request is waiting. `force` is for a phase boundary: a pass
    // that is about to start a different kind of work gives the loop a turn whether or not this slice is spent.
    async take({ force = false } = {}) {
      if (!force && !this.spent()) return false;
      await turn();
      yields += 1;
      since = now();
      return true;
    },
  };
}
