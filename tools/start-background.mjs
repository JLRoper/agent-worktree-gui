// Detached launcher with an acknowledgement containing the actual server pid, not the supervisor pid.
import path from "node:path";
import { existsSync, lstatSync } from "node:fs";
import { fileURLToPath } from "node:url";
import panelLog from "../lib/panel-log.cjs";
// The handover record (row restartHandoverStall). This file is what the machine-level watchdog runs, so it is the
// recovery path's entry point: a request that never reached `bound` is failed out loud HERE, before the start is
// decided, instead of resting at `requested` while the watchdog's own log line is the only trace of an attempt.
import panelHandover from "../lib/panel-handover.cjs";
import { portAnswers } from "../lib/port-guard.js";
import { resolveLayout } from "../lib/paths.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layout = resolveLayout({ here: root });
const logs = layout.paths.logsDir;
try {
  const pidFile = path.join(logs, "server.pid");
  panelLog.validatePaths(pidFile, path.join(logs, "server.out.log"), path.join(logs, "server.err.log"));
  const legacyDir = path.join(root, "logs");
  const legacyPid = path.join(legacyDir, "server.pid");
  // `candidate` answers "is a panel already running", and it may be the legacy folder: an install started before
  // the data directory existed keeps its pid file in logs/ beside this script, and start-background.cmd promises that
  // one is still honoured. `recordDir` answers "whose handover is this", and it is ONLY this instance's own log
  // directory. Row 1553 measured what settling the other folder cost: a sandbox with no pid file yet settled the
  // checkout's logs/, left its OWN stalled handover at `requested`, and printed a stranger's id - then marked that
  // stranger's record as serving. A folder this config did not name is not this instance's to write.
  let candidate = pidFile;
  let foreign = false;
  if (!existsSync(pidFile) && existsSync(legacyDir)) {
    const st = lstatSync(legacyDir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw new Error(`unsafe legacy log directory: ${legacyDir}`);
    foreign = path.resolve(legacyDir) !== path.resolve(logs);
    candidate = legacyPid;
  }
  // A SERVING BOARD IS NEVER DISTURBED. Settle an open handover only when nothing answers on the port: while a
  // replacement is still booting its record can be open and older than the bound, and calling that a failure while
  // it comes up would be the false alarm this fix must not add. A probe that cannot be made counts as "nothing
  // answers" - the start below then decides, exactly as it did before this change.
  const port = Number(layout.config.port) || 0;
  let answering = false;
  if (port) {
    try {
      answering = await portAnswers("127.0.0.1", port);
    } catch {
      answering = false;
    }
  }
  let settled = { wrote: false };
  // The record is read from THIS instance's log directory, beside the pid file this version writes - never from the
  // legacy folder `candidate` may name, whose record belongs to the install that wrote it.
  const recordDir = path.dirname(pidFile);
  if (!answering) {
    settled = panelHandover.settleHandover(recordDir, { by: "launcher" });
    if (settled.wrote) console.log(`handover ${settled.record?.id || "(no id)"}: ${settled.state} - ${settled.reason}`);
    // Nothing in this instance's folder to settle, and a checkout's legacy logs/ is sitting there: say which folder
    // was left alone and where this panel's record actually lives, in one line, so the silent non-settle row 1553
    // found is impossible.
    else if (foreign) console.log(`handover: settled nothing in ${legacyDir} - that is the checkout's legacy log folder, not this panel's (${recordDir})`);
  }
  const oldPid = panelLog.readPid(candidate);
  if (oldPid) {
    let alive = true;
    try { process.kill(oldPid, 0); } catch (e) { if (e.code === "ESRCH") alive = false; else if (e.code !== "EPERM") throw e; }
    if (alive) throw new Error(`already running as PID ${oldPid} -- use stop-background.cmd first`);
  }
  const { supervisor, pid } = await panelLog.launchSupervisor(path.join(root, "server.js"), pidFile, path.join(logs, "server.out.log"), path.join(logs, "server.err.log"));
  supervisor.disconnect();
  // The record that was just settled closed with a failed line; name the process that is now starting, in the same
  // record, so a reader of the file does not have to correlate it with this console.
  if (settled.wrote) panelHandover.markServing(recordDir, { pid, by: "launcher" });
  console.log(`started PID ${pid} -- log: ${path.join(logs, "server.out.log")}`);
} catch (e) {
  console.error(`could not start panel: ${e.message}`);
  process.exitCode = 1;
}
