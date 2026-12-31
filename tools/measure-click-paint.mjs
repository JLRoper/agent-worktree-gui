#!/usr/bin/env node
// WHAT A PRESS ON THE INITIATIVES TAB COSTS, FROM THE INPUT EVENT TO THE FRAME THAT SHOWS IT, AND WHAT THE PANEL'S
// BUNDLE SCAN OWED (queue row 1723, with row 1758's after-count beside it).
//
// WHY THIS FILE. W17's exit gate used to be `node tools/verify-latency.mjs --gate`, which reads the panel's own loop
// maximum against 250 ms. Row 1758 measured what that number is worth: 348 of 349 samples inside one discover hold were
// idle, so the loop figure describes the host's scheduling as much as the panel, and six concurrent runs can push it over
// the limit with no click in sight. A wave cannot close on a number that is not about the reader, so the wave's exit is
// re-pointed at the interaction the reader complains about: press a control on the board, and count the milliseconds from
// the input event to the first frame that can show the result. This file is that clock, and it is also the tool W17's
// exit gate runs.
//
// WHAT IT PRESSES. Two kinds of press, both on the Initiatives tab's own surface, both driven through the page's real
// input path (`page.mouse.click`, never `element.click()`):
//
//   tab-in    Assistant #1 -> Initiatives. The change watched for is the tab button reading `is-on` with the pane out of
//             `hidden` and at least one `.init-card` drawn, so the number includes the pane's first read when the pane has
//             never been read (the COLD sample) and is a pure render afterwards (the WARM series).
//   tab-out   Initiatives -> Assistant #1, the press a reader makes to leave the tab. The change is that pane visible and
//             the tab on.
//   task      a task card inside an open initiative fold (`[data-init-task-card]`), which jumps to that row in its real
//             queue. The change is the row drawn with the pane's own `flash` class on it - the app's land signal - so a
//             number here is the whole walk from the press to the row a reader was sent to.
//
// HOW THE NUMBER IS TAKEN. A capture-phase `pointerdown` listener stamps the start, so the CDP round trip is not in the
// number; then one animation frame loop watches for the change, and the sample closes on the NEXT frame boundary after
// the frame that first read the change. The browser paints at the end of a frame, so that boundary is at or after the
// paint that shows it - the number is an upper bound carrying at most one frame of padding (about 16.7 ms at 60 Hz), which
// is stated beside every table rather than subtracted out. `changeMs` is kept beside `ms`: it is the last frame that could
// not yet show the result, so a reader can see how much of the sample is waiting versus one frame of padding.
//
// COLD AND WARM ARE NOT ONE SERIES. The first press of each kind on a freshly loaded page pays what the page has not read
// yet (the initiatives document is a 1.3 MB read, and the queue's first `openTaskRef` is a read too). Folding that into a
// p95 would make the gate a statement about the panel's reads, not about a click, so the first press of each kind is
// recorded separately as `cold`, printed with its own sample count of one, and kept out of the warm summary and the gate.
// The gate judges the warm series and says so.
//
// THE THREE SAME-DAY BASELINES IT PUTS BESIDE THE VERDICT, because a p95 with no floor is a number nobody can argue with:
//
//   1. THE FRAME CADENCE of the same page, taken in the same run before any press: 40 animation frames with nothing
//      happening. If this host cannot draw a frame in under 100 ms, no press can paint in under 100 ms either, and the
//      cadence says so in the same table rather than in prose.
//   2. THE COLD PRESSES above, which are what the same surface costs when its data is not held yet.
//   3. THE BUSY RUN, printed beside the quiet one: this tool takes ONE reading per invocation and records the host's
//      busy share over its own window, so the two runs are two files and neither is retold from memory. The quiet run is
//      the verdict; the busy run is the caveat, and the row that owns this file says never to publish one without the
//      other.
//
// AND THE SECOND MEASUREMENT: ROW 1758'S AFTER-COUNT. `the static bundle scan did not answer within 1200 ms - serving the
// last good bundle` is the line the panel logs when its own event loop is held past the scan's deadline. The before
// figures were 39 in the 07:00Z hour and 6 in the first 42 minutes of 08:00Z on the build that did not carry the fix; the
// panel now serves 3.88.0, so the same count can be taken on the fixed build. Zero is the expected answer and this tool
// PROVES it or reports what it found: the count, the window, the log file's own coverage, the panel's boot inside that
// window (a line before the serving process started belongs to its predecessor), the host's busy share, and every
// timestamp it counted. A window the log file does not cover is refused as a count rather than read as zero.
//
// THE GATE. `--gate` runs the same measurement and judges only the warm p95 against `--budget-ms` (default 100):
//
//   exit 0  met: p95 at or under the budget, with at least `--min-samples` warm samples and no press that never landed
//   exit 1  not met: the press was measured and it is late. A shared host makes the number an upper bound, never an
//           excuse: a click that takes 400 ms while six runs paint is exactly what the reader feels
//   exit 2  refused to measure: no browser, no panel, the pane never drew, too few samples, or more than a fifth of the
//           presses never produced a change (a gate that cannot fail is not a gate; a gate that passes on no samples is
//           worse)
//
// `--seed-slow <ms>` blocks the page's own main thread inside the press, BEFORE the app's handler runs, so the gate can be
// proven to fail on demand. MEASURED 2026-12-31 on the 3.89.4 panel: `--gate --presses 10 --seed-slow 150` reads p95
// 235.8 ms over 30 warm presses and exits 1. `--seed-slow 400` reads p95 416.2 ms on the 21 presses that still landed and
// exits 2, because the 400 ms block also costs the task press its row's flash and 9 of 30 presses then produced no change
// at all - the gate refusing a series it cannot measure, which is not a pass and not the failure proof either. Choose a
// seed the task press survives when the proof wanted is exit 1, and quote the exit you actually saw. It is the one mode
// that puts work into the page on purpose, and it is named `seed` in every sentence it writes.
//
//   node tools/measure-click-paint.mjs                        # the busy-or-quiet reading, printed, exit 0
//   node tools/measure-click-paint.mjs --presses 20 --json out.json
//   node tools/measure-click-paint.mjs --gate                 # W17's exit gate: exit 0 / 1 / 2
//   node tools/measure-click-paint.mjs --only scan            # the bundle-scan count alone, no browser
//   node tools/measure-click-paint.mjs --only press --seed-slow 400 --gate   # the gate proving it can fail
//   node tools/measure-click-paint.mjs --scan-window 09:00-09:42 --log <a rotated log>
//   node tools/measure-click-paint.mjs --series docs/metrics/panel-series.jsonl --label quiet
//
// Files: this tool, docs/metrics (the page and the series lines), and the wave's exit-gate definition.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";
import { appendMeasurement } from "./metric-series.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const VIEWPORT = { width: 1440, height: 900 };
export const BUDGET_MS = 100;
export const MIN_SAMPLES = 20;
export const SHARED_CPU_PCT = 40;
export const SCAN_MESSAGE = "the static bundle scan did not answer within 1200 ms";
// 3.88.0 ADDED A SECOND LINE AT THE SAME DEADLINE (row 1758's own fix): when the loop sampler says the loop was held, the
// scan waits once more instead of serving the last good bundle, and says so. It is the same defect seen by the fixed code,
// so the after-count carries BOTH: the old line is the symptom the row asked to count, and the wait line is the fix
// reaching for the same scan without a stale bundle. Counting only the old line would read as a clean zero on a panel that
// was still being held; counting only the new one would hide the case where the extension expired too.
export const SCAN_WAIT_MESSAGE = "the static bundle scan was due at 1200 ms";
const LOG_DEFAULT = path.join(os.homedir(), ".wag", "logs", "server.out.log");

// ---- the numbers, as pure functions so a test can pin them without a browser --------------------------------------
const r1 = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);

// NEAREST RANK, not interpolated: p95 of n samples is the smallest sample at or above 95 percent of them, so "p95" can
// be read as "at most one sample in twenty is worse than this" without an explanation of a fractional index. The p95 of
// a single sample is that sample, which is why a one-sample series is never quoted as a p95 in the gate.
export function percentile(values, p) {
  const list = (Array.isArray(values) ? values : []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length));
  return r1(sorted[Math.min(sorted.length - 1, rank - 1)]);
}

export function summarize(values) {
  const list = (Array.isArray(values) ? values : []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (!list.length) return { n: 0, p50: null, p95: null, min: null, max: null, mean: null };
  const mean = list.reduce((a, b) => a + b, 0) / list.length;
  return { n: list.length, p50: percentile(list, 50), p95: percentile(list, 95), min: r1(Math.min(...list)), max: r1(Math.max(...list)), mean: r1(mean) };
}

// "HH:MM:SS" as seconds of the day. The panel's logger writes `toISOString().slice(11, 19)` (lib/log.js), so the stamp is
// UTC and a window quoted in Z compares directly with it.
export function parseStamp(text) {
  const m = /^(\d\d):(\d\d):(\d\d)$/.exec(String(text || "").trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export function secondsOf(date) {
  return date.getUTCHours() * 3600 + date.getUTCMinutes() * 60 + date.getUTCSeconds();
}

export function clockLabel(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const hh = String(Math.floor(s / 3600) % 24).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

// THE DAY A LOG FILE BELONGS TO, because `HH:MM:SS` alone cannot order two days. The live file is today's; a rotation
// carries its opening time in its name (`server.out.log.20261231T090000461Z-...` opened at 09:00:00 on that day) and holds
// the hour BEFORE it, so a file whose first line is later than its opening time has crossed midnight and its day is the
// previous one. A window that spans midnight is therefore two windows and this tool does not invent one.
export function logDayStart(file, { firstAt = null, nowMs = Date.now() } = {}) {
  const m = /\.(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(path.basename(String(file || "")));
  const now = new Date(nowMs);
  const day0 = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const openedSec = m ? Number(m[4]) * 3600 + Number(m[5]) * 60 + Number(m[6]) : secondsOf(now);
  if (firstAt !== null && firstAt > openedSec) return day0 - 86400000;
  return day0;
}

// Every miss the file carries, with its stamp, its clock reading and the instant it stands for. A line that only looks like
// the message (a reader's quote of it in a log, say) has no `HH:MM:SS ` prefix and is not counted.
export function readScanMisses(text, message = SCAN_MESSAGE, dayStart = null) {
  const out = [];
  const base = typeof dayStart === "number" ? dayStart : logDayStart("");
  for (const raw of String(text || "").split(/\r?\n/)) {
    if (!raw.includes(message)) continue;
    const at = parseStamp(raw.slice(0, 8));
    if (at === null) continue;
    out.push({ at, clock: clockLabel(at), atMs: base + at * 1000, line: raw.trim() });
  }
  return out;
}

// A count inside an instant range, with the clock readings it counted. A range that runs backwards is refused rather than
// wrapped: a zero produced by a negative width is how a window becomes a rumour.
export function countWindow(misses, fromMs, toMs) {
  const list = Array.isArray(misses) ? misses : [];
  if (!(toMs >= fromMs)) return { count: null, at: [], why: "the window runs backwards, so nothing is counted" };
  const hit = list.filter((m) => typeof m.atMs === "number" && m.atMs >= fromMs && m.atMs <= toMs);
  return { count: hit.length, at: hit.map((m) => m.clock), minutes: r1((toMs - fromMs) / 60000) };
}

// The gate's whole judgement, as one function: a code, the sentence a reader sees, and the number it judged. `attempted`
// is how many presses the run tried to take (a press that never landed is not a fast press) and `missed` how many produced
// no change at all.
export function gateAnswer({ warm, budgetMs = BUDGET_MS, minSamples = MIN_SAMPLES, attempted = null, missed = 0, refusedWhy = "" } = {}) {
  if (refusedWhy) return { code: 2, met: false, why: refusedWhy, p95: null, n: 0 };
  const summary = summarize(warm);
  if (summary.n < minSamples) {
    return { code: 2, met: false, why: `refused: ${summary.n} warm sample(s), and the gate needs ${minSamples} - a p95 over fewer is a rumour with a frame count`, p95: null, n: summary.n };
  }
  const lost = Math.max(0, Number(missed) || 0);
  const tried = Number.isFinite(Number(attempted)) && Number(attempted) > 0 ? Number(attempted) : summary.n + lost;
  if (lost > 0 && lost / tried > 0.2) {
    return { code: 2, met: false, why: `refused: ${lost} of ${tried} presses never produced a change, so the series that did land is not the surface's number`, p95: summary.p95, n: summary.n };
  }
  const met = summary.p95 !== null && summary.p95 <= budgetMs;
  return {
    code: met ? 0 : 1,
    met,
    why: met
      ? `met: warm click-to-paint p95 ${summary.p95} ms over ${summary.n} press(es) is at or under the ${budgetMs} ms budget`
      : `not met: warm click-to-paint p95 ${summary.p95} ms over ${summary.n} press(es) is over the ${budgetMs} ms budget`,
    p95: summary.p95,
    n: summary.n,
    budgetMs,
  };
}

// ---- the host, as its own counters see it ------------------------------------------------------------------------
function cpuCounters() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times || {};
    idle += Number(t.idle) || 0;
    total += (Number(t.user) || 0) + (Number(t.nice) || 0) + (Number(t.sys) || 0) + (Number(t.idle) || 0) + (Number(t.irq) || 0);
  }
  return { idle, total };
}

export function busyPct(before, after) {
  const total = after.total - before.total;
  const idle = after.idle - before.idle;
  if (!(total > 0)) return null;
  return Math.max(0, Math.min(100, Math.round((1 - idle / total) * 100)));
}

async function hostState(ms = 1200) {
  const before = cpuCounters();
  const freeBefore = os.freemem();
  await new Promise((r) => setTimeout(r, ms));
  const after = cpuCounters();
  return { cpus: os.cpus().length, busyPct: busyPct(before, after), freeGB: r1(os.freemem() / 1e9), freeLowGB: r1(freeBefore / 1e9), sampledMs: ms };
}

// The panel's own log, as this tool reads it: one file per hour, rotated on the hour, so a window that spans a boundary is
// in two files. The default is the live log plus the rotations whose NAME says they opened in the last three hours - not
// whose mtime is recent, because a whole day of rotations was touched at once on this host and mtime merged four days of
// 09:xx lines into one window.
export function recentLogs(dir, hours = 3, now = Date.now()) {
  const live = path.join(dir, "server.out.log");
  const opened = (f) => {
    const m = /\.(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(path.basename(f));
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) : NaN;
  };
  try {
    const picked = readdirSync(dir)
      .filter((n) => n === "server.out.log" || /^server\.out\.log\.\d{8}T\d{6}/.test(n))
      .map((n) => path.join(dir, n))
      .map((f) => ({ f, at: path.basename(f) === "server.out.log" ? now : opened(f) }))
      .filter((x) => Number.isFinite(x.at) && now - x.at <= hours * 3600 * 1000 && x.at <= now + 60 * 1000)
      .sort((a, b) => a.at - b.at)
      .map((x) => x.f);
    return picked.length ? picked : [live];
  } catch {
    return [live];
  }
}

// ---- the panel's own facts ---------------------------------------------------------------------------------------
function panelUrl(explicit) {
  if (explicit) return String(explicit).replace(/\/$/, "");
  try {
    const common = execFileSync("git", ["-C", ROOT.replace(/\\/g, "/"), "rev-parse", "--git-common-dir"], { encoding: "utf8", windowsHide: true, timeout: 20000 }).trim();
    const file = path.resolve(ROOT, common, "wtgui-hooks", "panel");
    if (existsSync(file)) {
      const url = readFileSync(file, "utf8").trim();
      if (url) return url.replace(/\/$/, "");
    }
  } catch {
    /* no git, no panel file: the default below answers instead */
  }
  return "http://127.0.0.1:7331";
}

// ONE READ OF THE PANEL, on a socket that is closed by the answer. This is node:http and not `fetch` for the reason
// tools/verify-latency.mjs:216 records: the global fetch dispatcher's keep-alive sockets are still closing when a gate
// exits, and on this host an exit taken there trips a libuv assertion (uv_async_send on a closing handle) so the process
// dies with a Windows fast-fail status instead of the gate's own code. `agent: false` leaves nothing in flight.
function getJson(base, route, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(`${base}${route}`);
    } catch (err) {
      reject(err);
      return;
    }
    let settled = false;
    const done = (err, value) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(value);
    };
    const req = http.get(
      { hostname: url.hostname, port: url.port, path: `${url.pathname}${url.search}`, agent: false, headers: { accept: "application/json" } },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            done(new Error(`${route} answered HTTP ${res.statusCode}`));
            return;
          }
          try {
            done(null, JSON.parse(text));
          } catch (err) {
            done(new Error(`${route} answered something that is not JSON: ${String((err && err.message) || err)}`));
          }
        });
      },
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`${route} did not answer inside ${timeoutMs} ms`));
    });
    req.on("error", (err) => done(err));
  });
}

async function panelFacts(base) {
  const at = new Date().toISOString();
  try {
    const diag = await getJson(base, "/api/diagnostics", 20000);
    let runs = null;
    try {
      const jobs = await getJson(base, "/api/jobs", 20000);
      const list = Array.isArray(jobs) ? jobs : jobs.jobs || [];
      runs = { total: list.length, live: list.filter((j) => j.status === "running" || j.status === "starting").length };
    } catch {
      runs = null;
    }
    return {
      at,
      ok: true,
      base,
      pid: diag.pid ?? null,
      version: diag.version ?? null,
      uptimeSeconds: diag.uptimeSeconds ?? null,
      startedAt: typeof diag.uptimeSeconds === "number" ? new Date(Date.now() - diag.uptimeSeconds * 1000).toISOString() : null,
      loopLag: diag.loopLag ? { maxMs: diag.loopLag.maxMs ?? null, maxMs1m: diag.loopLag.maxMs1m ?? null, maxMs10m: diag.loopLag.maxMs10m ?? null, warns: diag.loopLag.warnMs ?? null, stalls: diag.loopLag.stalls ?? null } : null,
      holds: diag.holds ? { count: diag.holds.count ?? null, named: diag.holds.named ?? null, unnamed: diag.holds.unnamed ?? null, maxMs: diag.holds.maxMs ?? null } : null,
      board: diag.board ? { lastBuildMs: diag.board.lastBuildMs ?? null, p95Ms: diag.board.builds?.p95Ms ?? null, builds: diag.board.builds?.samples ?? null } : null,
      runs,
    };
  } catch (err) {
    return { at, ok: false, base, error: String((err && err.message) || err) };
  }
}

// ---- the page half ------------------------------------------------------------------------------------------------
const INSTALL_PROBE = ({ kind, own, id, timeoutMs, seedMs }) => {
  const round = (v) => Math.round(v * 10) / 10;
  const S = { kind, t0: null, changeAt: null, frames: 0, timedOut: false, noInput: false, seedMs };
  let done = false;
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  window.__cpx = promise;
  const pred = () => {
    if (kind === "tab-in") {
      const pane = document.getElementById("as-initiatives");
      return Boolean(pane && !pane.classList.contains("hidden") && pane.querySelector(".init-card"));
    }
    if (kind === "tab-out") {
      const pane = document.getElementById("as-assistant-1");
      const tab = document.querySelector('#as-tabs [data-as-tab="assistant-1"]');
      return Boolean(pane && !pane.classList.contains("hidden") && tab && tab.classList.contains("is-on"));
    }
    if (kind === "task") {
      const row = document.querySelector(`#as-${own} .as-task[data-as-qrow="${CSS.escape(String(id))}"]`);
      return Boolean(row && row.classList.contains("flash"));
    }
    return false;
  };
  const finish = (extra) => {
    if (done) return;
    done = true;
    window.removeEventListener("pointerdown", onDown, true);
    window.removeEventListener("pointerdown", onSeed, true);
    resolve({ ...S, ...extra });
  };
  const onDown = (e) => {
    if (S.t0 === null) S.t0 = typeof e.timeStamp === "number" && e.timeStamp > 0 ? e.timeStamp : performance.now();
  };
  // THE SEEDED SLOW ANSWER: a blocking loop on the page's own thread, added AFTER the start stamp so the sample carries
  // it, and before the app's handler so the paint is late by construction. Never on by default; `seedMs` in every line.
  const onSeed = () => {
    if (!(S.seedMs > 0)) return;
    const until = performance.now() + S.seedMs;
    while (performance.now() < until) {
      /* the gate's failing case, on purpose */
    }
  };
  window.addEventListener("pointerdown", onDown, { capture: true, once: true });
  if (seedMs > 0) window.addEventListener("pointerdown", onSeed, { capture: true, once: true });
  const deadline = performance.now() + timeoutMs;
  const tick = (ts) => {
    if (done) return;
    S.frames += 1;
    if (S.t0 === null) {
      if (performance.now() > deadline) finish({ noInput: true, ms: null, why: "no pointerdown reached the page" });
      else if (S.frames >= 4) finish({ noInput: true, ms: null, why: "no pointerdown reached the page" });
      else requestAnimationFrame(tick);
      return;
    }
    if (S.changeAt === null && pred()) {
      S.changeAt = ts;
      requestAnimationFrame((ts2) => finish({ ms: round(ts2 - S.t0), changeMs: round(ts - S.t0), endAt: round(ts2) }));
      return;
    }
    if (performance.now() > deadline) finish({ timedOut: true, ms: null, why: "the change never appeared inside the press budget" });
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
};

// The page with nothing happening: how long a frame takes here, which is the floor under every press this run takes.
const CADENCE = () =>
  new Promise((resolve) => {
    const gaps = [];
    let last = 0;
    let n = 0;
    const tick = (ts) => {
      if (last) gaps.push(Math.round((ts - last) * 10) / 10);
      last = ts;
      n += 1;
      if (n <= 40) requestAnimationFrame(tick);
      else resolve({ gaps });
    };
    requestAnimationFrame(tick);
  });

const CENSUS = () => {
  const pane = document.getElementById("as-initiatives");
  return {
    nodes: document.querySelectorAll("*").length,
    initCards: document.querySelectorAll("#as-initiatives .init-card").length,
    taskCards: document.querySelectorAll("#as-initiatives [data-init-task-card]").length,
    queueRows: document.querySelectorAll(".as-task[data-as-qrow]").length,
    initiativesPane: pane ? (pane.classList.contains("hidden") ? "hidden" : "shown") : "absent",
    rowsInState: (() => {
      try {
        return typeof state !== "undefined" && state.rows ? state.rows.size : null;
      } catch {
        return null;
      }
    })(),
    projectsInState: (() => {
      try {
        return typeof state !== "undefined" && state.projects ? state.projects.size : null;
      } catch {
        return null;
      }
    })(),
  };
};

const PICK_TASK = () => {
  const tabs = new Set([...document.querySelectorAll("#as-tabs [data-as-tab]")].map((b) => b.dataset.asTab));
  const cards = [...document.querySelectorAll("#as-initiatives [data-init-task-card]")];
  const mine = cards.filter((el) => tabs.has(String(el.dataset.initTaskOwn || "")));
  const pick = mine[0] || null;
  return pick ? { own: String(pick.dataset.initTaskOwn), id: String(pick.dataset.initTaskCard), all: cards.length, mine: mine.length } : { own: null, id: null, all: cards.length, mine: 0 };
};

async function pressAndWait(page, { kind, selector, own = "", id = "", timeoutMs, seedMs = 0, settleMs = 250 }) {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded({ timeout: 20000 }).catch(() => {});
  const box = await loc.boundingBox().catch(() => null);
  if (!box) return { kind, ms: null, why: `no box: ${selector} is not drawn` };
  await page.evaluate(INSTALL_PROBE, { kind, own, id, timeoutMs, seedMs });
  await page.mouse.click(box.x + Math.min(box.width / 2, 80), box.y + box.height / 2);
  const sample = await page.evaluate(() => window.__cpx).catch(() => ({ ms: null, why: "the probe was replaced before it answered" }));
  await page.evaluate(() => {
    delete window.__cpx;
  }).catch(() => {});
  if (settleMs > 0) await page.waitForTimeout(settleMs);
  return { kind, at: new Date().toISOString(), ...sample };
}

// One real press on a selector: scroll it into the rail's own scroller, then click its centre. Returns true when a box was
// found, so a caller can tell a press that missed from a press that landed and did nothing.
async function pressSelector(page, selector, settleMs = 350) {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded({ timeout: 20000 }).catch(() => {});
  const box = await loc.boundingBox().catch(() => null);
  if (!box) return false;
  await page.mouse.click(box.x + Math.min(box.width / 2, 80), box.y + box.height / 2);
  if (settleMs > 0) await page.waitForTimeout(settleMs);
  return true;
}

// Opening the three folds a task press needs: the initiative card, one assistant's block on it, then its task list. Not
// measured - this is the walk to the control, and a fold that will not open is reported rather than timed.
async function openTaskFold(page) {
  const cards = await page.evaluate(() =>
    [...document.querySelectorAll("#as-initiatives .init-card")].map((c) => ({ id: String(c.dataset.initCard || ""), open: c.querySelector("[data-init-card-toggle]")?.getAttribute("aria-expanded") === "true" })),
  );
  for (const card of cards.slice(0, 8)) {
    const sel = `#as-initiatives .init-card[data-init-card="${card.id}"]`;
    if (!card.open) {
      if (!(await pressSelector(page, `${sel} [data-init-card-toggle]`))) continue;
    }
    const assists = await page.evaluate((sel) => [...document.querySelectorAll(`${sel} [data-init-assist-fold]`)].map((b) => ({ key: b.dataset.initAssistFold, open: b.getAttribute("aria-expanded") === "true" })), sel);
    for (const assist of assists.slice(0, 4)) {
      if (!assist.open) {
        if (!(await pressSelector(page, `${sel} [data-init-assist-fold="${assist.key}"]`))) continue;
      }
      const folds = await page.evaluate(
        (sel) => [...document.querySelectorAll(`${sel} [data-init-task-fold]`)].map((b) => ({ key: b.dataset.initTaskFold, n: Number(b.querySelector("[data-init-task-count]")?.textContent || 0), open: b.getAttribute("aria-expanded") === "true" })),
        sel,
      );
      const want = folds.find((f) => f.n > 0);
      if (!want) continue;
      if (!want.open && !(await pressSelector(page, `${sel} [data-init-task-fold="${want.key}"]`))) continue;
      const drawn = await page.evaluate(() => document.querySelectorAll("#as-initiatives [data-init-task-card]").length);
      if (drawn > 0) return { at: "opened", card: card.id, assist: assist.key, fold: want.key, count: want.n, drawn };
    }
  }
  return { at: "none", drawn: 0, why: "no initiative card drew a task card inside the first eight cards and their assistant blocks" };
}

// ---- the browser arm ---------------------------------------------------------------------------------------------
async function pressArm({ base, presses, timeoutMs, settleMs, seedMs, gotoMs = 240000 }) {
  const playwright = loadPlaywright();
  if (!playwright) return { ran: false, why: notRun("the click-to-paint arm", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)") };
  const notes = [];
  return withBrowser(
    async ({ page }) => {
      // A LOAD ON THIS HOST IS ITS OWN MEASUREMENT. With nine runs live the board's first read has taken over 180 s, and the
      // page that never loaded is not a slow click, so the load is bounded by `--goto-ms` and a failure is a refusal.
      let loaded = false;
      let lastError = "";
      for (let attempt = 1; attempt <= 2 && !loaded; attempt += 1) {
        try {
          await page.goto(base, { waitUntil: "domcontentloaded", timeout: gotoMs });
          await page.waitForSelector("#projects", { timeout: gotoMs });
          loaded = true;
        } catch (err) {
          lastError = String((err && err.message) || err).split("\n")[0];
          notes.push(`page load attempt ${attempt} failed: ${lastError}`);
        }
      }
      if (!loaded) return { ran: false, why: `the page did not load inside ${gotoMs} ms twice (${lastError}) - a page that never drew is not a slow click` };
      await page.waitForTimeout(1200);
      // The rail is the Initiatives tab's own container. The opener is pressed only when the tab row is not on screen, and
      // then the tool WAITS for the tab to be drawn: a press with no box is not a slow press, it is a press that missed.
      const tabDrawn = () =>
        page.evaluate(() => {
          const b = document.querySelector('#as-tabs [data-as-tab="initiatives"]');
          if (!b) return false;
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
      if (!(await tabDrawn())) {
        await page.click("#btn-assistant").catch(() => {});
        await page.waitForTimeout(600);
      }
      await page.waitForFunction(() => {
        const b = document.querySelector('#as-tabs [data-as-tab="initiatives"]');
        if (!b) return false;
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      }, null, { timeout: 120000 });
      const cadence = await page.evaluate(CADENCE);
      const census = await page.evaluate(CENSUS);

      // COLD: the first press of each kind, on a page that has read nothing of this tab.
      const cold = {};
      const first = await pressAndWait(page, { kind: "tab-in", selector: '#as-tabs [data-as-tab="initiatives"]', timeoutMs: Math.max(timeoutMs, 120000), settleMs });
      cold.tabIn = first;
      if (first.ms === null) return { ran: true, cold, series: [], notes: [...notes, `the first press into the tab produced no sample (${first.why || "no change"}), so nothing else can be timed on this page`], cadence, census };
      notes.push(`the pane drew ${await page.evaluate(() => document.querySelectorAll("#as-initiatives .init-card").length)} card(s) on the cold press`);

      const series = [];
      const take = async (kind, selector, extra = {}) => {
        const s = await pressAndWait(page, { kind, selector, timeoutMs, settleMs, seedMs, ...extra });
        series.push(s);
        return s;
      };
      // WARM TAB SWITCHES: out, in, out, in. The first press above was the cold one, so the pane is on screen now.
      for (let i = 0; i < presses; i += 1) {
        await take("tab-out", '#as-tabs [data-as-tab="assistant-1"]');
        await take("tab-in", '#as-tabs [data-as-tab="initiatives"]');
      }
      // THE ROW TASK: open the folds, take one cold task press, then alternate press/restore.
      const folds = await openTaskFold(page);
      notes.push(`folds: ${JSON.stringify(folds)}`);
      let taskPick = await page.evaluate(PICK_TASK);
      if (taskPick.own) {
        const targetSel = `#as-initiatives [data-init-task-card="${taskPick.id}"]`;
        cold.task = await pressAndWait(page, { kind: "task", selector: targetSel, own: taskPick.own, id: taskPick.id, timeoutMs: Math.max(timeoutMs, 60000), settleMs });
        if (cold.task && cold.task.ms !== null) {
          for (let i = 0; i < presses; i += 1) {
            // back to the tab (not measured), then the same card again while the folds stay as the page keeps them
            const back = await pressAndWait(page, { kind: "tab-in", selector: '#as-tabs [data-as-tab="initiatives"]', timeoutMs: Math.max(timeoutMs, 60000), settleMs });
            if (back.ms === null) {
              notes.push(`restore ${i + 1} never drew the tab (${back.why || "no change"}), so the task series stops at ${i}`);
              break;
            }
            taskPick = await page.evaluate(PICK_TASK);
            if (!taskPick.own) {
              notes.push(`the task card was not drawn again after restore ${i + 1}, so the task series stops at ${i}`);
              break;
            }
            await take("task", `#as-initiatives [data-init-task-card="${taskPick.id}"]`, { own: taskPick.own, id: taskPick.id });
          }
        } else {
          notes.push(`the cold task press produced no sample (${(cold.task && cold.task.why) || "no change"}), so the task series is empty`);
        }
      } else {
        notes.push(`no task card belongs to a tab this page can open (${taskPick.all} drawn, ${taskPick.mine} on an open tab), so the task series is empty`);
      }
      const after = await page.evaluate(CENSUS);
      return { ran: true, cold, series, notes, cadence, census, after };
    },
    { viewport: VIEWPORT },
  );
}

// ---- the run ----------------------------------------------------------------------------------------------------
async function main() {
  const argv = process.argv.slice(2);
  // The flag's own spelling: `opt("presses")` reads `--presses`. A bare name that is not a flag in argv would fall back to
  // the default silently, and a run that quietly takes the defaults is the one nobody can reproduce.
  const opt = (name, dflt = null) => {
    const key = name.startsWith("--") ? name : `--${name}`;
    if (!argv.includes(key)) return dflt;
    const v = argv[argv.indexOf(key) + 1];
    return v === undefined || v.startsWith("--") ? true : v;
  };
  const flag = (name) => argv.includes(name.startsWith("--") ? name : `--${name}`);
  const PRESSES = Math.max(1, Number(opt("presses", 12)) || 12);
  const TIMEOUT = Math.max(1000, Number(opt("timeout", 20000)) || 20000);
  const SETTLE = Math.max(0, Number(opt("settle", 300)) || 0);
  const SEED = Math.max(0, Number(opt("seed-slow", 0)) || 0);
  const BUDGET = Math.max(1, Number(opt("budget-ms", BUDGET_MS)) || BUDGET_MS);
  const MIN = Math.max(1, Number(opt("min-samples", MIN_SAMPLES)) || MIN_SAMPLES);
  const GATE = flag("gate");
  const ONLY = String(opt("only", "all"));
  const GOTO = Math.max(30000, Number(opt("goto-ms", 240000)) || 240000);
  const BASE = panelUrl(opt("base", ""));
  const JSON_OUT = opt("json", "");
  const SERIES = opt("series", "");
  const LABEL = String(opt("label", ""));
  const LOGS = argv.reduce((acc, a, i) => {
    if (a === "--log") {
      const v = argv[i + 1];
      if (v && !v.startsWith("--")) acc.push(v);
    }
    return acc;
  }, []);
  if (!LOGS.length) LOGS.push(...recentLogs(path.dirname(LOG_DEFAULT)));
  const scanWindowArg = String(opt("scan-window", "") || "");
  if (!["all", "press", "scan"].includes(ONLY)) {
    console.error(`--only takes all, press or scan; ${ONLY} is none of them`);
    process.exit(2);
  }
  const version = (() => {
    try {
      return JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
    } catch {
      return "unknown";
    }
  })();
  const commit = (() => {
    try {
      return execFileSync("git", ["-C", ROOT.replace(/\\/g, "/"), "rev-parse", "HEAD"], { encoding: "utf8", windowsHide: true, timeout: 20000 }).trim();
    } catch {
      return "";
    }
  })();
  const stamp = new Date().toISOString();
  const say = (line = "") => console.log(line);

  say(`measure-click-paint - ${stamp}`);
  say(`  source ${version} (${commit.slice(0, 8) || "no git"}) | panel ${BASE}`);
  const panel = await panelFacts(BASE);
  if (!panel.ok) {
    say(`  the panel did not answer: ${panel.error}`);
    if (ONLY !== "scan") {
      console.error("refused: no panel to press");
      process.exit(2);
    }
  } else {
    say(`  panel serves ${panel.version} pid ${panel.pid} up ${Math.round((panel.uptimeSeconds || 0) / 60)} min (booted ${panel.startedAt}) | loop max 1m ${panel.loopLag?.maxMs1m} ms, 10m ${panel.loopLag?.maxMs10m} ms | holds ${panel.holds?.count} (unnamed ${panel.holds?.unnamed}) | runs ${panel.runs ? `${panel.runs.total} (${panel.runs.live} live)` : "not read"}`);
  }

  const hostBefore = await hostState();
  say(`  host ${hostBefore.cpus} cpu(s), busy ${hostBefore.busyPct}% over ${hostBefore.sampledMs} ms, ${hostBefore.freeGB} GB free`);

  // ---- the press arm ------------------------------------------------------------------------------------------
  let arm = { ran: false, why: "not asked for" };
  if (ONLY !== "scan") {
    say(`\n1. CLICK-TO-PAINT on the Initiatives tab's own presses (${PRESSES} per kind after the cold one, 1440x900)`);
    if (SEED > 0) say(`  SEEDED RUN: the page blocks its own thread for ${SEED} ms inside each press, so this run is the gate's failing case`);
    try {
      arm = await pressArm({ base: BASE, presses: PRESSES, timeoutMs: TIMEOUT, settleMs: SETTLE, seedMs: SEED, gotoMs: GOTO });
    } catch (err) {
      arm = { ran: false, why: `the browser arm failed: ${String((err && err.message) || err).split("\n")[0]}` };
    }
  }

  let warm = [];
  let skipped = [];
  let summary = { all: summarize([]) };
  if (arm.ran) {
    const samples = Array.isArray(arm.series) ? arm.series : [];
    warm = samples.filter((s) => typeof s.ms === "number");
    skipped = samples.filter((s) => typeof s.ms !== "number");
    const byKind = (kind) => summarize(samples.filter((s) => s.kind === kind).map((s) => s.ms));
    summary = { all: summarize(warm.map((s) => s.ms)), tabIn: byKind("tab-in"), tabOut: byKind("tab-out"), task: byKind("task"), cold: { tabIn: arm.cold?.tabIn?.ms ?? null, task: arm.cold?.task?.ms ?? null }, cadence: summarize(arm.cadence?.gaps), census: arm.after || arm.census };
    say(`  the floor: ${summary.cadence.n} frame(s) with nothing happening, p50 ${summary.cadence.p50} ms, p95 ${summary.cadence.p95} ms`);
    say(`  cold (excluded from the warm series): tab-in ${arm.cold?.tabIn?.ms ?? "no sample"} ms, task ${arm.cold?.task?.ms ?? "no sample"} ms`);
    say("  kind      n    p50    p95    min    max");
    for (const kind of ["tabIn", "tabOut", "task", "all"]) {
      const s = summary[kind];
      say(`  ${kind.padEnd(8)} ${String(s.n).padStart(2)} ${String(s.p50 ?? "-").padStart(6)} ${String(s.p95 ?? "-").padStart(6)} ${String(s.min ?? "-").padStart(6)} ${String(s.max ?? "-").padStart(6)}`);
    }
    for (const kind of ["tab-in", "tab-out", "task"]) {
      const list = samples.filter((s) => s.kind === kind).map((s) => (typeof s.ms === "number" ? s.ms : "miss"));
      if (list.length) say(`  series ${kind.padEnd(7)} ${list.join(", ")}`);
    }
    if (skipped.length) say(`  ${skipped.length} press(es) produced no sample: ${skipped.map((s) => `${s.kind} (${s.why || s.timedOut ? (s.why || "timed out") : "no change"})`).join("; ")}`);
    for (const note of arm.notes || []) say(`  note: ${note}`);
  } else if (ONLY !== "scan") {
    say(`  ${arm.why}`);
  }

  // ---- the bundle-scan count ----------------------------------------------------------------------------------
  let scan = { windows: [], files: [] };
  if (ONLY !== "press") {
    say(`\n2. ROW 1758'S AFTER-COUNT: the panel's own bundle-scan deadline misses`);
    const now = new Date();
    const nowMs = now.getTime();
    const hourStart = new Date(now);
    hourStart.setUTCMinutes(0, 0, 0);
    const hourMs = hourStart.getTime();
    const windows = [];
    // THE WINDOWS ARE ANCHORED TO THE SERVING PROCESS WHEN IT ANSWERED. The before figure was an hour and its first 42
    // minutes, and the log rotates on the hour, so "this hour" after a restart is a different question; the comparable one
    // is the same length of life the before figure covered. A window whose end has not arrived says "so far".
    if (scanWindowArg) {
      const m = /^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(scanWindowArg);
      if (!m) {
        console.error(`--scan-window takes HH:MM-HH:MM; ${scanWindowArg} is not one`);
        process.exit(2);
      }
      const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      const from = base + (Number(m[1]) * 3600 + Number(m[2]) * 60) * 1000;
      const to = base + (Number(m[3]) * 3600 + Number(m[4]) * 60) * 1000;
      windows.push({ id: "given", label: `the window ${scanWindowArg}Z, given on the command line`, from, to });
    } else if (panel.ok && panel.startedAt) {
      const bootMs = Date.parse(panel.startedAt);
      const bootClock = clockLabel(secondsOf(new Date(bootMs)));
      const first42 = 42 * 60 * 1000;
      const firstEnd = Math.min(nowMs, bootMs + first42);
      windows.push({
        id: "first42",
        label:
          nowMs < bootMs + first42
            ? `the first ${Math.round((nowMs - bootMs) / 60000)} minutes of the serving process's life (from ${bootClock}Z so far, comparable to the before 42)`
            : `the first 42 minutes of the serving process's life (from ${bootClock}Z)`,
        from: bootMs,
        to: firstEnd,
      });
      windows.push({ id: "life", label: `the serving process's whole life (from ${bootClock}Z)`, from: bootMs, to: nowMs });
      windows.push({ id: "hour", label: `the ${String(hourStart.getUTCHours()).padStart(2, "0")}:00Z hour so far`, from: hourMs, to: nowMs });
    } else {
      const hh = String(hourStart.getUTCHours()).padStart(2, "0");
      windows.push({ id: "hour", label: `the ${hh}:00Z hour so far`, from: hourMs, to: nowMs });
      windows.push({ id: "first42", label: `the first 42 minutes of the ${hh}:00Z hour`, from: hourMs, to: hourMs + 42 * 60 * 1000 });
    }
    // THE FILES: what the caller named, or the live log plus the rotations opened in the last three hours. Every line is
    // turned into an instant from the day its file belongs to, which is the only way two files' HH:MM:SS can be compared.
    const missesAll = [];
    const waitsAll = [];
    const coverage = [];
    for (const file of LOGS) {
      if (!existsSync(file)) {
        say(`  ${file}: no file, so no count`);
        scan.files.push({ file, missing: true });
        continue;
      }
      const text = readFileSync(file, "utf8");
      const lines = text.split(/\r?\n/).filter(Boolean);
      // A rotation cuts mid-line, so the first (and sometimes last) line is a fragment with no stamp: the file's span is
      // the first and last line that DO carry one, not line one and line n.
      const stamped = (line) => parseStamp((line || "").slice(0, 8));
      const firstAt = lines.reduce((acc, l) => (acc === null ? stamped(l) : acc), null);
      const lastAt = lines.reduce((acc, l) => (stamped(l) === null ? acc : stamped(l)), null);
      const dayStart = logDayStart(file, { firstAt, nowMs });
      const misses = readScanMisses(text, SCAN_MESSAGE, dayStart);
      const waits = readScanMisses(text, SCAN_WAIT_MESSAGE, dayStart);
      const fileFacts = {
        file: path.basename(file),
        bytes: text.length,
        lines: lines.length,
        firstAt: firstAt === null ? null : clockLabel(firstAt),
        lastAt: lastAt === null ? null : clockLabel(lastAt),
        day: new Date(dayStart).toISOString().slice(0, 10),
        misses: misses.length,
        waits: waits.length,
      };
      scan.files.push(fileFacts);
      if (firstAt !== null && lastAt !== null) coverage.push({ file: fileFacts.file, from: dayStart + firstAt * 1000, to: dayStart + lastAt * 1000 });
      missesAll.push(...misses);
      waitsAll.push(...waits);
      say(`  ${fileFacts.file}: ${fileFacts.lines} line(s), ${fileFacts.day} ${fileFacts.firstAt} to ${fileFacts.lastAt}, ${misses.length} "did not answer" line(s) and ${waits.length} "was due ... waiting" line(s) in the file`);
    }
    for (const w of windows) {
      const counted = countWindow(missesAll, w.from, w.to);
      const countedWait = countWindow(waitsAll, w.from, w.to);
      // A window is covered when some read file spans its start: a zero from a file that opens after the window would be an
      // invented zero, and the sentence says so instead of printing it.
      const covered = coverage.some((c) => c.from <= w.from + 60000 && c.to >= w.from);
      const rec = { ...w, count: counted.count, at: counted.at, waitCount: countedWait.count, waitAt: countedWait.at, minutes: counted.minutes, covered, files: coverage.map((c) => c.file) };
      scan.windows.push(rec);
      const stampList = (list) => (list.length > 10 ? `${list.slice(0, 10).join(", ")} and ${list.length - 10} more` : list.join(", "));
      say(
        `  ${w.label}: ${covered ? "" : "NOT COVERED (no log read spans its start) - "}${counted.count} "did not answer" line(s) in ${counted.minutes} min${counted.at.length ? ` at ${stampList(counted.at)}` : ""}` +
          ` | ${countedWait.count} wait line(s)${countedWait.at.length ? ` at ${stampList(countedWait.at)}` : ""}`,
      );
    }
    // THE BOOT SPLIT: a line stamped before the serving process started belongs to its predecessor, and saying so is the
    // difference between "the fix holds" and "the old build's last minutes are in the same file".
    if (panel.ok && panel.startedAt) {
      const bootMs = Date.parse(panel.startedAt);
      const after = missesAll.filter((m) => m.atMs >= bootMs);
      const before = missesAll.filter((m) => m.atMs < bootMs);
      const waitsAfter = waitsAll.filter((m) => m.atMs >= bootMs);
      scan.bootSplit = {
        bootedAt: panel.startedAt,
        bootedClock: clockLabel(secondsOf(new Date(bootMs))),
        afterBoot: after.length,
        afterBootAt: after.map((m) => m.clock),
        beforeBoot: before.length,
        waitsAfterBoot: waitsAfter.length,
        waitsAfterBootAt: waitsAfter.map((m) => m.clock),
      };
      say(
        `  the serving process booted ${panel.startedAt} (${scan.bootSplit.bootedClock}): ${after.length} "did not answer" line(s) after that instant${after.length ? ` at ${after.map((m) => m.clock).join(", ")}` : ""}` +
          ` | ${waitsAfter.length} wait line(s)${waitsAfter.length ? ` at ${waitsAfter.map((m) => m.clock).join(", ")}` : ""}; ${before.length} line(s) before it belong to its predecessor`,
      );
    }
    const hostAfterScan = await hostState(800);
    scan.hostAtRead = hostAfterScan;
    say(`  host at this read: busy ${hostAfterScan.busyPct}%, ${hostAfterScan.freeGB} GB free`);
  }

  // ---- the verdict --------------------------------------------------------------------------------------------
  const warmAttempted = arm.ran ? (arm.series || []).length : 0;
  const missed = arm.ran ? skipped.length : 0;
  const coldFailed = arm.ran && arm.cold && arm.cold.tabIn && arm.cold.tabIn.ms === null ? `the pane never drew on the cold press (${arm.cold.tabIn.why || "no change"}), so no press on it could be timed` : "";
  const refusedWhy = (!arm.ran && ONLY !== "scan" ? arm.why : "") || coldFailed || (GATE && ONLY === "scan" ? "the gate needs the press arm, and --only scan measures the log only" : "");
  const judged = GATE || ONLY !== "scan";
  const verdict = judged ? gateAnswer({ warm: warm.map((s) => s.ms), budgetMs: BUDGET, minSamples: MIN, attempted: warmAttempted, missed, refusedWhy }) : { code: 0, met: null, why: "not judged (--only scan)", p95: null, n: 0 };
  const hostAfter = await hostState(800);
  if (ONLY !== "scan") {
    say(`\n3. THE VERDICT (warm presses only, nearest-rank p95, ${BUDGET} ms budget)`);
    const word = verdict.code === 0 ? "MET" : verdict.code === 1 ? "NOT MET" : "REFUSED";
    say(`  ${verdict.met === null ? verdict.why : `${word} (exit ${verdict.code}): ${verdict.why}`}`);
    say(`  host when the verdict was written: busy ${hostAfter.busyPct}%, ${hostAfter.freeGB} GB free, panel runs ${panel.runs ? `${panel.runs.total} (${panel.runs.live} live)` : "not read"}${SEED > 0 ? ` | SEEDED ${SEED} ms` : ""}`);
    say(`  the diagnostics column (never the verdict): loop max 10m ${panel.loopLag?.maxMs10m} ms, holds ${panel.holds?.count} with ${panel.holds?.unnamed} unnamed`);
  }

  const payload = {
    at: stamp,
    tool: "tools/measure-click-paint.mjs",
    sourceVersion: version,
    commit,
    base: BASE,
    options: { presses: PRESSES, timeoutMs: TIMEOUT, settleMs: SETTLE, seedSlowMs: SEED, budgetMs: BUDGET, minSamples: MIN, only: ONLY },
    viewport: `${VIEWPORT.width}x${VIEWPORT.height}`,
    host: { before: hostBefore, after: hostAfter, label: LABEL || (hostBefore.busyPct !== null && hostBefore.busyPct >= SHARED_CPU_PCT ? "shared" : "quiet") },
    panel,
    arm: { ran: arm.ran, why: arm.ran ? null : arm.why, notes: arm.notes || [], census: arm.ran ? arm.after || arm.census : null },
    cadence: summary.cadence || null,
    cold: summary.cold || null,
    series: arm.ran ? arm.series || [] : [],
    summary,
    scan,
    verdict,
  };

  if (JSON_OUT) {
    mkdirSync(path.dirname(path.resolve(String(JSON_OUT))), { recursive: true });
    writeFileSync(path.resolve(String(JSON_OUT)), `${JSON.stringify(payload, null, 1)}\n`, "utf8");
    say(`\n  wrote ${path.resolve(String(JSON_OUT))}`);
  }

  // ---- the series ---------------------------------------------------------------------------------------------
  if (SERIES) {
    const host = payload.host.label;
    const note = `${payload.tool} on the panel at ${panel.version ?? "?"} (${panel.runs ? `${panel.runs.total} run(s), ${panel.runs.live} live` : "runs not read"}), ${summary.census?.initiatives ?? "?"} initiatives, ${summary.census?.initCards ?? "?"} card(s) drawn, ${PRESSES} press(es) per kind after the cold one`;
    const writes = [];
    const push = (metric, value, unit, samples, samplesWhy = null, extra = {}) => {
      const fields = { at: stamp, commit: commit || "", version, metric, value, unit, samples, host, tool: `node tools/measure-click-paint.mjs --presses ${PRESSES}${SEED > 0 ? ` --seed-slow ${SEED}` : ""}${LABEL ? ` --label ${LABEL}` : ""}`, note: extra.note || note };
      if (samples === null && samplesWhy) fields.samplesWhy = samplesWhy;
      if (extra.note) fields.note = extra.note;
      const res = appendMeasurement(SERIES, fields);
      writes.push({ metric, ok: res.ok, problems: res.problems });
    };
    if (commit) {
      if (summary.all.n > 0) {
        push("clickpaint.initiatives.p95", summary.all.p95, "ms", summary.all.n);
        push("clickpaint.initiatives.p50", summary.all.p50, "ms", summary.all.n);
      }
      if (summary.tabIn?.n > 0) push("clickpaint.initiatives.tab.p95", summary.tabIn.p95, "ms", summary.tabIn.n);
      if (summary.task?.n > 0) push("clickpaint.initiatives.task.p95", summary.task.p95, "ms", summary.task.n);
      if (summary.cadence?.n > 0) push("clickpaint.frame.cadence.p50", summary.cadence.p50, "ms", summary.cadence.n, null, { note: `${summary.cadence.n} frame(s) with nothing happening, same page and same run: the floor under every press here` });
      for (const w of scan.windows || []) {
        if (w.count === null || !w.covered) continue;
        push("panel.bundle-scan.miss.count", w.count, "count", null, `a count over ${w.minutes} minutes of the panel's own log (${w.file}), not a sample set`, {
          note: `${w.label}: ${w.count} "did not answer" line(s) and ${w.waitCount} wait line(s) at host busy ${scan.hostAtRead?.busyPct ?? "?"} percent on the panel at ${panel.version ?? "?"} (pid ${panel.pid ?? "?"}); the row's before figures were 39 in the 07:00Z hour and 6 in the first 42 minutes of 08:00Z`,
        });
        push("panel.bundle-scan.wait.count", w.waitCount, "count", null, `a count over ${w.minutes} minutes of the panel's own log (${w.file}), not a sample set`, {
          note: `${w.label}: the 3.88.0 wait line, the same hold seen by the fixed code, counted beside the miss count`,
        });
      }
    }
    const bad = writes.filter((w) => !w.ok);
    if (!commit) say("  series not written: this tree has no commit to name, and a metric line without a commit cannot be reproduced");
    else if (bad.length) say(`  series refused ${bad.length} line(s): ${bad.map((b) => `${b.metric} ${b.problems.join("; ")}`).join(" | ")}`);
    else say(`  series: ${writes.length} line(s) appended to ${path.resolve(SERIES)}`);
  }

  if (GATE) {
    say(`\nGATE: ${verdict.code === 0 ? "met" : verdict.code === 1 ? "not met" : "refused"} - ${verdict.why}`);
    process.exit(verdict.code);
  }
  process.exit(0);
}

const invoked = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invoked === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`measure-click-paint failed: ${String((err && err.stack) || err).split("\n").slice(0, 4).join(" ")}`);
    process.exit(2);
  });
}
