#!/usr/bin/env node
// tools/docs-shape-scan.mjs - the provider-filter shape scanner.
//
// Five merges in this repo died on an HTTP 403 from the content filter, each on a
// fresh session, so the trigger was repo text and not history. Three shapes in a
// file are enough to make the provider refuse the request that carries the file:
//
//   1. address-shaped - a local part, an at-sign, then a dotted domain whose last
//      label is two or more letters.
//   2. naked-number  - eleven or more digits in a row with nothing between them.
//      A run inside a hex token is that token's id, not a number standing alone:
//      a twelve character commit id whose first eleven characters are digits
//      reads as a run to the pattern and is filtered after the match.
//   3. credential    - a credential word (token, secret, password, key and the
//      rest of the family in CREDENTIAL_WORDS), then = or :, then a value. The
//      word must stand alone, so HOST_TOKENS and templateTokens are identifiers
//      and not keys; the value must look like a value, so a placeholder, an env
//      reference or a plain English word is not one.
//
// Printing a hit is the thing that kills the run, so this scanner never does it.
// It prints file, line, kind and length, and with --context a masked copy of the
// line where each hit reads [masked] (a credential keeps its key and shows only
// its value masked). The --json form carries the same masked facts, which is how
// the scrubber and the report read the scan without a hit ever travelling through
// a tool argument, a log or a commit message.
//
// A hit that is justified - a vendored bundle, a hash-asserted render - is
// recorded in the baseline (tools/docs-shape-baseline.json by default) with the
// reason it stays. --check then reports it as justified and fails only on a NEW
// hit, which is what makes the gate passable on a tree that legitimately holds
// some: a gate that is red on a clean tree teaches every worker to ignore it.
// An entry whose line no longer holds its shape is reported stale, so the
// baseline cannot quietly outlive the text it describes.
//
// A JUSTIFIED HIT IS SAID TO BE INHERITED, NOT JUST COUNTED (row 1669). The pool
// below already separated a standing hit from a new one, but the green run only
// printed the count and the red run printed only the new hits - so a worker whose
// landing added one violation saw "new 3" on a page they never touched and had no
// line telling them which two were already on main. The per-file line now reads
// `justified N (inherited)` when N is above zero, a file with new hits also prints
// each inherited hit beside them with the baseline's reason, and one summary line
// names the baseline the standing set comes from. --inherited prints those detail
// lines on a green run too, where the counts alone are the whole answer.
//
// A file a tool writes as DATA is not judged at all, and that is a rule with a
// reason rather than an allow-list entry (see GENERATED_DATA_RULES). A JSON
// report under docs/reports holds records, not prose: its "token" keys name CSS
// design tokens, and the credential rule read 795 of those names as stored
// secrets at 1.199.8 - one file, 97 per cent of the gate's new hits. The rule is
// by path with a JSON parse as its guard, and every run prints the file as "not
// judged" with the reason beside it, so the skip is visible on the output and
// never a quiet exemption.
//
//   node tools/docs-shape-scan.mjs                      scan docs/ and AGENTS.md, print by file and line
//   node tools/docs-shape-scan.mjs docs README.md       scan the given paths instead
//   node tools/docs-shape-scan.mjs --check              exit 1 on a new (unbaselined) hit
//   node tools/docs-shape-scan.mjs --baseline <path>    read another baseline file
//   node tools/docs-shape-scan.mjs --no-baseline        treat every hit as new
//   node tools/docs-shape-scan.mjs --inherited          print each baselined hit with its reason
//   node tools/docs-shape-scan.mjs --json <path>        also write the masked hit list
//   node tools/docs-shape-scan.mjs --self-test          prove the detector on built strings
//
// The detector is exported so the scrubber and any test share this one definition
// of the three shapes: a second copy of it would drift, and the copy that drifts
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
 * Files the scan does not judge, by path, each with the reason it is exempt.
 *
 * The shapes describe PROSE: an address written into a sentence, a naked number
 * in a table, a credential assigned in a snippet. A report a tool writes as JSON
 * is fields, and the words in it are field names. The surface report under
 * docs/reports is the case that forced this rule: 2,353 of its lines are
 * `"token": "<css class>"`, the credential word names a design token, and the
 * rule read 795 long class names as secrets. That is a wrong judgement about the
 * file, not 795 defects to reformat, and a gate that stays red on it teaches
 * every worker to allow-list the file, which is how the absolute-paths gate
 * rotted.
 *
 * The path alone does not decide it - the file must also parse as JSON - so a
 * prose file wearing the name, or a half-written report, is still judged.
 *
 * The rule reaches EVERY JSON file under docs/reports, at any depth, because a
 * report's evidence folder is written by the same kind of tool as the report
 * itself: docs/reports/assets/brain-three-position/results.json is what
 * tools/verify-thinking-stream.mjs writes (46 checks, then results.json), and a
 * one-level pattern left it judged and the gate red on main for 66 digit-runs -
 * every one an epoch-millisecond stamp in a `"at"` field or a `think:<ms>` row id,
 * none of them prose, and none of them scrubbable: the figures rewrite groups a
 * long number in threes, which inside a JSON value stops the file parsing, and a
 * parse is this rule's own guard. A deeper directory is not a different kind of file, so the depth in
 * the path was never what made the rule right.
 */
const GENERATED_DATA_RULES = [
  {
    id: "report-json",
    // docs/reports/<name>.json and docs/reports/<anything>/<name>.json, whether the scan was handed a relative or an absolute path.
    pattern: /(^|\/)docs\/reports\/(?:.+\/)?[^/]+\.json$/,
    reason:
      "machine-generated data: a tool writes JSON records here, so its lines are fields and not the prose the three shapes describe",
  },
];

/**
 * The generated-data rule that exempts a file, or null when the file is judged.
 * The guard on the path rule is a parse: only valid JSON counts as the data a
 * tool writes, so anything else is scanned like any other text file.
 */
export function generatedDataRule(file) {
  const label = toPosix(String(file)).replace(/^\.\//, "");
  const rule = GENERATED_DATA_RULES.find((candidate) => candidate.pattern.test(label));
  if (!rule) return null;
  try {
    JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  return rule;
}

/**
 * The words a credential is written under. Named apart from the pattern so a
 * report and a test can cite the family without re-typing it.
 */
const CREDENTIAL_WORDS = [
  "token",
  "secret",
  "password",
  "passwd",
  "pwd",
  "api[-_ ]?key",
  "apikey",
  "access[-_ ]?key",
  "private[-_ ]?key",
  "client[-_ ]?secret",
  "auth[-_ ]?token",
  "authorization",
  "bearer",
].join("|");

/** A value that names where a secret lives rather than being one. */
const VALUE_REFERENCE = /(?:process\.env|\$\{|\benv\.|os\.environ|\bgetenv\b|\$[A-Za-z_][A-Za-z0-9_]*)/i;

/** A value that is a placeholder: the shape is meant to have been fixed already. */
const VALUE_PLACEHOLDER = /^(?:\[masked\]|\*{2,}|<[^>]*>|\.{3,}|redacted|placeholder|required|none|null|nil|n\/a|true|false|x{3,})$/i;

/**
 * The three shapes, in one place.
 *
 * Every pattern is global, so every use makes a fresh copy with
 * `new RegExp(source, flags)` and never leans on lastIndex. A shape with a
 * `valueGroup` has a value inside its match: that group is what decides whether
 * the match is a hit, and it is the only part masking hides.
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
    // Eleven digits standing on their own. A run glued to a hex letter is part of
    // a commit id or a hex literal and is filtered after the match
    // (isHexTokenPart), so the pattern stays the plain statement of the rule and
    // the filter carries the exception, the way the address shape filters an asset
    // scale name. A token that is all digits is still a number and still a hit.
    source: "(?<![0-9])[0-9]{11,}(?![0-9])",
    flags: "g",
  },
  credential: {
    label: "credential",
    // A credential word standing alone, then = or :, then a value. The negative
    // lookbehind and lookahead keep an operator out of the separator, so `token
    // == x` and `token := x` are not assignments. The value is either quoted or
    // a bare run of value characters; isCredentialValue then decides whether it
    // is a value at all.
    source:
      `(?<![A-Za-z0-9_])(?:${CREDENTIAL_WORDS})(?![A-Za-z0-9_])[\\s"']{0,3}` +
      "[:=](?![=>:])[\\s\"']{0,3}(\"[^\"\\n]{4,}\"|'[^'\\n]{4,}'|[A-Za-z0-9+/=_.~-]{6,})",
    flags: "gi",
    valueGroup: 1,
  },
};

/**
 * True when a credential's value is a value and not prose, a placeholder or a
 * reference. `password = hunter2` and `token: 8f3c...` are hits; `token: splitter`
 * is a sentence, `password: process.env.X` is a pointer, `secret: [masked]` is
 * already masked. A bare word is only accepted at twelve characters or more, the
 * length at which a value stops reading as English.
 */
export function isCredentialValue(raw) {
  const value = String(raw).replace(/^["']|["']$/g, "");
  if (value.length < 4) return false;
  if (VALUE_PLACEHOLDER.test(value)) return false;
  if (VALUE_REFERENCE.test(value)) return false;
  return /[0-9]/.test(value) || value.length >= 12;
}

/** True for the `foo@2x.png` family: an asset scale marker, not an address. */
function isAssetScale(match) {
  const at = match.indexOf("@");
  const domain = at === -1 ? "" : match.slice(at + 1);
  return /^[0-9]+x\./i.test(domain);
}

/**
 * True when a run of digits is part of a hex token rather than a number standing
 * on its own.
 *
 * A short commit id is twelve hex characters, and one whose first eleven
 * characters are digits reads as an eleven digit run to the naked-number
 * pattern. That run is the id, not the phone number the rule exists for, and a
 * report citing it is the record of what was measured: row 1225's reap page
 * carries one such id three times, and the gate read all three as new hits on a
 * page already on main. Four baseline entries retired by this change had already
 * been hand justified with the same reason, that eleven digits inside a hex
 * digest are not a number.
 *
 * The filter is after the match, the way the address shape filters an asset
 * scale name. An all-digit token is still a hit, and so is a run that touches a
 * letter outside the hex alphabet, because neither is a hex token.
 */
function isHexTokenPart(text, index, run) {
  const isHex = (ch) => /[0-9a-fA-F]/.test(ch);
  let start = index;
  let end = index + run.length;
  while (start > 0 && isHex(text[start - 1])) start -= 1;
  while (end < text.length && isHex(text[end])) end += 1;
  const token = text.slice(start, end);
  return token.length > run.length && /[a-fA-F]/.test(token);
}

/**
 * Every hit in a text, with its line and column. A shape with a value group also
 * carries the value's column and length, so masking and a rewrite can address the
 * value alone; the value itself is never part of a hit.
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
      // A digit run glued to a hex letter is a commit id or a hex literal, and
      // the id is the thing the page measured; it is not a naked number.
      if (kind === "digits" && isHexTokenPart(text, match.index, match[0])) continue;
      // A credential's value decides whether the match is a hit at all: a key
      // with a reference, a placeholder or a prose word after it is not one.
      if (shape.valueGroup && !isCredentialValue(match[shape.valueGroup])) continue;
      const before = text.slice(0, match.index);
      const line = before.split("\n").length;
      const lineStart = before.lastIndexOf("\n") + 1;
      const hit = {
        file,
        line,
        column: match.index - lineStart + 1,
        kind,
        length: match[0].length,
      };
      if (shape.valueGroup) {
        const value = match[shape.valueGroup];
        hit.valueColumn = hit.column + match[0].lastIndexOf(value);
        hit.valueLength = value.length;
      }
      hits.push(hit);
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
      // The offset is the entry before the whole string in a replace callback,
      // whether or not the shape carries a value group.
      if (shape.label === "digit-run" && isHexTokenPart(masked, rest[rest.length - 2], match)) return match;
      if (shape.valueGroup) {
        const value = rest[shape.valueGroup - 1];
        if (!isCredentialValue(value)) return match;
        // The key and the separator stay readable; only the value is hidden.
        const mark = /^["']/.test(value) ? `${value[0]}[masked]${value[0]}` : "[masked]";
        return `${match.slice(0, match.lastIndexOf(value))}${mark}`;
      }
      return "[masked]";
    });
  }
  return masked;
}

/**
 * A window of a line safe to print: the whole line is masked first, so no hit
 * anywhere on it can reach the output, and the window is then centred on the
 * marker nearest the hit. A 160-character prefix of a 160,000-character minified
 * line would show neither the hit nor its mask.
 */
function maskedWindow(text, hit) {
  const masked = maskLine(text);
  if (masked.length <= 200) return masked.trim();
  const markers = [];
  for (let at = masked.indexOf("[masked]"); at !== -1; at = masked.indexOf("[masked]", at + 8)) markers.push(at);
  if (markers.length === 0) return masked.slice(Math.max(0, hit.column - 60), hit.column + 120).trim();
  const target = hit.column - 1;
  const nearest = markers.reduce((best, at) => (Math.abs(at - target) < Math.abs(best - target) ? at : best), markers[0]);
  return masked.slice(Math.max(0, nearest - 80), nearest + 100).trim();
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
export function scanFile(file, label = file) {
  const text = fs.readFileSync(file, "utf8");
  return findShapes(text, label);
}

function toPosix(file) {
  return file.split(path.sep).join("/");
}

/**
 * The label a hit and a baseline entry both use: a posix path relative to the
 * repo root when the file is inside it. The scan prints it and the baseline is
 * keyed by it, so the gate reads the same whichever way the root was named.
 */
export function relLabel(file) {
  const absolute = toPosix(path.resolve(file));
  const cwd = toPosix(process.cwd());
  if (absolute === cwd) return ".";
  if (absolute.startsWith(`${cwd}/`)) return absolute.slice(cwd.length + 1);
  return toPosix(file).replace(/^\.\//, "");
}

/** The key a hit and a baseline entry are matched on: path, line and shape. */
export function shapeKey(entry) {
  const label = toPosix(String(entry.path ?? entry.file ?? "")).replace(/^\.\//, "");
  return `${label}#${entry.line}#${entry.shape ?? entry.kind}`;
}

/** Where the justified hits live unless --baseline says otherwise. */
export const BASELINE_PATH = "tools/docs-shape-baseline.json";

/**
 * Read the baseline and the document around it. A missing file is null (every
 * hit is then new); a file that does not parse throws, because a gate that
 * shrugs at a broken baseline reports green on a tree nobody checked.
 */
export function readBaselineDocument(file = BASELINE_PATH) {
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const parsed = JSON.parse(raw);
  const entries = Array.isArray(parsed) ? parsed : parsed.entries;
  if (!Array.isArray(entries)) throw new Error(`${file}: no entries array`);
  const document = Array.isArray(parsed) ? { version: 1, note: "" } : parsed;
  const usable = entries.filter((entry) => entry && entry.path && Number.isInteger(entry.line) && entry.shape);
  return { document, entries: usable };
}

/** The justified hits alone, as readBaselineDocument returns them. */
export function readBaseline(file = BASELINE_PATH) {
  const read = readBaselineDocument(file);
  return read ? read.entries : null;
}

/** Write the baseline back with a new entry list and the rest of its document. */
export function writeBaseline(file, document, entries) {
  const next = { ...document, version: document.version ?? 1, entries };
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
}

function main(argv) {
  const args = argv.slice(2);
  const options = {
    roots: [],
    json: null,
    check: false,
    quiet: false,
    context: false,
    selfTest: false,
    baseline: BASELINE_PATH,
    useBaseline: true,
    inherited: false,
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--json") options.json = args[++i];
    else if (arg === "--check") options.check = true;
    else if (arg === "--quiet") options.quiet = true;
    else if (arg === "--context") options.context = true;
    else if (arg === "--inherited") options.inherited = true;
    else if (arg === "--self-test") options.selfTest = true;
    else if (arg === "--baseline") options.baseline = args[++i];
    else if (arg === "--no-baseline") options.useBaseline = false;
    else if (arg === "--help" || arg === "-h") {
      process.stdout.write(
        "usage: node tools/docs-shape-scan.mjs [paths...] [--json <path>] [--check] [--quiet] [--context] [--inherited] [--baseline <path>] [--no-baseline] [--self-test]\n",
      );
      return 0;
    } else options.roots.push(arg);
  }
  if (options.roots.length === 0) options.roots.push("docs", "AGENTS.md");

  if (options.selfTest) return selfTest();

  const files = [];
  for (const root of options.roots) walk(root, files);
  files.sort();
  // A file the generated-data rule exempts is named on the output and never
  // scanned: the rule's reason travels with the skip, so a reader can see what
  // was not judged and why without opening the baseline.
  const notJudged = [];
  const judgedFiles = [];
  for (const file of files) {
    const rule = generatedDataRule(file);
    if (rule) notJudged.push({ file: relLabel(file), rule: rule.id, reason: rule.reason });
    else judgedFiles.push(file);
  }
  const scannedLabels = new Set(files.map((file) => relLabel(file)));
  const notJudgedLabels = new Set(notJudged.map((entry) => entry.file));

  // One entry justifies one hit: each key holds a pool that the hits consume in
  // order, and whatever is left in the pool describes a line that has moved or
  // changed, so it is stale.
  const pool = new Map();
  for (const entry of (options.useBaseline ? readBaseline(options.baseline) : null) ?? []) {
    const key = shapeKey(entry);
    const bucket = pool.get(key) ?? [];
    bucket.push(entry);
    pool.set(key, bucket);
  }

  const byFile = [];
  const kindTotals = { address: 0, digits: 0, credential: 0 };
  const newHits = [];
  const staleEntries = [];
  let total = 0;
  let justified = 0;
  for (const file of judgedFiles) {
    const label = relLabel(file);
    const hits = scanFile(file, label);
    if (hits.length === 0) continue;
    total += hits.length;
    const entry = { file: label, disk: file, hits: [], justified: 0 };
    for (const hit of hits) {
      kindTotals[hit.kind] += 1;
      const bucket = pool.get(shapeKey(hit));
      const justification = bucket && bucket.shift();
      if (justification) {
        justified += 1;
        entry.justified += 1;
        entry.hits.push({ ...hit, justified: true, reason: justification.reason ?? "" });
      } else {
        newHits.push(hit);
        entry.hits.push({ ...hit, justified: false });
      }
    }
    byFile.push(entry);
  }
  for (const [key, bucket] of pool) {
    for (const entry of bucket) {
      // An entry is stale only when the file it names was scanned: a scan of one
      // file says nothing about the lines of another.
      const label = toPosix(String(entry.path)).replace(/^\.\//, "");
      if (!scannedLabels.has(label)) continue;
      // A file the generated-data rule exempts is not scanned, so nothing here
      // can prove its entry stale; the "not judged" line names the file instead.
      if (notJudgedLabels.has(label)) continue;
      staleEntries.push({ ...entry, key });
    }
  }

  if (!options.quiet) {
    for (const entry of notJudged) {
      process.stdout.write(`${entry.file}  not judged  ${entry.rule}  ${entry.reason}\n`);
    }
    for (const entry of byFile) {
      const counts = { address: 0, digits: 0, credential: 0 };
      for (const hit of entry.hits) counts[hit.kind] += 1;
      const newCount = entry.hits.length - entry.justified;
      // `(inherited)` is what tells a worker the standing hits are not theirs; it
      // is omitted at zero so the long-standing `justified 0  new N` line stays the
      // one every fixture and reader already matches.
      const inheritedMark = entry.justified > 0 ? " (inherited)" : "";
      process.stdout.write(
        `${entry.file}  address ${counts.address}  digit-run ${counts.digits}  credential ${counts.credential}  justified ${entry.justified}${inheritedMark}  new ${newCount}\n`,
      );
      const detail = (hit, lead) => {
        const shape = SHAPES[hit.kind];
        const unit = hit.kind === "digits" ? "digits" : "chars";
        const label = lead === "inherited" ? "inherited line" : "line";
        const reason = lead === "inherited" && hit.reason ? `  ${hit.reason}` : "";
        process.stdout.write(`  ${label} ${hit.line}  ${shape.label}  ${hit.length} ${unit}  col ${hit.column}${reason}\n`);
        if (lead !== "inherited" && options.context) {
          const lines = fs.readFileSync(entry.disk, "utf8").split("\n");
          const text = lines[hit.line - 1] ?? "";
          process.stdout.write(`    ${maskedWindow(text, hit)}\n`);
        }
      };
      // The new hits are the gate's own subject: line, shape, length and column,
      // and never a matched value.
      for (const hit of entry.hits.filter((candidate) => !candidate.justified)) detail(hit, "line");
      // The inherited ones are named beside them whenever this file is the reason
      // the gate is red - that is the run whose reader has to tell the two apart -
      // and on any run when --inherited asks for the baseline's audit trail.
      if (entry.justified > 0 && (newCount > 0 || options.inherited)) {
        for (const hit of entry.hits.filter((candidate) => candidate.justified)) detail(hit, "inherited");
      }
    }
    if (justified > 0 && options.useBaseline) {
      const baselineLabel = toPosix(options.baseline);
      const filesWithInherited = byFile.filter((entry) => entry.justified > 0).length;
      const standing = `${justified} hit${justified === 1 ? "" : "s"} in ${filesWithInherited} file${filesWithInherited === 1 ? "" : "s"}`;
      const tail =
        newHits.length > 0
          ? `${standing} ${justified === 1 ? "is" : "are"} inherited from ${baselineLabel} - they were on the base before this tree, and only the ${newHits.length} new hit${newHits.length === 1 ? " above fails" : "s above fail"} the gate`
          : `${standing} ${justified === 1 ? "is" : "are"} inherited from ${baselineLabel} - nothing fails the gate (--inherited prints each with its reason)`;
      process.stdout.write(`inherited: ${tail}\n`);
    }
    if (staleEntries.length > 0) {
      process.stdout.write(`stale baseline entries (${staleEntries.length}): the line no longer holds that shape\n`);
      for (const entry of staleEntries) process.stdout.write(`  ${entry.path}:${entry.line}  ${entry.shape}\n`);
    }
  }
  process.stdout.write(
    `scanned ${files.length} files (${judgedFiles.length} judged, ${notJudged.length} not judged as generated data): ${byFile.length} with hits, address ${kindTotals.address}, digit-run ${kindTotals.digits}, credential ${kindTotals.credential}, ${total} hits total (${justified} justified, ${newHits.length} new, ${staleEntries.length} stale)\n`,
  );

  if (options.json) {
    fs.mkdirSync(path.dirname(options.json), { recursive: true });
    fs.writeFileSync(
      options.json,
      `${JSON.stringify(
        {
          scannedAt: new Date().toISOString(),
          roots: options.roots.map(toPosix),
          baseline: options.useBaseline ? toPosix(options.baseline) : null,
          scannedFiles: files.length,
          judgedFiles: judgedFiles.length,
          notJudged,
          filesWithHits: byFile.length,
          totals: {
            address: kindTotals.address,
            digits: kindTotals.digits,
            credential: kindTotals.credential,
            hits: total,
            justified,
            new: newHits.length,
            stale: staleEntries.length,
          },
          newHits,
          stale: staleEntries.map((entry) => ({ path: entry.path, line: entry.line, shape: entry.shape })),
          files: byFile.map((entry) => ({
            file: entry.file,
            counts: {
              address: entry.hits.filter((hit) => hit.kind === "address").length,
              digits: entry.hits.filter((hit) => hit.kind === "digits").length,
              credential: entry.hits.filter((hit) => hit.kind === "credential").length,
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

  // The gate fails on a hit nobody has justified, and only on that: a hit the
  // baseline explains is the state the tree is meant to be in. A stale entry is
  // reported for pruning and is not a failure.
  if (options.check && newHits.length > 0) return 1;
  return 0;
}

/**
 * The detector proved on strings built at run time. The source file holds no
 * literal hit - an eleven-digit number here would be a hit in the scanner itself,
 * and the scan is meant to report it. The credential samples are built the same
 * way, so this file never carries the thing it hunts.
 */
function selfTest() {
  const at = String.fromCharCode(64);
  const addressSample = ["someone", "example.com"].join(at);
  const digitSample = ["1234", "5678", "901"].join("");
  const separatedSample = ["1234", "5678", "901"].join(" ");
  const hexIdSample = `${digitSample}f`;
  const scaleSample = `shot${at}2x.png`;
  const passwordKey = ["pass", "word"].join("");
  const tokenKey = ["to", "ken"].join("");
  const credentialSample = `${passwordKey} = "corr3ct-horse"`;
  const tokenSample = `${tokenKey}: 8f3c1d2e9a7b`;
  const proseSample = `${tokenKey}: splitter`;
  const referenceSample = `${passwordKey}: process.env.SOMETHING_ELSE`;
  const placeholderSample = `${tokenKey}: [masked]`;
  const comparisonSample = `${tokenKey} == "corr3ct-horse"`;
  const identifierSample = `HOST_TOKENS 34-34`;
  const masked = maskLine(credentialSample);
  const checks = [
    ["address detected", findShapes(addressSample, "t").length === 1],
    ["address kind", findShapes(addressSample, "t")[0]?.kind === "address"],
    ["digit run detected", findShapes(digitSample, "t").length >= 1],
    ["digit run kind", findShapes(digitSample, "t")[0]?.kind === "digits"],
    ["separated digits cleared", findShapes(separatedSample, "t").length === 0],
    ["hex id is not a digit run", findShapes(`tip ${hexIdSample}`, "t").length === 0],
    ["digit run beside a non hex letter is a hit", findShapes(`${digitSample}z`, "t").length === 1],
    ["asset scale not an address", findShapes(scaleSample, "t").length === 0],
    ["mask leaves no shape", findShapes(maskLine(addressSample), "t").length === 0],
    ["credential detected", findShapes(credentialSample, "t").length === 1],
    ["credential kind", findShapes(credentialSample, "t")[0]?.kind === "credential"],
    ["credential value span", findShapes(credentialSample, "t")[0]?.valueLength > 0],
    ["bare token detected", findShapes(tokenSample, "t").length === 1],
    ["prose value cleared", findShapes(proseSample, "t").length === 0],
    ["reference value cleared", findShapes(referenceSample, "t").length === 0],
    ["placeholder value cleared", findShapes(placeholderSample, "t").length === 0],
    ["comparison cleared", findShapes(comparisonSample, "t").length === 0],
    ["identifier key cleared", findShapes(identifierSample, "t").length === 0],
    ["mask hides the value", !masked.includes("corr3ct-horse") && masked.includes("[masked]")],
    ["masked credential keeps its key", masked.includes(passwordKey)],
    ["mask leaves no credential", findShapes(masked, "t").length === 0],
    ["credential threshold", isCredentialValue("hunter2") && !isCredentialValue("splitter")],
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
