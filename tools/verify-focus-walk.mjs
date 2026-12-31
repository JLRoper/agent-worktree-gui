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
//   6. the walk only visits boxes a PERSON typed in (queue row 1624): a text box drawn INSIDE a turn whose head
//      wears an origin chip - the assistant's own turn, a wake, a watch, a question, another seat - never enters the
//      ledger, not even when the reader puts the caret in it; the card's own composer in that same thread still
//      records; a ledger seeded with such a stop (the reader's browser, before this fix) loses it on the press
//      rather than merely stepping over it; and after a repaint every human box is still reachable.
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
import { captureDir } from "./capture-dir.mjs";

const argv = process.argv.slice(2);
const argOf = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const keep = argv.includes("--keep");
const tree = path.resolve(argOf("root", ROOT));
const outDir = path.resolve(argOf("out", captureDir("focus-walk", "docs/assets/focus-walk")));
const dir = path.resolve(argOf("dir", path.join(os.tmpdir(), "wag-focus-walk-sandbox")));
mkdirSync(outDir, { recursive: true });
mkdirSync(dir, { recursive: true });
const shot = (name) => path.join(outDir, name.replace(/\.png$/, "-1440x900.png"));

// ---- the store -----------------------------------------------------------------------------------------------
// Three AGENT threads on the board (#jobs draws a conversation with no worktree as an unattached agent card) and two
// ASSISTANT threads that only the float draws. Every card carries a reply box, which is the box the walk is about.
//
// A FOURTH AGENT THREAD IS THE READER'S SCREENSHOT (queue row 1624): one turn the ASSISTANT started - a real origin
// record, so its head wears the purple "assistant" chip - parked on a question binding, so its body draws the typed
// answer box (a real textarea inside the turn, the box Ctrl+P used to land in). Its composer is still the reader's.
const A = "fx-agent-1";
const B = "fx-agent-2";
const C = "fx-agent-3";
const D = "fx-agent-4";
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
  // THE TURN THE READER DID NOT TYPE (queue row 1624). `origin.kind` is what the head's chip is drawn from, so this
  // card renders exactly like the reader's screenshot: "turn 1 · waiting" followed by the purple "assistant" chip.
  // `question` with no `questionDone` on a waiting turn is what draws the turn-question block - and with it the
  // typed answer box the walk is not allowed to visit.
  {
    ...turnAt(D, 1, "the assistant started this turn: finish the landing", "not finished - parked on a question"),
    status: "waiting",
    endedAt: null,
    origin: { kind: "assistant-spawn", project: "agent-worktree-gui" },
    question: { question: "Which tree should this land in?", requestId: "fx-q-1", choices: [], multiSelect: false },
  },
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
const record = { tree, viewport: "1440x900", fixture: { agents: [A, B, C, D], assistants: [P1, P2] }, presses: [], screenshots: [] };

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

// Whose turn the caret's box is in, as the PAGE reads it (queue row 1624): the turn it sits inside, and the origin
// the head's own chip carries. `inTurn` with a non-empty `origin` is the box the walk must never visit.
const caretTurn = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    const turn = el && el.closest ? el.closest(".turn") : null;
    const head = turn ? turn.querySelector(".turn-head") : null;
    const chip = head ? head.querySelector(".turn-origin[data-origin-kind]") : null;
    const card = el && el.closest ? el.closest(".job[data-thread]") : null;
    return {
      inTurn: Boolean(turn),
      origin: chip ? String(chip.getAttribute("data-origin-kind") || "") : "",
      chip: chip ? String(chip.textContent || "").trim() : "",
      thread: card ? String(card.dataset.thread || "") : "",
      id: el ? el.id || "" : "",
      tag: el ? el.tagName : "",
    };
  });

// The key the PAGE records for the caret's box - the same address public/assistant.js's stopOf builds, spelled out
// here so a landing can be compared with the ledger's own keys.
const caretKey = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return "";
    if (el.id) return `id:${el.id}`;
    const card = el.closest ? el.closest(".job[data-thread]") : null;
    if (!card) return "";
    const thread = String(card.dataset.thread || "");
    const data = el.dataset || {};
    const cls = el.classList || { contains: () => false };
    const role = cls.contains("reply-box") || data.reply
      ? "reply"
      : cls.contains("tq-other")
        ? "question-other"
        : data.asDraft
          ? "draft"
          : data.asQtext
            ? "qtext"
            : data.asPadbox
              ? "pad"
              : el.tagName === "TEXTAREA"
                ? "textarea"
                : "box";
    return thread ? `thread:${thread}:${role}` : "";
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

// The class is taken back on a timer: wait for the caret's box to lose it and report how long that took, MEASURED FROM
// WHEN THE CLASS WAS SEEN rather than from when this wait began. The full-page capture taken between the two costs
// three to eight hundred milliseconds on a busy board, and a wait that started after it reported a shorter flash than
// the page's own timer had left to run - the check then failed on the capture's duration, not on the flash.
const waitFlashGone = async (page, timeout, started = Date.now()) => {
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
      const flashSeenAt = Date.now();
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
      const gone = await waitFlashGone(page, ring + 3000, flashSeenAt);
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

      // ---- 8. the walk only visits boxes a PERSON typed in (queue row 1624) -----------------------------------
      // The reader's screenshot: a worker-agent console whose turn starts with a purple chip, and Ctrl+P walking a
      // box inside it. The fixture's fourth card IS that console - one turn the ASSISTANT started, parked on a
      // question, so its body draws a real typed-answer box inside the turn.
      const turnBoxSel = `#jobs .job[data-thread="${D}"] .turn .turn-question .tq-other`;
      const ownBoxSel = `#jobs .job[data-thread="${D}"] .reply .reply-box`;
      const dCard = await page.evaluate(
        ({ thread, boxSel, ownSel }) => {
          const card = document.querySelector(`#jobs .job[data-thread="${thread}"]`);
          const head = card ? card.querySelector(".turn .turn-head") : null;
          const chip = head ? head.querySelector(".turn-origin[data-origin-kind]") : null;
          const box = card ? card.querySelector(".turn .turn-question .tq-other") : null;
          const own = card ? card.querySelector(".reply .reply-box") : null;
          return {
            card: Boolean(card),
            chip: chip ? String(chip.textContent || "").trim() : "",
            chipKind: chip ? String(chip.getAttribute("data-origin-kind") || "") : "",
            turnBox: Boolean(document.querySelector(boxSel)),
            turnBoxInTurn: Boolean(box && box.closest(".turn")),
            composer: Boolean(document.querySelector(ownSel)),
            composerOutOfTurn: Boolean(own && !own.closest(".turn")),
          };
        },
        { thread: D, boxSel: turnBoxSel, ownSel: ownBoxSel },
      );
      record.nonHumanCard = dCard;
      v.ok(
        "premise - the fourth card draws the assistant's own turn with the purple origin chip the reader marked",
        dCard.card === true && dCard.chipKind === "assistant-spawn" && dCard.chip === "assistant",
        JSON.stringify(dCard),
      );
      v.ok(
        "premise - that turn's body draws a real text box, and the card's composer sits outside every turn",
        dCard.turnBox === true && dCard.turnBoxInTurn === true && dCard.composer === true && dCard.composerOutOfTurn === true,
        JSON.stringify(dCard),
      );
      // The capture is the reader's own view: the Settings panel the chord section opened is closed, and the fourth
      // card is scrolled to where it can be seen with its chip and its turn's box.
      await page.click("#btn-settings-close").catch(() => {});
      await page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (el) el.scrollIntoView({ block: "center" });
      }, turnBoxSel);
      await page.waitForTimeout(250);
      await shoot("07-non-human-turn-with-its-chip.png");

      // A SETUP PRESS the reader also makes - the caret in the turn's own box. Under the defect this is a new stop, and
      // the next press walks to it.
      const ledgerBeforeTurnBox = await ledger(page);
      await page.click(turnBoxSel);
      await page.keyboard.type("a note in the assistant's turn");
      const ledgerAfterTurnBox = await ledger(page);
      const inTurnNow = await caretTurn(page);
      await shoot("07b-caret-in-the-turns-box-ledger-unmoved.png");
      record.nonHumanBox = { before: ledgerBeforeTurnBox, after: ledgerAfterTurnBox, caret: inTurnNow };
      v.ok("the premise is real: the caret is in a box that lives INSIDE the non-human turn", inTurnNow.inTurn === true && inTurnNow.origin === "assistant-spawn", JSON.stringify(inTurnNow));
      v.ok(
        "a box inside a non-human turn never enters the ledger - the caret is in it and the ledger did not move",
        Array.isArray(ledgerAfterTurnBox) && JSON.stringify(ledgerAfterTurnBox) === JSON.stringify(ledgerBeforeTurnBox) && !ledgerAfterTurnBox.some((k) => k.includes("question-other")),
        JSON.stringify({ before: ledgerBeforeTurnBox, after: ledgerAfterTurnBox }),
      );

      // THE READER'S OWN BOX IN THE SAME THREAD still records: the rule is about a turn the assistant started, not
      // about a thread the assistant works in.
      await page.click(ownBoxSel);
      await page.keyboard.type("my own input");
      const ledgerOwn = await ledger(page);
      v.ok("the composer of that same thread still records as a stop", Array.isArray(ledgerOwn) && ledgerOwn[0] === `thread:${D}:reply`, JSON.stringify(ledgerOwn.slice(0, 3)));
      v.ok("and the turn's box is still nowhere in the ledger", Array.isArray(ledgerOwn) && !ledgerOwn.some((k) => k.includes("question-other")), JSON.stringify(ledgerOwn));

      // A THREAD WHOSE TURNS ARE ALL NON-HUMAN LEAVES THE WALK ON THE READER'S OWN INPUTS. Eight presses: every one
      // lands in a box, none of them inside a turn, and the reader's own boxes are among them.
      const humanWalk = [];
      for (let i = 0; i < 8; i += 1) {
        await page.keyboard.press("Control+p");
        await page.waitForTimeout(120);
        humanWalk.push({ key: await caretKey(page), ...(await caretTurn(page)) });
      }
      record.humanWalk = humanWalk;
      v.ok(
        "every press lands in a box the reader can type in, and none of them is inside a turn",
        humanWalk.every((w) => w.key && w.inTurn === false),
        JSON.stringify(humanWalk.map((w) => ({ key: w.key, inTurn: w.inTurn, origin: w.origin }))),
      );
      v.ok("and the reader's own box in that very thread is one of the stops the walk lands on", humanWalk.some((w) => w.key === `thread:${D}:reply`), JSON.stringify(humanWalk.map((w) => w.key)));

      // A LEDGER FROM BEFORE THE FIX. Every browser that used Ctrl+P holds stops for boxes inside turns; one seeded
      // stop names this turn's box, and the first press has to take it OUT of the stored ledger rather than step
      // over it - "keep it out of the ledger" is the reader's own wording.
      const legacy = await withPage(
        async ({ page: page4 }) => {
          await page4.goto(panel.base, { waitUntil: "domcontentloaded" });
          await page4.waitForSelector("#agents .project-head h2", { timeout: 45000, state: "attached" });
          await page4.click("#agents .project-head h2");
          await page4.waitForSelector(`#jobs .job[data-thread="${D}"] .turn-question .tq-other`, { timeout: 20000 });
          const seeded = await ledger(page4);
          await page4.keyboard.press("Control+p");
          const at = await land(page4, { reply: true, thread: D }, 4000);
          const after = await ledger(page4);
          const caret = await caretTurn(page4);
          return { seeded, missed: at.missed, box: at.box, after, caret };
        },
        {
          initScript: `try { localStorage.setItem("wtgui.focusWalk", ${JSON.stringify(
            JSON.stringify([
              { key: `thread:${D}:question-other`, thread: D, assistant: "", role: "question-other", origin: "" },
              { key: `thread:${D}:reply`, thread: D, assistant: "", role: "reply", origin: "" },
            ]),
          )}); } catch (e) {}`,
        },
      );
      record.legacy = legacy;
      v.ok("premise - the page reads a ledger seeded with a stop inside a non-human turn", Array.isArray(legacy.seeded) && legacy.seeded[0] === `thread:${D}:question-other`, JSON.stringify(legacy.seeded));
      v.ok(
        "Ctrl+P does not land in that turn's box - it takes the reader's own box behind it",
        legacy.missed === false && legacy.box.thread === D && legacy.box.reply === true && legacy.caret.inTurn === false,
        JSON.stringify({ box: legacy.box, caret: legacy.caret }),
      );
      v.ok(
        "and the turn's stop is OUT of the stored ledger, not merely skipped during the walk",
        Array.isArray(legacy.after) && !legacy.after.includes(`thread:${D}:question-other`) && legacy.after.includes(`thread:${D}:reply`),
        JSON.stringify(legacy.after),
      );

      // ---- 9. after a repaint every human box is still reachable ------------------------------------------------
      // The board rebuilds its cards on every poll and every event, and a turn head - with its chip - is rebuilt with
      // them: if the origin read depended on a node the rebuild replaces, the rule would hold only until the next
      // repaint. Fire the page's own repaint, prove the cards really were rebuilt (a NEW element for the same
      // thread), and then walk to every box the ledger holds.
      await page.evaluate(() => {
        window.__fwCard = document.querySelector(`#jobs .job[data-thread="fx-agent-4"]`);
        window.__fwHead = document.querySelector(`#jobs .job[data-thread="fx-agent-4"] .turn .turn-head`);
        // The page's own repaint of the unattached list, forced past the identical-content shortcut a quiet poll takes:
        // this is the wholesale rebuild every `jobs` event with a moved signature runs, and it replaces the cards.
        state.jobsListSig = "";
        if (typeof renderJobs === "function") renderJobs();
      });
      await page.waitForTimeout(900);
      const rebuilt = await page.evaluate(() => {
        const card = document.querySelector(`#jobs .job[data-thread="fx-agent-4"]`);
        const head = document.querySelector(`#jobs .job[data-thread="fx-agent-4"] .turn .turn-head`);
        const chip = head ? head.querySelector(".turn-origin[data-origin-kind]") : null;
        return {
          present: Boolean(card),
          cardRebuilt: Boolean(card && window.__fwCard && card !== window.__fwCard),
          headRebuilt: Boolean(head && window.__fwHead && head !== window.__fwHead),
          chip: chip ? String(chip.getAttribute("data-origin-kind") || "") : "",
        };
      });
      v.ok(
        "premise - the card and its turn head were rebuilt, and the origin chip came back with the rebuilt head",
        rebuilt.present === true && rebuilt.cardRebuilt === true && rebuilt.headRebuilt === true && rebuilt.chip === "assistant-spawn",
        JSON.stringify(rebuilt),
      );
      // THE BOXES THIS IS ABOUT: every human box the card surface draws - the four agents' composers, the board's
      // prompt, and the two assistants' boxes in the float. A search field inside a panel the reader closed is a stop
      // the walk steps over by design (it has no layout), and it is not one of the boxes this row moved.
      const ledgerNow = await ledger(page);
      const onSurface = [`thread:${A}:reply`, `thread:${B}:reply`, `thread:${C}:reply`, `thread:${D}:reply`, "id:job-prompt", `thread:${P1}:reply`, `thread:${P2}:reply`];
      const targets = onSurface.filter((k) => Array.isArray(ledgerNow) && ledgerNow.includes(k));
      const reached = {};
      const sawInTurn = [];
      for (const want of targets) {
        for (let i = 0; i < 14 && !reached[want]; i += 1) {
          await page.keyboard.press("Control+p");
          await page.waitForTimeout(110);
          const at = { key: await caretKey(page), ...(await caretTurn(page)) };
          if (at.inTurn) sawInTurn.push(at);
          if (at.key === want) reached[want] = i + 1;
        }
      }
      record.repaint = { rebuilt, ledger: ledgerNow, targets, reached, sawInTurn };
      v.ok(
        "after the repaint every human box on the card surface is still reachable, and no press lands inside a turn",
        targets.length >= 6 && Object.keys(reached).length === targets.length && sawInTurn.length === 0 && !ledgerNow.some((k) => k.includes("question-other")),
        JSON.stringify({ ledger: ledgerNow, targets, reached, sawInTurn }),
      );
      await shoot("08-after-a-repaint-the-human-boxes-still-walk.png");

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
