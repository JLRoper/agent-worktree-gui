// tools/verify-latency.mjs --gate, and the three numbers a wave's exit gate is judged on (queue row 1686).
//
// WHY THIS FILE EXISTS. The gate mode is the panel's one non-agent answer to "does W17 pass", so its exit code is the
// whole contract: a wrong 0 closes a wave on a panel that is still stalling, and a wrong 1 refuses one that is fine.
// Both directions are pinned here against a STUB PANEL - a local http server that answers /api/diagnostics - so no test
// needs the reader's panel, a sandbox, Playwright or a real host load, and every case can state the numbers it is
// judging instead of hoping the box is quiet:
//
//   * a failing panel exits 1, prints the three numbers with their PASS/FAIL and one summary line;
//   * a passing panel exits 0 and says so;
//   * a panel that answers only one of five reads is REFUSED (2), not passed: three usable samples is the floor;
//   * a panel with no hold finder, or a sampler that warns above a second, is REFUSED by name;
//   * a gate asked for fewer than three samples is refused before it reads anything;
//   * a dead panel is refused, never green;
//   * the thresholds live in ONE named place, with one reason each, and the gate leaves before report mode builds
//     its store - the two structural facts a reader changing a target or a page relies on.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { ROOT } from "../tools/panel-testkit.mjs";

const TOOL = path.join(ROOT, "tools", "verify-latency.mjs");

// The panel's own shape, cut to the fields the gate reads. `holds: null` omits the block entirely (a panel from before
// the hold finder landed), and `unnamed` is the finder's lifetime count of holds that named no phase.
function diagBody({ uptime = 600, version = "9.9.9", maxMs = 40, max10m = null, stalls = 0, warnMs = 1000, running = true, samples = 1200, unnamed = 0, holds = "yes", recent = [] } = {}) {
  const body = {
    ok: true,
    version,
    uptimeSeconds: uptime,
    activity: "idle",
    loopLag: { sampleMs: 100, warnMs, holdMs: 500, running, samples, currentMs: 3, maxMs, maxMs1m: maxMs, maxMs10m: max10m === null ? maxMs : max10m, stalls },
    syncPhases: { thresholdMs: 120, count: 0, maxMs: 0, byPhase: {}, recent: [] },
  };
  if (holds === "yes") {
    body.holds = {
      thresholdMs: 500,
      findingMs: 500,
      count: unnamed,
      maxMs: unnamed ? 700 : 0,
      named: 0,
      unnamed,
      findings: unnamed,
      gate: { thresholdMs: 500, holds: unnamed, named: 0, unnamed, met: unnamed === 0 },
      recent,
    };
  }
  return body;
}

const hold = (ms, at = "2026-12-30T21:00:00.000Z") => ({ ms, at, startedAt: at, phase: null, named: false, finding: true, kind: "loop-pause", activity: "idle", cpuPct: 40, line: `loop hold ${ms}ms at ${at}: no phase (loop-pause, activity idle, cpu 40%) - FINDING` });

// A stub panel: `answer(i)` returns the body for the i-th read, or null for a read that must fail.
async function stubPanel(t, answer) {
  let seen = 0;
  const server = http.createServer((req, res) => {
    seen += 1;
    const body = answer(seen);
    if (!body) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "no" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { base: `http://127.0.0.1:${server.address().port}`, reads: () => seen };
}

// The real CLI, spawned as a child: the exit code IS the gate, so nothing here re-implements the judgement. A child is
// spawned ASYNCHRONOUSLY on purpose - spawnSync would block this process's event loop, and the stub panel lives on it,
// so every read would time out and the test would measure its own harness.
function runGate(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TOOL, "--gate", "--gate-gap", "5", ...args], {
      cwd: ROOT,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
      windowsHide: true,
    });
    let text = "";
    child.stdout.on("data", (b) => (text += b.toString()));
    child.stderr.on("data", (b) => (text += b.toString()));
    const timer = setTimeout(() => child.kill(), 120_000);
    child.on("exit", (status) => {
      clearTimeout(timer);
      resolve({ status, text });
    });
  });
}

// The three number lines, as they printed: each must carry its own sample count and the shared-host word beside it.
const numberLines = (text) => text.split(/\r?\n/).filter((line) => /^\s+\d\s\s/.test(line));

test("a failing panel exits 1 and prints the three numbers with a verdict each", async (t) => {
  const panel = await stubPanel(t, () => diagBody({ maxMs: 4100, max10m: 4100, stalls: 3, unnamed: 2, recent: [hold(700)] }));
  const run = await runGate(["--base", panel.base, "--gate-samples", "3"]);
  assert.equal(run.status, 1, "a panel over every threshold is a failing gate");
  const lines = numberLines(run.text);
  assert.equal(lines.length, 3, "three number lines, one per threshold");
  assert.match(lines[0], /loop max/);
  assert.match(lines[0], /4100 ms/);
  assert.match(lines[0], /<= 250 ms/);
  assert.match(lines[0], /FAIL/);
  assert.match(lines[0], /lifetime 4100 ms/, "the lifetime max rides beside the ten-minute one");
  assert.match(lines[1], /stalls over 1 s/);
  assert.match(lines[1], /3/);
  assert.match(lines[1], /FAIL/);
  assert.match(lines[2], /unnamed holds >= 500 ms/);
  assert.match(lines[2], /FAIL/);
  for (const line of lines) {
    assert.match(line, /samples \d+\/\d+/, `every number carries its sample count: ${line}`);
    assert.match(line, /host shared (yes|no|unknown)/, `every number says whether the host was shared: ${line}`);
  }
  assert.match(run.text, /GATE FAIL - 3 of 3 numbers fail/);
  assert.match(run.text, /loop hold 700ms at/, "the unnamed hold itself is quoted, so the failure is auditable");
  assert.doesNotMatch(run.text, /== the sandbox panel/, "a gate run never starts the report's sandbox arm");
});

test("a passing panel exits 0 and says all three hold", async (t) => {
  const panel = await stubPanel(t, () => diagBody({ maxMs: 44, stalls: 0, unnamed: 0 }));
  const run = await runGate(["--base", panel.base, "--gate-samples", "3"]);
  assert.equal(run.status, 0, "a quiet panel passes, whatever the host is doing");
  const lines = numberLines(run.text);
  assert.equal(lines.length, 3);
  for (const line of lines) assert.match(line, /PASS/);
  assert.match(run.text, /GATE PASS - all three numbers hold/);
  assert.match(run.text, /samples 3\/3/);
});

test("one usable sample is REFUSED, not passed: three is the floor", async (t) => {
  // The first read carries the whole block; the next four answer a body with no loop or hold numbers at all.
  const panel = await stubPanel(t, (i) => (i === 1 ? diagBody({ maxMs: 44, stalls: 0, unnamed: 0 }) : { ok: true, version: "9.9.9" }));
  const run = await runGate(["--base", panel.base, "--gate-samples", "4"]);
  assert.equal(run.status, 2, "a gate that would read pass off one sample is refused");
  assert.match(run.text, /GATE REFUSED/);
  assert.match(run.text, /usable sample\(s\)/);
  assert.match(run.text, /3 is the floor/);
});

test("a panel with no hold finder is REFUSED, never greened", async (t) => {
  const panel = await stubPanel(t, () => diagBody({ holds: null }));
  const run = await runGate(["--base", panel.base, "--gate-samples", "3"]);
  assert.equal(run.status, 2);
  assert.match(run.text, /no hold finder/);
  assert.match(run.text, /GATE REFUSED/);
});

test("a sampler that warns above a second is REFUSED, because its count is not 'over 1 s'", async (t) => {
  const panel = await stubPanel(t, () => diagBody({ warnMs: 2000 }));
  const run = await runGate(["--base", panel.base, "--gate-samples", "3"]);
  assert.equal(run.status, 2);
  assert.match(run.text, /warns at 2000 ms/);
});

test("a gate asked for fewer than three samples is refused before it reads the panel", async (t) => {
  const panel = await stubPanel(t, () => diagBody());
  const run = await runGate(["--base", panel.base, "--gate-samples", "2"]);
  assert.equal(run.status, 2);
  assert.match(run.text, /below the floor of 3/);
  assert.equal(panel.reads(), 0, "nothing was read: the refusal is about the gate, not the panel");
});

test("a dead panel is REFUSED, never green", async () => {
  const run = await runGate(["--base", "http://127.0.0.1:9", "--gate-samples", "3"]);
  assert.equal(run.status, 2);
  assert.match(run.text, /no panel answered/);
});

test("the three thresholds live in one named place, each with a reason, and the gate leaves before report mode", () => {
  const src = readFileSync(TOOL, "utf8");
  const block = src.slice(src.indexOf("const GATE_THRESHOLDS"), src.indexOf("const GATE_MIN_SAMPLES"));
  assert.match(block, /\/\/ [^\n]+\n\s+loopMaxMs: 250,/, "the loop threshold carries its one-line reason");
  assert.match(block, /\/\/ [^\n]+\n\s+stallMs: 1_000,/, "the stall threshold carries its one-line reason");
  assert.match(block, /\/\/ [^\n]+\n\s+holdMs: 500,/, "the hold threshold carries its one-line reason");
  assert.equal((src.match(/loopMaxMs: 250/g) || []).length, 1, "the loop target is written once");
  assert.equal((src.match(/stallMs: 1_000/g) || []).length, 1, "the stall target is written once");
  assert.equal((src.match(/holdMs: 500,/g) || []).length, 1, "the hold target is written once");
  const gateAt = src.indexOf("if (GATE) {");
  const storeAt = src.indexOf("const store = snapshotStore(");
  assert.ok(gateAt > 0 && storeAt > 0 && gateAt < storeAt, "the gate exits before the report's store copy is built");
  assert.ok(src.includes("== the reader's panel ("), "report mode's live arm is still the measurement it was");
});
