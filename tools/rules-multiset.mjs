#!/usr/bin/env node
// Compare the rule multiset of a base revision with a working tree, over every sheet the page links.
//
//   node tools/rules-multiset.mjs <repo root> <base rev> [--sheets] [--expand-selectors]
//
// Keys each rule as `at-rule context | selector | declarations` with this repo's own parseRules
// (tools/verify-css-split.mjs), so a move between sheets passes and a dropped, doubled or edited rule fails with its
// key printed. Text, not CSSOM: a browser re-adds rules across a sheet swap.
//
// --expand-selectors keys one entry per selector (verify-css-split.mjs `originKeys`): a selector list applies each
// selector with that selector's own specificity, so `.a,.b { X }` is exactly two entries. That is the unit a
// consolidation into public/blocks.css preserves: every selector keeps its block, and the rule count legitimately
// falls because N copies became one union rule while the entry count stays equal.
//
// Exit: 0 identical, 1 missing or extra, 2 bad usage.
//
// This is the css-surface-split skill's scripts/rules-multiset.mjs, committed here so the page that quotes its
// numbers can be reproduced from the repository alone.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const [rootArg, revArg] = args.filter((a) => !a.startsWith("--"));
if (!rootArg || !revArg) {
  console.error("usage: node tools/rules-multiset.mjs <repo root> <base rev> [--sheets] [--expand-selectors]");
  process.exit(2);
}
const ROOT = path.resolve(rootArg);
const REV = revArg;
const SHOW_SHEETS = args.includes("--sheets");
const EXPAND = args.includes("--expand-selectors");

const { parseRules, ruleKey, originKeys } = await import(pathToFileURL(path.join(ROOT, "tools", "verify-css-split.mjs")).href);

const git = (...a) => execFileSync("git", ["-C", ROOT, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const links = (html) => [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="\/([^"]+)"/g)].map((m) => m[1]);
const keysOf = (text) => (EXPAND ? originKeys(parseRules(text)) : parseRules(text).map(ruleKey));

const baseSheets = links(git("show", `${REV}:public/index.html`));
const nowSheets = links(readFileSync(path.join(ROOT, "public", "index.html"), "utf8"));

const collect = (sheets, read) => {
  const all = [];
  const perSheet = {};
  for (const sheet of sheets) {
    const keys = keysOf(read(sheet));
    perSheet[sheet] = keys.length;
    for (const k of keys) all.push({ k, sheet });
  }
  return { all, perSheet };
};

const base = collect(baseSheets, (s) => git("show", `${REV}:public/${s}`));
const now = collect(nowSheets, (s) => readFileSync(path.join(ROOT, "public", s), "utf8"));

const tally = (rows) => {
  const m = new Map();
  for (const row of rows) {
    if (!m.has(row.k)) m.set(row.k, 0);
    m.set(row.k, m.get(row.k) + 1);
  }
  return m;
};

const a = tally(base.all);
const b = tally(now.all);
let missing = 0;
let extra = 0;
const samples = [];
for (const [k, n] of a) {
  const short = n - (b.get(k) || 0);
  if (short > 0) {
    missing += short;
    if (samples.length < 10) samples.push(`MISSING ${k}`);
  }
}
for (const [k, n] of b) {
  const over = n - (a.get(k) || 0);
  if (over > 0) {
    extra += over;
    if (samples.length < 10) samples.push(`EXTRA   ${k}`);
  }
}

const unit = EXPAND ? "selector entries" : "rules";
console.log(`base ${REV.slice(0, 8)}: ${baseSheets.length} sheets, ${base.all.length} ${unit}`);
console.log(`tree: ${nowSheets.length} sheets, ${now.all.length} ${unit}`);
console.log(`missing ${missing}, extra ${extra}`);
for (const s of samples) console.log("  " + s.slice(0, 200));

if (SHOW_SHEETS) {
  const names = [...new Set([...baseSheets, ...nowSheets])];
  for (const n of names) {
    console.log(`${n.padEnd(26)} ${String(base.perSheet[n] ?? "-").padStart(5)} -> ${now.perSheet[n] ?? "-"}`);
  }
}

process.exit(missing || extra ? 1 : 0);
