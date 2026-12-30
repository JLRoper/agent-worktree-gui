#!/usr/bin/env node
// WHAT A CLICK, A KEYSTROKE AND A READ ACTUALLY COST ON THIS PANEL, measured rather than judged.
//
// The row this answers (1648) was decided with one word: MEASURE FIRST. The responsiveness initiative carries five
// waves and its claim - 100x on interaction latency - has never been put against a clock, so nothing says which of
// those waves still matter. This file is the clock. Report mode changes no product code and asserts nothing: it prints
// a table, writes a JSON payload on request, and exits 0. `--gate` is the one mode that judges, and the three
// thresholds it judges against live in this file (`GATE_THRESHOLDS` below) so a target change is one edit.
//
// WHAT IT MEASURES, in three parts:
//
//   1. THE READS a surface makes, five samples each, with bytes: /api/state, /api/jobs, /api/assistant/queue with and
//      without `done=`, the search in both scopes, and the turn handle's read. Each read is timed twice: COLD, on a
//      query string the read cache has never answered (a cache miss, so the handler really runs), and WARM, on the
//      plain URL. On the sandbox the FIRST plain read after boot is recorded separately, because that is the only
//      moment a fresh process pays every parse at once.
//   2. THE INTERACTIONS, in a real browser at 1440x900, on a sandbox panel of THIS checkout: the Ctrl+P focus walk,
//      Ctrl+Q into the search box, the first result after three characters, one ArrowDown step, Ctrl+Enter's reply
//      chord landing the caret in a reply box, a tab switch, and the approvals dock drawing a row. Every one carries
//      a Performance mark taken at the input event itself and closed after two painted frames, so the number is
//      input-to-paint rather than input-to-handler.
//   3. THE PANEL'S OWN SELF-REPORT from GET /api/diagnostics: the slow synchronous phase ring (count, max, and every
//      entry seen during the arm), the event-loop lag summary, the heap split, the snapshot build, and the read
//      cache. Diagnostics is polled after EVERY read sample, so a sample that was slow can be matched to a snapshot
//      build or a commit that finished inside its own window - the difference between "the read is expensive" and
//      "the read waited behind the panel's own synchronous work".
//
// WHAT REPORT MODE IS NOT: a fix, or a pass/fail. It never writes to the reader's panel: the live arm is GETs only,
// and every interaction runs on a sandbox panel on its own free port over a COPY of the store named by --state. It
// never touches server.js, lib/jobs.js, routes/jobs.js or a page file; rows 1639 and 1641 own those. Report mode keeps
// every number it always measured and its exit 0; the gate below is a separate read, never a change to this one.
//
//   node tools/verify-latency.mjs                       # the sandbox arm (reads + interactions), then the live reads
//   node tools/verify-latency.mjs --samples 5 --rounds 3
//   node tools/verify-latency.mjs --no-live             # sandbox only (a box with no panel running)
//   node tools/verify-latency.mjs --no-browser          # reads and self-report only
//   node tools/verify-latency.mjs --json out.json       # the whole payload, for a report
//   node tools/verify-latency.mjs --profile --profile-out x.cpuprofile   # slice every hold's window out of a V8 profile
//   node tools/verify-latency.mjs --no-probe            # skip the finder's canary (the two deliberate 600 ms blocks)
//   node tools/verify-latency.mjs --keep                # leave the sandbox store and panel behind
//   node tools/verify-latency.mjs --base http://127.0.0.1:7331 --state ~/.wag/state
//   node tools/verify-latency.mjs --gate                # the wave's exit gate: exit 0 only when all three pass
//
// THE GATE (queue row 1686), AND WHAT MOVING THE THRESHOLD INTO THE TOOL FIXES. W17's numbers - loop max <= 250 ms,
// zero stalls over 1 s, every hold >= 500 ms naming a phase - used to live in the wave's TITLE as prose: a worker
// measured them with this file's report arm, quoted them, and an agent decided pass or fail. Two agents reading a
// borderline number can disagree, the panel cannot audit either answer, and a wave that closes on that decision is
// closed on an opinion. `--gate` reads the same panel's own account (GET /api/diagnostics, which carries the sampler's
// loop stats and the hold finder's holds) a few times, judges the three numbers against `GATE_THRESHOLDS` below, and
// answers with its exit code: 0 when all three pass, 1 when one fails, 2 when it refuses to measure at all. Report mode
// is untouched - the same reads, the same payloads, the same exit 0 - because a measurement has to stay a measurement.
//
// THE HOLDS (queue row 1661). Every arm also reports what the panel's hold finder recorded: each gap at or over 500 ms
// with the synchronous phase open when it began, how much of it any phase covered, the sampler's classification and
// CPU, and `finding: true` for one nothing named. `--profile` slices each hold's own window out of a V8 CPU profile and
// prints the frames that burned it, plus how much of the window had no JS sample at all - the label an in-process meter
// cannot give. The canary runs by default on a sandbox: 600 ms inside a named phase has to come back named, and 600 ms
// with nothing wrapped has to come back a finding, which is what keeps `gate.met` from being true over an empty set.
//
// The live panel's URL is read from the panel's own wtgui-hooks/panel file when one exists; --base overrides it and
// --no-live skips it. A browser half needs Playwright; without one it prints the repo's BROWSER-HALF-NOT-RUN sentence
// and the read half still runs.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startPanel } from "./panel-testkit.mjs";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const flag = (name) => argv.includes(`--${name}`);

const SAMPLES = Math.max(1, Number(opt("samples", 5)) || 5);
const ROUNDS = Math.max(1, Number(opt("rounds", 3)) || 3);
const READ_TIMEOUT_MS = Math.max(5_000, Number(opt("read-timeout", 60_000)) || 60_000);
const STATE_DIR = path.resolve(String(opt("state", path.join(os.homedir(), ".wag", "state"))));
const JSON_OUT = opt("json", "");
const KEEP = flag("keep");
const NO_LIVE = flag("no-live");
const NO_BROWSER = flag("no-browser");
// THE CANARY RUNS BY DEFAULT ON A SANDBOX (row 1661): the gate is only worth reading on a panel that has been shown to
// record a block. `--no-probe` is for a run that must not touch the panel at all; on the reader's panel the door is
// refused by name (the panel was not booted with holdProbe) and the canary is not attempted.
const PROBE = !flag("no-probe");
const PROBE_PHASE = "hold-finder probe";
const PROFILE = flag("profile");
const PROFILE_OUT = opt("profile-out", "");
// THREE ARMS AS THE BASELINE TOOK THEM (row 1661): the same panel read again at different uptimes, so an arm's numbers
// describe a panel that has been up and serving, not only the moment it booted. `--arms` and `--arm-gap` are the whole
// shape; the default is one arm with no wait, which is what every earlier run of this tool did.
const ARMS = Math.max(1, Number(opt("arms", 1)) || 1);
const ARM_GAP_S = Math.max(0, Number(opt("arm-gap", 0)) || 0);
const TOKEN = "verify-latency";
const AID = String(opt("assistant", "assistant-3"));
const VIEWPORT = { width: 1440, height: 900 };
// THE COLLISION SWEEP'S OWN ARM (queue row 1681): the sweep that files N row-notices used to hold the loop for seconds,
// and a burst like that is invisible to a read table - it is not a request, it is one synchronous stretch inside the
// panel. `--sweep` plants N records a worker reported (none of them filed yet) in the sandbox's collision book, asks ONE
// sweep through POST /api/collisions {op:"sweep"}, and reads the hold finder's own account of it; a second, identical
// sweep that has nothing left to file is the control. The count the route answers with is the outcome proof: the same
// N rows have to be filed after the fix as before it.
const SWEEP = flag("sweep");
const SWEEP_ROWS = Math.max(1, Number(opt("sweep-rows", 41)) || 41);
// `--sweep-only` boots the sandbox and runs the sweep arm alone: the read table is 40 requests and 40 diagnostics reads,
// and every diagnostics read can rebuild a snapshot, which is noise a burst measurement does not want to carry.
const SWEEP_ONLY = flag("sweep-only");


const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slash = (p) => String(p || "").replace(/\\/g, "/");
const round = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const say = (line = "") => console.log(line);

function pct(list, p) {
  const s = [...list].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  return round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
}
const median = (list) => pct(list, 50);
const worst = (list) => (list.length ? round(Math.max(...list)) : null);
const wave = (list) => (list.length ? round(Math.max(...list) - Math.min(...list)) : null);

// The reader's panel names its own URL in the hooks folder the board writes. A worktree's git common dir is the
// primary checkout's .git, so the file resolves from anywhere in the project.
function liveUrl() {
  try {
    const common = execFileSync("git", ["-C", slash(ROOT), "rev-parse", "--git-common-dir"], { encoding: "utf8", windowsHide: true }).trim();
    const file = path.resolve(ROOT, common, "wtgui-hooks", "panel");
    if (existsSync(file)) {
      const url = readFileSync(file, "utf8").trim();
      if (url) return url;
    }
  } catch {
    /* no git, no panel file: the caller's --base or the default below answers instead */
  }
  return "http://127.0.0.1:7331";
}
const LIVE_BASE = NO_LIVE ? null : String(opt("base", liveUrl())).replace(/\/$/, "");

const version = (() => {
  try {
    return JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  } catch {
    return "unknown";
  }
})();
const head = (() => {
  try {
    return execFileSync("git", ["-C", slash(ROOT), "rev-parse", "--short=8", "HEAD"], { encoding: "utf8", windowsHide: true }).trim();
  } catch {
    return "unknown";
  }
})();

// ---- the gate (queue row 1686) ------------------------------------------------------------------------------------
// THE WAVE'S THREE NUMBERS LIVE HERE, IN THE TOOL, SO THE VERDICT IS REPEATABLE (queue row 1686). W17's exit gate names
// one command - `npm run verify:latency -- --gate` - and the command is this file. What makes the gate machine-checked
// is that the thresholds are here: nothing above or below judges a number, and no agent's reading of "about four
// seconds" decides anything.
//
// ONE PLACE FOR THE TARGET. A threshold that changes is one edit here and nowhere else:
const GATE_THRESHOLDS = Object.freeze({
  // The wave's own number. A keystroke waits behind whatever holds the panel's only thread, and 250 ms is the most a
  // reader may wait before the panel stops feeling instant.
  loopMaxMs: 250,
  // Past a second the panel reads as frozen, so ZERO gaps over one second is the only count that passes.
  stallMs: 1_000,
  // The hold finder's own floor. Every hold it records at or over 500 ms has to name the synchronous phase that held
  // the loop; an unnamed one is a cost nobody can move.
  holdMs: 500,
});

// A GATE THAT READS PASS OFF ONE SAMPLE IS GREEN AND WRONG. Three usable samples is the floor; the gate prints the
// count beside every number so a reader can see what the number rests on, and refuses to pass below it.
const GATE_MIN_SAMPLES = 3;
const GATE_SAMPLES = Math.max(1, Math.floor(Number(opt("gate-samples", 5)) || 5));
const GATE_GAP_MS = Math.max(0, Math.floor(Number(opt("gate-gap", 1_000)) || 0));
const GATE_READ_TIMEOUT_MS = Math.max(1_000, Number(opt("gate-timeout", 10_000)) || 10_000);
// THE HOST IS SHARED WHEN IT IS BUSY WITH OTHER WORK (queue row 1686). This host runs several assistants' trees at
// once, and a stall measured while the box sat at 60% CPU says less about the panel than the same stall on a quiet one.
// The share is read from os.cpus() deltas over the gate's own window - no spawn, no guess - and it rides beside every
// number rather than changing a verdict: a shared host makes the numbers an upper bound, not a failure.
const GATE_SHARED_CPU_PCT = 40;
const GATE = flag("gate");

function cpuCounters() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times || {};
    idle += Number(t.idle) || 0;
    total += (Number(t.user) || 0) + (Number(t.nice) || 0) + (Number(t.sys) || 0) + (Number(t.idle) || 0) + (Number(t.irq) || 0);
  }
  return { idle, total };
}

// Whole-host CPU busy share between two reads of os.cpus(), in percent. Null when the counters did not move: a share
// computed over zero elapsed CPU time is not a measurement, and the gate says "unknown" rather than "quiet".
function hostBusyPct(before, after) {
  const total = after.total - before.total;
  const idle = after.idle - before.idle;
  if (!(total > 0)) return null;
  return Math.max(0, Math.min(100, Math.round((1 - idle / total) * 100)));
}

const asNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

// One read of the panel's own account. GET-only, like the live arm, and bounded by the gate's own timeout rather than
// the report's 60 s one: a wave gate that waits a minute for a dead panel is a gate nobody can use.
//
// IT IS NODE:HTTP, NOT fetch, and the gate mode is the only caller. A gate exits the moment its summary is written, and
// the global fetch dispatcher's keep-alive sockets are still closing at that instant: on this host an exit taken there
// trips a libuv assertion (uv_async_send on a closing handle) and the process dies with a Windows fast-fail status
// instead of the gate's own code. One socket per read, `agent: false`, closed by the answer - so nothing is in flight
// when the exit is taken, and the exit code is the verdict.
//
// `raw` carries the two floors diagSummary does not keep - the sampler's warning threshold and the finder's own floor -
// because the gate has to know them to say whether its numbers mean what the wave's prose meant. They are read off
// this response only; diagSummary and every report-mode payload stay exactly as they were.
function gateSample(base) {
  const t0 = performance.now();
  const at = new Date().toISOString();
  return new Promise((resolve) => {
    let settled = false;
    const answer = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    let url = null;
    try {
      url = new URL("/api/diagnostics", base);
    } catch {
      answer({ at, ms: 0, status: 0, error: `not a URL: ${base}`, diag: null, raw: null });
      return;
    }
    const req = http.get(
      { hostname: url.hostname, port: url.port || 80, path: url.pathname, headers: {}, agent: false, timeout: GATE_READ_TIMEOUT_MS },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let body = null;
          try {
            body = JSON.parse(text);
          } catch {
            body = null;
          }
          const raw = body ? { warnMs: asNumber(body.loopLag?.warnMs), finderFloorMs: asNumber(body.holds?.thresholdMs) } : null;
          answer({ at, ms: round(performance.now() - t0), status: res.statusCode, diag: body ? diagSummary(body) : null, raw });
        });
        res.on("error", (err) => answer({ at, ms: round(performance.now() - t0), status: 0, error: String((err && err.message) || err), diag: null, raw: null }));
      },
    );
    req.on("timeout", () => req.destroy(new Error(`no answer in ${GATE_READ_TIMEOUT_MS} ms`)));
    req.on("error", (err) => answer({ at, ms: round(performance.now() - t0), status: 0, error: String((err && err.message) || err), diag: null, raw: null }));
  });
}

// THE JUDGEMENT, apart from the printing so a test can hand it the samples a panel would have answered. Every number
// carries its own usable-sample count, and a number the panel did not report is never read as a pass. `refusals` are
// the questions the gate will not answer at all (no panel, no hold finder, a sampler that warns above a second, fewer
// than three usable samples): each one is a REFUSED gate, never a green one.
function gateReading(samples, { thresholds = GATE_THRESHOLDS, minSamples = GATE_MIN_SAMPLES } = {}) {
  const answered = samples.filter((s) => s.diag);
  const values = (pick) => samples.map((s) => asNumber(pick(s.diag))).filter((n) => n !== null);
  const loop = values((d) => d?.loop?.maxMs10m);
  const loopLife = values((d) => d?.loop?.maxMs);
  const stalls = values((d) => d?.loop?.stalls);
  const unnamed = values((d) => (d?.holds && d.holds.gate ? d.holds.gate.unnamed : null));
  const warned = samples.map((s) => asNumber(s.raw?.warnMs)).filter((n) => n !== null);
  const floors = samples.map((s) => asNumber(s.raw?.finderFloorMs ?? s.diag?.holds?.thresholdMs)).filter((n) => n !== null);
  const sampling = values((d) => d?.loop?.samples);
  const running = samples.map((s) => s.diag?.loop?.running).filter((v) => typeof v === "boolean");
  const worst = (list) => (list.length ? Math.max(...list) : null);
  const loopMax = worst(loop);
  const stallCount = worst(stalls);
  const unnamedCount = worst(unnamed);
  const numbers = [
    {
      key: "loop",
      // THE TEN-MINUTE MAX IS THE NUMBER, not the lifetime one: lib/loop-lag.js counts a machine suspend in `maxMs`, so
      // a laptop that slept once would keep a gate red for the life of the process. The lifetime value is printed
      // beside it as context, and the panel's uptime is printed with the header, so the basis is never a guess.
      label: "loop max",
      value: loopMax,
      samples: loop.length,
      limit: `<= ${thresholds.loopMaxMs} ms`,
      met: loopMax !== null && loopMax <= thresholds.loopMaxMs,
      note: loopLife.length ? `lifetime ${worst(loopLife)} ms` : "",
    },
    {
      key: "stalls",
      label: "stalls over 1 s",
      value: stallCount,
      samples: stalls.length,
      limit: "== 0",
      met: stallCount !== null && stallCount === 0,
      note: "",
    },
    {
      key: "holds",
      label: `unnamed holds >= ${thresholds.holdMs} ms`,
      value: unnamedCount,
      samples: unnamed.length,
      limit: "== 0",
      met: unnamedCount !== null && unnamedCount === 0,
      note: "",
    },
  ];
  const refusals = [];
  if (!answered.length) {
    refusals.push(`no panel answered /api/diagnostics (${samples.length} read(s) tried)`);
  } else {
    for (const one of numbers) {
      if (one.samples < minSamples) refusals.push(`${one.label} rests on ${one.samples} usable sample(s) of ${samples.length}; ${minSamples} is the floor`);
    }
    const warn = worst(warned);
    if (warn === null) refusals.push("the panel reports no stall warning threshold, so its stall count cannot be read as 'over 1 s'");
    else if (warn > thresholds.stallMs) refusals.push(`the panel's sampler warns at ${warn} ms, so its count is not 'stalls over 1 s'`);
    const floor = worst(floors);
    if (floor === null) refusals.push(`the panel reports no hold finder (the read that would name a ${thresholds.holdMs} ms hold is missing)`);
    else if (floor > thresholds.holdMs) refusals.push(`the panel's hold finder records from ${floor} ms, so it cannot see a ${thresholds.holdMs} ms hold`);
    if (running.length && running.every((v) => v === false)) refusals.push("the panel's loop sampler is not running, so nothing measured the loop");
  }
  const failed = refusals.length ? [] : numbers.filter((n) => !n.met);
  const entry = answered[0]?.diag || null;
  const samplerAdvance = sampling.length > 1 ? sampling[sampling.length - 1] - sampling[0] : 0;
  return {
    numbers,
    refusals,
    failed,
    samplerAdvance,
    panel: entry
      ? { version: entry.version, uptimeSeconds: entry.uptimeSeconds, warnMs: worst(warned), finderFloorMs: worst(floors), samplerSamples: sampling.length ? sampling[sampling.length - 1] : null }
      : null,
  };
}

// THE THREE LINES, THE SUMMARY, AND THE EXIT CODE - one function so the reading and the printing cannot disagree.
function printGate({ base, samples, read, host, windowMs }) {
  const sharedWord = host.shared === null ? "unknown" : host.shared ? "yes" : "no";
  const answered = samples.filter((s) => s.diag).length;
  const panel = read.panel;
  say(`panel     ${base}${panel ? ` - ${panel.version || "unknown version"}, up ${panel.uptimeSeconds ?? "?"} s (the counters below are since that boot)` : " - nothing answered"}`);
  say(`samples   ${samples.length} read(s) ${GATE_GAP_MS} ms apart over ${windowMs} ms, ${answered} answered${read.samplerAdvance ? `, the sampler advanced ${read.samplerAdvance} sample(s)` : ""}`);
  say(`host      shared: ${sharedWord} - ${host.busyPct === null ? "the cpu counters did not move" : `${host.busyPct}% whole-host cpu busy over the window`}; the line is ${GATE_SHARED_CPU_PCT}%`);
  for (const [i, one] of read.numbers.entries()) {
    const value = one.value === null ? "not reported" : `${one.value}${one.key === "loop" ? " ms" : ""}`;
    say(
      `  ${i + 1}  ${one.label.padEnd(24)} ${String(value).padStart(12)}  samples ${one.samples}/${samples.length}  host shared ${sharedWord}  ` +
        `${one.limit.padEnd(9)}  ${one.met ? "PASS" : "FAIL"}${one.note ? `  (${one.note})` : ""}`,
    );
  }
  // THE UNNAMED HOLDS THEMSELVES, so a failing third number is auditable from this output alone:
  const lines = [];
  for (const sample of samples) {
    for (const hold of sample.diag?.holds?.recent || []) {
      if (hold && !hold.named && asNumber(hold.ms) !== null && Number(hold.ms) >= GATE_THRESHOLDS.holdMs && hold.line && !lines.includes(hold.line)) lines.push(hold.line);
    }
  }
  if (lines.length) {
    say(`     ${lines.length} unnamed hold(s) at or over ${GATE_THRESHOLDS.holdMs} ms: no synchronous phase was open when they began`);
    for (const line of lines.slice(0, 5)) say(`     ${line}`);
  }
  if (read.refusals.length) {
    say(`GATE REFUSED - ${read.refusals.join("; ")} - nothing is claimed from ${answered} answered read(s), host shared: ${sharedWord}`);
    return 2;
  }
  if (read.failed.length) {
    const detail = read.failed.map((n) => `${n.label} ${n.value}${n.key === "loop" ? " ms" : ""} (limit ${n.limit})`).join("; ");
    say(`GATE FAIL - ${read.failed.length} of 3 numbers fail: ${detail} - ${samples.length} samples, host shared: ${sharedWord}`);
    return 1;
  }
  const detail = read.numbers.map((n) => `${n.label} ${n.value}${n.key === "loop" ? " ms" : ""} ${n.limit}`).join(", ");
  say(`GATE PASS - all three numbers hold: ${detail} - ${samples.length} samples, host shared: ${sharedWord}`);
  return 0;
}

async function runGate() {
  say(`verify-latency --gate - ${version} at ${head} - ${new Date().toISOString()} - ${os.cpus().length} cpu(s), ${round(os.freemem() / 1e9)} GB free`);
  if (!LIVE_BASE) {
    say("GATE REFUSED - --gate reads a live panel, and --no-live names none; a gate over no panel is green and wrong");
    return 2;
  }
  if (GATE_SAMPLES < GATE_MIN_SAMPLES) {
    say(`GATE REFUSED - --gate-samples ${GATE_SAMPLES} is below the floor of ${GATE_MIN_SAMPLES}: a gate over fewer than ${GATE_MIN_SAMPLES} samples is refused, whatever the numbers say`);
    return 2;
  }
  const before = cpuCounters();
  const started = performance.now();
  const samples = [];
  for (let i = 0; i < GATE_SAMPLES; i += 1) {
    if (i > 0 && GATE_GAP_MS) await sleep(GATE_GAP_MS);
    samples.push(await gateSample(LIVE_BASE));
  }
  const windowMs = Math.round(performance.now() - started);
  const busyPct = hostBusyPct(before, cpuCounters());
  const host = { busyPct, shared: busyPct === null ? null : busyPct >= GATE_SHARED_CPU_PCT };
  return printGate({ base: LIVE_BASE, samples, read: gateReading(samples), host, windowMs });
}

// THE GATE IS A SEPARATE DOOR FROM THE REPORT, and it leaves by it before a single arm is set up: no sandbox, no store
// copy, no browser, no 40-request table. Nothing below this block can run on a gate run, so report mode is byte for
// byte the measurement it was.
if (GATE) {
  const code = await runGate();
  // A summary line truncated by process.exit is a gate nobody can read, so the write is drained first.
  await new Promise((resolve) => process.stdout.write("", resolve));
  process.exit(code);
}

// ---- the store the sandbox is handed --------------------------------------------------------------------------
// NAMED FILES, not the folder: the live state carries hundreds of stale job temp files and journals no read here
// touches, and copying them would only make the copy slow to build. The turn store is jobs.json (lib/assistant/search
// reads the persisted turns from it), so the search and the turn handle answer over the reader's real history.
const SNAPSHOT_FILES = [
  "assistants.json",
  "assistant.json",
  "jobs.json",
  "element.json",
  "clarify-history.json",
  "collisions.json",
  "deliverables.json",
  "permissions-history.json",
  "initiatives.json",
  "waves.json",
  "tree-names.json",
  "held-replies.json",
  "bugs.json",
  "tags.json",
  "links.json",
];

function snapshotStore(from, to) {
  const state = path.join(to, "state");
  mkdirSync(path.join(state, "assistants"), { recursive: true });
  const copied = [];
  for (const name of SNAPSHOT_FILES) {
    const src = path.join(from, name);
    if (!existsSync(src)) continue;
    copyFileSync(src, path.join(state, name));
    copied.push(name);
  }
  const assistants = path.join(from, "assistants");
  for (const id of existsSync(assistants) ? readdirSync(assistants) : []) {
    for (const name of ["queue.json", "settings.json"]) {
      const src = path.join(assistants, id, name);
      if (!existsSync(src)) continue;
      mkdirSync(path.join(state, "assistants", id), { recursive: true });
      copyFileSync(src, path.join(state, "assistants", id, name));
      copied.push(`assistants/${id}/${name}`);
    }
  }
  return { state, copied };
}

// The panel's sentry ends its tick in a sweep of every queue; parked an hour away, a sample is the read rather than
// whatever a background pass was doing. Same rule as tools/measure-panel-reads.mjs.
const QUIESCE_MS = 3_600_000;
function quiesce(stateDir) {
  const patch = (obj) => {
    if (!obj || typeof obj !== "object" || !obj.settings || typeof obj.settings !== "object") return false;
    obj.settings.seconds = QUIESCE_MS / 1000;
    return true;
  };
  for (const file of [path.join(stateDir, "assistant.json"), path.join(stateDir, "assistants.json")]) {
    if (!existsSync(file)) continue;
    try {
      const doc = JSON.parse(readFileSync(file, "utf8"));
      let touched = patch(doc);
      for (const rec of Array.isArray(doc?.assistants) ? doc.assistants : []) touched = patch(rec) || touched;
      if (touched) writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    } catch {
      /* an unreadable copy states nothing; the boot will say so */
    }
  }
  const dir = path.join(stateDir, "assistants");
  for (const id of existsSync(dir) ? readdirSync(dir) : []) {
    const file = path.join(dir, id, "settings.json");
    if (!existsSync(file)) continue;
    try {
      const doc = JSON.parse(readFileSync(file, "utf8"));
      doc.seconds = QUIESCE_MS / 1000;
      writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    } catch {
      /* as above */
    }
  }
}

function readJson(file, dflt) {
  try {
    return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return dflt;
  }
}

// What the store holds, counted from the copy itself, so a table quotes the store it was measured on.
function storeShape(stateDir) {
  const jobs = readJson(path.join(stateDir, "jobs.json"), { jobs: [] });
  const rows = Array.isArray(jobs.jobs) ? jobs.jobs : [];
  const queues = [];
  const dir = path.join(stateDir, "assistants");
  for (const id of existsSync(dir) ? readdirSync(dir) : []) {
    const q = readJson(path.join(dir, id, "queue.json"), { tasks: [] });
    const tasks = Array.isArray(q.tasks) ? q.tasks : [];
    queues.push({ id, rows: tasks.length, done: tasks.filter((t) => String(t.state) === "done").length });
  }
  const bytes = {};
  for (const name of SNAPSHOT_FILES) {
    const file = path.join(stateDir, name);
    if (existsSync(file)) bytes[name] = statSync(file).size;
  }
  const clarify = readJson(path.join(stateDir, "clarify-history.json"), { entries: [] });
  const collisions = readJson(path.join(stateDir, "collisions.json"), { records: [], pairs: [] });
  return {
    jobs: rows.length,
    live: rows.filter((j) => ["running", "queued", "starting"].includes(String(j.status))).length,
    queues,
    clarifyRows: Array.isArray(clarify.entries) ? clarify.entries.length : 0,
    collisionPairs: Array.isArray(collisions.records) ? collisions.records.length : Array.isArray(collisions.pairs) ? collisions.pairs.length : 0,
    bytes,
  };
}

// THE SWEEP FIXTURE (queue row 1681). A sweep files a notice per collision record that nobody has filed yet, so the
// cheapest honest fixture is N records a WORKER reported: `source: "reported"`, no ruling, no `filed` entry. Nothing in
// the fixture needs a repository, a branch or a checkout - the reported pass files each one from the record alone, and
// the row it writes carries the same carriedKey, the same notice flag and the same words the detected path writes.
// Written over the copied book, so the sandbox's own pairs cannot add filings this arm did not ask for.
function sweepFixture(stateDir, rows = 41) {
  const at = new Date().toISOString();
  // THE SIDES EXIST ON DISK. A pair whose trees are gone is a pair the panel SETTLES, and the close it performs is a
  // different burst (row 1668's path) - so a fixture with dangling paths measures the close, not the filing. Real
  // directories keep a control sweep to the thing this arm is about: nothing to file, nothing to close.
  const sides = path.join(path.dirname(stateDir), "sides");
  mkdirSync(sides, { recursive: true });
  const records = [];
  for (let i = 1; i <= rows; i += 1) {
    const id = String(i).padStart(3, "0");
    const sideA = path.join(sides, `sweep-${id}-a`);
    const sideB = path.join(sides, `sweep-${id}-b`);
    mkdirSync(sideA, { recursive: true });
    mkdirSync(sideB, { recursive: true });
    records.push({
      key: `path:${slash(sideA)}|path:${slash(sideB)}`,
      project: "sweep-fixture",
      source: "reported",
      reportedAt: at,
      a: { path: slash(sideA), branch: `sweep-${id}-a`, head: "0123456789abcdef0123456789abcdef01234567" },
      b: { path: slash(sideB), branch: `sweep-${id}-b`, head: "89abcdef0123456789abcdef0123456789abcdef" },
      files: ["lib/shared.js", "server.js"],
      relations: [],
      // THE EVIDENCE IS ALREADY MEASURED, as it is on a board whose records have been swept before: step 4's git probe
      // is a bounded drain of NEW records, and leaving it in the fixture would put one `git` spawn per record inside the
      // window this arm is about (row 1681 measures the FILING burst, not the probe).
      evidence: { at, ok: false, base: null, files: [], error: "the fixture did not measure this pair" },
      filed: {},
      stoodDown: {},
      passes: 0,
    });
  }
  const file = path.join(stateDir, "collisions.json");
  writeFileSync(file, `${JSON.stringify({ version: 1, records }, null, 1)}\n`, "utf8");
  return { file, records: records.length, bytes: statSync(file).size };
}

// ONE ASKED SWEEP, with the hold finder's own account of it. The arm is the route's own door (POST /api/collisions
// {op:"sweep"}), so what is measured is the panel's real tick and not a private call into it. Holds are accrued from the
// diagnostics ring before and after, and only those that BEGAN inside the arm are kept - the ring outlives it.
async function sweepArm({ label, base, headers, rows = null }) {
  const startedAt = new Date().toISOString();
  const armStartedAtMs = Date.parse(startedAt);
  const startDiag = await diagOnce(base, headers);
  const seen = new Map();
  const accrue = (d) => {
    for (const h of d?.holds?.recent || []) {
      const beganAt = Date.parse(h.startedAt);
      if (Number.isFinite(beganAt) && beganAt < armStartedAtMs) continue;
      seen.set(`${h.startedAt}|${h.ms}`, h);
    }
  };
  accrue(startDiag);
  const t0 = performance.now();
  let body = null;
  let status = 0;
  let error = null;
  try {
    const res = await fetch(`${base}/api/collisions`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ op: "sweep" }),
    });
    status = res.status;
    body = await res.json();
  } catch (err) {
    error = String((err && err.message) || err);
  }
  const ms = round(performance.now() - t0);
  const endDiag = await diagOnce(base, headers);
  accrue(endDiag);
  const holdsList = [...seen.values()].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  return {
    label,
    asked: rows,
    status,
    error,
    ms,
    filed: Array.isArray(body?.report?.filed) ? body.report.filed.length : null,
    settled: Array.isArray(body?.report?.settled) ? body.report.settled.length : null,
    escaped: Array.isArray(body?.report?.escalated) ? body.report.escalated.length : null,
    say: String(body?.say || "").trim(),
    startedAt,
    endedAt: new Date().toISOString(),
    holds: {
      floorMs: endDiag?.holds?.thresholdMs ?? startDiag?.holds?.thresholdMs ?? null,
      count: holdsList.length,
      named: holdsList.filter((h) => h.named).length,
      unnamed: holdsList.filter((h) => !h.named).length,
      findings: holdsList.filter((h) => h.finding).length,
      maxMs: holdsList.length ? round(Math.max(...holdsList.map((h) => h.ms))) : null,
      gate: endDiag?.holds?.gate ?? null,
      list: holdsList,
    },
    loop: {
      maxMs: endDiag?.loop?.maxMs ?? null,
      stalls: endDiag?.loop?.stalls ?? null,
    },
    // THE SWEEP'S OWN PHASES, as the arm moved them (queue row 1681): the panel counts every wrapped call per phase, so
    // the count delta is exactly this arm's calls and p50/p95/max are the panel's lifetime figures for that phase.
    phases: (() => {
      const beforePhases = startDiag?.sync?.byPhase || {};
      const afterPhases = endDiag?.sync?.byPhase || {};
      const out = [];
      for (const [name, entry] of Object.entries(afterPhases)) {
        const was = Number(beforePhases[name]?.count || 0);
        const calls = Number(entry?.count || 0) - was;
        if (calls > 0) out.push({ phase: name, calls, p50Ms: entry.p50Ms ?? null, p95Ms: entry.p95Ms ?? null, maxMs: entry.maxMs ?? null });
      }
      return out;
    })(),
    diagnostics: { start: startDiag, end: endDiag },
  };
}


function pickHandle(stateDir) {
  const jobs = readJson(path.join(stateDir, "jobs.json"), { jobs: [] });
  const rows = Array.isArray(jobs.jobs) ? jobs.jobs : [];
  for (const job of rows) {
    if (String(job.status) !== "done") continue;
    const line = (Array.isArray(job.lines) ? job.lines : []).find((l) => l && Number.isFinite(Number(l.lid)));
    if (line) return { handle: `${job.id}:${line.lid}`, jobId: job.id, lid: Number(line.lid) };
  }
  const any = rows.find((job) => (Array.isArray(job.lines) ? job.lines : []).some((l) => l && Number.isFinite(Number(l.lid))));
  if (!any) return null;
  const line = any.lines.find((l) => l && Number.isFinite(Number(l.lid)));
  return { handle: `${any.id}:${line.lid}`, jobId: any.id, lid: Number(line.lid) };
}

// ---- the reads --------------------------------------------------------------------------------------------------
// `nonce` is appended for the cold sample: the read cache keys on the path AND the query (lib/read-cache.js), so a
// never-seen query is a real handler run while the same query twice is the cache's own answer. `who` names the
// surface that makes the read, because a number with no owner is a number nobody can move.
const READS = [
  { id: "state", url: "/api/state", nonce: true, who: "the board's reconnect read and every /api/state poll" },
  { id: "jobs", url: "/api/jobs", nonce: true, who: "the queue panes and the board's status chips" },
  { id: "queue", url: `/api/assistant/queue?assistantId=${AID}`, nonce: true, who: "the Queue tab's full read, no done=" },
  { id: "queue-head", url: `/api/assistant/queue?assistantId=${AID}&head=30`, nonce: true, who: "the Queue tab's warm head (row 1615)" },
  { id: "queue-done", url: `/api/assistant/queue?assistantId=${AID}&done=30`, nonce: true, who: "the archive's first page, done=30" },
  { id: "queue-done-page", url: `/api/assistant/queue?assistantId=${AID}&done=30&before=`, nonce: true, who: "the archive's next page under the cursor (row 1616)" },
  { id: "search-all", url: "/api/assistant/search?q=turn&scope=all&limit=10", nonce: true, who: "the search box with the `mine` chip widened (scope=all), the page's own limit (public/assistant.js:1000)" },
  { id: "search-input", url: "/api/assistant/search?q=turn&scope=input&limit=10", nonce: true, who: "the search box's default: the reader's own input, limit 10 (public/assistant.js:698,1000)" },
  { id: "turn-window", url: "/api/turn/", nonce: true, who: "GET /api/turn/<job>:<lid>, the assistant's own read" },
  { id: "turn-stub", url: "/api/turn/", nonce: true, who: "the reply chord's stub read (Ctrl+Enter waits on it)" },
];

function urlFor(read, { nonce = 0, cursor = null, handle = null } = {}) {
  let url = read.url;
  if (url === "/api/turn/") url = `/api/turn/${encodeURIComponent(handle || "")}${read.id === "turn-stub" ? "?stub=1" : "?before=5&after=5"}`;
  if (url.includes("before=") && url.endsWith("before=")) url += encodeURIComponent(cursor || "");
  if (nonce) url += `${url.includes("?") ? "&" : "?"}probe=${nonce}`;
  return url;
}

async function readOnce(base, url, headers) {
  const t0 = performance.now();
  const at = new Date().toISOString();
  try {
    const res = await fetch(base + url, { headers, signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    const buf = Buffer.from(await res.arrayBuffer());
    return { ms: round(performance.now() - t0), bytes: buf.length, status: res.status, at, endedAt: new Date().toISOString(), text: buf.toString("utf8") };
  } catch (err) {
    return { ms: round(performance.now() - t0), bytes: 0, status: 0, error: String((err && err.message) || err), at, endedAt: new Date().toISOString(), text: "" };
  }
}

// The panel's own account of itself, cut to the fields this row gates on. `recent` is the whole ring it keeps (20),
// which is why the caller accrues it after every sample rather than reading it once at the end.
function diagSummary(d) {
  if (!d || typeof d !== "object") return null;
  const sp = d.syncPhases || {};
  const lag = d.loopLag || {};
  const mem = d.memory || {};
  const hp = d.holds || {};
  return {
    version: d.version || null,
    uptimeSeconds: d.uptimeSeconds ?? null,
    sync: { thresholdMs: sp.thresholdMs ?? null, count: sp.count ?? null, maxMs: sp.maxMs ?? null, byPhase: sp.byPhase || {}, recent: (sp.recent || []).map((e) => ({ phase: e.phase, ms: e.ms, at: e.at })) },
    // THE HOLD FINDER (row 1661): every gap at or over its floor, with the phase open when it began, how much of it
    // any phase covered, and the classification the sampler made. `gate.met` is the exit gate's own statement.
    holds: d.holds
      ? {
          thresholdMs: hp.thresholdMs ?? null,
          findingMs: hp.findingMs ?? null,
          count: hp.count ?? null,
          maxMs: hp.maxMs ?? null,
          named: hp.named ?? null,
          unnamed: hp.unnamed ?? null,
          findings: hp.findings ?? null,
          gate: hp.gate ?? null,
          byPhase: hp.byPhase || {},
          recent: (hp.recent || []).map((h) => ({
            ms: h.ms, at: h.at, startedAt: h.startedAt, phase: h.phase, covered: h.covered, coverageMs: h.coverageMs,
            coveragePct: h.coveragePct, named: h.named, finding: h.finding, kind: h.kind, activity: h.activity,
            cpuPct: h.cpuPct, processCpuPct: h.processCpuPct, gcMs: h.gcMs, line: h.line, mark: h.mark || null,
            marks: h.marks || [], covering: h.covering || [],
          })),
        }
      : null,
    loop: {
      samples: lag.samples ?? null,
      sampleMs: lag.sampleMs ?? null,
      holdMs: lag.holdMs ?? null,
      currentMs: lag.currentMs ?? null,
      maxMs: lag.maxMs ?? null,
      maxMs1m: lag.maxMs1m ?? null,
      maxMs10m: lag.maxMs10m ?? null,
      stalls: lag.stalls ?? null,
      // The kind is the classification the gate is read against (loop-pause, gc-pause, descheduled), so it has to ride
      // in the summary: a hold with no phase and no kind states nothing about what held the loop.
      lastStall: lag.lastStall
        ? { ms: lag.lastStall.ms, at: lag.lastStall.at, activity: lag.lastStall.activity, kind: lag.lastStall.kind, cpuPct: lag.lastStall.cpuPct, processCpuPct: lag.lastStall.processCpuPct, gcMs: lag.lastStall.gcMs }
        : null,
    },
    heap: { heapUsedMB: mem.heapUsedMB ?? null, heapTotalMB: mem.heapTotalMB ?? null, rssMB: mem.rssMB ?? null },
    snapshot: d.snapshot
      ? { lastBuildMs: d.snapshot.lastBuildMs ?? null, lastBuiltAt: d.snapshot.lastBuiltAt ?? null, invalidations: d.snapshot.invalidations ?? null, frameAgeMs: d.snapshot.frameAgeMs ?? null }
      : null,
    readCache: d.readCache ? { hits: d.readCache.hits, misses: d.readCache.misses, stored: d.readCache.stored, held: d.readCache.held, bytesHeld: d.readCache.bytesHeld } : null,
    stream: d.stream ? { clients: d.stream.clients, lastSnapshot: d.stream.lastSnapshot || null } : null,
    slowRequests: (d.slowRequests && d.slowRequests.recent ? d.slowRequests.recent : []).map((r) => ({ route: r.route, ms: r.ms, at: r.at })),
    memoryMB: d.memoryMB ?? null,
  };
}

async function diagOnce(base, headers) {
  const one = await readOnce(base, "/api/diagnostics", headers);
  if (!one.text) return null;
  try {
    return diagSummary(JSON.parse(one.text));
  } catch {
    return null;
  }
}

// Per-phase statistics over every entry the arm saw. The ring is bounded, so the arm polls it after each sample and
// keeps the union: a build that finished between two samples is still counted once.
function phaseStats(entries) {
  const by = {};
  for (const e of entries) {
    const key = e.phase || "?";
    by[key] = by[key] || { phase: key, n: 0, ms: [], };
    by[key].n += 1;
    by[key].ms.push(e.ms);
  }
  return Object.values(by).map((p) => ({
    phase: p.phase,
    n: p.n,
    avgMs: round(p.ms.reduce((a, b) => a + b, 0) / p.n),
    maxMs: worst(p.ms),
    minMs: p.ms.length ? round(Math.min(...p.ms)) : null,
  }));
}

// ---- one read arm -----------------------------------------------------------------------------------------------
// Every sample carries the diagnostics read taken right after it, so a slow sample can be attributed: `overlapped`
// lists the slow phases whose own `at` fell inside the sample's window (sync-timing stamps the entry when the phase
// FINISHES, so an entry inside the window is work that held the loop while the request waited).
async function readArm({ label, base, headers, handle, cold = true, bootFirst = false }) {
  const startedAt = new Date().toISOString();
  // The archive's page cursor is LEARNED, never guessed: the queue-done read answers `queue.page.next`, and that is
  // the only string the route promises to accept. The reads run in table order, so queue-done answers it before
  // queue-done-page is asked.
  let cursor = null;
  const startDiag = await diagOnce(base, headers);
  const seen = new Map();
  // THE HOLDS THE ARM SAW (row 1661). The finder's ring is bounded like the phase ring, so it is accrued after every
  // diagnostics read: a hold that scrolled out between two samples is still counted, and every one is kept with its
  // own line, phase, coverage and classification. Only holds that BEGAN inside this arm are kept - the ring outlives
  // an arm, and re-reading the previous one as this arm's own would report the same hold three times over three arms.
  const holdsSeen = new Map();
  const armStartedAtMs = Date.parse(startedAt);
  const accrue = (d) => {
    for (const e of d?.sync?.recent || []) seen.set(`${e.phase}|${e.at}`, e);
    for (const h of d?.holds?.recent || []) {
      const beganAt = Date.parse(h.startedAt);
      if (Number.isFinite(beganAt) && beganAt < armStartedAtMs) continue;
      holdsSeen.set(`${h.startedAt}|${h.ms}`, h);
    }
  };
  accrue(startDiag);
  // The ring holds 20 entries from BEFORE the arm; only the ones the arm added are the arm's own phases.
  const preArm = new Set((startDiag?.sync?.recent || []).map((e) => `${e.phase}|${e.at}`));
  const out = {};
  let nonce = 0;
  for (const read of READS) {
    const plan = [];
    if (bootFirst) plan.push({ kind: "boot", url: urlFor(read, { cursor, handle }), gap: 300 });
    if (cold) for (let i = 0; i < SAMPLES; i += 1) plan.push({ kind: "cold", url: urlFor(read, { cursor, handle, nonce: (nonce += 1) }), gap: 500 });
    // THE WARM ARM IS A BURST. The read cache keeps an answer for 1000 ms (lib/read-cache.js, per-route TTLs in
    // /api/diagnostics `readCache.routes`), and every real poll is seconds away, so a read one gap apart is a cache
    // MISS wearing the warm arm's name. Five reads 120 ms apart is what a second surface or a burst of keystrokes
    // actually does, and it is the only shape in which the cache's own answer is measurable.
    for (let i = 0; i < SAMPLES; i += 1) plan.push({ kind: "warm", url: urlFor(read, { cursor, handle }), gap: i === 0 ? 400 : 120 });
    const samples = { boot: [], cold: [], warm: [] };
    for (const step of plan) {
      await sleep(step.gap ?? 200);
      const before = new Set(seen.keys());
      const one = await readOnce(base, step.url, headers);
      const d = await diagOnce(base, headers);
      accrue(d);
      const fresh = [...seen.entries()].filter(([k]) => !before.has(k)).map(([, e]) => e);
      const overlapped = fresh.filter((e) => e.at >= one.at && e.at <= one.endedAt);
      samples[step.kind].push({
        ms: one.ms,
        bytes: one.bytes,
        status: one.status,
        at: one.at,
        endedAt: one.endedAt,
        error: one.error || null,
        loopMs: d?.loop?.currentMs ?? null,
        syncCount: d?.sync?.count ?? null,
        freshPhases: fresh.map((e) => ({ phase: e.phase, ms: e.ms, at: e.at })),
        overlapped: overlapped.map((e) => ({ phase: e.phase, ms: e.ms, at: e.at })),
      });
      if (read.id === "queue-done" && one.text) {
        try {
          const body = JSON.parse(one.text);
          const next = body?.queue?.page?.next || null;
          if (next) cursor = next;
        } catch {
          /* a body that is not JSON states nothing about the cursor */
        }
      }
      if (step.kind === "boot" && one.status !== 200) say(`   ${read.id.padEnd(16)} the boot read answered ${one.status} ${one.error || ""}`);
    }
    const pack = (list) => ({
      n: list.length,
      samples: list.map((s) => s.ms),
      median: median(list.map((s) => s.ms)),
      p95: pct(list.map((s) => s.ms), 95),
      max: worst(list.map((s) => s.ms)),
      spread: wave(list.map((s) => s.ms)),
      bytes: list.length ? list[list.length - 1].bytes : null,
      status: list.length ? list[list.length - 1].status : null,
      overBuild: list.filter((s) => s.overlapped.length > 0).length,
      detail: list,
    });
    out[read.id] = { who: read.who, boot: bootFirst ? pack(samples.boot) : null, cold: cold ? pack(samples.cold) : null, warm: pack(samples.warm) };
    const r = out[read.id];
    say(
      `   ${read.id.padEnd(16)} first ${String(r.boot?.median ?? "-").padStart(7)}  cold ${String(r.cold?.median ?? "-").padStart(7)}/p95 ${String(r.cold?.p95 ?? "-").padStart(7)}` +
        `  warm ${String(r.warm.median).padStart(6)}/p95 ${String(r.warm.p95).padStart(6)}  ${String(r.warm.bytes).padStart(8)} B`,
    );
  }
  const endDiag = await diagOnce(base, headers);
  accrue(endDiag);
  const entries = [...seen.values()].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const armEntries = [...seen.entries()].filter(([k]) => !preArm.has(k)).map(([, e]) => e);
  // The arm's holds, in the order they began, with the finder's own gate as the end diagnostics stated it.
  const holdsList = [...holdsSeen.values()].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  const namedHolds = holdsList.filter((h) => h.named);
  const unnamedHolds = holdsList.filter((h) => !h.named);
  return {
    label,
    base,
    startedAt,
    endedAt: new Date().toISOString(),
    cursor,
    reads: out,
    holds: {
      floorMs: endDiag?.holds?.thresholdMs ?? startDiag?.holds?.thresholdMs ?? null,
      count: holdsList.length,
      named: namedHolds.length,
      unnamed: unnamedHolds.length,
      findings: holdsList.filter((h) => h.finding).length,
      maxMs: holdsList.length ? round(Math.max(...holdsList.map((h) => h.ms))) : null,
      gate: endDiag?.holds?.gate ?? null,
      list: holdsList,
    },
    diagnostics: {
      start: startDiag,
      end: endDiag,
      phases: phaseStats(armEntries),
      preArmPhases: preArm.size,
      phaseCountDelta: startDiag && endDiag ? Number(endDiag.sync.count) - Number(startDiag.sync.count) : null,
      entries,
    },
  };
}

// ---- the finder's canary, and the profile that names what it cannot -----------------------------------------------
// THE CANARY IS WHAT KEEPS THE GATE FROM PASSING VACUOUSLY (row 1661). A panel where nothing blocked reports zero
// holds, and "every hold names a phase" is true over an empty set without the finder having seen anything at all. So a
// sandbox is asked to block twice: 600 ms INSIDE a named phase, which has to come back named with that phase, and
// 600 ms with nothing wrapped around it, which has to come back UNNAMED and marked a finding. Both answers are the
// panel's own, read from its diagnostics after the block; a finder that reports neither, or reports the two the same
// way, has not been proved. Only a panel booted with `holdProbe: true` answers the door (404 anywhere else).
async function probeArm({ base, headers }) {
  const post = async (body) => {
    try {
      const res = await fetch(`${base}/api/diagnostics/hold-probe`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* a refusal that is not JSON still carries its status */ }
      return { status: res.status, body: json, text };
    } catch (err) {
      return { status: 0, body: null, text: String((err && err.message) || err) };
    }
  };
  const phased = await post({ ms: 600, phase: PROBE_PHASE });
  const phasedHold =
    (phased.body?.recent || []).find((h) => h.phase === PROBE_PHASE || (h.covering || []).some((c) => c.phase === PROBE_PHASE)) || null;
  const bare = await post({ ms: 600 });
  const bareHold = (bare.body?.recent || []).filter((h) => !h.named).pop() || null;
  const phasedCovering = (phasedHold?.covering || []).find((c) => c.phase === PROBE_PHASE) || null;
  const out = {
    ran: true,
    phased: {
      status: phased.status,
      named: Boolean(phasedHold?.named),
      phase: phasedHold?.phase ?? null,
      // The phase the probe named, whether it was open at the hold's first instant or covered most of it from inside.
      covering: Boolean(phasedCovering),
      ms: phasedHold?.ms ?? null,
      coveragePct: phasedHold?.coveragePct ?? null,
      line: phasedHold?.line ?? null,
    },
    bare: { status: bare.status, named: Boolean(bareHold?.named), finding: Boolean(bareHold?.finding), ms: bareHold?.ms ?? null, line: bareHold?.line ?? null },
  };
  // A hold that began before the probe's phase opened is named by its COVERAGE, not by `phase`, and that is still the
  // finder naming it: the tick's due instant is up to one sampling interval before the block began.
  out.ok = out.phased.named && (out.phased.phase === PROBE_PHASE || out.phased.covering) && !out.bare.named && out.bare.finding;
  return out;
}

// THE PROFILE THAT NAMES WHAT THE FINDER CANNOT (row 1661). The finder says a hold happened and which phase (if any)
// covered it; it cannot say which FUNCTION held the loop. V8's sampling profiler runs on its own thread, so it samples
// the blocked loop where an in-process meter cannot, and each hold's own window can be sliced out of it: the frames that
// burned the time, and how much of the window had no sample at all (a blocked syscall or a descent into the OS leaves
// no JS frame, and that gap is itself the answer).
function inspectorUrlIn(text) {
  const m = /ws:\/\/[^\s]+/.exec(String(text || ""));
  return m ? m[0] : null;
}

async function connectInspector(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let next = 1;
    ws.addEventListener("open", () =>
      resolve({
        send(method, params = {}) {
          const id = next++;
          ws.send(JSON.stringify({ id, method, params }));
          return new Promise((res, rej) => pending.set(id, { res, rej }));
        },
        close: () => ws.close(),
      }),
    );
    ws.addEventListener("error", (e) => reject(new Error(`inspector socket: ${(e && e.message) || "error"}`)));
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(JSON.stringify(msg.error)));
        else res(msg.result);
      }
    });
  });
}

// The profile's clock is the process's own: `startTime` is microseconds on a monotonic origin, so the wall instant the
// profiler was started is what maps a sample onto a hold's ISO window.
function sliceProfile(profile, startedWallMs, holds, intervalUs = 500) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const frameOf = (id) => {
    const cf = nodes.get(id)?.callFrame || {};
    const url = String(cf.url || "").replace(/^.*agent-worktree-gui\//, "").replace(/^node:/, "node:");
    return `${cf.functionName || "(anonymous)"} ${url}:${(cf.lineNumber ?? -1) + 1}`;
  };
  const samples = [];
  let t = profile.startTime;
  for (let i = 0; i < profile.samples.length; i += 1) {
    t += profile.timeDeltas[i] || 0;
    samples.push({ id: profile.samples[i], wallMs: startedWallMs + (t - profile.startTime) / 1000 });
  }
  const top = (fromMs, toMs, limit = 10) => {
    const by = new Map();
    let counted = 0;
    for (const s of samples) {
      if (s.wallMs < fromMs || s.wallMs > toMs) continue;
      counted += 1;
      const k = frameOf(s.id);
      by.set(k, (by.get(k) || 0) + intervalUs / 1000);
    }
    const self = [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([frame, ms]) => ({ frame, ms: round(ms) }));
    return { self, sampledMs: round(counted * (intervalUs / 1000)), top: self[0] ? self[0].frame : null };
  };
  return holds.map((h) => {
    const started = Date.parse(h.startedAt);
    const window = top(started, started + h.ms);
    return {
      ms: h.ms, startedAt: h.startedAt, phase: h.phase ?? null, named: Boolean(h.named),
      mark: h.marks?.[0]?.label ?? null,
      sampledMs: window.sampledMs,
      // The share of the window with no JS sample at all: the loop was inside the OS (a blocking call) or in GC.
      noSampleMs: round(Math.max(0, h.ms - window.sampledMs)),
      top: window.top,
      self: window.self,
    };
  });
}

// ---- the interactions -------------------------------------------------------------------------------------------
// The page half. Every subject is a REAL press or a REAL request, and the measurement is taken in the page: the start
// mark is written by the input event's own capture listener (so the CDP round trip is not in the number), and the end
// mark after two animation frames, so the paint is in it. `long-animation-frame` entries overlapping the window are
// carried beside each number where the browser publishes them.
const INSTALL_START = ({ id, on }) => {
  const key = `lat:${id}:start`;
  window.__lat = window.__lat || {};
  const fire = () => {
    try {
      performance.mark(key);
    } catch {
      /* a page that refused a mark states nothing; __latFired says so */
    }
    window.__latFired = id;
  };
  window.__lat[id] = fire;
  if (on === "keydown") window.addEventListener("keydown", fire, { capture: true, once: true });
  if (on === "click") window.addEventListener("click", fire, { capture: true, once: true });
  return true;
};

const END_MARK = async (id) => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  let ms = null;
  try {
    performance.mark(`lat:${id}:end`);
    performance.measure(`lat:${id}`, `lat:${id}:start`, `lat:${id}:end`);
    const entry = performance.getEntriesByName(`lat:${id}`).pop();
    ms = entry ? Math.round(entry.duration * 10) / 10 : null;
  } catch {
    ms = null;
  }
  const loaf = typeof performance.getEntriesByType === "function" ? performance.getEntriesByType("long-animation-frame") : [];
  const start = (() => {
    try {
      return performance.getEntriesByName(`lat:${id}:start`).pop()?.startTime ?? null;
    } catch {
      return null;
    }
  })();
  const end = start === null ? null : start + (ms || 0);
  const overlapping = loaf.filter((e) => end === null || (e.startTime + e.duration >= start && e.startTime <= end));
  // WHAT THE WINDOW SPENT ITS TIME ON: the page's own resource timings that STARTED inside it. A number with a
  // 5000 ms /api/turn read beside it is the page waiting on the panel, not the page drawing slowly.
  const net =
    start === null
      ? []
      : performance
          .getEntriesByType("resource")
          .filter((e) => e.startTime >= start - 5 && e.startTime <= end + 100 && /\/api\//.test(e.name))
          .map((e) => ({ route: e.name.replace(/^https?:\/\/[^/]+/, "").split("?")[0], at: Math.round((e.startTime - start) * 10) / 10, ms: Math.round(e.duration * 10) / 10 }))
          .slice(0, 8);
  return {
    ms,
    fired: true,
    loaf: overlapping.length,
    blockingMs: overlapping.length ? Math.round(Math.max(...overlapping.map((e) => e.blockingDuration || 0)) * 10) / 10 : 0,
    net,
  };
};

async function startMark(page, id, on) {
  await page.evaluate(INSTALL_START, { id, on });
}

async function fireMark(page, id) {
  await page.evaluate((key) => {
    const fire = window.__lat && window.__lat[key];
    if (typeof fire === "function") fire();
  }, id);
}

async function focusInfo(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    return {
      tag: a ? a.tagName : null,
      activeId: a ? a.id : null,
      cls: a ? String(a.className || "") : null,
      reply: Boolean(a && a.closest && a.closest(".reply-box")),
      search: Boolean(a && a.id === "as-search-q"),
      flash: Boolean(a && (a.classList.contains("flash-focus") || (a.closest && a.closest(".flash-focus")))),
      text: a ? String(a.textContent || "").slice(0, 80) : null,
    };
  });
}

async function oneInteraction(page, id, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return { id, ms: detail.ms, ok: true, ...detail, wallMs: Date.now() - t0 };
  } catch (err) {
    return { id, ms: null, ok: false, why: String((err && err.message) || err).split("\n")[0], wallMs: Date.now() - t0 };
  }
}

async function browserArm({ base, rounds }) {
  const playwright = loadPlaywright();
  if (!playwright) return { ran: false, why: notRun("the interaction arm", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)") };
  const rows = [];
  const notes = [];
  const verdict = await withBrowser(
    async ({ page }) => {
      await page.setViewportSize(VIEWPORT);
      const errors = [];
      page.on("pageerror", (e) => errors.push(String((e && e.message) || e)));
      await page.goto(base, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.waitForSelector("#btn-assistant", { timeout: 60_000 });
      // A bare `a` is the panel's documented way in (public/assistant.js), so the rail opens on the keyboard the way a
      // reader opens it. A rail that did not open leaves the search rows unmeasurable, which the notes say.
      await page.keyboard.press("a");
      await page.waitForSelector("#assistant:not([hidden])", { timeout: 30_000 });
      await page.waitForSelector("#as-chat [data-turn]", { timeout: 60_000 }).catch(() => notes.push("the rail drew no turn row; the search and reply rows may refuse"));
      // LET THE PAGE FINISH ARRIVING. The SSE stream sends its first snapshot of the board (about 1 MB on this store)
      // right after the connection opens, and an interaction measured on top of that apply is the apply's number. The
      // health dot goes green when that stream is connected (public/app.js), so it is the page's own ready signal.
      const settledAt = Date.now();
      await page.waitForSelector("#health.ok", { timeout: 30_000 }).catch(() => notes.push("the health dot never read ok; the settle wait is a plain pause"));
      await page.waitForTimeout(1_500);
      notes.push(`page settled in ${Date.now() - settledAt} ms before the first round`);
      // The filter is the first three characters of a word the NEWEST drawn turn really carries, so the first result
      // belongs to a turn the rail has drawn (a reply chord on an undrawn turn writes nothing by design).
      const filter = await page.evaluate(() => {
        const turn = [...document.querySelectorAll("#as-chat [data-turn]")].pop();
        const text = String(turn?.textContent || "");
        const word = (text.match(/[A-Za-z][A-Za-z0-9]{2,}/g) || []).find((w) => w.length >= 4) || "turn";
        return word.slice(0, 3).toLowerCase();
      });
      notes.push(`search filter "${filter}" (three characters of a word the newest drawn turn carries)`);
      // THE FOCUS WALK NEEDS A LEDGER. Ctrl+P walks the boxes the reader has typed in, and a fresh page has none, so
      // the setup types one character into the board's own prompt field - the same field a reader starts a run from.
      await page.evaluate(() => document.activeElement?.blur?.());
      if (await page.$("#job-prompt")) {
        await page.click("#job-prompt");
        await page.keyboard.type("latency ledger seed");
        await page.evaluate(() => document.activeElement?.blur?.());
        notes.push("focus ledger seeded with one press in #job-prompt");
      } else {
        notes.push("no #job-prompt on the board; the Ctrl+P walk may have no stop to land on");
      }
      for (let r = 1; r <= rounds; r += 1) {
        // ---- 1. Ctrl+P, the focus walk (row 1606) and its flash (row 1613) --------------------------------
        rows.push(
          await oneInteraction(page, "ctrl-p", async () => {
            await page.evaluate(() => document.activeElement?.blur?.());
            await startMark(page, "ctrl-p", "keydown");
            await page.keyboard.press("Control+p");
            await page.waitForFunction(
              () => {
                const a = document.activeElement;
                return Boolean(a && a !== document.body && (a.matches("input,textarea,[contenteditable]") || a.closest("input,textarea,[contenteditable]")));
              },
              { timeout: 10_000 },
            );
            const out = await page.evaluate(END_MARK, "ctrl-p");
            return { ...out, ...(await focusInfo(page)) };
          }),
        );
        // ---- 2. Ctrl+Q, the caret into the search box ------------------------------------------------------
        rows.push(
          await oneInteraction(page, "ctrl-q", async () => {
            await startMark(page, "ctrl-q", "keydown");
            await page.keyboard.press("Control+q");
            await page.waitForFunction(() => document.activeElement && document.activeElement.id === "as-search-q", { timeout: 10_000 });
            const out = await page.evaluate(END_MARK, "ctrl-q");
            return { ...out, ...(await focusInfo(page)) };
          }),
        );
        // ---- 3. the first result after three characters ----------------------------------------------------
        rows.push(
          await oneInteraction(page, "search-3", async () => {
            await page.keyboard.press("Escape");
            await page.keyboard.press("Control+q");
            await page.keyboard.type(filter.slice(0, 2));
            await startMark(page, "search-3", "keydown");
            await page.keyboard.type(filter.slice(2));
            await page.waitForFunction(
              () => {
                const pop = document.getElementById("as-search-pop");
                return Boolean(pop && !pop.hidden && pop.querySelector("[data-search-hit]"));
              },
              { timeout: 30_000 },
            );
            const out = await page.evaluate(END_MARK, "search-3");
            const rows = await page.evaluate(() => document.querySelectorAll("#as-search-pop [data-search-hit]").length);
            return { ...out, rows };
          }),
        );
        // ---- 4. one step: ArrowDown moves the walk one row ------------------------------------------------
        // The popover marks the row it stands on with class `is-current` and `aria-current="true"`; the index it
        // carries is `data-search-hit`. A step is the index changing, which is what a reader sees.
        rows.push(
          await oneInteraction(page, "search-step", async () => {
            const current = () =>
              page.evaluate(() => {
                const row = [...document.querySelectorAll("#as-search-pop [data-search-hit]")].find((h) => h.getAttribute("aria-current") === "true");
                return row ? Number(row.dataset.searchHit) : -1;
              });
            const before = await current();
            await startMark(page, "search-step", "keydown");
            await page.keyboard.press("ArrowDown");
            await page.waitForFunction(
              (was) => {
                const pop = document.getElementById("as-search-pop");
                if (!pop || pop.hidden) return false;
                const row = [...pop.querySelectorAll("[data-search-hit]")].find((h) => h.getAttribute("aria-current") === "true");
                const now = row ? Number(row.dataset.searchHit) : -1;
                return now >= 0 && now !== was;
              },
              before,
              { timeout: 10_000 },
            );
            const out = await page.evaluate(END_MARK, "search-step");
            const at = await current();
            return { ...out, from: before, to: at };
          }),
        );
        // ---- 5. Ctrl+Enter: the reply chord lands the caret in a reply box --------------------------------
        rows.push(
          await oneInteraction(page, "reply-chord", async () => {
            // Back to the row the filter matched first, which is the newest drawn turn, so the chord has an arrow.
            for (let i = 0; i < 4; i += 1) {
              const at = await page.evaluate(() => {
                const row = [...document.querySelectorAll("#as-search-pop [data-search-hit]")].find((h) => h.getAttribute("aria-current") === "true");
                return row ? Number(row.dataset.searchHit) : -1;
              });
              if (at <= 0) break;
              await page.keyboard.press("ArrowUp");
              await page.waitForTimeout(120);
            }
            await startMark(page, "reply-chord", "keydown");
            await page.keyboard.press("Control+Enter");
            await page.waitForFunction(
              () => {
                const a = document.activeElement;
                return Boolean(a && a.closest && a.closest(".reply-box"));
              },
              { timeout: 20_000 },
            );
            const out = await page.evaluate(END_MARK, "reply-chord");
            const box = await page.evaluate(() => {
              const a = document.activeElement;
              const box = a && a.closest ? a.closest(".reply-box") : null;
              return { reply: Boolean(box), handle: box ? /@turn\s+\S+:\d+/.exec(String(box.textContent || ""))?.[0] || null : null, inRail: Boolean(box && box.closest("#as-chat")) };
            });
            if (!box.handle) throw new Error("the reply box took the caret but carries no @turn handle");
            return { ...out, ...box };
          }),
        );
        // ---- 6. a tab switch -------------------------------------------------------------------------------
        rows.push(
          await oneInteraction(page, "tab-switch", async () => {
            // The search popover sits over the tab strip while it is open, and the caret is in a reply box after the
            // chord: Escape there would close the whole rail. So the list is closed the way the reader closes it - the
            // search box takes the caret (Ctrl+Q) and then clears and closes (Escape) - and the tabs are then clear.
            await page.keyboard.press("Control+q");
            await page.keyboard.press("Escape");
            await page.evaluate(() => document.querySelector('#as-tabs [data-as-tab="assistant-1"]')?.click());
            await page.waitForTimeout(200);
            await startMark(page, "tab-switch", "click");
            await page.click('#as-tabs [data-as-tab="initiatives"]');
            await page.waitForFunction(
              () => {
                const pane = document.getElementById("as-initiatives");
                return Boolean(pane && !pane.classList.contains("hidden") && pane.textContent.trim().length > 0);
              },
              { timeout: 20_000 },
            );
            const out = await page.evaluate(END_MARK, "tab-switch");
            const len = await page.evaluate(() => document.getElementById("as-initiatives")?.textContent.trim().length || 0);
            return { ...out, chars: len };
          }),
        );
        // ---- 7. the approvals dock drawing a row -----------------------------------------------------------
        rows.push(
          await oneInteraction(page, "approvals-row", async () => {
            const countRows = () =>
              page.evaluate(
                () =>
                  document.querySelectorAll(
                    "#approval-list .approval[data-approval], #approval-list .turn-approval[data-remote-write], #approval-list [data-rw-record], #approval-list [data-rw-review]",
                  ).length,
              );
            const before = await countRows();
            const tree = path.join(path.dirname(base), "no-projects", `latency-${Date.now()}`).replace(/\\/g, "/");
            await startMark(page, "approvals-row", "none");
            await fireMark(page, "approvals-row");
            const res = await fetch(`${base}/api/remote-write/request`, {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-panel-token": TOKEN },
              body: JSON.stringify({ worktree: tree, branch: `latency-${r}`, remote: "origin", refs: `refs/heads/latency-${r}`, remoteUrl: "probe" }),
            });
            const body = await res.json().catch(() => ({}));
            const parked = Boolean(body && (body.id || (body.pending && body.pending.id)));
            let drawn = before;
            try {
              await page.waitForFunction(
                (was) =>
                  document.querySelectorAll(
                    "#approval-list .approval[data-approval], #approval-list .turn-approval[data-remote-write], #approval-list [data-rw-record], #approval-list [data-rw-review]",
                  ).length > was,
                before,
                { timeout: 20_000 },
              );
              drawn = await countRows();
            } catch {
              // A POST that was allowed instead of parked draws no row by design; the note carries the answer.
              throw new Error(`the dock drew no row: POST answered ${res.status} ${JSON.stringify(body).slice(0, 120)}`);
            }
            const out = await page.evaluate(END_MARK, "approvals-row");
            return { ...out, status: res.status, parked, drawn };
          }),
        );
        // Reset the panes the next round starts from (setup, not measured).
        await page.keyboard.press("Escape").catch(() => {});
        await page.evaluate(() => document.querySelector('#as-tabs [data-as-tab="assistant-1"]')?.click()).catch(() => {});
        await page.waitForTimeout(200);
      }
      if (errors.length) notes.push(`page errors: ${errors.slice(0, 3).join(" | ")}`);
      return rows;
    },
    { viewport: VIEWPORT, deviceScaleFactor: 1 },
  );
  return { ran: true, rows: verdict, notes };
}

// ---- run -------------------------------------------------------------------------------------------------------
// Which parts run. `interactions` also boots the sandbox (it needs a panel of this checkout to drive) but skips the
// read table; `live` reads the reader's panel and nothing else, which is how a second reading is taken on a panel
// that has been up for a while without redoing the browser half.
const ONLY = String(opt("only", "all")).toLowerCase();
if (!["all", "sandbox", "interactions", "live"].includes(ONLY)) {
  console.error(`--only takes all, sandbox, interactions or live; ${ONLY} is none of them`);
  process.exit(2);
}
const WANT_SANDBOX = ONLY === "all" || ONLY === "sandbox";
const WANT_INTERACTIONS = (ONLY === "all" || ONLY === "interactions") && !NO_BROWSER;
const WANT_LIVE = (ONLY === "all" || ONLY === "live") && Boolean(LIVE_BASE);
const WORK = path.join(os.tmpdir(), `wag-verify-latency-${Date.now().toString(36)}`);
mkdirSync(WORK, { recursive: true });
const store = snapshotStore(STATE_DIR, WORK);
quiesce(store.state);
// THE SWEEP FIXTURE GOES IN BEFORE THE SHAPE IS COUNTED (queue row 1681), so the table below quotes the book the arm
// actually swept: N reported records, none filed, and no detected pair of the reader's own in the way.
const sweepPlan = SWEEP ? sweepFixture(store.state, SWEEP_ROWS) : null;
const shape = storeShape(store.state);
const picked = pickHandle(store.state);

say(`verify-latency - ${version} at ${head} - ${new Date().toISOString()} - ${os.cpus().length} cpu(s), ${round(os.freemem() / 1e9)} GB free`);
say(`store     ${slash(STATE_DIR)} (${store.copied.length} files copied)`);
say(`shape     ${shape.jobs} jobs (${shape.live} live), queues ${shape.queues.map((q) => `${q.id}:${q.rows} rows/${q.done} done`).join(" ") || "none"}, ${shape.clarifyRows} clarify rows, ${shape.collisionPairs} collision pairs`);
say(`handle    ${picked ? picked.handle : "none - the turn reads will answer 404"}`);
say(`samples   ${SAMPLES} cold + ${SAMPLES} warm per read, ${ROUNDS} interaction round(s) at ${VIEWPORT.width}x${VIEWPORT.height}`);
say(`arms      ${ARMS}${ARM_GAP_S ? `, ${ARM_GAP_S}s apart on the same panel` : ""}`);
if (sweepPlan) say(`sweep     ${sweepPlan.records} reported collision records planted, none filed (${sweepPlan.bytes} B) - one asked sweep files them all`);

const payload = {
  at: new Date().toISOString(),
  version,
  head,
  viewport: VIEWPORT,
  samples: SAMPLES,
  rounds: ROUNDS,
  arms: ARMS,
  armGapSeconds: ARM_GAP_S,
  store: { dir: slash(STATE_DIR), copied: store.copied.length },
  shape,
  handle: picked ? picked.handle : null,
  sandbox: null,
  sandboxArms: null,
  live: null,
  liveArms: null,
  interactions: null,
  probe: null,
  profile: null,
  sweep: null,
};

let panel = null;
try {
  // ---- the sandbox arm -----------------------------------------------------------------------------------------
  if (WANT_SANDBOX || WANT_INTERACTIONS) {
    say(`\n== the sandbox panel (this checkout, a copy of the store, its own port)`);
    panel = await startPanel({
      root: ROOT,
      dir: path.join(WORK, "panel"),
      token: TOKEN,
      freeze: false,
      config: {
        dataDir: path.join(WORK, "data"),
        jobsFile: path.join(store.state, "jobs.json"),
        assistantFile: path.join(store.state, "assistant.json"),
        assistantsFile: path.join(store.state, "assistants.json"),
        scanRoots: [path.join(WORK, "no-projects")],
        worktreeSeconds: 3600,
        midSeconds: 3600,
        dormantSeconds: 3600,
        slowSeconds: 3600,
        liveSeconds: 3600,
        refreshSeconds: 3600,
        fetchSeconds: -1,
        registrySeconds: 3600,
        assistant: { enabled: false },
        apiServer: { url: "http://127.0.0.1:9", key: "unused" },
        remoteBranchPolicy: "local-only",
        // The canary's door (row 1661): a sandbox is the only panel that may be asked to block on purpose, and the
        // route refuses by name unless this was booted. The reader's own panel is never started by this tool.
        holdProbe: PROBE,
      },
      // A profile needs the inspector, and the panel is started with it only when one was asked for.
      ...(PROFILE ? { nodeArgs: ["--inspect=0"] } : {}),
    });
    say(`   sandbox   ${panel.base}`);
    if (WANT_SANDBOX) {
      const headers = { "x-panel-token": TOKEN };
      // THE PROFILER, BEFORE THE ARM AND ONLY WHEN ASKED FOR (row 1661). The samples it takes are what names a hold the
      // finder can only count; a sandbox without `--profile` runs exactly as it did before this row.
      let profiler = null;
      let profileStartedWall = 0;
      let profileWhy = null;
      if (PROFILE) {
        const url = inspectorUrlIn(panel.log());
        if (!url) {
          profileWhy = "the sandbox printed no inspector URL, so nothing was profiled";
        } else {
          try {
            profiler = await connectInspector(url);
            await profiler.send("Profiler.enable");
            await profiler.send("Profiler.setSamplingInterval", { interval: 500 });
            profileStartedWall = Date.now();
            await profiler.send("Profiler.start");
          } catch (err) {
            profiler = null;
            profileWhy = `the inspector refused: ${String((err && err.message) || err)}`;
          }
        }
        if (profileWhy) say(`   profile   ${profileWhy}`);
        else say(`   profile   started at ${new Date(profileStartedWall).toISOString()} (500 us interval, inspector)`);
      }
      const sandboxArms = [];
      let sandbox = null;
      for (let i = 0; i < (SWEEP_ONLY ? 0 : ARMS); i += 1) {
        if (i > 0) {
          if (ARM_GAP_S) {
            say(`\n   waiting ${ARM_GAP_S}s before arm ${i + 1} of ${ARMS} (the panel stays up and keeps serving)`);
            await sleep(ARM_GAP_S * 1000);
          } else {
            say(`\n   arm ${i + 1} of ${ARMS}`);
          }
        }
        const arm = await readArm({ label: `sandbox-${i + 1}`, base: panel.base, headers, handle: picked?.handle || null, cold: true, bootFirst: i === 0 });
        sandboxArms.push(arm);
        if (!sandbox) sandbox = arm;
        printArm(arm);
      }
      payload.sandbox = sandbox;
      payload.sandboxArms = sandboxArms;
      // THE SWEEP ARM (queue row 1681), inside the profiler's window: the 41-row sweep that has to stop holding the
      // loop, then the same sweep again as the control (nothing left to file, so a hold it causes is not the filing).
      if (SWEEP) {
        say(`\n== the collision sweep (${SWEEP_ROWS} reported records, one asked sweep)`);
        const measured = await sweepArm({ label: "sweep-41", base: panel.base, headers, rows: SWEEP_ROWS });
        const control = await sweepArm({ label: "sweep-control", base: panel.base, headers, rows: 0 });
        payload.sweep = { fixture: { records: sweepPlan.records, bytes: sweepPlan.bytes }, measured, control };
        for (const arm of [measured, control]) {
          say(
            `   ${arm.label.padEnd(14)} ${String(arm.ms).padStart(8)} ms  filed ${String(arm.filed).padStart(3)}  status ${arm.status}` +
              `  holds >= ${arm.holds.floorMs ?? "?"} ms: ${arm.holds.count} (named ${arm.holds.named}, unnamed ${arm.holds.unnamed}, findings ${arm.holds.findings})` +
              `  worst ${arm.holds.maxMs ?? "-"} ms  gate met: ${arm.holds.gate ? arm.holds.gate.met : "not reported"}`,
          );
          say(`     say        ${arm.say}`);
          if (arm.phases.length) {
            say(`     phases     ${arm.phases.map((p) => `${p.phase}: ${p.calls} call(s), p50 ${p.p50Ms ?? "-"} / p95 ${p.p95Ms ?? "-"} / max ${p.maxMs ?? "-"} ms`).join(" | ")}`);
          }
          for (const hold of arm.holds.list) say(`     ${hold.line}`);
        }
        say(`   loop       max ${measured.loop.maxMs} ms, ${measured.loop.stalls} stalls over 1 s (the panel's own sampler)`);
        if (measured.filed !== SWEEP_ROWS) {
          say(`   OUTCOME    ${measured.filed} rows filed for a ${SWEEP_ROWS}-record fixture - a sweep that files fewer rows is a regression`);
          process.exitCode = 1;
        }
      }
      if (PROFILE) {
        if (!profiler) {
          payload.profile = { ran: false, why: profileWhy || "no profiler" };
        } else {
          try {
            const { profile } = await profiler.send("Profiler.stop");
            profiler.close();
            const everyHold = [
              ...sandboxArms.flatMap((arm) => arm.holds.list),
              ...(payload.sweep ? [...payload.sweep.measured.holds.list, ...payload.sweep.control.holds.list] : []),
            ];
            const sliced = sliceProfile(profile, profileStartedWall, everyHold);
            payload.profile = { ran: true, startedAt: new Date(profileStartedWall).toISOString(), samples: profile.samples.length, nodes: profile.nodes.length, holds: sliced };
            const file = PROFILE_OUT || path.join(WORK, `latency-profile-${Date.now().toString(36)}.cpuprofile`);
            writeFileSync(file, JSON.stringify(profile));
            payload.profile.file = file;
            say(`   profile   ${profile.samples.length} samples, ${sliced.length} hold window(s) sliced, profile at ${file}`);
            for (const slice of sliced) {
              say(
                `     ${String(slice.ms).padStart(6)} ms ${slice.startedAt} ${slice.named ? `phase ${slice.phase}` : `no phase${slice.mark ? `, last mark ${slice.mark}` : ""}`}` +
                  ` - ${slice.sampledMs} ms of JS sampled, ${slice.noSampleMs} ms with no JS sample`,
              );
              for (const frame of slice.self.slice(0, 5)) say(`       ${String(frame.ms).padStart(7)} ms  ${frame.frame}`);
            }
          } catch (err) {
            payload.profile = { ran: false, why: `Profiler.stop failed: ${String((err && err.message) || err)}` };
            say(`   profile   ${payload.profile.why}`);
          }
        }
      }
      // THE CANARY, AFTER THE ARM: the two deliberate blocks are not part of the arm's own numbers, and the finder's
      // hold for them has to appear on the same panel the arm was measured on (row 1661).
      if (PROBE) {
        const probe = await probeArm({ base: panel.base, headers });
        payload.probe = probe;
        say(`\n== the finder's canary (600 ms inside a named phase, then 600 ms with nothing wrapped)`);
        say(`   phased   ${probe.phased.status} ${probe.phased.named ? `named ${probe.phased.phase || PROBE_PHASE} at ${probe.phased.ms} ms, ${probe.phased.coveragePct}% of the hold covered` : "NOT NAMED - the finder cannot see a phase it was given"}`);
        say(`   bare     ${probe.bare.status} ${probe.bare.finding && !probe.bare.named ? `a finding at ${probe.bare.ms} ms, no phase` : "NOT A FINDING - the finder cannot see an unnamed hold"}`);
        say(`   canary   ${probe.ok ? "PASS - the finder records a hold it was handed and names the phase when there is one" : "FAIL - the gate below is not worth reading"}`);
        if (!probe.ok) process.exitCode = 1;
      }
    }

    // ---- the interactions ---------------------------------------------------------------------------------------
    say(`\n== the interactions (a real browser, the sandbox above)`);
    if (!WANT_INTERACTIONS) {
      say(NO_BROWSER ? "   skipped (--no-browser)" : "   skipped (--only)");
      payload.interactions = { ran: false, why: NO_BROWSER ? "--no-browser" : "--only" };
    } else {
      const interactions = await browserArm({ base: panel.base, rounds: ROUNDS });
      payload.interactions = interactions;
      if (!interactions.ran) {
        say(`   ${interactions.why}`);
      } else {
        say("   interaction        n   median    min    max   note");
        for (const id of [...new Set(interactions.rows.map((r) => r.id))]) {
          const list = interactions.rows.filter((r) => r.id === id);
          const ok = list.filter((r) => r.ok && Number.isFinite(r.ms));
          const why = list.find((r) => !r.ok)?.why || "";
          say(
            `   ${id.padEnd(18)} ${String(list.length).padStart(2)}  ${String(median(ok.map((r) => r.ms)) ?? "-").padStart(7)} ` +
              `${String(ok.length ? round(Math.min(...ok.map((r) => r.ms))) : "-").padStart(6)} ${String(worst(ok.map((r) => r.ms)) ?? "-").padStart(6)}   ${why.slice(0, 60)}`,
          );
        }
        for (const n of interactions.notes) say(`   note   ${n}`);
      }
    }
  }

  // ---- the live arm -------------------------------------------------------------------------------------------
  if (WANT_LIVE) {
    say(`\n== the reader's panel (${LIVE_BASE}, GETs only)`);
    const liveHeaders = {};
    const liveArms = [];
    for (let i = 0; i < ARMS; i += 1) {
      if (i > 0) {
        if (ARM_GAP_S) await sleep(ARM_GAP_S * 1000);
        say(`\n   live arm ${i + 1} of ${ARMS}`);
      }
      const arm = await readArm({ label: `live-${i + 1}`, base: LIVE_BASE, headers: liveHeaders, handle: picked?.handle || null, cold: true, bootFirst: false });
      liveArms.push(arm);
      printArm(arm);
    }
    payload.live = liveArms[0];
    payload.liveArms = liveArms;
  } else {
    say(`\n== the reader's panel skipped (${NO_LIVE ? "--no-live" : "--only"})`);
  }
} finally {
  if (panel) await panel.stop();
  if (!KEEP) {
    try {
      rmSync(WORK, { recursive: true, force: true });
    } catch {
      /* a scratch folder that will not go is not a failed measurement */
    }
  } else {
    say(`\nkept      ${slash(WORK)}`);
  }
}

function printArm(arm) {
  say(`   ${arm.label} arm ${arm.startedAt} .. ${arm.endedAt}`);
  say("   read               first   cold med  cold p95   warm med  warm p95     bytes  over-build");
  for (const read of READS) {
    const r = arm.reads[read.id];
    const cell = (p) => (p ? String(p.median).padStart(9) : "        -");
    const cell95 = (p) => (p ? String(p.p95).padStart(9) : "        -");
    say(
      `   ${read.id.padEnd(18)} ${String(r.boot?.median ?? "-").padStart(5)} ${cell(r.cold)} ${cell95(r.cold)} ${cell(r.warm)} ${cell95(r.warm)} ` +
        `${String(r.warm?.bytes ?? r.cold?.bytes ?? "-").padStart(9)}  ${String((r.cold?.overBuild || 0) + (r.warm?.overBuild || 0)).padStart(3)}`,
    );
  }
  const d = arm.diagnostics;
  if (d.start) {
    say(
      `   self-report  heap ${d.start.heap.heapUsedMB} MB used / ${d.start.heap.rssMB} MB rss | loop max ${d.start.loop.maxMs} ms, 10m ${d.start.loop.maxMs10m} ms, ${d.start.loop.stalls} stalls | ` +
        `sync phases ${d.start.sync.count} (max ${d.start.sync.maxMs} ms) | snapshot last build ${d.start.snapshot?.lastBuildMs ?? "?"} ms`,
    );
  }
  if (d.phases.length) say(`   slow phases in the arm   ${d.phases.map((p) => `${p.phase}: ${p.n} x avg ${p.avgMs} / max ${p.maxMs} ms`).join(" | ")}`);
  if (d.phaseCountDelta !== null) say(`   slow phases counted       +${d.phaseCountDelta} during the arm (the panel's own count delta)`);
  // THE HOLD FINDER'S OWN READ (row 1661): every gap at or over its floor, one line each, and the gate it carries.
  const hs = arm.holds;
  if (hs) {
    say(
      `   holds >= ${String(hs.floorMs ?? "?").padStart(3)} ms   ${String(hs.count).padStart(2)} seen (named ${hs.named}, unnamed ${hs.unnamed}, findings ${hs.findings})` +
        `, worst ${String(hs.maxMs ?? "-").padStart(6)} ms, gate met: ${hs.gate ? hs.gate.met : "not reported"}`,
    );
    for (const hold of hs.list.slice(-14)) say(`     ${hold.line}`);
  }
}

if (JSON_OUT) {
  writeFileSync(JSON_OUT, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  say(`\njson      ${JSON_OUT}`);
}
