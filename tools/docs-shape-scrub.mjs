#!/usr/bin/env node
// tools/docs-shape-scrub.mjs - the rewrite half of tools/docs-shape-scan.mjs.
//
// The scanner reports the three shapes the provider's content filter refuses;
// this tool rewrites them so each line still says what it said. It never prints a
// hit, and it refuses to write a file whose rewrite would leave one: the detector
// it imports is the same one the scanner uses, so there is no second definition to
// drift.
//
// The rewrites, by context:
//
//   credential   the value after the key is replaced by [masked], quoted when the
//                value was quoted. The key and the separator stay, so the line
//                still names what was stored and no longer carries it. A value
//                that is a reference (process.env, ${...}) was never a hit.
//   decimal      a number with a long fraction is rounded to six places. The
//                measurement is the same measurement at the precision a report
//                reads it at, and a JSON artefact stays valid JSON.
//   digest       a run of hex characters is shown in eight-character groups
//                joined by hyphens, so it still reads as one identifier and
//                not as a list. Nothing is dropped: join the groups to recover
//                the original, which is why two identifiers can never look equal
//                because both were cut. Every digest of 32 hex characters or
//                more in a file this tool touches is grouped, not only the one
//                that held a hit, so an evidence block stays uniform.
//   address      the at-sign is written as the word "at", which keeps the user
//                and the host legible without the address shape.
//   figures      any other long number is grouped in threes with spaces, the
//                ordinary thousands separator.
//
// A hit the baseline justifies is left alone: that entry exists because the file
// cannot be rewritten without changing what it says, and rewrites of a vendored
// bundle or a hash-asserted render would be worse than the hit. --include-baselined
// rewrites those too, and then drops their entries from the baseline, which is the
// other half of the pruning contract: the scanner reports an entry whose line no
// longer holds its shape as stale.
//
// A line whose hit needs something else is named in OVERRIDES below, with the
// reason on the rule. Add an entry there rather than hand-editing a file: a hand
// edit puts the hit in a tool argument, which is the thing that kills a run.
//
//   node tools/docs-shape-scrub.mjs docs/a.md docs/b.html   rewrite, then re-scan each file
//   node tools/docs-shape-scrub.mjs --dry-run docs          plan only, write nothing
//   node tools/docs-shape-scrub.mjs --json <path> docs      also write the per-file counts
//   node tools/docs-shape-scrub.mjs --include-baselined docs rewrite justified hits too
//   node tools/docs-shape-scrub.mjs --baseline <path> docs  read another baseline file
//
// Exit codes: 0 every hit cleared; 1 nothing to do; 2 a file still holds a shape
// after its rewrite (nothing is written for that file).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  BASELINE_PATH,
  findShapes,
  isCredentialValue,
  readBaselineDocument,
  relLabel,
  shapeKey,
  writeBaseline,
} from "./docs-shape-scan.mjs";

const DECIMAL_PLACES = 6;
const HEX_GROUP = 8;
const DIGEST_MIN = 32;

/**
 * Hits whose sentence needs a replacement no rule can invent.
 * `mode: "hit"` replaces only the matched text; `mode: "token"` replaces the
 * whole number or digest around it.
 */
const OVERRIDES = [
  {
    file: "docs/plan/deliverables-handback.md",
    line: 370,
    kind: "digits",
    mode: "hit",
    replacement: "<epoch millis>",
    // The line is a fenced JSON sample of a handback record. Its neighbours show
    // every other field's shape, so the field keeps its name and carries the word
    // for its unit instead of a run of digits that nothing can read.
    why: "a sample record field, named by its unit",
  },
  {
    file: "docs/landing-clarify-history-1.127.0-2026-11-19.md",
    line: 75,
    kind: "digits",
    mode: "token",
    style: "truncate",
    // The token is a merge commit already written as a prefix, a run of digits and
    // a suffix. Grouping would split it into two idioms; the citation form a reader
    // expects is a twelve-character prefix, which still names the commit.
    why: "a merge commit cited in prose",
  },
];

/** Start offset of every line in a text. */
function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === "\n") starts.push(i + 1);
  return starts;
}

const isHex = (ch) => /[0-9a-fA-F]/.test(ch);

/** The run of hex characters around an offset. */
function hexRunAt(text, offset) {
  let start = offset;
  let end = offset;
  while (start > 0 && isHex(text[start - 1])) start -= 1;
  while (end < text.length && isHex(text[end])) end += 1;
  return { start, end };
}

/** The decimal number around an offset, or null when it is not one. */
function decimalTokenAt(text, offset) {
  const numeric = (ch) => ch === "." || /[0-9]/.test(ch);
  let start = offset;
  let end = offset;
  while (start > 0 && numeric(text[start - 1])) start -= 1;
  while (end < text.length && numeric(text[end])) end += 1;
  const token = text.slice(start, end);
  return /^-?[0-9]+\.[0-9]+$/.test(token) ? { start, end, token } : null;
}

/** Round a decimal string half-up at `places`, trimming trailing zeros to one place. */
function roundDecimal(token, places) {
  const match = /^(-?)([0-9]+)\.([0-9]+)$/.exec(token);
  if (!match) return null;
  const [, sign, whole, fraction] = match;
  const kept = fraction.slice(0, places).padEnd(places, "0");
  const carry = fraction.length > places && Number(fraction[places]) >= 5;
  const digits = `${whole}${kept}`.split("");
  if (carry) {
    let i = digits.length - 1;
    for (; i >= 0; i -= 1) {
      if (digits[i] === "9") digits[i] = "0";
      else {
        digits[i] = String(Number(digits[i]) + 1);
        break;
      }
    }
    if (i < 0) digits.unshift("1");
  }
  const joined = digits.join("");
  const cut = joined.length - places;
  const rounded = `${sign}${joined.slice(0, cut)}.${joined.slice(cut)}`.replace(/0+$/, "");
  return rounded.endsWith(".") ? `${rounded}0` : rounded;
}

/** Split a run of characters into groups joined by a separator. */
function grouped(run, size, separator = "-") {
  return run.match(new RegExp(`.{1,${size}}`, "g")).join(separator);
}

/** Group a plain number in threes from the right. */
function figures(run) {
  const out = [];
  let rest = run;
  while (rest.length > 3) {
    out.unshift(rest.slice(-3));
    rest = rest.slice(0, -3);
  }
  out.unshift(rest);
  return out.join(" ");
}

/** A replacement that clears its own hit, or the tool has invented a new one. */
function clearsShapes(replacement) {
  return findShapes(replacement, "replacement").length === 0;
}

/**
 * Plan the edits for one file: every hit plus the file-wide digest grouping,
 * each with the span it replaces. Overlaps are resolved by keeping the widest
 * span, so a digest that holds a hit is grouped once rather than twice.
 *
 * `skipHit` names the hits this run keeps: a justified hit is left byte-identical,
 * which means its span is reserved whole as well as left out of the plan.
 */
function planEdits(text, file, skipHit = () => false) {
  const starts = lineStarts(text);
  const edits = [];
  const covered = (start, end) => edits.some((edit) => edit.start <= start && edit.end >= end);

  const all = findShapes(text, file).map((hit) => {
    const start = starts[hit.line - 1] + hit.column - 1;
    return { ...hit, start, end: start + hit.length };
  });
  const hits = all.filter((hit) => !skipHit(hit));

  // Every span this run must leave alone is reserved before the file-wide digest
  // grouping runs: a hit the baseline justifies, an override's own token, and a
  // credential's value, which is replaced whole rather than grouped.
  const reserved = [];
  for (const hit of all) {
    const override = OVERRIDES.find(
      (entry) => entry.file === file && entry.line === hit.line && entry.kind === hit.kind,
    );
    if (skipHit(hit)) reserved.push({ start: hit.start, end: hit.end });
    else if (override) reserved.push(hit.kind === "address" ? hit : hexRunAt(text, hit.start));
    else if (hit.kind === "credential") reserved.push({ start: hit.start, end: hit.end });
  }

  // File-wide: every long digest is shown in groups, whether or not it held a hit.
  const digest = new RegExp(`[0-9a-fA-F]{${DIGEST_MIN},}`, "g");
  let match;
  while ((match = digest.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (reserved.some((span) => start < span.end && end > span.start)) continue;
    const replacement = grouped(match[0], HEX_GROUP);
    if (!clearsShapes(replacement)) continue;
    edits.push({ start, end, replacement, rule: "digest" });
  }

  for (const hit of hits) {
    const { start, end } = hit;
    if (covered(start, end)) continue;

    const override = OVERRIDES.find(
      (entry) => entry.file === file && entry.line === hit.line && entry.kind === hit.kind,
    );

    if (override) {
      let span = { start, end };
      let replacement = override.replacement;
      if (override.mode === "token") {
        span = hit.kind === "address" ? span : hexRunAt(text, start);
        const token = text.slice(span.start, span.end);
        if (override.style === "truncate") {
          // Twelve characters is what git abbreviates to and what a reader copies.
          let cut = 12;
          while (cut > 7 && !clearsShapes(token.slice(0, cut))) cut -= 1;
          replacement = `${token.slice(0, cut)}...`;
        }
      }
      if (!clearsShapes(replacement)) throw new Error(`${file}:${hit.line}: the override still holds a shape`);
      edits.push({ start: span.start, end: span.end, replacement, rule: `override (${override.why})` });
      continue;
    }

    if (hit.kind === "credential") {
      // The key and the separator stay and the value becomes a marker, quoted
      // when the value was quoted so the line still reads as what it was.
      const valueStart = starts[hit.line - 1] + hit.valueColumn - 1;
      const valueEnd = valueStart + hit.valueLength;
      const value = text.slice(valueStart, valueEnd);
      if (!isCredentialValue(value)) continue;
      const replacement = /^["']/.test(value) ? `${value[0]}[masked]${value[0]}` : "[masked]";
      if (!clearsShapes(replacement)) throw new Error(`${file}:${hit.line}: the credential rule still holds a shape`);
      edits.push({ start: valueStart, end: valueEnd, replacement, rule: "credential" });
      continue;
    }

    if (hit.kind === "address") {
      const at = text.indexOf("@", start);
      const replacement = " at ";
      if (!clearsShapes(replacement)) throw new Error("the address rule still holds a shape");
      edits.push({ start: at, end: at + 1, replacement, rule: "address" });
      continue;
    }

    const decimal = decimalTokenAt(text, start);
    if (decimal) {
      const rounded = roundDecimal(decimal.token, DECIMAL_PLACES);
      if (rounded && clearsShapes(rounded)) {
        edits.push({ start: decimal.start, end: decimal.end, replacement: rounded, rule: "decimal" });
        continue;
      }
    }

    const run = hexRunAt(text, start);
    if (run.end - run.start >= HEX_GROUP * 2) {
      const replacement = grouped(text.slice(run.start, run.end), HEX_GROUP);
      if (clearsShapes(replacement)) {
        edits.push({ start: run.start, end: run.end, replacement, rule: "digest" });
        continue;
      }
    }

    const replacement = figures(text.slice(start, end));
    if (!clearsShapes(replacement)) throw new Error(`${file}:${hit.line}: the figures rule still holds a shape`);
    edits.push({ start, end, replacement, rule: "figures" });
  }

  // Widest first, so an outer span wins over an inner one at the same place.
  edits.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept = [];
  for (const edit of edits) {
    if (kept.some((other) => edit.start < other.end && edit.end > other.start)) continue;
    kept.push(edit);
  }
  return kept.sort((a, b) => b.start - a.start);
}

function applyEdits(text, edits) {
  let out = text;
  for (const edit of edits) out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  return out;
}

/**
 * Rewrite one text and hand back the result with its plan, so a test can prove the
 * round trip without a file on disk.
 *
 * @param {string} text
 * @param {string} file the label the edits are planned against (overrides are keyed by it)
 * @returns {{text: string, edits: {start: number, end: number, replacement: string, rule: string}[], remaining: object[]}}
 */
export function scrubText(text, file = "") {
  const edits = planEdits(text, file);
  const scrubbed = applyEdits(text, edits);
  return { text: scrubbed, edits, remaining: findShapes(scrubbed, file) };
}

function toPosix(file) {
  return file.split(path.sep).join("/");
}

/** One hit's identity on a line, so a set can skip exactly the justified ones. */
function hitId(hit) {
  return `${hit.line}:${hit.column}:${hit.kind}`;
}

function main(argv) {
  const args = argv.slice(2);
  const options = {
    files: [],
    dryRun: false,
    json: null,
    baseline: BASELINE_PATH,
    useBaseline: true,
    includeBaselined: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--dry-run") options.dryRun = true;
    else if (args[i] === "--json") options.json = args[++i];
    else if (args[i] === "--baseline") options.baseline = args[++i];
    else if (args[i] === "--no-baseline") options.useBaseline = false;
    else if (args[i] === "--include-baselined") options.includeBaselined = true;
    else if (args[i] === "--help" || args[i] === "-h") {
      process.stdout.write(
        "usage: node tools/docs-shape-scrub.mjs [--dry-run] [--json <path>] [--baseline <path>] [--no-baseline] [--include-baselined] <files...>\n",
      );
      return 0;
    } else options.files.push(args[i]);
  }
  if (options.files.length === 0) {
    process.stdout.write(
      "usage: node tools/docs-shape-scrub.mjs [--dry-run] [--json <path>] [--baseline <path>] [--no-baseline] [--include-baselined] <files...>\n",
    );
    return 1;
  }

  const baseline = options.useBaseline ? readBaselineDocument(options.baseline) : null;
  // One entry justifies one hit, so entries are consumed from a pool as the hits
  // are met; whatever is left over describes a line that no longer holds its
  // shape, and it is reported stale.
  const pool = new Map();
  for (const entry of baseline ? baseline.entries : []) {
    const key = shapeKey(entry);
    const bucket = pool.get(key) ?? [];
    bucket.push(entry);
    pool.set(key, bucket);
  }
  const pruned = [];

  const report = { files: [], totals: { before: 0, after: 0, edits: 0, kept: 0, pruned: 0 } };
  let failure = 0;
  let touched = 0;
  for (const file of options.files) {
    const label = relLabel(file);
    const text = fs.readFileSync(file, "utf8");
    const before = findShapes(text, label);
    const counts = (hits) => ({
      address: hits.filter((hit) => hit.kind === "address").length,
      digits: hits.filter((hit) => hit.kind === "digits").length,
      credential: hits.filter((hit) => hit.kind === "credential").length,
    });
    if (before.length === 0) {
      process.stdout.write(`${label}  0 hits, nothing to do\n`);
      continue;
    }

    // Split the hits into the ones the baseline justifies and the ones this run
    // rewrites. With --include-baselined the justified ones join the second set
    // and their entries are pruned once the file is written.
    const skipIds = new Set();
    const consuming = [];
    for (const hit of before) {
      const bucket = pool.get(shapeKey(hit));
      const entry = bucket && bucket.shift();
      if (!entry) continue;
      if (options.includeBaselined) consuming.push(entry);
      else skipIds.add(hitId(hit));
    }
    const kept = before.filter((hit) => skipIds.has(hitId(hit)));

    // A file whose hits are all justified is left byte-identical, digest grouping
    // included: the entry exists because a rewrite of that file is worse than the
    // hit, and a vendored bundle or a hash-asserted render is exactly that case.
    if (before.length - kept.length === 0) {
      process.stdout.write(`${label}  ${before.length} hits, all baselined, left alone\n`);
      continue;
    }

    const edits = planEdits(text, label, (hit) => skipIds.has(hitId(hit)));
    const after = applyEdits(text, edits);
    const remaining = findShapes(after, label);
    const rules = {};
    for (const edit of edits) rules[edit.rule] = (rules[edit.rule] || 0) + 1;
    const lineCountKept = text.split("\n").length === after.split("\n").length;

    report.totals.before += before.length;
    report.totals.after += remaining.length;
    report.totals.edits += edits.length;
    report.totals.kept += kept.length;
    const record = {
      file: label,
      before: counts(before),
      after: counts(remaining),
      edits: edits.length,
      kept: kept.length,
      rules,
      lines: before.map((hit) => hit.line),
    };
    report.files.push(record);

    if (remaining.length > kept.length || !lineCountKept) {
      failure += 1;
      // Nothing was written, so the entries this run meant to prune are still
      // justified: put them back.
      for (const entry of consuming) {
        const key = shapeKey(entry);
        const bucket = pool.get(key) ?? [];
        bucket.push(entry);
        pool.set(key, bucket);
      }
      process.stdout.write(
        `${label}  REFUSED  ${before.length} hits, ${remaining.length} still present${lineCountKept ? "" : ", line count moved"} (nothing written)\n`,
      );
      continue;
    }
    if (edits.length > 0) touched += 1;
    if (edits.length > 0 && !options.dryRun) fs.writeFileSync(file, after);
    if (consuming.length > 0 && !options.dryRun) pruned.push(...consuming);
    report.totals.pruned += consuming.length;
    process.stdout.write(
      `${label}  ${before.length} -> ${remaining.length}  (address ${counts(before).address}, digit-run ${counts(before).digits}, credential ${counts(before).credential}; ${edits.length} edits: ${Object.entries(
        rules,
      )
        .map(([rule, n]) => `${rule} ${n}`)
        .join(", ") || "none"}; kept ${kept.length} baselined; lines ${[...new Set(record.lines)].join(" ")})\n`,
    );
  }

  const stale = [];
  const named = new Set(options.files.map((file) => relLabel(file)));
  for (const bucket of pool.values()) {
    for (const entry of bucket) {
      // Only a file this run was pointed at can say an entry is stale.
      if (!named.has(toPosix(String(entry.path)).replace(/^\.\//, ""))) continue;
      stale.push(entry);
    }
  }
  if (stale.length > 0) {
    process.stdout.write(`stale baseline entries (${stale.length}): the line no longer holds that shape\n`);
    for (const entry of stale) process.stdout.write(`  ${entry.path}:${entry.line}  ${entry.shape}\n`);
  }
  if (pruned.length > 0) {
    const kept = baseline.entries.filter((entry) => !pruned.includes(entry));
    writeBaseline(options.baseline, baseline.document, kept);
    process.stdout.write(
      `pruned ${pruned.length} baseline entries this run cleared, wrote ${toPosix(options.baseline)}\n`,
    );
  }

  process.stdout.write(
    `scrubbed ${report.files.length} files: ${report.totals.before} hits -> ${report.totals.after} remaining, ${report.totals.edits} edits, ${report.totals.kept} kept baselined, ${report.totals.pruned} pruned${options.dryRun ? " (dry run, nothing written)" : ""}\n`,
  );

  if (options.json) {
    fs.mkdirSync(path.dirname(options.json), { recursive: true });
    fs.writeFileSync(options.json, `${JSON.stringify({ ...report, stale: stale.map((entry) => ({ path: entry.path, line: entry.line, shape: entry.shape })) }, null, 2)}\n`);
    process.stdout.write(`wrote ${toPosix(options.json)}\n`);
  }
  if (failure > 0) return 2;
  return touched > 0 || report.totals.pruned > 0 ? 0 : 1;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  process.exitCode = main(process.argv);
}
