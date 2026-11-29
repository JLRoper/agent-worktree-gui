// THE PAGE'S ERRORS, ON DISK, WHEN THE PROCESS THAT HELD THE RING IS GONE.
//
// lib/client-log.js keeps the whole record in memory because that is what /api/diagnostics serves while the panel is
// up, and a bounded ring is what keeps an error storm from growing the heap. The cost is that a panel which crashes
// takes the ring with it — and the crash is exactly when a reader wants the page's last words. This file is the
// durable half: the error and rejection entries (never the console warnings — those are the storm) are appended to a
// capped log beside the server's own, rotating once at `maxBytes` so the disk cost is a hard 2x cap.
//
// It is synchronous on purpose: the caller is a request that is already answering, the volume is the error half of a
// rate-limited ingest, and an async queue would be one more thing to lose in the crash this file exists for.
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";

export const CLIENT_LOG_MAX_BYTES = 1024 * 1024;

const lineOf = (entry) => `${entry.at} ${entry.page} ${entry.level} ${entry.kind}: ${entry.text}\n`;

export function createClientLogFile({ file = null, maxBytes = CLIENT_LOG_MAX_BYTES } = {}) {
  if (!file) return { file: null, append: () => {}, size: () => 0 };

  // A file left by the previous run is still the file /api/diagnostics reports, so start from its real size.
  let size = existsSync(file) ? statSync(file).size : 0;
  function rotateIfNeeded(bytes) {
    const current = existsSync(file) ? statSync(file).size : 0;
    size = current;
    if (current > 0 && current + bytes > maxBytes) {
      try {
        renameSync(file, `${file}.1`);
      } catch {
        // Windows will not rename over an existing file: replace the older archive explicitly, once.
        try {
          rmSync(`${file}.1`, { force: true });
          renameSync(file, `${file}.1`);
        } catch {
          /* a file that cannot rotate is still better appended to than lost */
        }
      }
      size = 0;
    }
  }

  return {
    file,
    size: () => size,
    append(entry) {
      if (!entry || !entry.text) return;
      const text = lineOf(entry);
      const bytes = Buffer.byteLength(text);
      try {
        mkdirSync(path.dirname(file), { recursive: true });
        rotateIfNeeded(bytes);
        appendFileSync(file, text, "utf8");
        size += bytes;
      } catch {
        /* the ring is still the answer: a log file must never break the request that reported the error */
      }
    },
  };
}
