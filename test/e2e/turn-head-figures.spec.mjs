// test/e2e/turn-head-figures.spec.mjs - the turn head's two figures and the space before its chip, in a real browser.
//
// WHAT THIS IS. Queue rows 1121 and 1126, the reader's asks on the back of screenshots of a board row: the head read
// "turn 7 · done · 1m02s · +5.48k/1.05M" with the purple wake-tag chip GLUED to the figures. The window (1.05M) is the
// model's ceiling and says nothing about the turn, so it leaves the head; the session size the turn ENDED at, the
// turn's own growth and its tool-call count take its place, in that order (row 1126): "312k tok +5.48k (27 calls)".
// And the chip gets one space.
//
//   RUN   node --test --test-reporter=spec test/e2e/turn-head-figures.spec.mjs
//         TURN_HEAD_SHOTS=<dir>   where the screenshots go (default: the run's scratch dir)
//
// THE PANEL IS ITS OWN, AND IT IS NOT 7331. A throwaway server.js from THIS checkout (tools/panel-testkit.mjs), a spare
// port, its own job store, a dead apiServer and the board assistant off so no gateway is called.
//
// THE FIXTURE is ONE card with two turns, arranged so the one failure the reader named is visible: if the head re-read
// the running session instead of each turn's own record, both rows would wear the same size.
//
//   turn 1  a wake ("watch")  +5.48k, ended at 312k, 27 tool calls, 6 MODEL calls   -> "312k tok +5.48k (27 calls)" + a chip
//   turn 2  the reader typed  +65k,  ended at 318k,  4 tool calls, 3 MODEL calls   -> "318k tok +65k (4 calls)", no chip
//
// The model call counts differ from the tool call counts on purpose: `contextGrowth.calls` is model calls and is what
// the hover's span names, and reading it for the tool count is the mistake this row exists to prevent.
//
// THE CLAIMS: each turn draws its OWN closing size FIRST and its call count; the model window is gone from the line; the chip's
// space measures exactly one space in its own monospace face, and a head with no chip draws no trailing gap; the head
// stays one line; and the hover still says what the parenthesis means.
// A FAILING CASE IS A FAILURE, NOT A TEST TO RE-AIM.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { attachPageCollectors, loadPlaywright } from "../../tools/browser.mjs";
import { freePort, startPanel } from "../../tools/panel-testkit.mjs";

const LIVE_PORT = 7331;
const PW = loadPlaywright();
const SKIP = PW ? null : "BROWSER-HALF-NOT-RUN: no Playwright install found (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)";
const it = (name, fn) => (PW ? test(name, fn) : test(name, { skip: SKIP }, () => {}));

const THREAD = "wtgui-figures-aaaaaa";
const at = (ms) => new Date(ms).toISOString();

let panel = null;
let browser = null;
let page = null;
let pageErrors = [];
let consoleErrors = [];
let shots = null;
let store = null;

// The two heads, read off the DOM the browser actually laid out: the text each one drew, the hover it carries, and -
// for the chip - the pixels between the closing parenthesis and the chip's own left edge.
function heads() {
  return page.evaluate((thread) => {
    const job = [...document.querySelectorAll(".job")].find((el) => el.dataset.thread === thread);
    if (!job) return { missing: `no card for ${thread}` };
    return [...job.querySelectorAll(".job-body > .turn")].map((turn) => {
      const head = turn.querySelector(".turn-head");
      const text = head.querySelector(".turn-text");
      const chip = head.querySelector(".turn-origin");
      let space = null;
      if (chip) {
        // One space in the CHIP's own face, measured rather than assumed: the width of " " through a canvas set to the
        // chip's computed font. Every glyph in that monospace face shares one advance, so this is the space the head
        // would draw if its flex row rendered a text space at all.
        const cs = getComputedStyle(chip);
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.font = `${cs.fontStyle} ${cs.fontVariant} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        space = {
          gap: chip.getBoundingClientRect().left - text.getBoundingClientRect().right,
          oneSpace: ctx.measureText(" ").width,
          marginLeft: parseFloat(getComputedStyle(chip).marginLeft),
          font: cs.font || `${cs.fontSize} ${cs.fontFamily}`,
        };
      }
      return {
        id: turn.dataset.turn || null,
        text: (text.textContent || "").replace(/\s+/g, " ").trim(),
        title: text.getAttribute("title") || "",
        chip: chip
          ? {
              word: (chip.textContent || "").replace(/\s+/g, " ").trim(),
              right: chip.getBoundingClientRect().right,
              // The head's own right edge says whether anything trails the chip.
              headRight: head.getBoundingClientRect().right,
            }
          : null,
        space,
        height: head.getBoundingClientRect().height,
        // What the head's markup ends with: a trailing separator would show up as whitespace here.
        tail: head.innerHTML.slice(-80),
      };
    });
  }, THREAD);
}

// THE CARD, GIVEN A BOX. A run whose owner is not one of the scanned projects is drawn in the board's Agents section
// (`#agents`), which a fresh panel starts FOLDED - the card is in the DOM and measurable from its markup, but every
// rectangle is 0x0 until that section is opened. Which is how the first run of this spec "measured" a 0px space.
async function openCard() {
  const drawn = await page.evaluate((thread) => {
    const job = [...document.querySelectorAll(".job")].find((el) => el.dataset.thread === thread);
    const head = job && job.querySelector(".turn-head");
    const r = head && head.getBoundingClientRect();
    return Boolean(r && r.width > 0 && r.height > 0);
  }, THREAD);
  if (!drawn) {
    await page.click("#agents > .project-head h2");
  }
  await page.waitForFunction(
    (t) => {
      const job = [...document.querySelectorAll(".job")].find((el) => el.dataset.thread === t);
      const head = job && job.querySelector(".turn-head");
      const r = head && head.getBoundingClientRect();
      return Boolean(r && r.width > 0 && r.height > 0);
    },
    THREAD,
    { timeout: 20_000, polling: 100 },
  );
}

before(async () => {
  if (!PW) return;
  store = mkdtempSync(path.join(os.tmpdir(), "wtgui-turn-head-figures-"));
  mkdirSync(path.join(store, "logs", "assistants", "assistant-1"), { recursive: true });
  const now = Date.now();
  const turn = (over) => ({
    thread: THREAD,
    status: "done",
    exitCode: 0,
    model: "test-model",
    cwd: store,
    ownerPath: store,
    lines: [],
    durationMs: 43_000,
    finalMessage: "done",
    ...over,
  });
  const jobs = [
    turn({
      id: "figs0001",
      turn: 1,
      prompt: "a wake the panel started",
      startedAt: at(now - 600_000),
      endedAt: at(now - 557_000),
      // The purple wake tag the reader calls the sweep box.
      origin: { kind: "assistant-wake", event: true, reason: "[watch] watch finished: spawned: Read row assistant-3#1121 first", alerts: [] },
      // 5.48k of growth, the session ending at 312k, 27 tool calls, and SIX model calls.
      contextGrowth: { first: 306520, last: 312000, delta: 5480, calls: 6, single: false, window: 1048576 },
      toolCallCount: 27,
      toolTimings: Array.from({ length: 27 }, () => ({ tool: "terminal", ms: 20, call: "", at: null, error: false, id: null })),
    }),
    turn({
      id: "figs0002",
      turn: 2,
      prompt: "the request I typed myself",
      startedAt: at(now - 300_000),
      endedAt: at(now - 238_000),
      durationMs: 62_000,
      // No origin: the reader typed it, so no chip - and no space either.
      contextGrowth: { first: 253000, last: 318000, delta: 65000, calls: 3, single: false, window: 1048576 },
      toolCallCount: 4,
      toolTimings: Array.from({ length: 4 }, () => ({ tool: "terminal", ms: 20, call: "", at: null, error: false, id: null })),
    }),
  ];
  writeFileSync(path.join(store, "logs", "jobs.json"), JSON.stringify({ savedAt: at(now), jobs }, null, 1), "utf8");
  writeFileSync(
    path.join(store, "logs", "assistants", "assistant-1", "queue.json"),
    JSON.stringify({ version: 3, nextId: 2, tasks: [] }, null, 1),
    "utf8",
  );

  shots = path.resolve(process.env.TURN_HEAD_SHOTS || path.join(os.tmpdir(), "wtgui-turn-head-figures-shots"));
  mkdirSync(shots, { recursive: true });

  const port = await freePort();
  assert.notEqual(port, LIVE_PORT, "the OS handed out the reader's own port - refusing to boot over a live panel");
  panel = await startPanel({
    dir: store,
    port,
    config: {
      refreshSeconds: 3600,
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      fetchSeconds: -1,
      discoverSeconds: 3600,
      assistant: { enabled: false },
      apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    },
  });
  console.log(`      turn-head spec: panel ${panel.base} (store ${store}), shots ${shots}`);

  browser = await PW.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("wm.assistantOpen", "1");
      localStorage.removeItem("wtgui.zoom");
    } catch {
      /* a browser with storage off still draws the rail on its own default */
    }
  });
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  ({ pageErrors, consoleErrors } = attachPageCollectors(page));
  await page.goto(panel.base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction((t) => [...document.querySelectorAll(".job")].some((el) => el.dataset.thread === t), THREAD, { timeout: 45_000 });
  await openCard();
});

after(async () => {
  if (browser) await browser.close().catch(() => {});
  if (panel) await panel.stop().catch(() => {});
});

it("each turn draws its OWN closing size and tool-call count, and the model window has left the line", async () => {
  const seen = await heads();
  assert.ok(!seen.missing, seen.missing);
  assert.equal(seen.length, 2, `two turns drawn (saw ${seen.length})`);
  const [first, second] = seen;
  // The reader's own shape, character for character, from the browser's text (not from a fixture string).
  assert.equal(first.text, "turn 1 · done · 43s · 312k tok +5.48k (27 calls)");
  assert.equal(second.text, "turn 2 · done · 1m02s · 318k tok +65k (4 calls)");
  // DIFFERENT FIGURES for two turns of one transcript. A head that re-read the running session would draw one size on
  // both rows, which is the reader's own condition.
  assert.notEqual(first.text, second.text);
  assert.match(first.text, /· 312k tok \+5\.48k \(27 calls\)$/);
  assert.match(second.text, /· 318k tok \+65k \(4 calls\)$/);
  // The window (1.05M) is gone from the line and lives in the hover, in full.
  for (const head of seen) {
    assert.doesNotMatch(head.text, /1\.05M|1048576/);
    assert.match(head.title, /of the 1,048,576 token window/, "the hover lost the window");
  }
});

it("the hover says the size is this turn's end and the count is tool calls", async () => {
  const [first] = await heads();
  assert.match(first.title, /the head opens with 312,000 tokens - the session size THIS turn ended at/);
  assert.match(first.title, /not a live read of the session as it stands today/);
  // 27 TOOL calls beside a span that names 6 MODEL calls: the two figures are never the same number here.
  assert.match(first.title, /6 model calls, first prompt 306,520 tokens, last 312,000/);
  assert.match(first.title, /the head's parenthesis counts 27 tool calls made in this turn - not the model calls the span names/);
});

it("the chip sits exactly one space after the figures, and a head without one has no trailing gap", async () => {
  const [first, second] = await heads();
  // Turn 1 wears the purple wake tag, so the space is drawn and it is ONE space in the chip's own monospace face.
  assert.ok(first.chip, "turn 1 lost its wake chip");
  assert.equal(first.chip.word, "watch");
  assert.ok(first.space, "turn 1 has no chip to measure");
  assert.ok(first.space.oneSpace > 3, `the probe measured a space of ${first.space.oneSpace}px`);
  assert.ok(
    Math.abs(first.space.gap - first.space.oneSpace) <= 1,
    `the gap before the chip is ${first.space.gap}px, one space is ${first.space.oneSpace}px`,
  );
  assert.ok(
    Math.abs(first.space.marginLeft - first.space.oneSpace) <= 1,
    `the rule drew ${first.space.marginLeft}px where one space is ${first.space.oneSpace}px`,
  );
  // Turn 2 has no chip at all, and nothing trailing the text: no space where there is no chip to space.
  assert.equal(second.chip, null, "a turn the reader typed grew a chip");
  assert.equal(second.space, null);
  assert.doesNotMatch(second.tail, /\s<\/div>$|\u00a0/, "the head ends with a separator and no chip to separate");
  // And the head is ONE line, not two.
  for (const head of [first, second]) assert.ok(head.height < 30, `the head wrapped to ${head.height}px`);
});

it("the run left no page or console error behind", () => {
  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(" | ")}`);
  assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join(" | ")}`);
});

it("screenshots of the two turns, each with its own figures", async () => {
  await openCard();
  // The card's own transcript surface, cropped to the card so the figures are readable in the PR body.
  const card = page.locator(`.job[data-thread="${THREAD}"]`).first();
  await card.scrollIntoViewIfNeeded();
  const whole = path.join(shots, "turn-head-figures-card.png");
  await card.screenshot({ path: whole });
  assert.ok(statSync(whole).size > 5000, `the card screenshot has pixels (${whole})`);
  // …and one tight crop of the two heads, where the parenthesis and the chip's space are the subject.
  const headsShot = path.join(shots, "turn-head-figures-heads.png");
  const box = await page.evaluate((thread) => {
    const job = [...document.querySelectorAll(".job")].find((el) => el.dataset.thread === thread);
    const list = [...job.querySelectorAll(".job-body > .turn > .turn-head")];
    if (list.length < 2) return { heads: list.length };
    const a = list[0].getBoundingClientRect();
    const b = list[list.length - 1].getBoundingClientRect();
    return { x: a.left, y: a.top, width: Math.max(a.width, b.width), height: b.bottom - a.top };
  }, THREAD);
  assert.ok(!box.heads, `the card drew ${box.heads ?? "no"} turn heads`);
  await page.screenshot({ path: headsShot, clip: { x: box.x, y: box.y, width: Math.min(box.width, 1100), height: box.height } });
  assert.ok(statSync(headsShot).size > 3000, `the heads screenshot has pixels (${headsShot})`);
  console.log(`      shots: ${whole} | ${headsShot}`);
});
