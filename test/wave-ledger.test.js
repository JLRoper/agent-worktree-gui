// THE INITIATIVE CARD'S LEDGER: public/core/initiative-fold.js `waveLedger`, drawn by public/assistant.js and
// styled by public/initiatives.css.
//
// WHY THIS FILE EXISTS. The strip beside an initiative's title used to be one 7px dot per wave. Row 1386 turns
// it into a small ledger - one horizontal bar per wave, wave one on top, each bar split in proportion to that
// wave's own cards by state - and every one of its five rules has a wrong answer that still looks right on a
// screenshot:
//
//   1. EVERY BAR IS THE FULL 58PX, whatever its wave's size. A length proportional to the wave's card count
//      drew a ten-card wave long and a single-card wave as a stub, so the left column read as a ragged
//      staircase; the count lives INSIDE the bar, in segments that share the 58px in proportion to that wave's
//      own cards.
//   2. ROW HEIGHT IS min(8, max(1.5, 64 / waves)). A cap without a floor collapses a thirty-wave ledger into
//      lines nobody can count; a floor without a cap is how the block grew with the count.
//   3. THE ROWS ARE FLUSH, with a 1px dark line inside each row's top edge. A gap would be a second term in
//      the height and the block would creep past 64px as waves were added.
//   4. A PARKED SEGMENT IS THE FULL ROW, the same box every other channel draws. The amber already means parked,
//      so the half band row 1509 added was a second reading of one fact; the reader dropped it on 2026-12-30.
//   5. THE RUNNING SEGMENT IS OUTLINED a 1px lighter, so "live now" does not rest on hue alone.
//
// AND THE ONE THIS ROW EXISTS FOR: the block's height does not grow with the number of waves. Thirteen waves and
// thirty both draw a 64px block; three draw 24px because the row height has hit its 8px ceiling. That is asserted
// here as arithmetic and measured in the DOM by tools/verify-wave-ledger.mjs.
//
// The counts come from the snapshot the expanded card already builds (`init.waves[].members`, folded by
// lib/waves.js `waveLane` on every read), memoised on the waves array so a repaint pays once per snapshot. A
// closed card and an open one are the same cost - nothing here opens a card.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readStyleSheets } from "./style-sheets.js";

await import("../public/core/initiative-fold.js");
const fold = globalThis.wtInitiativeFold;
const { waveLedger, ledgerRow, LEDGER_WIDTH, LEDGER_MAX } = fold;

const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const style = readStyleSheets();
// The initiatives sheet on its own, for the rules this row wrote: the concatenation carries other sheets, and one
// of them has long dashes this row did not put there.
const css = readFileSync(new URL("../public/initiatives.css", import.meta.url), "utf8");
const moduleText = readFileSync(new URL("../public/core/initiative-fold.js", import.meta.url), "utf8");

// A wave in the shape the read hands the card: its own members, each in one of the queue's four states.
const wave = (id, position, states, extra = {}) => ({
  id,
  position,
  title: `wave ${id}`,
  state: extra.state || "unentered",
  members: states.map((state, at) => ({ id: at + 1, key: `${at + 1}@tree`, state, abandoned: null })),
});
const wavesOf = (counts) => counts.map((states, at) => wave(`wave-${at + 1}`, at + 1, states));

// THE THIRTEEN-WAVE INITIATIVE from the report the reader chose: nine waves with a card or two still open, wave
// ten running, eleven to thirteen not started, one parked. Its own counts, so the gate's screenshot and this
// file's numbers are the same fixture.
const LIVE = [
  ["done", "done", "done"],
  ["done", "done", "queued"],
  ["done", "done", "done", "done"],
  ["done", "done", "queued"],
  ["done", "done", "done", "queued"],
  ["done", "done", "done"],
  ["done", "done", "running"],
  ["done", "done", "done", "done"],
  ["done", "done", "done", "queued"],
  ["done", "running", "queued", "queued"],
  ["queued", "queued", "queued"],
  ["queued", "parked"],
  ["queued", "queued"],
];

// THE SYNTHETIC THIRTY-WAVE fixture: every wave carries a card or four, the fourth from the end is the running
// one and the last is the parked one, so a 2.13px row still has both channels to show.
function synth(count) {
  return Array.from({ length: count }, (_, at) => {
    if (at === count - 1) return ["queued", "queued", "parked"];
    if (at === count - 4) return ["done", "running", "queued"];
    return ["done", "done", "queued"];
  });
}

test("the row height is min(8, max(1.5, 64 / waves)) at every count the mock drew", () => {
  assert.equal(ledgerRow(3), 8, "a three-wave initiative draws 8px bars: the reader asked for taller bars while short");
  assert.equal(ledgerRow(8), 8, "eight waves still hit the 8px ceiling");
  assert.equal(Number(ledgerRow(9).toFixed(2)), 7.11);
  assert.equal(Number(ledgerRow(13).toFixed(2)), 4.92);
  assert.equal(Number(ledgerRow(22).toFixed(2)), 2.91);
  assert.equal(Number(ledgerRow(30).toFixed(2)), 2.13);
  assert.equal(ledgerRow(0), 8, "no waves is one title line box, not a division by zero");
  assert.ok(ledgerRow(200) >= 1.5, "the 1.5px floor holds however many waves there are");
});

test("the block's height never grows past 64px, and 13 and 30 waves both read 64", () => {
  const at = (n) => waveLedger({ id: "init_a", waves: wavesOf(n === 13 ? LIVE : synth(n)) });
  assert.equal(at(3).height, 24, "three 8px bars are a 24px block");
  assert.equal(at(8).height, 64);
  assert.equal(Number(at(13).height.toFixed(2)), 64);
  assert.equal(Number(at(22).height.toFixed(2)), 64);
  assert.equal(Number(at(30).height.toFixed(2)), 64);
  assert.equal(at(13).height <= LEDGER_MAX, true, "thirteen waves stay inside the block");
  assert.equal(Number(at(30).height.toFixed(2)), Number(at(13).height.toFixed(2)), "the block's height does not grow with the number of waves");
  assert.ok(at(30).height <= LEDGER_MAX && at(50).height <= LEDGER_MAX, "and it is capped, not merely equal");
  // The width is the other half of the constant: 58px at every count.
  for (const n of [3, 9, 13, 30, 50]) assert.equal(at(n).width, LEDGER_WIDTH);
});

test("every bar is the full 58px, whatever its wave's size", () => {
  // The rule this test used to assert was the opposite: a bar's length was `ledgerBarWidth(total, busiest)`,
  // proportional to that wave's card count against the busiest wave with a 60 percent floor. The reader asked
  // for one length down the column (row 1509), so the same fixture now reads 58 for all three waves - the
  // ten-card one, the single-card one and the empty one - and the count lives in the segments instead.
  const ten = wave("w1", 1, [
    "done", "done", "done", "done", "done", "done", "queued", "queued", "queued", "parked",
  ]);
  const ledger = waveLedger({
    id: "init_a",
    waves: [ten, wave("w2", 2, ["done"]), wave("w3", 3, [])],
  });
  assert.deepEqual(ledger.bars.map((b) => b.total), [10, 1, 0], "the counts themselves are unchanged");
  assert.deepEqual(
    ledger.bars.map((b) => b.width),
    [LEDGER_WIDTH, LEDGER_WIDTH, LEDGER_WIDTH],
    "a ten-card wave, a single-card wave and an empty one draw the SAME length; a proportional bar drew 58, 35 and 35",
  );
  assert.equal(ledger.width, LEDGER_WIDTH, "and the block's own width is the same constant");
  // What the bar still says: its segments are that wave's own counts, and they share the full width in
  // proportion to them - 6 of 10, 3 of 10, 1 of 10 here, and the whole bar for the single-card wave.
  assert.deepEqual(
    ledger.bars[0].segs,
    [
      { key: "done", n: 6, cls: "is-done" },
      { key: "queued", n: 3, cls: "is-queued" },
      { key: "parked", n: 1, cls: "is-parked" },
    ],
    "the ten-card wave's own split, which is what the bar's internal proportions are drawn from",
  );
  assert.equal(ledger.bars[0].segs.reduce((sum, s) => sum + s.n, 0), ledger.bars[0].total, "the segments fill the bar exactly: no leftover track, no overflow");
  assert.equal(
    ledger.bars[1].segs.reduce((sum, s) => sum + s.n, 0),
    ledger.bars[1].total,
    "and a single-card wave's one segment is its whole 58px",
  );
  assert.deepEqual(ledger.bars[1].segs, [{ key: "done", n: 1, cls: "is-done" }], "one card, one segment, the full length");
});

test("a wave's bar is split in its own cards' states, in one fixed order", () => {
  const ledger = waveLedger({ id: "init_a", waves: [wave("w1", 1, ["parked", "done", "running", "queued", "done"])] });
  const [bar] = ledger.bars;
  assert.equal(bar.width, 58);
  assert.deepEqual(bar.segs, [
    { key: "done", n: 2, cls: "is-done" },
    { key: "running", n: 1, cls: "is-running" },
    { key: "queued", n: 1, cls: "is-queued" },
    { key: "parked", n: 1, cls: "is-parked" },
  ], "done, running, not started, parked - the order the legend and the mock read in");
  // A state with no cards draws no segment: a zero-width flex item is not a segment.
  assert.deepEqual(ledger.bars[0].segs.filter((s) => s.n === 0), []);
});

test("an abandoned card is closed work, and a state the queue does not have is not started", () => {
  const ledger = waveLedger({
    id: "init_a",
    waves: [
      {
        id: "w1",
        position: 1,
        members: [
          { id: 1, state: "queued", abandoned: { reason: "superseded by #284" } },
          { id: 2, state: "done", abandoned: null },
          { id: 3, state: "something-new", abandoned: null },
        ],
      },
    ],
  });
  assert.deepEqual(ledger.bars[0].segs, [
    { key: "done", n: 2, cls: "is-done" },
    { key: "queued", n: 1, cls: "is-queued" },
  ], "a named abandonment counts as closed work, and an unknown word is drawn as not started, never invented");
});

test("no waves, or an unreadable store, draws nothing and still says why", () => {
  const none = waveLedger({ id: "init_a", waves: [] });
  assert.deepEqual(none.bars, []);
  assert.equal(none.waves, 0);
  assert.equal(none.rowH, 0);
  assert.equal(none.height, 0);
  assert.equal(none.width, 58);
  assert.equal(none.label, "no waves", "the status word is the route glyph's own, unchanged");
  const bad = waveLedger({ id: "init_a", waves: [] }, { readable: false, found: true, error: "Unexpected token }" });
  assert.equal(bad.label, "waves unreadable");
  assert.equal(bad.tone, "is-unknown");
  assert.match(bad.title, /Unexpected token/, "the tooltip still carries the read's own reason");
});

test("the status word and the tooltip are the route mark's, so the ledger is never colour alone", () => {
  const ledger = waveLedger({
    id: "init_a",
    waveCurrentId: "wave-2",
    waves: [
      { ...wave("wave-1", 1, ["done"]), state: "done" },
      { ...wave("wave-2", 2, ["running"]), state: "running", stateWhy: "#4 is running" },
      { ...wave("wave-3", 3, []), state: "unentered" },
    ],
  });
  assert.equal(ledger.label, "W2 running");
  assert.equal(ledger.tone, "is-running");
  assert.match(ledger.title, /W1 done, W2 running \(current\), W3 unentered/);
  assert.match(ledger.title, /#4 is running/);
});

test("the per-wave counts are computed once per snapshot, on the snapshot's own waves array", () => {
  const waves = wavesOf(LIVE);
  const first = waveLedger({ id: "init_a", waves });
  const second = waveLedger({ id: "init_a", waves });
  assert.equal(first.bars, second.bars, "a repaint of the same snapshot reuses the counts instead of reducing them again");
  // A new snapshot is a new array, so the cache cannot serve a stale count.
  const fresh = wavesOf(LIVE);
  const third = waveLedger({ id: "init_a", waves: fresh });
  assert.notEqual(third.bars, first.bars);
  assert.deepEqual(third.bars.map((b) => b.total), first.bars.map((b) => b.total), "and it counts the same work");
  assert.equal(third.waves, 13);
});

test("the pane draws the ledger from the module, and the block carries its own row height", () => {
  assert.match(assistant, /wtInitiativeFold\.waveLedger\(init, initDoc\?\.waveStatus \|\| null\)/);
  assert.match(assistant, /class="init-glyph" aria-hidden="true"/, "the mark is decorative: the status word says the same fact");
  assert.match(assistant, /data-ledger-waves="\$\{ledger\.bars\.length\}"/);
  assert.match(assistant, /data-ledger-row="\$\{ledger\.rowH\.toFixed\(2\)\}"/);
  assert.match(assistant, /style="--ledger-row:\$\{ledger\.rowH\.toFixed\(3\)\}px"/);
  assert.match(assistant, /<b class="init-bar" style="width:\$\{bar\.width\}px">/, "one bar per wave, its length inline");
  assert.match(assistant, /<i class="\$\{seg\.cls\}" style="flex:\$\{seg\.n\}"><\/i>/, "each segment weighted by its own count");
});

test("the stylesheet draws the five rules: 58px, the row variable, flush rows, full-height parked, outlined running", () => {
  // The exact selector the mark lives on: #as-initiatives .init-card .init-head .init-head-btn > .init-glyph.
  assert.match(css, /--init-dot-slot: 58px/, "the slot is the ledger's 58px width, at every wave count");
  assert.match(css, /--init-title-gutter: 76px/, "and the title's reading edge pays it, 10px in plus 58px plus 8px");
  assert.match(css, /#as-initiatives \.init-glyph \{[^}]*flex-direction: column;[^}]*gap: 0;/);
  assert.match(css, /#as-initiatives \.init-glyph \.init-bar \{[^}]*height: var\(--ledger-row, 2px\);/);
  assert.match(css, /#as-initiatives \.init-glyph \.init-bar \{[^}]*box-shadow: inset 0 1px 0 var\(--tab-ground\);/,
    "the separator is a 1px line inside the row's top edge, not a gap that would add height");
  assert.match(css, /#as-initiatives \.init-glyph \.init-bar i\.is-parked \{[^}]*height: 100%;/,
    "parked is the full row: the amber alone says parked, and no second band writes the same fact twice");
  assert.match(css, /#as-initiatives \.init-glyph \.init-bar i\.is-running \{[^}]*box-shadow: inset 0 0 0 1px/,
    "running carries a 1px lighter outline");
  assert.doesNotMatch(css, /\.init-glyph i \{[^}]*border-radius: 50%/, "the dots the ledger replaced are gone");
});

test("no em dash and no en dash anywhere in the files this row touched", () => {
  // public/assistant.js carries 294 of them from before this row, so the check is scoped to the block this row
  // wrote: the mark's own comment and its two lines of markup, from the route call to the status pill.
  const drawn = assistant.slice(
    assistant.indexOf("// THE ROUTE MARK AND THE STATUS WORD"),
    assistant.indexOf("const statusHtml ="),
  );
  assert.ok(drawn.length > 500, "the block this row wrote was found");
  const files = [
    ["public/core/initiative-fold.js", moduleText],
    ["public/assistant.js (the ledger block)", drawn],
    ["public/initiatives.css", css],
    ["test/wave-ledger.test.js", readFileSync(new URL("./wave-ledger.test.js", import.meta.url), "utf8")],
  ];
  for (const [name, text] of files) {
    assert.equal(text.includes("\u2014"), false, `${name} carries no U+2014`);
    assert.equal(text.includes("\u2013"), false, `${name} carries no U+2013`);
  }
});
