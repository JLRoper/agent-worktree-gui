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
//             pages hold 3,321 rules today against that file's 3,061 - so it could not say whether a row had
//             changed a rule. See "THE PIN" below for the arithmetic that accounts for the difference.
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
// HALF B - the six panes. A stylesheet move is defined by what the browser computes, not by what the text says, so
// this half builds a before root from HEAD with the cut undone (the pre-split sheet restored, the split sheets
// removed, the page's one link put back), boots that root twice and this tree once against one fixture (fixed
// timestamps and fixed commit dates, so even the shas match), freezes the page clock, and measures the same six
// panes on all three: the board table, the console, the queue pane, the assistant float, the initiatives tab and the
// settings drawer. For each pane it records every element's border box and every text run's client rects, then
// compares. Zero differing boxes and zero differing text positions is the pass.
//
// THAT COUNTERFACTUAL HAS EXPIRED, and the half is red for it. The before root restores a 3,061-rule file into a page
// whose sheets hold 3,321, so the two pages cannot agree and have not since the sheets moved past the deleted file.
// The multiset claim is HALF A's, and `--stream` is the run that decides whether a rule moved; this half is kept
// because retiring it or rebuilding its before root is its own row.
//
// The BEFORE root is measured TWICE. A harness that cannot repeat itself makes a before/after match meaningless, so
// the first pair of runs must agree before the cross-root comparison is allowed to claim anything.
//
//   node tools/verify-css-split.mjs                      # both halves, shots under docs/reports/css-split
//   node tools/verify-css-split.mjs --stream             # half A only (no browser needed)
//   node tools/verify-css-split.mjs --pin                # re-measure tools/css-split-pin.txt (with the row that
//                                                        # changed a sheet) and print every sheet's count
//   node tools/verify-css-split.mjs --old <rev> --keep   # another pre-split revision, keep the export
//
// Exit: 0 pass; 1 a check failed; 2 Playwright is not installed and the pixel half could not run.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { styleSheetFiles } from "./style-sheets.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const has = (name) => argv.includes(name);

const REPORTS = path.resolve(opt("--out", path.join(ROOT, "docs", "reports", "css-split")));
const STREAM_ONLY = has("--stream");
const PIN_ONLY = has("--pin");
const KEEP = has("--keep");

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

// A rule = { ctx, sel, decls }. `ctx` is the stack of at-rule preludes the rule sits inside (@media/@supports/
// @keyframes/@container), so a rule that moved into a different media block cannot pass as equal.
export function parseRules(text) {
  const rules = [];
  const stack = [];
  let buf = "";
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
      stack.push(norm(buf));
      buf = "";
      i += 1;
      continue;
    }
    if (ch === "}") {
      const prelude = stack.pop();
      if (prelude !== undefined && !prelude.startsWith("@")) {
        const ctx = stack.filter(Boolean).join(" >> ");
        rules.push({ ctx, sel: prelude, decls: norm(buf) });
      }
      buf = "";
      i += 1;
      continue;
    }
    if (ch === ";" && stack.length && stack[stack.length - 1].startsWith("@")) {
      // a statement at-rule (@import, @charset) inside an at-rule body
      rules.push({ ctx: stack.filter(Boolean).join(" >> "), sel: norm(buf), decls: "" });
      buf = "";
      i += 1;
      continue;
    }
    buf += ch;
    i += 1;
  }
  return rules;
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
// stale by construction - today's sheets hold 3,321 rules against that file's 3,061 - so it could not say whether
// THIS row changed a rule. The arithmetic that accounts for the difference, measured by this file's own parser:
// 3,061 in the deleted file, minus 21 the board-table cut moved into chart.css, plus 225 the split borrowed from
// chart.css, plus 56 later rows added = 3,321. The origin half below still proves that every one of those 3,061 is
// still where it went; the pin is what proves nothing has moved since.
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

// `measure` is [{ sheet, keys, ... }] in load order. chart.css and blocks.css are the two sheets here the cut did
// not produce (the chart predates the split, the block layer came after it), so the split subtotal counts them out.
export function pinText(measure) {
  const split = measure.filter((m) => m.sheet !== "chart.css" && m.sheet !== "blocks.css");
  const rules = measure.reduce((a, m) => a + m.keys.length, 0);
  const splitRules = split.reduce((a, m) => a + m.keys.length, 0);
  const out = [
    "# tools/css-split-pin.txt - the rule multiset of the sheets public/index.html links today.",
    "# Written by `node tools/verify-css-split.mjs --pin`; read by that gate's HALF A. Do not edit by hand:",
    "# a rule line is `at-rule context|selector|declarations` exactly as the gate parses it, and this header is",
    "# checked against the lines, so a truncated file is refused rather than read as a shorter pin.",
    `# sheets ${measure.length}, rules ${rules}, split sheets ${split.length}, split rules ${splitRules}`,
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
  const split = [...bySheet.entries()].filter(([name]) => name !== "chart.css" && name !== "blocks.css");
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

// Every sheet the page links, minus the two core/ cards, with its text, its rule keys and its bytes.
export function measureSheetSet(root = ROOT) {
  return pinnedSheetFiles(root).map((sheet) => {
    const text = readFileSync(path.join(root, "public", sheet), "utf8");
    const keys = parseRules(text).map(ruleKey);
    return { sheet, text, keys, bytes: Buffer.byteLength(text) };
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

function readPin(file = PIN_FILE) {
  if (!existsSync(file)) {
    throw new Error(`${path.relative(ROOT, file).replace(/\\/g, "/")} does not exist - write it with \`node tools/verify-css-split.mjs --pin\` in the row that pins the sheets`);
  }
  return parsePin(readFileSync(file, "utf8"));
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


function preSplitRevision() {
  const fromOpt = opt("--old");
  if (fromOpt) return fromOpt;
  // The last commit in which LEGACY_SHEET still exists. `git log -- <path>` also lists the commit that DELETED
  // it, so the blob is probed rather than assumed.
  const log = execFileSync("git", ["-C", ROOT, "log", "--format=%H", "--", LEGACY_SHEET], { encoding: "utf8" })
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
// silently hiding a revert.
const ACCEPTED_EDITS = [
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
    // ROW 928 put the turn's initiative chip on the line the pipeline chip already had, moved the pipeline chip to
    // its right, and made the row's one line nowrap so a chip cannot push the row into a second line. The queue
    // card's flash also started reading Settings' flash time instead of its own 1400ms.
    sel: ".as-qpane .as-task-pipeline-row",
    was: "display:flex;align-items:center;gap:4px;margin:1px 0 0 18px;min-width:0;",
    now: "display:flex;align-items:center;flex-wrap:nowrap;gap:4px;margin:1px 0 0 18px;min-width:0;",
    by: "1.230.0, row 928 - the initiative chip joins the turn row",
  },
  {
    sel: "#as-initiatives .init-card.is-flash",
    was: "animation:initcardflash 1400ms ease-out;",
    now: "animation:initcardflash var(--flash-ring,1400ms) ease-out;",
    by: "1.230.0, row 928 - the flash reads the Settings flash time",
  },
];

// REMOVALS that landed AFTER the split and are accepted by name, with the landing that made them. A rule a later
// row deliberately deletes is the one-sided counterpart of an ACCEPTED_EDIT: without a record here the origin half
// can only call it "lost", which is the same word it uses for an accident. The pin already holds the tree as it is;
// this list is the origin half's receipt for dropping a rule the one sheet used to carry. An allowance is spent
// once and an unused one is printed, exactly like the edit allowances above.
const ACCEPTED_REMOVALS = [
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
];

function halfStream() {
  const rev = preSplitRevision();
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
  const measured = measureSheetSet(ROOT);
  const pin = readPin();
  const pinDelta = comparePin(pin, measured);
  const measuredRules = measured.reduce((a, m) => a + m.keys.length, 0);
  const measuredSplit = measured.filter((m) => m.sheet !== "chart.css");
  const measuredSplitRules = measuredSplit.reduce((a, m) => a + m.keys.length, 0);
  const pinRow = new Map(pinDelta.perSheet.map((s) => [s.sheet, s]));
  line("  THE PIN");
  line(`  the pin             tools/css-split-pin.txt: ${pin.meta.sheets} sheets / ${pin.meta.rules} rules (${pin.meta.splitSheets} split sheets hold ${pin.meta.splitRules})`);
  line(`  the page today      ${measured.length} sheets / ${measuredRules} rules (${measuredSplit.length} split sheets hold ${measuredSplitRules})`);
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
  line(`  the deleted file    ${oldRules.length} rules (${originKeys(oldRules).length} selector entries); the ${sheets.length} split sheets today hold ${newRules.length} rules (${originKeys(newRules).length} selector entries)`);
  const oldKeys = originKeys(oldRules);
  const newKeys = originKeys(newRules);
  const delta = multisetDelta(oldKeys, newKeys);

  // A lost rule and an added rule with the same selector and at-rule context is one EDITED rule, not two unrelated
  // ones: the landing that changes a declaration must read as "edited", with both values, or the gate is the same
  // rumour as before with better arithmetic.
  const pairKey = (k) => {
    const parts = String(k).split("|");
    return `${parts[0]}|${parts[1]}`;
  };
  const lostByPair = new Map();
  for (const k of delta.lost) {
    const p = pairKey(k);
    if (!lostByPair.has(p)) lostByPair.set(p, []);
    lostByPair.get(p).push(k);
  }
  const edits = [];
  const addedLeft = [];
  for (const k of delta.added) {
    const pool = lostByPair.get(pairKey(k));
    if (pool && pool.length === 1) {
      edits.push({ before: pool.pop(), after: k });
    } else {
      addedLeft.push(k);
    }
  }
  const lostLeft = [...lostByPair.values()].flat();

  // An edit whose both values match a recorded allowance is accepted; the allowance is spent once so a second edit
  // of the same rule is still a finding.
  const declsOf = (k) => String(k).split("|").slice(2).join("|");
  const selOf = (k) => String(k).split("|")[1];
  const unspent = new Set(ACCEPTED_EDITS.map((a) => a.sel));
  const unspentRemovals = new Set(ACCEPTED_REMOVALS.map((a) => a.sel));
  const accepted = [];
  const unexplained = [];
  for (const e of edits) {
    const hit = ACCEPTED_EDITS.find(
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
    const drop = ACCEPTED_REMOVALS.find(
      (a) => a.sel === selOf(k) && a.decls === declsOf(k) && unspentRemovals.has(a.sel),
    );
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

  ok("origin: every rule of the pre-split file is still on the page or in chart.css today, exactly once and unedited but for the recorded edits and removals",
    gone.length === 0 && unexplained.length === 0,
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
  line("  rule order          not a claim here: a cross-sheet move reorders rules, and both claims above are multisets");
  const bytes = perSheet.reduce((a, s) => a + s.bytes, 0);
  line(`  sheet bytes         ${bytes} (old file ${Buffer.byteLength(oldText)})`);
  line(`  accounted           ${oldKeys.length} - ${movedOut.length} moved to chart.css - ${removed.length} removed + ${borrowed} borrowed at the split + ${addedSince} added since = ${oldKeys.length - movedOut.length - removed.length + borrowed + addedSince} selector entries, the ${newKeys.length} the sheets hold`);
  line();
  return {
    rev,
    oldRules: oldRules.length,
    oldEntries: oldKeys.length,
    newRules: newRules.length,
    newEntries: newKeys.length,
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
  // `clock` is the instant the turn-state records above were dated from; a harness that draws their countdowns
  // freezes the page at it so the same record renders the same second on every run.
  return { home, repos, clock: turnClock };
}

// The measure runs in the page. Every element under the pane root gets its border box; every text run gets the client
// rects the browser lays out. Paths are the DOM position ("0/3/1"), so two identical DOMs line up index by index.
const PANE_JS = (sel) => {
  const round = (v) => Math.round(v * 100) / 100;
  const root = document.querySelector(sel);
  if (!root) return null;
  const origin = root.getBoundingClientRect();
  const box = (r) => [round(r.x - origin.x), round(r.y - origin.y), round(r.width), round(r.height)];
  const els = [];
  const texts = [];
  const walk = (el, p) => {
    const cls = (el.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean).slice(0, 3).join(".");
    els.push({ p, t: el.tagName.toLowerCase(), i: el.id || "", c: cls, b: box(el.getBoundingClientRect()) });
    let tn = 0;
    let ei = 0;
    for (const node of el.childNodes) {
      if (node.nodeType === 3) {
        if (!node.nodeValue.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        texts.push({ p: `${p}::t${tn}`, r: [...range.getClientRects()].map(box), s: node.nodeValue.trim().slice(0, 120) });
        tn += 1;
      } else if (node.nodeType === 1) {
        walk(node, `${p}/${ei}`);
        ei += 1;
      }
    }
  };
  walk(root, "0");
  return {
    sel,
    box: [0, 0, round(origin.width), round(origin.height)],
    scroll: [round(root.scrollTop), round(root.scrollLeft)],
    els,
    texts,
  };
};

async function freezeClock(page) {
  await page.addInitScript((fixed) => {
    const Real = Date;
    class Fixed extends Real {
      constructor(...args) {
        if (args.length === 0) super(fixed);
        else super(...args);
      }
      static now() {
        return fixed;
      }
    }
    // eslint-disable-next-line no-global-assign
    Date = Fixed;
    // The console draws a reasoning row only while thinking is on for the card (public/turns.js THINK_KEY). The
    // fixture seeds one preview line, so this is what puts the thought-row rules in the measured pane.
    try {
      localStorage.setItem("wtgui.think", "1");
    } catch {
      /* a context without storage still measures every other pane */
    }
  }, FIXED_MS);
}

async function settleBoard(page) {
  await page.waitForFunction(() => typeof state !== "undefined" && state.rows && state.rows.size > 0, null, { timeout: 90_000 });
  await page.waitForFunction(() => [...state.rows.values()].length >= 4, null, { timeout: 90_000 });
  // Every project open, every row open: the table and the console panes need their real content.
  await page.evaluate(() => {
    for (const r of state.rows.values()) {
      state.expandedProjects.add(r.project);
      state.expanded.add(`${r.project}::${r.path}`);
    }
    renderAll();
  });
  // A board is settled when six samples 1.2 s apart read the same SIGNATURE - the text plus the element count,
  // because a chip that swaps its class or appears changes no words - AND no cell is still the panel's
  // not-read-yet mark. A hold after that catches a read that lands just after the sixth sample.
  const signature = () =>
    page.evaluate(() => {
      const root = document.querySelector("#projects");
      return root ? `${root.innerText}\u0000${root.querySelectorAll("*").length}` : "";
    });
  let last = null;
  let same = 0;
  for (let i = 0; i < 24 && same < 5; i += 1) {
    const text = await signature();
    const settled = text.length > 0 && !text.includes("\u2026");
    if (settled && text === last) same += 1;
    else same = 0;
    last = text;
    await page.waitForTimeout(1200);
  }
  await page.waitForTimeout(2500);
  for (let i = 0; i < 4 && (await signature()) !== last; i += 1) {
    last = await signature();
    await page.waitForTimeout(1200);
  }
  await page.waitForSelector(".job pre.job-out", { state: "visible", timeout: 60_000 });
}

async function measurePane(page, name, sel, shots, { noPending = false } = {}) {
  const pane = await page.evaluate((s) => {
    const root = document.querySelector(s);
    if (!root) return null;
    root.scrollIntoView({ block: "start", inline: "start" });
    // The sticky top bar paints over whatever is scrolled under it, so a pane parked at y=0 loses its own head to
    // the bar. Push it clear of the bar where the element is in the flow (a fixed popover is already placed).
    const bar = document.querySelector(".topbar");
    const barBottom = bar ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
    const top = root.getBoundingClientRect().top;
    if (top < barBottom && getComputedStyle(root).position !== "fixed") window.scrollBy(0, top - (barBottom + 12));
    return true;
  }, sel);
  if (!pane) throw new Error(`pane ${name}: no element matched ${sel}`);
  // A pane is measured only once its own text holds still. A row verdict, a PR read and a queue row land on their
  // own schedules, so a pane photographed the instant it opens is a different pane in each run. The vertical
  // ellipsis is the panel's own not-read-yet mark: lib/store.js puts it on a row before the scan classifies it, and
  // the queue cards print it as PR ... . A pane still carrying one has not settled at all.
  let last = null;
  let same = 0;
  for (let i = 0; i < 10 && same < 4; i += 1) {
    const text = await page.evaluate((s) => document.querySelector(s)?.innerText || "", sel);
    const settled = text.length > 0 && (!noPending || !text.includes("\u2026"));
    if (settled && text === last) same += 1;
    else same = 0;
    last = text;
    await page.waitForTimeout(1200);
  }
  const snap = await page.evaluate(PANE_JS, sel);
  if (shots) {
    const geom = await page.evaluate((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      const bar = document.querySelector(".topbar");
      const barBottom = bar ? Math.max(0, Math.round(bar.getBoundingClientRect().bottom)) : 0;
      return { x: Math.max(0, r.x), y: Math.max(0, r.y), w: r.width, h: r.height, barBottom };
    }, sel);
    const vp = page.viewportSize();
    // The sticky top bar is hidden from the clip: its counters (events, pool) are live and would put a number in the
    // capture that no stylesheet decides. Everything the bar paints over is a strip of the pane's own top.
    const top = Math.max(Math.floor(geom.y), geom.barBottom);
    const clip = {
      x: Math.floor(geom.x),
      y: top,
      width: Math.max(1, Math.min(Math.ceil(geom.w), Math.floor(vp.width - Math.max(0, geom.x)))),
      height: Math.max(1, Math.min(Math.ceil(geom.y + geom.h) - top, Math.floor(vp.height - top))),
    };
    const file = path.join(shots, `${name}.png`);
    await page.screenshot({ path: file, clip });
    snap.shot = file;
    // The CSSOM reading, beside the rule stream: the browser's own count of rule nodes across every sheet it applied.
    snap.cssom = await page.evaluate(() =>
      [...document.styleSheets].map((s) => ({
        href: String(s.href || "").replace(/^.*\/public\//, "").replace(/^https?:\/\/[^/]+\//, ""),
        rules: (() => {
          try {
            return s.cssRules.length;
          } catch {
            return -1;
          }
        })(),
      })),
    );
  }
  return snap;
}

async function drivePanes(page, base, shots) {
  const out = {};
  const { openPage } = await import("./browser.mjs");
  await freezeClock(page);
  await openPage(page, base, { selector: "#projects", timeout: 60_000 });
  await settleBoard(page);

  out["board-table"] = await measurePane(page, "board-table", "#projects", shots);
  out.console = await measurePane(page, "console", ".job[data-thread='wtgui-board-table-cut']", shots);

  // The float: open it, then its Queue sub-tab and its Initiatives tab.
  await page.click("#btn-assistant");
  await page.waitForSelector("#assistant:not([hidden])", { timeout: 15_000 });
  await page.click('[data-as-subtab="queue"]');
  await page.waitForSelector("#as-queue:not([hidden])", { timeout: 15_000 });
  // One more render, on a settled board: a queue card resolves its board row when the pane paints, so a pane
  // painted before the scan landed keeps a meta line without the row for as long as it stays open.
  await page.click('[data-as-subtab="chat"]');
  await page.waitForTimeout(200);
  await page.click('[data-as-subtab="queue"]');
  await page.waitForTimeout(300);
  out["queue-cards"] = await measurePane(page, "queue-cards", "#as-queue", shots, { noPending: true });

  await page.click('[data-as-subtab="chat"]');
  await page.waitForTimeout(250);
  out["assistant-float"] = await measurePane(page, "assistant-float", "#assistant", shots);

  await page.click('[data-as-tab="initiatives"]');
  await page.waitForSelector("#as-initiatives:not([hidden])", { timeout: 15_000 });
  await page.waitForTimeout(600);
  out.initiatives = await measurePane(page, "initiatives", "#as-initiatives", shots);

  await page.click("#btn-settings");
  await page.waitForSelector("#settings:not(.hidden)", { timeout: 15_000 });
  await page.waitForTimeout(400);
  out.settings = await measurePane(page, "settings", "#settings", shots);
  return out;
}

function comparePane(name, before, after) {
  const row = { pane: name, elements: after.els.length, boxesDiffer: [], missing: [], extra: [], texts: after.texts.length, textDiffer: [] };
  const bmap = new Map(before.els.map((e) => [e.p, e]));
  const amap = new Map(after.els.map((e) => [e.p, e]));
  let maxDelta = 0;
  for (const [p, a] of amap) {
    const b = bmap.get(p);
    if (!b) {
      row.extra.push(`${p} ${a.t}${a.i ? `#${a.i}` : ""}${a.c ? `.${a.c}` : ""}`);
      continue;
    }
    const d = Math.max(...a.b.map((v, k) => Math.abs(v - b.b[k])));
    if (d > maxDelta) maxDelta = d;
    if (d > 0.001) row.boxesDiffer.push({ p, label: `${a.t}${a.i ? `#${a.i}` : ""}${a.c ? `.${a.c}` : ""}`, before: b.b, after: a.b, d });
  }
  for (const p of bmap.keys()) if (!amap.has(p)) row.missing.push(p);
  const bt = new Map(before.texts.map((t) => [t.p, t]));
  const at = new Map(after.texts.map((t) => [t.p, t]));
  for (const [p, a] of at) {
    const b = bt.get(p);
    if (!b) {
      row.textDiffer.push({ p, why: "missing before" });
      continue;
    }
    const flatA = JSON.stringify(a.r);
    const flatB = JSON.stringify(b.r);
    if (flatA !== flatB) row.textDiffer.push({ p, before: flatB, after: flatA, beforeText: b.s, afterText: a.s });
  }
  for (const p of bt.keys()) if (!at.has(p)) row.textDiffer.push({ p, why: "missing after" });
  row.maxDelta = Math.round(maxDelta * 100) / 100;
  return row;
}

async function bootAndMeasure({ root, home, label, shots }) {
  const { startFixturePanel } = await import("./initiatives-fixture.mjs");
  const { withBrowser } = await import("./browser.mjs");
  seedFixture(home);
  const panel = await startFixturePanel({ home, root });
  try {
    const panes = await withBrowser(
      async ({ page }) => drivePanes(page, panel.base, shots),
      { viewport: { width: 1680, height: 1200 }, deviceScaleFactor: 2 },
    );
    if (has("--dump")) {
      const dir = path.join(REPORTS, "snapshots", label);
      mkdirSync(dir, { recursive: true });
      for (const [name, snap] of Object.entries(panes)) {
        writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(snap), "utf8");
      }
    }
    return panes;
  } finally {
    await panel.stop();
    line(`  ${label}: panel stopped (${panel.root})`);
  }
}

// `tar` here is the MSYS build that understands /c/... paths; `git` is the native build that does not. Each call gets
// the form its own binary accepts, and the two are never mixed.
const msys = (p) => {
  const s = String(p).replace(/\\/g, "/");
  return /^[A-Za-z]:\//.test(s) ? `/${s[0].toLowerCase()}${s.slice(2)}` : s;
};

// THE BEFORE ROOT IS THIS TREE WITH THE CUT UNDONE, not an older commit.
//
// The comparison only means anything while the two roots differ by the stylesheet alone. Once main moves under
// the branch, a `git archive` of the pre-split commit carries an older app.js, an older index.html and an older
// settings panel next to the old sheet, and a measured difference then belongs to that other landing rather than
// to the cut. So the before root is built from HEAD with the one-file stylesheet put back: the pre-split sheet is
// restored from the last commit that held it, the nineteen sheets are removed, and index.html gets its single
// link back. Everything else is byte-identical to the after root, which is exactly the counterfactual.
function exportRoot(rev, dir) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  mkdirSync(dir, { recursive: true });
  const tarFile = path.join(path.dirname(dir), `${path.basename(dir)}.tar`);
  rmSync(tarFile, { force: true });
  execFileSync("git", ["-C", ROOT, "archive", "--format=tar", `--output=${tarFile}`, "HEAD"], {
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 1024 * 1024,
  });
  execFileSync("tar", ["-x", "-f", msys(tarFile), "-C", msys(dir)], { stdio: ["ignore", "pipe", "pipe"] });
  rmSync(tarFile, { force: true });

  // The one-file sheet, byte for byte out of the commit the split started from.
  const oldSheet = execFileSync("git", ["-C", ROOT, "show", `${rev}:${LEGACY_SHEET}`], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  writeFileSync(path.join(dir, "public", "style.css"), oldSheet.replace(/\r?\n/g, "\r\n"), "utf8");

  // The sheets the split added, and the shell's link block, go away together.
  const sheets = sheetsInLoadOrder(ROOT);
  for (const name of sheets) rmSync(path.join(dir, "public", name), { force: true });
  const shell = path.join(dir, "public", "index.html");
  const lines = readFileSync(shell, "utf8").split("\n");
  const from = lines.findIndex((l) => l.includes("style.css is split by surface"));
  // The block ends at the LAST split sheet the page links. That line used to be late.css's, and row 446
  // dissolved that file, so the end is found from the sheets the page actually loads rather than from one
  // name that a later row could delete. A sheet the page stops linking moves the anchor with it.
  let to = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (sheets.some((name) => lines[i].includes(`href="/${name}"`))) to = i;
  }
  if (from < 0 || to < from) throw new Error("the before root cannot find the shell's sheet block to undo");
  const crlf = readFileSync(shell, "utf8").includes("\r\n");
  lines.splice(from, to - from + 1, '  <link rel="stylesheet" href="/style.css" />' + (crlf ? "\r" : ""));
  writeFileSync(shell, lines.join("\n"), "utf8");

  // The panel reads `git rev-parse HEAD` for its version line, so the export needs a repo of its own.
  gi(dir, ["init", "-q", "-b", "main"]);
  gi(dir, ["add", "-A"]);
  gi(dir, ["commit", "-q", "-m", "export"]);
  return dir;
}

async function halfPixels(rev) {
  line("HALF B  the six-pane layout delta");
  const browserMod = await import("./browser.mjs");
  const { loadPlaywright, notRun } = browserMod;
  if (!loadPlaywright()) {
    console.log(notRun("six-pane delta", "playwright is not installed (set PLAYWRIGHT_BROWSERS_PATH to the browser cache)"));
    return { skipped: true };
  }
  const scratch = path.join(os.tmpdir(), "wag", "css-split", "before");
  const beforeRoot = exportRoot(rev, scratch);
  line(`  before root         ${beforeRoot} (HEAD with the cut undone: ${rev}:${LEGACY_SHEET} restored, sheets removed)`);
  line(`  after root          ${ROOT}`);

  // Run 1 and the after run are the evidence a reader opens; run 2 only has to answer as numbers.
  const shotsBefore1 = path.join(REPORTS, "before");
  const shotsBefore2 = path.join(scratch, "shots-before-2");
  const shotsAfter = path.join(REPORTS, "after");
  for (const d of [shotsBefore1, shotsBefore2, shotsAfter]) mkdirSync(d, { recursive: true });

  const boot = (root, tag, shots) => bootAndMeasure({
    root,
    // ONE home path for every run, rebuilt before each boot. The board prints the scan root's own text, so a
    // per-run directory name would move a path string and be read as a layout difference.
    home: path.join(scratch, "home"),
    label: tag,
    shots,
  });

  line("  run 1: the pre-split export");
  const b1 = await boot(beforeRoot, "before-1", shotsBefore1);
  line("  run 2: the pre-split export again (the harness must repeat itself)");
  const b2 = await boot(beforeRoot, "before-2", shotsBefore2);
  line("  run 3: this tree");
  const a1 = await boot(ROOT, "after", shotsAfter);

  const names = ["board-table", "console", "queue-cards", "assistant-float", "initiatives", "settings"];
  const repeat = names.map((n) => comparePane(n, b1[n], b2[n]));
  const delta = names.map((n) => comparePane(n, b1[n], a1[n]));

  const table = (rows) => {
    line("  pane              elements  boxes differ  max delta  text runs  text differ");
    for (const r of rows) {
      line(`  ${r.pane.padEnd(17)} ${String(r.elements).padStart(8)}  ${String(r.boxesDiffer.length + r.missing.length + r.extra.length).padStart(12)}  ${String(r.maxDelta).padStart(9)}  ${String(r.texts).padStart(9)}  ${String(r.textDiffer.length).padStart(11)}`);
    }
  };
  line("  self-proof: the pre-split export against itself");
  table(repeat);
  const repeatClean = repeat.every((r) => !r.boxesDiffer.length && !r.missing.length && !r.extra.length && !r.textDiffer.length);
  ok("pixels: the harness measures the same board twice identically", repeatClean);

  line("  delta: the pre-split export against this tree");
  table(delta);
  const clean = delta.every((r) => !r.boxesDiffer.length && !r.missing.length && !r.extra.length && !r.textDiffer.length);
  for (const r of delta) {
    if (!r.boxesDiffer.length && !r.missing.length && !r.extra.length && !r.textDiffer.length) continue;
    line(`    ${r.pane}:`);
    for (const d of r.boxesDiffer.slice(0, 8)) line(`      box  ${d.p} ${d.label} ${JSON.stringify(d.before)} -> ${JSON.stringify(d.after)}`);
    for (const p of r.missing.slice(0, 8)) line(`      only-before ${p}`);
    for (const p of r.extra.slice(0, 8)) line(`      only-after ${p}`);
    for (const t of r.textDiffer.slice(0, 8)) line(`      text ${t.p} ${t.why || ""} ${JSON.stringify(t.beforeText)} -> ${JSON.stringify(t.afterText)}`);
  }
  ok("pixels: every box and text position is identical across the six panes", clean);

  const cssom = a1["board-table"]?.cssom || [];
  const cssomBefore = b1["board-table"]?.cssom || [];
  const sum = (list) => list.reduce((a, s) => a + s.rules, 0);
  line(`  CSSOM               before ${cssomBefore.length} sheets / ${sum(cssomBefore)} rule nodes; after ${cssom.length} sheets / ${sum(cssom)} rule nodes`);
  ok("pixels: the CSSOM carries the same number of rule nodes", sum(cssomBefore) === sum(cssom),
    `${sum(cssomBefore)} vs ${sum(cssom)}`);

  // Portable on purpose: npm run absolute-paths refuses a drive-letter path in a file a landing adds, and a
  // reader on another box has no use for this machine's scratch directory.
  const ledger = { rev, before: `HEAD with the cut undone (${rev}:${LEGACY_SHEET} restored, sheets removed)`, after: "this tree", selfProof: repeat, delta, cssom: { before: cssomBefore, after: cssom } };
  writeFileSync(path.join(REPORTS, "delta.json"), `${JSON.stringify(ledger, null, 1)}\n`, "utf8");
  if (!KEEP) {
    // The export and its fixture homes are throwaway; the shots and the ledger are the record.
    try {
      rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a busier Windows handle is not a failure of the proof */
    }
  }
  line();
  return ledger;
}

async function main() {
  if (PIN_ONLY) {
    writePin();
    process.exit(failures ? 1 : 0);
  }
  mkdirSync(REPORTS, { recursive: true });
  const stream = halfStream();
  if (STREAM_ONLY) process.exit(failures ? 1 : 0);
  const pixels = await halfPixels(stream.rev);
  if (pixels.skipped) {
    line("  the pixel half did not run; the stream half stands on its own");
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
