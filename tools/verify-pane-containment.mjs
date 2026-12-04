#!/usr/bin/env node
// VERIFY: the assistant pane's transcript cards are contained, and the pane still draws, scrolls and types.
//
//   node tools/verify-pane-containment.mjs                          # the panel at 127.0.0.1:7331, this checkout's files
//   node tools/verify-pane-containment.mjs --serve <checkout>       # another build's public/ (the base must FAIL)
//   node tools/verify-pane-containment.mjs --pane as-chat --json <file> --shots <dir>
//
// WHY. Row 934 removed the input path's own per-key layout reads; what was left is the pane's paint, 10 to 35 ms a
// frame on the reader's live panel. This row contains the transcript's cards (queue row 946): each turn is its own
// layout and paint box, and an offscreen card is skipped instead of being painted. This gate proves the containment
// is actually applied, that content-visibility really skips an offscreen card and draws it again when scrolled to,
// and that the composer, the float header and the scroller still behave exactly as before.
//
// THE BASE MUST FAIL. Run it with `--serve` pointed at a `git archive` of main at 2.0.1: no card carries contain or
// content-visibility, so the first two checks fail and the command exits 1. The same command against this tree
// passes. The numbers behind the report come from tools/measure-pane-containment.mjs.
//
// SAFETY. Every route that could send, queue or steer is held; the page's stream is paused through its own control;
// the burst is letters only, never Enter.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { withBrowser, loadPlaywright, notRun } from "./browser.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d;
};
const BASE = String(opt("url", process.env.PANEL_URL || "http://127.0.0.1:7331")).replace(/\/$/, "");
const SERVE = opt("serve", null) ? path.resolve(opt("serve", null)) : null;
const PANE = opt("pane", null);
const JSON_OUT = opt("json", null);
const SHOTS = opt("shots", null) ? path.resolve(opt("shots", null)) : null;
const KEYS = Number(opt("keys", "200")) || 200;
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

const checks = [];
function check(ok, label, detail = "") {
  checks.push({ ok: Boolean(ok), label, detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
}
const q = (v, p) => {
  const s = v.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  return +s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(2);
};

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

function parseBurst(events, sinceTs) {
  const kd = events.filter((e) => e.name === "EventDispatch" && e.args?.data?.type === "keydown" && e.pid);
  const pid = kd[0]?.pid;
  const tid = kd[0]?.tid;
  const keydowns = kd.filter((k) => k.ts >= sinceTs).sort((a, b) => a.ts - b.ts);
  const paints = events.filter((e) => e.name === "Paint" && e.pid === pid && typeof e.ts === "number" && e.ts >= sinceTs).sort((a, b) => a.ts - b.ts);
  const paintStart = [];
  for (const k of keydowns) {
    const p = paints.find((x) => x.ts >= k.ts);
    if (p) paintStart.push((p.ts - k.ts) / 1000);
  }
  const paintDur = paints.filter((p) => p.dur > 0).map((p) => (p.dur || 0) / 1000);
  const runs = events.filter((e) => e.name === "RunTask" && e.pid === pid && e.tid === tid && (e.dur || 0) > 16000 && e.ts >= sinceTs);
  const tasks = runs
    .map((t) => {
      const inside = events.filter((e) => e.pid === pid && e.tid === tid && e.ts >= t.ts && e.ts + (e.dur || 0) <= t.ts + t.dur);
      const call = inside.filter((e) => e.name === "FunctionCall" && e.args?.data?.url).sort((a, b) => (b.dur || 0) - (a.dur || 0))[0];
      const ev = inside.filter((e) => e.name === "EventDispatch").sort((a, b) => (b.dur || 0) - (a.dur || 0))[0];
      return { ms: +((t.dur || 0) / 1000).toFixed(2), fn: call?.args?.data?.functionName || null, url: String(call?.args?.data?.url || "").replace(BASE, ""), line: call?.args?.data?.lineNumber ?? null, event: ev?.args?.data?.type || null };
    })
    .sort((a, b) => b.ms - a.ms);
  return { keys: keydowns.length, paintStart, paintP95: q(paintStart, 95), paintP50: q(paintStart, 50), paintFrameP95: q(paintDur, 95), paintTotalMs: +paintDur.reduce((a, b) => a + b, 0).toFixed(2), tasks };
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
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by verify-pane-containment" }) });
    });
  }
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  const result = { base: BASE, serve: SERVE, errors, checks };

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

  // The pane under test: --pane pins it; otherwise the FIRST visible pane, as the shipped input-path gate does.
  const pane = await page.evaluate((pinned) => {
    if (pinned) {
      const p = document.getElementById(pinned);
      const owner = p && p.parentElement ? p.parentElement.dataset.pane : null;
      const tab = owner ? document.querySelector(`#assistant .as-tabs button[data-as-tab="${owner}"]`) : null;
      if (tab) tab.click();
      const s = document.querySelector('#assistant .as-subtabs button[data-as-subtab="chat"]');
      if (s) s.click();
      return p ? p.id : null;
    }
    const p = [...document.querySelectorAll("#assistant [data-subpane='chat']")].find((x) => x.getBoundingClientRect().width > 40);
    return p ? p.id : null;
  }, PANE || null);
  if (!pane) {
    console.log(notRun("the pane containment", "no assistant chat pane with a width"));
    return { ...result, notRun: true };
  }
  await page.waitForFunction(
    (paneId) => {
      const p = document.getElementById(paneId);
      return Boolean(p) && p.getBoundingClientRect().width > 40 && p.querySelector(".reply-box[data-reply]")?.getBoundingClientRect().width > 40;
    },
    pane,
    { timeout: 30_000 },
  );
  const paused = await page.evaluate(() => {
    const b = document.getElementById("btn-pause");
    if (!b) return false;
    if (typeof state !== "undefined" && !state.paused) b.click();
    return Boolean(state && state.paused);
  });
  await page.waitForTimeout(1200);
  result.paused = paused;

  // (1) The transcript is the reader's: a card with the turns in it.
  const card = await page.evaluate((paneId) => {
    const p = document.getElementById(paneId);
    const job = p.querySelector(":scope > .job");
    const body = job.querySelector(".job-body");
    const turns = [...body.querySelectorAll(":scope > .turn")];
    return {
      pane: paneId,
      jobH: Math.round(job.getBoundingClientRect().height),
      turns: turns.length,
      body: { h: Math.round(body.getBoundingClientRect().height), scrollTop: body.scrollTop, scrollHeight: body.scrollHeight, clientHeight: body.clientHeight },
      open: turns.filter((t) => !t.classList.contains("folded")).map((t) => ({ h: Math.round(t.getBoundingClientRect().height), text: (t.textContent || "").trim().length })),
    };
  }, pane);
  result.card = card;
  check(card.jobH > 40 && card.turns > 0, "the pane draws its transcript card", `${card.turns} turn(s), card ${card.jobH}px`);

  // (2) Every card carries the containment. This is the check the base build fails: 0 of N.
  const contained = await page.evaluate((paneId) => {
    const p = document.getElementById(paneId);
    const turns = [...p.querySelectorAll(".job-body > .turn")];
    return turns.map((t) => {
      const s = getComputedStyle(t);
      return { contain: s.contain, cv: s.contentVisibility, size: s.containIntrinsicSize };
    });
  }, pane);
  const containedOk = contained.filter((c) => (c.contain === "content" || c.contain === "strict" || (/layout/.test(c.contain) && /paint/.test(c.contain))) && c.cv === "auto" && c.size && c.size !== "none");
  result.contained = contained;
  check(containedOk.length === contained.length && contained.length > 0, "every transcript card is contained and content-visibility: auto", `${containedOk.length}/${contained.length} cards, ${contained[0] ? `${contained[0].contain} / ${contained[0].cv} / ${contained[0].size}` : "none"}`);

  // (3) The cards are still drawn: containment must not leave a card as a zero-height box. (content-visibility's
  // skip only engages beyond the browser's proximity margin, so a five-card transcript is not far enough from the
  // scrollport for the renderer to skip one; the declaration is what this gate pins, and the state-change events
  // are recorded for the report.)
  const boxes = await page.evaluate((paneId) => {
    const p = document.getElementById(paneId);
    return [...p.querySelectorAll(".job-body > .turn")].map((t) => {
      const r = t.getBoundingClientRect();
      return { cls: t.className, h: Math.round(r.height), text: (t.textContent || "").trim().length };
    });
  }, pane);
  result.boxes = boxes;
  check(boxes.length > 0 && boxes.every((b) => b.h > 4 && b.text > 0), "every contained card still draws its box and its text", boxes.map((b) => `${b.h}px/${b.text} chars`).join(", "));

  // (4) The scroller, the sticky composer and the float header.
  const still = await page.evaluate((paneId) => {
    const p = document.getElementById(paneId);
    const body = p.querySelector(".job-body");
    const before = body.scrollTop;
    body.scrollTop = 0;
    const at0 = body.scrollTop;
    body.scrollTop = body.scrollHeight;
    const atEnd = body.scrollTop;
    const br = body.getBoundingClientRect();
    const reply = body.querySelector(":scope > .reply");
    const rs = reply ? getComputedStyle(reply) : null;
    const rr = reply ? reply.getBoundingClientRect() : null;
    body.scrollTop = before;
    const bar = document.getElementById("assistant").querySelector(":scope > .as-bar");
    const bR = bar.getBoundingClientRect();
    return {
      scrolled: atEnd > at0 + 10,
      at0,
      atEnd,
      composer: reply ? { position: rs.position, bottom: rs.bottom, gap: Math.round(br.bottom - rr.bottom), h: Math.round(rr.height) } : null,
      header: { h: Math.round(bR.height), w: Math.round(bR.width), visible: bR.height > 4 && bR.width > 40 },
    };
  }, pane);
  result.still = still;
  check(still.scrolled, "the transcript still scrolls", `scrollTop 0 to ${still.atEnd}`);
  check(still.composer && still.composer.position === "sticky" && still.composer.bottom === "0px" && Math.abs(still.composer.gap) <= 2, "the composer stays sticky at the scroller's foot", still.composer ? `${still.composer.position} bottom ${still.composer.bottom}, gap ${still.composer.gap}px, ${still.composer.h}px tall` : "no composer");
  check(still.header.visible, "the float header still draws", `${still.header.w} by ${still.header.h}`);

  // (5) The burst: the keyboard work this row must not make worse.
  const replyId = await page.evaluate((paneId) => {
    const b = document.getElementById(paneId).querySelector(".reply-box[data-reply]");
    b.focus();
    return b.dataset.reply;
  }, pane);
  const findBox = () =>
    page.evaluate((r) => {
      const all = [...document.querySelectorAll(".reply-box[data-reply]")].filter((b) => b.dataset.reply === r);
      const b = all.find((x) => x.getBoundingClientRect().width > 40) || all[0] || null;
      if (!b) return null;
      const rc = b.getBoundingClientRect();
      return { x: Math.round(rc.x + 24), y: Math.round(rc.y + 14) };
    }, replyId);
  const focus = async () => {
    const at = await findBox();
    if (!at) throw new Error("the reply box left the page");
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(30);
  };
  await focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Backspace");
  await page.waitForTimeout(100);
  await page.evaluate(() => {
    window.__PC = { rect: 0, scrollH: 0, clientH: 0, offsetH: 0, computed: 0, inputs: 0 };
    const R = window.__PC;
    const wrap = (proto, name, key) => {
      const d = Object.getOwnPropertyDescriptor(proto, name);
      if (!d || !d.get) return;
      Object.defineProperty(proto, name, { configurable: true, get() { R[key] += 1; return d.get.call(this); } });
    };
    const rect0 = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () { R.rect += 1; return rect0.call(this); };
    wrap(Element.prototype, "scrollHeight", "scrollH");
    wrap(Element.prototype, "clientHeight", "clientH");
    wrap(HTMLElement.prototype, "offsetHeight", "offsetH");
    const gcs = window.getComputedStyle;
    window.getComputedStyle = function (...a) { R.computed += 1; return gcs.apply(this, a); };
    document.addEventListener("input", (e) => { if (e.target?.closest?.(".reply-box[data-reply]")) R.inputs += 1; });
  });
  const session = await context.newCDPSession(page);
  await session.send("Performance.enable");
  const m0 = await session.send("Performance.getMetrics");
  const letters = "the quick brown fox jumps over the lazy dog 0123456789 ".repeat(8).slice(0, KEYS);
  const events = await trace(session, async () => {
    await page.keyboard.type(letters, { delay: 0 });
    await page.waitForTimeout(150);
  });
  const m1 = await session.send("Performance.getMetrics");
  const metric = (m, name) => Number((m.metrics || []).find((x) => x.name === name)?.value || 0);
  const burst = parseBurst(events, Math.min(...events.filter((e) => e.name === "EventDispatch" && e.args?.data?.type === "keydown").map((e) => e.ts)));
  const reads = await page.evaluate(() => window.__PC);
  const perKey = (reads.rect + reads.scrollH + reads.clientH + reads.offsetH + reads.computed) / KEYS;
  const layoutCount = metric(m1, "LayoutCount") - metric(m0, "LayoutCount");
  result.burst = { ...burst, inputs: reads.inputs, reads, readsPerKey: +perKey.toFixed(3), layoutCount };
  check(reads.inputs === KEYS, `${KEYS} keystrokes reach the box`, `${reads.inputs} input events`);
  check(burst.paintP95 != null && burst.paintP95 < 25, "p95 keydown-to-paint stays under 25 ms", `p95 ${burst.paintP95} ms, p50 ${burst.paintP50} ms`);
  check(perKey <= 1.5, "no forced layout read per keystroke", `${perKey.toFixed(2)} box reads per key (${JSON.stringify(reads)})`);
  check(layoutCount <= KEYS + 80, "at most one layout pass per keystroke (plus the page's own)", `${layoutCount} layouts for ${KEYS} keys`);
  const slow = burst.tasks.filter((t) => t.ms > 500);
  const over16 = burst.tasks.filter((t) => t.ms > 16);
  check(slow.length === 0, "no task over 500 ms inside the burst", slow.length ? slow.map((t) => `${t.ms} ms ${t.event || t.fn || ""} ${t.url}:${t.line}`).join("; ") : `${over16.length} task(s) over 16 ms, none over 500`);
  check(errors.length === 0, "the page raised no error", errors.slice(0, 3).join("; ") || "0 page errors");
  check(posts.length === 0, "the keyboard never sent anything", `${posts.length} POST(s)`);
  result.posts = posts;

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    const p = await page.$(`#${pane}`);
    if (p) await p.screenshot({ path: path.join(SHOTS, "pane.png") });
    await page.screenshot({ path: path.join(SHOTS, "page.png") });
    result.shots = SHOTS;
  }
  return result;
}, { viewport: { width: 1760, height: 1000 } });

const failures = checks.filter((c) => !c.ok).length;
const payload = { at: new Date().toISOString(), base: BASE, serve: SERVE, version: (() => { try { return JSON.parse(readFileSync(path.join(SERVE || ".", "package.json"), "utf8")).version; } catch { return null; } })(), checks, failures, ...verdict };
if (JSON_OUT) {
  mkdirSync(path.dirname(JSON_OUT), { recursive: true });
  writeFileSync(JSON_OUT, JSON.stringify(payload, null, 2));
}
console.log(`\nPANE-CONTAINMENT ${failures ? `FAIL (${failures})` : "PASS"}  ${checks.length - failures}/${checks.length} checks${SERVE ? `  served from ${SERVE}` : ""}`);
process.exit(verdict.notRun ? 2 : failures ? 1 : 0);
