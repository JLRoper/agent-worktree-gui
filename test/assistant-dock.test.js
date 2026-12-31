import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceRegion } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const cssRaw = readStyleSheets();
const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, ""); // the prose explains the rules the dock no longer needs
const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const code = assistant.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

// The assistant is DOCKED BY DEFAULT: a column that takes layout width beside the board, so there is no overlay left
// to cover anything with. A floating window is an opt-in mode of one assistant (`dock` in its own settings file,
// `#assistant.is-floating` in the stylesheet) and never the rule the page boots with. These guard what makes that
// true — the frame, the chrome that went with the old always-floating window, and the one number the rail remembers
// — plus the clamp, which is the only arithmetic in it.

test("the assistant is docked by default, and the float is a class the setting turns on", () => {
  // `#assistant`, not `.assistant`: the rule is scoped to the rail's id because the chart's owner cell used to carry
  // `class="assistant"` and inherited the whole dock — a 480px sticky flex column in the middle of the table.
  const rule = css.match(/\n#assistant \{([^}]*)\}/);
  assert.ok(rule, "no #assistant rule");
  assert.doesNotMatch(rule[1], /position:\s*fixed/, "a fixed rail covers the board — the whole point of the dock");
  assert.match(rule[1], /position:\s*sticky/, "the rail stays put while the board scrolls under it");
  assert.match(rule[1], /flex:\s*0 0 auto/, "the rail must take layout width, not overlay the board");
  assert.doesNotMatch(rule[1], /min-width|max-width/,
    "a CSS cap smaller than the JS clamp makes the rail stop while the pointer keeps moving — the measured bug");
  // The other mode: fixed, and reachable only through the class `applyFrame` writes from an assistant's setting. A
  // reader who never touched the row never gets this rule, which is what "docked by default" has to mean.
  const floatRule = css.match(/\n#assistant\.is-floating \{([^}]*)\}/);
  assert.ok(floatRule, "the floating mode has no rule");
  assert.match(floatRule[1], /position:\s*fixed/, "the float is the window");
  assert.match(assistant, /el\.classList\.toggle\("is-floating", mode === "floating"\)/, "and the setting is what puts it there");
  // The board is laid out BESIDE it, in one row, and the row wraps so the footer can be its last line.
  assert.match(css, /\.shell \{ display: flex; flex-wrap: wrap; align-items: flex-start; \}/);
  assert.match(css, /\.shell > main \{ flex: 1 1 0; min-width: 0; \}/,
    "a basis of `auto` makes the wrap decision on the board's content width and pushes the rail onto its own line");
  assert.match(css, /\.shell > \.foot \{ flex: 1 0 100%; \}/,
    "the footer is the row's last line, and it is what makes the rail's sticky box reach the bottom of the page");
  // The rail is in the row, not before it.
  const shell = html.slice(html.indexOf('<div class="shell">'), html.indexOf("</footer>"));
  assert.ok(shell.includes('<main>') && shell.includes('<aside id="assistant"'), "main and the rail share the row");
  assert.ok(shell.indexOf("<main>") < shell.indexOf('<aside id="assistant"'), "the board comes first, the rail after it");
});

test("the always-floating window's chrome is gone: no second drag head, no grips, no maximize, no pin", () => {
  assert.doesNotMatch(html, /id="as-drag"/, "the drag head is gone");
  assert.doesNotMatch(html, /as-grips|data-dir=/, "the eight grabs are gone");
  assert.doesNotMatch(html, /btn-as-max|btn-as-pin/, "maximize and pin are gone");
  assert.doesNotMatch(css, /\.as-grip|\.as-full|#btn-as-max|#btn-as-pin/);
  // `.is-pinned` is not the rail's any more: it is the initiative card's pin, carried by three rules that are all
  // scoped to `#as-initiatives` (init-mini.init-pin, init-card, and init-card.is-titlecard). The old rail rule was
  // `.assistant.is-pinned`, so the guard is the scope: no rule outside the initiatives pane may own the class.
  const pinnedRules = css.match(/[^{}]*\.is-pinned[^{}]*\{/g) || [];
  for (const rule of pinnedRules) {
    assert.match(rule, /#as-initiatives /,
      `the rail's pin is gone; only the initiatives pane may own .is-pinned: ${rule.trim()}`);
  }
  assert.doesNotMatch(code, /assistantRect|RECT_KEY|assistantFull|assistantPinned|setAssistantFull|onOutsidePress/,
    "the saved rect, the fullscreen mode, the pin and the outside-press close are all gone");
  // One grab is left, and it is the edge the rail shares with the board.
  assert.equal((html.match(/id="as-split"/g) || []).length, 1);
  assert.match(css, /\.as-split \{[^}]*cursor: ew-resize/, "the rail's edge is the one thing that resizes it");
  assert.match(css, /\.as-split \{[^}]*touch-action: none/, "a touch drag on the edge must resize, not scroll the board");
});

test("one close toggle, and the topbar button is the other way in", () => {
  assert.equal((html.match(/id="btn-as-close"/g) || []).length, 1, "exactly one close toggle");
  assert.match(html, /id="btn-assistant"/, "the topbar's Assistant button is still the way in");
  assert.match(code, /as\$\("btn-as-close"\)\?\.addEventListener\("click", \(\) => toggleAssistant\(false\)\)/);
  assert.match(code, /as\$\("btn-assistant"\)\?\.classList\.toggle\("is-on"/);
});

test("the width is remembered, not a rect", () => {
  assert.match(code, /const DOCK_KEY = "wm\.assistantWidth"/);
  assert.match(code, /localStorage\.setItem\(DOCK_KEY, String\(Math\.round\(w\)\)\)/);
  // The page's state, read through public/assistant.js's one accessor (bug #23): the six lines that used to read
  // `state` bare at that file's load write through the same door.
  assert.match(code, /page\.assistantWidth = page\.assistantWidth \?\? readDockWidth\(\)/);
  assert.doesNotMatch(code, /JSON\.parse\(localStorage\.getItem\(DOCK_KEY/,
    "a width is one number, not a rect to parse");
});

test("the width is clamped to a 340px floor, half the window, and a 420px board floor", () => {
  // The band is read out of the source rather than restated here, so a change to it has to change this test.
  const band = Object.fromEntries(
    [...assistant.matchAll(/const (DOCK_(?:MIN|SHARE|DEFAULT|HARD_MIN)|BOARD_MIN) = ([0-9.]+);/g)].map((m) => [m[1], Number(m[2])]),
  );
  assert.deepEqual(band, { DOCK_MIN: 340, DOCK_SHARE: 0.5, BOARD_MIN: 420, DOCK_HARD_MIN: 240, DOCK_DEFAULT: 480 });
  const clamp = new Function(
    "DOCK_MIN", "DOCK_SHARE", "BOARD_MIN", "DOCK_HARD_MIN", "DOCK_DEFAULT",
    `${sliceRegion(assistant, "dock width", "dock width")}; return clampDockWidth;`,
  )(band.DOCK_MIN, band.DOCK_SHARE, band.BOARD_MIN, band.DOCK_HARD_MIN, band.DOCK_DEFAULT);
  // The ordinary case: the reader's number, inside the band.
  assert.equal(clamp(480, 1247, 1), 480);
  assert.equal(clamp(340, 1247, 1), 340);
  // The cap is HALF the window, not a pixel ceiling: 1600 is 800, where the old 640px maximum stopped a reader on a
  // wide screen at 40% of the row.
  assert.equal(clamp(900, 1600, 1), 800, "half a 1600px window is the cap");
  assert.equal(clamp(700, 1600, 1), 700, "and a width under the cap is drawn as asked");
  // Past either end of the band.
  assert.equal(clamp(200, 1247, 1), 340, "a narrower width than the floor is the floor");
  assert.equal(clamp(900, 1247, 1), 623, "a wider width than the cap is the cap (half of 1247)");
  // The board's floor is the cap's other stop: 900 - 420 = 480 is more than half of 900, so the half wins here.
  assert.equal(clamp(900, 900, 1), 450);
  // The two floors meet at an 840px window: 420 each, no argument.
  assert.equal(clamp(900, 840, 1), 420);
  // A window too narrow for both floors: the board keeps its 420 and the rail takes what is left.
  assert.equal(clamp(900, 800, 1), 380, "the board's floor outranks the rail's on a narrow window");
  assert.equal(clamp(900, 700, 1), 280);
  // ...until what is left is not a rail at all, which is the one bound that beats the board's floor.
  assert.equal(clamp(900, 600, 1), 240);
  assert.equal(clamp(900, 400, 1), 240);
  // The cap is measured in the layout px the width is stored in, so a zoomed page cannot hand the rail more of the
  // window than it would at 100%: 1247 client px at 1.3 zoom is 959 layout px, half of which is 479.
  assert.equal(clamp(900, 1247, 1.3), 479);
  // Nothing remembered, or nonsense remembered: the default, clamped.
  assert.equal(clamp(null, 1247, 1), 480);
  assert.equal(clamp("nonsense", 1247, 1), 480);
  assert.equal(clamp(0, 1247, 1), 480);
});

test("the rail is measured against the window, and the topbar is measured rather than assumed", () => {
  assert.match(code, /function viewportBox\(\)/, "the rail's height must read the viewport itself");
  assert.match(code, /clientWidth[\s\S]{0,80}clientHeight/, "and read the LAYOUT viewport");
  assert.doesNotMatch(code, /visualViewport/,
    "visualViewport excludes the classic scrollbar, so a rail sized against it is narrower than its row");
  assert.match(code, /document\.querySelector\("\.topbar"\)\?\.getBoundingClientRect\(\)\.height/,
    "the topbar wraps to a second row on a narrow window: its height is measured, not assumed");
  assert.match(code, /new ResizeObserver\(/, "and followed when it changes");
  assert.match(code, /shell\.style\.minHeight = cssPx\(h, z\)/,
    "the row must be at least as tall as the rail, or sticky runs out of containing block at the end of a short board");
});

test("room the rail gains goes into the open turn's console, not into blank panel", () => {
  assert.match(code, /classList\.toggle\("is-slack"/, "assistant.js must mark the turn that takes the room");
  assert.match(code, /openNewestTurn\(\)/, "a resize with every turn folded must open the newest");
  // The two rules have equal specificity with the `flex: 0 0 auto` set, so order is the whole mechanism.
  const zeroIndex = css.lastIndexOf("> .turn:not(.folded) .job-out { max-height: none; flex: 0 0 auto;");
  const slackIndex = css.lastIndexOf("> .turn.is-slack { flex: 1 0 auto; }");
  assert.ok(zeroIndex > 0 && slackIndex > zeroIndex, "the .is-slack flex rules must come AFTER the flex: 0 0 auto set");
  // GROW, NEVER SHRINK. An overflowing transcript has no room to gain, and a shrink factor (`1 1 auto`) spent the
  // whole overflow on this one turn: it collapsed to a zero-height box while its console painted outside it, behind
  // the sticky composer — the newest message disappearing under the reply box. `1 0 auto` keeps the turn at its
  // content's height at every width and in both frames; tools/verify-assistant-dock-overlap.mjs measures it.
  assert.doesNotMatch(css, /> \.turn\.is-slack { flex: 1 1 auto; }/, "the slack turn must not shrink below its content");
  assert.match(css, /\.job-body:has\(> \.turn\.is-slack\)::before \{ content: none; \}/,
    "the spacer above the turns must stand down when a turn can take the room");
});

test("with every turn folded the composer block sits under the head and the grey space falls below it", () => {
  // The spacer before the turns exists so a SHORT, OPEN conversation starts at its foot. With every turn folded there
  // is no console to read and the thing the card is for is the box the reader types in: the spacer stands down,
  // flex-start leaves the rows + composer + usage strip under the head, and the free room is painted below them.
  // tools/verify-composer-top.mjs measures both states in a real browser at two heights; these pin the mechanism.
  assert.match(css, /\.job-body:not\(:has\(> \.turn:not\(\.folded\)\)\)::before \{ content: none; \}/,
    "the spacer must stand down when no turn is open, or the composer stays at the foot of an empty panel");
  assert.match(css, /\.job-body::before \{ content: ""; flex: 1 0 auto; \}/,
    "and it must still exist for the short, open conversation it was written for");
  // Both states keep the composer sticky and the strip UNDER the reply box, which is the composer's own child order:
  // a `column-reverse` or an `order` that moved the figures above the box would read as the strip moving, not the card.
  assert.match(css, /\.job-body > \.reply \{ position: sticky; bottom: 0;/, "the composer stays pinned in both states");
  assert.match(css, /\.job-body > \.job-foot \{ position: static; flex: none; \}/,
    "and the outcome line stays in flow, never a second item pinned to the same edge");
  // The reply box and the strip are drawn in the card template, which moved to public/render-jobs.js with step 7
  // of docs/reports/module-map-2026-11-07.html and was split in two there; the page's whole job-card load order
  // is read so the order is pinned wherever the card lives.
  const card = [
    "../public/board/stream-body.js",
    "../public/board/conversation.js",
    "../public/render-jobs.js",
    "../public/app.js",
  ].map((f) => readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
  const boxAt = card.indexOf('class="reply-box');
  const stripAt = card.indexOf('class="job-stats-slot"');
  assert.ok(boxAt > 0 && stripAt > boxAt, "the token strip is the reply box's FOLLOWING sibling, never above it");
});
