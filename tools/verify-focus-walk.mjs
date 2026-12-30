// Ctrl+P and Ctrl+Shift+P walk the reader's focus history - driven by the KEYBOARD, in a real Chromium at 1440x900.
// HARNESS: page gate for the focus walk. `node tools/verify-focus-walk.mjs`.
//
//   node tools/verify-focus-walk.mjs                     # this checkout, after the change
//   node tools/verify-focus-walk.mjs --root <dir>         # serve a `git archive` of another build (RED PROOF)
//   node tools/verify-focus-walk.mjs --out <dir>          # where the captures and the record go
//   node tools/verify-focus-walk.mjs --keep               # leave the sandbox store behind
//
// WHAT IS BEING PROVED, in the reader's own four decisions:
//
//   1. repeated Ctrl+P walks one stop FURTHER BACK through a most-recently-focused ledger WITHOUT reordering it, and
//      the box the walk stops on becomes the head - so two boxes toggle on one press each way, and a third box is one
//      press further;
//   2. Ctrl+Shift+P walks forward toward the head, and both ends wrap;
//   3. a stop is every text box that took focus, most recently first, deduped, kept per browser in localStorage under
//      `wtgui.focusWalk` and capped at 100 (the cap and the dedupe are `test/focus-history.test.js`'s arithmetic; the
//      ledger this file reads is the page's own write of it);
//   4. the chords override the browser's print dialog: exactly Ctrl+P and Ctrl+Shift+P are claimed, and `keydown`
//      is answered with preventDefault (read back through a window listener registered AFTER the panel's, which is
//      the only place a page can see what another listener did to the same event);
//   5. the stop FLASHES THE BOX IT LANDED IN (queue row 1613): the class lands on the input, textarea or
//      contenteditable the walk focused and never on the card around it, it is the sheet's ring at the reader's own
//      flash time (`--flash-ring`), it is taken back once that time is up, and a reduced-motion reader gets the ring
//      still instead of the fade.
//
// AND THE HALF THAT IS ABOUT THE BOX, NOT THE LEDGER: a box the walk lands on may not be on screen. A folded card is
// opened through the card's own book before it takes the caret; a float that was closed is reopened; a box that
// lives on ANOTHER ASSISTANT's tab switches that tab first. The defect that would ship without this is a walk that
// calls `focus()` on a node inside `display: none` - the press moves nothing, and the caret stays where it was.
//
// THE STORE is synthesized (three agent threads on the board, two assistant threads in the float) and this checkout's
// own server.js is booted on a free port with its own state directory, so the proof is the same on a machine that has
// never opened the panel and no live board is touched. The SUBJECT of every check is a key press; the clicks below
// are the SETUP a reader also makes - putting the caret in a box, which is how that box becomes a stop - plus the one
// press that folds a card, which is the reader's own way to close it.
//
// RED FIRST. `--root` serves a `git archive` of the build before the change through the same kit (tools/panel-testkit.mjs
// documents that seam), so the same checks are shown failing against today's behaviour before this change lands.
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, createVerifier, startPanel } from "./panel-testkit.mjs";
import { loadPlaywright, withBrowser } from "./browser.mjs";

const argv = process.argv.slice(2);
const argOf = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const keep = argv.includes("--keep");
const tree = path.resolve(argOf("root", ROOT));
const outDir = path.resolve(argOf("out", path.join(ROOT, "docs", "assets", "focus-walk")));
const dir = path.resolve(argOf("dir", path.join(os.tmpdir(), "wag-focus-walk-sandbox")));
mkdirSync(outDir, { recursive: true });
mkdirSync(dir, { recursive: true });
const shot = (name) => path.join(outDir, name.replace(/\.png$/, "-1440x900.png"));

// ---- the store -----------------------------------------------------------------------------------------------
// Three AGENT threads on the board (#jobs draws a conversation with no worktree as an unattached agent card) and two
// ASSISTANT threads that only the float draws. Every card carries a reply box, which is the box the walk is about.
const A = "fx-agent-1";
const B = "fx-agent-2";
const C = "fx-agent-3";
const P1 = "fx-panel-1";
const P2 = "fx-panel-2";
const utc = (h, m, s = 0) => new Date(Date.UTC(2026, 11, 30, h, m, s)).toISOString();
const turnAt = (thread, i, prompt, finalMessage) => ({
  id: `${thread}-t${i}`,
  thread,
  turn: i,
  origin: "assistant",
  status: "done",
  startedAt: utc(9, i * 4, 0),
  endedAt: utc(9, i * 4 + 3, 0),
  lastActiveAt: utc(9, i * 4 + 3, 0),
  prompt,
  finalMessage,
  lines: [
    { kind: "tool", lid: `${thread}-l${i}`, text: `echo ${thread} answer ${i}`, at: Date.parse(utc(9, i * 4 + 1, 0)) },
  ],
});
const TURNS = [
  turnAt(A, 1, "agent one: read the queue", "agent one is done"),
  turnAt(B, 1, "agent two: read the chart", "agent two is done"),
  turnAt(C, 1, "agent three: read the ledger", "agent three is done"),
  turnAt(P1, 1, "assistant one: what is waiting", "assistant one is done"),
  turnAt(P2, 1, "assistant two: what is waiting", "assistant two is done"),
];
const logsDir = path.join(dir, "logs");
mkdirSync(logsDir, { recursive: true });
// Written every run, never merged: the sandbox exists to hold exactly this fixture.
writeFileSync(path.join(logsDir, "jobs.json"), JSON.stringify({ version: 3, savedAt: new Date().toISOString(), jobs: TURNS }, null, 1), "utf8");
writeFileSync(
  path.join(logsDir, "assistants.json"),
  JSON.stringify(
    {
      version: 2,
      assistants: [
        { id: "assistant-1", name: "Assistant #1", threadId: P1 },
        { id: "assistant-2", name: "Assistant #2", threadId: P2 },
      ],
    },
    null,
    1,
  ),
  "utf8",
);
console.log(`store: ${TURNS.length} turns - agents ${A}, ${B}, ${C} on the board, assistants on ${P1} and ${P2}; tree: ${tree}`);

// ---- the browser ---------------------------------------------------------------------------------------------
const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN: no playwright on this machine, so nothing was checked in a page");
  process.exit(2);
}

const panel = await startPanel({ root: tree, dir, keep });
const v = createVerifier();
const record = { tree, viewport: "1440x900", fixture: { agents: [A, B, C], assistants: [P1, P2] }, presses: [], screenshots: [] };

// What the page's own ledger holds, most recent first - the page's write of public/core/focus-history.js's records.
const ledger = (page) =>
  page.evaluate(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("wtgui.focusWalk") || "[]");
      return Array.isArray(raw) ? raw.map((e) => (e && e.key) || "") : null;
    } catch {
      return null;
    }
  });

// The caret, as a fact about a BOX: which element, whose card, and whether it has a box on screen at all.
const boxOf = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const card = el && el.closest ? el.closest(".job") : null;
    const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    return {
      tag: el ? el.tagName : "",
      id: el ? el.id || "" : "",
      thread: card ? card.dataset.thread : "",
      reply: Boolean(el && el.classList && el.classList.contains("reply-box")),
      inFloat: Boolean(el && el.closest && el.closest("#assistant")),
      visible: Boolean(rect && rect.width > 0 && rect.height > 0),
      collapsedCard: Boolean(card && card.classList.contains("collapsed")),
    };
  });

// A wait that does not abort the run: a press that lands where a step was expected is a FAILED check with the box it
// actually left, not a reason to stop before the rest of the walk is measured.
const land = async (page, want, timeout = 4000) => {
  let missed = false;
  try {
    await page.waitForFunction(
      (w) => {
        const el = document.activeElement;
        const card = el && el.closest ? el.closest(".job") : null;
        if (w.reply) return Boolean(el && el.classList && el.classList.contains("reply-box") && card && card.dataset.thread === w.thread);
        if (w.id) return Boolean(el && el.id === w.id);
        return false;
      },
      want,
      { timeout },
    );
  } catch {
    missed = true;
  }
  return { missed, box: await boxOf(page) };
};

// The chord's own record: a window listener added AFTER the panel's, so `defaultPrevented` is what the panel's
// listener did to this very event (a listener on `document` would run before it and always read false).
const watchKeys = (page) =>
  page.evaluate(() => {
    window.__fwKeys = [];
    window.addEventListener("keydown", (e) => {
      if (String(e.key).toLowerCase() !== "p") return;
      window.__fwKeys.push({ key: e.key, ctrl: Boolean(e.ctrlKey), shift: Boolean(e.shiftKey), alt: Boolean(e.altKey), meta: Boolean(e.metaKey), prevented: Boolean(e.defaultPrevented) });
    });
  });
const keysSeen = (page) => page.evaluate(() => window.__fwKeys || []);

const focusIsField = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return Boolean(el && (el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName)));
  });

// THE FLASH, as a fact about two nodes: the box the caret is in, and the card around it. `onSelf` is the class the
// sheet draws, `animation`/`duration` are what the browser resolved for it (the reader's --flash-ring), `boxShadow`
// is the ring actually painted, and `ancestors` names every node above the box that carries the class - the card, if
// the flash had been put on the wrong element.
const flashOf = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const card = el && el.closest ? el.closest(".job") : null;
    const cs = el && el.nodeType === 1 ? getComputedStyle(el) : null;
    const rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    const above = [];
    for (let n = el && el.parentElement; n; n = n.parentElement) {
      if (n.classList && n.classList.contains("flash-focus")) above.push(n.id || n.className || n.tagName);
    }
    return {
      tag: el ? el.tagName : "",
      id: el && el.id ? el.id : "",
      thread: card ? card.dataset.thread : "",
      visible: Boolean(rect && rect.width > 0 && rect.height > 0),
      onSelf: Boolean(el && el.classList && el.classList.contains("flash-focus")),
      animation: cs ? cs.animationName : "",
      duration: cs ? cs.animationDuration : "",
      boxShadow: cs ? cs.boxShadow : "",
      cardHas: Boolean(card && card.classList.contains("flash-focus")),
      cardAnimation: card ? getComputedStyle(card).animationName : "",
      above,
    };
  });

// The reader's flash time as the page resolved it: the same property the sheet's animation and the page's timer read.
const flashRingMs = (page) =>
  page.evaluate(() => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue("--flash-ring").trim();
    const ms = parseFloat(raw);
    return Number.isFinite(ms) && ms > 0 ? ms : 1300;
  });

// A resolved animation-duration ("1.7s", "1300ms") in milliseconds, so it can be compared with the setting.
const durationMs = (raw) => {
  const n = parseFloat(String(raw || ""));
  if (!Number.isFinite(n)) return NaN;
  return /ms\s*$/.test(String(raw).trim()) ? Math.round(n) : Math.round(n * 1000);
};

// The class is taken back on a timer: wait for the caret's box to lose it and report how long that took.
const waitFlashGone = async (page, timeout) => {
  const started = Date.now();
  try {
    await page.waitForFunction(
      () => {
        const el = document.activeElement;
        return !(el && el.classList && el.classList.contains("flash-focus"));
      },
      null,
      { timeout },
    );
    return { gone: true, ms: Date.now() - started };
  } catch {
    return { gone: false, ms: Date.now() - started };
  }
};

try {
  const half = await withBrowser(
    async ({ page, withPage }) => {
      const errors = [];
      page.on("pageerror", (err) => errors.push(String(err && err.message ? err.message : err)));
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      const shoot = async (name) => {
        const p = shot(name);
        await page.screenshot({ path: p });
        record.screenshots.push(path.basename(p));
        return p;
      };
      const boardBox = (thread) => `#jobs .job[data-thread="${thread}"] .reply-box`;
      const press = async (combo, expect) => {
        await page.keyboard.press(combo);
        const at = await land(page, expect);
        record.presses.push({ combo, expect, missed: at.missed, landed: { thread: at.box.thread, id: at.box.id, visible: at.box.visible } });
        return at;
      };

      await page.goto(panel.base, { waitUntil: "domcontentloaded" });
      // SETUP: the Unattached agents card boots folded (row 993 - it is a click-only card, and its open is a visit
      // rather than a stored choice), so the reader's own press on its head is what puts the three cards on screen.
      // Every press after this is about the walk.
      await page.waitForSelector("#agents .project-head h2", { timeout: 45000, state: "attached" });
      await page.click("#agents .project-head h2");
      await page.waitForSelector(boardBox(A), { timeout: 20000 });

      // ---- 0. the panel's own page, and the boxes this walk is about ------------------------------------------
      const drawn = await page.evaluate(
        (threads) => threads.map((t) => ({ thread: t, card: Boolean(document.querySelector(`#jobs .job[data-thread="${t}"]`)), box: Boolean(document.querySelector(`#jobs .job[data-thread="${t}"] .reply-box`)) })),
        [A, B, C],
      );
      v.ok("premise - the board draws the three agent cards, each with its reply box", drawn.every((d) => d.card && d.box), JSON.stringify(drawn));
      v.ok("premise - the board's own prompt field is on the page", await page.evaluate(() => Boolean(document.getElementById("job-prompt"))));

      // ---- 1. the ledger: a stop per box that took focus, most recent first -----------------------------------
      // Three SETUP presses a reader makes too: put the caret in the prompt, then in agent-1's box, then in
      // agent-2's. Each is one stop; nothing else in this run is clicked before the walk starts.
      await page.click("#job-prompt");
      await page.keyboard.type("start");
      await page.click(boardBox(A));
      await page.keyboard.type("one");
      await page.click(boardBox(B));
      await page.keyboard.type("two");
      const before = await ledger(page);
      record.ledgerBefore = before;
      v.ok(
        "the ledger records a stop per box, most recent first",
        Array.isArray(before) && before.join() === [`thread:${B}:reply`, `thread:${A}:reply`, "id:job-prompt"].join(),
        JSON.stringify(before),
      );
      v.ok("premise - every stop is one key, and no box is listed twice", Array.isArray(before) && new Set(before).size === before.length, JSON.stringify(before));
      await watchKeys(page);
      await shoot("01-three-stops-recorded.png");

      // ---- 2. Ctrl+P: refused for the browser, and one stop BACK ---------------------------------------------
      const toA = await press("Control+p", { reply: true, thread: A });
      v.ok("Ctrl+P lands in agent-1's reply box - the box used before agent-2's", !toA.missed && toA.box.thread === A && toA.box.reply, JSON.stringify(toA.box));
      v.ok("the box the walk landed on is on screen, in a card that is open", toA.box.thread === A && toA.box.visible === true && toA.box.collapsedCard === false, JSON.stringify(toA.box));
      const seenOne = await keysSeen(page);
      v.ok(
        "Ctrl+P is the panel's chord: the press is claimed with preventDefault (no print dialog)",
        seenOne.length === 1 && seenOne[0].prevented === true && seenOne[0].ctrl === true && seenOne[0].shift === false,
        JSON.stringify(seenOne),
      );
      await shoot("02-ctrl-p-lands-on-agent-1.png");

      // ---- 2b. the stop FLASHES THE BOX it landed in, never the card (queue row 1613) ------------------------
      // The caret alone is a two-pixel mark in a wall of text, so the box the press lands in wears the panel's own
      // ring once and fades. Two claims, read from the two nodes: the ELEMENT (the box, not its card) and the TIME
      // (the reader's --flash-ring, then taken back).
      const ring = await flashRingMs(page);
      const flash = await flashOf(page);
      record.flash = { ring, ...flash };
      v.ok("the box the walk landed on wears the flash class", flash.onSelf === true && flash.thread === A, JSON.stringify(flash));
      v.ok(
        "and the class is on the BOX, not on the card around it",
        flash.cardHas === false && flash.above.length === 0 && flash.cardAnimation !== "flash-focus-ring",
        JSON.stringify({ cardHas: flash.cardHas, cardAnimation: flash.cardAnimation, above: flash.above }),
      );
      v.ok(
        "the flash is the sheet's ring at the reader's flash time",
        flash.animation === "flash-focus-ring" && Math.abs(durationMs(flash.duration) - ring) <= 25,
        JSON.stringify({ animation: flash.animation, duration: flash.duration, ring }),
      );
      // MID-FLASH, by construction: the class is on the box and the ring is fading as this capture is taken.
      await shoot("02b-flash-on-the-landed-box.png");
      const gone = await waitFlashGone(page, ring + 3000);
      record.flash.goneMs = gone.ms;
      v.ok(
        "the class is taken back after the flash time, so the next landing starts from a clean box",
        gone.gone === true && gone.ms >= ring - 80 && gone.ms <= ring + 1500,
        JSON.stringify({ ring, ...gone }),
      );

      const toPrompt = await press("Control+p", { id: "job-prompt" });
      v.ok("a second Ctrl+P goes one stop FURTHER back - the box used before agent-1's", !toPrompt.missed && toPrompt.box.id === "job-prompt", JSON.stringify(toPrompt.box));
      v.ok("that box is a text field, not a leftover focus on a card", toPrompt.box.id === "job-prompt" && (await focusIsField(page)), JSON.stringify(await boxOf(page)));

      const wrapped = await press("Control+p", { reply: true, thread: B });
      v.ok("a third Ctrl+P wraps to the head - agent-2's box again", !wrapped.missed && wrapped.box.thread === B && toPrompt.box.id === "job-prompt", JSON.stringify({ second: toPrompt.box, third: wrapped.box }));
      const backToOldest = await press("Control+Shift+p", { id: "job-prompt" });
      v.ok("Ctrl+Shift+P from the head wraps forward to the OLDEST stop", !backToOldest.missed && backToOldest.box.id === "job-prompt", JSON.stringify(backToOldest.box));
      const forwardOne = await press("Control+Shift+p", { reply: true, thread: A });
      v.ok("Ctrl+Shift+P walks forward toward the head - agent-1's box", !forwardOne.missed && forwardOne.box.thread === A, JSON.stringify(forwardOne.box));
      const forwardTwo = await press("Control+Shift+p", { reply: true, thread: B });
      v.ok("and again to the head - agent-2's box", !forwardTwo.missed && forwardTwo.box.thread === B && forwardOne.box.thread === A, JSON.stringify({ one: forwardOne.box, two: forwardTwo.box }));
      // ONE PRESS, ONE STOP, IN ORDER. The six landings above are read back as a sequence, because a check that asks
      // only "is the caret in agent-2's box" is answered by a press that never moved.
      const walkSeq = record.presses.slice(-6).map((p) => (p.landed.thread ? `thread:${p.landed.thread}` : p.landed.id ? `id:${p.landed.id}` : "none"));
      v.ok(
        "the six presses land on three stops back and three forward, one stop per press",
        walkSeq.join() === [`thread:${A}`, "id:job-prompt", `thread:${B}`, "id:job-prompt", `thread:${A}`, `thread:${B}`].join(),
        JSON.stringify(walkSeq),
      );
      const seenAll = await keysSeen(page);
      v.ok(
        "Ctrl+Shift+P is claimed the same way, and only when shift is held with ctrl",
        seenAll.length === 6 && seenAll.slice(1).every((k) => k.prevented === true && k.ctrl === true && k.alt === false && k.meta === false) && seenAll.filter((k) => k.shift).length === 3,
        JSON.stringify(seenAll),
      );
      const after = await ledger(page);
      v.ok("the walk did not reorder the ledger: the same keys, in the same order", Array.isArray(after) && after.length === 3 && JSON.stringify(after) === JSON.stringify(before), JSON.stringify(after));
      await shoot("03-ctrl-shift-p-back-to-the-head.png");

      // ---- 3. a box in a CLOSED card is opened before it takes the caret -------------------------------------
      // The reader's own way to close a card: a press on its head. The walk then lands on a box the page cannot
      // paint, and opening that card is part of landing - never a focus() into `display: none`.
      await page.click(boardBox(C));
      await page.click(boardBox(A));
      await page.click(boardBox(B));
      const ledgerClosed = await ledger(page);
      v.ok("the ledger's head is agent-2's box, with agent-3's behind agent-1's", Array.isArray(ledgerClosed) && ledgerClosed.slice(0, 3).join() === [`thread:${B}:reply`, `thread:${A}:reply`, `thread:${C}:reply`].join(), JSON.stringify(ledgerClosed));
      await page.click(`#jobs .job[data-thread="${A}"] .job-head .chev`);
      const folded = await page.evaluate(
        (thread) => {
          const card = document.querySelector(`#jobs .job[data-thread="${thread}"]`);
          const box = card ? card.querySelector(".reply-box") : null;
          const rect = box ? box.getBoundingClientRect() : null;
          return { collapsed: Boolean(card && card.classList.contains("collapsed")), rects: box ? box.getClientRects().length : -1, w: rect ? Math.round(rect.width) : 0 };
        },
        A,
      );
      v.ok("premise - the card is folded, and its reply box has no box on screen", folded.collapsed === true && folded.rects === 0, JSON.stringify(folded));
      await shoot("04-card-closed.png");

      const opened = await press("Control+p", { reply: true, thread: A });
      const afterOpen = await page.evaluate(
        (thread) => {
          const card = document.querySelector(`#jobs .job[data-thread="${thread}"]`);
          return { collapsed: Boolean(card && card.classList.contains("collapsed")) };
        },
        A,
      );
      v.ok("Ctrl+P opens the closed card before the caret lands in it", !opened.missed && opened.box.thread === A && afterOpen.collapsed === false, JSON.stringify({ box: opened.box, card: afterOpen }));
      v.ok("and the caret is in a box that has a box on screen - never one in a hidden card", opened.box.thread === A && opened.box.visible === true, JSON.stringify(opened.box));
      await shoot("05-closed-card-opened.png");

      // THE FLASH OF A BOX IN A CARD THAT WAS FOLDED. The landing had to unfold the card first, and the class is
      // asked for AFTER the focus - so it lands in a box that is on screen, and still on the box rather than on the
      // card it just opened.
      const openedFlash = await flashOf(page);
      v.ok(
        "the box a folded card was opened for flashes once it is visible - on the box, not the card",
        openedFlash.onSelf === true && openedFlash.visible === true && openedFlash.cardHas === false && openedFlash.above.length === 0,
        JSON.stringify(openedFlash),
      );

      // ---- 4. the float: a closed panel, and another assistant's tab ------------------------------------------
      // A bare `a` opens the float (a setup press, not the subject). Its reply box is a stop, and it lives in the
      // panel - so the walk has to open the PANEL, not only a card.
      const floatHidden = () => page.evaluate(() => document.getElementById("assistant").hidden === true);
      // A setup press, not the subject: after a press that did not reopen the float (which is what the base does)
      // the rest of this section still has to be measured, so the float is opened the reader's own way.
      const openFloat = async () => {
        if (await floatHidden()) await page.keyboard.press("Control+Shift+a");
        await page.waitForSelector("#as-chat .reply-box", { state: "attached", timeout: 20000 });
      };
      await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
      await page.keyboard.press("a");
      await page.waitForSelector("#assistant:not([hidden]) #as-chat .reply-box", { timeout: 20000 });
      await page.click("#as-chat .reply-box");
      await page.keyboard.type("float one");
      const ledgerFloat = await ledger(page);
      v.ok("a box in the float is recorded as a stop of its own", Array.isArray(ledgerFloat) && ledgerFloat[0] === `thread:${P1}:reply`, JSON.stringify(ledgerFloat));
      const floatThread = await page.evaluate(() => {
        const el = document.querySelector("#as-chat .reply-box");
        const card = el ? el.closest(".job") : null;
        return card ? card.dataset.thread : "";
      });
      v.ok("and it names assistant-1's own thread", floatThread === P1, String(floatThread));

      // Escape with the caret in the float closes it - the reader's own way out - and the next press has to reopen
      // it and land in the box it just held.
      await page.keyboard.press("Escape");
      const closedFloat = await page.evaluate(() => document.getElementById("assistant").hidden === true);
      v.ok("premise - Escape with the caret in the float closes it", closedFloat === true);
      await page.click(boardBox(B));
      const reopened = await press("Control+p", { reply: true, thread: P1 });
      const floatOpen = await page.evaluate(() => document.getElementById("assistant").hidden === false);
      v.ok("Ctrl+P reopens the closed float and lands in its reply box", !reopened.missed && reopened.box.thread === P1 && floatOpen === true, JSON.stringify({ box: reopened.box, floatOpen }));

      // ANOTHER ASSISTANT'S TAB. Put the caret in assistant-2's box, then walk back to it from assistant-1's tab:
      // the press has to switch the tab before the caret can be put in a box that tab owns.
      await openFloat();
      await page.click('#as-tabs [data-as-tab="assistant-2"]');
      await page.waitForSelector("#as-chat-2 .reply-box", { timeout: 20000 });
      await page.click("#as-chat-2 .reply-box");
      await page.keyboard.type("float two");
      await page.click('#as-tabs [data-as-tab="assistant-1"]');
      await page.click("#as-chat .reply-box");
      const tabBefore = await page.evaluate(() => [...document.querySelectorAll("#as-tabs [data-as-tab]")].filter((b) => b.classList.contains("is-on")).map((b) => b.dataset.asTab).join());
      v.ok("premise - the float is on assistant-1's tab, and assistant-2's box is on another one", tabBefore === "assistant-1", tabBefore);
      const crossed = await press("Control+p", { reply: true, thread: P2 });
      const tabAfter = await page.evaluate(() => [...document.querySelectorAll("#as-tabs [data-as-tab]")].filter((b) => b.classList.contains("is-on")).map((b) => b.dataset.asTab).join());
      v.ok("Ctrl+P switches to the assistant whose box it lands in", !crossed.missed && crossed.box.thread === P2 && tabAfter === "assistant-2", JSON.stringify({ box: crossed.box, tabAfter }));
      v.ok("and that box is on screen in that tab", crossed.box.thread === P2 && crossed.box.visible === true, JSON.stringify(crossed.box));
      await shoot("06-switched-to-the-other-assistant.png");

      // ---- 5. the other chords still answer ---------------------------------------------------------------
      // The walk is two new branches in one listener. These presses are the chords that were already there, so a
      // branch that was widened by mistake is a red here rather than a surprise in the reader's hands. Each chord
      // is pressed with the caret on the page's own body: Ctrl+Shift+S refuses a caret inside a text field, and that
      // refusal is not this walk's to change.
      const blur = () => page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
      if (await floatHidden()) await page.keyboard.press("Control+Shift+a");
      v.ok("premise - the float is open before the chords below are pressed", (await floatHidden()) === false);
      await blur();
      await page.keyboard.press("Control+q");
      const searchBox = await page.evaluate(() => document.getElementById("as-search-q") === document.activeElement);
      v.ok("Ctrl+Q still lands in the turn search box", searchBox === true);
      await blur();
      await page.keyboard.press("Control+Shift+q");
      const hotBox = await page.evaluate(() => document.getElementById("ha-search-q") === document.activeElement);
      v.ok("Ctrl+Shift+Q still lands in the Hot Agent search box", hotBox === true);
      await blur();
      await page.keyboard.press("Control+Shift+s");
      const skillsBox = await page.evaluate(() => document.getElementById("skills-search") === document.activeElement);
      v.ok("Ctrl+Shift+S still lands in the skills filter", skillsBox === true);
      await blur();
      await page.keyboard.press("Control+Shift+a");
      v.ok("Ctrl+Shift+A still closes the float", (await floatHidden()) === true);
      await page.keyboard.press("Control+Shift+a");
      v.ok("and opens it again", (await floatHidden()) === false);

      // ---- 6. a stop that no longer resolves is skipped, not landed on ---------------------------------------
      // A fresh page whose ledger carries a dead key in front of a live one. The first press of the run is the
      // chord itself - nothing is clicked first - so the head is the dead stop and the walk has to step over it.
      const dead = await withPage(
        async ({ page: page2 }) => {
          await page2.goto(panel.base, { waitUntil: "domcontentloaded" });
          await page2.waitForSelector("#agents .project-head h2", { timeout: 45000, state: "attached" });
          await page2.click("#agents .project-head h2");
          await page2.waitForSelector(boardBox(A), { timeout: 20000 });
          const seeded = await ledger(page2);
          await page2.keyboard.press("Control+p");
          const at = await land(page2, { reply: true, thread: A }, 4000);
          return { seeded, missed: at.missed, box: at.box };
        },
        {
          initScript: `try { localStorage.setItem("wtgui.focusWalk", ${JSON.stringify(
            JSON.stringify([
              { key: "thread:fx-gone:reply", thread: "fx-gone", assistant: "", role: "reply" },
              { key: `thread:${A}:reply`, thread: A, assistant: "", role: "reply" },
            ]),
          )}); } catch (e) {}`,
        },
      );
      v.ok("premise - the page reads a ledger seeded with a stop that no longer resolves", Array.isArray(dead.seeded) && dead.seeded[0] === "thread:fx-gone:reply", JSON.stringify(dead.seeded));
      v.ok("and the press skips it, landing on the first box that still resolves", dead.missed === false && dead.box.thread === A && dead.box.visible === true, JSON.stringify(dead.box));

      // ---- 7. a reader who asked for less motion still gets the ring, and it does not animate -----------------
      // The sheet's reduced-motion rule keeps the mark and stops the movement: the flash stays a cue and stops being a
      // fade. Read in its own context, because the preference is a browser context option rather than page state.
      const calm = await withPage(
        async ({ page: page3 }) => {
          await page3.goto(panel.base, { waitUntil: "domcontentloaded" });
          await page3.waitForSelector("#agents .project-head h2", { timeout: 45000, state: "attached" });
          await page3.click("#agents .project-head h2");
          await page3.waitForSelector(boardBox(A), { timeout: 20000 });
          await page3.click("#job-prompt");
          await page3.keyboard.type("start");
          await page3.click(boardBox(A));
          await page3.keyboard.type("one");
          await page3.click(boardBox(B));
          await page3.keyboard.type("two");
          await page3.keyboard.press("Control+p");
          const at = await land(page3, { reply: true, thread: A });
          return { reduced: await page3.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches), missed: at.missed, flash: await flashOf(page3) };
        },
        { contextOptions: { reducedMotion: "reduce" } },
      );
      v.ok("premise - the page really is under a reduced-motion preference, and the press landed on agent-1's box", calm.reduced === true && calm.missed === false && calm.flash.onSelf === true, JSON.stringify(calm.flash));
      v.ok(
        "and the ring is drawn STILL - no animation, the same inset ring the keyframe starts from",
        calm.flash.animation === "none" && /rgb\(163, 113, 247\)/.test(calm.flash.boxShadow),
        JSON.stringify({ animation: calm.flash.animation, boxShadow: calm.flash.boxShadow }),
      );

      v.ok("no page error was raised by the run", errors.length === 0, errors.slice(0, 3).join(" | "));
      return { drawn };
    },
    { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  );
  if (!half) throw new Error("the browser half returned nothing");
  console.log(`screenshots: ${record.screenshots.length} in ${outDir}`);
} finally {
  await panel.stop();
  writeFileSync(path.join(outDir, "focus-walk.json"), JSON.stringify(record, null, 2), "utf8");
}

console.log(`\n${v.checks - v.failures}/${v.checks} checks passed`);
if (v.failures) process.exit(1);
console.log(`focus-walk: OK (record and captures in ${outDir}, sandbox ${keep ? dir : "removed"})`);
