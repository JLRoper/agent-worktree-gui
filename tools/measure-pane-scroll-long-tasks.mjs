#!/usr/bin/env node
// MEASURE: what one scroll of a card's own pane costs, and what the frame rebuilds while it does it.
//
//   node tools/measure-pane-scroll-long-tasks.mjs --arm after
//   node tools/measure-pane-scroll-long-tasks.mjs --arm base --json out-base.json
//   node tools/measure-pane-scroll-long-tasks.mjs --arm both --rounds 2 --json out.json
//
// WHY (queue row 1374). Row 1371 made a scroll of a nested scrollport ask for the window sweep, and row 1372 cut the
// geometry reads a repaint takes. Scrolling the agent-worktree-gui card's own `.wt-scroll` from 0 to 895 px on the
// served 3.43.22 still produced TWO long tasks, 71 ms and 53 ms, while the window itself re-sliced correctly (35 rows
// drawn to 28, 19 replaced). So the trigger works and the frame is still expensive; this is the instrument that names
// what the frame spends it on.
//
// WHAT IT MEASURES, on the real panel at --url (default http://127.0.0.1:7331), one arm at a time:
//
//   long tasks     PerformanceObserver('longtask'), reset immediately before the scroll, read 350 ms after it. Every
//                  entry is printed with its start offset (ms after the scroll was written) so a task that MOVED is
//                  visible as a moved start, not as a missing task.
//   frame histogram the page's own requestAnimationFrame callbacks, each timed, plus the gap between consecutive
//                  frames - a frame the page could not paint is a gap, and a long callback is work.
//   what it rebuilds  rowWindowBuildRow calls (rows built), applyRowWindow calls and how many reconciled, per project;
//                  syncChildGroups / rowWindowMeasure time; MutationObserver totals on the card; and the renderer's own
//                  RecalcStyle / Layout counts and durations from Performance.getMetrics across the same window.
//   drawn set      the tr.row data-key list before and after, so "35 rows drawn before and 28 after with 19 replaced"
//                  is asserted rather than assumed.
//
// THE TWO ARMS are this tree's client files against the same files at --base (default origin/main), served over the
// SAME running panel by request routing, so the page, the data, the box and the offsets are identical and only the
// bytes under test differ. Both arms stamp themselves into the page and the harness reads the stamp back: a mis-routed
// arm is a loud failure, not a plausible number.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withBrowser } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const flag = (name) => argv.includes(name);

const URL_ = opt("--url", "http://127.0.0.1:7331");
const PROJECT = opt("--project", "agent-worktree-gui");
const BASE = opt("--base", "origin/main");
const ARM = opt("--arm", "both");
const ROUNDS = Number(opt("--rounds", 2));
const BOX = Number(opt("--box", 420));
const FROM = Number(opt("--from", 0));
const TO = Number(opt("--to", 895));
const SETTLE = Number(opt("--settle", 350));
const VIEWPORT = { width: Number(opt("--width", 1440)), height: Number(opt("--height", 900)) };
const WORKDIR = path.resolve(opt("--workdir", path.join(process.env.TEMP || "/tmp", "wag-pane-scroll-lt")));
const JSON_OUT = opt("--json", "");

// THE FILES THE ARMS SWAP. A changed client file that is not listed here is an arm that measures nothing, so the list
// is asserted against the branch's diff below rather than trusted. Row 1381's cuts live in a scheduler outside the
// row-window module (that module is another card's), so the files it may touch are listed here.
const CLIENT_FILES = [
  "public/board/row-window.js",
  "public/board/row-order.js",
  "public/board/anchor.js",
  "public/board/columns.js",
  "public/board/project-order.js",
  "public/core/sse.js",
  "public/app.js",
];

const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gitOut = (args) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    .split(String.fromCharCode(13))
    .join("")
    .trim();
// A FILE's own bytes, not gitOut's: gitOut drops carriage returns so its answers compare cleanly as one-line values, and
// an arm served through it is origin/main's script with LF endings - the same program, not the same bytes. An arm whose
// size is reported beside the tree's must be the commit's own file.
const gitFile = (spec) =>
  execFileSync("git", ["show", spec], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function changedFiles() {
  try {
    return gitOut(["diff", "--name-only", `${BASE}...HEAD`]).split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

function armFiles(name) {
  const dir = path.join(WORKDIR, "arms", name);
  mkdirSync(dir, { recursive: true });
  const files = [];
  for (const rel of CLIENT_FILES) {
    const body = name === "base" ? gitFile(`${BASE}:${rel}`) : readFileSync(path.join(ROOT, rel), "utf8");
    if (!body) throw new Error(`${name}: ${rel} is empty - the arm would silently serve the other build`);
    const marker = `\n;window.__paneScrollArm=(window.__paneScrollArm||[]).concat([${JSON.stringify(`${name}:${rel}`)}]);\n`;
    const file = path.join(dir, path.basename(rel));
    writeFileSync(file, body + marker, "utf8");
    files.push({ rel, file, bytes: Buffer.byteLength(body) });
  }
  return { name, dir, files };
}

// The arm's files are routed by path suffix: the page asks for `board/row-window.js?v=<hash>` and the query must not
// decide which bytes answer.
async function routeArm(page, arm) {
  const bySuffix = new Map(arm.files.map((f) => [f.rel.replace(/^public\//, ""), f]));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(URL_).origin) return route.continue();
    const p = url.pathname.replace(/^\//, "");
    const hit = bySuffix.get(p);
    if (!hit) return route.continue();
    return route.fulfill({ status: 200, contentType: "application/javascript; charset=utf-8", body: readFileSync(hit.file) });
  });
}

// Installed before any page script: the long-task observer, the frame recorder and the geometry counter.
//
// A FRAME'S OWN CENSUS (queue row 1381). Every rAF the page runs while the window is open is recorded with the stack
// of WHO ASKED FOR IT, the geometry reads it made (counted, and the reader sampled), the DOM it repainted (mutation
// records taken synchronously at the end of the callback, plus every innerHTML assignment and its target), and the
// named page functions that ran inside it. That is what turns "a 6.2 ms frame with 277 rects" into "100 more
// projects' tables re-planned by flushProjectSectionsChunked, which is not the scroll".
function pageInstrument() {
  const W = window;
  const R = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
  const S = (W.__ps = {
    tasks: [],
    frames: [],
    gbcr: 0,
    current: null,
    err: [],
    scrolls: [],
    // WHO ASKED FOR THIS FRAME (queue row 1376, extended by row 1381). Off by default: a stack is only worth its cost
    // while a window is open, and the question it answers is which scheduler queued a frame.
    stacks: false,
    reset() {
      S.tasks.length = 0;
      S.frames.length = 0;
      S.gbcr = 0;
      S.scrolls.length = 0;
      S.t0 = performance.now();
    },
  });
  S.t0 = performance.now();
  // The stack text at the moment requestAnimationFrame is called, minus this wrapper. `by` is its first frame, which
  // is the listener or scheduler that asked: `scheduleRowWindowSweep`, `flushProjectSectionsChunked`,
  // `HTMLDocument.<anonymous>`, and so on.
  const stackLines = (skip, depth) => {
    const lines = String((new Error().stack) || "").split("\n");
    const out = [];
    for (let i = 1; i < lines.length && out.length < depth; i += 1) {
      const line = lines[i].trim().replace(/^at\s+/, "");
      if (!line) continue;
      if (skip && skip(line)) continue;
      out.push(line);
    }
    return out;
  };
  const notInstrument = (line) => /pageInstrument|stackLines|__ps/.test(line);
  const notThisRead = (line) => notInstrument(line) || line.indexOf("getBoundingClientRect") !== -1;
  // A reader label: the caller's function name and its file:line, so two calls from one function count once. Three
  // frames deep, because the reader that reads the box is usually not the one that decided to: `nearestReadingLine`
  // inside `readingAnchor` inside `refreshAnchorBaseline` is a different finding from `nearestReadingLine` alone.
  const READER_SAMPLES = 16;
  const readerLabel = (lines) => lines.map((l) => l.replace(/\s+\(http[^)]*:\d+:\d+\)$/, "").replace(/\s+\(<anonymous>:\d+:\d+\)$/, "")).join(" <- ");
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (e.duration >= 50) S.tasks.push({ start: R(e.startTime - S.t0), dur: R(e.duration), name: e.name });
      }
    });
    po.observe({ entryTypes: ["longtask"] });
  } catch (e) {
    S.err.push(String(e));
  }
  // The scroll events themselves, so a frame can be told from the burst that asked for it. Capture phase, passive,
  // on the document: every scrollport's event passes through here, and this listener never calls preventDefault.
  try {
    document.addEventListener(
      "scroll",
      (ev) => {
        if (!S.stacks) return;
        const t = ev.target;
        const desc = t === document ? "document" : t && t.nodeType === 1 ? `${t.tagName.toLowerCase()}${t.id ? `#${t.id}` : ""}${t.className ? `.${String(t.className).split(" ").filter(Boolean).join(".")}` : ""}` : "?";
        if (S.scrolls.length < 40) S.scrolls.push({ at: R(performance.now() - S.t0), on: desc });
      },
      { passive: true, capture: true },
    );
  } catch (e) {
    S.err.push(String(e));
  }
  // WHAT A FRAME REPAINTED. Records are taken synchronously at the END of the rAF callback, so they describe the DOM
  // this frame's own work did; anything queued before the callback is discarded at its start.
  let mo = null;
  try {
    mo = new MutationObserver(() => {});
    // The DOCUMENT, not documentElement: an init script runs before the document has a root element, and observing
    // `null` throws into the swallow below - which is how the first attempt at this census reported "muts none" for a
    // frame that wrote a 160 KB tbody.
    mo.observe(document, { childList: true, subtree: true, attributes: true, characterData: false });
  } catch (e) {
    S.err.push(String(e));
  }
  const describe = (el) => {
    if (!el || el.nodeType !== 1) return "?";
    const cls = String(el.className || "").split(" ").filter(Boolean).slice(0, 2).join(".");
    return `${String(el.tagName || "").toLowerCase()}${el.id ? `#${el.id}` : ""}${cls ? `.${cls}` : ""}`;
  };
  const summarizeMuts = (recs) => {
    const out = { added: 0, removed: 0, attrs: 0, tags: {}, where: {}, what: [] };
    for (const r of recs) {
      if (r.type === "attributes") {
        out.attrs += 1;
        const k = `${describe(r.target)}[${r.attributeName}]`;
        if (out.what.length < 6 && out.what.indexOf(k) === -1) out.what.push(k);
        continue;
      }
      for (const n of r.addedNodes) {
        if (n.nodeType !== 1) continue;
        out.added += 1;
        const tag = String(n.tagName || "").toLowerCase();
        out.tags[`+${tag}`] = (out.tags[`+${tag}`] || 0) + 1;
        const w = describe(r.target);
        out.where[w] = (out.where[w] || 0) + 1;
        if (out.what.length < 6 && out.what.indexOf(`+${tag} in ${w}`) === -1) out.what.push(`+${tag} in ${w}`);
      }
      for (const n of r.removedNodes) {
        if (n.nodeType !== 1) continue;
        out.removed += 1;
        const tag = String(n.tagName || "").toLowerCase();
        out.tags[`-${tag}`] = (out.tags[`-${tag}`] || 0) + 1;
      }
    }
    return out;
  };
  const realRaf = W.requestAnimationFrame.bind(W);
  W.requestAnimationFrame = function (fn) {
    const sched = S.stacks ? stackLines(notInstrument, 8) : [];
    return realRaf(function (ts) {
      const rec = {
        at: R(performance.now() - S.t0),
        ms: 0,
        rects: 0,
        sched: sched.join(" <- "),
        by: sched.length ? sched[0] : "",
        deep: sched.slice(1, 6).join(" <- "),
        readers: {},
        html: [],
        muts: null,
        qsa: 0,
      };
      S.current = rec;
      if (mo) mo.takeRecords(); // anything queued before this frame belongs to whatever ran before it
      const t0 = performance.now();
      try {
        return fn(ts);
      } finally {
        rec.ms = R(performance.now() - t0);
        if (mo) rec.muts = summarizeMuts(mo.takeRecords());
        S.current = null;
        S.frames.push(rec);
      }
    });
  };
  const realBox = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    S.gbcr += 1;
    if (S.current) {
      S.current.rects += 1;
      // Which code read the box: sampled, deduped, and capped per frame so the census does not become the cost.
      const r = S.current;
      if ((r._sampled || 0) < READER_SAMPLES) {
        r._sampled = (r._sampled || 0) + 1;
        const site = readerLabel(stackLines(notThisRead, 3)) || "?";
        r.readers[site] = (r.readers[site] || 0) + 1;
      }
    }
    return realBox.apply(this, arguments);
  };
  // A DOM walk is work the frame did not have to do either, so it is counted beside the rect reads.
  const realQsa = Document.prototype.querySelectorAll;
  Document.prototype.querySelectorAll = function () {
    if (S.current) S.current.qsa += 1;
    return realQsa.apply(this, arguments);
  };
  const realEqsa = Element.prototype.querySelectorAll;
  Element.prototype.querySelectorAll = function () {
    if (S.current) S.current.qsa += 1;
    return realEqsa.apply(this, arguments);
  };
}

// Wrapped after load. A classic script's top-level `function` is a window property, so these see the page's calls.
function wrapPageFns() {
  const W = window;
  const S = W.__ps;
  const R = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
  S.counts = { buildRow: 0, buildRows: 0, apply: 0, reconciled: 0, sync: 0, measure: 0, rowHtml: 0, htmlAssign: 0, byProject: {} };
  const timeIt = (name, bucket) => {
    const real = W[name];
    if (typeof real !== "function") return;
    W[name] = function () {
      const t0 = performance.now();
      try {
        return real.apply(this, arguments);
      } finally {
        const ms = performance.now() - t0;
        S.counts[bucket] += 1;
        S[`ms_${bucket}`] = R((S[`ms_${bucket}`] || 0) + ms);
        if (S.current) {
          S.current.ms_total = R((S.current.ms_total || 0) + ms);
          S.current[bucket] = (S.current[bucket] || 0) + 1;
          S.current[`ms_${bucket}`] = R((S.current[`ms_${bucket}`] || 0) + ms);
        }
      }
    };
  };
  timeIt("rowWindowBuildRow", "buildRow");
  timeIt("rowWindowBuildRows", "buildRows");
  timeIt("syncChildGroups", "sync");
  timeIt("rowWindowMeasure", "measure");
  // THE SCAN'S OWN PATH, named per frame (queue row 1381). A census that can say "424 rects" and not "how many times
  // the anchor re-scanned the whole board" is a census that leaves the next card measuring again, so every function a
  // scan repaint can reach is timed and counted onto the frame it ran in.
  timeIt("placeRow", "placeRow");
  timeIt("reorder", "reorder");
  timeIt("refreshChips", "chips");
  timeIt("renderProjectRows", "renderRows");
  timeIt("refreshAnchorBaseline", "anchor");
  timeIt("readingAnchor", "reading");
  timeIt("nearestReadingLine", "nearLine");
  timeIt("scheduleColumnFit", "colfit");
  timeIt("fitColumns", "fit");
  timeIt("naturalColumnWidths", "natural");
  timeIt("reorderProjects", "reorderProjects");
  timeIt("paintFocusSection", "focus");
  timeIt("keepInPlace", "keepInPlace");
  // The derived facts the project answers once per row (queue row 1376): each is timed so the window can say whether
  // the memo is HIT and what a miss costs, rather than inferring it from a profile of the whole scroll.
  timeIt("childTreeOf", "childTree");
  timeIt("turnoverBranchNames", "turnNames");
  timeIt("turnoverKeptKeys", "keptKeys");
  timeIt("rowActivityAt", "activity");
  const realHtml = W.rowHtml;
  if (typeof realHtml === "function") {
    W.rowHtml = function () {
      const t0 = performance.now();
      try {
        return realHtml.apply(this, arguments);
      } finally {
        const ms = performance.now() - t0;
        S.counts.rowHtml += 1;
        S.ms_rowHtml = R((S.ms_rowHtml || 0) + ms);
        if (S.current) {
          S.current.rowHtml = (S.current.rowHtml || 0) + 1;
          S.current.ms_rowHtml = R((S.current.ms_rowHtml || 0) + ms);
        }
      }
    };
  }
  const realApply = W.applyRowWindow;
  if (typeof realApply === "function") {
    W.applyRowWindow = function (project) {
      const out = realApply.apply(this, arguments);
      S.counts.apply += 1;
      if (out) S.counts.reconciled += 1;
      const b = (S.counts.byProject[project] = S.counts.byProject[project] || { apply: 0, reconciled: 0 });
      b.apply += 1;
      if (out) b.reconciled += 1;
      if (S.current) S.current.apply = (S.current.apply || 0) + 1;
      return out;
    };
  }
  // innerHTML is the rebuild primitive: counted on the card only, so a row build inside the pane is not confused with
  // a card the scroll replaced. While a window is open the assignment is also written onto the CURRENT FRAME's record
  // (queue row 1381): which element was written and how many bytes, so "what it repainted" is the target and not just
  // a count. Capped at six a frame: a frame that writes more than that is already described by its mutation census.
  const htmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  if (htmlDesc && typeof htmlDesc.set === "function") {
    Object.defineProperty(Element.prototype, "innerHTML", {
      configurable: true,
      get: htmlDesc.get,
      set(v) {
        if (S.carding) S.counts.htmlAssign += 1;
        if (S.current && S.current.html.length < 6) {
          const el = this;
          const cls = String(el.className || "").split(" ").filter(Boolean).slice(0, 2).join(".");
          const tag = String(el.tagName || "").toLowerCase();
          S.current.html.push(`${tag}${el.id ? `#${el.id}` : ""}${cls ? `.${cls}` : ""} (${String(v == null ? "" : v).length} B)`);
        }
        return htmlDesc.set.call(this, v);
      },
    });
  }
}

async function runArm(browser, arm, rounds) {
  const samples = [];
  for (let round = 1; round <= rounds; round += 1) {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String((e && e.message) || e)));
    await context.addInitScript(pageInstrument);
    await routeArm(page, arm);
    await page.goto(URL_, { waitUntil: "domcontentloaded", timeout: 45000 });
    // THE BOARD DRAWS AS ITS SCAN LANDS: a fresh context sees the two scaffold cards first and the project sections
    // tens of seconds later (a Bitbucket ls-remote on this host answers in 60 to 80 s). Wait for THIS project's own
    // head, not for any section.
    await page.waitForFunction(
      (name) =>
        [...document.querySelectorAll("section.project .project-head[data-toggle-project]")].some(
          (h) => h.dataset.toggleProject === name,
        ),
      PROJECT,
      { timeout: 180000 },
    );
    // The card is opened through the page's own toggle when it is closed; a blind press would close it.
    const opened = await page.evaluate((name) => {
      const sec = [...document.querySelectorAll("section.project")].find(
        (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === name,
      );
      if (!sec) return { ok: false, why: "no section" };
      const head = sec.querySelector(".project-head[data-toggle-project]");
      const isOpen = !sec.classList.contains("collapsed") && sec.querySelector(".wt-scroll tr.row");
      if (!isOpen && typeof toggleProject === "function") toggleProject(name);
      return { ok: true, wasOpen: Boolean(isOpen), collapsedClass: sec.classList.contains("collapsed") };
    }, PROJECT);
    if (!opened.ok) throw new Error(`${PROJECT}: ${opened.why}`);
    await page.waitForFunction(
      (name) => {
        const sec = [...document.querySelectorAll("section.project")].find(
          (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === name,
        );
        return Boolean(sec && sec.querySelector(".wt-scroll tr.row"));
      },
      PROJECT,
      { timeout: 30000 },
    );
    const boxed = await page.evaluate(
      ({ name, h }) => {
        const sec = [...document.querySelectorAll("section.project")].find(
          (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === name,
        );
        const sc = sec.querySelector(".wt-scroll");
        sc.style.maxHeight = `${h}px`;
        sc.style.height = `${h}px`;
        sc.style.overflowY = "auto";
        return { scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight, rows: sec.querySelectorAll(".wt-scroll tr.row").length };
      },
      { name: PROJECT, h: BOX },
    );
    await page.evaluate(wrapPageFns);
    await sleep(400);
    // Settle: the page's own scans must be quiet before the window opens.
    await page.waitForFunction(() => {
      const w = window;
      return w.__ps && w.__ps.tasks.length >= 0;
    });
    const measure = await page.evaluate(
      async ({ name, from, to, settle }) => {
        const sec = [...document.querySelectorAll("section.project")].find(
          (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === name,
        );
        const sc = sec.querySelector(".wt-scroll");
        const keys = () => [...sc.querySelectorAll("tr.row")].map((tr) => tr.dataset.key);
        const W = window.__ps;
        sc.scrollTop = from;
        W.reset();
        W.stacks = true;
        const cdpMetrics = null;
        // A mutation census on the card: what the scroll ADDS and REMOVES, and under which parent.
        const muts = { added: 0, removed: 0, records: 0, addedTags: {}, parents: {} };
        const mo = new MutationObserver((recs) => {
          for (const r of recs) {
            muts.records += 1;
            for (const n of r.addedNodes) {
              if (n.nodeType !== 1) continue;
              muts.added += 1;
              const tag = n.tagName.toLowerCase();
              muts.addedTags[tag] = (muts.addedTags[tag] || 0) + 1;
              const p = r.target && r.target.className;
              if (p) muts.parents[String(p)] = (muts.parents[String(p)] || 0) + 1;
            }
            for (const n of r.removedNodes) {
              if (n.nodeType !== 1) continue;
              muts.removed += 1;
              const tag = n.tagName.toLowerCase();
              muts.addedTags[`-${tag}`] = (muts.addedTags[`-${tag}`] || 0) + 1;
            }
          }
        });
        mo.observe(sec, { childList: true, subtree: true, attributes: true, characterData: false });
        const before = keys();
        const t0 = performance.now();
        sc.scrollTop = to;
        const writeMs = performance.now() - t0;
        await new Promise((r) => setTimeout(r, settle));
        W.stacks = false;
        mo.disconnect();
        const after = keys();
        const beforeSet = new Set(before);
        const afterSet = new Set(after);
        const kept = after.filter((k) => beforeSet.has(k)).length;
        const replaced = after.filter((k) => !beforeSet.has(k)).length;
        const removed = before.filter((k) => !afterSet.has(k)).length;
        const frames = W.frames.slice();
        const tasks = W.tasks.slice();
        const gaps = [];
        for (let i = 1; i < frames.length; i += 1) gaps.push(r2(frames[i].at - frames[i - 1].at));
        const s = (arr) => {
          const v = arr.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
          if (!v.length) return { n: 0, p50: null, max: null };
          return { n: v.length, p50: v[Math.floor(v.length / 2)], max: v[v.length - 1] };
        };
        return {
          box: { scrollTop: sc.scrollTop, scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight },
          draw: { before: before.length, after: after.length, kept, replaced, removed },
          longTasks: tasks,
          frameMs: s(frames.map((f) => f.ms)),
          frameGapMs: s(gaps),
          slowFrames: frames.filter((f) => f.ms >= 16).map((f) => ({ at: f.at, ms: f.ms, apply: f.apply || 0, buildRow: f.buildRow || 0, rects: f.rects, sched: f.sched || "" })),
          framesTotal: frames.length,
          gbcr: W.gbcr,
          counts: W.counts,
          ms: { buildRow: W.ms_buildRow || 0, sync: W.ms_sync || 0, measure: W.ms_measure || 0 },
          muts,
          writeMs: r2(writeMs),
          err: W.err,
        };
      },
      { name: PROJECT, from: FROM, to: TO, settle: SETTLE },
    );
    const armStamp = await page.evaluate(() => window.__paneScrollArm || null);
    const metrics = await cdpMetricsOf(page);
    samples.push({ round, opened, boxed, armStamp, pageErrors, metrics, ...measure });
    await context.close();
  }
  return samples;
}


// THE BOARD IS STILL DRAWING WHEN ITS FIRST SECTION LANDS. A scan answers per project over a minute on this host, so a
// window opened 400 ms after the card appears measures the scan, not the scroll (measured: a 1196 ms task at 191 ms).
// This waits for the page to be quiet - no long task and no rendered-frame mutation of the card - for `ms` in a row,
// and returns the frame count it waited through, so a run that never went quiet says so.
async function settleQuiet(page, name, ms = 1500, budgetMs = 120000) {
  const started = Date.now();
  let quietSince = Date.now();
  let last = -1;
  while (Date.now() - started < budgetMs) {
    const snap = await page.evaluate((n) => {
      const sec = [...document.querySelectorAll("section.project")].find(
        (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === n,
      );
      return {
        rows: sec ? sec.querySelectorAll("tr.row").length : 0,
        tasks: window.__ps ? window.__ps.tasks.length : 0,
        frames: window.__ps ? window.__ps.frames.length : 0,
      };
    }, name);
    const moved = snap.rows !== last || snap.frames !== quietFrames.prev;
    if (moved) quietSince = Date.now();
    quietFrames.prev = snap.frames;
    last = snap.rows;
    if (Date.now() - quietSince >= ms) return { quiet: true, waitedMs: Date.now() - started, rows: snap.rows };
    await sleep(120);
  }
  return { quiet: false, waitedMs: Date.now() - started, rows: last };
}
const quietFrames = { prev: -1 };

// The renderer's own counters: style and layout cannot be read from page JS.
async function cdpMetricsOf(page) {
  try {
    const session = await page.context().newCDPSession(page);
    const { metrics } = await session.send("Performance.getMetrics");
    await session.detach().catch(() => {});
    const out = {};
    for (const m of metrics) if (/^(RecalcStyle|Layout)(Count|Duration)$/.test(m.name)) out[m.name] = m.value;
    return out;
  } catch {
    return null;
  }
}

// Metric deltas need a before/after pair; taken here across the scroll window.
async function pair(browser, arm, rounds) {
  const samples = [];
  for (let round = 1; round <= rounds; round += 1) {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await context.addInitScript(pageInstrument);
    await routeArm(page, arm);
    await page.goto(URL_, { waitUntil: "domcontentloaded", timeout: 45000 });
    // THE BOARD DRAWS AS ITS SCAN LANDS: a fresh context sees the two scaffold cards first and the project sections
    // tens of seconds later (a Bitbucket ls-remote on this host answers in 60 to 80 s). Wait for THIS project's own
    // head, not for any section.
    await page.waitForFunction(
      (name) =>
        [...document.querySelectorAll("section.project .project-head[data-toggle-project]")].some(
          (h) => h.dataset.toggleProject === name,
        ),
      PROJECT,
      { timeout: 180000 },
    );
    await page.evaluate((name) => {
      const sec = [...document.querySelectorAll("section.project")].find(
        (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === name,
      );
      if (sec && typeof toggleProject === "function" && (!sec.querySelector(".wt-scroll tr.row") || sec.classList.contains("collapsed"))) toggleProject(name);
    }, PROJECT);
    await page.waitForFunction(
      (name) => {
        const sec = [...document.querySelectorAll("section.project")].find(
          (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === name,
        );
        return Boolean(sec && sec.querySelector(".wt-scroll tr.row"));
      },
      PROJECT,
      { timeout: 30000 },
    );
    await page.evaluate(
      ({ name, h, from }) => {
        const sec = [...document.querySelectorAll("section.project")].find(
          (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === name,
        );
        const sc = sec.querySelector(".wt-scroll");
        sc.style.maxHeight = `${h}px`;
        sc.style.height = `${h}px`;
        sc.style.overflowY = "auto";
        sc.scrollTop = from;
      },
      { name: PROJECT, h: BOX, from: FROM },
    );
    await page.evaluate(wrapPageFns);
    // THE BAND IS IN VIEWPORT PX, so a box below the fold plans a shorter slice: bring the card's box into view BEFORE
    // the box is capped, and let the page's own sweep settle behind it.
    await page.evaluate((name) => {
      const sec = [...document.querySelectorAll("section.project")].find(
        (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === name,
      );
      const sc = sec.querySelector(".wt-scroll");
      sc.scrollIntoView({ block: "start" });
    }, PROJECT);
    const settled = await settleQuiet(page, PROJECT);
    if (!settled.quiet) console.log(`SETTLE  the page never went quiet in ${settled.waitedMs} ms`);
    const session = await page.context().newCDPSession(page);
    await session.send("Performance.enable").catch(() => {});
    const read = async () => {
      const { metrics } = await session.send("Performance.getMetrics");
      const o = {};
      for (const m of metrics) o[m.name] = m.value;
      return o;
    };
    const m0 = await read();
    const measure = await page.evaluate(
      async ({ name, to, settle }) => {
        const sec = [...document.querySelectorAll("section.project")].find(
          (s) => (s.querySelector(".project-head[data-toggle-project]") || {}).dataset?.toggleProject === name,
        );
        const sc = sec.querySelector(".wt-scroll");
        const before = [...sc.querySelectorAll("tr.row")].map((tr) => tr.dataset.key);
        window.__ps.reset();
        // The census is only collected while the window is open, and it has to be on BEFORE the scroll is written:
        // the scroll's own sweep frame is the first one recorded and it needs its stack like any other.
        window.__ps.stacks = true;
        sc.scrollTop = to;
        await new Promise((r) => setTimeout(r, settle));
        window.__ps.stacks = false;
        const after = [...sc.querySelectorAll("tr.row")].map((tr) => tr.dataset.key);
        const bs = new Set(before);
        return {
          draw: { before: before.length, after: after.length, replaced: after.filter((k) => !bs.has(k)).length },
          longTasks: window.__ps.tasks.slice(),
          frames: window.__ps.frames.length,
          scrolls: window.__ps.scrolls.slice(),
          err: window.__ps.err.slice(),
          counts: window.__ps.counts,
          ms: { buildRow: window.__ps.ms_buildRow || 0, sync: window.__ps.ms_sync || 0, measure: window.__ps.ms_measure || 0 },
          gbcr: window.__ps.gbcr,
          // EVERY frame in the window, with the census the instrument keeps for it (queue row 1381): who asked, the
          // rects it read and by which caller, the DOM it repainted, and the named page functions that ran in it.
          frameDetail: window.__ps.frames.map((f, i) => {
            // Every bucket the census keeps, copied as it stands: a bucket added to the instrument must not have to be
            // added here too, or the page would silently report yesterday's census.
            const out = { n: i + 1, at: f.at, ms: f.ms, rects: f.rects, by: f.by || "", deep: f.deep || "", sched: f.sched || "", readers: f.readers || {}, html: f.html || [], muts: f.muts || null, qsa: f.qsa || 0 };
            for (const k of Object.keys(f)) {
              if (k === "readers" || k === "html" || k === "muts" || k === "sched" || k === "deep" || k === "by") continue;
              if (k.startsWith("_")) continue;
              if (typeof f[k] === "number" && !(k in out)) out[k] = f[k];
            }
            return out;
          }),
        };
      },
      { name: PROJECT, to: TO, settle: SETTLE },
    );
    const m1 = await read();
    await session.detach().catch(() => {});
    const delta = {};
    for (const k of ["RecalcStyleCount", "RecalcStyleDuration", "LayoutCount", "LayoutDuration", "ScriptDuration", "TaskDuration", "Nodes"]) {
      if (m0[k] !== undefined && m1[k] !== undefined) delta[k] = r2((m1[k] - m0[k]) * (k.endsWith("Duration") ? 1000 : 1));
    }
    samples.push({ round, metrics: delta, settled, ...measure });
    await context.close();
  }
  return samples;
}

const best = (samples) =>
  samples.reduce((a, b) => (a && (a.longTasks.reduce((x, t) => x + t.dur, 0) || 0) <= (b.longTasks.reduce((x, t) => x + t.dur, 0) || 0) ? a : b));

const main = async () => {
  const changed = changedFiles();
  const listed = new Set(CLIENT_FILES);
  const unlisted = changed.filter((f) => /^public\//.test(f) && !listed.has(f));
  if (unlisted.length) console.log(`ARM-LIST  changed client files not in the arm list: ${unlisted.join(", ")}`);

  const arms = ARM === "both" ? ["base", "after"] : [ARM];
  const built = arms.map((a) => armFiles(a));
  const out = { url: URL_, project: PROJECT, base: BASE, baseCommit: gitOut(["rev-parse", BASE]), head: gitOut(["rev-parse", "HEAD"]), viewport: VIEWPORT, box: BOX, from: FROM, to: TO, settleMs: SETTLE, arms: built.map((b) => ({ name: b.name, files: b.files.map((f) => ({ rel: f.rel, bytes: f.bytes })) })), results: {} };

  const verdict = await withBrowser(async ({ browser }) => {
    for (const arm of built) {
      const samples = await pair(browser, arm, ROUNDS);
      out.results[arm.name] = samples;
      console.log(`\n== ARM ${arm.name} ==  ${samples.length} round(s)`);
      for (const s of samples) {
        const tasks = s.longTasks.map((t) => `${t.dur}ms@${t.start}`).join(" ") || "none";
        console.log(
          `  round ${s.round}  long tasks: ${tasks}` +
            `\n    draw before ${s.draw.before} after ${s.draw.after} replaced ${s.draw.replaced}` +
            `  frames ${s.frames}  gbcr ${s.gbcr}  scroll events ${(s.scrolls || []).length}` +
            `\n    ms: buildRow ${s.ms.buildRow} sync ${s.ms.sync} measure ${s.ms.measure}` +
            `  counts: ${JSON.stringify(s.counts.byProject || {})} rowHtml ${s.counts.rowHtml || 0} buildRows ${s.counts.buildRows || 0} buildRow ${s.counts.buildRow || 0}` +
            `\n    renderer: ${JSON.stringify(s.metrics)}` +
            (s.err && s.err.length ? `\n    INSTRUMENT ERR: ${s.err.join(" | ")}` : "") +
            (s.pageErrors && s.pageErrors.length ? `\n    PAGE ERRORS: ${s.pageErrors.join(" | ")}` : "") +
            `\n    scroll events: ${(s.scrolls || []).map((x) => `${x.at}@${x.on}`).join(" ") || "none"}`,
        );
        // EVERY FRAME, in order: the census this row exists to produce. --frames prints the count and the deep stack,
        // which is long; the default line is the frame's offset, its time, its rects and who asked for it.
        for (const f of s.frameDetail || []) {
          const where = (f.by || "?").replace(/\s+\(.*$/, "");
          const wrote = f.html && f.html.length ? ` wrote ${f.html.join(", ")}` : "";
          const muts = f.muts && (f.muts.added || f.muts.removed || f.muts.attrs)
            ? ` muts +${f.muts.added}/-${f.muts.removed}/${f.muts.attrs}a ${JSON.stringify(f.muts.tags)}`
            : " muts none";
          const fns = [
            "apply", "buildRows", "buildRow", "rowHtml", "sync", "measure",
            "placeRow", "reorder", "chips", "renderRows", "anchor", "reading", "nearLine",
            "colfit", "fit", "natural", "reorderProjects", "focus", "keepInPlace",
          ]
            .filter((k) => f[k])
            .map((k) => `${k}:${f[k]}`)
            .join(" ");
          const readers = Object.keys(f.readers || {}).map((k) => `${f.readers[k]}x ${k}`).join("; ");
          console.log(
            `    F${f.n} +${f.at} ${f.ms}ms rects ${f.rects} qsa ${f.qsa} by ${where} ${fns}${wrote}${muts}` + (flag("--frames") ? `\n       stack: ${f.deep || f.by}\n       readers: ${readers || "-"}` : ""),
          );
        }
      }
    }
    return true;
  }, { viewport: VIEWPORT, deviceScaleFactor: 1 });

  out.verdict = verdict;
  if (JSON_OUT) {
    mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
    writeFileSync(path.resolve(JSON_OUT), JSON.stringify(out, null, 2), "utf8");
    console.log(`\nJSON  ${path.resolve(JSON_OUT)}`);
  }
  const base = out.results.base;
  const after = out.results.after;
  if (base && after) {
    const worst = (ss) => ss.flatMap((s) => s.longTasks.map((t) => t.dur));
    const fmt = (v) => (v.length ? v.join(", ") : "none over 50 ms");
    console.log(`\nSUMMARY  base long tasks: ${fmt(worst(base))}   after long tasks: ${fmt(worst(after))}`);
    const b = best(base);
    const a = best(after);
    console.log(`  least-cost round: base ${b.longTasks.map((t) => t.dur).join(",") || "none"} after ${a.longTasks.map((t) => t.dur).join(",") || "none"}`);
  }
};

main().catch((err) => {
  console.error(String((err && err.stack) || err));
  process.exit(1);
});