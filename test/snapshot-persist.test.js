// The state-directory writer for the assembled snapshot (lib/snapshot-persist.js, queue row 1312), on its own: a real
// file under a temp directory, a synthetic clock, no panel.
//
// What this pins is the half a boot depends on. The file is one header line and the snapshot text byte for byte; a read
// that cannot be trusted (a truncation, a format version from another panel, a build time that disagrees with the
// snapshot's own `generatedAt`, an age past the limit) answers null with a reason in the log rather than a fragment; and
// the writer refuses a write per build - it costs nothing for text that did not move, and at most one write per
// interval otherwise.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  SNAPSHOT_PERSIST_MAX_AGE_MS,
  SNAPSHOT_PERSIST_MIN_INTERVAL_MS,
  SNAPSHOT_PERSIST_VERSION,
  createSnapshotPersist,
  readSnapshotFile,
  writeSnapshotFile,
} from "../lib/snapshot-persist.js";

function tmp() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-snapshot-persist-"));
  return { dir, file: path.join(dir, "state", "snapshot-cache.json") };
}

const BOARD = JSON.stringify({ generatedAt: "2026-12-20T06:11:28.000Z", tookMs: 1371, projects: [{ name: "p", worktrees: [{ path: "p/a" }] }] });
const AT = "2026-12-20T06:11:28.000Z";
const at = (iso) => Date.parse(iso);

test("a written frame reads back byte for byte, with its age", () => {
  const { file } = tmp();
  const out = writeSnapshotFile(file, { text: BOARD, at: AT });
  assert.ok(out.written > BOARD.length, "the write reports the whole document");
  const read = readSnapshotFile(file, { now: at(AT) + 5000 });
  assert.equal(read.text, BOARD, "the snapshot text is untouched - no escaping, no re-serialization");
  assert.equal(read.at, AT);
  assert.equal(read.ageMs, 5000);
  assert.equal(read.bytes, Buffer.byteLength(BOARD, "utf8"));
});

test("the write is atomic: a temp file is renamed, never left behind", () => {
  const { file } = tmp();
  writeSnapshotFile(file, { text: BOARD, at: AT });
  writeSnapshotFile(file, { text: `${JSON.stringify({ generatedAt: AT, projects: [] })}`, at: AT });
  const left = readdirSync(path.dirname(file)).filter((n) => n.endsWith(".tmp"));
  assert.deepEqual(left, [], "no partial document survives a write");
});

test("no file is the ordinary first boot: null, and nothing to say", () => {
  const { file } = tmp();
  const said = [];
  assert.equal(readSnapshotFile(file, { log: (l) => said.push(l) }), null);
  assert.deepEqual(said, [], "a missing file is not a log line");
});

test("a truncated frame is refused with the byte count that proves it", () => {
  const { file } = tmp();
  writeSnapshotFile(file, { text: BOARD, at: AT });
  const whole = readFileSync(file, "utf8");
  writeFileSync(file, whole.slice(0, Math.floor(whole.length / 2)), "utf8");
  const said = [];
  assert.equal(readSnapshotFile(file, { log: (l) => said.push(l) }), null);
  assert.match(said.join("\n"), /the header says \d+/);
});

test("a frame from another format version is refused, never guessed at", () => {
  const { file } = tmp();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: SNAPSHOT_PERSIST_VERSION + 1, at: AT, bytes: Buffer.byteLength(BOARD, "utf8") })}\n${BOARD}`, "utf8");
  const said = [];
  assert.equal(readSnapshotFile(file, { log: (l) => said.push(l) }), null);
  assert.match(said.join("\n"), /format version 2 is not 1/);
});

test("a header whose build time disagrees with the snapshot's generatedAt is refused", () => {
  const { file } = tmp();
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: SNAPSHOT_PERSIST_VERSION, at: "2026-12-20T07:00:00.000Z", bytes: Buffer.byteLength(BOARD, "utf8") })}\n${BOARD}`, "utf8");
  const said = [];
  assert.equal(readSnapshotFile(file, { log: (l) => said.push(l) }), null);
  assert.match(said.join("\n"), /generatedAt disagree/);
});

test("an old frame is refused past the limit, with the age it reached", () => {
  const { file } = tmp();
  writeSnapshotFile(file, { text: BOARD, at: AT });
  const said = [];
  const read = readSnapshotFile(file, { now: at(AT) + SNAPSHOT_PERSIST_MAX_AGE_MS + 60_000, log: (l) => said.push(l) });
  assert.equal(read, null);
  assert.match(said.join("\n"), /past the 1440 minute limit/);
});

test("the throttle: unchanged text costs nothing, and a changed text waits its interval", () => {
  const { file } = tmp();
  let clock = at(AT);
  const writer = createSnapshotPersist({ file, now: () => clock, log: () => {} });
  assert.equal(writer.schedule(BOARD, AT), true, "the first text is written at once");
  assert.equal(writer.schedule(BOARD, AT), false, "the same text is refused before the window is even consulted");
  const moved = JSON.stringify({ generatedAt: new Date(clock + 1000).toISOString(), projects: [] });
  assert.equal(writer.schedule(moved, new Date(clock + 1000).toISOString()), false, "inside the interval: no write");
  assert.ok(writer.stats().pendingBytes > 0, "the change is HELD, not dropped");
  assert.equal(writer.stats().timerArmed, true, "and a timer is armed to write it when the interval expires");
  clock += SNAPSHOT_PERSIST_MIN_INTERVAL_MS;
  assert.equal(writer.flush(), true, "the held change is written when the interval allows it");
  const s = writer.stats();
  assert.equal(s.written, 2);
  assert.equal(s.skippedUnchanged, 1);
  assert.equal(s.skippedThrottle, 1);
  assert.equal(s.failures, 0);
  assert.ok(existsSync(file));
});

test("a throttled change reaches the file on the timer, without another build", async () => {
  const { file } = tmp();
  const writer = createSnapshotPersist({ file, now: () => Date.now(), minIntervalMs: 40, log: () => {} });
  const first = JSON.stringify({ generatedAt: new Date().toISOString(), projects: [] });
  const second = JSON.stringify({ generatedAt: new Date(Date.now() + 1).toISOString(), projects: [{ name: "x", worktrees: [] }] });
  assert.equal(writer.schedule(first, new Date().toISOString()), true);
  assert.equal(writer.schedule(second, new Date().toISOString()), false, "inside the interval");
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(writer.stats().written, 2, "the timer wrote the held text with no further build");
  assert.ok(readFileSync(file, "utf8").includes('"name":"x"'), "the file holds the held text, not the first one");
});

test("a quiet panel writes nothing at all after its first text", () => {
  const { file } = tmp();
  let clock = at(AT);
  const writer = createSnapshotPersist({ file, now: () => clock, log: () => {} });
  writer.schedule(BOARD, AT);
  for (let i = 0; i < 20; i += 1) {
    clock += 5000;
    writer.schedule(BOARD, new Date(clock).toISOString());
  }
  const s = writer.stats();
  assert.equal(s.written, 1, "one write, however many builds answered the same bytes");
  assert.equal(s.skippedUnchanged, 20);
});

test("a writer with no file is a no-op, and never throws", () => {
  const writer = createSnapshotPersist({ file: null, log: () => {} });
  assert.equal(writer.schedule(BOARD, AT), false);
  assert.equal(writer.read(), null);
  assert.equal(writer.stats().written, 0);
});

test("a directory that does not exist yet is created for the write", () => {
  const { dir } = tmp();
  const file = path.join(dir, "deep", "state", "snapshot-cache.json");
  writeSnapshotFile(file, { text: BOARD, at: AT });
  assert.ok(existsSync(file));
  rmSync(dir, { recursive: true, force: true });
});
