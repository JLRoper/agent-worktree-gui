#!/usr/bin/env node
// Every (selector, property) pair that two or more sheets set, with the sheet that wins by load order, the winning
// value and the set of sheets that set it - before the base revision and in the working tree.
//
//   node tools/cascade-pairs.mjs <repo root> <base rev> [--sheet <name>] [--all]
//
// Reads the sheets the page links at <base rev> (git show) and in the working tree, parses both with this repo's
// parseRules, and ranks each declaration by !important, then load order, then the rule's position inside its sheet.
// A consolidation passes when every pair keeps the same winning sheet and the same winning value. Three categories,
// printed by name:
//
//   same       the pair names the same sheets, the same winner and the same value.
//   one-value  the pair became cross-sheet because a copy moved into public/blocks.css, but every sheet that sets the
//              property on either side sets ONE value, the same one, so load order cannot decide it. Reported, not
//              refused: no rendering can observe this pair.
//   CHANGED    the winning sheet or value moved, or the sheets disagree about the value. This is the failure.
//
//   --sheet <name>  only pairs the named sheet takes part in
//   --all           every cross-sheet pair on the page (the default when --sheet is absent)
//
// Exit: 0 no pair changed, 1 a pair changed, 2 bad usage.
//
// This is the css-surface-split skill's scripts/cascade-pairs.mjs with the sheet set held to the same claim as the
// winner, committed here so the page that quotes its numbers can be reproduced from the repository alone.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const [rootArg, revArg] = args.filter((a) => !a.startsWith("--"));
const at = args.indexOf("--sheet");
const want = !args.includes("--all") && at >= 0 ? args[at + 1] : null;
if (!rootArg || !revArg) {
  console.error("usage: node tools/cascade-pairs.mjs <repo root> <base rev> [--sheet <name>] [--all]");
  process.exit(2);
}
const ROOT = path.resolve(rootArg);
const REV = revArg;
const { parseRules } = await import(pathToFileURL(path.join(ROOT, "tools", "verify-css-split.mjs")).href);

const git = (...a) => execFileSync("git", ["-C", ROOT, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const links = (html) => [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\/([^"]+)"/g)].map((m) => m[1]);

// Split a declaration list on its top-level semicolons: a value can carry a ; inside a data: URL or a string.
function declsOf(rule) {
  const out = [];
  let depth = 0;
  let quote = null;
  let buf = "";
  for (let i = 0; i < rule.decls.length; i += 1) {
    const ch = rule.decls[i];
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
    if (ch === ";" && depth === 0) {
      out.push(buf);
      buf = "";
      continue;
    }
    buf += ch;
  }
  out.push(buf);
  return out
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const i = d.indexOf(":");
      if (i < 0) return null;
      const prop = d.slice(0, i).trim();
      let value = d.slice(i + 1).trim();
      const important = /!\s*important\s*$/i.test(value);
      if (important) value = value.replace(/\s*!\s*important\s*$/i, "").trim();
      return { prop: prop.toLowerCase(), value, important };
    })
    .filter(Boolean);
}

function index(sheets, read) {
  const bySel = new Map();
  let seq = 0;
  for (const name of sheets) {
    for (const rule of parseRules(read(name))) {
      if (/@keyframes/.test(rule.ctx)) continue;
      seq += 1;
      for (const sel of splitSel(rule.sel)) {
        if (!bySel.has(sel)) bySel.set(sel, new Map());
        for (const d of declsOf(rule)) {
          if (!bySel.get(sel).has(d.prop)) bySel.get(sel).set(d.prop, []);
          bySel.get(sel).get(d.prop).push({ sheet: name, seq, value: d.value, important: d.important });
        }
      }
    }
  }
  return bySel;
}

function splitSel(sel) {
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

const winner = (list) => {
  const ranked = [...list].sort((a, b) => (a.important === b.important ? a.seq - b.seq : a.important ? 1 : -1));
  return ranked[ranked.length - 1];
};
const sheetsOf = (list) => [...new Set(list.map((x) => x.sheet))].sort().join(", ");
const say = (v) => (v ? `${v.sheet} ${v.value}${v.important ? " !important" : ""}` : "(none)");

const baseSheets = links(git("show", `${REV}:public/index.html`));
const nowSheets = links(readFileSync(path.join(ROOT, "public", "index.html"), "utf8"));
const before = index(baseSheets, (s) => git("show", `${REV}:public/${s}`));
const after = index(nowSheets, (s) => readFileSync(path.join(ROOT, "public", s), "utf8"));

let pairs = 0;
let changed = 0;
let samePairs = 0;
let newCross = 0;
for (const [sel, props] of before) {
  for (const [prop, list] of props) {
    const afterList = after.get(sel)?.get(prop) || [];
    const sheetsBefore = new Set(list.map((x) => x.sheet));
    const sheetsAfter = new Set(afterList.map((x) => x.sheet));
    if (sheetsBefore.size < 2 && sheetsAfter.size < 2) continue;
    if (want && !sheetsBefore.has(want) && !sheetsAfter.has(want)) continue;
    pairs += 1;
    const wb = winner(list);
    const wa = winner(afterList);
    const same = Boolean(wa) && wb.value === wa.value && wb.important === wa.important && wb.sheet === wa.sheet;
    const sameSheets = sheetsOf(list) === sheetsOf(afterList);
    // One value on every sheet, before and after, and the same one: load order cannot decide this property. A copy
    // that left its sheet for the block layer can turn an intra-sheet tie into a cross-sheet pair, and the sheet that
    // wins may change with the layer's index, but no computed value can move while every sheet says the same thing.
    const valuesOf = (rows) => new Set(rows.map((x) => `${x.important ? "!" : ""}${x.value}`));
    const oneValue = (rows) => valuesOf(rows).size === 1;
    const valuesAgree =
      oneValue(list) && oneValue(afterList) && [...valuesOf(list)][0] === [...valuesOf(afterList)][0];
    const flat = sameSheets && same;
    const benign = !flat && valuesAgree;
    if (flat) samePairs += 1;
    else if (benign) newCross += 1;
    else changed += 1;
    const verdict = flat ? "same   " : benign ? "one-value" : "CHANGED";
    console.log(`${verdict}  ${sel} { ${prop} }`);
    console.log(`  before  ${say(wb)}   [${sheetsOf(list)}]`);
    console.log(`  after   ${say(wa)}   [${sheetsOf(afterList)}]`);
  }
}
console.log(
  `\n${pairs} cross-sheet pair(s): ${samePairs} unchanged, ${newCross} newly cross-sheet with one value on every sheet, ${changed} changed`,
);
process.exit(changed ? 1 : 0);
