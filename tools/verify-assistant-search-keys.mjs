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
//   6. ENTER STEPS, AND ONLY A CLICK LANDS (queue row 1605, REVERSING 3.63.8). Three Enters walk 1, 2, 3 of 5, 4 of 5
//      with the popover still up and the card on the same message every time; Shift+Enter walks back; Escape clears
//      the filter and leaves the caret in the box. A click on a result row still lands (the list closes, the word is
//      centred in the whole card), because that is the one landing the reader kept.
//   7. THE CHORD IS HONOURED WHERE THE READER WRITES (row 1602). Ctrl+Q pressed with the caret in a card's reply
//      box, and in the board's own prompt field, lands in the search box with the filter it already holds SELECTED,
//      and the words being written are still in the box afterwards. Those two hosts used to be refused.
//   8. THE WORD IN VIEW (queue row 1603). Every arrow step brings the matched WORD into the band below the fixed
//      popover, centred; a match inside a folded call row opens THAT row and leaves the sibling folded; and an Enter
//      does the same as it steps, because Enter is a step.
//   9. THE CARD MOVES WITH EVERY STEP (row 1605). A step whose hit lives on ANOTHER PAGE of the card pages the
//      card and keeps the word in the band - after Down, Up, Enter and Shift+Enter - and a step whose hit belongs to
//      ANOTHER ASSISTANT switches that assistant's tab and places the word in that card. The card never stays where
//      it was while only the list moves.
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
import { captureDir } from "./capture-dir.mjs";

const argv = process.argv.slice(2);
const argOf = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const keep = argv.includes("--keep");
const outDir = argOf("out", captureDir("assistant-search-count", "docs/assets/assistant-search-count"));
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
const SECOND_FILTER = "tundra";
const THREAD = "panel-assistant";
const SECOND_THREAD = "panel-assistant-2";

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
// SECOND: two turns of the SECOND assistant's own thread, the only holders of `tundra`. One Down has to switch the
// panel to that assistant's tab AND put the word in that card's band - the step the reader reported as "the list
// moves and the card never does".
const SECOND_TURNS = [1, 2].map((i) => ({
  id: `tundra-${i}`,
  thread: SECOND_THREAD,
  turn: i,
  origin: "assistant",
  status: "done",
  startedAt: utc(10, i * 5, 0),
  endedAt: utc(10, i * 5 + 4, 0),
  lastActiveAt: utc(10, i * 5 + 4, 0),
  prompt: `${SECOND_FILTER} request ${i}: only the second assistant holds this`,
  finalMessage: `done ${i}`,
  lines: [line(`t${i}`, `echo step ${i} on the second assistant`, Date.parse(utc(10, i * 5 + 1, 0)))],
}));
const TURNS = [...CAPPED, ...FIVE_TURNS, ONE_TURN, BAND_TURN, ...SECOND_TURNS];
const jobsFile = { version: 3, savedAt: new Date().toISOString(), jobs: TURNS };
const assistantsFile = {
  version: 2,
  assistants: [
    { id: "assistant-1", name: "Assistant #1", threadId: THREAD },
    // A SECOND assistant, for the step that crosses tabs (row 1605). Its two turns are the only holders of
    // `tundra`, so the filter cannot reach Assistant #1's card and the tab switch is the only way to the word.
    { id: "assistant-2", name: "Assistant #2", threadId: SECOND_THREAD },
  ],
};
const logsDir = path.join(dir, "logs");
mkdirSync(logsDir, { recursive: true });
// Written every run, never merged: the sandbox exists to hold exactly this fixture.
writeFileSync(path.join(logsDir, "jobs.json"), JSON.stringify(jobsFile, null, 1), "utf8");
writeFileSync(path.join(logsDir, "assistants.json"), JSON.stringify(assistantsFile, null, 1), "utf8");

console.log(
  `store: ${TURNS.length} turns on two assistants; ${ONE_TURN_FILTER} = 5 rows in 1 turn, ${FIVE_TURNS_FILTER} = 1 row in 5 turns, ${CAPPED_FILTER} = 12 rows in 4 turns, ${BAND_FILTER} = 3 rows in 1 long turn (${BAND_TURN.lines.length} console lines), ${SECOND_FILTER} = 2 rows on Assistant #2`,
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
      // The row the walk is standing on, WAITED FOR: the card can repaint between the count and the row's amber edge
      // (a fold that just opened, a console that was re-laid), and a verifier that reads the paint must wait for it
      // rather than sleep. A row that never appears still reads null, so the check that wants it fails by name.
      const rowSpot = async (timeout = 3000) => {
        try {
          await page.waitForFunction(() => Boolean(document.querySelector("#as-chat .is-search-current-row")), null, { timeout });
        } catch {
          /* no row edge at all: markSpot answers what is there and the assertion says so */
        }
        return markSpot();
      };
      // EVERYTHING ONE STEP'S CARD CAN BE JUDGED BY, for either assistant's pane. `chat` is the pane's own id
      // (`as-chat` for #1, `as-chat-2` for #2, per public/assistant.js `paneIdFor`): whose tab is on, which thread the
      // card draws, which page of turns it is showing (the pager's own title), the ringed turn, the marked word, the
      // card's own scroll, and whether that word's centre is inside the band the popover leaves. The band is this
      // verifier's arithmetic over the measured rects, so a page that got it wrong cannot pass by agreeing with itself.
      const cardView = (chat = "as-chat") =>
        page.evaluate((chatId) => {
          const host = document.getElementById(chatId);
          const pop = document.getElementById("as-search-pop");
          const n = document.getElementById("as-search-n");
          const card = host ? host.querySelector(".job") : null;
          const body = host ? host.querySelector(".job > .job-body") : null;
          const pager = card ? card.querySelector(".turn-pager") : null;
          const turn = host ? host.querySelector(".turn.is-search-current") : null;
          const mark = host ? host.querySelector("mark.as-search-mark.is-current") : null;
          const box = body ? body.getBoundingClientRect() : null;
          const pr = pop && !pop.hidden ? pop.getBoundingClientRect() : null;
          const mr = mark ? mark.getBoundingClientRect() : null;
          const bandTop = box ? (pr && pr.bottom > box.top && pr.bottom < box.bottom ? pr.bottom : box.top) : null;
          const tabs = [...document.querySelectorAll("#as-tabs [data-as-tab]")];
          const centre = mr ? (mr.top + mr.bottom) / 2 : null;
          return {
            tab: tabs.filter((b) => b.classList.contains("is-on")).map((b) => b.dataset.asTab),
            view: (() => {
              try {
                return JSON.parse(localStorage.getItem("wm.assistantView") || "null");
              } catch {
                return null;
              }
            })(),
            thread: card ? card.dataset.thread : null,
            pager: pager ? pager.getAttribute("title") : null,
            turn: turn ? turn.dataset.turn : null,
            rings: host ? host.querySelectorAll(".turn.is-search-current").length : 0,
            markText: mark ? mark.textContent : null,
            markTop: mr ? Math.round(mr.top) : null,
            scrollTop: body ? Math.round(body.scrollTop) : null,
            atTop: body ? body.scrollTop <= 0 : null,
            boxTop: box ? Math.round(box.top) : null,
            bandTop: bandTop == null ? null : Math.round(bandTop),
            inBand: Boolean(box && centre != null && centre >= bandTop - 0.5 && centre <= box.bottom + 0.5),
            popHidden: pop ? pop.hidden : null,
            count: n ? n.textContent.trim() : "",
            current: n ? Number(n.dataset.searchCurrent) : 0,
            total: n ? Number(n.dataset.searchTotal) : 0,
            rows: pop ? [...pop.querySelectorAll("[data-search-hit]")].map((r) => r.dataset.assistant || "") : [],
          };
        }, chat);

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
      // THE BAND, WAITED FOR. A press's placement can land a frame after its count (a call row the press opens grows
      // its body in that frame), so a read of the band waits for the paint the reader actually sees rather than
      // sleeping on a number. A word that never lands in the band answers the last reading, and the check that wants
      // it fails by name. The top-of-card case is part of the wait: a card already at its top cannot bring a word
      // lower, and that is the one honest way for a mark to sit above the band.
      const bandSettled = async (timeout = 3000) => {
        try {
          await page.waitForFunction(
            () => {
              const host = document.getElementById("as-chat");
              const pop = document.getElementById("as-search-pop");
              const body = host ? host.querySelector(".job > .job-body") : null;
              const mark = host ? host.querySelector("mark.as-search-mark.is-current") : null;
              const turn = host ? host.querySelector(".turn.is-search-current") : null;
              const target = mark || turn;
              if (!body || !target) return false;
              const box = body.getBoundingClientRect();
              const r = target.getBoundingClientRect();
              const pr = pop && !pop.hidden ? pop.getBoundingClientRect() : null;
              const bandTop = pr && pr.bottom > box.top && pr.bottom < box.bottom ? pr.bottom : box.top;
              const centre = (r.top + r.bottom) / 2;
              const inBand = Boolean(mark) && centre >= bandTop - 0.5 && centre <= box.bottom + 0.5;
              const clampedTop = Boolean(mark) && body.scrollTop <= 0 && r.top >= box.top - 0.5;
              return inBand || clampedTop;
            },
            null,
            { timeout },
          );
        } catch {
          /* the word is not in the band: bandView answers what is there, and the assertion reads it */
        }
        return bandView();
      };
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
      // A WAIT THAT DOES NOT ABORT THE RUN. The walk's own checks are the subject: a press that lands where a step was
      // expected is a FAILED check to print - with the count it actually left and whether the list is still up - not a
      // reason to stop before the rest of the walk is measured. `missed` is the verifier's own note that the wait ran
      // out, and the check that reads it fails by name.
      const settled = async (text, query, timeout = 6000) => {
        let missed = false;
        try {
          await page.waitForFunction(
            ({ want, q }) => {
              const n = document.getElementById("as-search-n");
              return Boolean(n && !n.hidden && n.textContent.trim() === want && n.dataset.searchQuery === q);
            },
            { want: text, q: query },
            { timeout },
          );
        } catch {
          missed = true;
        }
        return { ...(await count()), missed };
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

      // ---- 6. ENTER STEPS FORWARD ON EVERY PRESS, AND THE LIST STAYS UP (row 1605, REVERSING 3.63.8) ------------
      // THE READER'S BUG, as measured on 3.63.8: the first Enter stepped the walk and set a flag, the second Enter
      // answered "land" - it landed on the row it was already standing on and closed the popover, so the third result
      // could never be reached from the keyboard. Three Enters now walk 2, 3, 4 of 5 with the popover still up and
      // the card on the same message; Shift+Enter steps back; nothing here lands.
      const enterWalk = [];
      for (const want of ["2 of 5", "3 of 5", "4 of 5"]) {
        await page.keyboard.press("Enter");
        const at = await settled(want, ONE_TURN_FILTER);
        const spot = await rowSpot();
        const seen = await cardView();
        v.ok(`Enter steps to ${want}`, at.missed === false && at.text === want && at.current === Number(want[0]), at.text);
        v.ok(`${want}: the popover is STILL OPEN (Enter never lands and never closes it)`, seen.popHidden === false, JSON.stringify({ popHidden: seen.popHidden }));
        v.ok(
          `${want}: the card stays on the same message - the walk moved, the card did not switch`,
          spot.turn === ONE_TURN.id && seen.thread === THREAD && seen.tab.join() === "assistant-1",
          JSON.stringify({ turn: spot.turn, thread: seen.thread, tab: seen.tab }),
        );
        enterWalk.push({
          press: "Enter",
          count: at.text,
          row: spot.rowCurrent,
          scrollTop: seen.scrollTop,
        });
      }
      v.ok(
        "three Enters walked 2, 3 then 4 of 5 - the press that used to land on 2 and close the list",
        enterWalk.map((s) => s.count).join(" > ") === "2 of 5 > 3 of 5 > 4 of 5",
        JSON.stringify(enterWalk.map((s) => s.count)),
      );
      v.ok(
        "and every Enter moved the highlight to the next row of that one message",
        enterWalk.map((s) => s.row).join(",") === "z1,z2,z3",
        JSON.stringify(enterWalk.map((s) => s.row)),
      );
      record.steps.push(...enterWalk);
      await shoot("03b-three-enters-2-3-4-of-5.png");

      // Shift+Enter is the walk's step BACK, with the same list still up and the same card.
      await page.keyboard.press("Shift+Enter");
      const backByShiftEnter = await settled("3 of 5", ONE_TURN_FILTER);
      const backEnterSpot = await rowSpot();
      const backEnterView = await cardView();
      v.ok("Shift+Enter steps back to 3 of 5", backByShiftEnter.missed === false && backByShiftEnter.text === "3 of 5" && backByShiftEnter.current === 3, backByShiftEnter.text);
      v.ok(
        "Shift+Enter leaves the list up and the card where it is",
        backEnterView.popHidden === false && backEnterSpot.rowCurrent === "z2" && backEnterSpot.turn === ONE_TURN.id,
        JSON.stringify({ popHidden: backEnterView.popHidden, row: backEnterSpot.rowCurrent, turn: backEnterSpot.turn }),
      );
      record.steps.push({ press: "Shift+Enter", count: backByShiftEnter.text, row: backEnterSpot.rowCurrent });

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

      // ---- 8b. THE CARD PAGES AND SCROLLS WITH THE WALK (row 1605) ------------------------------------------------
      // The five quasar turns are five matches and they do not all live on one page of the card: quasar-5, -4 and -3
      // are on the newest page (the card opens there), and quasar-2 and -1 are on the page before it. A step across
      // that line has to PAGE the card - a different slice of turns, its own scroller, the word in the band - instead
      // of leaving the transcript where it was while only the popover's list moved. Every key is exercised (Down and
      // Up on same-page steps, Enter twice across the line and once on a same-page step, Shift+Enter across it), and
      // each press must leave the word inside the band below the open list.
      const crossWalk = [];
      const stepCard = async (key, want, { crosses = false } = {}) => {
        const before = await cardView();
        await page.keyboard.press(key);
        const at = await settled(want, FIVE_TURNS_FILTER);
        await bandSettled();
        const after = await cardView();
        const turnId = `quasar-${6 - Number(want[0])}`;
        v.ok(`${key} to ${want}: the count moves`, at.missed === false && at.text === want && at.current === Number(want[0]), at.text);
        v.ok(`${key} to ${want}: the popover stays open`, after.popHidden === false, JSON.stringify({ popHidden: after.popHidden }));
        v.ok(
          `${key} to ${want}: the card is on the hit's own message, ringed once`,
          after.turn === turnId && after.rings === 1 && after.thread === THREAD,
          JSON.stringify({ turn: after.turn, want: turnId, rings: after.rings, thread: after.thread }),
        );
        v.ok(
          `${key} to ${want}: the word is in the band (or the card is already at its top, where it cannot come lower)`,
          after.inBand === true || (after.atTop === true && after.markTop >= after.boxTop),
          JSON.stringify({ mark: after.markTop, band: after.bandTop, box: after.boxTop, atTop: after.atTop, popHidden: after.popHidden }),
        );
        if (crosses) {
          v.ok(
            `${key} to ${want}: the CARD pages to the slice that holds it`,
            before.pager !== after.pager,
            JSON.stringify({ before: before.pager, after: after.pager, turn: after.turn }),
          );
        }
        crossWalk.push({ press: key, count: at.text, turn: after.turn, pager: after.pager, scrollTop: after.scrollTop, crossed: before.pager !== after.pager });
        return after;
      };
      const atStart = await cardView();
      v.ok(
        "the walk starts on the card's newest page, with quasar-5 ringed",
        atStart.turn === "quasar-5" && atStart.pager !== null,
        JSON.stringify({ turn: atStart.turn, pager: atStart.pager, scrollTop: atStart.scrollTop }),
      );
      await stepCard("ArrowDown", "2 of 5", { crosses: false });
      await stepCard("ArrowDown", "3 of 5", { crosses: false });
      await stepCard("Enter", "4 of 5", { crosses: true });
      await stepCard("Enter", "5 of 5", { crosses: false });
      await stepCard("Enter", "1 of 5", { crosses: true });
      await stepCard("Shift+Enter", "5 of 5", { crosses: true });
      await stepCard("ArrowUp", "4 of 5", { crosses: false });
      v.ok(
        "the CARD really moved: three presses drew a different page of turns",
        crossWalk.filter((s) => s.crossed).length === 3,
        JSON.stringify(crossWalk.map((s) => s.pager)),
      );
      record.crossPage = crossWalk;
      await shoot("04b-card-paged-with-the-walk-4-of-5.png");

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
      const folded = await bandSettled();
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
      const atHigh = await bandSettled();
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

      // (3) ENTER STEPS ONTO THE WORD, AND THE LIST STAYS UP (row 1605). A fresh page puts every fold back the way a
      // reader leaves it after a reload, so the Enter cases below meet the same shut call row the arrow cases did.
      // Enter is Down: the step opens the fold that hides the word, puts the word in the band under the OPEN list,
      // and steps again on the next press - the landing the old rule answered with is gone.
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

      // ENTER IS THE WALK'S FORWARD STEP: one row down, the list stays up, the fold holding the word opens.
      await page.keyboard.press("Enter");
      const steppedByEnter = await settled("2 of 3", BAND_FILTER);
      const afterEnterStep = await bandSettled();
      v.ok(
        "Enter steps the walk one row DOWN, exactly like ArrowDown",
        steppedByEnter.missed === false && steppedByEnter.text === "2 of 3" && steppedByEnter.current === 2,
        steppedByEnter.text,
      );
      v.ok("and leaves the list up, because it stepped rather than landed", afterEnterStep.popHidden === false, JSON.stringify({ popHidden: afterEnterStep.popHidden }));
      v.ok("the Enter opened the fold that hides the word", openFoldHolding(afterEnterStep, "b2") === true, JSON.stringify(afterEnterStep.folds));
      v.ok("and put the word in the band below the open list", inBand(afterEnterStep, afterEnterStep.mark), JSON.stringify({ mark: afterEnterStep.mark, band: bandOf(afterEnterStep) }));
      v.ok("centred in it", centredAt(afterEnterStep, afterEnterStep.mark), JSON.stringify({ mark: afterEnterStep.mark, band: bandOf(afterEnterStep) }));
      const scrollerAfterEnter = await cardView();
      v.ok("the card's own scroller is what moved, not the page", scrollerAfterEnter.inBand === true && scrollerAfterEnter.popHidden === false, JSON.stringify({ scrollTop: scrollerAfterEnter.scrollTop, box: scrollerAfterEnter.boxTop }));
      await shoot("09-enter-steps-with-the-list-up.png");

      // A SECOND ENTER STEPS AGAIN - the press that used to land on 2 of 3 and close the list.
      await page.keyboard.press("Enter");
      const secondByEnter = await settled("3 of 3", BAND_FILTER);
      const afterSecondEnter = await bandSettled();
      v.ok(
        "a second Enter steps to 3 of 3 rather than landing on 2 of 3",
        secondByEnter.missed === false && secondByEnter.text === "3 of 3" && secondByEnter.current === 3,
        secondByEnter.text,
      );
      v.ok("with the list still up", afterSecondEnter.popHidden === false, JSON.stringify({ popHidden: afterSecondEnter.popHidden }));
      v.ok("and the low row's word in the band", inBand(afterSecondEnter, afterSecondEnter.mark), JSON.stringify({ mark: afterSecondEnter.mark, band: bandOf(afterSecondEnter) }));

      // SHIFT+ENTER IS THE STEP BACK, on the same list: 3 of 3 to 2 of 3, the folded row still open, the word in the band.
      await page.keyboard.press("Shift+Enter");
      const backByShift = await settled("2 of 3", BAND_FILTER);
      const afterShiftEnter = await bandSettled();
      v.ok("Shift+Enter steps back to 2 of 3", backByShift.missed === false && backByShift.text === "2 of 3" && backByShift.current === 2, backByShift.text);
      v.ok("leaving the list up", afterShiftEnter.popHidden === false, JSON.stringify({ popHidden: afterShiftEnter.popHidden }));
      v.ok("and the word it returns to in the band", inBand(afterShiftEnter, afterShiftEnter.mark), JSON.stringify({ mark: afterShiftEnter.mark, band: bandOf(afterShiftEnter) }));

      // A CLICK IS THE ONE LANDING LEFT: the row the reader presses opens on its word, the list gets out of the way,
      // and the word is centred in the whole card (the band is the card, now that the list has gone).
      const clickTarget = await page.evaluate(() => {
        const row = document.querySelector('#as-search-pop [data-search-hit][aria-current="true"]');
        return row ? Number(row.dataset.searchHit) : -1;
      });
      v.ok("the row the walk is standing on is marked current before the click", clickTarget === 1, String(clickTarget));
      await page.click('#as-search-pop [data-search-hit="2"]');
      await page.waitForFunction(() => document.getElementById("as-search-pop").hidden === true, null, { timeout: 8000 });
      const clicked = await bandSettled();
      const afterClick = await count();
      v.ok("a click lands on the row it names and does not move the count", afterClick.text === "3 of 3", afterClick.text);
      v.ok("a click gets the list out of the way", clicked.popHidden === true);
      v.ok("a click marks the word where the reader can read it", Boolean(clicked.mark && clicked.mark.height > 0 && clicked.mark.lid === "b3"), JSON.stringify(clicked.mark));
      v.ok(
        "the clicked word is inside the card's band, the list closed",
        inBand(clicked, clicked.mark),
        JSON.stringify({ mark: clicked.mark, band: bandOf(clicked) }),
      );
      await shoot("09b-click-lands-on-the-word.png");

      // A NEW QUERY STEPS AGAIN - there is no "has the walk moved" state to reset, because there is no such state.
      await page.keyboard.press("Control+q");
      await page.keyboard.type(BAND_FILTER);
      await waitCount("1 of 3", BAND_FILTER);
      await page.keyboard.press("Enter");
      const afterNewQuery = await settled("2 of 3", BAND_FILTER);
      const afterNewView = await bandView();
      v.ok("a new query is stepped by Enter like any other", afterNewQuery.missed === false && afterNewQuery.text === "2 of 3", afterNewQuery.text);
      v.ok("and the list is still up", afterNewView.popHidden === false, JSON.stringify({ popHidden: afterNewView.popHidden }));

      // AND SO IS A CLEARED BOX: Escape, the same filter again, Enter steps once more.
      await page.keyboard.press("Escape");
      await page.keyboard.type(BAND_FILTER);
      await waitCount("1 of 3", BAND_FILTER);
      await page.keyboard.press("Enter");
      const afterEscapeQuery = await settled("2 of 3", BAND_FILTER);
      const afterEscapeView = await bandView();
      v.ok("a cleared box is stepped by Enter too", afterEscapeQuery.missed === false && afterEscapeQuery.text === "2 of 3", afterEscapeQuery.text);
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

      // ---- 15. A STEP CROSSES TO THE OTHER ASSISTANT'S TAB, AND PLACES THE WORD (row 1605) ------------------------
      // The corpus is every assistant, so a result row can name one whose card is not the tab on screen. A step to
      // that row has to switch the panel to that assistant, draw ITS card, ring the turn and put the word in that
      // card's band - the reader's "iterating steps the list and the card never reaches the right turn or word".
      await page.keyboard.press("Control+q");
      await page.keyboard.type(SECOND_FILTER);
      const second = await waitCount("1 of 2", SECOND_FILTER);
      const secondRows = await cardView();
      v.ok(
        "the filter answers two rows, and both belong to Assistant #2",
        second.text === "1 of 2" && secondRows.rows.join() === "assistant-2,assistant-2",
        JSON.stringify({ count: second.text, rows: secondRows.rows }),
      );
      const beforeCross = await cardView();
      v.ok(
        "the panel is still on Assistant #1's tab before the step - a filter moves nothing by itself",
        beforeCross.tab.join() === "assistant-1" && beforeCross.popHidden === false && beforeCross.thread === THREAD,
        JSON.stringify({ tab: beforeCross.tab, thread: beforeCross.thread, popHidden: beforeCross.popHidden }),
      );
      await page.keyboard.press("ArrowDown");
      const crossed = await settled("2 of 2", SECOND_FILTER);
      const cross = await cardView("as-chat-2");
      v.ok("one Down steps to 2 of 2", crossed.missed === false && crossed.text === "2 of 2" && crossed.current === 2, crossed.text);
      v.ok(
        "and switches the panel to Assistant #2's tab",
        cross.tab.join() === "assistant-2" && cross.view?.assistant === "assistant-2",
        JSON.stringify({ tab: cross.tab, view: cross.view }),
      );
      v.ok("whose card draws Assistant #2's own thread, not #1's", cross.thread === SECOND_THREAD, String(cross.thread));
      v.ok("the turn the step landed on is ringed in THAT card", cross.turn === "tundra-1" && cross.rings === 1, JSON.stringify({ turn: cross.turn, rings: cross.rings }));
      v.ok("and the matched word is marked inside it", cross.markText === SECOND_FILTER, String(cross.markText));
      v.ok(
        "with the word inside the band the open list leaves (or the short card cannot move, so it is at the band's edge)",
        cross.inBand === true || (cross.atTop === true && cross.markTop >= cross.boxTop),
        JSON.stringify({ mark: cross.markTop, band: cross.bandTop, box: cross.boxTop, atTop: cross.atTop, popHidden: cross.popHidden }),
      );
      v.ok("the popover stayed up across the tab switch, as a step's does", cross.popHidden === false, JSON.stringify({ popHidden: cross.popHidden }));
      record.crossAssistant = { press: "ArrowDown", count: crossed.text, tab: cross.tab.join(), turn: cross.turn, inBand: cross.inBand };
      await shoot("15-step-crossed-to-assistant-2.png");

      // Back to #1 for a clean end: a setup press, not a subject.
      await page.click('#as-tabs [data-as-tab="assistant-1"]');
      await page.waitForFunction(() => document.getElementById("as-chat") && !document.getElementById("as-chat").hidden, null, { timeout: 10000 });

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
