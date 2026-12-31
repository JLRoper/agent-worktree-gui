#!/usr/bin/env node
// tools/measure-heap-curve.mjs - the panel's own memory line, read back as a curve (queue row 1680).
//
// WHY THIS EXISTS. The row that asked for a two-hour synthetic soak of a 3.77.5 build was written before the panel
// logged its own memory. It does now: lib/memory-watch.js's `line()` writes one plain sentence every 60 s -
// `memory: rss ... heapUsed ... heapTotal ... external ... arrayBuffers ... largest space <name> <bytes>` - and the
// server appends it as an info line. So the curve a soak was meant to produce already exists in the panel's log, for
// the build the reader actually runs, at no cost. This tool is the reading, and nothing else: it starts no process,
// changes no code, and never writes to the panel.
//
// THE LOG'S SHAPE, because three details make a naive read wrong:
//   * The files are hourly. `server.out.log` holds the current UTC hour; every sibling is named
//     `server.out.log.<YYYYMMDD>T<HHMMSS>Z-<id>` with its ROTATION stamp, and holds the hour BEFORE that stamp -
//     the file rotated at 10:00 holds 09:02 to 09:59. Reading a stamp as the content's start moves every sample an
//     hour late.
//   * The prefix is `HH:MM:SS text` in UTC, with no date and no level token. The date comes from the file.
//   * A restart is not a gap in the line: the sentence repeats with the new process's numbers. Samples are therefore
//     grouped by the panel's own serving line (`... on http://127.0.0.1:<port>`), and a boot with fewer samples than
//     `--min-samples` is listed but never fitted. A curve stitched across a restart is not a curve: rss starts high
//     again at every boot, so a stitched slope invents a sawtooth that is not in any single process.
//
// WHY THE FIT COMES WITH ITS OWN ERROR. heapUsed and rss on this panel are a sawtooth: a build's allocations push
// rss towards 1.3 GB and the collector returns it to about 690 MB. The peak-to-trough amplitude (around 600 MB) is
// an order of magnitude larger than any drift a leak would show over hours, so a slope without a confidence interval
// is a number a reader cannot judge. Every slope here is a least-squares fit with its 95% half-width, plus a
// Theil-Sen median-of-slopes that resists the spikes, plus p05/p50/p95 so the amplitude is visible next to the trend.
// A 30-minute window is fitted too, because the row asked for it - and the interval beside it is what says whether
// that window can tell a leak from a plateau.
//
// READ:
//   node tools/measure-heap-curve.mjs --logs <dir>
//   node tools/measure-heap-curve.mjs --logs <dir> --boot 2026-12-31T04:57:47Z
//   node tools/measure-heap-curve.mjs --logs <dir> --samples docs/metrics/heap-samples.jsonl
// WRITE (one line per sample, plus four summary lines into the series):
//   node tools/measure-heap-curve.mjs --logs <dir> --boot <iso> --samples <file> \
//     --series docs/metrics/panel-series.jsonl --version 3.85.3 --commit <sha> --host shared
// THE LIVE RETAINED READOUT (the maps, not the heap):
//   node tools/measure-heap-curve.mjs --diagnostics http://127.0.0.1:7331
//
// The log directory is an ARGUMENT, never a default: a machine's own folder written into a tracked file is what
// tools/absolute-paths.mjs refuses, and this repository's series and pages are tracked.
import { readdirSync, readFileSync, statSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { appendMeasurement } from "./metric-series.mjs";

const MB = 1024 * 1024;
const HOUR_MS = 3600_000;
const BOOT_LINE = /\bon https?:\/\/127\.0\.0\.1:\d+\s*$/;
const MEMORY_LINE = /^memory: rss (.+?) heapUsed (.+?) heapTotal (.+?) external (.+?) arrayBuffers (.+?)(?: largest space (\S+) (.+))?$/;
const SAMPLE_LINE = /^(\d\d):(\d\d):(\d\d)\s+(.*)$/;
const ROTATED = /^server\.out\.log\.(\d{8})T(\d{6})\d*Z/;

// "1.3 GB", "820 MB", "612 KB", "459 KB", "0 B" - the five shapes formatBytes() emits. A figure that does not parse
// is null, never 0: a hole in the line must stay a hole rather than become a measurement of nothing.
export function parseSize(text) {
  if (text == null) return null;
  const m = /^([\d.]+)\s*(GB|MB|KB|B)$/.exec(String(text).trim());
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return null;
  return value * { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 }[m[2]];
}

// The UTC instant of a line at h:m:s inside a file. A rotated file's content is the hour before its stamp, so the
// base is the stamp minus one hour and the line's own hour is applied to it; a line that lands before the base
// belongs to the next day (the 00:00 rotation holds 23:00 of the day before).
export function instantFor(fileStamp, h, m, s, now = Date.now()) {
  if (!fileStamp) {
    const at = new Date(now);
    const out = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(), h, m, s);
    return out > now + 120_000 ? out - 24 * HOUR_MS : out;
  }
  const base = fileStamp - HOUR_MS;
  let out = new Date(base);
  out = Date.UTC(out.getUTCFullYear(), out.getUTCMonth(), out.getUTCDate(), h, m, s);
  return out < base - 5 * 60_000 ? out + 24 * HOUR_MS : out;
}

function stampOf(name) {
  const m = ROTATED.exec(name);
  if (!m) return null;
  const [, day, hms] = m;
  return Date.UTC(
    Number(day.slice(0, 4)),
    Number(day.slice(4, 6)) - 1,
    Number(day.slice(6, 8)),
    Number(hms.slice(0, 2)),
    Number(hms.slice(2, 4)),
    Number(hms.slice(4, 6)),
  );
}

// Every file, oldest first, with the live tail last so a sample list reads in the order the panel wrote it.
export function logFiles(dir) {
  const names = readdirSync(dir).filter((n) => n === "server.out.log" || n.startsWith("server.out.log."));
  const out = [];
  for (const name of names) {
    const full = path.join(dir, name);
    if (!statSync(full).isFile()) continue;
    const stamp = stampOf(name);
    out.push({ name, full, stamp, live: stamp === null });
  }
  out.sort((a, b) => (a.stamp ?? Number.MAX_SAFE_INTEGER) - (b.stamp ?? Number.MAX_SAFE_INTEGER));
  return out;
}

// Two answers in one pass: the boot markers, and the memory samples each one owns.
export function readSeries(dir, now = Date.now()) {
  const events = [];
  for (const file of logFiles(dir)) {
    const text = readFileSync(file.full, "utf8");
    for (const raw of text.split(/\r?\n/)) {
      const m = SAMPLE_LINE.exec(raw);
      if (!m) continue;
      const at = instantFor(file.stamp, Number(m[1]), Number(m[2]), Number(m[3]), now);
      const body = m[4].trim();
      if (BOOT_LINE.test(body)) {
        events.push({ at, kind: "boot", text: body });
        continue;
      }
      if (!body.startsWith("memory: rss ")) continue;
      const mm = MEMORY_LINE.exec(body);
      if (!mm) continue;
      events.push({
        at,
        kind: "mem",
        rss: parseSize(mm[1]),
        heapUsed: parseSize(mm[2]),
        heapTotal: parseSize(mm[3]),
        external: parseSize(mm[4]),
        arrayBuffers: parseSize(mm[5]),
        space: mm[6] || null,
        spaceSize: parseSize(mm[7]),
        raw: body,
        file: file.name,
      });
    }
  }
  events.sort((a, b) => a.at - b.at);
  const boots = [];
  let current = null;
  for (const event of events) {
    if (event.kind === "boot") {
      current = { bootAt: event.at, samples: [] };
      boots.push(current);
    } else if (current) {
      current.samples.push(event);
    }
  }
  return { boots, all: events.filter((e) => e.kind === "mem") };
}

// Least squares on hours, with the standard error a reader needs to judge the slope. `ci95` is the two-sided
// half-width: a slope smaller than it is not distinguishable from flat by this window.
export function fit(samples, key) {
  const pts = samples.filter((s) => Number.isFinite(s[key])).map((s) => [s.at / HOUR_MS, s[key] / MB]);
  const n = pts.length;
  if (n < 3) return null;
  const t0 = pts[0][0];
  const xs = pts.map((p) => p[0] - t0);
  const ys = pts.map((p) => p[1]);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i += 1) {
    sxx += (xs[i] - mx) ** 2;
    sxy += (xs[i] - mx) * (ys[i] - my);
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let sse = 0;
  for (let i = 0; i < n; i += 1) sse += (ys[i] - (intercept + slope * xs[i])) ** 2;
  const dof = n - 2;
  const sigma = Math.sqrt(sse / dof);
  const se = sigma / Math.sqrt(sxx);
  const t = dof > 60 ? 1.98 : dof > 30 ? 2.0 : 2.05;
  const sorted = [...ys].sort((a, b) => a - b);
  return {
    n,
    slope,
    se,
    ci95: t * se,
    sigma,
    median: quantile(sorted, 0.5),
    p05: quantile(sorted, 0.05),
    p95: quantile(sorted, 0.95),
    min: sorted[0],
    max: sorted[n - 1],
  };
}

export function quantile(sorted, p) {
  if (!sorted.length) return null;
  const k = (sorted.length - 1) * p;
  const f = Math.floor(k);
  const c = Math.min(f + 1, sorted.length - 1);
  return sorted[f] + (sorted[c] - sorted[f]) * (k - f);
}

// The median of every pairwise slope: one spike moves it not at all, which is the point beside a least-squares fit
// that a sawtooth can bend.
export function theilSen(samples, key) {
  const pts = samples.filter((s) => Number.isFinite(s[key])).map((s) => [s.at / HOUR_MS, s[key] / MB]);
  const slopes = [];
  for (let i = 0; i < pts.length; i += 1) {
    for (let j = i + 1; j < pts.length; j += 1) {
      if (pts[j][0] > pts[i][0]) slopes.push((pts[j][1] - pts[i][1]) / (pts[j][0] - pts[i][0]));
    }
  }
  if (!slopes.length) return null;
  slopes.sort((a, b) => a - b);
  return quantile(slopes, 0.5);
}

export function iso(at) {
  return new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function windowOf(samples, minutes) {
  if (!samples.length) return [];
  const end = samples[samples.length - 1].at;
  return samples.filter((s) => s.at >= end - minutes * 60_000);
}

function mb(bytes) {
  return bytes == null ? "?" : (bytes / MB).toFixed(1);
}

function slopeCell(samples, key) {
  const f = fit(samples, key);
  if (!f) return "n/a";
  const ts = theilSen(samples, key);
  return `${f.slope >= 0 ? "+" : ""}${f.slope.toFixed(1)} +/- ${f.ci95.toFixed(1)} (theil ${ts >= 0 ? "+" : ""}${ts.toFixed(1)})`;
}

function printBootTable(boots, minSamples) {
  const lines = [];
  lines.push("boot (UTC)              n   span      rss MB/h (95% CI)                 heapUsed MB/h (95% CI)");
  for (const boot of boots) {
    const s = boot.samples;
    if (!s.length) continue;
    const span = (s[s.length - 1].at - s[0].at) / 60_000;
    const flag = s.length < minSamples ? " (too short to fit)" : "";
    lines.push(
      `${iso(boot.bootAt).padEnd(23)} ${String(s.length).padStart(3)}  ${span.toFixed(0).padStart(4)} min  ` +
        `${slopeCell(s, "rss").padEnd(33)} ${slopeCell(s, "heapUsed")}${flag}`,
    );
  }
  return lines.join("\n");
}

function printBootDetail(label, samples) {
  const lines = [];
  if (!samples.length) return `${label}: no samples`;
  const span = (samples[samples.length - 1].at - samples[0].at) / 60_000;
  lines.push(`\n${label}: n=${samples.length}, ${iso(samples[0].at)} to ${iso(samples[samples.length - 1].at)}, span ${span.toFixed(1)} min, cadence ${(span * 60 / (samples.length - 1)).toFixed(0)} s`);
  for (const key of ["rss", "heapUsed", "external", "arrayBuffers"]) {
    const f = fit(samples, key);
    if (!f) continue;
    lines.push(
      `  ${key.padEnd(12)} slope ${f.slope >= 0 ? "+" : ""}${f.slope.toFixed(2)} MB/h  95% +/-${f.ci95.toFixed(2)}  ` +
        `theil ${(theilSen(samples, key) ?? 0).toFixed(2)}  p05 ${f.p05.toFixed(0)} p50 ${f.median.toFixed(0)} ` +
        `p95 ${f.p95.toFixed(0)}  peak ${f.max.toFixed(0)}  samples ${f.n}`,
    );
  }
  // THE FLOOR AS A TABLE, NOT A SLOPE. Consecutive points of a rolling minimum overlap almost entirely, so a
  // least-squares confidence interval over them is far too narrow to be believed. Non-overlapping blocks are the
  // honest shape: one trough per block, read down the column. A leak makes this column climb; a sawtooth does not.
  const width = 30;
  const blocks = [];
  for (let i = 0; i < samples.length; i += width) blocks.push(samples.slice(i, i + width));
  if (blocks.length > 1) {
    lines.push(`  floor by ${width}-sample block (n per block, rss min/mean, heapUsed min/mean):`);
    for (const block of blocks) {
      const rs = block.map((s) => s.rss).filter(Number.isFinite);
      const hs = block.map((s) => s.heapUsed).filter(Number.isFinite);
      const mins = (v) => (v.length ? (Math.min(...v) / MB).toFixed(0) : "?");
      const means = (v) => (v.length ? (v.reduce((a, b) => a + b, 0) / v.length / MB).toFixed(0) : "?");
      lines.push(
        `    ${iso(block[0].at)} to ${iso(block[block.length - 1].at)}  n=${String(block.length).padStart(2)}  ` +
          `rss ${mins(rs)}/${means(rs)}  heapUsed ${mins(hs)}/${means(hs)}`,
      );
    }
  }
  const peak = samples.reduce((best, s) => (!best || (s.rss ?? 0) > (best.rss ?? 0) ? s : best), null);
  if (peak) lines.push(`  peak ${iso(peak.at)} | ${peak.raw}`);
  for (const first of samples.slice(0, 5)) lines.push(`  first ${iso(first.at)} | ${first.raw}`);
  for (const last of samples.slice(-5)) lines.push(`  last  ${iso(last.at)} | ${last.raw}`);
  return lines.join("\n");
}

function usage(message) {
  if (message) console.error(`measure-heap-curve: ${message}`);
  console.error("usage: node tools/measure-heap-curve.mjs --logs <dir> [--boot <iso>] [--samples <file>] [--series <file> --version <v> --commit <sha> [--host quiet|shared]]");
  console.error("       node tools/measure-heap-curve.mjs --diagnostics http://127.0.0.1:7331 [--series <file> --version <v> --commit <sha> [--host quiet|shared]]");
  process.exit(2);
}

function argOf(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
}

// THE MAPS, NOT THE HEAP. /api/diagnostics answers `retained` as name -> { bytes, count, cap } for the structures the
// server measures, so the bound table in the page can be checked against running state instead of only read in code.
async function fromDiagnostics(url, argv) {
  const response = await fetch(`${url.replace(/\/$/, "")}/api/diagnostics`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`/api/diagnostics answered ${response.status}`);
  const body = await response.json();
  const retained = body.retained || {};
  const names = Object.keys(retained);
  let total = 0;
  console.log(`\nretained structures at ${url} (build ${body.version || "unknown"})`);
  console.log("structure                     bytes      MiB   count   cap");
  for (const name of names) {
    const entry = typeof retained[name] === "number" ? { bytes: retained[name] } : retained[name];
    const bytes = Number(entry.bytes) || 0;
    total += bytes;
    console.log(
      `${name.padEnd(28)} ${String(bytes).padStart(9)} ${mb(bytes).padStart(6)}   ${String(entry.count ?? "-").padStart(5)} ${String(entry.cap ?? "-").padStart(5)}`,
    );
  }
  console.log(`${"total".padEnd(28)} ${String(total).padStart(9)} ${mb(total).padStart(6)}`);
  const memory = body.memory || {};
  console.log(`heap: heapUsed ${memory.heapUsedMB} MB, heapTotal ${memory.heapTotalMB} MB, rss ${memory.rssMB} MB, external ${memory.externalMB} MB, arrayBuffers ${memory.arrayBuffersMB} MB\n`);
  await appendSummary(argv, [
    ["retained.maps.total", Number((total / MB).toFixed(2)), "MiB", 1, `${names.length} structures summed from /api/diagnostics retained, build ${body.version || "unknown"}: the board's rows and the job store are the two that carry weight`],
    ["retained.client-row-prints.bytes", Number((Number(retained["clientRowPrints"]?.bytes) || 0) / MB).toFixed(2), "MiB", Number(retained["clientRowPrints"]?.count) || 1, `clientRowPrints ${retained["clientRowPrints"]?.count ?? "?"} of the ${retained["clientRowPrints"]?.cap ?? "?"} rows erased on the next frame rebase`],
    ["retained.jobs-store.bytes", Number((Number(retained["jobs.store"]) || 0) / MB).toFixed(2), "MiB", 1, "jobs.store: one entry per job card, no in-memory cap (KEEP_JOBS caps the file it persists, not the Map)"],
  ]);
  return 0;
}

// THE COMMAND LINE AS THE SERIES RECORDS IT. The destination pairs describe where the line is going, not what was
// measured, so they are left out; and a drive-letter argument is replaced by <path>, because a tracked JSONL may not
// carry the folder of the machine that wrote it (tools/absolute-paths.mjs refuses it, correctly).
export function toolLine(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (["--series", "--version", "--commit", "--host", "--note"].includes(argv[i])) {
      i += 1;
      continue;
    }
    out.push(/^[A-Za-z]:[\\/]/.test(argv[i]) ? "<path>" : argv[i]);
  }
  return `node tools/measure-heap-curve.mjs ${out.join(" ")}`.trim();
}

async function appendSummary(argv, rows) {
  const series = argOf(argv, "--series");
  if (!series) return;
  const extra = argOf(argv, "--note") || "";
  const version = argOf(argv, "--version");
  const commit = argOf(argv, "--commit");
  const host = argOf(argv, "--host") || "shared";
  if (!version || !commit) usage("--series needs --version and --commit: a number with no build cannot be reproduced");
  for (const [metric, value, unit, samples, note] of rows) {
    const result = appendMeasurement(series, {
      at: new Date().toISOString().replace(/\.\d{3}Z$/, ".000Z"),
      commit,
      version,
      metric,
      value: Number(value),
      unit,
      samples,
      host,
      tool: toolLine(argv),
      note: extra ? `${note} - ${extra}` : note,
    });
    if (!result.ok) {
      console.error(`refused ${metric}: ${result.problems.join("; ")}`);
      process.exitCode = 1;
    } else {
      console.log(`series: appended ${metric} = ${result.line.value} ${result.line.unit}`);
    }
  }
}

async function main(argv) {
  const diagnostics = argOf(argv, "--diagnostics");
  if (diagnostics) return fromDiagnostics(diagnostics, argv);
  const dir = argOf(argv, "--logs");
  if (!dir) usage("--logs is required: the directory holding server.out.log and its rotated siblings");
  if (!existsSync(dir)) usage(`${dir} is not a directory`);
  const minSamples = Number(argOf(argv, "--min-samples") || 20);
  const { boots, all } = readSeries(dir);
  if (!all.length) {
    console.error(`measure-heap-curve: no memory line found in ${dir} - is this the panel's log directory?`);
    return 1;
  }
  console.log(`${all.length} memory line(s) over ${boots.length} boot(s); ${iso(all[0].at)} to ${iso(all[all.length - 1].at)}\n`);
  console.log(printBootTable(boots, minSamples));

  const wanted = argOf(argv, "--boot");
  const chosen = wanted
    ? boots.find((b) => iso(b.bootAt) === wanted.replace(/\.\d{3}Z$/, "Z"))
    : boots.reduce((best, b) => (!best || b.samples.length > best.samples.length ? b : best), null);
  if (!chosen) usage(`--boot ${wanted} names no boot in this log set`);
  console.log(printBootDetail(`boot ${iso(chosen.bootAt)}`, chosen.samples));
  const last30 = windowOf(chosen.samples, 30);
  if (last30.length && last30.length !== chosen.samples.length) {
    console.log(printBootDetail(`boot ${iso(chosen.bootAt)}, last 30 min`, last30));
    const rss30 = fit(last30, "rss");
    const wholeRss = fit(chosen.samples, "rss");
    const wholeHeap = fit(chosen.samples, "heapUsed");
    if (rss30 && wholeRss) {
      const spread = wholeRss.p95 - wholeRss.p05;
      console.log(
        `\nthe 30-minute window's rss slope is +/-${rss30.ci95.toFixed(0)} MB/h at 95%, on a boot whose rss spans ` +
          `${spread.toFixed(0)} MB from p05 to p95: a window this short cannot separate a leak from that sawtooth. ` +
          `The same boot over all ${wholeRss.n} samples reads ${wholeRss.slope.toFixed(1)} +/- ${wholeRss.ci95.toFixed(1)} MB/h.`,
      );
    }
    if (wholeHeap) {
      console.log(`the whole boot's heapUsed slope is ${wholeHeap.slope >= 0 ? "+" : ""}${wholeHeap.slope.toFixed(1)} +/- ${wholeHeap.ci95.toFixed(1)} MB/h over ${wholeHeap.n} samples.`);
    }
  }

  const samplesFile = argOf(argv, "--samples");
  if (samplesFile) {
    mkdirSync(path.dirname(path.resolve(samplesFile)), { recursive: true });
    const rows = [];
    for (const boot of boots) {
      boot.samples.forEach((s, i) => {
        rows.push({
          at: iso(s.at),
          boot: iso(boot.bootAt),
          i,
          n: boot.samples.length,
          host: "shared",
          rss: Math.round(s.rss ?? 0),
          heapUsed: Math.round(s.heapUsed ?? 0),
          heapTotal: Math.round(s.heapTotal ?? 0),
          external: Math.round(s.external ?? 0),
          arrayBuffers: Math.round(s.arrayBuffers ?? 0),
          space: s.space,
          spaceSize: Math.round(s.spaceSize ?? 0),
        });
      });
    }
    writeFileSync(samplesFile, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    console.log(`\nsamples: ${rows.length} line(s) written to ${samplesFile}`);
  }

  const summary = [];
  for (const key of ["rss", "heapUsed"]) {
    const f = fit(chosen.samples, key);
    if (!f) continue;
    summary.push([
      `heap.${key === "heapUsed" ? "heap-used" : "rss"}.slope`,
      Number(f.slope.toFixed(2)),
      "MiB/h",
      f.n,
      `boot ${iso(chosen.bootAt)}, ${f.n} samples at 60 s, p05 ${f.p05.toFixed(0)} MB, p50 ${f.median.toFixed(0)} MB, p95 ${f.p95.toFixed(0)} MB, 95% CI +/-${f.ci95.toFixed(1)} MB/h`,
    ]);
    summary.push([
      `heap.${key === "heapUsed" ? "heap-used" : "rss"}.peak`,
      Number(f.max.toFixed(0)),
      "MiB",
      f.n,
      `boot ${iso(chosen.bootAt)}, the largest value among ${f.n} samples at 60 s, against a median of ${f.median.toFixed(0)} MB`,
    ]);
  }
  await appendSummary(argv, summary);
  return 0;
}

if (process.argv[1] && /measure-heap-curve\.mjs$/.test(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => process.exit(code || 0)).catch((err) => {
    console.error(`measure-heap-curve: ${err && err.message ? err.message : err}`);
    process.exit(1);
  });
}
