// A SANDBOX PANEL THAT STAYS BOOTED, SO THE 625-ROW CLICK ARM IS PAID FOR ONCE AND THEN RE-TAKEN.
//
// The arm's price was never the arm: 625 rows cost 36 min 45 s to build and read on this host (queue row KEY-741984),
// three attempts to take the number ended with the board still reading (docs/reports/click-arm-warm-read-3.43.169-2026-12-24.html),
// and the panel's row store is IN MEMORY (lib/store.js), so re-booting the same fixture directory re-reads every row.
// The only thing that makes the click number repeatable is a panel that is booted once and left alone, and this tool
// is that panel's lifecycle:
//
//   node tools/click-arm-sandbox.mjs boot [--projects 25] [--rows 25] [--threads 4] [--timeout 240]
//   node tools/click-arm-sandbox.mjs status [--write]
//   node tools/click-arm-sandbox.mjs stop [--purge]
//
// WHERE IT LIVES. `$CLICK_ARM_SANDBOX`, else `%LOCALAPPDATA%/Temp/wag/click-arm-warm` (`<tmpdir>/wag/click-arm-warm`
// off Windows). The fixture, the config, the panel's state and its logs are all under that one directory, and
// `warm-panel.json` in it is the record: pid, port, version, what the boot cost, and when the board finished reading.
//
// WHAT IT MUST NEVER TOUCH. The reader's live panel and its store. Three rules, each one checked rather than assumed:
//
//   1. ITS OWN PORT. A free port is taken from the OS, and 7331 (the live panel's) is refused by name. The live
//      panel's URL is read from `$(git rev-parse --git-common-dir)/wtgui-hooks/panel` and its port is refused too.
//   2. ITS OWN STATE. The panel is started with `PANEL_CONFIG` pointing at this directory's config.json, and
//      lib/paths.js puts a PANEL_CONFIG instance's state in `<dir of that config>/logs` - never in `~/.wag`. The job
//      store, the assistant files, the projects cache and the queue all land there; `stop` names them.
//   3. NO PARENT WATCH. tools/panel-testkit.mjs spawns a panel with PANEL_PARENT_WATCH_STDIN=1, which ends it when
//      the test's stdin closes. A warm sandbox is the opposite: it is spawned detached, its output goes to files, and
//      it outlives this script until `stop` ends it.
//
// A SECOND BOOT IS NOT A SECOND PANEL. If `warm-panel.json` names a pid that is still alive and answering on its own
// port, `boot` reports the panel it found and exits 0. Two panels on one fixture directory would be two boards
// fighting for the same `.worktrees`, which is the defect this rule exists to stop.
//
// THE READ IS NOT WAITED FOR HERE. `boot` returns once the panel answers /api/health, because the read is 30 to 60
// minutes and a boot script that blocks for it cannot be bounded. `status` reports the read as a rate
// (`read of rows, rows/min`), and the first `status` that sees the board fully read writes `readDoneAt`/`readMs` into
// the record: that, plus `builtMs` and `bootMs`, is the cold-boot number a warm run is contrasted against.
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, freePort, git, fixtureExcludes } from "./panel-testkit.mjs";
import { LIVE_AGE_MS, freezeSeedTimes, readFixtureClock, writeFixtureClock } from "./fixture-clock.mjs";

export const SANDBOX_ENV = "CLICK_ARM_SANDBOX";
export const RECORD_FILE = "warm-panel.json";
// The live panel's port, refused by name: a second listener on the reader's store would clobber jobs, queues and rules.
export const LIVE_PORT = 7331;
const DEFAULTS = { projects: 25, rows: 25, threads: 4, timeout: 240 };
// The fixture's own age: the page's tier gate parks a row whose repository has not moved, and every arm before this
// one froze the fixture 20 days back for the same reason (tools/verify-click-arm.mjs:171).
const FIXTURE_AGE_MS = 20 * 24 * 60 * 60 * 1000;

const argv = process.argv.slice(2);
const verb = argv[0] || "status";
const has = (flag) => argv.includes(flag);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);

export const sandboxDir = () => path.resolve(process.env[SANDBOX_ENV] || path.join(os.tmpdir(), "wag", "click-arm-warm"));
const recordPath = (dir) => path.join(dir, RECORD_FILE);
const configPath = (dir) => path.join(dir, "config.json");
export const readRecord = (dir) => {
  const at = recordPath(dir);
  if (!existsSync(at)) return null;
  try {
    return JSON.parse(readFileSync(at, "utf8"));
  } catch {
    return null;
  }
};
const writeRecord = (dir, rec) => writeFileSync(recordPath(dir), JSON.stringify(rec, null, 1), "utf8");

// ---- the live panel, read and never written ----------------------------------------------------------------------
export function liveBase() {
  try {
    const common = git(ROOT, ["rev-parse", "--git-common-dir"]).trim();
    const at = path.resolve(ROOT, common, "wtgui-hooks", "panel");
    const base = readFileSync(at, "utf8").trim().replace(/\/+$/, "");
    return base || null;
  } catch {
    return null;
  }
}
const portOf = (base) => {
  try {
    return Number(new URL(base).port) || null;
  } catch {
    return null;
  }
};

export async function getJson(base, route, ms = 8000) {
  const r = await fetch(`${base}${route}`, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${route} answered ${r.status}`);
  return r.json();
}

// A pid is alive if a signal zero can be sent to it. On Windows that is OpenProcess, which fails for a pid that is gone.
export function pidAlive(pid) {
  if (!Number.isInteger(Number(pid)) || Number(pid) <= 0) return false;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (err) {
    return err && err.code === "EPERM";
  }
}

export async function listening(port, ms = 1500) {
  if (!port) return false;
  return new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    const done = (ok) => {
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(ms, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

// ---- the fixture: real repositories with real linked worktrees, the shape every arm before this one used ----------
const commit = (where, message) => git(where, ["commit", "-q", "-m", message]);

function buildFixture(repos, { projects, rows }) {
  mkdirSync(repos, { recursive: true });
  for (let i = 1; i <= projects; i += 1) {
    const repo = path.join(repos, `arm-${String(i).padStart(2, "0")}`);
    git(repos, ["init", "-q", "-b", "main", repo]);
    writeFileSync(path.join(repo, "README.md"), `# arm fixture ${i}\n`, "utf8");
    writeFileSync(path.join(repo, ".gitignore"), ".worktrees/\n", "utf8");
    git(repo, ["add", "-A"]);
    commit(repo, "seed the arm fixture");
    // One checkout plus `rows - 1` linked worktrees is `rows` rows on the board, which is the count the arm reads back.
    for (let w = 1; w < rows; w += 1) git(repo, ["worktree", "add", "-q", "-b", `wt-${w}`, path.join(repo, ".worktrees", `w${w}`), "HEAD"]);
  }
}

const fixtureComplete = (repos, { projects }) => {
  if (!existsSync(path.join(repos, "arm-01"))) return false;
  for (let i = 1; i <= projects; i += 1) if (!existsSync(path.join(repos, `arm-${String(i).padStart(2, "0")}`))) return false;
  return true;
};

// ---- the panel's config: its own port, its own state folder, no network, no assistant ---------------------------------
function panelConfig(dir, port, { projects, rows, threads }) {
  const logs = path.join(dir, "logs");
  return {
    port,
    host: "127.0.0.1",
    scanRoots: [path.join(dir, "repos")],
    // The pool's worker count bounds the READ, not the click: every click sample is taken with the scan queue empty,
    // whose rule is the instrument's own (tools/measure-main-loop.mjs summarizeClicks). The arms before this one ran
    // threads 1 and took 36 to 51 minutes to read 520 of 625 rows; 4 is what makes the board takeable inside one
    // sitting, and the report says which value produced the cold number.
    threads,
    worktreeSeconds: 60,
    midSeconds: 60,
    dormantSeconds: 60,
    slowSeconds: 60,
    refreshSeconds: 60,
    fetchSeconds: -1,
    projects: [],
    jobsFile: path.join(logs, "jobs.json"),
    assistantFile: path.join(logs, "assistant.json"),
    projectsCacheFile: path.join(logs, "projects.json"),
    assistant: { enabled: false },
    tierSeed: "recent",
  };
}

async function boot(dir) {
  const projects = Number(opt("--projects", DEFAULTS.projects));
  const rows = Number(opt("--rows", DEFAULTS.rows));
  const threads = Number(opt("--threads", DEFAULTS.threads));
  const timeout = Number(opt("--timeout", DEFAULTS.timeout));
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  mkdirSync(path.join(dir, "runs"), { recursive: true });

  // A SECOND BOOT REPORTS THE PANEL IT FOUND. Two listeners on one fixture would race for the same worktrees.
  const found = readRecord(dir);
  if (found && pidAlive(found.pid) && (await listening(found.port))) {
    console.log(`already warm: pid ${found.pid} on ${found.base} (dir ${dir})`);
    console.log("nothing was started; run `stop` first if you mean to re-boot it");
    return 0;
  }

  const live = liveBase();
  const livePort = portOf(live);
  const repos = path.join(dir, "repos");
  let builtMs = 0;
  if (fixtureComplete(repos, { projects })) {
    console.log(`fixture already on disk at ${repos} (${projects} projects x ${rows} rows), not rebuilt`);
  } else {
    const at = Date.now();
    console.log(`building ${projects} repositories x ${rows} rows (${projects * rows} rows) at ${repos}`);
    buildFixture(repos, { projects, rows });
    builtMs = Date.now() - at;
    console.log(`fixture built in ${Math.round(builtMs / 1000)}s`);
  }
  // The fixture's clock is stamped before the boot, exactly as tools/panel-testkit.mjs:285 does it: a recorded instant
  // wins, and only entries older than that first stamp are touched.
  const saved = readFixtureClock(dir);
  const at = (saved && saved.at) || new Date(Date.now() - FIXTURE_AGE_MS).toISOString();
  if (!saved) writeFixtureClock(dir, { at, ageMs: FIXTURE_AGE_MS });
  freezeSeedTimes(repos, { at, onlyOlderThan: (saved && Number(saved.frozeAt)) || Date.now() });

  // THE PORT: the OS picks one, and the live panel's is refused by name even if the OS were to offer it.
  let port = await freePort();
  for (let tries = 0; (port === LIVE_PORT || port === livePort) && tries < 20; tries += 1) port = await freePort();
  if (port === LIVE_PORT || port === livePort) {
    console.log(`FAIL  the OS offered port ${port}, which belongs to the live panel: refusing to boot a second listener on it`);
    return 1;
  }
  const cfg = panelConfig(dir, port, { projects, rows, threads });
  writeFileSync(configPath(dir), JSON.stringify(cfg, null, 2), "utf8");

  const outFile = path.join(dir, "logs", "panel.out.log");
  const errFile = path.join(dir, "logs", "panel.err.log");
  const outFd = openSync(outFile, "a");
  const errFd = openSync(errFile, "a");
  const startedAt = new Date().toISOString();
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PANEL_CONFIG: configPath(dir),
      HERMES_HOME: path.join(dir, "hermes"),
      CLAUDE_CONFIG_DIR: path.join(dir, "claude"),
      // A dead loopback port: a sandbox must never reach the developer's gateway even to fail.
      API_SERVER_KEY: "",
      API_SERVER_URL: "http://127.0.0.1:9",
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
      GIT_ASKPASS: "echo",
      // The panel's own git must not read the host's global ignore while it judges fixture rows.
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.excludesFile",
      GIT_CONFIG_VALUE_0: fixtureExcludes(),
      // PANEL_PARENT_WATCH_STDIN is deliberately ABSENT: this panel is the warm sandbox, and it outlives this script.
    },
    detached: true,
    windowsHide: true,
    stdio: ["ignore", outFd, errFd],
  });
  child.unref();
  closeSync(outFd);
  closeSync(errFd);

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + timeout * 1000;
  let health = null;
  while (Date.now() < deadline) {
    if (!pidAlive(child.pid)) {
      const tail = existsSync(errFile) ? readFileSync(errFile, "utf8").split("\n").slice(-8).join("\n") : "(no stderr)";
      console.log(`FAIL  the panel exited before it answered /api/health (pid ${child.pid})\n${tail}`);
      return 1;
    }
    try {
      health = await getJson(base, "/api/health", 2000);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (!health) {
    console.log(`FAIL  the panel did not answer /api/health within ${timeout}s (pid ${child.pid}, log ${outFile})`);
    return 1;
  }
  const diag = await getJson(base, "/api/diagnostics").catch(() => ({}));
  const bootMs = Date.now() - Date.parse(startedAt);
  const rec = {
    pid: child.pid,
    port,
    base,
    dir,
    root: ROOT,
    version: health.version || diag.version || null,
    node: process.version,
    startedAt,
    threads,
    projects,
    rows: projects * rows,
    configPath: configPath(dir),
    logs: { out: outFile, err: errFile },
    builtMs,
    bootMs,
    readAt: null,
    readMs: null,
    bootedBy: "tools/click-arm-sandbox.mjs boot",
  };
  writeRecord(dir, rec);
  console.log(`warm sandbox: ${base} (pid ${child.pid}, version ${rec.version}, threads ${threads})`);
  console.log(`dir ${dir} - fixture and state are its own; the live panel at ${live || "?"} was not touched`);
  console.log(`boot ${Math.round(bootMs / 1000)}s${builtMs ? `, fixture ${Math.round(builtMs / 1000)}s` : ""}; the board is reading now - \`status\` reports the rate`);
  return 0;
}

// ---- status: is it up, how far has the board read, and what did the cold boot cost ---------------------------------
export async function boardRead(base) {
  const state = await getJson(base, "/api/state", 60_000);
  const rows = [];
  for (const p of state.projects || []) for (const w of p.worktrees || []) rows.push(w);
  const ellipsis = String.fromCharCode(8230);
  const read = rows.filter((w) => w.verdict && w.verdict !== ellipsis).length;
  let queue = null;
  try {
    const d = await getJson(base, "/api/diagnostics", 15_000);
    queue = {
      inFlight: d.scanQueue?.inFlight ?? null,
      size: d.scanQueue?.size ?? null,
      completed: d.scanQueue?.completed ?? null,
      loopLagMs: d.loopLag?.currentMs ?? null,
      loopLagMax1m: d.loopLag?.maxMs1m ?? null,
    };
  } catch {
    /* the queue reading is beside the fact, never the fact */
  }
  return { projects: (state.projects || []).length, rows: rows.length, read, queue };
}

async function status(dir) {
  const rec = readRecord(dir);
  if (!rec) {
    console.log(`no warm sandbox recorded at ${dir} (run \`boot\` first)`);
    return 1;
  }
  const alivePid = pidAlive(rec.pid);
  const alivePort = await listening(rec.port);
  let board = null;
  let health = null;
  try {
    health = await getJson(rec.base, "/api/health", 4000);
    board = await boardRead(rec.base);
  } catch {
    /* reported below as not answering */
  }
  const now = Date.now();
  const upMin = Math.round((now - Date.parse(rec.startedAt)) / 60000);
  console.log(`sandbox ${rec.base}  pid ${rec.pid} ${alivePid ? "alive" : "GONE"}, port ${alivePort ? "listening" : "closed"}`);
  console.log(`version ${health?.version || rec.version || "?"}  up ${upMin}m  threads ${rec.threads}  dir ${dir}`);
  if (board) {
    const settled = board.rows > 0 && board.read === board.rows && board.queue && board.queue.inFlight === 0 && board.queue.size === 0;
    console.log(`board ${board.read} of ${board.rows} rows read, ${board.projects} project(s), queue ${JSON.stringify(board.queue)}`);
    if (settled && !rec.readAt) {
      // The first status that sees the board fully read is the one that dates it: cold = fixture build + boot + read.
      rec.readAt = new Date().toISOString();
      rec.readMs = Date.parse(rec.readAt) - Date.parse(rec.startedAt);
      if (has("--write")) writeRecord(dir, rec);
      console.log(`READ DONE in ${Math.round(rec.readMs / 1000)}s after boot${has("--write") ? " (written to the record)" : " (pass --write to record it)"}`);
    } else if (rec.readAt) {
      console.log(`read completed at ${rec.readAt}, ${Math.round(rec.readMs / 1000)}s after boot`);
    }
    const coldMs = (rec.builtMs || 0) + (Date.parse(rec.readAt || now) - Date.parse(rec.startedAt));
    if (rec.readAt) console.log(`cold boot to a read board: ${Math.round(coldMs / 1000)}s (fixture ${Math.round((rec.builtMs || 0) / 1000)}s + boot and read ${Math.round((rec.readMs || 0) / 1000)}s)`);
    console.log(settled ? "READY: the arm can be taken against this panel (tools/verify-click-arm.mjs --full-board --attach " + rec.base + ")" : "NOT READY: the board is still reading");
    if (settled && alivePid) return 0;
    return 2;
  }
  console.log(alivePid && alivePort ? "the pid is alive but /api/state did not answer" : "the panel is not answering: run `stop` to clear the record, or `boot` to start a new one");
  return 1;
}

// ---- stop: end the panel that this record names, and say what it left on disk --------------------------------------
function dirFacts(dir) {
  const walk = (at, depth = 0) => {
    let bytes = 0;
    let files = 0;
    for (const e of readdirSync(at, { withFileTypes: true })) {
      const p = path.join(at, e.name);
      if (e.isDirectory()) {
        if (depth < 3) {
          const sub = walk(p, depth + 1);
          bytes += sub.bytes;
          files += sub.files;
        }
      } else {
        try {
          bytes += statSync(p).size;
          files += 1;
        } catch {
          /* a file that went away is not this report's business */
        }
      }
    }
    return { bytes, files };
  };
  const { bytes, files } = walk(dir);
  const top = readdirSync(dir).map((name) => {
    const p = path.join(dir, name);
    const st = statSync(p);
    return { name, dir: st.isDirectory(), bytes: st.isDirectory() ? null : st.size };
  });
  const repos = path.join(dir, "repos");
  return {
    dir,
    bytes,
    files,
    top,
    repos: existsSync(repos) ? readdirSync(repos).length : 0,
    runs: existsSync(path.join(dir, "runs")) ? readdirSync(path.join(dir, "runs")).length : 0,
  };
}

async function stop(dir) {
  const rec = readRecord(dir);
  if (!rec) {
    console.log(`no warm sandbox recorded at ${dir}: nothing to stop`);
    return 0;
  }
  // THE PID IS CHECKED AGAINST THE PORT BEFORE ANYTHING IS KILLED: a recycled pid must never be the panel's fault.
  let diagPid = null;
  try {
    diagPid = (await getJson(rec.base, "/api/diagnostics", 4000)).pid ?? null;
  } catch {
    /* not answering: either it is gone, or it is not ours */
  }
  const ours = rec.pid === diagPid || (!diagPid && !(await listening(rec.port)));
  if (!ours) {
    console.log(`REFUSED: ${rec.base} answers with pid ${diagPid} but the record names ${rec.pid}: that is not this sandbox, not killing it`);
    return 1;
  }
  const wasAlive = pidAlive(rec.pid);
  if (wasAlive) process.kill(rec.pid);
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline && ((await listening(rec.port)) || pidAlive(rec.pid))) {
    await new Promise((r) => setTimeout(r, 200));
  }
  const stillUp = (await listening(rec.port)) || pidAlive(rec.pid);
  console.log(`${wasAlive ? "stopped" : "was already stopped"}: pid ${rec.pid} on ${rec.base}${stillUp ? " STILL ALIVE after 10s" : " (port closed, pid gone)"}`);
  if (stillUp) {
    console.log("the record is kept so the next `stop` can try again");
    return 1;
  }
  const facts = dirFacts(dir);
  console.log(`left on disk at ${facts.dir}: ${(facts.bytes / 1048576).toFixed(1)} MB, ${facts.files} files`);
  console.log(`  this is the fixture (${facts.repos} repositories), the panel's own state under logs/, and ${facts.runs} run file(s) under runs/`);
  for (const t of facts.top) console.log(`  ${t.dir ? "<dir>" : String(t.bytes).padStart(9)}  ${t.name}`);
  if (has("--purge")) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    console.log(`purged ${dir}`);
    return 0;
  }
  // The record is KEPT on purpose: the next `boot` reads it, sees a dead pid and starts a fresh panel, and the
  // fixture and the runs stay where a report can cite them.
  console.log("nothing was deleted: `stop` ends the panel, `stop --purge` also removes the fixture and the runs");
  return 0;
}

// THE CLI RUNS ONLY WHEN THIS FILE IS THE COMMAND. tools/click-arm-warm-runs.mjs imports the helpers above (the
// directory rule, the record, the live panel's URL), and an import must not boot, stop or print anything.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dir = sandboxDir();
  let code = 0;
  if (verb === "boot") code = await boot(dir);
  else if (verb === "status") code = await status(dir);
  else if (verb === "stop") code = await stop(dir);
  else if (verb === "where") {
    console.log(dir);
    code = 0;
  } else {
    console.log("usage: node tools/click-arm-sandbox.mjs boot|status|stop|where [--projects 25] [--rows 25] [--threads 4] [--purge] [--write]");
    code = 1;
  }
  // NOT process.exit(): this script holds sockets from `fetch` and a detached child handle, and tearing the loop down
  // from under them aborts libuv (uv_async_send on a closing handle, seen on this host's Node). A code and a natural
  // drain exit cleanly, and the sandbox panel is detached so nothing here waits on it.
  process.exitCode = code;
}
