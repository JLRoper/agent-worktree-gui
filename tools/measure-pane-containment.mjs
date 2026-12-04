#!/usr/bin/env node
// MEASURE: what a keystroke in the assistant pane's composer costs the pane, and how much of the pane lays out.
//
//   node tools/measure-pane-containment.mjs --serve <checkout> --json <file>
//   node tools/measure-pane-containment.mjs --url http://127.0.0.1:7331 --keys 200 --runs 3
//
// The counterpart to tools/verify-pane-containment.mjs. This one keeps raw numbers for a report; the verify
// script is the repeatable gate. Both drive the REAL reply composer in the assistant chat pane of a live panel,
// with the page's static files served from the checkout under --serve (the API and the data answer live).
//
// What is measured over each 200-key burst:
//   keydown -> renderer paint (p50, p95), keydown -> compositor DrawFrame (p95);
//   every main-thread RunTask over 16 ms with its event and the largest FunctionCall's url:line;
//   every Layout event: count, total duration, and the objects it laid out (beginData.totalObjects/nodeCount);
//   paint frames: count and duration;
//   forced layout reads per key, from page-side wrappers on the box readers;
//   the pane's own containment state (contain / content-visibility) before the burst.
//
// SAFETY. Every route that could send, queue or steer is held, the page's stream is paused through its own
// control, and no key that could submit is pressed: a burst of letters only.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { withBrowser, loadPlaywright, notRun } from "./browser.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d;
};
const BASE = String(opt("url", process.env.PANEL_URL || "http://127.0.0.1:7331")).replace(/\/$/, "");
const SERVE = opt("serve", null) ? path.resolve(opt("serve", null)) : null;
const JSON_OUT = opt("json", null);
const KEYS = Number(opt("keys", "200")) || 200;
const RUNS = Number(opt("runs", "3")) || 3;
const PANE = opt("pane", null);
const TOGGLE = args.includes("--toggle");
const TURN_SELECTOR = '.as-subpane[data-subpane="chat"] > .job > .job-body > .turn';
const CONTAIN_OFF_CSS = `html.pane-contain-off ${TURN_SELECTOR} { contain: none !important; content-visibility: visible !important; contain-intrinsic-size: none !important; }`;
const MIME = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
if (SERVE && !existsSync(path.join(SERVE, "public", "index.html"))) {
  console.error(`--serve ${SERVE} has no public/index.html: refusing to measure the panel's own files instead`);
  process.exit(2);
}
const playwright = loadPlaywright();
if (!playwright) {
  console.log(notRun("the pane containment", "no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)"));
  process.exit(2);
}

const q = (v, p) => {
  const s = v.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  return +s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(2);
};
const med = (v) => q(v, 50);
const sum = (v) => +v.filter((n) => Number.isFinite(n)).reduce((a, b) => a + b, 0).toFixed(2);

function parseWindow(events, pid, tid, sinceTs) {
  const keydowns = events.filter((e) => e.name === "EventDispatch" && e.args?.data?.type === "keydown" && e.pid === pid && e.tid === tid && e.ts >= sinceTs).sort((a, b) => a.ts - b.ts);
  const paints = events.filter((e) => e.name === "Paint" && e.pid === pid && typeof e.ts === "number" && e.ts >= sinceTs).sort((a, b) => a.ts - b.ts);
  const draws = events.filter((e) => e.name === "DrawFrame" && e.pid === pid && typeof e.ts === "number" && e.ts >= sinceTs).map((e) => e.ts).sort((a, b) => a - b);
  const paintStart = [];
  const paintEnd = [];
  const compositor = [];
  for (const k of keydowns) {
    const p = paints.find((x) => x.ts >= k.ts);
    if (p) {
      paintStart.push((p.ts - k.ts) / 1000);
      paintEnd.push((p.ts + (p.dur || 0) - k.ts) / 1000);
    }
    const d = draws.find((x) => x >= k.ts);
    if (d != null) compositor.push((d - k.ts) / 1000);
  }
  const runs = events.filter((e) => e.name === "RunTask" && e.pid === pid && e.tid === tid && (e.dur || 0) > 16000 && e.ts >= sinceTs);
  const tasks = runs
    .map((t) => {
      const inside = events.filter((e) => e.pid === pid && e.tid === tid && e.ts >= t.ts && e.ts + (e.dur || 0) <= t.ts + t.dur);
      const call = inside.filter((e) => e.name === "FunctionCall" && e.args?.data?.url).sort((a, b) => (b.dur || 0) - (a.dur || 0))[0];
      const ev = inside.filter((e) => e.name === "EventDispatch").sort((a, b) => (b.dur || 0) - (a.dur || 0))[0];
      const layouts = inside.filter((e) => e.name === "Layout");
      return {
        ms: +((t.dur || 0) / 1000).toFixed(2),
        fn: call?.args?.data?.functionName || null,
        url: String(call?.args?.data?.url || "").replace(BASE, ""),
        line: call?.args?.data?.lineNumber ?? null,
        event: ev?.args?.data?.type || null,
        layoutMs: sum(layouts.map((e) => (e.dur || 0) / 1000)),
      };
    })
    .sort((a, b) => b.ms - a.ms);
  const layouts = events.filter((e) => e.name === "Layout" && e.pid === pid && e.tid === tid && e.ts >= sinceTs);
  const layoutRows = layouts.map((e) => {
    const b = e.args?.beginData || {};
    return {
      ms: +((e.dur || 0) / 1000).toFixed(2),
      totalObjects: Number.isFinite(b.totalObjects) ? b.totalObjects : null,
      nodeCount: Number.isFinite(b.nodeCount) ? b.nodeCount : null,
      dirtyObjects: Number.isFinite(b.dirtyObjects) ? b.dirtyObjects : null,
      partial: b.partialLayout === true,
    };
  });
  const paintsIn = paints.filter((p) => p.dur > 0);
  const clipArea = paints.map((p) => {
    const c = p.args?.data?.clip;
    if (!Array.isArray(c) || c.length < 4) return 0;
    return Math.max(0, Number(c[2]) || 0) * Math.max(0, Number(c[3]) || 0);
  });
  return {
    keys: keydowns.length,
    paintStart,
    paintStartP50: q(paintStart, 50),
    paintStartP95: q(paintStart, 95),
    paintEndP95: q(paintEnd, 95),
    compositorP95: q(compositor, 95),
    tasks,
    layouts: {
      count: layoutRows.length,
      ms: sum(layoutRows.map((r) => r.ms)),
      totalObjects: sum(layoutRows.map((r) => r.totalObjects || 0)),
      objectsPerLayoutP50: med(layoutRows.map((r) => r.totalObjects || 0)),
      objectsPerLayoutP95: q(layoutRows.map((r) => r.totalObjects || 0), 95),
      maxObjects: layoutRows.length ? Math.max(...layoutRows.map((r) => r.totalObjects || 0)) : null,
      rows: layoutRows.slice(0, 400),
    },
    paint: {
      frames: paintsIn.length,
      totalMs: sum(paintsIn.map((p) => (p.dur || 0) / 1000)),
      perFrameP50: med(paintsIn.map((p) => (p.dur || 0) / 1000)),
      perFrameP95: q(paintsIn.map((p) => (p.dur || 0) / 1000), 95),
      perFrameMax: paintsIn.length ? +Math.max(...paintsIn.map((p) => (p.dur || 0) / 1000)).toFixed(2) : null,
      clipAreaPx: Math.round(clipArea.reduce((a, b) => a + b, 0)),
      clipped: clipArea.filter((a) => a > 0).length,
    },
  };
}

async function trace(session, fn) {
  const events = [];
  const got = (e) => events.push(...e.value);
  session.on("Tracing.dataCollected", got);
  const done = new Promise((res) => session.once("Tracing.tracingComplete", res));
  await session.send("Tracing.start", {
    categories: "devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing,v8.execute",
    transferMode: "ReportEvents",
  });
  try {
    await fn();
  } finally {
    await session.send("Tracing.end");
    await done;
    session.off("Tracing.dataCollected", got);
  }
  return events;
}

const verdict = await withBrowser(async ({ page, context }) => {
  const posts = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(r.url().replace(BASE, ""));
  });
  if (SERVE) {
    const root = path.join(SERVE, "public");
    await page.route(`${BASE}/**`, async (route) => {
      const url = new URL(route.request().url());
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
      const file = path.resolve(root, rel);
      if (!file.startsWith(path.resolve(root) + path.sep)) return route.continue();
      try {
        return await route.fulfill({ status: 200, contentType: MIME[path.extname(file).toLowerCase()] || "application/octet-stream", body: readFileSync(file) });
      } catch {
        return route.continue();
      }
    });
  }
  for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/held-replies"]) {
    await page.route(p, async (route) => {
      await new Promise((r) => setTimeout(r, 300));
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by measure-pane-containment" }) });
    });
  }
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  const result = { base: BASE, serve: SERVE, errors, posts: null };

  const ready = await page
    .goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 45_000 })
    .then(() => page.waitForFunction(() => (typeof state !== "undefined" ? state.projects.size > 0 && state.jobs.size > 0 : false), { timeout: 60_000 }))
    .then(() => true)
    .catch(() => false);
  if (!ready) {
    console.log(notRun("the pane containment", "the panel did not reach a loaded board (projects and jobs)"));
    return { ...result, notRun: true };
  }
  if (!(await page.evaluate(() => Boolean(state.assistantOpen)))) await page.evaluate(() => document.getElementById("btn-assistant").click());
  // Land on a chat pane before waiting for its box: the panel remembers whichever tab the reader last had, and a
  // Role/Initiatives tab has no composer to measure.
  await page.evaluate(() => {
    const tab = document.querySelector('#assistant .as-tabs button[data-as-tab^="assistant-"]');
    if (tab) tab.click();
    const chat = document.querySelector('#assistant .as-subtabs button[data-as-subtab="chat"]');
    if (chat) chat.click();
  });
  await page.waitForTimeout(400);
  await page.waitForFunction(() => [...document.querySelectorAll('#assistant [data-subpane="chat"] .reply-box[data-reply]')].some((x) => x.getBoundingClientRect().width > 40), { timeout: 30_000 });

  // Pick the assistant pane with the most DOM in it: the transcript under test should be the reader's biggest,
  // and the choice is made by the same rule on both sides of the A/B.
  const tabs = await page.evaluate(() =>
    [...document.querySelectorAll("#assistant .as-tabs button[data-as-tab]")].map((b) => b.dataset.asTab).filter((id) => id.startsWith("assistant-")),
  );
  let best = null;
  for (const id of tabs) {
    await page.evaluate((tid) => {
      const b = document.querySelector(`#assistant .as-tabs button[data-as-tab="${tid}"]`);
      if (b) b.click();
      const s = document.querySelector('#assistant .as-subtabs button[data-as-subtab="chat"]');
      if (s) s.click();
    }, id);
    await page.waitForTimeout(450);
    const size = await page.evaluate(() => {
      const p = [...document.querySelectorAll("#assistant [data-subpane='chat']")].find((x) => x.getBoundingClientRect().width > 40);
      const job = p && p.querySelector(":scope > .job");
      const body = job && job.querySelector(".job-body");
      return job ? { id: p.id, nodes: job.querySelectorAll("*").length, turns: job.querySelectorAll(".turn").length, scrollHeight: body ? body.scrollHeight : 0 } : null;
    });
    if (size && (!best || size.scrollHeight > best.scrollHeight || (size.scrollHeight === best.scrollHeight && size.nodes > best.nodes))) best = size;
  }
  if (PANE) {
    const owner = await page.evaluate((paneId) => {
      const p = document.getElementById(paneId);
      return p && p.parentElement ? p.parentElement.dataset.pane || null : null;
    }, PANE);
    if (owner) {
      await page.evaluate((tabId) => {
        const b = document.querySelector(`#assistant .as-tabs button[data-as-tab="${tabId}"]`);
        if (b) b.click();
        const s = document.querySelector('#assistant .as-subtabs button[data-as-subtab="chat"]');
        if (s) s.click();
      }, owner);
      await page.waitForTimeout(600);
    }
    const pinned = await page.evaluate((paneId) => {
      const p = document.getElementById(paneId);
      const job = p && p.querySelector(":scope > .job");
      const body = job && job.querySelector(".job-body");
      return job ? { id: paneId, nodes: job.querySelectorAll("*").length, turns: job.querySelectorAll(".turn").length, scrollHeight: body ? body.scrollHeight : 0 } : null;
    }, PANE);
    if (!pinned || !Number(pinned.scrollHeight)) {
      console.log(notRun("the pane containment", `--pane ${PANE} is not a chat pane with a rendered card`));
      return { ...result, notRun: true };
    }
    best = pinned;
  }
  if (!best) {
    console.log(notRun("the pane containment", "no assistant chat card with a width"));
    return { ...result, notRun: true };
  }
  await page.evaluate((paneId) => {
    const p = document.getElementById(paneId);
    const tab = document.querySelector(`#assistant .as-tabs button[data-as-tab="${p.parentElement.dataset.pane}"]`);
    if (tab) tab.click();
    const s = document.querySelector('#assistant .as-subtabs button[data-as-subtab="chat"]');
    if (s) s.click();
  }, best.id);
  await page.waitForFunction(
    (paneId) => {
      const p = document.getElementById(paneId);
      return Boolean(p) && p.getBoundingClientRect().width > 40 && p.querySelector(".reply-box[data-reply]")?.getBoundingClientRect().width > 40;
    },
    best.id,
    { timeout: 30_000 },
  );
  const pane = await page.evaluate((paneId) => {
    const p = document.getElementById(paneId);
    const job = p.querySelector(":scope > .job");
    const body = job.querySelector(".job-body");
    const box = p.querySelector(".reply-box[data-reply]");
    const cs = getComputedStyle(job);
    const turns = [...body.querySelectorAll(":scope > .turn")];
    return {
      paneId,
      job: { contain: cs.contain, contentVisibility: cs.contentVisibility },
      turns: turns.length,
      turnStyles: [...new Set(turns.map((t) => { const s = getComputedStyle(t); return `${s.contain}|${s.contentVisibility}|${s.containIntrinsicSize}`; }))],
      turnNodes: turns.map((t) => t.querySelectorAll("*").length),
      body: { scrollTop: body.scrollTop, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight },
      jobNodes: job.querySelectorAll("*").length,
      box: box ? box.dataset.reply : null,
    };
  }, best.id);
  result.pane = pane;
  const paused = await page.evaluate(() => {
    const b = document.getElementById("btn-pause");
    if (!b) return false;
    if (typeof state !== "undefined" && !state.paused) b.click();
    return Boolean(state && state.paused);
  });
  await page.waitForTimeout(1500);
  result.paused = paused;

  const reply = pane.box;
  const findBox = () =>
    page.evaluate((r) => {
      const all = [...document.querySelectorAll(".reply-box[data-reply]")].filter((b) => b.dataset.reply === r);
      const b = all.find((x) => x.getBoundingClientRect().width > 40) || all[0] || null;
      if (!b) return null;
      const rc = b.getBoundingClientRect();
      return { x: Math.round(rc.x + 24), y: Math.round(rc.y + 14) };
    }, reply);
  const focus = async () => {
    const at = await findBox();
    if (!at) throw new Error("the reply box left the page");
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(30);
  };
  const clear = async () => {
    await focus();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(100);
  };

  // Page-side readers: every forced-layout suspect a keystroke could reach.
  await page.evaluate(() => {
    window.__PANE_READS = { rect: 0, scrollH: 0, clientH: 0, offsetH: 0, computed: 0, stacks: {} };
    const R = window.__PANE_READS;
    const wrap = (proto, name, key) => {
      const d = Object.getOwnPropertyDescriptor(proto, name);
      if (!d || !d.get) return;
      Object.defineProperty(proto, name, {
        configurable: true,
        get() {
          R[key] += 1;
          return d.get.call(this);
        },
      });
    };
    const rect0 = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      R.rect += 1;
      return rect0.call(this);
    };
    wrap(Element.prototype, "scrollHeight", "scrollH");
    wrap(Element.prototype, "clientHeight", "clientH");
    wrap(HTMLElement.prototype, "offsetHeight", "offsetH");
    const gcs = window.getComputedStyle;
    window.getComputedStyle = function (...a) {
      R.computed += 1;
      return gcs.apply(this, a);
    };
  });
  const resetReads = () => page.evaluate(() => { const R = window.__PANE_READS; for (const k of Object.keys(R)) R[k] = 0; });
  const readReads = () => page.evaluate(() => window.__PANE_READS);

  const session = await context.newCDPSession(page);
  await session.send("Performance.enable");
  if (TOGGLE) {
    await page.evaluate((css) => {
      const st = document.createElement("style");
      st.id = "pane-contain-toggle";
      st.textContent = css;
      document.head.appendChild(st);
    }, CONTAIN_OFF_CSS);
  }
  const metricNames = ["LayoutCount", "LayoutDuration", "RecalcStyleCount", "RecalcStyleDuration", "ScriptDuration", "TaskDuration", "Nodes", "PaintCount", "CompositeLayers"];
  const readMetrics = async () => {
    const m = await session.send("Performance.getMetrics");
    return Object.fromEntries((m.metrics || []).filter((x) => metricNames.includes(x.name)).map((x) => [x.name, x.value]));
  };

  const runs = [];
  if (TOGGLE) {
    // Warm the page before either half is measured: the first burst after load pays cold style and layout, which
    // otherwise lands on whichever side happened to run first.
    await page.evaluate(() => document.documentElement.classList.remove("pane-contain-off"));
    await clear();
    await page.keyboard.type("warm the transcript and the composer before the measured burst ".repeat(2).slice(0, 60), { delay: 0 });
    await page.waitForTimeout(300);
    await clear();
  }
  for (let run = 0; run < RUNS; run += 1) {
    if (TOGGLE) {
      await page.evaluate((off) => document.documentElement.classList.toggle("pane-contain-off", off), run % 2 === 0);
      await page.waitForTimeout(350);
    }
    await clear();
    const letters = "the quick brown fox jumps over the lazy dog 0123456789 ".repeat(8).slice(0, KEYS);
    await resetReads();
    await page.evaluate(() => {
      window.__PIN = 0;
      document.addEventListener("input", (e) => {
        if (e.target?.closest?.(".reply-box[data-reply]")) window.__PIN += 1;
      });
    });
    const m0 = await readMetrics();
    const events = await trace(session, async () => {
      await page.keyboard.type(letters, { delay: 0 });
      await page.waitForTimeout(150);
    });
    const m1 = await readMetrics();
    const pid = events.find((e) => e.name === "EventDispatch" && e.args?.data?.type === "keydown" && e.pid)?.pid;
    const tid = events.find((e) => e.name === "EventDispatch" && e.args?.data?.type === "keydown" && e.pid)?.tid;
    const sinceTs = Math.min(...events.filter((e) => e.name === "EventDispatch" && e.args?.data?.type === "keydown").map((e) => e.ts));
    const row = parseWindow(events, pid, tid, sinceTs);
    row.inputs = await page.evaluate(() => window.__PIN);
    row.contained = await page.evaluate((sel) => {
      const t = document.querySelector(sel);
      if (!t) return null;
      const s = getComputedStyle(t);
      return { contain: s.contain, contentVisibility: s.contentVisibility, containIntrinsicSize: s.containIntrinsicSize };
    }, TURN_SELECTOR);
    row.reads = await readReads();
    row.readsPerKey = {
      rect: +(row.reads.rect / KEYS).toFixed(3),
      scrollHeight: +(row.reads.scrollH / KEYS).toFixed(3),
      clientHeight: +(row.reads.clientH / KEYS).toFixed(3),
      offsetHeight: +(row.reads.offsetH / KEYS).toFixed(3),
      computed: +(row.reads.computed / KEYS).toFixed(3),
    };
    row.metrics = Object.fromEntries(metricNames.map((k) => [k, +(Number(m1[k] || 0) - Number(m0[k] || 0)).toFixed(3)]));
    row.metrics.LayoutDurationMs = +(row.metrics.LayoutDuration * 1000).toFixed(2);
    row.metrics.RecalcStyleDurationMs = +(row.metrics.RecalcStyleDuration * 1000).toFixed(2);
    row.metrics.ScriptDurationMs = +(row.metrics.ScriptDuration * 1000).toFixed(2);
    row.metrics.TaskDurationMs = +(row.metrics.TaskDuration * 1000).toFixed(2);
    row.metrics.nodesDelta = row.metrics.Nodes;
    runs.push(row);
    console.log(
      `run ${run + 1}: p95 ${row.paintStartP95} ms, p50 ${row.paintStartP50} ms, layouts ${row.layouts.count} / ${row.layouts.ms} ms, ` +
        `objects/layout p50 ${row.layouts.objectsPerLayoutP50}, max ${row.layouts.maxObjects}, ` +
        `paints ${row.paint.frames} / ${row.paint.totalMs} ms (p95 ${row.paint.perFrameP95}), tasks >16 ${row.tasks.length}`,
    );
  }

  // The pane still scrolls, the composer is still sticky, the header is still drawn.
  const still = await page.evaluate((paneId) => {
    const p = document.getElementById(paneId);
    const job = p.querySelector(":scope > .job");
    const body = job.querySelector(".job-body");
    const before = body.scrollTop;
    body.scrollTop = 0;
    const at0 = body.scrollTop;
    body.scrollTop = body.scrollHeight;
    const atEnd = body.scrollTop;
    body.scrollTop = before;
    const bar = document.getElementById("assistant").querySelector(":scope > .as-bar");
    const barR = bar.getBoundingClientRect();
    const reply = body.querySelector(":scope > .reply");
    const replyCs = reply ? getComputedStyle(reply) : null;
    const replyR = reply ? reply.getBoundingClientRect() : null;
    return {
      scroller: { scrollHeight: body.scrollHeight, clientHeight: body.clientHeight, at0, atEnd, scrolled: atEnd > at0 },
      header: { h: Math.round(barR.height), w: Math.round(barR.width), visible: barR.height > 0 && barR.width > 0 },
      composer: reply ? { position: replyCs.position, bottom: replyCs.bottom, h: Math.round(replyR.height), bottomGap: Math.round(body.getBoundingClientRect().bottom - replyR.bottom) } : null,
    };
  }, best.id);
  result.still = still;

  result.runs = runs;
  result.errors = errors;
  result.posts = posts;
  return result;
}, { viewport: { width: 1760, height: 1000 } });

const failures = verdict.notRun ? 0 : (verdict.runs || []).filter((r) => r.inputs !== KEYS).length;
const payload = {
  at: new Date().toISOString(),
  base: BASE,
  serve: SERVE,
  version: (() => { try { return JSON.parse(readFileSync(path.join(SERVE || ".", "package.json"), "utf8")).version; } catch { return null; } })(),
  keys: KEYS,
  toggle: TOGGLE,
  paused: verdict.paused ?? null,
  runs: verdict.runs || [],
  pane: verdict.pane || null,
  still: verdict.still || null,
  errors: verdict.errors || [],
  posts: verdict.posts || [],
  failures,
};
if (JSON_OUT) {
  mkdirSync(path.dirname(JSON_OUT), { recursive: true });
  writeFileSync(JSON_OUT, JSON.stringify(payload, null, 2));
}
if (!verdict.notRun) {
  const all = payload.runs;
  console.log(`\nPANE-CONTAINMENT ${SERVE ? `served from ${SERVE}` : "live files"}`);
  console.log(`  pane ${payload.pane?.paneId}: ${payload.pane?.turns} turns, ${payload.pane?.jobNodes} nodes, styles ${payload.pane?.turnStyles?.join(" ; ")}`);
  console.log(`  p95 keydown-to-paint: ${all.map((r) => r.paintStartP95).join(", ")} ms`);
  console.log(`  layouts: ${all.map((r) => `${r.layouts.count}/${r.layouts.ms}ms`).join(", ")}`);
  console.log(`  objects per layout p50: ${all.map((r) => r.layouts.objectsPerLayoutP50).join(", ")}`);
  console.log(`  paint p95 per frame: ${all.map((r) => r.paint.perFrameP95).join(", ")} ms`);
  console.log(`  long tasks >16 ms: ${all.map((r) => r.tasks.length).join(", ")}`);
}
process.exit(verdict.notRun ? 2 : failures ? 1 : 0);
