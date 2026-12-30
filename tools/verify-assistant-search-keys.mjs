// The assistant header's search COUNT and its STEP keys, driven by the KEYBOARD ALONE, in a real browser at
// 1440x900.
//
// THE DEFECT THIS PROVES GONE. The header counted turns ("1 of 1") while the footer counted hits ("5 matched, 5
// displayed, in 1 turn"), so a filter that hit five rows of ONE turn printed two numbers that disagreed and the box
// looked broken. There is one count source now (public/core/search-count.js): the header divides the rows the
// keyboard steps, and the footer's "displayed" is that same number.
//
// WHAT IT ASSERTS, in the order a reader would meet it:
//
//   1. ONE COUNT SOURCE, FIVE ROWS IN ONE TURN. A filter that matches five rows of a single message reads
//      "1 of 5" beside the box and "5 hits matched, 5 displayed, in 1 turn" in the footer: the header's total and
//      the footer's displayed are the same five rows.
//   2. ONE PRESS, ONE MATCH. One Down moves to "2 of 5" and the bright mark moves from the prompt to the newest
//      console row inside that same message - not to another message, and not nowhere.
//   3. SHIFT GOES BACK. Shift+Up returns to "1 of 5", Shift+Down wraps backwards to "5 of 5", and Shift+Enter steps
//      backwards too. No arrow press scrolls the page.
//   4. FIVE TURNS READ THE SAME WAY. A filter that matches five separate messages reads "1 of 5" with
//      "5 hits matched, 5 displayed, in 5 turns", and a Down moves to the next message.
//   5. THE CAP KEEPS ITS AMBER. A filter that matches twelve rows of four turns shows ten rows: the header reads
//      "1 of 10", the footer "12 hits matched, 10 displayed, in 4 turns", and the count turns amber.
//   6. ENTER AND ESCAPE KEEP THEIR PROMISES. Enter opens the current match where it is (marks it, hides the list)
//      and does not step; Escape clears the filter and leaves the caret in the box.
//   7. THE CHORD IS HONOURED WHERE THE READER WRITES (row 1602). Ctrl+Q pressed with the caret in a card's reply
//      box, and in the board's own prompt field, lands in the search box with the filter it already holds SELECTED,
//      and the words being written are still in the box afterwards. Those two hosts used to be refused.
//   8. THE WORD IN VIEW (queue row 1603). Every arrow step brings the matched WORD into the band below the fixed
//      popover, centred; a match inside a folded call row opens THAT row and leaves the sibling folded; and Enter
//      lands on the word (centred, list closing) rather than on the turn's head.
//   9. ENTER BEFORE THE WALK. A filter that has just been typed and not stepped is stepped DOWN by Enter (and up by
//      Shift+Enter), with the list left up; once the walk has moved, Enter lands. A new query and a cleared box
//      reset that, so Enter steps again.
//  10. `mine` IS THE DEFAULT AND IT PERSISTS (2026-12-30, REVERSING 3.63.5). The chip boots pressed, a press
//      widens the corpus and writes the choice to this browser, and Ctrl+Q, a close-and-reopen and even a reload
//      leave the reader's choice alone. The open-reset 3.63.5 added is gone.
//
// HOW TO RUN:  node tools/verify-assistant-search-keys.mjs
//              node tools/verify-assistant-search-keys.mjs --out <dir>   (defaults to the committed asset dir)
//              node tools/verify-assistant-search-keys.mjs --keep         (leave the sandbox store behind)
//
// It boots THIS checkout's server.js on a free port with its own state directory and a SYNTHESIZED store - one turn
// with five matching rows, five turns with one matching row each, four turns that match in three fields - so the
// proof is the same on a machine that has never opened the panel. No live panel is touched. The SUBJECT of every
// check is a key press; the only pointer presses are the SETUP ones a reader also makes - putting the caret in the
// box a chord is about to be pressed from, which is how that box gets its words, and pressing the `mine` chip.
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
const outDir = argOf("out", path.join(ROOT, "docs", "assets", "assistant-search-count"));
const dir = argOf("dir", path.join(os.tmpdir(), "wag-assistant-search-count-sandbox"));
mkdirSync(outDir, { recursive: true });
mkdirSync(dir, { recursive: true });
const shot = (name) => path.join(outDir, name);

const fail = (msg) => {
  console.log(`FAIL  ${msg}`);
  process.exit(1);
};

// ---- the store ---------------------------------------------------------------------------------------------
// ONE_TURN: a single message whose prompt and four console rows all match ONE_TURN_FILTER. That is the defect's
// shape: five rows, one turn, and a count that used to read "1 of 1".
//
// FIVE_TURNS: five separate messages, one matching row each, so the same "1 of 5" must also be the five-turn case.
//
// CAPPED: four messages matching in their prompt, reply and console line - twelve rows for a ten-row list, which
// is what keeps the amber note honest.
const ONE_TURN_FILTER = "zephyr";
const FIVE_TURNS_FILTER = "quasar";
const CAPPED_FILTER = "common";
const BAND_FILTER = "beacon";
const THREAD = "panel-assistant";

const utc = (h, m, s = 0) => new Date(Date.UTC(2026, 10, 12, h, m, s)).toISOString();
const oneTurnAt = Date.parse(utc(12, 0, 0));
const line = (lid, text, at) => ({ kind: "tool", lid, text, at });

const ONE_TURN = {
  id: "zephyr-turn",
  thread: THREAD,
  turn: 10,
  origin: "assistant",
  status: "done",
  startedAt: utc(12, 0, 0),
  endedAt: utc(12, 4, 0),
  lastActiveAt: utc(12, 4, 0),
  prompt: `${ONE_TURN_FILTER} budget: keep the board quiet`,
  finalMessage: "the budget holds",
  // Four console rows, each with its own lid: the walk reads them in their own order (the order the card draws them),
  // which is the order the message reads on screen - the prompt, then z1 to z4.
  lines: [
    line("z1", `grep -n ${ONE_TURN_FILTER} routes/a.js`, oneTurnAt + 1000),
    line("z2", `rg -n ${ONE_TURN_FILTER} lib/b.js`, oneTurnAt + 2000),
    line("z3", `node tools/c.mjs ${ONE_TURN_FILTER}`, oneTurnAt + 3000),
    line("z4", `cat docs/${ONE_TURN_FILTER}.md`, oneTurnAt + 4000),
  ],
};
const FIVE_TURNS = [1, 2, 3, 4, 5].map((i) => ({
  id: `quasar-${i}`,
  thread: THREAD,
  turn: i,
  origin: "assistant",
  status: "done",
  startedAt: utc(9, i * 5, 0),
  endedAt: utc(9, i * 5 + 4, 0),
  lastActiveAt: utc(9, i * 5 + 4, 0),
  prompt: `${FIVE_TURNS_FILTER} request ${i}: check the queue`,
  finalMessage: `done ${i}`,
  lines: [line(`q${i}`, `echo done ${i}`, Date.parse(utc(9, i * 5 + 1, 0)))],
}));
const CAPPED = [1, 2, 3, 4].map((i) => ({
  id: `common-${i}`,
  thread: THREAD,
  turn: i,
  origin: "assistant",
  status: "done",
  startedAt: utc(8, i * 5, 0),
  endedAt: utc(8, i * 5 + 4, 0),
  lastActiveAt: utc(8, i * 5 + 4, 0),
  prompt: `${CAPPED_FILTER} step ${i}: read the board`,
  finalMessage: `${CAPPED_FILTER} reply ${i}: nothing to do`,
  lines: [line(`c${i}`, `grep ${CAPPED_FILTER} board.json`, Date.parse(utc(8, i * 5 + 1, 0)))],
}));
// BAND: one newest turn whose console is taller than the card, with a match high in it (b1), a match inside a
// folded tool group (b2) and a match near its end (b3). That is the reader's own shape: a long console, a card that
// shows one screen of it, and a hit the walk has to bring INTO that screen - which the old walk never did (it moved
// only the popover's list), and a hit behind a folded call row, which the old walk marked inside a `hidden` body.
//
// The three rows are FAR APART on purpose: b1 and b3 sit more than a band apart, so a step from one to the other is
// a step whose mark really does start off screen rather than one that was already in front of the reader.
const BAND_TURN = {
  id: "beacon-turn",
  thread: THREAD,
  turn: 30,
  origin: "assistant",
  status: "done",
  startedAt: utc(13, 0, 0),
  endedAt: utc(13, 6, 0),
  lastActiveAt: utc(13, 6, 0),
  prompt: "put the word in the band",
  finalMessage: "the band holds",
  lines: [
    // 16 filler rows above the first match: enough content that centring it is a scroll the card can actually make.
    ...Array.from({ length: 16 }, (_, i) => ({ kind: "raw", lid: `f${i}`, text: `filler row ${i} keeps the console tall`, at: Date.parse(utc(13, 0, 0)) + (10 + i) * 1000 })),
    { kind: "raw", lid: "b1", text: `${BAND_FILTER} one: high in the console, off screen at the bottom`, at: Date.parse(utc(13, 0, 0)) + 40 * 1000 },
    ...Array.from({ length: 3 }, (_, i) => ({ kind: "raw", lid: `g${i}`, text: `gap row ${i} above the folded call`, at: Date.parse(utc(13, 0, 0)) + (50 + i) * 1000 })),
    // ONE folded call row whose result carries the second match: the row the walk must open, and only it.
    { kind: "tool", lid: "c1", text: `⚡ terminal · cat docs/script-a.md`, at: Date.parse(utc(13, 0, 0)) + 60 * 1000 },
    { kind: "tool-out", lid: "r1", text: `  ↳ terminal · 0.40s`, at: Date.parse(utc(13, 0, 0)) + 61 * 1000 },
    { kind: "tool-out", lid: "b2", text: `${BAND_FILTER} two: inside the folded call row`, at: Date.parse(utc(13, 0, 0)) + 62 * 1000 },
    { kind: "tool-out", lid: "x1", text: "a result line with nothing to find", at: Date.parse(utc(13, 0, 0)) + 63 * 1000 },
    ...Array.from({ length: 4 }, (_, i) => ({ kind: "raw", lid: `h${i}`, text: `gap row ${i} between the two calls`, at: Date.parse(utc(13, 0, 0)) + (70 + i) * 1000 })),
    // A SECOND folded call row, with no match in it: the sibling the walk must leave exactly as it found it.
    { kind: "tool", lid: "c2", text: `⚡ read_file · lib/script-b.md`, at: Date.parse(utc(13, 0, 0)) + 80 * 1000 },
    { kind: "tool-out", lid: "r2", text: `  ↳ read_file · 0.20s`, at: Date.parse(utc(13, 0, 0)) + 81 * 1000 },
    { kind: "tool-out", lid: "x2", text: "this row matched nothing at all", at: Date.parse(utc(13, 0, 0)) + 82 * 1000 },
    ...Array.from({ length: 3 }, (_, i) => ({ kind: "raw", lid: `i${i}`, text: `gap row ${i} below the second call`, at: Date.parse(utc(13, 0, 0)) + (90 + i) * 1000 })),
    { kind: "raw", lid: "b3", text: `${BAND_FILTER} three: near the bottom of the console`, at: Date.parse(utc(13, 0, 0)) + 100 * 1000 },
    ...Array.from({ length: 4 }, (_, i) => ({ kind: "raw", lid: `j${i}`, text: `last row ${i} under the third match`, at: Date.parse(utc(13, 0, 0)) + (110 + i) * 1000 })),
  ],
};
const TURNS = [...CAPPED, ...FIVE_TURNS, ONE_TURN, BAND_TURN];
const jobsFile = { version: 3, savedAt: new Date().toISOString(), jobs: TURNS };
const assistantsFile = { version: 2, assistants: [{ id: "assistant-1", name: "Assistant #1", threadId: THREAD }] };
const logsDir = path.join(dir, "logs");
mkdirSync(logsDir, { recursive: true });
// Written every run, never merged: the sandbox exists to hold exactly this fixture.
writeFileSync(path.join(logsDir, "jobs.json"), JSON.stringify(jobsFile, null, 1), "utf8");
writeFileSync(path.join(logsDir, "assistants.json"), JSON.stringify(assistantsFile, null, 1), "utf8");

console.log(
  `store: ${TURNS.length} turns; ${ONE_TURN_FILTER} = 5 rows in 1 turn, ${FIVE_TURNS_FILTER} = 1 row in 5 turns, ${CAPPED_FILTER} = 12 rows in 4 turns, ${BAND_FILTER} = 3 rows in 1 long turn (${BAND_TURN.lines.length} console lines)`,
);

// ---- the browser -------------------------------------------------------------------------------------------
const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN: no playwright on this machine, so nothing was checked in a page");
  process.exit(2);
}

const panel = await startPanel({ root: ROOT, dir, keep });
const v = createVerifier();
const record = { viewport: "1440x900", filters: {}, steps: [], screenshots: [] };
try {
  const browserHalf = await withBrowser(
    async ({ page }) => {
      const errors = [];
      page.on("pageerror", (err) => errors.push(String(err?.message || err)));
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      const shoot = async (name) => {
        // Every shot carries the viewport it was taken at, the same convention docs/assets/<topic>/*-1440x900.png
        // uses: a picture with no size in its name cannot be compared with the next one.
        const p = shot(name.replace(/\.png$/, "-1440x900.png"));
        await page.screenshot({ path: p });
        record.screenshots.push(path.basename(p));
        return p;
      };
      const count = () =>
        page.evaluate(() => {
          const n = document.getElementById("as-search-n");
          const foot = document.querySelector("#as-search-pop .as-search-more");
          return {
            text: n.textContent.trim(),
            hidden: n.hidden,
            current: Number(n.dataset.searchCurrent),
            total: Number(n.dataset.searchTotal),
            matched: Number(n.dataset.searchMatched),
            displayed: Number(n.dataset.searchDisplayed),
            turns: Number(n.dataset.searchTurns),
            query: n.dataset.searchQuery,
            title: n.title,
            capped: n.classList.contains("is-capped"),
            amber: getComputedStyle(n).color,
            foot: foot ? foot.textContent.trim() : "",
            popHidden: document.getElementById("as-search-pop").hidden,
            rows: document.querySelectorAll("#as-search-pop [data-search-hit]").length,
          };
        });
      const footNums = (foot) => {
        const m = /^(\d+) hits? matched, (\d+) displayed, in (\d+) turns?/.exec(foot);
        return m ? { matched: Number(m[1]), displayed: Number(m[2]), turns: Number(m[3]) } : null;
      };
      // The bright mark, and the row it landed in: the prompt rides the turn's head, every console row is a
      // .jl[data-lid] line. "top" is the mark's screen position, so a step that did not move is a number that did
      // not change.
      const markSpot = () =>
        page.evaluate(() => {
          const turn = document.querySelector("#as-chat .turn.is-search-current");
          const mark = document.querySelector("#as-chat mark.as-search-mark.is-current");
          const row = mark ? mark.closest("[data-lid]") : null;
          const prompt = mark ? mark.closest(".turn-prompt-inline") : null;
          const curRow = document.querySelector("#as-chat .is-search-current-row");
          const curId = curRow ? (curRow.dataset.lid || (curRow.classList.contains("turn-prompt-inline") ? "prompt" : "?")) : null;
          const curRect = curRow ? curRow.getBoundingClientRect() : null;
          const r = mark ? mark.getBoundingClientRect() : curRect;
          return {
            turn: turn ? turn.dataset.turn : null,
            rings: document.querySelectorAll("#as-chat .turn.is-search-current").length,
            lid: row ? row.dataset.lid : null,
            prompt: Boolean(prompt),
            rowCurrent: curId,
            text: mark ? mark.textContent : null,
            top: r ? Math.round(r.top) : null,
            left: r ? Math.round(r.left) : null,
            marks: document.querySelectorAll("#as-chat mark.as-search-mark").length,
          };
        });
      const pageScroll = () => page.evaluate(() => window.scrollY);
      // The `mine` chip's own two attributes, read from the live page: the state the reader is told, and the words
      // that say which corpus the next read asks about.
      const OFF_TITLE = "search your own input only - every turn the store kept, not just the page on screen";
      const chipState = () =>
        page.evaluate(() => {
          const b = document.getElementById("as-search-scope");
          return { pressed: b ? b.getAttribute("aria-pressed") : null, title: b ? b.title : null };
        });
      const focus = () =>
        page.evaluate(() => {
          const el = document.activeElement;
          const input = document.getElementById("as-search-q");
          return {
            id: el ? el.id || "" : "",
            tag: el ? el.tagName : "",
            searchFocused: el === input,
            value: String(input?.value || ""),
            selStart: input ? input.selectionStart : null,
            selEnd: input ? input.selectionEnd : null,
          };
        });
      const waitCount = async (text, query) => {
        await page.waitForFunction(
          ({ want, q }) => {
            const n = document.getElementById("as-search-n");
            return Boolean(n && !n.hidden && n.textContent.trim() === want && n.dataset.searchQuery === q);
          },
          { want: text, q: query },
          { timeout: 15000 },
        );
        return count();
      };
      // The footer the page prints must be the module's own sentence, and its numbers must be the header's numbers.
      const agree = (label, c, want) => {
        const nums = footNums(c.foot);
        v.ok(`${label}: the footer reads "${want.foot}"`, c.foot === want.foot, c.foot);
        v.ok(
          `${label}: the header's total is the footer's displayed count`,
          c.total === nums?.displayed && c.displayed === nums?.displayed,
          JSON.stringify({ header: c.text, total: c.total, displayed: c.displayed, foot: c.foot }),
        );
        v.ok(
          `${label}: the footer's matched count is the answer's own`,
          nums?.matched === want.matched && c.matched === want.matched,
          JSON.stringify({ foot: nums, matched: c.matched }),
        );
        v.ok(
          `${label}: the footer names ${want.turns} matching turn${want.turns === 1 ? "" : "s"}`,
          nums?.turns === want.turns && c.turns === want.turns,
          JSON.stringify({ foot: nums, turns: c.turns }),
        );
        v.ok(`${label}: the header prints only "n of N"`, /^\d+ of \d+$/.test(c.text), c.text);
      };

      await page.goto(panel.base, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#btn-assistant", { timeout: 45000 });
      // The chip's default is read HERE, before any press of this run touches the bar: nothing below presses it
      // until section 12, so what that section compares against is the page's own served state.
      const bootChip = await chipState();

      // ---- 0. the panel, opened on the keyboard ------------------------------------------------------------------
      // A bare `a` is the documented way in (and the same keys handler Ctrl+Q lives in), so the run starts on the
      // keyboard rather than a click on the button. Nothing below clicks, focuses a locator or calls a page function
      // that acts: every subject is a key press.
      await page.keyboard.press("a");
      await page.waitForSelector("#assistant:not([hidden]) #as-chat [data-turn]", { timeout: 20000 });
      const drawn = await page.evaluate(() => [...document.querySelectorAll("#as-chat [data-turn]")].map((el) => el.dataset.turn));
      v.ok("the panel opened on the keyboard and drew its turns", drawn.length > 0, `${drawn.length} turns on screen`);

      // SECTIONS 1-11 READ EVERY FIELD, so the setup widens the corpus once: `mine` is the default now (this run's
      // section 13 owns that, and the served page and the boot read below are where its default is measured), and a
      // walk whose counts include console rows and replies cannot run under a corpus that holds only the reader's
      // typed prompts. This is the same press the reader makes; the choice it writes is put back by section 13.
      await page.click("#as-search-scope");
      const widenedForWalk = await chipState();
      v.ok(
        "the setup press widens the corpus the walk's own counts are read over",
        widenedForWalk.pressed === "false",
        JSON.stringify(widenedForWalk),
      );

      // ---- 1. Ctrl+Q lands in the box, and selects what it holds -------------------------------------------------
      await page.keyboard.press("Control+q");
      const landed = await focus();
      v.ok("Ctrl+Q focuses the search box", landed.searchFocused === true, `${landed.tag}#${landed.id}`);
      v.ok(
        "the box holds nothing yet, so nothing is selected",
        landed.value === "" && landed.selStart === 0 && landed.selEnd === 0,
        JSON.stringify(landed),
      );

      // ---- 2. five rows in ONE turn: 1 of 5, and the footer agrees ------------------------------------------------
      await page.keyboard.type(ONE_TURN_FILTER);
      const one = await waitCount("1 of 5", ONE_TURN_FILTER);
      const api = await (
        await fetch(`${panel.base}/api/assistant/search?q=${encodeURIComponent(ONE_TURN_FILTER)}&scope=all&limit=10&assistantId=assistant-1`)
      ).json();
      v.ok("the store answers five matching rows", api.matched === 5 && api.hits.length === 5, `${api.matched} matched, ${api.hits.length} hits over HTTP`);
      v.ok("the five rows belong to one turn", api.turns === 1, `${api.turns} turn`);
      agree("one turn", one, { foot: "5 hits matched, 5 displayed, in 1 turn", matched: 5, turns: 1 });
      v.ok("the count is not amber for a list that holds every match", one.capped === false, one.amber);
      const seeded = await markSpot();
      v.ok("the first row is the turn's prompt, before any press", seeded.turn === ONE_TURN.id && seeded.prompt === true && seeded.rings === 1, JSON.stringify(seeded));
      v.ok("the list shows all five rows, one per match", one.rows === 5, `${one.rows} rows`);
      record.filters.oneTurn = { text: one.text, foot: one.foot, matched: one.matched, turns: one.turns };
      await shoot("01-five-rows-in-one-turn-1-of-5.png");

      // ---- 3. one Down steps to 2 of 5, inside the SAME turn, and does not scroll the page ------------------------
      const beforeDown = await pageScroll();
      await page.keyboard.press("ArrowDown");
      const two = await waitCount("2 of 5", ONE_TURN_FILTER);
      const afterDown = await pageScroll();
      const stepped = await markSpot();
      v.ok("one Down reads 2 of 5", two.text === "2 of 5" && two.current === 2, `${two.text}, current ${two.current}`);
      v.ok("the press stayed inside the one turn", stepped.turn === ONE_TURN.id && stepped.rings === 1, JSON.stringify(stepped));
      v.ok("the highlight moved to the next console row of that turn, in reading order", stepped.rowCurrent === "z1" && stepped.prompt === false, JSON.stringify(stepped));
      v.ok("the mark moved on screen, rather than the count moving alone", stepped.top !== seeded.top, `prompt ${seeded.top}, row ${stepped.top}`);
      v.ok("one Down did not scroll the page", afterDown === beforeDown, `${beforeDown} -> ${afterDown}`);
      record.steps.push({ press: "ArrowDown", count: two.text, lid: stepped.lid, top: stepped.top });
      await shoot("02-down-2-of-5.png");

      // ---- 4. Shift+Up steps back to 1 of 5, and the mark returns to the prompt -----------------------------------
      const beforeUp = await pageScroll();
      await page.keyboard.press("Shift+ArrowUp");
      const backToOne = await waitCount("1 of 5", ONE_TURN_FILTER);
      const afterUp = await pageScroll();
      const backSpot = await markSpot();
      v.ok("Shift+Up reads 1 of 5 again", backToOne.text === "1 of 5" && backToOne.current === 1, backToOne.text);
      v.ok("Shift+Up put the highlight back on the prompt row", backSpot.prompt === true && backSpot.rowCurrent === "prompt", JSON.stringify(backSpot));
      v.ok("Shift+Up did not scroll the page", afterUp === beforeUp, `${beforeUp} -> ${afterUp}`);
      record.steps.push({ press: "Shift+ArrowUp", count: backToOne.text, lid: backSpot.lid, top: backSpot.top });
      await shoot("03-shift-up-back-to-1-of-5.png");

      // ---- 5. Shift+Down and Shift+Enter also go BACK (from the first row they wrap to the last) ------------------
      const beforeShiftDown = await pageScroll();
      await page.keyboard.press("Shift+ArrowDown");
      const wrappedBack = await waitCount("5 of 5", ONE_TURN_FILTER);
      const afterShiftDown = await pageScroll();
      const wrappedSpot = await markSpot();
      v.ok("Shift+Down steps backwards, wrapping to 5 of 5", wrappedBack.text === "5 of 5" && wrappedBack.current === 5, wrappedBack.text);
      v.ok("Shift+Down did not scroll the page", afterShiftDown === beforeShiftDown, `${beforeShiftDown} -> ${afterShiftDown}`);
      v.ok("Shift+Down wrapped backwards to the last row of the message", wrappedSpot.rowCurrent === "z4", JSON.stringify(wrappedSpot));
      await page.keyboard.press("Shift+Enter");
      const shiftEnter = await waitCount("4 of 5", ONE_TURN_FILTER);
      v.ok("Shift+Enter steps backwards too", shiftEnter.text === "4 of 5" && shiftEnter.current === 4, shiftEnter.text);
      // Back to the first row for the Enter check: two Downs from 4 of 5 (5 of 5, then the wrap).
      await page.keyboard.press("ArrowDown");
      await waitCount("5 of 5", ONE_TURN_FILTER);
      await page.keyboard.press("ArrowDown");
      const round = await waitCount("1 of 5", ONE_TURN_FILTER);
      v.ok("Down on the last row wraps to the first", round.text === "1 of 5" && round.current === 1, round.text);

      // ---- 6. Enter opens the current match where it is, and does not step ----------------------------------------
      const beforeEnter = await count();
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        (id) => Boolean(document.querySelector(`#as-chat .turn[data-turn="${id}"] mark.as-search-mark.is-current`)),
        ONE_TURN.id,
        { timeout: 8000 },
      );
      const opened = await count();
      const openedSpot = await markSpot();
      v.ok("Enter leaves the count where it was", opened.text === beforeEnter.text && opened.current === beforeEnter.current, `${beforeEnter.text} -> ${opened.text}`);
      v.ok("Enter gets the list out of the way", opened.popHidden === true);
      v.ok("Enter opens and marks the current match", openedSpot.turn === ONE_TURN.id && openedSpot.marks >= 1, JSON.stringify(openedSpot));

      // ---- 7. Escape clears the filter and leaves the caret IN the box -------------------------------------------
      await page.keyboard.press("Escape");
      const cleared = await count();
      const afterEscape = await focus();
      v.ok(
        "Escape empties the filter and hides the count",
        cleared.hidden === true && cleared.text === "" && afterEscape.value === "",
        JSON.stringify({ count: cleared.text, hidden: cleared.hidden, value: afterEscape.value }),
      );
      const escapeMarks = await page.evaluate(() => document.querySelectorAll("#as-chat mark.as-search-mark").length);
      v.ok("Escape clears the list and the highlight", cleared.popHidden === true && cleared.rows === 0 && escapeMarks === 0, `${cleared.rows} rows, ${escapeMarks} marks`);
      v.ok("Escape leaves the caret in the search box", afterEscape.searchFocused === true, `${afterEscape.tag}#${afterEscape.id}`);
      v.ok("Escape leaves the panel open", await page.evaluate(() => !document.getElementById("assistant").hidden));

      // ---- 8. the same 1 of 5 for FIVE turns, and one Down moves to the next message -----------------------------
      await page.keyboard.press("Control+q");
      await page.keyboard.type(FIVE_TURNS_FILTER);
      const five = await waitCount("1 of 5", FIVE_TURNS_FILTER);
      const fiveApi = await (
        await fetch(`${panel.base}/api/assistant/search?q=${encodeURIComponent(FIVE_TURNS_FILTER)}&scope=all&limit=10&assistantId=assistant-1`)
      ).json();
      v.ok("the store answers five matching rows in five turns", fiveApi.matched === 5 && fiveApi.turns === 5, `${fiveApi.matched} hits, ${fiveApi.turns} turns over HTTP`);
      agree("five turns", five, { foot: "5 hits matched, 5 displayed, in 5 turns", matched: 5, turns: 5 });
      const firstTurn = await markSpot();
      v.ok("the first match is the newest matching message", firstTurn.turn === "quasar-5" && firstTurn.prompt === true, JSON.stringify(firstTurn));
      record.filters.fiveTurns = { text: five.text, foot: five.foot, matched: five.matched, turns: five.turns };
      const beforeFiveDown = await pageScroll();
      await page.keyboard.press("ArrowDown");
      const secondTurn = await waitCount("2 of 5", FIVE_TURNS_FILTER);
      const fiveSpot = await markSpot();
      const afterFiveDown = await pageScroll();
      v.ok("one Down moves to 2 of 5 of the five messages", secondTurn.text === "2 of 5", secondTurn.text);
      v.ok("the press moved to the NEXT message", fiveSpot.turn === "quasar-4", JSON.stringify(fiveSpot));
      v.ok("the message press did not scroll the page", afterFiveDown === beforeFiveDown, `${beforeFiveDown} -> ${afterFiveDown}`);
      await shoot("04-five-turns-2-of-5.png");
      await page.keyboard.press("Shift+ArrowUp");
      const fiveBack = await waitCount("1 of 5", FIVE_TURNS_FILTER);
      const fiveBackSpot = await markSpot();
      v.ok("Shift+Up goes back to the first message", fiveBack.text === "1 of 5" && fiveBackSpot.turn === "quasar-5", JSON.stringify({ count: fiveBack.text, turn: fiveBackSpot.turn }));

      // ---- 9. the cap keeps its amber, and its two numbers still agree --------------------------------------------
      await page.keyboard.press("Control+q");
      await page.keyboard.type(CAPPED_FILTER);
      const capped = await waitCount("1 of 10", CAPPED_FILTER);
      const cappedApi = await (
        await fetch(`${panel.base}/api/assistant/search?q=${encodeURIComponent(CAPPED_FILTER)}&scope=all&limit=10&assistantId=assistant-1`)
      ).json();
      v.ok("the store matched more rows than the list shows", cappedApi.matched === 12 && cappedApi.hits.length === 10, `${cappedApi.matched} matched, ${cappedApi.hits.length} displayed`);
      agree("capped", capped, {
        foot: "12 hits matched, 10 displayed, in 4 turns - your own input is kept when the cap bites",
        matched: 12,
        turns: 4,
      });
      v.ok("the capped count is amber", capped.capped === true && capped.amber === "rgb(227, 179, 65)", `${capped.capped}, ${capped.amber}`);
      v.ok(
        "the header divides the ten rows the list holds, not the twelve it lost",
        capped.total === 10 && capped.rows === 10,
        JSON.stringify({ text: capped.text, total: capped.total, rows: capped.rows }),
      );
      record.filters.capped = { text: capped.text, foot: capped.foot, matched: capped.matched, turns: capped.turns };
      await shoot("05-capped-amber-1-of-10.png");

      // ---- 10. a Down pressed BEFORE the answer lands still steps the answer (no Enter, no second press) --------
      await page.keyboard.press("Control+q");
      await page.keyboard.type(ONE_TURN_FILTER);
      await page.keyboard.press("ArrowDown");
      const raced = await waitCount("1 of 5", ONE_TURN_FILTER);
      const racedSpot = await markSpot();
      v.ok(
        "a press before the answer lands on the first row, without Enter",
        raced.text === "1 of 5" && racedSpot.turn === ONE_TURN.id && racedSpot.prompt === true,
        JSON.stringify({ count: raced.text, spot: racedSpot }),
      );

      // ---- 11. Ctrl+Q is honoured from the fields the reader WRITES in --------------------------------------------
      // The two hosts the chord used to REFUSE (row 1602). The host is focused the way a reader focuses it - a press
      // in the box itself, which is also what fills it - and the SUBJECT of every check below is the chord pressed
      // after it: the caret must land in #as-search-q with the filter it already holds SELECTED, the press must be
      // reported handled rather than left to the browser, and the words being written must still be there after.
      const boxes = await page.evaluate(() => ({
        reply: Boolean(document.querySelector("#as-chat .reply-box")),
        prompt: Boolean(document.getElementById("job-prompt")),
      }));
      v.ok("the float draws a card's reply box", boxes.reply === true, JSON.stringify(boxes));
      v.ok("the board still carries its own prompt field", boxes.prompt === true, JSON.stringify(boxes));

      await page.click("#as-chat .reply-box");
      await page.keyboard.type("held words");
      await page.keyboard.press("Control+q");
      const fromReply = await focus();
      v.ok("Ctrl+Q from a card's reply box lands in the search box", fromReply.searchFocused === true, `${fromReply.tag}#${fromReply.id}`);
      v.ok(
        "and selects the filter the box already held",
        fromReply.value === ONE_TURN_FILTER && fromReply.selStart === 0 && fromReply.selEnd === ONE_TURN_FILTER.length,
        JSON.stringify(fromReply),
      );
      const keptReply = await page.evaluate(() => document.querySelector("#as-chat .reply-box")?.textContent || "");
      v.ok("the reply being written is not eaten", keptReply.includes("held words"), keptReply);

      await page.click("#job-prompt");
      await page.keyboard.type("a start prompt");
      await page.keyboard.press("Control+q");
      const fromPrompt = await focus();
      v.ok("Ctrl+Q from the board's prompt field lands in the search box", fromPrompt.searchFocused === true, `${fromPrompt.tag}#${fromPrompt.id}`);
      v.ok(
        "and selects the filter there too",
        fromPrompt.value === ONE_TURN_FILTER && fromPrompt.selStart === 0 && fromPrompt.selEnd === ONE_TURN_FILTER.length,
        JSON.stringify(fromPrompt),
      );
      const keptPrompt = await page.evaluate(() => document.getElementById("job-prompt")?.textContent || "");
      v.ok("the prompt being written is not eaten", keptPrompt.includes("a start prompt"), keptPrompt);

      // ---- 12. THE WORD IN VIEW: the band, the one fold, and Enter (queue row 1603) -------------------------------
      // THE DEFECT. The walk marked the hit and moved only the popover's list, so a match below the card's own
      // viewport was marked where nobody could read it; a match inside a folded tool group was marked inside a
      // `hidden` body; and Enter centred the turn rather than the word. The three checks below are the reader's three
      // decisions, each measured on the live page: the band is this verifier's own arithmetic over the measured
      // rects, so a page that got it wrong cannot pass by agreeing with itself.
      const bandOf = (g) => {
        if (!g.box) return null;
        let top = g.box.top;
        if (g.pop && g.pop.bottom > top && g.pop.bottom < g.box.bottom) top = g.pop.bottom;
        return { top, bottom: g.box.bottom, centre: (top + g.box.bottom) / 2 };
      };
      const markCentre = (rect) => (rect ? (rect.top + rect.bottom) / 2 : null);
      const inBand = (g, rect) => {
        const b = bandOf(g);
        if (!b || !rect) return false;
        const c = markCentre(rect);
        return c >= b.top - 0.5 && c <= b.bottom + 0.5;
      };
      const centredAt = (g, rect, tol = 2) => {
        const b = bandOf(g);
        if (!b || !rect) return false;
        return Math.abs(markCentre(rect) - b.centre) <= tol;
      };
      // Everything one press can be judged by: the count, the card's own scroller, the popover, the mark, the three
      // rows the walk is meant to reach and the fold each call row is in.
      const bandView = () =>
        page.evaluate(() => {
          const pop = document.getElementById("as-search-pop");
          const box = document.querySelector("#as-chat > .job > .job-body");
          const mark = document.querySelector("#as-chat mark.as-search-mark.is-current");
          const br = box ? box.getBoundingClientRect() : null;
          const pr = pop && !pop.hidden ? pop.getBoundingClientRect() : null;
          const mr = mark ? mark.getBoundingClientRect() : null;
          const rowOf = (lid) => {
            const el = document.querySelector(`#as-chat [data-lid="${lid}"]`);
            const r = el ? el.getBoundingClientRect() : null;
            return r ? { top: r.top, bottom: r.bottom, height: r.height } : null;
          };
          const n = document.getElementById("as-search-n");
          return {
            text: n.textContent.trim(),
            current: Number(n.dataset.searchCurrent),
            popHidden: pop ? pop.hidden : null,
            box: br ? { top: br.top, bottom: br.bottom, scrollTop: Math.round(box.scrollTop), max: Math.round(box.scrollHeight - box.clientHeight) } : null,
            pop: pr ? { top: pr.top, bottom: pr.bottom } : null,
            mark: mr
              ? {
                  top: mr.top,
                  bottom: mr.bottom,
                  height: mr.height,
                  text: mark.textContent,
                  lid: mark.closest("[data-lid]") ? mark.closest("[data-lid]").dataset.lid : null,
                }
              : null,
            rows: { b1: rowOf("b1"), b2: rowOf("b2"), b3: rowOf("b3") },
            folds: [...document.querySelectorAll("#as-chat .tgrp-call")].map((call) => ({
              holds: [...call.querySelectorAll("[data-lid]")].map((r) => r.dataset.lid),
              open: !call.querySelector(":scope > .tgrp-out").hidden,
            })),
            pageY: Math.round(window.scrollY),
            marks: document.querySelectorAll("#as-chat mark.as-search-mark").length,
          };
        });
      const openFoldHolding = (g, lid) => (g.folds.find((f) => f.holds.includes(lid)) || {}).open;

      // The first read of the long turn: three matching rows, the first of them the console's high one.
      await page.keyboard.press("Control+q");
      await page.keyboard.type(BAND_FILTER);
      const bandFirst = await waitCount("1 of 3", BAND_FILTER);
      const seed = await bandView();
      v.ok("the long turn answers three matching rows", bandFirst.text === "1 of 3" && bandFirst.current === 1, bandFirst.text);
      v.ok("the seeded match is the console's HIGH row", seed.mark && seed.mark.lid === "b1", JSON.stringify(seed.mark));
      v.ok(
        "and the answer marks it OFF SCREEN - outside the band the reader can read, which is the defect's premise",
        !inBand(seed, seed.mark),
        JSON.stringify({ mark: seed.mark, band: bandOf(seed), box: seed.box }),
      );
      await shoot("06-band-seeded-off-screen.png");

      // (2) THE ONE FOLD. The first Down steps into the match inside a folded call row. Exactly that row opens: its
      // own `.tgrp-out` (and the box inside it), and the sibling call row is left exactly as the reader folded it.
      const beforeFold = await bandView();
      await page.keyboard.press("ArrowDown");
      const bandTwo = await waitCount("2 of 3", BAND_FILTER);
      const folded = await bandView();
      v.ok("one Down steps to the folded row's match", bandTwo.text === "2 of 3" && folded.mark && folded.mark.lid === "b2", JSON.stringify({ count: bandTwo.text, mark: folded.mark }));
      v.ok(
        "the folded call row was SHUT before the press",
        openFoldHolding(beforeFold, "b2") === false,
        JSON.stringify(beforeFold.folds),
      );
      v.ok(
        "the step UNFOLDS the row holding the match",
        openFoldHolding(folded, "b2") === true,
        JSON.stringify(folded.folds),
      );
      v.ok(
        "and leaves the sibling call row folded exactly as it was",
        openFoldHolding(folded, "x2") === false,
        JSON.stringify(folded.folds),
      );
      v.ok("the match now has a box on screen", Boolean(folded.mark && folded.mark.height > 0), JSON.stringify(folded.mark));
      v.ok("the word is inside the band below the popover", inBand(folded, folded.mark), JSON.stringify({ mark: folded.mark, band: bandOf(folded) }));
      v.ok("and it is centred there", centredAt(folded, folded.mark), JSON.stringify({ mark: folded.mark, band: bandOf(folded) }));
      await shoot("07-band-folded-row-opened.png");

      // (1) THE BAND on a step whose mark starts off screen: the walk goes to the low row, then wraps back up to the
      // high one - a jump of more than a band, so the high mark really is out of sight before the press.
      await page.keyboard.press("ArrowDown");
      await waitCount("3 of 3", BAND_FILTER);
      const atLow = await bandView();
      const beforeWrap = await pageScroll();
      await page.keyboard.press("ArrowDown");
      const wrapped = await waitCount("1 of 3", BAND_FILTER);
      const afterWrap = await pageScroll();
      const atHigh = await bandView();
      v.ok("the wrap lands on the high row again", wrapped.text === "1 of 3" && atHigh.mark && atHigh.mark.lid === "b1", JSON.stringify({ count: wrapped.text, mark: atHigh.mark }));
      v.ok(
        "that mark was OFF SCREEN before the press - outside the band, above the card",
        Boolean(atLow.rows.b1 && !inBand(atLow, atLow.rows.b1)),
        JSON.stringify({ row: atLow.rows.b1, band: bandOf(atLow) }),
      );
      v.ok(
        "the arrow step brings the WORD itself into the band",
        inBand(atHigh, atHigh.mark),
        JSON.stringify({ mark: atHigh.mark, band: bandOf(atHigh) }),
      );
      v.ok(
        "centred in that band, not against an edge of it",
        centredAt(atHigh, atHigh.mark),
        JSON.stringify({ mark: atHigh.mark, band: bandOf(atHigh) }),
      );
      v.ok("the mark is a drawn word, not a hidden one", Boolean(atHigh.mark && atHigh.mark.height > 0), JSON.stringify(atHigh.mark));
      v.ok("the press moved the card, never the page", afterWrap === beforeWrap, `${beforeWrap} -> ${afterWrap}`);
      await shoot("08-band-step-brings-the-word.png");

      // (3) ENTER LANDS ON THE WORD. A fresh page puts every fold back the way a reader leaves it after a reload, so
      // the Enter cases below meet the same shut call row the arrow cases did.
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("#btn-assistant", { timeout: 45000 });
      await page.keyboard.press("a");
      await page.waitForSelector("#assistant:not([hidden]) #as-chat [data-turn]", { timeout: 20000 });
      await page.keyboard.press("Control+q");
      await page.keyboard.type(BAND_FILTER);
      const fresh = await waitCount("1 of 3", BAND_FILTER);
      const freshView = await bandView();
      v.ok("a fresh page reads the filter from its first row", fresh.text === "1 of 3", fresh.text);
      v.ok("with the folded call row shut again", openFoldHolding(freshView, "b2") === false, JSON.stringify(freshView.folds));

      // ENTER BEFORE THE WALK HAS MOVED is the walk's first press: one row down, and the list stays up.
      await page.keyboard.press("Enter");
      const steppedByEnter = await waitCount("2 of 3", BAND_FILTER);
      const afterEnterStep = await bandView();
      v.ok(
        "Enter before any step moves the walk one row DOWN, exactly like ArrowDown",
        steppedByEnter.text === "2 of 3" && steppedByEnter.current === 2,
        steppedByEnter.text,
      );
      v.ok("and leaves the list up, because it stepped rather than landed", afterEnterStep.popHidden === false, JSON.stringify({ popHidden: afterEnterStep.popHidden }));

      // ENTER AFTER THE WALK HAS MOVED lands on the word: the fold opens, the word is centred, the list closes.
      await page.keyboard.press("Enter");
      await page.waitForFunction(
        () => document.getElementById("as-search-pop").hidden === true,
        null,
        { timeout: 8000 },
      );
      const entered = await bandView();
      const afterEnter = await count();
      v.ok("Enter after a step lands on the current match and does not move the count", afterEnter.text === "2 of 3", afterEnter.text);
      v.ok("Enter gets the list out of the way", entered.popHidden === true);
      v.ok("Enter opens the fold that hides the word", openFoldHolding(entered, "b2") === true, JSON.stringify(entered.folds));
      v.ok("and marks the word where the reader can read it", Boolean(entered.mark && entered.mark.height > 0 && entered.mark.lid === "b2"), JSON.stringify(entered.mark));
      v.ok(
        "the WORD is centred in the card (the list has closed, so the band is the whole card)",
        centredAt(entered, entered.mark),
        JSON.stringify({ mark: entered.mark, band: bandOf(entered) }),
      );
      await shoot("09-enter-centres-the-word.png");

      // A NEW QUERY RESETS THE WALK: Enter steps again, rather than landing on the row the last query left.
      await page.keyboard.press("Control+q");
      await page.keyboard.type(BAND_FILTER);
      await waitCount("1 of 3", BAND_FILTER);
      await page.keyboard.press("Enter");
      const afterNewQuery = await waitCount("2 of 3", BAND_FILTER);
      const afterNewView = await bandView();
      v.ok("a new query resets the walk: Enter steps it again", afterNewQuery.text === "2 of 3", afterNewQuery.text);
      v.ok("and the list is still up", afterNewView.popHidden === false, JSON.stringify({ popHidden: afterNewView.popHidden }));

      // CLEARING THE BOX RESETS IT TOO: Escape, the same filter again, and Enter steps once more.
      await page.keyboard.press("Escape");
      await page.keyboard.type(BAND_FILTER);
      await waitCount("1 of 3", BAND_FILTER);
      await page.keyboard.press("Enter");
      const afterEscapeQuery = await waitCount("2 of 3", BAND_FILTER);
      const afterEscapeView = await bandView();
      v.ok("clearing the box resets the walk too: Enter steps it again", afterEscapeQuery.text === "2 of 3", afterEscapeQuery.text);
      v.ok("and the list is still up", afterEscapeView.popHidden === false, JSON.stringify({ popHidden: afterEscapeView.popHidden }));

      // ---- 14. `mine` is the default, and the reader's choice persists (this REVERSES 3.63.5) -------------------
      // The chip boots PRESSED (the served markup, read at the top of this run), a press narrows the corpus back to
      // `mine` and writes the choice to this browser, and neither Ctrl+Q nor a close-and-reopen nor a reload takes it
      // back. There is no open-reset any more: the scope is the reader's, not a session's.
      const ON_SCOPE_TITLE = "searching your own input only - press for every field";
      const OFF_SCOPE_TITLE = "search your own input only - every turn the store kept, not just the page on screen";
      v.ok("the `mine` chip is PRESSED as the page boots", bootChip.pressed === "true", JSON.stringify(bootChip));
      v.ok("and its title speaks the narrowed corpus", bootChip.title === ON_SCOPE_TITLE, String(bootChip.title));

      await page.click("#as-search-scope");
      const narrowedAgain = await chipState();
      v.ok("a press narrows the corpus back to `mine`, and the chip presses", narrowedAgain.pressed === "true", JSON.stringify(narrowedAgain));
      v.ok("and the title names the narrowed read", /^searching your own input only/.test(String(narrowedAgain.title)), String(narrowedAgain.title));
      const storedScope = await page.evaluate(() => {
        try {
          return localStorage.getItem("wtgui.searchScope");
        } catch {
          return "unreadable";
        }
      });
      v.ok("the choice is written to this browser", storedScope === "input", String(storedScope));

      await page.keyboard.press("Control+q");
      const afterChordScope = await chipState();
      v.ok(
        "Ctrl+Q leaves the reader's scope alone",
        afterChordScope.pressed === "true" && afterChordScope.title === ON_SCOPE_TITLE,
        JSON.stringify(afterChordScope),
      );

      // The caret is in the search box, where Escape means "clear the filter" and stays. Focus the chip first - a
      // setup step, not the subject - so this Escape is the panel's own and closes the float.
      await page.focus("#as-search-scope");
      await page.keyboard.press("Escape");
      v.ok(
        "the caret was in the float, so Escape closed it",
        await page.evaluate(() => document.getElementById("assistant").hidden === true),
      );
      await page.keyboard.press("a");
      await page.waitForSelector("#assistant:not([hidden])", { timeout: 10000 });
      const reopenedScope = await chipState();
      v.ok(
        "reopening the float keeps the reader's choice instead of resetting it",
        reopenedScope.pressed === "true" && reopenedScope.title === ON_SCOPE_TITLE,
        JSON.stringify(reopenedScope),
      );

      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("#btn-assistant", { timeout: 45000 });
      await page.keyboard.press("a");
      await page.waitForSelector("#assistant:not([hidden])", { timeout: 20000 });
      const afterReloadScope = await chipState();
      v.ok(
        "a reload reads the choice back out of this browser",
        afterReloadScope.pressed === "true" && afterReloadScope.title === ON_SCOPE_TITLE,
        JSON.stringify(afterReloadScope),
      );

      await page.click("#as-search-scope");
      const widenedAgain = await chipState();
      v.ok("a press widens the corpus and the chip unpaints", widenedAgain.pressed === "false" && widenedAgain.title === OFF_SCOPE_TITLE, JSON.stringify(widenedAgain));
      const storedAgain = await page.evaluate(() => {
        try {
          return localStorage.getItem("wtgui.searchScope");
        } catch {
          return "unreadable";
        }
      });
      v.ok("and the widening is written back too", storedAgain === "all", String(storedAgain));

      // ---- 13. no page error came from any of it ------------------------------------------------------------------
      v.ok("no page error was raised by the run", errors.length === 0, errors.slice(0, 3).join(" | "));
      return { drawn, one, two, backToOne, wrappedBack, shiftEnter, round, five, capped };
    },
    { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  );
  if (!browserHalf) fail("the browser half returned nothing");
  console.log(`screenshots: ${record.screenshots.length} in ${outDir}`);
} finally {
  await panel.stop();
  writeFileSync(path.join(outDir, "assistant-search-count.json"), JSON.stringify(record, null, 2), "utf8");
}

console.log(`\n${v.checks - v.failures}/${v.checks} checks passed`);
if (v.failures) process.exit(1);
console.log(`assistant-search-keys: OK (screenshots in ${outDir}, sandbox ${keep ? dir : "removed"})`);
