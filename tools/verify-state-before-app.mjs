#!/usr/bin/env node
// THE READERS THE SHELL LOADS AROUND public/app.js: A REAL PANEL, A REAL BROWSER, ONE REAL RESTART.
//
//   npm run verify:state-before-app          the same run as `node tools/verify-state-before-app.mjs`
//
// HARNESS: LIVE GATE - it tracks main, and `npm run verify:state-before-app` is how the repo runs it by name, from an
// entry beside the other page gates in package.json. test/harness.test.js names this file, so a dropped script or a
// dropped header fails that suite instead of leaving a gate nobody runs.
//
// IT WAS A MEASUREMENT FOR A DAY. It landed (row 1718) declaring LIVE GATE with no npm script, and the contract test
// refused that - correctly: a gate the landing set cannot run is a rumour. Row 1739 wired the entry and took the
// reading this header reports: 19 checks, exit 0, on the tree it landed from.
//
// WHAT IT PROVES. public/index.html loads public/board/bugs.js (line 1644) and public/turns.js (line 2071) BEFORE
// public/app.js (line 2409), which is the file that declares the page's shared `state`, and public/assistant.js (line
// 2465) AFTER it. client.log recorded `Uncaught ReferenceError: state is not defined` out of the first two across five
// restarts (bugs.js:44, turns.js:864) and out of the third on a page whose /app.js was refused (assistant.js:342,
// 2026-12-31T01:01:58.119Z), so this walks the page itself and reads the console the reader reads:
//
//   1. THE ORDINARY PAGE. The panel's own page, loaded with app.js: no console error, no uncaught error, both early
//      readers answer the page's own state - `bugStateHome() === state` and `turnState() === state` - and the float's
//      own load wrote its six fields onto that same object.
//   2. THE PAGE WITHOUT app.js. A real load with /app.js refused (what a page served while the panel is coming back
//      up meets, and the shape every recorded throw happened on), then the presses the log named: a bug note typed
//      into a box, the wheel that stands the turn's pin down, and bugState() itself. The claim is an EMPTY console
//      and readers that answer, not a shorter throw - and the float, which is loaded by the same page with no app.js
//      at all, got to its own tail and published the one function app.js calls.
//   3. ONE REAL RESTART. The panel is stopped through its own door, booted again on the same port and the same store,
//      and the page is reloaded into it: the console and the panel's own client.log are read across the restart's
//      two timestamps and must carry no error from either reader.
//
// THE BEFORE-PICTURE IS NOT RUN HERE. The same page with the same refusal, served by origin/main's readers, printed
// `ReferenceError: state is not defined` on all three presses; that measurement is frozen in
// docs/reports/state-before-app-2026-12-31.html rather than re-taken, because a gate that needs the base bytes stops
// working the day the base moves. The float's own before-picture is frozen the same way, in
// docs/reports/assistant-state-before-app-2026-12-31.html.
//
// BROWSER HALF. This harness IS a browser: it prints BROWSER-HALF-NOT-RUN and exits 2 when Playwright is absent,
// rather than passing a page that was never opened.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadPlaywright, withBrowser } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN  the page was never opened, so nothing about its console was proved.");
  console.log("  re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/verify-state-before-app.mjs");
  process.exit(2);
}

let checks = 0;
let failures = 0;
const check = (ok, label, detail = "") => {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  [${detail}]` : ""}`);
};

// A sandbox panel keeps its own store, its own logs and its own port, so nothing here touches the reader's board.
const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-state-before-app-"));
await mkdir(path.join(dir, "logs"), { recursive: true });
const logsDir = path.join(dir, "logs");
const clientLog = path.join(logsDir, "client.log");
const config = {
  logsDir,
  assistant: { enabled: false },
  apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
  refreshSeconds: 3600,
  worktreeSeconds: 3600,
  midSeconds: 3600,
  dormantSeconds: 3600,
  slowSeconds: 3600,
  fetchSeconds: -1,
};

const clientLines = async () => {
  try {
    const text = await readFile(clientLog, "utf8");
    return text.split(/\r?\n/).filter(Boolean);
  } catch {
    return [];
  }
};
const settle = (ms = 700) => new Promise((r) => setTimeout(r, ms));
// The reader's console: every console error and every uncaught error, in the page's own words.
function watching(page) {
  const seen = [];
  page.on("console", (m) => {
    if (m.type() === "error") seen.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => seen.push(`uncaught: ${e.name}: ${e.message}`));
  return seen;
}
// THREE KINDS OF LINE, and only one of them is this harness's subject.
//   refused  the browser's own "Failed to load resource: 404" for the /app.js this file REFUSED on purpose;
//   mine     an error out of board/bugs.js, turns.js, assistant.js or the float's own cut assistant/watches.js,
//            which is what this harness owns;
//   other    any other page script still reading `state` bare with app.js absent. The float used to be one of these -
//            assistant.js:342, `state.assistant = state.assistant || null` at its own load, named and printed rather
//            than asserted because a gate this row owned must not go red for a file another row held. That file is
//            this harness's now: it reads the page's state through assistantStateHome(), so its lines are `mine` and
//            the claim is zero, not "someone else's".
const READERS = /(board\/bugs\.js|turns\.js|assistant\.js|watches\.js)/;
function classify(lines) {
  const refused = [];
  const mine = [];
  const other = [];
  for (const line of lines) {
    if (/Failed to load resource/.test(line)) refused.push(line);
    else if (READERS.test(line)) mine.push(line);
    else other.push(line);
  }
  return { refused, mine, other };
}
const stateErrors = (lines) => lines.filter((line) => /state is not defined/.test(line));

let panel = await startPanel({ dir, keep: true, config });
let second = null;
try {
  await withBrowser(async ({ page }) => {
    // ---- 1. the ordinary page -----------------------------------------------------------------------------------
    const ordinary = watching(page);
    await page.goto(`${panel.base}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForFunction(() => document.querySelectorAll("script").length > 100, null, { timeout: 20_000 });
    await settle(1200);
    check(ordinary.length === 0, "the ordinary page loads with an empty console", ordinary.join(" | "));
    const identity = await page.evaluate(() => ({
      has: typeof state === "object",
      bugs: typeof bugStateHome === "function" && bugStateHome() === state,
      turns: typeof turnState === "function" && turnState() === state,
    }));
    check(identity.has, "app.js declared the page's state");
    check(identity.bugs, "board/bugs.js reads THAT object, not a copy");
    check(identity.turns, "turns.js reads THAT object, not a copy");
    // The float is loaded AFTER app.js, so its load cannot fail on load order - but it wrote the same six fields onto
    // the same object, and on a page whose app.js never arrives those six lines are exactly what used to throw.
    const floatOn = await page.evaluate(() => ({
      published: typeof window.applyAssistant === "function",
      thread: typeof state === "object" ? state.assistantThread : null,
      open: typeof state === "object" ? typeof state.assistantOpen : "no state",
      view: typeof state === "object" && state.assistantView ? state.assistantView.assistant : null,
    }));
    check(floatOn.published, "public/assistant.js published applyAssistant for app.js to call");
    check(floatOn.thread === "panel-assistant", "and its own load wrote assistantThread onto the page's state", String(floatOn.thread));
    check(floatOn.open === "boolean", "and created assistantOpen, which app.js's literal does not carry", String(floatOn.open));
    check(floatOn.view === "assistant-1", "and created assistantView the same way", String(floatOn.view));

    // ---- 2. the page without app.js ------------------------------------------------------------------------------
    // /app.js refused, the way a page fetched while the panel is coming back up meets it. Everything else loads.
    await page.route(/\/app\.js(\?|$)/, (route) => route.fulfill({ status: 404, contentType: "text/plain", body: "not found" }));
    const without = watching(page);
    await page.goto(`${panel.base}/?no-app=1`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await settle(900);
    check((await page.evaluate(() => typeof state)) === "undefined", "app.js really did not run on this page");
    // The float, on a page where the binding it used to write to at load never exists. It gets to its own tail and
    // leaves the rail shut, which is what its cold assistantOpen false draws - and no line out of it is in the console.
    const floatWithout = await page.evaluate(() => ({
      published: typeof window.applyAssistant === "function",
      toggle: typeof window.__assistantToggle === "function",
      frame: typeof window.__assistantFrame === "function",
      rail: Boolean(document.getElementById("assistant")),
      hidden: document.getElementById("assistant")?.hidden ?? null,
    }));
    check(floatWithout.published && floatWithout.toggle && floatWithout.frame, "public/assistant.js reached its own tail with no app.js and published its entry points");
    check(floatWithout.rail && floatWithout.hidden === true, "and left the rail shut on the hold's own assistantOpen false", `rail ${floatWithout.rail} hidden ${floatWithout.hidden}`);
    const readers = await page.evaluate(() => {
      const out = {};
      try {
        const cache = bugState();
        out.cache = Boolean(cache && cache.noteDrafts && cache.openEntries);
      } catch (e) {
        out.cache = `${e.name}: ${e.message}`;
      }
      try {
        out.entry = bugEntryHtml("demo-repo", {
          id: 1,
          project: "demo-repo",
          title: "a bug drawn on a page with no app.js",
          severity: "bug",
          status: "open",
          links: [],
          notes: [],
          found_by: {},
          found_at: {},
        }).length;
      } catch (e) {
        out.entry = `${e.name}: ${e.message}`;
      }
      try {
        out.pin = armTurnView("th-1", "turn-9").turnId;
      } catch (e) {
        out.pin = `${e.name}: ${e.message}`;
      }
      return out;
    });
    check(readers.cache === true, "bugState() answers a cache with no app.js", String(readers.cache));
    check(typeof readers.entry === "number" && readers.entry > 500, "and the entry's card draws", `${readers.entry} chars`);
    check(readers.pin === "turn-9", "the turn view's latch arms with no app.js", String(readers.pin));
    // The reader's own gesture on the console: the wheel turns.js listens for at load (the recorded turns.js:864).
    await page.mouse.move(320, 260);
    await page.mouse.wheel(0, 240);
    await page.mouse.move(340, 300);
    await page.keyboard.press("Escape");
    await settle(700);
    const seenWithout = classify(without);
    console.log(`CONSOLE  refused /app.js: ${seenWithout.refused.length} line(s); this row's readers: ${seenWithout.mine.length}; other scripts: ${seenWithout.other.length}`);
    check(seenWithout.mine.length === 0, "no console or uncaught error out of board/bugs.js, turns.js or the float on the page without app.js", seenWithout.mine.join(" | "));
    if (seenWithout.other.length) console.log(`OTHER  still reads \`state\` bare on a page with no app.js (not this harness's files): ${seenWithout.other.join(" | ")}`);
    const refusedLog = stateErrors(await clientLines());
    const mineLog = refusedLog.filter((line) => READERS.test(line));
    const otherLog = refusedLog.filter((line) => !READERS.test(line));
    check(mineLog.length === 0, "and the panel's client.log carries no `state is not defined` from any of them", mineLog.join(" | "));
    if (otherLog.length) console.log(`OTHER  client.log: ${otherLog.join(" | ")}`);
    await page.unroute(/\/app\.js(\?|$)/);

    // ---- 3. one real restart -------------------------------------------------------------------------------------
    const before = await clientLines();
    const stopped = await panel.stop();
    const at = new Date().toISOString();
    console.log(`RESTART  stopped pid ${stopped.pid} port ${stopped.port} at ${at} (${stopped.how})`);
    second = await startPanel({ dir, keep: true, port: panel.port, reuseConfig: true, config });
    const back = new Date().toISOString();
    console.log(`RESTART  booted pid ${second.pid} port ${second.port}, /api/health answered at ${back}`);
    const restarted = watching(page);
    await page.goto(`${second.base}/?after-restart=1`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForFunction(() => document.querySelectorAll("script").length > 100, null, { timeout: 20_000 });
    await settle(1500);
    check(restarted.length === 0, "the reload after the restart has an empty console", restarted.join(" | "));
    const after = (await clientLines()).slice(before.length);
    const afterLines = stateErrors(after);
    check(afterLines.length === 0, "and client.log, read after the restart, carries no `state is not defined`", afterLines.join(" | "));
    console.log(`CLIENT.LOG  ${before.length} line(s) before ${at}, ${after.length} line(s) after ${back}`);
    for (const line of after.slice(-6)) console.log(`CLIENT.LOG  ${line}`);
    const readersAfter = await page.evaluate(() => ({ bugs: bugStateHome() === state, turns: turnState() === state }));
    check(readersAfter.bugs && readersAfter.turns, "and both readers still answer the page's own state after the restart");
  });
} finally {
  if (second) await second.stop();
  else await panel.stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

console.log(failures ? `FAILED ${failures} of ${checks} check(s)` : `PASSED ${checks} check(s)`);
process.exit(failures ? 1 : 0);