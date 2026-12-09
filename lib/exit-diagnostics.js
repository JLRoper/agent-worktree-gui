// The panel's exit self-diagnostics.
//
// A panel that dies without reaching shutdown() - an external kill, a thrown boot, a route's process.exit -
// used to leave nothing but an exit code in the supervisor's err line (2026-12-08: code 4294967295 with no
// stack, no shutdown line, no way to tell what the process was holding). The exit hook writes one synchronous
// line naming the code, the heap, the rss, the uptime and the activity breadcrumb the process was in, before
// the process is gone. Synchronous on purpose: the exit event allows no async work, and a pipe write only
// survives with fs.writeSync. Uncaught exceptions and unhandled rejections get a marker line on stderr first,
// so the stack and the state land together instead of the stack alone.
import fs from "node:fs";

const MB = 1024 * 1024;

export function formatExitDiagnostics({ code, memoryUsage = {}, uptimeMs = 0, activity = "idle" } = {}) {
  const mb = (value) => Math.round((Number(value) || 0) / MB);
  const usage = memoryUsage || {};
  const seconds = Math.max(0, Math.round((Number(uptimeMs) || 0) / 1000));
  return `panel exit diagnostics: code=${Number(code) || 0} heapUsed=${mb(usage.heapUsed)}MB ` +
    `heapTotal=${mb(usage.heapTotal)}MB rss=${mb(usage.rss)}MB uptime=${seconds}s activity=${String(activity ?? "idle")}\n`;
}

// fd 1 by default (the out stream); a write that cannot reach stdout falls back to stderr, then to silence.
export function writeExitLine(line, fd = 1) {
  try { fs.writeSync(fd, line); } catch {
    try { fs.writeSync(2, line); } catch { /* nothing left to read it */ }
  }
}

export function installExitDiagnostics({
  activity = () => "idle",
  memory = () => process.memoryUsage(),
  uptime = () => process.uptime() * 1000,
  write = writeExitLine,
} = {}) {
  const safeActivity = () => {
    try { return activity() ?? "idle"; } catch { return "unknown"; }
  };
  process.on("exit", (code) => {
    try {
      write(formatExitDiagnostics({ code, memoryUsage: memory(), uptimeMs: uptime(), activity: safeActivity() }));
    } catch { /* the log itself failed */ }
  });
  process.on("uncaughtException", (error) => {
    write(`panel uncaught exception: ${error?.stack || String(error)}\n`, 2);
    process.exit(1);
  });
  process.on("unhandledRejection", (reason) => {
    write(`panel unhandled rejection: ${reason?.stack || String(reason)}\n`, 2);
    process.exit(1);
  });
}