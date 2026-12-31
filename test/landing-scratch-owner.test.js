// THE OWNER STAMP A PROVING BOX CARRIES, AND THE THREE ANSWERS ITS JUDGE GIVES (queue row 1698).
//
// Row 1643 landed the sweep and counted the pile honestly: 805 of 843 entries under this host's temp root are proving
// boxes - the fixture repositories the test kits cut - and not one of them recorded who cut it, so no box could ever
// be proved dead and the sweep could only report. This file pins the missing half, one claim per test:
//
//   1. a box whose stamped owner is GONE is taken, and the verdict says the test that cut it is gone (RECLAIMED);
//   2. a box whose stamped owner is ALIVE and names this kit is kept - and the sweep never reads a live test run as
//      "another program" (REFUSED). This is the mistake that would delete a run's scratch in flight;
//   3. a stamped box whose pid now belongs to ANOTHER PROGRAM is taken: the pid was recycled, the owner did not move;
//   4. an UNSTAMPED box is kept whatever its age: a scratch tree with no stamp is unknown, not garbage;
//   5. a stamped box whose run is still RUNNING in the panel's job store is kept even when its pid is gone;
//   6. `retireProvingBox` removes its own box and its stamp, and refuses another process's box;
//   7. a second sweep immediately after the first takes nothing (idempotence), and the stamp a kit writes is the same
//      document the sweep's own reader finds.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  BOX_RECORD_KIND,
  boxOwnerStatus,
  boxStampPaths,
  openProvingBox,
  readBoxStamp,
  retireProvingBox,
} from "../tools/landing-scratch-owner.mjs";
import { readLandingRecord, sweepLandingScratch } from "../tools/verify-landing.mjs";

const KIT = "landing-scratch-owner.test.js";

// A pid that WAS a process and is gone: spawned, waited for, and checked dead before it is used as an owner.
function deadPid() {
  const child = spawnSync(process.execPath, ["-e", "process.exit(0)"], { encoding: "utf8", windowsHide: true });
  const pid = Number(child.pid);
  assert.ok(Number.isFinite(pid) && pid > 0, "the child that proved a dead pid has one");
  assert.throws(
    () => process.kill(pid, 0),
    (e) => e && e.code === "ESRCH",
    `pid ${pid} was expected to be gone the moment its process exited`,
  );
  return pid;
}

// A fixture root with a name of its own: the sweep only lists the landing families, so nothing under here can be
// mistaken for the live pile, and the whole root goes when the file ends.
function fixtureRoot(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-boxowner-"));
  t.after(() => {
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a fixture root left behind is not worth a failed run */
    }
  });
  return root;
}

// A box as a killed kit leaves it: the directory, something in it (so it is not the "empty leftover" shape), and the
// stamp beside it naming an owner the caller chooses.
function box(root, name, owner, extra = {}) {
  const dir = path.join(root, name);
  mkdirSync(path.join(dir, "work"), { recursive: true });
  writeFileSync(path.join(dir, "work", "README.md"), "a fixture repository the kit cut\n", "utf8");
  const doc = { kind: BOX_RECORD_KIND, pid: owner.pid, host: owner.host || os.hostname(), kit: owner.kit || KIT, at: extra.at || new Date().toISOString(), run: owner.run ?? null };
  writeFileSync(boxStampPaths(dir).beside, `${JSON.stringify({ version: 1, tree: dir, name, ...doc }, null, 2)}\n`, "utf8");
  return dir;
}

const named = (report, dir) => report.taken.some((hit) => path.basename(hit.path) === path.basename(dir) && !hit.path.endsWith(".wag-landing.json"));
const keptBecause = (report, dir) => (report.kept.find((hit) => path.basename(hit.path) === path.basename(dir)) || {}).why || "";

test("1. a box whose stamped owner is gone is taken, and the verdict names the dead test (RECLAIMED)", (t) => {
  const root = fixtureRoot(t);
  const dir = box(root, "wag-landing-cut-DEAD01", { pid: deadPid() });
  const report = sweepLandingScratch({ root, sizes: true, commandLine: false });
  assert.equal(report.ok, true, report.error || "");
  assert.equal(named(report, dir), true, `the dead box must be a candidate:\n${JSON.stringify(report.kept, null, 2)}`);
  const hit = report.taken.find((h) => h.path === dir);
  assert.match(hit.why, /the test that cut it \(pid \d+\) is gone/, hit.why);
  assert.match(hit.why, new RegExp(`kit ${KIT.replace(/\./g, "\\.")}`), "the verdict names the kit that cut it");
  assert.equal(hit.by, "record beside", "the stamp beside the box is the record that released it");
  assert.equal(hit.kind, "box", "a proving box, not a landing tree");
});

test("2. a box whose owner is ALIVE and names the kit is kept: a live test run is never another program (REFUSED)", (t) => {
  const root = fixtureRoot(t);
  const dir = box(root, "wtgui-land-pr-LIVE01", { pid: process.pid });
  // The command line node's runner gives this file's own process - the real shape measured on this host.
  const table = new Map([[process.pid, `"node.exe" --test-isolation=process ${KIT}`]]);
  const report = sweepLandingScratch({ root, sizes: true, table });
  assert.equal(named(report, dir), false, "a live test's box must never be a candidate");
  assert.match(keptBecause(report, dir), /the test that cut it \(pid \d+, landing-scratch-owner\.test\.js\) is still running/, keptBecause(report, dir));
});

test("3. a stamped box whose pid now belongs to ANOTHER program is taken: the pid was recycled, not the owner", (t) => {
  const root = fixtureRoot(t);
  const dir = box(root, "wtgui-land-pr-RECYCLE1", { pid: process.pid });
  const table = new Map([[process.pid, '"notepad.exe" notes.txt']]);
  const report = sweepLandingScratch({ root, table });
  assert.equal(named(report, dir), true, JSON.stringify(report.kept, null, 2));
  const hit = report.taken.find((h) => h.path === dir);
  assert.match(hit.why, /now belongs to another program \("notepad\.exe"/, hit.why);
});

test("4. an UNSTAMPED box is kept whatever its age, and the sweep says why", (t) => {
  const root = fixtureRoot(t);
  const dir = path.join(root, "wtgui-land-pr-UNSTAMP1");
  mkdirSync(path.join(dir, "origin.git"), { recursive: true });
  writeFileSync(path.join(dir, "origin.git", "HEAD"), "ref: refs/heads/main\n", "utf8");
  const report = sweepLandingScratch({ root, sizes: true, commandLine: false });
  assert.equal(named(report, dir), false, "an unattributable box is unknown rather than garbage");
  assert.match(keptBecause(report, dir), /a proving box with no owner record/, keptBecause(report, dir));
});

test("5. a stamped box whose RUN is still running is kept even when its pid is gone", (t) => {
  const root = fixtureRoot(t);
  const dir = box(root, "wag-landing-cut-RUNLIVE1", { pid: deadPid(), run: "run-live-1" });
  const report = sweepLandingScratch({ root, sizes: true, commandLine: false, liveRuns: new Set(["run-live-1"]) });
  assert.equal(named(report, dir), false, "a run still working keeps the box its earlier shell cut");
  assert.match(keptBecause(report, dir), /run run-live-1 is still running/, keptBecause(report, dir));
  // And with the run gone, the same stamp releases the box: the two proofs agree instead of one masking the other.
  const after = sweepLandingScratch({ root, commandLine: false, liveRuns: new Set(["some-other-run"]) });
  assert.equal(named(after, dir), true, JSON.stringify(after.kept, null, 2));
});

test("6. a kit retires its own box and its stamp, and refuses another process's box", (t) => {
  const root = fixtureRoot(t);
  const mine = openProvingBox("wag-landing-cut-", { kit: KIT, root });
  const stamp = readBoxStamp(mine);
  assert.equal(existsSync(mine), true, "the cut made a box");
  assert.equal(stamp && stamp.doc.kind, BOX_RECORD_KIND, "the box carries a stamp");
  assert.equal(Number(stamp.doc.pid), process.pid, "the stamp names the pid that cut it");
  assert.equal(stamp.doc.kit, KIT, "the stamp names the kit");
  assert.equal(stamp.doc.host, os.hostname(), "the stamp names the host");
  assert.equal(stamp.from, "beside", "beside the box, where a box with no `.git` of its own keeps it");
  const retired = retireProvingBox(mine);
  assert.equal(retired.removed, true, retired.why);
  assert.equal(existsSync(mine), false, "the box is gone");
  assert.equal(existsSync(boxStampPaths(mine).beside), false, "and so is its stamp");

  const other = box(root, "wag-landing-cut-OTHER01", { pid: deadPid() });
  const refused = retireProvingBox(other);
  assert.equal(refused.removed, false, "a kit never removes a box another process cut");
  assert.match(refused.why, /not this process's own/, refused.why);
  assert.equal(existsSync(other), true, "the other box is still there, stamp and all");
});

test("7. a second sweep immediately after the first takes nothing, and the kit's stamp is the sweep's own document", (t) => {
  const root = fixtureRoot(t);
  const dead = box(root, "wag-landing-cut-DEAD02", { pid: deadPid() });
  const live = box(root, "wtgui-land-pr-LIVE02", { pid: process.pid });
  const table = new Map([[process.pid, `"node.exe" ${KIT}`]]);
  const first = sweepLandingScratch({ root, apply: true, table });
  assert.equal(named(first, dead), true, `the dead box goes on the first pass:\n${JSON.stringify(first.taken, null, 2)}`);
  assert.equal(existsSync(dead), false, "the dead box is removed from disk");
  assert.equal(named(first, live), false, "the live box is not touched on the first pass either");
  assert.equal(existsSync(live), true, "and it is still on disk");
  const second = sweepLandingScratch({ root, apply: true, table });
  assert.equal(second.taken.length, 0, `the second pass takes nothing:\n${JSON.stringify(second.taken, null, 2)}`);
  assert.equal(second.bytesTaken, 0, "and frees nothing, because nothing is left that it can prove dead");

  // THE STAMP A KIT WRITES IS THE DOCUMENT THE SWEEP READS: not a second format that happens to sit beside it.
  const kitBox = openProvingBox("wtgui-land-pr-", { kit: KIT, root });
  const read = readLandingRecord(kitBox);
  assert.equal(read && read.doc.kind, BOX_RECORD_KIND, "the sweep's own reader finds the kit's stamp");
  assert.equal(Number(read.doc.pid), process.pid, "with the pid the judgment needs");
  assert.equal(readFileSync(boxStampPaths(kitBox).beside, "utf8").includes(BOX_RECORD_KIND), true, "and it is on disk, not in memory");
  retireProvingBox(kitBox);
});

test("8. the judge answers three states and only one of them releases a box", () => {
  const doc = { kind: BOX_RECORD_KIND, pid: 4242, host: os.hostname(), kit: KIT, at: "2026-12-31T00:00:00.000Z", run: null };
  assert.equal(boxOwnerStatus({ ...doc, host: "another-host" }, { table: new Map() }).state, "unknown", "another host cannot judge the pid");
  assert.equal(boxOwnerStatus({ ...doc, pid: null }, { table: new Map() }).state, "unknown", "a stamp with no pid cannot be judged");
  assert.equal(boxOwnerStatus({ ...doc, pid: process.pid }, { readCommandLine: false, table: null }).state, "alive", "a pid this host cannot judge is kept");
  const alive = boxOwnerStatus({ ...doc, pid: process.pid }, { table: new Map([[process.pid, `node ${KIT}`]]) });
  assert.equal(alive.state, "alive", alive.why);
  const gone = boxOwnerStatus({ ...doc, pid: deadPid() }, { table: new Map() });
  assert.equal(gone.state, "dead", gone.why);
});
