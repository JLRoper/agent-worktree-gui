// Boots the real server.js against a throwaway config, so a test can assert what a route does
// rather than what its source says. No dependencies: child_process + fetch are both built in.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pidAlive, processInfo, stopPid, waitForPidGone } from "../lib/port-holder.js";
import { LIVE_AGE_MS, freezeSeedTimes, readFixtureClock, writeFixtureClock } from "./fixture-clock.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const slash = (p) => String(p || "").replace(/\\/g, "/");

export const GIT_TEST_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "never",
  GIT_ASKPASS: "echo",
};
const DEFAULT_EMAIL = ["tester", "example.invalid"].join(String.fromCharCode(64));
export const GIT_TEST_ID = [
  "-c",
  "user.name=Test",
  "-c",
  `user.email=${DEFAULT_EMAIL}`,
  "-c",
  "commit.gpgsign=false",
];

// ---- A FIXTURE REPO'S GIT IS A GIT NOBODY CONFIGURED ----------------------------------------------
//
// The host this suite runs on carries a GLOBAL ignore file - `core.excludesFile`, and git's own default
// `$XDG_CONFIG_HOME/git/ignore` when that key is unset - holding `reports/`, `reviews/`, `jlr/` and `*.secret.*` for
// EVERY repository on the machine. A throwaway repo inherits all of it, so `git add -A` inside a fixture silently
// stages nothing under a `reports/` directory: test/assistant-queue.test.js asserted a reason naming
// `docs/reports/answer.html`, a file its own fixture could never commit, and test/pipeline-fanout.test.js's lane
// commits died with "nothing to commit" for the same reason. Neither was a code defect; both read the host's ignore
// file as if it were the panel's behaviour.
//
// MEASURED, and it is why this is `-c core.excludesFile` and not an empty GIT_CONFIG_GLOBAL: pointing
// GIT_CONFIG_GLOBAL at an empty file with GIT_CONFIG_NOSYSTEM=1 STILL ignores `docs/reports/answer.html` on this
// host, because with core.excludesFile unset git falls back to its own XDG default, which is the same file. Naming an
// empty excludes file is the one setting that closes both doors, and it is the least invasive: the host's identity,
// autocrlf and system config stay exactly as the machine has them, so a fixture still measures the git installed here
// rather than a git stripped of everything.
//
// `-c` reaches more than the one command: git hands command-line config to its children through
// GIT_CONFIG_PARAMETERS, so a hook, or the git a `worktree add` starts, sees the same empty excludes file.
const FIXTURE_GIT_HOME = path.join(os.tmpdir(), "wag-fixture-git");
let fixtureExcludesPath = null;

/** The empty excludes file a fixture's git is pointed at. Created on first use, then reused for the whole process. */
export function fixtureExcludes() {
  if (fixtureExcludesPath) return fixtureExcludesPath;
  mkdirSync(FIXTURE_GIT_HOME, { recursive: true });
  const file = path.join(FIXTURE_GIT_HOME, "empty-excludes");
  if (!existsSync(file)) writeFileSync(file, "", "utf8");
  return (fixtureExcludesPath = file);
}

// The argv a fixture's OWN git helper carries, in the same place GIT_TEST_ID goes: ahead of the subcommand. A test
// that spawns git itself gets the same isolation the helper below has, instead of a second copy of this reasoning.
export const fixtureGitArgs = () => ["-c", `core.excludesFile=${fixtureExcludes()}`];

// One synchronous git helper for test and verify fixtures. Accepts either `git(cwd, ["status"])` or
// `git(cwd, "status")` and supplies a non-interactive environment plus commit identity flags so a
// throwaway repo does not need three `git config` subprocesses before its first commit.
// It supplies the empty excludes file above too, so no host ignore rule reaches a fixture repository.
//
// IT DOES NOT DATE THE COMMIT FOR YOU. A commit made at seed time is a wall clock the panel reads into the same
// `lastEdit` as the file mtimes (lib/scan.js), so a fixture that must repeat itself passes GIT_AUTHOR_DATE and
// GIT_COMMITTER_DATE from the fixture clock (tools/fixture-clock.mjs) - the two shared fixture modules do. A default
// date here was tried and reverted: a fixture whose newest commit falls outside the discovery window is classified
// old-tier and its rows are parked ("old tier: stat-gated until something moves"), which rewrites every kit-booted
// board in one go instead of fixing the clock this row is about.
export function git(cwd, ...rest) {
  let args = rest;
  let env = GIT_TEST_ENV;
  if (Array.isArray(rest[0])) {
    args = rest[0];
    if (rest[1] && typeof rest[1] === "object") {
      env = { ...GIT_TEST_ENV, ...(rest[1].env || rest[1]) };
    }
  }
  return execFileSync("git", ["-C", cwd, ...GIT_TEST_ID, ...fixtureGitArgs(), ...args], {
    encoding: "utf8",
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  })
    .split(String.fromCharCode(13))
    .join("")
    .trim();
}

export function ran(cwd, ...rest) {
  try {
    git(cwd, ...rest);
    return true;
  } catch {
    return false;
  }
}

// Write the test identity and gpgsign=false straight into .git/config instead of spawning three
// `git config` processes per fixture repository (on Windows each git.exe spawn costs 200-1500ms).
export function configureRepo(repo, { name = "Test", email = DEFAULT_EMAIL } = {}) {
  const cfgFile = path.join(repo, ".git", "config");
  if (!existsSync(cfgFile)) return;
  appendFileSync(
    cfgFile,
    `\n[user]\n\temail = ${email}\n\tname = ${name}\n[commit]\n\tgpgsign = false\n`,
    "utf8",
  );
}

// The POSIX shell Git itself runs a hook with. `sh` is not on a plain PowerShell PATH on Windows
// (Git keeps it under usr/bin, which only Git's own hook runner puts on PATH), so a test that
// hand-runs a hook borrows Git's shell; without this it gets ENOENT and reports an empty exit 1.
let gitShPath = null;
export function gitSh() {
  if (gitShPath) return gitShPath;
  try {
    execFileSync("sh", ["-c", "exit 0"], { stdio: "ignore", windowsHide: true });
    return (gitShPath = "sh");
  } catch {}
  try {
    const execPath = execFileSync("git", ["--exec-path"], { encoding: "utf8", windowsHide: true }).trim();
    for (const rel of ["../../../usr/bin/sh.exe", "../../../bin/sh.exe"]) {
      const candidate = path.resolve(execPath, rel);
      if (existsSync(candidate)) return (gitShPath = candidate);
    }
  } catch {}
  return (gitShPath = "sh");
}

// Ask the OS for a port that is free right now, then let go of it. The gap between close and the
// server's listen is a few milliseconds; a collision fails the boot with EADDRINUSE and the helper
// reports it instead of hanging.
export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// Kill the processes a sandbox panel left behind, not just the direct child `startPanel()` spawned. A panel that
// restarted itself (lib/panel-restart.cjs) hands the sandbox to a detached supervisor whose pid is the owner in
// `logs/.server-log-lock/owner`, and whose current child is named by `logs/server.pid`. Stopping only the original
// child leaves that supervisor respawning replacements forever: on 2026-12-17, panel-restart.test.js's cleanup did
// exactly that and 15 abandoned supervisor+server pairs held 1.2 GB. The lock owner (a supervisor) is stopped first
// with its tree, so it cannot revive the child, then the pid-file child if it is still alive. Both are proven by
// their command line (the sandbox path, or `server.js`) before anything is signalled.
const normPath = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// WHO OWNS THE LOG LOCK. The owner file is `{pid, token, startedAt}` since row 1645, and a bare pid before it, so
// every reader here reads both: the pid is what a teardown needs and the shape it arrived in is not its business.
export function ownerPid(file) {
  let text = "";
  try {
    text = String(readFileSync(file, "utf8")).trim();
  } catch {
    return 0;
  }
  if (/^[1-9]\d{0,9}$/.test(text)) {
    const bare = Number(text);
    return Number.isInteger(bare) && bare > 0 ? bare : 0;
  }
  try {
    const rec = JSON.parse(text);
    const pid = Number(rec && rec.pid);
    return Number.isInteger(pid) && pid > 0 ? pid : 0;
  } catch {
    return 0;
  }
}

async function sandboxProcessProof(pid, dir) {
  if (!pidAlive(pid)) return false;
  try {
    const info = await processInfo(pid);
    const command = normPath(info.command);
    if (!command) return false;
    if (command.includes(normPath(dir))) return true;
    return /(^|[/\s"'=])server\.js(\s|"|'|$)/.test(command);
  } catch {
    return false;
  }
}

export async function stopSandboxPanelProcesses(dir) {
  const logs = path.join(dir, "logs");
  const pidIn = (rel) => {
    try {
      const n = Number(String(readFileSync(path.join(logs, rel), "utf8")).trim());
      return Number.isInteger(n) && n > 0 ? n : 0;
    } catch {
      return 0;
    }
  };
  const targets = [];
  for (const pid of [ownerPid(path.join(logs, ".server-log-lock", "owner")), pidIn("server.pid")]) {
    if (!pid || targets.includes(pid)) continue;
    if (await sandboxProcessProof(pid, dir)) targets.push(pid);
  }
  for (const pid of targets) {
    try {
      await stopPid(pid);
    } catch {
      /* already gone */
    }
  }
  for (const pid of targets) {
    try {
      await waitForPidGone(pid, { timeoutMs: 5000, stepMs: 50 });
    } catch {
      /* best effort: the dir removal below retries */
    }
  }
  return targets;
}

// ---- A PANEL THAT HAS TO BE KILLED IS NAMED, NOT LEFT FOR A SWEEP (row 1660) -----------------------------
//
// The line below is the ONE shape both halves of the leak story print: tools/reap-test-panels.mjs prints
// `reaped pid <pid> port <port> <dir>` for a panel the NEXT run finds, and the kit prints the same for a panel its
// own stop() had to kill, so a leftover reads identically in a test's log and in the pretest sweep's.
export function reapLine({ pid, port, dir, why = "" }) {
  return `reaped pid ${pid} port ${port} ${slash(dir)}${why ? ` (${why})` : ""}`;
}

// How long a panel gets to leave through its own stdin door, how long after a signal, and how long after the kill.
// A healthy stop answers in tens of milliseconds; these are the bounds a stuck one is held to.
const STOP_DOOR_MS = 6_000;
const STOP_SIGNAL_MS = 3_000;
const STOP_KILL_MS = 4_000;

// A panel with no projects, no gateway key and its own HERMES_HOME: it can answer HTTP but
// it cannot spawn anything, which is exactly what a route test wants. `dir` lets a test hand in a folder it has
// already seeded (a legacy store to migrate), and `keep` leaves that folder behind on stop() so the SAME sandbox
// can be booted a second time — the only way to prove what a restart does.
//
// `reuseConfig` is the second half of that: boot the folder's EXISTING config.json instead of writing the defaults
// over it, keeping every key the last run (or a route it answered) wrote. Only the port and the paths this kit
// derives are refreshed, because the test needs a free port and the same throwaway store. Without it a restart test
// silently proves that the kit's defaults survive a restart, not the setting under test.
//
// `port` pins the listener instead of asking the OS for one. A measurement whose brief names a port (7200-and-up
// slots running side by side, each told which port is its own) has to answer on THAT port, or the report cannot
// prove which panel its numbers came from; the boot fails loudly on EADDRINUSE rather than landing somewhere else.
//
// `root` boots a DIFFERENT checkout — a `git archive` of another branch or of main — through this same kit. It is
// how a failing-first proof is made: the same gate, run against the code before the change and after it, with no
// second worktree to clean up. Absent, the panel is the one beside this file.
//
// `freeze` is the fixture clock (tools/fixture-clock.mjs). Before every boot the sandbox's repos are stamped so the
// mtimes the panel's liveness signal reads are an input to the fixture and not the wall clock. The default stamps
// them to one instant recorded in `dir/fixture-clock.json`, so a re-boot of the SAME sandbox reads a byte-identical
// board: the seed keeps that instant and anything the harness wrote between boots keeps its own clock. A fixture that
// means its rows to read LIVE passes `{ ageMs }` (60 s by default, which is what the default does); a snapshot fixture
// that wants "not live" passes `{ at: FIXTURE_INSTANT }`; and a harness that seeds its own deliberate ages - the
// ranking harness's 1-minute and 20-minute trees - passes `false` and owns the clock itself.
export async function startPanel({ token = null, config = {}, env = {}, dir: givenDir = null, keep = false, reuseConfig = false, port: fixedPort = null, root = ROOT, freeze = {}, configInDataDir = false, nodeArgs = [] } = {}) {
  const dir = givenDir || (await mkdtemp(path.join(os.tmpdir(), "wtgui-test-")));
  const repos = path.join(dir, "repos");
  await mkdir(repos, { recursive: true });
  const port = fixedPort || (await freePort());
  const cfgPath = path.join(dir, "config.json");
  // THE FIXTURE'S CLOCK RECORD is read before the config is written: a fixture module that stamped its own absolute
  // clock (kind-fixture does) records it here, and it carries the one setting a snapshot fixture needs with it -
  // `tierDays`. A project whose newest commit is older than that window is parked on the hourly stat gate and its rows
  // never get a liveness reading, so a fixture dated months back without this boots a board of parked rows.
  const clockRecord = readFixtureClock(dir);
  const cfg = {
    port,
    host: "127.0.0.1",
    scanRoots: [repos],
    threads: 1,
    worktreeSeconds: 60,
    midSeconds: 60,
    dormantSeconds: 60,
    slowSeconds: 60,
    refreshSeconds: 60,
    fetchSeconds: 60,
    projects: [],
    jobsFile: path.join(dir, "logs", "jobs.json"),
    assistantFile: path.join(dir, "logs", "assistant.json"),
    // The discovery cache is a path, not a directory under jobsFile, and it defaults to
    // cwd/logs/projects.json. Without this line the sandbox boots with the developer's own cache:
    // "empty scan root" then still holds every project the real panel discovered, /api/fetch sweeps
    // them over the network, and /api/reload resets the connection mid-sweep (ECONNRESET).
    projectsCacheFile: path.join(dir, "logs", "projects.json"),
    ...(clockRecord && Number(clockRecord.tierDays) > 0 ? { tierDays: Number(clockRecord.tierDays) } : {}),
    ...config,
  };
  // The existing file wins when a test is re-booting its own sandbox: every key the last process (or a route it
  // answered) wrote is the thing under test, and only the port and the derived paths are refreshed here.
  let boot = cfg;
  if (reuseConfig && existsSync(cfgPath)) {
    try {
      const stored = JSON.parse(await readFile(cfgPath, "utf8"));
      boot = { ...stored, ...{ port, jobsFile: cfg.jobsFile, assistantFile: cfg.assistantFile, projectsCacheFile: cfg.projectsCacheFile }, ...config };
    } catch {
      /* an unreadable config is the fresh boot's problem, not this branch's */
    }
  }
  await writeFile(cfgPath, JSON.stringify(boot, null, 2), "utf8");

  // THE FIXTURE CLOCK, stamped before every boot. `fixture-clock.json` remembers the instant this sandbox was first
  // stamped - the kit writes it, or a fixture module writes it when it chooses an absolute clock (kind-fixture does).
  // A recorded instant wins, so a consumer of a snapshot fixture boots the snapshot's clock and not the kit's live
  // default; a re-boot re-uses it, so two boots of the same board agree on `lastEdit` to the millisecond; and only
  // entries older than the first stamp are touched, so a file the harness wrote between boots keeps its own clock and
  // a gate that edits a tree mid-run still sees the row wake up.
  if (freeze !== false) {
    const opts = freeze && typeof freeze === "object" ? freeze : {};
    const saved = readFixtureClock(dir);
    const ageMs = Number(opts.ageMs ?? LIVE_AGE_MS);
    let at = opts.at || (saved && saved.at) || null;
    const frozeAt = saved && Number(saved.frozeAt) ? Number(saved.frozeAt) : Date.now();
    if (!at) {
      at = new Date(Date.now() - ageMs);
    }
    if (!saved || opts.at) writeFixtureClock(dir, { at, ageMs });
    freezeSeedTimes(repos, { at, onlyOlderThan: frozeAt });
  }

  const out = [];
  const child = spawn(process.execPath, [...nodeArgs, "server.js"], {
    cwd: root,
    env: {
      ...process.env,
      // WHERE THE CONFIG LIVES. A sandbox normally names its file outright (`PANEL_CONFIG`). `configInDataDir` boots
      // the OTHER home lib/paths.js resolveConfigPath knows: the same file, written in the folder the panel keeps its
      // state in, found through the moved-copy rule with no PANEL_CONFIG in the environment. A test needs that second
      // home to prove /api/state names WHICH file supplied a cap (queue row 1230), because PANEL_CONFIG always wins
      // when it is set and would answer for both.
      ...(configInDataDir ? { WAG_HOME: dir, WAG_SCRATCH: path.join(dir, "scratch") } : { PANEL_CONFIG: cfgPath }),
      HERMES_HOME: path.join(dir, "hermes"),
      CLAUDE_CONFIG_DIR: path.join(dir, "claude"),
      PANEL_PARENT_WATCH_STDIN: "1",
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
      GIT_ASKPASS: "echo",
      // THE SANDBOX'S GIT IS A FIXTURE'S GIT TOO. The panel runs git itself - a report's untracked half is
      // `git status --porcelain` in routes/reports.js - so an empty excludes file only on the KIT's own calls would
      // leave the panel reading this host's global ignore, and a fixture that writes an untracked report would
      // measure the host's rule instead of the route. GIT_CONFIG_COUNT goes on the CHILD's environment only, never
      // exported into this process, so the developer's own git in the same run is untouched.
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "core.excludesFile",
      GIT_CONFIG_VALUE_0: fixtureExcludes(),
      // The write token comes from the environment and nowhere else: loadConfig() ignores a "token" key
      // in config.json (loudly), so a sandbox that needs one sets PANEL_TOKEN for the child instead.
      ...(token ? { PANEL_TOKEN: token } : {}),
      // A test must never reach the developer's own gateway: an empty key alone still leaves the panel
      // dialling the real listener on 127.0.0.1:8642 and logging 401s there. Point the sandbox at a dead
      // loopback port too, so a route that calls the gateway fails locally without touching it.
      API_SERVER_KEY: "",
      API_SERVER_URL: "http://127.0.0.1:9",
      ...env,
    },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdin.on("error", () => {});
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => out.push(d));
  child.stderr.on("data", (d) => out.push(d));

  let exited = null;
  child.on("exit", (code, signal) => {
    exited = { code, signal };
  });

  // ---- THE DOOR A PANEL IS STOPPED THROUGH, AND WHAT HAPPENS WHEN IT IS NOT ENOUGH (row 1660) -------------
  //
  // A sandbox panel is spawned with PANEL_PARENT_WATCH_STDIN=1, and that turns a CLOSED STDIN into the panel's own
  // shutdown door: server.js calls `shutdown(0)`, the same function SIGINT and SIGTERM call, which flushes the job
  // store, stops the pipelines, kills the children the panel started (lib/child-tree.js) and closes the listener.
  // `child.kill()` is NOT that door on Windows: it is TerminateProcess, the panel runs no handler at all, and
  // everything it started is left running with nobody owning it. This stop() used to go straight to `child.kill()`,
  // which is how the worker that landed PR #1724 came to kill two sandbox panels by pid while the next pretest sweep
  // reaped one more - a harness that starts a panel has to be able to stop it through the same door it started it.
  //
  // So: close the door FIRST and wait a bounded time; a child that ignores the door is signalled, then killed by pid;
  // and every process that had to be killed is NAMED with its pid and port, in the same words
  // tools/reap-test-panels.mjs prints for a panel a later run finds (`reaped pid <pid> port <port> <dir>`), so a leak
  // shows up in the log instead of waiting for a sweep to find it. A panel that survives all of that is said out
  // loud as a SURVIVOR, never left for the next run.
  const reaped = [];
  const stopLines = [];
  let stopped = null;
  const say = (line) => {
    stopLines.push(line);
    console.log(line);
  };
  const nameReap = (why, pid = child.pid) => {
    const line = reapLine({ pid, port, dir, why });
    reaped.push({ pid, port, dir, why, line });
    say(line);
  };
  // Resolve when this child has exited, or with null after `ms`. The exit record kept above is the source, so a panel
  // stopped by its own shutdown and one that died both answer the same shape. The timer is NOT unref'd: this is a
  // bounded wait and the caller is held until it answers (an unref'd timer can let the loop drain under the promise).
  function waitExitWithin(ms) {
    if (exited) return Promise.resolve(exited);
    return new Promise((done) => {
      const timer = setTimeout(() => done(null), ms);
      child.once("exit", (code, signal) => {
        clearTimeout(timer);
        done({ code, signal });
      });
    });
  }

  // ONE STOP, EVERY EXIT PATH. This is the handle's stop(), and it is ALSO what a boot that never becomes ready calls
  // before it throws: a failed startPanel() cannot leave a child for a sweep to find.
  async function stopPanel() {
    if (stopped) return stopped;
    let how = exited ? "it had already exited" : "";
    if (!exited) {
      // 1. THE PANEL'S OWN DOOR. `end()` delivers EOF to the child's stdin, which shuts it down through its own
      //    handler. A stdin that is already gone is nothing to stop - the wait below answers what happened.
      try {
        if (child.stdin && !child.stdin.destroyed && child.stdin.writable) child.stdin.end();
      } catch {
        /* an stdin already closed by a test is not a failure to stop */
      }
      if (await waitExitWithin(STOP_DOOR_MS)) how = "the stdin door";
    }
    if (!exited) {
      // 2. THE FALLBACK, NAMED. A child that ignores the closed stdin is signalled, then killed by pid, and the kill
      //    is REPORTED with its pid and port instead of being left for the next run to reap silently. The line prints
      //    whichever of the two landed, because both mean the same thing to the reader: this stop needed the hammer,
      //    so something about the child is worth looking at.
      const why = "the child ignored the closed stdin";
      child.kill();
      if (!(await waitExitWithin(STOP_SIGNAL_MS))) {
        try {
          await stopPid(child.pid);
        } catch {
          /* the liveness check below is the answer */
        }
        await waitExitWithin(STOP_KILL_MS);
      }
      if (exited) {
        how = "killed after the door failed";
        nameReap(why);
      } else {
        how = "a survivor";
        say(`panel-testkit: SURVIVOR pid ${child.pid} port ${port} ${slash(dir)} - stop() could not end it`);
      }
    }
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr?.destroy();
    // 3. THE PANEL'S OWN SURVIVORS. A panel that bounced through lib/panel-restart.cjs hands the board to a detached
    //    supervisor, whose pid is the lock owner and whose current child is named by logs/server.pid. Those are the
    //    processes the direct child's exit does not take with it, and each one stopped here is named like a reaped
    //    panel rather than counted silently.
    const left = await stopSandboxPanelProcesses(dir);
    for (const pid of left) {
      if (pidAlive(pid)) say(`panel-testkit: SURVIVOR pid ${pid} port ${port} ${slash(dir)} - a supervisor stop() could not end`);
      else nameReap("a supervisor the panel left behind", pid);
    }
    if (!keep) await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    stopped = { pid: child.pid, port, dir, how, reaped: [...reaped], lines: [...stopLines] };
    return stopped;
  }

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 25_000;
  for (;;) {
    if (exited) {
      // A boot that died on its own is still a boot that must not leave its sandbox dir behind.
      await stopPanel();
      throw new Error(`panel exited before it was ready (${JSON.stringify(exited)}):\n${out.join("")}`);
    }
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) {
      // THE FAILED BOOT STOPS THROUGH THE SAME DOOR (row 1660). `child.kill()` here was an exit path that ran no
      // handler: a panel that answered late was left running with its whole child tree, and the throw hid it.
      await stopPanel();
      throw new Error(`panel did not answer /api/health within 25s:\n${out.join("")}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  // A sandbox that outlives its test runner is a panel nobody is watching: this file is what the pretest sweep
  // (tools/reap-test-panels.mjs) reads to tell one from the live board. It names the PID, the port the panel
  // answered on and the moment it started — all three are checked again before anything is killed.
  try {
    await writeFile(path.join(dir, "sandbox.json"), JSON.stringify({ pid: child.pid, port, dir, root, startedAt: new Date().toISOString() }), "utf8");
  } catch (error) {
    // A boot that cannot record itself is not a boot anybody can reap: stop it here, through the door, before the throw.
    await stopPanel();
    throw error;
  }

  return {
    base,
    port,
    dir,
    repos,
    configPath: cfgPath,
    home: path.join(dir, "hermes"),
    log: () => out.join(""),
    pid: child.pid,
    // THE PANEL'S OWN DOOR OUT, for a test that must stop it on purpose rather than kill it (queue row 1259).
    // PANEL_PARENT_WATCH_STDIN=1 (set above) makes a closed stdin call `shutdown(0)`, which is the same function
    // SIGINT and SIGTERM call; `child.kill()` is not that door, because on Windows it is TerminateProcess and the
    // panel runs no handler at all. stop() below is the supported way; this is the raw pipe for a fixture that
    // closes it itself.
    stdin: child.stdin,
    // Resolve when this child has exited, or with null after `ms`. The exit record the kit already keeps is the
    // source, so a panel stopped by its own shutdown and one that died both answer the same shape.
    waitExit(ms = 10_000) {
      return waitExitWithin(ms);
    },
    // Let this child stop holding the process open: the process handle and its three pipes are what keep a test
    // worker's event loop non-empty after its tests answer. `boot()` calls this, because a test file must never be
    // parked by a panel it forgot; a harness calls stop() itself and never needs it.
    unref() {
      child.unref();
      for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.unref?.();
    },
    // STOP THROUGH THE PANEL'S OWN DOOR, THEN NAME WHAT SURVIVED IT. Resolves with the record of how the child went
    // (`how`) and every process this stop had to reap (`reaped`), and prints each reap line as it happens.
    stop: stopPanel,
    // What stop() answered, for a fixture that asserts on the lifecycle instead of on the console: `how` is the
    // door, a signal, the kill fallback, or a survivor; `reaped` and `lines` are what was printed.
    get stopReport() {
      return stopped;
    },
    get reaped() {
      return reaped;
    },
  };
}

// ---- the registry: a booted panel cannot outlive the file that booted it --------------------------------
//
// A panel is a child process plus three pipes, and Node's runner only lets a test FILE exit once its event loop is
// empty. A test that throws between `startPanel()` and its own `panel.stop()` line therefore strands that child: the
// worker never exits, `node --test` waits on it forever, and the file's summary is the last thing anyone sees. That
// is the stall docs/reports/npm-test-stall-2026-11-28.html measured - every test answered, nine workers parked on a
// server.js child they were never told to stop - and row 569 fixed it in ONE file with a local copy of this net.
//
// Two things, and the first is the one that cannot fail:
//
//   1. `boot()` starts the panel, keeps it in this file's registry, and UNREFS it: the child process handle and its
//      three pipes stop holding the worker's event loop, so a panel nobody stopped can no longer park the file. The
//      worker reaches its end whatever the hooks do, and the stranded child sees its stdin close and shuts itself
//      down (PANEL_PARENT_WATCH_STDIN, the same net row 569 relied on).
//   2. `stopBootedPanels()` stops everything this file booted and has not stopped itself. The file registers it once,
//      at module scope, as `after(stopBootedPanels);`. That is the graceful stop: it frees the port and removes a
//      `keep: false` sandbox at the moment the file ends.
//
// Why the registry sweep is not the guarantee: a hook's timing follows where the module being loaded first suspends,
// not where the hook is written. Measured on test/waves-write.test.js, whose preamble awaits a panel before it
// declares a single test: a hook registered while the kit was imported ran 2.3 s before that file's first boot, with
// the registry empty, and swept nothing - and the same line written in the file's own body ran at the same wrong
// moment. A sweep on `beforeExit` is no better: it fires wherever the loop happens to drain, which with an unref'd
// child can be between two awaits inside one test, and it stopped a panel a later assertion still used. So the sweep
// is the graceful path and the unref is the cure.
//
// The per-test `t.after(() => panel.stop())` line stays the fast path: it frees the child and the port the moment
// the test is done, and `stop()` removes the panel from the registry. The file-level sweep is the net for every path
// that never reaches that line. Prove it with tools/panel-boot-proof.mjs: a copy of a converted file with every
// per-test hook stripped - and a boot that throws before any stop - still exits on its own.
const bootedPanels = new Set();

// Stop the panel, then forget it. A stop that throws leaves it registered, so the file-level sweep still tries it.
function registered(panel) {
  const stop = panel.stop.bind(panel);
  panel.stop = async () => {
    const answer = await stop();
    bootedPanels.delete(panel);
    return answer;
  };
  return panel;
}

// Start a panel, and keep it until it is stopped. The one call a test file needs on top of startPanel().
export async function boot(options = {}) {
  const panel = registered(await startPanel(options));
  bootedPanels.add(panel);
  // The belt under the net: a panel that outlives its sweep must still not be able to hold the worker open.
  panel.unref();
  return panel;
}

// Stop everything this file booted and has not stopped itself, newest first (the newest boot is usually the one a
// failed test left behind). Failures are collected, never thrown: a throwing hook hides the runner's own summary,
// which is the one line a stalled file never printed.
export async function stopBootedPanels() {
  const live = [...bootedPanels].reverse();
  bootedPanels.clear();
  const results = [];
  for (const panel of live) {
    try {
      await panel.stop();
      results.push({ pid: panel.pid, port: panel.port, dir: panel.dir, stopped: true });
    } catch (error) {
      results.push({ pid: panel.pid, port: panel.port, dir: panel.dir, stopped: false, error: String(error?.message || error) });
    }
  }
  return results;
}

// What this file has booted and not yet stopped, for a test or a tool that wants to say so.
export const panelsBooted = () => [...bootedPanels].map((panel) => ({ pid: panel.pid, port: panel.port, dir: panel.dir, base: panel.base }));

// Poll `fn()` until it returns a truthy value or `timeoutMs` expires. Used across the verification harnesses
// so each script does not carry its own copy of the polling loop.
export async function waitFor(fn, { timeoutMs = 30_000, stepMs = 150, what = "condition", silent = false } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    let got = false;
    try {
      got = await fn();
    } catch {
      got = false;
    }
    if (got) return got;
    if (Date.now() > until) {
      if (!silent) console.log(`      (timed out after ${timeoutMs}ms waiting for ${what})`);
      return false;
    }
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

// Poll `/api/state` until `predicate(state)` holds, or throw with the answers the wait actually saw.
//
// A WAIT MUST SAY WHAT IT NEVER SAW (queue row 1557). The old throw carried only `projects: demo (1 rows)`, so the
// 202 s red at test/turnover-ref.test.js:293 could not say whether the board was answering a different fact, the same
// fact for two minutes, or nothing at all - three states with three different fixes. Every answer the wait gets is
// kept as one line, and the throw carries all of them with the moment each first appeared: what the board said, when
// it changed, and for how long the last answer stood. `watch(state)` shapes one answer into that line (the caller
// knows which fields it is waiting on); without it the line is the projects summary the old message carried.
//
// `stallAfter` is the other half: a wait on an answer that has stopped changing is not a slow wait, it is a wait on
// something that will never settle, and it fails AT ONCE naming the answer it kept getting. Opt-in (0 = off)
// because a board may legitimately hold one answer between two passes; the caller that knows which pass owes it the
// change is the one that can say how many passes of the same answer is too many. Note that the shape is whatever
// `watch` returns: a line carrying a stamp that moves every pass will never stall, so a caller watching for one fact
// should shape the line from that fact.
//
// `panel` is the kit's own handle (`startPanel`/`boot`). When it is passed, the failure appends the tail of the
// panel's own log - which pass ran, what it refused - because the log is where a stuck read explains itself.
const WAIT_ANSWERS_KEPT = 24;

function waitTail(text, lines = 12, width = 240) {
  const all = String(text || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const kept = all.slice(-lines);
  return kept.map((line) => (line.length > width ? `${line.slice(0, width)}...` : line)).join("\n");
}

function waitSeconds(ms) {
  return `${(Number(ms || 0) / 1000).toFixed(1)}s`;
}

export async function waitForState(
  base,
  predicate,
  what = "state condition",
  { timeout = 30_000, interval = 150, watch = null, stallAfter = 0, panel = null } = {},
) {
  const started = Date.now();
  const until = started + timeout;
  let last = null;
  let reads = 0;
  let line = "";
  let since = started;
  let dropped = 0;
  const answers = [];
  const summaryOf = (state) => (state?.projects || []).map((p) => `${p.name} (${(p.worktrees || []).length} rows)`).join(", ") || "none";
  // One answer, as one line. A `watch` that throws is the caller's bug, not the wait's: fall back to the summary
  // rather than losing the timeline to it.
  const shapeOf = (state) => {
    if (typeof watch !== "function") return `projects: ${summaryOf(state)}`;
    try {
      return String(watch(state) ?? "");
    } catch (error) {
      return `watch() threw: ${String((error && error.message) || error)}`;
    }
  };
  const timeline = () => {
    const rows = answers.map((row) => `  +${waitSeconds(row.at)}  ${row.line}`);
    if (dropped) rows.splice(Math.min(rows.length, 12), 0, `  ... ${dropped} more answer(s) not shown`);
    return rows.length ? rows.join("\n") : "  (no answer was read)";
  };
  const panelLog = () => {
    const tail = panel && typeof panel.log === "function" ? waitTail(panel.log(), 12) : "";
    return tail ? `\npanel log, last 12 lines:\n${tail}` : "";
  };
  for (;;) {
    try {
      const r = await fetch(`${base}/api/state`);
      if (r.ok) {
        last = await r.json();
        reads += 1;
        if (predicate(last)) return last;
        const seen = shapeOf(last);
        if (seen !== line) {
          line = seen;
          since = Date.now();
          answers.push({ at: since - started, line: seen });
          if (answers.length > WAIT_ANSWERS_KEPT) {
            answers.splice(Math.floor(WAIT_ANSWERS_KEPT / 2), 1);
            dropped += 1;
          }
        }
      }
    } catch {
      /* transient socket reset during reload - retry until timeout */
    }
    if (stallAfter > 0 && line && Date.now() - since >= stallAfter) {
      throw new Error(
        `the state stopped changing while waiting for ${what}: the same answer for ${waitSeconds(Date.now() - since)} over ` +
          `${reads} read(s), so nothing more is coming\n  last answer: ${line}\n  never saw: ${what}\n` +
          `  answers, oldest first (+ms from the first read):\n${timeline()}${panelLog()}`,
      );
    }
    if (Date.now() > until) {
      throw new Error(
        `timed out waiting for ${what}; projects: ${summaryOf(last)}\n` +
          `  waited ${waitSeconds(Date.now() - started)} over ${reads} read(s) (every ${interval}ms), ` +
          `${answers.length + dropped} distinct answer(s), the last one standing ${waitSeconds(Date.now() - since)}\n` +
          `  never saw: ${what}\n  answers, oldest first (+ms from the first read):\n${timeline()}${panelLog()}`,
      );
    }
    await new Promise((r) => setTimeout(r, interval));
  }
}

// Poll `/api/state` until the worktree row at `treePath` exists (and satisfies `predicate` when given).
export async function waitForRow(base, project, treePath, { predicate = null, what = null, timeout = 30_000, interval = 150 } = {}) {
  const wantPath = slash(treePath).toLowerCase();
  const until = Date.now() + timeout;
  let lastRow = null;
  for (;;) {
    try {
      const r = await fetch(`${base}/api/state`);
      if (r.ok) {
        const state = await r.json();
        const projects = project ? (state.projects || []).filter((p) => p.name === project) : state.projects || [];
        for (const p of projects) {
          const hit = (p.worktrees || []).find((w) => slash(w.path).toLowerCase() === wantPath);
          if (hit) {
            lastRow = hit;
            break;
          }
        }
        if (lastRow && (!predicate || predicate(lastRow))) return lastRow;
      }
    } catch {
      /* transient socket reset during reload — retry until timeout */
    }
    if (Date.now() > until) {
      throw new Error(`timed out waiting for ${what || `row ${treePath}`}; row: ${JSON.stringify(lastRow ? { path: lastRow.path, release: lastRow.release } : null)}`);
    }
    await new Promise((r) => setTimeout(r, interval));
  }
}

// Slice a `// ---- <name> ... // ---- end <endName>` region out of a classic script for unit testing.
export function sliceRegion(src, name, endName = name) {
  const begin = src.indexOf(`// ---- ${name}`);
  const end = src.indexOf(`// ---- end ${endName}`);
  if (!(begin >= 0 && end > begin)) throw new Error(`missing region // ---- ${name} in source`);
  return src.slice(src.indexOf("\n", begin) + 1, end);
}

// EVERY region with one name, from a source that is more than one file. public/queue-cards.js was cut into three
// files (public/board/queue-{row,drag,detail}.js) and each keeps the `// ---- the queue sub-tab` pair, so a test that
// drives the whole pane asks for all of them in one text and evaluates the page's own bodies, moved but unchanged.
export function sliceRegions(src, name, endName = name) {
  const lines = src.split("\n");
  const out = [];
  let open = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const at = lines[i].indexOf("// ---- ");
    if (at < 0 || lines[i].slice(0, at).trim() !== "") continue;
    const body = lines[i].slice(at + "// ---- ".length);
    if (open < 0) {
      if (body.startsWith(name)) open = i + 1;
    } else if (body.startsWith(`end ${endName}`)) {
      out.push(lines.slice(open, i).join("\n"));
      open = -1;
    }
  }
  if (!out.length) throw new Error(`missing region // ---- ${name} in source`);
  return out.join("\n");
}

// The queue cards' source AS THE PAGE LOADS IT: the three cuts in load order, then the entry point that builds them.
// A cut that has not landed yet is an empty string rather than an error, so one call serves every stage of the split.
const QUEUE_CARD_FILES = ["board/queue-row.js", "board/queue-drag.js", "board/queue-detail.js", "queue-cards.js"];
export function queueCardsSource() {
  return QUEUE_CARD_FILES.map((rel) => {
    const abs = path.join(ROOT, "public", rel);
    return existsSync(abs) ? readFileSync(abs, "utf8") : "";
  }).join("\n");
}

// THE TASK PIPELINE WINDOW'S FACTORY, AS THE PAGE LOADS IT. public/assistant/task-pipeline-window.js is a classic
// script that publishes window.WMApp.taskPipelineWindow, and public/assistant.js calls it at load, immediately before
// its own settings region ends. Three tests slice that call into their region (assistant-thresholds, queue-sweep-backoff
// and wake-times cut from the settings marker to the talking-to-the-server one), so their slice RUNS the page's wiring
// and has to be handed the page's own factory: a stub accepts a bag with a dependency missing, and the factory is the
// one thing that refuses it by name.
let pipeWindowFactory = null;
export function taskPipelineWindowFactory({ document: doc = null } = {}) {
  // A caller that drives a press needs the script's own `document` bound, and gets a factory of its own: the cached
  // one holds no page, and the wiring reads `document` at call time.
  if (doc) {
    const bound = { WMApp: {} };
    new Function("window", "document", readSource("public/assistant/task-pipeline-window.js"))(bound, doc);
    return bound.WMApp.taskPipelineWindow;
  }
  if (pipeWindowFactory) return pipeWindowFactory;
  const sandbox = { WMApp: {} };
  new Function("window", readSource("public/assistant/task-pipeline-window.js"))(sandbox);
  if (typeof sandbox.WMApp.taskPipelineWindow !== "function") {
    throw new Error("public/assistant/task-pipeline-window.js publishes no window.WMApp.taskPipelineWindow factory");
  }
  pipeWindowFactory = sandbox.WMApp.taskPipelineWindow;
  return pipeWindowFactory;
}

// The console's source AS THE PAGE LOADS IT. public/board/console.js was cut four ways (row #533, card 9 of
// docs/reports/module-separation-2026-11-28.html): the entry point keeps the line vocabulary, and console-stream,
// console-tools, console-rows and job-line are classic scripts beside it. A cut that has not landed yet is an empty
// string rather than an error, so one helper serves every stage of the split. CRLF is normalised because every caller
// treats the source as text and slices it by marker.
const CONSOLE_FILES = [
  "board/console.js",
  "board/console-stream.js",
  "board/console-tools.js",
  "board/console-rows.js",
  "board/job-line.js",
];
export function consoleSource() {
  return CONSOLE_FILES.map((rel) => {
    const abs = path.join(ROOT, "public", rel);
    return existsSync(abs) ? readFileSync(abs, "utf8").replace(/\r\n/g, "\n") : "";
  }).join("\n");
}

// The same files as <script> tags in the same order, for a fixture page that serves THIS checkout's public/**. The
// console's cuts are page globals, so a fixture that loads the entry point alone loads a console with holes in it.
export function consoleScriptTags() {
  return CONSOLE_FILES.filter((rel) => existsSync(path.join(ROOT, "public", rel)))
    .map((rel) => `<script src="/public/${rel}"></script>`)
    .join("\n");
}

const sourceCache = new Map();
// THE REPLIES MODULE, AS THE PAGE LOADS IT. public/board/replies.js is the barrel public/index.html names, and the
// behaviour lives in the pieces under public/board/replies/ that the shell loads before it (drafts, queue, render,
// send). A reader that wants a function out of the module reads all of them, joined in page order, so the function
// follows a split without every reader being edited. On a tree with no pieces this is the one file.
const REPLY_PIECES = ["drafts.js", "queue.js", "render.js", "send.js"];
export function readRepliesModule() {
  const dir = path.join(ROOT, "public", "board", "replies");
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".js"));
  } catch {
    names = [];
  }
  const files = names.length
    ? [...REPLY_PIECES.filter((n) => names.includes(n)), ...names.filter((n) => !REPLY_PIECES.includes(n)).sort()].map((n) =>
        path.join("public", "board", "replies", n),
      )
    : [path.join("public", "board", "replies.js")];
  return files.map((rel) => readSource(rel).replace(/\r\n/g, "\n")).join("\n");
}

export function readSource(relPath) {
  const abs = path.resolve(ROOT, relPath);
  if (!sourceCache.has(abs)) sourceCache.set(abs, readFileSync(abs, "utf8"));
  return sourceCache.get(abs);
}

// THE PAGE IS app.js PLUS THE MODULES THE MOVES CUT OUT OF IT. public/board/question.js holds the question band now
// (cut 3, row 1361) and public/turn-question.js holds its renderers (an earlier cut), and public/index.html loads
// both BEFORE app.js into the page's one global scope, so a test that slices app.js by a marker which used to sit
// inside a moved block is reading a page that no longer exists in one file. This puts each module's declarations back
// where the move left its banner (RECOMMENDED_RE back in the block it was cut from, in turn-question.js) so those
// markers still name the SHIPPED bodies - not a rewrite, the module's own bytes - and the page the test runs is the
// page the browser runs. A source with no move banner is returned untouched.
const QUESTION_BAND_BANNER = "// ---- the agent's own question lives in public/board/question.js";
// THE SENTENCE THAT ENDS THE BAND'S RECORD, and only there: cut 3 left TWO banners in app.js that begin with the text
// above - the door near the top of the file ("... and is re-exported here", where window.WMApp.question re-exports the
// names) and the record further down, where the block actually sat. A match that starts at the FIRST banner runs all the
// way to this sentence at the end of the RECORD, and on 2026-12-24 that span was 105,980 characters: 106 KB of the page
// deleted (the path helpers at app.js:1446, the collapse cascade at 1501, FIXED_CARDS at 1703, the tier selector at
// 1808) and replaced with the band. Every marker in that span answered "missing markers", which is what test/turn-fold
// and test/tiered-collapse reported as 11 red tests. The record is the LAST banner, so that is where the band goes back.
const QUESTION_BAND_RECORD_END = "The door is window.WMApp.question, at the top of this file.";
let movedPage = null;
function pageWithMovedModules(src) {
  const text = String(src);
  const hasBand = text.includes(QUESTION_BAND_BANNER);
  const hasRenderers = text.includes("THE QUESTION RENDERERS MOVED OUT OF THIS FILE.");
  if (!hasBand && !hasRenderers) return text;
  if (movedPage && movedPage.src === text) return movedPage.out;
  let out = text;
  if (hasBand) {
    const bandSrc = readFileSync(path.join(ROOT, "public", "board", "question.js"), "utf8");
    const bandAt = bandSrc.indexOf("const questionPicks");
    // Sliced by index, not replaced by a regular expression, so the anchor is the banner this source's own record
    // carries rather than the first one a pattern happens to find.
    const startAt = bandSrc && bandAt >= 0 ? out.lastIndexOf(QUESTION_BAND_BANNER) : -1;
    const endAt = startAt < 0 ? -1 : out.indexOf(QUESTION_BAND_RECORD_END, startAt);
    if (bandAt >= 0 && startAt >= 0 && endAt > startAt) {
      const after = out.indexOf("\n", endAt);
      out = out.slice(0, startAt) + bandSrc.slice(bandAt) + out.slice(after < 0 ? out.length : after + 1);
    }
  }
  const moduleSrc = readFileSync(path.join(ROOT, "public", "turn-question.js"), "utf8");
  const constAt = moduleSrc.indexOf("const RECOMMENDED_RE");
  const constEnd = moduleSrc.indexOf("\n", constAt);
  const bodyAt = moduleSrc.indexOf("const QUESTION_LONG_CHARS");
  if (constAt < 0 || constEnd < 0 || bodyAt < 0) return out;
  out = out.replace(
    /\/\/ RECOMMENDED_RE moved to public\/turn-question\.js[\s\S]*?by bare name from the page's one global scope\.\r?\n/,
    moduleSrc.slice(constAt, constEnd + 1),
  );
  out = out.replace(
    /\/\/ THE QUESTION RENDERERS MOVED OUT OF THIS FILE\.[\s\S]*?byte for byte\.\r?\n/,
    moduleSrc.slice(bodyAt),
  );
  movedPage = { src: text, out };
  return out;
}

export function sliceBetween(src, startMarker, endMarker, where = "") {
  const page = pageWithMovedModules(src);
  const a = page.indexOf(startMarker);
  const b = endMarker ? page.indexOf(endMarker, a + 1) : page.length;
  if (a < 0 || b < 0) throw new Error(`missing markers ${startMarker} .. ${endMarker || "EOF"}${where ? ` in ${where}` : ""}`);
  return page.slice(a, b);
}

export function createVerifier() {
  let checks = 0;
  let failures = 0;
  const ok = (name, cond, extra = "") => {
    checks += 1;
    if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
    else {
      failures += 1;
      console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ""}`);
    }
    return Boolean(cond);
  };
  const check = (name, got, want) => {
    checks += 1;
    const pass = JSON.stringify(got) === JSON.stringify(want);
    if (!pass) failures += 1;
    console.log(
      `${pass ? "PASS" : "FAIL"}  ${name}${
        pass ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`
      }`,
    );
    return pass;
  };
  return {
    ok,
    check,
    get checks() {
      return checks;
    },
    get failures() {
      return failures;
    },
  };
}

// POST with an optional token, returning status + parsed body. Used by the route tests so the
// assertion is about the answer, not about fetch's plumbing.
export async function post(base, route, { body, token, headers = {} } = {}) {
  const h = { "Content-Type": "application/json", ...headers };
  if (token) h["x-panel-token"] = token;
  const r = await fetch(`${base}${route}`, {
    method: "POST",
    headers: h,
    body: typeof body === "string" ? body : JSON.stringify(body ?? {}),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON — the caller can read text via the returned field */
  }
  return { status: r.status, json, text };
}
