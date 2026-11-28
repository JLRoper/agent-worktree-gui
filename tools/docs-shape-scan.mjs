#!/usr/bin/env node
// tools/docs-shape-scan.mjs - the provider-filter shape scanner.
//
// Four merges in this repo died on an HTTP 403 from the content filter, each on a
// fresh session, so the trigger was repo text and not history. Two shapes in a
// file are enough to make the provider refuse the request that carries the file:
//
//   1. address-shaped - a local part, an at-sign, then a dotted domain whose last
//      label is two or more letters.
//   2. naked-number  - eleven or more digits in a row with nothing between them.
//
// Printing a hit is the thing that kills the run, so this scanner never does it.
// It prints file, line, kind and length, and with --context a masked copy of the
// line where each hit reads [masked]. The --json form carries the same masked
// facts, which is how the scrubber and the report read the scan without a hit
// ever travelling through a tool argument, a log or a commit message.
//
//   node tools/docs-shape-scan.mjs                      scan docs/ and print by file and line
//   node tools/docs-shape-scan.mjs docs README.md       scan the given paths instead
//   node tools/docs-shape-scan.mjs --check              exit 1 when any shape is left
//   node tools/docs-shape-scan.mjs --json <path>        also write the masked hit list
//   node tools/docs-shape-scan.mjs --self-test          prove the detector on built strings
//
// The detector is exported so the scrubber and any test share this one definition
// of the two shapes: a second copy of it would drift, and the copy that drifts
// quiet is the one that lets a hit through.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Extensions a docs tree can hold as text. Anything else is skipped, never read. */
const TEXT_EXTENSIONS = new Set([
  ".md",
  ".html",
  ".htm",
  ".json",
  ".txt",
  ".mjs",
  ".js",
  ".cjs",
  ".diff",
  ".svg",
  ".yml",
  ".yaml",
  ".css",
]);

/** Directories that never belong to a docs scan. */
const SKIP_DIRS = new Set([".git", "node_modules", ".worktrees", "coverage", "dist", ".cache"]);

/**
 * The two shapes, in one place. Both are global regexes, so every use makes a
 * fresh copy with `new RegExp(source, flags)` and never leans on lastIndex.
 */
export const SHAPES = {
  address: {
    label: "address",
    // Local part, at-sign, dotted domain, alphabetic last label. Asset scale
    // suffixes (the two-x and three-x image names) are filtered after the match
    // rather than in the pattern, because a pattern that excludes them also
    // stops matching a real address that happens to start that way.
    source: "[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}",
    flags: "g",
  },
  digits: {
    label: "digit-run",
    source: "(?<![0-9])[0-9]{11,}(?![0-9])",
    flags: "g",
  },
};

/** True for the `foo@2x.png` family: an asset scale marker, not an address. */
function isAssetScale(match) {
  const at = match.indexOf("@");
  const domain = at === -1 ? "" : match.slice(at + 1);
  return /^[0-9]+x\./i.test(domain);
}

/**
 * Every hit in a text, with its line and column.
 *
 * @param {string} text
 * @param {string} file used only to label the hits
 * @returns {{file: string, line: number, column: number, kind: string, length: number}[]}
 */
export function findShapes(text, file = "") {
  const hits = [];
  for (const [kind, shape] of Object.entries(SHAPES)) {
    const re = new RegExp(shape.source, shape.flags);
    let match;
    while ((match = re.exec(text)) !== null) {
      if (kind === "address" && isAssetScale(match[0])) continue;
      const before = text.slice(0, match.index);
      const line = before.split("\n").length;
      const lineStart = before.lastIndexOf("\n") + 1;
      hits.push({
        file,
        line,
        column: match.index - lineStart + 1,
        kind,
        length: match[0].length,
      });
      // A zero-length match cannot happen with these patterns; step anyway so a
      // future pattern edit can never spin here.
      if (match[0].length === 0) re.lastIndex += 1;
    }
  }
  hits.sort((a, b) => a.line - b.line || a.column - b.column || a.kind.localeCompare(b.kind));
  return hits;
}

/** A line with every hit on it replaced by a fixed marker. */
export function maskLine(line) {
  let masked = line;
  for (const shape of Object.values(SHAPES)) {
    masked = masked.replace(new RegExp(shape.source, shape.flags), (match, ...rest) => {
      if (shape.label === "address" && isAssetScale(match)) return match;
      return "[masked]";
    });
  }
  return masked;
}

function isTextFile(file) {
  return TEXT_EXTENSIONS.has(path.extname(file).toLowerCase());
}

function walk(target, out) {
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return out;
  }
  if (stat.isFile()) {
    if (isTextFile(target)) out.push(target);
    return out;
  }
  if (!stat.isDirectory()) return out;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
    walk(path.join(target, entry.name), out);
  }
  return out;
}

/** Scan one file and return its hits. Reads as utf8; a binary file is skipped by extension. */
export function scanFile(file) {
  const text = fs.readFileSync(file, "utf8");
  return findShapes(text, file);
}

function toPosix(file) {
  return file.split(path.sep).join("/");
}

function main(argv) {
  const args = argv.slice(2);
  const options = { roots: [], json: null, check: false, quiet: false, context: false, selfTest: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--json") options.json = args[++i];
    else if (arg === "--check") options.check = true;
    else if (arg === "--quiet") options.quiet = true;
    else if (arg === "--context") options.context = true;
    else if (arg === "--self-test") options.selfTest = true;
    else if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        "usage: node tools/docs-shape-scan.mjs [paths...] [--json <path>] [--check] [--quiet] [--context] [--self-test]\n",
      );
      return 0;
    } else options.roots.push(arg);
  }
  if (options.roots.length === 0) options.roots.push("docs");

  if (options.selfTest) return selfTest();

  const files = [];
  for (const root of options.roots) walk(root, files);
  files.sort();

  const byFile = [];
  let total = 0;
  const kindTotals = { address: 0, digits: 0 };
  for (const file of files) {
    const hits = scanFile(file);
    if (hits.length === 0) continue;
    total += hits.length;
    for (const hit of hits) kindTotals[hit.kind] += 1;
    byFile.push({ file: toPosix(file), hits });
  }

  if (!options.quiet) {
    for (const entry of byFile) {
      const address = entry.hits.filter((hit) => hit.kind === "address").length;
      const digits = entry.hits.filter((hit) => hit.kind === "digits").length;
      process.stdout.write(`${entry.file}  address ${address}  digit-run ${digits}\n`);
      for (const hit of entry.hits) {
        const shape = SHAPES[hit.kind];
        const unit = hit.kind === "digits" ? "digits" : "chars";
        process.stdout.write(
          `  line ${hit.line}  ${shape.label}  ${hit.length} ${unit}  col ${hit.column}\n`,
        );
        if (options.context) {
          const lines = fs.readFileSync(entry.file, "utf8").split("\n");
          const text = lines[hit.line - 1] ?? "";
          const trimmed = maskLine(text).trim().slice(0, 160);
          process.stdout.write(`    ${trimmed}\n`);
        }
      }
    }
  }
  process.stdout.write(
    `scanned ${files.length} files: ${byFile.length} with hits, address ${kindTotals.address}, digit-run ${kindTotals.digits}, ${total} hits total\n`,
  );

  if (options.json) {
    fs.mkdirSync(path.dirname(options.json), { recursive: true });
    fs.writeFileSync(
      options.json,
      `${JSON.stringify(
        {
          scannedAt: new Date().toISOString(),
          roots: options.roots.map(toPosix),
          scannedFiles: files.length,
          filesWithHits: byFile.length,
          totals: { address: kindTotals.address, digits: kindTotals.digits, hits: total },
          files: byFile.map((entry) => ({
            file: entry.file,
            counts: {
              address: entry.hits.filter((hit) => hit.kind === "address").length,
              digits: entry.hits.filter((hit) => hit.kind === "digits").length,
            },
            hits: entry.hits,
          })),
        },
        null,
        2,
      )}\n`,
    );
    process.stdout.write(`wrote ${toPosix(options.json)} (masked facts only)\n`);
  }

  if (options.check && total > 0) return 1;
  return 0;
}

/**
 * The detector proved on strings built at run time. The source file holds no
 * literal hit - an eleven-digit number here would be a hit in the scanner itself,
 * and the scan is meant to report it.
 */
function selfTest() {
  const at = String.fromCharCode(64);
  const addressSample = ["someone", "example.com"].join(at);
  const digitSample = ["1234", "5678", "901"].join("");
  const separatedSample = ["1234", "5678", "901"].join(" ");
  const scaleSample = `shot${at}2x.png`;
  const checks = [
    ["address detected", findShapes(addressSample, "t").length === 1],
    ["address kind", findShapes(addressSample, "t")[0]?.kind === "address"],
    ["digit run detected", findShapes(digitSample, "t").length >= 1],
    ["digit run kind", findShapes(digitSample, "t")[0]?.kind === "digits"],
    ["separated digits cleared", findShapes(separatedSample, "t").length === 0],
    ["asset scale not an address", findShapes(scaleSample, "t").length === 0],
    ["mask leaves no shape", findShapes(maskLine(addressSample), "t").length === 0],
  ];
  let failed = 0;
  for (const [name, ok] of checks) {
    if (!ok) failed += 1;
    process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}\n`);
  }
  process.stdout.write(`self-test: ${checks.length - failed}/${checks.length} passed\n`);
  return failed === 0 ? 0 : 1;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (invokedDirectly) {
  process.exitCode = main(process.argv);
}
