// The css split gate's ORIGIN half, in the suite, because it used to have exactly one caller.
//
// WHY THIS FILE EXISTS (row 1280). The origin half refused a rule edit that carried no receipt, and it lived inside a
// script only `npm run verify:css-split` ran. `npm run test:full` runs test/*.test.js and no file there read it, so a
// receipt-less edit was found by whichever LATER landing happened to run the gate by hand. That is the measured
// history of row 1218: three .deliver-pop edits landed in 88d26985 with no receipt, and the origin half read red from
// then until row 1276 recorded them by name while re-pinning. A gate that is right and never runs is a red on main
// nobody sees; this file is the runner.
//
// WHAT IT PINS, in the order a landing meets it:
//   - the tree as it stands: every pre-split rule is still on the page or in chart.css, every edit has a receipt, and
//     every receipt is spent (117 edits, 43 removals - the accepted baseline, counted rather than typed);
//   - an edit with no receipt FAILS, and the failure names the sheet, the line the rule sits on, both declaration
//     values and the exact ACCEPTED_EDITS entry to add;
//   - withholding the three row-1218 receipts reproduces the defect by name: three unexplained edits, at the three
//     lines the .deliver-pop rules sit on;
//   - withholding a removal receipt reads the rule as LOST, named at the line it used to sit on in the pre-split
//     file, with the ACCEPTED_REMOVALS entry to add.
import assert from "node:assert/strict";
import test from "node:test";
import { ACCEPTED_EDITS, ACCEPTED_REMOVALS, locateRule, originFailureLines, originHalf, originVerdict } from "../tools/verify-css-split.mjs";
import { ROOT } from "../tools/panel-testkit.mjs";

// One read of git and the sheets for the whole file: the origin half parses about three thousand rules on each side,
// and a test that re-read them per case would pay that three times for the same answer.
const half = originHalf({ root: ROOT });
const RUNS = half.skipped ? `the origin half resolved no base: ${half.skipped}` : "the origin half ran";

const verdictWith = (overrides) =>
  originVerdict({
    oldRules: half.rules.old,
    chartRules: half.rules.chart,
    chartToday: half.rules.chartToday,
    newRules: half.rules.now,
    ...overrides,
  });

const failureText = (verdict) => originFailureLines(verdict, { measured: half.measured, oldText: half.oldText, rev: half.rev }).join("\n");

test("the origin half passes on this tree: every pre-split rule is here once, and every edit has a receipt", () => {
  assert.equal(half.skipped, null, RUNS);
  assert.equal(half.ok, true, `the accepted baseline must pass untouched\n${half.lines.join("\n")}`);
  const v = half.verdict;
  assert.equal(v.unexplained.length, 0, "no rule is edited without a receipt");
  assert.equal(v.gone.length, 0, "no pre-split rule is lost");
  // The baseline, counted rather than typed: every receipt is spent exactly once, so a receipt added with a landing
  // keeps this true and a receipt that stopped matching shows up as an unspent one.
  assert.equal(v.accepted.length, ACCEPTED_EDITS.length, `all ${ACCEPTED_EDITS.length} edit receipts are spent`);
  assert.equal(v.removed.length, ACCEPTED_REMOVALS.length, `all ${ACCEPTED_REMOVALS.length} removal receipts are spent`);
  assert.deepEqual([...v.unspent], [], "no edit receipt went unused");
  assert.deepEqual([...v.unspentRemovals], [], "no removal receipt went unused");
  // The sheets the gate measures are the sheets the page links, and the stream is not a sample.
  assert.ok(half.measured.length >= 20, `the gate measures the whole page: ${half.measured.length} sheets`);
  assert.ok(v.newEntries > 3000, `the sheets hold thousands of selector entries: ${v.newEntries}`);
});

test("an edit with no receipt fails, naming the sheet, the line and the receipt to add", () => {
  // One declaration added to a rule that HAS a receipt: the receipt's `now` no longer matches, which is exactly the
  // shape a landing that edits a rule and forgets the receipt leaves behind.
  const SEL = ".deliver-pop .dl-name";
  const canary = half.rules.now.map((r) => (r.sel === SEL ? { ...r, decls: `${r.decls}z-index:1;` } : r));
  const v = verdictWith({ newRules: canary });
  assert.equal(v.ok, false, "an unexplained edit must refuse the origin half");
  assert.equal(v.unexplained.length, 1, "exactly the one rule is unexplained");

  const where = locateRule(half.measured, v.unexplained[0].after);
  assert.ok(where, "the edited rule is found in a sheet");
  assert.match(where.file, /^public\/.+\.css$/, `the refusal names the sheet: ${where.file}`);
  assert.ok(Number.isInteger(where.line) && where.line > 0, `the refusal names the line: ${where.line}`);

  const text = failureText(v);
  assert.match(text, /css-split origin: refused/, text);
  assert.ok(text.includes(`${where.file}:${where.line}`), `the failure names ${where.file}:${where.line}\n${text}`);
  assert.ok(text.includes(SEL), `the failure names the rule\n${text}`);
  assert.match(text, /was {2}\S/, `the failure quotes the declarations it held\n${text}`);
  assert.match(text, /now {2}\S/, `the failure quotes the declarations it holds\n${text}`);
  // The fix, as the line a reader pastes into the receipt list: selector, both values, and where it goes.
  assert.match(text, /\{ sel: "\.deliver-pop \.dl-name", was: ".*", now: ".*", by: "<version>, row <id> - what the edit does" \},/, text);
  assert.match(text, /ACCEPTED_EDITS in tools\/verify-css-split\.mjs/, `the failure says where the receipt goes\n${text}`);
});

test("the three .deliver-pop edits row 1218 made without a receipt are the defect, reproduced by name", () => {
  // Row 1276 recorded these three by hand while re-pinning. Withhold those receipts and the same three rules read
  // unexplained again, at the lines they sit on - which is what "found by the next row that happens to run the gate"
  // cost, and what this suite now refuses on the landing that makes the edit.
  const withheld = ACCEPTED_EDITS.filter((a) => !String(a.by).startsWith("88d26985"));
  assert.equal(withheld.length, ACCEPTED_EDITS.length - 3, "the fixture is the three row-1218 receipts and nothing else");
  const v = verdictWith({ acceptedEdits: withheld });
  assert.equal(v.ok, false, "the origin half must refuse the three unrecorded edits");
  assert.equal(v.unexplained.length, 3, `three rules read unexplained\n${JSON.stringify(v.unexplained)}`);
  assert.deepEqual(
    v.unexplained.map((e) => String(e.after).split("|")[1]).sort(),
    [".deliver-pop .dl-age", ".deliver-pop .dl-meta", ".deliver-pop .dl-name"],
    "the three unexplained rules are the row-1218 edits",
  );
  const text = failureText(v);
  for (const e of v.unexplained) {
    const where = locateRule(half.measured, e.after);
    assert.ok(where, `the rule is found in a sheet: ${String(e.after).slice(0, 80)}`);
    assert.ok(text.includes(`${where.file}:${where.line}`), `the failure names ${where.file}:${where.line}\n${text}`);
  }
  assert.equal((text.match(/ACCEPTED_EDITS in tools\/verify-css-split\.mjs/g) || []).length, 3, "one receipt to add per rule");
});

test("a removal with no receipt reads as lost, named where the rule used to sit", () => {
  // The one-sided counterpart: a rule the sheets no longer hold and no receipt explains. It must not be reported as
  // "edited", and the fix must name the ACCEPTED_REMOVALS entry, not the edit list.
  const v = verdictWith({ acceptedRemovals: ACCEPTED_REMOVALS.slice(1) });
  assert.equal(v.ok, false, "a lost rule with no receipt must refuse the origin half");
  assert.equal(v.gone.length, 1, "exactly the one rule is lost");
  assert.equal(v.unexplained.length, 0, "a lost rule is not an edit");
  const text = failureText(v);
  assert.match(text, /css-split origin: refused - 1 rule lost/, text);
  assert.match(text, /public\/style\.css@[0-9a-f]{8}:\d+/, `the failure names the pre-split file and the line it sat on\n${text}`);
  assert.match(text, /ACCEPTED_REMOVALS in tools\/verify-css-split\.mjs/, `the failure says where the receipt goes\n${text}`);
  assert.match(text, /\{ sel: ".*", decls: ".*", by: "<version>, row <id> - why it went" \},/, text);
});
