#!/usr/bin/env node
// THE WAVE'S PRESS SENTENCE, PROVED IN A BROWSER (row 1001).
//
//   node tools/verify-wave-open-press.mjs [--home <dir>] [--shots <dir>]
//
// WHAT THIS GATE IS FOR. The reader reported that "W1 done, W2 ready - press to open" was a `span` on the fold's
// information line: it promised a press, it had no listener, and (since the head and the information line became one
// fold press) pressing it folded the card instead. The fix is a real `button` whose press opens the wave by starting
// its first queued card, and the three claims that need a browser are proved here:
//
//   1. THE PRESS STARTS THE CARD AND DOES NOT FOLD. A mouse press on the sentence posts /api/waves/open with the
//      wave's id, the stub start is called once with the first queued card, the card's row is still open at that
//      moment, and the repaint the notice causes is the server's own read: the member reads running and the wave
//      reads running on the redrawn lane.
//   2. THE HEAD STILL FOLDS. A press on the same wave's head folds it, starts nothing, and a second press unfolds it.
//   3. ENTER AND SPACE WORK. With the sentence focused, Enter starts the card and folds nothing; after a reset,
//      Space does the same. The control is a real button, so the browser's own key-to-click is what runs.
//   4. THE SENTENCE STAYS HONEST WHEN THE WAVE CANNOT OPEN. A wave with no members draws the sentence as text, with
//      no `data-wave-start`, so no control claims a press that would start nothing.
//
// THE BOARD IS NEVER TOUCHED. This gate composes the REAL route (routes/waves.js over the REAL wave store and lane
// fold) with a STUB startSpawn and a sandbox home; the page is served from this repo's own public/ files. It never
// reads or writes the reader's ~/.wag, never boots server.js against it, and never opens 127.0.0.1:7331 - a press
// there would start a real row.
//
// Exit codes: 0 every check held; 1 one failed; 2 the run could not measure what it claims (no Playwright, no page).
import { createServer } from "node:http";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { OPEN_WAVE_PAGE } from "./wave-open-press-page.mjs";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";
import { readBody, sendJson } from "../lib/http/respond.js";
import { authorised } from "../lib/http/transport.js";
import { Waves } from "../lib/waves.js";
import { createWavesRoutes } from "../routes/waves.js";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 240_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing - see the last line printed above.\n`);
  } catch {
    /* nothing left to do */
  }
  process.exit(1);
}, WATCHDOG_MS);

let checks = 0;
let failures = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};

const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const HOME = path.resolve(opt("--home", path.join(os.tmpdir(), "wag", "wave-open-press")));
const SHOTS = path.resolve(opt("--shots", path.join(HOME, "shots")));
rmSync(HOME, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });

const INIT_OPEN = "init_open";
const INIT_SHUT = "init_shut";
const OPEN_WAVE = "wave-open-2";
const SHUT_WAVE = "wave-shut-2";
const TREE = (name) => path.join(HOME, "repos", "proj", ".worktrees", name).replace(/\\/g, "/");

// ---- the sandbox: a real wave store, a stub queue, a stub start -------------------------------------------------------
const wavesFile = path.join(HOME, "state", "waves.json");
mkdirSync(path.dirname(wavesFile), { recursive: true });
const record = (id, initiativeId, position, title) => ({ id, initiativeId, position, title, entryGate: null, exitGate: null, template: null, auto: false });
writeFileSync(
  wavesFile,
  `${JSON.stringify(
    {
      version: 1,
      byInitiative: {
        [INIT_OPEN]: [record("wave-open-1", INIT_OPEN, 1, "Prove the callback through the VIP"), record("wave-open-2", INIT_OPEN, 2, "Flip the login behind the toggle")],
        [INIT_SHUT]: [record("wave-shut-1", INIT_SHUT, 1, "Retire the fallback"), record("wave-shut-2", INIT_SHUT, 2, "Nothing is filed here yet")],
      },
    },
    null,
    2,
  )}\n`,
  "utf8",
);
const waves = new Waves({ file: wavesFile, log: () => {} });

const SEED = [
  { id: 1, title: "the first wave's card", state: "done", waveId: "wave-open-1", project: "proj", worktree: TREE("w1"), attempts: 0 },
  { id: 2, title: "the first queued card of wave two", state: "queued", waveId: OPEN_WAVE, project: "proj", worktree: TREE("w2"), attempts: 0 },
  { id: 3, title: "the second queued card of wave two", state: "queued", waveId: OPEN_WAVE, project: "proj", worktree: TREE("w3"), attempts: 0 },
  { id: 90, title: "the closed card under the shut wave", state: "done", waveId: "wave-shut-1", project: "proj", worktree: TREE("w90"), attempts: 0 },
].map((task) => ({ ...task }));
let queue = SEED.map((task) => ({ ...task }));
let calls = [];
let journals = [];

const assistant = {
  assistants: [{ id: "assistant-1", name: "Assistant #1" }],
  queueView: () => ({ tasks: queue }),
  roleLabelOf: () => "A1",
  jobLabelOf: () => null,
  jobs: { list: () => [] },
  journalAdd: (kind, thread, text) => journals.push({ kind, thread, text }),
  async startSpawn(spec, options = {}) {
    calls.push({ spec, options });
    const target = queue.find((t) => Number(t.id) === Number(spec.taskId));
    // THE LINK THE REAL CUT WRITES (lib/assistant.js `linkSpawnTask`): the row is running from this moment, which is
    // why the next lane read folds the wave `running`. No third-party process is started by this stub.
    if (target) {
      target.state = "running";
      target.thread = `thread-${target.id}`;
      target.runId = `run-${target.id}`;
    }
    return { id: `job-stub-${spec.taskId}`, thread: `thread-${spec.taskId}`, status: "running" };
  },
};

const routes = createWavesRoutes({
  waves,
  assistant,
  store: null,
  sendJson,
  templateExists: () => null,
  waveEvidence: null,
  initiatives: {
    initiativeById: (id) =>
      id === INIT_OPEN ? { id: INIT_OPEN, title: "The open one" } : id === INIT_SHUT ? { id: INIT_SHUT, title: "The shut one" } : null,
  },
  getConfig: () => ({}),
  readBody,
  authorised: () => true,
  remoteWrites: null,
  log: () => {},
});

const ASSETS = new Map([
  ["/assets/board-table.css", path.join(import.meta.dirname, "..", "public", "board-table.css")],
  ["/assets/chrome.css", path.join(import.meta.dirname, "..", "public", "chrome.css")],
  ["/assets/initiatives.css", path.join(import.meta.dirname, "..", "public", "initiatives.css")],
  ["/assets/base.css", path.join(import.meta.dirname, "..", "public", "base.css")],
  ["/assets/core/wave-fold.js", path.join(import.meta.dirname, "..", "public", "core", "wave-fold.js")],
  ["/assets/core/waves-lane.js", path.join(import.meta.dirname, "..", "public", "core", "waves-lane.js")],
]);

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/") {
    res.statusCode = 200;
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(OPEN_WAVE_PAGE);
    return;
  }
  if (ASSETS.has(url.pathname)) {
    res.statusCode = 200;
    res.setHeader("content-type", url.pathname.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8");
    res.end(readFileSync(ASSETS.get(url.pathname)));
    return;
  }
  if (url.pathname === "/proof/state") {
    sendJson(res, 200, {
      calls: calls.map((c) => ({ target: c.spec.target, taskId: c.spec.taskId, assistantId: c.spec.assistantId, source: c.options.source, prompt: c.spec.prompt })),
      tasks: queue,
      journals,
    });
    return;
  }
  if (url.pathname === "/proof/reset" && req.method === "POST") {
    queue = SEED.map((task) => ({ ...task }));
    calls = [];
    journals = [];
    sendJson(res, 200, { ok: true });
    return;
  }
  const handled = await routes(req, res, url.pathname, url);
  if (!handled) {
    res.statusCode = 404;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ error: `no such route in this harness: ${url.pathname}` }));
  }
});

const base = await new Promise((resolve) => {
  server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
});

const playwright = loadPlaywright({ root: path.join(import.meta.dirname, "..") });
if (!playwright) {
  console.log(notRun("the wave press sentence", "playwright is not installed for this node (see tools/browser.mjs)"));
  server.close();
  process.exit(2);
}

const shot = (slug) => path.join(SHOTS, `${slug}.png`);
const evidence = { at: new Date().toISOString(), base, home: HOME, wavesFile, checks: [], shots: {} };

const state = async () => {
  const answer = await fetch(`${base}/proof/state`);
  return answer.json();
};
const reset = async () => {
  await fetch(`${base}/proof/reset`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
};

const verdict = await withBrowser(
  async ({ page }) => {
    page.on("pageerror", (err) => console.log(`PAGEERROR ${String((err && err.message) || err)}`));

    const open = async (slug) => {
      await page.goto(base, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 20_000 });
      await page.waitForSelector("[data-wave-start]", { timeout: 10_000 });
      if (slug) evidence.shots[slug] = shot(slug);
    };

    // ---- 1. THE CONTROL IS A REAL BUTTON, AND THE SHUT SENTENCE IS NOT -------------------------------------------
    await open("01-the-sentence-is-a-button");
    const shape = await page.evaluate(() => {
      const button = document.querySelector("[data-wave-start]");
      const shut = document.querySelector(`#${"init_shut"} [data-wave-next]`);
      const row = button ? button.closest(".wave-row") : null;
      return {
        buttons: document.querySelectorAll("[data-wave-start]").length,
        tag: button ? button.tagName : null,
        type: button ? button.getAttribute("type") : null,
        wave: button ? button.getAttribute("data-wave-start") : null,
        surface: button ? button.getAttribute("data-wave-next") : null,
        folded: row ? row.getAttribute("data-wave-folded") : null,
        head: row ? Boolean(row.querySelector("[data-wave-fold]")) : false,
        shutTag: shut ? shut.tagName : null,
        shutStart: shut ? shut.getAttribute("data-wave-start") : "missing",
        shutText: shut ? shut.textContent.trim() : null,
        cssCursor: button ? getComputedStyle(button).cursor : null,
      };
    });
    ok("the press sentence is a real button with type=button", shape.tag === "BUTTON" && shape.type === "button", JSON.stringify(shape));
    ok("exactly one press sentence is drawn as a control in this sandbox", shape.buttons === 1, `${shape.buttons} buttons`);
    ok("it names the wave it opens and carries the read's sentence", shape.wave === OPEN_WAVE && /press to open/.test(String(shape.surface)), `${shape.wave} / ${shape.surface}`);
    ok("its card is open and the head is still the fold control", shape.folded === "false" && shape.head === true, `folded ${shape.folded}`);
    ok("the sentence of a wave with no members is text, not a control", shape.shutTag === "SPAN" && shape.shutStart === null, `${shape.shutTag} / ${shape.shutStart}`);
    ok("the button reads as pressable", shape.cssCursor === "pointer", shape.cssCursor);
    evidence.checks.push(shape);
    await page.screenshot({ path: shot("01-the-sentence-is-a-button"), fullPage: true });

    // ---- 2. THE MOUSE PRESS STARTS THE CARD AND DOES NOT FOLD ----------------------------------------------------
    const rowSelector = `.wave-row[data-wave-id="${OPEN_WAVE}"]`;
    const before = await state();
    await page.click("[data-wave-start]");
    // THE FOLD IS READ BEFORE THE ANSWER CAN REPAINT: a press that folded the card would have moved it here.
    const foldedAtPress = await page.evaluate((sel) => document.querySelector(sel)?.getAttribute("data-wave-folded"), rowSelector);
    await page.waitForFunction(() => window.__lastNotice && window.__lastNotice.status === 200, null, { timeout: 15_000 });
    const afterPress = await state();
    const notice = await page.evaluate(() => window.__lastNotice);
    ok("the press posted the wave and started exactly one card", afterPress.calls.length === 1, JSON.stringify(afterPress.calls));
    ok(
      "the card it started is the wave's first queued card",
      afterPress.calls[0] && afterPress.calls[0].taskId === 2 && afterPress.calls[0].source === "wave",
      JSON.stringify(afterPress.calls[0] || null),
    );
    const posted = await page.evaluate(() => window.__posted);
    ok("the sentence sent the wave's own id to the open route", posted && posted.initiativeId === INIT_OPEN && posted.id === OPEN_WAVE, JSON.stringify(posted));
    ok("the press did NOT fold the card", foldedAtPress === "false", `data-wave-folded=${foldedAtPress}`);
    ok("the answer says the wave opened and names the card", notice && notice.ok === true && notice.taskId === 2, JSON.stringify(notice));
    // THE REPAINT IS THE SERVER READ: the lane was fetched again after the answer, and its member is running.
    await page.waitForFunction(() => window.__repaints > 0, null, { timeout: 10_000 });
    const noticeAfterPaint = await page.evaluate(() => window.__lastNotice);
    ok("the answer is the server's own lane read", noticeAfterPaint && noticeAfterPaint.laneState === "running", `lane state ${noticeAfterPaint && noticeAfterPaint.laneState}`);
    const repainted = await page.evaluate((sel) => {
      const row = document.querySelector(sel);
      const member = row ? row.querySelector('[data-wave-member="2"]') : null;
      return {
        state: row ? row.getAttribute("data-wave-state") : null,
        folded: row ? row.getAttribute("data-wave-folded") : null,
        member: member ? member.getAttribute("data-member-state") : null,
        button: row ? Boolean(row.querySelector("[data-wave-start]")) : null,
        reads: window.__reads,
        repaints: window.__repaints,
      };
    }, rowSelector);
    ok("the repainted lane reads the wave running, from the server's read", repainted.state === "running" && repainted.member === "running", JSON.stringify(repainted));
    ok("the repainted card is still open and no sentence is owed any more", repainted.folded === "false" && repainted.button === false, JSON.stringify(repainted));
    ok("the repaint asked the route again rather than trusting the press", repainted.reads >= 2 && repainted.repaints >= 1, `${repainted.reads} reads, ${repainted.repaints} repaints`);
    evidence.checks.push({ before, afterPress, notice, repainted });
    await page.screenshot({ path: shot("02-pressed-the-wave-runs"), fullPage: true });

    // ---- 3. THE HEAD STILL FOLDS, AND STARTS NOTHING -------------------------------------------------------------
    await page.click(`${rowSelector} .wave-head`);
    const folded = await page.evaluate((sel) => {
      const row = document.querySelector(sel);
      const head = row ? row.querySelector("[data-wave-fold]") : null;
      return { folded: row ? row.getAttribute("data-wave-folded") : null, expanded: head ? head.getAttribute("aria-expanded") : null };
    }, rowSelector);
    const afterHead = await state();
    ok("the head press still folds the card", folded.folded === "true" && folded.expanded === "false", JSON.stringify(folded));
    ok("the head press starts nothing", afterHead.calls.length === 1, `${afterHead.calls.length} starts`);
    await page.screenshot({ path: shot("03-the-head-still-folds"), fullPage: true });
    await page.click(`${rowSelector} .wave-head`);
    const unfolded = await page.evaluate((sel) => document.querySelector(sel)?.getAttribute("data-wave-folded"), rowSelector);
    ok("a second head press unfolds it", unfolded === "false", `data-wave-folded=${unfolded}`);

    // ---- 3b. THE SHUT SENTENCE IS NOT A CONTROL: ITS CARD KEEPS THE FOLD PRESS IT ALWAYS HAD ---------------------
    const shutRow = '.wave-row[data-wave-id="wave-shut-2"]';
    const shutBefore = await state();
    await page.click(`#init_shut [data-wave-next]`);
    const shutAfter = await page.evaluate((sel) => {
      const row = document.querySelector(sel);
      return { folded: row ? row.getAttribute("data-wave-folded") : null, tag: row ? row.querySelector("[data-wave-next]")?.tagName : null };
    }, shutRow);
    const shutState = await state();
    ok("pressing the text of a wave that cannot open starts nothing", shutState.calls.length === shutBefore.calls.length, JSON.stringify(shutState.calls));
    ok("and the information line is still the fold press there", shutAfter.folded === "true" && shutAfter.tag === "SPAN", JSON.stringify(shutAfter));

    // ---- 4. ENTER AND SPACE ON THE FOCUSED SENTENCE --------------------------------------------------------------
    for (const [key, slug] of [
      ["Enter", "04-enter-starts-the-card"],
      ["Space", "05-space-starts-the-card"],
    ]) {
      await reset();
      await open();
      const button = await page.$("[data-wave-start]");
      ok(`${key}: the sentence is a real button to focus`, Boolean(button), button ? "one button" : "no button to focus");
      if (!button) continue;
      await button.focus();
      const focused = await page.evaluate(() => document.activeElement && document.activeElement.hasAttribute("data-wave-start"));
      ok(`${key}: the control holds the focus`, focused === true);
      await page.keyboard.press(key);
      await page.waitForFunction(() => window.__lastNotice && window.__lastNotice.status === 200, null, { timeout: 15_000 });
      const atKey = await state();
      const keyRow = await page.evaluate((sel) => {
        const row = document.querySelector(sel);
        const head = row ? row.querySelector("[data-wave-fold]") : null;
        return { folded: row ? row.getAttribute("data-wave-folded") : null, expanded: head ? head.getAttribute("aria-expanded") : null, state: row ? row.getAttribute("data-wave-state") : null };
      }, rowSelector);
      ok(`${key}: starts the wave's first queued card`, atKey.calls.length === 1 && atKey.calls[0].taskId === 2, JSON.stringify(atKey.calls));
      ok(`${key}: does not fold the card`, keyRow.folded === "false" && keyRow.expanded === "true", JSON.stringify(keyRow));
      await page.waitForFunction(() => window.__repaints > 0, null, { timeout: 10_000 });
      const repaintedAtKey = await page.evaluate((sel) => document.querySelector(sel)?.getAttribute("data-wave-state"), rowSelector);
      ok(`${key}: repaints the wave running from the server read`, repaintedAtKey === "running", `state ${repaintedAtKey}`);
      await page.screenshot({ path: shot(slug), fullPage: true });
      evidence.shots[slug] = shot(slug);
    }

    return failures;
  },
  { viewport: { width: 1440, height: 900 } },
);

clearTimeout(watchdog);
server.close();
evidence.checks.push({ checks, failures });
writeFileSync(path.join(HOME, "evidence.json"), `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(`\n${checks - failures}/${checks} checks held - evidence ${path.join(HOME, "evidence.json")}`);
process.exit(verdict === 0 ? 0 : 1);
