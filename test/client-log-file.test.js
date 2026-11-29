// THE DURABLE HALF OF THE PAGE'S RECORD: lib/client-log-file.js.
//
// What this file pins:
//   * an error or rejection is one line with the read time, the page, the level and the text;
//   * the file never exceeds its cap — it rotates to `.1` once, and the second archive replaces the first;
//   * a file that cannot be written costs nothing (no throw reaches the request).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createClientLogFile } from "../lib/client-log-file.js";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "client-log-file-"));

test("an error line carries the time, page, level and text", () => {
  const dir = tmp();
  try {
    const file = path.join(dir, "client.log");
    const sink = createClientLogFile({ file });
    sink.append({ at: "2026-11-29T06:00:00.000Z", page: "/board", level: "error", kind: "error", text: "boom" });
    const text = readFileSync(file, "utf8");
    assert.equal(text, "2026-11-29T06:00:00.000Z /board error error: boom\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the file rotates once at the cap, and the second archive replaces the first", () => {
  const dir = tmp();
  try {
    const file = path.join(dir, "client.log");
    const sink = createClientLogFile({ file, maxBytes: 200 });
    for (let i = 0; i < 12; i += 1) {
      sink.append({ at: "2026-11-29T06:00:00.000Z", page: "/", level: "error", kind: "error", text: `entry ${i}` });
    }
    assert.ok(existsSync(file), "the live file is there");
    assert.ok(existsSync(`${file}.1`), "and one archive");
    assert.equal(existsSync(`${file}.2`), false, "never a second archive");
    assert.ok(statSync(file).size <= 200, `the live file respects the cap (${statSync(file).size})`);
    assert.ok(statSync(`${file}.1`).size <= 200, `the archive respects the cap (${statSync(`${file}.1`).size})`);
    assert.match(readFileSync(file, "utf8"), /entry 11/, "the newest line is in the live file");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an empty sink and an unwritable file are both harmless", () => {
  assert.doesNotThrow(() => createClientLogFile({ file: null }).append({ text: "x" }));
  const dir = tmp();
  try {
    const blocker = path.join(dir, "not-a-dir");
    writeFileSync(blocker, "file");
    const sink = createClientLogFile({ file: path.join(blocker, "client.log") });
    assert.doesNotThrow(() => sink.append({ at: "now", page: "/", level: "error", kind: "error", text: "still fine" }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
