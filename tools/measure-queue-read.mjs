// THE QUEUE LIST READ, TIMED, BEFORE AND AFTER (queue row 1174).
//
// The reader's symptom: switching to an assistant's Queue tab shows stale rows for ten to fifteen seconds before the list
// updates. The brief's first ask was to time it before designing anything, in two parts - the SERVER's milliseconds for
// one list read with its stat count, and the PANE's open-to-painted time - because if the read is the wait, the DOM was
// never the problem and no background renderer is needed.
//
//   node tools/measure-queue-read.mjs                       # this tree against HEAD (or --base <ref>), live state snapshot
//   node tools/measure-queue-read.mjs --base origin/main --samples 3 --json out.json
//   node tools/measure-queue-read.mjs --no-browser           # server numbers only
//   node tools/measure-queue-read.mjs --fixture              # a synthetic 4 x 60 store instead of the live one
//
// WHAT IT MEASURES, and on what:
//
//   the store        ONE snapshot of the live state (the four queue files, the roster, the job store), copied twice - the
//                    same bytes handed to both arms, and the snapshot path and queue-file hash printed before anything is
//                    compared. A queue read is not reproducible across two moments of a live panel: it writes while it is
//                    read.
//   both arms        the base exported with `git archive <ref>` and the head copied from this tree (its uncommitted work
//                    included), each started as its own panel on its own free port with scans OFF, so the numbers are the
//                    request rather than whatever git was doing behind it.
//   the stat count   the SAME probe in both arms: `treeDirectoryExists` (lib/queue-prune.js) is patched IN THE COPIES to
//                    count its calls and a timer writes the count to a file. The code's own `?profile=1` counter
//                    (`tree stat`) is quoted beside it for the head build, so the probe is checked against the module.
//   the pane         a real browser: the float is opened (which warms every queue), the Queue tab is entered once, then
//                    the pane's own twenty-second clock is allowed to expire and the tab is re-entered. That second entry
//                    is the reader's case - a cached list painted at once, and a read on the wire behind it. Reported:
//                    click to first row painted, click to the answer landing, and whether the pane said it was refreshing.
//
// WHAT IT IS NOT: a gate. It asserts nothing and exits 0 with a table; the numbers belong in the report and the PR. It
// never touches the reader's panel: own ports, own data directory, own copies of the state.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, openPage, withBrowser } from "./browser.mjs";
import { ROOT, startPanel } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const TREE = path.resolve(opt("--root", path.join(HERE, "..")));
// The reader's own state folder, named RELATIVELY: a drive-letter path belongs to one machine (tools/absolute-paths.mjs
// refuses one in a tracked line), and `--live-state` is there for a box that keeps it somewhere else.
const LIVE_STATE = opt("--live-state", path.join(os.homedir(), ".wag"));
const SAMPLES = Math.max(1, Number(opt("--samples", 3)) || 3);
const KEEP = argv.includes("--keep");
const FIXTURE = argv.includes("--fixture");
const NO_BROWSER = argv.includes("--no-browser");
const JSON_OUT = opt("--json", "");
const WAIT_CLOCK_MS = Number(opt("--clock-ms", 21_000)) || 21_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const slash = (p) => String(p || "").replace(/\\/g, "/");
const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
function median(list) {
  const s = [...list].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.floor(s.length / 2)];
}
const git = (...args) => execFileSync("git", ["-C", slash(TREE), ...args], { encoding: "utf8", windowsHide: true }).trim();
const sha = (ref) => git("rev-parse", ref);

const run = () => {
  const dir = path.join(os.tmpdir(), `wag-queue-read-${Date.now().toString(36)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

// ---- the snapshot ---------------------------------------------------------------------------------------------
// NAMED FILES, not the directory: the live state carries a hundred megabytes of journals, attachments and job temp
// files, and every one of them would be state drift the queue read never looks at.
const SNAPSHOT_FILES = ["assistants.json", "assistant.json", "jobs.json", "initiatives.json", "waves.json", "tree-names.json", "held-replies.json"];
function snapshot(from, to) {
  const state = path.join(to, "state");
  mkdirSync(path.join(state, "assistants"), { recursive: true });
  const copied = [];
  for (const name of SNAPSHOT_FILES) {
    const src = path.join(from, "state", name);
    if (!existsSync(src)) continue;
    copyFileSync(src, path.join(state, name));
    copied.push(name);
  }
  const assistants = path.join(from, "state", "assistants");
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

// A synthetic store for a box with no live panel (or for a comparison that must not move): four assistants, sixty
// finished rows and a handful of open ones each, every row on a tree that EXISTS (`<dir>/trees/<n>`) except the rows the
// fixture names as gone, so the flag has both answers to give.
function fixtureStore(to) {
  const state = path.join(to, "state");
  mkdirSync(path.join(state, "assistants"), { recursive: true });
  const trees = path.join(to, "trees");
  mkdirSync(trees, { recursive: true });
  const ids = ["assistant-1", "assistant-2", "assistant-3", "assistant-5"];
  // THE SENTRY TICK PARKED, in the fixture as in a snapshot copy: `settings.seconds` is the primary assistant's own
  // cadence and its tick ends in a sweep of every queue, which would put hundreds of stats in every sample.
  const settings = { seconds: QUIESCE_MS / 1000, enabled: false, rules: {} };
  const roster = ids.map((id, i) => ({ id, name: `Assistant #${i + 1}`, threadId: `panel-${id}`, createdAt: "2026-12-01T00:00:00.000Z", settings }));
  writeFileSync(path.join(state, "assistants.json"), `${JSON.stringify({ version: 1, assistants: roster }, null, 2)}\n`, "utf8");
  writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ version: 1, jobs: [] }, null, 2)}\n`, "utf8");
  writeFileSync(
    path.join(state, "assistant.json"),
    `${JSON.stringify({ version: 1, savedAt: "2026-12-17T00:00:00.000Z", settings, watches: [], alerts: [], journal: [], journalSeq: 0 }, null, 2)}\n`,
    "utf8",
  );
  for (const [n, id] of ids.entries()) {
    const tasks = [];
    for (let i = 1; i <= 60; i += 1) {
      const tree = path.join(trees, `${id}-done-${i}`);
      mkdirSync(tree, { recursive: true });
      tasks.push({ id: i, title: `finished ${i}`, state: "done", worktree: slash(tree), files: [], threads: [], doneAt: "2026-12-16T00:00:00.000Z", doneBy: "panel" });
    }
    for (let i = 0; i < 4; i += 1) {
      const tree = path.join(trees, `${id}-open-${i + 1}`);
      mkdirSync(tree, { recursive: true });
      tasks.push({ id: 61 + i, title: `open ${i + 1}`, state: i === 0 ? "queued" : i === 1 ? "running" : i === 2 ? "parked" : "ready", worktree: slash(tree), files: [], threads: i === 1 ? [`panel-${id}`] : [] });
    }
    mkdirSync(path.join(state, "assistants", id), { recursive: true });
    writeFileSync(
      path.join(state, "assistants", id, "queue.json"),
      `${JSON.stringify({ version: 1, nextId: 66, tasks, savedAt: "2026-12-17T00:00:00.000Z" }, null, 2)}\n`,
      "utf8",
    );
    void n;
  }
  return { state, copied: ["fixture: 4 queues x 64 rows"] };
}

// ---- the arms -------------------------------------------------------------------------------------------------
function makeArm(dir, from) {
  mkdirSync(dir, { recursive: true });
  if (from === "archive") {
    const tar = path.join(dir, "base.tar");
    execFileSync("git", ["-C", slash(TREE), "archive", "--format=tar", `--output=${slash(tar)}`, BASE], { windowsHide: true });
    // `--force-local`: GNU tar reads a `C:` in a path as a remote host, and every path here has one.
    execFileSync("tar", ["--force-local", "-xf", slash(tar), "-C", slash(dir)], { windowsHide: true });
    rmSync(tar, { force: true });
    return dir;
  }
  // The head: THIS tree, uncommitted work included. A copy, because the probe below patches a file and the tree the run
  // is working in is never edited for a measurement.
  const tar = path.join(dir, "head.tar");
  execFileSync(
    "tar",
    ["--force-local", "-cf", slash(tar), "--exclude=.git", "--exclude=.worktrees", "--exclude=data", "--exclude=node_modules", "--exclude=logs", "-C", slash(TREE), "."],
    { windowsHide: true },
  );
  execFileSync("tar", ["--force-local", "-xf", slash(tar), "-C", slash(dir)], { windowsHide: true });
  rmSync(tar, { force: true });
  return dir;
}

// THE SAME PROBE IN BOTH ARMS. lib/queue-prune.js `treeDirectoryExists` is the one function every build ends a tree
// question in, so counting ITS calls counts the stat the read pays for. The count lives in memory and a timer writes it
// out: a write per call would put the measurement's own I/O inside the number.
const PROBE_DECL = `let __treeStats = 0;
const countTreeStat = () => { __treeStats += 1; };
setInterval(() => { const f = process.env.WAG_TREE_STAT_FILE; if (f) { try { writeFileSync(f + ".tmp", String(__treeStats)); renameSync(f + ".tmp", f); } catch { /* the probe is not the subject */ } } }, 150).unref();`;
function instrument(root) {
  const file = path.join(root, "lib", "queue-prune.js");
  const src = readFileSync(file, "utf8");
  const head = 'import { statSync } from "node:fs";';
  const marked = src.replace(head, 'import { statSync, renameSync, writeFileSync } from "node:fs";').replace("export function treeDirectoryExists(path) {", `${PROBE_DECL}\nexport function treeDirectoryExists(path) {\n  countTreeStat();`);
  if (marked === src || !marked.includes("countTreeStat()")) throw new Error(`the stat probe could not be placed in ${file}`);
  writeFileSync(file, marked, "utf8");
}

// THE PANEL'S OWN SENTRY TICK IS PARKED ON THE COPIES. `Assistant.start()` ticks every `settings.seconds` (5 s by
// default) and `tick()` ends in `sweepQueues()` - a settle AND a prune of every queue, which asks the disk about every
// row that names a tree, whatever the assistant's `enabled` flag says. That pass is real work the panel does, and it is
// NOT the read being measured: left running it puts hundreds of stats inside every sample and the two arms stop being
// comparable. So the copies start with the tick an hour away; the read is what is left, and the idle creep is printed
// beside the numbers so a reader can see what the tick cost when it did run.
const QUIESCE_MS = 3_600_000;
function quiesce(stateDir) {
  const patchSeconds = (obj) => {
    if (!obj || typeof obj !== "object") return false;
    let touched = false;
    if (obj.settings && typeof obj.settings === "object") {
      obj.settings.seconds = QUIESCE_MS / 1000;
      touched = true;
    }
    return touched;
  };
  const files = [path.join(stateDir, "assistant.json"), path.join(stateDir, "assistants.json")];
  for (const file of files) {
    if (!existsSync(file)) continue;
    try {
      const doc = JSON.parse(readFileSync(file, "utf8"));
      let touched = patchSeconds(doc);
      for (const rec of Array.isArray(doc?.assistants) ? doc.assistants : []) touched = patchSeconds(rec) || touched;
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

function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    const src = path.join(from, name);
    const dst = path.join(to, name);
    if (statSync(src).isDirectory()) copyTree(src, dst);
    else copyFileSync(src, dst);
  }
}

const statCount = (file) => {
  try {
    return Number(readFileSync(file, "utf8")) || 0;
  } catch {
    return 0;
  }
};

const BASE = (() => {
  const wanted = opt("--base", "");
  if (wanted) return sha(wanted);
  return sha("HEAD");
})();

async function measureArm({ label, root, snapshotDir, probeFile }) {
  const dir = path.join(WORK, `arm-${label}`);
  makeArm(dir, root);
  instrument(dir);
  // The snapshot is copied into the arm's own data directory: the panel writes (a settle, a stamp) while it is read, and
  // two arms must start from the same bytes.
  const data = path.join(dir, "data");
  copyTree(snapshotDir, path.join(data, "state"));
  quiesce(path.join(data, "state"));
  const panel = await startPanel({
    root: dir,
    dir: path.join(dir, "panel"),
    freeze: false,
    env: { WAG_TREE_STAT_FILE: probeFile },
    config: {
      dataDir: data,
      // THE STORE THE PANEL READS. `state/assistants/<id>/queue.json` sits beside the assistant FILE (`queuePathOf` takes
      // its dirname), and the roster comes from `assistantsFile`; both default to the sandbox's own `logs/` folder, which
      // would read an empty panel. Pointed at the snapshot, they read the reader's own queues.
      jobsFile: path.join(data, "state", "jobs.json"),
      assistantFile: path.join(data, "state", "assistant.json"),
      assistantsFile: path.join(data, "state", "assistants.json"),
      scanRoots: [path.join(dir, "no-projects")],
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
    },
  });
  const read = async (url) => {
    const t0 = performance.now();
    const res = await fetch(panel.base + url);
    const body = await res.json().catch(() => ({}));
    return { ms: performance.now() - t0, body, status: res.status };
  };
  try {
    // THE COUNTER IS MONOTONIC, so a sample is a DELTA: the count before the request, the count after the answer is on
    // the wire, and the difference is what that read cost. The panel's own background passes land in some windows -
    // `idleStats` measures one window with NO request in it, so the creep is a number beside the sample rather than a
    // silent addition to it, and the minimum across samples is the read with no pass inside it.
    const sample = async (url) => {
      await sleep(300);
      const before = statCount(probeFile);
      const one = await read(url);
      await sleep(250);
      return { ms: one.ms, stats: statCount(probeFile) - before, body: one.body };
    };
    // ONE WARM-UP read: the panel's first request pays module loading, the queue file's first parse and the OS's own
    // cold cache for the trees. The read the reader waits on is the one after it - and the cold row is printed anyway.
    const cold = await sample("/api/assistant/queue");
    const samples = [];
    for (let i = 0; i < SAMPLES; i += 1) samples.push(await sample("/api/assistant/queue"));
    // The code's own counter, where the build has one: `?profile=1` answers the read's phases and its `tree stat` count.
    const profiled = await sample("/api/assistant/queue?profile=1");
    // Idle creep: the same window with no request in it, so the deltas above can be read for what they are.
    await sleep(300);
    const idleBefore = statCount(probeFile);
    await sleep(500);
    const idleStats = statCount(probeFile) - idleBefore;
    const queues = Array.isArray(cold.body?.queues) ? cold.body.queues : [];
    const rows = queues.reduce((n, q) => n + (Array.isArray(q.tasks) ? q.tasks.length : 0), 0);
    const withTree = queues.reduce((n, q) => n + (Array.isArray(q.tasks) ? q.tasks.filter((t) => t.worktree).length : 0), 0);
    const gone = queues.reduce((n, q) => n + (Array.isArray(q.tasks) ? q.tasks.filter((t) => t.worktreeGone).length : 0), 0);
    const openWithTree = queues.reduce((n, q) => n + (Array.isArray(q.tasks) ? q.tasks.filter((t) => t.worktree && t.state !== "done").length : 0), 0);
    const stats = samples.map((s) => s.stats);
    return {
      label,
      coldMs: r1(cold.ms),
      coldStats: cold.stats,
      warmMs: samples.map((s) => r1(s.ms)),
      warmMedian: r1(median(samples.map((s) => s.ms))),
      warmMin: r1(Math.min(...samples.map((s) => s.ms))),
      warmStats: stats,
      statsMin: Math.min(...stats),
      statsMedian: median(stats),
      idleStats,
      profile: profiled.body?.profile || null,
      rows,
      withTree,
      openWithTree,
      gone,
      base: panel.base,
      stop: panel.stop,
      log: panel.log,
    };
  } catch (err) {
    await panel.stop();
    throw err;
  }
}

// ---- the pane -------------------------------------------------------------------------------------------------
// The reader's case, driven in a real browser: the float is opened (which asks for every queue once), the Queue tab is
// entered, and then - after the pane's own twenty-second clock has expired - it is entered again from another sub-tab.
// The second entry paints the cached list at once and puts one read on the wire behind it.
async function paneArm({ label, base, chromium }) {
  const browser = await chromium.launch({ headless: true, args: ["--disable-gpu"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e && e.message)));
    await openPage(page, base, { pathname: "/", selector: "#btn-assistant" });
    await page.click("#btn-assistant");
    await page.waitForSelector('#as-subtabs [data-as-subtab="queue"]', { state: "visible", timeout: 20_000 });
    await page.click('#as-subtabs [data-as-subtab="queue"]');
    await page.waitForSelector("#as-queue .as-task", { state: "attached", timeout: 20_000 });
    // The pane's own clock (public/board/queue-detail.js re-reads at 20 s): let it expire so the next entry owes a read.
    await sleep(WAIT_CLOCK_MS);
    const landed = [];
    const onResponse = (res) => {
      if (String(res.url()).includes("/api/assistant/queue") && res.request().method() === "GET") landed.push(Date.now());
    };
    page.on("response", onResponse);
    // Away and back: a tab switch is what the reader did.
    await page.click('#as-subtabs [data-as-subtab="settings"]');
    await sleep(120);
    const t0 = Date.now();
    await page.click('#as-subtabs [data-as-subtab="queue"]');
    let firstRowAt = null;
    let markAt = null;
    let settledAt = null;
    const probe = async () => {
      const seen = await page.evaluate(() => {
        const pane = document.getElementById("as-queue");
        return {
          rows: pane ? pane.querySelectorAll(".as-task").length : 0,
          mark: Boolean(pane && pane.querySelector("[data-as-qrefreshing]")),
          counts: pane ? String(pane.querySelector(".as-qcounts")?.textContent || "") : "",
        };
      });
      return seen;
    };
    for (let i = 0; i < 400; i += 1) {
      const seen = await probe();
      if (firstRowAt === null && seen.rows > 0) firstRowAt = Date.now() - t0;
      if (markAt === null && seen.mark) markAt = Date.now() - t0;
      const answered = landed.length > 0 && landed[landed.length - 1] >= t0;
      if (answered) {
        // The answer is on the wire; one more frame for the repaint that draws it.
        await sleep(60);
        settledAt = Date.now() - t0;
        break;
      }
      await sleep(10);
    }
    page.off("response", onResponse);
    const final = await probe();
    return {
      label,
      firstRowMs: firstRowAt,
      firstMarkMs: markAt,
      settledMs: settledAt,
      drewRows: final.rows,
      counts: final.counts,
      pageErrors: errors.length,
      errors: errors.slice(0, 3),
    };
  } finally {
    await browser.close();
  }
}

// ---- the run --------------------------------------------------------------------------------------------------
let WORK = run();
let arms = [];
const report = { at: new Date().toISOString(), tree: slash(TREE), baseRef: BASE, snapshot: null, arms: [], pane: [] };
try {
  const snap = path.join(WORK, "snapshot");
  const made = FIXTURE ? fixtureStore(snap) : snapshot(LIVE_STATE, snap);
  const queueHash = createHash("sha256");
  {
    const walk = (dir) => {
      for (const name of readdirSync(dir).sort()) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (name === "queue.json") queueHash.update(readFileSync(full));
      }
    };
    walk(path.join(snap, "state", "assistants"));
  }
  report.snapshot = { dir: slash(snap), files: made.copied, queueHash: queueHash.digest("hex").slice(0, 16), fixture: FIXTURE };
  console.log(`snapshot  ${slash(snap)} (${made.copied.length} files, queue.json sha256 ${report.snapshot.queueHash})`);
  console.log(`arms      base ${BASE.slice(0, 8)} (git archive) and head (this tree, working copy)`);

  for (const [label, root] of [
    ["base", "archive"],
    ["head", "tree"],
  ]) {
    const probeFile = path.join(WORK, `probe-${label}.txt`);
    writeFileSync(probeFile, "0", "utf8");
    const arm = await measureArm({ label, root, snapshotDir: path.join(snap, "state"), probeFile });
    arms.push(arm);
    report.arms.push({ ...arm, stop: undefined, log: undefined, base: undefined });
    console.log(
      `server    ${label.padEnd(4)} cold ${String(arm.coldMs).padStart(7)} ms (${String(arm.coldStats).padStart(4)} stats) · warm ` +
        `${arm.warmMs.map((n) => `${n} ms`).join(", ")} (min ${arm.warmMin}, median ${arm.warmMedian}) · tree stats per read ` +
          `${arm.warmStats.join("/")} (min ${arm.statsMin}) · idle creep ${arm.idleStats}/500 ms`,
    );
    if (arm.profile) {
      const ops = arm.profile.operations || {};
      console.log(`          profile: ${arm.profile.totalMs} ms total · operations ${JSON.stringify(ops)}`);
    }
    console.log(`          rows ${arm.rows} (withTree ${arm.withTree}, openWithTree ${arm.openWithTree}, worktreeGone ${arm.gone})`);
  }

  if (!NO_BROWSER) {
    const playwright = loadPlaywright({ root: TREE });
    if (!playwright) {
      console.log("pane      BROWSER-HALF-NOT-RUN  no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)");
    } else {
      for (const arm of arms) {
        const pane = await paneArm({ label: arm.label, base: arm.base, chromium: playwright.chromium });
        report.pane.push(pane);
        console.log(
          `pane      ${arm.label.padEnd(4)} click->first row ${String(pane.firstRowMs).padStart(5)} ms · click->answer ${String(pane.settledMs).padStart(5)} ms · ` +
            `refreshing mark ${pane.firstMarkMs === null ? "not drawn" : `at ${pane.firstMarkMs} ms`} · rows ${pane.drewRows} · errors ${pane.pageErrors}`,
        );
      }
    }
  }

  console.log("");
  const [b, h] = arms;
  if (b && h) {
    console.log(
      `before/after  warm read ${b.warmMin}/${b.warmMedian} -> ${h.warmMin}/${h.warmMedian} ms (min/median) · tree stats per read ${b.statsMin} -> ${h.statsMin}` +
        `${b.rows ? ` · rows ${b.rows} (withTree ${b.withTree}, open ${b.openWithTree})` : ""}`,
    );
  }
  if (JSON_OUT) {
    writeFileSync(JSON_OUT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(`json      ${slash(JSON_OUT)}`);
  }
} finally {
  for (const arm of arms) await arm.stop().catch(() => {});
  if (!KEEP) rmSync(WORK, { recursive: true, force: true });
  else console.log(`kept      ${slash(WORK)}`);
}