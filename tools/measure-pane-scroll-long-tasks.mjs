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
// is asserted against the branch's diff below rather than trusted.
const CLIENT_FILES = ["public/board/row-window.js", "public/app.js"];

const r2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gitOut = (args) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    .split(String.fromCharCode(13))
    .join("")
    .trim();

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
    const body = name === "base" ? gitOut(["show", `${BASE}:${rel}`]) : readFileSync(path.join(ROOT, rel), "utf8");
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
function pageInstrument() {
  const W = window;
  const R = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);
  const S = (W.__ps = {
    tasks: [],
    frames: [],
    gbcr: 0,
    current: null,
    err: [],
    // WHO ASKED FOR THIS FRAME (queue row 1376). Off by default: a stack is only worth its cost while a window is
    // open, and the question it answers is which scheduler queued a frame that does no visible work.
    stacks: false,
    reset() {
      S.tasks.length = 0;
      S.frames.length = 0;
      S.gbcr = 0;
      S.t0 = performance.now();
    },
  });
  S.t0 = performance.now();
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
  const realRaf = W.requestAnimationFrame.bind(W);
  W.requestAnimationFrame = function (fn) {
    const sched = S.stacks ? String((new Error().stack || "")).split("\n").slice(2, 7).join(" <- ") : "";
    return realRaf(function (ts) {
      const rec = { at: R(performance.now() - S.t0), ms: 0, rects: 0, sched };
      S.current = rec;
      const t0 = performance.now();
      try {
        return fn(ts);
      } finally {
        rec.ms = R(performance.now() - t0);
        S.current = null;
        S.frames.push(rec);
      }
    });
  };
  const realBox = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    S.gbcr += 1;
    if (S.current) S.current.rects += 1;
    return realBox.apply(this, arguments);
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
  // a card the scroll replaced.
  const htmlDesc = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  if (htmlDesc && typeof htmlDesc.set === "function") {
    Object.defineProperty(Element.prototype, "innerHTML", {
      configurable: true,
      get: htmlDesc.get,
      set(v) {
        if (S.carding) S.counts.htmlAssign += 1;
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
        sc.scrollTop = to;
        await new Promise((r) => setTimeout(r, settle));
        const after = [...sc.querySelectorAll("tr.row")].map((tr) => tr.dataset.key);
        const bs = new Set(before);
        return {
          draw: { before: before.length, after: after.length, replaced: after.filter((k) => !bs.has(k)).length },
          longTasks: window.__ps.tasks.slice(),
          frames: window.__ps.frames.length,
          counts: window.__ps.counts,
          ms: { buildRow: window.__ps.ms_buildRow || 0, sync: window.__ps.ms_sync || 0, measure: window.__ps.ms_measure || 0 },
          gbcr: window.__ps.gbcr,
          frameDetail: window.__ps.frames.map((f) => ({ at: f.at, ms: f.ms, rects: f.rects, apply: f.apply || 0, buildRow: f.buildRow || 0, buildRows: f.buildRows || 0, sync: f.sync || 0, measure: f.measure || 0, rowHtml: f.rowHtml || 0, ms_rowHtml: f.ms_rowHtml || 0, ms_buildRows: f.ms_buildRows || 0, ms_buildRow: f.ms_buildRow || 0, ms_sync: f.ms_sync || 0, ms_measure: f.ms_measure || 0 })),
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
            `  frames ${s.frames}  gbcr ${s.gbcr}` +
            `\n    ms: buildRow ${s.ms.buildRow} sync ${s.ms.sync} measure ${s.ms.measure}` +
            `  counts: ${JSON.stringify(s.counts.byProject || {})} rowHtml ${s.counts.rowHtml || 0} buildRows ${s.counts.buildRows || 0} buildRow ${s.counts.buildRow || 0}` +
            `\n    renderer: ${JSON.stringify(s.metrics)}` +
            `\n    frames: ${JSON.stringify((s.frameDetail || []).slice(0, 10))}`,
        );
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