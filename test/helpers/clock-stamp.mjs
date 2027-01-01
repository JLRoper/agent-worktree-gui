// test/helpers/clock-stamp.mjs - a stamp the code reads from the clock, written as the clock the TEST reads.
//
// WHY THIS EXISTS (row 1836, found by row 1824's landing). The panel names a cut from the clock:
// lib/project-turnover.js `turnoverNameFor` builds `<YYYYMMDD>_<HHMM>_<ticket>_<phrase>` out of `new Date()` at the
// moment of the cut. A fixture that pins the calendar in its expected value - a regex that spells the year and
// leaves the month and day to wildcards - is green only while that year is the year. On 2027-01-01
// `npm run test:changed`, the gate every landing in this repo runs, went red for a tree it had just created, and
// every landing after it paid for a red that named a file its diff never touched.
//
// THE RULE. An expectation that names a clock-stamped value is built from the same clock, over the operation's OWN
// window: the test reads the clock before the cut, reads it again after, and the stamp must be one of the minutes in
// between. That is STRICTER than the pin it replaces - the old one checked a year and this one checks the minute -
// and it cannot drift, because a slow machine only widens the window by the minutes the operation really took.
//
// THE SCAN (same row). `pinnedYears` reads a fixture's text and answers every place a literal calendar year is
// followed by a wildcard for the rest of the same token. That is the exact shape that went red: the year is fixed,
// the clock's part is a wildcard, so the fixture can only match one year. It reads a literal year as text rather
// than through a pattern of its own, so this file is scanned by the same rule it applies and carries no exemption.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const MINUTE_MS = 60_000;

// A window wider than this is not a clock question: an operation that took five minutes left its minute for other
// reasons, and a fixture that accepted it would be accepting anything.
export const MAX_WINDOW_MINUTES = 5;

const pad = (n) => String(n).padStart(2, "0");

/** The stamp `turnoverNameFor` writes, from the instant it would have read. Local parts, like the code's own. */
export function stampOf(at = new Date()) {
  const when = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(when.getTime())) throw new Error(`stampOf: not a date: ${at}`);
  return `${when.getFullYear()}${pad(when.getMonth() + 1)}${pad(when.getDate())}_${pad(when.getHours())}${pad(when.getMinutes())}`;
}

/**
 * Every minute stamp the clock could have been read at between two reads of it, in order and without repeats.
 *
 * `from` and `to` are `Date.now()` values around the operation under test: the cut reads the clock somewhere in
 * that interval, so the name it made carries one of these minutes. A window that crosses a minute boundary carries
 * two, which is why the caller matches an alternation rather than one literal.
 */
export function stampsBetween(from, to) {
  const start = Number(from);
  const end = Math.max(Number(to), start);
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error(`stampsBetween: not an instant: ${from}..${to}`);
  const first = start - (start % MINUTE_MS);
  const last = end - (end % MINUTE_MS);
  const minutes = Math.round((last - first) / MINUTE_MS) + 1;
  if (minutes > MAX_WINDOW_MINUTES) {
    throw new Error(`stampsBetween: the window is ${minutes} minutes (${new Date(start).toISOString()}..${new Date(end).toISOString()}); ${MAX_WINDOW_MINUTES} is the most a clock-stamped name may span`);
  }
  const stamps = [];
  for (let at = first; at <= last; at += MINUTE_MS) stamps.push(stampOf(new Date(at)));
  return stamps;
}

/**
 * The same window as one regex fragment, grouped so a suffix cannot land inside one alternative:
 * `(?:20270101_0425)`, or `(?:20270101_0425|20270101_0426)` when it crossed a minute. Build the expectation as
 * `new RegExp(`${stampPattern(before, Date.now())}_<ticket>_<phrase>`)`.
 */
export function stampPattern(from, to) {
  return `(?:${stampsBetween(from, to).join("|")})`;
}

const isDigit = (ch) => ch >= "0" && ch <= "9";

// The end of a digit wildcard written at `at`, or -1 when there is none there: `\d`, `\d{4}`, `\w` and `[0-9]`.
function wildcardEnd(text, at) {
  if (text[at] === "\\" && (text[at + 1] === "d" || text[at + 1] === "w")) {
    let end = at + 2;
    if (text[end] === "{") {
      const close = text.indexOf("}", end);
      if (close > end && close - end <= 5) end = close + 1;
    }
    return end;
  }
  if (text.startsWith("[0-9]", at)) return at + 5;
  return -1;
}

// A line that is a comment pins nothing: a fixture may quote the shape it refuses.
function isCommentLine(line) {
  const trimmed = line.trim();
  return trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*");
}

/**
 * Every place in `text` where a literal calendar year is completed by a wildcard: `{ line, year, token }`, one entry
 * per hit, in file order.
 *
 * The shape, in two spellings:
 *   compact   the year and then digits or wildcards with no separator between them, at least one of them a wildcard
 *             (the panel's `YYYYMMDD` stamp prefix);
 *   dashed    the year, a hyphen and then a month or a day, at least one of which is a wildcard (a date prefix).
 * A literal stamp and a literal date are NOT hits: they name a fixture written into the file, and they cannot drift.
 */
export function pinnedYears(text) {
  const src = String(text ?? "");
  const hits = [];
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i + 4 <= src.length; i += 1) {
    const ch = src[i];
    if (ch === "\n") {
      line += 1;
      lineStart = i + 1;
      continue;
    }
    if (ch !== "2" || src[i + 1] !== "0") continue;
    if (i > 0 && isDigit(src[i - 1])) continue;
    if (!isDigit(src[i + 2]) || !isDigit(src[i + 3])) continue;
    const year = src.slice(i, i + 4);

    const stamp = (() => {
      let at = i + 4;
      let wild = false;
      let segment = false;
      for (;;) {
        if (at >= src.length) break;
        if (isDigit(src[at])) {
          at += 1;
          segment = true;
          continue;
        }
        const end = wildcardEnd(src, at);
        if (end < 0) break;
        wild = true;
        segment = true;
        at = end;
      }
      return segment && wild ? at : -1;
    })();

    const dashed = (() => {
      if (src[i + 4] !== "-") return -1;
      let at = i + 4;
      let wild = false;
      for (let pass = 0; pass < 2; pass += 1) {
        if (src[at] !== "-") break;
        at += 1;
        let used = false;
        for (let n = 0; n < 2; n += 1) {
          if (isDigit(src[at])) {
            at += 1;
            used = true;
            continue;
          }
          const end = wildcardEnd(src, at);
          if (end < 0) break;
          wild = true;
          at = end;
          used = true;
        }
        if (!used) break;
      }
      return wild ? at : -1;
    })();

    const end = stamp > 0 ? stamp : dashed;
    if (end < 0) continue;
    const lineEnd = src.indexOf("\n", lineStart);
    const body = src.slice(lineStart, lineEnd < 0 ? src.length : lineEnd);
    if (!isCommentLine(body)) hits.push({ line, year, token: src.slice(i, end) });
    i = end - 1;
  }
  return hits;
}

/** One sentence for a hit, as a failing assertion should print it. */
export function describePinnedYear({ line, year, token }) {
  return `line ${line}: ${JSON.stringify(token)} pins the year ${year} and leaves the clock's part to a wildcard`;
}

/** The files a scan reads: every `*.test.js` in `dir`, and the `*.mjs` helpers beside it in `dir/helpers`. */
export function fixtureFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir).sort()) if (name.endsWith(".test.js")) files.push(path.join(dir, name));
  const helpers = path.join(dir, "helpers");
  try {
    for (const name of readdirSync(helpers).sort()) if (name.endsWith(".mjs")) files.push(path.join(helpers, name));
  } catch {
    // A folder with no helpers of its own: nothing to read, and not an error.
  }
  return files;
}

/** `{ files, hits }` for one fixtures folder: the count read, and every pinned year found in it. */
export function scanFixtures(dir) {
  const files = fixtureFiles(dir);
  const hits = [];
  for (const file of files) for (const hit of pinnedYears(readFileSync(file, "utf8"))) hits.push({ file, ...hit });
  return { files: files.length, hits };
}
