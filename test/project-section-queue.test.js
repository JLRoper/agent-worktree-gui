// The project event's section rebuild: queued one per project, drawn at most SECTION_REBUILD_BUDGET_MS a frame, and the
// same section markup whichever way the queue drains.
//
// WHY. Row #1156: after #1155 bounded the row flush, every task still over 16 ms on the busy fixture was the work a
// `project` event triggers (public/core/sse.js:198) - 3 to 15 ms per project, 19 to 50 projects per scan, one rebuild
// measured at 52.65 ms (docs/reports/project-section-rebuild-2.30.4.html). The fix queues the rebuild per project and
// drains it like the row flush: a budget a frame, one rebuild always run, the rest on the next frame, the re-rank
// coalesced with the batch.
//
// WHAT IS DRIVEN: the shipped queue, sliced out of public/core/sse.js by name (the pattern test/row-flush.test.js uses)
// and run over a fake page, a fake clock and a fake frame queue. The section markup the rebuild installs is read back
// off the fake section, so what is compared is the markup - the same-event-drawn-in-one-go section against the one the
// budgeted drain draws. The order of the reads is recorded too: the page position and the caret must be read before
// anything leaves the document, which is the whole reason that order exists.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const source = readFileSync(path.join(ROOT, "public/core/sse.js"), "utf8").replace(/\r\n/g, "\n");

function fn(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `the page carries ${name}()`);
  const end = source.indexOf("\n}\n", start);
  assert.ok(end > start, `${name}() is a top-level function`);
  return source.slice(start, end + 3);
}

const budget = Number(/const SECTION_REBUILD_BUDGET_MS = (\d+);/.exec(source)?.[1]);
const declarations = (() => {
  const start = source.indexOf("const pendingSections = new Map();");
  assert.ok(start >= 0, "the page carries the section queue");
  const end = source.indexOf("function queueProjectSection(", start);
  assert.ok(end > start, "queueProjectSection follows the queue's declarations");
  return `const SECTION_REBUILD_BUDGET_MS = ${budget};\n${source.slice(start, end)}`;
})();
const queueSource = ["queueProjectSection", "flushProjectSectionsImmediate", "flushProjectSectionsChunked", "beginSectionRebuild", "finishSectionRebuild"]
  .map(fn)
  .join("\n");

// ---- the fake page ----------------------------------------------------------------------------------------------
// A project section holds the markup it was drawn from and a body holding the row nodes that were carried across. The
// page logs every step in order, so a test can read both what the section ended up as and the order the rebuild read
// and moved things in.
function harness({ cost = 0, hidden = false, noRaf = false } = {}) {
  const clock = { t: 0 };
  const frames = [];
  const log = [];
  const sections = new Map();
  const state = { maxPending: 0, projects: new Map(), tbodyEls: new Map() };

  const makeBody = (kids = []) => ({
    isConnected: true,
    kids,
    get childNodes() {
      return this.kids;
    },
    replaceChildren(...next) {
      log.push("rows-carried");
      this.kids = next;
    },
  });

  const makeSection = (name, markup) => {
    const sec = {
      name,
      markup,
      isConnected: true,
      body: makeBody([`old-row:${name}`]),
      classList: { contains: () => false, add: () => {}, remove: () => {} },
      querySelector(sel) {
        return String(sel).startsWith("[data-tbody=") ? sec.body : null;
      },
      replaceWith(next) {
        log.push(`replace:${name}`);
        sections.set(name, next);
        next.body = makeBody([]); // a fresh section arrives with an empty tbody
      },
    };
    return sec;
  };

  const document = {
    hidden,
    querySelector(sel) {
      const m = /data-project="([^"]+)"/.exec(String(sel));
      return m ? sections.get(m[1]) || null : null;
    },
    createElement() {
      // The rebuild parses projectSection()'s markup through innerHTML and reads firstElementChild; the fake keeps the
      // markup string itself, which is what the equivalence is compared on.
      const holder = { firstElementChild: null };
      let html = "";
      Object.defineProperty(holder, "innerHTML", {
        get: () => html,
        set: (v) => {
          html = v;
          log.push("parse");
          const m = /data-project="([^"]+)"/.exec(v);
          holder.firstElementChild = makeSection(m ? m[1] : "", v);
        },
      });
      return holder;
    },
    scrollingElement: { scrollHeight: 10_000 },
  };

  const context = {
    Map,
    state,
    document,
    performance: { now: () => clock.t },
    CSS: { escape: (s) => String(s) },
    // The rebuild reads the page position and the caret BEFORE the section leaves the document (sse.js's comment says
    // why). Both are logged, so the order is asserted rather than assumed.
    window: {
      get scrollY() {
        log.push("read:scrollY");
        return 0;
      },
      innerHeight: 900,
      scrollTo: () => log.push("scroll"),
    },
    projectSection: (name) => {
      const rec = state.projects.get(name) || {};
      return `<section class="project" data-project="${name}"><span class="v">${rec.v ?? ""}</span></section>`;
    },
    captureTyping: () => {
      log.push("capture:caret");
      return { thread: "t", start: 4, end: 4 };
    },
    renderProjectRows: (name, opts) => {
      log.push(`rows:${name}:${opts && opts.typing ? "caret" : "none"}`);
      clock.t += cost;
    },
    beginDomMove: () => log.push("begin-move"),
    endDomMove: () => log.push("end-move"),
    restoreAddAgent: () => log.push("restore-add-agent"),
    renderAll: () => log.push("render-all"),
    queueReorderProjects: () => log.push("reorder"),
    flashProjectMs: () => 1200,
    setTimeout: (f) => 0,
    clearTimeout: () => {},
  };
  if (!noRaf) {
    context.requestAnimationFrame = (cb) => {
      frames.push(cb);
      if (frames.length > state.maxPending) state.maxPending = frames.length;
      return frames.length;
    };
  }
  vm.createContext(context);
  vm.runInContext(`${declarations}\n${queueSource}\nthis.queueProjectSection = queueProjectSection;`, context);
  return {
    context,
    state,
    log,
    clock,
    frames,
    sections,
    patch(name, v) {
      // A project on the board has a section; the first patch mounts the fake one.
      if (!sections.has(name)) sections.set(name, makeSection(name, ""));
      state.projects.set(name, { name, v });
      context.queueProjectSection(name);
    },
    // Run the next scheduled frame the way the browser would: one callback, in the order it was asked for.
    drainOne() {
      const cb = frames.shift();
      assert.ok(cb, "a frame was asked for");
      cb();
    },
    // Run every scheduled frame. A queue that never empties is a stall, and this is where it is caught.
    drainFrames(limit = 10_000) {
      let n = 0;
      while (frames.length && n < limit) {
        frames.shift()();
        n += 1;
      }
      assert.ok(n < limit, "the queue keeps asking for frames forever");
      return n;
    },
    pendingFrames: () => frames.length,
    markupOf: (name) => (sections.get(name) || {}).markup,
    rebuilt: () => log.filter((l) => l.startsWith("replace:")).map((l) => l.slice("replace:".length)),
  };
}

const names = (n) => Array.from({ length: n }, (_, i) => `p${String(i).padStart(2, "0")}`);

test("the budget is a frame's worth: 8 to 12 ms", () => {
  assert.ok(budget >= 8 && budget <= 12, `SECTION_REBUILD_BUDGET_MS is ${budget}`);
});

test("a page with no frame clock draws every queued project in the task it was asked from", () => {
  const h = harness({ noRaf: true });
  for (const n of names(4)) h.patch(n, "one");
  assert.equal(h.pendingFrames(), 0, "no frame was asked for");
  assert.deepEqual(h.rebuilt(), names(4), "all four sections were rebuilt");
  // With no frame clock every patch drains in its own task, so each one re-ranks once - that is the immediate path,
  // unchanged. What matters is that the re-rank follows the rebuild rather than running inside the event.
  assert.equal(h.log.filter((l) => l === "reorder").length, 4, "one re-rank per immediate drain");
  assert.equal(h.log[h.log.length - 1], "reorder", "and it follows the last rebuild");
});

test("a hidden tab draws every queued project in one task too", () => {
  const h = harness({ hidden: true });
  for (const n of names(3)) h.patch(n, "one");
  assert.equal(h.pendingFrames(), 0, "rAF does not run in a hidden tab, so none is asked for");
  assert.deepEqual(h.rebuilt(), names(3), "every section is drawn before the patch returns");
  assert.equal(h.log.filter((l) => l === "reorder").length, 3, "one re-rank per immediate drain");
});

test("the same section markup, whichever way the queue drains", () => {
  // The reference is the shape this change replaced: every project drawn on the spot, in one task, its section swapped
  // and repainted in the same go. That is the no-frame-clock path. Both are given the same final state, one patch each,
  // so what is compared is the markup and the order - never the coalescing, which has its own test below.
  const oneGo = harness({ noRaf: true });
  const budgeted = harness({ cost: 4 });
  for (const n of names(6)) {
    oneGo.patch(n, "final");
    budgeted.patch(n, "final");
  }
  const used = budgeted.drainFrames();
  assert.ok(used > 1, `the budgeted drain took ${used} frame(s)`);
  assert.deepEqual(oneGo.rebuilt(), names(6), "the reference draws every project once, in one task");
  assert.deepEqual(budgeted.rebuilt(), oneGo.rebuilt(), "the same projects are rebuilt, in the same order");
  for (const n of names(6)) {
    assert.equal(budgeted.markupOf(n), oneGo.markupOf(n), `${n} ends on the same markup`);
    assert.match(budgeted.markupOf(n), /<span class="v">final<\/span>/, `${n} is drawn from the state the event wrote`);
  }
  // The immediate path re-ranks once per patch (unchanged); the queued path re-ranks once for the whole batch, not once
  // per project and not once per frame.
  assert.equal(oneGo.log.filter((l) => l === "reorder").length, 6, "the immediate path re-ranks per patch, as before");
  assert.equal(budgeted.log.filter((l) => l === "reorder").length, 1, "the queued batch re-ranks once");
});

test("a project patched twice before its frame runs is rebuilt once, from the later patch", () => {
  const h = harness({ cost: 4 });
  h.patch("alpha", "first");
  h.patch("alpha", "second");
  h.patch("alpha", "third");
  h.drainFrames();
  assert.deepEqual(h.rebuilt(), ["alpha"], "one rebuild for three patches");
  assert.match(h.markupOf("alpha"), /<span class="v">third<\/span>/, "drawn from the state the last patch wrote");
});

test("one rebuild is always run per frame, even when a single one is over the budget", () => {
  const h = harness({ cost: 25 }); // more than the whole budget
  for (const n of names(4)) h.patch(n, "one");
  const used = h.drainFrames();
  assert.deepEqual(h.rebuilt(), names(4), "all four were rebuilt");
  // A frame carries at most one swap, and a repaint that costs more than the budget ends the frame, so four projects
  // cannot be one task however expensive a single one is.
  assert.ok(used >= 4, `one swap a frame, and the queue still drains (${used} frames)`);
  assert.equal(h.state.maxPending, 1, "at most one frame callback was ever pending");
});

test("a project patched again between frames is rebuilt once more, from the later patch", () => {
  const h = harness({ cost: 25 });
  h.patch("alpha", "first");
  h.patch("beta", "first");
  h.drainOne(); // one frame: alpha is rebuilt, beta is still queued
  assert.deepEqual(h.rebuilt(), ["alpha"]);
  h.patch("alpha", "second"); // arrives while beta is still pending
  h.drainFrames();
  assert.deepEqual(h.rebuilt(), ["alpha", "beta", "alpha"], "the later patch is its own rebuild, not dropped");
  assert.match(h.markupOf("alpha"), /<span class="v">second<\/span>/);
  assert.equal(h.state.maxPending, 1, "still one frame callback at a time");
});

test("nothing is skipped while a person types, and the reads still come before the swap", () => {
  const h = harness({ cost: 0 });
  h.patch("alpha", "one");
  h.drainFrames();
  const order = h.log;
  // Read the page position, then the caret, then the markup is parsed, and only then does the section leave the page.
  assert.deepEqual(order.slice(0, 5), ["read:scrollY", "capture:caret", "begin-move", "parse", "replace:alpha"], order.join(" > "));
  assert.ok(order.includes("rows:alpha:caret"), `the caret captured off the old section is handed to the row repaint: ${order.join(" > ")}`);
  assert.ok(!order.includes("render-all"), "an existing section is not replaced by a full board render");
});

test("the queue asks nothing about focus: no rebuild is skipped or deferred while the reader types", () => {
  const queue = ["queueProjectSection", "flushProjectSectionsImmediate", "flushProjectSectionsChunked", "beginSectionRebuild", "finishSectionRebuild"]
    .map(fn)
    .join("\n");
  assert.ok(!/activeElement|hasFocus|reply-box|composer/.test(queue), "no focus check may skip or defer the work");
});
