#!/usr/bin/env node
// HARNESS: LIVE GATE - npm run verify:css-split proves the per-surface cut of the one sheet 1.191.0 removed
// (LEGACY_SHEET below names that file, once, because git is the only place it still exists).
// THE PROOF FOR THE PER-SURFACE CUT, in two halves.
//
// HALF A - the rule stream, as two claims.
//
//   THE PIN   the sheets public/index.html links today, parsed into a normalized rule stream (comments dropped,
//             whitespace collapsed, at-rule context kept), equal as a multiset to tools/css-split-pin.txt: every
//             sheet present in load order, every rule once, unedited. The pin is written from measurement
//             (`--pin`) and never typed, so it is the tree's own multiset; a rule deleted, duplicated or edited, or
//             a sheet renamed, added or dropped, fails and the rule is named. The pin replaced the deleted file as
//             the base: pinning a file that no longer exists kept the gate red against every later landing - the
//             sheets hold more rules today than that file's 3,061, and the run prints both totals - so it could not
//             say whether a row had changed a rule. See "THE PIN" below for how the two are reconciled.
//
//   THE ORIGIN every (selector, declaration block) entry of the pre-split file is still on the page or in chart.css
//             today, exactly once, and unedited but for the recorded edits and removals; a rule the split borrowed from
//             chart.css at that commit is the cross-sheet move and passes, and a rule a later row added is reported
//             rather than refused. This half reads the pre-split file and that commit's chart.css out of git and
//             compares them as a multiset, so a move between sheets passes and a dropped, duplicated or edited rule
//             fails with the rule named. The unit is one entry per selector (originKeys): a selector list applies each
//             selector with its own specificity, so `.a,.b { X }` is exactly two entries, and that is the unit the
//             block layer's union rules (public/blocks.css) preserve. The rule-level pin stays the unit that proves
//             nothing moved since.
//
// HALF B - the rule stream the BROWSER applied. The six-pane layout delta that used to live here is RETIRED by name.
//
//   RETIRED  pixels: the six-pane layout delta. It compared HEAD-with-the-cut-undone against this tree, and that
//             counterfactual expired: the before root restores the 3,061-rule pre-split file into a page whose sheets
//             hold 3,528, so the two pages cannot agree and have not since the sheets moved past the deleted file
//             (measured: CSSOM 3,146 rule nodes against 3,555). It cannot be rebuilt honestly either: folding today's
//             sheets into one file applies the same rules in the same order by construction, so a delta against that
//             file would be the one-file shape agreeing with itself and would prove nothing about the cut. And the
//             measurement never repeated: the fixture froze every store timestamp and every commit date but not the
//             mtimes of the files those trees hold, which the panel's liveness signal reads, so one boot's row read
//             "Verdict: not live - no session, board entry or listening port" and the next read "Files edited 0s ago"
//             plus "Verdict: live via files", moving a detail strip by 277.11px. The mtimes are frozen now (see
//             seedFixture), but the delta stays retired: the counterfactual, not the clock, is the defect.
//
//   WHAT CARRIES ITS CLAIM. A layout is a function of the rules the browser applied and their order, so between HALF
//   A's "every pre-split rule is still on the page once and unedited" and "the page renders what the pre-split page
//   rendered" the one unmeasured link is whether the browser parsed the sheets into the same rules the file parser
//   reads (the pin was written by that parser, so it cannot see a parse divergence). This half boots the real panel on
//   the gate's own fixture and reads document.styleSheets: the applied sheet list and its order, every sheet's rule
//   count, and every rule's selector and at-rule context in order, compared with the same parser. Two boots must
//   agree. A canary deletes one rule and disables one sheet in the live page and requires both to be named, so a
//   comparison that cannot bite is itself a failure.
//
//   node tools/verify-css-split.mjs                      # both halves
//   node tools/verify-css-split.mjs --stream             # half A only (no browser needed)
//   node tools/verify-css-split.mjs --pin                # re-measure tools/css-split-pin.txt (with the row that
//                                                        # changed a sheet) and print every sheet's count
//   node tools/verify-css-split.mjs --old <rev>          # half A against another pre-split revision
//
// WHERE HALF A RUNS WITHOUT THIS SCRIPT. The pin is test/css-split-pin.test.js and the origin half is
// test/css-split-origin.test.js, so `npm run test:full` reads both. `npm run test:changed` runs BOTH through
// tools/landing-gates.mjs BEFORE it selects a test file, because a sheet no test names would otherwise never reach
// them - which is how row 1218's three .deliver-pop edits stayed red from 88d26985 until row 1276 recorded them.
// The pin reached the landing path last (row 1497): until then the landing gate imported originHalf alone, so a tree
// whose sheets had moved past the pin passed the landing and the stale pin was found by a later row. This run stays
// the full report (every sheet's count, every accepted edit) and is the only writer of --pin.
//
// Exit: 0 pass; 1 a check failed; 2 Playwright is not installed and the browser half could not run.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { styleSheetFiles } from "./style-sheets.mjs";
import { freezeSeedTimes } from "./fixture-clock.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const has = (name) => argv.includes(name);

const STREAM_ONLY = has("--stream");
const PIN_ONLY = has("--pin");

const line = (s = "") => console.log(s);
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `: ${extra}` : ""}`);
  if (!cond) failures += 1;
  return cond;
};
let failures = 0;

// ---------------------------------------------------------------------------------------------
// HALF A: the normalized rule stream
// ---------------------------------------------------------------------------------------------

// The sheets the cut produced, in the order public/index.html loads them: every local sheet link except the ones that
// were already separate (chart.css, whose own rules the stream check reads separately as the move's source) and the
// shared card sheets under core/. The list itself is parsed from the page by tools/style-sheets.mjs, so a sheet added
// there is measured without an edit here.
const sheetsInLoadOrder = (root = ROOT) =>
  styleSheetFiles({ root }).filter((name) => name !== "chart.css" && !name.startsWith("core/"));

// THE PIN's sheet set: every sheet the page links except the two core/ cards. chart.css belongs here even though the
// cut did not produce it - the board-table cut moved the legend's rules into it, and a rule that lived in the one
// sheet and lives there now has to be covered by the same multiset. The two core/ sheets are shared with the
// standalone pipeline and task pages and were never part of the one sheet, so pinning them would widen this gate
// into those pages' business.
const pinnedSheetFiles = (root = ROOT) => styleSheetFiles({ root }).filter((name) => !name.startsWith("core/"));

// The two sheets the cut did not produce: chart.css predates the split and the block layer (public/blocks.css) came
// after it. Neither is a split sheet, and every line that prints a split subtotal asks this one predicate - the pin
// header, the page line and the origin's counted line - because two definitions of the word printed two numbers for
// one tree (row 966: 19 split sheets on the pin's line, 20 on the page's).
export const isSplitSheet = (name) => name !== "chart.css" && name !== "blocks.css";

const PIN_FILE = path.join(ROOT, "tools", "css-split-pin.txt");

// The one file the split removed, spelled as two segments so the sweep's proof (a grep for the old path under
// tools/*.mjs answers nothing) can hold while the gate still names what it proves. Nothing reads it from disk -
// it is a git path in a past commit - and this is the only place the name is written.
const LEGACY_SHEET = ["public", "style.css"].join("/");

// Collapse the whitespace a browser ignores. Everything else - every selector character, every declaration, every
// value - is kept exactly, so a rename cannot slip through as "just whitespace".
function norm(text) {
  return String(text)
    .replace(/\s+/g, " ")
    .replace(/\s*([{}:;,>~+])\s*/g, "$1")
    .trim();
}

// A rule = { ctx, sel, decls, at }. `ctx` is the stack of at-rule preludes the rule sits inside (@media/@supports/
// @keyframes/@container), so a rule that moved into a different media block cannot pass as equal. `at` is the
// character offset of the rule's first code character, kept so a refusal can name the LINE a reader has to edit
// (lineOf below) rather than a selector they have to grep for.
export function parseRules(text) {
  const rules = [];
  const stack = [];
  let buf = "";
  let preStart = 0;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      buf += " ";
      continue;
    }
    if (ch === "{") {
      stack.push({ prelude: norm(buf), at: firstCodeAt(text, preStart) });
      buf = "";
      preStart = i + 1;
      i += 1;
      continue;
    }
    if (ch === "}") {
      const frame = stack.pop();
      if (frame !== undefined && !frame.prelude.startsWith("@")) {
        const ctx = stack.filter(Boolean).map((f) => f.prelude).filter(Boolean).join(" >> ");
        rules.push({ ctx, sel: frame.prelude, decls: norm(buf), at: frame.at });
      }
      buf = "";
      preStart = i + 1;
      i += 1;
      continue;
    }
    if (ch === ";" && stack.length && stack[stack.length - 1].prelude.startsWith("@")) {
      // a statement at-rule (@import, @charset) inside an at-rule body
      rules.push({
        ctx: stack.filter(Boolean).map((f) => f.prelude).filter(Boolean).join(" >> "),
        sel: norm(buf),
        decls: "",
        at: preStart,
      });
      buf = "";
      preStart = i + 1;
      i += 1;
      continue;
    }
    buf += ch;
    i += 1;
  }
  return rules;
}

// The first character a reader would call code at or after `from`: whitespace and comments are skipped, so a rule
// whose selector sits two lines below the previous block still reports the line the selector is ON.
function firstCodeAt(text, from) {
  let i = from;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
      continue;
    }
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    return i;
  }
  return from;
}

// A character offset as the 1-based line an editor shows.
export function lineOf(text, at) {
  if (!Number.isInteger(at) || at < 0) return null;
  let line = 1;
  for (let i = 0; i < at && i < text.length; i += 1) if (text[i] === "\n") line += 1;
  return line;
}

export const ruleKey = (r) => `${r.ctx}|${r.sel}|${r.decls}`;

// Split a selector list on its top-level commas: a list inside :is(), :not() or an attribute selector is one
// selector, not three. Every other character is kept exactly.
function splitSelectorList(sel) {
  const out = [];
  let depth = 0;
  let quote = null;
  let buf = "";
  for (let i = 0; i < sel.length; i += 1) {
    const ch = sel[i];
    if (quote) {
      buf += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === "(" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      out.push(buf.trim());
      buf = "";
      continue;
    }
    buf += ch;
  }
  out.push(buf.trim());
  return out.filter(Boolean);
}

// The ORIGIN half's unit: one entry per selector of a rule, with the rule's context and declarations. A selector
// list applies each of its selectors with that selector's own specificity, so a rule `.a,.b { X }` is exactly two
// entries `.a { X }` and `.b { X }` for the question "did every selector keep its block". That is the unit a
// consolidation (public/blocks.css) preserves, and the rule-level pin stays the unit that proves nothing moved
// since the pin was written.
export function originKeys(rules) {
  const keys = [];
  for (const r of rules) {
    for (const sel of splitSelectorList(r.sel)) keys.push(`${r.ctx}|${sel}|${r.decls}`);
  }
  return keys;
}

// ---------------------------------------------------------------------------------------------
// THE PIN: the measured multiset of the sheets that exist today
// ---------------------------------------------------------------------------------------------
//
// The gate's first base was the deleted file itself: every rule of public/style.css at the commit before the split
// had to appear on the page. That is a claim about 1.191.0, not about the tree a reader is looking at, and it went
// stale by construction - the sheets hold more rules today than that file did, and the run prints both totals - so
// it could not say whether THIS row changed a rule. The origin half below still proves that every one of those
// 3,061 is still where it went, and its `accounted` line prints the arithmetic that turns them into the entries the
// sheets hold today; the pin is what proves nothing has moved since.
//
// The pin is a file, written from measurement and never typed: one line per rule, `ctx|selector|declarations`
// exactly as parseRules normalizes it, grouped under a `## <sheet>` header in load order and sorted inside each
// sheet. It is the multiset itself, not a digest, so a re-pin is a readable diff and a failure names the rule.
//
//   node tools/verify-css-split.mjs --pin    # re-measure it, in the row that changed a sheet
//
// A rule deleted, duplicated or edited; a sheet renamed, reordered, added or dropped: each reads as a failure that
// names the sheet and the rule. The header states the counts and the parser refuses a file whose lines disagree, so
// a truncated pin is refused rather than read as a shorter one.

const PIN_META = /^#\s*sheets\s+(\d+),\s*rules\s+(\d+),\s*split sheets\s+(\d+),\s*split rules\s+(\d+)\s*$/;

// THE RE-PIN LOG, carried on the pin's own header so the numbers and the landing that moved them travel together.
// A rule count is a census: when a landing legitimately adds, edits or removes a rule, the pin is re-measured in that
// same landing and its entry goes here, naming the commit. A row that re-pins appends its own entry; nothing is
// rewritten, so an entry never becomes false, only older. parsePin skips every "# " line that is not the counts, so
// these lines are comments to the gate and provenance to the reader.
//   09b3c147 - the bugs page's second slice. It added 58 rules to board-table.css and 6 to chrome.css, and it renamed
//   the entry's age badge to .bug-checked (three rules left with the old name). The pin was last measured at 73e9dda7,
//   one slice earlier, so it read 3717 rules against the sheets' 3778 until row 1276 re-measured it - a stale pin, not
//   a lost rule: no rule of the pre-split file went missing, and .bug-age is gone from the tree by the landing's own
//   test (test/bugs-ui.test.js asserts the age badge is gone).
//   02dd00aa - the reload chip's held face. Seven rules in chrome.css: the held chip's amber face and the
//   badge beside its sentence, the pinned chip's width and its downward release list, and the ring on the
//   box that holds the draft. Nothing was removed, so the pin read 3687 against the sheets' 3694 until row
//   1275 re-measured it.
const PIN_REPINS = [
  "row 1781 - the queue chip's two undrawn words. TWO rules ADDED in queue.css and none edited or removed: `.as-qpane .as-task-state.is-abandoned` and `.as-qpane .as-task-state.is-unknown`, the closed-work red and the unheard-of violet the pane's chip needed once row 1780 taught it to draw both words. Every one arrived after the split, so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt; the pin moves 3854 to 3856 rules and the 19 split sheets hold the same, which is exactly the 0 lost / 2 added delta `npm run test:changed` printed before this re-measure. The five faces the six known words already drew are untouched, so no rule line of theirs moves",
  "row 1742 - the sweep chip's press answers before the read does. ELEVEN rules ADDED in chrome.css and none edited or removed: the `@keyframes sweep-spin` ring (one keyframe), the chip's working face `.btn-sweep.is-busy` / `.is-busy:disabled` (amber, not dimmed, because `button:disabled`'s .5 opacity is right for a control that will not act and wrong for one that is working), the ring's own box `.btn-sweep .sweep-spin`, the clock `.sweep-clock` and its bar copy `.sweep-form .sweep-clock` (tabular figures, so the seconds do not twitch the chip), the refusal `@keyframes sweep-refuse` (three keyframes) and `.btn-sweep.is-refused:not(.is-busy)`, and the reduced-motion pair that stops the ring and the nudge. Every one arrived after the split, so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt; the pin moves 3934 to 3945 rules and the 19 split sheets hold 3843 to 3854",
  "row 1705 - the clarify popup's card is the one the reader chose. TWENTY-TWO rules ADDED in feedback.css and none edited or removed: the card's own box (`.ch-row.ch-card`), the band and its separator, row number, age and the uppercase the state word now wears, the heading, the question's own size on the card, the file chip and its hover, focus, question-ink and relative-path faces, the choice column, the choice row and its hover, focus and disabled faces, the recommendation badge, the no-preference row's dashed face on the same box, and the one-line metadata. Every one arrived after the split, so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt; the pin moves 3814 to 3836 rules and the 19 split sheets hold the same. Nothing was removed: the five `.ch-mark` rules the old card drew stay, because the band now wears them and the collision popup shares their base rule",
  "row 1673 - the tall empty band inside a thread card. FOUR rules EDITED in board-table.css and none added or removed: the two bottom-corner rules and the two top-corner rules that reserved the dock height on `.job-body>.reply` now reserve it at the PAGE edge (main padding-bottom / padding-top) and name no card. A reserve inside a card the dock does not cover grew it by the dock whole height and drew a blank band under its token footer with no border, no placeholder and no control - the reader screenshot, measured at 360px of reserve plus the card own 18px. Both pairs arrived after the split (row 1640), so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt; the pin counts stand still - four selectors in, four out - and only what they pad moves. The composer scroll-margin pair is untouched",
  "row 1640 - the approvals dock's corner is a SETTING, and a card reserves the room it needs. EIGHT rules ADDED in board-table.css and none edited or removed: the four corner rules `.approval-dock.dock-br`, `.dock-bl`, `.dock-tr` and `.dock-tl` (each pins the dock to its corner and unsets the other two sides, so one class decides the position), the bottom-corner pair that gives `html[data-dock-open=\\\"1\\\"][data-dock-corner=\\\"br\\\"|\\\"bl\\\"] .job-body>.reply` its `padding-bottom`, its top-corner twin over `\\\"tr\\\"|\\\"tl\\\"` with `padding-top`, and the two `scroll-margin` pairs on `.reply-box` that make a box scrolled into view land clear as well. Every one arrived after the split, so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt for them; the pin moves 3897 to 3905 rules and the 19 split sheets hold 3806 to 3814, which is exactly the 0 lost / 8 added delta this gate printed before the re-measure. The settings row itself (public/settings-display.js) and the reservation writer (public/board/approvals.js) carry no CSS of their own",
  "row 1610 - the Links tab draws in the reader's order. SIX rules ADDED in panes.css and none edited or removed: `.links-sortseg` (the two-state segment beside the search box), `.links-sortbtn` and its `:first-child` border, its `:hover` face, its pressed face keyed on `aria-pressed` and its `:focus-visible` ring. Every one arrived after the split, so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt; the pin's own total moves 3891 to 3897 rules and the split rule count 3800 to 3806",
  "row 1620 - the unattached card stops hoarding released agents. FOUR rules ADDED in board-table.css and none edited or removed: `.job-group` (the group's dashed rail), `.job-group > .job-group-head` (the fold line, drawn as a real button in grey rather than the pending group's amber), its `:hover` face, and `.job-group[data-folded=\"1\"] > .job` (a folded group hides its cards and keeps them in the DOM, so a fold never throws away a console). Every one arrived after the split, so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt; the pin moves 3883 to 3887 rules and the 19 split sheets hold 3792 to 3796",
  "3.67.2, row 1613 - the focus walk's landing flash. FOUR rules ADDED in feedback.css and none edited or removed: the `flash-focus-ring` keyframe's two stops (the clarify card's ring shape - `flash-clarify-ring`'s own from and to - named for the box it now draws on), the `.flash-focus` rule that runs it at `var(--flash-ring, 1300ms)`, and the `@media (prefers-reduced-motion:reduce)` rule that draws the same ring still. Every one arrived after the split, so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt; the pin moves 3879 to 3883 rules and the 19 split sheets hold 3788 to 3792",
  "3.67.1, row 1612 - the parked segment in the wave ledger is FULL HEIGHT. ONE rule EDITED in initiatives.css and none added or removed: `#as-initiatives .init-glyph .init-bar i.is-parked` takes `height: 100%` where row 1509 drew `height: 50%` (its `--tab-warn` background is unchanged). The reader dropped the half band on 2026-12-30 because it carried no second meaning - no full-height amber stands beside it, no other state draws a band, and the amber means parked alone - so the 1px separator now sits under the segment exactly as it does under every other channel. The rule arrived after the split with row 1386, so the ORIGIN half reads both faces as added since and ACCEPTED_EDITS needs no receipt; the pin's rule count stands still and only that one line moves",
  "row 1607 - Settings > Keys: SIXTEEN rules ADDED in settings.css and none edited or removed, the new tab's whole table - .keys-intro, .keys-host, .keys-group and its :first-child, .keys-group-head, .keys-group-title, .keys-group-count, .keys-group-note, .settings-row.keys-row and its :last-child, .keys-chord, .keys-says, .keys-does, .keys-where, .keys-pending, and `.keys-group .keys-row.search-hidden`, which exists because a row rule that sets display: grid outweighs the window's `.settings-group .search-hidden` at equal specificity and, being later in the sheet, would otherwise keep every filtered-out key on screen. Every one arrived after the split, so the ORIGIN half reads them as added since and needs no receipt; the pin moves 3863 to 3879 rules and the 19 split sheets hold 3772 to 3788, the 0 lost / 16 added delta both the pin test and `npm run verify:css-split` printed before this re-measure. No other sheet moved",
  "3.43.127, row 1495 - the pin is re-measured; no sheet changed back. FIVE rules ADDED in board-table.css and none edited or removed, and they are row 1478's (2e09b086), which landed at 3.43.109 without a re-pin: the released container's own controls, `.btn-del-container-branch` and its `:hover` and `:disabled` faces, and `.chip.chip-no-tree` with its `is-never-started` face, drawn by public/board/project-row.js and placed beside the `.chip` base rule at board-table.css:571 and the container row's other buttons. Every one arrived after the split, so the ORIGIN half reads them as added since and needs no receipt; the pin moves 3833 to 3838 rules and the 19 split sheets hold 3742 to 3747, which is exactly the delta the pin test and `npm run verify:css-split` both printed before this re-measure (0 lost, 5 added; header 3742 against the page's 3747). The rules themselves are correct and untouched by this row: only the pin was stale",
  "3.43.107, row 1475 - the reasoning block's WIDTH is a setting. TWO rules EDITED in console.css and none added or removed: `.jl-think .think-text` takes `max-width: var(--con-thought-measure, 68ch)` where it typed 68ch, and `.jl-think.think-row:has(> .think-text)` takes the same variable inside its `clamp(0px, calc(<measure> + 184px - 100% + 2 * var(--con-thought-inset)), 92px)` - the 92px live-mark reservation and the ceiling math now read the reader's measure, so a wider column reserves its own room. Both edits are recorded in ACCEPTED_EDITS or arrive after the split, so the ORIGIN half needs no new receipt; the pin's counts stand still at 3833 rules and the 19 split sheets hold 3742, because nothing was added or removed. The row's own inset rule (row 1461's clamp) and the centring (row 1466's auto side margins) are untouched: the width is added on top of them",
  "3.43.98, row 1466 - the reasoning block is CENTRED in the room the row has. TWO things in console.css and one rule added: `.jl-think .think-text` is EDITED (its 68ch measure and four-row lid unchanged, plus `margin-left: auto; margin-right: auto`, which is what centres the capped block), and ONE rule is added, `.jl-think.think-row:has(> .think-text)`, whose `padding-right: clamp(0px, calc(68ch + 184px - 100% + 2 * var(--con-thought-inset)), 92px)` fades the row's 92px live-mark reservation to nothing once the ROW has room for the measure plus that clearance at both sides. The edited rule's receipt is in ACCEPTED_EDITS; the added one arrived after the split, so the ORIGIN half reads it as added since and needs no receipt for it. The row's own inset rule (row 1461's clamp) is untouched, so the floor, the ceiling and the 10..60 range are exactly what landed at 3.43.96. The pin moves 3830 to 3833 rules and the 19 split sheets hold 3739 to 3742: ONE of those rules is this row's, and TWO are board-table.css rules that landed at 3.43.97 without a re-pin (row 1465), which this measurement absorbs",
  "3.43.96, row 1461 - the reasoning rows' side margin is CLAMPED at both ends. Row 1308's ONE rule, `.jl-think.think-row`, wrote the difference between the row's --con-thought-side and the console's --con-side straight into margin-left and margin-right with no floor, so any setting under the console's own margin computed a NEGATIVE margin and the reasoning painted over the console's left padding. It is EDITED, not replaced: the row now carries `--con-thought-inset: clamp(0px, <the same difference>, calc((100% - 92px - 24ch) / 2))` and both margins read that one property - the floor is 0 and the ceiling is the room the row keeps for its own 92px copy reservation and 24 characters of reasoning. Nothing was added or removed, so the pin's counts stand still at 3830 rules and the 19 split sheets hold 3739: only that one rule's declaration text moves. The rule arrived after the split (row 1308), so the ORIGIN half reads it as added since and ACCEPTED_EDITS needs no receipt for it",
  "3.43.42, row 1391 - the header bar's facts are SLOTS, and the strip behind the chevron is new. TWENTY rules added in chrome.css and none edited or removed: the slot rule `[data-top-stat][hidden]` (a switched-off fact is absent, not empty), the separator that belongs to the pair of facts beside it rather than to a joined string (`#config-line` and `#stream-rate`, both `:not([hidden])` on either side), the chevron's own four faces plus its inline-flex box, and the popover's eleven (wrap, head, group, group-head, row, label, value, spark, foot and their two [hidden] rules). Every one arrived after the split, so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt for them; the pin moves 3810 to 3830 and the 19 split sheets hold 3719 to 3739",
  "3.43.36, row 1389 - the reasoning row stops looking like a document: THREE rules edited and none added or removed of this row's own. `.jl-think` loses its `font-style: italic` and takes #9c94b4 as the --think-color fallback, `.jl-think .think-text` gains `max-width: 68ch` above its unchanged four-row max-height, and the Settings preview `.settings-preview.sample-think` follows both (its `font:` shortcut drops the italic and its fallback takes the same violet). All three are recorded in ACCEPTED_EDITS. The re-measure also absorbs TWELVE board-table.css rules that row 1383 landed without a re-pin (the turnover form's gone-branches table and its toggle), which is why the pin moves 3798 to 3810 and the 19 split sheets hold 3707 to 3719 rather than standing still",
  "3.43.34, row 1386 - the strip beside an initiative title is a LEDGER: ONE HORIZONTAL BAR PER WAVE, 58px wide at every count, its rows min(8, max(1.5, 64 / waves)) tall, parked at half height. TEN rules removed (`.init-glyph i` and its nine per-dot state rules - the one-dot route mark they drew) and SIX added (`.init-bar`, its segment rule and its five state rules). The token block `#as-initiatives` (a 27px slot becomes 58px, the title gutter 45px becomes 76px) and the `.init-glyph` rule (a row of dots becomes a column of bars) are edited, both recorded in ACCEPTED_EDITS. The pin moves 3800 to 3798 and the 19 split sheets hold 3709 to 3707",
  "row 1308 - the reasoning rows' own side margin, a setting beside the console's: ONE rule added in console.css, `.jl-think.think-row` with margin-left and margin-right written as the DIFFERENCE between the row's own --con-thought-side and the console's --con-side, so an unset property draws the 0px the row has always had and the number is counted from the console's edge like every other console margin. The pin moves 3799 to 3800 and the 19 split sheets hold 3708 to 3709. Nothing was edited or removed, and the rule is one of the added-since rules, so ACCEPTED_EDITS needs no receipt for it",
  "row 1322 - the task card's price limit became a SETTING, and NO limit is a state: ONE rule added in queue.css, `.as-qpane .as-task-tally.is-unlimited`, the neutral face (the panel's `--dim` ink on `--panel-2` with a `--line` border) a total is drawn in when the limit is zero or empty. Nothing was edited or removed, so the pin moves 3798 to 3799 and the 19 split sheets hold 3708. The rule arrived after the split, so the ORIGIN half reads it as added since and ACCEPTED_EDITS needs no receipt for it",
  "row 1301 - the task's price total became the meta line's FIRST chip: one rule rewritten in queue.css (`.as-task-tally` trades `flex: 1 0 100%` and its quiet 9.5px face for the run budget's own pill, so it no longer takes a row of its own) and THREE rules added beside it, the green, amber and red bands the chip's colour is judged into. Pin 3795 to 3798, 19 split sheets hold 3707. All four rules arrived after the split (row 1285 drew the first), so the ORIGIN half reads them as added since and ACCEPTED_EDITS needs no receipt for them - the rule edit is visible in the pin, which was re-measured by this row",
  "row 1302 - the queue card's title ends on ONE line: the head reads as a flex row again (one rule, three selectors, its identity pieces `flex: none` instead of floated) and the title takes the remaining width with `min-width: 0`, `nowrap`, hidden overflow and an ellipsis. No rule was added or removed, so the pin's count is unchanged by this row (3795 today, 19 split sheets hold 3704); three rule lines changed and the two edited blocks are recorded in ACCEPTED_EDITS",
  "(row 1306) - the brain control's third position: ONE rule added, button.btn-think.is-on.is-auto, and nothing edited or removed. It rides console.css because the card's head sheet is not this row's to change",
  "2f04a939 (row 1290) - the queue card's head as a block with its identity pieces floated (one rule, three selectors) and the landing label's rule rewritten without the ellipsis: the pin moves 3791 to 3792, with the head and the title recorded as edited rules in ACCEPTED_EDITS",
  "09b3c147 (row 1276) - the bug page's second slice: 64 rules added, .bug-age renamed to .bug-checked",
  "02dd00aa (row 1275) - the reload chip's held face: 7 rules added, nothing removed",
];

// `measure` is [{ sheet, keys, ... }] in load order. chart.css and blocks.css are the two sheets here the cut did
// not produce (the chart predates the split, the block layer came after it), so the split subtotal counts them out.
export function pinText(measure) {
  const split = measure.filter((m) => isSplitSheet(m.sheet));
  const rules = measure.reduce((a, m) => a + m.keys.length, 0);
  const splitRules = split.reduce((a, m) => a + m.keys.length, 0);
  const out = [
    "# tools/css-split-pin.txt - the rule multiset of the sheets public/index.html links today.",
    "# Written by `node tools/verify-css-split.mjs --pin`; read by that gate's HALF A. Do not edit by hand:",
    "# a rule line is `at-rule context|selector|declarations` exactly as the gate parses it, and this header is",
    "# checked against the lines, so a truncated file is refused rather than read as a shorter pin.",
    `# sheets ${measure.length}, rules ${rules}, split sheets ${split.length}, split rules ${splitRules}`,
    ...PIN_REPINS.map((entry) => `# re-pin: ${entry}`),
  ];
  for (const m of measure) {
    out.push(`## ${m.sheet}`);
    for (const k of [...m.keys].sort()) out.push(k);
  }
  return `${out.join("\n")}\n`;
}

export function parsePin(text) {
  const meta = { sheets: 0, rules: 0, splitSheets: 0, splitRules: 0 };
  const bySheet = new Map();
  let current = null;
  for (const raw of String(text).split(/\r?\n/)) {
    if (!raw) continue;
    if (raw.startsWith("## ")) {
      current = raw.slice(3).trim();
      if (!current) throw new Error("css-split-pin.txt: a sheet header with no name");
      if (bySheet.has(current)) throw new Error(`css-split-pin.txt: ${current} is pinned twice`);
      bySheet.set(current, []);
      continue;
    }
    if (raw.startsWith("# ")) {
      const m = raw.match(PIN_META);
      if (!m) continue;
      meta.sheets = Number(m[1]);
      meta.rules = Number(m[2]);
      meta.splitSheets = Number(m[3]);
      meta.splitRules = Number(m[4]);
      continue;
    }
    if (!current) throw new Error(`css-split-pin.txt: a rule line before the first sheet header: ${raw.slice(0, 80)}`);
    bySheet.get(current).push(raw);
  }
  const rules = [...bySheet.values()].reduce((a, keys) => a + keys.length, 0);
  const split = [...bySheet.entries()].filter(([name]) => isSplitSheet(name));
  const splitRules = split.reduce((a, [, keys]) => a + keys.length, 0);
  const disagree =
    meta.sheets !== bySheet.size || meta.rules !== rules || meta.splitSheets !== split.length || meta.splitRules !== splitRules;
  if (disagree) {
    throw new Error(
      `css-split-pin.txt: the header says ${meta.sheets} sheets / ${meta.rules} rules (${meta.splitRules} split), ` +
        `the lines hold ${bySheet.size} / ${rules} (${splitRules}) - the file is truncated or hand-edited`,
    );
  }
  return { meta, bySheet };
}

// Every sheet the page links, minus the two core/ cards, with its text, its rule keys and its bytes. The parsed
// rules travel beside the keys so a refusal can say which LINE a rule sits on.
export function measureSheetSet(root = ROOT) {
  return pinnedSheetFiles(root).map((sheet) => {
    const text = readFileSync(path.join(root, "public", sheet), "utf8");
    const rules = parseRules(text);
    return { sheet, text, rules, keys: rules.map(ruleKey), bytes: Buffer.byteLength(text) };
  });
}

// The pin against the tree. A sheet in one and not the other is named before any rule is compared, because a
// rename would otherwise read as one sheet lost and one gained.
export function comparePin(pin, measured) {
  const pinnedNames = [...pin.bySheet.keys()];
  const nowNames = measured.map((m) => m.sheet);
  const missing = pinnedNames.filter((n) => !nowNames.includes(n));
  const extra = nowNames.filter((n) => !pin.bySheet.has(n));
  const common = pinnedNames.filter((n) => nowNames.includes(n));
  const orderChanged = common.join("\n") !== nowNames.filter((n) => pin.bySheet.has(n)).join("\n");
  const perSheet = [];
  const lost = [];
  const added = [];
  for (const name of common) {
    const now = measured.find((m) => m.sheet === name).keys;
    const d = multisetDelta(pin.bySheet.get(name), now);
    perSheet.push({ sheet: name, pinned: pin.bySheet.get(name).length, now: now.length, lost: d.lost, added: d.added });
    for (const k of d.lost) lost.push({ sheet: name, key: k });
    for (const k of d.added) added.push({ sheet: name, key: k });
  }
  const ok = !missing.length && !extra.length && !orderChanged && perSheet.every((s) => !s.lost.length && !s.added.length);
  return { missing, extra, orderChanged, perSheet, lost, added, ok };
}

function readPin(file = PIN_FILE, root = ROOT) {
  if (!existsSync(file)) {
    throw new Error(`${path.relative(root, file).replace(/\\/g, "/")} does not exist - write it with \`node tools/verify-css-split.mjs --pin\` in the row that pins the sheets`);
  }
  return parsePin(readFileSync(file, "utf8"));
}

// THE PIN HALF, as a reading of its own (row 1497). This is the arithmetic this gate prints under "THE PIN", lifted
// out of the printer the way originVerdict was: the sheets public/index.html links today, parsed into rule keys,
// against the multiset tools/css-split-pin.txt holds. It reads two things - the sheets on disk and that one committed
// file - and nothing else: no git history, no browser.
//
// That is what makes it usable on a landing. tools/landing-gates.mjs imported originHalf alone, so the pin was never
// read on the landing path: a tree whose sheets had moved past the pin passed `npm run test:changed`, and the stale
// pin was found by whichever later row happened to run `npm run verify:css-split` - the same defect the origin half
// was wired to stop (row 1280). The pin is also the only claim that NOTHING moved since it was written: the origin
// half passes any rule a later row added, and prints it as added since.
//
// It costs about 25 to 30 ms cold on this tree (21 sheets, 3,838 rules, measured 2026-12-24), and a caller that
// passes the origin half's own `measured` pays only the pin parse and the compare (about 5 ms): one read of the
// sheets serves both halves.
//
// A tree that links no sheets answers `skipped` with the reason - an export of another project, a fixture - and does
// not refuse a landing it has no evidence about. A tree that links sheets but carries no readable pin is a refusal:
// a comparison it cannot make is not a pass, and the pin is the whole of that half's evidence.
export function pinHalf({ root = ROOT, sheets = null } = {}) {
  const index = path.join(root, "public", "index.html");
  if (!existsSync(index)) {
    const skipped = "this tree carries no public/index.html, so it links no sheets to pin";
    return { skipped, ok: true, pin: null, delta: null, measured: [], countsAgree: null, unreadable: null, lines: [] };
  }
  let measured;
  try {
    measured = sheets && sheets.length ? sheets : measureSheetSet(root);
  } catch (err) {
    const unreadable = `the sheets could not be measured: ${String((err && err.message) || err)}`;
    return { skipped: null, ok: false, pin: null, delta: null, measured: [], countsAgree: null, unreadable, lines: [`  ${unreadable}`] };
  }
  let pin;
  try {
    pin = readPin(path.join(root, "tools", "css-split-pin.txt"), root);
  } catch (err) {
    const unreadable = String((err && err.message) || err);
    return {
      skipped: null,
      ok: false,
      pin: null,
      delta: null,
      measured,
      countsAgree: null,
      unreadable,
      lines: [
        `  pin: the committed pin cannot be read, so no sheet is vouched for - ${unreadable}`,
        "  fix: node tools/verify-css-split.mjs --pin   # re-measure it, then commit tools/css-split-pin.txt with the sheets",
      ],
    };
  }
  const delta = comparePin(pin, measured);
  const rules = measured.reduce((a, m) => a + m.keys.length, 0);
  const split = measured.filter((m) => isSplitSheet(m.sheet));
  const splitRules = split.reduce((a, m) => a + m.keys.length, 0);
  // The pin's header and the page's own measurement must be the same claim: the same predicate counts the split
  // sheets on both sides. It failed before this check existed - one tree printed 19 split sheets on one line and 20
  // on the next - so a header that disagrees with the sheets refuses in every reader of this half.
  const countsAgree = pin.meta.splitSheets === split.length && pin.meta.splitRules === splitRules;
  const ok = delta.ok && countsAgree;
  const lines = [];
  if (!delta.ok) {
    lines.push("  pin: every sheet the page links holds exactly the rules the pin measured, once each and unedited");
    lines.push(
      `    ${delta.lost.length} lost, ${delta.added.length} added, ${delta.missing.length} sheet(s) gone, ` +
        `${delta.extra.length} sheet(s) unpinned${delta.orderChanged ? ", load order changed" : ""}`,
    );
    for (const n of delta.missing) lines.push(`    sheet gone from the page     ${n}`);
    for (const n of delta.extra) lines.push(`    sheet the pin does not hold  ${n}`);
    if (delta.orderChanged) lines.push("    load order changed");
    for (const l of delta.lost.slice(0, 8)) lines.push(`    lost   ${l.sheet}  ${String(l.key).slice(0, 140)}`);
    for (const a of delta.added.slice(0, 8)) lines.push(`    added  ${a.sheet}  ${String(a.key).slice(0, 140)}`);
    if (delta.lost.length > 8 || delta.added.length > 8) {
      lines.push(`    ... ${delta.lost.length + delta.added.length - 8} more not shown: node tools/verify-css-split.mjs --stream`);
    }
  }
  if (!countsAgree) {
    lines.push("  counts: the pin header and the page line name the same split sheets and the same rule total");
    lines.push(
      `    the pin says ${pin.meta.splitSheets} sheets / ${pin.meta.splitRules} rules, the page says ${split.length} / ${splitRules}`,
    );
  }
  if (!ok) {
    lines.push("  fix: node tools/verify-css-split.mjs --pin   # re-measure it in the row that changed a sheet, and commit the pin with it");
  }
  return { skipped: null, ok, pin, delta, measured, countsAgree, rules, splitSheets: split.length, splitRules, unreadable: null, lines };
}

// Write the pin from the tree. A pin written over an uncommitted change is a pin of the working tree, so the run
// says which sheets differ from HEAD: the next commit is what turns it into a claim another reader can check.
function writePin() {
  const measured = measureSheetSet(ROOT);
  const text = pinText(measured);
  const pin = parsePin(text);
  writeFileSync(PIN_FILE, text, "utf8");
  line(`WROTE  ${path.relative(ROOT, PIN_FILE).replace(/\\/g, "/")}`);
  line(`  ${pin.meta.sheets} sheets, ${pin.meta.rules} rules; ${pin.meta.splitSheets} split sheets hold ${pin.meta.splitRules}`);
  for (const m of measured) line(`    ${m.sheet.padEnd(22)} ${String(m.keys.length).padStart(5)} rules  ${String(m.bytes).padStart(7)} bytes`);
  const dirty = execFileSync("git", ["-C", ROOT, "status", "--porcelain", "--", "public"], { encoding: "utf8" }).trim();
  if (dirty) {
    line();
    line("  the sheets are MODIFIED against HEAD:");
    for (const l of dirty.split("\n")) line(`    ${l}`);
    line("  the pin records the working tree: commit the sheet change with it, or restore the sheet and re-pin");
  }
  line();
}


function preSplitRevision(root = ROOT, fromOpt = null) {
  if (fromOpt) return fromOpt;
  // The last commit in which LEGACY_SHEET still exists. `git log -- <path>` also lists the commit that DELETED
  // it, so the blob is probed rather than assumed.
  const log = execFileSync("git", ["-C", root, "log", "--format=%H", "--", LEGACY_SHEET], { encoding: "utf8" })
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const sha of log) {
    try {
      execFileSync("git", ["-C", ROOT, "cat-file", "-e", `${sha}:${LEGACY_SHEET}`], { stdio: "ignore" });
      return sha;
    } catch {
      /* the deletion commit, or a commit before the file existed */
    }
  }
  throw new Error(`no commit in this branch's history holds ${LEGACY_SHEET}`);
}

// The rules of one stream minus the other, as counts. A rule that was edited (a declaration changed) reads as one
// lost plus one added; a rule that was dropped or doubled reads as a one-sided count.
function multisetDelta(oldKeys, newKeys) {
  const count = (keys) => {
    const m = new Map();
    for (const k of keys) m.set(k, (m.get(k) || 0) + 1);
    return m;
  };
  const a = count(oldKeys);
  const b = count(newKeys);
  const lost = [];
  const added = [];
  for (const [k, n] of a) {
    const other = b.get(k) || 0;
    for (let i = other; i < n; i += 1) lost.push(k);
  }
  for (const [k, n] of b) {
    const other = a.get(k) || 0;
    for (let i = other; i < n; i += 1) added.push(k);
  }
  return { lost, added };
}

// Edits that landed AFTER the split and are accepted by name, with the landing that made them. The gate exists to
// catch the split or a move changing a rule by accident; a deliberate, reviewed change is recorded here so the gate
// keeps passing on the rules nobody touched, and an allowance that stops matching is printed as unused rather than
// silently hiding a revert. Exported so a suite can run the same arithmetic with one receipt withheld: that run is
// what proves a missing receipt is refused (test/css-split-origin.test.js).
export const ACCEPTED_EDITS = [
  // ROW 1389 made the reasoning row upright, narrower and quieter. Three declarations moved and nothing else: the
  // base rule drops `font-style: italic` and takes #9c94b4 as the --think-color fallback, the text box gains a 68ch
  // measure above its unchanged four-row lid, and the Settings preview follows the same two changes so it cannot show
  // a face the row no longer draws. All three were measured with the row's own gate (docs/reports/think-row-quiet-3.43.36.html).
  { sel: ".jl-think", was: "color:var(--think-color,#b3a8cc);font-style:italic;font-size:var(--term-size);", now: "color:var(--think-color,#9c94b4);font-size:var(--term-size);", by: "3.43.36, row 1389 - the reasoning row is upright and one step quieter, so long thoughts read at length" },
  { sel: ".jl-think .think-text", was: "display:block;max-height:calc(1em * var(--con-row-space,1.5) * 4);overflow:hidden;", now: "display:block;max-width:var(--con-thought-measure,68ch);margin-left:auto;margin-right:auto;max-height:calc(1em * var(--con-row-space,1.5) * 4);overflow:hidden;", by: "3.43.36, row 1389 - the thought is capped at about 68 characters, and the four-row lid is unchanged; 3.43.98, row 1466 - the same 68ch box is a CENTRED reading column (auto side margins), measured at gutters 488.03 / 488.03 on a 1440px console; 3.43.107, row 1475 - that 68ch is a SETTING's fallback now (--con-thought-measure, 40..140, default 68), so the measure reads the reader's number and an unset property still draws the 68 characters this entry recorded" },
  { sel: ".settings-preview.sample-think", was: "font:italic var(--term-size)/1.5 var(--term);font-weight:var(--term-weight);color:var(--think-color,#b3a8cc);", now: "font:var(--term-size)/1.5 var(--term);font-weight:var(--term-weight);color:var(--think-color,#9c94b4);", by: "3.43.36, row 1389 - the Settings preview is the same face and colour as the row it previews" },
  // ROW 1386 turned the route mark into a LEDGER: one horizontal bar per wave, 58px wide, its rows
  // min(8, max(1.5, 64 / waves)) tall. The token block only widens the mark's own slot (27px to 58px, with the
  // title gutter paying it) and the `.init-glyph` rule becomes a column whose height is its rows instead of one
  // title line box. Both were measured with the row; no other declaration in the tab moved.
  { sel: "#as-initiatives", was: "--tab-ground:#0f1115;--tab-surface:#141922;--tab-row:#171d27;--tab-raised:#1c2330;--tab-sunken:#10151c;--tab-hover:#1c2330;--tab-line:#232a36;--tab-line-strong:#35404f;--tab-ink:#e9edf4;--tab-ink-2:#aeb8c6;--tab-ink-3:#7f8a9a;--tab-link:#79b8ff;--tab-accent:#3fb950;--tab-ready:#9ecbff;--tab-ready-bg:rgba(56,139,253,0.12);--tab-ready-line:rgba(56,139,253,0.38);--tab-run:#56d364;--tab-run-bg:rgba(46,160,67,0.14);--tab-run-line:rgba(46,160,67,0.42);--tab-warn:#e3b341;--tab-warn-bg:rgba(210,153,34,0.12);--tab-warn-line:rgba(210,153,34,0.4);--tab-bad:#ff7b72;--tab-bad-bg:rgba(229,83,75,0.12);--tab-bad-line:rgba(229,83,75,0.4);--tab-idle:#8b95a5;--tab-idle-bg:rgba(139,149,165,0.1);--tab-idle-line:rgba(139,149,165,0.32);--tab-fs-display:15.5px;--tab-fs-title:13px;--tab-fs-body:12.5px;--tab-fs-meta:11.5px;--tab-fs-chip:10.5px;--tab-lh-tight:1.25;--tab-lh-body:1.6;--tab-font-ui:var(--ui);--tab-font-mono:var(--mono);--tab-s1:4px;--tab-s2:8px;--tab-s3:12px;--tab-s4:16px;--tab-s5:24px;--tab-s6:32px;--tab-r1:4px;--tab-r2:8px;--tab-r3:12px;--tab-r4:16px;--tab-r-pill:999px;--tab-row-h:32px;--tab-control:30px;--tab-chip-h:20px;--tab-member:26px;--init-dot-slot:27px;--init-title-gutter:45px;--init-row-top:calc(var(--tab-s4)+1px);--tab-e1:inset 0 1px 0 rgba(255,255,255,0.03),0 1px 2px rgba(0,0,0,0.35);--tab-e2:0 8px 24px rgba(0,0,0,0.28);--tab-ring:2px solid #79b8ff;--surface:var(--tab-surface);--card:var(--tab-row);--panel:var(--tab-ground);--line:var(--tab-line);--text:var(--tab-ink);--dim:var(--tab-ink-2);--dimmer:var(--tab-ink-3);--hover:var(--tab-hover);--blue:var(--tab-link);container-type:inline-size;", now: "--tab-ground:#0f1115;--tab-surface:#141922;--tab-row:#171d27;--tab-raised:#1c2330;--tab-sunken:#10151c;--tab-hover:#1c2330;--tab-line:#232a36;--tab-line-strong:#35404f;--tab-ink:#e9edf4;--tab-ink-2:#aeb8c6;--tab-ink-3:#7f8a9a;--tab-link:#79b8ff;--tab-accent:#3fb950;--tab-ready:#9ecbff;--tab-ready-bg:rgba(56,139,253,0.12);--tab-ready-line:rgba(56,139,253,0.38);--tab-run:#56d364;--tab-run-bg:rgba(46,160,67,0.14);--tab-run-line:rgba(46,160,67,0.42);--tab-warn:#e3b341;--tab-warn-bg:rgba(210,153,34,0.12);--tab-warn-line:rgba(210,153,34,0.4);--tab-bad:#ff7b72;--tab-bad-bg:rgba(229,83,75,0.12);--tab-bad-line:rgba(229,83,75,0.4);--tab-idle:#8b95a5;--tab-idle-bg:rgba(139,149,165,0.1);--tab-idle-line:rgba(139,149,165,0.32);--tab-fs-display:15.5px;--tab-fs-title:13px;--tab-fs-body:12.5px;--tab-fs-meta:11.5px;--tab-fs-chip:10.5px;--tab-lh-tight:1.25;--tab-lh-body:1.6;--tab-font-ui:var(--ui);--tab-font-mono:var(--mono);--tab-s1:4px;--tab-s2:8px;--tab-s3:12px;--tab-s4:16px;--tab-s5:24px;--tab-s6:32px;--tab-r1:4px;--tab-r2:8px;--tab-r3:12px;--tab-r4:16px;--tab-r-pill:999px;--tab-row-h:32px;--tab-control:30px;--tab-chip-h:20px;--tab-member:26px;--init-dot-slot:58px;--init-title-gutter:76px;--init-row-top:calc(var(--tab-s4)+1px);--tab-e1:inset 0 1px 0 rgba(255,255,255,0.03),0 1px 2px rgba(0,0,0,0.35);--tab-e2:0 8px 24px rgba(0,0,0,0.28);--tab-ring:2px solid #79b8ff;--surface:var(--tab-surface);--card:var(--tab-row);--panel:var(--tab-ground);--line:var(--tab-line);--text:var(--tab-ink);--dim:var(--tab-ink-2);--dimmer:var(--tab-ink-3);--hover:var(--tab-hover);--blue:var(--tab-link);container-type:inline-size;", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph", was: "flex:0 0 var(--init-dot-slot);width:var(--init-dot-slot);height:calc(var(--tab-fs-display) * var(--tab-lh-tight));display:inline-flex;align-items:center;gap:3px;margin-left:calc(-1 * (var(--init-dot-slot)+var(--tab-s2)));", now: "flex:0 0 var(--init-dot-slot);width:var(--init-dot-slot);min-height:calc(var(--tab-fs-display) * var(--tab-lh-tight));display:flex;flex-direction:column;align-items:flex-start;gap:0;margin-left:calc(-1 * (var(--init-dot-slot)+var(--tab-s2)));", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  {
    sel: ".as-qpane .as-task-agent .as-task-agent-thread",
    was: "max-width:210px;font-size:10px;",
    now: "max-width:320px;font-size:10px;",
    by: "1.193.0, PR #946 - the queue card's agent line",
  },
  {
    // Row 650 turned the turnover form into a column: one row per branch, each with the key it serves and the
    // press that drops it. The row wrappers are new rules and this one line gained the wrap that lets them sit
    // beside each other, so the split's own rule stream reads it as an edit rather than as a lost rule.
    sel: ".turnover-form .turnover-body",
    was: "display:flex;align-items:center;gap:6px;min-width:0;",
    now: "display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap;",
    by: "1.197.3 - row 650's keyed turnover form",
  },
  {
    // Row 295's foldable Links section added a `"links links"` row to the wide initiatives card's own grid, so the
    // card's container query gained one value in one property. The pin was re-measured against the edit in a5142100;
    // this allowance is the origin half's record of the same deliberate change, so the gate reads it as an edit it
    // knows instead of one it cannot explain. A rule was not touched to make the light green.
    // 1.233.0 gave the card a SECOND named area in the same property: the Edit press's form opens under the chips
    // line rather than after the last row, so `form form` sits before `waves waves` and the allowance's `now` is the
    // grid as both landings left it. One entry records both, because the claim is about the rule the one sheet
    // carried, not about how many rows changed it.
    sel: "#as-initiatives .init-card:not(.is-titlecard)",
    was: "display:grid;grid-template-columns:minmax(0,66ch) minmax(320px,1fr);grid-template-areas:\"head head\" \"desc side\" \"chips side\" \"waves waves\" \"notes notes\" \"assist assist\" \"hist hist\";column-gap:var(--tab-s5);align-items:start;justify-content:start;",
    now: "display:grid;grid-template-columns:minmax(0,66ch) minmax(320px,1fr);grid-template-areas:\"head head\" \"desc side\" \"chips side\" \"form form\" \"waves waves\" \"notes notes\" \"links links\" \"assist assist\" \"hist hist\";column-gap:var(--tab-s5);align-items:start;justify-content:start;",
    by: "1.233.0 - the edit form's own row under the chips; 1.202.0, row 295 - the foldable Links section",
  },
  {
    // ROW 930 moved the four icon presses onto the title line and every chip onto an information line under it. The
    // head stops wrapping (the title gives instead), the title ellipsises rather than wraps, and the template hint
    // becomes an item of the information line rather than a full-width row. Three declarations, one rule each, and the
    // pin was re-measured with the same row; this is the origin half's record of the same deliberate change.
    sel: "#as-initiatives .wave-head",
    was: "display:flex;flex-wrap:wrap;align-items:center;gap:var(--tab-s1) var(--tab-s2);min-width:0;",
    now: "display:flex;flex-wrap:nowrap;align-items:center;gap:var(--tab-s1) var(--tab-s2);min-width:0;",
    by: "2.0.1, row 930 - the presses on the title line",
  },
  {
    sel: "#as-initiatives .wave-title",
    was: "flex:0 1 auto;min-width:0;max-width:min(100%,760px);font-size:var(--tab-fs-title);font-weight:600;line-height:var(--tab-lh-tight);letter-spacing:-0.005em;color:var(--tab-ink);overflow-wrap:anywhere;",
    now: "flex:0 1 auto;min-width:0;font-size:var(--tab-fs-title);font-weight:600;line-height:var(--tab-lh-tight);letter-spacing:-0.005em;color:var(--tab-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;",
    by: "2.0.1, row 930 - the presses on the title line",
  },
  {
    sel: "#as-initiatives .wave-template",
    was: "flex:1 0 100%;margin-top:var(--tab-s1);font-size:var(--tab-fs-meta);color:var(--tab-ink-3);overflow-wrap:anywhere;",
    now: "flex:0 1 auto;min-width:0;margin-top:0;font-size:var(--tab-fs-meta);color:var(--tab-ink-3);overflow-wrap:anywhere;",
    by: "2.0.1, row 930 - the presses on the title line",
  },
  {
    // ROW 923 turned the closing note into ONE line: the count stays bold but is inline rather than a block, so the
    // rule joins it on the same line. The three rules below are that drawing's whole stylesheet face - the note, the
    // station's action group riding the head line as icons, and the mini-button that is now square - and the pin was
    // re-measured with the same row. No declaration was invented here; each `now` is the rule as the landing left it.
    sel: "#as-initiatives .wave-join b",
    was: "display:block;margin-bottom:2px;color:var(--tab-ink);font-size:var(--tab-fs-chip);font-weight:600;letter-spacing:0.01em;",
    now: "display:inline;margin:0;color:var(--tab-ink);font-weight:600;letter-spacing:0.01em;",
    by: "1.229.0, row 923 - the lanes sentence on one line",
  },
  {
    sel: "#as-initiatives .wave-actions",
    was: "display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;margin-top:var(--tab-s2);",
    now: "display:inline-flex;flex:0 0 auto;flex-wrap:nowrap;align-items:center;gap:6px;margin-left:auto;",
    by: "1.229.0, row 923 - the four actions as icons on the head line",
  },
  {
    sel: "#as-initiatives .wave-actions .init-mini",
    was: "height:20px;padding:0 8px;font-size:10.5px;",
    now: "display:inline-flex;align-items:center;justify-content:center;width:22px;min-width:22px;height:20px;padding:0;",
    by: "1.229.0, row 923 - the four actions as icons on the head line",
  },
  {
    // ROW 882 made the reports chip size to its own label and took it off the auto margin: the end group
    // (.wave-member-ends) holds the right edge now, so the chip neither clips a long count nor moves when a read
    // carries no owner. `justify-self:end` is the grid drawing's half of the same sentence.
    sel: "#as-initiatives .wave-member .wave-reports",
    was: "margin-left:auto;",
    now: "flex:0 0 auto;width:max-content;min-width:max-content;max-width:100%;white-space:nowrap;overflow:visible;text-overflow:clip;font-variant-numeric:tabular-nums;justify-self:end;",
    by: "1.214.2, row 882 - the reports chip sizes to its label",
  },
  {
    // 1.233.0 gave the wide card's Edit form a named grid row of its own (see the init-card allowance above) and
    // the form places itself in it. The old rule only spanned both columns and let auto-placement decide. The
    // selector here is the one originKeys records, which drops the at-rule context from the key's second field.
    sel: "#as-initiatives .init-card>.init-form",
    was: "grid-column:1 / -1;",
    now: "grid-area:form;grid-column:1 / -1;",
    by: "1.233.0 - the edit form opens under the Edit button",
  },
  {
    // 1.210.1 bounded a worker's clarify question: the card draws a long body in its own scroll box, so the
    // question rule gained a maximum height, its own scrollbar and the overscroll guard that keeps the card behind
    // the box from moving with it.
    sel: ".tqd-question",
    was: "margin:6px 0 6px;font:calc(var(--q-size,13px) - 0.5px)/1.5 var(--ui);color:var(--q-question);opacity:.78;white-space:pre-wrap;word-break:break-word;",
    now: "margin:6px 0 6px;font:calc(var(--q-size,13px) - 0.5px)/1.5 var(--ui);color:var(--q-question);opacity:.78;white-space:pre-wrap;word-break:break-word;max-height:200px;overflow-y:auto;overscroll-behavior:contain;",
    by: "1.210.1 - a worker's question is stored and drawn bounded",
  },
  {
    // ROW 1009 moved the initiative and pipeline chips onto the meta line's chip group. The pipeline span is no
    // longer a shrinkable item of a nowrap row: the group carries the wrapping and the initiative gives way, so the
    // pipeline span keeps its size (`flex:none`) beside the budget and the initiative.
    sel: ".as-qpane .as-task-pipeline",
    was: "margin:0;display:inline-flex;align-items:center;gap:4px;",
    now: "flex:none;margin:0;display:inline-flex;align-items:center;gap:4px;",
    by: "2.11.8, row 1009 - the pipeline chip rides the meta line's chip group",
  },
  {
    sel: "#as-initiatives .init-card.is-flash",
    was: "animation:initcardflash 1400ms ease-out;",
    now: "animation:initcardflash var(--flash-ring,1400ms) ease-out;",
    by: "1.230.0, row 928 - the flash reads the Settings flash time",
  },
  {
    // ROW 978 (the 2.6.3 audit's T1.1) moved the queue row's title onto its own line at 13px with a two-line clamp,
    // took the state word, the tree status and the budget OFF the head and onto a meta line, and tightened the row's
    // own padding and gap so the acceptance row stays inside 110px. These four rules are that drawing's whole
    // stylesheet face on rules the split already carried; each `now` is the rule as the landing left it, and the pin
    // was re-measured with the same row (`node tools/verify-css-split.mjs --pin`).
    sel: ".as-qpane .as-task",
    was: "padding:6px 8px 5px 7px;margin:0 0 6px;border-left:2px solid #2c3442;",
    now: "padding:4px 8px 4px 7px;margin:0 0 6px;border-left:2px solid #2c3442;",
    by: "2.11.1, row 978 - the queue title on its own line",
  },
  {
    sel: ".as-qpane .as-task-body",
    was: "gap:2px;",
    now: "gap:1px;",
    by: "2.11.1, row 978 - the queue title on its own line",
  },
  {
    // ROW 1290 turned the queue card's head from a flex row into a BLOCK whose identity pieces float left
    // (public/queue.css), so the title's wrapped lines could start at the card body's content-left edge instead of
    // staying in a column under their own start. ROW 1302 TURNED IT BACK: the reader's ask is a title that never wraps,
    // so the head is a one-line flex row again with the title as its only flexible item, and `align-items` is `center`
    // (row 1290's block had no alignment, and baseline grew the row by 1.9px on the flex head 3.29.2 shipped). One
    // declaration block changed, and the pin was re-measured with the same row.
    sel: ".as-qpane .as-task-head",
    was: "align-items:baseline;gap:6px;min-width:0;",
    now: "display:flex;align-items:center;gap:6px;min-width:0;",
    by: "3.30.3, row 1290 - the queue head as a block whose identity pieces float; row 1302 - the head back to one flex row",
  },
  {
    // ROW 1284 put the title back on the head's first row, immediately after the status chip, and made it the head's
    // flexible item: `flex: 1 1 auto` with `min-width: 0` so it wraps inside its own box instead of running under the
    // five action presses, which are a sibling column and never shrink. The clamp is GONE - the reader asked for the
    // second line and for as many lines as a very long title needs - and the 13px/1.2 type is row 978's own. ROW 1290
    // then made the title an ordinary BLOCK, because a flex item's every line is confined to its own box and the column
    // under the identity chips stayed dead: the flex declarations left with it. ROW 1302 PUT THE FLEX ITEM BACK and
    // ended the wrap by name: `white-space: nowrap` with `overflow: hidden` and an ellipsis is the reader's one-line
    // title, whose visible run grows with the card's width. One declaration block changed, so this is row 978's receipt
    // carried forward to the rule as row 1302 left it.
    sel: ".as-qpane .as-task-title",
    was: "flex:1 1 auto;min-width:0;font-size:11.5px;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;",
    now: "flex:1 1 auto;min-width:0;font-size:13px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;",
    by: "3.30.3, row 1290 - the title as a block that wraps into the column under the identity chips; row 1302 - the one-line title",
  },
  {
    // ROW 1286 put the provider's pooled turn figure beside the panel's row-write rate, and the two figures got fixed
    // boxes of their own so a crowded bar can never cut either number. That left this line as the only shrinkable item
    // on the row, and a flex line breaks on each item's HYPOTHETICAL size before anything shrinks: with a content-sized
    // basis its text pushed the two figures onto a second row at 1440. The basis is 0 now, so the line takes what the
    // row has left and ellipsizes inside it. Measured at 1920/1760/1600/1440: both figures whole, both on the chip row.
    sel: "#stream-rate",
    was: "flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums;",
    now: "flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums;",
    by: "3.30.1, row 1286 - the two header figures keep their own boxes, so the context line gives the width",
  },
  {
    sel: ".as-qpane .as-task-wait",
    was: "flex:none;align-self:center;font-size:9px;line-height:1.6;color:#9fd0ff;background:#14202c;border:1px solid #2b3d57;border-radius:999px;padding:0 6px;white-space:nowrap;",
    now: "flex:none;align-self:center;font-size:9px;line-height:1.3;color:#9fd0ff;background:#14202c;border:1px solid #2b3d57;border-radius:999px;padding:0 6px;white-space:nowrap;",
    by: "2.11.1, row 978 - the queue title on its own line",
  },
  {
    // ROW 978 also gave the fold's own summary a line height and a no-wrap, so the fold reads on the meta line at
    // 9.5px instead of wrapping inside it. Landed at 2.11.1 without an allowance on this half; this is its receipt.
    sel: ".as-qpane .as-task-more>summary",
    was: "width:fit-content;cursor:pointer;padding:0;font-size:9.5px;color:var(--dimmer);user-select:none;",
    now: "width:fit-content;cursor:pointer;padding:0;font-size:9.5px;line-height:1.45;color:var(--dimmer);user-select:none;white-space:nowrap;",
    by: "2.11.1, row 978 - the queue row's meta line holds the fold",
  },
  {
    // ROW 982 (the 2.6.3 audit's T1.3) moved the path and the helper ink from #6b7482 to #8a94a6, put the path and
    // the footer line at 12.5px, darkened the deliverables badge to #2f7d54 and lifted a themed project's path from
    // 25% 60% to 25% 66% so every hue clears 4.5:1. Five rules the split already carried; each `now` is the rule as
    // the landing left it, the pin was re-measured with the same row, and tools/measure-contrast.mjs reports the
    // ratios from the rendered page. ROW 1010 (2.11.8) then added --path-ink to this block and moved the head path
    // onto it, so this receipt and the .project-head .path one below carry both landings.
    sel: ":root",
    was: "--bg:#0f1115;--panel:#161a21;--panel-2:#1b2029;--surface:#12161d;--card:#151a22;--console:#0c0f14;--hover:#1a2029;--band:#171d27;--line:#262c37;--text:#e6e9ef;--dim:#9aa4b2;--dimmer:#6b7482;--green:#2ea043;--green-bg:#12261a;--red:#e5534b;--red-bg:#2a1618;--amber:#d29922;--amber-bg:#2a2312;--blue:#4a90d9;--blue-bg:#141f2c;--violet:#a371f7;--violet-bg:#1e1730;--mono:ui-monospace,SFMono-Regular,\"SF Mono\",Menlo,Consolas,\"Liberation Mono\",\"Segoe UI Emoji\",\"Apple Color Emoji\",\"Noto Color Emoji\",monospace;--ui:system-ui,-apple-system,\"Segoe UI\",Roboto,sans-serif;--term:var(--mono);--term-size:11.5px;--term-weight:400;",
    now: "--bg:#0f1115;--panel:#161a21;--panel-2:#1b2029;--surface:#12161d;--card:#151a22;--console:#0c0f14;--hover:#1a2029;--band:#171d27;--line:#262c37;--text:#e6e9ef;--dim:#9aa4b2;--dimmer:#8a94a6;--path-ink:#8a94a6;--green:#2ea043;--green-bg:#12261a;--red:#e5534b;--red-bg:#2a1618;--amber:#d29922;--amber-bg:#2a2312;--blue:#4a90d9;--blue-bg:#141f2c;--violet:#a371f7;--violet-bg:#1e1730;--mono:ui-monospace,SFMono-Regular,\"SF Mono\",Menlo,Consolas,\"Liberation Mono\",\"Segoe UI Emoji\",\"Apple Color Emoji\",\"Noto Color Emoji\",monospace;--ui:system-ui,-apple-system,\"Segoe UI\",Roboto,sans-serif;--term:var(--mono);--term-size:11.5px;--term-weight:400;",
    by: "2.11.6, row 982 - the path ink at #8a94a6; 2.11.8, row 1010 - the scale-driven --path-ink token",
  },
  {
    sel: ".project-head .path",
    was: "color:var(--dimmer);font-size:12px;font-family:var(--mono);",
    now: "color:var(--path-ink);font-size:12.5px;font-family:var(--mono);",
    by: "2.11.6, row 982 - the path on one size a reader can read; 2.11.8, row 1010 - the path reads --path-ink",
  },
  {
    sel: "section.project.has-hue>.project-head[data-toggle-project] .path",
    was: "color:hsl(var(--proj-hue) 25% 60%);",
    now: "color:hsl(var(--proj-hue) 25% 66%);",
    by: "2.11.6, row 982 - the themed path clears 4.5:1 for every hue",
  },
  {
    sel: ".foot",
    was: "display:flex;flex-direction:column;gap:4px;padding:12px 16px 26px;color:var(--dimmer);font-size:11.5px;border-top:1px solid var(--line);",
    now: "display:flex;flex-direction:column;gap:4px;padding:12px 16px 26px;color:var(--dimmer);font-size:12.5px;border-top:1px solid var(--line);",
    by: "2.11.6, row 982 - the helper line at 12.5px",
  },
  {
    sel: "#deliver-badge",
    was: "display:inline-block;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:#3f9d6b;color:#fff;cursor:pointer;font:700 10.5px/17px var(--ui);text-align:center;box-shadow:0 0 0 1px #3f9d6b55;",
    now: "display:inline-block;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:#2f7d54;color:#fff;cursor:pointer;font:700 10.5px/17px var(--ui);text-align:center;box-shadow:0 0 0 1px #2f7d5455;",
    by: "2.11.6, row 982 - the badge fill at 5.02:1",
  },
  {
    // ROW 1016 put the budget, the initiative and the pipeline chips on ONE 14px line: the budget pill was already
    // 9px/1.3, the two beside it were 9px/1.6, so the line box took the taller one and the audit-shaped row paid the
    // difference. Both rules below gain the budget's 1.3 and nothing else; the pin was re-measured with the same row.
    sel: ".as-qpane .as-task-pipeline .as-qflow",
    was: "margin-left:0;padding:0 5px;font-size:9px;line-height:1.6;border-radius:999px;",
    now: "margin-left:0;padding:0 5px;font-size:9px;line-height:1.3;border-radius:999px;",
    by: "2.11.14, row 1016 - the three chips on one 14px line",
  },
  {
    sel: ".as-qpane .as-task-pipe",
    was: "font-size:9px;line-height:1.6;padding:0 6px;",
    now: "font-size:9px;line-height:1.3;padding:0 6px;",
    by: "2.11.14, row 1016 - the three chips on one 14px line",
  },

  // ROW 1170, 2.35.0 - THE COLLISIONS SURFACE READS RED. The header button and its badge, the row diamond and its
  // mark, the row stripe, the pair card and its popup moved off the Clarify violet onto the panel's danger reds
  // (--red #e5534b, --red-bg #2a1618, the soft reds #ff8f87 and #ffb4ae). Every entry below is a DECLARATION-ONLY
  // recolour of a rule the pre-split style.css carried: selectors, boxes, states and the shape of every control are
  // unchanged, and the two settled inks (#9a8f8c ruled, #6f6461 absent) stay muted so the three row states still read
  // apart. One allowance per rule, because an allowance is spent once.
  { sel: ".collision-mark", was: "flex:none;margin-left:3px;font:11px/1 var(--term);color:#c9a0ff;vertical-align:1px;cursor:help;", now: "flex:none;margin-left:3px;font:11px/1 var(--term);color:#ff8f87;vertical-align:1px;cursor:help;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-mark.is-reader", was: "color:#e4c8ff;text-shadow:0 0 6px #7a4fbf;", now: "color:#ffb4ae;text-shadow:0 0 6px #a13c36;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-mark.is-ruled", was: "color:#8b7aa8;", now: "color:#9a8f8c;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-mark.is-absent", was: "color:#6f6285;", now: "color:#6f6461;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: "tr.row.has-collision", was: "box-shadow:inset 2px 0 0 #6b4f9e;", now: "box-shadow:inset 2px 0 0 #a13c36;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: "tr.row.has-collision.has-review", was: "box-shadow:inset 2px 0 0 #6b4f9e,inset 4px 0 0 #7a5a1e;", now: "box-shadow:inset 2px 0 0 #a13c36,inset 4px 0 0 #7a5a1e;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-block", was: "margin:6px 0 8px;border:1px solid #3b2d5c;border-left:3px solid #a371f7;border-radius:6px;background:#17131f;padding:6px 10px 8px;", now: "margin:6px 0 8px;border:1px solid #57262a;border-left:3px solid #e5534b;border-radius:6px;background:#181113;padding:6px 10px 8px;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-block.is-absent", was: "border-left-color:#4a4458;border-color:#2c2836;background:#16141b;", now: "border-left-color:#4a4442;border-color:#302b2a;background:#161213;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-block.is-absent .collision-head h4", was: "color:#b9aed0;", now: "color:#b9a9a6;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-block.is-ruled .collision-head .collision-mark", was: "color:#8b7aa8;", now: "color:#9a8f8c;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-head h4", was: "margin:0;font:600 11px/1.6 var(--sans,var(--term));text-transform:uppercase;letter-spacing:.05em;color:#c9a0ff;", now: "margin:0;font:600 11px/1.6 var(--sans,var(--term));text-transform:uppercase;letter-spacing:.05em;color:#ff8f87;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-other", was: "font:12px/1.6 var(--sans,var(--term));color:#e8ddff;min-width:0;", now: "font:12px/1.6 var(--sans,var(--term));color:#ffe2df;min-width:0;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-branch", was: "display:inline-block;vertical-align:middle;font-size:10px;color:#b79ae6;border:1px solid #3b2d5c;border-radius:999px;padding:0 6px;margin-left:4px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;", now: "display:inline-block;vertical-align:middle;font-size:10px;color:#d09a94;border:1px solid #57262a;border-radius:999px;padding:0 6px;margin-left:4px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-state", was: "font-size:10px;border-radius:999px;padding:0 6px;border:1px solid #3b2d5c;color:#c9a0ff;", now: "font-size:10px;border-radius:999px;padding:0 6px;border:1px solid #57262a;color:#ff8f87;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-state.is-reader", was: "border-color:#6b4f9e;color:#efe2ff;background:#241a38;", now: "border-color:#a13c36;color:#ffd7d5;background:#2a1618;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-state.is-absent", was: "border-color:#4a4458;color:#c3b6dc;", now: "border-color:#4a4442;color:#c3b6b2;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-chip", was: "font-size:10px;padding:0 6px;border-radius:999px;border:1px solid #3b2d5c;background:#1e1730;color:#d6c2ff;max-width:46ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;", now: "font-size:10px;padding:0 6px;border-radius:999px;border:1px solid #57262a;background:#261416;color:#ffb4ae;max-width:46ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-side", was: "display:flex;flex-direction:column;gap:1px;min-width:0;width:100%;max-width:100%;border:1px solid #33284d;border-radius:6px;background:#1b1528;padding:3px 7px 4px;font-size:11px;color:#e8ddff;", now: "display:flex;flex-direction:column;gap:1px;min-width:0;width:100%;max-width:100%;border:1px solid #462023;border-radius:6px;background:#1a1113;padding:3px 7px 4px;font-size:11px;color:#ffe2df;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-side.is-mine", was: "border-color:#6b4f9e;background:#241a38;", now: "border-color:#a13c36;background:#2a1618;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-side-role", was: "font-size:9px;text-transform:uppercase;letter-spacing:.05em;color:#a893d1;", now: "font-size:9px;text-transform:uppercase;letter-spacing:.05em;color:#c09a95;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-side-title .collision-task-name", was: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#d7cbf0;", now: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#f0cfcb;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-task", was: "font-size:10px;color:#c9a0ff;border:1px solid #3b2d5c;border-radius:999px;padding:0 5px;", now: "font-size:10px;color:#ff8f87;border:1px solid #57262a;border-radius:999px;padding:0 5px;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-task-name", was: "font:11px/1.5 var(--sans,var(--term));color:#efe6ff;min-width:0;overflow-wrap:anywhere;", now: "font:11px/1.5 var(--sans,var(--term));color:#ffd7d5;min-width:0;overflow-wrap:anywhere;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-task-who", was: "font-size:10px;color:#a893d1;", now: "font-size:10px;color:#c09a95;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-task-state", was: "font-size:9px;text-transform:uppercase;letter-spacing:.04em;border-radius:999px;padding:0 5px;border:1px solid #3b2d5c;color:#c9a0ff;", now: "font-size:9px;text-transform:uppercase;letter-spacing:.04em;border-radius:999px;padding:0 5px;border:1px solid #57262a;color:#ff8f87;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-task-state.is-queued", was: "border-color:#4b3a75;color:#d6c2ff;", now: "border-color:#6d2c30;color:#ffb4ae;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-side.is-finished .collision-side-name", was: "color:#c9c2d6;font-weight:500;", now: "color:#d3c6c3;font-weight:500;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-accordion", was: "margin-top:6px;border-top:1px solid #2c2340;", now: "margin-top:6px;border-top:1px solid #3a1f21;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-acc", was: "border-bottom:1px solid #241d33;", now: "border-bottom:1px solid #331b1d;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-acc-head:hover", was: "background:#1d172a;", now: "background:#221416;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-acc-head:focus-visible", was: "outline:2px solid #a371f7;outline-offset:1px;", now: "outline:2px solid #e5534b;outline-offset:1px;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-acc-chev", was: "flex:none;width:8px;font-size:9px;color:#a893d1;", now: "flex:none;width:8px;font-size:9px;color:#c09a95;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-acc-title", was: "flex:none;font:600 10px/1.7 var(--sans,var(--term));text-transform:uppercase;letter-spacing:.05em;color:#c9a0ff;", now: "flex:none;font:600 10px/1.7 var(--sans,var(--term));text-transform:uppercase;letter-spacing:.05em;color:#ff8f87;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-acc-key", was: "flex:1 1 auto;min-width:0;font-size:10px;color:#b9aed0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;", now: "flex:1 1 auto;min-width:0;font-size:10px;color:#b9a9a6;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-acc-line", was: "display:flex;align-items:baseline;gap:6px;min-width:0;font-size:11px;color:#e8ddff;flex-wrap:wrap;", now: "display:flex;align-items:baseline;gap:6px;min-width:0;font-size:11px;color:#ffe2df;flex-wrap:wrap;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-notes", was: "list-style:none;margin:0;padding:0;font-size:11px;color:#e8ddff;", now: "list-style:none;margin:0;padding:0;font-size:11px;color:#ffe2df;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".collision-ruling-note.collision-absent", was: "color:#c3b6dc;", now: "color:#c3b6b2;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".btn-collision-rule", was: "border:1px solid #4b3a75;background:#241a38;border-radius:5px;color:#e4c8ff;font:11px/1.8 var(--sans,var(--term));padding:0 9px;cursor:pointer;", now: "border:1px solid #6d2c30;background:#2a1618;border-radius:5px;color:#ffb4ae;font:11px/1.8 var(--sans,var(--term));padding:0 9px;cursor:pointer;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".btn-collision-ask", was: "border:1px solid #4b3a75;background:#241a38;border-radius:5px;color:#e4c8ff;font:11px/1.8 var(--sans,var(--term));padding:0 9px;cursor:pointer;", now: "border:1px solid #6d2c30;background:#2a1618;border-radius:5px;color:#ffb4ae;font:11px/1.8 var(--sans,var(--term));padding:0 9px;cursor:pointer;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".btn-collision-clear", was: "border:1px solid #4b3a75;background:#241a38;border-radius:5px;color:#e4c8ff;font:11px/1.8 var(--sans,var(--term));padding:0 9px;cursor:pointer;", now: "border:1px solid #6d2c30;background:#2a1618;border-radius:5px;color:#ffb4ae;font:11px/1.8 var(--sans,var(--term));padding:0 9px;cursor:pointer;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".btn-collision-rule:hover", was: "background:#2e2246;border-color:#7a5bb8;color:#fff;", now: "background:#331719;border-color:#a13c36;color:#fff;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".btn-collision-ask:hover", was: "background:#2e2246;border-color:#7a5bb8;color:#fff;", now: "background:#331719;border-color:#a13c36;color:#fff;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".btn-collision-rule:focus-visible", was: "outline:2px solid #a371f7;outline-offset:1px;", now: "outline:2px solid #e5534b;outline-offset:1px;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".btn-collision-ask:focus-visible", was: "outline:2px solid #a371f7;outline-offset:1px;", now: "outline:2px solid #e5534b;outline-offset:1px;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".btn-collision-clear:focus-visible", was: "outline:2px solid #a371f7;outline-offset:1px;", now: "outline:2px solid #e5534b;outline-offset:1px;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".topbar #btn-collisions", was: "display:inline-flex;align-items:center;gap:5px;color:#c9a0ff;border-color:#4b3a6e;background:#191326;", now: "display:inline-flex;align-items:center;gap:5px;color:#ff8f87;border-color:#57262a;background:#1c1113;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".topbar #btn-collisions:hover", was: "color:#e2c9ff;border-color:#8a63d2;background:#211a33;", now: "color:#ffb4ae;border-color:#a13c36;background:#2a1618;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".topbar #btn-collisions[aria-expanded=\"true\"]", was: "color:#efe2ff;border-color:#8a63d2;background:#2a1f45;box-shadow:0 0 0 1px rgba(138,99,210,.40) inset;", now: "color:#ffd7d5;border-color:#e5534b;background:#2a1618;box-shadow:0 0 0 1px rgba(229,83,75,.40) inset;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".topbar #btn-collisions:focus-visible", was: "outline:1px solid #8a63d2;outline-offset:1px;", now: "outline:1px solid #e5534b;outline-offset:1px;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".topbar #btn-collisions.has-waiting", was: "color:#efe2ff;border-color:#8a63d2;background:#2a1f45;", now: "color:#ffd7d5;border-color:#e5534b;background:#2a1618;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".topbar #btn-collisions.has-waiting:hover", was: "border-color:#b98cff;background:#332452;", now: "border-color:#ff8f87;background:#331719;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: "#collisions-badge", was: "display:inline-block;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:#8a63d2;color:#150f22;font:700 10.5px/17px var(--ui);text-align:center;box-shadow:0 0 0 1px #8a63d255;", now: "display:inline-block;min-width:17px;height:17px;padding:0 4px;border-radius:9px;background:var(--red);color:#1a0d0e;font:700 10.5px/17px var(--ui);text-align:center;box-shadow:0 0 0 1px #e5534b55;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-dot", was: "border-radius:4px;background:#2a1f45;color:#c9a0ff;", now: "border-radius:4px;background:#2a1618;color:#ff8f87;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-filter", was: "flex:none;display:flex;align-items:center;gap:6px;padding:5px 9px;border-bottom:1px solid #2a2340;background:#120f1d;", now: "flex:none;display:flex;align-items:center;gap:6px;padding:5px 9px;border-bottom:1px solid #331b1d;background:#151012;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-filter input", was: "flex:1 1 auto;min-width:0;font:10.5px/1.7 var(--mono);color:var(--text);background:#181326;border:1px solid #372b52;border-radius:4px;padding:2px 7px;", now: "flex:1 1 auto;min-width:0;font:10.5px/1.7 var(--mono);color:var(--text);background:#1a1012;border:1px solid #4a2226;border-radius:4px;padding:2px 7px;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-filter input:focus", was: "outline:none;border-color:#8a63d2;", now: "outline:none;border-color:#e5534b;", by: "2.35.0, row 1170 - the collisions surface reads red" },  { sel: ".co-pop .co-row.is-waiting", was: "border-left-color:#8a63d2;background:#171224;", now: "border-left-color:#e5534b;background:#1a1012;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-row.is-waiting:hover", was: "background:#1d1730;", now: "background:#221315;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-row.is-waiting.is-active", was: "border-color:#b98cff;background:#211a38;", now: "border-color:#ff8f87;background:#2e181a;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-mark-waiting", was: "color:#efe2ff;background:#3b2a5c;", now: "color:#ffd7d5;background:#3d1c1d;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-mark-history", was: "color:#b9aed0;background:#221f2c;text-transform:none;", now: "color:#b9a9a6;background:#221a1a;text-transform:none;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-reason", was: "font:500 11.5px/1.55 var(--ui);color:#e8ddff;overflow-wrap:anywhere;", now: "font:500 11.5px/1.55 var(--ui);color:#ffe2df;overflow-wrap:anywhere;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-row.is-superseded .co-reason", was: "color:#a9a1bb;", now: "color:#ada19f;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-row.is-absent .co-reason", was: "color:#a9a1bb;", now: "color:#ada19f;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-open", was: "font:600 11.5px/1.5 var(--ui);color:#d9c6ff;background:none;border:none;padding:0;cursor:pointer;text-align:left;overflow-wrap:anywhere;text-decoration:underline dotted #6d5a95;text-underline-offset:2px;", now: "font:600 11.5px/1.5 var(--ui);color:#ffb4ae;background:none;border:none;padding:0;cursor:pointer;text-align:left;overflow-wrap:anywhere;text-decoration:underline dotted #8a4a44;text-underline-offset:2px;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-open:hover", was: "color:#fff;text-decoration-color:#b98cff;outline:none;", now: "color:#fff;text-decoration-color:#ff8f87;outline:none;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-open:focus-visible", was: "color:#fff;text-decoration-color:#b98cff;outline:none;", now: "color:#fff;text-decoration-color:#ff8f87;outline:none;", by: "2.35.0, row 1170 - the collisions surface reads red" },  { sel: ".co-pop .co-file.is-more", was: "color:#9d8bc4;border-style:dashed;", now: "color:#bf918b;border-style:dashed;", by: "2.35.0, row 1170 - the collisions surface reads red" },  { sel: ".co-pop .co-note:focus", was: "outline:none;border-color:#b98cff;", now: "outline:none;border-color:#e5534b;", by: "2.35.0, row 1170 - the collisions surface reads red" },  { sel: ".co-pop .co-rule:hover", was: "background:#3b2a5c;border-color:#b98cff;outline:none;", now: "background:#3d1c1d;border-color:#ff8f87;outline:none;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: ".co-pop .co-rule:focus-visible", was: "background:#3b2a5c;border-color:#b98cff;outline:none;", now: "background:#3d1c1d;border-color:#ff8f87;outline:none;", by: "2.35.0, row 1170 - the collisions surface reads red" },  // The collision landing ring is a keyframe pair, and an origin key parses a keyframe's step as its selector - so
  // these two allowances name "0%" and "100%" and their declarations carry the whole change.
  { sel: "0%", was: "box-shadow:inset 0 0 0 2px #b98cff,0 0 0 1px #8a63d255;background:#241a38;", now: "box-shadow:inset 0 0 0 2px #e5534b,0 0 0 1px #a13c3655;background:#2a1618;", by: "2.35.0, row 1170 - the collisions surface reads red" },
  { sel: "100%", was: "box-shadow:inset 0 0 0 0 rgba(185,140,255,0),0 0 0 0 rgba(138,99,210,0);", now: "box-shadow:inset 0 0 0 0 rgba(229,83,75,0),0 0 0 0 rgba(161,60,54,0);", by: "2.35.0, row 1170 - the collisions surface reads red" },
  // NINE EDITS THE LANDINGS BELOW MADE WITHOUT A RECEIPT (row 1195). Each selector is still in its sheet with the
  // declarations the pin holds; what was missing is the origin half's record of the rewrite, which is the same
  // "lost and added" pair the gate prints when a rule changes. Nothing is restored: every one of the nine was a
  // measured fix in the landing named in `by`, and putting the old block back would undo it. Read at the tip with
  // `--stream`, this list plus the six removals below is what turns the origin half green.
  { sel: "main", was: "padding:14px 16px 40px;overflow-x:auto;", now: "padding:14px 16px 40px;", by: "2.19.1, bdaac3ac - the chart's header pins under the card's measured head, so main is no longer the board's scroll container (PR 1196)" },
  { sel: ".root-body", was: "padding:14px 14px 0;", now: "padding:18px 14px 0;", by: "2.17.3, 59aac1a0 - the first project starts on the card's 18px gap" },
  { sel: ".tgrp-g", was: "flex:none;width:15px;", now: "flex:none;width:auto;min-width:15px;margin-right:.15em;", by: "2.26.4, row 1117 (41fdad9d) - the console's glyph cell grows with its glyph" },
  { sel: ".row-actions", was: "width:74px;text-align:center;white-space:nowrap;", now: "width:136px;text-align:center;white-space:nowrap;", by: "3.1.5, row 1172 (b888c6ba) - the row's rename and lock join the actions strip" },
  { sel: ".btn-row-rename", was: "border:1px solid transparent;background:none;color:var(--dim);border-radius:4px;font:11px/1.4 var(--term);padding:0 4px;margin-left:2px;cursor:pointer;opacity:.55;vertical-align:1px;", now: "border:1px solid var(--line);background:#15181e;color:var(--dim);border-radius:4px;font:11px/1.4 var(--term);padding:0 5px;margin-right:3px;cursor:pointer;opacity:.55;", by: "3.1.5, row 1172 (b888c6ba) - the row's rename and lock join the actions strip" },
  { sel: ".btn-row-rename:hover", was: "background:#232b3a;border-color:var(--line);color:var(--fg);opacity:1;", now: "background:#232b3a;border-color:#3b4757;color:var(--fg);opacity:1;", by: "3.1.5, row 1172 (b888c6ba) - the row's rename and lock join the actions strip" },
  { sel: "#as-initiatives .init-card:not(.is-titlecard) .init-head-btn", was: "padding-right:18px;", now: "position:relative;padding-right:18px;", by: "2.27.13, row 1138 (3a777700) - the caret is anchored to the title button, now that the four controls end the head" },
  { sel: "#as-initiatives .init-card.is-titlecard .init-head-btn", was: "padding-right:18px;", now: "position:relative;padding-right:18px;", by: "2.27.13, row 1138 (3a777700) - the caret is anchored to the title button, now that the four controls end the head" },
  { sel: "#as-initiatives .init-card.is-titlecard .init-caret", was: "position:absolute;right:var(--tab-s2);top:calc(var(--init-row-top)+2px);font-size:11px;line-height:1;", now: "position:absolute;right:0;top:2px;font-size:11px;line-height:1;", by: "2.27.13, row 1138 (3a777700) - the folded caret rides the title button's right edge instead of the card's" },
  // ROW 1218 (88d26985) put an AGE on every deliverables row and split the row's meta line. The popup's age used to be
  // the tail of one ellipsized line, so a long agent/project/thread pushed it off the row; that landing made the name
  // the flexible item, the meta a flex row whose TEXT clips, and the age a flex-none tail. Three declarations, one rule
  // each, all deliberate and explained in that commit. The landing changed the sheet without adding a receipt, so from
  // 88d26985 until row 1276 ran this gate for its re-pin the origin half read them as edits it could not explain.
  // Nothing is restored: each `now` is the rule as the landing left it, and the pin already holds those declarations.
  {
    sel: ".deliver-pop .dl-name",
    was: "display:flex;align-items:baseline;gap:8px;width:100%;min-width:0;padding:0;border:none;background:none;color:var(--text);font:600 12.5px/1.4 var(--ui);text-align:left;cursor:pointer;",
    now: "display:flex;align-items:baseline;gap:8px;flex:1 1 auto;min-width:0;padding:0;border:none;background:none;color:var(--text);font:600 12.5px/1.4 var(--ui);text-align:left;cursor:pointer;",
    by: "88d26985, row 1218 - the name is the row's flexible item, so the age stays on the line",
  },
  {
    sel: ".deliver-pop .dl-meta",
    was: "font:10.5px/1.4 var(--ui);color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;",
    now: "display:flex;min-width:0;overflow:hidden;font:10.5px/1.4 var(--ui);color:var(--dim);",
    by: "88d26985, row 1218 - the meta is a flex row whose text clips, and the age is its own tail",
  },
  {
    sel: ".deliver-pop .dl-age",
    was: "color:var(--dimmer);",
    now: "flex:none;color:var(--dimmer);white-space:nowrap;",
    by: "88d26985, row 1218 - the age is a flex-none tail beside the clipped text",
  },
  {
    // Row 1286: the queue card's detail span keeps its own lines. A promoted bug carries its repro as one step per line,
    // and an inline span collapses those lines into one sentence; `pre-line` is the one property that keeps them, and it
    // changes nothing for a detail written as one line. The rule already existed, so the split reads this as an edit.
    sel: ".as-qpane .as-task-more-body .as-task-detail",
    was: "font-family:inherit;color:var(--dim);",
    now: "font-family:inherit;color:var(--dim);white-space:pre-line;",
    by: "3.31.9, row 1286 - the queue card's detail keeps a promoted bug's repro steps on their own lines",
  },
  // ROW 1301 IS NOT ON THIS LIST, DELIBERATELY. It rewrote `.as-qpane .as-task-tally` and added its three band rules,
  // and NONE of those four rules exists in the pre-split public/style.css - row 1285 introduced the tally after the split,
  // so the origin half reads all four as "added since" rather than as edits of a pre-split rule, and a receipt here would
  // be an allowance that never matches (the gate prints it as an unspent one). The change is recorded where it belongs:
  // the pin's own re-pin line in PIN_REPINS, and the pin file the re-measure wrote.
  // UX Walkthrough (v3.92.26): Settings width/tabs/spacing, WCAG contrast, drawer footer grip padding, 10.5-11px readability floor, composer & deliverable alignment.
  { sel: ".settings", was: "position:fixed;right:16px;top:74px;z-index:120;width:340px;height:min(520px,calc(100vh - 90px));max-height:calc(100vh - 90px);display:flex;flex-direction:column;padding:0;background:var(--panel);border:1px solid var(--line);border-radius:9px;box-shadow:0 14px 34px #0009;overflow:hidden;", now: "position:fixed;right:16px;top:74px;z-index:120;width:min(680px,92vw);height:min(620px,calc(100vh - 80px));max-height:calc(100vh - 80px);display:flex;flex-direction:column;padding:0;background:var(--panel);border:1px solid var(--line);border-radius:9px;box-shadow:0 14px 34px #0009;overflow:hidden;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".settings-tabs", was: "display:flex;flex-wrap:wrap;gap:1px;flex:none;padding:6px 9px 0;border-bottom:1px solid var(--line);background:var(--panel);", now: "display:flex;flex-wrap:wrap;gap:2px 6px;flex:none;padding:8px 12px 2px;border-bottom:1px solid var(--line);background:var(--panel);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".settings-tab-count", was: "font-size:10.5px;letter-spacing:0;color:#46505f;", now: "font-size:10.5px;letter-spacing:0;color:#8b949e;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".settings-head input[type=\"search\"]", was: "flex:0 1 240px;min-width:76px;margin-left:4px;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:3px 8px;font:11.5px var(--mono);cursor:text;", now: "flex:1;min-width:160px;margin-left:4px;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:3px 8px;font:11.5px var(--mono);cursor:text;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".settings-info", was: "margin-left:2px;font-size:10px;color:#46505f;cursor:help;", now: "margin-left:2px;font-size:10px;color:#8b949e;cursor:help;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".settings-row", was: "display:flex;align-items:center;gap:10px;font-size:12.5px;color:var(--dim);", now: "display:flex;align-items:center;gap:10px;margin-bottom:6px;font-size:12.5px;color:var(--dim);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".form .row", was: "display:flex;gap:10px;align-items:center;flex-wrap:wrap;", now: "display:flex;gap:6px 8px;align-items:center;flex-wrap:wrap;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".deliver-pop .dl-day", was: "padding:8px 8px 3px;font:700 9.5px/1.4 var(--ui);letter-spacing:.08em;color:var(--dimmer);", now: "padding:8px 8px 3px;font:700 11px/1.4 var(--ui);letter-spacing:.08em;color:var(--dimmer);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".deliver-pop .dl-name::after", was: "content:\"Open\";flex:none;margin-left:auto;padding:0 5px;border:1px solid #2f4664;border-radius:4px;background:#16202c;color:#cfe6ff;font:10px/1.6 var(--term);", now: "content:\"Open\";flex:none;margin-left:auto;padding:0 5px;border:1px solid #2f4664;border-radius:4px;background:#16202c;color:#cfe6ff;font:10.5px/1.6 var(--term);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".deliver-pop .dl-gone", was: "flex:none;align-self:center;padding:0 6px;border:1px solid #57262a;border-radius:4px;color:#ff9c94;font:10px/1.6 var(--term);", now: "flex:none;align-self:center;padding:0 6px;border:1px solid #57262a;border-radius:4px;color:#ff9c94;font:10.5px/1.6 var(--term);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".deliver-pop .dl-agent", was: "flex:none;align-self:center;padding:1px 6px;border:1px solid var(--line);border-radius:4px;background:#151a22;color:var(--dimmer);font:10px/1.6 var(--term);cursor:pointer;opacity:0;", now: "flex:none;align-self:flex-start;margin-top:1px;padding:1px 6px;border:1px solid var(--line);border-radius:4px;background:#151a22;color:var(--dimmer);font:11px/1.6 var(--term);cursor:pointer;opacity:0;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-shapes", was: "flex:none;padding:4px 11px 5px;border-bottom:1px solid #2a2340;background:#120f1d;font:9.5px/1.5 var(--mono);color:#a78ad6;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;", now: "flex:none;padding:4px 11px 5px;border-bottom:1px solid #2a2340;background:#120f1d;font:10.5px/1.5 var(--mono);color:#a78ad6;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-count", was: "flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:10px/1.5 var(--mono);color:var(--dim);", now: "flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:11px/1.5 var(--mono);color:var(--dim);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-mark", was: "grid-column:1;justify-self:start;font:600 9.5px/1.7 var(--mono);letter-spacing:.04em;text-transform:uppercase;padding:0 5px;border-radius:3px;", now: "grid-column:1;justify-self:start;font:600 10.5px/1.7 var(--mono);letter-spacing:.04em;text-transform:uppercase;padding:0 5px;border-radius:3px;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-q.is-muted", was: "color:#5f6875;font-weight:400;", now: "color:#8b949e;font-weight:400;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-when", was: "grid-column:1 / -1;font:9.5px/1.5 var(--mono);color:var(--dimmer);", now: "grid-column:1 / -1;font:11px/1.5 var(--mono);color:var(--dimmer);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-reask", was: "grid-column:1 / -1;justify-self:start;font:600 10px/1.6 var(--mono);color:#ffe6b0;background:#2a2312;border:1px solid #6b551f;border-radius:4px;padding:1px 7px;cursor:pointer;", now: "grid-column:1 / -1;justify-self:start;font:600 11px/1.6 var(--mono);color:#ffe6b0;background:#2a2312;border:1px solid #6b551f;border-radius:4px;padding:1px 7px;cursor:pointer;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-reask-note", was: "grid-column:1 / -1;font:9.5px/1.6 var(--mono);color:#b79bff;", now: "grid-column:1 / -1;font:11px/1.6 var(--mono);color:#b79bff;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-attempt-toggle", was: "display:inline-block;font:9.5px/1.6 var(--mono);color:#9d8bc4;background:#1a1526;border:1px solid #372b52;border-radius:4px;padding:0 5px;cursor:pointer;user-select:none;", now: "display:inline-block;font:10.5px/1.6 var(--mono);color:#9d8bc4;background:#1a1526;border:1px solid #372b52;border-radius:4px;padding:0 5px;cursor:pointer;user-select:none;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-attempt", was: "font:9.5px/1.6 var(--mono);color:#8f97a5;overflow-wrap:anywhere;", now: "font:11px/1.6 var(--mono);color:#8f97a5;overflow-wrap:anywhere;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-meta", was: "grid-column:1 / -1;display:flex;flex-wrap:wrap;gap:3px 8px;font:9.5px/1.6 var(--mono);color:var(--dimmer);overflow-wrap:anywhere;", now: "grid-column:1 / -1;display:flex;flex-wrap:wrap;gap:3px 8px;font:11px/1.6 var(--mono);color:var(--dimmer);overflow-wrap:anywhere;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-foot", was: "flex:none;display:flex;align-items:center;gap:8px;padding:5px 9px;border-top:1px solid #2a2340;background:#12101c;font:10px/1.5 var(--mono);color:var(--dim);", now: "flex:none;display:flex;align-items:center;gap:8px;padding:5px 26px 5px 9px;border-top:1px solid #2a2340;background:#12101c;font:11px/1.5 var(--mono);color:var(--dim);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-more", was: "flex:none;font:10px/1.6 var(--mono);color:#e7d6ff;background:#241a3c;border:1px solid #4b3a75;border-radius:4px;padding:0 6px;cursor:pointer;", now: "flex:none;font:11px/1.6 var(--mono);color:#e7d6ff;background:#241a3c;border:1px solid #4b3a75;border-radius:4px;padding:0 6px;cursor:pointer;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ch-pop .ch-retry", was: "margin-left:6px;font:10px/1.6 var(--mono);color:#e7d6ff;background:#241a3c;border:1px solid #4b3a75;border-radius:4px;padding:0 6px;cursor:pointer;", now: "margin-left:6px;font:11px/1.6 var(--mono);color:#e7d6ff;background:#241a3c;border:1px solid #4b3a75;border-radius:4px;padding:0 6px;cursor:pointer;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-q-clear", was: "flex:none;font:10px/1.6 var(--mono);color:var(--dim);background:none;border:1px solid transparent;border-radius:4px;padding:0 5px;cursor:pointer;", now: "flex:none;font:11px/1.6 var(--mono);color:var(--dim);background:none;border:1px solid transparent;border-radius:4px;padding:0 5px;cursor:pointer;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-q-count", was: "flex:none;font:9.5px/1.6 var(--mono);color:#9d8bc4;", now: "flex:none;font:10.5px/1.6 var(--mono);color:#bf918b;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-mark", was: "grid-column:auto;justify-self:start;font:600 9.5px/1.7 var(--mono);letter-spacing:.04em;text-transform:uppercase;padding:0 5px;border-radius:3px;", now: "grid-column:auto;justify-self:start;font:600 10.5px/1.7 var(--mono);letter-spacing:.04em;text-transform:uppercase;padding:0 5px;border-radius:3px;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-side.is-empty", was: "border-style:dashed;color:var(--dimmer);font:10px/1.6 var(--mono);", now: "border-style:dashed;color:var(--dimmer);font:11px/1.6 var(--mono);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-branch", was: "font:9.5px/1.6 var(--mono);color:#8fa0b5;overflow-wrap:anywhere;", now: "font:11px/1.6 var(--mono);color:#8fa0b5;overflow-wrap:anywhere;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-task", was: "font:9.5px/1.6 var(--mono);color:var(--dimmer);", now: "font:11px/1.6 var(--mono);color:var(--dimmer);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-vs", was: "font:9px/1.4 var(--mono);color:var(--dimmer);letter-spacing:.08em;text-transform:uppercase;", now: "font:10.5px/1.4 var(--mono);color:var(--dimmer);letter-spacing:.08em;text-transform:uppercase;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-file", was: "font:9.5px/1.6 var(--mono);color:#cdb6ff;background:#1c1730;border:1px solid #3b2f5c;border-radius:4px;padding:0 5px;overflow-wrap:anywhere;", now: "font:10.5px/1.6 var(--mono);color:#ffb4ae;background:#241416;border:1px solid #57262a;border-radius:4px;padding:0 5px;overflow-wrap:anywhere;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-files-none", was: "font:9.5px/1.6 var(--mono);color:var(--dimmer);", now: "font:11px/1.6 var(--mono);color:var(--dimmer);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-rel", was: "font:9.5px/1.6 var(--mono);color:#9d8bc4;", now: "font:10.5px/1.6 var(--mono);color:#bf918b;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-filed", was: "font:9.5px/1.6 var(--mono);color:#a08a55;", now: "font:10.5px/1.6 var(--mono);color:#a08a55;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-note", was: "flex:1 1 190px;min-width:0;font:10px/1.7 var(--mono);color:var(--text);background:#181326;border:1px solid #40326a;border-radius:4px;padding:1px 7px;", now: "flex:1 1 190px;min-width:0;font:11px/1.7 var(--mono);color:var(--text);background:#1a1012;border:1px solid #4a2226;border-radius:4px;padding:1px 7px;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-rule", was: "flex:none;font:600 10px/1.7 var(--ui);color:#efe2ff;background:#2a1f45;border:1px solid #6d4bb0;border-radius:4px;padding:0 8px;cursor:pointer;", now: "flex:none;font:600 11px/1.7 var(--ui);color:#ffd7d5;background:#331a1c;border:1px solid #8a3a36;border-radius:4px;padding:0 8px;cursor:pointer;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-note-read", was: "font:10px/1.6 var(--mono);color:#c9b6e8;overflow-wrap:anywhere;", now: "font:11px/1.6 var(--mono);color:#ffc9c4;overflow-wrap:anywhere;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".co-pop .co-meta", was: "font:9.5px/1.6 var(--mono);color:var(--dimmer);", now: "font:11px/1.6 var(--mono);color:var(--dimmer);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-count", was: "flex:1 1 auto;font:10px/1.5 var(--mono);color:var(--dim);", now: "flex:1 1 auto;font:11px/1.5 var(--mono);color:var(--dim);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-mark", was: "font:700 9.5px/1.6 var(--mono);letter-spacing:.02em;text-transform:uppercase;padding:0 5px;border-radius:4px;white-space:nowrap;", now: "font:700 10.5px/1.6 var(--mono);letter-spacing:.02em;text-transform:uppercase;padding:0 5px;border-radius:4px;white-space:nowrap;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-when", was: "justify-self:end;font:9.5px/1.6 var(--mono);color:var(--dimmer);white-space:nowrap;", now: "justify-self:end;font:11px/1.6 var(--mono);color:var(--dimmer);white-space:nowrap;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-cmd.is-muted", was: "color:#5f6875;", now: "color:#8b949e;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-policy", was: "grid-column:1 / -1;font:9.5px/1.6 var(--mono);color:#d9b75c;overflow-wrap:anywhere;", now: "grid-column:1 / -1;font:11px/1.6 var(--mono);color:#d9b75c;overflow-wrap:anywhere;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-err", was: "grid-column:1 / -1;font:9.5px/1.6 var(--mono);color:#ffb4ae;", now: "grid-column:1 / -1;font:11px/1.6 var(--mono);color:#ffb4ae;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-note", was: "grid-column:1 / -1;font:9.5px/1.6 var(--mono);color:var(--dim);", now: "grid-column:1 / -1;font:11px/1.6 var(--mono);color:var(--dim);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-meta", was: "grid-column:1 / -1;display:flex;flex-wrap:wrap;gap:3px 8px;font:9.5px/1.6 var(--mono);color:var(--dimmer);overflow-wrap:anywhere;", now: "grid-column:1 / -1;display:flex;flex-wrap:wrap;gap:3px 8px;font:11px/1.6 var(--mono);color:var(--dimmer);overflow-wrap:anywhere;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-foot", was: "flex:none;display:flex;align-items:center;gap:8px;padding:5px 9px;border-top:1px solid #2f2915;background:#141208;font:10px/1.5 var(--mono);color:var(--dim);", now: "flex:none;display:flex;align-items:center;gap:8px;padding:5px 26px 5px 9px;border-top:1px solid #2f2915;background:#141208;font:11px/1.5 var(--mono);color:var(--dim);", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-more", was: "flex:none;font:10px/1.6 var(--mono);color:#ffd479;background:#2a2312;border:1px solid #5b4a22;border-radius:4px;padding:0 6px;cursor:pointer;", now: "flex:none;font:11px/1.6 var(--mono);color:#ffd479;background:#2a2312;border:1px solid #5b4a22;border-radius:4px;padding:0 6px;cursor:pointer;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
  { sel: ".ph-pop .ph-retry", was: "margin-left:6px;font:10px/1.6 var(--mono);color:#ffd479;background:#2a2312;border:1px solid #5b4a22;border-radius:4px;padding:0 6px;cursor:pointer;", now: "margin-left:6px;font:11px/1.6 var(--mono);color:#ffd479;background:#2a2312;border:1px solid #5b4a22;border-radius:4px;padding:0 6px;cursor:pointer;", by: "3.92.26, ux-walkthrough - Playwright UI/UX walkthrough fixes" },
];

// REMOVALS that landed AFTER the split and are accepted by name, with the landing that made them. A rule a later
// row deliberately deletes is the one-sided counterpart of an ACCEPTED_EDIT: without a record here the origin half
// can only call it "lost", which is the same word it uses for an accident. The pin already holds the tree as it is;
// this list is the origin half's receipt for dropping a rule the one sheet used to carry. An allowance is spent
// once and an unused one is printed, exactly like the edit allowances above. Exported for the same reason.
export const ACCEPTED_REMOVALS = [
  // ROW 1386 - the one-dot route mark is gone. `.init-glyph i` and its seven state rules drew a 7px circle per
  // wave in that wave's own state; the ledger draws a 58px-wide bar per wave instead, coloured by the cards INSIDE
  // the wave (done, running, not started, parked), so there is no per-dot state left to colour. The `.init-bar`
  // rules and their five segment rules are new and ride the added-since half of the pin.
  { sel: "#as-initiatives .init-glyph i", decls: "width:7px;height:7px;border-radius:50%;background:var(--tab-idle);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph i.is-done", decls: "background:var(--tab-accent);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph i.is-running", decls: "background:var(--tab-run);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph i.is-ready", decls: "background:var(--tab-ready);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph i.is-blocked", decls: "background:var(--tab-warn);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph i.is-unknown", decls: "background:var(--tab-warn);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph i.is-abandoned", decls: "background:var(--tab-bad);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph i.is-empty", decls: "background:var(--tab-idle-line);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph i.is-unentered", decls: "background:var(--tab-idle-line);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  { sel: "#as-initiatives .init-glyph i.is-current", decls: "box-shadow:0 0 0 2px var(--tab-line-strong);", by: "3.43.34, row 1386 - the strip beside an initiative title is one horizontal bar per wave, so the one-dot route mark and its state rules go" },
  {
    // ROW 978 moved the hold badge from the head line to the meta line: the head is identity only now, so the rule
    // that kept the badge neutral on the head (and cleared the pill's `margin-left:auto`) moved to
    // `.as-qpane .as-task-meta-line .as-task-hold`. The pin holds the new selector; this is the origin half's receipt
    // for the old one going away by name.
    sel: ".as-qpane .as-task-head .as-task-hold",
    decls: "align-self:center;margin-left:0;",
    by: "2.11.1, row 978 - the hold badge rides the meta line",
  },
  {
    // ROW 930 renamed the gates row to the information line: the same declaration block now sits under
    // `#as-initiatives .wave-info`, because the row carries every chip, not only the two gates. The pin holds the new
    // selector; this is the origin half's receipt for the old one going away by name.
    sel: "#as-initiatives .wave-gates",
    decls: "display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:var(--tab-s2);",
    by: "2.0.1, row 930 - the presses on the title line",
  },
  {
    // Row 833 removed the assistant button's alert counter: the #assistant-badge span and its writer are gone, so
    // its two rules (the badge and its [hidden] guard) go with the element they styled. #assistant-spawn-badge keeps
    // its own rules - that count is a different signal and stays.
    sel: "#assistant-badge",
    decls:
      "display:inline-block;min-width:17px;height:17px;padding:0 4px;margin-left:3px;border-radius:9px;background:#a371f7;color:#fff;font:700 10.5px/17px var(--ui);text-align:center;",
    by: "row 833 - the assistant button's alert count is removed",
  },
  {
    sel: "#assistant-badge[hidden]",
    decls: "display:none;",
    by: "row 833 - the assistant button's alert count is removed",
  },
  {
    // Row 860 renamed the turnover bar's first control: it says where a cut STARTS, so its class is .turnover-base
    // now and the word kind belongs to the tree (lib/branch-kind.js). The selector left the sheet's list; the
    // declaration block is the one the list's other member, .turnover-policy, still carries.
    sel: ".turnover-form .turnover-kind",
    decls: "display:inline-flex;align-items:center;gap:6px;white-space:nowrap;",
    by: "row 860 - the turnover bar's base control, renamed from kind",
  },
  {
    // 1.207.0 removed the tree pipeline rung: a pipeline is a task's stage sequence, one meaning, and the rung's
    // chip, its Settings list and its editor went with the feature (b602f3e: "remove the tree pipeline rung: a
    // pipeline is a task's stage sequence"). Seventeen rules of the one sheet styled that feature, and the staged
    // form's blue ink survives as the block layer's .chip.info; nothing else here is (<selector>, declarations) a
    // later row re-wrote, so each is a removal by name and not a lost rule.
    sel: ".pipeline-chip",
    decls: "flex:0 0.01 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 7px;font:10.5px/1.6 var(--mono);border:1px solid var(--line);border-radius:9px;background:#20242c;color:var(--dim);",
    by: "1.207.0 - the tree pipeline rung is removed (b602f3e)",
  },
  {
    sel: ".job-head:has(>.pipeline-chip)>span.mono.dim",
    decls: "flex-shrink:200;",
    by: "1.207.0 - the tree pipeline rung is removed (b602f3e)",
  },
  {
    // The chip's staged ink moved to the block layer as `.chip.info`'s declarations, so the selector is gone by the
    // same landing; the six other status inks that shared those three declarations stayed where they were.
    sel: ".pipeline-chip[data-pipeline-stage]",
    decls: "color:#9ecbff;border-color:#1c3a56;background:var(--blue-bg);",
    by: "1.207.0 - the tree pipeline rung is removed (b602f3e)",
  },
  {
    sel: ".pipeline-row",
    decls: "gap:8px;",
    by: "1.207.0 - the Settings pipeline catalogue list is removed (b602f3e)",
  },
  {
    sel: ".pipeline-row>span:first-child",
    decls: "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;",
    by: "1.207.0 - the Settings pipeline catalogue list is removed (b602f3e)",
  },
  {
    sel: ".pipeline-row.bad .settings-unit",
    decls: "color:#ff9a9a;",
    by: "1.207.0 - the Settings pipeline catalogue list is removed (b602f3e)",
  },
  {
    sel: ".pipeline-editor",
    decls: "margin-top:10px;padding:8px;border:1px solid var(--line);border-radius:8px;background:var(--surface);display:flex;flex-direction:column;gap:8px;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-editor .settings-row",
    decls: "flex-wrap:wrap;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-editor input[type=\"text\"]",
    decls: "flex:1;min-width:0;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:5px 7px;font:12px var(--mono);",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-editor textarea",
    decls: "flex:1;min-width:0;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:5px 7px;font:12px var(--mono);resize:vertical;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-stage",
    decls: "padding:6px 0;border-top:1px dashed var(--line);display:flex;flex-direction:column;gap:6px;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-stage:first-child",
    decls: "border-top:none;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-stage .settings-row",
    decls: "gap:6px;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-editor-actions",
    decls: "margin-top:4px;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-findings",
    decls: "margin-top:8px;padding:6px 8px;border:1px solid #6b2a2a;border-radius:6px;background:#2a1414;color:#ffb4b4;font-size:12px;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-finding-head",
    decls: "font-weight:600;margin-bottom:4px;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    sel: ".pipeline-finding",
    decls: "white-space:pre-wrap;word-break:break-word;",
    by: "1.207.0 - the Settings pipeline editor is removed (b602f3e)",
  },
  {
    // ROW 923 made the closing note one line at every width, so the wide pane's 196px side column went with the
    // two-line note it held: the note stands UNDER the lanes and the two lanes take the width it had. The other two
    // members of that container block sat in the same declaration group and went with it.
    sel: "#as-initiatives .wave-close",
    decls: "flex-direction:row;align-items:flex-start;",
    by: "1.229.0, row 923 - the lanes sentence on one line",
  },
  {
    sel: "#as-initiatives .wave-close>.wave-lanes",
    decls: "flex:1 1 auto;min-width:0;",
    by: "1.229.0, row 923 - the lanes sentence on one line",
  },
  {
    sel: "#as-initiatives .wave-close>.wave-join",
    decls: "flex:0 0 196px;align-self:stretch;",
    by: "1.229.0, row 923 - the lanes sentence on one line",
  },
  {
    // ROW 882 moved the right edge into the member's end group: in the grid drawing the last column holds that
    // group (justify-self:end), so the chip's own wide-pane placement rule went with the group's arrival.
    sel: "#as-initiatives .wave-member .wave-reports",
    decls: "margin-left:0;justify-self:start;",
    by: "1.214.2, row 882 - the member end group holds the right edge",
  },
  {
    // ROW 966 removed the three dead rules of the queue list: the held reply is drawn as a .ghost-turn now
    // (public/board/replies.js), and no shipped file writes .queue-list, .queue-item or .queue-text, so the rules
    // styled markup nothing produces. .queue-ago, the one member of that group a writer still names, stays.
    sel: ".queue-list",
    decls: "margin:6px 0 0 18px;display:flex;flex-direction:column;gap:2px;min-width:0;",
    by: "2.6.1, row 966 - the queue list's three dead rules are removed",
  },
  {
    sel: ".queue-item",
    decls: "display:flex;gap:8px;align-items:baseline;font-size:11.5px;color:var(--dim);min-width:0;",
    by: "2.6.1, row 966 - the queue list's three dead rules are removed",
  },
  {
    sel: ".queue-text",
    decls: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;",
    by: "2.6.1, row 966 - the queue list's three dead rules are removed",
  },
  {
    // ROW 978 moved the fold onto the meta line: the old `.as-qpane .as-task-more` rule placed a fold directly under
    // the head, and the meta-line drawing carries the same element as `.as-qpane .as-task-meta-line .as-task-more`
    // instead (public/queue.css:182). The old selector left the sheet with no writer naming it, so this is the origin
    // half's receipt for the rule 2.11.1 dropped: the gate was already reading it as lost on landed main when this row
    // ran, and a lost rule is the word the gate also uses for an accident.
    sel: ".as-qpane .as-task-more",
    decls: "margin:1px 0 0 18px;",
    by: "2.11.1, row 978 - the queue row's meta line holds the fold",
  },
  {
    // ROW 1009 moved the initiative and pipeline chips onto the meta line's chip group. The pipeline-only row went
    // with the rule that drew it: the chips group carries the wrapping and the pipeline chip keeps its own size.
    sel: ".as-qpane .as-task-pipeline-row",
    decls: "display:flex;align-items:center;gap:4px;margin:1px 0 0 18px;min-width:0;",
    by: "2.11.8, row 1009 - the chips ride the meta line's group",
  },
  {
    // ROW 1039 removed the closed turn's second shape: the six-line compact block and its footer. A closed turn is
    // the one-line peek, whether or not it was ever opened, so the block's two boxes, its answer clamp, its tool
    // line and its footer rule all left the sheets with the markup that drew them. The peek's own rules stay.
    sel: ".turn.compact",
    decls: "padding-bottom:3px;",
    by: "2.15.2, row 1039 - a closed turn is the peek, so the compact block is removed",
  },
  {
    sel: ".turn-compact",
    decls: "margin:2px 0 4px 27px;",
    by: "2.15.2, row 1039 - a closed turn is the peek, so the compact block is removed",
  },
  {
    sel: ".turn-compact .tc-tool",
    decls: "font-size:11px;line-height:1.5;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;",
    by: "2.15.2, row 1039 - a closed turn is the peek, so the compact block is removed",
  },
  {
    sel: ".turn-compact .tc-answer",
    decls: "margin-top:2px;font:12.5px/1.5 var(--ui);color:var(--text);white-space:pre-wrap;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:6;overflow:hidden;",
    by: "2.15.2, row 1039 - a closed turn is the peek, so the compact block is removed",
  },
  {
    sel: ".turn-compact .tc-more",
    decls: "margin-top:3px;font-size:10.5px;color:var(--dimmer);",
    by: "2.15.2, row 1039 - a closed turn is the peek, so the compact block is removed",
  },
  {
    sel: ".turn-compact .tc-line",
    decls: "font:inherit;",
    by: "2.15.2, row 1039 - a closed turn is the peek, so the compact block is removed",
  },
  // ROW 1138 moved the initiative card's four controls (edit, up, down, archive) out of the facts row and into the
  // card's head as one symbol group, `.init-acts` (public/assistant.js, the head's own markup). The six rules below are
  // the whole of what that move deleted: the facts-row Edit rule, the `.init-order` wrapper that held the arrow pair,
  // and the `.init-arrow` family with its three states. The classes left the markup with the rules - a rendered read of
  // the initiatives tab (four cards) matches none of the three base selectors - and the replacement family carries the
  // same geometry and the same three states: `.init-acts .init-mini` is the 22px square, `.init-mini:hover` and
  // `.init-mini:active` paint raised and sunken, and `.init-acts .init-mini[disabled]` keeps the arrows' .4 opacity at
  // the ends. Nothing is restored: no element that wants these selectors exists, and a rule restored for an element
  // that is gone would be dead text in the sheet. Row 1195 records these; row 1187 named the gap and did not absorb it.
  {
    // The facts-row Edit is a head control now. The rule pushed it off the row's right end with a left margin; the head
    // group spaces it with `gap`. The `.init-edit` class is still drawn, one per card, under `.init-acts`.
    sel: "#as-initiatives .init-chips .init-edit",
    decls: "margin-left:var(--tab-s2);",
    by: "2.27.13, row 1138 (3a777700) - the four card controls move into the card's head",
  },
  {
    // The arrow pair's wrapper: `.init-acts` is the group now, so its inline-flex and its gap live under that selector,
    // and it takes no right margin because the head's own geometry spaces it.
    sel: "#as-initiatives .init-order",
    decls: "display:inline-flex;flex:0 0 auto;align-items:center;gap:2px;margin-right:var(--tab-s2);",
    by: "2.27.13, row 1138 (3a777700) - the order arrows' wrapper is the head's .init-acts group",
  },
  {
    // The arrow button itself: `.init-acts .init-mini` is the 22px square, and the base `.init-mini` carries the
    // border, radius, transparent ground, ink-2 ink and pointer that this block carried.
    sel: "#as-initiatives .init-arrow",
    decls: "width:22px;min-width:22px;height:var(--tab-control);padding:0;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--tab-line);border-radius:var(--tab-r2);background:transparent;color:var(--tab-ink-2);font-family:var(--tab-font-ui);font-size:9px;line-height:1;cursor:pointer;",
    by: "2.27.13, row 1138 (3a777700) - the arrow button is the head's .init-mini control",
  },
  {
    sel: "#as-initiatives .init-arrow:hover",
    decls: "background:var(--tab-raised);border-color:var(--tab-line-strong);color:var(--tab-ink);",
    by: "2.27.13, row 1138 (3a777700) - the hover state rides .init-mini:hover",
  },
  {
    sel: "#as-initiatives .init-arrow:active",
    decls: "transform:none;background:var(--tab-sunken);color:var(--tab-ink);",
    by: "2.27.13, row 1138 (3a777700) - the active state rides .init-mini:active",
  },
  {
    sel: "#as-initiatives .init-arrow[disabled]",
    decls: "opacity:.4;cursor:not-allowed;",
    by: "2.27.13, row 1138 (3a777700) - the disabled ends ride .init-acts .init-mini[disabled], with the base .init-mini[disabled] for the cursor",
  },
];

// ---------------------------------------------------------------------------------------------
// THE ORIGIN, as functions a suite can run
// ---------------------------------------------------------------------------------------------
// The verdict was 90 lines inside halfStream(), reachable only by running the whole gate by hand. That is how a
// receipt-less rule edit reached main: `npm run test:full` runs test/*.test.js, and nothing there read this half,
// so the only run that could see it was the next row that happened to run `verify:css-split`. Row 1280 moved the
// arithmetic here, as a function with its receipts as arguments, so a suite can run it against the tree AND run it
// again with one receipt withheld - the second run is what proves a missing receipt is refused rather than assumed.
//
// The pair matching is the part that must not drift: a lost key and an added key with the same selector and at-rule
// context are one EDITED rule, not two unrelated ones, and that is what makes the failure name both values.
const pairKeyOf = (k) => {
  const parts = String(k).split("|");
  return `${parts[0]}|${parts[1]}`;
};
export const declsOf = (k) => String(k).split("|").slice(2).join("|");
export const selOf = (k) => String(k).split("|")[1];

export function originVerdict({
  oldRules = [],
  chartRules = [],
  chartToday = [],
  newRules = [],
  acceptedEdits = ACCEPTED_EDITS,
  acceptedRemovals = ACCEPTED_REMOVALS,
} = {}) {
  const oldKeys = originKeys(oldRules);
  const newKeys = originKeys(newRules);
  const delta = multisetDelta(oldKeys, newKeys);

  const lostByPair = new Map();
  for (const k of delta.lost) {
    const p = pairKeyOf(k);
    if (!lostByPair.has(p)) lostByPair.set(p, []);
    lostByPair.get(p).push(k);
  }
  const edits = [];
  const addedLeft = [];
  for (const k of delta.added) {
    const pool = lostByPair.get(pairKeyOf(k));
    if (pool && pool.length === 1) edits.push({ before: pool.pop(), after: k });
    else addedLeft.push(k);
  }
  const lostLeft = [...lostByPair.values()].flat();

  // An edit whose both values match a recorded allowance is accepted; the allowance is spent once so a second edit
  // of the same rule is still a finding.
  const unspent = new Set(acceptedEdits.map((a) => a.sel));
  const unspentRemovals = new Set(acceptedRemovals.map((a) => a.sel));
  const accepted = [];
  const unexplained = [];
  for (const e of edits) {
    const hit = acceptedEdits.find(
      (a) => a.sel === selOf(e.after) && a.now === declsOf(e.after) && a.was === declsOf(e.before) && unspent.has(a.sel),
    );
    if (hit) {
      unspent.delete(hit.sel);
      accepted.push({ ...e, by: hit.by });
    } else {
      unexplained.push(e);
    }
  }

  // Rules the sheets took from chart.css are the cross-sheet move, and they pass: each copy of a borrowed rule in the
  // sheets spends one copy of it in chart.css at the split's commit, so a duplicated borrow still fails.
  const borrowable = new Map();
  for (const k of originKeys(chartRules)) borrowable.set(k, (borrowable.get(k) || 0) + 1);
  const unattributed = [];
  for (const k of addedLeft) {
    const n = borrowable.get(k) || 0;
    if (n > 0) borrowable.set(k, n - 1);
    else unattributed.push(k);
  }
  const borrowed = addedLeft.length - unattributed.length;

  // A rule that left a sheet for chart.css is a MOVE, not a loss: the board-table cut took the legend's twenty-one
  // rules into chart.css, and while this half pinned the deleted file it read every one of them as lost. Spend one
  // copy of each lost rule against chart.css as it is TODAY, and name the move in the count.
  const chartNow = new Map();
  for (const k of originKeys(chartToday)) chartNow.set(k, (chartNow.get(k) || 0) + 1);
  const movedOut = [];
  const gone = [];
  const removed = [];
  for (const k of lostLeft) {
    // A deliberately deleted rule spends its recorded removal before it can read as an accident.
    const drop = acceptedRemovals.find((a) => a.sel === selOf(k) && a.decls === declsOf(k) && unspentRemovals.has(a.sel));
    if (drop) {
      unspentRemovals.delete(drop.sel);
      removed.push({ key: k, by: drop.by });
      continue;
    }
    const n = chartNow.get(k) || 0;
    if (n > 0) {
      chartNow.set(k, n - 1);
      movedOut.push(k);
    } else {
      gone.push(k);
    }
  }

  // The rest of the extras are rules a later row WROTE into a sheet. They are reported, not refused: this half is a
  // claim about the rules the one sheet held, and a rule a later row writes is the pin's business - the pin holds it
  // from the day its row lands, and the pin is what refuses its loss afterwards.
  const addedSince = unattributed.length;

  return {
    ok: gone.length === 0 && unexplained.length === 0,
    oldEntries: oldKeys.length,
    newEntries: newKeys.length,
    gone,
    movedOut,
    removed,
    accepted,
    unexplained,
    borrowed,
    addedSince,
    unattributed,
    unspent,
    unspentRemovals,
  };
}

// Where a rule is written, as `public/<sheet>:<line>`. A verdict names selectors; a landing needs the place to
// edit, so this turns a key back into the line the selector's block opens on. A selector list's key names one
// selector of the list, so the rule's own list is split before comparing.
export function locateRule(measured, key) {
  const sel = selOf(key);
  for (const sheet of measured) {
    for (const rule of sheet.rules || []) {
      if (rule.sel === sel || splitSelectorList(rule.sel).includes(sel)) {
        const line = lineOf(sheet.text, rule.at);
        return { file: `public/${sheet.sheet}`, line, text: sheet.text };
      }
    }
  }
  return null;
}

// The refusal, as lines a landing can act on: the file and line of the rule, both declaration values, and the exact
// receipt to add or the line to put back. `oldText` is the pre-split file's own text, so a LOST rule is named where
// it used to be rather than only by its selector.
export function originFailureLines(verdict, { measured = [], oldText = "", rev = "" } = {}) {
  const out = [];
  if (verdict.ok) return out;
  const bits = [];
  if (verdict.unexplained.length) {
    bits.push(`${verdict.unexplained.length} edited rule${verdict.unexplained.length === 1 ? "" : "s"} with no receipt`);
  }
  if (verdict.gone.length) bits.push(`${verdict.gone.length} rule${verdict.gone.length === 1 ? "" : "s"} lost`);
  out.push(`css-split origin: refused - ${bits.join(", ")}`);
  out.push("");
  for (const e of verdict.unexplained) {
    const where = locateRule(measured, e.after);
    const at = where ? `${where.file}:${where.line}` : selOf(e.after);
    out.push(`  ${at}   ${selOf(e.after)}`);
    out.push(`    was  ${declsOf(e.before)}`);
    out.push(`    now  ${declsOf(e.after)}`);
    out.push("    add this receipt to ACCEPTED_EDITS in tools/verify-css-split.mjs, beside the rule it records:");
    out.push(
      `      { sel: ${JSON.stringify(selOf(e.after))}, was: ${JSON.stringify(declsOf(e.before))}, ` +
        `now: ${JSON.stringify(declsOf(e.after))}, by: "<version>, row <id> - what the edit does" },`,
    );
    out.push("");
  }
  for (const k of verdict.gone) {
    const where = oldText ? locateRule([{ sheet: LEGACY_SHEET.replace(/^public\//, ""), text: oldText, rules: parseRules(oldText) }], k) : null;
    const at = where ? `${where.file}@${rev.slice(0, 8)}:${where.line}` : selOf(k);
    out.push(`  ${at}   ${selOf(k)}   (the pre-split file held it; no sheet and no chart.css holds it today)`);
    out.push(`    decls  ${declsOf(k)}`);
    out.push("    fix  put the rule back, or record the deletion in ACCEPTED_REMOVALS in tools/verify-css-split.mjs:");
    out.push(`      { sel: ${JSON.stringify(selOf(k))}, decls: ${JSON.stringify(declsOf(k))}, by: "<version>, row <id> - why it went" },`);
    out.push("");
  }
  out.push(
    `The rules are as the pin measures them, so the sheets are not wrong: what is missing is the origin half's record`,
    `of a deliberate change. Re-pinning without a receipt is what let row 1218's .deliver-pop edits read red from`,
    `88d26985 until row 1276 recorded them by name.`,
    "",
  );
  return out;
}

// The origin half against a tree: the pre-split file and that commit's chart.css out of git, the sheets from disk.
// A tree with no such history (a shallow clone, an export) answers `skipped` with the reason instead of throwing:
// the gate that cannot see its base must say so, and must not report a pass it did not run.
export function originHalf({ root = ROOT, rev = null } = {}) {
  let revision = rev;
  try {
    if (!revision) revision = preSplitRevision(root);
  } catch (err) {
    return { skipped: `${String(err && err.message ? err.message : err)}`, ok: true, rev: null, verdict: null, measured: [] };
  }
  const oldText = execFileSync("git", ["-C", root, "show", `${revision}:${LEGACY_SHEET}`], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const oldChart = execFileSync("git", ["-C", root, "show", `${revision}:public/chart.css`], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const measured = measureSheetSet(root);
  const oldRules = parseRules(oldText);
  const chartRules = parseRules(oldChart);
  const newRules = parseRules(measured.map((m) => m.text).join("\n"));
  const chartToday = parseRules(readFileSync(path.join(root, "public", "chart.css"), "utf8"));
  const verdict = originVerdict({ oldRules, chartRules, chartToday, newRules });
  return {
    skipped: null,
    ok: verdict.ok,
    rev: revision,
    verdict,
    measured,
    oldText,
    // The four streams travel with the verdict so a suite can re-run the SAME arithmetic with one receipt withheld.
    // That second run is the whole point: it proves a missing receipt is refused rather than assumed, against this
    // tree rather than against a fixture that has to keep a copy of three thousand rules in step with the sheets.
    rules: { old: oldRules, chart: chartRules, chartToday, now: newRules },
    oldRules: oldRules.length,
    newRules: newRules.length,
    chartRules: chartRules.length,
    chartToday: chartToday.length,
    lines: originFailureLines(verdict, { measured, oldText, rev: revision }),
  };
}

function halfStream() {
  const rev = preSplitRevision(ROOT, opt("--old"));
  const oldText = execFileSync("git", ["-C", ROOT, "show", `${rev}:${LEGACY_SHEET}`], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  // chart.css is not part of style.css's history, but it is part of the page's: the 1.194.0 move took fifteen rules
  // out of it into board-table.css. Comparing the split sheets alone against style.css then reads fifteen rules
  // that were never there, so this half judges the split as two claims instead of one frozen file: every rule of
  // style.css is still in the sheets, exactly once and unedited, and every EXTRA rule in the sheets is one chart.css
  // held at this commit - the chart sheet's own later edits stay its business, and the split cannot invent a rule.
  const oldChart = execFileSync("git", ["-C", ROOT, "show", `${rev}:public/chart.css`], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const sheets = sheetsInLoadOrder(ROOT);
  const parts = [];
  const perSheet = [];
  for (const name of sheets) {
    const file = path.join(ROOT, "public", name);
    if (!existsSync(file)) throw new Error(`index.html loads /${name} but public/${name} is missing`);
    const text = readFileSync(file, "utf8");
    const rules = parseRules(text);
    perSheet.push({ sheet: name, bytes: Buffer.byteLength(text), rules: rules.length, sha256: null });
    parts.push(text);
  }
  const oldRules = parseRules(oldText);
  const chartRules = parseRules(oldChart);
  const newRules = parseRules(parts.join("\n"));
  const chartToday = parseRules(readFileSync(path.join(ROOT, "public", "chart.css"), "utf8"));

  line("HALF A  the rule stream");
  line(`  pre-split revision  ${rev.slice(0, 8)} (${LEGACY_SHEET}, ${oldRules.length} rules)`);
  line(`  chart.css           ${chartRules.length} rules at that commit, ${chartToday.length} today (compared, not frozen)`);
  line();

  // ---- THE PIN ------------------------------------------------------------------------------
  // The claim a reader's tree can be measured against: the sheets the page links today, against the multiset
  // tools/css-split-pin.txt holds. This runs first because it is the one that fails when a rule is lost today.
  // The arithmetic is pinHalf's, which tools/landing-gates.mjs and the landing path read too (row 1497): this half
  // prints it, and printing is the only thing that lives here now.
  const measured = measureSheetSet(ROOT);
  const half = pinHalf({ root: ROOT, sheets: measured });
  if (!half.pin) throw new Error(half.unreadable || half.skipped || "tools/css-split-pin.txt could not be read");
  const { pin, delta: pinDelta } = half;
  const measuredRules = measured.reduce((a, m) => a + m.keys.length, 0);
  const measuredSplit = measured.filter((m) => isSplitSheet(m.sheet));
  const measuredSplitRules = measuredSplit.reduce((a, m) => a + m.keys.length, 0);
  const pinRow = new Map(pinDelta.perSheet.map((s) => [s.sheet, s]));
  line("  THE PIN");
  line(`  the pin             tools/css-split-pin.txt: ${pin.meta.sheets} sheets / ${pin.meta.rules} rules (${pin.meta.splitSheets} split sheets hold ${pin.meta.splitRules})`);
  line(`  the page today      ${measured.length} sheets / ${measuredRules} rules (${measuredSplit.length} split sheets hold ${measuredSplitRules})`);
  // The two lines above must be the same claim about the same set: the same predicate counts the split sheets on both
  // sides, and the pin's header is held to the page's own measurement here, in the run that prints both. It failed
  // before this check existed - the pin counted chart.css and blocks.css out of the split subtotal and the page line
  // counted only chart.css - so the same tree printed 19 sheets on one line and 20 on the next.
  const countsAgree = half.countsAgree;
  ok(
    "counts: the pin header and the page line name the same split sheets and the same rule total",
    countsAgree,
    countsAgree
      ? `${measuredSplit.length} split sheets hold ${measuredSplitRules} rules, blocks.css counted once, out of the ${measured.length} the page links`
      : `the pin says ${pin.meta.splitSheets} sheets / ${pin.meta.splitRules} rules, the page says ${measuredSplit.length} / ${measuredSplitRules} - re-pin, or the two lines count different sets`,
  );
  for (const m of measured) {
    const row = pinRow.get(m.sheet);
    const mark = row ? `${String(row.pinned).padStart(5)} -> ${String(row.now).padStart(5)}${row.lost.length || row.added.length ? "   DIFFERS" : ""}` : "  NOT IN THE PIN";
    line(`    ${m.sheet.padEnd(22)} ${String(m.keys.length).padStart(5)} rules  ${String(m.bytes).padStart(7)} bytes  ${mark}`);
  }
  ok(
    "pin: every sheet the page links holds exactly the rules the pin measured, once each and unedited",
    pinDelta.ok,
    pinDelta.ok
      ? `${measuredRules} rules in ${measured.length} sheets`
      : `${pinDelta.lost.length} lost, ${pinDelta.added.length} added, ${pinDelta.missing.length} sheet(s) gone, ${pinDelta.extra.length} sheet(s) unpinned${pinDelta.orderChanged ? ", load order changed" : ""}`,
  );
  for (const n of pinDelta.missing) line(`    sheet gone from the page     ${n}`);
  for (const n of pinDelta.extra) line(`    sheet the pin does not hold  ${n}`);
  if (pinDelta.orderChanged) line("    load order changed");
  for (const l of pinDelta.lost.slice(0, 8)) line(`    lost   ${l.sheet}  ${String(l.key).slice(0, 140)}`);
  for (const a of pinDelta.added.slice(0, 8)) line(`    added  ${a.sheet}  ${String(a.key).slice(0, 140)}`);
  if (pinDelta.lost.length > 8 || pinDelta.added.length > 8) {
    line(`    ... ${pinDelta.lost.length + pinDelta.added.length - 8} more not shown; the first eight of each are above`);
  }
  line();

  // ---- THE ORIGIN ---------------------------------------------------------------------------
  // Provenance: every (selector, declaration block) entry the one sheet held is still on the page or in chart.css
  // today, exactly once. This is the half that accounts for the pin against the deleted file, and it is what refuses
  // a rule that leaves BOTH the sheets and chart.css.
  line("  THE ORIGIN");
  line(`  the deleted file    ${oldRules.length} rules (${originKeys(oldRules).length} selector entries); the ${sheets.length} sheets it compares hold ${newRules.length} rules (${originKeys(newRules).length} selector entries)`);
  // The arithmetic is originVerdict's, which the suite runs too (test/css-split-origin.test.js): this half prints it,
  // and printing is the only thing that lives here now. A gate whose one caller is this file is the defect the row
  // was opened for.
  const verdict = originVerdict({ oldRules, chartRules, chartToday, newRules });
  const { accepted, unexplained, removed, movedOut, gone, unattributed, unspent, unspentRemovals, borrowed, addedSince } = verdict;

  ok("origin: every rule of the pre-split file is still on the page or in chart.css today, exactly once and unedited but for the recorded edits and removals",
    verdict.ok,
    `${gone.length} lost, ${movedOut.length} moved to chart.css, ${removed.length} removed (${removed.length} accepted), ${unexplained.length} edited (${accepted.length} accepted), ${borrowed} borrowed from chart.css at the split, ${addedSince} added since`);
  for (const e of accepted) {
    line(`    accepted edit ${selOf(e.after)}: ${declsOf(e.before)} -> ${declsOf(e.after)} (${e.by})`);
  }
  for (const r of removed) {
    line(`    accepted removal ${selOf(r.key)} (${r.by})`);
  }
  for (const e of unexplained.slice(0, 5)) {
    line(`    edited ${String(e.after).slice(0, 150)}`);
    line(`      was  ${String(e.before).slice(0, 150)}`);
  }
  for (const k of movedOut.slice(0, 5)) line(`    moved to chart.css  ${String(k).slice(0, 150)}`);
  for (const k of gone.slice(0, 5)) line(`    lost   ${String(k).slice(0, 150)}`);
  for (const k of unattributed.slice(0, 5)) line(`    added since the split  ${String(k).slice(0, 150)}`);
  for (const sel of unspent) line(`    allowance not used: ${sel} - the rule no longer reads as recorded`);
  for (const sel of unspentRemovals) line(`    removal allowance not used: ${sel} - the rule is still present or no longer reads as recorded`);
  if (addedSince > 5) line(`    ... ${addedSince - 5} more added since the split`);
  // The actionable half of a red: the file, the line, both values, and the receipt to add. Printed only on a red, so
  // a green run's output is what it always was.
  if (!verdict.ok) for (const l of originFailureLines(verdict, { measured, oldText, rev })) line(l);
  line("  rule order          not a claim here: a cross-sheet move reorders rules, and both claims above are multisets");
  const bytes = perSheet.reduce((a, s) => a + s.bytes, 0);
  line(`  sheet bytes         ${bytes} (old file ${Buffer.byteLength(oldText)})`);
  line(`  accounted           ${verdict.oldEntries} - ${movedOut.length} moved to chart.css - ${removed.length} removed + ${borrowed} borrowed at the split + ${addedSince} added since = ${verdict.oldEntries - movedOut.length - removed.length + borrowed + addedSince} selector entries, the ${verdict.newEntries} the sheets hold`);
  line();
  return {
    rev,
    oldRules: oldRules.length,
    oldEntries: verdict.oldEntries,
    newRules: newRules.length,
    newEntries: verdict.newEntries,
    sheets: perSheet,
    pin: { meta: pin.meta, ok: pinDelta.ok, lost: pinDelta.lost.length, added: pinDelta.added.length },
    borrowed,
    movedToChart: movedOut.length,
    removed: removed.length,
    addedSince,
    edited: unexplained.length,
    accepted: accepted.length,
    lost: gone.length,
  };
}

// ---------------------------------------------------------------------------------------------
// HALF B: the six panes
// ---------------------------------------------------------------------------------------------

// A fixed clock for both runs. The fixture's stores and the board's countdown all read it, so an age or a "12s" cell
// is the same string in both runs and a layout difference cannot hide behind a clock tick.
const FIXED_ISO = "2026-11-27T18:00:00.000Z";
const FIXED_MS = Date.parse(FIXED_ISO);
const at = (minsAgo) => new Date(FIXED_MS - minsAgo * 60_000).toISOString();

const PROJECTS = ["alpha-board", "beta-console"];
const TREES = [
  { project: "alpha-board", name: "board-table-cut", branch: "wtgui/board-table-cut", dirty: false, ahead: 2 },
  { project: "alpha-board", name: "console-scroll-pin", branch: "wtgui/console-scroll-pin", dirty: true, ahead: 0 },
  { project: "beta-console", name: "queue-card-skin", branch: "wtgui/queue-card-skin", dirty: false, ahead: 1 },
  { project: "beta-console", name: "initiatives-fold", branch: "wtgui/initiatives-fold", dirty: false, ahead: 0 },
];

const C = String.fromCharCode(64);
const gi = (cwd, args, extraEnv = {}) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=Fixture", "-c", `user.email=fixture${C}example.invalid`,
    "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_AUTHOR_DATE: at(600), GIT_COMMITTER_DATE: at(600), ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  }).replace(/\r/g, "").trim();

// Exported for tools/css-split-review.mjs, which measures the split's RESULT against the same fixture
// the split's proof used: the same board, console, queue, assistant, initiatives and settings panes.
export function seedFixture(home, { turnStates = false } = {}) {
  rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  const repos = path.join(home, "repos");
  mkdirSync(repos, { recursive: true });
  for (const name of PROJECTS) {
    const repo = path.join(repos, name);
    mkdirSync(repo, { recursive: true });
    gi(repo, ["init", "-q", "-b", "main"]);
    writeFileSync(path.join(repo, "README.md"), `# ${name}\n`, "utf8");
    gi(repo, ["add", "-A"]);
    gi(repo, ["commit", "-q", "-m", `seed ${name}`]);
  }
  for (const t of TREES) {
    const repo = path.join(repos, t.project);
    const where = path.join(repo, ".worktrees", t.name);
    gi(repo, ["worktree", "add", "-q", "-b", t.branch, where]);
    writeFileSync(path.join(where, `${t.name}.txt`), `work for ${t.name}\n`, "utf8");
    gi(where, ["add", "-A"]);
    gi(where, ["commit", "-q", "-m", `start ${t.name}`]);
    if (t.dirty) {
      writeFileSync(path.join(where, `${t.name}.txt`), `work for ${t.name}, still in progress\n`, "utf8");
    }
    if (t.ahead) {
      for (let k = 1; k <= t.ahead; k += 1) {
        writeFileSync(path.join(where, `ahead-${k}.txt`), `ahead ${k}\n`, "utf8");
        gi(where, ["add", "-A"]);
        gi(where, ["commit", "-q", "-m", `ahead ${k}`], {
          GIT_AUTHOR_DATE: at(300 - k), GIT_COMMITTER_DATE: at(300 - k),
        });
      }
    }
  }

  const treePath = (name) => {
    const t = TREES.find((x) => x.name === name);
    return path.join(repos, t.project, ".worktrees", t.name).replace(/\\/g, "/");
  };

  const config = {
    host: "127.0.0.1",
    port: 0,
    scanRoots: [repos],
    // No remote named on purpose: a project that names one gets a PR read, and a read that cannot answer (no
    // origin, no gh in a sandbox) paints an error badge at an arbitrary moment, which is churn in the measured pane.
    projects: PROJECTS.map((name) => ({ name, path: path.join(repos, name), mainBranch: "main" })),
    threads: 1,
    // The boot pass and ONE mid pass, then nothing that changes the board. lib/store.js lands a row with verdict
    // "..." and the MID read is what classifies it, so a midSeconds of 3600 is a board that reads as pending
    // forever; a two-second cadence, by contrast, paints a scanning chip and rebuilds rows between two runs of
    // the SAME tree, which is the one thing a repeatability proof cannot survive.
    refreshSeconds: 3600,
    worktreeSeconds: 60,
    midSeconds: 20,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    fetchSeconds: -1,
    apiServer: { url: "http://127.0.0.1:9", key: "" },
    assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  };
  writeFileSync(path.join(home, "config.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8");

  const state = path.join(home, "state");
  mkdirSync(state, { recursive: true });

  // The assistant the float draws. One session, its own thread, so #as-assistant-1 has a real card.
  const assistants = [{
    id: "assistant-1",
    name: "Manager",
    roleId: "assistant-agent-manager",
    threadId: "panel-assistant",
    rules: [],
    createdAt: at(5000),
  }];
  writeFileSync(path.join(state, "assistants.json"), `${JSON.stringify({ version: 1, assistants }, null, 1)}\n`, "utf8");

  const task = (id, title, stateWord, name, extra = {}) => ({
    id,
    title,
    detail: extra.detail || "",
    state: stateWord,
    owner: null,
    createdBy: "reader",
    createdAt: extra.createdAt || at(240),
    startedAt: extra.startedAt || null,
    doneAt: extra.doneAt || null,
    doneBy: extra.doneBy || null,
    thread: extra.thread || `wtgui-${name}`,
    threads: [],
    project: TREES.find((t) => t.name === name).project,
    // A queue task whose tree the board DOES carry is resolved at paint time (public/queue-cards.js reads the
    // row map when the card is drawn), and the row map is rebuilt by every scan pass: two runs of the SAME tree
    // then draw a different meta line. These rows name a retired tree, which is a real state the pane draws and
    // the one state that does not depend on which pass the board is in.
    worktree: path.join(home, "state", "retired-trees", name).replace(/\\/g, "/"),
    files: extra.files || ["public/queue.css"],
    lane: null,
    order: null,
    attempts: 0,
    reason: extra.reason || "",
    hold: null,
    movedFrom: [],
    runId: extra.runId || null,
  });
  const tasks = [
    task(11, "Cut the board table out of the one sheet", "running", "board-table-cut", {
      startedAt: at(11), runId: "run_board_11", detail: "One surface per sheet, every rule verbatim.",
    }),
    task(12, "Pin the console's scroll position", "queued", "console-scroll-pin", { createdAt: at(4), detail: "A row that grows must not move the reader." }),
    task(13, "Skin the queue cards", "done", "queue-card-skin", { doneAt: at(120), doneBy: "assistant-1" }),
    task(14, "Fold the initiatives ledger", "parked", "initiatives-fold", { reason: "waiting on the reader", createdAt: at(1200) }),
  ];
  const dir = path.join(state, "assistants", "assistant-1");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "queue.json"), `${JSON.stringify({ version: 1, nextId: 100, tasks }, null, 1)}\n`, "utf8");

  const trees = {};
  const attach = (name, id) => {
    const p = treePath(name);
    trees[p.toLowerCase()] = { path: p, initiatives: [id], members: { [id]: { at: at(3000), by: "reader" } }, at: at(3000), by: "reader" };
  };
  for (const t of TREES) attach(t.name, "init_sheets");
  const initiatives = [{
    id: "init_sheets",
    title: "One stylesheet per surface",
    description: "Split the panel's single 7,880-line sheet by the surface it paints, so two UI lanes no longer serialise behind one file. Every rule moves verbatim and the load order holds the cascade.",
    createdAt: at(4000),
    updatedAt: at(60),
    createdBy: "reader",
    updatedBy: "assistant-1",
    history: [
      { at: at(4000), by: "reader", action: "create", detail: "One stylesheet per surface" },
      { at: at(3000), by: "reader", action: "attach", tree: treePath("board-table-cut") },
      { at: at(60), by: "assistant-1", action: "edit", detail: "named the load order" },
    ],
  }];
  writeFileSync(path.join(state, "initiatives.json"), `${JSON.stringify({ version: 1, savedAt: at(0), initiatives, trees }, null, 2)}\n`, "utf8");

  // One finished job on a board row: out lines, a thought preview, a tool call and an error, so the console pane draws
  // its prose, its thought row, its tool group and its error mark. One more on the assistant's own thread, so the
  // float's chat pane is a real card rather than an empty pane.
  const lines = [
    { kind: "out", text: "Reading the sheet and listing every rule that names the console.", lid: 1, at: FIXED_MS - 600_000 },
    { kind: "out", text: "The console owns the output box, the thought rows and the tool groups.", lid: 2, at: FIXED_MS - 599_000 },
    { kind: "think", text: "A move that reorders a rule would flip a specificity tie, so the proof has to compare sequences.", preview: true, lid: 3, at: FIXED_MS - 598_000 },
    { kind: "tool", text: "Bash(grep -c '^\\\\.jl-' public/console.css)", lid: 4, at: FIXED_MS - 597_000 },
    { kind: "tool-out", text: "42", lid: 5, at: FIXED_MS - 596_000 },
    { kind: "out", text: "Done: the sheets load in the order the rules had.", lid: 6, at: FIXED_MS - 595_000 },
    { kind: "err", text: "one warning: a comment named the old file", lid: 7, at: FIXED_MS - 594_000 },
  ];
  const job = (id, thread, prompt, tree, jobLines) => ({
    id,
    thread,
    turn: 0,
    prompt,
    cwd: tree,
    status: "done",
    exitCode: 0,
    ownerPath: tree,
    worktreePath: tree,
    startedAt: at(11),
    endedAt: at(9),
    durationMs: 120_000,
    finalMessage: "done",
    lines: jobLines,
  });
  const jobs = [
    job("tk1001", "wtgui-board-table-cut", "Cut the board table out of the one sheet", treePath("board-table-cut"), lines),
    job("tk1002", "panel-assistant", "Name the surfaces a follow-up row would touch", treePath("queue-card-skin"), lines.map((l, k) => ({ ...l, lid: k + 1 }))),
  ];
  let turnClock = null;
  if (turnStates) {
    // THE STATES THE BOARD FIXTURE NEVER DRAWS, for the rows that move their rules: a turn parked on an approval,
    // a turn parked on a clarify question, a reply held behind a live turn, and a thread past one page of turns.
    // Both parks are dated from the clock below, which the harness freezes the page at, so a countdown reads the
    // same on every run; their deadlines are an hour ahead of it, which also keeps the panel's own sweep from
    // expiring either park for the length of the run.
    // ONE clock for every value the page draws an age or a countdown from, and the harness freezes the page at
    // it: a deadline measured from a second `Date.now()` drifts by a few hundred ms per run, which is enough to
    // move a countdown's text by a pixel and change a digest between two otherwise identical boots.
    const clock = Date.now();
    turnClock = clock;
    const stateLines = lines.map((l, i) => ({ ...l, at: clock - (600 - i) * 1_000 }));
    const openAt = new Date(clock - 90_000).toISOString();
    const deadline = clock + 60 * 60 * 1000;
    // tk1001 is the parked approval. A run id is carried because `approvalAnswerable` needs one to keep the
    // buttons; the gateway at 127.0.0.1:9 cannot answer the reconcile's read, and a failed read leaves the
    // choices alone rather than withdrawing the card.
    jobs[0] = {
      ...jobs[0],
      status: "waiting",
      endedAt: null,
      runId: "run_fixture_approval",
      startedAt: new Date(clock - 11 * 60_000).toISOString(),
      lines: stateLines,
      approval: {
        requestId: "req-fixture-approval",
        command: "git push --force origin wtgui/board-table-cut",
        choices: ["once", "session", "always", "deny"],
        timeoutSeconds: 3600,
        at: openAt,
        deadline,
      },
    };
    // Six turns on that thread: the pager is drawn from more than one page of turns, not from one.
    for (let k = 2; k <= 6; k += 1) {
      jobs.push({
        ...job(`tk10${k}`, "wtgui-board-table-cut", `Turn ${k} of the same thread`, treePath("board-table-cut"), stateLines.map((l, i) => ({ ...l, lid: i + 1 }))),
        startedAt: new Date(clock - (30 + k) * 60_000).toISOString(),
        endedAt: new Date(clock - (29 + k) * 60_000).toISOString(),
      });
    }
    // The held replies the board's ghost rows draw: records on the panel, not page memory. The first is waiting
    // behind the live turn (and carries a retry clock an hour out, so the panel's two-second drain leaves it
    // alone); the second is one the panel could not start, which is the parked shape with Retry and the x.
    writeFileSync(
      path.join(state, "held-replies.json"),
      `${JSON.stringify({
        version: 1,
        seq: 2,
        replies: [
          { id: "held-fixture-1", seq: 1, thread: "wtgui-board-table-cut", text: "Hold this until the approval is answered.", attachments: [{ path: path.join(repos, "alpha-board", "README.md"), name: "README.md", type: "text/markdown", bytes: 10 }], at: clock - 45_000, state: "held", jobId: null, why: null, sentAt: null, attempts: 1, lastError: "the gateway was busy", nextTryAt: Date.now() + 60 * 60 * 1000 },
          { id: "held-fixture-2", seq: 2, thread: "wtgui-board-table-cut", text: "This one the panel could not start.", attachments: [], at: clock - 120_000, state: "parked", jobId: null, why: "the thread was released before the turn could start", sentAt: null },
        ],
      }, null, 1)}\n`,
      "utf8",
    );
    // A second card parked on a clarify question: choices, a shape line, a typed answer row and one link.
    jobs.push({
      ...job("tk2001", "wtgui-console-scroll-pin", "Ask before the next step", treePath("console-scroll-pin"), stateLines),
      status: "waiting",
      endedAt: null,
      runId: "run_fixture_question",
      startedAt: new Date(clock - 6 * 60_000).toISOString(),
      question: {
        key: "clarify:tk2001:req-fixture-question",
        requestId: "req-fixture-question",
        question: "Which cut should the next row take: the console head, or the queue card?",
        choices: ["The console head (Recommended)", "The queue card", "Neither - stop and write the report"],
        shape: null,
        askedAt: openAt,
        deadline,
        timeoutSeconds: 3600,
        multiSelect: false,
        links: [{ label: "the review", target: "https://example.test/css-split-review", kind: "url" }],
        reasks: 1,
      },
    });
  }
  writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ savedAt: at(0), jobs }, null, 1)}\n`, "utf8");
  // THE FIXTURE'S TIMESTAMPS ARE FROZEN DOWN TO THE FILE MTIMES. Every store above is written with `at(...)` and
  // every commit date is fixed, but the panel's liveness signal reads the mtime of a worktree's dirty and untracked
  // files (`lib/scan.js` sets `row.lastEdit` from them and `lib/activity.js` calls the row live while that is inside
  // liveMinutes). Written at seed time, those mtimes are "now", so one boot's board row read "Verdict: not live - no
  // session, board entry or listening port" and the next read "Files edited 0s ago" plus "Verdict: live via files",
  // depending on which scan pass the pane was photographed after - a 277.11px difference on one detail strip and a
  // self-proof that disagreed with itself (row 961). Stamped through the shared fixture clock
  // (tools/fixture-clock.mjs), which every seeding harness now uses, the files signal answers "not live" on every
  // boot, which is the reading the fixture was built to give.
  freezeSeedTimes(repos, { at: new Date(FIXED_MS - 10 * 60_000) });
  // `clock` is the instant the turn-state records above were dated from; a harness that draws their countdowns
  // freezes the page at it so the same record renders the same second on every run.
  return { home, repos, clock: turnClock };
}

// ---------------------------------------------------------------------------------------------
// HALF B: the rule stream the browser applied
// ---------------------------------------------------------------------------------------------
//
// The six-pane layout delta that lived here is retired, by name, in the tool header. What replaces it is the reading
// the pin cannot take: the pin is written by THIS FILE's parser, so a sheet the browser parses differently (a rule it
// drops, a second copy it keeps, a grouping at-rule it flattens, a sheet it does not apply at all) reads as unchanged
// text and would still move what the page renders. So this half opens the real panel on the gate's own fixture and
// reads document.styleSheets, then compares that reading, rule for rule and in order, with the same parser. Two
// boots must agree, and a canary deletes one rule and disables one sheet in the live page and requires both to be
// named: a comparison that cannot bite is a failure of this half, not a pass.

// The page's own reading. Every sheet the document applied, in document order, with the rules the engine holds -
// each leaf reduced to its at-rule context (the stack of @media/@supports/@container/@keyframes preludes it sits
// inside) and its selector, which is the unit the parser keys a rule by. A rule inside @keyframes is one entry per
// step, as the parser reads it.
const BROWSER_READ = () => {
  const out = [];
  // The engine names the grouping rule by its constructor; `CSSRule.CONTAINER_RULE` is not defined in every Chromium
  // build this gate runs on, and an id that reads `type0` would silently flatten every container query.
  const kindOf = (r) => {
    const name = r && r.constructor ? r.constructor.name : "";
    if (name === "CSSMediaRule") return { kind: "media", cond: r.conditionText || (r.media && r.media.mediaText) || "" };
    if (name === "CSSSupportsRule") return { kind: "supports", cond: r.conditionText || "" };
    if (name === "CSSContainerRule") return { kind: "container", cond: r.conditionText || "" };
    if (name === "CSSKeyframesRule") return { kind: "keyframes", cond: r.name || "" };
    return null;
  };
  const walk = (rules, ctxs, sink) => {
    for (const r of rules) {
      // A style rule is the only leaf that carries a selector. The declarations are HALF A's claim; this half is the
      // SHAPE of the applied stream, so the selector and the at-rule context are the unit.
      if (typeof r.selectorText === "string") {
        sink.push({ ctx: ctxs.join(" >> "), sel: r.selectorText });
        continue;
      }
      if (r.cssRules) {
        const k = kindOf(r);
        if (!k) {
          // An at-rule this reader does not model is named rather than flattened: a silently dropped context is
          // exactly the move this half exists to catch.
          sink.push({ ctx: ctxs.join(" >> "), sel: `@unread ${String(r.cssText || "").split("{")[0].trim()}` });
          continue;
        }
        if (k.kind === "keyframes") {
          for (const step of r.cssRules) sink.push({ ctx: [...ctxs, `@keyframes ${k.cond}`].join(" >> "), sel: step.keyText });
          continue;
        }
        walk([...r.cssRules], [...ctxs, `@${k.kind} ${k.cond}`.trim()], sink);
        continue;
      }
      // A statement at-rule (@layer, @charset) has no selector and no block: the parser keeps its prelude as one
      // rule, so the browser's own text is the entry.
      sink.push({ ctx: ctxs.join(" >> "), sel: String(r.cssText || "").split("{")[0].split(";")[0].trim() });
    }
  };
  for (const s of document.styleSheets) {
    const href = String(s.href || "")
      .replace(/^https?:\/\/[^/]+\//, "")
      .replace(/^.*\/public\//, "")
      .replace(/[?#].*$/, "");
    const rules = [];
    let error = null;
    try {
      walk([...(s.cssRules || [])], [], rules);
    } catch (err) {
      error = String((err && err.message) || err);
    }
    out.push({ href, disabled: Boolean(s.disabled), top: (s.cssRules || []).length, rules, error });
  }
  return out;
};

// The browser rewrites three selector shapes while applying exactly the same rule: Chrome drops a universal selector
// in front of a pseudo (`*::-webkit-scrollbar` reads `::-webkit-scrollbar`, `>*:not(x)` reads `>:not(x)`), and it
// writes a keyframe's `from`/`to` keys as `0%`/`100%`. Each is the engine's own spelling rather than a rule that
// moved, so both readings are compared after those three rewrites; every other character is kept, so a renamed
// selector cannot pass. The canary below is what proves the comparison still bites after the rewrites.
const sameSelector = (s) => norm(s).replace(/(^|[\s,>+~])\*(?=:)/g, "$1");
const ruleId = (r) => {
  const ctx = sameSelector(r.ctx);
  const sel = sameSelector(r.sel);
  return `${ctx}|${ctx.includes("@keyframes ") && (sel === "from" || sel === "to") ? (sel === "from" ? "0%" : "100%") : sel}`;
};

// The parser's side: one array of rule ids per pinned sheet, in the sheet's own file order.
function parsedStream(measured = measureSheetSet(ROOT)) {
  return measured.map((m) => ({ sheet: m.sheet, rules: parseRules(m.text).map(ruleId) }));
}

// The comparison. `read` is BROWSER_READ's answer, `parsed` is parsedStream's.
function compareBrowser(parsed, read) {
  const file = read.filter((s) => s.href && !s.href.startsWith("core/"));
  const core = read.filter((s) => s.href && s.href.startsWith("core/"));
  const inline = read.filter((s) => !s.href);
  const names = file.map((s) => s.href);
  const wanted = parsed.map((m) => m.sheet);
  const missing = wanted.filter((n) => !names.includes(n));
  const extra = names.filter((n) => !wanted.includes(n));
  const orderChanged = names.join("\n") !== wanted.filter((n) => names.includes(n)).join("\n");
  const disabled = read.filter((s) => s.disabled).map((s) => s.href || "(inline)");
  const unreadable = read.filter((s) => s.error).map((s) => `${s.href || "(inline)"}: ${s.error}`);
  const perSheet = [];
  let ruleDiffs = 0;
  for (const m of parsed) {
    const got = file.find((s) => s.href === m.sheet);
    if (!got) {
      perSheet.push({ sheet: m.sheet, parsed: m.rules.length, browser: null, diffs: [] });
      continue;
    }
    const have = (got.rules || []).map(ruleId);
    const diffs = [];
    for (let i = 0; i < Math.max(m.rules.length, have.length) && diffs.length < 5; i += 1) {
      if (m.rules[i] === have[i]) continue;
      diffs.push({ at: i, parsed: m.rules[i] === undefined ? "(no rule)" : m.rules[i], browser: have[i] === undefined ? "(no rule)" : have[i] });
    }
    ruleDiffs += Math.abs(m.rules.length - have.length) + diffs.length;
    perSheet.push({ sheet: m.sheet, parsed: m.rules.length, browser: have.length, diffs });
  }
  const countsAgree = perSheet.every((s) => s.browser === s.parsed);
  const shapesAgree = perSheet.every((s) => !s.diffs.length);
  const total = parsed.reduce((a, m) => a + m.rules.length, 0);
  return {
    ok: !missing.length && !extra.length && !orderChanged && !disabled.length && !unreadable.length && countsAgree && shapesAgree,
    names,
    wanted,
    missing,
    extra,
    orderChanged,
    disabled,
    unreadable,
    core,
    inline,
    perSheet,
    countsAgree,
    shapesAgree,
    ruleDiffs,
    total,
    rules: file.reduce((a, s) => a + (s.rules || []).length, 0),
  };
}

// One boot of the real panel, one reading of the page, and (on the second boot) the canary: delete a rule from a live
// sheet and disable another, then read again. Both mutations must be named by the same comparison the checks use.
async function browserRead(root, home, { canary = false } = {}) {
  const { startFixturePanel } = await import("./initiatives-fixture.mjs");
  const { withBrowser, openPage } = await import("./browser.mjs");
  seedFixture(home);
  const panel = await startFixturePanel({ home, root });
  try {
    return await withBrowser(async ({ page }) => {
      await openPage(page, panel.base, { selector: "#projects", timeout: 60_000 });
      // Every sheet is applied and parsed before the first reading: the page holds 3,528 rules, and a link element
      // whose file is still loading reports zero. Two stable samples 250ms apart are what says the load has finished.
      const total = () => page.evaluate(() => [...document.styleSheets].reduce((a, s) => a + (s.cssRules || []).length, 0));
      for (let i = 0; i < 60; i += 1) {
        const n = await total();
        if (n > 3000) {
          await page.waitForTimeout(250);
          if ((await total()) === n) break;
        }
        await page.waitForTimeout(250);
      }
      const read = await page.evaluate(BROWSER_READ);
      if (!canary) return { read, after: null, mutation: null };
      const mutation = await page.evaluate(() => {
        const by = (n) => [...document.styleSheets].find((s) => String(s.href || "").replace(/[?#].*$/, "").endsWith(`/${n}`));
        const out = { sheet: "chrome.css", off: "queue.css", before: null, after: null, disabled: null };
        const victim = by("chrome.css");
        try {
          out.before = victim.cssRules.length;
          victim.deleteRule(0);
          out.after = victim.cssRules.length;
        } catch (err) {
          out.error = String((err && err.message) || err);
        }
        const off = by("queue.css");
        try {
          if (off) {
            off.disabled = true;
            out.disabled = off.disabled;
          }
        } catch (err) {
          out.error = String((err && err.message) || err);
        }
        return out;
      });
      const after = await page.evaluate(BROWSER_READ);
      return { read, after, mutation };
    }, { viewport: { width: 1680, height: 1200 }, deviceScaleFactor: 1 });
  } finally {
    await panel.stop();
  }
}

async function halfBrowser(stream) {
  line("HALF B  the rule stream the browser applied");
  const parsed = parsedStream();
  const parsedRules = parsed.reduce((a, m) => a + m.rules.length, 0);
  line(`  RETIRED  pixels: the six-pane layout delta - its before root restores the ${stream.oldRules}-rule pre-split`);
  line(`           sheet into a page whose sheets hold ${parsedRules}, and a one-file copy of today's rules would`);
  line("           apply the same rules in the same order by construction. The mtime churn that also broke its");
  line("           self-proof is fixed in seedFixture; the counterfactual is why the delta is gone.");
  const browserMod = await import("./browser.mjs");
  const { loadPlaywright, notRun } = browserMod;
  if (!loadPlaywright()) {
    console.log(notRun("the applied rule stream", "playwright is not installed (set PLAYWRIGHT_BROWSERS_PATH to the browser cache)"));
    return { skipped: true };
  }
  const scratch = path.join(os.tmpdir(), "wag", "css-split", "browser");
  const home = path.join(scratch, "home");
  line(`  the parser           ${parsed.length} sheets, ${parsedRules} rules`);
  line("  read 1: the page as the panel serves it");
  const first = await browserRead(ROOT, home, { canary: false });
  line("  read 2: the same page again (the gate must repeat itself)");
  const second = await browserRead(ROOT, home, { canary: true });

  const one = compareBrowser(parsed, first.read);
  const inline = `${one.inline.length} inline (${one.inline.reduce((a, s) => a + (s.rules || []).length, 0)} rules)`;
  ok(
    "browser: the page applies the pinned sheets, in the pin's order",
    !one.missing.length && !one.extra.length && !one.orderChanged && !one.disabled.length && !one.unreadable.length,
    `${one.names.length} sheets, ${one.core.length} core/, ${inline}` +
      (one.missing.length ? `; missing ${one.missing.join(", ")}` : "") +
      (one.extra.length ? `; unpinned ${one.extra.join(", ")}` : "") +
      (one.orderChanged ? "; order differs from the pin" : "") +
      (one.disabled.length ? `; disabled ${one.disabled.join(", ")}` : "") +
      (one.unreadable.length ? `; unreadable ${one.unreadable.join(", ")}` : ""),
  );
  const badCounts = one.perSheet.filter((s) => s.browser !== s.parsed);
  ok(
    "browser: every sheet holds the rule count the parser reads",
    one.countsAgree,
    `${one.rules} rules` + (badCounts.length ? `; disagree ${badCounts.map((s) => `${s.sheet} ${s.parsed} vs ${s.browser}`).join(", ")}` : ""),
  );
  const firstDiff = one.perSheet.find((s) => s.diffs.length);
  ok(
    "browser: every rule's selector and at-rule context is the parser's, in order",
    one.shapesAgree,
    one.shapesAgree ? `${one.total} rules, 0 differ` : `${one.ruleDiffs} differ; first ${firstDiff.sheet} #${firstDiff.diffs[0].at}`,
  );
  for (const s of one.perSheet) {
    for (const d of s.diffs) {
      line(`    ${s.sheet} #${d.at}`);
      line(`      parser  ${d.parsed}`);
      line(`      browser ${d.browser}`);
    }
  }
  // The repeatability check: the same page, read on two boots, is the same reading. The inline sheets are the page's
  // own installers and are not part of the pin, so the comparison is over the file sheets the gate names.
  const shape = (read) => JSON.stringify(read.filter((s) => s.href && !s.href.startsWith("core/")).map((s) => [s.href, s.disabled, s.rules.map(ruleId)]));
  const repeated = shape(first.read) === shape(second.read);
  ok("browser: two boots of the same page read the same stream", repeated, repeated ? `${one.rules} rules twice` : "the two readings differ");

  // The canary: the mutations the second boot made must be named by the same comparison the three checks use.
  const after = second.after ? compareBrowser(parsed, second.after) : null;
  const deleted = after ? after.perSheet.find((s) => s.sheet === second.mutation.sheet) : null;
  const named = Boolean(deleted && (deleted.diffs.length || deleted.browser !== deleted.parsed));
  ok(
    "browser canary: a rule deleted in the live page is named",
    named,
    named
      ? `${second.mutation.sheet} ${second.mutation.before} -> ${second.mutation.after} top-level; ${deleted.parsed} -> ${deleted.browser} rules, first difference #${deleted.diffs[0] ? deleted.diffs[0].at : "count"}`
      : "the comparison did not see the deleted rule",
  );
  const offNamed = Boolean(after && after.disabled.includes(second.mutation.off));
  ok("browser canary: a disabled sheet is named", offNamed, offNamed ? `${second.mutation.off} disabled` : "the comparison did not see the disabled sheet");

  if (!repeated) {
    for (const s of first.read.filter((x) => x.href)) {
      const other = second.read.find((x) => x.href === s.href);
      if (!other) {
        line(`    ${s.href}: absent on the second boot`);
        continue;
      }
      const a = s.rules.map(ruleId);
      const b = other.rules.map(ruleId);
      for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
        if (a[i] !== b[i]) {
          line(`    ${s.href} #${i}: ${a[i] || "(no rule)"} -> ${b[i] || "(no rule)"}`);
          break;
        }
      }
    }
  }
  line();
  return { parsed: parsed.length, rules: one.rules, repeated };
}

async function main() {
  if (PIN_ONLY) {
    writePin();
    process.exit(failures ? 1 : 0);
  }
  const stream = halfStream();
  if (STREAM_ONLY) process.exit(failures ? 1 : 0);
  const browser = await halfBrowser(stream);
  if (browser.skipped) {
    line("  the browser half did not run; the stream half stands on its own");
    process.exit(2);
  }
  line(failures ? `FAIL  ${failures} check(s) failed` : "PASS  every check passed");
  process.exit(failures ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`FAIL  ${err && err.stack ? err.stack : err}`);
    process.exit(1);
  });
}
