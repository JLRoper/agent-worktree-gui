#!/usr/bin/env node
// THE PANEL'S NUMBERS AS A SERIES (queue row 1690).
//
// A dozen careful measurements lived only inside report pages, each with its sample count and host state in prose, so
// "is the panel faster than a week ago" meant opening tables and reading them by eye, and a regression between two
// landings stayed invisible until somebody measured again by luck. This file is the machine-readable half of that
// record: one JSON object per line, one line per metric per landing or measurement run, appended and never rewritten.
//
// WHY docs/metrics/panel-series.jsonl. It is versioned with the code, so a clone carries the history; it sits one
// directory away from docs/reports/, the pages every reconstructed line names, so a reader walks from a number to the
// measurement that produced it; one object per line means an append is one write, a merge conflict is one line, and a
// truncated tail loses at most the last line instead of the document. It is NOT under docs/reports/ because this
// host's gitignore hides `reports/` (`~/.config/git/ignore:13`), which would silently drop a new file there.
//
// THE LINE, and every field is required for a reason:
//   at          ISO 8601 UTC. When the measurement ran, not when it was written down.
//   commit      the commit measured (7 to 40 hex). A number with no commit cannot be reproduced.
//   version     the release that carried the commit, so a line answers "which landing".
//   metric      a dotted lower-case name, the series key: snapshot.build.p50, state.read.p95, spawn.start.gitChildren.
//   value       a finite number. Strings and nulls are refused: this file is for comparing.
//   unit        ms, bytes, MiB, count. A value with no unit cannot be compared with the next one.
//   samples     a whole number >= 1, or null WITH samplesWhy: a metrics line without a sample count is a rumour with a
//               timestamp, so a line that cannot state one has to say why (a single read, a boot-log maximum, ...).
//   samplesWhy  the why-not. Refused when samples is a number, because then it describes nothing.
//   host        "quiet" or "shared". 928 ms under load and 928 ms on an idle box are different claims.
//   tool        the command and arguments that produced the value. A report page may be quoted here when the line is
//               reconstructed, and then the page is named in `source` as well.
//   note        optional, one sentence on what the number was measured on: the panel, its board size, the arm's shape.
//               A value whose fixture is unknown cannot be compared with the next one, and the fixture is the part no
//               field above carries.
//   reconstructed  true on a line transcribed from a report page instead of produced by a tool.
//   source      the report page a reconstructed line came from, plus whatever the page says about its own clock. A
//               reconstructed line without a page is refused.
//
// READ:
//   node tools/metric-series.mjs --metric snapshot.build.p50
//   node tools/metric-series.mjs --metric state.read.p95 --last 3 --file <series>
//   node tools/metric-series.mjs --list
// WRITE (a writer imports appendMeasurement; a person transcribing a page uses the CLI):
//   node tools/metric-series.mjs --append '{"at":"...","commit":"...", ... }'
//
// The writer is tools/measure-snapshot-phases.mjs (--series <file>), which appends what its own run measured.
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SERIES_DEFAULT = fileURLToPath(new URL("../docs/metrics/panel-series.jsonl", import.meta.url));
export const METRIC_NAME = /^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/;
export const COMMIT_ID = /^[0-9a-f]{7,40}$/;
export const RELEASE = /^v?\d+\.\d+\.\d+$/;
export const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
export const UNIT_NAME = /^[A-Za-z%][A-Za-z0-9%/]{0,15}$/;
export const HOST_STATES = ["quiet", "shared"];
export const FIELDS = ["at", "commit", "version", "metric", "value", "unit", "samples", "samplesWhy", "host", "tool", "reconstructed", "source"];

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const blank = (v) => v == null || (typeof v === "string" && v.trim() === "");

// THE REFUSALS, each one naming the field and the rule. Returned as a list rather than thrown so a caller can print
// every problem with one line instead of fixing them one run at a time.
export function validateLine(line) {
  if (!isObject(line)) return ["the line is not a JSON object"];
  const problems = [];
  const show = (v) => (typeof v === "string" ? `"${v}"` : JSON.stringify(v));

  if (blank(line.at)) problems.push("at: missing - an ISO 8601 UTC timestamp is required, e.g. 2026-12-31T06:45:00.000Z");
  else if (typeof line.at !== "string" || !ISO_UTC.test(line.at) || Number.isNaN(Date.parse(line.at))) {
    problems.push(`at: ${show(line.at)} is not an ISO 8601 UTC timestamp (2026-12-31T06:45:00.000Z)`);
  }

  if (blank(line.commit)) problems.push("commit: missing - a number with no commit cannot be reproduced");
  else if (typeof line.commit !== "string" || !COMMIT_ID.test(line.commit)) {
    problems.push(`commit: ${show(line.commit)} is not a git commit id (7 to 40 lowercase hex)`);
  }

  if (blank(line.version)) problems.push("version: missing - the release that carried the commit is required");
  else if (typeof line.version !== "string" || !RELEASE.test(line.version)) {
    problems.push(`version: ${show(line.version)} is not a <major>.<minor>.<patch> release`);
  }

  if (blank(line.metric)) problems.push("metric: missing - the dotted name the series is keyed by is required");
  else if (typeof line.metric !== "string" || !METRIC_NAME.test(line.metric)) {
    problems.push(`metric: ${show(line.metric)} is not a dotted lower-case name like snapshot.build.p50`);
  }

  if (line.value == null) problems.push("value: missing - a line without a value is not a measurement");
  else if (typeof line.value !== "number" || !Number.isFinite(line.value)) {
    problems.push(`value: ${show(line.value)} is not a finite number`);
  }

  if (blank(line.unit)) problems.push("unit: missing - ms, bytes, MiB or count: a value with no unit cannot be compared");
  else if (typeof line.unit !== "string" || !UNIT_NAME.test(line.unit)) {
    problems.push(`unit: ${show(line.unit)} is not a short unit name (ms, bytes, MiB, count)`);
  }

  const hasCount = line.samples != null;
  if (!hasCount && blank(line.samplesWhy)) {
    problems.push(
      "samples: missing - a metrics line without a sample count is a rumour with a timestamp; write the count, or samples:null with samplesWhy saying why it cannot be stated",
    );
  } else if (hasCount && (typeof line.samples !== "number" || !Number.isInteger(line.samples) || line.samples < 1)) {
    problems.push(`samples: ${show(line.samples)} is not a whole number of at least 1`);
  }
  if (hasCount && line.samplesWhy != null && !blank(line.samplesWhy)) {
    problems.push(`samplesWhy: ${show(line.samplesWhy)} is set on a line that has a sample count - the why-not belongs to a line with no count`);
  }
  if (!hasCount && line.samplesWhy != null && typeof line.samplesWhy !== "string") {
    problems.push("samplesWhy: is not a sentence");
  }

  if (blank(line.host)) problems.push('host: missing - say whether the host was "quiet" or "shared"');
  else if (!HOST_STATES.includes(line.host)) problems.push(`host: ${show(line.host)} is neither "quiet" nor "shared"`);

  if (blank(line.tool)) problems.push("tool: missing - name the command and arguments that produced the value");
  else if (typeof line.tool !== "string") problems.push("tool: is not a command line");

  if (line.note != null && (typeof line.note !== "string" || blank(line.note))) {
    problems.push(`note: ${show(line.note)} is not a sentence - leave it out rather than leave it empty`);
  }

  if (line.reconstructed != null && typeof line.reconstructed !== "boolean") {
    problems.push(`reconstructed: ${show(line.reconstructed)} is not true or false`);
  }
  const reconstructed = line.reconstructed === true;
  if (reconstructed && blank(line.source)) {
    problems.push("source: missing - a reconstructed line names the report page it came from");
  }
  if (reconstructed && !blank(line.source) && !/^[^\s]+\.html?(?:\s|$)/i.test(String(line.source))) {
    problems.push(`source: ${show(line.source)} does not begin with the .html page the number was transcribed from (a note may follow the path)`);
  }
  if (!reconstructed && !blank(line.source)) {
    problems.push(`source: ${show(line.source)} is set on a line that is not reconstructed - a measured line came from its own tool`);
  }
  return problems;
}

// THE CANONICAL LINE. Keys in one order so the file is greppable and a diff is one line; a null `source` and a null
// `samplesWhy` are left out rather than stored as noise, and `reconstructed` is always written so a measured line says
// so out loud.
export function makeLine(fields = {}) {
  const line = {
    at: fields.at,
    commit: fields.commit,
    version: fields.version,
    metric: fields.metric,
    value: fields.value,
    unit: fields.unit,
    samples: fields.samples == null ? null : fields.samples,
    host: fields.host,
    tool: fields.tool,
    reconstructed: fields.reconstructed === true,
  };
  if (fields.samplesWhy != null) line.samplesWhy = fields.samplesWhy;
  if (fields.note != null) line.note = fields.note;
  if (fields.source != null) line.source = fields.source;
  return line;
}

// APPEND, AND NEVER REWRITE. A file whose last line lost its newline is repaired first, so an append cannot glue two
// objects into one unreadable line. Refusals come back as problems; nothing is written when there is one.
export function appendMeasurement(file, fields) {
  const line = makeLine(fields);
  const problems = validateLine(line);
  if (problems.length) return { ok: false, problems, line };
  const target = path.resolve(file);
  mkdirSync(path.dirname(target), { recursive: true });
  let prefix = "";
  if (existsSync(target) && statSync(target).size > 0) {
    const text = readFileSync(target, "utf8");
    if (!text.endsWith("\n")) prefix = "\n";
  }
  appendFileSync(target, `${prefix}${JSON.stringify(line)}\n`);
  return { ok: true, problems: [], line };
}

// READ: every non-blank line parsed, and a bad line is a problem that names its number rather than a line silently
// skipped. A metrics file with a broken line is a rumour, and a reader that hides it makes the good lines suspect too.
export function loadSeries(file) {
  const target = path.resolve(file);
  const out = { file: target, entries: [], problems: [] };
  if (!existsSync(target)) return out;
  const text = readFileSync(target, "utf8");
  text.split(/\r?\n/).forEach((raw, index) => {
    if (raw.trim() === "") return;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      out.problems.push({ line: index + 1, why: "is not JSON" });
      return;
    }
    const problems = validateLine(parsed);
    if (problems.length) {
      for (const why of problems) out.problems.push({ line: index + 1, why });
      return;
    }
    out.entries.push({ index: index + 1, line: parsed, at: Date.parse(parsed.at) });
  });
  return out;
}

// ONE METRIC, OLDEST TO NEWEST. A metric with two units is refused: ms and bytes in one series cannot be compared, and
// picking either would make the table lie. Ties on `at` keep file order, so a series appended in run order stays that
// way when two landings share a day.
export function seriesFor(entries, metric) {
  const problems = [];
  const mine = entries.filter((e) => e.line.metric === metric);
  const units = [...new Set(mine.map((e) => e.line.unit))];
  if (units.length > 1) problems.push(`${metric} is written in ${units.join(" and ")} - one metric is one unit, so no series can be printed`);
  const ordered = [...mine].sort((a, b) => a.at - b.at || a.index - b.index);
  return { entries: ordered, unit: units[0] || null, problems };
}

const display = (value) => (Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000));
const pad = (text, width, right = false) => (right ? String(text).padStart(width) : String(text).padEnd(width));

// THE TABLE. Oldest first with the landing each line came from, then the last five on their own, because "what did the
// last few landings do" is the question a series is read for. No chart: a reader who wants one reads the JSONL.
export function formatSeries(metric, series, { file = null, last = 5 } = {}) {
  const { entries, unit, problems } = series;
  if (problems.length) return { text: problems.join("\n"), problems };
  if (!entries.length) {
    return {
      text: `metric "${metric}" has no lines in ${file ? path.resolve(file) : "the series"} - nothing has been recorded for it yet`,
      problems: [],
    };
  }
  const rows = entries.map((e) => {
    const l = e.line;
    return [
      pad(l.at, 24),
      pad(display(l.value), 10, true),
      pad(l.unit, 6),
      pad(l.samples == null ? "-" : l.samples, 4, true),
      pad(l.host, 7),
      pad(l.version, 8),
      pad(l.commit.slice(0, 8), 9),
      l.reconstructed ? "reconstructed" : "measured",
    ].join("  ");
  });
  const tail = entries.slice(-Math.max(1, last));
  const tailRows = tail.map((e) => {
    const l = e.line;
    return `  ${pad(l.at, 24)}  ${pad(`${display(l.value)} ${l.unit}`, 12, true)}  n=${pad(l.samples == null ? "-" : l.samples, 4)}  ${pad(l.host, 7)}  ${pad(l.version, 8)}  ${l.commit.slice(0, 8)}  ${l.reconstructed ? "reconstructed" : "measured"}`;
  });
  const sources = entries
    .filter((e) => e.line.reconstructed)
    .map((e) => `  ${pad(e.line.at, 24)}  ${pad(e.line.version, 8)}  ${e.line.source}`);
  // A LINE WITH NO COUNT SAYS WHY, AND THE READER PRINTS THE WHY. A count shown as "-" with no explanation reads as a
  // hole; the sentence is the difference between a measurement and a rumour with a timestamp.
  const whyNot = entries
    .filter((e) => e.line.samples == null)
    .map((e) => `  ${pad(e.line.at, 24)}  ${pad(e.line.version, 8)}  ${e.line.samplesWhy}`);
  // WHAT IT WAS MEASURED ON. The fixture is the half a number cannot carry by itself: 928 ms on the live fleet and
  // 15 ms on a 62-tree sandbox are both true and not comparable, so a line that names its fixture is printed with it.
  const notes = entries
    .filter((e) => e.line.note)
    .map((e) => `  ${pad(e.line.at, 24)}  ${pad(e.line.version, 8)}  ${e.line.note}`);
  const header = `metric ${metric}${unit ? ` (${unit})` : ""} - ${entries.length} line${entries.length === 1 ? "" : "s"}, oldest first${file ? `, from ${path.resolve(file)}` : ""}`;
  const columnHead = `  ${pad("when", 24)}  ${pad("value", 10, true)}  ${pad("unit", 6)}  ${pad("n", 4, true)}  ${pad("host", 7)}  ${pad("version", 8)}  ${pad("commit", 9)}  from`;
  const text = [
    header,
    "",
    columnHead,
    ...rows.map((r) => `  ${r}`),
    "",
    `last ${tail.length} (oldest first)`,
    ...tailRows,
    ...(whyNot.length ? ["", "no sample count, and the why each line gives:", ...whyNot] : []),
    ...(notes.length ? ["", "what each line was measured on:", ...notes] : []),
    ...(sources.length ? ["", "reconstructed from:", ...sources] : []),
  ].join("\n");
  return { text, problems: [] };
}

function parseArgs(argv) {
  const opt = { file: SERIES_DEFAULT, metric: null, last: 5, list: false, append: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") opt.help = true;
    else if (a === "--list") opt.list = true;
    else if (a === "--file") opt.file = argv[++i];
    else if (a === "--metric") opt.metric = argv[++i];
    else if (a === "--last") opt.last = Math.max(1, Number(argv[++i]) || 5);
    else if (a === "--append") opt.append = argv[++i];
    else opt.problem = `unknown argument: ${a}`;
  }
  return opt;
}

const USAGE = [
  "metric series: one JSON object per line, one line per metric per landing",
  "",
  "  node tools/metric-series.mjs --metric <name>   [--file <series.jsonl>] [--last 5]",
  "  node tools/metric-series.mjs --list           [--file <series.jsonl>]",
  "  node tools/metric-series.mjs --append '<json>' [--file <series.jsonl>]",
  "",
  "The series defaults to docs/metrics/panel-series.jsonl.",
].join("\n");

function main() {
  const opt = parseArgs(process.argv.slice(2));
  if (opt.help) {
    console.log(USAGE);
    return 0;
  }
  if (opt.problem) {
    console.log(`metric-series: ${opt.problem}\n\n${USAGE}`);
    return 1;
  }
  if (opt.append != null) {
    let parsed;
    try {
      parsed = JSON.parse(opt.append);
    } catch {
      console.log(`metric-series: refused - the --append argument is not JSON, so nothing was written`);
      return 1;
    }
    const result = appendMeasurement(opt.file, parsed);
    if (!result.ok) {
      console.log(`metric-series: refused, nothing written to ${path.resolve(opt.file)}`);
      for (const why of result.problems) console.log(`  ${why}`);
      return 1;
    }
    console.log(`metric-series: appended ${result.line.metric} = ${result.line.value} ${result.line.unit} at ${result.line.at} to ${path.resolve(opt.file)}`);
    return 0;
  }
  const loaded = loadSeries(opt.file);
  if (loaded.problems.length) {
    console.log(`metric-series: ${path.resolve(opt.file)} cannot be read as a series`);
    for (const p of loaded.problems) console.log(`  line ${p.line} ${p.why}`);
    return 1;
  }
  if (opt.list) {
    if (!loaded.entries.length) {
      console.log(`${path.resolve(opt.file)} holds no lines yet`);
      return 0;
    }
    const names = [...new Set(loaded.entries.map((e) => e.line.metric))].sort();
    console.log(`${names.length} metric${names.length === 1 ? "" : "s"} in ${path.resolve(opt.file)}`);
    for (const name of names) {
      const series = seriesFor(loaded.entries, name);
      const newest = series.entries[series.entries.length - 1].line;
      console.log(`  ${pad(name, 30)}  ${pad(series.entries.length, 3, true)} line${series.entries.length === 1 ? " " : "s"}  newest ${display(newest.value)} ${newest.unit} at ${newest.at} (${newest.version})`);
    }
    return 0;
  }
  if (!opt.metric) {
    console.log(`metric-series: name a metric with --metric, or use --list\n\n${USAGE}`);
    return 1;
  }
  const series = seriesFor(loaded.entries, opt.metric);
  const out = formatSeries(opt.metric, series, { file: opt.file, last: opt.last });
  console.log(out.text);
  return 0;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exitCode = main();
