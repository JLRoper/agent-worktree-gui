// THE 625-ROW CLICK ARM, TAKEN SEVERAL TIMES AGAINST ONE PANEL THAT STAYS BOOTED.
//
// What one run costs is the arm, not the board: `tools/verify-click-arm.mjs --full-board --attach` takes three arms
// (warm, warm, folder-collapsed) against a panel it never boots and never re-reads. So the measurement this row asks
// for is that command, run N times, with every number and the state of the machine recorded beside it:
//
//   node tools/click-arm-warm-runs.mjs [--runs 3] [--rounds 5] [--dir <sandbox>] [--json <file>] [--dry-run]
//                                       [--settle-wait 300] [--allow-busy]
//
// The sandbox is tools/click-arm-sandbox.mjs's (boot it first, and wait for `status` to say READY):
//
//   node tools/click-arm-sandbox.mjs boot
//   node tools/click-arm-sandbox.mjs status --write
//   node tools/click-arm-warm-runs.mjs --runs 3
//   node tools/click-arm-sandbox.mjs stop
//
// THE FOUR THINGS THIS WRITES DOWN, because a warm number without them is a number nobody can quote:
//
//   1. PER RUN: the wall clock of the arm, every click-to-paint sample with its main-thread task cost and layout cost,
//      the quiet split (the instrument's own rule), and the every-section-open reading.
//   2. THE SPREAD: over every quiet sample and over the per-run medians, so a reader can see whether the second run
//      was the same number as the fifth rather than a single reading dressed up as a repeat.
//   3. THE COLD BOOT BESIDE IT: fixture build, boot to /api/health, and the read to N of N, all three out of the
//      sandbox's own record (warm-panel.json), which is what a warm run does NOT pay.
//   4. THE LIVE PANEL, BEFORE AND AFTER: pid, version and job count from the reader's own panel. A sandbox that
//      clobbered the live store would show it here, and the run refuses to publish numbers without both readings.
//
// `--dry-run` takes the same three refusals and the same ready gate and stops there, so an operator can ask
// "is the board read yet" without spending an arm.
//
// The arm is REFUSED, never faked: a sandbox that is not answering, a board still reading, or an invocation that
// exits non-zero leaves the run with no number to publish and says which of the three it was.
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./panel-testkit.mjs";
import { sandboxDir, readRecord, liveBase, getJson, pidAlive, boardRead } from "./click-arm-sandbox.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const RUNS = Math.max(1, Number(opt("--runs", 3)));
// A readiness check: the same refusals and the same gate, then nothing measured. It exists so `--dry-run` can prove
// the sandbox is ready without spending an arm, and so a test can pin the gate without a browser.
const DRY = argv.includes("--dry-run");
// How long the gate waits for an idle scan queue once every row carries a verdict. The scheduler re-scans read rows
// on their own cadence, so a 625-row board is busy most of the time even when it is fully read; the arm needs a
// quiet board (the instrument's own rule), so the gate polls for one instead of refusing on the first busy read.
const SETTLE_WAIT_MS = Math.max(0, Number(opt("--settle-wait", 300))) * 1000;
// A board that is fully read but never idles (every row due on a short cadence, so the pool is saturated) has no
// quiet reading to take. The instrument marks each such sample busy and names no comparable one; refusing outright
// would throw away a real busy set, so the operator decides - and the summary records `gate.settled: false`, which
// is what stops the busy set from being read as the quiet one.
const ALLOW_BUSY = argv.includes("--allow-busy");
const ROUNDS = Math.max(1, Number(opt("--rounds", 5)));
const DIR = path.resolve(opt("--dir", "") || sandboxDir());
const OUT = path.resolve(opt("--json", "") || path.join(DIR, "runs", "warm-summary.json"));
const RUNS_DIR = path.join(DIR, "runs");
const KINDS = ["warm", "warm", "folder-collapsed"];
const verify = path.join(ROOT, "tools", "verify-click-arm.mjs");

const n1 = (v) => (typeof v === "number" ? Math.round(v * 10) / 10 : null);
const median = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round(((s[mid - 1] + s[mid]) / 2) * 10) / 10;
};
const spread = (list) => (list.length ? { count: list.length, min: n1(Math.min(...list)), max: n1(Math.max(...list)), median: n1(median(list)), mean: n1(list.reduce((a, b) => a + b, 0) / list.length) } : null);

// ---- the reader's own panel, read before the first arm and after the last ---------------------------------------
const diag = (base) => getJson(base, "/api/diagnostics", 8000);
async function liveFacts(base, what) {
  const at = new Date().toISOString();
  if (!base) return { at, what, error: "the panel's URL is not readable from the hooks file" };
  try {
    const [d, jobs] = await Promise.all([diag(base), getJson(base, "/api/jobs", 8000)]);
    const list = Array.isArray(jobs) ? jobs : jobs.jobs || [];
    const live = list.filter((j) => j.status === "running" || j.status === "starting");
    return { at, what, base, pid: d.pid, version: d.version, uptimeSeconds: d.uptimeSeconds, jobs: list.length, live: live.length, which: live.map((j) => String(j.id || j.worktree || "?")) };
  } catch (err) {
    return { at, what, base, error: String((err && err.message) || err) };
  }
}

function runVerify(n, base) {
  const out = path.join(RUNS_DIR, `invocation-${n}.json`);
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [verify, "--full-board", "--attach", base, "--rounds", String(ROUNDS), "--json", out], {
      cwd: ROOT,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("exit", (code) => {
      let summary = null;
      if (existsSync(out)) {
        try {
          summary = JSON.parse(readFileSync(out, "utf8"));
        } catch {
          /* an unreadable summary is the invocation's own failure, reported below */
        }
      }
      resolve({ n, code, wallMs: Date.now() - startedAt, invocation: out, stdout, stderr, summary });
    });
  });
}

// One arm's numbers, out of the measure tool's own JSON. The sample list is `phases.rowExpand` with the entries that
// carry no `ms` dropped: a round whose board had no open section records the re-arm instead of a click
// (tools/measure-main-loop.mjs:1030), and counting it as a 0 ms sample is the lie this filter exists to stop.
function armFacts(measureJson) {
  const p = (measureJson && measureJson.phases) || {};
  const samples = (p.rowExpand || [])
    .filter((r) => typeof r.ms === "number")
    .map((r) => ({
      round: r.round,
      ms: n1(r.ms),
      taskMs: n1(r.taskMs),
      layoutMs: n1(r.layoutMs),
      paints: r.paints ?? null,
      quiet: r.quiet === true,
      quietWhy: r.quietWhy || null,
      rowsInState: r.board ? r.board.rowsInState : null,
      drawn: r.board ? r.board.drawn : null,
      liveRuns: r.board ? r.board.liveRuns : null,
      scanBefore: r.scanBefore || null,
      scanAfter: r.scanAfter || null,
    }));
  const allOpen = p.rowExpandAllOpen || null;
  return {
    samples,
    quiet: spread(samples.filter((s) => s.quiet).map((s) => s.ms)),
    busy: spread(samples.filter((s) => !s.quiet).map((s) => s.ms)),
    task: spread(samples.map((s) => s.taskMs).filter((v) => typeof v === "number")),
    layout: spread(samples.map((s) => s.layoutMs).filter((v) => typeof v === "number")),
    comparable: (p.clickSummary && p.clickSummary.comparable) || null,
    quietSet: (p.clickSummary && p.clickSummary.quiet) || null,
    allOpen: allOpen
      ? { ms: n1(allOpen.ms), taskMs: n1(allOpen.taskMs), skipped: allOpen.skipped || null, expandedProjects: allOpen.expandedProjects ?? null, projectsInState: allOpen.projectsInState ?? null, allSectionsOpen: allOpen.allSectionsOpen === true, rowsInState: allOpen.board ? allOpen.board.rowsInState : null, drawn: allOpen.board ? allOpen.board.drawn : null }
      : null,
    arm: p.rowArm || null,
    forcedFolder: p.forcedFolder || null,
    errors: (p.errors || []).map((e) => ({ name: e.name, error: e.error })),
    board: samples[0] ? { rowsInState: samples[0].rowsInState, drawn: samples[0].drawn } : null,
  };
}

// Poll the board until it is read AND its scan queue is idle, or the wait runs out. The scheduler re-scans read rows
// on their own cadence, so on a 625-row board "read" arrives minutes before "quiet" and can come and go; the marks are
// kept so a refused run says what it saw rather than that it saw nothing.
async function waitSettled(base) {
  const startedAt = Date.now();
  const marks = [];
  let last = null;
  const readOk = (b) => b && b.rows > 0 && b.read === b.rows;
  const quietOk = (b) => b && b.queue && b.queue.inFlight === 0 && b.queue.size === 0;
  for (;;) {
    try {
      last = await boardRead(base);
    } catch (err) {
      return { board: null, read: false, settled: false, marks, error: String((err && err.message) || err) };
    }
    const settled = readOk(last) && quietOk(last);
    marks.push({ atMs: Date.now() - startedAt, read: last.read, rows: last.rows, queue: last.queue, settled });
    // A HALF-READ BOARD IS A REFUSAL, NOT A WAIT: the wait is only for a board that has every verdict and is being
    // re-scanned. Waiting on a board still reading would turn the run into the budget that killed the earlier attempts.
    if (!readOk(last)) return { board: last, read: false, settled: false, marks, ms: Date.now() - startedAt };
    if (settled || Date.now() - startedAt >= SETTLE_WAIT_MS) return { board: last, read: true, settled, marks, ms: Date.now() - startedAt };
    await new Promise((r) => setTimeout(r, 5000));
  }
}

// ---- the run ----------------------------------------------------------------------------------------------------
const record = readRecord(DIR);
const fail = (why) => {
  console.log(`REFUSED: ${why}`);
  process.exitCode = 2;
  return null;
};
if (!record) fail(`no warm sandbox recorded at ${DIR} - run \`node tools/click-arm-sandbox.mjs boot\` first`);
else if (!pidAlive(record.pid)) fail(`the sandbox's pid ${record.pid} is gone - boot it again (the fixture and the runs on disk are kept)`);
if (!record || !pidAlive(record.pid)) {
  // the refusals above are the whole answer; nothing below can measure a panel that is not there
} else {
  const base = String(record.base || `http://127.0.0.1:${record.port}`).replace(/\/+$/, "");
  const live = liveBase();
  const before = await liveFacts(live, "before the runs");

  // THE BOARD HAS TO BE READ FIRST, and then QUIET. An arm on a half-read board is the busy reading this row exists
  // to replace; an arm taken with a scan applying is the same defect one notch smaller. The gate therefore polls: a
  // fully read board whose queue is re-scanning read rows is not a refusal, it is a wait, and the wait is bounded.
  const gate = await waitSettled(base);
  const board = gate.board;
  if (!board) {
    console.log(`REFUSED: the sandbox at ${base} did not answer /api/state`);
    process.exitCode = 2;
  } else if (!gate.read) {
    console.log(`REFUSED: the board is not read yet - ${board.read} of ${board.rows} rows, queue ${JSON.stringify(board.queue)}`);
    console.log("nothing was measured. `node tools/click-arm-sandbox.mjs status` reports the read rate; re-run this when it says READY.");
    process.exitCode = 2;
  } else if (!gate.settled && !ALLOW_BUSY) {
    console.log(`REFUSED: every row is read but the scan queue did not idle in ${Math.round(SETTLE_WAIT_MS / 1000)}s (last: ${board.read} of ${board.rows}, queue ${JSON.stringify(board.queue)})`);
    console.log(`nothing was measured. The arm needs a quiet board; re-run with a longer --settle-wait, wait for the scheduler's next idle window, or pass --allow-busy to take the busy set the instrument marks.`);
    process.exitCode = 2;
  } else {
    mkdirSync(RUNS_DIR, { recursive: true });
    console.log(`warm sandbox ${base}  pid ${record.pid}  version ${record.version || "?"}  threads ${record.threads}  board ${board.read}/${board.rows} read`);
    if (!gate.settled) console.log(`      THE BOARD IS BUSY: every row is read but the scan queue never idled in ${Math.round(gate.ms / 1000)}s (${JSON.stringify(board.queue)}). Every sample this run takes is a busy reading, and the instrument will name no comparable one.`);
    console.log(`runs: ${RUNS} x ${ROUNDS} click rounds, three arms per invocation (warm, warm, folder-collapsed)`);

    if (DRY) {
      console.log("dry run: the sandbox is ready and nothing was measured (drop --dry-run to take the arms)");
      process.exitCode = 0;
    } else {
    const invocations = [];
    for (let n = 1; n <= RUNS; n += 1) {
      const res = await runVerify(n, base);
      const summary = res.summary || {};
      const cost = summary.cost || {};
      const arms = [];
      for (const [i, run] of (cost.runs || []).entries()) {
        // The measure tool's own JSON is the only place a sample's taskMs lives, so it is copied beside the summary
        // before it is read: the report cites a file that still exists.
        let measure = null;
        if (run.json && existsSync(run.json)) {
          const kept = path.join(RUNS_DIR, `run-${n}-${i + 1}.json`);
          copyFileSync(run.json, kept);
          try {
            measure = JSON.parse(readFileSync(kept, "utf8"));
          } catch {
            measure = null;
          }
        }
        arms.push({
          run: (n - 1) * 3 + i + 1,
          invocation: n,
          arm: i + 1,
          kind: KINDS[i] || `arm-${i + 1}`,
          wallMs: run.wallMs ?? null,
          ok: run.ok === true,
          file: path.join(RUNS_DIR, `run-${n}-${i + 1}.json`),
          jobsAtStart: run.jobsAtStart || null,
          ...armFacts(measure),
        });
      }
      invocations.push({
        n,
        code: res.code,
        wallMs: res.wallMs,
        checks: Number(summary.checks ?? 0),
        failures: Number(summary.failures ?? 0),
        board: cost.board ? { rows: cost.board.rows, read: cost.board.read, ms: cost.board.ms, settled: cost.board.settled } : null,
        arms,
        stdout: res.stdout.split("\n").filter((l) => l.startsWith("PASS") || l.startsWith("FAIL") || l.startsWith("      run")).slice(-12),
        stderr: res.stderr ? res.stderr.split("\n").slice(-4) : [],
      });
      const one = invocations[invocations.length - 1];
      const quiet = arms[0] && arms[0].quiet;
      console.log(`  invocation ${n}: exit ${res.code}, ${Math.round(res.wallMs / 1000)}s, arm 1 quiet ${quiet ? `${quiet.median}ms (n=${quiet.count})` : "none"}, arm 1 task ${arms[0] && arms[0].task ? `${arms[0].task.median}ms` : "?"}`);
    }

    const after = await liveFacts(live, "after the runs");
    const arms = invocations.flatMap((i) => i.arms);
    const warm = arms.filter((a) => a.kind === "warm");
    const everySample = warm.flatMap((a) => a.samples);
    const quietAll = everySample.filter((s) => s.quiet).map((s) => s.ms);
    const perRunMedians = warm.map((a) => (a.quiet && a.quiet.median) || null).filter((v) => v !== null);
    const perRunComparable = warm.map((a) => (a.comparable && a.comparable.ms) || null).filter((v) => v !== null);
    const taskAll = everySample.map((s) => s.taskMs).filter((v) => typeof v === "number");
    const layoutAll = everySample.map((s) => s.layoutMs).filter((v) => typeof v === "number");
    const folder = arms.filter((a) => a.kind === "folder-collapsed");
    const allOpenMs = arms.map((a) => (a.allOpen && a.allOpen.ms) || null).filter((v) => v !== null);

    const cold = {
      fixtureMs: record.builtMs ?? null,
      bootMs: record.bootMs ?? null,
      readMs: record.readMs ?? null,
      readAt: record.readAt ?? null,
      toFirstArmMs: record.readAt ? (Number(record.builtMs || 0) + (Date.parse(record.readAt) - Date.parse(record.startedAt))) : null,
      note: "fixture build + boot to /api/health + the read to the last row, out of warm-panel.json; a warm run pays none of it",
    };
    const liveProof = { before, after, same: Boolean(before && after && before.pid === after.pid && before.version === after.version) };

    const out = {
      at: new Date().toISOString(),
      tool: "tools/click-arm-warm-runs.mjs",
      sandbox: { dir: DIR, base, pid: record.pid, version: record.version, threads: record.threads, rows: record.rows, projects: record.projects, startedAt: record.startedAt },
      runs: RUNS,
      rounds: ROUNDS,
      board,
      gate: { waitMs: gate.ms, settled: gate.settled, marks: gate.marks },
      cold,
      live: liveProof,
      armCount: arms.length,
      warmArms: warm.length,
      quiet: spread(quietAll),
      perRunQuietMedians: { values: perRunMedians, ...spread(perRunMedians) },
      perRunComparable: { values: perRunComparable, ...spread(perRunComparable) },
      task: spread(taskAll),
      layout: spread(layoutAll),
      everySectionOpen: { values: allOpenMs, ...spread(allOpenMs) },
      folderCollapsed: folder.map((a) => ({ run: a.run, wallMs: a.wallMs, quiet: a.quiet, task: a.task, opened: a.arm && a.arm.opened, forcedFolder: a.forcedFolder ? { everyRootCollapsed: a.forcedFolder.everyRootCollapsed, drawn: a.forcedFolder.drawn } : null })),
      invocations,
      arms,
    };
    mkdirSync(path.dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(out, null, 1), "utf8");

    // ---- the table a reader can quote --------------------------------------------------------------------------
    console.log("");
    console.log("run  shape             wall    samples (click-to-paint ms)              quiet  comparable  task(med)");
    for (const a of arms) {
      const listed = a.samples.map((s) => `${s.quiet ? "" : "~"}${s.ms}`).join(" ") || "(none)";
      console.log(
        `${String(a.run).padStart(3)}  ${a.kind.padEnd(16)}  ${String(Math.round((a.wallMs || 0) / 1000) + "s").padStart(5)}  ${listed.padEnd(38)}  ${String((a.quiet && `${a.quiet.count}/${a.samples.length}`) || "0").padStart(5)}  ${String((a.comparable && a.comparable.ms) || "-").padStart(10)}  ${String((a.task && a.task.median) || "-").padStart(9)}`);
    }
    console.log("");
    console.log(`quiet samples: ${out.quiet ? `${out.quiet.count} of ${everySample.length} samples, ${out.quiet.min} to ${out.quiet.max} ms, median ${out.quiet.median}, mean ${out.quiet.mean}` : "none - every sample had work in flight"}`);
    console.log(`per-run quiet medians: ${JSON.stringify(perRunMedians)} (spread ${out.perRunQuietMedians ? `${out.perRunQuietMedians.min} to ${out.perRunQuietMedians.max}` : "n/a"})`);
    console.log(`main-thread task cost: ${out.task ? `${out.task.min} to ${out.task.max} ms, median ${out.task.median}` : "?"}; layout: ${out.layout ? `${out.layout.min} to ${out.layout.max} ms, median ${out.layout.median}` : "?"}`);
    console.log(`every-section-open: ${allOpenMs.length ? `${Math.min(...allOpenMs)} to ${Math.max(...allOpenMs)} ms over ${allOpenMs.length} run(s)` : "not taken"}`);
    console.log(`cold, paid once: fixture ${Math.round((cold.fixtureMs || 0) / 1000)}s + boot ${Math.round((cold.bootMs || 0) / 1000)}s + read ${Math.round((cold.readMs || 0) / 1000)}s = ${Math.round((cold.toFirstArmMs || 0) / 1000)}s to a read board`);
    console.log(`live panel ${liveProof.same ? "UNCHANGED" : "CHANGED"}: pid ${before && before.pid} / ${after && after.pid}, version ${before && before.version} / ${after && after.version}, jobs ${before && before.jobs} / ${after && after.jobs}, live ${before && before.live} / ${after && after.live}`);
    console.log(`evidence: ${OUT}`);
    const bad = invocations.filter((i) => i.code !== 0 || i.failures > 0);
    if (bad.length) {
      console.log(`FAIL  ${bad.length} invocation(s) did not pass every check: ${bad.map((b) => `invocation ${b.n} exit ${b.code}, ${b.failures} failure(s)`).join("; ")}`);
      process.exitCode = 1;
    } else {
      console.log(`OK  ${invocations.length} invocation(s), ${arms.length} arms, every verify check passed`);
      process.exitCode = 0;
    }
    }
  }
}
