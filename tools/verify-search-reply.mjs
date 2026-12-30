// Ctrl+Enter in the thread search box: the reply arrow of the turn the walk stands on is PRESSED, from the keyboard.
// HARNESS: LIVE GATE
//
// THE READER'S REQUEST (queue row 1633). Enter and Shift+Enter already step the results. He wanted Ctrl+Enter to do
// what clicking the little arrow on that turn's row does, so he can walk with Enter and answer with Ctrl+Enter.
// public/core/search-popover.js classifies the chord as the intent "reply", and public/assistant.js hands the row the
// walk stands on to the turn's OWN chip (public/turns.js draws it, public/board/conversation.js routes the press), so
// the keyboard and the mouse write the SAME handle through one writer.
//
// WHAT IS DRIVEN (a real browser, a sandbox panel of THIS checkout, keys pressed on a real keyboard):
//
//   1. THE KEY MAP, read from the page's own module: Ctrl+Enter and Cmd+Enter are "reply", Enter is still "open",
//      Shift+Enter is still "step-back", and Ctrl+Shift+Enter is UNDEFINED rather than folded into either.
//   2. ONE ROW PER TURN, AND ONE SILENT TURN. The seeded store answers the filter with four rows on four turns;
//      three turns draw a reply arrow and the fourth (a turn whose only lines are run protocol) draws none. The gate
//      reads the drawn arrows rather than trusting the fixture.
//   3. CTRL+ENTER ON A SILENT TURN ANSWERS WITH ITS REASON: the popover carries the reason, nothing is inserted and
//      the walk does not move.
//   4. CTRL+ENTER ON A TURN WITH AN ARROW PRESSES IT: the scoped `@turn <jobId>:<lid>` handle lands in THAT turn's
//      own reply box, the popover stays open and the count does not step - the press answered the row it stood on.
//   5. THE WALK STILL DECIDES WHICH TURN IS ANSWERED: a step with Enter then Ctrl+Enter answers the NEW turn, and
//      the handle already in the box survives the repaint the step made.
//   6. SHIFT+ENTER STILL STEPS BACK, and Ctrl+Shift+Enter does nothing at all (the count, the box and the popover
//      are unchanged).
//   7. THE CHORD IS THE LIST'S: after Escape closes the popover, Ctrl+Enter inserts nothing, writes no note, and the
//      key is not even prevented - a closed search owns no key.
//   8. THE SAME PRESS AS THE MOUSE: with the list out of the way, a real click on the same chip writes the identical
//      handle text the keyboard wrote, so the two paths are one writer.
//
// HOW TO RUN:  node tools/verify-search-reply.mjs
//              npm run verify:search-reply        (the package.json name for the same run)
//              node tools/verify-search-reply.mjs --root <export dir>   (serve another build)
//              node tools/verify-search-reply.mjs --shots <dir>          (default: a temp dir)
//              node tools/verify-search-reply.mjs --keep                 (leave the sandbox store behind)
//
// It boots THIS checkout's server.js on a free port with its own state directory and a SYNTHESIZED store, so the gate
// means the same thing on a machine that has never opened the panel. No live panel is touched and no gateway is
// called (the api server points at a dead port and the assistant loop is off).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-search-reply-shots")));
const keep = argv.includes("--keep");

const THREAD = "panel-assistant";
const CARD = `#assistant .job[data-thread="${THREAD}"]`;
const BOX = `${CARD} .reply-box[data-reply="${THREAD}"]`;
const FILTER = "saffron";
// Four turns, oldest first, one row each: three draw a reply arrow and the newest one draws none (its only lines are
// run protocol, which is what a turn that has said nothing replyable yet looks like).
const JOB_A = "ac163301";
const JOB_B = "ac163302";
const JOB_C = "ac163303";
const JOB_SILENT = "ac163304";
const PIN = { [JOB_A]: "13", [JOB_B]: "22", [JOB_C]: "32" };

let checks = 0;
let failures = 0;
const out = { tree: TREE, steps: [], notMeasured: [], errors: [] };
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` - ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);
const show = (v) => JSON.stringify(v);
const brief = (v) => (typeof v === "string" && v.length > 120 ? `${v.slice(0, 90)}...(${v.length} chars)` : show(v));

// ---- the fixture -----------------------------------------------------------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-search-reply-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
// The tree these turn cards are filed under: derived from the checkout being served, never a path from the machine
// this file was written on.
const seedPath = path.join(TREE, ".worktrees", "search-reply-fixture-0001").replace(/\\/g, "/");
const base = { thread: THREAD, cwd: seedPath, ownerPath: seedPath, worktreePath: seedPath, worktree: "search-reply-fixture-0001" };
const line = (lid, kind, text, at) => ({ lid, kind, text, at });
const turn = ({ id, n, prompt, lines, finalMessage, minutes }) => ({
  ...base,
  id,
  turn: n,
  prompt,
  status: "done",
  exitCode: 0,
  startedAt: new Date(now - minutes * 60_000).toISOString(),
  endedAt: new Date(now - (minutes - 1) * 60_000).toISOString(),
  durationMs: 60_000,
  finalMessage,
  tokens: { total: 1000 * n },
  lines,
});
const jobs = [
  turn({
    id: JOB_A,
    n: 1,
    minutes: 40,
    prompt: `${FILTER} turn one: the oldest answer, and the arrow this row draws`,
    finalMessage: "turn one ends here",
    lines: [
      line("11", "text", `${FILTER} turn one: the row opens`, now - 40 * 60_000 + 1000),
      line("12", "tool", "read the console the row points at", now - 40 * 60_000 + 2000),
      line("13", "text", `${FILTER} turn one: the row closes`, now - 40 * 60_000 + 3000),
    ],
  }),
  turn({
    id: JOB_B,
    n: 2,
    minutes: 30,
    prompt: `${FILTER} turn two: the second answer the walk reaches`,
    finalMessage: "turn two ends here",
    lines: [
      line("21", "text", `${FILTER} turn two: the row opens`, now - 30 * 60_000 + 1000),
      line("22", "tool-out", `${FILTER} turn two: 0 exit, 12.4s`, now - 30 * 60_000 + 2000),
    ],
  }),
  turn({
    id: JOB_C,
    n: 3,
    minutes: 20,
    prompt: `${FILTER} turn three: the newest turn that draws an arrow`,
    finalMessage: "turn three ends here",
    lines: [
      line("31", "text", `${FILTER} turn three: the row opens`, now - 20 * 60_000 + 1000),
      line("32", "text", `${FILTER} turn three: the row closes`, now - 20 * 60_000 + 2000),
    ],
  }),
  turn({
    id: JOB_SILENT,
    n: 4,
    minutes: 10,
    prompt: `${FILTER} turn four: nothing replyable has been said here yet`,
    finalMessage: "",
    lines: [
      line("41", "think", "deciding what the row should say", now - 10 * 60_000 + 1000),
      line("42", "cmd", "POST /v1/runs {\"cwd\":\"fixture\"}", now - 10 * 60_000 + 2000),
      line("43", "result", "queued, no output yet", now - 10 * 60_000 + 3000),
    ],
  }),
];
writeFileSync(path.join(dir, "logs", "assistants.json"), JSON.stringify({ version: 2, assistants: [{ id: "assistant-1", name: "Assistant #1", threadId: THREAD }] }, null, 1));
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));

const { freePort, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const port = await freePort();
const panel = await startPanel({
  dir,
  port,
  root: TREE,
  keep,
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

// Everything the gate reads, in one pass: the popover's state, the row the walk stands on, the note it carries, the
// turn the card rings, and the reply box's text. Self-contained, because `page.evaluate` serializes it alone.
const READ = () => {
  const pop = document.getElementById("as-search-pop");
  const count = document.getElementById("as-search-n");
  const box = document.querySelector('#assistant .job[data-thread="panel-assistant"] .reply-box[data-reply="panel-assistant"]');
  const noteEl = pop ? pop.querySelector("[data-search-note]") : null;
  const currentRow = pop ? pop.querySelector("[data-search-hit].is-current") : null;
  const ringed = document.querySelector(".turn.is-search-current");
  const card = document.querySelector('#assistant .job[data-thread="panel-assistant"]');
  const chips = card ? [...card.querySelectorAll(".turn[data-turn]")].map((t) => [t.dataset.turn, t.querySelectorAll("[data-reply-turn]").length]) : [];
  return {
    popHidden: pop ? Boolean(pop.hidden) : null,
    rows: pop ? pop.querySelectorAll("[data-search-hit]").length : 0,
    current: currentRow ? Number(currentRow.dataset.searchHit) : -1,
    countCurrent: Number(count?.dataset.searchCurrent || 0),
    countTotal: Number(count?.dataset.searchTotal || 0),
    countHidden: count ? Boolean(count.hidden) : null,
    query: String(count?.dataset.searchQuery || ""),
    note: noteEl && !noteEl.hidden ? String(noteEl.textContent || "").trim() : "",
    ringed: ringed ? String(ringed.dataset.turn || "") : null,
    chips: Object.fromEntries(chips),
    box: box ? String(box.textContent || "") : null,
    active: document.activeElement ? String(document.activeElement.id || document.activeElement.className || document.activeElement.tagName) : "",
  };
};

// The page's own key map, read off the module the header bar mounts.
const KEYMAP = () => {
  const f = globalThis.wtSearchPopover?.keyIntent;
  if (typeof f !== "function") return null;
  return {
    enter: f("Enter"),
    shiftEnter: f("Enter", true),
    ctrlEnter: f("Enter", false, true),
    cmdEnter: f("Enter", false, false, true),
    ctrlShiftEnter: f("Enter", true, true),
    cmdShiftEnter: f("Enter", true, false, true),
  };
};

// A synthetic press, used ONLY where the question is whether the page CLAIMED the key: `dispatchEvent` answers false
// when a listener called preventDefault, which is the one thing a real key press cannot report back.
const DISPATCH = ([key, mods]) => {
  const input = document.getElementById("as-search-q");
  if (!input) return null;
  const ev = new KeyboardEvent("keydown", { key, ctrlKey: Boolean(mods?.ctrl), metaKey: Boolean(mods?.meta), shiftKey: Boolean(mods?.shift), bubbles: true, cancelable: true });
  const live = input.dispatchEvent(ev);
  return { defaultPrevented: ev.defaultPrevented, live };
};

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(notRun("Ctrl+Enter pressing the turn's reply arrow", "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)"));
  process.exit(2);
}

// A bounded poll from Node rather than page.waitForFunction: the predicate is the same shape, the answer is the same
// boolean, and a page that redraws heavily cannot leave the wait riding a frame scheduler that was never ticked.
const waitFor = async (page, fn, what, arg = null, timeout = 15_000) => {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await page.evaluate(fn, arg);
      if (last) return true;
    } catch (err) {
      last = `evaluate failed: ${String(err?.message || err).split("\n")[0]}`;
    }
    await page.waitForTimeout(150);
  }
  out.notMeasured.push(`${what}: not reached inside ${timeout}ms (last read ${show(last)})`);
  return false;
};

try {
  console.log(`search reply gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} - 4 turns in ${THREAD}, one silent - no gateway - shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });
  await withBrowser(async ({ page, pageErrors }) => {
    const shot = async (name) => {
      const file = path.join(SHOTS, `${name}.png`);
      await page.screenshot({ path: file });
      note(`screenshot ${file}`);
    };
    // The rail is the panel's remembered state, not a press: after a load it is already open (verify-turn-handle's
    // own boot, because the card and its reply box only exist once the rail draws that thread).
    await page.addInitScript(() => {
      try {
        localStorage.setItem("wm.assistantOpen", "1");
      } catch {
        /* storage off: the rail's own default draws it */
      }
    });
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(`${CARD} .job-body > .turn`, { timeout: 45_000 });
    await page.waitForSelector(BOX, { timeout: 45_000 });
    await page.waitForSelector("#as-search-q", { timeout: 25_000 });
    await page.waitForTimeout(600);

    // ---- 1. the key map, from the page's own module ----------------------------------------------------------
    const keys = await page.evaluate(KEYMAP);
    if (!keys) {
      out.notMeasured.push("key map: globalThis.wtSearchPopover.keyIntent was not on the page");
    } else {
      out.steps.push({ step: "keymap", keys });
      note(`key map: ${show(keys)}`);
      check(keys.ctrlEnter === "reply", "Ctrl+Enter classifies as reply", show(keys.ctrlEnter));
      check(keys.cmdEnter === "reply", "Cmd+Enter is the same press", show(keys.cmdEnter));
      check(keys.enter === "open", "plain Enter still classifies as open (the walk forward)", show(keys.enter));
      check(keys.shiftEnter === "step-back", "Shift+Enter still classifies as step-back", show(keys.shiftEnter));
      check(keys.ctrlShiftEnter === null, "Ctrl+Shift+Enter is undefined, not folded into either chord", show(keys.ctrlShiftEnter));
      check(keys.cmdShiftEnter === null, "Cmd+Shift+Enter is undefined too", show(keys.cmdShiftEnter));
    }

    // ---- 2. the answer: four rows on four turns, and the arrows the card actually draws ------------------------
    await page.fill("#as-search-q", FILTER);
    const answered = await waitFor(page, (q) => {
      const n = document.getElementById("as-search-n");
      const pop = document.getElementById("as-search-pop");
      return Boolean(n && !n.hidden && n.dataset.searchQuery === q && pop && !pop.hidden && pop.querySelectorAll("[data-search-hit]").length >= 4);
    }, "the filter's answer", FILTER);
    if (!answered) {
      const diag = await page.evaluate(() => {
        const n = document.getElementById("as-search-n");
        const pop = document.getElementById("as-search-pop");
        const input = document.getElementById("as-search-q");
        return {
          value: input ? input.value : null,
          count: n ? { hidden: n.hidden, current: n.dataset.searchCurrent, total: n.dataset.searchTotal, query: n.dataset.searchQuery } : null,
          pop: pop ? { hidden: pop.hidden, rows: pop.querySelectorAll("[data-search-hit]").length, html: String(pop.innerHTML || "").slice(0, 300) } : null,
        };
      });
      console.log(`      diagnostic: ${show(diag)}`);
      return;
    }
    await page.waitForTimeout(300);
    const opened = await page.evaluate(READ);
    out.steps.push({ step: "answered", state: opened });
    note(`answer: ${opened.rows} rows, count ${opened.countCurrent} of ${opened.countTotal}, ringed ${opened.ringed}, chips ${show(opened.chips)}`);
    check(opened.rows === 4 && opened.countTotal === 4, "the filter answers four rows and the count divides the same four", `${opened.rows} rows, ${opened.countCurrent} of ${opened.countTotal}`);
    check(opened.current === 0, "the walk stands on the first row before any key", `current ${opened.current}`);
    check(opened.chips[JOB_A] === 1 && opened.chips[JOB_B] === 1 && opened.chips[JOB_C] === 1, "the three turns that draw an arrow each draw exactly one", show(opened.chips));
    check(opened.chips[JOB_SILENT] === 0, "the turn with nothing replyable draws NO arrow (the silent turn this gate needs)", String(opened.chips[JOB_SILENT]));
    check(opened.box !== null, "the card draws the thread's own reply box", brief(opened.box));
    await shot("01-answer-walk-on-silent-turn");

    // ---- 3. Ctrl+Enter on the silent turn: a reason on the popover, and nothing invented -----------------------
    const silentBefore = { box: opened.box, current: opened.current };
    await page.focus("#as-search-q");
    await page.keyboard.press("Control+Enter");
    const sawNote = await waitFor(page, () => {
      const n = document.querySelector("#as-search-pop [data-search-note]");
      return Boolean(n && !n.hidden && String(n.textContent || "").trim());
    }, "the silent turn's reason");
    const silent = await page.evaluate(READ);
    out.steps.push({ step: "silent-turn", state: silent, before: silentBefore });
    if (sawNote) {
      note(`the popover says: ${silent.note}`);
      check(/reply arrow/i.test(silent.note), "the silent turn answers with its reason, on the popover", silent.note);
    } else {
      check(false, "the silent turn answers with its reason, on the popover", "no [data-search-note] appeared");
    }
    check(silent.box === silentBefore.box, "and nothing is inserted into the reply box", brief(silent.box));
    check(silent.current === silentBefore.current, "and the walk does not move", `current ${silent.current}`);
    check(silent.popHidden === false, "the popover stays open for the next press", String(silent.popHidden));
    await shot("02-silent-turn-reason");

    // ---- 4. one step, then Ctrl+Enter: the NEW turn's arrow is pressed ----------------------------------------
    await page.focus("#as-search-q");
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(250);
    const stepped = await page.evaluate(READ);
    note(`after ArrowDown: current ${stepped.current}, ringed ${stepped.ringed}, count ${stepped.countCurrent} of ${stepped.countTotal}`);
    check(stepped.current === 1 && stepped.ringed === JOB_C, "ArrowDown walks to the second row, and the card rings that turn", `${stepped.current} / ${stepped.ringed}`);
    await page.focus("#as-search-q");
    await page.keyboard.press("Control+Enter");
    const handleC = `@turn ${JOB_C}:${PIN[JOB_C]}`;
    await waitFor(page, (needle) => String(document.querySelector('#assistant .job[data-thread="panel-assistant"] .reply-box[data-reply="panel-assistant"]')?.textContent || "").includes(needle), "the handle for the walked turn", handleC);
    const replied = await page.evaluate(READ);
    out.steps.push({ step: "reply-walked-turn", state: replied, handle: handleC });
    note(`the box now holds: ${brief(replied.box)}`);
    check(String(replied.box || "").includes(handleC), "Ctrl+Enter inserts that turn's scoped handle into its own reply box", brief(replied.box));
    check(replied.ringed === JOB_C, "the handle names the turn the card rings - the row the walk stood on", String(replied.ringed));
    check(replied.current === 1 && replied.countCurrent === 2, "the chord did not step the walk: it answered the row it stood on", `current ${replied.current}, count ${replied.countCurrent}`);
    check(replied.popHidden === false, "the list stays up, so the reader can carry on walking", `popover hidden ${replied.popHidden}`);
    check(replied.note === "", "and a press that worked carries no reason", brief(replied.note));
    await shot("03-reply-on-walked-turn");

    // ---- 5. Enter still steps, and the NEXT turn is the one answered ------------------------------------------
    await page.focus("#as-search-q");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(250);
    const afterEnter = await page.evaluate(READ);
    note(`after Enter: current ${afterEnter.current}, ringed ${afterEnter.ringed}, count ${afterEnter.countCurrent} of ${afterEnter.countTotal}`);
    check(afterEnter.current === 2 && afterEnter.countCurrent === 3, "Enter is still the walk's forward step", `current ${afterEnter.current}, count ${afterEnter.countCurrent}`);
    check(afterEnter.ringed === JOB_B, "and the card rings the turn the walk now stands on", String(afterEnter.ringed));
    check(String(afterEnter.box || "").includes(handleC), "the handle written a press ago survives the repaint that step made", brief(afterEnter.box));
    await page.focus("#as-search-q");
    await page.keyboard.press("Control+Enter");
    const handleB = `@turn ${JOB_B}:${PIN[JOB_B]}`;
    await waitFor(page, (needle) => String(document.querySelector('#assistant .job[data-thread="panel-assistant"] .reply-box[data-reply="panel-assistant"]')?.textContent || "").includes(needle), "the handle for the second walked turn", handleB);
    const second = await page.evaluate(READ);
    out.steps.push({ step: "reply-second-turn", state: second, handle: handleB });
    note(`the box now holds: ${brief(second.box)}`);
    check(String(second.box || "").includes(handleB), "the walked-to turn's handle is the one that lands", brief(second.box));
    check(String(second.box || "").includes(handleC) && String(second.box || "").includes(handleB), "both handles are in the one box, at the caret", brief(second.box));
    check(second.ringed === JOB_B, "and it names the turn the card rings", String(second.ringed));

    // ---- 6. Shift+Enter still steps back, and the shifted chord does nothing ----------------------------------
    await page.focus("#as-search-q");
    await page.keyboard.press("Shift+Enter");
    await page.waitForTimeout(250);
    const back = await page.evaluate(READ);
    check(back.current === 1 && back.countCurrent === 2, "Shift+Enter still steps back", `current ${back.current}, count ${back.countCurrent}`);
    const beforeShiftChord = back;
    await page.focus("#as-search-q");
    await page.keyboard.press("Control+Shift+Enter");
    await page.waitForTimeout(300);
    const shifted = await page.evaluate(READ);
    out.steps.push({ step: "ctrl-shift-enter", before: beforeShiftChord, after: shifted });
    check(shifted.current === beforeShiftChord.current && shifted.countCurrent === beforeShiftChord.countCurrent, "Ctrl+Shift+Enter does not step the walk", `current ${shifted.current}, count ${shifted.countCurrent}`);
    check(shifted.box === beforeShiftChord.box, "and it inserts nothing", brief(shifted.box));
    check(shifted.note === "", "and it invents no reason", brief(shifted.note));
    check(shifted.popHidden === false, "and the popover is untouched", String(shifted.popHidden));

    // ---- 7. the chord is the list's: a closed popover does nothing with it ------------------------------------
    await page.focus("#as-search-q");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const closed = await page.evaluate(READ);
    note(`after Escape: popover hidden ${closed.popHidden}, count hidden ${closed.countHidden}, query ${show(closed.query)}`);
    check(closed.popHidden === true && closed.countHidden === true, "Escape closed the popover and its count", `${closed.popHidden} / ${closed.countHidden}`);
    const beforeClosedPress = closed;
    const claimed = await page.evaluate(DISPATCH, ["Enter", { ctrl: true }]);
    await page.keyboard.press("Control+Enter");
    await page.waitForTimeout(300);
    const afterClosed = await page.evaluate(READ);
    out.steps.push({ step: "closed-popover", before: beforeClosedPress, after: afterClosed, claimed });
    check(afterClosed.box === beforeClosedPress.box, "Ctrl+Enter after the close inserts nothing", brief(afterClosed.box));
    check(afterClosed.note === "", "and writes no note into a closed popover", brief(afterClosed.note));
    check(afterClosed.popHidden === true, "and does not reopen it", String(afterClosed.popHidden));
    check(claimed && claimed.defaultPrevented === false && claimed.live === true, "and it does not even claim the key: a closed search owns no press", show(claimed));
    await shot("04-after-close");

    // ---- 8. the same press as the mouse: with the list out of the way, a click on the SAME arrow writes the same
    //         text the keyboard wrote - both presses are one writer (the list covers the card while it is open, which
    //         is why the reader's mouse press comes after a close and the keyboard press does not). ---------------
    const beforeClick = String(afterClosed.box || "");
    const wasThere = beforeClick.split(handleB).length - 1;
    await page.click(`${CARD} .turn[data-turn="${JOB_B}"] [data-reply-turn]`);
    await page.waitForTimeout(1500);
    const clicked = await page.evaluate(READ);
    out.steps.push({ step: "mouse-same-chip", state: clicked, before: beforeClick, wasThere });
    const twice = String(clicked.box || "").split(handleB).length - 1;
    note(`before the mouse press the handle appeared ${wasThere} time(s); after it, ${twice}: ${brief(clicked.box)}`);
    check(wasThere === 1 && twice === 2, "a real press on the same arrow writes the identical handle: the keyboard and the mouse are one writer", brief(clicked.box));
    check(String(clicked.box || "").length > beforeClick.length, "and it landed at the caret rather than replacing what was there", brief(clicked.box));
    check(String(clicked.box || "").includes(handleC), "the earlier turn's handle is still in the box beside it", brief(clicked.box));
    await shot("05-mouse-same-chip");

    const errors = (pageErrors || []).map(String).filter((e) => !/favicon/i.test(e));
    out.errors.push(...errors);
    check(errors.length === 0, "the page threw no error while the chord was driven", errors.join(" | "));
  });
} catch (err) {
  failures += 1;
  out.errors.push(String(err?.stack || err));
  console.log(`FAIL  the gate stopped: ${String(err?.message || err)}`);
} finally {
  if (typeof panel?.stop === "function") await panel.stop();
}

console.log("");
console.log(`  checks ${checks}, failed ${failures}${out.notMeasured.length ? `, not measured ${out.notMeasured.length}` : ""}`);
for (const why of out.notMeasured) console.log(`  NOT MEASURED ${why}`);
if (failures) process.exit(1);
if (!checks) process.exit(2);
process.exit(out.notMeasured.length ? 2 : 0);
