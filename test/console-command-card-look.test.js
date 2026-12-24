// The assistant console command card's look: its fold marker, its seven settings, and the label that names the prompt.
//
// A command card folds its BODY to a few preview rows instead of shutting. Read as it was, a prompt cut in the middle
// of a sentence ended cleanly at the clamp's edge, so the reader could not tell a finished prompt from a truncated
// one - and nothing in the card said what the text under the head was. The seven numbers that place the card (how many
// preview rows, the box's side margin, the padding INSIDE it - its two sides, its top and its bottom - the blank
// lines above and below it, which are the OUTSIDE spacing, and the side margin the rest of the console's text keeps)
// were fixed in the stylesheet. This file is the contract for all of it:
//
//   1. THREE ASCII DOTS end the last visible preview row of a folded card, and only that row: the painter lives in
//      public/board/console.js, writes a `.code-fold-dots` span at the character the clamp cuts, and takes the cut
//      back out when the card opens (the whole prompt is put back, never re-rendered);
//   2. the marker is MEASURED, because the clamp is a height and a prompt wraps: a Range finds the last character
//      inside the fold, and the body's own markup is kept so opening or re-measuring starts from the whole prompt;
//   3. every card a render path places is marked (the console's one node observer), and the press that folds or opens
//      one marks it or clears it in the same gesture;
//   4. seven settings in Settings > Display, saved in this browser under one key, defaulting to EXACTLY today's look -
//      2 preview rows, 0px side margin, 8px side padding, 0px inside padding at the top, 0px at the bottom, 0 blank
//      lines, and the console text's 10px inset inside its box - and each written as the CSS variable the stylesheet
//      reads, with today's number as the variable's fallback;
//   5. the preview rows are one number, not two: the card's `data-code-clamp` and the stylesheet's fold are written
//      from the same setting, so a DOM read-back can never disagree with the drawn height - and the clamp adds the
//      two inside paddings back on, so a reader who raises them keeps the same number of preview rows;
//   6. a bold `Prompt:` label starts the body's first row, inline, so it costs no preview row of its own;
//   7. display only: the line the panel executes and the text it copies are untouched (the card carries the line in
//      `data-ltext`, and copy reads that);
//   8. ONE SIZE: the card's body, its bullet rows and its head resolve from the console's `--term-size` - the one
//      property Settings writes and a card's Ctrl+wheel zoom overrides - instead of a second 12px pin no zoom could
//      reach. The mono face and the 1.5 ratio stay, and the padding that is a ratio (the bullets' air and hanging
//      indent) is written in em so it scales with the text at both ends of the zoom's clamp.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { after } from "node:test";
import vm from "node:vm";
import { readStyleSheets } from "./style-sheets.js";
import { boot, consoleSource, post, stopBootedPanels } from "../tools/panel-testkit.mjs";

// One file-level hook, registered once and never per test: boot()'s registry, swept after the last test. The route
// test below used to call startPanel() directly inside a try/finally, which is the shape tools/panel-boot-audit.mjs
// counts as a gap and docs/reports/panel-boot-net-2026-11-28.html says why: a finally is only reached if the throw is
// INSIDE the try, so one line added between the boot and the try strands the child, while boot() unrefs it.
after(stopBootedPanels);

// The page's module: a classic script over `window`. Loaded the way public/index.html loads it (after the frame).
globalThis.window = globalThis;
await import("../public/core/console-format.js");
await import("../public/core/assistant-command.js");
const M = globalThis.wtAssistantCommand;

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
// The command card's look was cut out of public/app.js into public/settings-display.js (cut 11, row 1361), and the code
// fold's press into public/board/click-router.js (step 2.1); the page loads both before app.js, so its three scripts are
// read in that order.
const app = [read("../public/settings-display.js"), read("../public/board/click-router.js"), read("../public/app.js")].join("\n");
const css = readStyleSheets();
const html = read("../public/index.html");
const consoleJs = consoleSource(); // public/board/console.js and its four cuts, in page order

const LINE = "QUEUE assistant-3 | [Playwright test] corner resize the board";
const PROMPT = "SPAWN IN #400 agent-worktree-gui | [Fold marker] read the renderer, then the fold";

test("three ASCII dots end a folded card's last preview row, and the painter is the console's own", () => {
  // ONE literal, and it is ASCII: three periods, not an ellipsis character. A reader asked for dots they can see.
  assert.match(consoleJs, /const CMD_FOLD_DOTS = "\.\.\.";/);
  assert.ok(/^[\x20-\x7e]{3}$/.test("..."), "the marker is three printable ASCII characters");
  // The marker's own block writes no ellipsis character: three periods, spelled out, is the whole point.
  assert.ok(!consoleJs.slice(consoleJs.indexOf("const CMD_FOLD_DOTS"), consoleJs.indexOf("const copyObserver")).includes("\u2026"));
  // The painter, and the three things it must do: find the cut, take the rest out, put it back.
  assert.match(consoleJs, /function paintCommandFoldMark\(box\) \{/);
  assert.match(consoleJs, /function clearCommandFoldMark\(box\) \{/);
  assert.match(consoleJs, /function cmdCutOffset\(node, limitY, maxX, dots\) \{/);
  assert.match(consoleJs, /function cmdCutAfter\(body, last, removed\) \{/);
  // Back to the whole prompt is the NODES the cut took, put back where they stood - never a re-render and never the
  // innerHTML round-trip (that write was itself a forced layout on the next mark, see the report's cause 6).
  assert.match(consoleJs, /const cmdMarks = new WeakMap\(\);/);
  assert.match(consoleJs, /const mark = \{ sig, text: \{ node, tail: \(node\.data \|\| ""\)\.slice\(cut\) \}, nodes: \[\], dots: null \};/);
  assert.match(consoleJs, /if \(after && after\.parentNode === parent\) parent\.insertBefore\(node, after\);/);
  assert.match(consoleJs, /if \(mark\.text && mark\.text\.node\) mark\.text\.node\.data \+= mark\.text\.tail;/);
  assert.doesNotMatch(consoleJs, /body\.innerHTML = html;/);
  assert.doesNotMatch(consoleJs, /cmdFull/);
  // A mark is not re-measured when none of the three numbers that decide it moved: the width, the height and the
  // text's length. This is the 1.7 ms and 32 Range reads per call the report measured, 8 of 8 re-marks re-running it.
  assert.match(consoleJs, /const sig = `\$\{w\}\|\$\{h\}\|\$\{body\.textContent\.length\}`;/);
  assert.match(consoleJs, /if \(drawn && drawn\.sig === sig && drawn\.dots && drawn\.dots\.isConnected && body\.contains\(drawn\.dots\)\) return;/);
  // The cut is at the character a Range says is inside the clamp, and the dots have room on that same row.
  assert.match(consoleJs, /const limitY = rect\.top \+ h - \(parseFloat\(cs\.paddingBottom\) \|\| 0\);/);
  assert.match(consoleJs, /if \(rect\(mid\)\.bottom <= limitY \+ 0\.5\) lo = mid;/);
  assert.match(consoleJs, /while \(lo > 0 && rect\(lo\)\.right \+ dots > maxX\) lo -= 1;/);
  // A body that fits its preview rows is not marked: there is nothing more to read, so nothing may say there is.
  assert.match(consoleJs, /if \(body\.scrollHeight <= h \+ 1\) \{/);
  // ...and a body with no layout yet (a folded turn, a hidden pane) is left for the frame that draws it.
  assert.match(consoleJs, /if \(!w \|\| !h\) \{/);
  // The dots are the card's own chrome in the stylesheet, quiet and never bold.
  assert.match(css, /\.code-fold-dots \{ color: var\(--dim\); font-weight: 400; \}/);
});

test("the marker is written for every card a render path places, and taken back on the press that opens it", () => {
  // The console's one node observer sees every node any render path places (the same hook the copy buttons use), and
  // it hands each added subtree to the painter.
  assert.match(consoleJs, /scheduleCommandFoldMark\(node\);/);
  assert.match(consoleJs, /for \(const el of root\.querySelectorAll\?\.\("\.code-box\.is-cmd"\) \|\| \[\]\) boxes\.push\(el\);/);
  assert.match(consoleJs, /typeof requestAnimationFrame === "function"[\s\S]{0,40}requestAnimationFrame\(flushCommandFoldMarks\)/);
  // A body that changes width is measured again: the wrap moved, so the last visible character moved with it. ONE
  // observer, on the console the cards are drawn in - the target per card was one more observation per rebuild.
  assert.match(consoleJs, /const cmdFoldResize =/);
  assert.match(consoleJs, /new ResizeObserver\(\(entries\) => \{/);
  assert.match(consoleJs, /cmdFoldResize\.observe\(el\);/);
  assert.match(consoleJs, /for \(const box of root\.querySelectorAll\("\.code-box\.is-cmd"\)\) scheduleCommandFoldMark\(box\);/);
  // The press: opening restores the prompt, folding marks it. One gesture, one card, no repaint of the console.
  assert.match(app, /const clamp = Number\(box\.dataset\.codeClamp\) \|\| 0;/);
  assert.match(app, /if \(open\) clearCommandFoldMark\(box\);\n\s*else paintCommandFoldMark\(box\);/);
  // ...and the press still writes its own state exactly as before it.
  assert.match(app, /box\.classList\.toggle\("is-clamped", !open\);/);
  // ...and the press is the whole card's, not the head's alone: one branch answers a press on the frame (codeBoxHit),
  // and the frame's hint no longer names the gesture (the box is the affordance).
  assert.match(app, /const codeFold = e\.target\.closest\("\[data-code-fold\]"\) \|\| codeBoxHit\(e\);/);
  assert.match(app, /function codeBoxHit\(e\) \{/);
  assert.match(app, /target\.closest\("a, button, input, textarea, select, summary, label, \[data-copy-btn\]"\)/);
  assert.doesNotMatch(app, /hint\.textContent = open \? "click to fold"/);
});

test("the folded height is the reader's number of preview rows, and its fallback is today's two", () => {
  // ONE fold: the stylesheet reads `--cmd-rows` with 2 as its fallback, so an unset setting is the 3em it replaced.
  // The two inside paddings are added back on, so padding never eats a preview row.
  assert.match(
    css,
    /\.code-box\.is-cmd\.is-clamped > \.code-body \{ max-height: calc\(var\(--cmd-rows, 2\) \* 1\.5em \+ var\(--cmd-pad-top, 0px\) \+ var\(--cmd-pad-bottom, 0px\)\); overflow: hidden; \}/,
  );
  assert.doesNotMatch(css, /max-height: 3em;/);
  // The arithmetic, not a claim: the card's text is the console's own size, so at the default 11.5px a row is 17.25px
  // and two of them are 34.5px - which is the 3em this rule spells out, at the size the console really draws. The card
  // used to pin itself to 12px/18px and two 18px rows were 36px; that second size is what a Ctrl+wheel zoom could not
  // reach, so it is gone (see the "the card's text is the console's ONE size" test below).
  const row = 11.5 * 1.5;
  assert.equal(row * 2, 34.5);
  assert.equal(3 * 11.5, 34.5);
  // The attribute and the stylesheet are written from the same setting: the card asks the page for the number.
  assert.match(read("../public/core/assistant-command.js"), /const rows = Number\(clamp\) > 0 \? Number\(clamp\) : previewRows\(\);/);
  // …and every kind but TO is folded to it. A TO is the one exception, and it is named where the clamp is passed:
  // its body is the message a worker acts on, so no preview may stand in for the whole of it (see the module's own
  // "A TO'S MESSAGE IS NOT FOLDED").
  assert.match(read("../public/core/assistant-command.js"), /clamp: parsed\.kind === "TO" \? 0 : rows,/);
  assert.match(app, /globalThis\.wtCommandPreviewRows = cmdLookState\.rows;/);
  // The unit travels with the value: a bare number in `padding: var(--cmd-pad-top) var(--cmd-pad)` is an invalid
  // declaration and the property would fall back to 0 instead of the reader's pixels.
  assert.match(app, /const CMD_LOOK_UNITS = Object\.freeze\(\{ rows: "", side: "px", pad: "px", padTop: "px", padBottom: "px", blank: "", con: "px" \}\);/);
  assert.match(app, /root\.style\.setProperty\(CMD_LOOK_VARS\[name\], `\$\{v\}\$\{CMD_LOOK_UNITS\[name\]\}`\);/);
  assert.match(app, /const CMD_LOOK_VARS = Object\.freeze\(\{\n\s*rows: "--cmd-rows",/);
  assert.match(
    app,
    /rows: "--cmd-rows",\n\s*side: "--cmd-side",\n\s*pad: "--cmd-pad",\n\s*padTop: "--cmd-pad-top",\n\s*padBottom: "--cmd-pad-bottom",\n\s*blank: "--cmd-blank",\n\s*con: "--con-side",/,
  );
  // A card already on the page when the reader changes the count is renumbered as well as re-measured: the DOM's
  // number and the drawn fold are the same number.
  assert.match(app, /box\.setAttribute\("data-code-clamp", String\(cmdLookState\.rows\)\);/);
});

test("the card's text is the console's ONE size, head and bullets and body alike", () => {
  // The console has one size: --term-size, written on the root by Settings and overridden on a card by Ctrl+wheel.
  // The card used to pin its body and its bullets to 12px/1.5, a SECOND size neither writer could move - so a console
  // the reader zoomed to 24px carried a prompt, a Prompt: label and bullet rows still at 12px. Every one of those
  // rules now names the one size, in the console's mono face, at the card's own 1.5 ratio.
  assert.match(css, /\.code-box\.is-cmd > \.code-body \{\n  font: var\(--term-size\)\/1\.5 var\(--mono\);/);
  assert.match(css, /\.code-box\.is-cmd > \.code-bullets \{[^}]*font: var\(--term-size\)\/1\.5 var\(--mono\);/);
  assert.match(css, /\.code-box\.is-cmd > \.code-bullets \{[^}]*padding: \.25em var\(--cmd-pad, 8px\) \.42em calc\(var\(--cmd-pad, 8px\) \+ 1\.17em\);/);
  // The head is console text too: its size and its mono face come from the one property, while its weight and its
  // line-height still inherit the console around it (the reader's row spacing).
  assert.match(css, /\.code-head \{[^}]*font-family: var\(--mono\);\n  font-size: var\(--term-size\);/);
  assert.match(css, /\.code-head \{[^}]*font: inherit;/);
  // No second knob and no leftover pin: nothing in the command card writes a fixed 12px/18px size, so a zoom cannot
  // drift out of step with Settings and there is no --cmd-size for either writer to learn.
  assert.doesNotMatch(css, /font: 12px\/1\.5 var\(--mono\)/);
  assert.doesNotMatch(css, /\.code-box\.is-cmd > \.code-bullets \{[^}]*font-size: 12px/);
});

test("the card's seven settings default to exactly the look the panel had, and one is a floor of 1", () => {
  // The defaults ARE today's numbers, and they are the same numbers the stylesheet falls back to.
  assert.match(app, /const CMD_LOOK_DEFAULTS = Object\.freeze\(\{ rows: 2, side: 0, pad: 8, padTop: 0, padBottom: 0, blank: 0, con: 10 \}\);/);
  // The body's four sides, from three variables: the sides are the 8px the card has always had, and the top and the
  // bottom are 0 - which is exactly the `padding: 0 var(--cmd-pad, 8px)` this rule used to write.
  assert.match(css, /padding: var\(--cmd-pad-top, 0px\) var\(--cmd-pad, 8px\) var\(--cmd-pad-bottom, 0px\);/);
  assert.match(css, /\.code-box\.is-cmd \{ margin: calc\(4px \+ var\(--cmd-blank, 0\) \* 1\.5em\) var\(--cmd-side, 0px\); \}/);
  // The console's own text: the inset inside its box, which was 10px before these rows existed.
  assert.match(css, /\n  padding: 8px var\(--con-side, 10px\);/);
  assert.doesNotMatch(css, /\.job-cmd, \.job-out, \.job-foot \{ margin-left: var\(--con-side/);
  // The head and the bullet rows follow the same SIDE padding, so the card's texts stay in one column at any value.
  assert.match(css, /\.code-box\.is-cmd > \.code-head \{ align-items: flex-start; padding-left: var\(--cmd-pad, 8px\); padding-right: var\(--cmd-pad, 8px\); \}/);
  assert.match(css, /padding: \.25em var\(--cmd-pad, 8px\) \.42em calc\(var\(--cmd-pad, 8px\) \+ 1\.17em\);/);
  // The floor: 1 preview row is the minimum, and the ceiling is the one the markup offers (8).
  assert.match(app, /rows: \[1, 8\],/);
  assert.match(app, /const v = Number\.isFinite\(n\) \? Math\.min\(hi, Math\.max\(lo, Math\.round\(n\)\)\) : CMD_LOOK_DEFAULTS\[name\];/);
  // Seven rows in the markup, each a number box over its own id, each carrying the same floor and ceiling. The two
  // inside paddings are the SIDE padding's own range (0..32), so a reader who sets one can set the other to match.
  for (const [id, min, max] of [
    ["cmd-rows", 1, 8],
    ["cmd-side", 0, 60],
    ["cmd-pad", 0, 32],
    ["cmd-pad-top", 0, 32],
    ["cmd-pad-bottom", 0, 32],
    ["cmd-blank", 0, 4],
    ["cmd-con", 0, 60],
  ]) {
    const row = new RegExp(`<input id="${id}" type="number" inputmode="numeric" step="1" min="${min}" max="${max}">`);
    assert.match(html, row, `the ${id} row is a number box from ${min} to ${max}`);
    // The value is the STORE's, never the markup's: a shipped value attribute would be a second default.
    assert.doesNotMatch(html, new RegExp(`<input id="${id}"[^>]* value=`), `${id} draws the stored value, not a shipped one`);
  }
  // They live on the Display tab, beside the console's own text settings, and one press puts all seven back.
  const display = html.slice(html.indexOf('id="settings-panel-display"'), html.indexOf('id="settings-panel-cards"'));
  for (const id of ["cmd-rows", "cmd-side", "cmd-pad", "cmd-pad-top", "cmd-pad-bottom", "cmd-blank", "cmd-con"]) assert.ok(display.includes(`id="${id}"`), `${id} is on the Display tab`);
  assert.match(display, /<button type="button" id="cmd-look-reset"/);
  assert.match(app, /\$\("cmd-look-reset"\)\?\.addEventListener\("click", \(\) => \{/);
  // Saved in this browser under one key, and applied at boot before the first card is drawn.
  assert.match(app, /const CMD_LOOK_KEY = "wtgui\.cmdLook";/);
  assert.match(app, /localStorage\.setItem\(CMD_LOOK_KEY, JSON\.stringify\(cmdLookState\)\);/);
  assert.match(app, /initCommandCardLook\(\);/);
});

test("the two new rows are the inside padding, and the copy says so beside the blank lines' outside spacing", () => {
  // The labels a reader reads, and the shape they read in: the same `settings-row` a side padding row uses.
  const rowOf = (id) => {
    const at = html.indexOf(`id="${id}"`);
    assert.ok(at > 0, `${id} is in the markup`);
    const open = html.lastIndexOf("<label", at);
    return html.slice(open, html.indexOf("</label>", at) + "</label>".length);
  };
  // One sentence per side, in the reader's own terms: INSIDE the box, and named as the padding of the text.
  assert.match(rowOf("cmd-pad-top"), /<span>Box top padding /);
  assert.match(rowOf("cmd-pad-top"), /padding INSIDE the command card above the prompt's first row/);
  assert.match(rowOf("cmd-pad-top"), /INSIDE spacing - the blank lines above and below the card are the OUTSIDE spacing/);
  assert.match(rowOf("cmd-pad-bottom"), /<span>Box bottom padding /);
  assert.match(rowOf("cmd-pad-bottom"), /padding INSIDE the command card below the prompt's last row/);
  assert.match(rowOf("cmd-pad-bottom"), /INSIDE spacing - the blank lines above and below the card are the OUTSIDE spacing/);
  // ...and the blank lines row says which one IT is, so the two cannot be read as the same number: one is the air
  // inside the frame, the other the room the card takes in the console.
  assert.match(rowOf("cmd-blank"), /The OUTSIDE spacing/);
  assert.match(rowOf("cmd-blank"), /These blank lines are outside the card/);
  // Every command box reads the same variables: the padding is on `.code-box.is-cmd > .code-body` and nowhere is a
  // second, fixed vertical padding written over it (the base `.code-body` rule is the one the card overrides).
  assert.match(css, /\.code-body \{ padding: 4px 8px; white-space: normal; \}/);
  assert.equal((css.match(/var\(--cmd-pad-top, 0px\)/g) || []).length, 2, "one declaration and one clamp, no third copy");
  assert.doesNotMatch(css, /is-cmd[^{]*\{[^}]*padding: 0 var\(--cmd-pad/);
});

test("the preview rows are one number: the attribute moves with the fold, and junk never draws a broken card", () => {
  // The page's number, read at call time - so a repaint after the reader changes it draws the new fold.
  globalThis.wtCommandPreviewRows = 5;
  try {
    assert.equal(M.previewRows(), 5);
    assert.match(M.cardHtml(LINE, { key: "k" }), /data-code-clamp="5"/);
    assert.match(M.cardHtml(LINE, { key: "k" }), /class="code-box is-cmd is-clamped"/);
    // A caller that names its own number still wins: the harness and the tests drive the fold they measure.
    assert.match(M.cardHtml(LINE, { key: "k", clamp: 3 }), /data-code-clamp="3"/);
    // Junk, a zero and a negative cannot produce a card with no preview row at all.
    for (const junk of [0, -2, "x", null, undefined, Number.NaN]) {
      globalThis.wtCommandPreviewRows = junk;
      assert.equal(M.previewRows(), M.COMMAND_PREVIEW_ROWS, `previewRows(${String(junk)}) falls back to the default`);
      assert.match(M.cardHtml(LINE, { key: "k" }), /data-code-clamp="2"/);
    }
    // A fraction is not a row count: 3.4 rounds to 3, the way the settings row rounds what it is handed.
    globalThis.wtCommandPreviewRows = 3.4;
    assert.equal(M.previewRows(), 3);
  } finally {
    delete globalThis.wtCommandPreviewRows;
  }
  assert.equal(M.COMMAND_PREVIEW_ROWS, 2, "the two rows this card has always folded to");
});

test("a bold Prompt: label starts the body's first row, inline, and only on that row", () => {
  assert.equal(M.COMMAND_PROMPT_LABEL, "Prompt:");
  const card = M.cardHtml(PROMPT, { key: "k" });
  // Inline on the first row: the label, a space, then the prompt. Never a row of its own - a label that ate a
  // preview row would leave the reader with one row of the text they came to read.
  assert.match(card, /<div class="jl jl-text"><b class="code-prompt-label">Prompt:<\/b> read the renderer, then the fold<\/div>/);
  assert.equal((card.match(/class="code-prompt-label"/g) || []).length, 1, "one label per card");
  // The weight is the stylesheet's, and it is bold; the dots beside it are not.
  assert.match(css, /\.code-prompt-label \{ font-weight: 700; color: #e2e9f3; \}/);
  // A card whose body is empty (a SPAWN that only carries its TODOs) draws no label over nothing.
  const bulletsOnly = M.cardHtml("SPAWN IN a |", { key: "k", bullets: [{ category: "One", text: "the item" }] });
  assert.ok(bulletsOnly.includes("code-bullet"), "the card is drawn for its bullets");
  assert.ok(!bulletsOnly.includes("code-prompt-label"), "no label over an empty prompt");
});

test("display only: the copy and the executed line are what they were", () => {
  // The card carries its line in `data-ltext`, and the console's copy reads THAT - never the drawn rows, which the
  // fold marker cuts.
  assert.match(consoleJs, /if \(el\.matches && el\.matches\("\.code-box\[data-ltext\]"\)\) return String\(el\.getAttribute\("data-ltext"\) \|\| ""\);/);
  const card = M.cardHtml(PROMPT, { key: "k" });
  assert.ok(card.includes(`data-ltext="${PROMPT}"`), "the whole line travels with the card");
  // Nothing in the marker's own file parses a command line or writes a job: it is chrome over a drawn body.
  const marker = consoleJs.slice(consoleJs.indexOf("const CMD_FOLD_DOTS"), consoleJs.indexOf("const copyObserver"));
  assert.doesNotMatch(marker, /parseActions|parseCommandLine|saveJob|recordJobLine|fetch\(/);
});

// The harness that proves all of the above on a real page. It is named here because a verify script no test names is a
// script nobody runs: `npm run test:module tools/verify-command-card-look.mjs` treats that as a finding, not a pass.
test("the browser proof is wired the way the repo reads a harness, and its committed artifacts carry no machine path", () => {
  const harness = read("../tools/verify-command-card-look.mjs");
  // The runner registers a harness by its own header line, and test/harness.test.js refuses a declared one with no
  // script in package.json to run it.
  assert.match(harness.split("\n").slice(0, 40).join("\n"), /^\/\/\s*HARNESS:\s*LIVE GATE\b/m);
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(pkg.scripts["verify:command-card-look"], "node tools/verify-command-card-look.mjs");
  // It makes its own panel and its own browser profile under the OS temp folder, and it reaps both: nothing it
  // started may outlive the run.
  assert.match(harness, /mkdtempSync\(path\.join\(tmpdir\(\), "wtgui-command-card-look-"\)\)/);
  assert.match(harness, /rmSync\(dir, \{ recursive: true, force: true/);
  assert.match(harness, /alivePid/);
  // The ledger and the report are COMMITTED, so no line in them names a folder on this machine: the repo's own
  // absolute-paths gate refuses a drive letter, and a scratch folder is gone by the next run anyway.
  assert.match(harness, /function scrubString\(v\)/);
  assert.match(harness, /writeFileSync\(JSON_OUT, JSON\.stringify\(scrubDeep\(out\), null, 2\)\);/);
  assert.match(harness, /writeFileSync\(HTML_OUT, scrubString\(reportHtml\(out\)\)\);/);
  // The ledger carries the verdict, not only the pictures.
  assert.match(harness, /out\.verdict = \{ checks, failures, held: checks - failures/);
});

// A page small enough to drive the applier: `:root`'s style, the store, the one box, and a recorder for the route. The
// applier block is sliced out of public/settings.js rather than stubbed, so the case runs the code that ships.
function thoughtPage() {
  const vars = new Map();
  const posts = [];
  const resets = [];
  const els = {
    "con-thought-side": { value: "", addEventListener: () => {} },
    "con-thought-measure": { value: "", addEventListener: () => {} },
    "cmd-look-reset": { addEventListener: (type, fn) => { if (type === "click") resets.push(fn); } },
  };
  const src = read("../public/settings.js");
  const start = src.indexOf("// ---- the reasoning rows' own side margin (queue rows 1308 and 1461)");
  assert.ok(start > 0, "the applier block is in public/settings.js");
  const ctx = vm.createContext({
    state: { settings: {} },
    document: {
      documentElement: {
        style: {
          setProperty: (k, v) => vars.set(String(k), String(v)),
          removeProperty: (k) => vars.delete(String(k)),
        },
      },
      activeElement: null,
    },
    $: (id) => els[id],
    showBanner: () => {},
    apiFetch: async (route, opts) => {
      const body = String((opts && opts.body) || "{}");
      posts.push({ route, body });
      return { ok: true, json: async () => ({ px: JSON.parse(body).px }) };
    },
  });
  vm.runInContext(src.slice(start), ctx);
  ctx.vars = vars;
  ctx.posts = posts;
  ctx.clickReset = () => resets.forEach((fn) => fn());
  return ctx;
}

// ---- the reasoning rows' own side margin (queue rows 1308 and 1461) ----------------------------------------------
//
// The reader asked for the breathing room around a thinking block to be a SAVED preference like the other margins
// rather than a number baked into the stylesheet, and for the default to be today's look so nothing changes for anyone
// who never touches it. Row 1461 then settled what the number MEANS and both of its ends, because row 1308 shipped a
// difference with no floor: every value under the console's text margin computed a NEGATIVE margin, and the reasoning
// slid out over the console's left padding. Four halves, and this file is the contract for all four:
//
//   1. the ROW - a labelled number box in the same group as the card's margins, between Console text side margin and
//      the card's own use-defaults press, 10 to 60 with no value attribute (the box draws the store);
//   2. the STYLESHEET - one variable read by the thought row's rule, with the console's margin as the fallback, and the
//      row's margin written as the DIFFERENCE between the two, CLAMPED at 0 and at the room the row has: the difference
//      because the console's box already spends --con-side as its padding, the floor because a negative margin is the
//      defect, the ceiling because a large number on a narrow console must not squeeze the thought away;
//   3. the SERVER - the default and the floor (10), the ceiling (60), the boot normaliser that MIGRATES a stored 0..9 up
//      to the floor and says so, the published key, and the route that refuses a value outside the range by name;
//   4. the APPLIER - no property at all for the default, which is what leaves the row on the console's text margin.
//
// ROW 1466 THEN CENTRED THE COLUMN. The 68ch block is a reading column, so the row's leftover width is split evenly
// instead of all falling on the right (the text box's own auto side margins), and the row's 92px live-mark
// reservation fades to nothing once the console has room for the measure plus that clearance at both sides. The
// number keeps its absolute-inset meaning, its floor, its ceiling and its 10..60 range: on a console wide enough for
// the measure it is a clearance the centred column already clears, and on a narrow one it is what visibly insets the
// thought. The measure is still 68ch - the reader asked for the block to be centred, not resized.
test("the thought margin is a setting of its own: 10 follows the console's text margin, and the card's press puts it back", async () => {
  // 1. THE ROW, in the family it joins.
  const at = html.indexOf('id="con-thought-side"');
  assert.ok(at > 0, "the thought margin row is in the markup");
  const row = html.slice(html.lastIndexOf("<label", at), html.indexOf("</label>", at) + "</label>".length);
  assert.match(row, /<span>Thought side margin /);
  assert.match(row, /<input id="con-thought-side" type="number" inputmode="numeric" step="1" min="10" max="60">/);
  assert.doesNotMatch(row, /<input id="con-thought-side"[^>]* value=/, "the box draws the store, not a shipped value");
  assert.match(row, /10px is the default and is exactly what the thoughts take today/);
  assert.match(row, /A smaller number is refused on purpose/, "the copy says the floor is deliberate");
  assert.doesNotMatch(row, /0 runs the thought out to the console's own edge/, "row 1461 removed the state that put the row over the console's edge");
  const display = html.slice(html.indexOf('id="settings-panel-display"'), html.indexOf('id="settings-panel-cards"'));
  assert.ok(display.includes('id="con-thought-side"'), "it is on the Display tab");
  assert.ok(display.indexOf('id="cmd-con"') < display.indexOf('id="con-thought-side"'), "it follows the console text margin");
  assert.ok(display.indexOf('id="con-thought-side"') < display.indexOf('id="cmd-look-reset"'), "it stands inside the card's group, above the press that resets it");

  // 2. THE STYLESHEET reads one variable, keeps no pixel of its own, and CLAMPS the difference at both ends: the
  // fallback IS the console's margin (so an unset property draws the 0px difference this row has always had), the
  // floor is 0 (a negative margin is impossible), and the ceiling is the room the row keeps for its 92px reservation
  // and 24 characters of reasoning.
  const rule = (css.match(/\.jl-think\.think-row \{[^}]*--con-thought-inset[^}]*\}/) || [""])[0];
  assert.ok(rule.length, "the thought row carries its own clamped inset rule");
  assert.match(
    rule,
    /--con-thought-inset: clamp\(0px, calc\(var\(--con-thought-side, var\(--con-side, 10px\)\) - var\(--con-side, 10px\)\), calc\(\(100% - 92px - 24ch\) \/ 2\)\);/,
  );
  assert.match(rule, /margin-left: var\(--con-thought-inset\);/);
  assert.match(rule, /margin-right: var\(--con-thought-inset\);/);
  assert.doesNotMatch(css, /\.jl-think\.think-row \{[^}]*margin-(left|right): -?\d+px/);
  assert.doesNotMatch(
    css,
    /margin-left: calc\(var\(--con-thought-side, var\(--con-side, 10px\)\) - var\(--con-side, 10px\)\);/,
    "the unclamped difference - row 1461's negative margin - is gone",
  );
  assert.match(css, /\n  padding: 8px var\(--con-side, 10px\);/, "the console's own margin is still the 10px the default names");
  assert.match(css.slice(css.indexOf("/* The thought's own MEASURE")), /max-width: var\(--con-thought-measure, 68ch\);/, "row 1389's measure is still the default the variable falls back to");

  // 2b. ROW 1466 CENTRES THE COLUMN, and the setting keeps its meaning while it does. The block is placed by the text
  // box's OWN auto side margins - a 68ch cap alone left every one of the wide console's spare pixels on the right,
  // which is the hug the reader photographed - and the row's 92px live-mark reservation fades to nothing once the
  // console has room for the measure plus that clearance at both sides, so the two gutters are equal where the
  // column is centred. The measure itself is NOT resized: it is still the 68ch of row 1389.
  const measureRule = (css.match(/\.jl-think \.think-text \{[^}]*max-width: var\(--con-thought-measure, 68ch\);[^}]*\}/) || [""])[0];
  assert.ok(measureRule.length, "the thought's block rule is in the stylesheet");
  assert.match(measureRule, /margin-left: auto;/);
  assert.match(measureRule, /margin-right: auto;/);
  assert.match(measureRule, /max-width: var\(--con-thought-measure, 68ch\);/, "centred, not resized: the measure is the variable, and the variable's default is the 68ch of row 1389");
  const reserveRule = (css.match(/\.jl-think\.think-row:has\(> \.think-text\) \{[^}]*padding-right[^}]*\}/) || [""])[0];
  assert.ok(reserveRule.length, "the live-mark reservation fades to nothing where the console has room for the column");
  assert.match(reserveRule, /padding-right: clamp\(0px, calc\(var\(--con-thought-measure, 68ch\) \+ 184px - 100% \+ 2 \* var\(--con-thought-inset\)\), 92px\);/);
  assert.match(row, /centred in the room the console gives it/, "the copy says what the number now means: the clearance a centred column keeps");
  assert.match(row, /a floor under it rather than a nudge to one side/, "the copy says plainly that a wide console is not moved by the number");

  // 3. THE SERVER owns the number, its default, its FLOOR and its ceiling, migrates a stored below-floor value at boot,
  // and publishes the key on every snapshot.
  const server = read("../server.js");
  assert.match(server, /const CON_THOUGHT_SIDE_DEFAULT = 10;/);
  assert.match(server, /const CON_THOUGHT_SIDE_MIN = 10;/);
  assert.match(server, /const CON_THOUGHT_SIDE_MAX = 60;/);
  assert.match(server, /cfg\.conThoughtSide = conThoughtSideFrom\(storedThoughtSide\);/, "the key is still normalised at boot");
  assert.match(server, /await patchPanelConfig\(\{ conThoughtSide: cfg\.conThoughtSide \}\);/, "a below-floor stored value is MIGRATED, not merely clamped in memory");
  assert.match(server, /  conThoughtSide: config\.conThoughtSide,/);
  // ONE RANGE, THREE PLACES: the box's min and max, the route's refusal and the boot clamp. Widening one alone is a red
  // test rather than a value the box offers and the route refuses.
  const routeSrc = read("../routes/settings.js");
  assert.match(routeSrc, /if \(route === "\/api\/settings\/con-thought-side" && req\.method === "POST"\)/);
  assert.match(routeSrc, /asked < 10 \|\| asked > 60/);
  assert.match(routeSrc, /from 10 to 60/);
  assert.match(routeSrc, /conThoughtSideFrom,/);

  // 4. THE APPLIER: a chosen value is written as the variable, the default writes nothing, and the card's own press
  // resets this row through the route (from public/settings.js, so app.js's seven resets are untouched).
  const settingsSrc = read("../public/settings.js");
  assert.match(settingsSrc, /const CON_THOUGHT_SIDE_DEFAULT = 10;/);
  assert.match(settingsSrc, /const CON_THOUGHT_SIDE_MIN = 10;/);
  assert.match(settingsSrc, /root\.style\.removeProperty\(CON_THOUGHT_SIDE_VAR\)/);
  assert.match(settingsSrc, /root\.style\.setProperty\(CON_THOUGHT_SIDE_VAR, `\$\{v\}px`\)/);
  assert.match(settingsSrc, /applyConThoughtSide\(\);\s+paintConThoughtSideSetting\(\);/, "the snapshot hook paints it");
  assert.match(settingsSrc, /\$\("cmd-look-reset"\)\?\.addEventListener\("click", \(\) => void resetConThoughtSide\(\)\);/);
});

test("the applier writes no property at the default, writes 24px at 24, and never draws a number under the floor", async () => {
  const page = thoughtPage();
  assert.equal(page.applyConThoughtSide(), 10, "the store's absent key is the default");
  assert.equal(page.vars.has("--con-thought-side"), false, "the default writes nothing: the row keeps the console's text margin");
  page.state.settings.conThoughtSide = 24;
  assert.equal(page.applyConThoughtSide(), 24);
  assert.equal(page.vars.get("--con-thought-side"), "24px", "a chosen value is the one property written");
  // ROW 1461's FLOOR, from both directions: a store that still carries 4 (row 1308's range) and a half-typed key both
  // draw the floor, never a number the stylesheet would turn into a negative margin.
  page.state.settings.conThoughtSide = 4;
  assert.equal(page.applyConThoughtSide(), 10, "a stored 4 is drawn at the floor");
  assert.equal(page.vars.has("--con-thought-side"), false, "and 10 is the property-less default, so nothing of 4 survives");
  assert.equal(page.applyConThoughtSide(3), 10, "a keystroke under the floor is drawn at the floor");
  assert.equal(page.vars.has("--con-thought-side"), false);
  // A hand-edited file outside the range is pulled into it rather than drawn as typed.
  page.state.settings.conThoughtSide = 999;
  assert.equal(page.applyConThoughtSide(), 60);
  // THE CARD'S PRESS. The button the card already carries resets this row too, and it saves the default through the
  // route rather than only looking like it did.
  page.state.settings.conThoughtSide = 24;
  page.applyConThoughtSide();
  page.clickReset();
  await new Promise((r) => setTimeout(r, 20));
  const saved = page.posts.find((c) => c.route === "/api/settings/con-thought-side");
  assert.ok(saved, "the press posts to the row's own route");
  assert.equal(JSON.parse(saved.body).px, 10, "the press saves the default, not a second guess at it");
  assert.equal(page.state.settings.conThoughtSide, 10);
  assert.equal(page.vars.has("--con-thought-side"), false, "and the drawing is back to today's look");
});

test("the thought margin route stores the number, refuses anything under the floor, and migrates a stored one at boot", async () => {
  // A stored value is read back at boot, which is the half a page reload needs: the applier paints from the payload.
  // `published` is that payload - the name is not `boot`, which is the kit's panel starter this test calls first.
  const panel = await boot({ config: { conThoughtSide: 33 } });
  try {
    const published = await (await fetch(`${panel.base}/api/config`)).json();
    assert.equal(published.conThoughtSide, 33, "config.json's number is what the boot publishes");
    const saved = await post(panel.base, "/api/settings/con-thought-side", { body: { px: 24 } });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.json.px, 24);
    assert.equal(saved.json.settings.conThoughtSide, 24, "the snapshot's own key carries it");
    assert.equal(JSON.parse(readFileSync(panel.configPath, "utf8")).conThoughtSide, 24, "the file is the durable half");
    for (const bad of [61, 9, 4, 0, -1, 12.5, "wide", ""]) {
      const refused = await post(panel.base, "/api/settings/con-thought-side", { body: { px: bad } });
      assert.equal(refused.status, 400, `px ${JSON.stringify(bad)} is refused: ${refused.text}`);
      assert.match(refused.json.error, /10 to 60/);
    }
    const missing = await post(panel.base, "/api/settings/con-thought-side", { body: {} });
    assert.equal(missing.status, 400);
    assert.match(missing.json.error, /pass px/);
    assert.equal(
      JSON.parse(readFileSync(panel.configPath, "utf8")).conThoughtSide,
      24,
      "a refused write leaves the last good value in the file",
    );
  } finally {
    await panel.stop();
  }
});

test("a config.json that still carries row 1308's below-floor number is migrated to 10 in the file, not reinterpreted", async () => {
  const panel = await boot({ config: { conThoughtSide: 4 } });
  try {
    const published = await (await fetch(`${panel.base}/api/config`)).json();
    assert.equal(published.conThoughtSide, 10, "the number in force is the floor");
    assert.equal(JSON.parse(readFileSync(panel.configPath, "utf8")).conThoughtSide, 10, "and the file itself was rewritten");
  } finally {
    await panel.stop();
  }
});

// ---- the reasoning block's own WIDTH (queue row 1475) ------------------------------------------------------------
//
// Rows 1461 and 1466 settled WHERE the reasoning block sits - its inset and its centring - but its width was a
// hard-coded 68ch in public/console.css that no setting could reach, so the reader's "Thought side margin" moved the
// row and the column never widened. The width is a setting of its own now, and this file is the contract for the four
// halves of it: the ROW beside the side margin (40..140 ch, no shipped value), the STYLESHEET reading one variable
// with 68ch as the fallback in BOTH of its hard-coded uses (the measure and the 92px live-mark reservation), the
// SERVER owning the default, the range, the boot normaliser and the published key, and the APPLIER writing nothing at
// 68 - which is what leaves everyone's current view exactly as it was.
test("the thought width is a setting of its own: 68ch is the default, 40 to 140 the range, and the side margin says it is the clearance", async () => {
  // 1. THE ROW, in the same group and right after the side margin it is the partner of.
  const at = html.indexOf('id="con-thought-measure"');
  assert.ok(at > 0, "the thought width row is in the markup");
  const row = html.slice(html.lastIndexOf("<label", at), html.indexOf("</label>", at) + "</label>".length);
  assert.match(row, /<span>Thought width /);
  assert.match(row, /<input id="con-thought-measure" type="number" inputmode="numeric" step="1" min="40" max="140">/);
  assert.doesNotMatch(row, /<input id="con-thought-measure"[^>]* value=/, "the box draws the store, not a shipped value");
  assert.match(row, /The reasoning block's WIDTH/, "the copy names what the dial is");
  assert.match(row, /Thought side margin above is the CLEARANCE/, "the copy says which dial is clearance and which is width");
  assert.match(row, /68 is the default and exactly the width the thoughts have always drawn/, "the copy says the default changes nothing");
  // ...and the side margin says the same thing from its side, so neither row can be read as the other.
  const sideAt = html.indexOf('id="con-thought-side"');
  const sideRow = html.slice(html.lastIndexOf("<label", sideAt), html.indexOf("</label>", sideAt) + "</label>".length);
  assert.match(sideRow, /the CLEARANCE, not the width/, "the side margin is named as the clearance");
  assert.match(sideRow, /The width of the block itself is the next row, Thought width/, "and it points at the width row");
  const display = html.slice(html.indexOf('id="settings-panel-display"'), html.indexOf('id="settings-panel-cards"'));
  assert.ok(display.indexOf('id="con-thought-side"') < display.indexOf('id="con-thought-measure"'), "the width follows the side margin");
  assert.ok(display.indexOf('id="con-thought-measure"') < display.indexOf('id="cmd-look-reset"'), "and stands above the press that resets it");

  // 2. THE STYLESHEET reads ONE variable in BOTH places the 68ch used to be typed: the measure itself and the
  // reservation/ceiling arithmetic, which is what makes a wider column reserve its own room instead of being drawn
  // under the live mark.
  const measureRule = (css.match(/\.jl-think \.think-text \{[^}]*\}/) || [""])[0];
  assert.match(measureRule, /max-width: var\(--con-thought-measure, 68ch\);/, "the measure is the variable, falling back to 68ch");
  const reserveRule = (css.match(/\.jl-think\.think-row:has\(> \.think-text\) \{[^}]*\}/) || [""])[0];
  assert.match(reserveRule, /calc\(var\(--con-thought-measure, 68ch\) \+ 184px - 100% \+ 2 \* var\(--con-thought-inset\)\)/, "the reservation and ceiling math read the same variable");
  assert.doesNotMatch(css, /\.jl-think \.think-text \{[^}]*max-width: 68ch;/, "no hard-coded measure is left in the block's rule");
  assert.doesNotMatch(css, /padding-right: clamp\(0px, calc\(68ch[^)]*\)/, "no hard-coded measure is left in the reservation");

  // 3. THE SERVER owns the default, the range and the boot normaliser, publishes the key on every snapshot, and hands
  // the normaliser to the route.
  const server = read("../server.js");
  assert.match(server, /const CON_THOUGHT_MEASURE_DEFAULT = 68;/);
  assert.match(server, /const CON_THOUGHT_MEASURE_MIN = 40;/);
  assert.match(server, /const CON_THOUGHT_MEASURE_MAX = 140;/);
  assert.match(server, /function conThoughtMeasureFrom\(value\)/);
  assert.match(server, /cfg\.conThoughtMeasure = conThoughtMeasureFrom\(storedThoughtMeasure\);/, "the key is normalised at boot");
  assert.match(server, /await patchPanelConfig\(\{ conThoughtMeasure: cfg\.conThoughtMeasure \}\);/, "an out-of-range stored value is MIGRATED, not merely clamped in memory");
  assert.match(server, /  conThoughtMeasure: config\.conThoughtMeasure,/, "the snapshot carries it");
  assert.match(server, /conThoughtSideFrom, conThoughtMeasureFrom, rebuildPool/, "and the route gets the normaliser");

  // 4. THE ROUTE refuses outside 40..140 by name and stores inside it.
  const routeSrc = read("../routes/settings.js");
  assert.match(routeSrc, /if \(route === "\/api\/settings\/con-thought-measure" && req\.method === "POST"\)/);
  assert.match(routeSrc, /asked < 40 \|\| asked > 140/);
  assert.match(routeSrc, /from 40 to 140/);
  assert.match(routeSrc, /conThoughtMeasureFrom,/);
  assert.match(routeSrc, /await patchPanelConfig\(\{ conThoughtMeasure: ch \}\);/, "the file is the durable half");

  // 5. THE APPLIER: 68 writes NOTHING (the sheet's fallback is the default), a chosen number is written in ch, and the
  // same press that resets the side margin resets the width.
  const settingsSrc = read("../public/settings.js");
  assert.match(settingsSrc, /const CON_THOUGHT_MEASURE_DEFAULT = 68;/);
  assert.match(settingsSrc, /const CON_THOUGHT_MEASURE_MIN = 40;/);
  assert.match(settingsSrc, /const CON_THOUGHT_MEASURE_MAX = 140;/);
  assert.match(settingsSrc, /root\.style\.removeProperty\(CON_THOUGHT_MEASURE_VAR\)/);
  assert.match(settingsSrc, /root\.style\.setProperty\(CON_THOUGHT_MEASURE_VAR, `\$\{v\}ch`\)/);
  assert.match(settingsSrc, /applyConThoughtMeasure\(\);\s+paintConThoughtMeasureSetting\(\);/, "the snapshot hook paints it");
  assert.match(settingsSrc, /\$\("cmd-look-reset"\)\?\.addEventListener\("click", \(\) => void resetConThoughtMeasure\(\)\);/, "the card's press resets it through the route");
});

test("the width applier writes no property at 68, writes 40ch and 96ch at those numbers, and never draws outside 40..140", async () => {
  const page = thoughtPage();
  assert.equal(page.applyConThoughtMeasure(), 68, "the store's absent key is the default");
  assert.equal(page.vars.has("--con-thought-measure"), false, "the default writes nothing: the sheet's 68ch fallback draws the row everyone has");
  page.state.settings.conThoughtMeasure = 96;
  assert.equal(page.applyConThoughtMeasure(), 96);
  assert.equal(page.vars.get("--con-thought-measure"), "96ch", "a chosen value is the one property written, in ch");
  page.state.settings.conThoughtMeasure = 40;
  assert.equal(page.applyConThoughtMeasure(), 40);
  assert.equal(page.vars.get("--con-thought-measure"), "40ch", "the floor of the range is a real measure");
  page.state.settings.conThoughtMeasure = 140;
  assert.equal(page.applyConThoughtMeasure(), 140);
  assert.equal(page.vars.get("--con-thought-measure"), "140ch", "and so is its ceiling");
  // A store outside the range - a hand-edited file - is pulled into it rather than drawn as typed.
  page.state.settings.conThoughtMeasure = 999;
  assert.equal(page.applyConThoughtMeasure(), 140);
  assert.equal(page.vars.get("--con-thought-measure"), "140ch");
  page.state.settings.conThoughtMeasure = 12;
  assert.equal(page.applyConThoughtMeasure(), 40);
  page.state.settings.conThoughtMeasure = 68;
  assert.equal(page.applyConThoughtMeasure(), 68);
  assert.equal(page.vars.has("--con-thought-measure"), false, "and 68 is the property-less default, so nothing of the old number survives");
  // THE CARD'S PRESS resets BOTH reasoning rows, each through its own route.
  page.state.settings.conThoughtMeasure = 120;
  page.applyConThoughtMeasure();
  page.clickReset();
  await new Promise((r) => setTimeout(r, 20));
  const saved = page.posts.find((c) => c.route === "/api/settings/con-thought-measure");
  assert.ok(saved, "the press posts to the width row's own route");
  assert.equal(JSON.parse(saved.body).ch, 68, "the press saves the default, not a second guess at it");
  assert.equal(page.state.settings.conThoughtMeasure, 68);
  assert.equal(page.vars.has("--con-thought-measure"), false, "and the drawing is back to the width everyone has");
});

test("the thought width route stores the number, refuses anything outside 40..140, and migrates a stored one at boot", async () => {
  const panel = await boot({ config: { conThoughtMeasure: 96 } });
  try {
    const published = await (await fetch(`${panel.base}/api/config`)).json();
    assert.equal(published.conThoughtMeasure, 96, "config.json's number is what the boot publishes");
    const saved = await post(panel.base, "/api/settings/con-thought-measure", { body: { ch: 120 } });
    assert.equal(saved.status, 200, saved.text);
    assert.equal(saved.json.ch, 120);
    assert.equal(saved.json.settings.conThoughtMeasure, 120, "the snapshot's own key carries it");
    assert.equal(JSON.parse(readFileSync(panel.configPath, "utf8")).conThoughtMeasure, 120, "the file is the durable half");
    for (const bad of [39, 141, 0, 200, 12.5, "wide", ""]) {
      const refused = await post(panel.base, "/api/settings/con-thought-measure", { body: { ch: bad } });
      assert.equal(refused.status, 400, `ch ${JSON.stringify(bad)} is refused: ${refused.text}`);
      assert.match(refused.json.error, /40 to 140/);
    }
    const missing = await post(panel.base, "/api/settings/con-thought-measure", { body: {} });
    assert.equal(missing.status, 400);
    assert.match(missing.json.error, /pass ch/);
    assert.equal(
      JSON.parse(readFileSync(panel.configPath, "utf8")).conThoughtMeasure,
      120,
      "a refused write leaves the last good value in the file",
    );
  } finally {
    await panel.stop();
  }
  // A hand-edited number outside the range is migrated into it in the file, and the boot says so.
  const clamped = await boot({ config: { conThoughtMeasure: 500 } });
  try {
    const published = await (await fetch(`${clamped.base}/api/config`)).json();
    assert.equal(published.conThoughtMeasure, 140, "the number in force is the ceiling");
    assert.equal(JSON.parse(readFileSync(clamped.configPath, "utf8")).conThoughtMeasure, 140, "and the file itself was rewritten");
  } finally {
    await clamped.stop();
  }
});
