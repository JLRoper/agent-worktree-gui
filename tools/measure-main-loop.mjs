// The panel's main loop, measured: DOM size, timers, long tasks, frame bytes and click-to-paint.
//
//   node tools/measure-main-loop.mjs --base http://127.0.0.1:7391 --out <file.json> [--only clicks]
//
// WHAT IT IS. A read-only probe against a panel that is already serving. It boots nothing, changes no product file,
// and is never loaded by the panel: nothing in public/ names it and the panel's own loop does not run it. Delete this
// file and the panel is unchanged. The one thing it writes is a queue row, through the panel's own Add task form,
// because a write is the only way to observe the write path's push; it is pointed at a sandbox panel, never at a
// reading one.
//
// THE METHOD BEHIND EACH NUMBER:
//
//   http       every route the page polls, plain and gzip, bytes on the wire and the server's own ms.
//   boot       navigation -> first project section painted (or the page's own answer that it has no project at all,
//              `boot.sectionSeen: false`), and every request the load made.
//   timers     `setInterval` wrapped BEFORE any page script (addInitScript), so each timer's callback name, call
//              count and self time are facts; plus the /api reads the page makes during a quiet window.
//   dom        nodes on the page, rows in the DOM, rows inside the viewport, projects, job cards, console lines.
//   longtasks  PerformanceObserver('longtask') plus a rAF heartbeat recording every gap >= 20 ms.
//   frame      the page's OWN EventSource listener: bytes per frame, and the time applySnapshot /
//              applySnapshotDelta took, with the DOM nodes that apply added and removed.
//   clicks     click-to-paint per interaction from a CDP trace: the renderer's EventDispatch for the input, then the
//              first Paint after it. The RunTask the input started, with its largest child calls, is kept beside it.
//              The row arm ARMS THE BOARD FIRST (`armRows`): a fresh page draws rows only under an OPEN project, so
//              the arm opens a folder and a project through the page's own controls and waits until real rows are
//              DRAWN before it presses one. Every sample carries the board it was taken on - rows in state, rows
//              drawn, and the live runs - so a latency cannot be quoted without the board it belongs to.
//              THE QUIET READING IS ITS OWN READING (`waitQuiet`): before each sample the arm waits for the scan queue
//              to drain (inFlight 0, size 0), and a sample counts as quiet only when the queue was idle before it, no
//              scan COMPLETED during it, and no run was painting. `clickSummary` splits the samples into those two
//              sets and names the one a reader should compare against the 3.41.2 baseline. `--quiet-wait 0` takes the
//              busy board deliberately.
//              THREE BOARD SHAPES, NAMED. one project open (the baseline's shape), every section open
//              (`rowExpandAllOpen`, the app's own Expand all), and a browser that boots with a folder COLLAPSED
//              (`--force-collapsed-folder`), which is the only way the arm's folder half ever runs.
//   viewport   the size the context is ASKED for (--viewport, default 1440x1000, passed to withBrowser) and the size
//              the page reports it has,
//              read back with page.viewportSize() and window.innerWidth/innerHeight. The JSON's `viewport` is that
//              measured pair, never the constant, so a run cannot publish a size it never had.
//
// Exit code is 0 whatever the numbers say: this is a probe, not a gate. The one exception is the viewport: a page that
// did not open at the size asked for is a broken instrument, not a finding, so a disagreement exits 1 (JSON first).
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openPage, withBrowser } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const BASE = String(opt("--base", "http://127.0.0.1:7391")).replace(/\/$/, "");
const OUT = opt("--out", "");
// The size this harness asks for, applied at the withBrowser call below. It is a FLAG because the baseline this
// instrument is compared against (docs/reports/measure-main-loop-3.41.2.html) was measured at 1440x900 - the size
// its page really had while the JSON declared 1440x1000 (row 1370 made the constant apply). A run that compares two
// builds of one page must open both at the size the baseline had, so `--viewport 1440x900` reproduces it exactly.
const VIEWPORT = (() => {
  const raw = String(opt("--viewport", "1440x1000")).toLowerCase().split("x");
  const width = Number(raw[0]);
  const height = Number(raw[1]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error(`--viewport wants WIDTHxHEIGHT, got ${opt("--viewport", "1440x1000")}`);
  }
  return { width, height };
})();
const IDLE_MS = Number(opt("--idle-ms", 8000));
const ROUNDS = Number(opt("--rounds", 2));
const CLICK_ROUNDS = Number(opt("--click-rounds", 3));
const ONLY = opt("--only", "");
// HOW LONG THE ARM WILL WAIT FOR A QUIET BOARD BEFORE A SAMPLE (queue row KEY-741984). A sample taken while the scan
// scheduler is applying a project pass is a number measured against somebody else's work: the same build read 6.8 ms
// quiet and 14.5 ms with one scan applying and five queued. So each round now waits for the queue to drain first, and
// `--quiet-wait 0` is the explicit opt-out for a run that wants the busy board on purpose.
const QUIET_WAIT_MS = Number(opt("--quiet-wait", 90_000));
// FORCE THE COLLAPSED-FOLDER BRANCH. The page boots with every folder open, so the arm's folder half never ran on
// either proof (`opened.folder` was false both times). This flag puts `wm.collapsedRoots` in the page's own storage
// and reloads, which is exactly the browser the branch is defensive for, then lets the arm open the folder itself.
const FORCE_FOLDER = argv.includes("--force-collapsed-folder");

const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- HTTP ----------------------------------------------------------------------------------------------------
async function httpSample(route, { gzip = false } = {}) {
  const started = performance.now();
  const res = await fetch(`${BASE}${route}`, {
    headers: gzip ? { "accept-encoding": "gzip" } : {},
    signal: AbortSignal.timeout(120_000),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    route,
    gzip,
    status: res.status,
    ms: r1(performance.now() - started),
    bytes: buf.length,
    encoding: res.headers.get("content-encoding") || "identity",
  };
}

// THE PANEL'S SCAN COUNTER, AT THE MOMENT A CLICK IS MEASURED (queue row 1429). The same build read 74.6, 85.5 and
// 54.2 ms of layout for the first Queue switch across runs, and the difference was scans landing while the click ran:
// a scan's apply is synchronous on the page's one loop. /api/diagnostics carries the scheduler's own queue
// (lib/scan-queue.js stats), so a click row now says how many scans were in flight and queued when it was taken. A
// quiet arm is `inFlight: 0, size: 0`; a run with scans in flight is a number nobody can compare.
async function scanCounter() {
  try {
    const res = await fetch(`${BASE}/api/diagnostics`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    const d = await res.json();
    const q = d.scanQueue || {};
    return { inFlight: q.inFlight ?? null, size: q.size ?? null, completed: q.completed ?? null };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
}

async function measureHttp() {
  const routes = ["/api/state", "/api/board", "/api/jobs", "/api/assistant", "/api/collisions", "/api/deliverables", "/api/config", "/"];
  const out = [];
  for (const route of routes) out.push(await httpSample(route));
  for (const route of ["/api/state", "/api/board", "/api/jobs"]) out.push(await httpSample(route, { gzip: true }));
  for (let i = 0; i < 4; i++) out.push(await httpSample("/api/state"));
  return out;
}

// ---- page instrumentation ------------------------------------------------------------------------------------
// addInitScript runs before <html> exists, so the observer is attached to `document` (which does exist) and any throw
// is stashed on window.__probeErr instead of vanishing.
function probeScript() {
  const errs = [];
  window.__probeErr = errs;
  try {
    window.__probe = {
      t0: performance.now(),
      firstRowAt: null,
      firstSectionAt: null,
      long: [],
      gaps: [],
      timers: new Map(),
      fetches: [],
      frames: [],
      applies: [],
      churn: { added: 0, removed: 0 },
    };
    const P = window.__probe;
    new MutationObserver(() => {
      if (P.firstSectionAt === null && document.querySelector("section.project[data-project]")) {
        P.firstSectionAt = performance.now();
      }
      if (P.firstRowAt === null && document.querySelector("tr.row[data-key]")) P.firstRowAt = performance.now();
    }).observe(document, { subtree: true, childList: true });
    // A rebuild is a node identity, not a presence: count added AND removed, 1 + descendants each, or every
    // replacement reads as half the churn it is.
    new MutationObserver((records) => {
      for (const rec of records) {
        for (const n of rec.addedNodes) if (n.nodeType === 1) P.churn.added += 1 + n.querySelectorAll("*").length;
        for (const n of rec.removedNodes) if (n.nodeType === 1) P.churn.removed += 1 + n.querySelectorAll("*").length;
      }
    }).observe(document, { subtree: true, childList: true });
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) P.long.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) });
      }).observe({ entryTypes: ["longtask"] });
    } catch (e) {
      errs.push("longtask observer: " + String(e && e.message));
    }
    let last = performance.now();
    const beat = () => {
      const now = performance.now();
      const gap = now - last;
      if (gap >= 20) P.gaps.push({ at: Math.round(now), gap: Math.round(gap) });
      last = now;
      requestAnimationFrame(beat);
    };
    requestAnimationFrame(beat);
    const origSI = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...rest) => {
      const name = (fn && (fn.name || String(fn).slice(0, 40))) || "anonymous";
      const rec = P.timers.get(name) || { name, ms, calls: 0, total: 0, max: 0 };
      P.timers.set(name, rec);
      const wrapped = (...a) => {
        const s = performance.now();
        try {
          return fn(...a);
        } finally {
          const d = performance.now() - s;
          rec.calls += 1;
          rec.total += d;
          if (d > rec.max) rec.max = d;
        }
      };
      return origSI(wrapped, ms, ...rest);
    };
    const origFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      const rec = { url, at: Math.round(performance.now()), ms: null };
      P.fetches.push(rec);
      const s = performance.now();
      return origFetch(input, init).finally(() => {
        rec.ms = Math.round(performance.now() - s);
      });
    };
  } catch (e) {
    errs.push("probe: " + String((e && e.stack) || e));
  }
}

// Wraps the app's snapshot appliers once the page's own scripts have declared them. Function declarations in a classic
// script are window properties, so replacing the property replaces the binding every bare-name call site reads.
function wrapAppliersScript() {
  try {
    const P = window.__probe;
    let wrapped = 0;
    for (const name of ["applySnapshot", "applySnapshotDelta"]) {
      const fn = window[name];
      if (typeof fn !== "function" || fn.__wrapped) continue;
      const w = function (...a) {
        const s = performance.now();
        const c0 = { ...P.churn };
        try {
          return fn.apply(this, a);
        } finally {
          const ms = performance.now() - s;
          P.applies.push({
            name,
            ms: Math.round(ms * 10) / 10,
            at: Math.round(performance.now()),
            added: P.churn.added - c0.added,
            removed: P.churn.removed - c0.removed,
            delta: Boolean(a[0] && a[0].delta),
          });
        }
      };
      w.__wrapped = true;
      window[name] = w;
      wrapped += 1;
    }
    return wrapped;
  } catch (e) {
    window.__probeErr.push("appliers: " + String((e && e.stack) || e));
    return -1;
  }
}

// The page's own EventSource, so `bytes` is the frame's exact payload and the count is per event type.
function attachStreamScript() {
  try {
    const P = window.__probe;
    // `state` is a top-level const in a classic script: readable by evaluation, NOT a window property. Reading
    // window.state here silently found nothing and the probe reported "attached: false" with no reason.
    const es = typeof state !== "undefined" ? state.es : null;
    if (!es || es.__probed) return false;
    es.__probed = true;
    const add = es.addEventListener.bind(es);
    for (const type of ["snapshot", "row", "jobs", "job", "assistant", "collisions", "treelist"]) {
      add(type, (e) => {
        const data = typeof e.data === "string" ? e.data : "";
        P.frames.push({
          type,
          bytes: data.length,
          at: Math.round(performance.now()),
          delta: type === "snapshot" ? /^\{"type":"snapshot","delta":true/.test(data.replace(/^\s+/, "")) : null,
        });
      });
    }
    return true;
  } catch (e) {
    window.__probeErr.push("stream: " + String((e && e.stack) || e));
    return false;
  }
}

// ---- CDP trace -----------------------------------------------------------------------------------------------
const TRACE_CATEGORIES = ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink.user_timing"];

async function withTrace(cdp, fn) {
  const events = [];
  const onData = (e) => {
    for (const ev of e.value || []) events.push(ev);
  };
  cdp.on("Tracing.dataCollected", onData);
  await cdp.send("Tracing.start", { categories: TRACE_CATEGORIES.join(","), transferMode: "ReportEvents" });
  let threw = null;
  try {
    await fn();
  } catch (e) {
    threw = e;
  }
  const done = new Promise((res) => cdp.once("Tracing.tracingComplete", res));
  await cdp.send("Tracing.end");
  await Promise.race([done, sleep(15000)]);
  cdp.off("Tracing.dataCollected", onData);
  if (threw) throw threw;
  return events;
}

// The input's own EventDispatch, then the first Paint at or after it. A frame the page could not paint (a long task)
// puts the Paint after the task, which is exactly the latency a reader feels.
function clickToPaint(events) {
  const dispatch = events.filter(
    (e) =>
      e.name === "EventDispatch" &&
      e.args &&
      e.args.data &&
      /click|keydown|pointerdown|mousewheel|wheel/.test(String(e.args.data.type || "")),
  );
  const paints = events.filter((e) => e.name === "Paint" && typeof e.ts === "number");
  if (!dispatch.length || !paints.length) return { dispatch: dispatch.length, paints: paints.length, ms: null };
  const at = dispatch[dispatch.length - 1].ts;
  const next = paints.find((p) => p.ts >= at);
  const task = events
    .filter((e) => e.name === "RunTask" && e.ts <= at && e.ts + (e.dur || 0) >= at)
    .sort((a, b) => (b.dur || 0) - (a.dur || 0))[0];
  const layout = events
    .filter((e) => (e.name === "UpdateLayoutTree" || e.name === "Layout") && e.ts >= at && e.ts <= (next ? next.ts : at + 50_000))
    .reduce((sum, e) => sum + (e.dur || 0), 0);
  const inside = task
    ? events
        .filter((e) => e.name === "FunctionCall" && e.ts >= task.ts && e.ts + (e.dur || 0) <= task.ts + (task.dur || 0))
        .sort((a, b) => (b.dur || 0) - (a.dur || 0))
        .slice(0, 4)
        .map((e) => ({
          fn: (e.args && e.args.data && e.args.data.functionName) || "",
          url: (e.args && e.args.data && e.args.data.url) || "",
          line: (e.args && e.args.data && e.args.data.lineNumber),
          ms: r1((e.dur || 0) / 1000),
        }))
    : [];
  // WHERE THE WAIT GOES. `ms` above is unchanged (dispatch to the first Paint); this block only decomposes it, so a
  // reader can see which phase owns the remaining time instead of guessing at it.
  //   queueMs      from the input's task starting to the input being dispatched: the page was already busy, and that
  //                work is somebody else's (a repaint, a scan, the previous frame)
  //   styleMs      UpdateLayoutTree, layoutMs  Layout, paintMs  Paint, measured over the span. style and layout
  //                normally run INSIDE the task, so they are parts of taskMs rather than additions to it
  //   taskWorkMs   the task inside the span, minus the style, layout and paint counted above
  //   afterTaskMs  from that task's end to the Paint: a later task, or the frame that could not start sooner
  //   top          the task's top-level calls as INCLUSIVE ms (a call that triggers layout contains it), so they name
  //                WHO spent the time and are not a share to be added to the others
  const spanEnd = next ? next.ts : at;
  const taskEnd = task ? task.ts + (task.dur || 0) : at;
  const insideTaskMs = Math.max(0, Math.min(spanEnd, taskEnd) - at);
  const sumIn = (name) => events.filter((e) => e.name === name && e.ts >= at && e.ts <= spanEnd).reduce((s, e) => s + (e.dur || 0), 0);
  const topCalls = task
    ? events
        .filter((e) => e.name === "FunctionCall" && e.ts >= at && e.ts + (e.dur || 0) <= taskEnd)
        .filter(
          (e) =>
            !events.some(
              (o) =>
                o !== e &&
                o.name === "FunctionCall" &&
                o.ts <= e.ts &&
                o.ts + (o.dur || 0) >= e.ts + (e.dur || 0) &&
                (o.dur || 0) > (e.dur || 0),
            ),
        )
        .sort((a, b) => (b.dur || 0) - (a.dur || 0))
    : [];
  const styleUs = sumIn("UpdateLayoutTree");
  const layoutUs = sumIn("Layout");
  const paintUs = sumIn("Paint");
  const phases = next
    ? {
        queueMs: task ? r1((at - task.ts) / 1000) : null,
        styleMs: r1(styleUs / 1000),
        layoutMs: r1(layoutUs / 1000),
        paintMs: r1(paintUs / 1000),
        taskWorkMs: task ? r1(Math.max(0, insideTaskMs - styleUs - layoutUs - paintUs) / 1000) : null,
        afterTaskMs: task ? r1(Math.max(0, spanEnd - taskEnd) / 1000) : null,
        spanMs: r1((spanEnd - at) / 1000),
        top: topCalls.slice(0, 6).map((e) => ({
          fn: (e.args && e.args.data && e.args.data.functionName) || "",
          url: String((e.args && e.args.data && e.args.data.url) || ""),
          line: (e.args && e.args.data && e.args.data.lineNumber),
          ms: r1((e.dur || 0) / 1000),
        })),
      }
    : null;
  return {
    kind: String(dispatch[dispatch.length - 1].args.data.type),
    dispatch: dispatch.length,
    paints: paints.length,
    ms: next ? r1((next.ts - at) / 1000) : null,
    layoutMs: r1(layout / 1000),
    taskMs: task ? r1((task.dur || 0) / 1000) : null,
    inside,
    phases,
  };
}

// ---- the page's own answers ----------------------------------------------------------------------------------
async function census(page) {
  return page.evaluate(() => {
    const all = document.querySelectorAll("*").length;
    const rows = [...document.querySelectorAll("tr.row[data-key]")];
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const inView = rows.filter((r) => {
      const b = r.getBoundingClientRect();
      return b.bottom > 0 && b.top < vh && b.right > 0 && b.left < vw;
    }).length;
    return {
      nodes: all,
      rowsInDom: rows.length,
      rowsInViewport: inView,
      projectsInDom: document.querySelectorAll("section.project[data-project]").length,
      projectsInState: typeof state !== "undefined" && state.projects ? state.projects.size : null,
      rowsInState: typeof state !== "undefined" && state.rows ? state.rows.size : null,
      expandedProjects: typeof state !== "undefined" && state.expandedProjects ? state.expandedProjects.size : null,
      expandedRows: typeof state !== "undefined" && state.expanded ? state.expanded.size : null,
      jobCardsInDom: document.querySelectorAll(".job[data-thread]").length,
      detailsInDom: document.querySelectorAll("tbody.detail").length,
      consoleLines: document.querySelectorAll("pre.job-out .line, pre.job-out div").length,
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: vh,
      innerWidth: vw,
    };
  });
}

// ---- THE BOARD A SAMPLE WAS TAKEN ON -------------------------------------------------------------------------
// A click-to-paint number is only comparable beside the board it happened on, and the two facts that move it are
// how many rows the page is holding and whether anything is RUNNING (a live run paints into the same loop the click
// needs). Both are read from the page's own state at the instant the sample is taken, never inferred from a scan
// afterwards: `rows` is `state.rows.size`, `drawn` is the `tr.row[data-key]` the DOM actually holds, `real` is how
// many of those are a worktree rather than a placeholder, and `liveRuns` is the job store's running/starting turns -
// the same predicate the card tick uses (public/board/second-hand.js:81).
async function boardAt(page) {
  return page.evaluate(() => {
    const has = typeof state !== "undefined" && state;
    const rows = [...document.querySelectorAll("tr.row[data-key]")];
    const real = rows.filter((el) => {
      const r = has && state.rows ? state.rows.get(el.dataset.key) : null;
      return r && !r.placeholder;
    }).length;
    const jobs = has && state.jobs && state.jobs.size ? [...state.jobs.values()] : [];
    const liveRuns = has && state.jobs ? jobs.filter((j) => j.status === "running" || j.status === "starting").length : null;
    return {
      rowsInState: has && state.rows ? state.rows.size : null,
      drawn: rows.length,
      real,
      liveRuns,
      jobs: has && state.jobs ? state.jobs.size : null,
      expandedProjects: has && state.expandedProjects ? state.expandedProjects.size : null,
      // The bar's own words for the same fact, so a reader can see the instrument and the panel agree.
      headerRunning: (document.querySelector("#top-stat-running")?.textContent || "").trim() || null,
    };
  });
}

// ---- ARMING THE BOARD: what a row click needs before it can happen --------------------------------------------
// WHY THIS EXISTS. Queue row 1527's instrument ran twice at 625 of 625 rows and both attempts died on its own
// precondition, verbatim `no real row on the board: []`. The board was full and the DOM was empty, because a fresh
// page draws rows only under an OPEN project section, and the phase that walked one open (`folds`) is SKIPPED by
// `--only clicks`: the arm was asking for a row it had never given the page a reason to draw. Changing the page's
// default section state to suit a measurement tool would have been the wrong repair, so the harness does what a
// reader does instead - open the folder, open the project, then wait until the rows are really there.
//
// It is SETUP, not the measured gesture: nothing here is timed into a sample. The project it opens is the one
// carrying the most REAL rows (the folds phase's "most rows" rule, plus the one thing a click needs: a row that is
// a worktree and not a placeholder), and every step it took is returned so the JSON can say how the number was
// reached. If the board has no project at all, or nothing under it has a real row, this returns with `armed: false`
// and the caller refuses - the precondition is NOT weakened into reading 0 ms on an empty board.
async function armRows(page, { deadlineMs = 20_000 } = {}) {
  const read = () => boardAt(page);
  const before = await read();
  if (before.real > 0) return { armed: true, how: "already", before, target: null, opened: { folder: false, project: false }, waitedMs: 0, after: before };

  // Which section to open: the most real rows, then the most rows. `root` is the folder key the DOM carries in
  // `data-root`, read through the page's own `rootOf` so the arm cannot invent a key the accordion does not use.
  const target = await page.evaluate(() => {
    if (typeof state === "undefined" || !state.projects || !state.projects.size) return { why: "no project on the board" };
    const counts = new Map();
    for (const [, r] of state.rows || []) {
      const cur = counts.get(r.project) || { project: r.project, rows: 0, real: 0 };
      cur.rows += 1;
      if (!r.placeholder) cur.real += 1;
      counts.set(r.project, cur);
    }
    let best = null;
    for (const name of state.projects.keys()) {
      const c = counts.get(name) || { project: name, rows: 0, real: 0 };
      if (!best || c.real > best.real || (c.real === best.real && c.rows > best.rows)) best = c;
    }
    const rec = state.projects.get(best.project);
    return { ...best, root: typeof rootOf === "function" ? rootOf(rec) : null };
  });
  if (!target || target.why) {
    return { armed: false, how: "no target", before, target: target || null, opened: { folder: false, project: false }, waitedMs: 0, after: before };
  }

  const opened = await page.evaluate(({ name, root }) => {
    const out = { folder: false, project: false };
    const rootKey = root && [...document.querySelectorAll("section.root-group[data-root]")].find((s) => s.dataset.root === root);
    if (rootKey && rootKey.classList.contains("collapsed")) {
      const head = rootKey.querySelector("[data-toggle-root]");
      if (head) {
        head.click();
        out.folder = true;
      }
    }
    const section = [...document.querySelectorAll("section.project[data-project]")].find((s) => s.dataset.project === name);
    if (!section) return { ...out, section: false };
    if (section.classList.contains("collapsed")) {
      const head = section.querySelector("[data-toggle-project]");
      if (head) {
        head.click();
        out.project = true;
      }
    }
    section.scrollIntoView({ block: "start" });
    return { ...out, section: true };
  }, { name: target.project, root: target.root });

  // WAIT FOR THE ROWS, do not sleep and hope. The window draws the rows it can see, so a section opened off-screen
  // draws nothing until it is scrolled in; the scroll is re-issued on the way through, because the page's own
  // collapse cascade corrects the scroll after an accordion opens.
  const startedAt = Date.now();
  let lastScroll = 0;
  let after = before;
  while (Date.now() - startedAt < deadlineMs) {
    after = await read();
    if (after.real > 0) break;
    if (Date.now() - lastScroll > 1000) {
      lastScroll = Date.now();
      await page.evaluate((name) => {
        const section = [...document.querySelectorAll("section.project[data-project]")].find((s) => s.dataset.project === name);
        section?.scrollIntoView({ block: "start" });
      }, target.project);
    }
    await sleep(150);
  }
  return { armed: after.real > 0, how: "opened", before, target, opened, waitedMs: Date.now() - startedAt, after };
}

// ---- THE QUIET BOARD, AS A GATE THE ARM KNOWS HOW TO WAIT FOR -------------------------------------------------
// The spread this row was filed on was not a board-size effect and not a page effect: rounds 2 to 5 of the 625-row arm
// ran while one project pass was applying and 5 to 13 more were queued, and a scan's apply is synchronous on the
// page's one loop. So an arm that wants a number comparable to the quiet 3.41.2 baseline has to WAIT for the board to
// have nothing in flight, and then prove it did: `quiet` is a fact read on the same beat as the sample, never an
// assumption about the run. `--quiet-wait 0` returns at once and the samples are then recorded as busy, which is the
// honest way to take a busy reading on purpose.
async function waitQuiet(deadlineMs = QUIET_WAIT_MS, stepMs = 250) {
  const startedAt = Date.now();
  const idle = (c) => Boolean(c) && !c.error && c.inFlight === 0 && c.size === 0;
  let at = await scanCounter();
  let polls = 1;
  if (deadlineMs <= 0) return { quiet: idle(at), waitedMs: 0, polls, at, why: idle(at) ? "queue idle at once" : "quiet wait disabled" };
  while (!idle(at) && Date.now() - startedAt < deadlineMs) {
    await sleep(stepMs);
    at = await scanCounter();
    polls += 1;
  }
  return {
    quiet: idle(at),
    waitedMs: Date.now() - startedAt,
    polls,
    at,
    why: idle(at) ? "the scan queue drained" : `the scan queue was still busy after ${deadlineMs}ms`,
  };
}

// WHAT MADE A SAMPLE NOT QUIET, in the page's own terms. A sample is quiet when the queue was idle when the board was
// read AND no scan COMPLETED between the read and the frame AND nothing was running. The completed counter is the one
// that catches a scan that landed INSIDE the click: `before` and `after` can both read 0/0 while a pass applied in
// between, and that sample is exactly the one a reader must not compare with a quiet baseline.
function quietVerdict({ board, scanBefore, scanAfter }) {
  const reasons = [];
  const idle = (c) => Boolean(c) && !c.error && c.inFlight === 0 && c.size === 0;
  if (!scanBefore) reasons.push("no scan counter before the sample");
  else if (scanBefore.error) reasons.push(`scan counter error: ${scanBefore.error}`);
  else if (!idle(scanBefore)) reasons.push(`${scanBefore.inFlight} scan(s) in flight, ${scanBefore.size} queued when the board was read`);
  if (scanBefore && scanAfter && Number.isFinite(scanBefore.completed) && Number.isFinite(scanAfter.completed) && scanAfter.completed !== scanBefore.completed) {
    reasons.push(`${scanAfter.completed - scanBefore.completed} scan(s) completed during the sample`);
  }
  if (board && board.liveRuns) reasons.push(`${board.liveRuns} live run(s) painting`);
  return { quiet: reasons.length === 0, why: reasons.length ? reasons.join("; ") : "queue idle before, nothing applied during, no live run" };
}

// ONE PLACE THAT SAYS WHICH NUMBER TO COMPARE. The brief's second question is not answered by a table with a scan
// column beside it: a reader needs the quiet reading NAMED, the busy ones kept as the other set, and the comparison
// rule in the same object. First quiet sample wins, because it is the one taken on the least-disturbed board.
function summarizeClicks(rounds) {
  const samples = (rounds || []).filter((r) => typeof r.ms === "number");
  const quiet = samples.filter((r) => r.quiet);
  const busy = samples.filter((r) => !r.quiet);
  const median = (list) => {
    if (!list.length) return null;
    const s = [...list].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : Math.round(((s[mid - 1] + s[mid]) / 2) * 10) / 10;
  };
  const pack = (list) => ({
    count: list.length,
    rounds: list.map((r) => r.round),
    ms: list.map((r) => r.ms),
    min: list.length ? Math.min(...list.map((r) => r.ms)) : null,
    max: list.length ? Math.max(...list.map((r) => r.ms)) : null,
    median: median(list.length ? list.map((r) => r.ms) : []),
    notQuietBecause: list.filter((r) => r.quietWhy && !r.quiet).map((r) => ({ round: r.round, why: r.quietWhy })),
  });
  return {
    rule:
      "quiet = the scan queue read inFlight 0 and size 0 when the board was read, no scan completed between the read and the click's first paint, and liveRuns 0",
    quiet: pack(quiet),
    busy: pack(busy),
    comparable: quiet.length
      ? {
          round: quiet[0].round,
          ms: quiet[0].ms,
          why: `quiet reading from round ${quiet[0].round}: the first sample with an idle scan queue, nothing applying during it and no live run`,
        }
      : {
          round: null,
          ms: null,
          why: `no quiet sample in this run: ${samples.length} sample(s), every one with work in flight or a scan applying - re-run with a longer --quiet-wait, or quote the busy set as a busy reading and not against the quiet baseline`,
        },
    samples: samples.map((r) => ({ round: r.round, ms: r.ms, quiet: r.quiet, quietWhy: r.quietWhy || null, scanBefore: r.scanBefore, scanAfter: r.scanAfter, liveRuns: r.board ? r.board.liveRuns : null })),
  };
}

async function snapshotState(page) {
  return page.evaluate(() => {
    const r = (n) => Math.round(n * 10) / 10;
    return {
      timers: [...window.__probe.timers.values()]
        .map((t) => ({ name: t.name, ms: t.ms, calls: t.calls, totalMs: r(t.total), maxMs: r(t.max) }))
        .sort((a, b) => b.totalMs - a.totalMs),
      fetches: window.__probe.fetches.map((f) => ({ url: f.url.replace(location.origin, ""), at: f.at, ms: f.ms })),
      long: window.__probe.long.slice(),
      gaps: window.__probe.gaps.slice(),
      frames: window.__probe.frames.slice(),
      applies: window.__probe.applies.slice(),
      churn: { ...window.__probe.churn },
    };
  });
}

async function click(page, selector, opts = {}) {
  const box = await page.locator(selector).nth(opts.nth || 0).boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  await page.mouse.click(box.x + Math.min(box.width / 2, opts.dx ?? 40), box.y + box.height / 2);
}

async function settleOnRows(page, ms = 4000) {
  // The app's own counters: a board still being scanned grows state.rows, so a flat window is the idle gate.
  let last = -1;
  let flatSince = Date.now();
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const n = await page.evaluate(() => (typeof state !== "undefined" && state.rows ? state.rows.size : 0));
    if (n !== last) {
      last = n;
      flatSince = Date.now();
    } else if (Date.now() - flatSince > ms) return n;
    await sleep(500);
  }
  return last;
}

// ---- main ----------------------------------------------------------------------------------------------------
// `viewport` stays null until the page has been asked what it actually has; only then is it written.
const result = { at: new Date().toISOString(), base: BASE, viewport: null, http: [], phases: { errors: [] } };
const phase = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    result.phases.errors.push({ name, error: String((e && e.message) || e) });
  }
};
const want = (name) => !ONLY || ONLY.split(",").includes(name);

result.http = await measureHttp();

await withBrowser(async ({ browser, page }) => {
  await page.addInitScript(probeScript);
  const cdp = await page.context().newCDPSession(page);
  const requests = [];
  page.on("request", (np) => requests.push({ url: np.url(), method: np.method(), at: Date.now() }));

  const navStart = Date.now();
  // THE BOARD, NOT ONLY ITS FIRST SECTION. A board with no project on it is a legal subject for this probe: it is
  // the board the click arm must REFUSE, and waiting on a section that will never be drawn killed the run with a
  // Playwright timeout before any phase could say so (a sandbox whose scan root holds nothing has zero projects and
  // zero rows on purpose). The section stays the fast path; without one, the probe waits for its own fetch log to say
  // /api/state ANSWERED and then gives the apply two seconds, so "no section" is the board's own fact rather than a
  // page that had not rendered yet.
  await openPage(page, BASE, { pathname: "/?perf=1" });
  const sectionSeen = await page
    .waitForSelector("section.project[data-project]", { timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  let snapshotHeard = null;
  if (!sectionSeen) {
    for (let i = 0; i < 120; i++) {
      snapshotHeard = await page.evaluate(() =>
        window.__probe ? window.__probe.fetches.some((f) => /\/api\/(state|board)/.test(f.url)) : false,
      );
      if (snapshotHeard) break;
      await sleep(250);
    }
    await sleep(2000);
  }

  // THE VIEWPORT IS MEASURED, NOT DECLARED. The context was opened at VIEWPORT; the page that produced every other
  // number here is the one asked what size it got. `viewport` is written from that answer, so the JSON and the page
  // cannot disagree: if they do, the JSON says agrees:false and the run exits 1 instead of publishing the claim.
  const askedViewport = page.viewportSize();
  const seenViewport = await page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio }));
  result.viewport = {
    width: seenViewport.width,
    height: seenViewport.height,
    source: "window.innerWidth x window.innerHeight",
    viewportSize: askedViewport ? { width: askedViewport.width, height: askedViewport.height } : null,
    requested: { width: VIEWPORT.width, height: VIEWPORT.height },
    devicePixelRatio: seenViewport.dpr,
    agrees:
      Boolean(askedViewport) &&
      askedViewport.width === seenViewport.width &&
      askedViewport.height === seenViewport.height &&
      seenViewport.width === VIEWPORT.width &&
      seenViewport.height === VIEWPORT.height,
  };
  console.log(
    `VIEWPORT asked ${VIEWPORT.width}x${VIEWPORT.height} | page.viewportSize ${
      askedViewport ? `${askedViewport.width}x${askedViewport.height}` : "null"
    } | page innerWidth x innerHeight ${seenViewport.width}x${seenViewport.height}`,
  );
  if (!result.viewport.agrees) console.error("VIEWPORT MISMATCH the page did not open at the size this harness asks for");

  result.phases.boot = {
    navMs: Date.now() - navStart,
    // Which boot path this run took: the first project section (a board with something on it), or the page's own
    // answer that it has no project at all (sectionSeen false, snapshotHeard true).
    sectionSeen,
    ...(await page.evaluate(() => ({
      firstSectionAt: window.__probe ? Math.round(window.__probe.firstSectionAt) : null,
      firstRowAt: window.__probe ? Math.round(window.__probe.firstRowAt) : null,
      domContentLoaded: Math.round(performance.getEntriesByType("navigation")[0]?.domContentLoadedEventEnd || 0),
      loadEvent: Math.round(performance.getEntriesByType("navigation")[0]?.loadEventEnd || 0),
      paints: performance.getEntriesByType("paint").map((p) => ({ name: p.name, at: Math.round(p.startTime) })),
      apiTiming: performance
        .getEntriesByType("resource")
        .filter((e) => e.name.includes("/api/"))
        .map((e) => ({ url: e.name.replace(location.origin, ""), start: Math.round(e.startTime), dur: Math.round(e.duration), bytes: e.transferSize || 0 })),
      rowsInState: typeof state !== "undefined" && state.rows ? state.rows.size : null,
    }))),
    requests: requests.slice(),
    snapshotHeard,
    probeErr: await page.evaluate(() => window.__probeErr || []),
  };
  result.phases.boot.requestCount = requests.length;
  result.phases.boot.byRoute = requests.reduce((m, r) => {
    const u = r.url.replace(BASE, "").split("?")[0];
    m[u] = (m[u] || 0) + 1;
    return m;
  }, {});

  result.phases.applierWrap = await page.evaluate(wrapAppliersScript);
  result.phases.settleRows = await settleOnRows(page, 4000);
  // state.es exists only once connect() has run, so the frame reader is attached after the board settles, and retried:
  // a probe that attached too early reads no frames and cannot say why.
  for (let i = 0; i < 20 && !result.phases.streamAttach; i++) {
    result.phases.streamAttach = await page.evaluate(attachStreamScript);
    if (!result.phases.streamAttach) await sleep(500);
  }
  await sleep(1500);
  result.phases.domBoot = await census(page);
  result.phases.bootState = await snapshotState(page);

  // ---- idle windows: what runs when nothing the reader did changed ------------------------------------------
  await phase("idle", async () => {
    if (!want("idle")) return;
    result.phases.idle = [];
    for (let round = 1; round <= ROUNDS; round++) {
      const before = await page.evaluate(() => Math.round(performance.now()));
      const c0 = await snapshotState(page);
      await sleep(IDLE_MS);
      const s = await snapshotState(page);
      result.phases.idle.push({
        round,
        idleMs: IDLE_MS,
        timers: s.timers,
        fetchesInWindow: s.fetches.filter((f) => f.at >= before),
        longTasks: s.long.filter((l) => l.start >= before),
        frameGaps: s.gaps.filter((g) => g.at >= before),
        frames: s.frames.filter((f) => f.at >= before),
        applies: s.applies.filter((a) => a.at >= before),
        churn: { added: s.churn.added - c0.churn.added, removed: s.churn.removed - c0.churn.removed },
        dom: await census(page),
      });
    }
  });

  // ---- a full frame APPLIED: what the page pays for a 4.5 MB read -----------------------------------------
  // `resync` is the app's own anti-entropy path (public/core/transport.js:93): a reconnect, a 30 s heartbeat that
  // fell behind, or the reader's own resync all come through it. Calling it here reads /api/state and applies it
  // through applySnapshot, so the long tasks and the DOM churn are the real ones.
  await phase("applyFrame", async () => {
    if (!want("applyFrame")) return;
    result.phases.applyFrame = [];
    for (let i = 0; i < 2; i++) {
      const before = await page.evaluate(() => Math.round(performance.now()));
      const c0 = await snapshotState(page);
      const t0 = Date.now();
      await page.evaluate(() => resync({ automatic: true }));
      const roundMs = Date.now() - t0;
      await sleep(2500);
      const s = await snapshotState(page);
      result.phases.applyFrame.push({
        round: i + 1,
        roundMs,
        applies: s.applies.filter((a) => a.at >= before),
        longTasks: s.long.filter((l) => l.start >= before),
        frames: s.frames.filter((f) => f.at >= before),
        churn: { added: s.churn.added - c0.churn.added, removed: s.churn.removed - c0.churn.removed },
        dom: await census(page),
      });
      await sleep(1500);
    }
  });

  // ---- WHERE an idle hitch comes from: one trace over a quiet window ---------------------------------------
  await phase("idleTrace", async () => {
    if (!want("idleTrace")) return;
    const ev = await withTrace(cdp, async () => {
      await sleep(IDLE_MS);
    });
    const tasks = ev
      .filter((e) => e.name === "RunTask" && (e.dur || 0) / 1000 >= 50)
      .sort((a, b) => (b.dur || 0) - (a.dur || 0))
      .slice(0, 12)
      .map((task) => ({
        ms: r1((task.dur || 0) / 1000),
        from: task.ts,
        inside: ev
          .filter((e) => e.name === "FunctionCall" && e.ts >= task.ts && e.ts + (e.dur || 0) <= task.ts + (task.dur || 0) && (e.dur || 0) > 2000)
          .sort((a, b) => (b.dur || 0) - (a.dur || 0))
          .slice(0, 5)
          .map((e) => ({
            fn: (e.args && e.args.data && e.args.data.functionName) || "",
            url: String((e.args && e.args.data && e.args.data.url) || "").replace(BASE, ""),
            line: (e.args && e.args.data && e.args.data.lineNumber),
            ms: r1((e.dur || 0) / 1000),
          })),
      }));
    result.phases.idleTrace = { tasks, totalTasks: ev.filter((e) => e.name === "RunTask").length };
  });

  // ---- what the page pays to RECEIVE a frame: parse only, same engine, same bytes -------------------------
  await phase("parse", async () => {
    if (!want("parse")) return;
    result.phases.parse = await page.evaluate(async () => {
      const out = [];
      for (let i = 0; i < 4; i++) {
        const t0 = performance.now();
        const res = await fetch("/api/state", { cache: "no-store" });
        const text = await res.text();
        const t1 = performance.now();
        const v = JSON.parse(text);
        const t2 = performance.now();
        out.push({ bytes: text.length, fetchMs: Math.round((t1 - t0) * 10) / 10, parseMs: Math.round((t2 - t1) * 10) / 10, projects: (v.projects || []).length });
      }
      return out;
    });
  });

  // ---- fold states: what the DOM costs, and who is drawn --------------------------------------------------
  await phase("folds", async () => {
    result.phases.folds = { closed: await census(page) };
    if (!want("folds")) return;
    const bigProject = await page.evaluate(() => {
      let best = null;
      for (const [name] of state.projects) {
        const n = state.rows ? [...state.rows.values()].filter((r) => r.project === name).length : 0;
        if (!best || n > best.n) best = { name, n };
      }
      return best;
    });
    result.phases.bigProject = bigProject;
    await page.evaluate((name) => document.querySelector(`[data-toggle-project="${CSS.escape(name)}"]`)?.click(), bigProject.name);
    await sleep(1500);
    result.phases.folds.oneOpen = await census(page);
    // All projects open: the worst fold state, through the app's own global Expand all (setEverythingOpen), which is
    // the same function Ctrl+] calls. A folder's button is not usable here: with one project open it reads
    // "Collapse all", so a blind press measures the wrong direction.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => setEverythingOpen(true));
    await sleep(6000);
    result.phases.folds.allOpen = await census(page);
    result.phases.renderAll = [];
    for (let i = 0; i < 3; i++) {
      const ms = await page.evaluate(() => {
        const s = performance.now();
        renderAll();
        return Math.round((performance.now() - s) * 10) / 10;
      });
      result.phases.renderAll.push(ms);
      await sleep(1500);
    }
    result.phases.folds.allOpenAfterRepaint = await census(page);
    // Back to the state a reader works in: a RELOAD, not a fold toggle. setEverythingOpen(false) also closes the
    // folder accordions, so a project reopened under a closed folder is in the DOM and not visible - which is what
    // made the first row-expand click find no box. A reload is also the honest baseline for the click phases.
    // Since the row-window series the page REMEMBERS the folds across a reload (public/app.js loadExpandedProjects
    // reads wm.expandedProjects), so a plain reload after the all-open window came back with 130 projects expanded
    // and 0 rows drawn, and the row-expand click found no row at all. The reset is the storage the page reads: drop
    // the wm.* keys, reload, and the board opens in the shipped default the 3.41.2 run assumed.
    const storedKeys = await page.evaluate(() => {
      const keys = Object.keys(localStorage).filter((k) => /^wm\./.test(k));
      for (const k of keys) localStorage.removeItem(k);
      return keys.length;
    });
    result.phases.folds.foldStorageCleared = storedKeys;
    await page.reload({ waitUntil: "domcontentloaded" });
    await sleep(2500);
    await page.evaluate(wrapAppliersScript);
    for (let i = 0; i < 20; i++) {
      if (await page.evaluate(attachStreamScript)) break;
      await sleep(500);
    }
    await settleOnRows(page, 3000);
    await page.evaluate((name) => document.querySelector(`[data-toggle-project="${CSS.escape(name)}"]`)?.click(), bigProject.name);
    await sleep(1800);
    // The window draws the rows it can see, so give it a frame or two to place them before the click phases read them.
    for (let i = 0; i < 20; i++) {
      if (await page.evaluate(() => document.querySelectorAll("tr.row[data-key]").length > 0)) break;
      await sleep(250);
    }
    result.phases.folds.afterReload = await census(page);
  });

  // ---- click to paint: a row expand -----------------------------------------------------------------------
  // A placeholder row is a turnover branch with no tree: pressing it opens nothing on purpose (app.js:9404), so the
  // probe picks a row whose state record is a real worktree, scrolls it into view, and clicks the centre of its
  // name cell with a real mouse event. The box is read AFTER the scroll, or a row scrolled into place that frame
  // reports the coordinates it had before the page moved.
  //
  // THE ARM COMES FIRST, on every round. A page that has just booted draws no rows at all until a project section is
  // open (armRows above), and this phase can be the FIRST phase a run executes (`--only clicks`), so it cannot rely
  // on the folds phase having walked one open. `rowArm` carries the evidence into the refusal below, so a board with
  // nothing to press says why in the same sentence it always did.
  let rowArm = null;
  const rowClick = async () => {
    const found = await page.evaluate(() => {
      const el = [...document.querySelectorAll("tr.row[data-key]")].find((e) => {
        const r = state.rows.get(e.dataset.key);
        return r && !r.placeholder;
      });
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      return el.dataset.key;
    });
    if (!found) {
      // Say WHAT the board had, or the next run repeats the same blind failure: the row-window means "no rows in the
      // DOM" and "rows drawn but all of them placeholders" are different faults with different repairs.
      const seen = await page.evaluate(() =>
        [...document.querySelectorAll("tr.row[data-key]")].map((e) => {
          const r = state.rows ? state.rows.get(e.dataset.key) : null;
          return { key: e.dataset.key, inState: Boolean(r), placeholder: r ? Boolean(r.placeholder) : null };
        }),
      );
      const arm = rowArm && {
        how: rowArm.how,
        target: rowArm.target,
        opened: rowArm.opened,
        waitedMs: rowArm.waitedMs,
        rowsInState: rowArm.after ? rowArm.after.rowsInState : null,
      };
      throw new Error(`no real row on the board: ${JSON.stringify(seen).slice(0, 500)} (arm: ${JSON.stringify(arm)})`);
    }
    await sleep(250);
    const box = await page.evaluate((key) => {
      const el = [...document.querySelectorAll("tr.row[data-key]")].find((e) => e.dataset.key === key);
      const td = el && el.querySelector("td.name");
      if (!td) return null;
      const b = td.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, visible: b.width > 0 && b.height > 0 };
    }, found);
    if (!box || !box.visible) throw new Error("row is not visible after scrolling it into view");
    await page.mouse.click(box.x + Math.min(40, box.w / 2), box.y + box.h / 2);
    return found;
  };
  await phase("rowExpand", async () => {
    if (!want("clicks")) return;
    result.phases.rowExpand = [];
    // THE FOLDER BRANCH, FORCED (--force-collapsed-folder). A page that boots with every folder open can never reach
    // the arm's `opened.folder` half, so this puts the page in the state the branch exists for: the root's key in the
    // page's own `wm.collapsedRoots` storage, then a reload. The arm finds a collapsed root, opens it with the root's
    // own head, and only then can it reach a row.
    if (FORCE_FOLDER) {
      const roots = await page.evaluate(() => {
        const fromDom = [...document.querySelectorAll("section.root-group[data-root]")].map((s) => s.dataset.root);
        const fromState = typeof boardRoots === "function" ? boardRoots() : [];
        return [...new Set([...fromDom, ...fromState])];
      });
      await page.evaluate((list) => {
        const now = new Set([...((() => { try { return JSON.parse(localStorage.getItem("wm.collapsedRoots") || "[]"); } catch { return []; } })()), ...list]);
        localStorage.setItem("wm.collapsedRoots", JSON.stringify([...now]));
      }, roots);
      await page.reload({ waitUntil: "domcontentloaded" });
      await sleep(2500);
      await page.evaluate(wrapAppliersScript);
      for (let i = 0; i < 20; i++) {
        if (await page.evaluate(attachStreamScript)) break;
        await sleep(500);
      }
      await settleOnRows(page, 3000);
      const held = await page.evaluate((list) => {
        const sections = [...document.querySelectorAll("section.root-group[data-root]")];
        return {
          stored: (() => { try { return JSON.parse(localStorage.getItem("wm.collapsedRoots") || "[]"); } catch { return null; } })(),
          roots: sections.map((s) => ({ root: s.dataset.root, collapsed: s.classList.contains("collapsed") })),
          rowsInState: typeof state !== "undefined" && state.rows ? state.rows.size : null,
          drawn: document.querySelectorAll("tr.row[data-key]").length,
          requested: list,
        };
      }, roots);
      result.phases.forcedFolder = { ...held, everyRootCollapsed: held.roots.length > 0 && held.roots.every((r) => r.collapsed) };
    }
    for (let i = 0; i < CLICK_ROUNDS; i++) {
      // ARM FIRST, and keep the FIRST arm's whole evidence: that is the record of how a board with no open section
      // came to have a row to press. Later rounds re-arm (a frame can rebuild the board) and only say so.
      rowArm = await armRows(page);
      if (!result.phases.rowArm) result.phases.rowArm = rowArm;
      const open = await page.evaluate(() => state.expanded.size);
      if (open) {
        const k = await rowClick();
        await sleep(700);
        result.phases.rowExpand.push({ round: i + 1, setup: "closed", key: k, stillOpen: await page.evaluate(() => state.expanded.size) });
      }
      // WAIT FOR A QUIET BOARD, and record the wait beside the sample: a scan applying inside the click is the one
      // thing the trace cannot attribute, so the arm does not take the sample until the queue is drained (or says how
      // long it waited and why it gave up).
      const quietWait = await waitQuiet();
      // The board at the instant of the sample: rows in state, rows drawn, live runs. The scan counter is read on
      // the same beat as the tab switch's, because a scan apply inside the click is the one thing the trace misses.
      const board = await boardAt(page);
      const scanBefore = await scanCounter();
      const ev = await withTrace(cdp, async () => {
        const k = await rowClick();
        await sleep(1000);
        result.phases.lastRowKey = k;
      });
      const c = clickToPaint(ev);
      const scanAfter = await scanCounter();
      const verdict = quietVerdict({ board, scanBefore, scanAfter });
      result.phases.rowExpand.push({
        round: i + 1,
        ...c,
        board,
        scanBefore,
        scanAfter,
        quietWait,
        quiet: verdict.quiet,
        quietWhy: verdict.why,
        armed: { how: rowArm.how, waitedMs: rowArm.waitedMs, target: rowArm.target ? rowArm.target.project : null, opened: rowArm.opened },
        opened: await page.evaluate((k) => state.expanded.has(k), result.phases.lastRowKey),
        detailRows: await page.evaluate(() => document.querySelectorAll("tbody.detail").length),
      });
      await sleep(300);
    }
    result.phases.clickSummary = summarizeClicks(result.phases.rowExpand);
  });

  // ---- click to paint: a tab switch (the assistant's Queue sub-tab, then Initiatives) ---------------------
  await phase("tabSwitch", async () => {
    if (!want("clicks")) return;
    result.phases.tabSwitch = [];
    await click(page, "#btn-assistant");
    await sleep(1500);
    for (let i = 0; i < CLICK_ROUNDS; i++) {
      const to = i % 2 === 0 ? "queue" : "chat";
      const scanBefore = await scanCounter();
      const ev = await withTrace(cdp, async () => {
        await click(page, `[data-as-subtab="${to}"]`);
        await sleep(1000);
      });
      result.phases.tabSwitch.push({
        round: i + 1,
        to,
        // The counter BEFORE the press and AFTER its frame: a scan that landed inside the click is the one thing this
        // arm cannot see from the trace alone, and it is what made the same build read 74.6 and 54.2 ms.
        scanBefore,
        scanAfter: await scanCounter(),
        ...clickToPaint(ev),
        cards: await page.evaluate(() => document.querySelectorAll("#as-queue .as-task").length),
      });
      await sleep(300);
    }
    await click(page, '[data-as-tab="initiatives"]');
    await sleep(800);
    const ev = await withTrace(cdp, async () => {
      await click(page, '[data-as-tab="assistant-1"]');
      await sleep(1200);
    });
    result.phases.tabSwitch.push({ round: "back", to: "assistant-1", ...clickToPaint(ev) });
  });

  // ---- click to paint: a queue edit (open the form, then save) --------------------------------------------
  await phase("queueEdit", async () => {
    if (!want("clicks")) return;
    result.phases.queueEdit = [];
    await click(page, '[data-as-tab="assistant-1"]');
    await sleep(500);
    await click(page, '[data-as-subtab="queue"]');
    await sleep(1800);
    // A <details>'s content is in the DOM while it is closed, so "the inputs exist" is not "the form is open": read
    // the open flag, press only when closed, and wait for the title box to be visible before typing in it.
    const isOpen = await page.evaluate(() => Boolean(document.querySelector("#as-queue details.as-qadd")?.open));
    if (!isOpen) {
      const ev = await withTrace(cdp, async () => {
        await click(page, "#as-queue details.as-qadd > summary");
        await sleep(700);
      });
      result.phases.queueEdit.push({
        step: "form open",
        ...clickToPaint(ev),
        open: await page.evaluate(() => Boolean(document.querySelector("#as-queue details.as-qadd")?.open)),
      });
    } else {
      result.phases.queueEdit.push({ step: "form open", skipped: "already open" });
    }
    const title = `perf probe ${Date.now()}`;
    const input = page.locator("#as-queue details.as-qadd input").first();
    await input.waitFor({ state: "visible", timeout: 5000 });
    await input.fill(title);
    const typed = await input.inputValue();
    const t0 = Date.now();
    const ev = await withTrace(cdp, async () => {
      await click(page, '#as-queue details.as-qadd button[data-as-qact="add"]');
      await sleep(4000);
    });
    const landed = await page.evaluate(
      (t) => ({
        painted: (document.querySelector("#as-queue")?.textContent || "").includes(t),
        count: document.querySelectorAll("#as-queue .as-task").length,
      }),
      title,
    );
    const posted = await page.evaluate(() => window.__probe.fetches.filter((f) => /\/api\/assistant\/queue/.test(f.url)).map((f) => ({ url: f.url, ms: f.ms })));
    result.phases.queueEdit.push({ step: "save", typed, roundTripMs: Date.now() - t0, landed, posted, ...clickToPaint(ev) });
  });

  // ---- scroll ---------------------------------------------------------------------------------------------
  await phase("scroll", async () => {
    if (!want("clicks")) return;
    result.phases.scroll = [];
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(300);
    for (let i = 0; i < CLICK_ROUNDS; i++) {
      // THE WINDOW IS THE GESTURE'S OWN, marked on the page clock. The old filter started at the last long task or
      // gap seen before the gesture and, on a page whose last long task was at boot, that included EVERY long task
      // since load: a scroll round reported 28 tasks of 100 to 290 ms while the idle windows beside it reported none.
      // Both ends are stamped here, so the row is what happened under the wheel and nothing else.
      const startedAt = await page.evaluate(() => Math.round(performance.now()));
      const ev = await withTrace(cdp, async () => {
        for (let k = 0; k < 12; k++) {
          await cdp.send("Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x: 700,
            y: 500,
            deltaX: 0,
            deltaY: 420,
            pointerType: "mouse",
          });
          await sleep(60);
        }
        await sleep(500);
      });
      const endedAt = await page.evaluate(() => Math.round(performance.now()));
      const s = await snapshotState(page);
      const c = clickToPaint(ev);
      result.phases.scroll.push({
        round: i + 1,
        ms: c.ms,
        taskMs: c.taskMs,
        windowMs: endedAt - startedAt,
        longTasks: s.long.filter((l) => l.start >= startedAt && l.start <= endedAt).map((l) => l.dur),
        gaps: s.gaps.filter((g) => g.at >= startedAt && g.at <= endedAt).map((g) => g.gap),
        scrollY: await page.evaluate(() => Math.round(window.scrollY)),
      });
      await sleep(300);
    }
  });
  // ---- click to paint: EVERY SECTION OPEN (the shape the row was missing a number for) --------------------
  // The row's third question: every click number this instrument has published was taken with ONE project open, which
  // is the baseline's shape and a reader's shape, but not the board with every section open. This phase opens them all
  // through the app's own global Expand all (setEverythingOpen, the same function Ctrl+] calls - a blind press on a
  // folder button measures the wrong direction), waits until the page says every project is expanded AND a real row is
  // drawn, then measures the same real mouse click. It runs LAST so the shapes before it are unaffected, and it keeps
  // the expanded count and drawn count beside the number so "every section open" is a measurement and not a label.
  await phase("rowExpandAllOpen", async () => {
    if (!want("clicks")) return;
    // THE BOARD, BACK IN FRONT. This phase runs after the tab switch and the queue edit, which leave the assistant
    // float open (`state.assistantOpen`, an overlay over the board): a click at a row's coordinates would land on the
    // float, not the row. Closing it through the page's own button is the same gesture a reader makes.
    const assistantClosed = await page.evaluate(() => {
      const open = typeof state !== "undefined" && state.assistantOpen;
      if (open) document.getElementById("btn-assistant")?.click();
      return Boolean(open);
    });
    if (assistantClosed) await sleep(1000);
    const before = await census(page);
    const projectsInState = before.projectsInState;
    if (!(projectsInState > 1)) {
      result.phases.rowExpandAllOpen = { skipped: `one project on the board (${projectsInState}): every section open is the shape it already has`, before };
      return;
    }
    const t0 = Date.now();
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      setEverythingOpen(true);
    });
    let board = await boardAt(page);
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline && !(board.expandedProjects >= projectsInState && board.real > 0)) {
      await sleep(500);
      board = await boardAt(page);
    }
    const expandMs = Date.now() - t0;
    const arm = await armRows(page);
    const quietWait = await waitQuiet();
    const atSample = await boardAt(page);
    const scanBefore = await scanCounter();
    const ev = await withTrace(cdp, async () => {
      await rowClick();
      await sleep(1000);
    });
    const c = clickToPaint(ev);
    const scanAfter = await scanCounter();
    const verdict = quietVerdict({ board: atSample, scanBefore, scanAfter });
    const sample = {
      shape: "every section open",
      ...c,
      board: atSample,
      scanBefore,
      scanAfter,
      quietWait,
      quiet: verdict.quiet,
      quietWhy: verdict.why,
      projectsInState,
      expandedProjects: atSample.expandedProjects,
      expandMs,
      allSectionsOpen: atSample.expandedProjects >= projectsInState,
      armed: { how: arm.how, waitedMs: arm.waitedMs, opened: arm.opened, target: arm.target ? arm.target.project : null },
      detailRows: await page.evaluate(() => document.querySelectorAll("tbody.detail").length),
    };
    result.phases.rowExpandAllOpen = { ...sample, summary: summarizeClicks([{ round: 1, ...sample }]) };
  });
}, { viewport: VIEWPORT });

mkdirSync(path.dirname(OUT || path.join(process.cwd(), "x.json")), { recursive: true });
if (OUT) writeFileSync(OUT, JSON.stringify(result, null, 1));
const brief = {
  viewport: result.viewport,
  errors: result.phases.errors,
  http: result.http.map((h) => `${h.route}${h.gzip ? " (gzip)" : ""} ${h.status} ${h.ms}ms ${h.bytes}B`),
  boot: {
    navMs: result.phases.boot.navMs,
    firstSectionAt: result.phases.boot.firstSectionAt,
    firstRowAt: result.phases.boot.firstRowAt,
    requests: result.phases.boot.requestCount,
    byRoute: result.phases.boot.byRoute,
    paints: result.phases.boot.paints,
    probeErr: result.phases.boot.probeErr,
  },
  settleRows: result.phases.settleRows,
  domBoot: result.phases.domBoot,
  idle: (result.phases.idle || []).map((r) => ({
    round: r.round,
    timers: r.timers,
    longTasks: r.longTasks.map((l) => l.dur),
    gaps: r.frameGaps.map((g) => g.gap),
    fetches: r.fetchesInWindow.map((f) => `${f.url} ${f.ms}ms`),
    frames: r.frames.map((f) => `${f.type}:${f.delta ? "delta" : "full"}:${f.bytes}B`),
    applies: r.applies,
    churn: r.churn,
  })),
  folds: result.phases.folds,
  bigProject: result.phases.bigProject,
  rowArm: result.phases.rowArm,
  forcedFolder: result.phases.forcedFolder,
  clickSummary: result.phases.clickSummary,
  applyFrame: (result.phases.applyFrame || []).map((r) => ({ round: r.round, roundMs: r.roundMs, applies: r.applies, longTasks: r.longTasks.map((l) => l.dur), frames: r.frames, churn: r.churn, dom: r.dom })),
  idleTrace: result.phases.idleTrace,
  rowExpand: (result.phases.rowExpand || []).map((r) => ({ round: r.round, ms: r.ms, taskMs: r.taskMs, layoutMs: r.layoutMs, kind: r.kind, inside: r.inside, phases: r.phases, detailRows: r.detailRows, board: r.board, armed: r.armed, quiet: r.quiet, quietWhy: r.quietWhy, quietWaitMs: r.quietWait ? r.quietWait.waitedMs : null, scanBefore: r.scanBefore, scanAfter: r.scanAfter })),
  rowExpandAllOpen: result.phases.rowExpandAllOpen
    ? {
        skipped: result.phases.rowExpandAllOpen.skipped || null,
        ms: result.phases.rowExpandAllOpen.ms,
        taskMs: result.phases.rowExpandAllOpen.taskMs,
        projectsInState: result.phases.rowExpandAllOpen.projectsInState,
        expandedProjects: result.phases.rowExpandAllOpen.expandedProjects,
        allSectionsOpen: result.phases.rowExpandAllOpen.allSectionsOpen,
        expandMs: result.phases.rowExpandAllOpen.expandMs,
        quiet: result.phases.rowExpandAllOpen.quiet,
        quietWhy: result.phases.rowExpandAllOpen.quietWhy,
        board: result.phases.rowExpandAllOpen.board,
        armed: result.phases.rowExpandAllOpen.armed,
        scanBefore: result.phases.rowExpandAllOpen.scanBefore,
        scanAfter: result.phases.rowExpandAllOpen.scanAfter,
      }
    : null,
  tabSwitch: (result.phases.tabSwitch || []).map((r) => ({ round: r.round, to: r.to, ms: r.ms, taskMs: r.taskMs, layoutMs: r.layoutMs, cards: r.cards, inside: r.inside, phases: r.phases, scanBefore: r.scanBefore, scanAfter: r.scanAfter })),
  queueEdit: result.phases.queueEdit,
  scroll: (result.phases.scroll || []).map((r) => ({ round: r.round, ms: r.ms, taskMs: r.taskMs, windowMs: r.windowMs, scrollY: r.scrollY, longTasks: r.longTasks, gaps: r.gaps })),
  renderAll: result.phases.renderAll,
  applierWrap: result.phases.applierWrap,
  streamAttach: result.phases.streamAttach,
};
console.log(JSON.stringify(brief, null, 1));
// The viewport is the one field this probe may not get wrong: a mismatch means the instrument, not the panel, is
// broken, so it is the only condition that leaves a non-zero code (the JSON has been written by now).
if (result.viewport && result.viewport.agrees === false) process.exitCode = 1;
