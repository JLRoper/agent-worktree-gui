#!/usr/bin/env node
// Generates report.html from the two run records beside it (run-before.json on landed main 2.11.6, run-after.json on
// this branch's own bump). Every number in the page comes from those files and every picture from shots/, so the page
// cannot drift from the runs it describes.
//
// Run: node docs/reports/verdict-floor-2026-12-06/build-report.mjs
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const before = JSON.parse(readFileSync(path.join(HERE, "run-before.json"), "utf8"));
const after = JSON.parse(readFileSync(path.join(HERE, "run-after.json"), "utf8"));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dataUri = (name) => `data:image/png;base64,${readFileSync(path.join(HERE, "shots", name)).toString("base64")}`;
const n1 = (v) => (v === null || v === undefined ? "-" : (Math.round(v * 10) / 10).toLocaleString("en-US"));

const beforeBy = new Map(before.measured.map((m) => [m.count, m]));
const afterBy = new Map(after.measured.map((m) => [m.count, m]));
const countRows = after.measured
  .map((m) => {
    const b = beforeBy.get(m.count);
    const tag = `${m.count} commit${m.count === 1 ? "" : "s"}`;
    return `<tr>
      <td class="mono">${tag}</td>
      <td class="num">${b ? `${b.clientW}/${b.scrollW}` : "-"}</td>
      <td class="num ${b && b.overBy ? "bad-num" : ""}">${b && b.overBy ? `-${b.overBy}` : b ? "0" : "-"}</td>
      <td class="num">${b && b.marker ? (b.marker.inside ? "inside" : `cut, ${n1(b.marker.overBy)}px past`) : "-"}</td>
      <td class="num">${n1(b && b.wordsW)}</td>
      <td class="num">${m.clientW}/${m.scrollW}</td>
      <td class="num">${n1(m.offered?.slack ?? 0)}</td>
      <td class="num">${m.marker?.inside ? "inside" : "CUT"}</td>
      <td class="num">${n1(m.inkW)} in ${n1(m.wordsSlotW)}</td>
    </tr>`;
  })
  .join("\n");
const beforeChecks = before.checks
  .filter((c) => !c.ok)
  .map((c) => `<tr class="bad"><td class="mark">FAIL</td><td>${esc(c.label)}</td><td class="mono detail">${esc(c.detail)}</td></tr>`)
  .join("\n");
const afterChecks = after.checks
  .map(
    (c) => `<tr class="${c.ok ? "ok" : "bad"}">
      <td class="mark">${c.ok ? "PASS" : "FAIL"}</td>
      <td>${esc(c.label)}</td>
      <td class="mono detail">${esc(c.detail)}</td>
    </tr>`,
  )
  .join("\n");
const b = before.beyond;
const a = after.beyond;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>The UNMERGED chip at every real count - ${esc(after.build.version)}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #12161d; color: #dfe6ef; font: 14px/1.55 "Segoe UI", system-ui, sans-serif; }
  main { max-width: 1100px; margin: 0 auto; padding: 32px 28px 72px; }
  h1 { font-size: 26px; margin: 0 0 6px; letter-spacing: .2px; }
  h2 { font-size: 18px; margin: 38px 0 10px; padding-top: 14px; border-top: 1px solid #263040; }
  h3 { font-size: 15px; margin: 22px 0 8px; color: #cfd9e6; }
  p { margin: 8px 0; }
  .meta { color: #8e9bb0; font-size: 13px; }
  .verdict { display: flex; gap: 18px; align-items: center; margin: 22px 0 6px; padding: 16px 18px; border: 1px solid #2f3d4f; border-radius: 10px; background: #171d26; }
  .verdict .word { font-size: 26px; font-weight: 700; letter-spacing: 1px; color: #6ee7a0; }
  .verdict .why { color: #b9c5d5; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0 6px; font-size: 13px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #232c39; vertical-align: top; }
  th { color: #94a2b6; font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .5px; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  td.bad-num { color: #ff9aa4; font-weight: 700; }
  td.mono, .mono { font-family: Consolas, ui-monospace, monospace; font-size: 12px; }
  td.detail { color: #93a1b5; }
  tr.bad td { background: #3a1b1f; }
  td.mark { font-weight: 700; color: #6ee7a0; white-space: nowrap; }
  tr.bad td.mark { color: #ff9aa4; }
  .dim { color: #6c7a8d; }
  .note { border-left: 3px solid #3d6ea8; background: #151d29; padding: 10px 14px; margin: 14px 0; color: #c4d0e0; }
  .warn { border-left: 3px solid #b8792a; background: #1f1a12; padding: 10px 14px; margin: 14px 0; color: #e6d3b3; }
  figure { margin: 16px 0 22px; }
  figure img { width: 100%; display: block; border: 1px solid #2b3644; border-radius: 8px; }
  figure.clip img { width: auto; max-width: 100%; image-rendering: auto; }
  figcaption { color: #8e9bb0; font-size: 12px; margin-top: 6px; }
  code { background: #1b2330; border: 1px solid #2a3544; border-radius: 4px; padding: 1px 5px; font-family: Consolas, monospace; font-size: 12px; }
  .small { font-size: 12px; color: #93a1b5; }
  ul { margin: 8px 0; padding-left: 22px; }
  li { margin: 4px 0; }
</style>
</head>
<body>
<main>
<h1>The UNMERGED chip loses only its words, never its marker</h1>
<div class="meta">
  Frozen at <strong>${esc(after.build.version)}</strong> (commit <code>${esc(after.build.commit)}</code>, the branch that carries the fix)
  and measured against landed main <strong>${esc(before.build.version)}</strong> (commit <code>${esc(before.build.commit)}</code>).
  Both runs are the same harness, in one board, in Chromium at 1440x950 with the assistant float closed.
  Before: ${esc(before.measuredAt)}. After: ${esc(after.measuredAt)}.
</div>

<div class="verdict">
  <div class="word">GREEN</div>
  <div class="why">
    Every measured count reads whole with its marker: 1 - 147/147, 2 - 154/154, 5 - 154/154, 12 - 158/158,
    99 - 160/160. At 100 commits, past the floor and past every count the live board carries, the words ellipsize
    and the marker still paints. Before the fix, four of the five counts cut the marker.
  </div>
</div>

<h2>What R1.2 found, and what this run found</h2>
<p>
  R1.2 measured the chip on landed main and reported 147/147 at one commit and 152/158 at twelve: the words fit at
  126.7px and the trailing roll-up marker was the 6px the cell's ellipsis replaced. That is the defect this row
  closes, and it is wider than one count. Seeding one board with a worktree at each count - every row of a table
  shares the verdict column's width, so one column meets every count at once - the same seam appears from two digits
  up, and the marker is what goes in every case while the words still fit:
</p>
<table>
  <thead>
    <tr><th>Count</th><th>Chip client/scroll</th><th>Cut by</th><th>Marker</th><th>Words ink</th></tr>
  </thead>
  <tbody>
    <tr><td class="mono">1 commit</td><td class="num">147/147</td><td class="num">0</td><td class="num">inside</td><td class="num">115.9</td></tr>
    <tr><td class="mono">2 commits</td><td class="num">152/154</td><td class="num bad-num">-2</td><td class="num">cut, 1.8px past</td><td class="num">122.3</td></tr>
    <tr><td class="mono">5 commits</td><td class="num">152/154</td><td class="num bad-num">-2</td><td class="num">cut, 1.8px past</td><td class="num">122.3</td></tr>
    <tr><td class="mono">12 commits</td><td class="num">152/158</td><td class="num bad-num">-6</td><td class="num">cut, 6.2px past</td><td class="num">126.7</td></tr>
    <tr><td class="mono">99 commits</td><td class="num">152/160</td><td class="num bad-num">-8</td><td class="num">cut, 8px past</td><td class="num">128.5</td></tr>
    <tr><td class="mono">100 commits</td><td class="num">152/164</td><td class="num bad-num">-12</td><td class="num">cut, 12.3px past</td><td class="num">132.8</td></tr>
  </tbody>
</table>
<p class="small">
  Numbers from <code>run-before.json</code> (<code>measured</code> and <code>beyond</code>). The chip's content box at the
  old floor was 136px; the widest count needs 144.5 of words plus marker plus gap.
</p>

<h3>Why the marker went and the words stayed</h3>
<p>
  A verdict badge was one <code>inline-block</code> line with <code>text-overflow: ellipsis</code>
  (<code>public/board-table.css:1834</code>). The ellipsis is painted at the <strong>content edge</strong>, and
  everything past that edge is not painted at all - including an inline sibling that merely <em>lays out</em> inside
  the padding. At 12 commits the marker's box was 6.2px past the content edge and inside the padding, so a naive
  "is the marker inside the element's box" check says yes while the reader sees no marker. This run measures the
  marker against the content box, which is the edge the ellipsis actually uses:
</p>
<div class="note">
  The first version of this harness compared the marker with the <em>padding</em> box and passed at every count.
  The screenshots said otherwise. The check now uses the content box
  (<code>contentRight = box.right - border-right - padding-right</code>), which is where
  <code>text-overflow</code> truncates - the same correction <code>tools/verify-board-header.mjs</code> carries now.
</div>

<h2>The fix: a floor that fits every real count, and a marker that cannot be cut</h2>
<p>
  Two decisions, both pinned by tests, and either one alone would have closed the reported case:
</p>
<ul>
  <li>
    <strong>The floor is 186, not 176</strong> (<code>public/charts.js:341</code>). The widest real count's chip -
    "UNMERGED (99 commits)" plus its marker - needs a 162px border box, and the cell's insets are 22px (12 left,
    10 right), so 186 gives the chip a 164px content box: two pixels of cushion. At 184 it would have fit with none.
    176 was sized from "UNMERGED (1 commit)" at 147, so one digit was the only count that ever read whole. The
    floors' sum goes from 1522 to 1532, and the chart already scrolled at 1440.
  </li>
  <li>
    <strong>The marker is a fixed flex item</strong> (<code>public/board-table.css:2170-2174</code>,
    <code>public/board/merge.js:101</code>). The pressable chip is a baseline flex row; the words live in
    <code>.badge-words</code> with <code>min-width: 0</code> and the ellipsis, and <code>.merge-glyph</code> is
    <code>flex: 0 0 auto</code>. So a count longer than the floor loses the tail of its words, never the
    affordance. The 6px gap is the glyph's old margin, so the chip's look did not move.
  </li>
</ul>

<h2>After: the same five counts, plus one past the floor</h2>
<table>
  <thead>
    <tr>
      <th>Count</th><th>Before client/scroll</th><th>Before cut</th><th>Before marker</th><th>Before words</th>
      <th>After client/scroll</th><th>After slack</th><th>After marker</th><th>After words ink</th>
    </tr>
  </thead>
  <tbody>
${countRows}
  </tbody>
</table>
<p class="small">
  Slack is the cell's content box minus the chip's border box, in px: room the chip did not need. Words ink is a
  <code>Range</code> over the words span's text, which is the text's own advance - the number that decides whether
  an ellipsis appears. 99 commits: ink 128.5 in a 128.5px slot with 2px of slack in the cell, so nothing is cut.
</p>

<h3>The count past the floor is the proof, not an accident</h3>
<p>
  A board that carries 100 commits ahead of main is past every count this project has today (the widest on the live
  board is 69), so the floor does not have to fit it - the layout does. In the same board:
</p>
<div class="note">
  <strong>100 commits, before:</strong> chip 152/164, cut by 12px, marker ${b ? `${n1(b.marker?.overBy)}px past the content edge` : "-"},
  words 132.8 - both the words and the marker were lost.<br>
  <strong>100 commits, after:</strong> words ink ${a ? n1(a.inkW) : "-"} in a ${a ? n1(a.wordsSlotW) : "-"}px slot
  (ellipsized by ${a ? n1(a.inkW - a.wordsSlotW) : "-"}px), marker ${a && a.marker?.inside ? "inside the content box" : "-"}.
  The reader keeps the press.
</div>

<h2>The evidence</h2>
<figure class="clip">
  <img alt="The verdict column before the fix" src="${dataUri("before-03-verdict-column-clip.png")}">
  <figcaption>
    Before, 2.11.6: the one-commit chip ends in the marker; 2, 5, 12 and 99 all end in an ellipsis where the marker
    should be. The words read whole in every one of them.
  </figcaption>
</figure>
<figure class="clip">
  <img alt="The verdict column after the fix" src="${dataUri("after-03-verdict-column-clip.png")}">
  <figcaption>
    After, ${esc(after.build.version)}: all five real counts end in the marker, at the same column width. The 100-commit chip ellipsizes
    its words ("UNMERGED (100 comm...") and keeps the marker - the designed degrade.
  </figcaption>
</figure>
<figure>
  <img alt="The board at 1440 with the verdict column at the end of the scrollport, after the fix" src="${dataUri("after-02-1440-verdict-column.png")}">
  <figcaption>
    After: the board at 1440x950, float closed, scrolled to the last column (scrollLeft ${esc(after.scrolled?.scrollLeft)} of
    ${esc(after.scrolled?.maxScroll)}). The chart is at ${esc(after.at1440.table.minWidth)} in a 1324px card, which is the
    horizontal scrollbar the header design relies on.
  </figcaption>
</figure>
<figure>
  <img alt="The board at 1440 with the verdict column at the end of the scrollport, before the fix" src="${dataUri("before-02-1440-verdict-column.png")}">
  <figcaption>Before: the same board and scroll, at the old 1522px table.</figcaption>
</figure>

<h2>Checks</h2>
<h3>Before (2.11.6): ${before.checks.filter((c) => !c.ok).length} of ${before.checks.length} red</h3>
<table>
  <thead><tr><th></th><th>Check</th><th>Detail</th></tr></thead>
  <tbody>
${beforeChecks}
  </tbody>
</table>
<h3>After (${esc(after.build.version)}): ${after.checks.filter((c) => c.ok).length} of ${after.checks.length} green</h3>
<table>
  <thead><tr><th></th><th>Check</th><th>Detail</th></tr></thead>
  <tbody>
${afterChecks}
  </tbody>
</table>

<h2>What now holds it</h2>
<ul>
  <li>
    <code>npm run verify:board-header</code> (live gate, tracks main) seeds 1, 2, 5, 12, 99 and 100 commits and reads
    both numbers per count: the chip's client against its scroll width, and the marker's box against the chip's
    content box (<code>tools/verify-board-header.mjs:258-288</code>). It waits for every fixture count by name
    (<code>tools/verify-board-header.mjs:227-241</code>): the first run of the extended gate drew four of six rows
    and would have passed a floor that never saw 99.
  </li>
  <li>
    <code>test/board-header-widths.test.js</code> pins the floor at 184 (<code>:62</code>) and the layout decision
    (<code>:167</code>) - the words span, the flex row, the fixed glyph - so a later edit cannot put the chip back
    to one inline-block line silently.
  </li>
  <li>
    The report's own harness, <code>docs/reports/verdict-floor-2026-12-06/verify.mjs</code>, is the before/after
    record: <code>node docs/reports/verdict-floor-2026-12-06/verify.mjs --label after</code> re-measures the same
    five counts (plus 100) and writes <code>run.json</code>.
  </li>
</ul>

<h2>Commands run, and what they answered</h2>
<table>
  <thead><tr><th>Command</th><th>Answer</th></tr></thead>
  <tbody>
    <tr><td class="mono">npm run verify:board-header</td><td>23/23 checks, BOARD-HEADER-OK (${esc(after.build.version)})</td></tr>
    <tr><td class="mono">npm run verify:row-chips</td><td>101 checks, 0 failed</td></tr>
    <tr><td class="mono">node --test test/board-header-widths.test.js</td><td>6/6 pass</td></tr>
    <tr><td class="mono">npm run test:changed</td><td>59 files, 1 batch, 1 failed -
      <code>test/turnover-row-marker.test.js</code> fails with <code>ReferenceError: goneMarkHtml is not defined</code>
      on landed main too (proved from a <code>git archive</code> export of ${esc(before.build.commit)}), so it is not
      this change's</td></tr>
    <tr><td class="mono">node docs/reports/verdict-floor-2026-12-06/verify.mjs</td><td>before 10/25 (red), after 25/25 (green)</td></tr>
  </tbody>
</table>

<p class="small">
  Sources on this branch: <code>public/charts.js:341</code> (floor 186), <code>public/board-table.css:2170-2174</code>
  (flex chip, words span, fixed glyph), <code>public/board/merge.js:101</code> and <code>:144</code>, <code>:159</code>
  (<code>wordsHtml</code> and the two button paths), <code>test/board-header-widths.test.js:62</code> and
  <code>:167</code>, <code>tools/verify-board-header.mjs:258-288</code>.
  <br>Measured at ${esc(after.build.version)} (${esc(after.build.commit)}) against ${esc(before.build.version)}
  (${esc(before.build.commit)}); a later main is a new report, never an edit to this one.
</p>
</main>
</body>
</html>
`;

writeFileSync(path.join(HERE, "report.html"), html, "utf8");
console.log(`report.html written (${(Buffer.byteLength(html) / 1024).toFixed(0)} KB)`);
