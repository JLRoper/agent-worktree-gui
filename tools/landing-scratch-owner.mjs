#!/usr/bin/env node
// tools/landing-scratch-owner.mjs - THE OWNER STAMP a proving box carries, and the retire that ends it (queue row 1698).
//
// THE DEFECT THIS CLOSES. Row 1643 landed the landing tree's record and the sweep that finishes a kill, and it counted
// the pile honestly: of 843 entries under the temp root, 805 are PROVING BOXES - the fixture repositories the test kits
// cut (`wtgui-land-pr-`, `wag-landing-cut-`, `wag-landing-no-ask-`) - and not one of them recorded who cut it. An
// unstamped box cannot be attributed, and an unattributable box is never deleted, so the pile could only grow. The
// sweep was never blind; the boxes were.
//
// THREE THINGS, one export each, and every one of them is a sentence the reader can check:
//
//   1. openProvingBox(prefix, { kit, t }) - THE CUT. `mkdtemp` as before, then a STAMP beside the box naming the pid,
//      the host, the kit, the run (when the environment carries one) and the moment. A `t` with `.after` retires the
//      box at the end of ITS test, which is the other half of the row: a test that cuts a box also collects it.
//   2. retireProvingBox(dir) - THE END. It removes the box and then the stamp, and only when the stamp is this
//      process's own: a kit never removes a box that another process cut, whatever a directory name says.
//   3. boxOwnerStatus(doc) - THE JUDGMENT the sweep asks. Three answers, and only one of them releases a box:
//        alive   - the pid exists AND its command line names this kit (or this box), or the run the stamp names is
//                  still running. A live test's box is NEVER touched.
//        dead    - the pid is gone, or it exists as another program. The box is the leftover of a killed test.
//        unknown - the process table cannot be read on this host, the stamp came from another host, or it names no
//                  pid. Kept: the cost of keeping is disk, the cost of taking is somebody's run in flight.
//
// WHY THIS IS NOT tools/verify-landing.mjs's ownerStatus(). The landing TREE's rule accepts a live pid only when its
// command line is the LANDER (`land-pr[-command].mjs`), which is right for a tree: nothing else may hold a landing's
// clone. Applied to a box that same rule reads a LIVE test run - `node ... land-pr-repo.test.js` - as "another
// program", calls it dead, and the sweep deletes the scratch of the very suite that is running. That is the one
// mistake this row must not make, so the box's matcher is its own and it is stated here rather than inferred.
//
// THE STAMP IS THE SAME DOCUMENT AS A LANDING TREE'S RECORD, deliberately: beside the box as
// `<box>.wag-landing.json`, and inside `<box>/.git/wag-landing-record.json` when the box has a `.git` of its own (a
// proving box usually does not - its repository is at `work/`). Two consequences, both wanted: the sweep's existing
// reader finds it with no second code path, and a stamp whose box is gone is collected by the sweep's existing
// stray-record branch. The two names are duplicated here rather than imported because tools/verify-landing.mjs
// imports THIS module: a cycle between the record's writer and its judge is not worth the twenty lines it saves.

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

/** The `kind` that tells a proving box's stamp from a landing tree's record. Nothing else in the stamp is optional. */
export const BOX_RECORD_KIND = "wag-landing-box";

/** The record file inside a tree, and the sidecar beside it. Kept identical to tools/verify-landing.mjs's pair. */
export const RECORD_INSIDE = "wag-landing-record.json";
export const RECORD_BESIDE_SUFFIX = ".wag-landing.json";

/** Where a box's stamp lives: beside it first (the box's own `.git` is at `work/`, not here). */
export function boxStampPaths(dir) {
  const at = path.resolve(dir);
  return { beside: `${at}${RECORD_BESIDE_SUFFIX}`, inside: path.join(at, ".git", RECORD_INSIDE) };
}

/**
 * Write a box's stamp. Best effort by design: a test must never fail because a note about its scratch directory could
 * not be written, and the caller is told so it can say that a killed run would leave a box nobody can attribute.
 */
export function writeBoxStamp(dir, doc) {
  const at = path.resolve(dir);
  const body = `${JSON.stringify({ version: 1, tree: at, name: path.basename(at), kind: BOX_RECORD_KIND, ...doc }, null, 2)}\n`;
  let wrote = 0;
  for (const target of [boxStampPaths(at).beside, boxStampPaths(at).inside]) {
    try {
      writeFileSync(target, body, "utf8");
      wrote += 1;
    } catch {
      /* the other copy, or the sidecar alone, is still a stamp */
    }
  }
  return wrote > 0;
}

/** Read whichever stamp a box carries: the inside copy first (it travels with a tree), then the sidecar. */
export function readBoxStamp(dir) {
  const at = path.resolve(dir);
  const { inside, beside } = boxStampPaths(at);
  for (const [file, from] of [[inside, "inside"], [beside, "beside"]]) {
    try {
      const doc = JSON.parse(readFileSync(file, "utf8"));
      if (doc && typeof doc === "object") return { doc, from, file };
    } catch {
      /* a stamp that cannot be read is a stamp that is not there */
    }
  }
  return null;
}

/** Remove both stamps. Called after the box itself is gone, so a held box keeps the stamp that names it. */
export function clearBoxStamp(dir) {
  const { inside, beside } = boxStampPaths(path.resolve(dir));
  for (const file of [beside, inside]) {
    try {
      rmSync(file, { force: true });
    } catch {
      /* a stamp that will not delete is a candidate the next sweep reports as a record beside no box */
    }
  }
}

// ---------- who owns a box ----------

// The command line of every live process, read ONCE and lazily. On Windows a process's working directory is not
// readable, so a shell sitting in a box with nothing on its command line is invisible here - a limit stated rather
// than papered over. `null` means the read did not answer, and an answer this host cannot give is never read as "the
// owner is gone": callers treat null as ALIVE.
let processTable;
export function processCommandLines({ force = false } = {}) {
  if (processTable !== undefined && !force) return processTable;
  const out = new Map();
  try {
    if (process.platform === "win32") {
      const ps = spawnSync(
        "powershell",
        ["-NoProfile", "-NonInteractive", "-Command", 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'],
        { encoding: "utf8", timeout: 20000, windowsHide: true },
      );
      if (ps.status !== 0 || !ps.stdout) {
        processTable = null;
        return null;
      }
      for (const line of ps.stdout.split("\n")) {
        const at = line.indexOf(" ");
        if (at < 0) continue;
        const pid = Number(line.slice(0, at).trim());
        if (Number.isFinite(pid) && pid > 0) out.set(pid, line.slice(at + 1));
      }
    } else {
      for (const name of readdirSync("/proc")) {
        if (!/^\d+$/.test(name)) continue;
        try {
          out.set(Number(name), readFileSync(`/proc/${name}/cmdline`, "utf8").split("\0").join(" "));
        } catch {
          /* a process that ended between the listing and the read */
        }
      }
    }
  } catch {
    processTable = null;
    return null;
  }
  processTable = out;
  return out;
}

const slash = (s) => String(s || "").toLowerCase().replace(/\\/g, "/");

/**
 * Does this command line belong to the process that cut `doc`'s box? Two answers, and both are the box's own:
 * the kit's file name, or the box's path. A node test runner names the file it runs on its child's command line, so
 * the kit's name is the reliable hook on this host; the box's path covers a kit that passes its own directory as an
 * argument.
 */
export function namesThisBox(line, doc) {
  const hay = slash(line);
  if (!hay) return false;
  const kit = slash(doc && doc.kit);
  if (kit && hay.includes(kit)) return true;
  const tree = slash(doc && doc.tree);
  return Boolean(tree && hay.includes(tree));
}

const liveRun = (run, liveRuns) => {
  if (!run || !liveRuns) return false;
  if (typeof liveRuns.has === "function") return liveRuns.has(run);
  return Array.from(liveRuns).includes(run);
};

/**
 * Judge a box's stamp. See the three answers at the head of this file; `liveRuns` is the panel's own job store read
 * as a set of running ids, so a run that is still working keeps the box its earlier shell cut even when that shell's
 * pid is gone (`tools/sweep-landing-scratch.mjs --live-runs-from <jobs.json>` is the reader's door to it).
 */
export function boxOwnerStatus(doc, { host = os.hostname(), table, readCommandLine = true, liveRuns = null } = {}) {
  const pid = Number(doc && doc.pid);
  const run = doc && doc.run ? String(doc.run) : "";
  const runIsLive = liveRun(run, liveRuns);
  if (!Number.isFinite(pid) || pid <= 0) {
    return runIsLive
      ? { state: "alive", why: `its stamp names no pid, but run ${run} is still running` }
      : { state: "unknown", why: "its stamp names no pid" };
  }
  if (doc.host && String(doc.host).toLowerCase() !== String(host).toLowerCase()) {
    return { state: "unknown", why: `it was cut on ${doc.host}, so this host cannot judge its pid ${pid}` };
  }
  try {
    process.kill(pid, 0);
  } catch (e) {
    if (e && e.code === "EPERM") return { state: "alive", why: `process ${pid} exists (this account cannot signal it)` };
    if (runIsLive) return { state: "alive", why: `the process that cut it (pid ${pid}) is gone, but run ${run} is still running` };
    return { state: "dead", why: `the test that cut it (pid ${pid}) is gone` };
  }
  if (!readCommandLine) return { state: "alive", why: `process ${pid} is still alive` };
  const lines = table === undefined ? processCommandLines() : table;
  if (!lines) return { state: "unknown", why: `process ${pid} is alive and this host will not read its command line` };
  const line = String(lines.get(pid) || "");
  if (namesThisBox(line, doc)) {
    return { state: "alive", why: `the test that cut it (pid ${pid}, ${doc.kit || "its kit"}) is still running` };
  }
  if (runIsLive) return { state: "alive", why: `pid ${pid} is another program, but run ${run} is still running` };
  return {
    state: "dead",
    why: `pid ${pid} now belongs to another program (${line.trim().slice(0, 90) || "no command line"}), so the test that cut it is gone`,
  };
}

// ---------- the cut, and the end ----------

/**
 * Cut a proving box that carries its owner. `prefix` is the kit's own family token, unchanged, so the sweep's
 * directory name rule still finds the box; the pid, host, kit and run are what an unattributed name never had.
 */
export function openProvingBox(prefix, { kit = "", t = null, root = os.tmpdir(), extra = {} } = {}) {
  const dir = mkdtempSync(path.join(root, prefix));
  writeBoxStamp(dir, {
    ...extra,
    pid: process.pid,
    host: os.hostname(),
    at: new Date().toISOString(),
    kit,
    run: process.env.WAG_RUN_ID || process.env.HERMES_RUN_ID || null,
  });
  if (t && typeof t.after === "function") t.after(() => retireProvingBox(dir));
  return dir;
}

/**
 * Retire a box this process cut: the box first, then the stamp. A box the OS will not release keeps its stamp, which
 * is what lets the next sweep name the holder instead of forgetting the directory. `force` is for the sweep and for a
 * fixture that is proving the refusal itself; a kit never passes it.
 */
export function retireProvingBox(dir, { force = false } = {}) {
  const at = path.resolve(dir);
  const stamp = readBoxStamp(at);
  const mine =
    stamp &&
    Number(stamp.doc.pid) === process.pid &&
    String(stamp.doc.host || "").toLowerCase() === String(os.hostname()).toLowerCase();
  if (!mine && !force) {
    return { removed: false, why: "its stamp is not this process's own, so a kit never removes another process's box" };
  }
  let held = null;
  try {
    rmSync(at, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
    if (existsSync(at)) held = "still there after the delete";
  } catch (e) {
    held = (e && e.code) || (e && e.message) || "unknown";
  }
  if (held) return { removed: false, why: `held (${held}), so its stamp stays for the next sweep to name it` };
  clearBoxStamp(at);
  return { removed: true, why: "removed, and its stamp cleared with it" };
}

/**
 * The stamp a kit writes when it needs a box whose owner is NOT itself (the sweep's own test does this, and so may a
 * kit that proves the refusal). Exported so a test never has to hand-build the document the judgment reads.
 */
export function stampAsOtherOwner(dir, { pid, host = os.hostname(), kit = "", run = null, at = new Date().toISOString() } = {}) {
  return writeBoxStamp(dir, { pid, host, at, kit, run, kind: BOX_RECORD_KIND });
}
