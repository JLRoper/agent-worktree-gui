// The automatic cleanup pass's clock, its journal sentence and its once-a-day guard.
//
// The pass itself is server.js's adapter (read the plan, journal "would remove N" with autoCleanup off, apply it
// removals-only with it on); what is pinned here is the half that decides WHEN and WHAT IT SAYS, because those are the
// two places a daily hygiene job goes wrong: it runs on every pass (a full git read of every project per tick) or it
// says nothing a reader can act on.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { AUTO_CLEANUP_SECONDS, autoCleanupDue, autoCleanupLine, autoCleanupSecondsFrom, readAutoCleanupStamps, writeAutoCleanupStamp } from "../lib/auto-cleanup.js";
import { SchedulerPasses } from "../lib/scheduler-passes.js";

const PLAN = (remove = 2, merge = 3) => ({
  olderThanHours: 24,
  droppable: remove,
  counts: { remove, merge, keep: 1, skip: 1 },
  rows: new Array(remove + merge + 2).fill({}),
});

test("the day is the default, and a test may name seconds; a bad value falls back to the day", () => {
  assert.equal(AUTO_CLEANUP_SECONDS, 86400);
  assert.equal(autoCleanupSecondsFrom(undefined), 86400);
  assert.equal(autoCleanupSecondsFrom("nope"), 86400);
  assert.equal(autoCleanupSecondsFrom(-5), 86400);
  assert.equal(autoCleanupSecondsFrom(120), 120);
  assert.equal(autoCleanupSecondsFrom(0.5), 60, "one minute is the floor, so a typo cannot run per tick");
});

test("a project is due once per window, and an ISO stamp from a restart is honoured", () => {
  const now = Date.parse("2026-12-05T12:00:00Z");
  // Never ran: due.
  assert.equal(autoCleanupDue({ lastAt: 0, now }), true);
  // Ran an hour ago on a day-long window: not due.
  assert.equal(autoCleanupDue({ lastAt: "2026-12-05T11:00:00Z", now }), false);
  // Ran 25 hours ago: due.
  assert.equal(autoCleanupDue({ lastAt: "2026-12-04T11:00:00Z", now }), true);
  // A milliseconds stamp and a shorter window behave the same way.
  assert.equal(autoCleanupDue({ lastAt: now - 30_000, now, everySeconds: 60 }), false);
  assert.equal(autoCleanupDue({ lastAt: now - 61_000, now, everySeconds: 60 }), true);
  // An unparseable stamp is "never ran", which fails toward one extra read and never toward silence.
  assert.equal(autoCleanupDue({ lastAt: "not a date", now }), true);
});

test("the stamps file round-trips per project, and a corrupt file reads as never ran", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "auto-cleanup-stamps-"));
  const file = path.join(dir, "auto-cleanup.json");
  try {
    assert.deepEqual(readAutoCleanupStamps(file), {}, "a missing file is not a throw");
    writeAutoCleanupStamp(file, "demo", "2026-12-05T12:00:00.000Z");
    writeAutoCleanupStamp(file, "other", "2026-12-05T13:00:00.000Z");
    const stamps = readAutoCleanupStamps(file);
    assert.equal(stamps.demo, "2026-12-05T12:00:00.000Z");
    assert.equal(stamps.other, "2026-12-05T13:00:00.000Z");
    assert.match(readFileSync(file, "utf8"), /"demo"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the journal line says what it WOULD remove when the switch is off, and what it removed when it is on", () => {
  const off = autoCleanupLine({ project: "agent-worktree-gui", plan: PLAN(2, 3), applied: false });
  assert.match(off, /^cleanup: agent-worktree-gui: would remove 2 /);
  assert.match(off, /2 of 7 worktrees past the 24 h floor \(landed, or stale and archived\)/);
  assert.match(off, /3 merge rows not run/);
  assert.match(off, /autoCleanup is off, nothing was touched/);
  const on = autoCleanupLine({ project: "demo", plan: PLAN(1, 0), applied: true, removed: 1 });
  assert.match(on, /^cleanup: demo: removals-only automatic pass removed 1 /);
  assert.match(on, /0 merge rows not run/);
  assert.match(on, /autoCleanup is on/);
  // The one-row grammar is not "1 rows".
  assert.match(autoCleanupLine({ project: "demo", plan: { ...PLAN(1, 1), rows: [{}] }, applied: false }), /1 of 1 worktree past/);
  assert.match(autoCleanupLine({ project: "demo", plan: { ...PLAN(1, 1), rows: [{}] }, applied: false }), /1 merge row not run/);
});

test("the pass asks a project once per window and never twice inside it", async () => {
  const asked = [];
  const pass = Object.create(SchedulerPasses.prototype);
  pass.cfg = { autoCleanupSeconds: 60 };
  pass.autoCleanupFile = "";
  pass.autoCleanupAt = new Map();
  pass.autoCleanupStamps = null;
  pass.autoCleanup = async (project) => {
    asked.push(project.name);
    return { ok: true, applied: false };
  };
  assert.deepEqual(await pass.autoCleanupProject({ name: "demo" }), { ok: true, applied: false });
  assert.equal(await pass.autoCleanupProject({ name: "demo" }), null, "the second ask inside the window is skipped");
  assert.deepEqual(asked, ["demo"]);
  // A different project has its own stamp.
  await pass.autoCleanupProject({ name: "other" });
  assert.deepEqual(asked, ["demo", "other"]);
  // A scheduler with no adapter (a probe, a test) never runs the pass.
  pass.autoCleanup = null;
  assert.equal(await pass.autoCleanupProject({ name: "demo" }), null);
});
